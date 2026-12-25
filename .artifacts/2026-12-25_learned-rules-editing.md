# Plan: Learned Rules Updating, Removal, Inline Sidebar Editing & Clipboard Fix

**Date:** 2026-12-25  
**Scope:** Discovery & implementation plan only (no production code, tests, or docs modified yet)  
**Repo:** `antigravity-plugin-video-creation-toolkit` (HEAD `a0af36c`, v3.1.1)

---

## 1. Goal & Acceptance Criteria

1. **`vct_learn` tool & backend CRUD (`update` + `remove`):**
   - Add `action: "update"` to `vct_learn` (schema, handler, markdown formatter, `VctStore`, `VctGlobalStore`, and `store-rules.js`) supporting partial updates to `rule` (`ruleText`), `category`, `timestamp` (`timestampRef`), and (optionally, explicitly validated) cross-scope moves? **Decision:** Update **in-place within the rule's existing scope** (and validate `scope`/`seriesId` filter if supplied) so IDs never change across disjoint SQLite DBs (`vct.db` vs `global.db` with `GLOBAL_RULE_ID_OFFSET = 1_000_000_000`).
   - Support `remove` cleanly across `global`, `project`, `series`, and `all` scopes, regenerating the corresponding `LEARNED_RULES.md` file (workspace or series) atomically.
   - Add dual-registered Studio HTTP/Sidecar endpoints (`POST /api/rules/update`, `POST /api/rules/delete`, and optional `POST /api/rules/add` if desired — scoped strictly to update/delete unless requested otherwise) with strict validation, security headers, and deterministic HTTP error codes (`400`, `404`, `409`, `500`).
   - Record `vct_learn` jobs consistently for `update` and `remove` (matching `add` in `lib/tools-brand.js:402-406`).
2. **Sidebar inline editing + remove on Learned Editing Rules:**
   - Render action controls (**Copy**, **Edit**, **Delete/Remove**) on every `.rule-row` in **Video Creation Studio → Brand → Learned Editing Rules** (`#learned-rules-list`).
   - Clicking **Edit** toggles an inline form directly inside that row (matching `script-view.js` inline edit conventions) for editing `ruleText`, `category`, and `timestampRef` (with **Save**, **Cancel**, keyboard shortcuts `Escape` to cancel and `Ctrl+Enter`/`Cmd+Enter` to save).
   - Clicking **Delete/Remove** shows an explicit inline confirmation (`Remove` / `Cancel`, no `window.confirm` which can be blocked in sandboxed webviews) and deletes via `POST /api/rules/delete`.
   - Preserve in-progress inline edit state across SSE / polling refreshes (do not wipe an open editor when `learnedRules` snapshot refreshes in the background).
   - Re-sync `.vct/LEARNED_RULES.md` (workspace) or `.vct/series/<seriesId>/LEARNED_RULES.md` (series) atomically on every update/remove.
   - Work in both read-write workspaces (`vct.db` + `global.db`) and read-only / no-workspace states (global rules remain editable/removable via `globalStore`, or disabled gracefully when store unavailable).
3. **Fix broken Copy button on Learned Rules (and unify Studio clipboard handling):**
   - Add a **Copy** button on every learned rule row that copies the formatted rule text reliably inside Antigravity's `SIDECAR_UI_ENTRYPOINT_AUX_PANE` webview/iframe and standalone browser mode.
   - Eliminate the duplicated, buggy clipboard implementations across `sidecars/studio/jobs-view.js`, `sidecars/studio/monitor-view.js`, and `sidecars/studio/brand-preview.js` by replacing them with a single shared `sidecars/studio/clipboard.js` helper that fixes async gesture-loss and fallback selection failures.
   - Provide clear transient feedback (`Copied` / `Copy Failed`) and an accessible fallback prompt/manual selection state if both Clipboard API and `execCommand("copy")` are denied by the host webview.

---

## 2. Current Architecture & Exact File Map

### 2.1 Discovery Findings (Key Answers)

