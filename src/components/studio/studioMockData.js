import { BRAND_TEMPLATES } from '../../data/engines.js';

export const ACTIVE_BRAND =
  BRAND_TEMPLATES.find((t) => t.id === 'tech-promo') || BRAND_TEMPLATES[0];

export const SWATCH_ENTRIES = [
  ['Background', ACTIVE_BRAND.colors.background],
  ['Surface', ACTIVE_BRAND.colors.surface],
  ['Primary', ACTIVE_BRAND.colors.primary],
  ['Accent', ACTIVE_BRAND.colors.accent],
  ['Text', ACTIVE_BRAND.colors.text],
];

export const STUDIO_SECTIONS = [
  {
    id: 'runtime-health',
    title: 'Runtime Health',
    pills: [{ text: '6 / 7 ready', tone: 'warn' }],
  },
  {
    id: 'brand-system',
    title: 'Brand Design System',
    pills: [
      { text: 'tech-promo', tone: 'ok' },
      { text: '16:9 · 1920×1080 @ 60fps', tone: 'mono' },
    ],
  },
  {
    id: 'learned-rules',
    title: 'Learned Editing Rules',
    pills: [{ text: '2', tone: 'mono' }],
  },
  {
    id: 'script',
    title: 'Script',
    pills: [
      { text: '3 beats · 150 WPM', tone: 'mono' },
      { text: '0 stale', tone: 'ok' },
    ],
  },
  {
    id: 'voiceover',
    title: 'Voiceover',
    pills: [
      { text: '16.5s · -16 LUFS', tone: 'mono' },
      { text: 'Higgs Audio v3 · q8_0 · vulkan', tone: 'accent' },
    ],
  },
  {
    id: 'beat-sync',
    title: 'Beat Sync',
    pills: [{ text: '124.0 BPM', tone: 'mono' }],
  },
  {
    id: 'storyboard',
    title: 'Storyboard',
    pills: [{ text: '4 shots', tone: 'mono' }],
  },
  {
    id: 'qa',
    title: 'QA',
    pills: [
      { text: 'QA: PASS', tone: 'ok' },
      { text: '4 frames', tone: 'mono' },
    ],
  },
  {
    id: 'media-review',
    title: 'Media & Asset Approval',
    pills: [{ text: '2 pending · 1 approved', tone: 'warn' }],
  },
  {
    id: 'latest-video',
    title: 'Latest Rendered Video',
    pills: [
      { text: '16s final', tone: 'ok' },
      { text: '1920×1080 · 60 fps', tone: 'mono' },
      { text: 'HTTP 206', tone: 'accent' },
    ],
  },
  {
    id: 'pipeline-jobs',
    title: 'Pipeline Jobs',
    pills: [{ text: '4 jobs', tone: 'mono' }],
  },
];

export const RUNTIMES = [
  { name: 'Node 22+', ok: true, detail: 'v22.14.0' },
  { name: 'FFmpeg (libx264/aac/subtitles)', ok: true, detail: '7.1 capability-probed' },
  { name: 'Python (Whisper + librosa + cv2)', ok: true, detail: '3.12.6' },
  { name: 'Higgs Audio v3 (audio.cpp v0.9.7)', ok: true, detail: 'vulkan · q8_0' },
  { name: 'Chrome / Edge (127.0.0.1 capture)', ok: true, detail: 'Chrome 133' },
  { name: 'HyperFrames', ok: true, detail: 'installed' },
  { name: 'Remotion', ok: false, hint: 'npm i -D @remotion/cli remotion' },
];

export const LEARNED_RULES = [
  {
    date: '2026-12-07',
    ts: '0:23',
    category: 'captions',
    scope: 'project',
    rule: 'Center kinetic captions above 18px bottom safe lane.',
  },
  {
    date: '2026-12-07',
    ts: '0:04',
    category: 'pacing',
    scope: 'project',
    rule: 'Snap UI spotlight zoom-ins to nearest librosa downbeat.',
  },
];

