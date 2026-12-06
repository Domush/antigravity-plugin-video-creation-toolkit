import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VctStore } from "../lib/store.js";
import { createTools } from "../lib/tools.js";
import { TOOL_DEFINITIONS } from "../lib/tool-schemas.js";
import { formatToolResultMarkdown } from "../lib/format.js";
import { buildVoiceoverConcatFilter, concatenateVoiceoverSegments, readWavInfo } from "../lib/media-audio.js";
import { buildPostRenderMuxArgs, resolveProjectVoiceover } from "../lib/render-voiceover.js";
import { handlePreToolUse } from "../hooks/pre-tool-use.js";

function writePcmWav(filePath, durationSec = 0.25, sampleRate = 24000) {
  const numSamples = Math.max(1, Math.round(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataSize, 40);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buf);
}

function createVoiceoverEnv(prefix, { whisperBehavior = "ok", binaryRunner = null } = {}) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const worktree = path.join(tmpRoot, "project");
  const dbPath = path.join(tmpRoot, "vct.db");
  fs.mkdirSync(worktree, { recursive: true });
  const store = new VctStore({ dbPath, cwd: worktree });

  const synthCalls = [];
  const binaryCalls = [];
  let stopCalls = 0;
  let running = true;

  const ttsDaemon = {
    async setupModels(opts) {
      return {
        ok: true,
        modelVariant: opts.modelVariant,
        runtime: opts.runtime,
        repoDir: opts.repoDir || "/mock/repo",
        modelDir: opts.cacheDir || "/mock/models"
      };
    },
    getStatus() {
      return { mode: "managed_http", running, pid: running ? 4321 : null, port: running ? 50123 : null, modelVariant: "0.6b", runtime: "onnx" };
    },
    async stopServer() {
      stopCalls += 1;
      const wasRunning = running;
      running = false;
      return { ok: true, stopped: wasRunning, pid: wasRunning ? 4321 : null };
    },
    async synthesize(opts) {
      synthCalls.push(opts);
      running = true;
      writePcmWav(opts.outputPath, 1.2, 24000);
      return { ok: true, outputPath: opts.outputPath, durationSec: 1.2, sampleRate: 24000, modelVariant: opts.modelVariant, runtime: opts.runtime };
    }
  };

  const tools = createTools({
    store,
    getCwd: () => worktree,
    getSessionId: () => "vo-test-session",
    ttsDaemon,
    doctorRunner: async () => ({
      runtimes: { node: { ok: true }, ffmpeg: { ok: true }, ffprobe: { ok: true }, python: { ok: true }, hyperframes: { ok: true } }
    }),
    binaryRunner:
      binaryRunner ||
      (async (command, args) => {
        binaryCalls.push({ command, args });
        const lastArg = args[args.length - 1];
        if (typeof lastArg === "string" && /\.(wav|mp4)$/i.test(lastArg)) {
          fs.mkdirSync(path.dirname(lastArg), { recursive: true });
          if (lastArg.endsWith(".wav")) {
            writePcmWav(lastArg, 2.5, 24000);
          } else {
            fs.writeFileSync(lastArg, "mock-mp4", "utf8");
          }
        }
        return { stdout: "", stderr: "" };
      }),
    pythonRunner: async (_scriptPath, args) => {
      if (whisperBehavior === "missing") {
        throw new Error("Neither 'faster-whisper' nor 'openai-whisper' is installed.");
      }
      const outDirIdx = args.indexOf("--out-dir");
      const outDir = outDirIdx !== -1 ? args[outDirIdx + 1] : path.join(worktree, ".vct", "transcripts", "voiceover");
      fs.mkdirSync(outDir, { recursive: true });
      const srtPath = path.join(outDir, "transcript.srt");
      const wordsPath = path.join(outDir, "words.json");
      fs.writeFileSync(srtPath, "1\n00:00:00,000 --> 00:00:01,200\nHello world\n", "utf8");
      fs.writeFileSync(wordsPath, JSON.stringify({ words: [{ word: "Hello", startSec: 0, endSec: 0.5 }] }), "utf8");
      return { ok: true, artifacts: { transcriptSrt: srtPath, wordsJson: wordsPath } };
    }
  });

  return {
    tmpRoot,
    worktree,
    store,
    tools,
    ttsDaemon,
    synthCalls,
    binaryCalls,
    getStopCalls: () => stopCalls,
    cleanup() {
      store.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  };
}

