import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadConfig, readJsonObjectStrict } from "../lib/config.js";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "../lib/doctor.js";
import { VctStore } from "../lib/store.js";

export { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport };
export const SNAPSHOT_META_PREFIX = "vct_session_snapshot:";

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

  const wt = path.resolve(payload.cwd || process.cwd());
  const hash = crypto.createHash("sha1").update(wt).digest("hex").slice(0, 12);
  return `unscoped:${hash}`;
}

/**
 * Open VctStore safely for hook contexts without crashing on unexpected environment issues.
 */
export function openHookStore(cwd) {
  try {
    return new VctStore({ cwd });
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
export function collectWorkspaceSnapshot({ cwd = process.cwd(), store = null, env = process.env } = {}) {
  const resolvedCwd = path.resolve(cwd);
  const config = loadConfig({
    cwd: resolvedCwd,
    env,
    dbPath: store?.dbPath || null,
    createGlobalIfMissing: false
  });

  const brandEntry = store ? store.getBrandSystem(resolvedCwd) : readBrandFallbackFromDisk(resolvedCwd);
  const project = store ? store.getProject(resolvedCwd) : null;
  const storyboard = readWorkspaceStoryboard(resolvedCwd);
  const rulesCount = store ? store.getStats(resolvedCwd).totalRules : 0;

  let runtimeSummary = null;
  if (store) {
    try {
      runtimeSummary = store.getRuntimeCache(DOCTOR_CACHE_KEY);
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
  const hasStoryboard = Boolean(project?.last_storyboard_at || storyboard.shotCount > 0);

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
