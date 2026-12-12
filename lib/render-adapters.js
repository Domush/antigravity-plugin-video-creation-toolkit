import fs from "node:fs";
import path from "node:path";
import { VALID_ENGINES } from "./config.js";
import { findBlenderBinary, findBrowserBinary } from "./doctor.js";
import { buildMediaChildEnv, DEFAULT_LONG_TIMEOUT_MS, execBinary, resolveProjectFile, runNodeScriptJson } from "./media.js";
import { parseResolution, postScaleVideoIfNeeded } from "./render-resolution.js";

export { parseResolution };

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".bmp"]);

const HYPERFRAMES_RESOLUTION_PRESETS = Object.freeze({
  "1920x1080": "landscape",
  "1080x1920": "portrait",
  "1080x1080": "square",
  "3840x2160": "landscape-4k",
  "2160x3840": "portrait-4k",
  "2160x2160": "square-4k",
  "2560x1440": "landscape-1440p",
  "1440x2560": "portrait-1440p",
  "1440x1440": "square-1440p"
});



export function escapeFfmpegSubtitlePath(filePath) {
  return String(filePath || "")
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "'\\\\\\''");
}

function isUrlTarget(target) {
  return /^(https?|file):\/\//i.test(String(target || "").trim());
}

function resolveOptionalExistingFile(cwd, filePath, label) {
  if (filePath === null || filePath === undefined || String(filePath).trim() === "") return null;
  const resolved = resolveProjectFile(cwd, filePath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error(`${label} file not found: ${resolved}`);
  }
  return resolved;
}

function resolveEntryTarget(cwd, entry, { allowUrl = false, allowDir = false, requireExists = true } = {}) {
  if (typeof entry !== "string" || entry.trim().length === 0) {
    throw new TypeError("vct_render requires a non-empty entry path or URL");
  }
  const trimmed = entry.trim();
  if (isUrlTarget(trimmed)) {
    if (!allowUrl) {
      throw new TypeError(`Engine does not accept URL entry "${trimmed}"; provide a local file path.`);
    }
    const parsed = new URL(trimmed);
    if (!["http:", "https:", "file:"].includes(parsed.protocol)) {
      throw new TypeError(`Unsupported URL protocol "${parsed.protocol}"`);
    }
    return { target: parsed.href, isUrl: true };
  }

  const resolved = resolveProjectFile(cwd, trimmed);
  if (requireExists) {
    if (!fs.existsSync(resolved)) {
      throw new Error(`Render entry not found: ${resolved}`);
    }
    const stat = fs.statSync(resolved);
    if (!allowDir && !stat.isFile()) {
      throw new Error(`Render entry must be a file: ${resolved}`);
    }
  }
  return { target: resolved, isUrl: false };
}

function buildFfmpegPlan({
  cwd,
  entry,
  inputs,
  outPath,
  width,
  height,
  fps,
  previewSeconds,
  durationSec,
  audioPath,
  captionsPath,
  config
}) {
  const ffmpegBin = config.ffmpegPath || "ffmpeg";
  const resolvedAudio = resolveOptionalExistingFile(cwd, audioPath, "Audio");
  const resolvedCaptions = resolveOptionalExistingFile(cwd, captionsPath, "Captions");
  const args = ["-y"];

  if (inputs !== null && inputs !== undefined && !Array.isArray(inputs)) {
    throw new TypeError("vct_render inputs must be an array of file paths");
  }
  const inputList = Array.isArray(inputs) && inputs.length > 0 ? inputs : null;
  if (Array.isArray(inputs) && inputs.length === 0 && (typeof entry !== "string" || !entry.trim())) {
    throw new TypeError("vct_render inputs must be a non-empty array when entry is omitted");
  }
  if (inputList) {
    for (const item of inputList) {
      if (typeof item !== "string" || !item.trim()) {
        throw new TypeError("vct_render inputs entries must be non-empty string paths");
      }
      const resolvedItem = resolveOptionalExistingFile(cwd, item, "Input media");
      if (IMAGE_EXTS.has(path.extname(resolvedItem).toLowerCase())) {
        args.push("-loop", "1", "-t", String(previewSeconds || durationSec || 3));
      }
      args.push("-i", resolvedItem);
    }
  } else {
    const { target } = resolveEntryTarget(cwd, entry, { allowUrl: false, allowDir: false, requireExists: true });
    const ext = path.extname(target).toLowerCase();
    if (ext === ".txt") {
      args.push("-f", "concat", "-safe", "0", "-i", target);
    } else if (IMAGE_EXTS.has(ext)) {
      args.push("-loop", "1", "-t", String(previewSeconds || durationSec || 5), "-i", target);
    } else {
      args.push("-i", target);
    }
  }

  if (resolvedAudio) args.push("-i", resolvedAudio);

  const preScale = `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=#000000,setsar=1`;

  if (inputList && inputList.length > 1) {
    const perStream = inputList.map((_, i) => `[${i}:v]${preScale}[v${i}]`).join(";");
    const vTags = inputList.map((_, i) => `[v${i}]`).join("");
    const postSub = resolvedCaptions ? `,subtitles='${escapeFfmpegSubtitlePath(resolvedCaptions)}'` : "";
    args.push("-filter_complex", `${perStream};${vTags}concat=n=${inputList.length}:v=1:a=0${postSub}[vout]`, "-map", "[vout]");
    if (resolvedAudio) args.push("-map", `${inputList.length}:a:0`);
  } else {
    const vfParts = [preScale];
    if (resolvedCaptions) vfParts.push(`subtitles='${escapeFfmpegSubtitlePath(resolvedCaptions)}'`);
    args.push("-vf", vfParts.join(","));
    if (resolvedAudio) args.push("-map", "0:v:0", "-map", "1:a:0");
  }

  args.push("-r", String(fps), "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart");
  if (resolvedAudio) args.push("-c:a", "aac", "-shortest");
  if (previewSeconds !== null) args.push("-t", String(previewSeconds));
  args.push(outPath);

  return { runnerKind: "binary", command: ffmpegBin, args };
}

