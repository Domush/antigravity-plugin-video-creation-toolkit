import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

/**
 * Valid 1x1 transparent PNG bytes (68 bytes) used by deterministic fake FFmpeg shims.
 */
export const MINIMAL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

const SHIM_RUNNER_SOURCE = `import fs from "node:fs";
import path from "node:path";

const MINIMAL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

function parseFramesLimit(args) {
  const idx = args.indexOf("-frames:v");
  if (idx !== -1 && idx + 1 < args.length) {
    const parsed = Number.parseInt(args[idx + 1], 10);
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return Math.min(12, parsed);
    }
  }
  return 2;
}

function buildRgb24SampleBuffer() {
  const palette = [
    [15, 23, 42],
    [30, 41, 59],
    [56, 189, 248],
    [244, 63, 94],
    [248, 250, 252]
  ];
  const pixelCount = 64 * 36;
  const buf = Buffer.allocUnsafe(pixelCount * 3);
  for (let i = 0; i < pixelCount; i += 1) {
    const [r, g, b] = palette[i % palette.length];
    const off = i * 3;
    buf[off] = r;
    buf[off + 1] = g;
    buf[off + 2] = b;
  }
  return buf;
}

export function runShim(mode, logPath, args) {
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.appendFileSync(logPath, JSON.stringify({ tool: mode, args }) + "\\n", "utf8");

  if (mode === "ffprobe") {
    if (args.includes("-version")) {
      process.stdout.write("ffprobe version 7.1-vct-fake\\n");
      return;
    }
    const target = args[args.length - 1] || "";
    const lower = path.basename(target).toLowerCase();
    let payload;
    if (lower.endsWith(".wav") || lower.includes("audio_only")) {
      payload = {
        format: { format_name: "wav", duration: "1.0" },
        streams: [{ codec_type: "audio", codec_name: "pcm_s16le", sample_rate: "44100", channels: 1 }]
      };
    } else if (lower.includes("silent")) {
      payload = {
        format: { format_name: "mov,mp4", duration: "4.0" },
        streams: [{ codec_type: "video", codec_name: "h264", width: 1280, height: 720, avg_frame_rate: "30/1" }]
      };
    } else {
      payload = {
        format: { format_name: "mov,mp4", duration: "4.0" },
        streams: [
          { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1" },
          { codec_type: "audio", codec_name: "aac", sample_rate: "48000", channels: 2 }
        ]
      };
    }
    process.stdout.write(JSON.stringify(payload) + "\\n");
    return;
  }

  if (args.includes("-version")) {
    process.stdout.write("ffmpeg version 7.1-vct-fake\\n");
    return;
  }
  if (args.includes("volumedetect")) {
    process.stderr.write(
      "[Parsed_volumedetect_0 @ 0x0] mean_volume: -14.5 dB\\n[Parsed_volumedetect_0 @ 0x0] max_volume: -1.2 dB\\n"
    );
    return;
  }
  if (args.some((a) => String(a).includes("showinfo"))) {
    process.stderr.write(
      "[Parsed_showinfo_1 @ 0x0] n: 0 pts: 1500 pts_time:1.25 pos: 1024\\n" +
        "[Parsed_showinfo_1 @ 0x0] n: 1 pts: 3000 pts_time:2.50 pos: 2048\\n"
    );
    return;
  }
  if (args.includes("rawvideo") && args.includes("pipe:1")) {
    process.stdout.write(buildRgb24SampleBuffer());
    return;
  }

  const outArg = args[args.length - 1];
  if (!outArg) {
    process.stderr.write("fake ffmpeg: missing output path\\n");
    process.exit(1);
  }
  const patternMatch = /%0?(\\d*)d/.exec(outArg);
  if (patternMatch) {
    const padWidth = Number.parseInt(patternMatch[1] || "2", 10) || 2;
    const count = Math.max(2, parseFramesLimit(args));
    for (let i = 1; i <= count; i += 1) {
      const framePath = outArg.replace(/%0?\\d*d/, String(i).padStart(padWidth, "0"));
      fs.mkdirSync(path.dirname(framePath), { recursive: true });
      fs.writeFileSync(framePath, MINIMAL_PNG);
    }
    return;
  }
  fs.mkdirSync(path.dirname(outArg), { recursive: true });
  fs.writeFileSync(outArg, MINIMAL_PNG);
}

if (process.argv[2] === "--shim-mode") {
  runShim(process.argv[3], process.argv[4], process.argv.slice(5));
}
`;

/**
 * Create cross-platform executable fake ffmpeg/ffprobe Node-based shims inside tmpDir.
 * Records every invocation (tool + argv) into a JSONL log file.
 */
export function createFakeFfmpegShims(tmpDir) {
  const shimDir = path.join(tmpDir, "_fake_media_bins");
  fs.mkdirSync(shimDir, { recursive: true });

  const logPath = path.join(shimDir, "invocations.jsonl");
  const runnerPath = path.join(shimDir, "shim_runner.mjs");
  fs.writeFileSync(runnerPath, SHIM_RUNNER_SOURCE, "utf8");

  let ffmpegBin;
  let ffprobeBin;

  if (process.platform === "win32") {
    ffmpegBin = path.join(shimDir, "ffmpeg.cmd");
    ffprobeBin = path.join(shimDir, "ffprobe.cmd");
    fs.writeFileSync(
      ffmpegBin,
      `@echo off\r\n"${process.execPath}" "${runnerPath}" --shim-mode ffmpeg "${logPath}" %*\r\n`,
      "utf8"
    );
    fs.writeFileSync(
      ffprobeBin,
      `@echo off\r\n"${process.execPath}" "${runnerPath}" --shim-mode ffprobe "${logPath}" %*\r\n`,
      "utf8"
    );
  } else {
    ffmpegBin = path.join(shimDir, "ffmpeg");
    ffprobeBin = path.join(shimDir, "ffprobe");
    for (const [binPath, mode] of [
      [ffmpegBin, "ffmpeg"],
      [ffprobeBin, "ffprobe"]
    ]) {
      fs.writeFileSync(
        binPath,
        [
          "#!/usr/bin/env node",
          'import { runShim } from "./shim_runner.mjs";',
          `runShim(${JSON.stringify(mode)}, ${JSON.stringify(logPath)}, process.argv.slice(2));`,
          ""
        ].join("\n"),
        "utf8"
      );
      fs.chmodSync(binPath, 0o755);
    }
  }

  return {
    shimDir,
    ffmpegBin,
    ffprobeBin,
    logPath,
    readInvocations() {
      if (!fs.existsSync(logPath)) return [];
      return fs
        .readFileSync(logPath, "utf8")
        .split(/\r?\n/)
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    }
  };
}

/**
 * Resolve Python >= 3.9 across POSIX and Windows (including `py -3` launcher).
 */
export function findPython3() {
  const candidates =
    process.platform === "win32"
      ? [["python3"], ["python"], ["py", "-3"]]
      : [["python3"], ["python"]];
  for (const [cmd, ...prefixArgs] of candidates) {
    const res = spawnSync(
      cmd,
      [...prefixArgs, "-B", "-c", "import sys; print(f'{sys.version_info[0]}.{sys.version_info[1]}')"],
      {
        encoding: "utf8",
        timeout: 5000,
        env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" }
      }
    );
    if (res.status === 0) {
      const [maj, min] = res.stdout.trim().split(".").map(Number);
      if (maj === 3 && min >= 9) {
        return { cmd, prefixArgs };
      }
    }
  }
  return null;
}
