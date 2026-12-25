# v3.1.0 Design & Phased Implementation Plan — Multi-Video & Series Support

**Date:** 2026-12-25  
**Target Version:** `3.1.0` (uncommitted on `main` for review)  
**Artifact Path:** `.artifacts/2026-12-25_multi-video-series.md`

---

## 1. Goal & Locked Decisions

Extend the Video Creation Toolkit from a single-video `.vct/` workspace into a **multi-series, multi-video production library** with sparse 4-axis profile inheritance, zero-duplication companion cuts, scoped learned rules, concurrent job isolation, and a 3-way Studio brand/scope experience—while migrating existing single-video workspaces atomically with zero legacy aliases or dual-read paths.

| # | Decision Area | Locked Choice |
| :--- | :--- | :--- |
| **1** | **Series hierarchy** | Flat series with optional single-parent `extends: "<parentSeriesId>"` (cycle-checked on load). Every series stores sparse 4-axis overrides (`format`, `theme`, `medium`, `editorial`) over `.vct/profile.json`. Supports both format cuts (`reviews-shorts` extends `reviews`) and distinct styles (`release-overviews`, `update-overviews`). |
| **2** | **On-disk nested layout** | `.vct/series/<seriesId>/videos/<videoId>/` (ungrouped videos live under `default` series). Shared workspace assets remain at root. Reassigning a video across series is an explicit atomic `move` command (blocks on running/queued jobs, moves dir, updates SQLite paths with rollback on failure). |
| **3** | **Per-video overrides** | Optional sparse 4-axis `profileOverrides` inside `video.json`, backed by a 3-way Studio `Brand` scope pill (`Workspace Base` \| `Series: <name>` \| `This Video`) with `Inherited` / `Overridden` badges and one-click `Reset override`. |
| **4** | **Companion cuts ("Spawn Cut")** | First-class `sourceVideoId` lineage link + `sourceMediaRefs` read-only reference to source video footage/transcript (zero duplicated large raw media), optionally copying draft `script.json`/`SCRIPT.md` and `storyboard.json` as independent editable starting points. |
| **5** | **Learned rules scoping** | Add `"series"` scope alongside `"global"` and `"project"` (workspace), merging `Global → Workspace → Parent Series (extends chain) → Series`. |
| **6** | **MCP surface** | Add 1 compact tool `vct_library` (`15` tools total) with `series_list`, `series_get`, `series_create`, `series_update`, `series_archive`, `video_list`, `video_get`, `video_create`, `video_update`, `video_select`, `video_move`, `video_spawn_cut`, `video_archive`, `resolve_profile`. Existing tools accept optional `videoId`/`seriesId` defaulting to `.vct/workspace.json`. |
| **7** | **Atomic migration** | Same-volume `renameSync` move of existing single-video `.vct/` artifacts into `.vct/series/default/videos/default/` + `.vct/workspace.json` + SQLite `series`/`videos`/`video_scripts`/job columns inside a reversible transaction/rollback journal. Leaves `.vct/profile.json` and shared assets untouched at root. Zero legacy aliases or dual-read paths once migrated. |
| **8** | **Version & jobs** | Bump `package.json` and `plugin.json` to `3.1.0`; keep changes uncommitted on `main` for review; tag Activity jobs by `seriesId`/`seriesName`/`videoId`/`videoTitle` with concurrent video job isolation. |

---

## 2. Directory Layout & Effective Profile Resolution Order

### On-Disk Layout

```text
.vct/
├── profile.json                  # Workspace base 4-axis profile (shared)
├── BRAND.md                      # Workspace brand doc (shared)
├── workspace.json                # Active pointer: { schemaVersion, activeSeriesId, activeVideoId, updatedAt }
├── themes/                       # Shared workspace themes
├── cache/                        # Shared cache
├── LEARNED_RULES.md              # Workspace-scoped learned rules
├── vct.db                        # SQLite library, scripts, rules, and job history
└── series/
    └── <seriesId>/
        ├── series.json           # { id, name, description, extends, profileOverrides, archivedAt, createdAt, updatedAt }
        ├── LEARNED_RULES.md      # Optional series-scoped learned rules
        └── videos/
            └── <videoId>/
                ├── video.json            # { id, seriesId, title, status, sourceVideoId, sourceMediaRefs, profileOverrides, archivedAt, createdAt, updatedAt }
                ├── script.json
                ├── SCRIPT.md
                ├── storyboard.json
                ├── media-review.json
                ├── review-notes.json
                ├── renders/
                ├── voiceover/
                ├── logs/
                ├── shots/
                └── qa_frames/
assets/fonts/                     # Shared workspace fonts (unchanged)
```

### Effective Profile Resolution Order & Provenance Map

Effective 4-axis profile (`format`, `theme`, `medium`, `editorial`) is resolved by deep-merging sparse overrides deterministically from lowest to highest precedence:

