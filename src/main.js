import {
  ERROR_CODES,
  buildBackupFileName,
  buildBackupFolderName,
  cryptoId,
  groupAttempts,
  parseFigmaTeamId,
  parseFigmaUrls,
  toCsv
} from "./figma.js";
import {
  FIGMA_OAUTH_CLIENT_ID,
  FIGMA_OAUTH_SCOPES,
  createFigmaAuthRequest,
  getDefaultRedirectUri,
  parseFigmaOAuthCallback
} from "./figma-auth.js";
import { DEFAULT_SETTINGS, loadState, resetState, saveState } from "./storage.js";

const TRANSIENT_STATUSES = new Set(["queued", "opening", "waiting_for_user", "waiting_for_download", "downloading", "organizing", "skipped"]);

const APP_PASSWORD = "Mabel123#";
const ACCESS_SESSION_KEY = "figfeast-access-unlocked";
const AUTO_LOCK_OPTIONS = [
  { label: "Auto-lock off", value: 0 },
  { label: "5 minutes", value: 5 },
  { label: "15 minutes", value: 15 },
  { label: "30 minutes", value: 30 },
  { label: "1 hour", value: 60 }
];
const QUEUE_DELAY_OPTIONS = [
  { label: "Off",               value: "off"      },
  { label: "Cautious (30–50s)", value: "cautious" },
  { label: "Stealth (60–120s)", value: "stealth"  }
];

let state = loadState();
// Drop files that have never been backed up and have no queue entry.
// Also reset any stale transient statuses for files not currently in the queue.
{
  const queuedFileIds = new Set(state.queueItems.map((i) => i.fileId));
  state = {
    ...state,
    files: state.files
      .filter((f) => queuedFileIds.has(f.id) || f.latestBackupPath)
      .map((f) =>
        !queuedFileIds.has(f.id) && TRANSIENT_STATUSES.has(f.latestStatus)
          ? { ...f, latestStatus: f.latestBackupPath ? "success" : null }
          : f
      )
  };
}
let activeView = "dashboard";
let setupAnimationDone = false;
let accessUnlocked = sessionStorage.getItem(ACCESS_SESSION_KEY) === "true";
let accessError = "";
let autoLockTimer = null;
let selectedFileId = state.files[0]?.id || null;
let intakeMessage = "";
let invalidImports = [];
let autoLoadAttemptedTeamId = "";
let queueRunActive = false;
let currentBackupController = null;
let toast = null;
let toastTimer = null;
let pendingConfirmation = null;
let queueCountdownEndsAt = null;
let queueCountdownTicker = null;
let queueCountdownTimer = null;
let lastBackupReconcileSignature = "";
let folderWarning = null;
let discoveryFramePending = false;
let figmaStatusFilter = "all";
let recentlyUpdatedTimeline = "24h";
let recentCardsPerPage = 3;
let carouselResizeObserver = null;
let figmaSelectMode = false;
let figmaSelectedFileKeys = new Set();
let figmaSelectProjectId = null;
const carouselTimers = new Map();

const app = document.querySelector("#app");
const rendererToken = document.querySelector('meta[name="x-renderer-token"]')?.content || "";
handleFigmaOAuthCallback();

// Receive OAuth callback from Electron main process (deep link via figfeast://)
window.figfeastBridge?.onOAuthCallback((search) => {
  const fakeUrl = `${window.location.origin}/${search}`;
  const params = new URLSearchParams(search.replace(/^\?/, ""));
  if (params.has("code") || params.has("error")) {
    const currentState = state.figmaAuth?.lastAuthState || "";
    const result = parseFigmaOAuthCallback(fakeUrl, currentState);
    window.history.replaceState({}, "", window.location.pathname);
    if (!result.ok) {
      patchState({ figmaAuth: { ...state.figmaAuth, status: "exchange_failed", errorMessage: result.errorMessage } });
    } else {
      patchState({ figmaAuth: { ...state.figmaAuth, status: "pending_token_exchange" } });
      apiPost("/api/figma/exchange", { code: result.code, redirectUri: state.settings.figmaRedirectUri || getDefaultRedirectUri() })
        .then((exchange) => patchState({
          figmaAuth: { ...state.figmaAuth, status: "connected", user: exchange.user, authUrl: "", errorMessage: "" },
          logs: addLog(`Connected as @${exchange.user?.handle || "Figma user"}.`, "success")
        }))
        .catch(() => patchState({ figmaAuth: { ...state.figmaAuth, status: "exchange_failed", errorMessage: "Token exchange failed." } }));
    }
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && state.figmaPreview?.isOpen) closeFigmaPreview();
});
["click", "keydown", "pointerdown", "touchstart", "scroll", "input", "focusin"].forEach((eventName) => {
  document.addEventListener(eventName, recordUserActivity, { passive: true });
});
window.addEventListener("resize", scheduleDiscoveryFrameUpdate);

function setState(nextState) {
  state = nextState;
  saveState(state);
  render();
}

function patchState(patch) {
  setState({ ...state, ...patch });
}

function addLog(message, level = "info", { folderPath = null, viewQueue = false, silent = false } = {}) {
  if (!silent) showToast(message, level, folderPath, viewQueue);
  return [
    {
      id: cryptoId(),
      at: new Date().toISOString(),
      level,
      message
    },
    ...state.logs
  ].slice(0, 120);
}

function showToast(message, level = "info", folderPath = null, viewQueue = false) {
  toast = {
    id: cryptoId(),
    message,
    level,
    folderPath,
    viewQueue
  };
  window.clearTimeout(toastTimer);
  if (!folderPath) {
    toastTimer = window.setTimeout(() => {
      toast = null;
      animateToastOut();
    }, level === "warn" ? 6500 : 4500);
  }
}

function animateToastOut() {
  const el = app.querySelector(".toast");
  if (!el) return;
  el.classList.add("exiting");
  el.addEventListener("animationend", () => el.remove(), { once: true });
}

function dismissToast() {
  window.clearTimeout(toastTimer);
  toast = null;
  animateToastOut();
}

function addFilesFromText(text, source = "manual_paste") {
  const results = parseFigmaUrls(text, source);
  const existingKeys = new Set(state.files.map((file) => file.fileKey));
  const nextFiles = [...state.files];
  const nextQueue = [...state.queueItems];
  invalidImports = [];

  results.forEach((result) => {
    if (!result.ok) {
      invalidImports.push(result);
      return;
    }

    if (existingKeys.has(result.record.fileKey)) {
      invalidImports.push({
        ok: false,
        rawUrl: result.record.rawUrl,
        errorCode: ERROR_CODES.DUPLICATE_FILE,
        errorMessage: "This Figma file is already tracked."
      });
      return;
    }

    existingKeys.add(result.record.fileKey);
    nextFiles.push(result.record);
    nextQueue.push({
      id: cryptoId(),
      fileId: result.record.id,
      status: "queued",
      position: nextQueue.length + 1,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    });
  });

  const addedCount = nextFiles.length - state.files.length;
  intakeMessage = `${addedCount} ${addedCount === 1 ? "file" : "files"} added to queue.`;
  patchState({
    files: nextFiles,
    queueItems: nextQueue,
    logs: addLog(intakeMessage, "info", { viewQueue: true })
  });
}

function updateFileStatus(fileId, status, extras = {}) {
  const now = new Date().toISOString();
  const files = state.files.map((file) =>
    file.id === fileId ? { ...file, latestStatus: status, updatedAt: now, ...extras } : file
  );
  const queueItems = state.queueItems.map((item) =>
    item.fileId === fileId ? { ...item, status, updatedAt: now } : item
  );
  patchState({ files, queueItems, logs: addLog(`Marked as ${status.replaceAll("_", " ")}.`) });
}

async function startNextBackup() {
  if (state.currentBackupFileId) return;
  queueRunActive = true;

  const nextItem = state.queueItems.find((item) => item.status === "queued");
  if (!nextItem) {
    queueRunActive = false;
    patchState({ logs: addLog("All backups complete.", "success", { folderPath: `${state.settings.backupFolderPath || "~/Downloads/FigFeast Backups"}/Figma Backup Files` }) });
    return;
  }

  const storedFile = state.files.find((record) => record.id === nextItem.fileId);
  const file = storedFile ? withDiscoveredProject(storedFile) : null;
  if (!file) {
    updateFileStatus(nextItem.fileId, "failed");
    scheduleNextQueuedBackup();
    return;
  }

  const now = new Date().toISOString();
  const files = state.files.map((record) =>
    record.id === file.id
      ? { ...file, latestStatus: "opening", updatedAt: now }
      : ["opening", "waiting_for_user", "waiting_for_download", "downloading", "organizing"].includes(record.latestStatus)
        ? { ...record, latestStatus: "queued", updatedAt: now }
        : record
  );
  const queueItems = state.queueItems.map((item) =>
    item.fileId === file.id
      ? { ...item, status: "opening", updatedAt: now }
      : ["opening", "waiting_for_user", "waiting_for_download", "downloading", "organizing"].includes(item.status)
        ? { ...item, status: "queued", updatedAt: now }
        : item
  );

  setState({
    ...state,
    files,
    queueItems,
    currentBackupFileId: file.id,
    lastRequestedOpenUrl: file.fileUrl,
    logs: addLog(`Opening Figma file...`)
  });

  if (state.settings.backupFolderPath) {
    const validation = await apiPost("/api/folders/validate", { folderPath: state.settings.backupFolderPath })
      .catch((e) => ({ ok: false, error: "FOLDER_NOT_FOUND", message: e.message }));
    if (!validation.ok) {
      folderWarning = { error: validation.error, message: validation.message };
      updateFileStatus(file.id, "failed", { backupMessage: validation.message });
      patchState({ currentBackupFileId: null, logs: addLog(validation.message, "warn") });
      scheduleNextQueuedBackup();
      return;
    }
    folderWarning = null;
  }

  updateFileStatus(file.id, "waiting_for_user", {
    backupMessage: "A separate Figma browser is opening. Sign in there if requested."
  });

  currentBackupController = new AbortController();
  try {
    const result = await apiPost("/api/backups/single", {
      file,
      backupFolderPath: state.settings.backupFolderPath,
      timeoutMinutes: state.settings.perFileTimeoutMinutes
    }, currentBackupController.signal);
    completeBackup(file.id, result);
  } catch (error) {
    if (error.name === "AbortError") return;
    updateFileStatus(file.id, error.code === "FIGMA_LOGIN_OR_FILE_TIMEOUT" ? "manual_action_required" : "failed", {
      backupMessage: error.message
    });
    patchState({ currentBackupFileId: null });
    scheduleNextQueuedBackup();
  } finally {
    currentBackupController = null;
  }
}

function getQueueDelay() {
  const mode = state.settings.queueDelayMode || "off";
  if (mode === "cautious") {
    const base = 30000 + Math.random() * 20000; // 30–50s
    return Math.round(base * (1 + (Math.random() - 0.5) * 2 * 0.15));
  }
  if (mode === "stealth") {
    const base = 60000 + Math.random() * 60000; // 60–120s
    return Math.round(base * (1 + (Math.random() - 0.5) * 2 * 0.25));
  }
  return 800;
}

function scheduleNextQueuedBackup() {
  if (!queueRunActive) return;
  const delayMs = getQueueDelay();
  if (delayMs > 2000) {
    const seconds = Math.round(delayMs / 1000);
    patchState({ logs: addLog(`Waiting ${seconds}s before next backup.`) });
    queueCountdownEndsAt = new Date(Date.now() + delayMs);
    queueCountdownTicker = window.setInterval(render, 1000);
    if (queueCountdownTimer) { window.clearTimeout(queueCountdownTimer); queueCountdownTimer = null; }
    queueCountdownTimer = window.setTimeout(() => {
      window.clearInterval(queueCountdownTicker);
      queueCountdownTicker = null;
      queueCountdownEndsAt = null;
      queueCountdownTimer = null;
      if (queueRunActive && !state.currentBackupFileId) startNextBackup();
    }, delayMs);
  } else {
    window.setTimeout(() => {
      if (queueRunActive && !state.currentBackupFileId) startNextBackup();
    }, delayMs);
  }
}

function stopBackupQueue() {
  const now = new Date().toISOString();
  const activeId = state.currentBackupFileId;

  if (currentBackupController) {
    currentBackupController.abort();
    currentBackupController = null;
  }
  fetch("/api/backups/cancel", { method: "POST", headers: { "X-Renderer-Token": rendererToken } }).catch(() => {});

  queueRunActive = false;
  if (queueCountdownTimer) {
    window.clearTimeout(queueCountdownTimer);
    queueCountdownTimer = null;
  }
  if (queueCountdownTicker) {
    window.clearInterval(queueCountdownTicker);
    queueCountdownTicker = null;
  }
  queueCountdownEndsAt = null;
  patchState({
    currentBackupFileId: null,
    files: state.files.map((file) =>
      (file.id === activeId || file.latestStatus === "queued")
        ? { ...file, latestStatus: "skipped", updatedAt: now }
        : file
    ),
    queueItems: state.queueItems.map((item) =>
      (item.fileId === activeId || item.status === "queued")
        ? { ...item, status: "skipped", updatedAt: now }
        : item
    ),
    logs: addLog("Queue stopped. Files marked as skipped.", "warn")
  });
}

function removeQueueItem(fileId) {
  const file = state.files.find((record) => record.id === fileId);
  patchState({
    queueItems: state.queueItems.filter((item) => item.fileId !== fileId),
    files: state.files.map((f) => f.id === fileId && TRANSIENT_STATUSES.has(f.latestStatus) ? { ...f, latestStatus: f.latestBackupPath ? "success" : null } : f),
    logs: addLog(`"${file?.displayName || "File"}" removed from queue.`, "warn")
  });
}

