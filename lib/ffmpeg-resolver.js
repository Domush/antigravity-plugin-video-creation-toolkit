/**
 * Cross-platform resolver for an FFmpeg executable compiled with libx264 support.
 * Rejects stripped builds (for example conda minimal binaries) lacking libx264.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const IGNORED_FS_CODES = new Set(["ENOENT", "EACCES", "EPERM", "ENOTDIR", "ELOOP"]);
const CONDA_PATH_RE = /(?:^|[\\/])(?:miniconda\d*|anaconda\d*|conda|mambaforge|miniforge\d*)(?:[\\/]|$)/i;

/**
 * Return true when a candidate path resides inside a conda/miniconda/anaconda environment.
 */
export function isCondaBinaryPath(filePath) {
  return typeof filePath === "string" && CONDA_PATH_RE.test(filePath);
}

function isIgnorableFsError(err) {
  return Boolean(err && typeof err.code === "string" && IGNORED_FS_CODES.has(err.code));
}

function safeExistsFile(filePath) {
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch (err) {
    if (isIgnorableFsError(err)) return false;
    throw new Error(`Unable to stat FFmpeg candidate "${filePath}": ${err.message}`, { cause: err });
  }
}

function collectWinGetGyanCandidates(env = process.env, platform = process.platform) {
  if (platform !== "win32") return [];
  const localAppData = env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const packagesDir = path.join(localAppData, "Microsoft", "WinGet", "Packages");
  if (!fs.existsSync(packagesDir)) return [];

  let pkgEntries;
  try {
    pkgEntries = fs.readdirSync(packagesDir, { withFileTypes: true });
  } catch (err) {
    if (isIgnorableFsError(err)) return [];
    throw new Error(`Unable to scan WinGet packages directory "${packagesDir}": ${err.message}`, { cause: err });
  }

  const found = [];
  for (const pkg of pkgEntries) {
    if (!pkg.isDirectory() || !/^Gyan\.FFmpeg/i.test(pkg.name)) continue;
    const pkgPath = path.join(packagesDir, pkg.name);
    const directBin = path.join(pkgPath, "bin", "ffmpeg.exe");
    if (safeExistsFile(directBin)) found.push(directBin);
    let subEntries;
    try {
      subEntries = fs.readdirSync(pkgPath, { withFileTypes: true });
    } catch (err) {
      if (isIgnorableFsError(err)) continue;
      throw new Error(`Unable to scan WinGet FFmpeg package directory "${pkgPath}": ${err.message}`, { cause: err });
    }
    for (const sub of subEntries) {
      if (!sub.isDirectory()) continue;
      const nestedBin = path.join(pkgPath, sub.name, "bin", "ffmpeg.exe");
      if (safeExistsFile(nestedBin)) found.push(nestedBin);
    }
  }
  return found.sort((a, b) => b.localeCompare(a));
}

function collectPathCandidates(env = process.env, platform = process.platform) {
  const pathVal = env?.PATH || env?.Path || "";
  if (!pathVal) return [];
  const dirs = pathVal.split(path.delimiter).filter(Boolean);
  const exeName = platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const found = [];
  for (const dir of dirs) {
    const candidate = path.join(dir, exeName);
    if (safeExistsFile(candidate)) found.push(candidate);
  }
  return found;
}

function collectWellKnownCandidates(env = process.env, platform = process.platform) {
  if (platform === "win32") {
    const scoopBase = env?.SCOOP || path.join(os.homedir(), "scoop");
    const chocoBase = env?.ChocolateyInstall || "C:\\ProgramData\\chocolatey";
    return [
      ...collectWinGetGyanCandidates(env, platform),
      path.join(scoopBase, "apps", "ffmpeg", "current", "bin", "ffmpeg.exe"),
      path.join(scoopBase, "shims", "ffmpeg.exe"),
      path.join(chocoBase, "bin", "ffmpeg.exe"),
      path.join(chocoBase, "lib", "ffmpeg", "tools", "ffmpeg", "bin", "ffmpeg.exe"),
      "C:\\ffmpeg\\bin\\ffmpeg.exe",
      "C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe"
    ].filter(safeExistsFile);
  }
  if (platform === "darwin") {
    return ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"].filter(safeExistsFile);
  }
  return ["/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg", "/snap/bin/ffmpeg", "/home/linuxbrew/.linuxbrew/bin/ffmpeg"].filter(
    safeExistsFile
  );
}

