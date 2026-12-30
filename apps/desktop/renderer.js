const $ = (id) => document.getElementById(id),
  reviews = new Map();
let preferences = {},
  busy = false,
  acceptingProgress = false,
  lastData = {},
  workspaceInfo = null,
  restoreDependencies = null;
let setupAttempt = null,
  setupPreview = null,
  setupSelection = new Set(),
  setupReviewFingerprint = null;
const titles = {
  comparison: [
    "Compare workspace",
    "Review file changes and captured development components.",
  ],
  dashboard: [
    "Workspace overview",
    "Everything you need to pick up where you left off.",
  ],
  workspace: [
    "Workspace inspector",
    "Understand your files, Git state and configured components.",
  ],
  capture: [
    "Capture your workspace",
    "One encrypted checkpoint. Ready for another computer.",
  ],
  restore: [
    "Restore your workspace",
    "Unlock your saved work and give it a new home.",
  ],
  library: [
    "Snapshot library",
    "Your encrypted checkpoints, kept on your computer.",
  ],
  transfer: [
    "Direct transfer",
    "Move an encrypted snapshot directly to another computer.",
  ],
  settings: [
    "Settings",
    "Appearance, trusted tools and your local preferences.",
  ],
  about: [
    "About DevTeleport",
    "Built for local, private workspace continuity.",
  ],
};
const navLabels = {
  comparison: "Compare workspace",
  dashboard: "Overview",
  workspace: "Workspace",
  capture: "Capture",
  restore: "Restore",
  setup: "Dependency setup",
  library: "Snapshot library",
  transfer: "Transfer",
  settings: "Settings",
  about: "About & privacy",
};
function navigate(view) {
  if (!titles[view]) return;
  window.scrollTo({ top: 0, behavior: "instant" });
  for (const pane of document.querySelectorAll("[data-pane]"))
    pane.hidden = pane.dataset.pane !== view;
  for (const button of document.querySelectorAll("[data-view]")) {
    button.classList.toggle("selected", button.dataset.view === view);
    button.setAttribute(
      "aria-current",
      button.dataset.view === view ? "page" : "false",
    );
  }
  document.querySelector("main").dataset.view = view;
  $("breadcrumb").textContent = "DevTeleport / " + navLabels[view];
  $("pageTitle").textContent = titles[view][0];
  $("pageSubtitle").textContent = titles[view][1];
  window.scrollTo({ top: 0, behavior: "instant" });
}
for (const button of document.querySelectorAll("[data-view]"))
  button.onclick = () => {
    navigate(button.dataset.view);
    refreshData().catch(showError);
  };
for (const button of document.querySelectorAll("[data-go]"))
  button.onclick = () => navigate(button.dataset.go);
window.teleport.onNavigate(navigate);
document.querySelector(".brand").onclick = (event) => {
  event.preventDefault();
  navigate("dashboard");
};
function activity(state, title, summary, status) {
  document.querySelector(".activity").dataset.state = state;
  $("activityTitle").textContent = title;
  $("activitySummary").textContent = summary;
  $("status").textContent = status;
  document.querySelector(".progress-track").hidden = state !== "working";
}
function showError(error) {
  const message = (error.message || String(error))
    .replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/, "")
    .replace(/^DevTeleport:\s*/, "");
  activity("error", "Let’s get this sorted.", message, "Needs attention");
  $("result").textContent = message;
}
let consoleRun = null,
  consoleTimer = null,
  consoleRenderTimer = null;
