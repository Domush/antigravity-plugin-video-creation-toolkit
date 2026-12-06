# Video Creation Toolkit — Coherent Architecture & Build-Out Plan

**Date:** 2026-12-05  
**Plugin ID:** `video-creation-toolkit` (`antigravity-plugin-video-creation-toolkit`)  
**MCP Server Key:** `mcpServers.vct` (`vct_*` tools)  
**Status:** Phases 0–6 Complete (`plugin.json`, CLI, `mcpServers.vct`, `config.js`, `store.js`, `doctor.js`, `research.js`, `media.js`, `presets/`, `presets.js`, `router.js`, `render-adapters.js`, `jianying.js`, `studio-state.js`, modularized `tools*.js`, `format*.js`, `tools/python/*`, `tools/node/*`, `rules/AGENTS.md`, 6 `skills/*/SKILL.md`, `hooks.json`, `hooks/*.js`, `sidecars/studio/*`, and test suites) → Phase 7 Verification & Release Readiness Below

---

## 1. Goal & Coherent Design Philosophy

Unify the workflows, skills, and open-source engines highlighted across the four reference videos into a single, local-first, zero-subscription **Google Antigravity App** plugin:

1. **Mo.D (`dfGifpSSCfM`):** Interactive brand design system (`mattpocock/skills` `grill-me`), 3-video frame-by-frame style cloning, YouTube research (`Mohcen56/ytb-research-skills`), code-driven editing with `heygen-com/hyperframes` + `Mohcen56/ytb-edit-kit`, storyboard-first verification, and self-learning dated edit rules.
2. **Jad M.H (`S5Y3Hp2P740`):** Zero-cost local execution pipeline (FFmpeg, Python, renderer, local speech model), strict guardrail recipes so any model produces consistent edits, preset modes (Talking-Head V1, Screen-Share, Short-Form), subject cut-out overlays, short-clip smoke testing, and timestamped revision notes.
3. **Nafay 3D (`45g-Kzrznsg`):** Multilingual local Whisper speech transcription (English, Hindi, Urdu, etc.), automated silence/retake/mistake cutting from transcript boundaries, and selectable motion graphics style libraries.
4. **Matt Penny (`aD9X6Lc3dVk`):** Intelligent skill/engine router instead of generic "AI slop", combining:
   - `lemomo-ai/lemo-opuscar` (99 film style recipes + custom `STYLE.md` authoring)
   - `Vincentwei1021/video-shotcraft` (124 shot recipe cards / 150 Remotion motion presets, Motion Workbench, JianYing/CapCut draft export)
   - `JohnHeibel/ClaudeAnimationBase` (`p5.js` + `p5.brush` hand-painted 2D character animation, emotion sheets, headless Chrome `render.mjs`)
   - `patch-gg/pixelfx` (244 procedural pixel-art VFX & sprite-sheet animations)
   - `mrdoob/three.js` + `pmndrs/react-three-rapier` + `pmndrs/react-postprocessing` (3D scenes, rigid-body physics explainers, bloom/DOF/grain/glitch post-FX)
   - `ahujasid/mcp-for-blender` (headless/MCP 3D CGI scenes, exploded product views, scale comparisons, camera fly-throughs)
   - `yihui-dev/awesome-opus5-5-videos` & `joeseesun/opus-video-prompts` (curated motion-graphics pattern & prompt packs)
   - `librosa/librosa` (audio tempo, beat, and onset extraction for beat-locked editing)

Instead of shipping 11 disconnected skills that fight over overlapping responsibilities, **Video Creation Toolkit** organizes everything into one coherent **6-Stage Production Pipeline** backed by shared workspace state (`.vct/`), a compact `vct_*` MCP tool suite (`mcpServers.vct`), progressive-disclosure `skills/`, always-on `rules/AGENTS.md`, lifecycle `hooks/`, and an interactive `sidecars/studio/` auxiliary pane.

---

## 2. Target Plugin Directory Layout (Full Build-Out)

