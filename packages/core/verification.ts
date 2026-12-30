import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import os from "node:os";
import http from "node:http";
import { scanEnvironment, environmentRequirements } from "./environment.ts";
import { nodeSatisfies, type DependencyPlan } from "./setup.ts";
import { execText } from "./processes.ts";
import { dbEnv } from "./index.ts";
import type { WorkspaceConfig } from "./types.ts";

export const stages = {
  authentication: "Snapshot authentication",
  requirements: "Project requirements",
  files: "Restored files",
  dependencies: "Dependency installation",
  runtimes: "Runtime compatibility",
  configuration: "Configuration",
  services: "Service access",
  approval: "Startup approval",
  process: "Project process",
  health: "Application health",
};
type Status =
  | "pending"
  | "running"
  | "passed"
  | "failed"
  | "blocked"
  | "unknown"
  | "cancelled"
  | "skipped";
export function check(
  id: keyof typeof stages,
  status: Status,
  summary: string,
  method: string,
  durationMs = 0,
) {
  return {
    id,
    name: stages[id],
    status,
    summary,
    method,
    durationMs: Math.round(durationMs),
    timestamp: new Date().toISOString(),
    retryable: ["blocked", "failed", "unknown", "cancelled"].includes(status),
    error: ["failed", "blocked"].includes(status) ? summary : undefined,
  };
}
export async function verification(root: string, plan: DependencyPlan) {
  const results = Object.keys(stages).map((key) =>
    check(
      key as keyof typeof stages,
      "unknown",
      "No evidence for this directory.",
      "Not verified",
    ),
  );
  const put = (result: ReturnType<typeof check>) =>
    (results[results.findIndex((x) => x.id === result.id)] = result);
  put(
    check(
      "requirements",
      plan.blockers.length
        ? "blocked"
        : plan.packages.length
          ? "passed"
          : "unknown",
      plan.packages.length +
        " packages detected, " +
        plan.blockers.length +
        " setup blockers. Review dependency setup.",
      "Manifest scan",
    ),
  );
  const tools = plan.tools.map(
    (t) =>
      t.name +
      " " +
      (t.version?.match(/\d+(?:\.\d+){0,3}/)?.[0] || "unavailable"),
  );
  const versions = plan.packages.map((p) => {
    if (p.requiredPython) {
      const actual = plan.tools
        .find((t) => t.name === "python3")
        ?.version?.match(/\d+\.\d+\.\d+/)?.[0];
      return actual
        ? nodeSatisfies(actual, p.requiredPython.replace(/,/g, " "))
        : false;
    }
    if (p.requiredNode) return p.nodeCompatible;
    return null;
  });
  put(
    check(
      "runtimes",
      plan.tools.some((t) => !t.version) || versions.includes(false)
        ? "blocked"
        : !versions.length || versions.includes(null)
          ? "unknown"
          : "passed",
      tools.join(", ") +
        " · Check undeclared or unsupported versions manually.",
      "Native tool versions and supported declarations",
    ),
  );
  // Check only direct npm package directories. Other managers may use virtual layouts.
  const npm = plan.packages.filter(
    (pkg) => pkg.manager === "npm" && pkg.dependencies.length,
  );
  if (npm.length) {
    let missing = 0,
      checked = 0;
    for (const pkg of npm)
      for (const name of pkg.dependencies) {
        if (
          checked >= 1000 ||
          !/^(@[a-z0-9_.-]+\/)?[a-z0-9_-][a-z0-9_.-]*$/i.test(name)
        )
          continue;
        checked++;
        const candidate = path.resolve(
          root,
          pkg.installAt,
          "node_modules",
          name,
          "package.json",
        );
        try {
          const real = await fs.realpath(candidate);
          if (
            !real.startsWith(root + path.sep) ||
            !(await fs.stat(real)).isFile()
          )
            missing++;
        } catch {
          missing++;
        }
      }
    put(
      check(
        "dependencies",
        "unknown",
        checked +
          " npm paths checked, " +
          missing +
          " absent or outside the workspace. Optional and hoisted packages may differ. Review install results.",
        "Direct npm package manifests only",
      ),
    );
  }
  const start = performance.now();
  try {
    const { files } = await scanEnvironment(root);
    const missing = environmentRequirements(files).flatMap((g) => g.missing);
    put(
      check(
        "configuration",
        missing.length
          ? "blocked"
          : !files.length || files.some((f) => f.note)
            ? "unknown"
            : "passed",
        missing.length
          ? "Supply missing or blank values for " + missing.join(", ")
          : files.length
            ? "Reviewed names only. Confirm the application loads these files."
            : "No environment schema detected.",
        "Local environment names and templates",
        performance.now() - start,
      ),
    );
  } catch {
    put(
      check(
        "configuration",
        "unknown",
        "Could not inspect configuration. Check file access.",
        "Environment scan",
        performance.now() - start,
      ),
    );
  }
  put(
    check(
      "approval",
      "pending",
      "Review and approve a launch command.",
      "Explicit consent",
    ),
  );
  return results;
}
// No redirects, project-provided hosts, credentials or response bodies.
export function healthProbe(
  port: number,
  signal?: AbortSignal,
): Promise<"ok" | "unavailable" | "unhealthy"> {
  if (!Number.isInteger(port) || port < 1024 || port > 65535)
    throw new Error("Choose a loopback health port from 1024 to 65535.");
  return new Promise((resolve) => {
    const req = http.get(
      { host: "127.0.0.1", port, path: "/health", agent: false, signal },
      (res) => {
        resolve(res.statusCode === 200 ? "ok" : "unhealthy");
        res.destroy();
      },
    );
    const timeout = setTimeout(() => req.destroy(), 1200);
    req.once("error", () => resolve("unavailable"));
    req.once("close", () => {
      clearTimeout(timeout);
      resolve("unavailable");
    });
  });
}
export async function serviceCheck(
  root: string,
  mapping: string,
  approved: boolean,
) {
  if (!approved || !path.isAbsolute(mapping))
    throw new Error(
      "Approve a trusted external mapping before querying services.",
    );
  const base = await fs.realpath(root),
    file = await fs.realpath(mapping);
  if (
    file.startsWith(base + path.sep) ||
    file === base ||
    (file !== path.resolve(mapping) &&
      (await fs.lstat(mapping)).isSymbolicLink())
  )
    throw new Error("Choose a trusted external mapping outside this project.");
  const start = performance.now();
  try {
    const handle = await fs.open(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    let config: WorkspaceConfig;
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 65536) throw new Error();
      config = JSON.parse(await handle.readFile("utf8"));
    } finally {
      await handle.close();
    }
    const databases = config.databases ?? [],
      volumes = config.volumes ?? [];
    if (databases.length + volumes.length > 32) throw new Error();
    for (const db of databases) {
      const env: NodeJS.ProcessEnv = await dbEnv(config, db);
      delete env.DEVTELEPORT_PASSWORD;
      const result = await execText(
        "psql",
        ["-X", "-w", "-At", "-c", "SELECT 1"],
        { cwd: os.tmpdir(), env, timeout: 5000, maxBuffer: 4096 },
      );
      if (result.stdout.trim() !== "1") throw new Error();
    }
    for (const v of volumes) {
      if (!/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/.test(v.volume))
        throw new Error();
      const result = await execText(
        "docker",
        ["volume", "inspect", "--format", "{{.Name}}", v.volume],
        {
          cwd: os.tmpdir(),
          timeout: 5000,
          maxBuffer: 4096,
          env: {
            PATH: process.env.PATH,
            HOME: process.env.HOME,
            DOCKER_HOST:
              process.platform === "win32"
                ? "npipe:////./pipe/docker_engine"
                : process.platform === "linux"
                  ? "unix:///var/run/docker.sock"
                  : "unix://" + path.join(os.homedir(), ".docker/run/docker.sock"),
          },
        },
      );
      if (result.stdout.trim() !== v.volume) throw new Error();
    }
    return check(
      "services",
      volumes.length || !databases.length ? "unknown" : "passed",
      databases.length +
        " database queries succeeded. " +
        volumes.length +
        " volume names confirmed. Application access remains unverified.",
      "SELECT 1 and local Docker volume inspect",
      performance.now() - start,
    );
  } catch {
    return check(
      "services",
      "blocked",
      "Check the external mapping, local services, permissions and native tools.",
      "Approved service probes",
      performance.now() - start,
    );
  }
}
