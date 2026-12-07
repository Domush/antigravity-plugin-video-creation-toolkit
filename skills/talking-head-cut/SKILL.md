---
name: talking-head-cut
description: Multilingual local Whisper speech transcription, automated silence and repeated-take removal, subtitle generation, subject cut-out overlays, and rough-cut assembly via vct_probe, vct_transcribe, and vct_render. Use when editing talking-head videos, podcasts, tutorials, or voiceovers.
---

# Talking-Head Rough Cut (`talking-head-cut`)

Convert raw talking-head or voiceover recordings into tight, retake-free rough cuts locally with zero cloud subscription.

## Step-by-Step Workflow

1. **Inspect Source Footage & Brand Rules:**
   - Call `vct_probe(filePath)` to verify duration, resolution, FPS, video codec, and audio channels.
   - Call `vct_brand(action: "get")` to load caption placement, font, color, pacing (`cutOnSilenceMs`, `maxShotSeconds`, `zoomOnEmphasis`), and `targetDialogueDb`.

2. **Transcribe & Detect Cuts (`vct_transcribe`):**
   ```json
   {
     "inputPath": "footage/raw-take.mp4",
     "language": "",
     "model": "base",
     "detectSilences": true,
     "minSilenceMs": 450,
     "detectRetakes": true
   }
   ```
   - Leave `language` empty for automatic detection or pass an ISO code (`en`, `hi`, `ur`, `es`, etc.).
   - Use `small` or `medium` for noisy environments or multilingual code-switching.
   - Review the compact summary returned (`language`, `wordCount`, `cutCount`, and artifact paths under `.vct/transcripts/<slug>/`):
     - `words.json` — Word-level start/end timestamps.
     - `cuts.json` — Keep/drop segments with reasons (`silence`, `retake`).
     - `transcript.srt` — Time-aligned subtitles.
     - `filter_complex.txt` — Ready-to-execute FFmpeg trim/concat graph.

3. **Review Cut Decisions Before Rendering:**
   - Read only the relevant sections of `cuts.json` (never dump full `words.json` into chat) to confirm no intentional dramatic pauses or key phrases were flagged as retakes.
   - If the user prefers tighter or looser pacing, adjust `minSilenceMs` or persist a project rule via `vct_learn(action: "add", category: "pacing")`.

4. **Subject Cut-Out Overlays & Typography (Optional):**
   - For high-impact talking-head callouts (text or charts layered *behind* the speaker), route through `vct_route` with `talking-head-callout` / `word-screen` shot presets and composite speaker foreground mattes or HyperFrames/FFmpeg overlays.

5. **Media Consent, Storyboard, Smoke Test & Rough-Cut Render:**
   - Never silently embed unapproved workspace B-roll, cut-out overlays, or background music; stage candidate assets in `.vct/media-review.json` / `.vct/previews/*.html` and get explicit `ask_question` approval first.
   - Save a shot list (`vct_storyboard(action: "save_shots")`) and generate a contact sheet (`vct_storyboard(action: "contact_sheet")`) to verify framing and caption safe zones.
   - Run a short smoke test (`vct_render` with `previewSeconds: 8`) before rendering the full rough cut (`engine: "ffmpeg"` or `"hyperframes"`), passing `captionsPath` to burn subtitles or `exportJianying: true` when the user wants an editable JianYing/CapCut draft.
   - Pass `async: true` on long `vct_transcribe` or `vct_render` calls and poll with `schedule` sleep/wake + `vct_status({ action: "get", jobId })`.
