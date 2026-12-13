import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { VctStore } from "../lib/store.js";
import { createTools } from "../lib/tools.js";
import { TOOL_DEFINITIONS } from "../lib/tool-schemas.js";
import { formatToolResultMarkdown } from "../lib/format.js";
import { createFakeFfmpegShims, findPython3, MINIMAL_PNG } from "./helpers/fake_ffmpeg.js";

function createPipelineTestEnv(prefix, overrides = {}) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dbPath = path.join(tmpRoot, "vct.db");
  const worktree = path.join(tmpRoot, "project");
  fs.mkdirSync(worktree, { recursive: true });

  const mediaFile = path.join(worktree, "talking-head.mp4");
  const audioFile = path.join(worktree, "track.wav");
  fs.writeFileSync(mediaFile, "dummy-video", "utf8");
  fs.writeFileSync(audioFile, "dummy-audio", "utf8");

  const globalDbPath = path.join(tmpRoot, "global.db");
  const env = {
    VCT_GLOBAL_DB_PATH: globalDbPath,
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json"),
    VCT_AUDIOCPP_DIR: path.join(tmpRoot, "no-audiocpp"),
    VCT_TTS_CACHE_DIR: path.join(tmpRoot, "no-tts-cache")
  };
  const store = new VctStore({ dbPath, globalDbPath, env, cwd: worktree });
  const tools = createTools({
    store,
    getCwd: () => worktree,
    getSessionId: () => "pipeline-test-session",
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
}

test("TOOL_DEFINITIONS exposes all 14 vct_* tools including vct_transcribe, vct_beat_sync, vct_route, vct_render, vct_script, and vct_voiceover", () => {
  const names = TOOL_DEFINITIONS.map((t) => t.name);
  assert.equal(names.length, 14);
  for (const expected of [
    "vct_doctor",
    "vct_brand",
    "vct_learn",
    "vct_probe",
    "vct_research",
    "vct_transcribe",
    "vct_beat_sync",
    "vct_storyboard",
    "vct_qa",
    "vct_route",
    "vct_render",
    "vct_status",
    "vct_script",
    "vct_voiceover"
  ]) {
    assert.ok(names.includes(expected), `Missing tool definition: ${expected}`);
  }
  const brandActionEnum = TOOL_DEFINITIONS.find((t) => t.name === "vct_brand").inputSchema.properties.action.enum;
  assert.ok(brandActionEnum.includes("clone_style"));
  const researchModeEnum = TOOL_DEFINITIONS.find((t) => t.name === "vct_research").inputSchema.properties.mode.enum;
  assert.ok(researchModeEnum.includes("channel"));
});

test("vct_transcribe and vct_beat_sync - delegate to Python runners, validate inputs, and record jobs", async () => {
  const pyCalls = [];
  const ctx = createPipelineTestEnv("vct-pipe-py-", {
    pythonRunner: async (scriptPath, args) => {
      pyCalls.push({ script: path.basename(scriptPath), args });
      if (scriptPath.endsWith("whisper_cut.py")) {
        return {
          ok: true,
          engine: "faster-whisper",
          model: "base",
          language: "hi",
          durationSec: 42.5,
          wordCount: 84,
          segmentCount: 12,
          cutCount: 3,
          silenceCutCount: 2,
          retakeCutCount: 1,
          totalCutSec: 4.2,
          keptSec: 38.3,
          cutsPreview: [{ reason: "retake", startSec: 5.1, endSec: 6.4, text: "So today" }],
          artifacts: {
            wordsJson: path.join(ctx.worktree, ".vct", "transcripts", "talking-head", "words.json"),
            cutsJson: path.join(ctx.worktree, ".vct", "transcripts", "talking-head", "cuts.json"),
            transcriptSrt: path.join(ctx.worktree, ".vct", "transcripts", "talking-head", "transcript.srt"),
            filterComplexTxt: path.join(ctx.worktree, ".vct", "transcripts", "talking-head", "filter_complex.txt")
          }
        };
      }
      return {
        ok: true,
        inputPath: ctx.audioFile,
        durationSec: 30.0,
        sampleRate: 44100,
        fps: 60,
        sensitivity: 0.7,
        bpm: 124.5,
        beatCount: 62,
        onsetCount: 95,
        beatsSec: [0.48, 0.96, 1.44, 1.92],
        beatFrames: [29, 58, 86, 115],
        downbeatsSec: [0.48],
        onsetsSec: [0.24, 0.48],
        onsetFrames: [14, 29],
        artifactPath: path.join(ctx.worktree, ".vct", "beat_sync", "track_beat_sync.json")
      };
    }
  });

  try {
    await ctx.tools.vct_brand({ action: "init", templateId: "tech-promo" }); // sets fps: 60

    const tr = await ctx.tools.vct_transcribe({
      inputPath: "talking-head.mp4",
      language: "hi",
      minSilenceMs: 500,
      detectRetakes: true
    });
    assert.equal(tr.engine, "faster-whisper");
    assert.equal(tr.retakeCutCount, 1);
    assert.equal(pyCalls[0].script, "whisper_cut.py");
    assert.ok(pyCalls[0].args.includes("--language"));
    assert.ok(pyCalls[0].args.includes("hi"));

    const bs = await ctx.tools.vct_beat_sync({ audioPath: "track.wav", sensitivity: 0.7 });
    assert.equal(bs.bpm, 124.5);
    assert.equal(bs.fps, 60);
    assert.equal(pyCalls[1].script, "beat_sync.py");
    assert.ok(pyCalls[1].args.includes("60"));

    const trMd = formatToolResultMarkdown("vct_transcribe", tr);
    assert.ok(trMd.includes("## vct_transcribe"));
    assert.ok(trMd.includes("faster-whisper (base)"));
    assert.ok(trMd.includes("So today"));

    const bsMd = formatToolResultMarkdown("vct_beat_sync", bs);
    assert.ok(bsMd.includes("## vct_beat_sync"));
    assert.ok(bsMd.includes("124.5 BPM"));

    const jobs = ctx.store.listJobs({ worktree: ctx.worktree });
    assert.equal(jobs.length, 3);
    const brandJob = jobs.find((j) => j.tool === "vct_brand");
    const transcribeJob = jobs.find((j) => j.tool === "vct_transcribe");
    const beatJob = jobs.find((j) => j.tool === "vct_beat_sync");
    assert.ok(brandJob);
    assert.equal(brandJob.session_id, "pipeline-test-session");
    assert.equal(brandJob.engine, null);
    assert.equal(brandJob.status, "ok");
    assert.equal(brandJob.input_path, null);
    assert.equal(brandJob.output_path, path.join(ctx.worktree, ".vct", "brand-design-system.json"));
    assert.equal(brandJob.metadata_json, null);
    assert.ok(transcribeJob);
    assert.equal(transcribeJob.session_id, "pipeline-test-session");
    assert.equal(transcribeJob.engine, "faster-whisper");
    assert.equal(transcribeJob.status, "ok");
    assert.equal(transcribeJob.input_path, ctx.mediaFile);
    assert.equal(transcribeJob.output_path, path.join(ctx.worktree, ".vct", "transcripts", "talking-head", "cuts.json"));
    assert.deepEqual(JSON.parse(transcribeJob.metadata_json), {
      language: "hi",
      wordCount: 84,
      cutCount: 3
    });
    assert.ok(beatJob);
    assert.equal(beatJob.session_id, "pipeline-test-session");
    assert.equal(beatJob.engine, "librosa");
    assert.equal(beatJob.status, "ok");
    assert.equal(beatJob.input_path, ctx.audioFile);
    assert.equal(beatJob.output_path, path.join(ctx.worktree, ".vct", "beat_sync", "track_beat_sync.json"));
    assert.deepEqual(JSON.parse(beatJob.metadata_json), {
      bpm: 124.5,
      beatCount: 62,
      onsetCount: 95,
      fps: 60
    });

    await assert.rejects(() => ctx.tools.vct_transcribe({ inputPath: "missing.mp4" }), /Input media file not found/);
    await assert.rejects(() => ctx.tools.vct_transcribe({ inputPath: "talking-head.mp4", minSilenceMs: -5 }), TypeError);
    await assert.rejects(() => ctx.tools.vct_beat_sync({ audioPath: "missing.wav" }), /Audio file not found/);
    await assert.rejects(() => ctx.tools.vct_beat_sync({ audioPath: "track.wav", sensitivity: 2 }), TypeError);
  } finally {
    ctx.cleanup();
  }
});

test("vct_research hybrid routing - channel, non-YouTube URL, and includeContactSheet delegate to yt_research.py", async () => {
  const pyCalls = [];
  let ytNodeCalled = 0;
  const ctx = createPipelineTestEnv("vct-pipe-research-", {
    youtubeFetcher: async (url) => {
      ytNodeCalled += 1;
      return {
        videoId: "dfGifpSSCfM",
        url,
        title: "Fast Node Video",
        author: "Creator",
        lengthSeconds: 60,
        transcriptLanguage: "en",
        transcriptText: "hello",
        transcriptSegments: []
      };
    },
    pythonRunner: async (scriptPath, args) => {
      pyCalls.push({ script: path.basename(scriptPath), args });
      const modeIdx = args.indexOf("--mode") + 1;
      const mode = args[modeIdx];
      if (mode === "channel") {
        return {
          mode: "channel",
          source: "yt_dlp",
          channelTitle: "Sample Channel",
          days: 30,
          maxItems: 5,
          medianViews: 10000,
          totalItems: 1,
          videos: [{ id: "abc", title: "Viral Hit", viewCount: 45000, outlierScore: 4.5, url: "https://youtu.be/abc" }]
        };
      }
      if (mode === "transcript") {
        return {
          mode: "transcript",
          id: "reel123",
          url: "https://www.instagram.com/reel/reel123/",
          title: "Reel Title",
          author: "IG Creator",
          durationSec: 22,
          transcriptLanguage: "en",
          transcriptText: "Hook first.",
          transcriptSegments: [{ startSec: 0, endSec: 2, text: "Hook first." }]
        };
      }
      return {
        mode: "video",
        videos: [
          {
            id: "dfGifpSSCfM",
            url: "https://youtu.be/dfGifpSSCfM",
            title: "Downloaded Video",
            author: "Creator",
            durationSec: 45,
            width: 1920,
            height: 1080,
            fps: 30,
            videoPath: path.join(ctx.worktree, ".vct", "research", "videos", "dfGifpSSCfM.mp4"),
            contactSheetPath: path.join(ctx.worktree, ".vct", "research", "videos", "dfGifpSSCfM_contact_sheet.png")
          }
        ]
      };
    }
  });

  try {
    const fastYt = await ctx.tools.vct_research({ mode: "video", url: "https://youtu.be/dfGifpSSCfM" });
    assert.equal(ytNodeCalled, 1);
    assert.equal(fastYt.video.title, "Fast Node Video");
    assert.equal(pyCalls.length, 0);

    const ch = await ctx.tools.vct_research({
      mode: "channel",
      url: "https://www.youtube.com/@sample",
      days: 30,
      maxItems: 5,
      save: true
    });
    assert.equal(ch.channel.videos[0].outlierScore, 4.5);
    assert.equal(fs.existsSync(ch.savedPath), true);
    assert.ok(formatToolResultMarkdown("vct_research", ch).includes("4.5x"));

    const reelTranscript = await ctx.tools.vct_research({
      mode: "transcript",
      url: "https://www.instagram.com/reel/reel123/"
    });
    assert.equal(reelTranscript.video.transcriptText, "Hook first.");

    const dlSheet = await ctx.tools.vct_research({
      mode: "video",
      url: "https://youtu.be/dfGifpSSCfM",
      includeContactSheet: true
    });
    assert.ok(dlSheet.video.contactSheetPath.endsWith("dfGifpSSCfM_contact_sheet.png"));
    assert.ok(formatToolResultMarkdown("vct_research", dlSheet).includes("Contact Sheet:"));

    await assert.rejects(() => ctx.tools.vct_research({ mode: "channel", url: "" }), /requires a non-empty url/);
  } finally {
    ctx.cleanup();
  }
});

test("vct_brand clone_style & vct_storyboard shots - probe URLs/files, save brand, and invoke contact_sheet.mjs", async () => {
  const calls = [];
  const ctx = createPipelineTestEnv("vct-pipe-brand-sb-", {
    pythonRunner: async (scriptPath, args) => {
      calls.push({ kind: "py", script: path.basename(scriptPath), args });
      const dlFile = path.join(ctx.worktree, ".vct", "style_probe", "downloads", "ref1.mp4");
      fs.mkdirSync(path.dirname(dlFile), { recursive: true });
      fs.writeFileSync(dlFile, "dl-video", "utf8");
      return { mode: "video", videos: [{ id: "ref1", videoPath: dlFile }] };
    },
    nodeRunner: async (scriptPath, args) => {
      calls.push({ kind: "node", script: path.basename(scriptPath), args });
      if (scriptPath.endsWith("style_probe.mjs")) {
        return {
          ok: true,
          videoCount: 2,
          aggregate: {
            resolution: "1080x1920",
            aspectRatio: "9:16",
            fps: 60,
            avgCutsPerMinute: 24,
            avgShotSeconds: 2.5,
            avgAudioMeanDb: -14.2,
            colors: {
              background: "#0B0F19",
              surface: "#182235",
              primary: "#38BDF8",
              accent: "#F43F5E",
              text: "#F8FAFC"
            },
            contactSheetPaths: [path.join(ctx.worktree, ".vct", "style_probe", "1_ref_style_sheet.png")]
          }
        };
      }
      return {
        ok: true,
        mode: "shots_contact_sheet",
        outPath: path.join(ctx.worktree, ".vct", "storyboard_contact_sheet.png"),
        stillsDir: path.join(ctx.worktree, ".vct", "storyboard_stills"),
        stillPaths: [path.join(ctx.worktree, ".vct", "storyboard_stills", "shot_01.png")],
        shotCount: 1
      };
    },
    browserFinder: () => "C:\\Chrome\\chrome.exe"
  });

  try {
    const cloned = await ctx.tools.vct_brand({
      action: "clone_style",
      referenceVideos: ["talking-head.mp4", "https://www.tiktok.com/@creator/video/123"],
      activeEngine: "hyperframes"
    });
    assert.equal(cloned.brand.aspectRatio, "9:16");
    assert.equal(cloned.brand.fps, 60);
    assert.equal(cloned.brand.colors.primary, "#38BDF8");
    assert.equal(cloned.brand.pacing.zoomOnEmphasis, true);
    assert.equal(fs.existsSync(cloned.brandPath), true);
    assert.ok(formatToolResultMarkdown("vct_brand", cloned).includes("## vct_brand (Cloned Style)"));

    const sb = await ctx.tools.vct_storyboard({
      action: "contact_sheet",
      mode: "stills",
      shots: [{ title: "Hero Intro", durationSec: 3, htmlPath: "intro.html" }]
    });
    assert.equal(sb.shotCount, 1);
    const sbNodeCall = calls.find((c) => c.script === "contact_sheet.mjs");
    assert.ok(sbNodeCall.args.includes("--browser"));
    assert.ok(sbNodeCall.args.includes("C:\\Chrome\\chrome.exe"));
    assert.ok(formatToolResultMarkdown("vct_storyboard", sb).includes("Shots Rendered:** 1"));

    await assert.rejects(() => ctx.tools.vct_brand({ action: "clone_style", referenceVideos: [] }), TypeError);
    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "clone_style", referenceVideos: ["a.mp4", "b.mp4", "c.mp4", "d.mp4"] }),
      TypeError
    );
  } finally {
    ctx.cleanup();
  }
});

