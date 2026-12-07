import { EventEmitter } from "node:events";
import fs from "node:fs";
import path from "node:path";

export function makeValidWavBuffer(durationSec = 0.5, sampleRate = 24000) {
  const numSamples = Math.max(1, Math.round(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);
  return buf;
}

export function createFakeProcessRef(pid = 99999) {
  const emitter = new EventEmitter();
  emitter.pid = pid;
  emitter.killCalls = [];
  emitter.kill = (targetPid, sig) => {
    emitter.killCalls.push({ targetPid, sig });
  };
  return emitter;
}

export function createMockChild({
  pid = 41001,
  exitOnSigterm = true,
  exitOnSigkill = true,
  syncExitOnKill = false,
  emitSpawnError = null
} = {}) {
  const child = new EventEmitter();
  child.pid = pid;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  child.killSignals = [];
  child.kill = (sig = "SIGTERM") => {
    child.killSignals.push(sig);
    const shouldExit = (sig === "SIGKILL" && exitOnSigkill) || (sig !== "SIGKILL" && exitOnSigterm);
    if (shouldExit && child.exitCode === null && child.signalCode === null) {
      child.killed = true;
      child.signalCode = sig;
      if (syncExitOnKill) child.emit("exit", null, sig);
      else queueMicrotask(() => child.emit("exit", null, sig));
    }
    return true;
  };
  if (emitSpawnError) {
    queueMicrotask(() => child.emit("error", emitSpawnError));
  }
  return child;
}

export function createMockInstaller(tmpRoot, { provisioned = true } = {}) {
  const binDir = path.join(tmpRoot, "engines");
  const cacheDir = path.join(tmpRoot, "models");
  const serverBin = path.join(binDir, "audiocpp_server");
  const cliBin = path.join(binDir, "audiocpp_cli");
  const q8Gguf = path.join(cacheDir, "higgs-audio-v3-tts-4b-q8_0.gguf");
  const bf16Gguf = path.join(cacheDir, "higgs-audio-v3-tts-4b-bf16.gguf");
  const setupCalls = [];

  return {
    setupCalls,
    serverBin,
    cliBin,
    q8Gguf,
    bf16Gguf,
    probeAudioCppInstallation() {
      if (!provisioned) {
        return {
          binDir, cacheDir, binariesFound: false, installedBackend: null,
          installedBackends: [], installsByBackend: {},
          serverBin: null, cliBin: null, libDirs: [],
          installedQuantizations: [], ggufPaths: {}, modelsFound: false
        };
      }
      return {
        binDir,
        cacheDir,
        binariesFound: true,
        installedBackend: "vulkan",
        installedBackends: ["vulkan", "cpu"],
        installsByBackend: {
          vulkan: { backend: "vulkan", serverBin, cliBin, libDirs: [binDir] },
          cpu: { backend: "cpu", serverBin: `${serverBin}-cpu`, cliBin: `${cliBin}-cpu`, libDirs: [binDir] }
        },
        serverBin,
        cliBin,
        libDirs: [binDir],
        installedQuantizations: ["q8_0", "bf16"],
        ggufPaths: { q8_0: q8Gguf, bf16: bf16Gguf },
        modelsFound: true
      };
    },
    async ensureTtsProvisioned(opts) {
      setupCalls.push(opts);
      const quant = opts.quantization === "auto" ? "q8_0" : opts.quantization;
      const backend = opts.backend === "auto" ? "cpu" : opts.backend;
      return {
        ok: true,
        engine: "higgs_audio_v3",
        quantization: quant,
        backend,
        binDir: opts.binDir || binDir,
        cacheDir: opts.cacheDir || cacheDir,
        serverBin,
        cliBin,
        libDirs: [binDir],
        ggufPath: quant === "bf16" ? bf16Gguf : q8Gguf
      };
    }
  };
}

export function createMockHardwareDetector({ gpuVramBytes = 8 * 1024 ** 3, vulkanAvailable = true } = {}) {
  return async () => ({
    platform: "linux",
    arch: "x64",
    ramBytes: 32 * 1024 ** 3,
    ramGb: 32,
    gpuVramBytes,
    gpuVramGb: gpuVramBytes / (1024 ** 3),
    gpuNames: vulkanAvailable ? ["Mock Vulkan GPU"] : [],
    vulkanAvailable,
    metalAvailable: false,
    cliDevices: vulkanAvailable
      ? {
          parsed: true,
          devices: [{ name: "Mock Vulkan GPU", backend: "vulkan", isGpu: true, memoryTotalBytes: gpuVramBytes }],
          hasVulkanGpu: true,
          hasMetalGpu: false,
          maxGpuVramBytes: gpuVramBytes,
          backends: ["vulkan"]
        }
      : null
  });
}

export function createMockFetch({ wavDurationSec = 1.25, failHealthCount = 0 } = {}) {
  const requests = [];
  let healthCalls = 0;
  const wavBuf = makeValidWavBuffer(wavDurationSec, 24000);
  const fetchFn = async (url, init = {}) => {
    const method = init.method || "GET";
    const headers = init.headers || {};
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    requests.push({ url, method, headers, body });

    if (url.endsWith("/health")) {
      healthCalls += 1;
      if (healthCalls <= failHealthCount) {
        return { ok: false, status: 503, text: async () => "loading" };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ status: "ok" }) };
    }
    if (url.endsWith("/v1/audio/speech")) {
      return {
        ok: true,
        status: 200,
        headers: { get: (k) => (k.toLowerCase() === "content-type" ? "audio/wav" : null) },
        arrayBuffer: async () => wavBuf.buffer.slice(wavBuf.byteOffset, wavBuf.byteOffset + wavBuf.byteLength)
      };
    }
    return { ok: false, status: 404, text: async () => "Not found" };
  };
  return { fetchFn, requests };
}
