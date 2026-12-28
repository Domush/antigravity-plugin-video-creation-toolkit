import fs from "node:fs";
import path from "node:path";
import { loadConfig, readJsonObjectStrict } from "./config.js";
import { readWorkspacePointerReadOnly, resolveActiveVideoPaths } from "./library-paths.js";
import {
  getSeriesReadOnly,
  getVideoReadOnly,
  listSeriesReadOnly,
  listVideosReadOnly,
  resolveEffectiveProfileReadOnly
} from "./store-library.js";
import { loadReadOnlyProfile, resolveProfilePaths } from "./store-profiles.js";
import { resolveWorkspaceDbPath } from "./store-schema.js";

function resolveTargetWorktree(defaultWorktree, wt) {
  if (wt === undefined || wt === null) return defaultWorktree;
  if (typeof wt !== "string" || !wt.trim()) {
    throw new TypeError("Read-only store worktree must be a non-empty string");
  }
  return path.resolve(wt);
}

/**
 * Lightweight read-only store facade backed by disk `.vct/` files (if present) and `VctGlobalStore`,
 * guaranteeing read-only tool queries never create `<cwd>/.vct/` or `vct.db`.
 */
export function createReadOnlyStoreView(worktree = process.cwd(), { env = process.env, getGlobalStore = null } = {}) {
  const resolved = path.resolve(String(worktree || process.cwd()));
  const globalStore = () => (typeof getGlobalStore === "function" ? getGlobalStore() : null);

  return {
    getConfig(targetWorktree = resolved, opts = {}) {
      return loadConfig({ cwd: resolveTargetWorktree(resolved, targetWorktree), env, createGlobalIfMissing: false, ...opts });
    },
    peekProfile(wt = resolved) { return loadReadOnlyProfile(resolveTargetWorktree(resolved, wt)); },
    loadProfile(wt = resolved) { return loadReadOnlyProfile(resolveTargetWorktree(resolved, wt)); },
    readWorkspacePointer(wt = resolved) { return readWorkspacePointerReadOnly(resolveTargetWorktree(resolved, wt)); },
    listSeries(wt = resolved, opts = {}) { return listSeriesReadOnly(resolveTargetWorktree(resolved, wt), opts); },
    getSeries(wt = resolved, seriesId) { return getSeriesReadOnly(resolveTargetWorktree(resolved, wt), seriesId); },
    listVideos(wt = resolved, opts = {}) { return listVideosReadOnly(resolveTargetWorktree(resolved, wt), opts); },
    getVideo(wt = resolved, videoId) { return getVideoReadOnly(resolveTargetWorktree(resolved, wt), videoId); },
    resolveEffectiveProfile(wt = resolved, opts = {}) {
      return resolveEffectiveProfileReadOnly(resolveTargetWorktree(resolved, wt), opts);
    },
    getProject() { return null; },
    getProjectScript(wt = resolved, opts = {}) {
      const targetWt = resolveTargetWorktree(resolved, wt);
      const hasVidOnly = opts?.videoId != null && opts?.seriesId == null;
      const resolvedOpts = hasVidOnly
        ? { ...opts, seriesId: listVideosReadOnly(targetWt, { includeArchived: true }).find((v) => v.id === opts.videoId)?.seriesId ?? null }
        : opts;
      const vp = resolveActiveVideoPaths(targetWt, resolvedOpts);
      if (!fs.existsSync(vp.scriptPath)) return null;
      return {
        source: "workspace-file",
        script: readJsonObjectStrict(vp.scriptPath, "script"),
        updatedAt: fs.statSync(vp.scriptPath).mtime.toISOString(),
        seriesId: vp.seriesId,
        videoId: vp.videoId,
        scriptPath: vp.scriptPath
      };
    },
    listLearnedRules({ scope = "all", category = null, limit = 50 } = {}) {
      if (scope === "project" || scope === "series") return [];
      const gs = globalStore();
      return gs ? gs.listGlobalRules({ category, limit }) : [];
    },
    countRules() { const gs = globalStore(); return gs ? gs.countGlobalRules() : 0; },
    getStats(wt = resolved) {
      const targetWt = resolveTargetWorktree(resolved, wt);
      const { profilePath, legacyBrandPath } = resolveProfilePaths(targetWt);
      const totalRules = this.countRules();
      const hasProfileFile = fs.existsSync(profilePath);
      const hasLegacyFile = !hasProfileFile && fs.existsSync(legacyBrandPath);
      const activeFile = hasProfileFile ? profilePath : hasLegacyFile ? legacyBrandPath : null;
      return {
        dbPath: resolveWorkspaceDbPath(targetWt, env),
        dbSizeBytes: 0,
        worktree: targetWt,
        project: null,
        hasProfile: hasProfileFile || hasLegacyFile,
        profilePath: hasProfileFile ? profilePath : null,
        profileUpdatedAt: activeFile ? fs.statSync(activeFile).mtime.toISOString() : null,
        activeBundle: null,
        needsProfileMigration: hasLegacyFile,
        totalJobs: 0,
        totalRules
      };
    },
    listJobs() { return []; },
    getJob() { return null; },
    countActiveJobsForVideo() { return 0; },
    countActiveJobsForSeries() { return 0; },
    getRuntimeCache(cacheKey) { const gs = globalStore(); return gs ? gs.getRuntimeCache(cacheKey) : null; },
    // Writes solely to the user-level global cache (never creates <cwd>/.vct/ or vct.db); required by vct_system(action='doctor').
    setRuntimeCache(cacheKey, summary, opts = {}) { const gs = globalStore(); if (gs) gs.setRuntimeCache(cacheKey, summary, opts); },
    // Intentional read-only no-ops: read-only views never mutate workspace SQLite state.
    maybePrune() {},
    recordJob() {}
  };
}
