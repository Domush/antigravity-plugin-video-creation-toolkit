# Plan: Skills, Gates, Rules, and Runtime Remediation

**Date:** 2026-12-14  
**Goal:** Refactor the plugin's rules, skills, presets, linters, preflight/router gates, Studio UI, and tests so users can tailor their videos freely for any audience and any language, with natural human grammar prioritized over arbitrary brevity or character/word caps, and with clean, non-redundant, constructively phrased instructions.

---

## Phase 1 — Rules, Skills, and Presets (Zero Redundancy, User Override Precedence, Positive Framing)

1. **`rules/AGENTS.md`**
   - Establish **User Direction First** at the top: explicit user choices for audience, language, tone, style, duration, engine, and visuals always take precedence; plugin standards serve as smart defaults when unspecified.
   - Organize cleanly into three non-overlapping sections:
     - **Core Production Gates** (stage-ordered: `Brand-First Gate`, `Script & Voiceover Gate`, `Media & Asset Consent Gate` + `Visual/Audio-First Interactive Selection Gate`, `Storyboard-Before-Render Gate`, `Smoke-Test First`, `Timestamped Feedback & Rule Persistence`).
     - **Tool Execution Hygiene** (`No Raw Binary Dumps`, `Async Background Jobs & vct_status Polling`).
     - **Default Craft Standards (Applied Unless Overridden)** (Audio, Spoken Copy vs. On-Screen Labels, Visuals & Motion).
   - Remove internal plugin codebase symbols (`lintScriptQuality()`, `analyzeScript()`, `lib/sfx-synth.js`) and negative anti-example echoes (`"Match viewer tone clean"`, `timeline`, `resync`, `inline`, `renders`, `loudnorm`).
   - Separate **Spoken Narration** (complete, grammatical, natural human prose in the project's language) from **On-Screen Labels & UI Cards** (clear, legible, appropriately concise without awkward clipping).
   - Frame every rule constructively ("what to do" and "default when unspecified").
   - Preserve test-contract headings/tokens (`Brand-First Gate`, `vct_brand`, `Storyboard-Before-Render Gate`, `vct_storyboard`, `Smoke-Test First`, `previewSeconds`, `Timestamped Feedback`, `vct_learn`, `No Raw Binary Dumps`, `Script -> Voiceover -> Storyboard -> Smoke Test -> Render`, `vct_script`, `vct_voiceover`).

2. **All 6 `skills/*/SKILL.md` files**
   - `skills/video-creation-toolkit/SKILL.md`: Keep the 6-stage orchestrator map, `.vct/` workspace inventory, and stage routing; remove verbatim gate duplication and explicitly cover silent, music-only, and user-recorded audio paths alongside neural TTS.
   - `skills/brand-griller/SKILL.md`: Support the 4 starter audience profiles **plus** any custom audience description; add optional `language` (ISO/BCP-47) and optional `maxDurationSec` tokens; reframe palette, caption, `speed: 1.0`, and LUFS guidance as defaults rather than prohibitions.
   - `skills/yt-research/SKILL.md`: Support any transcript/script language; replace the `> ~25 words` split rule with constructive readability guidance (flagging only extreme run-ons or user-configured caps without sacrificing grammar); note `targetAudience` accepts presets or custom audiences.
   - `skills/talking-head-cut/SKILL.md`: Keep footage probing, multilingual Whisper transcription, retake/cut review, and cut-out compositing; cross-reference `rules/AGENTS.md` instead of repeating consent/storyboard/smoke-test/async boilerplate.
   - `skills/motion-director/SKILL.md`: Lead positively with engine routing, curated preset families, beat sync, and rendering; remove duplicated gate paragraphs and frame preset layout caps as adjustable layout defaults.
   - `skills/visual-qa-learner/SKILL.md`: Focus cleanly on pre-render `vct_storyboard`, post-render `vct_qa`, surgical timestamped patching, and `vct_learn` without duplicating cross-cutting async/selection rules.

3. **Presets (`presets/brand-templates/shorts-vertical.json`, `presets/shots/changelog-diff.json`, `presets/shots/quote-card.json`, `presets/shots/word-screen.json`)**
   - Replace `"Land a specific hook on frame 1 (under 8 words)."` in `shorts-vertical.json` with `"Open on frame 1 with a clear, grammatical, concrete hook in natural phrasing."`
   - Clarify in shot preset notes (`changelog-diff.json`, `quote-card.json`, `word-screen.json`) that layout limits are adjustable visual defaults, not script grammar restrictions.

---

## Phase 2 — Multilingual, Custom Audience, and Grammar-Respecting Runtime Code

1. **`lib/script-linter.js`**
   - Allow `normalizeTargetAudience(value)` to accept both the 4 starter presets (`general-public`, `end-users`, `technical`, `experts`) and **any non-empty custom audience string** (rejecting non-strings and whitespace-only strings fail-fast with `TypeError`).
   - Make starter audience summaries domain-agnostic (topic-neutral rather than software-tool-only).
   - Add `normalizeLanguageCode(language)`, `isEnglishLanguage(language, text)`, `segmentWords(text, language)`, and `segmentSentences(text, language)` backed by `Intl.Segmenter` so CJK, Arabic, Devanagari, Latin, and mixed scripts segment accurately.
   - Gate English-only lint checks (`DEFAULT_AI_CLICHES`, `GENERIC_OPENER_RE`, `detectAudienceJargon`, `CONTRACTION_RE`) so they only run on English text; make `zero_contractions` and `monotone_cadence` opt-in rather than default warnings that penalize non-English, formal, or parallel-structured prose.
   - Remove false-positive everyday English words (`timeline`, `timelines`, `inline`, `renders`, `resync`, `resyncing`, `clamping`) from `GENERAL_PUBLIC_JARGON_RE` / `END_USER_JARGON_RE`.
   - Fix `detectTelegraphicPhrasing` / `TELEGRAPHIC_CLIP_RE` so valid grammatical English like `"keep the audio clean"` or `"no manual work"` never false-positives, and add language-agnostic placeholder detection (`TODO`, `TBD`, `{{...}}`, `[insert ...]`) alongside `raw_markup_in_speech`.
   - Use Unicode-safe phrase matching for user-supplied `forbiddenPhrases` across all languages.

2. **`lib/script.js`, `lib/tools-script.js`, `lib/brand-templates.js`, `lib/format-script.js`**
   - Support optional `language` on `brand.script` and `scriptDoc`, and optional `maxDurationSec` (`> 0` or `null`) on `brand` (validated fail-fast in `validateBrandScriptAndVoiceover` and rendered in `BRAND.md` / `SCRIPT.md`).
   - Update `estimateSegmentTiming` in `lib/script.js` to use `segmentWords(text, language)` so non-spaced scripts (Chinese, Japanese, Thai) receive realistic word counts and duration estimates.
   - Update `scriptToStoryboardShots` preview truncation to slice cleanly by Unicode code points (`Array.from`) at word boundaries.

3. **`lib/research.js`, `lib/tools-research.js`, `lib/format.js`**
   - Update `analyzeScript` to accept `language` and `maxSentenceWords` (defaulting `maxSentenceWords` to `40` rather than `25`, and allowing `null`/`0` to disable), use `segmentWords` and `segmentSentences`, gate English greeting/cliché/jargon heuristics to English text, and match `forbiddenPhrases` cleanly for Unicode text.
   - Pass `language` from args or `brand.script.language` in `vct_research(mode: "script_check")`.
   - Update `lib/format.js` to display the active `maxSentenceWords` threshold dynamically.

4. **`lib/preflight.js`, `lib/router.js`, `lib/voiceover-helpers.js`, `lib/tools-voiceover.js`, `lib/tool-schemas*.js`**
   - `lib/preflight.js`: Remove the automatic `59.0s` error ceiling on `brand?.aspectRatio === "9:16"`; enforce duration caps only when `maxDurationSec` or `brand?.maxDurationSec` is explicitly set.
   - `lib/router.js`: In `selectBrandTemplate`, check explicit `documentary` and `dev-technical` signals before defaulting `9:16` to `"shorts-vertical"`.
   - `lib/voiceover-helpers.js` & `lib/tools-voiceover.js`: Pass `language` (from `args.language`, `scriptDoc.language`, or `brand.script.language`) into `runWhisperAlignment` -> `whisper_cut.py --language`.
   - `lib/tool-schemas.js` & `lib/tool-schemas-script.js`: Remove the closed `enum` on `targetAudience` so custom audiences are schema-valid; add `language` and `maxDurationSec` parameters.

5. **`tools/node/contact_sheet.mjs` & `sidecars/studio/script-view.js`**
   - `tools/node/contact_sheet.mjs`: Use Unicode code-point-safe label truncation and add Unicode-capable fallback fonts (`Microsoft YaHei`, `Yu Gothic`, `Malgun Gothic`, `Noto Sans`, etc.).
   - `sidecars/studio/script-view.js`: Replace hardcoded `isVertical && totalSec > 59` warning with `brand.maxDurationSec` when configured.

---

## Phase 3 — Verification, Documentation, and Tests

- Update `tests/test_hooks.js`, `tests/test_phase5.js`, `tests/test_script.js`, `tests/test_research_format.js`, `tests/test_router.js`, `tests/test_tools.js`, and `tests/test_vct_alignment_and_studio_actions.js` to cover custom audiences, multilingual scripts (including CJK and Spanish), optional `maxDurationSec`, non-blocking `9:16` preflight, and grammatical phrasing.
- Update `README.md`, `CHANGELOG.md`, and `plugin.json` concisely to reflect flexible audiences, multilingual support, and user-first tailoring.
- Run the full `npm test` suite writing output to `Logs/npm-test.log` and confirm 100% passing tests with zero regressions.
- Save final implementation summary artifact in `.artifacts/2026-12-14_skills-gates-rules-remediation-summary.md`.

---

## Edge Cases & Compatibility Notes

- **Unspaced scripts (CJK/Thai):** `Intl.Segmenter("zh" | "ja", { granularity: "word" })` produces natural word tokens; if `Intl.Segmenter` is passed an invalid locale string, catch or normalize via `Intl.getCanonicalLocales` and fall back gracefully.
- **Empty/whitespace `targetAudience`:** `""`, `null`, `undefined` normalize to `"end-users"`; whitespace-only `"   "` or non-strings throw `TypeError` fail-fast.
- **Custom `forbiddenPhrases` with non-ASCII characters:** Avoid ASCII `\b` boundaries when a phrase starts/ends with non-ASCII letters (`(?<!\p{L})...` with `/giu`).
- **Existing tests expecting `59s` cap:** In `tests/test_vct_alignment_and_studio_actions.js` L275-282, `runPreflight` is called with explicit `maxDurationSec: 59`, which continues to work identically because explicit `maxDurationSec` is respected!
