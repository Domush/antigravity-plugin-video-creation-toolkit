import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "../lib/doctor.js";
import { VctStore } from "../lib/store.js";
import { MediaSecurityError, collectStudioState, resolveSafeMediaFile } from "../lib/studio-state.js";
import { startStudioServer } from "../sidecars/studio/server.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function createStubDoctorReport({ ffmpegOk = true, blenderOk = false } = {}) {
  return {
    platform: process.platform,
    arch: process.arch,
    runtimes: {
      node: { ok: true, version: process.version },
      ffmpeg: ffmpegOk ? { ok: true, output: "ffmpeg version 7.0" } : { ok: false, error: "not found in PATH" },
      ffprobe: ffmpegOk ? { ok: true, output: "ffprobe version 7.0" } : { ok: false, error: "not found in PATH" },
      python: {
        ok: true,
        command: "python",
        output: "Python 3.12.1",
        modules: { faster_whisper: true, whisper: false, librosa: true, yt_dlp: true, cv2: true, PIL: true }
      },
      hyperframes: { ok: true, output: "0.9.0" },
      remotion: { ok: false, error: "not found" },
      browser: { ok: true, path: "/usr/bin/chromium" },
      blender: blenderOk ? { ok: true, output: "Blender 4.2", path: "blender" } : { ok: false, error: "not found in PATH", path: null }
    },
    capabilities: {},
    recommendations: blenderOk ? [] : ["Install Blender for 3D CGI scenes."]
  };
}

function makeMinimalPngBuffer() {
  return Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082", "hex");
}

test("sidecar manifest, static UI assets, line limits, and zero-innerHTML checks", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "sidecar.json"), "utf8"));
  assert.equal(manifest.command, "node");
  assert.deepEqual(manifest.args, ["server.mjs"]);
  assert.equal(manifest.has_web_ui, true);
  assert.equal(manifest.ui_config?.views?.[0]?.entrypoint, "SIDECAR_UI_ENTRYPOINT_AUX_PANE");
  assert.equal(manifest.ui_config?.views?.[0]?.path, "/");

  const filesToCheck = [
    path.join(REPO_ROOT, "lib", "studio-media.js"),
    path.join(REPO_ROOT, "lib", "studio-state.js"),
    path.join(REPO_ROOT, "sidecars", "studio", "server.mjs"),
    path.join(REPO_ROOT, "sidecars", "studio", "index.html"),
    path.join(REPO_ROOT, "sidecars", "studio", "styles.css"),
    path.join(REPO_ROOT, "sidecars", "studio", "app.js")
  ];
  for (const filePath of filesToCheck) {
    const content = fs.readFileSync(filePath, "utf8");
    const lineCount = content.split(/\r?\n/).length;
    assert.ok(lineCount < 500, `Expected ${path.basename(filePath)} (${lineCount} lines) to be < 500 lines`);
    if (filePath.endsWith(".js") || filePath.endsWith(".html")) {
      assert.equal(/\.innerHTML\s*=/.test(content), false, `Forbidden innerHTML assignment in ${path.basename(filePath)}`);
    }
  }
  const appJs = fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "app.js"), "utf8");
  assert.ok(appJs.includes('!== "null"'), "buildUrl must guard opaque 'null' origin");
  assert.ok(appJs.includes("pendingRefresh"), "app.js must queue workspace change refreshes while busy");
});

