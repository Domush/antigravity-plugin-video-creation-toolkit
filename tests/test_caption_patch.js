import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildAssFromWordsOrSrt,
  formatAssTimestamp,
  patchVideoCaptionsAndAudio
} from "../lib/caption-patch.js";
import { escapeFfmpegSubtitlePath } from "../lib/render-adapters.js";
import { resolveMediaBinaries } from "../lib/media.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CLI_PATH = path.join(REPO_ROOT, "tools", "node", "vct_cli.mjs");

function makeTempDir(t, prefix = "vct-caption-patch-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  return dir;
}

function writeText(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, "utf8");
  return filePath;
}

function writeJson(filePath, data) {
  return writeText(filePath, JSON.stringify(data, null, 2) + "\n");
}

function makeStubRunner({ width = 1920, height = 1080, duration = "2.500", hasAudio = true, onFfmpeg } = {}) {
  const calls = [];
  const binaryRunner = async (bin, args, opts) => {
    calls.push({ bin, args, opts });
    if (String(bin).toLowerCase().includes("ffprobe") || args.includes("-show_streams")) {
      const streams = [{ codec_type: "video", width, height, duration }];
      if (hasAudio) streams.push({ codec_type: "audio" });
      return { stdout: JSON.stringify({ format: { duration }, streams }), stderr: "" };
    }
    if (onFfmpeg) {
      return onFfmpeg(bin, args, opts);
    }
    const outPath = args[args.length - 1];
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.from("fake-mp4-payload"));
    return { stdout: "", stderr: "" };
  };
  return { calls, binaryRunner };
}

function parseStyleLine(ass) {
  const line = ass.split("\n").find((l) => l.startsWith("Style: Default,"));
  assert.ok(line, "Expected Style: Default line in ASS output");
  return line.slice("Style: ".length).split(",");
}

function extractAssPathFromVf(vfValue) {
  const prefix = "ass='";
  assert.equal(vfValue.startsWith(prefix) && vfValue.endsWith("'"), true, `Unexpected -vf value: ${vfValue}`);
  return vfValue.slice(prefix.length, -1);
}

