---
name: video-creation-toolkit
description: Master 6-stage video creation orchestrator and engine router for Google Antigravity. Coordinates environment checks (vct_doctor), per-axis research (yt-research), 5-axis creative profile setup with Studio visual handoff (brand-griller), Whisper rough cuts (talking-head-cut), motion graphics and beat sync (motion-director), and storyboard/QA/learning loops (visual-qa-learner). Use when starting, planning, or executing any end-to-end video production task.
---

# Video Creation Toolkit — 6-Stage Production Pipeline

Coordinate every video project through a local-first pipeline backed by project-local state in `<workspace>/.vct/` and the `vct_*` MCP tools (each tool accepts an optional `projectDir` to target a specific workspace). Every project uses the **5-axis creative profile** (**Format**, **Theme**, **Medium & Motion**, **Voice & Editorial**, and **Shot Recipes**) stored in `.vct/profile.json` (`schemaVersion: 2`), following [rules/AGENTS.md](../../rules/AGENTS.md) for cross-cutting gates and tool hygiene.

## Stage Map & Sub-Skills

| Stage | Goal | Sub-Skill | Primary Tools |
| :--- | :--- | :--- | :--- |
| **0. Preflight** | Verify local binaries, Python packages, browsers, and workspace state | — | `vct_doctor`, `vct_status` |
| **1. Research & Script** | Scan channel outliers, extract per-axis findings from contact sheets, author & check scripts | `yt-research` | `vct_research`, `vct_script` |
| **2. 5-Axis Profile Lock** | Save `.vct/profile.json` & `.vct/BRAND.md` from a Starter Bundle or research, then hand off to **Video Creation Studio → Brand** | `brand-griller` | `vct_brand`, `ask_question` |
| **3. Voiceover & Rough Cut** | Synthesize Higgs Audio v3 (`audio.cpp`) narration or cut talking-head dialogue & captions | `talking-head-cut` | `vct_voiceover`, `vct_transcribe`, `vct_probe` |
| **4. Motion & Beat Sync** | Route to optimal engine/medium/shot presets, install HyperFrames registry blocks/components, extract BPM/onsets, smoke-test & render | `motion-director` | `vct_route`, `vct_beat_sync`, `vct_render` |
| **5. Storyboard, QA & Learn** | Inspect pre-render stills, audit rendered frames/loudness, persist rules | `visual-qa-learner` | `vct_storyboard`, `vct_qa`, `vct_learn` |

---

## Standard Orchestration Sequence

1. **Check Environment & Learned Preferences:**
   - Run `vct_status` (and `vct_doctor` if runtimes are uncached or missing) to confirm FFmpeg, Python, Whisper/librosa, browser, or Blender availability.
   - Load `vct_learn(action: "list")` so existing project and global rules guide decisions from the start.
2. **Research (Optional / Reference-Driven):**
   - Load `yt-research` when analyzing competitor channels, reference URLs, or draft scripts, mapping findings directly onto `format`, `theme`, `mediumHints`, `editorial`, and Shot Recipes.
3. **Establish 5-Axis Creative Profile (`vct_brand`):**
   - Call `vct_brand(action: "get")`. Earlier workspace profiles auto-upgrade to `.vct/profile.json` on load.
   - If `configured: false`, invoke `brand-griller`: pre-select smart defaults (from the user prompt, a Starter Bundle, or research), save `.vct/profile.json`, direct the user to open **Video Creation Studio → Brand**, and emit one `ask_question` pause.
4. **Prepare Script, Voiceover & Beat Grid:**
   - **Narrated projects:** Author segments via `vct_script(action: "save", segments, targetAudience, language)` (guided by `profile.editorial.script`) and synthesize with `vct_voiceover(action: "synthesize")` (or record/import user audio). `vct_voiceover` aligns Whisper `.srt` captions and syncs `.vct/storyboard.json` durations (`syncStoryboard: true`); use `vct_script(action: "to_storyboard")` to build a storyboard directly from script segments.
   - **Talking-head projects:** Run `talking-head-cut` (`vct_probe` -> `vct_transcribe`).
   - **Music-driven or silent edits:** Run `vct_beat_sync(audioPath)` for BPM and frame-aligned beats, or proceed straight to storyboarding with `useVoiceover: false` on render when no narration is desired.
5. **Route Engine & Storyboard (`vct_route`, `vct_storyboard`):**
   - Run `vct_route(action: "recommend", contentType, aesthetic, inputs, aspectRatio)` to select `hyperframes`, `ffmpeg`, or `blender` plus matching `presets/mediums/` and `presets/shots/` recipes.
   - When composing with HyperFrames, search and install ready-made blocks or effect components from the 400+ item registry via `vct_route(action: "registry_search", query)` and `vct_route(action: "registry_add", names)` before building custom effects from scratch.
   - Save shots with `vct_storyboard(action: "save_shots", shots)`, generate visuals with `vct_storyboard(action: "contact_sheet")`, and inspect the output PNG via `read_file`.
   - Read-only diagnostics (`vct_doctor`, `vct_route`, `vct_brand(action: "get")`) leave non-video repositories untouched; `.vct/` initializes only when a video project starts.
6. **Smoke-Test, Full Render, QA & Learn:**
   - Run a short `vct_render` smoke test (`previewSeconds: 8`) on new scenes, then render full-length (`vct_render` auto-attaches `.vct/voiceover/voiceover.wav` and `captions.srt` when present unless `useVoiceover: false` or overridden).
   - Run `vct_qa(videoPath)` on rendered outputs, inspect `.vct/qa_frames/*.png` via `read_file`, and apply `visual-qa-learner` surgical patching + `vct_learn` on any timestamped feedback.

---

## Workspace Artifacts (`.vct/`)

- `.vct/profile.json` & `.vct/BRAND.md` — Active 5-axis creative profile (`format`, `theme`, `medium`, `editorial`) and human-readable summary.
- `.vct/themes/` & `.vct/cache/` — Auto-installed `FRAME.md` / `DESIGN.md` themes and cached catalog metadata.
- `.vct/script.json` & `.vct/SCRIPT.md` — Spoken script segments, WPM timing, visual cues, and segment staleness.
- `.vct/voiceover/` — Master `voiceover.wav`, per-segment `.wav` takes, `manifest.json`, and aligned `captions.srt`.
- `.vct/storyboard.json` & `.vct/STORYBOARD.md` — Shot-by-shot breakdown and timing.
- `.vct/storyboard_contact_sheet.png` & `.vct/storyboard_stills/` — Pre-render visual verification frames.
- `.vct/media-review.json` & `.vct/previews/` — Candidate media/audio approval manifest and HTML comparison sheets for the Studio sidebar.
- `.vct/logs/` — Detached async worker logs tailed by `vct_status`.
- `.vct/transcripts/<slug>/` — Word-timed JSON, `cuts.json`, `transcript.srt`, and FFmpeg `filter_complex.txt`.
- `.vct/beat_sync/` — Beat grid, downbeats, and onset timestamps aligned to project FPS.
- `.vct/renders/` — Rendered MP4 previews, final exports, and optional JianYing/CapCut drafts.
- `.vct/vct.db` — Project-local SQLite workspace database and pipeline job history.
- `.vct/qa_frames/` & `.vct/LEARNED_RULES.md` — QA audit stills and dated project editing rules.
