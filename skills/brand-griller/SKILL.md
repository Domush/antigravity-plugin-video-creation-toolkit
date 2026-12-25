---
name: brand-griller
description: 5-axis creative profile configurator, Studio visual handoff, native FRAME.md/DESIGN.md theme installer, and selective reference-video style cloner using vct_brand and Video Creation Studio. Produces .vct/profile.json (schemaVersion 2) and .vct/BRAND.md. Use whenever a workspace lacks a creative profile or when customizing Format, Theme, Medium & Motion, or Voice & Editorial axes.
---

# Brand & Profile Configurator (`brand-griller`)

Establish a tailored, zero-overlap 5-axis creative profile stored in `.vct/profile.json` (`schemaVersion: 2`) and `.vct/BRAND.md`:

- **1. Format (`presets/formats/`):** `aspectRatio`, `resolution`, `fps`, `maxDurationSec`, `safeZones`, `targetLufs`.
- **2. Theme (`presets/themes/` + `.vct/themes/`):** `colors`, `fonts`, `captions`, `borders`, `surfaces`, `source`, `fontAudit`.
- **3. Medium & Motion (`presets/mediums/`):** `engine`, `runtime`, `runtimeRequirements`, `motionGrammar`, `aestheticTags`.
- **4. Voice & Editorial (`presets/editorial/`):** `script` (`language`, `targetAudience`, `tone`, `style`, `detailLevel`, `targetWpm`, `hookStyle`, `instructions`, `forbiddenPhrases`), `voiceover`, `pacing`, `sfx`.
- **5. Shot Recipes (`presets/shots/`):** Per-scene layouts applied per shot in Storyboard / Timeline.

Starter Bundles (`presets/bundles/`: `neutral`, `creator`, `tech-promo`, `documentary`, `shorts-vertical`, `dev-technical`) are thin pointers that pre-populate the 4 profile axes in one click; any single axis can be swapped independently.

## Workflow Decision Tree

1. **Check Existing Creative Profile First:**
   - Call `vct_brand(action: "get")`. Earlier workspace profiles auto-upgrade to `.vct/profile.json` on load.
   - If `configured: true`, summarize the active `format`, `theme`, `medium`, and `editorial` axes concisely and confirm whether to reuse or tweak them in Studio.
   - If `configured: false`, run **Path A** (reference video cloning) or **Path B** (single-step Studio handoff).

2. **Path A — Selective Style Cloning from 1–3 Reference Videos:**
   When the user provides 1–3 local clips or URLs to match:
   ```json
   {
     "action": "clone_style",
     "referenceVideos": ["ref1.mp4", "https://youtu.be/..."],
     "applyAxes": ["format", "theme", "editorial"]
   }
   ```
   - `applyAxes` defaults to `["format", "theme", "editorial"]` and accepts any subset (for example `["editorial"]` to adopt only a creator's pacing while keeping your own Format and Theme).
   - `clone_style` returns `extractedAxes` including `mediumHints` so you can recommend a matching preset from `presets/mediums/`.
   - Review the extracted tokens with the user or let them refine any axis inside **Video Creation Studio → Brand**.

3. **Path B — Single-Step Studio Visual Handoff (Default):**
   Replace multi-round text quizzes with a single visual configurator handoff:
   1. **Pre-select smart defaults and save `.vct/profile.json`:** Derive initial values from the user's prompt, a Starter Bundle (`vct_brand(action: "bundle_list")`, or `vct_brand(action: "axes_list")` to inspect individual axes), or YouTube research findings, and save via:
      ```json
      {
        "action": "init",
        "bundle": "documentary",
        "config": {
          "format": {},
          "theme": {},
          "medium": {},
          "editorial": {}
        }
      }
      ```
      (Or `action: "set"` for updating an existing profile.)
   2. **Direct the user to Studio:** Instruct the user to open **Video Creation Studio → Brand** to preview the pinned live intersection mockup, toggle the 3-way scope pill (**Workspace Base | Series | This Video**) with `Inherited` / `Overridden` badges and one-click `Reset axis` / `Reset` controls, and customize all 6 sub-tabs (`Bundles`, `Format`, `Theme`, `Medium & Motion`, `Voice & Editorial`, `Shot Recipes`) with real color swatches, font specimens, and runtime badges.
   3. **Emit one `ask_question` pause** with three clear options:
      - `(Recommended) I've saved my selections in Studio — proceed`
      - `Use the pre-selected defaults and proceed`
      - `Adjust options in chat instead`

4. **Headless / Chat Fallback:**
   Only when the user selects *"Adjust options in chat instead"* (or is running without the Studio pane), confirm only the axes they want to change:
   - **Format:** `youtube-16x9`, `shorts-9x16`, `reels-4x5`, `cinema-24`, `square-1x1`, or `ultrawide-21x9`.
   - **Theme:** Built-in `neutral-dark` / `neutral-light`, one of the 13 auto-installed HyperFrames `frame-presets`, a VoltAgent `awesome-design-md` catalog slug, or a local `FRAME.md` / `DESIGN.md`. Check `fontAudit` for missing fonts (offer on-demand `.woff2` download into `assets/fonts/`, bundled-font mapping, or exact-name passthrough).
   - **Medium & Motion:** Pick from the 25 presets in `presets/mediums/` (noting WebGPU browser requirements if choosing `liquid-glass-ui`).
   - **Voice & Editorial:** Starter preset (`creator-casual`, `doc-narrator`, `dev-changelog`, `product-pitch`, `educator-clear`, `news-brief`), `targetAudience` (`end-users`, `general-public`, `technical`, `experts`, or custom), `language`, `targetWpm`, `tone`, `forbiddenPhrases`, pacing, SFX mix, and optional Higgs Audio v3 zero-shot voice cloning (`referenceAudio` + `referenceText`).

5. **Persist & Export Variables:**
   - Verify `.vct/profile.json` and `.vct/BRAND.md` exist and present a concise summary of the locked 5-axis settings.
   - When targeting HyperFrames, export live-editable Theme variables and a starter `index.html` scaffold via `vct_brand(action: "export_hyperframes", outPath: "index.html")`.
