import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveVideoPaths } from "../lib/library-paths.js";
import { VctStore } from "../lib/store.js";
import { createTools } from "../lib/tools.js";
import { createFakeFfmpegShims, MINIMAL_PNG } from "./helpers/fake_ffmpeg.js";

function createEdgeEnv(prefix, overrides = {}) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  let store = null;

  try {
    const dbPath = path.join(tmpRoot, "vct.db");
    const worktree = path.join(tmpRoot, "project");
    fs.mkdirSync(worktree, { recursive: true });

    const mediaFile = path.join(worktree, "clip.mp4");
    const audioFile = path.join(worktree, "audio.wav");
    fs.writeFileSync(mediaFile, "dummy-video", "utf8");
    fs.writeFileSync(audioFile, "dummy-audio", "utf8");

    const globalDbPath = path.join(tmpRoot, "global.db");
    const env = {
      VCT_GLOBAL_DB_PATH: globalDbPath,
      VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
      VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json")
    };
    store = new VctStore({ dbPath, globalDbPath, env, cwd: worktree });
    const tools = createTools({
      store,
      getCwd: () => worktree,
      getSessionId: () => "edge-test-session",
      env,
      ...overrides
    });

    return {
      tmpRoot,
      worktree,
      mediaFile,
      audioFile,
      store,
      tools,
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

test("lib/tools-pipeline.js - vct_audio transcribe validates model, booleans, language, minSilenceMs, and forwards flags", async () => {
  const pyCalls = [];
  const ctx = createEdgeEnv("vct-edge-pipe-", {
    pythonRunner: async (scriptPath, args) => {
      pyCalls.push({ script: path.basename(scriptPath), args });
      if (scriptPath.endsWith("whisper_cut.py")) {
        return {
          ok: true,
          engine: "faster-whisper",
          model: "tiny",
          language: "en",
          durationSec: 10,
          wordCount: 15,
          segmentCount: 3,
          cutCount: 0,
          silenceCutCount: 0,
          retakeCutCount: 0,
          totalCutSec: 0,
          keptSec: 10,
          cutsPreview: [],
          artifacts: {}
        };
      }
      return {
        ok: true,
        inputPath: ctx.audioFile,
        durationSec: 10,
        sampleRate: 44100,
        fps: 240,
        sensitivity: 1,
        bpm: 120,
        beatCount: 20,
        onsetCount: 30,
        beatsSec: [],
        beatFrames: [],
        downbeatsSec: [],
        onsetsSec: [],
        onsetFrames: [],
        artifactPath: null
      };
    }
  });

  try {
    for (const badModel of ["xl", "", "large-v2"]) {
      await assert.rejects(
        () => ctx.tools.vct_audio({ action: "transcribe", inputPath: "clip.mp4", model: badModel }),
        (err) => err instanceof TypeError && /Invalid Whisper model/.test(err.message)
      );
    }

    for (const badBool of ["true", 1, null]) {
      await assert.rejects(
        () => ctx.tools.vct_audio({ action: "transcribe", inputPath: "clip.mp4", detectSilences: badBool }),
        (err) => err instanceof TypeError && /detectSilences must be a boolean/.test(err.message)
      );
      await assert.rejects(
        () => ctx.tools.vct_audio({ action: "transcribe", inputPath: "clip.mp4", detectRetakes: badBool }),
        (err) => err instanceof TypeError && /detectRetakes must be a boolean/.test(err.message)
      );
    }

    for (const badLang of [123, {}, true]) {
      await assert.rejects(
        () => ctx.tools.vct_audio({ action: "transcribe", inputPath: "clip.mp4", language: badLang }),
        (err) => err instanceof TypeError && /language must be a string/.test(err.message)
      );
    }

    for (const badSilence of [0, -10, 1.5, "450"]) {
      await assert.rejects(
        () => ctx.tools.vct_audio({ action: "transcribe", inputPath: "clip.mp4", minSilenceMs: badSilence }),
        (err) => err instanceof TypeError && /minSilenceMs must be a positive integer/.test(err.message)
      );
    }

    const tr = await ctx.tools.vct_audio({
      action: "transcribe",
      inputPath: "clip.mp4",
      model: "tiny",
      language: "   ",
      detectSilences: false,
      detectRetakes: false,
      minSilenceMs: 600
    });
    assert.equal(tr.model, "tiny");
    assert.equal(pyCalls[0].script, "whisper_cut.py");
    assert.ok(pyCalls[0].args.includes("--no-detect-silences"));
    assert.ok(pyCalls[0].args.includes("--no-detect-retakes"));
    assert.equal(pyCalls[0].args.includes("--language"), false);
    assert.equal(pyCalls[0].args[pyCalls[0].args.indexOf("--min-silence-ms") + 1], "600");

    for (const badFps of [0, -1, 240.1, 241, "60", Number.NaN, Infinity]) {
      await assert.rejects(
        () => ctx.tools.vct_audio({ action: "beat_sync", audioPath: "audio.wav", fps: badFps }),
        (err) => err instanceof TypeError && /fps must be in \(0, 240\]/.test(err.message)
      );
    }

    for (const badSens of [0, -0.1, 1.01, "0.5", Number.NaN, Infinity]) {
      await assert.rejects(
        () => ctx.tools.vct_audio({ action: "beat_sync", audioPath: "audio.wav", sensitivity: badSens }),
        (err) => err instanceof TypeError && /sensitivity must be a number in \(0, 1\]/.test(err.message)
      );
    }

    const bs = await ctx.tools.vct_audio({ action: "beat_sync", audioPath: "audio.wav", fps: 240, sensitivity: 1 });
    assert.equal(bs.fps, 240);
    assert.equal(pyCalls[1].script, "beat_sync.py");
    assert.equal(pyCalls[1].args[pyCalls[1].args.indexOf("--fps") + 1], "240");
    assert.equal(pyCalls[1].args[pyCalls[1].args.indexOf("--sensitivity") + 1], "1");
    await assert.rejects(() => ctx.tools.vct_audio({ action: "transcribe", inputPath: "   " }), TypeError);
    await assert.rejects(() => ctx.tools.vct_audio({ action: "transcribe", inputPath: "../nonexistent-outside.mp4" }), /escapes base directory/);
    await assert.rejects(() => ctx.tools.vct_audio({ action: "beat_sync", audioPath: "   " }), TypeError);
    await assert.rejects(() => ctx.tools.vct_audio({ action: "beat_sync", audioPath: "../nonexistent-outside.wav" }), /escapes base directory/);
    await assert.rejects(() => ctx.tools.vct_storyboard({ action: "contact_sheet", videoPath: "../nonexistent-outside.mp4" }), /escapes base directory/);
  } finally {
    ctx.cleanup();
  }
});

test("lib/tools-brand.js - vct_brand clone_style rejects invalid activeEngine, config, missing file, and empty downloads", async () => {
  const ctx = createEdgeEnv("vct-edge-brand-", {
    pythonRunner: async () => ({ mode: "video", videos: [] })
  });

  try {
    for (const badEngine of ["aftereffects", 123, ""]) {
      await assert.rejects(
        () => ctx.tools.vct_brand({ action: "clone_style", referenceVideos: ["clip.mp4"], activeEngine: badEngine }),
        (err) => err instanceof TypeError && /Invalid activeEngine/.test(err.message)
      );
    }

    for (const badConfig of ["bad", [], 42, true]) {
      await assert.rejects(
        () => ctx.tools.vct_brand({ action: "clone_style", referenceVideos: ["clip.mp4"], config: badConfig }),
        (err) => err instanceof TypeError && /config must be a plain object/.test(err.message)
      );
    }

    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "clone_style", referenceVideos: [""] }),
      (err) => err instanceof TypeError && /referenceVideos entries must be non-empty strings/.test(err.message)
    );

    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "clone_style", referenceVideos: ["missing-ref.mp4"] }),
      (err) => err instanceof Error && /Reference video file not found:/.test(err.message)
    );

    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "clone_style", referenceVideos: ["https://youtu.be/dfGifpSSCfM"] }),
      (err) => err instanceof Error && /No local or downloaded reference videos were available to probe/.test(err.message)
    );
  } finally {
    ctx.cleanup();
  }
});

