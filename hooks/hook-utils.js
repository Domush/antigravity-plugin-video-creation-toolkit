import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, readJsonObjectStrict } from "../lib/config.js";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "../lib/doctor.js";
import { VctGlobalStore, VctStore } from "../lib/store.js";
import { isPluginRootPath, resolveWorkspaceDbPath } from "../lib/store-schema.js";

export { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport };
export const SNAPSHOT_META_PREFIX = "vct_session_snapshot:";
const PLUGIN_ROOT = path.resolve(import.meta.dirname, "..");
export const ACTIVE_WORKSPACE_FILE = path.join(PLUGIN_ROOT, ".vct-active-workspace.json");

/**
 * Resolve active workspace pointer file path (respects VCT_ACTIVE_WORKSPACE_FILE for test isolation).
 */
export function resolveActiveWorkspaceFile(env = process.env) {
  if (env && typeof env.VCT_ACTIVE_WORKSPACE_FILE === "string" && env.VCT_ACTIVE_WORKSPACE_FILE.trim()) {
    return path.resolve(env.VCT_ACTIVE_WORKSPACE_FILE.trim());
  }
  return ACTIVE_WORKSPACE_FILE;
}

function extractWorkspaceEntryPath(entry) {
  let raw = null;
  if (typeof entry === "string") {
    raw = entry.trim();
  } else if (entry && typeof entry === "object") {
    const candidate = entry.uri ?? entry.fsPath ?? entry.path ?? entry.rootPath;
    if (typeof candidate === "string") {
      raw = candidate.trim();
    }
  }
  if (!raw) return null;
  if (/^file:\/\//i.test(raw)) {
    try {
      return path.resolve(fileURLToPath(raw));
    } catch {
      return null;
    }
  }
  return path.resolve(raw);
}

/**
 * Extract the active workspace path from hook payload or environment variables.
 */
export function extractHookCwd(payload = {}, env = process.env) {
  const folderFirst = Array.isArray(payload?.workspaceFolders) ? payload.workspaceFolders[0] : null;
  const candidates = [
    payload?.cwd,
    payload?.workspaceRoot,
    folderFirst,
    env?.ANTIGRAVITY_PROJECT_ROOT,
    env?.VCT_WORKSPACE_DIR,
    process.cwd()
  ];
  for (const candidate of candidates) {
    const resolved = extractWorkspaceEntryPath(candidate);
    if (resolved) return resolved;
  }
  return path.resolve(process.cwd());
}

/**
 * Read stdin UTF-8 safely with a timeout guard so hooks never hang.
 */
export function readStdin(timeoutMs = 1500) {
  return new Promise((resolve) => {
    let data = "";
    let settled = false;
    const onData = (chunk) => {
      data += chunk;
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", finish);
      process.stdin.off("error", finish);
      if (typeof process.stdin.pause === "function") {
        process.stdin.pause();
      }
      if (typeof process.stdin.unref === "function") {
        process.stdin.unref();
      }
      resolve(data);
    };
    const timer = setTimeout(finish, timeoutMs);
    if (typeof timer.unref === "function") timer.unref();

    process.stdin.setEncoding("utf8");
    process.stdin.on("data", onData);
    process.stdin.on("end", finish);
    process.stdin.on("error", finish);
  });
}

/**
 * Parse stdin hook JSON payload safely.
 */
