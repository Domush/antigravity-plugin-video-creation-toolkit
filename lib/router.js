import { VALID_ENGINES } from "./config.js";
import { getEngineInstallHint } from "./doctor.js";
import { listPresets } from "./presets.js";

export const FALLBACK_CHAINS = Object.freeze({
  blender: Object.freeze(["threejs", "hyperframes", "ffmpeg"]),
  threejs: Object.freeze(["hyperframes", "p5", "ffmpeg"]),
  p5: Object.freeze(["hyperframes", "remotion", "ffmpeg"]),
  remotion: Object.freeze(["hyperframes", "ffmpeg"]),
  template: Object.freeze(["hyperframes", "ffmpeg"]),
  hyperframes: Object.freeze(["remotion", "ffmpeg"]),
  ffmpeg: Object.freeze([])
});

const VALID_ASPECT_RATIOS = new Set(["16:9", "9:16", "1:1", "4:5"]);

function normalizeText(val, name) {
  if (val === null || val === undefined) return "";
  if (typeof val !== "string") {
    throw new TypeError(`router ${name} must be a string`);
  }
  return val.trim().toLowerCase();
}

function normalizeInputs(inputs) {
  const signals = {
    hasBlendFile: false,
    hasHtmlScene: false,
    hasJsScript: false,
    hasTalkingHead: false,
    hasScreenRecording: false,
    hasAudio: false,
    hasTranscript: false,
    has3dModels: false,
    hasVideoClips: false,
    files: []
  };

  if (inputs === null || inputs === undefined) {
    return signals;
  }

  const absorbFile = (filePath) => {
    const clean = String(filePath || "").trim();
    if (!clean) return;
    signals.files.push(clean);
    const lower = clean.toLowerCase();
    if (lower.endsWith(".blend")) signals.hasBlendFile = true;
    if (lower.endsWith(".html") || lower.endsWith(".htm")) signals.hasHtmlScene = true;
    if (lower.endsWith(".js") || lower.endsWith(".mjs") || lower.endsWith(".tsx")) signals.hasJsScript = true;
    if (/\.(mp3|wav|aac|flac|ogg|m4a)$/i.test(lower)) signals.hasAudio = true;
    if (/\.(mp4|mov|mkv|webm|avi)$/i.test(lower)) signals.hasVideoClips = true;
    if (/\.(srt|vtt|ass|json)$/i.test(lower) && lower.includes("transcript")) signals.hasTranscript = true;
    if (/\.(glb|gltf|obj|fbx)$/i.test(lower)) signals.has3dModels = true;
  };

  if (Array.isArray(inputs)) {
    for (const item of inputs) {
      if (typeof item !== "string") {
        throw new TypeError("router inputs array entries must be strings");
      }
      absorbFile(item);
    }
    return signals;
  }

  if (typeof inputs !== "object") {
    throw new TypeError("router inputs must be an object, array of strings, or null");
  }

  for (const key of [
    "hasBlendFile",
    "hasHtmlScene",
    "hasJsScript",
    "hasTalkingHead",
    "hasScreenRecording",
    "hasAudio",
    "hasTranscript",
    "has3dModels",
    "hasVideoClips"
  ]) {
    if (inputs[key] !== undefined) {
      signals[key] = Boolean(inputs[key]);
    }
  }
  if (Array.isArray(inputs.files)) {
    for (const f of inputs.files) {
      absorbFile(f);
    }
  }
  if (typeof inputs.entry === "string") {
    absorbFile(inputs.entry);
  }
  return signals;
}

function normalizeDoctorReport(availableRuntimes) {
  if (!availableRuntimes) return null;
  if (typeof availableRuntimes !== "object" || Array.isArray(availableRuntimes)) {
    throw new TypeError("availableRuntimes must be a doctor report or runtime map object");
  }

  if (availableRuntimes.runtimes && typeof availableRuntimes.runtimes === "object") {
    return availableRuntimes;
  }

  const toEntry = (val) => {
    if (val && typeof val === "object" && "ok" in val) return val;
    return { ok: Boolean(val) };
  };

  return {
    runtimes: {
      node: availableRuntimes.node !== undefined ? toEntry(availableRuntimes.node) : { ok: true },
      ffmpeg: toEntry(availableRuntimes.ffmpeg),
      ffprobe: toEntry(availableRuntimes.ffprobe ?? availableRuntimes.ffmpeg),
      python: toEntry(availableRuntimes.python),
      hyperframes: toEntry(availableRuntimes.hyperframes),
      remotion: toEntry(availableRuntimes.remotion),
      browser: toEntry(availableRuntimes.browser ?? availableRuntimes.chrome),
      blender: toEntry(availableRuntimes.blender)
    }
  };
}

