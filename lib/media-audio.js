import fs from "node:fs";
import path from "node:path";
import { DEFAULT_LONG_TIMEOUT_MS, execBinary, resolveProjectFile } from "./media.js";

const MAX_PAUSE_MS = 30000;

/**
 * Parse sampleRate, channels, and durationSec from a PCM WAV file header without spawning subprocesses.
 */
export function readWavInfo(filePath) {
  let fd = null;
  try {
    fd = fs.openSync(filePath, "r");
    const stat = fs.fstatSync(fd);
    if (stat.size < 44) return null;

    const headerLen = Math.min(stat.size, 65536);
    const buf = Buffer.alloc(headerLen);
    fs.readSync(fd, buf, 0, headerLen, 0);

    if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
      return null;
    }

    let offset = 12;
    let sampleRate = null;
    let channels = null;
    let byteRate = null;
    let dataSize = null;
    let dataBodyStart = null;

    while (offset + 8 <= headerLen) {
      const chunkId = buf.toString("ascii", offset, offset + 4);
      const chunkSize = buf.readUInt32LE(offset + 4);
      const bodyStart = offset + 8;

      if (chunkId === "fmt " && bodyStart + 16 <= headerLen) {
        channels = buf.readUInt16LE(bodyStart + 2);
        sampleRate = buf.readUInt32LE(bodyStart + 4);
        byteRate = buf.readUInt32LE(bodyStart + 8);
      } else if (chunkId === "data") {
        dataSize = chunkSize;
        dataBodyStart = bodyStart;
        break;
      }

      const paddedSize = chunkSize + (chunkSize % 2);
      offset = bodyStart + paddedSize;
    }

    if (!sampleRate || sampleRate <= 0 || !channels || channels <= 0) {
      return null;
    }

    // Streamed WAV responses (e.g. audio.cpp HTTP) often emit 0 or 0xFFFFFFFF placeholder chunk sizes.
    let effectiveDataSize = dataSize;
    if (dataBodyStart !== null) {
      const remainingBytes = Math.max(0, stat.size - dataBodyStart);
      if (effectiveDataSize === null || effectiveDataSize === 0 || effectiveDataSize === 0xffffffff || effectiveDataSize > remainingBytes) {
        effectiveDataSize = remainingBytes;
      }
    }
    const durationSec =
      byteRate && byteRate > 0 && effectiveDataSize !== null
        ? Math.round((effectiveDataSize / byteRate) * 1000) / 1000
        : null;

    return { sampleRate, channels, durationSec };
  } catch {
    return null;
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Ignore close error on read handle
      }
    }
  }
}

function validatePauseMs(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_PAUSE_MS) {
    throw new TypeError(`${label} must be a finite number between 0 and ${MAX_PAUSE_MS}`);
  }
  return Math.round(value);
}

function validateTargetLufs(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < -60 || value > 0) {
    throw new TypeError("targetLufs must be a finite number between -60 and 0");
  }
  return Math.round(value * 100) / 100;
}

/**
 * Build an FFmpeg filter_complex graph concatenating segment streams with silence gaps and LUFS normalization.
 */
export function buildVoiceoverConcatFilter({
  segments,
  pauseBetweenSegmentsMs = 250,
  targetLufs = -16,
  sampleRate = 44100,
  trimSilence = false,
  silenceThresholdDb = -42,
  fadeMs = 15
}) {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new TypeError("buildVoiceoverConcatFilter requires a non-empty segments array");
  }
  const defaultGapMs = validatePauseMs(pauseBetweenSegmentsMs, "pauseBetweenSegmentsMs");
  const cleanLufs = validateTargetLufs(targetLufs);
  if (typeof sampleRate !== "number" || !Number.isSafeInteger(sampleRate) || sampleRate <= 0) {
    throw new TypeError("sampleRate must be a positive integer");
  }

  const filterParts = [];
  const concatInputs = [];
  const trimChain = trimSilence
    ? `,silenceremove=start_periods=1:start_silence=0.02:start_threshold=${silenceThresholdDb}dB,areverse,silenceremove=start_periods=1:start_silence=0.02:start_threshold=${silenceThresholdDb}dB,areverse${
        fadeMs > 0 ? `,afade=t=in:d=${(fadeMs / 1000).toFixed(3)}` : ""
      }`
    : "";

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    filterParts.push(
      `[${i}:a]aformat=sample_rates=${sampleRate}:channel_layouts=mono${trimChain},asetpts=PTS-STARTPTS[seg${i}]`
    );
    concatInputs.push(`[seg${i}]`);

    if (i < segments.length - 1) {
      const rawGap = seg?.pauseAfterMs !== undefined && seg?.pauseAfterMs !== null ? seg.pauseAfterMs : defaultGapMs;
      const gapMs = validatePauseMs(rawGap, `Segment #${i + 1} pauseAfterMs`);
      if (gapMs > 0) {
        const gapSec = (gapMs / 1000).toFixed(3);
        filterParts.push(
          `anullsrc=channel_layout=mono:sample_rate=${sampleRate},atrim=duration=${gapSec},asetpts=PTS-STARTPTS[gap${i}]`
        );
        concatInputs.push(`[gap${i}]`);
      }
    }
  }

  filterParts.push(
    `${concatInputs.join("")}concat=n=${concatInputs.length}:v=0:a=1,loudnorm=I=${cleanLufs}:TP=-1.5:LRA=11[aout]`
  );

  return filterParts.join(";");
}