function unescapeFfmpegSubtitlePath(escapedPath) {
  return escapedPath.replace(/\\:/g, ":").replace(/'\\\\\\''/g, "'");
}

test("formatAssTimestamp handles zero, clamps, centisecond carry-over, and >3600s", () => {
  assert.equal(formatAssTimestamp(0), "0:00:00.00");
  assert.equal(formatAssTimestamp(-0.01), "0:00:00.00");
  assert.equal(formatAssTimestamp(-42), "0:00:00.00");
  assert.equal(formatAssTimestamp(NaN), "0:00:00.00");
  assert.equal(formatAssTimestamp(Infinity), "0:00:00.00");
  assert.equal(formatAssTimestamp(-Infinity), "0:00:00.00");
  assert.equal(formatAssTimestamp(undefined), "0:00:00.00");
  assert.equal(formatAssTimestamp("not-a-number"), "0:00:00.00");
  assert.equal(formatAssTimestamp(0.999), "0:00:01.00");
  assert.equal(formatAssTimestamp(59.999), "0:01:00.00");
  assert.equal(formatAssTimestamp(3599.999), "1:00:00.00");
  assert.equal(formatAssTimestamp(3661.25), "1:01:01.25");
  assert.equal(formatAssTimestamp(36000.05), "10:00:00.05");
});

test("buildAssFromWordsOrSrt scales 16:9 and 9:16 layouts, highlights active words, and forbids underline", () => {
  const words = [
    { word: "Build", startSec: 0.0, endSec: 0.3 },
    { word: "fast", startSec: 0.3, endSec: 0.65 },
    { word: "clean", startSec: 0.65, endSec: 0.95 },
    { word: "videos", startSec: 1.8, endSec: 2.2 }
  ];

  const land = buildAssFromWordsOrSrt({
    words,
    width: 1920,
    height: 1080,
    fontFamily: "Inter",
    primaryColor: "#FFFFFF",
    highlightColor: "#FACC15",
    outlineColor: "#112233"
  });
  assert.equal(land.includes("PlayResX: 1920"), true);
  assert.equal(land.includes("PlayResY: 1080"), true);
  const landStyle = parseStyleLine(land);
  assert.equal(landStyle[1], "Inter");
  assert.equal(landStyle[2], String(Math.round(1080 * 0.052)));
  assert.equal(landStyle[3], "&H00FFFFFF");
  assert.equal(landStyle[4], "&H0015CCFA");
  assert.equal(landStyle[5], "&H00332211");
  assert.equal(landStyle[9], "0", "Underline must be 0");
  assert.equal(landStyle[19], String(Math.round(1920 * 0.07)));
  assert.equal(landStyle[20], String(Math.round(1920 * 0.07)));
  assert.equal(landStyle[21], String(Math.round(1080 * 0.08)));

  const landEvents = land.split("\n").filter((l) => l.startsWith("Dialogue: "));
  assert.equal(landEvents.length, 4);
  assert.equal(landEvents[0].includes("{\\c&H15CCFA&}Build{\\c&HFFFFFF&} fast clean"), true);
  assert.equal(landEvents[1].includes("Build {\\c&H15CCFA&}fast{\\c&HFFFFFF&} clean"), true);
  assert.equal(landEvents[3].includes("{\\c&H15CCFA&}videos{\\c&HFFFFFF&}"), true);

  const vert = buildAssFromWordsOrSrt({ words, width: 1080, height: 1920, alignment: 2 });
  assert.equal(vert.includes("PlayResX: 1080"), true);
  assert.equal(vert.includes("PlayResY: 1920"), true);
  const vertStyle = parseStyleLine(vert);
  assert.equal(vertStyle[2], String(Math.round(1080 * 0.056)));
  assert.equal(vertStyle[9], "0", "Underline must be 0 for vertical");
  assert.equal(vertStyle[19], String(Math.round(1080 * 0.08)));
  assert.equal(vertStyle[21], String(Math.round(1920 * 0.16)));
});

test("buildAssFromWordsOrSrt escapes override-tag injection and strips SRT <u> tags while capping cues", () => {
  const words = [
    { word: "{\\b1}evil", startSec: 0.0, endSec: 0.25 },
    { word: "tag\\Nhere}", startSec: 0.25, endSec: 0.5 },
    { word: "three", startSec: 0.5, endSec: 0.7 },
    { word: "four", startSec: 0.7, endSec: 0.9 }
  ];
  const fromWords = buildAssFromWordsOrSrt({
    words,
    width: 1280,
    height: 720,
    maxWordsPerCue: 2,
    pauseBreakSec: 0.4
  });
  const wordDialogues = fromWords.split("\n").filter((l) => l.startsWith("Dialogue: "));
  assert.equal(wordDialogues.length, 4);
  assert.equal(wordDialogues[0].includes("\uFF5B\uFF3Cb1\uFF5Devil"), true);
  assert.equal(wordDialogues[0].includes("tag\uFF3CNhere\uFF5D"), true);
  assert.equal(wordDialogues[0].includes("{\\b1}"), false);

  const srt = [
    "1",
    "00:00:00,000 --> 00:00:01,500",
    "<u>Hello</u> {\\i1}world\\Ntest} &amp; <b>bold</b>",
    "",
    "2",
    "00:00:01,000 --> 00:00:02,000",
    "Second cue"
  ].join("\n");
  const fromSrt = buildAssFromWordsOrSrt({ srtContent: srt, width: 1280, height: 720 });
  const srtDialogues = fromSrt.split("\n").filter((l) => l.startsWith("Dialogue: "));
  assert.equal(srtDialogues.length, 2);
  assert.equal(srtDialogues[0].startsWith("Dialogue: 0,0:00:00.00,0:00:01.00,Default,,0,0,0,,"), true);
  assert.equal(srtDialogues[0].includes("<u>"), false);
  assert.equal(srtDialogues[0].includes("<b>"), false);
  assert.equal(srtDialogues[0].includes("Hello \uFF5B\uFF3Ci1\uFF5Dworld\uFF3CNtest\uFF5D & bold"), true);
  assert.equal(srtDialogues[1], "Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Second cue");
});

test("buildAssFromWordsOrSrt rejects invalid colors, alignment, fontFamily, dimensions, and missing sources", () => {
  const sampleSrt = "1\n00:00:00,000 --> 00:00:01,000\nHi\n";
  assert.throws(() => buildAssFromWordsOrSrt({}), /words or non-empty srtContent/i);
  assert.throws(() => buildAssFromWordsOrSrt({ srtContent: "   " }), /words or non-empty srtContent/i);
  assert.throws(() => buildAssFromWordsOrSrt({ words: [] }), /No valid timed words/i);
  assert.throws(() => buildAssFromWordsOrSrt({ srtContent: "not an srt" }), /No valid SRT subtitle cues/i);
  assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, primaryColor: "red" }), /Invalid primaryColor/i);
  assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, highlightColor: "#12345" }), /Invalid highlightColor/i);
  assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, alignment: 0 }), /positive integer/i);
  assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, alignment: 10 }), /between 1 and 9/i);
  assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, fontFamily: "   " }), /non-empty string/i);
  assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, width: 0 }), /positive integer/i);
  assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, height: -10 }), /positive integer/i);
  assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, marginV: -1 }), /non-negative finite/i);
  assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, pauseBreakSec: -0.5 }), /non-negative finite/i);
});

