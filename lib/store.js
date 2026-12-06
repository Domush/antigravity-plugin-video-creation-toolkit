// Architectural justification (AGENTS.md rule 5): Node 22 ships built-in node:sqlite
// marked experimental; importing DatabaseSync through sqlite-runtime.js filters ONLY
// that specific SQLite ExperimentalWarning while preserving zero-dependency persistence
// and keeping CLI/MCP stderr clean.
import { DatabaseSync } from "./sqlite-runtime.js";
import fs from "node:fs";
import path from "node:path";
import { VALID_ENGINES, loadConfig, readJsonObjectStrict } from "./config.js";
import {
  BRAND_TEMPLATES,
  renderBrandMarkdown,
  renderLearnedRulesMarkdown
} from "./brand-templates.js";
import {
  getDefaultDbPath,
  initStoreSchema,
  normalizeWorktree
} from "./store-schema.js";
import { getProjectScriptRecord, setProjectScriptRecord } from "./store-scripts.js";

export { BRAND_TEMPLATES, getDefaultDbPath, normalizeWorktree };

/**
 * Local SQLite persistence store for Video Creation Toolkit.
 */
export class VctStore {
  constructor(optionsOrDbPath = {}) {
    if (typeof optionsOrDbPath === "string" && optionsOrDbPath.trim()) {
      this.dbPath = path.resolve(optionsOrDbPath.trim());
      this.cwd = process.cwd();
    } else {
      const opts = optionsOrDbPath && typeof optionsOrDbPath === "object" ? optionsOrDbPath : {};
      this.cwd = opts.cwd || process.cwd();
      this.dbPath = opts.dbPath ? path.resolve(opts.dbPath) : getDefaultDbPath();
    }

    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.db.exec("PRAGMA busy_timeout = 5000;");
    this.db.exec("PRAGMA synchronous = NORMAL;");
    this.db.exec("PRAGMA foreign_keys = ON;");
    initStoreSchema(this.db);
    this._closed = false;
  }

