# Phase 7 Verification Plan — Packaging & Release Readiness

**Date:** 2026-12-05  
**Plugin ID:** `video-creation-toolkit` (`antigravity-plugin-video-creation-toolkit`)  
**Scope:** Phase 7 — Final end-to-end verification across CI workflow, packaging (`package.json`, `lib/cli.js`, `npm pack --dry-run`), plugin manifests (`plugin.json`, `mcp_config.json`, `hooks.json`, `sidecars/studio/sidecar.json`), CLI `--workspace` / `--global` install simulation, Antigravity plugin discovery layout, and documentation consistency.

---

## 1. Verification Objectives

1. **Manifest & Packaging Parity Audit (`@team-auditor`):**
   - Cross-check `package.json` (`files`, `bin`, `scripts`, `engines`, `version`) against `.github/workflows/publish.yml`, `plugin.json`, `mcp_config.json`, `hooks.json`, `sidecars/studio/sidecar.json`, and `lib/cli.js` (`REQUIRED_FILES`, `REQUIRED_DIRS`, `OPTIONAL_*`).
   - Verify `.github/workflows/publish.yml` runs on Node 22 (`ubuntu-latest`), executes `npm test`, and cleanly handles publishing/release tags without legacy steps.
   - Verify `README.md`, `CHANGELOG.md`, and `.artifacts/2026-12-05_video-creation-toolkit-build-plan.md` reflect Phases 0–7 accurately with zero internal symbol leaks or historical references.
2. **End-to-End Packaging, Install & Discovery QA (`@team-qa`):**
   - Run full `npm test` (15 suites, logging to `Logs/phase7-final-npm-test.log`).
   - Run `npm pack --dry-run` (and/or pack into a temp dir, inspect extracted tarball contents, and test `node <extracted>/server.js install --workspace <tmpDir>` and `--global` with isolated `HOME`/`USERPROFILE` or `--target` so host Antigravity config is never mutated, logging to `Logs/phase7-install-qa.log`).
   - Verify `node server.js --version`, `node server.js --help`, `node tools/node/canvas_render.mjs --help`, and static audit gate across the full `lib/`, `hooks/`, `sidecars/studio/`, `tools/node/`, and `tests/` trees (`Logs/phase7-audit-gate.log`).
   - Verify Antigravity plugin discovery manifest invariants (`plugin.json`, `mcp_config.json`, `hooks.json`, `rules/AGENTS.md`, `skills/*/SKILL.md`, `sidecars/studio/sidecar.json`).