const operationLabels = {
  capture: "Capture",
  restore: "Restore",
  inspect: "Inspect",
  verify: "Verify",
  history: "Snapshot history",
  services: "Inspect services",
  diagnostics: "Diagnostics",
  recover: "Recovery inspection",
  send: "Send snapshot",
  receive: "Receive snapshot",
  "pairing-info": "Inspect pairing",
};
function consoleDuration(ms, precise = false) {
  const seconds = Math.max(0, ms / 1000),
    minutes = Math.floor(seconds / 60);
  return (
    String(minutes).padStart(2, "0") +
    ":" +
    String(Math.floor(seconds % 60)).padStart(2, "0") +
    (precise ? "." + String(Math.floor(ms % 1000)).padStart(3, "0") : "")
  );
}
function consoleStages(input) {
  if (input.action === "setup")
    return input.dryRun
      ? ["Review requirements"]
      : ["Review requirements", "Install dependencies"];
  if (input.action === "capture")
    return input.dryRun
      ? ["Inspect workspace", "Review saved files"]
      : [
          "Inspect workspace",
          "Stage files",
          ...(input.includeDb || input.includeVolumes
            ? ["Back up selected data"]
            : []),
          "Encrypt archive",
          "Publish snapshot",
          "Authenticate archive",
        ];
  if (input.action === "restore")
    return input.dryRun
      ? ["Authenticate snapshot", "Review requirements"]
      : [
          "Authenticate snapshot",
          "Review requirements",
          "Restore files",
          ...(input.restoreDb || input.restoreVolumes
            ? ["Restore selected data"]
            : []),
          ...(input.install ? ["Install dependencies"] : []),
          "Verify workspace",
        ];
  return [operationLabels[input.action] || "Run operation"];
}
function beginConsole(input) {
  clearInterval(consoleTimer);
  consoleRun = {
    action: input.action,
    dryRun: input.dryRun,
    started: performance.now(),
    date: new Date().toISOString(),
    entries: [],
    dropped: 0,
    retained: 0,
    steps: consoleStages(input),
    active: 0,
    finished: false,
    state: "working",
    command:
      (operationLabels[input.action] || input.action) +
      (input.dryRun ? " · review only" : ""),
    metrics: [],
  };
  $("consoleNotice").textContent =
    "Filtered output · local paths may be included · review before sharing";
  appendConsole(
    "info",
    input.dryRun
      ? "Starting read-only review. No project actions are approved by reviewing."
      : "Operation started. Follow the live steps below.",
  );
  consoleTimer = setInterval(() => {
    if (consoleRun && !consoleRun.finished)
      $("consoleElapsed").textContent = consoleDuration(
        performance.now() - consoleRun.started,
      );
  }, 500);
  renderConsole();
  if (!input.dryRun)
    requestAnimationFrame(() =>
      $("operationConsole").scrollIntoView({
        block: "nearest",
        behavior: "instant",
      }),
    );
}
function appendConsole(level, value) {
  if (!consoleRun) return;
  const text = String(value ?? "").slice(0, 4096);
  if (!text) return;
  if (consoleRun.entries.at(-1)?.text === text) return;
  consoleRun.entries.push({
    time: consoleDuration(performance.now() - consoleRun.started, true),
    level,
    text,
  });
  consoleRun.retained += text.length;
  while (consoleRun.entries.length > 500 || consoleRun.retained > 180 * 1024) {
    const item = consoleRun.entries.shift();
    consoleRun.retained -= item.text.length;
    consoleRun.dropped++;
  }
  if (!consoleRenderTimer)
    consoleRenderTimer = setTimeout(() => {
      consoleRenderTimer = null;
      renderConsole();
    }, 50);
}
function advanceConsole(phase) {
  if (!consoleRun || consoleRun.finished) return;
  let label = null;
  if (/^Checking project requirements/.test(phase))
    label = "Review requirements";
  else if (/^Authenticating (?:entire|and)/.test(phase))
    label = "Authenticate snapshot";
  else if (/^Authenticating created|^Checking your new/.test(phase))
    label = "Authenticate archive";
  else if (/^Verifying restored/.test(phase)) label = "Verify workspace";
  else if (/^(?:Installing dependencies:|Dependencies installed:)/.test(phase))
    label = "Install dependencies";
  else if (
    /^Restoring database |^Running explicitly approved post-restore/.test(phase)
  )
    label = "Restore selected data";
  else if (/^Restoring /.test(phase)) label = "Restore files";
  else if (/^Encrypting|^Validating and encrypting/.test(phase))
    label = "Encrypt archive";
  else if (/^Publishing/.test(phase)) label = "Publish snapshot";
  else if (/^Exporting database |^Backing up/.test(phase))
    label = "Back up selected data";
  else if (/^Staging |^Enumerating/.test(phase))
    label = consoleRun.dryRun ? "Review saved files" : "Stage files";
  else if (/^Analyzing/.test(phase)) label = "Inspect workspace";
  const index = consoleRun.steps.indexOf(label);
  if (index >= 0) consoleRun.active = Math.max(consoleRun.active, index);
  appendConsole("step", phase);
}
function consoleResultMetrics(input, result) {
  const metrics = [];
  if (Number.isFinite(result.fileCount))
    metrics.push(["Entries", String(result.fileCount)]);
  if (Number.isFinite(result.bytes))
    metrics.push(["Payload", size(result.bytes)]);
  if (result.databases?.length)
    metrics.push(["Databases", String(result.databases.length)]);
  if (result.volumes?.length)
    metrics.push(["Volumes", String(result.volumes.length)]);
  if (input.action === "restore" && input.install)
    metrics.push([
      result.dependencies?.blockers?.length
        ? "Dependency setup"
        : "Package installs",
      result.dependencies?.blockers?.length
        ? "Needs attention"
        : String(
            new Set(
              (result.dependencies?.packages || []).map((p) => p.installAt),
            ).size,
          ),
    ]);
  if (input.action === "verify")
    metrics.push(["Verification", result.ok ? "Matched" : "Differences found"]);
  if (result.archiveVerified) metrics.push(["Authentication", "Passed"]);
  if (input.action === "history" && Array.isArray(result))
    metrics.push(["Snapshots", String(result.length)]);
  if (input.action === "diagnostics" && result.tools)
    metrics.push(
      [
        "Available tools",
        String(result.tools.filter((t) => t.status === "available").length),
      ],
      [
        "Tools to check",
        String(result.tools.filter((t) => t.status !== "available").length),
      ],
    );
  return metrics;
}
function finishConsole(input, result, error) {
  if (!consoleRun || consoleRun.finished) return;
  clearInterval(consoleTimer);
  const setupBlocked =
    input.dryRun &&
    ((input.action === "restore" &&
      input.install &&
      result?.dependencies?.blockers?.length) ||
      (input.action === "setup" && result?.blockers?.length));
  const failed = error || result?.ok === false || setupBlocked;
  consoleRun.state =
    error && /cancelled/i.test(error.message)
      ? "cancelled"
      : failed
        ? "error"
        : "success";
  consoleRun.elapsed = performance.now() - consoleRun.started;
  appendConsole(
    failed ? "error" : "success",
    error
      ? error.message
          .replace(
            /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,
            "",
          )
          .replace(/^DevTeleport:\s*/, "")
      : setupBlocked
        ? input.action === "setup"
          ? "Review complete. Dependency installation needs attention; no project actions were executed."
          : "Archive reviewed. Dependency installation needs attention; no project actions were executed."
        : failed
          ? "Verification found differences. Review the result before continuing."
          : input.dryRun
            ? "Review complete. No project actions were executed."
            : "Operation completed successfully.",
  );
  consoleRun.metrics = result ? consoleResultMetrics(input, result) : [];
  for (const [label, value] of consoleRun.metrics)
    appendConsole("info", label + ": " + value);
  for (const warning of result?.warnings || [])
    appendConsole("warning", warning);
  for (const blocker of result?.dependencies?.blockers || [])
    appendConsole("warning", blocker);
  for (const problem of (result?.problems || []).slice(0, 100))
    appendConsole(
      "error",
      typeof problem === "string" ? problem : JSON.stringify(problem),
    );
  if ((result?.problems?.length || 0) > 100)
    appendConsole(
      "warning",
      "More verification differences are available in Technical details.",
    );
  if (input.action === "inspect" && result) {
    appendConsole(
      "info",
      "Package manager: " + (result.runtime?.packageManager || "not detected"),
    );
    appendConsole(
      "info",
      "Git branch: " + (result.git?.branch || "No branch / repository"),
    );
  }
  if (input.action === "diagnostics" && result?.tools)
    for (const tool of result.tools)
      appendConsole(
        tool.status === "available" ? "success" : "warning",
        tool.name + ": " + tool.status,
      );
  if (input.action === "restore" && !input.dryRun && result) {
    for (const pkg of result.dependencies?.packages || [])
      for (const script of pkg.scripts)
        appendConsole(
          "command",
          `[${pkg.directory}] $ ${pkg.manager} run ${script.name}`,
        );
  }
  consoleRun.finished = true;
  renderConsole();
}
function renderConsole() {
  clearTimeout(consoleRenderTimer);
  consoleRenderTimer = null;
  const run = consoleRun;
  $("operationConsole").dataset.state = run?.state || "idle";
  $("consoleState").textContent = !run
    ? "Idle"
    : !run.finished
      ? "Running"
      : run.state === "success"
        ? "Completed"
        : run.state === "cancelled"
          ? "Cancelled"
          : "Needs attention";
  $("consoleElapsed").textContent = run
    ? consoleDuration(run.elapsed ?? performance.now() - run.started)
    : "00:00";
  $("consoleCommand").textContent =
    run?.command || "Choose an action to see its command and live output.";
  $("consoleSteps").hidden = !run;
  $("consoleSteps").replaceChildren();
  for (const [index, label] of (run?.steps || []).entries()) {
    const row = document.createElement("li"),
      mark = document.createElement("span"),
      text = document.createElement("span");
    const state =
      (run.finished && run.state === "success") || index < run.active
        ? "done"
        : index === run.active
          ? run.finished
            ? run.state
            : "active"
          : "pending";
    row.dataset.state = state;
    row.setAttribute("aria-label", label + ": " + state);
    mark.textContent =
      state === "done"
        ? "✓"
        : ["error", "cancelled"].includes(state)
          ? "!"
          : String(index + 1).padStart(2, "0");
    text.textContent = label;
    row.append(mark, text);
    $("consoleSteps").append(row);
  }
  const output = $("consoleOutput"),
    oldScroll = output.scrollTop;
  output.replaceChildren();
  for (const entry of run?.entries || []) {
    const row = document.createElement("div"),
      time = document.createElement("time"),
      tag = document.createElement("span"),
      text = document.createElement("span");
    row.className = "console-line";
    row.dataset.level = entry.level;
    time.textContent = entry.time;
    tag.className = "console-tag";
    tag.textContent =
      {
        command: "$",
        step: "›",
        success: "✓",
        warning: "!",
        error: "×",
        output: "│",
        info: "·",
      }[entry.level] || "·";
    text.textContent = entry.text;
    row.append(time, tag, text);
    output.append(row);
  }
  if (!run?.entries.length) {
    const p = document.createElement("p");
    p.className = "console-empty";
    p.textContent =
      "Live steps and dependency-install output will appear here.";
    output.append(p);
  }
  output.scrollTop = $("consoleFollow").checked
    ? output.scrollHeight
    : oldScroll;
  $("consoleCount").textContent = run
    ? `${run.entries.length} events` +
      (run.dropped ? ` · ${run.dropped} older events omitted` : "")
    : "No events yet";
  $("consoleMetrics").replaceChildren();
  $("consoleMetrics").hidden = !run?.metrics.length;
  for (const [label, value] of run?.metrics || []) {
    const item = document.createElement("div"),
      key = document.createElement("span"),
      strong = document.createElement("strong");
    key.textContent = label;
    strong.textContent = value;
    item.append(key, strong);
    $("consoleMetrics").append(item);
  }
  $("consoleCopy").disabled = $("consoleExport").disabled =
    !run?.entries.length;
  $("consoleClear").disabled = busy || !run;
}
function consoleTranscript() {
  if (!consoleRun) return "";
  return [
    `DevTeleport workspace activity · ${consoleRun.date}`,
    consoleRun.command,
    `State: ${$("consoleState").textContent} · elapsed ${$("consoleElapsed").textContent}`,
    ...(consoleRun.dropped
      ? [
          `${consoleRun.dropped} older events omitted; this is the retained tail.`,
        ]
      : []),
    ...consoleRun.entries.map((e) => `${e.time} [${e.level}] ${e.text}`),
  ].join("\n");
}
for (const [id, action] of [
  ["consoleCopy", "copy"],
  ["consoleExport", "export"],
])
  $(id).onclick = async () => {
    try {
      const result = await window.teleport.activityText({
        action,
        text: consoleTranscript(),
      });
      $("consoleNotice").textContent = result.cancelled
        ? "Save cancelled."
        : action === "copy"
          ? "Filtered log copied. Review before sharing."
          : "Filtered log saved. Review before sharing.";
    } catch (error) {
      $("consoleNotice").textContent = error.message.replace(
        /^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/,
        "",
      );
    }
  };