1. **Do learned rules have stable IDs?**
   - **Yes.** Both `<workspace>/.vct/vct.db` (`learned_rules`) and `~/.vct/global.db` (`learned_rules`) use `id INTEGER PRIMARY KEY AUTOINCREMENT`.
   - Global rule IDs use a disjoint starting offset `GLOBAL_RULE_ID_OFFSET = 1_000_000_000` (`lib/store-schema.js:20`) so global IDs (`> 1_000_000_000`) never collide with project/series IDs (`<= 1_000_000_000`).
   - Columns in both DBs (`lib/store-schema.js:78-87`, `211-220`): `id`, `scope`, `worktree`, `series_id`, `category`, `timestamp_ref`, `rule_text`, `created_at`.
   - **No ID migration is needed.** Every existing rule already has a stable integer ID, and `lib/studio-state.js:420-423` already sends `{ id, scope, seriesId, category, timestampRef, ruleText, createdAt }` to the UI. (Minor parity fix: `collectReadOnlyStudioState` at `lib/studio-state.js:303-310` omits `seriesId: null`.)
   - **Optional schema addition:** Add nullable `updated_at TEXT` to `learned_rules` in both `initStoreSchema` and `initGlobalSchema` using the existing idempotent `BEGIN IMMEDIATE` + `PRAGMA table_info` + `ALTER TABLE` pattern (`lib/store-schema.js:100-103`, `277-280`), or keep schema unchanged if `updated_at` is not required. Plan recommends adding nullable `updated_at TEXT` so edited rules record modification timestamps cleanly with zero breakage.

2. **Root cause of the "broken copy button on learned rules":**
   - **Finding A (missing controls on Learned Rules):** At HEAD `a0af36c`, `sidecars/studio/overview-view.js:144-170` (`renderLearnedRules`) renders `.rule-row` as **read-only** — it contains only `.rule-meta` (scope badge, category, optional `@ timestampRef`) and `.rule-text`. There are **no Copy, Edit, or Remove buttons** on learned rules in the sidebar, and `sidecars/studio/app.js:225` passes only `{ el }` (not `apiFetch`, `buildUrl`, `setStatusText`, `onRefreshRequested`, or `library`).
   - **Finding B (root cause of broken Studio copy buttons elsewhere):** The existing copy implementations in Studio fail in Antigravity/Electron webview iframes due to four concrete defects:
     - `sidecars/studio/brand-preview.js:190-198` (theme swatch copy) calls `navigator.clipboard.writeText(hex)` with **no fallback** — fails whenever `navigator.clipboard` is undefined or blocked by iframe Permissions Policy.
     - `sidecars/studio/jobs-view.js:19-33` (`copyText`) and `sidecars/studio/monitor-view.js:37-51` (`copyText`, used by `#review-notes-copy-btn` **"Copy Patch Prompt"**) are `async` and `await navigator.clipboard.writeText(text)` **before** falling back to `document.execCommand("copy")`. In Chromium/Electron webviews, once the `await` microtask resolves/rejects, **transient user activation is expired**, causing `document.execCommand("copy")` to return `false`.
     - Neither fallback calls `ta.focus()` or `ta.setSelectionRange(0, text.length)`, and both set `readonly` plus `.sr-only-copy-ta` (`opacity: 0; pointer-events: none; left: -9999px;`, `styles.css:343`), which blocks programmatic selection/copy in stricter webview engines.
     - Note: Studio is an Antigravity `SIDECAR_UI_ENTRYPOINT_AUX_PANE` web app (`sidecars/studio/sidecar.json:16`), **not** a classic VS Code `vscode.WebviewPanel` extension — there is no `extension.js` or `vscode.env.clipboard.writeText` bridge in this package.
   - **Note for caller:** If the user was testing a different/local branch or confusing `#review-notes-copy-btn` ("Copy Patch Prompt" under **Review → Timestamped Notes**) with Learned Editing Rules, unifying clipboard handling in `clipboard.js` and adding Copy/Edit/Remove directly to Learned Editing Rules resolves both.

3. **Existing tooling & audit gate locations:**
   - `.codegraph/`: **Does not exist** in repo root.
   - `scripts/audit-gate.js`: **Not in repo root**; located at `C:\Users\domus\.gemini\config\plugins\domush--agent-team\scripts\audit-gate.js` (and `.ps1`).

### 2.2 File Map & Exact Line Counts (including blank lines)

