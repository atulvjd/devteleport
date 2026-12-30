// Synthetic archives contain no project data or real secrets.
import { snapshotMetadata } from "../dist/backend/packages/core/stream-v2.js";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import {
  capture,
  restore,
  verifyFromSnapshot,
  safePath,
} from "../dist/backend/packages/core/index.js";
const operation = process.argv[2];
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "dtp exchange "));
const output = path.resolve("dist/exchange");
const password = "public integration fixture only";
const files = ["app/main.js", "app/世界.txt", "empty", "binary.dat"];
function content(osName, file) {
  if (file === "empty") return Buffer.alloc(0);
  if (file === "binary.dat")
    return Buffer.from(Array.from({ length: 65537 }, (_, i) => i % 256));
  return Buffer.from(osName + " — " + file + "\r\n");
}
try {
  if (operation === "capture") {
    const root = path.join(temp, "source");
    await fs.mkdir(path.join(root, "app"), { recursive: true });
    await fs.mkdir(output, { recursive: true });
    for (const file of files)
      await fs.writeFile(
        path.join(root, file),
        content(process.platform, file),
      );
    await fs.chmod(path.join(root, files[0]), 0o755);
    await fs.writeFile(path.join(root, ".env"), "TEST=excluded");
    for (const format of [1, 2]) {
      const saved = await capture({
        root,
        output,
        password,
        format,
        name: process.platform + "-" + format,
      });
      if (process.platform === "win32") {
        const manifest = await snapshotMetadata(saved.output, password);
        assert.equal(manifest.files.find((f) => f.path === "app").mode, 0o700);
      }
    }
  } else {
    assert.equal(operation, "restore");
    if (process.platform === "win32") {
      for (const name of ["con", "AUX.txt", "dir/NUL", "LPT1.txt", "app/COM1"])
        assert.throws(() => safePath(name));
    }
    for (const origin of ["win32", "linux", "darwin"]) {
      for (const format of [1, 2]) {
        const id = origin + "-" + format;
        const archive = path.join(output, id + ".dtp");
        const target = path.join(temp, id);
        const result = await restore(archive, { target, password });
        assert(result.verification.ok);
        assert((await verifyFromSnapshot(target, archive, password)).ok);
        for (const file of files)
          assert.deepEqual(
            await fs.readFile(path.join(target, file)),
            content(origin, file),
          );
        await assert.rejects(fs.stat(path.join(target, ".env")), {
          code: "ENOENT",
        });
        if (origin === "win32" && process.platform !== "win32")
          assert.equal(
            (await fs.stat(path.join(target, "app"))).mode & 0o777,
            0o700,
          );
        if (process.platform !== "win32")
          assert.equal(
            (await fs.stat(path.join(target, files[0]))).mode & 0o777,
            origin === "win32" ? 0o600 : 0o755,
          );
        console.log("PASS", origin, "to", process.platform, "format", format);
      }
    }
  }
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}
