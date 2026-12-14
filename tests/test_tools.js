import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VctStore, VctStoreRegistry } from "../lib/store.js";
import { PLUGIN_ROOT } from "../lib/store-schema.js";
import { readActiveWorkspace } from "../hooks/hook-utils.js";
import { createTools } from "../lib/tools.js";
import { analyzeScript, extractYouTubeVideoId, parseCaptionXml } from "../lib/research.js";

function createTestToolsEnv(prefix, { binaryRunner, youtubeFetcher } = {}) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dbPath = path.join(tmpRoot, "vct.db");
  const globalDbPath = path.join(tmpRoot, "global.db");
  const env = {
    VCT_GLOBAL_DB_PATH: globalDbPath,
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json")
  };
  const worktree = path.join(tmpRoot, "project");
  fs.mkdirSync(worktree, { recursive: true });
  const mediaFile = path.join(worktree, "sample.mp4");
  fs.writeFileSync(mediaFile, "dummy-media-bytes", "utf8");
  const store = new VctStore({ dbPath, globalDbPath, env, cwd: worktree });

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
    if (args.includes("volumedetect")) {
      return { stdout: "", stderr: "mean_volume: -16.4 dB\nmax_volume: -1.2 dB\n" };
    }
    if (args[0] && String(args[0]).endsWith("contact_sheet.mjs")) {
      const outIdx = args.indexOf("--out");
      const outArg = outIdx !== -1 ? args[outIdx + 1] : args[args.length - 1];
      fs.mkdirSync(path.dirname(outArg), { recursive: true });
      fs.writeFileSync(outArg, "png", "utf8");
      return {
        stdout: JSON.stringify({
          ok: true,
          mode: "video_contact_sheet",
          outPath: outArg,
          stillsDir: null,
          stillPaths: [],
          shotCount: 0
        }),
        stderr: ""
      };
    }
    const outArg = args[args.length - 1];
    fs.mkdirSync(path.dirname(outArg), { recursive: true });
    fs.writeFileSync(outArg, "png", "utf8");
    return { stdout: "", stderr: "" };
  };

  const tools = createTools({
    store,
    getCwd: () => worktree,
    getSessionId: () => "test-session",
    env,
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
  });

  return {
    tmpRoot,
    worktree,
    mediaFile,
    store,
    tools,
    cleanup() {
      store.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  };
}

test("research helpers - YouTube ID extraction, caption XML parsing, and script check", () => {
  assert.equal(extractYouTubeVideoId("https://youtu.be/dfGifpSSCfM?si=123"), "dfGifpSSCfM");
  assert.equal(extractYouTubeVideoId("https://www.youtube.com/watch?v=S5Y3Hp2P740&t=12"), "S5Y3Hp2P740");
  assert.equal(extractYouTubeVideoId("https://www.youtube.com/shorts/45g-Kzrznsg"), "45g-Kzrznsg");
  assert.equal(extractYouTubeVideoId("aD9X6Lc3dVk"), "aD9X6Lc3dVk");
  assert.equal(extractYouTubeVideoId("not-a-valid-url"), null);

  const parsed = parseCaptionXml(
    `<transcript><text start="0.5" dur="2.0">Hello &amp; welcome</text><text start="2.5">Second line</text></transcript>`
  );
  assert.equal(parsed.segments.length, 2);
  assert.equal(parsed.segments[0].startSec, 0.5);
  assert.equal(parsed.text, "Hello & welcome Second line");

  const analysis = analyzeScript(
    "Hey guys, in today's fast-paced world we are going to unlock the power of local video editing with a single sentence that runs on and on and keeps adding extra clauses far past twenty five words so the pacing detector catches it clearly."
  );
  assert.ok(analysis.wordCount > 30);
  assert.ok(analysis.clichesFound.includes("in today's fast-paced world"));
  assert.ok(analysis.clichesFound.includes("unlock the power of"));
  assert.equal(analysis.longSentences.length, 1);
  assert.ok(analysis.warnings.some((w) => w.includes("Weak greeting opener")));
});

