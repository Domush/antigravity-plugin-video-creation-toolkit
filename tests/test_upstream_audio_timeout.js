import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { splitNarrationIntoChunks, synthesizeWithAutoChunking } from "../lib/tts-chunker.js";
import {
  reprojectCanonicalCaptions,
  resolveCanonicalDisplayText,
  verifyCanonicalCaptionParity
} from "../lib/caption-projection.js";
import {
  buildFfmpegEnv,
  collectFfmpegCandidates,
  isCondaBinaryPath
} from "../lib/ffmpeg-resolver.js";
import { execBinaryWithProgress, resolveNodeScriptBinary } from "../lib/cli.js";
import { resolveNodeScriptBinary as resolveNodeScriptBinaryDirect } from "../lib/exec-progress.js";
import { buildRenderPlan, computeRenderTimeoutMs, resolveRenderTimeoutMs } from "../lib/render-adapters.js";
import { DEFAULT_LONG_TIMEOUT_MS } from "../lib/media.js";

function withTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writePcmWav(filePath, durationSec = 0.2, sampleRate = 24000) {
  const numSamples = Math.max(1, Math.round(durationSec * sampleRate));
  const dataSize = numSamples * 2;
  const buf = Buffer.alloc(44 + dataSize);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataSize, 4);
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
  buf.writeUInt32LE(dataSize, 40);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buf);
}

test("tts-chunker: splitNarrationIntoChunks respects sentence, clause, word boundaries and fails fast", () => {
  const short = "Hello world. This is short.";
  assert.deepEqual(splitNarrationIntoChunks(short, { maxWords: 45, maxChars: 320 }), [short]);
  assert.deepEqual(splitNarrationIntoChunks("   "), []);

  const sentences = "First sentence ends here. Second sentence follows right after! Third sentence wraps it up?";
  const sentenceChunks = splitNarrationIntoChunks(sentences, { maxWords: 6, maxChars: 200 });
  assert.equal(sentenceChunks.length, 3);
  assert.equal(sentenceChunks.join(" "), sentences);

  const clauseText = "When you open the studio, pick a clean preset, check your audio levels, and export your final clip";
  const clauseChunks = splitNarrationIntoChunks(clauseText, { maxWords: 8, maxChars: 200 });
  assert.ok(clauseChunks.length >= 2);
  assert.equal(clauseChunks.join(" "), clauseText);

  const longWords = Array.from({ length: 12 }, (_, i) => `word${i}`).join(" ");
  const wordChunks = splitNarrationIntoChunks(longWords, { maxWords: 5, maxChars: 200 });
  assert.deepEqual(wordChunks.map((c) => c.split(" ").length), [5, 5, 2]);
  assert.equal(wordChunks.join(" "), longWords);

  assert.throws(() => splitNarrationIntoChunks(123), TypeError);
  assert.throws(() => splitNarrationIntoChunks("ok", { maxWords: 0 }), TypeError);
  assert.throws(() => splitNarrationIntoChunks("ok", { maxChars: -5 }), TypeError);
  assert.throws(() => splitNarrationIntoChunks("ok", { maxWords: 2.5 }), TypeError);
});

test("tts-chunker: synthesizeWithAutoChunking splits, chains voice ref, concatenates, and cleans temp dir", async (t) => {
  const tmpRoot = withTempDir(t, "vct-chunker-");
  const outWav = path.join(tmpRoot, "seg_01.wav");
  const calls = [];
  const concatCalls = [];
  const mockProvider = {
    async synthesize(opts) {
      calls.push(opts);
      writePcmWav(opts.outputPath, 0.3, 24000);
      return { ok: true, outputPath: opts.outputPath, durationSec: 0.3, sampleRate: 24000 };
    }
  };
  const res = await synthesizeWithAutoChunking({
    provider: mockProvider,
    text: "Sentence one is complete. Sentence two follows cleanly. Sentence three finishes the thought.",
    outputPath: outWav,
    quantization: "q8_0",
    backend: "vulkan",
    cwd: tmpRoot,
    maxWords: 5,
    maxChars: 200,
    interChunkPauseMs: 90,
    binaryRunner: async (_bin, args) => {
      concatCalls.push(args);
      writePcmWav(args[args.length - 1], 1.08, 24000);
      return { stdout: "", stderr: "" };
    }
  });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].referenceAudio, null);
  assert.equal(calls[1].referenceAudio, calls[0].outputPath);
  assert.equal(res.chunkCount, 3);
  assert.equal(res.durationSec, 1.08);
  assert.equal(concatCalls.length, 1);
  assert.ok(concatCalls[0].join(" ").includes("atrim=duration=0.090"));
  assert.equal(fs.readdirSync(tmpRoot).filter((n) => n.startsWith(".chunks_")).length, 0);
});

