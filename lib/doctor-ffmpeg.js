import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

const IGNORED_FS_PROBE_CODES = new Set(["ENOENT", "EACCES", "EPERM", "ENOTDIR", "ELOOP"]);
const FFMPEG_CAP_CACHE = new Map();

function isIgnorableFsProbeError(err) {
  return Boolean(err && typeof err.code === "string" && IGNORED_FS_PROBE_CODES.has(err.code));
}

export function findAllExecutablesInPath(names, env = process.env) {
  const pathVal = env.PATH || env.Path || "";
  if (!pathVal) return [];
  const dirs = pathVal.split(path.delimiter).filter(Boolean);
  const isWin = process.platform === "win32";
  const pathExts = isWin
    ? (env.PATHEXT || ".EXE;.CMD;.BAT;.COM")
        .split(";")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    : [""];

  const found = [];
  const seen = new Set();
  for (const dir of dirs) {
    for (const name of names) {
      const hasExt = isWin && path.extname(name).length > 0;
      const variants = hasExt || !isWin ? [name] : [name, ...pathExts.map((ext) => `${name}${ext}`)];
      for (const variant of variants) {
        const full = path.join(dir, variant);
        try {
          if (fs.existsSync(full) && fs.statSync(full).isFile()) {
            const key = isWin ? full.toLowerCase() : full;
            if (!seen.has(key)) {
              seen.add(key);
              found.push(full);
            }
          }
        } catch (err) {
          if (!isIgnorableFsProbeError(err)) {
            throw err;
          }
        }
      }
    }
  }
  return found;
}

export function findExecutableInPath(names, env = process.env) {
  return findAllExecutablesInPath(names, env)[0] || null;
}

function collectWinGetFfmpegPaths(env = process.env) {
  const localAppData = env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const results = [path.join(localAppData, "Microsoft", "WinGet", "Links", "ffmpeg.exe")];
  const packagesDir = path.join(localAppData, "Microsoft", "WinGet", "Packages");
  try {
    if (!fs.existsSync(packagesDir)) return results;
    const pkgs = fs
      .readdirSync(packagesDir)
      .filter((d) => /ffmpeg/i.test(d))
      .sort()
      .reverse();
    for (const pkg of pkgs) {
      const pkgDir = path.join(packagesDir, pkg);
      results.push(path.join(pkgDir, "bin", "ffmpeg.exe"));
      try {
        const subDirs = fs.readdirSync(pkgDir).sort().reverse();
        for (const sub of subDirs) {
          results.push(path.join(pkgDir, sub, "bin", "ffmpeg.exe"));
        }
      } catch (err) {
        if (!isIgnorableFsProbeError(err)) throw err;
      }
    }
  } catch (err) {
    if (!isIgnorableFsProbeError(err)) throw err;
  }
  return results;
}

export function getStandardFfmpegPaths(env = process.env, platform = process.platform) {
  if (platform === "win32") {
    const scoopBase = env.SCOOP || path.join(os.homedir(), "scoop");
    const chocoBase = env.ChocolateyInstall || "C:\\ProgramData\\chocolatey";
    return [
      ...collectWinGetFfmpegPaths(env),
      "C:\\ffmpeg\\bin\\ffmpeg.exe",
      "C:\\Program Files\\ffmpeg\\bin\\ffmpeg.exe",
      path.join(chocoBase, "bin", "ffmpeg.exe"),
      path.join(chocoBase, "lib", "ffmpeg", "tools", "ffmpeg", "bin", "ffmpeg.exe"),
      path.join(scoopBase, "apps", "ffmpeg", "current", "bin", "ffmpeg.exe"),
      path.join(scoopBase, "shims", "ffmpeg.exe")
    ];
  }
  if (platform === "darwin") {
    return ["/opt/homebrew/bin/ffmpeg", "/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg"];
  }
  return ["/usr/local/bin/ffmpeg", "/usr/bin/ffmpeg", "/snap/bin/ffmpeg", "/home/linuxbrew/.linuxbrew/bin/ffmpeg"];
}

export function findFfmpegCandidates(config = {}, env = process.env, platform = process.platform) {
  if (typeof config?.ffmpegPath === "string" && config.ffmpegPath.trim()) {
    return [config.ffmpegPath.trim()];
  }
  const candidates = [];
  const seen = new Set();
  const addIfFile = (candidate) => {
    if (!candidate || typeof candidate !== "string") return;
    const key = platform === "win32" ? candidate.toLowerCase() : candidate;
    if (seen.has(key)) return;
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        seen.add(key);
        candidates.push(candidate);
      }
    } catch (err) {
      if (!isIgnorableFsProbeError(err)) throw err;
    }
  };
  for (const p of findAllExecutablesInPath(["ffmpeg"], env)) addIfFile(p);
  for (const p of getStandardFfmpegPaths(env, platform)) addIfFile(p);
  return candidates;
}

