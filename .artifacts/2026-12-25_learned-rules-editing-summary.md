# Final Implementation Summary: Learned Rules Editing & Iframe-Safe Clipboard

**Date:** 2026-12-25  
**Related Plan:** `.artifacts/2026-12-25_learned-rules-editing.md`  
**Related Review:** `.artifacts/2026-12-25_learned-rules-editing-review.md`

---

## Implemented Features

1. **`vct_learn` Full CRUD (`update` & `remove`)**
   - Added `update` and `remove` actions alongside `add` and `list` across `global`, `project`, and `series` scopes.
   - Supports partial updates (`timestamp: ""` / `null` clears to `NULL`, omitted fields preserved).
   - Atomic `LEARNED_RULES.md` regeneration after mutations.
   - Nullable `updated_at TEXT` schema migration.
   - Strict canonical positive ID validation (`parseStrictPositiveRuleId`).
   - `LibraryNotFoundError` / HTTP `404` on missing targets.
   - Global-only routing without creating `.vct/`.
   - `seriesId: null` parity in `collectReadOnlyStudioState`.

2. **Studio HTTP Endpoints & Static Routes**
   - Dual-registered `POST /api/rules/update` and `POST /api/rules/delete` (both `SidecarApp` and standalone HTTP modes) extracted into `lib/studio-rules-actions.js`.
   - Added `/clipboard.js` and `/rules-view.js` static routes served with `BASE_SECURITY_HEADERS`.

3. **Shared Iframe-Safe Clipboard Helper (`sidecars/studio/clipboard.js`)**
   - Executes synchronous `execCommand("copy")` inside the user gesture FIRST (non-`readonly`, focused, `ta.value.length` selection range, cleanup/restore in `finally`, `btn.isConnected` timer guard).
   - Falls back to `navigator.clipboard.writeText()`.
   - Adopted by `rules-view.js`, `jobs-view.js`, `monitor-view.js`, and `brand-preview.js`.
   - Removed `.sr-only-copy-ta` and managed the `monitor-view.js` timer handle.

4. **Inline Sidebar Learned Editing Rules View (`sidecars/studio/rules-view.js`)**
   - Copy action with non-duplicating inline selectable fallback if both clipboard APIs fail.
   - Inline Edit (`ruleText`, `category`, `timestampRef`), `Escape` to cancel, `Ctrl+Enter`/`Cmd+Enter` to save, `res.ok` checking, `busyRuleIds` re-entrancy guard, dynamic `lastDeps`, SSE draft preservation, and external deletion notice.
   - Inline Delete confirmation (`Confirm` / `Cancel`, zero `window.confirm`).
   - `resetRulesUiState()` on video switch and `destroy()`.
   - Dark, light, and high-contrast CSS tokens.

5. **Documentation Updates**
   - Updated `README.md`, `CHANGELOG.md` (`[Unreleased]`), `rules/AGENTS.md`, and `skills/visual-qa-learner/SKILL.md`.

---

## Unit Test Authoring, Shortcut Remediation & Hygiene

- **New test files:**
  - `tests/test_learned_rules_crud.js`
  - `tests/test_sidecar_rules_api.js`
  - `tests/test_sidecar_rules_ui.js`
  - `tests/test_sidecar_lightbox_ui.js` (split from `test_sidecar_ui.js` to stay under 500 lines)
  - `tests/helpers/studio_extensions_helpers.js` (extracted to bring `test_studio_extensions.js` from 580 down to 444 lines)
- **Updated harnesses & repo-wide test hygiene:**
  - `tests/helpers/studio_test_helpers.js` (dynamic `STUDIO_FILES_TO_CHECK` / `STUDIO_STATIC_ROUTES` / `PKG_VERSION`).
  - `tests/helpers/studio_dom_harness.js` (real `removeAttribute`, `readOnly = false` default, loads `clipboard.js` & `rules-view.js` before `overview-view.js`).
  - Reused `BASE_SECURITY_HEADERS`, replaced stale `"0.2.0"` with dynamic `PKG_VERSION`, replaced `setTimeout(r, 20)` with deterministic `waitFor`, derived missing IDs, passed `{ filename }` to `vm.runInContext`, and used explicit `t.skip` for unprivileged Windows symlink `EPERM`/`EACCES` (noting the static `audit-gate.js` `.skip` regex note on those OS-permission guards).

