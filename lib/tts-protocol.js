import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { VALID_TTS_BACKENDS, VALID_TTS_MODES, VALID_TTS_QUANTIZATIONS } from "./config.js";
import { DEFAULT_LONG_TIMEOUT_MS, resolveProjectFile } from "./media.js";
import { buildLibraryEnv, selectBackendAndQuantization } from "./tts-hardware.js";

export function normalizeTtsMode(config) {
  const mode = typeof config?.ttsMode === "string" && config.ttsMode.trim() ? config.ttsMode.trim() : "managed_http";
  if (!VALID_TTS_MODES.has(mode)) {
    throw new Error(`Invalid ttsMode "${mode}"; expected one of: managed_http, external_http, oneshot.`);
  }
  return mode;
}

export function normalizeQuantization(quantization, config) {
  const raw = typeof quantization === "string" && quantization.trim()
    ? quantization.trim().toLowerCase()
    : typeof config?.ttsQuantization === "string" && config.ttsQuantization.trim()
      ? config.ttsQuantization.trim().toLowerCase()
      : "auto";
  if (!VALID_TTS_QUANTIZATIONS.has(raw)) {
    throw new Error(`Invalid TTS quantization "${raw}"; expected one of: auto, q8_0, bf16.`);
  }
  return raw;
}

export function normalizeBackend(backend, config) {
  const raw = typeof backend === "string" && backend.trim()
    ? backend.trim().toLowerCase()
    : typeof config?.ttsBackend === "string" && config.ttsBackend.trim()
      ? config.ttsBackend.trim().toLowerCase()
      : "auto";
  if (!VALID_TTS_BACKENDS.has(raw)) {
    throw new Error(`Invalid TTS backend "${raw}"; expected one of: auto, vulkan, cpu, metal.`);
  }
  return raw;
}

export function validateExternalServerUrl(rawUrl) {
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

export function validateSynthesisParams({
  text, outputPath, speed = 1.0, referenceAudio = null, referenceText = null, cwd = process.cwd()
}) {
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

export function allocateFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      srv.close((closeErr) => {
        if (closeErr) reject(closeErr);
        else if (!port) reject(new Error("Failed to allocate an ephemeral localhost port for audiocpp_server."));
        else resolve(port);
      });
    });
  });
}

export function writeFileAtomic(targetPath, buffer) {
  const resolved = path.resolve(targetPath);
  const part = `${resolved}.part.${process.pid}.${Date.now()}`;
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  try {
    fs.writeFileSync(part, buffer);
    fs.renameSync(part, resolved);
  } finally {
    if (fs.existsSync(part)) {
      try { fs.rmSync(part, { force: true }); } catch { /* best-effort cleanup */ }
    }
  }
}

/**
 * Send a synthesis request to audio.cpp /v1/audio/speech and return the raw WAV Buffer.
 */
export async function requestSpeechHttp(
  fetchFn,
  url,
  { body, token = null, timeoutMs = DEFAULT_LONG_TIMEOUT_MS } = {}
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (typeof timer.unref === "function") timer.unref();
  try {
    const headers = { "Content-Type": "application/json", Accept: "audio/wav, application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    const response = await fetchFn(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: controller.signal
    });
    const contentType = String(response.headers?.get?.("content-type") || "").toLowerCase();
    if (!response.ok) {
      const errText = await response.text().catch(() => "");
      throw new Error(`audiocpp_server error (${response.status}): ${errText.slice(0, 300) || response.statusText}`);
    }
    if (contentType.includes("application/json")) {
      const parsed = await response.json();
      if (parsed?.ok === false || parsed?.error) {
        throw new Error(`audiocpp_server error: ${parsed.error || "synthesis failed"}`);
      }
      const b64 = parsed?.audio_base64 || parsed?.audioBase64 || parsed?.audio;
      if (typeof b64 === "string" && b64.length > 0) return Buffer.from(b64, "base64");
      if (typeof parsed?.outputPath === "string" && fs.existsSync(parsed.outputPath)) {
        return fs.readFileSync(parsed.outputPath);
      }
      throw new Error("audiocpp_server returned JSON without audio_base64 or outputPath.");
    }
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length < 44) {
      throw new Error(`audiocpp_server returned invalid or empty audio payload (${buf.length} bytes).`);
    }
    return buf;
  } finally {
    clearTimeout(timer);
  }
}

const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "EPIPE",
  "ETIMEDOUT",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT"
]);

/**
 * Determine whether an HTTP synthesis failure represents a transient daemon socket drop or gateway hiccup.
 */
export function isTransientHttpDropError(err) {
  if (!err) return false;
  const code = err?.code || err?.cause?.code;
  if (typeof code === "string" && TRANSIENT_CODES.has(code.toUpperCase())) {
    return true;
  }
  const msg = String(err?.message || err || "");
  return /fetch failed|socket hang up|econnreset|econnrefused|epipe|other side closed|connection closed|premature close|audiocpp_server error \((502|503|504)\)/i.test(
    msg
  );
}

/**
 * Determine whether an audio.cpp synthesis failure hit the max_tokens ceiling before EOC.
 */
export function isMaxTokensEocError(err) {
  const msg = String(err?.message || err || "");
  return /max_tokens.*before\s+eoc|reached\s+max_tokens/i.test(msg);
}

/**
 * Build default chunking and max_tokens options for Higgs Audio v3 requests.
 */
export function buildHiggsSpeechOptions(config = {}) {
  const chunkSize = Number(config?.ttsTextChunkSize);
  const maxTokens = Number(config?.ttsMaxTokens);
  return {
    text_chunk_size: Number.isFinite(chunkSize) && chunkSize >= 40 ? Math.round(chunkSize) : 180,
    max_tokens: Number.isFinite(maxTokens) && maxTokens >= 512 ? Math.round(maxTokens) : 4096
  };
}

export function isChildAlive(child) {
  return Boolean(child && child.exitCode === null && child.signalCode === null && !child.killed);
}

/**
 * Poll audiocpp_server GET /health until ready, exited, or timed out.
 */
export async function waitForTtsServerHealth({
  fetchFn,
  port,
  child,
  stderrRef,
  stdoutRef = null,
  spawnErrorRef = null,
  readyTimeoutMs = 120000
}) {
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

/**
 * Resolve installed or auto-provisioned audio.cpp binary and Higgs Audio v3 GGUF artifacts.
 */
export async function resolveTtsRuntimeArtifacts({
  installer,
  hardwareDetector,
  quantization,
  backend,
  autoDownload,
  config,
  cwd
}) {
  const probe = installer.probeAudioCppInstallation(config, process.env);
  if (!probe.binariesFound || !probe.modelsFound) {
    if (!autoDownload) {
      throw new Error(
        "Higgs Audio v3 (audio.cpp) runtime or GGUF weights not provisioned. " +
        'Run vct_audio({ action: "setup" }) or pass autoDownload: true.'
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
        'Run vct_audio({ action: "setup" }) or pass autoDownload: true.'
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
