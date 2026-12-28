---
name: visual-qa-learner
description: Pre-render storyboard still/contact-sheet inspection (vct_storyboard), post-render frame and loudness QA (vct_qa), surgical timestamped shot patching, and persistent dated rule learning (vct_brand rule_*). Use before every full render, after every render, and whenever processing user feedback.
---

# Visual QA & Self-Learning Loop (`visual-qa-learner`)

Verify every composition visually before and after rendering, fix timestamped notes surgically, and persist user preferences into dated rules.

## 1. Pre-Render Storyboard Check (`vct_storyboard`)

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
3. **Inspect with `read_file`:** Open `sheetPath` (or `stillPaths`) and verify:
   - Text legibility, contrast, proper glyph rendering for the project's language, and safe-zone margins (no clipped edges or overlapping captions).
   - Alignment with the active 5-axis creative profile in `.vct/profile.json` and `.vct/BRAND.md` (Format aspect/safe zones, Theme palette/fonts/captions, Medium motion feel, Editorial tone/pacing) and any user-requested overrides.
   - Subject framing and pacing progression across shots.

---

## 2. Post-Render Visual & Audio Audit (`vct_qa`)

Run `vct_qa` on every smoke-test or final MP4:
```json
{
  "action": "qa",
  "videoPath": ".vct/series/<seriesId>/videos/<videoId>/renders/main.mp4",
  "sampleCount": 4
}
```
- Confirm `passed: true` and verify resolution and FPS match `profile.format`.
- Check `audioVolume.meanDb` and `maxDb`: verify levels match `profile.format.targetLufs` and `profile.editorial.sfx` (typically `-18 dB` to `-14 dB` for narrated content, with clean headroom below `0 dB`, unless the user requested quieter/ambient audio).
- Inspect every extracted image in `framePaths` (`.vct/series/<seriesId>/videos/<videoId>/qa_frames/qa_frame_*.png`) via `read_file` to catch black frames, frozen overlays, text clipping, or layout drift.

---

## 3. Surgical Patching & Rule Persistence (`vct_brand` `rule_*`)

When the user gives timestamped feedback (for example, `"at 0:23 center the title and lower music"`):
1. Locate the exact shot in `.vct/series/<seriesId>/videos/<videoId>/storyboard.json` or scene file covering that timestamp.
2. Patch **only** the affected shot or segment, regenerate its still via `vct_storyboard`, and verify with a short preview or targeted re-render.
3. Persist a concise, dated rule so future shots and sessions honor the preference:
   ```json
   {
     "action": "rule_add",
     "scope": "project",
     "category": "layout",
     "timestamp": "0:23",
     "rule": "Center main callout titles vertically and keep background music ducked -18 dB under voiceover."
   }
   ```
   - Use `scope: "global"` for permanent cross-project preferences, `scope: "project"` for workspace-wide direction, or `scope: "series"` for rules shared across a specific series (`Global → Workspace → Parent Series → Series`).
   - In **Video Creation Studio → Review**, promote notes directly to **Global | Workspace | This Series**.
   - In **Video Creation Studio → Brand → Learned Editing Rules**, copy rules, edit rule text/category/timestamp inline, or remove rules with inline confirmation (keeping `.vct/LEARNED_RULES.md` and series `LEARNED_RULES.md` synchronized).
   - Review, revise, or remove active rules anytime with `vct_brand(action: "rule_list" | "rule_update" | "rule_remove")` (accepts optional `scope` and `seriesId`; `rule_update` modifies only supplied fields in-place and clears `timestamp` when passed `""` or `null`).