| File | Lines | Ceiling Risk | Role / Key Symbols |
| :--- | ---: | :---: | :--- |
| `lib/store-schema.js` | 433 | Medium | `GLOBAL_RULE_ID_OFFSET` (20), `initGlobalSchema` (70–139), `initStoreSchema` (144–309); `learned_rules` tables (78–87, 211–220) |
| `lib/store-global.js` | 127 | Low | `VctGlobalStore`: `addGlobalRule` (47), `listGlobalRules` (71), `removeGlobalRule` (90), `countGlobalRules` (102); missing `updateGlobalRule` |
| `lib/store-rules.js` | 359 | Medium | `renderLearnedRulesMarkdown` (79), `writeProjectRulesMarkdown` (93), `writeSeriesRulesMarkdown` (102), `addLearnedRuleRecord` (181), `listLearnedRuleRecords` (237), `removeLearnedRuleRecord` (292); missing `updateLearnedRuleRecord` |
| `lib/store.js` | 421 | Medium | `addLearnedRule` (228), `listLearnedRules` (232), `removeLearnedRule` (236), `countRules` (240); missing `updateLearnedRule` |
| `lib/store-readonly.js` | 101 | Low | `createReadOnlyStoreView`: `listLearnedRules` (63), `countRules` (68) |
| `lib/tool-schemas.js` | 332 | Low | `vct_learn` definition (183–225); `action.enum` currently `["add", "list", "remove"]` |
| `lib/tools-brand.js` | 443 | **High** | `vct_learn` handler (372–441); handles `add`, `remove`, `list` (missing `update`, `remove` does not record job) |
| `lib/format.js` | 444 | **High** | `formatLearn` (87–127); missing `result.action === "update"` branch |
| `lib/studio-actions.js` | 494 | **Critical** | `promoteNoteToRule` (142–165), `createStudioActionHandlers` (391–494); **6 lines from 500 ceiling** |
| `lib/studio-library-actions.js` | 475 | **High** | `mapStudioErrorStatus` (26–33), `normalizeRuleScope` (63–70) |
| `lib/studio-events.js` | 294 | Low | `registerSidecarActionRoutes` (139–189), `handleStandaloneActionRequest` (237–290); dual-registers routes for SidecarApp & standalone HTTP |
| `lib/studio-state.js` | 461 | **High** | `collectReadOnlyStudioState` (303–310), `collectStudioState` (419–423, 451–457) |
| `sidecars/studio/handlers.mjs` | 461 | **High** | `HTML_SECURITY_HEADERS` (43–47), `staticPages` (416–443), `actionHandlers` (445–449) |
| `sidecars/studio/server.mjs` | 424 | Medium | `startStudioServer` (62–403), `wrapSidecarJson` (130–154), delegates action routes to `studio-events.js` |
| `sidecars/studio/index.html` | 287 | Low | Learned Editing Rules panel (226–232), `<script defer>` load list (267–286) |
| `sidecars/studio/overview-view.js` | 282 | Low | `renderLearnedRules` (144–170) — currently read-only, no Edit/Delete/Copy buttons |
| `sidecars/studio/app.js` | 481 | **Critical** | `renderStateSections` (201–258), line 225 calls `renderLearnedRules(state.learnedRules, { el })` — **19 lines from ceiling** |
| `sidecars/studio/monitor-view.js` | 474 | **High** | Duplicated `copyText` (37–51), `#review-notes-copy-btn` handler (313–319), promote-note UI (164–208) |
| `sidecars/studio/jobs-view.js` | 298 | Low | Duplicated `copyText` (19–33), `createCopyBtn` (35–44) |
| `sidecars/studio/brand-preview.js` | 251 | Low | Swatch copy using raw `navigator.clipboard.writeText` with no fallback (190–198) |
| `sidecars/studio/styles.css` | 374 | Low | `.rule-meta` (320), `.rules-list`/`.rule-row`/`.rule-text` (325–327), `.sr-only-copy-ta` (343), `forced-colors` (357–374) |
| `sidecars/studio/library-styles.css` | 178 | Low | `.badge-series` (148), responsive `@media (max-width: 600px)` (159–168) |

**Related Tests:**
- `tests/test_store.js` (476 lines) — store-rules & countRules tests (lines 332–358)
- `tests/test_tools.js` (497 lines) — `vct_learn` tool tests (lines 79, 174–210, 310–333)
- `tests/test_mcp.js` (424 lines) — MCP `tools/list` schema & `vct_learn` stdio calls (lines 38, 73–74, 237, 254, 264, 397, 411)
- `tests/test_library.js` (430 lines) — series-scoped learned rules inheritance (lines 335–342)
- `tests/test_research_format.js` (310 lines) — markdown formatter assertions
- `tests/test_sidecar.js`, `tests/test_sidecar_dynamic.js`, `tests/test_sidecar_library_ui.js` (408 lines), `tests/test_vct_alignment_and_studio_actions.js`
- `tests/test_sidecar_ui.js` (**607 lines — already over ceiling!** Checks `index.html` script order at lines 201–204 and loads `jobs-view.js`/`monitor-view.js` in VM sandbox at lines 168–169)
- `tests/test_sidecar_brand_ui.js` (line 94), `tests/test_sidecar_library_ui.js` (line 369), `tests/test_studio_preview_open.js` (lines 183–184), `tests/test_studio_theme_contracts.js` (lines 51–57) — VM script loaders that must include `clipboard.js`

