import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { REPO_ROOT, makeDeferred } from "./studio_test_helpers.js";

export function okJsonResponse(payload) {
  return { ok: true, status: 200, async json() { return payload; } };
}

export function createMockElement(tagName, doc) {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  let disabledState = false;
  const el = {
    tagName: String(tagName).toUpperCase(),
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
    setAttribute(k, v) { attrs.set(k, String(v)); if (k === "class") el.className = String(v); },
    setAttributeNS(_ns, k, v) { el.setAttribute(k, v); },
    getAttribute(k) { return k === "class" ? (el.className || null) : (attrs.get(k) ?? null); },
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