test("tts-chunker: concurrent synthesizeWithAutoChunking calls use distinct temp dirs and clean up (DEF-08)", async (t) => {
  const tmpRoot = withTempDir(t, "vct-chunker-conc-");
  const dirsByCall = { a: new Set(), b: new Set() };
  const makeProvider = (bucket) => ({
    async synthesize(opts) {
      bucket.add(path.dirname(opts.outputPath));
      await new Promise((resolve) => setTimeout(resolve, 10));
      writePcmWav(opts.outputPath, 0.25, 24000);
      return { ok: true, outputPath: opts.outputPath, durationSec: 0.25, sampleRate: 24000 };
    }
  });
  const runner = async (_bin, args) => {
    writePcmWav(args[args.length - 1], 0.5, 24000);
    return { stdout: "", stderr: "" };
  };
  await Promise.all([
    synthesizeWithAutoChunking({
      provider: makeProvider(dirsByCall.a),
      text: "First call sentence one. First call sentence two.",
      outputPath: path.join(tmpRoot, "seg_a.wav"),
      cwd: tmpRoot,
      maxWords: 4,
      maxChars: 200,
      binaryRunner: runner
    }),
    synthesizeWithAutoChunking({
      provider: makeProvider(dirsByCall.b),
      text: "Second call sentence one. Second call sentence two.",
      outputPath: path.join(tmpRoot, "seg_b.wav"),
      cwd: tmpRoot,
      maxWords: 4,
      maxChars: 200,
      binaryRunner: runner
    })
  ]);
  assert.equal(dirsByCall.a.size, 1);
  assert.equal(dirsByCall.b.size, 1);
  const [dirA] = dirsByCall.a;
  const [dirB] = dirsByCall.b;
  assert.notEqual(dirA, dirB);
  assert.equal(fs.readdirSync(tmpRoot).filter((n) => n.startsWith(".chunks_")).length, 0);
});

test("caption-projection: resolveCanonicalDisplayText, verifyCanonicalCaptionParity, and reprojectCanonicalCaptions", () => {
  assert.equal(
    resolveCanonicalDisplayText({ displayText: "AGY v2.0 GUI", narration: "A-G-Y v two dot zero gooey", text: "fallback" }),
    "AGY v2.0 GUI"
  );
  assert.equal(resolveCanonicalDisplayText({ narration: "Hello world", text: "fallback" }), "Hello world");
  assert.equal(resolveCanonicalDisplayText({ text: "Only text" }), "Only text");
  assert.equal(resolveCanonicalDisplayText({}), "");

  const exact = verifyCanonicalCaptionParity([{ word: "It's" }, { word: "AGY!" }], "It's AGY");
  assert.equal(exact.ok, true);
  assert.equal(exact.parity, 1);
  assert.equal(exact.mismatches.length, 0);

  const mismatched = verifyCanonicalCaptionParity(
    [{ word: "alpha" }, { word: "wrong" }, { word: "gamma" }],
    "alpha beta gamma",
    { minParity: 0.98, maxMismatchSamples: 2 }
  );
  assert.equal(mismatched.ok, false);
  assert.equal(mismatched.mismatches.length, 1);
  assert.deepEqual(mismatched.mismatches[0], { index: 1, expected: "beta", actual: "wrong" });
  assert.throws(() => verifyCanonicalCaptionParity([], "", { minParity: 1.5 }), TypeError);

  const reprojected = reprojectCanonicalCaptions({
    segments: [{ id: "seg_01", displayText: "Open AGY now.", narration: "Open A-G-Y now." }],
    rawWhisperWords: [
      { word: "open", startSec: 0.0, endSec: 0.3 },
      { word: "a", startSec: 0.35, endSec: 0.45 },
      { word: "g", startSec: 0.46, endSec: 0.56 },
      { word: "y", startSec: 0.57, endSec: 0.7 },
      { word: "now", startSec: 0.75, endSec: 1.1 }
    ],
    totalDurationSec: 1.2
  });
  assert.deepEqual(reprojected.words.map((w) => w.word), ["Open", "AGY", "now."]);
  assert.equal(reprojected.parity.ok, true);
  assert.ok(reprojected.captionsSrt.includes("Open AGY now."));
  assert.throws(() => reprojectCanonicalCaptions({ segments: [], rawWhisperWords: [] }), TypeError);
});

