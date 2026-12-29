import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VALID_WHISPER_BACKENDS } from "./config.js";
import { findExecutableInPath } from "./doctor-ffmpeg.js";
import { execBinaryWithProgress } from "./exec-progress.js";
import { resolveFfmpegWithLibx264 } from "./ffmpeg-resolver.js";
import { readWavInfo } from "./media-audio.js";
import { buildLibraryEnv } from "./tts-hardware.js";

export {
  WHISPER_CPP_HF_BASE,
  WHISPER_CPP_RELEASE_BASE,
  WHISPER_CPP_VERSION,
  ensureWhisperCppModel,
  installWhisperCppVulkan,
  selectWhisperCppReleaseAsset
} from "./whisper-cpp-installer.js";

export const WHISPER_CPP_MODEL_FILES = Object.freeze({
  turbo: "ggml-large-v3-turbo.bin",
  "large-v3": "ggml-large-v3.bin",
  medium: "ggml-medium.bin",
  "medium.en": "ggml-medium.en.bin",
  small: "ggml-small.bin",
  "small.en": "ggml-small.en.bin",
  base: "ggml-base.bin",
  "base.en": "ggml-base.en.bin",
  tiny: "ggml-tiny.bin",
  "tiny.en": "ggml-tiny.en.bin"
});

export const WHISPER_CPP_DTW_PRESETS = Object.freeze({
  turbo: "large.v3.turbo",
  "large-v3-turbo": "large.v3.turbo",
  "large-v3": "large.v3",
  medium: "medium",
  "medium.en": "medium.en",
  small: "small",
  "small.en": "small.en",
  base: "base",
  "base.en": "base.en",
  tiny: "tiny",
  "tiny.en": "tiny.en"
});

export function resolveWhisperCppDtwPreset(modelName = null, modelPath = "") {
  const raw = (typeof modelName === "string" && modelName.trim())
    ? modelName.trim()
    : (typeof modelPath === "string" && modelPath.trim() ? path.basename(modelPath).replace(/^ggml-|\.bin$/gi, "") : "");
  return raw ? (WHISPER_CPP_DTW_PRESETS[raw.toLowerCase()] || null) : null;
}

const SPECIAL_TOKEN_RE = /^\[_[^\]]*\]$/;
const IGNORED_FS_CODES = new Set(["ENOENT", "EACCES", "EPERM", "ENOTDIR", "ELOOP"]);

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function isNonEmptyFile(filePath) {
  if (!filePath || typeof filePath !== "string") return false;
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch (err) {
    if (err && IGNORED_FS_CODES.has(err.code)) return false;
    throw err;
  }
}

/**
 * Resolve runtime whisper.cpp engine directory (~/.vct/engines/whisper.cpp by default).
 */
export function resolveWhisperCppEngineDir(config = {}, env = process.env) {
  if (typeof config?.whisperCppDir === "string" && config.whisperCppDir.trim()) {
    return path.resolve(config.whisperCppDir.trim());
  }
  if (typeof env?.VCT_WHISPER_CPP_DIR === "string" && env.VCT_WHISPER_CPP_DIR.trim()) {
    return path.resolve(env.VCT_WHISPER_CPP_DIR.trim());
  }
  return path.join(os.homedir(), ".vct", "engines", "whisper.cpp");
}

/**
 * Resolve runtime whisper.cpp GGML models directory (~/.vct/models/whisper.cpp by default).
 */
export function resolveWhisperCppModelsDir(config = {}, env = process.env) {
  if (typeof config?.whisperModelsDir === "string" && config.whisperModelsDir.trim()) {
    return path.resolve(config.whisperModelsDir.trim());
  }
  if (typeof env?.VCT_WHISPER_MODELS_DIR === "string" && env.VCT_WHISPER_MODELS_DIR.trim()) {
    return path.resolve(env.VCT_WHISPER_MODELS_DIR.trim());
  }
  return path.join(os.homedir(), ".vct", "models", "whisper.cpp");
}

function collectSiblingLibDirs(filePath) {
  const dir = path.dirname(path.resolve(filePath));
  return fs.existsSync(dir) ? [dir] : [];
}

/**
 * Recursively scan rootDir for whisper-cli(.exe) (preferred) or main(.exe) and sibling shared library directories.
 */