test("lib/tools-research.js - vct_research rejects invalid days, maxItems, lang, mode, and directory scriptPath", async () => {
  const ctx = createEdgeEnv("vct-edge-research-", {
    pythonRunner: async () => ({
      mode: "channel",
      source: "yt_dlp",
      channelTitle: "Test",
      days: 0,
      maxItems: 1,
      medianViews: 0,
      totalItems: 0,
      videos: []
    })
  });

  try {
    const subDir = path.join(ctx.worktree, "scripts_folder");
    fs.mkdirSync(subDir, { recursive: true });

    for (const badDays of [-1, 1.5, "30"]) {
      await assert.rejects(
        () => ctx.tools.vct_research({ mode: "channel", url: "https://youtube.com/@test", days: badDays }),
        (err) => err instanceof TypeError && /days must be a non-negative integer/.test(err.message)
      );
    }

    for (const badMax of [0, -5, 101, 2.5, "10"]) {
      await assert.rejects(
        () => ctx.tools.vct_research({ mode: "channel", url: "https://youtube.com/@test", maxItems: badMax }),
        (err) => err instanceof TypeError && /maxItems must be an integer between 1 and 100/.test(err.message)
      );
    }

    for (const badLang of ["", "   ", 123, null]) {
      await assert.rejects(
        () => ctx.tools.vct_research({ mode: "transcript", url: "https://youtu.be/dfGifpSSCfM", lang: badLang }),
        (err) => err instanceof TypeError && /lang must be a non-empty string/.test(err.message)
      );
    }

    await assert.rejects(
      () => ctx.tools.vct_research({ mode: "playlist", url: "https://youtube.com/playlist?list=PL1" }),
      (err) => err instanceof Error && /Unsupported vct_research mode "playlist"/.test(err.message)
    );

    await assert.rejects(
      () => ctx.tools.vct_research({ mode: "script_check", scriptPath: "scripts_folder" }),
      (err) => err instanceof Error && /Script file not found:/.test(err.message)
    );

    const chZeroDays = await ctx.tools.vct_research({
      mode: "channel",
      url: "https://youtube.com/@test",
      days: 0,
      maxItems: 1
    });
    assert.equal(chZeroDays.mode, "channel");
    assert.equal(chZeroDays.channel.totalItems, 0);
  } finally {
    ctx.cleanup();
  }
});