function completeBackup(fileId, backupResult = {}) {
  const storedFile = state.files.find((record) => record.id === fileId);
  const file = storedFile ? withDiscoveredProject(storedFile) : null;
  if (!file) return;

  const extension = backupResult.extension || ".fig";
  const timestamp = backupResult.completedAt ? new Date(backupResult.completedAt) : new Date();
  const backupFolder = buildBackupFolderName(file);
  const backupFileName = buildBackupFileName(file, extension, timestamp);
  const backupRoot = state.settings.backupFolderPath || "~/Downloads/FigFeast Backups";
  const finalBackupPath = backupResult.finalBackupPath || `${backupRoot}/Figma Backup Files/${backupFolder}/${backupFileName}`;
  const completedAt = timestamp.toISOString();
  const attempt = {
    id: cryptoId(),
    fileId,
    startedAt: completedAt,
    completedAt,
    status: "success",
    originalDownloadPath: backupResult.suggestedFilename || `${state.settings.downloadsFolderPath || "~/Downloads"}/${backupFileName}`,
    finalBackupPath,
    fileSizeBytes: backupResult.fileSizeBytes || 2489312,
    extension,
    appVersion: "0.1.0"
  };

  const files = state.files.map((record) =>
    record.id === fileId
      ? {
          ...record,
          projectId: file.projectId,
          projectName: file.projectName,
          latestStatus: "success",
          lastBackupAt: completedAt,
          latestBackupPath: finalBackupPath,
          latestBackupExtension: extension,
          updatedAt: completedAt
        }
      : record
  );
  const queueItems = state.queueItems.map((item) =>
    item.fileId === fileId ? { ...item, status: "success", updatedAt: completedAt } : item
  );

  setState({
    ...state,
    files,
    queueItems,
    backupAttempts: [...state.backupAttempts, attempt],
    logs: addLog(`Backup saved - ${file.displayName}.`, "success", { folderPath: finalBackupPath.substring(0, finalBackupPath.lastIndexOf("/")) }),
    currentBackupFileId: null
  });
  scheduleNextQueuedBackup();
}

function exportReport(format) {
  const content =
    format === "json"
      ? JSON.stringify({ files: state.files, backupAttempts: state.backupAttempts }, null, 2)
      : toCsv(state.files, state.backupAttempts);
  const type = format === "json" ? "application/json" : "text/csv";
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `figfeast-backup-report.${format}`;
  link.click();
  URL.revokeObjectURL(url);
  patchState({ logs: addLog(`${format.toUpperCase()} report exported.`, "success") });
}

function openExternalLink(url) {
  if (!url) return;
  window.figfeastBridge ? window.figfeastBridge.openExternal(url) : window.open(url, "_blank");
}

function startFigmaLogin() {
  const raw = state.settings.figmaRedirectUri || getDefaultRedirectUri();
  const redirectUri = raw.replace(/^(https?:\/\/)localhost\b/, "$1127.0.0.1");
  console.log("[figma-auth] redirect_uri sent to Figma:", redirectUri);
  const request = createFigmaAuthRequest({ redirectUri });
  patchState({
    figmaAuth: {
      ...state.figmaAuth,
      status: "auth_url_ready",
      authUrl: request.authUrl,
      lastAuthState: request.state,
      pendingCodeReceivedAt: "",
      errorMessage: "",
      user: null
    },
    logs: addLog("Figma login ready.")
  });
}

async function disconnectFigma() {
  try {
    await fetch("/api/figma/disconnect", { method: "POST", headers: { "X-Renderer-Token": rendererToken } });
  } catch {
    // The local UI can still clear its state if the dev backend is unavailable.
  }
  patchState({
    figmaAuth: {
      status: "not_connected",
      authUrl: "",
      lastAuthState: "",
      pendingCodeReceivedAt: "",
      errorMessage: "",
      user: null
    },
    figmaDiscovery: {
      projects: [],
      projectFiles: {},
      selectedProjectId: "",
      isLoading: false,
      errorMessage: ""
    },
    logs: addLog("Figma disconnected.")
  });
}

async function handleFigmaOAuthCallback() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("code") && !params.has("error")) return;

  const currentState = state.figmaAuth?.lastAuthState || "";
  const result = parseFigmaOAuthCallback(window.location.href, currentState);
  const cleanUrl = `${window.location.origin}${window.location.pathname}`;
  window.history.replaceState({}, "", cleanUrl);

  if (!result.ok) {
    state = {
      ...state,
      figmaAuth: {
        ...state.figmaAuth,
        status: "error",
        errorMessage: result.errorMessage
      },
      logs: addLog(`Figma login failed. ${result.errorMessage}`, "warn")
    };
    saveState(state);
    return;
  }

  state = {
    ...state,
    figmaAuth: {
      ...state.figmaAuth,
      status: "pending_token_exchange",
      authUrl: "",
      pendingCodeReceivedAt: result.receivedAt,
      errorMessage: ""
    },
    logs: addLog("Connecting to Figma...")
  };
  saveState(state);

  try {
    const rawRedirectUri = state.settings.figmaRedirectUri || getDefaultRedirectUri();
    const redirectUri = rawRedirectUri.replace(/^(https?:\/\/)localhost\b/, "$1127.0.0.1");
    const exchange = await apiPost("/api/figma/exchange", {
      code: result.code,
      redirectUri
    });
    state = {
      ...state,
      figmaAuth: {
        ...state.figmaAuth,
        status: "connected",
        pendingCodeReceivedAt: "",
        errorMessage: "",
        user: exchange.user
      },
      logs: addLog(`Connected as @${exchange.user?.handle || "Figma user"}.`, "success")
    };
    saveState(state);
    render();
  } catch (error) {
    state = {
      ...state,
      figmaAuth: {
        ...state.figmaAuth,
        status: "exchange_failed",
        errorMessage: error.message
      },
      logs: addLog(`Couldn't connect to Figma. ${error.message}`, "warn")
    };
    saveState(state);
    render();
  }
}

async function loadFigmaSession() {
  try {
    const session = await apiGet("/api/figma/session");
    if (!session.connected) {
      patchState({
        figmaAuth: {
          ...state.figmaAuth,
          status: "not_connected",
          authUrl: "",
          errorMessage: "",
          user: null
        },
        figmaDiscovery: {
          ...state.figmaDiscovery,
          projects: [],
          projectFiles: {},
          loadedTeamId: "",
          selectedProjectId: "",
          errorMessage: ""
        },
        logs: addLog("Figma session expired - reconnect in Settings.", "warn")
      });
      return;
    }
    patchState({
      figmaAuth: {
        ...state.figmaAuth,
        status: "connected",
        errorMessage: "",
        user: session.user
      },
      logs: addLog("Figma session refreshed.")
    });
  } catch (error) {
    patchState({
      figmaAuth: {
        ...state.figmaAuth,
        errorMessage: error.message
      },
      logs: addLog("Couldn't refresh Figma session.", "warn")
    });
  }
}

async function connectBackupBrowser() {
  patchState({
    backupBrowser: { status: "connecting", errorMessage: "" },
    logs: addLog("Waiting for Figma sign-in...")
  });
  try {
    await apiPost("/api/backups/browser/connect", {
      timeoutMinutes: state.settings.perFileTimeoutMinutes
    });
    patchState({
      backupBrowser: { status: "connected", errorMessage: "" },
      logs: addLog("Backup browser connected.", "success")
    });
  } catch (error) {
    patchState({
      backupBrowser: { status: "error", errorMessage: error.message },
      logs: addLog("Backup browser couldn't connect.", "warn")
    });
  }
}

function setFigmaDiscovery(patch) {
  patchState({
    figmaDiscovery: {
      ...state.figmaDiscovery,
      ...patch
    }
  });
}

function getMissingProjectFileCountIds(projects = state.figmaDiscovery.projects || []) {
  const projectFiles = state.figmaDiscovery.projectFiles || {};
  return projects
    .filter((project) => !Array.isArray(projectFiles[project.id]))
    .map((project) => project.id);
}

async function countMissingFigmaProjectFiles() {
  const projects = state.figmaDiscovery.projects || [];
  const missingProjectIds = getMissingProjectFileCountIds(projects);
  if (!missingProjectIds.length) {
    await reconcileExistingBackups();
    return;
  }
  if (state.figmaDiscovery.isCountingFiles) return;

  setFigmaDiscovery({ isCountingFiles: true, errorMessage: "" });
  const { entries, errors } = await loadProjectFileEntries(missingProjectIds);
  setFigmaDiscovery({
    projectFiles: {
      ...state.figmaDiscovery.projectFiles,
      ...Object.fromEntries(entries)
    },
    isCountingFiles: false,
    errorMessage: formatProjectLoadErrors(errors, missingProjectIds.length)
  });
  await reconcileExistingBackups();
}

async function loadFigmaProjects() {
  const teamId = parseFigmaTeamId(state.settings.figmaTeamId);
  if (!teamId) {
    setFigmaDiscovery({ errorMessage: "Enter and save a valid Figma team URL or team ID first." });
    return;
  }

  setFigmaDiscovery({ isLoading: true, errorMessage: "" });
  try {
    const payload = await apiGet(`/api/figma/projects?teamId=${encodeURIComponent(teamId)}`);
    const projects = payload.projects || [];
    setFigmaDiscovery({
      projects,
      projectFiles: {},
      loadedTeamId: teamId,
      selectedProjectId: projects[0]?.id || state.figmaDiscovery.selectedProjectId,
      isLoading: false,
      errorMessage: ""
    });
  } catch (error) {
    setFigmaDiscovery({
      isLoading: false,
      isCountingFiles: false,
      errorMessage: `Could not load Figma projects: ${error.message}`
    });
  }
}

async function loadProjectFileEntries(projectIds, concurrency = 4) {
  const entries = [];
  const errors = [];
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < projectIds.length) {
      const projectId = projectIds[nextIndex++];
      try {
        const payload = await apiGet(`/api/figma/projects/${encodeURIComponent(projectId)}/files`);
        entries.push([projectId, payload.files || []]);
      } catch (error) {
        errors.push({ projectId, message: error.message });
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(concurrency, projectIds.length) }, () => worker())
  );
  return { entries, errors };
}

function formatProjectLoadErrors(errors, totalCount) {
  if (!errors.length) return "";
  if (errors.length === totalCount) {
    return `Could not load project files: ${errors[0].message}`;
  }
  return `${errors.length} of ${totalCount} project file lists could not be loaded. Use Refresh projects to retry.`;
}

async function loadFigmaProjectFiles(projectId) {
  setFigmaDiscovery({ selectedProjectId: projectId, isLoading: true, errorMessage: "" });
  try {
    const payload = await apiGet(`/api/figma/projects/${encodeURIComponent(projectId)}/files`);
    setFigmaDiscovery({
      projectFiles: {
        ...state.figmaDiscovery.projectFiles,
        [projectId]: payload.files || []
      },
      isLoading: false,
      errorMessage: ""
    });
    await reconcileExistingBackups();
  } catch (error) {
    setFigmaDiscovery({ isLoading: false, errorMessage: error.message });
  }
}

async function reconcileExistingBackups() {
  const files = state.files.map(withDiscoveredProject);
  if (!files.some((file) => file.latestBackupPath && file.projectName && file.projectName !== "Unsorted")) return;

  try {
    const result = await apiPost("/api/backups/organize", {
      files,
      backupFolderPath: state.settings.backupFolderPath
    });

    const pathMap = new Map(result.moves.map((move) => [move.oldPath, move.newPath]));
    const currentPathByKey = new Map((result.currentPaths || []).map((entry) => [entry.fileKey, entry.path]));
    const hasPathChanges = state.files.some((file) => {
      const currentPath = currentPathByKey.get(file.fileKey);
      return currentPath && currentPath !== file.latestBackupPath;
    });
    if (!result.moves?.length && !hasPathChanges) return;

    patchState({
      files: state.files.map((file) => ({
        ...withDiscoveredProject(file),
        latestBackupPath:
          pathMap.get(file.latestBackupPath) ||
          currentPathByKey.get(file.fileKey) ||
          file.latestBackupPath
      })),
      backupAttempts: state.backupAttempts.map((attempt) => ({
        ...attempt,
        finalBackupPath: pathMap.get(attempt.finalBackupPath) || attempt.finalBackupPath
      })),
      logs: addLog(
        result.moves.length
          ? `${result.moves.length} ${result.moves.length === 1 ? "backup" : "backups"} organized into project folders.`
          : "Backup locations up to date.",
        "success"
      )
    });
  } catch (error) {
    patchState({ logs: addLog("Couldn't organize backups.", "warn") });
  }
}

function addFigmaProjectFileToQueue(projectId, fileKey, silent = false) {
  const file = (state.figmaDiscovery.projectFiles?.[projectId] || []).find((item) => item.key === fileKey);
  if (!file) return;

  const existingRecord = state.files.find((record) => record.fileKey === file.key);
  if (existingRecord) {
    if (state.queueItems.some((item) => item.fileId === existingRecord.id)) {
      if (!silent) patchState({ logs: addLog(`"${file.name}" is already in queue.`, "warn") });
      return;
    }
    const now = new Date().toISOString();
    patchState({
      files: state.files.map((record) =>
        record.id === existingRecord.id
          ? { ...record, ...getProjectContext(projectId), latestStatus: "queued", updatedAt: now }
          : record
      ),
      queueItems: [
        ...state.queueItems,
        {
          id: cryptoId(),
          fileId: existingRecord.id,
          status: "queued",
          position: state.queueItems.length + 1,
          createdAt: now,
          updatedAt: now
        }
      ],
      logs: addLog(`"${file.name}" added to queue.`, "info", { silent })
    });
    return;
  }

  const record = createFigmaProjectFileRecord(file, projectId);
  const now = record.createdAt;
  const queueItem = {
    id: cryptoId(),
    fileId: record.id,
    status: "queued",
    position: state.queueItems.length + 1,
    createdAt: now,
    updatedAt: now
  };

  patchState({
    files: [...state.files, record],
    queueItems: [...state.queueItems, queueItem],
    logs: addLog(`"${record.displayName}" added to queue.`, "info", { silent })
  });
}

