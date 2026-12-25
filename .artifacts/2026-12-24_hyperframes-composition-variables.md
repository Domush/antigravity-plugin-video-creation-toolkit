# Plan & Research: HyperFrames Composition Variables & 13 Frame Presets

**Date:** 2026-12-24  
**Goal:** Add live-editable HyperFrames Studio composition variable support (`data-composition-variables` + matching CSS custom properties and starter `index.html` scaffold export) to VCT, and catalog all 13 HyperFrames frame presets for future porting.

---

## Part 1: Research — All 13 HyperFrames Frame Presets

All 13 presets live in HyperFrames' `assets/frame-presets/<id>/` folder. Each ships `FRAME.md` (normative frontmatter palette, typography, spacing, and visual component rules), `caption-skin.html`, and `frame-showcase.html` (and `code-editorial` also includes a `fonts/` directory). Only `cartesian` and `code-editorial` use 100% HyperFrames-bundled fonts out of the box; all other presets include one or more families that require `@font-face` files (or a bundled fallback).

| Preset ID | Polarity / Aesthetic | Core Hex Palette | Typography (`*` = bundled in HyperFrames) | VCT Brand Mapping Notes |
| :--- | :--- | :--- | :--- | :--- |
| `biennale-yellow` | Light parchment / museum catalogue | paper `#E9E5DB`, deep `#DCD6C4`, sun `#F1EE2E`, sun-soft `#F8F39B`, haze `#F0DA7C`, ink `#1B2566`, ember `#E26B4A` | `Instrument Serif`, `Archivo`, `JetBrains Mono*` | Strong light counterpart to `documentary`; radial yellow bloom depth layer. |
| `blockframe` | Light loud neobrutalist | offwhite `#FFFDF5`, black `#000000`, white `#FFFFFF`, pink `#FE90E8`, blue `#C0F7FE`, green `#99E885`, yellow `#F7CB46`, cream `#FFDC8B` | `Inter*`, `Space Grotesk` | Ideal for energetic `shorts-vertical` / creator explainers; 4px borders + 8px hard shadows. |
| `blue-professional` | Light consulting / cream + cobalt | bg `#fdfae7`, primary `#1e2bfa`, text `#111111`, muted `#6b6b6b`, positive `#059669`, negative `#dc2626` | `Space Grotesk`, `Inter*` | Clean executive/data deck look with tinted cobalt cards. |
| `bold-poster` | Light vintage editorial poster | bg `#FFFFFF`, light `#F5F2EF`, dark `#1C1410`, red `#D8000F` | `Shrikhand`, `Libre Baskerville`, `Space Grotesk` | High-contrast 4-color poster treatment; double borders. |
| `broadside` | Split dark/orange protest poster | ink-black `#111111`, alt `#1A1A18`, fire-orange `#E85D26`, cream `#F0ECE5`, muted `#888880` | `Barlow`, `IBM Plex Mono*` | Bold announcement / opinion / launch aesthetic. |
| `capsule` | Light friendly pill editorial | cream `#F5F5F0`, ink `#1A1A1A`, coral `#E85D4E`, lime `#C4D94E`, lavender `#C5B5E0`, sky `#8BB4F7`, violet `#A06CE8`, yellow `#F2D160`, peach `#F5B895`, mint `#A8E6CF` | `Bodoni Moda`, `Space Grotesk` | Playful multi-accent brand option; `9999px` pill geometry. |
| `cartesian` | Light warm-stone quiet catalogue | bg `#EDE8E0`, bg-2 `#E2DBD1`, text `#1A1A1A`, muted `#5A5A5A`, accent `#8A8178`, line `#B8B0A4` | `Playfair Display*`, `Inter*` | **100% bundled fonts**; ready to port with zero font assets needed. |
| `cobalt-grid` | Light two-color risograph | paper `#F0EBDE`, paper-2 `#E6E0CE`, ink `#1F2BE0`, ink-soft `#5560E5` | `Newsreader`, `Hanken Grotesk`, `DM Mono` | Editorial/technical explainer aesthetic with graph-paper grid. |
| `code-editorial` | Light warm-paper developer book | cream `#FAF9F5`, tile `#EFE9DE`, strong `#ECE3D4`, ink `#141413`, coral `#CC785C`, navy `#181715` | `EB Garamond*`, `Inter*`, `JetBrains Mono*` | **100% bundled fonts**; ideal light counterpart to `dev-technical` (also ships `fonts/`). |
| `coral` | Bold magazine hard-edge blocks | coral `#E85D5D`, dark `#D44A4A`, cream `#F5F0E8`, cream-dark `#E8E0D4`, black `#1A1A1A`, gray `#6B6B6B` | `Bebas Neue`, `Inter*` | Strong kinetic numeral / product highlight look. |
| `creative-mode` | Light sparse neobrutalist | cream `#EFE9D9`, cream-2 `#E4DCC4`, ink `#0F0F0F`, green `#1F8A4C`, pink `#F06CA8`, orange `#E85A1F`, yellow `#F5C518` | `Archivo Black*`, `Space Grotesk`, `JetBrains Mono*` | Rationed saturated accents on cream with 4px ink borders. |
| `daisy-days` | Light sunny picture book | cream `#F5F0E6`, turquoise `#7ECDC0`, pink `#F7C8D4`, butter `#FDE68A`, mint `#A8E6CF`, lavender `#D4A5E8`, peach `#FFCBA4`, sky `#A8D8F0`, coral `#F8635F`, ink `#2D2D2D` | `Fredoka One`, `Quicksand` | Friendly educational / kids / lifestyle option. |
| `editorial-forest` | Deep green + pink + cream literary | green `#2e4a2a`, deep `#243a21`, lite `#3a5a36`, pink `#e89cb1`, cream `#efe7d4`, ink `#1a1a17` | `Source Serif 4`, `JetBrains Mono*` | Distinct non-black dark editorial palette. |

