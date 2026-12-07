import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { VALID_TTS_BACKENDS, VALID_TTS_QUANTIZATIONS } from "./config.js";

const execFileAsync = promisify(execFile);
const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

export const AUDIOCPP_VERSION = "v0.9.7";
export const AUDIOCPP_RELEASE_BASE_URL = `https://github.com/0xShug0/audio.cpp/releases/download/${AUDIOCPP_VERSION}`;
export const HIGGS_MODEL_ID = "higgs-audio-v3";
export const HIGGS_FAMILY = "higgs_audio_tts";
export const HIGGS_TASK = "clon";
export const HIGGS_GGUF_BASE_URL =
  "https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/Higgs-Audio-v3-TTS-4B-GGUF";

export const MIN_VULKAN_VRAM_GB = 6;
export const BF16_VRAM_GB = 12;
export const MIN_CPU_RAM_GB = 8;
export const BF16_RAM_GB = 16;

export const HIGGS_GGUF_VARIANTS = Object.freeze({
  q8_0: Object.freeze({ quantization: "q8_0", filename: "higgs-audio-v3-tts-4b-q8_0.gguf", approxSizeGb: 5.1, minVramGb: MIN_VULKAN_VRAM_GB, minRamGb: MIN_CPU_RAM_GB }),
  bf16: Object.freeze({ quantization: "bf16", filename: "higgs-audio-v3-tts-4b-bf16.gguf", approxSizeGb: 8.5, minVramGb: BF16_VRAM_GB, minRamGb: BF16_RAM_GB })
});

const SOFTWARE_GPU_RE =
  /(microsoft\s+basic|basic\s+display|basic\s+render|llvmpipe|lavapipe|swiftshader|hyper-v\s+video|virtualbox|vmware\s+svga|\bcpu\b)/i;

const RELEASE_ASSETS = Object.freeze({
  "win32:x64": {
    vulkan: { archiveName: "audio-v0.9.7-bin-windows-x64-vulkan-portable.zip", archiveType: "zip" },
    cpu: { archiveName: "audio-v0.9.7-bin-windows-x64-cpu-portable.zip", archiveType: "zip" }
  },
  "linux:x64": {
    vulkan: { archiveName: "audio-v0.9.7-bin-ubuntu-x64-vulkan-portable.tar.gz", archiveType: "tar.gz" },
    cpu: { archiveName: "audio-v0.9.7-bin-ubuntu-x64-cpu-portable.tar.gz", archiveType: "tar.gz" }
  },
  "darwin:arm64": {
    metal: { archiveName: "audio-v0.9.7-bin-macos-arm64-metal.tar.gz", archiveType: "tar.gz" },
    cpu: { archiveName: "audio-v0.9.7-bin-macos-arm64-metal.tar.gz", archiveType: "tar.gz" }
  },
  "darwin:x64": {
    metal: { archiveName: "audio-v0.9.7-bin-macos-x64-metal.tar.gz", archiveType: "tar.gz" },
    cpu: { archiveName: "audio-v0.9.7-bin-macos-x64-metal.tar.gz", archiveType: "tar.gz" }
  }
});

function round2(n) {
  return Math.round(n * 100) / 100;
}

export function isSoftwareAdapterName(name) {
  return typeof name === "string" && SOFTWARE_GPU_RE.test(name.trim());
}

/**
 * Return Hugging Face download metadata for a Higgs Audio v3 GGUF quantization.
 */
export function getHiggsGgufSpec(quantization) {
  const key = typeof quantization === "string" ? quantization.trim().toLowerCase() : "";
  const spec = HIGGS_GGUF_VARIANTS[key];
  if (!spec) {
    throw new Error(`Unsupported Higgs Audio v3 quantization "${quantization}". Expected "q8_0" or "bf16".`);
  }
  return {
    ...spec,
    url: `${HIGGS_GGUF_BASE_URL}/${spec.filename}`
  };
}

/**
 * Map platform, architecture, and backend to the audio.cpp v0.9.7 release archive.
 */
