import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveVideoPaths } from "../lib/library-paths.js";
import { VctStoreRegistry } from "../lib/store.js";
import { PLUGIN_ROOT } from "../lib/store-schema.js";
import { readActiveWorkspace } from "../hooks/hook-utils.js";
import { createTools } from "../lib/tools.js";
import { analyzeScript, extractYouTubeVideoId, parseCaptionXml } from "../lib/research.js";
import { createTestToolsEnv } from "./helpers/group-b-helpers.js";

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

test("createTools - 5-axis profile, learn, storyboard, research, probe, and qa workflows", async () => {
  const ctx = createTestToolsEnv("vct-tools-");
  const { tools } = ctx;
  try {
    const axes = await tools.vct_brand({ action: "axes_list" });
    assert.equal(axes.action, "axes_list");
    assert.ok(axes.formats.length >= 4);
    assert.ok(axes.themes.length >= 1);
    assert.ok(axes.mediums.length >= 1);
    assert.ok(axes.editorials.length >= 1);
    assert.equal(axes.bundles.length, 6);

    const bundles = await tools.vct_brand({ action: "bundle_list" });
    assert.equal(bundles.bundles.length, 6);
    assert.ok(bundles.bundles.some((b) => b.id === "neutral"));

    const catalog = await tools.vct_brand({ action: "theme_catalog", source: "builtin" });
    assert.equal(catalog.action, "theme_catalog");
    assert.ok(catalog.count >= 1);
    assert.ok(catalog.items.every((item) => item.source === "builtin"));

    const initProfile = await tools.vct_brand({
      action: "init",
      bundle: "creator",
      config: { theme: { colors: { accent: "#10B981" } } },
      activeEngine: "hyperframes"
    });
    assert.equal(initProfile.profile.schemaVersion, 2);
    assert.equal(initProfile.profile.theme.colors.accent, "#10B981");

    const exported = await tools.vct_brand({
      action: "export_hyperframes",
      outPath: "hf/index.html",
      title: "Demo Export",
      compositionId: "hero",
      durationSec: 8
    });
    assert.equal(exported.action, "export_hyperframes");
    assert.equal(exported.compositionId, "hero");
    assert.equal(fs.existsSync(exported.outPath), true);

    const learned = await tools.vct_brand({
      action: "rule_add",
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

    const probe = await tools.vct_qa({ action: "probe", filePath: "sample.mp4" });
    assert.equal(probe.video.width, 1920);
    assert.equal(probe.video.fps, 30);

    const qa = await tools.vct_qa({ action: "qa", videoPath: "sample.mp4", sampleCount: 2 });
    assert.equal(qa.passed, true);
    assert.equal(qa.framePaths.length, 2);
    assert.equal(qa.loudness.integratedLufs, -16.1);
    assert.equal(qa.loudness.truePeakDb, -1.5);

    const yt = await tools.vct_research({ mode: "video", url: "https://youtu.be/dfGifpSSCfM", save: true });
    assert.equal(fs.existsSync(yt.savedPath), true);
    assert.equal(typeof yt.axisTakeaways?.format === "string" && yt.axisTakeaways.format.length > 0, true);
    assert.equal(typeof yt.axisTakeaways?.editorial === "string" && yt.axisTakeaways.editorial.length > 0, true);

    const status = await tools.vct_system({ action: "job_list", limit: 10 });
    assert.ok(status.jobs.length >= 4);
    assert.equal(status.learnedRules.length, 1);

    await assert.rejects(() => tools.vct_qa({ action: "probe", filePath: "missing.mp4" }), /Media file not found/);
    await assert.rejects(() => tools.vct_brand({ action: "init", bundle: "nope" }), /Unknown bundle/);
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
    const qaDir = resolveVideoPaths(ctx.worktree).qaFramesDir;
    fs.mkdirSync(qaDir, { recursive: true });
    const staleFrame = path.join(qaDir, "qa_frame_1.png");
    const keepFile = path.join(qaDir, "notes.txt");
    fs.writeFileSync(staleFrame, "old-png", "utf8");
    fs.writeFileSync(keepFile, "keep", "utf8");

    const qa = await ctx.tools.vct_qa({ action: "qa", videoPath: "sample.mp4", sampleCount: 0 });
    assert.deepEqual(qa.framePaths, []);
    assert.equal(frameCommands.length, 0);
    assert.equal(fs.existsSync(staleFrame), false);
    assert.equal(fs.existsSync(keepFile), true);
    assert.equal(qa.passed, false);
    assert.ok(qa.warnings.some((w) => w.includes("Profile gate failed: requireBrandSystem is enabled")));

    for (const invalid of [-1, 1.5, "2", Number.NaN]) {
      await assert.rejects(
        () => ctx.tools.vct_qa({ action: "qa", videoPath: "sample.mp4", sampleCount: invalid }),
        (err) => err instanceof TypeError && err.message.includes("non-negative integer")
      );
    }
  } finally {
    ctx.cleanup();
  }
});

test("vct_brand rules - default scopes, category='general' filtering, and invalid scope TypeError", async () => {
  const ctx = createTestToolsEnv("vct-tools-learn-");
  try {
    const addedDefault = await ctx.tools.vct_brand({
      action: "rule_add",
      rule: "Use tight jump cuts on pauses."
    });
    assert.equal(addedDefault.added.scope, "project");
    assert.equal(addedDefault.added.category, "general");

    await ctx.tools.vct_brand({
      action: "rule_add",
      scope: "global",
      category: "captions",
      rule: "Keep captions high contrast."
    });

    const listDefault = await ctx.tools.vct_brand({ action: "rule_list" });
    assert.equal(listDefault.scope, "all");
    assert.equal(listDefault.rules.length, 2);

    const listGeneral = await ctx.tools.vct_brand({ action: "rule_list", category: "general" });
    assert.equal(listGeneral.rules.length, 1);
    assert.equal(listGeneral.rules[0].category, "general");
    assert.equal(listGeneral.rules[0].rule_text, "Use tight jump cuts on pauses.");

    const listAllCats = await ctx.tools.vct_brand({ action: "rule_list", category: "all" });
    assert.equal(listAllCats.rules.length, 2);

    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "rule_add", scope: "all", rule: "Invalid scope on add" }),
      (err) => err instanceof TypeError && err.message.includes('expected "project", "series", or "global"')
    );
    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "rule_list", scope: "workspace" }),
      (err) => err instanceof TypeError && err.message.includes('expected "project", "series", "global", or "all"')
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
        () => ctx.tools.vct_brand({ action: "init", bundle: "creator", config: badConfig }),
        (err) => err instanceof TypeError && err.message.includes("plain object")
      );
      await assert.rejects(
        () => ctx.tools.vct_brand({ action: "set", config: badConfig }),
        (err) => err instanceof TypeError && err.message.includes("plain object")
      );
    }
    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "init", bundle: "creator", config: { colors: { accent: "#fff" } } }),
      (err) => err instanceof TypeError && err.message.includes("Unknown vct_brand config key")
    );
    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "init", bundle: "creator", activeEngine: "premiere" }),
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
      bundle: "creator",
      projectDir: "nested-sub"
    });
    assert.equal(nestedBrand.profilePath, path.join(nestedSub, ".vct", "profile.json"));
    assert.equal(readActiveWorkspace(env), path.resolve(nestedSub));

    // Explicit projectDir updates active workspace pointer and isolates project vs global learned rules
    await tools.vct_brand({
      action: "rule_add",
      scope: "global",
      category: "audio",
      rule: "Keep voiceover at -16 LUFS.",
      projectDir: projA
    });
    assert.equal(readActiveWorkspace(env), path.resolve(projA));

    await tools.vct_brand({
      action: "rule_add",
      scope: "project",
      category: "layout",
      rule: "ProjA-only framing rule.",
      projectDir: projA
    });

    const listB = await tools.vct_brand({ action: "rule_list", projectDir: projB });
    assert.equal(readActiveWorkspace(env), path.resolve(projA));
    assert.equal(listB.rules.length, 1);
    assert.equal(listB.rules[0].scope, "global");
    assert.equal(listB.rules[0].rule_text, "Keep voiceover at -16 LUFS.");

    const listA = await tools.vct_brand({ action: "rule_list", projectDir: projA });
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
      () => tools.vct_system({ action: "job_list" }),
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
    const listed = await ctx.tools.vct_brand({ action: "bundle_list" });
    assert.ok(Array.isArray(listed.audiences) && listed.audiences.length === 4);
    assert.equal(listed.audiences.map((a) => a.id).includes("end-users"), true);

    const initialized = await ctx.tools.vct_brand({ action: "init", bundle: "neutral" });
    assert.equal(initialized.profile.editorial.script.targetAudience, "end-users");

    const scriptCheck = await ctx.tools.vct_research({
      mode: "script_check",
      text: "This plugin skips external deps and C99 clamping overhead."
    });
    assert.equal(scriptCheck.analysis.targetAudience, "end-users");
    assert.ok(scriptCheck.analysis.warnings.some((w) => w.includes("End-Users")));

    const customAudience = await ctx.tools.vct_brand({
      action: "init",
      bundle: "neutral",
      targetAudience: "Medical Researchers",
      language: "es"
    });
    assert.equal(customAudience.profile.editorial.script.targetAudience, "Medical Researchers");
    assert.equal(customAudience.profile.editorial.script.language, "es");

    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "init", bundle: "neutral", targetAudience: "   " }),
      TypeError
    );
    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "init", bundle: "neutral", targetAudience: 42 }),
      TypeError
    );
  } finally {
    ctx.cleanup();
  }
});

