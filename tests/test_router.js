import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  PRESET_CATEGORIES,
  getPreset,
  listPresets,
  loadBrandTemplatesMap,
  loadPresetCatalog
} from "../lib/presets.js";
import { BRAND_TEMPLATES, getBrandTemplate, listBrandTemplates } from "../lib/brand-templates.js";
import { FALLBACK_CHAINS, checkEngineAvailability, recommendRoute } from "../lib/router.js";
import { formatRender, formatRoute } from "../lib/format-render.js";
import { getEngineInstallHint } from "../lib/doctor.js";
import { VctStore } from "../lib/store.js";
import { createTools } from "../lib/tools.js";

function createRouterTestEnv(prefix, { doctorReport } = {}) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const dbPath = path.join(tmpRoot, "vct.db");
  const worktree = path.join(tmpRoot, "project");
  fs.mkdirSync(worktree, { recursive: true });
  const globalDbPath = path.join(tmpRoot, "global.db");
  const env = {
    VCT_GLOBAL_DB_PATH: globalDbPath,
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json")
  };
  const store = new VctStore({ dbPath, globalDbPath, env, cwd: worktree });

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

  const tools = createTools({
    store,
    getCwd: () => worktree,
    getSessionId: () => "router-test-session",
    env,
    doctorRunner: async () => defaultReport,
    binaryRunner: async () => ({ stdout: "", stderr: "" })
  });

  return {
    tmpRoot,
    worktree,
    store,
    tools,
    cleanup() {
      store.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  };
}

test("lib/presets.js - loads all 35 presets, enforces immutability, and returns defensive clones", () => {
  assert.deepEqual(PRESET_CATEGORIES, ["brand-template", "style", "shot"]);

  const catalog = loadPresetCatalog();
  assert.equal(catalog.brandTemplates.length, 6);
  assert.equal(catalog.styles.length, 14);
  assert.equal(catalog.shots.length, 15);
  assert.equal(catalog.all.length, 35);
  assert.equal(Object.isFrozen(catalog), true);
  assert.equal(Object.isFrozen(catalog.all), true);
  assert.equal(Object.isFrozen(catalog.styles[0]), true);

  const styles = listPresets({ category: "style" });
  assert.equal(styles.length, 14);
  const firstStyle = styles[0];
  const originalName = firstStyle.name;
  const originalTag0 = firstStyle.tags[0];
  firstStyle.name = "MUTATED";
  firstStyle.tags[0] = "mutated-tag";
  firstStyle.tokens.palette.push("#FFFFFF");

  const refetched = getPreset(firstStyle.id, { category: "style" });
  assert.equal(refetched.name, originalName);
  assert.equal(refetched.tags[0], originalTag0);
  assert.equal(refetched.tokens.palette.includes("#FFFFFF"), false);

  refetched.summary = "MUTATED_SUMMARY";
  assert.notEqual(getPreset(firstStyle.id).summary, "MUTATED_SUMMARY");
});

