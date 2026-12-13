import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  AUDIOCPP_RELEASE_BASE_URL,
  HIGGS_GGUF_BASE_URL,
  buildLibraryEnv,
  detectTtsHardware,
  getHiggsGgufSpec,
  parseCliDevicesJson,
  selectBackendAndQuantization,
  selectReleaseAsset
} from "../lib/tts-hardware.js";
import {
  downloadFileAtomic,
  ensureAudioCppInstalled,
  ensureHiggsModelInstalled,
  getAudioCppInstallDir,
  probeAudioCppInstallation
} from "../lib/tts-installer.js";

const GIB = 1024 ** 3;

test("selectReleaseAsset - maps win32/linux/darwin targets and rejects unsupported targets/backends", () => {
  const cases = [
    ["win32", "x64", "vulkan", "audio-v0.9.7-bin-windows-x64-vulkan-portable.zip", "zip"],
    ["win32", "x64", "cpu", "audio-v0.9.7-bin-windows-x64-cpu-portable.zip", "zip"],
    ["linux", "x64", "vulkan", "audio-v0.9.7-bin-ubuntu-x64-vulkan-portable.tar.gz", "tar.gz"],
    ["linux", "x64", "cpu", "audio-v0.9.7-bin-ubuntu-x64-cpu-portable.tar.gz", "tar.gz"],
    ["darwin", "arm64", "metal", "audio-v0.9.7-bin-macos-arm64-metal.tar.gz", "tar.gz"],
    ["darwin", "arm64", "cpu", "audio-v0.9.7-bin-macos-arm64-metal.tar.gz", "tar.gz"],
    ["darwin", "x64", "metal", "audio-v0.9.7-bin-macos-x64-metal.tar.gz", "tar.gz"],
    ["darwin", "x64", "cpu", "audio-v0.9.7-bin-macos-x64-metal.tar.gz", "tar.gz"]
  ];
  for (const [platform, arch, backend, archiveName, archiveType] of cases) {
    const asset = selectReleaseAsset({ platform, arch, backend });
    assert.equal(asset.platform, platform);
    assert.equal(asset.arch, arch);
    assert.equal(asset.backend, backend);
    assert.equal(asset.archiveName, archiveName);
    assert.equal(asset.archiveType, archiveType);
    assert.equal(asset.url, `${AUDIOCPP_RELEASE_BASE_URL}/${archiveName}`);
  }

  assert.throws(
    () => selectReleaseAsset({ platform: "win32", arch: "arm64", backend: "cpu" }),
    /Unsupported platform\/architecture "win32\/arm64"/
  );
  assert.throws(
    () => selectReleaseAsset({ platform: "linux", arch: "arm64", backend: "cpu" }),
    /Unsupported platform\/architecture "linux\/arm64"/
  );
  assert.throws(
    () => selectReleaseAsset({ platform: "freebsd", arch: "x64", backend: "cpu" }),
    /Unsupported platform\/architecture "freebsd\/x64"/
  );
  assert.throws(
    () => selectReleaseAsset({ platform: "linux", arch: "x64", backend: "metal" }),
    /Backend "metal" is not available for linux\/x64/
  );
  assert.throws(
    () => selectReleaseAsset({ platform: "darwin", arch: "arm64", backend: "vulkan" }),
    /Backend "vulkan" is not available for darwin\/arm64/
  );
  assert.throws(
    () => selectReleaseAsset({ platform: "win32", arch: "x64", backend: "cuda" }),
    /Backend "cuda" is not available for win32\/x64/
  );
});

