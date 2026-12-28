import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { DEFAULT_LONG_TIMEOUT_MS, execBinary } from "./media.js";
import { applyAudioSpeed, readWavInfo } from "./media-audio.js";
import { HIGGS_FAMILY, HIGGS_MODEL_ID, HIGGS_TASK, detectTtsHardware } from "./tts-hardware.js";
import { buildLibraryEnv, ensureTtsProvisioned, probeAudioCppInstallation } from "./tts-installer.js";
import {
  allocateFreePort,
  buildHiggsSpeechOptions,
  isChildAlive,
  isMaxTokensEocError,
  isTransientHttpDropError,
  normalizeBackend,
  normalizeQuantization,
  normalizeTtsMode,
  requestSpeechHttp,
  resolveTtsRuntimeArtifacts,
  validateExternalServerUrl,
  validateSynthesisParams,
  waitForTtsServerHealth,
  writeFileAtomic
} from "./tts-protocol.js";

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
  readyTimeoutMs = 120000,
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

  async function resolveRuntimeArtifacts({ quantization, backend, autoDownload, config, cwd }) {
    return resolveTtsRuntimeArtifacts({
      installer,
      hardwareDetector,
      quantization,
      backend,
      autoDownload,
      config,
      cwd
    });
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
        await waitForTtsServerHealth({
          fetchFn,
          port,
          child,
          stderrRef,
          stdoutRef,
          spawnErrorRef,
          readyTimeoutMs
        });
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

    const speechBody = {
      model: HIGGS_MODEL_ID,
      input: valid.text,
      options: buildHiggsSpeechOptions(config)
    };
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
        let activeRuntime = runtime;
        let started;
        try {
          started = await startManagedServer({ ...activeRuntime, config, cwd });
        } catch (startErr) {
          if (reqBackend !== "auto" || activeRuntime.backend !== "vulkan") {
            throw startErr;
          }
          try {
            activeRuntime = await resolveRuntimeArtifacts({
              quantization: reqQuant,
              backend: "cpu",
              autoDownload: Boolean(autoDownload),
              config,
              cwd
            });
          } catch (cpuResolveErr) {
            throw new Error(
              `Vulkan server startup failed (${startErr.message}); CPU fallback unavailable: ${cpuResolveErr.message}`,
              { cause: startErr }
            );
          }
          resolvedQuant = activeRuntime.quantization;
          resolvedBackend = activeRuntime.backend;
          started = await startManagedServer({ ...activeRuntime, config, cwd });
        }

        const speechUrl = (port) => `http://127.0.0.1:${port}/v1/audio/speech`;
        let wavBuf;
        try {
          wavBuf = await requestSpeechHttp(fetchFn, speechUrl(started.port), {
            body: speechBody,
            timeoutMs: requestTimeoutMs
          });
        } catch (httpErr) {
          if (isMaxTokensEocError(httpErr)) {
            const wordCount = valid.text.trim().split(/\s+/).filter(Boolean).length;
            throw new Error(
              `Higgs Audio v3 hit max_tokens before EOC (${wordCount} words, text_chunk_size=${speechBody.options.text_chunk_size}, max_tokens=${speechBody.options.max_tokens}). Split this segment into shorter sentences or configure ttsTextChunkSize/ttsMaxTokens. (${httpErr.message})`,
              { cause: httpErr }
            );
          }
          if (!isTransientHttpDropError(httpErr)) {
            throw httpErr;
          }
          await stopServer();
          const restarted = await startManagedServer({ ...activeRuntime, config, cwd });
          wavBuf = await requestSpeechHttp(fetchFn, speechUrl(restarted.port), {
            body: speechBody,
            timeoutMs: requestTimeoutMs
          });
        }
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
