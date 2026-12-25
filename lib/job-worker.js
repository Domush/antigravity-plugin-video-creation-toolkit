import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { LibraryConflictError, resolveActiveVideoPaths, writeFileAtomic } from "./library-paths.js";
import { VctStore } from "./store.js";
import { resolveRealContainedPath } from "./theme-css-guard.js";
import { ttsDaemon } from "./tts-daemon.js";

const WORKER_SCRIPT_PATH = fileURLToPath(import.meta.url);
const HEARTBEAT_INTERVAL_MS = 5000;
const BASE64_PAYLOAD_RE = /^[A-Za-z0-9+/]+={0,2}$/;

function sanitizeArgsForMetadata(args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) {
    return {};
  }
  const summary = {};
  for (const [key, val] of Object.entries(args)) {
    if (key === "async") continue;
    if (typeof val === "string" && val.length > 240) {
      summary[key] = `${val.slice(0, 240)}... (${val.length} chars)`;
    } else if (Array.isArray(val) && val.length > 20) {
      summary[key] = `[Array(${val.length})]`;
    } else {
      summary[key] = val;
    }
  }
  return summary;
}

function summarizeWorkerResult(tool, result) {
  if (!result || typeof result !== "object") {
    return { ok: true, tool };
  }
  const summary = {
    action: result.action || result.mode || null,
    engine: result.engine || null,
    warningsCount: Array.isArray(result.warnings) ? result.warnings.length : 0
  };
  if (Array.isArray(result.warnings) && result.warnings.length > 0) {
    summary.warnings = result.warnings.slice(0, 10);
  }
  if (typeof result.totalDurationSec === "number") {
    summary.totalDurationSec = result.totalDurationSec;
  }
  if (typeof result.shotCount === "number") {
    summary.shotCount = result.shotCount;
  }
  if (typeof result.synthesizedCount === "number") {
    summary.synthesizedCount = result.synthesizedCount;
  }
  if (typeof result.passed === "boolean") {
    summary.passed = result.passed;
  }
  return summary;
}

function extractResultOutputPath(result) {
  if (!result || typeof result !== "object") return null;
  const candidates = [
    result.outPath,
    result.voiceoverPath,
    result.sheetPath,
    result.stillsDir,
    result.savedPath,
    result.profilePath,
    result.artifacts?.cutsJson,
    result.artifactPath,
    result.video?.contactSheetPath,
    result.video?.videoPath
  ];
  return candidates.find((c) => typeof c === "string" && c.trim().length > 0) || null;
}

/**
 * Enqueue a long-running vct_* tool call in a detached Node worker process and return job metadata immediately.
 */
