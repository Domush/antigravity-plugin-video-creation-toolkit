import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function createMockElement(tagName, doc) {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  let disabledState = false;
  const el = {
    tagName: String(tagName).toUpperCase(),
    ownerDocument: doc,
    children: [],
    parentNode: null,
    style: {},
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
    getAttribute(k) { return k === "class" ? (el.className || null) : (attrs.get(k) ?? null); },
    append(...nodes) {
      for (const n of nodes) {
        if (!n) continue;
        if (n.parentNode) n.parentNode.removeChild(n);
        n.parentNode = el;
        el.children.push(n);
      }
    },
    removeChild(n) { const i = el.children.indexOf(n); if (i >= 0) { el.children.splice(i, 1); n.parentNode = null; } return n; },
    replaceChildren(...nodes) { el.children.forEach((c) => { c.parentNode = null; }); el.children = []; el._text = ""; el.append(...nodes); },
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    listenerCount(type) { return listeners.get(type)?.size || 0; },
    click() {
      const evt = { type: "click", target: el, currentTarget: el };
      for (const fn of Array.from(listeners.get("click") || [])) fn.call(el, evt);
    },
    findAll(pred, out = []) { for (const c of el.children) { if (pred(c)) out.push(c); c.findAll(pred, out); } return out; }
  };
  return el;
}

function createStudioHarness({ fetchImpl, returnWorkspaceUnsubscribe = false } = {}) {
  const doc = {
    readyState: "complete",
    body: null,
    createElement(tag) { return createMockElement(tag, doc); },
    getElementById(id) { return id && doc.body ? doc.body.findAll((n) => n.id === id)[0] || null : null; },
    addEventListener() {},
    removeEventListener() {}
  };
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
    ["div", "brand-content"], ["span", "rules-count-pill"], ["div", "learned-rules-list"]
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
    URL,
    URLSearchParams,
    Headers,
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
    },
    Date,
    Promise,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean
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

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function okJsonResponse(payload) {
  return { ok: true, status: 200, async json() { return payload; } };
}

