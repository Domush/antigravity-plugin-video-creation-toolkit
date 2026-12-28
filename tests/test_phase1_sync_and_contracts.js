import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as sdk from "../lib/index.js";
import {
  RESOLUTION_MAX as CFG_MAX,
  RESOLUTION_MIN as CFG_MIN,
  RESOLUTION_RE as CFG_RE
} from "../lib/config.js";
import { validateProfile } from "../lib/profile-schema.js";
import { parseResolution } from "../lib/render-resolution.js";
import { syncLibraryFromDisk } from "../lib/library-sync.js";
import { WORKSPACE_SCHEMA_VERSION, resolveSeriesPaths, resolveVideoPaths, resolveWorkspaceLibraryPaths, writeFileAtomic } from "../lib/library-paths.js";
import { getSeriesRow, getVideoRow } from "../lib/store-library.js";
import {
  DEFAULT_JARGON_TERMS,
  buildJargonRegex,
  detectAudienceJargon,
  loadDefaultJargonTerms
} from "../lib/script-linter.js";
import { ASYNC_CAPABLE_TOOLS, TOOL_DEFINITIONS } from "../lib/tool-schemas.js";
import { AUDIO_TOOL_DEFINITIONS } from "../lib/tool-schemas-audio.js";
import { SCRIPT_TOOL_DEFINITIONS } from "../lib/tool-schemas-script.js";
import { PIPELINE_TOOL_DEFINITIONS } from "../lib/tool-schemas-pipeline.js";
import { createTools } from "../lib/tools.js";
import { createRouteTools } from "../lib/tools-route.js";
import { readActiveWorkspace, recordActiveWorkspace } from "../hooks/hook-utils.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";
import { normalizeWorktree } from "../lib/store-schema.js";
import { makeIsolatedEnv } from "./helpers/studio_test_helpers.js";

async function removeDirWithRetry(dirPath, { maxAttempts = 20, delayMs = 100 } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      return;
    } catch (err) {
      const retryable = err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "ENOTEMPTY";
      if (!retryable || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

function withTempWorkspace(prefix, fn) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const workspace = path.join(tmpRoot, "workspace");
  fs.mkdirSync(workspace, { recursive: true });
  const env = makeIsolatedEnv(tmpRoot);
  const store = new VctStore({
    cwd: workspace,
    dbPath: path.join(workspace, ".vct", "vct.db"),
    globalDbPath: env.VCT_GLOBAL_DB_PATH,
    env
  });
  store.saveProfile(workspace, resolveBundleProfile("creator"));
  return Promise.resolve()
    .then(() => fn({ tmpRoot, workspace, env, store }))
    .finally(async () => {
      try {
        const jobs = typeof store.listJobs === "function" ? store.listJobs(workspace, { limit: 50 }) : [];
        for (const job of jobs) {
          if (job?.status === "running" && Number.isInteger(job.pid) && job.pid > 0) {
            try { process.kill(job.pid); } catch { /* already exited */ }
          }
          if (Number.isInteger(job?.pid) && job.pid > 0) {
            await waitForProcessExit(job.pid, 4000);
          }
        }
      } finally {
        if (typeof store.close === "function") {
          store.close();
        }
      }
      await removeDirWithRetry(tmpRoot);
    });
}

function writeSeriesJson(workspace, dirName, overrides = {}) {
  const ts = "2026-12-01T00:00:00.000Z";
  const sp = resolveSeriesPaths(workspace, dirName);
  fs.mkdirSync(sp.videosDir, { recursive: true });
  const rec = {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    id: dirName,
    name: dirName,
    extends: null,
    status: "active",
    profileOverrides: {},
    createdAt: ts,
    updatedAt: ts,
    ...overrides
  };
  writeFileAtomic(sp.seriesJsonPath, JSON.stringify(rec, null, 2) + "\n");
  return rec;
}

function writeVideoJson(workspace, seriesDir, videoDir, overrides = {}) {
  const ts = "2026-12-01T00:00:00.000Z";
  const vp = resolveVideoPaths(workspace, seriesDir, videoDir);
  fs.mkdirSync(vp.videoDir, { recursive: true });
  const rec = {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    id: videoDir,
    seriesId: seriesDir,
    title: videoDir,
    status: "draft",
    sourceMediaRefs: [],
    profileOverrides: {},
    createdAt: ts,
    updatedAt: ts,
    ...overrides
  };
  writeFileAtomic(vp.videoJsonPath, JSON.stringify(rec, null, 2) + "\n");
  return rec;
}

async function waitForProcessExit(pid, timeoutMs = 4000) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
}

