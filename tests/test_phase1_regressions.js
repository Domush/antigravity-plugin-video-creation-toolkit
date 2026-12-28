import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { validateAudioMasterParams, buildAudioMasterFilter } from "../lib/audio-master.js";
import { hasRenderMasteringOptions, resolveEffectiveRenderPlan } from "../lib/render-preflight-master.js";
import { createExtraTools } from "../lib/tools-extras.js";
import { createPipelineTools } from "../lib/tools-pipeline.js";
import { runVctQa, patchStoryboardShot } from "../lib/tools-storyboard-qa.js";
import { syncLibraryFromDisk } from "../lib/library-sync.js";
import { WORKSPACE_SCHEMA_VERSION, resolveSeriesPaths, resolveVideoPaths, resolveWorkspaceLibraryPaths, writeFileAtomic } from "../lib/library-paths.js";
import { getSeriesRow, getVideoRow } from "../lib/store-library.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";
import { makeIsolatedEnv } from "./helpers/studio_test_helpers.js";

async function removeDirWithRetry(dirPath, { maxAttempts = 20, delayMs = 100 } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try { fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); return; }
    catch (err) {
      if (!["EPERM", "EBUSY", "ENOTEMPTY"].includes(err?.code) || attempt === maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

async function waitForProcessExit(pid, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try { process.kill(pid, 0); } catch { return; }
    await new Promise((r) => setTimeout(r, 50));
  }
}

function withTempWorkspace(prefix, fn) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const workspace = path.join(tmpRoot, "workspace");
  fs.mkdirSync(workspace, { recursive: true });
  const env = makeIsolatedEnv(tmpRoot);
  const store = new VctStore({ cwd: workspace, dbPath: path.join(workspace, ".vct", "vct.db"), globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
  store.saveProfile(workspace, resolveBundleProfile("creator"));
  return Promise.resolve().then(() => fn({ tmpRoot, workspace, env, store })).finally(async () => {
    try {
      for (const job of (typeof store.listJobs === "function" ? store.listJobs(workspace, { limit: 50 }) : [])) {
        if (job?.status === "running" && Number.isInteger(job.pid) && job.pid > 0) try { process.kill(job.pid); } catch {}
        if (Number.isInteger(job?.pid) && job.pid > 0) await waitForProcessExit(job.pid, 4000);
      }
    } finally { if (typeof store.close === "function") store.close(); }
    await removeDirWithRetry(tmpRoot);
  });
}

function writeSeriesJson(workspace, dirName, overrides = {}) {
  const sp = resolveSeriesPaths(workspace, dirName);
  const now = new Date().toISOString();
  fs.mkdirSync(sp.videosDir, { recursive: true });
  writeFileAtomic(sp.seriesJsonPath, JSON.stringify({ schemaVersion: WORKSPACE_SCHEMA_VERSION, id: dirName, name: dirName, extends: null, status: "active", profileOverrides: {}, createdAt: now, updatedAt: now, ...overrides }, null, 2) + "\n");
  return sp;
}

function writeVideoJson(workspace, seriesId, dirName, overrides = {}) {
  const vp = resolveVideoPaths(workspace, seriesId, dirName);
  const now = new Date().toISOString();
  fs.mkdirSync(vp.videoDir, { recursive: true });
  writeFileAtomic(vp.videoJsonPath, JSON.stringify({ schemaVersion: WORKSPACE_SCHEMA_VERSION, id: dirName, seriesId, title: dirName, status: "draft", sourceMediaRefs: [], profileOverrides: {}, createdAt: now, updatedAt: now, ...overrides }, null, 2) + "\n");
  return vp;
}

// DEF-01: Render audio mastering rebuilds effective plan and passes WAV
test("DEF-01: hasRenderMasteringOptions detects musicPath, sfxCues, bgmGainDb, targetLufs", () => {
  assert.equal(hasRenderMasteringOptions(), false);
  assert.equal(hasRenderMasteringOptions({ musicPath: "   ", sfxCues: [] }), false);
  assert.equal(hasRenderMasteringOptions({ musicPath: "music.wav" }), true);
  assert.equal(hasRenderMasteringOptions({ sfxCues: [{ path: "pop.wav", atSec: 0.5 }] }), true);
  assert.equal(hasRenderMasteringOptions({ bgmGainDb: -18 }), true);
  assert.equal(hasRenderMasteringOptions({ targetLufs: -16 }), true);
});

test("DEF-01: resolveEffectiveRenderPlan rebuilds plan with audioMaster.outputPath and rejects embeddedAudio", async () => {
  await withTempWorkspace("vct-def01-plan-", async ({ workspace }) => {
    const entryPath = path.join(workspace, "in.mp4");
    const masterPath = path.join(workspace, "voiceover_master.wav");
    fs.writeFileSync(entryPath, "mp4");
    fs.writeFileSync(masterPath, "wav");
    const initialPlan = { command: "ffmpeg", args: ["-i", "voiceover.wav"] };
    const planOpts = { engine: "ffmpeg", cwd: workspace, entry: entryPath, outPath: path.join(workspace, "out.mp4"), resolution: "1920x1080", fps: 30 };

    const rebuilt = resolveEffectiveRenderPlan({
      plan: initialPlan, audioMaster: { outputPath: masterPath }, embedded: { embeddedAudio: false }, planOpts, planCaptionsPath: null
    });
    assert.equal(rebuilt.command, "ffmpeg");
    assert.ok(rebuilt.args.includes(masterPath), `expected mastered WAV in args: ${rebuilt.args.join(" ")}`);
    assert.ok(!rebuilt.args.includes("voiceover.wav"));

    assert.throws(
      () => resolveEffectiveRenderPlan({
        plan: initialPlan, audioMaster: { outputPath: masterPath }, embedded: { embeddedAudio: true }, planOpts, planCaptionsPath: null
      }),
      /cannot be combined with a composition that embeds its own audio/
    );
  });
});

test("DEF-01: vct_render passes mastered voiceover_master.wav into FFmpeg render execution", async () => {
  await withTempWorkspace("vct-def01-", async ({ workspace, store }) => {
    const inputPath = path.join(workspace, "source.mp4");
    const voicePath = path.join(workspace, "voiceover.wav");
    const musicPath = path.join(workspace, "music.wav");
    const outputPath = path.join(workspace, "out.mp4");
    fs.writeFileSync(inputPath, "fake-mp4");
    fs.writeFileSync(voicePath, "fake-wav");
    fs.writeFileSync(musicPath, "fake-music");

    const ffmpegCalls = [];
    const tools = createPipelineTools({
      store,
      getCwd: () => workspace,
      getSessionId: () => "sess-def01",
      doctorRunner: async () => ({
        runtimes: { ffmpeg: { ok: true }, ffprobe: { ok: true } }
      }),
      pythonRunner: async () => ({ ok: true, stdout: "{}" }),
      binaryRunner: async (cmd, args) => {
        ffmpegCalls.push({ cmd, args: [...args] });
        if (args.includes("-f") && args.includes("null")) {
          return { exitCode: 0, stdout: "", stderr: JSON.stringify({ input_i: "-16.0", input_tp: "-2.0", input_lra: "5.0", input_thresh: "-26.0", target_offset: "0.0" }) };
        }
        const outArg = args[args.length - 1];
        if (typeof outArg === "string" && outArg !== "-" && !outArg.startsWith("-")) {
          fs.mkdirSync(path.dirname(outArg), { recursive: true });
          fs.writeFileSync(outArg, "mocked-output");
        }
        return { exitCode: 0, stdout: "", stderr: "" };
      },
      pythonResolver: async () => "python"
    });

    const res = await tools.vct_render({
      engine: "ffmpeg", entry: inputPath, audioPath: voicePath, musicPath, outPath: outputPath,
      resolution: "1280x720", previewSeconds: 5, skipPreflight: true
    });

    assert.equal(res.audioMaster?.outputPath?.endsWith("voiceover_master.wav"), true);
    const renderCall = ffmpegCalls.find((c) => c.args.includes(outputPath));
    assert.ok(renderCall, "expected an FFmpeg render call targeting outputPath");
    assert.ok(
      renderCall.args.some((a) => typeof a === "string" && a.endsWith("voiceover_master.wav")),
      `expected voiceover_master.wav in render args: ${renderCall.args.join(" ")}`
    );
    assert.ok(!renderCall.args.includes(voicePath), "unmastered voiceover.wav must not be passed to FFmpeg render");
  });
});

// DEF-02: Path containment on vct_audio (master/generate_sfx) and vct_storyboard (thumbnail_score) outputs
test("DEF-02: rejects traversal and out-of-workspace output paths", async () => {
  await withTempWorkspace("vct-def02-", async ({ tmpRoot, workspace, store }) => {
    const outsideDir = path.join(tmpRoot, "outside");
    fs.mkdirSync(outsideDir, { recursive: true });
    const voicePath = path.join(workspace, "voice.wav");
    const videoPath = path.join(workspace, "clip.mp4");
    fs.writeFileSync(voicePath, "wav");
    fs.writeFileSync(videoPath, "mp4");

    const tools = createExtraTools({
      store,
      getCwd: () => workspace,
      getSessionId: () => "sess-def02",
      binaryRunner: async () => ({ exitCode: 0, stdout: "", stderr: "" })
    });

    await assert.rejects(() => tools.handleAudioMix({ action: "generate_sfx", outDir: "../escape" }), /escape|outside|project/i);
    await assert.rejects(() => tools.handleAudioMix({ action: "generate_sfx", outDir: outsideDir }), /escape|outside|project/i);
    await assert.rejects(() => tools.handleAudioMix({ action: "master", voicePath, outputPath: "../escape.wav" }), /escape|outside|project/i);
    await assert.rejects(() => tools.handleAudioMix({ action: "master", voicePath, outputPath: path.join(outsideDir, "m.wav") }), /escape|outside|project/i);
    await assert.rejects(() => tools.handleThumbnail({ action: "score", videoPath, outPath: "../escape.jpg" }), /escape|outside|project/i);
    await assert.rejects(() => tools.handleThumbnail({ action: "score", videoPath, outPath: path.join(outsideDir, "t.jpg") }), /escape|outside|project/i);
  });
});

// DEF-03: Strict audio mastering parameter validation
test("DEF-03: validateAudioMasterParams and buildAudioMasterFilter reject invalid inputs", async () => {
  const badCases = [
    { bgmGainDb: "bad" },
    { targetLufs: Number.NaN },
    { targetLufs: 5 },
    { lra: 0 },
    { maxTruePeakDb: 1 },
    { fadeOutStartSec: -1 },
    { fadeOutDurationSec: 0 },
    { sampleRate: 44100.5 },
    { voicePolish: "yes" },
    { twoPassLoudnorm: 1 },
    { sfxCues: [{ atSec: 0.5 }], requireCuePath: true },
    { sfxCues: [{ path: "pop.wav", atSec: -1 }], requireCuePath: true },
    { sfxCues: [{ path: "pop.wav", atSec: 0.5, gainDb: Number.NaN }], requireCuePath: true }
  ];
  for (const params of badCases) {
    assert.throws(() => validateAudioMasterParams(params), TypeError, `expected TypeError for ${JSON.stringify(params)}`);
  }
  assert.throws(() => buildAudioMasterFilter({ bgmGainDb: "bad" }), TypeError);
  assert.throws(() => buildAudioMasterFilter({ sfxCues: [{ path: "a.wav", atSec: -1 }] }), TypeError);

  await withTempWorkspace("vct-def03-", async ({ workspace, store }) => {
    const voicePath = path.join(workspace, "voice.wav");
    fs.writeFileSync(voicePath, "wav");
    const tools = createExtraTools({
      store,
      getCwd: () => workspace,
      getSessionId: () => "sess-def03",
      binaryRunner: async () => ({ exitCode: 0, stdout: "", stderr: "" })
    });
    await assert.rejects(() => tools.handleAudioMix({ action: "master", voicePath, targetLufs: 5 }), TypeError);
    await assert.rejects(() => tools.handleAudioMix({ action: "master", voicePath, lra: 0 }), TypeError);
    await assert.rejects(() => tools.handleAudioMix({ action: "master", voicePath, sfxCues: [{ atSec: 1 }] }), TypeError);
  });
});

// DEF-04: vct_qa parameter validation
test("DEF-04: vct_qa rejects invalid resolution, LUFS, and duration bounds", async () => {
  await withTempWorkspace("vct-def04-", async ({ workspace, store }) => {
    const videoPath = path.join(workspace, "render.mp4");
    fs.writeFileSync(videoPath, "mp4");
    const badQa = [
      { expectedResolution: "bad" }, { expectedResolution: "63x64" }, { targetLufs: "loud" },
      { lufsTolerance: -1 }, { maxTruePeakDb: Number.NaN }, { minDurationSec: 0 },
      { maxDurationSec: -2 }, { minDurationSec: 10, maxDurationSec: 5 }
    ];
    for (const opts of badQa) {
      await assert.rejects(
        () => runVctQa({ store, cwd: workspace, sessionId: "sess-def04", videoPath, binaryRunner: async () => ({ exitCode: 0, stdout: "", stderr: "" }), ...opts }),
        /invalid|must be|resolution|duration|lufs|finite/i
      );
    }
  });
});

// DEF-05: syncLibraryFromDisk non-slug dirs + cross-series pointer guard
test("DEF-05: syncLibraryFromDisk isolates non-slug dirs and rejects cross-series pointer", async () => {
  await withTempWorkspace("vct-def05-", async ({ workspace, store }) => {
    const ws = resolveWorkspaceLibraryPaths(workspace);
    writeSeriesJson(workspace, "series-a");
    writeSeriesJson(workspace, "series-b");
    writeVideoJson(workspace, "series-a", "vid-a");
    writeVideoJson(workspace, "series-b", "vid-b");
    fs.mkdirSync(path.join(ws.seriesRootDir, "backup_old"), { recursive: true });
    fs.mkdirSync(path.join(resolveSeriesPaths(workspace, "series-a").videosDir, "TempDir"), { recursive: true });

    // Corrupted cross-series active pointer
    writeFileAtomic(ws.workspacePath, JSON.stringify({
      schemaVersion: WORKSPACE_SCHEMA_VERSION,
      activeSeriesId: "series-a",
      activeVideoId: "vid-b",
      updatedAt: new Date().toISOString()
    }, null, 2) + "\n");

    const res = syncLibraryFromDisk(store, workspace);
    assert.ok(getSeriesRow(store.db, workspace, "series-a"));
    assert.ok(getSeriesRow(store.db, workspace, "series-b"));
    assert.ok(getVideoRow(store.db, workspace, "vid-a"));
    assert.ok(getVideoRow(store.db, workspace, "vid-b"));

    assert.ok(res.errors.some((e) => e.kind === "series" && e.path.includes("backup_old")));
    assert.ok(res.errors.some((e) => e.kind === "video" && e.path.includes("TempDir")));

    const ptrErr = res.errors.find((e) => e.kind === "pointer");
    assert.ok(ptrErr, "expected pointer error for cross-series active pointer");
    assert.equal(typeof ptrErr.path, "string", `expected ptrErr.path to be a string, got ${typeof ptrErr.path}`);
    assert.ok(ptrErr.path.length > 0, "expected non-empty ptrErr.path");

    const proj = store.db.prepare("SELECT active_series_id, active_video_id FROM projects WHERE worktree = ?").get(workspace);
    assert.ok(!(proj?.active_series_id === "series-a" && proj?.active_video_id === "vid-b"), "corrupted pointer must not be written");
  });
});

// Advisory: patchStoryboardShot rejects empty id / shotId
test("Advisory: patchStoryboardShot throws TypeError for empty/whitespace id or shotId", async () => {
  await withTempWorkspace("vct-shot-guard-", async ({ workspace, store }) => {
    for (const patch of [{ id: "   " }, { shotId: "" }]) {
      assert.throws(
        () => patchStoryboardShot({
          store, cwd: workspace, sessionId: "sess-shot", index: 1, patch,
          normalizeShots: (s) => s, renderStoryboardMarkdown: () => ""
        }),
        TypeError
      );
    }
  });
});
