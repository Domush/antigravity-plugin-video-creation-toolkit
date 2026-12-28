import { VALID_ENGINES } from "./config.js";
import { getEngineInstallHint } from "./doctor.js";
import { listMediums, listShots } from "./presets.js";

export const FALLBACK_CHAINS = Object.freeze({
  blender: Object.freeze(["hyperframes", "ffmpeg"]),
  hyperframes: Object.freeze(["ffmpeg"]),
  ffmpeg: Object.freeze([])
});

const VALID_ASPECT_RATIOS = new Set(["16:9", "9:16", "1:1", "4:5", "21:9"]);

function normalizeText(val, name) {
  if (val === null || val === undefined) return "";
  if (typeof val !== "string") throw new TypeError(`router ${name} must be a string`);
  return val.trim().toLowerCase();
}

function normalizeInputs(inputs) {
  const signals = {
    hasBlendFile: false, hasHtmlScene: false, hasJsScript: false,
    hasTalkingHead: false, hasScreenRecording: false, hasAudio: false,
    hasTranscript: false, has3dModels: false, hasVideoClips: false, files: []
  };
  if (inputs === null || inputs === undefined) return signals;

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
      if (typeof item !== "string") throw new TypeError("router inputs array entries must be strings");
      absorbFile(item);
    }
    return signals;
  }
  if (typeof inputs !== "object") {
    throw new TypeError("router inputs must be an object, array of strings, or null");
  }
  for (const key of [
    "hasBlendFile", "hasHtmlScene", "hasJsScript", "hasTalkingHead",
    "hasScreenRecording", "hasAudio", "hasTranscript", "has3dModels", "hasVideoClips"
  ]) {
    if (inputs[key] !== undefined) signals[key] = Boolean(inputs[key]);
  }
  if (Array.isArray(inputs.files)) for (const f of inputs.files) absorbFile(f);
  if (typeof inputs.entry === "string") absorbFile(inputs.entry);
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
  const toEntry = (val) => (val && typeof val === "object" && "ok" in val ? val : { ok: Boolean(val) });
  return {
    runtimes: {
      node: availableRuntimes.node !== undefined ? toEntry(availableRuntimes.node) : { ok: true },
      ffmpeg: toEntry(availableRuntimes.ffmpeg),
      ffprobe: toEntry(availableRuntimes.ffprobe ?? availableRuntimes.ffmpeg),
      python: toEntry(availableRuntimes.python),
      hyperframes: toEntry(availableRuntimes.hyperframes),
      browser: toEntry(availableRuntimes.browser ?? availableRuntimes.chrome),
      blender: toEntry(availableRuntimes.blender),
      ...(availableRuntimes.webgpu !== undefined ? { webgpu: toEntry(availableRuntimes.webgpu) } : {})
    }
  };
}

/**
 * Evaluate whether a specific rendering engine has its required local runtimes available.
 */
