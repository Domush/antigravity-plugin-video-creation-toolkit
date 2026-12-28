import fs from "node:fs";
import path from "node:path";
import { RESOLUTION_MAX, RESOLUTION_MIN, RESOLUTION_RE, readJsonObjectStrict } from "./config.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { writeFileAtomic } from "./library-paths.js";
import { buildMediaChildEnv, probeMediaFile, resolveMediaBinaries } from "./media.js";
import { runPreflight } from "./preflight.js";
import { runMediaQa } from "./qa-media.js";
import { resolveMediaFileWithSourceRefs, resolveToolVideoContext } from "./video-context.js";

const PATCHABLE_SHOT_FIELDS = new Set([
  "id",
  "shotId",
  "title",
  "durationSec",
  "kind",
  "notes",
  "segmentId",
  "sourcePath",
  "videoPath",
  "htmlPath",
  "url",
  "imagePath",
  "timestampSec"
]);

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function cleanStaleQaFrames(qaDir) {
  if (!fs.existsSync(qaDir)) return;
  for (const entry of fs.readdirSync(qaDir)) {
    if (/^qa_frame_.*\.png$/i.test(entry)) {
      fs.rmSync(path.join(qaDir, entry), { force: true });
    }
  }
}

function resolveQaSampleCount(sampleCount) {
  if (sampleCount === undefined || sampleCount === null) return 4;
  if (typeof sampleCount !== "number" || !Number.isSafeInteger(sampleCount) || sampleCount < 0) {
    throw new TypeError("vct_qa sampleCount must be a non-negative integer");
  }
  return Math.min(12, sampleCount);
}

/**
 * Compare script.json and storyboard.json mtimes to report whether storyboard is stale.
 */
export function computeScriptStaleness(scriptPath, storyboardPath) {
  const scriptStat = scriptPath && fs.existsSync(scriptPath) ? fs.statSync(scriptPath) : null;
  const sbStat = storyboardPath && fs.existsSync(storyboardPath) ? fs.statSync(storyboardPath) : null;
  const scriptMtime = scriptStat ? new Date(scriptStat.mtimeMs).toISOString() : null;
  const storyboardMtime = sbStat ? new Date(sbStat.mtimeMs).toISOString() : null;
  if (!scriptStat) {
    return { stale: false, reason: null, scriptMtime: null, storyboardMtime };
  }
  if (!sbStat) {
    return {
      stale: true,
      reason: "storyboard.json does not exist yet while script.json is present",
      scriptMtime,
      storyboardMtime: null
    };
  }
  if (scriptStat.mtimeMs > sbStat.mtimeMs) {
    return {
      stale: true,
      reason: "script.json was modified more recently than storyboard.json",
      scriptMtime,
      storyboardMtime
    };
  }
  return { stale: false, reason: null, scriptMtime, storyboardMtime };
}

function resolveTargetShotIndex(shots, { shotId = null, id = null, index = null }) {
  const targetId = shotId ?? id;
  if (targetId !== null && targetId !== undefined) {
    if (typeof targetId !== "string" || !targetId.trim()) {
      throw new TypeError("vct_storyboard patch_shot shotId/id must be a non-empty string");
    }
    const clean = targetId.trim();
    const hit = shots.findIndex(
      (s) => s?.shotId === clean || s?.id === clean || s?.segmentId === clean
    );
    if (hit === -1) {
      throw new Error(`Storyboard shot "${clean}" not found`);
    }
    return hit;
  }
  if (index !== null && index !== undefined) {
    if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 1 || index > shots.length) {
      throw new TypeError(
        `vct_storyboard patch_shot index must be a 1-based integer between 1 and ${shots.length}`
      );
    }
    return index - 1;
  }
  throw new TypeError("vct_storyboard action='patch_shot' requires shotId, id, or 1-based index");
}

/**
 * Patch a single shot in storyboard.json by shotId/id or 1-based index and persist atomically.
 */
