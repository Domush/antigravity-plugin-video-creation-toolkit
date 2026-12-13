# Implementation Summary: VCT v1.0.0 Three-Engine Architecture & Lazy Workspace Isolation

**Date:** 2026-12-13  
**Version:** `1.0.0`

## Summary of Changes

### 1. Three-Engine Architecture (`hyperframes`, `ffmpeg`, `blender`)
- Restricted `VALID_ENGINES` in `lib/config.js`, MCP schemas (`lib/tool-schemas.js`), router (`lib/router.js`), runtime diagnostics (`lib/doctor.js`, `lib/doctor-bins.js`, `lib/format.js`, `lib/studio-state.js`), and render adapters (`lib/render-adapters.js`, `lib/render-voiceover.js`, `lib/tools-pipeline.js`, `tools/node/vct_cli.mjs`) exclusively to `hyperframes`, `ffmpeg`, and `blender`.
- Removed legacy `tools/node/canvas_render.mjs`, `buildRemotionPlan`, `buildCanvasOrScriptPlan`, and `Remotion` CLI probing.
- Migrated all curated `presets/styles/*.json`, `presets/shots/*.json`, and `presets/brand-templates/*.json` plus `skills/motion-director/SKILL.md` and `skills/video-creation-toolkit/SKILL.md` to HyperFrames, FFmpeg, and Blender workflows.
- Streamlined the Studio sidebar UI (`sidecars/studio/index.html`, `sidecars/studio/overview-view.js`) around the three-engine setup and brand motion tokens.

### 2. Zero-Intrusion Hooks & Explicit `.vct/` Initialization
- Removed `SessionStart` (`hooks/session-start.js`) and `PreInvocation` (`hooks/pre-invocation.js`) from `hooks.json` and deleted both files so non-video Antigravity chats receive zero injected VCT context.
- Hardened `openHookStore` (`hooks/hook-utils.js`) and `PreToolUse` (`hooks/pre-tool-use.js`) so hooks only read an existing `.vct/vct.db` and never create `.vct/`, `vct.db`, or active-workspace pointer files during ordinary commands or edits.
- Updated `sidecars/studio/handlers.mjs` to serve read-only Studio state whenever `.vct/` does not exist (regardless of workspace query params) and added `hasStore` + `createReadOnlyStoreView` (`lib/store.js`, `lib/tools.js`, `lib/tools-brand.js`, `lib/tools-research.js`, `lib/tools-media.js`, `lib/tools-pipeline.js`, `lib/tools-script.js`) so read-only MCP calls never create `.vct/` or `vct.db`.

### 3. Release Bump & Verification
- Bumped `package.json`, `plugin.json`, `CHANGELOG.md`, and `README.md` to `1.0.0`.
- Updated test suites (`tests/test_config.js`, `test_doctor.js`, `test_hooks.js`, `test_job_worker.js`, `test_mcp.js`, `test_pipelines.js`, `test_render.js`, `test_router.js`, `test_sidecar_dynamic.js`, `test_sidecar_app.js`, `test_store.js`, `test_vct_alignment_and_studio_actions.js`) and verified all `168/168` tests pass.
