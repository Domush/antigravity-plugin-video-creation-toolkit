# Plan: Canvas JPEG Capture Optimization & SDK Exports

**Date:** 2026-12-13

## Goal
Accelerate deterministic Chromium frame capture in `tools/node/canvas_render.mjs` and expose workspace/storyboard storage helpers via `lib/index.js`.

## Steps
1. Default `canvas_render.mjs` pipe frame capture to JPEG (`quality: 94`, `optimizeForSpeed: true`, `-vcodec mjpeg`) while sampling PNG `assertNonBlankPng` on `qaSampleFrames`.
2. Export `VctStore` and `saveStoryboardShots` from `lib/index.js`.
3. Update version metadata (`0.4.3`), `CHANGELOG.md`, and `README.md`, then verify with `npm test`.