$("consoleClear").onclick = () => {
  if (busy) return;
  consoleRun = null;
  clearInterval(consoleTimer);
  renderConsole();
  $("consoleNotice").textContent =
    "Console cleared. No log is saved automatically.";
};
$("consoleFollow").onchange = () => {
  if ($("consoleFollow").checked)
    $("consoleOutput").scrollTop = $("consoleOutput").scrollHeight;
};
function reviewKey(input) {
  return JSON.stringify({ ...input, password: undefined, dryRun: undefined });
}
function syncReviewActions() {
  for (const action of ["capture", "restore"]) {
    const valid = reviews.get(action) === reviewKey(inputFor(action));
    const button = document.querySelector(`[data-action="${action}"].primary`);
    const blocked =
      action === "restore" &&
      (restoreReadiness?.ready === false ||
        ($("install").checked && restoreDependencies?.blockers?.length));
    button.disabled = busy || !valid || Boolean(blocked);
    if (action === "restore") {
      button.firstChild.textContent = $("install").checked
        ? "Restore & install "
        : "Restore files ";
    }
    const panel = button.closest(".action-panel");
    panel.dataset.reviewed = String(valid);
    $(action + "ReviewState").textContent =
      blocked && valid
        ? $("install").checked && restoreDependencies?.blockers?.length
          ? "Archive reviewed. Dependency installation needs attention."
          : "Archive reviewed. Restore readiness needs attention."
        : valid
          ? "Review complete. Ready when you are."
          : "Review " +
            (action === "capture"
              ? "your snapshot before creating it"
              : "your snapshot before restoring it");
    $(action + "Review").dataset.stale = String(!valid);
    document
      .querySelector(`[data-review-step="${action}"]`)
      .classList.toggle("is-reviewed", valid);
  }
  $("openProject").disabled =
    busy ||
    !lastData.lastRestore?.verified ||
    lastData.lastRestore.target !== $("target").value;
}
function syncComponents() {
  const current =
    workspaceInfo?.source === $("source").value ? workspaceInfo.report : null;
  for (const [id, field, label] of [
    ["includeDb", "databases", "databaseAvailability"],
    ["includeVolumes", "volumes", "volumeAvailability"],
  ]) {
    const count = current?.[field]?.length || 0;
    $(id).disabled = busy || !count;
    if (!count) $(id).checked = false;
    $(label).textContent = !current
      ? "Inspect workspace to check configuration"
      : !count
        ? "Not configured · not included"
        : `${count} configured · include only if needed`;
  }
  $("workspaceContext").textContent = current
    ? "Inspected · " + (current.project?.name || current.root.split(/[\\/]/).pop())
    : "Choose a project, then inspect it";
}
function renderInspector(report) {
  const container = $("workspaceSummary");
  container.replaceChildren();
  for (const [label, value, detail] of [
    [
      "Git repository",
      report.git
        ? report.git.branch || "Detached / unborn HEAD"
        : "No repository",
      report.git
        ? "Local history and saved changes"
        : "Project files can still be captured",
    ],
    [
      "Package manager",
      report.runtime?.packageManager || "Not detected",
      report.runtime?.lockfiles?.join(", ") || "No lockfile detected",
    ],
    [
      "PostgreSQL",
      String(report.databases?.length || 0) + " configured",
      "Requires opt-in capture",
    ],
    [
      "Docker volumes",
      String(report.volumes?.length || 0) + " configured",
      "Stop writers before capture",
    ],
  ]) {
    const card = document.createElement("div"),
      title = document.createElement("span"),
      strong = document.createElement("strong"),
      small = document.createElement("small");
    card.className = "inspector-stat";
    title.textContent = label;
    strong.textContent = value;
    small.textContent = detail;
    card.append(title, strong, small);
    container.append(card);
  }
  container.hidden = false;
}
function renderReview(action, result, input) {
  const target = $(action + "Review");
  target.replaceChildren();
  const heading = document.createElement("h3");
  heading.textContent = "Your " + action + " plan";
  const list = document.createElement("dl");
  const rows = [
    ["Entries", String(result.fileCount ?? "—")],
    ["Payload size", size(result.bytes)],
    [
      action === "capture" ? "Snapshot" : "New destination",
      action === "capture" ? input.name + ".dtp" : input.target,
    ],
    [
      "Databases",
      action === "capture"
        ? input.includeDb
          ? "Included as configured"
          : "Not selected"
        : input.restoreDb
          ? "Approved"
          : "Not selected",
    ],
    [
      "Docker volumes",
      action === "capture"
        ? input.includeVolumes
          ? "Included as configured"
          : "Not selected"
        : input.restoreVolumes
          ? "Approved"
          : "Not selected",
    ],
  ];
  if (action === "capture")
    rows.push(
      [
        "Ignored files & secrets",
        input.includeIgnored
          ? "Included by explicit choice"
          : "Excluded by default",
      ],
      [
        "Dependencies & build caches",
        input.excludeGenerated
          ? "Excluded at every project level"
          : "Follow other capture choices",
      ],
      ["Excluded entries", String(result.omitted?.length ?? 0)],
    );
  else
    rows.push([
      "Install dependencies",
      input.install
        ? "Approved for listed npm/pnpm packages"
        : "Manual, after restore",
    ]);
  for (const [label, value] of rows) {
    const dt = document.createElement("dt"),
      dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = value;
    list.append(dt, dd);
  }
  target.append(heading, list);
  if (action === "capture") {
    const environmentFiles = (result.files || []).filter((file) =>
      /(^|\/)\.env(?:\.|$)/.test(file.path),
    );
    if (environmentFiles.length) {
      const included = document.createElement("p");
      included.className = "review-warning";
      included.textContent =
        "Environment files included (contents hidden): " +
        environmentFiles
          .slice(0, 20)
          .map((file) => file.path)
          .join(", ") +
        (environmentFiles.length > 20 ? " …" : "");
      target.append(included);
    }
  }
  for (const warning of result.warnings || []) {
    const note = document.createElement("p");
    note.className = "review-warning";
    note.textContent = warning;
    target.append(note);
  }
  renderInventory(target, result);
  target.hidden = false;
  if (action === "restore") {
    restoreReadiness = result.readiness;
    restoreDependencies = result.dependencies;
    renderSetup(result.dependencies, input, false);
    renderReadiness(target, result);
    syncReviewActions();
  }
}
function renderSetup(plan, input, restored, installation = null) {
  const panel = $("restoreSetup"),
    container = $("setupPackages");
  container.replaceChildren();
  panel.hidden = false;
  $("setupTitle").textContent = restored
    ? "Your workspace is restored."
    : "What this project needs";
  $("setupIntro").textContent = installation
    ? "The selected installations completed. Check each package's status in dependency recovery and use these commands when its requirements are ready."
    : restored
      ? input.install
        ? "Dependency installation completed. Review and approve a startup command below when your configuration is ready."
        : "Your files are ready. Install the dependencies below before starting the project."
      : input.install && plan?.blockers?.length
        ? "Dependency installation is blocked. Resolve the issues below and review again, or turn installation off to restore files only."
        : input.install
          ? "After restoring, DevTeleport will install these packages automatically using your approval above. Review the commands before continuing."
          : "Select ‘Restore and install dependencies’ to download these packages automatically after restore.";
  for (const message of [
    ...(plan?.blockers || []),
    ...(plan?.warnings || []),
  ]) {
    const note = document.createElement("p");
    note.className = "field-help";
    note.textContent = message;
    container.append(note);
  }
  if (!plan?.packages?.length && !plan?.blockers?.length) {
    const note = document.createElement("p");
    note.textContent =
      "No supported dependency manifests were found. Follow the project's README for its setup and startup commands.";
    container.append(note);
  }
  for (const pkg of plan?.packages || []) {
    const item = document.createElement("div");
    item.className = "setup-package";
    item.dataset.ecosystem = pkg.ecosystem || "Node.js";
    const heading = document.createElement("h3"),
      description = document.createElement("p");
    heading.textContent =
      pkg.directory === "."
        ? "Main project · " + pkg.name
        : pkg.directory + " · " + pkg.name;
    description.textContent =
      `${pkg.ecosystem || "Node.js"} · ${pkg.framework} · ${pkg.manager} · ${pkg.dependencies.length} declared dependencies` +
      (pkg.requiredNode ? " · Node " + pkg.requiredNode : "");
    item.append(heading, description);
    for (const warning of pkg.warnings) {
      const p = document.createElement("p");
      p.className = "field-help";
      p.textContent = warning;
      item.append(p);
    }
    const install = document.createElement("p");
    install.textContent =
      pkg.installAt === pkg.directory
        ? (restored &&
          input.install &&
          (!installation ||
            installation.packages.some(
              (p) =>
                (p.key || p.directory) === (pkg.installKey || pkg.installAt) &&
                p.state === "installed",
            ))
            ? "Installed using: "
            : "Install in this folder: ") + pkg.command.join(" ")
        : "Dependencies managed at workspace root: " + pkg.installAt;
    item.append(install);
    if (pkg.dependencies.length) {
      const details = document.createElement("details"),
        summary = document.createElement("summary"),
        names = document.createElement("div");
      summary.textContent = "Dependencies to install";
      const groups = pkg.dependencyGroups || { declared: pkg.dependencies };
      for (const [group, libraries] of Object.entries(groups)) {
        if (!libraries.length) continue;
        const section = document.createElement("p"),
          label = document.createElement("strong"),
          list = document.createElement("span");
        section.className = "dependency-group";
        section.dataset.dependencyGroup = group;
        label.textContent =
          group[0].toUpperCase() + group.slice(1) + ` (${libraries.length}): `;
        list.textContent = libraries.join(", ");
        section.append(label, list);
        names.append(section);
      }
      details.append(summary, names);
      item.append(details);
    }
    if (pkg.environmentKeys.length) {
      const env = document.createElement("p");
      env.className = "field-help";
      env.textContent =
        "Configure environment values separately: " +
        pkg.environmentKeys.join(", ");
      item.append(env);
    }
    for (const script of pkg.scripts) {
      const code = document.createElement("pre");
      code.textContent =
        (pkg.directory === "."
          ? "# In the restored project folder\n"
          : "# In the restored project's " + pkg.directory + " folder\n") +
        pkg.manager +
        " run " +
        script.name;
      item.append(code);
    }
    if (!pkg.scripts.length) {
      const p = document.createElement("p");
      p.textContent =
        pkg.ecosystem && pkg.ecosystem !== "Node.js"
          ? "Follow this project's README for its build and startup commands. Dependency setup does not start the application."
          : "No dev, develop or start script is declared. See this package's README.";
      item.append(p);
    }
    container.append(item);
  }
  const collection = $("dependencyCollection");
  collection.replaceChildren();
  collection.hidden = !plan?.packages?.length;
  if (plan?.packages?.length) {
    const ecosystems = [
        ...new Set(plan.packages.map((pkg) => pkg.ecosystem || "Node.js")),
      ],
      declarations = plan.packages.reduce(
        (sum, pkg) => sum + pkg.dependencies.length,
        0,
      ),
      locations = plan.packages.filter(
        (pkg) => pkg.installAt === pkg.directory,
      ).length,
      heading = document.createElement("strong"),
      explanation = document.createElement("p");
    heading.textContent = `${plan.packages.length} projects · ${declarations} identified library declarations · ${locations} installations`;
    explanation.textContent =
      ecosystems.join(" · ") +
      ". Package managers resolve and download transitive libraries from the project's manifests and lockfiles. Private feeds need credentials; optional or platform-specific packages may be skipped by their manager.";
    collection.append(heading, explanation);
  }
}
function setupFingerprint() {
  return JSON.stringify({
    root: setupAttempt?.root,
    directories: [...setupSelection].sort(),
    tools: $("toolDirectories").value,
  });
}
function invalidateSetupReview() {
  setupPreview = null;
  setupReviewFingerprint = null;
  $("approveSetup").checked = false;
  $("setupRetryReview").hidden = true;
  syncSetupActions();
}
function syncSetupActions() {
  $("reviewSetup").disabled = busy || !setupAttempt || !setupSelection.size;
  $("approveSetup").disabled =
    busy || !setupPreview || Boolean(setupPreview.blockers?.length);
  $("runSetup").disabled =
    busy ||
    !setupPreview ||
    !$("approveSetup").checked ||
    Boolean(setupPreview.blockers?.length) ||
    setupReviewFingerprint !== setupFingerprint();
  for (const checkbox of document.querySelectorAll("[data-setup-select]"))
    checkbox.disabled = busy;
}
function renderSetupRecovery(report) {
  if (!report?.root || !Array.isArray(report.packages)) return;
  const previous = setupAttempt;
  // Progress reports can arrive before the persisted history is refreshed.
  report = {
    ...report,
    packages: report.packages.map((pkg) => ({
      ...pkg,
      previouslyInstalled:
        pkg.previouslyInstalled ||
        (pkg.state === "not-selected" &&
          previous?.root === report.root &&
          previous.packages.some(
            (old) =>
              (old.key || old.directory) === (pkg.key || pkg.directory) &&
              (old.state === "installed" || old.previouslyInstalled),
          )),
    })),
  };
  const changedAttempt =
    previous?.root !== report.root ||
    (report.state !== "running" &&
      (previous?.state === "running" ||
        previous?.updatedAt !== report.updatedAt));
  setupAttempt = report;
  if (changedAttempt || !previous) {
    setupSelection = new Set(
      report.packages
        .filter((pkg) => pkg.state !== "installed" && !pkg.previouslyInstalled)
        .map((pkg) => pkg.key || pkg.directory),
    );
    invalidateSetupReview();
  }
  $("setupRecovery").hidden = false;
  $("setupRetryTarget").value = report.root;
  $("setupRetrySummary").textContent =
    report.state === "installed"
      ? "The selected installations completed. Review again to reinstall any package. Configure services and use your startup commands when ready."
      : report.state === "running"
        ? "Installing the approved packages. Your files are already restored."
        : report.message ||
          "Dependency setup stopped. Your restored files and earlier successful installations remain.";
  const container = $("setupAttemptPackages");
  container.replaceChildren();
  const labels = {
    pending: "Pending",
    running: "Installing…",
    installed: "Installed",
    failed: "Failed",
    cancelled: "Interrupted",
    "not-run": "Not run",
    "not-selected": "Not selected",
  };
  for (const pkg of report.packages) {
    const selectionKey = pkg.key || pkg.directory;
    const item = document.createElement("label"),
      checkbox = document.createElement("input"),
      detail = document.createElement("span"),
      name = document.createElement("strong"),
      command = document.createElement("code"),
      status = document.createElement("span");
    item.className = "setup-attempt-package";
    checkbox.type = "checkbox";
    checkbox.dataset.setupSelect = "true";
    checkbox.dataset.setupDirectory = selectionKey;
    checkbox.checked = setupSelection.has(selectionKey);
    checkbox.setAttribute(
      "aria-label",
      "Retry installation in " + pkg.directory,
    );
    checkbox.onchange = () => {
      if (checkbox.checked) setupSelection.add(selectionKey);
      else setupSelection.delete(selectionKey);
      invalidateSetupReview();
    };
    detail.className = "detail";
    name.textContent =
      (pkg.directory === "." ? "Main project" : pkg.directory) +
      (pkg.ecosystem && pkg.ecosystem !== "Node.js"
        ? " · " + pkg.ecosystem
        : "");
    command.textContent = pkg.command;
    status.className = "setup-attempt-state";
    status.dataset.setupStatus = "true";
    status.dataset.setupDirectory = selectionKey;
    status.dataset.state = pkg.state;
    status.textContent = pkg.previouslyInstalled
      ? "Installed previously"
      : labels[pkg.state] || "Review required";
    detail.append(name, command);
    if (pkg.startedAt) {
      const metrics = document.createElement("small");
      metrics.textContent = [
        pkg.manager,
        pkg.managerVersion,
        pkg.retry ? "Retry" : "Initial attempt",
        "exit " + (pkg.exitCode ?? "pending or unavailable"),
        (pkg.durationMs ?? "—") + " ms",
      ].join(" · ");
      detail.append(metrics);
    }
    item.append(checkbox, detail, status);
    container.append(item);
  }
  syncSetupActions();
}
function renderSetupRetryReview(plan, input) {
  setupPreview = plan;
  setupReviewFingerprint = setupFingerprint();
  $("approveSetup").checked = false;
  const panel = $("setupRetryReview");
  panel.replaceChildren();
  const title = document.createElement("h3");
  title.textContent = "Review dependency retry";
  panel.append(title);
  for (const pkg of plan.packages || []) {
    if (
      pkg.directory !== pkg.installAt ||
      !input.installDirectories.includes(pkg.installKey || pkg.directory)
    )
      continue;
    const command = document.createElement("p");
    command.textContent = `${pkg.directory}: ${pkg.command.join(" ")}`;
    panel.append(command);
  }
  for (const message of [...(plan.blockers || []), ...(plan.warnings || [])]) {
    const note = document.createElement("p");
    note.className = "field-help";
    note.textContent = message;
    panel.append(note);
  }
  panel.hidden = false;
  syncSetupActions();
}
function setupInput(dryRun) {
  return {
    action: "setup",
    source: setupAttempt?.root,
    dryRun,
    install: !dryRun,
    approveExecution: !dryRun && $("approveSetup").checked,
    planId: setupPreview?.id,
    installDirectories: [...setupSelection],
    toolDirectories: $("toolDirectories").value,
  };
}
$("reviewSetup").onclick = () => execute(setupInput(true)).catch(() => {});
$("runSetup").onclick = () => execute(setupInput(false)).catch(() => {});
$("approveSetup").onchange = syncSetupActions;
$("toolDirectories").addEventListener("input", invalidateSetupReview);
function emptyState(container, iconName, title, copy, actionLabel, view) {
  const empty = document.createElement("div");
  empty.className = "empty-state";
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  svg.classList.add("icon");
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "#i-" + iconName);
  svg.append(use);
  const strong = document.createElement("strong"),
    p = document.createElement("p"),
    button = document.createElement("button");
  strong.textContent = title;
  p.textContent = copy;
  button.textContent = actionLabel;
  button.className = "text-button";
  button.onclick = () => navigate(view);
  empty.append(svg, strong, p, button);
  container.append(empty);
}
function settingsValue() {
  return {
    ...preferences,
    source: $("source").value,
    output: $("output").value,
    name: $("name").value,
    target: $("target").value,
    toolDirectories: $("toolDirectories").value,
    theme: $("theme").value,
    editor: $("editor").value,
    exclusions: $("exclusions").value,
    trustedPublicKey: $("trustedPublicKey").value,
    updateManifestUrl: $("updateManifestUrl").value,
    updateSignatureUrl: $("updateSignatureUrl").value,
    updatePublicKey: $("updatePublicKey").value,
    notifications: $("notifications").checked,
    startAtLogin: $("startAtLogin").checked,
  };
}
async function persist() {
  preferences = await window.teleport.settings(settingsValue());
  document.documentElement.dataset.theme = preferences.theme || "system";
  return preferences;
}
function size(bytes) {
  if (!Number.isFinite(bytes)) return "Unavailable";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let unit = 0;
  while (bytes >= 1024 && unit < 4) {
    bytes /= 1024;
    unit++;
  }
  return bytes.toFixed(unit > 1 ? 1 : 0) + " " + units[unit];
}
function row(title, detail) {
  const element = document.createElement("div");
  element.className = "list-row";
  const text = document.createElement("div");
  text.className = "detail";
  const strong = document.createElement("strong");
  strong.textContent = title;
  const small = document.createElement("small");
  small.textContent = detail;
  text.append(strong, small);
  element.append(text);
  return element;
}
async function refreshData() {
  lastData = await window.teleport.data();
  $("startupPanel").hidden = !lastData.lastRestore?.verified;
  if (lastData.lastSetup) renderSetupRecovery(lastData.lastSetup);
  const editor = $("editor");
  editor.replaceChildren();
  const automatic = document.createElement("option");
  automatic.value = "";
  automatic.textContent = "Automatic discovery / reveal in file manager";
  editor.append(automatic);
  for (const file of lastData.editors ?? []) {
    const option = document.createElement("option");
    option.value = file;
    option.textContent = file.split(/[\\/]/).pop();
    editor.append(option);
  }
  editor.value = preferences.editor || "";
  $("storage").textContent = size(lastData.storage.available);
  $("architecture").textContent =
    lastData.platform === "darwin" && lastData.architecture === "arm64"
      ? "Native Apple Silicon"
      : "Runtime: " + lastData.architecture;
  const platform = { darwin: "macOS", win32: "Windows", linux: "Linux" }[lastData.platform] || lastData.platform;
  $("shortcutKey").textContent = lastData.platform === "darwin" ? "⌘" : "Ctrl+";
  $("sideArchitecture").textContent =
    platform + " · " + lastData.architecture + " · " + lastData.version;
  $("versionInfo").textContent =
    `Version ${lastData.version} · Electron ${lastData.electron} · ${lastData.architecture}`;
  $("updateStatus").textContent = lastData.updates.reason;
  $("lastCapture").textContent = lastData.lastCapture
    ? lastData.lastCapture.file.split(/[\\/]/).pop()
    : "No captures yet";
  $("lastCaptureDetail").textContent = lastData.lastCapture
    ? `${lastData.lastCapture.fileCount} ${lastData.lastCapture.fileCount === 1 ? "entry" : "entries"} · ${new Date(lastData.lastCapture.completedAt).toLocaleString()}`
    : "Your first snapshot will appear here.";
  $("lastRestore").textContent = lastData.lastRestore
    ? lastData.lastRestore.verified
      ? "Verified"
      : "Review result"
    : "No restores yet";
  $("lastRestoreDetail").textContent = lastData.lastRestore
    ? lastData.lastRestore.target
    : "Every restore uses a new destination.";
  const workspaces = $("recentWorkspaces");
  workspaces.replaceChildren();
  if (!lastData.workspaces.length)
    emptyState(
      workspaces,
      "folder",
      "A place for your projects",
      "Inspect a workspace to see it here next time.",
      "Inspect a workspace →",
      "workspace",
    );
  for (const workspace of lastData.workspaces) {
    const item = row(workspace.name, workspace.root);
    const button = document.createElement("button");
    button.textContent = "Select";
    button.onclick = () => {
      $("source").value = workspace.root;
      syncComponents();
      syncReviewActions();
      navigate("workspace");
    };
    item.append(button);
    workspaces.append(item);
  }
  const snapshots = $("recentSnapshots");
  snapshots.replaceChildren();
  if (!lastData.snapshots.length)
    emptyState(
      snapshots,
      "layers",
      "Your first checkpoint awaits",
      "Capture your workspace to create a private, encrypted snapshot.",
      "Create a snapshot →",
      "capture",
    );
  for (const snapshot of lastData.snapshots.slice(0, 5)) {
    const item = row(
      lastData.labels?.[snapshot.file] || snapshot.file.split(/[\\/]/).pop(),
      snapshot.file,
    );
    const button = document.createElement("button");
    button.textContent = "Restore…";
    button.onclick = () => {
      $("snapshot").value = snapshot.file;
      syncReviewActions();
      navigate("restore");
    };
    item.append(button);
    snapshots.append(item);
  }
}
for (const [button, field, kind] of [
  ["chooseWorkspace", "source", "directory"],
  ["chooseOutput", "output", "directory"],
  ["chooseSnapshot", "snapshot", "snapshot"],
  ["chooseConfig", "dbConfig", "file"],
  ["chooseSendSnapshot", "sendSnapshot", "snapshot"],
  ["choosePairing", "pairing", "file"],
])
  $(button).onclick = async () => {
    try {
      const chosen = await window.teleport.choose(kind);
      if (chosen) {
        $(field).value = chosen;
        $(field).dispatchEvent(new Event("input", { bubbles: true }));
      }
    } catch (error) {
      showError(error);
    }
  };
