# Adversarial Review: HyperFrames Registry Integration (`vct_route` & `vct` CLI)

**Date:** 2026-12-15  
**Plan:** `.artifacts/2026-12-15_hyperframes-registry-integration.md`  
**Scope:** Adversarial code/documentation audit (Stage 2) and test-suite/contract audit (Stage 3b) for the HyperFrames 400+ block and component registry integration (`With Tests` scope).  
**Final Audit Verdict:** **PASS** (Stage 2 and Stage 3b defects resolved and verified)

---

## Executive Summary

The HyperFrames registry integration introduces a portable CLI adapter (`lib/hyperframes-registry.js`), modular pipeline schema and `vct_route` handler extractions (`lib/tool-schemas-pipeline.js`, `lib/tools-route.js`) keeping all source files under the 500-line ceiling, Markdown output formatting (`lib/format-render.js`), CLI subcommands (`tools/node/vct_cli.mjs`), updated skill/user documentation, and two dedicated unit/contract test suites (`tests/test_hyperframes_registry.js`, `tests/test_hyperframes_registry_route_cli.js`).

Adversarial audits across implementation, documentation, and test suites identified **5 implementation findings** (`DEF-01`–`DEF-05`) and **2 Stage 3b contract/test-suite findings** (`DEF-01`–`DEF-02`). All findings were remediated at their root cause and re-verified to **`VERDICT: PASS`**, with `audit-gate.js` reporting **`0 violations detected`** across all 16 created/modified files.

---

## Code & Documentation Audit Findings & Resolutions (Stage 2)

