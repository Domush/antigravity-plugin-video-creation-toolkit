// Architectural justification (AGENTS.md rule 5): Node 22 ships built-in node:sqlite
// marked experimental; importing DatabaseSync through sqlite-runtime.js filters ONLY
// that specific SQLite ExperimentalWarning while preserving zero-dependency persistence
// and keeping CLI/MCP stderr clean.
import { DatabaseSync } from "./sqlite-runtime.js";
import fs from "node:fs";
import path from "node:path";
import { VALID_ENGINES, loadConfig, readJsonObjectStrict } from "./config.js";
import { DOCTOR_CACHE_KEY } from "./doctor.js";
import { BRAND_TEMPLATES, renderBrandMarkdown } from "./brand-templates.js";
import { VctGlobalStore, getRuntimeCacheEntry, invalidateRuntimeCacheEntry, setRuntimeCacheEntry } from "./store-global.js";
import { addLearnedRuleRecord, listLearnedRuleRecords, removeLearnedRuleRecord } from "./store-rules.js";
import { createJobRecord, getJobRecord, listJobRecords, recordJobRecord, updateJobRecord } from "./store-jobs.js";
import { initStoreSchema, normalizeWorktree, resolveGlobalDbPath, resolveWorkspaceDbPath } from "./store-schema.js";
import { getProjectScriptRecord, setProjectScriptRecord } from "./store-scripts.js";