test("patchVideoCaptionsAndAudio builds exact FFmpeg args for audio-copy, captions-only, and captions-and-audio", async (t) => {
  const dir = makeTempDir(t, "vct-patch-modes-");
  const input = writeText(path.join(dir, "in.mp4"), "video-bytes");
  const audio = writeText(path.join(dir, "track.wav"), "audio-bytes");
  const srt = writeText(path.join(dir, "sub.srt"), "1\n00:00:00,000 --> 00:00:01,000\nHello\n");
  const words = writeJson(path.join(dir, "words.json"), [
    { word: "Hello", startSec: 0.0, endSec: 0.4 },
    { word: "world", startSec: 0.4, endSec: 0.9 }
  ]);

  // 1) audio-copy mode (burnCaptions: false even with captionsPath)
  const stub1 = makeStubRunner({ width: 1920, height: 1080, duration: "2.25" });
  const out1 = path.join(dir, "out-audio.mp4");
  const res1 = await patchVideoCaptionsAndAudio({
    inputVideoPath: input,
    outputVideoPath: out1,
    captionsPath: srt,
    audioPath: audio,
    burnCaptions: false,
    ffmpegBin: "ffmpeg",
    ffprobeBin: "ffprobe",
    binaryRunner: stub1.binaryRunner
  });
  assert.deepEqual(res1, {
    ok: true,
    inputVideoPath: input,
    outputVideoPath: out1,
    mode: "audio-copy",
    burnedCaptions: false,
    replacedAudio: true,
    width: 1920,
    height: 1080,
    durationSec: 2.25,
    cueCount: 0,
    sizeBytes: 16
  });
  const ff1 = stub1.calls[1].args;
  assert.equal(ff1.includes("-vf"), false);
  assert.deepEqual(ff1.slice(ff1.indexOf("-c:v"), ff1.indexOf("-c:v") + 2), ["-c:v", "copy"]);
  assert.equal(ff1.includes("-shortest"), true);
  assert.equal(ff1.includes("+faststart"), true);
  assert.equal(fs.existsSync(out1), true);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes(".tmp")), []);

  // 2) captions-only mode (SRT + Windows colons/quotes escaping verified)
  let capturedAssDir = null;
  const stub2 = makeStubRunner({
    width: 1280,
    height: 720,
    duration: "3.0",
    onFfmpeg: (_bin, args) => {
      const vfIdx = args.indexOf("-vf");
      const escapedAss = extractAssPathFromVf(args[vfIdx + 1]);
      const realAss = unescapeFfmpegSubtitlePath(escapedAss);
      assert.equal(escapedAss, escapeFfmpegSubtitlePath(realAss));
      capturedAssDir = path.dirname(realAss);
      assert.equal(fs.existsSync(realAss), true);
      fs.writeFileSync(args[args.length - 1], Buffer.from("burned-only"));
      return { stdout: "", stderr: "" };
    }
  });
  const out2 = path.join(dir, "out-captions.mp4");
  const res2 = await patchVideoCaptionsAndAudio({
    inputVideoPath: input,
    outputVideoPath: out2,
    captionsPath: srt,
    ffmpegBin: "ffmpeg",
    ffprobeBin: "ffprobe",
    binaryRunner: stub2.binaryRunner
  });
  assert.equal(res2.mode, "captions-only");
  assert.equal(res2.burnedCaptions, true);
  assert.equal(res2.replacedAudio, false);
  assert.equal(res2.cueCount, 1);
  assert.equal(res2.sizeBytes, 11);
  const ff2 = stub2.calls[1].args;
  assert.deepEqual(ff2.slice(ff2.indexOf("-c:a"), ff2.indexOf("-c:a") + 2), ["-c:a", "copy"]);
  assert.equal(ff2.includes("-shortest"), false);
  assert.equal(ff2.includes("+faststart"), true);
  assert.ok(capturedAssDir);
  assert.equal(fs.existsSync(capturedAssDir), false, "Temp .ass directory must be cleaned up");

  // Confirm escapeFfmpegSubtitlePath handles Windows drive colon and single quotes
  assert.equal(
    escapeFfmpegSubtitlePath("C:\\tmp\\it's here\\captions.ass"),
    "C\\:/tmp/it'\\\\\\''s here/captions.ass"
  );

  // 3) captions-and-audio mode (words.json)
  let assDir3 = null;
  const stub3 = makeStubRunner({
    width: 1080,
    height: 1920,
    duration: "1.2",
    onFfmpeg: (_bin, args) => {
      const vfIdx = args.indexOf("-vf");
      const escapedAss = extractAssPathFromVf(args[vfIdx + 1]);
      assDir3 = path.dirname(unescapeFfmpegSubtitlePath(escapedAss));
      fs.writeFileSync(args[args.length - 1], Buffer.from("both-patched"));
      return { stdout: "", stderr: "" };
    }
  });
  const out3 = path.join(dir, "out-both.mp4");
  const res3 = await patchVideoCaptionsAndAudio({
    inputVideoPath: input,
    outputVideoPath: out3,
    wordsPath: words,
    audioPath: audio,
    ffmpegBin: "ffmpeg",
    ffprobeBin: "ffprobe",
    binaryRunner: stub3.binaryRunner
  });
  assert.equal(res3.mode, "captions-and-audio");
  assert.equal(res3.burnedCaptions, true);
  assert.equal(res3.replacedAudio, true);
  assert.equal(res3.width, 1080);
  assert.equal(res3.height, 1920);
  assert.equal(res3.cueCount, 1);
  assert.equal(res3.sizeBytes, 12);
  const ff3 = stub3.calls[1].args;
  assert.equal(ff3.includes("-vf"), true);
  assert.deepEqual(ff3.slice(ff3.indexOf("-map"), ff3.indexOf("-map") + 4), ["-map", "0:v:0", "-map", "1:a:0"]);
  assert.equal(ff3.includes("-shortest"), true);
  assert.equal(ff3.includes("+faststart"), true);
  assert.ok(assDir3);
  assert.equal(fs.existsSync(assDir3), false, "Temp .ass directory must be cleaned up");
});

