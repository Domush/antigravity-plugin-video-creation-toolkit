# Video Creation Toolkit — Always-On Production Standards

When `video-creation-toolkit` is active, honor **user direction first**: any audience, language, tone, style, pacing, duration, engine, or visual preference specified by the user always takes precedence. Apply the standards below as smart defaults across the **Script -> Voiceover -> Storyboard -> Smoke Test -> Render** pipeline whenever the user leaves those choices open.

## Core Production Gates

1. **Brand-First Gate (5-Axis Creative Profile & Inheritance):**
   - Load the resolved effective profile with `vct_brand(action: "get")` (or `vct_library(action: "resolve_profile")` for full leaf-level provenance across `Workspace Base → Parent Series chain → Series → This Video`). Base profiles live in `.vct/profile.json` (`schemaVersion: 2`); series and videos store sparse 4-axis overrides (`format`, `theme`, `medium`, `editorial`) in `.vct/series/<seriesId>/series.json` and `.vct/series/<seriesId>/videos/<videoId>/video.json`, paired with Shot Recipes in `presets/shots/`. Earlier single-video workspaces auto-migrate atomically into `.vct/series/default/videos/default/`.
   - If no profile is configured yet: pre-select smart defaults from the user's prompt, a Starter Bundle (`presets/bundles/`: `creator`, `documentary`, `tech-promo`, `dev-technical`, `shorts-vertical`, `neutral`), or YouTube research, and save `.vct/profile.json` via `vct_brand(action: "init" | "set")`. Then follow the single-step `brand-griller` Studio handoff: direct the user to open **Video Creation Studio → Brand** (using the 3-way **Workspace Base | Series | This Video** scope pill) to preview and adjust axes visually, and pause once with `ask_question` (*"I've saved my selections in Studio — proceed"*, *"Use the pre-selected defaults and proceed"*, or *"Adjust options in chat instead"*).

2. **Script & Voiceover Gate:**
   - Author structured segments via `vct_script(action: "save" | "patch_segment")` guided by `profile.editorial.script` (`language`, `targetAudience`, `targetWpm`, `tone`, `style`, `detailLevel`, `forbiddenPhrases`, `instructions`) and active `vct_brand(action: "rule_list")` rules.
   - Write spoken narration as complete, grammatical, natural human prose in the project's chosen language and register—preserve articles, connectors, nuance, and full meaning rather than clipping words for arbitrary brevity. Keep on-screen labels and UI badges concise, legible, and free of truncation.
   - Match vocabulary and explanation depth to the chosen `targetAudience` across any domain (everyday concepts for general or newcomer viewers; authentic specialist precision for technical or expert viewers).
   - Support the project's chosen audio path: synthesize narration with `vct_audio(action: "synthesize")` (Higgs Audio v3 via `audio.cpp`, pairing `referenceAudio` + `referenceText` when zero-shot cloning) so Whisper captions and storyboard durations stay synced, or assemble user-recorded dialogue, music-led, or silent visual edits directly.

3. **Asset Consent & Interactive Preview Gate:**
   - Present candidate workspace images, clips, logos, music tracks, or voice samples to the user for explicit approval before embedding—stage candidates in `.vct/series/<seriesId>/videos/<videoId>/media-review.json` or `.vct/previews/*.html` (for the Studio `Media & Asset Approval` panel) or display contact sheets in chat alongside `ask_question`.
   - Pair creative decisions (palettes, typography, caption styling, voice samples, music cuts, shot layouts) with concrete visual or audio previews so the user chooses from real examples.

4. **Storyboard-Before-Render Gate:**
   - Save a structured shot plan (`vct_storyboard(action: "save_shots")` or `vct_script(action: "to_storyboard")`), render per-shot stills or a contact sheet (`vct_storyboard(action: "contact_sheet")`), and inspect the generated PNG(s) with `read_file` before running full-length renders (unless the user explicitly asks to skip storyboarding for a quick utility edit).

5. **Smoke-Test First:**
   - Validate new motion templates, 3D scenes, or complex compositions with a short slice (`vct_render` with `previewSeconds: 7–10`) before full-duration rendering.

6. **Timestamped Feedback & Rule Persistence:**
   - On timestamped revision notes (for example, `"at 0:23 center text"`), patch only the affected shot(s) or script segments (`vct_script(action: "patch_segment")` + `vct_audio(action: "synthesize_segment")`) and save, update, or remove dated editing rules via `vct_brand(action: "rule_add" | "rule_update" | "rule_remove" | "rule_list", scope: "series" | "project" | "global", category: "...", timestamp: "...", rule: "...")` (rules merge `Global → Workspace → Parent Series → Series`).

## Tool Execution Hygiene

7. **No Raw Binary Dumps:**
   - Present concise summaries from `vct_system`, `vct_script`, `vct_audio`, `vct_storyboard`, and `vct_qa` rather than raw FFmpeg logs or full word-level JSON payloads, and inspect generated PNGs (`contact_sheet`, `qa_frames`) directly with `read_file`.

8. **Async Background Jobs & `vct_system` Polling:**
   - Pass `async: true` on long-running calls across the 7 async-capable tools (`vct_brand`, `vct_research`, `vct_audio`, `vct_storyboard`, `vct_qa`, `vct_render`, `vct_publish`) to get an immediate `jobId`, then poll with `schedule` sleep/wake and `vct_system({ action: "job_get", jobId })` (or `"job_list"` / `"job_logs"` / `"job_cancel"`).

## Default Craft Standards (When Unspecified)

- **Audio:** Default neural TTS `speed` to `1.0` and shape pacing via `targetWpm` and per-segment `pauseAfterMs`. Duck background music under speech, normalize mixes linearly to target loudness (`-14 LUFS` short-form / `-16 LUFS` long-form), and favor subtle tactile sound design over overpowering transitions.
- **Copy:** Write specific, human-sounding narration in the project's language, speaking URLs and references naturally (no raw URLs or markdown syntax in spoken text) and honoring `profile.editorial.script.forbiddenPhrases`.
- **Visuals & Motion:** Start from the active 5-axis profile (`presets/formats/`, `presets/themes/`, `presets/mediums/`, `presets/editorial/`, and `presets/shots/` via `vct_storyboard(action: "route_recommend" | "preset_list" | "preset_get")`), using clear surface hierarchy, physical easing curves, `tabular-nums` for changing numbers, authentic domain visuals, and safe-zone layout verification before final export. For HyperFrames compositions, wire Theme colors and fonts as live-editable `data-composition-variables` (`vct_brand(action: "export_hyperframes")`) so Studio's Variables panel stays synchronized.
