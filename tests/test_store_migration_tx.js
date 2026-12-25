import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "../lib/sqlite-runtime.js";
import { runWithTransactionalProfileFiles } from "../lib/profile-file-io.js";
import { migrateV1ToV2 } from "../lib/profile-migration.js";
import { ProfileMigrationError } from "../lib/profile-schema.js";
import {
  loadProfileRecord,
  migrateLegacyProfileIfNeeded,
  resolveProfilePaths,
  saveProfileRecord
} from "../lib/store-profiles.js";
import { initStoreSchema, normalizeWorktree } from "../lib/store-schema.js";
import { VctStore } from "../lib/store.js";
import {
  EXTENDED_V1_COLORS,
  makeExtendedV1Fixture
} from "./helpers/v1_profile_fixture.js";

function withTempWorkspace(t, prefix = "vct-mig-tx-") {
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
    const errors = [];
    try {
      for (const h of openHandles) {
        try {
          if (typeof h._closed === "boolean") {
            if (!h._closed) h.close();
          } else {
            h.close();
          }
        } catch (err) {
          if (typeof h._closed === "boolean" || !/not open/i.test(err?.message || "")) {
            errors.push(err);
          }
        }
      }
    } finally {
      try {
        fs.rmSync(root, { recursive: true, force: true });
      } catch (rmErr) {
        errors.push(rmErr);
      }
    }
    if (errors.length === 1) throw errors[0];
    if (errors.length > 1) throw new AggregateError(errors, "Multiple teardown errors during temp workspace cleanup");
  });
  return {
    root,
    worktree,
    dbPath,
    globalDbPath,
    env,
    track(handle) {
      openHandles.push(handle);
      return handle;
    }
  };
}

function seedLegacySchema(db) {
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
}

function insertLegacyRow(db, { worktree, config, sourceVideos = null, updatedAt = "2026-12-01T12:00:00.000Z" }) {
  db.prepare(
    "INSERT INTO projects(worktree, name, active_engine, brand_path, updated_at) VALUES (?, ?, ?, ?, ?)"
  ).run(worktree, "Legacy Project", "hyperframes", path.join(worktree, ".vct", "brand-design-system.json"), updatedAt);
  db.prepare(
    "INSERT INTO brand_systems(worktree, config_json, source_videos_json, updated_at) VALUES (?, ?, ?, ?)"
  ).run(worktree, JSON.stringify(config), sourceVideos === null ? null : JSON.stringify(sourceVideos), updatedAt);
}

test("store-schema - initStoreSchema and new VctStore migrate extended v1 brand_systems row atomically", (t) => {
  const ctx = withTempWorkspace(t);
  fs.mkdirSync(path.dirname(ctx.dbPath), { recursive: true });
  const key = normalizeWorktree(ctx.worktree);
  const v1 = makeExtendedV1Fixture();
  const sourceVideos = ["https://example.invalid/ref-a", "https://example.invalid/ref-b"];
  const updatedAt = "2026-12-01T15:30:00.000Z";

  const rawDb = new DatabaseSync(ctx.dbPath);
  try {
    seedLegacySchema(rawDb);
    insertLegacyRow(rawDb, { worktree: key, config: v1, sourceVideos, updatedAt });
  } finally {
    rawDb.close();
  }

  const store = ctx.track(new VctStore({ dbPath: ctx.dbPath, globalDbPath: ctx.globalDbPath, env: ctx.env, cwd: ctx.worktree }));
  const row = store.db.prepare("SELECT * FROM profiles WHERE worktree = ?").get(key);
  assert.equal(row.schema_version, 2);
  assert.equal(row.active_bundle, null);
  assert.equal(row.updated_at, updatedAt);
  assert.deepEqual(JSON.parse(row.source_videos_json), sourceVideos);

  const profile = JSON.parse(row.profile_json);
  assert.equal(profile.schemaVersion, 2);
  assert.equal(Object.keys(profile.theme.colors).length, 21);
  assert.deepEqual(profile.theme.colors, EXTENDED_V1_COLORS);
  assert.equal(profile.format.resolution, "1080x1920");
  assert.equal(profile.format.maxDurationSec, 120);
  assert.equal(profile.theme.captions.position, "safe-lower");

  const metaRow = store.db.prepare("SELECT value FROM meta WHERE key = 'schema_v2_profile_migrated'").get();
  assert.equal(Number.isFinite(Date.parse(metaRow.value)), true);

  const projRow = store.db.prepare("SELECT profile_path FROM projects WHERE worktree = ?").get(key);
  assert.equal(path.basename(projRow.profile_path), "profile.json");
});

