# FigFeast Dashboard Refinement Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Refine the FigFeast dashboard into a premium local-first desktop feel — triage card hero, clean metrics strip, updated status pills with icons, sidebar status dot, discovery browser cleanup, and a simplified queue view.

**Architecture:** All changes are in `src/main.js` (HTML rendering functions) and `src/styles.css` (visual styles). No new files. No behaviour or data-model changes — all state, events, and API calls remain identical.

**Tech Stack:** Vanilla JS, plain CSS, no build step. Run `node server.mjs` and open `http://localhost:3000` to verify changes visually.

---

## File Map

| File | Functions / sections touched |
|---|---|
| `src/main.js` | `statusPill()`, new `STATUS_LABELS`/`STATUS_ICONS` constants, new `getDashboardStatusDot()`, `navButton()`, `renderSidebar()`, new `renderTriageCard()`, new `getActiveStatusLabel()`, `renderDashboard()`, `renderFigmaDiscovery()` (header, sort bar, project list, file table), `renderRecentSection()`, `renderQueue()`, `renderCurrentProgress()` (deleted) |
| `src/styles.css` | `.status` block (lines 1198–1226), `.nav` / `.sidebar` / `.privacy-note` (lines 242–405), new `.triage-card` block, `.metrics` block (lines 553–592) replaced by `.metrics-strip`, `.discovery-carousels` / `.discovery-carousel-panel` (lines 604–617), new `.sort-chip`, `.figma-browser > .panel` project list, `.file-cell` / `.row-actions` (lines 1084–1196), new `.active-backup-card`, `.current` / `.progress-grid` / `.instruction` (lines 980–1006) |

---

## Task 1: Status pill language and icons

**Files:**
- Modify: `src/main.js` — replace `statusPill()` and add constants above it
- Modify: `src/styles.css:1198–1226` — replace `.status` block

- [ ] **Step 1: Replace the `.status` CSS block**

Find and replace the entire block from `.status {` (line 1198) through the closing `}` of `.status.organizing` (line 1226) with:

```css
.status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border-radius: 20px;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
  background: rgba(36, 33, 31, 0.07);
  color: var(--muted);
}

.status--success {
  background: rgba(42, 122, 82, 0.12);
  color: #17634e;
}

.status--opening,
.status--waiting_for_download,
.status--downloading,
.status--organizing {
  background: rgba(47, 81, 146, 0.12);
  color: #2f5192;
}

.status--waiting_for_user {
  background: rgba(169, 109, 20, 0.12);
  color: #a06010;
}

.status--manual_action_required {
  background: rgba(169, 109, 20, 0.12);
  color: #a96d14;
}

.status--failed,
.status--timeout,
.status--permission_blocked {
  background: rgba(182, 65, 60, 0.12);
  color: #9c302b;
}

:root[data-theme="dark"] .status--success {
  background: rgba(42, 122, 82, 0.18);
  color: #5dc48a;
}

:root[data-theme="dark"] .status--opening,
:root[data-theme="dark"] .status--waiting_for_download,
:root[data-theme="dark"] .status--downloading,
:root[data-theme="dark"] .status--organizing {
  background: rgba(66, 103, 178, 0.2);
  color: #7ba4e8;
}

:root[data-theme="dark"] .status--waiting_for_user {
  background: rgba(169, 109, 20, 0.2);
  color: #d4942a;
}

:root[data-theme="dark"] .status--manual_action_required {
  background: rgba(169, 109, 20, 0.2);
  color: #d4942a;
}

:root[data-theme="dark"] .status--failed,
:root[data-theme="dark"] .status--timeout,
:root[data-theme="dark"] .status--permission_blocked {
  background: rgba(182, 65, 60, 0.2);
  color: var(--danger);
}
```

- [ ] **Step 2: Replace `statusPill()` in `src/main.js`**

Find `function statusPill(status)` (line ~2122) and replace the entire function, adding the two constants immediately before it:

