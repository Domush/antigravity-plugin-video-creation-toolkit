---
name: video-creation-toolkit
description: Master 6-stage video creation orchestrator and engine router for Google Antigravity. Coordinates environment checks (vct_doctor), research (yt-research), interactive brand systems (brand-griller), Whisper rough cuts (talking-head-cut), motion graphics and beat sync (motion-director), and storyboard/QA/learning loops (visual-qa-learner). Use when starting, planning, or executing any end-to-end video production task.
---

# Video Creation Toolkit — 6-Stage Production Pipeline

Coordinate every video project through one deterministic, local-first pipeline backed by project-local state in `<workspace>/.vct/` and the `vct_*` MCP tools (each tool accepts an optional `projectDir` to target a specific workspace directory).

## Stage Map & Sub-Skills

| Stage | Goal | Sub-Skill | Primary Tools |
| :--- | :--- | :--- | :--- |
| **0. Preflight** | Verify local binaries, Python packages, browsers, and workspace state | — | `vct_doctor`, `vct_status` |
| **1. Research & Script** | Scan channel outliers, inspect reference contact sheets, author & lint brand-aware scripts | `yt-research` | `vct_research`, `vct_script` |
| **2. Brand & Style Lock** | Build `.vct/brand-design-system.json` & `BRAND.md` (including `script` & `voiceover` tokens) | `brand-griller` | `vct_brand`, `ask_question` |
| **3. Voiceover & Rough Cut** | Synthesize local Higgs Audio v3 (`audio.cpp`) narration (`auto`/`q8_0`/`bf16` + cloning) or cut talking-head dialogue & captions | `talking-head-cut` | `vct_voiceover`, `vct_transcribe`, `vct_probe` |
| **4. Motion & Beat Sync** | Route to optimal engine/presets, extract BPM/onsets, smoke-test & auto-attach voiceover/captions | `motion-director` | `vct_route`, `vct_beat_sync`, `vct_render` |
| **5. Storyboard, QA & Learn** | Inspect pre-render stills, audit rendered frames/loudness, persist rules | `visual-qa-learner` | `vct_storyboard`, `vct_qa`, `vct_learn` |

---

## Standard Orchestration Sequence

1. **Check Environment & Workspace State:**
   - Run `vct_status` (and `vct_doctor` if runtimes are uncached or missing) to confirm FFmpeg, Python, Whisper/librosa, browser, or Blender readiness.
   - Check `vct_learn(action: "list")` so existing project and global editing preferences guide every creative decision from the start.
2. **Research (Optional / Reference-Driven):**
   - Use `yt-research` when the user provides competitor channels, reference URLs, or a draft voiceover script.
3. **Lock Brand Design System & Target Audience (Mandatory):**
   - Call `vct_brand(action: "get")`. If `configured: false`, invoke `brand-griller` (`ask_question`) to confirm the **Target Audience** (`End-Users` default, `General Public`, `Technical`, or `Experts`), palette, font, caption style, and audio target before scripting or rendering.
4. **Author Script, Voiceover & Beat Grid (`Script -> Voiceover -> Storyboard -> Smoke Test -> Render`):**
   - For scripted narration, author structured segments via `vct_script(action: "save", segments, targetAudience)` guided by `brand.script` and `vct_learn`—scaling terminology strictly to `targetAudience` (accessible everyday concepts for `general-public` or `end-users`; deep technical precision and domain vocabulary for `technical` or `experts`), writing complete idiomatic sentences suited for an international audience, and avoiding clipped word-dropped shorthand—then synthesize local Higgs Audio v3 (`audio.cpp`) narration (`quantization: "auto" | "q8_0" | "bf16"`, optional paired `referenceAudio` + `referenceText` voice cloning) via `vct_voiceover(action: "synthesize")`.
   - `vct_voiceover` automatically normalizes loudness, generates Whisper `.srt` captions, and syncs `.vct/storyboard.json` durations (`syncStoryboard: true`). Convert scripts directly to shot plans anytime via `vct_script(action: "to_storyboard")`.
   - For talking-head footage, run `talking-head-cut` (`vct_probe` -> `vct_transcribe`).
   - For music-driven edits or rhythmic cuts, run `vct_beat_sync(audioPath)` to get BPM and frame-aligned beat timestamps.
