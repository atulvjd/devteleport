#!/usr/bin/env node
import type {
  CaptureOptions,
  CliOptions,
  RestoreOptions,
} from "../../packages/core/types.ts";
import {
  initStore,
  captureToStore,
  importToStore,
  listStore,
  previewCheckpointDeletion,
  deleteCheckpoint,
  recoverLease,
  exportFromStore,
  restoreFromStore,
  fsckStore,
  fsckSnapshot,
} from "../../packages/core/store.ts";
import { scanEnvironment } from "../../packages/core/environment.ts";
import { serviceCheck } from "../../packages/core/verification.ts";
import { runProject } from "../../packages/core/startup.ts";
import { setupDirectory } from "../../packages/core/setup.ts";
import {
  activitySecrets,
  redactActivityText,
} from "../../packages/core/activity.ts";
import {
  inspect,
  capture,
  restore,
  verify,
  history,
  composePlan,
  startServices,
  recover,
  verifyFromSnapshot,
} from "../../packages/core/index.ts";
import {
  generateSigningKeys,
  signSnapshot,
  verifySignature,
} from "../../packages/core/signatures.ts";
import { snapshotMetadata } from "../../packages/core/stream-v2.ts";
import {
  receiveSnapshot,
  sendSnapshot,
  readPairing,
} from "../../packages/core/transfer.ts";
import { diagnostics } from "../../packages/core/platform.ts";
import { shutdownChildren } from "../../packages/core/processes.ts";
import { cleanupRecovery } from "../../packages/core/recovery.ts";
import {
  diffSnapshots,
  diffSnapshotWithDirectory,
} from "../../packages/core/diff.ts";
import * as fs from "node:fs/promises";
import readline from "node:readline";
import { Writable } from "node:stream";
async function password(): Promise<string> {
  if (process.env.DEVTELEPORT_PASSWORD) return process.env.DEVTELEPORT_PASSWORD;
  if (!process.stdin.isTTY)
    throw new Error("Set DEVTELEPORT_PASSWORD in noninteractive use.");
  process.stderr.write("Snapshot passphrase (hidden): ");
  const sink = new Writable({
    write(chunk, encoding, callback) {
      callback();
    },
  });
  const rl = readline.createInterface({
    input: process.stdin,
    output: sink,
    terminal: true,
  });
  return new Promise<string>((resolve) =>
    rl.question("", (answer) => {
      rl.close();
      process.stderr.write("\n");
      resolve(answer);
    }),
  );
}
let stopping = false;
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, () => {
    if (stopping) return;
    stopping = true;
    shutdownChildren().finally(() => process.exit(130));
  });
const raw = process.argv.slice(2),
  command = raw.shift(),
  options: CliOptions = {},
  positional = [];
