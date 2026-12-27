import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { ensureLibraryInitialized } from "./library-ops.js";
import {
  readWorkspacePointerReadOnly,
  resolveSeriesPaths,
  resolveVideoPaths,
  resolveWorkspaceLibraryPaths
} from "./library-paths.js";
import { validateSeriesRecord, validateVideoRecord } from "./library-schema.js";
import {
  getSeriesRow,
  getVideoRow,
  updateProjectsActivePointer,
  upsertSeriesRow,
  upsertVideoRow
} from "./store-library.js";

function recordsEqual(a, b) {
  if (!a || !b) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function orderSeriesParentsFirst(records) {
  const byId = new Map(records.map((r) => [r.id, r]));
  const ordered = [];
  const state = new Map(); // 0/undefined = unvisited, 1 = visiting, 2 = done

  const visit = (rec) => {
    const s = state.get(rec.id) || 0;
    if (s === 2) return;
    if (s === 1) {
      throw new Error(`Circular series inheritance detected involving "${rec.id}"`);
    }
    state.set(rec.id, 1);
    if (rec.extends && byId.has(rec.extends)) {
      visit(byId.get(rec.extends));
    }
    state.set(rec.id, 2);
    ordered.push(rec);
  };

  for (const rec of records) visit(rec);
  return ordered;
}

/**
 * Reconcile disk-created .vct/series/<seriesId>/series.json and videos/<videoId>/video.json records into SQLite idempotently.
 */
export function syncLibraryFromDisk(store, worktree = store?.cwd) {
  if (!store || !store.db) {
    throw new TypeError("syncLibraryFromDisk requires an initialized VctStore instance");
  }
  const targetCwd = path.resolve(worktree);
  ensureLibraryInitialized(store, targetCwd);

  const ws = resolveWorkspaceLibraryPaths(targetCwd);
  const syncedSeries = [];
  const syncedVideos = [];
  const skipped = { series: 0, videos: 0 };
  const errors = [];

  if (!fs.existsSync(ws.seriesRootDir)) {
    return { worktree: targetCwd, syncedSeries, syncedVideos, skipped, errors };
  }

  const diskSeries = [];
  for (const dirent of fs.readdirSync(ws.seriesRootDir, { withFileTypes: true })) {
    if (!dirent.isDirectory()) continue;
    const rawDirPath = path.join(ws.seriesRootDir, dirent.name);
    let sp;
    try {
      sp = resolveSeriesPaths(targetCwd, dirent.name);
      if (!fs.existsSync(sp.seriesJsonPath)) continue;
      const rec = validateSeriesRecord(readJsonObjectStrict(sp.seriesJsonPath, "series"));
      if (rec.id !== dirent.name) {
        throw new Error(`Series metadata id "${rec.id}" does not match directory "${dirent.name}"`);
      }
      diskSeries.push({ dirName: dirent.name, sp, rec });
    } catch (err) {
      errors.push({ kind: "series", path: sp?.seriesJsonPath || rawDirPath, message: err?.message || String(err) });
    }
  }

  let orderedSeries;
  try {
    const idOrder = orderSeriesParentsFirst(diskSeries.map((d) => d.rec));
    const byId = new Map(diskSeries.map((d) => [d.rec.id, d]));
    orderedSeries = idOrder.map((r) => byId.get(r.id));
  } catch (err) {
    errors.push({ kind: "series_inheritance", path: ws.seriesRootDir, message: err?.message || String(err) });
    orderedSeries = diskSeries;
  }

  for (const item of orderedSeries) {
    try {
      const existing = getSeriesRow(store.db, targetCwd, item.rec.id);
      if (recordsEqual(existing, item.rec)) {
        skipped.series += 1;
      } else {
        upsertSeriesRow(store.db, targetCwd, item.rec);
        syncedSeries.push(item.rec.id);
      }
    } catch (err) {
      errors.push({ kind: "series", path: item.sp.seriesJsonPath, message: err?.message || String(err) });
    }
  }

  for (const item of orderedSeries) {
    if (!fs.existsSync(item.sp.videosDir)) continue;
    for (const dirent of fs.readdirSync(item.sp.videosDir, { withFileTypes: true })) {
      if (!dirent.isDirectory()) continue;
      const rawVideoDir = path.join(item.sp.videosDir, dirent.name);
      let vp;
      try {
        vp = resolveVideoPaths(targetCwd, item.rec.id, dirent.name);
        if (!fs.existsSync(vp.videoJsonPath)) continue;
        const rec = validateVideoRecord(readJsonObjectStrict(vp.videoJsonPath, "video"));
        if (rec.id !== dirent.name) {
          throw new Error(`Video metadata id "${rec.id}" does not match directory "${dirent.name}"`);
        }
        if (rec.seriesId !== item.rec.id) {
          throw new Error(`Video "${rec.id}" seriesId "${rec.seriesId}" does not match directory "${item.rec.id}"`);
        }
        const existing = getVideoRow(store.db, targetCwd, rec.id);
        if (recordsEqual(existing, rec)) {
          skipped.videos += 1;
        } else {
          upsertVideoRow(store.db, targetCwd, rec);
          syncedVideos.push({ seriesId: rec.seriesId, videoId: rec.id });
        }
      } catch (err) {
        errors.push({ kind: "video", path: vp?.videoJsonPath || rawVideoDir, message: err?.message || String(err) });
      }
    }
  }

  const diskPointer = readWorkspacePointerReadOnly(targetCwd);
  if (diskPointer) {
    const ptrSeries = getSeriesRow(store.db, targetCwd, diskPointer.activeSeriesId);
    const ptrVideo = getVideoRow(store.db, targetCwd, diskPointer.activeVideoId);
    if (ptrSeries && ptrVideo) {
      if (ptrVideo.seriesId !== diskPointer.activeSeriesId) {
        errors.push({
          kind: "pointer",
          path: ws.workspacePath,
          message: `Active pointer video "${diskPointer.activeVideoId}" belongs to series "${ptrVideo.seriesId}", not "${diskPointer.activeSeriesId}"`
        });
      } else {
        updateProjectsActivePointer(store.db, targetCwd, diskPointer.activeSeriesId, diskPointer.activeVideoId);
      }
    }
  }

  return { worktree: targetCwd, syncedSeries, syncedVideos, skipped, errors };
}
