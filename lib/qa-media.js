import fs from "node:fs";
import { buildMediaChildEnv, execBinary, resolveProjectFile } from "./media.js";
import { parseLoudnormStats } from "./audio-master.js";

function parseRationalFps(raw) {
  const str = String(raw || "").trim();
  if (!str) return null;
  if (str.includes("/")) {
    const [num, den] = str.split("/").map(Number);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      return Math.round((num / den) * 1000) / 1000;
    }
    return null;
  }
  const parsed = Number(str);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

/**
 * Probe video/audio specs and integrated EBU R128 loudness against flexible quality constraints.
 */
export async function runMediaQa({
  videoPath,
  expectedResolution = null,
  minDurationSec = null,
  maxDurationSec = null,
  targetLufs = -14,
  lufsTolerance = 1.5,
  maxTruePeakDb = -1.0,
  requireAudio = true,
  config = {},
  cwd = process.cwd(),
  binaryRunner = execBinary
} = {}) {
  const resolvedVideo = resolveProjectFile(cwd, videoPath);
  if (!fs.existsSync(resolvedVideo) || !fs.statSync(resolvedVideo).isFile()) {
    throw new Error(`QA video file not found: ${resolvedVideo}`);
  }

  const env = buildMediaChildEnv(config, process.env);
  const ffprobeBin = config?.ffprobePath || "ffprobe";
  const ffmpegBin = config?.ffmpegPath || "ffmpeg";

  const probeRes = await binaryRunner(
    ffprobeBin,
    ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", resolvedVideo],
    { cwd, timeoutMs: 30000, env }
  );
  const probeData = JSON.parse(probeRes?.stdout || "{}");
  const streams = Array.isArray(probeData?.streams) ? probeData.streams : [];
  const videoStream = streams.find((s) => s.codec_type === "video") || null;
  const audioStream = streams.find((s) => s.codec_type === "audio") || null;

  const durationSec = Number.parseFloat(probeData?.format?.duration ?? videoStream?.duration ?? "NaN");
  const width = videoStream?.width ?? null;
  const height = videoStream?.height ?? null;
  const fps = parseRationalFps(videoStream?.avg_frame_rate || videoStream?.r_frame_rate);
  const colorSpace = videoStream?.color_space || null;

  const errors = [];
  const warnings = [];

  if (!videoStream) {
    errors.push("No video stream found in output media.");
  }
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    errors.push("Unable to determine valid positive media duration.");
  } else {
    if (Number.isFinite(minDurationSec) && durationSec < minDurationSec) {
      errors.push(`Duration ${durationSec.toFixed(2)}s is below minimum ${minDurationSec}s.`);
    }
    if (Number.isFinite(maxDurationSec) && durationSec > maxDurationSec) {
      errors.push(`Duration ${durationSec.toFixed(2)}s exceeds maximum ${maxDurationSec}s.`);
    }
  }

  if (expectedResolution && width && height) {
    const actualRes = `${width}x${height}`;
    if (actualRes.toLowerCase() !== String(expectedResolution).trim().toLowerCase()) {
      errors.push(`Resolution ${actualRes} does not match expected ${expectedResolution}.`);
    }
  }
  if (videoStream && colorSpace && colorSpace !== "bt709") {
    warnings.push(`Video color_space is "${colorSpace}" (expected "bt709" for consistent web/mobile playback).`);
  }

  let loudness = null;
  if (!audioStream) {
    if (requireAudio) errors.push("No audio stream found in output media.");
  } else {
    const lnRes = await binaryRunner(
      ffmpegBin,
      [
        "-hide_banner",
        "-i",
        resolvedVideo,
        "-vn",
        "-af",
        `loudnorm=I=${targetLufs}:TP=${maxTruePeakDb}:LRA=11:print_format=json`,
        "-f",
        "null",
        "-"
      ],
      { cwd, timeoutMs: 120000, env }
    );
    loudness = parseLoudnormStats(lnRes?.stderr || lnRes?.stdout || "");
    if (!loudness) {
      errors.push("Could not parse integrated loudness (loudnorm) metrics from FFmpeg.");
    } else {
      const lufsDelta = Math.abs(loudness.measuredI - targetLufs);
      if (lufsDelta > lufsTolerance) {
        errors.push(
          `Integrated loudness ${loudness.measuredI.toFixed(2)} LUFS is outside target ${targetLufs} ± ${lufsTolerance} LUFS.`
        );
      }
      if (loudness.measuredTp > maxTruePeakDb) {
        errors.push(
          `True peak ${loudness.measuredTp.toFixed(2)} dBTP exceeds ceiling ${maxTruePeakDb} dBTP.`
        );
      }
    }
  }

  return {
    passed: errors.length === 0,
    videoPath: resolvedVideo,
    metrics: {
      durationSec: Number.isFinite(durationSec) ? Math.round(durationSec * 1000) / 1000 : null,
      width,
      height,
      resolution: width && height ? `${width}x${height}` : null,
      fps,
      videoCodec: videoStream?.codec_name || null,
      audioCodec: audioStream?.codec_name || null,
      sampleRate: audioStream?.sample_rate ? Number(audioStream.sample_rate) : null,
      colorSpace,
      integratedLufs: loudness?.measuredI ?? null,
      truePeakDb: loudness?.measuredTp ?? null,
      lra: loudness?.measuredLra ?? null
    },
    errors,
    warnings
  };
}
