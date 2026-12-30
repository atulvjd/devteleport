import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { once } from "node:events";
import {
  initStore,
  captureToStore,
  previewCheckpointDeletion,
  deleteCheckpoint,
  fsckStore,
} from "../packages/core/store.ts";
import { runProject } from "../packages/core/startup.ts";
import { healthProbe } from "../packages/core/verification.ts";
import assert from "node:assert/strict";
const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-benchmark-")),
  store = path.join(root, "store"),
  src = path.join(root, "fixture"),
  password = "temporary benchmark fixture";
const server = http.createServer((req, res) => res.end("ok"));
const measurements = {};
async function measure(key, action) {
  const started = performance.now();
  const result = await action();
  measurements[key] = Number((performance.now() - started).toFixed(2));
  return result;
}
try {
  await fs.mkdir(src);
  await initStore(store, password);
  for (let i = 0; i < 100; i++)
    await fs.writeFile(path.join(src, String(i)), Buffer.alloc(16384, i));
  const a = await captureToStore(store, { root: src, password, name: "a" });
  for (let i = 0; i < 10; i++)
    await fs.writeFile(path.join(src, String(i)), Buffer.alloc(16384, i + 100));
  await captureToStore(store, { root: src, password, name: "b" });
  const scan = await measure("scan", () => fsckStore(store, password));
  assert(scan.ok);
  assert.equal(scan.checkedObjects, 110);
  const preview = await measure("preview", () =>
    previewCheckpointDeletion(store, a.checkpoint, password),
  );
  assert.equal(preview.sharedObjects.length, 90);
  const deletion = await measure("execution", () =>
    deleteCheckpoint(store, a.checkpoint, password, preview.planId, true),
  );
  assert.equal(
    deletion.actualReclaimedBytes,
    preview.estimatedReclaimableBytes,
  );
  await fs.writeFile(
    path.join(src, "package.json"),
    JSON.stringify({ name: "fixture", scripts: { start: "node -v" } }),
  );
  await measure("readiness", () => runProject(src, { dryRun: true }));
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  assert.equal(
    await measure("loopbackProbe", () => healthProbe(server.address().port)),
    "ok",
  );
  console.log(
    JSON.stringify(
      {
        platform: process.platform,
        arch: process.arch,
        node: process.version,
        objects: scan.checkedObjects,
        removed: deletion.deletedObjects,
        bytes: deletion.actualReclaimedBytes,
        milliseconds: measurements,
      },
      null,
      2,
    ),
  );
} finally {
  server.close();
  await fs.rm(root, { recursive: true, force: true });
}
