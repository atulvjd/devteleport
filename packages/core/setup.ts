import fs from "node:fs/promises";
import { constants, createReadStream } from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { execText, throwIfCancelled } from "./processes.ts";
import {
  activityLineSink,
  activitySecrets,
  redactActivityText,
  type ActivityOutput,
} from "./activity.ts";
import { findExecutable } from "./platform.ts";
import type { SnapshotEntry } from "./types.ts";
import {
  isEcosystemMetadata,
  planEcosystems,
  executeEcosystem,
} from "./ecosystems.ts";
import { pythonMetadata, planPython, executePython } from "./python-setup.ts";

const maximum = 1024 * 1024;
// Only these deliberately written messages may be shown in a failed review.
// Native JSON parser errors can contain project file bodies or credentials.
class DependencyReviewError extends Error {}
const ignored = new Set([
  "node_modules",
  ".git",
  ".devteleport",
  "dist",
  "build",
  "coverage",
  "vendor",
  ".next",
  ".yarn",
  ".venv",
  "venv",
  ".gradle",
  ".dart_tool",
  ".pub-cache",
  "target",
  "bin",
  "obj",
  "__pycache__",
  ".tox",
  ".mypy_cache",
  ".pytest_cache",
]);
const lockManagers: Record<string, string> = {
  "package-lock.json": "npm",
  "npm-shrinkwrap.json": "npm",
  "pnpm-lock.yaml": "pnpm",
  "yarn.lock": "yarn",
  "bun.lock": "bun",
  "bun.lockb": "bun",
};
const relevant = (file: string) => {
  const parts = file.split("/");
  return (
    !parts
      .slice(0, -1)
      .some(
        (p) =>
          ignored.has(p) ||
          (p.startsWith(".") && ![".cargo", ".mvn", ".bundle"].includes(p)),
      ) &&
    (parts.at(-1) === "package.json" ||
      parts.at(-1)! in lockManagers ||
      [
        "pnpm-workspace.yaml",
        ".nvmrc",
        ".node-version",
        ".env.example",
        ".env.sample",
        ".env.template",
        ".npmrc",
        ".yarnrc.yml",
        ".pnpmfile.cjs",
        "bunfig.toml",
      ].includes(parts.at(-1)!) ||
      isEcosystemMetadata(file) ||
      pythonMetadata(file))
  );
};
type Tool = { name: string; file: string | null; version: string | null };
export type DependencyPackage = {
  ecosystem?: string;
  runtimeTools?: string[];
  dependencyGroups?: Record<string, string[]>;
  installKey?: string;
  directory: string;
  name: string;
  framework: string;
  manager: string;
  requiredPython?: string | null;
  requiredNode: string | null;
  requiredManager: string | null;
  nodeCompatible: boolean | null;
  dependencies: string[];
  installAt: string;
  command: string[];
  scripts: { name: string; command: string }[];
  environmentKeys: string[];
  blockers: string[];
  warnings: string[];
};
export type DependencyPlan = {
  id: string;
  packages: DependencyPackage[];
  tools: Tool[];
  inputs: { path: string; checksum: string; size: number }[];
  blockers: string[];
  warnings: string[];
};
export type InstallationReport = {
  root: string;
  state: "not-started" | "running" | "installed" | "failed" | "cancelled";
  packages: {
    key?: string;
    ecosystem?: string;
    directory: string;
    command: string;
    manager?: string;
    managerVersion?: string;
    startedAt?: string;
    completedAt?: string;
    durationMs?: number;
    exitCode?: number;
    verification?: "manager-exit-only";
    state:
      | "pending"
      | "running"
      | "installed"
      | "failed"
      | "cancelled"
      | "not-run"
      | "not-selected";
  }[];
  message?: string;
};
export type SetupOptions = {
  expectedPlanId?: string;
  installDirectories?: string[];
  onInstallState?: (report: InstallationReport) => void;
};
const sha = (bytes: Buffer | string) =>
  crypto.createHash("sha256").update(bytes).digest("hex");
const join = (dir: string, name: string) =>
  dir === "." ? name : dir + "/" + name;

