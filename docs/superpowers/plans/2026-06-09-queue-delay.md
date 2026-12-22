# Queue Delay Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a randomized inter-backup delay (Off / Cautious / Stealth) with a live countdown card and a Settings control.

**Architecture:** `queueDelayMode` is stored in `DEFAULT_SETTINGS`. `scheduleNextQueuedBackup()` reads it via `getQueueDelay()` and drives two module-level variables (`queueCountdownEndsAt`, `queueCountdownTicker`) that the render functions read to show a live countdown card. No new files — all changes are in `src/storage.js` and `src/main.js`.

**Tech Stack:** Vanilla JS (ES modules), Node.js built-in test runner for the storage default check.

---

## Task 1: Add `queueDelayMode` to DEFAULT_SETTINGS

**Files:**
- Modify: `src/storage.js`

- [ ] **Step 1: Add the new key**

In `src/storage.js`, update `DEFAULT_SETTINGS`:

```js
export const DEFAULT_SETTINGS = {
  backupFolderPath: "",
  downloadsFolderPath: "",
  preferredBrowser: "system",
  perFileTimeoutMinutes: 10,
  autoOpenNextFile: true,
  keepOriginalDownloadedFile: false,
  autoLockEnabled: true,
  autoLockMinutes: 5,
  theme: "system",
  figmaRedirectUri: "",
  figmaTeamId: "1573351267759098563",
  queueDelayMode: "off"
};
```

- [ ] **Step 2: Verify the default loads correctly**

Open browser console on the running app and run:

```js
JSON.parse(localStorage.getItem("figfeast.mvp.state"))?.settings?.queueDelayMode
// If null/undefined that's fine — loadState() merges DEFAULT_SETTINGS so new keys
// appear automatically. Clear localStorage and reload to see the default:
localStorage.clear(); location.reload();
// Then: JSON.parse(localStorage.getItem("figfeast.mvp.state"))?.settings?.queueDelayMode
// Expected: "off"
```

- [ ] **Step 3: Commit**

```bash
git add src/storage.js
git commit -m "feat: add queueDelayMode to DEFAULT_SETTINGS"
```

---

## Task 2: Add `QUEUE_DELAY_OPTIONS`, `getQueueDelay()`, and update `scheduleNextQueuedBackup()`

**Files:**
- Modify: `src/main.js`

- [ ] **Step 1: Add `QUEUE_DELAY_OPTIONS` constant**

Near the top of `src/main.js`, alongside `AUTO_LOCK_OPTIONS` (around line 24), add:

```js
const QUEUE_DELAY_OPTIONS = [
  { label: "Off",               value: "off"      },
  { label: "Cautious (30–50s)", value: "cautious" },
  { label: "Stealth (60–120s)", value: "stealth"  }
];
```

- [ ] **Step 2: Add countdown module-level variables**

After the `let toastTimer = null;` line (around line 60), add:

```js
let queueCountdownEndsAt = null;
let queueCountdownTicker = null;
```

- [ ] **Step 3: Add `getQueueDelay()` function**

Add this function just above `scheduleNextQueuedBackup()` (around line 268):

```js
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
```

- [ ] **Step 4: Update `scheduleNextQueuedBackup()`**

Replace the existing function:

```js
function scheduleNextQueuedBackup() {
  if (!queueRunActive) return;
  const delayMs = getQueueDelay();
  if (delayMs > 2000) {
    const seconds = Math.round(delayMs / 1000);
    patchState({ logs: addLog(`Waiting ${seconds}s before next backup.`) });
    queueCountdownEndsAt = new Date(Date.now() + delayMs);
    queueCountdownTicker = window.setInterval(render, 1000);
    window.setTimeout(() => {
      window.clearInterval(queueCountdownTicker);
      queueCountdownTicker = null;
      queueCountdownEndsAt = null;
      if (queueRunActive && !state.currentBackupFileId) startNextBackup();
    }, delayMs);
  } else {
    window.setTimeout(() => {
      if (queueRunActive && !state.currentBackupFileId) startNextBackup();
    }, delayMs);
  }
}
```

- [ ] **Step 5: Clear countdown in `stopBackupQueue()`**