for (const [button, field, kind] of [
  ["chooseReceiveTarget", "receiveTarget", "snapshot"],
  ["choosePairingOutput", "pairingOutput", "pairing"],
])
  $(button).onclick = async () => {
    try {
      const chosen = await window.teleport.savePath({ kind });
      if (chosen) {
        $(field).value = chosen;
        $(field).dispatchEvent(new Event("input", { bubbles: true }));
      }
    } catch (error) {
      showError(error);
    }
  };
function inputFor(action, dryRun = false) {
  return {
    action,
    dryRun,
    source:
      action === "restore"
        ? $("snapshot").value
        : action === "history"
          ? $("output").value || $("source").value
          : $("source").value,
    name: $("name").value,
    output: $("output").value,
    target: $("target").value,
    password: $(action === "capture" ? "capturePassword" : "restorePassword")
      .value,
    toolDirectories: $("toolDirectories").value,
    base:
      $(action === "capture" ? "captureBase" : "restoreBase").value ||
      undefined,
    envFiles:
      action === "capture" && environmentSelection !== null
        ? [...environmentSelection].sort()
        : undefined,
    includeDb: $("includeDb").checked,
    includeVolumes: $("includeVolumes").checked,
    includeIgnored: $("includeIgnored").checked,
    excludeGenerated: $("excludeGenerated").checked,
    restoreDb: $("restoreDb").checked,
    restoreVolumes: $("restoreVolumes").checked,
    install: $("install").checked,
    dbConfig: $("dbConfig").value,
    exclusions: $("exclusions").value,
    trustedPublicKey: $("trustedPublicKey").value,
  };
}
function setBusy(value) {
  busy = value;
  $("cancel").hidden = !value;
  for (const button of document.querySelectorAll("button"))
    if (
      !button.dataset.view &&
      !button.dataset.go &&
      !button.dataset.consoleControl
    )
      button.disabled = value ? button.id !== "cancel" : button.id === "cancel";
  syncComponents();
  syncReviewActions();
  syncSetupActions();
  syncStartup();
  syncStoreActions();
  $("consoleClear").disabled = value || !consoleRun;
}
async function execute(input) {
  if (busy) throw new Error("An operation is already running.");
  setBusy(true);
  acceptingProgress = true;
  beginConsole(input);
  activity(
    "working",
    input.dryRun ? "Reviewing your workspace…" : "Working on it…",
    "You can leave this window open. Progress will appear here.",
    "Working…",
  );
  try {
    await persist();
    const key = reviewKey(input);
    if (
      ["capture", "restore"].includes(input.action) &&
      !input.dryRun &&
      reviews.get(input.action) !== key
    )
      throw new Error(
        "Review the capture or restore plan first, after selecting your final options.",
      );
    if (
      input.action === "capture" &&
      (input.includeDb || input.includeVolumes)
    ) {
      const configuration = await window.teleport.operation({
        action: "inspect",
        source: input.source,
        toolDirectories: input.toolDirectories,
      });
      const missing = [];
      if (input.includeDb && !configuration.databases?.length)
        missing.push("PostgreSQL databases");
      if (input.includeVolumes && !configuration.volumes?.length)
        missing.push("Docker volumes");
      if (missing.length)
        throw new Error(
          "No " +
            missing.join(" or ") +
            " configured for this project. Uncheck the corresponding Include options to capture files and Git, or configure them in the project's devteleport.json and review again. Nothing has been captured.",
        );
    }
    let result = await window.teleport.operation(input);
    if (input.action === "capture" && !input.dryRun) {
      activity(
        "working",
        "Checking your new snapshot…",
        "Authenticating the encrypted archive before reporting success.",
        "Authenticating created archive…",
      );
      advanceConsole("Authenticating created archive");
      await window.teleport.operation({
        action: "snapshot-info",
        source: result.output,
        password: input.password,
        base: input.base,
        toolDirectories: input.toolDirectories,
      });
      result.archiveVerified = true;
    }
    acceptingProgress = false;
    if (input.dryRun) reviews.set(input.action, key);
    else reviews.delete(input.action);
    const rendered = JSON.stringify(result, null, 2);
    $("result").textContent =
      rendered.length > 1024 * 1024
        ? rendered.slice(0, 1024 * 1024) +
          "\n[Display truncated at 1 MiB; use the CLI for the complete report.]"
        : rendered;
    const setupBlocked =
      input.dryRun &&
      ((input.action === "restore" &&
        input.install &&
        result.dependencies?.blockers?.length) ||
        (input.action === "setup" && result.blockers?.length));
    const summary =
      input.action === "fsck"
        ? result.ok
          ? "All checked content authenticated successfully."
          : "Missing or damaged content was found. Review the integrity report below; no content was changed."
        : setupBlocked
          ? input.action === "setup"
            ? "Resolve the dependency setup issues below and review the selected packages again. Your restored files remain available."
            : "Resolve the dependency setup issues below and review again, or turn installation off to restore files only."
          : input.dryRun
            ? "Check the plan above. Change any options, then review again before continuing."
            : input.action === "capture"
              ? "Your encrypted snapshot was created and authenticated. Find it in your snapshot library."
              : input.action === "restore"
                ? input.install
                  ? "Your files were restored, dependencies installed and files verified. Follow the startup guide above."
                  : "Your files were restored and verified. Follow the dependency and startup guide above."
                : input.action === "setup"
                  ? "The selected dependency installations completed. Use the startup guide when your services and environment are ready."
                  : input.action === "verify"
                    ? result.ok
                      ? "The workspace verification completed successfully."
                      : "Some entries differ. Review the technical details."
                    : "The operation completed. Technical details are available below.";
    activity(
      result.ok === false || setupBlocked ? "error" : "success",
      result.ok === false
        ? "Integrity check needs attention."
        : setupBlocked
          ? "Dependency setup needs attention."
          : input.dryRun
            ? "Your review is ready."
            : input.action === "capture"
              ? "Your snapshot is ready."
              : input.action === "restore"
                ? "Welcome back to your workspace."
                : input.action === "inspect"
                  ? "Workspace inspected."
                  : "All done.",
      summary,
      result.ok === false || setupBlocked ? "Needs attention" : "Completed",
    );
    if (input.dryRun && ["capture", "restore"].includes(input.action))
      renderReview(input.action, result, input);
    if (input.action === "restore" && !input.dryRun)
      renderSetup(result.dependencies, input, true);
    if (input.action === "setup") {
      if (input.dryRun) renderSetupRetryReview(result, input);
      else {
        renderSetup(
          result,
          { install: true },
          true,
          result.installation?.report,
        );
        invalidateSetupReview();
      }
    }
    if (input.action === "restore" && !input.dryRun)
      $("startupPanel").hidden = false;
    if (input.action === "diff") renderComparison(result);
    if (input.action === "inspect") {
      workspaceInfo = { source: input.source, report: result };
      renderInspector(result);
      syncComponents();
      $("inspectorResult").textContent = JSON.stringify(result, null, 2);
      navigate("workspace");
    }
    if (input.action === "store-restore" && !input.dryRun) {
      renderSetup(result.dependencies, input, true);
      $("startupPanel").hidden = false;
    }
    if (input.action === "history") await renderLibrary(result);
    if (input.action === "pairing-info")
      $("transferInfo").textContent = JSON.stringify(result, null, 2);
    if (input.action === "receive") {
      $("snapshot").value = result.target;
      $("transferInfo").textContent =
        "Received and checksum-verified: " +
        result.target +
        "\nChoose Restore when ready; authentication and approval remain required.";
    }
    await refreshData();
    finishConsole(input, result);
    return result;
  } catch (error) {
    if (input.action === "setup") invalidateSetupReview();
    if (["setup", "restore"].includes(input.action))
      await refreshData().catch(() => {});
    finishConsole(input, null, error);
    showError(error);
    throw error;
  } finally {
    acceptingProgress = false;
    input.password = "";
    setBusy(false);
  }
}
for (const button of document.querySelectorAll("[data-action]"))
  button.onclick = () =>
    execute(
      inputFor(button.dataset.action, button.dataset.dry === "true"),
    ).catch(() => {});
