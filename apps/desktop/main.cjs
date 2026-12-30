const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  utilityProcess,
  Menu,
  nativeTheme,
  shell,
  Notification,
  clipboard,
} = require("electron");
const path = require("node:path");
const fs = require("node:fs/promises");
const { finished: streamFinished } = require("node:stream/promises");
const applicationRoot = app.isPackaged
  ? app.getAppPath()
  : path.join(__dirname, "../..");
const applicationVersion = require(
  path.join(applicationRoot, "package.json"),
).version;
let running = null;
let setupReview = null;
const storeReviews = new Map();
if (process.env.DEVTELEPORT_USER_DATA)
  app.setPath("userData", process.env.DEVTELEPORT_USER_DATA);
let win;
let creatingWindow = false,
  pendingSnapshot = null;
const { pathToFileURL } = require("node:url");
const backendRoot = app.isPackaged
  ? path.join(process.resourcesPath, "backend")
  : path.join(__dirname, "../../dist/backend");
let discoveredDirectories = [];
const platformModule = () =>
  import(
    pathToFileURL(path.join(backendRoot, "packages/core/platform.js")).href
  );
const activityModule = () =>
  import(
    pathToFileURL(path.join(backendRoot, "packages/core/activity.js")).href
  );
const consoleSecrets = new Set();

const cli = app.isPackaged
  ? path.join(process.resourcesPath, "backend/entry.cjs")
  : path.join(__dirname, "../../dist/backend/entry.cjs");
