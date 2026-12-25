import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { VctStore } from "../lib/store.js";
import { MediaSecurityError } from "../lib/studio-media.js";
import { sanitizeAndRewritePreviewHtml } from "../lib/studio-preview.js";
import { collectMediaReviewSection } from "../lib/studio-review.js";
import { startStudioServer } from "../sidecars/studio/server.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const MIN_PNG = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082", "hex");

function makeIsolatedEnv(tmpRoot) {
  return {
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json"),
    VCT_AUDIOCPP_DIR: path.join(tmpRoot, "audiocpp"),
    VCT_TTS_CACHE_DIR: path.join(tmpRoot, "tts-cache")
  };
}

const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 0));

function makeDeferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

class MockClassList {
  constructor() { this._set = new Set(); }
  _sync(val) { this._set = new Set(String(val || "").split(/\s+/).filter(Boolean)); }
  add(...tokens) { for (const t of tokens) if (t) this._set.add(t); }
  remove(...tokens) { for (const t of tokens) this._set.delete(t); }
  contains(token) { return this._set.has(token); }
  toggle(token, force) { const n = force === undefined ? !this._set.has(token) : Boolean(force); n ? this._set.add(token) : this._set.delete(token); return n; }
}

class MockElement {
  constructor(tagName, ownerDocument) {
    Object.assign(this, { nodeType: 1, tagName: String(tagName).toUpperCase(), ownerDocument, classList: new MockClassList(), _attrs: new Map(), dataset: {}, style: {}, children: [], parentNode: null, host: null, shadowRoot: null, _listeners: new Map(), _text: "", disabled: false, src: "", pauseCount: 0, loadCount: 0 });
  }
  get id() { return this._attrs.get("id") || ""; }
  set id(v) { v ? this._attrs.set("id", String(v)) : this._attrs.delete("id"); }
  get className() { return Array.from(this.classList._set).join(" "); }
  set className(v) { this.classList._sync(v); }
  get childNodes() { return this.children; }
  get attributes() { return Array.from(this._attrs.entries(), ([name, value]) => ({ name, value })); }
  get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join("") : this._text; }
  set textContent(v) { this.children = []; this._text = v == null ? "" : String(v); }
  get isConnected() { for (let c = this; c; c = c.parentNode || c.host) if (c === this.ownerDocument.body) return true; return false; }
  setAttribute(k, v) { const s = String(v); this._attrs.set(k, s); if (k === "class") this.className = s; if (k === "src") this.src = s; }
  getAttribute(k) { return k === "class" ? (this.className || null) : k === "src" ? (this.src || this._attrs.get("src") || null) : (this._attrs.get(k) ?? null); }
  removeAttribute(k) { this._attrs.delete(k); if (k === "src") this.src = ""; }
  append(...nodes) { for (const n of nodes) if (n) { n.parentNode?.removeChild(n); n.parentNode = this; this.children.push(n); } }
  prepend(...nodes) { for (let i = nodes.length - 1; i >= 0; i -= 1) if (nodes[i]) { nodes[i].parentNode?.removeChild(nodes[i]); nodes[i].parentNode = this; this.children.unshift(nodes[i]); } }
  removeChild(n) { const i = this.children.indexOf(n); if (i >= 0) { this.children.splice(i, 1); n.parentNode = null; } return n; }
  replaceChildren(...nodes) { for (const old of this.children) old.parentNode = null; this.children = []; this._text = ""; this.append(...nodes); }
  attachShadow({ mode } = {}) { const r = new MockElement("#SHADOW-ROOT", this.ownerDocument); r.mode = mode || "open"; r.host = this; r.adoptedStyleSheets = []; this.shadowRoot = r; return r; }
  cloneNode(deep = false) {
    const copy = new MockElement(this.tagName, this.ownerDocument);
    for (const [k, v] of this._attrs.entries()) copy.setAttribute(k, v);
    copy.dataset = { ...this.dataset }; copy._text = this._text;
    if (deep) for (const c of this.children) copy.append(c.cloneNode(true));
    return copy;
  }
  addEventListener(type, fn) { if (!this._listeners.has(type)) this._listeners.set(type, new Set()); this._listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
  click() { const e = { type: "click", target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} }; for (const fn of Array.from(this._listeners.get("click") || [])) fn.call(this, e); }
  pause() { this.pauseCount += 1; }
  load() { this.loadCount += 1; }
  matchesSelector(sel) {
    const m = /^(\*|[a-zA-Z0-9_-]+)(?:\[([a-zA-Z0-9_-]+)\])?$/.exec(sel.trim());
    return Boolean(m && (m[1] === "*" || this.tagName === m[1].toUpperCase()) && (!m[2] || this.getAttribute(m[2]) !== null));
  }
  querySelectorAll(sel) { const parts = String(sel).split(",").map((p) => p.trim()).filter(Boolean); return this.findAll((n) => n.nodeType === 1 && parts.some((p) => n.matchesSelector(p))); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  findAll(pred, out = []) { for (const c of this.children) { if (pred(c)) out.push(c); if (typeof c.findAll === "function") c.findAll(pred, out); } return out; }
  scrollIntoView() {}
}