/**
 * Enumerate deduplicated FFmpeg candidate paths across explicit env overrides,
 * PATH entries, WinGet (Gyan.FFmpeg*), Scoop, Chocolatey, and Homebrew locations.
 */
export function collectFfmpegCandidates({ baseEnv = process.env, extraCandidates = [], platform = process.platform } = {}) {
  const explicitList = [];
  for (const envKey of ["VCT_FFMPEG_PATH", "HYPERFRAMES_FFMPEG_PATH", "FFMPEG_PATH"]) {
    const val = baseEnv?.[envKey];
    if (typeof val === "string" && val.trim()) explicitList.push(val.trim());
  }
  for (const cand of extraCandidates) {
    if (typeof cand === "string" && cand.trim()) explicitList.push(cand.trim());
  }

  const discovered = [
    ...collectPathCandidates(baseEnv, platform),
    ...collectWellKnownCandidates(baseEnv, platform)
  ];
  const nonConda = discovered.filter((p) => !isCondaBinaryPath(p));
  const condaOnly = discovered.filter((p) => isCondaBinaryPath(p));

  const seen = new Set();
  const deduped = [];
  for (const candidate of [...explicitList, ...nonConda, ...condaOnly]) {
    const key = platform === "win32" ? candidate.toLowerCase() : candidate;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(candidate);
  }
  return deduped;
}

/**
 * Probe whether an FFmpeg executable supports the libx264 H.264 encoder.
 */
export function ffmpegHasLibx264(ffmpegPath, { spawnSyncFn = spawnSync, timeoutMs = 10_000 } = {}) {
  if (typeof ffmpegPath !== "string" || !ffmpegPath.trim()) {
    throw new TypeError("ffmpegHasLibx264 requires a non-empty executable path.");
  }
  const res = spawnSyncFn(ffmpegPath, ["-hide_banner", "-encoders"], {
    encoding: "utf8",
    windowsHide: true,
    timeout: timeoutMs
  });
  if (res.error) {
    return { ok: false, reason: res.error.message };
  }
  if (res.status !== 0) {
    return { ok: false, reason: `exit ${res.status}: ${String(res.stderr || "").trim().slice(0, 200)}` };
  }
  const output = `${res.stdout || ""}\n${res.stderr || ""}`;
  if (/(?:^|\s)libx264(?:\s|$)/m.test(output)) {
    return { ok: true, reason: "supports libx264" };
  }
  return { ok: false, reason: "missing libx264 encoder" };
}

/**
 * Return an actionable cross-platform install hint when libx264-capable FFmpeg is missing.
 */
export function getLibx264InstallHint(platform = process.platform) {
  if (platform === "win32") {
    return "Install a full FFmpeg build with libx264 (e.g. `winget install Gyan.FFmpeg` or `scoop install ffmpeg`) or set FFMPEG_PATH / HYPERFRAMES_FFMPEG_PATH.";
  }
  if (platform === "darwin") {
    return "Install a full FFmpeg build with libx264 (`brew install ffmpeg`) or set FFMPEG_PATH / HYPERFRAMES_FFMPEG_PATH.";
  }
  return "Install a full FFmpeg build with libx264 (e.g. `sudo apt install ffmpeg`) or set FFMPEG_PATH / HYPERFRAMES_FFMPEG_PATH.";
}

/**
 * Resolve the first available FFmpeg binary that reports libx264 encoder support.
 * Throws a detailed diagnostic error listing every probed candidate when none qualify.
 */
export function resolveFfmpegWithLibx264({
  baseEnv = process.env,
  extraCandidates = [],
  platform = process.platform,
  spawnSyncFn = spawnSync
} = {}) {
  const candidates = collectFfmpegCandidates({ baseEnv, extraCandidates, platform });
  const checked = [];
  for (const candidate of candidates) {
    if (!safeExistsFile(candidate)) {
      checked.push(`${candidate} (file not found)`);
      continue;
    }
    const probe = ffmpegHasLibx264(candidate, { spawnSyncFn });
    if (probe.ok) return candidate;
    checked.push(`${candidate} (${probe.reason})`);
  }

  const detail = checked.length > 0 ? checked.join("; ") : "no ffmpeg executables discovered";
  throw new Error(`No FFmpeg executable with libx264 support found. Probed: ${detail}. ${getLibx264InstallHint(platform)}`);
}

/**
 * Resolve the sibling ffprobe executable matching a resolved FFmpeg binary, or a non-conda PATH fallback.
 */
