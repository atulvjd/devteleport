import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { suggestDestination } from "../packages/core/destinations.ts";
test("destination suggestions skip existing files and dangling links without creating or overwriting paths", async () => {
  const parent = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-destination-"));
  try {
    const root = await fs.realpath(parent);
    await fs.writeFile(path.join(parent, "demo-restored"), "preserve");
    await fs.symlink("absent", path.join(parent, "demo-restored-2"));
    const result = await suggestDestination(parent, "demo");
    assert.equal(result.target, path.join(root, "demo-restored-3"));
    await assert.rejects(fs.stat(result.target), { code: "ENOENT" });
    assert.equal(
      await fs.readFile(path.join(parent, "demo-restored"), "utf8"),
      "preserve",
    );
    const escaped = await suggestDestination(parent, "../../outside");
    assert.equal(path.dirname(escaped.target), root);
    await assert.rejects(suggestDestination("relative", "demo"));
    const link = path.join(parent, "parent-link");
    await fs.symlink(parent, link);
    await assert.rejects(suggestDestination(link, "demo"), /real parent/);
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});

test("Unicode destination names respect filesystem byte limits", async () => {
  const parent = await fs.mkdtemp(
    path.join(os.tmpdir(), "dtp-unicode-target-"),
  );
  try {
    const result = await suggestDestination(parent, "日本語😀".repeat(100));
    assert(Buffer.byteLength(path.basename(result.target), "utf8") <= 255);
    assert(!result.target.includes("�"));
    await fs.mkdir(result.target);
    const next = await suggestDestination(parent, "日本語😀".repeat(100));
    assert.notEqual(next.target, result.target);
  } finally {
    await fs.rm(parent, { recursive: true, force: true });
  }
});