export { BRAND_TEMPLATES, VctGlobalStore, normalizeWorktree, resolveGlobalDbPath, resolveWorkspaceDbPath };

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

  getProject(worktree = this.cwd) {
    const key = normalizeWorktree(worktree);
    const row = this.db.prepare("SELECT * FROM projects WHERE worktree = ?").get(key) || null;
    if (row && row.last_storyboard_at) {
      const storyboardPath = path.join(path.resolve(worktree), ".vct", "storyboard.json");
      if (!fs.existsSync(storyboardPath)) {
        this.db.prepare("UPDATE projects SET last_storyboard_at = NULL WHERE worktree = ?").run(key);
        return { ...row, last_storyboard_at: null };
      }
    }
    return row;
  }

  upsertProject({ worktree = this.cwd, name = null, activeEngine = null, brandPath = null, lastStoryboardAt = null } = {}) {
    let normalizedEngine = null;
    if (activeEngine !== null && activeEngine !== undefined) {
      if (typeof activeEngine !== "string" || !VALID_ENGINES.has(activeEngine.trim().toLowerCase())) {
        throw new TypeError(
          `Invalid activeEngine "${String(activeEngine)}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`
        );
      }
      normalizedEngine = activeEngine.trim().toLowerCase();
    }

    const key = normalizeWorktree(worktree);
    const existing = this.getProject(key);
    const now = new Date().toISOString();
    const nextName = name || existing?.name || path.basename(path.resolve(worktree));
    const nextEngine = normalizedEngine || existing?.active_engine || this.getConfig(worktree).defaultEngine;
    const nextBrandPath = brandPath !== null ? brandPath : existing?.brand_path || null;
    const nextStoryboard = lastStoryboardAt !== null ? lastStoryboardAt : existing?.last_storyboard_at || null;

    this.db
      .prepare(
        `INSERT INTO projects(worktree, name, active_engine, brand_path, last_storyboard_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(worktree) DO UPDATE SET
           name = excluded.name,
           active_engine = excluded.active_engine,
           brand_path = excluded.brand_path,
           last_storyboard_at = excluded.last_storyboard_at,
           updated_at = excluded.updated_at`
      )
      .run(key, nextName, nextEngine, nextBrandPath, nextStoryboard, now);

    return this.getProject(key);
  }

  getBrandSystem(worktree = this.cwd) {
    const key = normalizeWorktree(worktree);
    const row = this.db.prepare("SELECT * FROM brand_systems WHERE worktree = ?").get(key);
    const diskPath = path.join(path.resolve(worktree), ".vct", "brand-design-system.json");
    const diskExists = fs.existsSync(diskPath);

    if (row && diskExists) {
      const stat = fs.statSync(diskPath);
      const parsedDisk = readJsonObjectStrict(diskPath, "brand design system");
      const dbMs = Number.isFinite(Date.parse(row.updated_at)) ? Date.parse(row.updated_at) : 0;
      const jsonUpdatedMs = typeof parsedDisk.updatedAt === "string" ? Date.parse(parsedDisk.updatedAt) : Number.NaN;
      const diskEffectiveMs = Math.max(stat.mtimeMs, Number.isFinite(jsonUpdatedMs) ? jsonUpdatedMs : 0);

      if (diskEffectiveMs > dbMs) {
        const diskUpdatedIso = new Date(diskEffectiveMs).toISOString();
        this.db
          .prepare("UPDATE brand_systems SET config_json = ?, updated_at = ? WHERE worktree = ?")
          .run(JSON.stringify(parsedDisk, null, 2), diskUpdatedIso, key);
        return {
          source: "workspace-file",
          brand: parsedDisk,
          sourceVideos: row.source_videos_json ? JSON.parse(row.source_videos_json) : [],
          updatedAt: diskUpdatedIso
        };
      }
    }

    if (row) {
      return {
        source: "sqlite",
        brand: JSON.parse(row.config_json),
        sourceVideos: row.source_videos_json ? JSON.parse(row.source_videos_json) : [],
        updatedAt: row.updated_at
      };
    }

    if (diskExists) {
      const parsed = readJsonObjectStrict(diskPath, "brand design system");
      return {
        source: "workspace-file",
        brand: parsed,
        sourceVideos: [],
        updatedAt: fs.statSync(diskPath).mtime.toISOString()
      };
    }

    return null;
  }

  setBrandSystem(worktree = this.cwd, brandConfig, { sourceVideos = [], writeFiles = true } = {}) {
    if (!brandConfig || typeof brandConfig !== "object" || Array.isArray(brandConfig)) {
      throw new TypeError("brandConfig must be a non-null object");
    }
    if (!Array.isArray(sourceVideos) || sourceVideos.some((v) => typeof v !== "string")) {
      throw new TypeError("sourceVideos must be an array of strings");
    }
    const key = normalizeWorktree(worktree);
    const videos = sourceVideos;
    let brandFilePath = null;
    let now = new Date().toISOString();

    if (writeFiles) {
      const vctDir = path.join(path.resolve(worktree), ".vct");
      fs.mkdirSync(vctDir, { recursive: true });
      brandFilePath = path.join(vctDir, "brand-design-system.json");
      fs.writeFileSync(brandFilePath, JSON.stringify(brandConfig, null, 2) + "\n", "utf8");
      fs.writeFileSync(path.join(vctDir, "BRAND.md"), renderBrandMarkdown(brandConfig), "utf8");
      const diskMtimeMs = Math.ceil(fs.statSync(brandFilePath).mtimeMs);
      now = new Date(Math.max(Date.now(), diskMtimeMs)).toISOString();
    }

    this.db
      .prepare(
        `INSERT INTO brand_systems(worktree, config_json, source_videos_json, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(worktree) DO UPDATE SET
           config_json = excluded.config_json,
           source_videos_json = excluded.source_videos_json,
           updated_at = excluded.updated_at`
      )
      .run(key, JSON.stringify(brandConfig, null, 2), JSON.stringify(videos), now);

    this.upsertProject({ worktree, brandPath: brandFilePath });
    return {
      brand: brandConfig,
      brandPath: brandFilePath,
      brandMarkdownPath: brandFilePath ? path.join(path.dirname(brandFilePath), "BRAND.md") : null,
      sourceVideos: videos,
      updatedAt: now
    };
  }

  getProjectScript(worktree = this.cwd) {
    return getProjectScriptRecord(this.db, worktree);
  }

  setProjectScript(worktree = this.cwd, scriptDoc, { writeFiles = true } = {}) {
    return setProjectScriptRecord(this.db, worktree, scriptDoc, {
      writeFiles,
      ensureProject: (wt) => this.upsertProject({ worktree: wt })
    });
  }

  addLearnedRule({ scope = "project", worktree = this.cwd, category = "general", timestampRef = null, ruleText, writeFiles = true } = {}) {
    return addLearnedRuleRecord({
      db: this.db,
      globalStore: this.getGlobalStore(),
      scope,
      worktree,
      category,
      timestampRef,
      ruleText,
      writeFiles
    });
  }

  listLearnedRules({ scope = "all", worktree = this.cwd, category = null, limit = 50 } = {}) {
    return listLearnedRuleRecords({
      db: this.db,
      globalStore: this.getGlobalStore(),
      scope,
      worktree,
      category,
      limit
    });
  }

  removeLearnedRule(id, { scope = "all", worktree = this.cwd, writeFiles = true } = {}) {
    return removeLearnedRuleRecord({
      db: this.db,
      globalStore: this.getGlobalStore(),
      id,
      scope,
      worktree,
      writeFiles
    });
  }

  recordJob(opts = {}) {
    return recordJobRecord(this.db, { worktree: this.cwd, ...opts });
  }

  createJob(opts = {}) {
    return createJobRecord(this.db, { worktree: this.cwd, ...opts });
  }

  updateJob(jobId, patch = {}) {
    return updateJobRecord(this.db, jobId, patch);
  }

  getJob(jobId) {
    return getJobRecord(this.db, jobId);
  }

  listJobs({ worktree = this.cwd, tool = null, status = null, limit = 20 } = {}) {
    return listJobRecords(this.db, { worktree, tool, status, limit });
  }

  _getFileSizeBytes(filePath) {
    try {
      return fs.statSync(filePath).size;
    } catch (err) {
      if (err?.code === "ENOENT") {
        return 0;
      }
      throw err;
    }
  }

  getDatabaseSizeBytes() {
    return this._getFileSizeBytes(this.dbPath) + this._getFileSizeBytes(`${this.dbPath}-wal`);
  }

  getStats(worktree = this.cwd) {
    const key = normalizeWorktree(worktree);
    const totalJobs = this.db.prepare("SELECT COUNT(*) AS c FROM jobs WHERE worktree = ?").get(key)?.c || 0;
    const projectRules =
      this.db.prepare("SELECT COUNT(*) AS c FROM learned_rules WHERE scope = 'project' AND worktree = ?").get(key)?.c || 0;
    const gs = this.getGlobalStore();
    const globalRules = gs
      ? gs.countGlobalRules()
      : this.db.prepare("SELECT COUNT(*) AS c FROM learned_rules WHERE scope = 'global'").get()?.c || 0;
    const totalRules = projectRules + globalRules;
    const brand = this.getBrandSystem(worktree);
    const project = this.getProject(worktree);

    return {
      dbPath: this.dbPath,
      dbSizeBytes: this.getDatabaseSizeBytes(),
      worktree: path.resolve(worktree),
      project,
      hasBrandSystem: Boolean(brand),
      brandUpdatedAt: brand?.updatedAt || null,
      totalJobs,
      totalRules
    };
  }

  setRuntimeCache(key, value, { ttlMs = null } = {}) {
    if (typeof key === "string" && key.trim() === DOCTOR_CACHE_KEY) {
      const gs = this.getGlobalStore();
      if (gs) {
        gs.setRuntimeCache(key, value, { ttlMs });
        return;
      }
    }
    setRuntimeCacheEntry(this.db, key, value, { ttlMs });
  }

  getRuntimeCache(key) {
    if (typeof key === "string" && key.trim() === DOCTOR_CACHE_KEY) {
      const gs = this.getGlobalStore();
      if (gs) {
        return gs.getRuntimeCache(key);
      }
    }
    return getRuntimeCacheEntry(this.db, key);
  }

  invalidateRuntimeCache(key = null) {
    if (typeof key === "string" && key.trim() === DOCTOR_CACHE_KEY) {
      const gs = this.getGlobalStore();
      if (gs) {
        return gs.invalidateRuntimeCache(key);
      }
    }
    return invalidateRuntimeCacheEntry(this.db, key);
  }

  prune({ maxJobAgeDays = 60, maxDatabaseSizeMB = 250 } = {}) {
    const nowIso = new Date().toISOString();
    let deletedCache =
      this.db.prepare("DELETE FROM runtime_cache WHERE expires_at IS NOT NULL AND expires_at <= ?").run(nowIso).changes || 0;
    let deletedJobs = 0;

    if (Number.isFinite(maxJobAgeDays) && maxJobAgeDays > 0) {
      const cutoff = new Date(Date.now() - maxJobAgeDays * 86400 * 1000).toISOString();
      deletedJobs += this.db.prepare("DELETE FROM jobs WHERE created_at < ?").run(cutoff).changes || 0;
    }

    let vacuumed = false;
    if (Number.isFinite(maxDatabaseSizeMB) && maxDatabaseSizeMB > 0) {
      const limitBytes = maxDatabaseSizeMB * 1024 * 1024;
      this.db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
      if (this.getDatabaseSizeBytes() > limitBytes) {
        deletedCache += this.invalidateRuntimeCache();
        deletedJobs +=
          this.db
            .prepare("DELETE FROM jobs WHERE id NOT IN (SELECT id FROM jobs ORDER BY id DESC LIMIT 100)")
            .run().changes || 0;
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
      if (Number.isFinite(lastMs) && Date.now() - lastMs < 86400 * 1000) {
        return null;
      }
    }
    return this.prune({ maxJobAgeDays, maxDatabaseSizeMB });
  }

  close() {
    try {
      if (this._globalStore) {
        const gs = this._globalStore;
        this._globalStore = null;
        gs.close();
      }
    } finally {
      if (!this._closed && this.db) {
        this._closed = true;
        this.db.close();
      }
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
      const prevClose = fallbackStore.close.bind(fallbackStore);
      fallbackStore.close = () => {
        this.closeAll();
        return prevClose();
      };
    }
  }

  hasStore(worktree = process.cwd()) {
    const resolved = path.resolve(String(worktree || process.cwd()));
    const dbPath = resolveWorkspaceDbPath(resolved, this.env);
    if (!dbPath) return false;
    if (this.fallbackStore && !this.fallbackStore._closed && path.resolve(this.fallbackStore.dbPath) === dbPath) {
      return true;
    }
    const key = normalizeWorktree(dbPath);
    const existing = this._stores.get(key);
    if (existing && !existing._closed) return true;
    return fs.existsSync(dbPath);
  }

  getStore(worktree = process.cwd()) {
    const resolved = path.resolve(String(worktree || process.cwd()));
    const dbPath = resolveWorkspaceDbPath(resolved, this.env);
    if (!dbPath) {
      throw new Error(`Refusing to open VctStore inside VCT plugin directory (${resolved}).`);
    }
    if (this.fallbackStore && !this.fallbackStore._closed && path.resolve(this.fallbackStore.dbPath) === dbPath) {
      return this.fallbackStore;
    }
    const key = normalizeWorktree(dbPath);
    let existing = this._stores.get(key);
    if (existing && !existing._closed) {
      return existing;
    }
    existing = new VctStore({ cwd: resolved, dbPath, env: this.env });
    this._stores.set(key, existing);
    return existing;
  }

  closeExcept(activeWorktree) {
    const activeDbPath = activeWorktree ? resolveWorkspaceDbPath(activeWorktree, this.env) : null;
    const activeKey = activeDbPath ? normalizeWorktree(activeDbPath) : null;
    for (const [key, store] of this._stores.entries()) {
      if (key !== activeKey) {
        store.close();
        this._stores.delete(key);
      }
    }
  }

  closeAll() {
    for (const store of this._stores.values()) {
      store.close();
    }
    this._stores.clear();
  }
}