### Key Portability & Design Notes
- All 13 presets define static frame tokens (no motion curves or GSAP easing), so porting them later into VCT requires pairing each preset with appropriate pacing/caption/motion defaults.
- All HyperFrames presets can be made retail-isolated by storing standalone JSON tokens in VCT with zero machine-specific paths.
- HyperFrames recommends declaring palette and fonts on `index.html`'s `<html>` element using `data-composition-variables` (`[{ id, type, label, default }]`) and referencing them as `var(--<id>)` throughout scenes so Studio's Variables panel can live-edit the brand.

---

## Part 2: Implementation Plan — `data-composition-variables` Support

### Architecture & Modularity
1. **New module `lib/hyperframes-variables.js`** (pure, fail-fast, under 300 lines, retail-isolated):
   - `buildBrandCompositionVariables(brand, { includeFonts = true, includeCaptions = true } = {})`:
     - Maps canonical VCT brand tokens to HyperFrames Studio variable IDs:
       - `colors.background` -> `color-ground` (`color`)
       - `colors.surface` -> `color-surface` (`color`)
       - `colors.primary` -> `color-primary` (`color`)
       - `colors.accent` -> `color-accent` (`color`)
       - `colors.text` -> `color-ink` (`color`)
       - Extra custom `brand.colors.*` keys -> safe kebab-case `color-<key>` (`color`)
       - `captions.highlightColor` -> `color-caption-highlight` (`color`)
       - `fonts.heading` -> `font-display` (`string`)
       - `fonts.body` -> `font-body` (`string`)
       - `fonts.mono` -> `font-mono` (`string`)
     - Rejects non-object `brand`, non-object sections, invalid color/font types, empty strings, and control characters fail-fast.
   - `renderCompositionVariablesAttribute(variables)`:
     - Serializes and safely escapes the array into a single-quoted `data-composition-variables='...'` HTML attribute (`&`, `'`, `<`, `>` escaped).
   - `renderBrandCssVariables(brandOrVariables)`:
     - Emits a clean `:root { ... }` block declaring `--<id>: <value>;` for every variable (with safe CSS string handling).
   - `buildHyperframesStarterHtml({ brand, title, compositionId, durationSec, width, height } = {})`:
     - Generates a valid HyperFrames `index.html` scaffold containing:
       - `<html lang="..." data-composition-variables='[...]'>`
       - `:root` custom properties bound to the brand's defaults
       - Root composition `<div id="root" data-composition-id="..." data-start="0" data-duration="..." data-width="..." data-height="...">`
       - Full-bleed background child layer using `var(--color-ground)` (never relying on a root-element fill, which HyperFrames drops under shader transitions/HDR)
       - Sample title and caption bindings referencing `var(--font-display)`, `var(--color-ink)`, and `var(--color-accent)`
       - Paused `window.__timelines[compositionId]` GSAP timeline stub-free initializer (ready for scenes)
       - Proper HTML escaping and resolution parsing from `brand.resolution` when `width`/`height` are omitted.
   - `exportHyperframesBrandTemplate({ brand, cwd, outPath, title, compositionId, durationSec, width, height } = {})`:
     - Pure builder + optional safe workspace write (`resolveProjectFile(cwd, outPath)`), creating parent dirs and returning `{ variables, attribute, css, html, outPath, width, height, durationSec, compositionId }`.
