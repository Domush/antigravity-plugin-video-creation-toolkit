// Architectural justification (AGENTS.md rule 5): Node 22 ships built-in node:sqlite
// marked experimental; importing DatabaseSync through sqlite-runtime.js filters ONLY
// that specific SQLite ExperimentalWarning while preserving zero-dependency persistence
// and keeping CLI/MCP stderr clean.
import { DatabaseSync } from "./sqlite-runtime.js";
import fs from "node:fs";
import path from "node:path";
import { VALID_ENGINES, loadConfig } from "./config.js";
import { DOCTOR_CACHE_KEY } from "./doctor.js";
import {
  archiveSeries, archiveVideo, createSeries, createVideo, ensureLibraryInitialized,
  getSeries, getVideo, listSeries, listVideos, moveVideoToSeries,
  resolveEffectiveProfileForTarget, selectActiveVideo, spawnCutVideo, updateSeries, updateVideo
} from "./library-ops.js";
import { readWorkspacePointerReadOnly, resolveActiveVideoPaths } from "./library-paths.js";
import { deleteRuntimeCacheEntry, getRuntimeCacheEntry, pruneExpiredRuntimeCache, setRuntimeCacheEntry } from "./store-cache.js";
import { VctGlobalStore } from "./store-global.js";
import {
  countActiveJobsForSeries, countActiveJobsForVideo,
  createJobRecord, getJobRecord, listJobRecords, recordJobRecord, updateJobRecord
} from "./store-jobs.js";
import { getActiveLibraryPointer, resolveVideoTargetIds } from "./store-library.js";
import {
  loadProfileRecord,
  migrateLegacyProfileIfNeeded,
  peekProfileRecord,
  resolveProfilePaths,
  saveProfileRecord
} from "./store-profiles.js";
import { createReadOnlyStoreView } from "./store-readonly.js";
import { addLearnedRuleRecord, listLearnedRuleRecords, removeLearnedRuleRecord, updateLearnedRuleRecord } from "./store-rules.js";
import { initStoreSchema, normalizeWorktree, resolveGlobalDbPath, resolveWorkspaceDbPath } from "./store-schema.js";
import { getProjectScriptRecord, reconcileProjectScriptRecord, setProjectScriptRecord } from "./store-scripts.js";

const WRAPPED_FALLBACK_CLOSE = Symbol("vctWrappedFallbackClose");

export {
  VctGlobalStore, createReadOnlyStoreView, deleteRuntimeCacheEntry, getRuntimeCacheEntry, migrateLegacyProfileIfNeeded,
  normalizeWorktree, pruneExpiredRuntimeCache, resolveGlobalDbPath, resolveProfilePaths,
  resolveWorkspaceDbPath, setRuntimeCacheEntry
};

/**
 * Local SQLite persistence store for Video Creation Toolkit.
 */
export class VctStore {
  constructor(optionsOrDbPath = {}) {
    if (typeof optionsOrDbPath === "string" && optionsOrDbPath.trim()) {
      this.env = process.env;
      this.dbPath = path.resolve(optionsOrDbPath.trim());
      this.cwd = process.cwd();
      this.globalDbPath = resolveGlobalDbPath(this.env);
    } else {
      const opts = optionsOrDbPath && typeof optionsOrDbPath === "object" ? optionsOrDbPath : {};
      this.env = opts.env || process.env;
      this.cwd = opts.cwd || process.cwd();
      this.dbPath = opts.dbPath ? path.resolve(opts.dbPath) : resolveWorkspaceDbPath(this.cwd, this.env);
      this.globalDbPath = opts.globalDbPath ? path.resolve(opts.globalDbPath) : resolveGlobalDbPath(this.env);
    }

    if (!this.dbPath) {
      throw new Error(
        `Refusing to open project VctStore inside VCT plugin directory (${path.resolve(this.cwd)}).`
      );
    }

    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    try {
      this.db.exec("PRAGMA busy_timeout = 5000;");
      this.db.exec("PRAGMA journal_mode = WAL;");
      this.db.exec("PRAGMA synchronous = NORMAL;");
      this.db.exec("PRAGMA foreign_keys = ON;");
      initStoreSchema(this.db);
    } catch (err) {
      try {
        this.db.close();
      } catch {
        // Ignore close failure during failed initialization
      }
      throw err;
    }
    this._globalStore = null;
    this._closed = false;
  }