export function enqueueAsyncToolJob({
  cwd,
  sessionId = "default",
  seriesId = null,
  videoId = null,
  tool,
  engine = null,
  inputPath = null,
  args = {},
  estimatedSec = null,
  store,
  spawnFn = spawn,
  workerScriptPath = WORKER_SCRIPT_PATH
} = {}) {
  if (typeof cwd !== "string" || !cwd.trim()) {
    throw new TypeError("enqueueAsyncToolJob requires a non-empty cwd string");
  }
  if (typeof tool !== "string" || !tool.trim()) {
    throw new TypeError("enqueueAsyncToolJob requires a non-empty tool name");
  }
  if (!store || typeof store.createJob !== "function" || typeof store.updateJob !== "function") {
    throw new TypeError("enqueueAsyncToolJob requires a VctStore instance with createJob and updateJob");
  }
  if (estimatedSec !== null && estimatedSec !== undefined) {
    if (typeof estimatedSec !== "number" || !Number.isFinite(estimatedSec) || estimatedSec < 0) {
      throw new TypeError("enqueueAsyncToolJob estimatedSec must be a non-negative finite number or null");
    }
  }

  const resolvedCwd = path.resolve(cwd.trim());
  if (typeof store.ensureLibraryInitialized === "function") {
    store.ensureLibraryInitialized(resolvedCwd);
  }
  const argSeriesId = seriesId ?? (args && typeof args === "object" ? args.seriesId : null) ?? null;
  const argVideoId = videoId ?? (args && typeof args === "object" ? args.videoId : null) ?? null;
  let scopedVideo = null;
  if (argVideoId && typeof store.getVideo === "function") {
    try {
      scopedVideo = store.getVideo(resolvedCwd, argVideoId);
    } catch (err) {
      if (err?.code !== "VIDEO_NOT_FOUND") throw err;
    }
  }
  if (scopedVideo && argSeriesId !== null && argSeriesId !== scopedVideo.seriesId) {
    throw new LibraryConflictError(
      `Video "${scopedVideo.id}" belongs to series "${scopedVideo.seriesId}", not "${argSeriesId}"`,
      { code: "VIDEO_SERIES_MISMATCH" }
    );
  }
  const resolvedPaths = resolveActiveVideoPaths(resolvedCwd, {
    seriesId: scopedVideo?.seriesId ?? argSeriesId,
    videoId: scopedVideo?.id ?? argVideoId
  });
  const logsDir = resolvedPaths.logsDir;
  fs.mkdirSync(logsDir, { recursive: true });

  const ts = Date.now();
  const rand = crypto.randomBytes(4).toString("hex");
  const logPath = path.join(logsDir, `job_${ts}_${rand}.log`);
  const payloadPath = path.join(logsDir, `job_${ts}_${rand}.payload.json`);

  const jobId = store.createJob({
    sessionId: sessionId || "default",
    worktree: resolvedCwd,
    seriesId: resolvedPaths.seriesId,
    videoId: resolvedPaths.videoId,
    tool: tool.trim(),
    engine: engine ? String(engine) : null,
    inputPath: inputPath ? String(inputPath) : null,
    status: "running",
    stage: "queued",
    progressPct: 0,
    logPath,
    metadata: {
      args: sanitizeArgsForMetadata(args),
      estimatedSec: estimatedSec ?? null
    }
  });

  const cleanArgs = args && typeof args === "object" && !Array.isArray(args)
    ? { ...args, seriesId: args.seriesId ?? resolvedPaths.seriesId, videoId: args.videoId ?? resolvedPaths.videoId, async: false }
    : { seriesId: resolvedPaths.seriesId, videoId: resolvedPaths.videoId, async: false };
  writeFileAtomic(
    payloadPath,
    JSON.stringify({
      jobId,
      cwd: resolvedCwd,
      sessionId: sessionId || "default",
      seriesId: resolvedPaths.seriesId,
      videoId: resolvedPaths.videoId,
      tool: tool.trim(),
      args: cleanArgs
    }) + "\n"
  );

  let logFd = null;
  let child = null;
  try {
    logFd = fs.openSync(logPath, "a");
    child = spawnFn(
      process.execPath,
      [
        workerScriptPath,
        "--job-id",
        String(jobId),
        "--cwd",
        resolvedCwd,
        "--tool",
        tool.trim(),
        "--payload",
        payloadPath
      ],
      {
        cwd: resolvedCwd,
        detached: true,
        windowsHide: true,
        stdio: ["ignore", logFd, logFd],
        env: process.env
      }
    );
    if (typeof child.unref === "function") {
      child.unref();
    }
  } catch (err) {
    if (fs.existsSync(payloadPath)) {
      try { fs.rmSync(payloadPath, { force: true }); } catch (cleanErr) {
        process.stderr.write(`[vct-worker] Failed to remove payload ${payloadPath}: ${cleanErr?.message || String(cleanErr)}\n`);
      }
    }
    store.updateJob(jobId, {
      status: "error",
      stage: "spawn_failed",
      metadata: { args: sanitizeArgsForMetadata(args), estimatedSec: estimatedSec ?? null, error: err?.message || String(err) }
    });
    throw err;
  } finally {
    if (logFd !== null) {
      try { fs.closeSync(logFd); } catch (closeErr) {
        process.stderr.write(`[vct-worker] Failed to close log fd for job #${jobId}: ${closeErr?.message || String(closeErr)}\n`);
      }
    }
  }

  const pid = Number.isInteger(child?.pid) && child.pid > 0 ? child.pid : null;
  store.updateJob(jobId, { pid });

  return {
    async: true,
    jobId,
    seriesId: resolvedPaths.seriesId,
    videoId: resolvedPaths.videoId,
    status: "running",
    pid,
    logPath,
    estimatedSec: estimatedSec ?? null,
    pollTool: "vct_status"
  };
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--job-id" && i + 1 < argv.length) {
      opts.jobId = Number.parseInt(argv[++i], 10);
    } else if (token === "--cwd" && i + 1 < argv.length) {
      opts.cwd = argv[++i];
    } else if (token === "--tool" && i + 1 < argv.length) {
      opts.tool = argv[++i];
    } else if (token === "--payload" && i + 1 < argv.length) {
      opts.payload = argv[++i];
    }
  }
  return opts;
}

