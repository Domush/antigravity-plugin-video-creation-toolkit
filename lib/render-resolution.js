import fs from "node:fs";
import path from "node:path";
import { RESOLUTION_MAX, RESOLUTION_MIN, RESOLUTION_RE, VALID_ENGINES, VALID_WHISPER_MODELS } from "./config.js";
import { buildMediaChildEnv, execBinary, resolveProjectFile } from "./media.js";
import { resolveMediaFileWithSourceRefs } from "./video-context.js";

const VALID_ASPECT_RATIOS = new Set(["16:9", "9:16", "1:1", "4:5", "21:9"]);
const SOURCE_INSPECT_EXTS = new Set([".html", ".htm", ".js", ".mjs", ".jsx", ".ts", ".tsx"]);
const MAX_INSPECT_FILES = 24;
const MAX_INSPECT_BYTES = 512 * 1024;

/**
 * Parse and bound-check a WxH resolution string.
 */
export function parseResolution(resolution) {
  if (typeof resolution !== "string" || !resolution.trim()) {
    throw new TypeError("resolution must be a non-empty WxH string");
  }
  const match = RESOLUTION_RE.exec(resolution.trim().toLowerCase());
  if (!match) {
    throw new TypeError(`Invalid resolution "${resolution}". Expected WxH (e.g. 1920x1080).`);
  }
  const width = Number.parseInt(match[1], 10);
  const height = Number.parseInt(match[2], 10);
  if (width < RESOLUTION_MIN || height < RESOLUTION_MIN || width > RESOLUTION_MAX || height > RESOLUTION_MAX) {
    throw new TypeError(`Resolution "${resolution}" out of supported bounds [${RESOLUTION_MIN}..${RESOLUTION_MAX}].`);
  }
  return { width, height, normalized: `${width}x${height}` };
}

/**
 * Map a profile aspectRatio string ("16:9", "9:16", "1:1", "4:5", "21:9") to a WxH resolution.
 */
export function mapAspectRatioToResolution(aspectRatio, config = {}) {
  if (typeof aspectRatio !== "string" || !aspectRatio.trim()) {
    throw new TypeError(`Invalid aspectRatio "${String(aspectRatio)}". Expected one of: 16:9, 9:16, 1:1, 4:5, 21:9.`);
  }
  const normalized = aspectRatio.trim();
  if (!VALID_ASPECT_RATIOS.has(normalized)) {
    throw new TypeError(`Invalid aspectRatio "${normalized}". Expected one of: 16:9, 9:16, 1:1, 4:5, 21:9.`);
  }
  if (normalized === "9:16") {
    return parseResolution(config?.verticalAspect || "1080x1920").normalized;
  }
  if (normalized === "1:1") {
    return "1080x1080";
  }
  if (normalized === "4:5") {
    return "1080x1350";
  }
  if (normalized === "21:9") {
    return "2560x1080";
  }
  return parseResolution(config?.defaultResolution || "1920x1080").normalized;
}

/**
 * Resolve target render resolution from explicit arg, profile.format.resolution, profile.format.aspectRatio, or config.defaultResolution.
 */
export function resolveRenderResolution({ resolution = null, profile = null, config = {} } = {}) {
  if (resolution !== null && resolution !== undefined) {
    return parseResolution(resolution).normalized;
  }
  const format = profile?.format || null;
  if (format?.resolution !== undefined && format?.resolution !== null) {
    return parseResolution(format.resolution).normalized;
  }
  if (format?.aspectRatio !== undefined && format?.aspectRatio !== null) {
    return mapAspectRatioToResolution(format.aspectRatio, config);
  }
  return parseResolution(config?.defaultResolution || "1920x1080").normalized;
}

/**
 * Resolve storyboard viewport from profile.format.resolution, profile.format.aspectRatio, or config.defaultResolution (or null).
 */
export function resolveProfileViewport(profile, config = {}) {
  const format = profile?.format || null;
  if (format?.resolution !== undefined && format?.resolution !== null) {
    return parseResolution(format.resolution).normalized;
  }
  if (format?.aspectRatio !== undefined && format?.aspectRatio !== null) {
    return mapAspectRatioToResolution(format.aspectRatio, config);
  }
  if (config?.defaultResolution !== undefined && config?.defaultResolution !== null) {
    if (typeof config.defaultResolution === "string" && config.defaultResolution.trim() === "") {
      return null;
    }
    return parseResolution(config.defaultResolution).normalized;
  }
  return null;
}

/**
 * Post-scale a rendered MP4 via FFmpeg when the engine could not enforce a custom WxH directly.
 */
