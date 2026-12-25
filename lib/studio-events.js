import crypto from "node:crypto";
import fs from "node:fs";
import { MediaSecurityError } from "./studio-media.js";
import { mapStudioErrorStatus } from "./studio-library-actions.js";

const MAX_RAW_ASSET_BYTES = 16 * 1024 * 1024;
const LIBRARY_WRITE_ROUTES = Object.freeze([
  ["/api/library/series/create", "postLibrarySeriesCreate"],
  ["/api/library/series/update", "postLibrarySeriesUpdate"],
  ["/api/library/series/archive", "postLibrarySeriesArchive"],
  ["/api/library/video/create", "postLibraryVideoCreate"],
  ["/api/library/video/update", "postLibraryVideoUpdate"],
  ["/api/library/video/select", "postLibraryVideoSelect"],
  ["/api/library/video/move", "postLibraryVideoMove"],
  ["/api/library/video/spawn-cut", "postLibraryVideoSpawnCut"],
  ["/api/library/video/archive", "postLibraryVideoArchive"]
]);

/** Register all `/api/library*` routes on an Antigravity `SidecarApp`. */
export function registerSidecarLibraryRoutes(app, wrapSidecarJson, handlers) {
  app.api("/api/library", wrapSidecarJson("GET /api/library", (d) => handlers.getLibrary(d)), "GET");
  for (const [route, key] of LIBRARY_WRITE_ROUTES) {
    app.api(route, wrapSidecarJson(`POST ${route}`, (d) => handlers[key](d)), "POST");
  }
}

/** Handle `/api/library*` requests in standalone HTTP server mode. */
export async function handleStandaloneLibraryRequest({ req, res, url, handlers, sendJson, assertLocalStandaloneRequest, readJsonBody }) {
  if (url.pathname === "/api/library") {
    if (req.method !== "GET") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
    assertLocalStandaloneRequest(req);
    sendJson(res, 200, await handlers.getLibrary(Object.fromEntries(url.searchParams.entries())));
    return true;
  }
  const matched = LIBRARY_WRITE_ROUTES.find(([route]) => route === url.pathname);
  if (matched) {
    if (req.method !== "POST") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
    assertLocalStandaloneRequest(req);
    const body = await readJsonBody(req);
    sendJson(res, 200, await handlers[matched[1]]({ ...Object.fromEntries(url.searchParams.entries()), ...body }));
    return true;
  }
  return false;
}

export function tokensMatch(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string" || !provided || !expected) return false;
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractFontFilename(pathname, searchParams) {
  if (pathname === "/api/fonts/css") return null;
  if (pathname.startsWith("/api/fonts/")) return pathname.slice("/api/fonts/".length);
  if (pathname === "/api/fonts") return searchParams?.get?.("file") || searchParams?.get?.("filename") || "";
  return null;
}

function readBoundedAssetBuffer(filePath, sizeBytes, label) {
  if (sizeBytes > MAX_RAW_ASSET_BYTES) {
    throw new MediaSecurityError(`${label} exceeds maximum allowed size (${MAX_RAW_ASSET_BYTES} bytes)`, 413);
  }
  return fs.readFileSync(filePath);
}

function pipeSafeAssetStream(req, res, filePath) {
  const stream = fs.createReadStream(filePath);
  stream.on("error", (err) => {
    if (!res.headersSent) {
      res.writeHead(500, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: `Stream error: ${err.message}` }));
    } else {
      res.destroy(err);
    }
  });
  req.on("close", () => {
    if (!stream.destroyed) stream.destroy();
  });
  stream.pipe(res);
}

function assertSidecarToken(req, url, expectedToken) {
  if (!expectedToken) return;
  const provided = req.headers?.["x-sidecar-token"] || url.searchParams.get("token");
  if (!tokensMatch(provided, expectedToken)) {
    throw new MediaSecurityError("unauthorized", 401);
  }
}

