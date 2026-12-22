"use strict";
const { app, BrowserWindow, ipcMain, shell, dialog } = require("electron");
const { createConnection } = require("net");
const fs = require("fs");
const path = require("path");

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const text = fs.readFileSync(filePath, "utf8");
  for (const rawLine of text.split(/\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

// Local development: pick up FIGMA_CLIENT_SECRET from a gitignored .env file.
// Existing environment variables win, matching Node's --env-file behavior.
loadEnvFile(path.join(__dirname, "..", ".env"));

if (!process.env.FIGMA_CLIENT_SECRET) {
  console.warn(
    "FIGMA_CLIENT_SECRET is not set. Figma OAuth token exchange will fail until it is provided via the environment or a local .env file."
  );
}

app.setAsDefaultProtocolClient("figfeast");

function waitForPort(port, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const deadline = Date.now() + timeoutMs;
    function attempt() {
      const sock = createConnection(port, "127.0.0.1");
      sock.once("connect", () => { sock.destroy(); resolve(); });
      sock.once("error", () => {
        sock.destroy();
        if (Date.now() >= deadline) return reject(new Error(`Port ${port} not ready after ${timeoutMs}ms`));
        setTimeout(attempt, 250);
      });
    }
    attempt();
  });
}

let mainWindow = null;
let pendingOAuthSearch = null;

function handleOAuthDeepLink(url) {
  try {
    const parsed = new URL(url);
    const search = parsed.search; // "?code=...&state=..."
    if (mainWindow) {
      mainWindow.webContents.send("oauth-callback", search);
      mainWindow.focus();
    } else {
      pendingOAuthSearch = search;
    }
  } catch {}
}

// macOS: deep link while app is running
app.on("open-url", (event, url) => {
  event.preventDefault();
  handleOAuthDeepLink(url);
});

// Renderer asks to open a URL in the system browser
ipcMain.on("open-external", (_event, url) => {
  try {
    const u = new URL(url);
    if (u.protocol === "https:" || u.protocol === "http:") shell.openExternal(url);
  } catch {}
});

// Renderer asks to show a native folder picker
ipcMain.handle("show-folder-dialog", async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    properties: ["openDirectory", "createDirectory"],
    title: "Choose a FigFeast backup folder",
    buttonLabel: "Choose Folder",
  });
  if (result.canceled || result.filePaths.length === 0) return { cancelled: true };
  return { folderPath: result.filePaths[0] };
});

async function start() {
  process.env.FIGFEAST_DATA_DIR = app.getPath("userData");

  const serverPath = path.join(__dirname, "..", "server.mjs");
  const { port } = await import(`file://${serverPath}`);

  await waitForPort(port);

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1340,
    minHeight: 640,
    titleBarStyle: "hiddenInset",
    title: "FigFeast",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });

  mainWindow.loadURL(`http://127.0.0.1:${port}`);

  // If a deep link arrived before the window was ready, replay it
  mainWindow.webContents.once("did-finish-load", () => {
    if (pendingOAuthSearch) {
      mainWindow.webContents.send("oauth-callback", pendingOAuthSearch);
      pendingOAuthSearch = null;
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const u = new URL(url);
      if (u.protocol === "https:" || u.protocol === "http:") shell.openExternal(url);
    } catch {}
    return { action: "deny" };
  });

  // Block all navigation away from the local app — OAuth now uses system browser
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith(`http://127.0.0.1:${port}`)) event.preventDefault();
  });

  mainWindow.on("closed", () => { mainWindow = null; });
}

app.whenReady().then(start).catch((err) => {
  console.error("FigFeast failed to start:", err);
  app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) start();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
