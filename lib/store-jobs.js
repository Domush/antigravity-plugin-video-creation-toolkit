import { DEFAULT_SERIES_ID, DEFAULT_VIDEO_ID, validateLibrarySlug } from "./library-paths.js";
import { normalizeWorktree } from "./store-schema.js";

function normalizeScopedSlug(value, fallback, label) {
  if (value === undefined || value === null) return fallback;
  return validateLibrarySlug(value, label);
}

/**
 * Check whether an OS process ID is currently alive.
 */
export function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function parseMetadataSafe(rawJson, jobId = null) {
  if (typeof rawJson !== "string" || !rawJson.trim()) {
    return {};
  }
  try {
    const parsed = JSON.parse(rawJson);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : { raw: parsed };
  } catch (err) {
    const label = jobId !== null ? `job #${jobId}` : "job";
    process.stderr.write(
      `[video-creation-toolkit] Malformed metadata_json for ${label}; preserving rawMetadata: ${err.message}\n`
    );
    return { rawMetadata: rawJson, metadataParseError: err.message };
  }
}

function validateJobId(jobId) {
  if (typeof jobId !== "number" || !Number.isSafeInteger(jobId) || jobId <= 0) {
    throw new TypeError("jobId must be a positive integer");
  }
  return jobId;
}

function normalizeProgressPct(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError("progressPct must be a finite number between 0 and 100");
  }
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalizePid(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError("pid must be a positive integer or null");
  }
  return value;
}

/**
 * Reconcile a running job row whose worker PID is no longer alive.
 */
export function reconcileJobRow(db, row) {
  if (!row) return null;
  if (row.status === "running" && Number.isInteger(row.pid) && row.pid > 0 && !isPidAlive(row.pid)) {
    const now = new Date().toISOString();
    const meta = parseMetadataSafe(row.metadata_json, row.id);
    const nextMeta = {
      ...meta,
      error: meta.error || `Worker process (PID ${row.pid}) is no longer running (unexpected exit or terminated)`,
      reconciledAt: now
    };
    const createdMs = Date.parse(row.created_at);
    const elapsedMs = Number.isFinite(createdMs) ? Math.max(row.duration_ms || 0, Date.now() - createdMs) : (row.duration_ms || 0);

    db.prepare(
      `UPDATE jobs
       SET status = 'error',
           stage = 'crashed',
           duration_ms = ?,
           updated_at = ?,
           metadata_json = ?
       WHERE id = ? AND status = 'running'`
    ).run(elapsedMs, now, JSON.stringify(nextMeta), row.id);

    return db.prepare("SELECT * FROM jobs WHERE id = ?").get(row.id) || row;
  }
  return row;
}

/**
 * Insert a completed/point-in-time job record (backwards-compatible with recordJob).
 */
export function recordJobRecord(
  db,
  {
    sessionId = "default",
    worktree,
    seriesId = DEFAULT_SERIES_ID,
    videoId = DEFAULT_VIDEO_ID,
    tool,
    engine = null,
    status = "ok",
    inputPath = null,
    outputPath = null,
    durationMs = 0,
    metadata = null
  } = {}
) {
  if (typeof tool !== "string" || !tool.trim()) {
    throw new TypeError("recordJob requires a non-empty tool name");
  }
  const key = normalizeWorktree(worktree);
  const validSeriesId = normalizeScopedSlug(seriesId, DEFAULT_SERIES_ID, "seriesId");
  const validVideoId = normalizeScopedSlug(videoId, DEFAULT_VIDEO_ID, "videoId");
  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO jobs(
         session_id, worktree, series_id, video_id, tool, engine, status, input_path, output_path,
         duration_ms, metadata_json, created_at, updated_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(sessionId),
      key,
      validSeriesId,
      validVideoId,
      tool.trim(),
      engine ? String(engine) : null,
      String(status),
      inputPath ? String(inputPath) : null,
      outputPath ? String(outputPath) : null,
      Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0,
      metadata !== null && metadata !== undefined ? JSON.stringify(metadata) : null,
      now,
      now
    );
  return Number(info.lastInsertRowid);
}

