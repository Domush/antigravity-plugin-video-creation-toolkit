# Plan: Target Audience Selection & Plain-Language Adaptation in VCT

- **Date:** 2026-12-13
- **Target Version:** `1.1.0`
- **Repository:** `C:\GitHub\antigravity-plugin-video-creation-toolkit`

## 1. Goal
Promote plain-English, audience-calibrated scripting and on-screen visual copy across the entire Video Creation Toolkit (`vct`) so every video matches the viewer's technical level:
- Prompts users to choose their target audience during onboarding (`brand-griller`, `vct_brand`, `vct_script`) from four structured tiers:
  1. **General Public** (`general-public`) — everyday relatable language, zero technical jargon or acronyms
  2. **End-Users** (`end-users`, **DEFAULT**) — clear everyday language focused on practical benefits with very limited technical jargon
  3. **Technical** (`technical`) — practical practitioner/builder language comfortable with workflows and standard engineering terms
  4. **Experts** (`experts`) — deep specialist terminology, internals, and quantitative trade-offs

## 2. Implementation Steps
1. **Audience Registry & Linting (`lib/script-linter.js`, `lib/research.js`, `lib/index.js`):**
   - Define `TARGET_AUDIENCES`, `DEFAULT_TARGET_AUDIENCE = "end-users"`, `AUDIENCE_PROFILES`, `normalizeTargetAudience`, and `detectAudienceJargon`.
   - Extend `lintScriptQuality` and `analyzeScript` to accept `{ targetAudience }` (default `"end-users"`), flagging excessive technical jargon/acronyms when targeting `general-public` or `end-users` while permitting appropriate depth for `technical` and `experts`.
   - Export helpers cleanly from `lib/index.js` and `lib/script.js`.
2. **Brand Schema, Validation, Templates & Markdown (`lib/brand-templates.js`, `presets/brand-templates/*.json`):**
   - Normalize and validate `brand.script.targetAudience` fail-fast against the 4 canonical audience tiers, defaulting to `"end-users"` when absent.
   - Update all 6 starter brand templates (`creator`, `neutral`, `shorts-vertical`, `documentary`, `tech-promo`, `dev-technical`) to explicit canonical `targetAudience` tiers and audience-matched instructions.
   - Surface `targetAudience` clearly in `renderBrandMarkdown`.
3. **MCP Tool Schemas, Handlers, Formatting & Studio Sidebar (`lib/tool-schemas.js`, `lib/tool-schemas-script.js`, `lib/tools-brand.js`, `lib/tools-script.js`, `lib/tools-research.js`, `lib/script.js`, `lib/format.js`, `lib/format-script.js`, `lib/studio-script.js`, `sidecars/studio/overview-view.js`, `sidecars/studio/script-view.js`):**
   - Expose `targetAudience` (`general-public | end-users | technical | experts`, default `end-users`) on `vct_brand`, `vct_script`, and `vct_research` (`script_check`), returning active audience profiles/guidance on `get`.
   - Persist `targetAudience` onto `scriptDoc`, `.vct/SCRIPT.md`, Studio `Brand & Identity` grid, and `Script` header.
4. **Skills, Production Rules & Docs (`rules/AGENTS.md`, `skills/brand-griller/SKILL.md`, `skills/video-creation-toolkit/SKILL.md`, `skills/yt-research/SKILL.md`, `README.md`, `CHANGELOG.md`, `package.json`, `plugin.json`):**
   - Update `rules/AGENTS.md` and `brand-griller` to explicitly ask users via `ask_question` for `Target Audience` (`End-Users (Default)`, `General Public`, `Technical`, or `Experts`) before authoring scripts or visual copy when not yet configured.
   - Bump `package.json` & `plugin.json` to `1.1.0` and document the feature in `README.md` and `CHANGELOG.md`.
5. **Tests & Verification (`tests/test_script.js`, `tests/test_tools.js`, `tests/test_vct_alignment_and_studio_actions.js`, full `npm test`):**
   - Add unit and tool-level coverage for default `end-users`, normalization/fail-fast invalid audience rejection, `vct_brand` / `vct_script` / `vct_research` flows, and audience-calibrated jargon warnings.
   - Run full VCT test suite writing log output to `Logs/npm-test.log`, and sync installed plugin copy if present.

## 3. Edge Cases & Constraints
- Normalize case/spaces cleanly (`"General public"` -> `"general-public"`, `"end users"` -> `"end-users"`) while rejecting arbitrary non-tier strings with `TypeError`.
- Keep modified source files concise and well under VCT's modular boundaries; capture full test output in `Logs/`.
