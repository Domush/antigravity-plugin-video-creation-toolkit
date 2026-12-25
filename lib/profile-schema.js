import { VALID_ENGINES, VALID_TTS_BACKENDS, VALID_TTS_QUANTIZATIONS } from "./config.js";

export const PROFILE_SCHEMA_VERSION = 2;
export const PROFILE_FILENAME = "profile.json";
export const LEGACY_BRAND_FILENAME = "brand-design-system.json";

export const AXIS_NAMES = Object.freeze(["format", "theme", "medium", "editorial"]);
export const CAPTION_STYLES = Object.freeze(["none", "clean", "bold-highlight", "karaoke", "boxed"]);
export const CAPTION_POSITIONS = Object.freeze([
  "top-center",
  "center",
  "bottom-center",
  "safe-lower",
  "bottom-left",
  "bottom-right"
]);
export const THEME_SOURCES = Object.freeze([
  "builtin",
  "hyperframes-frame-preset",
  "awesome-design-md",
  "url-capture",
  "reference-video",
  "custom"
]);
export const MEDIUM_RUNTIMES = Object.freeze([
  "gsap-dom",
  "p5",
  "threejs",
  "lottie",
  "anime-svg",
  "d3",
  "shiki",
  "webgpu",
  "webgl",
  "pixelfx",
  "blender-cycles",
  "ffmpeg-filter"
]);
export const FONT_AUDIT_STATUSES = Object.freeze(["bundled", "pending", "downloaded", "mapped", "passthrough"]);
export const CANONICAL_SFX_KEYS = Object.freeze(["pack", "ambienceDb", "transitionDb", "accentDb", "bgmDuckDb"]);
export const UNSAFE_KEYS = Object.freeze(new Set(["__proto__", "constructor", "prototype"]));

const METADATA_KEYS = new Set(["id", "name", "description"]);
const PROFILE_TOP_KEYS = new Set(["schemaVersion", "name", "activeBundle", ...AXIS_NAMES]);
const BUNDLE_KEYS = new Set(["id", "name", "description", ...AXIS_NAMES]);
const COLOR_KEYS_REQUIRED = Object.freeze(["background", "surface", "primary", "accent", "text"]);
const COLOR_KEYS_ALLOWED = new Set([...COLOR_KEYS_REQUIRED, "muted", "border", "caution", "danger", "success", "secondary"]);
const LEGACY_SFX_KEYS = new Set(["whooshDb", "riserDb", "popDb", "uiSnapDb", "confirmDb", "hitDb"]);
const SAFE_CSS_FORBIDDEN_RE = /[;{}<>\\\r\n\u0000-\u001f\u007f]|url\s*\(|expression\s*\(|javascript\s*:|@import/i;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const RESOLUTION_RE = /^(\d{2,5})x(\d{2,5})$/;
const ASPECT_RATIO_RE = /^(\d+(?:\.\d+)?):(\d+(?:\.\d+)?)$/;

export const AXIS_OWNED_KEYS = Object.freeze({
  format: Object.freeze(["aspectRatio", "resolution", "fps", "maxDurationSec", "safeZones", "targetLufs"]),
  theme: Object.freeze(["source", "colors", "fonts", "captions", "borders", "surfaces", "fontAudit"]),
  medium: Object.freeze([
    "sourceFamily", "engine", "compatibleEngines", "runtime", "runtimeRequirements",
    "fallbackMediumId", "motionGrammar", "aestheticTags", "compatibleShots", "registryHints", "promptHints"
  ]),
  editorial: Object.freeze(["script", "voiceover", "pacing", "sfx"])
});

const KEY_OWNER_MAP = new Map();
for (const axis of AXIS_NAMES) {
  for (const key of AXIS_OWNED_KEYS[axis]) KEY_OWNER_MAP.set(key, axis);
}

export class ProfileValidationError extends Error {
  constructor(message, { code = "INVALID_PROFILE", axis = null, field = null } = {}) {
    super(message);
    this.name = "ProfileValidationError";
    this.code = code;
    this.axis = axis;
    this.field = field;
  }
}

export class ProfileMigrationError extends Error {
  constructor(message, { code = "MIGRATION_FAILED" } = {}) {
    super(message);
    this.name = "ProfileMigrationError";
    this.code = code;
  }
}

export function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const fail = (message, opts) => { throw new ProfileValidationError(message, opts); };

export function assertNoUnsafeKeys(value, context, axis) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoUnsafeKeys(value[i], `${context}[${i}]`, axis);
    }
    return;
  }
  if (!isPlainObject(value)) return;
  for (const key of Object.keys(value)) {
    if (UNSAFE_KEYS.has(key)) {
      fail(`${context}: disallowed prototype key "${key}"`, { code: "UNSAFE_KEY", axis, field: key });
    }
    assertNoUnsafeKeys(value[key], `${context}.${key}`, axis);
  }
}