/**
 * Create a tracked async job row initialized in running state and return its numeric jobId.
 */
export function createJobRecord(
  db,
  {
    sessionId = "default",
    worktree,
    seriesId = DEFAULT_SERIES_ID,
    videoId = DEFAULT_VIDEO_ID,
    tool,
    engine = null,
    inputPath = null,
    outputPath = null,
    pid = null,
    stage = "queued",
    progressPct = 0,
    logPath = null,
    status = "running",
    durationMs = 0,
    metadata = null
  } = {}
) {
  if (typeof tool !== "string" || !tool.trim()) {
    throw new TypeError("createJob requires a non-empty tool name");
  }
  if (typeof status !== "string" || !status.trim()) {
    throw new TypeError("createJob requires a non-empty status");
  }
  const normalizedPid = normalizePid(pid) ?? null;
  const normalizedProgress = normalizeProgressPct(progressPct) ?? 0;
  const validSeriesId = normalizeScopedSlug(seriesId, DEFAULT_SERIES_ID, "seriesId");
  const validVideoId = normalizeScopedSlug(videoId, DEFAULT_VIDEO_ID, "videoId");
  const key = normalizeWorktree(worktree);
  const now = new Date().toISOString();

  const info = db
    .prepare(
      `INSERT INTO jobs(
         session_id, worktree, series_id, video_id, tool, engine, status, input_path, output_path,
         duration_ms, metadata_json, created_at, updated_at, pid, stage,
         progress_pct, log_path, heartbeat_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(sessionId || "default"),
      key,
      validSeriesId,
      validVideoId,
      tool.trim(),
      engine ? String(engine) : null,
      status.trim(),
      inputPath ? String(inputPath) : null,
      outputPath ? String(outputPath) : null,
      Number.isFinite(durationMs) ? Math.max(0, Math.round(durationMs)) : 0,
      metadata !== null && metadata !== undefined ? JSON.stringify(metadata) : null,
      now,
      now,
      normalizedPid,
      stage !== null && stage !== undefined ? String(stage) : null,
      normalizedProgress,
      logPath ? String(logPath) : null,
      now
    );
  return Number(info.lastInsertRowid);
}

/**
 * Update mutable fields on an existing job row and return the reconciled row (or null if missing).
 */
export function updateJobRecord(
  db,
  jobId,
  { status, stage, progressPct, outputPath, durationMs, pid, logPath, engine, seriesId, videoId, heartbeatAt, metadata } = {}
) {
  const validId = validateJobId(jobId);
  const now = new Date().toISOString();
  const assignments = ["updated_at = ?"];
  const params = [now];

  if (status !== undefined) {
    if (typeof status !== "string" || !status.trim()) {
      throw new TypeError("updateJob status must be a non-empty string");
    }
    assignments.push("status = ?");
    params.push(status.trim());
  }
  if (stage !== undefined) {
    assignments.push("stage = ?");
    params.push(stage !== null ? String(stage) : null);
  }
  if (progressPct !== undefined) {
    assignments.push("progress_pct = ?");
    params.push(normalizeProgressPct(progressPct));
  }
  if (outputPath !== undefined) {
    assignments.push("output_path = ?");
    params.push(outputPath !== null ? String(outputPath) : null);
  }
  if (durationMs !== undefined) {
    if (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0) {
      throw new TypeError("updateJob durationMs must be a non-negative finite number");
    }
    assignments.push("duration_ms = ?");
    params.push(Math.round(durationMs));
  }
  if (pid !== undefined) {
    assignments.push("pid = ?");
    params.push(normalizePid(pid));
  }
  if (logPath !== undefined) {
    assignments.push("log_path = ?");
    params.push(logPath !== null ? String(logPath) : null);
  }
  if (engine !== undefined) {
    assignments.push("engine = ?");
    params.push(engine !== null ? String(engine) : null);
  }
  if (seriesId !== undefined) {
    assignments.push("series_id = ?");
    params.push(validateLibrarySlug(seriesId, "seriesId"));
  }
  if (videoId !== undefined) {
    assignments.push("video_id = ?");
    params.push(validateLibrarySlug(videoId, "videoId"));
  }

  if (heartbeatAt !== undefined) {
    assignments.push("heartbeat_at = ?");
    params.push(heartbeatAt !== null ? String(heartbeatAt) : null);
  } else if (status === "running" || stage !== undefined || progressPct !== undefined) {
    assignments.push("heartbeat_at = ?");
    params.push(now);
  }

  if (metadata !== undefined) {
    assignments.push("metadata_json = ?");
    params.push(metadata !== null ? JSON.stringify(metadata) : null);
  }

  params.push(validId);
  const info = db.prepare(`UPDATE jobs SET ${assignments.join(", ")} WHERE id = ?`).run(...params);
  if (info.changes === 0) {
    return null;
  }
  return getJobRecord(db, validId);
}

/**
 * Retrieve a single job row by ID with automatic PID-liveness reconciliation.
 */
export function getJobRecord(db, jobId) {
  const validId = validateJobId(jobId);
  const row = db.prepare("SELECT * FROM jobs WHERE id = ?").get(validId) || null;
  return reconcileJobRow(db, row);
}

/**
 * List workspace jobs with optional tool, status, series, and video filters and PID reconciliation.
 */
export function listJobRecords(db, { worktree, tool = null, status = null, seriesId = null, videoId = null, limit = 20 } = {}) {
  const key = normalizeWorktree(worktree);
  const maxRows = Math.max(1, Math.min(200, Number.isFinite(limit) ? Math.floor(limit) : 20));
  const clauses = ["worktree = ?"];
  const params = [key];

  if (tool && typeof tool === "string" && tool.trim()) {
    clauses.push("tool = ?");
    params.push(tool.trim());
  }
  if (seriesId !== null && seriesId !== undefined) {
    clauses.push("series_id = ?");
    params.push(validateLibrarySlug(seriesId, "seriesId"));
  }
  if (videoId !== null && videoId !== undefined) {
    clauses.push("video_id = ?");
    params.push(validateLibrarySlug(videoId, "videoId"));
  }
  const cleanStatus = status && typeof status === "string" && status.trim() ? status.trim() : null;
  if (cleanStatus) {
    clauses.push("status = ?");
    params.push(cleanStatus);
  }
  params.push(maxRows);

  const sql = `SELECT * FROM jobs WHERE ${clauses.join(" AND ")} ORDER BY id DESC LIMIT ?`;
  const rows = db.prepare(sql).all(...params).map((row) => reconcileJobRow(db, row));
  return cleanStatus ? rows.filter((row) => row.status === cleanStatus) : rows;
}

/**
 * Count active (`running` or `queued`) jobs for a video after reconciling dead worker PIDs.
 */
export function countActiveJobsForVideo(db, worktree, videoId) {
  const key = normalizeWorktree(worktree);
  const validVideoId = validateLibrarySlug(videoId, "videoId");
  const rows = db
    .prepare("SELECT * FROM jobs WHERE worktree = ? AND video_id = ? AND status IN ('running', 'queued')")
    .all(key, validVideoId);
  return rows
    .map((row) => reconcileJobRow(db, row))
    .filter((row) => row.status === "running" || row.status === "queued").length;
}

/**
 * Count active (`running` or `queued`) jobs for a series after reconciling dead worker PIDs.
 */
export function countActiveJobsForSeries(db, worktree, seriesId) {
  const key = normalizeWorktree(worktree);
  const validSeriesId = validateLibrarySlug(seriesId, "seriesId");
  const rows = db
    .prepare("SELECT * FROM jobs WHERE worktree = ? AND series_id = ? AND status IN ('running', 'queued')")
    .all(key, validSeriesId);
  return rows
    .map((row) => reconcileJobRow(db, row))
    .filter((row) => row.status === "running" || row.status === "queued").length;
}
