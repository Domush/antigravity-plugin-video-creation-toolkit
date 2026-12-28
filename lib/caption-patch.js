/**
 * Fast FFmpeg caption burn-in and audio-only swap utility for already-rendered MP4s.
 *
 * Avoids re-capturing every frame in headless Chrome when only subtitles or audio
 * changed. Note: `--captions`/`--words` burns subtitles on top of `inputVideoPath`,
 * so clean base MP4s without prior burned-in captions are ideal for caption
 * replacement, whereas audio-only swaps (`--no-burn` or `--audio` alone) stream-copy
 * the video track cleanly on any rendered MP4.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildAssFromWordsOrSrt, compileAssDocument, formatAssTimestamp, validatePositiveInt } from "./caption-ass.js";
import { assertRegularNonSymlinkFile, lstatIfExists, normalizePathForCompare, readJsonFile } from "./fs-safe.js";
import { buildMediaChildEnv, DEFAULT_LONG_TIMEOUT_MS, execBinary, resolveMediaBinaries } from "./media.js";
import { escapeFfmpegSubtitlePath } from "./render-adapters.js";

export { buildAssFromWordsOrSrt, formatAssTimestamp };

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function requirePathString(rawPath, label) {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    throw new TypeError(`patchVideoCaptionsAndAudio requires a non-empty ${label}.`);
  }
  return rawPath.trim();
}

function resolveOptionalInputFile(rawPath, label, cwd) {
  if (rawPath === null || rawPath === undefined) return null;
  const cleaned = requirePathString(rawPath, label);
  const abs = path.resolve(cwd, cleaned);
  assertRegularNonSymlinkFile(abs, label, { allowEmpty: false });
  return abs;
}

function assertOutputDistinctFrom(outputPath, otherPath, otherLabel) {
  if (!otherPath) return;
  if (normalizePathForCompare(outputPath) === normalizePathForCompare(otherPath)) {
    throw new Error(`Refusing to overwrite ${otherLabel} in place: "${outputPath}". Choose a different outputVideoPath.`);
  }
  if (fs.existsSync(outputPath) && fs.existsSync(otherPath)) {
    if (normalizePathForCompare(fs.realpathSync(outputPath)) === normalizePathForCompare(fs.realpathSync(otherPath))) {
      throw new Error(`Refusing to overwrite ${otherLabel} in place: "${outputPath}". Choose a different outputVideoPath.`);
    }
  }
}

async function probeVideoMeta(ffprobeBin, videoPath, { cwd, env, binaryRunner }) {
  const res = await binaryRunner(
    ffprobeBin,
    ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", videoPath],
    { cwd, timeoutMs: 30000, env }
  );
  let parsed;
  try {
    parsed = JSON.parse(res?.stdout || "{}");
  } catch (err) {
    throw new Error(`Failed to parse ffprobe JSON for "${videoPath}": ${err.message}`, { cause: err });
  }
  const streams = Array.isArray(parsed?.streams) ? parsed.streams : [];
  const videoStream = streams.find((s) => s.codec_type === "video") || null;
  const audioStream = streams.find((s) => s.codec_type === "audio") || null;
  if (!videoStream) {
    throw new Error(`No video stream found in input media: "${videoPath}".`);
  }
  const durationRaw = Number.parseFloat(parsed?.format?.duration ?? videoStream?.duration ?? "NaN");
  return {
    width: Number.isSafeInteger(videoStream.width) && videoStream.width > 0 ? videoStream.width : null,
    height: Number.isSafeInteger(videoStream.height) && videoStream.height > 0 ? videoStream.height : null,
    durationSec: Number.isFinite(durationRaw) && durationRaw >= 0 ? round3(durationRaw) : null,
    hasAudio: Boolean(audioStream)
  };
}

/**
 * Update subtitles and/or swap audio on an already-rendered MP4 via FFmpeg without
 * re-capturing browser frames. Audio-only swaps use `-c:v copy` (zero re-encode).
 * Note: caption burn-in overlays subtitles on top of `inputVideoPath`; use a clean
 * base render without pre-burned captions when replacing subtitle text.
 */
