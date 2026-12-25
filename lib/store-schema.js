import os from "node:os";
import path from "node:path";
import { migrateV1ToV2 } from "./profile-migration.js";
import {
  LEGACY_BRAND_FILENAME,
  PROFILE_FILENAME,
  PROFILE_SCHEMA_VERSION,
  isPlainObject,
  validateProfile
} from "./profile-schema.js";

export const PLUGIN_ROOT = path.resolve(import.meta.dirname, "..");

const PROFILE_MIGRATION_META_KEY = "schema_v2_profile_migrated";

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
      series_id TEXT,
      category TEXT NOT NULL,
      timestamp_ref TEXT,
      rule_text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT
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

  const globalRuleCols = new Set(db.prepare("PRAGMA table_info(learned_rules)").all().map((col) => col.name));
  if (!globalRuleCols.has("series_id") || !globalRuleCols.has("updated_at")) {
    db.exec("BEGIN IMMEDIATE;");
    try {
      const innerCols = new Set(db.prepare("PRAGMA table_info(learned_rules)").all().map((col) => col.name));
      if (!innerCols.has("series_id")) db.exec("ALTER TABLE learned_rules ADD COLUMN series_id TEXT;");
      if (!innerCols.has("updated_at")) db.exec("ALTER TABLE learned_rules ADD COLUMN updated_at TEXT;");
      db.exec("COMMIT;");
    } catch (err) {
      try { db.exec("ROLLBACK;"); } catch { /* transaction already closed */ }
      throw err;
    }
  }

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
      profile_path TEXT,
      last_storyboard_at TEXT,
      active_series_id TEXT NOT NULL DEFAULT 'default',
      active_video_id TEXT NOT NULL DEFAULT 'default',
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profiles (
      worktree TEXT PRIMARY KEY,
      schema_version INTEGER NOT NULL DEFAULT 2,
      active_bundle TEXT,
      profile_json TEXT NOT NULL,
      source_videos_json TEXT,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS series (
      worktree TEXT NOT NULL,
      series_id TEXT NOT NULL,
      parent_series_id TEXT,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      overrides_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (worktree, series_id)
    );

    CREATE TABLE IF NOT EXISTS videos (
      worktree TEXT NOT NULL,
      video_id TEXT NOT NULL,
      series_id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft',
      source_video_id TEXT,
      source_media_refs_json TEXT NOT NULL DEFAULT '[]',
      overrides_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (worktree, video_id),
      FOREIGN KEY (worktree, series_id) REFERENCES series(worktree, series_id)
    );

    CREATE INDEX IF NOT EXISTS idx_videos_worktree_series
      ON videos(worktree, series_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS video_scripts (
      worktree TEXT NOT NULL,
      video_id TEXT NOT NULL,
      script_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (worktree, video_id)
    );

    CREATE TABLE IF NOT EXISTS learned_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      scope TEXT NOT NULL,
      worktree TEXT NOT NULL,
      series_id TEXT,
      category TEXT NOT NULL,
      timestamp_ref TEXT,
      rule_text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_learned_rules_scope_worktree
      ON learned_rules(scope, worktree, id DESC);

    CREATE TABLE IF NOT EXISTS jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      worktree TEXT NOT NULL,
      series_id TEXT NOT NULL DEFAULT 'default',
      video_id TEXT NOT NULL DEFAULT 'default',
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

  // Idempotent transactional migration for async job tracking, library scoping, and active pointer columns.
  db.exec("BEGIN IMMEDIATE;");
  try {
    const existingJobCols = new Set(db.prepare("PRAGMA table_info(jobs)").all().map((col) => col.name));
    const jobColumnMigrations = [
      ["updated_at", "TEXT"],
      ["pid", "INTEGER"],
      ["stage", "TEXT"],
      ["progress_pct", "INTEGER"],
      ["log_path", "TEXT"],
      ["heartbeat_at", "TEXT"],
      ["series_id", "TEXT NOT NULL DEFAULT 'default'"],
      ["video_id", "TEXT NOT NULL DEFAULT 'default'"]
    ];
    for (const [colName, colType] of jobColumnMigrations) {
      if (!existingJobCols.has(colName)) {
        db.exec(`ALTER TABLE jobs ADD COLUMN ${colName} ${colType};`);
      }
    }
    const existingRuleCols = new Set(db.prepare("PRAGMA table_info(learned_rules)").all().map((col) => col.name));
    if (!existingRuleCols.has("series_id")) {
      db.exec("ALTER TABLE learned_rules ADD COLUMN series_id TEXT;");
    }
    if (!existingRuleCols.has("updated_at")) {
      db.exec("ALTER TABLE learned_rules ADD COLUMN updated_at TEXT;");
    }
    const existingProjCols = new Set(db.prepare("PRAGMA table_info(projects)").all().map((col) => col.name));
    if (!existingProjCols.has("active_series_id")) {
      db.exec("ALTER TABLE projects ADD COLUMN active_series_id TEXT NOT NULL DEFAULT 'default';");
    }
    if (!existingProjCols.has("active_video_id")) {
      db.exec("ALTER TABLE projects ADD COLUMN active_video_id TEXT NOT NULL DEFAULT 'default';");
    }
    db.exec(`
      CREATE INDEX IF NOT EXISTS idx_jobs_worktree_status
        ON jobs(worktree, status, id DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_worktree_video
        ON jobs(worktree, video_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_jobs_worktree_series
        ON jobs(worktree, series_id, id DESC);
      CREATE INDEX IF NOT EXISTS idx_learned_rules_series
        ON learned_rules(scope, worktree, series_id, id DESC);
    `);
    db.exec("COMMIT;");
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // Ignore rollback failure when transaction is already closed
    }
    throw err;
  }

  migrateLegacyProfileSchema(db);
}