test("patchVideoCaptionsAndAudio rejects missing/symlink/in-place/conflicting paths and cleans up on FFmpeg failure", async (t) => {
  const dir = makeTempDir(t, "vct-patch-neg-");
  const input = writeText(path.join(dir, "in.mp4"), "video");
  const srt = writeText(path.join(dir, "sub.srt"), "1\n00:00:00,000 --> 00:00:01,000\nHi\n");
  const words = writeJson(path.join(dir, "words.json"), [{ word: "Hi", startSec: 0, endSec: 0.5 }]);
  const audio = writeText(path.join(dir, "a.wav"), "audio");
  const { binaryRunner } = makeStubRunner();

  // Missing inputVideoPath
  await assert.rejects(
    () => patchVideoCaptionsAndAudio({ inputVideoPath: path.join(dir, "missing.mp4"), outputVideoPath: path.join(dir, "o.mp4"), audioPath: audio, binaryRunner }),
    /missing|not found/i
  );

  // Symlink inputVideoPath and outputVideoPath
  const symIn = path.join(dir, "sym-in.mp4");
  const symOut = path.join(dir, "sym-out.mp4");
  fs.symlinkSync(input, symIn, "file");
  fs.symlinkSync(input, symOut, "file");
  await assert.rejects(
    () => patchVideoCaptionsAndAudio({ inputVideoPath: symIn, outputVideoPath: path.join(dir, "o.mp4"), audioPath: audio, binaryRunner }),
    /symlink/i
  );
  await assert.rejects(
    () => patchVideoCaptionsAndAudio({ inputVideoPath: input, outputVideoPath: symOut, audioPath: audio, binaryRunner }),
    /symlink/i
  );

  // In-place overwrite collisions
  for (const [target, label] of [[input, /inputVideoPath/], [srt, /captionsPath/], [words, /wordsPath/], [audio, /audioPath/]]) {
    const opts = { inputVideoPath: input, outputVideoPath: target, binaryRunner };
    if (target === words) opts.wordsPath = words;
    else if (target === audio) opts.audioPath = audio;
    else opts.captionsPath = srt;
    await assert.rejects(() => patchVideoCaptionsAndAudio(opts), label);
  }

  // Both captionsPath and wordsPath
  await assert.rejects(
    () => patchVideoCaptionsAndAudio({ inputVideoPath: input, outputVideoPath: path.join(dir, "o.mp4"), captionsPath: srt, wordsPath: words, binaryRunner }),
    /not both/i
  );

  // Neither captionsPath, wordsPath, nor audioPath
  await assert.rejects(
    () => patchVideoCaptionsAndAudio({ inputVideoPath: input, outputVideoPath: path.join(dir, "o.mp4"), binaryRunner }),
    /Nothing to patch/i
  );

  // burnCaptions false without audioPath
  await assert.rejects(
    () => patchVideoCaptionsAndAudio({ inputVideoPath: input, outputVideoPath: path.join(dir, "o.mp4"), captionsPath: srt, burnCaptions: false, binaryRunner }),
    /burnCaptions is false/i
  );

  // FFmpeg failure cleans up temp .tmp output and temp .ass dir
  let failedAssDir = null;
  const failStub = makeStubRunner({
    onFfmpeg: (_bin, args) => {
      const vfIdx = args.indexOf("-vf");
      failedAssDir = path.dirname(unescapeFfmpegSubtitlePath(extractAssPathFromVf(args[vfIdx + 1])));
      fs.writeFileSync(args[args.length - 1], Buffer.from("partial"));
      throw new Error("ffmpeg failed (exit 1): simulated encoder boom");
    }
  });
  const failOut = path.join(dir, "fail-out.mp4");
  await assert.rejects(
    () => patchVideoCaptionsAndAudio({ inputVideoPath: input, outputVideoPath: failOut, captionsPath: srt, ffmpegBin: "ffmpeg", ffprobeBin: "ffprobe", binaryRunner: failStub.binaryRunner }),
    /simulated encoder boom/
  );
  assert.equal(fs.existsSync(failOut), false);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes(".tmp")), []);
  assert.ok(failedAssDir);
  assert.equal(fs.existsSync(failedAssDir), false);
});

