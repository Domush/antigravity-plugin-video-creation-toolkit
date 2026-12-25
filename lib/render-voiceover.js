import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { writeJianyingDraft } from "./jianying.js";
import { resolveActiveVideoPaths } from "./library-paths.js";
import { buildMediaChildEnv, DEFAULT_LONG_TIMEOUT_MS, execBinary, resolveProjectFile } from "./media.js";
import { buildRenderPlan, escapeFfmpegSubtitlePath, executeRenderPlan, parseResolution } from "./render-adapters.js";
import { detectCompositionEmbeddedMedia } from "./render-resolution.js";

export { detectCompositionEmbeddedMedia };

function isNonEmptyFile(filePath) {
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return false;
    throw err;
  }
}

function resolveExistingOptionalFile(cwd, filePath, label) {
  if (filePath === null || filePath === undefined || String(filePath).trim() === "") return null;
  const resolved = resolveProjectFile(cwd, filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`${label} file not found: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error(`${label} file must be a non-empty file: ${resolved}`);
  }
  return resolved;
}

/**
 * Resolve voiceover audio and SRT captions for vct_render, auto-discovering the video's voiceover/ dir unless disabled or overridden.
 */
export function resolveProjectVoiceover({
  cwd = process.cwd(),
  seriesId = null,
  videoId = null,
  voiceoverDir = null,
  audioPath = null,
  captionsPath = null,
  useVoiceover = true
} = {}) {
  if (useVoiceover !== undefined && useVoiceover !== null && typeof useVoiceover !== "boolean") {
    throw new TypeError("vct_render useVoiceover must be a boolean");
  }
  if (audioPath !== null && audioPath !== undefined && typeof audioPath !== "string") {
    throw new TypeError("vct_render audioPath must be a string");
  }
  if (captionsPath !== null && captionsPath !== undefined && typeof captionsPath !== "string") {
    throw new TypeError("vct_render captionsPath must be a string");
  }

  const hasExplicitAudio = typeof audioPath === "string" && audioPath.trim().length > 0;
  const hasExplicitCaptions = typeof captionsPath === "string" && captionsPath.trim().length > 0;

  if (useVoiceover === false) {
    const cleanAudio = hasExplicitAudio ? audioPath.trim() : null;
    const cleanCaptions =
      hasExplicitCaptions && path.basename(captionsPath.trim()).toLowerCase() !== "captions.srt"
        ? captionsPath.trim()
        : null;
    return {
      audioPath: cleanAudio,
      captionsPath: cleanCaptions,
      autoAttachedAudio: false,
      autoAttachedCaptions: false
    };
  }

  if (hasExplicitAudio) {
    return {
      audioPath: audioPath.trim(),
      captionsPath: hasExplicitCaptions ? captionsPath.trim() : null,
      autoAttachedAudio: false,
      autoAttachedCaptions: false
    };
  }

  const resolvedVoDir = voiceoverDir
    ? path.resolve(voiceoverDir)
    : resolveActiveVideoPaths(cwd, { seriesId, videoId }).voiceoverDir;
  const defaultWav = path.join(resolvedVoDir, "voiceover.wav");
  const defaultSrt = path.join(resolvedVoDir, "captions.srt");

  const foundWav = isNonEmptyFile(defaultWav) ? defaultWav : null;
  const foundSrt = !hasExplicitCaptions && isNonEmptyFile(defaultSrt) ? defaultSrt : null;

  return {
    audioPath: foundWav,
    captionsPath: hasExplicitCaptions ? captionsPath.trim() : foundSrt,
    autoAttachedAudio: Boolean(foundWav),
    autoAttachedCaptions: Boolean(foundSrt)
  };
}

/**
 * Probe an intermediate rendered video file to detect whether it already contains an audio stream.
 */
export async function detectVideoHasAudio({
  videoPath,
  ffprobePath = "ffprobe",
  binaryRunner = execBinary,
  cwd = process.cwd(),
  config = {}
} = {}) {
  if (!videoPath || !fs.existsSync(videoPath)) {
    return false;
  }
  const ffprobeBin = typeof ffprobePath === "string" && ffprobePath.trim() ? ffprobePath.trim() : "ffprobe";
  const env = buildMediaChildEnv({ ffprobePath: ffprobeBin, ...config }, process.env);
  try {
    const res = await binaryRunner(
      ffprobeBin,
      ["-v", "quiet", "-print_format", "json", "-show_streams", videoPath],
      { cwd, timeoutMs: 30000, env }
    );
    const parsed = JSON.parse(res?.stdout || "{}");
    return Array.isArray(parsed.streams) && parsed.streams.some((s) => s.codec_type === "audio");
  } catch (err) {
    throw new Error(`Failed to probe audio streams for "${videoPath}": ${err?.message || String(err)}`, { cause: err });
  }
}

/**
 * Build safe FFmpeg arguments to mux voiceover audio and/or burn SRT captions onto a rendered video.
 */
export function buildPostRenderMuxArgs({
  videoPath,
  outputPath,
  audioPath = null,
  captionsPath = null,
  hasExistingAudio = false,
  bgmVolume = 0.25,
  subtitleForceStyle = ""
}) {
  if (typeof videoPath !== "string" || !videoPath.trim()) {
    throw new TypeError("buildPostRenderMuxArgs requires a non-empty videoPath");
  }
  if (typeof outputPath !== "string" || !outputPath.trim()) {
    throw new TypeError("buildPostRenderMuxArgs requires a non-empty outputPath");
  }
  const hasAudio = typeof audioPath === "string" && audioPath.trim().length > 0;
  const hasCaptions = typeof captionsPath === "string" && captionsPath.trim().length > 0;
  if (!hasAudio && !hasCaptions) {
    throw new TypeError("buildPostRenderMuxArgs requires audioPath or captionsPath");
  }

  const args = ["-y", "-i", videoPath];
  if (hasAudio) {
    args.push("-i", audioPath);
  }

  const cleanStyle =
    typeof subtitleForceStyle === "string" && subtitleForceStyle.trim()
      ? `:force_style='${subtitleForceStyle.trim().replace(/'/g, "\\'")}'`
      : "";
  const subExpr = hasCaptions ? `subtitles='${escapeFfmpegSubtitlePath(captionsPath)}'${cleanStyle}` : "";
  const videoEncodeArgs = [
    "-c:v",
    "libx264",
    "-crf",
    "18",
    "-pix_fmt",
    "yuv420p",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709"
  ];

  if (hasAudio && hasExistingAudio) {
    const cleanBgmVol = Number.isFinite(Number(bgmVolume)) && Number(bgmVolume) >= 0 ? Number(bgmVolume) : 0.25;
    const mixGraph = `[0:a]volume=${cleanBgmVol}[bg];[1:a]volume=1.0[vo];[bg][vo]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]`;
    if (hasCaptions) {
      args.push(
        "-filter_complex",
        `[0:v]${subExpr}[vout];${mixGraph}`,
        "-map",
        "[vout]",
        "-map",
        "[aout]",
        ...videoEncodeArgs,
        "-c:a",
        "aac",
        "-ar",
        "48000",
        "-b:a",
        "192k"
      );
    } else {
      args.push("-filter_complex", mixGraph, "-map", "0:v:0", "-map", "[aout]", "-c:v", "copy", "-c:a", "aac", "-ar", "48000", "-b:a", "192k");
    }
  } else if (hasAudio) {
    if (hasCaptions) {
      args.push(
        "-vf",
        subExpr,
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        ...videoEncodeArgs,
        "-c:a",
        "aac",
        "-ar",
        "48000",
        "-b:a",
        "192k",
        "-shortest"
      );
    } else {
      args.push("-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-ar", "48000", "-b:a", "192k", "-shortest");
    }
  } else {
    args.push("-vf", subExpr, ...videoEncodeArgs);
    if (hasExistingAudio) {
      args.push("-c:a", "copy");
    }
  }

  args.push("-movflags", "+faststart", outputPath);
  return args;
}

