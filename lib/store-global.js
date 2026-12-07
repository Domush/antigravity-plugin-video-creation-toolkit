// Architectural justification (AGENTS.md rule 5): Node 22 ships built-in node:sqlite
// marked experimental; importing DatabaseSync through sqlite-runtime.js filters ONLY
// that specific SQLite ExperimentalWarning while preserving zero-dependency persistence
// and keeping CLI/MCP stderr clean.
import { DatabaseSync } from "./sqlite-runtime.js";
import fs from "node:fs";
import path from "node:path";
import { GLOBAL_RULE_ID_OFFSET, initGlobalSchema, resolveGlobalDbPath } from "./store-schema.js";

/**
 * Shared SQLite runtime_cache read/write/invalidate helpers usable on any compatible DB handle.
 */
export function setRuntimeCacheEntry(db, key, value, { ttlMs = null } = {}) {
  if (typeof key !== "string" || key.trim().length === 0) {
    throw new TypeError("setRuntimeCache requires a non-empty key string");
  }
  if (ttlMs !== null && ttlMs !== undefined && (typeof ttlMs !== "number" || !Number.isFinite(ttlMs) || ttlMs <= 0)) {
    throw new TypeError("setRuntimeCache ttlMs must be null or a positive finite number");
  }
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const expiresAt = ttlMs ? new Date(nowMs + ttlMs).toISOString() : null;
  db.prepare(
    `INSERT INTO runtime_cache(key, value_json, expires_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, expires_at = excluded.expires_at, updated_at = excluded.updated_at`
  ).run(key.trim(), JSON.stringify(value), expiresAt, now);
}

export function getRuntimeCacheEntry(db, key) {
  if (typeof key !== "string" || key.trim().length === 0) {
    throw new TypeError("getRuntimeCache requires a non-empty key string");
  }
  const trimmedKey = key.trim();
  const row = db.prepare("SELECT value_json, expires_at FROM runtime_cache WHERE key = ?").get(trimmedKey);
  if (!row) return null;
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) {
    db.prepare("DELETE FROM runtime_cache WHERE key = ?").run(trimmedKey);
    return null;
  }
  try {
    return JSON.parse(row.value_json);
  } catch (err) {
    throw new Error(`Corrupt runtime_cache JSON for key "${trimmedKey}": ${err.message}`);
  }
}

export function invalidateRuntimeCacheEntry(db, key = null) {
  if (key === null || key === undefined) {
    return db.prepare("DELETE FROM runtime_cache").run().changes || 0;
  }
  if (typeof key !== "string" || key.trim().length === 0) {
    throw new TypeError("invalidateRuntimeCache requires null or a non-empty key string");
  }
  return db.prepare("DELETE FROM runtime_cache WHERE key = ?").run(key.trim()).changes || 0;
}

/**
 * Dedicated user-level SQLite store (~/.vct/global.db) for global learned rules and machine runtime cache.
 */
export class VctGlobalStore {
  constructor(optionsOrDbPath = {}) {
    if (typeof optionsOrDbPath === "string" && optionsOrDbPath.trim()) {
      this.dbPath = path.resolve(optionsOrDbPath.trim());
    } else {
      const opts = optionsOrDbPath && typeof optionsOrDbPath === "object" ? optionsOrDbPath : {};
      const env = opts.env || process.env;
      this.dbPath = opts.dbPath ? path.resolve(opts.dbPath) : resolveGlobalDbPath(env);
    }

    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    this.db = new DatabaseSync(this.dbPath);
    try {
      this.db.exec("PRAGMA busy_timeout = 5000;");
      this.db.exec("PRAGMA journal_mode = WAL;");
      this.db.exec("PRAGMA synchronous = NORMAL;");
      initGlobalSchema(this.db);
    } catch (err) {
      try {
        this.db.close();
      } catch {
        // Ignore close failure during failed initialization
      }
      throw err;
    }
    this._closed = false;
  }

  addGlobalRule({ category = "general", timestampRef = null, ruleText } = {}) {
    if (typeof ruleText !== "string" || ruleText.trim().length === 0) {
      throw new TypeError("addGlobalRule requires a non-empty ruleText string");
    }
    const cleanCat = typeof category === "string" && category.trim() ? category.trim().toLowerCase() : "general";
    const cleanTs = typeof timestampRef === "string" && timestampRef.trim() ? timestampRef.trim() : null;
    const now = new Date().toISOString();

    const info = this.db
      .prepare(
        `INSERT INTO learned_rules(scope, worktree, category, timestamp_ref, rule_text, created_at)
         VALUES ('global', '*', ?, ?, ?, ?)`
      )
      .run(cleanCat, cleanTs, ruleText.trim(), now);

    return this.db.prepare("SELECT * FROM learned_rules WHERE id = ?").get(Number(info.lastInsertRowid));
  }

  listGlobalRules({ category = null, limit = 50 } = {}) {
    const maxRows = Math.max(1, Math.min(500, Number.isFinite(limit) ? limit : 50));
    const clauses = ["scope = 'global'"];
    const params = [];
    if (category && typeof category === "string" && category.trim()) {
      clauses.push("category = ?");
      params.push(category.trim().toLowerCase());
    }
    params.push(maxRows);
    const sql = `SELECT * FROM learned_rules WHERE ${clauses.join(" AND ")} ORDER BY id DESC LIMIT ?`;
    return this.db.prepare(sql).all(...params);
  }

  removeGlobalRule(id) {
    const numId = Number(id);
    if (!Number.isSafeInteger(numId) || numId <= 0) {
      throw new TypeError("removeGlobalRule requires a positive integer id");
    }
    if (numId <= GLOBAL_RULE_ID_OFFSET) {
      return false;
    }
    const info = this.db.prepare("DELETE FROM learned_rules WHERE id = ? AND scope = 'global'").run(numId);
    return (info.changes || 0) > 0;
  }

  countGlobalRules() {
    return this.db.prepare("SELECT COUNT(*) AS c FROM learned_rules WHERE scope = 'global'").get()?.c || 0;
  }

  setRuntimeCache(key, value, opts = {}) {
    setRuntimeCacheEntry(this.db, key, value, opts);
  }

  getRuntimeCache(key) {
    return getRuntimeCacheEntry(this.db, key);
  }

  invalidateRuntimeCache(key = null) {
    return invalidateRuntimeCacheEntry(this.db, key);
  }

  close() {
    if (this._closed || !this.db) return;
    this._closed = true;
    this.db.close();
  }
}
