// Architectural justification (AGENTS.md rule 5): Node 22 ships built-in node:sqlite
// marked experimental; importing DatabaseSync through sqlite-runtime.js filters ONLY
// that specific SQLite ExperimentalWarning while preserving zero-dependency persistence
// and keeping CLI/MCP stderr clean.
import { DatabaseSync } from "./sqlite-runtime.js";
import fs from "node:fs";
import path from "node:path";
import {
  deleteRuntimeCacheEntry,
  getRuntimeCacheEntry,
  pruneExpiredRuntimeCache,
  setRuntimeCacheEntry
} from "./store-cache.js";
import { GLOBAL_RULE_ID_OFFSET, initGlobalSchema, resolveGlobalDbPath } from "./store-schema.js";
import { parseStrictPositiveRuleId } from "./store-rules.js";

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
    if (category !== undefined && category !== null && (typeof category !== "string" || !category.trim())) {
      throw new TypeError("addGlobalRule category must be a non-empty string when provided");
    }
    if (timestampRef !== undefined && timestampRef !== null && typeof timestampRef !== "string") {
      throw new TypeError("addGlobalRule timestampRef must be a string or null");
    }
    const cleanCat = typeof category === "string" ? category.trim().toLowerCase() : "general";
    const cleanTs = typeof timestampRef === "string" && timestampRef.trim() ? timestampRef.trim() : null;
    const now = new Date().toISOString();

    const info = this.db
      .prepare(
        `INSERT INTO learned_rules(scope, worktree, series_id, category, timestamp_ref, rule_text, created_at)
         VALUES ('global', '*', NULL, ?, ?, ?, ?)`
      )
      .run(cleanCat, cleanTs, ruleText.trim(), now);

    return this.db.prepare("SELECT * FROM learned_rules WHERE id = ?").get(Number(info.lastInsertRowid));
  }

  listGlobalRules({ category = null, limit = 50 } = {}) {
    if (limit !== undefined && limit !== null && (!Number.isSafeInteger(limit) || limit < 1 || limit > 500)) {
      throw new TypeError("listGlobalRules limit must be an integer between 1 and 500");
    }
    if (category !== undefined && category !== null && typeof category !== "string") {
      throw new TypeError("listGlobalRules category must be a string or null");
    }
    const maxRows = limit ?? 50;
    const clauses = ["scope = 'global'"];
    const params = [];
    if (typeof category === "string" && category.trim()) {
      clauses.push("category = ?");
      params.push(category.trim().toLowerCase());
    }
    params.push(maxRows);
    const sql = `SELECT * FROM learned_rules WHERE ${clauses.join(" AND ")} ORDER BY id DESC LIMIT ?`;
    return this.db.prepare(sql).all(...params);
  }

  updateGlobalRule(id, { category = undefined, timestampRef = undefined, ruleText = undefined } = {}) {
    const numId = parseStrictPositiveRuleId(id);
    if (numId === null) {
      throw new TypeError("updateGlobalRule requires a positive integer id");
    }
    const sets = [];
    const params = [];
    if (ruleText !== undefined) {
      if (typeof ruleText !== "string" || ruleText.trim().length === 0) {
        throw new TypeError("updateGlobalRule ruleText must be a non-empty string when provided");
      }
      sets.push("rule_text = ?");
      params.push(ruleText.trim());
    }
    if (category !== undefined) {
      if (typeof category !== "string" || !category.trim()) {
        throw new TypeError("updateGlobalRule category must be a non-empty string when provided");
      }
      sets.push("category = ?");
      params.push(category.trim().toLowerCase());
    }
    if (timestampRef !== undefined) {
      if (timestampRef !== null && typeof timestampRef !== "string") {
        throw new TypeError("updateGlobalRule timestampRef must be a string or null");
      }
      sets.push("timestamp_ref = ?");
      params.push(typeof timestampRef === "string" && timestampRef.trim() ? timestampRef.trim() : null);
    }
    if (sets.length === 0) {
      throw new TypeError("updateGlobalRule requires at least one field to update (ruleText, category, or timestampRef)");
    }
    if (numId <= GLOBAL_RULE_ID_OFFSET) {
      return null;
    }
    sets.push("updated_at = ?");
    params.push(new Date().toISOString(), numId);
    const info = this.db
      .prepare(`UPDATE learned_rules SET ${sets.join(", ")} WHERE id = ? AND scope = 'global'`)
      .run(...params);
    if ((info.changes || 0) === 0) {
      return null;
    }
    return this.db.prepare("SELECT * FROM learned_rules WHERE id = ?").get(numId);
  }

  removeGlobalRule(id) {
    const numId = parseStrictPositiveRuleId(id);
    if (numId === null) {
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

  setRuntimeCache(key, value, { ttlMs = null, nowMs = undefined } = {}) {
    setRuntimeCacheEntry(key, value, ttlMs, { db: this.db, nowMs });
  }

  getRuntimeCache(key, { nowMs = undefined } = {}) {
    return getRuntimeCacheEntry(key, { db: this.db, nowMs });
  }

  invalidateRuntimeCache(key = null) {
    return deleteRuntimeCacheEntry(key, { db: this.db });
  }

  pruneRuntimeCache({ nowMs = undefined } = {}) {
    return pruneExpiredRuntimeCache({ db: this.db, nowMs });
  }

  close() {
    if (this._closed || !this.db) return;
    this._closed = true;
    this.db.close();
  }
}
