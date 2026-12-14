# Implementation Summary: Skills, Gates, Rules, and Runtime Remediation

**Date:** 2026-12-14  
**Review:** `.artifacts/2026-12-14_skills-gates-rules-review.md`  
**Plan:** `.artifacts/2026-12-14_skills-gates-rules-remediation.md`  
**Test Log:** `Logs/npm-test.log`

---

## Implemented Changes

### 1. Rules, Skills, and Presets
- **`rules/AGENTS.md`:** Reorganized into **User Direction First**, **Core Production Gates**, **Tool Execution Hygiene**, and **Default Craft Standards (When Unspecified)**. Removed internal plugin codebase symbols (`lintScriptQuality()`, `analyzeScript()`, `lib/sfx-synth.js`), eliminated internal duplication, separated spoken narration grammar from on-screen label formatting, replaced negative prohibitions with constructive instructions, and explicitly honored custom audiences, arbitrary languages, non-TTS/silent workflows, and user-chosen aesthetics/speeds/durations.
- **All 6 `skills/*/SKILL.md` files** (`video-creation-toolkit`, `brand-griller`, `yt-research`, `talking-head-cut`, `motion-director`, `visual-qa-learner`): Removed cross-cutting gate boilerplate duplicated across files, cross-referenced `rules/AGENTS.md` cleanly, added support for custom `targetAudience` descriptions, `language` configuration, optional `maxDurationSec`, and adjustable preset layout defaults, and removed the `~25 words` split rule in `yt-research`.
- **Presets (`presets/brand-templates/shorts-vertical.json`, `presets/shots/changelog-diff.json`, `presets/shots/quote-card.json`, `presets/shots/word-screen.json`):** Replaced `"Land a specific hook on frame 1 (under 8 words)."` with grammatical, outcome-based hook guidance, and clarified that shot preset character/word counts are adjustable layout defaults rather than script grammar restrictions.

### 2. Multilingual, Custom Audience, and Grammar-Respecting Runtime
- **`lib/script-linter.js`:**
  - Updated `normalizeTargetAudience` and `getAudienceProfile` to accept both the 4 starter presets and any non-empty custom audience string (rejecting non-strings and whitespace-only strings fail-fast).
  - Made starter audience summaries domain-agnostic and removed false-positive everyday English words (`timeline`, `timelines`, `inline`, `renders`, `resync`, `resyncing`, `clamping`) from `GENERAL_PUBLIC_JARGON_RE` / `END_USER_JARGON_RE`.
  - Added `normalizeLanguageCode`, `isEnglishContext`, `segmentWords`, `segmentSentences` (backed by `Intl.Segmenter`), and `buildUnicodePhraseRegex` (Unicode-aware boundaries with unspaced script support for CJK/Thai).
  - Gated English-only heuristics (`DEFAULT_AI_CLICHES`, `GENERIC_OPENER_RE`, `detectAudienceJargon`) to English contexts, made `zero_contractions` and `monotone_cadence` opt-in (`null` by default), replaced the false-positive `TELEGRAPHIC_CLIP_RE` with language-agnostic placeholder detection (`TODO`, `TBD`, `FIXME`, `{{...}}`, `[insert ...]`), and kept `raw_markup_in_speech` across all languages.
- **`lib/script.js`, `lib/tools-script.js`, `lib/brand-templates.js`, `lib/tools-brand.js`, `lib/format-script.js`:**
  - Added optional `language` on `brand.script` and `scriptDoc`, and optional `maxDurationSec` on `brand` (`BRAND.md` and `SCRIPT.md` render both cleanly).
  - Updated `estimateSegmentTiming` to use `segmentWords(text, language)` for accurate word counting and duration estimation in CJK and non-Latin scripts, and updated `scriptToStoryboardShots` preview truncation to use `Array.from(seg.text)`.
- **`lib/research.js`, `lib/tools-research.js`, `lib/format.js`:**
  - Updated `analyzeScript` to support `language` and `maxSentenceWords` (defaulting to `40` instead of `25`, with `0`/`null` to disable), use Unicode `segmentWords`/`segmentSentences`, gate English-only cliché/greeting checks to English, and evaluate `forbiddenPhrases` via `buildUnicodePhraseRegex`.
- **`lib/preflight.js`, `lib/router.js`, `lib/voiceover-helpers.js`, `lib/tools-voiceover.js`, `lib/tool-schemas.js`, `lib/tool-schemas-script.js`:**
  - Removed the automatic `59.0s` error ceiling on `aspectRatio === "9:16"` in `runPreflight` (enforcing duration ceilings only when `maxDurationSec` or `brand.maxDurationSec` is set).
  - Prioritized explicit `documentary` signals before falling back to `shorts-vertical` for `9:16` in `selectBrandTemplate`.
  - Propagated `language` from `args.language` / `scriptDoc.language` / `brand.script.language` into `runWhisperAlignment` (`--language`).
  - Removed the closed `enum` constraint on `targetAudience` schemas and added `language`, `maxDurationSec`, and `maxSentenceWords` schema fields.
- **`tools/node/contact_sheet.mjs`, `lib/studio-script.js`, `sidecars/studio/script-view.js`, `sidecars/studio/overview-view.js`:**
  - Added Unicode-capable fallback fonts and code-point-safe label truncation in `contact_sheet.mjs`.
  - Replaced hardcoded `59s` vertical error badges in `sidecars/studio/script-view.js` with optional `brand.maxDurationSec` checks, and surfaced `language` and `maxDurationSec` in Studio state and Brand specs.

### 3. Documentation & Tests
- Updated `README.md` and `CHANGELOG.md` (`[Unreleased]`) to reflect user-first customization, custom audiences, multilingual script/caption support, and optional duration budgets.
- Updated `tests/test_script.js`, `tests/test_tools.js`, `tests/test_router.js`, and `tests/test_vct_alignment_and_studio_actions.js` to cover custom audiences, CJK and Spanish script linting/timing, grammatical everyday prose, optional `maxDurationSec` preflight behavior, and `9:16` documentary routing.
- Executed full `npm test` suite (`Logs/npm-test.log`): **174 / 174 passed, 0 failed, 0 skipped**.