function assertObject(value, context, axis) {
  if (!isPlainObject(value)) fail(`${context}: expected a plain object`, { code: "INVALID_TYPE", axis, field: context });
}

function assertStr(value, field, axis, ctx, { safeCss = false } = {}) {
  if (typeof value !== "string" || value.trim().length === 0) {
    fail(`${ctx}.${field}: must be a non-empty string`, { code: "INVALID_FIELD", axis, field });
  }
  const clean = value.trim();
  if (safeCss && SAFE_CSS_FORBIDDEN_RE.test(clean)) {
    fail(`${ctx}.${field}: contains disallowed CSS characters or directives`, { code: "UNSAFE_VALUE", axis, field });
  }
  return clean;
}

function assertOptStr(value, field, axis, ctx) {
  return value === null || value === undefined ? null : assertStr(value, field, axis, ctx);
}

function assertSafeReferenceAudio(value, field, axis, ctx) {
  if (value === null || value === undefined) return null;
  const clean = assertStr(value, field, axis, ctx);
  if (CONTROL_CHAR_RE.test(clean)) {
    fail(`${ctx}.${field}: contains control characters`, { code: "UNSAFE_PATH", axis, field });
  }
  const segments = clean.split(/[\\/]+/);
  if (segments.includes("..")) {
    fail(`${ctx}.${field}: parent directory traversal ("..") is not allowed`, { code: "UNSAFE_PATH", axis, field });
  }
  return clean;
}

function assertBool(value, field, axis, ctx) {
  if (typeof value !== "boolean") fail(`${ctx}.${field}: must be a boolean`, { code: "INVALID_TYPE", axis, field });
  return value;
}

function assertEnum(value, allowed, field, axis, ctx, { lowercase = false } = {}) {
  const raw = assertStr(value, field, axis, ctx);
  const norm = lowercase ? raw.toLowerCase() : raw;
  const list = Array.isArray(allowed) ? allowed : Array.from(allowed);
  if (!list.includes(norm)) fail(`${ctx}.${field}: invalid value "${raw}"`, { code: "INVALID_ENUM", axis, field });
  return norm;
}

function assertNum(value, field, axis, ctx, { min = -Infinity, max = Infinity, integer = false } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    fail(`${ctx}.${field}: must be a finite number in [${min}, ${max}]`, { code: "INVALID_RANGE", axis, field });
  }
  if (integer && !Number.isInteger(value)) {
    fail(`${ctx}.${field}: must be an integer`, { code: "INVALID_FIELD", axis, field });
  }
  return value;
}

function assertStrArr(value, field, axis, ctx, { minLength = 0, lowercase = false } = {}) {
  if (!Array.isArray(value) || value.length < minLength || value.some((v) => typeof v !== "string" || !v.trim())) {
    fail(`${ctx}.${field}: must be an array of non-empty strings`, { code: "INVALID_FIELD", axis, field });
  }
  return value.map((v) => (lowercase ? v.trim().toLowerCase() : v.trim()));
}

function assertAllowedKeys(obj, allowed, axis, ctx, prefix = "") {
  for (const key of Object.keys(obj)) {
    if (UNSAFE_KEYS.has(key)) {
      const full = prefix ? `${prefix}.${key}` : key;
      fail(`${ctx}.${full}: disallowed prototype key "${key}"`, { code: "UNSAFE_KEY", axis, field: full });
    }
    if (!allowed.has(key)) {
      const full = prefix ? `${prefix}.${key}` : key;
      fail(`${ctx}.${full}: unexpected key "${key}"`, { code: "UNKNOWN_KEY", axis, field: full });
    }
  }
}