test("selectBackendAndQuantization - Vulkan/Metal/CPU VRAM & RAM boundary matrix and conflict errors", () => {
  // Vulkan VRAM boundaries (win32 & linux)
  const vk12 = selectBackendAndQuantization({
    platform: "win32", arch: "x64", ramBytes: 32 * GIB, gpuVramBytes: 12 * GIB, vulkanAvailable: true
  });
  assert.equal(vk12.backend, "vulkan");
  assert.equal(vk12.quantization, "bf16");
  assert.equal(vk12.gguf.url, `${HIGGS_GGUF_BASE_URL}/higgs-audio-v3-tts-4b-bf16.gguf`);

  const vk119 = selectBackendAndQuantization({
    platform: "linux", arch: "x64", ramBytes: 32 * GIB, gpuVramBytes: 11.9 * GIB, vulkanAvailable: true
  });
  assert.equal(vk119.backend, "vulkan");
  assert.equal(vk119.quantization, "q8_0");

  const vk6 = selectBackendAndQuantization({
    platform: "win32", arch: "x64", ramBytes: 32 * GIB, gpuVramBytes: 6 * GIB, vulkanAvailable: true
  });
  assert.equal(vk6.backend, "vulkan");
  assert.equal(vk6.quantization, "q8_0");

  const vk59 = selectBackendAndQuantization({
    platform: "win32", arch: "x64", ramBytes: 32 * GIB, gpuVramBytes: 5.9 * GIB, vulkanAvailable: true
  });
  assert.equal(vk59.backend, "cpu");
  assert.equal(vk59.quantization, "bf16");

  const vk59LowRam = selectBackendAndQuantization({
    platform: "linux", arch: "x64", ramBytes: 12 * GIB, gpuVramBytes: 5.9 * GIB, vulkanAvailable: true
  });
  assert.equal(vk59LowRam.backend, "cpu");
  assert.equal(vk59LowRam.quantization, "q8_0");

  // Metal unified RAM boundaries (darwin/arm64 & darwin/x64)
  const metal16 = selectBackendAndQuantization({
    platform: "darwin", arch: "arm64", ramBytes: 16 * GIB, metalAvailable: true
  });
  assert.equal(metal16.backend, "metal");
  assert.equal(metal16.quantization, "bf16");

  const metal8 = selectBackendAndQuantization({
    platform: "darwin", arch: "x64", ramBytes: 8 * GIB, metalAvailable: true
  });
  assert.equal(metal8.backend, "metal");
  assert.equal(metal8.quantization, "q8_0");

  assert.throws(
    () => selectBackendAndQuantization({ platform: "darwin", arch: "arm64", ramBytes: 7.9 * GIB, metalAvailable: true }),
    /Insufficient system RAM/
  );

  // CPU RAM boundaries
  const cpu16 = selectBackendAndQuantization({
    platform: "linux", arch: "x64", ramBytes: 16 * GIB, vulkanAvailable: false
  });
  assert.equal(cpu16.backend, "cpu");
  assert.equal(cpu16.quantization, "bf16");

  const cpu8 = selectBackendAndQuantization({
    platform: "win32", arch: "x64", ramBytes: 8 * GIB, vulkanAvailable: false
  });
  assert.equal(cpu8.backend, "cpu");
  assert.equal(cpu8.quantization, "q8_0");

  assert.throws(
    () => selectBackendAndQuantization({ platform: "win32", arch: "x64", ramBytes: 7.9 * GIB, vulkanAvailable: false }),
    /Insufficient system RAM/
  );

  // Explicit overrides
  const forcedCpu = selectBackendAndQuantization({
    platform: "win32", arch: "x64", ramBytes: 16 * GIB, gpuVramBytes: 24 * GIB, vulkanAvailable: true,
    ttsBackend: "cpu", ttsQuantization: "q8_0"
  });
  assert.equal(forcedCpu.backend, "cpu");
  assert.equal(forcedCpu.quantization, "q8_0");

  const forcedBf16 = selectBackendAndQuantization({
    platform: "linux", arch: "x64", ramBytes: 8 * GIB, gpuVramBytes: 8 * GIB, vulkanAvailable: true,
    ttsBackend: "vulkan", ttsQuantization: "bf16"
  });
  assert.equal(forcedBf16.backend, "vulkan");
  assert.equal(forcedBf16.quantization, "bf16");

  // Conflict and validation errors
  assert.throws(
    () => selectBackendAndQuantization({ platform: "win32", arch: "x64", ramBytes: 16 * GIB, vulkanAvailable: false, ttsBackend: "vulkan" }),
    /no Vulkan GPU was detected/
  );
  assert.throws(
    () => selectBackendAndQuantization({ platform: "win32", arch: "x64", ramBytes: 16 * GIB, gpuVramBytes: 4 * GIB, vulkanAvailable: true, ttsBackend: "vulkan" }),
    /below the 6 GB minimum/
  );
  assert.throws(
    () => selectBackendAndQuantization({ platform: "darwin", arch: "arm64", ramBytes: 16 * GIB, metalAvailable: true, ttsBackend: "vulkan" }),
    /Backend "vulkan" is not supported on macOS/
  );
  assert.throws(
    () => selectBackendAndQuantization({ platform: "linux", arch: "x64", ramBytes: 16 * GIB, ttsBackend: "metal" }),
    /Backend "metal" is only supported on macOS/
  );
  assert.throws(
    () => selectBackendAndQuantization({ platform: "darwin", arch: "x64", ramBytes: 16 * GIB, metalAvailable: false, ttsBackend: "metal" }),
    /no Metal-capable GPU was detected/
  );
  assert.throws(
    () => selectBackendAndQuantization({ platform: "win32", arch: "x64", ramBytes: 16 * GIB, ttsBackend: "cuda" }),
    /Invalid ttsBackend/
  );
  assert.throws(
    () => selectBackendAndQuantization({ platform: "win32", arch: "x64", ramBytes: 16 * GIB, ttsQuantization: "q4_0" }),
    /Invalid ttsQuantization/
  );
  assert.throws(
    () => selectBackendAndQuantization({ platform: "win32", arch: "x64", ramBytes: 0 }),
    /Invalid system memory byte count/
  );
  assert.throws(() => getHiggsGgufSpec("q4_k_m"), /Unsupported Higgs Audio v3 quantization/);
});