async function backupFigmaProjectFileNow(projectId, fileKey) {
  if (state.currentBackupFileId) {
    patchState({ logs: addLog("A backup is already in progress.", "warn") });
    return;
  }

  const discoveredFile = (state.figmaDiscovery.projectFiles?.[projectId] || []).find((item) => item.key === fileKey);
  if (!discoveredFile) return;

  const existingRecord = state.files.find((record) => record.fileKey === fileKey);
  const record = existingRecord
    ? { ...existingRecord, ...getProjectContext(projectId) }
    : createFigmaProjectFileRecord(discoveredFile, projectId);
  const now = new Date().toISOString();
  const files = existingRecord
    ? state.files.map((file) => file.id === record.id ? { ...file, latestStatus: "opening", updatedAt: now } : file)
    : [...state.files, { ...record, latestStatus: "opening", updatedAt: now }];

  queueRunActive = false;
  setState({
    ...state,
    files,
    currentBackupFileId: record.id,
    lastRequestedOpenUrl: record.fileUrl,
    logs: addLog(`Starting backup - ${record.displayName}.`)
  });
  updateFileStatus(record.id, "waiting_for_user", {
    backupMessage: "The backup browser is preparing this file."
  });

  try {
    const result = await apiPost("/api/backups/single", {
      file: record,
      backupFolderPath: state.settings.backupFolderPath,
      timeoutMinutes: state.settings.perFileTimeoutMinutes
    });
    completeBackup(record.id, result);
  } catch (error) {
    updateFileStatus(record.id, error.code === "FIGMA_LOGIN_OR_FILE_TIMEOUT" ? "manual_action_required" : "failed", {
      backupMessage: error.message
    });
    patchState({ currentBackupFileId: null });
  }
}

function updateFigmaBackupButtonLabel() {
  const btn = document.querySelector("[data-action='queue-figma-selection']");
  if (!btn) return;
  const count = figmaSelectedFileKeys.size;
  btn.textContent = count > 0 ? `Add ${count} to Queue` : "Add All to Queue";
}

function addAllFigmaFilesToQueue(projectId) {
  const files = state.figmaDiscovery.projectFiles?.[projectId] || [];
  if (!files.length) return;
  queueFigmaFilesWithConfirmation(projectId, files.map((f) => f.key)).catch(() => {});
}

function showConfirmation(message) {
  return new Promise((resolve) => {
    pendingConfirmation = {
      message,
      onInclude: () => { pendingConfirmation = null; render(); resolve(true); },
      onSkip:    () => { pendingConfirmation = null; render(); resolve(false); }
    };
    render();
  });
}

async function queueFigmaFilesWithConfirmation(projectId, fileKeys) {
  const projectFiles = state.figmaDiscovery.projectFiles?.[projectId] || [];

  const alreadyBackedUp = fileKeys.filter((key) => {
    const record = state.files.find((r) => r.fileKey === key);
    return record?.latestBackupPath;
  });

  let keysToAdd = fileKeys;

  if (alreadyBackedUp.length > 0) {
    const names = alreadyBackedUp.map((key) => {
      const f = projectFiles.find((f) => f.key === key);
      return f?.name || key;
    });
    const list = names.map((n) => `• ${n}`).join("\n");
    const message = alreadyBackedUp.length === 1
      ? `"${names[0]}" has already been backed up.\n\nInclude it in the queue anyway?`
      : `${alreadyBackedUp.length} files have already been backed up:\n\n${list}\n\nInclude them in the queue anyway?`;

    const include = await showConfirmation(message);
    if (!include) {
      keysToAdd = fileKeys.filter((key) => !alreadyBackedUp.includes(key));
    }
  }

  const beforeCount = state.queueItems.length;
  keysToAdd.forEach((key) => addFigmaProjectFileToQueue(projectId, key, true));
  const added = state.queueItems.length - beforeCount;
  if (added > 0) {
    showToast(`${added} ${added === 1 ? "file" : "files"} added to queue.`, "info", null, true);
    render();
  }
}

function createFigmaProjectFileRecord(file, projectId) {
  const now = new Date().toISOString();
  return {
    id: cryptoId(),
    fileKey: file.key,
    fileUrl: `https://www.figma.com/design/${file.key}/${encodeURIComponent(file.name || "Figma-file")}`,
    rawUrl: `figma-api:${file.key}`,
    fileType: "design",
    displayName: file.name || `design-${file.key}`,
    source: "figma_project_import",
    ...getProjectContext(projectId),
    latestStatus: "queued",
    figmaMetadata: file,
    createdAt: now,
    updatedAt: now
  };
}

function getProjectContext(projectId) {
  const project = state.figmaDiscovery.projects.find((item) => String(item.id) === String(projectId));
  return {
    projectId: project?.id || projectId || "",
    projectName: project?.name || "Unsorted"
  };
}

function withDiscoveredProject(file) {
  if (file.projectName && file.projectName !== "Unsorted") return file;

  const match = Object.entries(state.figmaDiscovery.projectFiles || {}).find(([, files]) =>
    files.some((item) => item.key === file.fileKey)
  );
  return match ? { ...file, ...getProjectContext(match[0]) } : { ...file, projectName: "Unsorted" };
}

function render() {
  document.documentElement.dataset.theme = state.settings.theme;
  if (!accessUnlocked) {
    clearAutoLockTimer();
    app.innerHTML = renderAccessGate();
    bindAccessGate();
    window.setTimeout(() => app.querySelector("#access-password")?.focus(), 0);
    return;
  }

  if (!state.onboarded) {
    app.innerHTML = renderSetupFlow();
    if (!setupAnimationDone) {
      setupAnimationDone = true;
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          app.querySelector(".setup-flow-track")?.classList.add("slide");
        });
      });
    }
    bindSetupEvents();
    return;
  }

  const savedScrollTop = app.querySelector(".workspace--dashboard")?.scrollTop ?? 0;
  clearCarousels();
  app.innerHTML = `
    <a class="skip-link" href="#main-content">Skip to main content</a>
    <div class="shell">
      ${renderSidebar()}
      <main class="workspace workspace--${activeView}" id="main-content" tabindex="-1">
        ${activeView === "dashboard" ? renderDashboard() : ""}
        ${activeView === "queue" ? renderQueue() : ""}
        ${activeView === "history" ? renderHistory() : ""}
        ${activeView === "settings" ? renderSettings() : ""}
        ${activeView === "logs" ? renderLogs() : ""}
      </main>
      ${renderFigmaPreview()}
      ${renderToast()}
      ${renderConfirmationModal()}
    </div>
  `;
  if (savedScrollTop) {
    const workspace = app.querySelector(".workspace--dashboard");
    if (workspace) workspace.scrollTop = savedScrollTop;
  }
  bindEvents();
  initCarousels();
  observeCarouselSizing();
  scheduleDiscoveryFrameUpdate();
  scheduleAutoLock();
  requestAnimationFrame(measureProjectNameOverflow);
}

function clearCarousels() {
  carouselTimers.forEach((timer) => clearInterval(timer));
  carouselTimers.clear();
}

function computeCardsPerPage(panelWidth) {
  const minCardWidth = 180;
  const gap = 12;
  if (!panelWidth) return recentCardsPerPage;
  return Math.max(1, Math.floor((panelWidth + gap) / (minCardWidth + gap)));
}

function observeCarouselSizing() {
  carouselResizeObserver?.disconnect();
  const panel = app.querySelector(".discovery-carousel-panel");
  if (!panel || typeof ResizeObserver === "undefined") return;
  carouselResizeObserver = new ResizeObserver((entries) => {
    const width = entries[0]?.contentRect?.width;
    const nextPerPage = computeCardsPerPage(width);
    if (nextPerPage !== recentCardsPerPage) {
      recentCardsPerPage = nextPerPage;
      render();
    }
  });
  carouselResizeObserver.observe(panel);
}

function initCarousels() {
  app.querySelectorAll(".carousel").forEach((carousel) => {
    const panel = carousel.closest(".discovery-carousel-panel") || carousel;
    const track = carousel.querySelector(".carousel-track");
    const slides = carousel.querySelectorAll(".carousel-slide");
    const dots = panel.querySelectorAll(".carousel-dot");
    if (!track || slides.length <= 1) return;

    let current = 0;

    function goTo(index) {
      current = ((index % slides.length) + slides.length) % slides.length;
      track.style.transform = `translateX(-${current * 100}%)`;
      dots.forEach((dot, i) => dot.classList.toggle("active", i === current));
    }

    panel.addEventListener("click", (e) => {
      if (e.target.closest(".carousel-dot")) {
        goTo(parseInt(e.target.closest(".carousel-dot").dataset.slide, 10));
      } else if (e.target.closest(".carousel-prev")) {
        goTo(current - 1);
      } else if (e.target.closest(".carousel-next")) {
        goTo(current + 1);
      }
    });
  });
}

function measureProjectNameOverflow() {
  app.querySelectorAll(".project-copy").forEach((el) => {
    const strong = el.querySelector("strong");
    if (!strong) return;
    const overflow = strong.scrollWidth - strong.clientWidth;
    if (overflow > 0) {
      el.style.setProperty("--name-overflow", `-${overflow}px`);
      strong.classList.add("is-overflow");
    } else {
      strong.classList.remove("is-overflow");
      el.style.removeProperty("--name-overflow");
    }
  });
}

function renderAccessGate() {
  return `
    <main class="access-gate">
      <form id="access-form" class="access-card" aria-label="FigFeast access">
        <img class="access-logo" src="/figfeast-logo.webp" alt="FigFeast logo" />
        <div>
          <p class="eyebrow">Private workspace</p>
          <h1>Welcome to FigFeast</h1>
          <p>Enter your access password to continue to your local Figma archive.</p>
        </div>
        <label>
          <span>Password</span>
          <input id="access-password" name="password" type="password" autocomplete="current-password" placeholder="Enter password" aria-describedby="access-error" />
        </label>
        <button type="submit" class="primary">Continue</button>
        <p id="access-error" class="access-error" aria-live="polite">${accessError ? escapeHtml(accessError) : ""}</p>
      </form>
    </main>
  `;
}

function renderSetupCard() {
  const figmaAuth = state.figmaAuth || {};
  const isConnected = figmaAuth.status === "connected";
  const folderSet = !!state.settings.backupFolderPath;
  const canEnter = folderSet && isConnected;

  const urlIsStale = figmaAuth.authUrl?.includes("localhost");
  if (!["connected", "auth_url_ready", "pending_token_exchange", "exchange_failed", "error"].includes(figmaAuth.status) || urlIsStale) {
    window.setTimeout(startFigmaLogin, 0);
  }

  const checkmark = `<svg class="field-check" viewBox="0 0 16 16" width="16" height="16" fill="none" aria-label="Folder selected"><circle cx="8" cy="8" r="7" fill="#3a8a5c"/><path d="M4.5 8l2.5 2.5 4-4" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

  return `
    <div class="access-card setup-card">
      <div>
        <p class="eyebrow">Step 2 of 2</p>
        <h1>Set up your workspace</h1>
      </div>
      <form id="setup-form" style="width:100%;display:grid;gap:16px;">
        <div class="field-with-action">
          <label>
            <span class="field-label-row">
              Backup destination folder
              ${folderSet ? checkmark : ""}
            </span>
            <input name="backupFolderPath" value="${escapeHtml(state.settings.backupFolderPath)}" placeholder="Example: /Users/agung/FigFeast Backups" />
          </label>
          <button type="button" class="secondary" data-action="choose-folder-setting" data-choose-folder-setting="backupFolderPath" data-choose-folder-label="Backup folder">Choose Folder</button>
        </div>
        <div class="onboarding-figma">
          <div class="onboarding-figma-status">
            <span>Figma access</span>
            ${isConnected
              ? `<p class="onboarding-figma-connected">Connected as ${escapeHtml(figmaAuth.user?.handle || "Figma user")}</p>`
              : figmaAuth.status === "pending_token_exchange"
              ? `<p class="message">Authorizing with Figma…</p>`
              : figmaAuth.errorMessage
              ? `<p class="errors">${escapeHtml(figmaAuth.errorMessage)}</p>`
              : figmaAuth.authUrl
              ? `<p class="onboarding-figma-hint">Authorization link ready.</p>`
              : `<p class="onboarding-figma-hint">Preparing authorization link…</p>`
            }
          </div>
          <div class="actions">
            ${figmaAuth.authUrl && !isConnected ? `<button type="button" class="primary" data-action="open-figma-oauth" data-auth-url="${escapeHtml(figmaAuth.authUrl)}">Open Figma OAuth</button>` : ""}
            ${isConnected ? `<button type="button" class="secondary" data-action="start-figma-login">Reconnect Figma</button>` : ""}
            ${["exchange_failed", "error"].includes(figmaAuth.status) ? `<button type="button" class="secondary" data-action="start-figma-login">Try Again</button>` : ""}
          </div>
        </div>
        <button class="primary" type="submit" ${canEnter ? "" : "disabled"} title="${canEnter ? "" : "Choose a backup folder and connect Figma to continue"}">
          Enter FigFeast
        </button>
      </form>
    </div>
  `;
}

function renderSetupFlow() {
  const slideNow = setupAnimationDone;
  return `
    <div class="setup-flow">
      <div class="setup-flow-cards">
        <div class="setup-flow-track${slideNow ? " slide" : ""}">
          <div class="setup-flow-step">
            <form id="access-form" class="access-card" aria-label="FigFeast access">
              <img class="access-logo" src="/figfeast-logo.webp" alt="FigFeast logo" />
              <div>
                <p class="eyebrow">Private workspace</p>
                <h1>Welcome to FigFeast</h1>
                <p>Enter your access password to continue to your local Figma archive.</p>
              </div>
              <label>
                <span>Password</span>
                <input id="access-password" name="password" type="password" autocomplete="current-password" placeholder="Enter password" />
              </label>
              <button type="submit" class="primary">Continue</button>
            </form>
          </div>
          <div class="setup-flow-step">
            ${renderSetupCard()}
          </div>
        </div>
      </div>
    </div>
    ${renderToast()}
  `;
}

function bindAccessGate() {
  app.querySelector("#access-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const password = String(new FormData(event.currentTarget).get("password") || "");
    if (password === APP_PASSWORD) {
      accessUnlocked = true;
      accessError = "";
      sessionStorage.setItem(ACCESS_SESSION_KEY, "true");
      recordUserActivity();
      render();
      return;
    }

    accessError = "Incorrect password. Please try again.";
    render();
  });
}

function bindSetupEvents() {
  app.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.action === "start-figma-login") startFigmaLogin();
      if (button.dataset.action === "open-figma-oauth") openExternalLink(button.dataset.authUrl);
      if (button.dataset.action === "dismiss-toast") dismissToast();
      if (button.dataset.action === "view-queue") { activeView = "queue"; dismissToast(); render(); }
      if (button.dataset.action === "view-toast-folder") { apiPost("/api/folders/open", { folderPath: button.dataset.folder }).catch(() => {}); dismissToast(); }
      if (button.dataset.action === "modal-include") pendingConfirmation?.onInclude();
      if (button.dataset.action === "modal-skip") pendingConfirmation?.onSkip();
      if (button.dataset.chooseFolderSetting) {
        chooseFolderSetting(button.dataset.chooseFolderSetting, button.dataset.chooseFolderLabel || "Folder");
      }
    });
  });

  app.querySelector("#setup-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const canEnter = state.settings.backupFolderPath && state.figmaAuth?.status === "connected";
    if (!canEnter) return;
    setState({ ...state, onboarded: true, logs: addLog("Setup complete.") });
    activeView = "dashboard";
    render();
  });
}

function recordUserActivity() {
  if (!accessUnlocked) return;
  scheduleAutoLock();
}

function scheduleAutoLock() {
  clearAutoLockTimer();
  const minutes = Number(state.settings.autoLockMinutes);
  if (!accessUnlocked || !minutes || state.settings.autoLockEnabled === false) return;
  autoLockTimer = window.setTimeout(() => lockWorkspace("auto"), minutes * 60 * 1000);
}

function clearAutoLockTimer() {
  if (!autoLockTimer) return;
  window.clearTimeout(autoLockTimer);
  autoLockTimer = null;
}

function lockWorkspace(reason = "manual") {
  clearAutoLockTimer();
  accessUnlocked = false;
  setupAnimationDone = false;
  accessError = reason === "auto" ? "FigFeast locked after inactivity." : "";
  sessionStorage.removeItem(ACCESS_SESSION_KEY);
  render();
}

function scheduleDiscoveryFrameUpdate() {
  if (discoveryFramePending) return;
  discoveryFramePending = true;
  window.requestAnimationFrame(() => {
    discoveryFramePending = false;
    updateDiscoveryFrame();
  });
}

function updateDiscoveryFrame() {
  // Height is handled by CSS sticky (position: sticky; top: 32px; height: calc(100vh - 64px))
}

function renderSidebar() {
  return `
    <aside class="sidebar">
      <div class="brand">
        <img class="mark" src="/figfeast-logo.webp" alt="FigFeast logo" />
        <div>
          <strong>FigFeast</strong>
          <span>Local backup assistant</span>
        </div>
      </div>
      <nav>
        ${navButton("dashboard", "Dashboard")}
        ${navButton("queue", "Queue")}
        ${navButton("history", "History")}
        ${navButton("settings", "Settings")}
        ${navButton("logs", "Logs")}
      </nav>
      <div class="sidebar-bottom">
        <div class="privacy-note">
          <strong>Local-only</strong>
          All data stays on this machine. No cloud upload.
        </div>
        <div class="sidebar-bottom__actions">
          <button type="button" class="sidebar-lock" data-action="lock-workspace" aria-label="Lock workspace">
            <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <rect x="5" y="11" width="14" height="10" rx="2"></rect>
              <path d="M8 11V7a4 4 0 0 1 8 0v4"></path>
            </svg>
            Lock App
          </button>
          <button type="button" class="theme-toggle" data-action="toggle-theme" aria-label="Switch to ${state.settings.theme === "dark" ? "light" : "dark"} theme" aria-pressed="${state.settings.theme === "dark"}">
            <span aria-hidden="true">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>
              Light
            </span>
            <span aria-hidden="true">
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>
              Dark
            </span>
          </button>
        </div>
      </div>
    </aside>
  `;
}

const NAV_ICONS = {
  dashboard: `<rect width="7" height="9" x="3" y="3" rx="1"/><rect width="7" height="5" x="14" y="3" rx="1"/><rect width="7" height="9" x="14" y="12" rx="1"/><rect width="7" height="5" x="3" y="16" rx="1"/>`,
  queue:     `<rect width="20" height="5" x="2" y="3" rx="1"/><path d="M4 8v11a2 2 0 0 0 2 2h2"/><path d="M20 8v11a2 2 0 0 1-2 2h-2"/><path d="m9 15 3-3 3 3"/><path d="M12 12v9"/>`,
  history:   `<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>`,
  settings:  `<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"/><circle cx="12" cy="12" r="3"/>`,
  logs:      `<path d="M15 12h-5"/><path d="M15 8h-5"/><path d="M19 17V5a2 2 0 0 0-2-2H4"/><path d="M8 21h12a2 2 0 0 0 2-2v-1a1 1 0 0 0-1-1H11a1 1 0 0 0-1 1v1a2 2 0 1 1-4 0V5a2 2 0 1 0-4 0v2a1 1 0 0 0 1 1h3"/>`
};