export function scanEngineDirForBinary(rootDir, platform = process.platform) {
  if (!rootDir || !fs.existsSync(rootDir)) return null;
  const preferredNames = platform === "win32" ? ["whisper-cli.exe"] : ["whisper-cli"];
  const fallbackNames = platform === "win32" ? ["main.exe"] : ["main"];
  let preferred = null;
  let fallback = null;
  const libDirSet = new Set();

  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name === "__MACOSX") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.isFile()) continue;
      const cmp = platform === "win32" ? entry.name.toLowerCase() : entry.name;
      if (preferredNames.includes(cmp)) { if (!preferred) preferred = full; libDirSet.add(dir); }
      else if (fallbackNames.includes(cmp)) { if (!fallback) fallback = full; libDirSet.add(dir); }
      else if (/\.(dll|so(\.\d+)*|dylib)$/i.test(entry.name)) { libDirSet.add(dir); }
    }
  };

  walk(path.resolve(rootDir));
  const selected = preferred || fallback;
  return selected ? { path: selected, libDirs: [...libDirSet] } : null;
}

/**
 * Locate whisper.cpp CLI binary via env/config override, ~/.vct/engines/whisper.cpp, or PATH.
 */
export function findWhisperCppBinary({
  config = {},
  env = process.env,
  platform = process.platform,
  pathFinder = findExecutableInPath
} = {}) {
  const envBin = typeof env?.VCT_WHISPER_CPP_BIN === "string" ? env.VCT_WHISPER_CPP_BIN.trim() : "";
  if (envBin && isNonEmptyFile(envBin)) {
    const resolved = path.resolve(envBin);
    return { path: resolved, source: "env", libDirs: collectSiblingLibDirs(resolved) };
  }
  const cfgBin = typeof config?.whisperCppPath === "string" ? config.whisperCppPath.trim() : "";
  if (cfgBin && isNonEmptyFile(cfgBin)) {
    const resolved = path.resolve(cfgBin);
    return { path: resolved, source: "config", libDirs: collectSiblingLibDirs(resolved) };
  }
  const foundInEngine = scanEngineDirForBinary(resolveWhisperCppEngineDir(config, env), platform);
  if (foundInEngine) {
    return { path: foundInEngine.path, source: "engine", libDirs: foundInEngine.libDirs };
  }
  if (typeof pathFinder === "function") {
    const pathBin = pathFinder(["whisper-cli", "whisper-cpp"], env);
    if (pathBin && isNonEmptyFile(pathBin)) {
      const resolved = path.resolve(pathBin);
      return { path: resolved, source: "path", libDirs: collectSiblingLibDirs(resolved) };
    }
  }
  return null;
}

/**
 * Resolve a canonical GGML model filename from a Whisper model name (e.g. "turbo" -> "ggml-large-v3-turbo.bin").
 */
export function findWhisperCppModel(modelName, { config = {}, env = process.env } = {}) {
  if (typeof modelName !== "string" || !modelName.trim()) return null;
  const key = modelName.trim().toLowerCase();
  const primaryFile = WHISPER_CPP_MODEL_FILES[key];
  if (!primaryFile) return null;

  const modelsDir = resolveWhisperCppModelsDir(config, env);
  const candidates = [primaryFile];
  if (!key.endsWith(".en") && WHISPER_CPP_MODEL_FILES[`${key}.en`]) {
    candidates.push(WHISPER_CPP_MODEL_FILES[`${key}.en`]);
  }
  for (const fileName of candidates) {
    const full = path.join(modelsDir, fileName);
    if (isNonEmptyFile(full)) {
      return { modelName: key, fileName, path: full, sizeBytes: fs.statSync(full).size };
    }
  }
  return null;
}

/**
 * Validate and normalize requested whisperBackend ("auto" | "whisper.cpp" | "faster-whisper").
 */
export function normalizeWhisperBackend(rawBackend) {
  const value = rawBackend === undefined || rawBackend === null ? "auto" : rawBackend;
  if (typeof value !== "string" || !VALID_WHISPER_BACKENDS.has(value.trim().toLowerCase())) {
    throw new TypeError(
      `Invalid whisperBackend "${String(rawBackend)}". Expected one of: ${Array.from(VALID_WHISPER_BACKENDS).join(", ")}`
    );
  }
  return value.trim().toLowerCase();
}

/**
 * Infer active whisper.cpp compute backend from stderr/stdout startup logs.
 */
