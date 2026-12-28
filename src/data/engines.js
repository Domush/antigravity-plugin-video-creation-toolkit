/**
 * Focused 3-engine router (HyperFrames, FFmpeg, Blender) powered by the exact v4.0.0
 * 5-axis catalog in ./axes.js.
 */
import {
  BUILTIN_THEMES,
  EDITORIALS,
  FORMATS,
  MEDIUMS,
  SHOT_RECIPES,
  STARTER_BUNDLES,
} from './axes.js';

export const ENGINES = Object.freeze({
  hyperframes: {
    id: 'hyperframes',
    label: 'HyperFrames',
    tagline: 'Deterministic HTML / CSS / GSAP / Canvas / WebGL / WebGPU Motion Graphics',
    bestFor:
      'Editorial UI demos, kinetic typography, Shiki code morphs, D3 data atlases, Lottie characters, Anime.js schematics, Three.js 3D & Rapier physics, and live-editable brand variables.',
    color: 'teal',
    runtimeKey: 'hyperframes',
    registryCount: '400+',
    installHint: 'npx hyperframes init  (includes Chrome headless capture & bundled fonts)',
    mediumCount: MEDIUMS.filter((m) => m.engine === 'hyperframes').length,
  },
  ffmpeg: {
    id: 'ffmpeg',
    label: 'FFmpeg',
    tagline: 'Local Media Mastering, Rough Cuts & Beat-Locked Montages',
    bestFor:
      'Whisper silence/retake removal, talking-head punch-ins, burned subtitles, librosa beat-locked montages, linear EBU R128 loudness mastering, and audio-video muxing.',
    color: 'sky',
    runtimeKey: 'ffmpeg',
    registryCount: null,
    installHint: 'winget install Gyan.FFmpeg  |  brew install ffmpeg  |  apt install ffmpeg',
    mediumCount: MEDIUMS.filter((m) => m.engine === 'ffmpeg').length,
  },
  blender: {
    id: 'blender',
    label: 'Blender',
    tagline: 'Headless Cycles PBR 3D Staging & Exploded Hardware CGI',
    bestFor:
      'Photoreal product turntables, anodized metal/glass PBR cyclorama lighting, exploded hardware assemblies, and macro fly-throughs.',
    color: 'amber',
    runtimeKey: 'blender',
    registryCount: null,
    installHint: 'winget install BlenderFoundation.Blender  |  brew install --cask blender',
    mediumCount: MEDIUMS.filter((m) => m.engine === 'blender').length,
  },
});

/**
 * Enriched Starter Bundles preserving legacy BRAND_TEMPLATES fields for UI components.
 */
export const BRAND_TEMPLATES = Object.freeze(
  STARTER_BUNDLES.map((bundle) => {
    const format = FORMATS.find((f) => f.id === bundle.format) || FORMATS[0];
    const theme = BUILTIN_THEMES.find((t) => t.id === bundle.theme) || BUILTIN_THEMES[0];
    const medium = MEDIUMS.find((m) => m.id === bundle.medium) || MEDIUMS[0];
    const editorial = EDITORIALS.find((e) => e.id === bundle.editorial) || EDITORIALS[0];
    return {
      ...bundle,
      aspectRatio: format.aspectRatio,
      resolution: format.resolution,
      fps: format.fps,
      targetLufs: format.targetLufs,
      colors: { ...theme.colors },
      fonts: { ...theme.fonts },
      captions: { ...theme.captions },
      engine: medium.engine,
      runtime: medium.runtime,
      targetWpm: editorial.targetWpm,
      tone: editorial.tone,
    };
  })
);

