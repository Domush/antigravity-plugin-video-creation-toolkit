# Changelog

All notable changes to `antigravity-plugin-video-creation-toolkit` will be documented in this file.

## [0.1.0] - 2026-12-05

### Added
- **Command-Line Installer & Uninstaller**: Global and per-workspace plugin installation and removal commands with safe link handling and package isolation.
- **Environment Doctor & Workspace Persistence**: Cross-platform local runtime detection for media, Python, browser, and 3D tools with tailored setup hints, layered workspace and user settings, and local project history.
- **Interactive Brand Design System & Style Cloning**: Guided brand interviews that build workspace design tokens, palette swatches, font and caption rules, script tone and pacing targets, voiceover model and cloning profiles, plus visual style cloning from 1–3 reference videos.
- **Brand-Aware Script Authoring**: Structured spoken script creation and per-segment editing with automatic word-per-minute timing, custom forbidden-phrase checks, visual cues, and one-step conversion to storyboard shot lists.
- **Local Neural Voiceovers & Zero-Shot Voice Cloning**: Managed local voiceover generation supporting studio-quality (`0.6b`) and fast (`0.1b`) models, zero-shot voice cloning from a short reference audio clip and transcript, incremental segment caching, loudness normalization, automatic caption alignment, and storyboard timing synchronization.
- **YouTube Research & Script Linter**: Channel outlier scanning with full pagination, reference video downloads with contact sheets, transcript extraction, and script pacing, hook, and readability checks.
- **Multilingual Whisper Rough Cuts**: Local speech transcription across multiple languages with automated silence and repeated-take detection, subtitle export, and rough-cut timelines.
- **Audio Beat & Tempo Sync**: Local music analysis extracting tempo, downbeats, and frame-aligned onset markers for beat-locked editing.
- **Style & Engine Router with 29 Curated Presets**: Starter brand templates, film and motion style cards, and shot recipes paired with automatic engine recommendations and runtime fallback guidance.
- **Multi-Engine Local Renderer & JianYing Export**: Local rendering across FFmpeg, HyperFrames, Remotion, p5, Three.js, and Blender with short preview smoke tests, headless canvas frame capture, automatic voiceover and caption attachment, and optional JianYing project draft export.
- **Storyboard Verification, Visual QA & Learned Rules**: Per-shot stills, labeled contact sheets, post-render frame strips and audio loudness audits, plus persistent dated editing rules.
- **Always-On Production Rules, Guided Workflows & Lifecycle Hooks**: Six progressive production workflows (pipeline orchestration, channel research, brand setup, rough cuts, motion directing, and visual QA), always-on quality standards, startup diagnostics, session update notices, and safety guards against overwriting media or skipping storyboards.
- **Sidecar Studio Preview Pane**: Live auxiliary studio view displaying local runtime health, active brand palettes and learned rules, script instructions and segment statuses with inline voiceover and caption playback, storyboard stills and contact sheets, beat-sync summaries, QA frame strips, and recent render history.
