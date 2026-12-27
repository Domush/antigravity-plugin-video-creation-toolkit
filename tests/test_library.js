import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_SERIES_ID, DEFAULT_VIDEO_ID, LibraryConflictError, LibraryNotFoundError, LibraryValidationError,
  WORKSPACE_SCHEMA_VERSION, resolveVideoPaths, validateLibrarySlug
} from "../lib/library-paths.js";
import {
  removeOverrideField, resolveEffectiveProfile, resolveSeriesChain, setSparseOverride,
  validateProfileOverrides, validateSeriesRecord
} from "../lib/library-schema.js";
import {
  getLibraryMigrationMetaKey, migrateLegacyWorkspaceToLibrary, peekLibraryMigrationNeeded
} from "../lib/library-migration.js";
import {
  archiveSeries, createSeries, createVideo, moveVideoToSeries, selectActiveVideo, spawnCutVideo, updateSeries
} from "../lib/library-ops.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore, createReadOnlyStoreView, normalizeWorktree } from "../lib/store.js";
import { LIBRARY_ACTIONS } from "../lib/tool-schemas-library.js";
import { createLibraryTools } from "../lib/tools-library.js";
import { createBrandTools } from "../lib/tools-brand.js";
import { makeIsolatedEnv } from "./helpers/studio_test_helpers.js";

function withTempWorkspace(prefix, fn) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const workspace = path.join(tmpRoot, "workspace");
  fs.mkdirSync(workspace, { recursive: true });
  const env = makeIsolatedEnv(tmpRoot);
  return Promise.resolve()
    .then(() => fn({ tmpRoot, workspace, env }))
    .finally(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
}

function makeSeries(id, { extends: ext = null, status = "active", profileOverrides = {} } = {}) {
  const ts = "2026-12-01T00:00:00.000Z";
  return validateSeriesRecord({ schemaVersion: WORKSPACE_SCHEMA_VERSION, id, name: id, extends: ext, status, profileOverrides, createdAt: ts, updatedAt: ts });
}

