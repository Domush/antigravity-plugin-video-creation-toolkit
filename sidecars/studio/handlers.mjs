import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readActiveWorkspace } from "../../hooks/hook-utils.js";
import { loadConfig } from "../../lib/config.js";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "../../lib/doctor.js";
import { isPluginRootPath } from "../../lib/store-schema.js";
import {
  MediaSecurityError,
  buildRuntimeHealthPayload,
  collectStudioState,
  collectWaitingStudioState,
  parseByteRangeHeader,
  refreshStudioDoctor,
  resolveSafeMediaFile
} from "../../lib/studio-state.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, "..", "..");

export const BASE_SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer"
});

export const HTML_SECURITY_HEADERS = Object.freeze({
  ...BASE_SECURITY_HEADERS,
  "Content-Security-Policy":
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' blob:; object-src 'none'; base-uri 'none'"
});

export async function loadSidecarSdk(env = process.env) {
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

export function resolveDefaultWorkspace(explicitCwd, _store = null, env = process.env) {
  if (explicitCwd && typeof explicitCwd === "string" && explicitCwd.trim()) {
    const resolved = path.resolve(explicitCwd.trim());
    return isPluginRootPath(resolved) ? null : resolved;
  }
  const envRoot = env.ANTIGRAVITY_PROJECT_ROOT || env.VCT_WORKSPACE_DIR;
  if (envRoot && envRoot.trim()) {
    const resolved = path.resolve(envRoot.trim());
    if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory() && !isPluginRootPath(resolved)) {
      return resolved;
    }
  }
  const activeWs = readActiveWorkspace(env);
  if (activeWs) {
    return activeWs;
  }
  const procCwd = path.resolve(process.cwd());
  if (!isPluginRootPath(procCwd) && fs.existsSync(procCwd)) {
    return procCwd;
  }
  return null;
}

export function parseWorkspaceParam(rawWorkspace, defaultWorkspace, lockWorkspace) {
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
  if (isPluginRootPath(resolved)) {
    return null;
  }
  return resolved;
}

export function createStudioHandlers({
  getStoreForWorkspace,
  getGlobalStore = null,
  defaultWorkspace = null,
  resolveFallbackWorkspace = null,
  lockWorkspace = false,
  doctorRunner,
  env = process.env
}) {
  const fullReportCache = new Map();
  const inFlightDoctor = new Map();

  const resolveWorkspace = (rawWorkspace) => {
    const fallback = typeof resolveFallbackWorkspace === "function" ? resolveFallbackWorkspace() : defaultWorkspace;
    return parseWorkspaceParam(rawWorkspace, fallback, lockWorkspace);
  };

  const runDoctorOnce = async (workspaceRoot) => {
    const key = workspaceRoot.toLowerCase();
    if (inFlightDoctor.has(key)) {
      return inFlightDoctor.get(key);
    }
    const task = refreshStudioDoctor({
      store: getStoreForWorkspace(workspaceRoot),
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
    const workspaceRoot = resolveWorkspace(params.workspace);
    const refresh = params.refresh === true || params.refresh === "1" || params.refresh === "true";

    if (!workspaceRoot) {
      const gs = typeof getGlobalStore === "function" ? getGlobalStore() : null;
      let summary = gs ? gs.getRuntimeCache(DOCTOR_CACHE_KEY) : null;
      let fullReport = fullReportCache.get("__global__") || null;
      if (refresh && typeof doctorRunner === "function") {
        const cfg = loadConfig({ cwd: null, env, createGlobalIfMissing: false });
        fullReport = await doctorRunner({ config: cfg, cwd: PLUGIN_ROOT, env });
        summary = summarizeDoctorReport(fullReport);
        if (gs) gs.setRuntimeCache(DOCTOR_CACHE_KEY, summary, { ttlMs: DOCTOR_CACHE_TTL_MS });
        fullReportCache.set("__global__", fullReport);
      }
      return collectWaitingStudioState({
        summary,
        fullReport,
        cached: !refresh && Boolean(summary),
        platform: fullReport?.platform || process.platform
      });
    }

    const key = workspaceRoot.toLowerCase();
    if (refresh) {
      await runDoctorOnce(workspaceRoot);
    }

    const state = await collectStudioState({
      store: getStoreForWorkspace(workspaceRoot),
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
    const workspaceRoot = resolveWorkspace(params.workspace);
    if (!workspaceRoot) {
      const gs = typeof getGlobalStore === "function" ? getGlobalStore() : null;
      const cfg = loadConfig({ cwd: null, env, createGlobalIfMissing: false });
      const fullReport = await doctorRunner({ config: cfg, cwd: PLUGIN_ROOT, env });
      const summary = summarizeDoctorReport(fullReport);
      if (gs) gs.setRuntimeCache(DOCTOR_CACHE_KEY, summary, { ttlMs: DOCTOR_CACHE_TTL_MS });
      fullReportCache.set("__global__", fullReport);
      return {
        ok: true,
        refreshed: true,
        workspace: null,
        workspaceMissing: true,
        runtimeHealth: buildRuntimeHealthPayload({
          summary,
          fullReport,
          platform: fullReport?.platform || process.platform,
          cached: false
        })
      };
    }

    const probed = await runDoctorOnce(workspaceRoot);
    return {
      ok: true,
      refreshed: true,
      workspace: workspaceRoot,
      workspaceMissing: false,
      runtimeHealth: probed.runtimeHealth
    };
  };

  const resolveMediaAsset = (params = {}) => {
    const workspaceRoot = resolveWorkspace(params.workspace);
    if (!workspaceRoot) {
      throw new MediaSecurityError("No active project workspace is open", 400);
    }
    return resolveSafeMediaFile(workspaceRoot, params.path);
  };

  const getMediaAsset = (params = {}) => {
    const resolved = resolveMediaAsset(params);
    const totalSize = resolved.sizeBytes;
    const parsedRange = parseByteRangeHeader(params.range, totalSize);
    if (parsedRange.kind === "unsatisfiable") {
      return {
        status: 416,
        contentType: "application/json; charset=utf-8",
        body: JSON.stringify({ error: "Range Not Satisfiable" }),
        headers: {
          ...BASE_SECURITY_HEADERS,
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes */${totalSize}`,
          "Cache-Control": "no-store"
        }
      };
    }

    if (parsedRange.kind === "partial") {
      const length = parsedRange.end - parsedRange.start + 1;
      const chunk = Buffer.allocUnsafe(length);
      const fd = fs.openSync(resolved.filePath, "r");
      try {
        fs.readSync(fd, chunk, 0, length, parsedRange.start);
      } finally {
        fs.closeSync(fd);
      }
      return {
        status: 206,
        contentType: resolved.contentType,
        body: chunk,
        headers: {
          ...BASE_SECURITY_HEADERS,
          "Accept-Ranges": "bytes",
          "Content-Length": String(length),
          "Content-Range": `bytes ${parsedRange.start}-${parsedRange.end}/${totalSize}`,
          "Cache-Control": "no-store"
        }
      };
    }

    return {
      status: 200,
      contentType: resolved.contentType,
      body: fs.readFileSync(resolved.filePath),
      headers: {
        ...BASE_SECURITY_HEADERS,
        "Accept-Ranges": "bytes",
        "Content-Length": String(totalSize),
        "Cache-Control": "no-store"
      }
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
