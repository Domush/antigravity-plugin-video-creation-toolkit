import os from "node:os";
import path from "node:path";

/**
 * Normalize a worktree path consistently for SQLite keys.
 */
export function normalizeWorktree(worktree = process.cwd()) {
  const resolved = path.resolve(String(worktree || process.cwd()));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * Resolve default SQLite database path (~/.vct/vct.db or VCT_DB_PATH).
 */
export function getDefaultDbPath(env = process.env) {
  if (env.VCT_DB_PATH && env.VCT_DB_PATH.trim()) {
    return path.resolve(env.VCT_DB_PATH.trim());
  }
  return path.join(os.homedir(), ".vct", "vct.db");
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
      created_at TEXT NOT NULL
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
}
