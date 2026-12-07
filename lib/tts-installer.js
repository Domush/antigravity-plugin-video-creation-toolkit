import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveTtsBinDir, resolveTtsCacheDir } from "./config.js";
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

export { buildLibraryEnv };

const execFileAsync = promisify(execFile);
const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308]);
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

function defaultHttpGet(url, callback) {
  const parsed = new URL(url);
  const mod = parsed.protocol === "http:" ? http : https;
  return mod.get(parsed, { headers: { "User-Agent": "antigravity-vct/1.0" } }, callback);
}

/**
 * Download a remote file over HTTP(S) following redirects with atomic .part staging and byte verification.
 */
export function downloadFileAtomic(
  url,
  destPath,
  { maxRedirects = 10, timeoutMs = 600000, httpGet = defaultHttpGet } = {}
) {
  if (typeof url !== "string" || !url.trim()) {
    return Promise.reject(new TypeError("downloadFileAtomic requires a non-empty URL"));
  }
  if (typeof destPath !== "string" || !destPath.trim()) {
    return Promise.reject(new TypeError("downloadFileAtomic requires a non-empty destPath"));
  }
  const resolvedDest = path.resolve(destPath);
  const partPath = `${resolvedDest}.part`;
  fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });

  const cleanupPart = () => {
    try {
      if (fs.existsSync(partPath)) fs.rmSync(partPath, { force: true });
    } catch {
      // Best-effort cleanup of incomplete download artifact
    }
  };

  const formatTruncatedError = (targetUrl, received, expected, detail = null) =>
    new Error(
      `Truncated download for ${targetUrl}: received ${received} of ${expected} bytes${detail ? ` (${detail})` : ""}`
    );

  return new Promise((resolve, reject) => {
    let settled = false;
    let activeOut = null;
    let outClosed = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      const finalizeFailure = () => {
        cleanupPart();
        reject(err);
      };
      if (activeOut && !outClosed) {
        activeOut.once("close", finalizeFailure);
        activeOut.destroy();
      } else {
        finalizeFailure();
      }
    };

    const startRequest = (currentUrl, redirectsLeft) => {
      let req;
      let timedOut = false;
      let activeResponse = null;
      try {
        req = httpGet(currentUrl, (res) => {
          const status = res.statusCode || 0;
          if (REDIRECT_STATUS_CODES.has(status)) {
            const loc = res.headers?.location;
            res.resume();
            if (!loc) return fail(new Error(`HTTP ${status} redirect missing Location header for ${currentUrl}`));
            if (redirectsLeft <= 0) return fail(new Error(`Exceeded maximum redirects (${maxRedirects}) downloading ${url}`));
            startRequest(new URL(loc, currentUrl).toString(), redirectsLeft - 1);
            return;
          }
          if (status < 200 || status >= 300) {
            res.resume();
            return fail(new Error(`Failed to download ${currentUrl}: HTTP ${status} ${res.statusMessage || ""}`.trim()));
          }

          const rawLen = res.headers?.["content-length"];
          const expectedBytes = rawLen && /^\d+$/.test(String(rawLen).trim()) ? Number.parseInt(String(rawLen).trim(), 10) : null;
          let bytesWritten = 0;
          let resEnded = false;
          let outFinished = false;
          activeResponse = { expectedBytes, getBytesWritten: () => bytesWritten };
          const out = fs.createWriteStream(partPath);
          activeOut = out;

          const failStream = (fallbackMessage, detail) => {
            if (settled) return;
            if (expectedBytes !== null && expectedBytes > 0 && bytesWritten < expectedBytes) {
              fail(formatTruncatedError(currentUrl, bytesWritten, expectedBytes, detail));
              return;
            }
            fail(new Error(fallbackMessage));
          };

          res.on("data", (chunk) => {
            bytesWritten += Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(chunk);
          });
          res.on("end", () => { resEnded = true; });
          res.on("aborted", () => failStream(`Download stream aborted for ${currentUrl} after ${bytesWritten} bytes`, "stream aborted"));
          res.on("error", (err) => failStream(`Download stream error for ${currentUrl}: ${err.message}`, err.message));
          res.on("close", () => {
            if (!settled && (res.complete === false || !resEnded)) {
              failStream(`Download stream closed prematurely for ${currentUrl} after ${bytesWritten} bytes`, "connection closed prematurely");
            }
          });
          out.on("error", (err) => {
            fail(new Error(`Failed writing download to "${partPath}": ${err.message}`));
            res.destroy();
          });
          out.on("finish", () => { outFinished = true; });
          out.on("close", () => {
            outClosed = true;
            if (settled) return;
            if (!outFinished) return fail(new Error(`Download write stream closed unexpectedly for ${currentUrl}`));
            if (expectedBytes !== null && expectedBytes > 0 && bytesWritten !== expectedBytes) {
              const err = bytesWritten < expectedBytes
                ? formatTruncatedError(currentUrl, bytesWritten, expectedBytes)
                : new Error(`Download size mismatch for ${currentUrl}: received ${bytesWritten} of ${expectedBytes} bytes`);
              return fail(err);
            }
            if (bytesWritten === 0) return fail(new Error(`Downloaded 0 bytes from ${currentUrl}`));
            try {
              fs.renameSync(partPath, resolvedDest);
              settled = true;
              resolve({ path: resolvedDest, bytesWritten, expectedBytes });
            } catch (err) {
              fail(new Error(`Failed finalizing download "${resolvedDest}": ${err.message}`));
            }
          });
          res.pipe(out);
        });
      } catch (err) {
        fail(new Error(`Failed initiating download for ${currentUrl}: ${err.message}`));
        return;
      }

      req.setTimeout?.(timeoutMs, () => {
        timedOut = true;
        const timeoutErr = new Error(`Timed out after ${timeoutMs}ms downloading ${currentUrl}`);
        fail(timeoutErr);
        req.destroy(timeoutErr);
      });
      req.on?.("error", (err) => {
        if (settled) return;
        if (!timedOut && activeResponse && activeResponse.expectedBytes !== null && activeResponse.expectedBytes > 0 && activeResponse.getBytesWritten() < activeResponse.expectedBytes) {
          fail(formatTruncatedError(currentUrl, activeResponse.getBytesWritten(), activeResponse.expectedBytes, err.message));
          return;
        }
        fail(new Error(`Network error downloading ${currentUrl}: ${err.message}`));
      });
    };
    startRequest(url.trim(), maxRedirects);
  });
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
    try {
      const cliRes = await execRunner(provisioned.cliBin, ["--list-devices", "--json"], { timeoutMs: 8000, env: cliEnv });
      cliDevices = cliRes && cliRes.ok !== false ? parseCliDevicesJson(cliRes.stdout || "") : { ...EMPTY_CLI_DEVICES };
    } catch {
      cliDevices = { ...EMPTY_CLI_DEVICES };
    }

    if (!cliDevices.hasVulkanGpu) {
      if (String(backend).trim().toLowerCase() === "vulkan") {
        throw new Error(
          "Vulkan backend requested, but audiocpp_cli --list-devices --json detected 0 usable Vulkan GPU devices at runtime."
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