test("parseCliDevicesJson & buildLibraryEnv - GPU filtering and idempotent platform env construction", () => {
  const vkOutput = [
    "vkCreateInstance warning: optional layer missing",
    JSON.stringify({
      devices: [
        { index: 0, name: "Microsoft Basic Render Driver", backend: "vulkan", type: "gpu", memory_total_mb: 512 },
        { index: 1, name: "llvmpipe (LLVM 17.0)", backend: "vulkan", type: "cpu", memory_total_mb: 16384 },
        { index: 2, name: "NVIDIA GeForce RTX 4080", backend: "vulkan", type: "gpu", memory_total_mb: 16384 }
      ]
    })
  ].join("\n");
  const parsedVk = parseCliDevicesJson(vkOutput);
  assert.equal(parsedVk.parsed, true);
  assert.equal(parsedVk.hasVulkanGpu, true);
  assert.equal(parsedVk.hasMetalGpu, false);
  assert.equal(parsedVk.maxGpuVramBytes, 16384 * 1024 * 1024);
  assert.equal(parsedVk.devices[0].isSoftware, true);
  assert.equal(parsedVk.devices[0].isGpu, false);
  assert.equal(parsedVk.devices[2].isGpu, true);

  const parsedSwOnly = parseCliDevicesJson(JSON.stringify([{ name: "SwiftShader", backend: "vulkan", type: "gpu", memoryTotalBytes: 2 * GIB }]));
  assert.equal(parsedSwOnly.parsed, true);
  assert.equal(parsedSwOnly.hasVulkanGpu, false);
  assert.equal(parsedSwOnly.maxGpuVramBytes, 0);

  const parsedMetal = parseCliDevicesJson(JSON.stringify({ devices: [{ name: "Apple M3 Max", backend: "metal", type: "gpu", memoryTotalBytes: 32 * GIB }] }));
  assert.equal(parsedMetal.hasMetalGpu, true);
  assert.equal(parsedMetal.hasVulkanGpu, false);

  assert.equal(parseCliDevicesJson("not-json").parsed, false);
  assert.equal(parseCliDevicesJson("").parsed, false);

  // buildLibraryEnv separator & idempotent prepending
  const winOnce = buildLibraryEnv(["C:\\vk\\bin", "C:\\extra\\lib"], { PATH: "C:\\Windows\\System32" }, "win32");
  assert.equal(winOnce.PATH, "C:\\vk\\bin;C:\\extra\\lib;C:\\Windows\\System32");
  const winTwice = buildLibraryEnv(["C:\\vk\\bin", "C:\\extra\\lib"], winOnce, "win32");
  assert.equal(winTwice.PATH, winOnce.PATH);

  const linuxEnv = buildLibraryEnv(["/opt/audiocpp/lib"], { LD_LIBRARY_PATH: "/usr/lib" }, "linux");
  assert.equal(linuxEnv.LD_LIBRARY_PATH, "/opt/audiocpp/lib:/usr/lib");
  const linuxIdem = buildLibraryEnv(["/opt/audiocpp/lib"], linuxEnv, "linux");
  assert.equal(linuxIdem.LD_LIBRARY_PATH, "/opt/audiocpp/lib:/usr/lib");

  const macEnv = buildLibraryEnv(["/opt/mac/lib"], { DYLD_LIBRARY_PATH: "/usr/local/lib" }, "darwin");
  assert.equal(macEnv.DYLD_LIBRARY_PATH, "/opt/mac/lib:/usr/local/lib");
});

