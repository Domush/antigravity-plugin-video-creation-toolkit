import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "../lib/sqlite-runtime.js";
import { LibraryNotFoundError, resolveSeriesPaths } from "../lib/library-paths.js";
import { formatToolResultMarkdown } from "../lib/format.js";
import { VctGlobalStore, VctStore } from "../lib/store.js";
import { GLOBAL_RULE_ID_OFFSET, initGlobalSchema, initStoreSchema } from "../lib/store-schema.js";
import { TOOL_DEFINITIONS } from "../lib/tool-schemas.js";
import { createBrandTools } from "../lib/tools-brand.js";
import { makeIsolatedEnv } from "./helpers/studio_test_helpers.js";

function withTempWorkspace(prefix, fn) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const workspace = path.join(tmpRoot, "workspace");
  const env = makeIsolatedEnv(tmpRoot);
  fs.mkdirSync(workspace, { recursive: true });
  return Promise.resolve()
    .then(() => fn({ tmpRoot, workspace, env }))
    .finally(() => {
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    });
}

function createVctStorePair(workspace, env) {
  const dbPath = path.join(workspace, ".vct", "vct.db");
  const globalStore = new VctGlobalStore({ dbPath: env.VCT_GLOBAL_DB_PATH, env });
  const store = new VctStore({ cwd: workspace, dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, globalStore, env });
  return { store, globalStore };
}

function tryCreateSymlink(target, linkPath, type = "file") {
  try {
    fs.symlinkSync(target, linkPath, type);
    return true;
  } catch (err) {
    if (err?.code === "EPERM" || err?.code === "EACCES") return false;
    throw err;
  }
}

test("DEF-02: vct_brand inputSchema exposes rule_* actions and allows null timestamp to clear timestamp_ref", () => {
  const brandTool = TOOL_DEFINITIONS.find((t) => t.name === "vct_brand");
  assert.ok(brandTool, "Expected vct_brand tool definition");
  for (const ruleAct of ["rule_add", "rule_list", "rule_update", "rule_remove", "rule_audit", "rule_dedup"]) {
    assert.ok(brandTool.inputSchema.properties.action.enum.includes(ruleAct), `Missing ${ruleAct}`);
  }
  assert.deepEqual(brandTool.inputSchema.properties.timestamp.type, ["string", "null"]);
  assert.ok(brandTool.inputSchema.properties.scope.enum.includes("project"));
  assert.ok(brandTool.inputSchema.properties.scope.enum.includes("series"));
  assert.ok(brandTool.inputSchema.properties.scope.enum.includes("global"));
  assert.ok(brandTool.inputSchema.properties.scope.enum.includes("all"));
});

