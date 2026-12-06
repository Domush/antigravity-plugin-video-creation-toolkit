# Phase 4 Implementation Plan — Style Router, Preset Library & Engine Adapters

**Date:** 2026-12-05  
**Plugin ID:** `video-creation-toolkit` (`antigravity-plugin-video-creation-toolkit`)  
**MCP Server Key:** `mcpServers.vct` (`vct_*` tools)  
**Scope:** Phase 4 (`lib/router.js`, `presets/`, `tools/node/canvas_render.mjs`, `vct_route`, `vct_render` with all 6 engine adapters + `exportJianying`, packaging, and documentation updates).

---

## 1. Goal & Agreed Design Decisions

Deliver the Phase 4 routing layer, curated preset library, and deferred `vct_render` execution pipeline so agents can deterministically select engines/presets and execute local renders with brand and storyboard guardrails:

1. **MCP Surface:** Add both `vct_route` (engine/preset routing and preset catalog lookup) and `vct_render` (deterministic local rendering across `ffmpeg`, `hyperframes`, `remotion`, `p5`, `threejs`, and `blender`).
2. **Single-Source Preset Library (`presets/`):**
   - `presets/brand-templates/*.json`: 5 starter brand design systems (`neutral`, `creator`, `tech-promo`, `documentary`, `shorts-vertical`). Update `lib/brand-templates.js` and `vct_brand` (`templateId` enum) to load from `presets/brand-templates/` directly with zero duplicate template definitions.
   - `presets/styles/*.json`: 10–12 curated style recipe cards (spanning `lemo-opuscar`, `opus-video-prompts`, `p5.brush`, `pixelfx`, `three.js`/Rapier, and `blender` CGI tokens, palettes, lighting, camera, and shader/post-FX notes).
   - `presets/shots/*.json`: 10–12 curated motion/shot recipe cards (`word-screen`, `split-versus`, `kinetic-chart`, `browser-tour`, `exploded-callout`, `particle-reveal`, `talking-head-callout`, `lower-third`, `quote-card`, `beat-montage`, etc.).
3. **Canvas/3D Browser Renderer (`tools/node/canvas_render.mjs`):**
   - Renders `.html` scenes for `p5`, `threejs`, and `pixelfx` deterministically via headless Chrome/Edge/Playwright (`findBrowserBinary`) + FFmpeg MP4 muxing, respecting `previewSeconds`, resolution, and FPS.
   - Also supports custom `.js` / `.mjs` Node render scripts (e.g., `ClaudeAnimationBase`-style `render.mjs`) when `entry` is a script path.
4. **Gate & Missing-Runtime Enforcement (`vct_render`):**
   - `requireBrandSystem`: Blocks all `vct_render` calls if no brand design system exists for `projectDir`, directing the caller to `vct_brand(action: "init")`.
   - `requireStoryboardGate`: Allows short smoke tests (`0 < previewSeconds <= config.smokeTestSeconds`) before a storyboard exists, and blocks full renders (`previewSeconds` omitted or `> config.smokeTestSeconds`) until `vct_storyboard` shots/contact sheet are saved.
   - Missing runtimes: Fails fast with the exact `vct_doctor` install command and a `lib/router.js`-recommended available fallback engine—never silently switching engines.
5. **JianYing / CapCut Draft Export (`exportJianying`):**
   - When `exportJianying: true`, generates `<outDir>/<name>.jianying/draft_content.json` and `draft_meta_info.json` referencing the rendered media, timeline dimensions/FPS, and optional storyboard/caption tracks.

---

## 2. Architecture & File Plan