function ask(title, password = false) {
  $("inputTitle").textContent = title;
  $("inputValue").type = password ? "password" : "text";
  $("inputValue").value = "";
  $("inputDialog").returnValue = "";
  $("inputDialog").showModal();
  return new Promise((resolve) =>
    $("inputDialog").addEventListener(
      "close",
      () => {
        const result =
          $("inputDialog").returnValue === "ok" ? $("inputValue").value : null;
        $("inputValue").value = "";
        resolve(result);
      },
      { once: true },
    ),
  );
}
async function renderLibrary(items) {
  const container = $("libraryList");
  container.replaceChildren();
  if (!items.length) {
    container.textContent = "No encrypted snapshots found in this folder.";
    return;
  }
  const data = await window.teleport.data();
  for (const item of items) {
    const element = row(
      data.labels?.[item.file] || item.file.split(/[\\/]/).pop(),
      `${size(item.bytes)} · ${item.status} · ${new Date(item.modifiedAt).toLocaleString()}`,
    );
    for (const [label, action] of [
      ["Unlock & verify", "verify"],
      ["Label", "label"],
      ["Export…", "export"],
      ["Trash…", "delete"],
    ]) {
      const button = document.createElement("button");
      button.textContent = label;
      button.onclick = async () => {
        try {
          if (action === "verify") {
            const password = await ask("Snapshot passphrase", true);
            if (password === null) return;
            await execute({
              action: "snapshot-info",
              source: item.file,
              password,
              toolDirectories: $("toolDirectories").value,
            });
          } else {
            const value = { file: item.file, action };
            if (action === "label") {
              value.label = await ask("Local display label");
              if (value.label === null) return;
            }
            const result = await window.teleport.libraryAction(value);
            $("result").textContent = JSON.stringify(result, null, 2);
            await execute(inputFor("history"));
          }
        } catch (error) {
          showError(error);
        }
      };
      element.append(button);
    }
    container.append(element);
  }
}
$("saveSettings").onclick = () =>
  persist()
    .then(() => {
      activity(
        "success",
        "Preferences saved.",
        "Your appearance and nonsecret settings are saved on this computer.",
        "Completed",
      );
      $("result").textContent = "Nonsecret preferences saved.";
    })
    .catch(showError);
