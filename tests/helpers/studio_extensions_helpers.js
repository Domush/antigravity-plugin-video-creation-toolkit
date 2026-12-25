import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

export const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");
export const MIN_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex"
);

export function createSectionDom(sectionIds) {
  const makeClassList = (initial = []) => {
    const set = new Set(initial);
    return {
      add: (...cls) => cls.forEach((c) => c && set.add(c)),
      remove: (...cls) => cls.forEach((c) => set.delete(c)),
      contains: (c) => set.has(c),
      toggle: (c, force) => {
        const next = force === undefined ? !set.has(c) : Boolean(force);
        next ? set.add(c) : set.delete(c);
        return next;
      }
    };
  };
  const sections = sectionIds.map((id) => {
    const listeners = new Map();
    const attrs = new Map([["data-section-id", id]]);
    const btnAttrs = new Map([["aria-expanded", "false"]]);
    const toggleBtn = {
      getAttribute: (k) => btnAttrs.get(k) ?? null,
      setAttribute: (k, v) => btnAttrs.set(k, String(v)),
      addEventListener: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, new Set());
        listeners.get(ev).add(fn);
      },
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

export function createMediaLoaderSandbox({ blobMode = true } = {}) {
  let nextObjId = 0;
  const createdUrls = new Set();
  const revokedUrls = [];
  const storage = new Map();
  class MockAbortController {
    constructor() {
      this.aborted = false;
      this.signal = { aborted: false, listeners: [] };
      this.signal.addEventListener = (_e, fn) => this.signal.listeners.push(fn);
    }
    abort() {
      this.aborted = true;
      this.signal.aborted = true;
      for (const fn of this.signal.listeners) fn();
    }
  }
  class MockBlob {
    constructor(parts, opts = {}) {
      this.parts = parts;
      this.type = opts.type || "";
      this.size = parts.reduce((acc, p) => acc + (p?.byteLength || p?.length || 0), 0);
    }
  }
  class MockURL extends URL {}
  MockURL.createObjectURL = (blob) => {
    nextObjId += 1;
    const u = `blob:vct/${nextObjId}?size=${blob.size}`;
    createdUrls.add(u);
    return u;
  };
  MockURL.revokeObjectURL = (u) => {
    revokedUrls.push(u);
    createdUrls.delete(u);
  };
  const sandbox = {
    window: null,
    URL: MockURL,
    Blob: MockBlob,
    AbortController: MockAbortController,
    setTimeout,
    clearTimeout,
    Map, Set, Array, Number, String, Boolean, Math, Uint8Array, Error, TypeError,
    sessionStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v))
    }
  };
  sandbox.window = {
    location: blobMode ? { protocol: "blob:", origin: "null" } : { protocol: "http:", origin: "http://127.0.0.1:9000" },
    sessionStorage: sandbox.sessionStorage
  };
  vm.createContext(sandbox);
  vm.runInContext(
    fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "media-loader.js"), "utf8"),
    sandbox,
    { filename: "media-loader.js" }
  );
  return { sandbox, createdUrls, revokedUrls };
}

export function createMockVideoEl(overrides = {}) {
  const listeners = new Map();
  const el = {
    tagName: "VIDEO",
    dataset: {},
    attributes: new Map(),
    src: "",
    currentTime: 0,
    duration: 30,
    paused: false,
    ended: false,
    readyState: 2,
    plays: 0,
    loads: 0,
    listeners,
    getAttribute(k) { return k === "src" ? (this.src || null) : (this.attributes.get(k) ?? null); },
    removeAttribute(k) { this.attributes.delete(k); if (k === "src") this.src = ""; },
    addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, new Set()); listeners.get(ev).add(fn); },
    removeEventListener(ev, fn) { listeners.get(ev)?.delete(fn); },
    async play() { this.plays += 1; },
    load() { this.loads += 1; },
    emit(ev) { for (const fn of Array.from(listeners.get(ev) || [])) fn(); },
    ...overrides
  };
  return el;
}

export function makeRangeResponse(byteLength = 4) {
  return {
    ok: true,
    status: 206,
    headers: new Map([["content-type", "video/mp4"], ["content-range", `bytes 0-${byteLength - 1}/${byteLength}`]]),
    arrayBuffer: async () => new Uint8Array(byteLength).buffer
  };
}

export async function waitFor(predicate, { maxTurns = 50, timeoutMs = 2000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (let i = 0; i < maxTurns; i += 1) {
    if (predicate()) return;
    await new Promise((resolve) => setImmediate(resolve));
  }
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("waitFor timed out before predicate became true");
}
