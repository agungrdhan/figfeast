# FigFeast Dashboard Refinement

**Date:** 2026-06-08
**Status:** Approved

## Goal

Refine the existing FigFeast dashboard into a premium local-first desktop web app feel. The primary user emotion after the change: *"My Figma files are safe and I know what needs my attention."*

Design principles carried throughout:
- Backup safety and system status are the primary focus
- Reduce visual noise from too many bordered boxes
- Use clear status language instead of raw internal state names
- Make primary actions obvious
- Feel local-first, secure, and reliable
- Keep the design clean, minimal, and friendly

The structure (Dashboard + Queue + History + Settings + Logs in a sidebar shell) is preserved. This spec covers visual and language refinements only — no new screens, no structural changes.

---

## Section 1 — Dashboard: Page Header + Triage Card + Metrics

### Page header

No changes to the eyebrow (`Dashboard`) or title (`Your local Figma archive`). The header is kept lean — the triage card immediately below carries the weight.

### Triage card (new)

Replaces the five scattered metric cards at the top of the dashboard. A full-width card directly below the page header. Its content is state-driven:

| State | Background | Headline | Sub-line | CTA |
|---|---|---|---|---|
| Files need backup | `#24211f` (dark) | "X files need a backup" | "Last saved [date] · [folder name]" + amber dot | "▶ Start Backup" (gold) |
| All clear | `#f0f4f1` (light green tint) | "All files backed up" | "Last saved [date] · Nothing queued" | "Open folder" (dark, low emphasis) |
| Active backup | `#1a2438` (dark blue) | "[File name]" | "Opening Figma · X more in queue" | "● Live" (blue, disabled) |
| Error / attention | `#2a1a1a` (dark red tint) | "1 file failed last backup" | Specific message e.g. "Folder not found — reconnect drive" | "Review" (red) |

The CTA block sits flush right. When a queue count is non-zero and state is "needs backup", a sub-note below the button reads "X files in queue".

**Implementation note:** `canStartBackup` and `state.currentBackupFileId` determine which state renders. The "all clear" state is when `state.files.length > 0` and all files have `latestStatus === "success"` or no queued/failed files exist.

### Metrics strip (replaces individual metric panels)

A single horizontal strip beneath the triage card. Four metrics in equal-width columns, separated by single `1px` lines. No outer border card — just a subtle `border-radius: 10px` container with `background: #fffdfa`.

| Metric | Label | Value notes |
|---|---|---|
| Tracked | "Tracked" | `state.files.length` |
| Backed up | "Backed up" | Count with `latestStatus === "success"`, green |
| Needs backup | "Needs backup" | Queued + pending count |
| Failed | "Failed" | Red when `> 0` |
| Last saved | "Last saved" | Relative time (`timeAgo`) as sub-label; formatted date as main value |

The "Start Backup Now" button is removed from the metrics strip — it lives exclusively in the triage card.

The "Open Folder" button is removed from the metrics strip — it becomes accessible from the triage card all-clear state.

---

## Section 2 — Dashboard: Figma Discovery Browser

### Section header

- Eyebrow: `"Figma workspace"` (was `"Figma"`)
- Title: `"Files & projects"` (was `"Discovered from your Figma workspace"`)
- Right side: two status badges — `"● Figma connected"` (green) or a warning variant when disconnected; `"X not backed up"` (amber) when untracked files exist

### Carousels

- Remove the heavy `1px` bordered panel wrapper around each carousel — they sit flush, separated only by a `1px` vertical divider between the two columns and a `1px` bottom border separating the carousel strip from the file browser below
- Each file card gains a project name sub-label (third line below name + date)
- Card thumbnails and sizing unchanged from the 128px reduction already applied

### Project panel

- Remove numbered index from each project item — visual clutter, no functional value
- Active project uses `background: #fffdfa` (white) against the panel's `#f0ede7` tonal background — no gold highlight border
- Non-active items use a slightly dimmed name weight (`font-weight: 600` vs `700`)
- "Projects" heading + "Refresh" button retained as-is

### Sort controls

- "Sort files by" label + four buttons replaced with compact pill chips (no borders, just background on active state)
- Chips: `Updated` · `Newest` · `Oldest` — "Reset" removed (clicking an already-active chip effectively resets; alternatively `figmaFileSort = "default"` on second click)
- Right side: `Select` (secondary) + `Add all to queue` (primary) — unchanged behaviour

### File table

- Thumbnail column widened to use the existing `128px` reduction properly: `width: 128px`, `aspect-ratio: 16/9` renders at `~72px` height
- Row number column (`No.`) removed
- Column order: `File` (thumb + name + date) · `Modified` · `Size` · `Action`
- **Action column** — three states:
  - Not backed up: `"Backup now"` (primary/gold) + `"Open in Figma"` (secondary, below)
  - Backed up: `"✓ Backed up"` green badge (non-interactive) + `"Open in Figma"` (secondary)
  - Currently backing up: `"Backing Up…"` (disabled) + `"Open in Figma"` (secondary)
