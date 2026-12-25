import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readActiveWorkspace } from "../../hooks/hook-utils.js";
import { loadConfig } from "../../lib/config.js";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "../../lib/doctor.js";
import { isPluginRootPath, normalizeWorktree } from "../../lib/store-schema.js";
import { buildUnbufferedMediaResponse } from "../../lib/studio-http.js";
import { launchSystemTarget, resolveOpenRequest } from "../../lib/studio-open.js";
import { sanitizeAndRewritePreviewHtml } from "../../lib/studio-preview.js";
import { resolveVideoPaths } from "../../lib/library-paths.js";
import { createStudioActionHandlers, readReviewNotes } from "../../lib/studio-actions.js";
import { sanitizeVoiceCatalog } from "../../lib/studio-brand-actions.js";
import { extractWavWaveform } from "../../lib/waveform.js";
import {
  MediaSecurityError,
  buildRuntimeHealthPayload,
  collectReadOnlyStudioState,
  collectStudioState,
  collectWaitingStudioState,
  refreshStudioDoctor,
  resolveSafeMediaFile,
  resolveSafePreviewHtmlFile
} from "../../lib/studio-state.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = path.resolve(__dirname, "..", "..");
const MAX_REPORT_CACHE_ENTRIES = 20;

export const PREVIEW_HTML_SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Content-Security-Policy":
    "default-src 'none'; script-src 'none'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; object-src 'none'; base-uri 'none'"
});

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
    } catch (err) {
      if (err?.code !== "ERR_MODULE_NOT_FOUND" && err?.code !== "MODULE_NOT_FOUND") {
        console.warn(`Failed to load sidecar SDK candidate "${candidate}":`, err?.message || err);
      }
    }
  }
  return { SidecarApp: null, ResponseClass: null };
}

function isExistingDirectory(dirPath) {
  try {
    return fs.statSync(dirPath).isDirectory();
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return false;
    console.warn(`Directory check failed for "${dirPath}":`, err?.message || err);
    throw err;
  }
}