```js
const STATUS_LABELS = {
  success:                { label: "Backed up",           icon: "check"    },
  opening:                { label: "Opening Figma",       icon: "external" },
  waiting_for_user:       { label: "Waiting for sign-in", icon: "clock"    },
  waiting_for_download:   { label: "Downloading",         icon: "download" },
  downloading:            { label: "Downloading",         icon: "download" },
  organizing:             { label: "Organising",          icon: "download" },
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
```

- [ ] **Step 3: Start the app and verify pills render correctly**

```bash
node /Users/agungrdhan/Projects/FigFeast-dev/server.mjs &
```

Open http://localhost:3000, navigate to Queue and History. Confirm:
- `success` → green pill with checkmark + "Backed up"
- `queued` → muted pill with no icon + "In queue"
- Any active/opening status → blue pill with correct icon

- [ ] **Step 4: Commit**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev
git add src/main.js src/styles.css
git commit -m "refine: status pill language and icons"
```

---

## Task 2: Sidebar — nav status dot, tighter spacing, compact bottom row

**Files:**
- Modify: `src/main.js` — add `getDashboardStatusDot()`, update `navButton()`, update `renderSidebar()`
- Modify: `src/styles.css` — `.nav`, `.privacy-note`, `.sidebar-lock`, `.theme-toggle`, add `.nav-status-dot`, `.sidebar-bottom`

- [ ] **Step 1: Add CSS for sidebar refinements**

Append to the end of `src/styles.css`:

```css
/* ── Sidebar refinements ── */

.nav-status-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  margin-left: auto;
  flex-shrink: 0;
}

.nav-status-dot--error {
  background: #b6413c;
}

.nav-status-dot--ok {
  background: #3a8a5c;
}

.sidebar-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
```

- [ ] **Step 2: Update existing sidebar CSS**

In `src/styles.css`, make these targeted replacements:

Replace `gap: 8px;` inside `nav {` (line ~292):
```css
nav {
  display: grid;
  gap: 2px;
}
```

Replace the `.nav.active, .nav:hover` border rule (lines ~363–368):
```css
.nav.active,
.nav:hover {
  background: rgba(255, 255, 255, 0.07);
}

.nav.active {
  color: #f9f5ed;
}
```

Replace the `.privacy-note` block (lines ~377–382):
```css
.privacy-note {
  margin-top: auto;
  padding: 11px 12px;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.03);
  font-size: 11px;
  line-height: 1.45;
}

.privacy-note strong {
  display: block;
  font-size: 10px;
  font-weight: 800;
  text-transform: uppercase;
  letter-spacing: 0.07em;
  color: #7a7068;
  margin-bottom: 2px;
}
```

Replace the `.sidebar-lock` block (lines ~384–405):
```css
.sidebar-lock {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: #5a5249;
  font-size: 12px;
  font-weight: 700;
}

.sidebar-lock:hover {
  color: #f9f5ed;
  background: rgba(255, 255, 255, 0.06);
}

.sidebar-lock:focus-visible {
  outline-color: #8fc5ff;
}
```

Replace `.theme-toggle span` label sizes — find `.theme-toggle span` and ensure the two `<span>` children shrink to L/D. The toggle itself stays; only the JS-rendered label text changes (handled in Step 3).

- [ ] **Step 3: Update `getDashboardStatusDot`, `navButton`, `renderSidebar` in `src/main.js`**

Add `getDashboardStatusDot()` immediately before `navButton()` (line ~1175):

```js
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
```

Replace `navButton()`:

```js
function navButton(view, label) {
  const statusDot = view === "dashboard" ? getDashboardStatusDot() : "";
  return `<button type="button" class="nav ${activeView === view ? "active" : ""}" data-view="${view}" ${activeView === view ? `aria-current="page"` : ""}>${navIcon(view)}${label}${statusDot}</button>`;
}
```

Replace `renderSidebar()`:

```js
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
      <div class="privacy-note">
        <strong>Local-only</strong>
        All data stays on this machine. No cloud upload.
      </div>
      <div class="sidebar-bottom">
        <button type="button" class="sidebar-lock" data-action="lock-workspace" aria-label="Lock workspace">
          <svg aria-hidden="true" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="5" y="11" width="14" height="10" rx="2"></rect>
            <path d="M8 11V7a4 4 0 0 1 8 0v4"></path>
          </svg>
          Lock
        </button>
        <button type="button" class="theme-toggle" data-action="toggle-theme" aria-label="Switch to ${state.settings.theme === "dark" ? "light" : "dark"} theme" aria-pressed="${state.settings.theme === "dark"}">
          <span>L</span>
          <span>D</span>
        </button>
      </div>
    </aside>
  `;
}
```