test("ffmpeg-resolver: skips conda ahead of full builds and buildFfmpegEnv sets FFMPEG_PATH/FFPROBE_PATH", (t) => {
  assert.equal(isCondaBinaryPath("C:\\Users\\me\\miniconda3\\Library\\bin\\ffmpeg.exe"), true);
  assert.equal(isCondaBinaryPath("/opt/anaconda3/bin/ffmpeg"), true);
  assert.equal(isCondaBinaryPath("/opt/homebrew/bin/ffmpeg"), false);

  const tmpRoot = withTempDir(t, "vct-ff-env-");
  const condaDir = path.join(tmpRoot, "miniconda3", "bin");
  const fullDir = path.join(tmpRoot, "gyan-ffmpeg", "bin");
  fs.mkdirSync(condaDir, { recursive: true });
  fs.mkdirSync(fullDir, { recursive: true });
  const exe = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const probe = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
  const condaBin = path.join(condaDir, exe);
  const fullBin = path.join(fullDir, exe);
  const fullProbe = path.join(fullDir, probe);
  fs.writeFileSync(condaBin, "");
  fs.writeFileSync(fullBin, "");
  fs.writeFileSync(fullProbe, "");

  const candidates = collectFfmpegCandidates({
    baseEnv: { PATH: `${condaDir}${path.delimiter}${fullDir}` },
    platform: process.platform
  });
  const fullIdx = candidates.indexOf(fullBin);
  const condaIdx = candidates.indexOf(condaBin);
  assert.ok(fullIdx >= 0, `Expected full binary in candidates: ${fullBin}`);
  assert.ok(condaIdx >= 0, `Expected conda binary in candidates: ${condaBin}`);
  assert.ok(fullIdx < condaIdx, `Expected fullIdx (${fullIdx}) < condaIdx (${condaIdx})`);

  const env = buildFfmpegEnv({ ffmpegPath: fullBin, ffprobePath: fullProbe }, { PATH: condaDir });
  assert.equal(env.FFMPEG_PATH, fullBin);
  assert.equal(env.HYPERFRAMES_FFMPEG_PATH, fullBin);
  assert.equal(env.FFPROBE_PATH, fullProbe);
  assert.equal(env.HYPERFRAMES_FFPROBE_PATH, fullProbe);
  assert.ok(env.PATH.startsWith(fullDir));
});

test("ffmpeg-resolver: buildFfmpegEnv throws clear error when no candidate provides libx264 (DEF-05)", (t) => {
  const emptyDir = withTempDir(t, "vct-ff-missing-");
  assert.throws(
    () => buildFfmpegEnv({
      baseEnv: { PATH: emptyDir },
      platform: process.platform,
      spawnSyncFn: () => ({ status: 0, stdout: "" })
    }),
    /libx264/i
  );
});