function parseHtmlToMockDoc(doc, html) {
  const root = new MockElement("html", doc);
  const head = new MockElement("head", doc);
  const body = new MockElement("body", doc);
  root.append(head, body);
  const stack = [body];
  const voidTags = new Set(["img", "source", "embed", "base", "br", "hr", "meta", "link", "input"]);
  const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9:-]+)\s*>|<([a-zA-Z0-9:-]+)([^>]*)>|([^<]+)/g;
  for (let m; (m = tokenRe.exec(String(html || ""))) !== null;) {
    if (m[1]) {
      const closeTag = m[1].toUpperCase();
      for (let i = stack.length - 1; i >= 1; i -= 1) if (stack[i].tagName === closeTag) { stack.length = i; break; }
    } else if (m[2]) {
      const tag = m[2].toLowerCase();
      const node = new MockElement(tag, doc);
      const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g;
      for (let am; (am = attrRe.exec(m[3] || "")) !== null;) if (am[1] !== "/") node.setAttribute(am[1], am[2] ?? am[3] ?? am[4] ?? "");
      stack[stack.length - 1].append(node);
      if (!voidTags.has(tag) && !(m[3] || "").trim().endsWith("/")) stack.push(node);
    } else if (m[4]) {
      const cur = stack[stack.length - 1];
      if (cur.tagName === "STYLE" || cur.tagName === "SCRIPT") cur._text += m[4];
      else cur.append({ nodeType: 3, textContent: m[4], parentNode: null, cloneNode() { return { ...this }; } });
    }
  }
  return { head, body, querySelectorAll: (sel) => root.querySelectorAll(sel) };
}

function createDomSandbox({ includeDomParser = false, blobMode = false } = {}) {
  let nextObjId = 0;
  const createdUrls = new Set();
  const revokedUrls = [];
  const doc = {
    body: null,
    createElement: (tag) => new MockElement(tag, doc),
    getElementById: (id) => (id && doc.body ? doc.body.findAll((n) => n.id === id)[0] || null : null),
    addEventListener: () => {},
    removeEventListener: () => {},
    importNode: (node, deep) => node.cloneNode(Boolean(deep))
  };
  doc.body = new MockElement("body", doc);
  class MockAbortController {
    constructor() { this.aborted = false; this.signal = { aborted: false, listeners: [], addEventListener: (_e, fn) => this.signal.listeners.push(fn), removeEventListener: () => {} }; }
    abort() { this.aborted = true; this.signal.aborted = true; for (const fn of this.signal.listeners) fn(); }
  }
  class MockBlob {
    constructor(parts, opts = {}) { this.parts = parts; this.type = opts.type || ""; this.size = parts.reduce((a, p) => a + (p?.byteLength || p?.length || 0), 0); }
  }
  class MockURL extends URL {}
  MockURL.createObjectURL = (blob) => { nextObjId += 1; const u = `blob:vct/${nextObjId}?size=${blob.size}`; createdUrls.add(u); return u; };
  MockURL.revokeObjectURL = (u) => { revokedUrls.push(u); createdUrls.delete(u); };
  class MockCSSStyleSheet { replaceSync(css) { this.cssText = String(css || ""); } }
  const sandbox = {
    window: null, document: doc, HTMLElement: MockElement, CSSStyleSheet: MockCSSStyleSheet, navigator: {}, URL: MockURL, Blob: MockBlob, AbortController: MockAbortController,
    setTimeout, clearTimeout, Promise, Set, Map, Array, Number, String, Boolean, Math, Uint8Array, Error, TypeError, JSON,
    location: blobMode ? { protocol: "blob:", origin: "null" } : { protocol: "http:", origin: "http://127.0.0.1:8787" }
  };
  if (includeDomParser) sandbox.DOMParser = function () { return { parseFromString: (html) => parseHtmlToMockDoc(doc, html) }; };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  return { doc, sandbox, createdUrls, revokedUrls };
}

