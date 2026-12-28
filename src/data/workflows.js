/**
 * v4.0.0 Onboarding Steps and 4 End-to-End Production Workflows.
 */

export const ONBOARDING_STEPS = Object.freeze([
  {
    step: '01',
    title: 'Install Plugin & Check Runtimes',
    cmd: 'npx antigravity-plugin-video-creation-toolkit install',
    desc: 'Installs all 10 consolidated MCP tools, 6 skills, and the Studio sidecar into Google Antigravity App. Run vct_system(action: "doctor") to probe Node, FFmpeg, Python, Chrome, HyperFrames, Blender, and audio.cpp.',
  },
  {
    step: '02',
    title: 'Configure Your 5-Axis Base Profile',
    cmd: 'vct_brand(action: "init", bundle: "neutral")',
    desc: 'Seed .vct/profile.json (schemaVersion 2) from one of 6 Starter Bundles, then refine Format, Theme, Medium & Motion, Voice & Editorial, and Shot Recipes visually in Video Creation Studio.',
  },
  {
    step: '03',
    title: 'Organize Series & Spawn Companion Cuts',
    cmd: 'vct_library(action: "series_create", id: "reviews-shorts", extends: "reviews")',
    desc: 'Keep long-form episodes and vertical derivative cuts inside one workspace with sparse overrides, shared source footage, and automatic Global -> Workspace -> Series rule merging.',
  },
  {
    step: '04',
    title: 'Storyboard, Smoke-Test & Master Locally',
    cmd: 'vct_storyboard(action: "contact_sheet", async: true)',
    desc: 'Inspect aspect-aware PNG contact sheets before running a 7–10s smoke test, full deterministic render, and EBU R128 loudness QA pass.',
  },
]);