/**
 * Lightweight read-only store facade backed by disk `.vct/` files (if present) and `VctGlobalStore`,
 * guaranteeing read-only tool queries never create `<cwd>/.vct/` or `vct.db`.
 */
export function createReadOnlyStoreView(worktree = process.cwd(), { env = process.env, getGlobalStore = null } = {}) {
  const resolved = path.resolve(String(worktree || process.cwd()));
  const vctDir = path.join(resolved, ".vct");
  const readOptionalJson = (relName, label) => {
    const target = path.join(vctDir, relName);
    if (!fs.existsSync(target)) return null;
    try {
      return { data: readJsonObjectStrict(target, label), updatedAt: fs.statSync(target).mtime.toISOString() };
    } catch {
      return null;
    }
  };
  const globalStore = () => (typeof getGlobalStore === "function" ? getGlobalStore() : null);

  return {
    getConfig(targetWorktree = resolved, opts = {}) {
      return loadConfig({ cwd: targetWorktree, env, createGlobalIfMissing: false, ...opts });
    },
    getBrandSystem() {
      const entry = readOptionalJson("brand-design-system.json", "brand design system");
      return entry ? { source: "workspace-file", brand: entry.data, updatedAt: entry.updatedAt } : null;
    },
    getProject() {
      return null;
    },
    getProjectScript() {
      const entry = readOptionalJson("script.json", "script");
      return entry ? { source: "workspace-file", script: entry.data, updatedAt: entry.updatedAt } : null;
    },
    listLearnedRules({ scope = "all", category = null, limit = 50 } = {}) {
      if (scope === "project") return [];
      const gs = globalStore();
      return gs ? gs.listGlobalRules({ category, limit }) : [];
    },
    getStats() {
      const gs = globalStore();
      const totalRules = gs ? gs.countGlobalRules() : 0;
      return {
        worktree: resolved,
        hasBrandSystem: fs.existsSync(path.join(vctDir, "brand-design-system.json")),
        dbPath: resolveWorkspaceDbPath(resolved, env),
        dbSizeBytes: 0,
        projectsCount: 0,
        jobsCount: 0,
        totalRules
      };
    },
    listJobs() {
      return [];
    },
    getJob() {
      return null;
    },
    getRuntimeCache(cacheKey) {
      const gs = globalStore();
      return gs ? gs.getRuntimeCache(cacheKey) : null;
    },
    setRuntimeCache(cacheKey, summary, opts = {}) {
      const gs = globalStore();
      if (gs) gs.setRuntimeCache(cacheKey, summary, opts);
    },
    maybePrune() {},
    recordJob() {}
  };
}
