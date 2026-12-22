import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import {
  cancelCurrentBackup,
  connectFigmaBackupBrowser,
  downloadSingleFigmaFile,
  organizeExistingBackups
} from "./src/backup-worker.mjs";
import { validateFolderPath } from "./src/folder-validator.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));
const dataDir = process.env.FIGFEAST_DATA_DIR || root;
const host = "127.0.0.1";
const clientId = "0vqpSCnvn4AJea0DhwQStl";
const clientSecret = process.env.FIGMA_CLIENT_SECRET || "";
const apiBase = "https://api.figma.com";
const execFileAsync = promisify(execFile);
const figmaSessionPath = join(dataDir, ".figfeast-session.json");
let figmaSession = await loadStoredFigmaSession();

import { randomUUID } from "node:crypto";
const RENDERER_TOKEN = randomUUID();

function isLocalOrigin(request) {
  const origin = request.headers["origin"];
  if (origin) return origin === `http://${host}:${port}`;
  // No Origin header (same-origin Electron fetch): require the shared renderer token.
  return request.headers["x-renderer-token"] === RENDERER_TOKEN;
}

const mimeTypes = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".svg": "image/svg+xml"
};

const server = createServer(async (request, response) => {
  try {
    // Browser-mode OAuth callback: Figma redirects here, we bounce to the app root with the params
    if (request.url?.startsWith("/oauth/callback") && request.method === "GET") {
      const qs = request.url.includes("?") ? request.url.slice(request.url.indexOf("?")) : "";
      response.writeHead(302, { Location: `/${qs}` });
      response.end();
      return;
    }

    if (request.url === "/api/backups/single" && request.method === "POST") {
      await handleSingleBackup(request, response);
      return;
    }

    if (request.url === "/api/backups/cancel" && request.method === "POST") {
      if (!isLocalOrigin(request)) { sendJson(response, 403, { error: "FORBIDDEN", message: "Cross-origin requests not allowed." }); return; }
      await cancelCurrentBackup();
      sendJson(response, 200, { ok: true });
      return;
    }

    if (request.url === "/api/backups/browser/connect" && request.method === "POST") {
      await handleBackupBrowserConnect(request, response);
      return;
    }

    if (request.url === "/api/backups/organize" && request.method === "POST") {
      await handleOrganizeBackups(request, response);
      return;
    }

    if (request.url === "/api/folders/validate" && request.method === "POST") {
      await handleFolderValidate(request, response);
      return;
    }

    if (request.url === "/api/folders/select" && request.method === "POST") {
      await handleFolderSelect(request, response);
      return;
    }

    if (request.url === "/api/folders/open" && request.method === "POST") {
      await handleFolderOpen(request, response);
      return;
    }

    if (request.url.startsWith("/api/figma/")) {
      await handleFigmaApi(request, response);
      return;
    }

    await serveStatic(request, response);
  } catch (error) {
    sendJson(response, error.status || 500, error.payload || { error: "SERVER_ERROR", message: error.message });
  }
});

export const port = await new Promise((resolve, reject) => {
  server.listen(Number(process.env.PORT) || 0, host, () => resolve(server.address().port));
  server.once("error", reject);
});

console.log(`FigFeast running at http://${host}:${port}/`);
if (!clientSecret) {
  console.log("FIGMA_CLIENT_SECRET is not set. OAuth exchange will fail until you start with that env var.");
}

async function handleBackupBrowserConnect(request, response) {
  if (!isLocalOrigin(request)) { sendJson(response, 403, { error: "FORBIDDEN", message: "Cross-origin requests not allowed." }); return; }
  const { timeoutMinutes } = await readJsonBody(request);
  try {
    sendJson(response, 200, await connectFigmaBackupBrowser({ timeoutMinutes }));
  } catch (error) {
    sendJson(response, 500, {
      error: error.code || "BACKUP_BROWSER_CONNECTION_FAILED",
      message: error.message
    });
  }
}

async function handleSingleBackup(request, response) {
  if (!isLocalOrigin(request)) { sendJson(response, 403, { error: "FORBIDDEN", message: "Cross-origin requests not allowed." }); return; }
  const { file, backupFolderPath, timeoutMinutes } = await readJsonBody(request);
  if (!file?.fileKey || !file?.fileUrl || !file?.displayName) {
    sendJson(response, 400, {
      error: "INVALID_BACKUP_FILE",
      message: "The queued Figma file is missing required backup information."
    });
    return;
  }

  try {
    const result = await downloadSingleFigmaFile({ file, backupFolderPath, timeoutMinutes });
    sendJson(response, 200, result);
  } catch (error) {
    sendJson(response, 500, {
      error: error.code || "BACKUP_FAILED",
      message: error.message
    });
  }
}

