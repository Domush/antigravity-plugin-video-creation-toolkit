import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, readJsonObjectStrict } from "../lib/config.js";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "../lib/doctor.js";
import { LEGACY_BRAND_FILENAME, PROFILE_FILENAME, validateProfile } from "../lib/profile-schema.js";
import { VctGlobalStore, VctStore } from "../lib/store.js";
import { isPluginRootPath, resolveWorkspaceDbPath } from "../lib/store-schema.js";

export { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport };
export const SNAPSHOT_META_PREFIX = "vct_session_snapshot:";
const PLUGIN_ROOT = path.resolve(import.meta.dirname, "..");
export const ACTIVE_WORKSPACE_FILE = path.join(PLUGIN_ROOT, ".vct-active-workspace.json");

function logHookDiagnostic(message) {
  process.stderr.write(`[video-creation-toolkit hook] ${message}\n`);
}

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
    } catch (err) {
      logHookDiagnostic(`Invalid file URI "${raw}": ${err?.message || String(err)}`);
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
  const candidates = [payload?.cwd, payload?.workspaceRoot, folderFirst, env?.ANTIGRAVITY_PROJECT_ROOT, env?.VCT_WORKSPACE_DIR, process.cwd()];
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
    const onData = (chunk) => { data += chunk; };
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.off("data", onData);
      process.stdin.off("end", finish);
      process.stdin.off("error", finish);
      if (typeof process.stdin.pause === "function") process.stdin.pause();
      if (typeof process.stdin.unref === "function") process.stdin.unref();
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
 * Parse stdin hook JSON payload safely while logging malformed JSON to stderr.
 */
export function parseHookPayload(rawInput) {
  if (typeof rawInput !== "string" || !rawInput.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(rawInput);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    logHookDiagnostic(`Malformed hook stdin JSON: ${err?.message || String(err)}`);
    return {};
  }
}

/**
 * Resolve a stable shared session ID across Antigravity parent/subagent hook invocations.
 */
export function resolveSharedSessionId(payload = {}, env = process.env) {
  const explicit =
    payload.rootConversationId || payload.root_conversation_id || payload.parentConversationId || payload.parent_conversation_id ||
    env.ANTIGRAVITY_ROOT_CONVERSATION_ID || env.ANTIGRAVITY_PARENT_CONVERSATION_ID || env.ANTIGRAVITY_CONVERSATION_ID ||
    payload.conversationId || payload.conversation_id || payload.sessionId || payload.session_id;

  if (explicit && String(explicit).trim().length > 0) {
    return String(explicit).trim();
  }
  const wt = extractHookCwd(payload, env);
  const hash = crypto.createHash("sha1").update(wt).digest("hex").slice(0, 12);
  return `unscoped:${hash}`;
}

function readExistingPointer(pointerFile) {
  if (!fs.existsSync(pointerFile)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(pointerFile, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch (err) {
    logHookDiagnostic(`Failed to parse active workspace pointer "${pointerFile}": ${err?.message || String(err)}`);
    return null;
  }
}

function validateWorkspaceDir(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  try {
    const resolved = path.resolve(rawPath.trim());
    if (isPluginRootPath(resolved) || !fs.existsSync(resolved)) return null;
    return fs.statSync(resolved).isDirectory() ? resolved : null;
  } catch (err) {
    if (err?.code !== "ENOENT" && err?.code !== "ENOTDIR" && err?.code !== "EACCES" && err?.code !== "EPERM") {
      logHookDiagnostic(`Failed to inspect workspace dir "${rawPath}": ${err?.message || String(err)}`);
    }
    return null;
  }
}

/**
 * Persist the active user workspace root keyed by sessionId (plus top-level fallback) for MCP and Studio.
 */
export function recordActiveWorkspace(cwd, sessionId = null, env = process.env) {
  const resolved = validateWorkspaceDir(cwd);
  if (!resolved) return;
  const pointerFile = resolveActiveWorkspaceFile(env);
  try {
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
      JSON.stringify({ workspaceRoot: resolved, sessionId: preservedSessionId, updatedAt: now, sessions: prevSessions }, null, 2) + "\n",
      "utf8"
    );
  } catch (err) {
    logHookDiagnostic(`Failed to record active workspace pointer "${pointerFile}": ${err?.message || String(err)}`);
  }
}

/**
 * Read the active non-plugin workspace directory for sessionId (if present) or fallback workspaceRoot.
 */
export function readActiveWorkspace(env = process.env, sessionId = null) {
  const pointerFile = resolveActiveWorkspaceFile(env);
  const parsed = readExistingPointer(pointerFile);
  if (!parsed) return null;

  const envSessionId = env?.ANTIGRAVITY_ROOT_CONVERSATION_ID || env?.ANTIGRAVITY_PARENT_CONVERSATION_ID || env?.ANTIGRAVITY_CONVERSATION_ID || env?.CONVERSATION_ID || null;
  const targetSessionId = typeof sessionId === "string" && sessionId.trim() ? sessionId.trim() : typeof envSessionId === "string" && envSessionId.trim() ? envSessionId.trim() : null;

  if (targetSessionId && parsed.sessions && typeof parsed.sessions === "object") {
    const sessionWs = validateWorkspaceDir(parsed.sessions[targetSessionId]?.workspaceRoot);
    if (sessionWs) return sessionWs;
  }
  return validateWorkspaceDir(parsed.workspaceRoot);
}

/**
 * Open VctStore when workspace vct.db exists, returning { store, error } so callers can fail closed on corruption/migration errors.
 */
export function openHookStoreWithStatus(cwd, env = process.env) {
  const dbPath = resolveWorkspaceDbPath(cwd, env);
  if (!dbPath || !fs.existsSync(dbPath)) {
    return { store: null, error: null };
  }
  try {
    return { store: new VctStore({ cwd, dbPath, env }), error: null };
  } catch (err) {
    const message = err?.message || String(err);
    logHookDiagnostic(`Failed to open workspace store "${dbPath}": ${message}`);
    return { store: null, error: message };
  }
}

/**
 * Open VctStore safely for hook contexts ONLY when workspace vct.db already exists.
 * Logs DB/migration failures explicitly to stderr instead of masking them silently.
 */
export function openHookStore(cwd, env = process.env) {
  return openHookStoreWithStatus(cwd, env).store;
}

/**
 * Open VctGlobalStore safely for hook contexts, returning { store, error } so failures are visible.
 */
export function openGlobalHookStoreWithStatus(env = process.env) {
  try {
    return { store: new VctGlobalStore({ env }), error: null };
  } catch (err) {
    const message = err?.message || String(err);
    logHookDiagnostic(`Failed to open global store: ${message}`);
    return { store: null, error: message };
  }
}

/**
 * Open VctGlobalStore safely for hook contexts when no project workspace is active yet.
 * Logs DB failures explicitly to stderr instead of masking them silently.
 */
export function openGlobalHookStore(env = process.env) {
  return openGlobalHookStoreWithStatus(env).store;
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
    return { exists: false, shotCount: 0, updatedAt: null, path: storyboardPath, error: null };
  }
  try {
    const parsed = readJsonObjectStrict(storyboardPath, "storyboard");
    const shots = Array.isArray(parsed.shots) ? parsed.shots : [];
    return {
      exists: true,
      shotCount: shots.length,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      path: storyboardPath,
      error: null
    };
  } catch (err) {
    return {
      exists: true,
      shotCount: 0,
      updatedAt: null,
      path: storyboardPath,
      error: err?.message || String(err)
    };
  }
}

function readProfileFallbackFromDisk(cwd) {
  const vctDir = path.join(path.resolve(cwd), ".vct");
  const profilePath = path.join(vctDir, PROFILE_FILENAME);
  if (fs.existsSync(profilePath)) {
    try {
      const raw = readJsonObjectStrict(profilePath, "profile");
      return { source: "workspace-file", profile: validateProfile(raw, profilePath), profilePath, needsMigration: false, error: null, updatedAt: fs.statSync(profilePath).mtime.toISOString() };
    } catch (err) {
      return { source: "invalid", profile: null, profilePath, needsMigration: false, error: err?.message || String(err), updatedAt: null };
    }
  }
  const legacyBrandPath = path.join(vctDir, LEGACY_BRAND_FILENAME);
  if (fs.existsSync(legacyBrandPath)) {
    return { source: "legacy-v1-pending-migration", profile: null, profilePath: null, legacyBrandPath, needsMigration: true, error: null, updatedAt: fs.statSync(legacyBrandPath).mtime.toISOString() };
  }
  return null;
}

/**
 * Collect fast, side-effect-free workspace state across config, profile, storyboard, learned rules, and cached runtimes.
 * Never triggers disk migrations or mutates SQLite during hook snapshots.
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

  let profileEntry = null;
  if (!inPluginRoot) {
    if (store) {
      try {
        profileEntry = typeof store.peekProfile === "function"
          ? store.peekProfile(resolvedCwd)
          : readProfileFallbackFromDisk(resolvedCwd);
      } catch (err) {
        profileEntry = {
          source: "invalid",
          profile: null,
          profilePath: path.join(resolvedCwd, ".vct", PROFILE_FILENAME),
          needsMigration: false,
          error: err?.message || String(err),
          updatedAt: null
        };
      }
    } else {
      profileEntry = readProfileFallbackFromDisk(resolvedCwd);
    }
  }
  const project = !inPluginRoot && store ? store.getProject(resolvedCwd) : null;
  const storyboard = inPluginRoot
    ? { exists: false, shotCount: 0, updatedAt: null, path: null, error: null }
    : readWorkspaceStoryboard(resolvedCwd);

  let rulesCount = 0;
  let rulesError = null;
  try {
    rulesCount = store
      ? typeof store.countRules === "function"
        ? store.countRules(resolvedCwd)
        : 0
      : globalStore
        ? globalStore.countGlobalRules()
        : 0;
  } catch (err) {
    rulesError = err?.message || String(err);
    logHookDiagnostic(`Failed to count learned rules: ${rulesError}`);
  }

  let runtimeSummary = null;
  let runtimeError = null;
  const cacheSource = store || globalStore;
  if (cacheSource) {
    try {
      runtimeSummary = cacheSource.getRuntimeCache(DOCTOR_CACHE_KEY);
    } catch (err) {
      runtimeError = err?.message || String(err);
      logHookDiagnostic(`Failed to read doctor runtime cache: ${runtimeError}`);
    }
  }

  const profile = profileEntry?.profile || null;
  const profileConfigured = Boolean(profile);
  const profileNeedsMigration = Boolean(profileEntry?.needsMigration);
  const profileError = profileEntry?.error || null;
  const profileName = profile?.name || profile?.activeBundle || "Custom Profile";
  const profileRes = profile?.format?.resolution || config.defaultResolution;
  const profileFps = profile?.format?.fps || config.defaultFps;
  const profileAspect = profile?.format?.aspectRatio || "16:9";
  const profileLabel = profileError
    ? `Invalid .vct/${PROFILE_FILENAME}: ${profileError}`
    : profileNeedsMigration
      ? `Legacy .vct/${LEGACY_BRAND_FILENAME} detected (pending one-way migration to .vct/${PROFILE_FILENAME})`
      : profileConfigured
        ? `${profileName} (${profileRes} @ ${profileFps}fps, ${profileAspect})`
        : "Not configured (run brand-griller / vct_brand before styling)";

  const profileSig = profileError
    ? `error:${crypto.createHash("sha1").update(profileError).digest("hex").slice(0, 8)}`
    : profileNeedsMigration
      ? `legacy-pending:${profileEntry?.updatedAt || ""}`
      : profileConfigured
        ? crypto
            .createHash("sha1")
            .update(JSON.stringify({ updatedAt: profileEntry?.updatedAt || "", profile }))
            .digest("hex")
            .slice(0, 12)
        : "none";

  const runtimeLabel = runtimeError ? `cache error (${runtimeError})` : formatRuntimeLine(runtimeSummary);
  const runtimeSig = runtimeError
    ? `error:${crypto.createHash("sha1").update(runtimeError).digest("hex").slice(0, 8)}`
    : runtimeSummary
      ? `${(runtimeSummary.available || []).join(",")}|${(runtimeSummary.missing || []).join(",")}`
      : "uncached";

  const activeEngine = project?.active_engine || config.defaultEngine;
  const hasStoryboard = Boolean(storyboard.exists && storyboard.shotCount > 0);

  return {
    cwd: resolvedCwd, config, profileConfigured, profileNeedsMigration, profileError, profileLabel, profileSig,
    activeEngine, hasStoryboard, storyboardShotCount: storyboard.shotCount, rulesCount, rulesError,
    runtimeSummary, runtimeError, runtimeLabel, runtimeSig
  };
}

/**
 * Extract the comparable delta signature tracked across PreInvocation checks.
 */
export function buildSessionDeltaState(snapshot) {
  return { profileSig: snapshot.profileSig, profileLabel: snapshot.profileLabel, rulesCount: snapshot.rulesCount, runtimeSig: snapshot.runtimeSig, runtimeLabel: snapshot.runtimeLabel };
}

/**
 * Wrap a systemMessage string into the Antigravity hook injectSteps envelope.
 */
export function formatSystemMessageResponse(message) {
  return { injectSteps: [{ systemMessage: { systemMessage: message } }] };
}
