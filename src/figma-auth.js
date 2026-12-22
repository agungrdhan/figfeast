export const FIGMA_OAUTH_CLIENT_ID = "0vqpSCnvn4AJea0DhwQStl";

export const FIGMA_OAUTH_SCOPES = [
  "current_user:read",
  "file_metadata:read",
  "projects:read"
];

export function createFigmaAuthRequest({ redirectUri, scopes = FIGMA_OAUTH_SCOPES } = {}) {
  const state = cryptoId();
  return {
    state,
    scopes,
    redirectUri,
    authUrl: buildFigmaAuthUrl({ redirectUri, scopes, state })
  };
}

export function buildFigmaAuthUrl({ redirectUri, scopes = FIGMA_OAUTH_SCOPES, state }) {
  const url = new URL("https://www.figma.com/oauth");
  url.searchParams.set("client_id", FIGMA_OAUTH_CLIENT_ID);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("scope", scopes.join(","));
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  return url.toString();
}

export function parseFigmaOAuthCallback(url, expectedState) {
  const parsed = new URL(url);
  const code = parsed.searchParams.get("code");
  const state = parsed.searchParams.get("state");
  const error = parsed.searchParams.get("error");

  if (error) {
    return {
      ok: false,
      error,
      errorMessage: parsed.searchParams.get("error_description") || "Figma authorization was not completed."
    };
  }

  if (!code) return { ok: false, error: "missing_code", errorMessage: "No Figma authorization code was found." };
  if (!state || state !== expectedState) {
    return {
      ok: false,
      error: "state_mismatch",
      errorMessage: "The Figma authorization state did not match this app session."
    };
  }

  return {
    ok: true,
    code,
    state,
    receivedAt: new Date().toISOString()
  };
}

export function getDefaultRedirectUri() {
  if (typeof window !== "undefined" && !window.figfeastBridge) {
    return `${window.location.origin}/oauth/callback`;
  }
  return "figfeast://oauth/callback";
}

function cryptoId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `figma-oauth-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}
