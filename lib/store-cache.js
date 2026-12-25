// Architectural justification (AGENTS.md rule 5): Node 22 ships built-in node:sqlite
// marked experimental; importing DatabaseSync through sqlite-runtime.js filters ONLY
// that specific SQLite ExperimentalWarning while preserving zero-dependency persistence
// and keeping CLI/MCP stderr clean.
import { DatabaseSync } from "./sqlite-runtime.js";
import fs from "node:fs";
import path from "node:path";
import { initGlobalSchema, initStoreSchema, resolveGlobalDbPath, resolveWorkspaceDbPath } from "./store-schema.js";

const ISO_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

const RUNTIME_CACHE_DDL = `
  CREATE TABLE IF NOT EXISTS runtime_cache (
    key TEXT PRIMARY KEY,
    value_json TEXT NOT NULL,
    expires_at TEXT,
    updated_at TEXT NOT NULL
  );
`;

function validateCacheKey(key, fnName) {
  if (typeof key !== "string" || key.trim().length === 0) {
    throw new TypeError(`${fnName} requires a non-empty key string`);
  }
  return key.trim();
}

function validateNowMs(nowMs, fnName) {
  if (nowMs === undefined || nowMs === null) {
    return Date.now();
  }
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) {
    throw new TypeError(`${fnName} nowMs must be a finite number`);
  }
  return nowMs;
}

function parseExpiryMs(expiresAt, key) {
  if (typeof expiresAt !== "string" || !ISO_TIMESTAMP_RE.test(expiresAt)) {
    throw new Error(`Corrupt runtime_cache expires_at timestamp for key "${key}": ${String(expiresAt)}`);
  }
  const expiresMs = Date.parse(expiresAt);
  if (!Number.isFinite(expiresMs)) {
    throw new Error(`Corrupt runtime_cache expires_at timestamp for key "${key}": ${expiresAt}`);
  }
  return expiresMs;
}

function hasRuntimeCacheTable(db) {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'runtime_cache'").get()
  );
}

function withCacheDb(options, fn, { readOnlyIfMissing = false, missingValue = null } = {}) {
  const opts = options && typeof options === "object" ? options : {};
  if (opts.db) {
    return fn(opts.db);
  }

  const env = opts.env || process.env;
  const scope = opts.scope === undefined || opts.scope === null ? "global" : opts.scope;
  if (scope !== "global" && scope !== "workspace") {
    throw new TypeError(`Invalid runtime_cache scope "${String(scope)}"; expected "global" or "workspace"`);
  }

  const hasCustomDbPath = typeof opts.dbPath === "string" && opts.dbPath.trim().length > 0;
  let targetDbPath;
  if (hasCustomDbPath) {
    targetDbPath = path.resolve(opts.dbPath.trim());
  } else if (scope === "workspace") {
    const worktree = opts.worktree || process.cwd();
    targetDbPath = resolveWorkspaceDbPath(worktree, env);
    if (!targetDbPath) {
      throw new Error(`Refusing to open workspace runtime_cache inside VCT plugin directory (${path.resolve(worktree)}).`);
    }
  } else {
    targetDbPath = resolveGlobalDbPath(env);
  }

  if (readOnlyIfMissing && !fs.existsSync(targetDbPath)) {
    return missingValue;
  }

  if (!readOnlyIfMissing) {
    fs.mkdirSync(path.dirname(targetDbPath), { recursive: true });
  }
  const db = new DatabaseSync(targetDbPath);
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    if (readOnlyIfMissing) {
      if (!hasRuntimeCacheTable(db)) {
        return missingValue;
      }
      return fn(db);
    }
    db.exec("PRAGMA journal_mode = WAL;");
    db.exec("PRAGMA synchronous = NORMAL;");
    if (hasCustomDbPath) {
      // Never run global sequence shifts or workspace migrations on an arbitrary caller-supplied dbPath.
      db.exec(RUNTIME_CACHE_DDL);
    } else if (scope === "workspace") {
      initStoreSchema(db);
    } else {
      initGlobalSchema(db);
    }
    return fn(db);
  } finally {
    db.close();
  }
}

/**
 * Persist a JSON-serializable entry in SQLite runtime_cache with optional TTL.
 * Defaults to the global VCT state DB so cross-workspace caches (e.g. design-md catalog) are shared.
 */