test("store-schema - failing brand_systems migration names row.worktree and rolls back meta and profiles", (t) => {
  const ctx = withTempWorkspace(t);
  const db = ctx.track(new DatabaseSync(":memory:"));
  seedLegacySchema(db);

  const goodWorktree = path.join(ctx.root, "good-project");
  const badWorktree = path.join(ctx.root, "broken-sentinel-project");
  insertLegacyRow(db, { worktree: goodWorktree, config: makeExtendedV1Fixture() });
  insertLegacyRow(db, {
    worktree: badWorktree,
    config: makeExtendedV1Fixture({ resolution: "" })
  });

  assert.throws(
    () => initStoreSchema(db),
    (err) =>
      err instanceof ProfileMigrationError &&
      err.code === "INVALID_RESOLUTION" &&
      err.message.includes(badWorktree) &&
      err.message.includes("resolution")
  );

  const profileCount = db.prepare("SELECT COUNT(*) AS c FROM profiles").get().c;
  const metaRow = db.prepare("SELECT value FROM meta WHERE key = 'schema_v2_profile_migrated'").get();
  assert.equal(profileCount, 0);
  assert.equal(metaRow, undefined);

  // Project ALTER TABLE and path rewrite in the same transaction must also have rolled back.
  const projectCols = new Set(db.prepare("PRAGMA table_info(projects)").all().map((col) => col.name));
  assert.equal(projectCols.has("profile_path"), false);
  const goodProj = db.prepare("SELECT brand_path FROM projects WHERE worktree = ?").get(goodWorktree);
  assert.equal(path.basename(goodProj.brand_path), "brand-design-system.json");
});

test("store-profiles - failing legacy disk migration names legacyBrandPath and leaves disk/DB clean", (t) => {
  const ctx = withTempWorkspace(t);
  const store = ctx.track(new VctStore({ dbPath: ctx.dbPath, globalDbPath: ctx.globalDbPath, env: ctx.env, cwd: ctx.worktree }));
  const paths = resolveProfilePaths(ctx.worktree);
  fs.mkdirSync(paths.vctDir, { recursive: true });
  fs.writeFileSync(
    paths.legacyBrandPath,
    JSON.stringify(makeExtendedV1Fixture({ maxDurationSec: -10 }), null, 2),
    "utf8"
  );

  assert.throws(
    () => migrateLegacyProfileIfNeeded(store.db, ctx.worktree),
    (err) =>
      err instanceof ProfileMigrationError &&
      err.code === "INVALID_MAX_DURATION" &&
      err.message.includes(paths.legacyBrandPath) &&
      err.message.includes("maxDurationSec")
  );

  assert.equal(fs.existsSync(paths.profilePath), false);
  assert.equal(fs.existsSync(paths.markdownPath), false);
  const profileCount = store.db.prepare("SELECT COUNT(*) AS c FROM profiles").get().c;
  assert.equal(profileCount, 0);
});