```text
antigravity-plugin-video-creation-toolkit/
├── .artifacts/
│   └── 2026-12-05_video-creation-toolkit-build-plan.md
├── .github/workflows/
│   └── publish.yml
├── assets/
│   └── icon.svg
├── hooks/
│   ├── session-start.js           # Detects local runtimes (ffmpeg, python, whisper, node, chrome, blender) & active brand config
│   ├── pre-tool-use.js            # Guardrails: warns/blocks renders before brand/storyboard gate or unsafe overwrites
│   └── pre-invocation.js          # Surfaces mid-session brand/render queue changes
├── lib/
│   ├── cli.js                     # [DONE] Global/workspace installer & uninstaller
│   ├── config.js                  # Layered config (~/.vct/config.json < .agents/vct.json < env)
│   ├── store.js                   # SQLite (node:sqlite) store: projects, brand rules, render jobs, learned feedback
│   ├── doctor.js                  # Cross-platform binary/package probe (ffmpeg, ffprobe, python, whisper, librosa, chrome, blender)
│   ├── router.js                  # Style & engine selector (HyperFrames vs Remotion vs p5 vs Three.js vs Blender vs FFmpeg)
│   ├── format.js                  # Clean Markdown tool response formatters
│   └── tools.js                   # Implementation of all vct_* MCP tools
├── presets/
│   ├── styles/                    # Curated style recipe cards (inspired by lemo-opuscar, opus-video-prompts, pixelfx)
│   ├── shots/                     # Reusable shot templates & motion presets (inspired by video-shotcraft & ytb-edit-kit)
│   └── brand-templates/           # Starter brand design system schemas (neutral, creator, tech-promo, documentary)
├── rules/
│   └── AGENTS.md                  # Always-on video production laws (brand-first, storyboard gate, timestamped notes, zero slop)
├── sidecars/
│   └── studio/
│       ├── sidecar.json           # SIDECAR_UI_ENTRYPOINT_AUX_PANE
│       ├── server.mjs             # sidecar_sdk + standalone HTTP fallback
│       └── index.html             # Storyboard grid, brand tokens, render queue, learned rules & runtime health UI
├── skills/
│   ├── video-creation-toolkit/    # Master orchestrator & engine router skill
│   ├── yt-research/               # Channel outlier scans, video/reel contact sheets, transcripts, hook & script check
│   ├── brand-griller/             # Interactive choice interview + 3-video style cloner -> brand-design-system.json
│   ├── talking-head-cut/          # Local Whisper rough cut, silence/retake removal, captions & subject cut-out
│   ├── motion-director/           # Engine/style router (HyperFrames, Remotion ShotCraft, Lemo, p5.brush, Three.js/Rapier, Blender, PixelFX)
│   └── visual-qa-learner/         # Pre-render storyboard contact sheets, frame/audio audit & dated rule persistence
├── tools/
│   ├── python/
│   │   ├── requirements.txt       # faster-whisper, librosa, yt-dlp, opencv-python-headless, pillow, numpy
│   │   ├── yt_research.py         # Transcript, channel outlier & contact-sheet frame extraction
│   │   ├── whisper_cut.py         # Word-level transcription + silence/retake cut list generator
│   │   └── beat_sync.py           # librosa BPM, beat grid & onset timestamp JSON extractor
│   └── node/
│       ├── contact_sheet.mjs      # FFmpeg / Playwright per-shot still & contact-sheet generator
│       └── style_probe.mjs        # Reference video frame & pacing cadence analyzer
├── tests/
│   ├── test_cli.js                # [DONE]
│   ├── test_config.js
│   ├── test_store.js
│   ├── test_doctor.js
│   ├── test_router.js
│   ├── test_hooks.js
│   └── test_mcp.js
├── AGENTS.md                      # [DONE]
├── CHANGELOG.md                   # [DONE]
├── hooks.json                     # Registers SessionStart, PreToolUse, PreInvocation
├── LICENSE                        # [DONE]
├── mcp_config.json                # Registers mcpServers.vct -> node ./server.js
├── package.json                   # [DONE]
├── plugin.json                    # [DONE]
├── README.md                      # [DONE]
└── server.js                      # [FRAMED] CLI entry + Phase 2 stdio JSON-RPC 2.0 MCP server
```

---

## 3. Detailed Build-Out Phases

### Phase 1 — Core Configuration, SQLite Store & Environment Doctor
**Objective:** Establish zero-dependency Node.js state management (`node:sqlite`), layered config, and cross-platform dependency diagnostics.

