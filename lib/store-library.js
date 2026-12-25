import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import {
  DEFAULT_SERIES_ID,
  DEFAULT_VIDEO_ID,
  LibraryConflictError,
  LibraryNotFoundError,
  WORKSPACE_SCHEMA_VERSION,
  readWorkspacePointerReadOnly,
  resolveSeriesPaths,
  resolveVideoPaths,
  resolveWorkspaceLibraryPaths,
  validateLibrarySlug
} from "./library-paths.js";
import { resolveEffectiveProfile, resolveSeriesChain, validateSeriesRecord, validateVideoRecord } from "./library-schema.js";
import { loadReadOnlyProfile } from "./store-profiles.js";
import { normalizeWorktree } from "./store-schema.js";

function parseJsonStrictField(raw, fallback, label) {
  if (raw === null || raw === undefined || raw === "") {
    return fallback;
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Malformed JSON in ${label}: ${err.message}`, { cause: err });
  }
}

/**
 * Convert a SQLite `series` row into a validated canonical series record.
 */
export function rowToSeriesRecord(row) {
  if (!row) return null;
  const overrides = parseJsonStrictField(row.overrides_json, {}, `series(${row.series_id}).overrides_json`);
  return validateSeriesRecord({
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    id: row.series_id,
    name: row.name,
    description: row.description ?? "",
    extends: row.parent_series_id ?? null,
    status: row.status,
    profileOverrides: overrides,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  });
}

/**
 * Convert a SQLite `videos` row into a validated canonical video record.
 */
export function rowToVideoRecord(row) {
  if (!row) return null;
  const mediaRefs = parseJsonStrictField(row.source_media_refs_json, [], `videos(${row.video_id}).source_media_refs_json`);
  const overrides = parseJsonStrictField(row.overrides_json, {}, `videos(${row.video_id}).overrides_json`);
  return validateVideoRecord({
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    id: row.video_id,
    seriesId: row.series_id,
    title: row.title,
    status: row.status,
    sourceVideoId: row.source_video_id ?? null,
    sourceMediaRefs: mediaRefs,
    profileOverrides: overrides,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  });
}

export function getSeriesRow(db, worktree, seriesId) {
  const key = normalizeWorktree(worktree);
  const validId = validateLibrarySlug(seriesId, "seriesId");
  const row = db.prepare("SELECT * FROM series WHERE worktree = ? AND series_id = ?").get(key, validId);
  return row ? rowToSeriesRecord(row) : null;
}

export function listSeriesRows(db, worktree, { includeArchived = false } = {}) {
  const key = normalizeWorktree(worktree);
  const sql = includeArchived
    ? "SELECT * FROM series WHERE worktree = ? ORDER BY series_id ASC"
    : "SELECT * FROM series WHERE worktree = ? AND status != 'archived' ORDER BY series_id ASC";
  return db.prepare(sql).all(key).map(rowToSeriesRecord);
}

export function getSeriesMap(db, worktree) {
  const map = new Map();
  for (const record of listSeriesRows(db, worktree, { includeArchived: true })) {
    map.set(record.id, record);
  }
  return map;
}

export function upsertSeriesRow(db, worktree, record) {
  const key = normalizeWorktree(worktree);
  const valid = validateSeriesRecord(record);
  db.prepare(
    `INSERT INTO series(
       worktree, series_id, parent_series_id, name, description, status, overrides_json, created_at, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(worktree, series_id) DO UPDATE SET
       parent_series_id = excluded.parent_series_id,
       name = excluded.name,
       description = excluded.description,
       status = excluded.status,
       overrides_json = excluded.overrides_json,
       updated_at = excluded.updated_at`
  ).run(
    key,
    valid.id,
    valid.extends,
    valid.name,
    valid.description,
    valid.status,
    JSON.stringify(valid.profileOverrides),
    valid.createdAt,
    valid.updatedAt
  );
  return valid;
}

export function getVideoRow(db, worktree, videoId) {
  const key = normalizeWorktree(worktree);
  const validId = validateLibrarySlug(videoId, "videoId");
  const row = db.prepare("SELECT * FROM videos WHERE worktree = ? AND video_id = ?").get(key, validId);
  return row ? rowToVideoRecord(row) : null;
}

export function listVideoRows(db, worktree, { seriesId = null, includeArchived = false } = {}) {
  const key = normalizeWorktree(worktree);
  const clauses = ["worktree = ?"];
  const params = [key];
  if (seriesId !== null && seriesId !== undefined) {
    clauses.push("series_id = ?");
    params.push(validateLibrarySlug(seriesId, "seriesId"));
  }
  if (!includeArchived) {
    clauses.push("status != 'archived'");
  }
  const sql = `SELECT * FROM videos WHERE ${clauses.join(" AND ")} ORDER BY updated_at DESC, video_id ASC`;
  return db.prepare(sql).all(...params).map(rowToVideoRecord);
}

export function upsertVideoRow(db, worktree, record) {
  const key = normalizeWorktree(worktree);
  const valid = validateVideoRecord(record);
  db.prepare(
    `INSERT INTO videos(
       worktree, video_id, series_id, title, status, source_video_id, source_media_refs_json, overrides_json, created_at, updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(worktree, video_id) DO UPDATE SET
       series_id = excluded.series_id,
       title = excluded.title,
       status = excluded.status,
       source_video_id = excluded.source_video_id,
       source_media_refs_json = excluded.source_media_refs_json,
       overrides_json = excluded.overrides_json,
       updated_at = excluded.updated_at`
  ).run(
    key,
    valid.id,
    valid.seriesId,
    valid.title,
    valid.status,
    valid.sourceVideoId,
    JSON.stringify(valid.sourceMediaRefs),
    JSON.stringify(valid.profileOverrides),
    valid.createdAt,
    valid.updatedAt
  );
  return valid;
}

export function updateProjectsActivePointer(db, worktree, activeSeriesId, activeVideoId) {
  const key = normalizeWorktree(worktree);
  const validSeries = validateLibrarySlug(activeSeriesId, "activeSeriesId");
  const validVideo = validateLibrarySlug(activeVideoId, "activeVideoId");
  db.prepare("UPDATE projects SET active_series_id = ?, active_video_id = ?, updated_at = ? WHERE worktree = ?")
    .run(validSeries, validVideo, new Date().toISOString(), key);
}

/**
 * Resolve active `{ activeSeriesId, activeVideoId }` from `.vct/workspace.json`, SQLite `projects`, or defaults.
 */
export function getActiveLibraryPointer(db, worktree) {
  const diskPointer = readWorkspacePointerReadOnly(worktree);
  if (diskPointer) {
    return {
      activeSeriesId: diskPointer.activeSeriesId,
      activeVideoId: diskPointer.activeVideoId
    };
  }
  const key = normalizeWorktree(worktree);
  const row = db
    .prepare("SELECT active_series_id, active_video_id FROM projects WHERE worktree = ?")
    .get(key);
  return {
    activeSeriesId: row?.active_series_id || DEFAULT_SERIES_ID,
    activeVideoId: row?.active_video_id || DEFAULT_VIDEO_ID
  };
}

/**
 * Resolve authoritative `{ seriesId, videoId }` using SQLite `videos` ownership when `videoId` is given.
 */
export function resolveVideoTargetIds(db, worktree, { seriesId = null, videoId = null } = {}) {
  const pointer = getActiveLibraryPointer(db, worktree);
  const validReqSeries = seriesId !== null && seriesId !== undefined ? validateLibrarySlug(seriesId, "seriesId") : null;
  const validReqVideo = videoId !== null && videoId !== undefined ? validateLibrarySlug(videoId, "videoId") : null;

  if (validReqVideo !== null) {
    const existing = getVideoRow(db, worktree, validReqVideo);
    if (existing) {
      if (validReqSeries !== null && validReqSeries !== existing.seriesId) {
        throw new LibraryConflictError(
          `Video "${validReqVideo}" belongs to series "${existing.seriesId}", not "${validReqSeries}"`,
          { code: "VIDEO_SERIES_MISMATCH" }
        );
      }
      return { seriesId: existing.seriesId, videoId: existing.id };
    }
    return { seriesId: validReqSeries ?? pointer.activeSeriesId, videoId: validReqVideo };
  }

  return {
    seriesId: validReqSeries ?? pointer.activeSeriesId,
    videoId: pointer.activeVideoId
  };
}

function replacePathPrefix(rawValue, oldPrefix, newPrefix) {
  if (typeof rawValue !== "string" || !rawValue) return rawValue;
  const isWin = process.platform === "win32";
  const canon = (s) => (isWin ? s.replace(/\\/g, "/").toLowerCase() : s.replace(/\\/g, "/"));
  const oldNorm = canon(oldPrefix).replace(/\/+$/, "");
  const valNorm = canon(rawValue);
  if (valNorm === oldNorm) {
    return newPrefix;
  }
  if (valNorm.startsWith(`${oldNorm}/`)) {
    const rawTrimmedOld = oldPrefix.replace(/[\\/]+$/, "");
    const tail = rawValue.slice(rawTrimmedOld.length);
    return newPrefix.replace(/[\\/]+$/, "") + tail;
  }
  return rawValue;
}

/**
 * Rewrite `input_path`, `output_path`, and `log_path` prefixes for all jobs belonging to `(worktree, videoId)`.
 * When `updatedIds` (a `Set`) is supplied, modified job IDs are recorded into it for deduplicated counting.
 */
export function rewriteVideoJobPaths(db, worktree, videoId, oldPrefix, newPrefix, updatedIds = null) {
  if (typeof oldPrefix !== "string" || !oldPrefix.trim() || typeof newPrefix !== "string" || !newPrefix.trim()) {
    throw new TypeError("rewriteVideoJobPaths requires non-empty oldPrefix and newPrefix strings");
  }
  const key = normalizeWorktree(worktree);
  const validVideoId = validateLibrarySlug(videoId, "videoId");
  const rows = db
    .prepare(
      `SELECT id, input_path, output_path, log_path FROM jobs
       WHERE worktree = ? AND video_id = ?
         AND (input_path IS NOT NULL OR output_path IS NOT NULL OR log_path IS NOT NULL)`
    )
    .all(key, validVideoId);

  const stmt = db.prepare("UPDATE jobs SET input_path = ?, output_path = ?, log_path = ? WHERE id = ?");
  let updated = 0;
  for (const row of rows) {
    const nextInput = replacePathPrefix(row.input_path, oldPrefix, newPrefix);
    const nextOutput = replacePathPrefix(row.output_path, oldPrefix, newPrefix);
    const nextLog = replacePathPrefix(row.log_path, oldPrefix, newPrefix);
    if (nextInput !== row.input_path || nextOutput !== row.output_path || nextLog !== row.log_path) {
      stmt.run(nextInput, nextOutput, nextLog, row.id);
      if (updatedIds instanceof Set) updatedIds.add(row.id);
      updated += 1;
    }
  }
  return updated;
}

/**
 * Pure read-only filesystem listing of series records inside `.vct/series/`.
 */
export function listSeriesReadOnly(worktree, { includeArchived = false } = {}) {
  const ws = resolveWorkspaceLibraryPaths(worktree);
  if (!fs.existsSync(ws.seriesRootDir)) return [];
  const entries = [];
  for (const dirent of fs.readdirSync(ws.seriesRootDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    const sp = resolveSeriesPaths(worktree, dirent.name);
    if (!fs.existsSync(sp.seriesJsonPath)) continue;
    const rec = validateSeriesRecord(readJsonObjectStrict(sp.seriesJsonPath, "series"));
    if (rec.id !== dirent.name) {
      throw new LibraryConflictError(
        `Series metadata id "${rec.id}" does not match directory "${dirent.name}"`,
        { code: "SERIES_ID_MISMATCH" }
      );
    }
    if (includeArchived || rec.status !== "archived") entries.push(rec);
  }
  return entries.sort((a, b) => a.id.localeCompare(b.id));
}

export function getSeriesReadOnly(worktree, seriesId) {
  const sp = resolveSeriesPaths(worktree, seriesId);
  if (!fs.existsSync(sp.seriesJsonPath)) {
    throw new LibraryNotFoundError(`Series "${sp.seriesId}" not found`, { code: "SERIES_NOT_FOUND" });
  }
  const rec = validateSeriesRecord(readJsonObjectStrict(sp.seriesJsonPath, "series"));
  if (rec.id !== sp.seriesId) {
    throw new LibraryConflictError(
      `Series metadata id "${rec.id}" does not match directory "${sp.seriesId}"`,
      { code: "SERIES_ID_MISMATCH" }
    );
  }
  return rec;
}

/**
 * Pure read-only filesystem listing of video records inside `.vct/series/<id>/videos/`.
 */
export function listVideosReadOnly(worktree, { seriesId = null, includeArchived = false } = {}) {
  const targetSeries = seriesId !== null && seriesId !== undefined
    ? [getSeriesReadOnly(worktree, seriesId)]
    : listSeriesReadOnly(worktree, { includeArchived: true });
  const videos = [];
  for (const series of targetSeries) {
    const sp = resolveSeriesPaths(worktree, series.id);
    if (!fs.existsSync(sp.videosDir)) continue;
    for (const dirent of fs.readdirSync(sp.videosDir, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      const vp = resolveVideoPaths(worktree, series.id, dirent.name);
      if (!fs.existsSync(vp.videoJsonPath)) continue;
      const rec = validateVideoRecord(readJsonObjectStrict(vp.videoJsonPath, "video"));
      if (rec.id !== dirent.name) {
        throw new LibraryConflictError(
          `Video metadata id "${rec.id}" does not match directory "${dirent.name}"`,
          { code: "VIDEO_ID_MISMATCH" }
        );
      }
      if (rec.seriesId !== series.id) {
        throw new LibraryConflictError(
          `Video "${rec.id}" metadata seriesId "${rec.seriesId}" does not match parent series "${series.id}"`,
          { code: "VIDEO_SERIES_MISMATCH" }
        );
      }
      if (includeArchived || rec.status !== "archived") videos.push(rec);
    }
  }
  return videos.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id));
}

export function getVideoReadOnly(worktree, videoId) {
  const validId = validateLibrarySlug(videoId, "videoId");
  const found = listVideosReadOnly(worktree, { includeArchived: true }).find((v) => v.id === validId);
  if (!found) {
    throw new LibraryNotFoundError(`Video "${validId}" not found`, { code: "VIDEO_NOT_FOUND" });
  }
  return found;
}

/**
 * Pure read-only effective profile resolution backed solely by `.vct/` JSON files.
 */
export function resolveEffectiveProfileReadOnly(worktree, { seriesId = null, videoId = null } = {}) {
  const baseEntry = loadReadOnlyProfile(worktree);
  if (!baseEntry?.profile) {
    throw new LibraryNotFoundError("Workspace base profile (.vct/profile.json) is not initialized", { code: "PROFILE_NOT_FOUND" });
  }
  const allSeries = listSeriesReadOnly(worktree, { includeArchived: true });
  const seriesMap = new Map(allSeries.map((s) => [s.id, s]));
  const pointer = readWorkspacePointerReadOnly(worktree);
  const validReqSeries = seriesId !== null && seriesId !== undefined ? validateLibrarySlug(seriesId, "seriesId") : null;
  const validReqVideo = videoId !== null && videoId !== undefined ? validateLibrarySlug(videoId, "videoId") : null;
  let targetSeriesId;
  let video = null;
  let paths;

  if (validReqSeries !== null && validReqVideo === null) {
    targetSeriesId = validReqSeries;
    paths = resolveSeriesPaths(worktree, targetSeriesId);
  } else {
    const vid = validReqVideo !== null ? validReqVideo : (pointer?.activeVideoId ?? DEFAULT_VIDEO_ID);
    const matches = listVideosReadOnly(worktree, { includeArchived: true }).filter((v) => v.id === vid);
    if (matches.length > 1) {
      throw new LibraryConflictError(
        `Duplicate video id "${vid}" found across multiple series: ${matches.map((m) => m.seriesId).join(", ")}`,
        { code: "DUPLICATE_VIDEO_ID" }
      );
    }
    video = matches[0] || null;
    if (!video && validReqVideo !== null) {
      throw new LibraryNotFoundError(`Video "${vid}" not found`, { code: "VIDEO_NOT_FOUND" });
    }
    if (video && validReqSeries !== null && video.seriesId !== validReqSeries) {
      throw new LibraryConflictError(
        `Video "${vid}" belongs to series "${video.seriesId}", not "${validReqSeries}"`,
        { code: "VIDEO_SERIES_MISMATCH" }
      );
    }
    targetSeriesId = video ? video.seriesId : (validReqSeries ?? (pointer?.activeSeriesId ?? DEFAULT_SERIES_ID));
    paths = resolveVideoPaths(worktree, targetSeriesId, vid);
  }

  const seriesChain = seriesMap.has(targetSeriesId) ? resolveSeriesChain(seriesMap, targetSeriesId) : [];
  const { profile, provenance } = resolveEffectiveProfile({ baseProfile: baseEntry.profile, seriesChain, video });
  return { profile, provenance, baseProfile: baseEntry.profile, seriesChain, series: seriesChain[seriesChain.length - 1] || null, video, paths };
}
