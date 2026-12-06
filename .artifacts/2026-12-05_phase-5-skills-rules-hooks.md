# Phase 5 Implementation Plan — Antigravity Skills, Always-On Rules & Lifecycle Hooks

**Date:** 2026-12-05  
**Plugin ID:** `video-creation-toolkit` (`antigravity-plugin-video-creation-toolkit`)  
**MCP Server Key:** `mcpServers.vct` (`vct_*` tools)  
**Scope:** Phase 5 (`rules/AGENTS.md`, 6 `skills/*/SKILL.md`, `hooks.json`, `hooks/{session-start,pre-tool-use,pre-invocation}.js`, `tests/test_hooks.js`, packaging, and documentation updates).

---

## 1. Goal & Architecture

Provide Antigravity agents with progressive-disclosure production workflows (`skills/`), always-on video production guardrails (`rules/AGENTS.md`), and deterministic lifecycle hooks (`hooks.json`, `hooks/*.js`) matching Antigravity's native plugin conventions (aligned with sibling plugin `domush--context-mode`).

### Deliverables
1. **Always-On Rules (`rules/AGENTS.md`):**
   - **Brand-First Gate:** Require `.vct/brand-design-system.json` (`vct_brand`) or interactive `ask_question` discovery before selecting colors, fonts, captions, or SFX.
   - **Storyboard-Before-Render Gate:** Require `vct_storyboard` stills/contact-sheet inspection before full MP4 rendering.
   - **Smoke-Test First:** Test templates/scenes with `previewSeconds: 7–10` before full-length renders.
   - **Timestamped Feedback & Rule Persistence:** Patch affected shots surgically on revision notes and persist dated rules via `vct_learn`.
   - **No Raw Binary Dumps:** Prefer `vct_doctor`, `vct_transcribe`, `vct_qa`, and `vct_route` summaries over dumping raw logs into chat.

2. **Progressive-Disclosure Skills (`skills/*/SKILL.md`):**
   - `skills/video-creation-toolkit/SKILL.md`: Top-level 6-stage pipeline orchestrator & engine router.
   - `skills/yt-research/SKILL.md`: Channel outlier analysis, reference contact sheets, transcript extraction, hook rubric, and script linting (`vct_research`).
   - `skills/brand-griller/SKILL.md`: Interactive `ask_question` brand interview + 1–3 video style cloning (`vct_brand`).
   - `skills/talking-head-cut/SKILL.md`: Multilingual Whisper rough cut (`vct_transcribe`), silence/retake removal, captions, and subject cut-outs.
   - `skills/motion-director/SKILL.md`: Engine/preset selection (`vct_route`, `presets/`), beat sync (`vct_beat_sync`), and rendering (`vct_render`).
   - `skills/visual-qa-learner/SKILL.md`: Contact-sheet review, `vct_qa` frame/loudness audit, surgical shot patching, and `vct_learn` persistence.

3. **Lifecycle Hooks (`hooks.json`, `hooks/`):**
   - Inspect `C:\Users\domus\.gemini\config\plugins\domush--context-mode` for exact Antigravity `hooks.json` schema, stdin/stdout payload contract, and cross-platform invocation format.
   - `hooks/session-start.js` (`SessionStart`): Reports concise `[video-creation-toolkit active]` summary with fast local runtime/cache status and active workspace brand/storyboard/learned-rules state.
   - `hooks/pre-tool-use.js` (`PreToolUse`): Guards destructive media overwrites (`run_command`, `write_file`) and blocks/warns on un-storyboarded full renders when `requireStoryboardGate` is enabled.
   - `hooks/pre-invocation.js` (`PreInvocation`): Emits concise delta notices only when brand config, learned rules, or runtime availability changes mid-session.

4. **Packaging, Docs & Tests:**
   - Update `package.json` `files` (`"hooks.json"`, `"hooks"`, `"skills"`, `"rules"`) and `lib/cli.js` (`REQUIRED_FILES` / `REQUIRED_DIRS` + `npm test` script).
   - Add `tests/test_hooks.js` covering all 3 hooks (stdin/stdout contracts, brand/storyboard guardrails, destructive overwrite protection, mid-session delta tracking, skill/rule/hooks.json manifest validation) with isolated temp directories (`VCT_DB_PATH`).
   - Update `README.md`, `CHANGELOG.md`, and `.artifacts/2026-12-05_video-creation-toolkit-build-plan.md` status header.

---

## 2. Guardrails & Verification Strategy

- All JS hook modules strictly under 500 lines, zero stubs, zero shell-string interpolation, cross-platform Windows/POSIX path safety, and fast execution (avoiding slow multi-second spawns in `SessionStart` / `PreInvocation`).
- Full Stage 2 (`@team-auditor`), Stage 3a/3b (`@team-test` + `@team-auditor`), and Stage 4/5 (`@team-qa`: `npm test`, `npm pack --dry-run`, static audit gate) verification.
