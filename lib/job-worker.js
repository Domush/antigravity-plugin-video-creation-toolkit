import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { VctStore } from "./store.js";
import { ttsDaemon } from "./tts-daemon.js";

const WORKER_SCRIPT_PATH = fileURLToPath(import.meta.url);
const HEARTBEAT_INTERVAL_MS = 5000;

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
  const logsDir = path.join(resolvedCwd, ".vct", "logs");
  fs.mkdirSync(logsDir, { recursive: true });

  const ts = Date.now();
  const rand = crypto.randomBytes(4).toString("hex");
  const logPath = path.join(logsDir, `job_${ts}_${rand}.log`);
  const payloadPath = path.join(logsDir, `job_${ts}_${rand}.payload.json`);

  const jobId = store.createJob({
    sessionId: sessionId || "default",
    worktree: resolvedCwd,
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

  const cleanArgs = args && typeof args === "object" && !Array.isArray(args) ? { ...args, async: false } : { async: false };
  fs.writeFileSync(
    payloadPath,
    JSON.stringify({ jobId, cwd: resolvedCwd, sessionId: sessionId || "default", tool: tool.trim(), args: cleanArgs }) + "\n",
    "utf8"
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
      try { fs.rmSync(payloadPath, { force: true }); } catch { /* ignore cleanup */ }
    }
    store.updateJob(jobId, {
      status: "error",
      stage: "spawn_failed",
      metadata: { error: err?.message || String(err) }
    });
    throw err;
  } finally {
    if (logFd !== null) {
      try { fs.closeSync(logFd); } catch { /* ignore close */ }
    }
  }

  const pid = Number.isInteger(child?.pid) && child.pid > 0 ? child.pid : null;
  store.updateJob(jobId, { pid });

  return {
    async: true,
    jobId,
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

function loadWorkerPayload(payloadArg) {
  if (typeof payloadArg !== "string" || !payloadArg.trim()) {
    return { parsed: { args: {} }, payloadFile: null };
  }
  const trimmed = payloadArg.trim();
  if (fs.existsSync(trimmed)) {
    const parsed = JSON.parse(fs.readFileSync(trimmed, "utf8"));
    return { parsed, payloadFile: trimmed };
  }
  const decoded = Buffer.from(trimmed, "base64").toString("utf8");
  return { parsed: JSON.parse(decoded), payloadFile: null };
}

function createWorkerStoreProxy(realStore, jobId, captureRef) {
  return new Proxy(realStore, {
    get(target, prop) {
      if (prop === "recordJob") {
        return (jobData = {}) => {
          captureRef.record = jobData;
          target.updateJob(jobId, {
            engine: jobData.engine ?? undefined,
            outputPath: jobData.outputPath ?? undefined,
            metadata: jobData.metadata ?? undefined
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
  const { parsed: payloadData, payloadFile } = loadWorkerPayload(payloadArg);
  const sessionId = typeof payloadData?.sessionId === "string" && payloadData.sessionId.trim()
    ? payloadData.sessionId.trim()
    : "worker";
  const toolArgs = payloadData?.args && typeof payloadData.args === "object" ? { ...payloadData.args, async: false } : { async: false };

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
    const workerStore = createWorkerStoreProxy(store, jobId, captureRef);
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
        metadata: { error: errMessage }
      });
    }
    process.exitCode = 1;
  } finally {
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (payloadFile && fs.existsSync(payloadFile)) {
      try { fs.rmSync(payloadFile, { force: true }); } catch { /* ignore cleanup */ }
    }
    try {
      await ttsDaemon.stopServer();
    } catch {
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
