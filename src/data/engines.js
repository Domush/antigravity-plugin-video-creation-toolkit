export const ENGINES = [
  {
    id: 'hyperframes',
    name: 'HyperFrames',
    badge: 'HTML/CSS/GSAP',
    tagline: 'Deterministic HTML/CSS/GSAP scene composition',
    bestFor: 'Talking-head overlays, editorial motion, documentaries, quote cards',
    requiredRuntimes: ['ffmpeg', 'hyperframes'],
    fallbackChain: ['remotion', 'ffmpeg'],
    installHint: 'npm install --save-dev hyperframes',
  },
  {
    id: 'remotion',
    name: 'Remotion + ShotCraft',
    badge: 'React TSX',
    tagline: 'Editable React timeline compositions & SaaS promos',
    bestFor: 'SaaS product launches, 2.5D browser tours, kinetic metric charts',
    requiredRuntimes: ['ffmpeg', 'remotion'],
    fallbackChain: ['hyperframes', 'ffmpeg'],
    installHint: 'npm install --save-dev @remotion/cli remotion',
  },
  {
    id: 'p5',
    name: 'p5.js + p5.brush / PixelFX',
    badge: '2D Canvas & VFX',
    tagline: 'Hand-painted watercolor/chalk & procedural pixel VFX',
    bestFor: 'Organic 2D explainers, chalkboard diagrams, retro CRT & RGB glitch FX',
    requiredRuntimes: ['ffmpeg', 'browser'],
    fallbackChain: ['hyperframes', 'remotion', 'ffmpeg'],
    installHint: 'Install Chrome/Edge or npx playwright install chromium',
  },
  {
    id: 'threejs',
    name: 'Three.js + Rapier',
    badge: 'WebGL 3D & Physics',
    tagline: 'Real-time 3D shaders, bloom postprocessing & rigid-body physics',
    bestFor: 'Volumetric hologram stages, Rapier physics drops, particle reveals',
    requiredRuntimes: ['ffmpeg', 'browser'],
    fallbackChain: ['hyperframes', 'p5', 'ffmpeg'],
    installHint: 'Install Chrome/Edge or npx playwright install chromium',
  },
  {
    id: 'blender',
    name: 'Blender Headless',
    badge: '3D CGI / Cycles',
    tagline: 'Photorealistic Cycles studio lighting & exploded hardware CGI',
    bestFor: 'CAD/hardware fly-throughs, exploded callouts, .blend pipelines',
    requiredRuntimes: ['blender'],
    fallbackChain: ['threejs', 'hyperframes', 'ffmpeg'],
    installHint: 'winget install BlenderFoundation.Blender (or brew/apt)',
  },
  {
    id: 'ffmpeg',
    name: 'FFmpeg Direct',
    badge: 'Native Pipeline',
    tagline: 'Zero-overhead rough-cut trimming, concatenation & caption burn-in',
    bestFor: 'Whisper silence cuts, beat-synced clip montages, loudness normalization',
    requiredRuntimes: ['ffmpeg'],
    fallbackChain: [],
    installHint: 'winget install Gyan.FFmpeg (or brew/apt)',
  },
];

export const BRAND_TEMPLATES = [
  {
    id: 'creator',
    name: 'Creator Talking-Head',
    aspectRatio: '16:9',
    resolution: '1920x1080',
    fps: 30,
    colors: { background: '#12131A', surface: '#1E202B', primary: '#4285F4', accent: '#F43F5E', text: '#F8FAFC' },
  },
  {
    id: 'documentary',
    name: 'Editorial & Documentary',
    aspectRatio: '16:9',
    resolution: '1920x1080',
    fps: 24,
    colors: { background: '#161412', surface: '#24201C', primary: '#D97706', accent: '#E5E7EB', text: '#F5F5F4' },
  },
  {
    id: 'neutral',
    name: 'Neutral Studio Baseline',
    aspectRatio: '16:9',
    resolution: '1920x1080',
    fps: 30,
    colors: { background: '#111827', surface: '#1F2937', primary: '#3B82F6', accent: '#10B981', text: '#F9FAFB' },
  },
  {
    id: 'shorts-vertical',
    name: 'Vertical Shorts & Reels',
    aspectRatio: '9:16',
    resolution: '1080x1920',
    fps: 30,
    colors: { background: '#0F172A', surface: '#1E293B', primary: '#38BDF8', accent: '#FB7185', text: '#FFFFFF' },
  },
  {
    id: 'tech-promo',
    name: 'SaaS & Product Launch Promo',
    aspectRatio: '16:9',
    resolution: '1920x1080',
    fps: 60,
    colors: { background: '#09090B', surface: '#18181B', primary: '#6366F1', accent: '#24C1E0', text: '#FFFFFF' },
  },
];

