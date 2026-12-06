import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const PLUGIN_ROOT = path.resolve(import.meta.dirname, "..");
const IGNORED_FS_PROBE_CODES = new Set(["ENOENT", "EACCES", "EPERM", "ENOTDIR", "ELOOP"]);

function isIgnorableFsProbeError(err) {
  return Boolean(err && typeof err.code === "string" && IGNORED_FS_PROBE_CODES.has(err.code));
}

const PYTHON_MOD_CHECK_SCRIPT =
  "import importlib.util, json; mods=['faster_whisper','whisper','librosa','yt_dlp','cv2','PIL']; print(json.dumps({m: importlib.util.find_spec(m) is not None for m in mods}))";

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

/**
 * Execute a binary probe safely without shell interpolation, keeping stdout and stderr separate.
 */
export async function probeCommand(command, args = [], timeoutMs = 4000) {
  try {
    const { file, args: execArgs, extraOptions } = resolveExecInvocation(command, args);
    const { stdout, stderr } = await execFileAsync(file, execArgs, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 512 * 1024,
      ...extraOptions
    });
    const rawStdout = String(stdout || "");
    const rawStderr = String(stderr || "");
    const combined = `${rawStdout}\n${rawStderr}`.trim();
    const firstLine = combined.split(/\r?\n/).find((l) => l.trim().length > 0) || "";
    return {
      ok: true,
      command,
      output: firstLine,
      stdout: rawStdout,
      stderr: rawStderr,
      fullOutput: combined
    };
  } catch (err) {
    return {
      ok: false,
      command,
      stdout: String(err?.stdout || ""),
      stderr: String(err?.stderr || ""),
      error: err?.code === "ENOENT" ? "not found in PATH" : err?.message || "probe failed"
    };
  }
}

/**
 * Parse the last valid JSON object line from stdout so preceding log/warning lines do not break parsing.
 */
export function parseLastJsonObjectLine(text) {
  if (typeof text !== "string" || text.trim().length === 0) return null;
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const line = lines[i].trim();
    if (!line || !line.startsWith("{")) continue;
    try {
      const parsed = JSON.parse(line);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed;
      }
    } catch {
      // Keep scanning upward for an earlier valid JSON object line
    }
  }
  return null;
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

function getVenvPythonPaths(baseDir) {
  if (!baseDir || typeof baseDir !== "string") return [];
  const root = path.resolve(baseDir);
  return process.platform === "win32"
    ? [path.join(root, ".venv", "Scripts", "python.exe")]
    : [path.join(root, ".venv", "bin", "python"), path.join(root, ".venv", "bin", "python3")];
}

function scorePythonModules(modules) {
  return (
    (modules.faster_whisper || modules.whisper ? 1 : 0) +
    (modules.librosa ? 1 : 0) +
    (modules.yt_dlp ? 1 : 0) +
    (modules.cv2 ? 1 : 0) +
    (modules.PIL ? 1 : 0)
  );
}

/**
 * Auto-discover the best Python interpreter in layered order:
 * <cwd>/.venv -> <pluginRoot>/.venv -> config.pythonPath -> system PATH.
 * Prefers an interpreter that already has required video packages installed.
 */
export async function resolvePythonCommand(
  config = {},
  cwd = process.cwd(),
  pluginRoot = PLUGIN_ROOT,
  { env = process.env, probeRunner = probeCommand } = {}
) {
  const candidates = [];
  const seen = new Set();
  const addCandidate = (cmd, requireExists) => {
    if (!cmd || typeof cmd !== "string" || !cmd.trim()) return;
    const trimmed = cmd.trim();
    if (requireExists && !fs.existsSync(trimmed)) return;
    const dedupeKey = process.platform === "win32" ? trimmed.toLowerCase() : trimmed;
    if (!seen.has(dedupeKey)) {
      seen.add(dedupeKey);
      candidates.push(trimmed);
    }
  };

  for (const venvPy of getVenvPythonPaths(cwd)) {
    addCandidate(venvPy, true);
  }
  for (const venvPy of getVenvPythonPaths(pluginRoot)) {
    addCandidate(venvPy, true);
  }
  if (config?.pythonPath) {
    addCandidate(config.pythonPath, false);
  }
  const pathCandidates = process.platform === "win32" ? ["python", "py"] : ["python3", "python"];
  for (const sysPy of pathCandidates) {
    addCandidate(sysPy, false);
  }

  let best = null;
  for (const candidate of candidates) {
    const verRes = await probeRunner(candidate, ["--version"]);
    if (!verRes.ok) continue;

    const modRes = await probeRunner(candidate, ["-c", PYTHON_MOD_CHECK_SCRIPT], 5000);
    let modules = {};
    let score = -1;

    if (modRes.ok) {
      const rawSource = typeof modRes.stdout === "string" ? modRes.stdout : modRes.output || "";
      const parsed = parseLastJsonObjectLine(rawSource);
      if (!parsed) {
        const stderrSnippet = String(modRes.stderr || "").trim().slice(0, 300);
        const stdoutSnippet = rawSource.trim().slice(0, 300);
        throw new Error(
          `Python module probe for "${candidate}" exited 0 without emitting a valid JSON object on stdout (stdout: ${JSON.stringify(stdoutSnippet)}, stderr: ${JSON.stringify(stderrSnippet)})`
        );
      }
      modules = parsed;
      score = scorePythonModules(modules);
    }

    if (!best || score > best.score) {
      best = { command: candidate, verRes, modules, score };
    }
  }

  if (!best) {
    return { ok: false, command: null, error: "not found", modules: {} };
  }

  return {
    ...best.verRes,
    command: best.command,
    modules: best.modules
  };
}