test("real Node & Python pipeline CLI smoke tests (contact_sheet.mjs, style_probe.mjs, yt_research.py)", () => {
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const py = findPython3();
  assert.ok(py, "Python >= 3.9 is required to run Python pipeline CLI smoke tests");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-smoke-"));

  try {
    const shims = createFakeFfmpegShims(tmpRoot);
    const sampleMp4 = path.join(tmpRoot, "synthetic.mp4");
    fs.writeFileSync(sampleMp4, "synthetic-mp4-placeholder", "utf8");

    const sheetOut = path.join(tmpRoot, "sheet.png");
    const csScript = path.join(repoRoot, "tools", "node", "contact_sheet.mjs");
    const csRun = spawnSync(
      process.execPath,
      [csScript, "--video", sampleMp4, "--interval", "1", "--columns", "2", "--rows", "1", "--out", sheetOut, "--ffmpeg", shims.ffmpegBin],
      { encoding: "utf8" }
    );
    assert.equal(csRun.status, 0, csRun.stderr);
    const csJson = JSON.parse(csRun.stdout.trim());
    assert.equal(csJson.ok, true);
    assert.equal(fs.existsSync(sheetOut), true);
    assert.equal(Buffer.compare(fs.readFileSync(sheetOut).subarray(0, 8), MINIMAL_PNG.subarray(0, 8)), 0);

    const shotsJson = path.join(tmpRoot, "shots.json");
    fs.writeFileSync(
      shotsJson,
      JSON.stringify({ shots: [{ title: "Card One", durationSec: 2 }, { title: "Video Frame", durationSec: 2, sourcePath: sampleMp4, timestampSec: 0.5 }] }),
      "utf8"
    );
    const shotsSheet = path.join(tmpRoot, "shots_sheet.png");
    const csShots = spawnSync(
      process.execPath,
      [csScript, "--shots-json", shotsJson, "--columns", "2", "--rows", "1", "--out", shotsSheet, "--ffmpeg", shims.ffmpegBin],
      { encoding: "utf8" }
    );
    assert.equal(csShots.status, 0, csShots.stderr);
    const csShotsJson = JSON.parse(csShots.stdout.trim());
    assert.equal(csShotsJson.shotCount, 2);
    assert.equal(csShotsJson.stillPaths.length, 2);
    assert.equal(fs.existsSync(shotsSheet), true);

    const probeDir = path.join(tmpRoot, "probe");
    const spRun = spawnSync(
      process.execPath,
      [path.join(repoRoot, "tools", "node", "style_probe.mjs"), "--video", sampleMp4, "--out-dir", probeDir, "--ffmpeg", shims.ffmpegBin, "--ffprobe", shims.ffprobeBin],
      { encoding: "utf8" }
    );
    assert.equal(spRun.status, 0, spRun.stderr);
    const spJson = JSON.parse(spRun.stdout.trim());
    assert.equal(spJson.ok, true);
    assert.equal(spJson.aggregate.aspectRatio, "16:9");
    assert.ok(spJson.videos[0].dominantColors.length >= 1);
    assert.equal(fs.existsSync(spJson.videos[0].contactSheetPath), true);

    const calls = shims.readInvocations();
    assert.ok(calls.some((c) => c.tool === "ffprobe"));
    assert.ok(calls.some((c) => c.tool === "ffmpeg" && c.args.includes("volumedetect")));
    assert.ok(calls.some((c) => c.tool === "ffmpeg" && c.args.includes("rawvideo")));

    const pyRun = spawnSync(
      py.cmd,
      [
        ...py.prefixArgs,
        "-B",
        path.join(repoRoot, "tools", "python", "yt_research.py"),
        "--mode",
        "script_check",
        "--text",
        "Hey guys, let's dive right in to this game-changer."
      ],
      {
        encoding: "utf8",
        env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8", PYTHONDONTWRITEBYTECODE: "1" }
      }
    );
    assert.equal(pyRun.status, 0, pyRun.stderr);
    const pyJson = JSON.parse(pyRun.stdout.trim());
    assert.equal(pyJson.mode, "script_check");
    assert.ok(pyJson.analysis.clichesFound.includes("game-changer"));
    assert.ok(pyJson.analysis.warnings.length >= 2);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