export const STYLE_PRESETS = [
  {
    id: 'opus-saas-glassmorphism',
    name: 'Opus SaaS Glassmorphic Launch',
    engine: 'remotion',
    compatibleEngines: ['remotion', 'hyperframes'],
    brandTemplate: 'tech-promo',
    sourceFamily: 'opus-video-prompts',
    tags: ['saas', 'product-launch', 'promo', 'ui', 'glassmorphism'],
    summary: 'Obsidian canvas with luminous indigo gradients, frosted UI mockups, and crisp cursor spotlights.',
  },
  {
    id: 'opus-kinetic-editorial',
    name: 'Opus Kinetic Editorial Motion',
    engine: 'remotion',
    compatibleEngines: ['remotion', 'hyperframes'],
    brandTemplate: 'creator',
    sourceFamily: 'opus-video-prompts',
    tags: ['editorial', 'typography', 'kinetic', 'motion', 'clean'],
    summary: 'High-contrast Swiss typographic grid with spring-eased word reveals and micro-parallax cards.',
  },
  {
    id: 'lemo-cyber-telemetry',
    name: 'Lemo Cyber Telemetry HUD',
    engine: 'hyperframes',
    compatibleEngines: ['hyperframes', 'remotion', 'threejs'],
    brandTemplate: 'tech-promo',
    sourceFamily: 'lemo-opuscar',
    tags: ['hud', 'telemetry', 'sci-fi', 'terminal', 'technical'],
    summary: 'Precision monospace telemetry overlays, hairline grids, and electric amber status callouts.',
  },
  {
    id: 'lemo-golden-editorial',
    name: 'Lemo Golden 35mm Editorial',
    engine: 'hyperframes',
    compatibleEngines: ['hyperframes', 'ffmpeg', 'remotion'],
    brandTemplate: 'documentary',
    sourceFamily: 'lemo-opuscar',
    tags: ['film', 'editorial', 'documentary', 'warm', 'essay'],
    summary: 'Warm Kodak-inspired golden highlights, crisp serif pull-quotes, and unhurried documentary pacing.',
  },
  {
    id: 'lemo-neo-noir',
    name: 'Lemo Neo-Noir Anamorphic',
    engine: 'hyperframes',
    compatibleEngines: ['hyperframes', 'threejs', 'ffmpeg'],
    brandTemplate: 'documentary',
    sourceFamily: 'lemo-opuscar',
    tags: ['film', 'noir', 'cinematic', 'narrative', 'anamorphic'],
    summary: 'High-contrast tungsten and cyan chiaroscuro with 35mm halation and deliberate camera push-ins.',
  },
  {
    id: 'p5-brush-watercolor',
    name: 'ClaudeAnimationBase p5.brush Watercolor',
    engine: 'p5',
    compatibleEngines: ['p5'],
    brandTemplate: 'neutral',
    sourceFamily: 'ClaudeAnimationBase',
    tags: ['p5', 'hand-painted', '2d', 'watercolor', 'character', 'explainer'],
    summary: 'Organic hand-painted ink outlines and watercolor washes on warm textured paper via p5.brush.',
  },
  {
    id: 'p5-chalk-diagram',
    name: 'ClaudeAnimationBase Chalkboard Diagram',
    engine: 'p5',
    compatibleEngines: ['p5'],
    brandTemplate: 'neutral',
    sourceFamily: 'ClaudeAnimationBase',
    tags: ['p5', 'chalk', 'sketch', 'diagram', 'explainer', 'hand-painted'],
    summary: 'Expressive charcoal and pastel chalk diagrams drawn stroke-by-stroke on a matte slate board.',
  },
  {
    id: 'pixelfx-arcade-crt',
    name: 'PixelFX Arcade CRT',
    engine: 'p5',
    compatibleEngines: ['p5', 'ffmpeg', 'hyperframes'],
    brandTemplate: 'shorts-vertical',
    sourceFamily: 'pixelfx',
    tags: ['pixel', 'pixelfx', 'retro', 'arcade', 'crt', '8-bit', 'vfx'],
    summary: 'Crisp nearest-neighbor 16-bit pixel sprites, ordered dithering, and warm phosphor CRT scanlines.',
  },
  {
    id: 'pixelfx-glitch-hud',
    name: 'PixelFX Glitch & RGB Split',
    engine: 'p5',
    compatibleEngines: ['p5', 'hyperframes', 'ffmpeg'],
    brandTemplate: 'tech-promo',
    sourceFamily: 'pixelfx',
    tags: ['pixel', 'pixelfx', 'glitch', 'cyber', 'vfx', 'transition'],
    summary: 'Procedural RGB channel separation, block-slice tears, and pixel-dissolve transition wipes.',
  },
  {
    id: 'threejs-hologram-stage',
    name: 'Three.js Volumetric Hologram Stage',
    engine: 'threejs',
    compatibleEngines: ['threejs'],
    brandTemplate: 'tech-promo',
    sourceFamily: 'threejs-postprocessing',
    tags: ['3d', 'threejs', 'hologram', 'particles', 'postprocessing', 'spatial'],
    summary: 'Luminous wireframe and point-cloud 3D stage with Fresnel rim shaders, bloom, and film grain.',
  },
  {
    id: 'threejs-rapier-physics',
    name: 'Three.js + Rapier Tactile Physics',
    engine: 'threejs',
    compatibleEngines: ['threejs'],
    brandTemplate: 'tech-promo',
    sourceFamily: 'threejs-rapier',
    tags: ['3d', 'threejs', 'physics', 'rapier', 'postprocessing', 'data'],
    summary: 'Tactile 3D rigid-body simulations with soft contact shadows, bloom, and subtle depth of field.',
  },
  {
    id: 'blender-exploded-hardware',
    name: 'Blender Studio Exploded CGI',
    engine: 'blender',
    compatibleEngines: ['blender', 'threejs'],
    brandTemplate: 'tech-promo',
    sourceFamily: 'blender',
    tags: ['blender', 'cgi', '3d', 'hardware', 'exploded', 'cycles'],
    summary: 'Photoreal studio cyclorama lighting with anodized aluminum/glass PBR shaders and macro fly-throughs.',
  },
];

