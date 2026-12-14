---
name: brand-griller
description: Interactive brand design system interviewer and 1-3 reference video style cloner using ask_question and vct_brand. Produces .vct/brand-design-system.json and .vct/BRAND.md. Use whenever a workspace lacks a brand system or when starting a new visual identity.
---

# Brand Griller (`brand-griller`)

Lock a deterministic visual and audio design system before choosing colors, fonts, captions, or motion templates.

## Workflow Decision Tree

1. **Check Existing Brand System First:**
   - Call `vct_brand(action: "get")`.
   - If `configured: true`, summarize the active palette, fonts, resolution, FPS, and caption rules, and confirm whether to reuse or update it.
   - If `configured: false`, inspect starter templates via `vct_brand(action: "template_list")` (`neutral`, `creator`, `tech-promo`, `documentary`, `shorts-vertical`) and ask the user how they want to establish the brand.

2. **Path A — Style Cloning from 1–3 Reference Videos:**
   If the user provides 1–3 local clips or URLs to match:
   ```json
   {
     "action": "clone_style",
     "referenceVideos": ["ref1.mp4", "https://youtu.be/..."],
     "activeEngine": "hyperframes"
   }
   ```
   - `clone_style` probes resolution, FPS, aspect ratio, dominant palette, shot cadence (`cutsPerMinute`, `avgShotSeconds`), and mean dialogue loudness into `.vct/brand-design-system.json` and `.vct/BRAND.md` (pass `async: true` for remote URLs and poll via `vct_status`).
   - Review the extracted tokens with the user and apply any font/caption overrides via `vct_brand(action: "set", config: { ... })`.

3. **Path B — Interactive 2-Round `ask_question` Brand Interview (Visual/Audio-First):**
   When building a brand from scratch, pair creative choices with concrete **visual/audio previews** (render temporary swatch/typography/caption comparison cards under `.vct/previews/*.html` or `.vct/media-review.json` in the Studio sidebar alongside `ask_question`—never ask abstract text-only design questions) across **two focused rounds**:
   - **Round 1 — Target Audience, Format, Aesthetic, Script Tone & Engine:**
     - **Target Audience (`targetAudience`):** Always confirm with `ask_question` before finalizing brand/script tone (default: `end-users`):
       - `(Recommended) End-Users` (`"end-users"`) — Clear, everyday language written for first-time viewers with complete sentences and minimal technical or production jargon.
       - `General Public` (`"general-public"`) — Broad everyday viewers; zero technical jargon or acronyms, relatable analogies.
       - `Technical` (`"technical"`) — Practical practitioners and builders comfortable with workflows and standard engineering terms.
       - `Experts` (`"experts"`) — Specialist audience welcoming deep internals, architecture trade-offs, and technical precision.
     - Target aspect ratio & frame rate (`16:9 @ 30fps`, `16:9 @ 60fps`, `9:16 @ 30/60fps`, `1:1` / `4:5`).
     - Base template & tone (`creator`, `tech-promo`, `documentary`, `shorts-vertical`, `dev-technical`, `neutral`).
     - Primary visual medium (talking-head + overlays, SaaS UI promo, hand-painted 2D, 3D/CGI, or retro pixel VFX).
     - Script direction (`script`): `tone` (`conversational`, `authoritative`, `energetic`, `documentary`), `style` (`storytelling`, `direct-tutorial`, `listicle`, `problem-agitate-solve`), `detailLevel` (`concise`, `balanced`, `deep-dive`), `targetAudience`, `targetWpm` (`60–300`, default `150`), `hookStyle`, custom `instructions`, and `forbiddenPhrases` (keep anti-slop buzzword bans active unless the user overrides them).
   - **Round 2 — Typography, Palette, Captions, Pacing & Voiceover:**
     - Color mood & hex overrides (matte dark editorial, warm 35mm documentary, high-contrast studio light, or technical telemetry—avoid generic neon gradients) or keep template defaults.
     - Caption treatment & safe zones (clean safe-zone editorial pills, minimal subtitles, or none—avoid bouncing rainbow captions; always lock `safeZones` for `9:16` Shorts/Reels).
     - Editing pace & audio target (tight cuts `2.5–3.5s`, measured documentary `5–9s`, emphasis zoom on/off, target loudness `-16 LUFS` long-form / `-14 LUFS` Shorts).
     - Voiceover profile (`voiceover`): keep `speed: 1.0` to avoid time-stretch artifacts, set GGUF quantization (`auto` / `q8_0` / `bf16`), backend (`auto` / `vulkan` / `cpu` / `metal`), `targetLufs`, `autoTranscribe`, and optional zero-shot voice cloning (Higgs Audio v3 derives voice identity from paired `.wav` `referenceAudio` + verbatim `referenceText`; `voiceName` is a descriptive label only).

4. **Persist Brand Artifacts:**
   - Save via `vct_brand(action: "init", templateId: "...", config: { ... }, activeEngine: "...")` (or `action: "set"` for incremental updates).
   - Verify `.vct/brand-design-system.json` and `.vct/BRAND.md` exist and report a concise summary of locked tokens.
