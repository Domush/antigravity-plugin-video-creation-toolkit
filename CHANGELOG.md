# Changelog

All notable changes to `antigravity-plugin-video-creation-toolkit` will be documented in this file.

## [4.2.1] - 2026-12-29

### Fixed
- Allow mocked `binaryRunner` calls in `executeRenderPlan` to proceed when host FFmpeg is absent (fixes FFmpeg-less CI runners).

## [4.2.0] - 2026-12-29

### Added
- **Native `whisper.cpp` Vulkan/Metal/CPU Backend with Per-Segment DTW Alignment:** Added `lib/whisper-cpp.js` and `lib/whisper-cpp-installer.js` for cross-platform local transcription with automatic Vulkan/Metal GPU or CPU acceleration (~21× realtime on AMD RX 6900 XT Vulkan), per-segment DTW alignment (`-nfa -dtw -sow -sns`), and zero-duration token filtering for frame-accurate caption sync.
- **Hardware-Aware Auto-Best Whisper Model Selector:** Added `lib/whisper-model-selector.js` to select the optimal Whisper model automatically across CUDA, Metal, ROCm, Vulkan, and workstation CPU `turbo` tiers.
- **Per-Segment Timing-Coverage Gate & Automatic Repair:** Added `lib/caption-timing-coverage.js` to detect missing or collapsed per-segment word timings and repair coverage automatically before rendering.
- **Deterministic Humanized Breath Pauses:** Added `computeHumanPauseMs` to insert natural, deterministic inter-segment pauses tailored to punctuation and pacing.
- **Audio-Only TTS Text Normalizer:** Added `lib/tts-text-normalizer.js` to normalize spoken text for synthesis only (including sentence-start lowercasing with the `"Polish"` homograph fix and grammar-only comma trimming) while keeping canonical display captions untouched.
- **Automatic Narration Auto-Chunking:** Added `lib/tts-chunker.js` to split long voiceover segments cleanly at sentence, clause, or word boundaries with chained voice references, silence-padded concatenation, and isolated temporary directories so long segments synthesize reliably without truncation.
- **Canonical Caption Projection & Parity Verification:** Added `reprojectCanonicalCaptions`, `resolveCanonicalDisplayText`, and `verifyCanonicalCaptionParity` in `lib/caption-projection.js` to keep displayed captions aligned with canonical script text and catch mismatches early.
- **Profile-Driven Production & Publish Gates:** Added `lib/production-gate.js` and integrated it with `lib/tools-pipeline.js` and `lib/tools-publish.js` to validate script, caption parity, and branding/publishing rules against the active creative profile before rendering and publishing.
- **Progress-Aware Subprocess Runner & Launcher:** Extracted `lib/exec-progress.js` (re-exported from `lib/cli.js` and `lib/index.js`) with idle-stall detection that resets on active output, clean child termination on abort or timeout, and direct `process.execPath` launching for local HyperFrames scripts on Windows and POSIX.

### Changed
- **Duration-Scaled Render Timeouts:** Scaled render ceiling timeouts automatically by composition duration while keeping progress-aware stall watchdogs active for long-form renders.

### Fixed
- **Conda FFmpeg Avoidance:** Prioritized full `libx264`-capable FFmpeg builds ahead of conda-bundled binaries in `lib/ffmpeg-resolver.js` and propagated resolved `FFMPEG_PATH` / `FFPROBE_PATH` environment variables to child processes.
- **Strict Path-Containment Validation:** Hardened `resolveNodeScriptBinary` in `lib/exec-progress.js` to reject invalid types, empty values, null bytes, absolute/drive/UNC paths, `..` traversal segments, and symlink escapes outside `node_modules`.

## [4.1.1] - 2026-12-28

