import fs from "node:fs";
import { readJsonObjectStrict } from "./config.js";
import {
  captureFileSnapshot,
  ensureDirTracked,
  removeEmptyTrackedDirs,
  resolveVideoPaths,
  restoreFileSnapshot,
  writeFileAtomic
} from "./library-paths.js";
import { renderScriptMarkdown } from "./script.js";
import { resolveVideoTargetIds } from "./store-library.js";
import { normalizeWorktree } from "./store-schema.js";

function computeDiskSync(row, diskPath) {
  const stat = fs.statSync(diskPath);
  const parsedDisk = readJsonObjectStrict(diskPath, "script");
  const dbMs = Number.isFinite(Date.parse(row.updated_at)) ? Date.parse(row.updated_at) : 0;
  const jsonUpdatedMs = typeof parsedDisk.updatedAt === "string" ? Date.parse(parsedDisk.updatedAt) : Number.NaN;
  const diskEffectiveMs = Math.max(stat.mtimeMs, Number.isFinite(jsonUpdatedMs) ? jsonUpdatedMs : 0);
  return { parsedDisk, dbMs, diskEffectiveMs };
}

/**
 * Upsert a validated `video_scripts` row for `(worktree, videoId)` inside the caller's transaction.
 */
export function insertVideoScriptRow(db, worktree, videoId, scriptDoc, updatedAt) {
  const key = normalizeWorktree(worktree);
  db.prepare(
    `INSERT INTO video_scripts(worktree, video_id, script_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(worktree, video_id) DO UPDATE SET
       script_json = excluded.script_json,
       updated_at = excluded.updated_at`
  ).run(key, videoId, JSON.stringify(scriptDoc, null, 2), updatedAt);
}

/**
 * Strictly read-only retrieval of a persisted video script from SQLite `video_scripts` or `script.json`.
 * Never mutates SQLite; call `reconcileProjectScriptRecord` to persist newer disk edits into SQLite.
 */
export function getProjectScriptRecord(db, worktree, { seriesId = null, videoId = null } = {}) {
  const key = normalizeWorktree(worktree);
  const target = resolveVideoTargetIds(db, worktree, { seriesId, videoId });
  const videoPaths = resolveVideoPaths(worktree, target.seriesId, target.videoId);
  const row = db
    .prepare("SELECT * FROM video_scripts WHERE worktree = ? AND video_id = ?")
    .get(key, target.videoId);
  const diskPath = videoPaths.scriptPath;
  const diskExists = fs.existsSync(diskPath);

  if (row && diskExists) {
    const { parsedDisk, dbMs, diskEffectiveMs } = computeDiskSync(row, diskPath);
    if (diskEffectiveMs > dbMs) {
      return {
        source: "workspace-file",
        script: parsedDisk,
        updatedAt: new Date(diskEffectiveMs).toISOString(),
        seriesId: target.seriesId,
        videoId: target.videoId,
        scriptPath: diskPath
      };
    }
  }

  if (row) {
    return {
      source: "sqlite",
      script: JSON.parse(row.script_json),
      updatedAt: row.updated_at,
      seriesId: target.seriesId,
      videoId: target.videoId,
      scriptPath: diskPath
    };
  }

  if (diskExists) {
    const parsed = readJsonObjectStrict(diskPath, "script");
    return {
      source: "workspace-file",
      script: parsed,
      updatedAt: fs.statSync(diskPath).mtime.toISOString(),
      seriesId: target.seriesId,
      videoId: target.videoId,
      scriptPath: diskPath
    };
  }

  return null;
}

/**
 * Explicitly reconcile a newer on-disk `script.json` into SQLite `video_scripts`.
 */