test("POST /api/open - launches media and preview URLs via DI and rejects invalid targets", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-studio-open-"));
  const workspace = path.join(tmpRoot, "proj");
  const env = makeIsolatedEnv(tmpRoot);
  let store = null;
  let server = null;
  const launches = [];
  try {
    fs.mkdirSync(path.join(workspace, ".vct", "renders"), { recursive: true });
    fs.mkdirSync(path.join(workspace, ".vct", "previews"), { recursive: true });
    const demoMp4 = path.join(workspace, ".vct", "renders", "demo.mp4");
    const compareHtml = path.join(workspace, ".vct", "previews", "compare.html");
    const disallowedTxt = path.join(workspace, ".vct", "notes.txt");
    const outsideMp4 = path.join(tmpRoot, "x.mp4");
    fs.writeFileSync(demoMp4, "mp4-bytes", "utf8");
    fs.writeFileSync(compareHtml, "<html><body>compare</body></html>", "utf8");
    fs.writeFileSync(disallowedTxt, "notes", "utf8");
    fs.writeFileSync(outsideMp4, "outside", "utf8");

    store = new VctStore({ cwd: workspace, dbPath: path.join(tmpRoot, "vct.db"), globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
    server = await startStudioServer({
      cwd: workspace, store, port: 0, forceStandalone: true, env,
      doctorRunner: async () => ({ platform: process.platform, arch: process.arch, runtimes: {}, capabilities: {}, recommendations: [] }),
      openLauncher: async (payload) => { launches.push(payload); }
    });

    const postOpen = async (body) => {
      const res = await fetch(`${server.url}/api/open`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body)
      });
      return { status: res.status, body: await res.json() };
    };

    const realMedia = fs.realpathSync.native ? fs.realpathSync.native(demoMp4) : fs.realpathSync(demoMp4);
    const mediaRes = await postOpen({ path: ".vct/renders/demo.mp4", kind: "media" });
    assert.equal(mediaRes.status, 200);
    assert.deepEqual(mediaRes.body, { ok: true, opened: true, kind: "media", path: ".vct/renders/demo.mp4" });
    assert.equal(Object.hasOwn(mediaRes.body, "target"), false);
    assert.equal(launches.length, 1);
    assert.equal(launches[0].target, realMedia);
    assert.equal(launches[0].isUrl, false);
    const previewRes = await postOpen({ path: "compare.html", kind: "preview" });
    assert.equal(previewRes.status, 200);
    assert.deepEqual(previewRes.body, { ok: true, opened: true, kind: "preview", path: ".vct/previews/compare.html" });
    assert.equal(Object.hasOwn(previewRes.body, "target"), false);
    assert.equal(launches.length, 2);
    const previewUrl = new URL(launches[1].target);
    assert.equal(previewUrl.origin, `http://127.0.0.1:${server.port}`);
    assert.equal(previewUrl.pathname, "/api/preview");
    assert.equal(previewUrl.searchParams.get("path"), "compare.html");
    assert.equal(launches[1].isUrl, true);

    for (const [payload, expectedStatus] of [
      [{ path: "../x.mp4", kind: "media" }, 403],
      [{ path: ".vct/notes.txt", kind: "media" }, 403],
      [{ path: ".vct/renders/missing.mp4", kind: "media" }, 404],
      [{ path: "", kind: "media" }, 400],
      [{ path: ".vct/renders/demo.mp4", kind: "invalid-kind" }, 400]
    ]) {
      const errRes = await postOpen(payload);
      assert.equal(errRes.status, expectedStatus);
      assert.equal(typeof errRes.body.error, "string");
      assert.ok(errRes.body.error.length > 0);
    }
    assert.equal(launches.length, 2);
  } finally {
    if (server) await server.close();
    if (store) store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("sanitizeAndRewritePreviewHtml - rewrites workspace media, preserves HTTPS query params, and blocks XSS vectors", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-preview-san-"));
  const workspace = path.join(tmpRoot, "proj");
  const previewsDir = path.join(workspace, ".vct", "previews");
  const previewFile = path.join(previewsDir, "compare.html");
  try {
    fs.mkdirSync(previewsDir, { recursive: true });
    fs.mkdirSync(path.join(workspace, "images"), { recursive: true });
    fs.mkdirSync(path.join(workspace, "music"), { recursive: true });
    fs.writeFileSync(path.join(workspace, "images", "shot.png"), MIN_PNG);
    fs.writeFileSync(path.join(workspace, "music", "theme.mp3"), "mp3", "utf8");
    fs.writeFileSync(path.join(tmpRoot, "outside.png"), MIN_PNG);

    const dirtyHtml = [
      '<!doctype html><base href="https://evil.test/"><script>alert("xss")</script>',
      '<iframe src="https://evil.test/frame"></iframe><object data="https://evil.test/obj"></object><embed src="https://evil.test/emb">',
      "<!--><script>alert(2)</script><!---><script>alert(3)</script><!-- comment --!><script>alert(4)</script><<<embed>embed>embed>",
      '<svg/onload=alert(1)><style><img onerror=alert(1) src=x></style></svg><img/src="../../images/shot.png" onerror="alert(1)">',
      '<audio controls src="../../music/theme.mp3"></audio><img src="../../../outside.png"><img src="file:///etc/passwd">',
      '<img src="//evil.test/a.png"><img src="/etc/passwd"><img src="/api/preview?path=compare.html">',
      '<a href="java&Tab;script:alert(1)">bad</a><a href="https://example.com/watch?a=1&num=2">ok</a>'
    ].join("\n");

    const clean = sanitizeAndRewritePreviewHtml(dirtyHtml, { workspaceRoot: workspace, previewFilePath: previewFile });
    const encWs = encodeURIComponent(path.resolve(workspace));
    assert.ok(clean.includes(`src="/api/media?workspace=${encWs}&amp;path=images%2Fshot.png"`));
    assert.ok(clean.includes(`src="/api/media?workspace=${encWs}&amp;path=music%2Ftheme.mp3"`));
    assert.ok(clean.includes('href="https://example.com/watch?a=1&amp;num=2"'));
    for (const forbidden of ["<script", "<iframe", "<object", "<embed", "<base", "onload", "onerror", "javascript:", "java\tscript", "outside.png", "file://", "//evil.test", "/etc/passwd", "/api/preview"]) {
      assert.equal(clean.toLowerCase().includes(forbidden), false, `Forbidden token leaked: ${forbidden}`);
    }

    const tooDeep = "<".repeat(66) + "embed>".repeat(66);
    assert.throws(
      () => sanitizeAndRewritePreviewHtml(tooDeep, { workspaceRoot: workspace, previewFilePath: previewFile }),
      (err) => err instanceof MediaSecurityError && err.statusCode === 422
    );
    assert.throws(() => sanitizeAndRewritePreviewHtml(null, { workspaceRoot: workspace, previewFilePath: previewFile }), TypeError);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("studio-review - parses candidates array and preserves unresolved 3d_models and image_dir kinds", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-review-cand-"));
  const workspace = path.join(tmpRoot, "proj");
  const vctDir = path.join(workspace, ".vct");
  try {
    fs.mkdirSync(path.join(vctDir, "assets"), { recursive: true });
    fs.writeFileSync(path.join(vctDir, "assets", "hero.png"), MIN_PNG);
    fs.writeFileSync(path.join(vctDir, "media-review.json"), JSON.stringify({
      title: "Candidates Format",
      candidates: [
        { id: "c_img", label: "Hero", kind: "image", status: "approved", file: "assets/hero.png" },
        { id: "c_3d", label: "Rigged Scene", kind: "3d_models", status: "pending", path: "models/scene.glb" },
        { id: "c_dir", label: "Frames Dir", type: "image_dir", status: "rejected", path: "renders/frames" },
        { id: "c_missing", label: "Empty", path: "" }
      ]
    }), "utf8");

    const section = collectMediaReviewSection(vctDir, workspace);
    assert.equal(section.exists, true);
    assert.equal(section.error, null);
    assert.equal(section.title, "Candidates Format");
    assert.equal(section.totalCount, 4);
    assert.equal(section.approvedCount, 1);
    assert.equal(section.pendingCount, 2);
    assert.equal(section.rejectedCount, 1);
    assert.equal(section.items[0].kind, "image");
    assert.match(section.items[0].mediaUrl, /^\/api\/media\?path=assets%2Fhero\.png&v=\d+-\d+$/);
    assert.equal(section.items[1].kind, "3d_models");
    assert.equal(section.items[1].mediaUrl, null);
    assert.equal(section.items[1].relativePath, "models/scene.glb");
    assert.equal(section.items[2].kind, "image_dir");
    assert.equal(section.items[2].mediaUrl, null);
    assert.equal(section.items[2].relativePath, "renders/frames");
    assert.equal(section.items[3].kind, "unknown");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("jobs-view.js - switches watched render, switches back to latest, and disposes active video via releaseMediaSource", () => {
  const { doc, sandbox } = createDomSandbox();
  const addNode = (parent, tag, id, cls = "") => { const n = doc.createElement(tag); if (id) n.id = id; if (cls) n.className = cls; parent.append(n); return n; };
  const mon = addNode(doc.body, "section", "monitor-panel", "monitor-panel");
  const frameWrap = addNode(mon, "div", "monitor-frame-wrap", "monitor-frame-wrap");
  addNode(frameWrap, "svg", "monitor-safe-overlay", "safe-overlay hidden");
  const mediaHost = addNode(mon, "div", "monitor-media-host", "monitor-media-host hidden");
  mediaHost.append(frameWrap);
  for (const [id, cls] of [["monitor-mode-badge", "badge hidden"], ["monitor-specs", "mono-dim"], ["monitor-tc", "tc-readout"]]) addNode(mon, "span", id, cls);
  for (const [id, cls] of [["monitor-actions", "monitor-head-actions"], ["monitor-placeholder", "monitor-empty"], ["monitor-toolbar", "monitor-toolbar hidden"], ["monitor-path-bar", "monitor-path-bar hidden"]]) addNode(mon, "div", id, cls);
  addNode(mon, "button", "monitor-ab-btn", "btn hidden");
  for (const [tag, id] of [["span", "jobs-count-pill"], ["span", "jobs-smoke-pill"], ["div", "jobs-container"], ["div", "review-notes-list"]]) addNode(doc.body, tag, id);
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "monitor-view.js"), "utf8"), sandbox);
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "jobs-view.js"), "utf8"), sandbox);

  const releasedEls = [];
  const deps = {
    el: (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = String(text); return n; },
    formatDuration: (ms) => `${ms}ms`,
    buildMediaSrc: (u) => u || "",
    openLightbox: () => {},
    bindMediaSource: (node, url) => { node.src = url; node.load(); },
    releaseMediaSource: (node) => { releasedEls.push(node); node.removeAttribute("src"); node.load(); }
  };
  const mkJob = (id, name) => ({ id, tool: "vct_render", engine: "hyperframes", status: "ok", outputPath: `/ws/.vct/renders/${name}`, outputRelativePath: `.vct/renders/${name}`, outputMediaUrl: `/api/media?path=renders%2F${name}`, outputIsVideo: true, isSmokeTest: false, durationMs: 100 });
  const [j1, j2, j3] = [1, 2, 3].map((i) => mkJob(i, `v${i}.mp4`));
  try {
    sandbox.window.VctStudioJobs.renderJobs({ total: 2, rendersCount: 2, smokeCount: 0, items: [j2, j1], featuredVideo: j2 }, deps);
    const p2 = doc.getElementById("latest-video-player");
    assert.equal(p2.src, j2.outputMediaUrl);

    doc.body.findAll((n) => n.tagName === "BUTTON" && (n.textContent === "Watch" || n.textContent === "Watching"))[1].click();
    assert.deepEqual(releasedEls, [p2]);
    assert.equal(p2.pauseCount, 1);
    const p1 = doc.getElementById("latest-video-player");
    assert.equal(p1.src, j1.outputMediaUrl);

    sandbox.window.VctStudioJobs.renderJobs({ total: 3, rendersCount: 3, smokeCount: 0, items: [j3, j2, j1], featuredVideo: j3 }, deps);
    doc.body.findAll((n) => n.tagName === "BUTTON" && (n.textContent === "Watch" || n.textContent === "Watching"))[0].click();
    const p3 = doc.getElementById("latest-video-player");
    assert.equal(p3.src, j3.outputMediaUrl);

    sandbox.window.VctStudioJobs.closeVideoPreview();
    assert.equal(releasedEls.at(-1), p3);
    assert.equal(p3.pauseCount, 1);
  } finally {
    sandbox.window.VctStudioJobs.closeVideoPreview();
  }
});

