import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { REPO_ROOT, flushAsync, makeDeferred } from "./helpers/studio_test_helpers.js";
import { createMockElement } from "./helpers/studio_dom_harness.js";

function createRulesTestEnv({ execCommand = () => true, clipboardWrite = null, normalizeCrlf = false } = {}) {
  const timers = new Map();
  const clearedTimers = [];
  let nextTimerId = 1;
  const execCalls = [];
  const doc = {
    readyState: "complete",
    activeElement: null,
    head: null,
    body: null,
    execCommand(cmd) {
      execCalls.push({ cmd, activeTag: doc.activeElement?.tagName, readOnly: doc.activeElement?.readOnly });
      return execCommand(cmd, doc.activeElement);
    },
    createElement(tag) {
      const node = createMockElement(tag, doc);
      const extraListeners = new Map();
      const origAdd = node.addEventListener;
      node.addEventListener = (type, fn) => {
        if (!extraListeners.has(type)) extraListeners.set(type, new Set());
        extraListeners.get(type).add(fn);
        origAdd(type, fn);
      };
      node.dispatchEvent = (type, evtInit = {}) => {
        const evt = {
          type,
          target: node,
          currentTarget: node,
          defaultPrevented: false,
          propagationStopped: false,
          preventDefault() { this.defaultPrevented = true; },
          stopPropagation() { this.propagationStopped = true; },
          ...evtInit
        };
        for (const fn of Array.from(extraListeners.get(type) || [])) fn.call(node, evt);
        if (evt.propagationStopped !== true && node.parentNode?.dispatchEvent) {
          node.parentNode.dispatchEvent(type, { ...evt, currentTarget: node.parentNode });
        }
        return evt;
      };
      node.focus = () => { doc.activeElement = node; node.focusedCount = (node.focusedCount || 0) + 1; };
      node.select = () => { node.selectedCount = (node.selectedCount || 0) + 1; };
      node.setSelectionRange = (start, end) => { node.selectionRange = [start, end]; };
      node.isConnected = true;
      if (String(tag).toLowerCase() === "textarea" && normalizeCrlf) {
        let rawVal = "";
        Object.defineProperty(node, "value", {
          get() { return rawVal; },
          set(v) { rawVal = String(v ?? "").replace(/\r\n/g, "\n"); }
        });
      }
      return node;
    },
    createElementNS(_ns, tag) { return doc.createElement(tag); },
    getElementById(id) { return id && doc.body ? doc.body.findAll((n) => n.id === id)[0] || null : null; },
    querySelector(sel) {
      const m = /^#(.+)$/.exec(sel);
      return m ? doc.getElementById(m[1]) : null;
    },
    addEventListener() {},
    removeEventListener() {}
  };
  doc.head = doc.createElement("head");
  doc.body = doc.createElement("body");
  const pill = doc.createElement("span"); pill.id = "rules-count-pill"; doc.body.append(pill);
  const list = doc.createElement("div"); list.id = "learned-rules-list"; doc.body.append(list);

  const selectionState = {
    ranges: [{ id: "orig-range" }],
    removed: 0,
    added: [],
    get rangeCount() { return selectionState.ranges.length; },
    getRangeAt(i) { return selectionState.ranges[i]; },
    removeAllRanges() { selectionState.removed += 1; selectionState.ranges = []; },
    addRange(r) { selectionState.added.push(r); selectionState.ranges.push(r); }
  };

  const sandbox = {
    window: null,
    document: doc,
    navigator: clipboardWrite ? { clipboard: { writeText: clipboardWrite } } : {},
    URL, URLSearchParams, Headers, Date, Promise, Map, Set, Array, Object, String, Number, Boolean, Math, JSON,
    setTimeout(fn, ms) {
      const id = nextTimerId++;
      timers.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      clearedTimers.push(id);
      timers.delete(id);
    },
    confirm() { throw new Error("window.confirm must never be called"); },
    getSelection() { return selectionState; }
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const file of ["clipboard.js", "rules-view.js"]) {
    vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", file), "utf8"), ctx, { filename: file });
  }
  return { sandbox, doc, pill, list, timers, clearedTimers, execCalls, selectionState, ctx };
}