test("computeRenderTimeoutMs: scales linearly (5 min = 33 min ceiling) and validates options", () => {
  assert.equal(computeRenderTimeoutMs(10), 600_000);
  assert.equal(computeRenderTimeoutMs(300), 1_980_000); // 33 min
  assert.equal(computeRenderTimeoutMs(10_000), 7_200_000); // 2h cap
  assert.throws(() => computeRenderTimeoutMs(60, { minTimeoutMs: -1 }), TypeError);
});

test("execBinaryWithProgress: active output survives past idle window; silent hang kills with stall", async () => {
  const activeRes = await execBinaryWithProgress(
    process.execPath,
    ["-e", "let n=0; const t=setInterval(()=>{ console.log('@hf-progress '+(++n)); if(n>=5){ clearInterval(t); } }, 150);"],
    { timeoutMs: 5000, idleTimeoutMs: 600 }
  );
  assert.equal(activeRes.exitCode, 0);
  assert.ok(activeRes.stdout.includes("@hf-progress 5"));

  await assert.rejects(
    () => execBinaryWithProgress(process.execPath, ["-e", "setTimeout(()=>{}, 5000);"], { timeoutMs: 5000, idleTimeoutMs: 250 }),
    (err) => err.timeoutKind === "stall" && err.message.includes("stall")
  );
});

test("resolveNodeScriptBinary: resolves local node_modules script and returns null when absent", (t) => {
  const tmpRoot = withTempDir(t, "vct-node-bin-");
  const cliFile = path.join(tmpRoot, "node_modules", "hyperframes", "bin", "hyperframes.mjs");
  fs.mkdirSync(path.dirname(cliFile), { recursive: true });
  fs.writeFileSync(cliFile, "// cli");
  const subDir = path.join(tmpRoot, "projects", "demo");
  fs.mkdirSync(subDir, { recursive: true });

  assert.equal(resolveNodeScriptBinary, resolveNodeScriptBinaryDirect);
  assert.equal(resolveNodeScriptBinary("hyperframes", path.join("bin", "hyperframes.mjs"), { cwd: subDir }), cliFile);
  assert.equal(resolveNodeScriptBinary("nonexistent-pkg-xyz", "bin/cli.mjs", { cwd: subDir }), null);
});

test("resolveNodeScriptBinary: falls back to global npm_config_prefix and respects allowGlobal: false", (t) => {
  const localRoot = withTempDir(t, "vct-node-local-");
  const prefixRoot = withTempDir(t, "vct-node-prefix-");
  const globalNm = process.platform === "win32"
    ? path.join(prefixRoot, "node_modules")
    : path.join(prefixRoot, "lib", "node_modules");
  const globalCli = path.join(globalNm, "synthetic-global-pkg", "bin", "cli.mjs");
  fs.mkdirSync(path.dirname(globalCli), { recursive: true });
  fs.writeFileSync(globalCli, "// global cli");

  const prevPrefix = process.env.npm_config_prefix;
  process.env.npm_config_prefix = prefixRoot;
  t.after(() => {
    if (prevPrefix === undefined) {
      delete process.env.npm_config_prefix;
    } else {
      process.env.npm_config_prefix = prevPrefix;
    }
  });

  assert.equal(
    resolveNodeScriptBinary("synthetic-global-pkg", path.join("bin", "cli.mjs"), { cwd: localRoot, allowGlobal: false }),
    null
  );
  assert.equal(
    resolveNodeScriptBinary("synthetic-global-pkg", path.join("bin", "cli.mjs"), { cwd: localRoot }),
    globalCli
  );
});