export function selectReleaseAsset({
  platform = process.platform,
  arch = process.arch,
  backend = "cpu"
} = {}) {
  const pairKey = `${platform}:${arch}`;
  const platformAssets = RELEASE_ASSETS[pairKey];
  if (!platformAssets) {
    throw new Error(
      `Unsupported platform/architecture "${platform}/${arch}" for audio.cpp ${AUDIOCPP_VERSION}. ` +
      `Supported targets: win32/x64, linux/x64, darwin/arm64, darwin/x64.`
    );
  }
  const normalizedBackend = typeof backend === "string" ? backend.trim().toLowerCase() : "";
  const asset = platformAssets[normalizedBackend];
  if (!asset) {
    throw new Error(
      `Backend "${backend}" is not available for ${platform}/${arch}. ` +
      `Supported backends on ${platform}/${arch}: ${Object.keys(platformAssets).join(", ")}.`
    );
  }
  return {
    platform,
    arch,
    backend: normalizedBackend,
    archiveName: asset.archiveName,
    archiveType: asset.archiveType,
    url: `${AUDIOCPP_RELEASE_BASE_URL}/${asset.archiveName}`
  };
}

function parseJsonPayloadFlexible(rawText) {
  if (rawText && typeof rawText === "object") return rawText;
  if (typeof rawText !== "string" || !rawText.trim()) return null;
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const arrStart = trimmed.indexOf("[");
    const objStart = trimmed.indexOf("{");
    const candidates = [arrStart, objStart].filter((idx) => idx >= 0).sort((a, b) => a - b);
    for (const idx of candidates) {
      try {
        return JSON.parse(trimmed.slice(idx));
      } catch {
        // Continue trying JSON slice candidates
      }
    }
    return null;
  }
}

function extractDeviceMemoryBytes(dev) {
  const byteFields = [dev.memoryTotalBytes, dev.memory_total_bytes, dev.memory_total, dev.vram_bytes, dev.total_vram, dev.vramBytes];
  for (const val of byteFields) {
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) return num;
  }
  const mbFields = [dev.memory_total_mb, dev.vram_mb, dev.memoryMB];
  for (const val of mbFields) {
    const num = Number(val);
    if (Number.isFinite(num) && num > 0) return num * MIB;
  }
  return 0;
}

/**
 * Parse output from `audiocpp_cli --list-devices --json` to verify runtime Vulkan/Metal GPU availability.
 */
export function parseCliDevicesJson(rawText) {
  const parsed = parseJsonPayloadFlexible(rawText);
  if (!parsed) {
    return { parsed: false, devices: [], hasVulkanGpu: false, hasMetalGpu: false, maxGpuVramBytes: 0, backends: [] };
  }
  const rawList = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.devices) ? parsed.devices : Array.isArray(parsed.backends) ? parsed.backends : [];

  const devices = rawList.filter((item) => item && typeof item === "object").map((dev, idx) => {
    const name = String(dev.name || dev.description || dev.device || dev.id || `device-${idx}`).trim();
    const backend = String(dev.backend || dev.api || dev.type || "").trim().toLowerCase();
    const devType = String(dev.type || dev.device_type || "").trim().toLowerCase();
    const isSoftware =
      isSoftwareAdapterName(name) || devType === "cpu" || backend === "cpu" || Boolean(dev.is_software || dev.software);
    const isVulkan = backend.includes("vulkan") || name.toLowerCase().includes("vulkan");
    const isMetal = backend.includes("metal") || name.toLowerCase().includes("metal");
    const isGpu = !isSoftware && (devType.includes("gpu") || isVulkan || isMetal || dev.is_gpu === true);
    return {
      index: Number.isInteger(dev.index) ? dev.index : idx,
      name,
      backend: backend || (isVulkan ? "vulkan" : isMetal ? "metal" : "cpu"),
      type: devType || (isGpu ? "gpu" : "cpu"),
      memoryTotalBytes: extractDeviceMemoryBytes(dev),
      isGpu,
      isSoftware
    };
  });

  const hasVulkanGpu = devices.some((d) => d.isGpu && (d.backend.includes("vulkan") || d.name.toLowerCase().includes("vulkan")));
  const hasMetalGpu = devices.some((d) => d.isGpu && (d.backend.includes("metal") || d.name.toLowerCase().includes("metal")));
  const maxGpuVramBytes = devices.reduce((max, d) => (d.isGpu && d.memoryTotalBytes > max ? d.memoryTotalBytes : max), 0);
  const backends = [...new Set(devices.map((d) => d.backend).filter(Boolean))];
  return { parsed: true, devices, hasVulkanGpu, hasMetalGpu, maxGpuVramBytes, backends };
}

