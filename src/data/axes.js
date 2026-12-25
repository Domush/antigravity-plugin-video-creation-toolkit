/**
 * Exact 5-Axis Creative Profile catalogs synced from antigravity-plugin-video-creation-toolkit v3.1.0.
 * Zero invented IDs: every format, theme, frame preset, medium, editorial, bundle, shot recipe, and font
 * corresponds directly to presets JSON files, lib/hyperframes-variables.js, and HyperFrames frame-presets.
 */

export const BUNDLED_FONTS = Object.freeze([
  'Inter', 'Montserrat', 'Outfit', 'Nunito', 'Oswald', 'League Gothic',
  'Archivo Black', 'Space Mono', 'IBM Plex Mono', 'JetBrains Mono',
  'EB Garamond', 'Playfair Display', 'Source Code Pro', 'Noto Sans JP',
  'Roboto', 'Open Sans', 'Lato', 'Poppins',
]);

export const CAPTION_STYLES = Object.freeze([
  { id: 'none', label: 'None', desc: 'Clean frame with no burned-in caption layer.' },
  { id: 'clean', label: 'Clean', desc: 'Crisp single-line subtitle rail with restrained contrast pill.' },
  { id: 'bold-highlight', label: 'Bold Highlight', desc: 'High-contrast active word accent tuned for social feeds.' },
  { id: 'karaoke', label: 'Karaoke', desc: 'Word-level Whisper timing sweep aligned to narration cadence.' },
  { id: 'boxed', label: 'Boxed', desc: 'Opaque editorial card backing for busy live-action or UI footage.' },
]);

export const THEME_GUARDRAILS = Object.freeze([
  {
    id: 'font-audit',
    title: 'Automated Font Audit',
    detail: 'Checks heading, body, and mono families against the 18 bundled HyperFrames fonts; offers WOFF2 download, bundled mapping, or passthrough.',
  },
  {
    id: 'allowlist',
    title: 'HTTPS Host Allowlist',
    detail: 'Remote FRAME.md, DESIGN.md, and font fetches are restricted strictly to raw.githubusercontent.com, api.github.com, fonts.googleapis.com, and fonts.gstatic.com.',
  },
  {
    id: 'css-guard',
    title: 'CSS & Color Sanitizer',
    detail: 'Blocks unsafe CSS functions (url, expression, image-set, @import), control characters, unknown color names, and non-contained symlink paths.',
  },
  {
    id: 'woff2-verify',
    title: 'WOFF2 Binary Verification',
    detail: 'Validates magic bytes (wOF2), enforces 2 MB file and 8-file-per-family caps, and writes assets atomically to .vct/themes/.',
  },
]);

export const FORMATS = Object.freeze([
  {
    id: 'youtube-16x9',
    name: 'YouTube Widescreen 16:9',
    description: 'Standard 1080p landscape format for tutorials, essays, product demos, and long-form YouTube uploads.',
    aspectRatio: '16:9', resolution: '1920x1080', fps: 30, maxDurationSec: null, targetLufs: -16,
    safeZones: { top: 64, right: 96, bottom: 120, left: 96 },
  },
  {
    id: 'shorts-9x16',
    name: 'Vertical Shorts & Reels 9:16',
    description: 'Full-screen portrait format for YouTube Shorts, TikTok, and Instagram Reels with platform UI safe zones.',
    aspectRatio: '9:16', resolution: '1080x1920', fps: 30, maxDurationSec: 60, targetLufs: -14,
    safeZones: { top: 180, right: 140, bottom: 520, left: 60 },
  },
  {
    id: 'reels-4x5',
    name: 'Social Feed Portrait 4:5',
    description: 'Tall feed format optimized for LinkedIn, Instagram, and X timeline playback without full-screen cropping.',
    aspectRatio: '4:5', resolution: '1080x1350', fps: 30, maxDurationSec: 90, targetLufs: -14,
    safeZones: { top: 100, right: 72, bottom: 240, left: 72 },
  },
  {
    id: 'square-1x1',
    name: 'Square Feed 1:1',
    description: 'Balanced square frame for cross-platform social feeds, embedded docs, and changelog carousels.',
    aspectRatio: '1:1', resolution: '1080x1080', fps: 30, maxDurationSec: 120, targetLufs: -14,
    safeZones: { top: 72, right: 72, bottom: 160, left: 72 },
  },
  {
    id: 'cinema-24',
    name: 'Cinema Scope 2.39:1 (24fps)',
    description: 'Anamorphic widescreen theatrical canvas at 24 fps for documentary essays, narrative shorts, and trailers.',
    aspectRatio: '2.39:1', resolution: '1920x804', fps: 24, maxDurationSec: null, targetLufs: -16,
    safeZones: { top: 48, right: 96, bottom: 48, left: 96 },
  },
  {
    id: 'ultrawide-21x9',
    name: 'Ultrawide Showcase 21:9',
    description: 'Expansive horizontal canvas for product keynotes, hardware demos, and wide desktop walkthroughs.',
    aspectRatio: '21:9', resolution: '2560x1080', fps: 30, maxDurationSec: null, targetLufs: -16,
    safeZones: { top: 64, right: 128, bottom: 64, left: 128 },
  },
]);

