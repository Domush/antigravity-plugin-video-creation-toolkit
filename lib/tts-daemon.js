import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { DEFAULT_LONG_TIMEOUT_MS, execBinary } from "./media.js";
import { applyAudioSpeed, readWavInfo } from "./media-audio.js";
import { HIGGS_FAMILY, HIGGS_MODEL_ID, HIGGS_TASK, detectTtsHardware, selectBackendAndQuantization } from "./tts-hardware.js";
import { buildLibraryEnv, ensureTtsProvisioned, probeAudioCppInstallation } from "./tts-installer.js";
import {
  allocateFreePort,
  normalizeBackend,
  normalizeQuantization,
  normalizeTtsMode,
  requestSpeechHttp,
  validateExternalServerUrl,
  validateSynthesisParams,
  writeFileAtomic
} from "./tts-protocol.js";

function isChildAlive(child) {
  return Boolean(child && child.exitCode === null && child.signalCode === null && !child.killed);
}

/**
 * Create an injectable Higgs Audio v3 (audio.cpp) lifecycle manager supporting managed_http, external_http, and oneshot modes.
 */
export function createTtsDaemon({
  spawnFn = spawn,
  fetchFn = globalThis.fetch,
  binaryRunner = execBinary,
  portAllocator = allocateFreePort,
  hardwareDetector = detectTtsHardware,
  installer = { probeAudioCppInstallation, ensureTtsProvisioned },
  speedProcessor = applyAudioSpeed,
  processRef = process,
  readyTimeoutMs = 30000,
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
    quantization: null,
    backend: null,
    ggufPath: null,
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
    state.startedAt = null;
    detachProcessHooks();
  }

  function killSync() {
    clearIdleTimer();
    const child = state.child;
    if (isChildAlive(child)) {
      try { child.kill(); } catch { /* Best-effort synchronous cleanup */ }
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

  async function waitForHealth(port, child, stderrRef, stdoutRef = null, spawnErrorRef = null) {
    const deadline = Date.now() + readyTimeoutMs;
    const url = `http://127.0.0.1:${port}/health`;
    let lastError = null;
    while (Date.now() < deadline) {
      if (spawnErrorRef?.error) {
        throw new Error(`Failed to spawn audiocpp_server: ${spawnErrorRef.error.message}`, {
          cause: spawnErrorRef.error
        });
      }
      if (!isChildAlive(child)) {
        const errSnippet = (stderrRef.text.trim() || stdoutRef?.text?.trim() || "").slice(-400);
        throw new Error(
          `audiocpp_server exited unexpectedly during startup (code=${child.exitCode}, signal=${child.signalCode})` +
          (errSnippet ? `: ${errSnippet}` : "")
        );
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      if (typeof timer.unref === "function") timer.unref();
      try {
        const res = await fetchFn(url, { method: "GET", headers: { Accept: "application/json" }, signal: controller.signal });
        if (res.ok) return true;
        lastError = new Error(`HTTP ${res.status}`);
      } catch (err) {
        lastError = err;
      } finally {
        clearTimeout(timer);
      }
      await new Promise((r) => setTimeout(r, 75));
    }
    if (spawnErrorRef?.error) {
      throw new Error(`Failed to spawn audiocpp_server: ${spawnErrorRef.error.message}`, {
        cause: spawnErrorRef.error
      });
    }
    throw new Error(`Timed out polling audiocpp_server /health on port ${port}: ${lastError?.message || "no response"}`);
  }

  async function resolveRuntimeArtifacts({ quantization, backend, autoDownload, config, cwd }) {
    const probe = installer.probeAudioCppInstallation(config, process.env);
    if (!probe.binariesFound || !probe.modelsFound) {
      if (!autoDownload) {
        throw new Error(
          "Higgs Audio v3 (audio.cpp) runtime or GGUF weights not provisioned. " +
          'Run vct_voiceover({ action: "setup" }) or pass autoDownload: true.'
        );
      }
      return installer.ensureTtsProvisioned({ quantization, backend, config, cwd });
    }

    const targetCliInstall =
      backend === "auto"
        ? (probe.installsByBackend?.[probe.installedBackend] || { cliBin: probe.cliBin, libDirs: probe.libDirs })
        : probe.installsByBackend?.[backend] || null;
    const cliLibDirs = targetCliInstall?.libDirs || [];
    const hw = await hardwareDetector({
      cliBinPath: targetCliInstall?.cliBin || null,
      libDirs: cliLibDirs,
      env: buildLibraryEnv(cliLibDirs, process.env)
    });
    const selection = selectBackendAndQuantization({
      platform: hw.platform,
      arch: hw.arch,
      ramBytes: hw.ramBytes,
      gpuVramBytes: hw.gpuVramBytes,
      vulkanAvailable: hw.vulkanAvailable,
      metalAvailable: hw.metalAvailable,
      ttsBackend: backend,
      ttsQuantization: quantization,
      cliDevices: hw.cliDevices
    });

    const backendInstall =
      probe.installsByBackend?.[selection.backend] ||
      (!probe.installsByBackend && probe.installedBackend === selection.backend
        ? { serverBin: probe.serverBin, cliBin: probe.cliBin, libDirs: probe.libDirs || [] }
        : null);
    const ggufPath = probe.ggufPaths?.[selection.quantization];
    if (!ggufPath || !backendInstall?.serverBin || !backendInstall?.cliBin) {
      if (!autoDownload) {
        throw new Error(
          `Higgs Audio v3 (${selection.quantization}, ${selection.backend}) is not provisioned on disk. ` +
          'Run vct_voiceover({ action: "setup" }) or pass autoDownload: true.'
        );
      }
      return installer.ensureTtsProvisioned({ quantization, backend, config, cwd });
    }

    return {
      backend: selection.backend,
      quantization: selection.quantization,
      serverBin: backendInstall.serverBin,
      cliBin: backendInstall.cliBin,
      libDirs: backendInstall.libDirs || [],
      ggufPath
    };
  }

  async function startManagedServer({ serverBin, libDirs, backend, quantization, ggufPath, config, cwd }) {
    while (true) {
      while (state.startingPromise || state.stoppingPromise) {
        if (state.startingPromise) {
          await state.startingPromise.catch(() => {});
        }
        if (state.stoppingPromise) {
          await state.stoppingPromise.catch(() => {});
        }
      }

      if (
        isChildAlive(state.child) &&
        state.startedAt !== null &&
        state.port &&
        state.backend === backend &&
        state.quantization === quantization &&
        state.ggufPath === ggufPath
      ) {
        return { port: state.port };
      }
      if (isChildAlive(state.child)) {
        await stopServer();
        continue;
      }
      break;
    }

    state.startingPromise = (async () => {
      const port = await portAllocator();
      const idleTimeoutMs = Number.isFinite(config?.ttsIdleTimeoutMs) && config.ttsIdleTimeoutMs >= 0 ? config.ttsIdleTimeoutMs : 300000;
      const args = [
        "--host", "127.0.0.1", "--port", String(port),
        "--backend", backend, "--model", ggufPath,
        "--family", HIGGS_FAMILY, "--model-id", HIGGS_MODEL_ID, "--task", HIGGS_TASK
      ];

      const child = spawnFn(serverBin, args, {
        cwd,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        env: buildLibraryEnv(libDirs, process.env)
      });

      const spawnErrorRef = { error: null };
      child.on?.("error", (err) => {
        if (!spawnErrorRef.error) {
          spawnErrorRef.error = err instanceof Error ? err : new Error(String(err));
        }
      });

      const stdoutRef = { text: "" };
      const stderrRef = { text: "" };
      const appendBounded = (ref, chunk) => {
        const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk || "");
        ref.text = (ref.text + text).slice(-4096);
      };
      child.stdout?.on("data", (chunk) => appendBounded(stdoutRef, chunk));
      child.stderr?.on("data", (chunk) => appendBounded(stderrRef, chunk));

      state.child = child;
      state.pid = child.pid ?? null;
      state.port = port;
      state.quantization = quantization;
      state.backend = backend;
      state.ggufPath = ggufPath;
      state.idleTimeoutMs = idleTimeoutMs;
      attachProcessHooks();
      child.once("exit", () => {
        if (state.child === child) resetDaemonState();
      });

      try {
        await waitForHealth(port, child, stderrRef, stdoutRef, spawnErrorRef);
      } catch (err) {
        killSync();
        throw err;
      }

      state.startedAt = new Date().toISOString();
      scheduleIdleTimer();
      return { port };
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
      const { pid } = state;
      await new Promise((resolve) => {
        let settled = false;
        let sigKillTimer = null;
        const done = () => {
          if (settled) return;
          settled = true;
          clearTimeout(sigKillTimer);
          child.off("exit", done);
          resolve();
        };
        child.once("exit", done);
        try { child.kill("SIGTERM"); } catch { done(); }
        if (!settled) {
          sigKillTimer = setTimeout(() => {
            if (isChildAlive(child)) {
              try { child.kill("SIGKILL"); } catch { /* already exited */ }
            }
            done();
          }, shutdownGraceMs);
          if (typeof sigKillTimer.unref === "function") sigKillTimer.unref();
        }
      });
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
    text, outputPath, quantization, backend, speed = 1.0,
    referenceAudio = null, referenceText = null, autoDownload = false, config = {}, cwd = process.cwd()
  }) {
    const valid = validateSynthesisParams({ text, outputPath, speed, referenceAudio, referenceText, cwd });
    const mode = normalizeTtsMode(config);
    const reqQuant = normalizeQuantization(quantization, config);
    const reqBackend = normalizeBackend(backend, config);
    state.mode = mode;

    const speechBody = { model: HIGGS_MODEL_ID, input: valid.text, options: {} };
    if (valid.referenceAudio && valid.referenceText) {
      speechBody.voice_ref = valid.referenceAudio;
      speechBody.reference_text = valid.referenceText;
    }

    let resolvedQuant = reqQuant;
    let resolvedBackend = reqBackend;

    if (mode === "external_http") {
      const baseUrl = validateExternalServerUrl(config?.ttsServerUrl);
      const extToken = config?.ttsServerToken || process.env.VCT_TTS_TOKEN || null;
      const wavBuf = await requestSpeechHttp(fetchFn, `${baseUrl}/v1/audio/speech`, {
        body: speechBody, token: extToken, timeoutMs: requestTimeoutMs
      });
      writeFileAtomic(valid.outputPath, wavBuf);
    } else {
      const runtime = await resolveRuntimeArtifacts({
        quantization: reqQuant, backend: reqBackend, autoDownload: Boolean(autoDownload), config, cwd
      });
      resolvedQuant = runtime.quantization;
      resolvedBackend = runtime.backend;

      if (mode === "oneshot") {
        const cliArgs = [
          "--task", HIGGS_TASK, "--family", HIGGS_FAMILY, "--model", runtime.ggufPath,
          "--backend", resolvedBackend, "--text", valid.text
        ];
        if (valid.referenceAudio && valid.referenceText) {
          cliArgs.push("--voice-ref", valid.referenceAudio, "--reference-text", valid.referenceText);
        }
        cliArgs.push("--out", valid.outputPath);
        fs.mkdirSync(path.dirname(valid.outputPath), { recursive: true });
        await binaryRunner(runtime.cliBin, cliArgs, {
          cwd, timeoutMs: requestTimeoutMs, env: buildLibraryEnv(runtime.libDirs, process.env)
        });
      } else {
        const { port } = await startManagedServer({ ...runtime, config, cwd });
        const wavBuf = await requestSpeechHttp(fetchFn, `http://127.0.0.1:${port}/v1/audio/speech`, {
          body: speechBody, timeoutMs: requestTimeoutMs
        });
        writeFileAtomic(valid.outputPath, wavBuf);
        scheduleIdleTimer();
      }
    }

    if (!fs.existsSync(valid.outputPath) || fs.statSync(valid.outputPath).size === 0) {
      throw new Error(`TTS synthesis did not produce a non-empty WAV file at ${valid.outputPath}`);
    }
    if (Math.abs(valid.speed - 1.0) >= 1e-6) {
      await speedProcessor({
        inputPath: valid.outputPath, outputPath: valid.outputPath, speed: valid.speed,
        ffmpegPath: config?.ffmpegPath || "ffmpeg", binaryRunner, cwd
      });
    }

    const wavInfo = readWavInfo(valid.outputPath);
    state.lastUsedAt = new Date().toISOString();
    state.quantization = resolvedQuant;
    state.backend = resolvedBackend;

    return {
      ok: true,
      engine: "higgs_audio_v3",
      mode,
      outputPath: valid.outputPath,
      quantization: resolvedQuant,
      backend: resolvedBackend,
      speed: valid.speed,
      sampleRate: wavInfo?.sampleRate || 24000,
      durationSec: wavInfo?.durationSec ?? null
    };
  }

  async function setupModels({ quantization, backend, binDir = null, cacheDir = null, config = {}, cwd = process.cwd() } = {}) {
    const reqQuant = normalizeQuantization(quantization, config);
    const reqBackend = normalizeBackend(backend, config);
    return installer.ensureTtsProvisioned({
      quantization: reqQuant,
      backend: reqBackend,
      binDir: binDir || config?.ttsBinDir || null,
      cacheDir: cacheDir || config?.ttsCacheDir || null,
      config,
      cwd
    });
  }

  function getStatus() {
    const running = isChildAlive(state.child);
    return {
      mode: state.mode,
      engine: "higgs_audio_v3",
      running,
      pid: running ? state.pid : null,
      port: running ? state.port : null,
      quantization: state.quantization,
      backend: state.backend,
      ggufPath: state.ggufPath,
      startedAt: running ? state.startedAt : null,
      lastUsedAt: state.lastUsedAt,
      idleTimeoutMs: state.idleTimeoutMs
    };
  }

  return { synthesize, getStatus, stopServer, killSync, setupModels };
}

export const ttsDaemon = createTtsDaemon();
export default ttsDaemon;