### Added
- **Fast FFmpeg Caption & Audio-Only Patch Mode:** Added `lib/caption-patch.js`, `lib/caption-ass.js`, `tools/node/vct_cli_captions.mjs`, and the `vct patch-captions` CLI subcommand (with SDK exports in `lib/index.js`). Supports zero-re-encode `-c:v copy` audio-only swaps on any rendered MP4 and resolution-scaled ASS subtitle burn-in with per-word active highlighting, zero underlines, override-tag escaping, and Windows quote-safe path escaping (use clean base MP4s without prior burned-in captions for caption replacement).

### Fixed
- **Raw-Overwrite Collision Guard:** Tightened `lib/caption-realign.js:447` so `--out-srt` can never overwrite top-level `words.json`, even when falling back from missing `transcripts/words.json`.

## [4.1.0] - 2026-12-28

### Added
- **Script-to-Whisper DP Caption Alignment in Synthesis:** Wired exact canonical script-to-Whisper dynamic-programming caption alignment directly into `vct_audio` voiceover synthesis, preserving raw Whisper outputs under `voiceover/transcripts/` while writing canonical `voiceover/words.json` and `voiceover/captions.srt` with multi-segment `"dot"` / `"point"` semantic version collapse and `initialPrompt` guidance.
- **`realign-captions` CLI & Exported Helpers:** Added a reusable `realign-captions` CLI subcommand in `tools/node/vct_cli.mjs` (`--voiceover-dir`, optional `--script`, `--manifest`, `--raw-words`, `--out-words`, `--out-srt`) alongside exported caption-realignment helpers in `lib/caption-realign.js`.
- **Expanded Technical Pronunciation Dictionary (349 Entries):** Expanded `presets/pronunciation-tech.json` to 349 entries covering `FFmpeg`/`ffmpeg`, `AGY`/`agy`, `npm`, video/audio codecs, ML/audio/video terms, network protocols, CLI/infrastructure/database tools, and developer apps.

### Changed
- **`"dot"` Version Pronunciation:** Spoken version strings now pronounce separators as `"dot"` while decimal scores continue to pronounce `"point"`.

### Fixed
- **Literal Replacement & Atomic Validation Hardening:** Hardened pronunciation hint replacement to be `$`-safe for literal text and enforced atomic writes and fail-fast validation across caption realignment and voiceover helpers.

## [4.0.1] - 2026-12-27

### Fixed
- **Duration-Scaled Render Timeouts:** Scaled `executeRenderPlan` timeouts by composition duration (with optional `config.renderTimeoutMs` override) so long-form 1080p renders no longer hit the 300-second default timeout.
- **Higgs Audio v3 Chunking & EOC Diagnostics:** Populated safe default `text_chunk_size` (`180`) and `max_tokens` (`4096`) options on Higgs Audio v3 synthesis requests, added `isMaxTokensEocError` classification, and surfaced actionable word-count diagnostics when a chunk hits `max_tokens` before EOC.
- **UTF-8 BOM Resilience in Strict JSON Readers:** Stripped optional leading UTF-8 BOM (`\uFEFF`) in `readJsonObject` and `readJsonObjectStrict` so PowerShell-saved JSON files do not break script authoring or metadata drafting.

## [4.0.0] - 2026-12-27

### Breaking Changes
- **Consolidated MCP Tool Surface (19 → 10):** Streamlined the toolkit from 19 individual MCP tools down to 10 domain-aligned tools with **no legacy alias tools**, reducing per-turn schema overhead while keeping all SDK capabilities and production workflows intact:
  - **System & Jobs:** Diagnostics and background job tracking merged into a single system tool (`doctor`, `job_get`, `job_list`, `job_logs`, `job_cancel`).
  - **Brand & Learned Rules:** Editing rule management (`rule_add`, `rule_list`, `rule_update`, `rule_remove`, `rule_audit`, `rule_dedup`) merged into the brand tool.
  - **Script & Timeline:** Timeline resolution, word alignment, and caption chunking (`timeline_resolve`, `align_words`, `caption_chunks`) merged into the script tool.
  - **Unified Audio Hub:** Voiceover synthesis, voice library management, speech transcription, beat sync, audio mastering, and procedural SFX generation merged into a single audio tool.
  - **Storyboard, Routing & Thumbnails:** Engine routing, preset browsing, HyperFrames registry search/install, and thumbnail frame scoring merged into the storyboard tool.
  - **QA & Media Inspection:** Media probing and preflight checks (`probe`, `qa`, `preflight`) merged into the QA tool.
  - **Unchanged Dedicated Tools:** Library, research, rendering, and YouTube publishing remain dedicated tools.