**Related Documentation:**
- `README.md` (line 100, 117)
- `CHANGELOG.md` (line 19, 164, 166)
- `rules/AGENTS.md` (lines 12, 28)
- `skills/visual-qa-learner/SKILL.md` (lines 3, 53–70)
- `skills/video-creation-toolkit/SKILL.md` (lines 19, 27, 44, 53–56)
- `skills/talking-head-cut/SKILL.md` (line 37)

---

## 3. Phased Implementation Plan

### Phase 1 — Persistence & Core Rule CRUD (`lib/`)
1. **`lib/store-schema.js`:**
   - Optionally add nullable `updated_at TEXT` column to `learned_rules` in both `CREATE TABLE` blocks and idempotent `BEGIN IMMEDIATE` migrations in `initGlobalSchema` and `initStoreSchema` (keep file well under 455 lines).
2. **`lib/store-global.js`:**
   - Add `updateGlobalRule(id, { category = undefined, timestampRef = undefined, ruleText = undefined } = {})`:
     - Validate `id` is a positive safe integer; return `null` if `id <= GLOBAL_RULE_ID_OFFSET` or row not found.
     - Validate at least one editable field (`ruleText`, `category`, `timestampRef`) is provided.
     - Validate `ruleText` (non-empty trimmed string when provided), `category` (non-empty trimmed lowercase string when provided; reject whitespace-only), `timestampRef` (string or `null`; trimmed empty string -> `null`).
     - Update row and `updated_at` (if added), return updated row or `null`.
3. **`lib/store-rules.js`:**
   - Keep helpers concise (or split `renderLearnedRulesMarkdown` / validation helpers if approaching 440+ lines).
   - Add shared `validatePositiveRuleId(id, fnName)` and `validateRulePatch({ category, timestampRef, ruleText }, fnName)`.
   - Export `updateLearnedRuleRecord({ db, globalStore = null, id, scope = "all", worktree, seriesId = null, category = undefined, timestampRef = undefined, ruleText = undefined, writeFiles = true })`:
     - Validate ID, scope (`"all" | "project" | "series" | "global"`), and patch fields (fail fast with `TypeError`).
     - Locate existing rule in `series`, `project`, or `global` (matching `scope` and optional `seriesId` when provided); enforce `id > GLOBAL_RULE_ID_OFFSET` for global store.
     - Update only provided fields (`COALESCE` / explicit bind array), leaving unprovided fields untouched.
     - Re-render and atomically write the affected `LEARNED_RULES.md` (workspace or series) when `writeFiles` is true and target dir exists (respecting `resolveSafeProjectRulesPath` symlink containment guard).
     - Return the updated row object, or `null` if not found.
   - Update `removeLearnedRuleRecord` to reuse `validatePositiveRuleId` and keep existing return semantics (`true` if deleted, `false` if not found).
4. **`lib/store.js`:**
   - Add `updateLearnedRule(id, { scope = "all", worktree = this.cwd, seriesId = null, category = undefined, timestampRef = undefined, ruleText = undefined, writeFiles = true } = {})` delegating to `updateLearnedRuleRecord`.
5. **`lib/studio-state.js`:**
   - Add `seriesId: null` (and `updatedAt: r.updated_at || null` if column added) in `collectReadOnlyStudioState` (303–310) and `updatedAt: r.updated_at || null` in `collectStudioState` (420–423) for DTO parity.

### Phase 2 — `vct_learn` MCP Tool & Formatter (`lib/`)
1. **`lib/tool-schemas.js`:**
   - Update `vct_learn.description` and `action.enum` to `["add", "list", "update", "remove"]`.
   - Update descriptions of `scope` (`'all' is valid for list/update/remove`), `id` (required for `update`/`remove`), `rule`, `category`, `timestamp` (used on `add` and `update`; optional partial updates on `update`).
2. **`lib/tools-brand.js` (watch 443-line count!):**
   - Extract the `vct_learn` handler body into a dedicated helper or module if edits push `tools-brand.js` past ~465 lines (recommended: keep `lib/tools-learn.js` or shared validator helper so `tools-brand.js` actually **shrinks** to ~390 lines!).
   - Add `action === "update"`:
     - Validate `scope` (`"all" | "project" | "series" | "global"`, default `"all"`), `id` (positive safe integer), optional `seriesId`, and at least one of `rule`, `category`, `timestamp` provided (`undefined` means unchanged; `timestamp: null` or `""` clears timestamp).
     - Call `store.ensureLibraryInitialized(cwd)` only when `resolvedScope !== "global"` and workspace needs project/series lookup (avoid creating `.vct/` needlessly when updating a global rule by ID `> GLOBAL_RULE_ID_OFFSET`!).
     - Call `store.updateLearnedRule(...)`. If `null`, throw `LibraryNotFoundError` (or return `{ action: "update", id, scope, seriesId, updated: null }`? **Recommendation:** throw explicit `LibraryNotFoundError` on `update` when rule ID does not exist for fail-fast MCP error reporting; keep `remove` returning `{ action, id, scope, seriesId, removed: boolean }` for strict parity with existing contract unless user requests breaking change).
     - Record job via `store.recordJob` for `update` (and `remove` when `removed === true`, only when workspace library is initialized / rule was non-global or workspace exists).
