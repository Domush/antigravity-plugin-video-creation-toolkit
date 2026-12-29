import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { VALID_WHISPER_MODELS } from "./config.js";
import { detectTtsHardware } from "./tts-hardware.js";
import { isSoftwareAdapterName, parseJsonPayloadFlexible, safeExec } from "./tts-hardware-probes.js";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

const execFileAsync = promisify(execFile);

async function defaultExecRunner(command, args, { timeoutMs = 2500, env = process.env } = {}) {
  try {
    const res = await execFileAsync(command, args, {
      timeout: timeoutMs,
      env,
      windowsHide: true,
      maxBuffer: 1024 * 1024
    });
    return { ok: true, stdout: res.stdout || "", stderr: res.stderr || "", error: null };
  } catch (err) {
    return {
      ok: false,
      stdout: err?.stdout || "",
      stderr: err?.stderr || "",
      error: err?.message || String(err)
    };
  }
}

function normalizeValidModels(validModels) {
  if (validModels === undefined || validModels === null) {
    return VALID_WHISPER_MODELS;
  }
  const entries = validModels instanceof Set ? Array.from(validModels) : Array.isArray(validModels) ? validModels : null;
  if (!entries || entries.length === 0) {
    throw new TypeError("selectBestWhisperModel validModels must be a non-empty Set or array of model names");
  }
  return new Set(entries.map((m) => String(m).trim().toLowerCase()).filter(Boolean));
}

function pickFirstValid(candidates, validSet) {
  for (const candidate of candidates) {
    if (validSet.has(candidate)) return candidate;
  }
  const first = validSet.values().next().value;
  if (first) return first;
  throw new Error("selectBestWhisperModel could not select a model from an empty validModels set");
}

function toFiniteNonNegative(value) {
  const num = Number(value);
  return Number.isFinite(num) && num >= 0 ? num : 0;
}

function roundGb(bytes) {
  return Math.round((bytes / GIB) * 100) / 100;
}

function parseRocmSmiOutput(stdout) {
  const raw = String(stdout || "").trim();
  if (!raw) return { hasRocm: false, vramGb: 0 };

  let maxBytes = 0;
  let foundCard = false;

  const parsed = parseJsonPayloadFlexible(raw);
  if (parsed && typeof parsed === "object") {
    for (const [key, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry !== "object") continue;
      if (/^card\d+/i.test(key) || /gpu/i.test(key)) foundCard = true;
      for (const [field, val] of Object.entries(entry)) {
        const lower = field.toLowerCase();
        if (!lower.includes("total") || lower.includes("used")) continue;
        if (!lower.includes("vram") && !lower.includes("memory")) continue;
        const num = Number.parseFloat(String(val));
        if (!Number.isFinite(num) || num <= 0) continue;
        foundCard = true;
        const bytes = lower.includes("(mb)") || lower.includes("mib") ? num * MIB : num;
        maxBytes = Math.max(maxBytes, bytes);
      }
    }
    if (foundCard) {
      return { hasRocm: true, vramGb: maxBytes > 0 ? roundGb(maxBytes) : 0 };
    }
  }

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/\bVRAM\s+Total\s+Memory\s*\(B\)\s*[:=]\s*(\d+)/i.test(trimmed)) {
      const match = /\bVRAM\s+Total\s+Memory\s*\(B\)\s*[:=]\s*(\d+)/i.exec(trimmed);
      const bytes = Number.parseFloat(match[1]);
      if (Number.isFinite(bytes) && bytes > 0) {
        foundCard = true;
        maxBytes = Math.max(maxBytes, bytes);
      }
      continue;
    }
    const unitMatch = /\b(?:vram|total\s+memory)[^0-9]{0,24}(\d+(?:\.\d+)?)\s*(GiB|GB|MiB|MB|B)\b/i.exec(trimmed);
    if (unitMatch) {
      const amount = Number.parseFloat(unitMatch[1]);
      const unit = unitMatch[2].toLowerCase();
      if (Number.isFinite(amount) && amount > 0) {
        foundCard = true;
        const scale = unit === "gib" || unit === "gb" ? GIB : unit === "mib" || unit === "mb" ? MIB : 1;
        maxBytes = Math.max(maxBytes, amount * scale);
      }
      continue;
    }
    if (/^gpu\[\d+\]/i.test(trimmed)) {
      foundCard = true;
    }
  }

  return { hasRocm: foundCard, vramGb: maxBytes > 0 ? roundGb(maxBytes) : 0 };
}

