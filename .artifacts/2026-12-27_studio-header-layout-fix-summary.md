# Studio Header Layout Fix Summary

**Date:** 2026-12-27  
**Plan:** [2026-12-27_studio-header-layout-fix.md](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/.artifacts/2026-12-27_studio-header-layout-fix.md)

## Root Cause

When a project was selected in Video Creation Studio at auxiliary side-pane widths just above `600px` (~`601–780px`), `.topbar` kept `.topbar-left`, `#library-switcher-mount`, and `.topbar-actions` forced onto a single row. Inside `.workspace-sub`, `#status-message` lacked `white-space: nowrap`, `min-width: 0`, and ellipsis truncation, so `Synced ...` wrapped vertically across multiple lines and clipped mid-word (`Synce`) via `.workspace-sub { overflow: hidden; }`.

## Modified Files

1. [`sidecars/studio/styles.css`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/sidecars/studio/styles.css) (388 lines, `+6/-3`)
   - Added `overflow: hidden;` to `.workspace-row` and `min-width: 0;` to `.workspace-name`.
   - Added `white-space: nowrap; flex-shrink: 0;` to `#studio-version` and `.workspace-sub .sep`, and `flex-shrink: 0;` to `.engine-tag`.
   - Added `min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;` to `#status-message` so sync status stays single-line and truncates cleanly instead of wrapping or clipping mid-letter.
2. [`sidecars/studio/library-styles.css`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/sidecars/studio/library-styles.css) (184 lines, `+12/-6`)
   - Added `.lib-switcher-mount:empty { display: none; }` so no empty row or gap renders when no project switcher is mounted.
   - Raised the responsive `.topbar` wrap breakpoint from `@media (max-width: 600px)` to `@media (max-width: 780px)`.
   - Inside `@media (max-width: 780px)`, wrapped `.lib-switcher-mount` onto row 2 (`order: 3; width: 100%; max-width: none;`), left-grouped `Series / Video` inside `.lib-switcher-btn` (`width: 100%; justify-content: flex-start;`), bounded series/video segments (`max-width: 45%` / `48%`, `min-width: 0`), and pinned `.lib-caret` right (`margin-left: auto;`).
   - Added `@media (max-width: 440px) { .workspace-sub .sep, #status-message { display: none; } }` so ultra-narrow panes keep workspace name, version, and engine legible.
3. [`sidecars/studio/app.js`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/sidecars/studio/app.js) (486 lines, `+4/-1`)
   - Updated `setStatusText(text)` to keep `statusEl.title = text || "";` in sync with `statusEl.textContent` so truncated status messages remain inspectable on hover (`#workspace-label` already sets `title`).

## Release Preparation (`3.2.0` -> `3.2.1`)

- [`package.json`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/package.json): bumped `"version"` from `"3.2.0"` to `"3.2.1"`.
- [`plugin.json`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/plugin.json): bumped `"version"` from `"3.2.0"` to `"3.2.1"`.
- [`CHANGELOG.md`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/CHANGELOG.md): added end-user-friendly `[3.2.1] - 2026-12-27` entry under `### Fixed`.

## Verification

- **Automated Tests:** `npm test` ([`Logs/npm-test.log`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/Logs/npm-test.log)) passed with exit code `0` (**263/263 pass, 0 fail, 0 skipped**, `8351.1ms`) after the header fix, version bump, and changelog update.
- **Static Audit Gate:** `scripts/audit-gate.js` does not exist in this repository and was skipped.
- **Visual & Bounding-Box Verification:** Rendered the real `.topbar` markup and stylesheets in headless Chrome across `420px`, `630px` (populated & empty), `760px`, `780px`, `781px`, `820px`, and `920px`. Every viewport passed with `scrollWidth <= clientWidth`, single-line `#studio-version` (`verRects=1`), single-line `#status-message` (`status=1`, cleanly hidden at `<= 440px`), full untruncated workspace title, and collapsed empty switcher (`display: none`).
- **Captured Screenshots (inspected directly):**
  - [`Logs/header-verify-420.png`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/Logs/header-verify-420.png)
  - [`Logs/header-verify-630.png`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/Logs/header-verify-630.png)
  - [`Logs/header-verify-630-empty.png`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/Logs/header-verify-630-empty.png)
  - [`Logs/header-verify-760.png`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/Logs/header-verify-760.png)
  - [`Logs/header-verify-820.png`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/Logs/header-verify-820.png)
  - [`Logs/header-verify-920.png`](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/Logs/header-verify-920.png)
  - Note: `/icon.svg` showed a broken-image placeholder in the standalone mock-server screenshots only because the test server served from `sidecars/studio/` rather than the plugin root; the `22x22` icon slot geometry is unchanged.
