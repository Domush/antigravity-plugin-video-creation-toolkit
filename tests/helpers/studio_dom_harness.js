import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { REPO_ROOT, makeDeferred } from "./studio_test_helpers.js";

const STUDIO_DIR = path.join(REPO_ROOT, "sidecars", "studio");

export function okJsonResponse(payload) {
  return { ok: true, status: 200, async json() { return payload; } };
}

export function createMockElement(tagName, doc) {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  let disabledState = false;
  const tagUpper = String(tagName).toUpperCase();
  const el = {
    tagName: tagUpper,
    ownerDocument: doc,
    children: [],
    parentNode: null,
    style: {
      setProperty(k, v) { el.style[k] = v; }
    },
    disabledHistory: [],
    _text: "",
    classList: {
      add: (...tokens) => tokens.forEach((t) => t && classes.add(t)),
      remove: (...tokens) => tokens.forEach((t) => classes.delete(t)),
      contains: (t) => classes.has(t),
      toggle: (t, force) => {
        const next = force === undefined ? !classes.has(t) : Boolean(force);
        next ? classes.add(t) : classes.delete(t);
        return next;
      }
    },
    get id() { return attrs.get("id") || ""; },
    set id(v) { v ? attrs.set("id", String(v)) : attrs.delete("id"); },
    get className() { return Array.from(classes).join(" "); },
    set className(v) { classes.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
    get disabled() { return disabledState; },
    set disabled(v) {
      const next = Boolean(v);
      disabledState = next;
      el.disabledHistory.push(next);
    },
    get textContent() { return el.children.length ? el.children.map((c) => c.textContent).join("") : el._text; },
    set textContent(v) { el.children = []; el._text = v == null ? "" : String(v); },
    setAttribute(k, v) {
      const s = String(v);
      attrs.set(k, s);
      if (k === "class") el.className = s;
      if (k === "src") el.src = s;
    },
    setAttributeNS(_ns, k, v) { el.setAttribute(k, v); },
    getAttribute(k) {
      if (k === "class") return el.className || null;
      if (k === "src") return el.src || attrs.get("src") || null;
      return attrs.get(k) ?? null;
    },
    removeAttribute(k) {
      attrs.delete(k);
      if (k === "class") el.className = "";
      if (k === "src") el.src = "";
    },
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        if (n.parentNode) n.parentNode.removeChild(n);
        n.parentNode = el;
        el.children.push(n);
      }
    },
    appendChild(node) {
      el.append(node);
      return node;
    },
    removeChild(n) {
      const i = el.children.indexOf(n);
      if (i >= 0) { el.children.splice(i, 1); n.parentNode = null; }
      return n;
    },
    replaceChildren(...nodes) {
      el.children.forEach((c) => { c.parentNode = null; });
      el.children = [];
      el._text = "";
      el.append(...nodes);
    },
    contains(other) {
      let cur = other;
      while (cur) { if (cur === el) return true; cur = cur.parentNode; }
      return false;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    listenerCount(type) { return listeners.get(type)?.size || 0; },
    click() {
      const evt = { type: "click", target: el, currentTarget: el };
      for (const fn of Array.from(listeners.get("click") || [])) fn.call(el, evt);
    },
    findAll(pred, out = []) {
      for (const c of el.children) { if (pred(c)) out.push(c); c.findAll(pred, out); }
      return out;
    }
  };
  if (tagUpper === "TEXTAREA" || tagUpper === "INPUT") {
    el.readOnly = false;
  }
  return el;
}

