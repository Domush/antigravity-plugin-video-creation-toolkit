---
name: yt-research
description: YouTube channel outlier analysis, reference video/Reel/TikTok download with contact sheets, transcript extraction, hook grading, spoken script linting, and per-axis 5-axis profile extraction via vct_research and selective vct_brand(clone_style). Use when researching competitors, analyzing reference pacing, or reviewing a draft video script.
---

# YouTube & Reference Research (`yt-research`)

Extract structured creative insights—outlier topics, hook mechanics, cut cadence, palette, and script pacing—and map them directly onto the 5-axis creative profile (`format`, `theme`, `medium` hints, `editorial`, and Shot Recipes).

## Tool Modes (`vct_research`)

### 1. Channel Outlier Scan (`mode: "channel"`)
Find top-performing videos relative to a channel's median view baseline:
```json
{
  "mode": "channel",
  "url": "https://www.youtube.com/@ChannelHandle",
  "days": 90,
  "maxItems": 20,
  "save": true
}
```
- Review the returned outlier multipliers (`views / medianViews`) and titles.
- Pick 1–3 high-outlier videos for deeper transcript, contact-sheet, and per-axis style extraction.

### 2. Reference Video, Contact Sheet & 5-Axis Extraction (`mode: "video"`)
Download a YouTube video, Short, Reel, or TikTok and generate an FFmpeg frame contact sheet:
```json
{
  "mode": "video",
  "url": "https://www.youtube.com/watch?v=...",
  "includeContactSheet": true,
  "save": true
}
```
- Open `contactSheetPath` with `read_file` to inspect shot framing, text placement, cut frequency, B-roll density, and color palette.
- Map findings cleanly onto the 5 axes:
  - **Format (`extractedAxes.format`):** `resolution`, `aspectRatio`, `fps`, `suggestedTargetLufs`.
  - **Theme (`extractedAxes.theme`):** Extracted `colors` (`background`, `surface`, `primary`, `accent`, `text`) with `source: "reference-video"`.
  - **Medium & Motion (`extractedAxes.mediumHints`):** Heuristic cadence, brightness, and motion tags to match against `presets/mediums/`.
  - **Voice & Editorial (`extractedAxes.editorial`):** Measured `pacing` (`avgShotSeconds`, `maxShotSeconds`, `cutsPerMinute`, `zoomOnEmphasis`), `measuredMeanDb` (mean dialogue loudness from the probe), and optional canonical `sfx` fields (`pack`, `ambienceDb`, `transitionDb`, `accentDb`, `bgmDuckDb`), plus hook mechanics from the transcript. `clone_style` only patches measured `pacing` fields onto `profile.editorial.pacing` without overwriting unmeasured `sfx` levels.
  - **Shot Recipes (`presets/shots/`):** Recurring scene patterns observed in the contact sheet.
- Pass 1–3 downloaded or local reference paths into `vct_brand(action: "clone_style")` with selective `applyAxes` to adopt only the axes you want:
  ```json
  {
    "action": "clone_style",
    "referenceVideos": ["ref1.mp4", "https://youtu.be/..."],
    "applyAxes": ["editorial"]
  }
  ```
  - `applyAxes` defaults to `["format", "theme", "editorial"]`. Pass a subset (for example `["editorial"]` or `["theme", "editorial"]`) to borrow specific axes while preserving the rest of your active profile (workspace, series, or video scope via optional `seriesId` / `videoId`).

### 3. Transcript Extraction (`mode: "transcript"`)
Pull timestamped captions and full spoken text in the video's caption language (`lang` accepts any ISO code, e.g. `"en"`, `"es"`, `"ja"`, `"fr"`):
```json
{
  "mode": "transcript",
  "url": "https://www.youtube.com/watch?v=...",
  "lang": "en",
  "save": true
}
```
- Inspect the first 15–30 seconds of `transcriptSegments` to evaluate the **hook** (`editorial.script.hookStyle`):
  - **Pattern interrupt / stakes:** How quickly does the opening establish conflict, curiosity, or value?
  - **Direct entry:** Notice whether the creator opens with immediate substance or slow preamble.
  - **Open loop:** Identify the payoff promise that keeps viewers watching.

### 4. Spoken Script Check (`mode: "script_check"`)
Check estimated runtime, sentence flow, audience clarity, and forbidden phrases on a draft script (`scriptPath` or inline `text`) in any language. Defaults read directly from `profile.editorial.script` (`targetAudience`, `language`, `targetWpm`, `forbiddenPhrases`):
```json
{
  "mode": "script_check",
  "scriptPath": "scripts/draft.md",
  "targetAudience": "end-users",
  "language": "en"
}
```
- `targetAudience` accepts starter profiles (`"general-public"`, `"end-users"`, `"technical"`, `"experts"`) or any custom audience string.
- Review any flagged `clichesFound`, `forbiddenPhrasesFound`, or `jargonFound` relative to the user's chosen audience—keep terms the user intentionally wants explained or preserved, and replace generic filler with specific human phrasing.
- Check long run-on sentences (`longSentences`) for natural spoken breathability without sacrificing grammar, tone, or necessary nuance.
- Confirm estimated spoken duration aligns with `profile.editorial.script.targetWpm` and present a concise per-axis research brief in chat.