export const SHOT_PRESETS = [
  { id: 'talking-head-callout', name: 'Talking-Head Subject Callout', engine: 'hyperframes', compatibleEngines: ['hyperframes', 'ffmpeg', 'remotion'], aspectRatios: ['16:9', '9:16'], sourceFamily: 'ytb-edit-kit', tags: ['talking-head', 'callout', 'overlay', 'youtube', 'creator'], summary: 'Speaker frame with subtle push-in, floating B-roll card, and pop-in annotation.' },
  { id: 'browser-tour', name: '2.5D Browser & UI Spotlight Tour', engine: 'remotion', compatibleEngines: ['remotion', 'hyperframes'], aspectRatios: ['16:9', '9:16'], sourceFamily: 'video-shotcraft', tags: ['saas', 'screen-share', 'ui', 'product-launch', 'cursor'], summary: 'Perspective-tilted browser frame with smooth cursor travel and targeted zoom-ins.' },
  { id: 'kinetic-chart', name: 'Kinetic Data & Metric Chart', engine: 'remotion', compatibleEngines: ['remotion', 'hyperframes', 'p5'], aspectRatios: ['16:9', '9:16'], sourceFamily: 'video-shotcraft', tags: ['data', 'chart', 'metrics', 'growth', 'saas', 'explainer'], summary: 'Animated bar, line, or KPI counter chart with callout badge on the peak milestone.' },
  { id: 'split-versus', name: 'Split-Screen Versus Comparison', engine: 'remotion', compatibleEngines: ['remotion', 'hyperframes', 'ffmpeg'], aspectRatios: ['16:9', '9:16'], sourceFamily: 'video-shotcraft', tags: ['comparison', 'before-after', 'saas', 'promo', 'split'], summary: 'Animated split comparing old vs. new workflows with crisp verdict badges.' },
  { id: 'word-screen', name: 'Kinetic Word-Screen', engine: 'hyperframes', compatibleEngines: ['hyperframes', 'remotion', 'ffmpeg'], aspectRatios: ['16:9', '9:16', '1:1'], sourceFamily: 'video-shotcraft', tags: ['typography', 'hook', 'talking-head', 'captions', 'kinetic'], summary: 'Full-screen high-impact word emphasis synced to vocal cadence or beat markers.' },
  { id: 'lower-third', name: 'Branded Lower-Third Banner', engine: 'hyperframes', compatibleEngines: ['hyperframes', 'remotion', 'ffmpeg'], aspectRatios: ['16:9', '9:16'], sourceFamily: 'ytb-edit-kit', tags: ['lower-third', 'speaker', 'chapter', 'title', 'documentary'], summary: 'Slide-in speaker name, role, or chapter badge anchored safely above caption lanes.' },
  { id: 'quote-card', name: 'Editorial Quote Card', engine: 'hyperframes', compatibleEngines: ['hyperframes', 'remotion', 'p5'], aspectRatios: ['16:9', '9:16', '1:1'], sourceFamily: 'lemo-opuscar', tags: ['quote', 'editorial', 'documentary', 'typography', 'narrative'], summary: 'Typographic pull-quote with animated marker highlight sweep and dark glass card.' },
  { id: 'hand-drawn-diagram', name: 'Hand-Painted Brush Diagram', engine: 'p5', compatibleEngines: ['p5'], aspectRatios: ['16:9', '9:16'], sourceFamily: 'ClaudeAnimationBase', tags: ['p5', 'hand-painted', 'diagram', 'sketch', 'watercolor', 'explainer'], summary: 'Progressive ink-and-watercolor flowchart and character reaction beat via p5.brush.' },
  { id: 'particle-reveal', name: 'Procedural Particle Reveal', engine: 'threejs', compatibleEngines: ['threejs', 'p5'], aspectRatios: ['16:9', '9:16', '1:1'], sourceFamily: 'pixelfx', tags: ['particles', 'reveal', 'logo', 'pixel', 'pixelfx', '3d'], summary: 'Swarming particles or pixel sprites coalesce into a hero mark or 3D silhouette.' },
  { id: 'physics-drop', name: 'Rapier 3D Rigid-Body Drop', engine: 'threejs', compatibleEngines: ['threejs'], aspectRatios: ['16:9', '9:16', '1:1'], sourceFamily: 'threejs-rapier', tags: ['3d', 'threejs', 'physics', 'rapier', 'explainer', 'blocks'], summary: 'Tactile 3D blocks or tokens drop, collide, and settle under deterministic Rapier physics.' },
  { id: 'exploded-callout', name: 'Exploded 3D Hardware Callout', engine: 'blender', compatibleEngines: ['blender', 'threejs'], aspectRatios: ['16:9', '1:1'], sourceFamily: 'blender', tags: ['3d', 'blender', 'hardware', 'exploded', 'cgi', 'callout'], summary: '3D assembly separates along normal axes while leader-line labels track subcomponents.' },
  { id: 'beat-montage', name: 'Beat-Synced Rapid Montage', engine: 'ffmpeg', compatibleEngines: ['ffmpeg', 'remotion', 'hyperframes'], aspectRatios: ['16:9', '9:16', '1:1'], sourceFamily: 'video-shotcraft', tags: ['montage', 'beat-sync', 'music', 'shorts', 'b-roll', 'fast'], summary: 'Frame-accurate visual cuts and micro-zooms locked directly to librosa beat markers.' },
];

