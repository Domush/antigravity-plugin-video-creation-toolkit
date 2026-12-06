import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const VALID_ENGINES = new Set([
  "ffmpeg",
  "hyperframes",
  "remotion",
  "p5",
  "threejs",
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

export const VALID_TTS_BACKENDS = new Set([
  "onnx",
  "torch",
  "auto"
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
  minSilenceMs: 450,
  smokeTestSeconds: 10,
  requireBrandSystem: true,
  requireStoryboardGate: true,
  pythonPath: null,
  ffmpegPath: null,
  ffprobePath: null,
  chromePath: null,
  blenderPath: null,
  ttsModel: "0.6b",
  ttsBackend: "onnx",
  ttsMode: "managed_http",
  ttsServerUrl: null,
  ttsIdleTimeoutMs: 300000,
  ttsAutoStopAfterRender: true,
  ttsCacheDir: null,
  ttsRepoDir: null,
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
  const match = /^(\d{3,5})x(\d{3,5})$/.exec(trimmed);
  if (!match) return null;
  const w = Number.parseInt(match[1], 10);
  const h = Number.parseInt(match[2], 10);
  if (w < 64 || h < 64 || w > 16384 || h > 16384) return null;
  return `${w}x${h}`;
}

function parseOptionalPath(val) {
  if (val === null) return null;
  if (typeof val !== "string") return undefined;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseTtsModel(val) {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === "0.6b" || lower === "0.1b") return lower;
  return trimmed;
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
 * Resolve runtime TTS model cache directory (~/.vct/models/audio8-tts by default).
 */
export function resolveTtsCacheDir(config = {}, env = process.env) {
  if (typeof config?.ttsCacheDir === "string" && config.ttsCacheDir.trim()) {
    return path.resolve(config.ttsCacheDir.trim());
  }
  if (typeof env?.VCT_TTS_CACHE_DIR === "string" && env.VCT_TTS_CACHE_DIR.trim()) {
    return path.resolve(env.VCT_TTS_CACHE_DIR.trim());
  }
  return path.join(os.homedir(), ".vct", "models", "audio8-tts");
}

/**
 * Resolve runtime Audio8_TTS engine repository directory (~/.vct/engines/Audio8_TTS by default).
 */
export function resolveTtsRepoDir(config = {}, env = process.env) {
  if (typeof config?.ttsRepoDir === "string" && config.ttsRepoDir.trim()) {
    return path.resolve(config.ttsRepoDir.trim());
  }
  if (typeof env?.VCT_AUDIO8_REPO === "string" && env.VCT_AUDIO8_REPO.trim()) {
    return path.resolve(env.VCT_AUDIO8_REPO.trim());
  }
  return path.join(os.homedir(), ".vct", "engines", "Audio8_TTS");
}

/**
 * Resolve global vct.json path (colocated with DB when custom dbPath or VCT_DB_PATH is set).
 */
export function resolveGlobalConfigPath(env = process.env, dbPath = null) {
  if (env.VCT_CONFIG_PATH && env.VCT_CONFIG_PATH.trim()) {
    return path.resolve(env.VCT_CONFIG_PATH.trim());
  }
  if (dbPath && typeof dbPath === "string" && dbPath.trim()) {
    return path.join(path.dirname(path.resolve(dbPath.trim())), "vct.json");
  }
  if (env.VCT_DB_PATH && env.VCT_DB_PATH.trim()) {
    return path.join(path.dirname(path.resolve(env.VCT_DB_PATH.trim())), "vct.json");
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

function readJsonObject(filePath, warnings) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  let raw;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    warnings.push(`Failed to read config file "${filePath}": ${err.message}`);
    return null;
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    warnings.push(`Malformed JSON in config file "${filePath}": ${err.message}`);
    return null;
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    warnings.push(`Invalid config file "${filePath}": expected a JSON object`);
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
    parsed = JSON.parse(raw);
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
    if (VALID_WHISPER_MODELS.has(model)) target.whisperModel = model;
  }

  if (Object.hasOwn(layer, "ttsModel")) {
    const model = parseTtsModel(layer.ttsModel);
    if (model !== null) target.ttsModel = model;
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

  for (const pathField of ["pythonPath", "ffmpegPath", "ffprobePath", "chromePath", "blenderPath", "ttsCacheDir", "ttsRepoDir"]) {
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
export function loadConfig({ cwd = process.cwd(), env = process.env, dbPath = null, createGlobalIfMissing = false } = {}) {
  const effective = { ...DEFAULT_CONFIG };
  const warnings = [];

  const globalPath = resolveGlobalConfigPath(env, dbPath);
  if (createGlobalIfMissing) {
    ensureGlobalConfigFile(globalPath);
  }
  const globalLayer = readJsonObject(globalPath, warnings);
  applyConfigLayer(effective, globalLayer);

  const projectPath = resolveProjectConfigPath(cwd);
  const projectLayer = readJsonObject(projectPath, warnings);
  applyConfigLayer(effective, projectLayer);

  const envLayer = {};
  if (env.VCT_DEFAULT_RESOLUTION) envLayer.defaultResolution = env.VCT_DEFAULT_RESOLUTION;
  if (env.VCT_VERTICAL_ASPECT) envLayer.verticalAspect = env.VCT_VERTICAL_ASPECT;
  if (env.VCT_DEFAULT_FPS) envLayer.defaultFps = env.VCT_DEFAULT_FPS;
  if (env.VCT_DEFAULT_ENGINE) envLayer.defaultEngine = env.VCT_DEFAULT_ENGINE;
  if (env.VCT_WHISPER_MODEL) envLayer.whisperModel = env.VCT_WHISPER_MODEL;
  if (env.VCT_MIN_SILENCE_MS) envLayer.minSilenceMs = env.VCT_MIN_SILENCE_MS;
  if (env.VCT_SMOKE_TEST_SECONDS) envLayer.smokeTestSeconds = env.VCT_SMOKE_TEST_SECONDS;
  if (env.VCT_REQUIRE_BRAND_SYSTEM) envLayer.requireBrandSystem = env.VCT_REQUIRE_BRAND_SYSTEM;
  if (env.VCT_REQUIRE_STORYBOARD_GATE) envLayer.requireStoryboardGate = env.VCT_REQUIRE_STORYBOARD_GATE;
  if (env.VCT_PYTHON_PATH) envLayer.pythonPath = env.VCT_PYTHON_PATH;
  if (env.VCT_FFMPEG_PATH) envLayer.ffmpegPath = env.VCT_FFMPEG_PATH;
  if (env.VCT_FFPROBE_PATH) envLayer.ffprobePath = env.VCT_FFPROBE_PATH;
  if (env.VCT_CHROME_PATH) envLayer.chromePath = env.VCT_CHROME_PATH;
  if (env.VCT_BLENDER_PATH) envLayer.blenderPath = env.VCT_BLENDER_PATH;
  if (env.VCT_TTS_MODEL) envLayer.ttsModel = env.VCT_TTS_MODEL;
  if (env.VCT_TTS_BACKEND) envLayer.ttsBackend = env.VCT_TTS_BACKEND;
  if (env.VCT_TTS_MODE) envLayer.ttsMode = env.VCT_TTS_MODE;
  if (env.VCT_TTS_SERVER_URL) envLayer.ttsServerUrl = env.VCT_TTS_SERVER_URL;
  if (env.VCT_TTS_IDLE_TIMEOUT_MS) envLayer.ttsIdleTimeoutMs = env.VCT_TTS_IDLE_TIMEOUT_MS;
  if (env.VCT_TTS_AUTO_STOP_AFTER_RENDER) envLayer.ttsAutoStopAfterRender = env.VCT_TTS_AUTO_STOP_AFTER_RENDER;
  if (env.VCT_TTS_CACHE_DIR) envLayer.ttsCacheDir = env.VCT_TTS_CACHE_DIR;
  if (env.VCT_AUDIO8_REPO) envLayer.ttsRepoDir = env.VCT_AUDIO8_REPO;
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
