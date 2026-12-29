import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const RESOLUTION_RE = /^(\d{2,5})x(\d{2,5})$/;
export const RESOLUTION_MIN = 64;
export const RESOLUTION_MAX = 16384;

export const VALID_ENGINES = new Set([
  "ffmpeg",
  "hyperframes",
  "blender"
]);

export const VALID_WHISPER_MODELS = new Set([
  "tiny",
  "base",
  "small",
  "medium",
  "large-v3",
  "turbo"
]);

export const VALID_WHISPER_BACKENDS = new Set([
  "auto",
  "whisper.cpp",
  "faster-whisper"
]);

export const VALID_TTS_BACKENDS = new Set([
  "auto",
  "vulkan",
  "cpu",
  "metal"
]);

export const VALID_TTS_QUANTIZATIONS = new Set([
  "auto",
  "q8_0",
  "bf16"
]);

export const VALID_TTS_MODES = new Set([
  "managed_http",
  "external_http",
  "oneshot"
]);

export const DEFAULT_CONFIG = Object.freeze({
  defaultResolution: "1920x1080",
  verticalAspect: "1080x1920",
  defaultFps: 30,
  defaultEngine: "hyperframes",
  whisperModel: "base",
  whisperBackend: "auto",
  whisperCppPath: null,
  whisperCppDir: null,
  whisperModelsDir: null,
  minSilenceMs: 450,
  smokeTestSeconds: 10,
  requireBrandSystem: true,
  requireStoryboardGate: true,
  pythonPath: null,
  ffmpegPath: null,
  ffprobePath: null,
  chromePath: null,
  blenderPath: null,
  ttsQuantization: "auto",
  ttsBackend: "auto",
  ttsMode: "managed_http",
  ttsServerUrl: null,
  ttsIdleTimeoutMs: 300000,
  ttsAutoStopAfterRender: true,
  ttsBinDir: null,
  ttsCacheDir: null,
  maxJobAgeDays: 60,
  maxDatabaseSizeMB: 250
});