- **Background-Capable Tools (7):** Brand style cloning, research downloads, audio operations, storyboard/registry/thumbnail tasks, media QA, rendering, and publishing all support detached background execution polled through the unified system tool.

## [3.4.0] - 2026-12-27

### Added
- **YouTube Publishing & OAuth2:** Added direct YouTube publishing with race-safe upload ordering (private upload, processing wait, thumbnail check, playlist assignment, and final privacy or schedule), automatic metadata and chapter drafting, chunked live status sync with dry-run support, and a loopback OAuth2 helper with secret scrubbing.
- **Learned Rule Auditing & Deduplication:** Audit saved editing rules for duplicates, overlaps, and contradictions (ignoring quoted, parenthetical, or negated language examples) and deduplicate rules with explicit confirmation.
- **Three New Built-In Offline Themes:** Added `editorial-midnight`, `warm-paper`, and `terminal-slate`, bringing the built-in offline theme collection to 5.
- **Pluggable TTS Providers & Scoped Governance:** Added a pluggable text-to-speech provider registry with provider-scoped voice caching, scoped forbidden phrases, optional `branding` and `publishing` profile sections, optional per-video media review mode, clean workspace profile reset, and opt-in cloned medium matching.
- **Production Hardening:** Added automatic `libx264`-capable FFmpeg discovery with actionable setup hints, animated WebP-to-PNG poster conversion, SSRF-safe media fetching with dimension validation, smart GPU error detection with automatic CPU fallback retry, safe single-pass HTML entity decoding, atomic symlink-safe file operations, layered technical pronunciation hints with version-safe decimal rules, canonical-to-Whisper dynamic-programming caption alignment, pre-voice editorial quality and anti-duplication checks, SHA-256-verified offline font and vendor bundling, opt-in decoupled Frame-0 cover overlays, and stricter router guards.
- **Studio Backend Helpers:** Added backend helpers for publish drafting and learned-rule auditing in **Video Creation Studio**.

## [3.3.0] - 2026-12-27

### Added
- **Audio Mastering, SFX, Thumbnails, Timeline & Voice Library Tools:** Exposed audio mastering, procedural tactile SFX pack generation, smart thumbnail frame scoring, frame-accurate timeline and caption resolution, and global voice profile library management directly as toolkit tools (18 tools, 11 background-capable at this release).
- **Upgraded Media QA & Async Routing:** Upgraded media quality checks to EBU R128 integrated loudness, true peak, BT.709 color space, and duration bounds with preflight mode and background execution support, alongside async background execution for routing and registry CLI operations.
- **Render Preflight, Shot Patching & Library Sync:** Added preflight checks, storyboard staleness warnings, and optional audio mastering flags to rendering, plus single-shot patching and disk-to-database library synchronization.

### Changed
- **Unified Validation & Configurable Defaults:** Unified resolution validation, externalized default jargon terms into a configurable preset, and expanded public SDK exports.

## [3.2.1] - 2026-12-27

### Fixed
- **Studio Header Layout on Side-Pane Widths:** Improved the **Video Creation Studio** header layout so the project name, version, engine, and sync status stay cleanly aligned on side-pane widths, with the series and video switcher wrapping to its own row when space is tight.

## [3.2.0] - 2026-12-25

### Added
- **Inline Learned Rule Editing, Copy & Removal:** Edit saved editing rule text, category, and timestamp references inline inside **Video Creation Studio → Brand → Learned Editing Rules**, copy rules cleanly, and remove rules with inline confirmation—automatically keeping workspace and series rule Markdown files synchronized.
- **Learned Rule Updates:** Update existing global, workspace, or series editing rules in place while preserving unchanged fields and recording modification timestamps.