export function patchStoryboardShot({
  store,
  cwd,
  sessionId,
  seriesId = null,
  videoId = null,
  shotId = null,
  id = null,
  index = null,
  patch,
  normalizeShots,
  renderStoryboardMarkdown,
  startMs = Date.now()
}) {
  if (!isPlainObject(patch) || Object.keys(patch).length === 0) {
    throw new TypeError("vct_storyboard action='patch_shot' requires a non-empty patch object");
  }
  for (const key of Object.keys(patch)) {
    if (!PATCHABLE_SHOT_FIELDS.has(key)) {
      throw new TypeError(`Unsupported storyboard shot patch field "${key}"`);
    }
    if ((key === "id" || key === "shotId") && (typeof patch[key] !== "string" || !patch[key].trim())) {
      throw new TypeError(`vct_storyboard patch.${key} must be a non-empty string`);
    }
  }

  const ctx = resolveToolVideoContext(store, cwd, { seriesId, videoId, initialize: true });
  const jsonPath = ctx.paths.storyboardPath;
  const mdPath = path.join(ctx.paths.videoDir, "STORYBOARD.md");
  if (!fs.existsSync(jsonPath)) {
    throw new Error(`No storyboard.json found for video "${ctx.videoId}" at ${jsonPath}`);
  }
  const existing = readJsonObjectStrict(jsonPath, "storyboard");
  if (!Array.isArray(existing.shots) || existing.shots.length === 0) {
    throw new Error(`Storyboard at ${jsonPath} contains no shots to patch`);
  }

  const targetIdx = resolveTargetShotIndex(existing.shots, { shotId, id, index });
  const nextRawShots = existing.shots.map((shot, idx) =>
    idx === targetIdx ? { ...shot, ...patch } : shot
  );
  const normalizedShots = normalizeShots(nextRawShots);
  const now = new Date().toISOString();
  const storyboard = {
    ...existing,
    updatedAt: now,
    totalDurationSec: Math.round(normalizedShots.reduce((acc, s) => acc + s.durationSec, 0) * 100) / 100,
    shots: normalizedShots
  };

  fs.mkdirSync(ctx.paths.videoDir, { recursive: true });
  writeFileAtomic(jsonPath, JSON.stringify(storyboard, null, 2) + "\n");
  writeFileAtomic(mdPath, renderStoryboardMarkdown(storyboard));

  const ptr = typeof store.readWorkspacePointer === "function" ? store.readWorkspacePointer(cwd) : null;
  if (!ptr || (ptr.activeSeriesId === ctx.seriesId && ptr.activeVideoId === ctx.videoId)) {
    store.upsertProject({ worktree: cwd, lastStoryboardAt: now });
  }
  store.recordJob({
    sessionId,
    worktree: cwd,
    seriesId: ctx.seriesId,
    videoId: ctx.videoId,
    tool: "vct_storyboard",
    status: "ok",
    outputPath: jsonPath,
    durationMs: Date.now() - startMs,
    metadata: { action: "patch_shot", targetIndex: targetIdx + 1, shotCount: normalizedShots.length }
  });

  return {
    action: "patch_shot",
    seriesId: ctx.seriesId,
    videoId: ctx.videoId,
    jsonPath,
    mdPath,
    shot: normalizedShots[targetIdx],
    storyboard
  };
}

function validateQaArgs({
  mode,
  includePreflight,
  asyncMode,
  requireAudio,
  expectedResolution,
  minDurationSec,
  maxDurationSec,
  targetLufs,
  lufsTolerance,
  maxTruePeakDb
}) {
  if (mode !== "full" && mode !== "preflight") {
    throw new TypeError(`vct_qa mode must be "full" or "preflight" (received "${String(mode)}")`);
  }
  if (typeof includePreflight !== "boolean") {
    throw new TypeError("vct_qa includePreflight must be a boolean");
  }
  if (asyncMode !== undefined && asyncMode !== null && typeof asyncMode !== "boolean") {
    throw new TypeError("vct_qa async must be a boolean");
  }
  if (requireAudio !== undefined && requireAudio !== null && typeof requireAudio !== "boolean") {
    throw new TypeError("vct_qa requireAudio must be a boolean");
  }
  if (expectedResolution !== null && expectedResolution !== undefined) {
    if (typeof expectedResolution !== "string" || !expectedResolution.trim()) {
      throw new TypeError("vct_qa expectedResolution must be a non-empty WxH string");
    }
    const match = RESOLUTION_RE.exec(expectedResolution.trim().toLowerCase());
    if (!match) {
      throw new TypeError(`vct_qa expectedResolution "${expectedResolution}" must match WxH format (e.g. 1920x1080)`);
    }
    const w = Number.parseInt(match[1], 10);
    const h = Number.parseInt(match[2], 10);
    if (w < RESOLUTION_MIN || h < RESOLUTION_MIN || w > RESOLUTION_MAX || h > RESOLUTION_MAX) {
      throw new TypeError(`vct_qa expectedResolution "${expectedResolution}" dimensions must be within ${RESOLUTION_MIN}..${RESOLUTION_MAX}`);
    }
  }
  if (targetLufs !== null && targetLufs !== undefined) {
    if (typeof targetLufs !== "number" || !Number.isFinite(targetLufs) || targetLufs < -60 || targetLufs > 0) {
      throw new TypeError("vct_qa targetLufs must be a finite number between -60 and 0");
    }
  }
  if (typeof lufsTolerance !== "number" || !Number.isFinite(lufsTolerance) || lufsTolerance < 0) {
    throw new TypeError("vct_qa lufsTolerance must be a non-negative finite number");
  }
  if (typeof maxTruePeakDb !== "number" || !Number.isFinite(maxTruePeakDb) || maxTruePeakDb < -60 || maxTruePeakDb > 0) {
    throw new TypeError("vct_qa maxTruePeakDb must be a finite number between -60 and 0");
  }
  if (minDurationSec !== null && minDurationSec !== undefined) {
    if (typeof minDurationSec !== "number" || !Number.isFinite(minDurationSec) || minDurationSec <= 0) {
      throw new TypeError("vct_qa minDurationSec must be a positive finite number");
    }
  }
  if (maxDurationSec !== null && maxDurationSec !== undefined) {
    if (typeof maxDurationSec !== "number" || !Number.isFinite(maxDurationSec) || maxDurationSec <= 0) {
      throw new TypeError("vct_qa maxDurationSec must be a positive finite number");
    }
  }
  if (
    minDurationSec !== null && minDurationSec !== undefined &&
    maxDurationSec !== null && maxDurationSec !== undefined &&
    minDurationSec > maxDurationSec
  ) {
    throw new TypeError("vct_qa minDurationSec cannot exceed maxDurationSec");
  }
}