function navIcon(view) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${NAV_ICONS[view] || ""}</svg>`;
}

function getDashboardStatusDot() {
  const hasErrors = state.files.some((file) =>
    ["failed", "timeout", "permission_blocked", "manual_action_required"].includes(file.latestStatus)
  );
  if (hasErrors) {
    return `<span class="nav-status-dot nav-status-dot--error" aria-label="Needs attention"></span>`;
  }
  const allBacked = state.files.length > 0 &&
    state.files.every((file) => file.latestStatus === "success");
  if (allBacked) {
    return `<span class="nav-status-dot nav-status-dot--ok" aria-label="All backed up"></span>`;
  }
  return "";
}

function navButton(view, label) {
  const statusDot = view === "dashboard" ? getDashboardStatusDot() : "";
  const queueCount = view === "queue" ? state.queueItems.filter((i) => i.status === "queued").length : 0;
  const badge = queueCount > 0 ? `<span class="nav-badge">${queueCount}</span>` : "";
  return `<button type="button" class="nav ${activeView === view ? "active" : ""}" data-view="${view}" ${activeView === view ? `aria-current="page"` : ""}>${navIcon(view)}${label}${statusDot}${badge}</button>`;
}

function getActiveStatusLabel(status) {
  const map = {
    opening: "Opening Figma",
    waiting_for_user: "Automating backup",
    waiting_for_download: "Downloading",
    downloading: "Downloading",
    organizing: "Downloading"
  };
  return map[status] || status.replaceAll("_", " ");
}

function renderTriageCard() {
  const activeFile = state.currentBackupFileId
    ? state.files.find((f) => f.id === state.currentBackupFileId)
    : null;
  const hasErrors = state.files.some((f) =>
    ["failed", "timeout", "permission_blocked", "manual_action_required"].includes(f.latestStatus)
  );
  const lastBackup = state.files.map((f) => f.lastBackupAt).filter(Boolean).sort().at(-1);
  const lastSavedLabel = lastBackup ? `Last saved ${timeAgo(lastBackup)}` : "No backups yet";
  const folderLabel = state.settings.backupFolderPath
    ? (state.settings.backupFolderPath.split(/[\\/]/).at(-1) || state.settings.backupFolderPath)
    : "No folder set";
  const pending = state.files.filter((f) =>
    ["queued", "opening", "waiting_for_user", "waiting_for_download", "downloading", "organizing"].includes(f.latestStatus)
  ).length;
  const queueCount = state.queueItems.filter((item) => item.status === "queued").length;
  const canStart = queueCount > 0 && !state.currentBackupFileId;

  if (activeFile) {
    const statusLabel = getActiveStatusLabel(activeFile.latestStatus);
    const remaining = state.queueItems.filter((item) => item.status === "queued").length;
    return `
      <div class="triage-card triage-card--active">
        <div class="triage-card__body">
          <p class="triage-card__label">Backing up now</p>
          <p class="triage-card__headline">${escapeHtml(activeFile.displayName)}</p>
          <p class="triage-card__sub">${escapeHtml(statusLabel)}${remaining > 0 ? ` · ${remaining} more in queue` : ""}</p>
        </div>
        <div class="triage-card__cta">
          <span class="triage-card__live-badge">● Live</span>
        </div>
      </div>`;
  }

  if (hasErrors) {
    const errorFile = state.files.find((f) =>
      ["failed", "timeout", "permission_blocked", "manual_action_required"].includes(f.latestStatus)
    );
    return `
      <div class="triage-card triage-card--error">
        <div class="triage-card__body">
          <p class="triage-card__label">Needs attention</p>
          <p class="triage-card__headline">${escapeHtml(errorFile?.backupMessage || "Check failed files for details.")}</p>
          <p class="triage-card__sub">${lastSavedLabel} · ${escapeHtml(folderLabel)}</p>
        </div>
        <div class="triage-card__cta">
          <button type="button" class="triage-card__btn triage-card__btn--error" data-view="queue">Review</button>
        </div>
      </div>`;
  }

  const allClear = state.files.length > 0 &&
    state.files.every((f) => f.latestStatus === "success");

  if (allClear) {
    return `
      <div class="triage-card triage-card--ok">
        <div class="triage-card__body">
          <p class="triage-card__label">All clear</p>
          <p class="triage-card__headline">All files backed up</p>
          <p class="triage-card__sub">${lastSavedLabel} · Nothing queued</p>
        </div>
        <div class="triage-card__cta">
          ${state.settings.backupFolderPath ? `<button type="button" class="triage-card__btn triage-card__btn--quiet" data-action="open-backup-folder">Open Folder</button>` : ""}
        </div>
      </div>`;
  }

  return `
    <div class="triage-card triage-card--needs">
      <div class="triage-card__body">
        <p class="triage-card__label">Backup status</p>
        <p class="triage-card__headline">${pending > 0 ? `${pending} ${pending === 1 ? "file needs" : "files need"} a backup` : "No files queued yet"}</p>
        <p class="triage-card__sub">${lastSavedLabel} · ${escapeHtml(folderLabel)}</p>
      </div>
      <div class="triage-card__cta">
        <button type="button" class="triage-card__btn triage-card__btn--primary" data-action="start-next" ${canStart ? "" : "disabled"}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><polygon points="2,1 10,6 2,11"/></svg>
          Start Backup
        </button>
        ${queueCount > 0 ? `<p class="triage-card__queue-note">${queueCount} ${queueCount === 1 ? "file" : "files"} in queue</p>` : ""}
      </div>
    </div>`;
}

function renderDashboard() {
  const successful = state.files.filter((f) => f.latestStatus === "success").length;
  const failed = state.files.filter((f) =>
    ["failed", "timeout", "permission_blocked", "manual_action_required"].includes(f.latestStatus)
  ).length;
  const pending = state.files.filter((f) =>
    ["queued", "opening", "waiting_for_user", "waiting_for_download", "downloading", "organizing"].includes(f.latestStatus)
  ).length;
  const lastBackup = state.files.map((f) => f.lastBackupAt).filter(Boolean).sort().at(-1);

  return `
    <section class="page-head">
      <div>
        <p class="eyebrow">Dashboard</p>
        <h1>Your local Figma archive</h1>
      </div>
    </section>
    ${renderTriageCard()}
    <section class="metrics-strip">
      <div class="metrics-strip__item">
        <span class="metrics-strip__label">Tracked</span>
        <strong class="metrics-strip__value">${state.files.length}</strong>
        <span class="metrics-strip__sub">files</span>
      </div>
      <div class="metrics-strip__item">
        <span class="metrics-strip__label">Backed up</span>
        <strong class="metrics-strip__value metrics-strip__value--green">${successful}</strong>
        <span class="metrics-strip__sub">successful</span>
      </div>
      <div class="metrics-strip__item">
        <span class="metrics-strip__label">Needs backup</span>
        <strong class="metrics-strip__value">${pending}</strong>
        <span class="metrics-strip__sub">in queue</span>
      </div>
      <div class="metrics-strip__item">
        <span class="metrics-strip__label">Failed</span>
        <strong class="metrics-strip__value ${failed > 0 ? "metrics-strip__value--red" : ""}">${failed}</strong>
        <span class="metrics-strip__sub">${failed > 0 ? "needs review" : "none"}</span>
      </div>
      <div class="metrics-strip__item">
        <span class="metrics-strip__label">Last saved</span>
        <strong class="metrics-strip__value metrics-strip__value--date">${lastBackup ? formatDate(lastBackup).split(",")[0] : "—"}</strong>
        <span class="metrics-strip__sub">${lastBackup ? timeAgo(lastBackup) : "No backups yet"}</span>
      </div>
    </section>
    <section class="dashboard-discovery">
      ${renderFigmaDiscovery()}
    </section>
  `;
}

function renderQueue() {
  const hasQueueItems = state.queueItems.length > 0;
  const hasActiveBackup = Boolean(state.currentBackupFileId);
  const canStartBackup = state.queueItems.some((item) => item.status === "queued") && !hasActiveBackup;
  const queuedCount = state.queueItems.filter((item) => item.status === "queued").length;
  const stopTitle = hasActiveBackup ? "" : "Start a backup before stopping.";
  const clearTitle = hasActiveBackup ? "Pause or finish the active backup before clearing." : !hasQueueItems ? "There are no queued files to clear." : "";
  const startTitle = canStartBackup ? "" : hasActiveBackup ? "A backup is already running." : "Add a queued file before starting.";

  const activeFile = hasActiveBackup
    ? state.files.find((f) => f.id === state.currentBackupFileId)
    : null;

  const rows = state.queueItems
    .map((item) => {
      const file = state.files.find((record) => record.id === item.fileId);
      if (!file) return "";
      const isActive = file.id === state.currentBackupFileId;
      return `
        <tr>
          <td>
            <button type="button" class="link queue-file-name" data-select-file="${file.id}">${escapeHtml(file.displayName)}</button>
            ${file.projectName && file.projectName !== "Unsorted" ? `<span class="queue-file-proj">${escapeHtml(file.projectName)}</span>` : ""}
          </td>
          <td>${statusPill(file.latestStatus)}</td>
          <td>
            <div class="row-actions">
              ${file.latestStatus === "success"
                ? `
                  <button type="button" class="secondary action-view-folder" data-open-folder="${escapeHtml((file.latestBackupPath || "").substring(0, (file.latestBackupPath || "").lastIndexOf("/")))}"><svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>View Folder</button>
                  <button type="button" class="secondary action-open" aria-label="Open ${escapeHtml(file.displayName)} in Figma" data-open-figma-preview="${escapeHtml(file.fileUrl)}" data-preview-title="${escapeHtml(file.displayName)}"><svg aria-hidden="true" width="10" height="13" viewBox="0 0 384 512" fill="currentColor" style="flex-shrink:0"><path d="M14 95.7924C14 42.8877 56.8878 0 109.793 0H274.161C327.066 0 369.954 42.8877 369.954 95.7924C369.954 129.292 352.758 158.776 326.711 175.897C352.758 193.019 369.954 222.502 369.954 256.002C369.954 308.907 327.066 351.795 274.161 351.795H272.081C247.279 351.795 224.678 342.369 207.666 326.904V415.167C207.666 468.777 163.657 512 110.309 512C57.5361 512 14 469.243 14 416.207C14 382.709 31.1945 353.227 57.2392 336.105C31.1945 318.983 14 289.5 14 256.002C14 222.502 31.196 193.019 57.2425 175.897C31.196 158.776 14 129.292 14 95.7924ZM176.288 191.587H109.793C74.2172 191.587 45.3778 220.427 45.3778 256.002C45.3778 291.44 73.9948 320.194 109.381 320.416C109.518 320.415 109.655 320.415 109.793 320.415H176.288V191.587ZM207.666 256.002C207.666 291.577 236.505 320.417 272.081 320.417H274.161C309.737 320.417 338.576 291.577 338.576 256.002C338.576 220.427 309.737 191.587 274.161 191.587H272.081C236.505 191.587 207.666 220.427 207.666 256.002ZM109.793 351.795C109.655 351.795 109.518 351.794 109.381 351.794C73.9948 352.015 45.3778 380.769 45.3778 416.207C45.3778 451.652 74.6025 480.622 110.309 480.622C146.591 480.622 176.288 451.186 176.288 415.167V351.795H109.793ZM109.793 31.3778C74.2172 31.3778 45.3778 60.2173 45.3778 95.7924C45.3778 131.368 74.2172 160.207 109.793 160.207H176.288V31.3778H109.793ZM207.666 160.207H274.161C309.737 160.207 338.576 131.368 338.576 95.7924C338.576 60.2173 309.737 31.3778 274.161 31.3778H207.666V160.207Z"/></svg>Open in Figma</button>
                `
                : `
                  <button type="button" class="secondary" aria-label="Open ${escapeHtml(file.displayName)} in Figma" data-open="${file.id}">Open</button>
                  ${isActive ? "" : `
                    <button type="button" class="secondary" aria-label="Retry" data-status="${file.id}:queued">Retry</button>
                    <button type="button" class="secondary" aria-label="Skip" data-status="${file.id}:skipped">Skip</button>
                    <button type="button" class="icon-button danger-icon" aria-label="Remove ${escapeHtml(file.displayName)} from queue" data-remove-queue-file="${file.id}">
                      <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                        <path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>
                      </svg>
                    </button>
                  `}
                `}
            </div>
          </td>
        </tr>
      `;
    })
    .join("");

  return `
    <section class="page-head">
      <div>
        <p class="eyebrow">Backup Queue</p>
        <h1>${queuedCount > 0 ? `${queuedCount} ${queuedCount === 1 ? "file" : "files"} queued` : "No files queued"}</h1>
      </div>
      <div class="actions">
        <button type="button" class="secondary danger" data-action="stop" ${hasActiveBackup ? "" : `disabled title="${stopTitle}"`}>Stop</button>
        <button type="button" class="secondary" data-action="clear-queue" ${hasQueueItems && !hasActiveBackup ? "" : `disabled title="${clearTitle}"`}>Clear Queue</button>
        <button type="button" class="primary" data-action="start-next" ${canStartBackup ? "" : `disabled title="${startTitle}"`}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><polygon points="2,1 10,6 2,11"/></svg>
          Start Backup
        </button>
      </div>
    </section>
    <section class="intake panel">
      <form id="url-form">
        <label for="figma-urls" class="sr-only">Figma file URLs</label>
        <textarea id="figma-urls" name="urls" rows="5" placeholder="Paste one or many Figma URLs, one per line"></textarea>
        <div class="actions">
          <label class="file-import">
            Import CSV/TXT
            <input id="file-import" type="file" accept=".csv,.txt" aria-label="Import CSV or TXT file" />
          </label>
          <button class="primary" type="submit">Add Figma Files</button>
        </div>
      </form>
      ${intakeMessage ? `<p class="message">${escapeHtml(intakeMessage)}</p>` : ""}
      ${invalidImports.length ? `<div class="errors">${invalidImports.map((item) => `<p>${escapeHtml(item.errorMessage)} <code>${escapeHtml(item.rawUrl || "")}</code></p>`).join("")}</div>` : ""}
    </section>
    ${activeFile ? `
      <div class="active-backup-card" aria-live="polite">
        <div class="active-backup-card__pulse"></div>
        <div>
          <p class="active-backup-card__label">Backing up now</p>
          <p class="active-backup-card__name">${escapeHtml(activeFile.displayName)}</p>
          <p class="active-backup-card__status">${escapeHtml(getActiveStatusLabel(activeFile.latestStatus))} · sign in to Figma if prompted</p>
        </div>
        <button type="button" class="active-backup-card__pause" data-action="pause">Pause</button>
      </div>
    ` : queueCountdownEndsAt ? `
      <div class="active-backup-card" aria-live="polite" aria-label="Queue countdown">
        <div class="active-backup-card__pulse active-backup-card__pulse--waiting"></div>
        <div>
          <p class="active-backup-card__label">Queue paused</p>
          <p class="active-backup-card__status">Next backup in ${Math.max(0, Math.ceil((queueCountdownEndsAt - Date.now()) / 1000))}s…</p>
        </div>
        <button type="button" class="active-backup-card__pause" data-action="stop-queue">Stop Queue</button>
      </div>
    ` : ""}
    ${rows ? `
      <section class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>File</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </section>
    ` : `
      <section class="empty-state panel">
        <h2>No files in the backup queue</h2>
        <p>Add files from the Dashboard or paste Figma URLs above.</p>
      </section>
    `}
  `;
}


function renderHistory() {
  const attempts = groupAttempts(state.backupAttempts);
  const rows = state.files
    .map((file) => `
      <tr>
        <td>${escapeHtml(file.displayName)}</td>
        <td>${statusPill(file.latestStatus)}</td>
        <td>${formatDate(file.lastBackupAt)}</td>
        <td>${(attempts.get(file.id) || []).length}</td>
      </tr>
    `)
    .join("");

  return `
    <section class="page-head">
      <div>
        <p class="eyebrow">History</p>
        <h1>Backup records and manifests</h1>
      </div>
      <div class="actions">
        <button type="button" class="secondary" data-export="csv" ${state.files.length ? "" : "disabled"}>Export CSV</button>
        <button type="button" class="secondary" data-export="json" ${state.files.length ? "" : "disabled"}>Export JSON</button>
      </div>
    </section>
    <section class="history-layout">
      <div class="table-wrap">
        <table>
          <thead><tr><th>File</th><th>Status</th><th>Last backup</th><th>Attempts</th></tr></thead>
          <tbody>${rows || `<tr><td colspan="4" class="empty">No files tracked yet.</td></tr>`}</tbody>
        </table>
      </div>
    </section>
  `;
}

function cleanBackupPathLabel(path, file) {
  if (!path) return "";

  const parts = String(path).split(/[\\/]/).filter(Boolean);
  return parts.slice(-2).join(" / ");
}

function renderSettings() {
  return `
    <section class="page-head">
      <div>
        <p class="eyebrow">Settings</p>
        <h1>Local-first configuration</h1>
      </div>
    </section>
    <form id="settings-form" class="settings">
      <section class="settings-section settings-section-folders">
        <div>
          <h2>Backup folders</h2>
          <p>Choose where FigFeast should find downloads and organize completed local copies.</p>
        </div>
        ${fieldWithAction("backupFolderPath", "Backup destination folder", "Example: /Users/agung/FigFeast Backups", "Choose Folder", "backupFolderPath")}
      </section>
      <section class="settings-section settings-section-queue">
        <h2>Queue behavior</h2>
        ${selectField("queueDelayMode", "Delay between backups", QUEUE_DELAY_OPTIONS)}
        <p class="muted">A randomized pause between queue items reduces the chance of automated-use detection by Figma.</p>
      </section>
      <section class="settings-section settings-section-lock">
        <h2>Privacy lock</h2>
        ${selectField("autoLockMinutes", "Auto-lock timing", AUTO_LOCK_OPTIONS)}
        <p class="muted">Locking hides FigFeast from view. Active backups continue in the background.</p>
      </section>
      <section class="settings-section settings-section-figma">
        <div>
          <h2>Figma access</h2>
          <p>Use OAuth for project discovery and file metadata. The backup browser uses your own Figma session for local copies.</p>
        </div>
        ${field("figmaRedirectUri", "Figma OAuth redirect URL", getDefaultRedirectUri())}
        ${renderFigmaLoginPanel()}
      </section>
      <div class="notice">
        FigFeast helps you organize backups using your own Figma session. It does not bypass Figma permissions and does not upload your files.
      </div>
      <div class="settings-actions">
        <button class="primary" type="submit">Save Settings</button>
        <button class="secondary danger" type="button" data-action="reset">Reset App Data</button>
      </div>
    </form>
  `;
}

function renderLogs() {
  return `
    <section class="page-head">
      <div>
        <p class="eyebrow">Logs</p>
        <h1>Local activity</h1>
      </div>
    </section>
    <section class="logs">
      ${state.logs.map((log) => `<p><span>${formatDate(log.at)}</span><strong>${log.level}</strong>${escapeHtml(log.message)}</p>`).join("") || "<p>No logs yet.</p>"}
    </section>
  `;
}

function renderToast() {
  if (!toast) return "";
  const assertive = toast.level === "warn";
  const viewFolderBtn = toast.folderPath
    ? `<button type="button" data-action="view-toast-folder" data-folder="${escapeHtml(toast.folderPath)}" aria-label="Open backup folder">View Folder</button>`
    : "";
  const viewQueueBtn = toast.viewQueue
    ? `<button type="button" data-action="view-queue">View Queue</button>`
    : "";
  return `
    <div class="toast ${toast.level}" role="${assertive ? "alert" : "status"}" aria-live="${assertive ? "assertive" : "polite"}">
      <span>${escapeHtml(toast.message)}</span>
      ${viewQueueBtn}
      ${viewFolderBtn}
      <button type="button" data-action="dismiss-toast" aria-label="Dismiss notification">&times;</button>
    </div>
  `;
}

function renderConfirmationModal() {
  if (!pendingConfirmation) return "";
  const lines = pendingConfirmation.message.split("\n").map((l) => l ? `<p>${escapeHtml(l)}</p>` : "").join("");
  return `
    <div class="modal-overlay" role="dialog" aria-modal="true" aria-labelledby="modal-msg">
      <div class="modal">
        <div id="modal-msg" class="modal__body">${lines}</div>
        <div class="modal__actions">
          <button type="button" class="secondary" data-action="modal-skip">Don't Include</button>
          <button type="button" class="primary" data-action="modal-include">Include Anyway</button>
        </div>
      </div>
    </div>
  `;
}

function bindEvents() {
  const filterScroll = app.querySelector(".file-sort-left");
  if (filterScroll) {
    let isDragging = false, startX = 0, startScrollLeft = 0;
    filterScroll.addEventListener("mousedown", (e) => {
      isDragging = true;
      startX = e.pageX - filterScroll.offsetLeft;
      startScrollLeft = filterScroll.scrollLeft;
      filterScroll.classList.add("is-dragging");
    });
    filterScroll.addEventListener("mousemove", (e) => {
      if (!isDragging) return;
      e.preventDefault();
      filterScroll.scrollLeft = startScrollLeft - (e.pageX - filterScroll.offsetLeft - startX);
    });
    ["mouseup", "mouseleave"].forEach((ev) =>
      filterScroll.addEventListener(ev, () => { isDragging = false; filterScroll.classList.remove("is-dragging"); })
    );
  }

  app.querySelectorAll("[data-view]").forEach((button) => {
    button.addEventListener("click", () => {
      activeView = button.dataset.view;
      render();
    });
  });

  app.querySelector("#onboarding-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const settings = readSettingsForm(event.currentTarget);
    activeView = "dashboard";
    setState({ ...state, onboarded: true, settings, logs: addLog("Setup complete.") });
  });

  app.querySelector("#settings-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const settings = readSettingsForm(event.currentTarget);
    setState({ ...state, settings, logs: addLog("Settings saved.") });
  });

  app.querySelector("#url-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    addFilesFromText(new FormData(event.currentTarget).get("urls") || "");
  });

  app.querySelector("#file-import")?.addEventListener("change", async (event) => {
    const file = event.currentTarget.files?.[0];
    if (file) addFilesFromText(await file.text(), "csv_import");
  });

  app.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.action === "start-next") startNextBackup();
      if (button.dataset.action === "start-figma-login") startFigmaLogin();
      if (button.dataset.action === "open-figma-oauth") openExternalLink(button.dataset.authUrl);
      if (button.dataset.action === "disconnect-figma" && confirm("Disconnect FigFeast from the current Figma account?")) disconnectFigma();
      if (button.dataset.action === "refresh-figma-session") loadFigmaSession();
      if (button.dataset.action === "load-figma-projects") loadFigmaProjects();
      if (button.dataset.action === "connect-backup-browser") connectBackupBrowser();
      if (button.dataset.action === "close-figma-preview") closeFigmaPreview();
      if (button.dataset.action === "dismiss-toast") dismissToast();
      if (button.dataset.action === "view-queue") { activeView = "queue"; dismissToast(); render(); }
      if (button.dataset.action === "stop-queue") stopBackupQueue();
      if (button.dataset.action === "view-toast-folder") { apiPost("/api/folders/open", { folderPath: button.dataset.folder }).catch(() => {}); dismissToast(); }
      if (button.dataset.action === "modal-include") pendingConfirmation?.onInclude();
      if (button.dataset.action === "modal-skip") pendingConfirmation?.onSkip();
      if (button.dataset.action === "scroll-to-browser") {
        const workspace = app.querySelector(".workspace--dashboard");
        const browser = app.querySelector(".figma-browser");
        if (workspace && browser) {
          workspace.scrollBy({ top: browser.getBoundingClientRect().top - 32, behavior: "smooth" });
        }
      }
      if (button.dataset.action === "lock-workspace") lockWorkspace("manual");
      if (button.dataset.action === "toggle-theme") toggleTheme();
      if (button.dataset.action === "choose-backup-folder") chooseBackupFolder();
      if (button.dataset.action === "open-backup-folder") openBackupFolder();
      if (button.dataset.chooseFolderSetting) chooseFolderSetting(button.dataset.chooseFolderSetting, button.dataset.chooseFolderLabel || "Folder");
      if (button.dataset.action === "filter-figma-files") {
        const newFilter = button.dataset.filterValue || "all";
        figmaStatusFilter = figmaStatusFilter === newFilter ? "all" : newFilter;
        render();
      }
      if (button.dataset.action === "filter-recently-updated") {
        recentlyUpdatedTimeline = button.dataset.filterValue || "24h";
        render();
      }
      if (button.dataset.action === "toggle-figma-select-mode") {
        figmaSelectMode = !figmaSelectMode;
        figmaSelectedFileKeys = new Set();
        render();
      }
      if (button.dataset.action === "queue-figma-selection") {
        const projectId = button.dataset.projectId;
        if (figmaSelectMode && figmaSelectedFileKeys.size > 0) {
          const keys = [...figmaSelectedFileKeys];
          figmaSelectMode = false;
          figmaSelectedFileKeys = new Set();
          render();
          queueFigmaFilesWithConfirmation(projectId, keys).catch(() => {});
        } else {
          addAllFigmaFilesToQueue(projectId);
        }
      }
      if (button.dataset.action === "pause") {
        queueRunActive = false;
        patchState({ logs: addLog("Queue paused.") });
      }
      if (button.dataset.action === "stop" && confirm("Stop after the current backup and mark remaining queued files as skipped?")) stopBackupQueue();
      if (button.dataset.action === "clear-queue" && state.queueItems.length && confirm("Clear all files from the backup queue?")) {
        queueRunActive = false;
        if (queueCountdownTimer) { window.clearTimeout(queueCountdownTimer); queueCountdownTimer = null; }
        if (queueCountdownTicker) { window.clearInterval(queueCountdownTicker); queueCountdownTicker = null; }
        queueCountdownEndsAt = null;
        const queuedFileIds = new Set(state.queueItems.map((i) => i.fileId));
        patchState({
          queueItems: [],
          files: state.files
            .filter((f) => !queuedFileIds.has(f.id) || f.latestBackupPath)
            .map((f) =>
              queuedFileIds.has(f.id) && TRANSIENT_STATUSES.has(f.latestStatus)
                ? { ...f, latestStatus: f.latestBackupPath ? "success" : null }
                : f
            ),
          logs: addLog("Queue cleared.", "warn")
        });
      }
      if (button.dataset.action === "reset" && confirm("Reset all local FigFeast data?")) {
        resetState();
        state = loadState();
        activeView = "dashboard";
        setupAnimationDone = false;
        render();
      }
    });
  });

  app.querySelectorAll("[data-status]").forEach((button) => {
    button.addEventListener("click", () => {
      const [fileId, status] = button.dataset.status.split(":");
      updateFileStatus(fileId, status);
    });
  });

  app.querySelectorAll("[data-remove-queue-file]").forEach((button) => {
    button.addEventListener("click", () => {
      const file = state.files.find((record) => record.id === button.dataset.removeQueueFile);
      if (confirm(`Remove ${file?.displayName || "this file"} from the backup queue?`)) {
        removeQueueItem(button.dataset.removeQueueFile);
      }
    });
  });

  app.querySelectorAll("[data-open]").forEach((button) => {
    button.addEventListener("click", () => {
      const file = state.files.find((record) => record.id === button.dataset.open);
      if (file) openFigmaPreview(file.fileUrl, file.displayName);
    });
  });

  app.querySelectorAll("[data-open-figma-file]").forEach((button) => {
    button.addEventListener("click", () => openExternalLink(`https://www.figma.com/file/${button.dataset.openFigmaFile}`));
  });

  app.querySelectorAll("[data-select-file]").forEach((button) => {
    button.addEventListener("click", () => {
      selectedFileId = button.dataset.selectFile;
      activeView = "history";
      render();
    });
  });

  app.querySelectorAll("[data-export]").forEach((button) => {
    button.addEventListener("click", () => exportReport(button.dataset.export));
  });

  app.querySelectorAll("[data-load-project-files]").forEach((button) => {
    button.addEventListener("click", () => loadFigmaProjectFiles(button.dataset.loadProjectFiles));
  });



  app.querySelectorAll("[data-backup-figma-file]").forEach((button) => {
    button.addEventListener("click", () => backupFigmaProjectFileNow(button.dataset.projectId, button.dataset.backupFigmaFile));
  });

  app.querySelectorAll("[data-open-figma-preview]").forEach((button) => {
    button.addEventListener("click", () => openFigmaPreview(button.dataset.openFigmaPreview, button.dataset.previewTitle));
  });

  app.querySelectorAll("[data-open-folder]").forEach((button) => {
    button.addEventListener("click", async () => {
      const folderPath = button.dataset.openFolder;
      if (!folderPath) return;
      try {
        await apiPost("/api/folders/open", { folderPath });
      } catch {
        patchState({ logs: addLog("Couldn't open folder.", "warn") });
      }
    });
  });

  app.querySelectorAll("[data-figma-select-file]").forEach((checkbox) => {
    checkbox.addEventListener("change", () => {
      const key = checkbox.dataset.figmaSelectFile;
      if (checkbox.checked) figmaSelectedFileKeys.add(key);
      else figmaSelectedFileKeys.delete(key);

      checkbox.closest("tr")?.classList.toggle("row-selected", checkbox.checked);

      const allRowCheckboxes = [...app.querySelectorAll("[data-figma-select-file]")];
      const selectAllCb = app.querySelector("[data-figma-select-all]");
      if (selectAllCb) selectAllCb.checked = allRowCheckboxes.every((cb) => cb.checked);

      updateFigmaBackupButtonLabel();
    });
  });

  app.querySelector("[data-figma-select-all]")?.addEventListener("change", (event) => {
    const projectId = event.currentTarget.dataset.figmaSelectAll;
    const files = state.figmaDiscovery.projectFiles?.[projectId] || [];
    const rowCheckboxes = app.querySelectorAll("[data-figma-select-file]");
    if (event.currentTarget.checked) {
      files.forEach((f) => figmaSelectedFileKeys.add(f.key));
      rowCheckboxes.forEach((cb) => { cb.checked = true; cb.closest("tr")?.classList.add("row-selected"); });
    } else {
      figmaSelectedFileKeys = new Set();
      rowCheckboxes.forEach((cb) => { cb.checked = false; cb.closest("tr")?.classList.remove("row-selected"); });
    }
    updateFigmaBackupButtonLabel();
  });

  app.querySelectorAll("[data-thumbnail]").forEach((image) => {
    image.addEventListener("error", () => {
      image.closest(".file-thumb")?.classList.add("missing");
      image.remove();
    });
  });

  const workspace = app.querySelector(".workspace--dashboard");
  if (workspace) {
    const syncBrowserHint = (instant = false) => {
      const browser = app.querySelector(".figma-browser");
      const fade = app.querySelector(".figma-browser-fade");
      const hint = app.querySelector(".figma-browser-hint");
      if (!browser || !fade || !hint) return;
      const hidden = browser.getBoundingClientRect().top <= 64;
      if (instant) {
        hint.style.transition = "none";
        fade.style.transition = "none";
      }
      fade.classList.toggle("is-hidden", hidden);
      hint.classList.toggle("is-hidden", hidden);
      if (instant) {
        requestAnimationFrame(() => {
          hint.style.transition = "";
          fade.style.transition = "";
        });
      }
    };
    workspace.addEventListener("scroll", () => syncBrowserHint(false), { passive: true });
    syncBrowserHint(true);
  }
}

