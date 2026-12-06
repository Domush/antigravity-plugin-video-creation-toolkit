# Plan: Script Authoring & Audio8_TTS Voiceover Support

**Date:** 2026-12-06  
**Target Plugin:** `video-creation-toolkit` (`antigravity-plugin-video-creation-toolkit`)  
**Status:** Approved Plan (Locked `/grill-me` Design Decisions Applied)

---

## 1. Goal & Scope

Add end-to-end **agent-authored script structuring** and **local neural voiceover generation** powered by [`Edge0-AI/Audio8_TTS`](https://github.com/Edge0-AI/Audio8_TTS) into the Video Creation Toolkit 6-stage pipeline, covering:

1. **Brand-Aware Script Authoring & Structuring (`vct_script` + Brand `script` section):**
   - Add `script` and `voiceover` configuration sections to the brand design system (`.vct/brand-design-system.json` & `BRAND.md`) so users define tone, style, detail level, target audience, pacing (WPM), voice model (`0.6b` default vs `0.1b` fast/testing), and voice-cloning references once per project.
   - `vct_script` is **agent-authored only** (`get`, `save`, `patch_segment`, `to_storyboard`)—no external LLM HTTP client, no `llmApiBaseUrl`, no `VCT_LLM_API_KEY`, and no `generate` action. `vct_script` validates, times, lints (reusing `analyzeScript` with brand `forbiddenPhrases`), tracks per-segment staleness, persists `.vct/script.json` + `.vct/SCRIPT.md` + SQLite `project_scripts`, and converts segments into storyboard shots preserving `segmentId`.
2. **Managed Local `Audio8_TTS` Voiceover Pipeline (`vct_voiceover`):**
   - Support both **`0.6b` (default, higher audio quality)** and **`0.1b` (lightweight/fast for testing & low-resource CPUs)** variants, plus **zero-shot voice cloning** (`referenceAudio` + `referenceText`).
   - Dual Python adapter (`tools/python/audio8_infer.py` + `tools/python/audio8_server.py`): ONNX (`0.6b` default / `0.1b` fast) via configurable `ttsRepoDir` (`VCT_AUDIO8_REPO`, defaulting to `~/.vct/engines/Audio8_TTS`) as primary, with PyTorch/`transformers` fallback (`ttsBackend: "auto" | "onnx" | "torch"`) and `external_http` URL support.
   - Missing weights/repo fail fast during synthesis unless `vct_voiceover({ action: "setup" })` or `autoDownload: true` is used.
   - Eliminate per-line model reload latency via a **plugin-managed persistent localhost HTTP daemon** (lazy-started on first synthesis, kept warm across multi-line generation & surgical edits, and automatically killed on explicit stop / project render completion / idle timeout / MCP server shutdown), while also supporting `external_http` and `oneshot` fallback modes.
   - Automatically run **Whisper alignment (`vct_transcribe` / `whisper_cut.py`)** after voiceover synthesis (configurable, on by default) to generate word-level timestamps and `.srt` captions, and auto-sync matching `durationSec` in `.vct/storyboard.json` (`syncStoryboard: true` by default).
   - `vct_render` auto-attaches `.vct/voiceover/voiceover.wav` and `captions.srt` unless overridden/disabled, using a post-render FFmpeg mux/caption step for non-FFmpeg engines.
3. **Studio Sidecar, Doctor, Skills, Tests & Docs:**
   - Surface read-only Script & Voiceover inspection + inline `<audio controls>` playback in `sidecars/studio/script-view.js` (`sidecars/studio/`).
   - Add `Audio8_TTS` / `onnxruntime` / `fastapi` / `uvicorn` checks to `vct_doctor`, update skills & `rules/AGENTS.md`, write comprehensive tests, and update `README.md` / `CHANGELOG.md`.

---

## 2. Architecture & Design Decisions

### 2.1 Latency & Managed `Audio8_TTS` Server Lifecycle
- **Why a managed HTTP daemon:** Loading `Audio8_TTS` weights from disk on every line incurs multi-second cold-start overhead (~2–6s+ per invocation). Keeping the model warm inside a local FastAPI/Uvicorn (or Python `http.server`) process reduces per-line overhead to actual inference time with zero model reload between lines.
- **Lifecycle management (`lib/tts-daemon.js`):**
  1. **Lazy Start:** When `vct_voiceover` runs in `managed_http` mode (default), `lib/tts-daemon.js` spawns `tools/python/audio8_server.py` bound strictly to `127.0.0.1:0` (ephemeral OS-assigned port), protected by a random per-process `X-VCT-TTS-Token` header, and polls `GET /health` until ready.
  2. **Model Selection & Hot Swap:** Tracks currently loaded `modelVariant` (`"0.6b"` | `"0.1b"`) and `runtime` (`"onnx"` | `"torch"` | `"auto"`). If the caller switches variants (e.g., `"0.1b"` for a draft test to `"0.6b"` for final render), the daemon either reloads or restarts cleanly with the new variant.
  3. **Automatic Teardown (Zero User Intervention):**
     - **Explicit stop / project completion:** `vct_voiceover({ action: "stop" })` shuts down the daemon immediately; `vct_render` (when `previewSeconds` is unset/0, i.e., full project render completes) signals teardown if `ttsAutoStopAfterRender` is enabled.
     - **Idle timeout:** Configurable `ttsIdleTimeoutMs` (default `300000` / 5 minutes) shuts down the Python server automatically if no TTS calls occur.
     - **Process exit hooks:** `server.js` / `lib/mcp-server.js` hooks `stdin` `close`, `SIGINT`, `SIGTERM`, and `exit` to send `POST /shutdown` and force-kill (`SIGTERM` → `SIGKILL` grace fallback) so no orphaned Python processes remain.
  4. **Fallback Modes:**
     - `external_http`: Connects directly to user-configured `ttsServerUrl` (no child process spawned or killed).
     - `oneshot`: Invokes `tools/python/audio8_infer.py` directly when `ttsMode: "oneshot"` is requested.

### 2.2 Model Variants (`0.6b` Default vs `0.1b` Testing) & Dual Adapter
- Config & tool parameter `ttsModel`: `"0.6b"` (default) | `"0.1b"` | custom HuggingFace repo ID / local model directory path.
- Config & env overrides:
  - `ttsRepoDir` (`VCT_AUDIO8_REPO`, default resolved at runtime to `~/.vct/engines/Audio8_TTS`)
  - `ttsCacheDir` (`VCT_TTS_CACHE_DIR`, default resolved at runtime to `~/.vct/models/audio8-tts`)
  - `ttsBackend` (`VCT_TTS_BACKEND`, `"onnx"` | `"torch"` | `"auto"`, default `"onnx"`)
- Default mapping (overridable via config/env):
  - `"0.6b"` → ONNX INT4 (`Edge0/Audio8-TTS-Preview-0.6B-ONNX-INT4`) or PyTorch `0.6B` when `torch` backend is selected/fallback.
  - `"0.1b"` → ONNX INT8 (`Edge0/audio8-TTS-0.1B-ONNX-INT8`) or PyTorch `0.1B` when `torch` backend is selected/fallback.
- Missing weights/repo fail fast during synthesis with actionable setup guidance unless `vct_voiceover({ action: "setup" })` or `autoDownload: true` is used.

### 2.3 Brand Design System Extensions (`script` & `voiceover`)
Add two new sections to `.vct/brand-design-system.json` (and starter templates in `presets/brand-templates/*.json`):
- **`brand.script`**:
  - `tone`: e.g., `"conversational"`, `"authoritative"`, `"energetic"`, `"documentary"`
  - `style`: e.g., `"storytelling"`, `"direct-tutorial"`, `"listicle"`, `"problem-agitate-solve"`
  - `detailLevel`: `"concise"` | `"balanced"` | `"deep-dive"`
  - `targetAudience`: free-text audience description
  - `targetWpm`: number (default `150`, valid range `60–300`)
  - `hookStyle`: e.g., `"contrarian-claim"`, `"visual-question"`, `"stat-shock"`
  - `instructions`: free-form custom prompt/style rules
  - `forbiddenPhrases`: string[] (extends `analyzeScript` cliché detection)
- **`brand.voiceover`**:
  - `model`: `"0.6b"` (default) | `"0.1b"` | custom path/repo
  - `runtime`: `"auto"` | `"onnx"` | `"torch"`
  - `voiceName`: friendly preset/profile label
  - `referenceAudio`: optional workspace-relative `.wav` path for zero-shot cloning
  - `referenceText`: verbatim transcript of `referenceAudio` (fail-fast: required whenever `referenceAudio` is set, and vice versa)
  - `speed`: number (default `1.0`, valid range `0.5–2.0`)
  - `pauseBetweenSegmentsMs`: integer (default `250`, valid range `0–10000`)
  - `targetLufs`: number (default `-16`, valid range `-60–0`)
  - `autoTranscribe`: boolean (default `true`)

---

## 3. Detailed Implementation Phases

### Phase 1 — Configuration, Store Schema & Brand Extensions
**Files:**
- [lib/config.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/config.js)
- [lib/store-schema.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/store-schema.js)
- [lib/store.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/store.js) & `lib/store-scripts.js` (new, keeps `store.js` < 500 lines)
- [lib/brand-templates.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/brand-templates.js)
- [lib/presets.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/presets.js)
- [lib/tools-brand.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/tools-brand.js)
- [presets/brand-templates/](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/presets/brand-templates) (`creator.json`, `documentary.json`, `neutral.json`, `shorts-vertical.json`, `tech-promo.json`)

**Tasks:**
1. Extend `DEFAULT_CONFIG`, `applyConfigLayer`, and env overrides in `lib/config.js` with `ttsModel`, `ttsBackend`, `ttsMode`, `ttsServerUrl`, `ttsIdleTimeoutMs`, `ttsAutoStopAfterRender`, `ttsCacheDir`, and `ttsRepoDir` (`VCT_TTS_MODEL`, `VCT_TTS_BACKEND`, `VCT_TTS_MODE`, `VCT_TTS_SERVER_URL`, `VCT_TTS_IDLE_TIMEOUT_MS`, `VCT_TTS_AUTO_STOP_AFTER_RENDER`, `VCT_TTS_CACHE_DIR`, `VCT_AUDIO8_REPO`). No `llm*` keys.
2. Add `project_scripts` table (`project_id TEXT PRIMARY KEY`, `script_json TEXT NOT NULL`, `updated_at TEXT NOT NULL`, FK to `projects(worktree) ON DELETE CASCADE`) to `lib/store-schema.js` and `getProjectScript` / `setProjectScript` helpers via `lib/store-scripts.js` + `lib/store.js`, mirroring `brand_systems` and writing `.vct/script.json` + `.vct/SCRIPT.md`.
3. Add `"script"` and `"voiceover"` to `BRAND_SECTIONS` in `lib/tools-brand.js`, add fail-fast validation for `referenceAudio`/`referenceText` pairing and numeric bounds (`targetWpm`, `speed`, `pauseBetweenSegmentsMs`, `targetLufs`), render `## Script` and `## Voiceover` cleanly in `renderBrandMarkdown` (`lib/brand-templates.js`), and add defaults to all 5 `presets/brand-templates/*.json` files.

---

### Phase 2 — Script Authoring & Persistence (`vct_script`)
**Files:**
- `lib/script.js` (new — segment schema validation, WPM timing, `renderScriptMarkdown`, `computeSegmentHash` / `markSegmentStale`, `scriptToStoryboardShots`)
- `lib/tools-script.js` (new — `vct_script` MCP handler for `get | save | patch_segment | to_storyboard`)
- [lib/research.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/research.js) (extend `analyzeScript` to accept `forbiddenPhrases`)
- [lib/tools-media.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/tools-media.js) (preserve `segmentId` on normalized storyboard shots & export shared storyboard save helper)
- `lib/tool-schemas-script.js` (new) + [lib/tool-schemas.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/tool-schemas.js)
- `lib/format-script.js` (new) + [lib/format.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/format.js)
- [lib/tools.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/tools.js)

**Tasks:**
1. Implement `vct_script` with `action`: `"get" | "save" | "patch_segment" | "to_storyboard"`:
   - `get`: Returns current script (or `null`), `brand.script` instructions, `brand.voiceover` settings, and learned rules (`script` + active rules).
   - `save`: Validates agent-authored `segments`, runs `analyzeScript` with `brand.script.targetWpm` and `forbiddenPhrases`, estimates per-segment duration, and writes `.vct/script.json`, `.vct/SCRIPT.md`, and SQLite `project_scripts`.
   - `patch_segment`: Updates a single segment by `segmentId` or `index` without altering other segments, recalculates totals, marks only the patched segment stale (`stale: true`), and persists to disk + SQLite.
   - `to_storyboard`: Converts `.vct/script.json` (plus `.vct/voiceover/manifest.json` if present) into normalized shots with `segmentId` preserved and saves `.vct/storyboard.json` + `.vct/STORYBOARD.md`.

---

### Phase 3 — `Audio8_TTS` Python Backend & Managed HTTP Server
**Files:**
- `tools/python/audio8_server.py` (new — lightweight FastAPI/Uvicorn or stdlib `ThreadingHTTPServer` JSON+WAV server)
- `tools/python/audio8_infer.py` (new — dual ONNX primary + PyTorch/`transformers` fallback `Audio8_TTS` inference wrapper supporting `0.6b`, `0.1b`, `ttsRepoDir`, `ttsCacheDir`, setup/download, and zero-shot voice cloning)
- [tools/python/requirements.txt](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/tools/python/requirements.txt)
- `lib/tts-daemon.js` (new — Node daemon manager for lazy-start, health check, token auth, idle timeout, graceful shutdown, and MCP exit cleanup)

**Tasks:**
1. Implement `tools/python/audio8_infer.py` with ONNX primary (`ttsRepoDir`) and PyTorch fallback (`ttsBackend`), fail-fast on missing repo/weights unless `--auto-download` or setup subcommand is invoked, and paired `referenceAudio` + `referenceText` validation.
2. Implement `tools/python/audio8_server.py` bound to `127.0.0.1:0` with `X-VCT-TTS-Token`, `/health`, `/synthesize`, and `/shutdown`.
3. Implement `lib/tts-daemon.js` managing lazy-start, model/backend hot-swap, idle timer, `stopServer()`, and process exit cleanup.

---

### Phase 4 — `vct_voiceover` Tool, Whisper Sync & Render Pipeline Wiring
**Files:**
- `lib/tools-voiceover.js` (new — `vct_voiceover` MCP tool handler with `action`: `"synthesize" | "synthesize_segment" | "setup" | "status" | "stop"`)
- [lib/media.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/media.js) (FFmpeg audio concatenation with configurable inter-segment silence + `loudnorm` / LUFS normalization helper)
- [lib/render-adapters.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/render-adapters.js) (auto-attach `.vct/voiceover/voiceover.wav` and `captions.srt` unless overridden/disabled, with post-render FFmpeg mux/caption step for non-FFmpeg engines)
- [lib/tools-pipeline.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/tools-pipeline.js) (`ttsAutoStopAfterRender` teardown hook on full render completion)
- `lib/tool-schemas-script.js`, `lib/format-script.js`, [lib/tools.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/tools.js)

**Tasks:**
1. Implement `vct_voiceover` with incremental segment hash caching, master WAV concatenation + LUFS normalization, optional Whisper alignment (`captions.srt`), and automatic `.vct/storyboard.json` duration sync by `segmentId` (`syncStoryboard: true` by default).
2. Wire auto-attached `voiceover.wav` and `captions.srt` into `vct_render` across FFmpeg and non-FFmpeg engines.

---

### Phase 5 — `vct_doctor`, Studio Sidecar UI, Skills & Documentation
**Files:**
- [lib/doctor.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/doctor.js), [lib/doctor-bins.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/doctor-bins.js)
- [lib/studio-state.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/studio-state.js), [lib/studio-media.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/lib/studio-media.js)
- `sidecars/studio/script-view.js` (new — read-only inspection + inline `<audio controls>` playback), [sidecars/studio/index.html](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/sidecars/studio/index.html), [sidecars/studio/app.js](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/sidecars/studio/app.js), [sidecars/studio/styles.css](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/sidecars/studio/styles.css)
- [skills/video-creation-toolkit/SKILL.md](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/skills/video-creation-toolkit/SKILL.md), [skills/brand-griller/SKILL.md](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/skills/brand-griller/SKILL.md), [skills/motion-director/SKILL.md](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/skills/motion-director/SKILL.md)
- [rules/AGENTS.md](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/rules/AGENTS.md)
- [README.md](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/README.md), [CHANGELOG.md](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/CHANGELOG.md)

**Tasks:**
1. Update `vct_doctor` with `Audio8_TTS` repo/package/server probes and `capabilities.voiceover`.
2. Add read-only Script & Voiceover inspection + inline `<audio controls>` playback in `sidecars/studio/script-view.js`.
3. Update skills, `rules/AGENTS.md`, `README.md`, and `CHANGELOG.md`.

---

## 4. Edge Cases & Failure Modes

1. **Orphaned TTS HTTP Server:** `stdin` close + signal handlers (`SIGINT`, `SIGTERM`, `exit`) + idle timeout inside `audio8_server.py` ensure self-termination if the parent dies.
2. **Missing Model Weights / Repo:** Fail fast during synthesis with actionable `vct_voiceover({ action: "setup" })` / `autoDownload: true` guidance rather than hanging silently.
3. **Incomplete Voice Cloning Inputs:** If `referenceAudio` is provided without `referenceText` (or vice versa, or empty/whitespace), reject immediately at `vct_brand` / `vct_voiceover` validation.
4. **Windows Path & Audio Concatenation Safety:** Normalize paths via `resolveProjectFile`, escape FFmpeg inputs properly, and verify audio via `vct_probe` / `vct_qa`.
5. **Whisper Missing When `autoTranscribe: true`:** Degrade explicitly by returning synthesized `voiceover.wav` + `manifest.json` with a clear warning that `.srt` alignment was skipped.
6. **File Size / 500-Line Source Ceiling:** Extract `lib/store-scripts.js`, `lib/tool-schemas-script.js`, `lib/format-script.js`, and `sidecars/studio/script-view.js` so every source file remains strictly under 500 lines.

---

## 5. Verification Strategy

1. **Unit & Contract Tests (`tests/`):**
   - Config & Store tests (`test_config.js`, `test_store.js`): verify new TTS config defaults/env overrides, `project_scripts` CRUD + cascade delete + `.vct/script.json` & `.vct/SCRIPT.md` sync, and brand `script` / `voiceover` validation.
   - `tests/test_script.js`: validates `vct_script` actions (`get`, `save`, `patch_segment`, `to_storyboard`), segment schema fail-fast checks, WPM timing, stale tracking, `segmentId` preservation, and `forbiddenPhrases` linting.
   - `tests/test_tts_daemon.js`, `tests/test_voiceover.js`, `tests/test_studio_ui.js`, `tests/test_doctor.js` in Phases 3–5.
2. **Full Suite & Gate Verification:**
   - Syntax check (`node --check`) on all JS files, verify every file is `< 500` lines, and run `npm test` writing logs to `Logs/`.
