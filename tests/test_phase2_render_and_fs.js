import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assertPathInsideDir,
  assertRegularNonSymlinkFile,
  assertSafeSlug,
  readJsonFile,
  removeStaleSceneFiles,
  writeFileAtomic,
  writeJsonAtomic
} from "../lib/fs-safe.js";
import { buildRenderPlan, executeRenderPlan } from "../lib/render-adapters.js";
import { getLibx264InstallHint } from "../lib/ffmpeg-resolver.js";
import { runDoctor } from "../lib/doctor.js";

async function removeDirWithRetry(dirPath, { maxAttempts = 20, delayMs = 50 } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch (err) {
      const retryable = err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "ENOTEMPTY";
      if (!retryable || attempt === maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

function makeTempDir(t, prefix = "vct-p2-fs-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(async () => {
    await removeDirWithRetry(dir);
  });
  return dir;
}

function tryCreateDirLink(targetDir, linkPath) {
  const linkType = process.platform === "win32" ? "junction" : "dir";
  fs.symlinkSync(targetDir, linkPath, linkType);
}

// ---------------------------------------------------------------------------
// 1. fs-safe.js
// ---------------------------------------------------------------------------
test("fs-safe: assertPathInsideDir enforces containment and rejects escapes/symlinks", (t) => {
  const root = makeTempDir(t);
  const base = path.join(root, "base");
  const outside = path.join(root, "outside");
  fs.mkdirSync(base, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });

  const nested = assertPathInsideDir(base, path.join("compositions", "scene-1.html"), "scene");
  assert.ok(nested.endsWith(path.join("compositions", "scene-1.html")));

  assert.throws(() => assertPathInsideDir("", "a.txt"), TypeError);
  assert.throws(() => assertPathInsideDir(base, ""), TypeError);
  assert.throws(() => assertPathInsideDir(base, "../outside/secret.txt", "scene"), /escapes base directory/);
  assert.throws(() => assertPathInsideDir(base, path.join(outside, "secret.txt"), "scene"), /escapes base directory/);
  assert.throws(() => assertPathInsideDir(base, base, "scene"), /escapes base directory/);

  const junction = path.join(base, "link-out");
  tryCreateDirLink(outside, junction);
  assert.throws(() => assertPathInsideDir(base, path.join("link-out", "file.txt"), "scene"), /Refusing symlink\/junction/);
});

test("fs-safe: assertRegularNonSymlinkFile rejects missing, empty, dir, and symlink", (t) => {
  const root = makeTempDir(t);
  const file = path.join(root, "ok.txt");
  const empty = path.join(root, "empty.txt");
  const sub = path.join(root, "subdir");
  fs.writeFileSync(file, "hello");
  fs.writeFileSync(empty, "");
  fs.mkdirSync(sub);

  assert.equal(assertRegularNonSymlinkFile(file).size, 5);
  assert.equal(assertRegularNonSymlinkFile(empty, "empty", { allowEmpty: true }).size, 0);
  assert.throws(() => assertRegularNonSymlinkFile(""), TypeError);
  assert.throws(() => assertRegularNonSymlinkFile(path.join(root, "nope.txt")), /Required file missing/);
  assert.throws(() => assertRegularNonSymlinkFile(empty), /Required file is empty/);
  assert.throws(() => assertRegularNonSymlinkFile(sub), /Expected regular file/);

  const link = path.join(root, "link-dir");
  tryCreateDirLink(sub, link);
  assert.throws(() => assertRegularNonSymlinkFile(link), /Refusing symlink\/junction/);
});

test("fs-safe: writeFileAtomic writes cleanly, refuses non-files/symlinks, and cleans temp on error", (t) => {
  const root = makeTempDir(t);
  const target = path.join(root, "nested", "data.txt");
  const writtenPath = writeFileAtomic(target, "v1", "utf8");
  assert.equal(writtenPath, path.resolve(target));
  assert.equal(fs.readFileSync(target, "utf8"), "v1");

  writeFileAtomic(target, "v2", "utf8");
  assert.equal(fs.readFileSync(target, "utf8"), "v2");

  const dirTarget = path.join(root, "a-dir");
  fs.mkdirSync(dirTarget);
  assert.throws(() => writeFileAtomic(dirTarget, "nope"), /Refusing to atomically overwrite non-file/);
  assert.throws(() => writeFileAtomic(""), TypeError);

  const linkTarget = path.join(root, "sym-dir");
  tryCreateDirLink(dirTarget, linkTarget);
  assert.throws(() => writeFileAtomic(linkTarget, "nope"), /Refusing to atomically overwrite symlink/);

  const origRename = fs.renameSync;
  const failTarget = path.join(root, "fail.txt");
  fs.renameSync = () => {
    throw new Error("simulated rename failure");
  };
  try {
    assert.throws(() => writeFileAtomic(failTarget, "boom", "utf8"), /simulated rename failure/);
  } finally {
    fs.renameSync = origRename;
  }
  const leftovers = fs.readdirSync(root).filter((f) => f.includes(".tmp"));
  assert.deepEqual(leftovers, []);
});