test("profile-file-io - captures snapshots strictly after BEGIN IMMEDIATE and avoids restore on snapshot error", (t) => {
  const ctx = withTempWorkspace(t);
  const paths = resolveProfilePaths(ctx.worktree);
  fs.mkdirSync(paths.vctDir, { recursive: true });
  const originalJson = JSON.stringify({ sentinel: "before-tx" }, null, 2) + "\n";
  const originalMd = "# Original Brand\n";
  fs.writeFileSync(paths.profilePath, originalJson, "utf8");
  fs.writeFileSync(paths.markdownPath, originalMd, "utf8");

  const validProfile = migrateV1ToV2(makeExtendedV1Fixture());
  const events = [];
  const origReadFileSync = fs.readFileSync;
  fs.readFileSync = function patchedRead(target, ...rest) {
    if (target === paths.profilePath) events.push("snapshot:profile.json");
    if (target === paths.markdownPath) events.push("snapshot:BRAND.md");
    return origReadFileSync.call(this, target, ...rest);
  };
  try {
    const fakeDb = { exec: (sql) => events.push(sql) };
    const result = runWithTransactionalProfileFiles(fakeDb, paths, {
      writeFiles: true,
      validatedProfile: validProfile,
      persistDb: () => {
        events.push("persistDb");
        return { key: "k1", activeBundle: null };
      }
    });
    assert.equal(result.key, "k1");
    assert.deepEqual(events, [
      "BEGIN IMMEDIATE;",
      "snapshot:profile.json",
      "snapshot:BRAND.md",
      "persistDb",
      "COMMIT;"
    ]);
  } finally {
    fs.readFileSync = origReadFileSync;
  }

  // Now simulate snapshot failure (EACCES) and prove ROLLBACK runs without restoring/touching stale files.
  fs.writeFileSync(paths.profilePath, originalJson, "utf8");
  fs.writeFileSync(paths.markdownPath, originalMd, "utf8");
  const snapEvents = [];
  let persistCalled = false;
  let renameCalled = false;
  let unlinkCalled = false;
  const origRenameSync = fs.renameSync;
  const origUnlinkSync = fs.unlinkSync;
  fs.readFileSync = function patchedReadFail(target, ...rest) {
    if (target === paths.profilePath) {
      snapEvents.push("snapshot:profile.json");
      const err = new Error("Permission denied reading profile.json");
      err.code = "EACCES";
      throw err;
    }
    return origReadFileSync.call(this, target, ...rest);
  };
  fs.renameSync = function patchedRename(...args) {
    renameCalled = true;
    return origRenameSync.apply(this, args);
  };
  fs.unlinkSync = function patchedUnlink(...args) {
    unlinkCalled = true;
    return origUnlinkSync.apply(this, args);
  };
  try {
    const fakeDb = { exec: (sql) => snapEvents.push(sql) };
    assert.throws(
      () => runWithTransactionalProfileFiles(fakeDb, paths, {
        writeFiles: true,
        validatedProfile: validProfile,
        persistDb: () => {
          persistCalled = true;
          return { key: "k1" };
        }
      }),
      (err) => err.code === "EACCES" && err.message.includes("profile.json")
    );
  } finally {
    fs.readFileSync = origReadFileSync;
    fs.renameSync = origRenameSync;
    fs.unlinkSync = origUnlinkSync;
  }

  assert.deepEqual(snapEvents, ["BEGIN IMMEDIATE;", "snapshot:profile.json", "ROLLBACK;"]);
  assert.equal(persistCalled, false);
  assert.equal(renameCalled, false);
  assert.equal(unlinkCalled, false);
  assert.equal(fs.readFileSync(paths.profilePath, "utf8"), originalJson);
  assert.equal(fs.readFileSync(paths.markdownPath, "utf8"), originalMd);
});