async function validateBackupFolder(folderPath) {
  if (!folderPath) return;
  try {
    const result = await apiPost("/api/folders/validate", { folderPath });
    if (result.ok) {
      folderWarning = null;
    } else {
      folderWarning = { error: result.error, message: result.message };
      patchState({ logs: addLog(result.message, "warn") });
    }
  } catch (error) {
    folderWarning = { error: "FOLDER_NOT_FOUND", message: "Could not verify backup folder: " + error.message };
  }
  render();
}

async function chooseBackupFolder() {
  await chooseFolderSetting("backupFolderPath", "Backup folder");
}

async function openBackupFolder() {
  const folderPath = state.settings.backupFolderPath;
  if (!folderPath) return;
  try {
    await apiPost("/api/folders/open", { folderPath: `${folderPath}/Figma Backup Files` });
  } catch {
    try {
      await apiPost("/api/folders/open", { folderPath });
    } catch {
      patchState({ logs: addLog("Couldn't open folder.", "warn") });
    }
  }
}

async function chooseFolderSetting(settingName, label) {
  patchState({ logs: addLog(`Choosing ${label.toLowerCase()}...`) });

  try {
    const result = window.figfeastBridge?.selectFolder
      ? await window.figfeastBridge.selectFolder()
      : await apiPost("/api/folders/select", {});
    if (result.cancelled || !result.folderPath) {
      patchState({ logs: addLog(result.message || "Folder selection cancelled.", "warn") });
      return;
    }

    patchState({
      settings: {
        ...state.settings,
        [settingName]: result.folderPath
      },
      logs: addLog("Backup folder updated.", "success")
    });
    if (settingName === "backupFolderPath") {
      await reconcileExistingBackups();
      await validateBackupFolder(result.folderPath);
    }
  } catch (error) {
    patchState({ logs: addLog("Couldn't update folder.", "warn") });
  }
}