/**
 * Evaluate whether a specific rendering engine has its required local runtimes available.
 */
export function checkEngineAvailability(
  engine,
  availableRuntimes = null,
  { entry = "", platform = process.platform } = {}
) {
  const normEngine = String(engine || "").trim().toLowerCase();
  if (!VALID_ENGINES.has(normEngine)) {
    throw new TypeError(
      `Invalid engine "${String(engine)}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`
    );
  }

  const report = normalizeDoctorReport(availableRuntimes);
  if (!report) {
    return {
      engine: normEngine,
      known: false,
      available: null,
      missing: [],
      installHint: getEngineInstallHint(normEngine, platform, null)
    };
  }

  const rt = report.runtimes || {};
  const missing = [];
  const lowerEntry = String(entry || "").trim().toLowerCase();
  const isNodeScriptEntry = lowerEntry.endsWith(".js") || lowerEntry.endsWith(".mjs");

  if (normEngine === "ffmpeg") {
    if (!rt.ffmpeg?.ok) missing.push("ffmpeg");
  } else if (normEngine === "hyperframes") {
    if (!rt.ffmpeg?.ok) missing.push("ffmpeg");
    if (!rt.hyperframes?.ok) missing.push("hyperframes");
  } else if (normEngine === "remotion") {
    if (!rt.ffmpeg?.ok) missing.push("ffmpeg");
    if (!rt.remotion?.ok) missing.push("remotion");
  } else if (normEngine === "p5" || normEngine === "threejs" || normEngine === "template") {
    if (isNodeScriptEntry) {
      if (rt.node?.ok === false) missing.push("node");
    } else {
      if (!rt.ffmpeg?.ok) missing.push("ffmpeg");
      if (!rt.browser?.ok) missing.push("browser");
    }
  } else if (normEngine === "blender") {
    if (!rt.blender?.ok) missing.push("blender");
  }

  const available = missing.length === 0;
  return {
    engine: normEngine,
    known: true,
    available,
    missing,
    installHint: available ? null : getEngineInstallHint(normEngine, platform, report)
  };
}

function tokenize(...values) {
  const tokens = new Set();
  for (const val of values) {
    if (!val) continue;
    for (const part of String(val).toLowerCase().split(/[^a-z0-9.+-]+/)) {
      if (part.length >= 2) {
        tokens.add(part);
        for (const sub of part.split(/[-.+]+/)) {
          if (sub.length >= 2) tokens.add(sub);
        }
      }
    }
  }
  return tokens;
}

function selectPrimaryEngine(contentType, aesthetic, signals) {
  const combined = `${contentType} ${aesthetic}`.trim();

  if (
    signals.hasBlendFile ||
    /\b(blender|cgi|cycles|exploded|cad|fly-?through|hardware)\b/.test(combined)
  ) {
    return {
      engine: "blender",
      reason: "3D CGI, exploded hardware, or .blend scene workflow routed to Blender."
    };
  }

  if (
    signals.has3dModels ||
    /\b(threejs|three\.js|rapier|physics|hologram|webgl|3d|spatial|3d-data)\b/.test(combined)
  ) {
    return {
      engine: "threejs",
      reason: "Interactive 3D, Rapier rigid-body physics, or shader postprocessing routed to Three.js."
    };
  }

  if (
    /\b(p5|p5\.brush|watercolor|chalk|hand-?painted|character-?2d|sketch|pixelfx|pixel|retro|arcade|8-?bit|16-?bit|crt|glitch|sprite)\b/.test(
      combined
    )
  ) {
    return {
      engine: "p5",
      reason: "Hand-painted 2D brush animation or procedural pixel/canvas VFX routed to p5."
    };
  }

  if (
    /\b(template|data-?driven|infographic-?pack|batch-?shorts|plugin-?review|changelog|card-?deck|print-?paper)\b/.test(
      combined
    )
  ) {
    return {
      engine: "template",
      reason: "Data-driven HTML/SVG template or editorial card workflow routed to headless Template renderer."
    };
  }

  if (
    /\b(saas|product-?launch|promo|remotion|shotcraft|dashboard|software-?demo|ui-?tour|browser-?tour)\b/.test(
      combined
    )
  ) {
    return {
      engine: "remotion",
      reason: "SaaS product launch, UI tour, or ShotCraft promo workflow routed to Remotion."
    };
  }

  if (
    signals.hasTalkingHead ||
    signals.hasScreenRecording ||
    /\b(talking-?head|screen-?share|youtube|essay|tutorial|documentary|short-?film|narrative|editorial|lemo|noir|hyperframes|quote)\b/.test(
      combined
    )
  ) {
    return {
      engine: "hyperframes",
      reason: "Talking-head, screen-share, editorial, or HTML/CSS motion workflow routed to HyperFrames."
    };
  }

  if (
    signals.hasVideoClips ||
    /\b(rough-?cut|trim|concat|montage|captions?-?burn|ffmpeg|cut)\b/.test(combined)
  ) {
    return {
      engine: "ffmpeg",
      reason: "Direct clip assembly, rough-cut trimming, or beat-synced montage routed to FFmpeg."
    };
  }

  return {
    engine: "hyperframes",
    reason: "Default code-driven composition workflow routed to HyperFrames."
  };
}