1. **`lib/config.js`**:
   - Layered precedence: built-in defaults < `~/.vct/vct.json` < `<project>/.agents/vct.json` < `VCT_*` environment variables.
   - Settings: `defaultResolution` (`1920x1080`), `defaultFps` (`30` / `60`), `verticalAspect` (`1080x1920`), `whisperModel` (`base` / `small`), `pythonPath`, `ffmpegPath`, `chromePath`, `blenderPath`, `requireBrandSystem` (`true`), `requireStoryboardGate` (`true`), `smokeTestSeconds` (`10`).
2. **`lib/store.js`**:
   - SQLite database at `~/.vct/vct.db` (overrideable via `VCT_DB_PATH`) with WAL mode and `busy_timeout = 5000`.
   - Tables: `projects` (workspace root, active engine, brand file path), `jobs` (render/transcribe/research history, status, output path, duration), `learned_rules` (timestamped user notes -> dated persistent rules scoped globally or per-project), `runtime_cache` (detected binary paths/versions).
3. **`lib/doctor.js`**:
   - Probes local environment without mutating system state: `node >= 22`, `ffmpeg`, `ffprobe`, `python3`/`python`, Python modules (`faster_whisper`/`whisper`, `librosa`, `yt_dlp`), Node CLIs (`hyperframes`, `remotion`), headless browser (`chrome`/`msedge`/Playwright), and `blender`.
   - Reports exact Windows (`winget install Gyan.FFmpeg`, `pip install ...`) and macOS/Linux install commands for anything missing.

### Phase 2 — MCP Server (`mcp_config.json`, `server.js`, `lib/tools.js`, `lib/format.js`)
**Objective:** Upgrade `server.js` from CLI-only frame-out to full stdio JSON-RPC 2.0 MCP server (`mcpServers.vct`), mirroring `antigravity-plugin-context-mode/server.js`.

1. **`mcp_config.json`**:
   ```json
   {
     "mcpServers": {
       "vct": {
         "command": "node",
         "args": ["./server.js"]
       }
     }
   }
   ```
