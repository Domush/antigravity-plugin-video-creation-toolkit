import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  findBlenderBinary,
  findBrowserBinary,
  getEngineInstallHint,
  probeTtsAssets,
  resolveExecInvocation
} from "./doctor-bins.js";

export {
  findBlenderBinary,
  findBrowserBinary,
  getEngineInstallHint,
  probeTtsAssets,
  resolveExecInvocation
};

const execFileAsync = promisify(execFile);
const PLUGIN_ROOT = path.resolve(import.meta.dirname, "..");
const ANSI_ESCAPE_RE = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");

const PYTHON_MOD_CHECK_SCRIPT =
  "import importlib.util, json; mods=['faster_whisper','whisper','librosa','yt_dlp','cv2','PIL','onnxruntime','soundfile','huggingface_hub','torch','transformers']; print(json.dumps({m: importlib.util.find_spec(m) is not None for m in mods}))";

/**
 * Extract a clean single-line CLI version banner from multi-line --help probe output.
 */
function extractRemotionCliDetails(res) {
  if (!res || !res.ok) return res;
  const rawSource =
    typeof res.stdout === "string" && res.stdout.trim().length > 0
      ? res.stdout
      : typeof res.output === "string"
        ? res.output
        : typeof res.fullOutput === "string"
          ? res.fullOutput
          : "";
  const cleanedLines = rawSource
    .replace(ANSI_ESCAPE_RE, "")
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (cleanedLines.length === 0) return res;
  const versionLine = cleanedLines.find((line) => /^@remotion\/cli\s+\S+/i.test(line)) || cleanedLines[0];
  return { ...res, output: versionLine };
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
    (modules.PIL ? 1 : 0) +
    (modules.onnxruntime ? 0.5 : 0) +
    (modules.soundfile ? 0.25 : 0) +
    (modules.huggingface_hub ? 0.25 : 0) +
    (modules.torch && modules.transformers ? 0.5 : 0)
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
  const runNpxProbe = (pkgName, probeArg = "--version") =>
    process.platform === "win32"
      ? probeRunner(comspec, ["/d", "/c", "npx.cmd", "--no-install", pkgName, probeArg], 4000)
      : probeRunner("npx", ["--no-install", pkgName, probeArg], 4000);
  const [hyperframesRes, rawRemotionRes] = await Promise.all([
    runNpxProbe("hyperframes", "--version"),
    runNpxProbe("remotion", "--help")
  ]);
  const remotionRes = extractRemotionCliDetails(rawRemotionRes);
  const ttsAssets = probeTtsAssets(config, env);
  const onnxReady = Boolean(pythonModules.onnxruntime && ttsAssets.repoFound && ttsAssets.modelsFound);
  const torchReady = Boolean(pythonModules.torch && pythonModules.transformers && ttsAssets.modelsFound);
  const ttsReady = Boolean(onnxReady || torchReady || ttsAssets.serverUrl);

  const runtimes = {
    node: { ok: nodeMajor >= 22, version: process.version },
    ffmpeg: ffmpegRes,
    ffprobe: ffprobeRes,
    python: pythonInfo,
    hyperframes: hyperframesRes,
    remotion: remotionRes,
    browser: { ok: Boolean(browserPath), path: browserPath },
    blender: { ...blenderRes, path: blenderPath || (blenderRes.ok ? "blender" : null) },
    tts: {
      ok: ttsReady,
      ready: ttsReady,
      onnxReady,
      torchReady,
      repoFound: ttsAssets.repoFound,
      modelsFound: ttsAssets.modelsFound,
      repoDir: ttsAssets.repoDir,
      cacheDir: ttsAssets.cacheDir,
      serverUrl: ttsAssets.serverUrl,
      output: ttsReady
        ? ttsAssets.serverUrl
          ? `external (${ttsAssets.serverUrl})`
          : onnxReady
            ? "Audio8_TTS (ONNX)"
            : "Audio8_TTS (PyTorch)"
        : undefined,
      error: ttsReady ? undefined : "Audio8_TTS not provisioned"
    }
  };

  const capabilities = {
    mediaProbeAndStoryboard: ffmpegRes.ok && ffprobeRes.ok,
    youtubeResearch: nodeMajor >= 22,
    whisperRoughCut: ffmpegRes.ok && Boolean(pythonModules.faster_whisper || pythonModules.whisper),
    beatSync: Boolean(pythonModules.librosa),
    voiceover: ffmpegRes.ok && ttsReady,
    hyperframesRender: ffmpegRes.ok && hyperframesRes.ok,
    remotionShotcraft: ffmpegRes.ok && remotionRes.ok,
    p5BrushAnimation: ffmpegRes.ok && Boolean(browserPath),
    threejsCanvas: ffmpegRes.ok && Boolean(browserPath),
    blender3D: blenderRes.ok
  };

  const recommendations = [];
  if (!ffmpegRes.ok || !ffprobeRes.ok) {
    recommendations.push(getEngineInstallHint("ffmpeg", process.platform));
  }
  if (!pythonInfo.ok) {
    recommendations.push("Install Python 3.10+ for local Whisper transcription, librosa beat sync, and yt-dlp research.");
  } else {
    const missingPackages = [];
    if (!pythonModules.faster_whisper && !pythonModules.whisper) missingPackages.push("faster-whisper");
    if (!pythonModules.librosa) missingPackages.push("librosa");
    if (!pythonModules.yt_dlp) missingPackages.push("yt-dlp");
    if (!pythonModules.cv2) missingPackages.push("opencv-python-headless");
    if (!pythonModules.PIL) missingPackages.push("pillow");
    if (missingPackages.length > 0) {
      recommendations.push(`Install Python video dependencies: pip install ${missingPackages.join(" ")}`);
    }
  }
  if (!browserPath) {
    recommendations.push(
      "Install Google Chrome, Chromium, or Playwright for HyperFrames, Remotion, p5.brush, and Three.js headless frame rendering."
    );
  }

  if (!ttsReady) {
    const ttsSteps = [];
    if (pythonInfo.ok && !pythonModules.onnxruntime && !(pythonModules.torch && pythonModules.transformers)) {
      ttsSteps.push("pip install onnxruntime soundfile huggingface_hub");
    } else if (pythonInfo.ok && !pythonModules.huggingface_hub && !ttsAssets.modelsFound) {
      ttsSteps.push("pip install huggingface_hub");
    }
    ttsSteps.push(
      'run vct_voiceover({ action: "setup" }) or git clone https://github.com/Edge0-AI/Audio8_TTS.git & download Hugging Face weights'
    );
    recommendations.push(`Optional Audio8_TTS voiceover not provisioned yet: ${ttsSteps.join("; ")}.`);
  }

  return {
    platform: process.platform,
    arch: process.arch,
    runtimes,
    capabilities,
    recommendations
  };
}

