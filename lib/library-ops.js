import fs from "node:fs";
import { readJsonObjectStrict } from "./config.js";
import { migrateLegacyWorkspaceToLibrary } from "./library-migration.js";
import {
  assertParentChainActive,
  collectReadOnlySourceMediaRefs,
  rollbackState,
  runWithFileAndDbTx
} from "./library-ops-tx.js";
import {
  LibraryConflictError, LibraryNotFoundError, LibraryValidationError, WORKSPACE_SCHEMA_VERSION,
  captureFileSnapshot, ensureDirTracked, readWorkspacePointerReadOnly, resolveSeriesPaths, resolveVideoPaths,
  resolveWorkspaceLibraryPaths, restoreFileSnapshot, validateLibrarySlug, writeFileAtomic
} from "./library-paths.js";
import {
  resolveEffectiveProfile, resolveSeriesChain, validateProfileOverrides,
  validateSeriesRecord, validateVideoRecord, validateWorkspacePointer
} from "./library-schema.js";
import { renderScriptMarkdown } from "./script.js";
import { countActiveJobsForSeries, countActiveJobsForVideo } from "./store-jobs.js";
import {
  getActiveLibraryPointer, getSeriesMap, getSeriesRow, getVideoRow, listSeriesRows, listVideoRows,
  resolveVideoTargetIds, rewriteVideoJobPaths, updateProjectsActivePointer, upsertSeriesRow, upsertVideoRow
} from "./store-library.js";
import { normalizeWorktree } from "./store-schema.js";
import { getProjectScriptRecord, insertVideoScriptRow } from "./store-scripts.js";

function assertWorktreeStore(store) {
  if (!store || !store.db) {
    throw new TypeError("Library operation requires an initialized VctStore instance");
  }
}

function assertPlainPatch(patch, fnName) {
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    throw new LibraryValidationError(`${fnName} patch must be a plain object`, { code: "INVALID_TYPE" });
  }
}

function videoSubdirs(vp) {
  return [vp.videoDir, vp.rendersDir, vp.voiceoverDir, vp.logsDir, vp.shotsDir, vp.qaFramesDir];
}

/** Ensure workspace `.vct/series/default/videos/default/` layout and SQLite library tables are initialized. */
export function ensureLibraryInitialized(store, worktree = store?.cwd, { allowMalformedConfig = false } = {}) {
  assertWorktreeStore(store);
  let resolvedEngine = null;
  return migrateLegacyWorkspaceToLibrary(store.db, worktree, {
    prepareProject: (wt) => {
      const key = normalizeWorktree(wt);
      const row = store.db.prepare("SELECT active_engine FROM projects WHERE worktree = ?").get(key);
      resolvedEngine = row?.active_engine || store.getConfig(wt, { createGlobalIfMissing: false, allowMalformedConfig }).defaultEngine;
    },
    ensureProject: (wt) => store.upsertProject({
      worktree: wt,
      activeEngine: resolvedEngine || undefined,
      createGlobalIfMissing: false
    })
  });
}

export function listSeries(store, worktree = store.cwd, { includeArchived = false } = {}) {
  ensureLibraryInitialized(store, worktree);
  return listSeriesRows(store.db, worktree, { includeArchived });
}

export function getSeries(store, worktree = store.cwd, seriesId) {
  ensureLibraryInitialized(store, worktree);
  const record = getSeriesRow(store.db, worktree, seriesId);
  if (!record) throw new LibraryNotFoundError(`Series "${String(seriesId)}" not found`, { code: "SERIES_NOT_FOUND" });
  return record;
}

