---
name: brand-griller
description: Interactive brand design system interviewer and 1-3 reference video style cloner using ask_question and vct_brand. Produces .vct/brand-design-system.json and .vct/BRAND.md. Use whenever a workspace lacks a brand system or when starting a new visual identity.
---

# Brand Griller (`brand-griller`)

Establish a tailored visual, editorial, and audio design system that reflects the user's audience, language, and creative goals.

## Workflow Decision Tree

1. **Check Existing Brand System First:**
   - Call `vct_brand(action: "get")`.
   - If `configured: true`, summarize the active palette, fonts, resolution, FPS, language, audience, and caption rules, and confirm whether to reuse or update them.
   - If `configured: false` and the user already gave explicit brand/style choices, initialize directly with `vct_brand(action: "init" | "set")`; otherwise inspect starter templates via `vct_brand(action: "template_list")` (`neutral`, `creator`, `tech-promo`, `documentary`, `shorts-vertical`, `dev-technical`) and run Path A or Path B below.

2. **Path A — Style Cloning from 1–3 Reference Videos:**
   If the user provides 1–3 local clips or URLs to match:
   ```json
   {
     "action": "clone_style",
     "referenceVideos": ["ref1.mp4", "https://youtu.be/..."],
     "activeEngine": "hyperframes"
   }
   ```
   - `clone_style` probes resolution, FPS, aspect ratio, dominant palette, shot cadence (`cutsPerMinute`, `avgShotSeconds`), and mean dialogue loudness into `.vct/brand-design-system.json` and `.vct/BRAND.md`.
   - Review the extracted tokens with the user and apply any audience, language, font, or caption adjustments via `vct_brand(action: "set", config: { ... })`.

3. **Path B — Interactive 2-Round `ask_question` Brand Interview:**
   Pair creative options with concrete visual or audio preview cards (`.vct/previews/*.html` or `.vct/media-review.json`) alongside `ask_question`:
   - **Round 1 — Audience, Language, Format, Aesthetic & Script Direction:**
     - **Target Audience (`targetAudience`):** Confirm who the video is for—pick a starter profile or accept any custom audience description from the user:
       - `(Recommended) End-Users` (`"end-users"`) — Clear, approachable everyday language for viewers new to the topic or product.
       - `General Public` (`"general-public"`) — Broad everyday viewers; relatable explanations without insider jargon or undefined acronyms.
       - `Technical` (`"technical"`) — Practitioners and builders comfortable with domain workflows and standard terminology.
       - `Experts` (`"experts"`) — Specialist audience welcoming deep internals, trade-offs, and domain precision.
       - *Custom:* Any user-specified group (for example, `"high school biology students"`, `"executive stakeholders"`, `"gaming community"`).
     - **Language (`script.language`):** Confirm the video's spoken and on-screen language (ISO/BCP-47 code such as `"en"`, `"es"`, `"fr"`, `"ja"`, `"zh"`, `"ar"`, `"hi"`).
     - **Format & Duration:** Aspect ratio and frame rate (`16:9`, `9:16`, `1:1`, `4:5` at `24`/`30`/`60 fps`), plus an optional `maxDurationSec` only when the user wants a duration cap.
     - **Base Template & Visual Medium:** Starter template (`creator`, `tech-promo`, `documentary`, `shorts-vertical`, `dev-technical`, `neutral`) and primary medium (talking-head, UI promo, 2D illustration, 3D/CGI, or stylized VFX).
     - **Script Direction (`script`):** `tone`, `style`, `detailLevel` (`concise`, `balanced`, `deep-dive`), `targetWpm` (`60–300`, default `150`), `hookStyle`, custom `instructions`, and `forbiddenPhrases`.
   - **Round 2 — Palette, Typography, Captions, Pacing & Voiceover:**
     - **Palette & Typography:** Apply the user's requested look or offer clean template palettes and font pairings (heading, body, mono/UI).
     - **Captions & Safe Zones:** Select caption placement, word grouping, or caption-free visuals, locking `safeZones` for vertical `9:16` layouts when overlays or captions are enabled.
     - **Editing Pace & Audio Mix:** Set shot cadence (`maxShotSeconds`, `cutOnSilenceMs`, `zoomOnEmphasis`) and target loudness (`-16 LUFS` long-form / `-14 LUFS` short-form by default, or user-specified).
     - **Voiceover Profile (`voiceover`):** Default `speed` to `1.0` (adjustable `[0.5, 2.0]` if requested), choose GGUF quantization (`auto` / `q8_0` / `bf16`), backend (`auto` / `vulkan` / `cpu` / `metal`), `targetLufs`, `autoTranscribe`, and optional zero-shot voice cloning (`referenceAudio` `.wav` paired with verbatim `referenceText`, plus optional descriptive `voiceName`).

4. **Persist Brand Artifacts:**
   - Save via `vct_brand(action: "init", templateId: "...", config: { ... }, activeEngine: "...")` (or `action: "set"` for updates).
   - Verify `.vct/brand-design-system.json` and `.vct/BRAND.md` exist and present a concise summary of the locked settings.
   - When targeting HyperFrames, optionally export live-editable composition variables and a starter `index.html` scaffold via `vct_brand(action: "export_hyperframes", outPath: "index.html")`.
