import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { VctStore } from "../lib/store.js";
import { startStudioServer } from "../sidecars/studio/server.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

class MockClassList {
  constructor() { this._set = new Set(); }
  _sync(val) { this._set = new Set(String(val || "").split(/\s+/).filter(Boolean)); }
  add(...tokens) { for (const t of tokens) if (t) this._set.add(t); }
  remove(...tokens) { for (const t of tokens) this._set.delete(t); }
  contains(token) { return this._set.has(token); }
  toggle(token, force) {
    const next = force === undefined ? !this._set.has(token) : Boolean(force);
    next ? this._set.add(token) : this._set.delete(token);
    return next;
  }
}

class MockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.classList = new MockClassList();
    this.attributes = new Map();
    this.style = {};
    this.children = [];
    this.parentNode = null;
    this._listeners = new Map();
    this._text = "";
    this.disabled = false;
    this.src = "";
    this.playCount = 0;
    this.pauseCount = 0;
    this.loadCount = 0;
  }
  get id() { return this.attributes.get("id") || ""; }
  set id(v) { v ? this.attributes.set("id", String(v)) : this.attributes.delete("id"); }
  get className() { return Array.from(this.classList._set).join(" "); }
  set className(v) { this.classList._sync(v); }
  get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join("") : this._text; }
  set textContent(v) { this.children = []; this._text = v == null ? "" : String(v); }
  get isConnected() {
    for (let cur = this; cur; cur = cur.parentNode) if (cur === this.ownerDocument.body) return true;
    return false;
  }
  setAttribute(k, v) { const s = String(v); this.attributes.set(k, s); if (k === "class") this.className = s; if (k === "src") this.src = s; }
  getAttribute(k) { return k === "class" ? (this.className || null) : k === "src" ? (this.src || this.attributes.get("src") || null) : (this.attributes.get(k) ?? null); }
  removeAttribute(k) { this.attributes.delete(k); if (k === "src") this.src = ""; }
  append(...nodes) {
    for (const n of nodes) {
      if (!n) continue;
      if (n.parentNode) n.parentNode.removeChild(n);
      n.parentNode = this;
      this.children.push(n);
    }
  }
  removeChild(n) { const i = this.children.indexOf(n); if (i >= 0) { this.children.splice(i, 1); n.parentNode = null; } return n; }
  replaceWith(n) {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx < 0) return;
    if (n.parentNode) n.parentNode.removeChild(n);
    n.parentNode = this.parentNode;
    this.parentNode.children.splice(idx, 1, n);
    this.parentNode = null;
  }
  remove() { this.parentNode?.removeChild(this); }
  replaceChildren(...nodes) { for (const old of this.children) old.parentNode = null; this.children = []; this._text = ""; this.append(...nodes); }
  addEventListener(type, fn) { if (!this._listeners.has(type)) this._listeners.set(type, new Set()); this._listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
  dispatchEvent(event) {
    const evt = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...event, target: event?.target ?? this, currentTarget: this };
    for (const fn of Array.from(this._listeners.get(evt.type) || [])) fn.call(this, evt);
    return evt;
  }
  click() { return this.dispatchEvent({ type: "click" }); }
  focus() { this.ownerDocument.activeElement = this; }
  scrollIntoView() {}
  play() { this.playCount += 1; return Promise.resolve(); }
  pause() { this.pauseCount += 1; }
  load() { this.loadCount += 1; }
  findAll(pred, out = []) { for (const c of this.children) { if (pred(c)) out.push(c); c.findAll(pred, out); } return out; }
}

function createMockDocument() {
  const listeners = new Map();
  const doc = {
    body: null,
    activeElement: null,
    createElement(tag) { return new MockElement(tag, doc); },
    getElementById(id) { return id && doc.body ? doc.body.findAll((n) => n.id === id)[0] || null : null; },
    addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
    removeEventListener(t, fn) { listeners.get(t)?.delete(fn); },
    listenerCount(t) { return listeners.get(t)?.size || 0; },
    dispatchEvent(event) {
      const evt = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, ...event };
      for (const fn of Array.from(listeners.get(evt.type) || [])) fn.call(doc, evt);
      return evt;
    }
  };
  doc.body = new MockElement("body", doc);
  return doc;
}