| ID | Severity | Location | Finding | Resolution & Verification |
| :--- | :--- | :--- | :--- | :--- |
| **`DEF-01`** | **P0** | `lib/hyperframes-registry.js:131-136,154,161,182` | Windows `PATH` and `HYPERFRAMES_CLI` extensionless override resolution could match an extensionless POSIX shim before Windows `.cmd`/`.bat`/`.exe` wrappers, failing under `cmd.exe` / `execBinary`. | Reordered Windows candidate arrays to prioritize `.cmd` (`hyperframes.cmd`, `npx.cmd`, and `${rawOverride}.cmd`/`.bat`/`.exe`) ahead of extensionless POSIX shims across override, workspace `.bin`, `PATH`, and `npx` lookups. **Verified `VERDICT: PASS`.** |
| **`DEF-02`** | **P0** | `lib/hyperframes-registry.js:210-234,290-316` | Control characters (`\r`, `\n`, `\0`) in `query`, `tag`, or `names`, as well as whitespace and path-traversal tokens in `tag`/`names`, posed Windows `cmd.exe` argument-splitting and injection risks. | Added strict fail-fast regex validation rejecting `\r`, `\n`, `\0` in `query` (`309-311`), rejecting whitespace, `\r`, `\n`, `\0`, `/`, `\`, `..`, and leading `-` in `tag` (`296-301`), and rejecting whitespace, `\0`, `/`, `\`, `..`, and leading `-` in `names` (`222-227`). **Verified `VERDICT: PASS`.** |
| **`DEF-03`** | **P1** | `lib/hyperframes-registry.js:24-84` | `parseRegistryJsonOutput` needed tolerance for trailing non-JSON CLI banners/notices (not only leading lines) and explicit fail-fast rejection when a parsed JSON object carried `{ ok: false }` or a string/object `error` payload. | Implemented line-bounded `[i..j]` extraction scanning inward from trailing boundaries when direct `JSON.parse` fails (`38-63`), plus structured error extraction throwing on `parsedPayload.ok === false` or non-empty `error` / `error.message` (`74-84`). **Verified `VERDICT: PASS`.** |
| **`DEF-04`** | **P1** | `lib/hyperframes-registry.js:102-114,167-179` | `resolveHyperframesCli` checked `fs.existsSync` without verifying regular-file status (risking directory collisions) and did not guard non-string/blank `homeDir` inputs before constructing the skills launcher path. | Added `isFileTarget` checking `fs.statSync(candidate).isFile()` when using default `fs.existsSync` (`102-114`), and guarded `homeDir` with `typeof homeDir === "string" && homeDir.trim()` before joining the skills launcher path (`167-179`). **Verified `VERDICT: PASS`.** |
| **`DEF-05`** | **P1** | `tools/node/vct_cli.mjs:309-315,353` | CLI `registry-search` and `registry-add` risked silently defaulting `--cwd ""` to `process.cwd()` via `||` fallback and needed explicit multi-word positional query handling without ambiguous `--query` overlap. | Forwarded `values.cwd !== undefined ? values.cwd : process.cwd()` (`315`, `353`) so empty `--cwd ""` fails fast in the adapter, joined positional search terms with `" "`, and threw `TypeError` when both `--query` and positional terms are passed simultaneously (`309-313`). **Verified `VERDICT: PASS`.** |

---

## Test Suite & Contract Audit Findings & Resolutions (Stage 3b)

| ID | Severity | Location | Finding | Resolution & Verification |
| :--- | :--- | :--- | :--- | :--- |
| **Stage 3b `DEF-01`** | **P0** | `lib/tools-route.js:109-125,149`; `lib/tool-schemas-pipeline.js:194-197` | `vct_route(action: "registry_add")` rejected single-item calls supplying `id` instead of `names`, leaving the shared `id` parameter schema and handler behavior misaligned. | Implemented `const targetNames = names ?? id` single-item fallback in `lib/tools-route.js` (`110-125`, `149`) and updated the `id` property description in `lib/tool-schemas-pipeline.js` (`194-197`) to document the `registry_add` fallback. **Verified `VERDICT: PASS`.** |
| **Stage 3b `DEF-02`** | **P1** | `tests/test_hyperframes_registry_route_cli.js:220-269` | Negative-path tests for `createRouteTools` needed explicit assertions confirming that rejected `vct_route` calls never invoke `binaryRunner` and never mutate the `VctStore` job ledger. | Added assertions capturing `callsBeforeNeg` and `jobsBeforeNeg` before running invalid actions, missing `names`/`id`, invalid `registry_search`/`registry_add` arguments, and plugin-root `cwd` rejections, verifying `runnerCalls.length === callsBeforeNeg` and `ctx.store.listJobs({ limit: 50 }).length === jobsBeforeNeg` (`220-269`). **Verified `VERDICT: PASS`.** |

---

## Static Gate & Syntax Evidence

- **Static Audit Gate (`audit-gate.js`):** Passed with **`0 violations detected`** across all **16** created/modified files (`14` implementation/doc/config files including `package.json`, plus `2` new test files):
  - Created implementation/test files: `lib/hyperframes-registry.js`, `lib/tool-schemas-pipeline.js`, `lib/tools-route.js`, `tests/test_hyperframes_registry.js`, `tests/test_hyperframes_registry_route_cli.js`
  - Modified implementation/doc/config files: `lib/tool-schemas.js`, `lib/tools-pipeline.js`, `lib/tools.js`, `lib/format-render.js`, `tools/node/vct_cli.mjs`, `skills/motion-director/SKILL.md`, `skills/video-creation-toolkit/SKILL.md`, `README.md`, `CHANGELOG.md`, `plugin.json`, `package.json`
- **Syntax & Targeted Suite Status:** Production code, schemas, CLI, and test suites passed `node --check` and `@team-auditor` checks (`VERDICT: PASS`); existing targeted suites (`test_router.js`, `test_cli.js`, `test_cli_edge.js`, `test_tools.js`, `test_mcp.js`) passed `33/33` prior to Stage 4 execution of the two new registry test suites.

---

## Recommended Next Steps

1. **Run `npm test` (Stage 4 QA Execution):** Execute the newly authored `tests/test_hyperframes_registry.js` and `tests/test_hyperframes_registry_route_cli.js` suites alongside all 30 existing test files and archive the output to `Logs/npm-test.log`.
2. **Optional Live Workspace Smoke Test:** Run `vct_route` (`registry_search` and `registry_add`) against an isolated sample HyperFrames workspace to verify end-to-end behavior with a live local `hyperframes` CLI installation.