test("profile-file-io - post-write error rolls back SQLite and restores original profile files", (t) => {
  const ctx = withTempWorkspace(t);
  const paths = resolveProfilePaths(ctx.worktree);
  fs.mkdirSync(paths.vctDir, { recursive: true });
  const originalJson = JSON.stringify({ sentinel: "keep-me" }, null, 2) + "\n";
  const originalMd = "# Keep Me\n";
  fs.writeFileSync(paths.profilePath, originalJson, "utf8");
  fs.writeFileSync(paths.markdownPath, originalMd, "utf8");

  const validProfile = migrateV1ToV2(makeExtendedV1Fixture());
  const txLog = [];
  const fakeDb = { exec: (sql) => txLog.push(sql) };
  const withFutureMtime = (st) =>
    Object.assign(Object.create(Object.getPrototypeOf(st)), st, { mtimeMs: Date.now() + 60_000 });
  const origStatSync = fs.statSync;
  fs.statSync = function patchedStat(target, ...rest) {
    if (target === paths.profilePath) {
      const st = origStatSync.call(this, target, ...rest);
      assert.equal(st.isFile(), true);
      return withFutureMtime(st);
    }
    return origStatSync.call(this, target, ...rest);
  };
  try {
    assert.throws(
      () => runWithTransactionalProfileFiles(fakeDb, paths, {
        writeFiles: true,
        validatedProfile: validProfile,
        persistDb: () => {
          txLog.push("persistDb");
          return { key: "k2" };
        },
        syncTimestamp: () => {
          txLog.push("syncTimestamp");
          throw new Error("syncTimestamp boom");
        }
      }),
      /syncTimestamp boom/
    );
  } finally {
    fs.statSync = origStatSync;
  }

  assert.deepEqual(txLog, ["BEGIN IMMEDIATE;", "persistDb", "syncTimestamp", "ROLLBACK;"]);
  assert.equal(fs.readFileSync(paths.profilePath, "utf8"), originalJson);
  assert.equal(fs.readFileSync(paths.markdownPath, "utf8"), originalMd);

  // When snapshots had existed: false, post-write failure must remove newly created profile.json and BRAND.md.
  const absentPaths = resolveProfilePaths(path.join(ctx.root, "absent-workspace"));
  assert.equal(fs.existsSync(absentPaths.profilePath), false);
  assert.equal(fs.existsSync(absentPaths.markdownPath), false);
  const absentTxLog = [];
  const absentDb = { exec: (sql) => absentTxLog.push(sql) };
  let existedDuringSync = { profile: false, markdown: false };
  fs.statSync = function patchedAbsentStat(target, ...rest) {
    if (target === absentPaths.profilePath) {
      const st = origStatSync.call(this, target, ...rest);
      assert.equal(st.isFile(), true);
      return withFutureMtime(st);
    }
    return origStatSync.call(this, target, ...rest);
  };
  try {
    assert.throws(
      () => runWithTransactionalProfileFiles(absentDb, absentPaths, {
        writeFiles: true,
        validatedProfile: validProfile,
        persistDb: () => {
          absentTxLog.push("persistDb");
          return { key: "k3" };
        },
        syncTimestamp: () => {
          existedDuringSync = {
            profile: fs.existsSync(absentPaths.profilePath),
            markdown: fs.existsSync(absentPaths.markdownPath)
          };
          absentTxLog.push("syncTimestamp");
          throw new Error("absent-file rollback boom");
        }
      }),
      /absent-file rollback boom/
    );
  } finally {
    fs.statSync = origStatSync;
  }

  assert.deepEqual(existedDuringSync, { profile: true, markdown: true });
  assert.deepEqual(absentTxLog, ["BEGIN IMMEDIATE;", "persistDb", "syncTimestamp", "ROLLBACK;"]);
  assert.equal(fs.existsSync(absentPaths.profilePath), false);
  assert.equal(fs.existsSync(absentPaths.markdownPath), false);
});