function mountStudioDom(doc, { includeLightbox = true, includeJobs = true } = {}) {
  const node = (tag, id, cls = "") => {
    const el = doc.createElement(tag);
    if (id) el.id = id;
    if (cls) el.className = cls;
    return el;
  };
  if (includeLightbox) {
    const modal = node("div", "lightbox-modal", "lightbox hidden");
    const card = node("div", "", "lightbox-card");
    card.append(
      node("span", "lightbox-title", "meta-text"),
      node("button", "lightbox-prev-btn", "btn btn-secondary btn-xs"),
      node("button", "lightbox-next-btn", "btn btn-secondary btn-xs"),
      node("button", "lightbox-close-btn", "btn btn-secondary"),
      node("img", "lightbox-img"),
      node("div", "lightbox-caption", "lightbox-caption meta-text hidden")
    );
    modal.append(card);
    doc.body.append(modal);
  }
  if (includeJobs) {
    const mon = node("section", "monitor-panel", "monitor-panel");
    const frameWrap = node("div", "monitor-frame-wrap", "monitor-frame-wrap");
    frameWrap.append(node("svg", "monitor-safe-overlay", "safe-overlay hidden"));
    const mediaHost = node("div", "monitor-media-host", "monitor-media-host hidden");
    mediaHost.append(frameWrap);
    mon.append(
      node("span", "monitor-mode-badge", "badge badge-muted hidden"),
      node("span", "monitor-specs", "mono-dim"),
      node("div", "monitor-actions", "monitor-head-actions"),
      node("div", "monitor-placeholder", "monitor-empty"),
      mediaHost,
      node("div", "monitor-toolbar", "monitor-toolbar hidden"),
      node("span", "monitor-tc", "tc-readout"),
      node("button", "monitor-ab-btn", "btn btn-ghost btn-xs hidden"),
      node("div", "monitor-path-bar", "monitor-path-bar hidden"),
      node("span", "latest-video-path", "mono-dim"),
      node("span", "monitor-engine-meta", "mono-dim")
    );
    doc.body.append(
      mon,
      node("span", "jobs-count-pill", "mono-dim"),
      node("span", "jobs-smoke-pill", "mono-dim"),
      node("div", "jobs-container", "job-cards-list"),
      node("div", "review-notes-list", "notes-list")
    );
  }
}

function loadStudioScript(doc, filename) {
  const sandbox = {
    window: null, document: doc, HTMLElement: MockElement, navigator: {},
    setTimeout, clearTimeout, Promise, Set, Map, Array, Number, String, Boolean, Math
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  if (filename === "jobs-view.js") {
    vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "monitor-view.js"), "utf8"), ctx, { filename: "monitor-view.js" });
  }
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", filename), "utf8"), ctx, { filename });
  return sandbox;
}

function makeDeps(doc) {
  return {
    el(tag, cls, text) {
      const node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    },
    formatDuration: (ms) => `${Math.round(Number(ms) || 0)}ms`,
    buildMediaSrc: (url) => (url ? `${url}&workspace=ws1` : ""),
    openLightbox: () => {}
  };
}

