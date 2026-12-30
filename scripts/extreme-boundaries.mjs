import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import {
  capture,
  restore,
} from "../dist/desktop/mac-arm64/DevTeleport.app/Contents/Resources/backend/packages/core/index.js";
import { runProject } from "../dist/desktop/mac-arm64/DevTeleport.app/Contents/Resources/backend/packages/core/startup.js";
import { healthProbe } from "../dist/desktop/mac-arm64/DevTeleport.app/Contents/Resources/backend/packages/core/verification.js";
const temp = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-limits-"));
const source = path.join(temp, "source"),
  deps = path.join(source, "node_modules"),
  target = path.join(temp, "restored");
const options = {
  root: source,
  format: 2,
  includeIgnored: true,
  password: "only disposable data 027",
  name: "boundary",
  output: temp,
};
try {
  await fs.mkdir(deps, { recursive: true });
  await fs.writeFile(
    path.join(source, ".env"),
    "DTP_BOUNDARY_KEY=synthetic-value-027\nDTP_BOUNDARY_KEY=\n",
  );
  await fs.writeFile(
    path.join(source, "package.json"),
    '{"name":"local-test","version":"1.0.0"}',
  );
  for (let i = 0; i < 50048; i += 64)
    await Promise.all(
      Array.from({ length: 64 }, (_, j) =>
        fs.writeFile(path.join(deps, String(i + j)), ""),
      ),
    );
  await assert.rejects(
    capture({ ...options, dryRun: true }),
    /50,000|Too many workspace entries/,
  );
  assert.deepEqual(await fs.readdir(temp), ["source"]);
  console.log("PASS 50,048 dependency files rejected, no archive published");
  const result = await capture({ ...options, excludeGenerated: true });
  await fs.rm(source, { recursive: true });
  const restored = await restore(result.output, {
    target,
    password: options.password,
  });
  assert(restored.verification.ok);
  await assert.rejects(fs.stat(path.join(target, "node_modules")), {
    code: "ENOENT",
  });
  const review = await runProject(target, { dryRun: true });
  const config = review.checks.find((c) => c.id === "configuration");
  assert.equal(config.status, "blocked");
  assert.match(config.summary, /DTP_BOUNDARY_KEY/);
  assert(!JSON.stringify(review).includes("synthetic-value-027"));
  console.log(
    "PASS retry excludes dependencies, preserves opted-in .env and detects final blank assignment without exposing the value",
  );
  const server = http.createServer((req, res) => {
    if (req.url !== "/health") return res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const port = server.address().port;
    const states = await Promise.all(
      Array.from({ length: 50 }, () => healthProbe(port)),
    );
    assert(states.every((state) => state === "unavailable"));
    console.log("PASS 50 simultaneous stalled HTTP probes never marked ready");
  } finally {
    server.closeAllConnections();
    server.close();
  }
} finally {
  await fs.rm(temp, { recursive: true, force: true });
}