function selectBrandTemplate(contentType, aesthetic, aspectRatio, primaryEngine) {
  const combined = `${contentType} ${aesthetic}`.trim();
  if (/\b(dev|developer|plugin|changelog|code|terminal|cli|technical-?review)\b/.test(combined)) {
    return "dev-technical";
  }
  if (aspectRatio === "9:16") return "shorts-vertical";
  if (primaryEngine === "remotion" || /\b(saas|product|launch|promo|tech|cyber|hud|telemetry|3d|blender|cgi)\b/.test(combined)) {
    return "tech-promo";
  }
  if (/\b(documentary|noir|film|editorial|essay|narrative|lemo|golden)\b/.test(combined)) {
    return "documentary";
  }
  if (/\b(talking-?head|creator|youtube|tutorial|screen-?share|podcast)\b/.test(combined)) {
    return "creator";
  }
  return "neutral";
}

function hasSubstringMatch(token, targetTokens) {
  for (const target of targetTokens) {
    if (target.includes(token) || token.includes(target)) {
      return true;
    }
  }
  return false;
}

function scorePreset(
  preset,
  { primaryEngine, contentTokens = new Set(), aestheticTokens = new Set(), aspectRatio }
) {
  let score = 0;
  if (preset.engine === primaryEngine) score += 10;
  else if (Array.isArray(preset.compatibleEngines) && preset.compatibleEngines.includes(primaryEngine)) score += 4;

  if (Array.isArray(preset.aspectRatios) && preset.aspectRatios.includes(aspectRatio)) {
    score += 2;
  }

  const tags = Array.isArray(preset.tags) ? preset.tags : [];
  const identityTokens = tokenize(preset.id, preset.name, ...tags);
  const hayTokens = tokenize(
    preset.id,
    preset.name,
    preset.sourceFamily,
    preset.brandTemplate,
    preset.summary,
    ...tags
  );

  for (const at of aestheticTokens) {
    if (identityTokens.has(at)) {
      score += 12;
    } else if (hayTokens.has(at)) {
      score += 6;
    } else if (hasSubstringMatch(at, identityTokens)) {
      score += 6;
    } else if (hasSubstringMatch(at, hayTokens)) {
      score += 3;
    }
  }

  for (const ct of contentTokens) {
    if (hayTokens.has(ct)) {
      score += 5;
    } else if (hasSubstringMatch(ct, hayTokens)) {
      score += 2;
    }
  }

  return score;
}