3. **`lib/format.js`:**
   - Keep concise (444 lines — delegating `formatLearn` to `lib/format-brand.js` (213 lines) keeps `lib/format.js` comfortably under 420 lines!).
   - Format `result.action === "update"` clearly showing ID, Scope, Category, Timestamp (if present), and updated Rule text.

### Phase 3 — Studio HTTP / Sidecar API (`lib/studio-rules-actions.js` + `lib/studio-events.js`)
*(Modular decomposition avoids breaching the 500-line ceiling on `lib/studio-actions.js` at 494 lines!)*
1. **Create `lib/studio-rules-actions.js` (~120 lines):**
   - `updateLearnedRuleAction({ workspaceRoot, store, globalStore, id, scope, seriesId, category, timestampRef, ruleText })`:
     - Validates `id` (positive safe integer -> HTTP 400 on invalid), optional `scope` (`all | global | project | series` -> HTTP 400), optional `seriesId` (`validateLibrarySlug`), and patch fields (non-empty `ruleText` when provided, non-empty `category` when provided, string/null `timestampRef`).
     - Supports global-only updates via `globalStore` when `workspaceRoot` is absent or `.vct/` does not exist (ID `> GLOBAL_RULE_ID_OFFSET`).
     - Throws `MediaSecurityError(..., 404)` when rule ID is not found.
     - Returns `{ ok: true, rule: normalizeRuleDto(updated) }`.
   - `removeLearnedRuleAction({ workspaceRoot, store, globalStore, id, scope, seriesId })`:
     - Same ID/scope/global-store handling; throws `MediaSecurityError(..., 404)` if `removed === false`.
     - Returns `{ ok: true, id: numId, removed: true }`.
   - Export `createRuleActionHandlers({ resolveWorkspace, getStoreForWorkspace, getGlobalStore })`.
2. **`lib/studio-actions.js` (stays <= 496 lines):**
   - Accept optional `getGlobalStore = null` in `createStudioActionHandlers` and spread `...createRuleActionHandlers({ resolveWorkspace, getStoreForWorkspace, getGlobalStore })`.
3. **`sidecars/studio/handlers.mjs`:**
   - Pass `getGlobalStore` into `createStudioActionHandlers(...)` (line 445).
   - Register `/clipboard.js` and `/rules-view.js` in `staticPages` (lines 416–443) with `BASE_SECURITY_HEADERS`.
4. **`lib/studio-events.js`:**
   - Dual-register `POST /api/rules/update` and `POST /api/rules/delete` in **both** `registerSidecarActionRoutes` (SidecarApp mode) and `handleStandaloneActionRequest` (`writeRoutes`, standalone HTTP mode).

### Phase 4 — Shared Clipboard Fix & Sidebar Rules UI (`sidecars/studio/`)
1. **Create `sidecars/studio/clipboard.js` (~75 lines):**
   - Export `window.VctStudioClipboard = { copyText, createCopyBtn }`.
   - `copyText(text)`:
     1. Reject empty/non-string input (`return false`).
     2. **Synchronous gesture-safe path:** Attempt `legacyExecCommandCopy(text)` using a temporary, **focused**, non-`readonly` `<textarea>` positioned off-screen with `opacity: 0` (NOT `pointer-events: none` / `readonly`), calling `ta.focus({ preventScroll: true })`, `ta.select()`, `ta.setSelectionRange(0, text.length)`, saving & restoring prior `activeElement` and selection range.
     3. Wait — choose optimal order cleanly:
        - Try `execCommand("copy")` synchronously **only when** `navigator.clipboard?.writeText` is unavailable **OR** try `navigator.clipboard.writeText(text)` and if it rejects, note Chromium gesture expiration: on modern browsers inside iframes without `clipboard-write`, `execCommand("copy")` **succeeds synchronously during the click handler** whereas `await navigator.clipboard.writeText()` then `execCommand` fails!
        - Best cross-environment pattern: check if `navigator.permissions?.query({ name: "clipboard-write" })`? No (still async). Instead: if `navigator.clipboard?.writeText` exists and `window.isSecureContext`, call it, AND if the Promise rejects, run `legacyExecCommandCopy` — OR run `legacyExecCommandCopy(text)` synchronously first (returns `true` instantaneously in Electron/VS Code/Antigravity webviews & standalone HTTP!) and only fall back to `navigator.clipboard.writeText(text)` if `execCommand` returns `false`. Both orderings should be tested against Node VM mocks and a real Chromium iframe/Electron webview.
        - **If both fail**, return `false` so caller shows `"Copy Failed"` status and offers a one-click selectable read-only input/field fallback (zero silent failures!).
   - `createCopyBtn(el, textToCopy, label = "Copy", { title, onResult } = {})`: standardized button with transient `"Copied"` / `"Failed"` state and timer cleanup guard.
   - *(Optional follow-up decision)*: If Antigravity's aux-pane sandbox blocks **both** Clipboard API and `execCommand("copy")` in live testing, consider a host-side clipboard bridge only if Antigravity exposes a sanctioned sidecar SDK API (avoid shelling out to OS-specific binaries unless explicitly approved).
