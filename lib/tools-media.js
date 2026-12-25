import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { findBrowserBinary } from "./doctor.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { writeFileAtomic } from "./library-paths.js";
import {
  buildMediaChildEnv,
  DEFAULT_LONG_TIMEOUT_MS,
  probeMediaFile,
  resolveMediaBinaries,
  runNodeScriptJson
} from "./media.js";
import { resolveProfileViewport } from "./render-resolution.js";
import { resolveMediaFileWithSourceRefs, resolveToolVideoContext } from "./video-context.js";

function renderStoryboardMarkdown(storyboard) {
  const lines = [
    "# Video Storyboard",
    "",
    `- **Updated:** ${storyboard.updatedAt}`,
    `- **Shot Count:** ${storyboard.shots.length}`,
    ""
  ];
  for (let i = 0; i < storyboard.shots.length; i += 1) {
    const shot = storyboard.shots[i];
    lines.push(
      `## Shot ${i + 1}: ${shot.title}`,
      `- **Duration:** ${shot.durationSec}s`,
      `- **Kind:** ${shot.kind || "scene"}`,
      ...(shot.notes ? [`- **Notes:** ${shot.notes}`] : []),
      ""
    );
  }
  return lines.join("\n");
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
  if (sampleCount === undefined || sampleCount === null) {
    return 4;
  }
  if (typeof sampleCount !== "number" || !Number.isSafeInteger(sampleCount) || sampleCount < 0) {
    throw new TypeError("vct_qa sampleCount must be a non-negative integer");
  }
  return Math.min(12, sampleCount);
}

function resolvePositiveIntOption(value, name, min, max) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`vct_storyboard ${name} must be a positive integer`);
  }
  return Math.max(min, Math.min(max, value));
}

function resolvePositiveNumberOption(value, name, min) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    throw new TypeError(`vct_storyboard ${name} must be a positive number`);
  }
  return Math.max(min, value);
}

export function normalizeShots(shots) {
  return shots.map((s, idx) => {
    if (!s || typeof s !== "object" || typeof s.title !== "string" || !s.title.trim()) {
      throw new TypeError(`Shot #${idx + 1} must include a non-empty title`);
    }
    if (
      s.durationSec !== undefined &&
      (typeof s.durationSec !== "number" || !Number.isFinite(s.durationSec) || s.durationSec <= 0)
    ) {
      throw new TypeError(`Shot #${idx + 1} durationSec must be a positive number`);
    }
    if (s.segmentId !== undefined && s.segmentId !== null) {
      if (typeof s.segmentId !== "string" || !s.segmentId.trim()) {
        throw new TypeError(`Shot #${idx + 1} segmentId must be a non-empty string`);
      }
    }
    const dur = s.durationSec ?? 3;
    const normalized = {
      index: idx + 1,
      title: s.title.trim(),
      durationSec: Math.round(dur * 100) / 100,
      kind: typeof s.kind === "string" && s.kind.trim() ? s.kind.trim() : "scene",
      notes: typeof s.notes === "string" ? s.notes.trim() : ""
    };
    if (typeof s.segmentId === "string" && s.segmentId.trim()) {
      normalized.segmentId = s.segmentId.trim();
    }
    for (const optField of ["sourcePath", "videoPath", "htmlPath", "url", "imagePath"]) {
      if (typeof s[optField] === "string" && s[optField].trim()) {
        normalized[optField] = s[optField].trim();
      }
    }
    if (s.timestampSec !== undefined && s.timestampSec !== null) {
      if (typeof s.timestampSec !== "number" || !Number.isFinite(s.timestampSec) || s.timestampSec < 0) {
        throw new TypeError(`Shot #${idx + 1} timestampSec must be a non-negative finite number`);
      }
      normalized.timestampSec = Math.round(s.timestampSec * 100) / 100;
    }
    return normalized;
  });
}

/**
 * Normalize and persist storyboard shots to the target video's storyboard.json, STORYBOARD.md, and SQLite.
 */