- [ ] **Step 4: Verify in browser**

Reload http://localhost:3000. Confirm:
- Nav items have 2px gap (tighter)
- Active nav item: white text, subtle background, no border
- "Queue" label (not "Backup Queue")
- Privacy note has "LOCAL-ONLY" label above body text
- Lock + L/D toggle share the bottom row

- [ ] **Step 5: Commit**

```bash
git add src/main.js src/styles.css
git commit -m "refine: sidebar nav dot, spacing, compact bottom row"
```

---

## Task 3: Dashboard — triage card and metrics strip

**Files:**
- Modify: `src/main.js` — add `renderTriageCard()`, add `getActiveStatusLabel()`, replace `renderDashboard()`
- Modify: `src/styles.css` — replace `.metrics` / `.metric` block, add `.triage-card` and `.metrics-strip` blocks

- [ ] **Step 1: Add triage card and metrics strip CSS**

Append to `src/styles.css`:

```css
/* ── Triage card ── */

.triage-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding: 18px 22px;
  border-radius: 12px;
  margin-bottom: 14px;
}

.triage-card--needs {
  background: #24211f;
}

.triage-card--ok {
  background: #f0f4f1;
  border: 1px solid #c8ddd1;
}

.triage-card--active {
  background: #1a2438;
}

.triage-card--error {
  background: #2a1a1a;
}

.triage-card__label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.09em;
  margin-bottom: 4px;
}

.triage-card--needs .triage-card__label { color: #9b8f82; }
.triage-card--ok .triage-card__label    { color: #5a8070; }
.triage-card--active .triage-card__label { color: #7a9bb8; }
.triage-card--error .triage-card__label  { color: #b87a7a; }

.triage-card__headline {
  font-size: 17px;
  font-weight: 800;
  margin-bottom: 4px;
}

.triage-card--needs .triage-card__headline  { color: #f5efe6; }
.triage-card--ok .triage-card__headline     { color: #1a3d2a; }
.triage-card--active .triage-card__headline { color: #d0e4f5; }
.triage-card--error .triage-card__headline  { color: #f5d0d0; }

.triage-card__sub {
  font-size: 12px;
  margin: 0;
}

.triage-card--needs .triage-card__sub  { color: #7a7068; }
.triage-card--ok .triage-card__sub     { color: #7a9084; }
.triage-card--active .triage-card__sub { color: #5a7a9b; }
.triage-card--error .triage-card__sub  { color: #8a5a5a; }

.triage-card__cta {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: 6px;
  flex-shrink: 0;
}

.triage-card__btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 10px 18px;
  border-radius: 9px;
  font-size: 14px;
  font-weight: 800;
  border: none;
  cursor: pointer;
  white-space: nowrap;
}

.triage-card__btn--primary {
  background: #e6c97a;
  color: #24211f;
}

.triage-card__btn--primary:not(:disabled):hover {
  background: #f1d98f;
}

.triage-card__btn--primary:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.triage-card__btn--quiet {
  background: #24211f;
  color: #e6c97a;
  opacity: 0.7;
}

.triage-card__btn--error {
  background: #b6413c;
  color: #fff;
}

.triage-card__btn--error:hover {
  background: #c9524d;
}

.triage-card__live-badge {
  padding: 8px 14px;
  border-radius: 9px;
  font-size: 13px;
  font-weight: 800;
  background: rgba(255, 255, 255, 0.08);
  color: #7aa8d0;
  border: 1px solid rgba(255, 255, 255, 0.12);
}

.triage-card__queue-note {
  font-size: 11px;
  color: #6b6259;
  margin: 0;
}

/* ── Metrics strip ── */

.metrics-strip {
  display: flex;
  border: 1px solid var(--line);
  border-radius: 10px;
  overflow: hidden;
  background: var(--surface);
  margin-bottom: 28px;
}

.metrics-strip__item {
  flex: 1;
  padding: 16px 18px;
  border-right: 1px solid var(--line);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.metrics-strip__item:last-child {
  border-right: none;
}

.metrics-strip__label {
  font-size: 12px;
  color: var(--muted);
}

.metrics-strip__value {
  display: block;
  font-size: 28px;
  font-weight: 800;
  line-height: 1;
  margin-top: 4px;
  color: var(--ink);
}

.metrics-strip__value--green { color: #17634e; }
.metrics-strip__value--red   { color: #9c302b; }

.metrics-strip__value--date {
  font-size: 18px;
  margin-top: 6px;
}

.metrics-strip__sub {
  font-size: 11px;
  color: var(--muted);
  margin-top: 2px;
}

:root[data-theme="dark"] .metrics-strip__value--green { color: #5dc48a; }
:root[data-theme="dark"] .metrics-strip__value--red   { color: var(--danger); }
```

