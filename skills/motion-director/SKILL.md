---
name: motion-director
description: Intelligent video engine and preset router (vct_route), HyperFrames 400+ block and component registry discovery and installation, curated style/shot recipe browser (presets/styles, presets/shots), librosa beat/onset sync (vct_beat_sync), and deterministic rendering (vct_render) across HyperFrames, Blender, and FFmpeg. Use when designing motion graphics, promos, 2D/3D explainers, or beat-synced edits.
---

# Motion Director (`motion-director`)

Select the optimal local rendering engine (`hyperframes`, `ffmpeg`, or `blender`) and style/shot recipes tailored to the user's creative brief, and synchronize cuts or animations to music beats.

## Engine Selection Matrix

| Content & Aesthetic | Primary Engine | Curated Preset Families |
| :--- | :--- | :--- |
| Shorts, plugin reviews, changelogs, SaaS UI, essays | `hyperframes` | `dev-editorial-telemetry`, `editorial-dark-ui`, `print-paper-essay`, `annotated-terminal`, `score-verdict-dial`, `changelog-diff` |
| Stylized film, kinetic type, Lemo noir/golden/cyber HUD | `hyperframes` | `opus-kinetic-editorial`, `lemo-neo-noir`, `lemo-golden-editorial`, `lemo-cyber-telemetry`, `kinetic-chart`, `split-versus`, `word-screen` |
| Hand-painted Canvas 2D, pixel CRT VFX, or WebGL 3D overlays | `hyperframes` | `p5-brush-watercolor`, `p5-chalk-diagram`, `hand-drawn-diagram`, `pixelfx-arcade-crt`, `pixelfx-glitch-hud`, `threejs-hologram-stage`, `threejs-rapier-physics` |
| Exploded hardware CGI, PBR materials & camera fly-throughs | `blender` | `blender-exploded-hardware`, `exploded-callout` |
| Fast rough cuts, muxing, concat, caption burn-in | `ffmpeg` | `beat-montage`, `quote-card`, `talking-head-callout`, `lower-third` |

---

## Execution Workflow

1. **Route & Inspect Presets (`vct_route`):**
   - Run `vct_route(action: "recommend", contentType, aesthetic, inputs, aspectRatio)` to select the best available engine and fallback guidance.
   - Browse or fetch recipe tokens with `vct_route(action: "list_presets", category: "style" | "shot")` and `vct_route(action: "get_preset", id: "...")`. Treat preset dimensions and word/line counts as adjustable layout defaults that adapt to the user's content and language.
   - **Discover & Install HyperFrames Registry Blocks/Components:** Before hand-building custom transitions, overlays, lower thirds, kinetic type, captions, charts, maps, or 3D stages for HyperFrames, query the 400+ item catalog in English with `vct_route(action: "registry_search", query: "...", type: "block" | "component", tag: "...", limit: 25)` (keep `onDevice: false` unless the user explicitly opts in to the one-time ~33 MB semantic search model download). Install selected items directly into the project workspace with `vct_route(action: "registry_add", names: ["..."], vars: {...}, force: false)` and wire the returned files or mount snippet into `index.html`.

2. **Extract Beat & Onset Grid (`vct_beat_sync`):**
   When editing to music or rhythmic transitions:
   ```json
   {
     "audioPath": "audio/track.mp3",
     "fps": 30,
     "sensitivity": 0.5
   }
   ```
   - Use the returned `bpm`, `downbeatsSec`, `beatFrames`, and `onsetFrames` (saved under `.vct/beat_sync/`) to snap shot boundaries, emphasis hits, and scene transitions to exact frames.

3. **Compose Scenes & Sync Timing:**
   - For narrated videos, convert `.vct/script.json` to shots via `vct_script(action: "to_storyboard")` and synthesize audio (or attach user audio) so shot `durationSec` values align with spoken segments.
   - Apply tokens from `.vct/brand-design-system.json` (and any user-requested overrides).
   - For live-editable HyperFrames compositions, generate or sync `data-composition-variables` and matching CSS custom properties (`var(--color-ground)`, `var(--color-ink)`, `var(--color-accent)`, `var(--font-display)`) via `vct_brand(action: "export_hyperframes", outPath: "index.html")` so Studio's Variables panel stays wired to the project brand.
   - For HyperFrames compositions, modularize shots into `compositions/*.html` mounted in `index.html`, verify safe zones and layout with `hyperframes check`, and save/inspect the storyboard (`vct_storyboard`) before rendering.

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
   - `vct_render` automatically attaches `.vct/voiceover/voiceover.wav` and `captions.srt` when present unless overridden or `useVoiceover: false` is passed.
   - After smoke-test verification, run the full `vct_render` (passing `exportJianying: true` if an editable timeline draft is requested).