function parseNonNegativeInt(val) {
  if (val === undefined || val === null || val === "") return null;
  if (typeof val === "number") {
    return Number.isSafeInteger(val) && val >= 0 ? val : null;
  }
  const trimmed = String(val).trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number.parseInt(trimmed, 10);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function parsePositiveInt(val) {
  const parsed = parseNonNegativeInt(val);
  return parsed !== null && parsed > 0 ? parsed : null;
}

function parseOptionalBool(val) {
  if (typeof val === "boolean") return val;
  if (typeof val === "string") {
    const lower = val.trim().toLowerCase();
    if (lower === "true" || lower === "1") return true;
    if (lower === "false" || lower === "0") return false;
  }
  return null;
}

function parseResolution(val) {
  if (typeof val !== "string") return null;
  const trimmed = val.trim().toLowerCase();
  const match = RESOLUTION_RE.exec(trimmed);
  if (!match) return null;
  const w = Number.parseInt(match[1], 10);
  const h = Number.parseInt(match[2], 10);
  if (w < RESOLUTION_MIN || h < RESOLUTION_MIN || w > RESOLUTION_MAX || h > RESOLUTION_MAX) return null;
  return `${w}x${h}`;
}

function parseOptionalPath(val) {
  if (val === null) return null;
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseHttpUrl(val) {
  if (val === null) return null;
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return undefined;
    return trimmed.replace(/\/+$/, "");
  } catch {
    return undefined;
  }
}

/**
 * Resolve runtime Higgs Audio v3 GGUF cache directory (~/.vct/models/higgs-audio-v3 by default).
 */
export function resolveTtsCacheDir(config = {}, env = process.env) {
  if (typeof config?.ttsCacheDir === "string" && config.ttsCacheDir.trim()) {
    return path.resolve(config.ttsCacheDir.trim());
  }
  if (typeof env?.VCT_TTS_CACHE_DIR === "string" && env.VCT_TTS_CACHE_DIR.trim()) {
    return path.resolve(env.VCT_TTS_CACHE_DIR.trim());
  }
  return path.join(os.homedir(), ".vct", "models", "higgs-audio-v3");
}

/**
 * Resolve runtime audio.cpp binaries directory (~/.vct/engines/audio.cpp by default).
 */
export function resolveTtsBinDir(config = {}, env = process.env) {
  if (typeof config?.ttsBinDir === "string" && config.ttsBinDir.trim()) {
    return path.resolve(config.ttsBinDir.trim());
  }
  if (typeof env?.VCT_AUDIOCPP_DIR === "string" && env.VCT_AUDIOCPP_DIR.trim()) {
    return path.resolve(env.VCT_AUDIOCPP_DIR.trim());
  }
  return path.join(os.homedir(), ".vct", "engines", "audio.cpp");
}

/**
 * Resolve global vct.json path via VCT_CONFIG_PATH or ~/.vct/vct.json (never workspace-local).
 */
export function resolveGlobalConfigPath(env = process.env) {
  if (env?.VCT_CONFIG_PATH && env.VCT_CONFIG_PATH.trim()) {
    return path.resolve(env.VCT_CONFIG_PATH.trim());
  }
  return path.join(os.homedir(), ".vct", "vct.json");
}

/**
 * Resolve per-project .agents/vct.json path.
 */
export function resolveProjectConfigPath(cwd = process.cwd()) {
  if (!cwd || typeof cwd !== "string") return null;
  return path.join(path.resolve(cwd), ".agents", "vct.json");
}

function readJsonObject(filePath, warnings, { allowMalformedConfig = false } = {}) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  let raw;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    const msg = `Failed to read config file "${filePath}": ${err.message}`;
    if (!allowMalformedConfig) throw new Error(msg);
    warnings.push(msg);
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch (err) {
    const msg = `Malformed JSON in config file "${filePath}": ${err.message}`;
    if (!allowMalformedConfig) throw new Error(msg);
    warnings.push(msg);
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    const msg = `Invalid config file "${filePath}": expected a JSON object`;
    if (!allowMalformedConfig) throw new Error(msg);
    warnings.push(msg);
    return null;
  }
  return parsed;
}

/**
 * Read and parse a required JSON object file, throwing an error with the file path on failure.
 */