2. **Refactor existing copy consumers to use `window.VctStudioClipboard` (zero legacy duplication):**
   - `sidecars/studio/jobs-view.js`: remove duplicated `copyText`/`createCopyBtn` (lines 19–44), delegate to `window.VctStudioClipboard` (lines 298 → ~270).
   - `sidecars/studio/monitor-view.js`: remove duplicated `copyText` (lines 37–51), delegate `#review-notes-copy-btn` (313–319) to `window.VctStudioClipboard.copyText` (lines 474 → ~458).
   - `sidecars/studio/brand-preview.js`: replace raw `navigator.clipboard.writeText` (190–198) with `window.VctStudioClipboard.copyText` (lines 251 → ~243).
3. **Create `sidecars/studio/rules-view.js` (~230 lines):**
   - Export `window.VctStudioRules = { renderLearnedRules, resetRulesUiState }`.
   - Maintain lightweight module-level UI state: `editingRuleId` (number | null), `draft` (`{ ruleText, category, timestampRef }`), `confirmDeleteId` (number | null), `busyRuleIds` (`Set<number>`).
   - Render each `.rule-row`:
     - Header/meta row: scope badge (`workspace`, `series: <id>`, `global`), category badge/text, optional `@ <timestampRef>`, and `.rule-actions` toolbar with **Copy**, **Edit**, and **Delete** buttons (accessible `aria-label`s referencing rule ID/scope).
     - Copy payload: clean human-readable text (e.g. `r.ruleText`, or optional formatted string? **Default:** copy `r.ruleText` directly so pasting into prompts/docs gives the rule cleanly, with `title` showing what will be copied).
     - Read mode: `.rule-text` displaying `r.ruleText` via `textContent` (XSS-safe).
     - Edit mode (replaces body of that `.rule-row` inline, preserving open draft across background polling/SSE re-renders):
       - `<textarea>` for `ruleText` (required, trimmed non-empty validation inline)
       - `<input type="text">` for `category` (required non-empty, lowercased on save)
       - `<input type="text">` for `timestampRef` (optional, empty clears to `null`)
       - Inline error message area + **Save** (`POST /api/rules/update`) / **Cancel** buttons
       - Keyboard handling: `Escape` cancels edit (without closing Studio/modal); `Ctrl+Enter` / `Cmd+Enter` submits save.
     - Delete confirmation mode (inline, zero `window.confirm`): clicking **Delete** swaps button to **Confirm Remove** (`btn-danger-soft`) + **Cancel**; confirming posts to `POST /api/rules/delete`.
     - Global rules work even without a workspace `.vct/` dir (when `apiFetch` & `buildUrl` are supplied).
     - If editing rule disappears externally (deleted by MCP tool while open), clear `editingRuleId` and surface a subtle status notice.
4. **`sidecars/studio/overview-view.js`:**
   - Delegate `renderLearnedRules(learnedRules, deps)` to `window.VctStudioRules.renderLearnedRules(learnedRules, deps)` (lines 282 → ~260).
5. **`sidecars/studio/app.js` (keep <= 485 lines!):**
   - Hoist `actionDeps` above line 225 and pass `actionDeps` to `overview?.renderLearnedRules?.(state.learnedRules, actionDeps)` (net 0 or negative lines!).
   - In `hasSectionChanged("learnedRules", ...)`, rely on `rules-view.js` internal draft preservation so background SSE refreshes update other rows without losing active typing/focus.
6. **`sidecars/studio/index.html`:**
   - Add `<script defer src="/clipboard.js"></script>` before `/brand-preview.js`, `/rules-view.js`, `/overview-view.js`, `/monitor-view.js`, `/jobs-view.js`, `/app.js` (preserving `test_sidecar_ui.js:201-204` ordering assertion).