function flushAsync() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test("VctStudioApp - background polling does not toggle button disabled state while manual clicks stay responsive", async () => {
  const { doc, sandbox, intervals, pendingFetches, triggerWorkspaceChange } = createStudioHarness();
  const refreshBtn = doc.getElementById("refresh-btn");
  const doctorBtn = doc.getElementById("doctor-btn");
  const statusEl = doc.getElementById("status-message");

  try {
    // 1. Initial load should NOT disable Refresh or Run Doctor buttons
    assert.equal(intervals.length, 1);
    assert.equal(intervals[0].ms, 8000);
    assert.equal(pendingFetches.length, 1);
    assert.equal(refreshBtn.disabled, false);
    assert.equal(doctorBtn.disabled, false);
    assert.deepEqual(refreshBtn.disabledHistory, []);
    assert.deepEqual(doctorBtn.disabledHistory, []);

    pendingFetches.shift().resolve(okJsonResponse({
      version: "0.2.0",
      workspace: { path: "/ws/alpha", activeEngine: "hyperframes" },
      runtimeHealth: { readyCount: 1, totalCount: 1, items: [{ id: "ffmpeg", label: "FFmpeg", ok: true, severity: "ok" }] }
    }));
    await flushAsync();

    assert.deepEqual(refreshBtn.disabledHistory, []);
    assert.deepEqual(doctorBtn.disabledHistory, []);

    // 2. Background 5s poll must NOT disable buttons or trigger redundant writes
    refreshBtn.disabledHistory.length = 0;
    doctorBtn.disabledHistory.length = 0;
    intervals[0].fn();
    assert.equal(pendingFetches.length, 1);
    assert.equal(refreshBtn.disabled, false);
    assert.equal(doctorBtn.disabled, false);

    // While background poll is in flight, clicking Run Doctor must NOT be blocked
    doctorBtn.click();
    assert.equal(pendingFetches.length, 2);
    assert.match(pendingFetches[1].url, /\/api\/doctor\/refresh/);
    assert.equal(doctorBtn.disabled, true);
    assert.equal(doctorBtn.getAttribute("aria-busy"), "true");
    assert.equal(refreshBtn.disabled, false);
    assert.equal(statusEl.textContent, "Probing runtimes...");

    // Stale background poll finishes first: must NOT overwrite doctor status or re-enable doctorBtn
    pendingFetches.shift().resolve(okJsonResponse({
      version: "0.2.0",
      workspace: { path: "/ws/alpha", activeEngine: "hyperframes" },
      runtimeHealth: { readyCount: 0, totalCount: 1, items: [] }
    }));
    await flushAsync();
    assert.equal(doctorBtn.disabled, true);
    assert.equal(statusEl.textContent, "Probing runtimes...");

    // Doctor finishes
    pendingFetches.shift().resolve(okJsonResponse({
      ok: true,
      runtimeHealth: { readyCount: 1, totalCount: 1, items: [{ id: "ffmpeg", label: "FFmpeg", ok: true, severity: "ok" }] }
    }));
    await flushAsync();
    assert.equal(doctorBtn.disabled, false);
    assert.equal(doctorBtn.getAttribute("aria-busy"), "false");
    assert.equal(statusEl.textContent, "Doctor complete");
    // Background poll never flipped refreshBtn disabled
    assert.deepEqual(refreshBtn.disabledHistory, []);

    // 3. Explicit Refresh click shows busy state on refreshBtn only, and queues if background poll is active
    intervals[0].fn();
    assert.equal(pendingFetches.length, 1);
    assert.equal(refreshBtn.disabled, false);

    refreshBtn.click();
    assert.equal(refreshBtn.disabled, true);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "true");
    assert.equal(doctorBtn.disabled, false);

    // In-flight background poll resolves -> queued manual refresh fires
    pendingFetches.shift().resolve(okJsonResponse({ version: "0.2.0", workspace: { path: "/ws/alpha" } }));
    await flushAsync();
    assert.equal(pendingFetches.length, 1);
    assert.equal(refreshBtn.disabled, true);
    assert.equal(statusEl.textContent, "Syncing...");

    pendingFetches.shift().resolve(okJsonResponse({ version: "0.2.0", workspace: { path: "/ws/alpha" } }));
    await flushAsync();
    assert.equal(refreshBtn.disabled, false);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "false");

    // 4. Workspace change queues refresh while busy without disabling buttons
    intervals[0].fn();
    assert.equal(pendingFetches.length, 1);
    triggerWorkspaceChange(["/ws/beta"]);
    assert.equal(refreshBtn.disabled, false);
    assert.equal(doctorBtn.disabled, false);
    pendingFetches.shift().resolve(okJsonResponse({ version: "0.2.0", workspace: { path: "/ws/alpha" } }));
    await flushAsync();
    assert.equal(pendingFetches.length, 1);
    assert.match(pendingFetches[0].url, /workspace=%2Fws%2Fbeta/);
    pendingFetches.shift().resolve(okJsonResponse({ version: "0.2.0", workspace: { path: "/ws/beta" } }));
    await flushAsync();
    assert.equal(doc.getElementById("workspace-label").textContent, "beta");

    // 5. init() is idempotent and destroy() clears the active polling timer
    const timerCountBeforeReinit = intervals.length;
    sandbox.VctStudioApp.init();
    assert.equal(intervals.length, timerCountBeforeReinit);
  } finally {
    sandbox.VctStudioApp.destroy();
    assert.equal(intervals.at(-1).cleared, true);
  }
});

test("VctStudioApp - negative paths for HTTP failures, fetch rejections, and doctor re-entrancy guard", async () => {
  const { doc, sandbox, pendingFetches } = createStudioHarness();
  const refreshBtn = doc.getElementById("refresh-btn");
  const doctorBtn = doc.getElementById("doctor-btn");
  const statusEl = doc.getElementById("status-message");

  try {
    pendingFetches.shift().resolve(okJsonResponse({ version: "0.2.0", workspace: { path: "/ws/alpha" } }));
    await flushAsync();

    // 1. refreshState HTTP 503 error resets refresh button and surfaces diagnostic text
    refreshBtn.click();
    assert.equal(refreshBtn.disabled, true);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "true");
    pendingFetches.shift().resolve({ ok: false, status: 503, async json() { return {}; } });
    await flushAsync();
    assert.equal(statusEl.textContent, "Sync error: HTTP 503");
    assert.equal(refreshBtn.disabled, false);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "false");

    // 2. refreshState fetch rejection resets refresh button and surfaces rejection message
    refreshBtn.click();
    pendingFetches.shift().reject(new Error("network down"));
    await flushAsync();
    assert.equal(statusEl.textContent, "Sync error: network down");
    assert.equal(refreshBtn.disabled, false);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "false");

    // 3. runDoctorRefresh re-entrancy guard prevents duplicate POST while active, and recovers from HTTP 500
    doctorBtn.click();
    doctorBtn.click();
    assert.equal(pendingFetches.length, 1);
    assert.match(pendingFetches[0].url, /\/api\/doctor\/refresh/);
    assert.equal(doctorBtn.disabled, true);
    pendingFetches.shift().resolve({ ok: false, status: 500, async json() { return {}; } });
    await flushAsync();
    assert.equal(statusEl.textContent, "Doctor failed: HTTP 500");
    assert.equal(doctorBtn.disabled, false);
    assert.equal(doctorBtn.getAttribute("aria-busy"), "false");

    // 4. runDoctorRefresh fetch rejection recovers cleanly
    doctorBtn.click();
    assert.equal(pendingFetches.length, 1);
    pendingFetches.shift().reject(new Error("probe timeout"));
    await flushAsync();
    assert.equal(statusEl.textContent, "Doctor failed: probe timeout");
    assert.equal(doctorBtn.disabled, false);
    assert.equal(doctorBtn.getAttribute("aria-busy"), "false");
  } finally {
    sandbox.VctStudioApp.destroy();
  }
});

