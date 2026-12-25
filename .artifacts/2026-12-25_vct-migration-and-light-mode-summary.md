# Final Summary: VCT v1→v2 Profile Migration & Studio Host-Token Theming

**Date:** 2026-12-25
**Package Version:** `3.1.0` (unchanged; changelog notes added under `## [Unreleased]`)

## Implemented Behavior

### Bug 1 — Custom Brand Color Tokens & Complete v1→v2 Migration
- Introduced `lib/color-tokens.js` as the single source of truth for `UNSAFE_KEYS`, `DISALLOWED_COLOR_KEYS`, `COLOR_KEYS_REQUIRED`, `COLOR_KEYS_ALLOWED`, `RESERVED_COLOR_VAR_SLUGS`, `toColorVarSlug`, and `assertColorTokenKeys`, allowing safe custom camelCase brand color tokens alongside the 11 standard toolkit keys while blocking prototype pollution keys, `Object.prototype` names, reserved CSS variable slugs, and duplicate kebab-case slug collisions.
- Extracted `lib/profile-validators.js`, `lib/profile-file-io.js` (TOCTOU-free descriptor reads, atomic temp-file writes, snapshot/rollback within SQLite `BEGIN IMMEDIATE` transactions), and `lib/theme-catalog.js` (narrowed error handling and cache writes isolated from fetch `try/catch`).
- Updated `lib/profile-schema.js`, `lib/theme-importer.js`, `lib/hyperframes-variables.js`, `lib/library-schema.js`, `lib/presets.js`, and `lib/theme-css-guard.js` to share immutable token helpers, remove circular re-exports, and enforce strict validation.
- Completed `lib/profile-migration.js` field normalization for `fonts`, `safeZones`, `resolution` (`"WxH"` strings and `{ width, height }` safe-integer objects), optional finite numeric scalars, and top-level `maxDurationSec`, propagating `options.context` through `lib/store-schema.js` and `lib/store-profiles.js`. Extra non-standard top-level v1 sections remain intentionally excluded from the closed v2 schema.

### Bug 2 — Video Creation Studio Adaptive Host-Token Theming
- Added `sidecars/studio/theme-sync.js`, `sidecars/studio/preview-css-lexer.js`, `sidecars/studio/preview-css-adapter.js`, and `sidecars/studio/media-preview-sanitizer.js` to detect host light/dark/high-contrast theme polarity, compute accessible contrast ink, lexically scope inline HTML preview stylesheets, evaluate `prefers-color-scheme` media branches, sanitize inline `body` styles, and pair foreground ink whenever preview backgrounds lack explicit text color.
- Migrated `sidecars/studio/styles.css`, `sidecars/studio/brand-styles.css`, `sidecars/studio/library-styles.css`, `sidecars/studio/index.html`, `sidecars/studio/brand-preview.js`, `sidecars/studio/brand-theme-panel.js`, `sidecars/studio/media-review-view.js`, `sidecars/studio/script-view.js`, and `sidecars/studio/handlers.mjs` to host theme tokens across all Studio tabs and approval cards.

### P1 Follow-Up Hardening (9 Updated Runtime Files)
- **Persistence & shared missing-path helper:** `lib/store-profiles.js` (446 lines) now rounds `diskEntry.mtimeMs` with `Math.ceil(...)` to match `lib/profile-file-io.js` (141 lines) and re-reads `freshRow` inside `BEGIN IMMEDIATE;` before overwriting SQLite with newer disk edits. Shared leaf helper `isMissingPathError` in `lib/theme-css-guard.js` (320 lines) is reused across `lib/theme-importer.js` (405 lines), `lib/theme-catalog.js` (259 lines), `lib/profile-file-io.js`, and `lib/store-profiles.js`.
- **Studio preview contrast, layout & CSS parser guards:** `sidecars/studio/brand-theme-panel.js` (485 lines) reuses `VctBrandPreview.computeMutedFallbackHex` for `--tc-muted`; `sidecars/studio/brand-preview.js` (251 lines) falls back to `themeSync.getResolvedBgRgb?.()` before null-RGB defaults; `sidecars/studio/brand-styles.css` (219 lines) adds `flex-shrink: 0` on `.wf-thumb-box`; and `sidecars/studio/preview-css-adapter.js` (452 lines) adds `NON_SCREEN_MEDIA_TYPES`, bare `@media not`/`only` handling, and `revert`/`revert-layer` keyword guards.

### Documentation Updates
- `CHANGELOG.md`: Added `## [Unreleased]` end-user notes for adaptive Studio theme support and custom brand color preservation during automatic profile upgrades (no version bump).
- `README.md`: Updated the Studio section (`lines 126` and `129`) to state that Studio automatically matches Antigravity light, dark, and high-contrast themes and renders theme-adaptive inline HTML preview cards.