function findBtn(root, label) {
  return root.findAll((n) => n.tagName === "BUTTON" && n.textContent === label)[0] || null;
}

function jsonResponse(status, payload) {
  return { ok: status >= 200 && status < 300, status, async json() { return payload; } };
}

test("DEF-09 & clipboard.js: synchronous execCommand first, CRLF value.length, restore focus/selection, and fallback", async () => {
  const captured = [];
  const env = createRulesTestEnv({
    normalizeCrlf: true,
    execCommand(_cmd, ta) {
      captured.push({ range: ta.selectionRange, valueLen: ta.value.length, readOnly: ta.readOnly });
      return true;
    }
  });
  const prevBtn = env.doc.createElement("button");
  env.doc.body.append(prevBtn);
  env.doc.activeElement = prevBtn;

  const crlf = "line1\r\nline2\r\nline3";
  const expectedLen = crlf.replace(/\r\n/g, "\n").length;
  const ok = await env.sandbox.VctStudioClipboard.copyText(crlf);
  assert.equal(ok, true);
  assert.equal(env.execCalls.length, 1);
  assert.equal(env.execCalls[0].cmd, "copy");
  assert.equal(env.execCalls[0].activeTag, "TEXTAREA");
  assert.equal(Boolean(captured[0].readOnly), false);
  assert.deepEqual(captured[0].range, [0, expectedLen]);
  assert.equal(captured[0].valueLen, expectedLen);
  assert.equal(env.doc.activeElement, prevBtn);
  assert.equal(env.selectionState.added.length, 1);
  assert.equal(env.doc.body.findAll((n) => n.tagName === "TEXTAREA").length, 0);

  // Fallback to navigator.clipboard.writeText when execCommand throws
  const written = [];
  const fbEnv = createRulesTestEnv({
    execCommand() { throw new Error("blocked"); },
    clipboardWrite: async (t) => { written.push(t); }
  });
  assert.equal(await fbEnv.sandbox.VctStudioClipboard.copyText("fallback-text"), true);
  assert.deepEqual(written, ["fallback-text"]);

  // Rejected navigator.clipboard.writeText returns false cleanly
  const rejEnv = createRulesTestEnv({
    execCommand: () => false,
    clipboardWrite: async () => { throw new Error("clipboard denied"); }
  });
  assert.equal(await rejEnv.sandbox.VctStudioClipboard.copyText("denied-text"), false);
});

test("DEF-08: disconnected copy button skips reset; failed copy appends non-duplicating .rule-copy-fallback", async () => {
  const env = createRulesTestEnv({ execCommand: () => false });
  const statuses = [];
  const deps = {
    apiFetch: async () => jsonResponse(200, { ok: true }),
    buildUrl: (p) => p,
    setStatusText: (m) => statuses.push(m),
    onRefreshRequested() {}
  };
  env.sandbox.VctStudioRules.renderLearnedRules(
    { items: [{ id: 7, scope: "project", category: "audio", ruleText: "Keep mix at -14 LUFS." }] },
    deps
  );

  const copyBtn = findBtn(env.list, "Copy");
  copyBtn.click();
  await flushAsync();
  assert.equal(copyBtn.textContent, "Failed");
  assert.equal(copyBtn.getAttribute("data-copy-state"), "error");
  assert.equal(env.list.findAll((n) => n.className.includes("rule-copy-fallback")).length, 1);

  // Repeated failed click must not duplicate fallback input
  copyBtn.click();
  await flushAsync();
  assert.equal(env.list.findAll((n) => n.className.includes("rule-copy-fallback")).length, 1);

  // Disconnected button skips timer reset
  copyBtn.isConnected = false;
  for (const [, t] of Array.from(env.timers.entries())) t.fn();
  assert.equal(copyBtn.textContent, "Failed");

  // Dismiss removes fallback input
  const dismissBtn = findBtn(env.list, "Dismiss");
  dismissBtn.click();
  assert.equal(env.list.findAll((n) => n.className.includes("rule-copy-fallback")).length, 0);

  // Connected copy button resets label and deletes data-copy-state via real removeAttribute
  const okEnv = createRulesTestEnv({ execCommand: () => true });
  okEnv.sandbox.VctStudioRules.renderLearnedRules(
    { items: [{ id: 8, scope: "project", category: "audio", ruleText: "Keep dialogue clear." }] },
    deps
  );
  const connectedCopyBtn = findBtn(okEnv.list, "Copy");
  connectedCopyBtn.isConnected = true;
  connectedCopyBtn.click();
  await flushAsync();
  assert.equal(connectedCopyBtn.textContent, "Copied");
  assert.equal(connectedCopyBtn.getAttribute("data-copy-state"), "ok");
  for (const [, t] of Array.from(okEnv.timers.entries())) t.fn();
  assert.equal(connectedCopyBtn.textContent, "Copy");
  assert.equal(connectedCopyBtn.getAttribute("data-copy-state"), null);
});

