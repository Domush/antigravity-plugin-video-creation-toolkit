import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveTtsBinDir, resolveTtsCacheDir } from "./config.js";
import { downloadFileAtomic } from "./tts-download.js";
import {
  AUDIOCPP_VERSION,
  HIGGS_GGUF_VARIANTS,
  buildLibraryEnv,
  detectTtsHardware,
  getHiggsGgufSpec,
  parseCliDevicesJson,
  selectBackendAndQuantization,
  selectReleaseAsset
} from "./tts-hardware.js";

export { buildLibraryEnv, downloadFileAtomic };

const execFileAsync = promisify(execFile);
const EMPTY_CLI_DEVICES = { parsed: false, devices: [], hasVulkanGpu: false, hasMetalGpu: false, maxGpuVramBytes: 0, backends: [] };

async function defaultExecRunner(command, args = [], { timeoutMs = 120000, env = process.env } = {}) {
  const { stdout, stderr } = await execFileAsync(command, args, {
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
    env
  });
  return { ok: true, stdout: String(stdout || ""), stderr: String(stderr || "") };
}

export function getAudioCppInstallDir(binDir, platform = process.platform, backend = "cpu") {
  return path.join(path.resolve(binDir), AUDIOCPP_VERSION, `${platform}-${backend}`);
}

/**
 * Recursively locate audiocpp_server, audiocpp_cli, and sibling shared library directories inside installDir.
 */
export function findAudioCppBinaries(installDir, platform = process.platform) {
  if (!installDir || !fs.existsSync(installDir)) {
    return { serverBin: null, cliBin: null, libDirs: [] };
  }
  const serverName = platform === "win32" ? "audiocpp_server.exe" : "audiocpp_server";
  const cliName = platform === "win32" ? "audiocpp_cli.exe" : "audiocpp_cli";
  let serverBin = null;
  let cliBin = null;
  const libDirSet = new Set();

  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (entry.name === "__MACOSX") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!entry.isFile()) continue;
      const cmp = platform === "win32" ? entry.name.toLowerCase() : entry.name;
      if (cmp === serverName) { serverBin = full; libDirSet.add(dir); }
      else if (cmp === cliName) { cliBin = full; libDirSet.add(dir); }
      else if (/\.(dll|so(\.\d+)*|dylib)$/i.test(entry.name)) { libDirSet.add(dir); }
    }
  };

  walk(path.resolve(installDir));
  return { serverBin, cliBin, libDirs: [...libDirSet] };
}

function ensurePosixPermissions(rootDir, platform = process.platform) {
  if (platform === "win32" || !fs.existsSync(rootDir)) return;
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "__MACOSX") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile() && (/^(audiocpp_server|audiocpp_cli)$/i.test(entry.name) || /\.(so(\.\d+)*|dylib)$/i.test(entry.name))) {
        fs.chmodSync(full, 0o755);
      }
    }
  };
  walk(rootDir);
}