export const EXAMPLE_WORKFLOWS = Object.freeze([
  {
    id: 'series-companion-cut',
    badge: 'Series + Rules',
    title: 'Series Launch + Vertical Companion Short',
    duration: '16:9 (8:12) → 9:16 (0:58)',
    engine: 'HyperFrames + FFmpeg',
    summary:
      'Produce a 16:9 Tech Review episode in series "reviews", then spawn a 9:16 companion cut in child series "reviews-shorts" that inherits tone and accent tokens while reusing raw footage without duplication.',
    steps: [
      {
        tool: 'vct_library',
        label: 'Create parent & child series',
        cmd: 'vct_library(action: "series_create", id: "reviews-shorts", extends: "reviews", profileOverrides: { format: { id: "shorts-9x16" } })',
        detail: 'Child series inherits Theme accent (#38BDF8) and candid engineer editorial tone while overriding canvas to 1080×1920 @ -14 LUFS.',
      },
      {
        tool: 'vct_script',
        label: 'Author flagship review script',
        cmd: 'vct_script(action: "save", seriesId: "reviews", videoId: "rev-ep01", segments: [...])',
        detail: 'Enforces 165 WPM pacing and flags banned filler phrases before narration synthesis.',
      },
      {
        tool: 'vct_library',
        label: 'Spawn 58s vertical companion cut',
        cmd: 'vct_library(action: "video_spawn_cut", sourceVideoId: "rev-ep01", targetSeriesId: "reviews-shorts", id: "rev-ep01-short", copyScript: true, copyStoryboard: true)',
        detail: 'Links directly to original footage and Whisper transcript on disk while creating independent draft script and storyboard copies.',
      },
      {
        tool: 'vct_brand',
        label: 'Save & audit series-scoped pacing rule',
        cmd: 'vct_brand(action: "rule_add", scope: "series", seriesId: "reviews-shorts", timestamp: "0:03", category: "pacing", rule: "Open vertical companion cuts with the headline verdict frame inside 2.5s.")',
        detail: 'Merges cleanly with Global, Workspace, and parent series rules. Run rule_audit anytime to catch duplicates or contradictions.',
      },
    ],
  },
  {
    id: 'theme-frame-install',
    badge: 'Design System',
    title: 'Native FRAME.md Theme Install & Font Audit',
    duration: '16:9 · 1920×1080 @ 30fps',
    engine: 'HyperFrames',
    summary:
      'Pull an official HyperFrames FRAME.md preset or VoltAgent awesome-design-md theme straight into a Series override, audit font availability against the 18 bundled families, and export live Studio variables.',
    steps: [
      {
        tool: 'vct_brand',
        label: 'Browse theme catalog',
        cmd: 'vct_brand(action: "theme_catalog", source: "hyperframes-frame-preset", query: "code")',
        detail: 'Lists the 13 curated HyperFrames FRAME.md presets with palette tokens and font pairings.',
      },
      {
        tool: 'vct_brand',
        label: 'Install with font audit & mapping',
        cmd: 'vct_brand(action: "install_theme", source: "hyperframes-frame-preset", slug: "code-editorial", fontMode: "map", scope: "series", seriesId: "updates", applyToProfile: true)',
        detail: 'Sanitizes CSS colors, validates HTTPS allowlist, audits fonts against the 18 bundled families, and applies atomically.',
      },
      {
        tool: 'vct_brand',
        label: 'Export live composition variables',
        cmd: 'vct_brand(action: "export_hyperframes", seriesId: "updates", videoId: "upd-v400")',
        detail: 'Writes data-composition-variables so Studio\'s Variables panel edits Theme tokens live without rebuilding markup.',
      },
      {
        tool: 'vct_storyboard',
        label: 'Verify contact sheet',
        cmd: 'vct_storyboard(action: "contact_sheet", seriesId: "updates", videoId: "upd-v400", async: true)',
        detail: 'Confirms contrast, hairline borders, and safe-zone clearances before full rendering.',
      },
    ],
  },
  {
    id: 'voiceover-rough-cut',
    badge: 'Audio-First',
    title: 'Higgs Audio v3 Narration & Whisper Rough Cut',
    duration: '16:9 · -16 LUFS',
    engine: 'FFmpeg + HyperFrames',
    summary:
      'Combine local zero-shot voiceover synthesis with multilingual Whisper silence/retake removal and librosa beat markers for crisp, zero-cloud talking-head or narrated tutorials.',
    steps: [
      {
        tool: 'vct_audio',
        label: 'Synthesize local narration',
        cmd: 'vct_audio(action: "synthesize", targetLufs: -16, syncStoryboard: true, async: true)',
        detail: 'Uses Higgs Audio v3 (audio.cpp) via the pluggable TTS provider registry with SHA-256 segment caching and duration sync back to storyboard shots.',
      },
      {
        tool: 'vct_audio',
        label: 'Detect silences & repeated takes',
        cmd: 'vct_audio(action: "transcribe", inputPath: "footage/a-roll.mp4", detectSilences: true, detectRetakes: true, async: true)',
        detail: 'Produces word-level timestamps for DP-aligned karaoke captions alongside trim candidates.',
      },
      {
        tool: 'vct_audio',
        label: 'Extract music downbeats & master',
        cmd: 'vct_audio(action: "beat_sync", audioPath: "audio/bed.wav", fps: 30, sensitivity: 0.65, async: true)',
        detail: 'Emits BPM and onset markers for rhythmic cuts, then pair with vct_audio(action: "master") for two-pass EBU R128 loudness.',
      },
      {
        tool: 'vct_qa',
        label: 'Audit loudness, color & frames',
        cmd: 'vct_qa(action: "qa", videoPath: "renders/final.mp4", targetLufs: -16, includePreflight: true)',
        detail: 'Verifies EBU R128 integrated loudness, true peak, BT.709 color space, duration bounds, and stream integrity.',
      },
    ],
  },
  {
    id: 'code-morph-blender',
    badge: 'Mixed Media',
    title: 'Code Morph Cinema & Exploded Hardware CGI',
    duration: '21:9 Keynote · 2560×1080',
    engine: 'HyperFrames + Blender',
    summary:
      'Pair Shiki-powered code morphing and annotated diffs with headless Blender Cycles exploded hardware renders, respecting runtime availability and automatic fallbacks.',
    steps: [
      {
        tool: 'vct_storyboard',
        label: 'Route mixed-media medium',
        cmd: 'vct_storyboard(action: "route_recommend", contentType: "code-tutorial", aesthetic: "shiki diff magic move", aspectRatio: "21:9")',
        detail: 'Selects code-morph-cinema on HyperFrames with compatible shots annotated-terminal, changelog-diff, and particle-reveal.',
      },
      {
        tool: 'vct_storyboard',
        label: 'Install ready-made blocks',
        cmd: 'vct_storyboard(action: "registry_add", names: ["code-magic-move", "terminal-spotlight"])',
        detail: 'Adds editable source blocks from the 400+ HyperFrames component registry.',
      },
      {
        tool: 'vct_render',
        label: 'Smoke-test Blender + HyperFrames',
        cmd: 'vct_render(engine: "hyperframes", previewSeconds: 8, useVoiceover: true, async: true)',
        detail: 'Verifies pacing, transitions, and WebGL/Cycles output on a short slice before the full export.',
      },
      {
        tool: 'vct_system',
        label: 'Track tagged background jobs',
        cmd: 'vct_system(action: "job_list", seriesId: "updates", videoId: "upd-v400")',
        detail: 'Monitors detached worker progress, log tails, and cancellation per Video ID.',
      },
    ],
  },
]);