test("fs-safe: readJsonFile and writeJsonAtomic handle BOM, round-trip, and malformed JSON", (t) => {
  const root = makeTempDir(t);
  const jsonPath = path.join(root, "cfg.json");
  writeJsonAtomic(jsonPath, { alpha: 1, nested: { ok: true } });
  assert.deepEqual(readJsonFile(jsonPath), { alpha: 1, nested: { ok: true } });

  const bomPath = path.join(root, "bom.json");
  fs.writeFileSync(bomPath, '\uFEFF{"bom":true}', "utf8");
  assert.deepEqual(readJsonFile(bomPath), { bom: true });

  const badPath = path.join(root, "bad.json");
  fs.writeFileSync(badPath, "{invalid", "utf8");
  assert.throws(() => readJsonFile(badPath, "config"), /Failed to parse config JSON/);
  assert.throws(() => readJsonFile(""), TypeError);
});

test("fs-safe: assertSafeSlug validates strict ASCII slug contract", () => {
  assert.equal(assertSafeSlug("intro-2026"), "intro-2026");
  assert.equal(assertSafeSlug("  Hero1  "), "Hero1");
  for (const invalid of ["", "   ", "-leading", "../evil", "bad slug", "foo_bar", 42, null]) {
    assert.throws(() => assertSafeSlug(invalid, "series"), TypeError);
  }
});

test("fs-safe: removeStaleSceneFiles prunes stale files, honors keep list, and refuses symlinked dir", (t) => {
  const root = makeTempDir(t);
  const compDir = path.join(root, "compositions");
  fs.mkdirSync(compDir);
  assert.deepEqual(removeStaleSceneFiles(path.join(root, "missing")), { removed: [], kept: [] });

  fs.writeFileSync(path.join(compDir, "scene-01.html"), "<div/>");
  fs.writeFileSync(path.join(compDir, "scene-02.html"), "<div/>");
  fs.writeFileSync(path.join(compDir, "notes.txt"), "keep");

  const result = removeStaleSceneFiles(compDir, ["scene-01.html"], { baseDir: root });
  assert.deepEqual(result.kept, ["scene-01.html"]);
  assert.deepEqual(result.removed, ["scene-02.html"]);
  assert.equal(fs.existsSync(path.join(compDir, "scene-01.html")), true);
  assert.equal(fs.existsSync(path.join(compDir, "scene-02.html")), false);
  assert.equal(fs.existsSync(path.join(compDir, "notes.txt")), true);

  const linkComp = path.join(root, "comp-link");
  tryCreateDirLink(compDir, linkComp);
  assert.throws(() => removeStaleSceneFiles(linkComp, [], { baseDir: root }), /Refusing unsafe compositions directory/);
  assert.throws(() => removeStaleSceneFiles(""), TypeError);
});