$("theme").onchange = () => {
  document.documentElement.dataset.theme = $("theme").value;
  persist().catch(showError);
};
$("exportDiagnostics").onclick = () =>
  window.teleport
    .exportDiagnostics()
    .then((result) => {
      $("result").textContent = JSON.stringify(result, null, 2);
    })
    .catch(showError);
$("openProject").onclick = () =>
  window.teleport
    .openProject()
    .then((result) => {
      $("result").textContent = JSON.stringify(result, null, 2);
    })
    .catch(showError);
$("inspectRecovery").onclick = () =>
  execute({ ...inputFor("history"), action: "recover" }).catch(() => {});
$("pairingInfo").onclick = () =>
  execute({
    action: "pairing-info",
    pairing: $("pairing").value,
    toolDirectories: $("toolDirectories").value,
  }).catch(() => {});
$("sendButton").onclick = () =>
  execute({
    action: "send",
    source: $("sendSnapshot").value,
    pairing: $("pairing").value,
    password: $("sendPassword").value,
    approvePeer: $("approvePeer").checked,
    toolDirectories: $("toolDirectories").value,
  }).catch(() => {});
$("receiveButton").onclick = () =>
  execute({
    action: "receive",
    target: $("receiveTarget").value,
    pairingOutput: $("pairingOutput").value,
    bind: $("bind").value,
    advertise: $("advertise").value,
    resume: $("resumeTransfer").checked,
    approveReceive: $("approveReceive").checked,
    toolDirectories: $("toolDirectories").value,
  }).catch(() => {});
function renderCheck(event) {
  const panel = $("verificationStages");
  const item = row(event.name + " · " + event.status, event.summary);
  item.id = "stage-" + event.id;
  const prior = $(item.id);
  if (prior) prior.replaceWith(item);
  else panel.append(item);
}
$("checkServices").onclick = async () => {
  try {
    const dbConfig = $("dbConfig").value;
    if (!dbConfig)
      throw new Error("Choose a trusted database and volume mapping first.");
    if (
      !window.confirm(
        "Query mapped local databases and inspect Docker volumes using " +
          dbConfig +
          "?",
      )
    )
      return;
    renderCheck(
      await execute({
        action: "check-services",
        source: lastData.lastRestore.target,
        dbConfig,
        approveExecution: true,
        toolDirectories: $("toolDirectories").value,
      }),
    );
  } catch (error) {
    showError(error);
  }
};
window.teleport.onProgress((progress) => {
  if (!busy || !acceptingProgress) return;
  if (progress.kind === "verification") {
    renderCheck(progress.event);
    appendConsole("info", progress.event.name + " · " + progress.event.summary);
    return;
  }
  if (progress.kind === "installation") {
    renderSetupRecovery(progress.report);
    return;
  }
  if (progress.kind === "command") {
    if (consoleRun && !consoleRun.finished) {
      if (progress.action === consoleRun.action)
        consoleRun.command = progress.text;
      appendConsole("command", progress.text);
    }
    return;
  }
  if (progress.kind === "output") {
    if (consoleRun?.action === "run-project") showStartupUrls(progress.text);
    if (consoleRun && !consoleRun.finished)
      appendConsole(
        progress.stream === "stderr"
          ? "warning"
          : progress.stream === "system"
            ? "command"
            : "output",
        progress.text,
      );
    return;
  }
  if (typeof progress.phase !== "string") return;
  advanceConsole(progress.phase);
  $("status").textContent = progress.phase;
  $("activitySummary").textContent = progress.phase;
  if (progress.ready)
    $("transferInfo").textContent = JSON.stringify(progress.ready, null, 2);
});
$("cancel").onclick = () => window.teleport.cancel();
$("showWelcome").onclick = () => $("welcome").showModal();
$("welcomeDone").onclick = async () => {
  $("welcome").close();
  preferences.onboardingComplete = true;
  await persist();
  navigate("workspace");
};
window.teleport
  .settings()
  .then(async (value) => {
    preferences = value;
    for (const key of [
      "source",
      "output",
      "name",
      "target",
      "toolDirectories",
      "theme",
      "exclusions",
      "trustedPublicKey",
      "updateManifestUrl",
      "updateSignatureUrl",
      "updatePublicKey",
    ])
      if (value[key]) $(key).value = value[key];
    for (const key of ["notifications", "startAtLogin"])
      $(key).checked = Boolean(value[key]);
    document.documentElement.dataset.theme = value.theme || "system";
    await refreshData();
    syncComponents();
    syncReviewActions();
    if (!value.onboardingComplete) $("welcome").showModal();
  })
  .catch(showError);

$("checkUpdates").onclick = async () => {
  try {
    await persist();
    const result = await window.teleport.checkUpdates();
    $("updateStatus").textContent = JSON.stringify(result, null, 2);
  } catch (error) {
    $("updateStatus").textContent = error.message;
  }
};

window.teleport
  .license()
  .then((text) => {
    $("licenseText").textContent = text;
  })
  .catch((error) => {
    $("licenseText").textContent = error.message;
  });

window.teleport.onOpenSnapshot((file) => {
  $("snapshot").value = file;
  syncReviewActions();
  navigate("restore");
});

for (const element of document.querySelectorAll("input, textarea, select")) {
  element.addEventListener("input", () => {
    if (
      ["snapshot", "target", "restorePassword", "toolDirectories"].includes(
        element.id,
      )
    ) {
      $("restoreSetup").hidden = true;
      $("restoreReadinessPanel").hidden = true;
      restoreDependencies = null;
    }
    if (element.id === "source") syncComponents();
    if (["restoreDb", "restoreVolumes"].includes(element.id) && element.checked)
      document.querySelector(".mapping-details").open = true;
    syncReviewActions();
  });
  element.addEventListener("change", syncReviewActions);
}
for (const button of document.querySelectorAll("[data-toggle-password]")) {
  button.onclick = () => {
    const field = $(button.dataset.togglePassword),
      show = field.type === "password";
    field.type = show ? "text" : "password";
    button.textContent = show ? "Hide" : "Show";
    button.setAttribute("aria-pressed", String(show));
    button.setAttribute("aria-label", (show ? "Hide" : "Show") + " passphrase");
  };
}

let environmentSelection = null;
let restoreReadiness = null;
let startupPreview = null;
const startupUrls = new Set();
for (const [button, field, kind] of [
  ["chooseCaptureBase", "captureBase", "snapshot"],
  ["chooseRestoreBase", "restoreBase", "snapshot"],
  ["chooseCompareSnapshot", "compareSnapshot", "snapshot"],
  ["chooseCompareDirectory", "compareDirectory", "directory"],
  ["chooseCompareBase", "compareBase", "snapshot"],
])
  $(button).onclick = async () => {
    try {
      const value = await window.teleport.choose(kind);
      if (value) {
        $(field).value = value;
        $(field).dispatchEvent(new Event("input", { bubbles: true }));
      }
    } catch (error) {
      showError(error);
    }
  };