/**
 * Run post-render FFmpeg mux/caption burn into final outputPath.
 */
export async function muxVoiceoverAndCaptions({
  videoPath,
  outputPath,
  audioPath = null,
  captionsPath = null,
  hasExistingAudio = null,
  ffmpegPath = "ffmpeg",
  ffprobePath = "ffprobe",
  config = {},
  binaryRunner = execBinary,
  cwd = process.cwd()
} = {}) {
  const resolvedVideo = resolveProjectFile(cwd, videoPath);
  const resolvedOutput = resolveProjectFile(cwd, outputPath);
  if (resolvedVideo === resolvedOutput) {
    throw new Error("muxVoiceoverAndCaptions videoPath and outputPath must be distinct files");
  }

  const resolvedAudio = resolveExistingOptionalFile(cwd, audioPath, "Audio");
  const resolvedCaptions = resolveExistingOptionalFile(cwd, captionsPath, "Captions");
  if (!resolvedAudio && !resolvedCaptions) {
    throw new TypeError("muxVoiceoverAndCaptions requires audioPath or captionsPath");
  }

  const videoHasAudio =
    typeof hasExistingAudio === "boolean"
      ? hasExistingAudio
      : await detectVideoHasAudio({ videoPath: resolvedVideo, ffprobePath, binaryRunner, cwd, config });

  const args = buildPostRenderMuxArgs({
    videoPath: resolvedVideo,
    outputPath: resolvedOutput,
    audioPath: resolvedAudio,
    captionsPath: resolvedCaptions,
    hasExistingAudio: videoHasAudio
  });

  const ffmpegBin = typeof ffmpegPath === "string" && ffmpegPath.trim() ? ffmpegPath.trim() : "ffmpeg";
  const env = buildMediaChildEnv({ ffmpegPath: ffmpegBin, ffprobePath, ...config }, process.env);
  fs.mkdirSync(path.dirname(resolvedOutput), { recursive: true });
  await binaryRunner(ffmpegBin, args, { cwd, timeoutMs: DEFAULT_LONG_TIMEOUT_MS, env });

  return {
    outputPath: resolvedOutput,
    audioPath: resolvedAudio,
    captionsPath: resolvedCaptions,
    hasExistingAudio: videoHasAudio,
    ffmpegCommand: ffmpegBin,
    args
  };
}