function hasRealVulkanDevice(stdout) {
  for (const line of String(stdout || "").split(/\r?\n/)) {
    const match = /deviceName\s*=\s*(.+)$/i.exec(line.trim());
    if (match?.[1] && !isSoftwareAdapterName(match[1])) return true;
  }
  return false;
}

/**
 * Select the largest Whisper model the host can run reliably without crawling.
 * Explicit non-"auto" model names are validated against `validModels` and returned directly.
 */
export function selectBestWhisperModel({
  explicitModel = null,
  gpuVramGb = 0,
  hasCuda = false,
  hasMetal = false,
  hasRocm = false,
  hasVulkan = false,
  whisperBackend = "auto",
  whisperCppAvailable = false,
  cpuCores = 1,
  totalRamGb = 0,
  validModels = VALID_WHISPER_MODELS
} = {}) {
  const validSet = normalizeValidModels(validModels);

  if (explicitModel !== null && explicitModel !== undefined) {
    if (typeof explicitModel !== "string") {
      throw new TypeError(`Invalid Whisper model "${String(explicitModel)}". Expected a string.`);
    }
    const normalized = explicitModel.trim().toLowerCase();
    if (normalized && normalized !== "auto") {
      if (!validSet.has(normalized)) {
        throw new TypeError(
          `Invalid Whisper model "${normalized}". Expected one of: ${Array.from(validSet).join(", ")}`
        );
      }
      return normalized;
    }
  }

  const vram = toFiniteNonNegative(gpuVramGb);
  const ram = toFiniteNonNegative(totalRamGb);
  const cores = toFiniteNonNegative(cpuCores);
  const normalizedBackend = typeof whisperBackend === "string" ? whisperBackend.trim().toLowerCase() : "auto";
  const vulkanAccel = Boolean(hasVulkan) && (normalizedBackend === "whisper.cpp" || Boolean(whisperCppAvailable));
  const gpuAccel = Boolean(hasCuda) || Boolean(hasMetal) || Boolean(hasRocm) || vulkanAccel;

  if (gpuAccel && vram >= 10) {
    return pickFirstValid(["large-v3", "turbo", "medium", "small", "base"], validSet);
  }
  if (gpuAccel && vram >= 6) {
    return pickFirstValid(["turbo", "medium", "small", "base"], validSet);
  }
  if (gpuAccel && vram >= 3) {
    return pickFirstValid(["small", "base"], validSet);
  }
  if (Boolean(hasMetal) && !(Number.isFinite(Number(gpuVramGb)) && Number(gpuVramGb) > 0) && ram >= 16) {
    return pickFirstValid(ram >= 32 ? ["large-v3", "turbo", "medium", "small", "base"] : ["medium", "small", "base"], validSet);
  }
  if (cores >= 12 && ram >= 64) {
    return pickFirstValid(["turbo", "medium", "small", "base"], validSet);
  }
  if (cores >= 8 && ram >= 32) {
    return pickFirstValid(["medium", "small", "base"], validSet);
  }
  if (cores >= 6 && ram >= 16) {
    return pickFirstValid(["small", "base"], validSet);
  }
  return pickFirstValid(["base", "small", "tiny"], validSet);
}

/**
 * Probe host CPU, RAM, and GPU capabilities for hardware-aware Whisper model selection.
 * Reuses existing hardware probes and never throws or hangs if GPU binaries are absent.
 */
