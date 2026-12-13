import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "../lib/doctor.js";
import { VctStore } from "../lib/store.js";
import { MediaSecurityError } from "../lib/studio-media.js";
import { discoverWorkspaceRenders, extractJobMetaFields, resolveJobOutputFields, selectFeaturedVideo } from "../lib/studio-renders.js";
import { collectMediaReviewSection, resolveSafePreviewHtmlFile } from "../lib/studio-review.js";
import { createStudioHandlers } from "../sidecars/studio/handlers.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const MIN_PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082", "hex");

function createSectionDom(sectionIds) {
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (...cls) => cls.forEach((c) => c && set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c),
      toggle: (c, force) => { const next = force === undefined ? !set.has(c) : Boolean(force); next ? set.add(c) : set.delete(c); return next; }
    };
  };
  const sections = sectionIds.map((id) => {
    const listeners = new Map();
    const attrs = new Map([["data-section-id", id]]);
    const btnAttrs = new Map([["aria-expanded", "false"]]);
    const toggleBtn = {
      getAttribute: (k) => btnAttrs.get(k) ?? null,
      setAttribute: (k, v) => btnAttrs.set(k, String(v)),
      addEventListener: (ev, fn) => { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); },
      removeEventListener: (ev, fn) => listeners.get(ev)?.delete(fn),
      click: () => { for (const fn of listeners.get("click") || []) fn(); },
      listenerCount: (ev) => listeners.get(ev)?.size || 0
    };
    const bodyEl = { classList: makeClassList(["section-body", "hidden"]) };
    return {
      id,
      classList: makeClassList(["card", "is-collapsed"]),
      toggleBtn,
      bodyEl,
      getAttribute: (k) => attrs.get(k) ?? null,
      querySelector: (sel) => (sel === ".section-toggle" ? toggleBtn : sel === ".section-body" ? bodyEl : null)
    };
  });
  return {
    sections,
    doc: {
      querySelectorAll: (sel) => (sel === "[data-section-id]" ? sections : []),
      querySelector: (sel) => {
        const m = /^\[data-section-id="([^"]+)"\]$/.exec(sel);
        return m ? sections.find((s) => s.id === m[1]) || null : null;
      }
    }
  };
}

function createMediaLoaderSandbox({ blobMode = true } = {}) {
  let nextObjId = 0;
  const createdUrls = new Set();
  const revokedUrls = [];
  const storage = new Map();
  class MockAbortController {
    constructor() { this.aborted = false; this.signal = { aborted: false, listeners: [] }; this.signal.addEventListener = (_e, fn) => this.signal.listeners.push(fn); }
    abort() { this.aborted = true; this.signal.aborted = true; for (const fn of this.signal.listeners) fn(); }
  }
  class MockBlob {
    constructor(parts, opts = {}) { this.parts = parts; this.type = opts.type || ""; this.size = parts.reduce((acc, p) => acc + (p?.byteLength || p?.length || 0), 0); }
  }
  class MockURL extends URL {}
  MockURL.createObjectURL = (blob) => { nextObjId += 1; const u = `blob:vct/${nextObjId}?size=${blob.size}`; createdUrls.add(u); return u; };
  MockURL.revokeObjectURL = (u) => { revokedUrls.push(u); createdUrls.delete(u); };
  const sandbox = {
    window: null,
    URL: MockURL,
    Blob: MockBlob, AbortController: MockAbortController,
    setTimeout, clearTimeout,
    Map, Set, Array, Number, String, Boolean, Math, Uint8Array, Error, TypeError,
    sessionStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) }
  };
  sandbox.window = {
    location: blobMode ? { protocol: "blob:", origin: "null" } : { protocol: "http:", origin: "http://127.0.0.1:9000" },
    sessionStorage: sandbox.sessionStorage
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "media-loader.js"), "utf8"), sandbox);
  return { sandbox, createdUrls, revokedUrls };
}