test("media-loader.js - releaseMediaSource aborts in-flight fetch & revokes blob URL, bindMediaSource calls load()", async () => {
  const { doc, sandbox, createdUrls, revokedUrls } = createDomSandbox({ blobMode: true });
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "media-loader.js"), "utf8"), sandbox);
  const { createMediaLoader } = sandbox.window.VctStudioMediaLoader;

  const directEl = doc.createElement("video");
  const directLoader = createMediaLoader({ apiFetch: async () => { throw new Error("unexpected"); }, buildMediaSrc: (u) => u, isBlobMode: () => false });
  directLoader.bindMediaSource(directEl, "/api/media?path=direct.mp4");
  assert.equal(directEl.loadCount, 1);
  assert.equal(directEl.src, "/api/media?path=direct.mp4");

  const pending = makeDeferred();
  let inFlightSignal = null;
  const loader = createMediaLoader({
    apiFetch: (url, opts) => {
      if (url.includes("pending.mp4")) { inFlightSignal = opts.signal; return pending.promise; }
      return Promise.resolve({ ok: true, status: 200, headers: new Map([["content-type", "video/mp4"], ["content-length", "4"]]), arrayBuffer: async () => new Uint8Array(4).buffer });
    },
    buildMediaSrc: (u) => u
  });

  try {
    const abortVideo = doc.createElement("video");
    loader.bindMediaSource(abortVideo, "/api/media?path=pending.mp4");
    assert.equal(inFlightSignal.aborted, false);
    loader.releaseMediaSource(abortVideo);
    assert.equal(inFlightSignal.aborted, true);
    assert.equal(abortVideo.loadCount, 1);
    assert.equal(abortVideo.getAttribute("src"), null);
    pending.reject(new Error("aborted"));
    await flushAsync();

    const activeVideo = doc.createElement("video");
    loader.bindMediaSource(activeVideo, "/api/media?path=ready.mp4");
    await flushAsync();
    const blobUrl = activeVideo.src;
    assert.match(blobUrl, /^blob:vct\/\d+\?size=4$/);
    assert.equal(activeVideo.loadCount, 1);
    assert.equal(createdUrls.has(blobUrl), true);

    loader.releaseMediaSource(activeVideo);
    assert.equal(revokedUrls.includes(blobUrl), true);
    assert.equal(createdUrls.has(blobUrl), false);
    assert.equal(activeVideo.loadCount, 2);
    assert.equal(activeVideo.getAttribute("src"), null);
  } finally {
    directLoader.destroy(); loader.destroy();
  }
});