test("createTools - brand, learn, storyboard, research, probe, and qa workflows", async () => {
  const ctx = createTestToolsEnv("vct-tools-");
  const { tools } = ctx;
  try {
    const tpls = await tools.vct_brand({ action: "template_list" });
    assert.equal(tpls.templates.length, 6);
    assert.ok(tpls.templates.some((t) => t.id === "neutral"));

    const initBrand = await tools.vct_brand({
      action: "init",
      templateId: "creator",
      config: { colors: { accent: "#10B981" } },
      activeEngine: "hyperframes"
    });
    assert.equal(initBrand.brand.colors.accent, "#10B981");

    const learned = await tools.vct_learn({
      action: "add",
      category: "captions",
      timestamp: "0:07",
      rule: "Avoid repeating reaction GIFs in back-to-back shots."
    });
    assert.equal(learned.added.timestamp_ref, "0:07");

    const sb = await tools.vct_storyboard({
      action: "save_shots",
      shots: [
        { title: "Cold Open Hook", durationSec: 4, kind: "talking-head" },
        { title: "Workflow Diagram", durationSec: 6, kind: "hyperframes" }
      ]
    });
    assert.equal(sb.storyboard.totalDurationSec, 10);

    const sheet = await tools.vct_storyboard({
      action: "contact_sheet",
      videoPath: "sample.mp4",
      columns: 2,
      rows: 2
    });
    assert.equal(fs.existsSync(sheet.sheetPath), true);

    const probe = await tools.vct_probe({ filePath: "sample.mp4" });
    assert.equal(probe.video.width, 1920);
    assert.equal(probe.video.fps, 30);

    const qa = await tools.vct_qa({ videoPath: "sample.mp4", sampleCount: 2 });
    assert.equal(qa.passed, true);
    assert.equal(qa.framePaths.length, 2);
    assert.equal(qa.audioVolume.meanDb, -16.4);

    const yt = await tools.vct_research({ mode: "video", url: "https://youtu.be/dfGifpSSCfM", save: true });
    assert.equal(fs.existsSync(yt.savedPath), true);

    const status = await tools.vct_status({ limit: 10 });
    assert.ok(status.jobs.length >= 4);
    assert.equal(status.learnedRules.length, 1);

    await assert.rejects(() => tools.vct_probe({ filePath: "missing.mp4" }), /Media file not found/);
    await assert.rejects(() => tools.vct_brand({ action: "init", templateId: "nope" }), /Unknown brand template/);
  } finally {
    ctx.cleanup();
  }
});

test("vct_qa - sampleCount: 0 disables extraction and cleans stale frames; validates sampleCount and requireBrandSystem", async () => {
  const frameCommands = [];
  const ctx = createTestToolsEnv("vct-tools-qa-", {
    binaryRunner: async (bin, args) => {
      if (bin.includes("ffprobe")) {
        return {
          stdout: JSON.stringify({
            format: { format_name: "mov,mp4", duration: "8.0" },
            streams: [{ codec_type: "video", codec_name: "h264", width: 1920, height: 1080, avg_frame_rate: "30/1" }]
          }),
          stderr: ""
        };
      }
      frameCommands.push(args);
      return { stdout: "", stderr: "" };
    }
  });

  try {
    const qaDir = path.join(ctx.worktree, ".vct", "qa_frames");
    fs.mkdirSync(qaDir, { recursive: true });
    const staleFrame = path.join(qaDir, "qa_frame_1.png");
    const keepFile = path.join(qaDir, "notes.txt");
    fs.writeFileSync(staleFrame, "old-png", "utf8");
    fs.writeFileSync(keepFile, "keep", "utf8");

    const qa = await ctx.tools.vct_qa({ videoPath: "sample.mp4", sampleCount: 0 });
    assert.deepEqual(qa.framePaths, []);
    assert.equal(frameCommands.length, 0);
    assert.equal(fs.existsSync(staleFrame), false);
    assert.equal(fs.existsSync(keepFile), true);
    assert.equal(qa.passed, false);
    assert.ok(qa.warnings.some((w) => w.includes("Brand gate failed: requireBrandSystem is enabled")));

    for (const invalid of [-1, 1.5, "2", Number.NaN]) {
      await assert.rejects(
        () => ctx.tools.vct_qa({ videoPath: "sample.mp4", sampleCount: invalid }),
        (err) => err instanceof TypeError && err.message.includes("non-negative integer")
      );
    }
  } finally {
    ctx.cleanup();
  }
});

