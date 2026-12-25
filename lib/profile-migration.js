import { VALID_ENGINES } from "./config.js";
import {
  CAPTION_STYLES,
  PROFILE_SCHEMA_VERSION,
  ProfileMigrationError,
  isPlainObject,
  resolveAxisMerge,
  validateProfile
} from "./profile-schema.js";

const BUILTIN_BUNDLE_IDS = Object.freeze(new Set([
  "neutral",
  "creator",
  "tech-promo",
  "documentary",
  "shorts-vertical",
  "dev-technical"
]));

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

function strOr(value, fallback) {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function resolveMigratedEngine(v1Object) {
  if (v1Object.activeEngine === undefined || v1Object.activeEngine === null) return "hyperframes";
  if (typeof v1Object.activeEngine !== "string" || !v1Object.activeEngine.trim()) {
    throw new ProfileMigrationError("v1.activeEngine must be a non-empty string", { code: "INVALID_ENGINE" });
  }
  const normalized = v1Object.activeEngine.trim().toLowerCase();
  if (!VALID_ENGINES.has(normalized)) {
    throw new ProfileMigrationError(`v1.activeEngine "${v1Object.activeEngine}" is not a valid engine`, { code: "INVALID_ENGINE" });
  }
  return normalized;
}

function resolveMigratedCaptionStyle(cap) {
  if (cap.enabled !== undefined && typeof cap.enabled !== "boolean") {
    throw new ProfileMigrationError("v1.captions.enabled must be a boolean when provided", { code: "INVALID_CAPTIONS" });
  }
  if (cap.style !== undefined && cap.style !== null) {
    if (typeof cap.style !== "string" || !CAPTION_STYLES.includes(cap.style.trim())) {
      throw new ProfileMigrationError(`v1.captions.style "${String(cap.style)}" is not recognized`, { code: "INVALID_CAPTIONS" });
    }
  }
  if (cap.enabled === false) return "none";
  if (typeof cap.style === "string") return cap.style.trim();
  return "clean";
}

function resolveForbiddenPhrases(sc) {
  if (sc.forbiddenPhrases === undefined || sc.forbiddenPhrases === null) return [];
  if (!Array.isArray(sc.forbiddenPhrases)) {
    throw new ProfileMigrationError("v1.script.forbiddenPhrases must be an array", { code: "INVALID_FORBIDDEN_PHRASES" });
  }
  const out = [];
  for (let i = 0; i < sc.forbiddenPhrases.length; i += 1) {
    const item = sc.forbiddenPhrases[i];
    if (typeof item !== "string" || item.trim().length === 0) {
      throw new ProfileMigrationError(
        `v1.script.forbiddenPhrases[${i}] must be a non-empty string`,
        { code: "INVALID_FORBIDDEN_PHRASES" }
      );
    }
    out.push(item.trim());
  }
  return out;
}

function assertOptionalDb(sx, key) {
  const val = sx[key];
  if (val === undefined || val === null) return null;
  if (typeof val !== "number" || !Number.isFinite(val)) {
    throw new ProfileMigrationError(`v1.sfx.${key} must be a finite number`, { code: "INVALID_SFX" });
  }
  return val;
}

function reduceLegacySfxDb(sx, canonicalKey, legacyKeys, fallback) {
  const canonical = assertOptionalDb(sx, canonicalKey);
  if (canonical !== null) return canonical;
  const legacyValues = [];
  for (const key of legacyKeys) {
    const val = assertOptionalDb(sx, key);
    if (val !== null) legacyValues.push(val);
  }
  // Deterministic loudest-cue preservation when multiple legacy keys map to one canonical gain.
  return legacyValues.length > 0 ? Math.max(...legacyValues) : fallback;
}

function resolveFormatDefaults(aspectRatio) {
  if (aspectRatio === "1:1") {
    return {
      resolution: "1080x1080",
      maxDurationSec: 120,
      safeZones: { top: 72, right: 72, bottom: 160, left: 72 },
      targetLufs: -16
    };
  }
  if (aspectRatio === "4:5") {
    return {
      resolution: "1080x1350",
      maxDurationSec: 90,
      safeZones: { top: 100, right: 72, bottom: 240, left: 72 },
      targetLufs: -14
    };
  }
  if (aspectRatio === "21:9") {
    return {
      resolution: "2560x1080",
      maxDurationSec: null,
      safeZones: { top: 64, right: 128, bottom: 64, left: 128 },
      targetLufs: -16
    };
  }
  if (aspectRatio === "9:16") {
    return {
      resolution: "1080x1920",
      maxDurationSec: 60,
      safeZones: { top: 180, right: 140, bottom: 520, left: 60 },
      targetLufs: -14
    };
  }
  return {
    resolution: "1920x1080",
    maxDurationSec: null,
    safeZones: { top: 64, right: 96, bottom: 120, left: 96 },
    targetLufs: -16
  };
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
  if (!isPlainObject(v1Object)) {
    throw new ProfileMigrationError("migrateV1ToV2 requires a plain object input", { code: "INVALID_INPUT" });
  }
  if (v1Object.schemaVersion === PROFILE_SCHEMA_VERSION) {
    throw new ProfileMigrationError("Input is already schemaVersion 2", { code: "ALREADY_V2" });
  }
  if (v1Object.schemaVersion !== undefined && v1Object.schemaVersion !== null && v1Object.schemaVersion !== 1) {
    throw new ProfileMigrationError(
      `Unsupported v1 schemaVersion "${String(v1Object.schemaVersion)}"; expected undefined, null, or 1`,
      { code: "UNSUPPORTED_SCHEMA_VERSION" }
    );
  }
  if (v1Object.colors !== undefined && !isPlainObject(v1Object.colors)) {
    throw new ProfileMigrationError("v1.colors must be a plain object", { code: "INVALID_COLORS" });
  }

  const aspectRatio = strOr(v1Object.aspectRatio, "16:9");
  const defaults = resolveFormatDefaults(aspectRatio);
  const [vo, sc, pa, sx, cap, mot] = [
    v1Object.voiceover, v1Object.script, v1Object.pacing, v1Object.sfx, v1Object.captions, v1Object.motion
  ].map((x) => (isPlainObject(x) ? x : {}));
  const engine = resolveMigratedEngine(v1Object);

  const format = resolveAxisMerge(
    resolveAxisMerge({
      aspectRatio: "16:9",
      resolution: defaults.resolution,
      fps: 30,
      maxDurationSec: defaults.maxDurationSec,
      safeZones: { ...defaults.safeZones },
      targetLufs: defaults.targetLufs
    }, options.fallbackFormat, "format"),
    {
      ...(typeof v1Object.aspectRatio === "string" && v1Object.aspectRatio.trim() ? { aspectRatio } : {}),
      ...(typeof v1Object.resolution === "string" && v1Object.resolution.trim() ? { resolution: v1Object.resolution.trim() } : {}),
      ...(typeof v1Object.fps === "number" && Number.isFinite(v1Object.fps) ? { fps: v1Object.fps } : {}),
      ...(isPlainObject(v1Object.safeZones) ? { safeZones: { ...v1Object.safeZones } } : {}),
      ...((typeof vo.targetLufs === "number" && Number.isFinite(vo.targetLufs)) || (typeof v1Object.targetLufs === "number" && Number.isFinite(v1Object.targetLufs))
        ? { targetLufs: firstFinite([vo.targetLufs, v1Object.targetLufs], defaults.targetLufs) }
        : {})
    },
    "format"
  );

  const explicitCaptions = {};
  if (cap.enabled !== undefined || cap.style !== undefined) explicitCaptions.style = resolveMigratedCaptionStyle(cap);
  if (typeof cap.highlightColor === "string" && cap.highlightColor.trim()) explicitCaptions.highlightColor = cap.highlightColor.trim();
  if (typeof cap.position === "string" && cap.position.trim()) explicitCaptions.position = cap.position.trim();
  if (typeof cap.maxWordsPerLine === "number" && Number.isFinite(cap.maxWordsPerLine)) explicitCaptions.maxWordsPerLine = cap.maxWordsPerLine;

  const theme = resolveAxisMerge(
    resolveAxisMerge({
      source: "custom",
      colors: { background: "#101318", surface: "#1A1F28", primary: "#E5E7EB", accent: "#2DD4BF", text: "#F9FAFB" },
      fonts: { heading: "Inter", body: "Inter", mono: "JetBrains Mono" },
      captions: { style: "clean", highlightColor: "#2DD4BF", position: "bottom-center", maxWordsPerLine: 5 },
      borders: { radius: "10px", width: "1px", style: "solid" },
      surfaces: { elevation: "flat", backdrop: "solid", grainOpacity: 0 },
      fontAudit: { status: "pending", missingFonts: [], checkedAt: null, notes: "Migrated from v1 brand-design-system.json" }
    }, options.fallbackTheme, "theme"),
    {
      ...(isPlainObject(v1Object.colors) ? { colors: { ...v1Object.colors } } : {}),
      ...(isPlainObject(v1Object.fonts) ? { fonts: { ...v1Object.fonts } } : {}),
      ...(Object.keys(explicitCaptions).length > 0 ? { captions: explicitCaptions } : {})
    },
    "theme"
  );

  const explicitMotion = {
    ...(typeof mot.enterEase === "string" && mot.enterEase.trim() ? { easing: mot.enterEase.trim(), enterEase: mot.enterEase.trim() } : {}),
    ...(typeof mot.exitEase === "string" && mot.exitEase.trim() ? { exitEase: mot.exitEase.trim() } : {}),
    ...(typeof mot.staggerMs === "number" && Number.isFinite(mot.staggerMs) ? { staggerMs: mot.staggerMs } : {}),
    ...(typeof mot.banLinear === "boolean" ? { banLinear: mot.banLinear } : {})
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
    }, options.fallbackMedium, "medium"),
    {
      ...(hasExplicitEngine ? { engine, compatibleEngines: [engine] } : {}),
      ...(Object.keys(explicitMotion).length > 0 ? { motionGrammar: explicitMotion } : {})
    },
    "medium"
  );

  const explicitScript = {};
  for (const key of ["language", "targetAudience", "tone", "style", "detailLevel", "hookStyle", "instructions", "pronunciationPreset"]) {
    if (typeof sc[key] === "string" && sc[key].trim()) explicitScript[key] = sc[key].trim();
  }
  if (typeof sc.targetWpm === "number" && Number.isFinite(sc.targetWpm)) explicitScript.targetWpm = sc.targetWpm;
  if (sc.forbiddenPhrases !== undefined && sc.forbiddenPhrases !== null) explicitScript.forbiddenPhrases = resolveForbiddenPhrases(sc);

  const explicitVo = {};
  for (const key of ["quantization", "backend", "voiceName", "referenceAudio", "referenceText"]) {
    if (typeof vo[key] === "string" && vo[key].trim()) explicitVo[key] = vo[key].trim();
  }
  if (typeof vo.speed === "number" && Number.isFinite(vo.speed)) explicitVo.speed = vo.speed;
  if (typeof vo.pauseBetweenSegmentsMs === "number" && Number.isFinite(vo.pauseBetweenSegmentsMs)) explicitVo.pauseBetweenSegmentsMs = vo.pauseBetweenSegmentsMs;
  if (typeof vo.autoTranscribe === "boolean") explicitVo.autoTranscribe = vo.autoTranscribe;

  const explicitPacing = {};
  if (typeof pa.maxShotSeconds === "number" && Number.isFinite(pa.maxShotSeconds)) explicitPacing.maxShotSeconds = pa.maxShotSeconds;
  if (typeof pa.cutOnSilenceMs === "number" && Number.isFinite(pa.cutOnSilenceMs)) explicitPacing.cutOnSilenceMs = pa.cutOnSilenceMs;
  if (typeof pa.zoomOnEmphasis === "boolean") explicitPacing.zoomOnEmphasis = pa.zoomOnEmphasis;
  if (typeof pa.beatSync === "boolean") explicitPacing.beatSync = pa.beatSync;

  const explicitSfx = {};
  if (typeof sx.pack === "string" && sx.pack.trim()) explicitSfx.pack = sx.pack.trim();
  const explicitAmbience = assertOptionalDb(sx, "ambienceDb");
  if (explicitAmbience !== null) explicitSfx.ambienceDb = explicitAmbience;
  const hasTrans = ["transitionDb", "whooshDb", "riserDb"].some((k) => sx[k] !== undefined && sx[k] !== null);
  if (hasTrans) explicitSfx.transitionDb = reduceLegacySfxDb(sx, "transitionDb", ["whooshDb", "riserDb"], -18);
  const hasAccent = ["accentDb", "popDb", "uiSnapDb", "confirmDb", "hitDb"].some((k) => sx[k] !== undefined && sx[k] !== null);
  if (hasAccent) explicitSfx.accentDb = reduceLegacySfxDb(sx, "accentDb", ["popDb", "uiSnapDb", "confirmDb", "hitDb"], -18);
  const explicitDuck = assertOptionalDb(sx, "bgmDuckDb");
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
    }, options.fallbackEditorial, "editorial"),
    {
      ...(Object.keys(explicitScript).length > 0 ? { script: explicitScript } : {}),
      ...(Object.keys(explicitVo).length > 0 ? { voiceover: explicitVo } : {}),
      ...(Object.keys(explicitPacing).length > 0 ? { pacing: explicitPacing } : {}),
      ...(Object.keys(explicitSfx).length > 0 ? { sfx: explicitSfx } : {})
    },
    "editorial"
  );

  const activeBundle = resolveMigratedBundleId(v1Object, options);
  const name = options.name || strOr(v1Object.name, "Migrated Workspace Profile");
  return validateProfile({ schemaVersion: PROFILE_SCHEMA_VERSION, name, activeBundle, format, theme, medium, editorial }, "migratedProfile");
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
    `- **Safe Zones:** top ${format.safeZones.top}px, right ${format.safeZones.right}px, bottom ${format.safeZones.bottom}px, left ${format.safeZones.left}px`, "",
    "## 2. Theme",
    `- **Source:** \`${theme.source}\``,
    `- **Fonts:** Heading \`${theme.fonts.heading}\`, Body \`${theme.fonts.body}\`, Mono \`${theme.fonts.mono}\``,
    `- **Captions:** \`${theme.captions.style}\` (${theme.captions.position}, max ${theme.captions.maxWordsPerLine} words/line, highlight \`${theme.captions.highlightColor}\`)`,
    colorLines, "",
    "## 3. Medium & Motion",
    `- **Medium:** ${medium.id ? `\`${medium.id}\`` : medium.runtime} — engine \`${medium.engine}\`, runtime \`${medium.runtime}\``,
    `- **Runtime Requirements:** ${reqs}`,
    `- **Motion Grammar:** easing \`${medium.motionGrammar.easing}\`, cadence \`${medium.motionGrammar.cadence}\`, camera: ${medium.motionGrammar.cameraStyle}`, "",
    "## 4. Voice & Editorial",
    `- **Script:** ${editorial.script.language} | audience \`${editorial.script.targetAudience}\` | tone \`${editorial.script.tone}\` | ${editorial.script.targetWpm} WPM`,
    `- **Voiceover:** \`${editorial.voiceover.voiceName}\` (speed ${editorial.voiceover.speed}, pause ${editorial.voiceover.pauseBetweenSegmentsMs}ms)`,
    `- **Pacing:** max shot ${editorial.pacing.maxShotSeconds}s, cut silence ${editorial.pacing.cutOnSilenceMs}ms, zoom on emphasis: ${editorial.pacing.zoomOnEmphasis}`,
    `- **SFX Mix:** pack \`${editorial.sfx.pack}\` (ambience ${editorial.sfx.ambienceDb} dB, transition ${editorial.sfx.transitionDb} dB, accent ${editorial.sfx.accentDb} dB, BGM duck ${editorial.sfx.bgmDuckDb} dB)`
  ].join("\n") + "\n";
}