test("lib/tools-media.js - vct_storyboard stills vs contact_sheet, cwd forwarding, and empty stdout (no stale PNG fallback)", async () => {
  const capturedCalls = [];
  const ctx = createEdgeEnv("vct-edge-sb-", {
    nodeRunner: async (scriptPath, args, opts) => {
      const vp = resolveVideoPaths(ctx.worktree);
      capturedCalls.push({ script: path.basename(scriptPath), args, opts });
      if (args.includes("--mode") && args[args.indexOf("--mode") + 1] === "stills") {
        return {
          ok: true,
          mode: "shots_stills",
          outPath: null,
          stillsDir: vp.shotsDir,
          stillPaths: [path.join(vp.shotsDir, "shot_01.png")],
          shotCount: 1
        };
      }
      return {
        ok: true,
        mode: "shots_contact_sheet",
        outPath: path.join(vp.shotsDir, "storyboard_contact_sheet.png"),
        stillsDir: vp.shotsDir,
        stillPaths: [path.join(vp.shotsDir, "shot_01.png")],
        shotCount: 1
      };
    }
  });

  try {
    await assert.rejects(
      () => ctx.tools.vct_storyboard({ action: "contact_sheet", mode: "grid", shots: [{ title: "A" }] }),
      (err) => err instanceof TypeError && /mode must be "contact_sheet" or "stills"/.test(err.message)
    );

    const stillsRes = await ctx.tools.vct_storyboard({
      action: "contact_sheet",
      mode: "stills",
      shots: [{ title: "Still Shot", durationSec: 2 }]
    });
    assert.equal(stillsRes.mode, "stills");
    assert.equal(stillsRes.sheetPath, null);
    assert.equal(stillsRes.stillPaths.length, 1);
    assert.equal(capturedCalls[0].script, "contact_sheet.mjs");
    assert.equal(capturedCalls[0].opts.cwd, ctx.worktree);
    assert.equal(capturedCalls[0].args.includes("--out"), false);
    assert.equal(capturedCalls[0].args[capturedCalls[0].args.indexOf("--mode") + 1], "stills");
    assert.equal(capturedCalls[0].args[capturedCalls[0].args.indexOf("--viewport") + 1], "1920x1080");

    const sheetRes = await ctx.tools.vct_storyboard({
      action: "contact_sheet",
      mode: "contact_sheet",
      shots: [{ title: "Sheet Shot", durationSec: 2 }]
    });
    assert.equal(sheetRes.mode, "contact_sheet");
    assert.equal(sheetRes.sheetPath, path.join(resolveVideoPaths(ctx.worktree).shotsDir, "storyboard_contact_sheet.png"));
    assert.equal(capturedCalls[1].opts.cwd, ctx.worktree);
    assert.equal(capturedCalls[1].args.includes("--out"), true);
    assert.equal(capturedCalls[1].args[capturedCalls[1].args.indexOf("--viewport") + 1], "1920x1080");

    await ctx.tools.vct_brand({ action: "init", bundle: "neutral", config: { format: { resolution: "1080x1920", aspectRatio: "9:16" } } });
    await ctx.tools.vct_storyboard({
      action: "contact_sheet",
      mode: "contact_sheet",
      shots: [{ title: "Brand Viewport Shot", durationSec: 2 }]
    });
    const vpIdx = capturedCalls[2].args.indexOf("--viewport");
    assert.notEqual(vpIdx, -1);
    assert.equal(capturedCalls[2].args[vpIdx + 1], "1080x1920");
  } finally {
    ctx.cleanup();
  }

  // Empty stdout must throw even if a stale storyboard_contact_sheet.png already exists on disk
  const staleCtx = createEdgeEnv("vct-edge-stale-", {
    nodeRunner: async () => ({ stdout: "", stderr: "process aborted" })
  });
  try {
    const staleShotsDir = resolveVideoPaths(staleCtx.worktree).shotsDir;
    fs.mkdirSync(staleShotsDir, { recursive: true });
    const stalePng = path.join(staleShotsDir, "storyboard_contact_sheet.png");
    fs.writeFileSync(stalePng, "STALE_PNG_BYTES", "utf8");

    await assert.rejects(
      () =>
        staleCtx.tools.vct_storyboard({
          action: "contact_sheet",
          mode: "contact_sheet",
          shots: [{ title: "Should Fail", durationSec: 2 }]
        }),
      (err) => err instanceof Error && /contact_sheet\.mjs did not return valid JSON on stdout/.test(err.message)
    );
    assert.equal(fs.readFileSync(stalePng, "utf8"), "STALE_PNG_BYTES");
  } finally {
    staleCtx.cleanup();
  }
});