export function createStudioHarness({ fetchImpl, returnWorkspaceUnsubscribe = false } = {}) {
  const doc = {
    readyState: "complete",
    activeElement: null,
    head: null,
    body: null,
    createElement(tag) { return createMockElement(tag, doc); },
    createElementNS(_ns, tag) { return createMockElement(tag, doc); },
    getElementById(id) { return id && doc.body ? doc.body.findAll((n) => n.id === id)[0] || null : null; },
    querySelector(sel) {
      const m = /^#(.+)$/.exec(sel);
      return m ? doc.getElementById(m[1]) : null;
    },
    addEventListener() {},
    removeEventListener() {}
  };
  doc.head = createMockElement("head", doc);
  doc.body = createMockElement("body", doc);

  const add = (tag, id, cls = "") => {
    const node = doc.createElement(tag);
    if (id) node.id = id;
    if (cls) node.className = cls;
    doc.body.append(node);
    return node;
  };
  for (const [tag, id, cls] of [
    ["span", "studio-version"], ["p", "workspace-label"], ["span", "engine-badge"], ["span", "status-message"],
    ["button", "refresh-btn", "btn btn-secondary"], ["button", "doctor-btn", "btn btn-primary"],
    ["button", "toggle-hints-btn", "btn-link"], ["div", "runtime-pills"], ["span", "health-summary-pill"],
    ["div", "runtime-hints", "hints-drawer hidden"], ["span", "brand-status-pill"], ["span", "brand-source-label"],
    ["span", "brand-specs-pill", "hidden"], ["div", "brand-configurator-root"], ["span", "rules-count-pill"],
    ["div", "learned-rules-list"]
  ]) add(tag, id, cls);

  let workspaceListener = null;
  let workspaceRegisterCount = 0;
  let workspaceUnsubscribeCount = 0;
  const pendingFetches = [];
  const resolvedFetchImpl = fetchImpl || ((url) => {
    const d = makeDeferred();
    pendingFetches.push({ url, ...d });
    return d.promise;
  });
  const lightboxCalls = { init: 0, destroy: 0, close: 0 };
  const intervals = [];
  let nextTimerId = 1;

  const sandbox = {
    window: null,
    document: doc,
    location: { origin: "http://127.0.0.1:8787", search: "" },
    URL, URLSearchParams, Headers, Date, Promise, Map, Set, Array, Object, String, Number, Boolean, Math, JSON,
    fetch: resolvedFetchImpl,
    VctStudioLightbox: {
      init() { lightboxCalls.init += 1; },
      destroy() { lightboxCalls.destroy += 1; },
      close() { lightboxCalls.close += 1; }
    },
    sidecar: {
      onWorkspaceChange(cb) {
        workspaceRegisterCount += 1;
        workspaceListener = cb;
        if (returnWorkspaceUnsubscribe) {
          return () => {
            workspaceUnsubscribeCount += 1;
            if (workspaceListener === cb) workspaceListener = null;
          };
        }
        return undefined;
      }
    },
    setInterval(fn, ms) {
      const id = nextTimerId++;
      intervals.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearInterval(id) {
      const entry = intervals.find((x) => x.id === id);
      if (entry) entry.cleared = true;
    },
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      intervals.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const entry = intervals.find((x) => x.id === id);
      if (entry) entry.cleared = true;
    }
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "clipboard.js"), "utf8"), ctx, { filename: "clipboard.js" });
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "rules-view.js"), "utf8"), ctx, { filename: "rules-view.js" });
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "overview-view.js"), "utf8"), ctx, { filename: "overview-view.js" });
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "app.js"), "utf8"), ctx, { filename: "app.js" });

  return {
    doc,
    sandbox,
    intervals,
    pendingFetches,
    lightboxCalls,
    getWorkspaceStats: () => ({ registerCount: workspaceRegisterCount, unsubscribeCount: workspaceUnsubscribeCount }),
    triggerWorkspaceChange: (uris) => workspaceListener?.(uris)
  };
}

class SidecarUiClassList {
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

export class SidecarUiMockElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = ownerDocument;
    this.classList = new SidecarUiClassList();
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
    if (this.tagName === "TEXTAREA" || this.tagName === "INPUT") this.readOnly = false;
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
  removeAttribute(k) { this.attributes.delete(k); if (k === "class") this.className = ""; if (k === "src") this.src = ""; }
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

export function createSidecarUiDocument() {
  const listeners = new Map();
  const doc = {
    body: null,
    activeElement: null,
    createElement(tag) { return new SidecarUiMockElement(tag, doc); },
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
  doc.body = new SidecarUiMockElement("body", doc);
  return doc;
}

export function mountSidecarUiDom(doc, { includeLightbox = true, includeJobs = true } = {}) {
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

export function loadSidecarUiScript(doc, filename) {
  const sandbox = {
    window: null, document: doc, HTMLElement: SidecarUiMockElement, navigator: {},
    setTimeout, clearTimeout, Promise, Set, Map, Array, Number, String, Boolean, Math
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  if (filename === "jobs-view.js") {
    vm.runInContext(fs.readFileSync(path.join(STUDIO_DIR, "clipboard.js"), "utf8"), ctx, { filename: "clipboard.js" });
    vm.runInContext(fs.readFileSync(path.join(STUDIO_DIR, "monitor-view.js"), "utf8"), ctx, { filename: "monitor-view.js" });
  }
  vm.runInContext(fs.readFileSync(path.join(STUDIO_DIR, filename), "utf8"), ctx, { filename });
  return sandbox;
}