1. **Workspace Base:** `.vct/profile.json`
2. **Parent Series Chain:** `series.extends` ancestors ordered root → direct parent (cycle-checked on load)
3. **Active Series:** `.vct/series/<seriesId>/series.json` → `profileOverrides`
4. **Active Video:** `.vct/series/<seriesId>/videos/<videoId>/video.json` → `profileOverrides`

`resolve_profile` returns both the merged `effective` object and a leaf-level `provenance` map recording which layer supplied each resolved key:

```json
{
  "effective": { "format": { "aspectRatio": "9:16" }, "theme": { "primaryColor": "#0ea5e9" } },
  "provenance": {
    "format.aspectRatio": { "source": "series", "id": "reviews-shorts", "label": "Series: Reviews Shorts" },
    "theme.primaryColor": { "source": "workspace", "id": "workspace", "label": "Workspace Base" },
    "editorial.targetWpm": { "source": "video", "id": "ep04-short", "label": "This Video" }
  },
  "inheritanceChain": ["workspace", "reviews", "reviews-shorts", "ep04-short"]
}
```

### Learned Rules Resolution Order

`Global → Workspace ("project") → Parent Series (extends chain root → parent) → Series ("series")`.

---

## 3. SQLite Schema Updates & Latent Bug Fix

### New Tables & Columns (`.vct/vct.db`)

- **`series`**
  - `id TEXT PRIMARY KEY`
  - `name TEXT NOT NULL`
  - `description TEXT NOT NULL DEFAULT ''`
  - `extends_series_id TEXT REFERENCES series(id)`
  - `profile_overrides_json TEXT NOT NULL DEFAULT '{}'`
  - `archived_at TEXT`
  - `created_at TEXT NOT NULL`
  - `updated_at TEXT NOT NULL`
- **`videos`**
  - `id TEXT PRIMARY KEY`
  - `series_id TEXT NOT NULL REFERENCES series(id)`
  - `title TEXT NOT NULL`
  - `status TEXT NOT NULL DEFAULT 'draft'`
  - `dir_path TEXT NOT NULL` (relative to `.vct/`)
  - `source_video_id TEXT REFERENCES videos(id)`
  - `source_media_refs_json TEXT NOT NULL DEFAULT '[]'`
  - `profile_overrides_json TEXT NOT NULL DEFAULT '{}'`
  - `archived_at TEXT`
  - `created_at TEXT NOT NULL`
  - `updated_at TEXT NOT NULL`
  - Index: `idx_videos_series_id ON videos(series_id)`
- **`video_scripts`**
  - `video_id TEXT PRIMARY KEY REFERENCES videos(id)`
  - `script_json TEXT NOT NULL`
  - `updated_at TEXT NOT NULL`
- **`learned_rules`**
  - Add column `series_id TEXT` (NULL for `global` and `project` scopes; populated for `series` scope).
  - Index: `idx_learned_rules_series_id ON learned_rules(series_id)`
- **`jobs`**
  - Add columns `series_id TEXT`, `series_name TEXT`, `video_id TEXT`, `video_title TEXT`.
  - Indexes: `idx_jobs_video_id ON jobs(video_id)`, `idx_jobs_series_id ON jobs(series_id)`

### Latent Bug Fix

- **`lib/studio-actions.js:187-188`:** Replace broken `store.addRule(...)` call with `store.addLearnedRule(...)` to match the store contract and ensure Studio review/rule actions persist properly with optional `seriesId`.

---

## 4. Phased Implementation DAG

```mermaid
flowchart TD
  W1A["Wave 1A: Core Library, Migration & SQLite Store"] --> W1B["Wave 1B: Hooks"]
  W1A --> W2["Wave 2: vct_library MCP Tool + Tooling/Worker Scoping"]
  W2 --> W3A["Wave 3A: Studio Backend Routes"]
  W3A --> W3B["Wave 3B: Studio Header, Brand, Review & Activity UI"]
  W2 --> W3C["Wave 3C: v3.1.0 Docs, Skills & Manifests"]
  W1B --> W4["Wave 4: Audit, Tests, QA & Headless Chrome Screenshots"]
  W3B --> W4
  W3C --> W4
```

- **Wave 1A — Core, Migration & Store:**
  - `lib/library.js` (series/video CRUD, strict slug validation, `extends` cycle check, `realpathSync` containment, `resolveProfile` + provenance, atomic `video_move` with running-job guard and rollback, `video_spawn_cut` lineage + read-only `sourceMediaRefs` + optional script/storyboard copy).
  - `lib/migration.js` (atomic same-volume `renameSync` migration into `.vct/series/default/videos/default/`, `.vct/workspace.json` creation, reversible rollback journal).
  - `lib/store.js` (`series`, `videos`, `video_scripts` tables, `learned_rules.series_id`, `jobs` tagging columns, migration transaction).
  - `lib/paths.js` (scoped path resolvers accepting `seriesId`/`videoId` defaulting to `.vct/workspace.json`).
- **Wave 1B — Hooks:**
  - Update workspace/session hooks to resolve active `seriesId`/`videoId` from `.vct/workspace.json` and trigger clean migration status awareness.
