import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { parseLastJsonObjectLine, resolvePythonCommand } from "./doctor.js";
import { DEFAULT_LONG_TIMEOUT_MS, resolveProjectFile, resolveToolScript, runPythonScriptJson } from "./media.js";

const PLUGIN_ROOT = path.resolve(import.meta.dirname, "..");
const SERVER_SCRIPT_REL = "tools/python/audio8_server.py";
const INFER_SCRIPT_REL = "tools/python/audio8_infer.py";
const VALID_TTS_MODES = new Set(["managed_http", "external_http", "oneshot"]);
const VALID_RUNTIMES = new Set(["auto", "onnx", "torch"]);

function normalizeTtsMode(config) {
  const mode = typeof config?.ttsMode === "string" && config.ttsMode.trim() ? config.ttsMode.trim() : "managed_http";
  if (!VALID_TTS_MODES.has(mode)) {
    throw new Error(`Invalid ttsMode "${mode}"; expected one of: managed_http, external_http, oneshot.`);
  }
  return mode;
}

function normalizeRuntime(runtime, config) {
  const raw = typeof runtime === "string" && runtime.trim()
    ? runtime.trim().toLowerCase()
    : typeof config?.ttsBackend === "string" && config.ttsBackend.trim()
      ? config.ttsBackend.trim().toLowerCase()
      : "auto";
  if (!VALID_RUNTIMES.has(raw)) {
    throw new Error(`Invalid TTS runtime "${raw}"; expected one of: auto, onnx, torch.`);
  }
  return raw;
}

function normalizeModelVariant(modelVariant, config) {
  if (typeof modelVariant === "string" && modelVariant.trim()) return modelVariant.trim();
  if (typeof config?.ttsModel === "string" && config.ttsModel.trim()) return config.ttsModel.trim();
  return "0.6b";
}

function validateExternalServerUrl(rawUrl) {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    throw new Error("external_http mode requires config.ttsServerUrl to be a valid http(s) URL.");
  }
  let parsed;
  try {
    parsed = new URL(rawUrl.trim());
  } catch (err) {
    throw new Error(`Invalid config.ttsServerUrl "${rawUrl}": ${err.message}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Invalid config.ttsServerUrl protocol "${parsed.protocol}"; expected http: or https:.`);
  }
  return parsed.toString().replace(/\/+$/, "");
}

function validateSynthesisParams({ text, outputPath, speed = 1.0, referenceAudio = null, referenceText = null, cwd = process.cwd() }) {
  if (typeof text !== "string" || text.trim().length === 0) {
    throw new Error("Voiceover synthesis requires a non-empty text string.");
  }
  if (typeof outputPath !== "string" || outputPath.trim().length === 0) {
    throw new Error("Voiceover synthesis requires a non-empty outputPath.");
  }
  const numericSpeed = Number(speed);
  if (!Number.isFinite(numericSpeed) || numericSpeed <= 0.25 || numericSpeed > 4.0) {
    throw new Error(`Invalid TTS speed (${speed}); must be a finite number in (0.25, 4.0].`);
  }

  const hasRefAudio = typeof referenceAudio === "string" && referenceAudio.trim().length > 0;
  const hasRefText = typeof referenceText === "string" && referenceText.trim().length > 0;
  if (hasRefAudio !== hasRefText) {
    throw new Error("Zero-shot voice cloning requires both referenceAudio and referenceText together.");
  }

  let resolvedRefAudio = null;
  if (hasRefAudio) {
    resolvedRefAudio = resolveProjectFile(cwd, referenceAudio);
    if (!fs.existsSync(resolvedRefAudio)) {
      throw new Error(`Reference audio file not found: ${resolvedRefAudio}`);
    }
    const stat = fs.statSync(resolvedRefAudio);
    if (!stat.isFile() || stat.size === 0) {
      throw new Error(`Reference audio file must be a non-empty file: ${resolvedRefAudio}`);
    }
  }

  return {
    text: text.trim(),
    outputPath: resolveProjectFile(cwd, outputPath),
    speed: numericSpeed,
    referenceAudio: resolvedRefAudio,
    referenceText: hasRefText ? referenceText.trim() : null
  };
}

function isChildAlive(child) {
  return Boolean(child && child.exitCode === null && child.signalCode === null && !child.killed);
}

/**
 * Create an injectable Audio8_TTS lifecycle manager supporting managed_http, external_http, and oneshot modes.
 */
