import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  findBrowserBinary,
  parseLastJsonObjectLine,
  probeCommand,
  resolvePythonCommand,
  runDoctor
} from "../lib/doctor.js";

test("runDoctor - computes stage readiness and recommendations from probe outputs", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-doc-ready-"));
  try {
    const mockProbe = async (cmd, args) => {
      if (cmd === "ffmpeg" || cmd === "ffprobe") {
        return { ok: true, command: cmd, output: `${cmd} version 7.1` };
      }
      if (cmd === "python" || cmd === "python3") {
        if (args[0] === "--version") {
          return { ok: true, command: cmd, output: "Python 3.12.2" };
        }
        return {
          ok: true,
          command: cmd,
          output: JSON.stringify({
            faster_whisper: true,
            whisper: false,
            librosa: true,
            yt_dlp: false,
            cv2: false,
            PIL: true
          })
        };
      }
      if (args.includes("hyperframes")) {
        return { ok: true, command: cmd, output: "1.4.0" };
      }
      return { ok: false, command: cmd, error: "not found in PATH" };
    };

    const report = await runDoctor({
      config: {},
      env: { VCT_AUDIOCPP_DIR: path.join(tmpRoot, "no-bin"), VCT_TTS_CACHE_DIR: path.join(tmpRoot, "no-cache") },
      cwd: tmpRoot,
      pluginRoot: tmpRoot,
      ttsHardwareDetector: async () => null,
      probeRunner: mockProbe
    });

    assert.equal(report.runtimes.node.ok, true);
    assert.equal(report.runtimes.ffmpeg.ok, true);
    assert.equal(report.runtimes.ffprobe.ok, true);
    assert.equal(report.runtimes.python.ok, true);
    assert.equal(report.capabilities.mediaProbeAndStoryboard, true);
    assert.equal(report.capabilities.whisperRoughCut, true);
    assert.equal(report.capabilities.beatSync, true);
    assert.equal(report.capabilities.hyperframesRender, true);
    assert.equal(report.capabilities.blender3D, false);
    assert.ok(report.recommendations.some((r) => r.includes("yt-dlp")));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runDoctor - recommends FFmpeg and Python when missing", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-doc-missing-"));
  try {
    const report = await runDoctor({
      config: {},
      env: { VCT_AUDIOCPP_DIR: path.join(tmpRoot, "no-bin"), VCT_TTS_CACHE_DIR: path.join(tmpRoot, "no-cache") },
      cwd: tmpRoot,
      pluginRoot: tmpRoot,
      ttsHardwareDetector: async () => null,
      probeRunner: async (cmd) => ({ ok: false, command: cmd, error: "not found in PATH" })
    });

    assert.equal(report.capabilities.mediaProbeAndStoryboard, false);
    assert.equal(report.capabilities.whisperRoughCut, false);
    assert.ok(report.recommendations.some((r) => r.includes("FFmpeg")));
    assert.ok(report.recommendations.some((r) => r.includes("Python")));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("probeCommand - captures stdout/stderr separately and reports failure and missing binary diagnostics", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-doc-probe-"));
  try {
    const versionRes = await probeCommand(process.execPath, ["--version"]);
    assert.equal(versionRes.ok, true);
    assert.equal(versionRes.command, process.execPath);
    assert.equal(versionRes.output, process.version);
    assert.equal(versionRes.stdout.trim(), process.version);
    assert.equal(versionRes.stderr, "");
    assert.equal(versionRes.fullOutput, process.version);

    const bothRes = await probeCommand(process.execPath, [
      "-e",
      "console.log('stdout-marker'); console.error('stderr-marker');"
    ]);
    assert.equal(bothRes.ok, true);
    assert.equal(bothRes.command, process.execPath);
    assert.equal(bothRes.stdout.trim(), "stdout-marker");
    assert.equal(bothRes.stderr.trim(), "stderr-marker");
    assert.equal(bothRes.output, "stdout-marker");

    const badOptionRes = await probeCommand(process.execPath, ["-version"]);
    assert.equal(badOptionRes.ok, false);
    assert.equal(badOptionRes.command, process.execPath);
    assert.equal(badOptionRes.stdout, "");
    assert.ok(badOptionRes.stderr.includes("bad option"));
    assert.ok(badOptionRes.error.length > 0);

    const missingBin = path.join(tmpRoot, "missing-ffprobe-binary-xyz");
    const missingRes = await probeCommand(missingBin, ["-version"]);
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.command, missingBin);
    assert.equal(missingRes.stdout, "");
    assert.equal(missingRes.stderr, "");
    assert.equal(missingRes.error, "not found in PATH");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runDoctor - surfaces ffmpeg and ffprobe failure diagnostics via probeRunner", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-doc-fffail-"));
  try {
    const customFfmpeg = path.join(tmpRoot, "bad-ffmpeg");
    const customFfprobe = path.join(tmpRoot, "missing-ffprobe-binary-xyz");
    const probeCalls = [];

    const docReport = await runDoctor({
      config: {
        ffmpegPath: customFfmpeg,
        ffprobePath: customFfprobe
      },
      env: { VCT_AUDIOCPP_DIR: path.join(tmpRoot, "no-bin"), VCT_TTS_CACHE_DIR: path.join(tmpRoot, "no-cache") },
      cwd: tmpRoot,
      pluginRoot: tmpRoot,
      ttsHardwareDetector: async () => null,
      probeRunner: async (cmd, args) => {
        probeCalls.push({ cmd, args });
        if (cmd === customFfmpeg) {
          return {
            ok: false,
            command: customFfmpeg,
            stdout: "",
            stderr: "bad option -version",
            error: "Command failed: bad option -version"
          };
        }
        return { ok: false, command: cmd, stdout: "", stderr: "", error: "not found in PATH" };
      }
    });

    assert.ok(probeCalls.some((c) => c.cmd === customFfmpeg && JSON.stringify(c.args) === JSON.stringify(["-version"])));
    assert.ok(probeCalls.some((c) => c.cmd === customFfprobe && JSON.stringify(c.args) === JSON.stringify(["-version"])));
    assert.equal(docReport.runtimes.ffmpeg.ok, false);
    assert.equal(docReport.runtimes.ffmpeg.command, customFfmpeg);
    assert.equal(docReport.runtimes.ffmpeg.stdout, "");
    assert.ok(docReport.runtimes.ffmpeg.stderr.includes("bad option"));
    assert.equal(docReport.runtimes.ffprobe.ok, false);
    assert.equal(docReport.runtimes.ffprobe.command, customFfprobe);
    assert.equal(docReport.runtimes.ffprobe.error, "not found in PATH");
    assert.equal(docReport.capabilities.mediaProbeAndStoryboard, false);
    assert.equal(docReport.capabilities.whisperRoughCut, false);
    assert.equal(docReport.capabilities.hyperframesRender, false);
    assert.equal(docReport.capabilities.remotionShotcraft, false);
    assert.equal(docReport.capabilities.p5BrushAnimation, false);
    assert.ok(docReport.recommendations.some((r) => r.includes("FFmpeg")));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("parseLastJsonObjectLine - ignores preceding warnings and rejects missing/non-object JSON", () => {
  assert.deepEqual(
    parseLastJsonObjectLine(
      'UserWarning: deprecated flag\n[1, 2, 3]\n{"faster_whisper":true,"librosa":false}\n'
    ),
    { faster_whisper: true, librosa: false }
  );
  assert.deepEqual(
    parseLastJsonObjectLine('{"first":1}\ntrailing non-json diagnostic\n'),
    { first: 1 }
  );
  assert.equal(parseLastJsonObjectLine("Warning only without json\n[1,2,3]\n"), null);
  assert.equal(parseLastJsonObjectLine(""), null);
  assert.equal(parseLastJsonObjectLine(null), null);
});

test("resolvePythonCommand - layered discovery order, best score selection, and invalid JSON diagnostic", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-doc-py-"));
  try {
    const cwdDir = path.join(tmpRoot, "workspace");
    const pluginDir = path.join(tmpRoot, "plugin");
    const relVenv = process.platform === "win32" ? [".venv", "Scripts", "python.exe"] : [".venv", "bin", "python"];
    const cwdPy = path.join(cwdDir, ...relVenv);
    const pluginPy = path.join(pluginDir, ...relVenv);
    const cfgPy = path.join(tmpRoot, "custom-python");

    fs.mkdirSync(path.dirname(cwdPy), { recursive: true });
    fs.mkdirSync(path.dirname(pluginPy), { recursive: true });
    fs.writeFileSync(cwdPy, "", "utf8");
    fs.writeFileSync(pluginPy, "", "utf8");

    const probedOrder = [];
    const selected = await resolvePythonCommand({ pythonPath: cfgPy }, cwdDir, pluginDir, {
      env: {},
      probeRunner: async (cmd, args) => {
        if (args[0] === "--version") {
          probedOrder.push(cmd);
          return { ok: true, command: cmd, output: "Python 3.12.0", stdout: "Python 3.12.0\n", stderr: "" };
        }
        if (cmd === cwdPy) {
          return {
            ok: true,
            command: cmd,
            stdout: JSON.stringify({ faster_whisper: false, whisper: false, librosa: false, yt_dlp: false, cv2: false, PIL: false }),
            stderr: ""
          };
        }
        if (cmd === pluginPy) {
          return {
            ok: true,
            command: cmd,
            stdout: "RuntimeWarning: cpu\n" + JSON.stringify({ faster_whisper: true, whisper: false, librosa: true, yt_dlp: false, cv2: false, PIL: false }),
            stderr: ""
          };
        }
        return { ok: false, command: cmd, error: "not found in PATH" };
      }
    });

    const expectedTail = process.platform === "win32" ? ["python", "py"] : ["python3", "python"];
    assert.deepEqual(probedOrder, [cwdPy, pluginPy, cfgPy, ...expectedTail]);
    assert.equal(selected.command, pluginPy);
    assert.equal(selected.modules.faster_whisper, true);
    assert.equal(selected.modules.librosa, true);

    await assert.rejects(
      () =>
        resolvePythonCommand({ pythonPath: cfgPy }, tmpRoot, tmpRoot, {
          env: {},
          probeRunner: async (cmd, args) => {
            if (args[0] === "--version") {
              return { ok: true, command: cmd, output: "Python 3.12.0", stdout: "Python 3.12.0\n", stderr: "" };
            }
            return { ok: true, command: cmd, stdout: "plain text not json", stderr: "ImportWarning: stub" };
          }
        }),
      (err) =>
        err instanceof Error &&
        err.message.includes(cfgPy) &&
        err.message.includes("exited 0 without emitting a valid JSON object") &&
        err.message.includes("plain text not json") &&
        err.message.includes("ImportWarning: stub")
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runDoctor - invokes npx.cmd via ComSpec on win32 and npx directly elsewhere", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-doc-npx-"));
  try {
    const calls = [];
    const customComSpec = "C:\\Windows\\System32\\cmd.exe";
    await runDoctor({
      config: {},
      env: {
        ComSpec: customComSpec,
        VCT_AUDIOCPP_DIR: path.join(tmpRoot, "no-bin"),
        VCT_TTS_CACHE_DIR: path.join(tmpRoot, "no-cache")
      },
      cwd: tmpRoot,
      pluginRoot: tmpRoot,
      ttsHardwareDetector: async () => null,
      probeRunner: async (cmd, args) => {
        calls.push({ cmd, args });
        return { ok: false, command: cmd, error: "not found in PATH" };
      }
    });

    if (process.platform === "win32") {
      assert.ok(
        calls.some(
          (c) =>
            c.cmd === customComSpec &&
            JSON.stringify(c.args) === JSON.stringify(["/d", "/c", "npx.cmd", "--no-install", "hyperframes", "--version"])
        )
      );
      assert.ok(
        calls.some(
          (c) =>
            c.cmd === customComSpec &&
            JSON.stringify(c.args) === JSON.stringify(["/d", "/c", "npx.cmd", "--no-install", "remotion", "--help"])
        )
      );
    } else {
      assert.ok(
        calls.some(
          (c) => c.cmd === "npx" && JSON.stringify(c.args) === JSON.stringify(["--no-install", "hyperframes", "--version"])
        )
      );
      assert.ok(
        calls.some(
          (c) => c.cmd === "npx" && JSON.stringify(c.args) === JSON.stringify(["--no-install", "remotion", "--help"])
        )
      );
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runDoctor - extracts clean Remotion CLI version from multi-line ANSI --help output", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-doc-remotion-"));
  try {
    const ansiStdout = [
      "",
      "\x1b[90mUsage: remotion <command> [options]\x1b[0m",
      "  \x1b[1m\x1b[36m@remotion/cli 4.0.548\x1b[0m  ",
      "Commands:",
      "  remotion render [entry] [comp]"
    ].join("\n");

    const report = await runDoctor({
      config: {},
      env: { VCT_AUDIOCPP_DIR: path.join(tmpRoot, "no-bin"), VCT_TTS_CACHE_DIR: path.join(tmpRoot, "no-cache") },
      cwd: tmpRoot,
      pluginRoot: tmpRoot,
      ttsHardwareDetector: async () => null,
      probeRunner: async (cmd, args) => {
        if (args.includes("remotion") && args.includes("--help")) {
          return {
            ok: true,
            command: cmd,
            output: "\x1b[90mUsage: remotion <command> [options]\x1b[0m",
            stdout: ansiStdout,
            stderr: "",
            fullOutput: ansiStdout.trim()
          };
        }
        return { ok: false, command: cmd, error: "not found in PATH" };
      }
    });

    assert.equal(report.runtimes.remotion.ok, true);
    assert.equal(report.runtimes.remotion.output, "@remotion/cli 4.0.548");

    const fallbackReport = await runDoctor({
      config: {},
      env: { VCT_AUDIOCPP_DIR: path.join(tmpRoot, "no-bin"), VCT_TTS_CACHE_DIR: path.join(tmpRoot, "no-cache") },
      cwd: tmpRoot,
      pluginRoot: tmpRoot,
      ttsHardwareDetector: async () => null,
      probeRunner: async (cmd, args) => {
        if (args.includes("remotion") && args.includes("--help")) {
          return {
            ok: true,
            command: cmd,
            output: "raw-output",
            stdout: "\n\x1b[33mremotion-cli-banner\x1b[0m\nother-line\n",
            stderr: ""
          };
        }
        return { ok: false, command: cmd, error: "not found in PATH" };
      }
    });

    assert.equal(fallbackReport.runtimes.remotion.ok, true);
    assert.equal(fallbackReport.runtimes.remotion.output, "remotion-cli-banner");

    const failedReport = await runDoctor({
      config: {},
      env: { VCT_AUDIOCPP_DIR: path.join(tmpRoot, "no-bin"), VCT_TTS_CACHE_DIR: path.join(tmpRoot, "no-cache") },
      cwd: tmpRoot,
      pluginRoot: tmpRoot,
      ttsHardwareDetector: async () => null,
      probeRunner: async (cmd, args) => {
        if (args.includes("remotion") && args.includes("--help")) {
          return {
            ok: false,
            command: cmd,
            stdout: "",
            stderr: "npm ERR! could not determine executable to run",
            error: "Command failed"
          };
        }
        return { ok: false, command: cmd, error: "not found in PATH" };
      }
    });

    assert.equal(failedReport.runtimes.remotion.ok, false);
    assert.equal(failedReport.runtimes.remotion.output, undefined);
    assert.equal(failedReport.runtimes.remotion.error, "Command failed");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runDoctor - keeps hyperframesRender and remotionShotcraft false when browser is present but CLIs are missing", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-doc-caps-"));
  try {
    const fakeChrome = path.join(tmpRoot, process.platform === "win32" ? "chrome.exe" : "chrome");
    fs.writeFileSync(fakeChrome, "", "utf8");

    const report = await runDoctor({
      config: { chromePath: fakeChrome },
      env: { VCT_AUDIOCPP_DIR: path.join(tmpRoot, "no-bin"), VCT_TTS_CACHE_DIR: path.join(tmpRoot, "no-cache") },
      cwd: tmpRoot,
      pluginRoot: tmpRoot,
      ttsHardwareDetector: async () => null,
      probeRunner: async (cmd) => {
        if (cmd === "ffmpeg" || cmd === "ffprobe") {
          return { ok: true, command: cmd, output: `${cmd} version 7.1`, stdout: `${cmd} version 7.1\n`, stderr: "" };
        }
        return { ok: false, command: cmd, stdout: "", stderr: "", error: "not found in PATH" };
      }
    });

    assert.equal(report.runtimes.ffmpeg.ok, true);
    assert.equal(report.runtimes.browser.ok, true);
    assert.equal(report.runtimes.browser.path, fakeChrome);
    assert.equal(report.runtimes.hyperframes.ok, false);
    assert.equal(report.runtimes.remotion.ok, false);
    assert.equal(report.capabilities.p5BrushAnimation, true);
    assert.equal(report.capabilities.threejsCanvas, true);
    assert.equal(report.capabilities.hyperframesRender, false);
    assert.equal(report.capabilities.remotionShotcraft, false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("findBrowserBinary - PATH/Playwright fallback and non-ignorable FS error propagation", (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-doc-browser-"));
  try {
    const pathBinDir = path.join(tmpRoot, "path-bin");
    const pwDir = path.join(tmpRoot, "pw");
    const chromeName = process.platform === "win32" ? "chrome.exe" : "chrome";
    const pathChrome = path.join(pathBinDir, chromeName);
    const pwChrome =
      process.platform === "win32"
        ? path.join(pwDir, "chromium-1140", "chrome-win64", "chrome.exe")
        : process.platform === "darwin"
          ? path.join(pwDir, "chromium-1140", "chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium")
          : path.join(pwDir, "chromium-1140", "chrome-linux64", "chrome");

    fs.mkdirSync(pathBinDir, { recursive: true });
    fs.writeFileSync(pathChrome, "", "utf8");
    fs.mkdirSync(path.dirname(pwChrome), { recursive: true });
    fs.writeFileSync(pwChrome, "", "utf8");

    const origExists = fs.existsSync;
    t.mock.method(fs, "existsSync", (p) => (String(p).startsWith(tmpRoot) ? origExists(p) : false));

    const fromPath = findBrowserBinary({}, { PATH: pathBinDir, PATHEXT: ".EXE;.CMD" });
    assert.equal(fromPath, pathChrome);

    const fromPlaywright = findBrowserBinary({}, { PATH: "", PLAYWRIGHT_BROWSERS_PATH: pwDir });
    assert.equal(fromPlaywright, pwChrome);

    const origStat = fs.statSync;
    t.mock.method(fs, "statSync", (p) => {
      if (String(p) === pathChrome) {
        const err = new Error("I/O hardware failure");
        err.code = "EIO";
        throw err;
      }
      return origStat(p);
    });
    assert.throws(() => findBrowserBinary({}, { PATH: pathBinDir, PATHEXT: ".EXE" }), /I\/O hardware failure/);
  } finally {
    t.mock.restoreAll();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
