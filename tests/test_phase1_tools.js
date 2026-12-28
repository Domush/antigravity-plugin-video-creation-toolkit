import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createExtraTools } from "../lib/tools-extras.js";
import { handleVoiceLibraryAction } from "../lib/tools-voiceover-voices.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { TACTILE_SFX_NAMES, generateTactileSfxPack } from "../lib/sfx-synth.js";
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
  env.VCT_VOICES_DIR = path.join(tmpRoot, "voices");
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

function writeMinimalWav(filePath, durationSec = 0.25, sampleRate = 48000) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const numSamples = Math.max(1, Math.round(durationSec * sampleRate));
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataBytes, 40);
  fs.writeFileSync(filePath, buf);
  return filePath;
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

test("handleAudioMix generate_sfx creates WAV pack for defaults and subsets and rejects invalid inputs", async () => {
  await withTempWorkspace("vct-p1-sfx-", async ({ workspace, store }) => {
    const extras = createExtraTools({
      store,
      getCwd: () => workspace,
      getSessionId: () => "sfx-sess",
      binaryRunner: async () => ({ stdout: "", stderr: "" })
    });

    const full = await extras.handleAudioMix({ action: "generate_sfx", outDir: "assets/sfx_all" });
    assert.equal(full.action, "generate_sfx");
    assert.equal(full.files.length, TACTILE_SFX_NAMES.length);
    for (const f of full.files) {
      const stat = fs.statSync(f.path);
      assert.ok(stat.size > 44, `Expected PCM data in ${f.path}`);
      const hdr = fs.readFileSync(f.path).subarray(0, 4).toString("ascii");
      assert.equal(hdr, "RIFF");
    }

    const subset = await extras.handleAudioMix({
      action: "generate_sfx",
      outDir: "assets/sfx_sub",
      names: ["ui_snap_in", "node_ping"]
    });
    assert.equal(subset.files.length, 2);
    assert.deepEqual(subset.files.map((f) => f.name), ["ui_snap_in", "node_ping"]);

    await assert.rejects(() => extras.handleAudioMix({ action: "bad_op" }), /Unsupported vct_audio mix action/);
    await assert.rejects(() => extras.handleAudioMix({ action: "generate_sfx", names: [] }), TypeError);
    await assert.rejects(() => extras.handleAudioMix({ action: "generate_sfx", names: [""] }), TypeError);
    await assert.rejects(() => extras.handleAudioMix({ action: "generate_sfx", names: "ui_snap_in" }), TypeError);
    await assert.rejects(() => extras.handleAudioMix({ action: "generate_sfx", async: "yes" }), TypeError);
    assert.throws(() => generateTactileSfxPack("", ["ui_snap_in"]), TypeError);
    assert.throws(() => generateTactileSfxPack(path.join(workspace, "bad"), ["nonexistent_cue"]), /Unknown tactile SFX cue/);

    const queued = await extras.handleAudioMix({
      action: "generate_sfx",
      outDir: "assets/sfx_async",
      names: ["node_ping"],
      async: true
    });
    assert.equal(queued.async, true);
    assert.equal(queued.pollTool, "vct_system");
    assert.equal(queued.status, "running");
    assert.equal(Number.isInteger(queued.jobId), true);
    assert.equal(store.getJob(queued.jobId)?.tool, "vct_audio");
    await waitForJobTerminal(store, queued.jobId);
  });
});

test("handleAudioMix master validates args, invokes binaryRunner, and supports async enqueue", async () => {
  await withTempWorkspace("vct-p1-master-", async ({ workspace, store }) => {
    const voicePath = writeMinimalWav(path.join(workspace, "voice.wav"), 0.5);
    const called = [];
    const extras = createExtraTools({
      store,
      getCwd: () => workspace,
      getSessionId: () => "master-sess",
      binaryRunner: async (bin, args) => {
        called.push({ bin, args });
        if (args.includes("-f") && args[args.indexOf("-f") + 1] === "null") {
          return {
            stdout: "",
            stderr: JSON.stringify({
              input_i: "-18.0",
              input_tp: "-3.2",
              input_lra: "5.5",
              input_thresh: "-28.0",
              target_offset: "0.2"
            })
          };
        }
        const out = args[args.length - 1];
        writeMinimalWav(out, 0.5);
        return { stdout: "", stderr: "" };
      }
    });

    await assert.rejects(() => extras.handleAudioMix({ action: "master" }), TypeError);
    await assert.rejects(() => extras.handleAudioMix({ action: "master", voicePath: "   " }), TypeError);
    await assert.rejects(
      () => extras.handleAudioMix({ action: "master", voicePath, sfxCues: "bad" }),
      TypeError
    );

    const mixed = await extras.handleAudioMix({
      action: "master",
      voicePath,
      outputPath: "out/master.wav",
      targetLufs: -14
    });
    assert.equal(mixed.action, "master");
    assert.equal(mixed.outputPath, path.join(workspace, "out", "master.wav"));
    assert.equal(mixed.hasMusic, false);
    assert.equal(mixed.sfxCount, 0);
    assert.ok(called.length >= 2, "Expected two-pass loudnorm invocations");

    const queued = await extras.handleAudioMix({
      action: "master",
      voicePath,
      outputPath: "out/master_async.wav",
      async: true
    });
    assert.equal(queued.async, true);
    assert.equal(queued.pollTool, "vct_system");
    assert.equal(Number.isInteger(queued.jobId), true);
    assert.equal(store.getJob(queued.jobId)?.tool, "vct_audio");
    await waitForJobTerminal(store, queued.jobId);
  });
});

