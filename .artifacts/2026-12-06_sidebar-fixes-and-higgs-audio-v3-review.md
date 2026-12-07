# Review: Sidebar & Project-Directory Path Fixes (`v0.2.2`)

**Date:** 2026-12-06  
**Verdict:** `VERDICT: REJECT` (incomplete; P0 workspace-isolation and config-resolution defects remain)

## Findings

1. **[DEF-01] [P0] Startup-frozen `defaultWorkspace` & DB creation in `sidecars/studio/`**
   - `sidecars/studio/sidecar.json:2-3`, `sidecars/studio/server.mjs:65-75`, `sidecars/studio/handlers.mjs:54-93`, `sidecars/studio/app.js:4,369-384,438-442`
   - When `.vct-active-workspace.json` is absent and workspace env vars are unset, `resolveDefaultWorkspace()` falls back to `process.cwd()` (`<PLUGIN_ROOT>/sidecars/studio`). Because `isPluginRootPath` only checks exact equality with `PLUGIN_ROOT`, `server.mjs` creates `<PLUGIN_ROOT>/sidecars/studio/.vct/vct.db` and freezes `defaultWorkspace` at boot.

2. **[DEF-02] [P0] `server.js` falls back to `~/.vct/vct.db` & `.vct-active-workspace.json` test pollution**
   - `lib/store-schema.js:17-34`, `server.js:27-49`, `lib/mcp-server.js:142-144`, `hooks/hook-utils.js:93-106`, `tests/test_hooks.js`
   - `isPluginRootPath` misses subdirectories of `PLUGIN_ROOT`. Starting `server.js` with `cwd = PLUGIN_ROOT` before MCP `initialize` opens `~/.vct/vct.db` and keeps the store bound there. Running `tests/test_hooks.js` overwrote `<PLUGIN_ROOT>/.vct-active-workspace.json` with a temporary directory.

3. **[DEF-03] [P0] Project-local `dbPath` hijacks `resolveGlobalConfigPath`**
   - `lib/config.js:158-169,229-243,318-327`, `lib/store.js:48-50`
   - Passing `<workspace>/.vct/vct.db` as `dbPath` into `loadConfig` causes `resolveGlobalConfigPath` to return `<workspace>/.vct/vct.json` and auto-create it, bypassing user-level settings in `~/.vct/vct.json`.

4. **[DEF-04] [P0] Relative `projectDir` mismatch, `PLUGIN_ROOT` fallback, and duplicate helper**
   - `lib/tools.js:115-125`, `hooks/pre-tool-use.js:325-329`, `lib/tools-pipeline.js:15-23,229,283`
   - Relative `projectDir` resolves against `process.cwd()` (`PLUGIN_ROOT`) in `lib/tools.js` vs `cwd` in `pre-tool-use.js`. Omitting `projectDir` when `getCwd()` is `PLUGIN_ROOT` writes `.vct/*` into `PLUGIN_ROOT`. Supplying `projectDir` does not update `.vct-active-workspace.json`. `resolveWorkingDir` in `lib/tools-pipeline.js` duplicates `lib/tools.js`.

5. **[DEF-05] [P1] `vct_learn(scope: "global")` and `doctor:summary` siloed per project**
   - `lib/store.js:185-246`, `lib/tools-brand.js:285-330`, `skills/visual-qa-learner/SKILL.md:68`
   - Global learned rules are saved into `<workspace>/.vct/vct.db`, making them invisible across projects.

6. **[DEF-06] [P1] Hook fallback `cwd` & `app.js` workspace change parsing**
   - `hooks/session-start.js:48`, `hooks/pre-invocation.js:39`, `hooks/pre-tool-use.js:414`, `sidecars/studio/app.js:369-384`
   - Hooks lack fallback to `ANTIGRAVITY_PROJECT_ROOT` / `VCT_WORKSPACE_DIR` / `workspaceFolders`; `app.js` only reads string `uris[0]`.

7. **[DEF-07] [P1] Custom `outPath` video renders outside `.vct/` blocked in Studio**
   - `lib/studio-media.js:60-138`, `lib/studio-state.js:195-236`
   - Renders saved outside `<workspaceRoot>/.vct/` (even inside `<workspaceRoot>`) produce `outputMediaUrl: null`.

8. **[DEF-08] [P1] `AGENTS.md` compliance & missing tests**
   - `lib/store-schema.js:39-41` retains legacy `getDefaultDbPath` alias; `lib/tools-pipeline.js:15-23` retains `resolveWorkingDir`. Missing unit tests for `VctStoreRegistry`, `resolveWorkspaceDbPath`, `.vct-active-workspace.json` isolation, and `projectDir` routing.

## Recommended Next Steps

1. Remediate `DEF-01` through `DEF-08` across workspace resolution, config layering, global vs project DB separation, Studio sidecar dynamic resolution, and hook isolation.
2. Replace `audio8` with Higgs Audio v3 powered by `audio.cpp` (`v0.9.7`) with OS/arch binary auto-download, Vulkan/Metal/CPU backend selection, and VRAM/RAM GGUF quantization selection.
3. Audit all changes, author unit/negative-path tests, run `npm test -- --bail` with logs in `Logs/`, and update docs.