  getConfig(cwd = this.cwd) {
    return loadConfig({ cwd, dbPath: this.dbPath, createGlobalIfMissing: true });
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
    return this.db.prepare("SELECT * FROM projects WHERE worktree = ?").get(key) || null;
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
    if (row) {
      return {
        source: "sqlite",
        brand: JSON.parse(row.config_json),
        sourceVideos: row.source_videos_json ? JSON.parse(row.source_videos_json) : [],
        updatedAt: row.updated_at
      };
    }

    const diskPath = path.join(path.resolve(worktree), ".vct", "brand-design-system.json");
    if (fs.existsSync(diskPath)) {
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
    const now = new Date().toISOString();
    const videos = sourceVideos;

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

    let brandFilePath = null;
    if (writeFiles) {
      const vctDir = path.join(path.resolve(worktree), ".vct");
      fs.mkdirSync(vctDir, { recursive: true });
      brandFilePath = path.join(vctDir, "brand-design-system.json");
      fs.writeFileSync(brandFilePath, JSON.stringify(brandConfig, null, 2) + "\n", "utf8");
      fs.writeFileSync(path.join(vctDir, "BRAND.md"), renderBrandMarkdown(brandConfig), "utf8");
    }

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
    if (typeof ruleText !== "string" || ruleText.trim().length === 0) {
      throw new TypeError("addLearnedRule requires a non-empty ruleText string");
    }
    if (scope !== "project" && scope !== "global") {
      throw new TypeError(`Invalid scope "${String(scope)}" for addLearnedRule; expected "project" or "global"`);
    }
    const cleanScope = scope;
    const key = cleanScope === "global" ? "*" : normalizeWorktree(worktree);
    const cleanCat = typeof category === "string" && category.trim() ? category.trim().toLowerCase() : "general";
    const cleanTs = typeof timestampRef === "string" && timestampRef.trim() ? timestampRef.trim() : null;
    const now = new Date().toISOString();

    const info = this.db
      .prepare(
        `INSERT INTO learned_rules(scope, worktree, category, timestamp_ref, rule_text, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(cleanScope, key, cleanCat, cleanTs, ruleText.trim(), now);

    if (writeFiles && cleanScope === "project") {
      const vctDir = path.join(path.resolve(worktree), ".vct");
      fs.mkdirSync(vctDir, { recursive: true });
      const rules = this.listLearnedRules({ scope: "project", worktree, limit: 200 });
      fs.writeFileSync(
        path.join(vctDir, "LEARNED_RULES.md"),
        renderLearnedRulesMarkdown(rules, "Project Learned Editing Rules"),
        "utf8"
      );
    }

    return this.db.prepare("SELECT * FROM learned_rules WHERE id = ?").get(Number(info.lastInsertRowid));
  }

  listLearnedRules({ scope = "all", worktree = this.cwd, category = null, limit = 50 } = {}) {
    if (scope !== "all" && scope !== "project" && scope !== "global") {
      throw new TypeError(`Invalid scope "${String(scope)}" for listLearnedRules; expected "project", "global", or "all"`);
    }
    const key = normalizeWorktree(worktree);
    const maxRows = Math.max(1, Math.min(500, Number.isFinite(limit) ? limit : 50));
    const clauses = [];
    const params = [];

    if (scope === "global") {
      clauses.push("scope = 'global'");
    } else if (scope === "project") {
      clauses.push("scope = 'project' AND worktree = ?");
      params.push(key);
    } else {
      clauses.push("(scope = 'global' OR (scope = 'project' AND worktree = ?))");
      params.push(key);
    }

    if (category && typeof category === "string" && category.trim()) {
      clauses.push("category = ?");
      params.push(category.trim().toLowerCase());
    }

    params.push(maxRows);
    const sql = `SELECT * FROM learned_rules WHERE ${clauses.join(" AND ")} ORDER BY id DESC LIMIT ?`;
    return this.db.prepare(sql).all(...params);
  }

  removeLearnedRule(id, { worktree = this.cwd, writeFiles = true } = {}) {
    const numId = Number(id);
    if (!Number.isSafeInteger(numId) || numId <= 0) {
      throw new TypeError("removeLearnedRule requires a positive integer id");
    }
    const key = normalizeWorktree(worktree);
    const existing = this.db
      .prepare("SELECT * FROM learned_rules WHERE id = ? AND (scope = 'global' OR (scope = 'project' AND worktree = ?))")
      .get(numId, key);
    if (!existing) return false;
    const info = this.db
      .prepare("DELETE FROM learned_rules WHERE id = ? AND (scope = 'global' OR (scope = 'project' AND worktree = ?))")
      .run(numId, key);
    if (!info.changes) return false;

    if (writeFiles && existing.scope === "project") {
      const vctDir = path.join(path.resolve(worktree), ".vct");
      if (fs.existsSync(vctDir)) {
        const rules = this.listLearnedRules({ scope: "project", worktree, limit: 200 });
        fs.writeFileSync(
          path.join(vctDir, "LEARNED_RULES.md"),
          renderLearnedRulesMarkdown(rules, "Project Learned Editing Rules"),
          "utf8"
        );
      }
    }
    return true;
  }

  recordJob({
    sessionId = "default",
    worktree = this.cwd,
    tool,
    engine = null,
    status = "ok",
    inputPath = null,
    outputPath = null,
    durationMs = 0,
    metadata = null
  } = {}) {
    if (typeof tool !== "string" || !tool.trim()) {
      throw new TypeError("recordJob requires a non-empty tool name");
    }
    const key = normalizeWorktree(worktree);
    const now = new Date().toISOString();
    const info = this.db
      .prepare(
        `INSERT INTO jobs(session_id, worktree, tool, engine, status, input_path, output_path, duration_ms, metadata_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(sessionId),
        key,
        tool.trim(),
        engine ? String(engine) : null,
        String(status),
        inputPath ? String(inputPath) : null,
        outputPath ? String(outputPath) : null,
        Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0,
        metadata !== null && metadata !== undefined ? JSON.stringify(metadata) : null,
        now
      );
    return Number(info.lastInsertRowid);
  }

  listJobs({ worktree = this.cwd, tool = null, limit = 20 } = {}) {
    const key = normalizeWorktree(worktree);
    const maxRows = Math.max(1, Math.min(200, Number.isFinite(limit) ? limit : 20));
    if (tool && typeof tool === "string" && tool.trim()) {
      return this.db
        .prepare("SELECT * FROM jobs WHERE worktree = ? AND tool = ? ORDER BY id DESC LIMIT ?")
        .all(key, tool.trim(), maxRows);
    }
    return this.db
      .prepare("SELECT * FROM jobs WHERE worktree = ? ORDER BY id DESC LIMIT ?")
      .all(key, maxRows);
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
    const totalRules = this.db
      .prepare("SELECT COUNT(*) AS c FROM learned_rules WHERE scope = 'global' OR (scope = 'project' AND worktree = ?)")
      .get(key)?.c || 0;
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
    if (typeof key !== "string" || key.trim().length === 0) {
      throw new TypeError("setRuntimeCache requires a non-empty key string");
    }
    if (ttlMs !== null && ttlMs !== undefined && (typeof ttlMs !== "number" || !Number.isFinite(ttlMs) || ttlMs <= 0)) {
      throw new TypeError("setRuntimeCache ttlMs must be null or a positive finite number");
    }
    const nowMs = Date.now();
    const now = new Date(nowMs).toISOString();
    const expiresAt = ttlMs ? new Date(nowMs + ttlMs).toISOString() : null;
    this.db
      .prepare(
        `INSERT INTO runtime_cache(key, value_json, expires_at, updated_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, expires_at = excluded.expires_at, updated_at = excluded.updated_at`
      )
      .run(key.trim(), JSON.stringify(value), expiresAt, now);
  }

  getRuntimeCache(key) {
    if (typeof key !== "string" || key.trim().length === 0) {
      throw new TypeError("getRuntimeCache requires a non-empty key string");
    }
    const trimmedKey = key.trim();
    const row = this.db.prepare("SELECT value_json, expires_at FROM runtime_cache WHERE key = ?").get(trimmedKey);
    if (!row) return null;
    if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
      this.db.prepare("DELETE FROM runtime_cache WHERE key = ?").run(trimmedKey);
      return null;
    }
    try {
      return JSON.parse(row.value_json);
    } catch (err) {
      throw new Error(`Corrupt runtime_cache JSON for key "${trimmedKey}": ${err.message}`);
    }
  }

  invalidateRuntimeCache(key = null) {
    if (key === null || key === undefined) {
      return this.db.prepare("DELETE FROM runtime_cache").run().changes || 0;
    }
    if (typeof key !== "string" || key.trim().length === 0) {
      throw new TypeError("invalidateRuntimeCache requires null or a non-empty key string");
    }
    return this.db.prepare("DELETE FROM runtime_cache WHERE key = ?").run(key.trim()).changes || 0;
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
    if (this._closed || !this.db) return;
    this._closed = true;
    this.db.close();
  }
}
