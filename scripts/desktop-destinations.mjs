import { _electron as electron } from "playwright-core";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-target-ui-"));
let app;
try {
  const parent = path.join(temp, "projects");
  await fs.mkdir(parent);
  await fs.mkdir(path.join(parent, "sample-restored"));
  const env = {
    ...process.env,
    DEVTELEPORT_USER_DATA: path.join(temp, "profile"),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  app = await electron.launch({
    ...(process.env.DEVTELEPORT_APP_BINARY
      ? { executablePath: process.env.DEVTELEPORT_APP_BINARY, args: [] }
      : { args: ["apps/desktop/main.cjs"] }),
    env,
  });
  const page = await app.firstWindow();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.locator("#welcomeDone").click({ timeout: 150000 });
  await app.evaluate(({ dialog }, parent) => {
    dialog.showOpenDialog = async () => ({
      canceled: false,
      filePaths: [parent],
    });
  }, parent);
  await page.locator('[data-view="restore"]').click();
  await page.locator("#snapshot").fill(path.join(temp, "sample.dtp"));
  await page.locator("#suggestRestoreTarget").click();
  await page.waitForFunction(() =>
    document.querySelector("#target").value.endsWith("sample-restored-2"),
  );
  const target = await page.locator("#target").inputValue();
  await assert.rejects(fs.stat(target), { code: "ENOENT" });
  assert(
    await page.locator('[data-action="restore"]:not([data-dry])').isDisabled(),
  );
  await page.locator('[data-view="library"]').click();
  await page.selectOption("#storeCheckpoint", { index: 0 });
  await page.locator("#suggestStoreTarget").click();
  await page.waitForFunction(() =>
    Boolean(document.querySelector("#storeTarget").value),
  );
  assert(await page.locator("#restoreStore").isDisabled());
  await app.evaluate(({ dialog }) => {
    dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  });
  const before = await page.locator("#storeTarget").inputValue();
  await page.locator("#suggestStoreTarget").click();
  assert.equal(await page.locator("#storeTarget").inputValue(), before);
  assert.deepEqual(errors, []);
  console.log(
    "PASS parent-folder suggestions in both restore views, collision handling, no creation, review invalidation, cancellation",
  );
} finally {
  if (app) await app.close();
  await fs.rm(temp, { recursive: true, force: true });
}
