# README Merge & Website v4.0.0 Update Summary

**Date:** 2026-12-27
**Branches Touched:** `main` (merge commit `492fec8`), `gh-pages` (website v4.0.0 update)

## 1. Remote README Screenshot Merge (`main`)
- Fetched `origin/main` and merged incoming commits `9548208` and `f83def0` cleanly into local `main` via `ort` merge strategy (`492fec8`), updating 4 screenshot embeds in `README.md` with zero conflicts.

## 2. Website Update (`gh-pages` → `v4.0.0`)
Because the last official npm release was `v2.1.0` and the last website update was `v3.1.0`, the site received both a full `v4.0.0` data/copy refresh and dedicated **What's New in 4.0** experiences:

### New Files
- `src/data/whatsNew.js` — Headline metrics (`19 → 10`, `7` async workers, `5 + 13` offline themes & frames, `3.0 → 4.0` jump), 7-node release journey (`v2.1.0` → `v4.0.0`), complete 10-tool consolidation matrix, 10 filterable feature pillars, and 4-step upgrade checklist.
- `src/components/WhatsNewSection.jsx` — Prominent homepage **What's New in v4.0.0** section with headline metrics, release leap strip, 6 spotlight cards, and CTA to the full guide.
- `src/components/WhatsNewView.jsx` — Dedicated `#whats-new` page featuring scope filters (`Everything Since v2.1.0`, `New Since v3.1.0 (3.2–4.0)`, `Breaking in v4.0`), interactive `19 → 10` consolidation table (`All 10 Tools`, `Consolidated Hubs`, `7 Async Workers`), live showcase of all 5 built-in offline themes (`New` badges on the 3 v3.4 additions), and copy-ready upgrade checklist.

### Updated Files
- `src/utils/changelog.js` — Added `breaking` bucket support (`### Breaking Changes`) and fixed rich bullet parsing for both `**Title:** desc` and `**Title**: desc`.
- `src/data/liveFallback.json` — Regenerated via `scripts/sync-main-meta.mjs` from `main` (`v4.0.0`, 23 releases, 9 breaking entries parsed cleanly).
- `src/data/axes.js` — Added the 3 new built-in offline themes (`editorial-midnight`, `warm-paper`, `terminal-slate`) for 5 total built-in themes; updated `vct_beat_sync` reference to `vct_audio(action: "beat_sync")`.
- `src/data/tools.js` — Rewrote to match exact `v4.0.0` schemas in `lib/tool-schemas.js` (10 consolidated tools, 7 async-capable, 9 series-scoped, legacy `replaces` metadata).
- `src/data/siteContent.js`, `src/data/engines.js`, `src/data/workflows.js`, `src/data/seriesMock.js`, `src/components/studio/studioMockData.js` — Updated version, metrics, pipeline stages, gates, FAQ, workflows, and mocks to `v4.0.0` and consolidated tool names.
- `src/App.jsx` — Added `#whats-new` hash routing, `WhatsNewSection` on Home, and `React.lazy` + `Suspense` code-splitting for `ChangelogView` and `WhatsNewView` (eliminating the >500 kB Vite chunk warning).
- `src/components/Navbar.jsx`, `src/components/Footer.jsx` — Added **4.0 New** / **What's New 4.0** navigation links (desktop, mobile, and footer).
- `src/components/ChangelogView.jsx` — Added rose **Breaking** bucket badge/filter pill, updated release highlight banners (`v4.0.0`, `v3.4.0`, `v3.3.0`, `v3.0–3.1`), and added a **What's New in 4.0** link.
- `src/components/HeroSection.jsx`, `src/components/FiveAxisSection.jsx`, `src/components/McpToolsSection.jsx`, `src/components/RouterPlayground.jsx`, `src/components/StudioPreviewSection.jsx`, `src/components/WorkflowWalkthroughSection.jsx`, `src/components/InstallAndFaqSection.jsx` — Updated copy, metrics (`10` tools, `13 + 5` themes & frames), `replaces` search matching, and `v4.0.0` tool names.
- `index.html`, `package.json` — Updated title, meta/OG/Twitter tags, and website package version to `4.0.0`.

## 3. Verification
- **Main test suite:** `npm test` on `main` passed **370/370** (`0` fail, `0` skipped, `13.4s`); full log written to `Logs/npm-test.log`.
- **Sync script:** `scripts/sync-main-meta.mjs` → `v4.0.0 (23 releases)`, `breaking: 9` on `v4.0.0`.
- **Production build:** `npm run build` exited `0` with **zero warnings** (`index` 476.20 kB, `WhatsNewView` 18.61 kB, `ChangelogView` 8.90 kB).
- **Browser visual QA:** Verified at `1280×800` across Home, `#whats-new` (Dark & Light modes), `#changelog` (including `breaking` filter and `v3.4.0` rich bullet formatting), and `MCP Tools` with **zero console errors**.
- **Post-QA polish:** Removed `truncate` on the homepage release leap strip subtitles (`leading-tight`) and changed Step 01 upgrade command wrapping to `break-all` to prevent horizontal scrollbars; re-ran `npm run build` cleanly.