test("resolveNodeScriptBinary: rejects traversal, absolute paths, null bytes, invalid types, and symlink escapes", (t) => {
  const tmpRoot = withTempDir(t, "vct-node-sec-");
  const nmDir = path.join(tmpRoot, "node_modules");
  fs.mkdirSync(nmDir, { recursive: true });

  assert.throws(() => resolveNodeScriptBinary("", "bin/cli.mjs", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary("pkg", "   ", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary(123, "bin/cli.mjs", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary("pkg", null, { cwd: tmpRoot }), TypeError);

  // Path traversal in pkgName and relBin
  assert.throws(() => resolveNodeScriptBinary("../outside", "cli.mjs", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary("pkg/../other", "cli.mjs", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary("pkg", "../../outside.mjs", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary("pkg", "bin\\..\\..\\outside.mjs", { cwd: tmpRoot }), TypeError);

  // Absolute, Windows drive, and UNC/rooted prefixes
  assert.throws(() => resolveNodeScriptBinary("/etc/passwd", "cli.mjs", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary("pkg", "/abs/cli.mjs", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary("C:\\Windows\\System32", "cli.mjs", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary("pkg", "D:/scripts/cli.mjs", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary("\\\\server\\share\\pkg", "cli.mjs", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary("pkg", "\\root\\cli.mjs", { cwd: tmpRoot }), TypeError);

  // Null bytes
  assert.throws(() => resolveNodeScriptBinary("pkg\0evil", "cli.mjs", { cwd: tmpRoot }), TypeError);
  assert.throws(() => resolveNodeScriptBinary("pkg", "bin/cli.mjs\0.txt", { cwd: tmpRoot }), TypeError);

  // Symlink escape check (best-effort when OS allows symlinks)
  const outsideFile = path.join(tmpRoot, "outside.mjs");
  fs.writeFileSync(outsideFile, "// outside");
  const pkgBinDir = path.join(nmDir, "escaped-pkg", "bin");
  fs.mkdirSync(pkgBinDir, { recursive: true });
  const linkPath = path.join(pkgBinDir, "cli.mjs");
  let symlinkCreated = false;
  try {
    fs.symlinkSync(outsideFile, linkPath, "file");
    symlinkCreated = true;
  } catch (err) {
    if (err.code !== "EPERM" && err.code !== "EACCES") throw err;
  }
  if (symlinkCreated) {
    assert.throws(
      () => resolveNodeScriptBinary("escaped-pkg", "bin/cli.mjs", { cwd: tmpRoot }),
      TypeError
    );
  }
});

test("buildRenderPlan preserves durationSec for resolveRenderTimeoutMs scaling (DEF-05)", (t) => {
  const tmpRoot = withTempDir(t, "vct-plan-dur-");
  const entry = path.join(tmpRoot, "index.html");
  fs.writeFileSync(entry, "<html></html>", "utf8");
  const plan = buildRenderPlan({
    engine: "hyperframes",
    cwd: tmpRoot,
    entry: "index.html",
    outPath: "out.mp4",
    durationSec: 300
  });
  assert.equal(plan.durationSec, 300);
  const timeoutMs = resolveRenderTimeoutMs(plan, {});
  const expected = computeRenderTimeoutMs(300, {
    minTimeoutMs: DEFAULT_LONG_TIMEOUT_MS,
    msPerVideoSec: 8000,
    overheadMs: 180000,
    maxTimeoutMs: 7_200_000
  });
  assert.equal(timeoutMs, expected);
});

test("execBinaryWithProgress rejects cleanly and terminates child when onProgress throws (DEF-09)", async (t) => {
  const tmpRoot = withTempDir(t, "vct-onprog-kill-");
  const sentinelPath = path.join(tmpRoot, "survived.txt");
  const startedAt = Date.now();
  await assert.rejects(
    () => execBinaryWithProgress(
      process.execPath,
      [
        "-e",
        `const fs = require('node:fs'); console.log('first'); setTimeout(() => fs.writeFileSync(${JSON.stringify(sentinelPath)}, 'alive'), 800);`
      ],
      {
        timeoutMs: 3000,
        idleTimeoutMs: 1000,
        onProgress: () => { throw new Error("progress consumer boom"); }
      }
    ),
    /progress consumer boom/
  );
  const elapsedMs = Date.now() - startedAt;
  assert.ok(elapsedMs < 750, `Expected child to terminate quickly after onProgress throw, took ${elapsedMs}ms`);
  await new Promise((resolve) => setTimeout(resolve, 900));
  assert.equal(fs.existsSync(sentinelPath), false, "Child process must be terminated before writing sentinel file");
});