export async function postScaleVideoIfNeeded({
  videoPath,
  targetWidth,
  targetHeight,
  config = {},
  cwd = process.cwd(),
  binaryRunner = execBinary,
  timeoutMs = 300000
}) {
  if (!videoPath || !fs.existsSync(videoPath)) {
    return { scaled: false };
  }
  const env = buildMediaChildEnv(config, process.env);
  const ffprobeBin = config?.ffprobePath || "ffprobe";
  let probeData = null;
  try {
    const res = await binaryRunner(
      ffprobeBin,
      ["-v", "quiet", "-print_format", "json", "-show_streams", videoPath],
      { cwd, timeoutMs: 30000, env }
    );
    probeData = JSON.parse(res?.stdout || "{}");
  } catch (err) {
    throw new Error(`postScaleVideoIfNeeded failed to probe "${videoPath}": ${err?.message || String(err)}`, { cause: err });
  }
  const videoStream = Array.isArray(probeData?.streams)
    ? probeData.streams.find((s) => s.codec_type === "video")
    : null;
  if (!videoStream || !videoStream.width || !videoStream.height) {
    return { scaled: false };
  }
  if (videoStream.width === targetWidth && videoStream.height === targetHeight) {
    return { scaled: false };
  }

  const parsed = path.parse(videoPath);
  const preScalePath = path.join(parsed.dir, `${parsed.name}.prescale${parsed.ext || ".mp4"}`);
  const ffmpegBin = config?.ffmpegPath || "ffmpeg";
  const vf = `scale=${targetWidth}:${targetHeight}:force_original_aspect_ratio=decrease,pad=${targetWidth}:${targetHeight}:(ow-iw)/2:(oh-ih)/2:color=#000000,setsar=1`;

  fs.renameSync(videoPath, preScalePath);
  try {
    await binaryRunner(
      ffmpegBin,
      ["-y", "-i", preScalePath, "-vf", vf, "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "copy", "-movflags", "+faststart", videoPath],
      { cwd, timeoutMs, env }
    );
    return { scaled: true, from: `${videoStream.width}x${videoStream.height}`, to: `${targetWidth}x${targetHeight}` };
  } catch (err) {
    if (!fs.existsSync(videoPath) && fs.existsSync(preScalePath)) {
      fs.renameSync(preScalePath, videoPath);
    }
    throw err;
  } finally {
    if (fs.existsSync(preScalePath)) {
      fs.rmSync(preScalePath, { force: true });
    }
  }
}

function collectCompositionSourceFiles(entryPath) {
  const files = [];
  const seen = new Set();
  const addFile = (filePath) => {
    if (files.length >= MAX_INSPECT_FILES) return;
    const resolved = path.resolve(filePath);
    if (seen.has(resolved)) return;
    if (!SOURCE_INSPECT_EXTS.has(path.extname(resolved).toLowerCase())) return;
    try {
      const st = fs.statSync(resolved);
      if (st.isFile() && st.size <= MAX_INSPECT_BYTES) {
        seen.add(resolved);
        files.push(resolved);
      }
    } catch (err) {
      if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return;
      throw err;
    }
  };

  try {
    const st = fs.statSync(entryPath);
    if (st.isFile()) {
      addFile(entryPath);
    } else if (st.isDirectory()) {
      const scanDir = (dir, depth) => {
        if (depth > 2 || files.length >= MAX_INSPECT_FILES) return;
        for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
          if (item.name === "node_modules" || item.name === ".vct" || item.name === ".git") continue;
          const full = path.join(dir, item.name);
          if (item.isFile()) addFile(full);
          else if (item.isDirectory()) scanDir(full, depth + 1);
        }
      };
      scanDir(entryPath, 0);
    }
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") return [];
    throw err;
  }
  return files;
}