export const BUILTIN_THEMES = Object.freeze([
  {
    id: 'neutral-dark',
    name: 'Neutral Dark',
    description: 'High-contrast matte charcoal canvas with crisp off-white typography and a restrained teal accent.',
    source: 'builtin',
    colors: {
      background: '#101318', surface: '#1A1F28', primary: '#E5E7EB',
      accent: '#2DD4BF', text: '#F9FAFB', muted: '#94A3B8', border: '#2B3240',
    },
    fonts: { heading: 'Inter', body: 'Inter', mono: 'JetBrains Mono' },
    captions: { style: 'clean', highlightColor: '#5EEAD4', position: 'bottom-center', maxWordsPerLine: 5 },
    borders: { radius: '10px', width: '1px', style: 'solid' },
    surfaces: { elevation: 'flat', backdrop: 'solid', grainOpacity: 0 },
    fontAudit: { status: 'bundled', missingFonts: [], notes: 'Uses HyperFrames bundled families only.' },
  },
  {
    id: 'neutral-light',
    name: 'Neutral Light',
    description: 'Clean off-white editorial surface with deep slate ink typography and a focused cobalt accent.',
    source: 'builtin',
    colors: {
      background: '#F8FAFC', surface: '#FFFFFF', primary: '#0F172A',
      accent: '#2563EB', text: '#0F172A', muted: '#475569', border: '#CBD5E1',
    },
    fonts: { heading: 'Inter', body: 'Inter', mono: 'JetBrains Mono' },
    captions: { style: 'clean', highlightColor: '#2563EB', position: 'bottom-center', maxWordsPerLine: 5 },
    borders: { radius: '10px', width: '1px', style: 'solid' },
    surfaces: { elevation: 'subtle', backdrop: 'solid', grainOpacity: 0 },
    fontAudit: { status: 'bundled', missingFonts: [], notes: 'Uses HyperFrames bundled families only.' },
  },
]);

export const HYPERFRAMES_FRAME_PRESETS = Object.freeze([
  { id: 'biennale-yellow', name: 'Biennale Yellow', source: 'hyperframes-frame-preset', swatches: ['#E9E5DB', '#DCD6C4', '#F1EE2E', '#F8F39B'], fonts: ['Instrument Serif', 'Archivo', 'JetBrains Mono'], summary: 'Warm parchment ground, indigo ink, solar yellow bloom, and 1px hairline rules.' },
  { id: 'blockframe', name: 'BlockFrame', source: 'hyperframes-frame-preset', swatches: ['#000000', '#FFFDF5', '#FE90E8', '#C0F7FE'], fonts: ['Inter', 'Space Grotesk'], summary: '4px black borders, hard offset shadows, and five-pastel candy accents.' },
  { id: 'blue-professional', name: 'Blue Professional', source: 'hyperframes-frame-preset', swatches: ['#fdfae7', '#1e2bfa', '#111111', '#6b6b6b'], fonts: ['Space Grotesk', 'Inter'], summary: 'Warm cream canvas with saturated cobalt accent and soft tinted flat cards.' },
  { id: 'bold-poster', name: 'Bold Poster', source: 'hyperframes-frame-preset', swatches: ['#FFFFFF', '#1C1410', '#D8000F', '#F5F2EF'], fonts: ['Shrikhand', 'Libre Baskerville', 'Space Grotesk'], summary: 'Poster-scale tomato red display, double-border grids, and brown-black ink.' },
  { id: 'broadside', name: 'Broadside', source: 'hyperframes-frame-preset', swatches: ['#111111', '#1A1A18', '#E85D26', '#F0ECE5'], fonts: ['Barlow', 'IBM Plex Mono'], summary: 'Two-register ink-black and fire-orange flat editorial planes with mono chrome.' },
  { id: 'capsule', name: 'Capsule', source: 'hyperframes-frame-preset', swatches: ['#F5F5F0', '#1A1A1A', '#FFFFFF', '#E85D4E'], fonts: ['Inter', 'Space Grotesk'], summary: 'Cream editorial field with pill geometry (9999px / 2rem) and crisp coral hits.' },
  { id: 'cartesian', name: 'Cartesian', source: 'hyperframes-frame-preset', swatches: ['#EDE8E0', '#E2DBD1', '#1A1A1A', '#8A8178'], fonts: ['Playfair Display', 'Inter'], summary: 'Five-tone warm-stone palette with serif hierarchy and restrained geometric balance.' },
  { id: 'cobalt-grid', name: 'Cobalt Grid', source: 'hyperframes-frame-preset', swatches: ['#F0EBDE', '#E6E0CE', '#1F2BE0', '#5560E5'], fonts: ['Space Grotesk', 'IBM Plex Mono'], summary: 'Cream paper paired with electric cobalt ink across crisp architectural grids.' },
  { id: 'code-editorial', name: 'Code editorial', source: 'hyperframes-frame-preset', swatches: ['#141413', '#FAF9F5', '#EFE9DE', '#CC785C'], fonts: ['Inter', 'JetBrains Mono'], summary: 'Warm paper tiles with charcoal ink and muted terracotta coral developer accents.' },
  { id: 'coral', name: 'Coral', source: 'hyperframes-frame-preset', swatches: ['#E85D5D', '#D44A4A', '#F5F0E8', '#1A1A1A'], fonts: ['Inter', 'JetBrains Mono'], summary: 'Three-surface coral, warm cream, and black broadcast-editorial rhythm.' },
  { id: 'creative-mode', name: 'Creative Mode', source: 'hyperframes-frame-preset', swatches: ['#EFE9D9', '#E4DCC4', '#0F0F0F', '#1F8A4C'], fonts: ['Inter', 'Space Grotesk'], summary: 'Warm cream canvas, obsidian ink, and disciplined emerald accent strokes.' },
  { id: 'daisy-days', name: 'Daisy Days', source: 'hyperframes-frame-preset', swatches: ['#F5F0E6', '#7ECDC0', '#F7C8D4', '#FDE68A'], fonts: ['Nunito', 'Inter'], summary: 'Soft cream base layered with playful turquoise, pink, butter, mint, and lavender.' },
  { id: 'editorial-forest', name: 'Editorial Forest', source: 'hyperframes-frame-preset', swatches: ['#2e4a2a', '#243a21', '#e89cb1', '#efe7d4'], fonts: ['Playfair Display', 'Inter'], summary: 'Deep botanical forest green ground balanced with rose pink and warm cream ink.' },
]);

