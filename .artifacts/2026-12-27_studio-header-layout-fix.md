# Studio Header Layout Fix Plan

**Date:** 2026-12-27  
**Scope:** Quick/Localized UI Fix (CSS layout & responsive wrapping in `sidecars/studio/`)

## Goal

Fix the broken Video Creation Studio `.topbar` header layout when a project is selected (especially at auxiliary side-pane widths around 600–760 px), where `#status-message` (`Synced 02:11 PM`) wraps vertically across multiple lines and clips (`Synce`), `#studio-version` crowds `#workspace-label`, and `.topbar-left` is starved by `#library-switcher-mount` and `.topbar-actions`.

## Root Cause

1. In `sidecars/studio/styles.css` (L166–174), `.topbar` has no `flex-wrap` above `600px`, forcing `.topbar-left`, `.lib-switcher-mount` (`max-width: 260px`), and `.topbar-actions` (`flex-shrink: 0`) onto a single row.
2. In `sidecars/studio/library-styles.css` (L158–168), the wrap breakpoint is `@media (max-width: 600px)`. At widths slightly above `600px` (typical side-pane width ~620–720 px), the switcher pill and action buttons stay on row 1 and squeeze `.topbar-left` severely.
3. Inside `.workspace-sub` (`display: flex; align-items: center; gap: 6px; min-width: 0; overflow: hidden;`), `.engine-tag` has `white-space: nowrap`, while `#status-message` uses only `.mono-dim` with no `white-space: nowrap`, `min-width: 0`, `overflow: hidden`, or `text-overflow: ellipsis`. When squeezed, `#status-message` wraps vertically into narrow lines (`Synce` / `02:11` / `PM`) and clips the right edge via `.workspace-sub { overflow: hidden; }`.
4. `#studio-version` inside `.workspace-row` also relies solely on `.mono-dim` without `white-space: nowrap; flex-shrink: 0;`.

## Implementation Plan

1. **Prevent wrapping/clipping inside `.workspace-row` and `.workspace-sub` (`sidecars/studio/styles.css`):**
   - Give `#studio-version` (or `.workspace-row > .mono-dim`) `white-space: nowrap; flex-shrink: 0;` and ensure `.workspace-name` cleanly truncates (`min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;`).
   - Give `#status-message` (or `.workspace-sub > .mono-dim`) `min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;` so sync status stays on a single line and truncates cleanly with an ellipsis instead of wrapping vertically or clipping mid-letter.
   - Ensure `.engine-tag` and `.sep` use `flex-shrink: 0; white-space: nowrap;`.
   - Ensure `.workspace-row` and `.workspace-sub` stay compact and vertically aligned, keeping full values readable (add/preserve `title` attributes if truncated).
2. **Raise and refine the responsive `.topbar` wrap breakpoint (`sidecars/studio/library-styles.css`):**
   - Raise the `.topbar` wrap breakpoint from `@media (max-width: 600px)` to a width where `.topbar-left`, `.lib-switcher-mount`, and `.topbar-actions` actually fit comfortably on one line (e.g., `@media (max-width: 780px)`), wrapping `.lib-switcher-mount` onto row 2 (`order: 3; width: 100%; max-width: none;`) so `.topbar-left` and `.topbar-actions` share row 1 cleanly with generous horizontal room for the project name, version, engine tag, and sync timestamp.
   - When `.lib-switcher-mount` is empty (`:empty`), collapse it cleanly so no empty row appears when no project/series switcher is mounted.
   - Ensure `.lib-switcher-btn` fills row 2 cleanly and truncates long `Series / Video` names smoothly with ellipsis while keeping the caret visible.
   - Keep wide viewports (`> 780px`) crisp on a single row with bounded `.lib-switcher-mount` (`max-width: 260px`) and proper `min-width: 0` shrinkage.
   - On ultra-narrow viewports (e.g., `<= 420px`), gracefully hide `.sep` + `#status-message` (or tighten padding/gap) if needed so the workspace name and `Engine: ...` remain legible.
3. **Verify edge cases:**
   - Long workspace name + long `Series / Video` name + doctor badge + `Sync` button at `380px`, `480px`, `630px`, `740px`, `820px`, and `920px`.
   - Empty `#library-switcher-mount` (no project selected / no switcher rendered).
   - Sync status updates (`Probing runtimes...`, `Synced 02:11:45 PM`, error messages).
   - Ensure zero horizontal overflow (`scrollWidth <= clientWidth`) at every tested width.

## Verification Strategy

1. Run the existing Studio/repository test suite via `npm test`, saving output to `Logs/npm-test.log`, confirming exit code 0.
2. Perform visual verification by rendering the real `sidecars/studio/index.html` with realistic project data (`everywhere-antigravity`, `v3.1.1`, `Engine: hyperframes`, `Synced 02:11:45 PM`, `Plugin Spotlights / Antigravity Prism Video`, `9/10`, `Sync`) in a headless browser (Playwright/Edge/Chrome if available) across `420px`, `630px`, `740px`, and `920px`, saving PNG screenshots into `Logs/` and inspecting them directly with `read_file`.
3. Also verify zero CSS/JS regressions against `tests/test_sidecar_library_ui.js`, `tests/test_sidecar_ui.js`, and `tests/test_css_guards_and_theme_catalog.js`.
