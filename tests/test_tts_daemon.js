import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createTtsDaemon } from "../lib/tts-daemon.js";

function createTempDir(prefix = "vct-tts-daemon-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFakeProcessRef(pid = 99999) {
  const emitter = new EventEmitter();
  emitter.pid = pid;
  emitter.killCalls = [];
  emitter.kill = (targetPid, sig) => {
    emitter.killCalls.push({ targetPid, sig });
  };
  return emitter;
}

function createMockChild({ pid = 41001, readyPort = 45678, autoEmitReady = true, exitOnSigterm = true, exitOnSigkill = true } = {}) {
  const child = new EventEmitter();
  child.pid = pid;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.exitCode = null;
  child.signalCode = null;
  child.killed = false;
  child.killSignals = [];
  child.kill = (sig = "SIGTERM") => {
    child.killSignals.push(sig);
    const shouldExit = (sig === "SIGKILL" && exitOnSigkill) || (sig !== "SIGKILL" && exitOnSigterm);
    if (shouldExit && child.exitCode === null && child.signalCode === null) {
      child.killed = true;
      child.signalCode = sig;
      queueMicrotask(() => child.emit("exit", null, sig));
    }
    return true;
  };
  if (autoEmitReady) {
    queueMicrotask(() => {
      child.stdout.emit("data", Buffer.from(`${JSON.stringify({ ready: true, port: readyPort })}\n`, "utf8"));
    });
  }
  return child;
}

function createMockFetch({ shutdownExitsChild = true, shutdownError = null, getActiveChild = () => null } = {}) {
  const requests = [];
  const fetchFn = async (url, init = {}) => {
    const method = init.method || "GET";
    const headers = init.headers || {};
    const body = typeof init.body === "string" ? JSON.parse(init.body) : null;
    requests.push({ url, method, headers, body });

    if (url.endsWith("/health")) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, status: "ready" }) };
    }
    if (url.endsWith("/synthesize")) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ ok: true, outputPath: body.outputPath, durationSec: 1.25, modelVariant: body.modelVariant, runtime: body.runtime })
      };
    }
    if (url.endsWith("/shutdown")) {
      if (shutdownError) throw shutdownError;
      const child = getActiveChild();
      if (shutdownExitsChild && child && child.exitCode === null) {
        child.exitCode = 0;
        queueMicrotask(() => child.emit("exit", 0, null));
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, shuttingDown: true }) };
    }
    return { ok: false, status: 404, text: async () => JSON.stringify({ ok: false, error: "Not found" }) };
  };
  return { fetchFn, requests };
}

async function waitFor(predicate, { timeout = 2000, interval = 10 } = {}) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, interval));
  }
  throw new Error(`waitFor timed out after ${timeout}ms`);
}