export async function extractArchive(
  archivePath,
  destDir,
  {
    archiveType = null,
    platform = process.platform,
    env = process.env,
    timeoutMs = 120000,
    execRunner = defaultExecRunner
  } = {}
) {
  const resolvedArchive = path.resolve(archivePath);
  const resolvedDest = path.resolve(destDir);
  const inferredType = archiveType || (resolvedArchive.toLowerCase().endsWith(".zip") ? "zip" : "tar.gz");
  fs.mkdirSync(resolvedDest, { recursive: true });

  if (inferredType === "zip") {
    if (platform === "win32") {
      const escapedSrc = resolvedArchive.replace(/'/g, "''");
      const escapedDst = resolvedDest.replace(/'/g, "''");
      await execRunner(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-Command", `Expand-Archive -LiteralPath '${escapedSrc}' -DestinationPath '${escapedDst}' -Force`],
        { timeoutMs, env }
      );
    } else {
      await execRunner("unzip", ["-o", resolvedArchive, "-d", resolvedDest], { timeoutMs, env });
    }
    return;
  }

  await execRunner("tar", ["-xzf", resolvedArchive, "-C", resolvedDest], { timeoutMs, env });
}

/**
 * Ensure audio.cpp v0.9.7 binaries are installed, falling back from Vulkan to CPU if runtime GPU probe finds 0 Vulkan GPUs.
 */
export async function ensureAudioCppInstalled({
  backend = "auto",
  platform = process.platform,
  arch = process.arch,
  binDir = null,
  hardware = null,
  config = {},
  env = process.env,
  downloader = downloadFileAtomic,
  extractor = extractArchive,
  execRunner = defaultExecRunner,
  hardwareDetector = detectTtsHardware
} = {}) {
  const resolvedBinDir = binDir ? path.resolve(binDir) : resolveTtsBinDir(config, env);
  const hw = hardware || (await hardwareDetector({ platform, arch, env, execRunner }));
  const selection = selectBackendAndQuantization({
    platform, arch, ramBytes: hw.ramBytes, gpuVramBytes: hw.gpuVramBytes,
    vulkanAvailable: hw.vulkanAvailable, metalAvailable: hw.metalAvailable,
    ttsBackend: backend, ttsQuantization: config?.ttsQuantization || "auto"
  });

  const provisionBackend = async (targetBackend) => {
    const asset = selectReleaseAsset({ platform, arch, backend: targetBackend });
    const installDir = getAudioCppInstallDir(resolvedBinDir, platform, targetBackend);
    let bins = findAudioCppBinaries(installDir, platform);
    let downloaded = false;

    if (!bins.serverBin || !bins.cliBin) {
      const archivePath = path.join(resolvedBinDir, asset.archiveName);
      const stageDir = `${installDir}.staging_${Date.now()}`;
      try {
        await downloader(asset.url, archivePath);
        await extractor(archivePath, stageDir, { archiveType: asset.archiveType, platform, env, execRunner });
        ensurePosixPermissions(stageDir, platform);
        if (fs.existsSync(installDir)) {
          fs.rmSync(installDir, { recursive: true, force: true });
        }
        fs.mkdirSync(path.dirname(installDir), { recursive: true });
        fs.renameSync(stageDir, installDir);
        downloaded = true;
      } finally {
        if (fs.existsSync(archivePath)) fs.rmSync(archivePath, { force: true });
        if (fs.existsSync(stageDir)) fs.rmSync(stageDir, { recursive: true, force: true });
      }
      bins = findAudioCppBinaries(installDir, platform);
      if (!bins.serverBin || !bins.cliBin) {
        throw new Error(
          `Extracted audio.cpp archive (${asset.archiveName}) into "${installDir}", ` +
          `but could not locate audiocpp_server and audiocpp_cli binaries.`
        );
      }
    }

    return { ...bins, installDir, asset, downloaded };
  };

  let activeBackend = selection.backend;
  let provisioned = await provisionBackend(activeBackend);
  let fallbackFromVulkan = false;
  let cliDevices = hw.cliDevices || null;

  if (activeBackend === "vulkan") {
    const cliEnv = buildLibraryEnv(provisioned.libDirs, env, platform);
    let cliDiag = "";
    try {
      const cliRes = await execRunner(provisioned.cliBin, ["--list-devices", "--json"], { timeoutMs: 8000, env: cliEnv });
      cliDevices = cliRes && cliRes.ok !== false ? parseCliDevicesJson(cliRes.stdout || "") : { ...EMPTY_CLI_DEVICES };
      if (!cliDevices.parsed && cliRes?.stderr?.trim()) {
        cliDiag = cliRes.stderr.trim().slice(-400);
      }
    } catch (err) {
      cliDevices = { ...EMPTY_CLI_DEVICES };
      cliDiag = [String(err?.stderr || "").trim(), err?.message || String(err)].filter(Boolean).join(" | ").slice(-400);
    }

    if (!cliDevices.hasVulkanGpu) {
      if (String(backend).trim().toLowerCase() === "vulkan") {
        throw new Error(
          "Vulkan backend requested, but audiocpp_cli --list-devices --json detected 0 usable Vulkan GPU devices at runtime" +
          (cliDiag ? ` (${cliDiag}).` : ".")
        );
      }
      const unusableVulkanDir = provisioned.installDir;
      if (unusableVulkanDir && fs.existsSync(unusableVulkanDir)) {
        fs.rmSync(unusableVulkanDir, { recursive: true, force: true });
      }
      fallbackFromVulkan = true;
      activeBackend = "cpu";
      provisioned = await provisionBackend("cpu");
    }
  }

  return {
    binDir: resolvedBinDir, backend: activeBackend, fallbackFromVulkan,
    installDir: provisioned.installDir, serverBin: provisioned.serverBin,
    cliBin: provisioned.cliBin, libDirs: provisioned.libDirs,
    downloaded: provisioned.downloaded, cliDevices, hardware: hw, selection
  };
}

/**
 * Ensure the selected Higgs Audio v3 GGUF file is present in cacheDir.
 */
export async function ensureHiggsModelInstalled({
  quantization = "q8_0",
  cacheDir = null,
  config = {},
  env = process.env,
  downloader = downloadFileAtomic
} = {}) {
  const resolvedCacheDir = cacheDir ? path.resolve(cacheDir) : resolveTtsCacheDir(config, env);
  const spec = getHiggsGgufSpec(quantization);
  const ggufPath = path.join(resolvedCacheDir, spec.filename);
  if (fs.existsSync(ggufPath)) {
    const stat = fs.statSync(ggufPath);
    if (stat.isFile() && stat.size > 0) {
      return { quantization: spec.quantization, cacheDir: resolvedCacheDir, ggufPath, downloaded: false, sizeBytes: stat.size };
    }
  }
  const dl = await downloader(spec.url, ggufPath);
  return { quantization: spec.quantization, cacheDir: resolvedCacheDir, ggufPath, downloaded: true, sizeBytes: dl.bytesWritten };
}

/**
 * End-to-end hardware detection, audio.cpp binary provisioning (with Vulkan->CPU fallback), and GGUF download.
 */
export async function ensureTtsProvisioned({
  quantization = "auto",
  backend = "auto",
  binDir = null,
  cacheDir = null,
  config = {},
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  downloader = downloadFileAtomic,
  extractor = extractArchive,
  execRunner = defaultExecRunner,
  hardwareDetector = detectTtsHardware
} = {}) {
  const binRes = await ensureAudioCppInstalled({
    backend, platform, arch, binDir, config, env, downloader, extractor, execRunner, hardwareDetector
  });

  const finalSelection = selectBackendAndQuantization({
    platform, arch, ramBytes: binRes.hardware.ramBytes, gpuVramBytes: binRes.hardware.gpuVramBytes,
    vulkanAvailable: binRes.backend === "vulkan",
    metalAvailable: binRes.backend === "metal" || binRes.hardware.metalAvailable,
    ttsBackend: binRes.backend, ttsQuantization: quantization, cliDevices: binRes.cliDevices
  });

  const modelRes = await ensureHiggsModelInstalled({
    quantization: finalSelection.quantization, cacheDir, config, env, downloader
  });

  return {
    ok: true, engine: "higgs_audio_v3", quantization: modelRes.quantization,
    backend: binRes.backend, fallbackFromVulkan: binRes.fallbackFromVulkan,
    binDir: binRes.binDir, installDir: binRes.installDir,
    serverBin: binRes.serverBin, cliBin: binRes.cliBin, libDirs: binRes.libDirs,
    cacheDir: modelRes.cacheDir, ggufPath: modelRes.ggufPath,
    downloaded: binRes.downloaded || modelRes.downloaded,
    hardware: binRes.hardware, selection: finalSelection
  };
}

/**
 * Lightweight disk-only probe of installed audio.cpp binaries and Higgs Audio v3 GGUF weights.
 */
export function probeAudioCppInstallation(config = {}, env = process.env, { platform = process.platform } = {}) {
  const binDir = resolveTtsBinDir(config, env);
  const cacheDir = resolveTtsCacheDir(config, env);
  const backendsOrder = platform === "darwin" ? ["metal", "cpu"] : ["vulkan", "cpu"];
  const installedBackends = [];
  const installsByBackend = {};
  let activeInstall = null;

  for (const backend of backendsOrder) {
    const installDir = getAudioCppInstallDir(binDir, platform, backend);
    const found = findAudioCppBinaries(installDir, platform);
    if (found.serverBin && found.cliBin) {
      const entry = { backend, installDir, ...found };
      installedBackends.push(backend);
      installsByBackend[backend] = entry;
      if (!activeInstall) activeInstall = entry;
    }
  }

  const installedQuantizations = [];
  const ggufPaths = {};
  for (const [quant, spec] of Object.entries(HIGGS_GGUF_VARIANTS)) {
    const full = path.join(cacheDir, spec.filename);
    if (!fs.existsSync(full)) continue;
    try {
      const stat = fs.statSync(full);
      if (stat.isFile() && stat.size > 0) {
        installedQuantizations.push(quant);
        ggufPaths[quant] = full;
      }
    } catch {
      // Ignore unreadable cache file during probe
    }
  }

  return {
    binDir, cacheDir, binariesFound: installedBackends.length > 0,
    installedBackend: activeInstall?.backend || null, installedBackends, installsByBackend,
    serverBin: activeInstall?.serverBin || null, cliBin: activeInstall?.cliBin || null,
    libDirs: activeInstall?.libDirs || [], installedQuantizations, ggufPaths,
    modelsFound: installedQuantizations.length > 0
  };
}