function readSettingsForm(form) {
  const data = new FormData(form);
  return {
    ...DEFAULT_SETTINGS,
    backupFolderPath: String(data.get("backupFolderPath") || "").trim(),
    downloadsFolderPath: String(data.get("downloadsFolderPath") || "").trim(),
    preferredBrowser: state.settings.preferredBrowser || "system",
    figmaRedirectUri: String(data.get("figmaRedirectUri") || getDefaultRedirectUri()).trim(),
    figmaTeamId: parseFigmaTeamId(data.get("figmaTeamId")) || String(data.get("figmaTeamId") || "").trim(),
    perFileTimeoutMinutes: Number(state.settings.perFileTimeoutMinutes || 10),
    autoLockMinutes: Number(data.get("autoLockMinutes") || 0),
    autoLockEnabled: Number(data.get("autoLockMinutes") || 0) > 0,
    autoOpenNextFile: Boolean(state.settings.autoOpenNextFile),
    keepOriginalDownloadedFile: Boolean(state.settings.keepOriginalDownloadedFile),
    theme: state.settings.theme === "dark" ? "dark" : "light",
    queueDelayMode: ["off", "cautious", "stealth"].includes(String(data.get("queueDelayMode"))) ? String(data.get("queueDelayMode")) : "off"
  };
}

function toggleTheme() {
  const nextTheme = state.settings.theme === "dark" ? "light" : "dark";
  patchState({
    settings: {
      ...state.settings,
      theme: nextTheme
    },
    logs: addLog(`Switched to ${nextTheme} mode.`)
  });
}

function renderFigmaConnectionSummary() {
  const figmaAuth = state.figmaAuth || {};
  if (figmaAuth.status === "pending_token_exchange") {
    return `<p class="message">Figma approved access. Exchanging the code now.</p>`;
  }
  if (figmaAuth.status === "connected") {
    return `<p class="message">Connected as ${escapeHtml(figmaAuth.user?.handle || "Figma user")}.</p>`;
  }
  if (figmaAuth.status === "exchange_failed") {
    return `<p class="errors">${escapeHtml(figmaAuth.errorMessage)}</p>`;
  }
  if (figmaAuth.status === "auth_url_ready") {
    return `<p>Login URL is ready. Open it from Settings to authorize FigFeast with Figma.</p>`;
  }
  if (figmaAuth.status === "error") {
    return `<p class="errors">${escapeHtml(figmaAuth.errorMessage)}</p>`;
  }
  return `<p>Not connected. Connect Figma in Settings to load projects, files, thumbnails, and metadata.</p>`;
}

