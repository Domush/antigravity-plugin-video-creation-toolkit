import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveTtsCacheDir, resolveTtsRepoDir } from "./config.js";

const IGNORED_FS_PROBE_CODES = new Set(["ENOENT", "EACCES", "EPERM", "ENOTDIR", "ELOOP"]);

function isIgnorableFsProbeError(err) {
  return Boolean(err && typeof err.code === "string" && IGNORED_FS_PROBE_CODES.has(err.code));
}

function quoteWindowsCmdArg(arg) {
  const raw = String(arg ?? "");
  if (raw.length === 0) return '""';
  if (!/[\s"&|<>()^%,;=!']/.test(raw)) {
    return raw;
  }
  const escaped = raw.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, "$1$1");
  return `"${escaped}"`;
}

/**
 * Resolve subprocess command, args, and execFile options so Windows .cmd/.bat wrappers
 * execute via ComSpec without Node 24 shell-deprecation warnings or space-quoting failures.
 */
export function resolveExecInvocation(binary, args = [], env = process.env) {
  const safeArgs = Array.isArray(args) ? args : [];
  if (process.platform === "win32" && typeof binary === "string" && /\.(cmd|bat)$/i.test(binary.trim())) {
    const comspec = env?.ComSpec || env?.COMSPEC || "cmd.exe";
    const trimmedBin = binary.trim();
    const cmdLine = [quoteWindowsCmdArg(trimmedBin), ...safeArgs.map(quoteWindowsCmdArg)].join(" ");
    return {
      file: comspec,
      args: ["/d", "/s", "/c", `"${cmdLine}"`],
      extraOptions: { windowsVerbatimArguments: true }
    };
  }
  return {
    file: binary,
    args: safeArgs,
    extraOptions: {}
  };
}

