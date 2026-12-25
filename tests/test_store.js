import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "../lib/sqlite-runtime.js";
import { resolveBundleProfile } from "../lib/presets.js";
import {
  VctGlobalStore,
  VctStore,
  VctStoreRegistry,
  createReadOnlyStoreView,
  deleteRuntimeCacheEntry,
  getRuntimeCacheEntry,
  migrateLegacyProfileIfNeeded,
  normalizeWorktree,
  pruneExpiredRuntimeCache,
  resolveProfilePaths,
  setRuntimeCacheEntry
} from "../lib/store.js";
import {
  loadProfileRecord,
  saveProfileRecord
} from "../lib/store-profiles.js";
import { GLOBAL_RULE_ID_OFFSET, initStoreSchema } from "../lib/store-schema.js";

function createStoreEnv(t, prefix = "vct-store-") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const worktree = path.join(root, "workspace");
  const dbPath = path.join(worktree, ".vct", "vct.db");
  const globalDbPath = path.join(root, "global.db");
  fs.mkdirSync(worktree, { recursive: true });
  const env = {
    VCT_GLOBAL_DB_PATH: globalDbPath,
    VCT_CONFIG_PATH: path.join(root, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(root, "active-workspace.json")
  };
  const openHandles = [];
  t.after(() => {
    for (const h of openHandles) {
      if (typeof h._closed === "boolean") {
        if (!h._closed) h.close();
      } else {
        try {
          h.close();
        } catch (err) {
          if (!/not open/i.test(err?.message || "")) throw err;
        }
      }
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    worktree,
    dbPath,
    globalDbPath,
    env,
    openStore(opts = {}) {
      const store = new VctStore({ dbPath, globalDbPath, env, cwd: worktree, ...opts });
      openHandles.push(store);
      return store;
    },
    track(handle) {
      openHandles.push(handle);
      return handle;
    }
  };
}

test("store-profiles - non-destructive v1 disk migration leaves legacy file byte-identical and ignores corrupt v1 afterwards", (t) => {
  const ctx = createStoreEnv(t, "vct-store-mig-");
  const paths = resolveProfilePaths(ctx.worktree);
  fs.mkdirSync(paths.vctDir, { recursive: true });

  const v1Payload = JSON.stringify({
    schemaVersion: 1,
    id: "dev-technical",
    name: "Legacy Dev Studio",
    aspectRatio: "1:1",
    colors: { accent: "#38BDF8" },
    captions: { enabled: false, style: "karaoke" },
    sfx: { whooshDb: -22, riserDb: -10 }
  }, null, 2);
  fs.writeFileSync(paths.legacyBrandPath, v1Payload, "utf8");
  const originalBytes = fs.readFileSync(paths.legacyBrandPath);

  const store = ctx.openStore();
  // peekProfile is strictly side-effect-free before migration
  const peeked = store.peekProfile(ctx.worktree);
  assert.equal(peeked.source, "legacy-v1-pending-migration");
  assert.equal(peeked.needsMigration, true);
  assert.equal(peeked.profile, null);
  assert.equal(fs.existsSync(paths.profilePath), false);
  assert.equal(fs.existsSync(paths.markdownPath), false);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS c FROM profiles").get().c, 0);

  // loadProfile triggers non-destructive migration
  const loaded = store.loadProfile(ctx.worktree);
  assert.equal(loaded.source, "migrated-v1");
  assert.equal(loaded.schemaVersion, 2);
  assert.equal(loaded.profile.name, "Legacy Dev Studio");
  assert.equal(loaded.profile.format.resolution, "1080x1080");
  assert.equal(loaded.profile.theme.colors.accent, "#38BDF8");
  assert.equal(loaded.profile.theme.captions.style, "none");
  assert.equal(loaded.profile.editorial.sfx.transitionDb, -10);
  assert.equal(fs.existsSync(paths.profilePath), true);
  assert.equal(fs.existsSync(paths.markdownPath), true);
  assert.deepEqual(fs.readFileSync(paths.legacyBrandPath), originalBytes);

  const project = store.getProject(ctx.worktree);
  assert.equal(project.profile_path, paths.profilePath);

  // Subsequent load ignores corrupt v1 file once profile.json exists
  fs.writeFileSync(paths.legacyBrandPath, "{not-valid-json", "utf8");
  const reloaded = store.loadProfile(ctx.worktree);
  assert.equal(reloaded.profile.name, "Legacy Dev Studio");
  assert.equal(reloaded.schemaVersion, 2);

  // Repeated migration call is a no-op
  const repeat = migrateLegacyProfileIfNeeded(store.db, ctx.worktree);
  assert.equal(repeat.migrated, false);
});

test("store-schema - atomic idempotent SQLite brand_systems and projects.brand_path migration", (t) => {
  const ctx = createStoreEnv(t, "vct-store-sqlmig-");
  const legacyDbPath = path.join(ctx.root, "legacy.db");
  const db = ctx.track(new DatabaseSync(legacyDbPath));
  const wtKey = normalizeWorktree(ctx.worktree);
  const legacyBrandPath = path.join(ctx.worktree, ".vct", "brand-design-system.json");

  db.exec(`
    CREATE TABLE projects (
      worktree TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      active_engine TEXT NOT NULL,
      brand_path TEXT,
      last_storyboard_at TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE brand_systems (
      worktree TEXT PRIMARY KEY,
      config_json TEXT NOT NULL,
      source_videos_json TEXT,
      updated_at TEXT NOT NULL
    );
  `);
  db.prepare("INSERT INTO projects VALUES (?, ?, ?, ?, ?, ?)").run(
    wtKey, "Legacy SQL", "hyperframes", legacyBrandPath, null, "2026-01-01T00:00:00.000Z"
  );
  db.prepare("INSERT INTO brand_systems VALUES (?, ?, ?, ?)").run(
    wtKey,
    JSON.stringify({ id: "creator", name: "SQL Migrated", aspectRatio: "21:9" }),
    JSON.stringify(["ref1.mp4"]),
    "2026-01-01T00:00:00.000Z"
  );

  initStoreSchema(db);
  const proj = db.prepare("SELECT profile_path FROM projects WHERE worktree = ?").get(wtKey);
  assert.equal(proj.profile_path, path.join(ctx.worktree, ".vct", "profile.json"));
  const prof = db.prepare("SELECT schema_version, active_bundle, profile_json, source_videos_json FROM profiles WHERE worktree = ?").get(wtKey);
  assert.equal(prof.schema_version, 2);
  assert.equal(prof.active_bundle, "creator");
  assert.equal(JSON.parse(prof.profile_json).format.resolution, "2560x1080");
  assert.deepEqual(JSON.parse(prof.source_videos_json), ["ref1.mp4"]);

  // Second run is idempotent
  initStoreSchema(db);
  assert.equal(db.prepare("SELECT COUNT(*) AS c FROM profiles").get().c, 1);

  // Corrupt legacy brand_systems row aborts atomically without marking migration complete
  const badDb = ctx.track(new DatabaseSync(path.join(ctx.root, "corrupt-legacy.db")));
  badDb.exec(`
    CREATE TABLE projects (worktree TEXT PRIMARY KEY, name TEXT NOT NULL, active_engine TEXT NOT NULL, brand_path TEXT, last_storyboard_at TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE brand_systems (worktree TEXT PRIMARY KEY, config_json TEXT NOT NULL, source_videos_json TEXT, updated_at TEXT NOT NULL);
  `);
  badDb.prepare("INSERT INTO brand_systems VALUES (?, ?, ?, ?)").run(wtKey, "{bad", null, "2026-01-01T00:00:00.000Z");
  assert.throws(() => initStoreSchema(badDb), /Failed to parse legacy brand_systems\.config_json/);
  assert.equal(badDb.prepare("SELECT COUNT(*) AS c FROM profiles").get().c, 0);
  assert.equal(badDb.prepare("SELECT value FROM meta WHERE key = 'schema_v2_profile_migrated'").get(), undefined);
});

test("store - saveProfile, peekProfile, pure getProject, and reconcileProjectStoryboard", (t) => {
  const ctx = createStoreEnv(t, "vct-store-proj-");
  const store = ctx.openStore();
  const profile = resolveBundleProfile("tech-promo");

  const saved = store.saveProfile(ctx.worktree, profile, { sourceVideos: ["demo.mp4"], writeFiles: true });
  assert.equal(saved.schemaVersion, 2);
  assert.equal(saved.activeBundle, "tech-promo");
  assert.equal(fs.existsSync(saved.profilePath), true);
  assert.equal(fs.existsSync(saved.markdownPath), true);

  // peekProfile reads without modifying updated_at or SQLite
  const beforeRow = store.db.prepare("SELECT updated_at FROM profiles WHERE worktree = ?").get(normalizeWorktree(ctx.worktree));
  const peeked = store.peekProfile(ctx.worktree);
  assert.equal(peeked.activeBundle, "tech-promo");
  assert.equal(peeked.needsMigration, false);
  const afterRow = store.db.prepare("SELECT updated_at FROM profiles WHERE worktree = ?").get(normalizeWorktree(ctx.worktree));
  assert.equal(afterRow.updated_at, beforeRow.updated_at);

  // pure getProject reports null last_storyboard_at without mutating SQLite
  const stamp = "2026-06-01T12:00:00.000Z";
  store.upsertProject({ worktree: ctx.worktree, activeEngine: "hyperframes", lastStoryboardAt: stamp });
  const viewed = store.getProject(ctx.worktree);
  assert.equal(viewed.last_storyboard_at, null);
  const rawBefore = store.db.prepare("SELECT last_storyboard_at FROM projects WHERE worktree = ?").get(normalizeWorktree(ctx.worktree));
  assert.equal(rawBefore.last_storyboard_at, stamp);

  // reconcileProjectStoryboard persists NULL
  const reconciled = store.reconcileProjectStoryboard(ctx.worktree);
  assert.equal(reconciled.last_storyboard_at, null);
  const rawAfter = store.db.prepare("SELECT last_storyboard_at FROM projects WHERE worktree = ?").get(normalizeWorktree(ctx.worktree));
  assert.equal(rawAfter.last_storyboard_at, null);
});

test("store-profiles - transactional rollback restores SQLite and disk files when persistence fails", (t) => {
  const ctx = createStoreEnv(t, "vct-store-rollback-");
  const store = ctx.openStore();
  const paths = resolveProfilePaths(ctx.worktree);
  const initial = resolveBundleProfile("neutral");
  store.saveProfile(ctx.worktree, initial, { writeFiles: true });
  const originalJson = fs.readFileSync(paths.profilePath, "utf8");
  const originalMd = fs.readFileSync(paths.markdownPath, "utf8");

  const next = resolveBundleProfile("creator", { name: "Should Roll Back" });
  // 1) ensureProject failure rolls back SQLite transaction without modifying disk files
  assert.throws(
    () => saveProfileRecord(store.db, ctx.worktree, next, {
      writeFiles: true,
      ensureProject: () => { throw new Error("simulated project link failure"); }
    }),
    /simulated project link failure/
  );
  assert.equal(loadProfileRecord(store.db, ctx.worktree).profile.name, initial.name);
  assert.equal(fs.readFileSync(paths.profilePath, "utf8"), originalJson);
  assert.equal(fs.readFileSync(paths.markdownPath, "utf8"), originalMd);

  // 2) Pre-existing BRAND.md directory collision leaves no partial profile.json or SQLite row
  const freshDir = path.join(ctx.root, "fresh-rollback");
  fs.mkdirSync(path.join(freshDir, ".vct", "BRAND.md", "blocker"), { recursive: true });
  const freshPaths = resolveProfilePaths(freshDir);
  assert.throws(
    () => saveProfileRecord(store.db, freshDir, next, {
      writeFiles: true,
      ensureProject: (wt, p) => store.upsertProject({ worktree: wt, profilePath: p })
    }),
    (err) => err?.code === "EISDIR"
  );
  assert.equal(fs.existsSync(freshPaths.profilePath), false);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS c FROM profiles WHERE worktree = ?").get(normalizeWorktree(freshDir)).c, 0);
});

test("store - VctStoreRegistry reuses stores case-insensitively on Windows and closes cleanly", (t) => {
  const ctx = createStoreEnv(t, "vct-store-reg-");
  const wsA = path.join(ctx.root, "CaseTest");
  const wsB = process.platform === "win32" ? path.join(ctx.root, "casetest") : wsA;
  fs.mkdirSync(wsA, { recursive: true });
  const reg = new VctStoreRegistry(null, { env: ctx.env });
  try {
    assert.equal(reg.hasStore(wsA), false);
    const storeA = reg.getStore(wsA);
    assert.equal(reg.hasStore(wsB), true);
    const storeB = reg.getStore(wsB);
    assert.equal(storeA, storeB);

    const wsOther = path.join(ctx.root, "Other");
    fs.mkdirSync(wsOther, { recursive: true });
    const storeOther = reg.getStore(wsOther);
    reg.closeExcept(wsA);
    assert.equal(storeOther._closed, true);
    assert.equal(storeA._closed, false);
  } finally {
    reg.closeAll();
  }
});

test("store-cache - global default, custom dbPath isolation, readOnlyIfMissing, TTL, strict ISO validation, and prune()", (t) => {
  const ctx = createStoreEnv(t, "vct-store-cache-");
  const customDbPath = path.join(ctx.root, "custom-cache.db");
  const missingDbPath = path.join(ctx.root, "never-created.db");

  // readOnlyIfMissing must not create a DB file on cache miss
  assert.equal(getRuntimeCacheEntry("k", { dbPath: missingDbPath }), null);
  assert.equal(fs.existsSync(missingDbPath), false);
  assert.equal(deleteRuntimeCacheEntry("k", { dbPath: missingDbPath }), 0);
  assert.equal(pruneExpiredRuntimeCache({ dbPath: missingDbPath }), 0);

  // Global default via env.VCT_GLOBAL_DB_PATH
  const baseMs = Date.parse("2026-06-01T00:00:00.000Z");
  setRuntimeCacheEntry("global-key", { ok: true }, 5000, { env: ctx.env, nowMs: baseMs });
  assert.deepEqual(getRuntimeCacheEntry("global-key", { env: ctx.env, nowMs: baseMs + 1000 }), { ok: true });
  assert.equal(getRuntimeCacheEntry("global-key", { env: ctx.env, nowMs: baseMs + 5000 }), null);

  // Custom dbPath isolation: only runtime_cache table created, no projects/profiles/learned_rules
  setRuntimeCacheEntry("iso", { n: 7 }, 60_000, { dbPath: customDbPath, nowMs: baseMs });
  const isoDb = ctx.track(new DatabaseSync(customDbPath));
  const tables = isoDb.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  assert.deepEqual(tables, ["runtime_cache"]);

  // Strict ISO-8601 expires_at validation rejects corrupt timestamps
  isoDb.prepare("INSERT INTO runtime_cache(key, value_json, expires_at, updated_at) VALUES (?, ?, ?, ?)").run(
    "bad-ts", "{}", "not-a-date", "2026-06-01T00:00:00.000Z"
  );
  assert.throws(
    () => getRuntimeCacheEntry("bad-ts", { dbPath: customDbPath, nowMs: baseMs }),
    /Corrupt runtime_cache expires_at timestamp/
  );
  assert.throws(
    () => pruneExpiredRuntimeCache({ dbPath: customDbPath, nowMs: baseMs }),
    /Corrupt runtime_cache expires_at timestamp/
  );

  assert.throws(() => setRuntimeCacheEntry("", { a: 1 }, null, { env: ctx.env }), { name: "TypeError" });
  assert.throws(() => setRuntimeCacheEntry("k", { a: 1 }, -5, { env: ctx.env }), { name: "TypeError" });
  assert.throws(() => setRuntimeCacheEntry("k", undefined, null, { env: ctx.env }), { name: "TypeError" });
  assert.throws(() => getRuntimeCacheEntry("k", { scope: "invalid" }), { name: "TypeError" });

  // VctStore.prune() cleans expired entries in BOTH workspace DB and global DB
  const store = ctx.openStore();
  const pastIso = new Date(Date.now() - 60_000).toISOString();
  store.db.prepare("INSERT INTO runtime_cache(key, value_json, expires_at, updated_at) VALUES (?, ?, ?, ?)").run(
    "ws-exp", "{}", pastIso, pastIso
  );
  store.getGlobalStore().db.prepare("INSERT INTO runtime_cache(key, value_json, expires_at, updated_at) VALUES (?, ?, ?, ?)").run(
    "gl-exp", "{}", pastIso, pastIso
  );
  const pruned = store.prune({ maxJobAgeDays: 60, maxDatabaseSizeMB: 250 });
  assert.equal(pruned.deletedCache, 2);
});

test("store-rules & countRules - global/project isolation, disjoint IDs, and strict validation", (t) => {
  const ctx = createStoreEnv(t, "vct-store-rules-");
  const store = ctx.openStore();

  const pRule = store.addLearnedRule({ scope: "project", category: "Audio", ruleText: "Keep -14 LUFS" });
  const gRule = store.addLearnedRule({ scope: "global", category: "Pacing", ruleText: "Tighten hooks" });
  assert.equal(pRule.id < GLOBAL_RULE_ID_OFFSET, true);
  assert.equal(gRule.id > GLOBAL_RULE_ID_OFFSET, true);
  assert.equal(pRule.category, "audio");
  assert.equal(gRule.category, "pacing");
  assert.equal(store.countRules(ctx.worktree), 2);
  assert.equal(store.getStats(ctx.worktree).totalRules, 2);

  assert.throws(() => store.addLearnedRule({ ruleText: "   " }), { name: "TypeError" });
  assert.throws(() => store.addLearnedRule({ scope: "team", ruleText: "ok" }), { name: "TypeError" });
  assert.throws(() => store.addLearnedRule({ category: "   ", ruleText: "ok" }), { name: "TypeError" });
  assert.throws(() => store.addLearnedRule({ timestampRef: 123, ruleText: "ok" }), { name: "TypeError" });
  assert.throws(() => store.listLearnedRules({ scope: "bad" }), { name: "TypeError" });
  assert.throws(() => store.listLearnedRules({ limit: 0 }), { name: "TypeError" });
  assert.throws(() => store.listLearnedRules({ limit: 501 }), { name: "TypeError" });
  assert.throws(() => store.removeLearnedRule(0), { name: "TypeError" });
  assert.throws(() => store.removeLearnedRule(1.5), { name: "TypeError" });

  assert.equal(store.removeLearnedRule(pRule.id, { scope: "project" }), true);
  assert.equal(store.removeLearnedRule(gRule.id, { scope: "global" }), true);
  assert.equal(store.countRules(ctx.worktree), 0);
});

test("createReadOnlyStoreView - getStats().totalJobs === 0 parity and zero workspace mutations", (t) => {
  const ctx = createStoreEnv(t, "vct-store-ro-");
  const roDir = path.join(ctx.root, "clean-ro");
  fs.mkdirSync(roDir, { recursive: true });
  const globalStore = ctx.track(new VctGlobalStore({ dbPath: ctx.globalDbPath, env: ctx.env }));
  globalStore.addGlobalRule({ category: "style", ruleText: "Consistent margins" });

  const view = createReadOnlyStoreView(roDir, { env: ctx.env, getGlobalStore: () => globalStore });
  const stats = view.getStats();
  assert.equal(stats.totalJobs, 0);
  assert.equal(stats.totalRules, 1);
  assert.equal(stats.dbSizeBytes, 0);
  assert.equal(stats.hasProfile, false);
  assert.equal(stats.needsProfileMigration, false);
  assert.equal(fs.existsSync(path.join(roDir, ".vct")), false);
  assert.equal(view.peekProfile(), null);
  assert.equal(view.loadProfile(), null);
  assert.deepEqual(view.listJobs(), []);
  assert.equal(view.getJob(1), null);
});

test("loadProfileRecord - sub-ms mtimeMs Math.ceil avoids repeat writes and BEGIN IMMEDIATE guards concurrency", (t) => {
  const ctx = createStoreEnv(t, "vct-store-conc-");
  const store = ctx.openStore();
  const key = normalizeWorktree(ctx.worktree);
  const paths = resolveProfilePaths(ctx.worktree);
  const baseProfile = resolveBundleProfile("creator", { name: "Base Disk Profile" });
  saveProfileRecord(store.db, ctx.worktree, baseProfile, {
    ensureProject: (wt, p) => store.upsertProject({ worktree: wt, profilePath: p })
  });

  const origRow = store.db.prepare("SELECT updated_at FROM profiles WHERE worktree = ?").get(key);
  const baseMs = Date.parse(origRow.updated_at);
  const subMs = baseMs + 0.6;
  const subMsIso = new Date(Math.ceil(subMs)).toISOString();
  const origFstatSync = fs.fstatSync;
  const origExecDesc = Object.getOwnPropertyDescriptor(store.db, "exec");
  const origExec = store.db.exec.bind(store.db);
  const restoreExec = () => {
    if (origExecDesc) Object.defineProperty(store.db, "exec", origExecDesc);
    else delete store.db.exec;
  };
  const txLog = [];

  // 1. Sub-millisecond mtimeMs > dbMs syncs once with Math.ceil(mtimeMs), then returns sqlite without a write.
  try {
    fs.fstatSync = (...args) => {
      const stat = origFstatSync.apply(fs, args);
      return Object.assign(Object.create(Object.getPrototypeOf(stat)), stat, { mtimeMs: subMs });
    };
    store.db.exec = (sql) => { txLog.push(sql); return origExec(sql); };
    const first = loadProfileRecord(store.db, ctx.worktree);
    assert.equal(first.source, "workspace-file");
    assert.equal(first.updatedAt, subMsIso);
    assert.deepEqual(txLog, ["BEGIN IMMEDIATE;", "COMMIT;"]);

    txLog.length = 0;
    const second = loadProfileRecord(store.db, ctx.worktree);
    assert.equal(second.source, "sqlite");
    assert.equal(second.updatedAt, subMsIso);
    assert.deepEqual(txLog, []);
  } finally {
    fs.fstatSync = origFstatSync;
    restoreExec();
  }

  // 2. Concurrent newer DB row arriving before BEGIN IMMEDIATE is preserved (no overwrite).
  const futureDate = new Date(Math.ceil(subMs) + 5000);
  fs.utimesSync(paths.profilePath, futureDate, futureDate);
  const newerProfile = resolveBundleProfile("creator", { name: "Concurrent Newer Profile" });
  const newerIso = new Date(futureDate.getTime() + 15000).toISOString();
  let injected = false;
  try {
    store.db.exec = (sql) => {
      const res = origExec(sql);
      if (sql === "BEGIN IMMEDIATE;" && !injected) {
        injected = true;
        store.db.prepare("UPDATE profiles SET profile_json = ?, updated_at = ? WHERE worktree = ?").run(
          JSON.stringify(newerProfile, null, 2), newerIso, key
        );
      }
      return res;
    };
    const loaded = loadProfileRecord(store.db, ctx.worktree);
    assert.equal(loaded.source, "sqlite");
    assert.equal(loaded.profile.name, "Concurrent Newer Profile");
    assert.equal(loaded.updatedAt, newerIso);
  } finally {
    restoreExec();
  }
  const keptRow = store.db.prepare("SELECT profile_json, updated_at FROM profiles WHERE worktree = ?").get(key);
  assert.equal(JSON.parse(keptRow.profile_json).name, "Concurrent Newer Profile");
  assert.equal(keptRow.updated_at, newerIso);

  // 3. Concurrent deleted DB row inside BEGIN IMMEDIATE is not resurrected.
  const newerDisk = new Date(Date.parse(newerIso) + 5000);
  fs.utimesSync(paths.profilePath, newerDisk, newerDisk);
  let deleted = false;
  try {
    store.db.exec = (sql) => {
      const res = origExec(sql);
      if (sql === "BEGIN IMMEDIATE;" && !deleted) {
        deleted = true;
        store.db.prepare("DELETE FROM profiles WHERE worktree = ?").run(key);
      }
      return res;
    };
    const loaded = loadProfileRecord(store.db, ctx.worktree);
    assert.equal(loaded.source, "workspace-file");
    assert.deepEqual(loaded.sourceVideos, []);
    assert.equal(loaded.updatedAt, new Date(Math.ceil(fs.statSync(paths.profilePath).mtimeMs)).toISOString());
  } finally {
    restoreExec();
  }
  assert.equal(store.db.prepare("SELECT * FROM profiles WHERE worktree = ?").get(key), undefined);
  assert.equal(Object.hasOwn(store.db, "exec"), false);
});
