# Final Implementation Summary: Sidebar & Workspace Isolation Fixes + Higgs Audio v3 (`audio.cpp` `v0.9.7`)

**Date:** 2026-12-06

## Implemented Behavior

### 1. Project-Directory Isolation & Live Studio Sidebar Fixes
- **Plugin-Root Containment (`lib/store-schema.js`, `lib/store.js`, `server.js`, `lib/mcp-server.js`):**
  - `isPluginRootPath` now detects `PLUGIN_ROOT` and all subdirectories (including `sidecars/studio/`), returning `null` from `resolveWorkspaceDbPath` inside `PLUGIN_ROOT` and removing the legacy `getDefaultDbPath` alias.
  - `server.js` defers project `VctStore` creation until MCP `initialize` (`rootUri` / `workspaceFolders`), env vars, `.vct-active-workspace.json`, or explicit `projectDir` provides a valid non-plugin workspace, closing prior workspace stores cleanly when `currentCwd` changes.
- **Global vs. Project Separation (`lib/config.js`, `lib/store-global.js`, `lib/store-rules.js`, `lib/store-schema.js`):**
  - Decoupled `resolveGlobalConfigPath` from project-local `dbPath` so `~/.vct/vct.json` (or `VCT_CONFIG_PATH`) remains global while `<workspace>/.agents/vct.json` remains project-scoped.
  - Added `VctGlobalStore` (`~/.vct/global.db`, overridable via `VCT_GLOBAL_DB_PATH`) for `vct_learn(scope: "global")` rules and machine-level `doctor:summary` caching, using `GLOBAL_RULE_ID_OFFSET = 1_000_000_000` to keep global and project `learned_rules` autoincrement IDs disjoint.
- **Tools, Hooks & Studio Sidecar (`lib/tools.js`, `lib/tools-pipeline.js`, `lib/tools-brand.js`, `hooks/*.js`, `sidecars/studio/*`, `lib/studio-*.js`):**
  - Resolved relative `args.projectDir` against `getCwd()`, failed fast when targeting `PLUGIN_ROOT`, updated `.vct-active-workspace.json` (`VCT_ACTIVE_WORKSPACE_FILE` overridable for test isolation) on explicit `projectDir`, and removed duplicate `resolveWorkingDir`.
  - Studio sidecar resolves fallback workspaces dynamically per request (returning `workspaceMissing: true` without creating `sidecars/studio/.vct/`), handles string/`{ uri }` `onWorkspaceChange` payloads, and streams both `.vct/` and non-hidden workspace-root project renders (`lib/studio-media.js` `assertSafeWorkspaceSubpath`) while blocking traversal, symlinks escaping `<workspaceRoot>`, and hidden dot-directories outside `.vct/`.

### 2. Higgs Audio v3 (`audio.cpp` `v0.9.7`) Voiceover Engine Replacement
- **Zero-Legacy `audio8` Removal:** Deleted `tools/python/audio8_{infer,media,onnx,server,torch}.py` and removed Python TTS dependencies (`onnxruntime`, `torch`, `transformers`, `Audio8_TTS`) from `tools/python/requirements.txt`.
- **Hardware Detection & Quantization Selection (`lib/tts-hardware.js`):**
  - Maps `win32/x64` and `linux/x64` to `audio.cpp` `v0.9.7` Vulkan/CPU portable archives and `darwin/arm64` & `darwin/x64` to Metal archives (`0xShug0/audio.cpp` `v0.9.7`).
  - Probes Windows GPU VRAM (registry `qwMemorySize`, `nvidia-smi`, `vulkaninfo`, `vulkan-1.dll`), Linux (`vulkaninfo`, `libvulkan.so.1`, sysfs `mem_info_vram_total`, `nvidia-smi`), macOS (`system_profiler`, `os.totalmem()`), and `audiocpp_cli --list-devices --json`.
  - Selects `Higgs-Audio-v3-TTS-4B-GGUF` (`audio-cpp/audio.cpp-gguf`): Vulkan (`>= 12 GB` VRAM -> `bf16`, `>= 6 GB` -> `q8_0`, `< 6 GB` -> CPU fallback), Metal (`>= 16 GB` RAM -> `bf16`, `>= 8 GB` -> `q8_0`), CPU (`>= 16 GB` RAM -> `bf16`, `>= 8 GB` -> `q8_0`, `< 8 GB` -> fail-fast).