test("studio-renders - prioritizes newest render by mtimeMs, breaks ties for full .mp4, and merges DB rows", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-renders-"));
  const workspace = path.join(tmpRoot, "proj");
  const vctRenders = path.join(workspace, ".vct", "renders");
  const rootRenders = path.join(workspace, "renders");
  try {
    fs.mkdirSync(vctRenders, { recursive: true });
    fs.mkdirSync(path.join(rootRenders, ".hidden-sub"), { recursive: true });
    const fullMp4 = path.join(vctRenders, "final_cut.mp4");
    const newerSmokeMp4 = path.join(vctRenders, "final_cut_smoke.mp4");
    const olderFullMp4 = path.join(rootRenders, "older_full.mp4");
    fs.writeFileSync(fullMp4, "full-video-bytes", "utf8");
    fs.writeFileSync(newerSmokeMp4, "smoke-video-bytes", "utf8");
    fs.writeFileSync(path.join(rootRenders, ".hidden-sub", "ignored.mp4"), "hidden-bytes", "utf8");
    fs.writeFileSync(olderFullMp4, "older-full-bytes", "utf8");

    const nowSec = Date.now() / 1000;
    fs.utimesSync(olderFullMp4, nowSec - 300, nowSec - 300);
    fs.utimesSync(fullMp4, nowSec - 120, nowSec - 120);
    fs.utimesSync(newerSmokeMp4, nowSec - 10, nowSec - 10);

    const dbRows = [
      { id: 10, session_id: "s1", tool: "vct_render", engine: "hyperframes", status: "ok", input_path: "index.html", output_path: ".vct/renders/final_cut.mp4", duration_ms: 4200, created_at: "2026-12-07T09:00:00.000Z", metadata_json: JSON.stringify({ isSmokeTest: false, resolution: "1080x1920", fps: 30 }) },
      { id: 11, session_id: "s1", tool: "vct_render", engine: "hyperframes", status: "ok", input_path: "index.html", output_path: ".vct/renders/deleted_full.mp4", duration_ms: 2000, created_at: "2026-12-07T10:00:00.000Z", metadata_json: JSON.stringify({ isSmokeTest: false }) },
      { id: 12, session_id: "s1", tool: "vct_render", engine: "ffmpeg", status: "error", input_path: "index.html", output_path: ".vct/renders/failed.mp4", duration_ms: 100, created_at: "2026-12-07T10:05:00.000Z", metadata_json: JSON.stringify({ isSmokeTest: false, error: "render failed" }) }
    ];
    const renders = discoverWorkspaceRenders(workspace, dbRows);
    assert.equal(renders.some((r) => r.outputRelativePath.includes(".hidden-sub")), false);

    const mergedFull = renders.find((r) => r.id === 10);
    assert.equal(mergedFull.source, "db+disk");
    assert.equal(mergedFull.onDisk, true);
    assert.equal(mergedFull.isSmokeTest, false);
    assert.match(mergedFull.outputMediaUrl, /^\/api\/media\?path=renders%2Ffinal_cut\.mp4&v=\d+-\d+$/);

    const diskSmoke = renders.find((r) => r.outputRelativePath === ".vct/renders/final_cut_smoke.mp4");
    assert.equal(diskSmoke.source, "disk");
    assert.equal(diskSmoke.isSmokeTest, true);
    assert.equal(diskSmoke.modeBadge, "smoke");

    const dbOnlyMissing = renders.find((r) => r.id === 11);
    assert.equal(dbOnlyMissing.source, "db");
    assert.equal(dbOnlyMissing.onDisk, false);
    assert.equal(dbOnlyMissing.outputMediaUrl, null);

    // Newest render on disk by mtimeMs wins regardless of smoke flag
    const featured = selectFeaturedVideo(renders);
    assert.equal(featured.id, diskSmoke.id);
    assert.equal(featured.isSmokeTest, true);
    assert.equal(featured.outputRelativePath, ".vct/renders/final_cut_smoke.mp4");
    assert.equal(selectFeaturedVideo([]), null);

    // Equal mtimeMs tie-breaking prefers non-smoke full render over smoke render, then onDisk, then id
    const tieMs = 1765100000000;
    const smokeAndFullTie = [
      { id: 99, status: "error", outputMediaUrl: "/api/media?path=renders%2Fbad.mp4", outputIsVideo: true, isSmokeTest: false, onDisk: true, mtimeMs: tieMs + 5000 },
      { id: 50, status: "ok", outputMediaUrl: "/api/media?path=renders%2Ftie_smoke.mp4", outputIsVideo: true, isSmokeTest: true, onDisk: true, mtimeMs: tieMs },
      { id: 40, status: "ok", outputMediaUrl: "/api/media?path=renders%2Ftie_full_mem.mp4", outputIsVideo: true, isSmokeTest: false, onDisk: false, mtimeMs: tieMs },
      { id: 30, status: "ok", outputMediaUrl: "/api/media?path=renders%2Ftie_full_disk.mp4", outputIsVideo: true, isSmokeTest: false, onDisk: true, mtimeMs: tieMs }
    ];
    const tieWinner = selectFeaturedVideo(smokeAndFullTie);
    assert.equal(tieWinner.id, 30);
    assert.equal(tieWinner.isSmokeTest, false);
    assert.equal(tieWinner.onDisk, true);

    assert.deepEqual(extractJobMetaFields("bad"), { stage: null, progressPct: null, pid: null, logPath: null, jianyingDraftDir: null, durationSec: null, errorMessage: null });
    assert.equal(resolveJobOutputFields(workspace, "").outputMediaUrl, null);
    assert.equal(resolveJobOutputFields(workspace, path.join(tmpRoot, "outside.mp4")).outputMediaUrl, null);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("studio-review - enforces .vct/previews containment and aggregates .vct/media-review.json", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-review-"));
  const workspace = path.join(tmpRoot, "proj");
  const vctDir = path.join(workspace, ".vct");
  const previewsDir = path.join(vctDir, "previews");
  const outsideDir = path.join(tmpRoot, "outside");
  try {
    fs.mkdirSync(path.join(previewsDir, "nested"), { recursive: true });
    fs.mkdirSync(path.join(vctDir, "assets"), { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    const previewA = path.join(previewsDir, "compare_a.html");
    const previewB = path.join(previewsDir, "nested", "compare_b.htm");
    const hiddenPreview = path.join(previewsDir, ".secret.html");
    const vctOtherHtml = path.join(vctDir, "other.html");
    const rootHtml = path.join(workspace, "index.html");
    const outsideHtml = path.join(outsideDir, "evil.html");
    for (const f of [previewA, previewB, hiddenPreview, vctOtherHtml, rootHtml, outsideHtml]) {
      fs.writeFileSync(f, "<html><body>preview</body></html>", "utf8");
    }
    fs.writeFileSync(path.join(vctDir, "assets", "hero.png"), MIN_PNG);
    fs.writeFileSync(path.join(vctDir, "assets", "clip.mp4"), "mp4-data", "utf8");

    assert.equal(resolveSafePreviewHtmlFile(workspace, "compare_a.html").relativePath, "compare_a.html");
    assert.equal(resolveSafePreviewHtmlFile(workspace, ".vct/previews/nested/compare_b.htm").relativePath, "nested/compare_b.htm");
    for (const [badPath, code] of [
      ["", 400], ["compare_a.html\0.html", 400], ["../other.html", 403], ["..\\..\\outside\\evil.html", 403],
      [rootHtml, 403], [vctOtherHtml, 403], [outsideHtml, 403], [".secret.html", 403], ["hero.png", 403], ["missing.html", 404]
    ]) {
      assert.throws(() => resolveSafePreviewHtmlFile(workspace, badPath), (e) => e instanceof MediaSecurityError && e.statusCode === code);
    }

    const oversized = path.join(previewsDir, "huge.html");
    fs.writeFileSync(oversized, Buffer.alloc(5 * 1024 * 1024 + 1, "a"));
    assert.throws(() => resolveSafePreviewHtmlFile(workspace, "huge.html"), (e) => e instanceof MediaSecurityError && e.statusCode === 413);
    fs.rmSync(oversized, { force: true });

    fs.writeFileSync(path.join(vctDir, "media-review.json"), JSON.stringify({
      title: "Hero Shot Review",
      updatedAt: "2026-12-07T12:00:00.000Z",
      items: [
        { id: "cand_img", label: "Hero Still", kind: "image", status: "approved", path: "assets/hero.png" },
        { id: "cand_vid", label: "Alt Clip", kind: "video", status: "rejected", path: "assets/clip.mp4" },
        { id: "cand_html", label: "Compare A", kind: "html", status: "pending", path: ".vct/previews/compare_a.html" }
      ]
    }), "utf8");

    const section = collectMediaReviewSection(vctDir, workspace);
    assert.equal(section.exists, true);
    assert.equal(section.error, null);
    assert.equal(section.totalCount, 4);
    assert.equal(section.approvedCount, 1);
    assert.equal(section.rejectedCount, 1);
    assert.equal(section.pendingCount, 2);
    assert.match(section.items[0].mediaUrl, /^\/api\/media\?path=assets%2Fhero\.png&v=\d+-\d+$/);
    assert.match(section.items[2].previewUrl, /^\/api\/preview\?path=compare_a\.html&v=\d+-\d+$/);
    assert.equal(section.items[3].id, "preview:compare_b.htm");

    fs.writeFileSync(path.join(vctDir, "media-review.json"), "{invalid-json", "utf8");
    assert.match(collectMediaReviewSection(vctDir, workspace).error, /^Malformed media review JSON in .*media-review\.json/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("sections.js & index.html - 4-tab layout with persisted active tab, health drawer, and monitor collapse", () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "index.html"), "utf8");
  const tabTargets = [...html.matchAll(/data-tab-target="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(tabTargets, ["timeline", "review", "brand", "activity"]);

  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (...c) => c.forEach((x) => x && set.add(x)),
      remove: (...c) => c.forEach((x) => set.delete(x)),
      contains: (c) => set.has(c),
      toggle: (c, f) => { const next = f === undefined ? !set.has(c) : Boolean(f); next ? set.add(c) : set.delete(c); return next; }
    };
  };
  const makeNode = (id, attrs = {}, cls = []) => {
    const listeners = new Map();
    const attrMap = new Map(Object.entries(attrs));
    return {
      id,
      classList: makeClassList(cls),
      getAttribute: (k) => attrMap.get(k) ?? null,
      setAttribute: (k, v) => attrMap.set(k, String(v)),
      addEventListener: (ev, fn) => { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); },
      removeEventListener: (ev, fn) => listeners.get(ev)?.delete(fn),
      click: () => { for (const fn of listeners.get("click") || []) fn(); },
      listenerCount: (ev) => listeners.get(ev)?.size || 0
    };
  };

  const tabBtns = tabTargets.map((t) => makeNode(null, { "data-tab-target": t }, t === "timeline" ? ["tab-btn", "is-active"] : ["tab-btn"]));
  const tabPanels = tabTargets.map((t) => makeNode(null, { "data-tab-panel": t }, t === "timeline" ? ["tab-panel"] : ["tab-panel", "hidden"]));
  const byId = {
    "health-drawer": makeNode("health-drawer", {}, ["drawer", "hidden"]),
    "health-btn": makeNode("health-btn", { "aria-expanded": "false" }),
    "health-close-btn": makeNode("health-close-btn"),
    "monitor-panel": makeNode("monitor-panel", {}, ["monitor-panel"]),
    "monitor-body": makeNode("monitor-body", {}, ["monitor-body"]),
    "monitor-collapse-btn": makeNode("monitor-collapse-btn", { "aria-expanded": "true" })
  };
  const storage = new Map();
  const doc = {
    querySelectorAll: (sel) => (sel === "[data-tab-target]" ? tabBtns : sel === "[data-tab-panel]" ? tabPanels : []),
    getElementById: (id) => byId[id] || null
  };
  const sandbox = {
    window: { sessionStorage: { getItem: (k) => (storage.has(k) ? storage.get(k) : null), setItem: (k, v) => storage.set(k, String(v)) } },
    document: doc, Set, Array, JSON, String
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "sections.js"), "utf8"), sandbox);

  const mgr = sandbox.window.VctStudioSections.createSectionManager();
  mgr.loadExpandedSections();
  mgr.bind();
  assert.equal(tabPanels[0].classList.contains("hidden"), false);
  assert.equal(tabPanels[1].classList.contains("hidden"), true);

  tabBtns[1].click();
  assert.equal(tabPanels[1].classList.contains("hidden"), false);
  assert.equal(storage.get("vct_studio_active_tab"), "review");

  mgr.openSection("script");
  assert.equal(storage.get("vct_studio_active_tab"), "timeline");

  byId["health-btn"].click();
  assert.equal(byId["health-drawer"].classList.contains("hidden"), false);
  byId["monitor-collapse-btn"].click();
  assert.equal(byId["monitor-body"].classList.contains("hidden"), true);

  mgr.unbind();
  assert.ok(tabBtns.every((b) => b.listenerCount("click") === 0));
});

test("media-loader.js - chunked ?range= fetch, truncation errors, LRU eviction, cacheEpoch cancellation, destroy()", async () => {
  const { sandbox: nonBlobSb } = createMediaLoaderSandbox({ blobMode: false });
  assert.throws(
    () => nonBlobSb.window.VctStudioMediaLoader.createMediaLoader({}),
    (err) => err instanceof TypeError && /createMediaLoader requires an apiFetch function/.test(err.message)
  );
  assert.throws(
    () => nonBlobSb.window.VctStudioMediaLoader.createMediaLoader({ apiFetch: async () => {} }),
    (err) => err instanceof TypeError && /createMediaLoader requires a buildMediaSrc function/.test(err.message)
  );
  let directLoader = null;
  let loader = null;
  let truncLoader = null;
  let lruLoader = null;
  let cancelLoader = null;
  try {
    directLoader = nonBlobSb.window.VctStudioMediaLoader.createMediaLoader({
      apiFetch: async () => { throw new Error("Must not fetch outside blob mode"); }, buildMediaSrc: (u) => u
    });
    assert.equal(await directLoader.resolveMediaObjectUrl("/api/media?path=a.png&v=1-2"), "/api/media?path=a.png&v=1-2");

    const { sandbox, createdUrls, revokedUrls } = createMediaLoaderSandbox({ blobMode: true });
    const { createMediaLoader, CHUNK_SIZE_BYTES, MAX_IMAGE_CACHE_ENTRIES } = sandbox.window.VctStudioMediaLoader;

    const totalBytes = CHUNK_SIZE_BYTES + 128;
    const seenUrls = [];
    loader = createMediaLoader({
      apiFetch: async (url) => {
        seenUrls.push(url);
        if (url.includes("range=bytes%3D0-")) {
          return { ok: true, status: 206, headers: new Map([["content-type", "video/mp4"], ["content-range", `bytes 0-${CHUNK_SIZE_BYTES - 1}/${totalBytes}`]]), arrayBuffer: async () => new Uint8Array(CHUNK_SIZE_BYTES).buffer };
        }
        return { ok: true, status: 206, headers: new Map([["content-type", "video/mp4"], ["content-range", `bytes ${CHUNK_SIZE_BYTES}-${totalBytes - 1}/${totalBytes}`]]), arrayBuffer: async () => new Uint8Array(128).buffer };
      },
      buildMediaSrc: (u) => u
    });
    const videoObjUrl = await loader.resolveMediaObjectUrl("/api/media?path=renders%2Fout.mp4&v=10-20", { kind: "video" });
    assert.match(videoObjUrl, /^blob:vct\/\d+\?size=524416$/);
    assert.equal(seenUrls.length, 2);
    assert.ok(seenUrls[0].includes("path=renders%2Fout.mp4") && seenUrls[0].includes("v=10-20") && seenUrls[0].includes(`range=bytes%3D0-${CHUNK_SIZE_BYTES - 1}`));
    assert.ok(seenUrls[1].includes(`range=bytes%3D${CHUNK_SIZE_BYTES}-${totalBytes - 1}`));

    truncLoader = createMediaLoader({
      apiFetch: async (url) => url.includes("short206")
        ? { ok: true, status: 206, headers: new Map([["content-type", "image/png"], ["content-range", "bytes 0-99/200"]]), arrayBuffer: async () => new Uint8Array(50).buffer }
        : { ok: true, status: 200, headers: new Map([["content-type", "image/png"], ["content-length", "100"]]), arrayBuffer: async () => new Uint8Array(40).buffer },
      buildMediaSrc: (u) => u
    });
    await assert.rejects(() => truncLoader.resolveMediaObjectUrl("/api/media?path=short206.png"), /Truncated initial media slice/);
    await assert.rejects(() => truncLoader.resolveMediaObjectUrl("/api/media?path=short200.png"), /Incomplete media payload/);

    let fetchCount = 0;
    lruLoader = createMediaLoader({
      apiFetch: async () => { fetchCount += 1; return { ok: true, status: 200, headers: new Map([["content-type", "image/png"], ["content-length", "4"]]), arrayBuffer: async () => new Uint8Array(4).buffer }; },
      buildMediaSrc: (u) => u
    });
    const firstUrl = await lruLoader.resolveMediaObjectUrl("/api/media?path=img_0.png");
    const secondUrl = await lruLoader.resolveMediaObjectUrl("/api/media?path=img_1.png");
    for (let i = 2; i < MAX_IMAGE_CACHE_ENTRIES; i += 1) await lruLoader.resolveMediaObjectUrl(`/api/media?path=img_${i}.png`);
    assert.equal(await lruLoader.resolveMediaObjectUrl("/api/media?path=img_0.png"), firstUrl);
    assert.equal(fetchCount, MAX_IMAGE_CACHE_ENTRIES);
    await lruLoader.resolveMediaObjectUrl(`/api/media?path=img_${MAX_IMAGE_CACHE_ENTRIES}.png`);
    assert.equal(revokedUrls.includes(secondUrl), true);
    assert.equal(revokedUrls.includes(firstUrl), false);

    let capturedSignal = null;
    let releaseFetch = null;
    cancelLoader = createMediaLoader({
      apiFetch: (_url, opts) => { capturedSignal = opts.signal; return new Promise((resolve) => { releaseFetch = resolve; }); },
      buildMediaSrc: (u) => u
    });
    const pendingLoad = cancelLoader.resolveMediaObjectUrl("/api/media?path=slow.png");
    cancelLoader.invalidateCache();
    assert.equal(capturedSignal.aborted, true);
    releaseFetch({ ok: true, status: 200, headers: new Map([["content-type", "image/png"], ["content-length", "4"]]), arrayBuffer: async () => new Uint8Array(4).buffer });
    await assert.rejects(() => pendingLoad, /Media load cancelled/);

    lruLoader.destroy();
    assert.equal(createdUrls.has(firstUrl), false);
    await assert.rejects(() => lruLoader.resolveMediaObjectUrl("/api/media?path=after.png"), /Media loader destroyed/);
  } finally {
    for (const instance of [directLoader, loader, truncLoader, cancelLoader, lruLoader]) {
      instance?.destroy();
    }
  }
});

test("handlers.mjs - serves read-only state without creating .vct/ on non-locked workspace", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-handlers-ro-"));
  const defaultWs = path.join(tmpRoot, "default-ws");
  const cleanWs = path.join(tmpRoot, "clean-project");
  let store = null;
  const stubReport = {
    platform: process.platform, arch: process.arch,
    runtimes: { node: { ok: true }, ffmpeg: { ok: true }, ffprobe: { ok: true }, python: { ok: true, modules: {} }, browser: { ok: true } },
    capabilities: {}, recommendations: []
  };
  try {
    fs.mkdirSync(defaultWs, { recursive: true });
    fs.mkdirSync(cleanWs, { recursive: true });
    const env = {
      VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
      VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
      VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json"),
      VCT_AUDIOCPP_DIR: path.join(tmpRoot, "audiocpp"),
      VCT_TTS_CACHE_DIR: path.join(tmpRoot, "tts-cache")
    };
    store = new VctStore({ cwd: defaultWs, dbPath: path.join(tmpRoot, "default.db"), globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
    store.addLearnedRule({ scope: "global", category: "audio", ruleText: "Normalize voiceover to -16 LUFS" });
    store.setRuntimeCache(DOCTOR_CACHE_KEY, summarizeDoctorReport(stubReport), { ttlMs: DOCTOR_CACHE_TTL_MS });

    let workspaceStoreCalls = 0;
    const handlers = createStudioHandlers({
      getStoreForWorkspace: () => { workspaceStoreCalls += 1; throw new Error("Must not open per-workspace store when .vct/ is absent"); },
      getGlobalStore: () => store.getGlobalStore(), defaultWorkspace: defaultWs, lockWorkspace: false, env,
      doctorRunner: async () => stubReport
    });

    const state = await handlers.getPublicState({ workspace: cleanWs });
    assert.equal(workspaceStoreCalls, 0);
    assert.equal(fs.existsSync(path.join(cleanWs, ".vct")), false);
    assert.equal(state.workspaceMissing, false);
    assert.equal(state.workspace.path, path.resolve(cleanWs));
    assert.equal(state.workspace.hasVctDir, false);
    assert.equal(state.learnedRules.globalCount, 1);
    assert.equal(state.learnedRules.projectCount, 0);

    const refreshed = await handlers.postDoctorRefresh({ workspace: cleanWs });
    assert.equal(refreshed.ok, true);
    assert.equal(workspaceStoreCalls, 0);
    assert.equal(fs.existsSync(path.join(cleanWs, ".vct")), false);

    await assert.rejects(() => handlers.getPublicState({ workspace: path.join(tmpRoot, "does-not-exist") }), (e) => e instanceof MediaSecurityError && e.statusCode === 400);
  } finally {
    if (store) store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("media-loader.js - HTTP stream error on video falls back to chunked Blob stream at currentTime", async () => {
  const { sandbox, createdUrls } = createMediaLoaderSandbox({ blobMode: false });
  const { createMediaLoader } = sandbox.window.VctStudioMediaLoader;
  const listeners = new Map();
  let plays = 0;
  let loads = 0;
  const videoEl = {
    tagName: "VIDEO",
    dataset: {},
    attributes: new Map(),
    src: "",
    currentTime: 2.0,
    duration: 30,
    paused: false,
    ended: false,
    readyState: 2,
    getAttribute(k) { return k === "src" ? (this.src || null) : (this.attributes.get(k) ?? null); },
    removeAttribute(k) { this.attributes.delete(k); if (k === "src") this.src = ""; },
    addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); },
    removeEventListener(ev, fn) { listeners.get(ev)?.delete(fn); },
    async play() { plays += 1; },
    load() { loads += 1; }
  };

  let fetchedRanges = 0;
  const loader = createMediaLoader({
    apiFetch: async () => {
      fetchedRanges += 1;
      return {
        ok: true,
        status: 206,
        headers: new Map([["content-type", "video/mp4"], ["content-range", "bytes 0-3/4"]]),
        arrayBuffer: async () => new Uint8Array(4).buffer
      };
    },
    buildMediaSrc: (u) => u
  });

  try {
    loader.bindMediaSource(videoEl, "/api/media?path=renders%2Fout.mp4&v=1-4", { autoplay: true });
    assert.equal(videoEl.src, "/api/media?path=renders%2Fout.mp4&v=1-4");
    assert.equal(plays, 1);

    // Simulate HTTP stream cutoff/error 2 seconds into playback
    for (const fn of Array.from(listeners.get("error") || [])) fn();
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(fetchedRanges, 1);
    assert.match(videoEl.src, /^blob:vct\/\d+\?size=4$/);
    assert.equal(videoEl.dataset.vctBlobFallback, "1");
    assert.ok(loads >= 2);
    assert.ok(createdUrls.has(videoEl.src));

    // Fire loadedmetadata on the recovered blob and confirm seek + play resume cleanly
    videoEl.currentTime = 0;
    for (const fn of Array.from(listeners.get("loadedmetadata") || [])) fn();
    assert.equal(videoEl.currentTime, 2.0);
    assert.equal(plays, 2);
  } finally {
    loader.destroy();
  }
});

test("media-loader.js - Sidecar bridge uses chunked ?range= Blob loading for video/audio even over HTTP and recovers from premature ended", async () => {
  const { sandbox } = createMediaLoaderSandbox({ blobMode: false });
  sandbox.window.sidecar = { fetch: async () => ({}) };
  const { createMediaLoader } = sandbox.window.VctStudioMediaLoader;

  let sidecarChunks = 0;
  const sidecarLoader = createMediaLoader({
    apiFetch: async (url) => {
      if (url.includes("range=bytes%3D")) sidecarChunks += 1;
      return {
        ok: true,
        status: 206,
        headers: new Map([["content-type", "video/mp4"], ["content-range", "bytes 0-3/4"]]),
        arrayBuffer: async () => new Uint8Array(4).buffer
      };
    },
    buildMediaSrc: (u) => u
  });

  const videoEl = {
    tagName: "VIDEO",
    dataset: {},
    attributes: new Map(),
    src: "",
    getAttribute(k) { return k === "src" ? (this.src || null) : (this.attributes.get(k) ?? null); },
    removeAttribute(k) { this.attributes.delete(k); if (k === "src") this.src = ""; },
    addEventListener() {},
    removeEventListener() {},
    load() {}
  };
  sidecarLoader.bindMediaSource(videoEl, "/api/media?path=renders%2Fout.mp4&v=1-4", { autoplay: false });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(sidecarChunks, 1);
  assert.match(videoEl.src, /^blob:vct\/\d+\?size=4$/);
  sidecarLoader.destroy();

  // Without window.sidecar, premature 'ended' at 7s triggers chunked Blob failover cleanly
  const { sandbox: httpSb } = createMediaLoaderSandbox({ blobMode: false });
  const listeners = new Map();
  let endedRecoveryChunks = 0;
  const httpLoader = httpSb.window.VctStudioMediaLoader.createMediaLoader({
    apiFetch: async () => {
      endedRecoveryChunks += 1;
      return {
        ok: true,
        status: 206,
        headers: new Map([["content-type", "video/mp4"], ["content-range", "bytes 0-3/4"]]),
        arrayBuffer: async () => new Uint8Array(4).buffer
      };
    },
    buildMediaSrc: (u) => u
  });
  const httpVideo = {
    tagName: "VIDEO",
    dataset: {},
    attributes: new Map(),
    src: "",
    currentTime: 7.0,
    duration: 56.5,
    paused: false,
    ended: true,
    readyState: 2,
    getAttribute(k) { return k === "src" ? (this.src || null) : (this.attributes.get(k) ?? null); },
    removeAttribute(k) { this.attributes.delete(k); if (k === "src") this.src = ""; },
    addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); },
    removeEventListener(ev, fn) { listeners.get(ev)?.delete(fn); },
    async play() {},
    load() {}
  };
  httpLoader.bindMediaSource(httpVideo, "/api/media?path=renders%2Fout.mp4&v=1-4", { autoplay: false });
  for (const fn of Array.from(listeners.get("ended") || [])) fn();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(endedRecoveryChunks, 1);
  assert.match(httpVideo.src, /^blob:vct\/\d+\?size=4$/);
  httpLoader.destroy();
});