function initStoreWithProfile(workspace, env, { bundleId = "creator", dbPath = null } = {}) {
  const resolvedDb = dbPath || path.join(workspace, ".vct", "vct.db");
  const store = new VctStore({ cwd: workspace, dbPath: resolvedDb, globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
  const profile = resolveBundleProfile(bundleId);
  store.saveProfile(workspace, profile, { writeFiles: true });
  store.ensureLibraryInitialized(workspace);
  return { store, profile };
}

function closeQuiet(store) {
  if (store && typeof store.close === "function") store.close();
}

test("library-paths - slug validation, Windows reserved names, and subdir symlink containment", async () => {
  await withTempWorkspace("vct-lib-paths-", ({ tmpRoot, workspace }) => {
    assert.equal(validateLibrarySlug("a", "id"), "a");
    assert.equal(validateLibrarySlug("ep-01-launch", "videoId"), "ep-01-launch");
    assert.equal(validateLibrarySlug("a".repeat(64), "id").length, 64);

    for (const bad of ["", "Upper", "-lead", "bad_slug", "has space", "a".repeat(65), "../x", null, 42]) {
      assert.throws(() => validateLibrarySlug(bad, "seriesId"), (err) => err instanceof LibraryValidationError && err.code === "INVALID_SLUG");
    }
    for (const reserved of ["con", "prn", "aux", "nul", "com1", "com9", "lpt1", "lpt9"]) {
      assert.throws(() => validateLibrarySlug(reserved, "videoId"), (err) => err instanceof LibraryValidationError && err.code === "RESERVED_SLUG");
    }

    const externalDir = path.join(tmpRoot, "outside");
    fs.mkdirSync(externalDir, { recursive: true });
    const baseVp = resolveVideoPaths(workspace, DEFAULT_SERIES_ID, DEFAULT_VIDEO_ID);
    fs.mkdirSync(baseVp.videoDir, { recursive: true });

    for (const sub of ["renders", "voiceover", "logs"]) {
      const target = path.join(baseVp.videoDir, sub);
      const linkType = process.platform === "win32" ? "junction" : "dir";
      fs.symlinkSync(externalDir, target, linkType);
      try {
        assert.throws(() => resolveVideoPaths(workspace, DEFAULT_SERIES_ID, DEFAULT_VIDEO_ID), (err) => /symbolic link|symlink|escape|contained/i.test(err.message));
      } finally {
        fs.unlinkSync(target);
      }
    }
    const clean = resolveVideoPaths(workspace, DEFAULT_SERIES_ID, DEFAULT_VIDEO_ID);
    assert.equal(clean.relativeVideoDir, ".vct/series/default/videos/default");
  });
});

test("library-schema - extends cycles, sparse overrides validation, precedence, provenance, and field removal", () => {
  assert.throws(() => makeSeries("self", { extends: "self" }), (err) => err instanceof LibraryConflictError && err.code === "EXTENDS_CYCLE");

  const twoNode = new Map([["a", makeSeries("a", { extends: "b" })], ["b", makeSeries("b", { extends: "a" })]]);
  assert.throws(() => resolveSeriesChain(twoNode, "a"), (err) => err instanceof LibraryConflictError && err.code === "EXTENDS_CYCLE");

  const threeNode = new Map([
    ["a", makeSeries("a", { extends: "b" })],
    ["b", makeSeries("b", { extends: "c" })],
    ["c", makeSeries("c", { extends: "a" })]
  ]);
  assert.throws(() => resolveSeriesChain(threeNode, "a"), (err) => err instanceof LibraryConflictError && err.code === "EXTENDS_CYCLE");

  const protoPayload = JSON.parse('{"__proto__":{"polluted":true}}');
  assert.throws(() => validateProfileOverrides(protoPayload), (err) => err instanceof LibraryValidationError && err.code === "UNSAFE_KEY");
  assert.throws(() => validateProfileOverrides({ constructor: {} }), (err) => err instanceof LibraryValidationError && err.code === "UNSAFE_KEY");
  assert.throws(
    () => validateProfileOverrides({ format: { colors: { accent: "#ff0000" } } }),
    (err) => err instanceof LibraryValidationError && err.code === "CROSS_AXIS_OVERLAP"
  );
  assert.throws(
    () => validateProfileOverrides({ format: { bogusKey: 123 } }),
    (err) => err instanceof LibraryValidationError && err.code === "UNKNOWN_KEY"
  );

  const stripped = validateProfileOverrides({ theme: { colors: {}, fonts: {} }, format: { fps: 60 } });
  assert.deepEqual(stripped, { format: { fps: 60 } });

  const baseProfile = resolveBundleProfile("creator");
  const parent = makeSeries("parent", { profileOverrides: { format: { targetLufs: -16, fps: 24 }, theme: { colors: { accent: "#112233" } } } });
  const child = makeSeries("child", { extends: "parent", profileOverrides: { format: { fps: 30 }, theme: { colors: { accent: "#445566" } } } });
  const chain = resolveSeriesChain(new Map([["parent", parent], ["child", child]]), "child");
  assert.deepEqual(chain.map((s) => s.id), ["parent", "child"]);

  const video = { id: "ep1", profileOverrides: { format: { fps: 60 } } };
  const resolved = resolveEffectiveProfile({ baseProfile, seriesChain: chain, video });
  assert.equal(resolved.profile.format.fps, 60);
  assert.equal(resolved.profile.format.targetLufs, -16);
  assert.equal(resolved.profile.theme.colors.accent, "#445566");
  assert.equal(resolved.provenance.format.fps, "video:ep1");
  assert.equal(resolved.provenance.format.targetLufs, "series:parent");
  assert.equal(resolved.provenance.theme["colors.accent"], "series:child");
  assert.equal(resolved.provenance.format.aspectRatio, "workspace");

  let sparse = setSparseOverride({}, "theme", { colors: { accent: "#abcdef" } });
  sparse = setSparseOverride(sparse, "format", { fps: 60 });
  assert.deepEqual(removeOverrideField(sparse, "theme", "colors.accent"), { format: { fps: 60 } });
  assert.deepEqual(removeOverrideField(sparse, "format", null), { theme: { colors: { accent: "#abcdef" } } });
  assert.throws(() => setSparseOverride({}, "invalidAxis", { fps: 30 }), (err) => err instanceof LibraryValidationError && err.code === "UNKNOWN_AXIS");
  assert.throws(() => removeOverrideField({}, "invalidAxis", "fps"), (err) => err instanceof LibraryValidationError && err.code === "UNKNOWN_AXIS");
});

test("library-migration - atomic migration, root preservation, DB rollback, and shared VCT_DB_PATH isolation", async () => {
  await withTempWorkspace("vct-lib-mig-", ({ tmpRoot, workspace, env }) => {
    assert.deepEqual(peekLibraryMigrationNeeded(workspace), { needed: false, reason: "no-vct-dir", legacyEntries: [], hasWorkspacePointer: false });
    assert.equal(fs.existsSync(path.join(workspace, ".vct")), false);

    const vctDir = path.join(workspace, ".vct");
    for (const d of ["themes", "cache", "renders", "voiceover", "logs", "shots", "qa_frames"]) {
      fs.mkdirSync(path.join(vctDir, d), { recursive: true });
    }
    fs.writeFileSync(path.join(vctDir, "profile.json"), JSON.stringify(resolveBundleProfile("creator"), null, 2));
    fs.writeFileSync(path.join(vctDir, "BRAND.md"), "# Brand\n");
    fs.writeFileSync(path.join(vctDir, "LEARNED_RULES.md"), "# Rules\n");
    fs.writeFileSync(path.join(vctDir, "themes", "custom.json"), "{}");
    fs.writeFileSync(path.join(vctDir, "cache", "entry.json"), "{}");
    fs.writeFileSync(path.join(vctDir, "script.json"), JSON.stringify({ title: "Legacy Script", segments: [] }));
    fs.writeFileSync(path.join(vctDir, "SCRIPT.md"), "# Legacy Script\n");
    fs.writeFileSync(path.join(vctDir, "storyboard.json"), JSON.stringify({ shots: [] }));
    fs.writeFileSync(path.join(vctDir, "media-review.json"), JSON.stringify({ items: [] }));
    fs.writeFileSync(path.join(vctDir, "review-notes.json"), JSON.stringify({ items: [] }));
    fs.writeFileSync(path.join(vctDir, "renders", "out.mp4"), "video");
    fs.writeFileSync(path.join(vctDir, "voiceover", "vo.wav"), "audio");
    fs.writeFileSync(path.join(vctDir, "logs", "job.log"), "ok");

    const pre = peekLibraryMigrationNeeded(workspace);
    assert.equal(pre.needed, true);
    assert.equal(pre.reason, "legacy-entries-and-missing-pointer");
    assert.equal(pre.legacyEntries.includes("script.json"), true);
    assert.equal(pre.legacyEntries.includes("renders"), true);

    const store = new VctStore({ cwd: workspace, dbPath: path.join(vctDir, "vct.db"), globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
    try {
      // Simulate DB failure on meta marker insert -> full filesystem & DB rollback
      store.db.exec("CREATE TRIGGER fail_meta_mig BEFORE INSERT ON meta BEGIN SELECT RAISE(ABORT, 'simulated db error'); END;");
      assert.throws(() => migrateLegacyWorkspaceToLibrary(store.db, workspace), /simulated db error/);
      store.db.exec("DROP TRIGGER fail_meta_mig;");

      assert.equal(fs.existsSync(path.join(vctDir, "script.json")), true);
      assert.equal(fs.existsSync(path.join(vctDir, "renders", "out.mp4")), true);
      assert.equal(fs.existsSync(path.join(vctDir, "workspace.json")), false);
      assert.equal(store.db.prepare("SELECT COUNT(*) AS c FROM series").get().c, 0);

      // Seed legacy job path before real migration
      store.upsertProject({ worktree: workspace, name: "Legacy Project" });
      store.db.prepare(
        "INSERT INTO jobs(session_id, worktree, tool, status, input_path, output_path, log_path, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
      ).run("s1", normalizeWorktree(workspace), "vct_render", "ok", ".vct/voiceover/vo.wav", path.join(vctDir, "renders", "out.mp4"), ".vct/logs/job.log", "2026-12-01T00:00:00Z", "2026-12-01T00:00:00Z");

      const mig = migrateLegacyWorkspaceToLibrary(store.db, workspace);
      assert.equal(mig.migrated, true);
      assert.equal(mig.initializedFresh, false);
      assert.equal(mig.movedEntries.length, 10);

      const post = peekLibraryMigrationNeeded(workspace);
      assert.equal(post.needed, false);
      assert.equal(post.reason, "already-migrated");

      for (const keep of ["profile.json", "BRAND.md", "themes", "cache", "LEARNED_RULES.md", "vct.db"]) {
        assert.equal(fs.existsSync(path.join(vctDir, keep)), true, `Expected ${keep} to stay at .vct/ root`);
      }
      const defVp = resolveVideoPaths(workspace, DEFAULT_SERIES_ID, DEFAULT_VIDEO_ID);
      for (const moved of ["script.json", "SCRIPT.md", "storyboard.json", "media-review.json", "review-notes.json", "renders", "voiceover", "logs", "shots", "qa_frames"]) {
        assert.equal(fs.existsSync(path.join(vctDir, moved)), false, `Expected ${moved} moved out of .vct/ root`);
        assert.equal(fs.existsSync(path.join(defVp.videoDir, moved)), true, `Expected ${moved} inside default video dir`);
      }
      const job = store.db.prepare("SELECT series_id, video_id, input_path, output_path, log_path FROM jobs LIMIT 1").get();
      assert.equal(job.series_id, "default");
      assert.equal(job.video_id, "default");
      assert.equal(job.input_path, ".vct/series/default/videos/default/voiceover/vo.wav");
      assert.equal(job.log_path, ".vct/series/default/videos/default/logs/job.log");
      assert.equal(job.output_path, path.join(defVp.rendersDir, "out.mp4"));
    } finally {
      closeQuiet(store);
    }

    // Multi-worktree isolation under shared VCT_DB_PATH
    const sharedDb = path.join(tmpRoot, "shared.db");
    const wtA = path.join(tmpRoot, "wt-a");
    const wtB = path.join(tmpRoot, "wt-b");
    fs.mkdirSync(wtA, { recursive: true });
    fs.mkdirSync(wtB, { recursive: true });
    const sharedStore = new VctStore({ cwd: wtA, dbPath: sharedDb, globalDbPath: env.VCT_GLOBAL_DB_PATH, env: { ...env, VCT_DB_PATH: sharedDb } });
    try {
      const mA = migrateLegacyWorkspaceToLibrary(sharedStore.db, wtA);
      const mB = migrateLegacyWorkspaceToLibrary(sharedStore.db, wtB);
      assert.equal(mA.migrated, true);
      assert.equal(mB.migrated, true);
      assert.notEqual(getLibraryMigrationMetaKey(wtA), getLibraryMigrationMetaKey(wtB));
      assert.equal(sharedStore.db.prepare("SELECT COUNT(*) AS c FROM series").get().c, 2);
      assert.equal(sharedStore.db.prepare("SELECT COUNT(*) AS c FROM videos").get().c, 2);
    } finally {
      closeQuiet(sharedStore);
    }
  });
});

test("library-ops - archived guards, moveVideoToSeries blocking/dedup/rollback, spawnCutVideo, and series rules", async () => {
  await withTempWorkspace("vct-lib-ops-", ({ workspace, env }) => {
    const { store } = initStoreWithProfile(workspace, env);
    try {
      createSeries(store, workspace, { id: "parent-s", name: "Parent Series" });
      createSeries(store, workspace, { id: "child-s", name: "Child Series", extends: "parent-s" });
      archiveSeries(store, workspace, "parent-s");

      assert.throws(
        () => createSeries(store, workspace, { id: "bad-child", name: "Bad", extends: "parent-s" }),
        (err) => err instanceof LibraryConflictError && err.code === "PARENT_SERIES_ARCHIVED"
      );
      assert.throws(
        () => updateSeries(store, workspace, "child-s", { status: "active" }),
        (err) => err instanceof LibraryConflictError && err.code === "PARENT_SERIES_ARCHIVED"
      );

      createSeries(store, workspace, { id: "arch-dest", name: "Archived Dest" });
      archiveSeries(store, workspace, "arch-dest");
      updateSeries(store, workspace, "parent-s", { status: "active" });

      createVideo(store, workspace, { id: "ep1", seriesId: "parent-s", title: "Episode 1" });
      createVideo(store, workspace, { id: "ep-arch", seriesId: "parent-s", title: "Archived Ep", status: "archived" });
      assert.throws(
        () => selectActiveVideo(store, workspace, "ep-arch"),
        (err) => err instanceof LibraryConflictError && err.code === "VIDEO_ARCHIVED"
      );
      selectActiveVideo(store, workspace, "ep1");

      // Active video cannot move into archived series
      assert.throws(
        () => moveVideoToSeries(store, workspace, "ep1", "arch-dest"),
        (err) => err instanceof LibraryConflictError && err.code === "TARGET_SERIES_ARCHIVED"
      );

      // Seed media + active running job with BOTH relative and absolute paths
      const ep1Vp = resolveVideoPaths(workspace, "parent-s", "ep1");
      fs.mkdirSync(path.join(ep1Vp.voiceoverDir, "segments"), { recursive: true });
      fs.writeFileSync(path.join(ep1Vp.videoDir, "raw.mp4"), "raw-mp4-data");
      fs.writeFileSync(path.join(ep1Vp.voiceoverDir, "segments", "seg1.wav"), "seg-wav-data");
      fs.writeFileSync(path.join(ep1Vp.rendersDir, "final.mp4"), "render-mp4-data");
      fs.writeFileSync(path.join(ep1Vp.voiceoverDir, "transcript.json"), "{}");
      const scriptDoc = { schemaVersion: 1, title: "EP1", targetWpm: 150, segmentCount: 0, totalWordCount: 0, totalDurationSec: 0, segments: [] };
      store.setProjectScript(workspace, scriptDoc, { seriesId: "parent-s", videoId: "ep1", writeFiles: true });
      fs.writeFileSync(ep1Vp.storyboardPath, JSON.stringify({ shots: [{ index: 1, title: "Open", durationSec: 3 }] }));

      const activeJobId = store.createJob({
        worktree: workspace, seriesId: "parent-s", videoId: "ep1", tool: "vct_render",
        status: "running", inputPath: `${ep1Vp.relativeVideoDir}/raw.mp4`,
        outputPath: path.join(ep1Vp.rendersDir, "final.mp4"), logPath: `${ep1Vp.relativeVideoDir}/logs/r.log`
      });
      assert.throws(
        () => moveVideoToSeries(store, workspace, "ep1", "child-s"),
        (err) => err instanceof LibraryConflictError && err.code === "VIDEO_HAS_ACTIVE_JOBS"
      );

      store.updateJob(activeJobId, { status: "ok" });

      // Simulated DB failure during move rolls back dir + DB + workspace pointer
      store.db.exec("CREATE TRIGGER fail_video_move BEFORE UPDATE ON videos BEGIN SELECT RAISE(ABORT, 'move fail'); END;");
      assert.throws(() => moveVideoToSeries(store, workspace, "ep1", "child-s"), /move fail/);
      store.db.exec("DROP TRIGGER fail_video_move;");
      assert.equal(fs.existsSync(ep1Vp.videoDir), true);
      assert.equal(fs.existsSync(resolveVideoPaths(workspace, "child-s", "ep1").videoDir), false);
      assert.equal(store.readWorkspacePointer(workspace).activeSeriesId, "parent-s");

      // Clean move deduplicates rewrittenJobs count (1 job rewritten by both relative + absolute prefixes)
      const moved = moveVideoToSeries(store, workspace, "ep1", "child-s");
      assert.equal(moved.moved, true);
      assert.equal(moved.previousSeriesId, "parent-s");
      assert.equal(moved.targetSeriesId, "child-s");
      assert.equal(moved.rewrittenJobs, 1);
      assert.equal(store.readWorkspacePointer(workspace).activeSeriesId, "child-s");
      const movedJob = store.getJob(activeJobId);
      assert.equal(movedJob.series_id, "child-s");
      assert.equal(movedJob.input_path, ".vct/series/child-s/videos/ep1/raw.mp4");
      assert.equal(movedJob.output_path, path.join(resolveVideoPaths(workspace, "child-s", "ep1").rendersDir, "final.mp4"));

      // spawnCutVideo rollback on simulated DB failure
      store.db.exec("CREATE TRIGGER fail_cut_insert BEFORE INSERT ON videos BEGIN SELECT RAISE(ABORT, 'cut fail'); END;");
      assert.throws(() => spawnCutVideo(store, workspace, "ep1", { id: "ep1-bad-cut", title: "Bad Cut" }), /cut fail/);
      store.db.exec("DROP TRIGGER fail_cut_insert;");
      assert.equal(fs.existsSync(resolveVideoPaths(workspace, "child-s", "ep1-bad-cut").videoDir), false);

      // spawnCutVideo read-only sourceMediaRefs incl. voiceover/segments/, zero media copies, zero source mutation
      const srcBefore = fs.readFileSync(resolveVideoPaths(workspace, "child-s", "ep1").videoJsonPath, "utf8");
      const cut = spawnCutVideo(store, workspace, "ep1", { id: "ep1-short", title: "EP1 Short" });
      assert.equal(cut.copiedScript, true);
      assert.equal(cut.copiedStoryboard, true);
      const refPaths = cut.sourceMediaRefs.map((r) => r.path);
      assert.equal(refPaths.some((p) => p.endsWith("/raw.mp4")), true);
      assert.equal(refPaths.some((p) => p.endsWith("/voiceover/segments/seg1.wav")), true);
      assert.equal(refPaths.some((p) => p.endsWith("/voiceover/transcript.json")), true);
      assert.equal(refPaths.some((p) => p.endsWith("/renders/final.mp4")), true);
      assert.equal(fs.existsSync(path.join(cut.paths.videoDir, "raw.mp4")), false);
      assert.equal(fs.existsSync(path.join(cut.paths.voiceoverDir, "segments", "seg1.wav")), false);
      assert.equal(fs.existsSync(path.join(cut.paths.rendersDir, "final.mp4")), false);
      assert.equal(fs.readFileSync(resolveVideoPaths(workspace, "child-s", "ep1").videoJsonPath, "utf8"), srcBefore);

      // Learned rules inheritance order: Global -> Workspace -> Parent -> Child; reject phantom series
      store.addLearnedRule({ scope: "global", worktree: workspace, ruleText: "G1" });
      store.addLearnedRule({ scope: "project", worktree: workspace, ruleText: "W1" });
      store.addLearnedRule({ scope: "series", worktree: workspace, seriesId: "parent-s", ruleText: "P1" });
      store.addLearnedRule({ scope: "series", worktree: workspace, seriesId: "child-s", ruleText: "C1" });
      const inherited = store.listLearnedRules({ scope: "all", worktree: workspace, seriesId: "child-s" });
      assert.deepEqual(inherited.map((r) => r.rule_text), ["G1", "W1", "P1", "C1"]);
      assert.throws(
        () => store.addLearnedRule({ scope: "series", worktree: workspace, seriesId: "ghost-series", ruleText: "nope" }),
        (err) => err instanceof LibraryNotFoundError && err.code === "SERIES_NOT_FOUND"
      );
    } finally {
      closeQuiet(store);
    }
  });
});

test("vct_library (all 14 actions, read-only non-creation) and vct_brand 3-way scope", async () => {
  await withTempWorkspace("vct-lib-mcp-", async ({ tmpRoot, workspace, env }) => {
    // Read-only actions on empty dir MUST NOT create .vct/ or vct.db
    const emptyDir = path.join(tmpRoot, "empty-ws");
    fs.mkdirSync(emptyDir, { recursive: true });
    const roStore = createReadOnlyStoreView(emptyDir, { env });
    const roTools = createLibraryTools({ store: roStore, readStore: roStore, getCwd: () => emptyDir });

    const roSeries = await roTools.vct_library({ action: "series_list", cwd: emptyDir });
    assert.equal(roSeries.count, 0);
    const roVideos = await roTools.vct_library({ action: "video_list", cwd: emptyDir });
    assert.equal(roVideos.count, 0);
    await assert.rejects(
      () => roTools.vct_library({ action: "resolve_profile", cwd: emptyDir }),
      (err) => err instanceof LibraryNotFoundError && err.code === "PROFILE_NOT_FOUND"
    );
    await assert.rejects(
      () => roTools.vct_library({ action: "video_list", cwd: emptyDir, seriesId: "missing" }),
      (err) => err instanceof LibraryNotFoundError && err.code === "SERIES_NOT_FOUND"
    );
    assert.equal(fs.existsSync(path.join(emptyDir, ".vct")), false);

    // Full 14 actions on initialized workspace
    const { store } = initStoreWithProfile(workspace, env);
    try {
      const { vct_library } = createLibraryTools({ store, readStore: store, getCwd: () => workspace });
      const { vct_brand } = createBrandTools({ store, readStore: store, getCwd: () => workspace, getSessionId: () => "test" });
      assert.equal(LIBRARY_ACTIONS.length, 15);

      assert.equal((await vct_library({ action: "series_create", id: "tech", name: "Tech Series", profileOverrides: { format: { fps: 24 } } })).series.id, "tech");
      assert.equal((await vct_library({ action: "series_create", id: "shorts", name: "Shorts Series", extends: "tech" })).series.extends, "tech");
      assert.equal((await vct_library({ action: "series_list" })).count, 3);
      assert.equal((await vct_library({ action: "series_get", seriesId: "shorts" })).series.name, "Shorts Series");
      assert.equal((await vct_library({ action: "series_update", seriesId: "tech", name: "Tech Updated" })).series.name, "Tech Updated");

      assert.equal((await vct_library({ action: "video_create", id: "v1", seriesId: "tech", title: "Video 1" })).video.id, "v1");
      assert.equal((await vct_library({ action: "video_get", videoId: "v1" })).video.title, "Video 1");
      assert.equal((await vct_library({ action: "video_update", videoId: "v1", title: "Video 1 Rev" })).video.title, "Video 1 Rev");
      assert.equal((await vct_library({ action: "video_select", videoId: "v1" })).activeVideoId, "v1");
      assert.equal((await vct_library({ action: "video_move", videoId: "v1", targetSeriesId: "shorts" })).targetSeriesId, "shorts");
      assert.equal((await vct_library({ action: "video_spawn_cut", sourceVideoId: "v1", id: "v1-cut", title: "Video 1 Cut" })).video.id, "v1-cut");
      assert.equal((await vct_library({ action: "video_list", seriesId: "shorts" })).count, 2);
      await assert.rejects(
        () => vct_library({ action: "video_list", seriesId: "no-such-series" }),
        (err) => err instanceof LibraryNotFoundError && err.code === "SERIES_NOT_FOUND"
      );

      const resolved = await vct_library({ action: "resolve_profile", videoId: "v1" });
      assert.deepEqual(resolved.inheritanceChain, ["workspace", "series:tech", "series:shorts", "video:v1"]);
      assert.equal(resolved.profile.format.fps, 24);

      assert.equal((await vct_library({ action: "video_archive", videoId: "v1-cut" })).video.status, "archived");
      assert.equal((await vct_library({ action: "series_create", id: "obsolete", name: "Obsolete" })).series.id, "obsolete");
      assert.equal((await vct_library({ action: "series_archive", seriesId: "obsolete" })).series.status, "archived");

      // vct_brand 3-way scope + resetAxis/resetField + conflicting args
      await vct_brand({ action: "set", scope: "series", seriesId: "shorts", format: { targetLufs: -14 } });
      await vct_brand({ action: "set", scope: "video", videoId: "v1", theme: { colors: { accent: "#ff00aa", primary: "#112233" } } });
      const bVideo = await vct_brand({ action: "get", scope: "video", videoId: "v1" });
      assert.equal(bVideo.profile.format.targetLufs, -14);
      assert.equal(bVideo.profile.theme.colors.accent, "#ff00aa");

      await vct_brand({ action: "set", scope: "video", videoId: "v1", resetAxis: "theme", resetField: "colors.accent" });
      const afterField = await vct_brand({ action: "get", scope: "video", videoId: "v1" });
      assert.equal(afterField.videoOverrides.theme.colors.accent, undefined);
      assert.equal(afterField.videoOverrides.theme.colors.primary, "#112233");

      await vct_brand({ action: "set", scope: "series", seriesId: "shorts", resetAxis: "format" });
      assert.deepEqual((await vct_brand({ action: "get", scope: "series", seriesId: "shorts" })).seriesOverrides, {});

      await assert.rejects(() => vct_brand({ action: "set", scope: "video", videoId: "v1", resetAxis: "theme", theme: { colors: { accent: "#000000" } } }), /cannot combine resetAxis/i);
      await assert.rejects(() => vct_brand({ action: "set", scope: "video", videoId: "v1", resetField: "colors.accent" }), /requires resetAxis/i);
      await assert.rejects(() => vct_brand({ action: "set", scope: "workspace", resetAxis: "theme" }), /only applies to scope/i);
      await assert.rejects(() => vct_brand({ action: "init", scope: "series", seriesId: "shorts" }), /only supports scope="workspace"/i);
      await assert.rejects(() => vct_brand({ action: "set", scope: "series", seriesId: "shorts", activeEngine: "blender", format: { fps: 30 } }), /workspace-only field/i);
    } finally {
      closeQuiet(store);
    }
  });
});