test("vct_brand clone_style & install_theme - applyAxes subset, medium rejection, SFX preservation, and low-confidence gate", async () => {
  const ctx = createTestToolsEnv("vct-tools-clone-gate-", {
    binaryRunner: async (bin, args) => {
      if (String(args[0] || "").endsWith("style_probe.mjs")) {
        return {
          stdout: JSON.stringify({
            ok: true,
            videoCount: 1,
            aggregate: {
              resolution: "1080x1350",
              aspectRatio: "4:5",
              fps: 24,
              avgCutsPerMinute: 18,
              avgShotSeconds: 3.3,
              colors: { background: "#0A0A0F", primary: "#F8FAFC", accent: "#38BDF8" },
              contactSheetPaths: []
            },
            extractedAxes: {
              format: { resolution: "1080x1350", aspectRatio: "4:5", fps: 24, suggestedTargetLufs: -14 },
              theme: { source: "reference-video", colors: { background: "#0A0A0F", primary: "#F8FAFC", accent: "#38BDF8" } },
              editorial: { pacing: { maxShotSeconds: 3.3, zoomOnEmphasis: true } },
              mediumHints: { cadence: "fast", brightness: "dark", saturation: "vibrant", tags: ["high-contrast"] }
            }
          }),
          stderr: ""
        };
      }
      return { stdout: "", stderr: "" };
    }
  });
  try {
    const initial = await ctx.tools.vct_brand({
      action: "init",
      bundle: "creator",
      config: {
        editorial: {
          sfx: { pack: "custom-foley", ambienceDb: -32, transitionDb: -15, accentDb: -12, bgmDuckDb: -24 }
        }
      }
    });
    assert.equal(initial.profile.editorial.sfx.pack, "custom-foley");

    // Reject auto-applying "medium" in clone_style
    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "clone_style", referenceVideos: ["sample.mp4"], applyAxes: ["format", "medium"] }),
      (err) => err instanceof TypeError && err.message.includes('Axis "medium" cannot be auto-applied by clone_style')
    );

    // Apply subset ["format", "editorial"] -> theme remains untouched AND custom SFX mix is preserved
    const origAccent = initial.profile.theme.colors.accent;
    const cloned = await ctx.tools.vct_brand({
      action: "clone_style",
      referenceVideos: ["sample.mp4"],
      applyAxes: ["format", "editorial"]
    });
    assert.deepEqual(cloned.appliedAxes, ["format", "editorial"]);
    assert.equal(cloned.profile.format.aspectRatio, "4:5");
    assert.equal(cloned.profile.format.resolution, "1080x1350");
    assert.equal(cloned.profile.format.fps, 24);
    assert.equal(cloned.profile.format.targetLufs, -14);
    assert.equal(cloned.profile.editorial.pacing.maxShotSeconds, 3.3);
    assert.equal(cloned.profile.editorial.pacing.zoomOnEmphasis, true);
    assert.equal(cloned.profile.editorial.sfx.pack, "custom-foley");
    assert.equal(cloned.profile.editorial.sfx.ambienceDb, -32);
    assert.equal(cloned.profile.theme.colors.accent, origAccent);

    // Low-confidence DESIGN.md install_theme leaves .vct/profile.json unchanged
    const profileBeforePath = path.join(ctx.worktree, ".vct", "profile.json");
    const profileBeforeRaw = fs.readFileSync(profileBeforePath, "utf8");
    const lowConfFile = path.join(ctx.worktree, "vague-design.md");
    fs.writeFileSync(lowConfFile, "# Notes\nJust some vague prose without hex colors or font names.\n", "utf8");
    const installRes = await ctx.tools.vct_brand({
      action: "install_theme",
      source: "local",
      localFilePath: lowConfFile,
      slug: "vague-local"
    });
    assert.equal(installRes.action, "install_theme");
    assert.equal(installRes.needsConfirmation, true);
    assert.equal(installRes.appliedToProfile, false);
    assert.equal(fs.readFileSync(profileBeforePath, "utf8"), profileBeforeRaw);
  } finally {
    ctx.cleanup();
  }
});