export const SCRIPT_BEATS = [
  {
    id: 'seg_01',
    title: 'Hook: 1M Context Benchmark',
    sec: '0:00–0:04 (4.1s)',
    pauseAfterMs: 250,
    status: 'Cached SHA-256 ✓',
    text: 'One million tokens changed how teams analyze entire codebases in seconds.',
    cue: 'word-screen • obsidian kinetic headline',
  },
  {
    id: 'seg_02',
    title: '2.5D UI Spotlight Tour',
    sec: '0:04–0:11 (6.8s)',
    pauseAfterMs: 250,
    status: 'Synced ✓',
    text: 'Drop your clips and script into Antigravity, and Studio previews every beat.',
    cue: 'browser-tour • zoomed studio pane',
  },
  {
    id: 'seg_03',
    title: 'Higgs Audio v3 & Auto-Mux',
    sec: '0:11–0:17 (5.6s)',
    pauseAfterMs: 300,
    status: 'Cloned Voice ✓',
    text: 'Higgs Audio v3 renders local narration and Whisper locks every caption frame.',
    cue: 'kinetic-chart • cyan #24C1E0 highlight',
  },
];

export const SHOTS = [
  { id: 'S01', title: 'Hook: 3s Problem Frame', sec: '0:00–0:04', tag: 'word-screen' },
  { id: 'S02', title: '2.5D UI Spotlight Tour', sec: '0:04–0:11', tag: 'browser-tour' },
  { id: 'S03', title: 'Rapier Rigid-Body Drop', sec: '0:11–0:16', tag: 'physics-drop' },
  { id: 'S04', title: 'Metric Growth Callout', sec: '0:16–0:22', tag: 'kinetic-chart' },
];

export const QA_FRAMES = [
  { id: 'qa_01', ts: '0:02', note: 'Hook framing + contrast OK' },
  { id: 'qa_02', ts: '0:07', note: 'UI spotlight safe margins OK' },
  { id: 'qa_03', ts: '0:12', note: 'Caption safe-zone OK' },
  { id: 'qa_04', ts: '0:16', note: 'Outro CTA & brand accent OK' },
];

export const INITIAL_MEDIA_REVIEW = [
  {
    id: 'cand_ui_shot',
    label: 'Studio Sidebar Screenshot',
    kind: 'image',
    status: 'approved',
    relativePath: 'screenshots/studio-pane.png',
    notes: 'High-DPI capture of .vct/ studio layout for Shot S02.',
  },
  {
    id: 'cand_voice_ref',
    label: 'Founder Voice Sample (8s)',
    kind: 'audio',
    status: 'pending',
    relativePath: 'audio/founder-voice.wav',
    notes: 'Paired with verbatim referenceText for Higgs Audio v3 zero-shot cloning.',
  },
  {
    id: 'cand_palette_sheet',
    label: 'Brand Palette Comparison Sheet',
    kind: 'html',
    status: 'pending',
    relativePath: '.vct/previews/palette-compare.html',
    notes: 'Sandboxed HTML preview sheet comparing Obsidian Indigo vs Cyber Amber tokens.',
  },
];

export const PIPELINE_JOBS = [
  {
    id: 14,
    tool: 'vct_render',
    engine: 'hyperframes',
    status: 'ok',
    stage: 'complete',
    progressPct: 100,
    pid: 41820,
    duration: '14.2s',
    outputPath: '.vct/renders/launch-promo.mp4',
    logTail: '[job #14] Probed FFmpeg libx264/aac/subtitles • Attached voiceover.wav + captions.srt • Disk render verified.',
  },
  {
    id: 13,
    tool: 'vct_voiceover',
    engine: 'higgs-v3',
    status: 'ok',
    stage: 'complete',
    progressPct: 100,
    pid: 41204,
    duration: '6.8s',
    outputPath: '.vct/voiceover/voiceover.wav',
    logTail: '[job #13] audio.cpp v0.9.7 (vulkan, q8_0) • 3/3 segments normalized to -16 LUFS • Whisper captions synced.',
  },
  {
    id: 12,
    tool: 'vct_storyboard',
    engine: 'browser',
    status: 'ok',
    stage: 'complete',
    progressPct: 100,
    pid: 40910,
    duration: '3.1s',
    outputPath: '.vct/storyboard_contact_sheet.png',
    logTail: '[job #12] 127.0.0.1 ephemeral server captured 4 aspect-aware tiles (16:9).',
  },
  {
    id: 11,
    tool: 'vct_beat_sync',
    engine: 'librosa',
    status: 'ok',
    stage: 'complete',
    progressPct: 100,
    pid: 40418,
    duration: '1.9s',
    outputPath: '.vct/beat_sync/synth_beat_sync.json',
    logTail: '[job #11] Detected 124.0 BPM, 32 beat markers aligned to 60 fps.',
  },
];
