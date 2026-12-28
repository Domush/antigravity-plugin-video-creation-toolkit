import liveFallback from './liveFallback.json';
import { AXIS_SUMMARY } from './axes.js';
import { MCP_TOOL_SUMMARY } from './tools.js';

export const BUNDLED_VERSION = '4.0.0';
export const BUNDLED_CHANGELOG = Object.freeze(
  Array.isArray(liveFallback?.changelog) ? liveFallback.changelog : []
);

export const HERO_METRICS = Object.freeze([
  { value: String(MCP_TOOL_SUMMARY.totalTools), label: 'MCP Tools', detail: '19→10 consolidated · 7 async' },
  { value: String(AXIS_SUMMARY.mediums), label: 'Motion Mediums', detail: '3 focused local engines' },
  { value: `13 + ${AXIS_SUMMARY.builtinThemes}`, label: 'Themes & Frames', detail: 'FRAME.md & offline presets' },
  { value: '400+', label: 'Registry Blocks', detail: 'HyperFrames editable source' },
]);

export const PIPELINE_STAGES = Object.freeze([
  {
    num: '01',
    title: 'Research & Brand-Aware Script',
    tool: 'vct_research / vct_script',
    desc: 'Scan YouTube outliers, extract per-axis style clues, author natural narration segments, resolve frame-accurate timelines, and align display captions with dynamic programming.',
  },
  {
    num: '02',
    title: '5-Axis Profiles, Themes & Rule Governance',
    tool: 'vct_library / vct_brand',
    desc: 'Organize inheriting series, configure 5 axes visually in Studio, pick from 5 built-in offline themes or FRAME.md presets, and audit or deduplicate learned editing rules.',
  },
  {
    num: '03',
    title: 'Unified Audio, Mastering & Whisper Cuts',
    tool: 'vct_audio',
    desc: 'Synthesize local Higgs Audio v3 narration through a pluggable TTS registry, manage global voice profiles, strip silences with Whisper, master to EBU R128, and generate tactile SFX.',
  },
  {
    num: '04',
    title: '3-Engine Router, Registry & Thumbnails',
    tool: 'vct_storyboard',
    desc: 'Route deterministically across HyperFrames (400+ registry blocks), FFmpeg, and Blender using 25 Medium & Motion presets, 15 Shot Recipes, and smart thumbnail frame scoring.',
  },
  {
    num: '05',
    title: 'Beat Sync & Series-Tagged Jobs',
    tool: 'vct_audio / vct_system',
    desc: 'Lock cuts and zooms to librosa BPM/onset markers while tracking 7 detached async:true workers, tailing logs, and cancelling active jobs through vct_system.',
  },
  {
    num: '06',
    title: 'Preflight, QA & YouTube Publishing',
    tool: 'vct_qa / vct_render / vct_publish',
    desc: 'Audit EBU R128 loudness, true peak, BT.709 color space, and duration bounds, render with automatic GPU→CPU fallback, and upload safely to YouTube via OAuth2 PKCE.',
  },
]);

export const SKILLS = Object.freeze([
  {
    id: 'video-creation-toolkit',
    title: 'Master 6-Stage Orchestrator',
    desc: 'Coordinates diagnostics, per-axis research, 5-axis creative profiles with Studio handoff, unified audio, motion routing, async jobs, QA, and publishing.',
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
    desc: 'Enforces pre-render contact sheets, EBU R128/BT.709 QA, surgical timestamped shot patching, and audited Global/Workspace/Series editing rules.',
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
    desc: 'Resolves Workspace Base → Parent Series → Series → This Video inheritance via vct_brand(action: "get") or vct_library(action: "resolve_profile") before authoring.',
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
    title: 'Timestamped Patch & Audited Rule Cascade',
    desc: 'On revision notes (for example, "at 0:23 center text"), patches only the affected shot or segment and persists audited rules via vct_brand across Global, Workspace, or Series scope.',
  },
]);

export const FAQ_ITEMS = Object.freeze([
  {
    q: 'What changed in v4.0.0 compared to v3.1.0 and v2.1.0?',
    a: 'v4.0.0 consolidates the MCP tool surface from 19 individual tools down to 10 domain-aligned tools with zero legacy aliases, lowering per-turn schema overhead while keeping every capability intact. Since v3.1.0, the toolkit also added direct YouTube publishing with OAuth2 PKCE, 3 new built-in offline themes (Editorial Midnight, Warm Paper, Terminal Slate), audio mastering and procedural SFX packs, a pluggable TTS provider registry, global voice profiles, DP caption alignment, smart thumbnail scoring, learned rule auditing/deduplication, inline Studio rule editing, EBU R128/BT.709 QA, disk-to-DB library sync, and broad production hardening. Since v2.1.0, it also includes the full v3.0 5-axis model and v3.1 multi-series library.',
  },
  {
    q: 'Where did legacy tools like vct_doctor, vct_voiceover, vct_route, or vct_learn go?',
    a: 'They are merged cleanly into 10 domain tools with no legacy aliases: vct_doctor and vct_status live in vct_system; vct_learn lives in vct_brand (rule_* actions); vct_timeline lives in vct_script; vct_voiceover, vct_voice, vct_transcribe, vct_beat_sync, vct_master, and vct_sfx live in vct_audio; vct_route and vct_thumbnail live in vct_storyboard; and vct_probe lives in vct_qa.',
  },
  {
    q: 'How do 5-axis creative profiles and the 5 built-in offline themes work?',
    a: 'Projects separate styling into Format (6 presets), Theme (5 built-in offline themes—Neutral Dark, Neutral Light, Editorial Midnight, Warm Paper, Terminal Slate—plus 13 installable HyperFrames FRAME.md presets and VoltAgent awesome-design-md), Medium & Motion (25 presets), Voice & Editorial (6 presets), and Shot Recipes (15 reusable layouts). Series and individual Videos store sparse overrides resolved with leaf-level provenance.',
  },
  {
    q: 'How does direct YouTube publishing stay safe?',
    a: 'vct_publish uses loopback OAuth2 PKCE with secret scrubbing, supports dry-run plans, and enforces race-safe upload ordering: uploads privately first, waits for processing, verifies thumbnail upload, assigns playlists, and only then applies your final privacy status or schedule.',
  },
  {
    q: 'How do companion cuts (Spawn Cut) avoid duplicating large video files?',
    a: 'Calling vct_library(action: "video_spawn_cut") or clicking Spawn Cut in Studio creates a derivative video linked to the parent footage and transcript in place—such as spinning a 9:16 vertical Short from a 16:9 review—while optionally cloning the draft script and storyboard as an independent editing starting point.',
  },
  {
    q: 'Does it require cloud APIs or external subscriptions?',
    a: 'No. Research, 5-axis configuration, script authoring, Higgs Audio v3 neural voiceovers, Whisper transcription, librosa beat sync, mastering, SFX packs, HyperFrames/Blender/FFmpeg rendering, visual QA, and Studio run locally on your machine. Remote fetches occur only when you explicitly install external themes, analyze a YouTube URL, or publish to YouTube.',
  },
]);
