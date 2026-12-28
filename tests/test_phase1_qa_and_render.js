import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  computeScriptStaleness,
  patchStoryboardShot,
  runVctQa
} from "../lib/tools-storyboard-qa.js";
import {
  applyRenderAudioMastering,
  runRenderPreflightAndStaleness,
  validateRenderExtraInputs
} from "../lib/render-preflight-master.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";
import { makeIsolatedEnv } from "./helpers/studio_test_helpers.js";

async function removeDirWithRetry(dirPath, { maxAttempts = 20, delayMs = 100 } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      return;
    } catch (err) {
      const retryable = err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "ENOTEMPTY";
      if (!retryable || attempt === maxAttempts) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

function withTempWorkspace(prefix, fn) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const workspace = path.join(tmpRoot, "workspace");
  fs.mkdirSync(workspace, { recursive: true });
  const env = makeIsolatedEnv(tmpRoot);
  const store = new VctStore({
    cwd: workspace,
    dbPath: path.join(workspace, ".vct", "vct.db"),
    globalDbPath: env.VCT_GLOBAL_DB_PATH,
    env
  });
  store.saveProfile(workspace, resolveBundleProfile("creator"));
  return Promise.resolve()
    .then(() => fn({ tmpRoot, workspace, env, store }))
    .finally(async () => {
      try {
        const jobs = typeof store.listJobs === "function" ? store.listJobs(workspace, { limit: 50 }) : [];
        for (const job of jobs) {
          if (job?.status === "running" && Number.isInteger(job.pid) && job.pid > 0) {
            try { process.kill(job.pid); } catch { /* already exited */ }
          }
          if (Number.isInteger(job?.pid) && job.pid > 0) {
            await waitForProcessExit(job.pid, 4000);
          }
        }
      } finally {
        if (typeof store.close === "function") {
          store.close();
        }
      }
      await removeDirWithRetry(tmpRoot);
    });
}

async function waitForProcessExit(pid, timeoutMs = 4000) {
  if (!Number.isInteger(pid) || pid <= 0) return;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0);
    } catch {
      return;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
}

async function waitForJobTerminal(store, jobId, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = store.getJob(jobId);
    if (job && job.status !== "running") {
      await waitForProcessExit(job.pid);
      return job;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  const job = store.getJob(jobId);
  if (job?.pid) {
    try { process.kill(job.pid); } catch { /* exited */ }
    await waitForProcessExit(job.pid, 2000);
  }
  throw new Error(`Timed out waiting for async job #${jobId}`);
}

function makeFakeQaRunner({
  width = 1920,
  height = 1080,
  duration = 10,
  fps = "30/1",
  hasAudio = true,
  measuredI = "-14.1",
  measuredTp = "-1.5",
  measuredLra = "6.2"
} = {}) {
  const calls = [];
  const binaryRunner = async (bin, args) => {
    calls.push({ bin, args });
    if (args.includes("-show_streams")) {
      const streams = [
        { codec_type: "video", codec_name: "h264", width, height, avg_frame_rate: fps, color_space: "bt709" }
      ];
      if (hasAudio) {
        streams.push({ codec_type: "audio", codec_name: "aac", sample_rate: "48000" });
      }
      return {
        stdout: JSON.stringify({ format: { duration: String(duration) }, streams }),
        stderr: ""
      };
    }
    if (args.some((a) => String(a).includes("loudnorm="))) {
      const stats = {
        input_i: measuredI,
        input_tp: measuredTp,
        input_lra: measuredLra,
        input_thresh: "-24.5",
        target_offset: "0.1"
      };
      return { stdout: "", stderr: JSON.stringify(stats) };
    }
    const outFile = args[args.length - 1];
    if (typeof outFile === "string" && outFile.endsWith(".png")) {
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, Buffer.from("89504e470d0a1a0a", "hex"));
    }
    return { stdout: "", stderr: "" };
  };
  return { binaryRunner, calls };
}

