# Plan: Sidebar & Project-Directory Fixes + Higgs Audio v3 (`audio.cpp` v0.9.7)

**Date:** 2026-12-06

## Goal

1. Remediate all remaining defects (`DEF-01`–`DEF-08`) in the workspace-isolation and Studio sidebar fixes so every project artifact (SQLite jobs/logs, brand, scripts, voiceover audio, storyboards, QA frames, video previews) lives deterministically in `<projectDir>/.vct/` and updates the Studio sidebar live without polluting `PLUGIN_ROOT` or `~/` (except genuinely global rules/config/caches).
2. Completely remove `audio8` (`Audio8_TTS` Python/ONNX/PyTorch stack) and replace it with **Higgs Audio v3** powered by **`audio.cpp` (`v0.9.7`)**:
   - Auto-download the matching `v0.9.7` release archive for `win32`/`linux` (`x64`) and `darwin` (`arm64`/`x64`).
   - Prefer Vulkan on Windows/Linux (with automatic CPU fallback if no Vulkan GPU is detected or VRAM < 6 GB) and Metal on macOS (with CPU fallback).
   - Auto-select the quantized Higgs Audio v3 GGUF from `audio-cpp/audio.cpp-gguf` (`bf16` ~8.50 GB for >= 12 GB VRAM or >= 16 GB CPU RAM; `q8_0` ~5.10 GB for >= 6 GB VRAM or >= 8 GB CPU RAM; fail fast below 8 GB RAM).

## Implementation Phases

### Phase 1: Workspace Isolation & Studio Sidebar Hardening
1. Extend `isPluginRootPath` in `lib/store-schema.js` to detect containment within `PLUGIN_ROOT`, remove `getDefaultDbPath`, and add `VCT_ACTIVE_WORKSPACE_FILE` override in `hooks/hook-utils.js`.
2. Defer project `VctStore` initialization in `server.js` / `lib/mcp-server.js` until a valid non-plugin workspace is known; never fall back to `~/.vct/vct.db` for project data.
3. Decouple `resolveGlobalConfigPath` in `lib/config.js` from `dbPath` so `~/.vct/vct.json` remains global while `<workspace>/.agents/vct.json` remains project-scoped.
4. Route `vct_learn(scope: "global")` and machine-level `doctor:summary` to a dedicated global SQLite store (`~/.vct/global.db`, overridable via `VCT_GLOBAL_DB_PATH`) while keeping all project tables and `scope: "project"` rules in `<workspace>/.vct/vct.db`.
5. Fix `lib/tools.js` relative `projectDir` resolution, reject `isPluginRootPath` fail-fast, sync `.vct-active-workspace.json` when `projectDir` is provided, and remove duplicate `resolveWorkingDir` in `lib/tools-pipeline.js`.
6. Update `sidecars/studio/handlers.mjs`, `server.mjs`, `app.js`, `lib/studio-media.js`, and `lib/studio-state.js` so fallback workspace resolves dynamically per-request (never creating `.vct/vct.db` in `sidecars/studio/`), `onWorkspaceChange` handles object/empty payloads, and project-scoped video renders within `<workspaceRoot>` can stream in Studio.

### Phase 2: Replace `audio8` with `audio.cpp` (`v0.9.7`) & Higgs Audio v3
1. Delete `tools/python/audio8_*.py` and remove `Audio8_TTS` Python dependencies from `tools/python/requirements.txt`.
2. Implement `lib/tts-hardware.js` (Windows/Linux/macOS GPU/Vulkan/Metal/VRAM & RAM detection, plus `audiocpp_cli --list-devices --json` verification, and tiered `bf16` vs `q8_0` + backend selection).
3. Implement `lib/tts-installer.js` (auto-download & extract `0xShug0/audio.cpp` `v0.9.7` binaries for `windows-x64`, `ubuntu-x64`, `macos-arm64`, `macos-x64`, plus atomic GGUF download from `audio-cpp/audio.cpp-gguf`).
4. Rewrite `lib/tts-daemon.js` to manage `audiocpp_server` (`/health`, `POST /v1/audio/speech`), `external_http`, and `audiocpp_cli` `oneshot` modes with clean lifecycle/idle cleanup.
5. Update `lib/media-audio.js` (FFmpeg `atempo` speed adjustment), `lib/voiceover-helpers.js`, `lib/tools-voiceover.js` (segment-0 voice-ref chaining when no user reference audio is given), `lib/config.js`, `lib/doctor-bins.js`, `lib/doctor.js`, `lib/brand-templates.js`, `lib/tool-schemas*.js`, `lib/format*.js`, `lib/studio-*.js`, `sidecars/studio/*`, `presets/brand-templates/*.json`, `skills/**/*.md`, and `rules/AGENTS.md`.

### Phase 3: Adversarial Audit, Test Suite, QA & Docs
1. `@team-auditor` audits all code changes line-by-line.
2. `@team-test` updates/authors unit & negative-path tests for workspace isolation, Studio sidecar routing, OS/arch asset mapping, VRAM/RAM quantization tiers, Vulkan->CPU fallback, and TTS daemon lifecycle.
3. `@team-auditor` audits test suites.
4. `@team-qa` runs `node scripts/audit-gate.js` and `npm test -- --bail` (logging to `Logs/npm-test.log`).
5. Update `README.md` and `CHANGELOG.md` (zero historical references, end-user friendly) and write the final implementation summary artifact.

## Edge Cases
- Windows `Win32_VideoController.AdapterRAM` 4 GiB uint32 cap (query registry `qwMemorySize` / `nvidia-smi` / `audiocpp_cli --list-devices --json`).
- Vulkan binary downloaded on a machine without working Vulkan ICD at runtime -> verify with `--list-devices --json` and fall back to CPU portable binary.
- System RAM < 8 GB -> fail fast with actionable error rather than hanging/OOMing on a 5.1 GB `q8_0` GGUF.
- Concurrent tests mutating `.vct-active-workspace.json` or `~/.vct/global.db` -> isolate via `VCT_ACTIVE_WORKSPACE_FILE` and `VCT_GLOBAL_DB_PATH`.

## Verification Strategy
- `node scripts/audit-gate.js -f "<modified_files>"`
- `npm test -- --bail` -> output captured in `Logs/npm-test.log`
- Clean `git status` check ensuring no `.vct/` or `.vct-active-workspace.json` pollution inside `PLUGIN_ROOT`.