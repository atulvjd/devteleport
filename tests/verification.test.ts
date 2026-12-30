import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { once } from "node:events";
import { healthProbe, serviceCheck } from "../packages/core/verification.ts";
import { runProject } from "../packages/core/startup.ts";
test("health checks reject invalid ports and redirects, accept only 200 and ignore response data", async (t) => {
  assert.throws(() => healthProbe(80));
  let code = 302;
  const server = http.createServer((req, res) => {
    assert.equal(req.url, "/health");
    res.writeHead(code, { Location: "http://127.0.0.1:1/" });
    res.end("private data");
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const address = server.address();
  assert(address && typeof address === "object");
  assert.equal(await healthProbe(address.port), "unhealthy");
  code = 503;
  assert.equal(await healthProbe(address.port), "unhealthy");
  code = 200;
  assert.equal(await healthProbe(address.port), "ok");
});
test("review distinguishes blank configuration and missing tools from verified startup", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-check-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  await fs.writeFile(
    path.join(root, "package.json"),
    JSON.stringify({
      scripts: { start: "node -e 'process.exit(0)'" },
      engines: { node: ">=999.0.0" },
    }),
  );
  await fs.writeFile(
    path.join(root, ".env"),
    "EMPTY_DTP=\nHIDDEN=absolutely-private\n",
  );
  const plan = await runProject(root, { dryRun: true });
  assert("id" in plan && plan.id);
  assert.equal(plan.checks.length, 10);
  assert.equal(
    plan.checks.find((c) => c.id === "configuration")?.status,
    "blocked",
  );
  assert.equal(plan.checks.find((c) => c.id === "runtimes")?.status, "blocked");
  assert(!JSON.stringify(plan.checks).includes("absolutely-private"));
  const options = {
    planId: plan.id,
    approveExecution: true,
    packageDirectory: ".",
    script: "start",
  };
  const server = http.createServer();
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.close();
  });
  const addr = server.address();
  assert(addr && typeof addr === "object");
  await assert.rejects(
    runProject(root, { ...options, port: String(addr.port) }),
    /occupied/,
  );
  const result = await runProject(root, options);
  assert("pid" in result && result.pid);
  assert(
    !result.checks.some((c) => c.id === "health" && c.status === "passed"),
  );
  await assert.rejects(
    serviceCheck(root, path.join(root, "package.json"), false),
    /Approve/,
  );
  await assert.rejects(
    serviceCheck(root, path.join(root, "package.json"), true),
    /outside/,
  );
});
test("live review recognizes configured values and flags blank quoted values without emitting contents", async (t) => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-live-env-"));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  await fs.writeFile(
    path.join(directory, ".env"),
    'DTP_PRESENT=secretfixture\nDTP_EMPTY=" " # blank\n',
  );
  const review = await runProject(directory, { dryRun: true });
  const config = review.checks.find((c) => c.id === "configuration")!;
  assert.match(config.summary, /DTP_EMPTY/);
  assert.doesNotMatch(config.summary, /DTP_PRESENT|secretfixture/);
});
test("approved unavailable services report blockers without disclosing configuration", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-service-probe-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const src = path.join(root, "project"),
    file = path.join(root, "mapping.json");
  await fs.mkdir(src);
  for (const mapping of [
    {
      databases: [{ name: "test", connectionEnv: "DTP_TEST_UNCONFIGURED_027" }],
    },
    { volumes: [{ name: "test", volume: "dtp-missing-027-" + process.pid }] },
  ]) {
    await fs.writeFile(file, JSON.stringify(mapping));
    const result = await serviceCheck(src, file, true);
    assert.equal(result.status, "blocked");
    assert(!JSON.stringify(result).includes("DTP_TEST_UNCONFIGURED_027"));
  }
});
test("capture, export, import, restore, approved install, failed start and healthy retry", async (t) => {
  const {
    captureToStore,
    exportFromStore,
    importToStore,
    initStore,
    restoreFromStore,
  } = await import("../packages/core/store.ts");
  const { setupDirectory } = await import("../packages/core/setup.ts");
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-journey-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, "src"),
    target = path.join(root, "copy"),
    archive = path.join(root, "copy.dtp"),
    store = path.join(root, "store"),
    other = path.join(root, "imported"),
    password = "disposable integration passphrase";
  const listener = http.createServer();
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const addr = listener.address();
  assert(addr && typeof addr === "object");
  listener.close();
  await fs.mkdir(source);
  await initStore(store, password);
  await initStore(other, password);
  await fs.writeFile(
    path.join(source, "package.json"),
    JSON.stringify({
      name: "local-only",
      version: "1.0.0",
      scripts: { start: "node local.cjs" },
    }),
  );
  await fs.writeFile(
    path.join(source, "local.cjs"),
    `const fs=require('node:fs'); if(!fs.existsSync('attempt')){fs.writeFileSync('attempt','first');process.exit(5)};const server=require('node:http').createServer((req,res)=>{res.end('ok');setTimeout(()=>server.close(),120)});server.listen(${addr.port},'127.0.0.1');setTimeout(()=>process.exit(7),6000).unref()`,
  );
  const first = await captureToStore(store, {
    root: source,
    password,
    name: "test",
  });
  assert("checkpoint" in first);
  await exportFromStore(store, first.checkpoint, archive, password);
  const imported = await importToStore(other, archive, password);
  await restoreFromStore(other, imported.checkpoint, { target, password });
  const setup = await setupDirectory(target);
  const installed = await setupDirectory(
    target,
    true,
    true,
    undefined,
    undefined,
    { expectedPlanId: setup.id },
  );
  assert(installed.installation);
  const review = await runProject(target, { dryRun: true });
  const opts = {
    planId: review.id,
    approveExecution: true,
    packageDirectory: ".",
    script: "start",
    port: String(addr.port),
  };
  await assert.rejects(runProject(target, opts), /stopped/);
  const result = await runProject(target, opts);
  assert(result.checks.some((c) => c.id === "health" && c.status === "passed"));
  assert.equal(result.checks.at(-1)?.status, "unknown");
});

test("duplicate env keys respect the final assignment and never expose values", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-duplicate-env-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, ".env");
  for (const blank of ["", "  # intentionally empty", '" " # blank', "''"]) {
    for (const emptyLast of [true, false]) {
      const lines = [
        "DTP_DUPLICATE_027=private-fixture-content",
        "export DTP_DUPLICATE_027=" + blank,
      ];
      await fs.writeFile(
        file,
        (emptyLast ? lines : lines.reverse()).join("\r\n") + "\r\n",
      );
      const result = await runProject(dir, { dryRun: true });
      const check = result.checks.find((c) => c.id === "configuration");
      assert.equal(check?.status, emptyLast ? "blocked" : "passed");
      assert.equal(check?.summary.includes("DTP_DUPLICATE_027"), emptyLast);
      assert(!JSON.stringify(result).includes("private-fixture-content"));
    }
  }
});