async function createWindow() {
  if (creatingWindow) return;
  creatingWindow = true;
  try {
    discoveredDirectories = await (await platformModule()).searchDirectories();
    let savedAppearance = "system";
    try {
      const settings = JSON.parse(
        await fs.readFile(
          path.join(app.getPath("userData"), "workspace-settings.json"),
          "utf8",
        ),
      );
      if (["system", "light", "dark"].includes(settings.theme))
        savedAppearance = settings.theme;
    } catch {}
    nativeTheme.themeSource = savedAppearance;
    win = new BrowserWindow({
      show: false,
      backgroundColor: nativeTheme.shouldUseDarkColors ? "#111419" : "#f4f6fa",
      width: 1140,
      height: 820,
      minWidth: 800,
      minHeight: 600,
      webPreferences: {
        preload: path.join(__dirname, "preload.cjs"),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    win.once("ready-to-show", () => win.show());
    app.setName("DevTeleport");
    if (app.isPackaged && !process.env.DEVTELEPORT_USER_DATA)
      app.setAsDefaultProtocolClient("devteleport");
    const route = (view) => sendToWindow("navigate", view);
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: "DevTeleport",
          submenu: [
            { label: "About DevTeleport", click: () => route("about") },
            { type: "separator" },
            {
              label: "Settings…",
              accelerator: "CmdOrCtrl+,",
              click: () => route("settings"),
            },
            { type: "separator" },
            { role: "hide" },
            { role: "hideOthers" },
            { type: "separator" },
            { role: "quit" },
          ],
        },
        {
          label: "File",
          submenu: [
            {
              label: "Capture Workspace…",
              accelerator: "CmdOrCtrl+N",
              click: () => route("capture"),
            },
            {
              label: "Restore Snapshot…",
              accelerator: "CmdOrCtrl+O",
              click: () => route("restore"),
            },
            {
              label: "Snapshot Library",
              accelerator: "CmdOrCtrl+L",
              click: () => route("library"),
            },
            { type: "separator" },
            {
              label: "Transfer…",
              accelerator: "CmdOrCtrl+Shift+T",
              click: () => route("transfer"),
            },
            { role: "close" },
          ],
        },
        {
          label: "Edit",
          submenu: [
            { role: "undo" },
            { role: "redo" },
            { type: "separator" },
            { role: "cut" },
            { role: "copy" },
            { role: "paste" },
            { role: "selectAll" },
          ],
        },
        {
          label: "View",
          submenu: [
            {
              label: "Overview",
              accelerator: "CmdOrCtrl+1",
              click: () => route("dashboard"),
            },
            { role: "resetZoom" },
            { role: "zoomIn" },
            { role: "zoomOut" },
            { role: "togglefullscreen" },
          ],
        },
        {
          label: "Window",
          submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "front" }],
        },
        {
          label: "Help",
          submenu: [
            {
              label: "Documentation",
              click: () =>
                shell.openExternal(
                  "https://github.com/atulvjd/devteleport#readme",
                ),
            },
            { label: "Privacy and limitations", click: () => route("about") },
          ],
        },
      ]),
    );
    win.on("close", () => {
      running?.cancel();
      try {
        const sync = require("node:fs"),
          file = path.join(app.getPath("userData"), "window.json");
        sync.mkdirSync(path.dirname(file), { recursive: true });
        sync.writeFileSync(file, JSON.stringify(win.getBounds()), {
          mode: 0o600,
        });
      } catch {}
    });
    try {
      const bounds = JSON.parse(
        await fs.readFile(
          path.join(app.getPath("userData"), "window.json"),
          "utf8",
        ),
      );
      if (
        [bounds.x, bounds.y, bounds.width, bounds.height].every(
          Number.isFinite,
        ) &&
        bounds.width >= 800 &&
        bounds.height >= 600
      ) {
        const screen = require("electron").screen;
        if (
          screen
            .getAllDisplays()
            .some(
              (d) =>
                bounds.x < d.bounds.x + d.bounds.width &&
                bounds.x + bounds.width > d.bounds.x &&
                bounds.y < d.bounds.y + d.bounds.height &&
                bounds.y + bounds.height > d.bounds.y,
            )
        )
          win.setBounds(bounds);
      }
    } catch {}
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    win.webContents.once("did-finish-load", () => {
      if (pendingSnapshot) {
        sendToWindow("open-snapshot", pendingSnapshot);
        pendingSnapshot = null;
      }
    });
    win.loadFile(path.join(__dirname, "index.html"));
  } finally {
    creatingWindow = false;
  }
}
app.whenReady().then(createWindow);
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
ipcMain.handle("choose", async (event, kind) => {
  sender(event);
  const result = await dialog.showOpenDialog(win, {
    properties: [kind === "directory" ? "openDirectory" : "openFile"],
    ...(kind === "snapshot"
      ? { filters: [{ name: "DevTeleport snapshot", extensions: ["dtp"] }] }
      : {}),
  });
  return result.canceled ? null : result.filePaths[0];
});
ipcMain.handle("suggest-destination", async (event, input) => {
  sender(event);
  if (
    !input ||
    typeof input.parent !== "string" ||
    typeof input.name !== "string" ||
    input.name.length > 4096
  )
    throw new Error("Choose a parent folder and project name");
  const module = await import(
    pathToFileURL(path.join(backendRoot, "packages/core/destinations.js")).href
  );
  return module.suggestDestination(input.parent, input.name);
});
ipcMain.handle("operation", async (event, input) => {
  sender(event);
  const { redactActivityText, activitySecrets } = await activityModule();
  if (
    !input ||
    ![
      "store-init",
      "store-capture",
      "store-list",
      "store-delete",
      "check-services",
      "store-export",
      "store-restore",
      "fsck",
      "environment",
      "run-project",
      "diff",
      "inspect",
      "capture",
      "restore",
      "setup",
      "verify",
      "history",
      "services",
      "snapshot-info",
      "send",
      "receive",
      "pairing-info",
      "diagnostics",
      "recover",
    ].includes(input.action)
  )
    throw new Error("Unsupported action");
  if (
    !["receive", "diagnostics", "pairing-info"].includes(input.action) &&
    (typeof input.source !== "string" || !path.isAbsolute(input.source))
  )
    throw new Error("Choose an absolute workspace or snapshot path");
  if (running) throw new Error("An operation is already running.");
  if (["run-project", "check-services"].includes(input.action)) {
    const stat = await fs.lstat(input.source);
    const data = await localData();
    if (
      !stat.isDirectory() ||
      stat.isSymbolicLink() ||
      !data.lastRestore?.verified ||
      (await fs.realpath(input.source)) !==
        (await fs.realpath(data.lastRestore.target))
    )
      throw new Error("Choose the last verified restored project for startup.");
    if (!input.dryRun && input.approveExecution !== true)
      throw new Error("Approve project script execution first.");
  }
  let storeReviewIdentity;
  if (["store-capture", "store-restore"].includes(input.action)) {
    storeReviewIdentity = require("node:crypto")
      .createHash("sha256")
      .update(JSON.stringify({ ...input, dryRun: undefined }))
      .digest("hex");
    if (input.dryRun) storeReviews.delete(input.action);
    else {
      const reviewed = storeReviews.get(input.action);
      storeReviews.delete(input.action);
      if (reviewed !== storeReviewIdentity)
        throw new Error(
          "Review the current store capture or restore options before continuing.",
        );
    }
  }
  let setupIdentity;
  if (input.action === "setup") {
    const stat = await fs.lstat(input.source);
    if (!stat.isDirectory() || stat.isSymbolicLink())
      throw new Error(
        "Select the original restored project directory, not a symbolic link.",
      );
    const root = await fs.realpath(input.source);
    await dataWrites;
    if ((await localData()).lastSetup?.root !== root)
      throw new Error(
        "Choose dependency recovery for the last restored project.",
      );
    const selection = input.installDirectories;
    if (
      !Array.isArray(selection) ||
      !selection.length ||
      selection.length > 100 ||
      selection.some(
        (value) => typeof value !== "string" || value.length > 4096,
      ) ||
      new Set(selection).size !== selection.length
    )
      throw new Error("Select at least one package installation to review.");
    setupIdentity = JSON.stringify({
      root,
      device: stat.dev,
      inode: stat.ino,
      selection: [...selection].sort(),
      tools: input.toolDirectories || "",
    });
    if (input.dryRun) setupReview = null;
    else {
      const review = setupReview;
      setupReview = null;
      if (
        !input.install ||
        input.approveExecution !== true ||
        !review ||
        review.identity !== setupIdentity ||
        review.id !== input.planId
      )
        throw new Error(
          "Review this project's selected packages and explicitly approve dependency installation before retrying.",
        );
    }
  }
  const secrets = activitySecrets(process.env, [input.password || ""]);
  for (const value of secrets) consoleSecrets.add(value);
  while (consoleSecrets.size > 128)
    consoleSecrets.delete(consoleSecrets.values().next().value);
  const safe = (value) =>
    redactActivityText(value, [...secrets, ...consoleSecrets]);
  const args = [input.action];
  if (input.base) {
    if (typeof input.base !== "string" || !path.isAbsolute(input.base))
      throw new Error("Choose an absolute base archive path");
    args.push("--base", input.base);
  }
  if (input.action === "capture") args.push("--format", "2");
  if (["capture", "store-capture"].includes(input.action)) {
    args.push("--root", input.source, "--name", input.name);
    if (input.action === "capture") args.push("--output", input.output);
    else {
      if (typeof input.store !== "string" || !path.isAbsolute(input.store))
        throw new Error("Choose an absolute snapshot store path");
      args.push("--store", input.store);
    }
    if (input.dryRun) args.push("--dry-run");
    if (input.envFiles !== undefined) {
      if (
        !Array.isArray(input.envFiles) ||
        input.envFiles.length > 500 ||
        input.envFiles.some(
          (file) => typeof file !== "string" || file.length > 4096,
        )
      )
        throw new Error("Invalid environment selection");
      if (!input.envFiles.length) args.push("--env-file", "none");
      else for (const file of input.envFiles) args.push("--env-file", file);
    }
    if (input.includeDb) args.push("--include-db");
    if (input.includeVolumes) args.push("--include-volumes");
    if (input.includeIgnored) args.push("--include-ignored");
    if (input.excludeGenerated) args.push("--exclude-generated");
    for (const prefix of (input.exclusions || "").split("\n").filter(Boolean))
      args.push("--exclude", prefix);
  } else if (input.action === "store-delete") {
    if (
      typeof input.checkpoint !== "string" ||
      !/^[a-f0-9]{64}$/.test(input.checkpoint)
    )
      throw new Error("Select a checkpoint.");
    args.push(input.checkpoint, "--store", input.source);
    if (input.dryRun) args.push("--dry-run");
    else {
      if (
        input.approveCleanup !== true ||
        typeof input.planId !== "string" ||
        !/^[a-f0-9]{64}$/.test(input.planId)
      )
        throw new Error("Preview and approve deletion first.");
      const answer = await dialog.showMessageBox(win, {
        type: "warning",
        buttons: ["Cancel", "Delete permanently"],
        defaultId: 0,
        cancelId: 0,
        message:
          "Permanently remove this checkpoint and its exclusive objects?",
        detail: input.source + "\n" + input.checkpoint,
      });
      if (answer.response !== 1) throw new Error("Deletion cancelled.");
      args.push("--approve-cleanup", "--plan-id", input.planId);
    }
  } else if (input.action === "receive") {
    if (!input.approveReceive)
      throw new Error("Explicit receiver approval is required");
    if (!path.isAbsolute(input.target) || !path.isAbsolute(input.pairingOutput))
      throw new Error("Select absolute receiver and pairing paths");
    args.push(
      "--target",
      input.target,
      "--pairing-output",
      input.pairingOutput,
      "--approve-receive",
      "--bind",
      input.bind || "127.0.0.1",
    );
    if (input.advertise) args.push("--advertise", input.advertise);
    if (input.resume) args.push("--resume");
  } else if (input.action === "diagnostics") {
  } else if (input.action === "pairing-info") {
    args.push("--pairing", input.pairing);
  } else {
    if (["store-restore", "store-export"].includes(input.action)) {
      if (
        typeof input.checkpoint !== "string" ||
        !/^[a-f0-9]{64}$/.test(input.checkpoint)
      )
        throw new Error("Choose a checkpoint from the store");
      if (typeof input.target !== "string" || !path.isAbsolute(input.target))
        throw new Error("Choose an absolute new destination");
      args.push(input.checkpoint, "--store", input.source);
      if (input.action === "store-export") args.push("--target", input.target);
    } else args.push(input.source);
    if (input.action === "check-services") {
      if (
        !input.approveExecution ||
        input.dryRun ||
        !path.isAbsolute(input.dbConfig)
      )
        throw new Error("Approve an external service mapping.");
      args.push("--db-config", input.dbConfig, "--approve-execution");
    }
    if (input.action === "run-project") {
      if (input.port && !input.dryRun) {
        if (!/^\d{4,5}$/.test(input.port)) throw new Error("Invalid port");
        args.push("--port", input.port);
      }
      if (input.dryRun) args.push("--dry-run");
      else {
        for (const key of ["packageDirectory", "script", "planId"])
          if (typeof input[key] !== "string" || input[key].length > 4096)
            throw new Error("Choose a reviewed startup command");
        args.push(
          "--package-directory",
          input.packageDirectory,
          "--script",
          input.script,
          "--plan-id",
          input.planId,
          "--approve-execution",
        );
      }
    }
    if (input.action === "diff") {
      if (
        typeof input.directory !== "string" ||
        !path.isAbsolute(input.directory)
      )
        throw new Error("Choose an absolute comparison folder");
      args.push(input.directory);
    }
    if (input.action === "send") {
      if (!input.approvePeer)
        throw new Error(
          "Review and approve the receiving device fingerprint first",
        );
      args.push("--pairing", input.pairing, "--approve-peer");
    }
    if (["restore", "store-restore"].includes(input.action)) {
      if (!path.isAbsolute(input.target))
        throw new Error("Use an absolute destination path");
      args.push("--target", input.target);
      if (input.dryRun) args.push("--dry-run");
      if (input.restoreDb || input.restoreVolumes) {
        if (
          typeof input.dbConfig !== "string" ||
          !path.isAbsolute(input.dbConfig)
        )
          throw new Error("Select a trusted external destination mapping");
        args.push("--db-config", input.dbConfig);
      }
      if (input.trustedPublicKey)
        args.push("--verify-key", input.trustedPublicKey);
      if (input.restoreDb) args.push("--restore-db", "--approve-db");
      if (input.restoreVolumes)
        args.push("--restore-volumes", "--approve-volumes");
      if (input.install) args.push("--install", "--approve-execution");
    }
    if (input.action === "setup") {
      if (input.dryRun) args.push("--dry-run");
      else
        args.push(
          "--install",
          "--approve-execution",
          "--plan-id",
          input.planId,
        );
      for (const directory of input.installDirectories)
        args.push("--install-at", directory);
    }
  }
  return new Promise((resolve, reject) => {
    const directories = (input.toolDirectories || "")
      .split("\n")
      .map((value) => value.trim())
      .filter(Boolean);
    if (directories.some((value) => !path.isAbsolute(value)))
      throw new Error("Tool directories must be absolute paths, one per line.");
    const env = {
      ...process.env,
      DEVTELEPORT_PASSWORD: input.password || "",
      DEVTELEPORT_PROGRESS: "1",
      PATH: [
        ...directories,
        ...discoveredDirectories,
        process.env.PATH || "/usr/bin:/bin",
      ].join(path.delimiter),
    };
    delete env.ELECTRON_RUN_AS_NODE;
    delete env.NODE_OPTIONS;
    // Another IPC operation may have started during setup's filesystem checks.
    if (running) throw new Error("An operation is already running.");
    if (process.platform === "win32") {
      // Electron forwards environment keys case-sensitively, Windows does not.
      for (const key of Object.keys(env))
        if (key !== "PATH" && key.toUpperCase() === "PATH") delete env[key];
    }
    const child = utilityProcess.fork(cli, args, {
      env,
      stdio: "pipe",
      serviceName: "DevTeleport workspace engine",
    });
    running = child;
    sendToWindow("progress", {
      action: input.action,
      kind: "command",
      text: safe(
        "$ devteleport " +
          args
            .map((arg) =>
              /^[a-zA-Z0-9_./:@=-]+$/.test(arg) ? arg : JSON.stringify(arg),
            )
            .join(" "),
      ),
    });
    let stdout = "",
      stderr = "",
      cancelled = false,
      installation = null;
    function rememberInstallation(report) {
      if (
        !report ||
        !path.isAbsolute(report.root) ||
        !Array.isArray(report.packages) ||
        report.packages.length > 100 ||
        ![
          "not-started",
          "running",
          "installed",
          "failed",
          "cancelled",
        ].includes(report.state)
      )
        return;
      const states = [
        "pending",
        "running",
        "installed",
        "failed",
        "cancelled",
        "not-run",
        "not-selected",
      ];
      if (
        report.packages.some(
          (pkg) =>
            !pkg ||
            typeof pkg.directory !== "string" ||
            typeof pkg.command !== "string" ||
            (pkg.key !== undefined && typeof pkg.key !== "string") ||
            (pkg.ecosystem !== undefined &&
              typeof pkg.ecosystem !== "string") ||
            !states.includes(pkg.state),
        )
      )
        return;
      installation = {
        root: report.root,
        state: report.state,
        packages: report.packages.map(
          ({
            directory,
            command,
            state,
            key,
            ecosystem,
            manager,
            managerVersion,
            exitCode,
            durationMs,
            startedAt,
            completedAt,
            verification,
          }) => ({
            manager,
            managerVersion,
            exitCode,
            durationMs,
            startedAt,
            completedAt,
            verification,
            retry: input.action === "setup",
            directory: directory.slice(0, 4096),
            command: command.slice(0, 4096),
            state,
            ...(key ? { key: key.slice(0, 4096) } : {}),
            ...(ecosystem ? { ecosystem: ecosystem.slice(0, 100) } : {}),
          }),
        ),
        updatedAt: new Date().toISOString(),
        ...(typeof report.message === "string"
          ? { message: safe(report.message).slice(0, 4096) }
          : {}),
      };
      sendToWindow("progress", {
        action: input.action,
        kind: "installation",
        report: installation,
      });
      const saved = installation;
      updateData((data) => {
        const previous =
          data.lastSetup?.root === saved.root ? data.lastSetup : null;
        if (["failed", "cancelled", "installed"].includes(saved.state))
          data.installHistory = [
            ...(data.installHistory || []).filter(
              (item) => item.root === saved.root,
            ),
            {
              root: saved.root,
              state: saved.state,
              updatedAt: saved.updatedAt,
              packages: saved.packages,
            },
          ].slice(-5);
        // A partial retry does not erase earlier successful installation history.
        data.lastSetup = {
          ...saved,
          packages: saved.packages.map((pkg) => ({
            ...pkg,
            previouslyInstalled:
              pkg.state === "not-selected" &&
              previous?.packages.some(
                (old) =>
                  (old.key || old.directory) === (pkg.key || pkg.directory) &&
                  (old.state === "installed" || old.previouslyInstalled),
              ),
          })),
        };
      }).catch(() => {});
    }
    const toolGroups = new Set();
    child.on("message", (message) => {
      if (
        !message ||
        !Number.isSafeInteger(message.pid) ||
        message.pid <= 0 ||
        message.pid === process.pid
      )
        return;
      if (message.type === "tool-start") toolGroups.add(message.pid);
      if (message.type === "tool-exit") toolGroups.delete(message.pid);
    });
    child.cancel = () => {
      cancelled = true;
      for (const pid of toolGroups)
        try {
          if (process.platform === "win32") {
            require("node:child_process").execFile(
              path.join(process.env.SystemRoot, "System32", "taskkill.exe"),
              ["/PID", String(pid), "/T", "/F"],
              { windowsHide: true, timeout: 5000 },
              () => {},
            );
          } else process.kill(-pid, "SIGTERM");
        } catch {}
      child.kill();
    };
    sendToWindow("progress", {
      phase: "Running",
      action: input.action,
    });
    const timer =
      input.action === "run-project" && !input.dryRun
        ? undefined
        : setTimeout(
            () => child.cancel(),
            [
              "store-capture",
              "store-restore",
              "store-delete",
              "store-export",
              "fsck",
              "send",
              "receive",
              "capture",
              "restore",
              "setup",
              "run-project",
            ].includes(input.action)
              ? 3600000
              : 180000,
          );
    const stdoutDecoder = new (require("node:string_decoder").StringDecoder)(
      "utf8",
    );
    child.stdout.on("data", (data) => {
      stdout += stdoutDecoder.write(data);
      if (stdout.length > 24 * 1024 * 1024) child.cancel();
    });
    let progressBuffer = "";
    const progressDecoder = new (require("node:string_decoder").StringDecoder)(
      "utf8",
    );
    function progressLine(line) {
      if (!line.startsWith("DTP_PROGRESS:")) return;
      try {
        const value = JSON.parse(line.slice(13));
        if (value.kind === "verification" && input.action === "run-project")
          sendToWindow("progress", {
            kind: "verification",
            event: value.event,
          });
        else if (
          value.kind === "installation" &&
          ["restore", "store-restore", "setup"].includes(input.action)
        )
          rememberInstallation(value.report);
        else if (
          value.kind === "output" &&
          ["stdout", "stderr", "system"].includes(value.stream) &&
          typeof value.text === "string"
        )
          sendToWindow("progress", {
            action: input.action,
            kind: "output",
            stream: value.stream,
            text: safe(value.text).slice(0, 4096),
          });
        else if (typeof value.phase === "string")
          sendToWindow("progress", {
            action: input.action,
            phase: safe(value.phase).slice(0, 4096),
            ...(value.ready ? { ready: value.ready } : {}),
          });
      } catch {}
    }
    child.stderr.on("data", (data) => {
      progressBuffer += progressDecoder.write(data);
      const lines = progressBuffer.split("\n");
      progressBuffer = lines.pop();
      for (const line of lines) progressLine(line);
      if (progressBuffer.length > 1024 * 1024) child.cancel();
      stderr += data;
      if (stderr.length > 24 * 1024 * 1024) child.cancel();
    });
    const drained = Promise.allSettled([
      streamFinished(child.stdout, { cleanup: true }),
      streamFinished(child.stderr, { cleanup: true }),
    ]);
    child.once("exit", async (code) => {
      clearTimeout(timer);
      const streams = await drained;
      stdout += stdoutDecoder.end();
      progressLine(progressBuffer + progressDecoder.end());
      running = null;
      if (installation?.state === "running")
        rememberInstallation({
          ...installation,
          state: cancelled ? "cancelled" : "failed",
          message:
            "Installation stopped before completion. Restored files and earlier successful installs remain. Review before retrying.",
          packages: installation.packages.map((pkg) => ({
            ...pkg,
            state:
              pkg.state === "running"
                ? cancelled
                  ? "cancelled"
                  : "failed"
                : pkg.state === "pending"
                  ? "not-run"
                  : pkg.state,
          })),
        });
      await dataWrites.catch(() => {});
      if (cancelled)
        return reject(
          new Error(
            "Operation cancelled. Review any incomplete new output before retrying; existing data was not overwritten.",
          ),
        );
      if (
        code !== 0 &&
        !(["diff", "fsck"].includes(input.action) && code === 2)
      )
        return reject(
          new Error(
            safe(
              stderr
                .split("\n")
                .filter((s) => s.startsWith("DevTeleport:"))
                .join("\n") ||
                stderr.slice(-2000) ||
                "Workspace engine failed. Review paths, permissions and diagnostics.",
            ),
          ),
        );
      if (streams.some((result) => result.status === "rejected"))
        return reject(
          new Error(
            "The workspace engine output was interrupted. Review the operation state before retrying.",
          ),
        );
      try {
        const result = JSON.parse(stdout);
        if (
          ["restore", "store-restore"].includes(input.action) &&
          !input.dryRun &&
          !input.install &&
          result.dependencies?.packages?.length
        ) {
          rememberInstallation({
            root: await fs.realpath(input.target),
            state: "not-started",
            message:
              "Your files are restored. Select the projects whose dependencies you want to install, then review and approve their commands.",
            packages: result.dependencies.packages
              .filter((pkg) => pkg.directory === pkg.installAt)
              .map((pkg) => ({
                directory: pkg.directory,
                command: pkg.command.join(" "),
                state: "not-run",
                ...(pkg.installKey ? { key: pkg.installKey } : {}),
                ...(pkg.ecosystem ? { ecosystem: pkg.ecosystem } : {}),
              })),
          });
          await dataWrites;
        }
        if (storeReviewIdentity && input.dryRun)
          storeReviews.set(input.action, storeReviewIdentity);
        if (input.action === "store-restore" && !input.dryRun)
          awaitSummary({ ...input, action: "restore" }, result);
        if (input.action === "setup" && input.dryRun)
          setupReview = { identity: setupIdentity, id: result.id };
        if (input.action === "history")
          for (const item of result) libraryPaths.add(item.file);
        if (
          !input.dryRun &&
          ["capture", "restore", "receive"].includes(input.action)
        )
          notifyCompletion(input.action);
        if (
          !input.dryRun &&
          ["inspect", "capture", "restore", "receive"].includes(input.action)
        )
          awaitSummary(input, result);
        resolve(result);
      } catch {
        reject(new Error("Invalid backend response"));
      }
    });
  });
});
ipcMain.handle("activity-text", async (event, input) => {
  sender(event);
  if (
    !input ||
    !["copy", "export"].includes(input.action) ||
    typeof input.text !== "string" ||
    input.text.length > 256 * 1024
  )
    throw new Error("Invalid console transcript");
  const { redactActivityText } = await activityModule();
  const text = redactActivityText(input.text, [...consoleSecrets]);
  if (input.action === "copy") {
    clipboard.writeText(text);
    return { copied: true };
  }
  const selected = await dialog.showSaveDialog(win, {
    title: "Save filtered activity log",
    defaultPath: "devteleport-activity.txt",
    filters: [{ name: "Text log", extensions: ["txt"] }],
  });
  if (selected.canceled) return { cancelled: true };
  await fs.writeFile(selected.filePath, text, { flag: "wx", mode: 0o600 });
  return { exported: true };
});
ipcMain.handle("cancel", (event) => {
  sender(event);
  running?.cancel();
  return Boolean(running);
});
ipcMain.handle("settings", async (event, value) => {
  sender(event);
  const file = path.join(app.getPath("userData"), "workspace-settings.json");
  if (value === undefined) {
    try {
      return JSON.parse(await fs.readFile(file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT")
        return {
          toolDirectories: discoveredDirectories.join("\n"),
        };
      throw error;
    }
  }
  const clean = {};
  for (const key of [
    "source",
    "output",
    "name",
    "target",
    "toolDirectories",
    "theme",
    "exclusions",
    "trustedPublicKey",
    "editor",
    "updateManifestUrl",
    "updateSignatureUrl",
    "updatePublicKey",
  ])
    if (typeof value[key] === "string" && value[key].length < 4096)
      clean[key] = value[key];
  for (const key of ["notifications", "onboardingComplete", "startAtLogin"])
    if (typeof value[key] === "boolean") clean[key] = value[key];
  if (clean.theme && ["system", "dark", "light"].includes(clean.theme))
    nativeTheme.themeSource = clean.theme;
  if (
    typeof clean.startAtLogin === "boolean" &&
    !process.env.DEVTELEPORT_USER_DATA
  )
    app.setLoginItemSettings({ openAtLogin: clean.startAtLogin });
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file + ".tmp", JSON.stringify(clean), { mode: 0o600 });
  await fs.rename(file + ".tmp", file);
  return clean;
});
app.on("before-quit", () => running?.cancel());

const libraryPaths = new Set();
async function localData() {
  try {
    return JSON.parse(
      await fs.readFile(
        path.join(app.getPath("userData"), "activity.json"),
        "utf8",
      ),
    );
  } catch (error) {
    if (error.code === "ENOENT")
      return { workspaces: [], snapshots: [], labels: {} };
    throw error;
  }
}
let dataWrites = Promise.resolve();
function updateData(change) {
  dataWrites = dataWrites
    .catch(() => {})
    .then(async () => {
      const data = await localData();
      change(data);
      await fs.mkdir(app.getPath("userData"), { recursive: true });
      const file = path.join(app.getPath("userData"), "activity.json"),
        temp = file + ".tmp";
      await fs.writeFile(temp, JSON.stringify(data), { mode: 0o600 });
      await fs.rename(temp, file);
    });
  return dataWrites;
}
async function desktopData() {
  await dataWrites;
  let data = await localData();
  if (!running && data.lastSetup?.state === "running") {
    await updateData((value) => {
      if (value.lastSetup?.state !== "running") return;
      value.lastSetup = {
        ...value.lastSetup,
        state: "cancelled",
        message:
          "The previous installation was interrupted. Review the restored project before retrying.",
        packages: value.lastSetup.packages.map((pkg) => ({
          ...pkg,
          state:
            pkg.state === "running"
              ? "cancelled"
              : pkg.state === "pending"
                ? "not-run"
                : pkg.state,
        })),
      };
    });
    data = await localData();
  }
  const storage = await fs.statfs(app.getPath("home"));
  return {
    ...data,
    version: applicationVersion,
    architecture: process.arch,
    editors: await (await platformModule()).editorPaths(),
    electron: process.versions.electron,
    platform: process.platform,
    storage: { available: Number(storage.bavail) * Number(storage.bsize) },
    updates: {
      state: "disabled",
      reason:
        "Production installation requires signed/notarized artifacts and an authenticated release feed. No automatic executable replacement is enabled.",
    },
  };
}
function sender(event) {
  if (!win || win.isDestroyed() || event.sender !== win.webContents)
    throw new Error("Invalid sender");
}
ipcMain.handle("desktop-data", async (event) => {
  sender(event);
  return desktopData();
});
ipcMain.handle("library-action", async (event, input) => {
  sender(event);
  if (
    !libraryPaths.has(input.file) ||
    !input.file.endsWith(".dtp") ||
    !(await fs.lstat(input.file)).isFile()
  )
    throw new Error(
      "Select a regular snapshot from the current library first.",
    );
  if (input.action === "label") {
    if (
      typeof input.label !== "string" ||
      input.label.length > 100 ||
      /[\x00-\x1f]/.test(input.label)
    )
      throw new Error("Invalid display label");
    await updateData((data) => {
      data.labels ??= {};
      data.labels[input.file] = input.label;
    });
    return { label: input.label };
  }
  if (input.action === "delete") {
    const choice = await dialog.showMessageBox(win, {
      type: "warning",
      buttons: ["Cancel", "Move to Trash"],
      defaultId: 0,
      cancelId: 0,
      message: "Move this encrypted snapshot to the Trash?",
      detail: input.file,
    });
    if (choice.response !== 1) return { cancelled: true };
    await shell.trashItem(input.file);
    libraryPaths.delete(input.file);
    await updateData((data) => {
      data.snapshots = data.snapshots.filter(
        (item) => item.file !== input.file,
      );
      delete data.labels?.[input.file];
    });
    return { trashed: true };
  }
  if (input.action === "export") {
    const result = await dialog.showSaveDialog(win, {
      title: "Export encrypted snapshot",
      defaultPath: path.basename(input.file),
      filters: [{ name: "DevTeleport snapshot", extensions: ["dtp"] }],
    });
    if (result.canceled || !result.filePath) return { cancelled: true };
    const { constants } = require("node:fs");
    await fs.copyFile(input.file, result.filePath, constants.COPYFILE_EXCL);
    return { exported: result.filePath };
  }
  throw new Error("Unsupported library operation");
});
ipcMain.handle("save-path", async (event, input) => {
  sender(event);
  const result = await dialog.showSaveDialog(win, {
    title:
      input?.kind === "pairing"
        ? "Save protected pairing descriptor"
        : "Choose new snapshot destination",
    filters: [
      {
        name:
          input?.kind === "pairing"
            ? "Pairing descriptor"
            : "DevTeleport snapshot",
        extensions: [input?.kind === "pairing" ? "json" : "dtp"],
      },
    ],
  });
  return result.canceled ? null : result.filePath;
});
ipcMain.handle("open-project", async (event) => {
  sender(event);
  const data = await localData(),
    target = data.lastRestore?.target;
  if (!target || !(await fs.stat(target)).isDirectory())
    throw new Error("No successfully restored project is available");
  const system = await (await platformModule()).diagnostics();
  let preferences = {};
  try {
    preferences = JSON.parse(
      await fs.readFile(
        path.join(app.getPath("userData"), "workspace-settings.json"),
        "utf8",
      ),
    );
  } catch {}
  const editor = system.editors.includes(preferences.editor)
    ? preferences.editor
    : system.editors[0];
  if (editor) {
    await require("node:util").promisify(
      require("node:child_process").execFile,
    )("/usr/bin/open", ["-a", editor, target]);
    return { opened: target, editor };
  }
  shell.showItemInFolder(target);
  return { revealed: target };
});
ipcMain.handle("export-diagnostics", async (event) => {
  sender(event);
  const data = await desktopData(),
    system = await (await platformModule()).diagnostics();
  const report = {
    createdAt: new Date().toISOString(),
    version: data.version,
    platform: data.platform,
    architecture: data.architecture,
    electron: data.electron,
    tools: system.tools.map(({ name, version, architecture, status }) => ({
      name,
      version,
      architecture,
      status,
    })),
    updates: data.updates,
    privacy:
      "No snapshot contents, paths, connection URLs, passphrases or pairing tokens included.",
  };
  const selected = await dialog.showSaveDialog(win, {
    title: "Export redacted diagnostics",
    defaultPath: "devteleport-diagnostics.json",
    filters: [{ name: "JSON", extensions: ["json"] }],
  });
  if (selected.canceled) return { cancelled: true };
  await fs.writeFile(selected.filePath, JSON.stringify(report, null, 2), {
    flag: "wx",
    mode: 0o600,
  });
  return { exported: selected.filePath };
});
app.on("open-url", (event, url) => {
  event.preventDefault();
  if (url === "devteleport://open" || url === "devteleport://open/")
    win?.show();
});

function awaitSummary(input, result) {
  updateData((data) => {
    const timestamp = new Date().toISOString();
    if (input.action === "inspect") {
      data.workspaces = [
        {
          root: result.root,
          name: path.basename(result.root),
          lastUsed: timestamp,
        },
        ...data.workspaces.filter((w) => w.root !== result.root),
      ].slice(0, 12);
    }
    if (input.action === "receive") {
      data.snapshots = [
        {
          file: result.target,
          bytes: result.bytes,
          receivedAt: timestamp,
          completedAt: timestamp,
        },
        ...data.snapshots.filter((s) => s.file !== result.target),
      ].slice(0, 30);
    }
    if (input.action === "capture") {
      data.lastCapture = {
        file: result.output,
        fileCount: result.fileCount,
        formatVersion: result.formatVersion ?? 1,
        completedAt: timestamp,
      };
      data.snapshots = [
        data.lastCapture,
        ...data.snapshots.filter((s) => s.file !== result.output),
      ].slice(0, 30);
    }
    if (["restore", "store-restore"].includes(input.action))
      data.lastRestore = {
        target: result.target,
        expectedFiles: (result.environment || [])
          .filter((file) => file.included)
          .map((file) => file.path),
        fileCount: result.fileCount,
        verified: result.verification?.ok === true,
        completedAt: timestamp,
      };
  }).catch(() => {});
}

function sendToWindow(channel, value) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed())
    win.webContents.send(channel, value);
}
ipcMain.handle("update-check", async (event) => {
  sender(event);
  const file = path.join(app.getPath("userData"), "workspace-settings.json");
  let settings = {};
  try {
    settings = JSON.parse(await fs.readFile(file, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  const updates = await import(
    pathToFileURL(path.join(backendRoot, "packages/core/updates.js")).href
  );
  return updates.checkSignedRelease({
    currentVersion: applicationVersion,
    manifestUrl: settings.updateManifestUrl,
    signatureUrl: settings.updateSignatureUrl,
    publicKeyPath: settings.updatePublicKey,
  });
});

ipcMain.handle("license", async (event) => {
  sender(event);
  return fs.readFile(path.join(applicationRoot, "LICENSE"), "utf8");
});

app.on("open-file", async (event, file) => {
  event.preventDefault();
  try {
    if (
      !path.isAbsolute(file) ||
      path.extname(file) !== ".dtp" ||
      !(await fs.lstat(file)).isFile()
    )
      return;
    pendingSnapshot = file;
    if (!win || win.isDestroyed()) {
      if (app.isReady()) await createWindow();
    } else {
      win.show();
      if (!win.webContents.isLoading()) {
        sendToWindow("open-snapshot", file);
        pendingSnapshot = null;
      }
    }
  } catch {}
});

async function notifyCompletion(action) {
  try {
    const settings = JSON.parse(
      await fs.readFile(
        path.join(app.getPath("userData"), "workspace-settings.json"),
        "utf8",
      ),
    );
    if (settings.notifications && Notification.isSupported())
      new Notification({
        title: "DevTeleport",
        body:
          action === "capture"
            ? "Encrypted snapshot captured."
            : action === "restore"
              ? "Workspace restored and verified."
              : "Encrypted snapshot received; restore approval is still required.",
      }).show();
  } catch {}
}