export function createSeries(store, worktree = store.cwd, input = {}) {
  ensureLibraryInitialized(store, worktree);
  const now = new Date().toISOString();
  const record = validateSeriesRecord({
    schemaVersion: WORKSPACE_SCHEMA_VERSION, id: input.id, name: input.name,
    description: input.description ?? "", extends: input.extends ?? null,
    status: input.status ?? "active", profileOverrides: input.profileOverrides ?? {},
    createdAt: now, updatedAt: now
  });
  if (getSeriesRow(store.db, worktree, record.id)) {
    throw new LibraryConflictError(`Series "${record.id}" already exists`, { code: "SERIES_EXISTS" });
  }
  const map = getSeriesMap(store.db, worktree);
  map.set(record.id, record);
  if (record.extends !== null) {
    if (record.status !== "archived") assertParentChainActive(map, record.id);
    else resolveSeriesChain(map, record.id);
  }

  const sp = resolveSeriesPaths(worktree, record.id);
  return runWithFileAndDbTx(
    store.db,
    [{ filePath: sp.seriesJsonPath, data: record }],
    () => upsertSeriesRow(store.db, worktree, record),
    { dirsToEnsure: [sp.videosDir] }
  );
}

export function updateSeries(store, worktree = store.cwd, seriesId, patch = {}) {
  ensureLibraryInitialized(store, worktree);
  assertPlainPatch(patch, "updateSeries");
  const existing = getSeries(store, worktree, seriesId);
  if (patch.id !== undefined && patch.id !== existing.id) {
    throw new LibraryConflictError("Cannot change a series id via updateSeries", { code: "IMMUTABLE_ID" });
  }
  const next = validateSeriesRecord({
    ...existing,
    name: patch.name !== undefined ? patch.name : existing.name,
    description: patch.description !== undefined ? patch.description : existing.description,
    extends: patch.extends !== undefined ? patch.extends : existing.extends,
    status: patch.status !== undefined ? patch.status : existing.status,
    profileOverrides: patch.profileOverrides !== undefined ? patch.profileOverrides : existing.profileOverrides,
    updatedAt: new Date().toISOString()
  });
  const map = getSeriesMap(store.db, worktree);
  map.set(next.id, next);
  for (const id of map.keys()) resolveSeriesChain(map, id);
  if (next.status !== "archived" && next.extends !== null) {
    assertParentChainActive(map, next.id);
  }

  const sp = resolveSeriesPaths(worktree, next.id);
  return runWithFileAndDbTx(
    store.db,
    [{ filePath: sp.seriesJsonPath, data: next }],
    () => upsertSeriesRow(store.db, worktree, next)
  );
}

export function archiveSeries(store, worktree = store.cwd, seriesId) {
  ensureLibraryInitialized(store, worktree);
  const existing = getSeries(store, worktree, seriesId);
  const activeCount = countActiveJobsForSeries(store.db, worktree, existing.id);
  if (activeCount > 0) {
    throw new LibraryConflictError(
      `Cannot archive series "${existing.id}" while ${activeCount} active job(s) are running or queued`,
      { code: "SERIES_HAS_ACTIVE_JOBS" }
    );
  }
  return updateSeries(store, worktree, existing.id, { status: "archived" });
}

export function listVideos(store, worktree = store.cwd, { seriesId = null, includeArchived = false } = {}) {
  ensureLibraryInitialized(store, worktree);
  return listVideoRows(store.db, worktree, { seriesId, includeArchived });
}

export function getVideo(store, worktree = store.cwd, videoId) {
  ensureLibraryInitialized(store, worktree);
  const record = getVideoRow(store.db, worktree, videoId);
  if (!record) throw new LibraryNotFoundError(`Video "${String(videoId)}" not found`, { code: "VIDEO_NOT_FOUND" });
  return record;
}