/**
 * Execute a render plan and run post-render FFmpeg voiceover/caption muxing for non-FFmpeg engines when needed.
 */
export async function executeRenderWithVoiceover({
  plan,
  engine,
  cwd,
  entry,
  inputs,
  resolution,
  fps,
  previewSeconds,
  durationSec,
  composition,
  voiceover,
  useVoiceover = true,
  config,
  binaryRunner
}) {
  const embedded = engine === "ffmpeg" ? { embeddedAudio: false, embeddedCaptions: false } : detectCompositionEmbeddedMedia({ cwd, entry });
  const effectiveAudioPath =
    embedded.embeddedAudio && (voiceover?.autoAttachedAudio || path.basename(String(voiceover?.audioPath || "")).toLowerCase() === "voiceover.wav")
      ? null
      : (voiceover?.audioPath || null);
  const skipCaptionsForDisabledVo =
    useVoiceover === false &&
    (!voiceover?.captionsPath || path.basename(String(voiceover.captionsPath)).toLowerCase() === "captions.srt");
  const effectiveCaptionsPath =
    embedded.embeddedCaptions || skipCaptionsForDisabledVo ? null : (voiceover?.captionsPath || null);

  const hasAudio = Boolean(effectiveAudioPath);
  const hasCaptions = Boolean(effectiveCaptionsPath);

  const needsPostMux =
    engine !== "ffmpeg" &&
    (hasCaptions || hasAudio);

  if (!needsPostMux) {
    const execRes = await executeRenderPlan(plan, { cwd, config, binaryRunner });
    return { execRes, postMux: null, embedded };
  }

  const parsedOut = path.parse(plan.outPath);
  const tempOutPath = path.join(parsedOut.dir, `${parsedOut.name}.raw${parsedOut.ext || ".mp4"}`);
  const tempPlan = buildRenderPlan({
    engine,
    cwd,
    entry,
    inputs,
    outPath: tempOutPath,
    resolution,
    fps,
    previewSeconds,
    durationSec,
    composition,
    audioPath: null,
    captionsPath: null,
    config
  });

  try {
    const execRes = await executeRenderPlan(tempPlan, { cwd, config, binaryRunner });
    const ffprobeBin = config.ffprobePath || "ffprobe";
    const videoHasAudio = await detectVideoHasAudio({
      videoPath: tempOutPath,
      ffprobePath: ffprobeBin,
      binaryRunner,
      cwd,
      config
    });
    const postMuxAudio =
      videoHasAudio && effectiveAudioPath && (voiceover?.autoAttachedAudio || embedded.embeddedAudio)
        ? null
        : effectiveAudioPath;
    if (!postMuxAudio && !effectiveCaptionsPath) {
      fs.mkdirSync(path.dirname(plan.outPath), { recursive: true });
      fs.renameSync(tempOutPath, plan.outPath);
      return { execRes, postMux: null, embedded };
    }
    const postMux = await muxVoiceoverAndCaptions({
      videoPath: tempOutPath,
      outputPath: plan.outPath,
      audioPath: postMuxAudio,
      captionsPath: effectiveCaptionsPath,
      hasExistingAudio: videoHasAudio,
      ffmpegPath: config.ffmpegPath || "ffmpeg",
      ffprobePath: ffprobeBin,
      config,
      binaryRunner,
      cwd
    });
    return { execRes, postMux, embedded };
  } finally {
    if (fs.existsSync(tempOutPath)) {
      fs.rmSync(tempOutPath, { force: true });
    }
  }
}

