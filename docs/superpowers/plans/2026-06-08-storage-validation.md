# Storage Validation & Error Handling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Detect full disks and missing/unreachable backup folders before and during backups, surfacing specific, actionable error messages instead of generic failures.

**Architecture:** A pure `validateFolderPath` function (dependency-injected for testability) is extracted into `src/folder-validator.mjs`. The server wires it into a new `POST /api/folders/validate` endpoint. The client calls this endpoint on folder selection and before every backup, storing the result in a module-level `folderWarning` variable that drives a persistent inline warning in the dashboard panel. The backup worker independently maps OS error codes at `mkdir` and `download.saveAs` to friendly `workerError` codes.

**Tech Stack:** Node.js 24 (`node:fs/promises` — `access`, `stat`, `statfs`), Node.js built-in test runner (`node:test`), existing `workerError` helper in `src/backup-worker.mjs`.

---

### Task 1: `validateFolderPath` utility + tests

**Files:**
- Create: `src/folder-validator.mjs`
- Create: `test/folder-validator.test.js`

- [ ] **Step 1: Write failing tests**

Create `test/folder-validator.test.js`:

```js
import test from "node:test";
import assert from "node:assert/strict";
import { validateFolderPath } from "../src/folder-validator.mjs";

const MIN_FREE = 500 * 1024 * 1024;

test("returns ok with freeBytes when folder is healthy", async () => {
  const fsMock = {
    access: async () => {},
    stat: async () => ({ isDirectory: () => true }),
    statfs: async () => ({ bfree: 1000000, bsize: 4096 })
  };
  const result = await validateFolderPath("/some/path", fsMock);
  assert.equal(result.ok, true);
  assert.equal(typeof result.freeBytes, "number");
  assert.ok(result.freeBytes > MIN_FREE);
});

test("returns FOLDER_NOT_FOUND when access throws ENOENT", async () => {
  const err = Object.assign(new Error("no"), { code: "ENOENT" });
  const fsMock = { access: async () => { throw err; } };
  const result = await validateFolderPath("/missing/path", fsMock);
  assert.equal(result.ok, false);
  assert.equal(result.error, "FOLDER_NOT_FOUND");
});

test("returns FOLDER_NOT_WRITABLE when access throws EACCES", async () => {
  const err = Object.assign(new Error("denied"), { code: "EACCES" });
  const fsMock = { access: async () => { throw err; } };
  const result = await validateFolderPath("/locked/path", fsMock);
  assert.equal(result.ok, false);
  assert.equal(result.error, "FOLDER_NOT_WRITABLE");
});

test("returns NOT_A_DIRECTORY when stat says it is not a directory", async () => {
  const fsMock = {
    access: async () => {},
    stat: async () => ({ isDirectory: () => false })
  };
  const result = await validateFolderPath("/some/file.txt", fsMock);
  assert.equal(result.ok, false);
  assert.equal(result.error, "NOT_A_DIRECTORY");
});

test("returns DISK_FULL when free space is below 500 MB", async () => {
  const fsMock = {
    access: async () => {},
    stat: async () => ({ isDirectory: () => true }),
    statfs: async () => ({ bfree: 100, bsize: 4096 })
  };
  const result = await validateFolderPath("/full/disk", fsMock);
  assert.equal(result.ok, false);
  assert.equal(result.error, "DISK_FULL");
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev && node --test test/folder-validator.test.js
```

Expected: All 5 tests fail with `Cannot find module '../src/folder-validator.mjs'`.

- [ ] **Step 3: Implement `src/folder-validator.mjs`**

```js
import { access, stat, statfs } from "node:fs/promises";
import { constants } from "node:fs";

export const MIN_FREE_BYTES = 500 * 1024 * 1024;

export async function validateFolderPath(folderPath, fs = { access, stat, statfs }) {
  try {
    await fs.access(folderPath, constants.W_OK);
  } catch (error) {
    if (error.code === "EACCES") {
      return { ok: false, error: "FOLDER_NOT_WRITABLE", message: "FigFeast can't write here. Check folder permissions." };
    }
    return { ok: false, error: "FOLDER_NOT_FOUND", message: "Folder not found. Reconnect your external drive or choose a new location." };
  }

  const info = await fs.stat(folderPath);
  if (!info.isDirectory()) {
    return { ok: false, error: "NOT_A_DIRECTORY", message: "This path isn't a folder. Choose a valid backup location." };
  }

  const { bfree, bsize } = await fs.statfs(folderPath);
  const freeBytes = bfree * bsize;
  if (freeBytes < MIN_FREE_BYTES) {
    return { ok: false, error: "DISK_FULL", message: "Disk is almost full. Free up space before backing up." };
  }

  return { ok: true, freeBytes };
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev && node --test test/folder-validator.test.js
```

