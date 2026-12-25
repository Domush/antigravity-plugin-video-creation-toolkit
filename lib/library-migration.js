import fs from "node:fs";
import path from "node:path";
import {
  DEFAULT_SERIES_ID,
  DEFAULT_VIDEO_ID,
  LibraryConflictError,
  WORKSPACE_SCHEMA_VERSION,
  captureFileSnapshot,
  ensureDirTracked,
  readWorkspacePointerReadOnly,
  removeEmptyTrackedDirs,
  resolveSeriesPaths,
  resolveVideoPaths,
  resolveWorkspaceLibraryPaths,
  restoreFileSnapshot,
  writeFileAtomic
} from "./library-paths.js";
import { validateSeriesRecord, validateVideoRecord, validateWorkspacePointer } from "./library-schema.js";
import { normalizeWorktree } from "./store-schema.js";
import { resolveRealContainedPath } from "./theme-css-guard.js";

export const LIBRARY_MIGRATION_META_KEY = "schema_v3_library_migrated";

/**
 * Compute the worktree-scoped migration marker key in SQLite `meta`.
 */
export function getLibraryMigrationMetaKey(worktree) {
  return `${LIBRARY_MIGRATION_META_KEY}:${normalizeWorktree(worktree)}`;
}

export const LEGACY_VIDEO_DIRS = Object.freeze([
  "renders",
  "voiceover",
  "logs",
  "shots",
  "qa_frames"
]);

export const LEGACY_VIDEO_ENTRIES = Object.freeze([
  "script.json",
  "SCRIPT.md",
  "storyboard.json",
  "media-review.json",
  "review-notes.json",
  ...LEGACY_VIDEO_DIRS
]);

const REL_LEGACY_DIR_RE = /^\.vct([\\/])(renders|voiceover|logs|shots|qa_frames)([\\/].*)?$/i;

function lstatIfExists(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
}

function rewriteLegacyMediaPath(rawPath, vctDir, defaultVideoPaths) {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    return rawPath;
  }
  const relMatch = REL_LEGACY_DIR_RE.exec(rawPath);
  if (relMatch) {
    const sep = relMatch[1];
    const dirName = relMatch[2];
    const rest = relMatch[3] || "";
    const prefix = [".vct", "series", DEFAULT_SERIES_ID, "videos", DEFAULT_VIDEO_ID, dirName].join(sep);
    return `${prefix}${rest}`;
  }

  if (path.isAbsolute(rawPath)) {
    const norm = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
    const absTarget = path.resolve(rawPath);
    const targetNorm = norm(absTarget);
    for (const dirName of LEGACY_VIDEO_DIRS) {
      const legacyAbs = path.resolve(vctDir, dirName);
      const legacyNorm = norm(legacyAbs);
      if (targetNorm === legacyNorm) {
        return path.join(defaultVideoPaths.videoDir, dirName);
      }
      const sep = path.sep;
      const prefix = legacyNorm.endsWith(sep) ? legacyNorm : legacyNorm + sep;
      if (targetNorm.startsWith(prefix)) {
        const tail = absTarget.slice(legacyAbs.length);
        return path.join(defaultVideoPaths.videoDir, dirName) + tail;
      }
    }
  }
  return rawPath;
}

/**
 * Strictly read-only inspection reporting whether a workspace needs v3 library migration.
 */
export function peekLibraryMigrationNeeded(worktree = process.cwd()) {
  const ws = resolveWorkspaceLibraryPaths(worktree);
  if (!fs.existsSync(ws.vctDir)) {
    return { needed: false, reason: "no-vct-dir", legacyEntries: [], hasWorkspacePointer: false };
  }
  const hasWorkspacePointer = fs.existsSync(ws.workspacePath);
  const legacyEntries = [];
  for (const entry of LEGACY_VIDEO_ENTRIES) {
    if (lstatIfExists(path.join(ws.vctDir, entry))) {
      legacyEntries.push(entry);
    }
  }
  if (!hasWorkspacePointer) {
    return {
      needed: true,
      reason: legacyEntries.length > 0 ? "legacy-entries-and-missing-pointer" : "missing-pointer",
      legacyEntries,
      hasWorkspacePointer
    };
  }
  if (legacyEntries.length > 0) {
    return { needed: true, reason: "legacy-entries-present", legacyEntries, hasWorkspacePointer };
  }
  return { needed: false, reason: "already-migrated", legacyEntries: [], hasWorkspacePointer };
}