test("vct_learn - default scopes, category='general' filtering, and invalid scope TypeError", async () => {
  const ctx = createTestToolsEnv("vct-tools-learn-");
  try {
    const addedDefault = await ctx.tools.vct_learn({
      action: "add",
      rule: "Use tight jump cuts on pauses."
    });
    assert.equal(addedDefault.added.scope, "project");
    assert.equal(addedDefault.added.category, "general");

    await ctx.tools.vct_learn({
      action: "add",
      scope: "global",
      category: "captions",
      rule: "Keep captions high contrast."
    });

    const listDefault = await ctx.tools.vct_learn({ action: "list" });
    assert.equal(listDefault.scope, "all");
    assert.equal(listDefault.rules.length, 2);

    const listGeneral = await ctx.tools.vct_learn({ action: "list", category: "general" });
    assert.equal(listGeneral.rules.length, 1);
    assert.equal(listGeneral.rules[0].category, "general");
    assert.equal(listGeneral.rules[0].rule_text, "Use tight jump cuts on pauses.");

    const listAllCats = await ctx.tools.vct_learn({ action: "list", category: "all" });
    assert.equal(listAllCats.rules.length, 2);

    await assert.rejects(
      () => ctx.tools.vct_learn({ action: "add", scope: "all", rule: "Invalid scope on add" }),
      (err) => err instanceof TypeError && err.message.includes('expected "project" or "global"')
    );
    await assert.rejects(
      () => ctx.tools.vct_learn({ action: "list", scope: "workspace" }),
      (err) => err instanceof TypeError && err.message.includes('expected "project", "global", or "all"')
    );
  } finally {
    ctx.cleanup();
  }
});

test("vct_brand & vct_storyboard - input validation and strict durationSec contract", async () => {
  const ctx = createTestToolsEnv("vct-tools-validate-");
  try {
    for (const badConfig of [["not-an-object"], "str", 42]) {
      await assert.rejects(
        () => ctx.tools.vct_brand({ action: "init", templateId: "creator", config: badConfig }),
        (err) => err instanceof TypeError && err.message.includes("plain object")
      );
      await assert.rejects(
        () => ctx.tools.vct_brand({ action: "set", config: badConfig }),
        (err) => err instanceof TypeError && err.message.includes("plain config object")
      );
    }
    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "init", templateId: "creator", config: { colors: ["red"] } }),
      (err) => err instanceof TypeError && err.message.includes("config.colors must be a plain object")
    );
    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "init", templateId: "creator", activeEngine: "premiere" }),
      (err) => err instanceof TypeError && err.message.includes("Invalid activeEngine")
    );

    const invalidIntCases = [
      { columns: 0 },
      { columns: -2 },
      { columns: Number.NaN },
      { columns: 1.5 },
      { rows: 0 },
      { rows: -1 },
      { tileWidth: 0 },
      { tileWidth: Number.NaN }
    ];
    for (const badOpts of invalidIntCases) {
      await assert.rejects(
        () => ctx.tools.vct_storyboard({ action: "contact_sheet", videoPath: "sample.mp4", ...badOpts }),
        TypeError
      );
    }
    for (const badInterval of [0, -0.5, Number.NaN, "2"]) {
      await assert.rejects(
        () => ctx.tools.vct_storyboard({ action: "contact_sheet", videoPath: "sample.mp4", intervalSeconds: badInterval }),
        (err) => err instanceof TypeError && err.message.includes("intervalSeconds must be a positive number")
      );
    }

    // Legacy s.duration alias is unsupported; only durationSec is recognized
    const saved = await ctx.tools.vct_storyboard({
      action: "save_shots",
      shots: [{ title: "No Legacy Alias", duration: 9 }]
    });
    assert.equal(saved.storyboard.shots[0].durationSec, 3);
    assert.equal(Object.hasOwn(saved.storyboard.shots[0], "duration"), false);
  } finally {
    ctx.cleanup();
  }
});