export function createVideo(store, worktree = store.cwd, input = {}) {
  ensureLibraryInitialized(store, worktree);
  const targetSeriesId = input.seriesId ?? getActiveLibraryPointer(store.db, worktree).activeSeriesId;
  getSeries(store, worktree, targetSeriesId);
  const now = new Date().toISOString();
  const record = validateVideoRecord({
    schemaVersion: WORKSPACE_SCHEMA_VERSION, id: input.id, seriesId: targetSeriesId, title: input.title,
    status: input.status ?? "draft", sourceVideoId: input.sourceVideoId ?? null,
    sourceMediaRefs: input.sourceMediaRefs ?? [], profileOverrides: input.profileOverrides ?? {},
    createdAt: now, updatedAt: now
  });
  if (getVideoRow(store.db, worktree, record.id)) {
    throw new LibraryConflictError(`Video "${record.id}" already exists`, { code: "VIDEO_EXISTS" });
  }
  if (record.sourceVideoId !== null && !getVideoRow(store.db, worktree, record.sourceVideoId)) {
    throw new LibraryNotFoundError(`Source video "${record.sourceVideoId}" not found`, { code: "SOURCE_VIDEO_NOT_FOUND" });
  }

  const vp = resolveVideoPaths(worktree, record.seriesId, record.id);
  return runWithFileAndDbTx(
    store.db,
    [{ filePath: vp.videoJsonPath, data: record }],
    () => upsertVideoRow(store.db, worktree, record),
    { dirsToEnsure: videoSubdirs(vp) }
  );
}

export function updateVideo(store, worktree = store.cwd, videoId, patch = {}) {
  ensureLibraryInitialized(store, worktree);
  assertPlainPatch(patch, "updateVideo");
  const existing = getVideo(store, worktree, videoId);
  if (patch.id !== undefined && patch.id !== existing.id) {
    throw new LibraryConflictError("Cannot change a video id via updateVideo", { code: "IMMUTABLE_ID" });
  }
  if (patch.seriesId !== undefined && patch.seriesId !== existing.seriesId) {
    throw new LibraryConflictError("Use moveVideoToSeries to reassign a video across series", { code: "USE_MOVE_VIDEO" });
  }
  const next = validateVideoRecord({
    ...existing,
    title: patch.title !== undefined ? patch.title : existing.title,
    status: patch.status !== undefined ? patch.status : existing.status,
    sourceVideoId: patch.sourceVideoId !== undefined ? patch.sourceVideoId : existing.sourceVideoId,
    sourceMediaRefs: patch.sourceMediaRefs !== undefined ? patch.sourceMediaRefs : existing.sourceMediaRefs,
    profileOverrides: patch.profileOverrides !== undefined ? patch.profileOverrides : existing.profileOverrides,
    updatedAt: new Date().toISOString()
  });
  if (next.sourceVideoId !== null && !getVideoRow(store.db, worktree, next.sourceVideoId)) {
    throw new LibraryNotFoundError(`Source video "${next.sourceVideoId}" not found`, { code: "SOURCE_VIDEO_NOT_FOUND" });
  }

  const vp = resolveVideoPaths(worktree, next.seriesId, next.id);
  return runWithFileAndDbTx(
    store.db,
    [{ filePath: vp.videoJsonPath, data: next }],
    () => upsertVideoRow(store.db, worktree, next)
  );
}

export function selectActiveVideo(store, worktree = store.cwd, videoId) {
  ensureLibraryInitialized(store, worktree);
  const video = getVideo(store, worktree, videoId);
  if (video.status === "archived") {
    throw new LibraryConflictError(
      `Cannot select archived video "${video.id}" as active; unarchive it first`,
      { code: "VIDEO_ARCHIVED" }
    );
  }
  const series = getSeries(store, worktree, video.seriesId);
  if (series.status === "archived") {
    throw new LibraryConflictError(
      `Cannot select video "${video.id}" inside archived series "${series.id}"; unarchive the series first`,
      { code: "SERIES_ARCHIVED" }
    );
  }
  const ws = resolveWorkspaceLibraryPaths(worktree);
  const pointer = validateWorkspacePointer({
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    activeSeriesId: video.seriesId,
    activeVideoId: video.id,
    updatedAt: new Date().toISOString()
  });
  return runWithFileAndDbTx(
    store.db,
    [{ filePath: ws.workspacePath, data: pointer }],
    () => {
      updateProjectsActivePointer(store.db, worktree, pointer.activeSeriesId, pointer.activeVideoId);
      return {
        activeSeriesId: pointer.activeSeriesId,
        activeVideoId: pointer.activeVideoId,
        video,
        paths: resolveVideoPaths(worktree, video.seriesId, video.id)
      };
    }
  );
}

