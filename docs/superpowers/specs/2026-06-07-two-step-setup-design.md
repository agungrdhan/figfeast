# Two-Step Upfront Setup Flow

**Date:** 2026-06-07
**Status:** Approved

## Overview

Replace the standalone onboarding page (currently accessible via logo click) with a two-step upfront flow that every first-time user walks through before reaching the Dashboard. Step 1 is the existing password gate. Step 2 is a new setup card that slides in from the right.

---

## User Flow

### First-time user
1. App loads → Step 1 (password gate)
2. Correct password → Step 1 slides left, Step 2 slides in from right simultaneously
3. User chooses backup folder and completes Figma OAuth
4. "Enter FigFeast" button activates → user clicks → lands on Dashboard
5. `state.onboarded = true` saved to localStorage — setup never shown again

### Returning user
1. App loads → password gate (or auto-unlocked via sessionStorage)
2. `state.onboarded === true` → goes directly to Dashboard
3. No access to the old onboarding page — it is removed

---

## Step 2 — Setup Card

### Layout
Centered card, same visual style as the Step 1 password card (`access-card` class). Not a split/hero layout.

### Contents (top to bottom)
1. **Eyebrow** — "Step 2 of 2" in accent color
2. **Heading** — "Set up your workspace"
3. **Backup destination folder**
   - Label with green checkmark SVG when `state.settings.backupFolderPath` is non-empty
   - Text input (pre-filled from state) + "Choose folder" button (triggers native macOS folder picker via `/api/folders/select`)
4. **Figma access block** — bordered card within the setup card
   - Auto-generates OAuth URL via `window.setTimeout(startFigmaLogin, 0)` on render (only when status is not `connected`, `auth_url_ready`, or `pending_token_exchange`, or when existing URL contains `localhost`)
   - States:
     - Preparing: "Preparing authorization link…"
     - URL ready: "Open Figma OAuth" primary link
     - Pending exchange: "Authorizing with Figma…"
     - Connected: "Connected as [handle]" in green + "Reconnect" secondary button
     - Error: error message in red
5. **"Enter FigFeast" button** — primary, full width
   - Disabled until: `state.settings.backupFolderPath !== "" && state.figmaAuth.status === "connected"`
   - On click: `setState({ onboarded: true })`, `activeView = "dashboard"`, `render()`

### No back button
One-way flow. Once the password is accepted, the user cannot return to Step 1.

---

## Animation

### Technique
Both cards exist in a shared horizontal container. On password success, a CSS class triggers simultaneous translation:
- Step 1 card: `translateX(0)` → `translateX(-100%)`
- Step 2 card: `translateX(100%)` → `translateX(0)`

### Specs
- Duration: 400ms
- Easing: `cubic-bezier(0.4, 0, 0.2, 1)`
- Triggered by adding a class (e.g. `access-transitioning`) to the container after password success
- Double `requestAnimationFrame` to ensure the browser registers initial state before the transition fires

### Re-render guard
Module-level flag `setupAnimationDone`:
- Set to `false` on app init and when `lockWorkspace()` is called
- Set to `true` after the first animation plays
- On subsequent renders of Step 2 (e.g. after folder selection), skip animation and render the card as immediately visible

---

## Removals

| What | Where |
|------|-------|
| `renderOnboarding()` function | `src/main.js` |
| `activeView === "onboarding"` branch in `render()` | `src/main.js` |
| `activeView` initialised to `"onboarding"` | `src/main.js` line 31 |
| `data-action="show-onboarding"` on sidebar brand button | `renderSidebar()` |
| `show-onboarding` handler in `bindEvents()` | `src/main.js` |
| Onboarding-related CSS (`.onboarding`, `.setup-grid` if unused) | `src/styles.css` |

### Logo click after removal
Brand button in sidebar reverts to a non-interactive element (no action). Or navigates to Dashboard — either is acceptable.

---

## Render Function Changes

```
render()
  ├── !accessUnlocked → renderAccessGate() [unchanged]
  ├── accessUnlocked && !state.onboarded → renderSetupFlow() [NEW]
  │     renders both cards in a container, plays animation if !setupAnimationDone
  └── accessUnlocked && state.onboarded → full app shell [unchanged]
```

New function `renderSetupFlow()` renders both Step 1 and Step 2 cards in a horizontal overflow container, then triggers the slide animation.

New function `bindSetupEvents()` handles:
- `[data-action="choose-folder-setting"]` → `chooseFolderSetting()`
- `[data-action="start-figma-login"]` → `startFigmaLogin()`
- `[data-action="dismiss-toast"]` → `dismissToast()`
- `#setup-form` submit → mark onboarded, navigate to dashboard

---

## CSS

```css
.setup-flow { overflow: hidden; position: relative; }
.setup-flow-track {
  display: flex;
  width: 200%;
  transition: transform 400ms cubic-bezier(0.4, 0, 0.2, 1);
}
.setup-flow-track.slide { transform: translateX(-50%); }
.setup-flow-step { width: 50%; }
```

New `.setup-card` class mirrors `.access-card` styles.
