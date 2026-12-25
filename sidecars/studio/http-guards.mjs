import { MediaSecurityError } from "../../lib/studio-state.js";

export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);
const UNSAFE_HOST_CHAR_RE = /[\\/@?#\s]/;

/**
 * Return true when `value` is a plain JSON object (non-null, non-array).
 */
export function isPlainJsonObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

/**
 * Assert that a parsed JSON request payload is a plain object, otherwise throw HTTP 400.
 */
export function assertPlainRequestObject(value, label = "Request body") {
  if (!isPlainJsonObject(value)) {
    throw new MediaSecurityError(`${label} must be a JSON object`, 400);
  }
  return value;
}

/**
 * Handle `/favicon.ico` GET/HEAD requests with 204 No Content.
 */
export function handleFaviconRequest(req, res, pathname, securityHeaders) {
  if (pathname !== "/favicon.ico" || (req.method !== "GET" && req.method !== "HEAD")) return false;
  res.writeHead(204, securityHeaders);
  res.end();
  return true;
}

/**
 * Write a JSON response with security headers, guarding against already-sent headers.
 */
export function sendJson(res, status, payload, securityHeaders) {
  if (res.headersSent) {
    if (!res.writableEnded) res.end();
    return;
  }
  res.writeHead(status, {
    ...securityHeaders,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

/**
 * Read and strictly parse a bounded JSON object body from an HTTP request stream.
 */
export function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on("data", (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += buf.length;
      if (size > maxBytes) {
        settled = true;
        reject(new MediaSecurityError("Request body too large", 413));
        req.destroy();
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString("utf8");
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!isPlainJsonObject(parsed)) {
          reject(new MediaSecurityError("JSON request body must be an object", 400));
          return;
        }
        resolve(parsed);
      } catch {
        reject(new MediaSecurityError("Invalid JSON request body", 400));
      }
    });
    req.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

function assertLoopbackHostHeader(hostHeader, httpVersionMajor, httpVersionMinor) {
  const isHttp11OrNewer =
    (Number(httpVersionMajor) || 0) > 1 ||
    ((Number(httpVersionMajor) || 0) === 1 && (Number(httpVersionMinor) || 0) >= 1);

  if (hostHeader === undefined || hostHeader === null) {
    if (isHttp11OrNewer) {
      throw new MediaSecurityError("Missing Host header", 403);
    }
    return;
  }
  if (typeof hostHeader !== "string" || !hostHeader.trim()) {
    throw new MediaSecurityError("Invalid Host header", 403);
  }
  const trimmed = hostHeader.trim();
  if (UNSAFE_HOST_CHAR_RE.test(trimmed)) {
    throw new MediaSecurityError("Invalid Host header", 403);
  }
  let parsedHost;
  try {
    parsedHost = new URL(`http://${trimmed}`);
  } catch {
    throw new MediaSecurityError("Invalid Host header", 403);
  }
  if (
    parsedHost.username ||
    parsedHost.password ||
    parsedHost.pathname !== "/" ||
    parsedHost.search ||
    parsedHost.hash ||
    !LOOPBACK_HOSTS.has(parsedHost.hostname.toLowerCase())
  ) {
    throw new MediaSecurityError("Forbidden Host header", 403);
  }
}

/**
 * Enforce loopback-only Host and Origin headers on standalone HTTP requests.
 */
export function assertLocalStandaloneRequest(req) {
  assertLoopbackHostHeader(req.headers?.host, req.httpVersionMajor, req.httpVersionMinor);

  const originHeader = req.headers?.origin;
  if (typeof originHeader === "string" && originHeader.trim()) {
    const trimmed = originHeader.trim();
    if (trimmed.includes("\\") || /\s/.test(trimmed)) {
      throw new MediaSecurityError("Forbidden Origin header", 403);
    }
    let parsedOrigin;
    try {
      parsedOrigin = new URL(trimmed);
    } catch {
      throw new MediaSecurityError("Forbidden Origin header", 403);
    }
    if (
      (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") ||
      parsedOrigin.username ||
      parsedOrigin.password ||
      !LOOPBACK_HOSTS.has(parsedOrigin.hostname.toLowerCase())
    ) {
      throw new MediaSecurityError("Forbidden cross-origin request", 403);
    }
  }
}