export async function patchVideoCaptionsAndAudio({
  inputVideoPath,
  outputVideoPath,
  captionsPath = null,
  wordsPath = null,
  audioPath = null,
  width = null,
  height = null,
  fontFamily = "Inter",
  fontSize = null,
  primaryColor = "#FFFFFF",
  highlightColor = "#FACC15",
  outlineColor = "#000000",
  marginV = undefined,
  alignment = 2,
  maxWordsPerCue = null,
  maxCharsPerCue = null,
  pauseBreakSec = 0.55,
  burnCaptions = true,
  videoCodec = "libx264",
  crf = 18,
  preset = "veryfast",
  ffmpegBin = null,
  ffprobeBin = null,
  audioBitrate = "192k",
  audioSampleRate = 48000,
  config = {},
  cwd = process.cwd(),
  binaryRunner = execBinary
} = {}) {
  const absInput = path.resolve(cwd, requirePathString(inputVideoPath, "inputVideoPath"));
  assertRegularNonSymlinkFile(absInput, "inputVideoPath", { allowEmpty: false });

  const absOutput = path.resolve(cwd, requirePathString(outputVideoPath, "outputVideoPath"));
  const existingOut = lstatIfExists(absOutput);
  if (existingOut?.isSymbolicLink()) {
    throw new Error(`Refusing to overwrite symlink outputVideoPath: "${absOutput}".`);
  }
  if (existingOut && !existingOut.isFile()) {
    throw new Error(`outputVideoPath must be a regular file path: "${absOutput}".`);
  }

  const resolvedCaptions = resolveOptionalInputFile(captionsPath, "captionsPath", cwd);
  const resolvedWords = resolveOptionalInputFile(wordsPath, "wordsPath", cwd);
  const resolvedAudio = resolveOptionalInputFile(audioPath, "audioPath", cwd);
  if (resolvedCaptions && resolvedWords) {
    throw new TypeError("Provide either captionsPath or wordsPath, not both.");
  }

  assertOutputDistinctFrom(absOutput, absInput, "inputVideoPath");
  assertOutputDistinctFrom(absOutput, resolvedCaptions, "captionsPath");
  assertOutputDistinctFrom(absOutput, resolvedWords, "wordsPath");
  assertOutputDistinctFrom(absOutput, resolvedAudio, "audioPath");

  const hasCaptionSource = Boolean(resolvedCaptions || resolvedWords);
  const shouldBurn = Boolean(burnCaptions && hasCaptionSource);
  const shouldReplaceAudio = Boolean(resolvedAudio);
  if (!shouldBurn && !shouldReplaceAudio) {
    throw new TypeError(
      hasCaptionSource && !burnCaptions
        ? "Nothing to patch: burnCaptions is false and no audioPath was provided."
        : "Nothing to patch: provide at least one of captionsPath, wordsPath, or audioPath."
    );
  }

  const effVideoCodec = requirePathString(videoCodec, "videoCodec");
  const effPreset = requirePathString(preset, "preset");
  const effAudioBitrate = requirePathString(audioBitrate, "audioBitrate");
  if (typeof crf !== "number" || !Number.isFinite(crf) || crf < 0 || crf > 51) {
    throw new TypeError(`crf must be a finite number between 0 and 51 (received ${JSON.stringify(crf)}).`);
  }
  const effCrf = crf;
  const effSampleRate = validatePositiveInt(audioSampleRate, "audioSampleRate");

  const env = buildMediaChildEnv(config, process.env);
  const resolvedBins = resolveMediaBinaries(config, process.env);
  const effFfmpeg = ffmpegBin !== null && ffmpegBin !== undefined
    ? requirePathString(ffmpegBin, "ffmpegBin")
    : (config?.ffmpegPath || resolvedBins.ffmpegPath || "ffmpeg");
  const effFfprobe = ffprobeBin !== null && ffprobeBin !== undefined
    ? requirePathString(ffprobeBin, "ffprobeBin")
    : (config?.ffprobePath || resolvedBins.ffprobePath || "ffprobe");

  const meta = await probeVideoMeta(effFfprobe, absInput, { cwd, env, binaryRunner });
  const resolvedWidth = width !== null && width !== undefined ? validatePositiveInt(width, "width") : meta.width;
  const resolvedHeight = height !== null && height !== undefined ? validatePositiveInt(height, "height") : meta.height;
  if (shouldBurn && (!resolvedWidth || !resolvedHeight)) {
    throw new Error(`Unable to determine video dimensions for "${absInput}". Pass explicit width and height.`);
  }

  const mode = !shouldBurn
    ? "audio-copy"
    : (shouldReplaceAudio ? "captions-and-audio" : "captions-only");

  fs.mkdirSync(path.dirname(absOutput), { recursive: true });
  const outExt = path.extname(absOutput) || ".mp4";
  const outStem = path.basename(absOutput, path.extname(absOutput));
  const tmpOutPath = path.join(path.dirname(absOutput), `.${outStem}.${process.pid}.${randomUUID()}.tmp${outExt}`);

  let tmpDir = null;
  let cueCount = 0;
  try {
    const args = ["-y", "-i", absInput];
    if (shouldReplaceAudio) {
      args.push("-i", resolvedAudio);
    }

    if (shouldBurn) {
      const assInput = resolvedWords
        ? { words: readJsonFile(resolvedWords, "words") }
        : { srtContent: fs.readFileSync(resolvedCaptions, "utf8") };
      const compiled = compileAssDocument({
        ...assInput,
        width: resolvedWidth,
        height: resolvedHeight,
        fontFamily,
        fontSize,
        primaryColor,
        highlightColor,
        outlineColor,
        marginV,
        alignment,
        maxWordsPerCue,
        maxCharsPerCue,
        pauseBreakSec
      });
      cueCount = compiled.cueCount;
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-caption-patch-"));
      const assPath = path.join(tmpDir, "captions.ass");
      fs.writeFileSync(assPath, compiled.assContent, "utf8");
      args.push("-vf", `ass='${escapeFfmpegSubtitlePath(assPath)}'`);

      if (shouldReplaceAudio) {
        args.push("-map", "0:v:0", "-map", "1:a:0");
      } else {
        args.push("-map", "0:v:0");
        if (meta.hasAudio) args.push("-map", "0:a:0");
      }
      args.push("-c:v", effVideoCodec, "-crf", String(effCrf), "-preset", effPreset, "-pix_fmt", "yuv420p");
      if (shouldReplaceAudio) {
        args.push("-c:a", "aac", "-b:a", effAudioBitrate, "-ar", String(effSampleRate), "-ac", "2", "-shortest");
      } else if (meta.hasAudio) {
        args.push("-c:a", "copy");
      }
      args.push("-movflags", "+faststart", tmpOutPath);
    } else {
      args.push(
        "-map", "0:v:0",
        "-map", "1:a:0",
        "-c:v", "copy",
        "-c:a", "aac",
        "-b:a", effAudioBitrate,
        "-ar", String(effSampleRate),
        "-ac", "2",
        "-shortest",
        "-movflags", "+faststart",
        tmpOutPath
      );
    }

    await binaryRunner(effFfmpeg, args, { cwd, env, timeoutMs: DEFAULT_LONG_TIMEOUT_MS });
    const tmpStat = assertRegularNonSymlinkFile(tmpOutPath, "patched video output", { allowEmpty: false });
    fs.renameSync(tmpOutPath, absOutput);

    return {
      ok: true,
      inputVideoPath: absInput,
      outputVideoPath: absOutput,
      mode,
      burnedCaptions: shouldBurn,
      replacedAudio: shouldReplaceAudio,
      width: resolvedWidth,
      height: resolvedHeight,
      durationSec: meta.durationSec,
      cueCount,
      sizeBytes: tmpStat.size
    };
  } catch (err) {
    try {
      fs.rmSync(tmpOutPath, { force: true });
    } catch (cleanupErr) {
      process.stderr.write(`caption-patch: failed to remove temp output "${tmpOutPath}": ${cleanupErr.message}\n`);
    }
    throw err;
  } finally {
    if (tmpDir) {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch (cleanupErr) {
        process.stderr.write(`caption-patch: failed to remove temp dir "${tmpDir}": ${cleanupErr.message}\n`);
      }
    }
  }
}
