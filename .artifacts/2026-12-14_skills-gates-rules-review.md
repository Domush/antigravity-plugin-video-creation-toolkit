# Video Creation Toolkit — Review of Skills, Gates, Rules, and Instructions

**Date:** 2026-12-14  
**Scope:** `rules/AGENTS.md`, all 6 `skills/*/SKILL.md` files, `hooks/pre-tool-use.js`, `lib/script-linter.js`, `lib/script.js`, `lib/research.js`, `lib/preflight.js`, `lib/router.js`, `lib/tools-brand.js`, `lib/tools-script.js`, `lib/tools-pipeline.js`, `lib/voiceover-helpers.js`, `lib/tool-schemas*.js`, `presets/brand-templates/*.json`, `presets/shots/*.json`, `tools/node/contact_sheet.mjs`, and `sidecars/studio/script-view.js`.

---

## Executive Summary

The plugin has strong safety primitives (in-place overwrite guards, explicit media consent, visual inspection before/after rendering, and async job handling), **but several rules, gates, presets, and code-level linters actively restrict user customization, assume English-only software videos, punish valid human grammar, and repeat the same instructions up to 6–7 times across files.**

Key findings across the requested review criteria:

1. **User Tailoring Overrides:** `rules/AGENTS.md`, `skills/brand-griller/SKILL.md`, `lib/preflight.js`, and `lib/router.js` treat opinionated defaults (avoiding neon/glassmorphism/linear motion, `speed: 1.0`, `59s` cap on `9:16` videos, `shorts-vertical` template selection for `9:16`, mandatory 2-round interviews, and Higgs Audio v3 narration) as hard rules or errors rather than user-overridable defaults.
2. **Audience Limits:** `targetAudience` is locked to 4 rigid, software-biased presets (`general-public`, `end-users`, `technical`, `experts`) that throw `TypeError` on custom audiences, assume the viewer is learning "a tool," and flag normal English words (`timeline`, `inline`, `renders`) as jargon.
3. **Multilingual Gaps:** Despite claiming international and multilingual support, `lib/script-linter.js`, `lib/script.js`, and `lib/research.js` assume space-delimited Latin text and English grammar—causing false-positive contraction warnings on every non-English script ≥55 words, broken CJK word/duration estimation (`split(/\s+/)`), and English-only cliché/opener/jargon rules.
4. **Grammar vs. Hardcoded Brevity Limits:** `shorts-vertical.json` (`under 8 words`), `lib/research.js` / `yt-research` (`> 25 words` per sentence), and `lib/script-linter.js` (`CONTRACTION_RE`, `maxMonotoneSentenceRun`) push choppy, formulaic prose, while `TELEGRAPHIC_CLIP_RE` false-positives on grammatical English (`"keep the audio clean"`). Meanwhile, `rules/AGENTS.md` conflates spoken narration with UI card labels by requiring complete sentences for both.
5. **Organization, Redundancy & Negative Framing:** The 10 gates in `rules/AGENTS.md` duplicate rules internally (Lines 11 vs. 41), leak internal plugin implementation symbols (`lintScriptQuality()`, `lib/sfx-synth.js`), repeat cross-cutting gates across 4–6 `SKILL.md` files, and lead with `"Never / Avoid / Ban"` prohibitions instead of clear, constructive defaults and procedures.

---

## Detailed Findings

### 1. User Tailoring & Creative Freedom Overrides