async function handleOrganizeBackups(request, response) {
  if (!isLocalOrigin(request)) { sendJson(response, 403, { error: "FORBIDDEN", message: "Cross-origin requests not allowed." }); return; }
  const payload = await readJsonBody(request);
  try {
    sendJson(response, 200, await organizeExistingBackups(payload));
  } catch (error) {
    sendJson(response, 500, {
      error: "BACKUP_ORGANIZATION_FAILED",
      message: error.message
    });
  }
}

async function handleFolderSelect(request, response) {
  if (!isLocalOrigin(request)) { sendJson(response, 403, { error: "FORBIDDEN", message: "Cross-origin requests not allowed." }); return; }
  if (process.platform !== "darwin") {
    sendJson(response, 400, {
      error: "FOLDER_PICKER_UNSUPPORTED",
      message: "Folder selection is currently available on macOS."
    });
    return;
  }

  try {
    const { stdout } = await execFileAsync("osascript", [
      "-e",
      'POSIX path of (choose folder with prompt "Choose a FigFeast backup folder")'
    ]);
    const folderPath = stdout.trim().replace(/\/$/, "");
    sendJson(response, 200, { folderPath });
  } catch {
    sendJson(response, 200, {
      cancelled: true,
      message: "Folder selection cancelled."
    });
  }
}

async function handleFolderOpen(request, response) {
  if (!isLocalOrigin(request)) {
    sendJson(response, 403, { error: "FORBIDDEN", message: "Cross-origin requests not allowed." });
    return;
  }

  const { folderPath } = await readJsonBody(request);
  if (!folderPath || typeof folderPath !== "string") {
    sendJson(response, 400, { error: "INVALID_REQUEST", message: "folderPath is required." });
    return;
  }
  if (folderPath.startsWith("-")) {
    sendJson(response, 400, { error: "INVALID_PATH", message: "Invalid folder path." });
    return;
  }
  try {
    await execFileAsync("open", ["--", folderPath]);
    sendJson(response, 200, { ok: true });
  } catch (error) {
    sendJson(response, 500, { error: "OPEN_FAILED", message: error.message });
  }
}

async function handleFolderValidate(request, response) {
  if (!isLocalOrigin(request)) { sendJson(response, 403, { error: "FORBIDDEN", message: "Cross-origin requests not allowed." }); return; }
  const { folderPath } = await readJsonBody(request);
  if (!folderPath || typeof folderPath !== "string") {
    sendJson(response, 400, { error: "INVALID_REQUEST", message: "folderPath is required." });
    return;
  }
  const result = await validateFolderPath(folderPath);
  sendJson(response, 200, result);
}

