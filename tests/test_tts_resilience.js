import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createTtsDaemon } from "../lib/tts-daemon.js";
import { buildHiggsSpeechOptions, isMaxTokensEocError } from "../lib/tts-protocol.js";
import { detectTtsHardware } from "../lib/tts-hardware.js";
import { downloadFileAtomic } from "../lib/tts-installer.js";
import {
  createFakeProcessRef,
  createMockChild,
  createMockHardwareDetector,
  createMockInstaller,
  makeValidWavBuffer
} from "./helpers/mock_tts.js";

test("downloadFileAtomic - Range 206 resume on existing .part and stall timeout retry", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-tts-range-"));
  const fullPayload = Buffer.from("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ");
  let stallCount = 0;
  let alwaysStallCount = 0;
  let fail500Count = 0;
  const rangeHeadersSeen = [];
  let server = null;

  try {
    server = http.createServer((req, res) => {
      if (req.url === "/resumable") {
        rangeHeadersSeen.push(req.headers.range || null);
        const match = /^bytes=(\d+)-$/i.exec(String(req.headers.range || ""));
        if (!match) {
          res.writeHead(200, { "Content-Length": String(fullPayload.length) });
          res.end(fullPayload);
          return;
        }
        const start = Number.parseInt(match[1], 10);
        const slice = fullPayload.subarray(start);
        res.writeHead(206, {
          "Content-Range": `bytes ${start}-${fullPayload.length - 1}/${fullPayload.length}`,
          "Content-Length": String(slice.length)
        });
        res.end(slice);
        return;
      }

      if (req.url === "/stall-once") {
        stallCount += 1;
        if (stallCount === 1) {
          // Hold response open without sending bytes to trigger stallTimeoutMs
          res.writeHead(200, { "Content-Length": String(fullPayload.length) });
          return;
        }
        res.writeHead(200, { "Content-Length": String(fullPayload.length) });
        res.end(fullPayload);
        return;
      }

      if (req.url === "/always-stall") {
        alwaysStallCount += 1;
        res.writeHead(200, { "Content-Length": String(fullPayload.length) });
        res.write("partial");
        return;
      }

      if (req.url === "/fail-500") {
        fail500Count += 1;
        res.writeHead(500, "Internal Server Error");
        res.end("boom");
      }
    });

    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const baseUrl = `http://127.0.0.1:${port}`;

    // 1. Pre-seeded .part file resumes via Range: bytes=10-
    const resumeTarget = path.join(tmpRoot, "model.gguf");
    fs.writeFileSync(`${resumeTarget}.part`, fullPayload.subarray(0, 10));
    const resumed = await downloadFileAtomic(`${baseUrl}/resumable`, resumeTarget, { stallTimeoutMs: 2000 });
    assert.equal(resumed.resumedFromBytes, 10);
    assert.equal(resumed.bytesWritten, fullPayload.length);
    assert.deepEqual(fs.readFileSync(resumeTarget), fullPayload);
    assert.equal(rangeHeadersSeen[0], "bytes=10-");

    // 2. First-byte stall triggers stallTimeoutMs retry and recovers on attempt 2
    const stallTarget = path.join(tmpRoot, "stall.gguf");
    const recovered = await downloadFileAtomic(`${baseUrl}/stall-once`, stallTarget, {
      stallTimeoutMs: 80,
      maxRetries: 2
    });
    assert.equal(stallCount, 2);
    assert.deepEqual(fs.readFileSync(stallTarget), fullPayload);
    assert.equal(recovered.bytesWritten, fullPayload.length);

    // 3. Exhausted stall retries and HTTP 500 failures surface diagnostics and remove .part
    const exhaustedStallTarget = path.join(tmpRoot, "exhausted-stall.gguf");
    await assert.rejects(
      () => downloadFileAtomic(`${baseUrl}/always-stall`, exhaustedStallTarget, {
        stallTimeoutMs: 50,
        maxRetries: 1
      }),
      (err) => err instanceof Error && /Download stalled for 50ms with no data progress/.test(err.message)
    );
    assert.equal(alwaysStallCount, 2);
    assert.equal(fs.existsSync(`${exhaustedStallTarget}.part`), false);
    assert.equal(fs.existsSync(exhaustedStallTarget), false);

    const fail500Target = path.join(tmpRoot, "fail-500.gguf");
    fs.writeFileSync(`${fail500Target}.part`, "stale-partial");
    await assert.rejects(
      () => downloadFileAtomic(`${baseUrl}/fail-500`, fail500Target, { maxRetries: 1 }),
      (err) => err instanceof Error && /Failed to download .*\/fail-500: HTTP 500/.test(err.message)
    );
    assert.equal(fail500Count, 2);
    assert.equal(fs.existsSync(`${fail500Target}.part`), false);
    assert.equal(fs.existsSync(fail500Target), false);
  } finally {
    if (server && server.listening) {
      await new Promise((resolve) => server.close(resolve));
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("detectTtsHardware - surfaces audiocpp_cli stderr diagnostics when device probing crashes", async () => {
  const hw = await detectTtsHardware({
    platform: "linux",
    arch: "x64",
    totalMemFn: () => 16 * 1024 ** 3,
    fileExists: (p) => p === "/opt/tts/audiocpp_cli",
    cliBinPath: "/opt/tts/audiocpp_cli",
    execRunner: async (cmd) => {
      if (cmd === "/opt/tts/audiocpp_cli") {
        const err = new Error("Process exited with status 1");
        err.stderr = "libvulkan.so.1: cannot open shared object file";
        throw err;
      }
      return { ok: false, stdout: "", stderr: "" };
    }
  });
  assert.equal(hw.cliDevices, null);
  assert.match(hw.cliProbeError, /audiocpp_cli --list-devices failed/);
  assert.match(hw.cliProbeError, /libvulkan\.so\.1/);
});

test("createTtsDaemon - auto vulkan->cpu fallback on startup crash and transient HTTP drop restart retry", async () => {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "vct-tts-resilience-"));
  let daemon = null;

  try {
    const installer = createMockInstaller(cwd);
    let nextPort = 46000;
    let spawnAttempt = 0;
    let speechAttempts = 0;

    daemon = createTtsDaemon({
      spawnFn: (_cmd, args) => {
        spawnAttempt += 1;
        const isVulkan = args.includes("vulkan");
        const child = createMockChild({ pid: (isVulkan ? 61000 : 62000) + spawnAttempt, exitOnSigterm: true });
        if (isVulkan) {
          child.exitCode = 1;
          queueMicrotask(() => child.emit("exit", 1, null));
        }
        return child;
      },
      fetchFn: async (url) => {
        if (url.endsWith("/health")) {
          return { ok: true, status: 200, async json() { return { ok: true }; } };
        }
        speechAttempts += 1;
        if (speechAttempts === 1) {
          const dropErr = new Error("socket hang up");
          dropErr.code = "ECONNRESET";
          throw dropErr;
        }
        const wav = makeValidWavBuffer(1.1, 24000);
        return {
          ok: true,
          status: 200,
          headers: { get: () => "audio/wav" },
          async arrayBuffer() { return wav.buffer.slice(wav.byteOffset, wav.byteOffset + wav.byteLength); }
        };
      },
      portAllocator: async () => nextPort++,
      hardwareDetector: createMockHardwareDetector(),
      installer,
      processRef: createFakeProcessRef(),
      readyTimeoutMs: 2000,
      shutdownGraceMs: 100
    });

    const res = await daemon.synthesize({
      text: "Fallback and retry",
      outputPath: "resilient.wav",
      backend: "auto",
      cwd
    });
    assert.equal(res.ok, true);
    assert.equal(res.backend, "cpu");
    assert.equal(speechAttempts, 2);
    assert.equal(spawnAttempt, 3);

    await assert.rejects(
      () => daemon.synthesize({ text: "Explicit vulkan", outputPath: "vk.wav", backend: "vulkan", cwd }),
      /exited unexpectedly during startup/
    );
  } finally {
    if (daemon) {
      await daemon.stopServer();
    }
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("Higgs speech options and max_tokens EOC error classification + actionable failure", async () => {
  assert.deepEqual(buildHiggsSpeechOptions({}), { text_chunk_size: 180, max_tokens: 4096 });
  assert.deepEqual(
    buildHiggsSpeechOptions({ ttsTextChunkSize: 120, ttsMaxTokens: 3072 }),
    { text_chunk_size: 120, max_tokens: 3072 }
  );
  assert.equal(isMaxTokensEocError(new Error("Higgs TTS generation reached max_tokens (2048) before EOC")), true);
  assert.equal(isMaxTokensEocError(new Error("socket hang up")), false);

  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "vct-tts-eoc-"));
  let daemon = null;
  let capturedBody = null;
  try {
    daemon = createTtsDaemon({
      spawnFn: () => createMockChild({ pid: 63001, exitOnSigterm: true }),
      fetchFn: async (url, init) => {
        if (url.endsWith("/health")) {
          return { ok: true, status: 200, async json() { return { ok: true }; } };
        }
        capturedBody = JSON.parse(init.body);
        return {
          ok: false,
          status: 500,
          statusText: "Internal Server Error",
          headers: { get: () => "application/json" },
          async text() { return "Higgs TTS generation reached max_tokens (2048) before EOC for this text chunk"; }
        };
      },
      portAllocator: async () => 46123,
      hardwareDetector: createMockHardwareDetector(),
      installer: createMockInstaller(cwd),
      processRef: createFakeProcessRef(),
      readyTimeoutMs: 2000,
      shutdownGraceMs: 100
    });

    await assert.rejects(
      () => daemon.synthesize({
        text: "One two three four five six seven eight nine ten.",
        outputPath: "eoc.wav",
        backend: "cpu",
        cwd
      }),
      /Higgs Audio v3 hit max_tokens before EOC \(10 words, text_chunk_size=180, max_tokens=4096\)/
    );
    assert.deepEqual(capturedBody?.options, { text_chunk_size: 180, max_tokens: 4096 });
  } finally {
    if (daemon) await daemon.stopServer();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
