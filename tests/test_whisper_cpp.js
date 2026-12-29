import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  WHISPER_CPP_DTW_PRESETS, WHISPER_CPP_HF_BASE, WHISPER_CPP_MODEL_FILES, WHISPER_CPP_RELEASE_BASE,
  WHISPER_CPP_VERSION, ensureWhisperCppModel, findWhisperCppBinary, findWhisperCppModel,
  installWhisperCppVulkan, parseWhisperCppBackendFromLogs, parseWhisperCppJsonOutput,
  probeWhisperCppInstallation, resolveWhisperCppDtwPreset, runWhisperAlignment,
  runWhisperCppPerSegment, runWhisperCppTranscribe, selectBestWhisperModel, selectWhisperCppReleaseAsset
} from "../lib/index.js";
import { probeWhisperCppAssets } from "../lib/doctor-bins.js";

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-whisper-cpp-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function withTempDirAsync(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-whisper-cpp-"));
  try {
    return await fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeNonEmpty(filePath, content = "x") {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
  return filePath;
}

function write16kMonoWav(filePath, durationSec = 0.25) {
  const sampleRate = 16000;
  const numSamples = Math.max(1, Math.round(sampleRate * durationSec));
  const dataBytes = numSamples * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(dataBytes, 40);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, buf);
  return filePath;
}

test("parseWhisperCppJsonOutput glues subwords, strips special tokens, keeps punctuation, and handles UTF-8 BOM", () => {
  const payload = {
    result: { language: "en" },
    transcription: [
      {
        tokens: [
          { text: "[_BEG_]", offsets: { from: 0, to: 0 }, p: 0.99 },
          { text: " Run", offsets: { from: 100, to: 300 }, p: 0.9 },
          { text: " FF", offsets: { from: 320, to: 450 }, p: 0.8 },
          { text: "mpeg", offsets: { from: 450, to: 700 }, p: 0.6 },
          { text: ",", offsets: { from: 700, to: 760 }, p: 0.95 },
          { text: "[_TT_150]", offsets: { from: 760, to: 760 }, p: 1.0 },
          { text: " fast", offsets: { from: 800, to: 1100 }, p: 0.92 },
          { text: ".", offsets: { from: 1100, to: 1140 }, p: 0.98 },
          { text: "[_EOT_]", offsets: { from: 1140, to: 1140 }, p: 1.0 }
        ]
      }
    ]
  };

  const parsed = parseWhisperCppJsonOutput(`\uFEFF${JSON.stringify(payload)}`, {
    fallbackModelName: "turbo",
    backend: "vulkan"
  });

  assert.equal(parsed.engine, "whisper.cpp");
  assert.equal(parsed.backend, "vulkan");
  assert.equal(parsed.model, "turbo");
  assert.equal(parsed.language, "en");
  assert.equal(parsed.durationSec, 1.14);
  assert.equal(parsed.text, "Run FFmpeg, fast.");
  assert.deepEqual(
    parsed.words.map((w) => w.word),
    ["Run", "FFmpeg,", "fast."]
  );
  assert.equal(parsed.words[1].startSec, 0.32);
  assert.equal(parsed.words[1].endSec, 0.76);
  assert.equal(parsed.words[1].probability, 0.783);
  assert.throws(() => parseWhisperCppJsonOutput("{not-json"), /Malformed whisper\.cpp JSON/);
  assert.throws(() => parseWhisperCppJsonOutput("[]"), TypeError);
});

test("findWhisperCppBinary prefers env/config overrides, then engine whisper-cli over main, then PATH", () => {
  withTempDir((root) => {
    const engineDir = path.join(root, "engines");
    const mainExe = writeNonEmpty(path.join(engineDir, "v1.8.4", "win32-vulkan", "main.exe"));
    const cliExe = writeNonEmpty(path.join(engineDir, "v1.8.4", "win32-vulkan", "Release", "whisper-cli.exe"));
    const cfgExe = writeNonEmpty(path.join(root, "cfg", "whisper-cli.exe"));
    const envExe = writeNonEmpty(path.join(root, "env", "whisper-cli.exe"));
    const pathExe = writeNonEmpty(path.join(root, "path", "whisper-cli.exe"));

    assert.equal(
      findWhisperCppBinary({ config: { whisperCppDir: engineDir }, env: {}, platform: "win32", pathFinder: () => null }).path,
      cliExe
    );
    fs.rmSync(cliExe, { force: true });
    assert.equal(
      findWhisperCppBinary({ config: { whisperCppDir: engineDir }, env: {}, platform: "win32", pathFinder: () => null }).path,
      mainExe
    );
    assert.equal(
      findWhisperCppBinary({ config: { whisperCppPath: cfgExe, whisperCppDir: engineDir }, env: {}, platform: "win32" }).source,
      "config"
    );
    assert.equal(
      findWhisperCppBinary({
        config: { whisperCppPath: cfgExe, whisperCppDir: engineDir },
        env: { VCT_WHISPER_CPP_BIN: envExe },
        platform: "win32"
      }).source,
      "env"
    );
    assert.equal(
      findWhisperCppBinary({
        config: { whisperCppDir: path.join(root, "missing") },
        env: {},
        platform: "win32",
        pathFinder: () => pathExe
      }).source,
      "path"
    );
    assert.equal(
      findWhisperCppBinary({ config: { whisperCppDir: path.join(root, "missing") }, env: {}, pathFinder: () => null }),
      null
    );
  });
});

test("findWhisperCppModel maps canonical GGML filenames, checks .en variants, and ignores empty files", () => {
  withTempDir((root) => {
    assert.equal(WHISPER_CPP_MODEL_FILES.turbo, "ggml-large-v3-turbo.bin");
    assert.equal(WHISPER_CPP_MODEL_FILES["large-v3"], "ggml-large-v3.bin");
    const env = { VCT_WHISPER_MODELS_DIR: root };

    const turboPath = writeNonEmpty(path.join(root, "ggml-large-v3-turbo.bin"), "weights");
    assert.equal(findWhisperCppModel("turbo", { env }).path, turboPath);

    const medEnPath = writeNonEmpty(path.join(root, "ggml-medium.en.bin"), "weights");
    assert.equal(findWhisperCppModel("medium", { env }).path, medEnPath);

    writeNonEmpty(path.join(root, "ggml-small.bin"), "");
    assert.equal(findWhisperCppModel("small", { env }), null);
    assert.equal(findWhisperCppModel("unknown-model", { env }), null);
  });
});

test("selectWhisperCppReleaseAsset returns verified multi-backend URLs and fails fast on unsupported targets", () => {
  const winVk = selectWhisperCppReleaseAsset({ platform: "win32", arch: "x64", backend: "vulkan" });
  assert.equal(winVk.tag, WHISPER_CPP_VERSION);
  assert.equal(winVk.archiveName, "whisper-v1.8.4-windows-vulkan-x64.zip");
  assert.equal(winVk.url, `${WHISPER_CPP_RELEASE_BASE}/whisper-v1.8.4-windows-vulkan-x64.zip`);

  const macMetal = selectWhisperCppReleaseAsset({ platform: "darwin", arch: "arm64", backend: "auto" });
  assert.equal(macMetal.backend, "metal");
  assert.equal(macMetal.archiveName, "whisper-v1.8.4-darwin-metal-arm64.tar.gz");

  assert.throws(
    () => selectWhisperCppReleaseAsset({ platform: "freebsd", arch: "arm64", backend: "vulkan" }),
    /No prebuilt whisper\.cpp release asset configured/
  );
});

test("installWhisperCppVulkan and ensureWhisperCppModel reuse downloader/extractor cleanly in isolated temp dirs", async () => {
  await withTempDirAsync(async (root) => {
    const binDir = path.join(root, "engines");
    const modelsDir = path.join(root, "models");
    let dlUrl = null;
    const installRes = await installWhisperCppVulkan({
      platform: "win32",
      arch: "x64",
      backend: "vulkan",
      binDir,
      downloader: async (url, dest) => {
        dlUrl = url;
        writeNonEmpty(dest, "zip-bytes");
        return { path: dest, bytesWritten: 9 };
      },
      extractor: async (_archive, stageDir) => {
        writeNonEmpty(path.join(stageDir, "whisper-cli.exe"), "bin");
        writeNonEmpty(path.join(stageDir, "ggml-vulkan.dll"), "dll");
      }
    });
    assert.equal(installRes.downloaded, true);
    assert.equal(dlUrl, `${WHISPER_CPP_RELEASE_BASE}/whisper-v1.8.4-windows-vulkan-x64.zip`);
    assert.equal(fs.existsSync(installRes.binaryPath), true);

    const modelRes = await ensureWhisperCppModel("turbo", {
      modelsDir,
      downloader: async (url, dest) => {
        assert.equal(url, `${WHISPER_CPP_HF_BASE}/ggml-large-v3-turbo.bin`);
        writeNonEmpty(dest, "ggml");
        return { path: dest, bytesWritten: 4 };
      }
    });
    assert.equal(modelRes.downloaded, true);
    const cachedRes = await ensureWhisperCppModel("turbo", {
      modelsDir,
      downloader: async () => { throw new Error("should not re-download cached model"); }
    });
    assert.equal(cachedRes.downloaded, false);
  });
});

test("runWhisperCppTranscribe validates inputs, parses BOM JSON, detects backend logs, and removes temp wav", async () => {
  await withTempDirAsync(async (root) => {
    const wav16k = write16kMonoWav(path.join(root, "audio16k.wav"));
    const nonWav = writeNonEmpty(path.join(root, "audio.mp3"), "mp3");
    const modelPath = writeNonEmpty(path.join(root, "ggml-large-v3-turbo.bin"), "m");
    const binPath = writeNonEmpty(path.join(root, "whisper-cli.exe"), "b");
    const outBase = path.join(root, "out", "result");

    await assert.rejects(() => runWhisperCppTranscribe({ audioPath: path.join(root, "missing.wav"), modelPath, binaryPath: binPath, outputBasePath: outBase }), /audio file not found/);
    await assert.rejects(() => runWhisperCppTranscribe({ audioPath: wav16k, modelPath: path.join(root, "missing.bin"), binaryPath: binPath, outputBasePath: outBase }), /GGML model not found/);
    await assert.rejects(() => runWhisperCppTranscribe({ audioPath: wav16k, modelPath, binaryPath: path.join(root, "missing.exe"), outputBasePath: outBase }), /binary not found/);

    const calls = [];
    const res = await runWhisperCppTranscribe({
      audioPath: nonWav,
      modelPath,
      binaryPath: binPath,
      language: "en",
      initialPrompt: "FFmpeg HyperFrames",
      outputBasePath: outBase,
      useGpu: false,
      ffmpegResolver: () => ({ path: "ffmpeg-mock" }),
      execProgressFn: async (cmd, args) => {
        calls.push({ cmd, args });
        if (cmd === "ffmpeg-mock") {
          const tmpOut = args[args.length - 1];
          write16kMonoWav(tmpOut);
          return { stdout: "", stderr: "", exitCode: 0 };
        }
        writeNonEmpty(
          `${outBase}.json`,
          `\uFEFF${JSON.stringify({
            result: { language: "en" },
            transcription: [{ tokens: [{ text: " Hello", offsets: { from: 0, to: 400 }, p: 0.95 }] }]
          })}`
        );
        return { stdout: "", stderr: "ggml_vulkan: Found 1 Vulkan devices:\n", exitCode: 0 };
      }
    });

    assert.equal(calls.length, 2);
    assert.equal(calls[0].cmd, "ffmpeg-mock");
    assert.equal(calls[1].args.includes("-nfa"), true);
    assert.equal(calls[1].args.includes("-dtw"), true);
    assert.equal(calls[1].args[calls[1].args.indexOf("-dtw") + 1], "large.v3.turbo");
    assert.equal(calls[1].args.includes("-sow"), true);
    assert.equal(calls[1].args.includes("-sns"), true);
    assert.equal(calls[1].args.includes("--prompt"), true);
    assert.equal(calls[1].args.includes("-ng"), true);
    assert.equal(res.backend, "vulkan");
    assert.equal(res.modelName, "large-v3-turbo");
    assert.equal(res.dtwPreset, "large.v3.turbo");
    assert.equal(res.words[0].word, "Hello");
    assert.equal(fs.existsSync(`${outBase}.16k_mono.wav`), false);
    assert.equal(parseWhisperCppBackendFromLogs("ggml_metal_init"), "metal");
    assert.equal(parseWhisperCppBackendFromLogs("plain cpu run"), "cpu");
  });
});

test("selectBestWhisperModel promotes Vulkan >= 10GB to large-v3 and >= 6GB to turbo for whisper.cpp", () => {
  assert.equal(
    selectBestWhisperModel({ hasVulkan: true, gpuVramGb: 16, whisperBackend: "whisper.cpp" }),
    "large-v3"
  );
  assert.equal(
    selectBestWhisperModel({ hasVulkan: true, gpuVramGb: 8, whisperCppAvailable: true }),
    "turbo"
  );
  assert.equal(
    selectBestWhisperModel({ hasVulkan: true, gpuVramGb: 16, cpuCores: 4, totalRamGb: 8 }),
    "base"
  );
});

test("runWhisperAlignment prefers whisper.cpp in auto mode, reconciles canonical captions, and falls back cleanly", async () => {
  await withTempDirAsync(async (root) => {
    const voDir = path.join(root, "voiceover");
    const wavPath = write16kMonoWav(path.join(voDir, "master.wav"));
    const segments = [{ id: "s1", text: "Hello FFmpeg!" }];
    const cppBin = { path: writeNonEmpty(path.join(root, "whisper-cli.exe"), "b"), source: "engine", libDirs: [] };
    const cppModel = { modelName: "large-v3", fileName: "ggml-large-v3.bin", path: writeNonEmpty(path.join(root, "ggml-large-v3.bin"), "m"), sizeBytes: 1 };

    const aligned = await runWhisperAlignment({
      masterWavPath: wavPath,
      voiceoverDir: voDir,
      cwd: root,
      config: { whisperModel: "large-v3", whisperBackend: "auto" },
      segments,
      whisperCppBinaryFinder: () => cppBin,
      whisperCppModelFinder: () => cppModel,
      whisperModelResolver: async () => "large-v3",
      whisperCppRunner: async () => ({
        engine: "whisper.cpp",
        backend: "vulkan",
        model: "large-v3",
        language: "en",
        durationSec: 1.0,
        text: "Hello F F M P E G",
        words: [
          { word: "Hello", startSec: 0.0, endSec: 0.4, start: 0.0, end: 0.4, probability: 0.99 },
          { word: "ffmpeg", startSec: 0.42, endSec: 0.95, start: 0.42, end: 0.95, probability: 0.92 }
        ]
      })
    });

    assert.equal(aligned.backend, "whisper.cpp (vulkan)");
    assert.equal(aligned.model, "large-v3");
    assert.equal(aligned.alignedToScript, true);
    const wordsDoc = JSON.parse(fs.readFileSync(path.join(voDir, "words.json"), "utf8"));
    assert.equal(wordsDoc.canonicalProjected, true);
    assert.equal(fs.existsSync(path.join(voDir, "words.raw-whisper.json")), true);
    assert.equal(fs.existsSync(path.join(voDir, "captions.srt")), true);

    await assert.rejects(
      () =>
        runWhisperAlignment({
          masterWavPath: wavPath,
          voiceoverDir: voDir,
          cwd: root,
          config: { whisperBackend: "whisper.cpp", whisperModel: "turbo" },
          whisperCppBinaryFinder: () => null,
          whisperCppModelFinder: () => null,
          whisperModelResolver: async () => "turbo"
        }),
      /whisper\.cpp backend requested/
    );

    const probe = probeWhisperCppAssets({ whisperCppDir: path.join(root, "none"), whisperModelsDir: path.join(root, "none") });
    assert.equal(probe.binaryFound, false);
    assert.equal(probe.modelsFound, false);
    assert.equal(typeof probeWhisperCppInstallation, "function");
  });
});

test("runWhisperAlignment auto mode falls back down GGML tier list to installed turbo when large-v3 is missing", async () => {
  await withTempDirAsync(async (root) => {
    const voDir = path.join(root, "voiceover");
    const wavPath = write16kMonoWav(path.join(voDir, "master.wav"));
    const cppBin = { path: writeNonEmpty(path.join(root, "whisper-cli.exe"), "b"), source: "engine", libDirs: [] };
    const turboModel = { modelName: "turbo", fileName: "ggml-large-v3-turbo.bin", path: writeNonEmpty(path.join(root, "ggml-large-v3-turbo.bin"), "m"), sizeBytes: 1 };
    const checkedModels = [];
    const aligned = await runWhisperAlignment({
      masterWavPath: wavPath,
      voiceoverDir: voDir,
      cwd: root,
      config: { whisperModel: "auto", whisperBackend: "auto" },
      segments: [{ id: "s1", text: "Hello world!" }],
      whisperCppBinaryFinder: () => cppBin,
      whisperCppModelFinder: (model) => {
        checkedModels.push(model);
        return model === "turbo" ? turboModel : null;
      },
      whisperModelResolver: async () => "large-v3",
      whisperCppRunner: async (opts) => {
        assert.equal(opts.modelPath, turboModel.path);
        return {
          engine: "whisper.cpp",
          backend: "vulkan",
          model: "turbo",
          language: "en",
          durationSec: 1.0,
          text: "Hello world",
          words: [
            { word: "Hello", startSec: 0.0, endSec: 0.4, start: 0.0, end: 0.4, probability: 0.99 },
            { word: "world", startSec: 0.45, endSec: 0.9, start: 0.45, end: 0.9, probability: 0.98 }
          ]
        };
      }
    });
    assert.deepEqual(checkedModels, ["large-v3", "turbo"]);
    assert.equal(aligned.backend, "whisper.cpp (vulkan)");
    assert.equal(aligned.model, "turbo");
  });
});

test("WHISPER_CPP_DTW_PRESETS maps every supported model and parseWhisperCppJsonOutput drops zero-duration/duplicate tokens", () => {
  assert.equal(WHISPER_CPP_DTW_PRESETS.turbo, "large.v3.turbo");
  assert.equal(WHISPER_CPP_DTW_PRESETS["large-v3-turbo"], "large.v3.turbo");
  assert.equal(WHISPER_CPP_DTW_PRESETS["large-v3"], "large.v3");
  assert.equal(WHISPER_CPP_DTW_PRESETS["medium.en"], "medium.en");
  assert.equal(WHISPER_CPP_DTW_PRESETS.tiny, "tiny");
  assert.equal(resolveWhisperCppDtwPreset(null, "/models/ggml-large-v3-turbo.bin"), "large.v3.turbo");
  assert.equal(resolveWhisperCppDtwPreset("turbo"), "large.v3.turbo");
  assert.equal(resolveWhisperCppDtwPreset("unknown-model"), null);
  const parsed = parseWhisperCppJsonOutput({
    result: { language: "en" },
    transcription: [{ tokens: [
      { text: " Finding", offsets: { from: 170, to: 470 }, p: 0.9 },
      { text: " ghost", offsets: { from: 470, to: 470 }, p: 0.1 },
      { text: " useful", offsets: { from: 450, to: 870 }, p: 0.95 },
      { text: " dup", offsets: { from: 800, to: 870 }, p: 0.2 }
    ] }]
  });
  assert.deepEqual(parsed.words.map((w) => w.word), ["Finding", "useful"]);
  assert.equal(parsed.words[1].startSec, 0.47);
  assert.equal(parsed.words[1].endSec, 0.87);
  assert.ok(parsed.words.every((w) => w.endSec > w.startSec));
});

test("runWhisperCppPerSegment offsets words by startSec, clamps to bounds, omits --prompt, and cleans temp dir", async () => {
  await withTempDirAsync(async (root) => {
    const seg1Wav = write16kMonoWav(path.join(root, "s01a.wav"), 2.0);
    const seg2Wav = writeNonEmpty(path.join(root, "s01b.mp3"), "mp3");
    const modelPath = writeNonEmpty(path.join(root, "ggml-large-v3-turbo.bin"), "m");
    const binPath = writeNonEmpty(path.join(root, "whisper-cli.exe"), "b");
    const cliCalls = [];
    const seenTempDirs = new Set();
    const res = await runWhisperCppPerSegment({
      segments: [
        { id: "s01a", audioPath: seg1Wav, startSec: 0, endSec: 2.0 },
        { id: "s01b", audioPath: seg2Wav, startSec: 2.5, endSec: 4.5 }
      ],
      modelPath, binaryPath: binPath, language: "en", ffmpegResolver: () => ({ path: "ffmpeg-mock" }),
      execProgressFn: async (cmd, args) => {
        if (cmd === "ffmpeg-mock") {
          const outWav = args[args.length - 1];
          seenTempDirs.add(path.dirname(outWav));
          write16kMonoWav(outWav, 2.0);
          return { stdout: "", stderr: "", exitCode: 0 };
        }
        const outBase = args[args.indexOf("-of") + 1];
        seenTempDirs.add(path.dirname(outBase));
        cliCalls.push({ cmd, args });
        const tokens = cliCalls.length === 1
          ? [{ text: " Finding", offsets: { from: 170, to: 470 }, p: 0.9 }, { text: " zero", offsets: { from: 470, to: 470 }, p: 0.5 }, { text: " useful", offsets: { from: 470, to: 870 }, p: 0.92 }, { text: " overshoot", offsets: { from: 1800, to: 2600 }, p: 0.88 }]
          : [{ text: " Google", offsets: { from: 100, to: 500 }, p: 0.95 }, { text: " antigravity", offsets: { from: 500, to: 1100 }, p: 0.93 }];
        writeNonEmpty(`${outBase}.json`, JSON.stringify({ result: { language: "en" }, transcription: [{ tokens }] }));
        return { stdout: "", stderr: "ggml_vulkan: Found 1 Vulkan devices\n", exitCode: 0 };
      }
    });
    assert.equal(cliCalls.length, 2);
    for (const call of cliCalls) {
      assert.equal(call.args.includes("-nfa"), true);
      assert.equal(call.args[call.args.indexOf("-dtw") + 1], "large.v3.turbo");
      assert.equal(call.args.includes("-sow"), true);
      assert.equal(call.args.includes("-sns"), true);
      assert.equal(call.args.includes("--prompt"), false);
    }
    assert.equal(res.mode, "per-segment-dtw"); assert.equal(res.backend, "vulkan"); assert.equal(res.segmentCount, 2); assert.equal(res.dtwPreset, "large.v3.turbo");
    assert.deepEqual(res.words.map((w) => w.word), ["Finding", "useful", "overshoot", "Google", "antigravity"]);
    assert.equal(res.words[0].startSec, 0.17); assert.equal(res.words[0].endSec, 0.47);
    assert.equal(res.words[2].endSec, 2.0); assert.equal(res.words[3].startSec, 2.6); assert.equal(res.words[4].endSec, 3.6);
    assert.ok(res.words.every((w) => w.endSec > w.startSec));
    for (const d of seenTempDirs) assert.equal(fs.existsSync(d), false);
  });
});

test("runWhisperAlignment automatically selects per-segment DTW runner when manifestSegments exist on disk", async () => {
  await withTempDirAsync(async (root) => {
    const voDir = path.join(root, "voiceover");
    const wavPath = write16kMonoWav(path.join(voDir, "master.wav"), 2.0);
    const segWav = write16kMonoWav(path.join(voDir, "s01a.wav"), 1.5);
    const cppBin = { path: writeNonEmpty(path.join(root, "whisper-cli.exe"), "b"), source: "engine", libDirs: [] };
    const turboModel = { modelName: "turbo", fileName: "ggml-large-v3-turbo.bin", path: writeNonEmpty(path.join(root, "ggml-large-v3-turbo.bin"), "m"), sizeBytes: 1 };
    let usedPerSeg = false;
    const aligned = await runWhisperAlignment({
      masterWavPath: wavPath, voiceoverDir: voDir, cwd: root, config: { whisperModel: "turbo", whisperBackend: "auto" },
      segments: [{ id: "s01a", text: "Hello world!" }], manifestSegments: [{ id: "s01a", audioPath: segWav, startSec: 0, endSec: 1.5 }],
      whisperCppBinaryFinder: () => cppBin, whisperCppModelFinder: () => turboModel, whisperModelResolver: async () => "turbo",
      whisperCppPerSegmentRunner: async (opts) => {
        usedPerSeg = true; assert.equal(opts.enableDtw, true); assert.equal(opts.modelName, "turbo");
        return { engine: "whisper.cpp", backend: "vulkan", model: "turbo", language: "en", durationSec: 1.5, text: "Hello world",
          words: [{ word: "Hello", startSec: 0.1, endSec: 0.5, start: 0.1, end: 0.5, probability: 0.99 }, { word: "world", startSec: 0.52, endSec: 1.1, start: 0.52, end: 1.1, probability: 0.98 }] };
      },
      whisperCppRunner: async () => { throw new Error("should not call single-file runner when segment WAVs exist"); }
    });
    assert.equal(usedPerSeg, true);
    assert.equal(aligned.backend, "whisper.cpp (vulkan)");
  });
});
