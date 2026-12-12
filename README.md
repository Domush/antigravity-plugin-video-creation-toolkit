# Antigravity Video Creation Toolkit

> **Research, brand, script, rough-cut, animate, beat-sync, and render studio-grade videos inside the Google Antigravity App.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js >= 22](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)]()
[![Antigravity App Compatible](https://img.shields.io/badge/Antigravity%20App-Native%20Plugin-6366f1.svg)]()

**Antigravity Video Creation Toolkit** unifies an end-to-end, local-first AI video production workflow into a single **Google Antigravity App** plugin. Instead of juggling disconnected prompts and brittle manual steps, it combines competitor research, interactive brand design systems, local speech rough-cutting, code-driven motion graphics engines, audio beat synchronization, storyboard-first visual verification, and self-learning editing rules.

> **Status (`v0.4.0`):** Environment diagnostics, workspace-local `.vct/` state and brand management, channel and script research, brand-aware script authoring with anti-slop quality checks, local neural voiceovers powered by Higgs Audio v3 (`audio.cpp`) with a reusable global voice library and zero-shot cloning, local speech transcription and rough-cut detection, broadcast two-pass audio mastering with sidechain ducking and tactile SFX synthesis, audio beat analysis, 35 curated brand/style/shot presets, smart engine routing, deterministic HTML template rendering with safe-zone layout checks, storyboard stills and contact sheets, multi-engine rendering with editor draft export, detached `async: true` background jobs, preflight verification, media quality checks, smart cover thumbnails, learned editing rules, guided production workflows, consent and preview guardrails, and the 4-tab QC Studio preview pane with live frame-accurate monitoring, waveform visualization, inline edits, and `Media & Asset Approval` are active.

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
| **Script Authoring** | Live | Structures spoken scripts into timed segments with visual cues, brand-specific and anti-cliché quality checks, per-segment editing, and direct storyboard conversion. |
| **Local Neural Voiceovers** | Live | Generates local narration powered by **Higgs Audio v3** (`audio.cpp` `v0.9.7`) with automatic Windows/Linux/macOS setup, Vulkan/Metal GPU or CPU fallback, automatic `Q8_0`/`BF16` model selection based on available VRAM/RAM, a reusable global voice profile library alongside zero-shot voice cloning from a short reference clip and transcript, boundary-safe technical pronunciation hints, pitch-preserving speed control, silence-trimmed segment joining, automatic caption alignment, and shot duration sync. |
| **Audio Mastering & Tactile SFX** | Live | Balances narration with sidechain-ducked background music, timestamped tactile sound-effect cues (including a built-in procedural SFX pack generator), and two-pass linear EBU R128 loudness normalization. |
| **Preflight & Smart Thumbnails** | Live | Verifies fonts, assets, duration caps, and script freshness before rendering, and extracts sharp, high-contrast cover frames automatically. |
| **Learned Editing Rules** | Live | Saves, lists, or removes dated editing preferences learned from your timestamped revision feedback. |
| **Media Inspection** | Live | Inspects local video, audio, and image files for duration, resolution, frame rate, codecs, and audio channels. |
| **Video & Script Research** | Live | Scans YouTube channels for high-performing outliers, downloads reference clips with contact sheets, fetches transcripts, and checks spoken script pacing. |
| **Speech Transcription & Rough Cuts** | Live | Transcribes dialogue locally across multiple languages, flags silences and repeated retakes, and prepares captions and cut plans. |
| **Audio Beat Sync** | Live | Detects song tempo, frame-aligned beat markers, downbeats, and musical onsets for rhythmic editing. |
| **Storyboard & Shot Stills** | Live | Saves structured shot lists and generates labeled per-shot preview stills or contact sheets before full rendering. |
| **Quality Assurance** | Live | Checks rendered videos against your brand resolution and frame rate, measures audio loudness, and extracts sample review frames. |
| **Workspace Status & Async Jobs** | Live | Summarizes workspace state in `.vct/`, runs 7 long-running operations (rendering, neural voiceover synthesis, storyboarding, transcription, beat sync, research, and brand style cloning) in detached `async: true` background workers, and lets `vct_status` inspect (`get`), list (`list`), tail logs (`logs` with `tailLines`), or cancel (`cancel`) jobs by `jobId` with live PID reconciliation. |
| **Multi-Engine Video Rendering** | Live | Routes projects across FFmpeg, HyperFrames, Remotion, p5, Three.js, Blender, and the deterministic HTML template engine with safe-zone layout verification, preflight checks, BT.709 color tagging, probed FFmpeg capability propagation, automatic voiceover/caption attachment, and optional editor project draft export. |
| **Guided Production Workflows & Guardrails** | Live | Provides step-by-step creative workflows for research, brand interviews, script and voiceover production, talking-head rough cuts, motion directing, and visual QA, backed by automatic session-scoped workspace isolation, strict config validation, overwrite protection, the **Media & Asset Consent Gate**, and the **Visual/Audio-First Selection Gate**. |
| **Interactive Studio Preview Pane** | Live | Provides a 4-tab QC Studio sidebar (`Timeline`, `Review`, `Brand`, `Activity`) with a pinned frame-stepping monitor, safe-zone overlay, A/B compare, timestamped revision notes with rule promotion, inline script editing, audio waveform previews, voice profile selector, on-demand Runtime Health drawer, inline `Media & Asset Approval`, and live background updates. |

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

The **Video Creation Studio** sidecar provides live project-local workspace sync inside a compact 4-tab layout (`Timeline`, `Review`, `Brand`, `Activity`) paired with a sticky header, on-demand Runtime Health drawer, and pinned **Stage Monitor** featuring `MM:SS:FF` timecode scrubbing, frame-by-frame stepping, speed cycling, safe-zone overlays, A/B comparison, and timestamped revision notes that can be promoted into permanent editing rules:

- **`Timeline` & `Brand`:** Inspect audio waveforms, switch or audition reusable voice profiles, edit script segments inline, inspect beat markers, and review brand palettes and typography tokens.
- **`Review` & `Media & Asset Approval`:** Discovers candidate review manifests and temporary HTML comparison sheets in your workspace `.vct/` directory, rendering dark-themed inline HTML, image, audio, and video preview cards with approve/reject controls, QA frame inspection, and OS-native `Open` and `Open Preview` actions.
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
