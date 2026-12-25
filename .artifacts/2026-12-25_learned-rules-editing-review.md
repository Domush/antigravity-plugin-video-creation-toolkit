# Adversarial Code Review: Learned Rules Updating, Removal, Inline Sidebar Editing & Clipboard Fix

**Date:** 2026-12-25  
**Verdict:** `REJECT` (6 P0 defects, 6 P1 defects, 1 P1 advisory)  
**Scope:** Phases 1–4 & Phase 6 of `.artifacts/2026-12-25_learned-rules-editing.md`

---

## Findings

1. **[DEF-01] [P0] `sidecars/studio/rules-view.js:78-99`, `sidecars/studio/rules-view.js:118-132` — Unchecked HTTP Response Status (`res.ok`) in `saveRuleEdit` and `deleteRule` (Silent Failure / Corrupt Optimistic State):**
   - **Evidence:** `saveRuleEdit` awaits `deps.apiFetch(deps.buildUrl("/api/rules/update"), ...)` (lines 78–89) and immediately overwrites `lastItems`, closes the edit form, clears `draft`, and sets status `Updated rule #${r.id}` without checking `if (!res)` or `if (!res.ok)`. `deleteRule` does the same for `/api/rules/delete` (lines 118–132). Because `apiFetch` (`sidecars/studio/app.js:76-84`) returns the raw `Response` object and does **not** reject on HTTP 4xx/5xx, any HTTP 400 (validation error), 404 (externally deleted rule), 403, or 500 is silently treated as a success — discarding the user's draft or falsely deleting the row in UI state.
   - **Required Fix:** Match `sidecars/studio/monitor-view.js:284-290` and `sidecars/studio/jobs-view.js:202-206`: verify `if (!res) throw new Error("Rules API unavailable");`, safely parse JSON (`try { data = await res.json(); } catch { data = null; }`), and when `!res.ok` throw an `Error` with `data?.error` (or `HTTP ${res.status}`). On `saveRuleEdit` success, update `lastItems` from `data?.rule` when present so server-normalized fields (including `updatedAt`) are reflected. Preserve `draft` and keep the editor open on failure.

2. **[DEF-02] [P0] `lib/tool-schemas.js:207-210` — JSON Schema Contract Violation on `vct_learn.timestamp` (`null` Rejected):**
   - **Evidence:** `timestamp` declares only `type: "string"`. Unlike `maxDurationSec` (`type: ["number", "null"]`, line 97) and `activeBundle` (`type: ["string", "null"]`, line 49), strict MCP schema validators will reject `timestamp: null` even though the description, store layer, and handler explicitly contract `null` as a valid value to clear a timestamp reference.
   - **Required Fix:** Change `type: "string"` to `type: ["string", "null"]` at `lib/tool-schemas.js:208`.

3. **[DEF-03] [P0] `lib/store-rules.js:365-372` — SQLite Mutated Before Series Path/Symlink Containment Guard on Update:**
   - **Evidence:** In `updateLearnedRuleRecord`, the `series` branch runs `UPDATE learned_rules SET ${sqlSet} WHERE id = ?` (line 366) **before** calling `resolveSeriesPaths(worktree, existing.series_id)` (line 368). If `.vct/series/<seriesId>/LEARNED_RULES.md` (or a parent directory) is a symlink or escapes containment, `resolveSeriesPaths` throws *after* SQLite has already committed the mutation, leaving DB and Markdown diverged.
   - **Required Fix:** When `writeFiles && existing.series_id`, call `resolveSeriesPaths(worktree, existing.series_id)` **before** executing the `UPDATE` statement.

4. **[DEF-04] [P0] `lib/tools-brand.js:419-426`, `lib/tools-brand.js:449-453` — Unconditional `.vct/` Creation Before Validating `id` and Patch Fields:**
   - **Evidence:** In `vct_learn` `update` (line 422) and `remove` (line 452), `if (resolvedScope !== "global" && !isGlobalId) store.ensureLibraryInitialized(cwd);` executes *before* validating `id` (positive safe integer) or `update` patch preconditions (`rule`/`category`/`timestamp`). Calling `vct_learn(action: "update", id: null)` / `id: -1` / `id: "abc"` or a no-op/empty patch in an uninitialized directory creates `.vct/` on disk before throwing `TypeError`.
   - **Required Fix:** Validate `id` as a strict positive safe integer and validate `update` patch fields **before** calling `store.ensureLibraryInitialized(cwd)`.

5. **[DEF-05] [P0] `lib/store-rules.js:444-458` — Spurious Project Symlink Guard Blocks Global / Nonexistent-ID Deletes When `.vct/` Exists:**
   - **Evidence:** In `removeLearnedRuleRecord`, lines 445–448 invoke `resolveSafeProjectRulesPath(worktree)` unconditionally whenever `resolvedScope === "project" || resolvedScope === "all"` and `.vct/` exists — *before* checking whether `numId` actually exists in `scope = 'project'`. Deleting a global rule (`id > GLOBAL_RULE_ID_OFFSET`) under default `scope: "all"` or deleting a nonexistent ID fails with a symlink error if `.vct/LEARNED_RULES.md` is a symlink, even though no project rule is touched.
   - **Required Fix:** Query `SELECT id FROM learned_rules WHERE id = ? AND scope = 'project' AND worktree = ?` first; only invoke `resolveSafeProjectRulesPath(worktree)`, execute `DELETE`, and call `writeProjectRulesMarkdown` when a matching project row exists.

