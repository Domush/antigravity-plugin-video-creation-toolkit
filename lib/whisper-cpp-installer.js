import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { downloadFileAtomic } from "./tts-download.js";
import { extractArchive } from "./tts-installer.js";
import {
  WHISPER_CPP_MODEL_FILES,
  resolveWhisperCppEngineDir,
  resolveWhisperCppModelsDir,
  scanEngineDirForBinary
} from "./whisper-cpp.js";

const execFileAsync = promisify(execFile);

/**
 * Verified multi-backend whisper.cpp release (Vulkan/Metal/CPU).
 * Official ggml-org/whisper.cpp b5907 releases omit Windows Vulkan builds;
 * lemonade-sdk/whisper.cpp-rocm v1.8.4 publishes verified Windows/Linux Vulkan & macOS Metal archives.
 */
export const WHISPER_CPP_VERSION = "v1.8.4";
export const WHISPER_CPP_RELEASE_BASE =
  `https://github.com/lemonade-sdk/whisper.cpp-rocm/releases/download/${WHISPER_CPP_VERSION}`;
export const WHISPER_CPP_HF_BASE = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main";

const RELEASE_ASSETS = Object.freeze({
  "win32-x64-vulkan": { archiveName: "whisper-v1.8.4-windows-vulkan-x64.zip", archiveType: "zip" },
  "win32-x64-cpu": { archiveName: "whisper-v1.8.4-windows-cpu-x64.zip", archiveType: "zip" },
  "linux-x64-vulkan": { archiveName: "whisper-v1.8.4-linux-vulkan-x86_64.tar.gz", archiveType: "tar.gz" },
  "linux-x64-cpu": { archiveName: "whisper-v1.8.4-linux-cpu-x86_64.tar.gz", archiveType: "tar.gz" },
  "darwin-arm64-metal": { archiveName: "whisper-v1.8.4-darwin-metal-arm64.tar.gz", archiveType: "tar.gz" }
});

async function defaultExecRunner(command, args = [], { timeoutMs = 120000, env = process.env } = {}) {
  const { stdout, stderr } = await execFileAsync(command, args, {
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
    env
  });
  return { ok: true, stdout: String(stdout || ""), stderr: String(stderr || "") };
}

function isNonEmptyFile(filePath) {
  if (!filePath || typeof filePath !== "string") return false;
  try {
    const stat = fs.statSync(filePath);
    return stat.isFile() && stat.size > 0;
  } catch (err) {
    if (err && ["ENOENT", "EACCES", "EPERM", "ENOTDIR", "ELOOP"].includes(err.code)) return false;
    throw err;
  }
}

/**
 * Select the verified whisper.cpp release archive for the target platform, arch, and backend.
 */
export function selectWhisperCppReleaseAsset({
  platform = process.platform,
  arch = process.arch,
  backend = "auto"
} = {}) {
  const normBackend = String(backend || "auto").trim().toLowerCase();
  const resolvedBackend = normBackend === "auto" ? (platform === "darwin" ? "metal" : "vulkan") : normBackend;
  const assetKey = `${platform}-${arch}-${resolvedBackend}`;
  const spec = RELEASE_ASSETS[assetKey];
  if (!spec) {
    throw new Error(
      `No prebuilt whisper.cpp release asset configured for ${assetKey}. ` +
      `Supported targets: ${Object.keys(RELEASE_ASSETS).join(", ")}.`
    );
  }
  return {
    tag: WHISPER_CPP_VERSION,
    backend: resolvedBackend,
    archiveName: spec.archiveName,
    archiveType: spec.archiveType,
    url: `${WHISPER_CPP_RELEASE_BASE}/${spec.archiveName}`
  };
}

function ensurePosixExecBits(rootDir, platform = process.platform) {
  if (platform === "win32" || !fs.existsSync(rootDir)) return;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "__MACOSX") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (
        entry.isFile() &&
        (/^(whisper-cli|main)$/i.test(entry.name) || /\.(so(\.\d+)*|dylib)$/i.test(entry.name))
      ) {
        fs.chmodSync(full, 0o755);
      }
    }
  };
  walk(rootDir);
}

/**
 * Download and atomically install whisper.cpp binaries (Vulkan on Windows/Linux, Metal on macOS ARM64).
 */
export async function installWhisperCppVulkan({
  backend = "auto",
  platform = process.platform,
  arch = process.arch,
  binDir = null,
  config = {},
  env = process.env,
  downloader = downloadFileAtomic,
  extractor = extractArchive,
  execRunner = defaultExecRunner
} = {}) {
  const asset = selectWhisperCppReleaseAsset({ platform, arch, backend });
  const resolvedBinDir = binDir ? path.resolve(binDir) : resolveWhisperCppEngineDir(config, env);
  const installDir = path.join(resolvedBinDir, WHISPER_CPP_VERSION, `${platform}-${asset.backend}`);
  const existing = scanEngineDirForBinary(installDir, platform);
  if (existing) {
    return {
      installed: true, downloaded: false, backend: asset.backend,
      installDir, binaryPath: existing.path, libDirs: existing.libDirs, asset
    };
  }

  const archivePath = path.join(resolvedBinDir, asset.archiveName);
  const stageDir = `${installDir}.staging_${Date.now()}`;
  try {
    await downloader(asset.url, archivePath);
    await extractor(archivePath, stageDir, { archiveType: asset.archiveType, platform, env, execRunner });
    ensurePosixExecBits(stageDir, platform);
    if (fs.existsSync(installDir)) fs.rmSync(installDir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(installDir), { recursive: true });
    fs.renameSync(stageDir, installDir);
  } finally {
    if (fs.existsSync(archivePath)) fs.rmSync(archivePath, { force: true });
    if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true });
  }

  const installed = scanEngineDirForBinary(installDir, platform);
  if (!installed) {
    throw new Error(
      `Extracted whisper.cpp archive (${asset.archiveName}) into "${installDir}", ` +
      "but could not locate whisper-cli or main binary."
    );
  }
  return {
    installed: true, downloaded: true, backend: asset.backend,
    installDir, binaryPath: installed.path, libDirs: installed.libDirs, asset
  };
}

/**
 * Ensure a canonical whisper.cpp GGML model file is present in ~/.vct/models/whisper.cpp (resumable HTTPS download).
 */
export async function ensureWhisperCppModel(
  modelName,
  { modelsDir = null, config = {}, env = process.env, downloader = downloadFileAtomic } = {}
) {
  if (typeof modelName !== "string" || !modelName.trim()) {
    throw new TypeError("ensureWhisperCppModel requires a non-empty modelName string");
  }
  const key = modelName.trim().toLowerCase();
  const fileName = WHISPER_CPP_MODEL_FILES[key];
  if (!fileName) {
    throw new TypeError(
      `Unknown whisper.cpp model "${modelName}". Expected one of: ${Object.keys(WHISPER_CPP_MODEL_FILES).join(", ")}`
    );
  }

  const targetDir = modelsDir ? path.resolve(modelsDir) : resolveWhisperCppModelsDir(config, env);
  const destPath = path.join(targetDir, fileName);
  if (isNonEmptyFile(destPath)) {
    return { modelName: key, fileName, path: destPath, downloaded: false, sizeBytes: fs.statSync(destPath).size };
  }

  const url = `${WHISPER_CPP_HF_BASE}/${fileName}`;
  const dl = await downloader(url, destPath);
  return { modelName: key, fileName, path: destPath, downloaded: true, sizeBytes: dl.bytesWritten };
}