2. **SDK export (`lib/index.js`)**:
   - Export `buildBrandCompositionVariables`, `renderCompositionVariablesAttribute`, `renderBrandCssVariables`, `buildHyperframesStarterHtml`.
3. **MCP Tool (`lib/tools-brand.js`, `lib/tool-schemas.js`, `lib/format.js`)**:
   - Add `action: "export_hyperframes"` to `vct_brand` with optional parameters: `outPath`, `title`, `compositionId`, `durationSec`.
   - Reads the workspace brand system (falling back to the requested `templateId` if specified and unconfigured, or throwing clearly if no brand exists), records the job when writing `outPath`, and returns structured variables/CSS/HTML metadata.
   - Keep `lib/tools-brand.js` strictly under 500 lines.
   - Extend `formatBrand` in `lib/format.js` with concise Markdown output for `export_hyperframes`.
4. **Headless CLI (`tools/node/vct_cli.mjs`)**:
   - Add `export-hyperframes` command supporting `--brand <json> [--out <index.html>] [--title <text>] [--composition-id <id>] [--duration <sec>] [--json]`.
5. **Skills, Rules & Docs**:
   - Update `skills/motion-director/SKILL.md`, `skills/brand-griller/SKILL.md`, and `rules/AGENTS.md` to reference `vct_brand(action: "export_hyperframes")` and `data-composition-variables` / `var(--color-*)` / `var(--font-*)`.
   - Targeted, end-user friendly updates to `README.md` and `CHANGELOG.md`.
6. **Tests & Verification**:
   - Create `tests/test_hyperframes_variables.js` covering variable extraction, custom color keys, fail-fast validation, HTML/CSS escaping & XSS/injection safety, full-bleed background structure, `vct_brand(action: "export_hyperframes")` (preview + write + missing brand error), `formatToolResult`, and `vct export-hyperframes` CLI.
   - Register `tests/test_hyperframes_variables.js` in `package.json` `scripts.test`.
   - Run targeted tests + `npm test` (logging output to `Logs/`).
   - Write final summary artifact `.artifacts/2026-12-24_hyperframes-composition-variables-summary.md`.

---

## Edge Cases & Guardrails
- **HTML Attribute Safety:** Single quotes, ampersands, `<`, and `>` in brand font names or titles must be entity-escaped so `data-composition-variables='...'` and `<title>` remain valid markup.
- **CSS Injection Safety:** Reject semicolons, braces, newlines, and control characters in color/font variable values before interpolating into `:root { ... }`.
- **Path Containment:** Writing `outPath` via `vct_brand(action: "export_hyperframes")` must go through `resolveProjectFile(cwd, outPath)` so writes stay within the active workspace.
- **Resolution Fallback:** Parse `brand.resolution` (e.g. `"1080x1920"` or `"1920x1080"`); throw clearly on malformed `width`/`height` or `durationSec <= 0`.
- **No Unnecessary Side Effects:** Calling `export_hyperframes` without `outPath` returns the generated variables, CSS, and HTML in memory without mutating disk.
- **Zero Legacy Code & Package Isolation:** Zero references to machine-specific paths; reuse `parseResolution` from `lib/render-resolution.js` and `resolveProjectFile` from `lib/media.js`.
