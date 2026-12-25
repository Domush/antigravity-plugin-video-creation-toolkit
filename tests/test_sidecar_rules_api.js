import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VctGlobalStore, VctStore } from "../lib/store.js";
import { GLOBAL_RULE_ID_OFFSET } from "../lib/store-schema.js";
import { registerSidecarActionRoutes } from "../lib/studio-events.js";
import { createRuleActionHandlers } from "../lib/studio-rules-actions.js";
import { BASE_SECURITY_HEADERS } from "../sidecars/studio/handlers.mjs";
import { startStudioServer } from "../sidecars/studio/server.mjs";
import { REPO_ROOT, createStubDoctorReport, makeIsolatedEnv } from "./helpers/studio_test_helpers.js";

async function postJson(baseUrl, route, body) {
  const res = await fetch(`${baseUrl}${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  const data = await res.json();
  return { status: res.status, data };
}

test("registerSidecarActionRoutes registers POST /api/rules/update and POST /api/rules/delete parity", async () => {
  const registered = new Map();
  const app = {
    api(route, handler, method) {
      registered.set(`${method} ${route}`, handler);
    }
  };
  const wrapSidecarJson = (label, fn) => async (data) => ({ label, payload: await fn(data) });
  const overrides = {
    postUpdateLearnedRule: (d) => ({ ok: true, updatedId: d.id }),
    postDeleteLearnedRule: (d) => ({ ok: true, deletedId: d.id })
  };
  const handlers = new Proxy(overrides, {
    get(target, prop) {
      if (Object.hasOwn(target, prop)) return target[prop];
      return () => ({});
    }
  });

  registerSidecarActionRoutes(app, wrapSidecarJson, handlers);
  assert.equal(registered.has("POST /api/rules/update"), true);
  assert.equal(registered.has("POST /api/rules/delete"), true);

  const upd = await registered.get("POST /api/rules/update")({ id: 42 });
  const del = await registered.get("POST /api/rules/delete")({ id: 42 });
  assert.deepEqual(upd, { label: "POST /api/rules/update", payload: { ok: true, updatedId: 42 } });
  assert.deepEqual(del, { label: "POST /api/rules/delete", payload: { ok: true, deletedId: 42 } });
});

test("Standalone HTTP studio server serves static rule scripts and enforces rules CRUD API contracts", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-rules-api-"));
  const workspace = path.join(tmpRoot, "workspace");
  const vctDir = path.join(workspace, ".vct");
  const dbPath = path.join(vctDir, "vct.db");
  const env = makeIsolatedEnv(tmpRoot);
  let globalStore = null;
  let store = null;
  let serverHandle = null;

  try {
    fs.mkdirSync(vctDir, { recursive: true });
    globalStore = new VctGlobalStore({ dbPath: env.VCT_GLOBAL_DB_PATH, env });
    store = new VctStore({ cwd: workspace, dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, globalStore, env });
    store.ensureLibraryInitialized(workspace);
    store.createSeries(workspace, { id: "shorts", name: "Shorts" });

    const globalRule = store.addLearnedRule({
      scope: "global",
      worktree: workspace,
      category: "audio",
      timestampRef: "0:02",
      ruleText: "Global initial rule."
    });
    const seriesRule = store.addLearnedRule({
      scope: "series",
      worktree: workspace,
      seriesId: "shorts",
      category: "captions",
      timestampRef: "0:10",
      ruleText: "Series initial rule."
    });

    serverHandle = await startStudioServer({
      cwd: workspace,
      store,
      port: 0,
      lockWorkspace: false,
      forceStandalone: true,
      env,
      doctorRunner: async () => createStubDoctorReport()
    });

    // Static routes /clipboard.js and /rules-view.js return 200 with BASE_SECURITY_HEADERS
    for (const staticRoute of ["/clipboard.js", "/rules-view.js"]) {
      const res = await fetch(`${serverHandle.url}${staticRoute}`);
      assert.equal(res.status, 200, `Expected 200 for ${staticRoute}`);
      assert.match(res.headers.get("content-type") || "", /application\/javascript/);
      for (const [hdr, expectedVal] of Object.entries(BASE_SECURITY_HEADERS)) {
        assert.equal(res.headers.get(hdr.toLowerCase()), expectedVal, `Missing header ${hdr} on ${staticRoute}`);
      }
      const expectedBody = fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", staticRoute.slice(1)), "utf8");
      assert.equal(await res.text(), expectedBody);
    }

    // Method not allowed on GET
    const getUpd = await fetch(`${serverHandle.url}/api/rules/update`);
    assert.equal(getUpd.status, 405);
    const getDel = await fetch(`${serverHandle.url}/api/rules/delete`);
    assert.equal(getDel.status, 405);

    // Valid partial update + clear timestamp
    const upd1 = await postJson(serverHandle.url, "/api/rules/update", {
      id: seriesRule.id,
      scope: "series",
      seriesId: "shorts",
      ruleText: "Series updated rule.",
      timestampRef: null
    });
    assert.equal(upd1.status, 200);
    assert.equal(upd1.data.ok, true);
    assert.equal(upd1.data.rule.id, seriesRule.id);
    assert.equal(upd1.data.rule.scope, "series");
    assert.equal(upd1.data.rule.seriesId, "shorts");
    assert.equal(upd1.data.rule.category, "captions");
    assert.equal(upd1.data.rule.timestampRef, null);
    assert.equal(upd1.data.rule.ruleText, "Series updated rule.");
    assert.match(upd1.data.rule.updatedAt, /^\d{4}-\d{2}-\d{2}T/);

    // DEF-06: mismatched scope="project" or "series" with a global ID on initialized workspace returns 404 (not 400)
    const mismatchProjUpd = await postJson(serverHandle.url, "/api/rules/update", {
      id: globalRule.id,
      scope: "project",
      ruleText: "Wrong scope"
    });
    assert.equal(mismatchProjUpd.status, 404);
    const mismatchSeriesUpd = await postJson(serverHandle.url, "/api/rules/update", {
      id: globalRule.id,
      scope: "series",
      seriesId: "shorts",
      ruleText: "Wrong scope"
    });
    assert.equal(mismatchSeriesUpd.status, 404);
    const mismatchProjDel = await postJson(serverHandle.url, "/api/rules/delete", {
      id: globalRule.id,
      scope: "project"
    });
    assert.equal(mismatchProjDel.status, 404);
    const mismatchSeriesDel = await postJson(serverHandle.url, "/api/rules/delete", {
      id: globalRule.id,
      scope: "series",
      seriesId: "shorts"
    });
    assert.equal(mismatchSeriesDel.status, 404);

    // DEF-12: invalid/non-canonical IDs return 400
    for (const badId of [" 1 ", "1.0", "1e2", 0, -1, "abc"]) {
      const rUpd = await postJson(serverHandle.url, "/api/rules/update", { id: badId, ruleText: "Valid" });
      assert.equal(rUpd.status, 400, `Expected 400 for update id=${String(badId)}`);
      const rDel = await postJson(serverHandle.url, "/api/rules/delete", { id: badId });
      assert.equal(rDel.status, 400, `Expected 400 for delete id=${String(badId)}`);
    }

    // Missing IDs (both project < offset and global > offset) return 404 on update and delete
    const missingProjectId = seriesRule.id + 1000;
    const missingGlobalId = globalRule.id + 1000;
    assert.ok(missingProjectId < GLOBAL_RULE_ID_OFFSET);
    assert.ok(missingGlobalId > GLOBAL_RULE_ID_OFFSET);
    for (const missingId of [missingProjectId, missingGlobalId]) {
      assert.equal((await postJson(serverHandle.url, "/api/rules/update", { id: missingId, ruleText: "Missing" })).status, 404);
      assert.equal((await postJson(serverHandle.url, "/api/rules/delete", { id: missingId })).status, 404);
    }

    // Invalid patches & scope return 400
    assert.equal((await postJson(serverHandle.url, "/api/rules/update", { id: seriesRule.id, ruleText: "   " })).status, 400);
    assert.equal((await postJson(serverHandle.url, "/api/rules/update", { id: seriesRule.id, category: "  " })).status, 400);
    assert.equal((await postJson(serverHandle.url, "/api/rules/update", { id: seriesRule.id })).status, 400);
    assert.equal((await postJson(serverHandle.url, "/api/rules/update", { id: seriesRule.id, scope: "invalid", ruleText: "x" })).status, 400);
    assert.equal((await postJson(serverHandle.url, "/api/rules/delete", { id: seriesRule.id, scope: "invalid" })).status, 400);

    // Valid delete returns 200 { ok: true, id, removed: true }
    const delRes = await postJson(serverHandle.url, "/api/rules/delete", {
      id: seriesRule.id,
      scope: "series",
      seriesId: "shorts"
    });
    assert.equal(delRes.status, 200);
    assert.deepEqual(delRes.data, { ok: true, id: seriesRule.id, removed: true });
    assert.equal(store.listLearnedRules({ scope: "series", worktree: workspace, seriesId: "shorts" }).length, 0);
  } finally {
    if (serverHandle) await serverHandle.close();
    if (store) store.close();
    if (globalStore) globalStore.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Global-only workspace (no .vct/) updates and deletes global rule IDs without creating .vct/", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-rules-global-"));
  const workspace = path.join(tmpRoot, "uninitialized-ws");
  const env = makeIsolatedEnv(tmpRoot);
  fs.mkdirSync(workspace, { recursive: true });
  let globalStore = null;
  let serverHandle = null;

  try {
    globalStore = new VctGlobalStore({ dbPath: env.VCT_GLOBAL_DB_PATH, env });
    const rule = globalStore.addGlobalRule({
      category: "pacing",
      timestampRef: "0:08",
      ruleText: "Keep cuts under 3 seconds."
    });

    const handlers = createRuleActionHandlers({
      resolveWorkspace: () => workspace,
      getStoreForWorkspace: () => {
        throw new Error("getStoreForWorkspace must not be called for global-only rules");
      },
      getGlobalStore: () => globalStore
    });
    const directUpd = handlers.postUpdateLearnedRule({
      id: rule.id,
      scope: "all",
      ruleText: "Keep cuts under 2.5 seconds."
    });
    assert.equal(directUpd.ok, true);
    assert.equal(directUpd.rule.ruleText, "Keep cuts under 2.5 seconds.");
    assert.equal(directUpd.rule.seriesId, null);
    assert.match(directUpd.rule.updatedAt, /^\d{4}-\d{2}-\d{2}T/);

    serverHandle = await startStudioServer({
      cwd: workspace,
      store: null,
      port: 0,
      lockWorkspace: false,
      forceStandalone: true,
      env,
      doctorRunner: async () => createStubDoctorReport()
    });

    const httpUpd = await postJson(serverHandle.url, "/api/rules/update", {
      id: rule.id,
      ruleText: "Keep cuts crisp."
    });
    assert.equal(httpUpd.status, 200);
    assert.equal(httpUpd.data.rule.ruleText, "Keep cuts crisp.");

    const httpDel = await postJson(serverHandle.url, "/api/rules/delete", { id: rule.id });
    assert.equal(httpDel.status, 200);
    assert.deepEqual(httpDel.data, { ok: true, id: rule.id, removed: true });
    assert.equal(fs.existsSync(path.join(workspace, ".vct")), false);
    assert.equal(globalStore.countGlobalRules(), 0);
  } finally {
    if (serverHandle) await serverHandle.close();
    if (globalStore) globalStore.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