const valued = new Set([
  "name",
  "output",
  "target",
  "root",
  "db-config",
  "snapshot",
  "key",
  "verify-key",
  "format",
  "cleanup",
  "exclude",
  "pairing",
  "pairing-output",
  "bind",
  "advertise",
  "port",
  "timeout",
  "plan-id",
  "install-at",
  "base",
  "env-file",
  "package-directory",
  "script",
  "store",
]);
const flags = new Set([
  "dry-run",
  "include-db",
  "include-volumes",
  "include-ignored",
  "exclude-generated",
  "restore-volumes",
  "approve-volumes",
  "start",
  "approve-cleanup",
  "approve-receive",
  "approve-peer",
  "resume",
  "restore-db",
  "install",
  "approve-execution",
  "approve-db",
  "include-git",
]);
try {
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      if (!valued.has(k) && !flags.has(k))
        throw new Error(`Unknown option: ${a}`);
      if (valued.has(k) && (!raw[i + 1] || raw[i + 1].startsWith("--")))
        throw new Error(`Missing value: ${a}`);
      if (k === "env-file") {
        options.envFiles ??= [];
        const file = raw[++i];
        if (file !== "none") options.envFiles.push(file);
        continue;
      }
      if (k === "exclude") {
        options.exclusions ??= [];
        options.exclusions.push(raw[++i]);
        continue;
      }
      if (k === "install-at") {
        options.installDirectories ??= [];
        options.installDirectories.push(raw[++i]);
        continue;
      }
      (options as Record<string, string | boolean>)[
        k.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      ] = valued.has(k) ? raw[++i] : true;
    } else positional.push(a);
  }
  if (
    (command !== "store-delete" || options.installDirectories !== undefined) &&
    !["setup", "run-project"].includes(command ?? "") &&
    (options.planId !== undefined || options.installDirectories !== undefined)
  )
    throw new Error("--plan-id and --install-at are supported only by setup.");
  if (
    options.store !== undefined &&
    ![
      "store-capture",
      "store-delete",
      "store-import",
      "store-export",
      "store-restore",
    ].includes(command ?? "")
  )
    throw new Error(
      "--store is supported by store-capture, store-import, store-export and store-restore.",
    );
  if (process.env.DEVTELEPORT_PROGRESS === "1") {
    const secrets = activitySecrets();
    options.onInstallState = (report) =>
      process.stderr.write(
        "DTP_PROGRESS:" +
          JSON.stringify({ kind: "installation", report }) +
          "\n",
      );
    let outputBytes = 0,
      outputLimited = false;
    options.onLog = ({ stream, text }) => {
      const safe = redactActivityText(text, secrets);
      if ((outputBytes += Buffer.byteLength(safe)) > 1024 * 1024) {
        if (!outputLimited)
          process.stderr.write(
            "DTP_PROGRESS:" +
              JSON.stringify({
                kind: "output",
                stream: "system",
                text: "[Console output limit reached; operation continues]",
              }) +
              "\n",
          );
        outputLimited = true;
        return;
      }
      process.stderr.write(
        "DTP_PROGRESS:" +
          JSON.stringify({ kind: "output", stream, text: safe }) +
          "\n",
      );
    };
    let last = 0;
    options.onProgress = (phase) => {
      const now = Date.now();
      if (
        now - last < 100 &&
        (phase.startsWith("Staging ") || phase.startsWith("Restoring "))
      )
        return;
      last = now;
      process.stderr.write(
        "DTP_PROGRESS:" +
          JSON.stringify({ phase: redactActivityText(phase, secrets) }) +
          "\n",
      );
    };
  }
  if (options.format !== undefined) {
    const format = Number(options.format);
    if (format !== 1 && format !== 2)
      throw new Error("--format must be 1 or 2");
    options.format = format;
  }
  let result;
  switch (command) {
    case "store-init":
      if (!positional[0])
        throw new Error("Provide a new snapshot store directory");
      result = await initStore(positional[0], await password());
      break;
    case "store-capture":
      if (!options.store) throw new Error("Provide --store DIRECTORY");
      result = await captureToStore(options.store, {
        ...options,
        root: options.root ?? positional[0] ?? ".",
        password: await password(),
      });
      break;
    case "store-import":
      if (!options.store || !positional[0])
        throw new Error("Provide an archive and --store DIRECTORY");
      result = await importToStore(
        options.store,
        positional[0],
        await password(),
        options.base,
      );
      break;
    case "store-unlock":
      if (positional.length !== 2 || options.dryRun || !options.approveCleanup)
        throw new Error(
          "Use store-unlock DIR LEASE --approve-cleanup after fsck.",
        );
      result = await recoverLease(
        positional[0],
        await password(),
        positional[1],
        true,
      );
      break;
    case "store-delete": {
      if (!options.store || positional.length !== 1)
        throw new Error("Choose one checkpoint and --store DIR");
      result =
        options.dryRun || !options.approveCleanup
          ? await previewCheckpointDeletion(
              options.store,
              positional[0],
              await password(),
            )
          : await deleteCheckpoint(
              options.store,
              positional[0],
              await password(),
              options.planId || "",
              true,
              options.onProgress,
            );
      break;
    }
    case "store-list":
      if (!positional[0]) throw new Error("Provide the store directory");
      result = await listStore(positional[0], await password());
      break;
    case "store-export":
      if (!options.store || !positional[0] || !options.target)
        throw new Error(
          "Provide a checkpoint ID, --store DIRECTORY and --target FILE.dtp",
        );
      result = await exportFromStore(
        options.store,
        positional[0],
        options.target,
        await password(),
      );
      break;
    case "store-restore":
      if (!options.store || !positional[0] || !options.target)
        throw new Error(
          "Provide a checkpoint ID, --store DIRECTORY and --target NEW_DIRECTORY",
        );
      result = await restoreFromStore(options.store, positional[0], {
        ...options,
        password: await password(),
      });
      break;
    case "fsck": {
      if (!positional[0])
        throw new Error("Provide a store directory or archive file");
      const pass = await password();
      result = (await fs.stat(positional[0])).isDirectory()
        ? await fsckStore(positional[0], pass)
        : await fsckSnapshot(positional[0], pass, options.base);
      if (!result.ok) process.exitCode = 2;
      break;
    }
    case "keygen":
      if (!options.target) throw new Error("Provide --target key prefix");
      result = await generateSigningKeys(options.target, await password());
      break;
    case "sign":
      if (!positional[0] || !options["key"])
        throw new Error("Provide snapshot and --key encrypted-private.pem");
      result = await signSnapshot(
        positional[0],
        options["key"],
        await password(),
      );
      break;
    case "check-signature":
      if (!positional[0] || !options["key"])
        throw new Error("Provide snapshot and --key trusted-public.pem");
      result = await verifySignature(positional[0], options["key"]);
      break;
    case "snapshot-info":
      if (!positional[0]) throw new Error("Provide a snapshot path");
      {
        const metadata = await snapshotMetadata(
          positional[0],
          await password(),
          options.base,
        );
        result = {
          ...metadata,
          files: metadata.files.map(({ data, ...f }) => f),
          databases: metadata.databases.map(({ data, ...d }) => d),
          volumes: (metadata.volumes ?? []).map(({ data, ...v }) => v),
        };
      }
      break;
    case "pairing-info":
      if (!options.pairing)
        throw new Error("Provide --pairing descriptor.json");
      {
        const pairing = await readPairing(options.pairing);
        result = {
          receiver: pairing.receiver,
          host: pairing.host,
          port: pairing.port,
          fingerprint: pairing.fingerprint,
          expiresAt: pairing.expiresAt,
        };
      }
      break;
    case "receive":
      if (!options.target || !options.pairingOutput)
        throw new Error(
          "Provide --target new-snapshot.dtp and --pairing-output descriptor.json",
        );
      {
        const receiver = await receiveSnapshot({
          target: options.target,
          pairingFile: options.pairingOutput,
          approve: Boolean(options.approveReceive),
          bind: options.bind,
          advertise: options.advertise,
          port: options.port ? Number(options.port) : undefined,
          timeoutMs: options.timeout
            ? Number(options.timeout) * 1000
            : undefined,
          resume: options.resume,
          onReady: (ready) =>
            process.stderr.write(
              "DTP_PROGRESS:" +
                JSON.stringify({
                  phase:
                    "Receiver ready; share the protected pairing descriptor out of band",
                  ready,
                }) +
                "\n",
            ),
        });
        try {
          result = await receiver.completion;
        } finally {
          await receiver.close();
        }
      }
      break;
    case "send":
      if (!positional[0] || !options.pairing)
        throw new Error("Provide a snapshot and --pairing descriptor.json");
      {
        let last = 0;
        result = await sendSnapshot(positional[0], options.pairing, {
          approve: Boolean(options.approvePeer),
          password: await password(),
          onProgress: (bytes) => {
            if (Date.now() - last > 200) {
              options.onProgress?.("Transferred " + bytes + " bytes");
              last = Date.now();
            }
          },
        });
      }
      break;
    case "diagnostics":
      result = await diagnostics();
      break;
    case "inspect":
      result = await inspect(options.root ?? positional[0] ?? ".");
      break;
    case "environment":
      result = await scanEnvironment(options.root ?? positional[0] ?? ".");
      break;
    case "check-services":
      result = await serviceCheck(
        positional[0] || ".",
        options.dbConfig || "",
        !!options.approveExecution && !options.dryRun,
      );
      break;
    case "run-project":
      result = await runProject(options.root ?? positional[0] ?? ".", {
        ...options,
        onCheck: (event) =>
          process.stderr.write(
            process.env.DEVTELEPORT_PROGRESS === "1"
              ? "DTP_PROGRESS:" +
                  JSON.stringify({ kind: "verification", event }) +
                  "\n"
              : event.name +
                  " · " +
                  event.status +
                  " · " +
                  event.summary +
                  "\n",
          ),
        onLog:
          options.onLog ?? ((event) => process.stderr.write(event.text + "\n")),
      });
      break;
    case "setup":
      result = await setupDirectory(
        options.root ?? positional[0] ?? ".",
        Boolean(options.install && !options.dryRun),
        Boolean(options.approveExecution),
        options.onProgress,
        options.onLog,
        {
          expectedPlanId: options.planId,
          installDirectories: options.installDirectories,
          onInstallState: options.onInstallState,
        },
      );
      break;
    case "capture":
      options.format ??= 2;
      if (options.base) options.password = await password();
      if (!options.dryRun) {
        const review = await capture({ ...options, dryRun: true });
        process.stderr.write(
          JSON.stringify(
            {
              root: "report" in review ? review.report?.root : undefined,
              fileCount: review.fileCount,
              omitted: review.omitted,
              warnings: review.warnings,
            },
            null,
            2,
          ) + "\n",
        );
        options.password = await password();
      }
      result = await capture(options);
      break;
    case "restore":
      if (options["verifyKey"])
        await verifySignature(positional[0], options["verifyKey"]);
      if (!positional[0]) throw new Error("Provide a snapshot path");
      result = await restore(positional[0], {
        ...options,
        password: await password(),
      });
      break;
    case "verify":
      result = options["snapshot"]
        ? await verifyFromSnapshot(
            positional[0] ?? ".",
            options["snapshot"],
            await password(),
            options.base,
          )
        : await verify(positional[0] ?? ".");
      if (!result.ok) process.exitCode = 2;
      break;
    case "diff": {
      if (!positional[0])
        throw new Error(
          "Provide a snapshot, then a folder or --snapshot NEWER.dtp",
        );
      const pass = await password();
      const opts = {
        includeGit: Boolean(options["includeGit"]),
        base: options.base,
      };
      result = options["snapshot"]
        ? await diffSnapshots(
            positional[0],
            options["snapshot"],
            pass,
            process.env.DEVTELEPORT_NEWER_PASSWORD ?? pass,
            opts,
          )
        : await diffSnapshotWithDirectory(
            positional[0],
            positional[1] ?? ".",
            pass,
            opts,
          );
      if (!result.identical) process.exitCode = 2;
      break;
    }
    case "recover":
      result = options.cleanup
        ? await cleanupRecovery(
            options.cleanup,
            Boolean(options.approveCleanup),
          )
        : await recover(positional[0] ?? ".");
      break;
    case "history":
      result = await history(positional[0] ?? ".");
      break;
    case "services":
      result = options["start"]
        ? await startServices(
            options.root ?? positional[0] ?? ".",
            options.approveExecution,
          )
        : await composePlan(options.root ?? positional[0] ?? ".");
      break;
    case "export":
    case "import": {
      if (!positional[0] || !options.target)
        throw new Error("Provide a snapshot and --target destination.dtp");
      const { readSnapshot } = await import("../../packages/core/index.ts");
      await snapshotMetadata(positional[0], await password(), options.base);
      await fs.copyFile(
        positional[0],
        options.target,
        fs.constants.COPYFILE_EXCL,
      );
      result = { file: options.target, verified: true };
      break;
    }
    default:
      if (command && command !== "help" && command !== "--help")
        throw new Error("Unknown command: " + command);
      result = {
        usage:
          "devteleport store-init DIR | store-capture PROJECT --store DIR | store-import FILE --store DIR [--base FULL.dtp] | store-unlock DIR LEASE --approve-cleanup | store-delete ID --store DIR [--plan-id ID --approve-cleanup] | store-list DIR | store-export ID --store DIR --target FILE.dtp | store-restore ID --store DIR --target NEW_DIR [--dry-run] | fsck STORE_OR_ARCHIVE [--base FULL.dtp] | environment DIR | check-services DIR --db-config FILE --approve-execution | run-project DIR --dry-run | run-project DIR --package-directory DIR --script NAME [--port HEALTH_PORT] --plan-id ID --approve-execution | inspect | capture --name NAME [--include-db] [--include-volumes] [--include-ignored] [--exclude-generated] [--env-file PATH] [--base FULL.dtp] [--dry-run] | restore FILE --target DIR [--base FULL.dtp] [--dry-run] | setup DIR [--install --approve-execution] [--dry-run] | verify DIR [--snapshot FILE] | diff FILE [DIR | --snapshot NEWER] [--include-git] | recover DIR | history DIR | services DIR [--start --approve-execution] | export/import FILE --target FILE | keygen --target PREFIX | sign FILE --key PRIVATE | check-signature FILE --key PUBLIC",
        security:
          "Encrypted snapshots require a passphrase. Never put passphrases in command arguments. Use interactive input or DEVTELEPORT_PASSWORD.",
        database:
          "capture --include-db; restore --restore-db --approve-db --db-config TRUSTED_CONFIG",
        install:
          "restore --install --approve-execution installs reviewed dependencies using supported native project managers; setup DIR previews detected projects; setup DIR --install --approve-execution retries installation. Build files, plugins and lifecycle scripts may execute. Runtimes must already be available.",
      };
  }
  console.log(JSON.stringify(result, null, 2));
} catch (caught) {
  const e = caught as NodeJS.ErrnoException;
  const message =
    e.code === "EACCES" || e.code === "EPERM"
      ? "Could not access the selected path. Check its permissions or choose another location."
      : e.code === "ENOENT"
        ? "The selected file or directory does not exist. Check the path and try again."
        : e.message;
  console.error(`DevTeleport: ${message}`);
  process.exitCode = 1;
}