export const MEDIUMS = Object.freeze([
  {
    id: 'anime-svg-blueprint', name: 'Anime.js SVG Blueprint', sourceFamily: 'vct-craft',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'anime-svg',
    runtimeRequirements: ['svg-dom'], fallbackMediumId: null,
    description: 'Precision schematic line draw-ons, callout drafting, and deterministic procedural stagger via window.__hfAnime and anime.createSeededRandom.',
    aestheticTags: ['anime', 'svg', 'blueprint', 'schematic', 'technical', 'explainer', 'diagram'],
    compatibleShots: ['hand-drawn-diagram', 'kinetic-chart', 'exploded-callout', 'annotated-terminal', 'split-versus'],
  },
  {
    id: 'blender-exploded-hardware', name: 'Blender Studio Exploded CGI', sourceFamily: 'blender',
    engine: 'blender', compatibleEngines: ['blender', 'hyperframes'], runtime: 'blender-cycles',
    runtimeRequirements: ['blender-cli'], fallbackMediumId: null,
    description: 'Photoreal studio cyclorama lighting with anodized metal and glass PBR shaders, exploded assemblies, and macro fly-throughs.',
    aestheticTags: ['blender', 'cgi', '3d', 'hardware', 'exploded', 'cycles'],
    compatibleShots: ['exploded-callout', 'word-screen', 'lower-third', 'split-versus'],
  },
  {
    id: 'blender-turntable-studio', name: 'Blender Turntable Studio', sourceFamily: 'blender',
    engine: 'blender', compatibleEngines: ['blender', 'hyperframes'], runtime: 'blender-cycles',
    runtimeRequirements: ['blender-cli'], fallbackMediumId: null,
    description: 'Lightweight PBR product turntable with softbox and rim lighting cyclorama and smooth orbital camera sweeps.',
    aestheticTags: ['blender', '3d', 'turntable', 'product', 'studio', 'cgi', 'cycles'],
    compatibleShots: ['lower-third', 'word-screen', 'split-versus', 'exploded-callout'],
  },
  {
    id: 'code-morph-cinema', name: 'Code Morph Cinema', sourceFamily: 'vct-craft',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'shiki',
    runtimeRequirements: ['canvas-2d'], fallbackMediumId: null,
    description: 'Live syntax-highlighted token typing, colored diffs, Magic Move morphing, and 3D particle code reveals via Shiki and WebGL.',
    aestheticTags: ['code', 'shiki', 'diff', 'developer', 'tutorial', 'changelog', 'webgl'],
    compatibleShots: ['annotated-terminal', 'changelog-diff', 'browser-tour', 'particle-reveal', 'split-versus'],
  },
  {
    id: 'd3-data-atlas', name: 'D3 Data Atlas & Cartography', sourceFamily: 'vct-craft',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'd3',
    runtimeRequirements: ['svg-dom'], fallbackMediumId: null,
    description: 'Choropleth, hex, bubble, and flow-arc maps paired with animated editorial charts driven deterministically by GSAP onUpdate.',
    aestheticTags: ['d3', 'maps', 'data', 'charts', 'journalism', 'explainer', 'documentary'],
    compatibleShots: ['kinetic-chart', 'split-versus', 'score-verdict-dial', 'lower-third', 'word-screen'],
  },
  {
    id: 'dev-editorial-telemetry', name: 'Developer Editorial & Telemetry', sourceFamily: 'vct-craft',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'gsap-dom',
    runtimeRequirements: [], fallbackMediumId: null,
    description: 'Sharp matte developer-tool aesthetic pairing geometric display hierarchy, tabular monospace metrics, and disciplined per-beat semantic accents.',
    aestheticTags: ['dev', 'developer', 'plugin', 'changelog', 'technical', 'shorts', 'data-driven', 'hyperframes'],
    compatibleShots: ['annotated-terminal', 'changelog-diff', 'kinetic-chart', 'score-verdict-dial', 'split-versus', 'word-screen'],
  },
  {
    id: 'editorial-dark-ui', name: 'Editorial Product UI', sourceFamily: 'vct-craft',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'gsap-dom',
    runtimeRequirements: [], fallbackMediumId: null,
    description: 'Disciplined product showcase built on crisp hairline surface elevation, zoomed real UI captures, and single-accent framing.',
    aestheticTags: ['saas', 'product-launch', 'promo', 'ui', 'clean', 'editorial'],
    compatibleShots: ['browser-tour', 'split-versus', 'kinetic-chart', 'word-screen', 'lower-third'],
  },
  {
    id: 'kinetic-beat-montage', name: 'Kinetic Beat Montage', sourceFamily: 'hyperframes-motion',
    engine: 'ffmpeg', compatibleEngines: ['ffmpeg', 'hyperframes'], runtime: 'ffmpeg-filter',
    runtimeRequirements: ['ffmpeg'], fallbackMediumId: null,
    description: 'Audio-first pacing medium driving frame-accurate cuts, speed ramps, and micro-zooms locked to vct_beat_sync markers.',
    aestheticTags: ['beat-sync', 'montage', 'music', 'fast', 'shorts', 'reels', 'ffmpeg', 'audio-first'],
    compatibleShots: ['beat-montage', 'word-screen', 'score-verdict-dial', 'split-versus'],
  },
  {
    id: 'lemo-cyber-telemetry', name: 'Lemo Cyber Telemetry HUD', sourceFamily: 'lemo-opuscar',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'gsap-dom',
    runtimeRequirements: [], fallbackMediumId: null,
    description: 'Precision monospace instrumentation with hairline data grids, tabular numerals, and disciplined semantic status accents.',
    aestheticTags: ['hud', 'telemetry', 'sci-fi', 'terminal', 'technical'],
    compatibleShots: ['annotated-terminal', 'score-verdict-dial', 'kinetic-chart', 'changelog-diff', 'word-screen'],
  },
  {
    id: 'lemo-golden-editorial', name: 'Lemo Golden 35mm Editorial', sourceFamily: 'lemo-opuscar',
    engine: 'hyperframes', compatibleEngines: ['hyperframes', 'ffmpeg'], runtime: 'gsap-dom',
    runtimeRequirements: [], fallbackMediumId: null,
    description: 'Warm 35mm editorial grain, generous pull-quote framing, and unhurried documentary camera drift.',
    aestheticTags: ['film', 'editorial', 'documentary', 'warm', 'essay'],
    compatibleShots: ['quote-card', 'lower-third', 'word-screen', 'kinetic-chart', 'talking-head-callout'],
  },
  {
    id: 'lemo-neo-noir', name: 'Lemo Neo-Noir Anamorphic', sourceFamily: 'lemo-opuscar',
    engine: 'hyperframes', compatibleEngines: ['hyperframes', 'ffmpeg'], runtime: 'gsap-dom',
    runtimeRequirements: [], fallbackMediumId: null,
    description: 'High-contrast chiaroscuro staging with fine film halation, shallow depth of field, and deliberate dolly push-ins.',
    aestheticTags: ['film', 'noir', 'cinematic', 'narrative', 'anamorphic'],
    compatibleShots: ['quote-card', 'word-screen', 'lower-third', 'beat-montage'],
  },
  {
    id: 'liquid-glass-ui', name: 'Liquid Glass UI (WebGPU)', sourceFamily: 'vct-craft',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'webgpu',
    runtimeRequirements: ['webgpu-browser'], fallbackMediumId: 'editorial-dark-ui',
    description: 'Frosted translucent glass cards, refracted iconography, and aurora shader backdrops powered by WebGPU.',
    aestheticTags: ['webgpu', 'glass', 'liquid-glass', 'ui', 'shader', 'modern', 'promo'],
    compatibleShots: ['browser-tour', 'word-screen', 'split-versus', 'kinetic-chart', 'lower-third'],
  },
  {
    id: 'lottie-vector-character', name: 'Lottie Vector Character', sourceFamily: 'vct-craft',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'lottie',
    runtimeRequirements: ['lottie-web'], fallbackMediumId: null,
    description: 'Crisp flat vector animation, expressive character gestures, and After Effects Lottie exports driven deterministically via window.__hfLottie.',
    aestheticTags: ['lottie', 'vector', 'character', '2d', 'explainer', 'after-effects'],
    compatibleShots: ['word-screen', 'lower-third', 'quote-card', 'split-versus', 'talking-head-callout'],
  },
  {
    id: 'opus-kinetic-editorial', name: 'Opus Kinetic Editorial Motion', sourceFamily: 'opus-video-prompts',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'gsap-dom',
    runtimeRequirements: [], fallbackMediumId: null,
    description: 'High-contrast Swiss typographic grid with spring-eased word reveals and restrained micro-parallax cards.',
    aestheticTags: ['editorial', 'typography', 'kinetic', 'motion', 'clean'],
    compatibleShots: ['word-screen', 'quote-card', 'split-versus', 'lower-third', 'kinetic-chart'],
  },
  {
    id: 'p5-brush-watercolor', name: 'p5.brush Watercolor', sourceFamily: 'ClaudeAnimationBase',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'p5',
    runtimeRequirements: ['canvas-2d'], fallbackMediumId: null,
    description: 'Organic hand-painted ink outlines and watercolor washes over textured paper stock via deterministic p5.brush strokes.',
    aestheticTags: ['p5', 'hand-painted', '2d', 'watercolor', 'character', 'explainer'],
    compatibleShots: ['hand-drawn-diagram', 'quote-card', 'word-screen', 'lower-third'],
  },
  {
    id: 'p5-chalk-diagram', name: 'Chalkboard Diagram', sourceFamily: 'ClaudeAnimationBase',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'p5',
    runtimeRequirements: ['canvas-2d'], fallbackMediumId: null,
    description: 'Expressive chalk and pastel diagrams drawn stroke-by-stroke on a matte board texture via p5.',
    aestheticTags: ['p5', 'chalk', 'sketch', 'diagram', 'explainer', 'hand-painted'],
    compatibleShots: ['hand-drawn-diagram', 'split-versus', 'kinetic-chart', 'word-screen'],
  },
  {
    id: 'paper-collage-cutout', name: 'Paper Collage Cutout', sourceFamily: 'vct-craft',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'gsap-dom',
    runtimeRequirements: ['svg-dom'], fallbackMediumId: null,
    description: 'Layered photo and paper cutouts with torn edges, tactile drop shadows, and subtle stop-motion jitter.',
    aestheticTags: ['collage', 'paper', 'cutout', 'editorial', 'tactile', 'explainer', 'zine'],
    compatibleShots: ['quote-card', 'split-versus', 'word-screen', 'lower-third', 'beat-montage'],
  },
  {
    id: 'pixelfx-arcade-crt', name: 'PixelFX Arcade CRT', sourceFamily: 'pixelfx',
    engine: 'hyperframes', compatibleEngines: ['hyperframes', 'ffmpeg'], runtime: 'pixelfx',
    runtimeRequirements: ['canvas-2d'], fallbackMediumId: null,
    description: 'Crisp nearest-neighbor 16-bit pixel sprites, ordered dithering, and phosphor CRT scanline treatment.',
    aestheticTags: ['pixel', 'pixelfx', 'retro', 'arcade', 'crt', '8-bit', 'vfx'],
    compatibleShots: ['beat-montage', 'score-verdict-dial', 'word-screen', 'particle-reveal'],
  },
  {
    id: 'pixelfx-glitch-hud', name: 'PixelFX Glitch & RGB Split', sourceFamily: 'pixelfx',
    engine: 'hyperframes', compatibleEngines: ['hyperframes', 'ffmpeg'], runtime: 'pixelfx',
    runtimeRequirements: ['canvas-2d'], fallbackMediumId: null,
    description: 'Procedural RGB channel separation, block-slice tears, and pixel-dissolve transition bursts.',
    aestheticTags: ['pixel', 'pixelfx', 'glitch', 'cyber', 'vfx', 'transition'],
    compatibleShots: ['beat-montage', 'annotated-terminal', 'word-screen', 'particle-reveal'],
  },
  {
    id: 'print-paper-essay', name: 'Print Paper Editorial Essay', sourceFamily: 'vct-craft',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'gsap-dom',
    runtimeRequirements: [], fallbackMediumId: null,
    description: 'Archival print-stock layout grammar with crisp hairline rules, generous open margins, and restrained editorial underline accents.',
    aestheticTags: ['print', 'paper', 'editorial', 'essay', 'explainer', 'documentary', 'clean'],
    compatibleShots: ['quote-card', 'word-screen', 'kinetic-chart', 'lower-third', 'split-versus'],
  },
  {
    id: 'shader-atmosphere-vfx', name: 'Shader Atmosphere VFX', sourceFamily: 'vct-craft',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'webgl',
    runtimeRequirements: ['webgl'], fallbackMediumId: null,
    description: 'Domain-warp dissolves, soft light leaks, ripple/vortex accents, and subtle chromatic transitions rendered with WebGL fragment shaders.',
    aestheticTags: ['webgl', 'shader', 'vfx', 'atmosphere', 'cinematic', 'transitions'],
    compatibleShots: ['particle-reveal', 'quote-card', 'word-screen', 'beat-montage'],
  },
  {
    id: 'stop-motion-tactile', name: 'Stop-Motion Tactile', sourceFamily: 'vct-craft',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'gsap-dom',
    runtimeRequirements: [], fallbackMediumId: null,
    description: 'Posterized 12-15 fps stepped motion with seeded organic wobble, film grain, and handcrafted analog charm for any theme.',
    aestheticTags: ['stop-motion', 'tactile', 'handcrafted', 'retro', 'analog', 'explainer'],
    compatibleShots: ['word-screen', 'quote-card', 'beat-montage', 'hand-drawn-diagram', 'lower-third'],
  },
  {
    id: 'talking-head-clean', name: 'Talking-Head Clean Editorial', sourceFamily: 'ytb-edit-kit',
    engine: 'ffmpeg', compatibleEngines: ['ffmpeg', 'hyperframes'], runtime: 'ffmpeg-filter',
    runtimeRequirements: ['ffmpeg'], fallbackMediumId: null,
    description: 'Presenter-first framing with punch-in emphasis cuts, clean lower thirds, and optional subject cutout overlays.',
    aestheticTags: ['talking-head', 'presenter', 'youtube', 'podcast', 'tutorial', 'creator', 'ffmpeg'],
    compatibleShots: ['talking-head-callout', 'lower-third', 'quote-card', 'word-screen', 'split-versus'],
  },
  {
    id: 'threejs-hologram-stage', name: 'Three.js Volumetric Hologram Stage', sourceFamily: 'threejs-postprocessing',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'threejs',
    runtimeRequirements: ['webgl'], fallbackMediumId: null,
    description: 'Architectural wireframe and precision point-cloud stage with subtle rim shading and fine film grain.',
    aestheticTags: ['3d', 'threejs', 'hologram', 'particles', 'postprocessing', 'spatial'],
    compatibleShots: ['particle-reveal', 'exploded-callout', 'kinetic-chart', 'word-screen'],
  },
  {
    id: 'threejs-rapier-physics', name: 'Three.js + Rapier Tactile Physics', sourceFamily: 'threejs-rapier',
    engine: 'hyperframes', compatibleEngines: ['hyperframes'], runtime: 'threejs',
    runtimeRequirements: ['webgl', 'wasm'], fallbackMediumId: null,
    description: 'Tactile matte-material 3D rigid-body simulations with crisp contact shadows and studio softbox lighting.',
    aestheticTags: ['3d', 'threejs', 'physics', 'rapier', 'postprocessing', 'data'],
    compatibleShots: ['physics-drop', 'kinetic-chart', 'split-versus', 'score-verdict-dial'],
  },
]);

