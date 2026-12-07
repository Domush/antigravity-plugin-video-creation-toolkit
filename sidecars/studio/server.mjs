import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runDoctor } from "../../lib/doctor.js";
import { VctGlobalStore, VctStoreRegistry } from "../../lib/store.js";
import { MediaSecurityError, streamSafeMediaResponse } from "../../lib/studio-state.js";
import {
  BASE_SECURITY_HEADERS,
  createStudioHandlers,
  loadSidecarSdk,
  resolveDefaultWorkspace
} from "./handlers.mjs";

function readStaticAsset(filePath) {
  return fs.readFileSync(filePath);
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
    let raw = "";
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new MediaSecurityError("Request body too large", 413));
        req.destroy();
        return;
      }
      raw += chunk;
    });
    req.on("end", () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        resolve(parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {});
      } catch {
        reject(new MediaSecurityError("Invalid JSON request body", 400));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

/**
 * Start the Studio sidecar server using Antigravity SidecarApp when available,
 * or a standalone 127.0.0.1 HTTP server otherwise.
 */
export async function startStudioServer({
  cwd = null, store = null, doctorRunner = runDoctor, port = null, host = "127.0.0.1",
  lockWorkspace = Boolean(cwd), forceStandalone = false, env = process.env
} = {}) {
  const storeRegistry = new VctStoreRegistry(store || null, { env });
  let globalStore = null;
  const getGlobalStore = () => {
    if (store) return store;
    if (!globalStore || globalStore._closed) {
      globalStore = new VctGlobalStore({ env });
    }
    return globalStore;
  };

  const closeOwnedStores = () => {
    storeRegistry.closeAll();
    if (globalStore) {
      globalStore.close();
      globalStore = null;
    }
  };

  try {
    const handlers = createStudioHandlers({
      getStoreForWorkspace: (ws) => storeRegistry.getStore(ws),
      getGlobalStore,
      resolveFallbackWorkspace: () => resolveDefaultWorkspace(cwd, store, env),
      lockWorkspace,
      doctorRunner,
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

      const wrapSidecarJson = (handler) => async (data) => {
        try {
          const payload = await handler(data);
          return new ResponseClass(JSON.stringify(payload), {
            contentType: "application/json; charset=utf-8",
            status: 200,
            headers: { ...BASE_SECURITY_HEADERS, "Cache-Control": "no-store" }
          });
        } catch (err) {
          const status = err instanceof MediaSecurityError ? err.statusCode : 500;
          return new ResponseClass(JSON.stringify({ error: err?.message || "Internal Server Error" }), {
            contentType: "application/json; charset=utf-8",
            status,
            headers: { ...BASE_SECURITY_HEADERS, "Cache-Control": "no-store" }
          });
        }
      };

      app.api("/api/state", wrapSidecarJson((data) => handlers.getPublicState(data)), "GET");
      app.api("/api/doctor/refresh", wrapSidecarJson((data) => handlers.postDoctorRefresh(data)), "POST");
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
          return new ResponseClass(JSON.stringify({ error: err?.message || "Internal Server Error" }), {
            contentType: "application/json; charset=utf-8",
            status,
            headers: BASE_SECURITY_HEADERS
          });
        }
      }, "GET");

      const server = await app.run();
      const addr = server?.address();
      return {
        mode: "sidecar",
        host: "127.0.0.1",
        port: addr?.port ?? Number(env.ANTIGRAVITY_SIDECAR_WEB_PORT),
        url: `http://127.0.0.1:${addr?.port ?? env.ANTIGRAVITY_SIDECAR_WEB_PORT}`,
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
          const queryParams = Object.fromEntries(url.searchParams.entries());
          const bodyParams = await readJsonBody(req);
          const payload = await handlers.postDoctorRefresh({ ...queryParams, ...bodyParams });
          sendJson(res, 200, payload);
          return;
        }

        if (url.pathname === "/api/media") {
          if (req.method !== "GET" && req.method !== "HEAD") {
            sendJson(res, 405, { error: "Method Not Allowed" });
            return;
          }
          const params = Object.fromEntries(url.searchParams.entries());
          const resolved = handlers.resolveMediaAsset(params);
          streamSafeMediaResponse(req, res, resolved, BASE_SECURITY_HEADERS);
          return;
        }

        sendJson(res, 404, { error: "Not Found" });
      } catch (err) {
        const status = err instanceof MediaSecurityError ? err.statusCode : 500;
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

    return {
      mode: "standalone",
      host,
      port: boundPort,
      url: `http://${host}:${boundPort}`,
      app: null,
      server,
      store: store || null,
      async close() {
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