export function parseWhisperCppBackendFromLogs(text = "") {
  const raw = String(text || "");
  if (/ggml_vulkan|using vulkan|vulkan\d?\s*:/i.test(raw)) return "vulkan";
  if (/ggml_metal|using metal/i.test(raw)) return "metal";
  if (/ggml_cuda|using cuda|cublas/i.test(raw)) return "cuda";
  if (/ggml_hip|rocm/i.test(raw)) return "rocm";
  return "cpu";
}

function finalizeWord(word) {
  const startSec = round3(Math.max(0, word.startMs / 1000));
  const endSec = round3(Math.max(startSec, word.endMs / 1000));
  const prob = word.probCount > 0 ? round3(word.probSum / word.probCount) : 1.0;
  return { word: word.text, startSec, endSec, start: startSec, end: endSec, probability: prob };
}

/**
 * Parse whisper.cpp `-ojf` JSON output (UTF-8 BOM safe) into word-level timestamps matching faster-whisper schema.
 */
export function parseWhisperCppJsonOutput(
  jsonPayload,
  { fallbackLanguage = "en", fallbackModelName = null, backend = "cpu" } = {}
) {
  let payload = jsonPayload;
  if (typeof jsonPayload === "string") {
    try {
      payload = JSON.parse(jsonPayload.replace(/^\uFEFF/, ""));
    } catch (err) {
      throw new Error(`Malformed whisper.cpp JSON output: ${err.message}`, { cause: err });
    }
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TypeError("whisper.cpp JSON output must be a JSON object");
  }

  const segments = Array.isArray(payload.transcription) ? payload.transcription : [];
  const words = [];
  let maxEndMs = 0;
  let prevEndSec = 0;
  const pushWord = (wordObj) => {
    if (!wordObj) return;
    const w = finalizeWord(wordObj);
    if (w.startSec < prevEndSec) { w.startSec = prevEndSec; w.start = prevEndSec; }
    if (w.endSec <= w.startSec) return;
    prevEndSec = w.endSec;
    if (w.endSec * 1000 > maxEndMs) maxEndMs = w.endSec * 1000;
    words.push(w);
  };

  for (const seg of segments) {
    const tokens = Array.isArray(seg?.tokens) ? seg.tokens : [];
    let current = null;
    for (const tok of tokens) {
      const rawText = typeof tok?.text === "string" ? tok.text : "";
      const trimmed = rawText.trim();
      if (!trimmed || SPECIAL_TOKEN_RE.test(trimmed)) continue;

      const fromMs = Number.isFinite(Number(tok?.offsets?.from)) ? Number(tok.offsets.from) : 0;
      const toMs = Number.isFinite(Number(tok?.offsets?.to)) ? Number(tok.offsets.to) : fromMs;
      const hasProb = Number.isFinite(Number(tok?.p));

      if (!current || /^\s/.test(rawText)) {
        pushWord(current);
        current = { text: trimmed, startMs: fromMs, endMs: Math.max(fromMs, toMs), probSum: hasProb ? Number(tok.p) : 0, probCount: hasProb ? 1 : 0 };
      } else {
        current.text += trimmed;
        current.endMs = Math.max(current.endMs, toMs);
        if (hasProb) { current.probSum += Number(tok.p); current.probCount += 1; }
      }
    }
    pushWord(current);
  }

  const language =
    typeof payload?.result?.language === "string" && payload.result.language.trim()
      ? payload.result.language.trim()
      : fallbackLanguage;
  return {
    engine: "whisper.cpp",
    backend,
    model: fallbackModelName,
    language,
    durationSec: maxEndMs > 0 ? round3(maxEndMs / 1000) : 0,
    text: words.map((w) => w.word).join(" "),
    words
  };
}

/**
 * Run word-level transcription via native whisper.cpp (`whisper-cli`), auto-converting audio to 16kHz mono PCM WAV if needed.
 */
