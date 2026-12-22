# Electron Wrapper Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wrap the existing FigFeast Node.js server + browser frontend in Electron so it ships as a drag-to-install `.dmg` for macOS.

**Architecture:** The Electron main process (`electron/main.cjs`) loads the secret from `.env`, sets the data directory to `app.getPath('userData')`, dynamically imports `server.mjs` (which starts the HTTP server), polls until the port is ready, then opens a `BrowserWindow` pointing at `http://127.0.0.1:4173`. The existing server and frontend code are unchanged except for two small additions: a `FIGFEAST_DATA_DIR` env-var escape hatch for the session file path, and a `port` export so the main process knows which port to poll.

**Tech Stack:** Electron 33, electron-builder 25, existing Node.js/ESM server, Playwright (system Chrome).

---

## File Map

| Action | Path | Purpose |
|--------|------|---------|
| **Create** | `electron/main.cjs` | Electron main process (CJS so it works with `"type":"module"` in package.json) |
| **Create** | `electron/preload.cjs` | Minimal preload — just disables Node integration in renderer |
| **Create** | `build/entitlements.mac.plist` | macOS entitlements for Hardened Runtime (needed for distribution) |
| **Modify** | `server.mjs` lines 14–21 | Use `FIGFEAST_DATA_DIR` env var for session file; export `port` |
| **Modify** | `package.json` | Add `"main"`, dev/build scripts, electron-builder config, move playwright to devDependencies temporarily |

---

## Task 1: Install Electron dependencies

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Install electron and electron-builder**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev
npm install --save-dev electron@33 electron-builder@25
```

Expected: `node_modules/electron` and `node_modules/electron-builder` appear. `package-lock.json` updated.

- [ ] **Step 2: Verify electron binary works**

```bash
./node_modules/.bin/electron --version
```

Expected output: `v33.x.x`

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: add electron and electron-builder as dev dependencies"
```

---

## Task 2: Patch server.mjs — data dir + port export

The session file is currently written next to `server.mjs` (inside the read-only app bundle when packaged). We move it to `FIGFEAST_DATA_DIR` when that env var is set. We also export `port` so the Electron main can poll the right port without duplicating the constant.

**Files:**
- Modify: `server.mjs` lines 14–22

- [ ] **Step 1: Update root/session path and export port**

Replace lines 14–22 in `server.mjs`:

```js
// Before:
const root = fileURLToPath(new URL(".", import.meta.url));
const host = "127.0.0.1";
const port = 4173;
const clientId = "0vqpSCnvn4AJea0DhwQStl";
const clientSecret = process.env.FIGMA_CLIENT_SECRET || "";
const apiBase = "https://api.figma.com";
const execFileAsync = promisify(execFile);
const figmaSessionPath = join(root, ".figfeast-session.json");
```

```js
// After:
const root = fileURLToPath(new URL(".", import.meta.url));
const dataDir = process.env.FIGFEAST_DATA_DIR || root;
const host = "127.0.0.1";
export const port = 4173;
const clientId = "0vqpSCnvn4AJea0DhwQStl";
const clientSecret = process.env.FIGMA_CLIENT_SECRET || "";
const apiBase = "https://api.figma.com";
const execFileAsync = promisify(execFile);
const figmaSessionPath = join(dataDir, ".figfeast-session.json");
```

- [ ] **Step 2: Verify dev server still starts**

```bash
node --env-file=.env server.mjs &
sleep 2
curl -s http://127.0.0.1:4173/ | head -5
kill %1
```

Expected: HTML output from the app. No errors.

- [ ] **Step 3: Commit**

```bash
git add server.mjs
git commit -m "feat: support FIGFEAST_DATA_DIR env var for session file, export port"
```

---

## Task 3: Create the Electron main process

**Files:**
- Create: `electron/main.cjs`

- [ ] **Step 1: Create `electron/` directory and write `main.cjs`**

```bash
mkdir -p /Users/agungrdhan/Projects/FigFeast-dev/electron
```

Create `/Users/agungrdhan/Projects/FigFeast-dev/electron/main.cjs`:

```js
"use strict";
const { app, BrowserWindow, shell } = require("electron");
const { createConnection } = require("net");
const path = require("path");

// ── Secrets & config ──────────────────────────────────────────────
// Provide FIGMA_CLIENT_SECRET via the environment or a local .env file.
// Never commit the real secret.
if (!process.env.FIGMA_CLIENT_SECRET) {
  console.warn("FIGMA_CLIENT_SECRET is not set. Figma OAuth token exchange will fail until it is provided.");
}

// ── Helpers ───────────────────────────────────────────────────────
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

// ── App lifecycle ─────────────────────────────────────────────────
let mainWindow = null;

async function start() {
  // Point mutable files (session JSON) to user data dir, not app bundle
  process.env.FIGFEAST_DATA_DIR = app.getPath("userData");

  // Dynamic import of ESM server — starts the HTTP server immediately
  const serverPath = path.join(__dirname, "..", "server.mjs");
  const { port } = await import(`file://${serverPath}`);

  await waitForPort(port);

  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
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

  // Open <a target="_blank"> links in the system browser, not Electron
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  mainWindow.on("closed", () => { mainWindow = null; });
}

app.whenReady().then(start).catch((err) => {
  console.error("FigFeast failed to start:", err);
  app.quit();
});

// macOS: re-open window when clicking dock icon with no windows open
app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) start();
});