### Fixed
- **Reliable Studio Copy Controls:** Unified clipboard handling across **Video Creation Studio** so copying learned rules, revision patch prompts, job output paths, and theme color swatches works reliably inside embedded sidebar views and standalone browsers, with selectable fallback text if clipboard access is blocked.

## [3.1.1] - 2026-12-25

### Changed
- **Adaptive Studio Theme Support:** **Video Creation Studio** automatically follows your Antigravity light, dark, and high-contrast theme settings with accessible text contrast and adaptive preview cards across all tabs and approval views.

### Fixed
- **Custom Brand Color Preservation on Profile Upgrades:** Automatic workspace profile upgrades preserve custom brand color tokens, fonts, safe zones, dimensions, and duration limits alongside standard palette colors so existing brand styles migrate intact.

## [3.1.0] - 2026-12-25

### Added
- **Multi-Video & Series Library:** Organize workspaces into multiple series and videos. Series can inherit settings from a parent series and carry sparse 4-axis brand overrides over the workspace base profile, letting format cuts (such as vertical Shorts from horizontal reviews) and distinct visual styles coexist cleanly in one workspace.
- **Per-Video Brand Overrides & 3-Way Studio Scope Pill:** Customize any 4-axis setting for an individual video without altering its parent series or workspace defaults. **Video Creation Studio → Brand** now includes a 3-way **Workspace Base | Series | This Video** scope pill with `Inherited` / `Overridden` badges and one-click override reset.
- **Companion Cuts (**Spawn Cut**):** Spawn a derivative video cut directly from an existing video, linking lineage and referencing the original footage and transcript without duplicating large media files. Optionally copy the draft script and storyboard as an independent starting point.
- **Series-Scoped Learned Rules:** Save and promote editing rules to **Global**, **Workspace**, or **This Series** inside **Video Creation Studio → Review** and through learned-rule tools, merging rules automatically from global through workspace and parent series down to the active series.
- **Studio Series / Video Switcher & Activity Job Tags:** Switch active series and videos directly from the **Video Creation Studio** top header, reassign videos safely across series when no jobs are running, and track concurrent background jobs per video with series and video tags in the **Activity** panel.

### Changed
- **Automatic Library Migration:** Existing single-video workspaces migrate atomically into the nested library layout (`default` series and `default` video) while keeping shared workspace profiles and assets at the root.

## [3.0.0] - 2026-12-25

### Added
- **5-Axis Creative Profile Architecture:** Organized project styling into five independent axes—**Format** (6 aspect/frame-rate/loudness formats), **Theme** (colors, typography, captions, and surfaces), **Medium & Motion** (25 rendering and motion presets), **Voice & Editorial** (6 language, audience, script, voiceover, pacing, and SFX presets), and **Shot Recipes** (15 reusable per-scene layouts)—paired with 6 one-click **Starter Bundles** so any axis can be swapped cleanly without duplicating settings.
- **Interactive Studio Visual Configurator (`Brand` Tab):** Turned the **Video Creation Studio** `Brand` tab into a live visual configurator featuring a pinned intersection preview (aspect ratio, safe zones, palette, fonts, runtime badge, and caption preview) and 6 dedicated sub-tabs (`Bundles`, `Format`, `Theme`, `Medium & Motion`, `Voice & Editorial`, `Shot Recipes`) with a single-step Studio handoff from chat.
- **Native `FRAME.md` & `awesome-design-md` Theme Auto-Install with Font Audit:** Discover and install HyperFrames `frame-presets`, VoltAgent `awesome-design-md` themes, or local `FRAME.md` / `DESIGN.md` files directly into your workspace with safety validation, caching, and automatic font auditing (offering on-demand font downloads, bundled-font mapping, or exact font names).
- **Expanded 25-Preset Medium & Motion Catalog:** Added 11 new motion and rendering mediums—including vector character animation, WebGPU liquid-glass UI (with automatic compatibility warnings and fallback guidance), animated data atlases, cinematic code morphs, paper collage cutouts, tactile stop-motion, blueprint vector draw-ons, atmospheric shader transitions, dedicated talking-head framing, 3D product turntables, and beat-locked montages.
- **Per-Axis YouTube Research & Selective Style Cloning:** Reference-video analysis and style cloning now extract structured insights per axis (Format, Theme palette, Medium & Motion hints, and Editorial pacing), letting you adopt only selected axes from a reference clip while keeping the rest of your creative profile intact.
- **Live-Editable HyperFrames Brand Variables:** Export active Theme colors, caption highlights, and font choices into starter HyperFrames compositions so colors and typography remain editable directly in HyperFrames Studio.

