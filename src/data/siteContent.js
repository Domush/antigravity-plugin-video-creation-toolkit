import liveFallback from './liveFallback.json';
import { AXIS_SUMMARY } from './axes.js';
import { MCP_TOOL_SUMMARY } from './tools.js';

export const BUNDLED_VERSION = '3.1.0';
export const BUNDLED_CHANGELOG = Object.freeze(
  Array.isArray(liveFallback?.changelog) ? liveFallback.changelog : []
);

export const HERO_METRICS = Object.freeze([
  { value: String(MCP_TOOL_SUMMARY.totalTools), label: 'MCP Tools', detail: `${MCP_TOOL_SUMMARY.libraryActions} library · ${MCP_TOOL_SUMMARY.brandActions} brand actions` },
  { value: String(AXIS_SUMMARY.mediums), label: 'Motion Mediums', detail: '3 focused local engines' },
  { value: '13 + 2', label: 'Themes & Frames', detail: 'FRAME.md & built-in presets' },
  { value: '400+', label: 'Registry Blocks', detail: 'HyperFrames editable source' },
]);

export const PIPELINE_STAGES = Object.freeze([
  {
    num: '01',
    title: 'Research & Brand-Aware Script',
    tool: 'vct_research / vct_script',
    desc: 'Scan YouTube outliers, extract per-axis style clues, grade hooks, and author natural narration segments with WPM pacing, pauseAfterMs parity, and forbidden-phrase linting.',
  },
  {
    num: '02',
    title: '5-Axis Creative Profile & Series Library',
    tool: 'vct_library / vct_brand',
    desc: 'Organize videos into inheriting series, configure Format, Theme, Medium & Motion, Voice & Editorial, and Shot Recipes visually in Studio, and install native FRAME.md or DESIGN.md themes.',
  },
  {
    num: '03',
    title: 'Higgs Audio v3 & Whisper Rough Cut',
    tool: 'vct_voiceover / vct_transcribe',
    desc: 'Synthesize local neural narration with paired zero-shot cloning and SHA-256 caching, then strip silences and repeated takes using local multilingual Whisper.',
  },
  {
    num: '04',
    title: '3-Engine Router & 25 Mediums',
    tool: 'vct_route',
    desc: 'Route deterministically across HyperFrames (400+ registry blocks), FFmpeg, and Blender using 25 Medium & Motion presets and 15 reusable Shot Recipes with automatic fallback guards.',
  },
  {
    num: '05',
    title: 'Beat Sync & Series-Tagged Jobs',
    tool: 'vct_beat_sync / vct_status',
    desc: 'Lock cuts and zooms to librosa BPM/onset markers while running 7 long-running tools in detached async: true workers tagged by Series and Video ID.',
  },
  {
    num: '06',
    title: 'Storyboard, Asset Approval & Rule Cascade',
    tool: 'vct_storyboard / vct_qa / vct_learn',
    desc: 'Stage candidate media in Studio, inspect aspect-aware contact sheets before full renders, audit EBU R128 loudness, and promote dated rules across Global, Workspace, and Series scopes.',
  },
]);

export const SKILLS = Object.freeze([
  {
    id: 'video-creation-toolkit',
    title: 'Master 6-Stage Orchestrator',
    desc: 'Coordinates diagnostics, per-axis research, 5-axis creative profiles with Studio handoff, Whisper rough cuts, motion routing, async jobs, and storyboard QA.',
  },
  {
    id: 'yt-research',
    title: 'YouTube & Script Research',
    desc: 'Channel outlier analysis, reference clip downloads with contact sheets, hook grading, spoken script linting, and selective per-axis style cloning.',
  },
  {
    id: 'brand-griller',
    title: '5-Axis Brand & Theme Configurator',
    desc: 'Pre-selects smart defaults or Starter Bundles, hands off to Video Creation Studio (Workspace Base | Series | This Video), and installs FRAME.md / DESIGN.md themes.',
  },
  {
    id: 'talking-head-cut',
    title: 'Whisper Rough-Cut Pipeline',
    desc: 'Multilingual local Whisper transcription, automated silence and repeated-take removal, subtitle generation, subject cutout overlays, and rough-cut assembly.',
  },
  {
    id: 'motion-director',
    title: '3-Engine Motion Director',
    desc: 'Routes across HyperFrames (400+ blocks), Blender, and FFmpeg using 25 mediums, 6 formats, 6 editorials, 6 bundles, 15 shot recipes, and librosa beat sync.',
  },
  {
    id: 'visual-qa-learner',
    title: 'Storyboard, QA & Rule Cascade',
    desc: 'Enforces pre-render contact sheets, post-render frame and loudness QA, surgical timestamped shot patching, and persistent Global/Workspace/Series rules.',
  },
]);