export const ROUTER_SCENARIOS = Object.freeze([
  {
    id: 'dev-review',
    label: 'Dev Review & Changelog',
    contentType: 'dev-review',
    aesthetic: 'developer telemetry changelog diff',
    preferredMediumId: 'dev-editorial-telemetry',
    suggestedBundleId: 'dev-technical',
    aspectRatio: '9:16',
  },
  {
    id: 'product-launch',
    label: 'Product UI Launch',
    contentType: 'product-promo',
    aesthetic: 'clean saas product ui spotlight',
    preferredMediumId: 'editorial-dark-ui',
    suggestedBundleId: 'tech-promo',
    aspectRatio: '16:9',
  },
  {
    id: 'liquid-glass',
    label: 'Liquid Glass UI (WebGPU)',
    contentType: 'webgpu-promo',
    aesthetic: 'frosted liquid glass shader ui aurora',
    preferredMediumId: 'liquid-glass-ui',
    suggestedBundleId: 'tech-promo',
    aspectRatio: '16:9',
  },
  {
    id: 'talking-head',
    label: 'Talking-Head Rough Cut',
    contentType: 'talking-head',
    aesthetic: 'presenter podcast tutorial clean',
    preferredMediumId: 'talking-head-clean',
    suggestedBundleId: 'creator',
    aspectRatio: '16:9',
  },
  {
    id: 'beat-montage',
    label: 'Beat-Synced Montage',
    contentType: 'beat-montage',
    aesthetic: 'fast music beat-sync shorts montage',
    preferredMediumId: 'kinetic-beat-montage',
    suggestedBundleId: 'shorts-vertical',
    aspectRatio: '9:16',
  },
  {
    id: 'code-morph',
    label: 'Code Morph Cinema',
    contentType: 'code-tutorial',
    aesthetic: 'shiki syntax diff magic move terminal',
    preferredMediumId: 'code-morph-cinema',
    suggestedBundleId: 'dev-technical',
    aspectRatio: '16:9',
  },
  {
    id: 'data-atlas',
    label: 'D3 Data Atlas & Maps',
    contentType: 'data-explainer',
    aesthetic: 'd3 choropleth flow maps animated charts',
    preferredMediumId: 'd3-data-atlas',
    suggestedBundleId: 'documentary',
    aspectRatio: '16:9',
  },
  {
    id: 'hardware-cgi',
    label: 'Exploded Hardware CGI',
    contentType: '3d-hardware',
    aesthetic: 'blender cycles photoreal exploded hardware',
    preferredMediumId: 'blender-exploded-hardware',
    suggestedBundleId: 'neutral',
    aspectRatio: '16:9',
  },
]);

function pickMedium({ contentType = '', aesthetic = '', mediumId = '' }) {
  if (mediumId) {
    const exact = MEDIUMS.find((m) => m.id === mediumId);
    if (exact) return exact;
  }
  const haystack = `${contentType} ${aesthetic}`.toLowerCase();
  let best = null;
  let bestScore = -1;

  for (const med of MEDIUMS) {
    let score = 0;
    if (haystack.includes(med.id)) score += 10;
    if (haystack.includes(med.runtime)) score += 4;
    for (const tag of med.aestheticTags) {
      if (haystack.includes(tag.toLowerCase())) score += 2;
    }
    if (med.name.toLowerCase().split(/\s+/).some((w) => w.length > 3 && haystack.includes(w))) {
      score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      best = med;
    }
  }

  return bestScore > 0
    ? best
    : MEDIUMS.find((m) => m.id === 'editorial-dark-ui') || MEDIUMS[0];
}

function pickBundleForMedium(medium, aspectRatio) {
  const exact = BRAND_TEMPLATES.find((b) => b.medium === medium.id);
  if (exact) return exact;
  if (aspectRatio === '9:16') {
    return BRAND_TEMPLATES.find((b) => b.id === 'dev-technical') || BRAND_TEMPLATES[0];
  }
  if (medium.engine === 'blender') {
    return BRAND_TEMPLATES.find((b) => b.id === 'neutral') || BRAND_TEMPLATES[0];
  }
  if (medium.id === 'd3-data-atlas' || medium.id === 'print-paper-essay') {
    return BRAND_TEMPLATES.find((b) => b.id === 'documentary') || BRAND_TEMPLATES[0];
  }
  return BRAND_TEMPLATES.find((b) => b.id === 'tech-promo') || BRAND_TEMPLATES[0];
}

function evaluateRequirements(medium, runtimes) {
  const missing = [];
  const warnings = [];
  const primaryEngineMeta = ENGINES[medium.engine] || ENGINES.hyperframes;

  if (runtimes && runtimes[primaryEngineMeta.runtimeKey] === false) {
    missing.push(primaryEngineMeta.label);
  }

  for (const req of medium.runtimeRequirements || []) {
    if (req === 'webgpu-browser') {
      const hasWebGpu = runtimes?.webgpu === true;
      if (!hasWebGpu) {
        missing.push('webgpu-browser');
        warnings.push(
          'WebGPU browser support is required for liquid-glass-ui. Falls back cleanly to editorial-dark-ui on non-WebGPU hosts.'
        );
      }
    } else if (req === 'blender-cli' && runtimes?.blender === false && !missing.includes('Blender')) {
      missing.push('blender-cli');
    } else if (req === 'ffmpeg' && runtimes?.ffmpeg === false && !missing.includes('FFmpeg')) {
      missing.push('ffmpeg');
    } else if (req === 'webgl' && runtimes?.webgl === false) {
      missing.push('webgl');
      warnings.push('WebGL acceleration is disabled; prefer a DOM/SVG medium or enable headless GPU capture.');
    } else if (req === 'wasm' && runtimes?.wasm === false) {
      missing.push('wasm');
    } else if (req === 'lottie-web' && runtimes?.lottie === false) {
      missing.push('lottie-web');
    }
  }

  return { missing, warnings };
}