### New Files
- `presets/brand-templates/{neutral,creator,tech-promo,documentary,shorts-vertical}.json`
- `presets/styles/*.json` (10–12 curated style recipe cards)
- `presets/shots/*.json` (10–12 curated shot recipe cards)
- `lib/presets.js`: Loads, validates, caches, and queries `presets/{brand-templates,styles,shots}/*.json` (all files < 500 lines).
- `lib/router.js`: Maps `(contentType, aesthetic, inputs, availableRuntimes, aspectRatio)` to primary engine, availability, fallback engine + install command, style/shot presets, brand template, and recommended pipeline steps.
- `lib/render-adapters.js`: Pure command builders and local executors for `ffmpeg`, `hyperframes`, `remotion`, `p5`, `threejs`, and `blender` (using `execFile` / `spawn` argument arrays only, never shell interpolation).
- `lib/jianying.js`: Pure JianYing/CapCut `draft_content.json` and `draft_meta_info.json` generator and writer.
- `tools/node/canvas_render.mjs`: Headless browser frame-by-frame capture + FFmpeg MP4 muxer for `.html` `p5`/`threejs`/`pixelfx` scenes, with deterministic temp directory cleanup on success/failure.
- `tests/test_router.js` and `tests/test_render.js`: Unit, boundary, and negative-path test suites using mocked runners/temp dirs (`VCT_DB_PATH`) so `npm test` remains 100% deterministic in CI without GPU/Blender/Remotion/HyperFrames.

### Modified Files
- `lib/brand-templates.js`: Load starter brand templates from `presets/brand-templates/*.json` (single source of truth, freezing returned copies).
- `lib/tool-schemas.js`: Add `"neutral"` to `vct_brand.templateId`; add `vct_route` and `vct_render` schemas.
- `lib/tools-pipeline.js` & `lib/tools.js`: Wire `vct_route` and `vct_render` handlers with dependency injection (`doctorRunner`, `binaryRunner`, `nodeRunner`, `browserFinder`) for testability.
- `lib/format.js`: Add `formatRoute` and `formatRender` Markdown formatters.
- `lib/doctor.js`: Ensure `threejs` / `p5` canvas capability alignment (`browser` + `ffmpeg`) and install hints are complete.
- `package.json` & `lib/cli.js`: Add `"presets"` to `package.json` `files` and `lib/cli.js` `REQUIRED_DIRS`.
- `README.md`, `CHANGELOG.md`, and `.artifacts/2026-12-05_video-creation-toolkit-build-plan.md`: Update end-user docs and status header to reflect Phase 4.

---

## 3. Edge Cases & Guardrails

1. **Windows / POSIX Path & `.cmd` Handling:** Resolve `npx.cmd` via `ComSpec` on `win32` (reusing `resolveExecInvocation` patterns from `lib/doctor.js`), handle spaces/UTF-8 in `entry`/`outPath`, and never use shell string interpolation.
2. **500-Line Source Ceiling:** Keep every JS/MJS module cleanly decomposed under 500 lines (`lib/presets.js`, `lib/router.js`, `lib/render-adapters.js`, `lib/jianying.js`, `lib/tools-pipeline.js`).
3. **CI Determinism:** Pure argument-builder unit tests + injected `binaryRunner`/`nodeRunner`/`doctorRunner` tests ensure all tests pass on Ubuntu CI without Blender, Chrome, Remotion, or HyperFrames installed.
4. **Temp Cleanup:** `canvas_render.mjs` must always clean temporary PNG frame directories in `finally` blocks even when browser launch or FFmpeg fails.
5. **Pre-Handoff Static Gate:** Run `node scripts/audit-gate.js -f "<files>"` (or inspect if script exists—verify in repo) and `npm test` + `npm pack --dry-run`.

---

## 4. Verification Strategy

1. **Adversarial Audit (`@team-auditor`):** Full line-1-to-EOF audit of all new and modified Phase 4 files for zero stubs, P0 fail-fast validation, path safety, 500-line ceiling, and zero legacy duplication.
2. **Adversarial Test Authoring (`@team-test`) + Test Audit (`@team-auditor`):** Comprehensive unit, boundary, and negative-path tests covering `presets`, `router`, `render-adapters`, `jianying`, `canvas_render.mjs` CLI/arg validation, `vct_route`, `vct_render` gates/fallbacks, and MCP end-to-end tool dispatch.
3. **QA Execution (`@team-qa`):** Run `npm test` (logs to `Logs/`), `npm pack --dry-run` (verifying `presets/` included and zero test/log leaks), `node server.js --version`, and static checks.
