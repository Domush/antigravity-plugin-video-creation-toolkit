import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import vm from "node:vm";
import { VctStore, normalizeWorktree } from "../lib/store.js";
import { MediaSecurityError } from "../lib/studio-state.js";
import { parseWorkspaceParam } from "../sidecars/studio/handlers.mjs";
import { startStudioServer } from "../sidecars/studio/server.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function makeIsolatedEnv(tmpRoot) {
  return {
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json"),
    VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_AUDIOCPP_DIR: path.join(tmpRoot, "engines", "audio.cpp"),
    VCT_TTS_CACHE_DIR: path.join(tmpRoot, "models", "higgs-audio-v3")
  };
}

function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushAsync() {
  return new Promise((resolve) => setImmediate(resolve));
}

function startStandalone(opts = {}) {
  return startStudioServer({
    port: 0,
    forceStandalone: true,
    doctorRunner: async () => createStubDoctorReport(),
    ...opts
  });
}

function createStubDoctorReport({ ffmpegOk = true, blenderOk = false } = {}) {
  return {
    platform: process.platform,
    arch: process.arch,
    runtimes: {
      node: { ok: true, version: process.version },
      ffmpeg: ffmpegOk ? { ok: true, output: "ffmpeg version 7.0" } : { ok: false, error: "not found in PATH" },
      ffprobe: ffmpegOk ? { ok: true, output: "ffprobe version 7.0" } : { ok: false, error: "not found in PATH" },
      python: { ok: true, command: "python", output: "Python 3.12.1", modules: { faster_whisper: true, whisper: false, librosa: true, yt_dlp: true, cv2: true, PIL: true } },
      hyperframes: { ok: true, output: "0.9.0" },
      remotion: { ok: false, error: "not found" },
      browser: { ok: true, path: "/usr/bin/chromium" },
      blender: blenderOk ? { ok: true, output: "Blender 4.2", path: "blender" } : { ok: false, error: "not found in PATH", path: null }
    },
    capabilities: {},
    recommendations: []
  };
}

