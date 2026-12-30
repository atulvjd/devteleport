import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { pathToFileURL } from "node:url";
const base = path.resolve(
  "dist/desktop/mac-arm64/DevTeleport.app/Contents/Resources/backend",
);
const load = (name) =>
  import(pathToFileURL(path.join(base, "packages/core", name + ".js")));
const {
  initStore,
  captureToStore,
  fsckStore,
  exportFromStore,
  restoreFromStore,
  previewCheckpointDeletion,
  deleteCheckpoint,
} = await load("store");
const { restore } = await load("index");
const password = "disposable fixture only 027";
const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-extreme-")),
  source = path.join(root, "src"),
  store = path.join(root, "store");
const start = performance.now();
function log(message, details = {}) {
  console.log(
    JSON.stringify({
      elapsedMs: Math.round(performance.now() - start),
      message,
      ...details,
    }),
  );
}
const count = 5000;
const name = (i) => "Δ-" + String(i).padStart(5, "0") + " 文.txt";
const content = (i, g) => (i < 200 ? g + "-" + i : "shared-" + (i % 400));
async function batch(n, fn) {
  for (let i = 0; i < n; i += 32)
    await Promise.all(
      Array.from({ length: Math.min(32, n - i) }, (_, j) => fn(i + j)),
    );
}
try {
  await fs.mkdir(source);
  await initStore(store, password);
  const ids = [];
  for (let g = 0; g < 5; g++) {
    await batch(g ? 200 : count, (i) =>
      fs.writeFile(path.join(source, name(i)), content(i, g)),
    );
    const c = await captureToStore(store, {
      root: source,
      password,
      name: "generation-" + g,
    });
    assert.equal(c.newObjects, g ? 200 : 600);
    ids.push(c.checkpoint);
    log("captured", { g, objects: c.newObjects });
  }
  await fs.rm(source, { recursive: true });
  const before = await fsckStore(store, password);
  assert(before.ok);
  assert.equal(before.checkedObjects, 1400);
  const preview = (id) => previewCheckpointDeletion(store, id, password);
  const plan = await preview(ids[2]);
  assert.equal(plan.references, count);
  assert.equal(plan.exclusiveObjects.length, 200);
  assert.equal(plan.sharedObjects.length, 400);
  const attempts = await Promise.allSettled(
    Array.from({ length: 6 }, () =>
      promisify(execFile)(
        process.execPath,
        [
          path.join(base, "entry.cjs"),
          "store-delete",
          ids[2],
          "--store",
          store,
          "--plan-id",
          plan.planId,
          "--approve-cleanup",
        ],
        {
          env: { ...process.env, DEVTELEPORT_PASSWORD: password },
          timeout: 60000,
        },
      ),
    ),
  );
  for (const a of attempts)
    if (a.status === "rejected")
      assert.match(a.reason.stderr, /busy|active|not found|changed/i);
  assert.equal(attempts.filter((a) => a.status === "fulfilled").length, 1);
  const after = await fsckStore(store, password);
  assert(after.ok);
  assert.equal(
    after.objectBytes,
    before.objectBytes - plan.estimatedReclaimableBytes,
  );
  log("six competing deletes, one winner", {
    removed: plan.estimatedReclaimableBytes,
  });
  for (const g of [0, 1, 3, 4]) {
    const target = path.join(root, "restore" + g);
    const r = await restoreFromStore(store, ids[g], { target, password });
    assert(r.verification.ok);
    await batch(count, async (i) =>
      assert.equal(
        await fs.readFile(path.join(target, name(i)), "utf8"),
        content(i, g),
      ),
    );
    log("all bytes compared", { g, count });
  }
  for (const g of [4, 1, 3, 0]) {
    const p = await preview(ids[g]);
    const result = await deleteCheckpoint(
      store,
      ids[g],
      password,
      p.planId,
      true,
    );
    assert.equal(result.actualReclaimedBytes, p.estimatedReclaimableBytes);
  }
  const end = await fsckStore(store, password);
  assert(end.ok);
  assert.equal(end.objectBytes, 0);
  assert.equal(end.pendingOperations, 0);
  assert.deepEqual(end.coordination, []);
  log("last reference removed, clean store");
  await fs.mkdir(source);
  await fs.writeFile(path.join(source, "sentinel"), "expected");
  const c = await captureToStore(store, {
    root: source,
    password,
    name: "race",
  });
  const archive = path.join(root, "race.dtp");
  await exportFromStore(store, c.checkpoint, archive, password);
  const bytes = await fs.readFile(archive);
  for (let i = 0; i < 24; i++) {
    const altered = Buffer.from(bytes),
      pos = Math.floor((i / 24) * bytes.length);
    altered[pos] ^= 1;
    const file = path.join(root, "bad.dtp"),
      target = path.join(root, "bad");
    await fs.writeFile(file, i % 2 ? altered : bytes.subarray(0, pos));
    await assert.rejects(restore(file, { target, password }));
    await assert.rejects(fs.stat(target), { code: "ENOENT" });
  }
  log("24 damaged archives refused before publication");
  for (let round = 0; round < 5; round++) {
    const target = path.join(root, "same" + round);
    const results = await Promise.allSettled(
      Array.from({ length: 6 }, () => restore(archive, { password, target })),
    );
    assert.equal(results.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(
      await fs.readFile(path.join(target, "sentinel"), "utf8"),
      "expected",
    );
  }
  log("five six-way restore races, one winner each");
  log("PASS", { maxRSSKiB: process.resourceUsage().maxRSS });
} finally {
  await fs.rm(root, { recursive: true, force: true });
}