| Finding | Location | Current Behavior | Impact on Users |
| :--- | :--- | :--- | :--- |
| **Hard aesthetic bans presented as always-on rules** | `rules/AGENTS.md` L42; `skills/brand-griller/SKILL.md` L42–43; `skills/motion-director/SKILL.md` L8 | `rules/AGENTS.md` states *"Avoid purple-cyan radial glows, heavy glassmorphism blur, linear UI transitions, and bouncy rainbow captions."* `brand-griller` says *"avoid generic neon gradients"* and *"avoid bouncing rainbow captions."* | Overrides users who explicitly want neon, glassmorphism, expressive kinetic captions, or constant-speed linear camera pans/scrolls. |
| **Hardcoded 59s error ceiling for all `9:16` videos** | `lib/preflight.js` L126–144; `sidecars/studio/script-view.js` L95–97 | `runPreflight` automatically applies `59.0s` whenever `brand?.aspectRatio === "9:16"` and emits a blocking error (`passed: false`) if `totalDur > 59`, with no `brand.maxDurationSec` schema field to disable it. | Blocks vertical tutorials, TikToks (up to 10 min), Reels (90s+), and 3-minute YouTube Shorts unless callers manually pass `maxDurationSec`. |
| **`9:16` forces `"shorts-vertical"` brand template** | `lib/router.js` L266; `lib/tools-brand.js` L206 | `selectBrandTemplate` returns `"shorts-vertical"` for any `9:16` video before checking `documentary`, `creator`, or `tech-promo`; `clone_style` does the same. | Forces slow, contemplative, or instructional vertical videos into `targetWpm: 170`, `tone: "energetic"`, `style: "rapid-hook"`, and `"under 8 words"` hook rules. |
| **Brand interview gate triggers even when user already specified direction** | `rules/AGENTS.md` L8; `skills/video-creation-toolkit/SKILL.md` L31 | *"If `.vct/brand-design-system.json` is missing or lacks an explicit target audience selection, prompt the user via `ask_question` (`brand-griller`) ... before saving via `vct_brand(action: "init" \| "set")` or authoring scripts."* | Adds unnecessary friction when a user already specified their audience, palette, language, and style in their prompt—and literally reads as blocking `vct_brand(action: "set")`. |
| **Audio & TTS defaults phrased as absolute mandates** | `rules/AGENTS.md` L13, L40; `skills/brand-griller/SKILL.md` L44–45 | *"Keep neural TTS `speed: 1.0`"* and *"Synthesize narration via `vct_voiceover` (Higgs Audio v3...) so Whisper caption alignment and storyboard `durationSec` sync complete before rendering."* | Discourages valid `speed` overrides (`[0.5, 2.0]`), custom dynamic range/quiet mixes (`-14/-16 LUFS` treated as universal), user-recorded narration, external audio, and silent/visual-only videos. |
| **Render gates block simple FFmpeg edits without opt-out** | `lib/config.js` L47–48; `lib/tools-pipeline.js` L314–330; `hooks/pre-tool-use.js` L366–404 | `requireBrandSystem` and `requireStoryboardGate` default to `true` and block `vct_render` even for simple trims, concats, or caption burn-ins requested directly by the user. | Prevents quick utility renders unless the user edits `vct.json` config or creates dummy brand/storyboard files. |

**Recommendations:**
- Frame all visual, pacing, caption, and audio rules in `rules/AGENTS.md` and `brand-griller` as **high-craft defaults when the user hasn't specified a preference**, explicitly stating that **explicit user direction always takes precedence**.
- Change `lib/preflight.js` so `59s` is an opt-in or advisory warning (or driven by `brand.maxDurationSec` / explicit `maxDurationSec`), never a silent hard error on `aspectRatio === "9:16"`.
- In `lib/router.js` (`selectBrandTemplate`), match explicit `contentType`/`aesthetic` signals (`documentary`, `dev-technical`, `tech-promo`, `creator`) before falling back to `shorts-vertical` for `9:16`.
- Clarify `Brand-First Gate` in `rules/AGENTS.md`: initialize `.vct/brand-design-system.json` directly when the user already supplied their preferences; ask clarifying `brand-griller` questions only for missing creative decisions.
- Support silent, music-only, and user-recorded audio workflows explicitly alongside `vct_voiceover` in `Gate 2` and `video-creation-toolkit/SKILL.md`.

---

### 2. Audience Flexibility

| Finding | Location | Current Behavior | Impact on Users |
| :--- | :--- | :--- | :--- |
| **Closed 4-value `targetAudience` enum** | `lib/script-linter.js` L1–35, L45–59; `lib/tool-schemas.js` L54; `lib/tool-schemas-script.js` L51; `lib/brand-templates.js` L44 | `normalizeTargetAudience` rejects any string outside `["general-public", "end-users", "technical", "experts"]` with a `TypeError`. | Blocks custom audiences (`"executives"`, `"kids"`, `"students"`, `"patients"`, `"gamers"`, `"investors"`, `"creators"`). |
| **Software-centric bias in audience definitions & rules** | `lib/script-linter.js` L20, L228; `rules/AGENTS.md` L11 | `end-users` says *"who may have never used the tool before"*; `rules/AGENTS.md` L11 reduces `technical`/`experts` to *"engineering, architecture, and domain terminology."* | Assumes every video is about a software tool or engineering, misaligning non-software videos (cooking, finance, history, medicine, art, gaming). |
| **Everyday words banned as "jargon"** | `lib/script-linter.js` L37–38, L221–230 | `GENERAL_PUBLIC_JARGON_RE` and `END_USER_JARGON_RE` flag `timeline`, `timelines`, `inline`, `renders`, `resync`, `deps`, `clamping` — even in `documentary.json` (`targetAudience: "general-public"`). | False-positives on normal English (e.g., *"a historical timeline"*, *"this renders the process easier"*) and blocks legitimate explained terms. |