export function setRuntimeCacheEntry(key, value, ttlMs = null, options = {}) {
  const trimmedKey = validateCacheKey(key, "setRuntimeCacheEntry");
  if (ttlMs !== null && ttlMs !== undefined && (typeof ttlMs !== "number" || !Number.isFinite(ttlMs) || ttlMs <= 0)) {
    throw new TypeError("setRuntimeCacheEntry ttlMs must be null or a positive finite number");
  }
  if (value === undefined) {
    throw new TypeError(`setRuntimeCacheEntry value for key "${trimmedKey}" must be JSON-serializable and cannot be undefined`);
  }
  const serialized = JSON.stringify(value);
  if (typeof serialized !== "string") {
    throw new TypeError(`setRuntimeCacheEntry failed to serialize value for key "${trimmedKey}" to JSON`);
  }
  const nowMs = validateNowMs(options?.nowMs, "setRuntimeCacheEntry");
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = ttlMs ? new Date(nowMs + ttlMs).toISOString() : null;

  withCacheDb(options, (db) => {
    db.prepare(
      `INSERT INTO runtime_cache(key, value_json, expires_at, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value_json = excluded.value_json,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`
    ).run(trimmedKey, serialized, expiresAt, nowIso);
  });
}

/**
 * Read a JSON value from SQLite runtime_cache, deleting and returning null if expired.
 * Avoids creating DB files or running write migrations on cache misses.
 */
export function getRuntimeCacheEntry(key, options = {}) {
  const trimmedKey = validateCacheKey(key, "getRuntimeCacheEntry");
  const nowMs = validateNowMs(options?.nowMs, "getRuntimeCacheEntry");

  return withCacheDb(
    options,
    (db) => {
      const row = db.prepare("SELECT value_json, expires_at FROM runtime_cache WHERE key = ?").get(trimmedKey);
      if (!row) return null;
      if (row.expires_at !== null && row.expires_at !== undefined) {
        const expiresMs = parseExpiryMs(row.expires_at, trimmedKey);
        if (expiresMs <= nowMs) {
          db.prepare("DELETE FROM runtime_cache WHERE key = ?").run(trimmedKey);
          return null;
        }
      }
      try {
        return JSON.parse(row.value_json);
      } catch (err) {
        throw new Error(`Corrupt runtime_cache JSON for key "${trimmedKey}": ${err.message}`);
      }
    },
    { readOnlyIfMissing: true, missingValue: null }
  );
}

/**
 * Delete a single key (or all entries when key is null/undefined) from SQLite runtime_cache.
 * Returns the number of deleted rows.
 */
export function deleteRuntimeCacheEntry(key = null, options = {}) {
  if (key !== null && key !== undefined) {
    const trimmedKey = validateCacheKey(key, "deleteRuntimeCacheEntry");
    return withCacheDb(
      options,
      (db) => db.prepare("DELETE FROM runtime_cache WHERE key = ?").run(trimmedKey).changes || 0,
      { readOnlyIfMissing: true, missingValue: 0 }
    );
  }
  return withCacheDb(
    options,
    (db) => db.prepare("DELETE FROM runtime_cache").run().changes || 0,
    { readOnlyIfMissing: true, missingValue: 0 }
  );
}

/**
 * Delete all expired entries from SQLite runtime_cache after validating ISO timestamps strictly.
 * Returns the deleted row count.
 */
export function pruneExpiredRuntimeCache(options = {}) {
  const nowMs = validateNowMs(options?.nowMs, "pruneExpiredRuntimeCache");
  return withCacheDb(
    options,
    (db) => {
      const rows = db.prepare("SELECT key, expires_at FROM runtime_cache WHERE expires_at IS NOT NULL").all();
      const expiredKeys = [];
      for (const row of rows) {
        if (parseExpiryMs(row.expires_at, row.key) <= nowMs) {
          expiredKeys.push(row.key);
        }
      }
      if (expiredKeys.length === 0) {
        return 0;
      }
      db.exec("BEGIN IMMEDIATE;");
      try {
        const delStmt = db.prepare("DELETE FROM runtime_cache WHERE key = ?");
        let deleted = 0;
        for (const k of expiredKeys) {
          deleted += delStmt.run(k).changes || 0;
        }
        db.exec("COMMIT;");
        return deleted;
      } catch (err) {
        try {
          db.exec("ROLLBACK;");
        } catch {
          // Preserve original prune error if transaction is already closed
        }
        throw err;
      }
    },
    { readOnlyIfMissing: true, missingValue: 0 }
  );
}