test("lib/presets.js - listPresets filters by category, engine, tag, query, and rejects invalid inputs", () => {
  assert.equal(listPresets().length, 35);
  assert.equal(listPresets({ category: "brand-templates" }).length, 6);
  assert.equal(listPresets({ category: "styles" }).length, 14);
  assert.equal(listPresets({ category: "shots" }).length, 15);

  const p5Styles = listPresets({ category: "style", engine: "p5" });
  assert.deepEqual(
    p5Styles.map((p) => p.id),
    ["p5-brush-watercolor", "p5-chalk-diagram", "pixelfx-arcade-crt", "pixelfx-glitch-hud"]
  );

  const noirPresets = listPresets({ tag: "noir" });
  assert.deepEqual(
    noirPresets.map((p) => p.id),
    ["lemo-neo-noir"]
  );

  const watercolorQuery = listPresets({ query: "watercolor" });
  assert.deepEqual(
    watercolorQuery.map((p) => p.id).sort(),
    ["hand-drawn-diagram", "p5-brush-watercolor"]
  );

  const watercolorStyleQuery = listPresets({ category: "style", query: "watercolor" });
  assert.deepEqual(
    watercolorStyleQuery.map((p) => p.id),
    ["p5-brush-watercolor"]
  );

  const combined = listPresets({ category: "style", engine: "p5", tag: "retro" });
  assert.deepEqual(
    combined.map((p) => p.id),
    ["pixelfx-arcade-crt"]
  );

  assert.equal(getPreset("lemo-neo-noir", { category: "style" }).engine, "hyperframes");
  assert.equal(getPreset("lemo-neo-noir", { category: "shot" }), null);
  assert.equal(getPreset("non-existent-preset-id"), null);

  for (const badId of [null, undefined, "", "   ", 42, []]) {
    assert.throws(
      () => getPreset(badId),
      (err) => err instanceof TypeError && err.message.includes("non-empty preset id")
    );
  }

  for (const badCat of ["", "   ", "unknown", 123, [], false]) {
    assert.throws(() => listPresets({ category: badCat }), TypeError);
  }
  for (const badEngine of [123, [], {}, "premiere"]) {
    assert.throws(() => listPresets({ engine: badEngine }), TypeError);
  }
  for (const badTag of [123, [], {}]) {
    assert.throws(
      () => listPresets({ tag: badTag }),
      (err) => err instanceof TypeError && err.message.includes("tag filter must be a string")
    );
  }
  for (const badQuery of [123, [], {}]) {
    assert.throws(
      () => listPresets({ query: badQuery }),
      (err) => err instanceof TypeError && err.message.includes("query filter must be a string")
    );
  }
});

test("lib/brand-templates.js & vct_brand - neutral template, defensive clones, and unknown IDs", async () => {
  const expectedIds = ["creator", "dev-technical", "documentary", "neutral", "shorts-vertical", "tech-promo"];
  assert.deepEqual(Object.keys(BRAND_TEMPLATES).sort(), expectedIds);
  assert.equal(Object.isFrozen(BRAND_TEMPLATES), true);
  assert.equal(Object.isFrozen(BRAND_TEMPLATES.neutral), true);

  const loadedMap = loadBrandTemplatesMap();
  assert.deepEqual(Object.keys(loadedMap).sort(), expectedIds);

  const listed = listBrandTemplates();
  assert.deepEqual(
    listed.map((t) => t.id).sort(),
    expectedIds
  );
  assert.equal("category" in listed[0], false);

  const neutralCopy = getBrandTemplate("neutral");
  assert.equal(neutralCopy.id, "neutral");
  assert.equal(neutralCopy.aspectRatio, "16:9");
  assert.equal(neutralCopy.resolution, "1920x1080");
  assert.equal(neutralCopy.fps, 30);
  neutralCopy.colors.accent = "#000000";
  assert.equal(getBrandTemplate("neutral").colors.accent, "#2DD4BF");
  assert.equal(BRAND_TEMPLATES.neutral.colors.accent, "#2DD4BF");

  assert.equal(getBrandTemplate("does-not-exist"), null);
  for (const badId of ["", "   ", null, undefined, 99, []]) {
    assert.throws(
      () => getBrandTemplate(badId),
      (err) => err instanceof TypeError && err.message.includes("non-empty templateId")
    );
  }

  const ctx = createRouterTestEnv("vct-brand-neutral-");
  try {
    const res = await ctx.tools.vct_brand({ action: "init", templateId: "neutral" });
    assert.equal(res.action, "init");
    assert.equal(res.brand.id, "neutral");
    assert.equal(res.brand.name, "Neutral Studio Baseline");
    assert.equal(res.brand.colors.primary, "#E5E7EB");
    assert.equal(fs.existsSync(res.brandPath), true);
    assert.equal(fs.existsSync(res.brandMarkdownPath), true);

    await assert.rejects(
      () => ctx.tools.vct_brand({ action: "init", templateId: "unknown-template" }),
      (err) => err instanceof Error && err.message.includes('Unknown brand template "unknown-template"')
    );
  } finally {
    ctx.cleanup();
  }
});