/**
 * Run a comprehensive local runtime and media dependency probe.
 */
export async function runDoctor({
  config = {},
  env = process.env,
  probeRunner = probeCommand,
  cwd = process.cwd(),
  pluginRoot = PLUGIN_ROOT
} = {}) {
  const ffmpegCmd = config.ffmpegPath || "ffmpeg";
  const ffprobeCmd = config.ffprobePath || "ffprobe";

  const [ffmpegRes, ffprobeRes, pythonInfo] = await Promise.all([
    probeRunner(ffmpegCmd, ["-version"]),
    probeRunner(ffprobeCmd, ["-version"]),
    resolvePythonCommand(config, cwd, pluginRoot, { env, probeRunner })
  ]);

  const pythonModules = pythonInfo.modules || {};
  const nodeMajor = Number.parseInt(process.versions.node.split(".")[0], 10);
  const browserPath = findBrowserBinary(config, env);
  const blenderPath = findBlenderBinary(config, env);
  const blenderRes = blenderPath
    ? await probeRunner(blenderPath, ["--version"])
    : await probeRunner("blender", ["--version"]);

  const comspec = env.ComSpec || env.COMSPEC || "cmd.exe";
  const runNpxProbe = (pkgName) =>
    process.platform === "win32"
      ? probeRunner(comspec, ["/d", "/c", "npx.cmd", "--no-install", pkgName, "--version"], 4000)
      : probeRunner("npx", ["--no-install", pkgName, "--version"], 4000);
  const [hyperframesRes, remotionRes] = await Promise.all([
    runNpxProbe("hyperframes"),
    runNpxProbe("remotion")
  ]);

  const runtimes = {
    node: { ok: nodeMajor >= 22, version: process.version },
    ffmpeg: ffmpegRes,
    ffprobe: ffprobeRes,
    python: pythonInfo,
    hyperframes: hyperframesRes,
    remotion: remotionRes,
    browser: { ok: Boolean(browserPath), path: browserPath },
    blender: { ...blenderRes, path: blenderPath || (blenderRes.ok ? "blender" : null) }
  };

  const capabilities = {
    mediaProbeAndStoryboard: ffmpegRes.ok && ffprobeRes.ok,
    youtubeResearch: nodeMajor >= 22,
    whisperRoughCut: ffmpegRes.ok && Boolean(pythonModules.faster_whisper || pythonModules.whisper),
    beatSync: Boolean(pythonModules.librosa),
    hyperframesRender: ffmpegRes.ok && (hyperframesRes.ok || Boolean(browserPath)),
    remotionShotcraft: ffmpegRes.ok && (remotionRes.ok || Boolean(browserPath)),
    p5BrushAnimation: ffmpegRes.ok && Boolean(browserPath),
    blender3D: blenderRes.ok
  };

  const recommendations = [];
  if (!ffmpegRes.ok || !ffprobeRes.ok) {
    recommendations.push(
      process.platform === "win32"
        ? "Install FFmpeg + ffprobe: winget install Gyan.FFmpeg"
        : "Install FFmpeg + ffprobe: brew install ffmpeg (macOS) or sudo apt install ffmpeg (Linux)"
    );
  }
  if (!pythonInfo.ok) {
    recommendations.push("Install Python 3.10+ for local Whisper transcription, librosa beat sync, and yt-dlp research.");
  } else {
    const missingPackages = [];
    if (!pythonModules.faster_whisper && !pythonModules.whisper) {
      missingPackages.push("faster-whisper");
    }
    if (!pythonModules.librosa) {
      missingPackages.push("librosa");
    }
    if (!pythonModules.yt_dlp) {
      missingPackages.push("yt-dlp");
    }
    if (!pythonModules.cv2) {
      missingPackages.push("opencv-python-headless");
    }
    if (!pythonModules.PIL) {
      missingPackages.push("pillow");
    }
    if (missingPackages.length > 0) {
      recommendations.push(`Install Python video dependencies: pip install ${missingPackages.join(" ")}`);
    }
  }
  if (!browserPath) {
    recommendations.push("Install Google Chrome or Chromium for HyperFrames, Remotion, and p5.brush headless frame rendering.");
  }

  return {
    platform: process.platform,
    arch: process.arch,
    runtimes,
    capabilities,
    recommendations
  };
}