function assertAxisKeys(obj, axis, ctx) {
  const allowed = new Set([...METADATA_KEYS, ...AXIS_OWNED_KEYS[axis]]);
  for (const key of Object.keys(obj)) {
    if (UNSAFE_KEYS.has(key)) fail(`${ctx}: disallowed prototype key "${key}"`, { code: "UNSAFE_KEY", axis, field: key });
    if (allowed.has(key)) continue;
    const owner = KEY_OWNER_MAP.get(key);
    if (owner) fail(`${ctx}: key "${key}" belongs to axis "${owner}", not "${axis}"`, { code: "CROSS_AXIS_OVERLAP", axis, field: key });
    fail(`${ctx}: unknown key "${key}" in axis "${axis}"`, { code: "UNKNOWN_KEY", axis, field: key });
  }
}

function assertStrMap(obj, keys, axis, ctx, prefix, opts = {}) {
  const out = {};
  for (const key of keys) out[key] = assertStr(obj[key], `${prefix}.${key}`, axis, ctx, opts);
  return out;
}

function assertDbGain(value, field, ctx) {
  return assertNum(value, field, "editorial", ctx, { min: -96, max: 12 });
}

function pickMeta(obj, axis, ctx) {
  const meta = {};
  for (const key of METADATA_KEYS) {
    if (obj[key] !== undefined) meta[key] = assertStr(obj[key], key, axis, ctx);
  }
  return meta;
}

export function validateFormatAxis(format, context = "format") {
  assertObject(format, context, "format");
  assertAxisKeys(format, "format", context);
  const aspectRatio = assertStr(format.aspectRatio, "aspectRatio", "format", context);
  const arMatch = ASPECT_RATIO_RE.exec(aspectRatio);
  if (!arMatch) {
    fail(`${context}.aspectRatio: invalid aspect ratio "${aspectRatio}"`, { code: "INVALID_FIELD", axis: "format", field: "aspectRatio" });
  }
  const [arW, arH] = [Number(arMatch[1]), Number(arMatch[2])];
  if (!Number.isFinite(arW) || !Number.isFinite(arH) || arW <= 0 || arH <= 0) {
    fail(`${context}.aspectRatio: aspect ratio dimensions must be positive numbers ("${aspectRatio}")`, { code: "INVALID_FIELD", axis: "format", field: "aspectRatio" });
  }
  const rawResolution = assertStr(format.resolution, "resolution", "format", context).toLowerCase();
  const match = RESOLUTION_RE.exec(rawResolution);
  if (!match) fail(`${context}.resolution: expected WxH format`, { code: "INVALID_FIELD", axis: "format", field: "resolution" });
  const [w, h] = [Number.parseInt(match[1], 10), Number.parseInt(match[2], 10)];
  if (w < 64 || h < 64 || w > 16384 || h > 16384) {
    fail(`${context}.resolution: dimensions must be within 64..16384`, { code: "INVALID_RANGE", axis: "format", field: "resolution" });
  }
  assertObject(format.safeZones, `${context}.safeZones`, "format");
  assertAllowedKeys(format.safeZones, new Set(["top", "right", "bottom", "left"]), "format", context, "safeZones");
  const safeZones = {};
  for (const side of ["top", "right", "bottom", "left"]) {
    safeZones[side] = assertNum(format.safeZones[side], `safeZones.${side}`, "format", context, { min: 0, max: 4000 });
  }
  const maxDurationSec =
    format.maxDurationSec === null || format.maxDurationSec === undefined
      ? null
      : assertNum(format.maxDurationSec, "maxDurationSec", "format", context, { min: 0.1, max: 86400 });
  return {
    ...pickMeta(format, "format", context),
    aspectRatio,
    resolution: `${w}x${h}`,
    fps: assertNum(format.fps, "fps", "format", context, { min: 1, max: 240 }),
    maxDurationSec,
    safeZones,
    targetLufs: assertNum(format.targetLufs, "targetLufs", "format", context, { min: -70, max: 0 })
  };
}

