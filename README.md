# Antigravity Video Creation Toolkit

> **Research, brand, script, rough-cut, animate, beat-sync, and render studio-grade videos inside the Google Antigravity App.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)]()
[![Antigravity App Compatible](https://img.shields.io/badge/Antigravity%20App-Native%20Plugin-6366f1.svg)]()

**Antigravity Video Creation Toolkit** unifies an end-to-end, local-first AI video production workflow into a single **Google Antigravity App** plugin. Instead of juggling disconnected prompts and brittle manual steps, it combines per-axis competitor research, a modular 5-axis creative profile (**Format**, **Theme**, **Medium & Motion**, **Voice & Editorial**, and **Shot Recipes**) with an interactive **Video Creation Studio** configurator, local speech rough-cutting, code-driven motion graphics engines, audio beat synchronization, storyboard-first visual verification, and self-learning editing rules.

<img width="999" height="824" alt="image_cf21ccd27d721de2" src="https://github.com/user-attachments/assets/877531c5-3895-404e-a292-756e1afbc71a" />

---

## Quick Install

Install directly into Google Antigravity using `npx`:

```bash
# Global install (available across all Antigravity chats)
npx antigravity-plugin-video-creation-toolkit install

# Or per-project install (scoped to current workspace only)
npx antigravity-plugin-video-creation-toolkit install --workspace
```

Restart or open the **Google Antigravity App**, and Video Creation Toolkit loads from `~/.gemini/config/plugins/video-creation-toolkit` (or `.gemini/plugins/video-creation-toolkit` for workspace installs).

---

<img width="993" height="893" alt="image_23b554373d72f7dc" src="https://github.com/user-attachments/assets/c3f9bb62-5418-4d07-b16f-ac64e992ff49" />

---
## Coherent 6-Stage Production Pipeline

```text
┌──────────────────────────────────────────────────────────────────────┐
│ 1. Research & Brand-Aware Script Authoring                          │
│    • Channel outlier scans, contact sheets, hook & pacing checks     │
│    • Structured spoken segments with WPM timing & custom brand rules   │
├──────────────────────────────────────────────────────────────────────┤
│ 2. 5-Axis Creative Profile & Visual Studio Configurator              │
│    • Format, Theme, Medium & Motion, Voice & Editorial, Shot Recipes │
│    • Starter bundles, theme auto-install + font audit, style cloning │
├──────────────────────────────────────────────────────────────────────┤
│ 3. Local Neural Voiceovers & Talking-Head Rough Cuts                 │
│    • Higgs Audio v3 voiceovers (audio.cpp) + zero-shot voice cloning │
│    • Automatic caption alignment, silence/retake removal, loudness   │
├──────────────────────────────────────────────────────────────────────┤
│ 4. Code-Driven Video & Motion Graphics Router                        │
│    • HyperFrames (400+ blocks/components), FFmpeg, Blender & presets │
├──────────────────────────────────────────────────────────────────────┤
│ 5. Audio Beat Sync & Sound Design                                    │
│    • Tempo/onset extraction to snap cuts, zooms, and overlays to beat │
├──────────────────────────────────────────────────────────────────────┤
│ 6. Storyboard Gate, Visual QA & Self-Learning Rules                  │
│    • Per-shot stills before render + dated rules from user feedback   │
└──────────────────────────────────────────────────────────────────────┘
```

<img width="1003" height="683" alt="image_44f3f7fd69a73b06" src="https://github.com/user-attachments/assets/def31831-4758-4859-8bbe-e6d6a4d24ec7" />

---

## Integrated Ecosystem & Inspiration

Video Creation Toolkit organizes the workflows, skills, and open-source tools from the community video ecosystem into one cohesive Antigravity bundle:

| Stage | Capabilities & Integrated Tooling |
| :--- | :--- |
| **Research & Scripts** | YouTube/Reel/TikTok transcript & frame contact sheets, channel outlier detection, hook rubric grading, and script pacing checks inspired by `ytb-research-skills`. |
| **Brand & Style Lock** | Visual 5-axis profile configuration inside **Video Creation Studio → Brand** backed by starter bundles, native `FRAME.md` and `awesome-design-md` theme installation with automatic font auditing, and selective reference-video cloning across chosen axes. |
| **Talking-Head Rough Cuts** | Zero-subscription local Whisper transcription (multilingual), automatic silence/retake trimming, subject cut-out overlays, and burned-in/ASS captions. |
| **HTML & Promo Rendering** | Deterministic HTML/CSS/GSAP/Canvas motion graphics and product demos with **HyperFrames**, `hyperframes check` safe-zone/contrast gates, and modular multi-composition timelines. |
| **Film Styles & Kinetic Presets** | 25 **Medium & Motion** presets spanning editorial UI, kinetic typography, watercolor/chalk/collage/stop-motion, blueprint vector animation, CRT/glitch/shader VFX, 3D WebGL/Blender stages, talking-head cuts, and beat montages (including WebGPU liquid-glass UI with automatic compatibility guidance), plus 15 shot recipes and searchable discovery/installation of over 400 ready-made **HyperFrames** blocks and components. |
| **3D CGI & Direct Media Processing** | Headless **Blender** scenes for exploded hardware and 3D camera fly-throughs alongside **FFmpeg** rough-cut assembly, concat, and caption burn-in. |
| **Beat Sync & Visual QA** | Audio beat/onset detection via `librosa`, mandatory pre-render storyboard contact sheets, frame-level self-checks, and persistent dated rules built from user notes. |

---

<img width="996" height="867" alt="image_f286bf32c16ac8b4" src="https://github.com/user-attachments/assets/ca40f903-f372-4d94-adce-83417e5d3f00" />

## Core Capabilities

| Capability | Status | What It Does |
| :--- | :---: | :--- |
| **Environment Diagnostics** | Live | Checks installed media tools, Python packages, browsers, and 3D software readiness for your workspace. |
| **5-Axis Creative Profile** | Live | Separates video identity into five independent axes—**Format** (aspect ratio, resolution, frame rate, safe zones, loudness), **Theme** (colors, fonts, captions, surfaces, with 5 built-in offline themes), **Medium & Motion** (25 rendering and motion presets), **Voice & Editorial** (language, target audience, script tone, pacing, voiceover, SFX, plus scoped editorial rules), and **Shot Recipes** (15 per-scene layouts)—with 6 starter bundles, optional `branding` and `publishing` profile sections, native `FRAME.md` and `awesome-design-md` theme auto-install with font auditing, selective per-axis cloning from reference videos (with opt-in medium matching), clean workspace profile resets, and live-editable HyperFrames color and font variables. |
| **Script Authoring** | Live | Structures spoken scripts into timed segments in any language with visual cues, audience-appropriate clarity and quality checks, per-segment editing, and direct storyboard conversion. |
| **Local Neural Voiceovers** | Live | Generates local narration powered by **Higgs Audio v3** (`audio.cpp` `v0.9.7`) through a pluggable TTS provider registry with automatic Windows/Linux/macOS setup, Vulkan/Metal GPU or CPU fallback, automatic `Q8_0`/`BF16` model selection based on available VRAM/RAM, automatic long-segment narration chunking with chained voice references, audio-only TTS text normalization and deterministic humanized breath pauses, a reusable global voice profile library alongside zero-shot voice cloning from a short reference clip and transcript, a shared 349-entry technical pronunciation dictionary with `"dot"` version pronunciation, pitch-preserving speed control, silence-trimmed segment joining, exact script-to-Whisper DP caption alignment with per-segment timing-coverage repair and canonical caption parity checks (plus the standalone `vct realign-captions` CLI and `vct patch-captions` for fast audio-swap and ASS caption burn-in without full frame re-capture), and shot duration sync. |
| **Audio Mastering & Tactile SFX** | Live | Balances narration with sidechain-ducked background music, timestamped tactile sound-effect cues (including a built-in procedural SFX pack generator), and two-pass linear EBU R128 loudness normalization via **Audio** mastering or optional **Render** mastering flags. |
| **Preflight, Timeline & Smart Thumbnails** | Live | Verifies fonts, assets, optional duration budgets, and script freshness before rendering; resolves frame-accurate timelines, aligned display words, and caption chunks via **Script & Timeline**; and extracts sharp, high-contrast cover frames automatically via **Storyboard & Routing**. |
| **Learned Editing Rules** | Live | Saves, lists, updates, copies, removes, audits (duplicate, overlap, and contradiction detection), or deduplicates with explicit confirmation dated editing preferences learned from your timestamped revision feedback across global, workspace, and series scopes. |
| **YouTube Publishing & OAuth** | Live | Drafts YouTube titles, descriptions, chapters, and tags from video artifacts, runs OAuth2 PKCE authentication and token refresh, uploads rendered videos with race-free private-first ordering (processing wait, thumbnail check, playlist assignment, final privacy/schedule), supports dry-run plans, and batch-syncs live video statuses via **Publish**. |
| **Media Inspection** | Live | Inspects local video, audio, and image files for duration, resolution, frame rate, codecs, and audio channels. |
| **Video & Script Research** | Live | Scans YouTube channels for high-performing outliers, downloads reference clips with contact sheets, fetches transcripts, and checks spoken script pacing. |
| **Speech Transcription & Rough Cuts** | Live | Transcribes dialogue locally across multiple languages using hardware-aware Whisper model selection (CUDA/Metal/ROCm/Vulkan and CPU `turbo`) and a native cross-platform `whisper.cpp` Vulkan/Metal/CPU backend with per-segment DTW alignment (`-nfa -dtw -sow -sns`) for frame-accurate caption sync, flagging silences and repeated retakes to prepare captions and cut plans. |
| **Audio Beat Sync** | Live | Detects song tempo, frame-aligned beat markers, downbeats, and musical onsets for rhythmic editing. |
| **Storyboard & Shot Stills** | Live | Saves structured shot lists, patches individual shots cleanly, tracks script staleness against the storyboard, and generates labeled per-shot preview stills or contact sheets before full rendering. |
| **Quality Assurance** | Live | Audits rendered videos for EBU R128 integrated loudness, true peak, BT.709 color space, resolution, frame rate, and duration bounds; runs optional workspace preflight checks; and extracts sample review frames. |
| **Multi-Video & Series Library** | Live | Organizes multiple series and videos inside one workspace with flat single-parent series inheritance, nested per-video storage, optional per-video brand overrides, zero-duplication companion cuts (**Spawn Cut**), safe atomic moves across series, disk-to-database library synchronization, and series-scoped learned rules. |
| **Workspace Status & Background Jobs** | Live | Exposes 10 consolidated capabilities (*System & Jobs*, *Brand & Rules*, *Library*, *Research*, *Script & Timeline*, *Audio*, *Storyboard & Routing*, *Media QA*, *Render*, and *Publish*), summarizes workspace state in `.vct/`, runs 7 background-capable operations (*Brand & Rules*, *Research*, *Audio*, *Storyboard & Routing*, *Media QA*, *Render*, and *Publish*) in detached background workers, tags jobs by series and video for concurrent isolation, and lets you inspect status, list recent jobs, view worker logs, or cancel active jobs via *System & Jobs*. |
| **Multi-Engine Video Rendering** | Live | Routes projects across **HyperFrames**, **FFmpeg**, and **Blender** with searchable **HyperFrames** block and component installation, safe-zone layout verification, profile-driven production and publish gates, duration-scaled progress-aware render timeouts, direct local launcher execution with path-containment safety, BT.709 color tagging, probed FFmpeg capability propagation (prioritizing full `libx264`-capable builds over conda binaries), automatic voiceover/caption attachment, and optional editor project draft export. |
| **Guided Production Workflows & Guardrails** | Live | Provides step-by-step creative workflows for research, brand interviews, script and voiceover production, talking-head rough cuts, motion directing, and visual QA, backed by lazy `.vct/` workspace initialization, strict config validation, overwrite protection, the **Media & Asset Consent Gate**, and the **Visual/Audio-First Selection Gate**. |
| **Interactive Studio Preview Pane** | Live | Provides a 4-tab QC Studio sidebar (`Timeline`, `Review`, `Brand`, `Activity`) with a top header **Series / Video** switcher and **Spawn Cut** modal, a pinned frame-stepping monitor, safe-zone overlay, A/B compare, timestamped revision notes with **Global | Workspace | This Series** rule promotion, inline script editing, audio waveform previews, voice profile selector, an interactive 5-axis **Brand** configurator with a 3-way **Workspace Base | Series | This Video** scope pill across 6 sub-tabs, job video tags in **Activity**, on-demand Runtime Health drawer, inline `Media & Asset Approval`, and live background updates. |

---

<img width="926" height="782" alt="image_20629481e5fa260c" src="https://github.com/user-attachments/assets/3a54c58b-dd99-4a2b-80dc-06652f6df6ca" />


## Background Jobs & Activity Tracking

Long-running operations can run in detached background workers, returning immediately so you can keep working while progress continues:

- **Background-capable operations (7):** Brand style cloning (*Brand & Rules*), research downloads (*Research*), voiceover/transcription/beat-sync/mastering/SFX (*Audio*), storyboard/routing/registry/thumbnails (*Storyboard & Routing*), media QA (*Media QA*), video rendering (*Render*), and YouTube uploads (*Publish*).
- **Status actions:**
  - **List jobs:** Displays a workspace summary, recent jobs, and learned rules, filterable by operation type, status, or count.
  - **Inspect job:** Checks the active worker process, reports current progress, stage, and output location, and includes the most recent log lines.
  - **View logs:** Returns trailing worker log lines from the active video's logs directory (`.vct/series/<seriesId>/videos/<videoId>/logs/`).
  - **Cancel job:** Terminates an active background worker and marks the job as cancelled.

---

## Studio Preview Pane & Media Approval

The **Video Creation Studio** sidecar automatically matches Antigravity light, dark, and high-contrast themes and provides live project-local workspace sync inside a compact 4-tab layout (`Timeline`, `Review`, `Brand`, `Activity`) paired with a sticky header, on-demand Runtime Health drawer, and pinned **Stage Monitor** featuring `MM:SS:FF` timecode scrubbing, frame-by-frame stepping, speed cycling, safe-zone overlays, A/B comparison, and timestamped revision notes that can be promoted into permanent editing rules:

- **`Timeline` & `Brand`:** Inspect audio waveforms, switch or audition reusable voice profiles, edit script segments inline (automatically marking edited segments stale for voiceover re-synthesis), and inspect beat markers in `Timeline`; configure every axis visually inside `Brand` using a pinned live intersection preview and 6 sub-tabs (`Bundles`, `Format`, `Theme`, `Medium & Motion`, `Voice & Editorial`, and `Shot Recipes`) with real color swatches, font specimens, runtime badges, and one-click theme installation with automatic font auditing. In **Learned Editing Rules**, copy, edit inline (rule text, category, and timestamp reference), or remove saved rules with instant file sync.
- **`Review` & `Media & Asset Approval`:** Discovers candidate review manifests and temporary HTML comparison sheets in your workspace `.vct/` directory, rendering theme-adaptive inline HTML, image, audio, and video preview cards with approve/reject controls, QA frame inspection, and OS-native `Open` and `Open Preview` actions.
- **Media Playback & `Activity`:** Streams audio and video inside the sandboxed sidebar with seeking support, live job log viewing, background job cancellation, automatic `Latest Rendered Video` updates whenever newer renders or smoke tests complete, and live change notifications.

---

## Requirements

- **Node.js 22 or newer** for running the plugin and interactive setup.
- **FFmpeg** (including media probing) for video inspection, contact sheets, audio loudness checks, and frame extraction.
- **Python 3.10 or newer** (optional, for local speech transcription, beat detection, and channel/clip research).
- **Google Chrome or Microsoft Edge** (optional, for capturing HTML/web motion scenes in storyboards).

---

## Managing the Plugin

### Enable / Disable Anytime
Open the **Google Antigravity App** &rarr; **Customizations** &rarr; **Plugins**, and toggle **Video Creation Toolkit** on or off.

### Uninstall
```bash
# Remove global plugin
npx antigravity-plugin-video-creation-toolkit uninstall

# Remove per-project plugin
npx antigravity-plugin-video-creation-toolkit uninstall --workspace
```

---

## License

MIT © [Phillip Webber](https://github.com/Domush)