export function resolveFfprobeForFfmpeg(ffmpegPath, baseEnv = process.env, platform = process.platform) {
  const probeName = platform === "win32" ? "ffprobe.exe" : "ffprobe";
  if (typeof ffmpegPath === "string" && ffmpegPath.trim() && path.isAbsolute(ffmpegPath.trim())) {
    const sibling = path.join(path.dirname(ffmpegPath.trim()), probeName);
    if (safeExistsFile(sibling)) return sibling;
  }
  for (const envKey of ["VCT_FFPROBE_PATH", "HYPERFRAMES_FFPROBE_PATH", "FFPROBE_PATH"]) {
    const val = baseEnv?.[envKey];
    if (typeof val === "string" && val.trim() && safeExistsFile(val.trim())) return val.trim();
  }
  const pathVal = baseEnv?.PATH || baseEnv?.Path || "";
  if (pathVal) {
    const hits = pathVal
      .split(path.delimiter)
      .filter(Boolean)
      .map((dir) => path.join(dir, probeName))
      .filter(safeExistsFile);
    const nonConda = hits.find((p) => !isCondaBinaryPath(p));
    if (nonConda) return nonConda;
    if (hits.length > 0) return hits[0];
  }
  return null;
}

/**
 * Build a child-process environment pointing HYPERFRAMES_FFMPEG_PATH, FFMPEG_PATH,
 * and (when available) FFPROBE_PATH to verified full builds with bin dirs prepended to PATH.
 * Accepts either `buildFfmpegEnv(resolved, baseEnv)` or `buildFfmpegEnv({ baseEnv, extraCandidates, platform, spawnSyncFn })`.
 */
export function buildFfmpegEnv(resolvedOrOpts = {}, explicitBaseEnv = undefined) {
  const isDirectPath = typeof resolvedOrOpts === "string" && resolvedOrOpts.trim().length > 0;
  const isResolvedObj = Boolean(
    resolvedOrOpts &&
    typeof resolvedOrOpts === "object" &&
    (typeof resolvedOrOpts.ffmpegPath === "string" || typeof resolvedOrOpts.ffprobePath === "string")
  );
  const opts = !isDirectPath && !isResolvedObj && resolvedOrOpts && typeof resolvedOrOpts === "object" ? resolvedOrOpts : {};
  const baseEnv = explicitBaseEnv && typeof explicitBaseEnv === "object"
    ? explicitBaseEnv
    : (opts.baseEnv && typeof opts.baseEnv === "object" ? opts.baseEnv : process.env);
  const platform = opts.platform || process.platform;

  const ffmpegPath = isDirectPath
    ? resolvedOrOpts.trim()
    : isResolvedObj && typeof resolvedOrOpts.ffmpegPath === "string" && resolvedOrOpts.ffmpegPath.trim()
      ? resolvedOrOpts.ffmpegPath.trim()
      : resolveFfmpegWithLibx264({
          baseEnv,
          extraCandidates: opts.extraCandidates || [],
          platform,
          spawnSyncFn: opts.spawnSyncFn || spawnSync
        });

  const ffprobePath = isResolvedObj && typeof resolvedOrOpts.ffprobePath === "string" && resolvedOrOpts.ffprobePath.trim()
    ? resolvedOrOpts.ffprobePath.trim()
    : resolveFfprobeForFfmpeg(ffmpegPath, baseEnv, platform);

  const binDirs = [path.dirname(ffmpegPath)];
  if (ffprobePath && path.isAbsolute(ffprobePath)) binDirs.push(path.dirname(ffprobePath));

  const pathKey = Object.keys(baseEnv || {}).find((k) => k.toLowerCase() === "path") || "PATH";
  const existingDirs = baseEnv?.[pathKey] ? String(baseEnv[pathKey]).split(path.delimiter).filter(Boolean) : [];
  const seen = new Set();
  const mergedDirs = [];
  for (const dir of [...binDirs, ...existingDirs]) {
    const key = platform === "win32" ? dir.toLowerCase() : dir;
    if (seen.has(key)) continue;
    seen.add(key);
    mergedDirs.push(dir);
  }

  return {
    ...baseEnv,
    [pathKey]: mergedDirs.join(path.delimiter),
    HYPERFRAMES_FFMPEG_PATH: ffmpegPath,
    FFMPEG_PATH: ffmpegPath,
    ...(ffprobePath ? { HYPERFRAMES_FFPROBE_PATH: ffprobePath, FFPROBE_PATH: ffprobePath } : {})
  };
}
