import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "../lib/doctor.js";
import { resolveVideoPaths } from "../lib/library-paths.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";
import { MediaSecurityError, collectStudioState, parseByteRangeHeader, resolveSafeMediaFile } from "../lib/studio-state.js";
import { startStudioServer } from "../sidecars/studio/server.mjs";
import { REPO_ROOT, createStubDoctorReport, makeIsolatedEnv, makeMinimalPngBuffer } from "./helpers/studio_test_helpers.js";

test("sidecar manifest, static UI assets, line limits, and zero-innerHTML/cssText checks", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "sidecar.json"), "utf8"));
  assert.equal(manifest.command, "node");
  assert.deepEqual(manifest.args, ["server.mjs"]);
  assert.equal(manifest.has_web_ui, true);
  assert.equal(manifest.ui_config?.views?.[0]?.entrypoint, "SIDECAR_UI_ENTRYPOINT_AUX_PANE");
  assert.equal(manifest.ui_config?.views?.[0]?.path, "/");

  const filesToCheck = [
    ["lib", "studio-media.js"], ["lib", "studio-script.js"], ["lib", "studio-state.js"],
    ["lib", "studio-brand-actions.js"], ["lib", "studio-events.js"],
    ["sidecars", "studio", "server.mjs"], ["sidecars", "studio", "handlers.mjs"],
    ["sidecars", "studio", "index.html"], ["sidecars", "studio", "styles.css"],
    ["sidecars", "studio", "brand-styles.css"], ["sidecars", "studio", "brand-preview.js"],
    ["sidecars", "studio", "brand-theme-panel.js"], ["sidecars", "studio", "brand-editorial-panel.js"],
    ["sidecars", "studio", "brand-configurator.js"], ["sidecars", "studio", "media-loader.js"],
    ["sidecars", "studio", "media-review-view.js"], ["sidecars", "studio", "monitor-view.js"],
    ["sidecars", "studio", "lightbox.js"], ["sidecars", "studio", "sections.js"],
    ["sidecars", "studio", "overview-view.js"], ["sidecars", "studio", "jobs-view.js"],
    ["sidecars", "studio", "script-view.js"], ["sidecars", "studio", "app.js"]
  ].map((parts) => path.join(REPO_ROOT, ...parts));

  for (const filePath of filesToCheck) {
    const content = fs.readFileSync(filePath, "utf8");
    const lineCount = content.split(/\r?\n/).length;
    assert.ok(lineCount < 500, `Expected ${path.basename(filePath)} (${lineCount} lines) to be < 500 lines`);
    if (filePath.endsWith(".js") || filePath.endsWith(".mjs") || filePath.endsWith(".html")) {
      assert.equal(/\.innerHTML\s*=/.test(content), false, `Forbidden innerHTML assignment in ${path.basename(filePath)}`);
      assert.equal(/\.style\.cssText\s*=/.test(content), false, `Forbidden style.cssText assignment in ${path.basename(filePath)}`);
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
  const env = makeIsolatedEnv(tmpRoot);
  let store = null;

  try {
    const vp = resolveVideoPaths(workspace);
    for (const sub of ["storyboard_stills", "qa_frames", "qa", "renders"]) {
      fs.mkdirSync(path.join(vp.videoDir, sub), { recursive: true });
    }
    fs.mkdirSync(path.join(vctDir, "beat_sync"), { recursive: true });
    fs.mkdirSync(path.join(workspace, "renders"), { recursive: true });

    store = new VctStore({ cwd: workspace, dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
    const report = createStubDoctorReport({ ffmpegOk: true, blenderOk: false });
    store.setRuntimeCache(DOCTOR_CACHE_KEY, summarizeDoctorReport(report), { ttlMs: DOCTOR_CACHE_TTL_MS });

    const v2Profile = resolveBundleProfile("shorts-vertical");
    v2Profile.name = "Creator Dark";
    store.saveProfile(workspace, v2Profile, { writeFiles: true });

    store.addLearnedRule({ scope: "project", worktree: workspace, category: "pacing", timestampRef: "0:23", ruleText: "Center title text at 0:23" });
    store.addLearnedRule({ scope: "global", worktree: workspace, category: "audio", ruleText: "Normalize dialogue to -16 LUFS" });

    fs.writeFileSync(vp.storyboardPath, JSON.stringify({
      updatedAt: "2026-12-05T10:00:00.000Z", totalDurationSec: 8,
      shots: [
        { index: 1, title: "Hook", durationSec: 3, kind: "talking-head", notes: "Tight crop" },
        { index: "[1(a+)+", title: "Metachar", durationSec: 5, kind: "screen-share", notes: "Safe regex" }
      ]
    }), "utf8");
    fs.writeFileSync(path.join(vp.videoDir, "storyboard_stills", "shot_1.png"), makeMinimalPngBuffer());
    fs.writeFileSync(path.join(vp.videoDir, "storyboard_contact_sheet.png"), makeMinimalPngBuffer());
    fs.writeFileSync(path.join(vctDir, "beat_sync", "intro_beat_sync.json"),
      JSON.stringify({ inputPath: "intro.wav", bpm: 124, beatCount: 32, onsetCount: 48, durationSec: 15.5, fps: 60 }), "utf8");
    fs.writeFileSync(path.join(vp.qaFramesDir, "qa_frame_1.png"), makeMinimalPngBuffer());
    fs.writeFileSync(path.join(vp.videoDir, "qa", "summary.json"), JSON.stringify({ passed: true, notes: "Clean mix" }), "utf8");
    fs.writeFileSync(path.join(vp.rendersDir, "main_smoke.mp4"), "mp4-ok", "utf8");
    fs.writeFileSync(path.join(workspace, "renders", "outside_vct.mp4"), "mp4-outside-vct", "utf8");
    const externalRenderPath = path.join(tmpRoot, "external_render.mp4");
    fs.writeFileSync(externalRenderPath, "mp4-external", "utf8");

    const smokeRel = `${vp.relativeVideoDir}/renders/main_smoke.mp4`;
    const missingRel = `${vp.relativeVideoDir}/renders/missing_smoke.mp4`;
    for (const job of [
      { tool: "vct_render", engine: "hyperframes", status: "ok", outputPath: smokeRel, durationMs: 1420, metadata: { isSmokeTest: true, previewSeconds: 7, resolution: "1920x1080", fps: 60 } },
      { tool: "vct_render", engine: "ffmpeg", status: "error", outputPath: missingRel, durationMs: 210, metadata: { isSmokeTest: true, previewSeconds: 2, error: "ffmpeg exited with code 1" } },
      { tool: "vct_render", engine: "ffmpeg", status: "ok", outputPath: "renders/outside_vct.mp4", durationMs: 900, metadata: { isSmokeTest: false } },
      { tool: "vct_render", engine: "ffmpeg", status: "ok", outputPath: externalRenderPath, durationMs: 850, metadata: { isSmokeTest: false } },
      { tool: "vct_qa", engine: "ffmpeg", status: "ok", inputPath: smokeRel, durationMs: 320, metadata: { warnings: [], audioVolume: { meanDb: -16.2, maxDb: -1.4 }, frameCount: 1 } }
    ]) {
      store.recordJob({ sessionId: "s1", worktree: workspace, ...job });
    }

    let doctorCalls = 0;
    const state = await collectStudioState({
      store, cwd: workspace, env,
      doctorRunner: async () => { doctorCalls += 1; return report; }
    });

    assert.equal(doctorCalls, 0);
    assert.equal(state.runtimeHealth.cached, true);
    assert.equal(state.runtimeHealth.items.find((i) => i.id === "ffmpeg")?.ok, true);
    assert.equal(state.runtimeHealth.items.find((i) => i.id === "blender")?.ok, false);
    assert.ok(state.runtimeHealth.items.find((i) => i.id === "blender")?.installCommand.toLowerCase().includes("blender"));

    assert.equal(state.brandSystem.configured, true);
    assert.equal(state.brandSystem.schemaVersion, 2);
    assert.equal(state.brandSystem.activeBundle, "shorts-vertical");
    assert.equal(state.brandSystem.profile.schemaVersion, 2);
    assert.equal(state.learnedRules.totalCount, 2);
    assert.equal(state.storyboard.shotCount, 2);
    assert.ok(state.storyboard.shots[0].mediaUrl.includes("shot_1.png"));
    assert.equal(state.storyboard.shots[1].mediaUrl, null);
    assert.equal(state.storyboard.contactSheets.length, 1);
    assert.equal(state.beatSync.items[0].bpm, 124);
    assert.equal(state.qa.images.length, 1);
    assert.equal(state.qa.reports.length, 1);
    assert.equal(state.qa.latestJob.passed, true);
    assert.equal(state.jobs.rendersCount, 4);
    assert.equal(state.jobs.smokeCount, 2);
    const byOut = new Map(state.jobs.items.map((j) => [j.outputPath, j]));
    for (const [key, relPath, mediaPrefix, isVideo, errMsg] of [
      [smokeRel, smokeRel, `/api/media?path=${encodeURIComponent(`${vp.relativeToVctDir}/renders/main_smoke.mp4`)}`, true, null],
      [missingRel, missingRel, null, false, "ffmpeg exited with code 1"],
      ["renders/outside_vct.mp4", "renders/outside_vct.mp4", "/api/media?path=renders%2Foutside_vct.mp4", true, null],
      [path.basename(externalRenderPath), path.basename(externalRenderPath), null, false, null]
    ]) {
      const job = byOut.get(key);
      assert.equal(job.outputRelativePath, relPath);
      if (mediaPrefix) assert.match(job.outputMediaUrl, /&v=\d+-\d+$/);
      assert.equal(job.outputMediaUrl, mediaPrefix ? `${mediaPrefix}&v=${Math.trunc(job.mtimeMs)}-${Math.trunc(job.sizeBytes)}` : null);
      assert.equal(job.outputIsVideo, isVideo);
      assert.equal(job.errorMessage, errMsg);
    }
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
    fs.mkdirSync(path.join(vctDir, "renders"), { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });
    fs.mkdirSync(siblingVct, { recursive: true });

    const validPng = path.join(vctDir, "storyboard_stills", "shot_1.png");
    const validWebp = path.join(vctDir, "qa_strip.webp");
    const validMp4 = path.join(vctDir, "renders", "clip.mp4");
    const validWebm = path.join(vctDir, "renders", "clip.webm");
    const validMov = path.join(vctDir, "renders", "clip.mov");
    const validGif = path.join(vctDir, "renders", "anim.gif");
    const outsidePng = path.join(outsideDir, "secret.png");
    const outsideMp4 = path.join(outsideDir, "secret.mp4");
    const siblingPng = path.join(siblingVct, "sneaky.png");
    const siblingMp4 = path.join(siblingVct, "sneaky.mp4");
    const rootRenderDir = path.join(workspace, "renders");
    fs.mkdirSync(rootRenderDir, { recursive: true });
    const rootRenderMp4 = path.join(rootRenderDir, "final_out.mp4");
    for (const imgPath of [validPng, validWebp, validGif, outsidePng, siblingPng]) fs.writeFileSync(imgPath, makeMinimalPngBuffer());
    for (const vidPath of [validMp4, validWebm, validMov, rootRenderMp4, outsideMp4, siblingMp4]) fs.writeFileSync(vidPath, "video-bytes", "utf8");
    fs.writeFileSync(path.join(vctDir, "xss.svg"), "<svg></svg>", "utf8");

    for (const [reqPath, expectedType, expectedVideo, expectedRel, expectedInVct] of [
      ["storyboard_stills/shot_1.png", "image/png", false, "storyboard_stills/shot_1.png", true],
      [".vct/qa_strip.webp", "image/webp", false, "qa_strip.webp", true],
      ["renders/clip.mp4", "video/mp4", true, "renders/clip.mp4", true],
      [".vct/renders/clip.webm", "video/webm", true, "renders/clip.webm", true],
      ["renders/clip.mov", "video/quicktime", true, "renders/clip.mov", true],
      ["renders/anim.gif", "image/gif", false, "renders/anim.gif", true],
      ["renders/final_out.mp4", "video/mp4", true, "renders/final_out.mp4", false],
      ["./renders/final_out.mp4", "video/mp4", true, "renders/final_out.mp4", false],
      [rootRenderMp4, "video/mp4", true, "renders/final_out.mp4", false],
      [validPng, "image/png", false, "storyboard_stills/shot_1.png", true],
      [validMp4, "video/mp4", true, "renders/clip.mp4", true]
    ]) {
      const resolved = resolveSafeMediaFile(workspace, reqPath);
      assert.equal(resolved.contentType, expectedType);
      assert.equal(resolved.isVideo, expectedVideo);
      assert.equal(resolved.relativePath, expectedRel);
      assert.equal(resolved.inVctDir, expectedInVct);
    }

    for (const badPath of [
      "", "../outside/secret.png", "..\\outside\\secret.png", "storyboard_stills/../../outside/secret.png",
      "../outside/secret.mp4", "..\\outside\\secret.mp4", "renders/../../outside/secret.mp4",
      outsidePng, outsideMp4, siblingPng, siblingMp4,
      "xss.svg", "storyboard.json", "storyboard_stills/shot_1.png\0.png", "renders/clip.mp4\0.mp4"
    ]) {
      assert.throws(
        () => resolveSafeMediaFile(workspace, badPath),
        (err) => err instanceof MediaSecurityError && (err.statusCode === 400 || err.statusCode === 403),
        `Expected rejection for path: ${badPath}`
      );
    }

    for (const missingPath of ["missing.png", "renders/missing.mp4"]) {
      assert.throws(() => resolveSafeMediaFile(workspace, missingPath), (err) => err instanceof MediaSecurityError && err.statusCode === 404);
    }

    const escapeLink = path.join(vctDir, "escape_dir");
    const rootEscapeLink = path.join(workspace, "root_escape");
    let linkCreated = false;
    try {
      fs.symlinkSync(outsideDir, escapeLink, process.platform === "win32" ? "junction" : "dir");
      fs.symlinkSync(outsideDir, rootEscapeLink, process.platform === "win32" ? "junction" : "dir");
      linkCreated = true;
    } catch (err) {
      // Unprivileged Windows environments may forbid symlink/junction creation (EPERM)
      assert.ok(err && (err.code === "EPERM" || err.code === "EACCES"));
    }
    if (linkCreated) {
      for (const linkEscape of ["escape_dir/secret.png", "escape_dir/secret.mp4", "root_escape/secret.mp4"]) {
        assert.throws(() => resolveSafeMediaFile(workspace, linkEscape), (err) => err instanceof MediaSecurityError && err.statusCode === 403);
      }
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("parseByteRangeHeader - handles full, bounded, open-ended, suffix, and unsatisfiable ranges", () => {
  for (const [header, totalSize, expected] of [
    [undefined, 10, { kind: "full" }], ["", 10, { kind: "full" }],
    ["bytes=0-3", 10, { kind: "partial", start: 0, end: 3 }],
    ["bytes=6-", 10, { kind: "partial", start: 6, end: 9 }],
    ["bytes=-4", 10, { kind: "partial", start: 6, end: 9 }],
    ["bytes=-50", 10, { kind: "partial", start: 0, end: 9 }],
    ["bytes=2-50", 10, { kind: "partial", start: 2, end: 9 }],
    ["bytes=0-1", 0, { kind: "unsatisfiable" }], ["items=0-3", 10, { kind: "unsatisfiable" }],
    ["bytes=0-1,3-4", 10, { kind: "unsatisfiable" }], ["bytes=-", 10, { kind: "unsatisfiable" }],
    ["bytes=-0", 10, { kind: "unsatisfiable" }], ["bytes=10-", 10, { kind: "unsatisfiable" }],
    ["bytes=5-2", 10, { kind: "unsatisfiable" }]
  ]) {
    assert.deepEqual(parseByteRangeHeader(header, totalSize), expected);
  }
  assert.deepEqual(
    parseByteRangeHeader("bytes=0-", 5 * 1024 * 1024, { maxOpenRangeBytes: 2 * 1024 * 1024 }),
    { kind: "partial", start: 0, end: 2 * 1024 * 1024 - 1 }
  );
  assert.deepEqual(
    parseByteRangeHeader("bytes=4000000-", 5 * 1024 * 1024, { maxOpenRangeBytes: 2 * 1024 * 1024 }),
    { kind: "partial", start: 4000000, end: 5 * 1024 * 1024 - 1 }
  );
});

test("startStudioServer - standalone routes, error paths, and store cleanup on listen failure", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-http-"));
  const workspace = path.join(tmpRoot, "workspace");
  const vctDir = path.join(workspace, ".vct");
  const dbPath = path.join(tmpRoot, "vct.db");
  const env = makeIsolatedEnv(tmpRoot);
  let store = null;
  let serverHandle = null;
  let blocker = null;

  const vp = resolveVideoPaths(workspace);
  try {
    fs.mkdirSync(vp.qaFramesDir, { recursive: true });
    fs.mkdirSync(vp.rendersDir, { recursive: true });
    const pngBytes = makeMinimalPngBuffer();
    const mp4Bytes = Buffer.from("0123456789abcdef");
    fs.writeFileSync(path.join(vp.qaFramesDir, "qa_frame_1.png"), pngBytes);
    fs.writeFileSync(path.join(vp.rendersDir, "clip.mp4"), mp4Bytes);
    fs.writeFileSync(path.join(workspace, "outside.png"), pngBytes);

    store = new VctStore({ cwd: workspace, dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
    let probeCalls = 0;
    let shouldFailDoctor = false;
    serverHandle = await startStudioServer({
      cwd: workspace, store, port: 0, lockWorkspace: false, forceStandalone: true, env,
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
    const htmlCsp = htmlRes.headers.get("content-security-policy");
    assert.ok(htmlCsp.includes("script-src 'self'") && htmlCsp.includes("media-src 'self'"));
    assert.ok(htmlCsp.includes("style-src 'self'"));
    assert.equal(htmlCsp.includes("'unsafe-inline'"), false, "Studio HTML CSP must forbid 'unsafe-inline'");

    for (const [staticPath, expectedMime] of [
      ["/styles.css", "text/css"], ["/brand-styles.css", "text/css"],
      ["/brand-preview.js", "application/javascript"], ["/brand-theme-panel.js", "application/javascript"],
      ["/brand-editorial-panel.js", "application/javascript"], ["/brand-configurator.js", "application/javascript"],
      ["/overview-view.js", "application/javascript"], ["/jobs-view.js", "application/javascript"],
      ["/script-view.js", "application/javascript"], ["/app.js", "application/javascript"],
      ["/icon.svg", "image/svg+xml"], ["/preload.js", "application/javascript"]
    ]) {
      const res = await fetch(`${serverHandle.url}${staticPath}`);
      assert.equal(res.status, 200, `Expected 200 for ${staticPath}`);
      assert.ok(res.headers.get("content-type").startsWith(expectedMime), `Expected ${expectedMime} for ${staticPath}`);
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

    for (const badBody of ["{bad", "[]", "\"hello\"", "42", "null"]) {
      const res = await fetch(`${serverHandle.url}/api/doctor/refresh`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: badBody
      });
      assert.equal(res.status, 400, `Expected 400 for body: ${badBody}`);
    }

    shouldFailDoctor = true;
    const doctorErrRes = await fetch(`${serverHandle.url}/api/doctor/refresh`, { method: "POST", body: "{}" });
    assert.equal(doctorErrRes.status, 500);
    assert.match((await doctorErrRes.json()).error, /Simulated doctor failure/);
    assert.equal((await fetch(`${serverHandle.url}/api/state`)).status, 200);

    shouldFailDoctor = false;
    const refreshRes = await fetch(`${serverHandle.url}/api/doctor/refresh`, { method: "POST", body: "{}" });
    assert.equal(refreshRes.status, 200);
    assert.equal((await refreshRes.json()).runtimeHealth.items.find((i) => i.id === "ffmpeg")?.ok, true);

    const okMediaRes = await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent(`${vp.relativeToVctDir}/qa_frames/qa_frame_1.png`)}`);
    assert.equal(okMediaRes.status, 200);
    assert.equal(okMediaRes.headers.get("accept-ranges"), "bytes");
    assert.deepEqual(Buffer.from(await okMediaRes.arrayBuffer()), pngBytes);

    const mediaMp4Url = `${serverHandle.url}/api/media?path=${encodeURIComponent(`${vp.relativeToVctDir}/renders/clip.mp4`)}`;
    const fullMp4 = await fetch(mediaMp4Url);
    assert.equal(fullMp4.status, 200);
    assert.equal(fullMp4.headers.get("accept-ranges"), "bytes");
    assert.equal(fullMp4.headers.get("vary"), "Range");
    assert.equal(fullMp4.headers.get("cache-control"), "no-store");
    assert.equal(fullMp4.headers.get("content-type"), "video/mp4");
    assert.deepEqual(Buffer.from(await fullMp4.arrayBuffer()), mp4Bytes);

    fs.writeFileSync(path.join(vp.rendersDir, "large.mp4"), Buffer.alloc(3 * 1024 * 1024, 0x41));
    const bigRangeRes = await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent(`${vp.relativeToVctDir}/renders/large.mp4`)}&v=123-3145728`, {
      headers: { Range: "bytes=0-" }
    });
    assert.equal(bigRangeRes.status, 206);
    assert.equal(bigRangeRes.headers.get("content-range"), `bytes 0-${2 * 1024 * 1024 - 1}/${3 * 1024 * 1024}`);
    assert.equal((await bigRangeRes.arrayBuffer()).byteLength, 2 * 1024 * 1024);

    const queryRangeRes = await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent(`${vp.relativeToVctDir}/renders/large.mp4`)}&v=123-3145728&range=${encodeURIComponent("bytes=0-1023")}`);
    assert.equal(queryRangeRes.status, 206);
    assert.equal(queryRangeRes.headers.get("cache-control"), "private, max-age=300");
    assert.equal((await queryRangeRes.arrayBuffer()).byteLength, 1024);

    const headFull = await fetch(mediaMp4Url, { method: "HEAD" });
    assert.equal(headFull.status, 200);
    assert.equal(headFull.headers.get("content-length"), "16");
    assert.equal((await headFull.arrayBuffer()).byteLength, 0);

    for (const [rangeHdr, expectedRange, expectedBody] of [
      ["bytes=2-5", "bytes 2-5/16", "2345"],
      ["bytes=-4", "bytes 12-15/16", "cdef"],
      ["bytes=10-", "bytes 10-15/16", "abcdef"]
    ]) {
      const part = await fetch(mediaMp4Url, { headers: { Range: rangeHdr } });
      assert.equal(part.status, 206);
      assert.equal(part.headers.get("content-range"), expectedRange);
      assert.equal(await part.text(), expectedBody);
    }

    const unsatGet = await fetch(mediaMp4Url, { headers: { Range: "bytes=99-120" } });
    assert.equal(unsatGet.status, 416);
    assert.equal(unsatGet.headers.get("content-range"), "bytes */16");
    assert.equal((await unsatGet.json()).error, "Range Not Satisfiable");

    assert.equal((await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("../outside.png")}`)).status, 403);
    assert.equal((await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("storyboard.json")}`)).status, 403);
    assert.equal((await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("qa_frames/missing.png")}`)).status, 404);

    blocker = http.createServer();
    await new Promise((resolve) => blocker.listen(0, "127.0.0.1", resolve));
    const occupiedPort = blocker.address().port;
    const failEnv = { ...env, VCT_DB_PATH: path.join(tmpRoot, "owned-fail.db") };
    await assert.rejects(
      () => startStudioServer({ cwd: workspace, port: occupiedPort, forceStandalone: true, env: failEnv }),
      /EADDRINUSE/
    );
  } finally {
    if (blocker) await new Promise((resolve) => blocker.close(() => resolve()));
    if (serverHandle) await serverHandle.close();
    if (store) store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("startStudioServer - sidecar_sdk mode serves pages, enforces token 401 and method 405, and preserves security codes", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-sdk-"));
  const workspace = path.join(tmpRoot, "workspace");
  const vctDir = path.join(workspace, ".vct");
  const dbPath = path.join(tmpRoot, "vct.db");
  const sdkStubPath = path.join(REPO_ROOT, "tests", "helpers", "mock_sidecar_sdk.mjs");
  const envKeys = ["ANTIGRAVITY_SIDECAR_SDK_PATH", "ANTIGRAVITY_LS_ADDRESS", "ANTIGRAVITY_CSRF_TOKEN", "ANTIGRAVITY_SIDECAR_WEB_PORT", "ANTIGRAVITY_SIDECAR_UI_TOKEN"];
  const savedEnv = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));
  let store = null;
  let serverHandle = null;

  const vp = resolveVideoPaths(workspace);
  try {
    fs.mkdirSync(vp.qaFramesDir, { recursive: true });
    const pngBytes = makeMinimalPngBuffer();
    fs.writeFileSync(path.join(vp.qaFramesDir, "qa_frame_1.png"), pngBytes);

    process.env.ANTIGRAVITY_SIDECAR_SDK_PATH = sdkStubPath;
    process.env.ANTIGRAVITY_LS_ADDRESS = "127.0.0.1:9999";
    process.env.ANTIGRAVITY_CSRF_TOKEN = "csrf-test";
    process.env.ANTIGRAVITY_SIDECAR_WEB_PORT = "0";
    process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN = "ui-secret";

    const isoEnv = { ...process.env, ...makeIsolatedEnv(tmpRoot) };
    store = new VctStore({ cwd: workspace, dbPath, globalDbPath: isoEnv.VCT_GLOBAL_DB_PATH, env: isoEnv });
    serverHandle = await startStudioServer({
      cwd: workspace, store, lockWorkspace: false, env: isoEnv,
      doctorRunner: async () => createStubDoctorReport({ ffmpegOk: true, blenderOk: true })
    });

    assert.equal(serverHandle.mode, "sidecar");
    const pageRes = await fetch(`${serverHandle.url}/`);
    assert.equal(pageRes.status, 200);
    const pageCsp = pageRes.headers.get("content-security-policy");
    assert.ok(pageCsp.includes("script-src 'self'") && pageCsp.includes("media-src 'self'"));

    assert.equal((await fetch(`${serverHandle.url}/api/state`)).status, 200);
    assert.equal((await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(path.join(tmpRoot, "missing"))}`)).status, 400);

    // Token enforcement (401) across POST, SSE, fonts CSS, and voice audition routes
    assert.equal((await fetch(`${serverHandle.url}/api/doctor/refresh`, { method: "POST", body: "{}" })).status, 401);
    assert.equal((await fetch(`${serverHandle.url}/api/events`)).status, 401);
    assert.equal((await fetch(`${serverHandle.url}/api/fonts/css`)).status, 401);
    assert.equal((await fetch(`${serverHandle.url}/api/voices/audition?voiceId=engineer-dry`)).status, 401);

    // Method enforcement (405) on raw GET endpoints
    assert.equal((await fetch(`${serverHandle.url}/api/fonts/css`, { method: "POST", headers: { "X-Sidecar-Token": "ui-secret" } })).status, 405);
    assert.equal((await fetch(`${serverHandle.url}/api/voices/audition?voiceId=engineer-dry`, { method: "POST", headers: { "X-Sidecar-Token": "ui-secret" } })).status, 405);

    const okDoctor = await fetch(`${serverHandle.url}/api/doctor/refresh`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Sidecar-Token": "ui-secret" }, body: "{}"
    });
    assert.equal(okDoctor.status, 200);

    const badWsDoctor = await fetch(`${serverHandle.url}/api/doctor/refresh?workspace=${encodeURIComponent(path.join(tmpRoot, "missing"))}`, {
      method: "POST", headers: { "Content-Type": "application/json", "X-Sidecar-Token": "ui-secret" }, body: "{}"
    });
    assert.equal(badWsDoctor.status, 400);

    const mediaRes = await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent(`${vp.relativeToVctDir}/qa_frames/qa_frame_1.png`)}`, {
      headers: { "X-Sidecar-Token": "ui-secret" }
    });
    assert.equal(mediaRes.status, 200);
    assert.deepEqual(Buffer.from(await mediaRes.arrayBuffer()), pngBytes);
    assert.equal((await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("../outside.png")}`, {
      headers: { "X-Sidecar-Token": "ui-secret" }
    })).status, 403);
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
