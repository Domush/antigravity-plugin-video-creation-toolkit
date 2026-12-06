# Changelog

All notable changes to `antigravity-plugin-video-creation-toolkit` will be documented in this file.

## [Unreleased]

### Added
- **Interactive Studio Preview Pane**: Added a live auxiliary studio view showing local runtime health with setup hints, active brand palette swatches and learned editing rules, storyboard stills and contact sheets, beat-sync tempo summaries, quality assurance frame strips, and recent render history.
- **Guided Production Workflows, Always-On Rules & Safety Hooks**: Added six step-by-step production workflows (master pipeline orchestration, channel research, interactive brand interview, talking-head rough cuts, motion directing, and visual QA learning), always-on production standards, session startup diagnostics, mid-session change notices, and automatic protection against overwriting source media or rendering before storyboarding.
- **Style & Engine Router with Curated Presets**: Added a curated library of starter brand templates, film and motion style cards, and shot recipes paired with automatic engine recommendations and runtime fallback guidance.
- **Multi-Engine Video Rendering & Draft Export**: Added local rendering support across FFmpeg, HyperFrames, Remotion, p5, Three.js, and Blender with brand and storyboard safety gates, short smoke-test previews, headless web canvas frame capture, and optional editor project draft export.
- **Local Transcription & Rough-Cut Analysis**: Added local multilingual speech transcription with automated silence and repeated-take detection, subtitle export, and video rough-cut plans.
- **Audio Beat & Tempo Extraction**: Added local music analysis to detect tempo, downbeats, and frame-aligned onset markers for beat-synced editing.
- **Channel & Social Clip Research**: Added YouTube channel outlier scanning with full pagination support, reference clip downloads with contact sheets, and transcript extraction.
- **Storyboard Stills & Style Cloning**: Added per-shot still extraction and contact sheet previews for video, image, and web scenes, plus visual style cloning from 1–3 reference videos into workspace brand systems.

### Fixed
- **Storyboard Reliability & Text Safety**: Improved special-character handling in storyboard labels, guaranteed cleanup of temporary still artifacts, validated HTML/URL shot targets before capture, and ensured individual still extraction mode works cleanly for both videos and shot lists.
- **Installer Package Isolation**: Excluded cached Python bytecode files when installing the plugin bundle.

## [0.1.0] - 2026-12-05

### Added
- **Antigravity Plugin & Workspace Persistence**: Established the Antigravity plugin package with layered project and global settings, local workspace history, and environment diagnostics for media, Python, browser, and 3D tools.
- **Core Production Capabilities**: Added brand design system management, learned editing rule tracking, local media inspection, video and script research, storyboard saving and contact sheets, quality assurance checks, and workspace status reporting.
- **Command-Line Installer & Uninstaller**: Added global and per-project installation and removal commands with safe link handling and automatic cleanup of legacy install directories.
- **Automated Release & Testing Pipeline**: Configured automated testing and tag-driven package publishing and release notes generation.