async function handleFigmaApi(request, response) {
  if (!isLocalOrigin(request)) { sendJson(response, 403, { error: "FORBIDDEN", message: "Cross-origin requests not allowed." }); return; }
  const url = new URL(request.url, `http://${host}:${port}`);

  if (url.pathname === "/api/figma/exchange" && request.method === "POST") {
    if (!clientSecret) {
      sendJson(response, 500, {
        error: "FIGMA_CLIENT_SECRET_MISSING",
        message: "Start the dev server with FIGMA_CLIENT_SECRET set before authorizing with Figma."
      });
      return;
    }

    const { code, redirectUri } = await readJsonBody(request);
    const tokenResponse = await fetch(`${apiBase}/v1/oauth/token`, {
      method: "POST",
      headers: {
        "Authorization": `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({
        redirect_uri: redirectUri,
        code,
        grant_type: "authorization_code"
      })
    });

    const tokenPayload = await readFigmaPayload(tokenResponse);
    if (!tokenResponse.ok) {
      sendJson(response, tokenResponse.status, tokenPayload);
      return;
    }

    figmaSession = {
      accessToken: tokenPayload.access_token,
      refreshToken: tokenPayload.refresh_token,
      expiresAt: Date.now() + tokenPayload.expires_in * 1000,
      userId: tokenPayload.user_id_string || tokenPayload.user_id
    };
    await saveFigmaSession();

    const user = await figmaRequest("/v1/me");
    sendJson(response, 200, { connected: true, user, expiresAt: figmaSession.expiresAt });
    return;
  }

  if (url.pathname === "/api/figma/session" && request.method === "GET") {
    if (!figmaSession) {
      sendJson(response, 200, { connected: false });
      return;
    }

    const user = await figmaRequest("/v1/me");
    sendJson(response, 200, { connected: true, user, expiresAt: figmaSession.expiresAt });
    return;
  }

  if (url.pathname === "/api/figma/disconnect" && request.method === "POST") {
    figmaSession = null;
    await clearFigmaSession();
    sendJson(response, 200, { connected: false });
    return;
  }

  if (url.pathname === "/api/figma/projects" && request.method === "GET") {
    const teamId = url.searchParams.get("teamId");
    if (!teamId) {
      sendJson(response, 400, { error: "TEAM_ID_REQUIRED", message: "Enter a Figma team ID first." });
      return;
    }

    sendJson(response, 200, await figmaRequest(`/v1/teams/${encodeURIComponent(teamId)}/projects`));
    return;
  }

  const projectFilesMatch = url.pathname.match(/^\/api\/figma\/projects\/([^/]+)\/files$/);
  if (projectFilesMatch && request.method === "GET") {
    sendJson(response, 200, await figmaRequest(`/v1/projects/${encodeURIComponent(projectFilesMatch[1])}/files`));
    return;
  }

  const fileMetaMatch = url.pathname.match(/^\/api\/figma\/files\/([^/]+)\/meta$/);
  if (fileMetaMatch && request.method === "GET") {
    sendJson(response, 200, await figmaRequest(`/v1/files/${encodeURIComponent(fileMetaMatch[1])}/meta`));
    return;
  }

  sendJson(response, 404, { error: "NOT_FOUND" });
}

async function figmaRequest(path) {
  await ensureFigmaSession();
  if (!figmaSession?.accessToken) {
    const error = new Error("Connect Figma before calling the API.");
    error.status = 401;
    throw error;
  }

  const figmaResponse = await fetch(`${apiBase}${path}`, {
    headers: {
      Authorization: `Bearer ${figmaSession.accessToken}`
    }
  });
  const payload = await readFigmaPayload(figmaResponse);
  if (!figmaResponse.ok) {
    const error = new Error(payload.message || payload.error || "Figma API request failed.");
    error.status = figmaResponse.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

async function ensureFigmaSession() {
  if (!figmaSession?.accessToken) return;
  if (Date.now() < figmaSession.expiresAt - 60_000) return;
  if (!figmaSession.refreshToken || !clientSecret) return;

  const refreshResponse = await fetch(`${apiBase}/v1/oauth/token`, {
    method: "POST",
    headers: {
      "Authorization": `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded"
    },
    body: new URLSearchParams({
      refresh_token: figmaSession.refreshToken,
      grant_type: "refresh_token"
    })
  });
  const payload = await readFigmaPayload(refreshResponse);
  if (!refreshResponse.ok) {
    figmaSession = null;
    await clearFigmaSession();
    const error = new Error(payload.message || payload.error || "Figma session expired. Connect Figma again.");
    error.status = 401;
    throw error;
  }

  figmaSession = {
    ...figmaSession,
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token || figmaSession.refreshToken,
    expiresAt: Date.now() + payload.expires_in * 1000,
    userId: payload.user_id_string || payload.user_id || figmaSession.userId
  };
  await saveFigmaSession();
}

async function loadStoredFigmaSession() {
  try {
    return JSON.parse(await readFile(figmaSessionPath, "utf8"));
  } catch {
    return null;
  }
}

async function saveFigmaSession() {
  if (!figmaSession) return;
  await writeFile(figmaSessionPath, JSON.stringify(figmaSession, null, 2), { mode: 0o600 });
}

async function clearFigmaSession() {
  await unlink(figmaSessionPath).catch((error) => {
    if (error.code !== "ENOENT") throw error;
  });
}

async function serveStatic(request, response) {
  const url = new URL(request.url, `http://${host}:${port}`);
  const requested = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const safePath = normalize(requested).replace(/^(\.\.[/\\])+/, "");
  let filePath = join(root, safePath);
  let body;
  try {
    body = await readFile(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    filePath = join(root, "public", safePath);
    body = await readFile(filePath);
  }
  const ext = extname(filePath);
  const headers = { "Content-Type": mimeTypes[ext] || "application/octet-stream" };
  if (ext === ".js" || ext === ".css" || ext === ".html") headers["Cache-Control"] = "no-store";
  response.writeHead(200, headers);
  // Inject renderer token into HTML so the client can authenticate its requests.
  if (ext === ".html") {
    const html = body.toString("utf8").replace("<head>", `<head><meta name="x-renderer-token" content="${RENDERER_TOKEN}">`);
    response.end(html);
  } else {
    response.end(body);
  }
}

async function readJsonBody(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
}

async function readFigmaPayload(response) {
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

function sendJson(response, status, payload) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(payload));
}