- [ ] **Step 2: Hide old `.metrics` and `.metric` styles**

In `src/styles.css`, find the `.metrics {` block (line ~553) and the `.metric` blocks (lines ~560–592). Add a comment and zero them out by wrapping in a `/* legacy — replaced by .metrics-strip */` comment block, or simply delete those lines. They are no longer used after Step 3.

Replace the entire block from `.metrics {` through `.metric--last-backup button, .metric--pending button { }` with:

```css
/* legacy metric cards — replaced by .triage-card and .metrics-strip */
```

- [ ] **Step 3: Add `getActiveStatusLabel()` and `renderTriageCard()` to `src/main.js`**

Add these two functions immediately before `renderDashboard()` (line ~1179):

```js
function getActiveStatusLabel(status) {
  const map = {
    opening: "Opening Figma",
    waiting_for_user: "Waiting for sign-in",
    waiting_for_download: "Downloading",
    downloading: "Downloading",
    organizing: "Organising"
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
    ["queued", "opening", "waiting_for_user", "waiting_for_download", "downloading"].includes(f.latestStatus)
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
          ${state.settings.backupFolderPath ? `<button type="button" class="triage-card__btn triage-card__btn--quiet" data-action="open-backup-folder">Open folder</button>` : ""}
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
```

- [ ] **Step 4: Replace `renderDashboard()`**

```js
function renderDashboard() {
  const successful = state.files.filter((f) => f.latestStatus === "success").length;
  const failed = state.files.filter((f) =>
    ["failed", "timeout", "permission_blocked", "manual_action_required"].includes(f.latestStatus)
  ).length;
  const pending = state.files.filter((f) =>
    ["queued", "opening", "waiting_for_user", "waiting_for_download", "downloading"].includes(f.latestStatus)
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
```

- [ ] **Step 5: Verify in browser**

Reload. On Dashboard, confirm:
- Dark triage card shows "X files need a backup" + gold "Start Backup" button
- Metrics strip is a clean horizontal row of 5 numbers (no individual card borders)
- No old bordered metric cards remain

- [ ] **Step 6: Commit**

```bash
git add src/main.js src/styles.css
git commit -m "refine: dashboard triage card and metrics strip"
```

---

## Task 4: Figma discovery — section header, carousels, sort chips, project panel

