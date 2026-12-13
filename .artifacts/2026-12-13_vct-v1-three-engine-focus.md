# Plan: VCT v1.0.0 Three-Engine Architecture & Lazy Workspace Isolation

**Date:** 2026-12-13  
**Scope:** `antigravity-plugin-video-creation-toolkit` (`main` + `gh-pages`) & sibling `plugin-shorts`

## Goal
Focus Video Creation Toolkit exclusively on **HyperFrames**, **FFmpeg**, and **Blender**, remove intrusive session hooks and unwanted `.vct/` / `vct.db` creation in unrelated workspaces, optimize presets/routing/Studio around the three engines, bump VCT to `1.0.0` (updating docs + GH Pages website), commit cleanly without tags, and verify `plugin-shorts` end-to-end with a screenshot-less plugin review.

## Architecture & Implementation Phases

### Phase 1: Remove Intrusive Hooks & Prevent Unwanted `.vct/` + `vct.db` Creation
1. **`hooks.json` & `hooks/`:**
   - Remove `SessionStart` (`hooks/session-start.js`) and `PreInvocation` (`hooks/pre-invocation.js`) from `hooks.json` and delete those two files (per zero-legacy rule) so non-video Antigravity sessions receive zero injected VCT noise.
   - Keep `PreToolUse` (`hooks/pre-tool-use.js`) as a pure passive guardrail for `.vct/brand-design-system.json`, binary media overwrites, and `vct_render` storyboard gates:
     - Update `openHookStore(cwd, env)` in `hooks/hook-utils.js` to return `null` unless the resolved workspace SQLite file (`dbPath`) **already exists** on disk (never creating `<cwd>/.vct/` or `<cwd>/.vct/vct.db`).
     - In `hooks/pre-tool-use.js`, only call `recordActiveWorkspace` inside `inspectVctRenderCall` (never on generic `run_command` or `write_file`).
2. **Studio Sidecar & MCP Store Isolation (`sidecars/studio/handlers.mjs`, `lib/store.js`, `lib/tools.js`, `lib/tools-*.js`):**
   - In `sidecars/studio/handlers.mjs` (`getPublicState`, `postDoctorRefresh`), serve `collectReadOnlyStudioState` whenever `.vct/` does not exist in `workspaceRoot` (regardless of whether `?workspace=` was explicitly passed or resolved from `defaultWorkspace`).
   - Add `hasExistingStore(cwd)` / read-only helpers to `VctStoreRegistry` / `lib/tools.js` so read-only MCP calls (`vct_doctor`, `vct_probe`, `vct_route`, `vct_status(get|list)`, `vct_brand(get|template_list)`, `vct_script(get)`, `vct_storyboard(get)`, `vct_learn(list)`) inspect disk / `VctGlobalStore` or existing `.vct/vct.db` without ever creating a new `.vct/` directory or DB. Only explicit mutating project actions (`vct_brand(init|set|clone_style)`, `vct_script(save|...)`, `vct_storyboard(save_shots|contact_sheet)`, `vct_voiceover`, `vct_render`, `vct_qa`, `vct_research`, `vct_transcribe`, `vct_beat_sync`, `vct_learn(add)`) initialize `<cwd>/.vct/vct.db`.

### Phase 2: Prune Legacy Engines to `hyperframes`, `ffmpeg`, `blender`
1. **`lib/config.js`, `lib/doctor.js`, `lib/doctor-bins.js`, `lib/format.js`:**
   - Restrict `VALID_ENGINES` to `Set(["ffmpeg", "hyperframes", "blender"])`.
   - Remove Remotion CLI probing, `remotionShotcraft`, `p5BrushAnimation`, `threejsCanvas` capability flags, and legacy engine hints from `doctor.js`, `doctor-bins.js`, `format.js`, and `studio-state.js`.
2. **`lib/render-adapters.js`, `lib/render-voiceover.js`, `lib/tool-schemas.js`, `tools/node/vct_cli.mjs`:**
   - Remove `buildRemotionPlan`, `buildCanvasOrScriptPlan`, and `tools/node/canvas_render.mjs` (zero legacy code). Check if `tools/node/browser_http.mjs`, `browser_capture.mjs`, `safe_zone_probe.mjs`, `contact_sheet.mjs` remain clean for `vct_storyboard` contact sheets.
   - Update `lib/tool-schemas.js` (`vct_brand`, `vct_route`, `vct_render`, `vct_doctor`) removing removed engine enums and legacy `dataPath` parameter.
   - Update `tools/node/vct_cli.mjs` default render engine to `hyperframes`.
