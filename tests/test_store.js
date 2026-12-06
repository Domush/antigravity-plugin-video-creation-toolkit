import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { BRAND_TEMPLATES, VctStore } from "../lib/store.js";

test("VctStore - brand systems, project metadata, and disk artifact sync", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-store-brand-"));
  const dbPath = path.join(tmpRoot, "vct.db");
  const worktree = path.join(tmpRoot, "workspace");
  fs.mkdirSync(worktree, { recursive: true });

  const store = new VctStore({ dbPath, cwd: worktree });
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
  const dbPath = path.join(tmpRoot, "vct.db");
  const worktreeA = path.join(tmpRoot, "projA");
  const worktreeB = path.join(tmpRoot, "projB");
  fs.mkdirSync(worktreeA, { recursive: true });
  fs.mkdirSync(worktreeB, { recursive: true });

  const store = new VctStore({ dbPath, cwd: worktreeA });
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
  const dbPath = path.join(tmpRoot, "vct.db");
  const store = new VctStore({ dbPath, cwd: tmpRoot });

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
  const dbPath = path.join(tmpRoot, "vct.db");
  const store = new VctStore({ dbPath, cwd: tmpRoot });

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
  const dbPath = path.join(tmpRoot, "vct.db");
  const worktree = path.join(tmpRoot, "ws");
  const vctDir = path.join(worktree, ".vct");
  fs.mkdirSync(vctDir, { recursive: true });

  const corruptBrandPath = path.join(vctDir, "brand-design-system.json");
  fs.writeFileSync(corruptBrandPath, "{corrupt json", "utf8");

  const store = new VctStore({ dbPath, cwd: worktree });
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