function readExistingJobMetadata(db, jobId, logFn) {
  const row = db.prepare("SELECT metadata_json FROM jobs WHERE id = ?").get(jobId);
  if (!row || typeof row.metadata_json !== "string" || !row.metadata_json.trim()) return {};
  try {
    const parsed = JSON.parse(row.metadata_json);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (err) {
    logFn(`Failed to parse existing metadata_json: ${err?.message || String(err)}`);
    return {};
  }
}

function loadWorkerPayload(payloadArg, cwd) {
  if (typeof payloadArg !== "string" || !payloadArg.trim()) {
    return { parsed: { args: {} }, payloadFile: null };
  }
  const trimmed = payloadArg.trim();
  const isFileLike = /[\\/]/.test(trimmed) || trimmed.endsWith(".json");
  const candidatePath = path.isAbsolute(trimmed) ? trimmed : path.resolve(cwd, trimmed);
  if (isFileLike || fs.existsSync(candidatePath)) {
    const safePath = resolveRealContainedPath(cwd, candidatePath, { rejectSymlinkTarget: true, label: "worker payload file" });
    if (!fs.existsSync(safePath)) throw new Error(`Worker payload file not found: ${safePath}`);
    return { parsed: JSON.parse(fs.readFileSync(safePath, "utf8")), payloadFile: safePath };
  }
  if (trimmed.length % 4 !== 0 || !BASE64_PAYLOAD_RE.test(trimmed)) {
    throw new TypeError("Invalid --payload argument: expected an existing workspace JSON file or canonical base64 JSON object");
  }
  const parsed = JSON.parse(Buffer.from(trimmed, "base64").toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("Decoded base64 worker payload must be a JSON object");
  }
  return { parsed, payloadFile: null };
}

function createWorkerStoreProxy(realStore, jobId, captureRef, logFn) {
  return new Proxy(realStore, {
    get(target, prop) {
      if (prop === "recordJob") {
        return (jobData = {}) => {
          captureRef.record = jobData;
          const mergedMeta = jobData.metadata && typeof jobData.metadata === "object"
            ? { ...readExistingJobMetadata(target.db, jobId, logFn), ...jobData.metadata }
            : undefined;
          target.updateJob(jobId, {
            engine: jobData.engine ?? undefined,
            outputPath: jobData.outputPath ?? undefined,
            seriesId: jobData.seriesId ?? undefined,
            videoId: jobData.videoId ?? undefined,
            metadata: mergedMeta
          });
          return jobId;
        };
      }
      const val = target[prop];
      return typeof val === "function" ? val.bind(target) : val;
    }
  });
}

/**
 * Execute a queued background job inside the detached worker CLI process.
 */
export async function runWorkerCli(argv = process.argv.slice(2)) {
  const startMs = Date.now();
  const { jobId, cwd, tool, payload: payloadArg } = parseCliArgs(argv);
  if (!Number.isSafeInteger(jobId) || jobId <= 0) {
    throw new Error(`Invalid or missing --job-id (${jobId})`);
  }
  if (typeof cwd !== "string" || !cwd.trim()) {
    throw new Error("Missing required --cwd argument");
  }
  if (typeof tool !== "string" || !tool.trim()) {
    throw new Error("Missing required --tool argument");
  }

  const resolvedCwd = path.resolve(cwd.trim());
  const { parsed: payloadData, payloadFile } = loadWorkerPayload(payloadArg, resolvedCwd);
  const sessionId = typeof payloadData?.sessionId === "string" && payloadData.sessionId.trim()
    ? payloadData.sessionId.trim()
    : "worker";
  const toolArgs = payloadData?.args && typeof payloadData.args === "object"
    ? {
        ...payloadData.args,
        ...(payloadData.seriesId && payloadData.args.seriesId === undefined ? { seriesId: payloadData.seriesId } : {}),
        ...(payloadData.videoId && payloadData.args.videoId === undefined ? { videoId: payloadData.videoId } : {}),
        async: false
      }
    : { async: false };

  const store = new VctStore({ cwd: resolvedCwd, env: process.env });
  const captureRef = { record: null };
  let heartbeatTimer = null;

  const logLine = (msg) => {
    process.stdout.write(`[${new Date().toISOString()}] [job:${jobId}] ${msg}\n`);
  };

  try {
    logLine(`Starting ${tool} pid=${process.pid} cwd=${resolvedCwd}`);
    store.updateJob(jobId, {
      status: "running",
      stage: "initializing",
      progressPct: 5,
      pid: process.pid,
      heartbeatAt: new Date().toISOString()
    });

    heartbeatTimer = setInterval(() => {
      if (store._closed) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
        return;
      }
      try {
        const current = store.db.prepare("SELECT status FROM jobs WHERE id = ?").get(jobId);
        if (!current || current.status !== "running") {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
          return;
        }
        const nowIso = new Date().toISOString();
        store.updateJob(jobId, { heartbeatAt: nowIso });
        logLine("heartbeat");
      } catch (err) {
        const msg = err?.message || String(err);
        if (/busy|locked/i.test(msg) || (err?.code === "ERR_SQLITE_ERROR" && /busy|lock/i.test(msg))) {
          return;
        }
        logLine(`Heartbeat error: ${msg}`);
        if (store._closed || /closed|not open/i.test(msg)) {
          clearInterval(heartbeatTimer);
          heartbeatTimer = null;
        }
      }
    }, HEARTBEAT_INTERVAL_MS);
    if (typeof heartbeatTimer.unref === "function") {
      heartbeatTimer.unref();
    }

    const { createTools } = await import("./tools.js");
    const workerStore = createWorkerStoreProxy(store, jobId, captureRef, logLine);
    const tools = createTools({
      store: workerStore,
      getCwd: () => resolvedCwd,
      getSessionId: () => sessionId,
      env: process.env,
      ttsDaemon
    });

    if (!Object.hasOwn(tools, tool) || typeof tools[tool] !== "function") {
      throw new Error(`Unknown tool "${tool}" in async job worker`);
    }

    store.updateJob(jobId, { stage: "running", progressPct: 15 });
    const result = await tools[tool](toolArgs);
    const durationMs = Date.now() - startMs;
    const warnings = Array.isArray(result?.warnings) ? result.warnings : [];
    const finalStatus = captureRef.record?.status || (warnings.length > 0 ? "warn" : "ok");
    const finalEngine = captureRef.record?.engine ?? result?.engine ?? null;
    const finalOutput = captureRef.record?.outputPath ?? extractResultOutputPath(result);
    const finalMetadata = {
      ...readExistingJobMetadata(store.db, jobId, logLine),
      ...(captureRef.record?.metadata && typeof captureRef.record.metadata === "object" ? captureRef.record.metadata : {}),
      resultSummary: summarizeWorkerResult(tool, result)
    };

    const currentBeforeComplete = store.db.prepare("SELECT status FROM jobs WHERE id = ?").get(jobId);
    if (!currentBeforeComplete || currentBeforeComplete.status !== "cancelled") {
      store.updateJob(jobId, {
        status: finalStatus,
        stage: "completed",
        progressPct: 100,
        engine: finalEngine,
        outputPath: finalOutput,
        durationMs,
        heartbeatAt: new Date().toISOString(),
        metadata: finalMetadata
      });
      logLine(`Completed status=${finalStatus} durationMs=${durationMs}`);
    } else {
      logLine(`Skipped completion update because job #${jobId} is already cancelled`);
    }
  } catch (err) {
    const durationMs = Date.now() - startMs;
    const errMessage = err?.message || String(err);
    logLine(`Failed: ${err?.stack || errMessage}`);
    const current = store.db.prepare("SELECT status FROM jobs WHERE id = ?").get(jobId);
    if (!current || current.status !== "cancelled") {
      store.updateJob(jobId, {
        status: "error",
        stage: "failed",
        durationMs,
        heartbeatAt: new Date().toISOString(),
        metadata: { ...readExistingJobMetadata(store.db, jobId, logLine), error: errMessage }
      });
    }
    process.exitCode = 1;
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (payloadFile && fs.existsSync(payloadFile)) {
      try { fs.rmSync(payloadFile, { force: true }); } catch (cleanErr) {
        logLine(`Failed to remove payload ${payloadFile}: ${cleanErr?.message || String(cleanErr)}`);
      }
    }
    try {
      await ttsDaemon.stopServer();
    } catch (stopErr) {
      logLine(`ttsDaemon.stopServer failed; falling back to killSync: ${stopErr?.message || String(stopErr)}`);
      ttsDaemon.killSync();
    }
    store.close();
  }
}

const isMain = Boolean(
  process.argv[1] &&
    path.resolve(WORKER_SCRIPT_PATH).toLowerCase() === path.resolve(process.argv[1]).toLowerCase()
);

if (isMain) {
  runWorkerCli().catch((err) => {
    process.stderr.write(`[vct-worker] Fatal error: ${err?.stack || err?.message || String(err)}\n`);
    process.exitCode = 1;
  });
}
