# Changelog

All notable changes to `antigravity-plugin-video-creation-toolkit` will be documented in this file.

## [0.2.2] - 2026-12-06

### Changed
- **Higgs Audio v3 Local Voiceovers (`audio.cpp` `v0.9.7`)**: Powered local neural voiceovers and zero-shot voice cloning with **Higgs Audio v3** via `audio.cpp`, featuring automatic OS and architecture downloads for Windows, Linux, and macOS, Vulkan/Metal GPU acceleration with automatic CPU fallback, and automatic `Q8_0`/`BF16` model quantization selection based on available VRAM or system RAM.

### Fixed
- **Project-Local `.vct/` Workspace Isolation & Live Studio Sidebar**: Isolated each project's state, logs, job queue, renders, voiceovers, scripts, brand assets, and temporary files inside its own workspace `.vct/` directory so the Studio sidebar automatically tracks the active workspace and updates live with logs, jobs, scripts, brand details, audio, and video previews.
- **Studio Preview Media Playback & Job History**: Fixed sandboxed Studio audio and video playback, byte-range seeking, image lightbox previews, and job queue/render history updates, and corrected Overview summary displays for brand typography, voiceover configuration, and asset paths.
- **Zero-Shot Voice Cloning**: Enabled zero-shot voiceover synthesis when a custom reference voice clip and transcript are supplied without requiring a separately registered default voice.

## [0.2.1] - 2026-12-06

### Fixed
- **Studio Preview Header & Panel Responsiveness**: Stopped background status updates from flickering the Refresh and Run Doctor header buttons, kept other studio panels responsive while environment checks run, and stabilized header button layout and media preview lightbox cleanup.

## [0.2.0] - 2026-12-06

### Added
- **Brand-Aware Script Authoring**: Structured spoken script creation and per-segment editing with automatic word-per-minute timing, custom brand forbidden-phrase checks, visual cues, and one-step conversion to storyboard shot lists.
- **Local Neural Voiceovers & Zero-Shot Voice Cloning**: Managed local voiceover generation powered by `Audio8_TTS` supporting studio-quality (`0.6b`) and fast (`0.1b`) models, zero-shot voice cloning from a short reference audio clip and transcript, pitch-preserving speech speed adjustment, incremental segment caching, loudness normalization, automatic caption alignment, and storyboard timing synchronization.
- **Isolated Local Voiceover Runtime & Warm Worker**: Automatic isolated Python environment setup for the ONNX speech runtime, default voice registration from downloaded model weights, and a persistent warm background worker for responsive repeat synthesis with clean shutdown.
- **Automatic Voiceover & Caption Attachment**: Automatic attachment of generated voiceover tracks and aligned subtitles during local rendering across video engines.
- **Studio Script & Voiceover Preview**: Read-only script instructions and segment statuses in the auxiliary studio preview pane with inline master and segment audio playback and caption previews.

### Changed
- **Brand System Templates**: Extended guided brand interviews and all starter brand templates with script tone, pacing, and forbidden-phrase rules alongside voiceover model, runtime, speed, loudness, and voice-cloning profiles.
- **Environment Diagnostics**: Added local readiness checks and setup hints for `Audio8_TTS` model weights, isolated ONNX dependencies, PyTorch runtimes, and external voiceover server endpoints.
- **Guided Production Workflows**: Updated the master production, brand interview, and motion-directing workflows with script authoring and local voiceover checkpoints.

## [0.1.0] - 2026-12-05

### Added
- **Command-Line Installer & Uninstaller**: Global and per-workspace plugin installation and removal commands with safe link handling and package isolation.
- **Environment Doctor & Workspace Persistence**: Cross-platform local runtime detection for media, Python, browser, and 3D tools with tailored setup hints, layered workspace and user settings, and local project history.
- **Interactive Brand Design System & Style Cloning**: Guided brand interviews that build workspace design tokens, palette swatches, font and caption rules, plus visual style cloning from 1–3 reference videos.
- **YouTube Research & Script Linter**: Channel outlier scanning with full pagination, reference video downloads with contact sheets, transcript extraction, and script pacing, hook, and readability checks.
- **Multilingual Whisper Rough Cuts**: Local speech transcription across multiple languages with automated silence and repeated-take detection, subtitle export, and rough-cut timelines.
- **Audio Beat & Tempo Sync**: Local music analysis extracting tempo, downbeats, and frame-aligned onset markers for beat-locked editing.
- **Style & Engine Router with 29 Curated Presets**: Starter brand templates, film and motion style cards, and shot recipes paired with automatic engine recommendations and runtime fallback guidance.
- **Multi-Engine Local Renderer & JianYing Export**: Local rendering across FFmpeg, HyperFrames, Remotion, p5, Three.js, and Blender with short preview smoke tests, headless canvas frame capture, and optional JianYing project draft export.
- **Storyboard Verification, Visual QA & Learned Rules**: Per-shot stills, labeled contact sheets, post-render frame strips and audio loudness audits, plus persistent dated editing rules.
- **Always-On Production Rules, Guided Workflows & Lifecycle Hooks**: Six progressive production workflows (pipeline orchestration, channel research, brand setup, rough cuts, motion directing, and visual QA), always-on quality standards, startup diagnostics, session update notices, and safety guards against overwriting media or skipping storyboards.
- **Sidecar Studio Preview Pane**: Live auxiliary studio view displaying local runtime health, active brand palettes and learned rules, storyboard stills and contact sheets, beat-sync summaries, QA frame strips, and recent render history.
