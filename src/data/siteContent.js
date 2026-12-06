export const PIPELINE_STAGES = [
  {
    num: '01',
    title: 'Research & Script Intelligence',
    tool: 'vct_research',
    desc: 'Scan YouTube channels for high-performing outliers, download reference clips with contact sheets, fetch transcripts, and grade spoken hooks.',
  },
  {
    num: '02',
    title: 'Interactive Brand Design System',
    tool: 'vct_brand',
    desc: 'Run a 2-round clickable interview ("brand-griller") or clone colors, fonts, pacing, and loudness from 1–3 reference videos into .vct/BRAND.md.',
  },
  {
    num: '03',
    title: 'Talking-Head Rough Cut',
    tool: 'vct_transcribe',
    desc: 'Multilingual local Whisper transcription flags pauses and repeated-phrase retakes, generating word timestamps, SRT subtitles, and FFmpeg cut graphs.',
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
    desc: 'Extract BPM, downbeats, and frame-aligned musical onset markers with librosa so cuts, camera push-ins, and overlays hit cleanly on beat.',
  },
  {
    num: '06',
    title: 'Storyboard Gate, QA & Learning',
    tool: 'vct_storyboard / vct_qa',
    desc: 'Inspect per-shot contact sheets before rendering, audit loudness and sample frames after rendering, and persist dated revision rules via vct_learn.',
  },
];

export const SKILLS = [
  {
    id: 'video-creation-toolkit',
    title: 'Master 6-Stage Orchestrator',
    desc: 'Coordinates environment checks, research, brand setup, rough cuts, motion routing, and storyboard QA end-to-end.',
  },
  {
    id: 'yt-research',
    title: 'YouTube & Script Research',
    desc: 'Outlier multiplier discovery, Reel/TikTok clip downloads with contact sheets, hook grading, and spoken script linting.',
  },
  {
    id: 'brand-griller',
    title: 'Brand Griller & Style Cloner',
    desc: 'Choice-driven brand interview or 1–3 reference video cloning producing .vct/brand-design-system.json and BRAND.md.',
  },
  {
    id: 'talking-head-cut',
    title: 'Talking-Head Rough Cut',
    desc: 'Local multilingual Whisper transcription, silence and repeated-take removal, subtitle export, and overlay assembly.',
  },
  {
    id: 'motion-director',
    title: 'Motion & Engine Director',
    desc: 'Smart engine & 29-preset routing, librosa beat-sync alignment, and deterministic rendering across all 6 engines.',
  },
  {
    id: 'visual-qa-learner',
    title: 'Visual QA & Rule Learner',
    desc: 'Pre-render storyboard inspection, post-render loudness/frame audits, surgical shot patching, and persistent dated rules.',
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
    a: 'No. Everything runs locally on your machine using Node.js, FFmpeg/ffprobe, Python (faster-whisper, librosa, yt-dlp), Chromium/Edge, and optional Blender or npm renderers (HyperFrames, Remotion). Zero cloud video subscriptions or telemetry.',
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

export const BUNDLED_CHANGELOG = [
  {
    version: '0.1.0',
    date: '2026-12-05',
    isLatest: true,
    added: [
      {
        title: 'Command-Line Installer & Uninstaller',
        desc: 'Global and per-workspace plugin installation and removal commands with safe link handling and package isolation.',
      },
      {
        title: 'Environment Doctor & Workspace Persistence',
        desc: 'Cross-platform local runtime detection for media, Python, browser, and 3D tools with tailored setup hints, layered workspace and user settings, and local project history.',
      },
      {
        title: 'Interactive Brand Design System & Style Cloning',
        desc: 'Guided brand interviews that build workspace design tokens, palette swatches, font and caption rules, plus visual style cloning from 1–3 reference videos.',
      },
      {
        title: 'YouTube Research & Script Linter',
        desc: 'Channel outlier scanning with full pagination, reference video downloads with contact sheets, transcript extraction, and script pacing, hook, and readability checks.',
      },
      {
        title: 'Multilingual Whisper Rough Cuts',
        desc: 'Local speech transcription across multiple languages with automated silence and repeated-take detection, subtitle export, and rough-cut timelines.',
      },
      {
        title: 'Audio Beat & Tempo Sync',
        desc: 'Local music analysis extracting tempo, downbeats, and frame-aligned onset markers for beat-locked editing.',
      },
      {
        title: 'Style & Engine Router with 29 Curated Presets',
        desc: 'Starter brand templates (5), film and motion style cards (12), and shot recipes (12) paired with automatic engine recommendations and runtime fallback guidance.',
      },
      {
        title: 'Multi-Engine Local Renderer & JianYing Export',
        desc: 'Local rendering across FFmpeg, HyperFrames, Remotion, p5, Three.js, and Blender with short preview smoke tests, headless canvas frame capture, and optional JianYing project draft export.',
      },
      {
        title: 'Storyboard Verification, Visual QA & Learned Rules',
        desc: 'Per-shot stills, labeled contact sheets, post-render frame strips and audio loudness audits, plus persistent dated editing rules.',
      },
      {
        title: 'Always-On Production Rules, Guided Workflows & Lifecycle Hooks',
        desc: 'Six progressive production workflows, always-on quality standards, startup diagnostics, session update notices, and safety guards against overwriting media or skipping storyboards.',
      },
      {
        title: 'Sidecar Studio Preview Pane',
        desc: 'Live auxiliary studio view displaying local runtime health, active brand palettes and learned rules, storyboard stills and contact sheets, beat-sync summaries, QA frame strips, and recent render history.',
      },
    ],
    fixed: [],
  },
];