async function waitForJobTerminal(store, jobId, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = store.getJob(jobId);
    if (job && job.status !== "running") {
      await waitForProcessExit(job.pid);
      return job;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  const job = store.getJob(jobId);
  if (job?.pid) {
    try { process.kill(job.pid); } catch { /* exited */ }
    await waitForProcessExit(job.pid, 2000);
  }
  throw new Error(`Timed out waiting for async job #${jobId}`);
}

test("syncLibraryFromDisk fails fast on invalid store and syncs idempotently", async () => {
  assert.throws(() => syncLibraryFromDisk(null), TypeError);
  assert.throws(() => syncLibraryFromDisk({}), TypeError);

  await withTempWorkspace("vct-p1-sync-idem-", async ({ workspace, store }) => {
    store.ensureLibraryInitialized(workspace);
    writeSeriesJson(workspace, "alpha-series");
    writeVideoJson(workspace, "alpha-series", "ep-01");

    const first = syncLibraryFromDisk(store, workspace);
    assert.deepEqual(first.errors, []);
    assert.ok(first.syncedSeries.includes("alpha-series"));
    assert.ok(first.syncedVideos.some((v) => v.seriesId === "alpha-series" && v.videoId === "ep-01"));
    assert.equal(getSeriesRow(store.db, workspace, "alpha-series")?.id, "alpha-series");
    assert.equal(getVideoRow(store.db, workspace, "ep-01")?.seriesId, "alpha-series");

    const second = syncLibraryFromDisk(store, workspace);
    assert.deepEqual(second.errors, []);
    assert.deepEqual(second.syncedSeries, []);
    assert.deepEqual(second.syncedVideos, []);
    assert.ok(second.skipped.series >= 2);
    assert.ok(second.skipped.videos >= 2);
  });
});

test("syncLibraryFromDisk orders parent series before child and reconciles active pointer", async () => {
  await withTempWorkspace("vct-p1-sync-order-", async ({ workspace, store }) => {
    store.ensureLibraryInitialized(workspace);
    // Child lexicographically precedes parent
    writeSeriesJson(workspace, "aaa-child", { extends: "zzz-parent" });
    writeSeriesJson(workspace, "zzz-parent");
    writeVideoJson(workspace, "aaa-child", "ep-child");

    const ws = resolveWorkspaceLibraryPaths(workspace);
    writeFileAtomic(ws.workspacePath, JSON.stringify({
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      activeSeriesId: "aaa-child",
      activeVideoId: "ep-child",
      updatedAt: "2026-12-02T00:00:00.000Z"
    }, null, 2) + "\n");

    const res = syncLibraryFromDisk(store, workspace);
    assert.deepEqual(res.errors, []);
    const parentIdx = res.syncedSeries.indexOf("zzz-parent");
    const childIdx = res.syncedSeries.indexOf("aaa-child");
    assert.ok(parentIdx !== -1 && childIdx !== -1 && parentIdx < childIdx, "Parent must sync before child");

    const row = store.db.prepare("SELECT active_series_id, active_video_id FROM projects WHERE worktree = ?").get(normalizeWorktree(workspace));
    assert.equal(row.active_series_id, "aaa-child");
    assert.equal(row.active_video_id, "ep-child");
  });
});

test("syncLibraryFromDisk reports circular inheritance, id mismatches, and malformed JSON without crashing siblings", async () => {
  await withTempWorkspace("vct-p1-sync-err-", async ({ workspace, store }) => {
    store.ensureLibraryInitialized(workspace);
    writeSeriesJson(workspace, "good-series");
    writeVideoJson(workspace, "good-series", "good-video");
    writeVideoJson(workspace, "good-series", "bad-video-id", { id: "wrong-id" });
    writeVideoJson(workspace, "good-series", "bad-series-ref", { seriesId: "other-series" });

    writeSeriesJson(workspace, "mismatch-dir", { id: "different-id" });

    const badSp = resolveSeriesPaths(workspace, "malformed-series");
    fs.mkdirSync(badSp.seriesDir, { recursive: true });
    fs.writeFileSync(badSp.seriesJsonPath, "{ not valid json", "utf8");

    writeSeriesJson(workspace, "cycle-a", { extends: "cycle-b" });
    writeSeriesJson(workspace, "cycle-b", { extends: "cycle-a" });

    const res = syncLibraryFromDisk(store, workspace);
    assert.ok(res.syncedSeries.includes("good-series"));
    assert.ok(res.syncedVideos.some((v) => v.seriesId === "good-series" && v.videoId === "good-video"));
    assert.ok(res.errors.some((e) => e.kind === "series_inheritance" && e.message.includes("Circular series inheritance")));
    assert.ok(res.errors.some((e) => e.kind === "series" && e.message.includes("does not match directory")));
    assert.ok(res.errors.some((e) => e.kind === "series" && e.path.includes("malformed-series")));
    assert.ok(res.errors.some((e) => e.kind === "video" && e.message.includes("does not match directory")));
    assert.ok(res.errors.some((e) => e.kind === "video" && e.message.includes("seriesId")));
  });
});

test("TOOL_DEFINITIONS registers exact 10 consolidated tools and 7 async-capable tools", () => {
  const toolNames = TOOL_DEFINITIONS.map((t) => t.name).sort();
  assert.deepEqual(toolNames, [
    "vct_audio",
    "vct_brand",
    "vct_library",
    "vct_publish",
    "vct_qa",
    "vct_render",
    "vct_research",
    "vct_script",
    "vct_storyboard",
    "vct_system"
  ]);
  assert.equal(TOOL_DEFINITIONS.length, 10);

  const removedNames = [
    "vct_doctor",
    "vct_status",
    "vct_learn",
    "vct_voiceover",
    "vct_transcribe",
    "vct_beat_sync",
    "vct_audio_mix",
    "vct_route",
    "vct_thumbnail",
    "vct_timeline",
    "vct_probe"
  ];
  for (const name of removedNames) {
    assert.equal(toolNames.includes(name), false, `Removed tool "${name}" must not be registered`);
  }

  const asyncTools = TOOL_DEFINITIONS
    .filter((t) => t?.inputSchema?.properties?.async?.type === "boolean")
    .map((t) => t.name)
    .sort();
  assert.deepEqual(asyncTools, [
    "vct_audio",
    "vct_brand",
    "vct_publish",
    "vct_qa",
    "vct_render",
    "vct_research",
    "vct_storyboard"
  ]);
  assert.equal(asyncTools.length, 7);
  assert.deepEqual([...ASYNC_CAPABLE_TOOLS].sort(), asyncTools);

  assert.deepEqual(AUDIO_TOOL_DEFINITIONS.map((t) => t.name), ["vct_audio"]);
  assert.deepEqual(SCRIPT_TOOL_DEFINITIONS.map((t) => t.name), ["vct_script"]);
  assert.deepEqual(PIPELINE_TOOL_DEFINITIONS.map((t) => t.name), ["vct_storyboard", "vct_qa", "vct_render"]);
});

test("All 6 consolidated hubs fail fast with TypeError on missing or unknown action, and vct_qa probe rejects async: true", async () => {
  await withTempWorkspace("vct-p1-hub-guard-", async ({ workspace, store }) => {
    const tools = createTools({
      store,
      getCwd: () => workspace,
      getSessionId: () => "guard-sess",
      binaryRunner: async () => ({ stdout: "", stderr: "" })
    });

    for (const hub of ["vct_system", "vct_brand", "vct_script", "vct_audio", "vct_storyboard", "vct_qa"]) {
      await assert.rejects(() => tools[hub]({}), TypeError, `${hub} must reject missing action`);
      await assert.rejects(() => tools[hub]({ action: "   " }), TypeError, `${hub} must reject blank action`);
      await assert.rejects(() => tools[hub]({ action: "__unknown__" }), TypeError, `${hub} must reject unknown action`);
    }

    await assert.rejects(
      () => tools.vct_qa({ action: "probe", filePath: "clip.mp4", async: true }),
      TypeError,
      "vct_qa probe must reject async: true"
    );
  });
});

test("handleRoute validates async flag and enqueues registry_search and registry_add", async () => {
  await withTempWorkspace("vct-p1-route-async-", async ({ workspace, store }) => {
    const routeTools = createRouteTools({
      store,
      getCwd: () => workspace,
      getSessionId: () => "route-sess",
      doctorRunner: async () => ({ runtimes: {} }),
      binaryRunner: async () => ({ stdout: "", stderr: "" })
    });

    await assert.rejects(() => routeTools.handleRoute({ action: "recommend", async: "true" }), TypeError);

    const searchJob = await routeTools.handleRoute({ action: "registry_search", query: "title", async: true });
    assert.equal(searchJob.async, true);
    assert.equal(searchJob.pollTool, "vct_system");
    assert.equal(Number.isInteger(searchJob.jobId), true);
    assert.equal(store.getJob(searchJob.jobId)?.tool, "vct_storyboard");
    await waitForJobTerminal(store, searchJob.jobId);

    const addJob = await routeTools.handleRoute({ action: "registry_add", names: ["nonexistent"], async: true });
    assert.equal(addJob.async, true);
    assert.equal(addJob.pollTool, "vct_system");
    assert.equal(Number.isInteger(addJob.jobId), true);
    assert.equal(store.getJob(addJob.jobId)?.tool, "vct_storyboard");
    await waitForJobTerminal(store, addJob.jobId);
  });
});

test("RESOLUTION_RE / MIN / MAX maintain parity across config, profile-schema, and render-resolution", () => {
  assert.equal(CFG_MIN, 64);
  assert.equal(CFG_MAX, 16384);
  assert.equal(sdk.RESOLUTION_MIN, CFG_MIN);
  assert.equal(sdk.RESOLUTION_MAX, CFG_MAX);
  assert.equal(sdk.RESOLUTION_RE.source, CFG_RE.source);

  assert.deepEqual(parseResolution("64x64"), { width: 64, height: 64, normalized: "64x64" });
  assert.deepEqual(parseResolution("16384x16384"), { width: 16384, height: 16384, normalized: "16384x16384" });

  for (const bad of ["63x64", "16385x1080", "1080", "abcxdef", ""]) {
    assert.throws(() => parseResolution(bad), TypeError, `Expected parseResolution to reject "${bad}"`);
    const base = resolveBundleProfile("creator");
    base.format.resolution = bad;
    assert.throws(() => validateProfile(base), /resolution/i, `Expected validateProfile to reject "${bad}"`);
  }

  const minProf = resolveBundleProfile("creator");
  minProf.format.resolution = "64x64";
  assert.equal(validateProfile(minProf).format.resolution, "64x64");
});

test("script-linter configurable jargonTerms loads defaults, supports overrides, disables with [], and fails fast", () => {
  const fromDisk = JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "..", "presets", "jargon", "default.json"), "utf8"));
  assert.deepEqual([...DEFAULT_JARGON_TERMS.generalPublic], fromDisk.generalPublic.map((t) => t.toLowerCase()));
  assert.deepEqual([...DEFAULT_JARGON_TERMS.endUsers], fromDisk.endUsers.map((t) => t.toLowerCase()));
  assert.deepEqual(loadDefaultJargonTerms().generalPublic, DEFAULT_JARGON_TERMS.generalPublic);
  assert.equal(buildJargonRegex([]), null);

  const sample = "We invoke a syscall and tune customwidget before returning.";
  assert.deepEqual(detectAudienceJargon(sample, "general-public"), ["syscall"]);
  assert.deepEqual(detectAudienceJargon(sample, "general-public", { jargonTerms: ["customwidget"] }), ["customwidget"]);
  assert.deepEqual(detectAudienceJargon(sample, "general-public", { jargonTerms: [] }), []);
  assert.deepEqual(
    detectAudienceJargon(sample, "end-users", { jargonTerms: { generalPublic: ["syscall"], endUsers: ["customwidget"] } }),
    ["customwidget"]
  );
  assert.deepEqual(detectAudienceJargon(sample, "technical", { jargonTerms: { generalPublic: ["syscall"] } }), []);

  assert.throws(() => detectAudienceJargon(sample, "general-public", { jargonTerms: "syscall" }), TypeError);
  assert.throws(() => buildJargonRegex("not-an-array"), TypeError);
  assert.throws(() => buildJargonRegex([123]), TypeError);
});