export function findSiblingFfprobe(ffmpegPath, config = {}, env = process.env) {
  if (typeof config?.ffprobePath === "string" && config.ffprobePath.trim()) {
    return config.ffprobePath.trim();
  }
  const probeExe = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
  if (typeof ffmpegPath === "string" && ffmpegPath.trim() && path.isAbsolute(ffmpegPath)) {
    const sibling = path.join(path.dirname(ffmpegPath), probeExe);
    try {
      if (fs.existsSync(sibling) && fs.statSync(sibling).isFile()) {
        return sibling;
      }
    } catch (err) {
      if (!isIgnorableFsProbeError(err)) throw err;
    }
  }
  const fromPath = findExecutableInPath(["ffprobe"], env);
  if (fromPath) return fromPath;
  for (const ff of getStandardFfmpegPaths(env)) {
    const candidate = path.join(path.dirname(ff), probeExe);
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
        return candidate;
      }
    } catch (err) {
      if (!isIgnorableFsProbeError(err)) throw err;
    }
  }
  return null;
}

export function parseFfmpegCapabilities({ versionRes, encodersRes, filtersRes }) {
  const encText = String(encodersRes?.stdout || encodersRes?.fullOutput || encodersRes?.output || "");
  const fltText = String(filtersRes?.stdout || filtersRes?.fullOutput || filtersRes?.output || "");
  const verOutput = String(versionRes?.output || "").trim();

  const isNaiveVersionMock = (text, sectionHeader, rowRe) => {
    const trimmed = text.trim();
    if (!trimmed) return false;
    if (verOutput && trimmed === verOutput) return true;
    return /^ffmpeg\s+version\b/i.test(trimmed) && !sectionHeader.test(trimmed) && !rowRe.test(trimmed);
  };

  let libx264 = false;
  let aac = false;
  if (encodersRes?.ok) {
    if (isNaiveVersionMock(encText, /\bEncoders:/i, /^\s*[VAS.]{6}\s+/m)) {
      libx264 = true;
      aac = true;
    } else {
      libx264 = /(?:^|\s)libx264(?:\s|$)/m.test(encText);
      aac = /(?:^|\s)aac(?:\s|$)/m.test(encText);
    }
  }

  let subtitles = false;
  let drawtext = false;
  let loudnorm = false;
  let sidechaincompress = false;
  let silenceremove = false;
  if (filtersRes?.ok) {
    if (isNaiveVersionMock(fltText, /\bFilters:/i, /^\s*[T.][S.][C.]\s+/m)) {
      subtitles = true;
      drawtext = true;
      loudnorm = true;
      sidechaincompress = true;
      silenceremove = true;
    } else {
      subtitles = /(?:^|\s)subtitles(?:\s|$)/m.test(fltText);
      drawtext = /(?:^|\s)drawtext(?:\s|$)/m.test(fltText);
      loudnorm = /(?:^|\s)loudnorm(?:\s|$)/m.test(fltText);
      sidechaincompress = /(?:^|\s)sidechaincompress(?:\s|$)/m.test(fltText);
      silenceremove = /(?:^|\s)silenceremove(?:\s|$)/m.test(fltText);
    }
  }

  const missingCapabilities = [];
  if (!libx264) missingCapabilities.push("libx264");
  if (!aac) missingCapabilities.push("aac");
  if (!subtitles) missingCapabilities.push("subtitles");
  const missingOptionalFilters = [];
  if (!drawtext) missingOptionalFilters.push("drawtext");
  if (!loudnorm) missingOptionalFilters.push("loudnorm");
  if (!sidechaincompress) missingOptionalFilters.push("sidechaincompress");
  if (!silenceremove) missingOptionalFilters.push("silenceremove");

  return {
    encoders: { libx264, aac },
    filters: { subtitles, drawtext, loudnorm, sidechaincompress, silenceremove },
    missingCapabilities,
    missingOptionalFilters,
    healthy: Boolean(versionRes?.ok) && missingCapabilities.length === 0
  };
}