export function reconcileProjectScriptRecord(db, worktree, { seriesId = null, videoId = null } = {}) {
  const key = normalizeWorktree(worktree);
  const target = resolveVideoTargetIds(db, worktree, { seriesId, videoId });
  const videoPaths = resolveVideoPaths(worktree, target.seriesId, target.videoId);
  const row = db
    .prepare("SELECT * FROM video_scripts WHERE worktree = ? AND video_id = ?")
    .get(key, target.videoId);
  const diskPath = videoPaths.scriptPath;
  if (row && fs.existsSync(diskPath)) {
    const { parsedDisk, dbMs, diskEffectiveMs } = computeDiskSync(row, diskPath);
    if (diskEffectiveMs > dbMs) {
      const diskUpdatedIso = new Date(diskEffectiveMs).toISOString();
      db.prepare("UPDATE video_scripts SET script_json = ?, updated_at = ? WHERE worktree = ? AND video_id = ?")
        .run(JSON.stringify(parsedDisk, null, 2), diskUpdatedIso, key, target.videoId);
      return {
        source: "workspace-file",
        script: parsedDisk,
        updatedAt: diskUpdatedIso,
        seriesId: target.seriesId,
        videoId: target.videoId,
        scriptPath: diskPath,
        reconciled: true
      };
    }
  }
  const current = getProjectScriptRecord(db, worktree, { seriesId: target.seriesId, videoId: target.videoId });
  return current ? { ...current, reconciled: false } : null;
}

/**
 * Atomically persist a video script to `script.json`, `SCRIPT.md`, and SQLite `video_scripts`,
 * rolling back file writes and newly created directories if persistence fails.
 */
export function setProjectScriptRecord(
  db,
  worktree,
  scriptDoc,
  { writeFiles = true, ensureProject, seriesId = null, videoId = null } = {}
) {
  if (!scriptDoc || typeof scriptDoc !== "object" || Array.isArray(scriptDoc)) {
    throw new TypeError("scriptDoc must be a non-null object");
  }
  if (typeof ensureProject !== "function") {
    throw new TypeError("setProjectScriptRecord requires an ensureProject callback");
  }

  const target = resolveVideoTargetIds(db, worktree, { seriesId, videoId });
  const videoPaths = resolveVideoPaths(worktree, target.seriesId, target.videoId);
  let now = new Date().toISOString();

  ensureProject(worktree);

  const scriptPath = writeFiles ? videoPaths.scriptPath : null;
  const scriptMarkdownPath = writeFiles ? videoPaths.scriptMarkdownPath : null;
  const snapshots = writeFiles
    ? [
        { filePath: scriptPath, snapshot: captureFileSnapshot(scriptPath) },
        { filePath: scriptMarkdownPath, snapshot: captureFileSnapshot(scriptMarkdownPath) }
      ]
    : [];
  const createdDirs = [];

  try {
    if (writeFiles) {
      ensureDirTracked(videoPaths.videoDir, createdDirs);
      writeFileAtomic(scriptPath, JSON.stringify(scriptDoc, null, 2) + "\n");
      writeFileAtomic(scriptMarkdownPath, renderScriptMarkdown(scriptDoc));
      const diskMtimeMs = Math.ceil(fs.statSync(scriptPath).mtimeMs);
      now = new Date(Math.max(Date.now(), diskMtimeMs)).toISOString();
    }
    insertVideoScriptRow(db, worktree, target.videoId, scriptDoc, now);
    return {
      script: scriptDoc,
      scriptPath,
      scriptMarkdownPath,
      updatedAt: now,
      seriesId: target.seriesId,
      videoId: target.videoId
    };
  } catch (err) {
    const rbErrors = [];
    for (let i = snapshots.length - 1; i >= 0; i -= 1) {
      restoreFileSnapshot(snapshots[i].filePath, snapshots[i].snapshot, rbErrors);
    }
    removeEmptyTrackedDirs(createdDirs, rbErrors);
    if (rbErrors.length > 0) {
      throw new Error(`${err.message} (rollback warnings: ${rbErrors.join("; ")})`, { cause: err });
    }
    throw err;
  }
}