/**
 * Validate segment WAV files and concatenate + LUFS-normalize them into a master WAV via FFmpeg.
 */
export async function concatenateVoiceoverSegments({
  segments,
  pauseBetweenSegmentsMs = 250,
  outputPath,
  targetLufs = -16,
  sampleRate = null,
  trimSilence = false,
  ffmpegPath = "ffmpeg",
  binaryRunner = execBinary,
  cwd = process.cwd()
} = {}) {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new TypeError("concatenateVoiceoverSegments requires a non-empty segments array");
  }
  if (typeof outputPath !== "string" || !outputPath.trim()) {
    throw new TypeError("concatenateVoiceoverSegments requires a non-empty outputPath");
  }
  const cleanGapMs = validatePauseMs(pauseBetweenSegmentsMs, "pauseBetweenSegmentsMs");
  const cleanLufs = validateTargetLufs(targetLufs);
  const ffmpegBin = typeof ffmpegPath === "string" && ffmpegPath.trim() ? ffmpegPath.trim() : "ffmpeg";

  const resolvedSegments = segments.map((entry, idx) => {
    const rawAudio = typeof entry === "string" ? entry : entry?.audioPath;
    if (typeof rawAudio !== "string" || !rawAudio.trim()) {
      throw new TypeError(`Voiceover segment #${idx + 1} requires a non-empty audioPath`);
    }
    const resolvedPath = resolveProjectFile(cwd, rawAudio);
    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`Voiceover segment WAV not found: ${resolvedPath}`);
    }
    const stat = fs.statSync(resolvedPath);
    if (!stat.isFile() || stat.size === 0) {
      throw new Error(`Voiceover segment WAV must be a non-empty file: ${resolvedPath}`);
    }
    const pauseAfterMs =
      typeof entry === "object" && entry !== null && entry.pauseAfterMs !== undefined && entry.pauseAfterMs !== null
        ? validatePauseMs(entry.pauseAfterMs, `Voiceover segment #${idx + 1} pauseAfterMs`)
        : cleanGapMs;
    return { audioPath: resolvedPath, pauseAfterMs };
  });

  let resolvedSampleRate = sampleRate;
  if (resolvedSampleRate === null || resolvedSampleRate === undefined) {
    resolvedSampleRate = readWavInfo(resolvedSegments[0].audioPath)?.sampleRate || 44100;
  } else if (typeof resolvedSampleRate !== "number" || !Number.isSafeInteger(resolvedSampleRate) || resolvedSampleRate <= 0) {
    throw new TypeError("sampleRate must be a positive integer when provided");
  }

  const filterComplex = buildVoiceoverConcatFilter({
    segments: resolvedSegments,
    pauseBetweenSegmentsMs: cleanGapMs,
    targetLufs: cleanLufs,
    sampleRate: resolvedSampleRate,
    trimSilence
  });

  const resolvedOutput = resolveProjectFile(cwd, outputPath);
  fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });

  const args = [
    "-y",
    ...resolvedSegments.flatMap((s) => ["-i", s.audioPath]),
    "-filter_complex",
    filterComplex,
    "-map",
    "[aout]",
    "-ar",
    String(resolvedSampleRate),
    "-ac",
    "1",
    "-c:a",
    "pcm_s16le",
    resolvedOutput
  ];

  await binaryRunner(ffmpegBin, args, { cwd, timeoutMs: DEFAULT_LONG_TIMEOUT_MS });

  return {
    outputPath: resolvedOutput,
    segmentCount: resolvedSegments.length,
    sampleRate: resolvedSampleRate,
    targetLufs: cleanLufs,
    filterComplex,
    ffmpegCommand: ffmpegBin,
    args
  };
}