// A conservative subset of Node engine ranges. Unknown syntax requires manual
// checking instead of treating an unverified version as compatible.
export function nodeSatisfies(version: string, range: string): boolean | null {
  const actual = version.replace(/^v/, "").match(/^(\d+)\.(\d+)\.(\d+)$/);
  if (!actual) return null;
  const current = actual.slice(1).map(Number);
  const compare = (v: number[]) => {
    for (let i = 0; i < 3; i++)
      if (current[i] !== v[i]) return current[i] > v[i] ? 1 : -1;
    return 0;
  };
  const groups = range
    .trim()
    .split(/\s*\|\|\s*/)
    .map((group) => {
      if (["*", "x", ""].includes(group)) return true;
      const tokens = group.replace(/(>=|<=|>|<|\^|~|=)\s+/g, "$1").split(/\s+/);
      const values = tokens.map((token): boolean | null => {
        const m = token.match(
          /^(>=|<=|>|<|\^|~|=)?v?(\d+)(?:\.(\d+|x|\*))?(?:\.(\d+|x|\*))?$/,
        );
        if (!m) return null;
        const op = m[1] || "",
          parts = [m[2], m[3], m[4]],
          count = parts.findIndex(
            (p) => p === undefined || p === "x" || p === "*",
          ),
          precision = count === -1 ? 3 : count,
          lower = parts.map((p) => (/^\d+$/.test(p || "") ? Number(p) : 0)),
          n = compare(lower);
        if (op === ">=") return n >= 0;
        if (op === ">")
          return precision === 3
            ? n > 0
            : compare(
                precision === 1
                  ? [lower[0] + 1, 0, 0]
                  : [lower[0], lower[1] + 1, 0],
              ) >= 0;
        if (op === "<=")
          return precision === 3
            ? n <= 0
            : compare(
                precision === 1
                  ? [lower[0] + 1, 0, 0]
                  : [lower[0], lower[1] + 1, 0],
              ) < 0;
        if (op === "<") return n < 0;
        if (op === "^") {
          const upper =
            lower[0] > 0 || precision === 1
              ? [lower[0] + 1, 0, 0]
              : lower[1] > 0 || precision === 2
                ? [0, lower[1] + 1, 0]
                : [0, 0, lower[2] + 1];
          return n >= 0 && compare(upper) < 0;
        }
        if (op === "~")
          return (
            n >= 0 &&
            compare(
              precision === 1
                ? [lower[0] + 1, 0, 0]
                : [lower[0], lower[1] + 1, 0],
            ) < 0
          );
        return precision === 3
          ? n === 0
          : current.slice(0, precision).every((p, i) => p === lower[i]);
      });
      return values.includes(false)
        ? false
        : values.includes(null)
          ? null
          : true;
    });
  return groups.includes(true) ? true : groups.includes(null) ? null : false;
}