/**
 * Optionally export a JianYing/CapCut sidecar draft directory after a render completes.
 */
export function exportJianyingRenderDraft({
  cwd,
  storyboardPath,
  outPath,
  resolution,
  fps,
  durationSec,
  jianyingName,
  captionsPath
}) {
  let storyboardShots = [];
  if (fs.existsSync(storyboardPath)) {
    const sb = readJsonObjectStrict(storyboardPath, "storyboard");
    if (Array.isArray(sb.shots)) storyboardShots = sb.shots;
  }
  const { width, height } = parseResolution(resolution);
  const draftName =
    typeof jianyingName === "string" && jianyingName.trim()
      ? jianyingName.trim()
      : path.parse(outPath).name;
  return writeJianyingDraft({
    name: draftName,
    outDir: path.dirname(outPath),
    videoPath: outPath,
    width,
    height,
    fps,
    durationSec,
    storyboardShots,
    captionsPath: captionsPath ? resolveProjectFile(cwd, captionsPath) : null
  });
}

/**
 * Stop managed Higgs Audio v3 (audio.cpp) server when a full (non-smoke) render completes and ttsAutoStopAfterRender is enabled.
 */
export async function maybeStopTtsAfterRender({ previewSeconds, config, ttsDaemon }) {
  if ((previewSeconds && previewSeconds > 0) || !config?.ttsAutoStopAfterRender || typeof ttsDaemon?.stopServer !== "function") {
    return false;
  }
  try {
    const stopRes = await ttsDaemon.stopServer();
    return Boolean(stopRes?.stopped);
  } catch (err) {
    process.stderr.write(`[vct-render] Failed to stop TTS server after render: ${err?.message || String(err)}\n`);
    return false;
  }
}
