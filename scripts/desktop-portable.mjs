import { _electron as electron } from "playwright-core";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";

const temp = await fs.mkdtemp(path.join(os.tmpdir(), "dtp native "));
const root = path.join(temp, "source tree");
const target = path.join(temp, "restored tree");
const snapshot = path.join(temp, "native.dtp");
const text = "Café 世界";
const password = "synthetic desktop test 123";
const env = {
  ...process.env,
  DEVTELEPORT_USER_DATA: path.join(temp, "profile"),
};
delete env.ELECTRON_RUN_AS_NODE;
let app;
try {
  await fs.mkdir(root);
  await fs.writeFile(path.join(root, "résumé.txt"), text);
  await fs.writeFile(path.join(root, ".env"), "KEY=private-fixture");
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      name: "native-test",
      version: "1.0.0",
      private: true,
      scripts: { dev: "node app.cjs", postinstall: "node install.cjs" },
    }),
  );
  await fs.writeFile(
    path.join(root, "install.cjs"),
    "require('fs').writeFileSync('installed','yes')",
  );
  await fs.writeFile(
    path.join(root, "app.cjs"),
    "require('fs').writeFileSync('started','yes')",
  );
  const git = (cwd, ...args) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  git(root, "init", "-q");
  git(root, "add", "résumé.txt");
  git(
    root,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=test@example.invalid",
    "commit",
    "-qm",
    "base",
  );
  const head = git(root, "rev-parse", "HEAD");
  const executablePath = process.env.DEVTELEPORT_APP_BINARY;
  app = await electron.launch({
    env,
    ...(executablePath
      ? { executablePath, args: [] }
      : { args: ["apps/desktop/main.cjs"] }),
  });
  const page = await app.firstWindow();
  page.setDefaultTimeout(60000);
  page.on("pageerror", (e) => console.error("Renderer error", e.message));
  const native = await app.evaluate(({ app }) => ({
    packaged: app.isPackaged,
    version: app.getVersion(),
    platform: process.platform,
    arch: process.arch,
    resources: process.resourcesPath,
  }));
  console.log(native);
  assert.equal(native.platform, process.platform);
  assert.equal(native.arch, process.arch);
  if (executablePath) {
    assert(native.packaged);
    assert.equal(
      native.version,
      JSON.parse(await fs.readFile("package.json", "utf8")).version,
    );
  }
  await page.locator("#welcomeDone").click();
  const fill = (id, v) => page.locator("#" + id).fill(v);
  const view = (name) =>
    page.locator('button[data-view="' + name + '"]').click();
  async function action(name, review = false) {
    console.log(name, review ? "review" : "execute");
    await page
      .locator(
        '[data-action="' +
          name +
          '"]' +
          (review ? '[data-dry="true"]' : name === "inspect" ? "" : ".primary"),
      )
      .click();
    await page.waitForFunction(
      () =>
        document.querySelector("#cancel").hidden &&
        ["Completed", "Needs attention"].includes(
          document.querySelector("#status").textContent,
        ),
    );
    if ((await page.locator("#status").textContent()) !== "Completed")
      throw Error(await page.locator("#result").textContent());
  }
  await fill("source", root);
  await action("inspect");
  await view("capture");
  await fill("name", "native");
  await fill("output", temp);
  await fill("capturePassword", password);
  await action("capture", true);
  await action("capture");
  assert((await fs.stat(snapshot)).size > 0);
  await fs.rm(root, { recursive: true });
  await view("restore");
  await fill("snapshot", snapshot);
  await fill("target", target);
  await fill("restorePassword", password);
  assert(!(await page.locator("#install").isChecked()));
  await action("restore", true);
  await assert.rejects(fs.stat(target), { code: "ENOENT" });
  await action("restore");
  assert.equal(
    await fs.readFile(path.join(target, "résumé.txt"), "utf8"),
    text,
  );
  assert.equal(git(target, "rev-parse", "HEAD"), head);
  for (const file of [".env", "installed", "started"])
    await assert.rejects(fs.stat(path.join(target, file)), { code: "ENOENT" });
  console.log(
    "PASS installed desktop capture, source removal, independent Git restore and default privacy",
  );
  const backend = native.packaged
    ? path.join(native.resources, "backend")
    : path.resolve("dist/backend");
  const load = (name) =>
    import(
      pathToFileURL(path.join(backend, "packages/core", name + ".js")).href
    );
  const { restore, verifyFromSnapshot } = await load("index");
  assert((await verifyFromSnapshot(target, snapshot, password)).ok);
  await assert.rejects(
    restore(snapshot, { target, password }),
    /already exists/,
  );
  const other = path.join(temp, "approved");
  await assert.rejects(
    restore(snapshot, { target: other, password: "wrong password here" }),
  );
  await assert.rejects(fs.stat(other), { code: "ENOENT" });
  const r = await restore(snapshot, {
    target: other,
    password,
    install: true,
    approveExecution: true,
  });
  assert(r.verification.ok);
  assert.equal(await fs.readFile(path.join(other, "installed"), "utf8"), "yes");
  const { runProject } = await load("startup");
  const review = await runProject(other, { dryRun: true });
  await runProject(other, {
    packageDirectory: ".",
    script: "dev",
    planId: review.id,
    approveExecution: true,
  });
  assert.equal(await fs.readFile(path.join(other, "started"), "utf8"), "yes");
  console.log(
    "PASS installed backend verification, no overwrite, wrong password, approved npm install and startup",
  );
} finally {
  await app?.close();
  await fs.rm(temp, { recursive: true, force: true, maxRetries: 5 });
}