test("static & HTTP route contracts - lightbox.js and index.html match studio invariants", async () => {
  const lightboxSrc = fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "lightbox.js"), "utf8");
  const lineCount = lightboxSrc.split(/\r?\n/).length;
  assert.ok(lineCount < 500, `Expected lightbox.js (${lineCount} lines) < 500`);
  assert.equal(/\.innerHTML\s*=/.test(lightboxSrc), false, "Forbidden innerHTML assignment in lightbox.js");

  const htmlSrc = fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "index.html"), "utf8");
  for (const id of ["monitor-panel", "lightbox-prev-btn", "lightbox-next-btn", "lightbox-caption"]) {
    assert.ok(htmlSrc.includes(`id="${id}"`), `index.html missing #${id}`);
  }
  assert.equal(htmlSrc.includes("jobs-video-preview"), false, "index.html must not contain #jobs-video-preview");
  const lbPos = htmlSrc.indexOf("lightbox.js");
  const mvPos = htmlSrc.indexOf("/monitor-view.js");
  const jvPos = htmlSrc.indexOf("/jobs-view.js");
  const appPos = htmlSrc.indexOf("/app.js");
  assert.ok(lbPos > 0 && mvPos > lbPos && jvPos > mvPos && appPos > jvPos, "index.html must load lightbox.js, monitor-view.js, jobs-view.js, app.js");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-ui-"));
  const workspace = path.join(tmpRoot, "workspace");
  let store = null;
  let server = null;
  try {
    fs.mkdirSync(path.join(workspace, ".vct"), { recursive: true });
    const env = {
      VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
      VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
      VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json")
    };
    store = new VctStore({ cwd: workspace, dbPath: path.join(tmpRoot, "vct.db"), globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
    server = await startStudioServer({
      cwd: workspace, store, port: 0, forceStandalone: true, env,
      doctorRunner: async () => ({ platform: process.platform, arch: process.arch, runtimes: {}, capabilities: {}, recommendations: [] })
    });

    const lbRes = await fetch(`${server.url}/lightbox.js`);
    assert.equal(lbRes.status, 200);
    assert.equal(lbRes.headers.get("content-type"), "application/javascript; charset=utf-8");
    assert.equal(lbRes.headers.get("x-content-type-options"), "nosniff");
    assert.equal(await lbRes.text(), lightboxSrc);

    const idxRes = await fetch(`${server.url}/`);
    assert.equal(idxRes.status, 200);
    assert.equal(await idxRes.text(), htmlSrc);
    assert.equal((await fetch(`${server.url}/nonexistent.js`)).status, 404);
  } finally {
    if (server) await server.close();
    if (store) store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("VctStudioLightbox - carousel navigation, keyboard handling, focus restoration, and listener detach", () => {
  const emptyDoc = createMockDocument();
  const { VctStudioLightbox: noModalLb } = loadStudioScript(emptyDoc, "lightbox.js");
  noModalLb.init();
  noModalLb.setGallery([{ label: "A", src: "/a.png" }]);
  noModalLb.openAt(0);
  assert.equal(noModalLb.isOpen(), false);

  const doc = createMockDocument();
  mountStudioDom(doc, { includeLightbox: true, includeJobs: false });
  const triggerBtn = doc.createElement("button");
  triggerBtn.id = "trigger-thumb";
  doc.body.append(triggerBtn);
  const { VctStudioLightbox: lb } = loadStudioScript(doc, "lightbox.js");

  const modal = doc.getElementById("lightbox-modal");
  const titleEl = doc.getElementById("lightbox-title");
  const imgEl = doc.getElementById("lightbox-img");
  const captionEl = doc.getElementById("lightbox-caption");
  const prevBtn = doc.getElementById("lightbox-prev-btn");
  const nextBtn = doc.getElementById("lightbox-next-btn");
  const closeBtn = doc.getElementById("lightbox-close-btn");

  lb.init();
  lb.init(); // idempotent
  lb.openAt(0);
  assert.equal(lb.isOpen(), false);
  lb.open("Empty", "");
  assert.equal(lb.isOpen(), false);

  lb.setGallery([
    null,
    { label: "Missing src" },
    { label: "Blank src", src: "" },
    { label: "Sheet", src: "/sheet.png", caption: "   " },
    { label: "Shot 1", src: "/shot1.png", caption: "Opening hook" },
    { label: "Shot 2", src: "/shot2.png", caption: "CTA card" }
  ]);

  triggerBtn.focus();
  lb.openAt(NaN);
  assert.equal(lb.isOpen(), true);
  assert.equal(doc.listenerCount("keydown"), 1);
  assert.equal(doc.activeElement, closeBtn);
  assert.equal(titleEl.textContent, "1 / 3 — Sheet");
  assert.equal(imgEl.src, "/sheet.png");
  assert.equal(captionEl.textContent, "");
  assert.equal(captionEl.classList.contains("hidden"), true);
  assert.equal(prevBtn.disabled, false);
  assert.equal(nextBtn.disabled, false);

  lb.prev();
  assert.equal(titleEl.textContent, "3 / 3 — Shot 2");
  assert.equal(imgEl.src, "/shot2.png");
  assert.equal(captionEl.textContent, "CTA card");
  assert.equal(captionEl.classList.contains("hidden"), false);

  nextBtn.click();
  assert.equal(titleEl.textContent, "1 / 3 — Sheet");

  const rightEvt = doc.dispatchEvent({ type: "keydown", key: "ArrowRight" });
  assert.equal(rightEvt.defaultPrevented, true);
  assert.equal(titleEl.textContent, "2 / 3 — Shot 1");
  assert.equal(captionEl.textContent, "Opening hook");

  const leftEvt = doc.dispatchEvent({ type: "keydown", key: "ArrowLeft" });
  assert.equal(leftEvt.defaultPrevented, true);
  assert.equal(titleEl.textContent, "1 / 3 — Sheet");

  const enterEvt = doc.dispatchEvent({ type: "keydown", key: "Enter" });
  assert.equal(enterEvt.defaultPrevented, false);

  // setGallery while open preserves active src at its updated index
  lb.setGallery([
    { label: "Shot 1", src: "/shot1.png", caption: "Moved" },
    { label: "Sheet", src: "/sheet.png", caption: "Kept" }
  ]);
  assert.equal(titleEl.textContent, "2 / 2 — Sheet");
  assert.equal(captionEl.textContent, "Kept");

  modal.dispatchEvent({ type: "click", target: titleEl });
  assert.equal(lb.isOpen(), true);

  const escEvt = doc.dispatchEvent({ type: "keydown", key: "Escape" });
  assert.equal(escEvt.defaultPrevented, true);
  assert.equal(lb.isOpen(), false);
  assert.equal(doc.listenerCount("keydown"), 0);
  assert.equal(imgEl.getAttribute("src"), null);
  assert.equal(captionEl.classList.contains("hidden"), true);
  assert.equal(doc.activeElement, triggerBtn);

  // Disconnected trigger does not steal focus on close
  lb.openAt(99);
  assert.equal(titleEl.textContent, "2 / 2 — Sheet");
  doc.body.removeChild(triggerBtn);
  modal.dispatchEvent({ type: "click", target: modal });
  assert.equal(lb.isOpen(), false);
  assert.equal(doc.activeElement, closeBtn);

  // Unmatched open() disables nav; destroy() clears gallery and listeners
  lb.open("Standalone", "/solo.png");
  assert.equal(titleEl.textContent, "1 / 1 — Standalone");
  assert.equal(prevBtn.disabled, true);
  assert.equal(nextBtn.disabled, true);
  lb.destroy();
  assert.equal(lb.isOpen(), false);
  assert.equal(doc.listenerCount("keydown"), 0);
  lb.openAt(0);
  assert.equal(lb.isOpen(), false);
});

test("VctStudioJobs - featured video auto-selection, Watch/Back to Latest switching, and polling preservation", () => {
  const doc = createMockDocument();
  mountStudioDom(doc);
  const { VctStudioJobs } = loadStudioScript(doc, "jobs-view.js");
  const deps = makeDeps(doc);

  const jobsPayload = {
    total: 3, rendersCount: 3, smokeCount: 2,
    items: [
      { id: 103, tool: "vct_render", engine: "ffmpeg", status: "error", outputPath: "/ws/.vct/renders/failed.mp4", outputRelativePath: ".vct/renders/failed.mp4", outputMediaUrl: "/api/media?path=renders%2Ffailed.mp4", outputIsVideo: true, isSmokeTest: true, durationMs: 200, errorMessage: "ffmpeg exited with code 1" },
      { id: 102, tool: "vct_render", engine: "hyperframes", status: "ok", modeBadge: "full", outputPath: "/ws/.vct/renders/promo-final.mp4", outputRelativePath: ".vct/renders/promo-final.mp4", outputMediaUrl: "/api/media?path=renders%2Fpromo-final.mp4", outputIsVideo: true, isSmokeTest: false, resolution: "1920x1080", fps: 60, durationMs: 4200 },
      { id: 101, tool: "vct_render", engine: "ffmpeg", status: "ok", modeBadge: "smoke", outputPath: "/ws/.vct/renders/smoke.mp4", outputRelativePath: ".vct/renders/smoke.mp4", outputMediaUrl: "/api/media?path=renders%2Fsmoke.mp4", outputIsVideo: true, isSmokeTest: true, previewSeconds: 7, resolution: "1280x720", fps: 30, durationMs: 900 }
    ]
  };

  VctStudioJobs.renderJobs(jobsPayload, deps);
  const placeholder = doc.getElementById("monitor-placeholder");
  const modeBadge = doc.getElementById("monitor-mode-badge");
  const specsEl = doc.getElementById("monitor-specs");
  const firstPlayer = doc.getElementById("latest-video-player");

  assert.equal(placeholder.classList.contains("hidden"), true);
  assert.equal(firstPlayer.tagName, "VIDEO");
  assert.equal(firstPlayer.src, "/api/media?path=renders%2Fpromo-final.mp4&workspace=ws1");
  assert.equal(modeBadge.textContent, "final");
  assert.equal(specsEl.textContent, "1920x1080 · 60fps");
  assert.equal(doc.getElementById("latest-video-path").textContent, ".vct/renders/promo-final.mp4");

  // Polling with identical latest media preserves existing <video> element
  VctStudioJobs.renderJobs(jobsPayload, deps);
  assert.equal(doc.getElementById("latest-video-player"), firstPlayer);
  assert.equal(firstPlayer.pauseCount, 0);

  // Watch button switches featured video; A/B Compare toggles back/forth
  const watchButtons = doc.body.findAll((n) => n.tagName === "BUTTON" && (n.textContent === "Watch" || n.textContent === "Watching"));
  assert.equal(watchButtons.length, 3);
  assert.equal(watchButtons[1].textContent, "Watching");
  assert.equal(watchButtons[2].textContent, "Watch");

  watchButtons[2].click();
  assert.equal(firstPlayer.pauseCount, 1);
  assert.equal(firstPlayer.loadCount, 1);
  assert.equal(firstPlayer.getAttribute("src"), null);

  const secondPlayer = doc.getElementById("latest-video-player");
  assert.notEqual(secondPlayer, firstPlayer);
  assert.equal(secondPlayer.src, "/api/media?path=renders%2Fsmoke.mp4&workspace=ws1");
  assert.equal(secondPlayer.playCount, 1);
  assert.equal(modeBadge.textContent, "smoke");
  assert.equal(specsEl.textContent, "1280x720 · 30fps · 7.0s");

  VctStudioJobs.renderJobs(jobsPayload, deps);
  assert.equal(doc.getElementById("latest-video-player"), secondPlayer);

  // GIF output renders <img>; empty list restores empty placeholder
  VctStudioJobs.renderJobs({
    total: 1, rendersCount: 1, smokeCount: 0,
    items: [{
      id: 201, tool: "vct_render", engine: "ffmpeg", status: "ok",
      outputPath: "/ws/.vct/renders/loop.gif", outputRelativePath: ".vct/renders/loop.gif",
      outputMediaUrl: "/api/media?path=renders%2Floop.gif", outputIsVideo: false, durationMs: 500
    }]
  }, deps);
  assert.equal(doc.getElementById("latest-video-player").tagName, "IMG");
  assert.equal(doc.getElementById("latest-video-player").src, "/api/media?path=renders%2Floop.gif&workspace=ws1");

  VctStudioJobs.renderJobs({ total: 0, rendersCount: 0, smokeCount: 0, items: [] }, deps);
  assert.equal(placeholder.classList.contains("hidden"), false);
  assert.equal(modeBadge.classList.contains("hidden"), true);
});

test("VctStudioJobs - collapsible Error/Hide err toggle, re-render persistence, pruning, and workspace switch reset", () => {
  const doc = createMockDocument();
  mountStudioDom(doc);
  const { VctStudioJobs } = loadStudioScript(doc, "jobs-view.js");
  const deps = makeDeps(doc);

  const errorPayload = {
    total: 3, rendersCount: 3, smokeCount: 1,
    items: [
      { id: 301, tool: "vct_render", engine: "ffmpeg", status: "error", outputPath: "/ws/.vct/renders/bad.mp4", outputRelativePath: ".vct/renders/bad.mp4", outputMediaUrl: null, outputIsVideo: false, durationMs: 120, errorMessage: "ffmpeg exited with code 1\nmissing font Inter" },
      { id: 302, tool: "vct_render", engine: "ffmpeg", status: "error", outputPath: "", outputRelativePath: "", outputMediaUrl: null, outputIsVideo: false, durationMs: 70, errorMessage: "missing input audio" },
      { id: 303, tool: "vct_render", engine: "ffmpeg", status: "error", outputPath: "", outputRelativePath: "", outputMediaUrl: null, outputIsVideo: false, durationMs: 50, errorMessage: "" }
    ]
  };

  VctStudioJobs.renderJobs(errorPayload, deps);
  const jobsContainer = doc.getElementById("jobs-container");
  const getErrBtns = () => jobsContainer.findAll((n) => n.tagName === "BUTTON" && (n.textContent === "Error" || n.textContent === "Hide err"));
  let toggleBtns = getErrBtns();
  assert.equal(toggleBtns.length, 2, "Only error jobs with non-empty errorMessage render a toggle");
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 0);

  // Expand first error panel
  toggleBtns[0].click();
  assert.equal(toggleBtns[0].textContent, "Hide err");
  let panels = jobsContainer.findAll((n) => n.classList.contains("job-error-panel"));
  assert.equal(panels.length, 1);
  assert.equal(panels[0].textContent, "ffmpeg exited with code 1\nmissing font Inter");

  // Re-render preserves expanded state
  VctStudioJobs.renderJobs(errorPayload, deps);
  toggleBtns = getErrBtns();
  panels = jobsContainer.findAll((n) => n.classList.contains("job-error-panel"));
  assert.equal(toggleBtns[0].textContent, "Hide err");
  assert.equal(panels.length, 1);
  assert.equal(panels[0].textContent, "ffmpeg exited with code 1\nmissing font Inter");

  // Collapse back on click
  toggleBtns[0].click();
  assert.equal(toggleBtns[0].textContent, "Error");
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 0);

  // Expand, then clear on closeVideoPreview()
  toggleBtns[0].click();
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 1);
  VctStudioJobs.closeVideoPreview();
  VctStudioJobs.renderJobs(errorPayload, deps);
  toggleBtns = getErrBtns();
  assert.equal(toggleBtns[0].textContent, "Error");
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 0);
});