const FALLBACK_CHAINS = {
  blender: ['threejs', 'hyperframes', 'ffmpeg'],
  threejs: ['hyperframes', 'p5', 'ffmpeg'],
  p5: ['hyperframes', 'remotion', 'ffmpeg'],
  remotion: ['hyperframes', 'ffmpeg'],
  hyperframes: ['remotion', 'ffmpeg'],
  ffmpeg: [],
};

function checkEngineRuntimes(engineId, runtimes) {
  const missing = [];
  if (engineId === 'ffmpeg' && !runtimes.ffmpeg) missing.push('ffmpeg');
  if (engineId === 'hyperframes') {
    if (!runtimes.ffmpeg) missing.push('ffmpeg');
    if (!runtimes.hyperframes) missing.push('hyperframes');
  }
  if (engineId === 'remotion') {
    if (!runtimes.ffmpeg) missing.push('ffmpeg');
    if (!runtimes.remotion) missing.push('remotion');
  }
  if (engineId === 'p5' || engineId === 'threejs') {
    if (!runtimes.ffmpeg) missing.push('ffmpeg');
    if (!runtimes.browser) missing.push('browser');
  }
  if (engineId === 'blender' && !runtimes.blender) missing.push('blender');
  return { available: missing.length === 0, missing };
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

function hasSubstringMatch(token, targetTokens) {
  for (const target of targetTokens) {
    if (target.includes(token) || token.includes(target)) {
      return true;
    }
  }
  return false;
}

function scorePreset(preset, { primaryEngine, contentTokens, aestheticTokens, aspectRatio }) {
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

export function simulateRoute({ contentType, aesthetic, aspectRatio, runtimes }) {
  const cleanContent = String(contentType || '').trim().toLowerCase();
  const cleanAesthetic = String(aesthetic || '').trim().toLowerCase();
  const combined = `${cleanContent} ${cleanAesthetic}`.trim();

  let primaryEngine = 'hyperframes';
  let reason = 'Default code-driven composition workflow routed to HyperFrames.';

  if (/\b(blender|cgi|cycles|exploded|cad|fly-?through|hardware)\b/.test(combined)) {
    primaryEngine = 'blender';
    reason = '3D CGI, exploded hardware, or .blend scene workflow routed to Blender.';
  } else if (/\b(threejs|three\.js|rapier|physics|hologram|webgl|3d|spatial|3d-data)\b/.test(combined)) {
    primaryEngine = 'threejs';
    reason = 'Interactive 3D, Rapier rigid-body physics, or shader postprocessing routed to Three.js.';
  } else if (/\b(p5|p5\.brush|watercolor|chalk|hand-?painted|character-?2d|sketch|pixelfx|pixel|retro|arcade|8-?bit|16-?bit|crt|glitch|sprite)\b/.test(combined)) {
    primaryEngine = 'p5';
    reason = 'Hand-painted 2D brush animation or procedural pixel/canvas VFX routed to p5.';
  } else if (/\b(saas|product-?launch|promo|remotion|shotcraft|dashboard|software-?demo|ui-?tour|browser-?tour)\b/.test(combined)) {
    primaryEngine = 'remotion';
    reason = 'SaaS product launch, UI tour, or ShotCraft promo workflow routed to Remotion.';
  } else if (/\b(talking-?head|screen-?share|youtube|essay|tutorial|documentary|short-?film|narrative|editorial|lemo|noir|hyperframes|quote)\b/.test(combined)) {
    primaryEngine = 'hyperframes';
    reason = 'Talking-head, screen-share, editorial, or HTML/CSS motion workflow routed to HyperFrames.';
  } else if (/\b(rough-?cut|trim|concat|montage|captions?-?burn|ffmpeg|cut)\b/.test(combined)) {
    primaryEngine = 'ffmpeg';
    reason = 'Direct clip assembly, rough-cut trimming, or beat-synced montage routed to FFmpeg.';
  }

  const primaryCheck = checkEngineRuntimes(primaryEngine, runtimes);
  let fallbackEngine = null;
  if (!primaryCheck.available) {
    for (const candidate of FALLBACK_CHAINS[primaryEngine] || []) {
      if (checkEngineRuntimes(candidate, runtimes).available) {
        fallbackEngine = candidate;
        break;
      }
    }
  }

  const contentTokens = tokenize(cleanContent);
  const aestheticTokens = tokenize(cleanAesthetic);
  const scoreOpts = { primaryEngine, contentTokens, aestheticTokens, aspectRatio };

  const stylePresets = [...STYLE_PRESETS]
    .map((p) => ({ p, s: scorePreset(p, scoreOpts) }))
    .sort((a, b) => b.s - a.s || a.p.id.localeCompare(b.p.id))
    .slice(0, 3)
    .map((x) => x.p);

  const shotPresets = [...SHOT_PRESETS]
    .map((p) => ({ p, s: scorePreset(p, scoreOpts) }))
    .sort((a, b) => b.s - a.s || a.p.id.localeCompare(b.p.id))
    .slice(0, 4)
    .map((x) => x.p);

  let brandTemplate = 'neutral';
  if (aspectRatio === '9:16') brandTemplate = 'shorts-vertical';
  else if (primaryEngine === 'remotion' || /\b(saas|product|launch|promo|tech|cyber|hud|telemetry|3d|blender|cgi)\b/.test(combined)) brandTemplate = 'tech-promo';
  else if (/\b(documentary|noir|film|editorial|essay|narrative|lemo|golden)\b/.test(combined)) brandTemplate = 'documentary';
  else if (/\b(talking-?head|creator|youtube|tutorial|screen-?share|podcast)\b/.test(combined)) brandTemplate = 'creator';

  const brandMeta = BRAND_TEMPLATES.find((b) => b.id === brandTemplate) || BRAND_TEMPLATES[2];
  const steps = [{ tool: 'vct_brand', required: true, note: `Initialize "${brandTemplate}" brand design system in .vct/` }];
  if (/\b(talking-?head|essay|tutorial|podcast|interview|captions?|speech)\b/.test(combined)) {
    steps.push({ tool: 'vct_transcribe', required: false, note: 'Whisper speech transcription & silence/retake cuts (async: true)' });
  }
  if (primaryEngine === 'remotion' || /\b(beat|music|montage|promo|launch|shorts|reel|tiktok|fast)\b/.test(combined)) {
    steps.push({ tool: 'vct_beat_sync', required: false, note: 'librosa BPM & frame-aligned onset markers (async: true)' });
  }
  steps.push(
    { tool: 'vct_storyboard', required: true, note: 'Aspect-aware labeled shot stills & contact sheet gate (async: true)' },
    { tool: 'vct_render', required: true, note: `Smoke-test (previewSeconds: 8) then render via ${fallbackEngine || primaryEngine} (async: true + vct_status)` }
  );

  const engineMeta = ENGINES.find((e) => e.id === primaryEngine);
  return {
    primaryEngine,
    reason,
    runtimeAvailable: primaryCheck.available,
    missingRuntimes: primaryCheck.missing,
    installHint: engineMeta?.installHint || 'Run vct_doctor',
    fallbackEngine,
    brandTemplate,
    brandMeta,
    stylePresets,
    shotPresets,
    steps,
  };
}
