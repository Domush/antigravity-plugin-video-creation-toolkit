/**
 * Project-agnostic Google OAuth2 loopback helper for YouTube publishing.
 * Implements RFC 7636 PKCE, constant-time CSRF state checks, Windows-safe
 * browser launch, neutral inline HTML callback responses, and secret scrubbing.
 */
import { spawn } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";

export const YOUTUBE_OAUTH_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const YOUTUBE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const DEFAULT_YOUTUBE_OAUTH_SCOPES = Object.freeze([
  "https://www.googleapis.com/auth/youtube",
  "https://www.googleapis.com/auth/youtube.upload"
]);
export const DEFAULT_OAUTH_TIMEOUT_SEC = 180;

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const HTML_ESCAPES = Object.freeze({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" });
const escapeHtml = (text) => String(text ?? "").replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);

function assertStr(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${name} must be a non-empty string`);
  return value.trim();
}

function normalizeScopes(scope) {
  if (typeof scope === "string" && scope.trim()) return scope.trim();
  if (Array.isArray(scope) && scope.length > 0 && scope.every((s) => typeof s === "string" && s.trim())) {
    return scope.map((s) => s.trim()).join(" ");
  }
  throw new TypeError("scope must be a non-empty string or array of non-empty strings");
}

function validateHttpUrl(rawUrl, label) {
  if (typeof rawUrl === "string" && CONTROL_CHAR_RE.test(rawUrl)) {
    throw new TypeError(`${label} must not contain control characters`);
  }
  const clean = assertStr(rawUrl, label);
  let parsed;
  try {
    parsed = new URL(clean);
  } catch (err) {
    throw new TypeError(`${label} is not a valid URL: ${err.message}`, { cause: err });
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new TypeError(`${label} must use http or https protocol (got "${parsed.protocol}")`);
  }
  return parsed;
}

/**
 * Scrub one or more sensitive tokens/secrets from API error or log text.
 */
export function sanitizeApiErrorText(text, secrets = []) {
  let out = String(text ?? "");
  for (const secret of Array.isArray(secrets) ? secrets : [secrets]) {
    if (typeof secret !== "string") continue;
    const token = secret.trim();
    if (token) out = out.split(token).join("[REDACTED]");
  }
  return out;
}

/**
 * Constant-time comparison for OAuth CSRF state parameters.
 */
export function safeStateEqual(received, expected) {
  if (typeof received !== "string" || typeof expected !== "string" || !received || !expected) return false;
  const a = Buffer.from(received, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Generate an RFC 7636 PKCE verifier/challenge pair and random CSRF state token.
 */
export function createPkcePair() {
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  const state = randomBytes(16).toString("hex");
  return { codeVerifier, codeChallenge, state };
}

/**
 * Build a Google OAuth2 authorization URL with PKCE and offline refresh-token parameters.
 */
export function buildAuthUrl({
  clientId,
  redirectUri,
  scope = DEFAULT_YOUTUBE_OAUTH_SCOPES,
  state,
  codeChallenge,
  authUrl = YOUTUBE_OAUTH_AUTH_URL,
  accessType = "offline",
  prompt = "consent"
} = {}) {
  const target = validateHttpUrl(authUrl, "buildAuthUrl authUrl");
  target.searchParams.set("client_id", assertStr(clientId, "buildAuthUrl clientId"));
  target.searchParams.set("redirect_uri", validateHttpUrl(redirectUri, "buildAuthUrl redirectUri").toString());
  target.searchParams.set("response_type", "code");
  target.searchParams.set("scope", normalizeScopes(scope));
  target.searchParams.set("access_type", assertStr(accessType, "buildAuthUrl accessType"));
  target.searchParams.set("prompt", assertStr(prompt, "buildAuthUrl prompt"));
  target.searchParams.set("code_challenge", assertStr(codeChallenge, "buildAuthUrl codeChallenge"));
  target.searchParams.set("code_challenge_method", "S256");
  target.searchParams.set("state", assertStr(state, "buildAuthUrl state"));
  return target.toString();
}

/**
 * Exchange an OAuth2 authorization code for access and refresh tokens.
 */
export async function exchangeAuthCode({
  clientId,
  clientSecret,
  code,
  codeVerifier,
  redirectUri,
  tokenUrl = YOUTUBE_OAUTH_TOKEN_URL,
  fetchImpl = globalThis.fetch
} = {}) {
  const cleanId = assertStr(clientId, "exchangeAuthCode clientId");
  const cleanSecret = assertStr(clientSecret, "exchangeAuthCode clientSecret");
  const cleanCode = assertStr(code, "exchangeAuthCode code");
  const cleanVerifier = assertStr(codeVerifier, "exchangeAuthCode codeVerifier");
  const cleanRedirect = validateHttpUrl(redirectUri, "exchangeAuthCode redirectUri").toString();
  const cleanTokenUrl = validateHttpUrl(tokenUrl, "exchangeAuthCode tokenUrl").toString();
  if (typeof fetchImpl !== "function") throw new TypeError("exchangeAuthCode requires a fetchImpl function");

  const body = new URLSearchParams({
    client_id: cleanId, client_secret: cleanSecret, code: cleanCode,
    code_verifier: cleanVerifier, grant_type: "authorization_code", redirect_uri: cleanRedirect
  });
  const res = await fetchImpl(cleanTokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  const rawText = await res.text();
  let data = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch (err) {
      throw new Error(
        `OAuth2 token exchange returned invalid JSON (${res.status}): ${sanitizeApiErrorText(rawText, [cleanSecret, cleanCode, cleanVerifier])}`,
        { cause: err }
      );
    }
  }
  if (!res.ok) {
    const detail = data.error ? `${data.error} — ${data.error_description || "no description"}` : rawText || "empty response";
    throw new Error(
      `OAuth2 token exchange failed (${res.status}): ${sanitizeApiErrorText(detail, [cleanSecret, cleanCode, cleanVerifier, data.access_token, data.refresh_token])}`
    );
  }
  return data;
}

/**
 * Exchange a stored OAuth2 refresh token for a short-lived access token.
 */
export async function refreshYoutubeAccessToken({
  clientId,
  clientSecret,
  refreshToken,
  tokenUrl = YOUTUBE_OAUTH_TOKEN_URL,
  fetchImpl = globalThis.fetch
} = {}) {
  const cleanId = assertStr(clientId, "refreshYoutubeAccessToken clientId");
  const cleanSecret = assertStr(clientSecret, "refreshYoutubeAccessToken clientSecret");
  const cleanRefresh = assertStr(refreshToken, "refreshYoutubeAccessToken refreshToken");
  const cleanTokenUrl = validateHttpUrl(tokenUrl, "refreshYoutubeAccessToken tokenUrl").toString();
  if (typeof fetchImpl !== "function") throw new TypeError("refreshYoutubeAccessToken requires a fetchImpl function");

  const res = await fetchImpl(cleanTokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: cleanId, client_secret: cleanSecret, refresh_token: cleanRefresh, grant_type: "refresh_token" })
  });
  if (!res.ok) {
    throw new Error(`OAuth2 token refresh failed (${res.status}): ${sanitizeApiErrorText(await res.text(), [cleanSecret, cleanRefresh])}`);
  }
  const data = await res.json();
  if (typeof data?.access_token !== "string" || !data.access_token.trim()) {
    throw new Error("OAuth2 token refresh response missing access_token");
  }
  return data.access_token.trim();
}

/**
 * Launch an HTTP/HTTPS URL safely without shell metacharacter splitting.
 * Uses `rundll32 url.dll,FileProtocolHandler` on Windows to preserve `&` query params.
 */
export function openBrowserSafe(url, { platform = process.platform, spawnFn = spawn, onWarning = null } = {}) {
  const target = validateHttpUrl(url, "openBrowserSafe url").toString();
  const warn = (msg) => (typeof onWarning === "function" ? onWarning(msg) : process.stderr.write(`${msg}\n`));
  const cmd = platform === "win32" ? "rundll32" : platform === "darwin" ? "open" : "xdg-open";
  const args = platform === "win32" ? ["url.dll,FileProtocolHandler", target] : [target];
  try {
    const child = spawnFn(cmd, args, { detached: true, stdio: "ignore" });
    child?.on?.("error", (err) => warn(`Warning: browser process failed (${err.message}).`));
    child?.unref?.();
    return true;
  } catch (err) {
    warn(`Warning: could not launch browser automatically (${err.message}).`);
    return false;
  }
}

/**
 * Render a neutral inline HTML callback confirmation or error page.
 */
export function renderOAuthCallbackHtml(title, message, { isError = false } = {}) {
  const safeTitle = escapeHtml(title);
  const safeMessage = escapeHtml(message);
  const accent = isError ? "#f87171" : "#34d399";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8" /><title>${safeTitle}</title>
<style>
body{font-family:system-ui,-apple-system,sans-serif;background:#0f172a;color:#f8fafc;display:grid;place-items:center;min-height:100vh;margin:0;padding:16px}
.card{background:#1e293b;border:1px solid ${accent};border-radius:12px;padding:28px 32px;max-width:480px;text-align:center}
h1{margin:0 0 10px;font-size:20px;color:${accent}}p{margin:0;color:#cbd5e1;line-height:1.5}
</style></head><body><div class="card"><h1>${safeTitle}</h1><p>${safeMessage}</p></div></body></html>`;
}

/**
 * Run a loopback OAuth2 authorization-code + PKCE flow to mint a YouTube refresh token.
 */
export async function mintYoutubeRefreshToken({
  clientId,
  clientSecret,
  scope = DEFAULT_YOUTUBE_OAUTH_SCOPES,
  port = 0,
  timeoutSec = DEFAULT_OAUTH_TIMEOUT_SEC,
  openBrowser = false,
  authUrl = YOUTUBE_OAUTH_AUTH_URL,
  tokenUrl = YOUTUBE_OAUTH_TOKEN_URL,
  fetchImpl = globalThis.fetch,
  spawnFn = spawn,
  createServerFn = createServer,
  onAuthUrl = null,
  onWarning = null
} = {}) {
  const cleanId = assertStr(clientId, "mintYoutubeRefreshToken clientId");
  const cleanSecret = assertStr(clientSecret, "mintYoutubeRefreshToken clientSecret");
  const cleanScope = normalizeScopes(scope);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new TypeError(`mintYoutubeRefreshToken port must be an integer in [0, 65535] (got "${port}")`);
  }
  if (typeof timeoutSec !== "number" || !Number.isFinite(timeoutSec) || timeoutSec <= 0) {
    throw new TypeError(`mintYoutubeRefreshToken timeoutSec must be a positive finite number (got "${timeoutSec}")`);
  }

  const { codeVerifier, codeChallenge, state: expectedState } = createPkcePair();
  const server = createServerFn();
  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, "127.0.0.1", resolveListen);
  });

  const redirectUri = `http://127.0.0.1:${server.address().port}/callback`;
  const consentUrl = buildAuthUrl({ clientId: cleanId, redirectUri, scope: cleanScope, state: expectedState, codeChallenge, authUrl });

  const authCodePromise = new Promise((resolveCode, rejectCode) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      rejectCode(new Error(`Timed out after ${timeoutSec}s waiting for OAuth callback.`));
    }, timeoutSec * 1000);

    server.on("request", (req, res) => {
      const sendHtml = (status, title, msg, isError = false) => {
        res.writeHead(status, { "Content-Type": "text/html; charset=utf-8" });
        res.end(renderOAuthCallbackHtml(title, msg, { isError }));
      };
      let reqUrl;
      try {
        reqUrl = new URL(req.url || "/", redirectUri);
      } catch (err) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" });
        res.end(`Malformed request target: ${err.message}`);
        return;
      }
      if (settled) {
        res.writeHead(409, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("OAuth callback already handled");
        return;
      }
      if (reqUrl.pathname !== "/callback") {
        res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
        res.end("Not found");
        return;
      }
      if (!safeStateEqual(reqUrl.searchParams.get("state"), expectedState)) {
        sendHtml(400, "State Mismatch", "CSRF state validation failed. This request was ignored.", true);
        return;
      }
      settled = true;
      clearTimeout(timer);
      const error = reqUrl.searchParams.get("error");
      const code = reqUrl.searchParams.get("code");
      if (error) {
        sendHtml(400, "Authorization Denied", `OAuth provider returned error: ${error}.`, true);
        rejectCode(new Error(`OAuth consent failed: ${error}`));
        return;
      }
      if (!code) {
        sendHtml(400, "Missing Code", "No authorization code received.", true);
        rejectCode(new Error("OAuth callback missing authorization code."));
        return;
      }
      sendHtml(200, "Authorization Complete", "Refresh token received. You may close this window.");
      resolveCode(code);
    });
  });

  if (typeof onAuthUrl === "function") onAuthUrl({ authUrl: consentUrl, redirectUri });
  if (openBrowser) openBrowserSafe(consentUrl, { spawnFn, onWarning });

  let tokens;
  try {
    const code = await authCodePromise;
    tokens = await exchangeAuthCode({ clientId: cleanId, clientSecret: cleanSecret, code, codeVerifier, redirectUri, tokenUrl, fetchImpl });
  } finally {
    server.close();
  }
  if (typeof tokens?.refresh_token !== "string" || !tokens.refresh_token.trim()) {
    throw new Error("OAuth provider did not return a refresh_token. Revoke prior consent and retry with prompt=consent.");
  }
  return {
    refreshToken: tokens.refresh_token.trim(),
    accessToken: typeof tokens.access_token === "string" ? tokens.access_token : null,
    scope: tokens.scope || cleanScope,
    tokenType: tokens.token_type || "Bearer",
    expiresInSec: typeof tokens.expires_in === "number" ? tokens.expires_in : null,
    redirectUri
  };
}