export function archiveVideo(store, worktree = store.cwd, videoId) {
  ensureLibraryInitialized(store, worktree);
  const existing = getVideo(store, worktree, videoId);
  const activeCount = countActiveJobsForVideo(store.db, worktree, existing.id);
  if (activeCount > 0) {
    throw new LibraryConflictError(
      `Cannot archive video "${existing.id}" while ${activeCount} active job(s) are running or queued`,
      { code: "VIDEO_HAS_ACTIVE_JOBS" }
    );
  }
  return updateVideo(store, worktree, existing.id, { status: "archived" });
}

/**
 * Atomically move a video directory across series with active-job blocking and full rollback on failure.
 */
export function moveVideoToSeries(store, worktree = store.cwd, videoId, targetSeriesId) {
  ensureLibraryInitialized(store, worktree);
  const video = getVideo(store, worktree, videoId);
  const targetSeries = getSeries(store, worktree, targetSeriesId);
  if (video.seriesId === targetSeries.id) {
    return {
      moved: false, video, previousSeriesId: video.seriesId, targetSeriesId: targetSeries.id,
      rewrittenJobs: 0, paths: resolveVideoPaths(worktree, video.seriesId, video.id)
    };
  }
  const isActive = readWorkspacePointerReadOnly(worktree)?.activeVideoId === video.id;
  if (isActive && targetSeries.status === "archived") {
    throw new LibraryConflictError(
      `Cannot move active video "${video.id}" into archived series "${targetSeries.id}"; unarchive the series or select another active video first`,
      { code: "TARGET_SERIES_ARCHIVED" }
    );
  }
  const activeCount = countActiveJobsForVideo(store.db, worktree, video.id);
  if (activeCount > 0) {
    throw new LibraryConflictError(
      `Cannot move video "${video.id}" while ${activeCount} active job(s) are running or queued`,
      { code: "VIDEO_HAS_ACTIVE_JOBS" }
    );
  }

  const key = normalizeWorktree(worktree);
  const oldPaths = resolveVideoPaths(worktree, video.seriesId, video.id);
  const newPaths = resolveVideoPaths(worktree, targetSeries.id, video.id);
  if (!fs.existsSync(oldPaths.videoDir)) {
    throw new LibraryNotFoundError(`Video directory "${oldPaths.videoDir}" does not exist`, { code: "VIDEO_DIR_MISSING" });
  }
  if (fs.existsSync(newPaths.videoDir)) {
    throw new LibraryConflictError(`Destination directory "${newPaths.videoDir}" already exists`, { code: "MOVE_DEST_EXISTS" });
  }

  const ws = resolveWorkspaceLibraryPaths(worktree);
  const videoJsonSnap = captureFileSnapshot(oldPaths.videoJsonPath);
  const wsSnap = isActive ? captureFileSnapshot(ws.workspacePath) : null;
  const createdDirs = [];
  let renamed = false;
  let inTx = false;

  try {
    ensureDirTracked(newPaths.videosDir, createdDirs);
    try {
      fs.renameSync(oldPaths.videoDir, newPaths.videoDir);
    } catch (err) {
      if (err?.code === "EXDEV") {
        throw new Error(`Cross-device move (EXDEV) failed moving "${oldPaths.videoDir}" to "${newPaths.videoDir}"`);
      }
      throw err;
    }
    renamed = true;

    const updatedVideo = validateVideoRecord({ ...video, seriesId: targetSeries.id, updatedAt: new Date().toISOString() });
    writeFileAtomic(newPaths.videoJsonPath, JSON.stringify(updatedVideo, null, 2) + "\n");

    store.db.exec("BEGIN IMMEDIATE;");
    inTx = true;
    store.db.prepare("UPDATE videos SET series_id = ?, updated_at = ? WHERE worktree = ? AND video_id = ?")
      .run(targetSeries.id, updatedVideo.updatedAt, key, video.id);
    store.db.prepare("UPDATE jobs SET series_id = ? WHERE worktree = ? AND video_id = ?")
      .run(targetSeries.id, key, video.id);
    const rewrittenJobIds = new Set();
    rewriteVideoJobPaths(store.db, worktree, video.id, oldPaths.relativeVideoDir, newPaths.relativeVideoDir, rewrittenJobIds);
    rewriteVideoJobPaths(store.db, worktree, video.id, oldPaths.videoDir, newPaths.videoDir, rewrittenJobIds);
    if (isActive) {
      const nextPointer = validateWorkspacePointer({
        schemaVersion: WORKSPACE_SCHEMA_VERSION, activeSeriesId: targetSeries.id,
        activeVideoId: video.id, updatedAt: updatedVideo.updatedAt
      });
      writeFileAtomic(ws.workspacePath, JSON.stringify(nextPointer, null, 2) + "\n");
      updateProjectsActivePointer(store.db, worktree, targetSeries.id, video.id);
    }
    store.db.exec("COMMIT;");
    inTx = false;

    return {
      moved: true, video: updatedVideo, previousSeriesId: video.seriesId,
      targetSeriesId: targetSeries.id, rewrittenJobs: rewrittenJobIds.size, paths: newPaths
    };
  } catch (err) {
    rollbackState({
      db: store.db, inTx,
      snapshots: wsSnap ? [{ filePath: ws.workspacePath, snapshot: wsSnap }] : [],
      createdDirs,
      postRollback: (rbErrors) => {
        if (renamed) {
          if (fs.existsSync(newPaths.videoDir)) {
            fs.renameSync(newPaths.videoDir, oldPaths.videoDir);
          }
          if (fs.existsSync(oldPaths.videoDir)) {
            restoreFileSnapshot(oldPaths.videoJsonPath, videoJsonSnap, rbErrors);
          } else {
            rbErrors.push(`restore ${oldPaths.videoJsonPath}: original video directory "${oldPaths.videoDir}" is missing`);
          }
        }
      }
    }, err);
  }
}