test("startStudioServer - dynamic fallback workspace resolution, workspaceMissing: true, and plugin-root isolation", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-dynamic-"));
  const isoEnv = makeIsolatedEnv(tmpRoot);
  const pointerFile = isoEnv.VCT_ACTIVE_WORKSPACE_FILE;
  const workspaceB = path.join(tmpRoot, "workspace-b");
  const studioDir = path.join(REPO_ROOT, "sidecars", "studio");
  const studioVctDir = path.join(studioDir, ".vct");
  const origCwd = process.cwd();
  let serverHandle = null;

  try {
    fs.mkdirSync(workspaceB, { recursive: true });
    process.chdir(studioDir);

    let doctorCalls = 0;
    serverHandle = await startStudioServer({
      cwd: null,
      port: 0,
      forceStandalone: true,
      env: isoEnv,
      doctorRunner: async () => {
        doctorCalls += 1;
        return createStubDoctorReport({ ffmpegOk: true, blenderOk: false });
      }
    });

    // 1. With cwd inside sidecars/studio and no active workspace, returns waiting state without creating sidecars/studio/.vct/
    const waitingRes = await fetch(`${serverHandle.url}/api/state`);
    assert.equal(waitingRes.status, 200);
    const waitingJson = await waitingRes.json();
    assert.equal(waitingJson.workspaceMissing, true);
    assert.equal(waitingJson.workspace.path, null);
    assert.equal(waitingJson.workspace.hasVctDir, false);
    assert.equal(fs.existsSync(studioVctDir), false);

    // 2. Doctor refresh works in waiting state using VctGlobalStore
    const waitDocRes = await fetch(`${serverHandle.url}/api/doctor/refresh`, { method: "POST", body: "{}" });
    assert.equal(waitDocRes.status, 200);
    const waitDocJson = await waitDocRes.json();
    assert.equal(waitDocJson.workspaceMissing, true);
    assert.equal(waitDocJson.workspace, null);
    assert.equal(waitDocJson.runtimeHealth.items.find((i) => i.id === "ffmpeg")?.ok, true);
    assert.equal(doctorCalls, 1);

    // 3. Media request while no workspace is active returns 400
    const noMediaRes = await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("renders/clip.mp4")}`);
    assert.equal(noMediaRes.status, 400);

    // 4. Querying ?workspace=<PLUGIN_ROOT>/sidecars/studio returns waiting state rather than creating .vct/ inside plugin
    const pluginWsRes = await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(studioDir)}`);
    assert.equal(pluginWsRes.status, 200);
    assert.equal((await pluginWsRes.json()).workspaceMissing, true);
    assert.equal(fs.existsSync(studioVctDir), false);

    // 5. Updating VCT_ACTIVE_WORKSPACE_FILE dynamically switches fallback workspace without creating .vct/vct.db implicitly
    fs.writeFileSync(pointerFile, JSON.stringify({ workspaceRoot: workspaceB }), "utf8");
    const activeRes = await fetch(`${serverHandle.url}/api/state`);
    assert.equal(activeRes.status, 200);
    const activeJson = await activeRes.json();
    assert.equal(activeJson.workspaceMissing, false);
    assert.equal(activeJson.workspace.path, path.resolve(workspaceB));
    assert.equal(activeJson.workspace.hasVctDir, false);
    assert.equal(fs.existsSync(path.join(workspaceB, ".vct", "vct.db")), false);
  } finally {
    process.chdir(origCwd);
    if (serverHandle) await serverHandle.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("startStudioServer - malformed global and project vct.json resilience across state and doctor refresh", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-badcfg-"));
  const isoEnv = makeIsolatedEnv(tmpRoot);
  const ws = path.join(tmpRoot, "workspace");
  const projectConfigPath = path.join(ws, ".agents", "vct.json");
  let serverHandle = null;

  try {
    fs.mkdirSync(path.join(ws, ".vct"), { recursive: true });
    fs.mkdirSync(path.dirname(projectConfigPath), { recursive: true });
    fs.writeFileSync(isoEnv.VCT_CONFIG_PATH, "{not: valid json", "utf8");
    fs.writeFileSync(projectConfigPath, "{bad", "utf8");

    let doctorCalls = 0;
    serverHandle = await startStandalone({
      cwd: ws,
      env: isoEnv,
      doctorRunner: async () => {
        doctorCalls += 1;
        return createStubDoctorReport();
      }
    });

    const assertConfigWarnings = (recs) => {
      assert.equal(Array.isArray(recs), true);
      assert.equal(recs.some((r) => r.includes("Malformed JSON in config file") && r.includes(isoEnv.VCT_CONFIG_PATH)), true);
      assert.equal(recs.some((r) => r.includes("Malformed JSON in config file") && r.includes(projectConfigPath)), true);
    };

    const stateRes = await fetch(`${serverHandle.url}/api/state`);
    assert.equal(stateRes.status, 200);
    const stateJson = await stateRes.json();
    assert.equal(stateJson.workspaceMissing, false);
    assert.equal(stateJson.workspace.activeEngine, "hyperframes");
    assertConfigWarnings(stateJson.runtimeHealth.recommendations);
    assert.equal(doctorCalls, 1);

    const refreshRes = await fetch(`${serverHandle.url}/api/state?refresh=1`);
    assert.equal(refreshRes.status, 200);
    const refreshJson = await refreshRes.json();
    assertConfigWarnings(refreshJson.runtimeHealth.recommendations);
    assert.equal(doctorCalls, 2);

    const docRes = await fetch(`${serverHandle.url}/api/doctor/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    assert.equal(docRes.status, 200);
    const docJson = await docRes.json();
    assert.equal(docJson.ok, true);
    assertConfigWarnings(docJson.runtimeHealth.recommendations);
    assert.equal(doctorCalls, 3);
  } finally {
    if (serverHandle) await serverHandle.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("startStudioServer - injected VctStore serves read-only workspace without .vct and returns globalRules (DEF-01)", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-def01-"));
  const isoEnv = makeIsolatedEnv(tmpRoot);
  const wsInit = path.join(tmpRoot, "ws-init");
  const newEmptyDir = path.join(tmpRoot, "ws-empty");
  fs.mkdirSync(wsInit, { recursive: true });
  fs.mkdirSync(newEmptyDir, { recursive: true });

  const injectedStore = new VctStore({
    dbPath: path.join(wsInit, ".vct", "vct.db"),
    globalDbPath: isoEnv.VCT_GLOBAL_DB_PATH,
    env: isoEnv,
    cwd: wsInit
  });
  let serverHandle = null;

  try {
    injectedStore.addLearnedRule({
      scope: "global",
      worktree: wsInit,
      category: "audio",
      ruleText: "Keep narration at -16 LUFS."
    });

    serverHandle = await startStandalone({ cwd: wsInit, store: injectedStore, lockWorkspace: false, env: isoEnv });

    const res = await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(newEmptyDir)}`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.workspaceMissing, false);
    assert.equal(body.workspace.path, path.resolve(newEmptyDir));
    assert.equal(body.workspace.hasVctDir, false);
    assert.equal(body.learnedRules.totalCount, 1);
    assert.equal(body.learnedRules.globalCount, 1);
    assert.equal(body.learnedRules.projectCount, 0);
    assert.equal(body.learnedRules.items[0].ruleText, "Keep narration at -16 LUFS.");
    assert.equal(fs.existsSync(path.join(newEmptyDir, ".vct")), false);
  } finally {
    if (serverHandle) await serverHandle.close();
    injectedStore.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("startStudioServer - concurrent workspace switching during async doctorRunner avoids closed-db 500", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-concurrent-"));
  const isoEnv = makeIsolatedEnv(tmpRoot);
  const wsA = path.join(tmpRoot, "ws-alpha");
  const wsB = path.join(tmpRoot, "ws-beta");
  fs.mkdirSync(path.join(wsA, ".vct"), { recursive: true });
  fs.mkdirSync(path.join(wsB, ".vct"), { recursive: true });

  const pendingDoctors = [];
  const bothEntered = makeDeferred();
  let serverHandle = null;

  try {
    serverHandle = await startStandalone({
      cwd: wsA,
      lockWorkspace: false,
      env: isoEnv,
      doctorRunner: async ({ cwd }) => {
        const d = makeDeferred();
        pendingDoctors.push({ cwd, resolve: d.resolve });
        if (pendingDoctors.length === 2) bothEntered.resolve();
        return d.promise;
      }
    });

    const allRequests = Promise.all([
      fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(wsA)}`),
      fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(wsB)}`)
    ]);

    await bothEntered.promise;
    assert.equal(pendingDoctors.length, 2);

    // Resolve the second workspace's doctor probe before the first to maximize cross-close pressure
    pendingDoctors[1].resolve(createStubDoctorReport());
    pendingDoctors[0].resolve(createStubDoctorReport());

    const [resA, resB] = await allRequests;
    assert.equal(resA.status, 200);
    assert.equal(resB.status, 200);
    const [jsonA, jsonB] = await Promise.all([resA.json(), resB.json()]);
    assert.equal(jsonA.workspace.path, path.resolve(wsA));
    assert.equal(jsonB.workspace.path, path.resolve(wsB));
    assert.equal(jsonA.runtimeHealth.probed, true);
    assert.equal(jsonB.runtimeHealth.probed, true);
  } finally {
    while (pendingDoctors.length > 0) {
      pendingDoctors.pop().resolve(createStubDoctorReport());
    }
    if (serverHandle) await serverHandle.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("parseWorkspaceParam & /api/state - file URI, Windows leading slash, and missing/file path 400 errors", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-wsparam-"));
  const isoEnv = makeIsolatedEnv(tmpRoot);
  const wsDir = path.join(tmpRoot, "valid-ws");
  const missingDir = path.join(tmpRoot, "missing-ws");
  const regularFile = path.join(tmpRoot, "not-a-dir.txt");
  fs.mkdirSync(path.join(wsDir, ".vct"), { recursive: true });
  fs.writeFileSync(regularFile, "plain file", "utf8");

  let serverHandle = null;
  try {
    const fileUri = pathToFileURL(wsDir).href;
    assert.equal(parseWorkspaceParam(fileUri, null, false), path.resolve(wsDir));
    if (process.platform === "win32") {
      const leadingSlashWin = `/${path.resolve(wsDir).replace(/\\/g, "/")}`;
      assert.equal(parseWorkspaceParam(leadingSlashWin, null, false), path.resolve(wsDir));
    }

    assert.throws(
      () => parseWorkspaceParam("file://invalid%ZZ", null, false),
      (err) => err instanceof MediaSecurityError && err.statusCode === 400 && err.message === "Invalid workspace file URI"
    );
    assert.throws(
      () => parseWorkspaceParam(missingDir, null, false),
      (err) => err instanceof MediaSecurityError && err.statusCode === 400 && err.message === "Requested workspace directory does not exist"
    );
    assert.throws(
      () => parseWorkspaceParam(regularFile, null, false),
      (err) => err instanceof MediaSecurityError && err.statusCode === 400 && err.message === "Requested workspace directory does not exist"
    );

    serverHandle = await startStandalone({ cwd: null, lockWorkspace: false, env: isoEnv });

    const uriRes = await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(fileUri)}`);
    assert.equal(uriRes.status, 200);
    assert.equal((await uriRes.json()).workspace.path, path.resolve(wsDir));

    if (process.platform === "win32") {
      const leadingSlashWin = `/${path.resolve(wsDir).replace(/\\/g, "/")}`;
      const winRes = await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(leadingSlashWin)}`);
      assert.equal(winRes.status, 200);
      assert.equal((await winRes.json()).workspace.path, path.resolve(wsDir));
    }

    for (const badPath of [missingDir, regularFile]) {
      const badRes = await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(badPath)}`);
      assert.equal(badRes.status, 400);
      assert.deepEqual(await badRes.json(), { error: "Requested workspace directory does not exist" });
    }
  } finally {
    if (serverHandle) await serverHandle.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("startStudioServer - malformed SQLite brand_systems.config_json returns HTTP 200 with brandSystem.error", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-badbrand-"));
  const isoEnv = makeIsolatedEnv(tmpRoot);
  const ws = path.join(tmpRoot, "ws-brand");
  fs.mkdirSync(ws, { recursive: true });

  const seedStore = new VctStore({
    dbPath: path.join(ws, ".vct", "vct.db"),
    globalDbPath: isoEnv.VCT_GLOBAL_DB_PATH,
    env: isoEnv,
    cwd: ws
  });
  seedStore.db
    .prepare("INSERT INTO brand_systems(worktree, config_json, source_videos_json, updated_at) VALUES (?, ?, ?, ?)")
    .run(normalizeWorktree(ws), "{invalid-sqlite-json", "[]", new Date().toISOString());
  seedStore.close();

  let serverHandle = null;
  try {
    serverHandle = await startStandalone({ cwd: ws, env: isoEnv });

    const res = await fetch(`${serverHandle.url}/api/state`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.brandSystem.configured, false);
    assert.equal(body.brandSystem.brand, null);
    assert.equal(typeof body.brandSystem.error, "string");
    assert.match(body.brandSystem.error, /JSON|Expected property name/i);
  } finally {
    if (serverHandle) await serverHandle.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

function createClientDomHarness() {
  const elements = new Map();
  const makeNode = (tag, id = "", cls = "") => {
    const classes = new Set(String(cls).split(/\s+/).filter(Boolean));
    const listeners = new Map();
    const attrs = new Map();
    let text = "";
    const node = {
      tagName: tag.toUpperCase(), id, children: [], parentNode: null, style: {}, disabled: false,
      classList: {
        add: (...t) => t.forEach((x) => x && classes.add(x)),
        remove: (...t) => t.forEach((x) => classes.delete(x)),
        contains: (t) => classes.has(t),
        toggle: (t, f) => { const n = f === undefined ? !classes.has(t) : Boolean(f); n ? classes.add(t) : classes.delete(t); return n; }
      },
      get className() { return Array.from(classes).join(" "); },
      set className(v) { classes.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return node.children.length ? node.children.map((c) => c.textContent).join("") : text; },
      set textContent(v) { node.children = []; text = v == null ? "" : String(v); },
      setAttribute: (k, v) => attrs.set(k, String(v)),
      getAttribute: (k) => attrs.get(k) ?? null,
      append(...nodes) { for (const c of nodes) { if (c) { c.parentNode = node; node.children.push(c); } } },
      replaceChildren(...nodes) { node.children = []; text = ""; node.append(...nodes); },
      addEventListener: (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); },
      removeEventListener: (t, fn) => listeners.get(t)?.delete(fn),
      click() { for (const fn of Array.from(listeners.get("click") || [])) fn.call(node, { type: "click", target: node }); }
    };
    if (id) elements.set(id, node);
    return node;
  };
  const doc = { readyState: "complete", createElement: (t) => makeNode(t), getElementById: (id) => elements.get(id) || null, addEventListener() {}, removeEventListener() {} };
  for (const id of ["studio-version", "workspace-label", "engine-badge", "status-message", "refresh-btn", "doctor-btn", "toggle-hints-btn", "runtime-pills", "health-summary-pill", "brand-status-pill", "brand-source-label", "brand-content", "rules-count-pill", "learned-rules-list"]) makeNode("div", id);
  makeNode("div", "runtime-hints", "hidden");

  const pendingFetches = [];
  const intervals = [];
  let workspaceListener = null;
  let nextTimerId = 1;
  const sandbox = {
    window: null, document: doc, location: { origin: "http://127.0.0.1:8787", search: "" },
    URL, URLSearchParams, Headers, Date, Promise, Map, Set, Array, Object, String, Number, Boolean,
    fetch: (url) => { const d = makeDeferred(); pendingFetches.push({ url, ...d }); return d.promise; },
    VctStudioLightbox: { init() {}, destroy() {}, close() {} },
    sidecar: { onWorkspaceChange(cb) { workspaceListener = cb; return () => { if (workspaceListener === cb) workspaceListener = null; }; } },
    setInterval(fn, ms) { const id = nextTimerId++; intervals.push({ id, fn, ms, cleared: false }); return id; },
    clearInterval(id) { const e = intervals.find((x) => x.id === id); if (e) e.cleared = true; },
    setTimeout(fn, ms) { const id = nextTimerId++; intervals.push({ id, fn, ms, cleared: false }); return id; },
    clearTimeout(id) { const e = intervals.find((x) => x.id === id); if (e) e.cleared = true; }
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "overview-view.js"), "utf8"), ctx, { filename: "overview-view.js" });
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "app.js"), "utf8"), ctx, { filename: "app.js" });
  return { doc, sandbox, pendingFetches, intervals, triggerWorkspaceChange: (u) => workspaceListener?.(u) };
}

test("VctStudioApp - handleWorkspaceChange([]) clears activeWorkspaceUri and HTTP 500 surfaces detail body", async () => {
  const { doc, sandbox, pendingFetches, intervals, triggerWorkspaceChange } = createClientDomHarness();
  const statusEl = doc.getElementById("status-message");
  const refreshBtn = doc.getElementById("refresh-btn");
  const doctorBtn = doc.getElementById("doctor-btn");

  try {
    pendingFetches.shift().resolve({ ok: true, status: 200, async json() { return { version: "0.2.0", workspaceMissing: true, workspace: { path: null } }; } });
    await flushAsync();

    triggerWorkspaceChange(["/ws/alpha"]);
    assert.equal(pendingFetches.length, 1);
    assert.match(pendingFetches[0].url, /workspace=%2Fws%2Falpha/);
    pendingFetches.shift().resolve({ ok: true, status: 200, async json() { return { version: "0.2.0", workspaceMissing: false, workspace: { path: "/ws/alpha", activeEngine: "remotion" } }; } });
    await flushAsync();
    assert.equal(doc.getElementById("workspace-label").textContent, "alpha");

    // Empty array clears non-null activeWorkspaceUri back to null and resets UI to waiting state
    triggerWorkspaceChange([]);
    assert.equal(pendingFetches.length, 1);
    assert.equal(pendingFetches[0].url.includes("workspace="), false);
    pendingFetches.shift().resolve({ ok: true, status: 200, async json() { return { version: "0.2.0", workspaceMissing: true, workspace: { path: null } }; } });
    await flushAsync();
    assert.equal(doc.getElementById("workspace-label").textContent, "Waiting for workspace...");
    assert.equal(doc.getElementById("engine-badge").textContent, "Engine: --");
    assert.equal(statusEl.textContent, "Idle");

    // Repeated [] while activeWorkspaceUri is already null is a no-op
    triggerWorkspaceChange([]);
    assert.equal(pendingFetches.length, 0);

    // HTTP 500 JSON { error: "detail" } surfaces full detail message
    refreshBtn.click();
    pendingFetches.shift().resolve({ ok: false, status: 500, async json() { return { error: "detail" }; } });
    await flushAsync();
    assert.equal(statusEl.textContent, "Sync error: HTTP 500: detail");
    assert.equal(refreshBtn.disabled, false);

    doctorBtn.click();
    pendingFetches.shift().resolve({ ok: false, status: 500, async json() { return { error: "probe detail" }; } });
    await flushAsync();
    assert.equal(statusEl.textContent, "Doctor failed: HTTP 500: probe detail");
    assert.equal(doctorBtn.disabled, false);
  } finally {
    sandbox.VctStudioApp.destroy();
    assert.equal(intervals[0].cleared, true);
  }
});
