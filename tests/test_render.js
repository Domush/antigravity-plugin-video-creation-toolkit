import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { PassThrough } from "node:stream";
import { buildJianyingDraft, writeJianyingDraft } from "../lib/jianying.js";
import {
  buildRenderPlan,
  escapeFfmpegSubtitlePath,
  executeRenderPlan,
  parseResolution,
  resolveRenderTimeoutMs
} from "../lib/render-adapters.js";
import {
  mapAspectRatioToResolution,
  resolveProfileViewport,
  resolveRenderResolution,
  validateBeatSyncInputs
} from "../lib/render-resolution.js";
import { startMcpServer } from "../lib/mcp-server.js";
import { createRenderTestEnv } from "./helpers/group-b-helpers.js";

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
      { engine: "remotion", entry: "Root.tsx", outPath: "o.mp4" },
      { engine: "template", entry: "scene.html", outPath: "o.mp4" },
      { engine: "ffmpeg", entry: "clipA.mp4", outPath: "" },
      { engine: "ffmpeg", entry: 123, outPath: "o.mp4" },
      { engine: "ffmpeg", inputs: "clipA.mp4", outPath: "o.mp4" },
      { engine: "ffmpeg", inputs: [], outPath: "o.mp4" },
      { engine: "ffmpeg", entry: "clipA.mp4", outPath: "o.mp4", audioPath: 42 },
      { engine: "ffmpeg", entry: "clipA.mp4", outPath: "o.mp4", captionsPath: [] },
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

