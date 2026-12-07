const ASYNC_CAPABLE_TOOLS = new Set([
  'vct_render',
  'vct_voiceover',
  'vct_storyboard',
  'vct_transcribe',
  'vct_beat_sync',
  'vct_research',
  'vct_brand',
]);

const BASE_MCP_TOOLS = [
  {
    id: 'vct_doctor',
    name: 'vct_doctor',
    category: 'Diagnostics',
    description:
      'Check local video creation runtimes (Node, capability-probed FFmpeg with libx264/aac/subtitles, ffprobe, Python, Whisper, librosa, yt-dlp, Higgs Audio v3 via audio.cpp v0.9.7, Vulkan/Metal GPU, HyperFrames, Remotion, Chrome/Edge, Blender) and workspace readiness.',
    params: [],
    example: `// Call
{}

// Response Summary
{
  "ok": true,
  "runtimes": {
    "node": "v22.14.0",
    "ffmpeg": "7.1 (libx264, aac, subtitles)",
    "python": "3.12.6 (faster_whisper, librosa, yt_dlp, cv2, PIL)",
    "tts": "Higgs Audio v3 (audio.cpp v0.9.7, vulkan, q8_0)",
    "gpu": "Vulkan GPU detected (8.0 GB VRAM)",
    "browser": "Chrome 133",
    "hyperframes": "installed",
    "remotion": "missing -> npm install --save-dev @remotion/cli remotion"
  }
}`,
  },
  {
    id: 'vct_brand',
    name: 'vct_brand',
    category: 'Brand Lock',
    description:
      'Get, initialize, update, list starter templates, or clone a style from 1–3 reference videos into .vct/brand-design-system.json and BRAND.md (supports async: true for reference cloning).',
    params: [
      { name: 'action', type: 'enum: get | init | set | template_list | clone_style', req: false },
      { name: 'templateId', type: 'enum: neutral | creator | tech-promo | documentary | shorts-vertical', req: false },
      { name: 'config', type: 'object (colors, fonts, captions, pacing, sfx, script, voiceover, resolution, fps)', req: false },
      { name: 'referenceVideos', type: 'string[] (1-3 paths or URLs for clone_style)', req: false },
      { name: 'sourceVideos', type: 'string[] (optional reference paths/URLs for init/set)', req: false },
      { name: 'activeEngine', type: 'enum: ffmpeg | hyperframes | remotion | p5 | threejs | blender', req: false },
    ],
    example: `// Call
{
  "action": "init",
  "templateId": "tech-promo",
  "activeEngine": "remotion"
}

// Output -> .vct/brand-design-system.json + .vct/BRAND.md
{
  "brandTemplate": "tech-promo",
  "resolution": "1920x1080",
  "fps": 60,
  "colors": {
    "background": "#09090B",
    "surface": "#18181B",
    "primary": "#6366F1",
    "accent": "#24C1E0",
    "text": "#FFFFFF"
  },
  "script": { "targetWpm": 160, "detailLevel": "concise" },
  "voiceover": {
    "quantization": "auto",
    "backend": "auto",
    "speed": 1.0,
    "targetLufs": -16
  }
}`,
  },
  {
    id: 'vct_learn',
    name: 'vct_learn',
    category: 'Self-Learning',
    description:
      'Persist, list, or remove dated video editing rules learned from timestamped user revision feedback.',
    params: [
      { name: 'action', type: 'enum: add | list | remove', req: false },
      { name: 'scope', type: 'enum: project | global | all', req: false },
      { name: 'category', type: 'string (captions, pacing, audio, layout, b-roll)', req: false },
      { name: 'timestamp', type: 'string (e.g. "0:23")', req: false },
      { name: 'rule', type: 'string', req: false },
      { name: 'id', type: 'integer (for remove)', req: false },
      { name: 'limit', type: 'integer (max rules for list, default: 50)', req: false },
    ],
    example: `// Call
{
  "action": "add",
  "scope": "project",
  "category": "captions",
  "timestamp": "0:23",
  "rule": "Center lower-third captions above safe zone with 18px bottom margin."
}

// Saved with ISO date into .vct/learned-rules.json`,
  },
  {
    id: 'vct_probe',
    name: 'vct_probe',
    category: 'Media Inspection',
    description:
      'Inspect a local video, audio, or image file via ffprobe and return duration, container format, resolution, fps, codecs, and audio channel details.',
    params: [{ name: 'filePath', type: 'string', req: true }],
    example: `// Call
{ "filePath": "./footage/take-01.mp4" }

// Response
{
  "durationSec": 142.4,
  "resolution": "3840x2160",
  "fps": 60,
  "videoCodec": "h264",
  "audioCodec": "aac",
  "channels": 2
}`,
  },
  {
    id: 'vct_research',
    name: 'vct_research',
    category: 'Research',
    description:
      'Scan YouTube channels for outlier videos, download video/Reel/TikTok clips with contact sheets, fetch transcripts, or analyze spoken scripts (supports async: true for downloads).',
    params: [
      { name: 'mode', type: 'enum: video | channel | transcript | script_check', req: false },
      { name: 'url', type: 'string (YouTube video/channel, Reel, or TikTok)', req: false },
      { name: 'lang', type: 'string (preferred caption language, default: en)', req: false },
      { name: 'days', type: 'integer (lookback window, default: 90)', req: false },
      { name: 'maxItems', type: 'integer (default: 20)', req: false },
      { name: 'includeContactSheet', type: 'boolean (default: false)', req: false },
      { name: 'scriptPath', type: 'string (local script path for script_check)', req: false },
      { name: 'text', type: 'string (inline script text when scriptPath omitted)', req: false },
      { name: 'save', type: 'boolean (save into .vct/research/, default: false)', req: false },
    ],
    example: `// Call
{
  "mode": "channel",
  "url": "https://www.youtube.com/@ExampleChannel",
  "days": 90,
  "maxItems": 20,
  "async": true
}

// Returns detached jobId immediately or ranked outlier scores & saved metadata`,
  },
  {
    id: 'vct_transcribe',
    name: 'vct_transcribe',
    category: 'Rough Cuts',
    description:
      'Transcribe spoken audio/video locally via Whisper, detect silences and repeated-phrase retakes, and generate .vct/transcripts artifacts (supports async: true).',
    params: [
      { name: 'inputPath', type: 'string', req: true },
      { name: 'language', type: 'string (ISO code e.g. en, hi, ur)', req: false },
      { name: 'model', type: 'enum: tiny | base | small | medium | large-v3 | turbo', req: false },
      { name: 'detectSilences', type: 'boolean (default: true)', req: false },
      { name: 'minSilenceMs', type: 'integer', req: false },
      { name: 'detectRetakes', type: 'boolean (default: true)', req: false },
    ],
    example: `// Call
{
  "inputPath": "./raw/talking-head.mp4",
  "model": "turbo",
  "detectSilences": true,
  "detectRetakes": true,
  "async": true
}

// Generates .vct/transcripts/{words.json, cuts.json, transcript.srt, filter_complex.txt}`,
  },
  {
    id: 'vct_beat_sync',
    name: 'vct_beat_sync',
    category: 'Audio Sync',
    description:
      'Extract BPM, frame-aligned beat timestamps, downbeats, and onset markers from an audio or video file using librosa (supports async: true).',
    params: [
      { name: 'audioPath', type: 'string', req: true },
      { name: 'fps', type: 'number (defaults to brand fps)', req: false },
      { name: 'sensitivity', type: 'number (0.1 to 1.0, default: 0.5)', req: false },
    ],
    example: `// Call
{ "audioPath": "./audio/synthwave-bed.wav", "fps": 60, "sensitivity": 0.6 }

// Response
{
  "bpm": 124.0,
  "beatFrames": [28, 58, 86, 116, 144],
  "downbeatsSec": [0.46, 2.40, 4.33],
  "onsetsCount": 86
}`,
  },
  {
    id: 'vct_route',
    name: 'vct_route',
    category: 'Smart Routing',
    description:
      'Recommend the optimal local video engine, runtime fallback, brand template, and curated style/shot presets, or browse the 29-preset catalog.',
    params: [
      { name: 'action', type: 'enum: recommend | list_presets | get_preset', req: false },
      { name: 'contentType', type: 'string (e.g. saas-promo, talking-head, 3d-physics)', req: false },
      { name: 'aesthetic', type: 'string (e.g. glassmorphism, neo-noir, watercolor)', req: false },
      { name: 'inputs', type: 'object | string[] (input signals or file paths)', req: false },
      { name: 'aspectRatio', type: 'enum: 16:9 | 9:16 | 1:1 | 4:5', req: false },
      { name: 'category', type: 'enum: all | brand-template | style | shot', req: false },
      { name: 'engine', type: 'enum: ffmpeg | hyperframes | remotion | p5 | threejs | blender', req: false },
      { name: 'tag', type: 'string (filter presets by tag)', req: false },
      { name: 'query', type: 'string (free-text search for list_presets)', req: false },
      { name: 'id', type: 'string (preset ID for get_preset)', req: false },
    ],
    example: `// Call
{
  "action": "recommend",
  "contentType": "saas-promo",
  "aesthetic": "glassmorphism",
  "aspectRatio": "16:9"
}

// Returns primaryEngine, fallbackEngine, 3 stylePresets, 4 shotPresets, pipeline`,
  },
  {
    id: 'vct_script',
    name: 'vct_script',
    category: 'Script Authoring',
    description:
      'Get, validate/save, patch a single segment, or convert an agent-authored spoken script into .vct/storyboard.json with pauseAfterMs parity, WPM timing, and segment staleness tracking.',
    params: [
      { name: 'action', type: 'enum: get | save | patch_segment | to_storyboard', req: false },
      { name: 'title', type: 'string (script title or patched segment title)', req: false },
      { name: 'segments', type: 'Segment[] ({ id, title, text, visualCue, shotKind, pauseAfterMs, pronunciationHints })', req: false },
      { name: 'notes', type: 'string (project-level script notes)', req: false },
      { name: 'targetWpm', type: 'number (60-300; defaults to brand.script.targetWpm or 150)', req: false },
      { name: 'segmentId', type: 'string (target segment ID for patch_segment)', req: false },
      { name: 'index', type: 'integer (1-based index when segmentId omitted)', req: false },
      { name: 'patch', type: 'object (title, text, visualCue, shotKind, pauseAfterMs, pronunciationHints)', req: false },
      { name: 'syncVoiceoverDurations', type: 'boolean (use manifest.json durations for storyboard, default: true)', req: false },
    ],
    example: `// Call
{
  "action": "save",
  "title": "Gemini Launch Explainer",
  "segments": [
    {
      "id": "seg_01",
      "title": "Hook",
      "text": "One million tokens changed how teams ship code.",
      "visualCue": "Kinetic headline + benchmark counter",
      "shotKind": "word-screen",
      "pauseAfterMs": 300
    }
  ]
}

// Saved to .vct/script.json with WPM duration estimates & brand phrase checks`,
  },
  {
    id: 'vct_voiceover',
    name: 'vct_voiceover',
    category: 'Neural Voiceover',
    description:
      'Synthesize local neural voiceover via Higgs Audio v3 (audio.cpp v0.9.7 with tiered GGUF quantization, per-segment SHA-256 caching, segment-0 voice chaining, FFmpeg LUFS normalization, Whisper caption alignment, and storyboard duration sync), or manage TTS setup/server lifecycle (supports async: true).',
    params: [
      { name: 'action', type: 'enum: synthesize | synthesize_segment | status | stop | setup', req: false },
      { name: 'text', type: 'string (inline text when .vct/script.json is omitted)', req: false },
      { name: 'segments', type: 'Segment[] ({ id, title, text, pauseAfterMs, pronunciationHints })', req: false },
      { name: 'segmentId', type: 'string (target segment ID for synthesize_segment)', req: false },
      { name: 'index', type: 'integer (1-based index when segmentId omitted)', req: false },
      { name: 'quantization', type: "enum: auto | q8_0 | bf16 ('q8_0' ~5.1 GB, 'bf16' ~8.5 GB)", req: false },
      { name: 'backend', type: 'enum: auto | vulkan | cpu | metal', req: false },
      { name: 'ttsMode', type: 'enum: managed_http | external_http | oneshot', req: false },
      { name: 'speed', type: 'number (0.5 to 2.0, default: 1.0)', req: false },
      { name: 'pauseBetweenSegmentsMs', type: 'integer (0-30000, default: 250)', req: false },
      { name: 'targetLufs', type: 'number (-60 to 0, default: -16)', req: false },
      { name: 'referenceAudio', type: 'string (.wav clip path for zero-shot voice cloning)', req: false },
      { name: 'referenceText', type: 'string (verbatim transcript required with referenceAudio)', req: false },
      { name: 'autoTranscribe', type: 'boolean (Whisper caption alignment, default: true)', req: false },
      { name: 'syncStoryboard', type: 'boolean (sync segmentId shot durations, default: true)', req: false },
      { name: 'autoDownload', type: 'boolean (auto-download audio.cpp & GGUF weights, default: false)', req: false },
      { name: 'force', type: 'boolean (bypass segment SHA-256 cache, default: false)', req: false },
      { name: 'binDir', type: 'string (optional audio.cpp binaries override for setup)', req: false },
      { name: 'cacheDir', type: 'string (optional Higgs Audio v3 GGUF cache override for setup)', req: false },
    ],
    example: `// Call
{
  "action": "synthesize",
  "quantization": "auto",
  "backend": "auto",
  "targetLufs": -16,
  "autoTranscribe": true,
  "syncStoryboard": true,
  "async": true
}

// Enqueues detached worker -> .vct/voiceover/{voiceover.wav, captions.srt, manifest.json}`,
  },
  {
    id: 'vct_storyboard',
    name: 'vct_storyboard',
    category: 'Visual Gate',
    description:
      'Save or retrieve structured shot-by-shot storyboards, or generate aspect-aware labeled per-shot stills and FFmpeg/headless-browser contact sheets before full rendering (supports async: true).',
    params: [
      { name: 'action', type: 'enum: get | save_shots | contact_sheet', req: false },
      { name: 'mode', type: 'enum: stills | contact_sheet', req: false },
      { name: 'shots', type: 'Shot[] ({ title, durationSec, kind, notes, segmentId, sourcePath, videoPath, htmlPath, url, imagePath, timestampSec })', req: false },
      { name: 'videoPath', type: 'string (source video for contact_sheet without shots)', req: false },
      { name: 'intervalSeconds', type: 'number (sampling interval in seconds, default: 2)', req: false },
      { name: 'columns', type: 'integer (grid columns, default: 4)', req: false },
      { name: 'rows', type: 'integer (grid rows, default: 3)', req: false },
      { name: 'tileWidth', type: 'integer (tile width in px; height scales to brand aspect ratio, default: 320)', req: false },
    ],
    example: `// Call
{
  "action": "contact_sheet",
  "mode": "contact_sheet",
  "columns": 4,
  "rows": 2,
  "tileWidth": 320,
  "async": true
}

// Generates aspect-aware .vct/storyboard/contact_sheet.png for read_file inspection`,
  },
  {
    id: 'vct_render',
    name: 'vct_render',
    category: 'Rendering',
    description:
      'Execute a deterministic local video render across FFmpeg, HyperFrames, Remotion, p5, Three.js, or Blender using capability-probed FFmpeg, ephemeral 127.0.0.1 browser capture, embedded audio/caption guards, and optional JianYing draft export (supports async: true).',
    params: [
      { name: 'engine', type: 'enum: ffmpeg | hyperframes | remotion | p5 | threejs | blender', req: false },
      { name: 'entry', type: 'string (video, image, .html/.js/.mjs, Remotion entry, or .blend/.py)', req: false },
      { name: 'inputs', type: 'string[] (media files for FFmpeg concatenation)', req: false },
      { name: 'outPath', type: 'string (defaults to .vct/renders/<name>.mp4)', req: false },
      { name: 'previewSeconds', type: 'number (smoke-test slice before full render)', req: false },
      { name: 'durationSec', type: 'number (target duration for image/canvas/3D renders)', req: false },
      { name: 'resolution', type: 'string (WxH, defaults to active brand resolution)', req: false },
      { name: 'fps', type: 'number (defaults to active brand fps)', req: false },
      { name: 'composition', type: 'string (Remotion composition ID, default: Main)', req: false },
      { name: 'audioPath', type: 'string (defaults to .vct/voiceover/voiceover.wav when present)', req: false },
      { name: 'captionsPath', type: 'string (defaults to .vct/voiceover/captions.srt when present)', req: false },
      { name: 'useVoiceover', type: 'boolean (auto-attach voiceover & captions unless composition embeds media, default: true)', req: false },
      { name: 'exportJianying', type: 'boolean (default: false)', req: false },
      { name: 'jianyingName', type: 'string (optional JianYing draft folder name)', req: false },
    ],
    example: `// Call
{
  "engine": "remotion",
  "entry": "./src/Root.tsx",
  "composition": "LaunchPromo",
  "previewSeconds": 8,
  "exportJianying": true,
  "async": true
}

// Returns jobId immediately; enforces Brand-First, Storyboard & embedded-media guards`,
  },
  {
    id: 'vct_qa',
    name: 'vct_qa',
    category: 'Quality Check',
    description:
      'Audit a rendered video against the active brand design system (resolution, fps), check audio loudness via FFmpeg volumedetect, and extract sample QA frames.',
    params: [
      { name: 'videoPath', type: 'string', req: true },
      { name: 'sampleCount', type: 'integer (default: 4, 0 disables)', req: false },
    ],
    example: `// Call
{ "videoPath": "./.vct/renders/launch-promo.mp4", "sampleCount": 4 }

// Response
{
  "brandCompliance": { "resolutionMatch": true, "fpsMatch": true },
  "loudness": { "meanVolumeDb": -14.2, "maxVolumeDb": -1.1 },
  "qaFrames": [".vct/qa_frames/frame_01.png", "..."]
}`,
  },
  {
    id: 'vct_status',
    name: 'vct_status',
    category: 'Workspace & Jobs',
    description:
      'Show Video Creation Toolkit workspace status, recent jobs, or inspect (`get`), tail logs (`logs`), or cancel (`cancel`) an async detached worker job by jobId with live PID reconciliation.',
    params: [
      { name: 'action', type: 'enum: get | list | logs | cancel (default: list, or get with jobId)', req: false },
      { name: 'jobId', type: 'integer (target job ID for get, logs, or cancel)', req: false },
      { name: 'tailLines', type: 'integer (trailing worker log lines, default: 25)', req: false },
      { name: 'tool', type: 'string (optional tool filter when action=list)', req: false },
      { name: 'status', type: 'string (optional status filter when action=list)', req: false },
      { name: 'limit', type: 'integer (max recent jobs for list, default: 15, max: 200)', req: false },
    ],
    example: `// Call
{ "action": "get", "jobId": 14, "tailLines": 25 }

// Response Summary
{
  "job": { "id": 14, "tool": "vct_render", "status": "running", "stage": "encoding", "progressPct": 72, "pid": 41820 },
  "logLines": ["[job #14] HyperFrames frame 864/1200..."]
}`,
  },
];

export const MCP_TOOLS = BASE_MCP_TOOLS.map((tool) => {
  const asyncCapable = ASYNC_CAPABLE_TOOLS.has(tool.id);
  const nextParams = [...tool.params];
  if (!nextParams.some((p) => p.name === 'projectDir')) {
    nextParams.push({
      name: 'projectDir',
      type: 'string (optional project-local .vct/ workspace override)',
      req: false,
    });
  }
  if (asyncCapable && !nextParams.some((p) => p.name === 'async')) {
    nextParams.push({
      name: 'async',
      type: 'boolean (run in detached background worker and return jobId immediately)',
      req: false,
    });
  }
  return {
    ...tool,
    asyncCapable,
    params: nextParams,
  };
});