test("createTools multiWorkspace - relative projectDir, PLUGIN_ROOT rejection, active pointer update, and global rules sharing", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-tools-multiws-"));
  const activeWorkspaceFile = path.join(tmpRoot, "active-workspace.json");
  const env = {
    VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: activeWorkspaceFile
  };
  const projA = path.join(tmpRoot, "proj-a");
  const nestedSub = path.join(projA, "nested-sub");
  const projB = path.join(tmpRoot, "proj-b");
  const regularFile = path.join(tmpRoot, "not-a-dir.txt");
  fs.mkdirSync(nestedSub, { recursive: true });
  fs.mkdirSync(projB, { recursive: true });
  fs.writeFileSync(regularFile, "file", "utf8");

  let activeCwd = projA;
  const registry = new VctStoreRegistry(null, { env });
  const tools = createTools({
    storeRegistry: registry,
    multiWorkspace: true,
    getCwd: () => activeCwd,
    getSessionId: () => "multi-sess",
    env
  });

  try {
    // Relative projectDir resolves against getCwd() (projA), NOT process.cwd() (PLUGIN_ROOT)
    const nestedBrand = await tools.vct_brand({
      action: "init",
      templateId: "creator",
      projectDir: "nested-sub"
    });
    assert.equal(nestedBrand.brandPath, path.join(nestedSub, ".vct", "brand-design-system.json"));
    assert.equal(readActiveWorkspace(env), path.resolve(nestedSub));

    // Explicit projectDir updates active workspace pointer and isolates project vs global learned rules
    await tools.vct_learn({
      action: "add",
      scope: "global",
      category: "audio",
      rule: "Keep voiceover at -16 LUFS.",
      projectDir: projA
    });
    assert.equal(readActiveWorkspace(env), path.resolve(projA));

    await tools.vct_learn({
      action: "add",
      scope: "project",
      category: "layout",
      rule: "ProjA-only framing rule.",
      projectDir: projA
    });

    const listB = await tools.vct_learn({ action: "list", projectDir: projB });
    assert.equal(readActiveWorkspace(env), path.resolve(projB));
    assert.equal(listB.rules.length, 1);
    assert.equal(listB.rules[0].scope, "global");
    assert.equal(listB.rules[0].rule_text, "Keep voiceover at -16 LUFS.");

    const listA = await tools.vct_learn({ action: "list", projectDir: projA });
    assert.equal(listA.rules.length, 2);

    // Negative paths: PLUGIN_ROOT, nested PLUGIN_ROOT subpath, missing/file/empty projectDir, null activeCwd
    await assert.rejects(
      () => tools.vct_brand({ action: "get", projectDir: PLUGIN_ROOT }),
      /requires a valid project workspace outside the VCT plugin directory/
    );
    await assert.rejects(
      () => tools.vct_brand({ action: "get", projectDir: path.join(PLUGIN_ROOT, "sidecars", "studio") }),
      /requires a valid project workspace outside the VCT plugin directory/
    );
    await assert.rejects(
      () => tools.vct_brand({ action: "get", projectDir: "   " }),
      (err) => err instanceof TypeError && err.message.includes("projectDir must be a non-empty string")
    );
    await assert.rejects(
      () => tools.vct_brand({ action: "get", projectDir: path.join(tmpRoot, "does-not-exist") }),
      /projectDir does not exist or is not a directory/
    );
    await assert.rejects(
      () => tools.vct_brand({ action: "get", projectDir: regularFile }),
      /projectDir does not exist or is not a directory/
    );

    activeCwd = null;
    await assert.rejects(
      () => tools.vct_brand({ action: "get" }),
      /requires a valid project workspace outside the VCT plugin directory/
    );
    activeCwd = PLUGIN_ROOT;
    await assert.rejects(
      () => tools.vct_status(),
      /requires a valid project workspace outside the VCT plugin directory/
    );
  } finally {
    registry.closeAll();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("vct_brand & vct_research expose targetAudience choices and default cleanly to end-users", async () => {
  const ctx = createTestToolsEnv("vct-tools-audience-");
  try {
    const listed = await ctx.tools.vct_brand({ action: "template_list" });
    assert.ok(Array.isArray(listed.audiences) && listed.audiences.length === 4);
    assert.equal(listed.audiences.map((a) => a.id).includes("end-users"), true);

    const initialized = await ctx.tools.vct_brand({ action: "init", templateId: "neutral" });
    assert.equal(initialized.brand.script.targetAudience, "end-users");

    const scriptCheck = await ctx.tools.vct_research({
      mode: "script_check",
      text: "This plugin skips external deps and C99 clamping overhead."
    });
    assert.equal(scriptCheck.analysis.targetAudience, "end-users");
    assert.ok(scriptCheck.analysis.warnings.some((w) => w.includes("End-Users")));

    const customAudience = await ctx.tools.vct_brand({
      action: "init",
      templateId: "neutral",
      targetAudience: "Medical Researchers",
      language: "es"
    });
    assert.equal(customAudience.brand.script.targetAudience, "Medical Researchers");
    assert.equal(customAudience.brand.script.language, "es");

    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "init", templateId: "neutral", targetAudience: "   " }),
      TypeError
    );
    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "init", templateId: "neutral", targetAudience: 42 }),
      TypeError
    );
  } finally {
    ctx.cleanup();
  }
});