/**
 * Spawn a companion cut referencing the source video's raw media read-only (zero duplication)
 * and optionally copying `script.json`/`SCRIPT.md` and `storyboard.json` atomically with full rollback.
 */
export function spawnCutVideo(
  store,
  worktree = store.cwd,
  sourceVideoId,
  { targetSeriesId = null, id, title, copyScript = true, copyStoryboard = true, profileOverrides = {} } = {}
) {
  ensureLibraryInitialized(store, worktree);
  const sourceVideo = getVideo(store, worktree, sourceVideoId);
  const resolvedSeriesId = targetSeriesId ?? sourceVideo.seriesId;
  getSeries(store, worktree, resolvedSeriesId);
  validateLibrarySlug(id, "id");
  const validatedOverrides = validateProfileOverrides(profileOverrides, "profileOverrides");
  const sourcePaths = resolveVideoPaths(worktree, sourceVideo.seriesId, sourceVideo.id);
  const sourceMediaRefs = collectReadOnlySourceMediaRefs(sourcePaths, sourceVideo.id);
  const scriptRecord = copyScript
    ? getProjectScriptRecord(store.db, worktree, { seriesId: sourceVideo.seriesId, videoId: sourceVideo.id })
    : null;
  const storyboardDoc = copyStoryboard && fs.existsSync(sourcePaths.storyboardPath)
    ? readJsonObjectStrict(sourcePaths.storyboardPath, "storyboard")
    : null;

  const now = new Date().toISOString();
  const record = validateVideoRecord({
    schemaVersion: WORKSPACE_SCHEMA_VERSION, id, seriesId: resolvedSeriesId, title, status: "draft",
    sourceVideoId: sourceVideo.id, sourceMediaRefs, profileOverrides: validatedOverrides,
    createdAt: now, updatedAt: now
  });
  if (getVideoRow(store.db, worktree, record.id)) {
    throw new LibraryConflictError(`Video "${record.id}" already exists`, { code: "VIDEO_EXISTS" });
  }

  const newPaths = resolveVideoPaths(worktree, record.seriesId, record.id);
  const fileWrites = [{ filePath: newPaths.videoJsonPath, data: record }];
  const clonedScript = scriptRecord?.script ? structuredClone(scriptRecord.script) : null;
  if (clonedScript) {
    fileWrites.push({ filePath: newPaths.scriptPath, data: clonedScript });
    fileWrites.push({ filePath: newPaths.scriptMarkdownPath, content: renderScriptMarkdown(clonedScript) });
  }
  if (storyboardDoc) {
    fileWrites.push({ filePath: newPaths.storyboardPath, data: storyboardDoc });
  }

  const video = runWithFileAndDbTx(
    store.db,
    fileWrites,
    () => {
      const saved = upsertVideoRow(store.db, worktree, record);
      if (clonedScript) {
        const diskMtimeMs = Math.ceil(fs.statSync(newPaths.scriptPath).mtimeMs);
        const scriptUpdatedAt = new Date(Math.max(Date.now(), diskMtimeMs)).toISOString();
        insertVideoScriptRow(store.db, worktree, record.id, clonedScript, scriptUpdatedAt);
      }
      return saved;
    },
    { dirsToEnsure: videoSubdirs(newPaths) }
  );

  return {
    video,
    paths: newPaths,
    sourceVideo,
    sourceMediaRefs,
    copiedScript: Boolean(clonedScript),
    copiedStoryboard: Boolean(storyboardDoc)
  };
}