In `stopBackupQueue()`, after `queueRunActive = false;` (around line 285), add:

```js
  if (queueCountdownTicker) {
    window.clearInterval(queueCountdownTicker);
    queueCountdownTicker = null;
  }
  queueCountdownEndsAt = null;
```

- [ ] **Step 6: Manual verification**

In Settings, set Delay to "Cautious". Add 2+ files to queue and start a backup run. After the first file completes, open the browser console and check:

```
// Logs panel should show "Waiting Xs before next backup."
// queueCountdownEndsAt should be a future Date (check via debugger or add a temp log)
```

- [ ] **Step 7: Commit**

```bash
git add src/main.js
git commit -m "feat: add getQueueDelay and countdown scheduling"
```

---

## Task 3: Active Backup Card — Countdown State

**Files:**
- Modify: `src/main.js`

- [ ] **Step 1: Update the active backup card render**

Find the active backup card template (around line 1454). The current code is:

```js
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
    ` : ""}
```

Replace with:

```js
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
      <div class="active-backup-card" aria-live="polite">
        <div class="active-backup-card__pulse active-backup-card__pulse--waiting"></div>
        <div>
          <p class="active-backup-card__label">Queue paused</p>
          <p class="active-backup-card__status">Next backup in ${Math.max(0, Math.ceil((queueCountdownEndsAt - Date.now()) / 1000))}s…</p>
        </div>
        <button type="button" class="active-backup-card__pause" data-action="stop-queue">Stop Queue</button>
      </div>
    ` : ""}
```

- [ ] **Step 2: Wire up the `stop-queue` action**

Find the `bindEvents` event handler block that handles `data-action` buttons (around line 1630). Add alongside the existing `stop` or `pause` handlers:

```js
      if (button.dataset.action === "stop-queue") { stopBackupQueue(); }
```

- [ ] **Step 3: Manual verification**

With Delay set to "Cautious" and 2+ files queued:
- Start the queue
- After the first backup completes, the card should switch to "Queue paused / Next backup in Xs…"
- The countdown should tick down every second
- Clicking "Stop Queue" should clear the card immediately

- [ ] **Step 4: Commit**

```bash
git add src/main.js
git commit -m "feat: show countdown state in active backup card"
```

---

## Task 4: Settings UI — Queue Behavior Section

**Files:**
- Modify: `src/main.js`

- [ ] **Step 1: Add the section to `renderSettings()`**

In `renderSettings()`, the current structure starts with "Backup folders" then "Privacy lock". Insert the new section between them:

```js
      <section class="settings-section settings-section-folders">
        ...
      </section>
      <section class="settings-section settings-section-queue">
        <h2>Queue behavior</h2>
        ${selectField("queueDelayMode", "Delay between backups", QUEUE_DELAY_OPTIONS)}
        <p class="muted">A randomized pause between queue items reduces the chance of automated-use detection by Figma.</p>
      </section>
      <section class="settings-section settings-section-lock">
        ...
      </section>
```

- [ ] **Step 2: Add `queueDelayMode` to `readSettingsForm()`**

In `readSettingsForm()`, add the new field to the returned object:

```js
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
    autoLockEnabled: data.get("autoLockEnabled") === "on",
    autoLockMinutes: Number(data.get("autoLockMinutes") || 5),
    autoOpenNextFile: Boolean(state.settings.autoOpenNextFile),
    keepOriginalDownloadedFile: Boolean(state.settings.keepOriginalDownloadedFile),
    theme: state.settings.theme === "dark" ? "dark" : "light",
    queueDelayMode: data.get("queueDelayMode") || "off"
  };
}
```

- [ ] **Step 3: Manual verification**

- Open Settings → confirm "Queue behavior" section appears with the dropdown
- Change to "Stealth", click Save Settings
- Confirm the value persists after page reload:
  ```js
  JSON.parse(localStorage.getItem("figfeast.mvp.state"))?.settings?.queueDelayMode
  // Expected: "stealth"
  ```

- [ ] **Step 4: Final commit**

```bash
git add src/main.js
git commit -m "feat: add queue delay settings UI"
```