/**
 * Serve Server-Sent Events for workspace mtime changes, tracking open clients for deterministic shutdown.
 */
export function handleSseEventsRequest({ req, res, url, handlers, securityHeaders, sendJson, sseClients = null }) {
  if (req.method !== "GET") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
  const params = Object.fromEntries(url.searchParams.entries());
  let lastSig;
  try {
    lastSig = handlers.getWorkspaceSignature(params);
  } catch (err) {
    const status = mapStudioErrorStatus(err);
    sendJson(res, status, { error: err?.message || "Internal Server Error" });
    return true;
  }
  res.writeHead(200, {
    ...securityHeaders,
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive"
  });
  res.write(`event: ready\ndata: ${JSON.stringify({ sig: lastSig })}\n\n`);
  const tick = setInterval(() => {
    try {
      const nextSig = handlers.getWorkspaceSignature(params);
      if (nextSig !== lastSig) {
        lastSig = nextSig;
        res.write(`event: update\ndata: ${JSON.stringify({ sig: nextSig })}\n\n`);
      } else {
        res.write(": ping\n\n");
      }
    } catch {
      // Ignore transient stat race while a file is atomically replaced
    }
  }, 1200);
  const cleanup = () => {
    clearInterval(tick);
    sseClients?.delete(cleanup);
    try { if (!res.writableEnded) res.end(); } catch { /* ignore already-closed socket */ }
  };
  sseClients?.add(cleanup);
  req.on("close", cleanup);
  return true;
}

/**
 * Register Studio interactive write-back, 5-axis profile, themes, fonts, and voice routes on SidecarApp.
 */
export function registerSidecarActionRoutes(app, wrapSidecarJson, handlers, options = {}) {
  app.api("/api/media-review/decision", wrapSidecarJson("POST /api/media-review/decision", (d) => handlers.postMediaReviewDecision(d)), "POST");
  app.api("/api/notes", wrapSidecarJson("GET /api/notes", (d) => handlers.getReviewNotes(d)), "GET");
  app.api("/api/notes", wrapSidecarJson("POST /api/notes", (d) => handlers.postReviewNote(d)), "POST");
  app.api("/api/notes/delete", wrapSidecarJson("POST /api/notes/delete", (d) => handlers.postDeleteReviewNote(d)), "POST");
  app.api("/api/notes/promote", wrapSidecarJson("POST /api/notes/promote", (d) => handlers.postPromoteReviewNote(d)), "POST");
  app.api("/api/rules/update", wrapSidecarJson("POST /api/rules/update", (d) => handlers.postUpdateLearnedRule(d)), "POST");
  app.api("/api/rules/delete", wrapSidecarJson("POST /api/rules/delete", (d) => handlers.postDeleteLearnedRule(d)), "POST");
  app.api("/api/script/segment", wrapSidecarJson("POST /api/script/segment", (d) => handlers.postPatchScriptSegment(d)), "POST");
  app.api("/api/jobs/logs", wrapSidecarJson("GET /api/jobs/logs", (d) => handlers.getJobLogs(d)), "GET");
  app.api("/api/jobs/cancel", wrapSidecarJson("POST /api/jobs/cancel", (d) => handlers.postCancelJob(d)), "POST");
  app.api("/api/voices", wrapSidecarJson("GET /api/voices", (d) => handlers.getVoices(d)), "GET");
  app.api("/api/voices/select", wrapSidecarJson("POST /api/voices/select", (d) => handlers.postSelectVoice(d)), "POST");
  app.api("/api/axes", wrapSidecarJson("GET /api/axes", (d) => handlers.getAxes(d)), "GET");
  app.api("/api/profile/update", wrapSidecarJson("POST /api/profile/update", (d) => handlers.postProfileUpdate(d)), "POST");
  app.api("/api/themes/catalog", wrapSidecarJson("GET /api/themes/catalog", (d) => handlers.getThemesCatalog(d)), "GET");
  app.api("/api/themes/install", wrapSidecarJson("POST /api/themes/install", (d) => handlers.postThemesInstall(d)), "POST");
  app.api("/api/themes/fonts/resolve", wrapSidecarJson("POST /api/themes/fonts/resolve", (d) => handlers.postThemeFontsResolve(d)), "POST");

  registerSidecarLibraryRoutes(app, wrapSidecarJson, handlers);

  const { ResponseClass, securityHeaders = {} } = options;
  if (!ResponseClass) return;

  const jsonErr = (err) => new ResponseClass(
    JSON.stringify({ error: err?.message || "Internal Server Error" }),
    { contentType: "application/json; charset=utf-8", status: mapStudioErrorStatus(err), headers: { ...securityHeaders, "Cache-Control": "no-store" } }
  );

  app.api("/api/fonts/css", (d) => {
    try {
      return new ResponseClass(handlers.getFontsCss(d), { contentType: "text/css; charset=utf-8", status: 200, headers: { ...securityHeaders, "Cache-Control": "no-store" } });
    } catch (err) { return jsonErr(err); }
  }, "GET");

  const serveFont = (d) => {
    try {
      const resolved = handlers.resolveFontAsset(d);
      const body = readBoundedAssetBuffer(resolved.filePath, resolved.sizeBytes, "Font asset");
      return new ResponseClass(body, { contentType: resolved.contentType, status: 200, headers: { ...securityHeaders, "Cache-Control": "public, max-age=3600" } });
    } catch (err) { return jsonErr(err); }
  };
  app.api("/api/fonts", serveFont, "GET");
  app.api("/api/fonts/:filename", serveFont, "GET");

  app.api("/api/voices/audition", (d) => {
    try {
      const resolved = handlers.resolveVoiceAudition(d);
      const body = readBoundedAssetBuffer(resolved.filePath, resolved.sizeBytes, "Voice audition audio");
      return new ResponseClass(body, { contentType: resolved.contentType, status: 200, headers: { ...securityHeaders, "Cache-Control": "no-store" } });
    } catch (err) { return jsonErr(err); }
  }, "GET");
}