test("computeScriptStaleness and patchStoryboardShot verify staleness and patch guards", async () => {
  await withTempWorkspace("vct-p1-sb-", async ({ workspace, store }) => {
    const scriptPath = path.join(workspace, "script.json");
    const sbPath = path.join(workspace, "storyboard.json");

    assert.equal(computeScriptStaleness(scriptPath, sbPath).stale, false);
    fs.writeFileSync(scriptPath, "{}");
    assert.equal(computeScriptStaleness(scriptPath, sbPath).stale, true);

    fs.writeFileSync(sbPath, "{}");
    const tOld = new Date("2026-01-01T00:00:00Z");
    const tNew = new Date("2026-01-02T00:00:00Z");
    fs.utimesSync(scriptPath, tNew, tNew);
    fs.utimesSync(sbPath, tOld, tOld);
    assert.equal(computeScriptStaleness(scriptPath, sbPath).stale, true);

    fs.utimesSync(scriptPath, tOld, tOld);
    fs.utimesSync(sbPath, tNew, tNew);
    assert.equal(computeScriptStaleness(scriptPath, sbPath).stale, false);

    const normalizeShots = (shots) => shots.map((s, i) => ({
      shotId: s.shotId || s.id || `shot_${i + 1}`,
      id: s.id || s.shotId || `shot_${i + 1}`,
      segmentId: s.segmentId || null,
      title: s.title || `Shot ${i + 1}`,
      durationSec: Number(s.durationSec) || 2,
      kind: s.kind || "clip",
      notes: s.notes || ""
    }));
    const renderStoryboardMarkdown = (sb) => `# ${sb.shots.length} shots\n`;

    const videoDir = path.join(workspace, ".vct", "series", "default", "videos", "default");
    fs.mkdirSync(videoDir, { recursive: true });
    const realSbPath = path.join(videoDir, "storyboard.json");

    await assert.rejects(
      async () => patchStoryboardShot({ store, cwd: workspace, sessionId: "s", index: 1, patch: { title: "X" }, normalizeShots, renderStoryboardMarkdown }),
      /No storyboard\.json found/
    );

    fs.writeFileSync(realSbPath, JSON.stringify({
      shots: [
        { shotId: "sh_1", id: "id_1", segmentId: "seg_1", title: "One", durationSec: 2, kind: "title" },
        { shotId: "sh_2", id: "id_2", segmentId: "seg_2", title: "Two", durationSec: 3, kind: "clip" }
      ]
    }));

    assert.equal(patchStoryboardShot({ store, cwd: workspace, sessionId: "s", shotId: "sh_1", patch: { title: "ByShotId" }, normalizeShots, renderStoryboardMarkdown }).shot.title, "ByShotId");
    assert.equal(patchStoryboardShot({ store, cwd: workspace, sessionId: "s", id: "id_2", patch: { durationSec: 4 }, normalizeShots, renderStoryboardMarkdown }).shot.durationSec, 4);
    assert.equal(patchStoryboardShot({ store, cwd: workspace, sessionId: "s", shotId: "seg_1", patch: { notes: "SegMatch" }, normalizeShots, renderStoryboardMarkdown }).shot.notes, "SegMatch");
    assert.equal(patchStoryboardShot({ store, cwd: workspace, sessionId: "s", index: 2, patch: { title: "ByIndex" }, normalizeShots, renderStoryboardMarkdown }).shot.title, "ByIndex");

    assert.throws(() => patchStoryboardShot({ store, cwd: workspace, sessionId: "s", shotId: "missing", patch: { title: "X" }, normalizeShots, renderStoryboardMarkdown }), /not found/);
    assert.throws(() => patchStoryboardShot({ store, cwd: workspace, sessionId: "s", index: 0, patch: { title: "X" }, normalizeShots, renderStoryboardMarkdown }), TypeError);
    assert.throws(() => patchStoryboardShot({ store, cwd: workspace, sessionId: "s", index: -1, patch: { title: "X" }, normalizeShots, renderStoryboardMarkdown }), TypeError);
    assert.throws(() => patchStoryboardShot({ store, cwd: workspace, sessionId: "s", index: 9, patch: { title: "X" }, normalizeShots, renderStoryboardMarkdown }), TypeError);
    assert.throws(() => patchStoryboardShot({ store, cwd: workspace, sessionId: "s", index: 1, patch: { hackedField: true }, normalizeShots, renderStoryboardMarkdown }), /Unsupported storyboard shot patch field/);
    assert.throws(() => patchStoryboardShot({ store, cwd: workspace, sessionId: "s", index: 1, patch: {}, normalizeShots, renderStoryboardMarkdown }), TypeError);
  });
});