5. **Route Engine & Author Storyboard (Mandatory Gate):**
   - Run `vct_route(action: "recommend", contentType, aesthetic, inputs, aspectRatio)` to select the engine (`hyperframes`, `ffmpeg`, or `blender`) and matching style/shot presets.
   - Author or verify the shot list with `vct_storyboard(action: "save_shots", shots)` and generate visuals with `vct_storyboard(action: "contact_sheet")`. Inspect the output PNG via `read_file`.
   - Active workspace artifacts under `.vct/` are initialized only when starting or mutating a video project; read-only diagnostics (`vct_doctor`, `vct_route`, `vct_brand(action: "get")`) leave non-video repositories untouched.
6. **Smoke-Test, Full Render, QA & Learn:**
   - Run a short smoke test (`vct_render` with `previewSeconds: 8`) on new scenes before full-length rendering (`vct_render` auto-attaches `.vct/voiceover/voiceover.wav` and `captions.srt` when present unless overridden).
   - For long operations (`vct_voiceover`, `vct_render`, `vct_transcribe`, `vct_storyboard`, `vct_beat_sync`, `vct_research`, `vct_brand`), pass `async: true` and poll with `schedule` sleep/wake + `vct_status({ action: "get", jobId })` (or `"logs"` / `"cancel"`).
   - **Media & Asset Consent Gate:** Never silently pick or embed workspace images, clips, music, or voice WAVs the user did not supply or approve. Present candidates via `.vct/media-review.json` / `.vct/previews/*.html` (in the Studio sidebar `Media & Asset Approval` panel) or contact sheets + `ask_question` multi-select before using them.
   - **Visual/Audio-First Selection Gate:** Pair style, palette, voice, music, and shot choices with concrete visual/audio previews rather than abstract text-only `ask_question` prompts.
   - After full render, run `vct_qa(videoPath)` and inspect `.vct/qa_frames/*.png` via `read_file`.
   - On timestamped revision notes, patch only the affected shots and record a dated rule via `vct_learn(action: "add")`.

---

## Workspace Artifacts (`.vct/`)

- `.vct/brand-design-system.json` & `.vct/BRAND.md` — Active colors, fonts, captions, pacing, loudness, script, and voiceover tokens.
- `.vct/script.json` & `.vct/SCRIPT.md` — Agent-authored spoken script segments, WPM timing, visual cues, and segment staleness.
- `.vct/voiceover/` — Master `voiceover.wav`, per-segment `.wav` takes, `manifest.json`, and Whisper-aligned `captions.srt`.
- `.vct/storyboard.json` & `.vct/STORYBOARD.md` — Shot-by-shot breakdown and timing.
- `.vct/storyboard_contact_sheet.png` & `.vct/storyboard_stills/` — Pre-render visual verification frames.
- `.vct/media-review.json` & `.vct/previews/` — Candidate media/audio approval manifest and temporary HTML preview sheets for Studio sidebar review.
- `.vct/logs/` — Detached async worker logs tailed by `vct_status`.
- `.vct/transcripts/<slug>/` — Word-timed JSON, `cuts.json`, `transcript.srt`, and FFmpeg `filter_complex.txt`.
- `.vct/beat_sync/` — Beat grid, downbeats, and onset timestamps aligned to project FPS.
- `.vct/renders/` — Rendered MP4 previews, final exports, and optional JianYing/CapCut drafts.
- `.vct/vct.db` — Project-local SQLite workspace database and pipeline job history.
- `.vct/qa_frames/` & `.vct/LEARNED_RULES.md` — QA audit stills and dated project editing rules.