/**
 * Build an FFmpeg atempo filter chain within [0.5, 2.0] per stage for any speed in (0.25, 4.0].
 */
export function buildAtempoFilterChain(speed) {
  const numSpeed = Number(speed);
  if (!Number.isFinite(numSpeed) || numSpeed <= 0.25 || numSpeed > 4.0) {
    throw new TypeError(`Invalid audio speed (${speed}); must be a finite number in (0.25, 4.0].`);
  }
  if (Math.abs(numSpeed - 1.0) < 1e-6) {
    return null;
  }
  const factors = [];
  let remaining = numSpeed;
  while (remaining > 2.0) {
    factors.push("atempo=2.0");
    remaining /= 2.0;
  }
  while (remaining < 0.5) {
    factors.push("atempo=0.5");
    remaining *= 2.0;
  }
  const finalFactor = Number(remaining.toFixed(6));
  factors.push(`atempo=${finalFactor}`);
  return factors.join(",");
}

/**
 * Adjust audio playback speed using FFmpeg atempo filter chaining with zero Python dependencies.
 */
export async function applyAudioSpeed(inputPathOrOpts, outputPath, speed, opts = {}) {
  const params =
    inputPathOrOpts && typeof inputPathOrOpts === "object"
      ? inputPathOrOpts
      : { inputPath: inputPathOrOpts, outputPath, speed, ...opts };

  const {
    inputPath,
    outputPath: rawOutputPath,
    speed: rawSpeed = 1.0,
    ffmpegPath = "ffmpeg",
    binaryRunner = execBinary,
    cwd = process.cwd()
  } = params;

  if (typeof inputPath !== "string" || !inputPath.trim()) {
    throw new TypeError("applyAudioSpeed requires a non-empty inputPath");
  }
  if (typeof rawOutputPath !== "string" || !rawOutputPath.trim()) {
    throw new TypeError("applyAudioSpeed requires a non-empty outputPath");
  }

  const filter = buildAtempoFilterChain(rawSpeed);
  const resolvedIn = resolveProjectFile(cwd, inputPath);
  const resolvedOut = resolveProjectFile(cwd, rawOutputPath);
  if (!fs.existsSync(resolvedIn) || !fs.statSync(resolvedIn).isFile() || fs.statSync(resolvedIn).size === 0) {
    throw new Error(`Input audio file not found or empty: ${resolvedIn}`);
  }

  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
  if (!filter) {
    if (resolvedIn !== resolvedOut) {
      fs.copyFileSync(resolvedIn, resolvedOut);
    }
    return { outputPath: resolvedOut, speed: 1.0, filter: null, skipped: true };
  }

  const ffmpegBin = typeof ffmpegPath === "string" && ffmpegPath.trim() ? ffmpegPath.trim() : "ffmpeg";
  const tempOut = `${resolvedOut}.speed.${process.pid}.${Date.now()}.wav`;
  const args = ["-y", "-i", resolvedIn, "-filter:a", filter, "-c:a", "pcm_s16le", tempOut];

  try {
    await binaryRunner(ffmpegBin, args, { cwd, timeoutMs: DEFAULT_LONG_TIMEOUT_MS });
    if (!fs.existsSync(tempOut) || fs.statSync(tempOut).size === 0) {
      throw new Error(`FFmpeg speed filter did not produce a non-empty WAV at ${tempOut}`);
    }
    fs.renameSync(tempOut, resolvedOut);
  } finally {
    if (fs.existsSync(tempOut)) {
      try {
        fs.rmSync(tempOut, { force: true });
      } catch {
        // Ignore cleanup failure on staging file
      }
    }
  }

  return {
    outputPath: resolvedOut,
    speed: Number(rawSpeed),
    filter,
    ffmpegCommand: ffmpegBin,
    args
  };
}

export { parseLoudnormStats, buildAudioMasterFilter, masterAudioMix } from "./audio-master.js";
