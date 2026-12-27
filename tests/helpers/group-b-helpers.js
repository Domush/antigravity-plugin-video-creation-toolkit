import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { VctStore } from "../../lib/store.js";
import { createTools } from "../../lib/tools.js";

function createIsolatedEnv(tmpRoot) {
  return {
    VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json")
  };
}

function createWorkspaceStore(prefix, sessionId, extraToolsOpts = {}, setupFixtures = null) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  let store = null;
  try {
    const dbPath = path.join(tmpRoot, "vct.db");
    const worktree = path.join(tmpRoot, "project");
    fs.mkdirSync(worktree, { recursive: true });
    const env = {
      ...createIsolatedEnv(tmpRoot),
      ...(extraToolsOpts.extraEnv || {})
    };
    const { extraEnv: _unused, ...toolsOverrides } = extraToolsOpts;
    const fixtureData = setupFixtures ? setupFixtures(worktree) : {};
    store = new VctStore({ dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, env, cwd: worktree });
    const tools = createTools({
      store,
      getCwd: () => worktree,
      getSessionId: () => sessionId,
      env,
      ...toolsOverrides
    });
    return {
      tmpRoot,
      worktree,
      env,
      store,
      tools,
      ...fixtureData,
      cleanup() {
        store.close();
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      }
    };
  } catch (err) {
    if (store) store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    throw err;
  }
}