**Recommendations:**
- Allow `targetAudience` to accept **both** the 4 canonical presets (`general-public`, `end-users`, `technical`, `experts`) **and** freeform audience descriptions (e.g., `"high-school biology students"` or `"B2B CFOs"`), keeping the 4 presets as quick-pick starter profiles in `brand-griller`.
- Rewrite `AUDIENCE_PROFILES` and `rules/AGENTS.md` to be domain-agnostic (refer to *"the subject"* rather than *"the tool"* or *"engineering/architecture"*).
- Scope jargon checks to clearly unexplained technical acronyms/internals when `jargonLimit` is `"none"` or `"minimal"`, removing ambiguous everyday English words (`timeline`, `inline`, `renders`) or moving them to an optional/advisory check.

---

### 3. Multilingual Support

| Finding | Location | Current Behavior | Impact on Users |
| :--- | :--- | :--- | :--- |
| **English-only contraction check warns on all non-English scripts** | `lib/script-linter.js` L117, L195–199 | `CONTRACTION_RE` matches only English apostrophe contractions (`it's`, `don't`, etc.) and warns whenever `totalWords >= 55` has zero matches. | Every Spanish, French, German, Japanese, Chinese, Arabic, Hindi, Urdu, Korean, or formal script ≥55 words gets a bogus `"zero_contractions"` warning telling the author to add English contractions. |
| **Space-based word/sentence splitting breaks CJK and non-Latin scripts** | `lib/script.js` L118–127; `lib/script-linter.js` L187–194; `lib/research.js` L304–315 | Uses `.split(/\s+/)` and `[.!?]` to count words, estimate speech duration, and split sentences. | A 300-character Chinese/Japanese segment with no spaces counts as **1 word (`0.5s`)**, corrupting `script.json` timing and `to_storyboard` shot durations. Sentences using `。！？।؟` never split. |
| **English-only clichés, openers, and ASCII `\b` boundaries** | `lib/script-linter.js` L37–40, L98–116; `lib/research.js` L21–32, L357–359 | Clichés, greeting openers, and regex `\b` boundaries only work for ASCII English. | Linguistic quality checks silently skip or misbehave on non-English scripts; `vct_research` defaults `lang = "en"` without guidance in `yt-research/SKILL.md`. |
| **No `language` token in brand/script & Whisper alignment omits language** | `lib/brand-templates.js`; `lib/script.js`; `lib/voiceover-helpers.js` L331–359 | Neither `brand.script` nor `scriptDoc` tracks `language`, and `runWhisperAlignment` does not pass `--language` to `whisper_cut.py`. | Whisper must auto-guess language on short clips; multilingual brand defaults aren't persisted across stages. |
| **Latin-only contact sheet fonts & UTF-16 `.slice()`** | `tools/node/contact_sheet.mjs` L14–30, L174, L187 | Picks `arial.ttf` / `DejaVuSans.ttf` / `LiberationSans` and slices titles with `.slice(0, 32)` / `.slice(0, 22)`. | Non-Latin shot titles can render missing-glyph boxes (`□□□`) in FFmpeg `drawtext` or get clipped mid-surrogate-pair (emojis/CJK extension characters). |
| **`EXCLUSIONARY_LANGUAGE_RE` vs. actual monolingual tooling** | `lib/script-linter.js` L40, L234–239; `presets/voices/catalog.json`; `presets/pronunciation-tech.json` | Linter warns on `"plain-english"` while audition copy, pronunciation hints, and linter rules themselves only support English. | Contradictory behavior: warns against saying "plain English" while failing on non-English prose. |

