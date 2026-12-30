import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { acquireStoreLease } from "../packages/core/store-lock.ts";
test("shared operations coexist; exclusive cleanup refuses active readers and writers", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-store-lock-"));
  try {
    const a = await acquireStoreLease(root),
      b = await acquireStoreLease(root);
    await assert.rejects(acquireStoreLease(root, true), { code: "STORE_BUSY" });
    await a();
    await a();
    await assert.rejects(acquireStoreLease(root, true), { code: "STORE_BUSY" });
    await b();
    const cleanup = await acquireStoreLease(root, true);
    await assert.rejects(acquireStoreLease(root), { code: "STORE_BUSY" });
    await assert.rejects(acquireStoreLease(root, true), { code: "STORE_BUSY" });
    await cleanup();
    const next = await acquireStoreLease(root);
    await next();
    assert.deepEqual(await fs.readdir(root), []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
test("interrupted or symlinked coordination state fails closed and is never automatically deleted", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-store-lock-"));
  try {
    await fs.mkdir(path.join(root, ".operation-gate"));
    await assert.rejects(acquireStoreLease(root), { code: "STORE_BUSY" });
    await fs.rmdir(path.join(root, ".operation-gate"));
    await fs.symlink("/missing", path.join(root, ".lease-shared-interrupted"));
    await assert.rejects(acquireStoreLease(root, true), { code: "STORE_BUSY" });
    assert(
      (
        await fs.lstat(path.join(root, ".lease-shared-interrupted"))
      ).isSymbolicLink(),
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