export function validateThemeAxis(theme, context = "theme") {
  assertObject(theme, context, "theme");
  assertAxisKeys(theme, "theme", context);
  const source = assertEnum(theme.source, THEME_SOURCES, "source", "theme", context);

  assertObject(theme.colors, `${context}.colors`, "theme");
  assertAllowedKeys(theme.colors, COLOR_KEYS_ALLOWED, "theme", context, "colors");
  const colors = {};
  for (const key of COLOR_KEYS_REQUIRED) colors[key] = assertStr(theme.colors[key], `colors.${key}`, "theme", context, { safeCss: true });
  for (const key of Object.keys(theme.colors)) {
    if (!(key in colors)) colors[key] = assertStr(theme.colors[key], `colors.${key}`, "theme", context, { safeCss: true });
  }

  assertObject(theme.fonts, `${context}.fonts`, "theme");
  assertAllowedKeys(theme.fonts, new Set(["heading", "body", "mono"]), "theme", context, "fonts");
  const fonts = assertStrMap(theme.fonts, ["heading", "body", "mono"], "theme", context, "fonts", { safeCss: true });

  assertObject(theme.captions, `${context}.captions`, "theme");
  if ("enabled" in theme.captions) {
    fail(`${context}.captions.enabled: legacy field removed in v2; use captions.style`, { code: "LEGACY_FIELD", axis: "theme", field: "captions.enabled" });
  }
  assertAllowedKeys(theme.captions, new Set(["style", "highlightColor", "position", "maxWordsPerLine"]), "theme", context, "captions");
  const captions = {
    style: assertEnum(theme.captions.style, CAPTION_STYLES, "captions.style", "theme", context),
    highlightColor: assertStr(theme.captions.highlightColor, "captions.highlightColor", "theme", context, { safeCss: true }),
    position: assertEnum(theme.captions.position, CAPTION_POSITIONS, "captions.position", "theme", context),
    maxWordsPerLine: assertNum(theme.captions.maxWordsPerLine, "captions.maxWordsPerLine", "theme", context, { min: 1, max: 16, integer: true })
  };

  assertObject(theme.borders, `${context}.borders`, "theme");
  assertAllowedKeys(theme.borders, new Set(["radius", "width", "style"]), "theme", context, "borders");
  const borders = assertStrMap(theme.borders, ["radius", "width", "style"], "theme", context, "borders", { safeCss: true });

  assertObject(theme.surfaces, `${context}.surfaces`, "theme");
  assertAllowedKeys(theme.surfaces, new Set(["elevation", "backdrop", "grainOpacity"]), "theme", context, "surfaces");
  const surfaces = {
    ...assertStrMap(theme.surfaces, ["elevation", "backdrop"], "theme", context, "surfaces", { safeCss: true }),
    grainOpacity: assertNum(theme.surfaces.grainOpacity, "surfaces.grainOpacity", "theme", context, { min: 0, max: 1 })
  };

  let fontAudit = null;
  if (theme.fontAudit !== null && theme.fontAudit !== undefined) {
    assertObject(theme.fontAudit, `${context}.fontAudit`, "theme");
    assertAllowedKeys(theme.fontAudit, new Set(["status", "missingFonts", "checkedAt", "notes"]), "theme", context, "fontAudit");
    let notes = null;
    if (theme.fontAudit.notes !== null && theme.fontAudit.notes !== undefined) {
      if (typeof theme.fontAudit.notes !== "string") {
        fail(`${context}.fontAudit.notes: must be a string or null`, { code: "INVALID_TYPE", axis: "theme", field: "fontAudit.notes" });
      }
      notes = theme.fontAudit.notes;
    }
    fontAudit = {
      status: assertEnum(theme.fontAudit.status, FONT_AUDIT_STATUSES, "fontAudit.status", "theme", context),
      missingFonts: assertStrArr(theme.fontAudit.missingFonts, "fontAudit.missingFonts", "theme", context),
      checkedAt: assertOptStr(theme.fontAudit.checkedAt, "fontAudit.checkedAt", "theme", context),
      notes
    };
  }
  return { ...pickMeta(theme, "theme", context), source, colors, fonts, captions, borders, surfaces, fontAudit };
}

