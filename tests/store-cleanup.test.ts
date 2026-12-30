import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import {
  deleteCheckpoint,
  fsckStore,
  initStore,
  captureToStore,
  previewCheckpointDeletion,
  restoreFromStore,
} from "../packages/core/store.ts";
const password = "cleanup disposable fixture passphrase";
async function inventory(root: string): Promise<string[]> {
  const result: string[] = [];
  async function walk(dir: string) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(file);
      else
        result.push(
          path.relative(root, file) +
            ":" +
            crypto
              .createHash("sha256")
              .update(await fs.readFile(file))
              .digest("hex"),
        );
    }
  }
  await walk(root);
  return result.sort();
}
test("cleanup preview identifies shared and exclusive references without modifying any store file", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-cleanup-preview-"));
  const source = path.join(root, "source"),
    store = path.join(root, "store");
  try {
    await fs.mkdir(source);
    await initStore(store, password);
    await fs.writeFile(path.join(source, "shared"), "same");
    await fs.writeFile(path.join(source, "unique"), "first");
    const first = await captureToStore(store, {
      root: source,
      password,
      name: "first",
    });
    assert("checkpoint" in first);
    await fs.writeFile(path.join(source, "unique"), "second");
    await captureToStore(store, { root: source, password, name: "second" });
    const before = await inventory(store);
    const preview = await previewCheckpointDeletion(
      store,
      first.checkpoint,
      password,
    );
    assert.equal(preview.sharedObjects.length, 1);
    assert.equal(preview.exclusiveObjects.length, 1);
    assert.equal(preview.estimatedReclaimableBytes, 5 + 32);
    assert.equal(preview.actualReclaimedBytes, 0);
    assert.equal(preview.executionSupported, true);
    assert.deepEqual(await inventory(store), before);
    await fs.writeFile(path.join(source, "new"), "third");
    await captureToStore(store, { root: source, password, name: "third" });
    assert.notEqual(
      (await previewCheckpointDeletion(store, first.checkpoint, password))
        .planId,
      preview.planId,
    );
    await fs.mkdir(path.join(store, "work", "interrupted"));
    assert.equal(
      (await previewCheckpointDeletion(store, first.checkpoint, password))
        .activeOrInterruptedOperations,
      1,
    );
    await restoreFromStore(store, first.checkpoint, {
      password,
      target: path.join(root, "restored"),
    });
    assert.equal(
      await fs.readFile(path.join(root, "restored", "unique"), "utf8"),
      "first",
    );
    await fs.rmdir(path.join(store, "work", "interrupted"));
    const remove = (token: string, approve = true) =>
      deleteCheckpoint(store, first.checkpoint, password, token, approve);
    await assert.rejects(remove(preview.planId), /changed/);
    const current = await previewCheckpointDeletion(
      store,
      first.checkpoint,
      password,
    );
    await assert.rejects(remove(current.planId, false), /approve/);
    const result = await remove(current.planId);
    assert.equal(result.actualReclaimedBytes, 37);
    assert.equal((await fsckStore(store, password)).ok, true);
    await assert.rejects(remove(current.planId), /not found/);
    await assert.rejects(
      previewCheckpointDeletion(store, "a".repeat(64), password),
      /not found/,
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("interrupted deletion resumes only after fresh approval and protects new references", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-resume-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = path.join(root, "store"),
    source = path.join(root, "source");
  await fs.mkdir(source);
  await initStore(store, password);
  for (const n of ["a", "b", "c"]) await fs.writeFile(path.join(source, n), n);
  const first = await captureToStore(store, {
    root: source,
    password,
    name: "original",
  });
  assert("checkpoint" in first);
  const id = first.checkpoint,
    preview = () => previewCheckpointDeletion(store, id, password);
  const original = await preview();
  const unlink = fs.unlink;
  let count = 0;
  const mock = t.mock.method(fs, "unlink", async (file: string) => {
    if (file.endsWith(".dtpo") && ++count === 2)
      throw new Error("simulated storage failure");
    return unlink(file);
  });
  await assert.rejects(
    deleteCheckpoint(store, id, password, original.planId, true),
    /interrupted/,
  );
  mock.mock.restore();
  assert.deepEqual((await fsckStore(store, password)).interruptedCleanup, [id]);
  const partial = await preview();
  assert.equal(partial.exclusiveObjects.length, 2);
  const next = await captureToStore(store, {
    root: source,
    password,
    name: "new",
  });
  assert("checkpoint" in next);
  await assert.rejects(
    deleteCheckpoint(store, id, password, partial.planId, true),
    /changed/,
  );
  const fresh = await preview();
  assert.equal(fresh.sharedObjects.length, 3);
  assert.equal(
    (await deleteCheckpoint(store, id, password, fresh.planId, true))
      .deletedObjects,
    0,
  );
  await restoreFromStore(store, next.checkpoint, {
    password,
    target: path.join(root, "copy"),
  });
  assert.equal(await fs.readFile(path.join(root, "copy", "a"), "utf8"), "a");
});
test("a terminated writer blocks cleanup until explicit local lease recovery", async (t) => {
  const { spawnSync } = await import("node:child_process");
  const { recoverLease } = await import("../packages/core/store.ts");
  const { acquireStoreLease } = await import("../packages/core/store-lock.ts");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-dead-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = path.join(root, "store");
  await initStore(store, password);
  const release = await acquireStoreLease(store);
  const live = (await fsckStore(store, password)).coordination[0];
  await assert.rejects(recoverLease(store, password, live, true), /active/);
  await release();
  const child = spawnSync(process.execPath, [
    "--input-type=module",
    "-e",
    'import {acquireStoreLease} from "./packages/core/store-lock.ts";await acquireStoreLease(process.argv[1],true);process.kill(process.pid,"SIGKILL")',
    store,
  ]);
  assert.equal(child.signal, "SIGKILL");
  const lease = (await fsckStore(store, password)).coordination[0];
  await assert.rejects(acquireStoreLease(store), { code: "STORE_BUSY" });
  await assert.rejects(recoverLease(store, password, lease, false), /Approve/);
  await recoverLease(store, password, lease, true);
  assert.deepEqual((await fsckStore(store, password)).coordination, []);
});
test("empty checkpoint and last reference, failed publication, damaged object and shared import accounting", async (t) => {
  const { importToStore, exportFromStore } =
    await import("../packages/core/store.ts");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-import-clean-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = path.join(root, "store"),
    source = path.join(root, "src");
  await initStore(store, password);
  await fs.mkdir(source);
  async function save(name: string) {
    const capture = await captureToStore(store, {
      root: source,
      name,
      password,
    });
    assert("checkpoint" in capture);
    return capture.checkpoint;
  }
  const review = (id: string) => previewCheckpointDeletion(store, id, password);
  const remove = async (id: string) =>
    deleteCheckpoint(store, id, password, (await review(id)).planId, true);
  assert.equal((await remove(await save("empty"))).deletedObjects, 0);
  await fs.writeFile(path.join(source, "data"), "123");
  const first = await save("first");
  const archive = path.join(root, "portable.dtp");
  await exportFromStore(store, first, archive, password);
  const other = await save("second");
  await remove(first);
  const imported = await importToStore(store, archive, password);
  const scan = await fsckStore(store, password);
  assert.equal(scan.sharedBytes, 35);
  assert.equal(scan.objectBytes, 35);
  assert.equal((await remove(other)).deletedObjects, 0);
  const id = imported.checkpoint;
  const token = await review(id);
  const key = token.exclusiveObjects[0];
  const file = path.join(
    store,
    "objects",
    key.slice(0, 2),
    key.slice(2) + ".dtpo",
  );
  const saved = await fs.readFile(file);
  await fs.unlink(file);
  await assert.rejects(review(id));
  await fs.writeFile(file, Buffer.alloc(saved.length));
  await assert.rejects(
    deleteCheckpoint(store, id, password, token.planId, true),
  );
  await fs.writeFile(file, saved);
  const mock = t.mock.method(fs, "link", async () => {
    throw Object.assign(new Error("permission denied"), { code: "EACCES" });
  });
  await assert.rejects(remove(id), /interrupted/);
  mock.mock.restore();
  assert.equal((await fsckStore(store, password)).checkedSnapshots, 1);
  assert.equal((await remove(id)).actualReclaimedBytes, 35);
  assert.equal((await fsckStore(store, password)).objectBytes, 0);
});
test("forced termination during cleanup leaves a recoverable journal and a restorable survivor", async (t) => {
  const { spawnSync } = await import("node:child_process");
  const { recoverLease } = await import("../packages/core/store.ts");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-kill-clean-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const store = path.join(root, "store"),
    source = path.join(root, "src");
  await initStore(store, password);
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "shared"), "same");
  const survivor = await captureToStore(store, {
    root: source,
    password,
    name: "keep",
  });
  assert("checkpoint" in survivor);
  for (const key of ["one", "two"])
    await fs.writeFile(path.join(source, key), key);
  const doomed = await captureToStore(store, {
    root: source,
    password,
    name: "gone",
  });
  assert("checkpoint" in doomed);
  const id = doomed.checkpoint;
  const plan = await previewCheckpointDeletion(store, id, password);
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      'import {deleteCheckpoint} from "./packages/core/store.ts";const [store,id,token]=process.argv.slice(1);await deleteCheckpoint(store,id,process.env.DTP_FIXTURE,token,true,phase=>{if(phase.startsWith("Removed"))process.kill(process.pid,"SIGKILL")})',
      store,
      id,
      plan.planId,
    ],
    { env: { ...process.env, DTP_FIXTURE: password } },
  );
  assert.equal(child.signal, "SIGKILL");
  const report = await fsckStore(store, password);
  assert.deepEqual(report.interruptedCleanup, [id]);
  assert(report.ok);
  await recoverLease(store, password, report.coordination[0], true);
  const retry = await previewCheckpointDeletion(store, id, password);
  assert.equal(
    (await deleteCheckpoint(store, id, password, retry.planId, true))
      .deletedObjects,
    1,
  );
  const target = path.join(root, "copy");
  await restoreFromStore(store, survivor.checkpoint, { target, password });
  assert.equal(await fs.readFile(path.join(target, "shared"), "utf8"), "same");
});
for (const operation of ["capture", "restore", "cleanup"]) {
  test("exclusive deletion refuses an overlapping " + operation, async (t) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-overlap-"));
    t.after(() => fs.rm(root, { recursive: true, force: true }));
    const source = path.join(root, "src"),
      store = path.join(root, "store");
    await fs.mkdir(source);
    await initStore(store, password);
    await fs.writeFile(path.join(source, "data"), "shared");
    const first = await captureToStore(store, {
      root: source,
      password,
      name: "first",
    });
    assert("checkpoint" in first);
    const id = first.checkpoint,
      plan = await previewCheckpointDeletion(store, id, password);
    const remove = () =>
      deleteCheckpoint(store, id, password, plan.planId, true);
    // Pause after acquiring the real operation lease but before the first store mutation.
    const entered = Promise.withResolvers<void>(),
      resume = Promise.withResolvers<void>();
    const original = fs.rmdir;
    let paused = false;
    const hook = t.mock.method(fs, "rmdir", async (file: string) => {
      await original(file);
      if (!paused && file.endsWith(".operation-gate")) {
        paused = true;
        entered.resolve();
        await resume.promise;
      }
    });
    const job =
      operation === "capture"
        ? captureToStore(store, { root: source, password, name: "next" })
        : operation === "restore"
          ? restoreFromStore(store, id, {
              password,
              target: path.join(root, "copy"),
            })
          : remove();
    try {
      await Promise.race([
        entered.promise,
        job.then(() => {
          throw new Error("No lease acquired");
        }),
      ]);
      await assert.rejects(remove(), { code: "STORE_BUSY" });
    } finally {
      resume.resolve();
      hook.mock.restore();
      await job;
    }
    assert((await fsckStore(store, password)).ok);
  });
}