test("collectStudioState - aggregates workspace state and escapes regex metacharacters in shot.index", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-state-"));
  const workspace = path.join(tmpRoot, "project");
  const vctDir = path.join(workspace, ".vct");
  const dbPath = path.join(tmpRoot, "vct.db");
  let store = null;

  try {
    fs.mkdirSync(path.join(vctDir, "storyboard_stills"), { recursive: true });
    fs.mkdirSync(path.join(vctDir, "beat_sync"), { recursive: true });
    fs.mkdirSync(path.join(vctDir, "qa_frames"), { recursive: true });
    fs.mkdirSync(path.join(vctDir, "qa"), { recursive: true });

    store = new VctStore({ cwd: workspace, dbPath });
    const report = createStubDoctorReport({ ffmpegOk: true, blenderOk: false });
    store.setRuntimeCache(DOCTOR_CACHE_KEY, summarizeDoctorReport(report), { ttlMs: DOCTOR_CACHE_TTL_MS });

    store.setBrandSystem(
      workspace,
      {
        id: "creator",
        name: "Creator Dark",
        aspectRatio: "16:9",
        resolution: "1920x1080",
        fps: 60,
        colors: { primary: "#6366f1", accent: "#10b981", badHex: "javascript:alert(1)" },
        fonts: { heading: "Inter", body: "Inter" },
        captions: { style: "bold-pop", placement: "bottom" },
        pacing: { maxShotSeconds: 4, cutsPerMinute: 14 },
        sfx: { targetDialogueDb: -16 }
      },
      { writeFiles: true }
    );

    store.addLearnedRule({ scope: "project", worktree: workspace, category: "pacing", timestampRef: "0:23", ruleText: "Center title text at 0:23" });
    store.addLearnedRule({ scope: "global", worktree: workspace, category: "audio", ruleText: "Normalize dialogue to -16 LUFS" });

    fs.writeFileSync(
      path.join(vctDir, "storyboard.json"),
      JSON.stringify({
        updatedAt: "2026-12-05T10:00:00.000Z",
        totalDurationSec: 8,
        shots: [
          { index: 1, title: "Hook", durationSec: 3, kind: "talking-head", notes: "Tight crop" },
          { index: "[1(a+)+", title: "Metachar", durationSec: 5, kind: "screen-share", notes: "Safe regex" }
        ]
      }),
      "utf8"
    );
    fs.writeFileSync(path.join(vctDir, "storyboard_stills", "shot_1.png"), makeMinimalPngBuffer());
    fs.writeFileSync(path.join(vctDir, "storyboard_contact_sheet.png"), makeMinimalPngBuffer());
    fs.writeFileSync(
      path.join(vctDir, "beat_sync", "intro_beat_sync.json"),
      JSON.stringify({ inputPath: "intro.wav", bpm: 124, beatCount: 32, onsetCount: 48, durationSec: 15.5, fps: 60 }),
      "utf8"
    );
    fs.writeFileSync(path.join(vctDir, "qa_frames", "qa_frame_1.png"), makeMinimalPngBuffer());
    fs.writeFileSync(path.join(vctDir, "qa", "summary.json"), JSON.stringify({ passed: true, notes: "Clean mix" }), "utf8");

    store.recordJob({
      sessionId: "s1",
      worktree: workspace,
      tool: "vct_render",
      engine: "hyperframes",
      status: "ok",
      outputPath: ".vct/renders/main_smoke.mp4",
      durationMs: 1420,
      metadata: { isSmokeTest: true, previewSeconds: 7, resolution: "1920x1080", fps: 60 }
    });
    store.recordJob({
      sessionId: "s1",
      worktree: workspace,
      tool: "vct_qa",
      engine: "ffmpeg",
      status: "ok",
      inputPath: ".vct/renders/main_smoke.mp4",
      durationMs: 320,
      metadata: { warnings: [], audioVolume: { meanDb: -16.2, maxDb: -1.4 }, frameCount: 1 }
    });

    let doctorCalls = 0;
    const state = await collectStudioState({
      store,
      cwd: workspace,
      doctorRunner: async () => {
        doctorCalls += 1;
        return report;
      }
    });

    assert.equal(doctorCalls, 0);
    assert.equal(state.runtimeHealth.cached, true);
    assert.equal(state.runtimeHealth.items.find((i) => i.id === "ffmpeg")?.ok, true);
    assert.equal(state.runtimeHealth.items.find((i) => i.id === "blender")?.ok, false);
    assert.ok(state.runtimeHealth.items.find((i) => i.id === "blender")?.installCommand.toLowerCase().includes("blender"));

    assert.equal(state.brandSystem.configured, true);
    assert.equal(state.learnedRules.totalCount, 2);
    assert.equal(state.storyboard.shotCount, 2);
    assert.ok(state.storyboard.shots[0].mediaUrl.includes("shot_1.png"));
    assert.equal(state.storyboard.shots[1].mediaUrl, null);
    assert.equal(state.storyboard.contactSheets.length, 1);
    assert.equal(state.beatSync.items[0].bpm, 124);
    assert.equal(state.qa.images.length, 1);
    assert.equal(state.qa.reports.length, 1);
    assert.equal(state.qa.latestJob.passed, true);
    assert.equal(state.jobs.rendersCount, 1);
    assert.equal(state.jobs.smokeCount, 1);
  } finally {
    if (store) store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("resolveSafeMediaFile - enforces .vct containment, extension allowlist, and symlink safety", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-sec-"));
  const workspace = path.join(tmpRoot, "proj");
  const vctDir = path.join(workspace, ".vct");
  const outsideDir = path.join(tmpRoot, "outside");
  const siblingVct = path.join(workspace, ".vct-evil");

  try {
    fs.mkdirSync(path.join(vctDir, "storyboard_stills"), { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.mkdirSync(siblingVct, { recursive: true });

    const validPng = path.join(vctDir, "storyboard_stills", "shot_1.png");
    const validWebp = path.join(vctDir, "qa_strip.webp");
    const outsidePng = path.join(outsideDir, "secret.png");
    const siblingPng = path.join(siblingVct, "sneaky.png");
    fs.writeFileSync(validPng, makeMinimalPngBuffer());
    fs.writeFileSync(validWebp, makeMinimalPngBuffer());
    fs.writeFileSync(outsidePng, makeMinimalPngBuffer());
    fs.writeFileSync(siblingPng, makeMinimalPngBuffer());
    fs.writeFileSync(path.join(vctDir, "xss.svg"), "<svg></svg>", "utf8");

    assert.equal(resolveSafeMediaFile(workspace, "storyboard_stills/shot_1.png").contentType, "image/png");
    assert.equal(resolveSafeMediaFile(workspace, ".vct/qa_strip.webp").contentType, "image/webp");
    assert.equal(resolveSafeMediaFile(workspace, validPng).relativePath, "storyboard_stills/shot_1.png");

    for (const badPath of [
      "",
      "../outside/secret.png",
      "..\\outside\\secret.png",
      "storyboard_stills/../../outside/secret.png",
      outsidePng,
      siblingPng,
      "xss.svg",
      "storyboard.json",
      "storyboard_stills/shot_1.png\0.png"
    ]) {
      assert.throws(
        () => resolveSafeMediaFile(workspace, badPath),
        (err) => err instanceof MediaSecurityError && (err.statusCode === 400 || err.statusCode === 403),
        `Expected rejection for path: ${badPath}`
      );
    }

    assert.throws(
      () => resolveSafeMediaFile(workspace, "missing.png"),
      (err) => err instanceof MediaSecurityError && err.statusCode === 404
    );

    const escapeLink = path.join(vctDir, "escape_dir");
    let linkCreated = false;
    try {
      fs.symlinkSync(outsideDir, escapeLink, process.platform === "win32" ? "junction" : "dir");
      linkCreated = true;
    } catch {
      // OS policy prevents symlink/junction creation
    }
    if (linkCreated) {
      assert.throws(
        () => resolveSafeMediaFile(workspace, "escape_dir/secret.png"),
        (err) => err instanceof MediaSecurityError && err.statusCode === 403
      );
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("startStudioServer - standalone routes, error paths, and store cleanup on listen failure", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-http-"));
  const workspace = path.join(tmpRoot, "workspace");
  const vctDir = path.join(workspace, ".vct");
  const dbPath = path.join(tmpRoot, "vct.db");
  const origDbEnv = process.env.VCT_DB_PATH;
  let store = null;
  let serverHandle = null;
  let blocker = null;

  try {
    fs.mkdirSync(path.join(vctDir, "qa_frames"), { recursive: true });
    const pngBytes = makeMinimalPngBuffer();
    fs.writeFileSync(path.join(vctDir, "qa_frames", "qa_frame_1.png"), pngBytes);
    fs.writeFileSync(path.join(workspace, "outside.png"), pngBytes);

    store = new VctStore({ cwd: workspace, dbPath });
    let probeCalls = 0;
    let shouldFailDoctor = false;
    serverHandle = await startStudioServer({
      cwd: workspace,
      store,
      port: 0,
      lockWorkspace: false,
      forceStandalone: true,
      doctorRunner: async () => {
        probeCalls += 1;
        if (shouldFailDoctor) throw new Error("Simulated doctor failure");
        return createStubDoctorReport({ ffmpegOk: probeCalls > 1, blenderOk: false });
      }
    });

    assert.equal(serverHandle.mode, "standalone");
    assert.ok(serverHandle.port > 0);

    const htmlRes = await fetch(`${serverHandle.url}/`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get("x-content-type-options"), "nosniff");
    assert.ok(htmlRes.headers.get("content-security-policy")?.includes("script-src 'self'"));

    for (const staticPath of ["/styles.css", "/app.js", "/icon.svg", "/preload.js"]) {
      const res = await fetch(`${serverHandle.url}${staticPath}`);
      assert.equal(res.status, 200, `Expected 200 for ${staticPath}`);
    }

    const stateRes = await fetch(`${serverHandle.url}/api/state`);
    assert.equal(stateRes.status, 200);
    const stateJson = await stateRes.json();
    assert.equal(probeCalls, 1);
    assert.equal(stateJson._fullDoctorReport, undefined);
    assert.equal(stateJson.runtimeHealth.items.find((i) => i.id === "ffmpeg")?.ok, false);

    assert.equal((await fetch(`${serverHandle.url}/api/state`, { method: "POST" })).status, 405);
    assert.equal((await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(path.join(tmpRoot, "nope"))}`)).status, 400);
    assert.equal((await fetch(`${serverHandle.url}/api/doctor/refresh`, { method: "GET" })).status, 405);

    const badJsonRes = await fetch(`${serverHandle.url}/api/doctor/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{bad"
    });
    assert.equal(badJsonRes.status, 400);

    shouldFailDoctor = true;
    const doctorErrRes = await fetch(`${serverHandle.url}/api/doctor/refresh`, { method: "POST", body: "{}" });
    assert.equal(doctorErrRes.status, 500);
    const doctorErrJson = await doctorErrRes.json();
    assert.match(doctorErrJson.error, /Simulated doctor failure/);
    assert.equal((await fetch(`${serverHandle.url}/api/state`)).status, 200);

    shouldFailDoctor = false;
    const refreshRes = await fetch(`${serverHandle.url}/api/doctor/refresh`, { method: "POST", body: "{}" });
    assert.equal(refreshRes.status, 200);
    const refreshJson = await refreshRes.json();
    assert.equal(refreshJson.runtimeHealth.items.find((i) => i.id === "ffmpeg")?.ok, true);

    const okMediaRes = await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("qa_frames/qa_frame_1.png")}`);
    assert.equal(okMediaRes.status, 200);
    assert.deepEqual(Buffer.from(await okMediaRes.arrayBuffer()), pngBytes);
    assert.equal((await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("../outside.png")}`)).status, 403);
    assert.equal((await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("storyboard.json")}`)).status, 403);
    assert.equal((await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("qa_frames/missing.png")}`)).status, 404);

    // Verify ownsStore closes VctStore cleanly when listen() rejects (EADDRINUSE)
    blocker = http.createServer();
    await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    const occupiedPort = blocker.address().port;
    process.env.VCT_DB_PATH = path.join(tmpRoot, "owned-fail.db");
    await assert.rejects(
      () => startStudioServer({ cwd: workspace, port: occupiedPort, forceStandalone: true }),
      /EADDRINUSE/
    );
  } finally {
    if (blocker) await new Promise((resolve) => blocker.close(() => resolve()));
    if (serverHandle) await serverHandle.close();
    if (store) store.close();
    if (origDbEnv === undefined) delete process.env.VCT_DB_PATH;
    else process.env.VCT_DB_PATH = origDbEnv;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("startStudioServer - sidecar_sdk mode serves pages, token-protected POST, and preserves MediaSecurityError codes", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-sdk-"));
  const workspace = path.join(tmpRoot, "workspace");
  const vctDir = path.join(workspace, ".vct");
  const dbPath = path.join(tmpRoot, "vct.db");
  const sdkStubPath = path.join(REPO_ROOT, "tests", "helpers", "mock_sidecar_sdk.mjs");
  const envKeys = [
    "ANTIGRAVITY_SIDECAR_SDK_PATH",
    "ANTIGRAVITY_LS_ADDRESS",
    "ANTIGRAVITY_CSRF_TOKEN",
    "ANTIGRAVITY_SIDECAR_WEB_PORT",
    "ANTIGRAVITY_SIDECAR_UI_TOKEN"
  ];
  const savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  let store = null;
  let serverHandle = null;

  try {
    fs.mkdirSync(path.join(vctDir, "qa_frames"), { recursive: true });
    const pngBytes = makeMinimalPngBuffer();
    fs.writeFileSync(path.join(vctDir, "qa_frames", "qa_frame_1.png"), pngBytes);

    process.env.ANTIGRAVITY_SIDECAR_SDK_PATH = sdkStubPath;
    process.env.ANTIGRAVITY_LS_ADDRESS = "127.0.0.1:9999";
    process.env.ANTIGRAVITY_CSRF_TOKEN = "csrf-test";
    process.env.ANTIGRAVITY_SIDECAR_WEB_PORT = "0";
    process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN = "ui-secret";

    store = new VctStore({ cwd: workspace, dbPath });
    serverHandle = await startStudioServer({
      cwd: workspace,
      store,
      lockWorkspace: false,
      doctorRunner: async () => createStubDoctorReport({ ffmpegOk: true, blenderOk: true })
    });

    assert.equal(serverHandle.mode, "sidecar");
    const pageRes = await fetch(`${serverHandle.url}/`);
    assert.equal(pageRes.status, 200);
    assert.ok(pageRes.headers.get("content-security-policy")?.includes("script-src 'self'"));

    assert.equal((await fetch(`${serverHandle.url}/api/state`)).status, 200);
    const badWsState = await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(path.join(tmpRoot, "missing"))}`);
    assert.equal(badWsState.status, 400);

    const unauthDoctor = await fetch(`${serverHandle.url}/api/doctor/refresh`, { method: "POST", body: "{}" });
    assert.equal(unauthDoctor.status, 401);

    const okDoctor = await fetch(`${serverHandle.url}/api/doctor/refresh`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Sidecar-Token": "ui-secret" },
      body: "{}"
    });
    assert.equal(okDoctor.status, 200);

    const badWsDoctor = await fetch(
      `${serverHandle.url}/api/doctor/refresh?workspace=${encodeURIComponent(path.join(tmpRoot, "missing"))}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Sidecar-Token": "ui-secret" },
        body: "{}"
      }
    );
    assert.equal(badWsDoctor.status, 400);

    const mediaRes = await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("qa_frames/qa_frame_1.png")}`);
    assert.equal(mediaRes.status, 200);
    assert.deepEqual(Buffer.from(await mediaRes.arrayBuffer()), pngBytes);
    assert.equal((await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("../outside.png")}`)).status, 403);
  } finally {
    if (serverHandle) await serverHandle.close();
    if (store) store.close();
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