export function checkEngineAvailability(
  engine,
  availableRuntimes = null,
  { platform = process.platform } = {}
) {
  const normEngine = String(engine || "").trim().toLowerCase();
  if (!VALID_ENGINES.has(normEngine)) {
    throw new TypeError(`Invalid engine "${String(engine)}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`);
  }
  const report = normalizeDoctorReport(availableRuntimes);
  if (!report) {
    return { engine: normEngine, known: false, available: null, missing: [], installHint: getEngineInstallHint(normEngine, platform, null) };
  }
  const rt = report.runtimes || {};
  const missing = [];
  if (normEngine === "ffmpeg") {
    if (!rt.ffmpeg?.ok) missing.push("ffmpeg");
  } else if (normEngine === "hyperframes") {
    if (!rt.ffmpeg?.ok) missing.push("ffmpeg");
    if (!rt.hyperframes?.ok) missing.push("hyperframes");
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

/**
 * Evaluate medium runtimeRequirements (for example, webgpu-browser) and report warnings plus fallbackMediumId.
 */
export function checkMediumRuntimeRequirements(medium, availableRuntimes = null) {
  const reqs = Array.isArray(medium?.runtimeRequirements) ? medium.runtimeRequirements : [];
  const report = normalizeDoctorReport(availableRuntimes);
  const rt = report?.runtimes || {};
  const warnings = [];
  const unmet = [];
  let fallbackMediumId = null;

  for (const req of reqs) {
    if (req === "webgpu-browser" && rt.webgpu?.ok !== true) {
      unmet.push(req);
      warnings.push(
        `Medium "${medium.id}" requires runtime "${req}" which is unavailable or unverified in headless rendering; falling back to "${medium.fallbackMediumId || "editorial-dark-ui"}".`
      );
      fallbackMediumId = medium.fallbackMediumId || "editorial-dark-ui";
    } else if (req === "blender-cli" && report && !rt.blender?.ok) {
      unmet.push(req);
      warnings.push(`Medium "${medium.id}" requires "${req}" (Blender CLI not detected).`);
      if (medium.fallbackMediumId) fallbackMediumId = medium.fallbackMediumId;
    } else if (req === "ffmpeg" && report && !rt.ffmpeg?.ok) {
      unmet.push(req);
      warnings.push(`Medium "${medium.id}" requires "${req}" (FFmpeg not detected).`);
      if (medium.fallbackMediumId) fallbackMediumId = medium.fallbackMediumId;
    }
  }

  return { requirements: reqs, unmetRequirements: unmet, warnings, fallbackMediumId };
}

function tokenize(...values) {
  const tokens = new Set();
  for (const val of values) {
    if (!val) continue;
    for (const part of String(val).toLowerCase().split(/[^a-z0-9.+-]+/)) {
      if (part.length >= 2) {
        tokens.add(part);
        for (const sub of part.split(/[-.+]+/)) if (sub.length >= 2) tokens.add(sub);
      }
    }
  }
  return tokens;
}

function hasSubstringMatch(token, targetTokens) {
  for (const target of targetTokens) {
    if (target.includes(token) || token.includes(target)) return true;
  }
  return false;
}

function selectPrimaryEngine(contentType, aesthetic, signals, profile) {
  const combined = `${contentType} ${aesthetic}`.trim();
  if (signals.hasBlendFile || /\b(blender|cgi|cycles|exploded|cad|fly-?through|hardware)\b/.test(combined)) {
    return { engine: "blender", reason: "3D CGI, exploded hardware, or .blend scene workflow routed to Blender." };
  }
  if (signals.has3dModels || /\b(threejs|three\.js|rapier|physics|hologram|webgl|3d|spatial|3d-data)\b/.test(combined)) {
    return { engine: "hyperframes", reason: "Interactive WebGL/Three.js scenes and physics motion routed to HyperFrames HTML compositions." };
  }
  if (/\b(p5|p5\.brush|watercolor|chalk|hand-?painted|character-?2d|sketch|pixelfx|pixel|retro|arcade|8-?bit|16-?bit|crt|glitch|sprite)\b/.test(combined)) {
    return { engine: "hyperframes", reason: "Hand-painted 2D brush animation and procedural pixel/canvas VFX routed to HyperFrames HTML compositions." };
  }
  if (/\b(saas|product-?launch|promo|dashboard|software-?demo|ui-?tour|browser-?tour|data-?driven|infographic|plugin-?review|changelog|card-?deck|print-?paper|liquid-?glass|webgpu)\b/.test(combined)) {
    return { engine: "hyperframes", reason: "Product promo, UI tour, and data-driven editorial infographic workflow routed to HyperFrames." };
  }
  if (signals.hasTalkingHead || signals.hasScreenRecording || /\b(talking-?head|screen-?share|youtube|essay|tutorial|documentary|short-?film|narrative|editorial|lemo|noir|hyperframes|quote)\b/.test(combined)) {
    return { engine: "hyperframes", reason: "Talking-head, screen-share, editorial, or HTML/CSS motion workflow routed to HyperFrames." };
  }
  if (signals.hasVideoClips || /\b(rough-?cut|trim|concat|montage|captions?-?burn|ffmpeg|cut)\b/.test(combined)) {
    return { engine: "ffmpeg", reason: "Direct clip assembly, rough-cut trimming, or beat-synced montage routed to FFmpeg." };
  }
  if (profile?.medium?.engine && VALID_ENGINES.has(profile.medium.engine)) {
    return { engine: profile.medium.engine, reason: `Matched active profile medium engine (${profile.medium.id || profile.medium.engine}).` };
  }
  return { engine: "hyperframes", reason: "Default code-driven composition workflow routed to HyperFrames." };
}

function selectBundle(contentType, aesthetic, aspectRatio) {
  const combined = `${contentType} ${aesthetic}`.trim();
  if (/\b(dev|developer|plugin|changelog|code|terminal|cli|technical-?review)\b/.test(combined)) return "dev-technical";
  if (/\b(documentary|noir|film|editorial|essay|narrative|lemo|golden)\b/.test(combined)) return "documentary";
  if (aspectRatio === "9:16") return "shorts-vertical";
  if (/\b(saas|product|launch|promo|tech|cyber|hud|telemetry|3d|blender|cgi|liquid-?glass)\b/.test(combined)) return "tech-promo";
  if (/\b(talking-?head|creator|youtube|tutorial|screen-?share|podcast)\b/.test(combined)) return "creator";
  return "neutral";
}

function scoreMedium(medium, { primaryEngine, contentTokens, aestheticTokens, profileMediumId }) {
  let score = 0;
  if (profileMediumId && medium.id === profileMediumId && contentTokens.size === 0 && aestheticTokens.size === 0) score += 15;
  if (medium.engine === primaryEngine) score += 10;
  else if (Array.isArray(medium.compatibleEngines) && medium.compatibleEngines.includes(primaryEngine)) score += 4;

  const tags = Array.isArray(medium.aestheticTags) ? medium.aestheticTags : [];
  const identityTokens = tokenize(medium.id, medium.name, medium.runtime, ...tags);
  const hayTokens = tokenize(
    medium.id, medium.name, medium.sourceFamily, medium.runtime, medium.description,
    ...(medium.registryHints || []), ...(medium.promptHints || []), ...tags
  );

  for (const at of aestheticTokens) {
    if (identityTokens.has(at)) score += 12;
    else if (hayTokens.has(at)) score += 6;
    else if (hasSubstringMatch(at, identityTokens)) score += 6;
    else if (hasSubstringMatch(at, hayTokens)) score += 3;
  }
  for (const ct of contentTokens) {
    if (hayTokens.has(ct)) score += 5;
    else if (hasSubstringMatch(ct, hayTokens)) score += 2;
  }
  return score;
}

function scoreShot(shot, { primaryEngine, contentTokens, aestheticTokens, aspectRatio, primaryMedium }) {
  let score = 0;
  if (primaryMedium?.compatibleShots?.includes(shot.id)) score += 12;
  if (shot.engine === primaryEngine) score += 10;
  else if (Array.isArray(shot.compatibleEngines) && shot.compatibleEngines.includes(primaryEngine)) score += 4;
  if (Array.isArray(shot.aspectRatios) && shot.aspectRatios.includes(aspectRatio)) score += 2;

  const tags = Array.isArray(shot.tags) ? shot.tags : [];
  const identityTokens = tokenize(shot.id, shot.name, ...tags);
  const hayTokens = tokenize(shot.id, shot.name, shot.sourceFamily, shot.summary, ...tags);
  for (const at of aestheticTokens) {
    if (identityTokens.has(at)) score += 10;
    else if (hayTokens.has(at)) score += 5;
    else if (hasSubstringMatch(at, identityTokens)) score += 5;
  }
  for (const ct of contentTokens) {
    if (hayTokens.has(ct)) score += 5;
    else if (hasSubstringMatch(ct, hayTokens)) score += 2;
  }
  return score;
}

function buildPipelineSteps({ primaryEngine, signals, contentType, aesthetic, profile }) {
  const combined = `${contentType} ${aesthetic}`.trim();
  const steps = [
    {
      tool: "vct_brand",
      required: true,
      reason: profile
        ? "Verify or refine the active 5-axis .vct/profile.json before storyboarding or rendering."
        : "Initialize .vct/profile.json via vct_brand(action: \"init\") before storyboarding or rendering."
    }
  ];
  if (signals.hasTalkingHead || signals.hasTranscript || /\b(talking-?head|essay|tutorial|podcast|interview|captions?|speech)\b/.test(combined)) {
    steps.push({ tool: "vct_audio", action: "transcribe", required: false, reason: "Extract word-level timestamps, captions, and silence/retake rough cuts via Whisper." });
  }
  if (signals.hasAudio || /\b(beat|music|montage|promo|launch|shorts|reel|tiktok|fast)\b/.test(combined)) {
    steps.push({ tool: "vct_audio", action: "beat_sync", required: false, reason: "Detect BPM, beat frames, and downbeats via librosa to snap transitions and motion." });
  }
  steps.push(
    { tool: "vct_storyboard", required: true, reason: "Save shot plan and verify per-shot stills/contact sheet before full rendering." },
    { tool: "vct_render", required: true, reason: `Smoke-test with previewSeconds then render final output using ${primaryEngine}.` }
  );
  return steps;
}

const COMPARISON_SHOT_ID_RE = /(?:^|[-_])(?:compare|comparison|versus|vs|split|before-?after)(?:$|[-_])/i;

function isNonEmptyValue(val) {
  if (typeof val === "string") return val.trim().length > 0;
  if (typeof val === "number") return Number.isFinite(val);
  if (Array.isArray(val)) return val.length > 0;
  if (val && typeof val === "object") return Object.keys(val).length > 0;
  return false;
}

/**
 * Guard helper returning true only when scene props contain explicit comparison data
 * (before/after, left/right, a/b, vs, or a comparison items array of >= 2 entries).
 */
export function hasComparisonProps(props) {
  if (!props || typeof props !== "object" || Array.isArray(props)) return false;
  const hasPair = (a, b) => isNonEmptyValue(props[a]) && isNonEmptyValue(props[b]);
  if (hasPair("before", "after") || hasPair("beforeLabel", "afterLabel")) return true;
  if (hasPair("left", "right") || hasPair("leftLabel", "rightLabel")) return true;
  if (hasPair("optionA", "optionB") || hasPair("a", "b")) return true;
  if (Array.isArray(props.comparison) && props.comparison.length >= 2) return true;
  if (Array.isArray(props.columns) && props.columns.length >= 2) return true;
  return false;
}

function isComparisonShotPreset(shot) {
  if (!shot || typeof shot !== "object") return false;
  if (COMPARISON_SHOT_ID_RE.test(String(shot.id || ""))) return true;
  const tags = Array.isArray(shot.tags) ? shot.tags : [];
  return tags.some((t) => COMPARISON_SHOT_ID_RE.test(String(t || "")));
}

/**
 * Deterministically route a video task using the 5-axis profile, all 25 mediums, runtime requirement checks,
 * matched shot presets, suggested bundle, optional medium/shot allow/exclude filters, and comparison-prop guard.
 */
export function recommendRoute(
  {
    contentType = "",
    aesthetic = "",
    inputs = null,
    availableRuntimes = null,
    aspectRatio = null,
    profile = null,
    allowedMediumIds = null,
    excludedShotIds = null,
    sceneProps = null
  } = {},
  { presetsDir, platform = process.platform } = {}
) {
  const cleanContent = normalizeText(contentType, "contentType");
  const cleanAesthetic = normalizeText(aesthetic, "aesthetic");
  const cleanAspect = normalizeText(aspectRatio || profile?.format?.aspectRatio || "16:9", "aspectRatio") || "16:9";
  if (!VALID_ASPECT_RATIOS.has(cleanAspect)) {
    throw new TypeError(`Invalid aspectRatio "${aspectRatio}". Expected one of: ${Array.from(VALID_ASPECT_RATIOS).join(", ")}`);
  }

  const signals = normalizeInputs(inputs);
  const { engine: primaryEngine, reason: routingReason } = selectPrimaryEngine(cleanContent, cleanAesthetic, signals, profile);
  const availability = checkEngineAvailability(primaryEngine, availableRuntimes, { platform });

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
  const allMediums = listMediums({ presetsDir });
  const allShots = listShots({ presetsDir });
  const profileMediumId = profile?.medium?.id || null;

  let candidateMediums = allMediums;
  if (Array.isArray(allowedMediumIds) && allowedMediumIds.length > 0) {
    const allowSet = new Set(allowedMediumIds.map((id) => String(id || "").trim()).filter(Boolean));
    candidateMediums = allMediums.filter((m) => allowSet.has(m.id));
  }
  if (candidateMediums.length === 0) candidateMediums = allMediums;

  const matchedMediums = candidateMediums
    .map((m) => ({ medium: m, score: scoreMedium(m, { primaryEngine, contentTokens, aestheticTokens, profileMediumId }) }))
    .sort((a, b) => b.score - a.score || a.medium.id.localeCompare(b.medium.id))
    .slice(0, 3)
    .map((x) => x.medium);

  const primaryMedium = matchedMediums[0] || null;
  const reqCheck = checkMediumRuntimeRequirements(primaryMedium, availableRuntimes);

  const excludeSet = new Set(
    Array.isArray(excludedShotIds) ? excludedShotIds.map((id) => String(id || "").trim()).filter(Boolean) : []
  );
  const blockComparisonShots = sceneProps !== null && sceneProps !== undefined && !hasComparisonProps(sceneProps);
  const candidateShots = allShots.filter((s) => {
    if (excludeSet.has(s.id)) return false;
    if (blockComparisonShots && isComparisonShotPreset(s)) return false;
    return true;
  });

  const shotPresets = candidateShots
    .map((s) => ({ shot: s, score: scoreShot(s, { primaryEngine, contentTokens, aestheticTokens, aspectRatio: cleanAspect, primaryMedium }) }))
    .sort((a, b) => b.score - a.score || a.shot.id.localeCompare(b.shot.id))
    .slice(0, 4)
    .map((x) => x.shot);

  const suggestedBundle = selectBundle(cleanContent, cleanAesthetic, cleanAspect);
  const recommendedPipeline = buildPipelineSteps({ primaryEngine, signals, contentType: cleanContent, aesthetic: cleanAesthetic, profile });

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
    suggestedBundle,
    primaryMedium,
    matchedMediums,
    runtimeRequirements: reqCheck.requirements,
    runtimeWarnings: reqCheck.warnings,
    fallbackMediumId: reqCheck.fallbackMediumId,
    shotPresets,
    activeAxes: profile
      ? {
          format: profile.format?.id || null,
          theme: profile.theme?.id || profile.theme?.source || null,
          medium: profile.medium?.id || null,
          editorial: profile.editorial?.id || null,
          activeBundle: profile.activeBundle || null
        }
      : null,
    recommendedPipeline
  };
}