test("lib/router.js - checkEngineAvailability evaluates runtime prerequisites and script entries", () => {
  const unknown = checkEngineAvailability("hyperframes", null, { platform: "linux" });
  assert.equal(unknown.known, false);
  assert.equal(unknown.available, null);
  assert.deepEqual(unknown.missing, []);
  assert.equal(unknown.installHint, "npm install --save-dev hyperframes | FFmpeg: sudo apt install ffmpeg");

  const hfMissing = checkEngineAvailability(
    "hyperframes",
    { ffmpeg: true, hyperframes: false },
    { platform: "win32" }
  );
  assert.equal(hfMissing.known, true);
  assert.equal(hfMissing.available, false);
  assert.deepEqual(hfMissing.missing, ["hyperframes"]);
  assert.equal(hfMissing.installHint, "npm install --save-dev hyperframes");

  const p5HtmlMissingBrowser = checkEngineAvailability(
    "p5",
    { ffmpeg: true, browser: false },
    { entry: "sketch.html", platform: "linux" }
  );
  assert.equal(p5HtmlMissingBrowser.available, false);
  assert.deepEqual(p5HtmlMissingBrowser.missing, ["browser"]);
  assert.ok(p5HtmlMissingBrowser.installHint.includes("Playwright Chromium"));

  const threeScriptReady = checkEngineAvailability(
    "threejs",
    { node: true, ffmpeg: false, browser: false },
    { entry: "scene.mjs", platform: "linux" }
  );
  assert.equal(threeScriptReady.available, true);
  assert.deepEqual(threeScriptReady.missing, []);
  assert.equal(threeScriptReady.installHint, null);

  assert.throws(() => checkEngineAvailability("davinci", { ffmpeg: true }), TypeError);
  assert.throws(() => checkEngineAvailability("ffmpeg", ["bad"]), TypeError);
  assert.throws(() => checkEngineAvailability("ffmpeg", "bad"), TypeError);
});