export async function detectHostWhisperCapabilities({
  platform = process.platform,
  arch = process.arch,
  env = process.env,
  totalMemFn = os.totalmem,
  cpusFn = os.cpus,
  execRunner = defaultExecRunner,
  fileExists,
  readFileFn,
  readdirFn
} = {}) {
  let cpuCores = 1;
  try {
    const cpus = cpusFn();
    if (Array.isArray(cpus) && cpus.length > 0) {
      cpuCores = cpus.length;
    }
  } catch {
    cpuCores = 1;
  }

  let totalRamGb = 0;
  try {
    const ramBytes = Number(totalMemFn());
    if (Number.isFinite(ramBytes) && ramBytes > 0) {
      totalRamGb = Math.round((ramBytes / 1024 ** 3) * 100) / 100;
    }
  } catch {
    totalRamGb = 0;
  }

  let gpuVramGb = 0;
  let hasMetal = false;
  let hasCuda = false;
  let hasRocm = false;
  let hasVulkan = false;
  let gpuNames = [];

  try {
    const hwOpts = { platform, arch, env, totalMemFn, execRunner };
    if (typeof fileExists === "function") hwOpts.fileExists = fileExists;
    if (typeof readFileFn === "function") hwOpts.readFileFn = readFileFn;
    if (typeof readdirFn === "function") hwOpts.readdirFn = readdirFn;
    const hw = await detectTtsHardware(hwOpts);
    gpuVramGb = toFiniteNonNegative(hw?.gpuVramGb);
    hasMetal = Boolean(hw?.metalAvailable);
    hasVulkan = Boolean(hw?.vulkanAvailable);
    if (Number.isFinite(hw?.ramGb) && hw.ramGb > 0) {
      totalRamGb = hw.ramGb;
    }
    gpuNames = Array.isArray(hw?.gpuNames) ? hw.gpuNames : [];
  } catch {
    // Hardware probing is best-effort; CPU fallback keeps selection functional.
  }

  const [nvRes, rocmRes] = await Promise.all([
    safeExec(
      execRunner,
      "nvidia-smi",
      ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"],
      { timeoutMs: 2000, env }
    ),
    safeExec(
      execRunner,
      "rocm-smi",
      ["--showmeminfo", "vram", "--json"],
      { timeoutMs: 3000, env }
    )
  ]);

  if (nvRes.ok && nvRes.stdout.trim()) {
    hasCuda = true;
  }

  if (rocmRes.ok && rocmRes.stdout.trim()) {
    const rocm = parseRocmSmiOutput(rocmRes.stdout);
    if (rocm.hasRocm) {
      hasRocm = true;
      gpuVramGb = Math.max(gpuVramGb, rocm.vramGb);
    }
  } else if (!/\bENOENT\b|not\s+found|is\s+not\s+recognized/i.test(String(rocmRes.error || rocmRes.stderr || ""))) {
    const rocmTextRes = await safeExec(execRunner, "rocm-smi", [], { timeoutMs: 3000, env });
    if (rocmTextRes.ok && rocmTextRes.stdout.trim()) {
      const rocm = parseRocmSmiOutput(rocmTextRes.stdout);
      if (rocm.hasRocm) {
        hasRocm = true;
        gpuVramGb = Math.max(gpuVramGb, rocm.vramGb);
      }
    }
  }

  if (!hasVulkan) {
    const vkRes = await safeExec(execRunner, "vulkaninfo", ["--summary"], { timeoutMs: 3000, env });
    if (vkRes.ok && hasRealVulkanDevice(vkRes.stdout)) {
      hasVulkan = true;
    }
  }

  return {
    gpuVramGb,
    hasCuda,
    hasMetal,
    hasRocm,
    hasVulkan,
    cpuCores,
    totalRamGb,
    gpuNames
  };
}

/**
 * Resolve a configured/requested Whisper model, probing hardware only when set to "auto" or empty.
 */
export async function resolveEffectiveWhisperModel(
  explicitModel = null,
  {
    validModels = VALID_WHISPER_MODELS,
    detectFn = detectHostWhisperCapabilities,
    whisperBackend = "auto",
    whisperCppAvailable = false
  } = {}
) {
  const raw = explicitModel === null || explicitModel === undefined ? "auto" : explicitModel;
  if (typeof raw !== "string") {
    throw new TypeError(`Invalid Whisper model "${String(raw)}". Expected a string.`);
  }
  const normalized = raw.trim().toLowerCase();
  if (normalized && normalized !== "auto") {
    return selectBestWhisperModel({ explicitModel: normalized, validModels });
  }
  const caps = await detectFn();
  return selectBestWhisperModel({
    explicitModel: "auto",
    ...caps,
    whisperBackend,
    whisperCppAvailable,
    validModels
  });
}
