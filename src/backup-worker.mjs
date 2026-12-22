import { mkdir, readdir, rename, rmdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { extname, join, resolve } from "node:path";
import { chromium } from "playwright";
import {
  SUPPORTED_FIGMA_BACKUP_EXTENSIONS,
  buildBackupFileName,
  buildBackupFolderName,
  cleanFileName
} from "./figma.js";

const profilePath = join(homedir(), "Library", "Application Support", "FigFeast", "figma-browser-profile");
let backupInProgress = false;
let activeContext = null;

export async function cancelCurrentBackup() {
  backupInProgress = false;
  if (activeContext) {
    await activeContext.close().catch(() => {});
    activeContext = null;
  }
}

export async function connectFigmaBackupBrowser({ timeoutMinutes = 10 } = {}) {
  if (backupInProgress) {
    throw workerError("BACKUP_ALREADY_RUNNING", "Another FigFeast browser task is already running.");
  }

  backupInProgress = true;
  let context;
  try {
    const timeoutMs = Math.max(1, Number(timeoutMinutes) || 10) * 60 * 1000;
    context = await launchBackupBrowser();
    const page = context.pages()[0] || await context.newPage();
    page.setDefaultTimeout(timeoutMs);
    await page.goto("https://www.figma.com/files/", { waitUntil: "domcontentloaded", timeout: timeoutMs });

    try {
      await page.getByTestId("ProfileButton").waitFor({ state: "attached", timeout: timeoutMs });
    } catch {
      throw workerError(
        "BACKUP_BROWSER_LOGIN_TIMEOUT",
        "Figma login was not completed before the connection timed out."
      );
    }

    return { connected: true };
  } finally {
    await context?.close().catch(() => {});
    backupInProgress = false;
  }
}

export async function downloadSingleFigmaFile({
  file,
  backupFolderPath,
  timeoutMinutes = 10
}) {
  if (backupInProgress) {
    throw workerError("BACKUP_ALREADY_RUNNING", "Another FigFeast backup is already running.");
  }

  backupInProgress = true;
  let context;

  try {
    const timeoutMs = Math.max(1, Number(timeoutMinutes) || 10) * 60 * 1000;
    const backupRoot = expandHome(backupFolderPath || "~/Downloads/FigFeast Backups");
    const destinationFolder = resolve(backupRoot, "Figma Backup Files", buildBackupFolderName(file));
    await mkdir(destinationFolder, { recursive: true }).catch((e) => wrapFsError(e, "mkdir"));

    context = await launchBackupBrowser();
    activeContext = context;

    const page = context.pages()[0] || await context.newPage();
    page.setDefaultTimeout(timeoutMs);
    const cookies = await context.cookies("https://www.figma.com");
    if (!cookies.some((cookie) => cookie.name === "__Host-figma.authn")) {
      throw workerError(
        "BACKUP_BROWSER_NOT_CONNECTED",
        "Connect the backup browser from the Figma page before starting a backup."
      );
    }
    await page.goto(file.fileUrl, { waitUntil: "domcontentloaded", timeout: timeoutMs });
    await page.bringToFront().catch(() => {});

    const mainMenu = page.locator("[data-tooltip='main-menu']");
    try {
      await mainMenu.waitFor({ state: "visible", timeout: timeoutMs });
    } catch {
      throw workerError(
        "FIGMA_LOGIN_OR_FILE_TIMEOUT",
        "The Figma file did not become ready. Finish signing in, confirm you can edit the file, then retry."
      );
    }

    await mainMenu.click();
    await page.locator("[aria-controls^='mainMenu.file-menu']").click();

    const saveLocalCopy = page
      .getByText(/Save local copy(?:…|\.\.\.)?/, { exact: true })
      .first();
    const downloadPromise = page.waitForEvent("download", { timeout: timeoutMs });
    await saveLocalCopy.click();
    const download = await downloadPromise;

    const suggestedFilename = download.suggestedFilename();
    const extension = extname(suggestedFilename).toLowerCase();
    if (!SUPPORTED_FIGMA_BACKUP_EXTENSIONS.includes(extension)) {
      throw workerError(
        "UNSUPPORTED_FILE_EXTENSION",
        `Figma returned an unsupported local-copy extension: ${extension || "none"}.`
      );
    }

    const completedAt = new Date();
    const backupFileName = buildBackupFileName(file, extension, completedAt);
    const finalBackupPath = join(destinationFolder, backupFileName);
    const tempBackupPath = join(destinationFolder, `${cleanFileName(file.displayName)}_inprogress${extension}`);
    await download.saveAs(tempBackupPath).catch((e) => wrapFsError(e, "saveAs"));
    const fileStats = await stat(tempBackupPath);
    if (fileStats.size === 0) {
      throw workerError("DISK_FULL", "Backup file was saved but appears empty. The disk may have run out of space mid-write.");
    }
    await rename(tempBackupPath, finalBackupPath).catch((e) => wrapFsError(e, "rename"));

    return {
      completedAt: completedAt.toISOString(),
      extension,
      fileSizeBytes: fileStats.size,
      finalBackupPath,
      suggestedFilename
    };
  } finally {
    activeContext = null;
    await context?.close().catch(() => {});
    backupInProgress = false;
  }
}

export async function organizeExistingBackups({ files = [], backupFolderPath }) {
  const backupRoot = expandHome(backupFolderPath || "~/Downloads/FigFeast Backups");
  const figmaRoot = resolve(backupRoot, "Figma Backup Files");
  const moves = [];
  const currentPaths = [];

  for (const file of files) {
    if (!file?.fileKey || !file?.displayName) continue;

    const legacyFolder = resolve(figmaRoot, `${cleanFileName(file.displayName)}__${file.fileKey}`);
    const destinationFolder = resolve(figmaRoot, buildBackupFolderName(file));
    let entries;
    try {
      entries = await readdir(legacyFolder, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") entries = [];
      else throw error;
    }

    if (entries.length) {
      await mkdir(destinationFolder, { recursive: true });
    }

    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const oldPath = join(legacyFolder, entry.name);
      const cleanName = entry.name.replace(`__${file.fileKey}__`, "_");
      const newPath = await availablePath(destinationFolder, cleanName);
      await rename(oldPath, newPath);
      moves.push({ fileKey: file.fileKey, oldPath, newPath });
    }

    if (entries.length) {
      await rmdir(legacyFolder).catch((error) => {
        if (!["ENOENT", "ENOTEMPTY"].includes(error.code)) throw error;
      });
    }

    try {
      const cleanPrefix = `${cleanFileName(file.displayName)}_`;
      const organizedFiles = (await readdir(destinationFolder, { withFileTypes: true }))
        .filter((entry) => entry.isFile() && entry.name.startsWith(cleanPrefix))
        .map((entry) => entry.name)
        .sort();
      const latestName = organizedFiles.at(-1);
      if (latestName) currentPaths.push({ fileKey: file.fileKey, path: join(destinationFolder, latestName) });
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }

  return { moves, currentPaths };
}

function launchBackupBrowser() {
  return chromium.launchPersistentContext(profilePath, {
    acceptDownloads: true,
    channel: "chrome",
    headless: false,
    viewport: { width: 1440, height: 960 }
  });
}

function expandHome(path) {
  return String(path).replace(/^~(?=$|\/)/, homedir());
}

async function availablePath(folder, fileName) {
  const extension = extname(fileName);
  const base = fileName.slice(0, -extension.length);
  let candidate = join(folder, fileName);
  let suffix = 2;

  while (await pathExists(candidate)) {
    candidate = join(folder, `${base}-${suffix}${extension}`);
    suffix += 1;
  }
  return candidate;
}

async function pathExists(path) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

function wrapFsError(error, context) {
  if (error.code === "ENOSPC") {
    throw workerError("DISK_FULL", "Disk full. Free up space and try again.");
  }
  if (error.code === "EACCES") {
    throw workerError("FOLDER_NOT_WRITABLE", "Permission denied. FigFeast can't write to the backup folder.");
  }
  if (error.code === "ENOENT") {
    const msg = context === "saveAs"
      ? "Backup folder disappeared mid-backup. Reconnect your drive and retry."
      : "Backup folder not found. Your external drive may have been disconnected.";
    throw workerError("FOLDER_NOT_FOUND", msg);
  }
  throw error;
}

function workerError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}
