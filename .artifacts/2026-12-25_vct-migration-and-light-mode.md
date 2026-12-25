# Plan: VCT v1→v2 Profile Migration & Studio Host-Token Theming

**Date:** 2026-12-25
**Status:** Planned / In Progress
**Scope:** Bug 1 (v2 custom camelCase brand color tokens + complete v1→v2 background migration) and Bug 2 (Video Creation Studio host-token light/dark/high-contrast theming)

## Goal

Fix two defects encountered when opening Video Creation Studio on a workspace with a v1 `.vct/brand-design-system.json` profile under light/dark/high-contrast Antigravity host themes:

1. **Bug 1 (`migratedProfile.theme.colors.accentPass: unexpected key "accentPass"`):** Allow safe custom camelCase brand color tokens in v2 `theme.colors` across schema validation, theme importing, and HyperFrames CSS variable export, eliminate duplicated `COLOR_KEYS_ALLOWED`, complete v1→v2 field normalization (`fonts`, `safeZones`, `resolution`, `maxDurationSec`), and propagate descriptive workspace/file diagnostic context in migration errors.
2. **Bug 2 (Studio Light Mode / Theme Contrast):** Migrate Video Creation Studio (`sidecars/studio/`) to Antigravity host theme tokens so light, dark, and high-contrast themes render cleanly with accessible contrast (owned in parallel by sibling `@team-coder`).

## Confirmed Design Decisions

- **Custom Brand Color Tokens in v2:** Keep all 5 `COLOR_KEYS_REQUIRED` (`background`, `surface`, `primary`, `accent`, `text`) strictly required and keep `COLOR_KEYS_ALLOWED` (the 11 standard toolkit keys) exported as the single source of truth. Permit additional custom camelCase identifiers in `theme.colors` matching `/^[a-z][a-zA-Z0-9]*$/` (excluding `UNSAFE_KEYS`, reserved CSS custom-property slugs `ground`, `ink`, and `caption-highlight`, and duplicate kebab-case slug collisions). No compatibility aliases or legacy fallbacks.
- **Full Delivery Pipeline:** Implement Bug 1 and Bug 2 in parallel, run adversarial `@team-auditor` review, author regression tests via `@team-test` + audit tests via `@team-auditor`, execute QA + visual light/dark/high-contrast verification via `@team-qa` / `@team-planner`, and only after full verification sync changes to the live plugin install (`domush--video-creation-toolkit`) and write documentation and summary artifacts.
- **Safety Boundaries:** Never modify `C:\GitHub\everywhere-antigravity-youtube-channel\.vct` (read-only reference only). Do not bump package versions or run destructive git commands. Do not copy files into the live plugin directory until after audit and QA pass.

## Implementation Phases