7. **`sidecars/studio/styles.css` (keep <= 415 lines):**
   - Add `.rule-head`, `.rule-actions`, `.rule-edit-form`, `.rule-edit-meta`, `.rule-inline-error`, `.rule-confirm-group` using existing `--vct-*` semantic tokens only (no hardcoded colors, full light/dark + `forced-colors` contrast support).
   - Refine `.sr-only-copy-ta` (remove `pointer-events: none` / use accessible off-screen selectable box) or move transient copy textarea styling to match `clipboard.js`.
   - Ensure narrow sidebar (~480px) layout wraps `.rule-head` and `.rule-actions` cleanly.

### Phase 5 — Update VM Test Loaders & Add Comprehensive Tests
- Update VM sandbox script loaders (zero legacy fallback):
  - `tests/test_sidecar_brand_ui.js`, `tests/test_sidecar_library_ui.js`, `tests/test_sidecar_ui.js`, `tests/test_studio_preview_open.js`, `tests/test_studio_theme_contracts.js` to load `clipboard.js`.
- Update `tests/test_mcp.js` (line 73–74) to assert `vct_learn.inputSchema.properties.action.enum` equals `["add", "list", "update", "remove"]`.
- **Add focused new test suites** (avoiding growth of `test_sidecar_ui.js` [607 lines] and `test_tools.js` [497 lines]):
  - `tests/test_learned_rules_crud.js`: `VctGlobalStore.updateGlobalRule`, `VctStore.updateLearnedRule` / `removeLearnedRule` across `global`, `project`, `series`, `all`, disjoint ID guard (`GLOBAL_RULE_ID_OFFSET`), partial updates preserving untouched fields, clearing `timestampRef` to `null`, atomic `LEARNED_RULES.md` regeneration (project + series), symlink safety, invalid IDs/scopes/empty rule/whitespace category `TypeError`, unknown ID handling, `vct_learn` tool (`update` + `remove` + job recording), `formatLearn` markdown output for `update`.
  - `tests/test_sidecar_rules_api.js`: Standalone HTTP + `SidecarApp` dual-route tests for `POST /api/rules/update` and `POST /api/rules/delete` (200 OK, 400 invalid ID/empty rule/bad scope/bad JSON, 404 unknown ID, 405 wrong method, 403 bad Origin/Host, global rule update/delete without `.vct/`).
  - `tests/test_sidecar_rules_ui.js`: VM DOM tests covering `clipboard.js` (async Clipboard API success, Clipboard API rejection falling back synchronously to `execCommand`, both failing returning `false`, prior focus/selection restored, non-`readonly` + `focus()` + `setSelectionRange()`), `rules-view.js` (Copy/Edit/Delete buttons rendered, inline edit open/validate/save/cancel, `Escape` & `Ctrl+Enter`, inline delete confirm/cancel, XSS escaping via `textContent`, background refresh preserving active draft, external deletion clearing active editor).

### Phase 6 — Documentation Updates (per `AGENTS.md`)
- Update **only directly related** sections, end-user friendly, zero historical references:
  - `README.md` (mention editing/removing learned rules & Studio Brand tab rule management)
  - `CHANGELOG.md` (add entry under next release / Unreleased matching repo style)
  - `rules/AGENTS.md` (mention `vct_learn` `update` / `remove` actions)
  - `skills/visual-qa-learner/SKILL.md` (document `update` & `remove` alongside `add` & `list`, and Studio inline edit/copy/delete)
  - `skills/video-creation-toolkit/SKILL.md` (if `vct_learn` actions are listed)

---

## 4. Edge Cases & Failure Modes