/**
 * Intercept raw CSS/WOFF2/audio asset requests safely with error boundaries, size caps, and optional token checks.
 */
export function handleRawAssetRequest({ req, res, url, handlers, securityHeaders, sendJson, expectedToken = null }) {
  try {
    if (url.pathname === "/api/fonts/css") {
      if (req.method !== "GET" && req.method !== "HEAD") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
      assertSidecarToken(req, url, expectedToken);
      const css = handlers.getFontsCss(Object.fromEntries(url.searchParams.entries()));
      res.writeHead(200, { ...securityHeaders, "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" });
      res.end(req.method === "HEAD" ? undefined : css);
      return true;
    }
    const fontFilename = extractFontFilename(url.pathname, url.searchParams);
    if (fontFilename !== null) {
      if (req.method !== "GET" && req.method !== "HEAD") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
      assertSidecarToken(req, url, expectedToken);
      const resolved = handlers.resolveFontAsset({ ...Object.fromEntries(url.searchParams.entries()), filename: fontFilename });
      if (resolved.sizeBytes > MAX_RAW_ASSET_BYTES) { sendJson(res, 413, { error: "Font asset exceeds max allowed size" }); return true; }
      res.writeHead(200, { ...securityHeaders, "Content-Type": resolved.contentType, "Content-Length": resolved.sizeBytes, "Cache-Control": "public, max-age=3600" });
      if (req.method === "HEAD") { res.end(); return true; }
      pipeSafeAssetStream(req, res, resolved.filePath);
      return true;
    }
    if (url.pathname === "/api/voices/audition") {
      if (req.method !== "GET" && req.method !== "HEAD") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
      assertSidecarToken(req, url, expectedToken);
      const resolved = handlers.resolveVoiceAudition(Object.fromEntries(url.searchParams.entries()));
      if (resolved.sizeBytes > MAX_RAW_ASSET_BYTES) { sendJson(res, 413, { error: "Voice audition audio exceeds max allowed size" }); return true; }
      res.writeHead(200, { ...securityHeaders, "Content-Type": resolved.contentType, "Content-Length": resolved.sizeBytes, "Cache-Control": "no-store" });
      if (req.method === "HEAD") { res.end(); return true; }
      pipeSafeAssetStream(req, res, resolved.filePath);
      return true;
    }
    return false;
  } catch (err) {
    const status = mapStudioErrorStatus(err);
    sendJson(res, status, { error: err?.message || "Internal Server Error" });
    return true;
  }
}