**Files:**
- Modify: `src/main.js` — `renderFigmaDiscovery()` (header + project list + sort bar), `renderRecentSection()` (remove `.panel` class)
- Modify: `src/styles.css` — `.discovery-carousels`, `.discovery-carousel-panel`, add `.sort-chip`, update `.project-item`/`.project-index`

- [ ] **Step 1: Update carousel CSS**

In `src/styles.css`, replace the `.discovery-carousels {` block (lines ~604–617):

```css
.discovery-carousels {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  margin-bottom: 16px;
  border: 1px solid var(--line);
  border-radius: 12px;
  overflow: hidden;
  background: var(--surface);
}

.discovery-carousel-panel {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 18px;
  min-height: 0;
}

.discovery-carousel-panel + .discovery-carousel-panel {
  border-left: 1px solid var(--line);
}
```

- [ ] **Step 2: Add sort chip CSS**

Append to `src/styles.css`:

```css
/* ── Sort chips ── */

.sort-chip {
  padding: 5px 12px;
  border: none;
  border-radius: 20px;
  background: transparent;
  color: var(--muted);
  font-size: 13px;
  font-weight: 700;
  cursor: pointer;
  transition: background 100ms ease, color 100ms ease;
  min-height: unset;
}

.sort-chip:hover {
  background: var(--button-subtle-hover);
  color: var(--ink);
}

.sort-chip--active {
  background: rgba(36, 33, 31, 0.08);
  color: var(--ink);
}

:root[data-theme="dark"] .sort-chip--active {
  background: rgba(255, 255, 255, 0.1);
}

/* ── Discovery section header ── */

.discovery-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 16px;
}

.discovery-header h2 {
  margin-bottom: 0;
}

.discovery-header__badges {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
  padding-top: 4px;
}

.discovery-badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 20px;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}

.discovery-badge--ok {
  background: rgba(42, 122, 82, 0.1);
  color: #17634e;
}

.discovery-badge--warn {
  background: rgba(169, 109, 20, 0.1);
  color: #a96d14;
}

:root[data-theme="dark"] .discovery-badge--ok {
  background: rgba(42, 122, 82, 0.18);
  color: #5dc48a;
}

:root[data-theme="dark"] .discovery-badge--warn {
  background: rgba(169, 109, 20, 0.18);
  color: #d4942a;
}
```

- [ ] **Step 3: Update `renderRecentSection()` — remove `.panel` class**

Find `renderRecentSection()` (line ~2163). Change:
```js
return `
  <div class="panel discovery-carousel-panel">
```
to:
```js
return `
  <div class="discovery-carousel-panel">
```

- [ ] **Step 4: Update `renderFigmaDiscovery()` — section header**

Find the `return `` \`` block inside `renderFigmaDiscovery()` (line ~1799). Replace the opening section header:

```js
// OLD:
return `
  <section class="page-head">
    <div>
      <p class="eyebrow">Figma</p>
      <h1>Discovered from your Figma workspace</h1>
    </div>
  </section>
```

```js
// NEW:
const notBackedUp = state.files.filter((f) =>
  !["success", "queued", "opening", "waiting_for_user", "waiting_for_download", "downloading", "organizing"].includes(f.latestStatus) &&
  f.latestStatus
).length;

return `
  <div class="discovery-header">
    <div>
      <p class="eyebrow">Figma workspace</p>
      <h2>Files &amp; projects</h2>
    </div>
    <div class="discovery-header__badges">
      <span class="discovery-badge ${figmaAuth.status === "connected" ? "discovery-badge--ok" : "discovery-badge--warn"}">
        ${figmaAuth.status === "connected" ? "● Figma connected" : "○ Figma disconnected"}
      </span>
      ${notBackedUp > 0 ? `<span class="discovery-badge discovery-badge--warn">${notBackedUp} not backed up</span>` : ""}
    </div>
  </div>
```

- [ ] **Step 5: Update sort controls to pill chips**

Find the `<section class="file-sort-controls"` block (line ~1844) inside `renderFigmaDiscovery()`. Replace it:

