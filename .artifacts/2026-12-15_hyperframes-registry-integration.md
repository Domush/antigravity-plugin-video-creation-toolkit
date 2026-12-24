# Plan: HyperFrames Registry Integration (`vct_route` & `vct` CLI)

**Date:** 2026-12-15  
**Scope & Verification Rigor:** **With Tests** (Code -> Adversarial Audit -> Test Authoring -> Test Audit)  
**Goal:** Expose HyperFrames' 400+ block and component registry (`hyperframes catalog` / `hyperframes add`) inside `video-creation-toolkit` via `vct_route` (`registry_search`, `registry_add`), `vct` CLI subcommands (`registry-search`, `registry-add`), and updated `motion-director` / `video-creation-toolkit` skills and documentation.

---

## Phase 1 — Core Registry Adapter (`lib/hyperframes-registry.js`)

1. **Portable, Retail-Safe HyperFrames CLI Resolution**
   - Implement `resolveHyperframesCli({ cwd, env, fileExists })` with deterministic, system-agnostic precedence:
     1. Explicit `HYPERFRAMES_CLI` environment override (when configured).
     2. Workspace-local binary (`<cwd>/node_modules/.bin/hyperframes` or `.cmd` on Windows).
     3. `hyperframes` binary resolved on `PATH`.
     4. Standard user skills launcher under `os.homedir()` (if present).
     5. `npx` / `npx.cmd` `--no-install hyperframes` fallback.
   - Reuse `resolveExecInvocation` (`lib/doctor-bins.js`) and `execBinary` / `buildMediaChildEnv` (`lib/media.js`) with array arguments only—zero shell interpolation (`shell: false` / safe `.cmd` handling) and zero hardcoded machine-specific paths.
   - Accept an injectable `binaryRunner` / `execFn` option for deterministic unit and contract testing without spawning external processes.

2. **Registry Search (`searchHyperframesRegistry`)**
   - Signature: `searchHyperframesRegistry({ cwd, query, type, tag, onDevice, limit, env, binaryRunner })`.
   - Wraps `hyperframes catalog --json` with optional `--type`, `--tag`, and `--query` arguments.
   - Only passes `--on-device --yes` when `onDevice === true` is explicitly supplied by the caller (never triggered silently).
   - Performs fail-fast validation on `type` (`"block"` / `"component"` or allowed registry types), `tag` (non-empty string, rejecting option-like `--...` values), `query` (string), `onDevice` (boolean), and `limit` (positive finite integer).
   - Strictly parses JSON stdout (reusing `parseLastJsonObjectLine` or strict `JSON.parse` with structured fallback error reporting) and applies `limit` cleanly.

3. **Registry Item Installation (`installHyperframesRegistryItem`)**
   - Signature: `installHyperframesRegistryItem({ cwd, names, vars, force, env, binaryRunner })`.
   - Wraps `hyperframes add <names...> --dir <cwd> --no-clipboard --json`, appending `--vars <json>` and `--force` when specified.
   - Fail-fast guards:
     - Validates `names` as a non-empty array of valid registry identifiers (rejecting empty strings, whitespace-only values, path-traversal tokens, and option-like `--...` flags).
     - Validates `cwd` exists and is not the plugin's own root directory (`PLUGIN_ROOT` mutation guard).
     - Rejects non-plain-object `vars` (e.g., arrays, primitives, `null`).
   - Parses structured JSON response and surfaces clean installation metadata (installed paths, skipped/overwritten items, and dependency notes).

---

## Phase 2 — Modular Schema & `vct_route` Handler Refactor (500-Line Ceiling Compliance)

1. **`lib/tool-schemas-pipeline.js` & `lib/tool-schemas.js` (currently 495 lines)**
   - Extract `PIPELINE_TOOL_DEFINITIONS` (including `vct_route` and related pipeline tool schemas) out of `lib/tool-schemas.js` into a focused `lib/tool-schemas-pipeline.js` module (matching the existing `lib/tool-schemas-script.js` pattern) so every file remains well under the 500-line ceiling.
   - Extend `vct_route` schema:
     - Expand `action` enum to include `"registry_search"` and `"registry_add"`.
     - Add optional parameters: `type`, `onDevice`, `limit`, `names`, `vars`, `force` (preserving existing `query`, `tag`, `cwd`, and routing parameters).

2. **`lib/tools-route.js` & `lib/tools-pipeline.js` (currently 490 lines)**
   - Extract the `vct_route` handler from `lib/tools-pipeline.js` into `lib/tools-route.js` and wire exports cleanly in `lib/tools-pipeline.js` / `lib/tools.js`.
   - Add `registry_search` and `registry_add` dispatch branches in `lib/tools-route.js`:
     - `registry_search`: invokes `searchHyperframesRegistry` with validated workspace `cwd` and filter parameters.
     - `registry_add`: invokes `installHyperframesRegistryItem` and records a job/action entry in the SQLite job store (`store`) alongside `recommend`.
     - `recommend`: when the routed engine resolves to `hyperframes`, include a concise registry discovery hint pointing to `vct_route` (`registry_search` / `registry_add`).

