import liveFallback from './liveFallback.json';

export const PIPELINE_STAGES = [
  {
    num: '01',
    title: 'Research & Brand-Aware Script',
    tool: 'vct_research / vct_script',
    desc: 'Scan YouTube outliers, grade spoken hooks, and author timed script segments with WPM pacing, pauseAfterMs parity, visual cues, and custom forbidden-phrase checks.',
  },
  {
    num: '02',
    title: 'Interactive Brand Design System',
    tool: 'vct_brand',
    desc: 'Run a visual-first 2-round interview ("brand-griller") or clone colors, fonts, pacing, script tone, and voice-cloning profiles into .vct/BRAND.md.',
  },
  {
    num: '03',
    title: 'Higgs Audio v3 & Rough Cut',
    tool: 'vct_voiceover / vct_transcribe',
    desc: 'Synthesize local Higgs Audio v3 narration (audio.cpp v0.9.7, auto Q8_0/BF16, Vulkan/Metal/CPU) with paired zero-shot cloning, LUFS normalization, and Whisper cuts.',
  },
  {
    num: '04',
    title: 'Multi-Engine Motion Router',
    tool: 'vct_route',
    desc: 'Automatically pick HyperFrames, Remotion ShotCraft, p5.brush/PixelFX, Three.js/Rapier, Blender, or FFmpeg alongside 29 curated style and shot presets.',
  },
  {
    num: '05',
    title: 'Audio Beat Sync & Async Jobs',
    tool: 'vct_beat_sync / vct_status',
    desc: 'Extract librosa BPM and onset markers, run 7 long-running tools in detached async: true workers, and inspect, tail logs, or cancel jobs with live PID checks.',
  },
  {
    num: '06',
    title: 'Asset Approval, Storyboard & QA',
    tool: 'vct_storyboard / vct_qa',
    desc: 'Preview candidate assets in Studio Media & Asset Approval, verify aspect-aware contact sheets, audit loudness/frames, and save dated rules via vct_learn.',
  },
];

export const SKILLS = [
  {
    id: 'video-creation-toolkit',
    title: 'Master 6-Stage Orchestrator',
    desc: 'Coordinates diagnostics, research, brand setup, script authoring, Higgs Audio v3 voiceovers, rough cuts, async jobs, asset consent, and storyboard QA.',
  },
  {
    id: 'yt-research',
    title: 'YouTube & Script Research',
    desc: 'Outlier multiplier discovery, async Reel/TikTok clip downloads with contact sheets, hook grading, and spoken script linting.',
  },
  {
    id: 'brand-griller',
    title: 'Brand Griller & Style Cloner',
    desc: 'Visual/audio-first brand interview or 1–3 reference video cloning producing visual tokens, script rules, and voiceover cloning profiles.',
  },
  {
    id: 'talking-head-cut',
    title: 'Talking-Head Rough Cut',
    desc: 'Local multilingual Whisper transcription (supports async: true), silence and repeated-take removal, subtitle export, and overlay assembly.',
  },
  {
    id: 'motion-director',
    title: 'Motion & Engine Director',
    desc: 'Script-to-voiceover duration sync with pauseAfterMs parity, 29-preset routing, librosa beat-sync, ephemeral 127.0.0.1 capture, and embedded-media guards.',
  },
  {
    id: 'visual-qa-learner',
    title: 'Visual QA & Rule Learner',
    desc: 'Pre-render aspect-aware storyboard inspection, post-render loudness/frame audits, surgical segment/shot patching, and persistent dated rules.',
  },
];

export const LIFECYCLE_HOOKS = [
  {
    hook: 'SessionStart',
    file: 'hooks/session-start.js',
    desc: 'Records the session-scoped active workspace, caches vct_doctor runtimes (FFmpeg capabilities & Vulkan/Higgs Audio v3), and reports brand, storyboard, and rule counts.',
  },
  {
    hook: 'PreInvocation',
    file: 'hooks/pre-invocation.js',
    desc: 'Tracks active workspace changes per session and emits concise delta notices when brand config, learned rules, or runtime availability changes.',
  },
  {
    hook: 'PreToolUse',
    file: 'hooks/pre-tool-use.js',
    desc: 'Guards against unapproved media overwrites and enforces Brand-First and Storyboard-Before-Render gates across shell commands, file writes, and vct_render.',
  },
];