function renderFigmaDiscovery() {
  const figmaAuth = state.figmaAuth || {};
  const backupBrowser = state.backupBrowser || {};
  const discovery = state.figmaDiscovery || {};
  const projects = discovery.projects || [];
  const teamId = parseFigmaTeamId(state.settings.figmaTeamId);
  const selectedProject = projects.find((project) => project.id === discovery.selectedProjectId);
  const selectedFiles = selectedProject ? discovery.projectFiles?.[selectedProject.id] || [] : [];
  const sortedSelectedFiles = filterFigmaFiles(selectedFiles, figmaStatusFilter);

  if (selectedProject?.id !== figmaSelectProjectId) {
    figmaSelectProjectId = selectedProject?.id || null;
    figmaSelectMode = false;
    figmaSelectedFileKeys = new Set();
    figmaStatusFilter = "all";
  }
  const activeBackup = state.files.find((file) => file.id === state.currentBackupFileId);
  const totalLoadedFiles = Object.values(discovery.projectFiles || {}).reduce((total, files) => total + files.length, 0);

  const fileSizeByKey = new Map();
  state.files.forEach((record) => {
    const latestAttempt = state.backupAttempts
      .filter((a) => a.fileId === record.id && a.status === "success" && a.fileSizeBytes)
      .sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt))[0];
    if (latestAttempt) fileSizeByKey.set(record.fileKey, latestAttempt.fileSizeBytes);
  });
  const missingCountProjects = getMissingProjectFileCountIds(projects).length;
  const projectRefreshBusy = discovery.isLoading || discovery.isCountingFiles;
  if (projects.length && missingCountProjects && !discovery.isCountingFiles) {
    window.setTimeout(countMissingFigmaProjectFiles, 0);
  }

  const allDiscoveryFiles = [];
  for (const [projectId, files] of Object.entries(discovery.projectFiles || {})) {
    if (!Array.isArray(files)) continue;
    const project = projects.find((p) => p.id === projectId);
    for (const file of files) {
      allDiscoveryFiles.push({ ...file, projectName: project?.name || "Unknown project" });
    }
  }
  const timelineWindowMs = { "24h": 24 * 60 * 60 * 1000, week: 7 * 24 * 60 * 60 * 1000 };
  const timelineCutoff = Date.now() - timelineWindowMs[recentlyUpdatedTimeline];
  const recentlyUpdated = [...allDiscoveryFiles]
    .filter((f) => f.last_modified && new Date(f.last_modified).getTime() >= timelineCutoff)
    .sort((a, b) => new Date(b.last_modified) - new Date(a.last_modified))
    .slice(0, 8);
  const recentlyAdded = [...allDiscoveryFiles]
    .filter((f) => f.created_at)
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 8);
  if (projects.length && !missingCountProjects && !discovery.isCountingFiles) {
    const reconcileSignature = state.files
      .filter((file) => file.latestBackupPath)
      .map((file) => `${file.fileKey}:${file.latestBackupPath}`)
      .sort()
      .join("|");
    if (reconcileSignature && reconcileSignature !== lastBackupReconcileSignature) {
      lastBackupReconcileSignature = reconcileSignature;
      window.setTimeout(reconcileExistingBackups, 0);
    }
  }
  if (
    figmaAuth.status === "connected" &&
    teamId &&
    discovery.loadedTeamId !== teamId &&
    autoLoadAttemptedTeamId !== teamId &&
    !discovery.isLoading
  ) {
    autoLoadAttemptedTeamId = teamId;
    window.setTimeout(loadFigmaProjects, 0);
  }

  const notBackedUp = state.files.filter((f) =>
    !["success", "queued", "opening", "waiting_for_user", "waiting_for_download", "downloading", "organizing", "skipped"].includes(f.latestStatus) &&
    f.latestStatus
  ).length;

  return `
    <div class="discovery-header">
      <div>
        <p class="eyebrow">Figma workspace</p>
        <h2>Files &amp; projects</h2>
      </div>
      <div class="discovery-header__badges">
        ${notBackedUp > 0 ? `<span class="discovery-badge discovery-badge--warn">${notBackedUp} not backed up</span>` : ""}
      </div>
    </div>
    ${figmaAuth.status !== "connected" ? `
      <section class="notice panel">
        <div>
          <strong>Connect Figma to refresh this list.</strong>
          <p>Previously loaded projects can remain visible, but fresh project data needs an active API session.</p>
        </div>
        <button type="button" class="secondary" data-view="settings">Open Settings</button>
      </section>
    ` : ""}
    ${discovery.errorMessage ? `<section class="errors panel">${escapeHtml(discovery.errorMessage)}</section>` : ""}
    ${discovery.isLoading ? `<section class="panel"><p class="message">Loading from Figma...</p></section>` : ""}
    ${discovery.isCountingFiles ? `<section class="panel"><p class="message">Counting files across ${missingCountProjects || "remaining"} projects...</p></section>` : ""}
    <div class="discovery-carousels">
      ${renderRecentSection("Recently Updated", recentlyUpdated, "last_modified", recentlyUpdatedTimeline === "24h" ? "No files updated in the last 24 hours." : "No files updated this week.", renderTimelineFilterChips())}
      ${renderRecentSection("Recently Added", recentlyAdded, "created_at")}
    </div>
    <section class="figma-browser" aria-busy="${projectRefreshBusy}">
      <div class="panel">
        <div class="projects-panel-head">
          <div class="projects-header">
            <h2>Projects</h2>
            <button type="button" class="secondary" data-action="load-figma-projects" ${projectRefreshBusy || !teamId || figmaAuth.status !== "connected" ? `disabled title="${figmaAuth.status !== "connected" ? "Connect Figma in Settings before refreshing projects." : !teamId ? "Add a Figma team ID in Settings before refreshing projects." : "Project refresh is already running."}"` : ""}>${projectRefreshBusy ? "Refreshing..." : "Refresh"}</button>
          </div>
          <p class="project-summary">${projects.length} projects · ${totalLoadedFiles} Figma files loaded${missingCountProjects ? ` · ${missingCountProjects} pending counts` : ""}</p>
        </div>
        <div class="project-list">
          ${projects.map((project) => {
            const projectFiles = Array.isArray(discovery.projectFiles?.[project.id]) ? discovery.projectFiles[project.id] : null;
            let recentlyUpdatedCount = 0;
            let notBackedUpCount = 0;
            if (projectFiles) {
              for (const file of projectFiles) {
                const record = state.files.find((r) => r.fileKey === file.key);
                if (record?.latestStatus === "success" && record.lastBackupAt && file.last_modified && new Date(file.last_modified) > new Date(record.lastBackupAt)) {
                  recentlyUpdatedCount++;
                } else if (!record || record.latestStatus !== "success") {
                  notBackedUpCount++;
                }
              }
            }
            let statusBadge = "";
            if (recentlyUpdatedCount > 0) {
              const caption = recentlyUpdatedCount === 1 ? "This file has been updated, back up now" : `${recentlyUpdatedCount} files have been updated, back up now`;
              statusBadge = `<span class="project-status-badge project-status-badge--updated"><svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg><span><span class="psb-label">Recently Updated</span><span class="psb-caption">${escapeHtml(caption)}</span></span></span>`;
            } else if (notBackedUpCount > 0 && projectFiles) {
              statusBadge = `<span class="project-status-badge project-status-badge--warning"><svg aria-hidden="true" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg><span class="psb-label">Not backed up</span></span>`;
            }
            return `
            <button type="button" class="project-item ${project.id === discovery.selectedProjectId ? "active" : ""}" data-load-project-files="${project.id}" aria-pressed="${project.id === discovery.selectedProjectId}">
              <span class="project-copy">
                <strong>${escapeHtml(project.name)}</strong>
                <span>${projectFiles ? `${projectFiles.length} files` : "Counting..."}</span>
              </span>
              ${statusBadge}
            </button>`;
          }).join("") || `<p class="muted">${discovery.isLoading ? "Loading projects..." : "No projects available for this team."}</p>`}
        </div>
      </div>
      <div class="figma-files-column">
        <section class="file-sort-controls" aria-label="File sort controls">
          <div class="file-sort-left-wrap">
            <div class="file-sort-left">
              <button type="button" class="sort-chip ${figmaStatusFilter === "all" ? "sort-chip--active" : ""}" data-action="filter-figma-files" data-filter-value="all" aria-pressed="${figmaStatusFilter === "all"}">All Status</button>
              <button type="button" class="sort-chip ${figmaStatusFilter === "backed-up" ? "sort-chip--active" : ""}" data-action="filter-figma-files" data-filter-value="backed-up" aria-pressed="${figmaStatusFilter === "backed-up"}">Backed Up</button>
              <button type="button" class="sort-chip ${figmaStatusFilter === "unbacked" ? "sort-chip--active" : ""}" data-action="filter-figma-files" data-filter-value="unbacked" aria-pressed="${figmaStatusFilter === "unbacked"}">Unbacked</button>
              <button type="button" class="sort-chip ${figmaStatusFilter === "failed" ? "sort-chip--active" : ""}" data-action="filter-figma-files" data-filter-value="failed" aria-pressed="${figmaStatusFilter === "failed"}">Backup Failed</button>
              <button type="button" class="sort-chip ${figmaStatusFilter === "recently-updated" ? "sort-chip--active" : ""}" data-action="filter-figma-files" data-filter-value="recently-updated" aria-pressed="${figmaStatusFilter === "recently-updated"}">Recently Updated</button>
            </div>
          </div>
          ${selectedProject && sortedSelectedFiles.length ? `
          <div class="file-sort-right">
            <button type="button" class="secondary" data-action="toggle-figma-select-mode">
              ${figmaSelectMode ? "Cancel" : "Select"}
            </button>
            <button type="button" class="primary" data-action="queue-figma-selection" data-project-id="${selectedProject.id}">
              ${figmaSelectMode && figmaSelectedFileKeys.size > 0
                ? `Add ${figmaSelectedFileKeys.size} to Queue`
                : "Add All to Queue"}
            </button>
          </div>` : ""}
        </section>
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                ${figmaSelectMode ? `<th class="col-check"><input type="checkbox" aria-label="Select all files in ${escapeHtml(selectedProject?.name || "project")}" data-figma-select-all="${selectedProject?.id}" ${sortedSelectedFiles.length && sortedSelectedFiles.every(f => figmaSelectedFileKeys.has(f.key)) ? "checked" : ""} /></th>` : ""}
                <th>File</th><th class="col-size">Size</th><th class="col-backup-status">Backup Status</th><th>Action</th>
              </tr>
            </thead>
            <tbody>
              ${sortedSelectedFiles.map((file) => {
                const trackedRecord = state.files.find((r) => r.fileKey === file.key);
                const isInQueue = trackedRecord && state.queueItems.some((q) => q.fileId === trackedRecord.id);
                const resolvedStatus = trackedRecord && TRANSIENT_STATUSES.has(trackedRecord.latestStatus) && !isInQueue
                  ? (trackedRecord.latestBackupPath ? "success" : null)
                  : trackedRecord?.latestStatus;
                const isBackedUp = resolvedStatus === "success";
                const isBackingUp = activeBackup?.fileKey === file.key;
                const backupBtnDisabled = Boolean(state.currentBackupFileId);

                return `
                  <tr class="${figmaSelectMode && figmaSelectedFileKeys.has(file.key) ? "row-selected" : ""}">
                    ${figmaSelectMode ? `<td class="col-check"><input type="checkbox" data-figma-select-file="${escapeHtml(file.key)}" ${figmaSelectedFileKeys.has(file.key) ? "checked" : ""} /></td>` : ""}
                    <td>
                      <div class="file-cell">
                        ${renderFigmaThumbnail(file)}
                        <div class="file-cell-info">
                          <span>${escapeHtml(file.name || "Untitled")}</span>
                          <span class="file-cell-date"><strong>Last Modified:</strong> ${formatDate(file.last_modified)}</span>
                        </div>
                      </div>
                    </td>
                    <td class="col-size">${fileSizeByKey.has(file.key) ? formatFileSize(fileSizeByKey.get(file.key)) : "—"}</td>
                    <td class="col-backup-status">${resolvedStatus ? statusPill(resolvedStatus) : `<span class="status">Unbacked</span>`}</td>
                    <td>
                      <div class="row-actions">
                        ${isBackingUp
                          ? `<button type="button" class="primary action-backup" disabled><svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Backing Up…</button>`
                          : isBackedUp
                          ? `<button type="button" class="secondary action-view-folder" data-open-folder="${escapeHtml(trackedRecord.latestBackupPath.substring(0, trackedRecord.latestBackupPath.lastIndexOf("/")))}" ><svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>View Folder</button>`
                          : `<button type="button" class="primary action-backup" data-project-id="${selectedProject.id}" data-backup-figma-file="${escapeHtml(file.key)}" ${backupBtnDisabled ? "disabled" : ""}><svg aria-hidden="true" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>Backup Now</button>`}
                        <button type="button" class="secondary action-open" aria-label="Open ${escapeHtml(file.name || "Untitled")} in Figma" data-open-figma-preview="${escapeHtml(buildFigmaFileUrl(file))}" data-preview-title="${escapeHtml(file.name || "Untitled")}"><svg aria-hidden="true" width="10" height="13" viewBox="0 0 384 512" fill="currentColor" style="flex-shrink:0"><path d="M14 95.7924C14 42.8877 56.8878 0 109.793 0H274.161C327.066 0 369.954 42.8877 369.954 95.7924C369.954 129.292 352.758 158.776 326.711 175.897C352.758 193.019 369.954 222.502 369.954 256.002C369.954 308.907 327.066 351.795 274.161 351.795H272.081C247.279 351.795 224.678 342.369 207.666 326.904V415.167C207.666 468.777 163.657 512 110.309 512C57.5361 512 14 469.243 14 416.207C14 382.709 31.1945 353.227 57.2392 336.105C31.1945 318.983 14 289.5 14 256.002C14 222.502 31.196 193.019 57.2425 175.897C31.196 158.776 14 129.292 14 95.7924ZM176.288 191.587H109.793C74.2172 191.587 45.3778 220.427 45.3778 256.002C45.3778 291.44 73.9948 320.194 109.381 320.416C109.518 320.415 109.655 320.415 109.793 320.415H176.288V191.587ZM207.666 256.002C207.666 291.577 236.505 320.417 272.081 320.417H274.161C309.737 320.417 338.576 291.577 338.576 256.002C338.576 220.427 309.737 191.587 274.161 191.587H272.081C236.505 191.587 207.666 220.427 207.666 256.002ZM109.793 351.795C109.655 351.795 109.518 351.794 109.381 351.794C73.9948 352.015 45.3778 380.769 45.3778 416.207C45.3778 451.652 74.6025 480.622 110.309 480.622C146.591 480.622 176.288 451.186 176.288 415.167V351.795H109.793ZM109.793 31.3778C74.2172 31.3778 45.3778 60.2173 45.3778 95.7924C45.3778 131.368 74.2172 160.207 109.793 160.207H176.288V31.3778H109.793ZM207.666 160.207H274.161C309.737 160.207 338.576 131.368 338.576 95.7924C338.576 60.2173 309.737 31.3778 274.161 31.3778H207.666V160.207Z"/></svg>Open in Figma</button>
                      </div>
                    </td>
                  </tr>
                `;
              }).join("") || `<tr><td colspan="${figmaSelectMode ? 6 : 5}" class="empty">${
                discovery.isLoading
                  ? "Loading projects and files..."
                  : !selectedProject
                  ? "Select a project to show its files."
                  : selectedFiles.length > 0 && sortedSelectedFiles.length === 0
                  ? figmaStatusEmptyMessage(figmaStatusFilter)
                  : "Select a project again to load files."
              }</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    </section>
    ${projects.length ? `
      <div class="figma-browser-fade is-hidden" aria-hidden="true"></div>
      <button type="button" class="figma-browser-hint is-hidden" data-action="scroll-to-browser">
        <svg class="hint-chevron" aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/><polyline points="6 14 12 20 18 14"/></svg>
        Jump to details
      </button>
    ` : ""}
  `;
}

function figmaStatusEmptyMessage(filter) {
  const messages = {
    "backed-up":        "No backed up files yet - start a backup to protect your work.",
    "unbacked":         "Every file in this project has been backed up.",
    "failed":           "No failed backups - everything ran successfully.",
    "recently-updated": "All backups are up to date. No files have changed since their last backup.",
  };
  return messages[filter] || "No files match this filter.";
}

function filterFigmaFiles(files, statusFilter) {
  if (statusFilter === "all") return files;
  return files.filter((file) => {
    const tracked = state.files.find((r) => r.fileKey === file.key);
    if (statusFilter === "backed-up") return tracked?.latestStatus === "success";
    if (statusFilter === "unbacked") return !tracked;
    if (statusFilter === "failed") return ["failed", "timeout", "permission_blocked"].includes(tracked?.latestStatus);
    if (statusFilter === "recently-updated") return tracked?.lastBackupAt && new Date(file.last_modified) > new Date(tracked.lastBackupAt);
    return true;
  });
}


async function apiGet(path) {
  const response = await fetch(path, { headers: { "X-Renderer-Token": rendererToken } });
  return readApiResponse(response);
}

async function apiPost(path, body, signal) {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Renderer-Token": rendererToken },
    body: JSON.stringify(body),
    signal
  });
  return readApiResponse(response);
}

async function readApiResponse(response) {
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.message || payload.error || `Request failed with status ${response.status}.`);
    error.code = payload.error || "REQUEST_FAILED";
    throw error;
  }
  return payload;
}

function renderFigmaLoginPanel() {
  const figmaAuth = state.figmaAuth || {};
  const backupBrowser = state.backupBrowser || {};
  const teamId = parseFigmaTeamId(state.settings.figmaTeamId);
  const isConnected = figmaAuth.status === "connected";

  const urlIsStale = figmaAuth.authUrl?.includes("localhost");
  if (!["connected", "auth_url_ready", "pending_token_exchange"].includes(figmaAuth.status) || urlIsStale) {
    window.setTimeout(startFigmaLogin, 0);
  }

  return `
    <section class="figma-login">
      <h3>Connection status</h3>
      <div class="settings-info-grid">
        <div>
          <span>API connection</span>
          ${renderFigmaConnectionSummary()}
          ${figmaAuth.user ? `<p class="muted">${escapeHtml(figmaAuth.user.email || "")}</p>` : ""}
        </div>
        <div>
          <span>Backup browser</span>
          <p class="${backupBrowser.status === "connected" ? "message" : "muted"}">
            ${backupBrowser.status === "connected" ? "Signed in and ready." : backupBrowser.status === "connecting" ? "Waiting for Figma login." : "Not connected."}
          </p>
          ${backupBrowser.errorMessage ? `<p class="errors">${escapeHtml(backupBrowser.errorMessage)}</p>` : ""}
        </div>
        <div>
          <span>Team ID</span>
          <p class="path">${escapeHtml(teamId || "Add a team URL or team ID above.")}</p>
        </div>
        <div>
          <span>OAuth scope</span>
          <p>${FIGMA_OAUTH_SCOPES.map((scope) => `<code>${scope}</code>`).join(" ")}</p>
        </div>
      </div>
      ${figmaAuth.status === "pending_token_exchange" ? `
        <div class="notice">
          Authorization succeeded. FigFeast is exchanging the returned code with the local backend.
        </div>
      ` : ""}
      ${figmaAuth.errorMessage ? `<div class="errors">${escapeHtml(figmaAuth.errorMessage)}</div>` : ""}
      <div class="actions">
        ${figmaAuth.authUrl && !isConnected ? `<button type="button" class="primary" data-action="open-figma-oauth" data-auth-url="${escapeHtml(figmaAuth.authUrl)}">Open Figma OAuth</button>` : ""}
        ${isConnected ? `<button class="secondary" type="button" data-action="start-figma-login">Reconnect Figma</button>` : ""}
        <button class="secondary" type="button" data-action="refresh-figma-session" ${figmaAuth.status === "pending_token_exchange" ? "disabled" : ""}>Refresh Session</button>
        <button class="secondary" type="button" data-action="connect-backup-browser" ${backupBrowser.status === "connecting" ? "disabled" : ""}>
          ${backupBrowser.status === "connected" ? "Reconnect Backup Browser" : backupBrowser.status === "connecting" ? "Waiting for Figma Login..." : "Connect Backup Browser"}
        </button>
        ${isConnected ? `<button class="secondary danger" type="button" data-action="disconnect-figma">Disconnect</button>` : ""}
      </div>
    </section>
  `;
}

function field(name, label, placeholder) {
  const value = escapeHtml(state.settings[name] || "");
  const autocomplete = name.toLowerCase().includes("path") || name.toLowerCase().includes("folder") ? `autocomplete="off"` : "";
  return `<label><span>${label}</span><input name="${name}" value="${value}" placeholder="${placeholder}" ${autocomplete} /></label>`;
}

function fieldWithAction(name, label, placeholder, actionLabel, settingName) {
  const value = escapeHtml(state.settings[name] || "");
  const folderLabel = label.replace(/ destination$/i, "");
  return `
    <div class="field-with-action">
      <label><span>${label}</span><input name="${name}" value="${value}" placeholder="${placeholder}" /></label>
      <button type="button" class="secondary" data-action="choose-folder-setting" data-choose-folder-setting="${settingName}" data-choose-folder-label="${escapeHtml(folderLabel)}">${actionLabel}</button>
    </div>
  `;
}

function numberField(name, label) {
  return `<label><span>${label}</span><input name="${name}" type="number" min="1" max="60" value="${state.settings[name]}" /></label>`;
}

function selectField(name, label, options) {
  return `
    <label>
      <span>${label}</span>
      <select name="${name}">
        ${options.map((option) => {
          const value = typeof option === "object" ? option.value : option;
          const optionLabel = typeof option === "object" ? option.label : option;
          return `<option value="${escapeHtml(value)}" ${String(state.settings[name]) === String(value) ? "selected" : ""}>${escapeHtml(optionLabel)}</option>`;
        }).join("")}
      </select>
    </label>
  `;
}

function metric(label, value) {
  return `<div class="metric"><span>${label}</span><strong>${value}</strong></div>`;
}

function renderFigmaThumbnail(file) {
  if (!file.thumbnail_url) {
    return `<span class="file-thumb missing" aria-hidden="true"></span>`;
  }

  return `
    <span class="file-thumb">
      <img data-thumbnail src="${escapeHtml(file.thumbnail_url)}" alt="" loading="lazy" referrerpolicy="no-referrer" />
    </span>
  `;
}

function buildFigmaFileUrl(file) {
  return `https://www.figma.com/design/${encodeURIComponent(file.key)}/${encodeURIComponent(file.name || "Figma-file")}`;
}