/**
 * Handle SSE /api/events and interactive HTTP routes in standalone Studio server mode.
 * Returns true if the request was handled.
 */
export async function handleStandaloneActionRequest({
  req, res, url, handlers, securityHeaders, sendJson,
  assertLocalStandaloneRequest, readJsonBody, sseClients = null
}) {
  if (url.pathname === "/api/events") {
    assertLocalStandaloneRequest(req);
    return handleSseEventsRequest({ req, res, url, handlers, securityHeaders, sendJson, sseClients });
  }
  if (await handleStandaloneLibraryRequest({ req, res, url, handlers, sendJson, assertLocalStandaloneRequest, readJsonBody })) {
    return true;
  }
  const writeRoutes = {
    "/api/media-review/decision": handlers.postMediaReviewDecision,
    "/api/notes/delete": handlers.postDeleteReviewNote,
    "/api/notes/promote": handlers.postPromoteReviewNote,
    "/api/rules/update": handlers.postUpdateLearnedRule,
    "/api/rules/delete": handlers.postDeleteLearnedRule,
    "/api/script/segment": handlers.postPatchScriptSegment,
    "/api/jobs/cancel": handlers.postCancelJob,
    "/api/voices/select": handlers.postSelectVoice,
    "/api/profile/update": handlers.postProfileUpdate,
    "/api/themes/install": handlers.postThemesInstall,
    "/api/themes/fonts/resolve": handlers.postThemeFontsResolve
  };
  if (Object.hasOwn(writeRoutes, url.pathname)) {
    if (req.method !== "POST") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
    assertLocalStandaloneRequest(req);
    const payload = await writeRoutes[url.pathname]({ ...Object.fromEntries(url.searchParams.entries()), ...(await readJsonBody(req)) });
    sendJson(res, 200, payload);
    return true;
  }
  if (url.pathname === "/api/notes") {
    assertLocalStandaloneRequest(req);
    const queryParams = Object.fromEntries(url.searchParams.entries());
    if (req.method === "GET") { sendJson(res, 200, handlers.getReviewNotes(queryParams)); return true; }
    if (req.method === "POST") { sendJson(res, 200, handlers.postReviewNote({ ...queryParams, ...(await readJsonBody(req)) })); return true; }
    sendJson(res, 405, { error: "Method Not Allowed" });
    return true;
  }
  const getRoutes = {
    "/api/jobs/logs": handlers.getJobLogs,
    "/api/voices": handlers.getVoices,
    "/api/axes": handlers.getAxes,
    "/api/themes/catalog": handlers.getThemesCatalog
  };
  if (Object.hasOwn(getRoutes, url.pathname)) {
    if (req.method !== "GET") { sendJson(res, 405, { error: "Method Not Allowed" }); return true; }
    assertLocalStandaloneRequest(req);
    sendJson(res, 200, await getRoutes[url.pathname](Object.fromEntries(url.searchParams.entries())));
    return true;
  }
  if (
    url.pathname === "/api/fonts/css" || url.pathname === "/api/fonts" ||
    url.pathname.startsWith("/api/fonts/") || url.pathname === "/api/voices/audition"
  ) {
    assertLocalStandaloneRequest(req);
    return handleRawAssetRequest({ req, res, url, handlers, securityHeaders, sendJson });
  }
  return false;
}
