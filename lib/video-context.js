import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { resolveActiveVideoPaths, resolveVideoPaths } from "./library-paths.js";
import { resolveContainedProjectFile } from "./media.js";
import { isPidAlive } from "./store-jobs.js";
import { getVideoReadOnly } from "./store-library.js";
import { resolveRealContainedPath } from "./theme-css-guard.js";

function normalizeRelPosix(value) {
  return String(value || "").replace(/\\/g, "/").replace(/^\.\//, "").toLowerCase();
}

function getSourceRefPath(ref) {
  if (typeof ref === "string") return ref.trim();
  if (ref && typeof ref === "object" && typeof ref.path === "string") return ref.path.trim();
  return "";
}

/**
 * Resolve authoritative `{ seriesId, videoId, series, video, profile, provenance, paths, baseEntry }`
 * for tool invocations. Only initializes library storage when `initialize` is true.
 */
export function resolveToolVideoContext(
  targetStore,
  cwd,
  { seriesId = null, videoId = null, initialize = false } = {}
) {
  if (initialize && typeof targetStore?.ensureLibraryInitialized === "function") {
    targetStore.ensureLibraryInitialized(cwd);
  }
  const reqSeriesId = seriesId !== undefined && seriesId !== null ? String(seriesId).trim() || null : null;
  const reqVideoId = videoId !== undefined && videoId !== null ? String(videoId).trim() || null : null;
  const pointer = typeof targetStore?.readWorkspacePointer === "function"
    ? targetStore.readWorkspacePointer(cwd)
    : null;
  const baseEntry = typeof targetStore?.loadProfile === "function"
    ? targetStore.loadProfile(cwd)
    : null;

  if (
    typeof targetStore?.resolveEffectiveProfile === "function" &&
    baseEntry?.profile &&
    (pointer || reqSeriesId !== null || reqVideoId !== null)
  ) {
    const eff = targetStore.resolveEffectiveProfile(cwd, {
      seriesId: reqSeriesId,
      videoId: reqVideoId
    });
    const resolvedSeriesId = eff.series?.id ?? reqSeriesId ?? pointer?.activeSeriesId ?? null;
    const resolvedVideoId = eff.video?.id ?? reqVideoId ?? pointer?.activeVideoId ?? null;
    const paths = eff.paths?.videoDir
      ? eff.paths
      : resolveActiveVideoPaths(cwd, { seriesId: resolvedSeriesId, videoId: resolvedVideoId });
    return {
      seriesId: resolvedSeriesId ?? paths.seriesId,
      videoId: resolvedVideoId ?? paths.videoId,
      series: eff.series || null,
      video: eff.video || null,
      profile: eff.profile,
      provenance: eff.provenance || null,
      paths,
      baseEntry
    };
  }

  const lookupVideo = (vid) => {
    try {
      return initialize && typeof targetStore?.getVideo === "function"
        ? targetStore.getVideo(cwd, vid)
        : getVideoReadOnly(cwd, vid);
    } catch (err) {
      if (err?.code === "VIDEO_NOT_FOUND") return null;
      throw err;
    }
  };
  let video = null;
  let resolvedSeriesId = reqSeriesId;
  let resolvedVideoId = reqVideoId;
  if (reqVideoId) {
    video = lookupVideo(reqVideoId);
    if (video) {
      resolvedSeriesId = video.seriesId;
      resolvedVideoId = video.id;
    }
  } else if (pointer?.activeVideoId) {
    video = lookupVideo(pointer.activeVideoId);
    if (video) {
      resolvedSeriesId = reqSeriesId ?? video.seriesId;
      resolvedVideoId = video.id;
    }
  }

  const paths = resolveActiveVideoPaths(cwd, { seriesId: resolvedSeriesId, videoId: resolvedVideoId });
  return {
    seriesId: resolvedSeriesId ?? paths.seriesId,
    videoId: resolvedVideoId ?? paths.videoId,
    series: null,
    video,
    profile: baseEntry?.profile || null,
    provenance: null,
    paths,
    baseEntry
  };
}

/**
 * Resolve a media file inside `cwd`, falling back to read-only `video.sourceMediaRefs`
 * when a companion cut references footage belonging to its source video.
 */
export function resolveMediaFileWithSourceRefs(cwd, filePath, video = null) {
  const cleaned = typeof filePath === "string" ? filePath.trim().replace(/^["']|["']$/g, "") : "";
  const direct = resolveContainedProjectFile(cwd, filePath, { label: "media file path" });
  if (fs.existsSync(direct)) {
    return direct;
  }
  const refs = Array.isArray(video?.sourceMediaRefs) ? video.sourceMediaRefs : [];
  if (refs.length === 0) {
    return direct;
  }

  const targetRelNorm = normalizeRelPosix(path.relative(path.resolve(cwd), direct));
  const isBareFilename = cleaned.length > 0 && !/[\\/]/.test(cleaned);
  const matched =
    refs.find((r) => normalizeRelPosix(getSourceRefPath(r)) === targetRelNorm) ||
    (isBareFilename
      ? refs.find((r) => path.basename(getSourceRefPath(r)).toLowerCase() === cleaned.toLowerCase())
      : null);
  if (!matched) {
    return direct;
  }

  const refRel = getSourceRefPath(matched);
  if (!refRel) {
    return direct;
  }
  const resolvedRef = resolveContainedProjectFile(cwd, refRel, { label: "source media reference" });
  return fs.existsSync(resolvedRef) ? resolvedRef : direct;
}

/**
 * Build safe `{ scopeArgs, metadataExtra }` for `store.recordJob` so series-scoped jobs
 * are never paired with an unrelated active `videoId` from a different series.
 */
export function resolveJobScopeForRecord(targetStore, cwd, { seriesId = null, videoId = null } = {}) {
  const reqSeries = seriesId !== undefined && seriesId !== null ? String(seriesId).trim() || null : null;
  const reqVideo = videoId !== undefined && videoId !== null ? String(videoId).trim() || null : null;
  if (reqVideo) {
    return {
      scopeArgs: { ...(reqSeries ? { seriesId: reqSeries } : {}), videoId: reqVideo },
      metadataExtra: {}
    };
  }
  if (!reqSeries) {
    return { scopeArgs: {}, metadataExtra: {} };
  }
  const ptr = typeof targetStore?.readWorkspacePointer === "function" ? targetStore.readWorkspacePointer(cwd) : null;
  if (ptr?.activeSeriesId === reqSeries && ptr?.activeVideoId) {
    return { scopeArgs: { seriesId: reqSeries, videoId: ptr.activeVideoId }, metadataExtra: {} };
  }
  const videos = typeof targetStore?.listVideos === "function"
    ? targetStore.listVideos(cwd, { seriesId: reqSeries, includeArchived: true })
    : [];
  if (Array.isArray(videos) && videos.length > 0 && videos[0]?.id) {
    return { scopeArgs: { seriesId: reqSeries, videoId: videos[0].id }, metadataExtra: {} };
  }
  return { scopeArgs: {}, metadataExtra: { targetSeriesId: reqSeries } };
}

/**
 * Resolve a job's log path, checking `job.log_path`, the job's video `logs/` dir,
 * and legacy `.vct/logs/` only when pre-migration.
 */
export function resolveJobLogPath(cwd, job) {
  const absCwd = path.resolve(cwd);
  const rawLogPath = job?.log_path || null;
  const scopedLogsDir = job?.series_id && job?.video_id
    ? resolveVideoPaths(absCwd, job.series_id, job.video_id).logsDir
    : null;
  const legacyLogsDir = path.join(absCwd, ".vct", "logs");
  const allowedLogsDirs = [scopedLogsDir, legacyLogsDir].filter(Boolean);

  const tryContained = (baseDir, candidatePath) => {
    try {
      const safe = resolveRealContainedPath(baseDir, candidatePath, {
        rejectSymlinkTarget: true,
        label: "job log path"
      });
      return fs.existsSync(safe) ? safe : null;
    } catch {
      return null;
    }
  };

  if (rawLogPath) {
    for (const logsDir of allowedLogsDirs) {
      const safe = tryContained(logsDir, rawLogPath);
      if (safe) {
        return safe;
      }
    }
  }
  const baseName = rawLogPath ? path.basename(rawLogPath) : null;
  if (!baseName) {
    return null;
  }
  for (const logsDir of allowedLogsDirs) {
    const safe = tryContained(logsDir, path.join(logsDir, baseName));
    if (safe) {
      return safe;
    }
  }
  return null;
}

/**
 * Read the last `tailLines` lines from a job log file, returning empty lines on ENOENT.
 */
export function readTailLogLines(logPath, tailLines = 25) {
  if (!logPath) {
    return { lines: [], totalLines: 0 };
  }
  let raw;
  try {
    raw = fs.readFileSync(logPath, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") {
      return { lines: [], totalLines: 0 };
    }
    throw err;
  }
  const split = raw.split(/\r?\n/);
  if (split.length > 0 && split[split.length - 1] === "") {
    split.pop();
  }
  return {
    lines: split.slice(-tailLines),
    totalLines: split.length
  };
}

/**
 * Terminate a detached worker process tree by PID with Windows taskkill fallback.
 */
export function terminateWorkerPid(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || !isPidAlive(pid)) {
    return false;
  }
  let killErr = null;
  try {
    process.kill(pid, "SIGTERM");
  } catch (err) {
    if (err?.code === "ESRCH") {
      return false;
    }
    if (process.platform !== "win32") {
      throw new Error(`Failed to terminate worker process (PID ${pid}): ${err?.message || String(err)}`, {
        cause: err
      });
    }
    killErr = err;
  }
  if (process.platform === "win32" && isPidAlive(pid)) {
    try {
      execFileSync("taskkill", ["/PID", String(pid), "/T", "/F"], {
        windowsHide: true,
        stdio: "pipe",
        timeout: 3000
      });
    } catch (taskErr) {
      if (isPidAlive(pid)) {
        const taskDetail = taskErr?.stderr?.toString?.("utf8")?.trim() || taskErr?.message || String(taskErr);
        const details = [killErr ? `process.kill: ${killErr.message}` : null, `taskkill: ${taskDetail}`]
          .filter(Boolean)
          .join("; ");
        throw new Error(`Failed to terminate worker process (PID ${pid}): ${details}`, { cause: taskErr });
      }
      return true;
    }
  }
  if (killErr && isPidAlive(pid)) {
    throw new Error(`Failed to terminate worker process (PID ${pid}): ${killErr.message}`, { cause: killErr });
  }
  return true;
}
