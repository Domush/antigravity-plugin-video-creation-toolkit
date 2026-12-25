import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { flushAsync } from "./helpers/studio_test_helpers.js";
import { createStudioHarness, okJsonResponse } from "./helpers/studio_dom_harness.js";

const PKG_VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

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
      version: PKG_VERSION,
      workspace: { path: "/ws/alpha", activeEngine: "hyperframes" },
      runtimeHealth: { readyCount: 1, totalCount: 1, items: [{ id: "ffmpeg", label: "FFmpeg", ok: true, severity: "ok" }] }
    }));
    await flushAsync();

    assert.deepEqual(refreshBtn.disabledHistory, []);
    assert.deepEqual(doctorBtn.disabledHistory, []);

    // 2. Background 8s idle poll must NOT disable buttons or trigger redundant writes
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
      version: PKG_VERSION,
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
    assert.deepEqual(refreshBtn.disabledHistory, []);

    // 3. Explicit Refresh click shows busy state on refreshBtn only, and queues if background poll is active
    intervals[0].fn();
    assert.equal(pendingFetches.length, 1);
    assert.equal(refreshBtn.disabled, false);

    refreshBtn.click();
    assert.equal(refreshBtn.disabled, true);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "true");
    assert.equal(doctorBtn.disabled, false);

    pendingFetches.shift().resolve(okJsonResponse({ version: PKG_VERSION, workspace: { path: "/ws/alpha" } }));
    await flushAsync();
    assert.equal(pendingFetches.length, 1);
    assert.equal(refreshBtn.disabled, true);
    assert.equal(statusEl.textContent, "Syncing...");

    pendingFetches.shift().resolve(okJsonResponse({ version: PKG_VERSION, workspace: { path: "/ws/alpha" } }));
    await flushAsync();
    assert.equal(refreshBtn.disabled, false);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "false");

    // 4. Workspace change queues refresh while busy without disabling buttons
    intervals[0].fn();
    assert.equal(pendingFetches.length, 1);
    triggerWorkspaceChange(["/ws/beta"]);
    assert.equal(refreshBtn.disabled, false);
    assert.equal(doctorBtn.disabled, false);
    pendingFetches.shift().resolve(okJsonResponse({ version: PKG_VERSION, workspace: { path: "/ws/alpha" } }));
    await flushAsync();
    assert.equal(pendingFetches.length, 1);
    assert.match(pendingFetches[0].url, /workspace=%2Fws%2Fbeta/);
    pendingFetches.shift().resolve(okJsonResponse({ version: PKG_VERSION, workspace: { path: "/ws/beta" } }));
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
    pendingFetches.shift().resolve(okJsonResponse({ version: PKG_VERSION, workspace: { path: "/ws/alpha" } }));
    await flushAsync();

    refreshBtn.click();
    assert.equal(refreshBtn.disabled, true);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "true");
    pendingFetches.shift().resolve({ ok: false, status: 503, async json() { return {}; } });
    await flushAsync();
    assert.equal(statusEl.textContent, "Sync error: HTTP 503");
    assert.equal(refreshBtn.disabled, false);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "false");

    refreshBtn.click();
    pendingFetches.shift().reject(new Error("network down"));
    await flushAsync();
    assert.equal(statusEl.textContent, "Sync error: network down");
    assert.equal(refreshBtn.disabled, false);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "false");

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
      version: PKG_VERSION,
      workspace: { path: "/ws/alpha", activeEngine: "hyperframes" },
      runtimeHealth: { readyCount: 1, totalCount: 1, items: [{ id: "ffmpeg", label: "FFmpeg", ok: true, severity: "ok" }] },
      brandSystem: { configured: true, schemaVersion: 2, profile: { name: "Alpha Brand" } }
    }));
    await flushAsync();
    assert.equal(healthPill.textContent, "1 / 1 ready");

    triggerWorkspaceChange(["/ws/beta"]);
    assert.equal(pendingFetches.length, 1);
    doctorBtn.click();
    assert.equal(pendingFetches.length, 2);
    assert.equal(statusEl.textContent, "Probing runtimes...");

    pendingFetches.shift().resolve(okJsonResponse({
      version: "1.0.0",
      workspace: { path: "/ws/beta", activeEngine: "hyperframes" },
      runtimeHealth: { readyCount: 0, totalCount: 1, items: [] },
      brandSystem: { configured: true, schemaVersion: 2, profile: { name: "Beta Brand" } }
    }));
    await flushAsync();
    assert.equal(doc.getElementById("workspace-label").textContent, "beta");
    assert.equal(doc.getElementById("studio-version").textContent, "v1.0.0");
    assert.equal(doc.getElementById("engine-badge").textContent, "Engine: hyperframes");
    assert.equal(doc.getElementById("brand-status-pill").textContent, "Beta Brand");
    assert.equal(healthPill.textContent, "1 / 1 ready");
    assert.equal(statusEl.textContent, "Probing runtimes...");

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
    pendingFetches.shift().resolve(okJsonResponse({ version: PKG_VERSION, workspace: { path: "/ws/alpha" } }));
    await flushAsync();

    for (const noop of [[], null, [""], {}, [{}], { uri: "   " }, 42]) triggerWorkspaceChange(noop);
    assert.equal(pendingFetches.length, 0);

    triggerWorkspaceChange(["/ws/beta"]);
    assert.equal(pendingFetches.length, 1);
    pendingFetches.shift().resolve(okJsonResponse({ version: PKG_VERSION, workspace: { path: "/ws/beta" } }));
    await flushAsync();
    triggerWorkspaceChange(["/ws/beta"]);
    assert.equal(pendingFetches.length, 0);

    toggleHintsBtn.click();
    assert.equal(hintsDrawer.classList.contains("hidden"), false);
    refreshBtn.click();
    assert.equal(pendingFetches.length, 1);
    const staleBeforeDestroy = pendingFetches.shift();

    sandbox.VctStudioApp.destroy();
    assert.equal(intervals[0].cleared, true);
    assert.equal(refreshBtn.listenerCount("click"), 0);
    assert.equal(doctorBtn.listenerCount("click"), 0);
    assert.equal(toggleHintsBtn.listenerCount("click"), 0);
    assert.equal(lightboxCalls.destroy, 1);
    assert.deepEqual(getWorkspaceStats(), { registerCount: 1, unsubscribeCount: 1 });
    assert.equal(refreshBtn.disabled, false);
    assert.equal(refreshBtn.getAttribute("aria-busy"), "false");

    sandbox.VctStudioApp.refreshState(false, { manual: true });
    sandbox.VctStudioApp.runDoctorRefresh();
    assert.equal(pendingFetches.length, 0);
    const statusBeforeStale = statusEl.textContent;
    staleBeforeDestroy.resolve(okJsonResponse({ version: "9.9.9", workspace: { path: "/ws/stale" } }));
    await flushAsync();
    assert.equal(doc.getElementById("workspace-label").textContent, "beta");
    assert.equal(statusEl.textContent, statusBeforeStale);

    sandbox.VctStudioApp.init();
    assert.equal(intervals.length, 3);
    assert.equal(lightboxCalls.init, 2);
    assert.deepEqual(getWorkspaceStats(), { registerCount: 2, unsubscribeCount: 1 });
    assert.equal(refreshBtn.listenerCount("click"), 1);
    assert.equal(doctorBtn.listenerCount("click"), 1);
    assert.equal(toggleHintsBtn.listenerCount("click"), 1);

    pendingFetches.shift().resolve(okJsonResponse({ version: PKG_VERSION, workspace: { path: "/ws/beta" } }));
    await flushAsync();

    refreshBtn.click();
    assert.equal(pendingFetches.length, 1);
    pendingFetches.shift().resolve(okJsonResponse({ version: PKG_VERSION, workspace: { path: "/ws/beta" } }));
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
    pendingFetches.shift().resolve(okJsonResponse({ version: PKG_VERSION, workspace: { path: "/ws/alpha" } }));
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
      pendingFetches.shift().resolve(okJsonResponse({ version: PKG_VERSION, workspace: { path: expectedPath } }));
      await flushAsync();
      assert.equal(doc.getElementById("workspace-label").textContent, expectedPath);
    }
  } finally {
    sandbox.VctStudioApp.destroy();
  }
});
