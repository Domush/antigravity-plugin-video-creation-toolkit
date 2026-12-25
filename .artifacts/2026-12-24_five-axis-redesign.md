# Plan: VCT 5-Axis Creative Model Redesign

**Date:** 2026-12-24  
**Goal:** Eliminate overlap between `brand` and `style` by splitting VCT's configuration into five orthogonal, zero-overlap axes (**Format**, **Theme**, **Medium & Motion**, **Voice & Editorial**, and **Shot Recipes**), with optional **Starter Bundles**, native auto-installing support for HyperFrames `frame-presets` and GitHub `awesome-design-md` themes, an expanded Medium & Motion catalog, per-axis YouTube research extraction, and an interactive visual configurator inside the **Video Creation Studio** sidebar (`Brand` tab) replacing multi-round text interviews.

---

## 1. The 5 Orthogonal Axes (Zero Field Overlap)

Each property exists in **exactly one** axis.

| Axis | Folder | Owned Fields | Examples |
| :--- | :--- | :--- | :--- |
| **1. Format** | `presets/formats/` | `aspectRatio`, `resolution`, `fps`, `maxDurationSec`, `safeZones`, `targetLufs` | `youtube-16x9`, `shorts-9x16`, `reels-4x5`, `cinema-24`, `square-1x1`, `ultrawide-21x9` |
| **2. Theme** | `presets/themes/` (built-in minimal set) + `.vct/themes/` (auto-installed) | `colors`, `fonts`, `captions` (`style`, `highlightColor`, `position`, `maxWordsPerLine`), `borders`, `surfaces`, `source` (`builtin`, `hyperframes-frame-preset`, `awesome-design-md`, `url-capture`, `reference-video`, `custom`), `fontAudit` | `neutral-dark`, `neutral-light`, plus on-demand auto-installed **13 HyperFrames `frame-presets`** and **VoltAgent `awesome-design-md`** themes |
| **3. Medium & Motion** | `presets/mediums/` | `engine` (`hyperframes`, `ffmpeg`, `blender`), `runtime` (`gsap-dom`, `p5`, `threejs`, `lottie`, `anime-svg`, `d3`, `shiki`, `webgpu`, `pixelfx`, `blender-cycles`, `ffmpeg-filter`), `runtimeRequirements`, `motionGrammar` (`easing`, `cadence`, `transitions`, `textures`, `cameraStyle`), `aestheticTags` | All existing 14 mediums stripped of hardcoded palettes/fonts + **11 new mediums** (Section 3) |
| **4. Voice & Editorial** | `presets/editorial/` | `script` (`language`, `targetAudience`, `tone`, `style`, `detailLevel`, `targetWpm`, `hookStyle`, `instructions`, `forbiddenPhrases`), `voiceover` (`quantization`, `backend`, `voiceName`, `referenceAudio`, `referenceText`, `speed`, `pauseBetweenSegmentsMs`, `autoTranscribe`), `pacing` (`maxShotSeconds`, `cutOnSilenceMs`, `zoomOnEmphasis`), `sfx` (`ambienceDb`, `transitionDb`, `bgmDuckDb`) | `creator-casual`, `doc-narrator`, `dev-changelog`, `product-pitch`, `educator-clear`, `news-brief` |
| **5. Shot Recipes** | `presets/shots/` | Per-scene layout, slot roles, timing structure, default duration, compatible `medium` / `engine` tags | Existing 15 shot presets + 400+ HyperFrames Registry blocks/components |

### Bundles (Convenience Presets, Not a Competing Layer)
- `presets/bundles/` holds thin named pointers: `{ id, name, format, theme, medium, editorial }`.
- Existing templates (`neutral`, `creator`, `tech-promo`, `documentary`, `shorts-vertical`, `dev-technical`) move cleanly into `presets/bundles/` with **zero duplicated token blobs**.
- Users can start from a bundle in one click and swap **any single axis** independently.

### Active Workspace Schema (`.vct/profile.json`, `schemaVersion: 2`)
```json
{
  "schemaVersion": 2,
  "name": "My Channel",
  "activeBundle": "documentary",
  "format": { "...": "Format fields only" },
  "theme": { "...": "Theme fields only — exports 1:1 to data-composition-variables" },
  "medium": { "...": "Medium & Motion fields only" },
  "editorial": { "...": "Voice, script, pacing, SFX fields only" }
}
```
- **Background migration:** On load, if `.vct/brand-design-system.json` (v1) exists and `.vct/profile.json` (v2) does not, automatically split its fields into the 4 top-level axes (`format`, `theme`, `medium`, `editorial`), write `.vct/profile.json` and refreshed `.vct/BRAND.md`, and keep zero legacy aliases in runtime code.

