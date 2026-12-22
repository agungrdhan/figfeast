# FigFeast

FigFeast is a local-first Figma backup assistant based on the MVP PRD in `FigFeast MVP PRD.docx`.

This first scaffold implements the product workflow as a local web frontend with a Node backend. A single-file Playwright proof of concept can open a separate Figma browser, invoke Save local copy, and organize the genuine downloaded file.

## Run

```bash
npm run dev
```

Open `http://127.0.0.1:4173`.

Figma OAuth token exchange needs your Figma app client secret. Copy the example env file and set the value locally:

```bash
cp .env.example .env
```

Then edit `.env` and set `FIGMA_CLIENT_SECRET` to your Figma OAuth client secret. `npm run dev` loads `.env` automatically.

You can also pass the secret in the environment:

```bash
FIGMA_CLIENT_SECRET=your-secret npm run dev
```

For the Electron app, set the same variable before launch, or keep it in a local `.env` file at the project root:

```bash
FIGMA_CLIENT_SECRET=your-secret npm run electron
```

If `FIGMA_CLIENT_SECRET` is unset, the app still starts, but Figma authorization will fail until the secret is provided.

Then use `http://127.0.0.1:4173/` as the Figma OAuth redirect URL.

## Test

```bash
npm test
```

## MVP Coverage

- Privacy-first onboarding and settings.
- Figma URL validation, normalization, file-key extraction, and file type detection.
- Duplicate detection for tracked files.
- Backup queue with PRD statuses and assisted manual-save instruction panel.
- Backup filename and folder naming helpers.
- Simulated download completion flow for frontend verification.
- Genuine single-file Playwright backup proof of concept.
- Backup history detail panel.
- CSV and JSON report export.
- Local browser persistence through `localStorage`.

## Desktop Backend Next

- Add a Tauri shell once Rust/Cargo are available.
- Persist data with SQLite instead of `localStorage`.
- Implement native folder pickers.
- Implement native browser launcher support for system or preferred browser.
- Watch the Downloads folder for `.fig`, `.jam`, `.deck`, `.buzz`, `.site`, and `.make`.
- Wait for file-size stabilization before moving files.
- Move/rename backups into `/FigFeast Backups/Figma/{cleanFileName}__{fileKey}/`.
- Write and update `backup-manifest.json`.
