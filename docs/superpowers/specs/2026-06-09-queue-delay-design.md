# Queue Delay — Design Spec
_Date: 2026-06-09_

## Goal

Add a randomized inter-backup delay to the download queue to reduce the chance of automated-use detection by Figma, with a user-facing mode selector in Settings and a live countdown in the active backup card.

---

## Settings & Delay Logic

### New setting key
`queueDelayMode` added to `DEFAULT_SETTINGS` in `src/storage.js`.

Default value: `"off"`.

### Delay modes

| Mode | Range | Jitter |
|---|---|---|
| `"off"` | 800ms (current behavior) | none |
| `"cautious"` | 30–50s | ±15% |
| `"stealth"` | 60–120s | ±25% |

### `getQueueDelay()` — new function in `src/main.js`

- Reads `state.settings.queueDelayMode`
- For `"off"`: returns `800`
- For other modes: picks a uniformly random base in range, then applies jitter: `base * (1 + (Math.random() - 0.5) * 2 * jitterFraction)`
- Returns delay in milliseconds

### `scheduleNextQueuedBackup()` change

Replace the hardcoded `800` with `getQueueDelay()`. When delay > 2000ms, set `queueCountdownEndsAt` and start the countdown ticker before calling `startNextBackup()`.

---

## Countdown State & Ticker

### Module-level variables (not persisted)

- `queueCountdownEndsAt` — `Date` or `null`. Set when a delay > 2s begins, cleared when it ends.
- `queueCountdownTicker` — `setInterval` handle or `null`.

### Lifecycle

1. Delay starts → set `queueCountdownEndsAt = new Date(Date.now() + delayMs)`, start `queueCountdownTicker = setInterval(render, 1000)`
2. Write a single log entry: `"Waiting Xs before next backup."` (X = rounded seconds)
3. Delay fires → `clearInterval(queueCountdownTicker)`, set both to `null`, call `startNextBackup()`
4. If queue is stopped mid-countdown → `clearInterval(queueCountdownTicker)`, set both to `null`

---

## Active Backup Card — Countdown State

Rendered when `queueCountdownEndsAt` is set and `currentBackupFileId` is `null`.

### Layout

```
QUEUE PAUSED
Next backup in 47s…          [Stop Queue]
```

- **Label:** "Queue paused" (replaces "Backing up now")
- **Status line:** "Next backup in Xs…" where X = `Math.ceil((queueCountdownEndsAt - Date.now()) / 1000)`
- **Pulse dot:** rendered with a muted/dimmed style class (`active-backup-card__pulse--waiting`)
- **Button:** "Stop Queue" (`data-action="stop-queue"`) — stops the entire queue run and clears the countdown

The card is hidden when neither a file is active nor a countdown is running.

---

## Settings UI

New section "Queue behavior" in `renderSettings()`, placed between "Backup folders" and "Privacy lock".

### New constant

```js
const QUEUE_DELAY_OPTIONS = [
  { label: "Off",               value: "off"      },
  { label: "Cautious (30–50s)", value: "cautious" },
  { label: "Stealth (60–120s)", value: "stealth"  }
];
```

### Rendered section

```html
<section class="settings-section settings-section-queue">
  <h2>Queue behavior</h2>
  <!-- selectField("queueDelayMode", "Delay between backups", QUEUE_DELAY_OPTIONS) -->
  <p class="muted">A randomized pause between queue items reduces the chance of
  automated-use detection by Figma.</p>
</section>
```

Uses the existing `selectField` helper — consistent with the auto-lock timing pattern.

### Save handler

Reads `data.get("queueDelayMode")` and includes it in the settings patch (alongside existing fields).

---

## Files Changed

| File | Change |
|---|---|
| `src/storage.js` | Add `queueDelayMode: "off"` to `DEFAULT_SETTINGS` |
| `src/main.js` | Add `QUEUE_DELAY_OPTIONS`, `getQueueDelay()`, countdown variables, update `scheduleNextQueuedBackup()`, update active backup card render, update `renderSettings()` and save handler |

---

## Out of Scope

- Per-file delay overrides
- Delay between individual file retries (separate concern)
- Persisting the countdown across page reloads