export const DOCTOR_CACHE_KEY = "doctor:summary";
export const DOCTOR_CACHE_TTL_MS = 15 * 60 * 1000;

/**
 * Compact runtime probe results into a small serializable summary for SQLite runtime_cache.
 */
export function summarizeDoctorReport(report = {}) {
  const rt = report && typeof report.runtimes === "object" && report.runtimes ? report.runtimes : {};
  const pyMods = rt.python?.modules && typeof rt.python.modules === "object" ? rt.python.modules : {};

  const ttsOk = Boolean(rt.tts?.ok ?? rt.tts?.ready);
  const flags = {
    node: Boolean(rt.node?.ok),
    ffmpeg: Boolean(rt.ffmpeg?.ok),
    ffprobe: Boolean(rt.ffprobe?.ok),
    python: Boolean(rt.python?.ok),
    whisper: Boolean(pyMods.faster_whisper || pyMods.whisper),
    librosa: Boolean(pyMods.librosa),
    ytDlp: Boolean(pyMods.yt_dlp),
    hyperframes: Boolean(rt.hyperframes?.ok),
    remotion: Boolean(rt.remotion?.ok),
    browser: Boolean(rt.browser?.ok),
    blender: Boolean(rt.blender?.ok),
    tts: ttsOk,
    audio8: ttsOk
  };

  const available = [];
  const missing = [];

  if (flags.node) available.push("node");
  else missing.push("node");

  if (flags.ffmpeg) available.push("ffmpeg");
  else missing.push("ffmpeg");

  if (flags.ffprobe) available.push("ffprobe");
  else missing.push("ffprobe");

  if (flags.python) {
    const extras = [];
    if (flags.whisper) extras.push("whisper");
    if (flags.librosa) extras.push("librosa");
    if (flags.ytDlp) extras.push("yt-dlp");
    available.push(extras.length > 0 ? `python[${extras.join(",")}]` : "python");
  } else {
    missing.push("python");
  }

  for (const name of ["hyperframes", "remotion", "browser", "blender", "audio8"]) {
    if (flags[name]) available.push(name);
    else missing.push(name);
  }

  return {
    updatedAt: new Date().toISOString(),
    available,
    missing,
    flags
  };
}