Expected: All 5 tests pass.

- [ ] **Step 5: Run full test suite to check for regressions**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev && npm test
```

Expected: All tests pass.

- [ ] **Step 6: Commit**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev && git add src/folder-validator.mjs test/folder-validator.test.js && git commit -m "feat: add validateFolderPath utility with disk and access checks"
```

---

### Task 2: `/api/folders/validate` server endpoint

**Files:**
- Modify: `server.mjs`

- [ ] **Step 1: Add the import and route handler**

At the top of `server.mjs`, add the import after the existing imports:

```js
import { validateFolderPath } from "./src/folder-validator.mjs";
```

In the main request handler in `server.mjs`, add the new route **before** the existing `/api/folders/select` check:

```js
if (request.url === "/api/folders/validate" && request.method === "POST") {
  await handleFolderValidate(request, response);
  return;
}
```

- [ ] **Step 2: Add the `handleFolderValidate` function**

Add this function after `handleFolderSelect` in `server.mjs`:

```js
async function handleFolderValidate(request, response) {
  const { folderPath } = await readJsonBody(request);
  if (!folderPath || typeof folderPath !== "string") {
    sendJson(response, 400, { error: "INVALID_REQUEST", message: "folderPath is required." });
    return;
  }
  const result = await validateFolderPath(folderPath);
  sendJson(response, 200, result);
}
```

- [ ] **Step 3: Manually verify the endpoint**

With the server running (`npm run dev`), test from a new terminal:

```bash
# Should return ok: true
curl -s -X POST http://127.0.0.1:4173/api/folders/validate \
  -H "Content-Type: application/json" \
  -d "{\"folderPath\": \"$HOME\"}" | node -e "process.stdin|>JSON.parse|>console.log" 2>/dev/null || \
curl -s -X POST http://127.0.0.1:4173/api/folders/validate \
  -H "Content-Type: application/json" \
  -d "{\"folderPath\": \"$HOME\"}"
```

Expected: `{"ok":true,"freeBytes":<number>}`

```bash
# Should return FOLDER_NOT_FOUND
curl -s -X POST http://127.0.0.1:4173/api/folders/validate \
  -H "Content-Type: application/json" \
  -d '{"folderPath": "/nonexistent/path/xyz"}'
```

Expected: `{"ok":false,"error":"FOLDER_NOT_FOUND","message":"Folder not found..."}`

- [ ] **Step 4: Commit**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev && git add server.mjs && git commit -m "feat: add POST /api/folders/validate endpoint"
```

---

### Task 3: Worker OS error mapping

**Files:**
- Modify: `src/backup-worker.mjs`

- [ ] **Step 1: Add the `wrapFsError` helper at the bottom of `backup-worker.mjs`**

Add this function just before `function workerError(code, message)`:

```js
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
```

- [ ] **Step 2: Wrap `mkdir` in `downloadSingleFigmaFile`**

In `downloadSingleFigmaFile`, replace:

```js
await mkdir(destinationFolder, { recursive: true });
```

With:

```js
await mkdir(destinationFolder, { recursive: true }).catch((e) => wrapFsError(e, "mkdir"));
```

- [ ] **Step 3: Wrap `download.saveAs` and add zero-size check**

In `downloadSingleFigmaFile`, replace:

```js
await download.saveAs(finalBackupPath);
const fileStats = await stat(finalBackupPath);
```

With:

```js
await download.saveAs(finalBackupPath).catch((e) => wrapFsError(e, "saveAs"));
const fileStats = await stat(finalBackupPath);
if (fileStats.size === 0) {
  throw workerError("DISK_FULL", "Backup file was saved but appears empty. The disk may have run out of space mid-write.");
}
```

- [ ] **Step 4: Run full test suite**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev && npm test
```

Expected: All tests pass.

- [ ] **Step 5: Commit**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev && git add src/backup-worker.mjs && git commit -m "feat: map ENOSPC/ENOENT/EACCES to friendly errors in backup worker"
```

---

### Task 4: Client — folder warning state and dashboard UI

**Files:**
- Modify: `src/main.js`

- [ ] **Step 1: Add `folderWarning` module variable**

Near the top of `src/main.js`, after the existing module-level `let` declarations (e.g. after `let lastBackupReconcileSignature = ""`), add:

```js
let folderWarning = null;
```

- [ ] **Step 2: Add `validateBackupFolder` client function**

Add this function near `chooseBackupFolder` (around line 1567):

```js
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
```

- [ ] **Step 3: Call `validateBackupFolder` after folder is selected**

In `chooseFolderSetting`, after the `patchState` that saves the folder path, call validation:

Find this block:

```js
    patchState({
      settings: {
        ...state.settings,
        [settingName]: result.folderPath
      },
      logs: addLog(`${label} set to ${result.folderPath}.`, "success")
    });
    if (settingName === "backupFolderPath") await reconcileExistingBackups();
