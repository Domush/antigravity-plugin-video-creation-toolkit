# Video Creation Toolkit — Always-On Production Standards

When `video-creation-toolkit` is active, agents MUST enforce these production gates across the **Script -> Voiceover -> Storyboard -> Smoke Test -> Render** pipeline:

1. **Brand-First Gate:**
   - Never guess colors, fonts, caption placement, aspect ratio, target audience depth, script tone/WPM, voiceover model, or SFX levels.
   - Check the workspace brand system via `vct_brand(action: "get")` before styling, scripting, synthesizing voiceovers, or rendering.
   - If `.vct/brand-design-system.json` is missing or lacks an explicit target audience selection, prompt the user via `ask_question` (`brand-griller`) for **Target Audience** (`End-Users (Default — plain everyday language, minimal technical jargon)`, `General Public`, `Technical`, or `Experts`) before saving via `vct_brand(action: "init" | "set")` or authoring scripts.

2. **Script & Voiceover Gate:**
   - Author structured spoken segments via `vct_script(action: "save" | "patch_segment")` before synthesizing narration, respecting `brand.script` (`targetAudience`, `targetWpm`, `forbiddenPhrases`, `instructions`) and learned script rules. Write both spoken narration and visual card copy in complete, natural, grammatical sentences accessible to an international audience—never drop articles, verbs, or connecting words into clipped shorthand (`"Match viewer tone clean"`), and represent broad multi-mode features at their true scope. Calibrate terminology strictly to `targetAudience`: use approachable everyday concepts free of insider coding or video-production lingo (`timeline`, `resync`, `inline`, `renders`, `loudnorm`) when targeting `general-public` or `end-users` newcomers; lean into authentic engineering, architecture, and domain terminology when targeting `technical` practitioners or `experts`.
   - For zero-shot voice cloning in `vct_brand` or `vct_voiceover`, always pair `referenceAudio` (`.wav`) with its verbatim `referenceText` transcript.
   - Synthesize narration via `vct_voiceover` (Higgs Audio v3 via `audio.cpp`, `quantization: "auto" | "q8_0" | "bf16"`) so Whisper caption alignment and storyboard `durationSec` sync complete before rendering.

3. **Storyboard-Before-Render Gate:**
   - Always author and save a structured shot plan (`vct_storyboard(action: "save_shots")` or `vct_script(action: "to_storyboard")`), generate per-shot stills or a labeled contact sheet (`vct_storyboard(action: "contact_sheet")`), and visually inspect the generated PNG(s) with `read_file` before rendering full-length MP4s.

4. **Smoke-Test First:**
   - Validate new motion templates, shader/3D scenes, or heavy compositions with a short slice (`vct_render` with `previewSeconds: 7–10`) before launching full-duration renders.

5. **Timestamped Feedback & Rule Persistence:**
   - When the user gives timestamped revision notes (for example, `"at 0:23 center text"`), patch only the affected shot(s) or script segments (`vct_script(action: "patch_segment")` + `vct_voiceover(action: "synthesize_segment")`) rather than regenerating unaffected scenes, and persist a dated editing rule via `vct_learn(action: "add", scope: "project" | "global", category: "...", timestamp: "...", rule: "...")`.

6. **No Raw Binary Dumps:**
   - Never dump massive FFmpeg stderr logs, full Whisper word-level JSON payloads, or raw binary outputs into chat.
   - Use compact summaries from `vct_doctor`, `vct_probe`, `vct_script`, `vct_voiceover`, `vct_transcribe`, `vct_beat_sync`, `vct_route`, `vct_qa`, and `vct_status`, and inspect generated images (`contact_sheet`, `qa_frames`) directly with `read_file`.

7. **Async Background Jobs & `vct_status` Polling:**
   - For long-running tasks (`vct_render`, `vct_voiceover` setup/synthesis, `vct_transcribe`, `vct_storyboard` contact sheets, `vct_beat_sync`, `vct_research` downloads, `vct_brand` style cloning), pass `async: true` to return a `jobId` immediately without blocking MCP tool calls.
   - Pair `async: true` with `schedule` sleep/wake polling and `vct_status({ action: "get", jobId })` (or `action: "logs"` / `action: "cancel"`) until `status` reaches `"ok"`, `"warn"`, `"error"`, or `"cancelled"`.

8. **Media & Asset Consent Gate:**
   - Never silently choose, copy, or embed workspace images, screenshots, video clips, logos, music tracks, or voice reference WAVs that the user did not explicitly supply or approve.
   - Before using any discovered or candidate media/audio file, present all candidate assets to the user for explicit approval—either by writing a candidate preview manifest (`.vct/media-review.json`) / temporary HTML preview sheet (`.vct/previews/*.html`) surfaced in the Studio sidebar's `Media & Asset Approval` panel, or by displaying visual contact sheets / previews directly in chat alongside `ask_question` multi-select confirmation.

9. **Visual/Audio-First Interactive Selection Gate:**
   - Creative questions and style/asset decisions (palettes, typography/caption treatments, reference styles, candidate B-roll/screenshots, voice samples, music cuts, storyboard compositions) MUST be paired with concrete **visual or audio previews** (Studio sidebar preview cards via `.vct/media-review.json`, temporary `.vct/previews/*.html` comparison sheets, or contact-sheet PNGs inspected/shown before selection) rather than guessing or asking abstract text-only `ask_question` prompts.

10. **Anti-Slop Craft Standard:**
   - **Audio:** Keep neural TTS `speed: 1.0` (control pacing via `targetWpm` and per-segment `pauseAfterMs`, never `atempo` shimmer). Trim dead air, master mixes with `sidechaincompress` music ducking + two-pass linear `loudnorm` (`-14 LUFS` Shorts / `-16 LUFS` long-form), and prefer subtle tactile foley (`lib/sfx-synth.js`) over loud stock whooshes.
   - **Copy:** Lint narration with `lintScriptQuality()` and `analyzeScript()` against the selected `targetAudience` (`general-public`, `end-users` default, `technical`, `experts`)—ban AI buzzword clichés, generic filler intros, telegraphic/word-dropped shorthand, regionally exclusionary language labels, and raw URLs/markdown in spoken text; write complete idiomatic sentences suited for an international audience; match terminology accurately to `targetAudience` (accessible everyday concepts for `general-public`/`end-users`, authentic specialist precision for `technical`/`experts`); represent capabilities at their full scope; require natural contractions and varied sentence rhythm.
   - **Visuals & Motion:** Avoid purple-cyan radial glows, heavy glassmorphism blur, linear UI transitions, and bouncy rainbow captions. Use matte surface hierarchy or print-paper editorial palettes, `window.__VCT__.ease` physical curves, `tabular-nums` for counters, real domain artifacts, and `--safe-zone` / `--check-layout` QA before final render.