export const PRODUCTION_GATES = [
  {
    title: '1. Brand-First Gate',
    desc: 'Never guess colors, fonts, caption placement, script WPM, or SFX levels — requires .vct/brand-design-system.json via vct_brand before styling or rendering.',
  },
  {
    title: '2. Script & Voiceover Gate',
    desc: 'Author segments via vct_script before synthesizing Higgs Audio v3 narration (paired referenceAudio + referenceText for cloning) so captions and storyboard timings sync.',
  },
  {
    title: '3. Storyboard-Before-Render Gate',
    desc: 'Save structured shot plans via vct_storyboard (or vct_script to_storyboard), generate labeled stills or contact sheets, and inspect PNGs before full MP4 renders.',
  },
  {
    title: '4. Smoke-Test First',
    desc: 'Validate new motion templates, shaders, or heavy compositions with a short previewSeconds (7–10s) slice before launching full-duration encodes.',
  },
  {
    title: '5. Timestamped Feedback & Rule Persistence',
    desc: 'Patch only affected shots or script segments (patch_segment + synthesize_segment) and save a dated rule via vct_learn without regenerating untouched scenes.',
  },
  {
    title: '6. No Raw Binary Dumps',
    desc: 'Never flood chat with FFmpeg stderr logs or word-level JSON payloads — surface compact tool summaries and inspect contact_sheet / qa_frames PNGs directly.',
  },
  {
    title: '7. Async Background Jobs & vct_status Polling',
    desc: 'Run long tools with async: true to receive a jobId immediately, then poll via vct_status (get, list, logs, cancel) paired with sleep/wake scheduling.',
  },
  {
    title: '8. Media & Asset Consent Gate',
    desc: 'Never silently pick or embed workspace clips, images, logos, music, or voice WAVs — surface candidates in Studio Media & Asset Approval or contact sheets first.',
  },
  {
    title: '9. Visual/Audio-First Interactive Selection Gate',
    desc: 'Pair creative style, palette, voice, music, and shot choices with concrete visual or audio previews (.vct/media-review.json, .vct/previews/*.html) before asking.',
  },
];

export const FAQ_ITEMS = [
  {
    q: 'Does Video Creation Toolkit require cloud APIs or paid video subscriptions?',
    a: 'No. Everything runs locally on your machine using Node.js 22+, capability-probed FFmpeg/ffprobe, Python (faster-whisper, librosa, yt-dlp, opencv-python-headless, pillow, numpy), Higgs Audio v3 (audio.cpp v0.9.7), Chromium/Edge, and optional Blender or npm renderers (HyperFrames, Remotion). Zero cloud video subscriptions or telemetry.',
  },
  {
    q: 'How do Higgs Audio v3 local voiceovers and zero-shot cloning work?',
    a: 'vct_voiceover runs Higgs Audio v3 via audio.cpp v0.9.7 with automatic OS/arch binary & GGUF model downloads, HTTP Range (.part) resume, Vulkan/Metal GPU acceleration with automatic CPU fallback, and VRAM/RAM-aware Q8_0 (~5.1 GB) or BF16 (~8.5 GB) quantization. Supply a workspace .wav clip with its verbatim referenceText for zero-shot cloning, plus SHA-256 segment caching, LUFS normalization, Whisper captions, and pauseAfterMs storyboard sync.',
  },
  {
    q: 'How do detached async jobs and project-local .vct/ isolation work?',
    a: 'Seven long-running tools (vct_render, vct_voiceover, vct_storyboard, vct_transcribe, vct_beat_sync, vct_research, vct_brand) accept async: true to spawn a detached background worker and return a jobId immediately. Poll progress, tail .vct/logs/ lines, or cancel with live PID reconciliation via vct_status. Every tool also accepts projectDir so state, renders, and logs stay strictly isolated inside each project’s .vct/ folder.',
  },
  {
    q: 'What happens if Remotion, HyperFrames, or Blender is not installed yet?',
    a: 'vct_doctor probes FFmpeg (libx264, aac, subtitles), Vulkan/Metal GPUs, Python modules, browsers, and npm/3D runtimes, returning OS-specific install commands. Meanwhile, vct_route computes a deterministic fallback chain (for example Blender -> Three.js -> HyperFrames -> FFmpeg) so your workflow keeps moving.',
  },
  {
    q: 'How do Media & Asset Approval and Storyboard gates protect renders?',
    a: 'Candidate images, videos, audio clips, and HTML comparison sheets in .vct/media-review.json or .vct/previews/*.html appear in the Studio Media & Asset Approval panel for explicit user approval before use. Then vct_storyboard renders aspect-aware stills/contact sheets and vct_render validates a 7–10s previewSeconds smoke test before full encoding.',
  },
  {
    q: 'Can I still finish my edit in CapCut or JianYing?',
    a: 'Yes. Pass exportJianying: true to vct_render to generate a structured JianYing/CapCut draft folder alongside your rendered MP4, complete with linked media and subtitle tracks.',
  },
];

export const BUNDLED_VERSION = liveFallback.version;
export const BUNDLED_CHANGELOG = liveFallback.changelog;
