# Implementation Summary: HyperFrames Registry Integration (`vct_route` & `vct` CLI)

**Date:** 2026-12-15  
**Plan:** `.artifacts/2026-12-15_hyperframes-registry-integration.md`  
**Review:** `.artifacts/2026-12-15_hyperframes-registry-integration-review.md`

---

## Created Files

- `lib/hyperframes-registry.js` (447 lines)
- `lib/tool-schemas-pipeline.js` (323 lines)
- `lib/tools-route.js` (163 lines)
- `tests/test_hyperframes_registry.js` (427 lines)
- `tests/test_hyperframes_registry_route_cli.js` (439 lines)
- `.artifacts/2026-12-15_hyperframes-registry-integration.md`
- `.artifacts/2026-12-15_hyperframes-registry-integration-review.md`
- `.artifacts/2026-12-15_hyperframes-registry-integration-summary.md`

## Modified Files

- `lib/tool-schemas.js`
- `lib/tools-pipeline.js`
- `lib/tools.js`
- `lib/format-render.js`
- `tools/node/vct_cli.mjs`
- `skills/motion-director/SKILL.md`
- `skills/video-creation-toolkit/SKILL.md`
- `README.md`
- `CHANGELOG.md`
- `plugin.json`
- `package.json`

---

## Implemented & Changed Behavior

- **Portable, Retail-Safe HyperFrames CLI Adapter (`lib/hyperframes-registry.js`):**
  - Implemented `resolveHyperframesCli` with deterministic, machine-agnostic precedence (`HYPERFRAMES_CLI` env override -> `<cwd>/node_modules/.bin` -> `PATH` -> user skills launcher -> `npx --no-install`), Windows `.cmd`/`.bat`/`.exe` shim precedence, `fs.statSync().isFile()` checks, and injectable runners for deterministic testing.
  - Implemented `searchHyperframesRegistry` (`hyperframes catalog --json`) and `installHyperframesRegistryItem` (`hyperframes add <names...> --dir <cwd> --no-clipboard --json`) with strict fail-fast argument validation (rejecting control characters, whitespace/path traversal in `tag`/`names`, option-like `--...` values, and invalid `vars`), line-bounded JSON stdout extraction (`parseRegistryJsonOutput`) failing fast on `{ ok: false }` or `error` payloads, plugin-root mutation protection (`isPluginRootPath`), and opt-in-only `--on-device --yes`.
- **Modular Schema & `vct_route` Decomposition (`lib/tool-schemas-pipeline.js`, `lib/tool-schemas.js`, `lib/tools-route.js`, `lib/tools-pipeline.js`, `lib/tools.js`):**
  - Extracted pipeline tool schemas into `lib/tool-schemas-pipeline.js` and `vct_route` execution into `lib/tools-route.js`, keeping all created and modified source files strictly under the 500-line ceiling.
  - Added `registry_search` (read-only) and `registry_add` (supporting `names` or single-item `id` fallback and recording workspace jobs in `VctStore`) to `vct_route`, plus a `registryHint` on `recommend` responses whenever the `hyperframes` engine is selected.
- **Formatting & CLI Subcommands (`lib/format-render.js`, `tools/node/vct_cli.mjs`):**
  - Extended `formatRoute` to render concise Markdown summaries for `registry_search`, `registry_add`, and `recommend` `registryHint`.
  - Added `vct registry-search` and `vct registry-add` CLI subcommands with multi-word positional query support, explicit conflict checks between `--query` and positionals, strict `--cwd` forwarding, `--vars`, `--force`, and `--json` output.
- **Skills, Documentation & Test Wiring (`skills/motion-director/SKILL.md`, `skills/video-creation-toolkit/SKILL.md`, `README.md`, `CHANGELOG.md`, `plugin.json`, `package.json`):**
  - Updated `motion-director` and `video-creation-toolkit` skills to guide discovering and installing HyperFrames registry blocks/components before hand-building custom visuals.
  - Updated end-user documentation in `README.md`, `CHANGELOG.md`, `plugin.json`, and `package.json`.
  - Authored adversarial unit, contract, CLI, and formatting tests in `tests/test_hyperframes_registry.js` and `tests/test_hyperframes_registry_route_cli.js` and registered both suites in `package.json` (`scripts.test`).

---

## Verification Scope Note

This task followed the **With Tests** workflow scope:
- All created and modified production modules, schemas, CLI handlers, skills, documentation, and test files passed `node --check`, static `audit-gate.js` (**`0 violations detected`** across all 16 files), and `@team-auditor` Stage 2 and Stage 3b reviews (**`VERDICT: PASS`**).
- Existing targeted test suites (`test_router.js`, `test_cli.js`, `test_cli_edge.js`, `test_tools.js`, `test_mcp.js`) passed **`33 / 33`**.
- The two newly authored registry test suites (`tests/test_hyperframes_registry.js` and `tests/test_hyperframes_registry_route_cli.js`) passed Stage 3b static auditing (**`VERDICT: PASS`**) and have **not yet been executed by `@team-qa`** (`npm test`).