export function readJsonObjectStrict(filePath, label = "JSON") {
  let raw;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    throw new Error(`Failed to read ${label} file "${filePath}": ${err.message}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch (err) {
    throw new Error(`Malformed ${label} JSON in "${filePath}": ${err.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Invalid ${label} in "${filePath}": expected a JSON object`);
  }
  return parsed;
}

/**
 * Create global vct.json with documented defaults if it does not yet exist.
 */
export function ensureGlobalConfigFile(globalPath) {
  if (!globalPath) return false;
  if (fs.existsSync(globalPath)) return true;
  fs.mkdirSync(path.dirname(globalPath), { recursive: true });
  try {
    fs.writeFileSync(globalPath, JSON.stringify(DEFAULT_CONFIG, null, 2) + "\n", {
      encoding: "utf8",
      flag: "wx"
    });
    return true;
  } catch (err) {
    if (err?.code === "EEXIST") return true;
    throw new Error(`Failed to initialize global config at "${globalPath}": ${err.message}`);
  }
}

function applyConfigLayer(target, layer) {
  if (!layer || typeof layer !== "object") return;

  for (const resField of ["defaultResolution", "verticalAspect"]) {
    if (Object.hasOwn(layer, resField)) {
      const parsed = parseResolution(layer[resField]);
      if (parsed !== null) target[resField] = parsed;
    }
  }

  for (const posField of ["defaultFps", "minSilenceMs", "smokeTestSeconds"]) {
    if (Object.hasOwn(layer, posField)) {
      const parsed = parsePositiveInt(layer[posField]);
      if (parsed !== null) target[posField] = parsed;
    }
  }

  for (const nonNegField of ["ttsIdleTimeoutMs", "maxJobAgeDays", "maxDatabaseSizeMB"]) {
    if (Object.hasOwn(layer, nonNegField)) {
      const parsed = parseNonNegativeInt(layer[nonNegField]);
      if (parsed !== null) target[nonNegField] = parsed;
    }
  }

  for (const boolField of ["requireBrandSystem", "requireStoryboardGate", "ttsAutoStopAfterRender"]) {
    if (Object.hasOwn(layer, boolField)) {
      const parsed = parseOptionalBool(layer[boolField]);
      if (parsed !== null) target[boolField] = parsed;
    }
  }

  if (Object.hasOwn(layer, "defaultEngine") && typeof layer.defaultEngine === "string") {
    const engine = layer.defaultEngine.trim().toLowerCase();
    if (VALID_ENGINES.has(engine)) target.defaultEngine = engine;
  }

  if (Object.hasOwn(layer, "whisperModel") && typeof layer.whisperModel === "string") {
    const model = layer.whisperModel.trim().toLowerCase();
    if (model === "auto" || VALID_WHISPER_MODELS.has(model)) target.whisperModel = model;
  }

  if (Object.hasOwn(layer, "whisperBackend") && typeof layer.whisperBackend === "string") {
    const wb = layer.whisperBackend.trim().toLowerCase();
    if (VALID_WHISPER_BACKENDS.has(wb)) target.whisperBackend = wb;
  }

  if (Object.hasOwn(layer, "ttsQuantization") && typeof layer.ttsQuantization === "string") {
    const quant = layer.ttsQuantization.trim().toLowerCase();
    if (VALID_TTS_QUANTIZATIONS.has(quant)) target.ttsQuantization = quant;
  }

  if (Object.hasOwn(layer, "ttsBackend") && typeof layer.ttsBackend === "string") {
    const backend = layer.ttsBackend.trim().toLowerCase();
    if (VALID_TTS_BACKENDS.has(backend)) target.ttsBackend = backend;
  }

  if (Object.hasOwn(layer, "ttsMode") && typeof layer.ttsMode === "string") {
    const mode = layer.ttsMode.trim().toLowerCase();
    if (VALID_TTS_MODES.has(mode)) target.ttsMode = mode;
  }

  if (Object.hasOwn(layer, "ttsServerUrl")) {
    const parsed = parseHttpUrl(layer.ttsServerUrl);
    if (parsed !== undefined) target.ttsServerUrl = parsed;
  }

  for (const pathField of ["pythonPath", "ffmpegPath", "ffprobePath", "chromePath", "blenderPath", "whisperCppPath", "whisperCppDir", "whisperModelsDir", "ttsBinDir", "ttsCacheDir"]) {
    if (Object.hasOwn(layer, pathField)) {
      const parsed = parseOptionalPath(layer[pathField]);
      if (parsed !== undefined) target[pathField] = parsed;
    }
  }
}

/**
 * Load effective configuration following precedence:
 * built-in defaults < global vct.json < per-project .agents/vct.json < environment variables.
 */
export function loadConfig({
  cwd = process.cwd(),
  env = process.env,
  createGlobalIfMissing = false,
  allowMalformedConfig = false
} = {}) {
  if (typeof allowMalformedConfig !== "boolean") {
    throw new TypeError("loadConfig allowMalformedConfig must be a boolean");
  }
  const effective = { ...DEFAULT_CONFIG };
  const warnings = [];

  const globalPath = resolveGlobalConfigPath(env);
  if (createGlobalIfMissing) {
    ensureGlobalConfigFile(globalPath);
  }
  const globalLayer = readJsonObject(globalPath, warnings, { allowMalformedConfig });
  applyConfigLayer(effective, globalLayer);

  const projectPath = resolveProjectConfigPath(cwd);
  const projectLayer = readJsonObject(projectPath, warnings, { allowMalformedConfig });
  applyConfigLayer(effective, projectLayer);

  const envLayer = {};
  if (env.VCT_DEFAULT_RESOLUTION) envLayer.defaultResolution = env.VCT_DEFAULT_RESOLUTION;
  if (env.VCT_VERTICAL_ASPECT) envLayer.verticalAspect = env.VCT_VERTICAL_ASPECT;
  if (env.VCT_DEFAULT_FPS) envLayer.defaultFps = env.VCT_DEFAULT_FPS;
  if (env.VCT_DEFAULT_ENGINE) envLayer.defaultEngine = env.VCT_DEFAULT_ENGINE;
  if (env.VCT_WHISPER_MODEL) envLayer.whisperModel = env.VCT_WHISPER_MODEL;
  if (env.VCT_WHISPER_BACKEND) envLayer.whisperBackend = env.VCT_WHISPER_BACKEND;
  if (env.VCT_WHISPER_CPP_BIN) envLayer.whisperCppPath = env.VCT_WHISPER_CPP_BIN;
  if (env.VCT_WHISPER_CPP_DIR) envLayer.whisperCppDir = env.VCT_WHISPER_CPP_DIR;
  if (env.VCT_WHISPER_MODELS_DIR) envLayer.whisperModelsDir = env.VCT_WHISPER_MODELS_DIR;
  if (env.VCT_MIN_SILENCE_MS) envLayer.minSilenceMs = env.VCT_MIN_SILENCE_MS;
  if (env.VCT_SMOKE_TEST_SECONDS) envLayer.smokeTestSeconds = env.VCT_SMOKE_TEST_SECONDS;
  if (env.VCT_REQUIRE_BRAND_SYSTEM) envLayer.requireBrandSystem = env.VCT_REQUIRE_BRAND_SYSTEM;
  if (env.VCT_REQUIRE_STORYBOARD_GATE) envLayer.requireStoryboardGate = env.VCT_REQUIRE_STORYBOARD_GATE;
  if (env.VCT_PYTHON_PATH) envLayer.pythonPath = env.VCT_PYTHON_PATH;
  if (env.VCT_FFMPEG_PATH) envLayer.ffmpegPath = env.VCT_FFMPEG_PATH;
  if (env.VCT_FFPROBE_PATH) envLayer.ffprobePath = env.VCT_FFPROBE_PATH;
  if (env.VCT_CHROME_PATH) envLayer.chromePath = env.VCT_CHROME_PATH;
  if (env.VCT_BLENDER_PATH) envLayer.blenderPath = env.VCT_BLENDER_PATH;
  if (env.VCT_TTS_QUANTIZATION) envLayer.ttsQuantization = env.VCT_TTS_QUANTIZATION;
  if (env.VCT_TTS_BACKEND) envLayer.ttsBackend = env.VCT_TTS_BACKEND;
  if (env.VCT_TTS_MODE) envLayer.ttsMode = env.VCT_TTS_MODE;
  if (env.VCT_TTS_SERVER_URL) envLayer.ttsServerUrl = env.VCT_TTS_SERVER_URL;
  if (env.VCT_TTS_IDLE_TIMEOUT_MS) envLayer.ttsIdleTimeoutMs = env.VCT_TTS_IDLE_TIMEOUT_MS;
  if (env.VCT_TTS_AUTO_STOP_AFTER_RENDER) envLayer.ttsAutoStopAfterRender = env.VCT_TTS_AUTO_STOP_AFTER_RENDER;
  if (env.VCT_AUDIOCPP_DIR) envLayer.ttsBinDir = env.VCT_AUDIOCPP_DIR;
  if (env.VCT_TTS_CACHE_DIR) envLayer.ttsCacheDir = env.VCT_TTS_CACHE_DIR;
  if (env.VCT_MAX_JOB_AGE_DAYS) envLayer.maxJobAgeDays = env.VCT_MAX_JOB_AGE_DAYS;
  if (env.VCT_MAX_DATABASE_SIZE_MB) envLayer.maxDatabaseSizeMB = env.VCT_MAX_DATABASE_SIZE_MB;

  applyConfigLayer(effective, envLayer);

  return {
    ...effective,
    _sources: {
      globalPath,
      projectPath,
      globalLoaded: Boolean(globalLayer),
      projectLoaded: Boolean(projectLayer),
      warnings
    }
  };
}
