import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { VctStore, normalizeWorktree } from "../lib/store.js";
import { computeWorkspaceMtimeSignature } from "../lib/studio-actions.js";
import { MediaSecurityError } from "../lib/studio-state.js";
import { parseWorkspaceParam } from "../sidecars/studio/handlers.mjs";
import { startStudioServer } from "../sidecars/studio/server.mjs";
import { REPO_ROOT, createStubDoctorReport, flushAsync, makeDeferred, makeIsolatedEnv } from "./helpers/studio_test_helpers.js";
import { createStudioHarness } from "./helpers/studio_dom_harness.js";

const PKG_VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;

function startStandalone(opts = {}) {
  return startStudioServer({
    port: 0,
    forceStandalone: true,
    doctorRunner: async () => createStubDoctorReport(),
    ...opts
  });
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
      cwd: null, port: 0, forceStandalone: true, env: isoEnv,
      doctorRunner: async () => { doctorCalls += 1; return createStubDoctorReport({ ffmpegOk: true, blenderOk: false }); }
    });

    const waitingRes = await fetch(`${serverHandle.url}/api/state`);
    assert.equal(waitingRes.status, 200);
    const waitingJson = await waitingRes.json();
    assert.equal(waitingJson.workspaceMissing, true);
    assert.equal(waitingJson.workspace.path, null);
    assert.equal(waitingJson.workspace.hasVctDir, false);
    assert.equal(fs.existsSync(studioVctDir), false);

    const waitDocRes = await fetch(`${serverHandle.url}/api/doctor/refresh`, { method: "POST", body: "{}" });
    assert.equal(waitDocRes.status, 200);
    const waitDocJson = await waitDocRes.json();
    assert.equal(waitDocJson.workspaceMissing, true);
    assert.equal(waitDocJson.workspace, null);
    assert.equal(waitDocJson.runtimeHealth.items.find((i) => i.id === "ffmpeg")?.ok, true);
    assert.equal(doctorCalls, 1);

    assert.equal((await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("renders/clip.mp4")}`)).status, 400);

    const pluginWsRes = await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(studioDir)}`);
    assert.equal(pluginWsRes.status, 200);
    assert.equal((await pluginWsRes.json()).workspaceMissing, true);
    assert.equal(fs.existsSync(studioVctDir), false);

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
      cwd: ws, env: isoEnv,
      doctorRunner: async () => { doctorCalls += 1; return createStubDoctorReport(); }
    });

    const assertConfigWarnings = (recs) => {
      assert.equal(Array.isArray(recs), true);
      assert.equal(recs.some((r) => r.includes("Malformed JSON in config file") && r.includes(isoEnv.VCT_CONFIG_PATH)), true);
      assert.equal(recs.some((r) => r.includes("Malformed JSON in config file") && r.includes(projectConfigPath)), true);
    };

    const stateJson = await (await fetch(`${serverHandle.url}/api/state`)).json();
    assert.equal(stateJson.workspaceMissing, false);
    assert.equal(stateJson.workspace.activeEngine, "hyperframes");
    assertConfigWarnings(stateJson.runtimeHealth.recommendations);
    assert.equal(doctorCalls, 1);

    assertConfigWarnings((await (await fetch(`${serverHandle.url}/api/state?refresh=1`)).json()).runtimeHealth.recommendations);
    assert.equal(doctorCalls, 2);

    const docJson = await (await fetch(`${serverHandle.url}/api/doctor/refresh`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: "{}"
    })).json();
    assert.equal(docJson.ok, true);
    assertConfigWarnings(docJson.runtimeHealth.recommendations);
    assert.equal(doctorCalls, 3);
  } finally {
    if (serverHandle) await serverHandle.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("startStudioServer - injected VctStore serves read-only workspace without .vct and returns globalRules", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-def01-"));
  const isoEnv = makeIsolatedEnv(tmpRoot);
  const wsInit = path.join(tmpRoot, "ws-init");
  const newEmptyDir = path.join(tmpRoot, "ws-empty");
  let injectedStore = null;
  let serverHandle = null;

  try {
    fs.mkdirSync(wsInit, { recursive: true });
    fs.mkdirSync(newEmptyDir, { recursive: true });
    injectedStore = new VctStore({
      dbPath: path.join(wsInit, ".vct", "vct.db"),
      globalDbPath: isoEnv.VCT_GLOBAL_DB_PATH,
      env: isoEnv,
      cwd: wsInit
    });
    injectedStore.addLearnedRule({
      scope: "global", worktree: wsInit, category: "audio", ruleText: "Keep narration at -16 LUFS."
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
    if (injectedStore) injectedStore.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("startStudioServer - concurrent workspace switching during async doctorRunner avoids closed-db 500", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-concurrent-"));
  const isoEnv = makeIsolatedEnv(tmpRoot);
  const wsA = path.join(tmpRoot, "ws-alpha");
  const wsB = path.join(tmpRoot, "ws-beta");
  const pendingDoctors = [];
  const bothEntered = makeDeferred();
  let serverHandle = null;
  let allRequests = null;

  try {
    fs.mkdirSync(path.join(wsA, ".vct"), { recursive: true });
    fs.mkdirSync(path.join(wsB, ".vct"), { recursive: true });

    serverHandle = await startStandalone({
      cwd: wsA, lockWorkspace: false, env: isoEnv,
      doctorRunner: async ({ cwd }) => {
        const d = makeDeferred();
        pendingDoctors.push({ cwd, resolve: d.resolve });
        if (pendingDoctors.length === 2) bothEntered.resolve();
        return d.promise;
      }
    });

    allRequests = Promise.all([
      fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(wsA)}`),
      fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(wsB)}`)
    ]);

    await bothEntered.promise;
    assert.equal(pendingDoctors.length, 2);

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
    if (allRequests) await Promise.allSettled([allRequests]);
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
  let serverHandle = null;

  try {
    fs.mkdirSync(path.join(wsDir, ".vct"), { recursive: true });
    fs.writeFileSync(regularFile, "plain file", "utf8");

    const fileUri = pathToFileURL(wsDir).href;
    assert.equal(parseWorkspaceParam(fileUri, null, false), path.resolve(wsDir));
    if (process.platform === "win32") {
      assert.equal(parseWorkspaceParam(`/${path.resolve(wsDir).replace(/\\/g, "/")}`, null, false), path.resolve(wsDir));
    }

    assert.throws(() => parseWorkspaceParam("file://invalid%ZZ", null, false),
      (err) => err instanceof MediaSecurityError && err.statusCode === 400 && err.message === "Invalid workspace file URI");
    for (const bad of [missingDir, regularFile]) {
      assert.throws(() => parseWorkspaceParam(bad, null, false),
        (err) => err instanceof MediaSecurityError && err.statusCode === 400 && err.message === "Requested workspace directory does not exist");
    }

    serverHandle = await startStandalone({ cwd: null, lockWorkspace: false, env: isoEnv });

    const uriRes = await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(fileUri)}`);
    assert.equal(uriRes.status, 200);
    assert.equal((await uriRes.json()).workspace.path, path.resolve(wsDir));

    if (process.platform === "win32") {
      const winRes = await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(`/${path.resolve(wsDir).replace(/\\/g, "/")}`)}`);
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

test("startStudioServer - malformed SQLite profiles.profile_json and corrupt .vct/profile.json return HTTP 200 with brandSystem.error", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-badbrand-"));
  const isoEnv = makeIsolatedEnv(tmpRoot);
  const wsSql = path.join(tmpRoot, "ws-sql");
  const wsFile = path.join(tmpRoot, "ws-file");
  let seedStore = null;
  let serverHandle = null;

  try {
    fs.mkdirSync(wsSql, { recursive: true });
    fs.mkdirSync(path.join(wsFile, ".vct"), { recursive: true });
    fs.writeFileSync(path.join(wsFile, ".vct", "profile.json"), "{corrupt-profile-file", "utf8");

    seedStore = new VctStore({
      dbPath: path.join(wsSql, ".vct", "vct.db"),
      globalDbPath: isoEnv.VCT_GLOBAL_DB_PATH,
      env: isoEnv,
      cwd: wsSql
    });
    seedStore.db
      .prepare("INSERT INTO profiles(worktree, schema_version, active_bundle, profile_json, source_videos_json, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(normalizeWorktree(wsSql), 2, null, "{invalid-sqlite-json", "[]", new Date().toISOString());
    seedStore.close();
    seedStore = null;

    serverHandle = await startStandalone({ cwd: wsSql, lockWorkspace: false, env: isoEnv });

    for (const ws of [wsSql, wsFile]) {
      const res = await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(ws)}`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(body.brandSystem.configured, false);
      assert.equal(body.brandSystem.schemaVersion, 2);
      assert.equal(body.brandSystem.profile, null);
      assert.equal(body.brandSystem.brand, null);
      assert.equal(typeof body.brandSystem.error, "string");
      assert.match(body.brandSystem.error, /JSON|Expected property name|profile/i);
    }
  } finally {
    if (seedStore) seedStore.close();
    if (serverHandle) await serverHandle.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("computeWorkspaceMtimeSignature - tracks .vct/profile.json, .vct/themes/, and assets/fonts/ changes", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-mtime-sig-"));
  try {
    assert.equal(computeWorkspaceMtimeSignature(null), "waiting");
    assert.equal(computeWorkspaceMtimeSignature(tmpRoot), "empty");

    const vctDir = path.join(tmpRoot, ".vct");
    const themesDir = path.join(vctDir, "themes");
    const fontsDir = path.join(tmpRoot, "assets", "fonts");
    fs.mkdirSync(themesDir, { recursive: true });
    fs.mkdirSync(fontsDir, { recursive: true });

    const sigInitial = computeWorkspaceMtimeSignature(tmpRoot);
    assert.ok(sigInitial.includes("profile.json:0"));

    fs.writeFileSync(path.join(vctDir, "profile.json"), JSON.stringify({ schemaVersion: 2, name: "A" }), "utf8");
    const sigAfterProfile = computeWorkspaceMtimeSignature(tmpRoot);
    assert.notEqual(sigAfterProfile, sigInitial);
    assert.ok(sigAfterProfile.includes("profile.json:"));

    fs.writeFileSync(path.join(themesDir, "acme.json"), JSON.stringify({ slug: "acme" }), "utf8");
    const sigAfterTheme = computeWorkspaceMtimeSignature(tmpRoot);
    assert.notEqual(sigAfterTheme, sigAfterProfile);
    assert.ok(sigAfterTheme.includes("acme.json:"));

    fs.writeFileSync(path.join(fontsDir, "Inter-400.woff2"), Buffer.from("wOF2test"), "utf8");
    const sigAfterFont = computeWorkspaceMtimeSignature(tmpRoot);
    assert.notEqual(sigAfterFont, sigAfterTheme);
    assert.ok(sigAfterFont.includes("Inter-400.woff2:"));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("VctStudioApp - handleWorkspaceChange([]) clears activeWorkspaceUri and HTTP 500 surfaces detail body", async () => {
  const { doc, sandbox, pendingFetches, intervals, triggerWorkspaceChange } = createStudioHarness();
  const statusEl = doc.getElementById("status-message");
  const refreshBtn = doc.getElementById("refresh-btn");
  const doctorBtn = doc.getElementById("doctor-btn");

  try {
    pendingFetches.shift().resolve({ ok: true, status: 200, async json() { return { version: PKG_VERSION, workspaceMissing: true, workspace: { path: null } }; } });
    await flushAsync();

    triggerWorkspaceChange(["/ws/alpha"]);
    assert.equal(pendingFetches.length, 1);
    assert.match(pendingFetches[0].url, /workspace=%2Fws%2Falpha/);
    pendingFetches.shift().resolve({ ok: true, status: 200, async json() { return { version: PKG_VERSION, workspaceMissing: false, workspace: { path: "/ws/alpha", activeEngine: "remotion" } }; } });
    await flushAsync();
    assert.equal(doc.getElementById("workspace-label").textContent, "alpha");

    triggerWorkspaceChange([]);
    assert.equal(pendingFetches.length, 1);
    assert.equal(pendingFetches[0].url.includes("workspace="), false);
    pendingFetches.shift().resolve({ ok: true, status: 200, async json() { return { version: PKG_VERSION, workspaceMissing: true, workspace: { path: null } }; } });
    await flushAsync();
    assert.equal(doc.getElementById("workspace-label").textContent, "Waiting for workspace...");
    assert.equal(doc.getElementById("engine-badge").textContent, "Engine: --");
    assert.equal(statusEl.textContent, "Idle");

    triggerWorkspaceChange([]);
    assert.equal(pendingFetches.length, 0);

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
