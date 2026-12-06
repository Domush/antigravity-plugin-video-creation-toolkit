# Script Authoring & Audio8_TTS Voiceover Audit Review

**Date:** 2026-12-06  
**Plan Reference:** [2026-12-06_script-and-voiceover.md](file:///c:/GitHub/antigravity-plugin-video-creation-toolkit/.artifacts/2026-12-06_script-and-voiceover.md)  
**Scope:** Phases 1–5 implementation files (`lib/config.js`, `lib/store-schema.js`, `lib/store-scripts.js`, `lib/store.js`, `lib/presets.js`, `lib/brand-templates.js`, `lib/tools-brand.js`, `presets/brand-templates/*.json`, `lib/research.js`, `lib/tools-research.js`, `lib/script.js`, `lib/tools-script.js`, `lib/tools-media.js`, `lib/tool-schemas-script.js`, `lib/tool-schemas.js`, `lib/format-script.js`, `lib/format.js`, `lib/tools.js`, `tools/python/requirements.txt`, `tools/python/audio8_infer.py`, `tools/python/audio8_server.py`, `lib/tts-daemon.js`, `lib/mcp-server.js`, `lib/media-audio.js`, `lib/media.js`, `lib/voiceover-helpers.js`, `lib/tools-voiceover.js`, `lib/render-voiceover.js`, `lib/render-adapters.js`, `lib/tools-pipeline.js`, `hooks/pre-tool-use.js`, `lib/doctor-bins.js`, `lib/doctor.js`, `lib/studio-media.js`, `lib/studio-script.js`, `lib/studio-state.js`, `sidecars/studio/*`, `skills/*`, `rules/AGENTS.md`, `README.md`, `CHANGELOG.md`, `package.json`) and test suites (`tests/test_script.js`, `tests/test_tts_daemon.js`, `tests/test_voiceover.js`, `tests/test_phase5.js`, `tests/test_sidecar.js`, `tests/test_config.js`).

---

## Stage 2 Audit & Re-Audit Findings and Verified Resolutions

1. **`DEF-01` [P0] (`package.json:39`) — Missing `tests/test_voiceover.js` from `scripts.test`:**
   - **Finding:** `tests/test_voiceover.js` (and newly added Phase 2/3 test suites) were not registered in `package.json` `scripts.test`.
   - **Resolution & Verification:** Registered `tests/test_voiceover.js`, `tests/test_script.js`, and `tests/test_tts_daemon.js` in `package.json` `scripts.test`, and verified valid JSON (`node -e "JSON.parse(...)"`) and `< 500` lines (`69` lines).

2. **`DEF-02` [P0] (`tools/python/audio8_server.py:68-73, 97-98, 343-344`) — Silent Exception Swallowing:**
   - **Finding:** Three bare `except ...: pass` blocks suppressed errors in `LocalTtsHttpServer.request_shutdown._stop()`, `Audio8RequestHandler._send_json()`, and `main()` signal handler registration.
   - **Resolution & Verification:** Removed all three silent `pass` blocks and replaced them with explicit `sys.stderr` logging (`flush=True`) and a `threading.main_thread()` guard for signal registration.

3. **`DEF-03` [P0] (`lib/tools-voiceover.js:121-151`) — Segment Cache Path vs. ID Collision on Segment Insert/Reorder:**
   - **Finding:** Segment cache filenames could collide or mismatch when segments were inserted or reordered.
   - **Resolution & Verification:** Added `buildSegmentWavFilename(segId)` in `lib/voiceover-helpers.js` keyed by sanitized `seg.id` with a `usedWavNames` collision guard, and verified `prevSeg?.audioPath === segWavPath` in both `synthesize` cache-hit and `synthesize_segment` sibling checks.
   - **Follow-up Re-Audit Findings:**
     - **`DEF-03A` [P0] (`lib/studio-script.js:109, 113`):** Index-based `legacyFallbackRel` (`seg_XX.wav`) was retained, violating `AGENTS.md` `ZERO LEGACY CODE`. **Resolved & Verified:** Removed `legacyFallbackRel` so `audioUrl` resolves strictly via `seg?.audioPath` or ID-keyed `buildSegmentWavFilename(segId)`.
     - **`DEF-03B` [P0] (`lib/studio-script.js:103, 126, 134`):** Index-based `voSegByIndex` fallback was retained. **Resolved & Verified:** Removed `voSegByIndex` so matching uses strictly `voSegById.get(segId) || null`, verified by regression coverage in `tests/test_phase5.js`.

4. **`DEF-04` [P1] (`lib/tool-schemas.js:233-252`) — `segmentId` Omitted from `vct_storyboard` JSON Schema:**
   - **Finding:** `vct_storyboard.inputSchema.properties.shots.items.properties` did not declare `segmentId`.
   - **Resolution & Verification:** Added `segmentId: { type: "string" }` at `lib/tool-schemas.js:242`.

5. **`DEF-05` [P1] (`lib/tools-voiceover.js:61-64`, `tools/python/audio8_infer.py:170`) — Setup Input Validation & Parameter Name Consistency:**
   - **Finding:** `vct_voiceover` `action: "setup"` lacked fail-fast validation on setup parameters, and `format_setup_instructions` used inconsistent parameter naming.
   - **Resolution & Verification:** Added `resolveModelAndRuntime()` in `lib/voiceover-helpers.js` enforcing fail-fast `TypeError` validation on `modelVariant`, `runtime`, `repoDir`, and `cacheDir` in `vct_voiceover` `action: "setup"`, and updated `format_setup_instructions` in `tools/python/audio8_infer.py:170` to reference `modelVariant`.

6. **`DEF-06` [P1] (`lib/config.js:255-260`) — `ttsIdleTimeoutMs: 0` Silently Ignored:**
   - **Finding:** `ttsIdleTimeoutMs: 0` was rejected/ignored by positive-integer validation instead of disabling idle auto-shutdown.
   - **Resolution & Verification:** Switched `ttsIdleTimeoutMs` validation to `parseNonNegativeInt` in `lib/config.js` so `0` disables idle auto-shutdown end-to-end.

---

## Stage 3b Test Audit Result

- **`VERDICT: PASS`** across `lib/studio-script.js`, `tests/test_script.js`, `tests/test_tts_daemon.js`, `tests/test_voiceover.js`, and `tests/test_phase5.js`:
  - **0 blockers**.
  - **2 informational notes:** `tests/test_tts_daemon.js` at `486/500` lines, and `readCaptionsPreview` early return on broken symlinks.

---

## Recommended Next Steps

1. Execute final Stage 4 QA (`npm test`, syntax/static audit-gate checks, Studio and Python daemon checks) with outputs logged under `Logs/`.
2. Run an optional live local smoke test on Windows with `Audio8_TTS` (`0.1b` and `0.6b`) using `vct_voiceover({ action: "setup" })`.
