import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runDoctor } from "../../lib/doctor.js";
import { VctGlobalStore, VctStoreRegistry } from "../../lib/store.js";
import { MediaSecurityError, streamSafeMediaResponse } from "../../lib/studio-state.js";
import { handleRawAssetRequest, handleSseEventsRequest, handleStandaloneActionRequest, registerSidecarActionRoutes, tokensMatch } from "../../lib/studio-events.js";
import {
  BASE_SECURITY_HEADERS,
  createStudioHandlers,
  loadSidecarSdk,
  resolveDefaultWorkspace
} from "./handlers.mjs";

function readStaticAsset(filePath) {
  return fs.readFileSync(filePath);
}

function handleFaviconRequest(req, res, pathname) {
  if (pathname !== "/favicon.ico" || (req.method !== "GET" && req.method !== "HEAD")) return false;
  res.writeHead(204, BASE_SECURITY_HEADERS);
  res.end();
  return true;
}

function sendJson(res, status, payload) {
  res.writeHead(status, {
    ...BASE_SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
  res.end(JSON.stringify(payload));
}

function readJsonBody(req, maxBytes = 1024 * 1024) {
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
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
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

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

function assertLocalStandaloneRequest(req) {
  const hostHeader = req.headers?.host;
  if (typeof hostHeader === "string" && hostHeader.trim()) {
    let parsedHost;
    try {
      parsedHost = new URL(`http://${hostHeader.trim()}`);
    } catch {
      throw new MediaSecurityError("Invalid Host header", 403);
    }
    if (!LOOPBACK_HOSTS.has(parsedHost.hostname.toLowerCase())) {
      throw new MediaSecurityError("Forbidden Host header", 403);
    }
  }
  const originHeader = req.headers?.origin;
  if (typeof originHeader === "string" && originHeader.trim()) {
    let parsedOrigin;
    try {
      parsedOrigin = new URL(originHeader.trim());
    } catch {
      throw new MediaSecurityError("Forbidden Origin header", 403);
    }
    if (
      (parsedOrigin.protocol !== "http:" && parsedOrigin.protocol !== "https:") ||
      !LOOPBACK_HOSTS.has(parsedOrigin.hostname.toLowerCase())
    ) {
      throw new MediaSecurityError("Forbidden cross-origin request", 403);
    }
  }
}

function handleSidecarMediaRequest(req, res, url, handlers, expectedToken) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    sendJson(res, 405, { error: "Method Not Allowed" });
    return;
  }
  if (expectedToken) {
    const provided = req.headers?.["x-sidecar-token"] || url.searchParams.get("token");
    if (!tokensMatch(provided, expectedToken)) {
      sendJson(res, 401, { error: "unauthorized" });
      return;
    }
  }
  try {
    const params = Object.fromEntries(url.searchParams.entries());
    const resolved = handlers.resolveMediaAsset(params);
    streamSafeMediaResponse(req, res, resolved, BASE_SECURITY_HEADERS, url.searchParams.get("range"));
  } catch (err) {
    const status = err instanceof MediaSecurityError ? err.statusCode : 500;
    if (status >= 500) {
      console.error(`[vct studio sidecar] GET /api/media failed (${status}): ${err?.stack || err?.message || err}`);
    }
    sendJson(res, status, { error: err?.message || "Internal Server Error" });
  }
}

/**
 * Start the Studio sidecar server using Antigravity SidecarApp when available,
 * or a standalone 127.0.0.1 HTTP server otherwise.
 */
export async function startStudioServer({
  cwd = null, store = null, doctorRunner = runDoctor, port = null, host = "127.0.0.1",
  lockWorkspace = Boolean(cwd), forceStandalone = false, openLauncher = null, env = process.env
} = {}) {
  const storeRegistry = new VctStoreRegistry(store || null, { env });
  let globalStore = null;
  const getGlobalStore = () => {
    if (store) {
      return typeof store.listGlobalRules === "function"
        ? store
        : typeof store.getGlobalStore === "function"
          ? store.getGlobalStore()
          : null;
    }
    if (!globalStore || globalStore._closed) {
      globalStore = new VctGlobalStore({ env });
    }
    return globalStore;
  };

  const sseClients = new Set();
  const closeSseClients = () => {
    for (const cleanup of Array.from(sseClients)) cleanup();
    sseClients.clear();
  };
  const closeOwnedStores = () => {
    closeSseClients();
    storeRegistry.closeAll();
    if (globalStore) {
      globalStore.close();
      globalStore = null;
    }
  };

  let boundServerPort = null;

  try {
    const handlers = createStudioHandlers({
      getStoreForWorkspace: (ws) => storeRegistry.getStore(ws),
      getGlobalStore,
      closeStoresExcept: (ws) => storeRegistry.closeExcept(ws),
      resolveFallbackWorkspace: () => resolveDefaultWorkspace(cwd, store, env),
      lockWorkspace,
      doctorRunner,
      openLauncher,
      getServerPort: () => boundServerPort,
      env
    });

    const { SidecarApp, ResponseClass } = forceStandalone
      ? { SidecarApp: null, ResponseClass: null }
      : await loadSidecarSdk(env);
    const isSidecarEnv = Boolean(
      !forceStandalone && env.ANTIGRAVITY_LS_ADDRESS && env.ANTIGRAVITY_CSRF_TOKEN &&
        env.ANTIGRAVITY_SIDECAR_WEB_PORT && SidecarApp && ResponseClass
    );

    if (isSidecarEnv) {
      const app = new SidecarApp();

      for (const [routePath, asset] of Object.entries(handlers.staticPages)) {
        app.page(routePath, () => new ResponseClass(readStaticAsset(asset.file), {
          contentType: asset.contentType,
          status: 200,
          headers: asset.headers
        }));
      }

      const wrapSidecarJson = (routeLabel, handler) => async (data) => {
        try {
          const payload = await handler(data);
          return new ResponseClass(JSON.stringify(payload), {
            contentType: "application/json; charset=utf-8",
            status: 200,
            headers: { ...BASE_SECURITY_HEADERS, "Cache-Control": "no-store" }
          });
        } catch (err) {
          const status = err instanceof MediaSecurityError ? err.statusCode : 500;
          if (status >= 500) {
            console.error(`[vct studio sidecar] ${routeLabel} failed (${status}): ${err?.stack || err?.message || err}`);
          }
          return new ResponseClass(JSON.stringify({ error: err?.message || "Internal Server Error" }), {
            contentType: "application/json; charset=utf-8",
            status,
            headers: { ...BASE_SECURITY_HEADERS, "Cache-Control": "no-store" }
          });
        }
      };

      app.api("/api/state", wrapSidecarJson("GET /api/state", (data) => handlers.getPublicState(data)), "GET");
      app.api("/api/doctor/refresh", wrapSidecarJson("POST /api/doctor/refresh", (data) => handlers.postDoctorRefresh(data)), "POST");
      app.api("/api/open", wrapSidecarJson("POST /api/open", (data) => handlers.postOpenTarget(data)), "POST");
      registerSidecarActionRoutes(app, wrapSidecarJson, handlers, { ResponseClass, securityHeaders: BASE_SECURITY_HEADERS });
      app.api("/api/preview", (data) => {
        try {
          const preview = handlers.getPreviewHtmlAsset(data);
          return new ResponseClass(preview.body, {
            contentType: preview.contentType,
            status: preview.status,
            headers: preview.headers
          });
        } catch (err) {
          const status = err instanceof MediaSecurityError ? err.statusCode : 500;
          if (status >= 500) {
            console.error(`[vct studio sidecar] GET /api/preview failed (${status}): ${err?.stack || err?.message || err}`);
          }
          return new ResponseClass(JSON.stringify({ error: err?.message || "Internal Server Error" }), {
            contentType: "application/json; charset=utf-8",
            status,
            headers: BASE_SECURITY_HEADERS
          });
        }
      }, "GET");
      app.api("/api/media", (data) => {
        try {
          const media = handlers.getMediaAsset(data);
          return new ResponseClass(media.body, {
            contentType: media.contentType,
            status: media.status,
            headers: media.headers
          });
        } catch (err) {
          const status = err instanceof MediaSecurityError ? err.statusCode : 500;
          if (status >= 500) {
            console.error(`[vct studio sidecar] GET /api/media failed (${status}): ${err?.stack || err?.message || err}`);
          }
          return new ResponseClass(JSON.stringify({ error: err?.message || "Internal Server Error" }), {
            contentType: "application/json; charset=utf-8",
            status,
            headers: BASE_SECURITY_HEADERS
          });
        }
      }, "GET");

      const server = await app.run();
      if (server && typeof server.listeners === "function") {
        const sdkListeners = server.listeners("request");
        server.removeAllListeners("request");
        server.on("request", (req, res) => {
          let parsedUrl;
          try {
            parsedUrl = new URL(req.url || "/", "http://127.0.0.1");
          } catch {
            sendJson(res, 400, { error: "Invalid request URL" });
            return;
          }
          if (handleFaviconRequest(req, res, parsedUrl.pathname)) return;
          if (parsedUrl.pathname === "/api/events") {
            const expectedToken = env.ANTIGRAVITY_SIDECAR_UI_TOKEN;
            if (expectedToken) {
              const provided = req.headers?.["x-sidecar-token"] || parsedUrl.searchParams.get("token");
              if (!tokensMatch(provided, expectedToken)) {
                sendJson(res, 401, { error: "unauthorized" });
                return;
              }
            }
            handleSseEventsRequest({ req, res, url: parsedUrl, handlers, securityHeaders: BASE_SECURITY_HEADERS, sendJson, sseClients });
            return;
          }
          if (parsedUrl.pathname === "/api/media") {
            handleSidecarMediaRequest(req, res, parsedUrl, handlers, env.ANTIGRAVITY_SIDECAR_UI_TOKEN);
            return;
          }
          if (parsedUrl.pathname === "/api/fonts" || parsedUrl.pathname === "/api/fonts/css" || parsedUrl.pathname.startsWith("/api/fonts/") || parsedUrl.pathname === "/api/voices/audition") {
            if (handleRawAssetRequest({ req, res, url: parsedUrl, handlers, securityHeaders: BASE_SECURITY_HEADERS, sendJson, expectedToken: env.ANTIGRAVITY_SIDECAR_UI_TOKEN || null })) {
              return;
            }
          }
          for (const listener of sdkListeners) {
            listener.call(server, req, res);
          }
        });
      }
      const addr = server?.address();
      boundServerPort = addr?.port ?? Number(env.ANTIGRAVITY_SIDECAR_WEB_PORT);
      return {
        mode: "sidecar",
        host: "127.0.0.1",
        port: boundServerPort,
        url: `http://127.0.0.1:${boundServerPort}`,
        app,
        server,
        store: store || null,
        async close() {
          await app.close();
          closeOwnedStores();
        }
      };
    }

    const parsedPort = port !== null && port !== undefined ? Number(port) : Number(env.PORT || 8787);
    const server = http.createServer(async (req, res) => {
      try {
        const url = new URL(req.url || "/", `http://${host}:${parsedPort || 80}`);

        if (handleFaviconRequest(req, res, url.pathname)) return;

        if (req.method === "GET" && url.pathname === "/preload.js") {
          res.writeHead(200, { ...BASE_SECURITY_HEADERS, "Content-Type": "application/javascript; charset=utf-8" });
          res.end("// Standalone mode: Antigravity host sidecar bridge not active.\n");
          return;
        }

        if (req.method === "GET" && Object.hasOwn(handlers.staticPages, url.pathname)) {
          const asset = handlers.staticPages[url.pathname];
          res.writeHead(200, { ...asset.headers, "Content-Type": asset.contentType });
          res.end(readStaticAsset(asset.file));
          return;
        }

        if (url.pathname === "/api/state") {
          if (req.method !== "GET") {
            sendJson(res, 405, { error: "Method Not Allowed" });
            return;
          }
          assertLocalStandaloneRequest(req);
          const params = Object.fromEntries(url.searchParams.entries());
          const payload = await handlers.getPublicState(params);
          sendJson(res, 200, payload);
          return;
        }

        if (url.pathname === "/api/doctor/refresh") {
          if (req.method !== "POST") {
            sendJson(res, 405, { error: "Method Not Allowed" });
            return;
          }
          assertLocalStandaloneRequest(req);
          const queryParams = Object.fromEntries(url.searchParams.entries());
          const bodyParams = await readJsonBody(req);
          const payload = await handlers.postDoctorRefresh({ ...queryParams, ...bodyParams });
          sendJson(res, 200, payload);
          return;
        }

        if (url.pathname === "/api/open") {
          if (req.method !== "POST") {
            sendJson(res, 405, { error: "Method Not Allowed" });
            return;
          }
          assertLocalStandaloneRequest(req);
          const queryParams = Object.fromEntries(url.searchParams.entries());
          const bodyParams = await readJsonBody(req);
          const payload = await handlers.postOpenTarget({ ...queryParams, ...bodyParams });
          sendJson(res, 200, payload);
          return;
        }

        if (
          await handleStandaloneActionRequest({
            req,
            res,
            url,
            handlers,
            securityHeaders: BASE_SECURITY_HEADERS,
            sendJson,
            assertLocalStandaloneRequest,
            readJsonBody,
            sseClients
          })
        ) {
          return;
        }

        if (url.pathname === "/api/preview") {
          if (req.method !== "GET" && req.method !== "HEAD") {
            sendJson(res, 405, { error: "Method Not Allowed" });
            return;
          }
          assertLocalStandaloneRequest(req);
          const params = Object.fromEntries(url.searchParams.entries());
          const preview = handlers.getPreviewHtmlAsset(params);
          res.writeHead(preview.status, { ...preview.headers, "Content-Type": preview.contentType });
          res.end(req.method === "HEAD" ? undefined : preview.body);
          return;
        }

        if (url.pathname === "/api/media") {
          if (req.method !== "GET" && req.method !== "HEAD") {
            sendJson(res, 405, { error: "Method Not Allowed" });
            return;
          }
          assertLocalStandaloneRequest(req);
          const params = Object.fromEntries(url.searchParams.entries());
          const resolved = handlers.resolveMediaAsset(params);
          streamSafeMediaResponse(req, res, resolved, BASE_SECURITY_HEADERS, url.searchParams.get("range"));
          return;
        }

        sendJson(res, 404, { error: "Not Found" });
      } catch (err) {
        const status = err instanceof MediaSecurityError ? err.statusCode : 500;
        if (status >= 500) {
          console.error(`[vct studio sidecar] ${req.method} ${req.url} failed (${status}): ${err?.stack || err?.message || err}`);
        }
        sendJson(res, status, { error: err?.message || "Internal Server Error" });
      }
    });

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(parsedPort, host, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });

    const addr = server.address();
    const boundPort = typeof addr === "object" && addr ? addr.port : parsedPort;
    boundServerPort = boundPort;

    return {
      mode: "standalone",
      host,
      port: boundPort,
      url: `http://${host}:${boundPort}`,
      app: null,
      server,
      store: store || null,
      async close() {
        closeSseClients();
        server.closeAllConnections?.();
        await new Promise((resolve) => server.close(() => resolve()));
        closeOwnedStores();
      }
    };
  } catch (err) {
    closeOwnedStores();
    throw err;
  }
}

const isMain = Boolean(
  process.argv[1] &&
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase()
);

if (isMain) {
  startStudioServer()
    .then((handle) => {
      console.log(`[vct studio sidecar] (${handle.mode}) listening at ${handle.url}`);
      const shutdown = () => {
        handle.close().finally(() => process.exit(0));
      };
      process.once("SIGINT", shutdown);
      process.once("SIGTERM", shutdown);
    })
    .catch((err) => {
      console.error(`[vct studio sidecar] failed to start: ${err.message}`);
      process.exit(1);
    });
}
