import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { PassThrough } from "node:stream";
import { buildJianyingDraft, writeJianyingDraft } from "../lib/jianying.js";
import { buildRenderPlan, escapeFfmpegSubtitlePath, parseResolution } from "../lib/render-adapters.js";
import {
  buildMuxArgs,
  buildVirtualClockInitScript,
  parseCanvasRenderArgs,
  parseResolutionString,
  resolveEntryUrl
} from "../tools/node/canvas_render.mjs";
import { VctStore } from "../lib/store.js";
import { createTools } from "../lib/tools.js";
import { startMcpServer } from "../lib/mcp-server.js";

function createRenderTestEnv(prefix, { doctorReport, binaryRunner, nodeRunner, browserFinder } = {}) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dbPath = path.join(tmpRoot, "vct.db");
  const worktree = path.join(tmpRoot, "project");
  fs.mkdirSync(worktree, { recursive: true });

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

  const env = { VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"), VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"), VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json") };
  const store = new VctStore({ dbPath, globalDbPath: env.VCT_GLOBAL_DB_PATH, env, cwd: worktree });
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

  const binaryCalls = [];
  const nodeCalls = [];
  const tools = createTools({
    store,
    getCwd: () => worktree,
    getSessionId: () => "render-test-session",
    env,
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
  });

  return {
    tmpRoot,
    worktree,
    fixtures,
    store,
    tools,
    binaryCalls,
    nodeCalls,
    cleanup() {
      store.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  };
}