test("rules-view.js renders XSS-safe text, inline edit shortcuts, and blocks empty save without POST", async () => {
  const env = createRulesTestEnv();
  const calls = [];
  const xssRule = "<script>alert('xss')</script>";
  const deps = {
    apiFetch: async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push({ url, body });
      return jsonResponse(200, { ok: true, rule: { id: body.id, scope: body.scope, category: body.category, timestampRef: body.timestampRef, ruleText: body.ruleText } });
    },
    buildUrl: (p) => p,
    setStatusText() {},
    onRefreshRequested() {}
  };
  env.sandbox.VctStudioRules.renderLearnedRules(
    { items: [{ id: 1, scope: "project", category: "captions", timestampRef: "0:05", ruleText: xssRule }] },
    deps
  );
  assert.equal(env.list.findAll((n) => n.className === "rule-text")[0].textContent, xssRule);
  assert.ok(findBtn(env.list, "Copy"));
  assert.ok(findBtn(env.list, "Edit"));
  assert.ok(findBtn(env.list, "Delete"));

  // Escape cancels edit
  findBtn(env.list, "Edit").click();
  const formEsc = env.list.findAll((n) => n.tagName === "FORM")[0];
  formEsc.dispatchEvent("keydown", { key: "Escape" });
  assert.equal(env.list.findAll((n) => n.tagName === "FORM").length, 0);

  // Empty text shows inline error without POSTing
  findBtn(env.list, "Edit").click();
  const ta = env.list.findAll((n) => n.tagName === "TEXTAREA")[0];
  ta.value = "   ";
  ta.dispatchEvent("input");
  env.list.findAll((n) => n.tagName === "FORM")[0].dispatchEvent("keydown", { key: "Enter", ctrlKey: true });
  await flushAsync();
  assert.equal(calls.length, 0);
  assert.equal(env.list.findAll((n) => n.getAttribute("role") === "alert")[0].textContent, "Rule text cannot be empty.");

  // Meta+Enter (Cmd+Enter) saves valid text
  const ta2 = env.list.findAll((n) => n.tagName === "TEXTAREA")[0];
  ta2.value = "Updated rule.";
  ta2.dispatchEvent("input");
  env.list.findAll((n) => n.tagName === "FORM")[0].dispatchEvent("keydown", { key: "Enter", metaKey: true });
  await flushAsync();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/rules/update");
  assert.deepEqual(calls[0].body, {
    id: 1,
    scope: "project",
    seriesId: null,
    ruleText: "Updated rule.",
    category: "captions",
    timestampRef: "0:05"
  });
  assert.equal(env.list.findAll((n) => n.className === "rule-text")[0].textContent, "Updated rule.");
});

