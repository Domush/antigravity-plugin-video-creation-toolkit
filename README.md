# Antigravity Video Creation Toolkit

> **Research, brand, script, rough-cut, animate, beat-sync, and render studio-grade videos inside the Google Antigravity App.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)]()
[![Antigravity App Compatible](https://img.shields.io/badge/Antigravity%20App-Native%20Plugin-6366f1.svg)]()

**Antigravity Video Creation Toolkit** unifies an end-to-end, local-first AI video production workflow into a single **Google Antigravity App** plugin. Instead of juggling disconnected prompts and brittle manual steps, it combines competitor research, interactive brand design systems, local speech rough-cutting, code-driven motion graphics engines, audio beat synchronization, storyboard-first visual verification, and self-learning editing rules.

> **Status (`v0.3.1`):** Environment diagnostics, workspace-local `.vct/` state and brand management, channel and script research, brand-aware script authoring, local neural voiceover synthesis powered by Higgs Audio v3 (`audio.cpp`) with zero-shot voice cloning, local speech transcription and rough-cut detection, audio beat analysis, curated style and shot presets, smart engine routing, storyboard stills and contact sheets, multi-engine rendering with editor draft export, detached `async: true` background jobs with `vct_status` log/cancel/PID tracking, media inspection, quality checks, learned editing rules, guided production workflows, consent and preview guardrails, and the resilient Studio preview pane with inline `Media & Asset Approval`, OS-native `Open` / `Open Preview` actions, and automatic latest-render video updates are active.

<img width="1026" height="996" alt="image_118ecae7c261dcb1" src="https://github.com/user-attachments/assets/7e365ec5-3953-45a7-890d-9eec49889869" />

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

## Coherent 6-Stage Production Pipeline

```text
┌──────────────────────────────────────────────────────────────────────┐
│ 1. Research & Brand-Aware Script Authoring                          │
│    • Channel outlier scans, contact sheets, hook & pacing checks     │
│    • Structured spoken segments with WPM timing & custom brand rules   │
├──────────────────────────────────────────────────────────────────────┤
│ 2. Interactive Brand Design System ("Grill Me")                      │
│    • Guided brand interview or 3-video style cloning                 │
│    • Visual tokens, script voice rules, and voiceover cloning setup  │
├──────────────────────────────────────────────────────────────────────┤
│ 3. Local Neural Voiceovers & Talking-Head Rough Cuts                 │
│    • Higgs Audio v3 voiceovers (audio.cpp) + zero-shot voice cloning │
│    • Automatic caption alignment, silence/retake removal, loudness   │
├──────────────────────────────────────────────────────────────────────┤
│ 4. Code-Driven Video & Motion Graphics Router                        │
│    • HyperFrames, Remotion ShotCraft, Lemo styles, p5, 3D & Blender  │
├──────────────────────────────────────────────────────────────────────┤
│ 5. Audio Beat Sync & Sound Design                                    │
│    • Tempo/onset extraction to snap cuts, zooms, and overlays to beat │
├──────────────────────────────────────────────────────────────────────┤
│ 6. Storyboard Gate, Visual QA & Self-Learning Rules                  │
│    • Per-shot stills before render + dated rules from user feedback   │
└──────────────────────────────────────────────────────────────────────┘
```

<img width="1011" height="509" alt="image_b2baeb1a21948b87" src="https://github.com/user-attachments/assets/11ddcb49-32d8-423a-a7b7-6e699de24015" />

---

## Integrated Ecosystem & Inspiration

Video Creation Toolkit organizes the workflows, skills, and open-source tools from the community video ecosystem into one cohesive Antigravity bundle:

| Stage | Capabilities & Integrated Tooling |
| :--- | :--- |
| **Research & Scripts** | YouTube/Reel/TikTok transcript & frame contact sheets, channel outlier detection, hook rubric grading, and script pacing checks inspired by `ytb-research-skills`. |
| **Brand & Style Lock** | Interactive choice-driven brand interviews inspired by `grill-me` and `ytb-edit-kit`, plus 3-video frame-by-frame style cloning into reusable brand config files. |
| **Talking-Head Rough Cuts** | Zero-subscription local Whisper transcription (multilingual), automatic silence/retake trimming, subject cut-out overlays, and burned-in/ASS captions. |
| **HTML & Promo Rendering** | Deterministic HTML/CSS/GSAP rendering with **HyperFrames** (`heygen-com/hyperframes`) and editable product promo templates with **Remotion ShotCraft** (`video-shotcraft`). |
| **Film Styles & Prompt Packs** | Curated visual style recipes (`lemo-opuscar`), motion prompt libraries (`awesome-opus5-5-videos`, `opus-video-prompts`), and procedural pixel-art VFX (`pixelfx`). |
| **2D/3D & Physics Motion** | Hand-painted 2D character animation (`ClaudeAnimationBase` / `p5.js` + `p5.brush`), 3D physics & postprocessing (`three.js`, `react-three-rapier`, `react-postprocessing`), and headless **Blender** scenes (`mcp-for-blender`). |
| **Beat Sync & Visual QA** | Audio beat/onset detection via `librosa`, mandatory pre-render storyboard contact sheets, frame-level self-checks, and persistent dated rules built from user notes. |

---

<img width="1010" height="876" alt="image_7dea2cb23e2ac5ba" src="https://github.com/user-attachments/assets/05cf3ec5-86b5-4a37-aea8-4a1573bcf003" />

## Core Capabilities

| Capability | Status | What It Does |
| :--- | :---: | :--- |
| **Environment Diagnostics** | Live | Checks installed media tools, Python packages, browsers, and 3D software readiness for your workspace. |
| **Brand Design System** | Live | Creates, loads, or updates your project's visual identity, script tone and pacing rules, and voiceover profile from starter templates or reference videos. |
| **Script Authoring** | Live | Structures spoken scripts into timed segments with visual cues, brand-specific cliché checks, per-segment editing, and direct storyboard conversion. |
| **Local Neural Voiceovers** | Live | Generates local narration powered by **Higgs Audio v3** (`audio.cpp` `v0.9.7`) with automatic Windows/Linux/macOS setup, Vulkan/Metal GPU or CPU fallback, automatic `Q8_0`/`BF16` model selection based on available VRAM/RAM, optional zero-shot voice cloning from a short reference clip and transcript, pitch-preserving speed control, automatic caption alignment, loudness normalization, and shot duration sync. |
| **Learned Editing Rules** | Live | Saves, lists, or removes dated editing preferences learned from your timestamped revision feedback. |
| **Media Inspection** | Live | Inspects local video, audio, and image files for duration, resolution, frame rate, codecs, and audio channels. |
| **Video & Script Research** | Live | Scans YouTube channels for high-performing outliers, downloads reference clips with contact sheets, fetches transcripts, and checks spoken script pacing. |
| **Speech Transcription & Rough Cuts** | Live | Transcribes dialogue locally across multiple languages, flags silences and repeated retakes, and prepares captions and cut plans. |
| **Audio Beat Sync** | Live | Detects song tempo, frame-aligned beat markers, downbeats, and musical onsets for rhythmic editing. |
| **Storyboard & Shot Stills** | Live | Saves structured shot lists and generates labeled per-shot preview stills or contact sheets before full rendering. |
| **Quality Assurance** | Live | Checks rendered videos against your brand resolution and frame rate, measures audio loudness, and extracts sample review frames. |
| **Workspace Status & Async Jobs** | Live | Summarizes workspace state in `.vct/`, runs 7 long-running operations (rendering, neural voiceover synthesis, storyboarding, transcription, beat sync, research, and brand style cloning) in detached `async: true` background workers, and lets `vct_status` inspect (`get`), list (`list`), tail logs (`logs` with `tailLines`), or cancel (`cancel`) jobs by `jobId` with live PID reconciliation. |
| **Multi-Engine Video Rendering** | Live | Routes projects to the best-fit engine and preset cards, enforces brand and storyboard safety checks, probes `libx264`/`aac`/`subtitles`-capable FFmpeg binaries (propagating `HYPERFRAMES_FFMPEG_PATH`, `FFMPEG_PATH`, `FFPROBE_PATH`), automatically attaches generated voiceovers and captions (while respecting embedded composition media), renders locally across supported engines, and optionally exports editor project drafts. |
| **Guided Production Workflows & Guardrails** | Live | Provides step-by-step creative workflows for research, brand interviews, script and voiceover production, talking-head rough cuts, motion directing, and visual QA, backed by automatic session-scoped workspace isolation, strict config validation, overwrite protection, the **Media & Asset Consent Gate**, and the **Visual/Audio-First Selection Gate**. |
| **Interactive Studio Preview Pane** | Live | Displays a resilient project-local Studio sidebar with 11 collapsed-by-default collapsible sections (`Runtime Health`, `Brand Design System`, `Learned Editing Rules`, `Script`, `Voiceover`, `Beat Sync`, `Storyboard`, `QA`, `Media & Asset Approval`, `Latest Rendered Video`, `Pipeline Jobs`), surfaced configuration warnings, seeking-friendly media streaming with automatic latest-render video preview updates, inline HTML/media `Media & Asset Approval` previews, and OS-native `Open` / `Open Preview` actions. |

---

<img width="1014" height="781" alt="image_a04b6cd72462988e" src="https://github.com/user-attachments/assets/1d764859-3659-42c5-af40-4a14697bfb2f" />

## Async Background Jobs & `vct_status`

Long-running MCP tools accept `async: true` to spawn a detached worker (`lib/job-worker.js`) and return a `jobId` immediately for sleep/wake polling:

- **Async-capable tools (7):** `vct_render`, neural voiceover synthesis, `vct_storyboard`, `vct_transcribe`, `vct_beat_sync`, `vct_research`, and `vct_brand`.
- **`vct_status` actions & parameters:**
  - `action: "list"` (default when `jobId` is omitted): lists workspace summary, recent jobs, and learned rules (filterable via `tool`, `status`, `limit`).
  - `action: "get"` (default when `jobId` is provided): reconciles the worker OS PID, returns job progress/stage/output path, and includes trailing worker log lines (`tailLines`, default `25`).
  - `action: "logs"`: returns trailing worker log lines from `.vct/logs/` for `jobId` (`tailLines`).
  - `action: "cancel"`: terminates an active detached worker process for `jobId` and marks the job `cancelled`.

---

<img width="1004" height="701" alt="image_7d4b04d039f492fc" src="https://github.com/user-attachments/assets/a2a9f2ba-43fb-43eb-8628-388f3b505389" />

## Studio Preview Pane & Media Approval

The **Video Creation Studio** sidecar provides resilient project-local workspace sync and organizes workspace telemetry into **11 separated, collapsed-by-default sections** with session-persisted expand/collapse state, while surfacing configuration warnings directly in `Runtime Health`:

- `Runtime Health`, `Brand Design System`, `Learned Editing Rules`, `Script`, `Voiceover`, `Beat Sync`, `Storyboard`, `QA`, `Media & Asset Approval`, `Latest Rendered Video`, and `Pipeline Jobs`.
- **`Media & Asset Approval`:** Discovers candidate review manifests and temporary HTML comparison sheets in your workspace `.vct/` directory, rendering dark-themed inline HTML, image, audio, and video preview cards alongside OS-native `Open` and `Open Preview` actions to inspect assets or comparison sheets in your system viewer or default browser.
- **Media Playback & Live Render Refresh:** Streams audio and video inside the sandboxed sidebar with seeking support, discovers finished renders on disk, and automatically updates `Latest Rendered Video` whenever newer renders or smoke tests complete—paired with `Open` actions on pipeline job outputs.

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