function resolveHyperframesTarget(cwd, entry) {
  const { target } = resolveEntryTarget(cwd, entry, { allowUrl: false, allowDir: true, requireExists: true });
  const stat = fs.statSync(target);
  if (stat.isDirectory()) {
    return { projectDir: target, compositionFile: null };
  }
  if (!/\.html?$/i.test(target)) {
    throw new TypeError(
      `Engine "hyperframes" requires a project directory or .html/.htm composition file (received "${entry}").`
    );
  }
  const absCwd = path.resolve(cwd);
  let dir = path.dirname(target);
  let projectDir = dir;
  // Walk up to cwd to locate the HyperFrames project root holding index.html (e.g. compositions/intro.html).
  while (true) {
    if (fs.existsSync(path.join(dir, "index.html"))) {
      projectDir = dir;
      break;
    }
    const relToCwd = path.relative(absCwd, dir);
    const parent = path.dirname(dir);
    if (relToCwd === "" || relToCwd.startsWith("..") || path.isAbsolute(relToCwd) || parent === dir) {
      break;
    }
    dir = parent;
  }
  const compositionFile = path.relative(projectDir, target).split(path.sep).join("/");
  return { projectDir, compositionFile };
}

function buildHyperframesPlan({
  cwd,
  entry,
  outPath,
  width,
  height,
  fps,
  previewSeconds,
  durationSec = null,
  platform
}) {
  const { projectDir, compositionFile } = resolveHyperframesTarget(cwd, entry);
  const npxBin = platform === "win32" ? "npx.cmd" : "npx";
  const args = ["--no-install", "hyperframes", "render"];
  if (compositionFile) {
    args.push("-c", compositionFile);
  }
  args.push("--output", outPath, "--fps", String(fps));
  const resolutionPreset = HYPERFRAMES_RESOLUTION_PRESETS[`${width}x${height}`] || null;
  if (resolutionPreset) {
    args.push("--resolution", resolutionPreset);
  }
  const effectiveEndSec =
    previewSeconds !== null && durationSec !== null
      ? Math.min(previewSeconds, durationSec)
      : (previewSeconds ?? durationSec);
  if (effectiveEndSec !== null && effectiveEndSec !== undefined) {
    args.push("--start", "0", "--end", String(effectiveEndSec));
  }
  args.push(projectDir);
  return {
    runnerKind: "binary",
    command: npxBin,
    args,
    ...(resolutionPreset ? {} : { postScale: { width, height } })
  };
}

function buildRemotionPlan({ cwd, entry, composition, outPath, width, height, fps, previewSeconds, platform }) {
  const { target } = resolveEntryTarget(cwd, entry, { allowUrl: false, allowDir: false, requireExists: true });
  const compId = typeof composition === "string" && composition.trim() ? composition.trim() : "Main";
  const npxBin = platform === "win32" ? "npx.cmd" : "npx";
  const args = ["--no-install", "remotion", "render", target, compId, outPath, `--width=${width}`, `--height=${height}`, `--fps=${fps}`];
  if (previewSeconds !== null) {
    const lastFrame = Math.max(0, Math.round(previewSeconds * fps) - 1);
    args.push(`--frames=0-${lastFrame}`);
  }
  return { runnerKind: "binary", command: npxBin, args, composition: compId };
}