test("lib/media-audio.js - filter graph, real FFmpeg concat/LUFS normalization, and negative paths", async () => {
  const singleFilter = buildVoiceoverConcatFilter({
    segments: [{ audioPath: "a.wav", pauseAfterMs: 300 }],
    targetLufs: -16,
    sampleRate: 24000
  });
  assert.ok(singleFilter.includes("concat=n=1:v=0:a=1,loudnorm=I=-16:TP=-1.5:LRA=11[aout]"));

  const multiFilter = buildVoiceoverConcatFilter({
    segments: [{ audioPath: "a.wav", pauseAfterMs: 300 }, { audioPath: "b.wav", pauseAfterMs: 0 }],
    targetLufs: -14,
    sampleRate: 24000
  });
  assert.ok(multiFilter.includes("anullsrc=channel_layout=mono:sample_rate=24000,atrim=duration=0.300"));
  assert.ok(multiFilter.includes("concat=n=3:v=0:a=1,loudnorm=I=-14:TP=-1.5:LRA=11[aout]"));

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-audio-real-"));
  try {
    const seg1 = path.join(tmpRoot, "seg 01.wav");
    const seg2 = path.join(tmpRoot, "seg 02.wav");
    const emptyWav = path.join(tmpRoot, "empty.wav");
    const master = path.join(tmpRoot, "out", "voiceover.wav");
    writePcmWav(seg1, 0.2, 24000);
    writePcmWav(seg2, 0.2, 24000);
    fs.writeFileSync(emptyWav, Buffer.alloc(0));

    await assert.rejects(() => concatenateVoiceoverSegments({ segments: [], outputPath: master }), TypeError);
    await assert.rejects(() => concatenateVoiceoverSegments({ segments: [{ audioPath: "missing.wav" }], outputPath: master, cwd: tmpRoot }), /not found/);
    await assert.rejects(() => concatenateVoiceoverSegments({ segments: [{ audioPath: emptyWav }], outputPath: master, cwd: tmpRoot }), /non-empty/);

    const realOut = await concatenateVoiceoverSegments({
      segments: [{ audioPath: seg1, pauseAfterMs: 150 }, { audioPath: seg2 }],
      outputPath: master,
      targetLufs: -16,
      cwd: tmpRoot
    });
    assert.equal(fs.existsSync(realOut.outputPath), true);
    const info = readWavInfo(realOut.outputPath);
    assert.ok(info && info.durationSec >= 0.45);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("vct_voiceover - setup/status/stop, script cache invalidation, synthesize_segment, Whisper degrade, and storyboard sync", async () => {
  const ctx = createVoiceoverEnv("vct-vo-tool-");
  try {
    assert.ok(TOOL_DEFINITIONS.some((t) => t.name === "vct_voiceover"));
    const storyboardSchema = TOOL_DEFINITIONS.find((t) => t.name === "vct_storyboard");
    assert.equal(storyboardSchema?.inputSchema?.properties?.shots?.items?.properties?.segmentId?.type, "string");

    await assert.rejects(() => ctx.tools.vct_voiceover({ action: "setup", modelVariant: 123 }), TypeError);
    await assert.rejects(() => ctx.tools.vct_voiceover({ action: "setup", runtime: "invalid-backend" }), TypeError);

    const setupRes = await ctx.tools.vct_voiceover({ action: "setup", modelVariant: "0.1b", runtime: "onnx" });
    assert.equal(setupRes.modelVariant, "0.1b");
    assert.ok(formatToolResultMarkdown("vct_voiceover", setupRes).includes("vct_voiceover (Setup)"));

    await ctx.tools.vct_brand({ action: "init", templateId: "creator", config: { voiceover: { model: "0.6b", speed: 1.1 } } });
    await ctx.tools.vct_script({
      action: "save",
      title: "Demo Script",
      segments: [
        { id: "hook", title: "Hook", text: "First line using VCT tools.", pronunciationHints: { VCT: "vee see tee" } },
        { id: "body", title: "Body", text: "Second line explaining the pipeline." }
      ]
    });
    await ctx.tools.vct_script({ action: "to_storyboard" });

    // Edit a shot title/notes in storyboard to verify sync preserves non-duration fields
    const sbPath = path.join(ctx.worktree, ".vct", "storyboard.json");
    const sbBefore = JSON.parse(fs.readFileSync(sbPath, "utf8"));
    sbBefore.shots[0].title = "Custom Edited Hook Title";
    sbBefore.shots[0].sourcePath = "clips/hook.mp4";
    fs.writeFileSync(sbPath, JSON.stringify(sbBefore, null, 2), "utf8");

    const firstSynth = await ctx.tools.vct_voiceover({ action: "synthesize" });
    assert.equal(firstSynth.synthesizedCount, 2);
    assert.equal(firstSynth.cachedCount, 0);
    assert.equal(ctx.synthCalls.length, 2);
    assert.equal(ctx.synthCalls[0].text, "First line using vee see tee tools.");
    assert.equal(ctx.synthCalls[0].speed, 1.1);
    assert.equal(fs.existsSync(firstSynth.captionsPath), true);
    assert.equal(firstSynth.storyboardSynced, true);
    assert.equal(firstSynth.updatedShotCount, 2);

    const sbAfter = JSON.parse(fs.readFileSync(sbPath, "utf8"));
    assert.equal(sbAfter.shots[0].title, "Custom Edited Hook Title");
    assert.equal(sbAfter.shots[0].sourcePath, "clips/hook.mp4");
    assert.equal(sbAfter.shots[0].durationSec, 1.2);

    // Script stale flags cleared
    const scriptAfter = await ctx.tools.vct_script({ action: "get" });
    assert.equal(scriptAfter.script.segments.every((s) => s.stale === false), true);

    // Second synthesize hits cache for both segments
    const secondSynth = await ctx.tools.vct_voiceover({ action: "synthesize" });
    assert.equal(secondSynth.synthesizedCount, 0);
    assert.equal(secondSynth.cachedCount, 2);
    assert.equal(ctx.synthCalls.length, 2);

    // Patching one segment invalidates only that segment
    await ctx.tools.vct_script({ action: "patch_segment", segmentId: "body", patch: { text: "Updated second line." } });
    const thirdSynth = await ctx.tools.vct_voiceover({ action: "synthesize" });
    assert.equal(thirdSynth.synthesizedCount, 1);
    assert.equal(thirdSynth.cachedCount, 1);
    assert.equal(ctx.synthCalls.length, 3);

    // synthesize_segment updates only targeted segment and reuses sibling WAV
    const segOnly = await ctx.tools.vct_voiceover({ action: "synthesize_segment", segmentId: "hook" });
    assert.equal(segOnly.synthesizedCount, 1);
    assert.equal(segOnly.cachedCount, 1);
    assert.equal(ctx.synthCalls.length, 4);

    // Reordering / inserting segments keys cache by segment ID (no index collision)
    await ctx.tools.vct_script({
      action: "save",
      title: "Reordered Script",
      segments: [
        { id: "teaser", title: "Teaser", text: "Brand new opener." },
        { id: "body", title: "Body", text: "Updated second line." },
        { id: "hook", title: "Hook", text: "First line using VCT tools.", pronunciationHints: { VCT: "vee see tee" } }
      ]
    });
    // synthesize_segment before synthesizing the new sibling segment fails fast
    await assert.rejects(() => ctx.tools.vct_voiceover({ action: "synthesize_segment", segmentId: "hook" }), /Sibling segment WAV missing/);
    // Full synthesize synthesizes only the new teaser segment and hits cache for shifted body + hook
    const reorderedSynth = await ctx.tools.vct_voiceover({ action: "synthesize" });
    assert.equal(reorderedSynth.synthesizedCount, 1);
    assert.equal(reorderedSynth.cachedCount, 2);
    assert.equal(path.basename(reorderedSynth.segments[0].audioPath), "seg_teaser.wav");
    assert.equal(path.basename(reorderedSynth.segments[1].audioPath), "seg_body.wav");
    assert.equal(path.basename(reorderedSynth.segments[2].audioPath), "seg_hook.wav");

    // Unpaired referenceAudio / referenceText fails fast
    const refWav = path.join(ctx.worktree, "ref.wav");
    writePcmWav(refWav, 0.5, 24000);
    await assert.rejects(() => ctx.tools.vct_voiceover({ action: "synthesize", referenceAudio: "ref.wav" }), /both referenceAudio and referenceText/);

    // Valid voice cloning pair works and invalidates cache via referenceAudioHash
    const cloned = await ctx.tools.vct_voiceover({ action: "synthesize", referenceAudio: "ref.wav", referenceText: "Clone sample." });
    assert.equal(cloned.synthesizedCount, 3);

    // Status & Stop
    const statusRes = await ctx.tools.vct_voiceover({ action: "status" });
    assert.equal(statusRes.manifestExists, true);
    const stopRes = await ctx.tools.vct_voiceover({ action: "stop" });
    assert.equal(stopRes.stopped, true);
  } finally {
    ctx.cleanup();
  }

  // Whisper missing degrades explicitly with warnings without failing synthesis
  const noWhisperCtx = createVoiceoverEnv("vct-vo-nowhisper-", { whisperBehavior: "missing" });
  try {
    const res = await noWhisperCtx.tools.vct_voiceover({ action: "synthesize", text: "Inline voiceover line." });
    assert.equal(fs.existsSync(res.voiceoverPath), true);
    assert.equal(res.captionsPath, null);
    assert.equal(res.warnings.length, 1);
    assert.match(res.warnings[0], /Whisper alignment skipped/);
  } finally {
    noWhisperCtx.cleanup();
  }
});

test("lib/render-voiceover.js & vct_render - auto-attach, non-FFmpeg post-mux, TTS teardown, and hook allow", async () => {
  const ctx = createVoiceoverEnv("vct-vo-render-");
  try {
    await ctx.tools.vct_brand({ action: "init", templateId: "creator" });
    await ctx.tools.vct_storyboard({ action: "save_shots", shots: [{ title: "Main", durationSec: 4 }] });

    const hfDir = path.join(ctx.worktree, "hf_scene");
    fs.mkdirSync(hfDir, { recursive: true });
    fs.writeFileSync(path.join(hfDir, "index.html"), "<html></html>", "utf8");

    const voDir = path.join(ctx.worktree, ".vct", "voiceover");
    writePcmWav(path.join(voDir, "voiceover.wav"), 2.0, 24000);
    fs.writeFileSync(path.join(voDir, "captions.srt"), "1\n00:00:00,000 --> 00:00:01,500\nHi\n", "utf8");

    const autoVo = resolveProjectVoiceover({ cwd: ctx.worktree });
    assert.equal(autoVo.autoAttachedAudio, true);
    assert.equal(autoVo.autoAttachedCaptions, true);
    const disabledVo = resolveProjectVoiceover({ cwd: ctx.worktree, useVoiceover: false });
    assert.equal(disabledVo.audioPath, null);
    assert.equal(disabledVo.captionsPath, null);

    // Smoke test does NOT stop TTS daemon, but does post-mux non-FFmpeg engine
    const smokeRes = await ctx.tools.vct_render({ engine: "hyperframes", entry: "hf_scene", previewSeconds: 4 });
    assert.equal(smokeRes.voiceover.autoAttachedAudio, true);
    assert.equal(smokeRes.voiceover.postMuxed, true);
    assert.equal(smokeRes.ttsStopped, false);
    assert.equal(ctx.getStopCalls(), 0);
    assert.equal(fs.existsSync(path.join(ctx.worktree, ".vct", "renders", "hf_scene_smoke.raw.mp4")), false);

    // Full render stops TTS daemon when ttsAutoStopAfterRender is true
    const fullRes = await ctx.tools.vct_render({ engine: "hyperframes", entry: "hf_scene", outPath: "renders/final.mp4" });
    assert.equal(fullRes.ttsStopped, true);
    assert.equal(ctx.getStopCalls(), 1);

    // Mixing existing video audio vs silent video mux args
    const mixArgs = buildPostRenderMuxArgs({ videoPath: "in.mp4", outputPath: "out.mp4", audioPath: "vo.wav", captionsPath: "subs.srt", hasExistingAudio: true });
    assert.ok(mixArgs.some((a) => a.includes("amix=inputs=2")));
    const silentArgs = buildPostRenderMuxArgs({ videoPath: "in.mp4", outputPath: "out.mp4", audioPath: "vo.wav", captionsPath: null, hasExistingAudio: false });
    assert.ok(silentArgs.includes("-shortest"));

    // Hook allows vct_script and vct_voiceover
    assert.deepEqual(await handlePreToolUse({ cwd: ctx.worktree, toolCall: { name: "vct_script", args: { action: "get" } } }), { decision: "allow" });
    assert.deepEqual(await handlePreToolUse({ cwd: ctx.worktree, toolCall: { name: "vct_voiceover", args: { action: "status" } } }), { decision: "allow" });
  } finally {
    ctx.cleanup();
  }
});