6. **[DEF-06] [P0] `lib/studio-rules-actions.js:170-175` — Mismatched Scope with Global-Only ID Returns HTTP 400 Instead of HTTP 404:**
   - **Evidence:** In `createRuleActionHandlers.resolveStores`, `isGlobalOnly` forces `store: null` when a caller passes `scope: "project"` or `scope: "series"` with a global ID (`id > GLOBAL_RULE_ID_OFFSET`) on an initialized workspace, triggering HTTP **400** instead of HTTP **404**.
   - **Required Fix:** Restrict the `isGlobalOnly` shortcut to `rawScope === "global" || ((rawScope === "" || rawScope === "all") && Number.isSafeInteger(numId) && numId > GLOBAL_RULE_ID_OFFSET)`.

7. **[DEF-07] [P1] `sidecars/studio/rules-view.js:54-140` — Missing Re-entrancy Guard (`busyRuleIds.has(r.id)`) in `saveRuleEdit` and `deleteRule`:**
   - **Evidence:** Neither `saveRuleEdit` nor `deleteRule` checks `if (busyRuleIds.has(r.id)) return;` before issuing `apiFetch`.
   - **Required Fix:** Add `if (busyRuleIds.has(r.id)) return;` at the top of both `saveRuleEdit` and `deleteRule`.

8. **[DEF-08] [P1] `sidecars/studio/rules-view.js:145-158`, `sidecars/studio/clipboard.js:115-126` — Clipboard Failure State Immediately Overwritten by Synchronous `rerender()` & Detached Timer Update:**
   - **Evidence:** On `onResult(false)`, `rules-view.js` called `rerender()` immediately, replacing the `"Failed"` button with a fresh `"Copy"` button, while `clipboard.js` mutated the detached node 1400ms later.
   - **Required Fix:** Append the fallback input without replacing the live button (or reflect failed state on the fresh button), and guard the `setTimeout` callback in `clipboard.js` with `if (btn.isConnected === false) return;`.

9. **[DEF-09] [P1] `sidecars/studio/clipboard.js:67` — `setSelectionRange(0, text.length)` Uses Unnormalized Length on CRLF:**
   - **Evidence:** `ta.value = text;` normalizes `\r\n` to `\n`, while `ta.setSelectionRange(0, text.length)` used raw `text.length`.
   - **Required Fix:** Use `ta.setSelectionRange(0, ta.value.length)`.

10. **[DEF-10] [P1] `sidecars/studio/rules-view.js:382-395`, `sidecars/studio/app.js:433-455` — Stale `deps` Closure in `preservedRow` & Missing `resetRulesUiState()` in `app.js:destroy()`:**
    - **Evidence:** Retained form listeners in `preservedRow` closed over the initial `deps` object rather than `lastDeps`, and `app.js:destroy()` omitted `window.VctStudioRules?.resetRulesUiState?.()`.
    - **Required Fix:** Read `lastDeps` inside `rules-view.js` edit/delete handlers and call `window.VctStudioRules?.resetRulesUiState?.()` inside `sidecars/studio/app.js:destroy()`.

11. **[DEF-11] [P1] `sidecars/studio/monitor-view.js:304-310` — Unmanaged `setTimeout` in `#review-notes-copy-btn` Click Handler:**
    - **Evidence:** Rapidly clicking `#review-notes-copy-btn` created overlapping `setTimeout` callbacks without clearing the prior timer handle.
    - **Required Fix:** Track the timer handle outside the listener and call `clearTimeout(...)` before scheduling each reset timer.

12. **[DEF-12] [P1] `lib/studio-rules-actions.js:22-31`, `lib/store-rules.js:66-72`, `lib/store-global.js:91-94,136-139` — Permissive Numeric String Coercion for Rule IDs:**
    - **Evidence:** `Number(rawId)` accepted non-canonical strings such as `" 1 "`, `"1.0"`, and `"1e2"`.
    - **Required Fix:** For string inputs, validate `/^[1-9]\d*$/` before calling `Number()`, and reject non-canonical strings with `TypeError` (store) / HTTP 400 (API).

13. **[DEF-13] [P1] Near-500-Line Ceiling Advisory on Touched Production Files:**
    - **Evidence:** All 21 created/modified production files are under 500 lines (`audit-gate.js`: 0 violations). Notable sizes: `lib/studio-actions.js` (497), `lib/tools-brand.js` (485), `sidecars/studio/app.js` (482), `lib/store-rules.js` (469), `sidecars/studio/monitor-view.js` (465), `lib/studio-state.js` (464), `sidecars/studio/handlers.mjs` (464), `lib/format.js` (456).
    - **Recommended Next Step:** Extract `vct_learn` out of `lib/tools-brand.js` and decompose `lib/studio-actions.js` before further feature growth.

---

## Recommended Next Steps

1. Remediate DEF-01 through DEF-12 cleanly at the root cause.
2. Re-run `node --check` and `audit-gate.js` on all remediated files.
3. Re-submit for Stage 2 re-audit, then proceed to Stage 3a test authoring and Stage 4 QA verification.