export function parseHookPayload(rawInput) {
  if (typeof rawInput !== "string" || !rawInput.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(rawInput);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

/**
 * Resolve a stable shared session ID across Antigravity parent/subagent hook invocations.
 */
export function resolveSharedSessionId(payload = {}, env = process.env) {
  const explicit =
    payload.rootConversationId ||
    payload.root_conversation_id ||
    payload.parentConversationId ||
    payload.parent_conversation_id ||
    env.ANTIGRAVITY_ROOT_CONVERSATION_ID ||
    env.ANTIGRAVITY_PARENT_CONVERSATION_ID ||
    env.ANTIGRAVITY_CONVERSATION_ID ||
    payload.conversationId ||
    payload.conversation_id ||
    payload.sessionId ||
    payload.session_id;

  if (explicit && String(explicit).trim().length > 0) {
    return String(explicit).trim();
  }

  const wt = extractHookCwd(payload, env);
  const hash = crypto.createHash("sha1").update(wt).digest("hex").slice(0, 12);
  return `unscoped:${hash}`;
}

function readExistingPointer(pointerFile) {
  try {
    if (!fs.existsSync(pointerFile)) return null;
    const parsed = JSON.parse(fs.readFileSync(pointerFile, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function validateWorkspaceDir(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  try {
    const resolved = path.resolve(rawPath.trim());
    if (isPluginRootPath(resolved) || !fs.existsSync(resolved)) return null;
    return fs.statSync(resolved).isDirectory() ? resolved : null;
  } catch {
    return null;
  }
}

/**
 * Persist the active user workspace root keyed by sessionId (plus top-level fallback) for MCP and Studio.
 */
export function recordActiveWorkspace(cwd, sessionId = null, env = process.env) {
  const resolved = validateWorkspaceDir(cwd);
  if (!resolved) return;
  try {
    const pointerFile = resolveActiveWorkspaceFile(env);
    fs.mkdirSync(path.dirname(pointerFile), { recursive: true });
    const existing = readExistingPointer(pointerFile);
    const prevSessions =
      existing?.sessions && typeof existing.sessions === "object" && !Array.isArray(existing.sessions)
        ? { ...existing.sessions }
        : {};
    const cleanSessionId = typeof sessionId === "string" && sessionId.trim() ? sessionId.trim() : null;
    const now = new Date().toISOString();
    if (cleanSessionId) {
      prevSessions[cleanSessionId] = { workspaceRoot: resolved, updatedAt: now };
    }
    const preservedSessionId =
      cleanSessionId || (typeof existing?.sessionId === "string" && existing.sessionId.trim() ? existing.sessionId.trim() : null);

    fs.writeFileSync(
      pointerFile,
      JSON.stringify(
        {
          workspaceRoot: resolved,
          sessionId: preservedSessionId,
          updatedAt: now,
          sessions: prevSessions
        },
        null,
        2
      ) + "\n",
      "utf8"
    );
  } catch {
    // Non-fatal if pointer directory is read-only
  }
}

/**
 * Read the active non-plugin workspace directory for sessionId (if present) or fallback workspaceRoot.
 */
export function readActiveWorkspace(env = process.env, sessionId = null) {
  const pointerFile = resolveActiveWorkspaceFile(env);
  const parsed = readExistingPointer(pointerFile);
  if (!parsed) return null;

  const envSessionId =
    env?.ANTIGRAVITY_ROOT_CONVERSATION_ID ||
    env?.ANTIGRAVITY_PARENT_CONVERSATION_ID ||
    env?.ANTIGRAVITY_CONVERSATION_ID ||
    env?.CONVERSATION_ID ||
    null;
  const targetSessionId =
    typeof sessionId === "string" && sessionId.trim()
      ? sessionId.trim()
      : typeof envSessionId === "string" && envSessionId.trim()
        ? envSessionId.trim()
        : null;

  if (targetSessionId && parsed.sessions && typeof parsed.sessions === "object") {
    const sessionWs = validateWorkspaceDir(parsed.sessions[targetSessionId]?.workspaceRoot);
    if (sessionWs) return sessionWs;
  }

  return validateWorkspaceDir(parsed.workspaceRoot);
}

/**
 * Open VctStore safely for hook contexts ONLY when workspace vct.db already exists
 * (never creating `.vct/` or `vct.db` implicitly in non-VCT workspaces).
 */
export function openHookStore(cwd, env = process.env) {
  try {
    const dbPath = resolveWorkspaceDbPath(cwd, env);
    if (!dbPath || !fs.existsSync(dbPath)) return null;
    return new VctStore({ cwd, dbPath, env });
  } catch {
    return null;
  }
}

/**
 * Open VctGlobalStore safely for hook contexts when no project workspace is active yet.
 */
export function openGlobalHookStore(env = process.env) {
  try {
    return new VctGlobalStore({ env });
  } catch {
    return null;
  }
}

/**
 * Format cached runtime summary concisely for system messages.
 */
export function formatRuntimeLine(summary) {
  if (!summary || typeof summary !== "object") {
    return "uncached (run vct_doctor to probe local runtimes)";
  }
  const avail = Array.isArray(summary.available) && summary.available.length > 0
    ? summary.available.join(", ")
    : "none";
  const miss = Array.isArray(summary.missing) && summary.missing.length > 0
    ? ` (missing: ${summary.missing.join(", ")})`
    : "";
  return `${avail}${miss}`;
}

/**
 * Inspect workspace .vct/storyboard.json safely.
 */
export function readWorkspaceStoryboard(cwd) {
  const storyboardPath = path.join(path.resolve(cwd), ".vct", "storyboard.json");
  if (!fs.existsSync(storyboardPath)) {
    return { exists: false, shotCount: 0, updatedAt: null, path: storyboardPath };
  }
  try {
    const parsed = readJsonObjectStrict(storyboardPath, "storyboard");
    const shots = Array.isArray(parsed.shots) ? parsed.shots : [];
    return {
      exists: true,
      shotCount: shots.length,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      path: storyboardPath
    };
  } catch {
    return { exists: true, shotCount: 0, updatedAt: null, path: storyboardPath };
  }
}

function readBrandFallbackFromDisk(cwd) {
  const brandPath = path.join(path.resolve(cwd), ".vct", "brand-design-system.json");
  if (!fs.existsSync(brandPath)) return null;
  try {
    const brand = readJsonObjectStrict(brandPath, "brand design system");
    return {
      source: "workspace-file",
      brand,
      updatedAt: fs.statSync(brandPath).mtime.toISOString()
    };
  } catch {
    return null;
  }
}

/**
 * Collect fast, spawn-free workspace state across config, brand, storyboard, learned rules, and cached runtimes.
 */
export function collectWorkspaceSnapshot({
  cwd = process.cwd(),
  store = null,
  globalStore = null,
  env = process.env
} = {}) {
  const resolvedCwd = path.resolve(cwd);
  const inPluginRoot = isPluginRootPath(resolvedCwd);
  const config = loadConfig({
    cwd: inPluginRoot ? null : resolvedCwd,
    env,
    createGlobalIfMissing: false
  });

  const brandEntry = inPluginRoot
    ? null
    : store
      ? store.getBrandSystem(resolvedCwd)
      : readBrandFallbackFromDisk(resolvedCwd);
  const project = !inPluginRoot && store ? store.getProject(resolvedCwd) : null;
  const storyboard = inPluginRoot
    ? { exists: false, shotCount: 0, updatedAt: null, path: null }
    : readWorkspaceStoryboard(resolvedCwd);
  const rulesCount = store
    ? store.getStats(resolvedCwd).totalRules
    : globalStore
      ? globalStore.countGlobalRules()
      : 0;

  let runtimeSummary = null;
  const cacheSource = store || globalStore;
  if (cacheSource) {
    try {
      runtimeSummary = cacheSource.getRuntimeCache(DOCTOR_CACHE_KEY);
    } catch {
      runtimeSummary = null;
    }
  }

  const brand = brandEntry?.brand || null;
  const brandConfigured = Boolean(brand);
  const brandName = brand?.name || brand?.id || "Custom Brand";
  const brandRes = brand?.resolution || config.defaultResolution;
  const brandFps = brand?.fps || config.defaultFps;
  const brandAspect = brand?.aspectRatio || "16:9";
  const brandLabel = brandConfigured
    ? `${brandName} (${brandRes} @ ${brandFps}fps, ${brandAspect})`
    : "Not configured (run brand-griller / vct_brand before styling)";

  const brandSig = brandConfigured
    ? crypto
        .createHash("sha1")
        .update(JSON.stringify({ updatedAt: brandEntry?.updatedAt || "", brand }))
        .digest("hex")
        .slice(0, 12)
    : "none";

  const runtimeLabel = formatRuntimeLine(runtimeSummary);
  const runtimeSig = runtimeSummary
    ? `${(runtimeSummary.available || []).join(",")}|${(runtimeSummary.missing || []).join(",")}`
    : "uncached";

  const activeEngine = project?.active_engine || config.defaultEngine;
  const hasStoryboard = Boolean(storyboard.exists && storyboard.shotCount > 0);

  return {
    cwd: resolvedCwd,
    config,
    brandConfigured,
    brandLabel,
    brandSig,
    activeEngine,
    hasStoryboard,
    storyboardShotCount: storyboard.shotCount,
    rulesCount,
    runtimeSummary,
    runtimeLabel,
    runtimeSig
  };
}

/**
 * Extract the comparable delta signature tracked across PreInvocation checks.
 */
export function buildSessionDeltaState(snapshot) {
  return {
    brandSig: snapshot.brandSig,
    brandLabel: snapshot.brandLabel,
    rulesCount: snapshot.rulesCount,
    runtimeSig: snapshot.runtimeSig,
    runtimeLabel: snapshot.runtimeLabel
  };
}

/**
 * Wrap a systemMessage string into the Antigravity hook injectSteps envelope.
 */
export function formatSystemMessageResponse(message) {
  return {
    injectSteps: [
      {
        systemMessage: {
          systemMessage: message
        }
      }
    ]
  };
}