### Phase 1 — Bug 1: v2 Custom Color Schema & v1→v2 Migration (parallel with Phase 2)
Files:
- `lib/color-tokens.js`: Single source of truth for immutable frozen-array token sets (`UNSAFE_KEYS`, `DISALLOWED_COLOR_KEYS`, `COLOR_KEYS_REQUIRED`, `COLOR_KEYS_ALLOWED`, `RESERVED_COLOR_VAR_SLUGS`), `CUSTOM_COLOR_KEY_RE`, `toColorVarSlug`, predicate helpers (`isUnsafeKey`, `isDisallowedColorKey`, `isAllowedColorKey`, `isReservedColorSlug`, `isValidCustomColorKey`), and shared `assertSingleColorKey` / `assertColorTokenKeys`.
- `lib/profile-validators.js`: Shared `ProfileValidationError`, `ProfileMigrationError`, `isPlainObject`, and primitive assertion helpers extracted from `lib/profile-schema.js`.
- `lib/profile-schema.js`: Re-exports `lib/color-tokens.js` and `lib/profile-validators.js` helpers, enforces `Object.hasOwn` for required colors, `captions.enabled`, and `voiceover.targetLufs`, accepts `context` in `resolveAxisMerge`, and removes the circular re-export of `lib/profile-migration.js`.
- `lib/profile-file-io.js`: Atomic profile file read/snapshot/rollback helper with guarded `closeSync`, `ENOENT`-narrowed snapshot capture, Buffer-safe writes, and injected `syncTimestamp` callback (no hardcoded table SQL).
- `lib/theme-catalog.js`: Extracted remote/local catalog helpers with `writeCatalogCache` outside the API `try/catch` and narrowed catch rethrowing programming/caller `TypeError`s and missing-fetch errors.
- `lib/library-schema.js` & `lib/presets.js`: Updated to call `isUnsafeKey(...)`; fixed `stripEmptyPlainObjectsDeep` array recursion.
- `lib/theme-importer.js`: Eliminates duplicated `COLOR_KEYS_ALLOWED`, `CAPTION_POSITIONS` (aligned with `lib/profile-schema.js` including `safe-lower`), and `isPlainObject`; reuses `assertColorTokenKeys`; guards `isPlainObject` on all 5 `next.*` sections and rejects unsafe/unknown override keys; narrows `listInstalledThemes` catch to `SyntaxError`/`ENOENT` with stderr fallback warning when `onWarning` is omitted.
- `lib/hyperframes-variables.js`: Reuses `PROFILE_SCHEMA_VERSION`, `isPlainObject`, `assertColorTokenKeys`, and `toColorVarSlug`; validates key format, reserved slugs, and duplicate slugs before skipping `null`/`undefined` values; guards own-property reads with `Object.hasOwn`.
- `lib/profile-migration.js`:
  - Support `options.context` (default `"migratedProfile"`) propagated to `validateProfile`, `ProfileMigrationError`, and all `resolveAxisMerge` calls (plus `assertNoUnsafeKeys` on `resolution`, `safeZones`, and `fonts`).
  - Preserve valid custom camelCase color tokens losslessly while validating strictly through v2 schema.
  - Reject non-plain-object `fonts` (`INVALID_FONTS`), preserve explicit `null` role values so `validateProfile` fails fast, and filter plain objects to `{ heading, body, mono }`.
  - Reject non-plain-object `safeZones` (`INVALID_SAFE_ZONES`) and preserve all own `{ top, right, bottom, left }` keys whose value is not `undefined` so `validateProfile` fails fast on `NaN`, `Infinity`, `null`, strings, or out-of-range values.
  - Support `resolution` as either a non-empty `"WxH"` string or a strict `{ width, height }` safe-integer (`64..16384`) object normalized to `"${width}x${height}"` (failing fast on empty strings, unexpected keys, missing dimensions, floats, out-of-range values, or invalid types with `INVALID_RESOLUTION`).
  - Validate explicit non-null/non-undefined scalar fields (`fps`, `targetLufs`, `captions.maxWordsPerLine`, `motion.staggerMs`, `script.targetWpm`, `voiceover.speed`, `voiceover.pauseBetweenSegmentsMs`, `pacing.maxShotSeconds`, `pacing.cutOnSilenceMs`) via `resolveOptionalFinite` and preserve top-level `v1Object.maxDurationSec` (falling back to format defaults only when `undefined`/`null`, failing fast with `INVALID_MAX_DURATION`).
- `lib/store-schema.js`: Imports `migrateV1ToV2` directly from `./profile-migration.js`, reuses `isPlainObject`, passes `{ context: \`migratedProfile(${row.worktree})\` }` into `migrateV1ToV2`, and retains outer validation for `schemaVersion === 2` rows.
- `lib/store-profiles.js`: Imports `migrateV1ToV2` directly from `./profile-migration.js`, uses `readProfileJsonIfExists` for TOCTOU-free legacy previews, injects `syncProfileTimestamps` callback, passes `{ context: \`migratedProfile(${paths.legacyBrandPath})\` }` into both `migrateV1ToV2` calls, and omits redundant outer `validateProfile` wraps.

Confirmed clean without edit:
- `lib/studio-brand-actions.js`: `assertStrictThemeTokens` already validates all entries via `Object.entries(theme.colors)` with `assertCleanColor`, and `validateProfile` runs prior to it in both workspace and scoped override flows.
- `formatProfileMarkdown` in `lib/profile-migration.js`: already iterates `Object.entries(theme.colors)` cleanly.

### Phase 2 — Bug 2: Studio Host-Token Theming (parallel sibling `@team-coder`)
- Update `sidecars/studio/` stylesheets/UI to consume host theme tokens cleanly across light, dark, and high-contrast themes.

### Phase 3 — Adversarial Code Audit (`@team-auditor`)
- Full-file line-1-to-EOF audit of all modified Bug 1 and Bug 2 files for P0 compliance, edge cases, security invariants, and zero-legacy compliance.

### Phase 4 — Regression Tests & Test Audit (`@team-test` → `@team-auditor`)
- Author unit, boundary, and negative-path tests covering custom camelCase color tokens, unsafe/invalid/colliding keys, `theme-importer.js` overrides, `hyperframes-variables.js` collision handling, v1→v2 migration (`fonts`, `safeZones`, `resolution` object/invalid forms, `maxDurationSec`, `options.context`), and store error-context propagation.
- Audit test suite for anti-presence and setup/teardown symmetry.

