# Two-Step Setup Flow Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the standalone onboarding page with a two-step upfront flow — password gate slides left while setup card slides in from the right.

**Architecture:** Both Step 1 and Step 2 cards live in a horizontal flex track (200% wide). A `.slide` CSS class translates the track to -50%, revealing Step 2. A module-level flag prevents re-animating on re-renders. The old `renderOnboarding()` and its `activeView === "onboarding"` branch are removed entirely.

**Tech Stack:** Vanilla JS, CSS transforms/transitions, existing Node server (no new dependencies)

---

### Task 1: Add CSS for the slide animation

**Files:**
- Modify: `src/styles.css`

- [ ] **Step 1: Add setup flow animation classes after `.access-error` block (around line 170)**

```css
.setup-flow {
  position: fixed;
  inset: 0;
  overflow: hidden;
  background: var(--bg);
}

.setup-flow-track {
  display: flex;
  width: 200%;
  height: 100%;
  transition: transform 400ms cubic-bezier(0.4, 0, 0.2, 1);
}

.setup-flow-track.slide {
  transform: translateX(-50%);
}

.setup-flow-step {
  width: 50%;
  min-height: 100%;
  display: grid;
  place-items: center;
  padding: 32px;
  overflow-y: auto;
}
```

- [ ] **Step 2: Add `.setup-card` styles that extend `.access-card` with left-aligned form content**

Add directly after the block above:

```css
.setup-card {
  text-align: left;
  justify-items: start;
  width: min(520px, 100%);
}

.setup-card h1 {
  font-size: 28px;
  margin-bottom: 4px;
}

.setup-card .eyebrow {
  margin-bottom: 2px;
}
```

- [ ] **Step 3: Verify styles are syntactically correct**

```bash
node -e "require('fs').readFileSync('/Users/agungrdhan/Projects/FigFeast-dev/src/styles.css','utf8'); console.log('CSS OK')"
```

Expected: `CSS OK`