function selectCpuTier(ramGb, requestedQuant, backend) {
  if (!Number.isFinite(ramGb) || ramGb < MIN_CPU_RAM_GB) {
    throw new Error(
      `Insufficient system RAM (${round2(ramGb)} GB) for Higgs Audio v3 on ${backend} backend. ` +
      `At least ${MIN_CPU_RAM_GB} GB RAM is required for q8_0 (~5.10 GB) and ${BF16_RAM_GB} GB RAM for bf16 (~8.50 GB).`
    );
  }
  if (requestedQuant === "bf16" || requestedQuant === "q8_0") {
    return requestedQuant;
  }
  return ramGb >= BF16_RAM_GB ? "bf16" : "q8_0";
}

/**
 * Pure backend and tiered GGUF quantization selector from hardware telemetry and user overrides.
 */
export function selectBackendAndQuantization({
  platform = process.platform,
  arch = process.arch,
  ramBytes,
  gpuVramBytes = 0,
  vulkanAvailable = false,
  metalAvailable = false,
  ttsBackend = "auto",
  ttsQuantization = "auto",
  cliDevices = null
} = {}) {
  const pairKey = `${platform}:${arch}`;
  if (!RELEASE_ASSETS[pairKey]) {
    throw new Error(
      `Unsupported platform/architecture "${platform}/${arch}" for audio.cpp ${AUDIOCPP_VERSION}. ` +
      `Supported targets: win32/x64, linux/x64, darwin/arm64, darwin/x64.`
    );
  }

  const reqBackend = typeof ttsBackend === "string" ? ttsBackend.trim().toLowerCase() : "";
  if (!VALID_TTS_BACKENDS.has(reqBackend)) {
    throw new Error(`Invalid ttsBackend "${ttsBackend}". Expected one of: auto, vulkan, cpu, metal.`);
  }
  const reqQuant = typeof ttsQuantization === "string" ? ttsQuantization.trim().toLowerCase() : "";
  if (!VALID_TTS_QUANTIZATIONS.has(reqQuant)) {
    throw new Error(`Invalid ttsQuantization "${ttsQuantization}". Expected one of: auto, q8_0, bf16.`);
  }
  if (typeof ramBytes !== "number" || !Number.isFinite(ramBytes) || ramBytes <= 0) {
    throw new Error(`Invalid system memory byte count (${ramBytes}); expected a positive number.`);
  }

  const effectiveVulkan = cliDevices?.parsed ? Boolean(cliDevices.hasVulkanGpu) : Boolean(vulkanAvailable);
  const effectiveMetal = cliDevices?.parsed ? Boolean(cliDevices.hasMetalGpu) : Boolean(metalAvailable);
  const effectiveVramBytes = Math.max(
    Number.isFinite(gpuVramBytes) && gpuVramBytes > 0 ? gpuVramBytes : 0,
    cliDevices?.parsed && Number.isFinite(cliDevices.maxGpuVramBytes) ? cliDevices.maxGpuVramBytes : 0
  );

  const ramGb = ramBytes / GIB;
  const gpuVramGb = effectiveVramBytes / GIB;

  let backend;
  let quantization;
  let reason;

  if (platform === "darwin") {
    if (reqBackend === "vulkan") throw new Error(`Backend "vulkan" is not supported on macOS (${arch}). Use "metal", "cpu", or "auto".`);
    if (reqBackend === "metal" && !effectiveMetal) throw new Error("Metal backend requested on macOS, but no Metal-capable GPU was detected.");
    backend = reqBackend === "cpu" ? "cpu" : reqBackend === "metal" ? "metal" : (effectiveMetal ? "metal" : "cpu");
    quantization = selectCpuTier(ramGb, reqQuant, backend);
    reason = backend === "metal"
      ? `macOS unified memory ${round2(ramGb)} GB with Metal GPU -> ${quantization}`
      : `macOS CPU fallback (${round2(ramGb)} GB RAM) -> ${quantization}`;
  } else {
    if (reqBackend === "metal") throw new Error(`Backend "metal" is only supported on macOS, not ${platform}/${arch}.`);
    if (reqBackend === "vulkan") {
      if (!effectiveVulkan) throw new Error(`Vulkan backend requested on ${platform}/${arch}, but no Vulkan GPU was detected.`);
      if (gpuVramGb < MIN_VULKAN_VRAM_GB) {
        throw new Error(`Vulkan backend requested, but detected GPU VRAM (${round2(gpuVramGb)} GB) is below the ${MIN_VULKAN_VRAM_GB} GB minimum for Higgs Audio v3. Use "cpu" or "auto".`);
      }
      backend = "vulkan";
      quantization = reqQuant === "auto" ? (gpuVramGb >= BF16_VRAM_GB ? "bf16" : "q8_0") : reqQuant;
      reason = `Vulkan GPU override (${round2(gpuVramGb)} GB VRAM) -> ${quantization}`;
    } else if (reqBackend === "cpu") {
      backend = "cpu";
      quantization = selectCpuTier(ramGb, reqQuant, "cpu");
      reason = `CPU override (${round2(ramGb)} GB RAM) -> ${quantization}`;
    } else if (effectiveVulkan && gpuVramGb >= MIN_VULKAN_VRAM_GB) {
      backend = "vulkan";
      quantization = reqQuant === "auto" ? (gpuVramGb >= BF16_VRAM_GB ? "bf16" : "q8_0") : reqQuant;
      reason = `Vulkan GPU detected (${round2(gpuVramGb)} GB VRAM) -> ${quantization}`;
    } else {
      backend = "cpu";
      quantization = selectCpuTier(ramGb, reqQuant, "cpu");
      reason = effectiveVulkan
        ? `Vulkan GPU VRAM (${round2(gpuVramGb)} GB) < ${MIN_VULKAN_VRAM_GB} GB -> CPU fallback (${round2(ramGb)} GB RAM) -> ${quantization}`
        : `No Vulkan GPU detected -> CPU fallback (${round2(ramGb)} GB RAM) -> ${quantization}`;
    }
  }

  return {
    platform,
    arch,
    backend,
    quantization,
    reason,
    ramBytes,
    ramGb: round2(ramGb),
    gpuVramBytes: effectiveVramBytes,
    gpuVramGb: round2(gpuVramGb),
    gguf: getHiggsGgufSpec(quantization),
    asset: selectReleaseAsset({ platform, arch, backend })
  };
}