function buildPipelineSteps({ primaryEngine, signals, contentType, aesthetic }) {
  const combined = `${contentType} ${aesthetic}`.trim();
  const steps = [
    {
      tool: "vct_brand",
      required: true,
      reason: "Ensure .vct/brand-design-system.json is initialized before storyboarding or rendering."
    }
  ];

  if (
    signals.hasTalkingHead ||
    signals.hasTranscript ||
    /\b(talking-?head|essay|tutorial|podcast|interview|captions?|speech)\b/.test(combined)
  ) {
    steps.push({
      tool: "vct_transcribe",
      required: false,
      reason: "Extract word-level timestamps, captions, and silence/retake rough cuts via Whisper."
    });
  }

  if (
    signals.hasAudio ||
    primaryEngine === "remotion" ||
    /\b(beat|music|montage|promo|launch|shorts|reel|tiktok|fast)\b/.test(combined)
  ) {
    steps.push({
      tool: "vct_beat_sync",
      required: false,
      reason: "Detect BPM, beat frames, and downbeats via librosa to snap transitions and motion."
    });
  }

  steps.push(
    {
      tool: "vct_storyboard",
      required: true,
      reason: "Save shot plan and verify per-shot stills/contact sheet before full rendering."
    },
    {
      tool: "vct_render",
      required: true,
      reason: `Smoke-test with previewSeconds then render final output using ${primaryEngine}.`
    }
  );
  return steps;
}

/**
 * Deterministically route a video task to a primary rendering engine, runtime fallback,
 * matched style/shot presets, brand template, and recommended pipeline steps.
 */
export function recommendRoute(
  {
    contentType = "",
    aesthetic = "",
    inputs = null,
    availableRuntimes = null,
    aspectRatio = "16:9"
  } = {},
  { presetsDir, platform = process.platform } = {}
) {
  const cleanContent = normalizeText(contentType, "contentType");
  const cleanAesthetic = normalizeText(aesthetic, "aesthetic");
  const cleanAspect = normalizeText(aspectRatio || "16:9", "aspectRatio") || "16:9";
  if (!VALID_ASPECT_RATIOS.has(cleanAspect)) {
    throw new TypeError(
      `Invalid aspectRatio "${aspectRatio}". Expected one of: ${Array.from(VALID_ASPECT_RATIOS).join(", ")}`
    );
  }

  const signals = normalizeInputs(inputs);
  const { engine: primaryEngine, reason: routingReason } = selectPrimaryEngine(cleanContent, cleanAesthetic, signals);
  const availability = checkEngineAvailability(primaryEngine, availableRuntimes, {
    entry: signals.files[0] || "",
    platform
  });

  let fallbackEngine = null;
  let fallbackAvailability = null;
  if (availability.known && !availability.available) {
    for (const candidate of FALLBACK_CHAINS[primaryEngine] || []) {
      const check = checkEngineAvailability(candidate, availableRuntimes, { platform });
      if (check.available) {
        fallbackEngine = candidate;
        fallbackAvailability = check;
        break;
      }
    }
  }

  const contentTokens = tokenize(cleanContent);
  const aestheticTokens = tokenize(cleanAesthetic);
  const styles = listPresets({ category: "style", presetsDir });
  const shots = listPresets({ category: "shot", presetsDir });

  const scoreOpts = { primaryEngine, contentTokens, aestheticTokens, aspectRatio: cleanAspect };
  const stylePresets = styles
    .map((p) => ({ preset: p, score: scorePreset(p, scoreOpts) }))
    .sort((a, b) => b.score - a.score || a.preset.id.localeCompare(b.preset.id))
    .slice(0, 3)
    .map((x) => x.preset);

  const shotPresets = shots
    .map((p) => ({ preset: p, score: scorePreset(p, scoreOpts) }))
    .sort((a, b) => b.score - a.score || a.preset.id.localeCompare(b.preset.id))
    .slice(0, 4)
    .map((x) => x.preset);

  const suggestedBrandTemplate = selectBrandTemplate(cleanContent, cleanAesthetic, cleanAspect, primaryEngine);
  const recommendedPipeline = buildPipelineSteps({
    primaryEngine,
    signals,
    contentType: cleanContent,
    aesthetic: cleanAesthetic
  });

  return {
    contentType: cleanContent || null,
    aesthetic: cleanAesthetic || null,
    aspectRatio: cleanAspect,
    primaryEngine,
    routingReason,
    runtimeAvailable: availability.available,
    runtimeKnown: availability.known,
    missingRuntimes: availability.missing,
    installHint: availability.installHint,
    fallbackEngine,
    fallbackAvailable: fallbackAvailability ? fallbackAvailability.available : null,
    suggestedBrandTemplate,
    stylePresets,
    shotPresets,
    recommendedPipeline
  };
}