export function saveStoryboardShots({ store, cwd, sessionId, seriesId = null, videoId = null, shots, tool = "vct_storyboard", startMs = Date.now() }) {
  if (!Array.isArray(shots) || shots.length === 0) {
    throw new TypeError(`${tool} requires a non-empty shots array`);
  }
  const ctx = resolveToolVideoContext(store, cwd, { seriesId, videoId, initialize: true });
  const videoDir = ctx.paths.videoDir;
  const jsonPath = ctx.paths.storyboardPath;
  const mdPath = path.join(videoDir, "STORYBOARD.md");
  const normalizedShots = normalizeShots(shots);
  const now = new Date().toISOString();
  const storyboard = {
    updatedAt: now,
    totalDurationSec: Math.round(normalizedShots.reduce((acc, s) => acc + s.durationSec, 0) * 100) / 100,
    shots: normalizedShots
  };

  fs.mkdirSync(videoDir, { recursive: true });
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
    tool,
    status: "ok",
    outputPath: jsonPath,
    durationMs: Date.now() - startMs,
    metadata: { shotCount: normalizedShots.length }
  });

  return { seriesId: ctx.seriesId, videoId: ctx.videoId, jsonPath, mdPath, storyboard };
}



function findWorkspacePlaywrightModule(cwd) {
  const candidates = [
    path.join(path.resolve(cwd), "node_modules", "playwright", "index.mjs"),
    path.join(path.resolve(cwd), "node_modules", "playwright", "index.js")
  ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

/**
 * Create media inspection, storyboard, and visual/audio QA MCP tool handlers.
 */
export function createMediaTools({
  store,
  readStore = null,
  getCwd,
  getSessionId,
  binaryRunner,
  nodeRunner = null,
  browserFinder = findBrowserBinary
}) {
  const roStore = readStore || store;
  return {
    async vct_probe({ filePath, seriesId = null, videoId = null } = {}) {
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = roStore.getConfig(cwd);
      const ctx = resolveToolVideoContext(roStore, cwd, { seriesId, videoId, initialize: false });
      const resolvedFile = resolveMediaFileWithSourceRefs(cwd, filePath, ctx.video);
      const info = await probeMediaFile(resolvedFile, cwd, config, binaryRunner);
      roStore.recordJob({
        sessionId,
        worktree: cwd,
        seriesId: ctx.seriesId,
        videoId: ctx.videoId,
        tool: "vct_probe",
        engine: "ffprobe",
        status: "ok",
        inputPath: info.filePath,
        durationMs: Date.now() - start,
        metadata: { durationSeconds: info.durationSeconds, video: info.video, audio: info.audio }
      });
      return info;
    },

    async vct_storyboard({
      action = "get",
      seriesId = null,
      videoId = null,
      mode = "contact_sheet",
      shots = null,
      videoPath = "",
      intervalSeconds = 2,
      columns = 4,
      rows = 3,
      tileWidth = 320,
      async: asyncMode = false
    } = {}) {
      if (asyncMode !== undefined && asyncMode !== null && typeof asyncMode !== "boolean") {
        throw new TypeError("vct_storyboard async must be a boolean");
      }
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();

      if (action === "get") {
        const ctx = resolveToolVideoContext(roStore, cwd, { seriesId, videoId, initialize: false });
        const jsonPath = ctx.paths.storyboardPath;
        const mdPath = path.join(ctx.paths.videoDir, "STORYBOARD.md");
        if (!fs.existsSync(jsonPath)) {
          return { action, seriesId: ctx.seriesId, videoId: ctx.videoId, exists: false, storyboard: null };
        }
        const storyboard = readJsonObjectStrict(jsonPath, "storyboard");
        return { action, seriesId: ctx.seriesId, videoId: ctx.videoId, exists: true, jsonPath, mdPath, storyboard };
      }

      if (action === "save_shots") {
        if (!Array.isArray(shots) || shots.length === 0) {
          throw new TypeError("vct_storyboard action='save_shots' requires a non-empty shots array");
        }
        const saved = saveStoryboardShots({ store, cwd, sessionId, seriesId, videoId, shots, tool: "vct_storyboard", startMs: start });
        return { action, ...saved };
      }

      if (action === "contact_sheet") {
        const ctx = resolveToolVideoContext(store, cwd, { seriesId, videoId, initialize: true });
        const jsonPath = ctx.paths.storyboardPath;
        const stillsDir = ctx.paths.shotsDir;
        if (mode !== "contact_sheet" && mode !== "stills") {
          throw new TypeError(`vct_storyboard mode must be "contact_sheet" or "stills" (received "${String(mode)}")`);
        }
        const cols = resolvePositiveIntOption(columns, "columns", 1, 8);
        const rowCount = resolvePositiveIntOption(rows, "rows", 1, 8);
        const width = resolvePositiveIntOption(tileWidth, "tileWidth", 120, 640);
        const interval = resolvePositiveNumberOption(intervalSeconds, "intervalSeconds", 0.25);

        const config = store.getConfig(cwd);
        const ffmpegBin = config.ffmpegPath || null;
        fs.mkdirSync(stillsDir, { recursive: true });
        const sheetPath = mode === "contact_sheet" ? path.join(stillsDir, "storyboard_contact_sheet.png") : null;

        let resolvedVideo = null;
        let args;
        let inputForJob = null;

        if (typeof videoPath === "string" && videoPath.trim()) {
          resolvedVideo = resolveMediaFileWithSourceRefs(cwd, videoPath, ctx.video);
          if (!fs.existsSync(resolvedVideo)) {
            throw new Error(`Video file not found: ${resolvedVideo}`);
          }
          inputForJob = resolvedVideo;
          args = [
            "--video", resolvedVideo, "--mode", mode, "--stills-dir", stillsDir,
            "--interval", String(interval), "--columns", String(cols), "--rows", String(rowCount),
            "--tile-width", String(width),
            ...(ffmpegBin ? ["--ffmpeg", ffmpegBin] : []),
            ...(sheetPath ? ["--out", sheetPath] : [])
          ];
        } else {
          let shotsSourcePath = null;
          if (Array.isArray(shots) && shots.length > 0) {
            shotsSourcePath = path.join(stillsDir, "storyboard_render_shots.json");
            writeFileAtomic(shotsSourcePath, JSON.stringify({ shots: normalizeShots(shots) }, null, 2) + "\n");
          } else if (fs.existsSync(jsonPath)) {
            shotsSourcePath = jsonPath;
          } else {
            throw new TypeError("vct_storyboard action='contact_sheet' requires videoPath, a shots array, or an existing storyboard.json");
          }
          inputForJob = shotsSourcePath;
          const browserBin = browserFinder(config);
          const pwModule = findWorkspacePlaywrightModule(cwd);
          const viewportResolution = resolveProfileViewport(ctx.profile, config);
          args = [
            "--shots-json", shotsSourcePath, "--mode", mode, "--stills-dir", stillsDir,
            "--columns", String(cols), "--rows", String(rowCount), "--tile-width", String(width),
            ...(viewportResolution ? ["--viewport", viewportResolution] : []),
            ...(ffmpegBin ? ["--ffmpeg", ffmpegBin] : []),
            ...(browserBin ? ["--browser", browserBin] : []),
            ...(pwModule ? ["--playwright-module", pwModule] : []),
            ...(sheetPath ? ["--out", sheetPath] : [])
          ];
        }

        if (asyncMode === true) {
          return enqueueAsyncToolJob({
            cwd, sessionId, seriesId: ctx.seriesId, videoId: ctx.videoId,
            tool: "vct_storyboard", engine: resolvedVideo ? "ffmpeg" : "browser", inputPath: inputForJob,
            args: { action, seriesId: ctx.seriesId, videoId: ctx.videoId, mode, shots, videoPath, intervalSeconds: interval, columns: cols, rows: rowCount, tileWidth: width, async: false },
            estimatedSec: resolvedVideo ? 20 : 30, store
          });
        }

        const scriptResult = await runNodeScriptJson("tools/node/contact_sheet.mjs", args, {
          cwd, config, timeoutMs: DEFAULT_LONG_TIMEOUT_MS, nodeRunner, binaryRunner
        });

        const ptr = typeof store.readWorkspacePointer === "function" ? store.readWorkspacePointer(cwd) : null;
        if (!ptr || (ptr.activeSeriesId === ctx.seriesId && ptr.activeVideoId === ctx.videoId)) {
          store.upsertProject({ worktree: cwd, lastStoryboardAt: new Date().toISOString() });
        }
        store.recordJob({
          sessionId, worktree: cwd, seriesId: ctx.seriesId, videoId: ctx.videoId,
          tool: "vct_storyboard", engine: resolvedVideo ? "ffmpeg" : "browser", status: "ok",
          inputPath: inputForJob, outputPath: scriptResult.outPath || scriptResult.stillsDir || sheetPath || stillsDir,
          durationMs: Date.now() - start, metadata: { mode, shotCount: scriptResult.shotCount || 0 }
        });

        return {
          action, seriesId: ctx.seriesId, videoId: ctx.videoId, mode, videoPath: resolvedVideo,
          sheetPath: scriptResult.outPath ?? sheetPath, stillsDir: scriptResult.stillsDir || null,
          stillPaths: Array.isArray(scriptResult.stillPaths) ? scriptResult.stillPaths : [],
          shotCount: scriptResult.shotCount || 0, grid: `${cols}x${scriptResult.rows || rowCount}`, intervalSeconds: interval
        };
      }

      throw new Error(`Unsupported vct_storyboard action "${action}". Expected get, save_shots, or contact_sheet.`);
    },

    async vct_qa({ videoPath, seriesId = null, videoId = null, sampleCount } = {}) {
      const start = Date.now();
      const count = resolveQaSampleCount(sampleCount);
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);
      const ctx = resolveToolVideoContext(store, cwd, { seriesId, videoId, initialize: true });
      const resolvedVideo = resolveMediaFileWithSourceRefs(cwd, videoPath, ctx.video);
      const probe = await probeMediaFile(resolvedVideo, cwd, config, binaryRunner);
      const profileFormat = ctx.profile?.format || null;
      const warnings = [];
      if (config.requireBrandSystem && !ctx.baseEntry) {
        warnings.push("Profile gate failed: requireBrandSystem is enabled, but no workspace profile (.vct/profile.json) is configured (run vct_brand before delivery).");
      }
      if (profileFormat?.resolution && probe.video) {
        const actualRes = `${probe.video.width}x${probe.video.height}`;
        if (actualRes !== profileFormat.resolution) {
          warnings.push(`Resolution mismatch: video is ${actualRes}, profile format expects ${profileFormat.resolution}.`);
        }
      }
      if (profileFormat?.fps && probe.video?.fps && Math.abs(probe.video.fps - profileFormat.fps) > 0.5) {
        warnings.push(`FPS mismatch: video is ${probe.video.fps} fps, profile format expects ${profileFormat.fps} fps.`);
      }
      if (!fs.existsSync(ctx.paths.storyboardPath)) {
        warnings.push(`No storyboard found for video "${ctx.videoId}" yet (run vct_storyboard before final delivery).`);
      }

      const { ffmpegPath } = resolveMediaBinaries(config, process.env);
      const ffmpegBin = config.ffmpegPath || ffmpegPath || "ffmpeg";
      const childEnv = buildMediaChildEnv(config, process.env);
      let audioVolume = null;
      if (probe.audio) {
        const volRes = await binaryRunner(ffmpegBin, ["-i", probe.filePath, "-af", "volumedetect", "-vn", "-sn", "-dn", "-f", "null", "-"], { cwd, timeoutMs: 60000, env: childEnv });
        const stderr = volRes.stderr || "";
        const meanM = /mean_volume:\s*([-\d.]+)\s*dB/i.exec(stderr);
        const maxM = /max_volume:\s*([-\d.]+)\s*dB/i.exec(stderr);
        audioVolume = { meanDb: meanM ? Number.parseFloat(meanM[1]) : null, maxDb: maxM ? Number.parseFloat(maxM[1]) : null };
        if (audioVolume.meanDb !== null && audioVolume.meanDb < -30) {
          warnings.push(`Audio mean level is quiet (${audioVolume.meanDb} dB); consider normalizing dialogue.`);
        }
      }

      const qaDir = ctx.paths.qaFramesDir;
      cleanStaleQaFrames(qaDir);
      const framePaths = [];
      if (count > 0 && probe.video && probe.durationSeconds && probe.durationSeconds > 0) {
        fs.mkdirSync(qaDir, { recursive: true });
        for (let i = 0; i < count; i += 1) {
          const ts = ((i + 0.5) / count) * probe.durationSeconds;
          const frameFile = path.join(qaDir, `qa_frame_${i + 1}.png`);
          await binaryRunner(ffmpegBin, ["-y", "-ss", ts.toFixed(2), "-i", probe.filePath, "-frames:v", "1", frameFile], { cwd, timeoutMs: 30000, env: childEnv });
          framePaths.push({ timestampSec: Math.round(ts * 100) / 100, path: frameFile });
        }
      }

      store.recordJob({
        sessionId, worktree: cwd, seriesId: ctx.seriesId, videoId: ctx.videoId,
        tool: "vct_qa", engine: "ffmpeg", status: warnings.length === 0 ? "ok" : "warn",
        inputPath: probe.filePath, durationMs: Date.now() - start,
        metadata: { warnings, audioVolume, frameCount: framePaths.length }
      });

      return { seriesId: ctx.seriesId, videoId: ctx.videoId, probe, audioVolume, framePaths, warnings, passed: warnings.length === 0 };
    }
  };
}