test("lib/router.js - recommendRoute maps all content types, aesthetics, fallbacks, presets, and aspect ratios", () => {
  const allReady = {
    ffmpeg: true,
    hyperframes: true,
    remotion: true,
    browser: true,
    blender: true
  };

  const cases = [
    {
      input: { contentType: "talking-head", aesthetic: "youtube tutorial", availableRuntimes: allReady },
      expectedEngine: "hyperframes",
      expectedTemplate: "creator",
      expectedStep: "vct_transcribe"
    },
    {
      input: { contentType: "saas-promo", aesthetic: "glassmorphism launch", availableRuntimes: allReady },
      expectedEngine: "remotion",
      expectedTemplate: "tech-promo",
      expectedStep: "vct_beat_sync"
    },
    {
      input: { contentType: "explainer", aesthetic: "hand-painted watercolor", availableRuntimes: allReady },
      expectedEngine: "p5",
      expectedTemplate: "neutral"
    },
    {
      input: { contentType: "pixel-vfx", aesthetic: "retro arcade crt", availableRuntimes: allReady },
      expectedEngine: "p5",
      expectedTemplate: "neutral"
    },
    {
      input: { contentType: "3d-physics", aesthetic: "rapier simulation", availableRuntimes: allReady },
      expectedEngine: "threejs",
      expectedTemplate: "tech-promo"
    },
    {
      input: { contentType: "cgi-hardware", aesthetic: "exploded cycles", availableRuntimes: allReady },
      expectedEngine: "blender",
      expectedTemplate: "tech-promo"
    },
    {
      input: { contentType: "rough-cut", inputs: ["clip_a.mp4", "clip_b.mp4"], availableRuntimes: allReady },
      expectedEngine: "ffmpeg",
      expectedTemplate: "neutral"
    }
  ];

  for (const tc of cases) {
    const route = recommendRoute(tc.input);
    assert.equal(route.primaryEngine, tc.expectedEngine);
    assert.equal(route.runtimeAvailable, true);
    assert.equal(route.fallbackEngine, null);
    assert.equal(route.installHint, null);
    assert.equal(route.suggestedBrandTemplate, tc.expectedTemplate);
    assert.equal(route.stylePresets.length, 3);
    assert.equal(route.shotPresets.length, 4);
    if (tc.expectedStep) {
      assert.ok(route.recommendedPipeline.some((step) => step.tool === tc.expectedStep));
    }
  }

  // Exact top preset matching
  const handPaintedRoute = recommendRoute({ contentType: "hand-painted", aesthetic: "watercolor" });
  assert.equal(handPaintedRoute.stylePresets[0].id, "p5-brush-watercolor");

  const pixelRoute = recommendRoute({ contentType: "pixel-vfx", aesthetic: "arcade crt" });
  assert.equal(pixelRoute.stylePresets[0].id, "pixelfx-arcade-crt");

  // Aspect ratio & documentary template suggestion
  const shortsRoute = recommendRoute({ contentType: "talking-head", aspectRatio: "9:16" });
  assert.equal(shortsRoute.aspectRatio, "9:16");
  assert.equal(shortsRoute.suggestedBrandTemplate, "shorts-vertical");

  const docRoute = recommendRoute({ contentType: "documentary", aesthetic: "neo-noir" });
  assert.equal(docRoute.primaryEngine, "hyperframes");
  assert.equal(docRoute.suggestedBrandTemplate, "documentary");
  assert.equal(docRoute.stylePresets[0].id, "lemo-neo-noir");

  // Fallback chain when primary runtime is unavailable
  assert.deepEqual(FALLBACK_CHAINS.blender, ["threejs", "hyperframes", "ffmpeg"]);
  const blenderMissingReport = {
    runtimes: {
      ffmpeg: { ok: true },
      browser: { ok: true },
      hyperframes: { ok: true },
      remotion: { ok: false },
      blender: { ok: false }
    }
  };
  const fallbackRoute = recommendRoute(
    { contentType: "cgi-hardware", inputs: ["rig.blend"], availableRuntimes: blenderMissingReport },
    { platform: "win32" }
  );
  assert.equal(fallbackRoute.primaryEngine, "blender");
  assert.equal(fallbackRoute.runtimeAvailable, false);
  assert.deepEqual(fallbackRoute.missingRuntimes, ["blender"]);
  assert.equal(fallbackRoute.installHint, getEngineInstallHint("blender", "win32", blenderMissingReport));
  assert.equal(fallbackRoute.fallbackEngine, "threejs");
  assert.equal(fallbackRoute.fallbackAvailable, true);

  // All runtimes unavailable -> fallbackEngine is null
  const noneReady = { ffmpeg: false, hyperframes: false, remotion: false, browser: false, blender: false };
  const noFallback = recommendRoute({ contentType: "saas-promo", availableRuntimes: noneReady }, { platform: "linux" });
  assert.equal(noFallback.primaryEngine, "remotion");
  assert.equal(noFallback.runtimeAvailable, false);
  assert.equal(noFallback.fallbackEngine, null);
  assert.equal(noFallback.fallbackAvailable, null);
  assert.equal(
    noFallback.installHint,
    "npm install --save-dev @remotion/cli remotion | FFmpeg: sudo apt install ffmpeg"
  );

  // Negative-path validation
  assert.throws(() => recommendRoute({ aspectRatio: "21:9" }), TypeError);
  assert.throws(() => recommendRoute({ contentType: 42 }), TypeError);
  assert.throws(() => recommendRoute({ aesthetic: ["noir"] }), TypeError);
  assert.throws(() => recommendRoute({ inputs: 123 }), TypeError);
  assert.throws(() => recommendRoute({ inputs: [123] }), TypeError);
  assert.throws(() => recommendRoute({ availableRuntimes: [] }), TypeError);
});

