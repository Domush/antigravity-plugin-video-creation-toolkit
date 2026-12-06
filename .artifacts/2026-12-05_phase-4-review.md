# Phase 4 Adversarial Code Audit Review

**Date:** 2026-12-05  
**Scope:** Phase 4 deliverables (`presets/`, `lib/presets.js`, `lib/router.js`, `lib/render-adapters.js`, `lib/jianying.js`, `lib/format-render.js`, `lib/doctor-bins.js`, `lib/doctor.js`, `lib/brand-templates.js`, `lib/tools-brand.js`, `lib/tools-pipeline.js`, `lib/tools.js`, `lib/tool-schemas.js`, `lib/format.js`, `lib/cli.js`, `package.json`, `tools/node/canvas_render.mjs`, `tools/node/cdp_client.mjs`, `README.md`, `CHANGELOG.md`).

---

## Audit Pass 1 Summary (`VERDICT: REJECT`)
- Identified 6 findings:
  - `DEF-01` [P0]: `tools/node/canvas_render.mjs` — CDP `Runtime.evaluate` ignored `result.exceptionDetails`.
  - `DEF-02` [P0]: `tools/node/canvas_render.mjs` — Potential orphan browser process on startup timeout/`fetch` failure, missing `child` `"error"` listener, hanging CDP waiters on close, and Windows `profileDir` cleanup race.
  - `DEF-03` [P1]: `lib/tools-pipeline.js` & `lib/render-adapters.js` — Permissive fallback on non-string `outPath`/`jianyingName` and non-array `inputs`.
  - `DEF-04` [P1]: `lib/render-adapters.js` — FFmpeg `concat` ran before `scale`/`pad`, failing on mixed-resolution inputs.
  - `DEF-05` [P1]: `lib/presets.js` & `tools/node/canvas_render.mjs` — `[]` coercion in `listPresets` and `parseFloat` suffix tolerance.
  - `DEF-06` [P1]: `lib/doctor.js` — Approached 500-line ceiling (496 lines).

## Audit Pass 2 Verification (`VERDICT: PASS`)
- Verified `DEF-01` through `DEF-06` remediated cleanly:
  - `evaluateChecked` in `tools/node/cdp_client.mjs` + Playwright `pageerror` checks fail fast on page JS errors.
  - Browser lifecycle management (`terminateBrowserProcess`, `spawn` error listener, WebSocket close/waiter cleanup, and `finally` `maxRetries` cleanup) verified.
  - Fail-fast `TypeError` boundary guards added in `lib/tools-pipeline.js` and `lib/render-adapters.js`.
  - `buildFfmpegPlan` pre-scales/pads each input stream with `setsar=1` prior to `concat`, applying `subtitles` afterward.
  - Strict string/number validation added in `lib/presets.js` and `tools/node/canvas_render.mjs`.
  - `lib/doctor.js` (266 lines) decomposed with `lib/doctor-bins.js` (239 lines).
- Static audit gate passed (`17/17` files, `0` violations), `node --check` passed on all `.js`/`.mjs` files, and all files remain well under the 500-line ceiling.

## Non-Blocking Maintainability Notes (Optional Follow-Up)
1. `lib/render-adapters.js:158,243-280`: Add `composition` string guard directly inside `buildRenderPlan` (already enforced at `lib/tools-pipeline.js` tool boundary).
2. `lib/tools-pipeline.js:401`: Normalize whitespace-only `captionsPath` consistently with `resolveOptionalExistingFile` when `exportJianying: true`.
3. `tools/node/cdp_client.mjs`: Reject outer promise if WebSocket closes before `"open"` without `"error"`, detach `stderr` listener once settled, and optionally capture `Runtime.exceptionThrown` during `Page.navigate`.

## Next Steps
- Proceed to Stage 3a/3b: Author and audit `tests/test_router.js` and `tests/test_render.js`.
- Proceed to Stage 4/5: Execute `npm test`, `npm pack --dry-run`, static checks, and publish final Phase 4 summary artifact.
