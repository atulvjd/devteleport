import { check, verification, healthProbe } from "./verification.ts";
import net from "node:net";
import fs from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { scanEnvironment, readEnvironmentFile } from "./environment.ts";
import { setupDirectory } from "./setup.ts";
import { execText } from "./processes.ts";
import {
  activityLineSink,
  activitySecrets,
  type ActivityOutput,
} from "./activity.ts";

/** Review the exact manifest-backed command before running project code. */
export async function runProject(
  directory: string,
  options: {
    port?: string;
    onCheck?: (event: ReturnType<typeof check>) => void;
    packageDirectory?: string;
    script?: string;
    dryRun?: boolean;
    planId?: string;
    approveExecution?: boolean;
    onLog?: (event: ActivityOutput) => void;
  },
) {
  const root = await fs.realpath(directory);
  const plan = await setupDirectory(root);
  const commands = plan.packages.flatMap((pkg) =>
    ["npm", "pnpm", "yarn", "bun"].includes(pkg.manager)
      ? pkg.scripts.map((script) => ({
          directory: pkg.directory,
          script: script.name,
          command: [pkg.manager, "run", script.name],
          definition: script.command,
        }))
      : [],
  );
  if (options.dryRun)
    return {
      root,
      id: plan.id,
      checks: await verification(root, plan),
      environmentFiles: (await scanEnvironment(root)).files.map(
        (file) => file.path,
      ),
      commands,
      warning:
        "Starting a project executes its scripts with your user permissions. Review the command and project first.",
    };
  if (
    !options.approveExecution ||
    !options.planId ||
    options.planId !== plan.id
  )
    throw new Error(
      "Review startup commands again and explicitly approve the current plan before running.",
    );
  const selected = commands.find(
    (command) =>
      command.directory === options.packageDirectory &&
      command.script === options.script,
  );
  if (!selected)
    throw new Error("Choose a startup command from the reviewed project.");
  const cwd = await fs.realpath(path.resolve(root, selected.directory));
  if (cwd !== root && !cwd.startsWith(root + path.sep))
    throw new Error("Startup directory escapes project");
  const env = { ...process.env };
  delete env.DEVTELEPORT_PASSWORD;
  delete env.NODE_OPTIONS;
  delete env.ELECTRON_RUN_AS_NODE;
  const secrets = activitySecrets();
  // Mask values from project env files in displayed logs, without loading them into
  // the process environment. Frameworks retain their own env-file semantics.
  for (const name of await fs.readdir(cwd)) {
    if (!/^\.env(?:\.|$)/.test(name)) continue;
    const file = path.join(cwd, name),
      stat = await fs.lstat(file);
    if (!stat.isFile() || stat.size > 1024 * 1024) continue;
    const handle = await fs.open(
      file,
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
      const text = await readEnvironmentFile(handle);
      if (text === null) continue;
      for (const match of text.matchAll(
        /^[ \t]*(?:export[ \t]+)?[A-Za-z_][A-Za-z0-9_]*[ \t]*=[ \t]*([^\r\n]*)$/gm,
      )) {
        const raw = match[1].trim();
        const quoted = raw.match(/^"((?:\\.|[^"\\])*)"|^'([^']*)'|^`([^`]*)`/);
        let value = quoted
          ? (quoted[1] ?? quoted[2] ?? quoted[3])
          : raw.split("#", 1)[0].trim();
        if (quoted?.[1] !== undefined)
          value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r");
        if (raw.length >= 4) secrets.push(raw);
        if (value.length >= 4) secrets.push(value);
      }
    } finally {
      await handle.close();
    }
  }
  const stdout = activityLineSink(
    (text) => options.onLog?.({ stream: "stdout", text }),
    secrets,
  );
  const stderr = activityLineSink(
    (text) => options.onLog?.({ stream: "stderr", text }),
    secrets,
  );
  const port = options.port === undefined ? undefined : Number(options.port);
  if (port !== undefined) {
    if (!/^\d{4,5}$/.test(options.port!) || port < 1024 || port > 65535)
      throw new Error("Choose a loopback health port from 1024 to 65535.");
    await new Promise<void>((resolve, reject) => {
      const server = net.createServer((socket) => socket.destroy());
      server.once("error", () =>
        reject(
          new Error(
            "Health port already occupied or unavailable. Stop the prior process or choose another port.",
          ),
        ),
      );
      server.listen(port, "127.0.0.1", () => server.close(() => resolve()));
    });
  }
  const started = performance.now(),
    controller = new AbortController();
  const events: ReturnType<typeof check>[] = [];
  function record(event: ReturnType<typeof check>) {
    events.push(event);
    options.onCheck?.(event);
  }
  record(
    check(
      "approval",
      "passed",
      "Reviewed startup command approved.",
      "Current manifest plan",
    ),
  );
  let pid: number | undefined,
    startedAt: string | undefined,
    timer: ReturnType<typeof setTimeout> | undefined;
  async function poll() {
    const state = await healthProbe(port!, controller.signal);
    if (controller.signal.aborted) return;
    const elapsed = performance.now() - started;
    if (state === "ok")
      record(
        check(
          "health",
          "passed",
          "HTTP 200 on /health. Endpoint response verified only.",
          "Loopback GET",
          elapsed,
        ),
      );
    else if (elapsed >= 15000)
      record(
        check(
          "health",
          "failed",
          "Health endpoint did not return 200. Check the service and port.",
          "Loopback GET",
          elapsed,
        ),
      );
    else timer = setTimeout(poll, 500);
  }
  try {
    const manager = plan.tools.find((tool) => tool.name === selected.command[0])?.file;
    if (!manager) throw new Error("Install the reviewed package manager before starting.");
    await execText(manager, selected.command.slice(1), {
      cwd,
      env,
      streamOnly: true,
      onSpawn: (value) => {
        pid = value;
        startedAt = new Date().toISOString();
        record(
          check(
            "process",
            "running",
            "Started PID " + pid + ".",
            "Supervised spawn",
            performance.now() - started,
          ),
        );
        record(
          check(
            "health",
            port ? "running" : "unknown",
            port
              ? "Checking local /health."
              : "No health endpoint selected. Process activity alone cannot verify readiness.",
            "Launch policy",
          ),
        );
        if (port) void poll();
      },
      onOutput: (stream, chunk) =>
        (stream === "stdout" ? stdout : stderr).write(chunk),
    });
    record(
      check(
        "process",
        "passed",
        "Process exited with code 0. No running application verified.",
        "Process exit",
        performance.now() - started,
      ),
    );
    return {
      root,
      command: selected,
      state: "exited",
      exitCode: 0,
      pid,
      startedAt,
      durationMs: Math.round(performance.now() - started),
      checks: events,
    };
  } catch (error) {
    record(
      check(
        "process",
        "failed",
        "Startup stopped. Exit code " +
          ((error as { exitCode?: number }).exitCode ?? "unavailable") +
          ". Review filtered logs.",
        "Process exit",
        performance.now() - started,
      ),
    );
    throw new Error(
      "Project process stopped or exited unsuccessfully. Review the live log for details.",
    );
  } finally {
    controller.abort();
    clearTimeout(timer);
    record(
      check(
        "health",
        "unknown",
        "Process stopped. No current health evidence.",
        "Process exit",
      ),
    );
    stdout.end();
    stderr.end();
  }
}