### Changed
- **Automatic Workspace Profile Upgrade:** Earlier workspace profiles automatically upgrade to the 5-axis creative profile format on load.

## [2.1.0] - 2026-12-23

### Added
- **HyperFrames Block & Component Registry Integration:** Search and install over 400 ready-made HyperFrames video blocks and effect components—including transitions, overlays, lower thirds, kinetic titles, captions, charts, maps, and 3D scenes—directly into your project workspace through guided video routing or the command-line tool, with variable customization and explicit opt-in support for on-device semantic search.

## [2.0.0] - 2026-12-14

### Changed
- **User-First Creative Control & Streamlined Production Standards:** Organized the toolkit's production guidelines and guided workflows around user direction—supporting full customization of visual style, audio levels, voiceover speed, pacing, and video length across both horizontal and vertical formats.
- **Custom Target Audiences & Multilingual Script Authoring:** Expanded brand profiles, script authoring, and speech alignment to support any custom audience alongside the four starter profiles, with language-aware word and sentence timing across Latin and non-Latin scripts and natural, grammatical script checks without rigid word-count or phrasing constraints.

## [1.1.1] - 2026-12-13

### Fixed
- **Studio Inline Script Editing (`Save (mark stale)`):** Aligned storyboard timeline scenes with their matching script segments so saving edited narration in Video Creation Studio updates the intended segment and marks it stale, while blocking empty edits and displaying clear error details.

## [1.1.0] - 2026-12-13

### Added
- **Interactive Target Audience Profiles:** Brand onboarding, script authoring, script checks, and Studio overview cards now prompt for and track your intended viewer depth (**General Public**, **End-Users** by default, **Technical**, or **Experts**), automatically checking non-technical scripts for dense jargon and acronyms so spoken narration and on-screen graphics stay clear and approachable.

## [1.0.0] - 2026-12-13

### Changed
- **Focused Three-Engine Architecture (`HyperFrames`, `FFmpeg`, `Blender`):** Standardized all video routing, curated style/shot presets, brand templates, runtime diagnostics, and Studio sidebar controls around **HyperFrames** for HTML/CSS/SVG/GSAP/Canvas motion graphics, **FFmpeg** for rough cuts and broadcast audio/video processing, and **Blender** for offline 3D CGI scenes.
- **Zero-Intrusion Sessions & Explicit Workspace Initialization:** Removed pre-session and mid-session prompt injection hooks so unrelated Antigravity chats stay completely clean, and ensured `.vct/` directories and workspace databases are only created once a project explicitly starts or saves video production artifacts.
- **Streamlined Studio Sidebar & Presets:** Updated the Studio runtime health panel, Brand overview specs, and all 35 brand, style, and shot presets around HyperFrames, FFmpeg, and Blender workflows.

### Fixed
- **Stage Monitor Continuous Video Playback & A/B Compare:** Switched Sidecar audio and video loading to bounded chunked range requests with `Vary: Range` cache isolation and automatic stream-stall recovery, eliminated duplicate A/B candidates for repeated renders of the same file, and sequenced timestamp seeking before playback resumption when toggling A/B Compare.