test("lib/index.js re-exports all required Phase 1 SDK symbols", () => {
  const requiredFns = [
    "syncLibraryFromDisk",
    "buildJargonRegex",
    "loadDefaultJargonTerms",
    "clearPresetCache",
    "getBuiltinTheme",
    "getBundle",
    "getEditorial",
    "getFormat",
    "getMedium",
    "getShot",
    "listBuiltinThemes",
    "listBundles",
    "listEditorials",
    "listFormats",
    "listMediums",
    "listShots",
    "resolveBundleProfile",
    "collectMediaReviewSection",
    "resolveSafePreviewHtmlFile"
  ];
  for (const name of requiredFns) {
    assert.equal(typeof sdk[name], "function", `Expected SDK export "${name}" to be a function`);
  }
  assert.ok(sdk.RESOLUTION_RE instanceof RegExp);
  assert.equal(typeof sdk.DEFAULT_PRESETS_DIR, "string");
  assert.equal(Array.isArray(sdk.DEFAULT_JARGON_TERMS.generalPublic), true);
  assert.equal(Array.isArray(sdk.DEFAULT_JARGON_TERMS.endUsers), true);
});

test("tools.js action-aware read-only guard handles DEF-01 (vct_qa) and DEF-02 (vct_storyboard)", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-ro-guard-"));
  const projA = path.join(tmpRoot, "projA");
  const projB = path.join(tmpRoot, "projB");
  fs.mkdirSync(projA, { recursive: true });
  fs.mkdirSync(projB, { recursive: true });
  const dummyMedia = path.join(projB, "clip.mp4");
  fs.writeFileSync(dummyMedia, "fake", "utf8");

  const env = makeIsolatedEnv(tmpRoot);
  const store = new VctStore({
    cwd: projA,
    dbPath: path.join(projA, ".vct", "vct.db"),
    globalDbPath: env.VCT_GLOBAL_DB_PATH,
    env
  });
  const readActiveCwd = () => readActiveWorkspace(env, "test-ro-guard");

  try {
    const tools = createTools({
      store,
      getCwd: () => projA,
      getSessionId: () => "test-ro-guard",
      env,
      binaryRunner: async () => ({
        code: 0,
        stdout: JSON.stringify({ format: { duration: "1.0" }, streams: [] }),
        stderr: ""
      }),
      nodeRunner: async () => ({ code: 0, stdout: "{}", stderr: "" })
    });

    recordActiveWorkspace(projA, "test-ro-guard", env);
    assert.equal(readActiveCwd(), path.resolve(projA));

    // 1. vct_qa probe is read-only -> does NOT switch active workspace from projA
    await tools.vct_qa({ action: "probe", filePath: dummyMedia, projectDir: projB });
    assert.equal(readActiveCwd(), path.resolve(projA));

    // 2. vct_qa preflight is mutating (DEF-01) -> DOES update active workspace to projB
    await tools.vct_qa({ action: "preflight", projectDir: projB }).catch(() => {});
    assert.equal(readActiveCwd(), path.resolve(projB));

    // Reset to projA
    recordActiveWorkspace(projA, "test-ro-guard", env);
    assert.equal(readActiveCwd(), path.resolve(projA));

    // 3. vct_storyboard route_recommend without themeSlug is read-only -> stays on projA
    await tools.vct_storyboard({ action: "route_recommend", contentType: "tech_explainer", projectDir: projB });
    assert.equal(readActiveCwd(), path.resolve(projA));

    // 4. vct_storyboard route_recommend with themeSlug is mutating (DEF-02) -> switches to projB
    await tools.vct_storyboard({
      action: "route_recommend",
      contentType: "tech_explainer",
      themeSlug: "editorial-midnight",
      projectDir: projB
    }).catch(() => {});
    assert.equal(readActiveCwd(), path.resolve(projB));

    // Reset to projA
    recordActiveWorkspace(projA, "test-ro-guard", env);
    assert.equal(readActiveCwd(), path.resolve(projA));

    // 5. vct_storyboard registry_search with async: true is mutating (DEF-02) -> switches to projB
    const asyncRes = await tools.vct_storyboard({
      action: "registry_search",
      query: "title",
      async: true,
      projectDir: projB
    });
    assert.equal(readActiveCwd(), path.resolve(projB));
    if (asyncRes?.jobId) {
      await tools.vct_system({ action: "job_cancel", jobId: asyncRes.jobId }).catch(() => {});
    }
  } finally {
    store.close();
    await removeDirWithRetry(tmpRoot);
  }
});