## Created and Modified Repository Files

### Modified Files (26)
- `CHANGELOG.md`
- `README.md`
- `package.json` (`test` script extended with 6 new test files; `version` remains `3.1.0`)
- `lib/hyperframes-variables.js`
- `lib/library-schema.js`
- `lib/presets.js`
- `lib/profile-migration.js`
- `lib/profile-schema.js`
- `lib/store-profiles.js`
- `lib/store-schema.js`
- `lib/theme-css-guard.js`
- `lib/theme-importer.js`
- `sidecars/studio/brand-preview.js`
- `sidecars/studio/brand-styles.css`
- `sidecars/studio/brand-theme-panel.js`
- `sidecars/studio/handlers.mjs`
- `sidecars/studio/index.html`
- `sidecars/studio/library-styles.css`
- `sidecars/studio/media-review-view.js`
- `sidecars/studio/script-view.js`
- `sidecars/studio/styles.css`
- `tests/helpers/studio_test_helpers.js`
- `tests/test_sidecar.js`
- `tests/test_sidecar_brand_ui.js`
- `tests/test_sidecar_library_ui.js`
- `tests/test_studio_preview_open.js`

### Newly Created Files (19)
- `.artifacts/2026-12-25_vct-migration-and-light-mode.md`
- `.artifacts/2026-12-25_vct-migration-and-light-mode-review.md`
- `.artifacts/2026-12-25_vct-migration-and-light-mode-summary.md`
- `lib/color-tokens.js`
- `lib/profile-file-io.js`
- `lib/profile-validators.js`
- `lib/theme-catalog.js`
- `sidecars/studio/media-preview-sanitizer.js`
- `sidecars/studio/preview-css-adapter.js`
- `sidecars/studio/preview-css-lexer.js`
- `sidecars/studio/theme-sync.js`
- `tests/helpers/studio_preview_dom.js`
- `tests/helpers/v1_profile_fixture.js`
- `tests/test_color_tokens_and_migration.js`
- `tests/test_css_guards_and_theme_catalog.js`
- `tests/test_store_migration_tx.js`
- `tests/test_studio_preview_css.js`
- `tests/test_studio_theme_contracts.js`
- `tests/test_studio_theming.js`

## Verification Results

- **Automated Test Suite (`Logs/npm-test.log`):** **`247/247` passing** (exit `0`, `0` fail/skip/todo/cancelled, `duration_ms 7722.8259`, `0` warnings).
- **Line-Count Ceiling Check:** All 26 runtime files under `lib/` and `sidecars/studio/` are strictly under 500 lines (maximum: `sidecars/studio/brand-theme-panel.js` at 485 lines; `lib/profile-schema.js` and `lib/profile-migration.js` at 466 lines; `sidecars/studio/handlers.mjs` at 461 lines; `lib/library-schema.js` at 454 lines; `sidecars/studio/preview-css-adapter.js` at 452 lines; `lib/store-profiles.js` at 446 lines).
- **Temp-Workspace Real Migration Smoke Test (upstream QA run):** Migrated real `brand-design-system.json` inside an isolated temporary workspace with HTTP `200` and `16/16` color keys preserved. Reference folder `C:\GitHub\everywhere-antigravity-youtube-channel\.vct` remained untouched (`brand-design-system.json`, 8599 bytes, `LastWriteTime 12/23/2026 9:19:55 PM`, no `.vct/profile.json` written).
- **Headless Chromium Visual QA (upstream QA run):** Verified light, dark, Brand, and `forced-colors` views with `0` console/runtime errors, `Montserrat / Inter` contrast ratio `7.58:1`, `.ix-caption-sample` natural 2-line block flow, and `.ix-wf-box` exact `46.13 × 82 px` (`9:16`) aspect ratio.

## Live Plugin Sync Verification (`C:\Users\domus\.gemini\config\plugins\domush--video-creation-toolkit`)

Copied all **26/26** modified and new runtime files under `lib/` (13) and `sidecars/studio/` (13), including the 9 P1 follow-up updated files. Post-copy full SHA-256 directory comparison across all **126** files under `lib/` and `sidecars/studio/` confirmed **0 missing**, **0 mismatched**, and **0 extra** files, with **26/26** tracked runtime hashes matching.