test("DEF-01 & DEF-07: HTTP errors preserve draft/items, 200 uses server rule, busy guard blocks duplicate POSTs", async () => {
  const env = createRulesTestEnv();
  const statuses = [];
  let mode = "400";
  let pendingUpdate = null;
  let postCount = 0;

  const deps = {
    apiFetch: async (url) => {
      postCount += 1;
      if (url === "/api/rules/update") {
        if (mode === "pending") return pendingUpdate.promise;
        if (mode === "null") return null;
        if (mode === "400") return jsonResponse(400, { error: "Bad rule" });
        if (mode === "404") return jsonResponse(404, { error: "Not found" });
        if (mode === "500") return jsonResponse(500, { error: "Server exploded" });
        return jsonResponse(200, { ok: true, rule: { id: 5, scope: "project", category: "layout", ruleText: "Canonical server text." } });
      }
      if (mode === "null") return null;
      return jsonResponse(500, { error: "Delete failed" });
    },
    buildUrl: (p) => p,
    setStatusText: (m) => statuses.push(m),
    onRefreshRequested() {}
  };

  env.sandbox.VctStudioRules.renderLearnedRules(
    { items: [{ id: 5, scope: "project", category: "layout", ruleText: "Initial text." }] },
    deps
  );

  findBtn(env.list, "Edit").click();
  const ta = env.list.findAll((n) => n.tagName === "TEXTAREA")[0];
  ta.value = "Draft kept on error";
  ta.dispatchEvent("input");

  for (const [m, expectedErr] of [["400", "Bad rule"], ["404", "Not found"], ["500", "Server exploded"], ["null", "Rules API unavailable"]]) {
    mode = m;
    env.list.findAll((n) => n.tagName === "FORM")[0].dispatchEvent("submit");
    await flushAsync();
    assert.equal(env.list.findAll((n) => n.tagName === "TEXTAREA")[0].value, "Draft kept on error");
    assert.equal(env.list.findAll((n) => n.getAttribute("role") === "alert")[0].textContent, expectedErr);
  }

  // Re-entrancy guard blocks duplicate concurrent POSTs
  mode = "pending";
  pendingUpdate = makeDeferred();
  const beforePending = postCount;
  const form = env.list.findAll((n) => n.tagName === "FORM")[0];
  form.dispatchEvent("submit");
  form.dispatchEvent("submit");
  assert.equal(postCount, beforePending + 1);
  pendingUpdate.resolve(jsonResponse(200, { ok: true, rule: { id: 5, scope: "project", category: "layout", ruleText: "Canonical server text." } }));
  await flushAsync();
  assert.equal(env.list.findAll((n) => n.className === "rule-text")[0].textContent, "Canonical server text.");

  // Delete requires Confirm and HTTP 500 preserves rule item
  const beforeDel = postCount;
  findBtn(env.list, "Delete").click();
  assert.equal(postCount, beforeDel);
  findBtn(env.list, "Confirm").click();
  await flushAsync();
  assert.equal(postCount, beforeDel + 1);
  assert.equal(env.list.findAll((n) => n.className === "rule-text")[0].textContent, "Canonical server text.");
  assert.equal(statuses.at(-1), "Remove failed: Delete failed");

  // Delete null response preserves rule item and surfaces unavailable status
  mode = "null";
  const beforeNullDel = postCount;
  findBtn(env.list, "Delete").click();
  findBtn(env.list, "Confirm").click();
  await flushAsync();
  assert.equal(postCount, beforeNullDel + 1);
  assert.equal(env.list.findAll((n) => n.className === "rule-text")[0].textContent, "Canonical server text.");
  assert.equal(statuses.at(-1).includes("Rules API unavailable"), true);
});