export async function runWhisperCppTranscribe({
  audioPath, modelPath, binaryPath, language = "en", initialPrompt = "", outputBasePath,
  enableDtw = true, modelName = null, useGpu = true, timeoutMs = 600_000, libDirs = [],
  config = {}, env = process.env, execProgressFn = execBinaryWithProgress,
  ffmpegResolver = resolveFfmpegWithLibx264, onLog = null
} = {}) {
  if (!audioPath || !isNonEmptyFile(audioPath)) throw new Error(`whisper.cpp audio file not found or empty: ${audioPath}`);
  if (!modelPath || !isNonEmptyFile(modelPath)) throw new Error(`whisper.cpp GGML model not found or empty: ${modelPath}`);
  if (!binaryPath || !isNonEmptyFile(binaryPath)) throw new Error(`whisper.cpp binary not found or empty: ${binaryPath}`);
  if (typeof outputBasePath !== "string" || !outputBasePath.trim()) {
    throw new TypeError("runWhisperCppTranscribe requires a non-empty outputBasePath");
  }

  const resolvedAudio = path.resolve(audioPath);
  const resolvedOutBase = path.resolve(outputBasePath);
  const rawJsonPath = `${resolvedOutBase}.json`;
  const effectiveModelName = (typeof modelName === "string" && modelName.trim())
    ? modelName.trim()
    : path.basename(modelPath).replace(/^ggml-|\.bin$/gi, "");
  const dtwPreset = enableDtw ? resolveWhisperCppDtwPreset(effectiveModelName, modelPath) : null;
  fs.mkdirSync(path.dirname(resolvedOutBase), { recursive: true });

  const wavInfo = readWavInfo(resolvedAudio);
  const needsConvert = !wavInfo || wavInfo.sampleRate !== 16000 || wavInfo.channels !== 1;
  let effectiveWav = resolvedAudio;
  let tempWav = null;

  try {
    if (needsConvert) {
      const ffmpegPath = config?.ffmpegPath || ffmpegResolver({ env })?.path || "ffmpeg";
      tempWav = `${resolvedOutBase}.16k_mono.wav`;
      await execProgressFn(
        ffmpegPath,
        ["-y", "-i", resolvedAudio, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", tempWav],
        { env, timeoutMs: Math.min(timeoutMs, 120_000) }
      );
      effectiveWav = tempWav;
    }

    const args = ["-m", path.resolve(modelPath), "-f", effectiveWav, "-l", (typeof language === "string" && language.trim()) ? language.trim() : "en", "-ojf", "-of", resolvedOutBase];
    if (dtwPreset) args.push("-nfa", "-dtw", dtwPreset, "-sow", "-sns");
    if (typeof initialPrompt === "string" && initialPrompt.trim()) {
      args.push("--prompt", initialPrompt.trim().slice(0, 1200));
    }
    if (!useGpu) args.push("-ng");

    const runRes = await execProgressFn(path.resolve(binaryPath), args, { env: buildLibraryEnv(libDirs, env), timeoutMs });
    const detectedBackend = parseWhisperCppBackendFromLogs(`${runRes?.stderr || ""}\n${runRes?.stdout || ""}`);
    if (typeof onLog === "function") onLog(`whisper.cpp backend=${detectedBackend} model=${effectiveModelName}${dtwPreset ? ` dtw=${dtwPreset}` : ""}`);

    if (!fs.existsSync(rawJsonPath)) {
      throw new Error(`whisper.cpp exited 0 but did not produce expected JSON output: ${rawJsonPath}`);
    }
    const parsed = parseWhisperCppJsonOutput(fs.readFileSync(rawJsonPath, "utf8"), {
      fallbackLanguage: language || "en", fallbackModelName: effectiveModelName, backend: detectedBackend
    });
    return { ...parsed, modelName: effectiveModelName, dtwPreset, rawJsonPath };
  } finally {
    if (tempWav && fs.existsSync(tempWav)) {
      try { fs.rmSync(tempWav, { force: true }); } catch { /* ignore temp cleanup failure */ }
    }
  }
}

/**
 * Run frame-accurate DTW word-level alignment independently on each segment WAV (`-nfa -dtw <preset> -sow -sns`, no prompt echo).
 */
export async function runWhisperCppPerSegment({
  segments, modelPath, binaryPath, language = "en", ffmpegPath = null, useGpu = true,
  timeoutMs = 600_000, libDirs = [], modelName = null, enableDtw = true, config = {},
  env = process.env, execProgressFn = execBinaryWithProgress, ffmpegResolver = resolveFfmpegWithLibx264, onLog = null
} = {}) {
  if (!Array.isArray(segments) || segments.length === 0) throw new TypeError("runWhisperCppPerSegment requires a non-empty segments array");
  if (!modelPath || !isNonEmptyFile(modelPath)) throw new Error(`whisper.cpp GGML model not found or empty: ${modelPath}`);
  if (!binaryPath || !isNonEmptyFile(binaryPath)) throw new Error(`whisper.cpp binary not found or empty: ${binaryPath}`);
  const effectiveModelName = (typeof modelName === "string" && modelName.trim())
    ? modelName.trim()
    : path.basename(modelPath).replace(/^ggml-|\.bin$/gi, "");
  const effectiveLang = (typeof language === "string" && language.trim()) ? language.trim() : "en";
  const effectiveFfmpeg = ffmpegPath || config?.ffmpegPath || ffmpegResolver({ env })?.path || "ffmpeg";
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-whisper-seg-"));
  const allWords = [];
  let detectedBackend = "cpu";
  let dtwPreset = enableDtw ? resolveWhisperCppDtwPreset(effectiveModelName, modelPath) : null;
  let maxEndSec = 0;
  try {
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i];
      const segStart = Number(seg?.startSec);
      const segEnd = Number(seg?.endSec);
      if (!seg?.audioPath || !isNonEmptyFile(seg.audioPath)) throw new Error(`Segment audio file not found or empty: ${seg?.audioPath}`);
      if (!Number.isFinite(segStart) || !Number.isFinite(segEnd) || segEnd <= segStart) {
        throw new RangeError(`Segment ${seg?.id || i} has invalid time bounds [${seg?.startSec}, ${seg?.endSec}]`);
      }
      const segBase = path.join(tempDir, `seg_${String(i).padStart(4, "0")}`);
      const resolvedAudio = path.resolve(seg.audioPath);
      const wavInfo = readWavInfo(resolvedAudio);
      let effectiveWav = resolvedAudio;
      if (!wavInfo || wavInfo.sampleRate !== 16000 || wavInfo.channels !== 1) {
        effectiveWav = `${segBase}.16k_mono.wav`;
        await execProgressFn(
          effectiveFfmpeg,
          ["-y", "-i", resolvedAudio, "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", effectiveWav],
          { env, timeoutMs: Math.min(timeoutMs, 120_000) }
        );
      }
      const res = await runWhisperCppTranscribe({
        audioPath: effectiveWav, modelPath, binaryPath, language: effectiveLang, initialPrompt: "",
        outputBasePath: segBase, enableDtw, modelName: effectiveModelName, useGpu, timeoutMs,
        libDirs, config, env, execProgressFn, ffmpegResolver, onLog
      });
      if (res.backend && res.backend !== "cpu") detectedBackend = res.backend;
      else if (i === 0 && res.backend) detectedBackend = res.backend;
      if (res.dtwPreset) dtwPreset = res.dtwPreset;
      let segCursor = segStart;
      for (const w of Array.isArray(res.words) ? res.words : []) {
        const s = round3(Math.max(segCursor, Math.min(segEnd, segStart + Number(w.startSec))));
        const e = round3(Math.max(segStart, Math.min(segEnd, segStart + Number(w.endSec))));
        if (e <= s) continue;
        segCursor = e;
        allWords.push({ ...w, startSec: s, endSec: e, start: s, end: e, ...(seg.id ? { segmentId: seg.id } : {}) });
      }
      if (segEnd > maxEndSec) maxEndSec = segEnd;
    }
    return {
      engine: "whisper.cpp", backend: detectedBackend, model: effectiveModelName, modelName: effectiveModelName,
      dtwPreset, mode: "per-segment-dtw", segmentCount: segments.length, language: effectiveLang,
      durationSec: round3(maxEndSec), text: allWords.map((w) => w.word).join(" "), words: allWords
    };
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

/**
 * Lightweight disk-only probe of installed whisper.cpp binary and GGML models.
 */
export function probeWhisperCppInstallation(config = {}, env = process.env, { platform = process.platform } = {}) {
  const binDir = resolveWhisperCppEngineDir(config, env);
  const modelsDir = resolveWhisperCppModelsDir(config, env);
  const bin = findWhisperCppBinary({ config, env, platform });
  const installedModels = [];
  const modelPaths = {};

  for (const [name, fileName] of Object.entries(WHISPER_CPP_MODEL_FILES)) {
    const full = path.join(modelsDir, fileName);
    if (isNonEmptyFile(full)) {
      installedModels.push(name);
      modelPaths[name] = full;
    }
  }

  return {
    binDir,
    modelsDir,
    binaryFound: Boolean(bin),
    binaryPath: bin?.path || null,
    binarySource: bin?.source || null,
    libDirs: bin?.libDirs || [],
    installedModels,
    modelPaths,
    modelsFound: installedModels.length > 0
  };
}
