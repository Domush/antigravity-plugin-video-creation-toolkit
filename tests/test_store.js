import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "../lib/sqlite-runtime.js";
import { DOCTOR_CACHE_KEY } from "../lib/doctor.js";
import { BRAND_TEMPLATES, VctGlobalStore, VctStore, VctStoreRegistry } from "../lib/store.js";
import {
  PLUGIN_ROOT,
  isPluginRootPath,
  resolveGlobalDbPath,
  resolveWorkspaceDbPath
} from "../lib/store-schema.js";

function makeIsolatedEnv(tmpRoot) {
  return {
    VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json"),
    VCT_AUDIOCPP_DIR: path.join(tmpRoot, "engines", "audio.cpp"),
    VCT_TTS_CACHE_DIR: path.join(tmpRoot, "models", "higgs-audio-v3")
  };
}

test("store-schema - isPluginRootPath containment, resolveWorkspaceDbPath, and fail-fast store rejection", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-store-rootguard-"));
  const env = makeIsolatedEnv(tmpRoot);
  try {
    assert.equal(isPluginRootPath(PLUGIN_ROOT), true);
    assert.equal(isPluginRootPath(path.join(PLUGIN_ROOT, "sidecars", "studio")), true);
    assert.equal(isPluginRootPath(path.join(PLUGIN_ROOT, "lib")), true);
    assert.equal(isPluginRootPath(`${PLUGIN_ROOT}-sibling`), false);
    assert.equal(isPluginRootPath(""), false);
    assert.equal(isPluginRootPath("   "), false);
    assert.equal(isPluginRootPath(null), false);

    assert.equal(resolveWorkspaceDbPath(PLUGIN_ROOT, {}), null);
    assert.equal(resolveWorkspaceDbPath(path.join(PLUGIN_ROOT, "sidecars", "studio"), {}), null);

    const extProj = path.join(tmpRoot, "my-video-project");
    fs.mkdirSync(extProj, { recursive: true });
    assert.equal(resolveWorkspaceDbPath(extProj, {}), path.join(extProj, ".vct", "vct.db"));
    assert.equal(
      resolveWorkspaceDbPath(PLUGIN_ROOT, { VCT_DB_PATH: path.join(tmpRoot, "override.db") }),
      path.join(tmpRoot, "override.db")
    );

    assert.equal(resolveGlobalDbPath(env), path.resolve(env.VCT_GLOBAL_DB_PATH));
    assert.equal(resolveGlobalDbPath({}), path.join(os.homedir(), ".vct", "global.db"));

    // VctStore and VctStoreRegistry must refuse to open inside PLUGIN_ROOT or nested subpaths
    assert.throws(
      () => new VctStore({ cwd: PLUGIN_ROOT, env }),
      /Refusing to open project VctStore inside VCT plugin directory/
    );
    assert.throws(
      () => new VctStore({ cwd: path.join(PLUGIN_ROOT, "sidecars", "studio"), env }),
      /Refusing to open project VctStore inside VCT plugin directory/
    );

    const registry = new VctStoreRegistry(null, { env });
    assert.throws(
      () => registry.getStore(PLUGIN_ROOT),
      /Refusing to open VctStore inside VCT plugin directory/
    );
    assert.throws(
      () => registry.getStore(path.join(PLUGIN_ROOT, "sidecars", "studio")),
      /Refusing to open VctStore inside VCT plugin directory/
    );
    registry.closeAll();
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("VctGlobalStore & VctStoreRegistry - cross-project global rules/doctor cache sharing & project isolation", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-store-global-"));
  const env = makeIsolatedEnv(tmpRoot);
  const projA = path.join(tmpRoot, "project-alpha");
  const projB = path.join(tmpRoot, "project-beta");
  fs.mkdirSync(projA, { recursive: true });
  fs.mkdirSync(projB, { recursive: true });

  const registry = new VctStoreRegistry(null, { env });
  const globalDirect = new VctGlobalStore({ env });
  try {
    const storeA = registry.getStore(projA);
    const storeB = registry.getStore(projB);
    assert.equal(storeA.dbPath, path.join(projA, ".vct", "vct.db"));
    assert.equal(storeB.dbPath, path.join(projB, ".vct", "vct.db"));
    assert.equal(registry.getStore(projA), storeA);

    const globalRule = storeA.addLearnedRule({
      scope: "global",
      worktree: projA,
      category: "audio",
      ruleText: "Normalize voiceover to -16 LUFS."
    });
    const projARule = storeA.addLearnedRule({
      scope: "project",
      worktree: projA,
      category: "layout",
      timestampRef: "0:12",
      ruleText: "Use dark grid overlay on alpha."
    });

    // Global rule is visible in project B and direct VctGlobalStore; project rule stays isolated in project A
    assert.equal(globalDirect.countGlobalRules(), 1);
    const bAll = storeB.listLearnedRules({ scope: "all", worktree: projB });
    assert.equal(bAll.length, 1);
    assert.equal(bAll[0].id, globalRule.id);
    assert.equal(bAll[0].scope, "global");
    assert.equal(storeB.listLearnedRules({ scope: "project", worktree: projB }).length, 0);
    assert.equal(storeB.getStats(projB).totalRules, 1);

    const aAll = storeA.listLearnedRules({ scope: "all", worktree: projA });
    assert.equal(aAll.length, 2);
    assert.equal(aAll.some((r) => r.id === projARule.id), true);

    // Doctor summary runtime_cache is routed through VctGlobalStore and shared across projects
    const doctorSummary = { updatedAt: "2026-12-06T00:00:00.000Z", available: ["node", "ffmpeg"], missing: [], flags: { node: true, ffmpeg: true } };
    storeA.setRuntimeCache(DOCTOR_CACHE_KEY, doctorSummary, { ttlMs: 60000 });
    assert.deepEqual(storeB.getRuntimeCache(DOCTOR_CACHE_KEY), doctorSummary);
    assert.deepEqual(globalDirect.getRuntimeCache(DOCTOR_CACHE_KEY), doctorSummary);

    // Negative path: VctGlobalStore input validation
    assert.throws(() => globalDirect.addGlobalRule({ ruleText: "   " }), TypeError);
    assert.throws(() => globalDirect.removeGlobalRule(0), TypeError);
    assert.throws(() => globalDirect.removeGlobalRule(-5), TypeError);
    assert.equal(globalDirect.removeGlobalRule(999999), false);

    // closeExcept closes storeA while keeping storeB open
    registry.closeExcept(projB);
    assert.equal(storeA._closed, true);
    assert.equal(storeB._closed, false);

    // Removing global rule from storeB removes it across both stores
    assert.equal(storeB.removeLearnedRule(globalRule.id, { scope: "global", worktree: projB }), true);
    assert.equal(globalDirect.countGlobalRules(), 0);
  } finally {
    globalDirect.close();
    registry.closeAll();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("VctStore - brand systems, project metadata, and disk artifact sync", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-store-brand-"));
  const env = makeIsolatedEnv(tmpRoot);
  const dbPath = path.join(tmpRoot, "vct.db");
  const worktree = path.join(tmpRoot, "workspace");
  fs.mkdirSync(worktree, { recursive: true });

  const store = new VctStore({ dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, env, cwd: worktree });
  try {
    assert.equal(store.getBrandSystem(worktree), null);

    const saved = store.setBrandSystem(worktree, BRAND_TEMPLATES.creator, {
      sourceVideos: ["https://youtu.be/dfGifpSSCfM"],
      writeFiles: true
    });

    assert.equal(fs.existsSync(saved.brandPath), true);
    assert.equal(fs.existsSync(saved.brandMarkdownPath), true);

    const loaded = store.getBrandSystem(worktree);
    assert.equal(loaded.source, "sqlite");
    assert.equal(loaded.brand.id, "creator");
    assert.deepEqual(loaded.sourceVideos, ["https://youtu.be/dfGifpSSCfM"]);

    const project = store.getProject(worktree);
    assert.equal(project.brand_path, saved.brandPath);
  } finally {
    store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("VctStore - learned rules persistence, filtering, removal, and job pruning", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-store-rules-"));
  const env = makeIsolatedEnv(tmpRoot);
  const dbPath = path.join(tmpRoot, "vct.db");
  const worktreeA = path.join(tmpRoot, "projA");
  const worktreeB = path.join(tmpRoot, "projB");
  fs.mkdirSync(worktreeA, { recursive: true });
  fs.mkdirSync(worktreeB, { recursive: true });

  const store = new VctStore({ dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, env, cwd: worktreeA });
  try {
    const rGlobal = store.addLearnedRule({
      scope: "global",
      worktree: worktreeA,
      category: "captions",
      ruleText: "Keep captions under 4 words per line."
    });
    const rProj = store.addLearnedRule({
      scope: "project",
      worktree: worktreeA,
      category: "layout",
      timestampRef: "0:23",
      ruleText: "Center title card text and use brand surface color."
    });

    assert.equal(fs.existsSync(path.join(worktreeA, ".vct", "LEARNED_RULES.md")), true);

    const rulesA = store.listLearnedRules({ scope: "all", worktree: worktreeA });
    const rulesB = store.listLearnedRules({ scope: "all", worktree: worktreeB });
    assert.equal(rulesA.length, 2);
    assert.equal(rulesB.length, 1);
    assert.equal(rulesB[0].id, rGlobal.id);

    // Cross-worktree isolation: projectB cannot remove projectA's project-scoped rule
    assert.equal(store.removeLearnedRule(rProj.id, { worktree: worktreeB }), false);
    assert.equal(store.listLearnedRules({ scope: "project", worktree: worktreeA }).length, 1);

    assert.equal(store.removeLearnedRule(rProj.id, { worktree: worktreeA }), true);
    assert.equal(store.removeLearnedRule(999999, { worktree: worktreeA }), false);
    assert.equal(store.listLearnedRules({ scope: "project", worktree: worktreeA }).length, 0);

    const jobId = store.recordJob({
      sessionId: "sess-1",
      worktree: worktreeA,
      tool: "vct_probe",
      engine: "ffprobe",
      status: "ok",
      durationMs: 42
    });
    assert.ok(jobId > 0);
    assert.equal(store.listJobs({ worktree: worktreeA }).length, 1);
    assert.equal(store.getStats(worktreeA).totalJobs, 1);
  } finally {
    store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("VctStore - runtime_cache set, get, TTL expiry, invalidation, and validation", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-store-cache-"));
  const env = makeIsolatedEnv(tmpRoot);
  const dbPath = path.join(tmpRoot, "vct.db");
  const store = new VctStore({ dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, env, cwd: tmpRoot });

  try {
    store.setRuntimeCache("yt:abc", { title: "Demo", views: 42 }, { ttlMs: 60000 });
    store.setRuntimeCache("yt:perm", { title: "Permanent" });
    assert.deepEqual(store.getRuntimeCache("yt:abc"), { title: "Demo", views: 42 });
    assert.deepEqual(store.getRuntimeCache("yt:perm"), { title: "Permanent" });
    assert.equal(store.getRuntimeCache("missing-key"), null);

    // Deterministically backdate expires_at to test TTL expiration without sleeping
    store.db
      .prepare("UPDATE runtime_cache SET expires_at = ? WHERE key = ?")
      .run(new Date(Date.now() - 5000).toISOString(), "yt:abc");
    assert.equal(store.getRuntimeCache("yt:abc"), null);
    const expiredRow = store.db.prepare("SELECT * FROM runtime_cache WHERE key = ?").get("yt:abc");
    assert.equal(expiredRow, undefined);

    store.setRuntimeCache("k1", { a: 1 });
    store.setRuntimeCache("k2", { a: 2 });
    assert.equal(store.invalidateRuntimeCache("k1"), 1);
    assert.equal(store.invalidateRuntimeCache("k1"), 0);
    assert.equal(store.getRuntimeCache("k1"), null);
    assert.deepEqual(store.getRuntimeCache("k2"), { a: 2 });
    assert.equal(store.invalidateRuntimeCache(), 2);
    assert.equal(store.getRuntimeCache("k2"), null);

    assert.throws(() => store.setRuntimeCache("", { ok: true }), TypeError);
    assert.throws(() => store.setRuntimeCache("k", { ok: true }, { ttlMs: 0 }), TypeError);
    assert.throws(() => store.setRuntimeCache("k", { ok: true }, { ttlMs: -5 }), TypeError);
    assert.throws(() => store.getRuntimeCache("   "), TypeError);
    assert.throws(() => store.invalidateRuntimeCache(""), TypeError);
  } finally {
    store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("VctStore - prune removes expired cache, aged jobs, and compacts when over maxDatabaseSizeMB", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-store-prune-"));
  const env = makeIsolatedEnv(tmpRoot);
  const dbPath = path.join(tmpRoot, "vct.db");
  const store = new VctStore({ dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, env, cwd: tmpRoot });

  try {
    store.setRuntimeCache("expired-key", { v: 1 }, { ttlMs: 1000 });
    store.setRuntimeCache("live-key", { v: 2 }, { ttlMs: 600000 });
    store.db
      .prepare("UPDATE runtime_cache SET expires_at = ? WHERE key = ?")
      .run("2020-01-01T00:00:00.000Z", "expired-key");

    const oldJobId = store.recordJob({ sessionId: "s", worktree: tmpRoot, tool: "vct_probe", status: "ok" });
    const freshJobId = store.recordJob({ sessionId: "s", worktree: tmpRoot, tool: "vct_probe", status: "ok" });
    store.db.prepare("UPDATE jobs SET created_at = ? WHERE id = ?").run("2020-01-01T00:00:00.000Z", oldJobId);

    const firstPrune = store.prune({ maxJobAgeDays: 30, maxDatabaseSizeMB: 250 });
    assert.equal(firstPrune.deletedCache, 1);
    assert.equal(firstPrune.deletedJobs, 1);
    assert.equal(firstPrune.vacuumed, false);
    assert.deepEqual(store.getRuntimeCache("live-key"), { v: 2 });
    assert.equal(store.listJobs({ worktree: tmpRoot }).map((j) => j.id).includes(freshJobId), true);

    // Exceed a small size budget so prune triggers cache wipe, >100 job trim, and VACUUM
    const payload = "x".repeat(512);
    for (let i = 0; i < 110; i += 1) {
      store.recordJob({ sessionId: "bulk", worktree: tmpRoot, tool: "vct_qa", status: "ok", metadata: { payload, i } });
    }
    const sizePrune = store.prune({ maxJobAgeDays: 60, maxDatabaseSizeMB: 0.01 });
    assert.equal(sizePrune.vacuumed, true);
    assert.ok(sizePrune.deletedJobs >= 11);
    assert.equal(sizePrune.deletedCache, 1);
    assert.equal(store.listJobs({ worktree: tmpRoot, limit: 200 }).length, 100);
  } finally {
    store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("VctStore - validates inputs, reports corrupt workspace brand file path, and closes idempotently", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-store-neg-"));
  const env = makeIsolatedEnv(tmpRoot);
  const dbPath = path.join(tmpRoot, "vct.db");
  const worktree = path.join(tmpRoot, "ws");
  const vctDir = path.join(worktree, ".vct");
  fs.mkdirSync(vctDir, { recursive: true });

  const corruptBrandPath = path.join(vctDir, "brand-design-system.json");
  fs.writeFileSync(corruptBrandPath, "{corrupt json", "utf8");

  const store = new VctStore({ dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, env, cwd: worktree });
  try {
    assert.throws(
      () => store.getBrandSystem(worktree),
      (err) => err instanceof Error && err.message.includes("Malformed brand design system JSON") && err.message.includes(corruptBrandPath)
    );

    assert.throws(
      () => store.upsertProject({ worktree, activeEngine: "after-effects" }),
      (err) => err instanceof TypeError && err.message.includes("Invalid activeEngine")
    );
    const upserted = store.upsertProject({ worktree, activeEngine: "  REMOTION  " });
    assert.equal(upserted.active_engine, "remotion");

    assert.throws(
      () => store.setBrandSystem(worktree, BRAND_TEMPLATES.creator, { sourceVideos: "https://youtu.be/abc", writeFiles: false }),
      (err) => err instanceof TypeError && err.message.includes("sourceVideos must be an array of strings")
    );
    assert.throws(
      () => store.setBrandSystem(worktree, BRAND_TEMPLATES.creator, { sourceVideos: [123], writeFiles: false }),
      TypeError
    );

    assert.throws(
      () => store.addLearnedRule({ scope: "all", worktree, ruleText: "bad scope" }),
      (err) => err instanceof TypeError && err.message.includes('expected "project" or "global"')
    );
    assert.throws(
      () => store.listLearnedRules({ scope: "workspace", worktree }),
      (err) => err instanceof TypeError && err.message.includes('expected "project", "global", or "all"')
    );
    assert.throws(() => store.removeLearnedRule(0, { worktree }), TypeError);

    store.close();
    assert.equal(store._closed, true);
    assert.doesNotThrow(() => store.close());
    assert.equal(store._closed, true);
  } finally {
    store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("VctStore - async jobs lifecycle, PID reconciliation, legacy DB migration, disk freshness, and storyboard invalidation", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-store-async-"));
  const env = makeIsolatedEnv(tmpRoot);
  const worktree = path.join(tmpRoot, "workspace");
  const dbPath = path.join(worktree, ".vct", "vct.db");
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  // Seed legacy vct.db without new async job columns
  const legacyDb = new DatabaseSync(dbPath);
  legacyDb.exec(`
    CREATE TABLE jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id TEXT NOT NULL,
      worktree TEXT NOT NULL,
      tool TEXT NOT NULL,
      engine TEXT,
      status TEXT NOT NULL,
      input_path TEXT,
      output_path TEXT,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      metadata_json TEXT,
      created_at TEXT NOT NULL
    );
  `);
  legacyDb.close();

  const store = new VctStore({ dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, env, cwd: worktree });
  try {
    const jobCols = store.db.prepare("PRAGMA table_info(jobs)").all().map((c) => c.name);
    for (const col of ["updated_at", "pid", "stage", "progress_pct", "log_path", "heartbeat_at"]) {
      assert.equal(jobCols.includes(col), true, `Expected migrated column ${col}`);
    }

    const aliveJobId = store.createJob({
      sessionId: "s-live",
      worktree,
      tool: "vct_render",
      engine: "hyperframes",
      pid: process.pid,
      stage: "queued",
      progressPct: 0,
      logPath: path.join(worktree, ".vct", "logs", "live.log")
    });
    const updated = store.updateJob(aliveJobId, { stage: "encoding", progressPct: 55 });
    assert.equal(updated.status, "running");
    assert.equal(updated.stage, "encoding");
    assert.equal(updated.progress_pct, 55);

    // Dead PID transitions running -> error automatically on getJob & listJobs
    const deadJobId = store.createJob({
      sessionId: "s-dead",
      worktree,
      tool: "vct_voiceover",
      pid: 9999999,
      stage: "synthesizing",
      progressPct: 30
    });
    const reconciled = store.getJob(deadJobId);
    assert.equal(reconciled.status, "error");
    assert.equal(reconciled.stage, "crashed");
    assert.match(JSON.parse(reconciled.metadata_json).error, /9999999/);

    assert.equal(store.listJobs({ worktree, tool: "vct_render", status: "running" }).length, 1);
    assert.equal(store.listJobs({ worktree, status: "error" }).length, 1);

    // Disk-vs-SQLite freshness for brand and script
    store.setBrandSystem(worktree, BRAND_TEMPLATES.creator, { writeFiles: true });
    const brandPath = path.join(worktree, ".vct", "brand-design-system.json");
    const editedBrand = { ...BRAND_TEMPLATES.creator, name: "Disk Edited Brand", updatedAt: new Date(Date.now() + 5000).toISOString() };
    fs.writeFileSync(brandPath, JSON.stringify(editedBrand, null, 2), "utf8");
    const freshBrand = store.getBrandSystem(worktree);
    assert.equal(freshBrand.source, "workspace-file");
    assert.equal(freshBrand.brand.name, "Disk Edited Brand");

    store.setProjectScript(worktree, {
      version: 1,
      title: "Initial",
      targetWpm: 150,
      segments: [{ id: "s1", title: "Hook", text: "Hello world." }],
      updatedAt: new Date().toISOString()
    });
    const scriptPath = path.join(worktree, ".vct", "script.json");
    const editedScript = {
      version: 1,
      title: "Disk Edited Script",
      targetWpm: 150,
      segments: [{ id: "s1", title: "Hook", text: "Edited on disk." }],
      updatedAt: new Date(Date.now() + 5000).toISOString()
    };
    fs.writeFileSync(scriptPath, JSON.stringify(editedScript, null, 2), "utf8");
    const freshScript = store.getProjectScript(worktree);
    assert.equal(freshScript.source, "workspace-file");
    assert.equal(freshScript.script.title, "Disk Edited Script");

    // Invalidate last_storyboard_at when .vct/storyboard.json is absent from disk
    store.upsertProject({ worktree, lastStoryboardAt: new Date().toISOString() });
    const proj = store.getProject(worktree);
    assert.equal(proj.last_storyboard_at, null);
  } finally {
    store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("VctStore.close - closes db and sets _closed=true even when _globalStore.close throws", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-store-close-err-"));
  const env = makeIsolatedEnv(tmpRoot);
  const store = new VctStore({ dbPath: path.join(tmpRoot, "vct.db"), globalDbPath: env.VCT_GLOBAL_DB_PATH, env, cwd: tmpRoot });
  const gs = store.getGlobalStore();
  const origClose = gs.close.bind(gs);
  try {
    gs.close = () => {
      throw new Error("global close failure");
    };
    assert.throws(() => store.close(), /global close failure/);
    assert.equal(store._closed, true);
    assert.equal(store._globalStore, null);
    assert.throws(() => store.db.prepare("SELECT 1").get(), /not open/i);
    assert.doesNotThrow(() => store.close());
  } finally {
    origClose();
    if (!store._closed) store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