test("vct_render - enforces gates, fallback hints, SQLite ok/error jobs, JianYing export, and input types", async () => {
  const brandGateCtx = createRenderTestEnv("vct-render-brandgate-");
  try {
    await assert.rejects(
      () => brandGateCtx.tools.vct_render({ engine: "ffmpeg", entry: "clipA.mp4", previewSeconds: 3 }),
      /Profile gate blocked vct_render/
    );
  } finally {
    brandGateCtx.cleanup();
  }

  const sbGateCtx = createRenderTestEnv("vct-render-sbgate-");
  try {
    await sbGateCtx.tools.vct_brand({ action: "init", bundle: "neutral", activeEngine: "hyperframes" });
    await assert.rejects(() => sbGateCtx.tools.vct_render({ engine: "hyperframes", entry: "hf_project" }), /Storyboard gate blocked full render/);
    await assert.rejects(() => sbGateCtx.tools.vct_render({ engine: "hyperframes", entry: "hf_project", previewSeconds: 11 }), /Storyboard gate blocked full render/);

    const smokeRes = await sbGateCtx.tools.vct_render({ engine: "hyperframes", entry: "hf_project", previewSeconds: 5 });
    assert.equal(smokeRes.isSmokeTest, true);
    assert.equal(smokeRes.engine, "hyperframes");
    assert.ok(smokeRes.outPath.endsWith("hf_project_smoke.mp4"));
    assert.equal(sbGateCtx.binaryCalls.length >= 1, true);

    await sbGateCtx.tools.vct_storyboard({ action: "save_shots", shots: [{ title: "Intro Beat", durationSec: 4 }] });
    const fullRes = await sbGateCtx.tools.vct_render({
      engine: "ffmpeg", entry: "clipA.mp4", outPath: "renders/final.mp4", durationSec: 4,
      captionsPath: "subs.srt", exportJianying: true, jianyingName: "Final Edit"
    });
    assert.equal(fullRes.isSmokeTest, false);
    assert.equal(fullRes.outPath, path.join(sbGateCtx.worktree, "renders", "final.mp4"));
    assert.equal(fs.existsSync(fullRes.jianying.draftContentPath), true);
    assert.equal(fs.existsSync(fullRes.jianying.draftMetaPath), true);

    const status = await sbGateCtx.tools.vct_system({ action: "job_list", limit: 10 });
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
      runtimes: { node: { ok: true }, ffmpeg: { ok: true }, browser: { ok: true }, blender: { ok: false }, hyperframes: { ok: true } }
    }
  });
  try {
    await missingRtCtx.tools.vct_brand({ action: "init", bundle: "neutral" });
    await assert.rejects(
      () => missingRtCtx.tools.vct_render({ engine: "blender", entry: "hardware.blend", previewSeconds: 2 }),
      (err) =>
        err.message.includes('Required runtime missing for engine "blender"') &&
        err.message.includes('Run vct_system({ action: "doctor" }) and install:') &&
        err.message.includes('Available fallback engine: "hyperframes"')
    );
    assert.equal(missingRtCtx.binaryCalls.length, 0);
    assert.equal((await missingRtCtx.tools.vct_system({ action: "job_list", limit: 5 })).jobs.filter((j) => j.tool === "vct_render").length, 0);
  } finally {
    missingRtCtx.cleanup();
  }

  const failingExecCtx = createRenderTestEnv("vct-render-execfail-", {
    binaryRunner: async () => {
      throw new Error("ffmpeg exited with code 1");
    }
  });
  try {
    await failingExecCtx.tools.vct_brand({ action: "init", bundle: "neutral" });
    await assert.rejects(() => failingExecCtx.tools.vct_render({ engine: "ffmpeg", entry: "clipA.mp4", previewSeconds: 2 }), /ffmpeg exited with code 1/);
    const errJobs = (await failingExecCtx.tools.vct_system({ action: "job_list", limit: 5 })).jobs.filter((j) => j.tool === "vct_render");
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

test("MCP JSON-RPC E2E - dispatches vct_storyboard route_recommend and vct_render via startMcpServer with deterministic runners", async () => {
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
    assert.ok(toolNames.includes("vct_storyboard"));
    assert.ok(toolNames.includes("vct_render"));

    const routeRes = await callRpc(3, "tools/call", {
      name: "vct_storyboard",
      arguments: { action: "route_recommend", contentType: "3d-physics", aesthetic: "rapier" }
    });
    assert.equal(routeRes.result.isError, false);
    assert.ok(routeRes.result.content[0].text.includes("`hyperframes`"));

    const blockedRender = await callRpc(4, "tools/call", {
      name: "vct_render",
      arguments: { engine: "ffmpeg", entry: "clipA.mp4", previewSeconds: 2 }
    });
    assert.equal(blockedRender.result.isError, true);
    assert.ok(blockedRender.result.content[0].text.includes("Profile gate blocked vct_render"));

    await ctx.tools.vct_brand({ action: "init", bundle: "neutral" });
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

test("lib/render-resolution.js - maps 5 aspect ratios including 21:9, resolves v2 profile viewport/resolution, validates beat sync inputs", () => {
  const ctx = createRenderTestEnv("vct-render-res-");
  try {
    assert.equal(mapAspectRatioToResolution("21:9"), "2560x1080");
    assert.equal(mapAspectRatioToResolution("4:5"), "1080x1350");
    assert.equal(mapAspectRatioToResolution("1:1"), "1080x1080");
    assert.equal(mapAspectRatioToResolution("9:16"), "1080x1920");
    assert.equal(mapAspectRatioToResolution("16:9"), "1920x1080");
    assert.equal(mapAspectRatioToResolution("9:16", { verticalAspect: "720x1280" }), "720x1280");
    assert.equal(mapAspectRatioToResolution("16:9", { defaultResolution: "1280x720" }), "1280x720");

    for (const badAspect of ["3:2", "", "  ", null, 169]) {
      assert.throws(() => mapAspectRatioToResolution(badAspect), TypeError);
    }

    assert.equal(
      resolveRenderResolution({
        resolution: "3840x2160",
        profile: { format: { resolution: "2560x1080", aspectRatio: "9:16" } },
        config: { defaultResolution: "1280x720" }
      }),
      "3840x2160"
    );
    assert.equal(
      resolveRenderResolution({
        profile: { format: { resolution: "2560x1080", aspectRatio: "9:16" } },
        config: { defaultResolution: "1280x720" }
      }),
      "2560x1080"
    );
    assert.equal(
      resolveRenderResolution({
        profile: { format: { aspectRatio: "21:9" } },
        config: { defaultResolution: "1280x720" }
      }),
      "2560x1080"
    );
    assert.equal(resolveRenderResolution({ profile: null, config: { defaultResolution: "1280x720" } }), "1280x720");
    assert.equal(resolveRenderResolution({}), "1920x1080");

    assert.equal(resolveProfileViewport({ format: { resolution: "2560x1080" } }), "2560x1080");
    assert.equal(resolveProfileViewport({ format: { aspectRatio: "4:5" } }), "1080x1350");
    assert.equal(resolveProfileViewport(null, { defaultResolution: "1280x720" }), "1280x720");
    assert.equal(resolveProfileViewport(null, { defaultResolution: "" }), null);
    assert.equal(resolveProfileViewport(null, {}), null);

    const validBeat = validateBeatSyncInputs({
      cwd: ctx.worktree,
      config: { defaultFps: 30 },
      profile: { format: { fps: 60 } },
      audioPath: "voice.wav",
      fps: null,
      sensitivity: 0.6,
      asyncMode: false
    });
    assert.equal(validBeat.resolvedAudio, ctx.fixtures.audio);
    assert.equal(validBeat.resolvedFps, 60);

    const explicitFpsBeat = validateBeatSyncInputs({
      cwd: ctx.worktree,
      config: { defaultFps: 30 },
      profile: { format: { fps: 60 } },
      audioPath: "voice.wav",
      fps: 24,
      sensitivity: 0.5,
      asyncMode: false
    });
    assert.equal(explicitFpsBeat.resolvedFps, 24);

    assert.throws(
      () => validateBeatSyncInputs({ cwd: ctx.worktree, config: {}, audioPath: "missing.wav", fps: 30, sensitivity: 0.5, asyncMode: false }),
      /Audio file not found/
    );
    for (const bad of [
      { fps: 0, sensitivity: 0.5, asyncMode: false },
      { fps: 241, sensitivity: 0.5, asyncMode: false },
      { fps: 30, sensitivity: 0, asyncMode: false },
      { fps: 30, sensitivity: 1.1, asyncMode: false },
      { fps: 30, sensitivity: 0.5, asyncMode: "yes" }
    ]) {
      assert.throws(
        () => validateBeatSyncInputs({ cwd: ctx.worktree, config: {}, audioPath: "voice.wav", ...bad }),
        TypeError
      );
    }
  } finally {
    ctx.cleanup();
  }
});

test("resolveRenderTimeoutMs - scales timeout for long-form renders and honors config override", async () => {
  assert.equal(resolveRenderTimeoutMs({ durationSec: 10 }, {}), 300000);
  assert.equal(resolveRenderTimeoutMs({ previewSeconds: 8 }, {}), 300000);
  assert.ok(resolveRenderTimeoutMs({ durationSec: 423.67 }, {}) > 3500000);
  assert.equal(resolveRenderTimeoutMs({ durationSec: 423.67 }, { renderTimeoutMs: 900000 }), 900000);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-render-timeout-"));
  try {
    let seenTimeout = null;
    await executeRenderPlan(
      { engine: "hyperframes", command: "npx", args: [], outPath: path.join(tmpRoot, "out.mp4"), durationSec: 420 },
      {
        cwd: tmpRoot,
        binaryRunner: async (_cmd, _args, opts) => {
          seenTimeout = opts.timeoutMs;
          return { stdout: "", stderr: "" };
        }
      }
    );
    assert.equal(seenTimeout, resolveRenderTimeoutMs({ durationSec: 420 }, {}));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
