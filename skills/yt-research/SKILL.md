---
name: yt-research
description: YouTube channel outlier analysis, reference video/Reel/TikTok download with contact sheets, transcript extraction, hook grading, and spoken script linting via vct_research. Use when researching competitors, analyzing reference pacing, or reviewing a draft video script.
---

# YouTube & Reference Research (`yt-research`)

Extract structured creative insights—outlier topics, hook mechanics, cut cadence, and script pacing—before writing or editing.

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
- Pick 1–3 high-outlier videos for deeper transcript and visual pacing study.

### 2. Reference Video & Contact Sheet (`mode: "video"`)
Download a YouTube video, Short, Reel, or TikTok and generate an FFmpeg frame contact sheet:
```json
{
  "mode": "video",
  "url": "https://www.youtube.com/watch?v=...",
  "includeContactSheet": true,
  "save": true
}
```
- Open the returned `contactSheetPath` with `read_file` to visually inspect shot framing, text placement, cut frequency, B-roll density, and color palette.
- For large channel scans or video+contact-sheet downloads, pass `async: true` and poll via `schedule` sleep/wake + `vct_status({ action: "get", jobId })`.
- Pass 1–3 downloaded or local reference paths directly into `vct_brand(action: "clone_style", referenceVideos: [...])` when the user wants to replicate a reference look.

### 3. Transcript Extraction (`mode: "transcript"`)
Pull timestamped captions and full spoken text without downloading full video files:
```json
{
  "mode": "transcript",
  "url": "https://www.youtube.com/watch?v=...",
  "lang": "en",
  "save": true
}
```
- Inspect the first 15–30 seconds of `transcriptSegments` to score the **hook**:
  - **Pattern interrupt / stakes:** Does the opening 5 seconds state a concrete conflict, transformation, or curiosity gap?
  - **Zero throat-clearing:** Flag slow greetings (`"Hey guys"`, `"Welcome back"`) or generic preamble.
  - **Open loop:** Confirm a clear payoff promise before the 15-second mark.

### 4. Spoken Script Lint (`mode: "script_check"`)
Check pacing, estimated runtime, sentence length, target-audience jargon fit, and AI-slop clichés on a draft script (`scriptPath` or inline `text`):
```json
{
  "mode": "script_check",
  "scriptPath": "scripts/draft.md",
  "targetAudience": "end-users"
}
```
- Flag technical jargon and acronyms when targeting `"general-public"` or `"end-users"` so copy stays accessible in plain everyday language.
- Flag sentences over ~25 words for split/rewrite so spoken delivery breathes cleanly.
- Remove flagged cliché phrases (`clichesFound`) and verify estimated spoken duration (`~150 WPM`) matches target video length.
- Present a concise research brief (outliers, hook teardown, pacing recommendations) rather than dumping raw transcript arrays into chat.