let previewTriggerElement = null;

function openFigmaPreview(url, title) {
  previewTriggerElement = document.activeElement;
  patchState({
    figmaPreview: {
      isOpen: true,
      url,
      title: title || "Figma file"
    },
    logs: addLog(`Opened - ${title || "Figma file"}.`)
  });
  window.setTimeout(() => app.querySelector("[data-action='close-figma-preview']")?.focus(), 0);
}

function closeFigmaPreview() {
  patchState({
    figmaPreview: {
      isOpen: false,
      url: "",
      title: ""
    }
  });
  window.setTimeout(() => previewTriggerElement?.focus(), 0);
}

function renderFigmaPreview() {
  const preview = state.figmaPreview || {};
  if (!preview.isOpen || !preview.url) return "";

  return `
    <section class="floating-preview" role="dialog" aria-modal="true" aria-label="Figma preview">
      <header>
        <div>
          <span>Figma File</span>
          <strong>${escapeHtml(preview.title || "Figma file")}</strong>
        </div>
        <div class="row-actions">
          <button type="button" class="secondary" data-action="close-figma-preview">Close</button>
        </div>
      </header>
      <div class="floating-preview-body">
        <div>
          <h2>${escapeHtml(preview.title || "Figma file")}</h2>
          <p>Figma does not allow its editor to be embedded inside another web page, so FigFeast keeps this file drawer open while you choose how to continue.</p>
        </div>
        <div class="auth-url">
          <span>File URL</span>
          <a href="${escapeHtml(preview.url)}" target="_blank" rel="noreferrer">${escapeHtml(preview.url)}</a>
        </div>
        <div class="actions">
          <a class="primary button-link" href="${escapeHtml(preview.url)}" target="_blank" rel="noreferrer">Open in Figma</a>
          <button type="button" class="secondary" data-action="close-figma-preview">Keep FigFeast Focused</button>
        </div>
        <div class="notice">
          In the desktop version, this action should use a Tauri native window or system browser command so FigFeast remains visible while Figma opens separately.
        </div>
      </div>
    </section>
  `;
}

const STATUS_LABELS = {
  success:                { label: "Backed up",           icon: "check"    },
  opening:                { label: "Opening Figma",       icon: "external" },
  waiting_for_user:       { label: "Automating backup",   icon: "clock"    },
  waiting_for_download:   { label: "Downloading",         icon: "download" },
  downloading:            { label: "Downloading",         icon: "download" },
  organizing:             { label: "Downloading",          icon: "download" },
  queued:                 { label: "In queue",            icon: null       },
  manual_action_required: { label: "Needs attention",     icon: "warn"     },
  failed:                 { label: "Failed",              icon: "fail"     },
  timeout:                { label: "Failed",              icon: "fail"     },
  permission_blocked:     { label: "Failed",              icon: "fail"     },
  skipped:                { label: "Skipped",             icon: null       },
};

const STATUS_ICONS = {
  check:    `<svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>`,
  external: `<svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`,
  clock:    `<svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>`,
  download: `<svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>`,
  warn:     `<svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`,
  fail:     `<svg aria-hidden="true" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>`,
};

function statusPill(status) {
  const { label, icon } = STATUS_LABELS[status] || { label: status.replaceAll("_", " "), icon: null };
  const iconHtml = icon ? STATUS_ICONS[icon] : "";
  return `<span class="status status--${status}">${iconHtml}${escapeHtml(label)}</span>`;
}

function backupCount(fileId) {
  return state.backupAttempts.filter((attempt) => attempt.fileId === fileId && attempt.status === "success").length;
}

function formatFileSize(bytes) {
  if (bytes >= 1073741824) return `${(bytes / 1073741824).toFixed(1)} GB`;
  if (bytes >= 1048576) return `${(bytes / 1048576).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatDate(value) {
  if (!value) return "";
  if (value === "No backups yet") return value;
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
  } catch {
    return value;
  }
}

function timeAgo(value) {
  if (!value) return "";
  try {
    const seconds = Math.floor((Date.now() - new Date(value).getTime()) / 1000);
    if (seconds < 60) return "just now";
    if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
    if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
    if (seconds < 2592000) return `${Math.floor(seconds / 86400)}d ago`;
    if (seconds < 31536000) return `${Math.floor(seconds / 2592000)}mo ago`;
    return `${Math.floor(seconds / 31536000)}y ago`;
  } catch {
    return "";
  }
}


function renderTimelineFilterChips() {
  const options = [
    { label: "Last 24h", value: "24h" },
    { label: "This week", value: "week" }
  ];
  return `
    <div class="timeline-filter-chips">
      ${options.map((option) => `
        <button type="button" class="sort-chip ${recentlyUpdatedTimeline === option.value ? "sort-chip--active" : ""}" data-action="filter-recently-updated" data-filter-value="${option.value}" aria-pressed="${recentlyUpdatedTimeline === option.value}">${option.label}</button>
      `).join("")}
    </div>
  `;
}

function renderRecentSection(title, files, dateField, emptyMessage = "No files have been added recently.", filterChipsHtml = "") {
  const id = `carousel-${title.toLowerCase().replace(/\s+/g, "-")}`;
  const perPage = recentCardsPerPage;
  const slides = [];
  for (let i = 0; i < files.length; i += perPage) slides.push(files.slice(i, i + perPage));
  const hasMultipleSlides = slides.length > 1;

  return `
    <div class="discovery-carousel-panel">
      <div class="discovery-carousel-head">
        <div class="discovery-carousel-head-title">
          <h2>${title}</h2>
          ${filterChipsHtml}
        </div>
        ${hasMultipleSlides ? `
          <div class="carousel-arrow-btns">
            <button class="carousel-prev" data-carousel="${id}" aria-label="Previous">
              <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>
            </button>
            <button class="carousel-next" data-carousel="${id}" aria-label="Next">
              <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>
            </button>
          </div>
        ` : ""}
      </div>
      ${slides.length ? (hasMultipleSlides ? `
        <div class="carousel" id="${id}">
          <div class="carousel-track">
            ${slides.map((slideFiles) => `
              <div class="carousel-slide" style="--per-page: ${perPage};">
                ${slideFiles.map((file) => `
                  <div class="recent-file-card">
                    ${renderFigmaThumbnail(file)}
                    <div class="recent-file-info">
                      <button type="button" class="recent-file-name-btn" data-open-figma-file="${escapeHtml(file.key)}" title="Open ${escapeHtml(file.name || "Untitled")} in Figma">${escapeHtml(file.name || "Untitled")}</button>
                      <span>${escapeHtml(file.projectName)}</span>
                      <time title="${escapeHtml(formatDate(file[dateField]))}">${timeAgo(file[dateField])}</time>
                    </div>
                  </div>
                `).join("")}
              </div>
            `).join("")}
          </div>
        </div>
        <div class="carousel-dots">
          ${slides.map((_, i) => `<button class="carousel-dot ${i === 0 ? "active" : ""}" data-slide="${i}" aria-label="Page ${i + 1}"></button>`).join("")}
        </div>
      ` : `
        <div class="carousel-slide" style="--per-page: ${perPage};">
          ${slides[0].map((file) => `
            <div class="recent-file-card">
              ${renderFigmaThumbnail(file)}
              <div class="recent-file-info">
                <button type="button" class="recent-file-name-btn" data-open-figma-file="${escapeHtml(file.key)}" title="Open ${escapeHtml(file.name || "Untitled")} in Figma">${escapeHtml(file.name || "Untitled")}</button>
                <span>${escapeHtml(file.projectName)}</span>
                <time title="${escapeHtml(formatDate(file[dateField]))}">${timeAgo(file[dateField])}</time>
              </div>
            </div>
          `).join("")}
        </div>
      `) : `
        <div class="carousel-empty">
          <p>${emptyMessage}</p>
          <p>It will displayed here once available.</p>
        </div>
      `}
    </div>
  `;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

render();
if (state.onboarded && ["connected", "auth_url_ready"].includes(state.figmaAuth?.status)) {
  window.setTimeout(loadFigmaSession, 0);
}