test("Real FFmpeg integration smoke test: audio-copy, captions-and-audio, and vct_cli patch-captions", async (t) => {
  const bins = resolveMediaBinaries({}, process.env);
  assert.equal(bins.ffmpegResolved, true, "FFmpeg must be installed for integration smoke test");
  assert.equal(bins.ffprobeResolved, true, "FFprobe must be installed for integration smoke test");

  const dir = makeTempDir(t, "vct-patch-real-");
  const baseMp4 = path.join(dir, "base.mp4");
  const newWav = path.join(dir, "swap.wav");
  const srt = writeText(path.join(dir, "cap.srt"), "1\n00:00:00,000 --> 00:00:00,450\nSmoke test\n");

  const mkVid = spawnSync(
    bins.ffmpegPath,
    ["-y", "-f", "lavfi", "-i", "testsrc=duration=0.5:size=320x180:rate=15", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", baseMp4],
    { encoding: "utf8" }
  );
  assert.equal(mkVid.status, 0, mkVid.stderr);

  const mkWav = spawnSync(
    bins.ffmpegPath,
    ["-y", "-f", "lavfi", "-i", "sine=frequency=880:duration=0.5", "-ar", "48000", "-ac", "1", newWav],
    { encoding: "utf8" }
  );
  assert.equal(mkWav.status, 0, mkWav.stderr);

  const outAudio = path.join(dir, "audio-copy.mp4");
  const resAudio = await patchVideoCaptionsAndAudio({ inputVideoPath: baseMp4, outputVideoPath: outAudio, audioPath: newWav, burnCaptions: false });
  assert.equal(resAudio.ok, true);
  assert.equal(resAudio.mode, "audio-copy");
  assert.equal(resAudio.sizeBytes > 0, true);
  assert.equal(fs.existsSync(outAudio), true);

  const outBoth = path.join(dir, "both.mp4");
  const resBoth = await patchVideoCaptionsAndAudio({ inputVideoPath: baseMp4, outputVideoPath: outBoth, captionsPath: srt, audioPath: newWav });
  assert.equal(resBoth.ok, true);
  assert.equal(resBoth.mode, "captions-and-audio");
  assert.equal(resBoth.cueCount, 1);
  assert.equal(resBoth.sizeBytes > 0, true);
  assert.equal(fs.existsSync(outBoth), true);

  for (const outPath of [outAudio, outBoth]) {
    const probe = spawnSync(bins.ffprobePath, ["-v", "error", "-show_entries", "format=duration", "-of", "json", outPath], { encoding: "utf8" });
    assert.equal(probe.status, 0, probe.stderr);
    const meta = JSON.parse(probe.stdout);
    assert.equal(Number(meta.format.duration) > 0, true);
  }
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes(".tmp")), []);

  // CLI negative paths
  const cliBadCases = [
    ["--input", "", "--output", outAudio, "--audio", newWav],
    ["--input", baseMp4, "--output", "", "--audio", newWav],
    ["--input", baseMp4, "--output", path.join(dir, "cli-f.mp4"), "--audio", newWav, "--font", "   "],
    ["--input", baseMp4, "--output", path.join(dir, "cli-fs.mp4"), "--audio", newWav, "--font-size", "0"],
    ["--input", baseMp4, "--output", path.join(dir, "cli-mv.mp4"), "--audio", newWav, "--margin-v", "-2"],
    ["--input", baseMp4, "--output", path.join(dir, "cli-none.mp4")]
  ];
  for (const args of cliBadCases) {
    const bad = spawnSync(process.execPath, [CLI_PATH, "patch-captions", ...args], { encoding: "utf8" });
    assert.notEqual(bad.status, 0, `Expected failure for CLI args: ${JSON.stringify(args)}`);
    assert.equal(bad.stderr.trim().length > 0, true);
  }

  // CLI end-to-end success (--no-burn --audio)
  const cliOut = path.join(dir, "cli-ok.mp4");
  const cliOk = spawnSync(
    process.execPath,
    [CLI_PATH, "patch-captions", "--input", baseMp4, "--output", cliOut, "--no-burn", "--audio", newWav],
    { encoding: "utf8" }
  );
  assert.equal(cliOk.status, 0, cliOk.stderr);
  const cliJson = JSON.parse(cliOk.stdout);
  assert.equal(cliJson.ok, true);
  assert.equal(cliJson.mode, "audio-copy");
  assert.equal(cliJson.outputVideoPath, cliOut);
  assert.equal(cliJson.sizeBytes > 0, true);
  assert.equal(fs.existsSync(cliOut), true);
});