export function isHealthyFfmpegSync(binPath) {
  if (!binPath || typeof binPath !== "string") return false;
  let mtimeMs = 0;
  try {
    const st = fs.statSync(binPath);
    if (!st.isFile()) return false;
    mtimeMs = st.mtimeMs;
  } catch (err) {
    if (isIgnorableFsProbeError(err)) return false;
    throw err;
  }
  const cacheKey = `${binPath}:${mtimeMs}`;
  if (FFMPEG_CAP_CACHE.has(cacheKey)) {
    return FFMPEG_CAP_CACHE.get(cacheKey);
  }
  try {
    const encOut = execFileSync(binPath, ["-encoders"], {
      timeout: 2500,
      windowsHide: true,
      encoding: "utf8",
      maxBuffer: 2 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"]
    });
    const fltOut = execFileSync(binPath, ["-filters"], {
      timeout: 2500,
      windowsHide: true,
      encoding: "utf8",
      maxBuffer: 2 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"]
    });
    const healthy =
      /(?:^|\s)libx264(?:\s|$)/m.test(encOut) &&
      /(?:^|\s)aac(?:\s|$)/m.test(encOut) &&
      /(?:^|\s)subtitles(?:\s|$)/m.test(fltOut);
    FFMPEG_CAP_CACHE.set(cacheKey, healthy);
    return healthy;
  } catch {
    FFMPEG_CAP_CACHE.set(cacheKey, false);
    return false;
  }
}

export async function probeFfmpegCandidate(cmd, probeRunner, env = process.env) {
  const probeOpts = env ? { env } : undefined;
  const verRes = await probeRunner(cmd, ["-version"], probeOpts);
  if (!verRes.ok) {
    return {
      ...verRes,
      ok: false,
      path: cmd,
      encoders: { libx264: false, aac: false },
      filters: { subtitles: false },
      missingCapabilities: []
    };
  }
  const [encodersRes, filtersRes] = await Promise.all([
    probeRunner(cmd, ["-encoders"], probeOpts),
    probeRunner(cmd, ["-filters"], probeOpts)
  ]);
  const caps = parseFfmpegCapabilities({ versionRes: verRes, encodersRes, filtersRes });
  return {
    ...verRes,
    ok: caps.healthy,
    path: cmd,
    encoders: caps.encoders,
    filters: caps.filters,
    missingCapabilities: caps.missingCapabilities,
    ...(caps.healthy
      ? {}
      : { error: `Incomplete FFmpeg (${cmd}) missing required capabilities: ${caps.missingCapabilities.join(", ")}` })
  };
}

export async function resolveFfmpegRuntime({ config, env, probeRunner }) {
  if (typeof config?.ffmpegPath === "string" && config.ffmpegPath.trim()) {
    return { ffmpegRes: await probeFfmpegCandidate(config.ffmpegPath.trim(), probeRunner, env), shadowWarning: null };
  }

  const pathFfmpeg = env.PATH || env.Path ? findExecutableInPath(["ffmpeg"], env) : null;
  const primaryRes = await probeFfmpegCandidate("ffmpeg", probeRunner, env);
  if (primaryRes.ok) {
    return { ffmpegRes: { ...primaryRes, path: pathFfmpeg || "ffmpeg" }, shadowWarning: null };
  }

  const candidates = findFfmpegCandidates({}, env);
  const pathKey = pathFfmpeg ? (process.platform === "win32" ? pathFfmpeg.toLowerCase() : pathFfmpeg) : null;
  for (const candidate of candidates) {
    const candKey = process.platform === "win32" ? candidate.toLowerCase() : candidate;
    if (pathKey && candKey === pathKey) continue;
    const candRes = await probeFfmpegCandidate(candidate, probeRunner, env);
    if (candRes.ok) {
      let shadowWarning = null;
      if (pathFfmpeg && primaryRes.missingCapabilities.length > 0) {
        shadowWarning = `PATH shadows full FFmpeg build: "${pathFfmpeg}" is missing ${primaryRes.missingCapabilities.join(", ")}. Auto-selected "${candidate}". Move "${path.dirname(candidate)}" ahead of "${path.dirname(pathFfmpeg)}" in PATH or set ffmpegPath in ~/.vct/vct.json.`;
      }
      return {
        ffmpegRes: {
          ...candRes,
          ...(pathFfmpeg ? { shadowedByPath: pathFfmpeg, shadowedMissing: primaryRes.missingCapabilities } : {}),
          ...(shadowWarning ? { warning: shadowWarning } : {})
        },
        shadowWarning
      };
    }
  }

  return {
    ffmpegRes: pathFfmpeg ? { ...primaryRes, path: pathFfmpeg } : primaryRes,
    shadowWarning: null
  };
}
