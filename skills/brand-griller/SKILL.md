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
   - **Round 1 — Format, Aesthetic, Script Tone & Engine:**
     - Target aspect ratio & frame rate (`16:9 @ 30fps`, `16:9 @ 60fps`, `9:16 @ 30/60fps`, `1:1` / `4:5`).
     - Base template & tone (`creator`, `tech-promo`, `documentary`, `shorts-vertical`, `neutral`).
     - Primary visual medium (talking-head + overlays, SaaS UI promo, hand-painted 2D, 3D/CGI, or retro pixel VFX).
     - Script direction (`script`): `tone` (`conversational`, `authoritative`, `energetic`, `documentary`), `style` (`storytelling`, `direct-tutorial`, `listicle`, `problem-agitate-solve`), `detailLevel` (`concise`, `balanced`, `deep-dive`), `targetAudience`, `targetWpm` (`60–300`, default `150`), `hookStyle`, custom `instructions`, and `forbiddenPhrases`.
   - **Round 2 — Typography, Palette, Captions, Pacing & Voiceover:**
     - Color mood & hex overrides (dark/high-contrast, warm editorial, neon telemetry, clean light SaaS) or keep template defaults.
     - Caption treatment (bold bottom-third highlight, minimal clean subtitles, kinetic word-by-word, or none).
     - Editing pace & audio target (tight fast cuts `<= 3s`, measured documentary `5–8s`, emphasis zoom on/off, target dialogue loudness `-16 dB` / `-14 dB`).
     - Voiceover profile (`voiceover`): GGUF quantization (`auto` selects `bf16` or `q8_0` from VRAM/RAM, or explicit `q8_0` / `bf16`), backend (`auto`, `vulkan`, `cpu`, `metal`), target loudness (`targetLufs`, default `-16`), automatic Whisper caption alignment (`autoTranscribe`), and optional zero-shot voice cloning (paired workspace `.wav` `referenceAudio` + verbatim `referenceText` transcript).

4. **Persist Brand Artifacts:**
   - Save via `vct_brand(action: "init", templateId: "...", config: { ... }, activeEngine: "...")` (or `action: "set"` for incremental updates).
   - Verify `.vct/brand-design-system.json` and `.vct/BRAND.md` exist and report a concise summary of locked tokens.