test("handleThumbnail validates inputs and supports async enqueue", async () => {
  await withTempWorkspace("vct-p1-thumb-", async ({ workspace, store }) => {
    const videoPath = path.join(workspace, "clip.mp4");
    fs.writeFileSync(videoPath, Buffer.alloc(64));
    const extras = createExtraTools({
      store,
      getCwd: () => workspace,
      getSessionId: () => "thumb-sess",
      binaryRunner: async () => ({ stdout: "", stderr: "" })
    });

    await assert.rejects(() => extras.handleThumbnail({ action: "crop", videoPath }), /Unsupported vct_storyboard thumbnail action/);
    await assert.rejects(() => extras.handleThumbnail({ action: "score" }), TypeError);
    await assert.rejects(() => extras.handleThumbnail({ action: "score", videoPath, sampleCount: 2 }), TypeError);
    await assert.rejects(() => extras.handleThumbnail({ action: "score", videoPath, sampleCount: 21 }), TypeError);
    await assert.rejects(() => extras.handleThumbnail({ action: "score", videoPath, sampleCount: 4.5 }), TypeError);
    await assert.rejects(() => extras.handleThumbnail({ action: "score", videoPath, async: 1 }), TypeError);

    const queued = await extras.handleThumbnail({
      action: "score",
      videoPath,
      sampleCount: 4,
      async: true
    });
    assert.equal(queued.async, true);
    assert.equal(queued.pollTool, "vct_system");
    assert.equal(queued.status, "running");
    assert.equal(Number.isInteger(queued.jobId), true);
    assert.equal(store.getJob(queued.jobId)?.tool, "vct_storyboard");
    await waitForJobTerminal(store, queued.jobId);
  });
});

test("handleTimeline handles resolve, align_words, caption_chunks, boundaries, and errors", async () => {
  await withTempWorkspace("vct-p1-timeline-", async ({ workspace, store }) => {
    const extras = createExtraTools({
      store,
      getCwd: () => workspace,
      getSessionId: () => "tl-sess",
      binaryRunner: async () => ({ stdout: "", stderr: "" })
    });

    const resolved = await extras.handleTimeline({
      action: "resolve",
      storyboard: { shots: [{ id: "s1", title: "Hook", durationSec: 2.5, kind: "title" }] },
      fps: 30
    });
    assert.equal(resolved.action, "resolve");
    assert.equal(resolved.fps, 30);
    assert.equal(resolved.shots.length, 1);
    assert.equal(resolved.shots[0].startSec, 0);
    assert.equal(resolved.shots[0].speechEndSec, 2.5);
    assert.equal(resolved.shots[0].endSec, 2.75);
    assert.equal(resolved.shots[0].durationSec, 2.75);
    assert.equal(resolved.shots[0].startFrame, 0);
    assert.equal(resolved.shots[0].endFrame, 83);
    assert.equal(resolved.totalFrames, 83);

    const aligned = await extras.handleTimeline({
      action: "align_words",
      displayText: "Hello bright world",
      segmentWords: [
        { word: "hello", start: 0.1, end: 0.4 },
        { word: "bright", start: 0.4, end: 0.7 },
        { word: "world", start: 0.7, end: 1.0 }
      ],
      segStartSec: 0,
      segEndSec: 1.2
    });
    assert.equal(aligned.action, "align_words");
    assert.equal(aligned.wordCount, 3);
    assert.deepEqual(aligned.words.map((w) => w.word), ["Hello", "bright", "world"]);

    const emptyChunks = await extras.handleTimeline({ action: "caption_chunks", words: [] });
    assert.equal(emptyChunks.chunkCount, 0);
    assert.deepEqual(emptyChunks.chunks, []);

    const chunks = await extras.handleTimeline({
      action: "caption_chunks",
      words: [
        { word: "Alpha", start: 0, end: 0.3 },
        { word: "Beta", start: 0.3, end: 0.6 },
        { word: "Gamma", start: 0.6, end: 0.9 },
        { word: "Delta", start: 0.9, end: 1.2 }
      ],
      maxWordsPerGroup: 2,
      highlightWords: ["Beta"]
    });
    assert.equal(chunks.chunkCount, 2);
    assert.equal(chunks.chunks[0].words.length, 2);

    await assert.rejects(() => extras.handleTimeline({ action: "bogus" }), /Unsupported vct_script timeline action/);
    await assert.rejects(() => extras.handleTimeline({ action: "align_words", displayText: 123, segStartSec: 0, segEndSec: 1 }), TypeError);
    await assert.rejects(() => extras.handleTimeline({ action: "align_words", displayText: "hi", segmentWords: "bad", segStartSec: 0, segEndSec: 1 }), TypeError);
    await assert.rejects(() => extras.handleTimeline({ action: "align_words", displayText: "hi", segStartSec: -1, segEndSec: 1 }), TypeError);
    await assert.rejects(() => extras.handleTimeline({ action: "align_words", displayText: "hi", segStartSec: 2, segEndSec: 1 }), TypeError);
    await assert.rejects(() => extras.handleTimeline({ action: "caption_chunks", words: "not-array" }), TypeError);
  });
});