test("VctStore learned rules CRUD across global, project, and series scopes with atomic Markdown sync", async () => {
  await withTempWorkspace("vct-rules-crud-", ({ workspace, env }) => {
    const { store, globalStore } = createVctStorePair(workspace, env);
    try {
      store.ensureLibraryInitialized(workspace);
      const series = store.createSeries(workspace, { id: "explainers", name: "Explainers" });
      assert.equal(series.id, "explainers");

      const globalRule = store.addLearnedRule({
        scope: "global",
        worktree: workspace,
        category: "Audio",
        timestampRef: "0:05",
        ruleText: "Normalize narration to -14 LUFS."
      });
      const projectRule = store.addLearnedRule({
        scope: "project",
        worktree: workspace,
        category: "Captions",
        timestampRef: "0:12",
        ruleText: "Keep captions inside the bottom safe zone."
      });
      const seriesRule = store.addLearnedRule({
        scope: "series",
        worktree: workspace,
        seriesId: "explainers",
        category: "Pacing",
        timestampRef: "0:30",
        ruleText: "Hold title card for 1.8 seconds."
      });

      assert.ok(globalRule.id > GLOBAL_RULE_ID_OFFSET);
      assert.equal(globalRule.updated_at, null);
      assert.equal(projectRule.updated_at, null);
      assert.equal(seriesRule.updated_at, null);
      assert.equal(projectRule.category, "captions");
      assert.equal(seriesRule.series_id, "explainers");

      // Partial updates: text-only, category-only, timestamp-only, clear with "" and null
      const p1 = store.updateLearnedRule(projectRule.id, {
        scope: "project",
        worktree: workspace,
        ruleText: "  Keep captions strictly above bottom 18%.  "
      });
      assert.equal(p1.rule_text, "Keep captions strictly above bottom 18%.");
      assert.equal(p1.category, "captions");
      assert.equal(p1.timestamp_ref, "0:12");
      assert.match(p1.updated_at, /^\d{4}-\d{2}-\d{2}T/);

      const p2 = store.updateLearnedRule(projectRule.id, {
        scope: "project",
        worktree: workspace,
        category: "LAYOUT"
      });
      assert.equal(p2.category, "layout");
      assert.equal(p2.rule_text, "Keep captions strictly above bottom 18%.");

      const p3 = store.updateLearnedRule(projectRule.id, {
        scope: "project",
        worktree: workspace,
        timestampRef: "0:42"
      });
      assert.equal(p3.timestamp_ref, "0:42");

      const pClearedEmpty = store.updateLearnedRule(projectRule.id, {
        scope: "project",
        worktree: workspace,
        timestampRef: ""
      });
      assert.equal(pClearedEmpty.timestamp_ref, null);

      const gUpdated = store.updateLearnedRule(globalRule.id, {
        scope: "global",
        worktree: workspace,
        ruleText: "Normalize speech to -16 LUFS.",
        timestampRef: null
      });
      assert.equal(gUpdated.rule_text, "Normalize speech to -16 LUFS.");
      assert.equal(gUpdated.timestamp_ref, null);
      assert.match(gUpdated.updated_at, /^\d{4}-\d{2}-\d{2}T/);

      const sUpdated = store.updateLearnedRule(seriesRule.id, {
        scope: "series",
        worktree: workspace,
        seriesId: "explainers",
        ruleText: "Hold title card for 2.2 seconds."
      });
      assert.equal(sUpdated.rule_text, "Hold title card for 2.2 seconds.");
      assert.match(sUpdated.updated_at, /^\d{4}-\d{2}-\d{2}T/);

      // Markdown synced on update
      const projectMdPath = path.join(workspace, ".vct", "LEARNED_RULES.md");
      const seriesMdPath = resolveSeriesPaths(workspace, "explainers").learnedRulesPath;
      const projectMd = fs.readFileSync(projectMdPath, "utf8");
      const seriesMd = fs.readFileSync(seriesMdPath, "utf8");
      assert.match(projectMd, /\[layout\]/);
      assert.match(projectMd, /Keep captions strictly above bottom 18%\./);
      assert.doesNotMatch(projectMd, /\(0:42\)/);
      assert.match(seriesMd, /Hold title card for 2\.2 seconds\./);

      // Remove across all 3 scopes & verify Markdown regeneration
      assert.equal(store.removeLearnedRule(globalRule.id, { scope: "global", worktree: workspace }), true);
      assert.equal(store.removeLearnedRule(projectRule.id, { scope: "project", worktree: workspace }), true);
      assert.equal(store.removeLearnedRule(seriesRule.id, { scope: "series", worktree: workspace, seriesId: "explainers" }), true);

      assert.equal(store.listLearnedRules({ scope: "all", worktree: workspace, seriesId: "explainers" }).length, 0);
      assert.match(fs.readFileSync(projectMdPath, "utf8"), /_No learned editing rules recorded yet\._/);
      assert.match(fs.readFileSync(seriesMdPath, "utf8"), /_No learned editing rules recorded yet\._/);
    } finally {
      store.close();
      globalStore.close();
    }
  });
});

