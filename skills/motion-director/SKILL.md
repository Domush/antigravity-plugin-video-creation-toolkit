---
name: motion-director
description: Intelligent video engine and 5-axis preset router (vct_storyboard), HyperFrames 400+ block and component registry discovery and installation, curated Medium & Motion (presets/mediums/), Format (presets/formats/), Theme (presets/themes/), Editorial (presets/editorial/), Bundle (presets/bundles/), and Shot Recipe (presets/shots/) browser, librosa beat/onset sync (vct_audio), and deterministic rendering (vct_render) across HyperFrames, Blender, and FFmpeg. Use when designing motion graphics, promos, 2D/3D explainers, or beat-synced edits.
---

# Motion Director (`motion-director`)

Select the optimal local rendering engine (`hyperframes`, `ffmpeg`, or `blender`), **Medium & Motion** preset, and **Shot Recipes** tailored to the active resolved profile (`.vct/profile.json` + optional series/video overrides; inspect with `vct_library(action: "resolve_profile")`), and synchronize cuts or animations to music beats.

## Engine & Medium Selection Matrix (25 Mediums in `presets/mediums/`)

| Content & Aesthetic | Primary Engine | Medium Presets (`presets/mediums/`) |
| :--- | :--- | :--- |
| Shorts, plugin reviews, changelogs, SaaS UI, essays | `hyperframes` | `dev-editorial-telemetry`, `editorial-dark-ui`, `print-paper-essay`, `code-morph-cinema`, `d3-data-atlas` |
| Stylized film, kinetic type, Lemo noir/golden/cyber HUD | `hyperframes` | `opus-kinetic-editorial`, `lemo-neo-noir`, `lemo-golden-editorial`, `lemo-cyber-telemetry`, `liquid-glass-ui` |
| Hand-painted Canvas 2D, vector/SVG, collage, stop-motion | `hyperframes` | `p5-brush-watercolor`, `p5-chalk-diagram`, `paper-collage-cutout`, `stop-motion-tactile`, `anime-svg-blueprint`, `lottie-vector-character` |
| Pixel CRT VFX, shader transitions, WebGL 3D overlays | `hyperframes` | `pixelfx-arcade-crt`, `pixelfx-glitch-hud`, `shader-atmosphere-vfx`, `threejs-hologram-stage`, `threejs-rapier-physics` |
| Exploded hardware CGI & PBR product turntable | `blender` | `blender-exploded-hardware`, `blender-turntable-studio` |
| Talking-head cuts & beat-locked montages | `ffmpeg` / `hyperframes` | `talking-head-clean`, `kinetic-beat-montage` |

> **WebGPU Runtime Note (`liquid-glass-ui`):** `liquid-glass-ui` uses WebGPU shaders and declares `runtimeRequirements: ["webgpu-browser"]`. When a WebGPU-capable browser runtime is unavailable, `vct_storyboard(action: "route_recommend")` warns automatically and recommends a clean fallback medium.

> **Shader Transition Budget (`shader-atmosphere-vfx`):** Limit domain-warp/vortex shader dissolves to at most 2 per video for visual restraint and smooth capture performance.

---

## Execution Workflow

1. **Route & Inspect 5-Axis Presets (`vct_storyboard`):**
   - Run `vct_storyboard(action: "route_recommend", contentType, aesthetic, inputs, aspectRatio)` to select the best available engine, Medium preset, and fallback guidance.
   - Browse or fetch presets across all axis folders with `vct_storyboard(action: "preset_list", category: "format" | "theme" | "medium" | "editorial" | "bundle" | "shot")` and `vct_storyboard(action: "preset_get", id: "...")`:
     - `presets/formats/` (6 formats: `youtube-16x9`, `shorts-9x16`, `reels-4x5`, `cinema-24`, `square-1x1`, `ultrawide-21x9`)
     - `presets/themes/` (built-in `neutral-dark`, `neutral-light` + auto-installed HyperFrames `frame-presets` and `awesome-design-md` themes in `.vct/themes/`)
     - `presets/mediums/` (25 palette-free motion & rendering mediums)
     - `presets/editorial/` (6 voice/script/pacing profiles)
     - `presets/bundles/` (6 thin starter bundles pointing to the 4 profile axes)
     - `presets/shots/` (15 per-scene shot recipes applied per shot in Storyboard / Timeline)
   - Treat preset dimensions and word/line counts as adjustable layout defaults that adapt to the user's content and language.
   - **Discover & Install HyperFrames Registry Blocks/Components:** Before hand-building custom transitions, overlays, lower thirds, kinetic type, captions, charts, maps, or 3D stages for HyperFrames, query the 400+ item catalog in English with `vct_storyboard(action: "registry_search", query: "...", type: "block" | "component", tag: "...", limit: 25)` (keep `onDevice: false` unless the user explicitly opts in to the one-time ~33 MB semantic search model download). Install selected items directly into the project workspace with `vct_storyboard(action: "registry_add", names: ["..."], vars: {...}, force: false)` and wire the returned files or mount snippet into `index.html`.

2. **Extract Beat & Onset Grid (`vct_audio`):**
   When editing to music or rhythmic transitions:
   ```json
   {
     "action": "beat_sync",
     "audioPath": "audio/track.mp3",
     "fps": 30,
     "sensitivity": 0.5
   }
   ```
   - Use the returned `bpm`, `downbeatsSec`, `beatFrames`, and `onsetFrames` (saved under `.vct/series/<seriesId>/videos/<videoId>/beat_sync/`) to snap shot boundaries, emphasis hits, and scene transitions to exact frames.

3. **Compose Scenes & Sync Timing:**
   - For narrated videos, convert `.vct/series/<seriesId>/videos/<videoId>/script.json` to shots via `vct_script(action: "to_storyboard")` and synthesize audio (or attach user audio) so shot `durationSec` values align with spoken segments.
   - Apply Theme, Format, Medium, and Editorial tokens from `.vct/profile.json` (plus any user-requested overrides). Mediums carry **motion grammar only**—never hardcode competing colors or fonts over the active `theme` axis.
   - For live-editable HyperFrames compositions, generate or sync `data-composition-variables` and matching CSS custom properties (`var(--color-ground)`, `var(--color-ink)`, `var(--color-accent)`, `var(--font-display)`) via `vct_brand(action: "export_hyperframes", outPath: "index.html")` so Studio's Variables panel stays wired to the project Theme.
   - Modularize HyperFrames shots into `compositions/*.html` mounted in `index.html`, verify safe zones and layout with `hyperframes check`, and save/inspect the storyboard (`vct_storyboard`) before rendering.

4. **Smoke-Test & Full Render (`vct_render`):**
   - Follow [rules/AGENTS.md](../../rules/AGENTS.md) for asset consent, storyboard inspection, `previewSeconds: 7–10` smoke tests, and `async: true` polling:
     ```json
     {
       "engine": "hyperframes",
       "entry": "scenes/main.html",
       "previewSeconds": 8,
       "audioPath": "audio/track.mp3"
     }
     ```
   - `vct_render` automatically attaches `.vct/series/<seriesId>/videos/<videoId>/voiceover/voiceover.wav` and `captions.srt` when present unless overridden or `useVoiceover: false` is passed.
   - After smoke-test verification, run the full `vct_render` (passing `exportJianying: true` if an editable timeline draft is requested).
