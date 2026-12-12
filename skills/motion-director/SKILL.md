---
name: motion-director
description: Intelligent video engine and preset router (vct_route), curated style/shot recipe browser (presets/styles, presets/shots), librosa beat/onset sync (vct_beat_sync), and deterministic rendering (vct_render) across HyperFrames, Remotion, Lemo styles, p5.brush, PixelFX, Three.js/Rapier, Blender, and FFmpeg. Use when designing motion graphics, promos, 2D/3D explainers, or beat-synced edits.
---

# Motion Director (`motion-director`)

Select the optimal local rendering engine and curated style/shot recipe—never default to generic motion slop—and synchronize cuts or animations to music beats.

## Engine Selection Matrix

| Content & Aesthetic | Primary Engine | Curated Preset Families |
| :--- | :--- | :--- |
| Data-driven Shorts, plugin reviews, changelogs, print essays | `template` | `dev-editorial-telemetry`, `editorial-dark-ui`, `print-paper-essay`, `annotated-terminal`, `score-verdict-dial`, `changelog-diff` |
| Talking-head, screen-share, editorial essays | `hyperframes` | `opus-kinetic-editorial`, `talking-head-callout`, `browser-tour`, `lower-third` |
| SaaS / product launch promos & UI showcases | `remotion` | `editorial-dark-ui`, `kinetic-chart`, `split-versus`, `word-screen` |
| Stylized film aesthetic (noir, golden, telemetry) | `hyperframes` / `threejs` | `lemo-neo-noir`, `lemo-golden-editorial`, `lemo-cyber-telemetry` |
| Hand-painted 2D character or chalk explainers | `p5` | `p5-brush-watercolor`, `p5-chalk-diagram`, `hand-drawn-diagram` |
| Retro arcade, CRT, or pixel-art VFX overlays | `p5` / `hyperframes` | `pixelfx-arcade-crt`, `pixelfx-glitch-hud`, `particle-reveal` |
| 3D holograms, rigid-body physics, spatial charts | `threejs` | `threejs-hologram-stage`, `threejs-rapier-physics`, `physics-drop` |
| Exploded hardware CGI & camera fly-throughs | `blender` | `blender-exploded-hardware`, `exploded-callout` |
| Fast rough cuts, muxing, concat, caption burn-in | `ffmpeg` | `beat-montage`, `quote-card` |

---

## Execution Workflow

1. **Route & Inspect Presets (`vct_route`):**
   - Run `vct_route(action: "recommend", contentType, aesthetic, inputs, aspectRatio)` to get the best engine given installed local runtimes, plus automatic fallback guidance.
   - Browse or fetch exact recipe tokens with `vct_route(action: "list_presets", category: "style" | "shot")` and `vct_route(action: "get_preset", id: "...")`.

2. **Extract Beat & Onset Grid (`vct_beat_sync`):**
   When editing to music or rhythmic transitions:
   ```json
   {
     "audioPath": "audio/track.mp3",
     "fps": 30,
     "sensitivity": 0.5
   }
   ```
   - Use the returned `bpm`, `downbeatsSec`, `beatFrames`, and `onsetFrames` (saved under `.vct/beat_sync/`) to snap shot boundaries, scale pops, and scene transitions to exact frame numbers.

3. **Sync Voiceover, Author Scenes & Pre-Render Storyboard (`Script -> Voiceover -> Storyboard -> Smoke Test -> Render`):**
   - When using narrated audio, convert `.vct/script.json` to shots via `vct_script(action: "to_storyboard")` and synthesize via `vct_voiceover` so shot `durationSec` values match actual spoken segment durations and `captions.srt` is ready.
   - Apply tokens from `.vct/brand-design-system.json` (never invent off-brand colors or fonts).
   - For HTML/`template` scenes, rely on the auto-injected `window.__VCT__` runtime (`ease`, `stagger`, `sceneAt`, `wordAt`, `captionAt`, `cueProgress`, `rng`) and pass `--safe-zone shorts --check-layout` during capture/render to catch clipping or UI collisions early.
   - Register shots via `vct_storyboard(action: "save_shots", shots)` and generate stills/contact sheet via `vct_storyboard(action: "contact_sheet")` (supports video, image, and headless-browser `.html`/URL shots).
   - Visually inspect the contact sheet via `read_file`.

4. **Smoke-Test Render Before Full Render (`vct_render`):**
   - Always test complex scenes first with `previewSeconds: 7–10`:
     ```json
     {
       "engine": "hyperframes",
       "entry": "scenes/main.html",
       "previewSeconds": 8,
       "audioPath": "audio/track.mp3"
     }
     ```
   - When `.vct/voiceover/voiceover.wav` and `captions.srt` exist, `vct_render` automatically muxes voiceover audio and captions across engines unless explicitly overridden or disabled.
   - **Media & Asset Consent + Visual/Audio Previews:** Never silently pick workspace B-roll, screenshots, logos, or music tracks; stage candidate options in `.vct/media-review.json` / `.vct/previews/*.html` (for Studio `Media & Asset Approval`) or visual contact sheets and confirm with `ask_question` before rendering.
   - For long `vct_render`, `vct_voiceover`, `vct_beat_sync`, or `vct_storyboard` tasks, pass `async: true` and poll with `schedule` sleep/wake + `vct_status({ action: "get", jobId })`.
   - After smoke-test approval, run the full `vct_render` (with `exportJianying: true` if an editable timeline draft is requested).