test("lib/jianying.js - builds and writes JianYing draft JSON files and rejects invalid inputs", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-jianying-"));
  try {
    const draft = writeJianyingDraft({
      name: "Launch Cut v1",
      outDir: tmpRoot,
      videoPath: path.join(tmpRoot, "render.mp4"),
      width: 1080,
      height: 1920,
      fps: 60,
      durationSec: 6.5,
      storyboardShots: [{ title: "Hook", durationSec: 2.5 }, { title: "Demo", durationSec: 4 }, { title: "   " }],
      captionsPath: path.join(tmpRoot, "captions.srt")
    });

    assert.equal(draft.draftDir, path.join(tmpRoot, "launch-cut-v1.jianying"));
    assert.equal(fs.existsSync(draft.draftContentPath), true);
    assert.equal(fs.existsSync(draft.draftMetaPath), true);

    const diskContent = JSON.parse(fs.readFileSync(draft.draftContentPath, "utf8"));
    const diskMeta = JSON.parse(fs.readFileSync(draft.draftMetaPath, "utf8"));

    assert.equal(diskContent.version, 360000);
    assert.equal(diskContent.fps, 60);
    assert.equal(diskContent.duration, 6_500_000);
    assert.deepEqual(diskContent.canvas_config, { width: 1080, height: 1920, ratio: "9:16" });
    assert.equal(diskContent.materials.videos[0].material_name, "render.mp4");
    assert.equal(diskContent.materials.texts.length, 2);
    assert.equal(diskContent.materials.subtitles.length, 1);
    assert.equal(diskContent.tracks.length, 2);
    assert.deepEqual(diskContent.tracks[1].segments[0].target_timerange, { start: 0, duration: 2_500_000 });
    assert.deepEqual(diskContent.tracks[1].segments[1].target_timerange, { start: 2_500_000, duration: 4_000_000 });
    assert.equal(diskMeta.draft_id, diskContent.id);
    assert.equal(diskMeta.tm_duration, 6_500_000);

    const validBase = { name: "ok", outDir: tmpRoot, videoPath: path.join(tmpRoot, "v.mp4") };
    for (const bad of [
      { ...validBase, name: "  " },
      { ...validBase, outDir: "" },
      { ...validBase, videoPath: null },
      { ...validBase, width: 63 },
      { ...validBase, width: 100.5 },
      { ...validBase, height: 32 },
      { ...validBase, fps: 0 },
      { ...validBase, fps: -30 },
      { ...validBase, durationSec: 0 },
      { ...validBase, durationSec: Number.POSITIVE_INFINITY }
    ]) {
      assert.throws(() => buildJianyingDraft(bad), TypeError);
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("lib/render-adapters.js - builds deterministic plans for all 6 engines and enforces negative-path checks", () => {
  const ctx = createRenderTestEnv("vct-adapters-");
  const { worktree, fixtures } = ctx;
  try {
    assert.deepEqual(parseResolution(" 1080x1920 "), { width: 1080, height: 1920, normalized: "1080x1920" });
    assert.equal(escapeFfmpegSubtitlePath("C:\\sub's\\test.srt"), "C\\:/sub'\\\\\\''s/test.srt");

    const ffSingle = buildRenderPlan({
      engine: "ffmpeg", cwd: worktree, entry: "clipA.mp4", outPath: "out/single.mp4",
      resolution: "1280x720", fps: 24, previewSeconds: 4, audioPath: "voice.wav", captionsPath: "subs.srt"
    });
    assert.equal(ffSingle.runnerKind, "binary");
    assert.equal(ffSingle.command, "ffmpeg");
    assert.ok(ffSingle.args.some((a) => a.includes("setsar=1") && a.includes("subtitles='")));
    assert.deepEqual(ffSingle.args.slice(-3), ["-t", "4", path.join(worktree, "out", "single.mp4")]);

    const ffMulti = buildRenderPlan({
      engine: "ffmpeg", cwd: worktree, inputs: ["clipA.mp4", "frame.png"], outPath: "out/multi.mp4",
      resolution: "1920x1080", fps: 30, durationSec: 5, captionsPath: "subs.srt"
    });
    const fcIdx = ffMulti.args.indexOf("-filter_complex");
    assert.notEqual(fcIdx, -1);
    assert.ok(ffMulti.args[fcIdx + 1].includes("[0:v]scale=1920:1080") && ffMulti.args[fcIdx + 1].includes("setsar=1[v1]"));
    assert.ok(ffMulti.args[fcIdx + 1].includes("[v0][v1]concat=n=2:v=1:a=0,subtitles='"));

    const hfPlan = buildRenderPlan({
      engine: "hyperframes", cwd: worktree, entry: "hf_project", outPath: "out/hf.mp4",
      previewSeconds: 6, platform: "win32"
    });
    assert.equal(hfPlan.command, "npx.cmd");
    assert.deepEqual(hfPlan.args, ["--no-install", "hyperframes", "render", "--output", path.join(worktree, "out", "hf.mp4"), "--fps", "30", "--resolution", "landscape", "--start", "0", "--end", "6", fixtures.hfDir]);
    for (const f of ["--width", "--height", "--duration"]) assert.equal(hfPlan.args.includes(f), false);
    const hfComp = path.join(fixtures.hfDir, "compositions", "intro.html");
    fs.mkdirSync(path.dirname(hfComp), { recursive: true });
    fs.writeFileSync(hfComp, "<html></html>", "utf8");
    const hfHtml = buildRenderPlan({
      engine: "hyperframes", cwd: worktree, entry: "hf_project/compositions/intro.html",
      outPath: "out/hf-comp.mp4", resolution: "1280x720", durationSec: 9, platform: "linux"
    });
    assert.equal(hfHtml.command, "npx");
    assert.deepEqual(hfHtml.args, ["--no-install", "hyperframes", "render", "-c", "compositions/intro.html", "--output", path.join(worktree, "out", "hf-comp.mp4"), "--fps", "30", "--start", "0", "--end", "9", fixtures.hfDir]);
    assert.equal(hfHtml.args.includes("--resolution"), false);

    const remPlan = buildRenderPlan({
      engine: "remotion", cwd: worktree, entry: "Root.tsx", composition: "HeroPromo",
      outPath: "out/rem.mp4", fps: 30, previewSeconds: 3, platform: "linux"
    });
    assert.equal(remPlan.command, "npx");
    assert.equal(remPlan.composition, "HeroPromo");
    assert.ok(remPlan.args.includes("--frames=0-89"));

    const p5Html = buildRenderPlan({
      engine: "p5", cwd: worktree, entry: "scene.html", outPath: "out/p5.mp4",
      previewSeconds: 5, audioPath: "voice.wav", browserFinder: () => "/bin/chrome"
    });
    assert.equal(p5Html.runnerKind, "nodeScript");
    assert.equal(p5Html.scriptRelPath, "tools/node/canvas_render.mjs");
    assert.equal(p5Html.entryMode, "html-canvas");
    assert.ok(p5Html.args.includes("--browser") && p5Html.args.includes("/bin/chrome"));
    assert.ok(p5Html.args.includes("--audio") && p5Html.args.includes(fixtures.audio));

    const p5Mjs = buildRenderPlan({ engine: "p5", cwd: worktree, entry: "sketch.mjs", outPath: "out/p5.mp4", durationSec: 4 });
    assert.equal(p5Mjs.runnerKind, "binary");
    assert.equal(p5Mjs.command, process.execPath);
    assert.equal(p5Mjs.entryMode, "node-script");

    const threeUrl = buildRenderPlan({
      engine: "threejs", cwd: worktree, entry: "https://localhost:3000/scene.html",
      outPath: "out/three.mp4", browserFinder: () => null
    });
    assert.equal(threeUrl.runnerKind, "nodeScript");
    assert.equal(threeUrl.args[1], "https://localhost:3000/scene.html");

    const threeJs = buildRenderPlan({ engine: "threejs", cwd: worktree, entry: "scene.js", outPath: "out/three.mp4" });
    assert.equal(threeJs.runnerKind, "binary");
    assert.equal(threeJs.entryMode, "node-script");

    const blendPlan = buildRenderPlan({
      engine: "blender", cwd: worktree, entry: "hardware.blend", outPath: "out/blend.mp4",
      fps: 30, previewSeconds: 2, config: { blenderPath: "/opt/blender" }
    });
    assert.equal(blendPlan.command, "/opt/blender");
    assert.equal(blendPlan.entryMode, "blend-file");
    assert.deepEqual(blendPlan.args, ["-b", fixtures.blendFile, "-o", path.join(worktree, "out", "blend.mp4"), "-F", "FFMPEG", "-s", "1", "-e", "60", "-a"]);

    const blendPy = buildRenderPlan({
      engine: "blender", cwd: worktree, entry: "render_rig.py", outPath: "out/blend-py.mp4",
      previewSeconds: 3, config: { blenderPath: "/opt/blender" }
    });
    assert.equal(blendPy.entryMode, "python-script");
    assert.deepEqual(blendPy.args.slice(0, 4), ["-b", "-P", fixtures.blenderPy, "--"]);

    assert.throws(() => parseResolution("63x1080"), TypeError);
    assert.throws(() => parseResolution("16385x1080"), TypeError);
    for (const bad of [
      { engine: "premiere", entry: "clipA.mp4", outPath: "o.mp4" },
      { engine: "ffmpeg", entry: "clipA.mp4", outPath: "" },
      { engine: "ffmpeg", entry: 123, outPath: "o.mp4" },
      { engine: "ffmpeg", inputs: "clipA.mp4", outPath: "o.mp4" },
      { engine: "ffmpeg", inputs: [], outPath: "o.mp4" },
      { engine: "ffmpeg", entry: "clipA.mp4", outPath: "o.mp4", audioPath: 42 },
      { engine: "ffmpeg", entry: "clipA.mp4", outPath: "o.mp4", captionsPath: [] },
      { engine: "p5", entry: "clipA.mp4", outPath: "o.mp4" },
      { engine: "hyperframes", entry: "clipA.mp4", outPath: "o.mp4" },
      { engine: "blender", entry: "clipA.mp4", outPath: "o.mp4" }
    ]) {
      assert.throws(() => buildRenderPlan({ cwd: worktree, ...bad }), TypeError);
    }
    assert.throws(() => buildRenderPlan({ engine: "ffmpeg", cwd: worktree, entry: "missing.mp4", outPath: "o.mp4" }), /Render entry not found/);
    assert.throws(() => buildRenderPlan({ engine: "ffmpeg", cwd: worktree, entry: "clipA.mp4", outPath: "o.mp4", audioPath: "missing.wav" }), /Audio file not found/);
    assert.throws(() => buildRenderPlan({ engine: "ffmpeg", cwd: worktree, entry: "clipA.mp4", outPath: "o.mp4", captionsPath: "missing.srt" }), /Captions file not found/);
  } finally {
    ctx.cleanup();
  }
});

test("tools/node/canvas_render.mjs - validates CLI args, strict numbers, bounds, URLs, and mux args", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-canvas-args-"));
  const htmlFile = path.join(tmpRoot, "scene.html");
  const audioFile = path.join(tmpRoot, "bgm.wav");
  fs.writeFileSync(htmlFile, "<canvas></canvas>", "utf8");
  fs.writeFileSync(audioFile, "wav", "utf8");

  try {
    assert.deepEqual(parseCanvasRenderArgs(["--help"]), { help: true });
    const parsed = parseCanvasRenderArgs([
      "--entry", htmlFile, "--out", path.join(tmpRoot, "out.mp4"),
      "--resolution", "1080x1920", "--fps", "60", "--duration", "8", "--preview-seconds", "2.5", "--audio", audioFile
    ]);
    assert.equal(parsed.help, false);
    assert.equal(parsed.width, 1080);
    assert.equal(parsed.height, 1920);
    assert.equal(parsed.fps, 60);
    assert.equal(parsed.durationSec, 2.5);
    assert.equal(parsed.totalFrames, 150);
    assert.equal(parsed.audioPath, audioFile);
    assert.equal(resolveEntryUrl("https://example.com/demo.html"), "https://example.com/demo.html");
    assert.deepEqual(parseResolutionString("1920x1080"), { width: 1920, height: 1080 });

    const mux = buildMuxArgs({ framesDir: tmpRoot, fps: 30, outPath: path.join(tmpRoot, "out.mp4"), audioPath: audioFile });
    assert.deepEqual(mux.slice(0, 5), ["-y", "-framerate", "30", "-i", path.join(tmpRoot, "frame_%06d.png")]);
    assert.ok(mux.includes("-c:a") && mux.includes("-shortest"));
    assert.ok(buildVirtualClockInitScript().includes("__VCT_ADVANCE_FRAME"));

    assert.throws(() => parseCanvasRenderArgs(["--out", "out.mp4"]), /--entry is required/);
    assert.throws(() => parseCanvasRenderArgs(["--entry", htmlFile]), /--out is required/);
    for (const flagPair of [
      ["--fps", "30abc"], ["--fps", "0"], ["--fps", "241"], ["--duration", "0"],
      ["--preview-seconds", "-2"], ["--resolution", "63x1080"], ["--resolution", "16385x1080"]
    ]) {
      assert.throws(() => parseCanvasRenderArgs(["--entry", htmlFile, "--out", "o.mp4", ...flagPair]), TypeError);
    }
    assert.throws(() => parseCanvasRenderArgs(["--entry", "ftp://example.com/a.html", "--out", "o.mp4"]), /Unsupported --entry URL protocol/);
    assert.throws(() => parseCanvasRenderArgs(["--entry", path.join(tmpRoot, "missing.html"), "--out", "o.mp4"]), /Entry HTML file not found/);
    assert.throws(() => parseCanvasRenderArgs(["--entry", htmlFile, "--out", "o.mp4", "--audio", path.join(tmpRoot, "missing.wav")]), /Audio file not found/);
    assert.throws(() => parseCanvasRenderArgs(["--entry", htmlFile, "--out", "o.mp4", "--unknown-flag"]));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("vct_render - enforces gates, fallback hints, SQLite ok/error jobs, JianYing export, and input types", async () => {
  const brandGateCtx = createRenderTestEnv("vct-render-brandgate-");
  try {
    await assert.rejects(
      () => brandGateCtx.tools.vct_render({ engine: "ffmpeg", entry: "clipA.mp4", previewSeconds: 3 }),
      /Brand gate blocked vct_render/
    );
  } finally {
    brandGateCtx.cleanup();
  }

  const sbGateCtx = createRenderTestEnv("vct-render-sbgate-");
  try {
    await sbGateCtx.tools.vct_brand({ action: "init", templateId: "neutral", activeEngine: "p5" });
    await assert.rejects(() => sbGateCtx.tools.vct_render({ engine: "p5", entry: "scene.html" }), /Storyboard gate blocked full render/);
    await assert.rejects(() => sbGateCtx.tools.vct_render({ engine: "p5", entry: "scene.html", previewSeconds: 11 }), /Storyboard gate blocked full render/);

    const smokeRes = await sbGateCtx.tools.vct_render({ engine: "p5", entry: "scene.html", previewSeconds: 5 });
    assert.equal(smokeRes.isSmokeTest, true);
    assert.equal(smokeRes.engine, "p5");
    assert.ok(smokeRes.outPath.endsWith("scene_smoke.mp4"));
    assert.equal(sbGateCtx.nodeCalls.length, 1);

    await sbGateCtx.tools.vct_storyboard({ action: "save_shots", shots: [{ title: "Intro Beat", durationSec: 4 }] });
    const fullRes = await sbGateCtx.tools.vct_render({
      engine: "ffmpeg", entry: "clipA.mp4", outPath: "renders/final.mp4", durationSec: 4,
      captionsPath: "subs.srt", exportJianying: true, jianyingName: "Final Edit"
    });
    assert.equal(fullRes.isSmokeTest, false);
    assert.equal(fullRes.outPath, path.join(sbGateCtx.worktree, "renders", "final.mp4"));
    assert.equal(fs.existsSync(fullRes.jianying.draftContentPath), true);
    assert.equal(fs.existsSync(fullRes.jianying.draftMetaPath), true);

    const status = await sbGateCtx.tools.vct_status({ limit: 10 });
    const renderJobs = status.jobs.filter((j) => j.tool === "vct_render");
    assert.equal(renderJobs.length, 2);
    assert.equal(renderJobs[0].engine, "ffmpeg");
    assert.equal(renderJobs[0].status, "ok");

    for (const badArgs of [
      { engine: "aftereffects", entry: "clipA.mp4" },
      { engine: "ffmpeg", entry: 123 },
      { engine: "ffmpeg", entry: "clipA.mp4", outPath: 123 },
      { engine: "ffmpeg", entry: "clipA.mp4", jianyingName: 123 },
      { engine: "remotion", entry: "Root.tsx", composition: [] },
      { engine: "ffmpeg", entry: "clipA.mp4", exportJianying: "yes" },
      { engine: "ffmpeg", inputs: "clipA.mp4" },
      { engine: "ffmpeg", entry: "clipA.mp4", previewSeconds: 0 }
    ]) {
      await assert.rejects(() => sbGateCtx.tools.vct_render(badArgs), TypeError);
    }
  } finally {
    sbGateCtx.cleanup();
  }

  const missingRtCtx = createRenderTestEnv("vct-render-missingrt-", {
    doctorReport: {
      runtimes: { node: { ok: true }, ffmpeg: { ok: true }, browser: { ok: true }, blender: { ok: false }, hyperframes: { ok: true }, remotion: { ok: false } }
    }
  });
  try {
    await missingRtCtx.tools.vct_brand({ action: "init", templateId: "neutral" });
    await assert.rejects(
      () => missingRtCtx.tools.vct_render({ engine: "blender", entry: "hardware.blend", previewSeconds: 2 }),
      (err) =>
        err.message.includes('Required runtime missing for engine "blender"') &&
        err.message.includes("Run vct_doctor and install:") &&
        err.message.includes('Available fallback engine: "threejs"')
    );
    assert.equal(missingRtCtx.binaryCalls.length, 0);
    assert.equal((await missingRtCtx.tools.vct_status({ limit: 5 })).jobs.filter((j) => j.tool === "vct_render").length, 0);
  } finally {
    missingRtCtx.cleanup();
  }

  const failingExecCtx = createRenderTestEnv("vct-render-execfail-", {
    binaryRunner: async () => {
      throw new Error("ffmpeg exited with code 1");
    }
  });
  try {
    await failingExecCtx.tools.vct_brand({ action: "init", templateId: "neutral" });
    await assert.rejects(() => failingExecCtx.tools.vct_render({ engine: "ffmpeg", entry: "clipA.mp4", previewSeconds: 2 }), /ffmpeg exited with code 1/);
    const errJobs = (await failingExecCtx.tools.vct_status({ limit: 5 })).jobs.filter((j) => j.tool === "vct_render");
    assert.equal(errJobs.length, 1);
    assert.equal(errJobs[0].status, "error");
    const errMeta = JSON.parse(errJobs[0].metadata_json);
    assert.equal(errMeta.isSmokeTest, true);
    assert.equal(errMeta.previewSeconds, 2);
    assert.match(errMeta.error, /ffmpeg exited with code 1/);
  } finally {
    failingExecCtx.cleanup();
  }
});

test("MCP JSON-RPC E2E - dispatches vct_route and vct_render via startMcpServer with deterministic runners", async () => {
  const ctx = createRenderTestEnv("vct-mcp-phase4-");
  const input = new PassThrough();
  const output = new PassThrough();
  const rl = readline.createInterface({ input: output, terminal: false });
  const responses = new Map();
  const waiters = new Map();

  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (waiters.has(msg.id)) {
      const resolve = waiters.get(msg.id);
      waiters.delete(msg.id);
      resolve(msg);
    } else {
      responses.set(msg.id, msg);
    }
  });

  function callRpc(id, method, params) {
    const p = new Promise((resolve) => {
      if (responses.has(id)) {
        const hit = responses.get(id);
        responses.delete(id);
        resolve(hit);
      } else {
        waiters.set(id, resolve);
      }
    });
    input.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    return p;
  }

  let activeCwd = ctx.worktree;
  let activeSession = "mcp-phase4";
  startMcpServer({
    store: ctx.store,
    tools: ctx.tools,
    pkgVersion: JSON.parse(fs.readFileSync(path.resolve(import.meta.dirname, "..", "package.json"), "utf8")).version,
    setCwd: (next) => { activeCwd = next; },
    setSessionId: (next) => { activeSession = next; },
    input,
    output
  });

  try {
    const initRes = await callRpc(1, "initialize", { rootPath: ctx.worktree, sessionId: "rpc-p4-sess" });
    assert.equal(initRes.result.serverInfo.name, "vct");
    assert.equal(activeCwd, ctx.worktree);
    assert.equal(activeSession, "rpc-p4-sess");

    const listRes = await callRpc(2, "tools/list", {});
    const toolNames = listRes.result.tools.map((t) => t.name);
    assert.ok(toolNames.includes("vct_route"));
    assert.ok(toolNames.includes("vct_render"));

    const routeRes = await callRpc(3, "tools/call", {
      name: "vct_route",
      arguments: { action: "recommend", contentType: "3d-physics", aesthetic: "rapier" }
    });
    assert.equal(routeRes.result.isError, false);
    assert.ok(routeRes.result.content[0].text.includes("`threejs`"));

    const blockedRender = await callRpc(4, "tools/call", {
      name: "vct_render",
      arguments: { engine: "ffmpeg", entry: "clipA.mp4", previewSeconds: 2 }
    });
    assert.equal(blockedRender.result.isError, true);
    assert.ok(blockedRender.result.content[0].text.includes("Brand gate blocked vct_render"));

    await ctx.tools.vct_brand({ action: "init", templateId: "neutral" });
    const smokeRender = await callRpc(5, "tools/call", {
      name: "vct_render",
      arguments: { engine: "ffmpeg", entry: "clipA.mp4", previewSeconds: 2 }
    });
    assert.equal(smokeRender.result.isError, false);
    assert.ok(smokeRender.result.content[0].text.includes("Smoke Test (2s)"));
  } finally {
    rl.close();
    input.end();
    ctx.cleanup();
  }
});