export function validateMediumAxis(medium, context = "medium") {
  assertObject(medium, context, "medium");
  assertAxisKeys(medium, "medium", context);
  const meta = pickMeta(medium, "medium", context);
  const engine = assertEnum(medium.engine, VALID_ENGINES, "engine", "medium", context, { lowercase: true });
  const compatibleEngines = assertStrArr(medium.compatibleEngines, "compatibleEngines", "medium", context, { minLength: 1, lowercase: true });
  for (const eng of compatibleEngines) {
    if (!VALID_ENGINES.has(eng)) fail(`${context}.compatibleEngines: unknown engine "${eng}"`, { code: "INVALID_ENUM", axis: "medium", field: "compatibleEngines" });
  }
  if (!compatibleEngines.includes(engine)) {
    fail(`${context}.compatibleEngines: must include primary engine "${engine}"`, { code: "INCONSISTENT_ENGINE", axis: "medium", field: "compatibleEngines" });
  }
  const fallbackMediumId = assertOptStr(medium.fallbackMediumId, "fallbackMediumId", "medium", context);
  if (fallbackMediumId !== null && meta.id && fallbackMediumId === meta.id) {
    fail(`${context}.fallbackMediumId: medium "${meta.id}" cannot fall back to itself`, { code: "SELF_FALLBACK", axis: "medium", field: "fallbackMediumId" });
  }
  const mg = medium.motionGrammar;
  assertObject(mg, `${context}.motionGrammar`, "medium");
  assertAllowedKeys(mg, new Set(["easing", "enterEase", "exitEase", "staggerMs", "banLinear", "cadence", "transitions", "textures", "cameraStyle", "lighting", "postFx"]), "medium", context, "motionGrammar");
  const motionGrammar = {
    ...assertStrMap(mg, ["easing", "cadence", "cameraStyle"], "medium", context, "motionGrammar"),
    transitions: assertStrArr(mg.transitions, "motionGrammar.transitions", "medium", context),
    textures: assertStrArr(mg.textures, "motionGrammar.textures", "medium", context),
    ...(mg.enterEase !== undefined ? { enterEase: assertStr(mg.enterEase, "motionGrammar.enterEase", "medium", context) } : {}),
    ...(mg.exitEase !== undefined ? { exitEase: assertStr(mg.exitEase, "motionGrammar.exitEase", "medium", context) } : {}),
    ...(mg.staggerMs !== undefined ? { staggerMs: assertNum(mg.staggerMs, "motionGrammar.staggerMs", "medium", context, { min: 0, max: 5000 }) } : {}),
    ...(mg.banLinear !== undefined ? { banLinear: assertBool(mg.banLinear, "motionGrammar.banLinear", "medium", context) } : {}),
    ...(mg.lighting !== undefined ? { lighting: assertStr(mg.lighting, "motionGrammar.lighting", "medium", context) } : {}),
    ...(mg.postFx !== undefined ? { postFx: assertStrArr(mg.postFx, "motionGrammar.postFx", "medium", context) } : {})
  };
  const out = {
    ...meta,
    engine,
    compatibleEngines,
    runtime: assertEnum(medium.runtime, MEDIUM_RUNTIMES, "runtime", "medium", context),
    runtimeRequirements: assertStrArr(medium.runtimeRequirements, "runtimeRequirements", "medium", context),
    fallbackMediumId,
    motionGrammar,
    aestheticTags: assertStringArrayLower(medium.aestheticTags, "aestheticTags", "medium", context)
  };
  if (medium.sourceFamily !== undefined) out.sourceFamily = assertStr(medium.sourceFamily, "sourceFamily", "medium", context);
  for (const key of ["compatibleShots", "registryHints", "promptHints"]) {
    if (medium[key] !== undefined) out[key] = assertStrArr(medium[key], key, "medium", context);
  }
  return out;
}

