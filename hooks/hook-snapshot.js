import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { loadConfig, readJsonObjectStrict } from "../lib/config.js";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "../lib/doctor.js";
import { peekLibraryMigrationNeeded } from "../lib/library-migration.js";
import {
  DEFAULT_SERIES_ID,
  DEFAULT_VIDEO_ID,
  SERIES_FILENAME,
  VIDEO_DIRS,
  VIDEO_FILENAME,
  VIDEO_FILES,
  WORKSPACE_FILENAME,
  readWorkspacePointerReadOnly,
  resolveActiveVideoPaths,
  resolveSeriesPaths,
  resolveVideoPaths
} from "../lib/library-paths.js";
import { LEGACY_BRAND_FILENAME, PROFILE_FILENAME, validateProfile } from "../lib/profile-schema.js";
import { isPluginRootPath } from "../lib/store-schema.js";

export { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport };

export const LEGACY_SINGLETON_ARTIFACTS = Object.freeze([
  ...VIDEO_FILES.filter((name) => name !== VIDEO_FILENAME),
  ...VIDEO_DIRS
]);

export function logHookDiagnostic(message) {
  process.stderr.write(`[video-creation-toolkit hook] ${message}\n`);
}

function cleanOptionalId(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/**
 * Detect whether a workspace needs v3 library migration using canonical read-only inspection.
 */
export function detectLibraryMigrationNeeded(cwd) {
  try {
    return Boolean(peekLibraryMigrationNeeded(cwd).needed);
  } catch (err) {
    logHookDiagnostic(`Failed to inspect library migration state: ${err?.message || String(err)}`);
    return false;
  }
}

/**
 * Format cached runtime summary concisely for system messages.
 */
export function formatRuntimeLine(summary) {
  if (!summary || typeof summary !== "object") {
    return "uncached (run vct_system({ action: \"doctor\" }) to probe local runtimes)";
  }
  const avail = Array.isArray(summary.available) && summary.available.length > 0
    ? summary.available.join(", ")
    : "none";
  const miss = Array.isArray(summary.missing) && summary.missing.length > 0
    ? ` (missing: ${summary.missing.join(", ")})`
    : "";
  return `${avail}${miss}`;
}

function readStoryboardFile(storyboardPath, { seriesId = null, videoId = null } = {}) {
  if (!storyboardPath || !fs.existsSync(storyboardPath)) {
    return { exists: false, shotCount: 0, updatedAt: null, path: storyboardPath || null, seriesId, videoId, error: null };
  }
  try {
    const parsed = readJsonObjectStrict(storyboardPath, "storyboard");
    const shots = Array.isArray(parsed.shots) ? parsed.shots : [];
    return {
      exists: true,
      shotCount: shots.length,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
      path: storyboardPath,
      seriesId,
      videoId,
      error: null
    };
  } catch (err) {
    const message = err?.message || String(err);
    logHookDiagnostic(`Failed to read storyboard "${storyboardPath}": ${message}`);
    return { exists: true, shotCount: 0, updatedAt: null, path: storyboardPath, seriesId, videoId, error: message };
  }
}

/**
 * Inspect the target video's storyboard.json (or active video from .vct/workspace.json).
 * Reads root .vct/storyboard.json ONLY when .vct/workspace.json is absent and legacy migration is pending.
 */
export function readWorkspaceStoryboard(cwd, { seriesId = null, videoId = null } = {}) {
  const resolvedCwd = path.resolve(cwd);
  const explicitSeriesId = cleanOptionalId(seriesId);
  const explicitVideoId = cleanOptionalId(videoId);

  let pointer = null;
  try {
    pointer = readWorkspacePointerReadOnly(resolvedCwd);
  } catch (err) {
    const message = err?.message || String(err);
    logHookDiagnostic(`Failed to read ${WORKSPACE_FILENAME} for storyboard lookup: ${message}`);
    return { exists: false, shotCount: 0, updatedAt: null, path: null, seriesId: explicitSeriesId, videoId: explicitVideoId, error: message };
  }

  if (explicitSeriesId || explicitVideoId) {
    const targetSeriesId = explicitSeriesId || pointer?.activeSeriesId || DEFAULT_SERIES_ID;
    const targetVideoId = explicitVideoId
      || (targetSeriesId === pointer?.activeSeriesId ? pointer?.activeVideoId : null)
      || DEFAULT_VIDEO_ID;
    try {
      const videoPaths = resolveVideoPaths(resolvedCwd, targetSeriesId, targetVideoId);
      return readStoryboardFile(videoPaths.storyboardPath, { seriesId: videoPaths.seriesId, videoId: videoPaths.videoId });
    } catch (err) {
      const message = err?.message || String(err);
      logHookDiagnostic(`Failed to resolve storyboard path for ${targetSeriesId}/${targetVideoId}: ${message}`);
      return { exists: false, shotCount: 0, updatedAt: null, path: null, seriesId: targetSeriesId, videoId: targetVideoId, error: message };
    }
  }

  if (pointer) {
    try {
      const activePaths = resolveActiveVideoPaths(resolvedCwd);
      return readStoryboardFile(activePaths.storyboardPath, {
        seriesId: activePaths.seriesId,
        videoId: activePaths.videoId
      });
    } catch (err) {
      const message = err?.message || String(err);
      logHookDiagnostic(`Failed to resolve active video storyboard path: ${message}`);
      return {
        exists: false,
        shotCount: 0,
        updatedAt: null,
        path: null,
        seriesId: pointer.activeSeriesId,
        videoId: pointer.activeVideoId,
        error: message
      };
    }
  }

  if (detectLibraryMigrationNeeded(resolvedCwd)) {
    const legacyStoryboardPath = path.join(resolvedCwd, ".vct", "storyboard.json");
    return readStoryboardFile(legacyStoryboardPath, { seriesId: null, videoId: null });
  }

  return { exists: false, shotCount: 0, updatedAt: null, path: null, seriesId: null, videoId: null, error: null };
}

/**
 * Read active series/video identity and migration status strictly read-only.
 */
export function readActiveLibraryMetaReadOnly(cwd) {
  const resolvedCwd = path.resolve(cwd);
  let libraryNeedsMigration = false;
  let libraryError = null;
  try {
    libraryNeedsMigration = Boolean(peekLibraryMigrationNeeded(resolvedCwd).needed);
  } catch (err) {
    libraryError = err?.message || String(err);
    logHookDiagnostic(`Failed to inspect library migration state: ${libraryError}`);
  }
  let pointer = null;

  try {
    pointer = readWorkspacePointerReadOnly(resolvedCwd);
  } catch (err) {
    const message = err?.message || String(err);
    libraryError = libraryError ? `${libraryError}; ${message}` : message;
    logHookDiagnostic(`Failed to read ${WORKSPACE_FILENAME}: ${message}`);
  }

  if (!pointer) {
    return {
      libraryNeedsMigration,
      workspaceExists: false,
      activeSeriesId: null,
      activeSeriesName: null,
      activeVideoId: null,
      activeVideoTitle: null,
      libraryError
    };
  }

  const { activeSeriesId, activeVideoId } = pointer;
  let activeSeriesName = null;
  let activeVideoTitle = null;

  try {
    const seriesPaths = resolveSeriesPaths(resolvedCwd, activeSeriesId);
    if (fs.existsSync(seriesPaths.seriesJsonPath)) {
      const parsed = readJsonObjectStrict(seriesPaths.seriesJsonPath, "series metadata");
      activeSeriesName = cleanOptionalId(parsed.name);
    }
  } catch (err) {
    const message = err?.message || String(err);
    libraryError = libraryError ? `${libraryError}; ${message}` : message;
    logHookDiagnostic(`Failed to read ${SERIES_FILENAME} for "${activeSeriesId}": ${message}`);
  }

  try {
    const videoPaths = resolveVideoPaths(resolvedCwd, activeSeriesId, activeVideoId);
    if (fs.existsSync(videoPaths.videoJsonPath)) {
      const parsed = readJsonObjectStrict(videoPaths.videoJsonPath, "video metadata");
      activeVideoTitle = cleanOptionalId(parsed.title);
    }
  } catch (err) {
    const message = err?.message || String(err);
    libraryError = libraryError ? `${libraryError}; ${message}` : message;
    logHookDiagnostic(`Failed to read ${VIDEO_FILENAME} for "${activeSeriesId}/${activeVideoId}": ${message}`);
  }

  return {
    libraryNeedsMigration,
    workspaceExists: true,
    activeSeriesId,
    activeSeriesName,
    activeVideoId,
    activeVideoTitle,
    libraryError
  };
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
 * Collect fast, side-effect-free workspace state across config, profile, library, storyboard, rules, and cached runtimes.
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
  const config = loadConfig({ cwd: inPluginRoot ? null : resolvedCwd, env, createGlobalIfMissing: false });

  let profileEntry = null;
  if (!inPluginRoot) {
    if (store) {
      try {
        profileEntry = typeof store.peekProfile === "function"
          ? store.peekProfile(resolvedCwd)
          : readProfileFallbackFromDisk(resolvedCwd);
      } catch (err) {
        const message = err?.message || String(err);
        logHookDiagnostic(`Failed to peek profile from store: ${message}`);
        profileEntry = {
          source: "invalid",
          profile: null,
          profilePath: path.join(resolvedCwd, ".vct", PROFILE_FILENAME),
          needsMigration: false,
          error: message,
          updatedAt: null
        };
      }
    } else {
      profileEntry = readProfileFallbackFromDisk(resolvedCwd);
    }
  }

  let project = null;
  let projectError = null;
  if (!inPluginRoot && store) {
    try {
      project = store.getProject(resolvedCwd);
    } catch (err) {
      projectError = err?.message || String(err);
      logHookDiagnostic(`Failed to read project record: ${projectError}`);
    }
  }
  const libraryMeta = inPluginRoot
    ? { libraryNeedsMigration: false, workspaceExists: false, activeSeriesId: null, activeSeriesName: null, activeVideoId: null, activeVideoTitle: null, libraryError: null }
    : readActiveLibraryMetaReadOnly(resolvedCwd);
  const combinedLibraryError = !projectError
    ? libraryMeta.libraryError
    : !libraryMeta.libraryError
      ? projectError
      : libraryMeta.libraryError.includes(projectError)
        ? libraryMeta.libraryError
        : `${libraryMeta.libraryError}; ${projectError}`;
  const storyboard = inPluginRoot
    ? { exists: false, shotCount: 0, updatedAt: null, path: null, seriesId: null, videoId: null, error: null }
    : readWorkspaceStoryboard(resolvedCwd);

  let rulesCount = 0;
  let rulesError = null;
  try {
    rulesCount = store
      ? typeof store.countRules === "function" ? store.countRules(resolvedCwd) : 0
      : globalStore ? globalStore.countGlobalRules() : 0;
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
        ? crypto.createHash("sha1").update(JSON.stringify({ updatedAt: profileEntry?.updatedAt || "", profile })).digest("hex").slice(0, 12)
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
    activeSeriesId: libraryMeta.activeSeriesId,
    activeSeriesName: libraryMeta.activeSeriesName,
    activeVideoId: libraryMeta.activeVideoId,
    activeVideoTitle: libraryMeta.activeVideoTitle,
    libraryNeedsMigration: libraryMeta.libraryNeedsMigration,
    libraryError: combinedLibraryError,
    activeEngine, hasStoryboard, storyboardShotCount: storyboard.shotCount, rulesCount, rulesError,
    runtimeSummary, runtimeError, runtimeLabel, runtimeSig
  };
}

/**
 * Extract the comparable delta signature tracked across PreInvocation checks.
 */
export function buildSessionDeltaState(snapshot) {
  return {
    profileSig: snapshot.profileSig,
    profileLabel: snapshot.profileLabel,
    rulesCount: snapshot.rulesCount,
    runtimeSig: snapshot.runtimeSig,
    runtimeLabel: snapshot.runtimeLabel,
    activeSeriesId: snapshot.activeSeriesId ?? null,
    activeVideoId: snapshot.activeVideoId ?? null,
    libraryNeedsMigration: Boolean(snapshot.libraryNeedsMigration)
  };
}