```js
<section class="file-sort-controls" aria-label="File sort controls">
  <div class="file-sort-left">
    <button type="button" class="sort-chip ${figmaFileSort === "updated-desc" ? "sort-chip--active" : ""}" data-action="sort-figma-files" data-sort-value="updated-desc" aria-pressed="${figmaFileSort === "updated-desc"}">Updated</button>
    <button type="button" class="sort-chip ${figmaFileSort === "created-desc" ? "sort-chip--active" : ""}" data-action="sort-figma-files" data-sort-value="created-desc" aria-pressed="${figmaFileSort === "created-desc"}">Newest</button>
    <button type="button" class="sort-chip ${figmaFileSort === "created-asc" ? "sort-chip--active" : ""}" data-action="sort-figma-files" data-sort-value="created-asc" aria-pressed="${figmaFileSort === "created-asc"}">Oldest</button>
  </div>
  ${selectedProject && sortedSelectedFiles.length ? `
  <div class="file-sort-right">
    <button type="button" class="secondary ${figmaSelectMode ? "active" : ""}" data-action="toggle-figma-select-mode">
      ${figmaSelectMode ? "Cancel" : "Select"}
    </button>
    <button type="button" class="primary" data-action="queue-figma-selection" data-project-id="${selectedProject.id}">
      ${figmaSelectMode && figmaSelectedFileKeys.size > 0
        ? `Add ${figmaSelectedFileKeys.size} to Queue`
        : "Add all to queue"}
    </button>
  </div>` : ""}
</section>
```

- [ ] **Step 6: Remove project index numbers from project list**

Find the `projects.map((project, index)` call inside `renderFigmaDiscovery()` (line ~1832). Change it to `projects.map((project)` and remove the `<span class="project-index">` line:

```js
// OLD:
${projects.map((project, index) => `
  <button ... >
    <span class="project-index">${index + 1}</span>
    <span class="project-copy">
      ...
    </span>
  </button>
`).join("")}

// NEW:
${projects.map((project) => `
  <button type="button" class="project-item ${project.id === discovery.selectedProjectId ? "active" : ""}" data-load-project-files="${project.id}" aria-pressed="${project.id === discovery.selectedProjectId}">
    <span class="project-copy">
      <strong>${escapeHtml(project.name)}</strong>
      <span>${Array.isArray(discovery.projectFiles?.[project.id]) ? `${discovery.projectFiles[project.id].length} files` : "Counting..."}</span>
    </span>
  </button>
`).join("")}
```

- [ ] **Step 7: Verify in browser**

Reload → Dashboard. Confirm:
- Carousels share one combined bordered container with a vertical divider between them; no individual panel borders
- "Figma workspace" / "Files & projects" section heading with status badges
- Sort controls are compact pill chips, not full secondary buttons
- Project list has no index numbers

- [ ] **Step 8: Commit**

```bash
git add src/main.js src/styles.css
git commit -m "refine: discovery section header, carousels, sort chips, project panel"
```

---

## Task 5: Figma discovery — file table action column

**Files:**
- Modify: `src/main.js` — file table `<tbody>` rows inside `renderFigmaDiscovery()`
- Modify: `src/styles.css` — `.row-actions`, add `.row-actions--col`, `.file-backed-badge`

- [ ] **Step 1: Add stacked action column CSS**

Append to `src/styles.css`:

```css
/* ── File table action column ── */

.row-actions--col {
  flex-direction: column;
  gap: 4px;
  align-items: flex-end;
}

.file-backed-badge {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 20px;
  font-size: 12px;
  font-weight: 700;
  background: rgba(42, 122, 82, 0.1);
  color: #17634e;
  white-space: nowrap;
}

:root[data-theme="dark"] .file-backed-badge {
  background: rgba(42, 122, 82, 0.18);
  color: #5dc48a;
}
```

- [ ] **Step 2: Remove `No.` column from table header and update action header**

Find the `<thead>` of the Figma file table inside `renderFigmaDiscovery()` (line ~1866):

