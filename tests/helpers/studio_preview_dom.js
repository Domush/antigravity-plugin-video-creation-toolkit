import vm from "node:vm";

class MockClassList {
  constructor() { this._set = new Set(); }
  _sync(val) { this._set = new Set(String(val || "").split(/\s+/).filter(Boolean)); }
  add(...tokens) { for (const t of tokens) if (t) this._set.add(t); }
  remove(...tokens) { for (const t of tokens) this._set.delete(t); }
  contains(token) { return this._set.has(token); }
  toggle(token, force) { const n = force === undefined ? !this._set.has(token) : Boolean(force); n ? this._set.add(token) : this._set.delete(token); return n; }
}

export class MockPreviewElement {
  constructor(tagName, ownerDocument) {
    Object.assign(this, {
      nodeType: 1, tagName: String(tagName).toUpperCase(), ownerDocument, classList: new MockClassList(),
      _attrs: new Map(), dataset: {}, style: {}, children: [], parentNode: null, host: null,
      shadowRoot: null, _listeners: new Map(), _text: "", disabled: false, src: "", pauseCount: 0, loadCount: 0
    });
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
  attachShadow({ mode } = {}) {
    const r = new MockPreviewElement("#SHADOW-ROOT", this.ownerDocument);
    r.mode = mode || "open";
    r.host = this;
    r.adoptedStyleSheets = [];
    this.shadowRoot = r;
    return r;
  }
  cloneNode(deep = false) {
    const copy = new MockPreviewElement(this.tagName, this.ownerDocument);
    for (const [k, v] of this._attrs.entries()) copy.setAttribute(k, v);
    copy.dataset = { ...this.dataset };
    copy._text = this._text;
    if (deep) for (const c of this.children) copy.append(c.cloneNode(true));
    return copy;
  }
  addEventListener(type, fn) { if (!this._listeners.has(type)) this._listeners.set(type, new Set()); this._listeners.get(type).add(fn); }
  removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
  click() {
    const e = { type: "click", target: this, currentTarget: this, preventDefault() {}, stopPropagation() {} };
    for (const fn of Array.from(this._listeners.get("click") || [])) fn.call(this, e);
  }
  pause() { this.pauseCount += 1; }
  load() { this.loadCount += 1; }
  matchesSelector(sel) {
    const m = /^(\*|[a-zA-Z0-9_-]+)(?:\[([a-zA-Z0-9_-]+)\])?$/.exec(sel.trim());
    return Boolean(m && (m[1] === "*" || this.tagName === m[1].toUpperCase()) && (!m[2] || this.getAttribute(m[2]) !== null));
  }
  querySelectorAll(sel) {
    const parts = String(sel).split(",").map((p) => p.trim()).filter(Boolean);
    return this.findAll((n) => n.nodeType === 1 && parts.some((p) => n.matchesSelector(p)));
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  findAll(pred, out = []) { for (const c of this.children) { if (pred(c)) out.push(c); if (typeof c.findAll === "function") c.findAll(pred, out); } return out; }
  scrollIntoView() {}
}

function parseHtmlToMockDoc(doc, html) {
  const root = new MockPreviewElement("html", doc);
  const head = new MockPreviewElement("head", doc);
  const body = new MockPreviewElement("body", doc);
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
      const node = new MockPreviewElement(tag, doc);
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

export function createPreviewDomSandbox({ includeDomParser = false, blobMode = false } = {}) {
  let nextObjId = 0;
  const createdUrls = new Set();
  const revokedUrls = [];
  const doc = {
    body: null,
    createElement: (tag) => new MockPreviewElement(tag, doc),
    getElementById: (id) => (id && doc.body ? doc.body.findAll((n) => n.id === id)[0] || null : null),
    addEventListener: () => {},
    removeEventListener: () => {},
    importNode: (node, deep) => node.cloneNode(Boolean(deep))
  };
  doc.body = new MockPreviewElement("body", doc);
  class MockAbortController {
    constructor() {
      this.aborted = false;
      this.signal = { aborted: false, listeners: [], addEventListener: (_e, fn) => this.signal.listeners.push(fn), removeEventListener: () => {} };
    }
    abort() { this.aborted = true; this.signal.aborted = true; for (const fn of this.signal.listeners) fn(); }
  }
  class MockBlob {
    constructor(parts, opts = {}) {
      this.parts = parts;
      this.type = opts.type || "";
      this.size = parts.reduce((a, p) => a + (p?.byteLength || p?.length || 0), 0);
    }
  }
  class MockURL extends URL {}
  MockURL.createObjectURL = (blob) => { nextObjId += 1; const u = `blob:vct/${nextObjId}?size=${blob.size}`; createdUrls.add(u); return u; };
  MockURL.revokeObjectURL = (u) => { revokedUrls.push(u); createdUrls.delete(u); };
  class MockCSSStyleSheet { replaceSync(css) { this.cssText = String(css || ""); } }
  const sandbox = {
    window: null, document: doc, HTMLElement: MockPreviewElement, CSSStyleSheet: MockCSSStyleSheet,
    navigator: {}, URL: MockURL, Blob: MockBlob, AbortController: MockAbortController,
    setTimeout, clearTimeout, Promise, Set, Map, Array, Number, String, Boolean, Math, Uint8Array, Error, TypeError, JSON,
    location: blobMode ? { protocol: "blob:", origin: "null" } : { protocol: "http:", origin: "http://127.0.0.1:8787" }
  };
  if (includeDomParser) sandbox.DOMParser = function () { return { parseFromString: (html) => parseHtmlToMockDoc(doc, html) }; };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  return { doc, sandbox, createdUrls, revokedUrls };
}
