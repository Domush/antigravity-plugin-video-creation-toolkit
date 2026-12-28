import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { parseLastJsonObjectLine, resolveExecInvocation, resolvePythonCommand } from "./doctor.js";
import { findFfmpegCandidates, findSiblingFfprobe, isHealthyFfmpegSync } from "./doctor-ffmpeg.js";
import { resolveRealContainedPath } from "./theme-css-guard.js";

const execFileAsync = promisify(execFile);
const PLUGIN_ROOT = path.resolve(import.meta.dirname, "..");

export const DEFAULT_LONG_TIMEOUT_MS = 300000;

/**
 * Resolve effective ffmpeg and ffprobe binary paths, preferring explicit config
 * and auto-skipping stripped builds (e.g. miniconda3) when a full build is present.
 */
export function resolveMediaBinaries(config = {}, env = process.env) {
  let ffmpegPath = null;
  if (typeof config?.ffmpegPath === "string" && config.ffmpegPath.trim()) {
    ffmpegPath = config.ffmpegPath.trim();
  } else {
    const candidates = findFfmpegCandidates({}, env);
    if (candidates.length > 0) {
      ffmpegPath = candidates.find((c) => isHealthyFfmpegSync(c)) || candidates[0];
    }
  }

  let ffprobePath = null;
  if (typeof config?.ffprobePath === "string" && config.ffprobePath.trim()) {
    ffprobePath = config.ffprobePath.trim();
  } else {
    ffprobePath = findSiblingFfprobe(ffmpegPath, config, env);
  }

  return {
    ffmpegPath: ffmpegPath || "ffmpeg",
    ffprobePath: ffprobePath || "ffprobe",
    ffmpegResolved: Boolean(ffmpegPath),
    ffprobeResolved: Boolean(ffprobePath)
  };
}

/**
 * Build child process environment with HYPERFRAMES_FFMPEG_PATH, FFMPEG_PATH, FFPROBE_PATH,
 * and resolved FFmpeg/ffprobe bin directories prepended to PATH.
 */
export function buildMediaChildEnv(config = {}, baseEnv = process.env) {
  const env = { ...baseEnv };
  const { ffmpegPath, ffprobePath, ffmpegResolved, ffprobeResolved } = resolveMediaBinaries(config, baseEnv);

  if (ffmpegResolved && ffmpegPath) {
    env.HYPERFRAMES_FFMPEG_PATH = ffmpegPath;
    env.FFMPEG_PATH = ffmpegPath;
  }
  if (ffprobeResolved && ffprobePath) {
    env.HYPERFRAMES_FFPROBE_PATH = ffprobePath;
    env.FFPROBE_PATH = ffprobePath;
  }

  const binDirs = [];
  if (ffmpegResolved && ffmpegPath && path.isAbsolute(ffmpegPath)) {
    binDirs.push(path.dirname(ffmpegPath));
  }
  if (ffprobeResolved && ffprobePath && path.isAbsolute(ffprobePath)) {
    binDirs.push(path.dirname(ffprobePath));
  }

  if (binDirs.length > 0) {
    const pathKey = Object.keys(env).find((k) => k.toUpperCase() === "PATH") || "PATH";
    const existing = env[pathKey] ? String(env[pathKey]).split(path.delimiter).filter(Boolean) : [];
    const uniqueDirs = [];
    const seen = new Set();
    for (const dir of [...binDirs, ...existing]) {
      const norm = process.platform === "win32" ? dir.toLowerCase() : dir;
      if (!seen.has(norm)) {
        seen.add(norm);
        uniqueDirs.push(dir);
      }
    }
    env[pathKey] = uniqueDirs.join(path.delimiter);
  }

  return env;
}

/**
 * Parse an ffprobe frame-rate fraction string (e.g. "30000/1001") into a rounded float.
 */
export function parseFpsFraction(rateStr) {
  if (typeof rateStr !== "string" || !rateStr.includes("/")) {
    const num = Number.parseFloat(rateStr);
    return Number.isFinite(num) && num > 0 ? Math.round(num * 100) / 100 : null;
  }
  const [nStr, dStr] = rateStr.split("/");
  const n = Number.parseFloat(nStr);
  const d = Number.parseFloat(dStr);
  if (!Number.isFinite(n) || !Number.isFinite(d) || d === 0) return null;
  return Math.round((n / d) * 100) / 100;
}

