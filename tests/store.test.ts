import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { gzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import {
  initStore,
  captureToStore,
  importToStore,
  listStore,
  restoreFromStore,
  exportFromStore,
  fsckStore,
  fsckSnapshot,
} from "../packages/core/store.ts";
import {
  capture,
  restore,
  verifyFromSnapshot,
} from "../packages/core/index.ts";
import { snapshotMetadata } from "../packages/core/stream-v2.ts";
const password = "store disposable fixture passphrase";
async function fixture(
  action: (root: string, source: string, store: string) => Promise<void>,
) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-store-test-")),
    source = path.join(root, "source"),
    store = path.join(root, "store");
  try {
    await fs.mkdir(source);
    await initStore(store, password);
    await action(root, source, store);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
}
async function objectFiles(store: string) {
  const result: string[] = [];
  for (const shard of await fs.readdir(path.join(store, "objects")))
    for (const name of await fs.readdir(path.join(store, "objects", shard)))
      result.push(path.join(store, "objects", shard, name));
  return result;
}
function checkpointId(result: Awaited<ReturnType<typeof captureToStore>>) {
  assert("checkpoint" in result);
  return result.checkpoint;
}

test("store deduplicates across paths, renames and checkpoints and restores both generations after source removal", async () =>
  fixture(async (root, source, store) => {
    const binary = crypto.randomBytes(4 * 1024 * 1024);
    await fs.writeFile(path.join(source, "a.bin"), binary);
    await fs.writeFile(path.join(source, "duplicate.bin"), binary);
    await fs.writeFile(path.join(source, "edit.txt"), "before");
    await fs.writeFile(path.join(source, "empty"), "");
    await fs.writeFile(path.join(source, "run.sh"), "#!/bin/sh\n", {
      mode: 0o755,
    });
    await fs.symlink("run.sh", path.join(source, "link"));
    const first = await captureToStore(store, {
      root: source,
      password,
      name: "first",
    });
    assert("newObjects" in first);
    assert.equal(first.newObjects, 4);
    assert.equal(first.reusedReferences, 1);
    const before = (await objectFiles(store)).length;
    await fs.rename(
      path.join(source, "a.bin"),
      path.join(source, "日本語 résumé.bin"),
    );
    await fs.writeFile(path.join(source, "edit.txt"), "after");
    await fs.unlink(path.join(source, "duplicate.bin"));
    const second = await captureToStore(store, {
      root: source,
      password,
      name: "second",
    });
    assert("newObjects" in second);
    assert.equal(second.newObjects, 1);
    assert.equal((await objectFiles(store)).length, before + 1);
    assert((await fsckStore(store, password)).ok);
    assert.equal((await listStore(store, password)).checkpoints.length, 2);
    await fs.rm(source, { recursive: true });
    for (const [checkpoint, label] of [
      [checkpointId(first), "old"],
      [checkpointId(second), "new"],
    ]) {
      const target = path.join(root, label);
      const result = await restoreFromStore(store, checkpoint, {
        target,
        password,
      });
      assert(result.verification.ok);
      assert.equal(await fs.readlink(path.join(target, "link")), "run.sh");
      assert.equal(
        (await fs.stat(path.join(target, "run.sh"))).mode & 0o777,
        0o755,
      );
      assert.equal(
        await fs.readFile(path.join(target, "edit.txt"), "utf8"),
        label === "old" ? "before" : "after",
      );
    }
    assert.deepEqual(
      await fs.readFile(path.join(root, "new", "日本語 résumé.bin")),
      binary,
    );
  }));

test("store encrypts file bodies and checkpoint names and rejects incorrect credentials and reinitialization", async () =>
  fixture(async (root, source, store) => {
    const secret = "private-store-secret-must-stay-hidden";
    await fs.writeFile(path.join(source, ".env"), "MY_VALUE=" + secret + "\n");
    const result = await captureToStore(store, {
      root: source,
      password,
      name: "private-checkpoint-name",
      envFiles: [".env"],
    });
    for (const file of [
      ...(await objectFiles(store)),
      path.join(store, "snapshots", checkpointId(result) + ".dtpm"),
    ]) {
      const bytes = await fs.readFile(file);
      assert(!bytes.includes(secret));
      assert(!bytes.includes("private-checkpoint-name"));
      assert.equal((await fs.stat(file)).mode & 0o777, 0o600);
    }
    await assert.rejects(fsckStore(store, "wrong long password"), /passphrase/);
    await assert.rejects(initStore(store, password), { code: "EEXIST" });
    const target = path.join(root, "review");
    const review = await restoreFromStore(store, checkpointId(result), {
      target,
      password,
      dryRun: true,
    });
    assert(!JSON.stringify(review).includes(secret));
    await assert.rejects(fs.stat(target), { code: "ENOENT" });
  }));

test("portable export remains independently restorable after the entire store is removed", async () =>
  fixture(async (root, source, store) => {
    await fs.writeFile(path.join(source, "hello"), "portable saved source");
    const result = await captureToStore(store, {
      root: source,
      password,
      name: "portable",
    });
    const archive = path.join(root, "portable.dtp");
    await exportFromStore(store, checkpointId(result), archive, password);
    assert.equal((await snapshotMetadata(archive, password)).formatVersion, 2);
    await fs.rm(source, { recursive: true });
    await fs.rm(store, { recursive: true });
    const target = path.join(root, "independent");
    await restore(archive, { target, password });
    assert((await verifyFromSnapshot(target, archive, password)).ok);
    assert.equal(
      await fs.readFile(path.join(target, "hello"), "utf8"),
      "portable saved source",
    );
  }));

test("store import accepts legacy, full and incremental archives without retaining a base dependency", async () =>
  fixture(async (root, source, store) => {
    await fs.writeFile(path.join(source, "a"), "base");
    const archive1 = await capture({
      root: source,
      format: 1,
      output: root,
      name: "one",
      password,
    });
    const archive2 = await capture({
      root: source,
      format: 2,
      output: root,
      name: "two",
      password,
    });
    await fs.writeFile(path.join(source, "b"), "new");
    const delta = await capture({
      root: source,
      format: 2,
      output: root,
      name: "delta",
      password,
      base: archive2.output,
    });
    const imported = [];
    for (const file of [archive1.output, archive2.output, delta.output])
      imported.push(
        await importToStore(
          store,
          file,
          password,
          file === delta.output ? archive2.output : undefined,
        ),
      );
    await fs.rm(source, { recursive: true });
    for (const file of [archive1.output, archive2.output, delta.output])
      await fs.unlink(file);
    const result = await restoreFromStore(store, imported[2].checkpoint, {
      password,
      target: path.join(root, "restored"),
    });
    assert(result.verification.ok);
    assert.equal(
      await fs.readFile(path.join(root, "restored/b"), "utf8"),
      "new",
    );
    assert((await fsckStore(store, password)).ok);
  }));

test("fsck detects missing, corrupt and swapped objects and rejects export before destination publication", async () =>
  fixture(async (root, source, store) => {
    await fs.writeFile(path.join(source, "a"), "first content");
    await fs.writeFile(path.join(source, "b"), "second content");
    const result = await captureToStore(store, {
      root: source,
      password,
      name: "broken",
    });
    const files = await objectFiles(store),
      original = await fs.readFile(files[0]);
    await fs.unlink(files[0]);
    let report = await fsckStore(store, password);
    assert(!report.ok);
    assert.equal(report.missing.length, 1);
    await assert.rejects(
      exportFromStore(
        store,
        checkpointId(result),
        path.join(root, "missing.dtp"),
        password,
      ),
    );
    await assert.rejects(fs.stat(path.join(root, "missing.dtp")));
    await fs.writeFile(files[0], await fs.readFile(files[1]), { mode: 0o600 });
    report = await fsckStore(store, password);
    assert(!report.ok);
    assert(report.corrupt.some((item) => item.kind === "object"));
    await fs.writeFile(files[0], original);
    assert((await fsckStore(store, password)).ok);
    const bytes = await fs.readFile(files[0]);
    bytes[20] ^= 0x40;
    await fs.writeFile(files[0], bytes);
    await assert.rejects(
      restoreFromStore(store, checkpointId(result), {
        password,
        target: path.join(root, "bad"),
      }),
    );
    await assert.rejects(fs.stat(path.join(root, "bad")));
    assert(!(await fsckStore(store, password)).ok);
    await assert.rejects(
      captureToStore(store, {
        root: source,
        password,
        name: "must-not-reference-corrupt",
      }),
    );
    assert.equal((await fs.readdir(path.join(store, "snapshots"))).length, 1);
  }));

test("fsck authenticates every checkpoint and continues scanning after unexpected checkpoint files", async () =>
  fixture(async (_root, source, store) => {
    await fs.writeFile(path.join(source, "a"), "known content");
    const result = await captureToStore(store, {
      root: source,
      password,
      name: "metadata",
    });
    const checkpoint = path.join(
        store,
        "snapshots",
        checkpointId(result) + ".dtpm",
      ),
      bytes = await fs.readFile(checkpoint);
    bytes[18] ^= 0x10;
    await fs.writeFile(checkpoint, bytes);
    await fs.writeFile(
      path.join(store, "snapshots", "unexpected"),
      "not a checkpoint",
    );
    const report = await fsckStore(store, password);
    assert(!report.ok);
    assert.equal(
      report.corrupt.filter((item) => item.kind === "checkpoint").length,
      2,
    );
    assert.equal(report.checkedObjects, 1);
  }));

test("concurrent store captures share objects and commit complete checkpoints", async () =>
  fixture(async (_root, source, store) => {
    await fs.writeFile(path.join(source, "a"), crypto.randomBytes(1024 * 1024));
    const results = await Promise.all([
      captureToStore(store, { root: source, password, name: "one" }),
      captureToStore(store, { root: source, password, name: "two" }),
    ]);
    assert.equal((await objectFiles(store)).length, 1);
    assert.notEqual(checkpointId(results[0]), checkpointId(results[1]));
    const report = await fsckStore(store, password);
    assert(report.ok);
    assert.equal(report.checkedSnapshots, 2);
    assert.equal(report.pendingOperations, 0);
  }));

test("failed checkpoint publication leaves retryable unreferenced objects and preserves earlier checkpoints", async (t) =>
  fixture(async (root, source, store) => {
    await fs.writeFile(path.join(source, "a"), "first");
    const first = await captureToStore(store, {
      root: source,
      password,
      name: "good",
    });
    await fs.writeFile(path.join(source, "a"), "second");
    const original = fs.link;
    const fault = t.mock.method(fs, "link", async (from, to) => {
      if (String(to).includes(path.sep + "snapshots" + path.sep))
        throw Object.assign(new Error("fixture disk full"), { code: "ENOSPC" });
      return original(from, to);
    });
    await assert.rejects(
      captureToStore(store, { root: source, password, name: "failed" }),
      { code: "ENOSPC" },
    );
    fault.mock.restore();
    const report = await fsckStore(store, password);
    assert(report.ok);
    assert.equal(report.checkedSnapshots, 1);
    assert.equal(report.unreferencedObjects.length, 1);
    assert.equal(report.pendingOperations, 0);
    await restoreFromStore(store, checkpointId(first), {
      target: path.join(root, "old"),
      password,
    });
    assert.equal(await fs.readFile(path.join(root, "old/a"), "utf8"), "first");
    await captureToStore(store, { root: source, password, name: "retry" });
    assert((await fsckStore(store, password)).ok);
    assert.equal(
      (await fsckStore(store, password)).unreferencedObjects.length,
      0,
    );
  }));

test("store inside a workspace is excluded, and symlinked roots or object directories are refused", async () =>
  fixture(async (root, source, store) => {
    const nested = path.join(source, "checkpoints");
    await initStore(nested, password);
    await fs.writeFile(path.join(source, "a"), "content");
    const result = await captureToStore(nested, {
      root: source,
      password,
      name: "nested",
      includeIgnored: true,
    });
    assert.equal(result.fileCount, 1);
    const link = path.join(root, "store-link");
    await fs.symlink(store, link);
    await assert.rejects(listStore(link, password), /symbolic links/);
    await fs.rmdir(path.join(store, "objects"));
    await fs.symlink(path.join(nested, "objects"), path.join(store, "objects"));
    await assert.rejects(fsckStore(store, password), /symbolic links/);
  }));

test("CLI store workflow and fsck use meaningful status codes and preserve existing targets", async () =>
  fixture(async (root, source, store) => {
    const env = { ...process.env, DEVTELEPORT_PASSWORD: password };
    const cli = (args: string[]) =>
      JSON.parse(
        execFileSync(process.execPath, ["apps/cli/main.ts", ...args], {
          env,
          encoding: "utf8",
          stdio: ["ignore", "pipe", "pipe"],
        }),
      );
    await fs.writeFile(path.join(source, "hello"), "cli content");
    const result = cli([
      "store-capture",
      source,
      "--store",
      store,
      "--name",
      "cli",
    ]);
    assert.equal(cli(["store-list", store]).checkpoints.length, 1);
    assert(cli(["fsck", store]).ok);
    const target = path.join(root, "target");
    cli([
      "store-restore",
      result.checkpoint,
      "--store",
      store,
      "--target",
      target,
      "--dry-run",
    ]);
    await assert.rejects(fs.stat(target));
    cli([
      "store-restore",
      result.checkpoint,
      "--store",
      store,
      "--target",
      target,
    ]);
    const archive = path.join(root, "export.dtp");
    cli([
      "store-export",
      result.checkpoint,
      "--store",
      store,
      "--target",
      archive,
    ]);
    assert(cli(["fsck", archive]).ok);
    await assert.rejects(
      exportFromStore(store, result.checkpoint, archive, password),
      /already exists/,
    );
    await fs.unlink((await objectFiles(store))[0]);
    try {
      cli(["fsck", store]);
      assert.fail("Expected status 2");
    } catch (error) {
      assert.equal((error as { status: number }).status, 2);
    }
  }));

test("fsck authenticates standalone legacy/full/incremental archives and requires the correct base", async () =>
  fixture(async (root, source) => {
    await fs.writeFile(path.join(source, "a"), "original");
    const legacy = await capture({
      root: source,
      format: 1,
      output: root,
      name: "legacy",
      password,
    });
    const base = await capture({
      root: source,
      format: 2,
      output: root,
      name: "base",
      password,
    });
    await fs.writeFile(path.join(source, "b"), "changed");
    const delta = await capture({
      root: source,
      format: 2,
      output: root,
      name: "delta",
      password,
      base: base.output,
    });
    for (const file of [legacy.output, base.output])
      assert((await fsckSnapshot(file, password)).ok);
    assert(!(await fsckSnapshot(delta.output, password)).ok);
    assert((await fsckSnapshot(delta.output, password, base.output)).ok);
    assert(!(await fsckSnapshot(base.output, "incorrect long password")).ok);
    const bytes = await fs.readFile(base.output);
    bytes[bytes.length - 1] ^= 1;
    await fs.writeFile(base.output, bytes);
    assert(!(await fsckSnapshot(base.output, password)).ok);
    assert(!(await fsckSnapshot(delta.output, password, base.output)).ok);
  }));

test("fsck reports interrupted encrypted work without removing it or changing store contents", async () =>
  fixture(async (root, source, store) => {
    await fs.writeFile(path.join(source, "saved"), "retained");
    await captureToStore(store, { root: source, password, name: "saved" });
    const work = path.join(store, "work", "operation-interrupted");
    await fs.mkdir(work);
    await fs.writeFile(
      path.join(work, "encrypted.partial"),
      "encrypted fixture",
    );
    const before = await fs.readFile(path.join(work, "encrypted.partial"));
    const report = await fsckStore(store, password);
    assert(report.ok);
    assert.equal(report.pendingOperations, 1);
    assert(report.warnings.length);
    assert.deepEqual(
      await fs.readFile(path.join(work, "encrypted.partial")),
      before,
    );
    assert.equal((await listStore(store, password)).checkpoints.length, 1);
  }));

test("store preserves staged and unstaged Git content independently of its source repository", async () =>
  fixture(async (root, source, store) => {
    const git = (...args: string[]) =>
      execFileSync("git", ["-C", source, ...args], { encoding: "utf8" });
    git("init", "-q");
    git("config", "user.name", "Store fixture");
    git("config", "user.email", "store@example.invalid");
    await fs.writeFile(path.join(source, "tracked"), "committed\n");
    git("add", ".");
    git("commit", "-qm", "fixture");
    await fs.writeFile(path.join(source, "tracked"), "staged\n");
    git("add", "tracked");
    await fs.writeFile(path.join(source, "tracked"), "unstaged\n");
    const result = await captureToStore(store, {
      root: source,
      password,
      name: "git",
    });
    await fs.rm(source, { recursive: true });
    const target = path.join(root, "restored-git");
    const restored = await restoreFromStore(store, checkpointId(result), {
      target,
      password,
    });
    assert(restored.verification.ok);
    assert.equal(
      execFileSync("git", ["-C", target, "show", ":tracked"], {
        encoding: "utf8",
      }),
      "staged\n",
    );
    assert.equal(
      await fs.readFile(path.join(target, "tracked"), "utf8"),
      "unstaged\n",
    );
    assert((await fsckStore(store, password)).ok);
  }));

test("fsck never echoes decrypted parser input in archive error reports", async () =>
  fixture(async (root) => {
    const salt = crypto.randomBytes(16),
      iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(password, salt, 32, {
      N: 32768,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 ** 2,
    });
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    cipher.setAAD(Buffer.from("DTP1"));
    const privateValue = "private-fixture-value";
    const encrypted = Buffer.concat([
      cipher.update(gzipSync(Buffer.from(privateValue + " invalid json"))),
      cipher.final(),
    ]);
    key.fill(0);
    const file = path.join(root, "invalid-metadata.dtp");
    await fs.writeFile(
      file,
      Buffer.concat([
        Buffer.from("DTP1"),
        salt,
        iv,
        cipher.getAuthTag(),
        encrypted,
      ]),
    );
    const report = await fsckSnapshot(file, password);
    assert(!report.ok);
    assert(!JSON.stringify(report).includes("private-fi"));
    assert.match(report.errors[0], /authenticated or validated/);
  }));