**Recommendations:**
- Add an optional `language` field (BCP-47 / ISO 639-1, e.g., `"en"`, `"es"`, `"ja"`, `"zh"`, `"ar"`, `"hi"`) to `brand.script`, `scriptDoc`, and `vct_voiceover` / `runWhisperAlignment` (`--language`).
- Gate English-only lint rules (`CONTRACTION_RE`, English `GENERIC_OPENER_RE`, English `DEFAULT_AI_CLICHES`, English `JARGON_RE`) so they only run when `language` is English (or unset/detected Latin-English), and respect `brand.script.tone` so formal/documentary English scripts aren't scolded for omitting contractions.
- Use `Intl.Segmenter` (built into Node 22+) for word/sentence segmentation and character-rate (`CPM`) estimation for non-spaced scripts (CJK/Thai), plus Unicode sentence terminators (`[.!?。！？।؟]+`).
- Use `Array.from(str).slice(...)` (grapheme/code-point safe) and Unicode-capable fallback fonts in `tools/node/contact_sheet.mjs`.

---

### 4. Human Grammar & Communication vs. Hardcoded Brevity / Word Limits

| Finding | Location | Current Behavior | Impact on Grammar & Communication |
| :--- | :--- | :--- | :--- |
| **Hardcoded `"under 8 words"` frame-1 hook rule** | `presets/brand-templates/shorts-vertical.json` L48 | `"Land a specific hook on frame 1 (under 8 words)."` | Forces agents to drop articles, prepositions, or nuance in hooks—producing clipped fragments in English and impossible targets in wordier languages (Spanish, French, Portuguese). |
| **Hardcoded `> 25 words` sentence ceiling** | `lib/research.js` L316, L366–368; `skills/yt-research/SKILL.md` L65; `lib/format.js` L209 | Flags every sentence over 25 words as needing a split/rewrite. | Penalizes well-paced compound or narrative sentences in essays, documentaries, and technical explanations; chops natural human rhythm into robotic staccato. |
| **Brittle `TELEGRAPHIC_CLIP_RE` false-positives** | `lib/script-linter.js` L39, L64–76 | Matches `(audio\|text\|code\|...) + (clean\|smooth\|tight\|...)` and `(no\|zero) + 1–2 words + work`. | Flags **grammatically valid** English like *"Keep the audio clean"*, *"This makes the text crisp"*, and *"There's no manual work"* as telegraphic shorthand! |
| **Prescriptive `maxMonotoneSentenceRun = 4` cadence check** | `lib/script-linter.js` L202–219 | Warns whenever 4 consecutive sentences fall in the same arbitrary bucket (`<=6`, `<=14`, `>14` words). | Punishes intentional rhetorical parallelism (e.g., listicles, dramatic beats, step-by-step instructions). |
| **Conflating spoken prose with visual UI copy** | `rules/AGENTS.md` L11 | *"Write both spoken narration and visual card copy in complete, natural, grammatical sentences..."* | Spoken narration requires complete, grammatical sentences; visual UI elements (badges, KPI labels, chart axes, table cells) work best as clean, legible labels rather than forced full sentences. |
| **Layout word/char caps in shot presets** | `presets/shots/quote-card.json` L26 (`maxQuoteWords: 22`); `presets/shots/word-screen.json` L26 (`maxWordsPerBeat: 3`); `presets/shots/changelog-diff.json` L35 (`48 characters`) | Stated as caps/rules in preset payloads. | Useful as **visual layout defaults** so cards don't overflow, but should be clearly labeled as *visual layout defaults (adjustable per font/design)* rather than limits on spoken scripts. |