function firstExistingPath(candidates) {
  for (const candidate of candidates) {
    if (candidate && typeof candidate === "string" && fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

function findExecutableInPath(names, env = process.env) {
  const pathVal = env.PATH || env.Path || "";
  if (!pathVal) return null;
  const dirs = pathVal.split(path.delimiter).filter(Boolean);
  const isWin = process.platform === "win32";
  const pathExts = isWin
    ? (env.PATHEXT || ".EXE;.CMD;.BAT;.COM")
        .split(";")
        .map((e) => e.trim().toLowerCase())
        .filter(Boolean)
    : [""];

  for (const dir of dirs) {
    for (const name of names) {
      const hasExt = isWin && path.extname(name).length > 0;
      const variants = hasExt || !isWin ? [name] : [name, ...pathExts.map((ext) => `${name}${ext}`)];
      for (const variant of variants) {
        const full = path.join(dir, variant);
        try {
          if (fs.existsSync(full) && fs.statSync(full).isFile()) {
            return full;
          }
        } catch (err) {
          if (!isIgnorableFsProbeError(err)) {
            throw err;
          }
        }
      }
    }
  }
  return null;
}

function findPlaywrightChromium(env = process.env) {
  let cacheRoot = null;
  if (env.PLAYWRIGHT_BROWSERS_PATH && env.PLAYWRIGHT_BROWSERS_PATH !== "0") {
    cacheRoot = path.resolve(env.PLAYWRIGHT_BROWSERS_PATH);
  } else if (process.platform === "win32") {
    cacheRoot = path.join(env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "ms-playwright");
  } else if (process.platform === "darwin") {
    cacheRoot = path.join(os.homedir(), "Library", "Caches", "ms-playwright");
  } else {
    cacheRoot = path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "ms-playwright");
  }

  if (!cacheRoot || !fs.existsSync(cacheRoot)) return null;
  let entries;
  try {
    entries = fs.readdirSync(cacheRoot).filter((d) => d.startsWith("chromium")).sort().reverse();
  } catch (err) {
    if (isIgnorableFsProbeError(err)) {
      return null;
    }
    throw err;
  }

  const relativeBins =
    process.platform === "win32"
      ? [
          path.join("chrome-win", "chrome.exe"),
          path.join("chrome-win64", "chrome.exe"),
          path.join("chrome-headless-shell-win64", "chrome-headless-shell.exe")
        ]
      : process.platform === "darwin"
        ? [
            path.join("chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
            path.join("chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium")
          ]
        : [
            path.join("chrome-linux", "chrome"),
            path.join("chrome-linux64", "chrome")
          ];

  for (const entry of entries) {
    for (const rel of relativeBins) {
      const candidate = path.join(cacheRoot, entry, rel);
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

/**
 * Locate a Chromium-based browser binary via config, standard install paths, PATH, or Playwright cache.
 */
export function findBrowserBinary(config = {}, env = process.env) {
  const explicit = config.chromePath || env.CHROME_PATH;
  if (explicit && fs.existsSync(explicit)) {
    return explicit;
  }

  const standardPaths =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
          "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe"
        ]
      : process.platform === "darwin"
        ? [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium"
          ]
        : [
            "/usr/bin/google-chrome",
            "/usr/bin/chromium",
            "/usr/bin/chromium-browser"
          ];

  return (
    firstExistingPath(standardPaths) ||
    findExecutableInPath(["chrome", "chromium", "msedge", "google-chrome", "chromium-browser"], env) ||
    findPlaywrightChromium(env)
  );
}

/**
 * Locate Blender executable across standard OS install locations.
 */
export function findBlenderBinary(config = {}, env = process.env) {
  const explicit = config.blenderPath || env.BLENDER_PATH;
  if (explicit && fs.existsSync(explicit)) {
    return explicit;
  }

  if (process.platform === "win32") {
    const baseDir = "C:\\Program Files\\Blender Foundation";
    if (fs.existsSync(baseDir)) {
      const dirs = fs.readdirSync(baseDir).sort().reverse();
      for (const dir of dirs) {
        const exe = path.join(baseDir, dir, "blender.exe");
        if (fs.existsSync(exe)) return exe;
      }
    }
    return null;
  }
  if (process.platform === "darwin") {
    return firstExistingPath(["/Applications/Blender.app/Contents/MacOS/Blender"]);
  }
  return firstExistingPath(["/usr/bin/blender", "/usr/local/bin/blender"]);
}

function isExistingDir(dirPath) {
  if (!dirPath || typeof dirPath !== "string") return false;
  try {
    return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch (err) {
    if (isIgnorableFsProbeError(err)) return false;
    throw err;
  }
}

function isNonEmptyDir(dirPath) {
  if (!isExistingDir(dirPath)) return false;
  try {
    return fs.readdirSync(dirPath).length > 0;
  } catch (err) {
    if (isIgnorableFsProbeError(err)) return false;
    throw err;
  }
}

function hasNonEmptyTtsCache(cacheDir) {
  if (!isExistingDir(cacheDir)) return false;
  let entries;
  try {
    entries = fs.readdirSync(cacheDir, { withFileTypes: true });
  } catch (err) {
    if (isIgnorableFsProbeError(err)) return false;
    throw err;
  }
  for (const entry of entries) {
    if (entry.isFile()) return true;
    if (entry.isDirectory() && isNonEmptyDir(path.join(cacheDir, entry.name))) {
      return true;
    }
  }
  return false;
}

/**
 * Probe local Audio8_TTS repository, downloaded weights cache, and external TTS server configuration.
 */
export function probeTtsAssets(config = {}, env = process.env) {
  const repoDir = resolveTtsRepoDir(config, env);
  const cacheDir = resolveTtsCacheDir(config, env);
  const onnx06bRepoFound = isExistingDir(path.join(repoDir, "onnx_runtime"));
  const onnx01bRepoFound = isExistingDir(path.join(repoDir, "onnx_runtime_0_1b_int8"));
  const repoFound = isExistingDir(repoDir) && (onnx06bRepoFound || onnx01bRepoFound);
  const modelsFound = hasNonEmptyTtsCache(cacheDir);
  const rawServerUrl = config?.ttsServerUrl ?? env?.VCT_TTS_SERVER_URL ?? null;
  const serverUrl =
    typeof rawServerUrl === "string" && rawServerUrl.trim().length > 0
      ? rawServerUrl.trim().replace(/\/+$/, "")
      : null;

  return {
    repoDir,
    cacheDir,
    repoFound,
    onnx06bRepoFound,
    onnx01bRepoFound,
    modelsFound,
    serverUrl
  };
}

/**
 * Return platform-specific installation guidance for a rendering engine and its runtime dependencies.
 */
export function getEngineInstallHint(engine, platform = process.platform, doctorReport = null) {
  const key = String(engine || "").trim().toLowerCase();
  const ffmpegHint =
    platform === "win32"
      ? "winget install Gyan.FFmpeg"
      : platform === "darwin"
        ? "brew install ffmpeg"
        : "sudo apt install ffmpeg";
  const blenderHint =
    platform === "win32"
      ? "winget install BlenderFoundation.Blender"
      : platform === "darwin"
        ? "brew install --cask blender"
        : "sudo apt install blender";
  const browserHint = "Install Google Chrome, Microsoft Edge, or Playwright Chromium (npx playwright install chromium)";
  const rt = doctorReport?.runtimes || null;

  if (key === "ffmpeg") return `Install FFmpeg + ffprobe: ${ffmpegHint}`;
  if (key === "blender") return `Install Blender: ${blenderHint}`;
  if (key === "hyperframes") {
    const parts = [];
    if (!rt || !rt.hyperframes?.ok) parts.push("npm install --save-dev hyperframes");
    if (!rt || !rt.ffmpeg?.ok) parts.push(`FFmpeg: ${ffmpegHint}`);
    return parts.join(" | ") || "npm install --save-dev hyperframes";
  }
  if (key === "remotion") {
    const parts = [];
    if (!rt || !rt.remotion?.ok) parts.push("npm install --save-dev @remotion/cli remotion");
    if (!rt || !rt.ffmpeg?.ok) parts.push(`FFmpeg: ${ffmpegHint}`);
    return parts.join(" | ") || "npm install --save-dev @remotion/cli remotion";
  }
  if (key === "p5" || key === "threejs") {
    const parts = [];
    if (!rt || !rt.browser?.ok) parts.push(browserHint);
    if (!rt || !rt.ffmpeg?.ok) parts.push(`FFmpeg: ${ffmpegHint}`);
    return parts.join(" | ") || browserHint;
  }
  if (key === "tts" || key === "audio8" || key === "audio8_tts") {
    return 'Run vct_voiceover({ action: "setup" }) or pip install onnxruntime soundfile huggingface_hub';
  }
  return `Run vct_doctor to inspect setup requirements for "${key}".`;
}