```

Replace with:

```js
    patchState({
      settings: {
        ...state.settings,
        [settingName]: result.folderPath
      },
      logs: addLog(`${label} set to ${result.folderPath}.`, "success")
    });
    if (settingName === "backupFolderPath") {
      await reconcileExistingBackups();
      await validateBackupFolder(result.folderPath);
    }
```

- [ ] **Step 4: Add warning panel to the dashboard "Backup folder" section**

In `renderDashboard`, find:

```js
      <div class="panel">
        <div class="panel-title-row">
          <h2>Backup folder</h2>
          <button type="button" class="secondary" data-action="choose-backup-folder">Choose Folder</button>
        </div>
        <p class="path">${state.settings.backupFolderPath || "No backup folder selected."}</p>
      </div>
```

Replace with:

```js
      <div class="panel">
        <div class="panel-title-row">
          <h2>Backup folder</h2>
          <button type="button" class="secondary" data-action="choose-backup-folder">Choose Folder</button>
        </div>
        <p class="path">${state.settings.backupFolderPath || "No backup folder selected."}</p>
        ${folderWarning ? `
          <div class="folder-warning" role="alert">
            <p>${escapeHtml(folderWarning.message)}</p>
            <button type="button" class="secondary" data-action="choose-backup-folder">Choose Folder</button>
          </div>
        ` : ""}
      </div>
```

- [ ] **Step 5: Add `folder-warning` CSS**

In `src/styles.css`, find `.panel-title-row {` and add before it:

```css
.folder-warning {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  margin-top: 12px;
  padding: 10px 14px;
  border: 1px solid var(--warning);
  border-radius: 10px;
  background: transparent;
}

.folder-warning p {
  margin: 0;
  color: var(--warning);
  font-size: 13px;
}
```

- [ ] **Step 6: Manually verify warning appears**

With the server running, open the app. In the Dashboard, click "Choose Folder" and select a valid folder — warning should not appear. Then temporarily set `backupFolderPath` in localStorage to a non-existent path (`/nonexistent/xyz`) and reload — after validation runs the warning panel should appear with the correct message.

- [ ] **Step 7: Commit**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev && git add src/main.js src/styles.css && git commit -m "feat: show persistent folder warning on dashboard when backup path is invalid"
```

---

### Task 5: Client — pre-backup folder validation

**Files:**
- Modify: `src/main.js`

- [ ] **Step 1: Add pre-backup check to `startNextBackup`**

In `startNextBackup`, find the point just before the `apiPost("/api/backups/single", ...)` call. The current structure is:

```js
  updateFileStatus(file.id, "waiting_for_user", {
    backupMessage: "A separate Figma browser is opening. Sign in there if requested."
  });

  try {
    const result = await apiPost("/api/backups/single", {
```

Replace with:

```js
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

  try {
    const result = await apiPost("/api/backups/single", {
```

- [ ] **Step 2: Run full test suite**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev && npm test
```

Expected: All tests pass.

- [ ] **Step 3: Manually verify pre-backup abort**

With the server running:
1. Add any Figma file to the queue
2. Set `state.settings.backupFolderPath` to `/nonexistent/path` via the Settings form
3. Click "Start Backup"
4. The file should immediately go to `failed` status with message "Folder not found..." — Figma should never open

- [ ] **Step 4: Commit**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev && git add src/main.js && git commit -m "feat: validate backup folder before opening Figma to prevent wasted backup attempts"
```

---

### Task 6: Restart server and smoke test end-to-end

- [ ] **Step 1: Restart server**

```bash
lsof -ti :4173 | xargs kill -9 2>/dev/null; cd /Users/agungrdhan/Projects/FigFeast-dev && npm run dev
```

- [ ] **Step 2: Smoke test — valid folder**

1. Open http://127.0.0.1:4173/
2. Go to Dashboard → Choose Folder → pick your Downloads folder
3. Verify: no warning appears, toast shows "Backup folder set to..."

- [ ] **Step 3: Smoke test — missing folder**

1. In Settings, manually type `/volumes/disconnected-drive/backups` in the backup path field and save
2. Verify: yellow warning panel appears in Dashboard "Backup folder" section
3. Verify: warning says "Folder not found. Reconnect your external drive or choose a new location."

- [ ] **Step 4: Smoke test — pre-backup abort**

1. With the invalid path still set, add a Figma file to the queue
2. Click "Start Backup"
3. Verify: file immediately shows `failed` status with the folder error message — browser does NOT open

- [ ] **Step 5: Final commit check**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev && npm test && git log --oneline -6
```

Expected: All tests pass. 5 commits since baseline visible in log.
