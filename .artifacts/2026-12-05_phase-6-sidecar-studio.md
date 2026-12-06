# Phase 6 Implementation Plan — Sidecar Studio Aux Pane UI

**Date:** 2026-12-05  
**Plugin ID:** `video-creation-toolkit` (`antigravity-plugin-video-creation-toolkit`)  
**MCP Server Key:** `mcpServers.vct` (`vct_*` tools)  
**Scope:** Phase 6 (`sidecars/studio/sidecar.json`, `sidecars/studio/server.mjs`, `sidecars/studio/index.html`, `tests/test_sidecar.js`, packaging, and documentation updates).

---

## 1. Goal & Architecture

Provide a live visual companion in Antigravity's auxiliary pane (`SIDECAR_UI_ENTRYPOINT_AUX_PANE`) following `antigravity-plugin-context-mode/sidecars/dashboard/`, backed by `.vct/` workspace state, SQLite (`VctStore`), and `lib/doctor.js`.

### Deliverables
1. **Sidecar Manifest (`sidecars/studio/sidecar.json`):**
   - Registers `SIDECAR_UI_ENTRYPOINT_AUX_PANE` matching the exact Antigravity sidecar manifest format used in `domush--context-mode/sidecars/dashboard/sidecar.json`.
2. **Sidecar Backend Server (`sidecars/studio/server.mjs` + optional shared state helper < 500 lines):**
   - Integrates `sidecar_sdk` (or Antigravity sidecar stdio/IPC bridge) with a standalone local HTTP fallback (`127.0.0.1`, ephemeral or configurable port) so it runs cleanly both inside Antigravity and standalone.
   - Exposes clean API endpoints (e.g., `/api/state`, `/api/media`, `/api/doctor/refresh`) returning:
     - **Runtime Health:** Cached/probed status for `ffmpeg`, `ffprobe`, `python`, `whisper`/`faster_whisper`, `librosa`, `yt_dlp`, `hyperframes`, `remotion`, `chrome`/browser, and `blender`.
     - **Brand System & Learned Rules:** Active `.vct/brand-design-system.json` (palette swatches, typography, aspect ratio, caption placement, pacing, target loudness) + project/global learned rules from `VctStore`.
     - **Storyboard, Beat Sync & QA Gallery:** Shot definitions from `.vct/storyboard.json`, beat/onset markers from `.vct/beat_sync/`, generated shot stills/contact sheets, and latest `vct_qa` strip/loudness summaries, serving safe local image files strictly confined to the active workspace `.vct/` (or validated project media root with zero path-traversal vulnerabilities).
     - **Render Queue & History:** Recent `jobs` rows (`vct_render`, `vct_storyboard`, `vct_transcribe`, `vct_beat_sync`, `vct_qa`, `vct_route`) from `VctStore` with status, engine, duration, output paths, and smoke-test vs full-render metadata.
3. **Sidecar Studio UI (`sidecars/studio/index.html` + optional CSS/JS asset or clean single-file HTML):**
   - Crisp, high-contrast dark-slate studio layout with:
     - Runtime Health header pills (green/amber/muted status + exact install hint drawer/tooltip when missing)
     - Brand System card (live color swatches, font pairings, aspect ratio, caption rules, learned rules list)
     - Storyboard & QA Gallery (shot cards, contact sheet & QA strip previews, beat-sync BPM/marker badges)
     - Render Queue & History table (status badges, engine, duration, smoke-test/full indicator, output paths)
     - Safe DOM rendering (`textContent` / `createElement` — zero `innerHTML` XSS with untrusted project strings!) and auto-refresh / manual refresh controls.
4. **Packaging, CLI & Tests:**
   - Update `package.json` `files` (`"sidecars"`) and `lib/cli.js` (`REQUIRED_DIRS` includes `"sidecars"`).
   - Author `tests/test_sidecar.js` testing state aggregation, API HTTP endpoints, path-traversal prevention on `/api/media`, `sidecar.json` & `index.html` structural checks, and clean server start/stop lifecycle.
   - Update `README.md`, `CHANGELOG.md`, and `.artifacts/2026-12-05_video-creation-toolkit-build-plan.md` status header.

---

## 2. Guardrails & Security

- **Zero Path Traversal:** Any media/image serving endpoint must canonicalize paths (`fs.realpathSync` / `path.resolve`), verify containment strictly inside the workspace root / `.vct/` directory, restrict extensions to safe image formats (`.png`, `.jpg`, `.jpeg`, `.webp`), and reject `..` or outside paths with `403`/`400`.
- **Zero XSS:** Never interpolate user/brand/rule/shot strings into `innerHTML` in `index.html`; always construct DOM nodes safely with `textContent`.
- **500-Line Source Ceiling:** Keep `sidecars/studio/server.mjs`, helper modules, and `index.html` cleanly modularized under 500 lines each.
- **CI Determinism:** `tests/test_sidecar.js` uses temp workspaces (`VCT_DB_PATH`), pre-seeded `runtime_cache` / mock `doctorRunner`, and binds `127.0.0.1:0` before closing cleanly in `finally`.