/**
 * Resolve the effective 4-axis profile and field-level provenance for a workspace, series, or video target.
 */
export function resolveEffectiveProfileForTarget(store, worktree = store.cwd, { seriesId = null, videoId = null } = {}) {
  ensureLibraryInitialized(store, worktree);
  const baseEntry = store.loadProfile(worktree);
  if (!baseEntry?.profile) {
    throw new LibraryNotFoundError("Workspace base profile (.vct/profile.json) is not initialized", { code: "PROFILE_NOT_FOUND" });
  }
  const seriesMap = getSeriesMap(store.db, worktree);
  let targetSeriesId;
  let video = null;
  let paths;

  if (seriesId !== null && seriesId !== undefined && (videoId === null || videoId === undefined)) {
    targetSeriesId = validateLibrarySlug(seriesId, "seriesId");
    paths = resolveSeriesPaths(worktree, targetSeriesId);
  } else {
    const target = resolveVideoTargetIds(store.db, worktree, { seriesId, videoId });
    targetSeriesId = target.seriesId;
    video = getVideoRow(store.db, worktree, target.videoId);
    if (!video && videoId !== null && videoId !== undefined) {
      throw new LibraryNotFoundError(`Video "${target.videoId}" not found`, { code: "VIDEO_NOT_FOUND" });
    }
    paths = resolveVideoPaths(worktree, targetSeriesId, target.videoId);
  }

  const seriesChain = resolveSeriesChain(seriesMap, targetSeriesId);
  const { profile, provenance } = resolveEffectiveProfile({ baseProfile: baseEntry.profile, seriesChain, video });
  return {
    profile, provenance, baseProfile: baseEntry.profile,
    seriesChain, series: seriesChain[seriesChain.length - 1] || null, video, paths
  };
}