## [0.4.3] - 2026-12-13

### Changed
- **Faster Deterministic Canvas Rendering:** Switched browser frame capture for deterministic HTML canvas rendering to high-quality JPEG by default while preserving targeted PNG verification on quality-assurance sample frames, dramatically reducing full-length video render times.

### Added
- **Workspace Store & Storyboard Integration Exports:** Exposed workspace storage and storyboard persistence helpers through the toolkit package entry point for external studio-synced production pipelines.

## [0.4.2] - 2026-12-12

### Fixed
- **Voiceover Server Shutdown Event-Loop Stability:** Kept the graceful shutdown escalation timer referenced while awaiting server stop so mocked and background daemon terminations reliably complete instead of allowing Node.js to exit early with a pending Promise.

## [0.4.1] - 2026-12-12

### Fixed
- **Cross-Platform Hardware Probe Path Handling:** Used platform-explicit Windows and Linux path formatting when probing Windows Vulkan drivers and Linux GPU memory entries so hardware detection and cross-platform tests pass consistently regardless of host OS.

## [0.4.0] - 2026-12-12

### Added
- **Headless CLI & Reusable Node SDK:** Exposed a standalone command-line tool (`vct`) and programmatic Node package entry point covering script quality checks, timeline resolution, broadcast audio mastering, deterministic HTML template rendering, media QA verification, tactile sound-effect generation, reusable voice profile management, preflight validation, audio waveform extraction, and smart cover thumbnail selection.
- **Deterministic Template Rendering & Layout Verification:** Promoted the HTML canvas template engine to a first-class render target with direct video frame piping, injected episode data payloads, safe-zone overlay validation (`shorts`, `reels`, or custom margins), clipped/overlapping layout checks, web animation scrubbing, and BT.709 web/mobile color tagging.
- **Broadcast Two-Pass Audio Mastering & Tactile SFX Pack:** Added automated voice polish, sidechain-ducked background music, timestamped sound-effect mixing, two-pass linear loudness normalization, silence-trimmed segment concatenation, and a built-in generator for 9 clean procedural UI/telemetry sound effects.
- **Reusable Global Voice Library & Technical Lexicon:** Added 6 curated voice archetypes stored globally for cross-project consistency, interactive auditioning, boundary-safe technical pronunciation hints, and improved speech alignment with optional VAD bypass and initial prompt guidance.
- **Anti-Slop Craft & Developer Presets:** Added anti-cliché narration linting, a new `Developer Technical` brand template, `Editorial Dark UI`, `Dev Editorial Telemetry`, and `Print Paper Essay` visual styles, plus `Annotated Terminal`, `Score Verdict Dial`, and `Changelog Diff` shot recipes while tuning pacing and motion curves for crisp developer content.
- **Preflight & Smart Thumbnail Extraction:** Added pre-render checks for missing assets, stale voiceover segments, Shorts duration budgets, and missing fonts, alongside automated sharpest-frame cover image extraction.

### Changed
- **Studio Preview Pane 4-Tab QC Workspace:** Redesigned the Studio sidecar around a compact top header, on-demand Runtime Health drawer, pinned video QC monitor (`MM:SS:FF` readout, frame stepping, playback speed toggle, safe-zone grid overlay, A/B compare, and timestamped revision notes), and 4 focused tabs (`Timeline`, `Review`, `Brand`, `Activity`) backed by live SSE updates, adaptive fallback polling, inline segment editing, waveform visualizations, voice selection, and approve/reject review actions.

## [0.3.1] - 2026-12-07