test("VctStudioJobs & VctStudioMonitor - hides duplicate-file A/B toggle and sequences seek before play on A/B switch", () => {
  const doc = createMockDocument();
  mountStudioDom(doc);
  const { VctStudioJobs } = loadStudioScript(doc, "jobs-view.js");
  const deps = makeDeps(doc);
  const abBtn = doc.getElementById("monitor-ab-btn");

  // Two DB job rows pointing at the exact same outputMediaUrl should not enable A/B
  VctStudioJobs.renderJobs({
    total: 2, rendersCount: 2, smokeCount: 0,
    items: [
      { id: 12, tool: "vct_render", engine: "hyperframes", status: "ok", outputPath: "/ws/.vct/renders/out.mp4", outputRelativePath: ".vct/renders/out.mp4", outputMediaUrl: "/api/media?path=renders%2Fout.mp4&v=1-100", outputIsVideo: true, fps: 30 },
      { id: 11, tool: "vct_render", engine: "hyperframes", status: "ok", outputPath: "/ws/.vct/renders/out.mp4", outputRelativePath: ".vct/renders/out.mp4", outputMediaUrl: "/api/media?path=renders%2Fout.mp4&v=1-100", outputIsVideo: true, fps: 30 }
    ]
  }, deps);
  assert.equal(abBtn.classList.contains("hidden"), true);

  // Two distinct render files enable A/B and sequence seek before play() when toggling while playing
  VctStudioJobs.renderJobs({
    total: 2, rendersCount: 2, smokeCount: 1,
    items: [
      { id: 22, tool: "vct_render", engine: "hyperframes", status: "ok", modeBadge: "full", outputPath: "/ws/.vct/renders/final.mp4", outputRelativePath: ".vct/renders/final.mp4", outputMediaUrl: "/api/media?path=renders%2Ffinal.mp4&v=2-200", outputIsVideo: true, isSmokeTest: false, fps: 30 },
      { id: 21, tool: "vct_render", engine: "hyperframes", status: "ok", modeBadge: "smoke", outputPath: "/ws/.vct/renders/smoke.mp4", outputRelativePath: ".vct/renders/smoke.mp4", outputMediaUrl: "/api/media?path=renders%2Fsmoke.mp4&v=1-100", outputIsVideo: true, isSmokeTest: true, fps: 30 }
    ]
  }, deps);
  assert.equal(abBtn.classList.contains("hidden"), false);

  const playerA = doc.getElementById("latest-video-player");
  playerA.paused = false;
  playerA.currentTime = 2.5;
  abBtn.click();

  const playerB = doc.getElementById("latest-video-player");
  assert.notEqual(playerB, playerA);
  assert.equal(playerB.preload, "auto");
  assert.equal(playerB.playCount, 0, "play() must wait for loadedmetadata seek instead of racing at t=0");
  playerB.duration = 20;
  playerB.currentTime = 0;
  playerB.dispatchEvent({ type: "loadedmetadata" });
  assert.equal(playerB.currentTime, 2.5);
  assert.equal(playerB.playCount, 0, "play() waits for seeked event when seeking to resumeTime");
  playerB.dispatchEvent({ type: "seeked" });
  assert.equal(playerB.playCount, 1);
});