  getGlobalStore() {
    if (path.resolve(this.globalDbPath) === path.resolve(this.dbPath)) {
      return null;
    }
    if (!this._globalStore || this._globalStore._closed) {
      this._globalStore = new VctGlobalStore({ dbPath: this.globalDbPath, env: this.env });
    }
    return this._globalStore;
  }

  getConfig(cwd = this.cwd, opts = {}) {
    return loadConfig({ cwd, env: this.env, createGlobalIfMissing: true, ...opts });
  }

  setMeta(key, value) {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO meta(key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(String(key), String(value), now);
  }

  getMeta(key) {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(String(key));
    return row ? row.value : null;
  }

  /**
   * Read a project row without mutating SQLite. Reports last_storyboard_at as null
   * if the active video's storyboard.json is absent; call reconcileProjectStoryboard() to persist.
   */
  getProject(worktree = this.cwd) {
    const key = normalizeWorktree(worktree);
    const row = this.db.prepare("SELECT * FROM projects WHERE worktree = ?").get(key) || null;
    if (row && row.last_storyboard_at) {
      const storyboardPath = resolveActiveVideoPaths(worktree).storyboardPath;
      if (!fs.existsSync(storyboardPath)) return { ...row, last_storyboard_at: null };
    }
    return row;
  }

  reconcileProjectStoryboard(worktree = this.cwd) {
    const key = normalizeWorktree(worktree);
    const row = this.db.prepare("SELECT * FROM projects WHERE worktree = ?").get(key) || null;
    if (row && row.last_storyboard_at) {
      const storyboardPath = resolveActiveVideoPaths(worktree).storyboardPath;
      if (!fs.existsSync(storyboardPath)) {
        this.db.prepare("UPDATE projects SET last_storyboard_at = NULL WHERE worktree = ?").run(key);
        return { ...row, last_storyboard_at: null };
      }
    }
    return row;
  }

  upsertProject({
    worktree = this.cwd,
    name = null,
    activeEngine = null,
    profilePath = undefined,
    lastStoryboardAt = null,
    createGlobalIfMissing = false
  } = {}) {
    let normalizedEngine = null;
    if (activeEngine !== null && activeEngine !== undefined) {
      if (typeof activeEngine !== "string" || !VALID_ENGINES.has(activeEngine.trim().toLowerCase())) {
        throw new TypeError(`Invalid activeEngine "${String(activeEngine)}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`);
      }
      normalizedEngine = activeEngine.trim().toLowerCase();
    }
    if (profilePath !== undefined && profilePath !== null && (typeof profilePath !== "string" || !profilePath.trim())) {
      throw new TypeError("upsertProject profilePath must be a non-empty string, null, or undefined");
    }
    const key = normalizeWorktree(worktree);
    const existing = this.db.prepare("SELECT * FROM projects WHERE worktree = ?").get(key) || null;
    const now = new Date().toISOString();
    const nextName = name || existing?.name || path.basename(path.resolve(worktree));
    const nextEngine = normalizedEngine || existing?.active_engine || this.getConfig(worktree, { createGlobalIfMissing }).defaultEngine;
    const nextProfilePath = profilePath === undefined ? existing?.profile_path || null : profilePath === null ? null : profilePath.trim();
    const nextStoryboard = lastStoryboardAt !== null ? lastStoryboardAt : existing?.last_storyboard_at || null;
    this.db.prepare(
      `INSERT INTO projects(worktree, name, active_engine, profile_path, last_storyboard_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(worktree) DO UPDATE SET name = excluded.name, active_engine = excluded.active_engine,
         profile_path = excluded.profile_path, last_storyboard_at = excluded.last_storyboard_at, updated_at = excluded.updated_at`
    ).run(key, nextName, nextEngine, nextProfilePath, nextStoryboard, now);
    return this.getProject(key);
  }

  ensureProfileMigrated(worktree = this.cwd) {
    return migrateLegacyProfileIfNeeded(this.db, worktree, {
      ensureProject: (wt, profileFilePath) => this.upsertProject({ worktree: wt, profilePath: profileFilePath })
    });
  }

  peekProfile(worktree = this.cwd) {
    return peekProfileRecord(this.db, worktree);
  }

  loadProfile(worktree = this.cwd) {
    return loadProfileRecord(this.db, worktree, {
      ensureProject: (wt, profileFilePath) => this.upsertProject({ worktree: wt, profilePath: profileFilePath })
    });
  }

  saveProfile(worktree = this.cwd, profile, { sourceVideos = [], writeFiles = true } = {}) {
    return saveProfileRecord(this.db, worktree, profile, {
      sourceVideos,
      writeFiles,
      ensureProject: (wt, profileFilePath) => this.upsertProject({ worktree: wt, profilePath: profileFilePath })
    });
  }

  ensureLibraryInitialized(worktree = this.cwd, opts = {}) { return ensureLibraryInitialized(this, worktree, opts); }
  readWorkspacePointer(worktree = this.cwd) { return readWorkspacePointerReadOnly(worktree); }
  listSeries(worktree = this.cwd, opts = {}) { return listSeries(this, worktree, opts); }
  getSeries(worktree = this.cwd, seriesId) { return getSeries(this, worktree, seriesId); }
  createSeries(worktree = this.cwd, input = {}) { return createSeries(this, worktree, input); }
  updateSeries(worktree = this.cwd, seriesId, patch = {}) { return updateSeries(this, worktree, seriesId, patch); }
  archiveSeries(worktree = this.cwd, seriesId) { return archiveSeries(this, worktree, seriesId); }
  listVideos(worktree = this.cwd, opts = {}) { return listVideos(this, worktree, opts); }
  getVideo(worktree = this.cwd, videoId) { return getVideo(this, worktree, videoId); }
  createVideo(worktree = this.cwd, input = {}) { return createVideo(this, worktree, input); }
  updateVideo(worktree = this.cwd, videoId, patch = {}) { return updateVideo(this, worktree, videoId, patch); }
  selectActiveVideo(worktree = this.cwd, videoId) { return selectActiveVideo(this, worktree, videoId); }
  archiveVideo(worktree = this.cwd, videoId) { return archiveVideo(this, worktree, videoId); }
  moveVideoToSeries(worktree = this.cwd, videoId, targetSeriesId) { return moveVideoToSeries(this, worktree, videoId, targetSeriesId); }
  spawnCutVideo(worktree = this.cwd, sourceVideoId, opts = {}) { return spawnCutVideo(this, worktree, sourceVideoId, opts); }
  resolveEffectiveProfile(worktree = this.cwd, opts = {}) { return resolveEffectiveProfileForTarget(this, worktree, opts); }

  getProjectScript(worktree = this.cwd, opts = {}) { return getProjectScriptRecord(this.db, worktree, opts); }

  reconcileProjectScript(worktree = this.cwd, opts = {}) { return reconcileProjectScriptRecord(this.db, worktree, opts); }

  setProjectScript(worktree = this.cwd, scriptDoc, { writeFiles = true, seriesId = null, videoId = null } = {}) {
    return setProjectScriptRecord(this.db, worktree, scriptDoc, {
      writeFiles, seriesId, videoId, ensureProject: (wt) => this.upsertProject({ worktree: wt, createGlobalIfMissing: false })
    });
  }

  addLearnedRule({ scope = "project", worktree = this.cwd, seriesId = null, category = "general", timestampRef = null, ruleText, writeFiles = true } = {}) {
    return addLearnedRuleRecord({ db: this.db, globalStore: this.getGlobalStore(), scope, worktree, seriesId, category, timestampRef, ruleText, writeFiles });
  }

  listLearnedRules({ scope = "all", worktree = this.cwd, seriesId = null, seriesChain = null, category = null, limit = 50 } = {}) {
    return listLearnedRuleRecords({ db: this.db, globalStore: this.getGlobalStore(), scope, worktree, seriesId, seriesChain, category, limit });
  }

  updateLearnedRule(id, { scope = "all", worktree = this.cwd, seriesId = null, category = undefined, timestampRef = undefined, ruleText = undefined, writeFiles = true } = {}) {
    return updateLearnedRuleRecord({ db: this.db, globalStore: this.getGlobalStore(), id, scope, worktree, seriesId, category, timestampRef, ruleText, writeFiles });
  }

  removeLearnedRule(id, { scope = "all", worktree = this.cwd, seriesId = null, writeFiles = true } = {}) {
    return removeLearnedRuleRecord({ db: this.db, globalStore: this.getGlobalStore(), id, scope, worktree, seriesId, writeFiles });
  }

  countRules(worktree = this.cwd) {
    const key = normalizeWorktree(worktree);
    const localRules =
      this.db.prepare("SELECT COUNT(*) AS c FROM learned_rules WHERE scope IN ('project', 'series') AND worktree = ?").get(key)?.c || 0;
    const gs = this.getGlobalStore();
    const globalRules = gs
      ? gs.countGlobalRules()
      : this.db.prepare("SELECT COUNT(*) AS c FROM learned_rules WHERE scope = 'global'").get()?.c || 0;
    return localRules + globalRules;
  }

  _resolveJobScope(opts) {
    const wt = opts.worktree ?? this.cwd;
    const hasExplicit = (opts.seriesId !== undefined && opts.seriesId !== null) || (opts.videoId !== undefined && opts.videoId !== null);
    const scoped = hasExplicit
      ? resolveVideoTargetIds(this.db, wt, { seriesId: opts.seriesId ?? null, videoId: opts.videoId ?? null })
      : (() => { const p = getActiveLibraryPointer(this.db, wt); return { seriesId: p.activeSeriesId, videoId: p.activeVideoId }; })();
    return { ...opts, worktree: wt, seriesId: scoped.seriesId, videoId: scoped.videoId };
  }

  recordJob(opts = {}) { return recordJobRecord(this.db, this._resolveJobScope(opts)); }
  createJob(opts = {}) { return createJobRecord(this.db, this._resolveJobScope(opts)); }
  updateJob(jobId, patch = {}) { return updateJobRecord(this.db, jobId, patch); }
  getJob(jobId) { return getJobRecord(this.db, jobId); }
  listJobs({ worktree = this.cwd, tool = null, status = null, seriesId = null, videoId = null, limit = 20 } = {}) {
    return listJobRecords(this.db, { worktree, tool, status, seriesId, videoId, limit });
  }
  countActiveJobsForVideo(worktree = this.cwd, videoId) { return countActiveJobsForVideo(this.db, worktree, videoId); }
  countActiveJobsForSeries(worktree = this.cwd, seriesId) { return countActiveJobsForSeries(this.db, worktree, seriesId); }
  _getFileSizeBytes(filePath) {
    try { return fs.statSync(filePath).size; } catch (err) { if (err?.code === "ENOENT") return 0; throw err; }
  }
  getDatabaseSizeBytes() { return this._getFileSizeBytes(this.dbPath) + this._getFileSizeBytes(`${this.dbPath}-wal`); }

  getStats(worktree = this.cwd) {
    const key = normalizeWorktree(worktree);
    const totalJobs = this.db.prepare("SELECT COUNT(*) AS c FROM jobs WHERE worktree = ?").get(key)?.c || 0;
    const totalRules = this.countRules(worktree);
    const profileEntry = this.peekProfile(worktree);
    const project = this.getProject(worktree);

    return {
      dbPath: this.dbPath,
      dbSizeBytes: this.getDatabaseSizeBytes(),
      worktree: path.resolve(worktree),
      project,
      hasProfile: Boolean(profileEntry),
      profilePath: profileEntry?.profilePath || null,
      profileUpdatedAt: profileEntry?.updatedAt || null,
      activeBundle: profileEntry?.activeBundle || null,
      needsProfileMigration: Boolean(profileEntry?.needsMigration),
      totalJobs,
      totalRules
    };
  }

  _doctorGlobalStore(key) {
    return typeof key === "string" && key.trim() === DOCTOR_CACHE_KEY ? this.getGlobalStore() : null;
  }

  setRuntimeCache(key, value, { ttlMs = null } = {}) {
    const gs = this._doctorGlobalStore(key);
    if (gs) { gs.setRuntimeCache(key, value, { ttlMs }); return; }
    setRuntimeCacheEntry(key, value, ttlMs, { db: this.db });
  }

  getRuntimeCache(key) {
    const gs = this._doctorGlobalStore(key);
    return gs ? gs.getRuntimeCache(key) : getRuntimeCacheEntry(key, { db: this.db });
  }

  invalidateRuntimeCache(key = null) {
    const gs = this._doctorGlobalStore(key);
    return gs ? gs.invalidateRuntimeCache(key) : deleteRuntimeCacheEntry(key, { db: this.db });
  }

  prune({ maxJobAgeDays = 60, maxDatabaseSizeMB = 250 } = {}) {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let deletedCache = pruneExpiredRuntimeCache({ db: this.db, nowMs });
    const gs = this.getGlobalStore();
    if (gs) deletedCache += gs.pruneRuntimeCache({ nowMs });
    let deletedJobs = 0;

    if (Number.isFinite(maxJobAgeDays) && maxJobAgeDays > 0) {
      const cutoff = new Date(nowMs - maxJobAgeDays * 86400 * 1000).toISOString();
      deletedJobs += this.db.prepare("DELETE FROM jobs WHERE created_at < ?").run(cutoff).changes || 0;
    }

    let vacuumed = false;
    if (Number.isFinite(maxDatabaseSizeMB) && maxDatabaseSizeMB > 0) {
      const limitBytes = maxDatabaseSizeMB * 1024 * 1024;
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      if (this.getDatabaseSizeBytes() > limitBytes) {
        deletedCache += deleteRuntimeCacheEntry(null, { db: this.db });
        deletedJobs += this.db.prepare("DELETE FROM jobs WHERE id NOT IN (SELECT id FROM jobs ORDER BY id DESC LIMIT 100)").run().changes || 0;
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
        this.db.exec("VACUUM;");
        this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
        vacuumed = true;
      }
    }

    this.setMeta("last_pruned_at", nowIso);
    return { deletedJobs, deletedCache, vacuumed };
  }

  maybePrune({ maxJobAgeDays = 60, maxDatabaseSizeMB = 250 } = {}) {
    const limitBytes = Number.isFinite(maxDatabaseSizeMB) && maxDatabaseSizeMB > 0 ? maxDatabaseSizeMB * 1024 * 1024 : 0;
    const overSize = limitBytes > 0 && this.getDatabaseSizeBytes() > limitBytes;
    if (!overSize) {
      const last = this.getMeta("last_pruned_at");
      const lastMs = last ? Date.parse(last) : 0;
      if (Number.isFinite(lastMs) && Date.now() - lastMs < 86400 * 1000) return null;
    }
    return this.prune({ maxJobAgeDays, maxDatabaseSizeMB });
  }

  close() {
    try {
      if (this._globalStore) { const gs = this._globalStore; this._globalStore = null; gs.close(); }
    } finally {
      if (!this._closed && this.db) { this._closed = true; this.db.close(); }
    }
  }
}

/**
 * Cache and manage per-workspace VctStore instances (<workspace>/.vct/vct.db).
 */
export class VctStoreRegistry {
  constructor(fallbackStore = null, { env = process.env } = {}) {
    this.fallbackStore = fallbackStore;
    this.env = env;
    this._stores = new Map();
    if (fallbackStore && typeof fallbackStore.close === "function") {
      if (!fallbackStore[WRAPPED_FALLBACK_CLOSE]) {
        const registries = new Set();
        const prevClose = fallbackStore.close.bind(fallbackStore);
        fallbackStore[WRAPPED_FALLBACK_CLOSE] = registries;
        fallbackStore.close = () => { for (const reg of registries) reg.closeAll(); return prevClose(); };
      }
      fallbackStore[WRAPPED_FALLBACK_CLOSE].add(this);
    }
  }