**Recommendations:**
- Replace `"under 8 words"` in `shorts-vertical.json` with outcome-based guidance: *"Open immediately with a concrete hook—clear, grammatical, and engaging on the first screen."*
- Raise or soften the `25-word` sentence check in `lib/research.js` and `yt-research/SKILL.md`: treat it as an optional readability hint for spoken narration (e.g., flagging only genuinely marathon run-on sentences >40 words, or respecting `detailLevel: "deep-dive"` / documentary styles).
- Remove or redesign `TELEGRAPHIC_CLIP_RE` so it does not false-positive on valid `verb + object + adjective` English (`"keep the audio clean"`), and replace prescriptive contraction/sentence-band warnings with genuinely helpful checks (like raw URLs/markdown in speech, user-configured `forbiddenPhrases`, and unclosed/broken formatting).
- In `rules/AGENTS.md`, separate **Spoken Narration** (always complete, natural, grammatical prose in the user's chosen language and register) from **On-Screen Typography & Labels** (concise, legible, properly formatted for the layout without clipping).

---

### 5. Organization, Complementarity, Redundancy, Internal Leaks & Positive Framing

#### A. Duplication Matrix (Repeated Rules Across Files)

| Rule / Concept | Locations Where Repeated |
| :--- | :--- |
| **Target Audience tiers & definitions** | `rules/AGENTS.md` (L8, L11, **and** L41 — 3x in 1 file!), `video-creation-toolkit/SKILL.md` (L31, L33), `brand-griller/SKILL.md` (L32–36, L40), `yt-research/SKILL.md` (L64) |
| **Grammar, anti-shorthand, anti-cliché, contractions** | `rules/AGENTS.md` (L11 **and** L41 — duplicated inside the same file!), `video-creation-toolkit/SKILL.md` (L33), `brand-griller/SKILL.md` (L40), `yt-research/SKILL.md` (L64–66) |
| **Async jobs (`async: true` + `schedule` + `vct_status`)** | `rules/AGENTS.md` (L28–30), `video-creation-toolkit/SKILL.md` (L43), `brand-griller/SKILL.md` (L26), `yt-research/SKILL.md` (L37), `talking-head-cut/SKILL.md` (L46), `motion-director/SKILL.md` (L58), `visual-qa-learner/SKILL.md` (L35) (**7 places!**) |
| **Storyboard-Before-Render Gate** | `rules/AGENTS.md` (L15–16), `video-creation-toolkit/SKILL.md` (L39), `talking-head-cut/SKILL.md` (L44), `motion-director/SKILL.md` (L43–44), `visual-qa-learner/SKILL.md` (L10–35) (**5 places!**) |
| **Media & Asset Consent Gate** | `rules/AGENTS.md` (L32–34), `video-creation-toolkit/SKILL.md` (L44), `talking-head-cut/SKILL.md` (L43), `motion-director/SKILL.md` (L57) (**4 places!**) |
| **Visual/Audio-First Interactive Selection Gate** | `rules/AGENTS.md` (L36–37), `video-creation-toolkit/SKILL.md` (L45), `brand-griller/SKILL.md` (L30), `visual-qa-learner/SKILL.md` (L35) (**4 places!**) |
| **Smoke-Test First (`previewSeconds: 7–10`)** | `rules/AGENTS.md` (L18–19), `video-creation-toolkit/SKILL.md` (L42), `talking-head-cut/SKILL.md` (L45), `motion-director/SKILL.md` (L46–55) (**4 places!**) |
| **Zero-shot voice cloning (`referenceAudio` + `referenceText`)** | `rules/AGENTS.md` (L12), `video-creation-toolkit/SKILL.md` (L33), `brand-griller/SKILL.md` (L45) (**3 places!**) |
| **Timestamped patching & `vct_learn`** | `rules/AGENTS.md` (L21–22), `video-creation-toolkit/SKILL.md` (L47), `visual-qa-learner/SKILL.md` (L54–70) (**3 places!**) |

#### B. Internal Implementation Leaks & Disorganization in `rules/AGENTS.md`
- `rules/AGENTS.md` L40–42 cites internal plugin source symbols and files (`lib/sfx-synth.js`, `lintScriptQuality()`, `analyzeScript()`, `window.__VCT__.ease`, `--safe-zone` / `--check-layout`) that do not exist as MCP tools in a user's workspace.
- Gate 2 (L11) and Gate 10 (L41) repeat the exact same copy/audience rules in two different places inside the same 42-line document, and echo negative examples (`"Match viewer tone clean"`, `timeline, resync, inline, renders, loudnorm`).
- Gate ordering mixes pipeline stages (#1–#5) with tool mechanics (#6–#7), user-consent gates (#8–#9 that actually happen *before* rendering), and craft defaults (#10).

#### C. Negative ("Never / Ban / Avoid") vs. Constructive ("What to Do") Framing
- `rules/AGENTS.md` currently leads almost every bullet with prohibitions: *"Never guess..."*, *"never drop articles..."*, *"Never dump..."*, *"Never silently choose..."*, *"never `atempo` shimmer"*, *"ban AI buzzword clichés..."*, *"Avoid purple-cyan radial glows..."*.
- Rewriting these into **clear, positive instructions** (*"What to do first, what defaults to apply when unspecified, and how to honor user overrides"*) improves instruction adherence, avoids priming the model with anti-examples (`"Match viewer tone clean"`, `"Hey guys"`), and makes rules feel empowering rather than adversarial.

#### D. Recommended Clean Architecture Across Rules & Skills (Zero Duplication)
1. **`rules/AGENTS.md` (Always-On Invariants & Defaults — ~30–35 crisp lines):**
   - **Priority Rule:** User intent (audience, language, tone, style, duration, engine) always takes precedence; toolkit standards supply smart defaults when unspecified.
   - **Core Pipeline Gates** (grouped logically):
     1. *Brand & Audience Alignment* (`vct_brand`)
     2. *Human-First Script & Audio* (`vct_script`, `vct_voiceover` — complete grammatical prose in the user's chosen language; pair `referenceAudio` + `referenceText` when cloning)
     3. *Asset Consent & Interactive Previews* (stage candidate assets in `.vct/media-review.json` / `.vct/previews/*.html` and pair style choices with visual/audio previews before embedding)
     4. *Storyboard & Smoke-Test Gates* (`vct_storyboard` + `read_file` PNG inspection; `previewSeconds` smoke test before full `vct_render`)
     5. *Surgical Revisions & Learned Rules* (`vct_learn` on timestamped notes)
   - **Tool Execution Hygiene:** Concise summaries + `read_file` for PNGs; `async: true` + `schedule` + `vct_status` for long jobs.
   - **Craft Defaults (Overridable):** Clean audio mastering, specific natural human copy, disciplined visual hierarchy & safe-zone checks.
2. **`skills/video-creation-toolkit/SKILL.md` (Orchestrator):**
   - Keep solely the 6-stage map, `.vct/` artifact directory reference, and when to invoke each specialist skill—removing duplicated gate paragraphs.
3. **Each Specialist `SKILL.md` (`brand-griller`, `yt-research`, `talking-head-cut`, `motion-director`, `visual-qa-learner`):**
   - Own only its stage's concrete tool calls, parameters, and decision trees, cross-referencing `rules/AGENTS.md` instead of restating async polling, media consent, or storyboard/smoke-test boilerplate.

---

## Test Contract Notes (If Implementing Changes)

Existing automated tests assert on specific tokens and behaviors that will need coordinated updates if the recommended fixes are applied:
- `tests/test_hooks.js` (L120–154): asserts exact headings/tokens in `rules/AGENTS.md` (`"Brand-First Gate"`, `"Storyboard-Before-Render Gate"`, `"Smoke-Test First"`, `"Timestamped Feedback"`, `"No Raw Binary Dumps"`, etc.) and each `SKILL.md`.
- `tests/test_phase5.js` (L396–409): asserts `"Script -> Voiceover -> Storyboard -> Smoke Test -> Render"`, `"vct_script"`, `"vct_voiceover"` in `rules/AGENTS.md`, and checks that `README.md` / `CHANGELOG.md` stay free of internal symbol names.
- `tests/test_script.js` (L387–445): asserts `normalizeTargetAudience` throwing `TypeError` on unknown audiences, `detectAudienceJargon` matching `"timeline"` and `"api"`, `detectTelegraphicPhrasing` matching `"Match viewer tone clean"`, and `lintScriptQuality` warning on `zero_contractions`.

---

## Recommended Next Steps

1. **Refactor `rules/AGENTS.md` and all 6 `skills/*/SKILL.md` files** to establish user-override priority, remove duplicated gates, eliminate internal code leaks, support arbitrary languages/audiences, separate spoken prose grammar from UI label formatting, and rewrite prohibitions into constructive defaults.
2. **Update `lib/script-linter.js`, `lib/script.js`, and `lib/research.js`** to support freeform `targetAudience` values alongside starter profiles, add a `language` field + `Intl.Segmenter` multilingual timing/sentence logic, gate English-only lint rules to English, remove false-positive everyday words (`timeline`, `inline`, `renders`) and `TELEGRAPHIC_CLIP_RE` false-positives, and replace the hardcoded 25-word sentence rule.
3. **Remove restrictive code/preset defaults** in `lib/preflight.js` (replace automatic `59s` `9:16` error with configurable `brand.maxDurationSec` or advisory warning), `lib/router.js` (`selectBrandTemplate` priority), `presets/brand-templates/shorts-vertical.json` (`under 8 words`), `lib/voiceover-helpers.js` (pass `language` to Whisper), and `tools/node/contact_sheet.mjs` (code-point-safe slicing + Unicode font fallback).
4. **Update `tests/test_hooks.js`, `tests/test_phase5.js`, `tests/test_script.js`, and `tests/test_research_format.js`** to verify multilingual scripts, custom audiences, non-blocking `9:16` durations, and updated rule/skill contracts, plus update `README.md` / `CHANGELOG.md` per repository documentation rules.