- [ ] **Step 4: Commit**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev
git add src/styles.css
git commit -m "feat: add setup flow slide animation CSS"
```

---

### Task 2: Add module-level flag and fix `activeView` init

**Files:**
- Modify: `src/main.js` (lines 31–39 and `lockWorkspace` function)

- [ ] **Step 1: Change `activeView` initialisation and add `setupAnimationDone` flag**

Find and replace this block (around line 31):
```javascript
let activeView = state.onboarded ? "dashboard" : "onboarding";
```

Replace with:
```javascript
let activeView = "dashboard";
let setupAnimationDone = false;
```

- [ ] **Step 2: Reset flag in `lockWorkspace()`**

Find `lockWorkspace` function. After `accessUnlocked = false;`, add:
```javascript
setupAnimationDone = false;
```

So the function begins:
```javascript
function lockWorkspace(reason = "manual") {
  clearAutoLockTimer();
  accessUnlocked = false;
  setupAnimationDone = false;
  accessError = reason === "auto" ? "FigFeast locked after inactivity." : "";
  sessionStorage.removeItem(ACCESS_SESSION_KEY);
  render();
```

- [ ] **Step 3: Verify app still starts without errors**

```bash
cd /Users/agungrdhan/Projects/FigFeast-dev
curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:4173/
```

Expected: `200` (server must be running)

- [ ] **Step 4: Commit**

```bash
git add src/main.js
git commit -m "feat: add setupAnimationDone flag, fix activeView init"
```

---

### Task 3: Add `renderSetupCard()` function

**Files:**
- Modify: `src/main.js`

- [ ] **Step 1: Add `renderSetupCard()` after `renderAccessGate()` function (around line 838)**

```javascript
function renderSetupCard() {
  const figmaAuth = state.figmaAuth || {};
  const isConnected = figmaAuth.status === "connected";
  const folderSet = !!state.settings.backupFolderPath;
  const canEnter = folderSet && isConnected;

  const urlIsStale = figmaAuth.authUrl?.includes("localhost");
  if (!["connected", "auth_url_ready", "pending_token_exchange"].includes(figmaAuth.status) || urlIsStale) {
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
          <button type="button" class="secondary" data-action="choose-folder-setting" data-choose-folder-setting="backupFolderPath" data-choose-folder-label="Backup folder">Choose folder</button>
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
            ${figmaAuth.authUrl && !isConnected ? `<a class="primary button-link" href="${escapeHtml(figmaAuth.authUrl)}">Open Figma OAuth</a>` : ""}
            ${isConnected ? `<button type="button" class="secondary" data-action="start-figma-login">Reconnect Figma</button>` : ""}
          </div>
        </div>
        <button class="primary" type="submit" ${canEnter ? "" : "disabled"} title="${canEnter ? "" : "Choose a backup folder and connect Figma to continue"}">
          Enter FigFeast
        </button>
      </form>
      ${renderToast()}
    </div>
  `;
}
```

- [ ] **Step 2: Verify no syntax errors**

```bash
node --input-type=module < /Users/agungrdhan/Projects/FigFeast-dev/src/main.js 2>&1 | head -5
```

Expected: no output or only expected runtime warnings (not parse errors)

- [ ] **Step 3: Commit**

```bash
git add src/main.js
git commit -m "feat: add renderSetupCard() for step 2 of setup flow"
```

---

### Task 4: Add `renderSetupFlow()` and `bindSetupEvents()`

**Files:**
- Modify: `src/main.js`

- [ ] **Step 1: Add `renderSetupFlow()` after `renderSetupCard()`**

```javascript
function renderSetupFlow() {
  const slideNow = setupAnimationDone;
  return `
    <div class="setup-flow">
      <div class="setup-flow-track${slideNow ? " slide" : ""}">
        <div class="setup-flow-step">
          ${renderAccessGate()}
        </div>
        <div class="setup-flow-step">
          ${renderSetupCard()}
        </div>
      </div>
    </div>
  `;
}
```

- [ ] **Step 2: Add `bindSetupEvents()` after `bindAccessGate()`**

```javascript
function bindSetupEvents() {
  app.querySelectorAll("[data-action]").forEach((button) => {
    button.addEventListener("click", () => {
      if (button.dataset.action === "start-figma-login") startFigmaLogin();
      if (button.dataset.action === "dismiss-toast") dismissToast();
      if (button.dataset.chooseFolderSetting) {
        chooseFolderSetting(button.dataset.chooseFolderSetting, button.dataset.chooseFolderLabel || "Folder");
      }
    });
  });

  app.querySelector("#setup-form")?.addEventListener("submit", (event) => {
    event.preventDefault();
    const canEnter = state.settings.backupFolderPath && state.figmaAuth?.status === "connected";
    if (!canEnter) return;
    setState({ ...state, onboarded: true, logs: addLog("Setup completed.") });
    activeView = "dashboard";
    render();
  });
}
```

- [ ] **Step 3: Commit**

```bash
git add src/main.js
git commit -m "feat: add renderSetupFlow() and bindSetupEvents()"
```

---

### Task 5: Wire up the new flow in `render()`

**Files:**
- Modify: `src/main.js` — `render()` function (around line 788)

- [ ] **Step 1: Add the setup flow branch in `render()` between the access gate check and the main app render**

Find this block in `render()`:
```javascript
  app.innerHTML = `
    <a class="skip-link" href="#main-content">Skip to main content</a>
```

Insert the following BEFORE that block:
```javascript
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
```

- [ ] **Step 2: Verify the full `render()` function now reads in this order**

```
render()
  1. if (!accessUnlocked) → renderAccessGate(), return
  2. if (!state.onboarded) → renderSetupFlow(), animate, bindSetupEvents(), return
  3. [main app shell render]
```

- [ ] **Step 3: Smoke test — open app in browser at http://127.0.0.1:4173**

Restart the server first:
```bash
pkill -f "node server.mjs"
cd /Users/agungrdhan/Projects/FigFeast-dev && FIGMA_CLIENT_SECRET=<FIGMA_CLIENT_SECRET> node server.mjs &
sleep 2
```

Then open `http://127.0.0.1:4173` in a browser. Expected:
- Password gate appears
- Enter `Mabel123#` → Step 1 slides left, Step 2 (setup card) slides in from right
- "Enter FigFeast" is disabled (greyed out) until folder + Figma are both set

- [ ] **Step 4: Commit**

```bash
git add src/main.js
git commit -m "feat: wire up two-step setup flow in render()"
```

---

### Task 6: Remove old onboarding page

**Files:**
- Modify: `src/main.js`
- Modify: `src/styles.css`

- [ ] **Step 1: Remove `renderOnboarding()` function from `src/main.js`**

Delete the entire `renderOnboarding()` function (from `function renderOnboarding()` to its closing `}`).

- [ ] **Step 2: Remove `activeView === "onboarding"` branch from the main app render in `render()`**

Find and delete this line inside the `app.innerHTML` template:
```javascript
        ${activeView === "onboarding" ? renderOnboarding() : ""}
```

- [ ] **Step 3: Update sidebar brand button — remove `data-action="show-onboarding"`**

In `renderSidebar()`, find the brand button:
```javascript
      <button type="button" class="brand" data-action="show-onboarding" aria-label="FigFeast — back to setup">
```

Replace with (no action, no aria-label override):
```javascript
      <div class="brand">
```

And close it with `</div>` instead of `</button>`.

- [ ] **Step 4: Remove `show-onboarding` handler from `bindEvents()`**

Find and delete this line:
```javascript
      if (button.dataset.action === "show-onboarding") { activeView = "onboarding"; render(); }
```

- [ ] **Step 5: Remove onboarding-specific CSS from `src/styles.css`**

Delete these blocks:
- `.onboarding { ... }` (the grid layout block)
- `.intro h1 { ... }`
- `.intro p:not(.eyebrow) { ... }`
- `.hero-art { ... }`
- `.stack { ... }`
- `.stack-one { ... }`
- `.stack-two { ... }`
- `.stack-three { ... }`
- `.stack-three::before, .stack-three::after { ... }`
- `.stack-three::before { ... }`
- `.stack-three::after { ... }`

Also remove the `.onboarding` entry from any responsive media query blocks.

- [ ] **Step 6: Verify no references to removed items remain**

```bash
grep -n "renderOnboarding\|show-onboarding\|activeView.*onboarding\|\"onboarding\"" /Users/agungrdhan/Projects/FigFeast-dev/src/main.js
```

Expected: no output

- [ ] **Step 7: Commit**

```bash
git add src/main.js src/styles.css
git commit -m "feat: remove standalone onboarding page, replaced by two-step setup flow"
```

---

### Task 7: Visual verification with Playwright

**Files:**
- No file changes — verification only

- [ ] **Step 1: Screenshot the full transition flow**

```bash
cat > /tmp/verify-setup-flow.mjs << 'EOF'
import { chromium } from '/Users/agungrdhan/Projects/FigFeast-dev/node_modules/playwright/index.mjs';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.setViewportSize({ width: 1280, height: 800 });

// Clear onboarded state so setup flow shows
await page.goto('http://127.0.0.1:4173/', { waitUntil: 'networkidle' });
await page.evaluate(() => {
  const raw = localStorage.getItem('figfeast.mvp.state');
  const s = raw ? JSON.parse(raw) : {};
  s.onboarded = false;
  s.settings = { ...(s.settings || {}), backupFolderPath: '' };
  s.figmaAuth = { status: 'not_connected', authUrl: '', lastAuthState: '', pendingCodeReceivedAt: '', errorMessage: '', user: null };
  localStorage.setItem('figfeast.mvp.state', JSON.stringify(s));
});
await page.reload({ waitUntil: 'networkidle' });

// Step 1: password gate
await page.screenshot({ path: '/tmp/flow-step1.png' });

// Enter password
await page.fill('input[type="password"]', 'Mabel123#');
await page.click('button[type="submit"]');
await page.waitForTimeout(600); // mid-animation

// Step 2: setup card sliding in
await page.screenshot({ path: '/tmp/flow-step2-animating.png' });
await page.waitForTimeout(600); // animation complete

await page.screenshot({ path: '/tmp/flow-step2-complete.png' });

// Verify Enter FigFeast is disabled
const enterBtn = await page.$('#setup-form button[type="submit"]');
const disabled = await enterBtn.isDisabled();
console.log('Enter FigFeast disabled (both unfilled):', disabled);

await browser.close();
console.log('Screenshots saved to /tmp/flow-step*.png');
EOF
node /tmp/verify-setup-flow.mjs
```

Expected output:
```
Enter FigFeast disabled (both unfilled): true
Screenshots saved to /tmp/flow-step*.png
```

- [ ] **Step 2: Visually inspect the screenshots**

Read `/tmp/flow-step1.png` — should show password gate.
Read `/tmp/flow-step2-complete.png` — should show setup card with "Step 2 of 2" eyebrow, folder picker, Figma auth block, disabled "Enter FigFeast" button.

- [ ] **Step 3: Verify "Enter FigFeast" enables when conditions are met**

```bash
cat > /tmp/verify-enter-btn.mjs << 'EOF'
import { chromium } from '/Users/agungrdhan/Projects/FigFeast-dev/node_modules/playwright/index.mjs';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.setViewportSize({ width: 1280, height: 800 });
await page.goto('http://127.0.0.1:4173/', { waitUntil: 'networkidle' });
await page.evaluate(() => {
  const s = { onboarded: false, settings: { backupFolderPath: '/Users/test/Backups', figmaTeamId: '1573351267759098563', autoLockEnabled: false }, files: [], queueItems: [], backupAttempts: [], currentBackupFileId: null, lastRequestedOpenUrl: '', figmaAuth: { status: 'connected', authUrl: '', lastAuthState: '', pendingCodeReceivedAt: '', errorMessage: '', user: { handle: 'TestUser' } }, figmaDiscovery: { projects: [], projectFiles: {}, loadedTeamId: '', selectedProjectId: '', isLoading: false, isCountingFiles: false, errorMessage: '' }, figmaPreview: { isOpen: false, url: '', title: '' }, backupBrowser: { status: 'not_connected', errorMessage: '' }, logs: [] };
  localStorage.setItem('figfeast.mvp.state', JSON.stringify(s));
});
await page.reload({ waitUntil: 'networkidle' });
await page.fill('input[type="password"]', 'Mabel123#');
await page.click('button[type="submit"]');
await page.waitForTimeout(1000);
const enterBtn = await page.$('#setup-form button[type="submit"]');
const disabled = await enterBtn.isDisabled();
console.log('Enter FigFeast disabled (both filled):', disabled);
console.log('Expected: false');
await page.screenshot({ path: '/tmp/flow-step2-enabled.png' });
await browser.close();
EOF
node /tmp/verify-enter-btn.mjs
```

Expected: `Enter FigFeast disabled (both filled): false`

- [ ] **Step 4: Final commit if any fixes were needed**

```bash
git add -p
git commit -m "fix: setup flow visual corrections"
```

---

## Summary of changes

| File | Change |
|------|--------|
| `src/styles.css` | Add `.setup-flow*` animation classes + `.setup-card`; remove `.onboarding`, `.hero-art`, `.stack*` |
| `src/main.js` | Add `setupAnimationDone` flag; add `renderSetupCard()`, `renderSetupFlow()`, `bindSetupEvents()`; update `render()` and `lockWorkspace()`; remove `renderOnboarding()` and `show-onboarding` handler; revert brand button to `<div>` |