function buildCanvasOrScriptPlan({
  engine,
  cwd,
  entry,
  outPath,
  width,
  height,
  fps,
  previewSeconds,
  durationSec,
  audioPath,
  dataPath = null,
  config,
  browserFinder
}) {
  const { target, isUrl } = resolveEntryTarget(cwd, entry, { allowUrl: true, allowDir: false, requireExists: true });
  const ext = isUrl ? ".html" : path.extname(target).toLowerCase();

  if (ext === ".js" || ext === ".mjs") {
    const args = [target, "--out", outPath, "--width", String(width), "--height", String(height), "--fps", String(fps)];
    if (durationSec !== null) args.push("--duration", String(durationSec));
    if (previewSeconds !== null) args.push("--preview-seconds", String(previewSeconds));
    return { runnerKind: "binary", command: process.execPath, args, entryMode: "node-script" };
  }

  if (isUrl || ext === ".html" || ext === ".htm") {
    const resolvedAudio = resolveOptionalExistingFile(cwd, audioPath, "Audio");
    const resolvedData = resolveOptionalExistingFile(cwd, dataPath, "Template data JSON");
    const browserBin = browserFinder ? browserFinder(config) : null;
    const args = ["--entry", target, "--out", outPath, "--resolution", `${width}x${height}`, "--fps", String(fps), "--duration", String(durationSec || previewSeconds || 5)];
    if (previewSeconds !== null) args.push("--preview-seconds", String(previewSeconds));
    if (config.ffmpegPath) args.push("--ffmpeg", config.ffmpegPath);
    if (browserBin) args.push("--browser", browserBin);
    if (resolvedAudio) args.push("--audio", resolvedAudio);
    if (resolvedData) args.push("--data", resolvedData);

    return {
      runnerKind: "nodeScript",
      scriptRelPath: "tools/node/canvas_render.mjs",
      command: process.execPath,
      args,
      entryMode: "html-canvas"
    };
  }

  throw new TypeError(
    `Engine "${engine}" requires an .html/.htm scene, http(s)/file URL, or .js/.mjs render script (received "${entry}").`
  );
}

function buildBlenderPlan({ cwd, entry, outPath, width, height, fps, previewSeconds, durationSec, config }) {
  const { target } = resolveEntryTarget(cwd, entry, { allowUrl: false, allowDir: false, requireExists: true });
  const ext = path.extname(target).toLowerCase();
  const blenderBin = config.blenderPath || findBlenderBinary(config) || "blender";
  const effectiveSec = previewSeconds ?? durationSec;

  if (ext === ".blend") {
    const args = ["-b", target, "-o", outPath, "-F", "FFMPEG"];
    if (effectiveSec !== null) {
      args.push("-s", "1", "-e", String(Math.max(1, Math.round(effectiveSec * fps))));
    }
    args.push("-a");
    return { runnerKind: "binary", command: blenderBin, args, entryMode: "blend-file" };
  }

  if (ext === ".py") {
    const args = ["-b", "-P", target, "--", "--out", outPath, "--width", String(width), "--height", String(height), "--fps", String(fps)];
    if (durationSec !== null) args.push("--duration", String(durationSec));
    if (previewSeconds !== null) args.push("--preview-seconds", String(previewSeconds));
    return { runnerKind: "binary", command: blenderBin, args, entryMode: "python-script" };
  }

  throw new TypeError(`Engine "blender" requires a .blend scene or .py Blender script (received "${entry}").`);
}

/**
 * Pure render command builder for all 6 engines without executing subprocesses.
 */
