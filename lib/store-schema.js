import os from "node:os";
import path from "node:path";

export const PLUGIN_ROOT = path.resolve(import.meta.dirname, "..");

/**
 * Disjoint AUTOINCREMENT starting offset for global learned rules (~/.vct/global.db)
 * so global rule IDs never collide with project-local learned rule IDs.
 */
export const GLOBAL_RULE_ID_OFFSET = 1_000_000_000;

/**
 * Normalize a worktree path consistently for SQLite keys.
 */
export function normalizeWorktree(worktree = process.cwd()) {
  const resolved = path.resolve(String(worktree || process.cwd()));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * Check whether a path points to or resides inside the VCT plugin installation directory.
 */
export function isPluginRootPath(targetPath) {
  if (typeof targetPath !== "string" || !targetPath.trim()) return false;
  const pluginNorm = normalizeWorktree(PLUGIN_ROOT);
  const targetNorm = normalizeWorktree(targetPath.trim());
  if (targetNorm === pluginNorm) return true;
  const prefix = pluginNorm.endsWith(path.sep) ? pluginNorm : pluginNorm + path.sep;
  return targetNorm.startsWith(prefix);
}

/**
 * Resolve project-local SQLite DB path (<workspaceRoot>/.vct/vct.db) or VCT_DB_PATH override.
 * Returns null when worktree resolves inside PLUGIN_ROOT (unless VCT_DB_PATH is explicitly set).
 */
export function resolveWorkspaceDbPath(worktree = process.cwd(), env = process.env) {
  if (env?.VCT_DB_PATH && env.VCT_DB_PATH.trim()) {
    return path.resolve(env.VCT_DB_PATH.trim());
  }
  const resolved = path.resolve(String(worktree || process.cwd()));
  if (isPluginRootPath(resolved)) {
    return null;
  }
  return path.join(resolved, ".vct", "vct.db");
}

/**
 * Resolve the user-level global SQLite DB path (~/.vct/global.db or VCT_GLOBAL_DB_PATH override).
 */
export function resolveGlobalDbPath(env = process.env) {
  if (env?.VCT_GLOBAL_DB_PATH && env.VCT_GLOBAL_DB_PATH.trim()) {
    return path.resolve(env.VCT_GLOBAL_DB_PATH.trim());
  }
  return path.join(os.homedir(), ".vct", "global.db");
}

/**
 * Initialize global user-level SQLite tables (global learned rules and machine runtime cache).
 */
export function initGlobalSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS learned_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL,
      worktree TEXT NOT NULL,
      category TEXT NOT NULL,
      timestamp_ref TEXT,
      rule_text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_global_learned_rules_scope
      ON learned_rules(scope, id DESC);

    CREATE TABLE IF NOT EXISTS runtime_cache (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      expires_at TEXT,
      updated_at TEXT NOT NULL
    );
  `);

  const legacyCount =
    db.prepare("SELECT COUNT(*) AS c FROM learned_rules WHERE id <= ?").get(GLOBAL_RULE_ID_OFFSET)?.c || 0;
  const seqRow = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'learned_rules'").get();
  if (legacyCount === 0 && seqRow && seqRow.seq >= GLOBAL_RULE_ID_OFFSET) {
    return;
  }

  db.exec("BEGIN IMMEDIATE;");
  try {
    const innerLegacyCount =
      db.prepare("SELECT COUNT(*) AS c FROM learned_rules WHERE id <= ?").get(GLOBAL_RULE_ID_OFFSET)?.c || 0;
    if (innerLegacyCount > 0) {
      const currentMaxId = db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM learned_rules").get()?.m || 0;
      const shift = Math.max(GLOBAL_RULE_ID_OFFSET, currentMaxId);
      db.prepare("UPDATE learned_rules SET id = id + ? WHERE id <= ?").run(shift, GLOBAL_RULE_ID_OFFSET);
    }

    const maxAfter = db.prepare("SELECT COALESCE(MAX(id), 0) AS m FROM learned_rules").get()?.m || 0;
    const targetSeq = Math.max(GLOBAL_RULE_ID_OFFSET, maxAfter);
    const innerSeqRow = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'learned_rules'").get();
    if (!innerSeqRow) {
      db.prepare("INSERT INTO sqlite_sequence(name, seq) VALUES ('learned_rules', ?)").run(targetSeq);
    } else if (innerSeqRow.seq < targetSeq) {
      db.prepare("UPDATE sqlite_sequence SET seq = ? WHERE name = 'learned_rules'").run(targetSeq);
    }
    db.exec("COMMIT;");
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // Ignore rollback failure when transaction is already closed
    }
    throw err;
  }
}

/**
 * Initialize all SQLite tables and indexes for Video Creation Toolkit.
 */
export function initStoreSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      worktree TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      active_engine TEXT NOT NULL,
      brand_path TEXT,
      last_storyboard_at TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS brand_systems (
      worktree TEXT PRIMARY KEY,
      config_json TEXT NOT NULL,
      source_videos_json TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_scripts (
      project_id TEXT PRIMARY KEY REFERENCES projects(worktree) ON DELETE CASCADE,
      script_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS learned_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL,
      worktree TEXT NOT NULL,
      category TEXT NOT NULL,
      timestamp_ref TEXT,
      rule_text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_learned_rules_scope_worktree
      ON learned_rules(scope, worktree, id DESC);

    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      worktree TEXT NOT NULL,
      tool TEXT NOT NULL,
      engine TEXT,
      status TEXT NOT NULL,
      input_path TEXT,
      output_path TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      metadata_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT,
      pid INTEGER,
      stage TEXT,
      progress_pct INTEGER,
      log_path TEXT,
      heartbeat_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_jobs_worktree_id
      ON jobs(worktree, id DESC);

    CREATE TABLE IF NOT EXISTS runtime_cache (
      key TEXT PRIMARY KEY,
      value_json TEXT NOT NULL,
      expires_at TEXT,
      updated_at TEXT NOT NULL
    );
  `);

  // Idempotent migration for existing vct.db files created before async job tracking columns.
  const existingJobCols = new Set(
    db.prepare("PRAGMA table_info(jobs)").all().map((col) => col.name)
  );
  const jobColumnMigrations = [
    ["updated_at", "TEXT"],
    ["pid", "INTEGER"],
    ["stage", "TEXT"],
    ["progress_pct", "INTEGER"],
    ["log_path", "TEXT"],
    ["heartbeat_at", "TEXT"]
  ];
  for (const [colName, colType] of jobColumnMigrations) {
    if (!existingJobCols.has(colName)) {
      db.exec(`ALTER TABLE jobs ADD COLUMN ${colName} ${colType};`);
    }
  }
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_jobs_worktree_status
      ON jobs(worktree, status, id DESC);
  `);
}
