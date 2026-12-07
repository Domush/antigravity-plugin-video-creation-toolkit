---
name: visual-qa-learner
description: Pre-render storyboard still/contact-sheet inspection (vct_storyboard), post-render frame and loudness QA (vct_qa), surgical timestamped shot patching, and persistent dated rule learning (vct_learn). Use before every full render, after every render, and whenever processing user feedback.
---

# Visual QA & Self-Learning Loop (`visual-qa-learner`)

Verify every composition visually before and after rendering, fix timestamped notes surgically, and compound editing preferences into dated rules.

## 1. Pre-Render Storyboard Gate (`vct_storyboard`)

1. Save the structured shot list (`title`, `durationSec`, `kind`, `notes`, and optional `videoPath`/`htmlPath`/`imagePath`/`timestampSec`):
   ```json
   {
     "action": "save_shots",
     "shots": [
       { "title": "Hook Title Card", "durationSec": 3, "kind": "title", "htmlPath": "scenes/hook.html" },
       { "title": "Core Demo", "durationSec": 8, "kind": "screen", "videoPath": "clips/demo.mp4", "timestampSec": 2 }
     ]
   }
   ```
2. Generate per-shot stills or a labeled contact sheet:
   ```json
   {
     "action": "contact_sheet",
     "mode": "contact_sheet",
     "columns": 4,
     "rows": 3
   }
   ```
3. **Inspect with `read_file` & Visual/Audio-First Selection:** Open `sheetPath` (or `stillPaths`) and check:
   - Text readability, contrast, and safe-zone margins (no clipped edges or overlapping captions).
   - Brand alignment (correct palette, fonts, aspect ratio from `.vct/BRAND.md`).
   - Subject framing and pacing progression across shots.
   - When presenting alternative shot compositions, palettes, or audio/voice takes to the user, pair `ask_question` with concrete `.vct/previews/*.html` / `.vct/media-review.json` visual or audio previews (or contact sheets) rather than text-only questions. For multi-shot browser captures, pass `async: true` and poll with `schedule` sleep/wake + `vct_status({ action: "get", jobId })`.

---

## 2. Post-Render Visual & Audio Audit (`vct_qa`)

Run `vct_qa` on every smoke-test or final MP4:
```json
{
  "videoPath": ".vct/renders/main.mp4",
  "sampleCount": 4
}
```
- Verify `passed: true` and zero brand/resolution/FPS mismatches.
- Check `audioVolume.meanDb` and `maxDb`: ensure dialogue sits near the brand target (typically `-18 dB` to `-14 dB`, no clipping near `0 dB`, and not overly quiet `< -30 dB`).
- Inspect every extracted image in `framePaths` (`.vct/qa_frames/qa_frame_*.png`) via `read_file` to catch black frames, frozen overlays, or layout drift.

---

## 3. Surgical Patching & Rule Persistence (`vct_learn`)

When the user gives timestamped feedback (e.g., `"at 0:23 center the title and lower music"`):
1. Locate the exact shot in `.vct/storyboard.json` or scene file covering that timestamp.
2. Patch **only** the affected shot/segment, re-generate its still via `vct_storyboard`, and verify with a short preview or targeted re-render.
3. Persist a concise, dated rule so future shots and sessions avoid repeating the mistake:
   ```json
   {
     "action": "add",
     "scope": "project",
     "category": "layout",
     "timestamp": "0:23",
     "rule": "Center main callout titles vertically and keep background music ducked -18 dB under voiceover."
   }
   ```
   - Use `scope: "global"` when the user states a permanent channel-wide preference, or `scope: "project"` for video-specific direction.
   - Review active rules anytime with `vct_learn(action: "list")`.