function toolEnvironment(manager?: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    COREPACK_ENABLE_NETWORK: "0",
    COREPACK_ENABLE_PROJECT_SPEC: "0",
    COREPACK_ENABLE_AUTO_PIN: "0",
    GOTOOLCHAIN: "local",
    RUSTUP_AUTO_INSTALL: "0",
    UV_PYTHON_DOWNLOADS: "never",
    UV_NO_MANAGED_PYTHON: "1",
    YARN_IGNORE_PATH: "1",
  };
  delete env.DEVTELEPORT_PASSWORD;
  delete env.DEVTELEPORT_NEWER_PASSWORD;
  delete env.NODE_OPTIONS;
  if (manager === "pnpm") {
    // pnpm also has its own version downloader, separate from Corepack.
    // Versions are checked in our preflight; use the already-installed tool.
    env.pnpm_config_pm_on_fail = "ignore";
    env.npm_config_manage_package_manager_versions = "false";
  }
  return env;
}
async function toolsFor(names: string[]): Promise<Tool[]> {
  const allowed = new Set([
    "node",
    "npm",
    "pnpm",
    "yarn",
    "bun",
    "python3",
    "uv",
    "poetry",
    "java",
    "mvn",
    "gradle",
    "go",
    "cargo",
    "rustc",
    "ruby",
    "bundle",
    "php",
    "composer",
    "dotnet",
    "dart",
    "flutter",
  ]);
  const dirs = (process.env.PATH || "")
    .split(path.delimiter)
    .filter(path.isAbsolute);
  return Promise.all(
    [...new Set(names)].map(async (name) => {
      if (!allowed.has(name)) return { name, file: null, version: null };
      const file = await findExecutable(name, dirs);
      let version: string | null = null;
      if (file)
        try {
          // Never probe package managers from inside an untrusted project.
          const out = await execText(
            file,
            name === "go"
              ? ["version"]
              : name === "java"
                ? ["-version"]
                : ["--version"],
            {
              cwd: os.tmpdir(),
              env: toolEnvironment(name),
              timeout: 5000,
              maxBuffer: 65536,
            },
          );
          const output = (out.stdout + "\n" + out.stderr).trim();
          version =
            output.match(
              /(?:Gradle|Apache Maven|go version go|Bundler version|PHP|ruby|Python|cargo|rustc|Dart SDK version:|Flutter|(?:openjdk|java) version)\s+["']?([^\s"']+)/i,
            )?.[1] ||
            output
              .split("\n")
              .find((line) => /\d+\.\d+/.test(line))
              ?.trim()
              .slice(0, 200) ||
            null;
        } catch {}
      return { name, file, version };
    }),
  );
}

export async function planDependencies(
  entries: SnapshotEntry[],
  read: (entry: SnapshotEntry) => Promise<Buffer>,
): Promise<DependencyPlan> {
  const files = entries.filter((e) => e.type === "file" && relevant(e.path));
  const manifests = files.filter(
    (e) => path.posix.basename(e.path) === "package.json",
  );
  if (manifests.length > 100)
    throw new DependencyReviewError(
      "Dependency review supports at most 100 package manifests. Split this workspace before automatic installation.",
    );
  const byPath = new Map(files.map((e) => [e.path, e]));
  const readText = async (file: string) => {
    const e = byPath.get(file);
    if (!e) return null;
    if ((e.size ?? 0) > maximum)
      throw new DependencyReviewError("Setup metadata exceeds 1 MiB: " + file);
    const bytes = await read(e);
    if (bytes.length !== e.size || sha(bytes) !== e.checksum)
      throw new DependencyReviewError(
        "Setup metadata checksum mismatch: " + file,
      );
    return bytes.toString("utf8");
  };
  const parsed = new Map<string, Record<string, any>>();
  for (const file of manifests.sort((a, b) => a.path.localeCompare(b.path))) {
    let value;
    const text = (await readText(file.path))!;
    try {
      value = JSON.parse(text);
    } catch {
      throw new DependencyReviewError("Invalid package.json: " + file.path);
    }
    if (!value || typeof value !== "object" || Array.isArray(value))
      throw new DependencyReviewError("Invalid package.json: " + file.path);
    parsed.set(path.posix.dirname(file.path), value);
  }
  const workspacePatterns = new Map<string, string[]>();
  const managedRuntimeWorkspaces = new Set<string>();
  for (const [dir, pkg] of parsed) {
    let patterns = pkg.workspaces?.packages ?? pkg.workspaces;
    const yaml = await readText(join(dir, "pnpm-workspace.yaml"));
    if (yaml !== null) {
      if (
        /^\s*["']?(?:useNodeVersion|executionEnv|devEngines|engines|nodeVersion|runtime|tools)["']?\s*:/m.test(
          yaml,
        )
      )
        managedRuntimeWorkspaces.add(dir);
      // Only the literal package list is interpreted, never YAML tags/code.
      const field = yaml.match(
        /^(?:packages|["']packages["'])[ \t]*:([^\n]*)/m,
      );
      if (
        /(?:^|[\s:[,{])[&*!][^\s'"#]/m.test(yaml.replace(/#[^\n]*/g, "")) ||
        yaml
          .split("\n")
          .some(
            (line) =>
              line.trim() &&
              !/^\s/.test(line) &&
              !line.startsWith("#") &&
              !/^[A-Za-z][A-Za-z0-9_-]*:[ \t]*/.test(line),
          )
      )
        throw new DependencyReviewError(
          "Review " +
            join(dir, "pnpm-workspace.yaml") +
            ": complex YAML keys, merges, aliases and tags require manual setup review.",
        );
      if (
        !field &&
        // Settings-only support is deliberately literal: YAML merges, aliases,
        // quoted/indented keys or tagged documents could hide package/runtime
        // configuration. Keep these under manual review.
        (/(?:^|[\s:[,{])[&*!][^\s'"#]/m.test(yaml.replace(/#[^\n]*/g, "")) ||
          yaml
            .split("\n")
            .some(
              (line) =>
                line.trim() &&
                !line.trim().startsWith("#") &&
                !/^[A-Za-z][A-Za-z0-9_-]*:[ \t]*/.test(line) &&
                !/^\s+-\s+/.test(line),
            ))
      )
        throw new DependencyReviewError(
          "Review " +
            join(dir, "pnpm-workspace.yaml") +
            ": settings-only automatic setup requires literal top-level settings and lists. Complex YAML needs manual review.",
        );
      const section = yaml.match(
        /^packages:[ \t]*(?:#[^\n]*)?\r?\n((?:[ \t]+[^\n]*\n?)*)/m,
      )?.[1];
      // pnpm allows settings-only files: absent packages means root only.
      // An explicit empty list is also root only. Unsupported present syntax
      // must still block automatic execution rather than guess ownership.
      patterns =
        !field || /^\s*\[\s*\]\s*(?:#.*)?$/.test(field[1])
          ? []
          : section
              ?.split("\n")
              .filter((line) => line.trim() && !line.trim().startsWith("#"))
              .map((line) =>
                line
                  .match(/^\s*-\s*['"]?([^'"#]+?)['"]?\s*(?:#.*)?$/)?.[1]
                  ?.trim(),
              );
      if (
        !patterns ||
        (field &&
          !patterns.length &&
          !/^\s*\[\s*\]\s*(?:#.*)?$/.test(field[1])) ||
        patterns.some((p: unknown) => typeof p !== "string")
      )
        throw new DependencyReviewError(
          "Review " +
            join(dir, "pnpm-workspace.yaml") +
            ": automatic setup supports a literal packages list, packages: [], or a settings-only file without packages. Restore files only if manual setup is needed.",
        );
    }
    if (patterns !== undefined) {
      if (
        !Array.isArray(patterns) ||
        patterns.some(
          (p) =>
            typeof p !== "string" ||
            p.includes("..") ||
            p.startsWith("/") ||
            p.includes("\\"),
        )
      )
        throw new DependencyReviewError(
          "Unsupported workspace package patterns in " +
            join(dir, "package.json"),
        );
      workspacePatterns.set(dir, patterns);
    }
  }
  const managerFor = (dir: string) => {
    const declared = parsed.get(dir)?.packageManager;
    const locks = [
      ...new Set(
        Object.entries(lockManagers)
          .filter(([name]) => byPath.has(join(dir, name)))
          .map(([, manager]) => manager),
      ),
    ];
    const manager =
      typeof declared === "string"
        ? declared.split("@")[0]
        : locks.length === 1
          ? locks[0]
          : "npm";
    return {
      manager,
      conflict:
        locks.length > 1 || (locks.length === 1 && locks[0] !== manager),
    };
  };
  const packages: DependencyPackage[] = [];
  for (const [dir, pkg] of parsed) {
    const owners = [...workspacePatterns]
      .filter(([owner, patterns]) => {
        const relative = path.posix.relative(owner, dir);
        return (
          relative &&
          !relative.startsWith("../") &&
          patterns.some(
            (p) => !p.startsWith("!") && path.posix.matchesGlob(relative, p),
          ) &&
          !patterns.some(
            (p) =>
              p.startsWith("!") && path.posix.matchesGlob(relative, p.slice(1)),
          )
        );
      })
      .sort((a, b) => b[0].length - a[0].length);
    const installAt = owners[0]?.[0] ?? dir;
    const { manager, conflict } = managerFor(installAt);
    const dependencyGroups: Record<string, string[]> = {};
    for (const [field, group] of [
      ["dependencies", "runtime"],
      ["devDependencies", "development"],
      ["optionalDependencies", "optional"],
      ["peerDependencies", "peer"],
    ]) {
      const value = pkg[field];
      if (
        value !== undefined &&
        (!value ||
          typeof value !== "object" ||
          Array.isArray(value) ||
          Object.values(value).some((entry) => typeof entry !== "string"))
      )
        throw new DependencyReviewError(
          "Invalid dependency declarations in " + join(dir, "package.json"),
        );
      dependencyGroups[group] = Object.keys(value || {}).sort();
    }
    const deps = [...new Set(Object.values(dependencyGroups).flat())].sort();
    const frameworks: [string, string][] = [
      ["next", "Next.js"],
      ["@strapi/strapi", "Strapi"],
      ["vite", "Vite"],
      ["express", "Express"],
      ["@angular/core", "Angular"],
      ["nuxt", "Nuxt"],
      ["react", "React"],
      ["vue", "Vue"],
    ];
    const blockers: string[] = [],
      warnings: string[] = [];
    if (
      pkg.devEngines?.runtime ||
      pkg.engines?.runtime ||
      pkg.pnpm?.executionEnv?.nodeVersion
    )
      blockers.push(
        "This project requests a managed runtime download. Configure its runtime manually before automatic setup.",
      );
    if (managedRuntimeWorkspaces.has(installAt))
      blockers.push(
        "Review the workspace's managed runtime settings manually before automatic setup.",
      );
    if (!["npm", "pnpm", "yarn", "bun"].includes(manager))
      blockers.push(
        `Automatic ${manager} installation is not supported yet. Install this package manually.`,
      );
    if (conflict)
      blockers.push(
        "Conflicting package managers or lockfiles. Keep the intended manager and lockfile, then review again.",
      );
    let node = typeof pkg.engines?.node === "string" ? pkg.engines.node : null;
    const pin =
      (await readText(join(dir, ".nvmrc"))) ??
      (await readText(join(dir, ".node-version")));
    if (pin) warnings.push("Runtime version hint: " + pin.trim().slice(0, 100));
    if (!node && pin) node = pin.trim();
    const declaredManager = parsed.get(installAt)?.packageManager;
    const requiredManager =
      typeof declaredManager === "string" && /^[a-z]+@\d/.test(declaredManager)
        ? declaredManager.split("@")[1].split("+")[0]
        : null;
    if (
      installAt !== dir &&
      typeof pkg.packageManager === "string" &&
      pkg.packageManager.split("@")[0] !== manager
    )
      blockers.push(
        "This package declares a different manager from its workspace root. Review the workspace configuration before installing.",
      );
    const locked =
      manager === "npm"
        ? byPath.has(join(installAt, "package-lock.json")) ||
          byPath.has(join(installAt, "npm-shrinkwrap.json"))
        : manager === "pnpm"
          ? byPath.has(join(installAt, "pnpm-lock.yaml"))
          : manager === "yarn"
            ? byPath.has(join(installAt, "yarn.lock"))
            : byPath.has(join(installAt, "bun.lock")) ||
              byPath.has(join(installAt, "bun.lockb"));
    if (!locked)
      warnings.push(
        "No lockfile: installation resolves dependency versions and creates a new lockfile.",
      );
    const environmentKeys = new Set<string>();
    for (const name of [".env.example", ".env.sample", ".env.template"]) {
      const text = await readText(join(dir, name));
      for (const m of text?.matchAll(
        /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/gm,
      ) ?? [])
        environmentKeys.add(m[1]);
    }
    const scripts = Object.entries(pkg.scripts || {})
      .filter(
        ([name, command]) =>
          /^(dev(?::[a-zA-Z0-9_-]+)?|develop|start)$/.test(name) &&
          typeof command === "string",
      )
      .map(([name, command]) => ({
        name,
        command: String(command).slice(0, 2000),
      }));
    packages.push({
      ecosystem: "Node.js",
      runtimeTools: ["node"],
      dependencyGroups,
      directory: dir,
      name: typeof pkg.name === "string" ? pkg.name.slice(0, 200) : dir,
      framework:
        frameworks.find(([key]) => deps.includes(key))?.[1] ?? "Node.js",
      manager,
      requiredNode: node,
      requiredManager:
        requiredManager ??
        (typeof pkg.engines?.[manager] === "string"
          ? pkg.engines[manager]
          : null),
      nodeCompatible: null,
      dependencies: deps,
      installAt,
      command:
        manager === "pnpm"
          ? [
              "pnpm",
              "install",
              locked ? "--frozen-lockfile" : "--no-frozen-lockfile",
              "--prod=false",
              "--dev=false",
              "--optional",
            ]
          : manager === "npm"
            ? [
                manager,
                locked ? "ci" : "install",
                "--no-audit",
                "--no-fund",
                "--include=dev",
                "--include=optional",
                "--include=peer",
              ]
            : [manager, "install", ...(locked ? ["--frozen-lockfile"] : [])],
      scripts,
      environmentKeys: [...environmentKeys].sort(),
      blockers,
      warnings,
    });
  }
  packages.push(
    ...(await planPython(files, readText)),
    ...(await planEcosystems(files, readText)),
  );
  if (packages.length > 100)
    throw new DependencyReviewError(
      "Dependency review supports at most 100 projects. Split this workspace before automatic installation.",
    );
  packages.sort(
    (a, b) =>
      (a.directory === "." ? 0 : a.directory.split("/").length) -
        (b.directory === "." ? 0 : b.directory.split("/").length) ||
      a.directory.localeCompare(b.directory),
  );
  const tools = packages.length
    ? await toolsFor([
        ...packages.flatMap((p) => [...(p.runtimeTools || []), p.manager]),
      ])
    : [];
  for (const pkg of packages) {
    for (const name of new Set([...(pkg.runtimeTools || []), pkg.manager])) {
      const tool = tools.find((t) => t.name === name);
      if (!tool?.version)
        pkg.blockers.push(
          `Install a working native ${name} tool before automatic dependency installation.`,
        );
    }
    if (pkg.manager === "yarn") {
      const major = Number(
        tools.find((tool) => tool.name === "yarn")?.version?.split(".")[0],
      );
      const locked = byPath.has(join(pkg.installAt, "yarn.lock"));
      pkg.command = [
        "yarn",
        "install",
        ...(locked ? [major >= 2 ? "--immutable" : "--frozen-lockfile"] : []),
        ...(major < 2 ? ["--production=false", "--non-interactive"] : []),
      ];
    }
    if (pkg.requiredManager) {
      const tool = tools.find((t) => t.name === pkg.manager);
      if (
        tool?.version &&
        nodeSatisfies(tool.version, pkg.requiredManager) !== true
      )
        pkg.blockers.push(
          `${pkg.manager} ${pkg.requiredManager} is declared by this project. Install that version explicitly, then review again.`,
        );
    }
    if (pkg.requiredNode && tools.find((t) => t.name === "node")?.version) {
      pkg.nodeCompatible = nodeSatisfies(
        tools.find((t) => t.name === "node")!.version!,
        pkg.requiredNode,
      );
      if (pkg.nodeCompatible !== true)
        pkg.blockers.push(
          pkg.nodeCompatible === false
            ? `Node ${pkg.requiredNode} is required; the installed Node version does not match.`
            : `Check Node engine range ${pkg.requiredNode} manually before installing.`,
        );
    }
  }
  const inputs = files
    .map((e) => ({ path: e.path, checksum: e.checksum!, size: e.size! }))
    .sort((a, b) => a.path.localeCompare(b.path));
  // Approval binds the reviewed native toolchain as well as project metadata.
  const id = sha(JSON.stringify({ inputs, tools }));
  return {
    id,
    inputs,
    packages,
    tools,
    blockers: packages.flatMap((p) =>
      p.blockers.map((b) => `${p.directory}: ${b}`),
    ),
    warnings: [
      "Installation uses the network and may execute project/dependency lifecycle scripts with your user permissions. It does not start your application.",
      "Credentials and system tools are configured separately. Environment hints show names only; they are not a complete credential check.",
    ],
  };
}

async function checkedPath(root: string, relative: string) {
  if (
    path.posix.isAbsolute(relative) ||
    relative.split("/").some((p) => p === "..") ||
    relative.includes("\\")
  )
    throw new Error("Unsafe setup path");
  let file = root;
  for (const part of relative.split("/").filter((p) => p !== ".")) {
    file = path.join(file, part);
    if ((await fs.lstat(file)).isSymbolicLink())
      throw new Error("Setup refuses symbolic-link package paths: " + relative);
  }
  return file;
}
function selectionBlockers(plan: DependencyPlan, selected?: string[]) {
  if (selected === undefined) return plan.blockers;
  const locations = plan.packages.filter(
    (pkg) => pkg.directory === pkg.installAt,
  );
  if (
    !Array.isArray(selected) ||
    !selected.length ||
    new Set(selected).size !== selected.length ||
    selected.some(
      (key) =>
        !locations.some((pkg) => (pkg.installKey || pkg.directory) === key),
    )
  )
    throw new Error(
      "Select one or more distinct installation folders from the reviewed project.",
    );
  return plan.packages
    .filter((pkg) => selected.includes(pkg.installKey || pkg.installAt))
    .flatMap((pkg) =>
      pkg.blockers.map((message) => `${pkg.directory}: ${message}`),
    );
}
export async function installDependencies(
  root: string,
  plan: DependencyPlan,
  approved: boolean,
  progress?: (phase: string) => void,
  onLog?: (event: ActivityOutput) => void,
  sensitiveValues: string[] = [],
  options: SetupOptions = {},
) {
  if (!approved)
    throw new Error(
      "Dependency installation requires explicit execution approval.",
    );
  const blockers = selectionBlockers(plan, options.installDirectories);
  if (blockers.length)
    throw new Error(
      "Dependency preflight needs attention: " + blockers.join(" "),
    );
  if (
    options.expectedPlanId !== undefined &&
    (!/^[a-f0-9]{64}$/.test(options.expectedPlanId) ||
      options.expectedPlanId !== plan.id)
  )
    throw new Error(
      "Dependency review changed. Review the current project and tools again before installing.",
    );
  const keyFor = (pkg: DependencyPackage) => pkg.installKey || pkg.directory;
  const locations = plan.packages.filter((p) => p.directory === p.installAt),
    selected = options.installDirectories;
  root = await fs.realpath(root);
  const report: InstallationReport = {
    root,
    state: "running",
    packages: locations.map((pkg) => ({
      ...(pkg.installKey ? { key: pkg.installKey } : {}),
      ...(pkg.ecosystem ? { ecosystem: pkg.ecosystem } : {}),
      directory: pkg.directory,
      command: pkg.command.join(" "),
      state:
        !selected || selected.includes(keyFor(pkg))
          ? "pending"
          : "not-selected",
    })),
  };
  const emit = () =>
    options.onInstallState?.({
      ...report,
      packages: report.packages.map((pkg) => ({ ...pkg })),
    });
  emit();
  // Recheck every reviewed input before executing, including between packages:
  // a root lifecycle script must not silently change the CMS install plan.
  async function verifyInputs() {
    for (const input of plan.inputs) {
      const file = await checkedPath(root, input.path),
        hash = crypto.createHash("sha256");
      if ((await fs.lstat(file)).size !== input.size)
        throw new Error(
          "Dependency inputs changed; review again: " + input.path,
        );
      const handle = await fs.open(
        file,
        constants.O_RDONLY | constants.O_NOFOLLOW,
      );
      let bytes = 0;
      for await (const chunk of handle.createReadStream()) {
        bytes += chunk.length;
        if (bytes > input.size)
          throw new Error("Dependency input grew; review again: " + input.path);
        hash.update(chunk);
      }
      if (hash.digest("hex") !== input.checksum)
        throw new Error(
          "Dependency inputs changed; review again: " + input.path,
        );
    }
  }
  const completed: { directory: string; command: string; state: string }[] = [];
  try {
    await verifyInputs();
    for (const pkg of locations.filter(
      (p) => !selected || selected.includes(keyFor(p)),
    )) {
      throwIfCancelled();
      if (completed.length) await verifyInputs();
      const cwd = await checkedPath(root, pkg.directory),
        tool = plan.tools.find((t) => t.name === pkg.manager)!;
      const status = report.packages.find(
        (p) => (p.key || p.directory) === keyFor(pkg),
      )!;
      status.state = "running";
      status.manager = pkg.manager;
      status.managerVersion = tool.version ?? undefined;
      status.startedAt = new Date().toISOString();
      const installationStarted = performance.now();
      emit();
      progress?.(`Installing dependencies: ${pkg.directory} (${pkg.manager})`);
      const secrets = activitySecrets(process.env, sensitiveValues);
      const sinks = {
        stdout: activityLineSink(
          (text) => onLog?.({ stream: "stdout", text }),
          secrets,
        ),
        stderr: activityLineSink(
          (text) => onLog?.({ stream: "stderr", text }),
          secrets,
        ),
      };
      onLog?.({
        stream: "system",
        text: redactActivityText(
          `[${pkg.directory}] $ ${pkg.command.join(" ")}`,
          secrets,
        ),
      });
      try {
        const env = toolEnvironment(pkg.manager);
        const run = async (
          file: string,
          args: string[],
          overrideEnv?: NodeJS.ProcessEnv,
        ) => {
          const resolved = path.isAbsolute(file)
            ? file
            : plan.tools.find((entry) => entry.name === file)?.file;
          if (!resolved)
            throw new Error("Reviewed native tool is unavailable: " + file);
          throwIfCancelled();
          return execText(resolved, args, {
            cwd,
            env: overrideEnv || env,
            timeout: 3600000,
            maxBuffer: 8 * 1024 * 1024,
            ...(onLog
              ? {
                  onOutput: (stream: "stdout" | "stderr", chunk: Buffer) =>
                    sinks[stream].write(chunk),
                }
              : {}),
          });
        };
        const handled =
          (await executePython(
            pkg,
            cwd,
            tool.file!,
            run,
            env,
            plan.tools.find((entry) => entry.name === "python3")?.file ||
              undefined,
          )) || (await executeEcosystem(pkg, cwd, tool.file!, run, env));
        if (!handled) await run(tool.file!, pkg.command.slice(1));
      } catch (error) {
        const code = (error as { exitCode?: number })?.exitCode;
        if (typeof code === "number") status.exitCode = code;
        status.state = "failed";
        // Raw tool output can contain registry credentials, URLs or script output.
        throw new Error(
          `Dependency installation failed in ${pkg.directory} (${pkg.ecosystem || pkg.manager}). Restored files and earlier successful installs remain. Review network access, package-manager script policy and the project's dependency requirements, then review and retry installation. The displayed command can also be run in a trusted terminal. Tool output was withheld to protect credentials.`,
        );
      } finally {
        status.completedAt = new Date().toISOString();
        status.durationMs = Math.round(performance.now() - installationStarted);
        sinks.stdout.end();
        sinks.stderr.end();
      }
      progress?.(`Dependencies installed: ${pkg.directory}`);
      completed.push({
        directory: pkg.directory,
        command: pkg.command.join(" "),
        state: "installed",
      });
      status.state = "installed";
      status.exitCode = 0;
      status.verification = "manager-exit-only";
      emit();
    }
    report.state = "installed";
    emit();
  } catch (error) {
    let cancelled = false;
    try {
      throwIfCancelled();
    } catch {
      cancelled = true;
    }
    report.state = cancelled ? "cancelled" : "failed";
    for (const pkg of report.packages) {
      if (pkg.state === "running" || (cancelled && pkg.state === "failed"))
        pkg.state = cancelled ? "cancelled" : "failed";
      else if (pkg.state === "pending") pkg.state = "not-run";
    }
    report.message = cancelled
      ? "Dependency installation was cancelled. Files and completed installations remain."
      : "Dependency installation stopped. Files and completed installations remain. Review before retrying.";
    emit();
    throw error;
  }
  return {
    state: "installed",
    completed,
    report,
    startup: plan.packages.map((p) => ({
      directory: p.directory,
      commands: p.scripts.map((s) => p.manager + " run " + s.name),
      environmentKeys: p.environmentKeys,
    })),
    note: "Dependency installation completed. Configure credentials/services and run the displayed startup commands. Application readiness has not been tested.",
  };
}

export async function reviewDependencies(
  entries: SnapshotEntry[],
  read: (entry: SnapshotEntry) => Promise<Buffer>,
): Promise<DependencyPlan> {
  try {
    return await planDependencies(entries, read);
  } catch (error) {
    throwIfCancelled();
    // Unsupported project metadata must not prevent an ordinary files-only
    // restore of an otherwise valid archive. It does prevent code execution.
    return {
      id: "",
      inputs: [],
      packages: [],
      tools: [],
      blockers: [
        ...(error instanceof DependencyReviewError ? [error.message] : []),
        "Dependency metadata could not be reviewed. Check package.json and workspace configuration manually, or restore with dependency installation off.",
      ],
      warnings: [],
    };
  }
}

export async function setupDirectory(
  directory: string,
  install = false,
  approved = false,
  progress?: (phase: string) => void,
  onLog?: (event: ActivityOutput) => void,
  options: SetupOptions = {},
) {
  const root = await fs.realpath(directory),
    entries: SnapshotEntry[] = [];
  let visited = 0;
  async function walk(dir: string) {
    for (const entry of await fs.readdir(path.join(root, dir), {
      withFileTypes: true,
    })) {
      // Restore adds this reserved directory outside the workspace entry budget.
      if (!dir && entry.name === ".devteleport" && entry.isDirectory()) continue;
      if (++visited > 50000)
        throw new Error(
          "Setup scan exceeds 50,000 entries. Choose a smaller project.",
        );
      if (entry.isSymbolicLink() || ignored.has(entry.name)) continue;
      const relative = dir ? dir + "/" + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (
          !entry.name.startsWith(".") ||
          [".cargo", ".mvn", ".bundle"].includes(entry.name)
        )
          await walk(relative);
      } else if (entry.isFile() && relevant(relative)) {
        const file = path.join(root, relative),
          stat = await fs.stat(file),
          hash = crypto.createHash("sha256");
        if (stat.size > 32 * maximum)
          throw new Error("Setup input exceeds 32 MiB: " + relative);
        const handle = await fs.open(
          file,
          constants.O_RDONLY | constants.O_NOFOLLOW,
        );
        for await (const chunk of handle.createReadStream()) hash.update(chunk);
        entries.push({
          type: "file",
          path: relative,
          mode: stat.mode & 0o777,
          data: "",
          size: stat.size,
          checksum: hash.digest("hex"),
        });
      }
    }
  }
  await walk("");
  const plan = await planDependencies(entries, async (entry) => {
    const file = await checkedPath(root, entry.path),
      handle = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const chunks: Buffer[] = [];
      let total = 0;
      for await (const chunk of handle.createReadStream({ autoClose: false })) {
        total += chunk.length;
        if (total > maximum)
          throw new Error("Setup metadata grew beyond 1 MiB");
        chunks.push(chunk);
      }
      return Buffer.concat(chunks);
    } finally {
      await handle.close();
    }
  });
  plan.id = sha(JSON.stringify({ root, id: plan.id }));
  const blockers = selectionBlockers(plan, options.installDirectories);
  return {
    root,
    ...plan,
    blockers,
    ...(install
      ? {
          installation: await installDependencies(
            root,
            plan,
            approved,
            progress,
            onLog,
            [],
            options,
          ),
        }
      : {}),
  };
}