```js
// OLD:
<tr>
  ${figmaSelectMode ? `<th class="col-check">...</th>` : ""}
  <th>No.</th><th>File</th><th>Last modified</th><th>Size</th><th>Action</th>
</tr>

// NEW:
<tr>
  ${figmaSelectMode ? `<th class="col-check"><input type="checkbox" aria-label="Select all files in ${escapeHtml(selectedProject?.name || "project")}" data-figma-select-all="${selectedProject?.id}" ${sortedSelectedFiles.length && sortedSelectedFiles.every(f => figmaSelectedFileKeys.has(f.key)) ? "checked" : ""} /></th>` : ""}
  <th>File</th><th>Last modified</th><th>Size</th><th>Action</th>
</tr>
```

- [ ] **Step 3: Update each file row — remove `<td class="row-number">`, update action column**

Find the `sortedSelectedFiles.map((file, index)` loop (line ~1873) and replace the row template:

```js
${sortedSelectedFiles.map((file, index) => {
  const trackedRecord = state.files.find((r) => r.fileKey === file.key);
  const isBackedUp = trackedRecord?.latestStatus === "success";
  const isBackingUp = activeBackup?.fileKey === file.key;
  const backupBtnDisabled = Boolean(state.currentBackupFileId);

  return `
    <tr class="${figmaSelectMode && figmaSelectedFileKeys.has(file.key) ? "row-selected" : ""}">
      ${figmaSelectMode ? `<td class="col-check"><input type="checkbox" data-figma-select-file="${escapeHtml(file.key)}" ${figmaSelectedFileKeys.has(file.key) ? "checked" : ""} /></td>` : ""}
      <td>
        <div class="file-cell">
          ${renderFigmaThumbnail(file)}
          <span>${escapeHtml(file.name || "Untitled")}</span>
        </div>
      </td>
      <td>${formatDate(file.last_modified)}</td>
      <td class="col-size">${fileSizeByKey.has(file.key) ? formatFileSize(fileSizeByKey.get(file.key)) : "—"}</td>
      <td>
        <div class="row-actions row-actions--col">
          ${isBackingUp
            ? `<button type="button" class="primary action-backup" disabled>Backing up…</button>`
            : isBackedUp
            ? `<span class="file-backed-badge">${STATUS_ICONS.check}Backed up</span>`
            : `<button type="button" class="primary action-backup" data-project-id="${selectedProject.id}" data-backup-figma-file="${escapeHtml(file.key)}" ${backupBtnDisabled ? "disabled" : ""}>Backup now</button>`}
          <button type="button" class="secondary action-open" aria-label="Open ${escapeHtml(file.name || "Untitled")} in Figma" data-open-figma-preview="${escapeHtml(buildFigmaFileUrl(file))}" data-preview-title="${escapeHtml(file.name || "Untitled")}">Open in Figma</button>
        </div>
      </td>
    </tr>
  `;
}).join("")}
```

- [ ] **Step 4: Update empty state colspan**

The `colspan` in the empty `<td>` falls back. Change from `5` to `4` (or `5` if select mode), matching the new column count:

```js
// OLD:
<td colspan="${figmaSelectMode ? 6 : 5}" class="empty">...</td>

// NEW:
<td colspan="${figmaSelectMode ? 5 : 4}" class="empty">...</td>
```

- [ ] **Step 5: Verify in browser**

In Discovery browser, confirm:
- No row number column
- Backed-up files show a green "✓ Backed up" badge (not a button)
- Not-backed-up files show a gold "Backup now" button
- "Open in Figma" is below the primary action, smaller

- [ ] **Step 6: Commit**

```bash
git add src/main.js src/styles.css
git commit -m "refine: discovery file table action column and remove row numbers"
```

---

## Task 6: Queue view — dynamic header, active backup card, simplified table

**Files:**
- Modify: `src/main.js` — `renderQueue()`, delete body of `renderCurrentProgress()`
- Modify: `src/styles.css` — add `.active-backup-card`, remove `.current` / `.progress-grid` / `.instruction` from queue