test("media-review-view.js - Open Preview posts /api/open, Shadow DOM mounts & binds media, stale mount does not clobber", async () => {
  const { doc, sandbox } = createDomSandbox({ includeDomParser: true });
  sandbox.window.open = () => { throw new Error("window.open must not be called"); };
  const pill = doc.createElement("span"); pill.id = "media-review-summary-pill";
  const list = doc.createElement("div"); list.id = "media-review-list";
  doc.body.append(pill, list);
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "media-review-view.js"), "utf8"), sandbox);

  const openCalls = [];
  const boundCalls = [];
  const releasedCalls = [];
  const previewFetches = [];
  let statusText = "";
  const deps = {
    el: (tag, cls, text) => { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = String(text); return n; },
    buildMediaSrc: (u) => u || "",
    bindMediaSource: (node, url) => { boundCalls.push({ tag: node.tagName, url }); node.src = url; node.load(); },
    releaseMediaSource: (node) => { releasedCalls.push(node); node.removeAttribute("src"); },
    setStatusText: (t) => { statusText = t; },
    apiFetch: (url, opts = {}) => {
      if (url === "/api/open") {
        openCalls.push(opts);
        const body = JSON.parse(opts.body);
        return body.path === "fail.html"
          ? Promise.resolve({ ok: false, status: 403, json: async () => ({ error: "Forbidden" }) })
          : Promise.resolve({ ok: true, status: 200, json: async () => ({ ok: true }) });
      }
      const d = makeDeferred();
      previewFetches.push({ url, ...d });
      return d.promise;
    }
  };

  try {
    sandbox.window.VctStudioMediaReview.renderMediaReview({
      totalCount: 2, pendingCount: 2, approvedCount: 0, rejectedCount: 0,
      items: [
        { id: "p1", label: "Compare", kind: "html", status: "pending", relativePath: ".vct/previews/compare.html", previewUrl: "/api/preview?path=compare.html" },
        { id: "p2", label: "Blocked", kind: "html", status: "pending", relativePath: "fail.html", previewUrl: "/api/preview?path=fail.html" }
      ]
    }, deps);

    const openBtns = doc.body.findAll((n) => n.tagName === "BUTTON" && n.textContent === "Open Preview");
    openBtns[0].click();
    await flushAsync();
    assert.equal(openCalls.length, 1);
    assert.equal(openCalls[0].method, "POST");
    assert.deepEqual(JSON.parse(openCalls[0].body), { path: ".vct/previews/compare.html", kind: "preview" });

    openBtns[1].click();
    await flushAsync();
    assert.equal(statusText, "Open preview failed: HTTP 403: Forbidden");
    assert.equal(doc.body.findAll((n) => n.classList.contains("open-error-feedback") || n.classList.contains("media-error-badge")).length, 1);

    const toggleBtn = doc.body.findAll((n) => n.tagName === "BUTTON" && n.textContent === "Inline Preview")[0];
    toggleBtn.click(); // mount #1 (stale)
    toggleBtn.click(); // hide #1
    toggleBtn.click(); // mount #2 (active)
    assert.equal(previewFetches.length, 2);

    const sampleHtml = [
      "<style>:root { --c: #fff; } body { margin: 0; }</style>",
      "<script>window.evil=1</script>",
      '<div onclick="xss()"><img src="/api/media?workspace=ws&path=a.png"><img src="https://evil.test/x.png"></div>',
      '<video><source src="/api/media?workspace=ws&path=b.mp4"></video>'
    ].join("");
    previewFetches[1].resolve({ ok: true, status: 200, text: async () => sampleHtml });
    await flushAsync();

    const activeHosts = doc.body.findAll((n) => n.classList.contains("review-html-frame"));
    assert.equal(activeHosts.length, 1);
    const activeHost = activeHosts[0];
    assert.equal(activeHost.shadowRoot.mode, "open");
    assert.equal(activeHost.shadowRoot.querySelectorAll("script").length, 0);
    assert.equal(activeHost.shadowRoot.querySelectorAll("style").length, 0);
    const adoptedCss = activeHost.shadowRoot.adoptedStyleSheets.map((s) => s.cssText).join("\n");
    assert.ok(adoptedCss.includes(":host") && adoptedCss.includes(".vct-preview-body"));
    assert.deepEqual(boundCalls, [
      { tag: "IMG", url: "/api/media?workspace=ws&path=a.png" },
      { tag: "VIDEO", url: "/api/media?workspace=ws&path=b.mp4" }
    ]);

    // Resolving stale fetch #1 must NOT clobber activeHost or call releaseMediaSource
    previewFetches[0].resolve({ ok: true, status: 200, text: async () => '<img src="/api/media?workspace=ws&path=stale.png">' });
    await flushAsync();
    assert.deepEqual(doc.body.findAll((n) => n.classList.contains("review-html-frame")), [activeHost]);
    assert.equal(releasedCalls.length, 0);

    toggleBtn.click(); // hide active #2
    assert.equal(releasedCalls.length, 2);
    assert.equal(doc.body.findAll((n) => n.classList.contains("review-html-frame")).length, 0);
  } finally {
    sandbox.window.VctStudioMediaReview.resetReviewState();
  }
});