export function createTtsDaemon({
  spawnFn = spawn,
  fetchFn = globalThis.fetch,
  pythonRunner = null,
  pythonResolver = resolvePythonCommand,
  scriptResolver = resolveToolScript,
  pluginRoot = PLUGIN_ROOT,
  processRef = process,
  readyTimeoutMs = 15000,
  shutdownGraceMs = 2000,
  requestTimeoutMs = DEFAULT_LONG_TIMEOUT_MS
} = {}) {
  if (typeof fetchFn !== "function") {
    throw new TypeError("createTtsDaemon requires a fetchFn function");
  }

  const state = {
    mode: "managed_http",
    child: null,
    pid: null,
    port: null,
    token: null,
    modelVariant: null,
    runtime: null,
    startedAt: null,
    lastUsedAt: null,
    idleTimeoutMs: 300000,
    idleTimer: null,
    startingPromise: null,
    stoppingPromise: null,
    hooksAttached: false
  };

  function clearIdleTimer() {
    if (state.idleTimer) {
      clearTimeout(state.idleTimer);
      state.idleTimer = null;
    }
  }

  function resetDaemonState() {
    clearIdleTimer();
    state.child = null;
    state.pid = null;
    state.port = null;
    state.token = null;
    state.startedAt = null;
    detachProcessHooks();
  }

  function killSync() {
    clearIdleTimer();
    const child = state.child;
    if (isChildAlive(child)) {
      try {
        child.kill();
      } catch {
        // Best-effort synchronous cleanup during process exit
      }
    }
    resetDaemonState();
  }

  const onProcessExit = () => killSync();
  const createSignalHandler = (sig) => () => {
    killSync();
    if (processRef && typeof processRef.listenerCount === "function" && processRef.listenerCount(sig) === 0) {
      if (typeof processRef.kill === "function" && typeof processRef.pid === "number") {
        processRef.kill(processRef.pid, sig);
      }
    }
  };
  const onSigInt = createSignalHandler("SIGINT");
  const onSigTerm = createSignalHandler("SIGTERM");

  function attachProcessHooks() {
    if (state.hooksAttached || !processRef || typeof processRef.once !== "function") return;
    processRef.once("exit", onProcessExit);
    processRef.once("SIGINT", onSigInt);
    processRef.once("SIGTERM", onSigTerm);
    state.hooksAttached = true;
  }

  function detachProcessHooks() {
    if (!state.hooksAttached || !processRef) return;
    const remove = typeof processRef.off === "function" ? processRef.off.bind(processRef) : processRef.removeListener?.bind(processRef);
    if (remove) {
      remove("exit", onProcessExit);
      remove("SIGINT", onSigInt);
      remove("SIGTERM", onSigTerm);
    }
    state.hooksAttached = false;
  }

  function scheduleIdleTimer() {
    clearIdleTimer();
    if (!Number.isFinite(state.idleTimeoutMs) || state.idleTimeoutMs <= 0 || !isChildAlive(state.child)) return;
    state.idleTimer = setTimeout(() => {
      stopServer().catch(() => killSync());
    }, state.idleTimeoutMs);
    if (typeof state.idleTimer.unref === "function") state.idleTimer.unref();
  }

  async function httpJson(url, { method = "GET", token = null, body = null, timeoutMs = requestTimeoutMs } = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (typeof timer.unref === "function") timer.unref();
    try {
      const headers = { Accept: "application/json" };
      if (token) headers["X-VCT-TTS-Token"] = token;
      if (body !== null) headers["Content-Type"] = "application/json";
      const response = await fetchFn(url, {
        method,
        headers,
        body: body !== null ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });
      const text = await response.text();
      let parsed;
      try {
        parsed = text ? JSON.parse(text) : {};
      } catch {
        throw new Error(`TTS server returned invalid JSON (HTTP ${response.status}): ${text.slice(0, 300)}`);
      }
      if (!response.ok || parsed?.ok === false) {
        throw new Error(`TTS server error (${response.status}): ${parsed?.error || `HTTP ${response.status}`}`);
      }
      return parsed;
    } finally {
      clearTimeout(timer);
    }
  }

  async function waitForHealth(port, token, child) {
    const deadline = Date.now() + readyTimeoutMs;
    const url = `http://127.0.0.1:${port}/health`;
    let lastError = null;
    while (Date.now() < deadline) {
      if (!isChildAlive(child)) {
        throw new Error("Audio8_TTS server exited unexpectedly during health check.");
      }
      try {
        const health = await httpJson(url, { method: "GET", token, timeoutMs: 2000 });
        if (health?.ok) return health;
      } catch (err) {
        lastError = err;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error(`Timed out polling Audio8_TTS /health on port ${port}: ${lastError?.message || "no response"}`);
  }

  function awaitReadyBanner(child) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let stdoutBuf = "";
      let stderrBuf = "";
      const timer = setTimeout(() => {
        finishErr(new Error(`Timed out after ${readyTimeoutMs}ms waiting for Audio8_TTS ready banner. stderr: ${stderrBuf.slice(-400)}`));
      }, readyTimeoutMs);
      if (typeof timer.unref === "function") timer.unref();

      const cleanup = () => {
        clearTimeout(timer);
        child.stdout?.off("data", onStdout);
        child.stderr?.off("data", onStderr);
        child.off("error", onError);
        child.off("exit", onEarlyExit);
      };
      const finishOk = (payload) => {
        if (!settled) { settled = true; cleanup(); resolve(payload); }
      };
      const finishErr = (err) => {
        if (!settled) { settled = true; cleanup(); reject(err); }
      };
      const onStdout = (chunk) => {
        stdoutBuf += chunk.toString("utf8");
        const lines = stdoutBuf.split(/\r?\n/);
        stdoutBuf = lines.pop() ?? "";
        for (const line of lines) {
          const parsed = parseLastJsonObjectLine(line);
          if (parsed && parsed.ready === true && Number.isInteger(parsed.port) && parsed.port > 0) {
            finishOk(parsed);
            return;
          }
        }
      };
      const onStderr = (chunk) => {
        stderrBuf = (stderrBuf + chunk.toString("utf8")).slice(-4096);
      };
      const onError = (err) => finishErr(new Error(`Failed to spawn Audio8_TTS server: ${err.message}`));
      const onEarlyExit = (code, signal) => finishErr(
        new Error(`Audio8_TTS server exited before ready (code=${code}, signal=${signal}): ${stderrBuf.trim().slice(0, 400)}`)
      );

      child.stdout?.on("data", onStdout);
      child.stderr?.on("data", onStderr);
      child.once("error", onError);
      child.once("exit", onEarlyExit);
    }).catch((err) => {
      killSync();
      throw err;
    });
  }

  async function startManagedServer({ modelVariant, runtime, config, cwd }) {
    if (isChildAlive(state.child) && state.port && state.token) {
      return { port: state.port, token: state.token };
    }
    if (state.startingPromise) return state.startingPromise;

    state.startingPromise = (async () => {
      const serverScript = scriptResolver(SERVER_SCRIPT_REL, pluginRoot);
      const pyInfo = await pythonResolver(config, cwd, pluginRoot);
      if (!pyInfo?.ok || !pyInfo.command) {
        throw new Error("Python 3.10+ interpreter not found for Audio8_TTS daemon. Install Python and TTS dependencies, then run vct_doctor.");
      }

      const token = crypto.randomBytes(24).toString("hex");
      const idleTimeoutMs = Number.isFinite(config?.ttsIdleTimeoutMs) && config.ttsIdleTimeoutMs >= 0 ? config.ttsIdleTimeoutMs : 300000;
      const idleTimeoutSec = Math.round((idleTimeoutMs / 1000) * 1000) / 1000;
      const args = [
        "-B", serverScript, "--port", "0", "--token-env", "VCT_TTS_TOKEN",
        "--model", modelVariant, "--runtime", runtime, "--idle-timeout-sec", String(idleTimeoutSec)
      ];
      if (config?.ttsRepoDir) args.push("--repo-dir", String(config.ttsRepoDir));
      if (config?.ttsCacheDir) args.push("--cache-dir", String(config.ttsCacheDir));

      const child = spawnFn(pyInfo.command, args, {
        cwd,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1", VCT_TTS_TOKEN: token }
      });

      state.child = child;
      state.pid = child.pid ?? null;
      state.token = token;
      state.modelVariant = modelVariant;
      state.runtime = runtime;
      state.idleTimeoutMs = idleTimeoutMs;
      attachProcessHooks();
      child.once("exit", () => {
        if (state.child === child) resetDaemonState();
      });

      const readyInfo = await awaitReadyBanner(child);
      state.port = readyInfo.port;
      state.startedAt = new Date().toISOString();
      await waitForHealth(state.port, state.token, child);
      scheduleIdleTimer();
      return { port: state.port, token: state.token };
    })();

    try {
      return await state.startingPromise;
    } finally {
      state.startingPromise = null;
    }
  }

  async function stopServer() {
    if (state.stoppingPromise) return state.stoppingPromise;
    const child = state.child;
    if (!child || !isChildAlive(child)) {
      resetDaemonState();
      return { ok: true, stopped: false, reason: "not_running" };
    }

    state.stoppingPromise = (async () => {
      clearIdleTimer();
      const { port, token, pid } = state;
      if (port && token) {
        try {
          await httpJson(`http://127.0.0.1:${port}/shutdown`, {
            method: "POST", token, body: {}, timeoutMs: Math.min(2000, shutdownGraceMs)
          });
        } catch {
          // Proceed directly to signal fallback
        }
      }

      if (isChildAlive(child)) {
        await new Promise((resolve) => {
          let settled = false;
          let sigTermTimer = null;
          let sigKillTimer = null;
          const done = () => {
            if (settled) return;
            settled = true;
            clearTimeout(sigTermTimer);
            clearTimeout(sigKillTimer);
            child.off("exit", done);
            resolve();
          };
          child.once("exit", done);
          sigTermTimer = setTimeout(() => {
            if (isChildAlive(child)) {
              try { child.kill("SIGTERM"); } catch { done(); }
            }
          }, Math.min(500, shutdownGraceMs));
          sigKillTimer = setTimeout(() => {
            if (isChildAlive(child)) {
              try { child.kill("SIGKILL"); } catch { /* already exited */ }
            }
            done();
          }, shutdownGraceMs);
        });
      }

      resetDaemonState();
      return { ok: true, stopped: true, pid };
    })();

    try {
      return await state.stoppingPromise;
    } finally {
      state.stoppingPromise = null;
    }
  }

  async function synthesize({
    text, outputPath, modelVariant, runtime, speed = 1.0,
    referenceAudio = null, referenceText = null, autoDownload = false, config = {}, cwd = process.cwd()
  }) {
    const valid = validateSynthesisParams({ text, outputPath, speed, referenceAudio, referenceText, cwd });
    const mode = normalizeTtsMode(config);
    const effVariant = normalizeModelVariant(modelVariant, config);
    const effRuntime = normalizeRuntime(runtime, config);
    state.mode = mode;

    if (mode === "oneshot") {
      const cliArgs = ["--text", valid.text, "--output", valid.outputPath, "--model", effVariant, "--runtime", effRuntime, "--speed", String(valid.speed)];
      if (valid.referenceAudio && valid.referenceText) cliArgs.push("--reference-audio", valid.referenceAudio, "--reference-text", valid.referenceText);
      if (config?.ttsRepoDir) cliArgs.push("--repo-dir", String(config.ttsRepoDir));
      if (config?.ttsCacheDir) cliArgs.push("--cache-dir", String(config.ttsCacheDir));
      if (autoDownload) cliArgs.push("--auto-download");
      return runPythonScriptJson(INFER_SCRIPT_REL, cliArgs, { cwd, config, timeoutMs: requestTimeoutMs, pythonRunner, pythonResolver, pluginRoot });
    }

    const payload = {
      text: valid.text, outputPath: valid.outputPath, modelVariant: effVariant, runtime: effRuntime,
      speed: valid.speed, referenceAudio: valid.referenceAudio, referenceText: valid.referenceText, autoDownload: Boolean(autoDownload)
    };

    if (mode === "external_http") {
      const baseUrl = validateExternalServerUrl(config?.ttsServerUrl);
      const extToken = config?.ttsServerToken || process.env.VCT_TTS_TOKEN || null;
      const result = await httpJson(`${baseUrl}/synthesize`, { method: "POST", token: extToken, body: payload });
      state.lastUsedAt = new Date().toISOString();
      state.modelVariant = result.modelVariant || effVariant;
      state.runtime = result.runtime || effRuntime;
      return result;
    }

    const { port, token } = await startManagedServer({ modelVariant: effVariant, runtime: effRuntime, config, cwd });
    const result = await httpJson(`http://127.0.0.1:${port}/synthesize`, { method: "POST", token, body: payload });
    state.lastUsedAt = new Date().toISOString();
    state.modelVariant = result.modelVariant || effVariant;
    state.runtime = result.runtime || effRuntime;
    scheduleIdleTimer();
    return result;
  }

  async function setupModels({ modelVariant, runtime, repoDir = null, cacheDir = null, config = {}, cwd = process.cwd() } = {}) {
    const effVariant = normalizeModelVariant(modelVariant, config);
    const effRuntime = normalizeRuntime(runtime, config);
    const args = ["--setup", "--model", effVariant, "--runtime", effRuntime];
    const resolvedRepoDir = repoDir || config?.ttsRepoDir;
    const resolvedCacheDir = cacheDir || config?.ttsCacheDir;
    if (resolvedRepoDir) args.push("--repo-dir", String(resolvedRepoDir));
    if (resolvedCacheDir) args.push("--cache-dir", String(resolvedCacheDir));
    return runPythonScriptJson(INFER_SCRIPT_REL, args, { cwd, config, timeoutMs: requestTimeoutMs, pythonRunner, pythonResolver, pluginRoot });
  }

  function getStatus() {
    const running = isChildAlive(state.child);
    return {
      mode: state.mode, running, pid: running ? state.pid : null, port: running ? state.port : null,
      modelVariant: state.modelVariant, runtime: state.runtime, startedAt: running ? state.startedAt : null,
      lastUsedAt: state.lastUsedAt, idleTimeoutMs: state.idleTimeoutMs
    };
  }

  return { synthesize, getStatus, stopServer, killSync, setupModels };
}

export const ttsDaemon = createTtsDaemon();
export default ttsDaemon;