export function createTestToolsEnv(prefix, { binaryRunner, youtubeFetcher } = {}) {
  const defaultBinaryRunner = async (bin, args) => {
    if (bin.includes("ffprobe")) {
      return {
        stdout: JSON.stringify({
          format: { format_name: "mov,mp4", duration: "12.5", bit_rate: "2400000" },
          streams: [
            { codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1", pix_fmt: "yuv420p" },
            { codec_type: "audio", codec_name: "aac", sample_rate: "48000", channels: 2 }
          ]
        }),
        stderr: ""
      };
    }
    if (args.some((a) => String(a).includes("loudnorm="))) {
      return {
        stdout: "",
        stderr: JSON.stringify({
          input_i: "-16.10",
          input_tp: "-1.50",
          input_lra: "6.40",
          input_thresh: "-26.20",
          target_offset: "0.10"
        })
      };
    }
    if (args[0] && String(args[0]).endsWith("contact_sheet.mjs")) {
      const outIdx = args.indexOf("--out");
      const outArg = outIdx !== -1 ? args[outIdx + 1] : args[args.length - 1];
      fs.mkdirSync(path.dirname(outArg), { recursive: true });
      fs.writeFileSync(outArg, "png", "utf8");
      return {
        stdout: JSON.stringify({ ok: true, mode: "video_contact_sheet", outPath: outArg, stillsDir: null, stillPaths: [], shotCount: 0 }),
        stderr: ""
      };
    }
    const outArg = args[args.length - 1];
    fs.mkdirSync(path.dirname(outArg), { recursive: true });
    fs.writeFileSync(outArg, "png", "utf8");
    return { stdout: "", stderr: "" };
  };

  return createWorkspaceStore(
    prefix,
    "test-session",
    {
      binaryRunner: binaryRunner || defaultBinaryRunner,
      youtubeFetcher:
        youtubeFetcher ||
        (async (url) => ({
          videoId: "dfGifpSSCfM",
          url,
          title: "Sample Video",
          author: "Creator",
          lengthSeconds: 120,
          transcriptLanguage: "en",
          transcriptText: "Sample transcript text",
          transcriptSegments: []
        }))
    },
    (worktree) => {
      const mediaFile = path.join(worktree, "sample.mp4");
      fs.writeFileSync(mediaFile, "dummy-media-bytes", "utf8");
      return { mediaFile };
    }
  );
}

export function createScriptEnv(prefix = "vct-script-") {
  return createWorkspaceStore(prefix, "script-test-session");
}

export function createPipelineTestEnv(prefix, overrides = {}) {
  return createWorkspaceStore(
    prefix,
    "pipeline-test-session",
    {
      extraEnv: {
        VCT_AUDIOCPP_DIR: path.join(os.tmpdir(), "no-audiocpp"),
        VCT_TTS_CACHE_DIR: path.join(os.tmpdir(), "no-tts-cache")
      },
      ...overrides
    },
    (worktree) => {
      const mediaFile = path.join(worktree, "talking-head.mp4");
      const audioFile = path.join(worktree, "track.wav");
      fs.writeFileSync(mediaFile, "dummy-video", "utf8");
      fs.writeFileSync(audioFile, "dummy-audio", "utf8");
      return { mediaFile, audioFile };
    }
  );
}

export function createRenderTestEnv(prefix, { doctorReport, binaryRunner, nodeRunner, browserFinder } = {}) {
  const binaryCalls = [];
  const nodeCalls = [];
  const defaultReport = doctorReport || {
    runtimes: {
      node: { ok: true },
      ffmpeg: { ok: true },
      ffprobe: { ok: true },
      python: { ok: true },
      hyperframes: { ok: true },
      remotion: { ok: true },
      browser: { ok: true },
      blender: { ok: true }
    }
  };
  const ctx = createWorkspaceStore(
    prefix,
    "render-test-session",
    {
      doctorRunner: async () => defaultReport,
      browserFinder: browserFinder || (() => "/mock/chrome"),
      binaryRunner:
        binaryRunner ||
        (async (command, args) => {
          binaryCalls.push({ command, args });
          return { stdout: "render ok", stderr: "" };
        }),
      nodeRunner:
        nodeRunner ||
        (async (scriptPath, args) => {
          nodeCalls.push({ scriptPath, args });
          return { ok: true, renderer: "cdp", totalFrames: 90 };
        })
    },
    (worktree) => {
      const fixtures = {
        clipA: path.join(worktree, "clipA.mp4"),
        clipB: path.join(worktree, "clipB.mp4"),
        still: path.join(worktree, "frame.png"),
        concatTxt: path.join(worktree, "list.txt"),
        audio: path.join(worktree, "voice.wav"),
        captions: path.join(worktree, "subs.srt"),
        htmlScene: path.join(worktree, "scene.html"),
        mjsScript: path.join(worktree, "sketch.mjs"),
        jsScript: path.join(worktree, "scene.js"),
        tsxEntry: path.join(worktree, "Root.tsx"),
        blendFile: path.join(worktree, "hardware.blend"),
        blenderPy: path.join(worktree, "render_rig.py"),
        hfDir: path.join(worktree, "hf_project")
      };
      for (const [k, filePath] of Object.entries(fixtures)) {
        if (k === "hfDir") {
          fs.mkdirSync(filePath, { recursive: true });
          fs.writeFileSync(path.join(filePath, "index.html"), "<html></html>", "utf8");
        } else {
          fs.writeFileSync(filePath, `dummy-${k}`, "utf8");
        }
      }
      return { fixtures };
    }
  );
  return { ...ctx, binaryCalls, nodeCalls };
}

export function runNodeCli(scriptPath, args, cwd) {
  return spawnSync(process.execPath, [scriptPath, ...args], {
    cwd,
    encoding: "utf8",
    timeout: 60000
  });
}

export function setupBrowserCaptureMock(tmpRoot, pngBuffer) {
  const htmlFile = path.join(tmpRoot, "comp.html");
  const outPng = path.join(tmpRoot, "shot.png");
  const pwModule = path.join(tmpRoot, "pw_mock.mjs");
  fs.writeFileSync(htmlFile, "<html><body></body></html>", "utf8");
  const events = { viewports: [], seekArgs: [], hfSeeks: [], tlCalls: [], closed: false };
  const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  const prevWin = Object.getOwnPropertyDescriptor(globalThis, "window");
  const prevRaf = Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame");
  globalThis.__vctTestCapture = { events, png: pngBuffer };
  fs.writeFileSync(
    pwModule,
    [
      'import fs from "node:fs";',
      "export const chromium = { async launch() { return { async newPage(opts) { globalThis.__vctTestCapture.events.viewports.push(opts.viewport);",
      "  return { async goto() {}, async setViewportSize(vp) { globalThis.__vctTestCapture.events.viewports.push(vp); },",
      "    async evaluate(fn, arg) { return await fn(arg); },",
      "    async screenshot({ path: p }) { fs.writeFileSync(p, globalThis.__vctTestCapture.png); } }; },",
      "  async close() { globalThis.__vctTestCapture.events.closed = true; } }; } };"
    ].join("\n"),
    "utf8"
  );
  const attrs = { "data-width": "720", "data-height": "1280", "data-fps": "60" };
  globalThis.document = {
    querySelector: (sel) => (sel === "[data-composition-id]" ? { getAttribute: (k) => attrs[k] ?? null } : null),
    fonts: { ready: Promise.resolve() }
  };
  globalThis.window = {
    __VCT_ADVANCE_FRAME: async (frame, ts, fps) => { events.seekArgs.push({ frame, ts, fps }); },
    __timelines: [
      { pause: (t, s) => events.tlCalls.push(["pause", t, s]) },
      { seek: (t) => events.tlCalls.push(["seek", t]) }
    ],
    __hf: { seek: async (t) => { events.hfSeeks.push(t); } }
  };
  globalThis.requestAnimationFrame = (cb) => { cb(0); return 1; };
  return {
    htmlFile,
    outPng,
    pwModule,
    events,
    restore() {
      delete globalThis.__vctTestCapture;
      for (const [key, desc] of [["document", prevDoc], ["window", prevWin], ["requestAnimationFrame", prevRaf]]) {
        if (desc) Object.defineProperty(globalThis, key, desc);
        else Reflect.deleteProperty(globalThis, key);
      }
    }
  };
}

export async function waitFor(predicate, timeoutMs = 3000, description = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for ${description}`);
    }
    await new Promise((r) => setImmediate(r));
  }
}

export async function withMcpServer(fn, { extraEnv = {}, useDbPathOverride = true } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-mcp-"));
  const tmpDbPath = path.join(tmpDir, "vct-test.db");
  const serverPath = path.resolve("server.js");
  const isolatedEnv = {
    ...createIsolatedEnv(tmpDir),
    VCT_AUDIOCPP_DIR: path.join(tmpDir, "no-audiocpp"),
    VCT_TTS_CACHE_DIR: path.join(tmpDir, "no-tts-cache")
  };
  const childEnv = { ...process.env, ...isolatedEnv };
  if (useDbPathOverride) childEnv.VCT_DB_PATH = tmpDbPath;
  else delete childEnv.VCT_DB_PATH;
  for (const k of [
    "ANTIGRAVITY_PROJECT_ROOT",
    "VCT_WORKSPACE_DIR",
    "ANTIGRAVITY_ROOT_CONVERSATION_ID",
    "ANTIGRAVITY_PARENT_CONVERSATION_ID",
    "ANTIGRAVITY_CONVERSATION_ID",
    "CONVERSATION_ID"
  ]) {
    delete childEnv[k];
  }
  Object.assign(childEnv, extraEnv);

  const child = spawn(process.execPath, [serverPath], { stdio: ["pipe", "pipe", "pipe"], env: childEnv });
  const rl = readline.createInterface({ input: child.stdout, terminal: false });
  const stderrChunks = [];
  child.stderr.on("data", (chunk) => stderrChunks.push(chunk.toString("utf8")));

  const queuedResponses = [];
  const waiters = [];
  let parseError = null;

  function flushWaiters() {
    for (let i = 0; i < waiters.length; i += 1) {
      const waiter = waiters[i];
      if (parseError) {
        waiters.splice(i, 1);
        i -= 1;
        clearTimeout(waiter.timer);
        waiter.reject(parseError);
        continue;
      }
      const idx = queuedResponses.findIndex((r) => r.id === waiter.id);
      if (idx !== -1) {
        const [match] = queuedResponses.splice(idx, 1);
        waiters.splice(i, 1);
        i -= 1;
        clearTimeout(waiter.timer);
        waiter.resolve(match);
      }
    }
  }

  rl.on("line", (line) => {
    if (line.trim()) {
      try {
        queuedResponses.push(JSON.parse(line));
      } catch (err) {
        parseError = new Error(`Malformed JSON on server stdout: ${line} (${err.message})`);
      }
      flushWaiters();
    }
  });

  const send = (msg) => child.stdin.write(JSON.stringify(msg) + "\n");
  const sendRaw = (rawLine) => child.stdin.write(rawLine);
  const waitForResponse = (id, timeoutMs = 8000) => {
    if (parseError) return Promise.reject(parseError);
    const existingIdx = queuedResponses.findIndex((r) => r.id === id);
    if (existingIdx !== -1) {
      const [match] = queuedResponses.splice(existingIdx, 1);
      return Promise.resolve(match);
    }
    return new Promise((resolve, reject) => {
      const entry = { id, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const idx = waiters.indexOf(entry);
        if (idx !== -1) waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for id ${String(id)}: ${stderrChunks.join("")}`));
      }, timeoutMs);
      waiters.push(entry);
    });
  };

  try {
    await fn({ tmpDir, tmpDbPath, env: isolatedEnv, send, sendRaw, waitForResponse, stderrChunks });
  } finally {
    rl.close();
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => {
        let killTimer;
        let exitTimer;
        const finish = () => {
          clearTimeout(killTimer);
          clearTimeout(exitTimer);
          child.removeListener("exit", finish);
          resolve();
        };
        child.once("exit", finish);
        killTimer = setTimeout(() => child.kill(), 300);
        exitTimer = setTimeout(finish, 2000);
        child.stdin.end();
      });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