test("runVctQa handles preflight, loudnorm pass/fail, missing audio, validation, and async enqueue", async () => {
  await withTempWorkspace("vct-p1-qa-", async ({ workspace, store }) => {
    const videoPath = path.join(workspace, "final.mp4");
    fs.writeFileSync(videoPath, Buffer.alloc(64));
    const videoDir = path.join(workspace, ".vct", "series", "default", "videos", "default");
    fs.mkdirSync(videoDir, { recursive: true });
    fs.writeFileSync(path.join(videoDir, "storyboard.json"), JSON.stringify({ shots: [{ id: "s1", durationSec: 10 }] }));

    const pf = await runVctQa({ store, cwd: workspace, sessionId: "qa-s", mode: "preflight", binaryRunner: async () => ({ stdout: "", stderr: "" }) });
    assert.equal(pf.mode, "preflight");
    assert.deepEqual(pf.framePaths, []);
    assert.equal(Array.isArray(pf.errors), true);

    const passRunner = makeFakeQaRunner({ measuredI: "-14.0", measuredTp: "-1.5" });
    const passRes = await runVctQa({
      store, cwd: workspace, sessionId: "qa-s", videoPath, sampleCount: 2,
      mode: "full", includePreflight: true, expectedResolution: "1920x1080", targetLufs: -14,
      binaryRunner: passRunner.binaryRunner
    });
    assert.equal(passRes.framePaths.length, 2);
    assert.equal(passRes.loudness.integratedLufs, -14.0);
    assert.equal(passRes.loudness.truePeakDb, -1.5);
    assert.equal(passRes.errors.length, 0);

    const failLufs = await runVctQa({
      store, cwd: workspace, sessionId: "qa-s", videoPath, sampleCount: 0,
      mode: "full", expectedResolution: "1920x1080", targetLufs: -14,
      binaryRunner: makeFakeQaRunner({ measuredI: "-20.5", measuredTp: "-0.2" }).binaryRunner
    });
    assert.equal(failLufs.passed, false);
    assert.ok(failLufs.errors.some((e) => e.includes("Integrated loudness")));
    assert.ok(failLufs.errors.some((e) => e.includes("True peak")));

    const noAudio = await runVctQa({
      store, cwd: workspace, sessionId: "qa-s", videoPath, sampleCount: 0,
      mode: "full", requireAudio: true,
      binaryRunner: makeFakeQaRunner({ hasAudio: false }).binaryRunner
    });
    assert.equal(noAudio.passed, false);
    assert.ok(noAudio.errors.some((e) => e.includes("No audio stream")));

    await assert.rejects(() => runVctQa({ store, cwd: workspace, sessionId: "qa-s", mode: "bad", binaryRunner: passRunner.binaryRunner }), TypeError);
    await assert.rejects(() => runVctQa({ store, cwd: workspace, sessionId: "qa-s", mode: "full", includePreflight: "yes", binaryRunner: passRunner.binaryRunner }), TypeError);
    await assert.rejects(() => runVctQa({ store, cwd: workspace, sessionId: "qa-s", mode: "full", sampleCount: -1, videoPath, binaryRunner: passRunner.binaryRunner }), TypeError);

    const queued = await runVctQa({ store, cwd: workspace, sessionId: "qa-s", mode: "preflight", async: true, binaryRunner: passRunner.binaryRunner });
    assert.equal(queued.async, true);
    assert.equal(queued.pollTool, "vct_system");
    assert.equal(Number.isInteger(queued.jobId), true);
    assert.equal(store.getJob(queued.jobId)?.tool, "vct_qa");
    await waitForJobTerminal(store, queued.jobId);
  });
});

test("render-preflight-master validates options, skips or blocks preflight, warns on staleness, and guards mastering", async () => {
  await withTempWorkspace("vct-p1-rpm-", async ({ workspace, store }) => {
    store.ensureLibraryInitialized(workspace);
    assert.throws(() => validateRenderExtraInputs({ skipPreflight: "no" }), TypeError);
    assert.throws(() => validateRenderExtraInputs({ musicPath: 123 }), TypeError);
    assert.throws(() => validateRenderExtraInputs({ sfxCues: "bad" }), TypeError);
    assert.throws(() => validateRenderExtraInputs({ bgmGainDb: Number.NaN }), TypeError);
    assert.throws(() => validateRenderExtraInputs({ targetLufs: -61 }), TypeError);
    assert.throws(() => validateRenderExtraInputs({ targetLufs: 0.5 }), TypeError);
    assert.doesNotThrow(() => validateRenderExtraInputs({ bgmGainDb: -16, targetLufs: -14, sfxCues: [] }));

    const scriptPath = path.join(workspace, "script.json");
    const sbPath = path.join(workspace, "storyboard.json");
    fs.writeFileSync(scriptPath, "{}");
    fs.writeFileSync(sbPath, JSON.stringify({ shots: [{ id: "s1", durationSec: 2 }] }));
    const tOld = new Date("2026-01-01T00:00:00Z");
    const tNew = new Date("2026-01-02T00:00:00Z");
    fs.utimesSync(sbPath, tOld, tOld);
    fs.utimesSync(scriptPath, tNew, tNew);

    const skipped = runRenderPreflightAndStaleness({
      cwd: workspace, seriesId: "default", videoId: "default", entry: "missing.html",
      storyboardPath: sbPath, scriptPath, hasStoryboard: true, audioPath: null, skipPreflight: true
    });
    assert.equal(skipped.preflight, null);
    assert.equal(skipped.storyboardStaleness.stale, true);
    assert.ok(skipped.warnings.some((w) => w.includes("Storyboard may be stale")));

    assert.throws(
      () => runRenderPreflightAndStaleness({
        cwd: workspace, seriesId: "default", videoId: "default", entry: "missing.html",
        storyboardPath: sbPath, scriptPath, hasStoryboard: true, audioPath: null, skipPreflight: false
      }),
      /Preflight blocked vct_render/
    );

    const noop = await applyRenderAudioMastering({ cwd: workspace, voiceoverDir: workspace, voiceover: { audioPath: "v.wav" } });
    assert.equal(noop.audioMaster, null);
    assert.deepEqual(noop.voiceover, { audioPath: "v.wav" });

    await assert.rejects(
      () => applyRenderAudioMastering({ cwd: workspace, voiceoverDir: workspace, voiceover: null, bgmGainDb: -12 }),
      /require a voiceover or audioPath/
    );
  });
});