/**
 * Execute vct_qa using EBU R128 media QA (lib/qa-media.js), optional preflight checks, and sample frame extraction.
 */
export async function runVctQa({
  store,
  cwd,
  sessionId,
  videoPath,
  seriesId = null,
  videoId = null,
  sampleCount,
  mode = "full",
  includePreflight = false,
  expectedResolution = null,
  minDurationSec = null,
  maxDurationSec = null,
  targetLufs = null,
  lufsTolerance = 1.5,
  maxTruePeakDb = -1.0,
  requireAudio = true,
  async: asyncMode = false,
  binaryRunner
}) {
  validateQaArgs({
    mode,
    includePreflight,
    asyncMode,
    requireAudio,
    expectedResolution,
    minDurationSec,
    maxDurationSec,
    targetLufs,
    lufsTolerance,
    maxTruePeakDb
  });
  const start = Date.now();
  const config = store.getConfig(cwd);
  const ctx = resolveToolVideoContext(store, cwd, { seriesId, videoId, initialize: true });

  const resolvedAction = mode === "preflight" ? "preflight" : "qa";
  if (asyncMode === true) {
    return enqueueAsyncToolJob({
      cwd,
      sessionId,
      seriesId: ctx.seriesId,
      videoId: ctx.videoId,
      tool: "vct_qa",
      engine: mode === "preflight" ? "preflight" : "ffmpeg",
      inputPath: videoPath || null,
      args: {
        action: resolvedAction,
        videoPath, seriesId: ctx.seriesId, videoId: ctx.videoId, sampleCount, mode, includePreflight,
        expectedResolution, minDurationSec, maxDurationSec, targetLufs, lufsTolerance, maxTruePeakDb,
        requireAudio, async: false
      },
      estimatedSec: mode === "preflight" ? 5 : 25,
      store
    });
  }

  const profileFormat = ctx.profile?.format || null;
  const effMaxDur = maxDurationSec ?? profileFormat?.maxDurationSec ?? null;

  if (mode === "preflight") {
    const resolvedEntry = typeof videoPath === "string" && videoPath.trim()
      ? resolveMediaFileWithSourceRefs(cwd, videoPath, ctx.video)
      : null;
    const preflight = runPreflight({
      cwd,
      seriesId: ctx.seriesId,
      videoId: ctx.videoId,
      entry: resolvedEntry && fs.existsSync(resolvedEntry) ? resolvedEntry : null,
      maxDurationSec: effMaxDur
    });
    store.recordJob({
      sessionId,
      worktree: cwd,
      seriesId: ctx.seriesId,
      videoId: ctx.videoId,
      tool: "vct_qa",
      engine: "preflight",
      status: preflight.passed ? (preflight.warnings.length === 0 ? "ok" : "warn") : "error",
      inputPath: resolvedEntry,
      durationMs: Date.now() - start,
      metadata: { mode, errors: preflight.errors, warnings: preflight.warnings }
    });
    return {
      action: "preflight",
      mode,
      seriesId: ctx.seriesId,
      videoId: ctx.videoId,
      preflight,
      errors: preflight.errors,
      warnings: preflight.warnings,
      framePaths: [],
      passed: preflight.passed && preflight.warnings.length === 0
    };
  }

  const count = resolveQaSampleCount(sampleCount);
  if (typeof videoPath !== "string" || !videoPath.trim()) {
    throw new TypeError('vct_qa mode="full" requires a non-empty videoPath');
  }
  const resolvedVideo = resolveMediaFileWithSourceRefs(cwd, videoPath, ctx.video);
  const probe = await probeMediaFile(resolvedVideo, cwd, config, binaryRunner);
  const effRes = expectedResolution ?? profileFormat?.resolution ?? null;
  const effTargetLufs = targetLufs ?? profileFormat?.targetLufs ?? -14;

  const mediaQa = await runMediaQa({
    videoPath: probe.filePath,
    expectedResolution: effRes,
    minDurationSec,
    maxDurationSec: effMaxDur,
    targetLufs: effTargetLufs,
    lufsTolerance,
    maxTruePeakDb,
    requireAudio,
    config,
    cwd,
    binaryRunner
  });

  const errors = [...mediaQa.errors];
  const warnings = [...mediaQa.warnings];
  if (config.requireBrandSystem && !ctx.baseEntry) {
    warnings.push("Profile gate failed: requireBrandSystem is enabled, but no workspace profile (.vct/profile.json) is configured (run vct_brand before delivery).");
  }
  if (profileFormat?.fps && probe.video?.fps && Math.abs(probe.video.fps - profileFormat.fps) > 0.5) {
    warnings.push(`FPS mismatch: video is ${probe.video.fps} fps, profile format expects ${profileFormat.fps} fps.`);
  }
  if (!fs.existsSync(ctx.paths.storyboardPath)) {
    warnings.push(`No storyboard found for video "${ctx.videoId}" yet (run vct_storyboard before final delivery).`);
  }

  let preflight = null;
  if (includePreflight) {
    preflight = runPreflight({
      cwd,
      seriesId: ctx.seriesId,
      videoId: ctx.videoId,
      entry: probe.filePath,
      maxDurationSec: effMaxDur
    });
    errors.push(...preflight.errors);
    warnings.push(...preflight.warnings);
  }

  const { ffmpegPath } = resolveMediaBinaries(config, process.env);
  const ffmpegBin = config.ffmpegPath || ffmpegPath || "ffmpeg";
  const childEnv = buildMediaChildEnv(config, process.env);
  const qaDir = ctx.paths.qaFramesDir;
  cleanStaleQaFrames(qaDir);
  const framePaths = [];
  if (count > 0 && probe.video && probe.durationSeconds && probe.durationSeconds > 0) {
    fs.mkdirSync(qaDir, { recursive: true });
    for (let i = 0; i < count; i += 1) {
      const ts = ((i + 0.5) / count) * probe.durationSeconds;
      const frameFile = path.join(qaDir, `qa_frame_${i + 1}.png`);
      await binaryRunner(ffmpegBin, ["-y", "-ss", ts.toFixed(2), "-i", probe.filePath, "-frames:v", "1", frameFile], {
        cwd, timeoutMs: 30000, env: childEnv
      });
      framePaths.push({ timestampSec: Math.round(ts * 100) / 100, path: frameFile });
    }
  }

  const passed = errors.length === 0 && warnings.length === 0;
  const loudness = {
    integratedLufs: mediaQa.metrics.integratedLufs,
    truePeakDb: mediaQa.metrics.truePeakDb,
    lra: mediaQa.metrics.lra,
    targetLufs: effTargetLufs,
    lufsTolerance,
    maxTruePeakDb
  };

  store.recordJob({
    sessionId,
    worktree: cwd,
    seriesId: ctx.seriesId,
    videoId: ctx.videoId,
    tool: "vct_qa",
    engine: "ffmpeg",
    status: errors.length > 0 ? "error" : warnings.length === 0 ? "ok" : "warn",
    inputPath: probe.filePath,
    durationMs: Date.now() - start,
    metadata: { mode, errors, warnings, loudness, frameCount: framePaths.length }
  });

  return {
    action: "qa",
    mode,
    seriesId: ctx.seriesId,
    videoId: ctx.videoId,
    probe,
    metrics: mediaQa.metrics,
    loudness,
    framePaths,
    errors,
    warnings,
    ...(preflight ? { preflight } : {}),
    mediaQaPassed: mediaQa.passed,
    passed
  };
}