$("source").addEventListener("input", () => {
  environmentSelection = null;
  $("environmentSelection").replaceChildren();
  $("environmentSelection").hidden = true;
});
$("reviewEnvironment").onclick = async () => {
  try {
    const source = $("source").value;
    const result = await execute({
      action: "environment",
      source,
      toolDirectories: $("toolDirectories").value,
    });
    if (source !== $("source").value) return;
    environmentSelection = new Set();
    syncStoreActions();
    const panel = $("environmentSelection");
    panel.replaceChildren();
    panel.hidden = false;
    const note = document.createElement("p");
    note.textContent =
      "Select the .env files to include. Variable values stay hidden. Selected files may contain credentials and will travel in the encrypted snapshot.";
    panel.append(note);
    if (!result.files.length)
      panel.append(document.createTextNode("No environment files found."));
    for (const file of result.files) {
      const label = document.createElement("label"),
        checkbox = document.createElement("input"),
        text = document.createElement("span");
      label.className = "component selectable";
      checkbox.type = "checkbox";
      checkbox.dataset.envPath = file.path;
      text.textContent =
        file.path + " · " + (file.keys.join(", ") || "No variable names found");
      checkbox.onchange = () => {
        if (checkbox.checked) environmentSelection.add(file.path);
        else environmentSelection.delete(file.path);
        syncStoreActions();
        syncReviewActions();
      };
      label.append(checkbox, text);
      panel.append(label);
    }
    syncReviewActions();
  } catch (error) {
    showError(error);
  }
};
function detailList(parent, title, values) {
  const details = document.createElement("details"),
    summary = document.createElement("summary"),
    list = document.createElement("ul");
  summary.textContent = title + " (" + values.length + ")";
  for (const value of values.slice(0, 300)) {
    const item = document.createElement("li");
    item.textContent = value;
    list.append(item);
  }
  if (values.length > 300) {
    const item = document.createElement("li");
    item.textContent = "Showing 300 entries. Complete counts are shown above.";
    list.append(item);
  }
  details.append(summary, list);
  parent.append(details);
}
function renderInventory(parent, result) {
  if (result.files)
    detailList(
      parent,
      "Saved files",
      result.files.map((file) => file.path),
    );
  detailList(parent, "Excluded entries", result.omitted || []);
  const git = result.git || result.report?.git;
  const summary = document.createElement("p");
  summary.textContent =
    "Git · " +
    (git
      ? (git.branch || "Detached HEAD") + " · " + (git.commit || "No commit")
      : "No repository") +
    " · Databases · " +
    ((result.databases || result.report?.databases || [])
      .map((item) => (typeof item === "string" ? item : item.name))
      .join(", ") || "None") +
    " · Volumes · " +
    ((result.volumes || result.report?.volumes || [])
      .map((item) => (typeof item === "string" ? item : item.name))
      .join(", ") || "None");
  parent.append(summary);
  if (git?.status)
    detailList(
      parent,
      "Git changes",
      git.status.split(/\0|\n/).filter(Boolean),
    );
  if (result.incremental) {
    const note = document.createElement("p");
    note.textContent =
      "Incremental snapshot · requires base SHA-256 " +
      result.incremental.baseSha256;
    parent.append(note);
  }
}
function renderReadiness(parent, result, inline = false) {
  if (!inline) parent = $("restoreReadinessPanel");
  parent.replaceChildren();
  parent.hidden = !result.readiness;
  if (!result.readiness) return;
  const section = document.createElement("section"),
    heading = document.createElement("h3");
  heading.textContent = "Ready to run checklist";
  section.append(heading);
  const readiness = result.readiness;
  const missingEnvironment = readiness.environment.reduce(
    (count, env) => count + env.missing.length,
    0,
  );
  const blocked = readiness.checks.filter(
    (check) => check.state === "blocked",
  ).length;
  const warnings = readiness.checks.filter(
    (check) => check.state === "warning",
  ).length;
  const summary = document.createElement("p");
  summary.className = "readiness-overview";
  summary.textContent = blocked
    ? blocked + " restore blockers need attention."
    : "Files can be restored. Project startup has separate requirements and approval.";
  section.append(summary);
  section.append(
    row(
      "Environment configuration",
      missingEnvironment
        ? missingEnvironment +
            " expected values must be supplied before startup"
        : "No missing expected variable names detected; verify configuration before startup",
    ),
  );
  section.append(
    row(
      "Dependencies",
      result.dependencies?.packages?.length
        ? result.dependencies.packages.length +
            " detected projects · review installation commands below"
        : "No automatic installations detected; consult project setup instructions",
    ),
  );
  section.append(
    row(
      "Startup",
      "After restore, review detected commands under Run project. Nothing starts automatically.",
    ),
  );
  if (warnings)
    section.append(
      row(
        "Setup warnings",
        warnings + " checks need review before running the project",
      ),
    );
  const checks = document.createElement("div");
  checks.className = "readiness-checks";
  section.append(checks);
  for (const check of result.readiness.checks)
    checks.append(
      row(
        check.name,
        check.state +
          (check.version ? " · " + check.version : "") +
          (check.fix ? " · " + check.fix : ""),
      ),
    );
  for (const [name, space] of Object.entries(result.readiness.storage)) {
    if (typeof space === "object")
      section.append(
        row(
          name + " storage",
          size(space.available) +
            " available · " +
            size(space.required) +
            " required",
        ),
      );
  }
  section.append(
    row(
      "Dependency installation space",
      result.readiness.storage.installationBytes,
    ),
  );
  for (const env of result.readiness.environment)
    section.append(
      row(
        env.directory + " environment",
        env.missing.length
          ? "Supply values for " + env.missing.join(", ")
          : "Expected variable names are present",
      ),
    );
  for (const file of result.environment || [])
    section.append(
      row(
        file.path,
        file.note || file.keys.join(", ") || "No variable names detected",
      ),
    );
  const note = document.createElement("p");
  note.textContent = result.readiness.environmentNote;
  section.append(note);
  parent.append(section);
}
$("compareWorkspace").onclick = () =>
  execute({
    action: "diff",
    source: $("compareSnapshot").value,
    directory: $("compareDirectory").value || $("source").value,
    password: $("comparePassword").value,
    base: $("compareBase").value || undefined,
    toolDirectories: $("toolDirectories").value,
  }).catch(() => {});