### Phase 5 — QA & Visual Verification (`@team-qa` & `@team-planner`)
- Run full automated test suite and syntax checks (writing logs under `Logs/`).
- Verify Studio rendering visually across light, dark, and high-contrast themes.

### Phase 6 — Live Plugin Sync, Documentation & Summary
- Sync verified repository files into the live Antigravity plugin install (`domush--video-creation-toolkit`).
- Update end-user documentation/CHANGELOG if user-visible behavior changed.
- Save final implementation summary artifact `.artifacts/2026-12-25_vct-migration-and-light-mode-summary.md`.

## Edge Cases

- **Prototype Pollution Keys:** `__proto__`, `constructor`, and `prototype` as own properties (e.g. via `JSON.parse`) in `theme.colors`, `overrides.colors`, or `v1Object.colors` must fail fast with `UNSAFE_KEY` / `TypeError` before any bracket assignment.
- **Prototype-Inherited Method Names:** Keys such as `toString` or `valueOf` must not be skipped by `key in colors`; use `Object.hasOwn(colors, key)`.
- **CSS Variable Collisions:**
  - `background` maps to `--color-ground`; custom `ground` collides and must fail fast.
  - `text` maps to `--color-ink`; custom `ink` collides and must fail fast.
  - `captions.highlightColor` maps to `--color-caption-highlight`; custom `captionHighlight` collides and must fail fast.
  - Two distinct keys that kebab-case to the same slug (e.g. `accentPass` and `accentPASS`) collide on `--color-accent-pass` and must fail fast.
- **Invalid Custom Color Keys:** Empty string, whitespace, PascalCase (`AccentPass`), kebab-case (`accent-pass`), snake_case (`accent_pass`), leading digits, or punctuation must fail fast.
- **Non-Standard v1 Fields:** `fonts` extra stack/weight/dir keys, `captions` layout keys, `pacing` extra timing keys, `voiceover` extra provider/file keys, and top-level channel/archetype/audio/layout/youtube sections must not leak into v2 strict axes. Note in summary that extra top-level v1 sections (`archetypeThemes`, `audio`, `channel`, `layout`, `youtube`) are intentionally omitted by the closed v2 schema.
- **v1 `resolution` Objects:** Non-integer floats, zero, negatives, `NaN`, `Infinity`, missing `width`/`height`, or non-string/non-object types must fail fast with `ProfileMigrationError` (`INVALID_RESOLUTION`).
- **v1 `maxDurationSec`:** Finite positive values (e.g. `120`) override format defaults (e.g. `60` for `9:16`). Only `undefined`/`null` falls back to format defaults; explicit non-numeric, non-finite, or non-positive values (`0`, `-5`, `NaN`, `Infinity`, `"120"`) fail fast with `ProfileMigrationError` (`INVALID_MAX_DURATION`).
- **v1 `safeZones` & `fonts`:** Non-plain-object values fail fast (`INVALID_SAFE_ZONES`, `INVALID_FONTS`). Invalid own `safeZones` side values (`NaN`, `Infinity`, `null`, strings, out-of-range) are preserved so `validateProfile` fails fast with diagnostic context.
- **Object.prototype Color Keys:** Keys such as `toString`, `valueOf`, `hasOwnProperty`, `toLocaleString`, `isPrototypeOf`, and `propertyIsEnumerable` are rejected via `DISALLOWED_COLOR_KEYS`.
- **Immutable Token Collections:** Exported token lists (`UNSAFE_KEYS`, `DISALLOWED_COLOR_KEYS`, `COLOR_KEYS_ALLOWED`, `RESERVED_COLOR_VAR_SLUGS`, `COLOR_KEYS_REQUIRED`) are frozen arrays backed by private `Set` instances and predicate helpers.
- **File-Size Ceiling:** Color-token logic is decomposed into `lib/color-tokens.js` so all touched source files stay strictly under 500 lines with clean line wrapping.

## Verification Strategy

- Immediate coder verification: `node --check` on every modified JS file, line-count check (< 500 lines), and `node C:\Users\domus\.gemini\config\plugins\domush--agent-team\scripts\audit-gate.js -f "<modified files>"` confirming `GATE VERDICT: PASS`.
- Read-only smoke verification against `C:\GitHub\everywhere-antigravity-youtube-channel\.vct\brand-design-system.json` (in-memory only via `node -e`, zero writes to that folder) confirming all fields migrate cleanly through `migrateV1ToV2`, `validateProfile`, `buildBrandCompositionVariables`, and `formatProfileMarkdown`.
- Downstream test execution (`Logs/npm-test.log`) and visual QA executed by `@team-qa` / `@team-planner`.