export const LIFECYCLE_HOOKS = Object.freeze([
  {
    event: 'PreToolUse',
    matcher: 'run_command | write_file | .*vct_render',
    script: 'hooks/pre-tool-use.js',
    timeoutSec: 10,
    desc: 'Snapshots active composition metadata and guards shell commands, writes, and render invocations against unsafe flags, missing prerequisites, or unverified outputs.',
  },
]);

export const PRODUCTION_GATES = Object.freeze([
  {
    id: 'brand-first',
    title: 'Brand-First 5-Axis Gate',
    desc: 'Resolves Workspace Base -> Parent Series -> Series -> This Video inheritance via vct_brand(action: "get") or vct_library(action: "resolve_profile") before authoring.',
  },
  {
    id: 'script-voice',
    title: 'Natural Script & Voiceover Gate',
    desc: 'Authors complete, grammatical narration matching targetAudience, targetWpm, language, and forbiddenPhrases, paired with local Higgs Audio v3 or user recordings.',
  },
  {
    id: 'asset-consent',
    title: 'Asset Consent & Preview Gate',
    desc: 'Stages candidate clips, images, logos, music beds, and voice samples in per-video media-review.json for explicit approval inside Video Creation Studio.',
  },
  {
    id: 'storyboard-first',
    title: 'Storyboard-Before-Render Gate',
    desc: 'Captures aspect-aware per-shot stills or contact sheets via vct_storyboard and visually inspects the PNG output before committing to full-length renders.',
  },
  {
    id: 'smoke-test',
    title: 'Smoke-Test First',
    desc: 'Validates new compositions, 3D scenes, and transitions with a 7–10s previewSeconds slice before running full-duration deterministic renders.',
  },
  {
    id: 'rule-persistence',
    title: 'Timestamped Patch & Rule Cascade',
    desc: 'On revision notes (for example, "at 0:23 center text"), patches only the affected shot or segment and persists dated rules to Global, Workspace, or Series scope.',
  },
]);

export const FAQ_ITEMS = Object.freeze([
  {
    q: 'What changed in v3.1.0 compared to earlier releases?',
    a: 'v3.1.0 introduces the Multi-Video & Series Library (inheriting series hierarchies, sparse 4-axis overrides, companion Spawn Cut lineage without duplicating media, Series-scoped learned rules, and Studio top-header switching with tagged Activity jobs), building directly on v3.0.0\'s 5-axis creative profile architecture, 25 mediums, 15 shot recipes, and native FRAME.md / DESIGN.md theme installer.',
  },
  {
    q: 'How do 5-axis creative profiles and inheritance work?',
    a: 'Projects separate styling into Format (6 presets), Theme (2 built-in + 13 installable HyperFrames FRAME.md presets + VoltAgent awesome-design-md), Medium & Motion (25 presets), Voice & Editorial (6 presets), and Shot Recipes (15 reusable layouts). Each workspace defines a base .vct/profile.json, while Series, child Series, and individual Videos store sparse overrides resolved with leaf-level provenance.',
  },
  {
    q: 'How do companion cuts (Spawn Cut) avoid duplicating large video files?',
    a: 'Calling vct_library(action: "video_spawn_cut") or clicking Spawn Cut in Studio creates a derivative video linked to the parent footage and transcript in place—such as spinning a 9:16 vertical Short from a 16:9 review—while optionally cloning the draft script and storyboard as an independent editing starting point.',
  },
  {
    q: 'Which rendering engines are supported in v3.1.0?',
    a: 'The toolkit focuses cleanly on 3 local engines: HyperFrames (deterministic HTML/CSS/GSAP/Canvas/SVG/WebGL/WebGPU motion graphics with 400+ editable registry blocks), FFmpeg (Whisper rough cuts, talking-head edits, beat-locked montages, and EBU R128 loudness mastering), and Blender (headless Cycles PBR 3D turntables and exploded hardware CGI).',
  },
  {
    q: 'How does theme font auditing handle custom fonts?',
    a: 'Every installed FRAME.md or DESIGN.md theme is audited against the 18 font families bundled with HyperFrames. Missing fonts trigger one of three safe modes: download verified WOFF2 files into .vct/themes/, map to a bundled font family, or pass through exact family names when available locally.',
  },
  {
    q: 'Does it require cloud APIs or external subscriptions?',
    a: 'No. Research, 5-axis configuration, script authoring, Higgs Audio v3 neural voiceovers, Whisper transcription, librosa beat sync, HyperFrames/Blender/FFmpeg rendering, visual QA, and Studio run locally on your machine. Remote fetches occur only when you explicitly install themes from the allowlisted GitHub/Google Fonts hosts or analyze a YouTube URL.',
  },
]);