/**
 * Normalize a filename stem or label into a safe lowercase filesystem slug.
 */
export function slugifyName(name, fallback = "item") {
  const cleaned = String(name || "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
  return cleaned || fallback;
}

/**
 * Execute an external media or runtime binary safely without shell interpolation.
 * Accepts either a numeric timeoutMs or an options object ({ timeoutMs, cwd, env, maxBuffer }).
 */
export async function execBinary(binary, args, timeoutOrOpts = 30000) {
  const opts =
    typeof timeoutOrOpts === "number"
      ? { timeoutMs: timeoutOrOpts }
      : timeoutOrOpts && typeof timeoutOrOpts === "object"
        ? timeoutOrOpts
        : {};
  const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : 30000;
  const maxBuffer = Number.isFinite(opts.maxBuffer) && opts.maxBuffer > 0 ? opts.maxBuffer : 16 * 1024 * 1024;

  try {
    const { file, args: execArgs, extraOptions } = resolveExecInvocation(binary, args, opts.env || process.env);
    return await execFileAsync(file, execArgs, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer,
      ...extraOptions,
      ...(opts.cwd ? { cwd: opts.cwd } : {}),
      ...(opts.env ? { env: opts.env } : {})
    });
  } catch (err) {
    if (err?.code === "ENOENT") {
      throw new Error(`Required binary "${binary}" was not found. Run vct_system({ action: "doctor" }) for setup instructions.`);
    }
    const wrapped = new Error(`${binary} failed: ${err?.stderr?.trim() || err?.message || "unknown error"}`, { cause: err });
    wrapped.stdout = String(err?.stdout || "");
    wrapped.stderr = String(err?.stderr || "");
    wrapped.exitCode = typeof err?.code === "number" ? err.code : null;
    throw wrapped;
  }
}

/**
 * Resolve a bundled script inside tools/ and verify it exists on disk.
 */
export function resolveToolScript(relPath, pluginRoot = PLUGIN_ROOT) {
  const fullPath = path.resolve(pluginRoot, relPath);
  if (!fs.existsSync(fullPath)) {
    throw new Error(`Bundled pipeline script missing: ${fullPath}`);
  }
  return fullPath;
}

/**
 * Parse a single JSON object from a pipeline script's stdout or fail fast with diagnostic context.
 */
export function parseScriptJsonOutput(stdout, stderr, label) {
  const rawOut = typeof stdout === "string" ? stdout : "";
  const parsed = parseLastJsonObjectLine(rawOut);
  if (!parsed) {
    const errSnip = String(stderr || "").trim().slice(0, 400);
    const outSnip = rawOut.trim().slice(0, 400);
    throw new Error(
      `${label} did not return valid JSON on stdout (stdout: ${JSON.stringify(outSnip)}, stderr: ${JSON.stringify(errSnip)})`
    );
  }
  return parsed;
}

function isPlainObject(val) {
  return Boolean(val && typeof val === "object" && !Array.isArray(val) && !("stdout" in val));
}

/**
 * Execute a bundled Node pipeline script and return its parsed JSON output.
 */
export async function runNodeScriptJson(
  scriptRelPath,
  args,
  {
    cwd = process.cwd(),
    config = {},
    timeoutMs = DEFAULT_LONG_TIMEOUT_MS,
    nodeRunner = null,
    binaryRunner = execBinary,
    pluginRoot = PLUGIN_ROOT
  } = {}
) {
  const scriptPath = resolveToolScript(scriptRelPath, pluginRoot);
  if (nodeRunner) {
    const out = await nodeRunner(scriptPath, args, { cwd, config, timeoutMs });
    if (isPlainObject(out)) return out;
    return parseScriptJsonOutput(out?.stdout, out?.stderr, path.basename(scriptPath));
  }
  const env = buildMediaChildEnv(config, process.env);
  const res = await binaryRunner(process.execPath, [scriptPath, ...args], { timeoutMs, cwd, env });
  return parseScriptJsonOutput(res?.stdout, res?.stderr, path.basename(scriptPath));
}

/**
 * Execute a bundled Python pipeline script via resolved Python interpreter and return parsed JSON output.
 */