test("VctStudioApp - concurrent runDoctorRefresh preserves non-health panels from in-flight refreshState", async () => {
  const { doc, sandbox, pendingFetches, triggerWorkspaceChange } = createStudioHarness();
  const doctorBtn = doc.getElementById("doctor-btn");
  const statusEl = doc.getElementById("status-message");
  const healthPill = doc.getElementById("health-summary-pill");

  try {
    pendingFetches.shift().resolve(okJsonResponse({
      version: "0.2.0",
      workspace: { path: "/ws/alpha", activeEngine: "hyperframes" },
      runtimeHealth: { readyCount: 1, totalCount: 1, items: [{ id: "ffmpeg", label: "FFmpeg", ok: true, severity: "ok" }] },
      brandSystem: { configured: true, brand: { name: "Alpha Brand" } }
    }));
    await flushAsync();
    assert.equal(healthPill.textContent, "1 / 1 ready");

    // Start workspace switch refreshState, then start runDoctorRefresh concurrently
    triggerWorkspaceChange(["/ws/beta"]);
    assert.equal(pendingFetches.length, 1);
    doctorBtn.click();
    assert.equal(pendingFetches.length, 2);
    assert.equal(statusEl.textContent, "Probing runtimes...");

    // In-flight refreshState resolves first: non-health panels must render while health & doctor status stay protected
    pendingFetches.shift().resolve(okJsonResponse({
      version: "1.0.0",
      workspace: { path: "/ws/beta", activeEngine: "hyperframes" },
      runtimeHealth: { readyCount: 0, totalCount: 1, items: [] },
      brandSystem: { configured: true, brand: { name: "Beta Brand" } }
    }));
    await flushAsync();
    assert.equal(doc.getElementById("workspace-label").textContent, "beta");
    assert.equal(doc.getElementById("studio-version").textContent, "v1.0.0");
    assert.equal(doc.getElementById("engine-badge").textContent, "Engine: hyperframes");
    assert.equal(doc.getElementById("brand-status-pill").textContent, "Beta Brand");
    assert.equal(healthPill.textContent, "1 / 1 ready");
    assert.equal(statusEl.textContent, "Probing runtimes...");

    // Doctor finishes and updates runtimeHealth + status
    pendingFetches.shift().resolve(okJsonResponse({
      ok: true,
      runtimeHealth: { readyCount: 2, totalCount: 2, items: [{ id: "ffmpeg", label: "FFmpeg", ok: true, severity: "ok" }, { id: "node", label: "Node", ok: true, severity: "ok" }] }
    }));
    await flushAsync();
    assert.equal(healthPill.textContent, "2 / 2 ready");
    assert.equal(statusEl.textContent, "Doctor complete");
  } finally {
    sandbox.VctStudioApp.destroy();
  }
});