/**
 * Deterministic client-side simulator mirroring vct_storyboard(action: "route_recommend") across all 25 mediums,
 * 3 engines, runtime requirements (incl. liquid-glass-ui WebGPU warning & fallback),
 * compatible shot recipes, and suggested starter bundles.
 */
export function simulateRoute({
  contentType = 'product-promo',
  aesthetic = 'saas ui spotlight',
  mediumId = '',
  aspectRatio = '16:9',
  runtimes = { hyperframes: true, ffmpeg: true, blender: false, webgpu: false, webgl: true, wasm: true, lottie: true },
} = {}) {
  const medium = pickMedium({ contentType, aesthetic, mediumId });
  const primaryEngineMeta = ENGINES[medium.engine] || ENGINES.hyperframes;
  const fallbackMedium = medium.fallbackMediumId
    ? MEDIUMS.find((m) => m.id === medium.fallbackMediumId) || null
    : null;
  const { missing, warnings } = evaluateRequirements(medium, runtimes);
  const runtimeAvailable = missing.length === 0;

  let fallbackEngine = null;
  if (!runtimeAvailable) {
    if (fallbackMedium) {
      fallbackEngine = ENGINES[fallbackMedium.engine] || ENGINES.hyperframes;
    } else if (medium.engine === 'blender') {
      fallbackEngine = ENGINES.hyperframes;
    } else if (medium.engine === 'hyperframes') {
      fallbackEngine = ENGINES.ffmpeg;
    } else {
      fallbackEngine = ENGINES.hyperframes;
    }
  }

  const suggestedBundle = pickBundleForMedium(medium, aspectRatio);
  const compatibleShotRecipes = (medium.compatibleShots || [])
    .map((id) => SHOT_RECIPES.find((s) => s.id === id))
    .filter(Boolean);
  const format = FORMATS.find((f) => f.aspectRatio === aspectRatio) || FORMATS[0];

  const reason = runtimeAvailable
    ? `Selected ${medium.name} (${medium.runtime}) on ${primaryEngineMeta.label} with ${compatibleShotRecipes.length} compatible shot recipes.`
    : fallbackMedium
      ? `${medium.name} requires ${missing.join(', ')}. Automatic safe fallback routes to ${fallbackMedium.name} (${fallbackMedium.id}) on ${fallbackEngine.label}.`
      : `${primaryEngineMeta.label} or required capability (${missing.join(', ')}) is unavailable; fallback routes to ${fallbackEngine.label}.`;

  const steps = [
    `vct_brand(action: "get") -> resolve effective ${format.aspectRatio} (${format.resolution} @ ${format.fps}fps) profile`,
    `vct_storyboard(action: "route_recommend", contentType: "${contentType}", aspectRatio: "${format.aspectRatio}")`,
    runtimeAvailable
      ? `Bind medium "${medium.id}" on ${primaryEngineMeta.label} (runtime: ${medium.runtime})`
      : fallbackMedium
        ? `Fallback to "${fallbackMedium.id}" on ${fallbackEngine.label} due to missing ${missing.join(', ')}`
        : `Fallback to ${fallbackEngine.label} while ${missing.join(', ')} is missing`,
    `Attach shot recipes: ${compatibleShotRecipes.slice(0, 3).map((s) => s.id).join(', ') || 'word-screen'}`,
    `vct_storyboard(action: "contact_sheet", async: true) -> visually inspect before full render`,
  ];

  return {
    primaryEngine: primaryEngineMeta,
    medium,
    format,
    brandTemplate: suggestedBundle.id,
    brandMeta: suggestedBundle,
    suggestedBundle,
    runtimeAvailable,
    missingRuntimes: missing,
    warnings,
    reason,
    fallbackEngine,
    fallbackMedium,
    installHint: runtimeAvailable ? null : primaryEngineMeta.installHint,
    compatibleShots: compatibleShotRecipes,
    stylePresets: [medium, ...(fallbackMedium ? [fallbackMedium] : [])],
    shotPresets: compatibleShotRecipes,
    steps,
  };
}