function rewriteLegacyBrandPath(rawBrandPath) {
  if (typeof rawBrandPath !== "string" || !rawBrandPath.trim()) {
    return null;
  }
  const trimmed = rawBrandPath.trim();
  if (path.basename(trimmed).toLowerCase() === LEGACY_BRAND_FILENAME.toLowerCase()) {
    return path.join(path.dirname(trimmed), PROFILE_FILENAME);
  }
  return trimmed;
}

function validateMigratedProfile(profile, worktree) {
  return validateProfile(profile, `migratedProfile(${worktree})`);
}

function migrateLegacyProfileSchema(db) {
  const alreadyMigrated = db
    .prepare("SELECT value FROM meta WHERE key = ?")
    .get(PROFILE_MIGRATION_META_KEY);
  const projectCols = new Set(
    db.prepare("PRAGMA table_info(projects)").all().map((col) => col.name)
  );
  if (alreadyMigrated && projectCols.has("profile_path")) {
    return;
  }

  db.exec("BEGIN IMMEDIATE;");
  try {
    const innerProjectCols = new Set(
      db.prepare("PRAGMA table_info(projects)").all().map((col) => col.name)
    );
    const hasLegacyBrandTable = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'brand_systems'").get()
    );
    if (!innerProjectCols.has("profile_path")) {
      db.exec("ALTER TABLE projects ADD COLUMN profile_path TEXT;");
    }

    if (innerProjectCols.has("brand_path")) {
      const legacyProjects = db
        .prepare("SELECT worktree, brand_path FROM projects WHERE brand_path IS NOT NULL AND (profile_path IS NULL OR profile_path = '')")
        .all();
      const updateProjectStmt = db.prepare("UPDATE projects SET profile_path = ? WHERE worktree = ?");
      for (const proj of legacyProjects) {
        const nextProfilePath = rewriteLegacyBrandPath(proj.brand_path);
        if (nextProfilePath) {
          updateProjectStmt.run(nextProfilePath, proj.worktree);
        }
      }
    }

    if (hasLegacyBrandTable) {
      const legacyRows = db.prepare("SELECT worktree, config_json, source_videos_json, updated_at FROM brand_systems").all();
      const existsStmt = db.prepare("SELECT 1 FROM profiles WHERE worktree = ?");
      const insertProfileStmt = db.prepare(
        `INSERT OR IGNORE INTO profiles(worktree, schema_version, active_bundle, profile_json, source_videos_json, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`
      );

      for (const row of legacyRows) {
        if (existsStmt.get(row.worktree)) {
          continue;
        }
        let parsed;
        try {
          parsed = JSON.parse(row.config_json);
        } catch (err) {
          throw new Error(`Failed to parse legacy brand_systems.config_json for "${row.worktree}": ${err.message}`);
        }
        if (!isPlainObject(parsed)) {
          throw new Error(`Legacy brand_systems.config_json for "${row.worktree}" must be a JSON object`);
        }

        const sourceVideosJson =
          row.source_videos_json === null || row.source_videos_json === undefined || row.source_videos_json === ""
            ? null
            : (() => {
                let videos;
                try {
                  videos = JSON.parse(row.source_videos_json);
                } catch (err) {
                  throw new Error(`Failed to parse legacy brand_systems.source_videos_json for "${row.worktree}": ${err.message}`);
                }
                if (!Array.isArray(videos) || videos.some((item) => typeof item !== "string")) {
                  throw new Error(`Legacy brand_systems.source_videos_json for "${row.worktree}" must be an array of strings`);
                }
                return JSON.stringify(videos);
              })();

        const migrated =
          parsed.schemaVersion === PROFILE_SCHEMA_VERSION
            ? parsed
            : migrateV1ToV2(parsed, { context: `migratedProfile(${row.worktree})` });
        const validated = validateMigratedProfile(migrated, row.worktree);
        const activeBundle = validated.activeBundle ?? null;
        const updatedAt = typeof row.updated_at === "string" && row.updated_at.trim() ? row.updated_at : new Date().toISOString();

        insertProfileStmt.run(
          row.worktree,
          PROFILE_SCHEMA_VERSION,
          activeBundle,
          JSON.stringify(validated, null, 2),
          sourceVideosJson,
          updatedAt
        );
      }
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO meta(key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(PROFILE_MIGRATION_META_KEY, nowIso, nowIso);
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