- **Auto-Downloader, Daemon & Voiceover Pipeline (`lib/tts-installer.js`, `lib/tts-protocol.js`, `lib/tts-daemon.js`, `lib/media-audio.js`, `lib/voiceover-helpers.js`, `lib/tools-voiceover.js`):**
  - Streams binaries and GGUFs atomically via `.part` staging with redirect handling, Windows stream-close synchronization, byte-length validation, and automatic Vulkan-to-CPU archive fallback when `audiocpp_cli --list-devices --json` detects zero Vulkan GPUs.
  - Runs `audiocpp_server` (`GET /health`, `POST /v1/audio/speech`), `external_http`, and `audiocpp_cli` `oneshot` (`--task clon --family higgs_audio_tts`), applies FFmpeg `atempo` speed adjustments in pure Node (`lib/media-audio.js`), and chains segment-0 WAV + text across multi-segment scripts when no `referenceAudio` is provided.
- **Doctor, Brand, Schemas, Studio UI, Skills & Docs:** Updated `lib/config.js`, `lib/doctor*.js`, `lib/brand-templates.js`, `presets/brand-templates/*.json`, `lib/tool-schemas*.js`, `lib/format*.js`, `lib/studio-*.js`, `sidecars/studio/*`, `skills/**/*.md`, `rules/AGENTS.md`, `README.md`, and `CHANGELOG.md`.

## Files Created, Modified, and Deleted

- **Created:**
  - `lib/store-global.js`, `lib/store-rules.js`, `lib/studio-http.js`, `lib/tts-hardware.js`, `lib/tts-installer.js`, `lib/tts-protocol.js`
  - `sidecars/studio/handlers.mjs`
  - `tests/helpers/mock_tts.js`, `tests/test_sidecar_dynamic.js`, `tests/test_tts_hardware.js`
  - `.artifacts/2026-12-06_sidebar-fixes-and-higgs-audio-v3-review.md`, `.artifacts/2026-12-06_sidebar-fixes-and-higgs-audio-v3.md`, `.artifacts/2026-12-06_sidebar-fixes-and-higgs-audio-v3-summary.md`
- **Modified:**
  - `.gitignore`, `CHANGELOG.md`, `README.md`, `package.json`, `plugin.json`, `server.js`, `rules/AGENTS.md`, `tools/python/requirements.txt`
  - `hooks/hook-utils.js`, `hooks/pre-invocation.js`, `hooks/pre-tool-use.js`, `hooks/session-start.js`
  - `lib/brand-templates.js`, `lib/config.js`, `lib/doctor-bins.js`, `lib/doctor.js`, `lib/format-script.js`, `lib/format.js`, `lib/mcp-server.js`, `lib/media-audio.js`, `lib/render-voiceover.js`, `lib/script.js`, `lib/store-schema.js`, `lib/store.js`, `lib/studio-media.js`, `lib/studio-script.js`, `lib/studio-state.js`, `lib/tool-schemas-script.js`, `lib/tool-schemas.js`, `lib/tools-brand.js`, `lib/tools-pipeline.js`, `lib/tools-voiceover.js`, `lib/tools.js`, `lib/tts-daemon.js`, `lib/voiceover-helpers.js`
  - `presets/brand-templates/{creator,documentary,neutral,shorts-vertical,tech-promo}.json`
  - `sidecars/studio/{app.js,index.html,jobs-view.js,lightbox.js,overview-view.js,script-view.js,server.mjs}`
  - `skills/{brand-griller,video-creation-toolkit}/SKILL.md`
  - `tests/{test_config,test_doctor,test_hooks,test_mcp,test_phase5,test_pipelines,test_pipelines_edge,test_render,test_router,test_script,test_sidecar,test_sidecar_app,test_sidecar_ui,test_store,test_tools,test_tts_daemon,test_voiceover}.js`
- **Deleted:**
  - `tools/python/audio8_infer.py`, `tools/python/audio8_media.py`, `tools/python/audio8_onnx.py`, `tools/python/audio8_server.py`, `tools/python/audio8_torch.py`

## Verification

- `npm test -- --bail` (`Logs/npm-test.log`): `134/134` passed (`0` failed, `0` skipped, `0` todo, `5814.55ms`, exit code `0`).
- `node --check`: `82/82` `.js`/`.mjs` files passed.
- Line count check across `91` `.js`, `.mjs`, and `.py` files: all `< 500` lines.
- Static audit gate (`Logs/audit-gate.log`): `61/61` audited files passed (`0` violations).
- Post-test workspace check: `.vct-active-workspace.json` and `sidecars/studio/.vct` absent; zero stale `audio8`/`0.6b`/`0.1b`/`getDefaultDbPath`/`resolveWorkingDir` matches across `135` files.