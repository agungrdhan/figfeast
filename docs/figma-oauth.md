# Figma OAuth Integration

FigFeast should use Figma OAuth for metadata and discovery, not for bypassing export restrictions or downloading local `.fig` files automatically.

## Current OAuth App

- Client ID is configured in `src/figma-auth.js`.
- Client secret must not be committed into frontend code.
- Add the client secret only to the Tauri/native backend or a local backend environment file.

## Redirect URL for Local Dev

Register this redirect URL in the Figma OAuth app:

```text
http://127.0.0.1:4173/
```

Figma will redirect back with `code` and `state` query parameters. The current frontend detects that callback and marks the connection as waiting for backend token exchange.

## Minimum Scopes

```text
current_user:read,file_metadata:read,projects:read
```

Use these first so FigFeast can identify the user, enrich pasted URLs with real file metadata, and later list accessible project files where allowed.

Add later only when needed:

```text
file_versions:read
file_content:read
```

## Backend Token Exchange

The auth code must be exchanged outside the browser bundle:

```text
POST https://api.figma.com/v1/oauth/token
Authorization: Basic base64(client_id:client_secret)
Content-Type: application/x-www-form-urlencoded

redirect_uri=http://127.0.0.1:4173/&code=<AUTH_CODE>&grant_type=authorization_code
```

The backend should store the returned access token and refresh token in the OS keychain. In Tauri, expose commands such as:

- `figma_exchange_oauth_code(code, state)`
- `figma_get_current_user()`
- `figma_get_file_metadata(file_key)`
- `figma_disconnect()`

The local prototype now exposes a Node-backed dev API for this flow. Copy `.env.example` to `.env`, set `FIGMA_CLIENT_SECRET`, then start the server:

```bash
cp .env.example .env
npm run dev
```

You can also pass the secret in the environment:

```bash
FIGMA_CLIENT_SECRET=your-secret npm run dev
```

Figma authorization codes expire after a short window, so restart with the secret first, then run OAuth again.

## API Calls After Connection

- `GET https://api.figma.com/v1/me`
- `GET https://api.figma.com/v1/files/:key/meta`
- Later: `GET https://api.figma.com/v1/teams/:team_id/projects`
- Later: `GET https://api.figma.com/v1/projects/:project_id/files`

Figma requires a team ID for project listing. Figma's docs state team IDs cannot be obtained programmatically; copy it from the team page URL in the Figma file browser.

Keep the backup flow permission-respecting: OAuth can enrich metadata and discover accessible files, but the real local-copy backup still uses the user-supervised Figma Save local copy flow.