export const EDITORIALS = Object.freeze([
  {
    id: 'creator-casual', name: 'Creator Casual Storytelling',
    description: 'Conversational YouTube creator voice with warm pacing, natural contractions, and concrete examples.',
    targetAudience: 'end-users', tone: 'conversational', style: 'storytelling', detailLevel: 'balanced',
    targetWpm: 150, hookStyle: 'contrarian-claim', forbiddenCount: 8,
  },
  {
    id: 'dev-changelog', name: 'Developer Review & Changelog',
    description: 'Candid senior-engineer voice built for release deltas, code reviews, and technical tool breakdowns.',
    targetAudience: 'technical', tone: 'candid-engineer', style: 'evidence-first-review', detailLevel: 'concise',
    targetWpm: 165, hookStyle: 'concrete-problem', forbiddenCount: 12,
  },
  {
    id: 'doc-narrator', name: 'Documentary Narrator',
    description: 'Measured, authoritative essay narration with deliberate pauses and subtle atmospheric bed mixing.',
    targetAudience: 'general-public', tone: 'authoritative', style: 'narrative-essay', detailLevel: 'deep-dive',
    targetWpm: 135, hookStyle: 'visual-question', forbiddenCount: 7,
  },
  {
    id: 'educator-clear', name: 'Clear Educator & Tutorial',
    description: 'Balanced broadcast-neutral walkthrough pacing ideal for documentation, onboarding, and step-by-step explainers.',
    targetAudience: 'end-users', tone: 'clear', style: 'direct-tutorial', detailLevel: 'balanced',
    targetWpm: 150, hookStyle: 'direct-promise', forbiddenCount: 7,
  },
  {
    id: 'news-brief', name: 'Fast News Brief & Hook',
    description: 'Tight, energetic short-form reporting cadence opening on frame 1 with a concrete fact or shift.',
    targetAudience: 'general-public', tone: 'energetic', style: 'rapid-hook', detailLevel: 'concise',
    targetWpm: 170, hookStyle: 'concrete-problem', forbiddenCount: 10,
  },
  {
    id: 'product-pitch', name: 'Product Launch & Pitch',
    description: 'Tight problem-agitate-solve product narrative with crisp beat-synced cadence and zero buzzwords.',
    targetAudience: 'technical', tone: 'confident', style: 'problem-agitate-solve', detailLevel: 'concise',
    targetWpm: 160, hookStyle: 'pain-point-contrast', forbiddenCount: 9,
  },
]);