test("createTtsDaemon managed_http - lazy start, X-VCT-TTS-Token headers, reuse, and shutdown", async () => {
  const cwd = createTempDir("vct-tts-managed-");
  const spawns = [];
  let activeChild = null;
  const { fetchFn, requests } = createMockFetch({ getActiveChild: () => activeChild });

  const daemon = createTtsDaemon({
    spawnFn: (command, args, opts) => {
      activeChild = createMockChild({ pid: 51001, readyPort: 41234 });
      spawns.push({ command, args, opts, child: activeChild });
      return activeChild;
    },
    fetchFn,
    pythonResolver: async () => ({ ok: true, command: "/mock/python" }),
    scriptResolver: (rel) => path.join("/mock/root", rel),
    processRef: createFakeProcessRef(),
    readyTimeoutMs: 2000,
    shutdownGraceMs: 300
  });

  try {
    const initial = daemon.getStatus();
    assert.equal(initial.mode, "managed_http");
    assert.equal(initial.running, false);
    assert.equal(initial.pid, null);
    assert.equal(initial.port, null);
    assert.equal(spawns.length, 0);

    const r1 = await daemon.synthesize({ text: "First line", outputPath: "out/one.wav", cwd });
    assert.equal(r1.ok, true);
    assert.equal(spawns.length, 1);

    const token = spawns[0].opts.env.VCT_TTS_TOKEN;
    assert.match(token, /^[a-f0-9]{48}$/);
    assert.equal(spawns[0].command, "/mock/python");
    assert.equal(spawns[0].args[0], "-B");
    assert.equal(spawns[0].args.includes("--token-env"), true);
    assert.equal(spawns[0].args.includes("VCT_TTS_TOKEN"), true);

    const healthReq = requests.find((r) => r.url === "http://127.0.0.1:41234/health");
    const synthReq = requests.find((r) => r.url === "http://127.0.0.1:41234/synthesize");
    assert.equal(healthReq.method, "GET");
    assert.equal(healthReq.headers["X-VCT-TTS-Token"], token);
    assert.equal(synthReq.method, "POST");
    assert.equal(synthReq.headers["X-VCT-TTS-Token"], token);
    assert.equal(synthReq.headers["Content-Type"], "application/json");

    const runningStatus = daemon.getStatus();
    assert.equal(runningStatus.running, true);
    assert.equal(runningStatus.pid, 51001);
    assert.equal(runningStatus.port, 41234);

    await daemon.synthesize({ text: "Second line", outputPath: "out/two.wav", cwd });
    assert.equal(spawns.length, 1);

    const stopRes = await daemon.stopServer();
    assert.equal(stopRes.ok, true);
    assert.equal(stopRes.stopped, true);
    assert.equal(stopRes.pid, 51001);

    const shutdownReq = requests.find((r) => r.url === "http://127.0.0.1:41234/shutdown");
    assert.equal(shutdownReq.method, "POST");
    assert.equal(shutdownReq.headers["X-VCT-TTS-Token"], token);
    assert.equal(daemon.getStatus().running, false);
    assert.deepEqual(await daemon.stopServer(), { ok: true, stopped: false, reason: "not_running" });
  } finally {
    await daemon.stopServer();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon managed_http - hot-swaps modelVariant between 0.6b and 0.1b on warm server", async () => {
  const cwd = createTempDir("vct-tts-hotswap-");
  const spawns = [];
  let activeChild = null;
  const { fetchFn, requests } = createMockFetch({ getActiveChild: () => activeChild });

  const daemon = createTtsDaemon({
    spawnFn: (command, args, opts) => {
      activeChild = createMockChild({ pid: 52001, readyPort: 42000 });
      spawns.push({ command, args, opts });
      return activeChild;
    },
    fetchFn,
    pythonResolver: async () => ({ ok: true, command: "/mock/python" }),
    scriptResolver: (rel) => path.join("/mock/root", rel),
    processRef: createFakeProcessRef()
  });

  try {
    await daemon.synthesize({ text: "Six hundred", outputPath: "a.wav", modelVariant: "0.6b", runtime: "onnx", cwd });
    assert.equal(daemon.getStatus().modelVariant, "0.6b");

    await daemon.synthesize({ text: "One hundred", outputPath: "b.wav", modelVariant: "0.1b", runtime: "onnx", cwd });
    assert.equal(daemon.getStatus().modelVariant, "0.1b");

    await daemon.synthesize({ text: "Back again", outputPath: "c.wav", modelVariant: "0.6b", runtime: "torch", cwd });
    assert.equal(daemon.getStatus().modelVariant, "0.6b");
    assert.equal(daemon.getStatus().runtime, "torch");
    assert.equal(spawns.length, 1);
    assert.deepEqual(requests.filter((r) => r.url.endsWith("/synthesize")).map((r) => r.body.modelVariant), ["0.6b", "0.1b", "0.6b"]);
  } finally {
    await daemon.stopServer();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon managed_http - idle timeout auto-shutdown and zero disables idle timer", async () => {
  const cwd = createTempDir("vct-tts-idle-");
  let activeChild = null;
  const spawns = [];
  const { fetchFn, requests } = createMockFetch({ getActiveChild: () => activeChild });

  const daemon = createTtsDaemon({
    spawnFn: (command, args, opts) => {
      activeChild = createMockChild({ pid: 53001, readyPort: 43000 });
      spawns.push({ command, args, opts });
      return activeChild;
    },
    fetchFn,
    pythonResolver: async () => ({ ok: true, command: "/mock/python" }),
    scriptResolver: (rel) => path.join("/mock/root", rel),
    processRef: createFakeProcessRef()
  });

  try {
    await daemon.synthesize({ text: "Auto idle test", outputPath: "idle.wav", config: { ttsIdleTimeoutMs: 35 }, cwd });
    assert.equal(daemon.getStatus().running, true);
    assert.equal(daemon.getStatus().idleTimeoutMs, 35);

    await waitFor(() => daemon.getStatus().running === false && requests.some((r) => r.url.endsWith("/shutdown")), { timeout: 2000 });
    assert.equal(daemon.getStatus().running, false);

    const scheduledDelays = [];
    const origSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn, delay, ...rest) => {
      scheduledDelays.push(delay);
      return origSetTimeout(fn, delay, ...rest);
    };
    try {
      await daemon.synthesize({ text: "Disabled idle test", outputPath: "noidle.wav", config: { ttsIdleTimeoutMs: 0 }, cwd });
    } finally {
      globalThis.setTimeout = origSetTimeout;
    }

    assert.equal(daemon.getStatus().running, true);
    assert.equal(daemon.getStatus().idleTimeoutMs, 0);
    assert.equal(scheduledDelays.includes(0), false);
    const secondArgs = spawns[1].args;
    assert.equal(secondArgs[secondArgs.indexOf("--idle-timeout-sec") + 1], "0");
  } finally {
    await daemon.stopServer();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon stopServer - falls back to SIGTERM and escalates to SIGKILL when unresponsive", async () => {
  const cwd = createTempDir("vct-tts-kill-");
  let activeChild = null;
  const { fetchFn } = createMockFetch({
    shutdownExitsChild: false,
    shutdownError: new Error("socket hang up"),
    getActiveChild: () => activeChild
  });

  const daemonSigterm = createTtsDaemon({
    spawnFn: () => {
      activeChild = createMockChild({ pid: 54001, readyPort: 44001, exitOnSigterm: true });
      return activeChild;
    },
    fetchFn,
    pythonResolver: async () => ({ ok: true, command: "/mock/python" }),
    scriptResolver: (rel) => path.join("/mock/root", rel),
    processRef: createFakeProcessRef(),
    shutdownGraceMs: 80
  });

  const daemonSigkill = createTtsDaemon({
    spawnFn: () => {
      activeChild = createMockChild({ pid: 54002, readyPort: 44002, exitOnSigterm: false, exitOnSigkill: true });
      return activeChild;
    },
    fetchFn,
    pythonResolver: async () => ({ ok: true, command: "/mock/python" }),
    scriptResolver: (rel) => path.join("/mock/root", rel),
    processRef: createFakeProcessRef(),
    shutdownGraceMs: 80
  });

  try {
    await daemonSigterm.synthesize({ text: "Sigterm test", outputPath: "t1.wav", cwd });
    const sigtermChild = activeChild;
    const res1 = await daemonSigterm.stopServer();
    assert.equal(res1.stopped, true);
    assert.deepEqual(sigtermChild.killSignals, ["SIGTERM"]);
    assert.equal(daemonSigterm.getStatus().running, false);

    await daemonSigkill.synthesize({ text: "Sigkill test", outputPath: "t2.wav", cwd });
    const sigkillChild = activeChild;
    const res2 = await daemonSigkill.stopServer();
    assert.equal(res2.stopped, true);
    assert.deepEqual(sigkillChild.killSignals, ["SIGTERM", "SIGKILL"]);
    assert.equal(daemonSigkill.getStatus().running, false);
  } finally {
    await daemonSigterm.stopServer();
    await daemonSigkill.stopServer();
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon external_http - uses ttsServerUrl without spawning/killing and rejects bad URLs", async () => {
  const cwd = createTempDir("vct-tts-ext-");
  const received = [];
  const server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => { body += chunk.toString("utf8"); });
    req.on("end", () => {
      received.push({ url: req.url, method: req.method, token: req.headers["x-vct-tts-token"], body: body ? JSON.parse(body) : null });
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, outputPath: "ext.wav", durationSec: 2.1, modelVariant: "0.1b", runtime: "onnx" }));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  let spawnCalls = 0;
  const daemon = createTtsDaemon({
    spawnFn: () => {
      spawnCalls += 1;
      throw new Error("spawnFn must not be called in external_http mode");
    },
    fetchFn: globalThis.fetch,
    processRef: createFakeProcessRef()
  });

  try {
    const res = await daemon.synthesize({
      text: "External TTS",
      outputPath: "ext.wav",
      modelVariant: "0.1b",
      runtime: "onnx",
      config: { ttsMode: "external_http", ttsServerUrl: `http://127.0.0.1:${port}/`, ttsServerToken: "ext-secret-token" },
      cwd
    });

    assert.equal(spawnCalls, 0);
    assert.equal(res.ok, true);
    assert.equal(res.durationSec, 2.1);
    assert.equal(received.length, 1);
    assert.equal(received[0].url, "/synthesize");
    assert.equal(received[0].method, "POST");
    assert.equal(received[0].token, "ext-secret-token");
    assert.equal(received[0].body.text, "External TTS");

    assert.deepEqual(await daemon.stopServer(), { ok: true, stopped: false, reason: "not_running" });
    assert.equal(received.length, 1);

    await assert.rejects(() => daemon.synthesize({ text: "Missing", outputPath: "x.wav", config: { ttsMode: "external_http" }, cwd }), { message: /external_http mode requires config\.ttsServerUrl/ });
    await assert.rejects(() => daemon.synthesize({ text: "Bad URL", outputPath: "x.wav", config: { ttsMode: "external_http", ttsServerUrl: "not-a-valid-url" }, cwd }), { message: /Invalid config\.ttsServerUrl/ });
    await assert.rejects(() => daemon.synthesize({ text: "Bad proto", outputPath: "x.wav", config: { ttsMode: "external_http", ttsServerUrl: "ftp://127.0.0.1:9999" }, cwd }), { message: /expected http: or https:/ });
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon oneshot, setupModels, and parameter validation", async () => {
  const cwd = createTempDir("vct-tts-oneshot-");
  const refPath = path.join(cwd, "ref.wav");
  const emptyRefPath = path.join(cwd, "empty.wav");
  fs.writeFileSync(refPath, "RIFFDATA", "utf8");
  fs.writeFileSync(emptyRefPath, "", "utf8");

  const pythonCalls = [];
  let spawnCalls = 0;
  const daemon = createTtsDaemon({
    spawnFn: () => {
      spawnCalls += 1;
      throw new Error("spawnFn must not be called in oneshot/setupModels");
    },
    fetchFn: async () => {
      throw new Error("fetchFn must not be called in oneshot/setupModels");
    },
    pythonRunner: async (scriptPath, args, opts) => {
      pythonCalls.push({ scriptPath, args, opts });
      return { ok: true, scriptPath, args };
    },
    processRef: createFakeProcessRef()
  });

  try {
    const oneshotRes = await daemon.synthesize({
      text: "Oneshot voice",
      outputPath: "out/oneshot.wav",
      modelVariant: "0.1b",
      runtime: "torch",
      speed: 1.25,
      referenceAudio: "ref.wav",
      referenceText: "Ref transcript",
      autoDownload: true,
      config: { ttsMode: "oneshot", ttsRepoDir: "/opt/audio8", ttsCacheDir: "/opt/cache" },
      cwd
    });
    assert.equal(spawnCalls, 0);
    assert.equal(oneshotRes.ok, true);
    assert.equal(pythonCalls.length, 1);
    assert.equal(pythonCalls[0].scriptPath.endsWith(path.join("tools", "python", "audio8_infer.py")), true);
    assert.deepEqual(pythonCalls[0].args, [
      "--text", "Oneshot voice",
      "--output", path.resolve(cwd, "out/oneshot.wav"),
      "--model", "0.1b",
      "--runtime", "torch",
      "--speed", "1.25",
      "--reference-audio", refPath,
      "--reference-text", "Ref transcript",
      "--repo-dir", "/opt/audio8",
      "--cache-dir", "/opt/cache",
      "--auto-download"
    ]);

    const setupRes = await daemon.setupModels({ modelVariant: "0.6b", runtime: "onnx", repoDir: "/repo/dir", cacheDir: "/cache/dir", cwd });
    assert.equal(setupRes.ok, true);
    assert.deepEqual(pythonCalls[1].args, ["--setup", "--model", "0.6b", "--runtime", "onnx", "--repo-dir", "/repo/dir", "--cache-dir", "/cache/dir"]);

    await assert.rejects(() => daemon.setupModels({ runtime: "vulkan", cwd }), { message: /Invalid TTS runtime/ });
    await assert.rejects(() => daemon.synthesize({ text: "  ", outputPath: "x.wav", cwd }), { message: /non-empty text/ });
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "", cwd }), { message: /non-empty outputPath/ });
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", speed: 0.25, cwd }), { message: /Invalid TTS speed/ });
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", speed: 4.1, cwd }), { message: /Invalid TTS speed/ });
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", referenceAudio: "ref.wav", cwd }), { message: /both referenceAudio and referenceText together/ });
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", referenceAudio: "missing.wav", referenceText: "Hi", cwd }), { message: /Reference audio file not found/ });
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", referenceAudio: "empty.wav", referenceText: "Hi", cwd }), { message: /must be a non-empty file/ });
    await assert.rejects(() => daemon.synthesize({ text: "Hi", outputPath: "x.wav", config: { ttsMode: "grpc" }, cwd }), { message: /Invalid ttsMode/ });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("createTtsDaemon process hooks - exit/SIGINT/SIGTERM trigger cleanup without duplicate listeners", async () => {
  const cwd = createTempDir("vct-tts-hooks-");
  const children = [];
  let activeChild = null;
  const { fetchFn } = createMockFetch({ getActiveChild: () => activeChild });
  const fakeProc = createFakeProcessRef(88888);

  const daemon = createTtsDaemon({
    spawnFn: () => {
      activeChild = createMockChild({ pid: 55000 + children.length, readyPort: 45000 + children.length });
      children.push(activeChild);
      return activeChild;
    },
    fetchFn,
    pythonResolver: async () => ({ ok: true, command: "/mock/python" }),
    scriptResolver: (rel) => path.join("/mock/root", rel),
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
    assert.equal(fakeProc.listenerCount("exit"), 1);
    assert.equal(fakeProc.listenerCount("SIGINT"), 1);
    assert.equal(fakeProc.listenerCount("SIGTERM"), 1);

    fakeProc.emit("SIGINT");
    assert.equal(children[1].killSignals.length, 1);
    assert.deepEqual(fakeProc.killCalls[0], { targetPid: 88888, sig: "SIGINT" });
    assert.equal(daemon.getStatus().running, false);
    assert.equal(fakeProc.listenerCount("exit"), 0);
    assert.equal(fakeProc.listenerCount("SIGINT"), 0);
    assert.equal(fakeProc.listenerCount("SIGTERM"), 0);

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