### Fixed
- **Studio Sidebar Config & Workspace Resilience:** Prevented malformed configuration files, missing `.vct/` directories, or concurrent workspace switches from breaking Studio sidebar loading, while surfacing actionable config warnings directly in Runtime Health.
- **Working `Open` & `Open Preview` Buttons:** Fixed `Open Preview` and job log `Open` buttons inside the Antigravity sidebar so approved media files and HTML comparison sheets open reliably in the system viewer or default browser.
- **Inline HTML Preview & `Media & Asset Approval`:** Fixed inline HTML preview rendering (displaying relative images and audio inside dark-themed preview cards instead of blank white frames) and expanded `media-review.json` candidate discovery.
- **Automatic Video Preview Refresh:** Fixed `Latest Rendered Video` staying pinned to a previously played clip so newer renders and smoke tests appear automatically.

## [0.3.0] - 2026-12-07

### Added
- **Detached Async Job Worker & Upgraded `vct_status`**: Added a detached background worker (`lib/job-worker.js`) and `async: true` support across 7 long-running tools (video rendering, neural voiceover synthesis, storyboard generation, speech transcription, beat sync, media research, and brand style cloning) for non-blocking sleep/wake workflows, paired with `vct_status` `get`/`list`/`logs`/`cancel` actions, `tailLines` log tailing, and live PID reconciliation (`lib/store-jobs.js`, `lib/tools-research.js`, `lib/format-status.js`).
- **Studio `Media & Asset Approval` & Disk Render Discovery**: Added `.vct/renders/` disk discovery and job metadata merging (`lib/studio-renders.js`), `.vct/media-review.json` / `.vct/previews/*.html` candidate review aggregation (`lib/studio-review.js`), and the `Media & Asset Approval` panel (`sidecars/studio/media-review-view.js`).
- **Ephemeral Browser Capture Server & Aspect-Aware Contact Sheets**: Added an ephemeral `127.0.0.1` static HTTP server with path-traversal containment and fail-fast console, network, and blank-PNG checks (`tools/node/browser_http.mjs`, `tools/node/browser_capture.mjs`, `tools/node/canvas_render.mjs`), plus aspect-aware framing in `tools/node/contact_sheet.mjs`.
- **Media & Asset Consent and Visual/Audio-First Selection Gates**: Added the **Media & Asset Consent Gate** and **Visual/Audio-First Interactive Selection Gate** to `rules/AGENTS.md` and `skills/*/SKILL.md` so candidate assets and creative selections are previewed and explicitly approved before use.

### Changed
- **Studio Sidebar Streaming & 11 Collapsible Sections**: Added HTTP `206` byte-range streaming (`lib/studio-http.js`, `sidecars/studio/server.mjs`, `sidecars/studio/handlers.mjs`), chunked `blob:` `sidecars/studio/media-loader.js` with an LRU cache and `&v=<mtimeMs>-<sizeBytes>` cache-busters (`lib/studio-media.js`), and 11 separated collapsed-by-default sections with persisted expand/collapse state (`sidecars/studio/sections.js`, `sidecars/studio/index.html`).
- **FFmpeg Capability Discovery & Embedded Media Guards**: Added `libx264`/`aac`/`subtitles` capability-probed FFmpeg discovery and `HYPERFRAMES_FFMPEG_PATH` / `FFMPEG_PATH` / `FFPROBE_PATH` child environment propagation (`lib/doctor-ffmpeg.js`, `lib/media.js`, `lib/render-adapters.js`), embedded audio/caption guards (`lib/render-voiceover.js`, `lib/render-resolution.js`), and `pauseAfterMs` storyboard duration parity across scripts, voiceovers, and storyboards.
- **Strict Config Validation & Session-Scoped Workspace Isolation**: Enforced fail-fast JSON parsing for `vct.json`, `manifest.json`, scripts, storyboards, and brand files (`lib/config.js`, `readJsonObjectStrict`) and session-scoped active workspace isolation (`hooks/hook-utils.js`).

### Fixed
- **Higgs Audio v3 Download Resume & Vulkan Fallback**: Added HTTP `Range` (`206`) `.part` download resumption and 20s stall detection with retries (`lib/tts-download.js`), plus automatic `vulkan -> cpu` startup fallback (`lib/tts-daemon.js`, `lib/tts-installer.js`).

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