async function defaultExecRunner(command, args = [], { timeoutMs = 3000, env = process.env } = {}) {
  const { stdout, stderr } = await execFileAsync(command, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 512 * 1024, env });
  return { ok: true, stdout: String(stdout || ""), stderr: String(stderr || "") };
}

/**
 * Build child-process environment variables so sibling shared libraries resolve cleanly.
 */
export function buildLibraryEnv(libDirs = [], baseEnv = process.env, platform = process.platform) {
  const dirs = (Array.isArray(libDirs) ? libDirs : []).filter((d) => typeof d === "string" && d.trim());
  if (dirs.length === 0) return { ...baseEnv };
  const nextEnv = { ...baseEnv };
  const envKey = platform === "win32" ? "PATH" : platform === "darwin" ? "DYLD_LIBRARY_PATH" : "LD_LIBRARY_PATH";
  const sep = platform === "win32" ? ";" : ":";
  const rawExisting = nextEnv[envKey] ?? (platform === "win32" ? nextEnv.Path : undefined);
  const existing = rawExisting ? String(rawExisting).split(sep).filter(Boolean) : [];
  const existingSet = new Set(existing);
  const missing = dirs.filter((d) => !existingSet.has(d));
  if (missing.length > 0) nextEnv[envKey] = [...missing, ...existing].join(sep);
  return nextEnv;
}