export const STARTER_BUNDLES = Object.freeze([
  {
    id: 'creator', name: 'Creator Talking-Head',
    description: 'Warm 16:9 storytelling combo pairing kinetic editorial motion with conversational creator pacing.',
    format: 'youtube-16x9', theme: 'neutral-dark', medium: 'opus-kinetic-editorial', editorial: 'creator-casual',
  },
  {
    id: 'dev-technical', name: 'Developer Review & Technical Changelog',
    description: '9:16 developer showcase pairing telemetry editorial graphics with candid engineer narration.',
    format: 'shorts-9x16', theme: 'neutral-dark', medium: 'dev-editorial-telemetry', editorial: 'dev-changelog',
  },
  {
    id: 'documentary', name: 'Editorial & Documentary',
    description: 'Anamorphic 24fps cinema format with 35mm golden editorial medium and measured essay narration.',
    format: 'cinema-24', theme: 'neutral-dark', medium: 'lemo-golden-editorial', editorial: 'doc-narrator',
  },
  {
    id: 'neutral', name: 'Neutral Studio Baseline',
    description: 'Balanced 16:9 baseline with neutral dark theme, crisp product UI medium, and clear tutorial narration.',
    format: 'youtube-16x9', theme: 'neutral-dark', medium: 'editorial-dark-ui', editorial: 'educator-clear',
  },
  {
    id: 'shorts-vertical', name: 'Vertical Shorts & Reels',
    description: '9:16 portrait short-form combo pairing beat-locked montage pacing with rapid news-brief hooks.',
    format: 'shorts-9x16', theme: 'neutral-dark', medium: 'kinetic-beat-montage', editorial: 'news-brief',
  },
  {
    id: 'tech-promo', name: 'SaaS & Product Launch Promo',
    description: 'Crisp 16:9 product showcase pairing editorial UI staging with punchy launch narrative.',
    format: 'youtube-16x9', theme: 'neutral-dark', medium: 'editorial-dark-ui', editorial: 'product-pitch',
  },
]);