const assertStringArrayLower = (v, field, axis, ctx) => assertStrArr(v, field, axis, ctx, { minLength: 1, lowercase: true });

export function validateEditorialAxis(editorial, context = "editorial") {
  assertObject(editorial, context, "editorial");
  assertAxisKeys(editorial, "editorial", context);
  const sc = editorial.script;
  assertObject(sc, `${context}.script`, "editorial");
  assertAllowedKeys(sc, new Set(["language", "targetAudience", "tone", "style", "detailLevel", "targetWpm", "hookStyle", "instructions", "forbiddenPhrases", "pronunciationPreset"]), "editorial", context, "script");
  const script = {
    ...assertStrMap(sc, ["language", "targetAudience", "tone", "style", "detailLevel", "hookStyle", "instructions"], "editorial", context, "script"),
    targetWpm: assertNum(sc.targetWpm, "script.targetWpm", "editorial", context, { min: 60, max: 320 }),
    forbiddenPhrases: assertStrArr(sc.forbiddenPhrases, "script.forbiddenPhrases", "editorial", context)
  };
  if (sc.pronunciationPreset !== undefined && sc.pronunciationPreset !== null) {
    script.pronunciationPreset = assertStr(sc.pronunciationPreset, "script.pronunciationPreset", "editorial", context);
  }

  const vo = editorial.voiceover;
  assertObject(vo, `${context}.voiceover`, "editorial");
  if ("targetLufs" in vo) fail(`${context}.voiceover.targetLufs: targetLufs belongs to axis "format"`, { code: "CROSS_AXIS_OVERLAP", axis: "editorial", field: "voiceover.targetLufs" });
  assertAllowedKeys(vo, new Set(["quantization", "backend", "voiceName", "referenceAudio", "referenceText", "speed", "pauseBetweenSegmentsMs", "autoTranscribe"]), "editorial", context, "voiceover");
  const voiceover = {
    quantization: assertEnum(vo.quantization, VALID_TTS_QUANTIZATIONS, "voiceover.quantization", "editorial", context, { lowercase: true }),
    backend: assertEnum(vo.backend, VALID_TTS_BACKENDS, "voiceover.backend", "editorial", context, { lowercase: true }),
    voiceName: assertStr(vo.voiceName, "voiceover.voiceName", "editorial", context),
    referenceAudio: assertSafeReferenceAudio(vo.referenceAudio, "voiceover.referenceAudio", "editorial", context),
    referenceText: assertOptStr(vo.referenceText, "voiceover.referenceText", "editorial", context),
    speed: assertNum(vo.speed, "voiceover.speed", "editorial", context, { min: 0.5, max: 2.0 }),
    pauseBetweenSegmentsMs: assertNum(vo.pauseBetweenSegmentsMs, "voiceover.pauseBetweenSegmentsMs", "editorial", context, { min: 0, max: 5000 }),
    autoTranscribe: assertBool(vo.autoTranscribe, "voiceover.autoTranscribe", "editorial", context)
  };

  const pa = editorial.pacing;
  assertObject(pa, `${context}.pacing`, "editorial");
  assertAllowedKeys(pa, new Set(["maxShotSeconds", "cutOnSilenceMs", "zoomOnEmphasis", "beatSync"]), "editorial", context, "pacing");
  const pacing = {
    maxShotSeconds: assertNum(pa.maxShotSeconds, "pacing.maxShotSeconds", "editorial", context, { min: 0.5, max: 120 }),
    cutOnSilenceMs: assertNum(pa.cutOnSilenceMs, "pacing.cutOnSilenceMs", "editorial", context, { min: 0, max: 10000 }),
    zoomOnEmphasis: assertBool(pa.zoomOnEmphasis, "pacing.zoomOnEmphasis", "editorial", context),
    ...(pa.beatSync !== undefined ? { beatSync: assertBool(pa.beatSync, "pacing.beatSync", "editorial", context) } : {})
  };

  const sx = editorial.sfx;
  assertObject(sx, `${context}.sfx`, "editorial");
  for (const key of Object.keys(sx)) {
    if (LEGACY_SFX_KEYS.has(key)) fail(`${context}.sfx.${key}: legacy SFX key removed in v2; use (${CANONICAL_SFX_KEYS.join(", ")})`, { code: "LEGACY_SFX_KEY", axis: "editorial", field: `sfx.${key}` });
  }
  assertAllowedKeys(sx, new Set(CANONICAL_SFX_KEYS), "editorial", context, "sfx");
  const sfx = {
    pack: assertStr(sx.pack, "sfx.pack", "editorial", context),
    ambienceDb: assertDbGain(sx.ambienceDb, "sfx.ambienceDb", context),
    transitionDb: assertDbGain(sx.transitionDb, "sfx.transitionDb", context),
    accentDb: assertDbGain(sx.accentDb, "sfx.accentDb", context),
    bgmDuckDb: assertDbGain(sx.bgmDuckDb, "sfx.bgmDuckDb", context)
  };
  return { ...pickMeta(editorial, "editorial", context), script, voiceover, pacing, sfx };
}