test("DEF-10: SSE re-render preserves focused row, reads fresh lastDeps, notices external delete, and resetRulesUiState", async () => {
  const env = createRulesTestEnv();
  const oldStatuses = [];
  const newStatuses = [];
  let oldApiCalls = 0;
  let newApiCalls = 0;
  const item = { id: 9, scope: "project", category: "pacing", ruleText: "Keep intro tight." };

  env.sandbox.VctStudioRules.renderLearnedRules({ items: [item] }, {
    apiFetch: async () => {
      oldApiCalls += 1;
      return jsonResponse(200, { ok: true, rule: { ...item, ruleText: "Old deps save." } });
    },
    buildUrl: (p) => p,
    setStatusText: (m) => oldStatuses.push(m),
    onRefreshRequested() {}
  });
  findBtn(env.list, "Edit").click();
  const mountedRow = env.list.children[0];
  const ta = env.list.findAll((n) => n.tagName === "TEXTAREA")[0];
  env.doc.activeElement = ta;

  // Re-render with fresh deps while row is focused
  env.sandbox.VctStudioRules.renderLearnedRules({ items: [item] }, {
    apiFetch: async () => {
      newApiCalls += 1;
      return jsonResponse(200, { ok: true, rule: { ...item, ruleText: "Fresh deps save." } });
    },
    buildUrl: (p) => p,
    setStatusText: (m) => newStatuses.push(m),
    onRefreshRequested() {}
  });
  assert.equal(env.list.children[0], mountedRow);

  // Trigger save on the preserved edit form to verify lastDeps closure reads fresh deps
  env.list.findAll((n) => n.tagName === "FORM")[0].dispatchEvent("submit");
  await flushAsync();
  assert.equal(newApiCalls, 1);
  assert.equal(oldApiCalls, 0);
  assert.equal(oldStatuses.length, 0);
  assert.equal(newStatuses.at(-1), "Updated rule #9");
  assert.equal(env.list.findAll((n) => n.className === "rule-text")[0].textContent, "Fresh deps save.");

  // Re-open edit before external deletion so the editor detects removal
  findBtn(env.list, "Edit").click();

  // External deletion clears editor & notifies via fresh deps
  env.sandbox.VctStudioRules.renderLearnedRules({ items: [] }, {
    apiFetch: async () => jsonResponse(200, { ok: true }),
    buildUrl: (p) => p,
    setStatusText: (m) => newStatuses.push(m),
    onRefreshRequested() {}
  });
  assert.equal(newStatuses.at(-1), "Rule #9 was removed externally.");
  assert.equal(oldStatuses.length, 0);

  // resetRulesUiState clears editing/fallback state cleanly
  env.sandbox.VctStudioRules.renderLearnedRules({ items: [item] }, {
    apiFetch: async () => jsonResponse(200, { ok: true }),
    buildUrl: (p) => p,
    setStatusText() {},
    onRefreshRequested() {}
  });
  findBtn(env.list, "Edit").click();
  env.sandbox.VctStudioRules.resetRulesUiState();
  env.sandbox.VctStudioRules.renderLearnedRules({ items: [item] }, {
    apiFetch: async () => jsonResponse(200, { ok: true }),
    buildUrl: (p) => p,
    setStatusText() {},
    onRefreshRequested() {}
  });
  assert.equal(env.list.findAll((n) => n.tagName === "FORM").length, 0);
});

test("DEF-11: monitor-view rapid clicks on #review-notes-copy-btn clear prior reset timer", async () => {
  const env = createRulesTestEnv({ execCommand: () => true });
  for (const [tag, id] of [
    ["div", "monitor-placeholder"],
    ["div", "monitor-media-host"],
    ["div", "monitor-frame-wrap"],
    ["div", "review-notes-list"]
  ]) {
    const node = env.doc.createElement(tag);
    node.id = id;
    env.doc.body.append(node);
  }
  const copyBtn = env.doc.createElement("button");
  copyBtn.id = "review-notes-copy-btn";
  copyBtn.textContent = "Copy Patch Prompt";
  env.doc.body.append(copyBtn);

  vm.runInContext(
    fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "monitor-view.js"), "utf8"),
    env.ctx,
    { filename: "monitor-view.js" }
  );
  env.sandbox.VctStudioMonitor.setNotes([
    { id: "n1", timeSec: 4, timecode: "0:04", category: "layout", text: "Center headline." }
  ]);
  env.sandbox.VctStudioMonitor.renderMonitorView({
    activeJob: null,
    prevJob: null,
    compareMode: false,
    storyboardFallback: null,
    deps: { buildUrl: (p) => p, apiFetch: async () => jsonResponse(200, { ok: true }), setStatusText() {}, onRefreshRequested() {} },
    callbacks: {}
  });

  copyBtn.click();
  await flushAsync();
  assert.equal(env.timers.size, 1);
  const firstTimerId = Array.from(env.timers.keys())[0];

  copyBtn.click();
  await flushAsync();
  assert.equal(env.clearedTimers.includes(firstTimerId), true);
  assert.equal(env.timers.size, 1);
  assert.equal(copyBtn.textContent, "Copied Prompt");

  // Firing the surviving reset timer restores the original button label
  for (const [, t] of Array.from(env.timers.entries())) t.fn();
  assert.equal(copyBtn.textContent, "Copy Patch Prompt");
});