// ---------------------------------------------------------------------------
// 2. render-adapters.js
// ---------------------------------------------------------------------------
test("render-adapters: buildRenderPlan handles gpu flag, presets, postScale, and invalid inputs", (t) => {
  const root = makeTempDir(t);
  const indexPath = path.join(root, "index.html");
  fs.writeFileSync(indexPath, "<html></html>");

  const gpuPlan = buildRenderPlan({
    engine: "hyperframes",
    cwd: root,
    entry: root,
    outPath: path.join(root, "out-gpu.mp4"),
    resolution: "1920x1080",
    fps: 30,
    gpu: true,
    platform: "linux"
  });
  assert.equal(gpuPlan.gpu, true);
  assert.ok(gpuPlan.args.includes("--gpu"));
  assert.ok(gpuPlan.args.includes("--browser-gpu"));
  assert.ok(gpuPlan.args.includes("landscape"));
  assert.equal(gpuPlan.postScale, undefined);

  const cpuCustom = buildRenderPlan({
    engine: "hyperframes",
    cwd: root,
    entry: indexPath,
    outPath: path.join(root, "out-cpu.mp4"),
    resolution: "1280x720",
    fps: 24,
    previewSeconds: 5,
    gpu: false,
    platform: "linux"
  });
  assert.equal(cpuCustom.gpu, undefined);
  assert.equal(cpuCustom.args.includes("--gpu"), false);
  assert.equal(cpuCustom.args.includes("--browser-gpu"), false);
  assert.deepEqual(cpuCustom.postScale, { width: 1280, height: 720 });
  assert.ok(cpuCustom.args.includes("--end"));

  assert.throws(() => buildRenderPlan({ engine: "unknown", cwd: root, entry: root, outPath: "out.mp4" }), TypeError);
  assert.throws(() => buildRenderPlan({ engine: "hyperframes", cwd: root, entry: root, outPath: "" }), TypeError);
  assert.throws(() => buildRenderPlan({ engine: "hyperframes", cwd: root, entry: root, outPath: "o.mp4", fps: 0 }), TypeError);
  assert.throws(
    () => buildRenderPlan({ engine: "hyperframes", cwd: root, entry: root, outPath: "o.mp4", previewSeconds: -1 }),
    TypeError
  );
});

test("render-adapters: executeRenderPlan retries once ONLY on genuine GPU error", async (t) => {
  const root = makeTempDir(t);
  fs.writeFileSync(path.join(root, "index.html"), "<html></html>");
  const gpuPlan = buildRenderPlan({
    engine: "hyperframes",
    cwd: root,
    entry: root,
    outPath: path.join(root, "out.mp4"),
    gpu: true,
    platform: "linux"
  });

  // Case 1: genuine GPU error -> exactly 1 CPU retry without GPU flags
  const gpuCalls = [];
  const recovered = await executeRenderPlan(gpuPlan, {
    cwd: root,
    binaryRunner: async (_cmd, args) => {
      gpuCalls.push([...args]);
      if (gpuCalls.length === 1) {
        const err = new Error("render failed: DXGI_ERROR_DEVICE_REMOVED");
        err.stderr = "h264_nvenc encoder error";
        throw err;
      }
      return { stdout: "ok", stderr: "" };
    }
  });
  assert.equal(gpuCalls.length, 2);
  assert.equal(gpuCalls[0].includes("--gpu"), true);
  assert.equal(gpuCalls[1].includes("--gpu"), false);
  assert.equal(gpuCalls[1].includes("--browser-gpu"), false);
  assert.equal(recovered.retriedOnCpu, true);
  assert.match(recovered.gpuFailureMessage, /DXGI_ERROR_DEVICE_REMOVED/);

  // Case 2: GPU error persists on retry -> fails after 2 calls (no loop)
  let doubleFailCalls = 0;
  await assert.rejects(
    () =>
      executeRenderPlan(gpuPlan, {
        cwd: root,
        binaryRunner: async () => {
          doubleFailCalls += 1;
          throw new Error("CUDA_ERROR_OUT_OF_MEMORY");
        }
      }),
    /CUDA_ERROR_OUT_OF_MEMORY/
  );
  assert.equal(doubleFailCalls, 2);

  // Case 3: non-GPU error with benign banner -> zero retries (1 call)
  let nonGpuCalls = 0;
  await assert.rejects(
    () =>
      executeRenderPlan(gpuPlan, {
        cwd: root,
        binaryRunner: async () => {
          nonGpuCalls += 1;
          const err = new Error("compile failed");
          err.stdout = 'GPU: encoder GPU\n@hf-diagnostic {"code":"LINT_ERROR"}';
          throw err;
        }
      }),
    /compile failed/
  );
  assert.equal(nonGpuCalls, 1);

  // Case 4: gpu=false plan failing with GPU error text -> zero retries (1 call)
  const cpuPlan = buildRenderPlan({
    engine: "hyperframes",
    cwd: root,
    entry: root,
    outPath: path.join(root, "out-cpu.mp4"),
    gpu: false,
    platform: "linux"
  });
  let cpuCalls = 0;
  await assert.rejects(
    () =>
      executeRenderPlan(cpuPlan, {
        cwd: root,
        binaryRunner: async () => {
          cpuCalls += 1;
          throw new Error("DXGI_ERROR_DEVICE_REMOVED");
        }
      }),
    /DXGI_ERROR_DEVICE_REMOVED/
  );
  assert.equal(cpuCalls, 1);
});

