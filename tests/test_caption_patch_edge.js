import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildAssFromWordsOrSrt,
  patchVideoCaptionsAndAudio
} from "../lib/caption-patch.js";
import { resolveMediaBinaries } from "../lib/media.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CLI_PATH = path.join(REPO_ROOT, "tools", "node", "vct_cli.mjs");

function makeTempDir(t, prefix = "vct-caption-edge-") {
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

function makeStubRunner({ width = 1280, height = 720, duration = "2.000", hasAudio = true } = {}) {
  const binaryRunner = async (bin, args) => {
    if (String(bin).toLowerCase().includes("ffprobe") || args.includes("-show_streams")) {
      const streams = [{ codec_type: "video", width, height, duration }];
      if (hasAudio) streams.push({ codec_type: "audio" });
      return { stdout: JSON.stringify({ format: { duration }, streams }), stderr: "" };
    }
    const outPath = args[args.length - 1];
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, Buffer.from("fake-mp4"));
    return { stdout: "", stderr: "" };
  };
  return { binaryRunner };
}

test("DEF-01: multi-line SRT with LF and CRLF emits real \\N break and zero corrupted \\uFF3CN", () => {
  for (const [label, eol] of [["LF", "\n"], ["CRLF", "\r\n"]]) {
    const srt = [
      "1",
      "00:00:00,000 --> 00:00:01,500",
      "First line",
      "Second line",
      "",
      "2",
      "00:00:01,500 --> 00:00:03,000",
      "Third line\\Nliteral"
    ].join(eol);
    const ass = buildAssFromWordsOrSrt({ srtContent: srt, width: 1280, height: 720 });
    const dialogues = ass.split("\n").filter((l) => l.startsWith("Dialogue: "));
    assert.equal(dialogues.length, 2, `${label} should emit 2 Dialogue lines`);
    assert.equal(dialogues[0].endsWith(",,First line\\NSecond line"), true, `${label} should emit real \\N break`);
    assert.equal(dialogues[0].includes("\uFF3CN"), false, `${label} must not corrupt line break into \\uFF3CN`);
    assert.equal(dialogues[1].includes("Third line\uFF3CNliteral"), true, `${label} must still escape literal \\N`);
  }
});

test("DEF-02: rejects boolean, null, and empty string for crf, width, marginV, and pauseBreakSec", async (t) => {
  const sampleSrt = "1\n00:00:00,000 --> 00:00:01,000\nHi\n";
  for (const bad of [true, false, null, ""]) {
    assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, width: bad }), /width/i);
    assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, marginV: bad }), /marginV/i);
    assert.throws(() => buildAssFromWordsOrSrt({ srtContent: sampleSrt, pauseBreakSec: bad }), /pauseBreakSec/i);
  }

  const dir = makeTempDir(t, "vct-def02-");
  const input = writeText(path.join(dir, "in.mp4"), "video");
  const srt = writeText(path.join(dir, "sub.srt"), sampleSrt);
  const { binaryRunner } = makeStubRunner();
  for (const bad of [true, false, null, ""]) {
    await assert.rejects(
      () => patchVideoCaptionsAndAudio({
        inputVideoPath: input,
        outputVideoPath: path.join(dir, "out.mp4"),
        captionsPath: srt,
        crf: bad,
        ffmpegBin: "ffmpeg",
        ffprobeBin: "ffprobe",
        binaryRunner
      }),
      /crf/i
    );
  }
});

test("DEF-03: ultra-short colliding cues yield cueCount matching emitted Dialogue count or throw if 0 events", async (t) => {
  const dir = makeTempDir(t, "vct-def03-");
  const input = writeText(path.join(dir, "in.mp4"), "video");
  const collidingSrt = [
    "1",
    "00:00:00,500 --> 00:00:00,501",
    "Tiny first",
    "",
    "2",
    "00:00:00,500 --> 00:00:00,501",
    "Tiny second"
  ].join("\n");
  const srtPath = writeText(path.join(dir, "collide.srt"), collidingSrt);

  let emittedDialogueCount = 0;
  try {
    const ass = buildAssFromWordsOrSrt({ srtContent: collidingSrt, width: 1280, height: 720 });
    emittedDialogueCount = ass.split("\n").filter((l) => l.startsWith("Dialogue: ")).length;
  } catch {
    emittedDialogueCount = 0;
  }

  const { binaryRunner } = makeStubRunner();
  if (emittedDialogueCount === 0) {
    await assert.rejects(
      () => patchVideoCaptionsAndAudio({
        inputVideoPath: input,
        outputVideoPath: path.join(dir, "collide-out.mp4"),
        captionsPath: srtPath,
        ffmpegBin: "ffmpeg",
        ffprobeBin: "ffprobe",
        binaryRunner
      }),
      /event|cue|empty|no valid/i
    );
  } else {
    const res = await patchVideoCaptionsAndAudio({
      inputVideoPath: input,
      outputVideoPath: path.join(dir, "collide-out.mp4"),
      captionsPath: srtPath,
      ffmpegBin: "ffmpeg",
      ffprobeBin: "ffprobe",
      binaryRunner
    });
    assert.equal(res.cueCount, emittedDialogueCount);
  }
});

test("DEF-04c: real FFmpeg smoke verifies both video and audio streams and CLI patch-captions --captions burn-in", (t) => {
  const bins = resolveMediaBinaries({}, process.env);
  assert.equal(bins.ffmpegResolved, true, "FFmpeg must be installed for integration smoke test");
  assert.equal(bins.ffprobeResolved, true, "FFprobe must be installed for integration smoke test");

  const dir = makeTempDir(t, "vct-def04c-");
  const baseMp4 = path.join(dir, "base.mp4");
  const srt = writeText(path.join(dir, "cap.srt"), "1\n00:00:00,000 --> 00:00:00,450\nBurn-in line 1\nBurn-in line 2\n");
  const cliOut = path.join(dir, "cli-burn.mp4");

  const mkVid = spawnSync(
    bins.ffmpegPath,
    ["-y", "-f", "lavfi", "-i", "testsrc=duration=0.5:size=320x180:rate=15", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.5", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", baseMp4],
    { encoding: "utf8" }
  );
  assert.equal(mkVid.status, 0, mkVid.stderr);

  const cliBurn = spawnSync(
    process.execPath,
    [CLI_PATH, "patch-captions", "--input", baseMp4, "--output", cliOut, "--captions", srt],
    { encoding: "utf8" }
  );
  assert.equal(cliBurn.status, 0, cliBurn.stderr);
  const cliJson = JSON.parse(cliBurn.stdout);
  assert.equal(cliJson.ok, true);
  assert.equal(cliJson.mode, "captions-only");
  assert.equal(cliJson.burnedCaptions, true);
  assert.equal(cliJson.cueCount, 1);
  assert.equal(cliJson.sizeBytes > 0, true);
  assert.equal(fs.existsSync(cliOut), true);

  const probe = spawnSync(
    bins.ffprobePath,
    ["-v", "error", "-show_entries", "format=duration:stream=codec_type", "-of", "json", cliOut],
    { encoding: "utf8" }
  );
  assert.equal(probe.status, 0, probe.stderr);
  const meta = JSON.parse(probe.stdout);
  const types = (meta.streams || []).map((s) => s.codec_type);
  assert.equal(types.includes("video"), true, "Expected video stream in burned output");
  assert.equal(types.includes("audio"), true, "Expected audio stream in burned output");
  assert.equal(Number(meta.format.duration) > 0, true);
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.includes(".tmp")), []);
});
