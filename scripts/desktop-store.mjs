import { _electron as electron } from "playwright-core";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-store-ui-"));
let app;
try {
  const source = path.join(temp, "source"),
    store = path.join(temp, "store"),
    target = path.join(temp, "restored");
  await fs.mkdir(source);
  const body = "shared content".repeat(10000);
  await fs.writeFile(path.join(source, "one.txt"), body);
  await fs.writeFile(path.join(source, "two.txt"), body);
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
  const page = await app.firstWindow({ timeout: 30000 });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForFunction(() =>
    document.getElementById("sideArchitecture").textContent.includes("0.2."),
  );
  if (await page.locator("#welcome").isVisible())
    await page.locator("#welcomeDone").click();
  const done = async (expected = "Completed") => {
    await page.waitForFunction(
      () =>
        document.getElementById("cancel").hidden &&
        ["Completed", "Needs attention"].includes(
          document.getElementById("status").textContent,
        ),
    );
    assert.equal(
      await page.locator("#status").textContent(),
      expected,
      await page.locator("#result").textContent(),
    );
    const text = await page.locator("#result").textContent();
    if (expected === "Needs attention") {
      try {
        return JSON.parse(text);
      } catch {
        return { error: text };
      }
    }
    return JSON.parse(text);
  };
  await page.locator("#source").fill(source);
  await page.locator('[data-view="capture"]').click();
  await page.locator("#name").fill("first");
  await page.locator("#includeDb").uncheck();
  await page.locator("#includeVolumes").uncheck();
  await page.locator('[data-view="library"]').click();
  await page.locator("#storePath").fill(store);
  const password = "desktop store test password";
  await page.locator("#storePassword").fill(password);
  await page.locator("#initStore").click();
  await done();
  assert(await page.locator("#captureStore").isDisabled());
  await page.locator("#reviewStoreCapture").click();
  await done();
  assert.equal((await fs.readdir(path.join(store, "snapshots"))).length, 0);
  await page.locator("#captureStore").click();
  const first = await done();
  assert.equal(first.newObjects, 1);
  assert.equal(first.reusedReferences, 1);
  await fs.rename(
    path.join(source, "one.txt"),
    path.join(source, "renamed.txt"),
  );
  await page.locator("#reviewStoreCapture").click();
  await done();
  await page.locator("#captureStore").click();
  const second = await done();
  assert.equal(second.newObjects, 0);
  assert.equal(second.reusedReferences, 2);
  await page.locator("#listStore").click();
  await done();
  assert.equal(await page.locator("#storeCheckpoint option").count(), 2);
  await page.locator("#storeCheckpoint").selectOption(second.checkpoint);
  await page.locator("#previewDelete").click();
  const preview = await done();
  assert.equal(preview.sharedObjects.length, 1);
  assert.equal(preview.estimatedReclaimableBytes, 0);
  assert.equal((await fs.readdir(path.join(store, "snapshots"))).length, 2);
  await page.locator("#storeResult button").waitFor();
  await page.locator("#storeTarget").fill(target);
  const denied = await page.evaluate(
    async ({ store, target, password, checkpoint }) => {
      try {
        await window.teleport.operation({
          action: "store-restore",
          source: store,
          target,
          password,
          checkpoint,
        });
        return "unexpected success";
      } catch (e) {
        return e.message;
      }
    },
    { store, target, password, checkpoint: second.checkpoint },
  );
  assert.match(denied, /Review the current/);
  await fs.rm(source, { recursive: true });
  await page.locator("#reviewStoreRestore").click();
  await done();
  assert(
    (await page.locator("#storeRestoreReview").textContent()).includes(
      "Ready to run checklist",
    ),
  );
  await assert.rejects(fs.stat(target), { code: "ENOENT" });
  await page.locator("#storeTarget").fill(path.join(temp, "changed"));
  assert(await page.locator("#restoreStore").isDisabled());
  await page.locator("#storeTarget").fill(target);
  await page.locator("#restoreStore").click();
  const restored = await done();
  assert(restored.verification.ok);
  assert.equal(
    await fs.readFile(path.join(target, "renamed.txt"), "utf8"),
    body,
  );
  await assert.rejects(fs.stat(path.join(target, "one.txt")), {
    code: "ENOENT",
  });
  const local = await page.evaluate(() => window.teleport.data());
  assert.equal(local.lastRestore.target, target);
  assert(local.lastRestore.verified);
  await page.locator("#checkStore").click();
  assert((await done()).ok);
  const exported = path.join(temp, "portable.dtp");
  await app.evaluate(({ dialog }, file) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
  }, exported);
  await page.locator("#exportStore").click();
  await done();
  assert((await fs.stat(exported)).size > 100);
  const shard = (await fs.readdir(path.join(store, "objects")))[0],
    object = (await fs.readdir(path.join(store, "objects", shard)))[0];
  await fs.unlink(path.join(store, "objects", shard, object));
  await page.locator("#checkStore").click();
  const bad = await done("Needs attention");
  assert(!bad.ok);
  assert.equal(bad.missing.length, 1);
  await page.locator("#storeTarget").fill(path.join(temp, "broken"));
  await page.locator("#reviewStoreRestore").click();
  await done("Needs attention");
  await assert.rejects(fs.stat(path.join(temp, "broken")), { code: "ENOENT" });
  const evidence = path.resolve("dist/evidence");
  await fs.mkdir(evidence, { recursive: true });
  for (const theme of ["dark", "light"]) {
    await page.locator('[data-view="settings"]').click();
    await page.locator("#theme").selectOption(theme);
    await page.waitForFunction(
      (theme) => document.documentElement.dataset.theme === theme,
      theme,
    );
    await page.locator('[data-view="library"]').click();
    for (const width of [1280, 800]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({
        path: path.join(evidence, `desktop-store-${theme}-${width}.png`),
        fullPage: true,
      });
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        ),
        false,
      );
    }
  }
  assert.deepEqual(errors, []);
  await fs.writeFile(
    path.join(evidence, "desktop-store.json"),
    JSON.stringify(
      {
        ok: true,
        packaged: await app.evaluate(({ app }) => app.isPackaged),
        newObjects: first.newObjects,
        reusedReferences: second.reusedReferences,
        missingDetected: bad.missing.length,
      },
      null,
      2,
    ),
  );
  console.log(
    "PASS desktop store: reviewed captures, cross-checkpoint reuse, source-independent restore, export, IPC approval, missing-object fsck and refusal, layout",
  );
} finally {
  if (app) await app.close();
  await fs.rm(temp, { recursive: true, force: true });
}
