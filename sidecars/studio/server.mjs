import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runDoctor } from "../../lib/doctor.js";
import { VctStore } from "../../lib/store.js";
import { MediaSecurityError, collectStudioState, refreshStudioDoctor, resolveSafeMediaFile, streamSafeMediaResponse } from "../../lib/studio-state.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, "..", "..");

const BASE_SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
});

const HTML_SECURITY_HEADERS = Object.freeze({
  ...BASE_SECURITY_HEADERS,
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'"
});

function readStaticAsset(filePath) {
  return fs.readFileSync(filePath);
}

async function loadSidecarSdk(env = process.env) {
  const candidates = [
    env.ANTIGRAVITY_SIDECAR_SDK_PATH,
    "sidecar_sdk",
    path.join(os.homedir(), ".gemini", "config", "node_modules", "sidecar_sdk", "index.mjs")
  ].filter((c) => typeof c === "string" && c.trim().length > 0);

  for (const candidate of candidates) {
    try {
      const target =
        candidate === "sidecar_sdk"
          ? candidate
          : fs.existsSync(candidate)
            ? pathToFileURL(path.resolve(candidate)).href
            : null;
      if (!target) continue;
      const sdk = await import(target);
      if (sdk?.SidecarApp && sdk?.Response) {
        return { SidecarApp: sdk.SidecarApp, ResponseClass: sdk.Response };
      }
    } catch {
      // Try next sidecar_sdk candidate or fall back to standalone HTTP server
    }
  }
  return { SidecarApp: null, ResponseClass: null };
}

function resolveDefaultWorkspace(explicitCwd, store, env = process.env) {
  if (explicitCwd && typeof explicitCwd === "string" && explicitCwd.trim()) {
    return path.resolve(explicitCwd.trim());
  }
  const envRoot = env.VCT_WORKSPACE_DIR || env.ANTIGRAVITY_PROJECT_ROOT;
  if (envRoot && envRoot.trim() && fs.existsSync(envRoot.trim())) {
    return path.resolve(envRoot.trim());
  }
  const procCwd = path.resolve(process.cwd());
  if (procCwd.toLowerCase() !== __dirname.toLowerCase() && procCwd.toLowerCase() !== PLUGIN_ROOT.toLowerCase()) {
    return procCwd;
  }
  try {
    const latest = store.db.prepare("SELECT worktree FROM projects ORDER BY updated_at DESC LIMIT 1").get();
    if (latest?.worktree && fs.existsSync(latest.worktree)) {
      return path.resolve(latest.worktree);
    }
  } catch {
    // Fall back to process.cwd() if projects table query fails
  }
  return procCwd;
}

function parseWorkspaceParam(rawWorkspace, defaultWorkspace, lockWorkspace) {
  if (lockWorkspace || typeof rawWorkspace !== "string" || !rawWorkspace.trim()) {
    return defaultWorkspace;
  }
  const trimmed = rawWorkspace.trim();
  let fsPath = trimmed;
  if (/^file:\/\//i.test(trimmed)) {
    try {
      fsPath = fileURLToPath(trimmed);
    } catch {
      throw new MediaSecurityError("Invalid workspace file URI", 400);
    }
  }
  const resolved = path.resolve(fsPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    throw new MediaSecurityError("Requested workspace directory does not exist", 400);
  }
  return resolved;
}

function createStudioHandlers({ store, defaultWorkspace, lockWorkspace, doctorRunner, env = process.env }) {
  const fullReportCache = new Map();
  const inFlightDoctor = new Map();

  const runDoctorOnce = async (workspaceRoot) => {
    const key = workspaceRoot.toLowerCase();
    if (inFlightDoctor.has(key)) {
      return inFlightDoctor.get(key);
    }
    const task = refreshStudioDoctor({
      store,
      cwd: workspaceRoot,
      doctorRunner,
      env
    }).finally(() => {
      inFlightDoctor.delete(key);
    });
    inFlightDoctor.set(key, task);
    const result = await task;
    fullReportCache.set(key, result.fullReport);
    return result;
  };

  const getPublicState = async (params = {}) => {
    const workspaceRoot = parseWorkspaceParam(params.workspace, defaultWorkspace, lockWorkspace);
    const refresh = params.refresh === true || params.refresh === "1" || params.refresh === "true";
    const key = workspaceRoot.toLowerCase();

    if (refresh) {
      await runDoctorOnce(workspaceRoot);
    }

    const state = await collectStudioState({
      store,
      cwd: workspaceRoot,
      doctorRunner: async (opts) => {
        const result = await runDoctorOnce(opts.cwd || workspaceRoot);
        return result.fullReport;
      },
      refresh: false,
      probeIfMissing: true,
      cachedFullReport: fullReportCache.get(key) || null,
      env
    });

    const { _fullDoctorReport, ...publicState } = state;
    if (_fullDoctorReport) {
      fullReportCache.set(key, _fullDoctorReport);
    }
    return publicState;
  };

  const postDoctorRefresh = async (params = {}) => {
    const workspaceRoot = parseWorkspaceParam(params.workspace, defaultWorkspace, lockWorkspace);
    const probed = await runDoctorOnce(workspaceRoot);
    return {
      ok: true,
      refreshed: true,
      workspace: workspaceRoot,
      runtimeHealth: probed.runtimeHealth
    };
  };

  const resolveMediaAsset = (params = {}) => {
    const workspaceRoot = parseWorkspaceParam(params.workspace, defaultWorkspace, lockWorkspace);
    return resolveSafeMediaFile(workspaceRoot, params.path);
  };

  const getMediaAsset = (params = {}) => {
    const resolved = resolveMediaAsset(params);
    return {
      status: 200,
      contentType: resolved.contentType,
      body: fs.readFileSync(resolved.filePath),
      headers: { ...BASE_SECURITY_HEADERS, "Accept-Ranges": "none", "Cache-Control": "no-store" }
    };
  };

  const staticPages = {
    "/": { file: path.join(__dirname, "index.html"), contentType: "text/html; charset=utf-8", headers: HTML_SECURITY_HEADERS },
    "/index.html": { file: path.join(__dirname, "index.html"), contentType: "text/html; charset=utf-8", headers: HTML_SECURITY_HEADERS },
    "/styles.css": { file: path.join(__dirname, "styles.css"), contentType: "text/css; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/lightbox.js": { file: path.join(__dirname, "lightbox.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/overview-view.js": { file: path.join(__dirname, "overview-view.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/jobs-view.js": { file: path.join(__dirname, "jobs-view.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/script-view.js": { file: path.join(__dirname, "script-view.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/app.js": { file: path.join(__dirname, "app.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/icon.svg": { file: path.join(PLUGIN_ROOT, "assets", "icon.svg"), contentType: "image/svg+xml; charset=utf-8", headers: BASE_SECURITY_HEADERS }
  };

  return { staticPages, getPublicState, postDoctorRefresh, getMediaAsset, resolveMediaAsset };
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
  const ownsStore = !store;
  const activeStore = store || new VctStore({ cwd: cwd || process.cwd() });

  try {
    const defaultWorkspace = resolveDefaultWorkspace(cwd, activeStore, env);
    const handlers = createStudioHandlers({
      store: activeStore,
      defaultWorkspace,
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
        store: activeStore,
        async close() {
          await app.close();
          if (ownsStore) activeStore.close();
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
      store: activeStore,
      async close() {
        await new Promise((resolve) => server.close(() => resolve()));
        if (ownsStore) activeStore.close();
      }
    };
  } catch (err) {
    if (ownsStore) {
      activeStore.close();
    }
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