  hasStore(worktree = process.cwd()) {
    const resolved = path.resolve(String(worktree || process.cwd()));
    const dbPath = resolveWorkspaceDbPath(resolved, this.env);
    if (!dbPath) return false;
    const normalizedDbPath = normalizeWorktree(dbPath);
    if (this.fallbackStore && !this.fallbackStore._closed && normalizeWorktree(this.fallbackStore.dbPath) === normalizedDbPath) return true;
    const existing = this._stores.get(normalizedDbPath);
    return Boolean((existing && !existing._closed) || fs.existsSync(dbPath));
  }

  getStore(worktree = process.cwd()) {
    const resolved = path.resolve(String(worktree || process.cwd()));
    const dbPath = resolveWorkspaceDbPath(resolved, this.env);
    if (!dbPath) throw new Error(`Refusing to open VctStore inside VCT plugin directory (${resolved}).`);
    const normalizedDbPath = normalizeWorktree(dbPath);
    if (this.fallbackStore && !this.fallbackStore._closed && normalizeWorktree(this.fallbackStore.dbPath) === normalizedDbPath) return this.fallbackStore;
    let existing = this._stores.get(normalizedDbPath);
    if (existing && !existing._closed) return existing;
    existing = new VctStore({ cwd: resolved, dbPath, env: this.env });
    this._stores.set(normalizedDbPath, existing);
    return existing;
  }

  closeExcept(activeWorktree) {
    const activeDbPath = activeWorktree ? resolveWorkspaceDbPath(activeWorktree, this.env) : null;
    const activeKey = activeDbPath ? normalizeWorktree(activeDbPath) : null;
    for (const [key, store] of this._stores.entries()) {
      if (key !== activeKey) { store.close(); this._stores.delete(key); }
    }
  }

  closeAll() {
    for (const store of this._stores.values()) store.close();
    this._stores.clear();
  }
}