3. **`lib/router.js` (`vct_route`):**
   - Update `FALLBACK_CHAINS`: `blender -> ["hyperframes", "ffmpeg"]`, `hyperframes -> ["ffmpeg"]`, `ffmpeg -> []`.
   - Route web motion, SaaS UI, 2D canvas/p5-style brush/pixel/editorial infographics, WebGL/Three.js-style interactive canvas visuals cleanly to `hyperframes`; CGI/CAD/PBR to `blender`; rough cuts/concat/transcode/captions to `ffmpeg`.

### Phase 3: Optimize Workflow, Presets, Studio UI & Skills Around the 3 Engines
1. **`presets/`:**
   - Upgrade all web motion / UI / diagram / shader style & shot presets (`presets/styles/*.json`, `presets/shots/*.json`) to use `hyperframes` / `ffmpeg` / `blender` cleanly (zero references to `remotion`, `template`, `p5`, `threejs` engines), keeping `blender-exploded-hardware` & `exploded-callout` on `blender`, rough-cut/concat friendly shots on `ffmpeg`/`hyperframes`, and rich HTML/SVG/Canvas2D/WebGL compositions on `hyperframes`.
   - Ensure `presets/brand-templates/*.json` cleanly support HyperFrames motion defaults, captions, SFX, and safe zones (`defaultEngine: "hyperframes"` awareness).
2. **`sidecars/studio/` (`index.html`, `overview-view.js`, `styles.css`, `app.js`):**
   - Streamline Studio UI runtime health pills (`FFmpeg`, `FFprobe`, `Python`, `Whisper`, `librosa`, `yt-dlp`, `HyperFrames`, `Chrome / Browser`, `Blender`, `Higgs Audio v3` — 10 crisp pills without Remotion) and surface active 3-engine workflow badges cleanly in the topbar/monitor/empty states (`HyperFrames`, `FFmpeg`, `Blender`).
3. **`skills/*/SKILL.md`:**
   - Align `video-creation-toolkit`, `motion-director`, `brand-griller`, `talking-head-cut`, `visual-qa-learner`, `yt-research` exclusively around HyperFrames (HTML/GSAP/Canvas/WebGL + `hyperframes check` + `hyperframes snapshot`), FFmpeg, and Blender, noting `.vct/` is initialized only when starting a video project (`vct_brand` `init`/`set` or production tools).

### Phase 4: Bump VCT to `1.0.0`, Update Docs, Tests, Website (`gh-pages`) & Verify `plugin-shorts`
1. Update `package.json` & `plugin.json` to `1.0.0`, update `README.md` & `CHANGELOG.md` (zero historical references, end-user friendly per `AGENTS.md`), update all affected unit tests (`tests/test_router.js`, `tests/test_hooks.js`, `tests/test_doctor.js`, `tests/test_render.js`, `tests/test_sidecar*.js`, `tests/test_vct_alignment_and_studio_actions.js`, `tests/test_tools.js`) including new tests proving read-only MCP/Studio/hook calls NEVER create `.vct/` or `vct.db`, then run `npm test` (logged to `Logs/npm-test.log`).
2. Reinstall/update the local Antigravity plugin if appropriate, update `gh-pages` website data/components (`src/data/engines.js`, `src/data/workflows.js`, `src/data/siteContent.js`, `src/data/tools.js`, `src/data/liveFallback.json`, `src/components/RouterPlayground.jsx`, etc.), run `npm run build` on `gh-pages` to verify cleanly, and commit both `main` and `gh-pages` **without tagging or pushing**.
3. Update `C:\GitHub\plugin-shorts` (`README.md` VCT `v1.0.0+` note, verify `vct-bridge.mjs` / `shorts-pipeline.mjs`), archive Context Mode into `dist/Domush/antigravity-plugin-context-mode/v2.1.1/`, find a plugin in `dist/registry.json` with **zero README screenshots**, run its full `facts -> storyboard -> voiceover -> master -> render -> qa -> audit-gate.ps1` pipeline, visually inspect its snapshots & QA frames via `read_file` to verify the velocity-bar fallback looks bold and clean, run `npm test` + `lint:syntax`, and commit cleanly without tagging or pushing.