---

## 2. Native Theme Auto-Installer (`FRAME.md` & `awesome-design-md`)

### Retail Isolation & Runtime Download Policy
- **Zero committed PC-specific code:** Never commit machine-specific paths, usernames, or local config values into the repository; everything must work identically after installation on any user's Windows, macOS, or Linux machine.
- **Runtime detection & on-demand downloads allowed:** Once installed on a user's machine, VCT may dynamically detect local HyperFrames/browser installs, save PC-specific cache/config files locally, and download fonts, themes, and brand specs on demand into the user's `.vct/` workspace or global cache.
- **Allowlisted sources only:**
  1. **HyperFrames `frame-presets` (13 presets):** Locate dynamically via the user's installed HyperFrames package/CLI discovery first; fallback to HTTPS fetch from `https://raw.githubusercontent.com/heygen-com/hyperframes/main/skills/hyperframes/assets/frame-presets/<slug>/FRAME.md`.
  2. **`VoltAgent/awesome-design-md`:** Discover catalog index dynamically from `https://api.github.com/repos/VoltAgent/awesome-design-md/contents/` (cached locally with TTL in `.vct/cache/`), and fetch `<slug>/DESIGN.md` from `https://raw.githubusercontent.com/VoltAgent/awesome-design-md/main/...` on selection into `<workspace>/.vct/themes/<slug>.json`.
  3. **Local file:** Any user-supplied `FRAME.md` or `DESIGN.md` inside the workspace.
