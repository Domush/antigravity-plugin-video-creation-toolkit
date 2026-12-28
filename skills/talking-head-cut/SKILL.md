---
name: talking-head-cut
description: Multilingual local Whisper speech transcription, automated silence and repeated-take removal, subtitle generation, subject cut-out overlays, and rough-cut assembly via vct_qa (probe), vct_audio (transcribe), and vct_render. Use when editing talking-head videos, podcasts, tutorials, or voiceovers.
---

# Talking-Head Rough Cut (`talking-head-cut`)

Convert raw talking-head or voiceover recordings into clean, retake-free rough cuts locally in any Whisper-supported language.

## Step-by-Step Workflow

1. **Inspect Source Footage & Brand Rules:**
   - Call `vct_qa(action: "probe", filePath)` to verify duration, resolution, FPS, video codec, and audio channels.
   - Call `vct_brand(action: "get")` to load caption placement, font, color, language, pacing (`cutOnSilenceMs`, `maxShotSeconds`, `zoomOnEmphasis`), and `targetDialogueDb`.

2. **Transcribe & Detect Cuts (`vct_audio`):**
   ```json
   {
     "action": "transcribe",
     "inputPath": "footage/raw-take.mp4",
     "language": "",
     "model": "base",
     "detectSilences": true,
     "minSilenceMs": 450,
     "detectRetakes": true
   }
   ```
   - Leave `language` empty for automatic detection or pass an ISO code (`en`, `es`, `ja`, `hi`, `ur`, etc.).
   - Use `small`, `medium`, or `turbo` for noisy audio or multilingual code-switching.
   - Review the compact summary and inspect artifacts under `.vct/series/<seriesId>/videos/<videoId>/voiceover/transcripts/<slug>/`:
     - `words.json` — Word-level start/end timestamps.
     - `cuts.json` — Keep/drop segments with reasons (`silence`, `retake`).
     - `transcript.srt` — Time-aligned subtitles.
     - `filter_complex.txt` — Ready-to-execute FFmpeg trim/concat graph.

3. **Review Cut Decisions Before Rendering:**
   - Read only the relevant slices of `cuts.json` to confirm no intentional dramatic pauses or key phrases were marked for removal.
   - Adjust `minSilenceMs` or `detectRetakes` to match the user's pacing preference, and record recurring preferences via `vct_brand(action: "rule_add", scope: "series" | "project" | "global", category: "pacing")`.

4. **Subject Cut-Out Overlays & Typography (Optional):**
   - For talking-head callouts (text or charts layered behind the speaker), route through `vct_storyboard(action: "route_recommend")` with `talking-head-callout` / `word-screen` shot presets and composite speaker foreground mattes or HyperFrames/FFmpeg overlays.

5. **Render Following Core Gates:**
   - Follow [rules/AGENTS.md](../../rules/AGENTS.md) for asset consent, `vct_storyboard` inspection, `previewSeconds` smoke tests, and `async: true` polling.
   - Render via `vct_render` (`engine: "ffmpeg"` or `"hyperframes"`), passing `captionsPath` to burn subtitles (or `useVoiceover: false` when keeping source dialogue) and `exportJianying: true` when an editable timeline draft is requested.