function stripSourceComments(sourceText) {
  return String(sourceText || "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/[^\r\n]*/g, "$1");
}

/**
 * Inspect local HTML/JS/TSX composition sources for embedded voiceover audio or captions markers.
 */
export function detectCompositionEmbeddedMedia({ cwd = process.cwd(), entry = "" } = {}) {
  if (typeof entry !== "string" || !entry.trim() || /^(https?|file):\/\//i.test(entry.trim())) {
    return { embeddedAudio: false, embeddedCaptions: false, inspectedFiles: 0 };
  }
  const resolvedEntry = resolveProjectFile(cwd, entry);
  if (!fs.existsSync(resolvedEntry)) {
    return { embeddedAudio: false, embeddedCaptions: false, inspectedFiles: 0 };
  }

  const files = collectCompositionSourceFiles(resolvedEntry);
  let embeddedAudio = false;
  let embeddedCaptions = false;

  for (const file of files) {
    let text = "";
    try {
      text = stripSourceComments(fs.readFileSync(file, "utf8"));
    } catch (err) {
      if (err?.code === "ENOENT" || err?.code === "ENOTDIR") continue;
      throw err;
    }
    if (!embeddedAudio) {
      const hasEmbeddedAttr = /data-vct-audio\s*=\s*["']embedded["']/i.test(text);
      const hasAudioVoiceover =
        /<audio\b[^>]*voiceover/i.test(text) ||
        (/<audio\b/i.test(text) && /voiceover\.wav|\.vct\/voiceover\//i.test(text));
      const hasJsVoiceoverAudio =
        /<Audio\b[^>]*voiceover/i.test(text) ||
        /(?:new\s+Audio\s*\(|<Audio\b|src\s*[:=]\s*["'`][^"'`]*)(?:voiceover\.wav|\.vct\/voiceover\/voiceover\.wav)/i.test(text);
      if (hasEmbeddedAttr || hasAudioVoiceover || hasJsVoiceoverAudio) {
        embeddedAudio = true;
      }
    }
    if (!embeddedCaptions) {
      const hasCaptionsAttr = /data-(?:vct-)?captions\s*=\s*["']embedded["']/i.test(text);
      const hasTrackTag = /<track\b[^>]*kind\s*=\s*["'](?:captions|subtitles)["']/i.test(text);
      const hasCaptionMarkers =
        /\b(?:renderCaptions|burnCaptions|captionCues|subtitlesCues|VCT_CAPTIONS)\b/.test(text);
      if (hasCaptionsAttr || hasTrackTag || hasCaptionMarkers) {
        embeddedCaptions = true;
      }
    }
    if (embeddedAudio && embeddedCaptions) break;
  }

  return { embeddedAudio, embeddedCaptions, inspectedFiles: files.length };
}

/**
 * Validate and normalize vct_render primitive input types fail-fast.
 */
export function validateRenderInputs({
  engine,
  project,
  config,
  exportJianying,
  entry,
  inputs,
  outPath,
  jianyingName,
  audioPath,
  captionsPath,
  composition,
  previewSeconds,
  asyncMode
}) {
  const resolvedEngine = String(engine || project?.active_engine || config.defaultEngine || "")
    .trim()
    .toLowerCase();
  if (!VALID_ENGINES.has(resolvedEngine)) {
    throw new TypeError(
      `Invalid vct_render engine "${String(engine)}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`
    );
  }
  if (typeof exportJianying !== "boolean") {
    throw new TypeError("vct_render exportJianying must be a boolean");
  }
  if (entry !== null && entry !== undefined && typeof entry !== "string") {
    throw new TypeError("vct_render entry must be a string");
  }
  if (inputs !== null && inputs !== undefined && !Array.isArray(inputs)) {
    throw new TypeError("vct_render inputs must be an array of file paths");
  }
  if (outPath !== null && outPath !== undefined && typeof outPath !== "string") {
    throw new TypeError("vct_render outPath must be a string");
  }
  if (jianyingName !== null && jianyingName !== undefined && typeof jianyingName !== "string") {
    throw new TypeError("vct_render jianyingName must be a string");
  }
  if (audioPath !== null && audioPath !== undefined && typeof audioPath !== "string") {
    throw new TypeError("vct_render audioPath must be a string");
  }
  if (captionsPath !== null && captionsPath !== undefined && typeof captionsPath !== "string") {
    throw new TypeError("vct_render captionsPath must be a string");
  }
  if (composition !== null && composition !== undefined && typeof composition !== "string") {
    throw new TypeError("vct_render composition must be a string");
  }
  if (asyncMode !== undefined && asyncMode !== null && typeof asyncMode !== "boolean") {
    throw new TypeError("vct_render async must be a boolean");
  }
  let cleanPreview = null;
  if (previewSeconds !== null && previewSeconds !== undefined) {
    if (typeof previewSeconds !== "number" || !Number.isFinite(previewSeconds) || previewSeconds <= 0) {
      throw new TypeError("vct_render previewSeconds must be a positive number");
    }
    cleanPreview = previewSeconds;
  }
  return { resolvedEngine, cleanPreview };
}

/**
 * Validate vct_audio action='transcribe' input arguments fail-fast.
 */
export function validateTranscribeInputs({
  cwd,
  config,
  video = null,
  inputPath,
  language,
  model,
  detectSilences,
  minSilenceMs,
  detectRetakes,
  asyncMode
}) {
  if (asyncMode !== undefined && asyncMode !== null && typeof asyncMode !== "boolean") {
    throw new TypeError("vct_audio async must be a boolean");
  }
  const resolvedInput = resolveMediaFileWithSourceRefs(cwd, inputPath, video);
  if (!fs.existsSync(resolvedInput) || !fs.statSync(resolvedInput).isFile()) {
    throw new Error(`Input media file not found: ${resolvedInput}`);
  }
  if (typeof detectSilences !== "boolean") {
    throw new TypeError("vct_audio detectSilences must be a boolean");
  }
  if (typeof detectRetakes !== "boolean") {
    throw new TypeError("vct_audio detectRetakes must be a boolean");
  }
  const resolvedModel = (model ?? config.whisperModel ?? "base").toString().trim().toLowerCase();
  if (resolvedModel !== "auto" && !VALID_WHISPER_MODELS.has(resolvedModel)) {
    throw new TypeError(
      `Invalid Whisper model "${resolvedModel}". Expected "auto" or one of: ${Array.from(VALID_WHISPER_MODELS).join(", ")}`
    );
  }
  const resolvedSilenceMs = minSilenceMs ?? config.minSilenceMs ?? 450;
  if (typeof resolvedSilenceMs !== "number" || !Number.isSafeInteger(resolvedSilenceMs) || resolvedSilenceMs <= 0) {
    throw new TypeError("vct_audio minSilenceMs must be a positive integer");
  }
  if (language !== null && language !== undefined && typeof language !== "string") {
    throw new TypeError("vct_audio language must be a string");
  }
  return { resolvedInput, resolvedModel, resolvedSilenceMs };
}

/**
 * Validate vct_audio action='beat_sync' input arguments fail-fast.
 */
export function validateBeatSyncInputs({ cwd, config, profile = null, video = null, audioPath, fps, sensitivity, asyncMode }) {
  if (asyncMode !== undefined && asyncMode !== null && typeof asyncMode !== "boolean") {
    throw new TypeError("vct_audio async must be a boolean");
  }
  const resolvedAudio = resolveMediaFileWithSourceRefs(cwd, audioPath, video);
  if (!fs.existsSync(resolvedAudio) || !fs.statSync(resolvedAudio).isFile()) {
    throw new Error(`Audio file not found: ${resolvedAudio}`);
  }
  const resolvedFps = fps ?? profile?.format?.fps ?? config.defaultFps ?? 30;
  if (typeof resolvedFps !== "number" || !Number.isFinite(resolvedFps) || resolvedFps <= 0 || resolvedFps > 240) {
    throw new TypeError("vct_audio fps must be in (0, 240] (greater than 0 and at most 240)");
  }
  if (typeof sensitivity !== "number" || !Number.isFinite(sensitivity) || sensitivity <= 0 || sensitivity > 1) {
    throw new TypeError("vct_audio sensitivity must be a number in (0, 1]");
  }
  return { resolvedAudio, resolvedFps };
}

/**
 * Record job result and build structured vct_render response payload.
 */
export function recordAndBuildRenderResult({
  store,
  sessionId,
  seriesId = null,
  videoId = null,
  cwd,
  resolvedEngine,
  entry,
  inputs,
  plan,
  durationMs,
  resolvedResolution,
  resolvedFps,
  cleanPreview,
  isSmokeTest,
  exportJianying,
  jianying,
  voiceover,
  postMux,
  execRes,
  ttsStopped
}) {
  const inputRef = entry || (Array.isArray(inputs) ? inputs[0] : null) || null;
  store.recordJob({
    sessionId,
    worktree: cwd,
    ...(seriesId ? { seriesId } : {}),
    ...(videoId ? { videoId } : {}),
    tool: "vct_render",
    engine: resolvedEngine,
    status: "ok",
    inputPath: inputRef,
    outputPath: plan.outPath,
    durationMs,
    metadata: {
      resolution: resolvedResolution,
      fps: resolvedFps,
      previewSeconds: cleanPreview,
      isSmokeTest,
      exportJianying,
      jianyingDraftDir: jianying?.draftDir || null,
      autoAttachedAudio: voiceover.autoAttachedAudio,
      autoAttachedCaptions: voiceover.autoAttachedCaptions,
      postMuxed: Boolean(postMux),
      ttsStopped
    }
  });
  return {
    engine: resolvedEngine,
    ...(seriesId ? { seriesId } : {}),
    ...(videoId ? { videoId } : {}),
    outPath: plan.outPath,
    resolution: resolvedResolution,
    fps: resolvedFps,
    previewSeconds: cleanPreview,
    isSmokeTest,
    durationMs,
    commandPreview: `${path.basename(plan.command)} ${plan.args.slice(0, 6).join(" ")}`,
    adapterResult: execRes.result,
    voiceover: {
      audioPath: voiceover.audioPath,
      captionsPath: voiceover.captionsPath,
      autoAttachedAudio: voiceover.autoAttachedAudio,
      autoAttachedCaptions: voiceover.autoAttachedCaptions,
      postMuxed: Boolean(postMux)
    },
    ttsStopped,
    jianying: jianying
      ? {
          draftDir: jianying.draftDir,
          draftContentPath: jianying.draftContentPath,
          draftMetaPath: jianying.draftMetaPath
        }
      : null
  };
}