export async function runPythonScriptJson(
  scriptRelPath,
  args,
  {
    cwd = process.cwd(),
    config = {},
    timeoutMs = DEFAULT_LONG_TIMEOUT_MS,
    pythonRunner = null,
    binaryRunner = execBinary,
    pythonResolver = resolvePythonCommand,
    pluginRoot = PLUGIN_ROOT
  } = {}
) {
  const scriptPath = resolveToolScript(scriptRelPath, pluginRoot);
  if (pythonRunner) {
    const out = await pythonRunner(scriptPath, args, { cwd, config, timeoutMs });
    if (isPlainObject(out)) return out;
    return parseScriptJsonOutput(out?.stdout, out?.stderr, path.basename(scriptPath));
  }

  const pyInfo = await pythonResolver(config, cwd, pluginRoot);
  if (!pyInfo?.ok || !pyInfo.command) {
    throw new Error(
      "Python 3.10+ interpreter not found. Install Python and pipeline packages (pip install -r tools/python/requirements.txt), then run vct_system({ action: \"doctor\" })."
    );
  }
  const childEnv = buildMediaChildEnv(config, process.env);
  childEnv.PYTHONDONTWRITEBYTECODE = "1";
  const res = await binaryRunner(pyInfo.command, ["-B", scriptPath, ...args], {
    timeoutMs,
    cwd,
    env: childEnv
  });
  return parseScriptJsonOutput(res?.stdout, res?.stderr, path.basename(scriptPath));
}

/**
 * Resolve a user-supplied file path relative to the workspace, stripping surrounding quotes.
 */
export function resolveProjectFile(cwd, targetPath) {
  if (typeof targetPath !== "string" || targetPath.trim().length === 0) {
    throw new TypeError("A non-empty file path is required");
  }
  const cleaned = targetPath.trim().replace(/^["']|["']$/g, "");
  return path.isAbsolute(cleaned) ? path.resolve(cleaned) : path.resolve(cwd, cleaned);
}

/**
 * Resolve a file path relative to the workspace and enforce realpath containment inside `cwd`
 * (blocking absolute paths outside `cwd`, `..` traversal, and escaping symlinks).
 */
export function resolveContainedProjectFile(
  cwd,
  targetPath,
  { rejectSymlinkTarget = true, label = "file path" } = {}
) {
  const resolved = resolveProjectFile(cwd, targetPath);
  return resolveRealContainedPath(cwd, resolved, { rejectSymlinkTarget, label });
}

/**
 * Probe a local media file via ffprobe and normalize stream and container metadata.
 */
export async function probeMediaFile(filePath, cwd, config = {}, binaryRunner = execBinary) {
  const resolved = resolveProjectFile(cwd, filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Media file not found: ${resolved}`);
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error(`Target path is not a file: ${resolved}`);
  }

  const { ffprobePath } = resolveMediaBinaries(config, process.env);
  const ffprobeBin = config.ffprobePath || ffprobePath || "ffprobe";
  const env = buildMediaChildEnv(config, process.env);
  const { stdout } = await binaryRunner(
    ffprobeBin,
    ["-v", "quiet", "-print_format", "json", "-show_format", "-show_streams", resolved],
    { cwd, env }
  );

  const parsed = JSON.parse(stdout || "{}");
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const format = parsed.format || {};
  const videoStream = streams.find((s) => s.codec_type === "video") || null;
  const audioStream = streams.find((s) => s.codec_type === "audio") || null;
  const durationSec = format.duration ? Number.parseFloat(format.duration) : null;

  return {
    filePath: resolved,
    sizeBytes: stat.size,
    formatName: format.format_name || null,
    durationSeconds: Number.isFinite(durationSec) ? Math.round(durationSec * 100) / 100 : null,
    bitRate: format.bit_rate ? Number.parseInt(format.bit_rate, 10) : null,
    video: videoStream
      ? {
          codec: videoStream.codec_name || null,
          width: videoStream.width || null,
          height: videoStream.height || null,
          fps: parseFpsFraction(videoStream.avg_frame_rate || videoStream.r_frame_rate),
          pixFmt: videoStream.pix_fmt || null
        }
      : null,
    audio: audioStream
      ? {
          codec: audioStream.codec_name || null,
          sampleRate: audioStream.sample_rate ? Number.parseInt(audioStream.sample_rate, 10) : null,
          channels: audioStream.channels || null
        }
      : null
  };
}

export { buildVoiceoverConcatFilter, concatenateVoiceoverSegments, readWavInfo } from "./media-audio.js";