| Relative Path | SHA-256 | Match |
| :--- | :--- | :--- |
| `lib/color-tokens.js` | `DEB59F207932E5C59F008AE661F81F4339455A689D43B4027AF5FC2E0B6AC6A5` | YES |
| `lib/hyperframes-variables.js` | `04CB4843DFB3FDCF175F9AD09645B2A5F0AAF3D324F839766170A4CFE64BD08D` | YES |
| `lib/library-schema.js` | `A43F89CF3A11757824B25ADDD7C9138F0160505D370D8DAC5679D8C2F684CF89` | YES |
| `lib/presets.js` | `B6E7D20AA90A58CA3E8819D9850978886A079E77CDE7AB9D93680916D024754B` | YES |
| `lib/profile-file-io.js` | `23992501CEE80EC5F0005CEE5D47CADAA70A6BF0D6A889915874D746F29FE38F` | YES |
| `lib/profile-migration.js` | `2F3FC3985153B6843CE222133E1C94B00001020CE6AAAFC82393D616DC2BD237` | YES |
| `lib/profile-schema.js` | `82C25333AD89B1B47C11365EC75787974C164F120C3932BA5C42039F1D39A0F8` | YES |
| `lib/profile-validators.js` | `95AD3842AFEB360347A31E1EEE591B793D78A45AD0CBEDE1DE34B1D552109D1C` | YES |
| `lib/store-profiles.js` | `3C5F53F2C31A2BD56A674A79E60562781ED562004E55FE907B8C51E5B8D5844A` | YES |
| `lib/store-schema.js` | `480275A5535DE16B03B5A8E8D78A270F9D3D22FE1A780D694242618920F10D43` | YES |
| `lib/theme-catalog.js` | `84DFDBF716CAED44BA12B82668CE02B1D0143EE3CCB5523C1F4007B8160EB7A8` | YES |
| `lib/theme-css-guard.js` | `568C59DE87B67271CA4B4275BE2887EA230BF4BE93B7D3C42B6336B38B4945A1` | YES |
| `lib/theme-importer.js` | `05E04BB7B7C5E79B633E52BF5F83891FD65BC5D572E932BF5065D645CE6E32FC` | YES |
| `sidecars/studio/brand-preview.js` | `00484CDEE16C301F62EB6D29EE90653E63EB068BB810C24AA56ED2BE5C01DA35` | YES |
| `sidecars/studio/brand-styles.css` | `30321EC66B75BE61DB60F4CFFC5B5DA88C5000AEADAE97DCE1E96BB43B6A867A` | YES |
| `sidecars/studio/brand-theme-panel.js` | `6927638016E202678933C0D37C2E9ED735C1ABE8256D5DAF26386BA8FEC12970` | YES |
| `sidecars/studio/handlers.mjs` | `106937A1AE3FF46ABC2A026945D60B264B57F9FB2D0455CA0ADDE06FA59EE727` | YES |
| `sidecars/studio/index.html` | `883EB7E4A02D304BD9653D6C43A3152DA2455B98D43D2A6BEAFC1B9CFBD01463` | YES |
| `sidecars/studio/library-styles.css` | `D884CBAD18871AB581063BEDD31EBE1337D5B69C95E685B79B166047CD8FB8C6` | YES |
| `sidecars/studio/media-preview-sanitizer.js` | `CE148F6C7A68E5DD3F82244F99098B90D2E056F5DF6DFAA5D8D3CF9254F1A5BC` | YES |
| `sidecars/studio/media-review-view.js` | `19770F59BE750C8A61D71ECBA7125F53858FEB8E41FA0100F10063B4C1910161` | YES |
| `sidecars/studio/preview-css-adapter.js` | `643964D85D822A5301E1C5C2A9E83A5D7E06C6577C3C1759863D789255171156` | YES |
| `sidecars/studio/preview-css-lexer.js` | `A026B45668EC869CFAB68F054FDE97D0DA36876F7AA30C28EE9F5BE7758EB53B` | YES |
| `sidecars/studio/script-view.js` | `17123251B620C790C91276EF87DBEDAA655CFADA5A7E06602A0040EFF401D508` | YES |
| `sidecars/studio/styles.css` | `8F933CEC722895B2682322F069900B9AEF4EC17C0B521AAD94CAA7E19B0FC5EC` | YES |
| `sidecars/studio/theme-sync.js` | `C685B2508836258DBE1FFD5A05BED3D695267643BEF979F112C76A2C05679CD6` | YES |

## Remaining Non-Blocking Follow-Up Notes

- `lib/store-profiles.js:134,154`: `migrateLegacyProfileIfNeeded` performs a pre-transaction `existingRow` lookup before calling `runWithTransactionalProfileFiles`.
- `sidecars/studio/brand-preview.js:81,90`: Null-RGB fallback polarity differs between `computeContrastInkHex` (`INK_HEX.dark || "#06131d"`) and `computeMutedFallbackHex` (`MUTED_ON_DARK`).
- 400-line soft decomposition headroom: `sidecars/studio/brand-theme-panel.js` (485 lines), `sidecars/studio/preview-css-adapter.js` (452 lines), and `lib/store-profiles.js` (446 lines) stay under the 500-line ceiling.
- `tests/test_color_tokens_and_migration.js`: Future negative-path test coverage for `statIfExists`.