// Quit when all windows are closed (non-macOS) or explicitly on macOS
app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
```

- [ ] **Step 2: Create `electron/preload.cjs`**

Create `/Users/agungrdhan/Projects/FigFeast-dev/electron/preload.cjs`:

```js
"use strict";
// Minimal preload — keeps contextIsolation happy with no extra surface area
```

- [ ] **Step 3: Commit**

```bash
git add electron/
git commit -m "feat: add Electron main process and preload"
```

---

## Task 4: Wire up package.json for Electron

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Update package.json**

Replace the entire `package.json` with:

```json
{
  "name": "figfeast",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "description": "FigFeast — local-first Figma backup assistant",
  "main": "electron/main.cjs",
  "scripts": {
    "dev": "node --env-file=.env server.mjs",
    "electron": "electron .",
    "build": "electron-builder --mac",
    "test": "node --test"
  },
  "dependencies": {
    "playwright": "^1.60.0"
  },
  "devDependencies": {
    "electron": "^33.0.0",
    "electron-builder": "^25.0.0"
  },
  "build": {
    "appId": "com.figfeast.app",
    "productName": "FigFeast",
    "asar": true,
    "asarUnpack": [
      "node_modules/playwright/**/*",
      "node_modules/playwright-core/**/*"
    ],
    "mac": {
      "category": "public.app-category.productivity",
      "target": [
        { "target": "dmg", "arch": ["arm64", "x64"] }
      ],
      "darkModeSupport": true
    },
    "dmg": {
      "title": "FigFeast",
      "window": { "width": 540, "height": 380 }
    },
    "files": [
      "electron/**/*",
      "src/**/*",
      "public/**/*",
      "index.html",
      "server.mjs",
      "!node_modules/.cache/**/*",
      "!**/.DS_Store"
    ],
    "extraResources": [],
    "electronLanguages": ["en"]
  }
}
```

- [ ] **Step 2: Verify electron can find the main file**

```bash
./node_modules/.bin/electron --version
node -e "const p=require('./package.json'); console.log('main:', p.main)"
```

Expected:
```
v33.x.x
main: electron/main.cjs
```

- [ ] **Step 3: Commit**

```bash
git add package.json
git commit -m "feat: configure package.json for Electron and electron-builder"
```

---

## Task 5: Smoke-test the Electron app in dev mode

**Files:** None (testing only)

- [ ] **Step 1: Kill any existing dev server on port 4173**

```bash
lsof -ti :4173 | xargs kill -9 2>/dev/null; echo "cleared"
```

- [ ] **Step 2: Launch Electron**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev
./node_modules/.bin/electron .
```

Expected: A native macOS window opens titled "FigFeast" showing the app UI. The titlebar is blended (hiddenInset style). No terminal errors about missing modules or port conflicts.

- [ ] **Step 3: Verify session file location**

While the app is open, check that the session file is written to userData, NOT the project directory:

```bash
ls ~/Library/Application\ Support/figfeast/
```

Expected: `.figfeast-session.json` appears there (not in the project root).

- [ ] **Step 4: Verify external links open in browser**

In the running app, click "Open in Figma" on any file. Expected: the link opens in the default browser, not in a new Electron window.

- [ ] **Step 5: Quit the app and confirm clean shutdown**

Quit via Cmd+Q. Expected: terminal returns to prompt cleanly, no zombie Node processes:

```bash
lsof -ti :4173
```

Expected: empty output (port released).

---

## Task 6: Build the .dmg

**Files:** None (build only)

- [ ] **Step 1: Set the Playwright skip-download env var and build**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm run build
```

Expected: `dist/FigFeast-0.1.0.dmg` is created. Build log ends with `✔ Done in Xs`.

> Note: electron-builder downloads the Electron binary (~120 MB) on the first run. This is one-time. Subsequent builds are fast.

- [ ] **Step 2: Verify the DMG mounts and app launches**

```bash
open dist/FigFeast-0.1.0.dmg
```

Expected: A DMG window opens. Drag FigFeast to Applications (or double-click to run directly from the DMG for testing).

- [ ] **Step 3: Right-click → Open to bypass Gatekeeper (first launch only)**

Since the app is not notarized, macOS will show "unidentified developer" on first launch. Right-click the app → Open → Open to proceed. This is a one-time step per machine.

- [ ] **Step 4: Confirm the app works from the installed location**

Launch from `/Applications/FigFeast.app`. Verify:
- App window opens
- Figma connection still works (session persists in `~/Library/Application Support/figfeast/`)
- Backup functionality works (Chrome is required — confirm it's installed)

- [ ] **Step 5: Commit and tag**

```bash
git add dist/.gitkeep 2>/dev/null || true
git commit -m "feat: Electron build working — v0.1.0 dmg"
git tag v0.1.0-electron
```

---

## Known Limitations (document before handing to CEO)

1. **Chrome required** — The backup automation uses system Chrome (`/Applications/Google Chrome.app`). If Chrome is not installed, file backups will fail (Figma OAuth and file browsing still work).

2. **First-launch Gatekeeper prompt** — Right-click → Open required once. After that, normal double-click works.

3. **App is not notarized** — Apple may add a 2–3 second delay on first open while it verifies the binary online. This goes away after first launch.

4. **Auto-updates not implemented** — To update, build a new DMG and replace the app in `/Applications`.
