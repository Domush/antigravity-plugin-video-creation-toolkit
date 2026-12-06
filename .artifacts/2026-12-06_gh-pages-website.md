# Orphan `gh-pages` Branch Website Implementation Plan

**Date:** 2026-12-06  
**Repository:** `antigravity-plugin-video-creation-toolkit`  
**Branch:** `gh-pages` (orphan, isolated worktree during authoring)  
**Reference:** `C:\GitHub\antigravity-plugin-context-mode` (`gh-pages` branch)

---

## 1. Goal & Architecture

Create a standalone **Vite + React 18 + Tailwind CSS 3 + Lucide React** landing, interactive playground, and documentation SPA on an orphan `gh-pages` branch, deployed via GitHub Actions (`.github/workflows/deploy.yml`).

### Modular Structure (Strictly Under 500-Line Source Ceiling)
- `.github/workflows/deploy.yml`: GitHub Pages Vite build & artifact deploy workflow (Node 20, `npm ci`, `npm run build`, `actions/configure-pages@v5`, `actions/upload-pages-artifact@v3`, `actions/deploy-pages@v4`).
- `.gitignore`, `.nojekyll`, `package.json`, `postcss.config.js`, `tailwind.config.js`, `vite.config.js` (`base: './'`).
- `index.html`: Dark-mode root (`class="dark"`), `Inter` + `JetBrains Mono` Google Fonts, full SEO/Open Graph/Twitter metadata, relative favicon links (`./favicon.svg`, `./favicon-32x32.png`, `./apple-touch-icon.png`).
- `public/`: `favicon.svg` (Video Creation Toolkit icon), `favicon-32x32.png` (32x32), `apple-touch-icon.png` (180x180), and `og-image.png` (1200x630 Open Graph banner), generated cleanly without external paid assets.
- `src/data/`:
  - `engines.js`: 6 rendering engines + PixelFX (`hyperframes`, `remotion`, `p5`, `threejs`, `blender`, `ffmpeg`), routing matrix, fallback logic, and curated style/shot presets mirroring `lib/router.js` & `presets/`.
  - `tools.js`: All 12 `vct_*` MCP tools (`vct_doctor`, `vct_brand`, `vct_learn`, `vct_probe`, `vct_research`, `vct_transcribe`, `vct_beat_sync`, `vct_route`, `vct_storyboard`, `vct_render`, `vct_qa`, `vct_status`) with exact parameter schemas and JSON examples.
  - `siteContent.js`: 6-stage pipeline steps, problem-vs-solution comparison, 6 skills, 3 lifecycle hooks, FAQ items, and bundled changelog fallback (synced with `CHANGELOG.md` `v0.1.0`).
- `src/components/` (all < 500 lines):
  - `Navbar.jsx` (sticky glassmorphic header + mobile drawer)
  - `HeroSection.jsx` (value prop, live npm version badge, `npx` install copy bar, primary CTAs)
  - `StudioPreviewSection.jsx` (interactive live-styled Sidecar Studio Aux Pane mockup reflecting real runtime pills, brand tokens, storyboard contact sheet, and render queue)
  - `RouterPlayground.jsx` (interactive Engine & Preset Router simulator: pick content type, aesthetic, aspect ratio, and available runtimes -> live engine recommendation, fallback notice, matched presets, and pipeline steps)
  - `PipelineAndSkillsSection.jsx` (6-stage pipeline + Problem vs Solution + 6 skills + 3 lifecycle hooks + 5 production gates)
  - `McpToolsSection.jsx` (interactive 12-tool master-detail schema & payload explorer with copy-code button)
  - `InstallAndFaqSection.jsx` (`npx`/`git` + Windows/Unix install tabs + FAQ accordion)
  - `ChangelogView.jsx` (hash-routed `#changelog` view with live npm/GitHub hydration + bundled fallback, search, and type filter)
  - `Footer.jsx`
- `src/App.jsx` & `src/main.jsx` & `src/index.css`.

---

## 2. Verification Strategy

1. **Adversarial Audit (`@team-auditor`):** Inspect all files on the `gh-pages` worktree for zero stubs/broken links, 500-line ceiling compliance, zero XSS (`dangerouslySetInnerHTML`), SEO/OG completeness, and exact parity with our `v0.1.0` capabilities/tool schemas.
2. **Build & Render QA (`@team-qa`):** Run `npm install`, `npm run build` (`vite build`), verify `dist/` bundle integrity (non-empty `index.html`, JS/CSS assets, `favicon.svg`, `favicon-32x32.png`, `apple-touch-icon.png`, `og-image.png`), run `npm run preview` smoke check or headless check if available, and run static audit gate across all `src/*.js*` files.
3. **Orphan Branch Commit & Worktree Cleanup:** Commit cleanly to `gh-pages` (verifying `git rev-list --count gh-pages === 1` and zero `node_modules/`/`dist/` tracked in git), remove the temporary worktree, and verify `main` remains clean.