async function safeExec(execRunner, command, args = [], { timeoutMs = 3000, env = process.env } = {}) {
  try {
    const res = await execRunner(command, args, { timeoutMs, env });
    if (!res || res.ok === false) return { ok: false, stdout: String(res?.stdout || ""), stderr: String(res?.stderr || "") };
    return { ok: true, stdout: String(res.stdout || ""), stderr: String(res.stderr || "") };
  } catch {
    return { ok: false, stdout: "", stderr: "" };
  }
}

function parseNvidiaSmiOutput(stdout) {
  let maxBytes = 0;
  const names = [];
  for (const line of String(stdout || "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
    const [rawName, rawMib] = line.split(",").map((s) => s.trim());
    if (rawName && !isSoftwareAdapterName(rawName)) names.push(rawName);
    const mib = Number.parseFloat(rawMib);
    if (Number.isFinite(mib) && mib > 0) maxBytes = Math.max(maxBytes, Math.round(mib * MIB));
  }
  return { maxBytes, names };
}

function hasRealVulkanSummaryDevice(stdout) {
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const match = /deviceName\s*=\s*(.+)$/i.exec(line.trim());
    if (match?.[1] && !isSoftwareAdapterName(match[1])) return true;
  }
  return false;
}

async function queryGpuTools(execRunner, env = process.env) {
  const [nvRes, vkRes] = await Promise.all([
    safeExec(execRunner, "nvidia-smi", ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], { timeoutMs: 2500, env }),
    safeExec(execRunner, "vulkaninfo", ["--summary"], { timeoutMs: 2500, env })
  ]);
  const nv = nvRes.ok ? parseNvidiaSmiOutput(nvRes.stdout) : { maxBytes: 0, names: [] };
  return {
    nvMaxBytes: nv.maxBytes,
    nvNames: nv.names,
    vkSummaryReal: vkRes.ok && hasRealVulkanSummaryDevice(vkRes.stdout)
  };
}

async function probeWindowsHardware({ env, execRunner, fileExists }) {
  const sysRoot = env?.SystemRoot || env?.WINDIR || "C:\\Windows";
  const vulkanDllExists = fileExists(path.join(sysRoot, "System32", "vulkan-1.dll"));
  const psScript = [
    "$ErrorActionPreference='SilentlyContinue'; $items=@()",
    "$reg='HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*'",
    "Get-ItemProperty -Path $reg | ForEach-Object { if ($_.DriverDesc -or $_.'HardwareInformation.qwMemorySize') { $items += [pscustomobject]@{ name=$_.DriverDesc; vram=[int64]($_.'HardwareInformation.qwMemorySize') } } }",
    "if ($items.Count -eq 0) { Get-CimInstance Win32_VideoController | ForEach-Object { $items += [pscustomobject]@{ name=$_.Name; vram=[int64]($_.AdapterRAM) } } }",
    "$items | ConvertTo-Json -Compress"
  ].join("; ");

  const [psRes, tools] = await Promise.all([
    safeExec(execRunner, "powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", psScript], { timeoutMs: 4000, env }),
    queryGpuTools(execRunner, env)
  ]);

  const gpuNames = [];
  let maxVram = tools.nvMaxBytes;
  if (psRes.ok && psRes.stdout.trim()) {
    const parsed = parseJsonPayloadFlexible(psRes.stdout);
    for (const item of Array.isArray(parsed) ? parsed : parsed ? [parsed] : []) {
      const name = typeof item?.name === "string" ? item.name.trim() : "";
      if (isSoftwareAdapterName(name)) continue;
      if (name) gpuNames.push(name);
      const vram = Number(item?.vram);
      if (Number.isFinite(vram) && vram > 0) maxVram = Math.max(maxVram, vram);
    }
  }
  for (const n of tools.nvNames) if (!gpuNames.includes(n)) gpuNames.push(n);
  return {
    gpuVramBytes: maxVram,
    gpuNames,
    vulkanAvailable: Boolean(tools.vkSummaryReal || (vulkanDllExists && (gpuNames.length > 0 || maxVram > 0))),
    metalAvailable: false
  };
}

