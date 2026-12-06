# Video Creation Toolkit — Always-On Production Standards

When `video-creation-toolkit` is active, agents MUST enforce these five production gates across every video task:

1. **Brand-First Gate:**
   - Never guess colors, fonts, caption placement, aspect ratio, or SFX levels.
   - Check the workspace brand system via `vct_brand(action: "get")` before styling or rendering.
   - If `.vct/brand-design-system.json` is missing, run an interactive 2-round `ask_question` discovery (`brand-griller`) or clone 1–3 reference videos via `vct_brand(action: "clone_style")`, then save via `vct_brand(action: "init" | "set")`.

2. **Storyboard-Before-Render Gate:**
   - Always author and save a structured shot plan (`vct_storyboard(action: "save_shots")`), generate per-shot stills or a labeled contact sheet (`vct_storyboard(action: "contact_sheet")`), and visually inspect the generated PNG(s) with `read_file` before rendering full-length MP4s.

3. **Smoke-Test First:**
   - Validate new motion templates, shader/3D scenes, or heavy compositions with a short slice (`vct_render` with `previewSeconds: 7–10`) before launching full-duration renders.

4. **Timestamped Feedback & Rule Persistence:**
   - When the user gives timestamped revision notes (for example, `"at 0:23 center text"`), patch only the affected shot(s) or segments rather than regenerating unaffected scenes, and persist a dated editing rule via `vct_learn(action: "add", scope: "project" | "global", category: "...", timestamp: "...", rule: "...")`.

5. **No Raw Binary Dumps:**
   - Never dump massive FFmpeg stderr logs, full Whisper word-level JSON payloads, or raw binary outputs into chat.
   - Use compact summaries from `vct_doctor`, `vct_probe`, `vct_transcribe`, `vct_beat_sync`, `vct_route`, `vct_qa`, and `vct_status`, and inspect generated images (`contact_sheet`, `qa_frames`) directly with `read_file`.