---

## Created & Modified Files (`git status --short`)

### Created (Untracked)
- `.artifacts/2026-12-25_learned-rules-editing.md`
- `.artifacts/2026-12-25_learned-rules-editing-review.md`
- `.artifacts/2026-12-25_learned-rules-editing-summary.md` (this file)
- `lib/studio-rules-actions.js`
- `sidecars/studio/clipboard.js`
- `sidecars/studio/rules-view.js`
- `tests/helpers/studio_extensions_helpers.js`
- `tests/test_learned_rules_crud.js`
- `tests/test_sidecar_lightbox_ui.js`
- `tests/test_sidecar_rules_api.js`
- `tests/test_sidecar_rules_ui.js`

### Modified
- **Docs & Rules:**
  - `CHANGELOG.md`
  - `README.md`
  - `rules/AGENTS.md`
  - `skills/visual-qa-learner/SKILL.md`
- **Package / Core Library:**
  - `package.json`
  - `lib/format.js`
  - `lib/store-global.js`
  - `lib/store-rules.js`
  - `lib/store-schema.js`
  - `lib/store.js`
  - `lib/studio-actions.js`
  - `lib/studio-events.js`
  - `lib/studio-state.js`
  - `lib/tool-schemas.js`
  - `lib/tools-brand.js`
- **Studio Sidecar:**
  - `sidecars/studio/app.js`
  - `sidecars/studio/brand-preview.js`
  - `sidecars/studio/handlers.mjs`
  - `sidecars/studio/index.html`
  - `sidecars/studio/jobs-view.js`
  - `sidecars/studio/monitor-view.js`
  - `sidecars/studio/overview-view.js`
  - `sidecars/studio/styles.css`
- **Tests & Helpers:**
  - `tests/helpers/studio_dom_harness.js`
  - `tests/helpers/studio_test_helpers.js`
  - `tests/test_hyperframes_variables.js`
  - `tests/test_job_worker.js`
  - `tests/test_mcp.js`
  - `tests/test_pipelines.js`
  - `tests/test_sidecar.js`
  - `tests/test_sidecar_app.js`
  - `tests/test_sidecar_brand_ui.js`
  - `tests/test_sidecar_dynamic.js`
  - `tests/test_sidecar_library_ui.js`
  - `tests/test_sidecar_ui.js`
  - `tests/test_sidecar_v2_routes.js`
  - `tests/test_studio_extensions.js`
  - `tests/test_studio_preview_open.js`
  - `tests/test_studio_theme_contracts.js`
  - `tests/test_vct_alignment_and_studio_actions.js`

---

## Verification Results

- **Stage 2 Production Code Audit:** Initial `VERDICT: REJECT` (6 P0 + 6 P1 fixed, logged in `.artifacts/2026-12-25_learned-rules-editing-review.md`) → Re-audit `VERDICT: PASS`.
- **Stage 3b Test Audit:** `VERDICT: PASS` (after fixing `DEF-AUD-01`–`DEF-AUD-04`).
- **Stage 4 `npm test` (`Logs/npm-test.log`):** Exit code `0` — `tests 263 | pass 263 | fail 0 | cancelled 0 | skipped 0 | todo 0 | duration_ms 8420.4981`.
- **Live HTTP Smoke Check:** `GET /clipboard.js` (`200`), `GET /rules-view.js` (`200`), `POST /api/rules/update` (`200` + Markdown updated), `POST /api/rules/delete` (`200` + Markdown updated), all `BASE_SECURITY_HEADERS` present.
- **Headless Chrome Visual QA (480×920 DPR 2, zero console exceptions, zero horizontal overflow):**
  - `Logs/qa-studio-brand-dark.png`
  - `Logs/qa-studio-rules-edit.png`
  - `Logs/qa-studio-rules-delete.png`
  - `Logs/qa-studio-brand-light.png`
  - Inspected and approved by `@team-planner`.

---

## Related Plugin / Global Rule Updates Completed in Same Session

- `antigravity-plugin-suggest-next-steps` `v1.2.3` (`8942e74`, pushed & tagged)
- `antigravity-plugin-agent-team` `v1.0.7` (`d130dde`) & `v1.0.8` (`a1ca581`, pushed & tagged)
- `C:\Users\domus\.gemini\GEMINI.md` line 5 factual-period parenthetical removed.