test("schema migrations idempotently add updated_at column to legacy global and project DBs", async () => {
  await withTempWorkspace("vct-rules-migrate-", ({ tmpRoot }) => {
    const projectDbPath = path.join(tmpRoot, "legacy-project.db");
    const globalDbPath = path.join(tmpRoot, "legacy-global.db");
    const projectDb = new DatabaseSync(projectDbPath);
    const globalDb = new DatabaseSync(globalDbPath);
    try {
      const legacyTableSql = `
        CREATE TABLE learned_rules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          scope TEXT NOT NULL,
          worktree TEXT NOT NULL,
          category TEXT NOT NULL,
          timestamp_ref TEXT,
          rule_text TEXT NOT NULL,
          created_at TEXT NOT NULL
        );
      `;
      projectDb.exec(legacyTableSql);
      globalDb.exec(legacyTableSql);
      projectDb
        .prepare("INSERT INTO learned_rules(scope, worktree, category, timestamp_ref, rule_text, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run("project", tmpRoot, "general", "0:03", "Legacy project rule.", "2026-01-01T00:00:00.000Z");
      globalDb
        .prepare("INSERT INTO learned_rules(scope, worktree, category, timestamp_ref, rule_text, created_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run("global", "*", "audio", null, "Legacy global rule.", "2026-01-01T00:00:00.000Z");

      // Run migrations twice to verify idempotency
      initStoreSchema(projectDb);
      initStoreSchema(projectDb);
      initGlobalSchema(globalDb);
      initGlobalSchema(globalDb);

      const projCols = projectDb.prepare("PRAGMA table_info(learned_rules)").all().map((c) => c.name);
      const globCols = globalDb.prepare("PRAGMA table_info(learned_rules)").all().map((c) => c.name);
      assert.equal(projCols.includes("updated_at"), true);
      assert.equal(projCols.includes("series_id"), true);
      assert.equal(globCols.includes("updated_at"), true);
      assert.equal(globCols.includes("series_id"), true);

      const projRow = projectDb.prepare("SELECT * FROM learned_rules WHERE rule_text = ?").get("Legacy project rule.");
      const globRow = globalDb.prepare("SELECT * FROM learned_rules WHERE rule_text = ?").get("Legacy global rule.");
      assert.equal(projRow.updated_at, null);
      assert.equal(globRow.updated_at, null);
      assert.ok(projRow.id < GLOBAL_RULE_ID_OFFSET);
      assert.ok(globRow.id > GLOBAL_RULE_ID_OFFSET);
    } finally {
      projectDb.close();
      globalDb.close();
    }
  });
});

test("DEF-03: symlinked series LEARNED_RULES.md rejects BEFORE mutating SQLite row", async (t) => {
  await withTempWorkspace("vct-rules-def03-", ({ tmpRoot, workspace, env }) => {
    const { store, globalStore } = createVctStorePair(workspace, env);
    try {
      store.ensureLibraryInitialized(workspace);
      store.createSeries(workspace, { id: "docs", name: "Docs" });
      const rule = store.addLearnedRule({
        scope: "series",
        worktree: workspace,
        seriesId: "docs",
        category: "layout",
        ruleText: "Original series rule."
      });
      const seriesMd = resolveSeriesPaths(workspace, "docs").learnedRulesPath;
      const outsideTarget = path.join(tmpRoot, "outside-rules.md");
      fs.writeFileSync(outsideTarget, "DO NOT TOUCH", "utf8");
      fs.unlinkSync(seriesMd);
      if (!tryCreateSymlink(outsideTarget, seriesMd, "file")) {
        t.skip("Symlink creation not permitted (EPERM/EACCES)");
        return;
      }

      assert.throws(() => {
        store.updateLearnedRule(rule.id, {
          scope: "series",
          worktree: workspace,
          seriesId: "docs",
          ruleText: "Should never be persisted."
        });
      }, /symlink|symbolic link|outside|contain/i);

      const persisted = store.db.prepare("SELECT rule_text, updated_at FROM learned_rules WHERE id = ?").get(rule.id);
      assert.equal(persisted.rule_text, "Original series rule.");
      assert.equal(persisted.updated_at, null);
      assert.equal(fs.readFileSync(outsideTarget, "utf8"), "DO NOT TOUCH");
    } finally {
      store.close();
      globalStore.close();
    }
  });
});

test("DEF-04 & DEF-12: invalid IDs and no-op update patches throw TypeError without creating .vct/", async () => {
  await withTempWorkspace("vct-rules-def04-", async ({ workspace, env }) => {
    const globalStore = new VctGlobalStore({ dbPath: env.VCT_GLOBAL_DB_PATH, env });
    const dummyStore = {
      ensureLibraryInitialized() {
        throw new Error("ensureLibraryInitialized must not be called for invalid input");
      },
      updateLearnedRule() {
        throw new Error("updateLearnedRule must not be called for invalid input");
      },
      removeLearnedRule() {
        throw new Error("removeLearnedRule must not be called for invalid input");
      },
      readWorkspacePointer() {
        return null;
      }
    };
    const tools = createBrandTools({
      store: dummyStore,
      roStore: dummyStore,
      getCwd: () => workspace,
      getSessionId: () => "sess-test"
    });
    const badIds = [null, undefined, 0, -1, -5, 1.5, NaN, "abc", " 1 ", "1.0", "1e2"];
    try {
      for (const badId of badIds) {
        await assert.rejects(
          () => tools.vct_brand({ action: "rule_update", id: badId, rule: "Valid text" }),
          (err) => err instanceof TypeError && /positive integer id/i.test(err.message),
          `Expected TypeError for rule_update id=${String(badId)}`
        );
        await assert.rejects(
          () => tools.vct_brand({ action: "rule_remove", id: badId }),
          (err) => err instanceof TypeError && /positive integer id/i.test(err.message),
          `Expected TypeError for rule_remove id=${String(badId)}`
        );
        assert.throws(
          () => globalStore.updateGlobalRule(badId, { ruleText: "Valid" }),
          TypeError
        );
        assert.throws(
          () => globalStore.removeGlobalRule(badId),
          TypeError
        );
      }

      // Empty / no-op patch
      await assert.rejects(
        () => tools.vct_brand({ action: "rule_update", id: 1 }),
        (err) => err instanceof TypeError && /at least one field/i.test(err.message)
      );
      await assert.rejects(
        () => tools.vct_brand({ action: "rule_update", id: 1, rule: "   " }),
        (err) => err instanceof TypeError && /non-empty string/i.test(err.message)
      );
      await assert.rejects(
        () => tools.vct_brand({ action: "rule_update", id: 1, category: "  " }),
        (err) => err instanceof TypeError && /non-empty string/i.test(err.message)
      );
      assert.equal(fs.existsSync(path.join(workspace, ".vct")), false);
    } finally {
      globalStore.close();
    }
  });
});

test("DEF-05: global delete and nonexistent-ID delete bypass symlinked .vct/LEARNED_RULES.md", async (t) => {
  await withTempWorkspace("vct-rules-def05-", ({ tmpRoot, workspace, env }) => {
    const { store, globalStore } = createVctStorePair(workspace, env);
    try {
      store.ensureLibraryInitialized(workspace);
      const globalRule = store.addLearnedRule({
        scope: "global",
        worktree: workspace,
        category: "audio",
        ruleText: "Global rule deletable despite project symlink."
      });
      const projectMd = path.join(workspace, ".vct", "LEARNED_RULES.md");
      const outsideTarget = path.join(tmpRoot, "outside-proj.md");
      fs.writeFileSync(outsideTarget, "SAFE", "utf8");
      if (fs.existsSync(projectMd)) fs.unlinkSync(projectMd);
      if (!tryCreateSymlink(outsideTarget, projectMd, "file")) {
        t.skip("Symlink creation not permitted (EPERM/EACCES)");
        return;
      }

      const missingProjectId = 1000;
      const missingGlobalId = globalRule.id + 1000;
      assert.ok(missingProjectId < GLOBAL_RULE_ID_OFFSET);
      assert.ok(missingGlobalId > GLOBAL_RULE_ID_OFFSET);
      assert.equal(store.removeLearnedRule(missingProjectId, { scope: "all", worktree: workspace }), false);
      assert.equal(store.removeLearnedRule(missingGlobalId, { scope: "all", worktree: workspace }), false);
      assert.equal(store.removeLearnedRule(globalRule.id, { scope: "all", worktree: workspace }), true);
      assert.equal(globalStore.countGlobalRules(), 0);
      assert.equal(fs.readFileSync(outsideTarget, "utf8"), "SAFE");
    } finally {
      store.close();
      globalStore.close();
    }
  });
});

test("vct_brand rule_update/rule_remove error contracts, cross-scope isolation, and formatLearn output", async () => {
  await withTempWorkspace("vct-rules-tool-", async ({ workspace, env }) => {
    const { store, globalStore } = createVctStorePair(workspace, env);
    try {
      store.ensureLibraryInitialized(workspace);
      store.createSeries(workspace, { id: "alpha", name: "Alpha" });
      store.createSeries(workspace, { id: "beta", name: "Beta" });
      const tools = createBrandTools({
        store,
        roStore: store,
        getCwd: () => workspace,
        getSessionId: () => "sess-learn"
      });

      const gAdded = await tools.vct_brand({ action: "rule_add", scope: "global", category: "audio", rule: "Global rule A" });
      const sAdded = await tools.vct_brand({
        action: "rule_add",
        scope: "series",
        seriesId: "alpha",
        category: "captions",
        timestamp: "0:15",
        rule: "Alpha rule"
      });

      // Cross-scope mismatch leaves target intact
      await assert.rejects(
        () => tools.vct_brand({ action: "rule_update", scope: "project", id: gAdded.added.id, rule: "Wrong scope" }),
        (err) => err instanceof LibraryNotFoundError && err.code === "RULE_NOT_FOUND"
      );
      await assert.rejects(
        () => tools.vct_brand({ action: "rule_update", scope: "series", seriesId: "beta", id: sAdded.added.id, rule: "Wrong series" }),
        (err) => err instanceof LibraryNotFoundError && err.code === "RULE_NOT_FOUND"
      );
      assert.equal(
        store.removeLearnedRule(gAdded.added.id, { scope: "project", worktree: workspace }),
        false
      );
      assert.equal(
        store.removeLearnedRule(sAdded.added.id, { scope: "series", worktree: workspace, seriesId: "beta" }),
        false
      );

      // Missing ID contracts (both project < offset and global > offset)
      const missingProjectId = sAdded.added.id + 1000;
      const missingGlobalId = gAdded.added.id + 1000;
      assert.ok(missingProjectId < GLOBAL_RULE_ID_OFFSET);
      assert.ok(missingGlobalId > GLOBAL_RULE_ID_OFFSET);
      for (const missingId of [missingProjectId, missingGlobalId]) {
        await assert.rejects(
          () => tools.vct_brand({ action: "rule_update", id: missingId, rule: "Missing" }),
          (err) => err instanceof LibraryNotFoundError && err.code === "RULE_NOT_FOUND"
        );
        const removedMissing = await tools.vct_brand({ action: "rule_remove", id: missingId });
        assert.equal(removedMissing.removed, false);
        assert.equal(removedMissing.id, missingId);
      }

      // Update and formatLearn output
      const updatedRes = await tools.vct_brand({
        action: "rule_update",
        scope: "series",
        seriesId: "alpha",
        id: sAdded.added.id,
        timestamp: "0:45",
        rule: "Updated alpha rule."
      });
      assert.equal(updatedRes.action, "rule_update");
      assert.equal(updatedRes.scope, "series");
      assert.equal(updatedRes.seriesId, "alpha");
      assert.equal(updatedRes.updated.timestamp_ref, "0:45");

      const formatted = formatToolResultMarkdown("vct_brand", updatedRes);
      assert.equal(
        formatted,
        [
          "## vct_brand (Rule Updated)",
          "",
          `- **ID:** ${updatedRes.id}`,
          "- **Scope:** series",
          "- **Category:** captions",
          "- **Timestamp:** `0:45`",
          "- **Rule:** Updated alpha rule."
        ].join("\n")
      );
    } finally {
      store.close();
      globalStore.close();
    }
  });
});