- [ ] **Step 1: Add active backup card CSS**

Append to `src/styles.css`:

```css
/* ── Active backup card (queue view) ── */

.active-backup-card {
  display: flex;
  align-items: center;
  gap: 18px;
  padding: 16px 20px;
  border-radius: 12px;
  background: #1a2438;
  margin-bottom: 16px;
}

.active-backup-card__pulse {
  width: 10px;
  height: 10px;
  border-radius: 50%;
  background: #4a90d9;
  flex-shrink: 0;
  box-shadow: 0 0 0 3px rgba(74, 144, 217, 0.2);
}

.active-backup-card__label {
  font-size: 11px;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.09em;
  color: #7a9bb8;
  margin-bottom: 3px;
}

.active-backup-card__name {
  font-size: 15px;
  font-weight: 800;
  color: #d0e4f5;
  margin-bottom: 3px;
}

.active-backup-card__status {
  font-size: 12px;
  color: #5a7a9b;
  margin: 0;
}

.active-backup-card__pause {
  margin-left: auto;
  padding: 7px 14px;
  border-radius: 7px;
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #7aa8d0;
  font-size: 13px;
  font-weight: 700;
  flex-shrink: 0;
  cursor: pointer;
}

.active-backup-card__pause:hover {
  background: rgba(255, 255, 255, 0.12);
}

/* Queue file cell */
.queue-file-name {
  font-size: 14px;
  font-weight: 700;
  color: var(--ink);
}

.queue-file-proj {
  display: block;
  font-size: 12px;
  color: var(--muted);
  margin-top: 2px;
}
```

- [ ] **Step 2: Replace `renderQueue()`**

```js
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
        <button type="button" class="secondary danger" data-action="clear-queue" ${hasQueueItems && !hasActiveBackup ? "" : `disabled title="${clearTitle}"`}>Clear Queue</button>
        <button type="button" class="primary" data-action="start-next" ${canStartBackup ? "" : `disabled title="${startTitle}"`}>
          <svg aria-hidden="true" width="12" height="12" viewBox="0 0 12 12" fill="currentColor" style="margin-right:4px"><polygon points="2,1 10,6 2,11"/></svg>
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
```

- [ ] **Step 3: Remove `renderCurrentProgress()` body**

The function is no longer called. Replace the entire `renderCurrentProgress()` function body (lines ~1313–1339) with a no-op stub so the code doesn't error if anything still references it:

```js
function renderCurrentProgress() {
  return "";
}
```

- [ ] **Step 4: Verify in browser**

Navigate to Queue. Confirm:
- Page title shows `"X files queued"` dynamically
- Pause button is gone from the header
- When a backup is active, the dark blue card appears with the pulsing dot and file name
- The file table shows File / Status / Actions columns only (no No., Type, Last backup, Count, Latest backup)

- [ ] **Step 5: Commit**

```bash
git add src/main.js src/styles.css
git commit -m "refine: queue view active backup card and simplified table"
```

---

## Self-Review Checklist (run before handing off)

- [ ] All 5 triage card states render without JS errors (`needs`, `ok`, `active`, `error`, empty state)
- [ ] Status pills render correctly for every status value in `STATUS_LABELS` — open Queue/History to verify
- [ ] Sidebar nav status dot appears red when a file has `latestStatus === "failed"`, green when all are `"success"`
- [ ] Sort chip "Updated" triggers sort by `last_modified` desc (same as old "Recently Updated" button)
- [ ] `renderCurrentProgress()` is no longer called from anywhere — search `renderCurrentProgress` in main.js to confirm only the stub definition remains
- [ ] Dark mode: reload with dark theme toggled — triage card, metrics, pills, badges all render with correct dark values
- [ ] No regressions in Settings, History, or Logs views

---

## Done

All 6 tasks produce working, visually verifiable changes. Each commit can be individually reverted if needed.