2. **MCP Tool Contracts (`vct_*`)**:
   - `vct_doctor({})` → Checks all local runtimes, optional Python/Node renderers, and active workspace `.vct/` state.
   - `vct_brand({ action: "get" | "init" | "set" | "clone_style", projectDir, config, referenceVideos })` → Manages `<project>/.vct/brand-design-system.json` & `BRAND.md`; enforces brand-first check before editing.
   - `vct_research({ mode: "video" | "channel" | "transcript" | "script_check", url, scriptPath, days, maxItems })` → Runs `tools/python/yt_research.py` to pull transcripts, outlier scores, thumbnails, and frame contact sheets; checks script length/pacing/AI-slop phrases.
   - `vct_transcribe({ inputPath, language, detectSilences, minSilenceMs, detectRetakes })` → Runs `tools/python/whisper_cut.py` to output word-timed JSON, SRT/ASS captions, and an FFmpeg EDL/cut list removing silences and retakes.
   - `vct_beat_sync({ audioPath, fps, sensitivity })` → Runs `tools/python/beat_sync.py` (`librosa`) to return BPM, beat frames/timestamps, downbeats, and onset peaks for snapping cuts/motions.
   - `vct_storyboard({ projectDir, shots, mode: "stills" | "contact_sheet" })` → Generates one preview still per shot + combined contact sheet image before full MP4 rendering.
   - `vct_render({ engine: "ffmpeg" | "hyperframes" | "remotion" | "p5" | "threejs" | "blender", projectDir, entry, outPath, previewSeconds, exportJianying })` → Executes deterministic local render (supporting short smoke-test slices via `previewSeconds` before full render).
   - `vct_qa({ videoPath, storyboardDir, brandPath, sampleFps })` → Extracts QA frame strips + FFmpeg `ebur128`/`volumedetect` loudness metrics so the agent can visually inspect frames and verify audio mixing.
   - `vct_learn({ scope: "project" | "global", timestamp, note, category })` → Appends dated editing rules to SQLite and `<project>/.vct/LEARNED_RULES.md` (mirroring `ytb-edit-kit`'s self-learning loop).

### Phase 3 — Python & Node Media Pipelines (`tools/python/`, `tools/node/`)
**Objective:** Ship self-contained, zero-subscription local scripts invoked by `vct_*` tools (no external paid video APIs required).

1. **`tools/python/yt_research.py`**:
   - Transcript fetch (via `yt-dlp` / `youtubei`), video/Reel/TikTok download + FFmpeg contact sheet generation so the agent can visually study pacing, cuts-per-minute, on-camera ratios, fonts, and zooms across up to 3 reference videos.
   - Optional YouTube Data API v3 channel outlier scorer when `YOUTUBE_API_KEY` is provided in `.env` (gracefully degrades without key).
   - Script linter (`script_check`): estimates spoken WPM duration, flags weak hook openers, overly long sentences, and repetitive AI clichés.
2. **`tools/python/whisper_cut.py`**:
   - Uses `faster-whisper` (fallback `openai-whisper`) for word-level timestamps in English, Hindi, Urdu, and other Whisper languages.
   - Detects pauses > `minSilenceMs` and repeated phrases/retakes; outputs `cuts.json`, `transcript.srt`, and clean FFmpeg `filter_complex` / segment concat plan.
3. **`tools/python/beat_sync.py`**:
   - Uses `librosa.beat.beat_track` and `librosa.onset.onset_detect` to emit frame-accurate beat/onset arrays aligned to project `fps` (`24`/`30`/`60`).
4. **`tools/node/contact_sheet.mjs` & `style_probe.mjs`**:
   - Generates labeled per-shot thumbnail grids (with timestamps and shot IDs) using FFmpeg `tile` + `drawtext` (or Playwright screenshot capture for HTML/HyperFrames/Remotion/p5 scenes).

### Phase 4 — Style Router, Preset Library & Engine Adapters (`lib/router.js`, `presets/`)
**Objective:** Operationalize Matt Penny's Skill Selector and the curated motion libraries without bloated prompts.

1. **`lib/router.js`**:
   - Maps `(contentType, aesthetic, inputs, availableRuntimes)` -> recommended engine + preset family:
     - Talking head / screen-share / YouTube essay → **HyperFrames** + `ytb-edit-kit` shot primitives + Whisper timing
     - SaaS / product launch promo → **Remotion + `video-shotcraft`** recipe cards + `librosa` beat sync
     - Stylized short film / narrative explainer → **`lemo-opuscar`** style recipe + **HyperFrames** / **Three.js**
     - Hand-painted 2D character explainer → **`ClaudeAnimationBase`** (`p5.js` + `p5.brush` + headless Chrome `render.mjs`)
     - Retro / pixel-art VFX overlay or explainer → **`pixelfx`** canvas effect modules
     - 3D data comparison / physics demo → **`three.js` + `react-three-rapier` + `react-postprocessing`**
     - Full 3D CGI / exploded hardware view → **`blender`** headless / `mcp-for-blender` bridge
2. **`presets/`**:
   - Normalized, compact JSON/Markdown recipe indexes for `styles/` (film style tokens, palettes, shader/camera notes), `shots/` (motion recipe cards: word-screen, split-versus, kinetic-chart, browser-tour, exploded-callout, particle-reveal), and `brand-templates/`.

### Phase 5 — Antigravity Skills, Always-On Rules & Lifecycle Hooks (`skills/`, `rules/`, `hooks/`, `hooks.json`)
**Objective:** Give Antigravity agents progressive-disclosure workflows and deterministic guardrails.

1. **`rules/AGENTS.md`** (always-on while plugin is enabled):
   - **Brand-First Gate:** Never guess colors, fonts, caption placement, or SFX; check `.vct/brand-design-system.json` or interview interactively via `ask_question`.
   - **Storyboard-Before-Render Gate:** Always generate and visually inspect shot stills / contact sheets (`vct_storyboard`) before rendering full-length MP4s.
   - **Smoke-Test First:** Test new templates or heavy renders with a short clip (`previewSeconds: 7–10`) before long renders.
   - **Timestamped Feedback & Rule Persistence:** When the user gives revision notes (e.g., `"at 0:23 center text"`), patch only the affected shot(s) and persist a dated rule via `vct_learn`.
   - **No Raw Binary Dumps:** Use `vct_doctor`, `vct_transcribe`, and `vct_qa` summaries rather than dumping large JSON/FFmpeg logs into chat.
2. **`skills/`**:
   - `skills/video-creation-toolkit/SKILL.md`: Top-level workflow router and 6-stage pipeline guide.
   - `skills/yt-research/SKILL.md`: Channel/video/reel research, outlier analysis, hook rubric, script linting, and optional Canva table integration.
   - `skills/brand-griller/SKILL.md`: Interactive 2-round `ask_question` brand interview + 3-video style cloning workflow.
   - `skills/talking-head-cut/SKILL.md`: Whisper rough-cut workflow, silence/retake trimming, cut-out subject typography, and multilingual captions.
   - `skills/motion-director/SKILL.md`: Engine/style selection across HyperFrames, Remotion ShotCraft, Lemo Opuscar, p5.brush, PixelFX, Three.js/Rapier/Postprocessing, Blender, and librosa beat sync.
   - `skills/visual-qa-learner/SKILL.md`: Contact-sheet review, post-render frame/audio audit, surgical shot patching, and dated rule learning.
3. **`hooks.json` & `hooks/`**:
   - `SessionStart` (`hooks/session-start.js`): Injects concise `[video-creation-toolkit active]` summary with detected local runtimes (`ffmpeg`, `python`, `whisper`, `node`, `blender`) and whether the active workspace has a `brand-design-system.json`.
   - `PreToolUse` (`hooks/pre-tool-use.js`): Guards destructive media overwrites in `run_command`/`write_file` and warns if long full renders are triggered without an existing storyboard check.
   - `PreInvocation` (`hooks/pre-invocation.js`): Emits concise delta notices only when brand config, learned rules, or runtime availability changes mid-session.

### Phase 6 — Sidecar Studio Aux Pane UI (`sidecars/studio/`)
**Objective:** Provide a live visual companion in Antigravity's auxiliary pane (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`), following `antigravity-plugin-context-mode/sidecars/dashboard/`.

- `sidecars/studio/sidecar.json` + `server.mjs` (`sidecar_sdk` with standalone HTTP fallback) + `index.html`:
  - **Runtime Health Header:** Live green/amber pills for FFmpeg, Whisper, librosa, HyperFrames, Remotion, Chrome, and Blender.
  - **Brand System Card:** Active palette swatches, fonts, aspect ratio, caption rules, and learned rules count.
  - **Storyboard & QA Gallery:** Displays generated shot stills, contact sheets, and beat-sync markers.
  - **Render Queue & History:** Tracks active/completed renders, durations, output file links, and quick smoke-test vs full-render status.

### Phase 7 — Verification, Packaging & Release Readiness
- Unit & integration tests (`tests/test_*.js`) using `node:test` with isolated temp directories (`VCT_DB_PATH`) and mocked binary probes where appropriate, keeping `npm test` 100% deterministic in CI (Ubuntu without GPU/Blender).
- Update `lib/cli.js` / `package.json` `files` array as new directories (`mcp_config.json`, `hooks.json`, `hooks`, `skills`, `rules`, `sidecars`, `tools`, `presets`) are completed.
- Verify `npx antigravity-plugin-video-creation-toolkit install --global` and `--workspace`, `npm pack --dry-run`, and Antigravity plugin discovery (`GetAllPlugins`).

---

## 4. Key Edge Cases & Architectural Guardrails

1. **Cross-Platform Windows + macOS/Linux Paths:** All FFmpeg filter arguments, Python subprocess invocations, and Whisper paths must handle Windows backslashes, spaces in paths, and UTF-8 multilingual transcripts cleanly without shell-injection vulnerabilities (`execFile` / `spawn` with argument arrays, never interpolated shell strings).
2. **Optional Heavy Dependencies:** Not every user will have Blender, GPU CUDA, or Remotion installed on day one. `vct_doctor` and `lib/router.js` must degrade gracefully to FFmpeg + Node/HTML workflows and give exact, actionable install commands only for the engine selected.
3. **CI Determinism:** `.github/workflows/publish.yml` runs `npm test` on `ubuntu-latest` with Node 22 only. Tests for Python/FFmpeg/Blender adapters must separate pure command-building/parsing tests from optional local integration tests.
4. **No Placeholder Stubs:** Every `vct_*` tool added in Phase 2+ must either execute its real local pipeline or fail fast with a clear missing-dependency diagnostic from `vct_doctor`.