test("vct_route & lib/format-render.js - recommend, list_presets, get_preset, errors, and Markdown formatting", async () => {
  const ctx = createRouterTestEnv("vct-route-tool-", {
    doctorReport: {
      runtimes: {
        ffmpeg: { ok: true },
        remotion: { ok: false },
        hyperframes: { ok: true },
        browser: { ok: true },
        blender: { ok: false }
      }
    }
  });

  try {
    await ctx.tools.vct_brand({ action: "init", templateId: "shorts-vertical" });

    const rec = await ctx.tools.vct_route({
      action: "recommend",
      contentType: "saas-promo",
      aesthetic: "glassmorphism"
    });
    assert.equal(rec.action, "recommend");
    assert.equal(rec.aspectRatio, "9:16");
    assert.equal(rec.primaryEngine, "remotion");
    assert.equal(rec.runtimeAvailable, false);
    assert.equal(rec.fallbackEngine, "hyperframes");
    assert.equal(rec.suggestedBrandTemplate, "shorts-vertical");

    const recMd = formatRoute(rec);
    assert.ok(recMd.includes("## vct_route (Recommendation)"));
    assert.ok(recMd.includes("- **Primary Engine:** `remotion` (Unavailable)"));
    assert.ok(recMd.includes("- **Available Fallback Engine:** `hyperframes`"));
    assert.ok(recMd.includes("### Matched Style Presets"));
    assert.ok(recMd.includes("### Matched Shot Presets"));
    assert.ok(recMd.includes("### Recommended Pipeline"));

    const status = await ctx.tools.vct_status({ limit: 5 });
    assert.equal(status.jobs[0].tool, "vct_route");
    assert.equal(status.jobs[0].engine, "remotion");

    const listed = await ctx.tools.vct_route({
      action: "list_presets",
      category: "shot",
      engine: "threejs"
    });
    assert.equal(listed.action, "list_presets");
    assert.ok(listed.presets.length >= 2);
    assert.ok(listed.presets.every((p) => p.category === "shot"));

    const listMd = formatRoute(listed);
    assert.ok(listMd.includes("## vct_route (Presets)"));
    assert.ok(listMd.includes(`- **Count:** ${listed.presets.length}`));
    assert.ok(listMd.includes("| ID | Category | Engine | Name |"));

    const emptyListMd = formatRoute({ action: "list_presets", presets: [] });
    assert.ok(emptyListMd.includes("_No matching presets found._"));

    const single = await ctx.tools.vct_route({ action: "get_preset", id: "physics-drop" });
    assert.equal(single.action, "get_preset");
    assert.equal(single.preset.id, "physics-drop");
    assert.equal(single.preset.engine, "threejs");

    const singleMd = formatRoute(single);
    assert.ok(singleMd.includes("## vct_route (physics-drop)"));
    assert.ok(singleMd.includes("- **Engine:** `threejs`"));
    assert.ok(singleMd.includes("```json"));

    const renderMd = formatRender({
      engine: "hyperframes",
      isSmokeTest: true,
      previewSeconds: 5,
      resolution: "1080x1920",
      fps: 30,
      outPath: "/tmp/out.mp4",
      durationMs: 123,
      commandPreview: "npx hyperframes render",
      jianying: {
        draftDir: "/tmp/out.jianying",
        draftContentPath: "/tmp/out.jianying/draft_content.json"
      }
    });
    assert.ok(renderMd.includes("- **Mode:** Smoke Test (5s)"));
    assert.ok(renderMd.includes("- **JianYing Draft:** `/tmp/out.jianying`"));

    await assert.rejects(
      () => ctx.tools.vct_route({ action: "get_preset", id: "missing-preset" }),
      (err) => err instanceof Error && err.message.includes('Preset not found: "missing-preset"')
    );
    await assert.rejects(
      () => ctx.tools.vct_route({ action: "get_preset" }),
      (err) => err instanceof TypeError && err.message.includes("non-empty preset id")
    );
    await assert.rejects(
      () => ctx.tools.vct_route({ action: "bogus" }),
      (err) => err instanceof Error && err.message.includes('Unsupported vct_route action "bogus"')
    );
  } finally {
    ctx.cleanup();
  }
});