function renderComparison(result) {
  const panel = $("comparisonResult");
  panel.replaceChildren();
  panel.append(
    row(
      result.identical ? "Workspace matches snapshot" : "Workspace changes",
      Object.entries(result.summary)
        .map(([name, count]) => count + " " + name)
        .join(" · "),
    ),
  );
  detailList(panel, "Added", result.added);
  detailList(panel, "Removed", result.removed);
  detailList(
    panel,
    "Modified",
    result.modified.map(
      (change) => change.path + " · " + change.reasons.join(", "),
    ),
  );
  panel.append(row("Git internal changes", String(result.git.changedEntries)));
  if (result.context) renderInventory(panel, result.context);
}
$("reviewStartup").onclick = async () => {
  try {
    const root = lastData.lastRestore?.target;
    startupPreview = await execute({
      action: "run-project",
      source: root,
      dryRun: true,
      toolDirectories: $("toolDirectories").value,
    });
    $("approveStartup").checked = false;
    $("verificationStages").replaceChildren();
    for (const event of startupPreview.checks || []) {
      if (event.id === "configuration") {
        const absent = (lastData.lastRestore.expectedFiles || []).filter(
          (file) => !startupPreview.environmentFiles?.includes(file),
        );
        if (absent.length) {
          event.status = "blocked";
          event.summary =
            "Missing restored files: " +
            absent.join(", ") +
            ". " +
            event.summary;
        }
      }
      if (
        ["authentication", "files"].includes(event.id) &&
        lastData.lastRestore?.verified
      )
        renderCheck({
          ...event,
          status: "passed",
          summary: "Verified at restore · " + lastData.lastRestore.completedAt,
        });
      else if (
        event.id === "dependencies" &&
        lastData.lastSetup?.root === root
      ) {
        const report = lastData.lastSetup;
        renderCheck({
          ...event,
          status: report.state,
          summary:
            report.packages
              .map(
                (p) =>
                  p.directory +
                  " · " +
                  p.state +
                  " · " +
                  (p.manager || "") +
                  " " +
                  (p.managerVersion || "") +
                  " · exit " +
                  (p.exitCode ?? "unknown") +
                  " · " +
                  (p.durationMs ?? "?") +
                  " ms" +
                  (p.retry ? " · retry" : ""),
              )
              .join(" / ") +
            " · Manager results only. " +
            event.summary,
        });
      } else renderCheck(event);
    }
    const panel = $("startupCommands");
    panel.replaceChildren();
    for (const [index, command] of startupPreview.commands.entries()) {
      const label = document.createElement("label"),
        radio = document.createElement("input"),
        text = document.createElement("span");
      radio.type = "radio";
      radio.name = "startupCommand";
      radio.value = String(index);
      radio.checked = index === 0;
      text.textContent =
        command.directory +
        " · " +
        command.command.join(" ") +
        " · " +
        command.definition;
      label.className = "component selectable";
      label.append(radio, text);
      panel.append(label);
    }
    if (!startupPreview.commands.length)
      panel.textContent =
        "No supported startup scripts detected. Follow the project's README.";
    syncStartup();
  } catch (error) {
    startupPreview = null;
    showError(error);
  }
};
function syncStartup() {
  $("runStartup").disabled =
    busy || !startupPreview?.commands.length || !$("approveStartup").checked;
}
$("approveStartup").onchange = syncStartup;
$("runStartup").onclick = async () => {
  const radio = document.querySelector('input[name="startupCommand"]:checked');
  const selected = startupPreview?.commands[Number(radio?.value)];
  if (!selected || !$("approveStartup").checked) return;
  const preview = startupPreview;
  startupPreview = null;
  $("approveStartup").checked = false;
  startupUrls.clear();
  $("startupUrls").replaceChildren();
  try {
    await execute({
      action: "run-project",
      source: preview.root,
      port: $("healthPort").value,
      planId: preview.id,
      packageDirectory: selected.directory,
      script: selected.script,
      approveExecution: true,
      toolDirectories: $("toolDirectories").value,
    });
  } catch {
  } finally {
    renderCheck({
      id: "health",
      name: "Application health",
      status: "unknown",
      summary: "Supervision ended. Review startup again to retry.",
    });
    if ($("stage-process")?.textContent.includes("running"))
      renderCheck({
        id: "process",
        name: "Project process",
        status: "stopped",
        summary:
          "Supervision ended. Check the console for cancellation or failure.",
      });
    syncStartup();
  }
};
function showStartupUrls(text) {
  for (const match of String(text).matchAll(
    /https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?(?:\/[^\s<>"']*)?/g,
  )) {
    try {
      const url = new URL(match[0]);
      if (
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        continue;
      if (!startupUrls.has(url.href)) {
        startupUrls.add(url.href);
        const item = document.createElement("p");
        item.textContent = "Local project URL · " + url.href;
        $("startupUrls").append(item);
      }
    } catch {}
  }
}

const storeReviews = new Map();
function storeInput(action, dryRun = false) {
  if (action === "store-capture")
    return {
      ...inputFor("capture", dryRun),
      action,
      base: undefined,
      store: $("storePath").value,
      password: $("storePassword").value,
    };
  return {
    action,
    dryRun,
    source: $("storePath").value,
    password: $("storePassword").value,
    checkpoint: $("storeCheckpoint").value,
    target: $("storeTarget").value,
    toolDirectories: $("toolDirectories").value,
  };
}
function storeReviewKey(input) {
  return JSON.stringify({ ...input, dryRun: undefined });
}
function syncStoreActions() {
  $("captureStore").disabled =
    busy ||
    storeReviews.get("store-capture") !==
      storeReviewKey(storeInput("store-capture"));
  $("restoreStore").disabled =
    busy ||
    storeReviews.get("store-restore") !==
      storeReviewKey(storeInput("store-restore"));
}
for (const element of document.querySelectorAll("input, select, textarea")) {
  element.addEventListener("input", syncStoreActions);
  element.addEventListener("change", syncStoreActions);
}
$("chooseStore").onclick = async () => {
  try {
    const chosen = await window.teleport.choose("directory");
    if (chosen) {
      $("storePath").value = chosen;
      syncStoreActions();
    }
  } catch (error) {
    showError(error);
  }
};
async function storeAction(action, dryRun = false) {
  const input = storeInput(action, dryRun),
    key = storeReviewKey(input);
  if (dryRun) {
    storeReviews.delete(action);
    const review = $(
      action === "store-capture" ? "storeCaptureReview" : "storeRestoreReview",
    );
    review.replaceChildren();
    review.hidden = true;
  }
  try {
    const result = await execute(input);
    const panel = $("storeResult");
    panel.replaceChildren();
    if (action === "store-init")
      panel.append(row("Store initialized", result.store));
    if (action === "store-list") {
      const select = $("storeCheckpoint");
      select.replaceChildren();
      for (const checkpoint of result.checkpoints) {
        const option = document.createElement("option");
        option.value = checkpoint.checkpoint;
        option.textContent =
          checkpoint.name +
          " · " +
          new Date(checkpoint.createdAt).toLocaleString();
        select.append(option);
      }
      if (!result.checkpoints.length) {
        const option = document.createElement("option");
        option.value = "";
        option.textContent = "No checkpoints yet";
        select.append(option);
      }
      panel.append(
        row("Encrypted checkpoints", String(result.checkpoints.length)),
      );
    }
    if (action === "fsck") {
      panel.append(
        row(
          "Encrypted object storage",
          result.totalBytes +
            " bytes in store · " +
            result.objectBytes +
            " bytes · " +
            result.sharedBytes +
            " shared · " +
            (result.orphanBytes ?? "unknown") +
            " unreferenced",
        ),
      );
      for (const id of result.interruptedCleanup || []) {
        const retry = document.createElement("button");
        retry.textContent = "Review interrupted cleanup · " + id.slice(0, 12);
        retry.onclick = () => reviewDeletion(id);
        panel.append(retry);
      }
      if (result.coordination?.length)
        panel.append(
          row(
            "Store coordination",
            "Active or interrupted operation. Close all clients and check the recovery guide.",
          ),
        );
      panel.append(
        row(
          result.ok ? "Integrity check passed" : "Store needs attention",
          result.checkedSnapshots +
            " checkpoints · " +
            result.checkedObjects +
            " objects checked",
        ),
      );
      detailList(panel, "Missing objects", result.missing || []);
      detailList(
        panel,
        "Damaged entries",
        (result.corrupt || []).map(
          (item) => item.kind + " " + item.id + " · " + item.reason,
        ),
      );
      detailList(
        panel,
        "Unreferenced objects",
        result.unreferencedObjects || [],
      );
      for (const warning of result.warnings || [])
        panel.append(row("Store notice", warning));
    }
    if (["store-capture", "store-restore"].includes(action)) {
      if (dryRun) {
        const review = $(
          action === "store-capture"
            ? "storeCaptureReview"
            : "storeRestoreReview",
        );
        review.replaceChildren();
        review.hidden = false;
        renderInventory(review, result);
        if (result.readiness) {
          const checklist = document.createElement("div");
          review.append(checklist);
          renderReadiness(checklist, result, true);
        }
        if (result.readiness?.ready !== false) storeReviews.set(action, key);
      } else {
        storeReviews.delete(action);
        panel.append(
          row(
            action === "store-capture"
              ? "Checkpoint captured"
              : "Checkpoint restored",
            result.checkpoint,
          ),
        );
        if (action === "store-capture") {
          panel.append(
            row(
              "Stored new content",
              result.newObjects + " objects · " + size(result.newBytes),
            ),
          );
          panel.append(
            row(
              "Reused content",
              result.reusedReferences +
                " file/component references · " +
                size(result.reusedBytes),
            ),
          );
        }
      }
    }
    return result;
  } catch (error) {
    storeReviews.delete(action);
    throw error;
  } finally {
    syncStoreActions();
  }
}
for (const [id, action, dry] of [
  ["initStore", "store-init", false],
  ["listStore", "store-list", false],
  ["checkStore", "fsck", false],
  ["reviewStoreCapture", "store-capture", true],
  ["captureStore", "store-capture", false],
  ["reviewStoreRestore", "store-restore", true],
  ["restoreStore", "store-restore", false],
])
  $(id).onclick = () => storeAction(action, dry).catch(() => {});
async function reviewDeletion(id) {
  const input = { ...storeInput("store-delete", true), checkpoint: id };
  const panel = $("storeResult");
  panel.replaceChildren();
  try {
    const plan = await execute(input);
    panel.replaceChildren(
      row(
        plan.recovering ? "Resume cleanup" : "Permanent deletion",
        plan.name + " · " + id,
      ),
      row(
        "References",
        plan.references + " · " + plan.uniqueObjects + " unique",
      ),
      row(
        "Exclusive objects",
        plan.exclusiveObjects.length +
          " · up to " +
          plan.estimatedReclaimableBytes +
          " bytes",
      ),
      row("Shared objects retained", String(plan.sharedObjects.length)),
      row(
        "Other referenced objects retained",
        String(plan.untouchedReferencedObjects),
      ),
      row("Scope", plan.note),
    );
    for (const warning of plan.warnings) panel.append(row("Blocked", warning));
    if (!plan.executionSupported) return;
    const confirm = document.createElement("button");
    confirm.textContent = "Delete permanently…";
    panel.append(confirm);
    confirm.onclick = async () => {
      confirm.disabled = true;
      try {
        if (
          (!plan.recovering && id !== $("storeCheckpoint").value) ||
          input.source !== $("storePath").value ||
          input.password !== $("storePassword").value
        )
          throw new Error("Review the selected store again.");
        const done = await execute({
          ...input,
          dryRun: false,
          approveCleanup: true,
          planId: plan.planId,
        });
        $("storeCheckpoint").replaceChildren();
        panel.replaceChildren(
          row(
            "Cleanup complete",
            done.deletedObjects +
              " objects removed · " +
              done.actualReclaimedBytes +
              " bytes reclaimed. List checkpoints again.",
          ),
        );
      } catch (error) {
        showError(error);
      }
    };
  } catch (error) {
    showError(error);
  }
}
$("previewDelete").onclick = () => reviewDeletion($("storeCheckpoint").value);
$("exportStore").onclick = async () => {
  try {
    const output = await window.teleport.savePath({ kind: "snapshot" });
    if (!output) return;
    const input = storeInput("store-export");
    input.target = output;
    const result = await execute(input);
    $("storeResult").replaceChildren(
      row("Standalone snapshot exported", result.output),
    );
  } catch (error) {
    showError(error);
  }
};

for (const [button, field, store] of [
  ["suggestRestoreTarget", "target", false],
  ["suggestStoreTarget", "storeTarget", true],
]) {
  $(button).onclick = async () => {
    try {
      const parent = await window.teleport.choose("directory");
      if (!parent) return;
      const name = store
        ? $("storeCheckpoint").selectedOptions[0]?.textContent.split(" · ")[0]
        : $("snapshot")
            .value.split(/[\\/]/)
            .pop()
            ?.replace(/\.dtp$/i, "");
      const result = await window.teleport.suggestDestination({
        parent,
        name: name || "workspace",
      });
      $(field).value = result.target;
      $(field).dispatchEvent(new Event("input", { bubbles: true }));
      syncReviewActions();
      syncStoreActions();
    } catch (error) {
      showError(error);
    }
  };
}