test("VctStudioScript - inline Save (mark stale) sends script segment id even when storyboard shots omit segmentId", async () => {
  const doc = createMockDocument();
  const addNode = (tag, id, cls = "") => {
    const n = doc.createElement(tag);
    if (id) n.id = id;
    if (cls) n.className = cls;
    doc.body.append(n);
  };
  addNode("div", "pacing-bar");
  addNode("span", "pacing-summary");
  addNode("span", "voiceover-summary-pill");
  addNode("span", "voiceover-model-pill");
  addNode("div", "voiceover-brand-specs");
  addNode("div", "voiceover-master-box");
  addNode("span", "script-summary-pill");
  addNode("span", "script-stale-pill");
  addNode("div", "timeline-scene-list");

  const calls = [];
  const statuses = [];
  let refreshes = 0;
  let nextResponse = { ok: true, status: 200, async json() { return { ok: true }; } };

  const sandbox = {
    window: null,
    document: doc,
    Math,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    JSON
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "script-view.js"), "utf8"), sandbox, { filename: "script-view.js" });

  sandbox.window.VctStudioScript.renderUnifiedTimeline(
    {
      brandSystem: { brand: { aspectRatio: "9:16" } },
      storyboard: { shots: [{ index: 1, title: "Hook", durationSec: 4.0, kind: "infographic", notes: "Hook line" }] },
      script: { exists: true, totalWordCount: 5, targetWpm: 160, staleCount: 0, segments: [{ id: "scene_01_hook", index: 1, title: "Hook", text: "Original hook text.", visualCue: "HeroCard", shotKind: "infographic", estimatedDurationSec: 4.0, stale: false }] },
      voiceover: { exists: false, segments: [] }
    },
    {
      buildUrl: (p) => `${p}?workspace=test`,
      apiFetch: async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return nextResponse;
      },
      setStatusText: (msg) => statuses.push(msg),
      onRefreshRequested: () => { refreshes += 1; }
    }
  );

  const editBtn = doc.getElementById("timeline-scene-list").findAll((n) => n.tagName === "BUTTON" && n.textContent === "Edit")[0];
  assert.ok(editBtn);
  editBtn.click();

  const form = doc.getElementById("timeline-scene-list").findAll((n) => n.tagName === "FORM")[0];
  const ta = form.findAll((n) => n.tagName === "TEXTAREA")[0];

  // Empty/whitespace submission is rejected cleanly without calling API
  ta.value = "   ";
  await form.dispatchEvent({ type: "submit" });
  assert.equal(calls.length, 0);
  assert.equal(statuses.at(-1), "Edit failed: narration text cannot be empty");

  // Failed HTTP response surfaces backend JSON error message
  ta.value = "Updated hook copy.";
  nextResponse = { ok: false, status: 404, async json() { return { error: "Script missing" }; } };
  await form.dispatchEvent({ type: "submit" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, { segmentId: "scene_01_hook", text: "Updated hook copy." });
  assert.equal(statuses.at(-1), "Edit failed: HTTP 404: Script missing");

  // Valid submission resolves authoritative script segment id (not "seg_01")
  nextResponse = { ok: true, status: 200, async json() { return { ok: true }; } };
  await form.dispatchEvent({ type: "submit" });
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.segmentId, "scene_01_hook");
  assert.equal(statuses.at(-1), "Patched scene_01_hook (marked stale)");
  assert.equal(refreshes, 1);
});