export const SHOT_RECIPES = Object.freeze([
  { id: 'annotated-terminal', name: 'Annotated Terminal & Code Diff', sourceFamily: 'vct-craft', engine: 'hyperframes', compatibleEngines: ['hyperframes'], defaultDurationSec: 4.5, aspectRatios: ['16:9', '9:16', '1:1'], tags: ['terminal', 'cli', 'code', 'dev', 'diff', 'technical'], summary: 'Crisp monospace command or config snippet with deterministic typing caret and single-line spotlight callout.' },
  { id: 'beat-montage', name: 'Beat-Synced Rapid Montage', sourceFamily: 'hyperframes-motion', engine: 'ffmpeg', compatibleEngines: ['ffmpeg', 'hyperframes'], defaultDurationSec: 6, aspectRatios: ['16:9', '9:16', '1:1'], tags: ['montage', 'beat-sync', 'music', 'shorts', 'b-roll', 'fast'], summary: 'Frame-accurate visual cuts and micro-zooms locked directly to librosa beat and onset markers.' },
  { id: 'browser-tour', name: '2.5D Browser & UI Spotlight Tour', sourceFamily: 'hyperframes-motion', engine: 'hyperframes', compatibleEngines: ['hyperframes'], defaultDurationSec: 5.5, aspectRatios: ['16:9', '9:16'], tags: ['saas', 'screen-share', 'ui', 'product-launch', 'cursor'], summary: 'Clean UI spotlight frame with crisp cursor travel, focused control highlights, and readable zoom-ins.' },
  { id: 'changelog-diff', name: 'Structured Release Changelog Diff', sourceFamily: 'vct-craft', engine: 'hyperframes', compatibleEngines: ['hyperframes'], defaultDurationSec: 6.5, aspectRatios: ['16:9', '9:16'], tags: ['changelog', 'update', 'diff', 'release', 'dev', 'version'], summary: 'Staggered added/changed/removed release notes card highlighting concrete behavioral deltas between versions.' },
  { id: 'exploded-callout', name: 'Exploded 3D Hardware Callout', sourceFamily: 'blender', engine: 'blender', compatibleEngines: ['blender', 'hyperframes'], defaultDurationSec: 5, aspectRatios: ['16:9', '1:1'], tags: ['3d', 'blender', 'hardware', 'exploded', 'cgi', 'callout'], summary: '3D assembly separates along normal axes while crisp leader-line labels track key subcomponents.' },
  { id: 'hand-drawn-diagram', name: 'Hand-Painted Brush Diagram', sourceFamily: 'ClaudeAnimationBase', engine: 'hyperframes', compatibleEngines: ['hyperframes'], defaultDurationSec: 5, aspectRatios: ['16:9', '9:16'], tags: ['p5', 'hand-painted', 'diagram', 'sketch', 'watercolor', 'explainer'], summary: 'Progressive ink-and-watercolor flowchart and character reaction beat rendered with p5.brush.' },
  { id: 'kinetic-chart', name: 'Kinetic Data & Metric Chart', sourceFamily: 'hyperframes-motion', engine: 'hyperframes', compatibleEngines: ['hyperframes'], defaultDurationSec: 4, aspectRatios: ['16:9', '9:16'], tags: ['data', 'chart', 'metrics', 'growth', 'saas', 'explainer'], summary: 'Animated bar, line, or KPI counter chart with callout badge on the peak milestone.' },
  { id: 'lower-third', name: 'Branded Lower-Third Banner', sourceFamily: 'ytb-edit-kit', engine: 'hyperframes', compatibleEngines: ['hyperframes', 'ffmpeg'], defaultDurationSec: 3.5, aspectRatios: ['16:9', '9:16'], tags: ['lower-third', 'speaker', 'chapter', 'title', 'documentary'], summary: 'Slide-in speaker name, role, or chapter badge anchored safely above caption lanes.' },
  { id: 'particle-reveal', name: 'Procedural Particle Reveal', sourceFamily: 'pixelfx', engine: 'hyperframes', compatibleEngines: ['hyperframes'], defaultDurationSec: 3.5, aspectRatios: ['16:9', '9:16', '1:1'], tags: ['particles', 'reveal', 'logo', 'pixel', 'pixelfx', '3d'], summary: 'Swarming particles or pixel sprites coalesce into a hero mark, title, or 3D silhouette.' },
  { id: 'physics-drop', name: 'Rapier 3D Rigid-Body Drop', sourceFamily: 'threejs-rapier', engine: 'hyperframes', compatibleEngines: ['hyperframes'], defaultDurationSec: 4, aspectRatios: ['16:9', '9:16', '1:1'], tags: ['3d', 'threejs', 'physics', 'rapier', 'explainer', 'blocks'], summary: 'Tactile 3D blocks or tokens drop, collide, and settle under deterministic Rapier physics.' },
  { id: 'quote-card', name: 'Editorial Quote Card', sourceFamily: 'lemo-opuscar', engine: 'hyperframes', compatibleEngines: ['hyperframes'], defaultDurationSec: 4.5, aspectRatios: ['16:9', '9:16', '1:1'], tags: ['quote', 'editorial', 'documentary', 'typography', 'narrative'], summary: 'Typographic pull-quote with animated marker highlight sweep on a crisp matte paper or charcoal card.' },
  { id: 'score-verdict-dial', name: 'Score & Rubric Verdict Dial', sourceFamily: 'vct-craft', engine: 'hyperframes', compatibleEngines: ['hyperframes'], defaultDurationSec: 6, aspectRatios: ['16:9', '9:16', '1:1'], tags: ['score', 'review', 'verdict', 'gauge', 'metrics', 'shorts'], summary: 'Animated radial score dial with tabular numeric count-up, optional delta badge, and 2x2 sub-score breakdown.' },
  { id: 'split-versus', name: 'Split-Screen Versus Comparison', sourceFamily: 'hyperframes-motion', engine: 'hyperframes', compatibleEngines: ['hyperframes', 'ffmpeg'], defaultDurationSec: 4.5, aspectRatios: ['16:9', '9:16'], tags: ['split', 'versus', 'comparison', 'before-after'], summary: 'Animated vertical or horizontal split comparing old vs. new workflows with clear verdict badges.' },
  { id: 'talking-head-callout', name: 'Talking-Head Subject Callout', sourceFamily: 'ytb-edit-kit', engine: 'hyperframes', compatibleEngines: ['hyperframes', 'ffmpeg'], defaultDurationSec: 4, aspectRatios: ['16:9', '9:16'], tags: ['talking-head', 'presenter', 'callout', 'b-roll'], summary: 'Speaker frame with subtle push-in, floating B-roll/card overlay, and crisp pop-in annotation.' },
  { id: 'word-screen', name: 'Kinetic Word-Screen', sourceFamily: 'hyperframes-motion', engine: 'hyperframes', compatibleEngines: ['hyperframes', 'ffmpeg'], defaultDurationSec: 3, aspectRatios: ['16:9', '9:16', '1:1'], tags: ['typography', 'word-screen', 'hook', 'beat-sync'], summary: 'Full-screen high-impact word emphasis synced to vocal cadence or musical beat markers.' },
]);

export const AXIS_SUMMARY = Object.freeze({
  formats: FORMATS.length,
  builtinThemes: BUILTIN_THEMES.length,
  hyperframesFramePresets: HYPERFRAMES_FRAME_PRESETS.length,
  mediums: MEDIUMS.length,
  editorials: EDITORIALS.length,
  starterBundles: STARTER_BUNDLES.length,
  shotRecipes: SHOT_RECIPES.length,
  bundledFonts: BUNDLED_FONTS.length,
});
