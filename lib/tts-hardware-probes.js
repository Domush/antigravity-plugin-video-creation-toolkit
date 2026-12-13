import path from "node:path";

const MIB = 1024 ** 2;
const SOFTWARE_GPU_RE =
  /(microsoft\s+basic|basic\s+display|basic\s+render|llvmpipe|lavapipe|swiftshader|hyper-v\s+video|virtualbox|vmware\s+svga|\bcpu\b)/i;

export function isSoftwareAdapterName(name) {
  return typeof name === "string" && SOFTWARE_GPU_RE.test(name.trim());
}

export function parseJsonPayloadFlexible(rawText) {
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

export async function safeExec(execRunner, command, args = [], { timeoutMs = 3000, env = process.env } = {}) {
  try {
    const res = await execRunner(command, args, { timeoutMs, env });
    if (!res || res.ok === false) {
      return {
        ok: false,
        stdout: String(res?.stdout || ""),
        stderr: String(res?.stderr || ""),
        error: typeof res?.error === "string" ? res.error : null
      };
    }
    return { ok: true, stdout: String(res.stdout || ""), stderr: String(res.stderr || ""), error: null };
  } catch (err) {
    return {
      ok: false,
      stdout: String(err?.stdout || ""),
      stderr: String(err?.stderr || ""),
      error: err?.message || String(err)
    };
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

export async function probeWindowsHardware({ env, execRunner, fileExists }) {
  const sysRoot = env?.SystemRoot || env?.WINDIR || "C:\\Windows";
  const vulkanDllExists = fileExists(path.win32.join(sysRoot, "System32", "vulkan-1.dll"));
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

export async function probeLinuxHardware({ env, execRunner, fileExists, readFileFn, readdirFn }) {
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
        const memPath = path.posix.join("/sys/class/drm", card, "device", "mem_info_vram_total");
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

export async function probeDarwinHardware({ arch, env, execRunner }) {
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
