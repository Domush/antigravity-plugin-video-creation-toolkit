import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { resolveBundleProfile } from "../lib/presets.js";
import { resolveVideoPaths } from "../lib/library-paths.js";
import { VctStore } from "../lib/store.js";
import { saveVoiceProfile } from "../lib/voice-library.js";
import { startStudioServer } from "../sidecars/studio/server.mjs";
import { REPO_ROOT, createStubDoctorReport, flushAsync, makeIsolatedEnv, runTeardowns } from "./helpers/studio_test_helpers.js";
import { createMockElement, okJsonResponse } from "./helpers/studio_dom_harness.js";

function rawHttpRequest(port, reqPath, { method = "GET", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, path: reqPath, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

async function postJson(url, reqPath, body) {
  const res = await fetch(`${url}${reqPath}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  return { status: res.status, json: await res.json() };
}

function makeMiniDoc() {
  const docListeners = new Map();
  const doc = {
    readyState: "complete",
    activeElement: null,
    head: null,
    body: null,
    createElement(tag) {
      const el = createMockElement(tag, doc);
      el.remove = () => { if (el.parentNode) el.parentNode.removeChild(el); };
      el.focus = () => { doc.activeElement = el; };
      el.value = "";
      el.checked = false;
      el.dispatchEvent = (evt) => {
        if (evt.type === "submit") el.submit?.();
        return true;
      };
      return el;
    },
    createElementNS(_ns, tag) { return doc.createElement(tag); },
    getElementById(id) { return id && doc.body ? doc.body.findAll((n) => n.id === id)[0] || null : null; },
    querySelector(sel) { const m = /^#(.+)$/.exec(sel); return m ? doc.getElementById(m[1]) : null; },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
    emit(type, evt) { for (const fn of Array.from(docListeners.get(type) || [])) fn(evt); }
  };
  doc.head = doc.createElement("head");
  doc.body = doc.createElement("body");
  return doc;
}

test("startStudioServer - all 10 /api/library* routes, errors, profile scope, promote, state, open, Host guard", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-lib-"));
  const workspace = path.join(tmpRoot, "workspace");
  const env = makeIsolatedEnv(tmpRoot);
  let store = null;
  let server = null;
  const openCalls = [];

  try {
    fs.mkdirSync(path.join(workspace, ".vct"), { recursive: true });
    fs.mkdirSync(env.VCT_VOICES_DIR, { recursive: true });
    const refWav = path.join(tmpRoot, "voice-ref.wav");
    fs.writeFileSync(refWav, Buffer.concat([Buffer.from("RIFF0000WAVEfmt "), Buffer.alloc(44)]));
    const savedVoice = saveVoiceProfile({ id: "lib-voice", name: "Lib Voice", referenceAudio: refWav, referenceText: "Hello library test.", env });

    store = new VctStore({ cwd: workspace, dbPath: path.join(workspace, ".vct", "vct.db"), globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
    const baseProf = resolveBundleProfile("creator");
    baseProf.editorial.voiceover.referenceAudio = savedVoice.referenceAudio;
    store.saveProfile(workspace, baseProf, { writeFiles: true });
    store.ensureLibraryInitialized(workspace);

    server = await startStudioServer({
      cwd: workspace, store, port: 0, lockWorkspace: false, forceStandalone: true, env,
      openLauncher: async (req) => { openCalls.push(req); },
      doctorRunner: async () => createStubDoctorReport({ ffmpegOk: true, blenderOk: false })
    });

    // 1. GET /api/library + series create/update/archive
    const lib0 = await (await fetch(`${server.url}/api/library`)).json();
    assert.equal(lib0.ok, true);
    assert.equal(lib0.activeSeriesId, "default");
    assert.equal(lib0.series.length, 1);

    assert.equal((await postJson(server.url, "/api/library/series/create", { id: "Bad Slug", name: "Bad" })).status, 400);
    const sCreate = await postJson(server.url, "/api/library/series/create", { id: "docs", name: "Docs Series" });
    assert.equal(sCreate.status, 200);
    assert.equal(sCreate.json.series.id, "docs");
    assert.equal((await postJson(server.url, "/api/library/series/create", { id: "docs", name: "Dup" })).status, 409);

    const sUpdate = await postJson(server.url, "/api/library/series/update", { id: "docs", name: "Docs Renamed" });
    assert.equal(sUpdate.status, 200);
    assert.equal(sUpdate.json.series.name, "Docs Renamed");
    assert.equal((await postJson(server.url, "/api/library/series/update", { id: "missing", name: "X" })).status, 404);

    const sArchTemp = await postJson(server.url, "/api/library/series/create", { id: "temp-s", name: "Temp" });
    assert.equal(sArchTemp.status, 200);
    const sArch = await postJson(server.url, "/api/library/series/archive", { id: "temp-s" });
    assert.equal(sArch.status, 200);
    assert.equal(sArch.json.series.status, "archived");

    // 2. Video create/update/select/spawn-cut/move/archive + 409/404/400
    const vCreate = await postJson(server.url, "/api/library/video/create", { id: "ep1", seriesId: "docs", title: "Episode 1", select: true });
    assert.equal(vCreate.status, 200);
    assert.equal(vCreate.json.activeVideoId, "ep1");
    assert.equal((await postJson(server.url, "/api/library/video/update", { id: "ep1", title: "Episode 1 Updated" })).json.video.title, "Episode 1 Updated");
    assert.equal((await postJson(server.url, "/api/library/video/select", { id: "missing" })).status, 404);
    assert.equal((await postJson(server.url, "/api/library/video/select", { id: "ep1" })).json.activeVideoId, "ep1");

    const ep1Vp = resolveVideoPaths(workspace, "docs", "ep1");
    fs.mkdirSync(ep1Vp.rendersDir, { recursive: true });
    const renderFile = path.join(ep1Vp.rendersDir, "ep1.mp4");
    fs.writeFileSync(renderFile, "fake-mp4-bytes");
    fs.writeFileSync(ep1Vp.mediaReviewPath, JSON.stringify({
      title: "Review",
      items: [{ id: "m1", kind: "video", path: `${ep1Vp.relativeVideoDir}/renders/ep1.mp4`, status: "pending" }]
    }));

    const activeJobId = store.createJob({
      worktree: workspace, seriesId: "docs", videoId: "ep1", tool: "vct_render",
      status: "running", outputPath: renderFile
    });
    assert.equal((await postJson(server.url, "/api/library/video/move", { id: "ep1", targetSeriesId: "default" })).status, 409);
    assert.equal((await postJson(server.url, "/api/library/video/archive", { id: "ep1" })).status, 409);
    store.updateJob(activeJobId, { status: "ok" });

    assert.equal((await postJson(server.url, "/api/library/video/move", { id: "ep1", targetSeriesId: "temp-s" })).status, 409);
    const vCut = await postJson(server.url, "/api/library/video/spawn-cut", { sourceVideoId: "ep1", newId: "ep1-cut", title: "EP1 Cut" });
    assert.equal(vCut.status, 200);
    assert.equal(vCut.json.video.sourceVideoId, "ep1");
    const vMove = await postJson(server.url, "/api/library/video/move", { id: "ep1-cut", targetSeriesId: "default" });
    assert.equal(vMove.status, 200);
    assert.equal(vMove.json.targetSeriesId, "default");
    const vArch = await postJson(server.url, "/api/library/video/archive", { id: "ep1-cut" });
    assert.equal(vArch.status, 200);
    assert.equal(vArch.json.video.status, "archived");

    // 3. POST /api/profile/update (scope series/video, bundleId -> 4-axis sparse overrides, reset, referenceAudio redaction)
    const pVideoPatch = await postJson(server.url, "/api/profile/update", {
      scope: "video", videoId: "ep1", axis: "editorial",
      patch: { voiceover: { referenceAudio: "reference.wav", speed: 1.1 } }
    });
    assert.equal(pVideoPatch.status, 200);
    assert.equal(pVideoPatch.json.videoOverrides.editorial.voiceover.speed, 1.1);
    assert.equal(pVideoPatch.json.videoOverrides.editorial.voiceover.referenceAudio, undefined);

    const pResetField = await postJson(server.url, "/api/profile/update", { scope: "video", videoId: "ep1", resetAxis: "editorial", resetField: "voiceover.speed" });
    assert.equal(pResetField.status, 200);
    assert.deepEqual(pResetField.json.videoOverrides, {});

    const pSeriesBundle = await postJson(server.url, "/api/profile/update", { scope: "series", seriesId: "docs", bundleId: "shorts-vertical" });
    assert.equal(pSeriesBundle.status, 200);
    assert.equal(Object.keys(pSeriesBundle.json.seriesOverrides).sort().join(","), "editorial,format,medium,theme");
    assert.equal(pSeriesBundle.json.profile.editorial.voiceover.referenceAudio, null);

    const pResetAxis = await postJson(server.url, "/api/profile/update", { scope: "series", seriesId: "docs", resetAxis: "format" });
    assert.equal(pResetAxis.status, 200);
    assert.equal(pResetAxis.json.seriesOverrides.format, undefined);

    // 4. POST /api/notes/promote (series | project | global) + empty id -> 400
    assert.equal((await postJson(server.url, "/api/notes/promote", { id: "", scope: "series" })).status, 400);
    const n1 = await postJson(server.url, "/api/notes", { seriesId: "docs", videoId: "ep1", timecode: "0:05", category: "pacing", text: "Tighter intro" });
    assert.equal(n1.status, 200);
    const noteId = n1.json.items[0].id;
    assert.equal((await postJson(server.url, "/api/notes/promote", { seriesId: "docs", videoId: "ep1", id: noteId, scope: "series" })).status, 200);
    assert.equal((await postJson(server.url, "/api/notes/promote", { seriesId: "docs", videoId: "ep1", id: noteId, scope: "project" })).status, 200);
    assert.equal((await postJson(server.url, "/api/notes/promote", { seriesId: "docs", videoId: "ep1", id: noteId, scope: "global" })).status, 200);

    // 5. GET /api/state summary, learnedRules series merge, jobs.items tags, redacted paths
    const state = await (await fetch(`${server.url}/api/state`)).json();
    assert.equal(state.library.activeSeriesId, "docs");
    assert.equal(state.library.activeVideoId, "ep1");
    assert.equal(state.library.activeSeriesName, "Docs Renamed");
    assert.equal(state.library.activeVideoTitle, "Episode 1 Updated");
    assert.equal(state.learnedRules.seriesCount, 1);
    assert.equal(state.learnedRules.projectCount, 1);
    assert.equal(state.learnedRules.globalCount, 1);
    assert.equal(state.learnedRules.totalCount, 3);
    const taggedJob = state.jobs.items.find((j) => j.id === activeJobId);
    assert.equal(taggedJob.seriesId, "docs");
    assert.equal(taggedJob.seriesName, "Docs Renamed");
    assert.equal(taggedJob.videoId, "ep1");
    assert.equal(taggedJob.videoTitle, "Episode 1 Updated");
    assert.equal(path.isAbsolute(taggedJob.outputPath), false);
    assert.equal(path.isAbsolute(state.mediaReview.items[0].path), false);
    assert.ok(state.renders.length >= 1, "Expected at least one render entry in state.renders");
    assert.equal(state.renders.every((r) => !r.outputPath.includes(workspace)), true);

    // 6. POST /api/open strictly omits target
    const openRes = await postJson(server.url, "/api/open", { kind: "media", path: `${ep1Vp.relativeVideoDir}/renders/ep1.mp4` });
    assert.equal(openRes.status, 200);
    assert.equal(openRes.json.opened, true);
    assert.equal(Object.hasOwn(openRes.json, "target"), false);
    assert.equal(openCalls.length, 1);

    // 7. Hardened Host header & non-object JSON POST
    const hostAttack = await rawHttpRequest(server.port, "/api/library", { headers: { Host: `evil.com@127.0.0.1:${server.port}` } });
    assert.equal(hostAttack.status, 403);
    const nonObj = await rawHttpRequest(server.port, "/api/library/series/create", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify([1, 2, 3])
    });
    assert.equal(nonObj.status, 400);
  } finally {
    await runTeardowns([
      () => server?.close(),
      () => store?.close(),
      () => fs.rmSync(tmpRoot, { recursive: true, force: true })
    ]);
  }
});

test("Sidecar SDK mode - close() terminates promptly with open SSE stream and non-object POST returns 400", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-sdk-"));
  const workspace = path.join(tmpRoot, "workspace");
  fs.mkdirSync(path.join(workspace, ".vct"), { recursive: true });
  const mockSdkPath = path.join(tmpRoot, "mock-sidecar-sdk.mjs");
  const mockSdkCode = `
    import http from "node:http";
    export class Response {
      constructor(body, opts = {}) { this.body = body; this.status = opts.status || 200; this.contentType = opts.contentType || "application/json"; this.headers = opts.headers || {}; }
    }
    export class SidecarApp {
      constructor() { this.routes = new Map(); this.server = null; }
      page(p, fn) { this.routes.set("GET " + p, fn); }
      api(p, fn, m = "GET") { this.routes.set(m.toUpperCase() + " " + p, fn); }
      async run() {
        this.server = http.createServer(async (req, res) => {
          const url = new URL(req.url || "/", "http://127.0.0.1");
          const handler = this.routes.get(req.method + " " + url.pathname);
          if (!handler) { res.writeHead(404); res.end(); return; }
          const chunks = [];
          for await (const c of req) chunks.push(c);
          const raw = Buffer.concat(chunks).toString("utf8");
          const data = req.method === "POST" ? (raw ? JSON.parse(raw) : {}) : Object.fromEntries(url.searchParams.entries());
          const out = await handler(data);
          res.writeHead(out.status, { ...out.headers, "Content-Type": out.contentType });
          res.end(out.body);
        });
        await new Promise((resolve) => this.server.listen(0, "127.0.0.1", resolve));
        return this.server;
      }
      async close() { if (this.server) await new Promise((resolve) => this.server.close(() => resolve())); }
    }
  `;
  fs.writeFileSync(mockSdkPath, mockSdkCode, "utf8");
  const env = {
    ...makeIsolatedEnv(tmpRoot),
    ANTIGRAVITY_SIDECAR_SDK_PATH: mockSdkPath,
    ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:12345",
    ANTIGRAVITY_CSRF_TOKEN: "test-token",
    ANTIGRAVITY_SIDECAR_WEB_PORT: "1"
  };

  let store = null;
  let server = null;
  let sseReq = null;
  try {
    store = new VctStore({ cwd: workspace, dbPath: path.join(workspace, ".vct", "vct.db"), globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
    store.ensureLibraryInitialized(workspace);
    server = await startStudioServer({
      cwd: workspace, store, lockWorkspace: false, forceStandalone: false, env,
      doctorRunner: async () => createStubDoctorReport()
    });
    assert.equal(server.mode, "sidecar");

    for (const payload of ["[1,2]", '"str"', "null"]) {
      const resp = await rawHttpRequest(server.port, "/api/library/series/create", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: payload
      });
      assert.equal(resp.status, 400);
    }

    // Open live SSE stream, wait for 'event: ready', then verify close() resolves promptly
    await new Promise((resolve, reject) => {
      sseReq = http.request({ host: "127.0.0.1", port: server.port, path: "/api/events", method: "GET" }, (res) => {
        res.once("data", () => resolve());
      });
      sseReq.on("error", (err) => { if (err.code !== "ECONNRESET") reject(err); });
      sseReq.end();
    });

    const closeStart = Date.now();
    await server.close();
    const closeElapsed = Date.now() - closeStart;
    server = null;
    assert.ok(closeElapsed < 2000, `Expected sidecar close() to finish promptly with open SSE, took ${closeElapsed}ms`);
  } finally {
    await runTeardowns([
      () => sseReq?.destroy(),
      () => server?.close(),
      () => store?.close(),
      () => fs.rmSync(tmpRoot, { recursive: true, force: true })
    ]);
  }
});

test("DOM harness - library-switcher, library-dialogs, brand-scope radiogroup/radio, and strict CSP scan", async () => {
  const studioDir = path.join(REPO_ROOT, "sidecars", "studio");
  const allAssets = fs.readdirSync(studioDir).filter((f) => /\.(?:js|mjs|html)$/i.test(f));
  assert.ok(allAssets.length >= 10);
  for (const rel of allAssets) {
    const content = fs.readFileSync(path.join(studioDir, rel), "utf8");
    const lines = content.split(/\r?\n/).length;
    assert.ok(lines < 500, `Expected ${rel} (${lines} lines) to be < 500 lines`);
    assert.equal(/<style\b/i.test(content), false, `Forbidden <style> tag in ${rel}`);
    assert.equal(/\.style\.cssText\b/.test(content), false, `Forbidden .style.cssText in ${rel}`);
    assert.equal(/\.innerHTML\s*=/.test(content), false, `Forbidden .innerHTML = in ${rel}`);
    assert.equal(/\bonclick\s*=/i.test(content), false, `Forbidden onclick= in ${rel}`);
  }

  const doc = makeMiniDoc();
  for (const [tag, id] of [
    ["div", "library-switcher-mount"], ["span", "brand-status-pill"],
    ["span", "brand-source-label"], ["span", "brand-specs-pill"], ["div", "brand-configurator-root"]
  ]) {
    const n = doc.createElement(tag);
    n.id = id;
    doc.body.append(n);
  }
  const sampleProfile = resolveBundleProfile("shorts-vertical");
  const sandbox = {
    window: null, document: doc, location: { origin: "http://127.0.0.1:8787", search: "" },
    URL, URLSearchParams, Headers, Date, Promise, Map, Set, Array, Object, String, Number, Boolean, Math, JSON,
    setTimeout: () => 1, clearTimeout: () => {},
    fetch: async (url) => {
      if (String(url).includes("/api/library")) {
        return okJsonResponse({
          ok: true, activeSeriesId: "docs", activeVideoId: "ep1",
          series: [{ id: "docs", name: "Docs Series", extends: null, status: "active", hasOverrides: true, activeJobCount: 0 }],
          videos: [{ id: "ep1", seriesId: "docs", title: "Episode 1", status: "draft", sourceVideoId: null, hasOverrides: false, activeJobCount: 0 }]
        });
      }
      return okJsonResponse({
        ok: true, schemaVersion: 2, scope: "video", seriesId: "docs", videoId: "ep1",
        formats: [sampleProfile.format], builtinThemes: [sampleProfile.theme], installedThemes: [],
        mediums: [sampleProfile.medium], editorials: [sampleProfile.editorial],
        bundles: [{ id: "shorts-vertical", name: sampleProfile.name, format: sampleProfile.format.id, theme: sampleProfile.theme.id, medium: sampleProfile.medium.id, editorial: sampleProfile.editorial.id }],
        shots: [], bundledFonts: ["Inter"], captionStyles: ["none"], voices: [],
        profile: sampleProfile, baseProfile: sampleProfile, provenance: { format: { fps: "video:ep1" } },
        seriesOverrides: { format: { fps: 30 } }, videoOverrides: {}, activeBundle: "shorts-vertical",
        fontAuditSlots: [], fontFaceCss: ""
      });
    }
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const script of [
    "library-dialogs.js", "library-switcher.js", "brand-scope.js", "theme-sync.js", "clipboard.js",
    "brand-preview.js", "brand-theme-panel.js", "brand-editorial-panel.js", "brand-configurator.js"
  ]) {
    vm.runInContext(fs.readFileSync(path.join(studioDir, script), "utf8"), ctx, { filename: script });
  }

  // library-switcher + dialogs
  try {
    sandbox.VctStudioLibrary.render(
      { activeSeriesId: "docs", activeVideoId: "ep1", activeSeriesName: "Docs Series", activeVideoTitle: "Episode 1" },
      { workspaceKey: "ws1", apiFetch: sandbox.fetch, buildUrl: (p) => `http://127.0.0.1:8787${p}`, setStatusText() {} }
    );
    await flushAsync();
    await flushAsync();
    const mount = doc.getElementById("library-switcher-mount");
    const pill = mount.findAll((n) => n.className.includes("lib-switcher-btn"))[0];
    assert.ok(pill.textContent.includes("Docs Series"));
    pill.click();
    await flushAsync();
    assert.equal(mount.findAll((n) => n.getAttribute("role") === "dialog").length, 1);
    const newSeriesBtn = mount.findAll((n) => n.tagName === "BUTTON" && n.textContent === "+ New Series")[0];
    newSeriesBtn.click();
    assert.equal(doc.body.findAll((n) => n.getAttribute("aria-modal") === "true").length, 1);
    doc.emit("keydown", { key: "Escape", preventDefault() {} });
    assert.equal(doc.body.findAll((n) => n.getAttribute("aria-modal") === "true").length, 0);
  } finally {
    sandbox.VctStudioLibrary.destroy();
  }

  // brand-scope radiogroup/radio leaving 6 sub-tabs sole role="tab"
  await sandbox.VctStudioBrand.render(
    { configured: true, profile: sampleProfile, scope: "video", seriesId: "docs", videoId: "ep1" },
    { workspaceKey: "ws1", apiFetch: sandbox.fetch, buildUrl: (p) => `http://127.0.0.1:8787${p}`, setStatusText() {} }
  );
  await flushAsync();
  await flushAsync();
  const cfgRoot = doc.getElementById("brand-configurator-root");
  assert.equal(cfgRoot.findAll((n) => n.getAttribute("role") === "radiogroup").length, 1);
  assert.equal(cfgRoot.findAll((n) => n.getAttribute("role") === "radio").length, 3);
  assert.equal(cfgRoot.findAll((n) => n.getAttribute("role") === "tab").length, 6);
});
