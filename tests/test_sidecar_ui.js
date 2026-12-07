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
    const latest = node("section", "latest-video-section", "card featured-video-card is-empty");
    latest.append(
      node("span", "latest-video-mode-pill", "pill pill-muted hidden"),
      node("span", "latest-video-specs-pill", "pill pill-mono hidden"),
      node("div", "latest-video-actions", "output-actions"),
      node("div", "latest-video-body", "featured-video-body")
    );
    doc.body.append(
      latest,
      node("span", "jobs-count-pill", "pill pill-mono"),
      node("span", "jobs-smoke-pill", "meta-text"),
      node("div", "jobs-container", "jobs-table-wrap")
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
  for (const id of ["latest-video-section", "lightbox-prev-btn", "lightbox-next-btn", "lightbox-caption"]) {
    assert.ok(htmlSrc.includes(`id="${id}"`), `index.html missing #${id}`);
  }
  assert.equal(htmlSrc.includes("jobs-video-preview"), false, "index.html must not contain #jobs-video-preview");
  const lbPos = htmlSrc.indexOf("lightbox.js");
  const jvPos = htmlSrc.indexOf("/jobs-view.js");
  const appPos = htmlSrc.indexOf("/app.js");
  assert.ok(lbPos > 0 && jvPos > lbPos && appPos > jvPos, "index.html must load lightbox.js, jobs-view.js, app.js");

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
  const section = doc.getElementById("latest-video-section");
  const modePill = doc.getElementById("latest-video-mode-pill");
  const specsPill = doc.getElementById("latest-video-specs-pill");
  const firstPlayer = doc.getElementById("latest-video-player");

  assert.equal(section.classList.contains("is-empty"), false);
  assert.equal(firstPlayer.tagName, "VIDEO");
  assert.equal(firstPlayer.src, "/api/media?path=renders%2Fpromo-final.mp4&workspace=ws1");
  assert.equal(modePill.textContent, "full");
  assert.equal(specsPill.textContent, "1920x1080 · 60 fps");
  assert.equal(doc.getElementById("latest-video-path").textContent, ".vct/renders/promo-final.mp4");
  assert.equal(doc.getElementById("latest-video-reset-btn"), null);

  // Polling with identical latest media preserves existing <video> element
  VctStudioJobs.renderJobs(jobsPayload, deps);
  assert.equal(doc.getElementById("latest-video-player"), firstPlayer);
  assert.equal(firstPlayer.pauseCount, 0);

  // Watch button switches featured video and shows Back to Latest
  const watchButtons = doc.body.findAll((n) => n.classList.contains("btn-watch"));
  assert.equal(watchButtons.length, 3);
  assert.equal(watchButtons[1].textContent, "Watching");
  assert.equal(watchButtons[1].getAttribute("aria-pressed"), "true");
  assert.equal(watchButtons[2].textContent, "Watch");
  assert.equal(watchButtons[2].getAttribute("aria-pressed"), "false");

  watchButtons[2].click();
  assert.equal(firstPlayer.pauseCount, 1);
  assert.equal(firstPlayer.loadCount, 1);
  assert.equal(firstPlayer.getAttribute("src"), null);

  const secondPlayer = doc.getElementById("latest-video-player");
  assert.notEqual(secondPlayer, firstPlayer);
  assert.equal(secondPlayer.src, "/api/media?path=renders%2Fsmoke.mp4&workspace=ws1");
  assert.equal(secondPlayer.playCount, 1);
  assert.equal(modePill.textContent, "smoke");
  assert.equal(specsPill.textContent, "1280x720 · 30 fps · 7s");
  assert.equal(doc.getElementById("latest-video-reset-btn")?.textContent, "Back to Latest");

  VctStudioJobs.renderJobs(jobsPayload, deps);
  assert.equal(doc.getElementById("latest-video-player"), secondPlayer);

  doc.getElementById("latest-video-reset-btn").click();
  assert.equal(doc.getElementById("latest-video-player").src, "/api/media?path=renders%2Fpromo-final.mp4&workspace=ws1");
  assert.equal(doc.getElementById("latest-video-reset-btn"), null);

  // GIF output renders <img>; empty list restores empty state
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
  assert.equal(section.classList.contains("is-empty"), true);
  assert.equal(modePill.classList.contains("hidden"), true);
  assert.equal(specsPill.classList.contains("hidden"), true);
});

test("VctStudioJobs - collapsible Show/Hide error toggle, re-render persistence, pruning, and workspace switch reset", () => {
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
  let toggleBtns = jobsContainer.findAll((n) => n.classList.contains("btn-error-toggle"));
  assert.equal(toggleBtns.length, 2, "Only error jobs with non-empty errorMessage render a toggle");
  for (const btn of toggleBtns) {
    assert.equal(btn.textContent, "Show error");
    assert.equal(btn.getAttribute("aria-expanded"), "false");
  }
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 0);

  // Expand first error panel
  toggleBtns[0].click();
  assert.equal(toggleBtns[0].textContent, "Hide error");
  assert.equal(toggleBtns[0].getAttribute("aria-expanded"), "true");
  assert.equal(toggleBtns[0].classList.contains("is-active"), true);
  let panels = jobsContainer.findAll((n) => n.classList.contains("job-error-panel"));
  assert.equal(panels.length, 1);
  assert.equal(panels[0].id, toggleBtns[0].getAttribute("aria-controls"));
  assert.equal(panels[0].textContent, "ffmpeg exited with code 1\nmissing font Inter");

  // Re-render preserves expanded state
  VctStudioJobs.renderJobs(errorPayload, deps);
  toggleBtns = jobsContainer.findAll((n) => n.classList.contains("btn-error-toggle"));
  panels = jobsContainer.findAll((n) => n.classList.contains("job-error-panel"));
  assert.equal(toggleBtns[0].textContent, "Hide error");
  assert.equal(toggleBtns[0].getAttribute("aria-expanded"), "true");
  assert.equal(panels.length, 1);
  assert.equal(panels[0].textContent, "ffmpeg exited with code 1\nmissing font Inter");

  // Collapse back on click
  toggleBtns[0].click();
  assert.equal(toggleBtns[0].textContent, "Show error");
  assert.equal(toggleBtns[0].getAttribute("aria-expanded"), "false");
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 0);

  // Expand, then prune when job disappears and reappears
  toggleBtns[0].click();
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 1);
  VctStudioJobs.renderJobs({ total: 1, rendersCount: 1, smokeCount: 0, items: [errorPayload.items[1]] }, deps);
  VctStudioJobs.renderJobs(errorPayload, deps);
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 0);

  // Expand second error job (no outputPath), then reset on closeVideoPreview()
  toggleBtns = jobsContainer.findAll((n) => n.classList.contains("btn-error-toggle"));
  toggleBtns[1].click();
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 1);
  VctStudioJobs.closeVideoPreview();
  VctStudioJobs.renderJobs(errorPayload, deps);
  toggleBtns = jobsContainer.findAll((n) => n.classList.contains("btn-error-toggle"));
  assert.equal(toggleBtns[1].textContent, "Show error");
  assert.equal(toggleBtns[1].getAttribute("aria-expanded"), "false");
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 0);
});