function rollbackMigration({ db, inTx, writtenSnapshots, moveJournal, createdDirs }) {
  const rollbackErrors = [];
  if (inTx) {
    try {
      db.exec("ROLLBACK;");
    } catch (err) {
      rollbackErrors.push(`SQLite rollback: ${err.message}`);
    }
  }
  for (let i = writtenSnapshots.length - 1; i >= 0; i -= 1) {
    const { filePath, snapshot } = writtenSnapshots[i];
    restoreFileSnapshot(filePath, snapshot, rollbackErrors);
  }
  for (let i = moveJournal.length - 1; i >= 0; i -= 1) {
    const { from, to } = moveJournal[i];
    try {
      if (lstatIfExists(to)) {
        fs.renameSync(to, from);
      }
    } catch (err) {
      rollbackErrors.push(`rename rollback ${to} -> ${from}: ${err.message}`);
    }
  }
  removeEmptyTrackedDirs(createdDirs, rollbackErrors);
  return rollbackErrors;
}

/**
 * Atomically migrate a single-video `.vct/` workspace into `.vct/series/default/videos/default/`
 * (or initialize a brand-new workspace) with full filesystem + SQLite rollback on any error.
 */
export function migrateLegacyWorkspaceToLibrary(
  db,
  worktree = process.cwd(),
  { ensureProject = null, prepareProject = null } = {}
) {
  const key = normalizeWorktree(worktree);
  const ws = resolveWorkspaceLibraryPaths(worktree);
  const metaKey = getLibraryMigrationMetaKey(key);
  const alreadyRow = db.prepare("SELECT value FROM meta WHERE key = ?").get(metaKey);
  const peek = peekLibraryMigrationNeeded(worktree);
  if (alreadyRow && fs.existsSync(ws.workspacePath) && !peek.needed) {
    return {
      migrated: false,
      alreadyMigrated: true,
      initializedFresh: false,
      movedEntries: [],
      workspacePath: ws.workspacePath,
      seriesId: DEFAULT_SERIES_ID,
      videoId: DEFAULT_VIDEO_ID
    };
  }

  if (lstatIfExists(ws.vctDir)) {
    resolveRealContainedPath(ws.rootDir, ws.vctDir, { rejectSymlinkTarget: true, label: ".vct directory" });
  }
  const safeWorkspacePath = resolveRealContainedPath(ws.vctDir, ws.workspacePath, {
    rejectSymlinkTarget: true,
    label: "workspace pointer"
  });
  if (fs.existsSync(safeWorkspacePath)) {
    readWorkspacePointerReadOnly(worktree);
  }
  if (typeof prepareProject === "function") {
    prepareProject(worktree);
  }

  const defaultSeriesPaths = resolveSeriesPaths(worktree, DEFAULT_SERIES_ID);
  const defaultVideoPaths = resolveVideoPaths(worktree, DEFAULT_SERIES_ID, DEFAULT_VIDEO_ID);
  const createdDirs = [];
  const moveJournal = [];
  const writtenSnapshots = [];
  let inTx = false;

  try {
    ensureDirTracked(defaultVideoPaths.videoDir, createdDirs);

    const movedEntries = [];
    for (const entry of LEGACY_VIDEO_ENTRIES) {
      const src = path.join(ws.vctDir, entry);
      if (!lstatIfExists(src)) continue;
      const dest = path.join(defaultVideoPaths.videoDir, entry);
      if (lstatIfExists(dest)) {
        throw new LibraryConflictError(
          `Cannot migrate legacy entry "${entry}": destination "${dest}" already exists`,
          { code: "MIGRATION_DEST_EXISTS" }
        );
      }
      try {
        fs.renameSync(src, dest);
      } catch (err) {
        if (err?.code === "EXDEV") {
          throw new Error(
            `Cross-device move (EXDEV) failed migrating "${src}" to "${dest}". Ensure .vct/ resides on a single volume before migrating.`
          );
        }
        throw err;
      }
      moveJournal.push({ from: src, to: dest });
      movedEntries.push(entry);
    }

    const now = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE;");
    inTx = true;

    if (typeof ensureProject === "function") {
      ensureProject(worktree);
    }

    const projectRow = db.prepare("SELECT name FROM projects WHERE worktree = ?").get(key);
    const defaultTitle = projectRow?.name || path.basename(ws.rootDir) || DEFAULT_VIDEO_ID;

    db.prepare(
      `INSERT OR IGNORE INTO series(worktree, series_id, parent_series_id, name, description, status, overrides_json, created_at, updated_at)
       VALUES (?, ?, NULL, ?, '', 'active', '{}', ?, ?)`
    ).run(key, DEFAULT_SERIES_ID, "Default", now, now);

    db.prepare(
      `INSERT OR IGNORE INTO videos(worktree, video_id, series_id, title, status, source_video_id, source_media_refs_json, overrides_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, 'draft', NULL, '[]', '{}', ?, ?)`
    ).run(key, DEFAULT_VIDEO_ID, DEFAULT_SERIES_ID, defaultTitle, now, now);

    const hasLegacyScripts = Boolean(
      db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'project_scripts'").get()
    );
    if (hasLegacyScripts) {
      const legacyScripts = db
        .prepare("SELECT project_id, script_json, updated_at FROM project_scripts WHERE project_id = ?")
        .all(key);
      const insertScript = db.prepare(
        `INSERT OR IGNORE INTO video_scripts(worktree, video_id, script_json, updated_at)
         VALUES (?, ?, ?, ?)`
      );
      for (const row of legacyScripts) {
        insertScript.run(row.project_id, DEFAULT_VIDEO_ID, row.script_json, row.updated_at);
      }
    }

    db.prepare("UPDATE jobs SET series_id = ? WHERE worktree = ? AND (series_id IS NULL OR series_id = '')")
      .run(DEFAULT_SERIES_ID, key);
    db.prepare("UPDATE jobs SET video_id = ? WHERE worktree = ? AND (video_id IS NULL OR video_id = '')")
      .run(DEFAULT_VIDEO_ID, key);

    const jobRows = db
      .prepare("SELECT id, input_path, output_path, log_path FROM jobs WHERE worktree = ? AND (input_path IS NOT NULL OR output_path IS NOT NULL OR log_path IS NOT NULL)")
      .all(key);
    const updateJobPaths = db.prepare("UPDATE jobs SET input_path = ?, output_path = ?, log_path = ? WHERE id = ?");
    for (const row of jobRows) {
      const nextInput = rewriteLegacyMediaPath(row.input_path, ws.vctDir, defaultVideoPaths);
      const nextOutput = rewriteLegacyMediaPath(row.output_path, ws.vctDir, defaultVideoPaths);
      const nextLog = rewriteLegacyMediaPath(row.log_path, ws.vctDir, defaultVideoPaths);
      if (nextInput !== row.input_path || nextOutput !== row.output_path || nextLog !== row.log_path) {
        updateJobPaths.run(nextInput, nextOutput, nextLog, row.id);
      }
    }

    db.prepare(
      "UPDATE learned_rules SET series_id = NULL WHERE worktree = ? AND scope IN ('project', 'global') AND series_id IS NOT NULL"
    ).run(key);

    if (projectRow) {
      db.prepare(
        `UPDATE projects
         SET active_series_id = COALESCE(NULLIF(active_series_id, ''), ?),
             active_video_id = COALESCE(NULLIF(active_video_id, ''), ?)
         WHERE worktree = ?`
      ).run(DEFAULT_SERIES_ID, DEFAULT_VIDEO_ID, key);
    }

    const writeTrackedJson = (filePath, data) => {
      writtenSnapshots.push({ filePath, snapshot: captureFileSnapshot(filePath) });
      writeFileAtomic(filePath, JSON.stringify(data, null, 2) + "\n");
    };

    if (!fs.existsSync(defaultSeriesPaths.seriesJsonPath)) {
      const seriesDoc = validateSeriesRecord({
        schemaVersion: WORKSPACE_SCHEMA_VERSION,
        id: DEFAULT_SERIES_ID,
        name: "Default",
        description: "",
        extends: null,
        status: "active",
        profileOverrides: {},
        createdAt: now,
        updatedAt: now
      });
      writeTrackedJson(defaultSeriesPaths.seriesJsonPath, seriesDoc);
    }

    if (!fs.existsSync(defaultVideoPaths.videoJsonPath)) {
      const videoDoc = validateVideoRecord({
        schemaVersion: WORKSPACE_SCHEMA_VERSION,
        id: DEFAULT_VIDEO_ID,
        seriesId: DEFAULT_SERIES_ID,
        title: defaultTitle,
        status: "draft",
        sourceVideoId: null,
        sourceMediaRefs: [],
        profileOverrides: {},
        createdAt: now,
        updatedAt: now
      });
      writeTrackedJson(defaultVideoPaths.videoJsonPath, videoDoc);
    }

    if (!fs.existsSync(safeWorkspacePath)) {
      const pointerDoc = validateWorkspacePointer({
        schemaVersion: WORKSPACE_SCHEMA_VERSION,
        activeSeriesId: DEFAULT_SERIES_ID,
        activeVideoId: DEFAULT_VIDEO_ID,
        updatedAt: now
      });
      writeTrackedJson(safeWorkspacePath, pointerDoc);
    }

    db.prepare(
      `INSERT INTO meta(key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
    ).run(metaKey, now, now);

    db.exec("COMMIT;");
    inTx = false;

    return {
      migrated: true,
      alreadyMigrated: false,
      initializedFresh: movedEntries.length === 0,
      movedEntries,
      workspacePath: safeWorkspacePath,
      seriesId: DEFAULT_SERIES_ID,
      videoId: DEFAULT_VIDEO_ID
    };
  } catch (err) {
    const rollbackErrors = rollbackMigration({ db, inTx, writtenSnapshots, moveJournal, createdDirs });
    if (rollbackErrors.length > 0) {
      throw new Error(`${err.message} (rollback warnings: ${rollbackErrors.join("; ")})`, { cause: err });
    }
    throw err;
  }
}
