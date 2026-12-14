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
- Open `contactSheetPath` with `read_file` to inspect shot framing, text placement, cut frequency, B-roll density, and color palette.
- Pass 1–3 downloaded or local reference paths into `vct_brand(action: "clone_style", referenceVideos: [...])` when replicating a reference look.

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
- Inspect the first 15–30 seconds of `transcriptSegments` to evaluate the **hook**:
  - **Pattern interrupt / stakes:** How quickly does the opening establish conflict, curiosity, or value?
  - **Direct entry:** Notice whether the creator opens with immediate substance or slow preamble.
  - **Open loop:** Identify the payoff promise that keeps viewers watching.

### 4. Spoken Script Check (`mode: "script_check"`)
Check estimated runtime, sentence flow, audience clarity, and configured forbidden phrases on a draft script (`scriptPath` or inline `text`) in any language:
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
- Confirm estimated spoken duration aligns with the user's pacing (`targetWpm`) and goals, and present a concise research brief in chat.