export function validateBundlePointer(bundle, context = "bundle") {
  assertObject(bundle, context, null);
  assertAllowedKeys(bundle, BUNDLE_KEYS, null, context);
  return {
    id: assertStr(bundle.id, "id", null, context),
    name: assertStr(bundle.name, "name", null, context),
    description: assertStr(bundle.description, "description", null, context),
    format: assertStr(bundle.format, "format", null, context),
    theme: assertStr(bundle.theme, "theme", null, context),
    medium: assertStr(bundle.medium, "medium", null, context),
    editorial: assertStr(bundle.editorial, "editorial", null, context)
  };
}

export function validateProfile(profile, context = "profile") {
  assertObject(profile, context, null);
  assertAllowedKeys(profile, PROFILE_TOP_KEYS, null, context);
  if (profile.schemaVersion !== PROFILE_SCHEMA_VERSION) fail(`${context}.schemaVersion: expected ${PROFILE_SCHEMA_VERSION}, got ${String(profile.schemaVersion)}`, { code: "INVALID_SCHEMA_VERSION", field: "schemaVersion" });
  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    name: assertStr(profile.name, "name", null, context),
    activeBundle: assertOptStr(profile.activeBundle, "activeBundle", null, context),
    format: validateFormatAxis(profile.format, `${context}.format`),
    theme: validateThemeAxis(profile.theme, `${context}.theme`),
    medium: validateMediumAxis(profile.medium, `${context}.medium`),
    editorial: validateEditorialAxis(profile.editorial, `${context}.editorial`)
  };
}

function mergePlainObjects(base, patch, axisName, pathPrefix) {
  const result = structuredClone(base);
  for (const key of Object.keys(patch)) {
    if (UNSAFE_KEYS.has(key)) {
      fail(`${pathPrefix}: disallowed prototype key "${key}"`, { code: "UNSAFE_KEY", axis: axisName, field: key });
    }
    const value = patch[key];
    if (value === undefined) continue;
    assertNoUnsafeKeys(value, `${pathPrefix}.${key}`, axisName);
    result[key] = isPlainObject(value) && isPlainObject(result[key])
      ? mergePlainObjects(result[key], value, axisName, `${pathPrefix}.${key}`)
      : structuredClone(value);
  }
  return result;
}

export function resolveAxisMerge(baseAxis, patchAxis, axisName) {
  if (!AXIS_NAMES.includes(axisName)) fail(`Unknown axis "${String(axisName)}"`, { code: "UNKNOWN_AXIS", axis: axisName });
  assertObject(baseAxis, `resolveAxisMerge.baseAxis(${axisName})`, axisName);
  assertNoUnsafeKeys(baseAxis, `resolveAxisMerge.baseAxis(${axisName})`, axisName);
  if (patchAxis === undefined || patchAxis === null) return structuredClone(baseAxis);
  assertObject(patchAxis, `resolveAxisMerge.patchAxis(${axisName})`, axisName);
  return mergePlainObjects(baseAxis, patchAxis, axisName, `resolveAxisMerge.patchAxis(${axisName})`);
}

export { migrateV1ToV2, formatProfileMarkdown } from "./profile-migration.js";
