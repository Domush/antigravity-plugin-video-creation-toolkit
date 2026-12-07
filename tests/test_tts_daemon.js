import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createTtsDaemon } from "../lib/tts-daemon.js";
import {
  createFakeProcessRef,
  createMockChild,
  createMockFetch,
  createMockHardwareDetector,
  createMockInstaller,
  makeValidWavBuffer
} from "./helpers/mock_tts.js";

function createTempDir(prefix = "vct-tts-daemon-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function waitFor(predicate, { timeout = 2000, interval = 10 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`waitFor timed out after ${timeout}ms`);
}

test("createTtsDaemon managed_http - lazy start, GET /health, POST /v1/audio/speech, reuse, and shutdown", async () => {
  const cwd = createTempDir("vct-tts-managed-");
  const spawns = [];
  const installer = createMockInstaller(cwd);
  const { fetchFn, requests } = createMockFetch({ failHealthCount: 1 });
  let nextPort = 41234;

  const daemon = createTtsDaemon({
    spawnFn: (command, args, opts) => {
      const child = createMockChild({ pid: 51001 + spawns.length });
      spawns.push({ command, args, opts, child });
      return child;
    },
    fetchFn,
    portAllocator: async () => nextPort++,
    hardwareDetector: createMockHardwareDetector(),
    installer,
    processRef: createFakeProcessRef(),
    readyTimeoutMs: 2000,
    shutdownGraceMs: 300
  });

  try {
    const initial = daemon.getStatus();
    assert.equal(initial.mode, "managed_http");
    assert.equal(initial.engine, "higgs_audio_v3");
    assert.equal(initial.running, false);
    assert.equal(initial.pid, null);
    assert.equal(initial.port, null);

    const refPath = path.join(cwd, "ref.wav");
    fs.writeFileSync(refPath, makeValidWavBuffer(0.3), "utf8");

    const r1 = await daemon.synthesize({
      text: "First line",
      outputPath: "out/one.wav",
      referenceAudio: "ref.wav",
      referenceText: "Reference line",
      cwd
    });
    assert.equal(r1.ok, true);
    assert.equal(r1.engine, "higgs_audio_v3");
    assert.equal(r1.quantization, "q8_0");
    assert.equal(r1.backend, "vulkan");
    assert.equal(r1.durationSec, 1.25);
    assert.equal(fs.existsSync(path.join(cwd, "out", "one.wav")), true);
    assert.equal(spawns.length, 1);

    assert.equal(spawns[0].command, installer.serverBin);
    assert.ok(spawns[0].args.includes("--port") && spawns[0].args.includes("41234"));
    assert.ok(spawns[0].args.includes("--backend") && spawns[0].args.includes("vulkan"));
    assert.ok(spawns[0].args.includes("--model") && spawns[0].args.includes(installer.q8Gguf));
    assert.ok(spawns[0].args.includes("--model-id") && spawns[0].args.includes("higgs-audio-v3"));

    const healthReqs = requests.filter((r) => r.url === "http://127.0.0.1:41234/health");
    const speechReq = requests.find((r) => r.url === "http://127.0.0.1:41234/v1/audio/speech");
    assert.equal(healthReqs.length, 2);
    assert.equal(speechReq.method, "POST");
    assert.equal(speechReq.body.model, "higgs-audio-v3");
    assert.equal(speechReq.body.input, "First line");
    assert.equal(speechReq.body.voice_ref, refPath);
    assert.equal(speechReq.body.reference_text, "Reference line");

    const runningStatus = daemon.getStatus();
    assert.equal(runningStatus.running, true);
    assert.equal(runningStatus.pid, 51001);
    assert.equal(runningStatus.port, 41234);

    // Second synthesis with same backend/quant reuses warm server
    await daemon.synthesize({ text: "Second line", outputPath: "out/two.wav", cwd });
    assert.equal(spawns.length, 1);

    const stopRes = await daemon.stopServer();
    assert.equal(stopRes.ok, true);
    assert.equal(stopRes.stopped, true);
    assert.equal(stopRes.pid, 51001);
    assert.equal(daemon.getStatus().running, false);
    assert.deepEqual(await daemon.stopServer(), { ok: true, stopped: false, reason: "not_running" });
  } finally {
    await daemon.stopServer();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon managed_http - hot-swaps on quant/backend change and serializes concurrent starts", async () => {
  const cwd = createTempDir("vct-tts-hotswap-");
  const spawns = [];
  const installer = createMockInstaller(cwd);
  const { fetchFn } = createMockFetch();
  let nextPort = 42000;

  const daemon = createTtsDaemon({
    spawnFn: (command, args, opts) => {
      const child = createMockChild({ pid: 52001 + spawns.length });
      spawns.push({ command, args, opts, child });
      return child;
    },
    fetchFn,
    portAllocator: async () => nextPort++,
    hardwareDetector: createMockHardwareDetector({ gpuVramBytes: 16 * 1024 ** 3 }),
    installer,
    processRef: createFakeProcessRef()
  });

  try {
    // 1. Concurrent synthesize calls serialize startManagedServer so only 1 child is spawned
    await Promise.all([
      daemon.synthesize({ text: "Parallel A", outputPath: "p1.wav", quantization: "q8_0", backend: "vulkan", cwd }),
      daemon.synthesize({ text: "Parallel B", outputPath: "p2.wav", quantization: "q8_0", backend: "vulkan", cwd })
    ]);
    assert.equal(spawns.length, 1);
    assert.equal(daemon.getStatus().quantization, "q8_0");
    assert.equal(daemon.getStatus().backend, "vulkan");

    // 2. Switching quantization (q8_0 -> bf16) stops old server and spawns new one
    await daemon.synthesize({ text: "BF16 line", outputPath: "bf16.wav", quantization: "bf16", backend: "vulkan", cwd });
    assert.equal(spawns.length, 2);
    assert.equal(spawns[0].child.killed, true);
    assert.equal(daemon.getStatus().quantization, "bf16");
    assert.equal(daemon.getStatus().ggufPath, installer.bf16Gguf);

    // 3. Switching backend (vulkan -> cpu) stops old server and spawns CPU binary
    await daemon.synthesize({ text: "CPU line", outputPath: "cpu.wav", quantization: "q8_0", backend: "cpu", cwd });
    assert.equal(spawns.length, 3);
    assert.equal(spawns[1].child.killed, true);
    assert.equal(daemon.getStatus().backend, "cpu");
    assert.equal(spawns[2].command, `${installer.serverBin}-cpu`);
  } finally {
    await daemon.stopServer();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon managed_http - ENOENT spawn error fails fast and stopServer sync exit leaks no timers", async () => {
  const cwd = createTempDir("vct-tts-fastfail-");
  const installer = createMockInstaller(cwd);

  const enoentDaemon = createTtsDaemon({
    spawnFn: () => {
      const err = new Error("spawn audiocpp_server ENOENT");
      err.code = "ENOENT";
      return createMockChild({ emitSpawnError: err });
    },
    fetchFn: async () => ({ ok: false, status: 500 }),
    portAllocator: async () => 43100,
    hardwareDetector: createMockHardwareDetector(),
    installer,
    processRef: createFakeProcessRef(),
    readyTimeoutMs: 10000
  });

  const syncExitDaemon = createTtsDaemon({
    spawnFn: () => createMockChild({ pid: 54099, syncExitOnKill: true }),
    fetchFn: createMockFetch().fetchFn,
    portAllocator: async () => 43101,
    hardwareDetector: createMockHardwareDetector(),
    installer,
    processRef: createFakeProcessRef(),
    shutdownGraceMs: 5000
  });

  try {
    const startMs = Date.now();
    await assert.rejects(
      () => enoentDaemon.synthesize({ text: "Should fail fast", outputPath: "fail.wav", cwd }),
      /Failed to spawn audiocpp_server: spawn audiocpp_server ENOENT/
    );
    assert.ok(Date.now() - startMs < 2000, "ENOENT spawn failure must fail fast without waiting for readyTimeoutMs");
    assert.equal(enoentDaemon.getStatus().running, false);

    // Synchronous exit during kill() inside stopServer must clear/skip sigKillTimer without hanging
    await syncExitDaemon.synthesize({ text: "Sync exit", outputPath: "sync.wav", cwd });
    const stopStart = Date.now();
    const stopRes = await syncExitDaemon.stopServer();
    assert.equal(stopRes.stopped, true);
    assert.ok(Date.now() - stopStart < 500);
    assert.equal(syncExitDaemon.getStatus().running, false);
  } finally {
    await enoentDaemon.stopServer();
    await syncExitDaemon.stopServer();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon - idle timeout, SIGTERM->SIGKILL escalation, and unprovisioned fast-fail", async () => {
  const cwd = createTempDir("vct-tts-idle-kill-");
  const installer = createMockInstaller(cwd);
  const { fetchFn } = createMockFetch();
  let nextPort = 44000;
  let activeChild = null;

  const daemonIdle = createTtsDaemon({
    spawnFn: () => { activeChild = createMockChild({ pid: 53001, exitOnSigterm: true }); return activeChild; },
    fetchFn,
    portAllocator: async () => nextPort++,
    hardwareDetector: createMockHardwareDetector(),
    installer,
    processRef: createFakeProcessRef(),
    shutdownGraceMs: 80
  });

  const daemonSigkill = createTtsDaemon({
    spawnFn: () => { activeChild = createMockChild({ pid: 54002, exitOnSigterm: false, exitOnSigkill: true }); return activeChild; },
    fetchFn,
    portAllocator: async () => nextPort++,
    hardwareDetector: createMockHardwareDetector(),
    installer,
    processRef: createFakeProcessRef(),
    shutdownGraceMs: 60
  });

  const unprovDaemon = createTtsDaemon({
    fetchFn,
    installer: createMockInstaller(cwd, { provisioned: false }),
    processRef: createFakeProcessRef()
  });

  try {
    await assert.rejects(
      () => unprovDaemon.synthesize({ text: "Not provisioned", outputPath: "unprov.wav", autoDownload: false, cwd }),
      /not provisioned/
    );

    await daemonIdle.synthesize({ text: "Auto idle test", outputPath: "idle.wav", config: { ttsIdleTimeoutMs: 30 }, cwd });
    assert.equal(daemonIdle.getStatus().running, true);
    await waitFor(() => daemonIdle.getStatus().running === false, { timeout: 2000 });

    await daemonSigkill.synthesize({ text: "Sigkill test", outputPath: "kill.wav", cwd });
    const sigkillChild = activeChild;
    const resKill = await daemonSigkill.stopServer();
    assert.equal(resKill.stopped, true);
    assert.deepEqual(sigkillChild.killSignals, ["SIGTERM", "SIGKILL"]);
    assert.equal(daemonSigkill.getStatus().running, false);
  } finally {
    await daemonIdle.stopServer();
    await daemonSigkill.stopServer();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon external_http - uses /v1/audio/speech with Bearer token and rejects bad URLs", async () => {
  const cwd = createTempDir("vct-tts-ext-");
  const received = [];
  const wavPayload = makeValidWavBuffer(2.1, 24000);
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk.toString("utf8"); });
    req.on("end", () => {
      received.push({ url: req.url, method: req.method, auth: req.headers.authorization, body: body ? JSON.parse(body) : null });
      res.writeHead(200, { "Content-Type": "audio/wav", "Content-Length": String(wavPayload.length) });
      res.end(wavPayload);
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  let spawnCalls = 0;
  const daemon = createTtsDaemon({
    spawnFn: () => { spawnCalls += 1; throw new Error("spawnFn must not be called in external_http mode"); },
    fetchFn: globalThis.fetch,
    processRef: createFakeProcessRef()
  });

  try {
    const res = await daemon.synthesize({
      text: "External TTS",
      outputPath: "ext.wav",
      quantization: "q8_0",
      backend: "vulkan",
      config: { ttsMode: "external_http", ttsServerUrl: `http://127.0.0.1:${port}/`, ttsServerToken: "ext-secret-token" },
      cwd
    });

    assert.equal(spawnCalls, 0);
    assert.equal(res.ok, true);
    assert.equal(res.engine, "higgs_audio_v3");
    assert.equal(res.durationSec, 2.1);
    assert.equal(received.length, 1);
    assert.equal(received[0].url, "/v1/audio/speech");
    assert.equal(received[0].method, "POST");
    assert.equal(received[0].auth, "Bearer ext-secret-token");
    assert.equal(received[0].body.model, "higgs-audio-v3");
    assert.equal(received[0].body.input, "External TTS");

    await assert.rejects(() => daemon.synthesize({ text: "Missing", outputPath: "x.wav", config: { ttsMode: "external_http" }, cwd }), /external_http mode requires config\.ttsServerUrl/);
    await assert.rejects(() => daemon.synthesize({ text: "Bad URL", outputPath: "x.wav", config: { ttsMode: "external_http", ttsServerUrl: "not-a-valid-url" }, cwd }), /Invalid config\.ttsServerUrl/);
    await assert.rejects(() => daemon.synthesize({ text: "Bad proto", outputPath: "x.wav", config: { ttsMode: "external_http", ttsServerUrl: "ftp://127.0.0.1:9999" }, cwd }), /expected http: or https:/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon oneshot, speedProcessor, setupModels, and parameter validation", async () => {
  const cwd = createTempDir("vct-tts-oneshot-");
  const refPath = path.join(cwd, "ref.wav");
  const emptyRefPath = path.join(cwd, "empty.wav");
  fs.writeFileSync(refPath, makeValidWavBuffer(0.4), "utf8");
  fs.writeFileSync(emptyRefPath, "", "utf8");

  const installer = createMockInstaller(cwd);
  const cliCalls = [];
  const speedCalls = [];
  let spawnCalls = 0;

  const daemon = createTtsDaemon({
    spawnFn: () => { spawnCalls += 1; throw new Error("spawnFn must not be called in oneshot/setupModels"); },
    fetchFn: async () => { throw new Error("fetchFn must not be called in oneshot/setupModels"); },
    binaryRunner: async (cmd, args, opts) => {
      cliCalls.push({ cmd, args, opts });
      const outFile = args[args.indexOf("--out") + 1];
      fs.mkdirSync(path.dirname(outFile), { recursive: true });
      fs.writeFileSync(outFile, makeValidWavBuffer(0.8, 24000));
      return { stdout: "", stderr: "" };
    },
    speedProcessor: async (opts) => { speedCalls.push(opts); return { outputPath: opts.outputPath, speed: opts.speed }; },
    hardwareDetector: createMockHardwareDetector(),
    installer,
    processRef: createFakeProcessRef()
  });

  try {
    const oneshotRes = await daemon.synthesize({
      text: "Oneshot voice",
      outputPath: "out/oneshot.wav",
      quantization: "q8_0",
      backend: "cpu",
      speed: 1.25,
      referenceAudio: "ref.wav",
      referenceText: "Ref transcript",
      autoDownload: true,
      config: { ttsMode: "oneshot" },
      cwd
    });
    assert.equal(spawnCalls, 0);
    assert.equal(oneshotRes.ok, true);
    assert.equal(oneshotRes.engine, "higgs_audio_v3");
    assert.equal(cliCalls[0].cmd, `${installer.cliBin}-cpu`);
    assert.deepEqual(cliCalls[0].args, [
      "--task", "clon", "--family", "higgs_audio_tts", "--model", installer.q8Gguf,
      "--backend", "cpu", "--text", "Oneshot voice", "--voice-ref", refPath,
      "--reference-text", "Ref transcript", "--out", path.resolve(cwd, "out/oneshot.wav")
    ]);
    assert.equal(speedCalls[0].speed, 1.25);

    const setupRes = await daemon.setupModels({ quantization: "bf16", backend: "vulkan", binDir: "/bin/dir", cacheDir: "/cache/dir", cwd });
    assert.equal(setupRes.ok, true);
    assert.equal(setupRes.quantization, "bf16");
    assert.equal(setupRes.backend, "vulkan");

    await assert.rejects(() => daemon.setupModels({ backend: "cuda", cwd }), /Invalid TTS backend/);
    await assert.rejects(() => daemon.setupModels({ quantization: "q4_0", cwd }), /Invalid TTS quantization/);
    await assert.rejects(() => daemon.synthesize({ text: "  ", outputPath: "x.wav", cwd }), /non-empty text/);
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "", cwd }), /non-empty outputPath/);
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", speed: 0.25, cwd }), /Invalid TTS speed/);
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", speed: 4.1, cwd }), /Invalid TTS speed/);
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", referenceAudio: "ref.wav", cwd }), /both referenceAudio and referenceText together/);
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", referenceAudio: "missing.wav", referenceText: "Hi", cwd }), /Reference audio file not found/);
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", referenceAudio: "empty.wav", referenceText: "Hi", cwd }), /must be a non-empty file/);
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", config: { ttsMode: "grpc" }, cwd }), /Invalid ttsMode/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon process hooks - exit/SIGINT/SIGTERM trigger cleanup without duplicate listeners", async () => {
  const cwd = createTempDir("vct-tts-hooks-");
  const children = [];
  const fakeProc = createFakeProcessRef(88888);
  let nextPort = 45000;

  const daemon = createTtsDaemon({
    spawnFn: () => { const c = createMockChild({ pid: 55000 + children.length }); children.push(c); return c; },
    fetchFn: createMockFetch().fetchFn,
    portAllocator: async () => nextPort++,
    hardwareDetector: createMockHardwareDetector(),
    installer: createMockInstaller(cwd),
    processRef: fakeProc
  });

  try {
    await daemon.synthesize({ text: "Cycle 1", outputPath: "1.wav", cwd });
    assert.equal(fakeProc.listenerCount("exit"), 1);
    assert.equal(fakeProc.listenerCount("SIGINT"), 1);
    assert.equal(fakeProc.listenerCount("SIGTERM"), 1);

    fakeProc.emit("exit");
    assert.equal(children[0].killSignals.length, 1);
    assert.equal(daemon.getStatus().running, false);
    assert.equal(fakeProc.listenerCount("exit"), 0);
    assert.equal(fakeProc.listenerCount("SIGINT"), 0);
    assert.equal(fakeProc.listenerCount("SIGTERM"), 0);

    await daemon.synthesize({ text: "Cycle 2", outputPath: "2.wav", cwd });
    fakeProc.emit("SIGINT");
    assert.equal(children[1].killSignals.length, 1);
    assert.deepEqual(fakeProc.killCalls[0], { targetPid: 88888, sig: "SIGINT" });
    assert.equal(daemon.getStatus().running, false);

    await daemon.synthesize({ text: "Cycle 3", outputPath: "3.wav", cwd });
    fakeProc.emit("SIGTERM");
    assert.equal(children[2].killSignals.length, 1);
    assert.deepEqual(fakeProc.killCalls[1], { targetPid: 88888, sig: "SIGTERM" });
    assert.equal(daemon.getStatus().running, false);
    assert.equal(fakeProc.listenerCount("SIGTERM"), 0);
  } finally {
    await daemon.stopServer();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
