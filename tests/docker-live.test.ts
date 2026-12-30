import { prepareFixtureImage } from "./docker-fixture-image.ts";
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { capture, restore, startServices } from "../packages/core/index.ts";
const docker = (...args) =>
  execFileSync("docker", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
test("live named-volume capture and independent restore; existing-volume refusal; Compose startup", async (t) => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), "dtp-docker-live-")),
    id = crypto.randomBytes(6).toString("hex"),
    source = "dtp-source-" + id,
    dest = "dtp-dest-" + id,
    project = "dtp-" + id;
  t.after(async () => {
    try {
      docker(
        "compose",
        "-p",
        project,
        "-f",
        path.join(temp, "compose.yaml"),
        "down",
        "--volumes",
      );
    } catch {}
    for (const v of [source, dest])
      try {
        docker("volume", "rm", v);
      } catch {}
    await fs.rm(temp, { recursive: true, force: true });
  });
  prepareFixtureImage("python:3.13-alpine");
  docker("volume", "create", source);
  docker(
    "run",
    "--rm",
    "--network",
    "none",
    "--mount",
    `type=volume,src=${source},dst=/data`,
    "python:3.13-alpine",
    "python",
    "-c",
    "import os;open('/data/record.txt','w').write('volume data survived independently');os.chown('/data/record.txt',1000,1000);os.chmod('/data/record.txt',0o600)",
  );
  const root = path.join(temp, "project");
  await fs.mkdir(root);
  await fs.writeFile(
    path.join(root, "devteleport.json"),
    JSON.stringify({ volumes: [{ name: "data", volume: source }] }),
  );
  const password = "docker volume integration password";
  const a = await capture({
    root,
    name: "volumes",
    output: temp,
    password,
    includeVolumes: true,
  });
  docker("volume", "rm", source);
  await fs.rm(root, { recursive: true });
  const cfg = path.join(temp, "target.json");
  await fs.writeFile(
    cfg,
    JSON.stringify({ volumes: [{ name: "data", volume: dest }] }),
  );
  await restore(a.output, {
    password,
    target: path.join(temp, "restored"),
    restoreVolumes: true,
    approveVolumes: true,
    dbConfig: cfg,
  });
  assert.equal(
    docker(
      "run",
      "--rm",
      "--network",
      "none",
      "--mount",
      `type=volume,src=${dest},dst=/data,readonly`,
      "python:3.13-alpine",
      "python",
      "-c",
      "print(open('/data/record.txt').read())",
    ),
    "volume data survived independently",
  );
  assert.equal(
    docker(
      "run",
      "--rm",
      "--network",
      "none",
      "--mount",
      `type=volume,src=${dest},dst=/data,readonly`,
      "python:3.13-alpine",
      "python",
      "-c",
      "import os;print(os.stat('/data/record.txt').st_uid)",
    ),
    "1000",
  );
  await assert.rejects(
    restore(a.output, {
      password,
      target: path.join(temp, "refused"),
      restoreVolumes: true,
      approveVolumes: true,
      dbConfig: cfg,
    }),
    /already exists/,
  );
  await fs.writeFile(
    path.join(temp, "compose.yaml"),
    `name: ${project}\nservices:\n  worker:\n    image: python:3.13-alpine\n    command: [python, -c, "import time;time.sleep(120)"]\n`,
  );
  await assert.rejects(startServices(temp), /approve-execution/);
  await startServices(temp, true);
  assert(
    docker(
      "compose",
      "-f",
      path.join(temp, "compose.yaml"),
      "ps",
      "--status",
      "running",
      "--services",
    ).includes("worker"),
  );
});
test("malicious volume symlinks are rejected and the newly owned target volume is removed", async () => {
  const { restoreVolume } = await import("../packages/core/docker.ts");
  const { execFileSync } = await import("node:child_process");
  const volume = "dtp-malicious-" + crypto.randomBytes(6).toString("hex");
  const data = execFileSync("python3", [
    "-c",
    "import tarfile,io,sys;buf=io.BytesIO();t=tarfile.open(fileobj=buf,mode='w:gz');m=tarfile.TarInfo('escape');m.type=tarfile.SYMTYPE;m.linkname='/etc';t.addfile(m);t.close();sys.stdout.buffer.write(buf.getvalue())",
  ]);
  await assert.rejects(restoreVolume(volume, data), /adapter failed/);
  assert.throws(() => docker("volume", "inspect", volume));
});
test("oversized volume members are refused before archive expansion", async () => {
  const { restoreVolume } = await import("../packages/core/docker.ts");
  const { execFileSync } = await import("node:child_process");
  const volume = "dtp-expansion-" + crypto.randomBytes(6).toString("hex");
  const data = execFileSync("python3", [
    "-c",
    // Header only: Python 3.13+ refuses addfile() without data for a nonzero size.
    "import tarfile,gzip,sys;m=tarfile.TarInfo('huge');m.size=134217729;sys.stdout.buffer.write(gzip.compress(m.tobuf()))",
  ]);
  await assert.rejects(restoreVolume(volume, data), /adapter failed/);
  assert.throws(() => docker("volume", "inspect", volume));
});