- Row alternates `#fffdfa` / `#faf8f5` — no individual card borders on rows

---

## Section 3 — Sidebar

### Nav items

- Gap between items reduced: `gap: 2px` (was `gap: 8px`)
- Active state: `background: rgba(255,255,255,0.07)`, `color: #f9f5ed` — no border (was `border: 1px solid rgba(230,201,122,0.46)`)
- Inactive state: `color: #8a8078` — muted, not invisible
- "Backup Queue" label shortened to `"Queue"`
- **Status dot** on the Dashboard nav item:
  - Red `#b6413c` when any file has `latestStatus` in `["failed", "manual_action_required", "permission_blocked", "timeout"]`
  - Green `#2a7a52` when `state.files.length > 0` and all files are `"success"`
  - No dot when state is neutral (empty, queued, in-progress)

### Privacy note

- Label: `"Local-only"` in small uppercase above the note body
- Body: `"All data stays on this machine. No cloud upload."`
- Styled as a subtle inset block (`background: rgba(255,255,255,0.03)`) — less border-heavy than the current version

### Bottom tools

- Lock button and theme toggle combined into a single bottom row
- Theme toggle shrinks to `L / D` labels to fit alongside the lock button
- Lock button: text + icon only, no border box

---

## Section 4 — Status Pill Language

All status pills rendered by `statusPill()` use the following mapping. SVG icons are inline 11×11px, `stroke-width: 2.5`, `stroke-linecap: round`, `stroke-linejoin: round`.

| Internal status | Display label | Icon | Color |
|---|---|---|---|
| `success` | Backed up | ✓ checkmark polyline | Green `#2a7a52` |
| `opening` | Opening Figma | ↗ external-link (box with arrow) | Blue `#3a5ea8` |
| `waiting_for_user` | Waiting for sign-in | ⏱ clock circle | Amber `#a06010` |
| `waiting_for_download` / `downloading` | Downloading | ↓ download arrow | Blue `#3a5ea8` |
| `organizing` | Organising | ↓ download arrow (same) | Blue `#3a5ea8` |
| `queued` | In queue | (none) | Muted `#5a5249` |
| `manual_action_required` | Needs attention | ⚠ triangle | Amber `#a96d14` |
| `failed` / `timeout` / `permission_blocked` | Failed | ✕ circle | Red `#b6413c` |
| `skipped` | Skipped | (none) | Neutral `#9b9086` |

**Icon SVG paths:**

- Checkmark: `<polyline points="20 6 9 17 4 12"/>`
- External link (Opening Figma): `<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>`
- Clock: `<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>`
- Download: `<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>`
- Warning: `<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>`
- Fail (circle-x): `<circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>`

---

## Section 5 — Queue View

### Page header

- Eyebrow: `"Backup Queue"`
- Title: dynamically `"X files queued"` (was static `"Run one supervised backup at a time"`)
- Header actions: only `Stop` (danger) + `Start Backup` (primary). Pause + Clear Queue moved:
  - Pause moves into the active backup card (see below)
  - Clear Queue moves to a secondary action accessible when no backup is active

### Active backup card

When `state.currentBackupFileId` is set, render a dark card (`background: #1a2438`) directly below the header:

```
[● pulse dot]  Backing up now
               [File display name]
               [Status sub-line e.g. "Opening Figma · sign in if prompted"]
                                                           [Pause]
```

The existing `renderCurrentProgress()` grid (Current file / Status / Destination / Timeout) is replaced by this card. Status sub-line uses the plain-language status from the pill mapping above.

### File table

- Row number column removed
- Columns: `File` (name + project sub-label) · `Status` · `Actions`
- Actions per row:
  - Active file: `Open` only (Retry/Skip not applicable mid-backup)
  - Queued file: `Skip` + `Remove` (danger)
  - Failed/skipped: `Retry` + `Remove` (danger)

---

## Files Changed

| File | Change |
|---|---|
| `src/main.js` | `renderDashboard()`, `renderSidebar()`, `navButton()`, `statusPill()`, `renderQueue()`, `renderCurrentProgress()`, `renderFigmaDiscovery()`, `renderRecentSection()` |
| `src/styles.css` | Triage card, metrics strip, sidebar nav, status pill, file table, carousel, sort controls, queue active card |

## Out of Scope

- History, Settings, Logs views — follow the same spacing/typography patterns but have no structural changes
- Dark mode token changes — existing dark mode variables are sufficient
- Functional/behaviour changes — all interactions remain identical
- Accessibility — existing `aria-*` attributes and focus styles preserved as-is