- **Wave 2 — `vct_library` + Tooling/Worker Scoping:**
  - Add `vct_library` MCP tool (`15` tools total) with all 14 actions: `series_list`, `series_get`, `series_create`, `series_update`, `series_archive`, `video_list`, `video_get`, `video_create`, `video_update`, `video_select`, `video_move`, `video_spawn_cut`, `video_archive`, `resolve_profile`.
  - Update existing tools (`vct_brand`, `vct_route`, `vct_script`, `vct_voiceover`, `vct_transcribe`, `vct_beat_sync`, `vct_storyboard`, `vct_qa`, `vct_render`, `vct_learn`, `vct_research`, `vct_status`) to accept optional `videoId`/`seriesId` defaulting to `.vct/workspace.json`.
  - Tag background worker jobs with `seriesId`/`seriesName`/`videoId`/`videoTitle` and enforce concurrent per-video job isolation.
- **Wave 3A — Studio Backend Routes:**
  - Expose REST routes for library listing, series/video CRUD, `select`, `move`, `spawn_cut`, `archive`, and `resolve_profile` (with provenance).
  - Scope script, storyboard, media review, brand override, learned rules, and activity endpoints to the active or requested `videoId`/`seriesId`.
  - Fix `lib/studio-actions.js:187-188` (`store.addRule` → `store.addLearnedRule`).
- **Wave 3B — Studio Frontend UI:**
  - Header series/video switcher + active context pill + `Spawn Cut` modal.
  - 3-way `Brand` scope pill (`Workspace Base` | `Series: <name>` | `This Video`) with `Inherited` / `Overridden` badges and one-click `Reset override`.
  - Review & Learned Rules UI with `Series` scope option.
  - Activity panel displaying `seriesName` / `videoTitle` badges and concurrent job status per video.
- **Wave 3C — `v3.1.0` Docs, Skills & Manifests:**
  - Bump `package.json` and `plugin.json` to `3.1.0`.
  - Update `README.md`, `CHANGELOG.md`, and relevant skill instructions to reflect multi-video series workflows (end-user friendly, zero historical references).
- **Wave 4 — Audit, Tests, QA & Visual Verification:**
  - Adversarial audit, `node --check`, `audit-gate.js`, full `npm test`, new `tests/test_library.js` and `tests/test_sidecar_library_ui.js`, and headless Chrome Studio screenshots.

---

## 5. Security, Edge Cases & Decomposition Plan

- **Strict Slug Validation:** Enforce lowercase alphanumeric + hyphen regex `^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$` and reject Windows reserved device names (`con`, `prn`, `aux`, `nul`, `com1`–`com9`, `lpt1`–`lpt9`).
- **Path Containment:** Resolve every series/video filesystem target with `path.resolve` + `fs.realpathSync` and assert strict containment within `.vct/series/` before any read, write, or move.
- **Cycle Detection:** Walk `extends` chains with a `visited` `Set` on load, save, and resolution; fail fast with a diagnostic error on any self-reference or cycle.
- **Atomic `video_move` & Rollback:** Reject moves when the video has `running` or `queued` jobs. Rename the directory on disk, update SQLite `videos.series_id` + `dir_path` + active pointer in a transaction, and roll back the directory rename immediately if the database commit fails.
- **Migration Safety:** Use same-volume `fs.renameSync` with a rollback journal inside `.vct/` so an interrupted migration cleanly restores the original layout without losing data. Zero legacy aliases or dual-read fallbacks once migrated.
- **500-Line Ceiling:** Keep every source file under 500 lines by decomposing files approaching ~430 lines into focused submodules (e.g., `lib/library-profile.js`, `lib/library-move.js`, `lib/studio-routes-library.js`).
- **CSP & Error Hygiene:** Maintain strict `style-src 'self'` CSP in Studio (no inline `<style>` or `style=""` attributes). Zero silent `catch {}` blocks; surface structured diagnostic errors across backend and UI.

---

## 6. Verification Strategy

1. **Syntax Check:** `node --check` on all created/modified `.js` files.
2. **Static Audit Gate:** `node scripts/audit-gate.js -f "<comma-separated-paths>"` confirming `GATE VERDICT: PASS`.
3. **Full Test Suite:** Run `npm test` redirecting output to `Logs/npm-test.log`.
4. **New Test Suites:**
   - `tests/test_library.js`: Slug/Windows reserved-name validation, `realpathSync` containment, `extends` cycle detection, 4-axis profile resolution & provenance, learned rule merge order, `video_spawn_cut` read-only `sourceMediaRefs`, atomic `video_move` rollback & running-job block, atomic migration & rollback journal.
   - `tests/test_sidecar_library_ui.js`: Studio library API routes, 3-way `Brand` scope pill override/reset, `Spawn Cut` flow, Activity job tagging by series/video, strict CSP compliance.
5. **Visual QA:** Capture headless Chrome screenshots of the updated Studio UI (Header switcher, Brand 3-way scope pill, Spawn Cut modal, Activity badges) into `Logs/studio-qa-v31/` and inspect each PNG.