export function resolveDefaultWorkspace(explicitCwd, _store = null, env = process.env) {
  if (explicitCwd && typeof explicitCwd === "string" && explicitCwd.trim()) {
    const resolved = path.resolve(explicitCwd.trim());
    return isPluginRootPath(resolved) ? null : resolved;
  }
  const envRoot = env.ANTIGRAVITY_PROJECT_ROOT || env.VCT_WORKSPACE_DIR;
  if (envRoot && envRoot.trim()) {
    const resolved = path.resolve(envRoot.trim());
    if (isExistingDirectory(resolved) && !isPluginRootPath(resolved)) {
      return resolved;
    }
  }
  const activeWs = readActiveWorkspace(env);
  if (activeWs) {
    return activeWs;
  }
  const procCwd = path.resolve(process.cwd());
  if (!isPluginRootPath(procCwd) && isExistingDirectory(procCwd)) {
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
  } else if (process.platform === "win32" && /^\/[a-zA-Z]:[\\/]/.test(trimmed)) {
    fsPath = trimmed.slice(1);
  }
  const resolved = path.resolve(fsPath);
  if (!isExistingDirectory(resolved)) {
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
  closeStoresExcept = null,
  defaultWorkspace = null,
  resolveFallbackWorkspace = null,
  lockWorkspace = false,
  doctorRunner,
  openLauncher = null,
  serverPort = null,
  getServerPort = null,
  env = process.env
}) {
  const fullReportCache = new Map();
  const inFlightDoctor = new Map();
  const activeWorkspaceRefs = new Map();

  const workspaceRefKey = (ws) => (ws ? normalizeWorktree(ws) : "__waiting__");

  const acquireWorkspaceRef = (ws) => {
    const key = workspaceRefKey(ws);
    activeWorkspaceRefs.set(key, (activeWorkspaceRefs.get(key) || 0) + 1);
    return key;
  };

  const releaseWorkspaceRef = (key) => {
    const next = (activeWorkspaceRefs.get(key) || 0) - 1;
    if (next <= 0) {
      activeWorkspaceRefs.delete(key);
    } else {
      activeWorkspaceRefs.set(key, next);
    }
  };

  const setBoundedReportCache = (key, value) => {
    if (!key || !value) return;
    if (fullReportCache.has(key)) {
      fullReportCache.delete(key);
    }
    fullReportCache.set(key, value);
    while (fullReportCache.size > MAX_REPORT_CACHE_ENTRIES) {
      const oldestKey = fullReportCache.keys().next().value;
      fullReportCache.delete(oldestKey);
    }
  };

  const resolveWorkspace = (rawWorkspace) => {
    const fallback = typeof resolveFallbackWorkspace === "function" ? resolveFallbackWorkspace() : defaultWorkspace;
    return parseWorkspaceParam(rawWorkspace, fallback, lockWorkspace);
  };

  const runDoctorOnce = async (workspaceRoot) => {
    const key = normalizeWorktree(workspaceRoot);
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
    setBoundedReportCache(key, result.fullReport);
    return result;
  };

  const getPublicState = async (params = {}) => {
    const workspaceRoot = resolveWorkspace(params.workspace);
    const refresh = params.refresh === true || params.refresh === "1" || params.refresh === "true";
    const refKey = acquireWorkspaceRef(workspaceRoot);

    try {
      if (typeof closeStoresExcept === "function" && activeWorkspaceRefs.size <= 1) {
        closeStoresExcept(workspaceRoot);
      }

      if (!workspaceRoot) {
        const gs = typeof getGlobalStore === "function" ? getGlobalStore() : null;
        let summary = gs ? gs.getRuntimeCache(DOCTOR_CACHE_KEY) : null;
        let fullReport = fullReportCache.get("__global__") || null;
        const cfg = loadConfig({ cwd: null, env, createGlobalIfMissing: false, allowMalformedConfig: true });
        const configWarnings = cfg?._sources?.warnings || [];
        if (refresh && typeof doctorRunner === "function") {
          fullReport = await doctorRunner({ config: cfg, cwd: PLUGIN_ROOT, env });
          summary = summarizeDoctorReport(fullReport);
          if (gs) gs.setRuntimeCache(DOCTOR_CACHE_KEY, summary, { ttlMs: DOCTOR_CACHE_TTL_MS });
          setBoundedReportCache("__global__", fullReport);
        }
        return collectWaitingStudioState({
          summary,
          fullReport,
          cached: !refresh && Boolean(summary),
          platform: fullReport?.platform || process.platform,
          configWarnings
        });
      }

      const key = normalizeWorktree(workspaceRoot);
      const vctExists = fs.existsSync(path.join(workspaceRoot, ".vct"));
      if (!vctExists) {
        const gs = typeof getGlobalStore === "function" ? getGlobalStore() : null;
        const readOnlyState = await collectReadOnlyStudioState({
          globalStore: gs,
          cwd: workspaceRoot,
          doctorRunner,
          refresh,
          probeIfMissing: true,
          cachedFullReport: fullReportCache.get(key) || null,
          env
        });
        const { _fullDoctorReport, ...publicReadOnly } = readOnlyState;
        if (_fullDoctorReport) {
          setBoundedReportCache(key, _fullDoctorReport);
        }
        return { ...publicReadOnly, voices: sanitizeVoiceCatalog(env), reviewNotes: readReviewNotes(workspaceRoot) };
      }

      if (refresh) {
        await runDoctorOnce(workspaceRoot);
      }

      const wsStore = getStoreForWorkspace(workspaceRoot);
      const state = await collectStudioState({
        store: wsStore,
        cwd: workspaceRoot,
        seriesId: params.seriesId || null,
        videoId: params.videoId || null,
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
        setBoundedReportCache(key, _fullDoctorReport);
      }
      const targetSeriesId = publicState.library?.targetSeriesId || publicState.library?.activeSeriesId || "default";
      const targetVideoId = publicState.library?.targetVideoId || publicState.library?.activeVideoId || "default";
      const targetVideoPaths = resolveVideoPaths(workspaceRoot, targetSeriesId, targetVideoId);
      const masterWavPath = path.join(targetVideoPaths.voiceoverDir, "voiceover.wav");
      let waveform = null;
      try {
        waveform = extractWavWaveform(masterWavPath, { barCount: 84 });
      } catch (err) {
        if (err?.code !== "ENOENT") {
          throw err;
        }
      }
      return {
        ...publicState,
        voiceover: publicState.voiceover ? { ...publicState.voiceover, waveform } : publicState.voiceover,
        voices: sanitizeVoiceCatalog(env),
        reviewNotes: readReviewNotes(workspaceRoot, { store: wsStore, seriesId: targetSeriesId, videoId: targetVideoId })
      };
    } finally {
      releaseWorkspaceRef(refKey);
    }
  };

  const postDoctorRefresh = async (params = {}) => {
    if (typeof doctorRunner !== "function") {
      throw new Error("Doctor runner is not configured");
    }
    const workspaceRoot = resolveWorkspace(params.workspace);
    const refKey = acquireWorkspaceRef(workspaceRoot);
    try {
      if (typeof closeStoresExcept === "function" && activeWorkspaceRefs.size <= 1) {
        closeStoresExcept(workspaceRoot);
      }
      if (!workspaceRoot || !fs.existsSync(path.join(workspaceRoot, ".vct"))) {
        const gs = typeof getGlobalStore === "function" ? getGlobalStore() : null;
        const cfg = loadConfig({ cwd: workspaceRoot || null, env, createGlobalIfMissing: false, allowMalformedConfig: true });
        const fullReport = await doctorRunner({ config: cfg, cwd: workspaceRoot || PLUGIN_ROOT, env });
        const summary = summarizeDoctorReport(fullReport);
        if (gs) gs.setRuntimeCache(DOCTOR_CACHE_KEY, summary, { ttlMs: DOCTOR_CACHE_TTL_MS });
        setBoundedReportCache(workspaceRoot ? normalizeWorktree(workspaceRoot) : "__global__", fullReport);
        return {
          ok: true,
          refreshed: true,
          workspace: workspaceRoot || null,
          workspaceMissing: !workspaceRoot,
          runtimeHealth: buildRuntimeHealthPayload({
            summary,
            fullReport,
            platform: fullReport?.platform || process.platform,
            cached: false,
            configWarnings: cfg?._sources?.warnings || []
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
    } finally {
      releaseWorkspaceRef(refKey);
    }
  };

  const resolveMediaAsset = (params = {}) => {
    const workspaceRoot = resolveWorkspace(params.workspace);
    if (!workspaceRoot) {
      throw new MediaSecurityError("No active project workspace is open", 400);
    }
    return resolveSafeMediaFile(workspaceRoot, params.path);
  };

  const getPreviewHtmlAsset = (params = {}) => {
    const workspaceRoot = resolveWorkspace(params.workspace);
    if (!workspaceRoot) {
      throw new MediaSecurityError("No active project workspace is open", 400);
    }
    const resolved = resolveSafePreviewHtmlFile(workspaceRoot, params.path);
    const rawHtml = fs.readFileSync(resolved.filePath, "utf8");
    const body = sanitizeAndRewritePreviewHtml(rawHtml, {
      workspaceRoot,
      previewFilePath: resolved.filePath
    });
    return {
      status: 200,
      contentType: resolved.contentType,
      body,
      headers: {
        ...PREVIEW_HTML_SECURITY_HEADERS,
        "Cache-Control": "no-store"
      }
    };
  };

  const postOpenTarget = async (params = {}) => {
    const workspaceRoot = resolveWorkspace(params.workspace);
    const activePort = typeof getServerPort === "function" ? getServerPort() : serverPort;
    const resolved = resolveOpenRequest({
      workspaceRoot,
      path: params.path,
      kind: params.kind,
      serverPort: activePort,
      uiToken: env.ANTIGRAVITY_SIDECAR_UI_TOKEN || null
    });

    if (typeof openLauncher === "function") {
      await openLauncher({
        target: resolved.target,
        kind: resolved.kind,
        workspaceRoot,
        filePath: resolved.filePath,
        relativePath: resolved.relativePath,
        isUrl: resolved.isUrl
      });
    } else {
      await launchSystemTarget(resolved.target, { env });
    }

    return {
      ok: true,
      opened: true,
      kind: resolved.kind,
      path: resolved.relativePath
    };
  };

  const getMediaAsset = (params = {}) => {
    const resolved = resolveMediaAsset(params);
    return buildUnbufferedMediaResponse(resolved, params.range, BASE_SECURITY_HEADERS);
  };

  const staticPages = {
    "/": { file: path.join(__dirname, "index.html"), contentType: "text/html; charset=utf-8", headers: HTML_SECURITY_HEADERS },
    "/index.html": { file: path.join(__dirname, "index.html"), contentType: "text/html; charset=utf-8", headers: HTML_SECURITY_HEADERS },
    "/styles.css": { file: path.join(__dirname, "styles.css"), contentType: "text/css; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/brand-styles.css": { file: path.join(__dirname, "brand-styles.css"), contentType: "text/css; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/library-styles.css": { file: path.join(__dirname, "library-styles.css"), contentType: "text/css; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/theme-sync.js": { file: path.join(__dirname, "theme-sync.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/media-loader.js": { file: path.join(__dirname, "media-loader.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/sections.js": { file: path.join(__dirname, "sections.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/clipboard.js": { file: path.join(__dirname, "clipboard.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/lightbox.js": { file: path.join(__dirname, "lightbox.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/brand-scope.js": { file: path.join(__dirname, "brand-scope.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/brand-preview.js": { file: path.join(__dirname, "brand-preview.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/brand-theme-panel.js": { file: path.join(__dirname, "brand-theme-panel.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/brand-editorial-panel.js": { file: path.join(__dirname, "brand-editorial-panel.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/brand-configurator.js": { file: path.join(__dirname, "brand-configurator.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/library-dialogs.js": { file: path.join(__dirname, "library-dialogs.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/library-switcher.js": { file: path.join(__dirname, "library-switcher.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/rules-view.js": { file: path.join(__dirname, "rules-view.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/overview-view.js": { file: path.join(__dirname, "overview-view.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/preview-css-lexer.js": { file: path.join(__dirname, "preview-css-lexer.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/preview-css-adapter.js": { file: path.join(__dirname, "preview-css-adapter.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/media-preview-sanitizer.js": { file: path.join(__dirname, "media-preview-sanitizer.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/media-review-view.js": { file: path.join(__dirname, "media-review-view.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/monitor-view.js": { file: path.join(__dirname, "monitor-view.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/jobs-view.js": { file: path.join(__dirname, "jobs-view.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/script-view.js": { file: path.join(__dirname, "script-view.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/app.js": { file: path.join(__dirname, "app.js"), contentType: "application/javascript; charset=utf-8", headers: BASE_SECURITY_HEADERS },
    "/icon.svg": { file: path.join(PLUGIN_ROOT, "assets", "icon.svg"), contentType: "image/svg+xml; charset=utf-8", headers: BASE_SECURITY_HEADERS }
  };

  const actionHandlers = createStudioActionHandlers({
    resolveWorkspace,
    getStoreForWorkspace,
    getGlobalStore,
    env
  });

  return {
    staticPages,
    getPublicState,
    postDoctorRefresh,
    postOpenTarget,
    getMediaAsset,
    resolveMediaAsset,
    getPreviewHtmlAsset,
    ...actionHandlers
  };
}