// ---------------------------------------------------------------------------
// 3. doctor.js (libx264 reporting & hint)
// ---------------------------------------------------------------------------
test("doctor: runDoctor reports runtimes.ffmpeg.libx264=false and install hint when missing", async (t) => {
  const root = makeTempDir(t);
  const report = await runDoctor({
    config: { ffmpegPath: "stripped-ffmpeg" },
    env: { PATH: "" },
    cwd: root,
    pluginRoot: root,
    ttsHardwareDetector: async () => null,
    probeRunner: async (cmd, args) => {
      if (cmd === "stripped-ffmpeg" && args[0] === "-version") {
        return { ok: true, command: cmd, output: "ffmpeg version 6.0", stdout: "ffmpeg version 6.0", stderr: "" };
      }
      if (cmd === "stripped-ffmpeg" && args[0] === "-encoders") {
        return { ok: true, command: cmd, output: "libopenh264", stdout: " V..... libopenh264\n A..... aac\n", stderr: "" };
      }
      if (cmd === "stripped-ffmpeg" && args[0] === "-filters") {
        return { ok: true, command: cmd, output: "subtitles", stdout: " ... subtitles\n", stderr: "" };
      }
      return { ok: false, command: cmd, error: "not found" };
    }
  });

  assert.equal(report.runtimes.ffmpeg.ok, false);
  assert.equal(report.runtimes.ffmpeg.libx264, false);
  assert.ok(report.runtimes.ffmpeg.missingCapabilities.includes("libx264"));
  const expectedHint = getLibx264InstallHint(process.platform);
  assert.ok(
    report.recommendations.some((rec) => rec.includes("missing libx264") && rec.includes(expectedHint)),
    `expected libx264 hint in recommendations: ${JSON.stringify(report.recommendations)}`
  );
});

test("doctor: runDoctor reports runtimes.ffmpeg.libx264=true when full FFmpeg is present", async (t) => {
  const root = makeTempDir(t);
  const report = await runDoctor({
    config: { ffmpegPath: "full-ffmpeg" },
    env: { PATH: "" },
    cwd: root,
    pluginRoot: root,
    ttsHardwareDetector: async () => null,
    probeRunner: async (cmd, args) => {
      if (cmd === "full-ffmpeg" && args[0] === "-version") {
        return { ok: true, command: cmd, output: "ffmpeg version 7.0", stdout: "ffmpeg version 7.0", stderr: "" };
      }
      if (cmd === "full-ffmpeg" && args[0] === "-encoders") {
        return { ok: true, command: cmd, output: "libx264", stdout: " V..... libx264\n A..... aac\n", stderr: "" };
      }
      if (cmd === "full-ffmpeg" && args[0] === "-filters") {
        return { ok: true, command: cmd, output: "subtitles", stdout: " ... subtitles\n", stderr: "" };
      }
      return { ok: false, command: cmd, error: "not found" };
    }
  });

  assert.equal(report.runtimes.ffmpeg.ok, true);
  assert.equal(report.runtimes.ffmpeg.libx264, true);
  assert.equal(
    report.recommendations.some((rec) => rec.includes("missing libx264")),
    false
  );
});

test("doctor: runDoctor surfaces ttsHardwareDetector failure in recommendations and stderr", async (t) => {
  const root = makeTempDir(t);
  const originalWrite = process.stderr.write;
  const stderrChunks = [];
  process.stderr.write = (chunk) => {
    stderrChunks.push(String(chunk));
    return true;
  };
  let report;
  try {
    report = await runDoctor({
      config: { ffmpegPath: "full-ffmpeg" },
      env: { PATH: "" },
      cwd: root,
      pluginRoot: root,
      ttsHardwareDetector: async () => {
        throw new Error("GPU probe crashed");
      },
      probeRunner: async () => ({ ok: false, command: "noop", error: "not found" })
    });
  } finally {
    process.stderr.write = originalWrite;
  }

  assert.equal(
    report.recommendations.some((rec) => rec.includes("TTS hardware detection failed: GPU probe crashed")),
    true,
    `expected TTS failure recommendation: ${JSON.stringify(report.recommendations)}`
  );
  assert.equal(
    stderrChunks.join("").includes("TTS hardware detection failed: GPU probe crashed"),
    true
  );
});
