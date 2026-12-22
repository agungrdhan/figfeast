# Storage Validation & Error Handling

**Date:** 2026-06-08
**Status:** Approved

## Problem

FigFeast has no storage checks anywhere in the backup chain. Two failure scenarios go unhandled:

1. **Disk full** — `download.saveAs()` silently fails or writes a zero-byte file.
2. **Folder unreachable** — external drive disconnected; `mkdir` throws `ENOENT` after Figma is already open.

Both waste the user's time and leave files in an unclear `failed` state with a generic error.

## Scope

- New `POST /api/folders/validate` server endpoint
- Validation called on folder selection and before every backup
- Persistent inline warning in the dashboard "Backup folder" panel
- Worker-level error mapping for mid-backup OS errors

## Design

### 1. `/api/folders/validate` Endpoint

**Request:** `POST /api/folders/validate` — body `{ folderPath: string }`

**Checks (in order):**
1. `access(path, W_OK)` — path is writable; catches disconnected drives (`ENOENT`) and permission errors (`EACCES`)
2. `stat(path).isDirectory()` — path is a folder, not a file
3. `fs.statfs(path)` (Node.js 19+, confirmed available on Node 24) — at least 500 MB free, defined as server constant `MIN_FREE_BYTES = 500 * 1024 * 1024`

**Success response:** `{ ok: true, freeBytes: number }`

**Failure response:** `{ ok: false, error: ErrorCode, message: string }`

| `error` code | Cause |
|---|---|
| `FOLDER_NOT_FOUND` | `ENOENT` from `access` or `stat` |
| `FOLDER_NOT_WRITABLE` | `EACCES` from `access` |
| `NOT_A_DIRECTORY` | `stat` says it's not a directory |
| `DISK_FULL` | Free space below 500 MB threshold |

### 2. Client-Side: Folder Selection (`chooseFolderSetting`)

After path is saved to state, call `/api/folders/validate`. Store result in module-level `folderWarning` (not persisted — re-checked each session).

- **Success:** Clear `folderWarning`, show success toast.
- **Failure:** Set `folderWarning` with `{ error, message }`, show warning toast. Path is still saved — user intent is preserved.

`folderWarning` resets to `null` whenever a valid folder is confirmed.

### 3. Client-Side: Pre-Backup Check (`startNextBackup`)

Before calling `/api/backups/single`:
1. If `backupFolderPath` is empty → skip validation, use existing "no folder set" abort path (unchanged behaviour).
2. Call `/api/folders/validate` with `state.settings.backupFolderPath`
3. If `ok: false` → mark file as `failed`, log specific message, abort. **Do not open Figma.**
4. If `ok: true` → proceed normally.

### 4. Dashboard Warning Panel

The "Backup folder" panel renders a conditional warning row when `folderWarning` is set:

| Error | User-facing message | Action |
|---|---|---|
| `FOLDER_NOT_FOUND` | "Folder not found. Reconnect your external drive or choose a new location." | Choose Folder button |
| `FOLDER_NOT_WRITABLE` | "FigFeast can't write here. Check folder permissions." | Choose Folder button |
| `DISK_FULL` | "Disk is almost full. Free up space before backing up." | Choose Folder button |
| `NOT_A_DIRECTORY` | "This path isn't a folder. Choose a valid backup location." | Choose Folder button |

Warning is styled with `--warning` color. Clears automatically when user picks a valid folder.

### 5. Worker Mid-Backup Error Mapping (`backup-worker.mjs`)

Wrap `mkdir` and `download.saveAs` to catch OS errors and re-throw as `workerError` with specific codes:

| OS error | At | `workerError` code | Message |
|---|---|---|---|
| `ENOENT` | `mkdir` | `FOLDER_NOT_FOUND` | "Backup folder not found. Your external drive may have been disconnected." |
| `EACCES` | `mkdir` | `FOLDER_NOT_WRITABLE` | "Permission denied. FigFeast can't write to the backup folder." |
| `ENOSPC` | `mkdir` or `saveAs` | `DISK_FULL` | "Disk full. Free up space and try again." |
| `ENOENT` | `saveAs` | `FOLDER_NOT_FOUND` | "Backup folder disappeared mid-backup. Reconnect your drive and retry." |

After `download.saveAs`, verify `fileStats.size > 0`. If zero, throw:
> `"Backup file was saved but appears empty. The disk may have run out of space mid-write."`

## Files Changed

| File | Change |
|---|---|
| `server.mjs` | Add `/api/folders/validate` handler |
| `src/backup-worker.mjs` | Wrap `mkdir` + `saveAs` with OS error mapping; add zero-size check |
| `src/main.js` | Add `folderWarning` state; call validate on folder select; pre-backup check; warning UI in dashboard panel |

## Out of Scope

- Continuous background polling of folder health
- Disk space meter / progress bar
- Windows/Linux folder picker (existing limitation, unchanged)