test("handleVoiceLibraryAction covers voice_list, voice_get, voice_save, voice_audition and negative paths", async () => {
  await withTempWorkspace("vct-p1-voices-", async ({ workspace, env, store }) => {
    const listed = await handleVoiceLibraryAction({ action: "voice_list", cwd: workspace, env, store });
    assert.equal(listed.action, "voice_list");
    assert.equal(listed.count, listed.voices.length);

    await assert.rejects(() => handleVoiceLibraryAction({ action: "voice_get", args: { action: "voice_get" }, cwd: workspace, env, store }), TypeError);
    await assert.rejects(() => handleVoiceLibraryAction({ action: "voice_get", args: { action: "voice_get", id: "   " }, cwd: workspace, env, store }), TypeError);
    const missing = await handleVoiceLibraryAction({ action: "voice_get", args: { action: "voice_get", id: "no-such-voice" }, cwd: workspace, env, store });
    assert.deepEqual(missing, { action: "voice_get", id: "no-such-voice", exists: false, voice: null });

    await assert.rejects(
      () => handleVoiceLibraryAction({ action: "voice_save", args: { action: "voice_save", id: "v1", referenceText: "Hello" }, cwd: workspace, env, store }),
      TypeError
    );
    await assert.rejects(
      () => handleVoiceLibraryAction({ action: "voice_save", args: { action: "voice_save", id: "v1", referenceAudio: "ref.wav" }, cwd: workspace, env, store }),
      TypeError
    );

    writeMinimalWav(path.join(workspace, "samples", "ref.wav"), 0.5);
    const saved = await handleVoiceLibraryAction({
      action: "voice_save",
      args: { action: "voice_save", id: "host-one", name: "Host One", referenceAudio: "samples/ref.wav", referenceText: "Clear broadcast sample." },
      cwd: workspace,
      env,
      store,
      sessionId: "v-sess"
    });
    assert.equal(saved.action, "voice_save");
    assert.equal(saved.voice.id, "host-one");
    assert.equal(saved.voice.ready, true);
    assert.equal(path.dirname(saved.voice.referenceAudio), path.join(env.VCT_VOICES_DIR, "host-one"));

    const fetched = await handleVoiceLibraryAction({
      action: "voice_get",
      args: { action: "voice_get", id: "host-one" },
      cwd: workspace,
      env,
      store
    });
    assert.equal(fetched.exists, true);
    assert.equal(fetched.voice.referenceText, "Clear broadcast sample.");

    await assert.rejects(
      () => handleVoiceLibraryAction({ action: "voice_audition", args: { action: "voice_audition", id: "" }, cwd: workspace, env, store, ttsDaemon: {} }),
      TypeError
    );
    await assert.rejects(
      () => handleVoiceLibraryAction({ action: "voice_audition", args: { action: "voice_audition", id: "host-one", lockAsReference: "yes" }, cwd: workspace, env, store, ttsDaemon: {} }),
      TypeError
    );
    await assert.rejects(
      () => handleVoiceLibraryAction({ action: "voice_audition", args: { action: "voice_audition", id: "host-one" }, cwd: workspace, env, store, ttsDaemon: {} }),
      TypeError
    );

    const audited = await handleVoiceLibraryAction({
      action: "voice_audition",
      args: { action: "voice_audition", id: "host-one", lockAsReference: true, text: "Audition line." },
      cwd: workspace,
      env,
      store,
      sessionId: "v-sess",
      ttsDaemon: {
        async synthesize({ outputPath }) {
          writeMinimalWav(outputPath, 0.3);
          return { durationSec: 0.3, sampleRate: 48000 };
        }
      }
    });
    assert.equal(audited.lockedAsReference, true);
    assert.equal(audited.durationSec, 0.3);
    assert.equal(await handleVoiceLibraryAction({ action: "unknown", cwd: workspace, env, store }), null);
  });
});