export function buildRenderPlan({
  engine,
  cwd = process.cwd(),
  entry = "",
  inputs = null,
  outPath,
  resolution = "1920x1080",
  fps = 30,
  previewSeconds = null,
  durationSec = null,
  composition = "Main",
  audioPath = null,
  captionsPath = null,
  dataPath = null,
  config = {},
  platform = process.platform,
  browserFinder = findBrowserBinary
} = {}) {
  const normEngine = String(engine || "").trim().toLowerCase();
  if (!VALID_ENGINES.has(normEngine)) {
    throw new TypeError(
      `Unsupported render engine "${String(engine)}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`
    );
  }
  if (typeof outPath !== "string" || !outPath.trim()) {
    throw new TypeError("vct_render requires a non-empty outPath");
  }
  if (entry !== null && entry !== undefined && typeof entry !== "string") {
    throw new TypeError("vct_render entry must be a string");
  }
  if (inputs !== null && inputs !== undefined && !Array.isArray(inputs)) {
    throw new TypeError("vct_render inputs must be an array of file paths");
  }
  if (audioPath !== null && audioPath !== undefined && typeof audioPath !== "string") {
    throw new TypeError("vct_render audioPath must be a string");
  }
  if (captionsPath !== null && captionsPath !== undefined && typeof captionsPath !== "string") {
    throw new TypeError("vct_render captionsPath must be a string");
  }
  if (dataPath !== null && dataPath !== undefined && typeof dataPath !== "string") {
    throw new TypeError("vct_render dataPath must be a string");
  }
  if (composition !== null && composition !== undefined && typeof composition !== "string") {
    throw new TypeError("vct_render composition must be a string");
  }
  const resolvedOut = resolveProjectFile(cwd, outPath);
  const { width, height } = parseResolution(resolution);

  if (typeof fps !== "number" || !Number.isFinite(fps) || fps <= 0 || fps > 240) {
    throw new TypeError("vct_render fps must be a number in (0, 240]");
  }
  let cleanPreview = null;
  if (previewSeconds !== null && previewSeconds !== undefined) {
    if (typeof previewSeconds !== "number" || !Number.isFinite(previewSeconds) || previewSeconds <= 0) {
      throw new TypeError("vct_render previewSeconds must be a positive number");
    }
    cleanPreview = previewSeconds;
  }
  let cleanDuration = null;
  if (durationSec !== null && durationSec !== undefined) {
    if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec <= 0) {
      throw new TypeError("vct_render durationSec must be a positive number");
    }
    cleanDuration = durationSec;
  }

  const base = { engine: normEngine, outPath: resolvedOut, width, height, fps, previewSeconds: cleanPreview };
  if (normEngine === "ffmpeg") {
    return {
      ...base,
      ...buildFfmpegPlan({ cwd, entry, inputs, outPath: resolvedOut, width, height, fps, previewSeconds: cleanPreview, durationSec: cleanDuration, audioPath, captionsPath, config })
    };
  }
  if (normEngine === "hyperframes") {
    return {
      ...base,
      ...buildHyperframesPlan({
        cwd,
        entry,
        outPath: resolvedOut,
        width,
        height,
        fps,
        previewSeconds: cleanPreview,
        durationSec: cleanDuration,
        platform
      })
    };
  }
  if (normEngine === "remotion") {
    return { ...base, ...buildRemotionPlan({ cwd, entry, composition, outPath: resolvedOut, width, height, fps, previewSeconds: cleanPreview, platform }) };
  }
  if (normEngine === "p5" || normEngine === "threejs" || normEngine === "template") {
    return {
      ...base,
      ...buildCanvasOrScriptPlan({ engine: normEngine, cwd, entry, outPath: resolvedOut, width, height, fps, previewSeconds: cleanPreview, durationSec: cleanDuration, audioPath, dataPath, config, browserFinder })
    };
  }
  return { ...base, ...buildBlenderPlan({ cwd, entry, outPath: resolvedOut, width, height, fps, previewSeconds: cleanPreview, durationSec: cleanDuration, config }) };
}

/**
 * Execute a built render plan using injected runners and safe argument arrays.
 */
export async function executeRenderPlan(
  plan,
  { cwd = process.cwd(), config = {}, timeoutMs = DEFAULT_LONG_TIMEOUT_MS, binaryRunner = execBinary, nodeRunner = null } = {}
) {
  fs.mkdirSync(path.dirname(plan.outPath), { recursive: true });
  const childEnv = buildMediaChildEnv(config, process.env);
  if (plan.runnerKind === "nodeScript") {
    const scriptOut = await runNodeScriptJson(plan.scriptRelPath, plan.args, {
      cwd,
      config,
      timeoutMs,
      nodeRunner,
      binaryRunner
    });
    return { plan, result: scriptOut };
  }
  const execOut = await binaryRunner(plan.command, plan.args, { cwd, timeoutMs, env: childEnv });
  if (plan.postScale) {
    await postScaleVideoIfNeeded({
      videoPath: plan.outPath,
      targetWidth: plan.postScale.width,
      targetHeight: plan.postScale.height,
      config,
      cwd,
      binaryRunner,
      timeoutMs
    });
  }
  return {
    plan,
    result: {
      stdout: String(execOut?.stdout || "").trim(),
      stderr: String(execOut?.stderr || "").trim()
    }
  };
}