- **Hard guardrails:** HTTPS only, max response size (512 KB), request timeout (15s), strict color/font sanitizer (reusing `lib/hyperframes-variables.js` validators to block CSS/HTML/script injection), slug allowlist validation (`^[a-z0-9-]+$`), offline cache fallback, and atomic writes to `<workspace>/.vct/themes/<slug>.json`.
- **Parser (`lib/theme-importer.js`):**
  - **Strict `FRAME.md` parser:** Extracts YAML frontmatter `colors`, `typography` (`fontFamily`), `spacing`, and prose Do's/Don'ts cleanly.
  - **Best-effort `DESIGN.md` parser:** Extracts hex/RGB/HSL color tokens (mapping canvas/background, surface/card, text/ink, primary/accent roles heuristically), font family declarations, and a short visual-tone summary. Returns `{ confidence, warnings, extractedTokens }` so users preview and confirm low-confidence parses before locking.
  - **Font Audit & Runtime Download:** Compares every extracted font against HyperFrames' 18 bundled families (`Inter`, `Montserrat`, `Outfit`, `Nunito`, `Oswald`, `League Gothic`, `Archivo Black`, `Space Mono`, `IBM Plex Mono`, `JetBrains Mono`, `EB Garamond`, `Playfair Display`, `Source Code Pro`, `Noto Sans JP`, `Roboto`, `Open Sans`, `Lato`, `Poppins`). For missing families, supports three explicit choices:
    1. **Download `.woff2` on demand** into `<workspace>/assets/fonts/` (or copy from the user's detected HyperFrames preset folder) and emit `@font-face` rules automatically.
    2. **Auto-map to nearest bundled HyperFrames font** for zero-asset offline/cloud portability.
    3. **Keep exact font name** as declared without downloading.
- **Auto-install UX:** Selecting any catalog theme slug in `vct_brand` / `vct_route` automatically checks `.vct/themes/<slug>.json` → local cache → upstream source, installs + sanitizes it, applies it **only** to the `theme` axis, and regenerates `data-composition-variables` when targeting HyperFrames.

---

## 3. Expanded Medium & Motion Catalog (14 Refactored + 11 New = 25 Mediums)

### Existing 14 (Refactored to Remove Hardcoded Palette/Font Duplication)
`dev-editorial-telemetry`, `editorial-dark-ui`, `opus-kinetic-editorial`, `lemo-neo-noir`, `lemo-golden-editorial`, `lemo-cyber-telemetry`, `print-paper-essay`, `p5-brush-watercolor`, `p5-chalk-diagram`, `pixelfx-arcade-crt`, `pixelfx-glitch-hud`, `threejs-hologram-stage`, `threejs-rapier-physics`, `blender-exploded-hardware`

### 11 New Medium & Motion Options
| Medium ID | Engine / Runtime | Motion & Visual Grammar | Key Notes |
| :--- | :--- | :--- | :--- |
| `lottie-vector-character` | `hyperframes` / `lottie` (`window.__hfLottie`) | Crisp flat vector animation, character gestures, After Effects exports | Finite loop + `autoplay: false`; works with `.lottie` / JSON assets |
| `liquid-glass-ui` | `hyperframes` / `webgpu` | Frosted translucent cards, refracted glass icons, aurora shader backdrop | Sets `runtimeRequirements: ["webgpu-browser"]`; auto-warns + falls back cleanly |
| `d3-data-atlas` | `hyperframes` / `d3` + `gsap` | Choropleth, hex, bubble, flow-arc maps & animated editorial charts | Driven by GSAP `onUpdate`, baked basemap imagery |
| `code-morph-cinema` | `hyperframes` / `shiki` + `webgl` | Live token typing, colored diffs, Magic Move morphing, 3D/particle code reveals | Reuses HyperFrames Registry `code-*` blocks |
| `paper-collage-cutout` | `hyperframes` / `gsap-dom` + SVG | Layered photo/paper cutouts, torn edges, subtle stop-motion jitter & drop shadows | Pairs strongly with `editorial-forest`, `biennale-yellow`, or `bold-poster` |
| `stop-motion-tactile` | `hyperframes` / `gsap-dom` | Posterized 12–15 fps stepped animation with seeded wobble & film grain | Gives handcrafted tactile feel to any Theme |
| `anime-svg-blueprint` | `hyperframes` / `anime-svg` (`window.__hfAnime`) | Schematic line draw-ons, callout drafting, `anime.createSeededRandom` | Technical/explainer aesthetic without locking colors |
| `shader-atmosphere-vfx` | `hyperframes` / `webgl` | Domain-warp dissolves, light leaks, ripple/vortex transitions, chromatic accents | Capped at <=2 shader transitions per video per HyperFrames guidance |
| `talking-head-clean` | `ffmpeg` / `hyperframes` | Presenter-first framing, punch-in emphasis cuts, lower thirds, cutout overlays | Dedicated talking-head medium (distinct from UI/motion promos) |
| `blender-turntable-studio` | `blender` / `blender-cycles` | PBR product turntable, softbox/rim lighting cyclorama, smooth orbital camera | Lighter CGI option than `blender-exploded-hardware` |
| `kinetic-beat-montage` | `ffmpeg` / `hyperframes` | Frame-accurate beat/onset-locked cuts driven by `vct_beat_sync` markers | Audio-first pacing medium across clips, stills, or motion cards |

---

## 4. YouTube Research & Style Cloning Adaptation

- **`tools/node/style_probe.mjs`:** Emit structured **per-axis extraction** alongside raw metrics:
  - `extractedAxes.format` (`resolution`, `aspectRatio`, `fps`, `suggestedTargetLufs`)
  - `extractedAxes.theme` (`colors`: `background`, `surface`, `primary`, `accent`, `text`, plus `source: "reference-video"`)
  - `extractedAxes.editorial` (`pacing`: `maxShotSeconds`, `cutsPerMinute`, `zoomOnEmphasis`, `sfx.targetDialogueDb`)
  - `extractedAxes.mediumHints` (heuristic cadence/brightness/motion tags so agent + contact-sheet inspection can recommend a matching Medium & Motion option)
- **`vct_brand(action: "clone_style")`:** Add `applyAxes` parameter (default `["format", "theme", "editorial"]`, or any subset like `["editorial"]` to adopt **only** a creator's pacing while keeping your own Theme and Format!).
- **`vct_research` (`mode: "channel" | "video" | "transcript" | "script_check"`):**
  - `script_check` reads strictly from `profile.editorial.script` (`targetAudience`, `language`, `targetWpm`, `forbiddenPhrases`).
  - `video` & `channel` summaries include concise per-axis takeaway prompts (Format, Theme palette, Medium/Motion hints, Editorial hook & cut cadence) so findings drop cleanly into the 5-axis profile.
- **`skills/yt-research/SKILL.md`:** Update workflow to map outlier findings directly onto the 5 axes.

---

## 5. Interactive Studio Visual Configurator (Replaces Text Interviews & Static HTML Sheets)

- **Built directly into the existing Video Creation Studio sidebar (`Brand` tab):** Leverages the sidecar's existing first-party interactive JS/CSS runtime (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`) and backend HTTP action handlers (`createStudioActionHandlers`), eliminating any duplicate static `.vct/previews/axis-explorer.html` file.
- **Pinned live intersection preview:** At the top of the `Brand` tab, a live frame mockup updates instantaneously as you select options across axes—displaying the **Format** aspect ratio and safe-zone overlay, **Theme** background/surface/primary/accent/text palette and real font pairing, **Medium & Motion** runtime/feel badge, and **Voice & Editorial** caption/tone preview together.
- **Sub-tabs mirroring the 5 axes (plus Starter Bundles):**
  1. **Bundles:** 1-click starting combos (`Creator`, `Documentary`, `Tech Promo`, `Dev Technical`, `Shorts`, `Neutral`) that pre-populate all four profile axes.
  2. **Format:** Proportional wireframe cards (`16:9`, `9:16`, `4:5`, `1:1`, `21:9`) showing resolution, FPS, safe zones, and target LUFS.
  3. **Theme:** Real color-swatch cards (light/dark polarity, mini title + card previews), live search, and 1-click **Install** buttons for the 13 HyperFrames `frame-presets` and `awesome-design-md` catalog—showing Font Audit badges with on-demand `.woff2` download or bundled-font fallback.
  4. **Medium & Motion:** Visual cards for all 25 mediums with engine badge, runtime tag, motion-feel summary, and a clear WebGPU requirement badge on `liquid-glass-ui`.
  5. **Voice & Editorial:** Language picker, Target Audience cards, tone/style/WPM controls, forbidden phrases editor, voice profile selector with audition playback, pacing, and SFX mix sliders.
  6. **Shot Recipes:** Browsable reference cards showing what each scene layout does (applied per shot inside `Timeline`).
- **CSP-safe backend proxying (`sidecars/studio/handlers.mjs`):** Studio enforces `default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'`. External GitHub `awesome-design-md` catalog queries, theme installs, and `.woff2` font downloads run exclusively through local Node API endpoints (`/api/themes/...`, `/api/fonts/...`) with caching and validation, and local preview fonts are served back from `'self'`. Dynamic swatch colors/previews render via CSP-compliant local styling (CSSOM/SVG or scoped styles).
- **Single-step agent handoff (`brand-griller/SKILL.md` & `rules/AGENTS.md`):**
  1. Agent pre-selects smart defaults (from the user's prompt, a Starter Bundle, or YouTube research) and saves them to `.vct/profile.json`.
  2. Agent directs the user to open **Video Creation Studio → Brand** (surfacing the Studio pane toggle pill when available).
  3. Agent emits **one** `ask_question` pause: *"I've saved my selections in Studio — proceed"*, *"Use the pre-selected defaults and proceed"*, or *"Adjust options in chat instead"* (lightweight headless/CLI fallback).

---

## 6. Phased Implementation Plan

1. **Phase 1 — Axis Presets & Schema:** Create `presets/formats/`, `presets/themes/` (minimal built-ins), `presets/mediums/` (14 refactored + 11 new), `presets/editorial/`, `presets/bundles/`; write `lib/profile-schema.js` with strict zero-overlap validation and one-way v1→v2 automatic migration.
2. **Phase 2 — Theme Importer, Auto-Installer & Font Audit:** Create `lib/theme-importer.js` (`FRAME.md` + `DESIGN.md` parser, font audit, on-demand `.woff2` downloader / `@font-face` generator, allowlisted HTTPS fetcher with TTL cache/timeouts/size limits/sanitization); integrate directly with `lib/hyperframes-variables.js`.
3. **Phase 3 — Interactive Studio `Brand`-Tab Configurator:** Add backend API routes/actions for browsing axes, installing themes, and serving local preview `.woff2` fonts (`lib/studio-actions.js`, `sidecars/studio/handlers.mjs`); replace the static overview form in `sidecars/studio/overview-view.js` (modularized into focused sub-views well under 500 lines each) with the live preview card and 6 sub-tabs.
4. **Phase 4 — Tooling, Router & Research Updates:** Refactor `lib/router.js`, `lib/tools-brand.js`, `lib/tools-route.js`, `lib/tools-research.js`, `lib/tool-schemas.js`, `lib/format.js`, `lib/format-render.js`, `tools/node/style_probe.mjs`, and `tools/node/vct_cli.mjs` to consume the 5-axis v2 profile cleanly with zero duplicate aliases.
5. **Phase 5 — Skills, Rules & Documentation:** Update `brand-griller`, `motion-director`, `yt-research`, `video-creation-toolkit`, `rules/AGENTS.md`, `README.md`, and `CHANGELOG.md` (zero historical references, end-user friendly).
6. **Phase 6 — Selective Test Reset & Verification:**
   - **Recommended test strategy:** Delete and cleanly rewrite *only* tests tightly coupled to the redesigned brand/style/preset/router/research/variables/studio-brand layers (`test_router.js`, `test_script.js`, `test_tools.js`, `test_pipelines.js`, `test_hyperframes_variables.js`, `test_research_format.js`, `test_sidecar_ui.js` as needed), while **preserving** regression tests for untouched subsystems (TTS daemon/hardware/resilience, audio mastering, Whisper, SQLite, hooks, job worker, range requests).
   - Run full `npm test` (logged to `Logs/npm-test.log`), `node --check` on all touched JS/MJS files, and visually verify all 6 sub-tabs of the Studio `Brand` configurator in the browser/sidebar.

---

## 7. Incorporated Design Decisions & Risk Mitigations

| Decision / Risk | Committed Mitigation |
| :--- | :--- |
| Retail-isolation vs. runtime personalization | Zero committed PC-specific paths or configs in the repo; dynamic runtime detection, local caching, and on-demand downloads of themes, brands, and `.woff2` fonts are fully allowed on each user's machine |
| Test strategy (avoid churn without losing core safety) | Scoped test reset: delete and cleanly rewrite *only* tests coupled to the redesigned brand/theme/medium/router/research/variables/Studio-brand layers, while preserving regression tests for untouched subsystems (TTS, audio mastering, Whisper, SQLite, hooks, job workers, range requests) |
| Visual onboarding instead of text quizzes | Interactive configurator inside Studio's `Brand` tab with pinned live preview, real color swatches, font specimens, and single-step `ask_question` handoff (with lightweight chat fallback when headless) |
| Studio strict CSP (`default-src 'self'; connect-src 'self'; style-src 'self'`) | Proxy all GitHub theme catalog queries, installs, and `.woff2` font downloads through local Node endpoints; serve fonts from `'self'` and apply dynamic swatch styling via CSP-safe local CSS/DOM |
| No redundant UI maintenance | Drop the separate static `.vct/previews/axis-explorer.html` file in favor of the single live Studio configurator |
| GitHub rate limits / offline failures during `awesome-design-md` auto-install | Local TTL cache in `.vct/cache/`, clear error message with offline fallback to local `DESIGN.md` or built-in themes |
| Free-form `DESIGN.md` parsing yields inaccurate color roles | Return `{ confidence, warnings }` + require preview confirmation when confidence is low |
| Security risk (XSS/CSS injection/prompt injection) from fetched Markdown | Allowlist GitHub/HTTPS hosts, 512 KB cap, 15s timeout, strict color/font sanitizer, strip scripts/HTML, treat prose as untrusted text |
| `liquid-glass-ui` fails without WebGPU browser | Declare `runtimeRequirements: ["webgpu-browser"]` so `vct_route` warns and falls back gracefully |
| 5-axis onboarding feels longer than 2 rounds | Pre-populate from Starter Bundles or YouTube research; user only clicks the axes they want to change |
| Missing `@font-face` files in 11 of 13 HyperFrames presets | Run automatic Font Audit on install offering on-demand `.woff2` download (with `@font-face` generation), bundled-font auto-mapping, or exact-name passthrough |
| Zero-legacy migration from existing workspaces | One-way automatic background migration from `.vct/brand-design-system.json` (v1) to `.vct/profile.json` (v2), with zero legacy aliases in runtime code |
| Minimal MCP tool surface bloat | Keep the existing 14-tool MCP surface rather than adding 5 new top-level axis tools; expose axis selection and theme auto-install cleanly through `vct_brand` / `vct_route` |