test("VctStudioApp - workspace no-op boundaries and destroy/init listener & generation cleanup", async () => {
  const { doc, sandbox, intervals, pendingFetches, lightboxCalls, getWorkspaceStats, triggerWorkspaceChange } = createStudioHarness({
    returnWorkspaceUnsubscribe: true
  });
  const refreshBtn = doc.getElementById("refresh-btn");
  const doctorBtn = doc.getElementById("doctor-btn");
  const toggleHintsBtn = doc.getElementById("toggle-hints-btn");
  const hintsDrawer = doc.getElementById("runtime-hints");
  const statusEl = doc.getElementById("status-message");

  try {
    pendingFetches.shift().resolve(okJsonResponse({ version: "0.2.0", workspace: { path: "/ws/alpha" } }));
    await flushAsync();

    // No-op workspace inputs while activeWorkspaceUri is null
    for (const noop of [[], null, [""], {}, [{}], { uri: "   " }, 42]) triggerWorkspaceChange(noop);
    assert.equal(pendingFetches.length, 0);

    // Switch to /ws/beta then repeat same URI -> no-op
    triggerWorkspaceChange(["/ws/beta"]);
    assert.equal(pendingFetches.length, 1);
    pendingFetches.shift().resolve(okJsonResponse({ version: "0.2.0", workspace: { path: "/ws/beta" } }));
    await flushAsync();
    triggerWorkspaceChange(["/ws/beta"]);
    assert.equal(pendingFetches.length, 0);

    // Toggle hints open and start a manual refresh before destroy()
    toggleHintsBtn.click();
    assert.equal(hintsDrawer.classList.contains("hidden"), false);
    refreshBtn.click();
    assert.equal(pendingFetches.length, 1);
    const staleBeforeDestroy = pendingFetches.shift();

    // destroy() detaches listeners, unsubscribes workspace, destroys lightbox, clears buttons & timers
    sandbox.VctStudioApp.destroy();
    assert.equal(intervals[0].cleared, true);
    assert.equal(refreshBtn.listenerCount("click"), 0);
    assert.equal(doctorBtn.listenerCount("click"), 0);
    assert.equal(toggleHintsBtn.listenerCount("click"), 0);
    assert.equal(lightboxCalls.destroy, 1);
    assert.deepEqual(getWorkspaceStats(), { registerCount: 1, unsubscribeCount: 1 });
    assert.equal(refreshBtn.disabled, false);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "false");

    // Calls while destroyed are ignored and stale pre-destroy fetch resolution does not mutate DOM
    sandbox.VctStudioApp.refreshState(false, { manual: true });
    sandbox.VctStudioApp.runDoctorRefresh();
    assert.equal(pendingFetches.length, 0);
    const statusBeforeStale = statusEl.textContent;
    staleBeforeDestroy.resolve(okJsonResponse({ version: "9.9.9", workspace: { path: "/ws/stale" } }));
    await flushAsync();
    assert.equal(doc.getElementById("workspace-label").textContent, "beta");
    assert.equal(statusEl.textContent, statusBeforeStale);

    // Re-init binds single listeners cleanly without duplicating clicks or workspace handlers
    sandbox.VctStudioApp.init();
    assert.equal(intervals.length, 3);
    assert.equal(lightboxCalls.init, 2);
    assert.deepEqual(getWorkspaceStats(), { registerCount: 2, unsubscribeCount: 1 });
    assert.equal(refreshBtn.listenerCount("click"), 1);
    assert.equal(doctorBtn.listenerCount("click"), 1);
    assert.equal(toggleHintsBtn.listenerCount("click"), 1);

    pendingFetches.shift().resolve(okJsonResponse({ version: "0.2.0", workspace: { path: "/ws/beta" } }));
    await flushAsync();

    // Single click triggers exactly one fetch and toggles hints exactly once
    refreshBtn.click();
    assert.equal(pendingFetches.length, 1);
    pendingFetches.shift().resolve(okJsonResponse({ version: "0.2.0", workspace: { path: "/ws/beta" } }));
    await flushAsync();

    toggleHintsBtn.click();
    assert.equal(hintsDrawer.classList.contains("hidden"), true);
  } finally {
    sandbox.VctStudioApp.destroy();
  }
});

test("VctStudioApp - handleWorkspaceChange accepts object/array payloads", async () => {
  const { doc, sandbox, pendingFetches, triggerWorkspaceChange } = createStudioHarness();
  try {
    pendingFetches.shift().resolve(okJsonResponse({ version: "0.2.0", workspace: { path: "/ws/alpha" } }));
    await flushAsync();
    for (const [payload, expectedPath, expectedRegex] of [
      [{ uri: "/ws/gamma" }, "gamma", /workspace=%2Fws%2Fgamma/],
      [[{ fsPath: "/ws/delta" }], "delta", /workspace=%2Fws%2Fdelta/],
      [{ path: "/ws/epsilon" }, "epsilon", /workspace=%2Fws%2Fepsilon/],
      [{ workspaceRoot: "/ws/zeta" }, "zeta", /workspace=%2Fws%2Fzeta/]
    ]) {
      triggerWorkspaceChange(payload);
      assert.equal(pendingFetches.length, 1);
      assert.match(pendingFetches[0].url, expectedRegex);
      pendingFetches.shift().resolve(okJsonResponse({ version: "0.2.0", workspace: { path: expectedPath } }));
      await flushAsync();
      assert.equal(doc.getElementById("workspace-label").textContent, expectedPath);
    }
  } finally {
    sandbox.VctStudioApp.destroy();
  }
});
