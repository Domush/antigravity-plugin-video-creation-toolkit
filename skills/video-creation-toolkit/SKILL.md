---
name: video-creation-toolkit
description: Master 6-stage video creation orchestrator and engine router for Google Antigravity. Coordinates environment checks (vct_doctor), research (yt-research), interactive brand systems (brand-griller), Whisper rough cuts (talking-head-cut), motion graphics and beat sync (motion-director), and storyboard/QA/learning loops (visual-qa-learner). Use when starting, planning, or executing any end-to-end video production task.
---

# Video Creation Toolkit — 6-Stage Production Pipeline

Coordinate every video project through one deterministic, local-first pipeline backed by workspace state in `.vct/` and the `vct_*` MCP tools.

## Stage Map & Sub-Skills

| Stage | Goal | Sub-Skill | Primary Tools |
| :--- | :--- | :--- | :--- |
| **0. Preflight** | Verify local binaries, Python packages, browsers, and workspace state | — | `vct_doctor`, `vct_status` |
| **1. Research & Script** | Scan channel outliers, inspect reference contact sheets, lint script pacing | `yt-research` | `vct_research` |
| **2. Brand & Style Lock** | Build `.vct/brand-design-system.json` & `BRAND.md` via interview or style cloning | `brand-griller` | `vct_brand`, `ask_question` |
| **3. Talking-Head Rough Cut** | Transcribe dialogue, cut silences/retakes, style captions & cut-outs | `talking-head-cut` | `vct_transcribe`, `vct_probe` |
| **4. Motion & Beat Sync** | Route to optimal engine/presets, extract BPM/onsets, smoke-test render | `motion-director` | `vct_route`, `vct_beat_sync`, `vct_render` |
| **5. Storyboard, QA & Learn** | Inspect pre-render stills, audit rendered frames/loudness, persist rules | `visual-qa-learner` | `vct_storyboard`, `vct_qa`, `vct_learn` |

---

## Standard Orchestration Sequence

1. **Check Environment & Workspace State:**
   - Run `vct_status` (and `vct_doctor` if runtimes are uncached or missing) to confirm FFmpeg, Python, Whisper/librosa, browser, or Blender readiness.
   - Check `vct_learn(action: "list")` so existing project and global editing preferences guide every creative decision from the start.
2. **Research (Optional / Reference-Driven):**
   - Use `yt-research` when the user provides competitor channels, reference URLs, or a draft voiceover script.
3. **Lock Brand Design System (Mandatory):**
   - Call `vct_brand(action: "get")`. If `configured: false`, invoke `brand-griller` before choosing any palette, font, caption style, or audio target.
4. **Prepare Audio / Footage & Beat Grid:**
   - For spoken-word or talking-head footage, run `talking-head-cut` (`vct_probe` -> `vct_transcribe`).
   - For music-driven edits or rhythmic cuts, run `vct_beat_sync(audioPath)` to get BPM and frame-aligned beat timestamps.
5. **Route Engine & Author Storyboard (Mandatory Gate):**
   - Run `vct_route(action: "recommend", contentType, aesthetic, inputs, aspectRatio)` to select the engine (`hyperframes`, `remotion`, `p5`, `threejs`, `blender`, or `ffmpeg`) and matching style/shot presets.
   - Author the shot list with `vct_storyboard(action: "save_shots", shots)` and generate visuals with `vct_storyboard(action: "contact_sheet")`. Inspect the output PNG via `read_file`.
6. **Smoke-Test, Full Render, QA & Learn:**
   - Run a short smoke test (`vct_render` with `previewSeconds: 8`) on new scenes before full-length rendering.
   - After full render, run `vct_qa(videoPath)` and inspect `.vct/qa_frames/*.png` via `read_file`.
   - On timestamped revision notes, patch only the affected shots and record a dated rule via `vct_learn(action: "add")`.

---

## Workspace Artifacts (`.vct/`)

- `.vct/brand-design-system.json` & `.vct/BRAND.md` — Active colors, fonts, captions, pacing, and loudness targets.
- `.vct/storyboard.json` & `.vct/STORYBOARD.md` — Shot-by-shot breakdown and timing.
- `.vct/storyboard_contact_sheet.png` & `.vct/storyboard_stills/` — Pre-render visual verification frames.
- `.vct/transcripts/<slug>/` — Word-timed JSON, `cuts.json`, `transcript.srt`, and FFmpeg `filter_complex.txt`.
- `.vct/beat_sync/` — Beat grid, downbeats, and onset timestamps aligned to project FPS.
- `.vct/renders/` — Rendered MP4 previews, final exports, and optional JianYing/CapCut drafts.
- `.vct/qa_frames/` & `.vct/LEARNED_RULES.md` — QA audit stills and dated project editing rules.
