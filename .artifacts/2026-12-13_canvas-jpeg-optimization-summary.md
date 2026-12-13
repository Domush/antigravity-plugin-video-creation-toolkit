# Implementation Summary: Canvas JPEG Capture Optimization & SDK Exports

**Date:** 2026-12-13

## Modified Files
- `tools/node/canvas_render.mjs`: Switched default pipe capture format to JPEG (`quality: 94`, `optimizeForSpeed: true`, `-vcodec mjpeg`), removed unused `Network.enable`, and restricted PNG blank-frame assertions to `qaSampleFrames`.
- `lib/index.js`: Exported `VctStore` and `saveStoryboardShots`.
- `package.json`, `plugin.json`: Bumped version to `0.4.3`.
- `CHANGELOG.md`, `README.md`: Documented `0.4.3` rendering speed and SDK export updates.

## Verification
- Verified full VCT test suite (`npm test`) passes with zero failures.
