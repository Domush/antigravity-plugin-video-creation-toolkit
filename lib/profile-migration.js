import { VALID_ENGINES } from "./config.js";
import {
  CAPTION_STYLES,
  PROFILE_SCHEMA_VERSION,
  ProfileMigrationError,
  assertNoUnsafeKeys,
  isPlainObject,
  resolveAxisMerge,
  validateProfile
} from "./profile-schema.js";

const BUILTIN_BUNDLE_IDS = new Set(["neutral", "creator", "tech-promo", "documentary", "shorts-vertical", "dev-technical"]);

const DEFAULT_MEDIUM_BY_ID = Object.freeze({
  "dev-technical": "dev-editorial-telemetry",
  documentary: "lemo-golden-editorial",
  creator: "opus-kinetic-editorial",
  "shorts-vertical": "kinetic-beat-montage"
});

function firstFinite(candidates, fallback) {
  for (const val of candidates) {
    if (typeof val === "number" && Number.isFinite(val)) return val;
  }
  return fallback;
}

function resolveOptionalFinite(obj, key, ctxLabel, code, label = key) {
  if (!Object.hasOwn(obj, key) || obj[key] === undefined || obj[key] === null) return null;
  const val = obj[key];
  if (typeof val !== "number" || !Number.isFinite(val)) {
    failMigration(ctxLabel, `v1.${label} must be a finite number`, code);
  }
  return val;
}