3. **`lib/format-render.js`**
   - Update `formatRoute` to render clean, concise Markdown summaries for `registry_search` (result count, item name, type, tags, and summary) and `registry_add` (installed item names, target directory, written files, and overwrite status) with zero raw binary or unbounded log dumps.

---

## Phase 3 — CLI & Documentation Updates

1. **`tools/node/vct_cli.mjs` (currently 296 lines)**
   - Add `registry-search` and `registry-add` CLI subcommands mapping flags (`--query`, `--type`, `--tag`, `--on-device`, `--limit`, `--names`, `--vars`, `--force`, `--cwd`, `--json`) to `searchHyperframesRegistry` / `installHyperframesRegistryItem` and `formatRoute`.
   - Extract helper utilities into a dedicated module under `lib/` or `tools/node/` if `tools/node/vct_cli.mjs` approaches ~400 lines.

2. **Skills & End-User Documentation**
   - Update `skills/motion-director/SKILL.md` and `skills/video-creation-toolkit/SKILL.md` to document discovering and installing HyperFrames registry blocks/components before hand-building custom visual effects.
   - Update `README.md`, `CHANGELOG.md`, `plugin.json`, and `package.json` `"description"` with end-user friendly descriptions of HyperFrames block and component registry search/installation (strictly adhering to `AGENTS.md`: zero internal method/variable names and zero historical references).

---

## Phase 4 — Adversarial Audit & Test Authoring

1. **Code & Documentation Adversarial Audit (`@team-auditor`)**
   - Review all created and modified production, schema, CLI, skill, and documentation files line-by-line from line 1 to EOF against `rules/coding-standards.md`, `rules/AGENTS.md`, and `AGENTS.md`.
   - Output review findings to `.artifacts/2026-12-15_hyperframes-registry-integration-review.md`.

2. **Test Authoring (`@team-test`) & Test Suite Audit (`@team-auditor`)**
   - Author unit, boundary, negative-path, CLI, and MCP JSON-RPC contract tests in `tests/test_hyperframes_registry.js` and `tests/test_router.js` using deterministic mocked CLI runners and isolated temporary directories (`fs.mkdtempSync` with `try/finally` cleanup).
   - Wire `tests/test_hyperframes_registry.js` into `package.json`'s `"test"` script.
   - Submit the authored test suite to `@team-auditor` for test-standards verification (`rules/testing-standards.md`).

---

## Edge Cases & Guardrails

- **Missing HyperFrames CLI:** Fails fast with an explicit diagnostic error instructing the user to install HyperFrames (`npm install --save-dev hyperframes`) or set `HYPERFRAMES_CLI`.
- **Option-Injection Protection:** Any `--...`-prefixed value in `names` or `tag` (or unsafe whitespace/traversal tokens in `names`) is rejected fail-fast before spawning a child process.
- **Opt-In On-Device Model Download:** `--on-device --yes` (which triggers a ~33 MB local embedding model download in HyperFrames) is never passed implicitly; it requires explicit `onDevice: true`.
- **Windows `.cmd` & Paths with Spaces:** Always invoke binaries via `resolveExecInvocation` and argument arrays so `.cmd` wrappers and workspace paths containing spaces execute reliably without shell injection.
- **Non-JSON Stdout / Non-Zero Exit:** Surfaces HyperFrames' diagnostic stderr/stdout (including `Fix:` hints when present) in a structured `Error` instead of crashing with opaque JSON syntax errors.
- **Plugin-Root Mutation Guard:** `registry_add` rejects execution when `cwd` resolves to the plugin repository root, protecting package source files from accidental component writes.
- **500-Line Source Ceiling:** Every modified and newly created `.js` / `.mjs` file stays strictly below 500 lines (`lib/tool-schemas.js` and `lib/tools-pipeline.js` reduced via modular extraction).

---

## Verification Strategy

1. **Static Audit Gate:** Run `node C:\Users\domus\.gemini\config\plugins\domush--agent-team\scripts\audit-gate.js -f "<comma-separated-paths>"` and confirm `GATE VERDICT: PASS`.
2. **Adversarial Code & Test Audits:** Resolve any `@team-auditor` findings to `VERDICT: PASS` for both production code and authored tests; record findings in `.artifacts/2026-12-15_hyperframes-registry-integration-review.md`.
3. **Full Test Suite Execution (`@team-qa`):** Run `npm test` (writing output to `Logs/npm-test.log`) and verify 100% passing tests with zero skipped cases and zero warnings.
4. **Final Summary Artifact:** Write `.artifacts/2026-12-15_hyperframes-registry-integration-summary.md` listing all created/modified files and verified behavior.
