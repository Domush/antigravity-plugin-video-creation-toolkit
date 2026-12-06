import liveFallback from './liveFallback.json';

export const PIPELINE_STAGES = [
  {
    num: '01',
    title: 'Research & Brand-Aware Script',
    tool: 'vct_research / vct_script',
    desc: 'Scan YouTube outliers, grade spoken hooks, and author timed script segments with WPM pacing, visual cues, and custom forbidden-phrase checks.',
  },
  {
    num: '02',
    title: 'Interactive Brand Design System',
    tool: 'vct_brand',
    desc: 'Run a 2-round clickable interview ("brand-griller") or clone colors, fonts, pacing, script tone, and voice-cloning profiles into .vct/BRAND.md.',
  },
  {
    num: '03',
    title: 'Local Neural Voiceover & Rough Cut',
    tool: 'vct_voiceover / vct_transcribe',
    desc: 'Synthesize Audio8_TTS narration (0.6b studio or 0.1b fast) with zero-shot cloning, LUFS normalization, Whisper caption alignment, and retake trimming.',
  },
  {
    num: '04',
    title: 'Multi-Engine Motion Router',
    tool: 'vct_route',
    desc: 'Automatically pick HyperFrames, Remotion ShotCraft, p5.brush/PixelFX, Three.js/Rapier, Blender, or FFmpeg alongside 29 curated style and shot presets.',
  },
  {
    num: '05',
    title: 'Audio Beat Sync & Tempo Lock',
    tool: 'vct_beat_sync',
    desc: 'Extract BPM, downbeats, and frame-aligned onset markers with librosa so cuts, camera push-ins, and overlays hit cleanly on beat.',
  },
  {
    num: '06',
    title: 'Storyboard Sync, QA & Learning',
    tool: 'vct_storyboard / vct_qa',
    desc: 'Sync shot durations to voiceover timings, inspect contact sheets before auto-muxed renders, audit loudness, and save dated rules via vct_learn.',
  },
];

export const SKILLS = [
  {
    id: 'video-creation-toolkit',
    title: 'Master 6-Stage Orchestrator',
    desc: 'Coordinates diagnostics, research, brand setup, script authoring, local neural voiceovers, rough cuts, motion routing, and storyboard QA end-to-end.',
  },
  {
    id: 'yt-research',
    title: 'YouTube & Script Research',
    desc: 'Outlier multiplier discovery, Reel/TikTok clip downloads with contact sheets, hook grading, and spoken script linting.',
  },
  {
    id: 'brand-griller',
    title: 'Brand Griller & Style Cloner',
    desc: 'Choice-driven brand interview or 1–3 reference video cloning producing visual tokens, script rules, and voiceover cloning profiles.',
  },
  {
    id: 'talking-head-cut',
    title: 'Talking-Head Rough Cut',
    desc: 'Local multilingual Whisper transcription, silence and repeated-take removal, subtitle export, and overlay assembly.',
  },
  {
    id: 'motion-director',
    title: 'Motion & Engine Director',
    desc: 'Script-to-voiceover storyboard duration sync, smart engine & 29-preset routing, librosa beat-sync, and deterministic rendering with auto-attached audio.',
  },
  {
    id: 'visual-qa-learner',
    title: 'Visual QA & Rule Learner',
    desc: 'Pre-render storyboard inspection, post-render loudness/frame audits, surgical segment/shot patching, and persistent dated rules.',
  },
];

export const LIFECYCLE_HOOKS = [
  {
    hook: 'SessionStart',
    file: 'hooks/session-start.js',
    desc: 'Reports detected local runtimes, active brand template, storyboard readiness, and learned rule count when a session begins.',
  },
  {
    hook: 'PreInvocation',
    file: 'hooks/pre-invocation.js',
    desc: 'Keeps current brand, active engine, and production gate context synchronized cleanly across multi-turn edits.',
  },
  {
    hook: 'PreToolUse',
    file: 'hooks/pre-tool-use.js',
    desc: 'Guards against unapproved media overwrites and enforces Brand-First and Storyboard-Before-Render gates before full renders.',
  },
];

export const PRODUCTION_GATES = [
  { title: 'Brand-First Gate', desc: 'Blocks guessing colors, fonts, or FPS — requires .vct/brand-design-system.json before styling or rendering.' },
  { title: 'Storyboard-Before-Render', desc: 'Requires saved shot plans and visual contact-sheet inspection before full-length MP4 renders.' },
  { title: 'Smoke-Test First', desc: 'Validates new compositions using short previewSeconds slices (7–10s) prior to full-duration encoding.' },
  { title: 'Timestamped Learning', desc: 'Patches only the affected timestamped shot and stores dated rules via vct_learn for future projects.' },
  { title: 'Compact Telemetry', desc: 'Never floods chat with raw FFmpeg stderr or word-level JSON dumps — surfaces clean summaries and PNG frames.' },
];

export const FAQ_ITEMS = [
  {
    q: 'Does Video Creation Toolkit require cloud APIs or paid video subscriptions?',
    a: 'No. Everything runs locally on your machine using Node.js, FFmpeg/ffprobe, Python (faster-whisper, librosa, yt-dlp, Audio8_TTS ONNX/PyTorch), Chromium/Edge, and optional Blender or npm renderers (HyperFrames, Remotion). Zero cloud video subscriptions or telemetry.',
  },
  {
    q: 'How do local neural voiceovers and zero-shot voice cloning work?',
    a: 'vct_voiceover runs Edge0-AI/Audio8_TTS locally in an isolated ONNX or PyTorch runtime using a persistent warm background worker. Choose the studio-quality 0.6b model (default) or fast 0.1b model, optionally supply a short reference .wav clip and verbatim transcript for zero-shot voice cloning, and get SHA-256 segment caching, LUFS loudness normalization, automatic Whisper captions, and synced storyboard shot durations.',
  },
  {
    q: 'What happens if Remotion, HyperFrames, or Blender is not installed yet?',
    a: 'vct_doctor detects what is available and returns OS-specific install commands (winget, brew, apt, or npm). Meanwhile, vct_route automatically computes a deterministic fallback chain (for example Blender -> Three.js -> HyperFrames -> FFmpeg) so your workflow keeps moving.',
  },
  {
    q: 'How does the Storyboard-Before-Render gate save time?',
    a: 'Before spending minutes encoding a full 1080p or 4K video, vct_storyboard renders per-shot stills and a labeled contact sheet PNG. You inspect the framing, contrast, and typography first, catch layout issues early, and optionally run a 7–10 second smoke test via previewSeconds.',
  },
  {
    q: 'Can I still finish my edit in CapCut or JianYing?',
    a: 'Yes. Pass exportJianying: true to vct_render to generate a structured JianYing/CapCut draft folder alongside your rendered MP4, complete with linked media and subtitle tracks.',
  },
  {
    q: 'How does self-learning from feedback work?',
    a: 'When you give timestamped feedback like "at 0:23 center the caption", the visual-qa-learner skill patches only the affected shot and calls vct_learn to save a dated rule at either project or global scope so future renders follow it automatically.',
  },
];

export const BUNDLED_VERSION = liveFallback.version;
export const BUNDLED_CHANGELOG = liveFallback.changelog;