async function probeLinuxHardware({ env, execRunner, fileExists, readFileFn, readdirFn }) {
  const vulkanLibExists = [
    "/usr/lib/x86_64-linux-gnu/libvulkan.so.1",
    "/usr/lib/libvulkan.so.1",
    "/usr/lib64/libvulkan.so.1",
    "/lib/x86_64-linux-gnu/libvulkan.so.1"
  ].some((p) => fileExists(p));

  let maxVram = 0;
  try {
    if (fileExists("/sys/class/drm")) {
      for (const card of readdirFn("/sys/class/drm").filter((d) => /^card\d+$/.test(d))) {
        const memPath = path.join("/sys/class/drm", card, "device", "mem_info_vram_total");
        if (fileExists(memPath)) {
          const val = Number.parseInt(String(readFileFn(memPath, "utf8")).trim(), 10);
          if (Number.isFinite(val) && val > 0) maxVram = Math.max(maxVram, val);
        }
      }
    }
  } catch {
    // Ignore restricted sysfs entries
  }

  const tools = await queryGpuTools(execRunner, env);
  maxVram = Math.max(maxVram, tools.nvMaxBytes);
  return {
    gpuVramBytes: maxVram,
    gpuNames: tools.nvNames,
    vulkanAvailable: Boolean(tools.vkSummaryReal || (vulkanLibExists && (maxVram > 0 || tools.nvNames.length > 0))),
    metalAvailable: false
  };
}

async function probeDarwinHardware({ arch, env, execRunner }) {
  const spRes = await safeExec(execRunner, "system_profiler", ["SPDisplaysDataType", "-json"], { timeoutMs: 3500, env });
  let metalAvailable = arch === "arm64";
  const gpuNames = [];
  if (spRes.ok && spRes.stdout.trim()) {
    const parsed = parseJsonPayloadFlexible(spRes.stdout);
    const displays = Array.isArray(parsed?.SPDisplaysDataType) ? parsed.SPDisplaysDataType : [];
    for (const d of displays) {
      const name = d?.sppci_model || d?._name;
      if (typeof name === "string" && name.trim()) gpuNames.push(name.trim());
      const metalSupport = String(d?.spdisplays_mtlgpufamilysupported || d?.spdisplays_metal || "").toLowerCase();
      if (metalSupport && !metalSupport.includes("not supported") && !metalSupport.includes("no")) {
        metalAvailable = true;
      }
    }
  }
  return { gpuVramBytes: 0, gpuNames, vulkanAvailable: false, metalAvailable };
}

/**
 * Probe local hardware (RAM, GPU/VRAM, Vulkan/Metal availability) and optional audiocpp_cli devices.
 */
export async function detectTtsHardware({
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  totalMemFn = os.totalmem,
  execRunner = defaultExecRunner,
  fileExists = fs.existsSync,
  readFileFn = fs.readFileSync,
  readdirFn = fs.readdirSync,
  cliBinPath = null,
  libDirs = [],
  cliDevices = null
} = {}) {
  const ramBytes = Number(totalMemFn());
  let hw = { gpuVramBytes: 0, gpuNames: [], vulkanAvailable: false, metalAvailable: false };

  if (platform === "win32") {
    hw = await probeWindowsHardware({ env, execRunner, fileExists });
  } else if (platform === "linux") {
    hw = await probeLinuxHardware({ env, execRunner, fileExists, readFileFn, readdirFn });
  } else if (platform === "darwin") {
    hw = await probeDarwinHardware({ arch, env, execRunner });
  }

  let parsedCliDevices = cliDevices;
  if (!parsedCliDevices && cliBinPath && fileExists(cliBinPath)) {
    const cliEnv = buildLibraryEnv(libDirs, env, platform);
    const cliRes = await safeExec(execRunner, cliBinPath, ["--list-devices", "--json"], { timeoutMs: 4000, env: cliEnv });
    if (cliRes.ok && cliRes.stdout.trim()) {
      parsedCliDevices = parseCliDevicesJson(cliRes.stdout);
    }
  }

  return {
    platform,
    arch,
    ramBytes,
    ramGb: round2(ramBytes / GIB),
    gpuVramBytes: hw.gpuVramBytes,
    gpuVramGb: round2(hw.gpuVramBytes / GIB),
    gpuNames: hw.gpuNames,
    vulkanAvailable: hw.vulkanAvailable,
    metalAvailable: hw.metalAvailable,
    cliDevices: parsedCliDevices || null
  };
}