test("vct_storyboard resolves relative imagePath and htmlPath under cwd when running real contact_sheet.mjs", async () => {
  const ctx = createEdgeEnv("vct-edge-rel-", {
    browserFinder: () => null
  });
  try {
    const shims = createFakeFfmpegShims(ctx.tmpRoot);
    const agentsDir = path.join(ctx.worktree, ".agents");
    fs.mkdirSync(agentsDir, { recursive: true });
    fs.writeFileSync(path.join(agentsDir, "vct.json"), JSON.stringify({ ffmpegPath: shims.ffmpegBin }), "utf8");

    const assetsDir = path.join(ctx.worktree, "assets");
    const slidesDir = path.join(ctx.worktree, "slides");
    const pwDir = path.join(ctx.worktree, "node_modules", "playwright");
    fs.mkdirSync(assetsDir, { recursive: true });
    fs.mkdirSync(slidesDir, { recursive: true });
    fs.mkdirSync(pwDir, { recursive: true });

    const relImg = path.join(assetsDir, "frame.png");
    fs.writeFileSync(relImg, MINIMAL_PNG);

    const relHtml = path.join(slidesDir, "intro.html");
    fs.writeFileSync(relHtml, "<html><body><h1>Intro</h1></body></html>", "utf8");

    const visitedLog = path.join(ctx.tmpRoot, "visited_urls.json");
    const pwIndex = [
      'import fs from "node:fs";',
      `const srcPng = ${JSON.stringify(relImg)};`,
      `const logFile = ${JSON.stringify(visitedLog)};`,
      "export const chromium = {",
      "  async launch() {",
      "    return {",
      "      async newPage() {",
      "        return {",
      "          async goto(url) {",
      "            fs.writeFileSync(logFile, JSON.stringify({ url }), 'utf8');",
      "          },",
      "          async screenshot({ path: outPath }) {",
      "            fs.copyFileSync(srcPng, outPath);",
      "          }",
      "        };",
      "      },",
      "      async close() {}",
      "    };",
      "  }",
      "};"
    ].join("\n");
    fs.writeFileSync(path.join(pwDir, "index.mjs"), pwIndex, "utf8");

    const res = await ctx.tools.vct_storyboard({
      action: "contact_sheet",
      mode: "contact_sheet",
      columns: 2,
      rows: 1,
      tileWidth: 240,
      shots: [
        { title: "Relative PNG", durationSec: 2, imagePath: "assets/frame.png" },
        { title: "Relative HTML", durationSec: 2, htmlPath: "slides/intro.html" }
      ]
    });

    assert.equal(res.shotCount, 2);
    assert.equal(res.stillPaths.length, 2);
    assert.equal(fs.existsSync(res.sheetPath), true);
    assert.equal(Buffer.compare(fs.readFileSync(res.sheetPath).subarray(0, 8), MINIMAL_PNG.subarray(0, 8)), 0);
    const visited = JSON.parse(fs.readFileSync(visitedLog, "utf8"));
    assert.match(visited.url, /^http:\/\/127\.0\.0\.1:\d+\/slides\/intro\.html$/);
    const ffmpegCalls = shims.readInvocations().filter((c) => c.tool === "ffmpeg");
    assert.equal(ffmpegCalls.length, 3);
  } finally {
    ctx.cleanup();
  }
});
