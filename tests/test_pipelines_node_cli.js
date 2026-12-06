import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createFakeFfmpegShims, MINIMAL_PNG } from "./helpers/fake_ffmpeg.js";
import { captureHtmlWithBrowser, parseViewport } from "../tools/node/browser_capture.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CONTACT_SHEET_SCRIPT = path.join(REPO_ROOT, "tools", "node", "contact_sheet.mjs");
const STYLE_PROBE_SCRIPT = path.join(REPO_ROOT, "tools", "node", "style_probe.mjs");

function runNodeCli(scriptPath, args, cwd = REPO_ROOT) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 60000
  });
}

test("contact_sheet.mjs - CLI validation errors (columns, rows, tile-width, interval, mode, out, empty shots)", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cs-cli-neg-"));
  try {
    const outPng = path.join(tmpRoot, "sheet.png");
    const emptyShotsJson = path.join(tmpRoot, "empty_shots.json");
    fs.writeFileSync(emptyShotsJson, JSON.stringify({ shots: [] }), "utf8");

    const invalidMode = runNodeCli(CONTACT_SHEET_SCRIPT, ["--mode", "mosaic", "--out", outPng]);
    assert.notEqual(invalidMode.status, 0);
    assert.match(invalidMode.stderr, /Invalid --mode "mosaic"/);

    const missingOut = runNodeCli(CONTACT_SHEET_SCRIPT, ["--mode", "contact_sheet", "--shots-json", emptyShotsJson]);
    assert.notEqual(missingOut.status, 0);
    assert.match(missingOut.stderr, /--out is required when --mode is contact_sheet/);

    const missingStillsDir = runNodeCli(CONTACT_SHEET_SCRIPT, ["--mode", "stills", "--shots-json", emptyShotsJson]);
    assert.notEqual(missingStillsDir.status, 0);
    assert.match(missingStillsDir.stderr, /--stills-dir or --out is required when --mode is stills/);

    const missingSource = runNodeCli(CONTACT_SHEET_SCRIPT, ["--out", outPng]);
    assert.notEqual(missingSource.status, 0);
    assert.match(missingSource.stderr, /Either --video or --shots-json must be provided/);

    const emptyShotsRun = runNodeCli(CONTACT_SHEET_SCRIPT, ["--shots-json", emptyShotsJson, "--out", outPng]);
    assert.notEqual(emptyShotsRun.status, 0);
    assert.match(emptyShotsRun.stderr, /must contain a non-empty shots array/);

    for (const [cliFlags, errRe] of [
      [["--columns", "0"], /Invalid --columns/],
      [["--columns", "13"], /Invalid --columns/],
      [["--rows", "0"], /Invalid --rows/],
      [["--rows", "13"], /Invalid --rows/],
      [["--tile-width", "119"], /Invalid --tile-width/],
      [["--tile-width", "961"], /Invalid --tile-width/],
      [["--interval", "0"], /Invalid --interval/],
      [["--interval=-1.5"], /Invalid --interval/],
      [["--timestamp=-1"], /Invalid --timestamp/],
      [["--timestamp", "2abc"], /Invalid --timestamp/],
      [["--timestamp", ""], /Invalid --timestamp/],
      [["--viewport", "bad"], /Invalid --viewport/],
      [["--viewport", "63x1080"], /Invalid --viewport/]
    ]) {
      const badRun = runNodeCli(CONTACT_SHEET_SCRIPT, ["--shots-json", emptyShotsJson, "--out", outPng, ...cliFlags]);
      assert.notEqual(badRun.status, 0);
      assert.match(badRun.stderr, errRe);
    }

    for (const [flagName, flagVal] of [["--interval", "-1.5"], ["--timestamp", "-1"]]) {
      const ambiguousRun = runNodeCli(CONTACT_SHEET_SCRIPT, [
        "--shots-json",
        emptyShotsJson,
        "--out",
        outPng,
        flagName,
        flagVal
      ]);
      assert.notEqual(ambiguousRun.status, 0);
      assert.match(ambiguousRun.stderr, new RegExp(`Option '${flagName}' argument is ambiguous`));
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("contact_sheet.mjs - missing htmlPath and invalid shot.url protocol fail fast with zero temp leaks", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cs-shot-neg-"));
  try {
    const stillsDir = path.join(tmpRoot, "stills");
    const outPng = path.join(tmpRoot, "sheet.png");

    const missingHtmlJson = path.join(tmpRoot, "missing_html.json");
    fs.writeFileSync(
      missingHtmlJson,
      JSON.stringify({ shots: [{ title: "Missing HTML", htmlPath: "does-not-exist.html" }] }),
      "utf8"
    );
    const htmlFail = runNodeCli(CONTACT_SHEET_SCRIPT, [
      "--shots-json",
      missingHtmlJson,
      "--stills-dir",
      stillsDir,
      "--out",
      outPng
    ]);
    assert.notEqual(htmlFail.status, 0);
    assert.match(htmlFail.stderr, /Shot #01 htmlPath not found:/);
    assert.deepEqual(fs.readdirSync(stillsDir), []);

    const badProtoJson = path.join(tmpRoot, "bad_proto.json");
    fs.writeFileSync(
      badProtoJson,
      JSON.stringify({ shots: [{ title: "FTP URL", url: "ftp://example.com/slide.html" }] }),
      "utf8"
    );
    const protoFail = runNodeCli(CONTACT_SHEET_SCRIPT, [
      "--shots-json",
      badProtoJson,
      "--stills-dir",
      stillsDir,
      "--out",
      outPng
    ]);
    assert.notEqual(protoFail.status, 0);
    assert.match(protoFail.stderr, /url must use http:\/\/, https:\/\/, or file:\/\/ protocol \(received "ftp:"\)/);

    const malformedUrlJson = path.join(tmpRoot, "malformed_url.json");
    fs.writeFileSync(
      malformedUrlJson,
      JSON.stringify({ shots: [{ title: "Bad URL", url: "not a valid url" }] }),
      "utf8"
    );
    const urlFail = runNodeCli(CONTACT_SHEET_SCRIPT, [
      "--shots-json",
      malformedUrlJson,
      "--stills-dir",
      stillsDir,
      "--out",
      outPng
    ]);
    assert.notEqual(urlFail.status, 0);
    assert.match(urlFail.stderr, /has invalid url:/);
    assert.deepEqual(fs.readdirSync(stillsDir), []);

    for (const [badShot, errRe] of [
      [{ title: "Neg TS", timestampSec: -1 }, /Shot #01 timestampSec must be a non-negative number/],
      [{ title: "Bad VP", viewport: "bad" }, /Invalid --viewport "bad"/]
    ]) {
      const badShotJson = path.join(tmpRoot, "bad_shot.json");
      fs.writeFileSync(badShotJson, JSON.stringify({ shots: [badShot] }), "utf8");
      const shotFail = runNodeCli(CONTACT_SHEET_SCRIPT, [
        "--shots-json", badShotJson, "--stills-dir", stillsDir, "--out", outPng
      ]);
      assert.notEqual(shotFail.status, 0);
      assert.match(shotFail.stderr, errRe);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("contact_sheet.mjs - deterministic FFmpeg shim special-char title escaping, temp cleanup, and stills vs contact_sheet modes", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cs-live-"));
  try {
    const shims = createFakeFfmpegShims(tmpRoot);
    const sampleMp4 = path.join(tmpRoot, "sample.mp4");
    fs.writeFileSync(sampleMp4, "fake-sample-mp4", "utf8");

    // 1. Special characters in shot titles + zero leaked _raw_shot_* or _txt_* files
    const specialStillsDir = path.join(tmpRoot, "special_stills");
    const specialSheetOut = path.join(tmpRoot, "special_sheet.png");
    const specialShotsJson = path.join(tmpRoot, "special_shots.json");
    fs.writeFileSync(
      specialShotsJson,
      JSON.stringify({
        shots: [
          { title: "Don't: 100% [A,B]\\x\nLine2", kind: "hook's:100%", durationSec: 2 },
          { title: "50% 'Quote': [C\\D],\nEnd", kind: "cta", durationSec: 3 }
        ]
      }),
      "utf8"
    );
    const specialRun = runNodeCli(CONTACT_SHEET_SCRIPT, [
      "--shots-json",
      specialShotsJson,
      "--stills-dir",
      specialStillsDir,
      "--columns",
      "2",
      "--rows",
      "1",
      "--tile-width",
      "240",
      "--out",
      specialSheetOut,
      "--ffmpeg",
      shims.ffmpegBin
    ]);
    assert.equal(specialRun.status, 0, specialRun.stderr);
    const specialJson = JSON.parse(specialRun.stdout.trim());
    assert.equal(specialJson.ok, true);
    assert.equal(specialJson.mode, "shots_contact_sheet");
    assert.equal(specialJson.shotCount, 2);
    assert.equal(specialJson.stillPaths.length, 2);
    assert.equal(fs.existsSync(specialSheetOut), true);
    assert.equal(Buffer.compare(fs.readFileSync(specialSheetOut).subarray(0, 8), MINIMAL_PNG.subarray(0, 8)), 0);
    const dirEntries = fs.readdirSync(specialStillsDir).sort();
    assert.deepEqual(dirEntries, ["shot_01.png", "shot_02.png"]);

    // 2. Shots mode: "stills" (no sheet PNG created)
    const shotsOnlyDir = path.join(tmpRoot, "shots_only_stills");
    const shotsStillsRun = runNodeCli(CONTACT_SHEET_SCRIPT, [
      "--shots-json",
      specialShotsJson,
      "--mode",
      "stills",
      "--stills-dir",
      shotsOnlyDir,
      "--columns",
      "2",
      "--rows",
      "1",
      "--tile-width",
      "200",
      "--ffmpeg",
      shims.ffmpegBin
    ]);
    assert.equal(shotsStillsRun.status, 0, shotsStillsRun.stderr);
    const shotsStillsJson = JSON.parse(shotsStillsRun.stdout.trim());
    assert.equal(shotsStillsJson.mode, "shots_stills");
    assert.equal(shotsStillsJson.outPath, null);
    assert.equal(shotsStillsJson.shotCount, 2);
    assert.deepEqual(fs.readdirSync(shotsOnlyDir).sort(), ["shot_01.png", "shot_02.png"]);

    // 3. Video mode: "stills" vs "contact_sheet"
    const videoStillsDir = path.join(tmpRoot, "video_stills");
    const videoStillsRun = runNodeCli(CONTACT_SHEET_SCRIPT, [
      "--video",
      sampleMp4,
      "--mode",
      "stills",
      "--stills-dir",
      videoStillsDir,
      "--interval",
      "1",
      "--columns",
      "2",
      "--rows",
      "2",
      "--tile-width",
      "200",
      "--ffmpeg",
      shims.ffmpegBin
    ]);
    assert.equal(videoStillsRun.status, 0, videoStillsRun.stderr);
    const videoStillsJson = JSON.parse(videoStillsRun.stdout.trim());
    assert.equal(videoStillsJson.mode, "video_stills");
    assert.equal(videoStillsJson.outPath, null);
    assert.ok(videoStillsJson.stillPaths.length >= 2);
    assert.equal(videoStillsJson.shotCount, videoStillsJson.stillPaths.length);
    for (const stillPath of videoStillsJson.stillPaths) {
      assert.match(path.basename(stillPath), /^still_\d+\.png$/);
      assert.equal(fs.existsSync(stillPath), true);
    }

    const videoSheetOut = path.join(tmpRoot, "video_sheet.png");
    const videoSheetRun = runNodeCli(CONTACT_SHEET_SCRIPT, [
      "--video",
      sampleMp4,
      "--mode",
      "contact_sheet",
      "--out",
      videoSheetOut,
      "--interval",
      "1",
      "--columns",
      "2",
      "--rows",
      "1",
      "--tile-width",
      "200",
      "--ffmpeg",
      shims.ffmpegBin
    ]);
    assert.equal(videoSheetRun.status, 0, videoSheetRun.stderr);
    const videoSheetJson = JSON.parse(videoSheetRun.stdout.trim());
    assert.equal(videoSheetJson.mode, "video_contact_sheet");
    assert.equal(videoSheetJson.outPath, videoSheetOut);
    assert.equal(videoSheetJson.stillsDir, null);
    assert.deepEqual(videoSheetJson.stillPaths, []);
    assert.equal(fs.existsSync(videoSheetOut), true);
    assert.ok(shims.readInvocations().filter((c) => c.tool === "ffmpeg").length >= 11);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("style_probe.mjs - rejects 0 videos, >3 videos, missing file, and invalid scene-threshold", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sp-neg-"));
  try {
    const dummy = path.join(tmpRoot, "v1.mp4");
    fs.writeFileSync(dummy, "x", "utf8");

    const zeroVids = runNodeCli(STYLE_PROBE_SCRIPT, ["--videos", ""]);
    assert.notEqual(zeroVids.status, 0);
    assert.match(zeroVids.stderr, /style_probe requires 1 to 3 reference videos/);

    const fourVids = runNodeCli(STYLE_PROBE_SCRIPT, [
      "--video",
      dummy,
      "--video",
      dummy,
      "--video",
      dummy,
      "--video",
      dummy
    ]);
    assert.notEqual(fourVids.status, 0);
    assert.match(fourVids.stderr, /style_probe requires 1 to 3 reference videos/);

    const missingFile = runNodeCli(STYLE_PROBE_SCRIPT, [
      "--video",
      path.join(tmpRoot, "does_not_exist.mp4"),
      "--out-dir",
      path.join(tmpRoot, "out")
    ]);
    assert.notEqual(missingFile.status, 0);
    assert.match(missingFile.stderr, /Reference video not found:/);

    for (const badThreshold of ["0", "0.01", "0.99", "1", "-0.2", "nan"]) {
      const badRun = runNodeCli(STYLE_PROBE_SCRIPT, ["--video", dummy, `--scene-threshold=${badThreshold}`]);
      assert.notEqual(badRun.status, 0);
      assert.match(badRun.stderr, /--scene-threshold must be between 0\.01 and 0\.99/);
    }

    const ambiguousThreshold = runNodeCli(STYLE_PROBE_SCRIPT, ["--video", dummy, "--scene-threshold", "-0.2"]);
    assert.notEqual(ambiguousThreshold.status, 0);
    assert.match(ambiguousThreshold.stderr, /Option '--scene-threshold' argument is ambiguous/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("style_probe.mjs - deterministic FFmpeg/FFprobe shims audio-only rejection, silent video audioLoudness: null, multi-video aggregation, and reportPath", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sp-live-"));
  try {
    const shims = createFakeFfmpegShims(tmpRoot);
    // 1. Audio-only file must fail with "No video stream found"
    const audioOnly = path.join(tmpRoot, "audio_only.wav");
    fs.writeFileSync(audioOnly, "fake-wav", "utf8");
    const audioOnlyProbe = runNodeCli(STYLE_PROBE_SCRIPT, [
      "--video",
      audioOnly,
      "--out-dir",
      path.join(tmpRoot, "probe_audio"),
      "--ffmpeg",
      shims.ffmpegBin,
      "--ffprobe",
      shims.ffprobeBin
    ]);
    assert.notEqual(audioOnlyProbe.status, 0);
    assert.match(audioOnlyProbe.stderr, /No video stream found in reference file/);

    // 2. Video without audio stream -> audioLoudness: null, avgAudioMeanDb: -16, reportPath persisted
    const noAudioMp4 = path.join(tmpRoot, "silent.mp4");
    fs.writeFileSync(noAudioMp4, "fake-silent-mp4", "utf8");
    const silentDir = path.join(tmpRoot, "probe_silent");
    const silentRun = runNodeCli(STYLE_PROBE_SCRIPT, [
      "--video",
      noAudioMp4,
      "--out-dir",
      silentDir,
      "--ffmpeg",
      shims.ffmpegBin,
      "--ffprobe",
      shims.ffprobeBin
    ]);
    assert.equal(silentRun.status, 0, silentRun.stderr);
    const silentJson = JSON.parse(silentRun.stdout.trim());
    assert.equal(silentJson.videoCount, 1);
    assert.equal(silentJson.videos[0].audioCodec, null);
    assert.equal(silentJson.videos[0].audioLoudness, null);
    assert.equal(silentJson.aggregate.avgAudioMeanDb, -16);
    assert.equal(silentJson.reportPath, path.join(silentDir, "style_probe.json"));
    const writtenSilent = JSON.parse(fs.readFileSync(silentJson.reportPath, "utf8"));
    assert.equal(writtenSilent.reportPath, silentJson.reportPath);
    assert.equal(writtenSilent.videos[0].audioLoudness, null);

    // 3. Multi-video (2 videos) aggregation
    const withAudioMp4 = path.join(tmpRoot, "talking.mp4");
    fs.writeFileSync(withAudioMp4, "fake-talking-mp4", "utf8");
    const multiDir = path.join(tmpRoot, "probe_multi");
    const multiRun = runNodeCli(STYLE_PROBE_SCRIPT, [
      "--video",
      noAudioMp4,
      "--video",
      withAudioMp4,
      "--out-dir",
      multiDir,
      "--ffmpeg",
      shims.ffmpegBin,
      "--ffprobe",
      shims.ffprobeBin
    ]);
    assert.equal(multiRun.status, 0, multiRun.stderr);
    const multiJson = JSON.parse(multiRun.stdout.trim());
    assert.equal(multiJson.videoCount, 2);
    assert.equal(multiJson.videos.length, 2);
    assert.equal(multiJson.aggregate.contactSheetPaths.length, 2);
    assert.equal(multiJson.videos[1].audioCodec, "aac");
    assert.equal(multiJson.videos[1].audioLoudness.meanDb, -14.5);
    assert.equal(multiJson.videos[1].audioLoudness.maxDb, -1.2);
    for (const sheet of multiJson.aggregate.contactSheetPaths) {
      assert.equal(fs.existsSync(sheet), true);
    }
    for (const role of ["background", "surface", "primary", "accent", "text"]) {
      assert.match(multiJson.aggregate.colors[role], /^#[0-9A-F]{6}$/);
    }
    const writtenMulti = JSON.parse(fs.readFileSync(multiJson.reportPath, "utf8"));
    assert.equal(writtenMulti.reportPath, path.join(multiDir, "style_probe.json"));
    assert.equal(writtenMulti.videoCount, 2);
    const invocations = shims.readInvocations();
    assert.equal(invocations.filter((c) => c.tool === "ffprobe").length, 4);
    assert.equal(invocations.filter((c) => c.tool === "ffmpeg" && c.args.includes("volumedetect")).length, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("browser_capture.mjs - parseViewport bounds, composition viewport override, seek-script execution, and negative paths", async () => {
  assert.equal(parseViewport(undefined), null);
  assert.equal(parseViewport(null), null);
  assert.equal(parseViewport("   "), null);
  assert.deepEqual(parseViewport(" 1080x1920 "), { width: 1080, height: 1920 });
  assert.deepEqual(parseViewport("64X64"), { width: 64, height: 64 });
  assert.deepEqual(parseViewport("16384x16384"), { width: 16384, height: 16384 });
  for (const bad of ["bad", "1080", "63x1080", "1080x63", "16385x1080", "1080x16385", "1080x1920px"]) {
    assert.throws(() => parseViewport(bad), (e) => e instanceof TypeError && /Invalid --viewport/.test(e.message));
  }

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-bc-"));
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevRaf = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
  try {
    const htmlFile = path.join(tmpRoot, "comp.html");
    const outPng = path.join(tmpRoot, "shot.png");
    const pwModule = path.join(tmpRoot, "pw_mock.mjs");
    fs.writeFileSync(htmlFile, "<html><body></body></html>", "utf8");
    const events = { viewports: [], seekArgs: [], hfSeeks: [], tlCalls: [], closed: false };
    globalThis.__vctTestCapture = { events, png: MINIMAL_PNG };
    fs.writeFileSync(pwModule, [
      'import fs from "node:fs";',
      "export const chromium = { async launch() { return { async newPage(opts) { globalThis.__vctTestCapture.events.viewports.push(opts.viewport);",
      "  return { async goto() {}, async setViewportSize(vp) { globalThis.__vctTestCapture.events.viewports.push(vp); },",
      "    async evaluate(fn, arg) { return await fn(arg); },",
      "    async screenshot({ path: p }) { fs.writeFileSync(p, globalThis.__vctTestCapture.png); } }; },",
      "  async close() { globalThis.__vctTestCapture.events.closed = true; } }; } };"
    ].join("\n"), "utf8");

    const attrs = { "data-width": "720", "data-height": "1280", "data-fps": "60" };
    globalThis.document = {
      querySelector: (sel) => (sel === "[data-composition-id]" ? { getAttribute: (k) => attrs[k] ?? null } : null),
      fonts: { ready: Promise.resolve() }
    };
    globalThis.window = {
      __VCT_ADVANCE_FRAME: async (frame, ts, fps) => { events.seekArgs.push({ frame, ts, fps }); },
      __timelines: [
        { pause: (t, s) => events.tlCalls.push(["pause", t, s]) },
        { seek: (t) => events.tlCalls.push(["seek", t]) }
      ],
      __hf: { seek: async (t) => { events.hfSeeks.push(t); } }
    };
    globalThis.requestAnimationFrame = (cb) => { cb(0); return 1; };

    await captureHtmlWithBrowser({ target: htmlFile, outPng, playwrightModule: pwModule, width: 1080, height: 1920, timestampSec: 1.5 });
    assert.deepEqual(events.viewports, [{ width: 1080, height: 1920 }, { width: 720, height: 1280 }]);
    assert.deepEqual(events.seekArgs, [{ frame: 90, ts: 1.5, fps: 60 }]);
    assert.deepEqual(events.tlCalls, [["pause", 1.5, false], ["seek", 1.5]]);
    assert.deepEqual(events.hfSeeks, [1.5]);
    assert.equal(events.closed, true);
    assert.equal(fs.existsSync(outPng), true);

    await captureHtmlWithBrowser({ target: htmlFile, outPng, playwrightModule: pwModule, timestampSec: -1 });
    assert.equal(events.seekArgs.length, 1);

    await assert.rejects(() => captureHtmlWithBrowser({ target: path.join(tmpRoot, "missing.html"), outPng }), /HTML shot file not found/);
    await assert.rejects(() => captureHtmlWithBrowser({ target: "ftp://example.com/a.html", outPng }), /Unsupported URL protocol/);
    await assert.rejects(() => captureHtmlWithBrowser({ target: htmlFile, outPng, browserBin: path.join(tmpRoot, "no-chrome") }), /requires Chrome\/Edge or workspace Playwright/);
  } finally {
    delete globalThis.__vctTestCapture;
    for (const [key, desc] of [["document", prevDoc], ["window", prevWin], ["requestAnimationFrame", prevRaf]]) {
      if (desc) Object.defineProperty(globalThis, key, desc);
      else Reflect.deleteProperty(globalThis, key);
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