| Edge Case | Mitigation |
| :--- | :--- |
| **Unknown / deleted rule ID** | `store.updateLearnedRule` returns `null` -> `vct_learn` throws `LibraryNotFoundError`; Studio API returns `404`. `removeLearnedRule` returns `false` -> Studio API returns `404`; `vct_learn(remove)` returns `removed: false` (preserving existing contract). |
| **Cross-scope ID collision / wrong scope filter** | `GLOBAL_RULE_ID_OFFSET = 1_000_000_000` guarantees disjoint IDs. Passing `scope: "project"` with a global ID or `scope: "series"` with a different `seriesId` matches 0 rows and returns `null`/`false` (never mutates another scope). |
| **No workspace `.vct/` dir (global rule edit/delete)** | Route `update`/`delete` for global rules (`id > GLOBAL_RULE_ID_OFFSET`) through `globalStore` directly without creating `.vct/` or `vct.db`. |
| **Empty `ruleText` or whitespace `category`** | Rejected fail-fast with `TypeError` (store/tool) / HTTP `400` (API) and inline UI validation error without closing the edit form. |
| **Clearing `timestampRef`** | Passing `timestamp: ""` or `timestamp: null` (or clearing input in Studio) explicitly sets `timestamp_ref = NULL` in SQLite and omits `@ ...` in UI/`LEARNED_RULES.md`. |
| **No-op `update` (zero editable fields passed)** | Fail-fast `TypeError` / HTTP `400` requiring at least one of `ruleText`, `category`, or `timestampRef`. |
| **Partial `update` preserving untouched fields** | Unprovided (`undefined`) fields retain their existing DB values. |
| **Concurrent edits / SSE refresh during inline editing** | `rules-view.js` preserves `editingRuleId` & `draft` in memory; background renders keep the active `<textarea>`/`<input>` DOM mounted (or re-hydrate draft without stealing focus). If the rule ID vanishes from `items`, exit edit mode cleanly and show a status message. |
| **Series deleted or symlinked `LEARNED_RULES.md`** | Reuse `resolveSafeProjectRulesPath` and existing series existence check in `store-rules.js` before rewriting Markdown. |
| **Promoted note sync** | Editing/removing a learned rule leaves `review-notes.json` intact (notes are historical snapshot triggers, not live foreign keys). |
| **Clipboard blocked by Antigravity iframe / Permissions Policy** | `clipboard.js` handles synchronous `execCommand("copy")` + `navigator.clipboard.writeText` fallback, restores focus/selection, never throws unhandled rejections, displays `"Copied"` / `"Failed"` feedback, and supports selectable fallback text if both APIs fail. |
| **XSS / HTML injection in rule text, category, or timestamp** | All DOM nodes built with `textContent` and `.value`; Markdown tables escaped via `escapeMdCell` in `format.js`. |
| **Keyboard shortcut conflicts** | `Escape` cancels edit/delete confirmation; `Ctrl+Enter`/`Cmd+Enter` saves edit; plain `Enter` inserts newline in `<textarea>` and submits inside `<input>`. Stop propagation so monitor shortcuts (`,`/`.`) do not fire while typing (already guarded by `tag === "INPUT" || tag === "TEXTAREA"` in `monitor-view.js:323`). |
| **Light/dark & Windows High Contrast (`forced-colors`)** | All new CSS rules use `--vct-*` semantic tokens only; focus rings included in `@media (forced-colors: active)`. |

---

## 5. Verification Strategy

1. **Static Audit Gate (Pre-handoff):**
   ```powershell
   node "C:\Users\domus\.gemini\config\plugins\domush--agent-team\scripts\audit-gate.js" -f "<comma-separated-modified-and-new-paths>"
   ```
   Confirm `GATE VERDICT: PASS` and **0 files > 500 lines**.
2. **Syntax & Automated Test Suite (output redirected to `Logs/`):**
   ```powershell
   npm test 2>&1 | Tee-Object -FilePath Logs/npm-test.log
   ```
   (Confirm exit code `0`, 0 failures, and add the 3 new test files to `package.json` `scripts.test`.)
   Verify `node --check` on every new/modified `.js`/`.mjs` file (note: repo has no TypeScript build or ESLint config in `package.json`).
3. **Interactive / Visual QA Checklist (Studio UI):**
   - Start standalone Studio (`node sidecars/studio/server.mjs`) or inspect inside Antigravity aux pane.
   - Verify **Learned Editing Rules** under **Brand** tab at ~480px sidebar width in both **dark** and **light** themes:
     - **Copy** button copies text cleanly (verify pasteboard content & transient `"Copied"` state).
     - **Edit** opens inline form cleanly without overflow; test `Escape`, `Ctrl+Enter`, empty-text error, clearing timestamp, and saving category/text changes.
     - Verify `.vct/LEARNED_RULES.md` (and series `LEARNED_RULES.md`) reflects updated/removed rules immediately.
     - **Delete** shows inline confirmation; confirm removes rule from UI, SQLite DB, and Markdown.
     - Verify **Copy Patch Prompt** (`monitor-view.js`), **Job Output Copy** (`jobs-view.js`), and **Theme Swatch Copy** (`brand-preview.js`) still work via shared `clipboard.js`.
     - Verify `vct_learn` MCP tool calls (`add`, `list`, `update`, `remove`) round-trip with Studio SSE refresh.
4. **Final Deliverable Artifact:**
   - Write implementation summary to `.artifacts/2026-12-25_learned-rules-editing-summary.md` listing all created/modified files, behavior changes, and verification results.