function strOr(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

const failMigration = (ctxLabel, message, code) => {
  throw new ProfileMigrationError(ctxLabel === "migratedProfile" ? message : `${ctxLabel}: ${message}`, { code });
};

function resolveMigratedEngine(v1Object, ctxLabel) {
  if (v1Object.activeEngine === undefined || v1Object.activeEngine === null) return "hyperframes";
  if (typeof v1Object.activeEngine !== "string" || !v1Object.activeEngine.trim()) {
    failMigration(ctxLabel, "v1.activeEngine must be a non-empty string", "INVALID_ENGINE");
  }
  const normalized = v1Object.activeEngine.trim().toLowerCase();
  if (!VALID_ENGINES.has(normalized)) {
    failMigration(ctxLabel, `v1.activeEngine "${v1Object.activeEngine}" is not a valid engine`, "INVALID_ENGINE");
  }
  return normalized;
}

function resolveMigratedResolution(rawResolution, ctxLabel) {
  if (rawResolution === undefined || rawResolution === null) return null;
  if (typeof rawResolution === "string") {
    const trimmed = rawResolution.trim();
    if (!trimmed) {
      failMigration(ctxLabel, "v1.resolution string must not be empty", "INVALID_RESOLUTION");
    }
    return trimmed;
  }
  if (isPlainObject(rawResolution)) {
    assertNoUnsafeKeys(rawResolution, `${ctxLabel}.resolution`, "format");
    for (const key of Object.keys(rawResolution)) {
      if (key !== "width" && key !== "height") {
        failMigration(ctxLabel, `v1.resolution object contains unexpected key "${key}"`, "INVALID_RESOLUTION");
      }
    }
    if (!Object.hasOwn(rawResolution, "width") || !Object.hasOwn(rawResolution, "height")) {
      failMigration(ctxLabel, "v1.resolution object must define both width and height", "INVALID_RESOLUTION");
    }
    const { width, height } = rawResolution;
    if (
      typeof width !== "number" || !Number.isSafeInteger(width) ||
      typeof height !== "number" || !Number.isSafeInteger(height) ||
      width < 64 || height < 64 || width > 16384 || height > 16384
    ) {
      failMigration(
        ctxLabel,
        "v1.resolution object width and height must be integers within 64..16384",
        "INVALID_RESOLUTION"
      );
    }
    return `${width}x${height}`;
  }
  failMigration(ctxLabel, 'v1.resolution must be a "WxH" string or a { width, height } object', "INVALID_RESOLUTION");
}

function resolveMigratedMaxDuration(rawMaxDuration, ctxLabel) {
  if (rawMaxDuration === undefined || rawMaxDuration === null) return null;
  if (typeof rawMaxDuration !== "number" || !Number.isFinite(rawMaxDuration) || rawMaxDuration <= 0) {
    failMigration(ctxLabel, "v1.maxDurationSec must be a positive finite number", "INVALID_MAX_DURATION");
  }
  return rawMaxDuration;
}

function pickMigratedSafeZones(rawSafeZones, ctxLabel) {
  if (rawSafeZones === undefined || rawSafeZones === null) return null;
  if (!isPlainObject(rawSafeZones)) {
    failMigration(ctxLabel, "v1.safeZones must be a plain object", "INVALID_SAFE_ZONES");
  }
  assertNoUnsafeKeys(rawSafeZones, `${ctxLabel}.safeZones`, "format");
  const out = {};
  for (const side of ["top", "right", "bottom", "left"]) {
    if (Object.hasOwn(rawSafeZones, side) && rawSafeZones[side] !== undefined) {
      out[side] = rawSafeZones[side];
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function pickMigratedFonts(rawFonts, ctxLabel) {
  if (rawFonts === undefined || rawFonts === null) return null;
  if (!isPlainObject(rawFonts)) {
    failMigration(ctxLabel, "v1.fonts must be a plain object", "INVALID_FONTS");
  }
  assertNoUnsafeKeys(rawFonts, `${ctxLabel}.fonts`, "theme");
  const out = {};
  for (const key of ["heading", "body", "mono"]) {
    if (Object.hasOwn(rawFonts, key) && rawFonts[key] !== undefined) {
      out[key] = typeof rawFonts[key] === "string" ? rawFonts[key].trim() : rawFonts[key];
    }
  }
  return Object.keys(out).length > 0 ? out : null;
}

function resolveMigratedCaptionStyle(cap, ctxLabel) {
  if (cap.enabled !== undefined && typeof cap.enabled !== "boolean") {
    failMigration(ctxLabel, "v1.captions.enabled must be a boolean when provided", "INVALID_CAPTIONS");
  }
  if (cap.style !== undefined && cap.style !== null) {
    if (typeof cap.style !== "string" || !CAPTION_STYLES.includes(cap.style.trim())) {
      failMigration(ctxLabel, `v1.captions.style "${String(cap.style)}" is not recognized`, "INVALID_CAPTIONS");
    }
  }
  if (cap.enabled === false) return "none";
  if (typeof cap.style === "string") return cap.style.trim();
  return "clean";
}

function resolveForbiddenPhrases(sc, ctxLabel) {
  if (sc.forbiddenPhrases === undefined || sc.forbiddenPhrases === null) return [];
  if (!Array.isArray(sc.forbiddenPhrases)) {
    failMigration(ctxLabel, "v1.script.forbiddenPhrases must be an array", "INVALID_FORBIDDEN_PHRASES");
  }
  const out = [];
  for (let i = 0; i < sc.forbiddenPhrases.length; i += 1) {
    const item = sc.forbiddenPhrases[i];
    if (typeof item !== "string" || item.trim().length === 0) {
      failMigration(ctxLabel, `v1.script.forbiddenPhrases[${i}] must be a non-empty string`, "INVALID_FORBIDDEN_PHRASES");
    }
    out.push(item.trim());
  }
  return out;
}

function resolveOptionalStr(obj, key, ctxLabel, code, label = key) {
  if (!Object.hasOwn(obj, key) || obj[key] === undefined || obj[key] === null) return null;
  const val = obj[key];
  if (typeof val !== "string" || !val.trim()) failMigration(ctxLabel, `v1.${label} must be a non-empty string`, code);
  return val.trim();
}

function resolveOptionalBool(obj, key, ctxLabel, code, label = key) {
  if (!Object.hasOwn(obj, key) || obj[key] === undefined || obj[key] === null) return null;
  if (typeof obj[key] !== "boolean") failMigration(ctxLabel, `v1.${label} must be a boolean`, code);
  return obj[key];
}

function resolveOptionalSection(v1, key, ctxLabel) {
  if (!Object.hasOwn(v1, key) || v1[key] === undefined || v1[key] === null) return {};
  if (!isPlainObject(v1[key])) failMigration(ctxLabel, `v1.${key} must be a plain object`, `INVALID_${key.toUpperCase()}`);
  return v1[key];
}

function assertOptionalDb(sx, key, ctxLabel) {
  if (!Object.hasOwn(sx, key)) return null;
  const val = sx[key];
  if (val === undefined || val === null) return null;
  if (typeof val !== "number" || !Number.isFinite(val)) {
    failMigration(ctxLabel, `v1.sfx.${key} must be a finite number`, "INVALID_SFX");
  }
  return val;
}

function reduceLegacySfxDb(sx, canonicalKey, legacyKeys, fallback, ctxLabel) {
  const canonical = assertOptionalDb(sx, canonicalKey, ctxLabel);
  const legacyValues = [];
  for (const key of legacyKeys) {
    const val = assertOptionalDb(sx, key, ctxLabel);
    if (val !== null) legacyValues.push(val);
  }
  if (canonical !== null) return canonical;
  // Deterministic loudest-cue preservation when multiple legacy keys map to one canonical gain.
  return legacyValues.length > 0 ? Math.max(...legacyValues) : fallback;
}

const FORMAT_DEFAULTS = Object.freeze({
  "1:1": { resolution: "1080x1080", maxDurationSec: 120, safeZones: { top: 72, right: 72, bottom: 160, left: 72 }, targetLufs: -16 },
  "4:5": { resolution: "1080x1350", maxDurationSec: 90, safeZones: { top: 100, right: 72, bottom: 240, left: 72 }, targetLufs: -14 },
  "21:9": { resolution: "2560x1080", maxDurationSec: null, safeZones: { top: 64, right: 128, bottom: 64, left: 128 }, targetLufs: -16 },
  "9:16": { resolution: "1080x1920", maxDurationSec: 60, safeZones: { top: 180, right: 140, bottom: 520, left: 60 }, targetLufs: -14 },
  "16:9": { resolution: "1920x1080", maxDurationSec: null, safeZones: { top: 64, right: 96, bottom: 120, left: 96 }, targetLufs: -16 }
});

function resolveFormatDefaults(aspectRatio) {
  const base = Object.hasOwn(FORMAT_DEFAULTS, aspectRatio) ? FORMAT_DEFAULTS[aspectRatio] : FORMAT_DEFAULTS["16:9"];
  return { ...base, safeZones: { ...base.safeZones } };
}

function inferDefaultMediumId(v1, engine, options) {
  if (typeof options.defaultMediumId === "string" && options.defaultMediumId.trim()) {
    return options.defaultMediumId.trim();
  }
  const key = strOr(v1.id, strOr(v1.templateId, "")).toLowerCase();
  if (Object.hasOwn(DEFAULT_MEDIUM_BY_ID, key)) return DEFAULT_MEDIUM_BY_ID[key];
  if (engine === "blender") return "blender-exploded-hardware";
  if (engine === "ffmpeg") return "talking-head-clean";
  return "editorial-dark-ui";
}

function resolveMigratedBundleId(v1Object, options) {
  if (options.bundleId !== undefined) return options.bundleId;
  const candidate = strOr(v1Object.id, strOr(v1Object.templateId, null));
  if (!candidate) return null;
  const validIds = options.validBundleIds instanceof Set
    ? options.validBundleIds
    : Array.isArray(options.validBundleIds)
      ? new Set(options.validBundleIds)
      : BUILTIN_BUNDLE_IDS;
  return validIds.has(candidate) ? candidate : null;
}

export function migrateV1ToV2(v1Object, options = {}) {
  const ctxLabel = typeof options?.context === "string" && options.context.trim() ? options.context.trim() : "migratedProfile";
  if (!isPlainObject(v1Object)) {
    failMigration(ctxLabel, "migrateV1ToV2 requires a plain object input", "INVALID_INPUT");
  }
  if (v1Object.schemaVersion === PROFILE_SCHEMA_VERSION) {
    failMigration(ctxLabel, "Input is already schemaVersion 2", "ALREADY_V2");
  }
  if (v1Object.schemaVersion !== undefined && v1Object.schemaVersion !== null && v1Object.schemaVersion !== 1) {
    failMigration(ctxLabel, `Unsupported v1 schemaVersion "${String(v1Object.schemaVersion)}"; expected undefined, null, or 1`, "UNSUPPORTED_SCHEMA_VERSION");
  }
  if (v1Object.colors !== undefined && !isPlainObject(v1Object.colors)) {
    failMigration(ctxLabel, "v1.colors must be a plain object", "INVALID_COLORS");
  }

  const explicitAspectRatio = resolveOptionalStr(v1Object, "aspectRatio", ctxLabel, "INVALID_ASPECT_RATIO", "aspectRatio");
  const aspectRatio = explicitAspectRatio ?? "16:9";
  const defaults = resolveFormatDefaults(aspectRatio);
  const [vo, sc, pa, sx, cap, mot] = ["voiceover", "script", "pacing", "sfx", "captions", "motion"].map(
    (key) => resolveOptionalSection(v1Object, key, ctxLabel)
  );
  const engine = resolveMigratedEngine(v1Object, ctxLabel);
  const explicitResolution = resolveMigratedResolution(v1Object.resolution, ctxLabel);
  const explicitSafeZones = pickMigratedSafeZones(v1Object.safeZones, ctxLabel);
  const explicitFonts = pickMigratedFonts(v1Object.fonts, ctxLabel);
  const explicitMaxDurationSec = resolveMigratedMaxDuration(v1Object.maxDurationSec, ctxLabel);

  const explicitFps = resolveOptionalFinite(v1Object, "fps", ctxLabel, "INVALID_FPS", "fps");
  const explicitVoLufs = resolveOptionalFinite(vo, "targetLufs", ctxLabel, "INVALID_LUFS", "voiceover.targetLufs");
  const explicitTopLufs = resolveOptionalFinite(v1Object, "targetLufs", ctxLabel, "INVALID_LUFS", "targetLufs");

  const format = resolveAxisMerge(
    resolveAxisMerge({
      aspectRatio: "16:9",
      resolution: defaults.resolution,
      fps: 30,
      maxDurationSec: defaults.maxDurationSec,
      safeZones: { ...defaults.safeZones },
      targetLufs: defaults.targetLufs
    }, options.fallbackFormat, "format", ctxLabel),
    {
      ...(explicitAspectRatio !== null ? { aspectRatio: explicitAspectRatio } : {}),
      ...(explicitResolution !== null ? { resolution: explicitResolution } : {}),
      ...(explicitFps !== null ? { fps: explicitFps } : {}),
      ...(explicitMaxDurationSec !== null ? { maxDurationSec: explicitMaxDurationSec } : {}),
      ...(explicitSafeZones ? { safeZones: explicitSafeZones } : {}),
      ...(explicitVoLufs !== null || explicitTopLufs !== null
        ? { targetLufs: firstFinite([explicitVoLufs, explicitTopLufs], defaults.targetLufs) }
        : {})
    },
    "format",
    ctxLabel
  );

  const explicitCaptions = {};
  if (cap.enabled !== undefined || cap.style !== undefined) explicitCaptions.style = resolveMigratedCaptionStyle(cap, ctxLabel);
  const explicitCapHighlight = resolveOptionalStr(cap, "highlightColor", ctxLabel, "INVALID_CAPTIONS", "captions.highlightColor");
  if (explicitCapHighlight !== null) explicitCaptions.highlightColor = explicitCapHighlight;
  const explicitCapPosition = resolveOptionalStr(cap, "position", ctxLabel, "INVALID_CAPTIONS", "captions.position");
  if (explicitCapPosition !== null) explicitCaptions.position = explicitCapPosition;
  const explicitMaxWords = resolveOptionalFinite(cap, "maxWordsPerLine", ctxLabel, "INVALID_CAPTIONS", "captions.maxWordsPerLine");
  if (explicitMaxWords !== null) explicitCaptions.maxWordsPerLine = explicitMaxWords;

  const theme = resolveAxisMerge(
    resolveAxisMerge({
      source: "custom",
      colors: { background: "#101318", surface: "#1A1F28", primary: "#E5E7EB", accent: "#2DD4BF", text: "#F9FAFB" },
      fonts: { heading: "Inter", body: "Inter", mono: "JetBrains Mono" },
      captions: { style: "clean", highlightColor: "#2DD4BF", position: "bottom-center", maxWordsPerLine: 5 },
      borders: { radius: "10px", width: "1px", style: "solid" },
      surfaces: { elevation: "flat", backdrop: "solid", grainOpacity: 0 },
      fontAudit: { status: "pending", missingFonts: [], checkedAt: null, notes: "Migrated from v1 brand-design-system.json" }
    }, options.fallbackTheme, "theme", ctxLabel),
    {
      ...(isPlainObject(v1Object.colors) ? { colors: { ...v1Object.colors } } : {}),
      ...(explicitFonts ? { fonts: explicitFonts } : {}),
      ...(Object.keys(explicitCaptions).length > 0 ? { captions: explicitCaptions } : {})
    },
    "theme",
    ctxLabel
  );

  const explicitEnterEase = resolveOptionalStr(mot, "enterEase", ctxLabel, "INVALID_MOTION", "motion.enterEase");
  const explicitExitEase = resolveOptionalStr(mot, "exitEase", ctxLabel, "INVALID_MOTION", "motion.exitEase");
  const explicitStaggerMs = resolveOptionalFinite(mot, "staggerMs", ctxLabel, "INVALID_MOTION", "motion.staggerMs");
  const explicitBanLinear = resolveOptionalBool(mot, "banLinear", ctxLabel, "INVALID_MOTION", "motion.banLinear");
  const explicitMotion = {
    ...(explicitEnterEase !== null ? { easing: explicitEnterEase, enterEase: explicitEnterEase } : {}),
    ...(explicitExitEase !== null ? { exitEase: explicitExitEase } : {}),
    ...(explicitStaggerMs !== null ? { staggerMs: explicitStaggerMs } : {}),
    ...(explicitBanLinear !== null ? { banLinear: explicitBanLinear } : {})
  };
  const hasExplicitEngine = v1Object.activeEngine !== undefined && v1Object.activeEngine !== null;
  const medium = resolveAxisMerge(
    resolveAxisMerge({
      id: inferDefaultMediumId(v1Object, engine, options),
      engine,
      compatibleEngines: [engine],
      runtime: engine === "blender" ? "blender-cycles" : engine === "ffmpeg" ? "ffmpeg-filter" : "gsap-dom",
      runtimeRequirements: [],
      fallbackMediumId: null,
      motionGrammar: {
        easing: "outExpo",
        cadence: "migrated-v1",
        transitions: ["hard-cut", "cross-dissolve"],
        textures: [],
        cameraStyle: "Balanced editorial framing"
      },
      aestheticTags: [engine, "migrated"]
    }, options.fallbackMedium, "medium", ctxLabel),
    {
      ...(hasExplicitEngine ? { engine, compatibleEngines: [engine] } : {}),
      ...(Object.keys(explicitMotion).length > 0 ? { motionGrammar: explicitMotion } : {})
    },
    "medium",
    ctxLabel
  );

  const explicitScript = {};
  for (const key of ["language", "targetAudience", "tone", "style", "detailLevel", "hookStyle", "instructions", "pronunciationPreset"]) {
    const val = resolveOptionalStr(sc, key, ctxLabel, "INVALID_SCRIPT", `script.${key}`);
    if (val !== null) explicitScript[key] = val;
  }
  const explicitTargetWpm = resolveOptionalFinite(sc, "targetWpm", ctxLabel, "INVALID_SCRIPT", "script.targetWpm");
  if (explicitTargetWpm !== null) explicitScript.targetWpm = explicitTargetWpm;
  if (sc.forbiddenPhrases !== undefined && sc.forbiddenPhrases !== null) explicitScript.forbiddenPhrases = resolveForbiddenPhrases(sc, ctxLabel);

  const explicitVo = {};
  for (const key of ["quantization", "backend", "voiceName", "referenceAudio", "referenceText"]) {
    const val = resolveOptionalStr(vo, key, ctxLabel, "INVALID_VOICEOVER", `voiceover.${key}`);
    if (val !== null) explicitVo[key] = val;
  }
  const explicitSpeed = resolveOptionalFinite(vo, "speed", ctxLabel, "INVALID_VOICEOVER", "voiceover.speed");
  if (explicitSpeed !== null) explicitVo.speed = explicitSpeed;
  const explicitPauseMs = resolveOptionalFinite(vo, "pauseBetweenSegmentsMs", ctxLabel, "INVALID_VOICEOVER", "voiceover.pauseBetweenSegmentsMs");
  if (explicitPauseMs !== null) explicitVo.pauseBetweenSegmentsMs = explicitPauseMs;
  const explicitAutoTranscribe = resolveOptionalBool(vo, "autoTranscribe", ctxLabel, "INVALID_VOICEOVER", "voiceover.autoTranscribe");
  if (explicitAutoTranscribe !== null) explicitVo.autoTranscribe = explicitAutoTranscribe;

  const explicitPacing = {};
  const explicitMaxShot = resolveOptionalFinite(pa, "maxShotSeconds", ctxLabel, "INVALID_PACING", "pacing.maxShotSeconds");
  if (explicitMaxShot !== null) explicitPacing.maxShotSeconds = explicitMaxShot;
  const explicitCutSilence = resolveOptionalFinite(pa, "cutOnSilenceMs", ctxLabel, "INVALID_PACING", "pacing.cutOnSilenceMs");
  if (explicitCutSilence !== null) explicitPacing.cutOnSilenceMs = explicitCutSilence;
  const explicitZoom = resolveOptionalBool(pa, "zoomOnEmphasis", ctxLabel, "INVALID_PACING", "pacing.zoomOnEmphasis");
  if (explicitZoom !== null) explicitPacing.zoomOnEmphasis = explicitZoom;
  const explicitBeatSync = resolveOptionalBool(pa, "beatSync", ctxLabel, "INVALID_PACING", "pacing.beatSync");
  if (explicitBeatSync !== null) explicitPacing.beatSync = explicitBeatSync;

  const explicitSfx = {};
  const explicitSfxPack = resolveOptionalStr(sx, "pack", ctxLabel, "INVALID_SFX", "sfx.pack");
  if (explicitSfxPack !== null) explicitSfx.pack = explicitSfxPack;
  const explicitAmbience = assertOptionalDb(sx, "ambienceDb", ctxLabel);
  if (explicitAmbience !== null) explicitSfx.ambienceDb = explicitAmbience;
  const hasOwnDefined = (k) => Object.hasOwn(sx, k) && sx[k] !== undefined && sx[k] !== null;
  if (["transitionDb", "whooshDb", "riserDb"].some(hasOwnDefined)) {
    explicitSfx.transitionDb = reduceLegacySfxDb(sx, "transitionDb", ["whooshDb", "riserDb"], -18, ctxLabel);
  }
  if (["accentDb", "popDb", "uiSnapDb", "confirmDb", "hitDb"].some(hasOwnDefined)) {
    explicitSfx.accentDb = reduceLegacySfxDb(sx, "accentDb", ["popDb", "uiSnapDb", "confirmDb", "hitDb"], -18, ctxLabel);
  }
  const explicitDuck = assertOptionalDb(sx, "bgmDuckDb", ctxLabel);
  if (explicitDuck !== null) explicitSfx.bgmDuckDb = explicitDuck;

  const editorial = resolveAxisMerge(
    resolveAxisMerge({
      script: {
        language: "en", targetAudience: "end-users", tone: "clear", style: "direct-tutorial",
        detailLevel: "balanced", targetWpm: 150, hookStyle: "direct-promise",
        instructions: "Write concise, natural spoken prose.", forbiddenPhrases: []
      },
      voiceover: {
        quantization: "auto", backend: "auto", voiceName: "studio-neutral",
        referenceAudio: null, referenceText: null, speed: 1, pauseBetweenSegmentsMs: 250, autoTranscribe: true
      },
      pacing: { maxShotSeconds: 5, cutOnSilenceMs: 450, zoomOnEmphasis: false, beatSync: false },
      sfx: { pack: "default", ambienceDb: -28, transitionDb: -18, accentDb: -18, bgmDuckDb: -22 }
    }, options.fallbackEditorial, "editorial", ctxLabel),
    {
      ...(Object.keys(explicitScript).length > 0 ? { script: explicitScript } : {}),
      ...(Object.keys(explicitVo).length > 0 ? { voiceover: explicitVo } : {}),
      ...(Object.keys(explicitPacing).length > 0 ? { pacing: explicitPacing } : {}),
      ...(Object.keys(explicitSfx).length > 0 ? { sfx: explicitSfx } : {})
    },
    "editorial",
    ctxLabel
  );

  const activeBundle = resolveMigratedBundleId(v1Object, options);
  const name = options.name || strOr(v1Object.name, "Migrated Workspace Profile");
  return validateProfile({ schemaVersion: PROFILE_SCHEMA_VERSION, name, activeBundle, format, theme, medium, editorial }, ctxLabel);
}

export function formatProfileMarkdown(profile) {
  const valid = validateProfile(profile, "formatProfileMarkdown");
  const { format, theme, medium, editorial } = valid;
  const colorLines = Object.entries(theme.colors).map(([k, v]) => `- **${k}:** \`${v}\``).join("\n");
  const reqs = medium.runtimeRequirements.length ? medium.runtimeRequirements.join(", ") : "none";
  return [
    `# Creative Profile: ${valid.name}`, "",
    `- **Schema Version:** ${valid.schemaVersion}`,
    `- **Active Bundle:** ${valid.activeBundle ?? "custom"}`, "",
    "## 1. Format",
    `- **Aspect Ratio / Resolution:** ${format.aspectRatio} (\`${format.resolution}\`) @ ${format.fps} fps`,
    `- **Max Duration:** ${format.maxDurationSec === null ? "unlimited" : `${format.maxDurationSec}s`}`,
    `- **Target Loudness:** ${format.targetLufs} LUFS`,
    `- **Safe Zones:** top ${format.safeZones.top}px, right ${format.safeZones.right}px, ` +
      `bottom ${format.safeZones.bottom}px, left ${format.safeZones.left}px`, "",
    "## 2. Theme",
    `- **Source:** \`${theme.source}\``,
    `- **Fonts:** Heading \`${theme.fonts.heading}\`, Body \`${theme.fonts.body}\`, Mono \`${theme.fonts.mono}\``,
    `- **Captions:** \`${theme.captions.style}\` (${theme.captions.position}, ` +
      `max ${theme.captions.maxWordsPerLine} words/line, highlight \`${theme.captions.highlightColor}\`)`,
    colorLines, "",
    "## 3. Medium & Motion",
    `- **Medium:** ${medium.id ? `\`${medium.id}\`` : medium.runtime} — engine \`${medium.engine}\`, runtime \`${medium.runtime}\``,
    `- **Runtime Requirements:** ${reqs}`,
    `- **Motion Grammar:** easing \`${medium.motionGrammar.easing}\`, ` +
      `cadence \`${medium.motionGrammar.cadence}\`, camera: ${medium.motionGrammar.cameraStyle}`, "",
    "## 4. Voice & Editorial",
    `- **Script:** ${editorial.script.language} | audience \`${editorial.script.targetAudience}\` | ` +
      `tone \`${editorial.script.tone}\` | ${editorial.script.targetWpm} WPM`,
    `- **Voiceover:** \`${editorial.voiceover.voiceName}\` (speed ${editorial.voiceover.speed}, pause ${editorial.voiceover.pauseBetweenSegmentsMs}ms)`,
    `- **Pacing:** max shot ${editorial.pacing.maxShotSeconds}s, ` +
      `cut silence ${editorial.pacing.cutOnSilenceMs}ms, zoom on emphasis: ${editorial.pacing.zoomOnEmphasis}`,
    `- **SFX Mix:** pack \`${editorial.sfx.pack}\` (ambience ${editorial.sfx.ambienceDb} dB, ` +
      `transition ${editorial.sfx.transitionDb} dB, accent ${editorial.sfx.accentDb} dB, BGM duck ${editorial.sfx.bgmDuckDb} dB)`
  ].join("\n") + "\n";
}