test("store-profiles - disk to SQLite sync commits both tables atomically and rolls back both on error", (t) => {
  const ctx = withTempWorkspace(t);
  const store = ctx.track(new VctStore({ dbPath: ctx.dbPath, globalDbPath: ctx.globalDbPath, env: ctx.env, cwd: ctx.worktree }));
  const key = normalizeWorktree(ctx.worktree);
  const paths = resolveProfilePaths(ctx.worktree);
  const initialProfile = migrateV1ToV2(makeExtendedV1Fixture({ name: "Initial Profile" }));
  saveProfileRecord(store.db, ctx.worktree, initialProfile, {
    writeFiles: true,
    ensureProject: (wt, profilePath) => store.upsertProject({ worktree: wt, profilePath })
  });

  const beforeProfileRow = store.db.prepare("SELECT profile_json, updated_at FROM profiles WHERE worktree = ?").get(key);
  const beforeProjectRow = store.db.prepare("SELECT updated_at FROM projects WHERE worktree = ?").get(key);

  const updatedProfile = migrateV1ToV2(makeExtendedV1Fixture({ name: "Updated Disk Profile" }));
  fs.writeFileSync(paths.profilePath, JSON.stringify(updatedProfile, null, 2) + "\n", "utf8");
  const futureDate = new Date(Date.parse(beforeProfileRow.updated_at) + 15000);
  fs.utimesSync(paths.profilePath, futureDate, futureDate);

  // Real SQLite trigger forces UPDATE projects to fail after upsertProfileRow succeeds.
  store.db.exec(`
    CREATE TRIGGER fail_project_update
    BEFORE UPDATE ON projects
    BEGIN
      SELECT RAISE(ABORT, 'injected-project-update-failure');
    END;
  `);

  const failTxLog = [];
  const origExecDescriptor = Object.getOwnPropertyDescriptor(store.db, "exec");
  assert.equal(Object.hasOwn(store.db, "exec"), false, "Expected store.db.exec to be inherited from prototype");
  const origExec = store.db.exec.bind(store.db);
  const restoreDbExec = () => {
    if (origExecDescriptor) Object.defineProperty(store.db, "exec", origExecDescriptor);
    else delete store.db.exec;
  };
  store.db.exec = (sql) => {
    failTxLog.push(sql);
    return origExec(sql);
  };
  try {
    assert.throws(
      () => loadProfileRecord(store.db, ctx.worktree),
      /injected-project-update-failure/
    );
  } finally {
    restoreDbExec();
  }
  assert.equal(Object.hasOwn(store.db, "exec"), false);

  assert.deepEqual(failTxLog, ["BEGIN IMMEDIATE;", "ROLLBACK;"]);
  const afterFailProfileRow = store.db.prepare("SELECT profile_json, updated_at FROM profiles WHERE worktree = ?").get(key);
  const afterFailProjectRow = store.db.prepare("SELECT updated_at FROM projects WHERE worktree = ?").get(key);
  assert.equal(afterFailProfileRow.profile_json, beforeProfileRow.profile_json);
  assert.equal(afterFailProfileRow.updated_at, beforeProfileRow.updated_at);
  assert.equal(afterFailProjectRow.updated_at, beforeProjectRow.updated_at);

  // Drop trigger and verify happy path wraps both updates in BEGIN IMMEDIATE / COMMIT.
  store.db.exec("DROP TRIGGER fail_project_update;");
  const okTxLog = [];
  store.db.exec = (sql) => {
    okTxLog.push(sql);
    return origExec(sql);
  };
  let loaded;
  try {
    loaded = loadProfileRecord(store.db, ctx.worktree);
  } finally {
    restoreDbExec();
  }
  assert.equal(Object.hasOwn(store.db, "exec"), false);

  assert.deepEqual(okTxLog, ["BEGIN IMMEDIATE;", "COMMIT;"]);
  assert.equal(loaded.source, "workspace-file");
  assert.equal(loaded.profile.name, "Updated Disk Profile");
  const committedProfileRow = store.db.prepare("SELECT profile_json, updated_at FROM profiles WHERE worktree = ?").get(key);
  const committedProjectRow = store.db.prepare("SELECT updated_at FROM projects WHERE worktree = ?").get(key);
  assert.equal(JSON.parse(committedProfileRow.profile_json).name, "Updated Disk Profile");
  assert.equal(committedProfileRow.updated_at, committedProjectRow.updated_at);
  assert.equal(Date.parse(committedProfileRow.updated_at) > Date.parse(beforeProfileRow.updated_at), true);
});