test("tts-installer - probeAudioCppInstallation reports multi-backend without shadowing and ensureAudioCppInstalled falls back Vulkan -> CPU", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-tts-install-"));
  const binDir = path.join(tmpRoot, "engines");
  const cacheDir = path.join(tmpRoot, "models");

  try {
    // 1. probeAudioCppInstallation multi-backend reporting (both vulkan & cpu present)
    const vkDir = getAudioCppInstallDir(binDir, "linux", "vulkan");
    const cpuDir = getAudioCppInstallDir(binDir, "linux", "cpu");
    fs.mkdirSync(path.join(vkDir, "bin"), { recursive: true });
    fs.mkdirSync(path.join(cpuDir, "bin"), { recursive: true });
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(vkDir, "bin", "audiocpp_server"), "bin", "utf8");
    fs.writeFileSync(path.join(vkDir, "bin", "audiocpp_cli"), "bin", "utf8");
    fs.writeFileSync(path.join(cpuDir, "bin", "audiocpp_server"), "bin", "utf8");
    fs.writeFileSync(path.join(cpuDir, "bin", "audiocpp_cli"), "bin", "utf8");
    fs.writeFileSync(path.join(cacheDir, "higgs-audio-v3-tts-4b-q8_0.gguf"), "q8", "utf8");
    fs.writeFileSync(path.join(cacheDir, "higgs-audio-v3-tts-4b-bf16.gguf"), "bf16", "utf8");

    const probe = probeAudioCppInstallation({ ttsBinDir: binDir, ttsCacheDir: cacheDir }, {}, { platform: "linux" });
    assert.equal(probe.binariesFound, true);
    assert.equal(probe.installedBackend, "vulkan");
    assert.deepEqual(probe.installedBackends, ["vulkan", "cpu"]);
    assert.equal(probe.installsByBackend.vulkan.serverBin, path.join(vkDir, "bin", "audiocpp_server"));
    assert.equal(probe.installsByBackend.cpu.serverBin, path.join(cpuDir, "bin", "audiocpp_server"));
    assert.deepEqual(probe.installedQuantizations, ["q8_0", "bf16"]);

    // 2. ensureAudioCppInstalled: Vulkan -> CPU fallback removes unusable <platform>-vulkan dir when CLI reports 0 Vulkan GPUs
    const freshBinDir = path.join(tmpRoot, "fresh-engines");
    const downloadUrls = [];
    const mockDownloader = async (url, destPath) => {
      downloadUrls.push(url);
      fs.mkdirSync(path.dirname(destPath), { recursive: true });
      fs.writeFileSync(destPath, "archive-bytes", "utf8");
      return { path: destPath, bytesWritten: 13, expectedBytes: 13 };
    };
    const mockExtractor = async (archivePath, stageDir) => {
      fs.mkdirSync(stageDir, { recursive: true });
      fs.writeFileSync(path.join(stageDir, "audiocpp_server"), "server", "utf8");
      fs.writeFileSync(path.join(stageDir, "audiocpp_cli"), "cli", "utf8");
      fs.writeFileSync(path.join(stageDir, "libggml.so"), "so", "utf8");
    };
    const hwWithVulkan = {
      platform: "linux", arch: "x64", ramBytes: 32 * GIB, gpuVramBytes: 12 * GIB,
      vulkanAvailable: true, metalAvailable: false, cliDevices: null
    };

    const fallbackRes = await ensureAudioCppInstalled({
      backend: "auto",
      platform: "linux",
      arch: "x64",
      binDir: freshBinDir,
      hardware: hwWithVulkan,
      env: {},
      downloader: mockDownloader,
      extractor: mockExtractor,
      execRunner: async () => ({
        ok: true,
        stdout: JSON.stringify({ devices: [{ name: "llvmpipe", backend: "vulkan", type: "cpu" }] }),
        stderr: ""
      })
    });

    assert.equal(fallbackRes.backend, "cpu");
    assert.equal(fallbackRes.fallbackFromVulkan, true);
    assert.equal(downloadUrls.length, 2);
    assert.match(downloadUrls[0], /vulkan-portable/);
    assert.match(downloadUrls[1], /cpu-portable/);
    assert.equal(fs.existsSync(getAudioCppInstallDir(freshBinDir, "linux", "vulkan")), false);
    assert.equal(fs.existsSync(getAudioCppInstallDir(freshBinDir, "linux", "cpu")), true);

    // 3. Explicit backend: "vulkan" fails fast instead of falling back when CLI detects 0 Vulkan GPUs
    const explicitFailBinDir = path.join(tmpRoot, "explicit-vk-engines");
    await assert.rejects(
      () => ensureAudioCppInstalled({
        backend: "vulkan",
        platform: "linux",
        arch: "x64",
        binDir: explicitFailBinDir,
        hardware: hwWithVulkan,
        env: {},
        downloader: mockDownloader,
        extractor: mockExtractor,
        execRunner: async () => ({ ok: true, stdout: "[]", stderr: "" })
      }),
      /detected 0 usable Vulkan GPU devices/
    );
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("ensureHiggsModelInstalled & downloadFileAtomic - redirect download, cache hit, and partial cleanup on error", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-tts-dl-"));
  const cacheDir = path.join(tmpRoot, "gguf-cache");
  let mode = "ok";

  const server = http.createServer((req, res) => {
    if (req.url === "/redirect") {
      res.writeHead(302, { Location: "/payload" });
      res.end();
      return;
    }
    if (req.url === "/loop") {
      res.writeHead(302, { Location: "/loop" });
      res.end();
      return;
    }
    if (req.url === "/notfound") {
      res.writeHead(404, "Not Found");
      res.end("missing");
      return;
    }
    if (req.url === "/empty") {
      res.writeHead(200, { "Content-Length": "0" });
      res.end();
      return;
    }
    if (req.url === "/truncated") {
      res.writeHead(200, { "Content-Length": "100", Connection: "close" });
      res.write("short", () => res.destroy());
      return;
    }
    if (mode === "ok") {
      const body = Buffer.from("GGUF_VALID_PAYLOAD_BYTES");
      res.writeHead(200, { "Content-Length": String(body.length) });
      res.end(body);
    }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. ensureHiggsModelInstalled with mocked downloader -> downloads then reuses cache
    let dlCalls = 0;
    const firstModel = await ensureHiggsModelInstalled({
      quantization: "q8_0",
      cacheDir,
      downloader: async (_url, dest) => {
        dlCalls += 1;
        return downloadFileAtomic(`${baseUrl}/redirect`, dest);
      }
    });
    assert.equal(dlCalls, 1);
    assert.equal(firstModel.downloaded, true);
    assert.equal(firstModel.quantization, "q8_0");
    assert.equal(fs.readFileSync(firstModel.ggufPath, "utf8"), "GGUF_VALID_PAYLOAD_BYTES");
    assert.equal(fs.existsSync(`${firstModel.ggufPath}.part`), false);

    const cachedModel = await ensureHiggsModelInstalled({
      quantization: "q8_0",
      cacheDir,
      downloader: async () => {
        throw new Error("should not download when valid GGUF is already cached");
      }
    });
    assert.equal(cachedModel.downloaded, false);
    assert.equal(cachedModel.ggufPath, firstModel.ggufPath);

    // 2. Negative paths clean up .part files and leave no destination file
    for (const [endpoint, pattern] of [
      ["/truncated", /Truncated download/],
      ["/empty", /Downloaded 0 bytes/],
      ["/notfound", /HTTP 404/],
      ["/loop", /Exceeded maximum redirects/]
    ]) {
      const target = path.join(tmpRoot, `fail-${endpoint.slice(1)}.gguf`);
      await assert.rejects(
        () => downloadFileAtomic(`${baseUrl}${endpoint}`, target, { maxRedirects: 2 }),
        pattern
      );
      assert.equal(fs.existsSync(target), false);
      assert.equal(fs.existsSync(`${target}.part`), false);
    }
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("detectTtsHardware - DI-mocked win32/linux/darwin probing, software GPU filtering, and CLI integration", async () => {
  const cliInvocations = [];
  const winHw = await detectTtsHardware({
    platform: "win32",
    arch: "x64",
    env: { SystemRoot: "C:\\Win", PATH: "C:\\Win\\System32" },
    totalMemFn: () => 32 * GIB,
    fileExists: (p) => p === "C:\\Win\\System32\\vulkan-1.dll" || p === "C:\\tts\\audiocpp_cli.exe",
    cliBinPath: "C:\\tts\\audiocpp_cli.exe",
    libDirs: ["C:\\tts\\lib"],
    execRunner: async (cmd, args, opts) => {
      if (cmd === "powershell.exe") {
        return {
          ok: true,
          stdout: JSON.stringify([
            { name: "Microsoft Basic Render Driver", vram: 512 * 1024 * 1024 },
            { name: "AMD Radeon RX 7800 XT", vram: 16 * GIB }
          ])
        };
      }
      if (cmd === "nvidia-smi") return { ok: true, stdout: "NVIDIA RTX 4090, 24576\nllvmpipe, 1024\n" };
      if (cmd === "vulkaninfo") return { ok: true, stdout: "deviceName = llvmpipe (LLVM 17.0)" };
      if (cmd === "C:\\tts\\audiocpp_cli.exe") {
        cliInvocations.push({ args, pathEnv: opts.env.PATH });
        return { ok: true, stdout: JSON.stringify({ devices: [{ name: "NVIDIA RTX 4090", backend: "vulkan", type: "gpu", memory_total_mb: 24576 }] }) };
      }
      return { ok: false, stdout: "" };
    }
  });
  assert.equal(winHw.ramGb, 32);
  assert.equal(winHw.gpuVramBytes, 24576 * 1024 * 1024);
  assert.deepEqual(winHw.gpuNames, ["AMD Radeon RX 7800 XT", "NVIDIA RTX 4090"]);
  assert.equal(winHw.vulkanAvailable, true);
  assert.equal(winHw.metalAvailable, false);
  assert.deepEqual(cliInvocations, [{ args: ["--list-devices", "--json"], pathEnv: "C:\\tts\\lib;C:\\Win\\System32" }]);
  assert.equal(winHw.cliDevices.hasVulkanGpu, true);

  const linuxHw = await detectTtsHardware({
    platform: "linux",
    arch: "x64",
    env: {},
    totalMemFn: () => 16 * GIB,
    cliBinPath: "/opt/missing/audiocpp_cli",
    fileExists: (p) => ["/usr/lib/x86_64-linux-gnu/libvulkan.so.1", "/sys/class/drm", path.posix.join("/sys/class/drm", "card0", "device", "mem_info_vram_total")].includes(p),
    readdirFn: () => ["card0", "renderD128"],
    readFileFn: () => String(12 * GIB),
    execRunner: async () => ({ ok: false, stdout: "" })
  });
  assert.equal(linuxHw.gpuVramBytes, 12 * GIB);
  assert.equal(linuxHw.vulkanAvailable, true);
  assert.equal(linuxHw.cliDevices, null);

  const macArm = await detectTtsHardware({
    platform: "darwin",
    arch: "arm64",
    totalMemFn: () => 16 * GIB,
    execRunner: async () => ({ ok: true, stdout: JSON.stringify({ SPDisplaysDataType: [{ sppci_model: "Apple M2 Max", spdisplays_metal: "spdisplays_supported" }] }) })
  });
  assert.deepEqual(macArm.gpuNames, ["Apple M2 Max"]);
  assert.equal(macArm.metalAvailable, true);
  assert.equal(macArm.vulkanAvailable, false);

  const macX64Fail = await detectTtsHardware({
    platform: "darwin",
    arch: "x64",
    totalMemFn: () => 8 * GIB,
    execRunner: async () => { throw new Error("system_profiler unavailable"); }
  });
  assert.equal(macX64Fail.metalAvailable, false);
  assert.deepEqual(macX64Fail.gpuNames, []);
});
