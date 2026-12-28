import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { formatRoute } from "../lib/format-render.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";
import { TOOL_DEFINITIONS } from "../lib/tool-schemas.js";
import { createRouteTools } from "../lib/tools-route.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const VCT_CLI_SCRIPT = path.join(REPO_ROOT, "tools", "node", "vct_cli.mjs");

function createRouteRegistryEnv(prefix, binaryRunner) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const worktree = path.join(tmpRoot, "project");
  fs.mkdirSync(worktree, { recursive: true });
  const env = {
    VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json")
  };
  let store = null;
  try {
    store = new VctStore({ dbPath: path.join(tmpRoot, "vct.db"), globalDbPath: env.VCT_GLOBAL_DB_PATH, env, cwd: worktree });
  } catch (err) {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
    throw err;
  }
  const routeTools = createRouteTools({
    store,
    getCwd: () => worktree,
    getSessionId: () => "hf-registry-route-session",
    doctorRunner: async () => ({ runtimes: { ffmpeg: { ok: true }, hyperframes: { ok: true }, browser: { ok: true }, blender: { ok: true } } }),
    binaryRunner,
    env
  });
  return {
    tmpRoot,
    worktree,
    store,
    routeTools,
    cleanup() {
      store.close();
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
  };
}

function createFakeHyperframesCli(dir, logFile) {
  const scriptPath = path.join(dir, "fake-hyperframes.mjs");
  const source = [
    'import fs from "node:fs";',
    "const args = process.argv.slice(2);",
    `fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ cwd: process.cwd(), args }) + "\\n", "utf8");`,
    'if (args[0] === "catalog") {',
    '  console.log(JSON.stringify({ tier: "words", shown: 2, total: 450, results: [',
    '    { name: "crt-scanlines", type: "block", tags: ["retro"], description: "CRT scanlines overlay" },',
    '    { name: "neon-grid", type: "component", tags: ["retro", "3d"], description: "Neon horizon grid" }',
    "  ]}));",
    "  process.exit(0);",
    "}",
    'if (args[0] === "add") {',
    '  const dirArg = args.find((a) => a.startsWith("--dir=")) || "";',
    '  const names = args.slice(1).filter((a) => !a.startsWith("--"));',
    '  console.log(JSON.stringify({ files: names.map((n) => ({ path: `src/registry/${n}.html`, status: "written" })), snippet: `<hf-block names="${names.join(",")}" dir="${dirArg.slice(6)}" />`, dependencies: ["gsap"] }));',
    "  process.exit(0);",
    "}",
    'console.error("Unexpected command: " + args.join(" "));',
    "process.exit(2);"
  ].join("\n");
  fs.writeFileSync(scriptPath, source, "utf8");
  return scriptPath;
}

test("TOOL_DEFINITIONS - vct_storyboard schema exposes 5-axis categories, themeSlug, and registry params", () => {
  const sbDef = TOOL_DEFINITIONS.find((t) => t.name === "vct_storyboard");
  assert.ok(sbDef, "vct_storyboard definition missing");
  const props = sbDef.inputSchema.properties;
  for (const act of ["route_recommend", "preset_list", "preset_get", "registry_search", "registry_add", "thumbnail_score"]) {
    assert.ok(props.action.enum.includes(act), `Missing action ${act}`);
  }
  assert.deepEqual(props.category.enum, ["all", "format", "theme", "medium", "editorial", "bundle", "shot"]);
  assert.equal(props.themeSlug.type, "string");
  assert.deepEqual(props.type.enum, ["block", "component"]);
  assert.equal(props.onDevice.type, "boolean");
  assert.equal(props.limit.type, "integer");
  assert.equal(props.names.type, "array");
  assert.equal(props.names.items.type, "string");
  assert.equal(props.vars.type, "object");
  assert.equal(props.force.type, "boolean");
  assert.equal(props.tag.type, "string");
  assert.equal(props.query.type, "string");
});

test("createRouteTools (handleRoute) - 5-axis list_presets, get_preset, and recommend with active profile", async () => {
  const ctx = createRouteRegistryEnv("vct-route-5axis-", async () => ({ stdout: "{}", stderr: "" }));
  try {
    const profile = resolveBundleProfile("dev-technical");
    ctx.store.saveProfile(ctx.worktree, profile, { writeFiles: true });

    const allPresets = await ctx.routeTools.handleRoute({ action: "list_presets", category: "all" });
    assert.equal(allPresets.presets.length, 63);
    assert.equal((await ctx.routeTools.handleRoute({ action: "list_presets", category: "format" })).presets.length, 6);
    assert.equal((await ctx.routeTools.handleRoute({ action: "list_presets", category: "theme" })).presets.length, 5);
    assert.equal((await ctx.routeTools.handleRoute({ action: "list_presets", category: "medium" })).presets.length, 25);
    assert.equal((await ctx.routeTools.handleRoute({ action: "list_presets", category: "editorial" })).presets.length, 6);
    assert.equal((await ctx.routeTools.handleRoute({ action: "list_presets", category: "bundle" })).presets.length, 6);
    assert.equal((await ctx.routeTools.handleRoute({ action: "list_presets", category: "shot" })).presets.length, 15);

    const glass = await ctx.routeTools.handleRoute({ action: "get_preset", category: "medium", id: "liquid-glass-ui" });
    assert.equal(glass.preset.category, "medium");
    assert.equal(glass.preset.fallbackMediumId, "editorial-dark-ui");

    const rec = await ctx.routeTools.handleRoute({ action: "recommend", contentType: "liquid-glass promo", aesthetic: "liquid-glass webgpu" });
    assert.equal(rec.primaryMedium.id, "liquid-glass-ui");
    assert.equal(rec.fallbackMediumId, "editorial-dark-ui");
    assert.equal(rec.activeAxes.activeBundle, "dev-technical");
    assert.equal(rec.runtimeWarnings.length, 1);

    await assert.rejects(() => ctx.routeTools.handleRoute({ action: "list_presets", category: "style" }), TypeError);
    await assert.rejects(() => ctx.routeTools.handleRoute({ action: "get_preset", category: "theme", id: "nonexistent" }), /Preset not found/);
  } finally {
    ctx.cleanup();
  }
});

test("createRouteTools (handleRoute) - recommend registryHint, read-only registry_search, registry_add SQLite job & id fallback", async () => {
  const runnerCalls = [];
  const ctx = createRouteRegistryEnv("vct-route-reg-", async (cmd, args, opts) => {
    runnerCalls.push({ cmd, args, opts });
    if (args[0] === "catalog") {
      return { stdout: JSON.stringify({ tier: "words", shown: 1, total: 450, results: [{ name: "crt-scanlines", type: "block", tags: ["retro"], description: "CRT overlay" }] }), stderr: "" };
    }
    if (args[0] === "add") {
      const added = args.slice(1).filter((a) => !a.startsWith("--"));
      return { stdout: JSON.stringify({ files: added.map((name) => ({ path: `src/blocks/${name}.html`, status: "written" })), snippet: `<div data-hf="${added.join(",")}"></div>`, dependencies: ["three"] }), stderr: "" };
    }
    throw new Error(`Unexpected command ${args.join(" ")}`);
  });

  try {
    const fakeCli = path.join(ctx.worktree, "node_modules", ".bin", process.platform === "win32" ? "hyperframes.cmd" : "hyperframes");
    fs.mkdirSync(path.dirname(fakeCli), { recursive: true });
    fs.writeFileSync(fakeCli, "stub", "utf8");

    const hfRec = await ctx.routeTools.handleRoute({ action: "recommend", contentType: "saas-promo", aesthetic: "glassmorphism" });
    assert.equal(hfRec.primaryEngine, "hyperframes");
    assert.equal(
      hfRec.registryHint,
      'Use vct_storyboard(action: "registry_search", query: "...") and vct_storyboard(action: "registry_add", names: ["..."]) to browse and install 400+ ready-made HyperFrames blocks and components.'
    );

    const ffRec = await ctx.routeTools.handleRoute({ action: "recommend", contentType: "rough-cut" });
    assert.equal(ffRec.primaryEngine, "ffmpeg");
    assert.equal("registryHint" in ffRec, false);

    const beforeSearchCount = ctx.store.listJobs({ limit: 50 }).length;
    assert.equal(beforeSearchCount, 2);

    const searchRes = await ctx.routeTools.handleRoute({ action: "registry_search", query: "crt", type: "block", tag: "retro", limit: 10 });
    assert.equal(searchRes.action, "registry_search");
    assert.equal(searchRes.ok, true);
    assert.equal(searchRes.returned, 1);
    assert.equal(searchRes.items[0].name, "crt-scanlines");
    assert.equal(ctx.store.listJobs({ limit: 50 }).length, beforeSearchCount);

    const addRes = await ctx.routeTools.handleRoute({ action: "registry_add", names: ["crt-scanlines"], vars: { glow: 0.8 }, force: true });
    assert.equal(addRes.action, "registry_add");
    assert.equal(addRes.ok, true);
    assert.deepEqual(addRes.names, ["crt-scanlines"]);

    const jobsAfterAdd = ctx.store.listJobs({ limit: 10 });
    assert.equal(jobsAfterAdd.length, beforeSearchCount + 1);
    const addJob = jobsAfterAdd[0];
    assert.equal(addJob.tool, "vct_storyboard");
    assert.equal(addJob.engine, "hyperframes");
    assert.equal(addJob.status, "ok");
    assert.equal(addJob.output_path, "src/blocks/crt-scanlines.html");
    const addMeta = JSON.parse(addJob.metadata_json);
    assert.equal(addMeta.action, "registry_add");
    assert.deepEqual(addMeta.names, ["crt-scanlines"]);
    assert.equal(addMeta.fileCount, 1);
    assert.equal(addMeta.force, true);

    const idFallbackRes = await ctx.routeTools.handleRoute({ action: "registry_add", id: "kinetic-headline" });
    assert.equal(idFallbackRes.action, "registry_add");
    assert.equal(idFallbackRes.ok, true);
    assert.deepEqual(idFallbackRes.names, ["kinetic-headline"]);
    assert.equal(runnerCalls.at(-1).args[1], "kinetic-headline");

    const callsBeforeNeg = runnerCalls.length;
    const jobsBeforeNeg = ctx.store.listJobs({ limit: 50 }).length;
    await assert.rejects(() => ctx.routeTools.handleRoute({ action: "invalid" }), (err) => err instanceof Error && err.message.includes('Unsupported vct_storyboard route action "invalid"'));
    for (const missingTarget of [{ action: "registry_add" }, { action: "registry_add", names: [] }, { action: "registry_add", id: "   " }]) {
      await assert.rejects(() => ctx.routeTools.handleRoute(missingTarget), (err) => err instanceof TypeError && err.message.includes("requires a non-empty names or id"));
    }
    for (const badSearch of [{ action: "registry_search", tag: "--all" }, { action: "registry_search", limit: 0 }, { action: "registry_search", type: "widget" }]) {
      await assert.rejects(() => ctx.routeTools.handleRoute(badSearch), TypeError);
    }
    for (const badAdd of [{ action: "registry_add", names: ["--force"] }, { action: "registry_add", names: ["../evil"] }, { action: "registry_add", names: ["crt-scanlines"], vars: "not-json" }]) {
      await assert.rejects(() => ctx.routeTools.handleRoute(badAdd), TypeError);
    }

    const pluginRootRouteTools = createRouteTools({
      store: ctx.store,
      getCwd: () => REPO_ROOT,
      getSessionId: () => "hf-plugin-root-neg",
      doctorRunner: async () => ({ runtimes: { hyperframes: { ok: true } } }),
      binaryRunner: async (...args) => { runnerCalls.push(args); throw new Error("binaryRunner must not run on plugin root"); }
    });
    await assert.rejects(
      () => pluginRootRouteTools.handleRoute({ action: "registry_add", names: ["crt-scanlines"] }),
      (err) => err instanceof Error && err.message.includes("Refusing to install HyperFrames registry items into the VCT plugin directory")
    );
    assert.equal(runnerCalls.length, callsBeforeNeg);
    assert.equal(ctx.store.listJobs({ limit: 50 }).length, jobsBeforeNeg);
  } finally {
    ctx.cleanup();
  }
});

test("formatRoute - renders Markdown for registry_search, registry_add, and 5-axis recommend", () => {
  const searchMd = formatRoute({
    action: "registry_search",
    tier: "words",
    totalMatches: 4,
    returned: 1,
    items: [{ name: "crt-scanlines", type: "block", tags: ["retro", "crt"], description: "A | B pipe" }],
    meta: { catalogTotal: 452, query: "crt", type: "block", tag: "retro", warnings: ["Trimmed to 1"] }
  });
  assert.ok(searchMd.includes("## vct_storyboard (HyperFrames Registry Search)"));
  assert.ok(searchMd.includes("- **Tier:** `words`"));
  assert.ok(searchMd.includes("- **Matches:** 4 (showing 1)"));
  assert.ok(searchMd.includes("- **Catalog Total:** 452"));
  assert.ok(searchMd.includes("- **Query:** `crt`"));
  assert.ok(searchMd.includes("- **Type:** `block`"));
  assert.ok(searchMd.includes("- **Tag:** `retro`"));
  assert.ok(searchMd.includes("| `crt-scanlines` | block | retro, crt | A \\| B pipe |"));
  assert.ok(searchMd.includes("### Notes"));
  assert.ok(searchMd.includes("- Trimmed to 1"));

  const emptySearchMd = formatRoute({ action: "registry_search", tier: "on-device", totalMatches: 0, returned: 0, items: [], reportGap: "quantum-laser" });
  assert.ok(emptySearchMd.includes("_No matching HyperFrames registry items found._"));
  assert.ok(emptySearchMd.includes("- **Report Gap:** `quantum-laser`"));

  const addMd = formatRoute({
    action: "registry_add",
    names: ["crt-scanlines", "film-grain"],
    projectDir: "/tmp/demo",
    files: ["src/blocks/crt.html", { path: "src/blocks/grain.html", overwritten: true }, { file: "src/blocks/base.css", skipped: true }],
    dependencies: ["gsap", "three"],
    snippet: '<div data-hf="crt"></div>'
  });
  assert.ok(addMd.includes("## vct_storyboard (HyperFrames Registry Install)"));
  assert.ok(addMd.includes("- **Items:** `crt-scanlines`, `film-grain`"));
  assert.ok(addMd.includes("- **Project Directory:** `/tmp/demo`"));
  assert.ok(addMd.includes("- **Files Written:** 3"));
  assert.ok(addMd.includes("  - `src/blocks/crt.html`"));
  assert.ok(addMd.includes("  - `src/blocks/grain.html` (overwritten)"));
  assert.ok(addMd.includes("  - `src/blocks/base.css` (skipped)"));
  assert.ok(addMd.includes("- **Dependencies:** `gsap`, `three`"));
  assert.ok(addMd.includes("### Mount Snippet"));
  assert.ok(addMd.includes('```html\n<div data-hf="crt"></div>\n```'));

  const emptyAddMd = formatRoute({ action: "registry_add", names: [], projectDir: "", files: [] });
  assert.ok(emptyAddMd.includes("- **Items:** _none_"));
  assert.ok(emptyAddMd.includes("- **Files Written:** 0"));

  const recHintMd = formatRoute({
    action: "recommend",
    primaryEngine: "hyperframes",
    runtimeAvailable: true,
    routingReason: "Motion graphics",
    aspectRatio: "16:9",
    suggestedBundle: "tech-promo",
    primaryMedium: { id: "liquid-glass-ui", runtime: "webgpu" },
    fallbackMediumId: "editorial-dark-ui",
    resolvedTheme: { slug: "linear.app", source: "awesome-design-md" },
    runtimeWarnings: ["webgpu unavailable"],
    registryHint: "Use vct_storyboard registry_search"
  });
  assert.ok(recHintMd.includes("- **Suggested Bundle:** `tech-promo`"));
  assert.ok(recHintMd.includes("- **Primary Medium:** `liquid-glass-ui` (webgpu)"));
  assert.ok(recHintMd.includes("- **Fallback Medium:** `editorial-dark-ui`"));
  assert.ok(recHintMd.includes("- **Resolved Theme:** `linear.app` (awesome-design-md)"));
  assert.ok(recHintMd.includes("- webgpu unavailable"));
  assert.ok(recHintMd.includes("- **HyperFrames Registry:** Use vct_storyboard registry_search"));
});

test("vct_cli.mjs - registry-search and registry-add argument parsing, validation, and mock CLI execution", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-reg-"));
  try {
    const workspace = path.join(tmpRoot, "workspace");
    const logFile = path.join(tmpRoot, "hf-calls.jsonl");
    fs.mkdirSync(workspace, { recursive: true });
    const fakeCli = createFakeHyperframesCli(tmpRoot, logFile);
    const cliEnv = { ...process.env, HYPERFRAMES_CLI: fakeCli };
    const runVct = (args) => spawnSync(process.execPath, [VCT_CLI_SCRIPT, ...args], { cwd: workspace, env: cliEnv, encoding: "utf8", timeout: 30000 });

    const posSearch = runVct(["registry-search", "neon", "crt", "glow", "--type", "block", "--tag", "retro", "--limit", "1", "--json"]);
    assert.equal(posSearch.status, 0, posSearch.stderr);
    const parsedSearch = JSON.parse(posSearch.stdout);
    assert.equal(parsedSearch.ok, true);
    assert.equal(parsedSearch.returned, 1);
    assert.equal(parsedSearch.totalMatches, 2);
    assert.equal(parsedSearch.meta.query, "neon crt glow");

    const mdSearch = runVct(["registry-search", "--query", "crt"]);
    assert.equal(mdSearch.status, 0, mdSearch.stderr);
    assert.ok(mdSearch.stdout.includes("## vct_storyboard (HyperFrames Registry Search)"));

    const conflictSearch = runVct(["registry-search", "--query", "crt", "extra"]);
    assert.notEqual(conflictSearch.status, 0);
    assert.match(conflictSearch.stderr, /registry-search accepts either --query or positional search words, not both/);

    const emptySearchCwd = runVct(["registry-search", "--cwd", "", "--query", "crt"]);
    assert.notEqual(emptySearchCwd.status, 0);
    assert.match(emptySearchCwd.stderr, /cwd must be a non-empty directory path string/);

    const emptyAddCwd = runVct(["registry-add", "--cwd", "", "--names", "crt-scanlines"]);
    assert.notEqual(emptyAddCwd.status, 0);
    assert.match(emptyAddCwd.stderr, /cwd must be a non-empty project directory path/);

    const addRun = runVct(["registry-add", "--names", "crt-scanlines,film-grain", "hud-frame", "--vars", '{"color":"#00ffaa"}', "--force", "--cwd", workspace, "--json"]);
    assert.equal(addRun.status, 0, addRun.stderr);
    const parsedAdd = JSON.parse(addRun.stdout);
    assert.equal(parsedAdd.ok, true);
    assert.deepEqual(parsedAdd.names, ["crt-scanlines", "film-grain", "hud-frame"]);
    assert.equal(parsedAdd.files.length, 3);
    assert.deepEqual(parsedAdd.dependencies, ["gsap"]);

    const pluginRootAdd = runVct(["registry-add", "--cwd", REPO_ROOT, "--names", "crt-scanlines"]);
    assert.notEqual(pluginRootAdd.status, 0);
    assert.match(pluginRootAdd.stderr, /Refusing to install HyperFrames registry items into the VCT plugin directory/);

    const logged = fs.readFileSync(logFile, "utf8").trim().split(/\r?\n/).map((l) => JSON.parse(l));
    assert.equal(logged.length, 3);
    assert.deepEqual(logged[0].args, ["catalog", "--json", "--type=block", "--tag=retro", "--query=neon crt glow"]);
    assert.deepEqual(logged[2].args, ["add", "crt-scanlines", "film-grain", "hud-frame", `--dir=${workspace}`, "--no-clipboard", "--json", "--force", '--vars={"color":"#00ffaa"}']);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("vct_cli.mjs - export-hyperframes --profile/--theme and lint-script --profile forwarding", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-5axis-"));
  try {
    const workspace = path.join(tmpRoot, "ws");
    fs.mkdirSync(workspace, { recursive: true });
    const profile = resolveBundleProfile("dev-technical");
    const profileFile = path.join(workspace, "profile.json");
    const themeFile = path.join(workspace, "theme.json");
    fs.writeFileSync(profileFile, JSON.stringify(profile, null, 2), "utf8");
    fs.writeFileSync(themeFile, JSON.stringify(profile.theme, null, 2), "utf8");

    const runVct = (args) => spawnSync(process.execPath, [VCT_CLI_SCRIPT, ...args], { cwd: workspace, encoding: "utf8", timeout: 30000 });

    const expProfile = runVct(["export-hyperframes", "--profile", profileFile, "--out", "scenes/p.html", "--cwd", workspace, "--json"]);
    assert.equal(expProfile.status, 0, expProfile.stderr);
    const parsedProf = JSON.parse(expProfile.stdout);
    assert.equal(parsedProf.ok, true);
    assert.equal(parsedProf.width, 1080);
    assert.equal(parsedProf.height, 1920);
    assert.equal(fs.existsSync(path.join(workspace, "scenes", "p.html")), true);

    const expTheme = runVct(["export-hyperframes", "--theme", themeFile, "--cwd", workspace, "--json"]);
    assert.equal(expTheme.status, 0, expTheme.stderr);
    assert.equal(JSON.parse(expTheme.stdout).ok, true);

    const conflictExp = runVct(["export-hyperframes", "--profile", profileFile, "--theme", themeFile]);
    assert.notEqual(conflictExp.status, 0);
    assert.match(conflictExp.stderr, /either --profile or --theme, not both/);

    const scriptFile = path.join(workspace, "script.json");
    const lintProfile = structuredClone(profile);
    lintProfile.editorial.script.forbiddenPhrases = ["magic wand"];
    lintProfile.editorial.script.targetAudience = "technical";
    lintProfile.editorial.script.language = "en";
    fs.writeFileSync(profileFile, JSON.stringify(lintProfile, null, 2), "utf8");
    fs.writeFileSync(scriptFile, JSON.stringify({ title: "CLI Lint Check", segments: [{ id: "s1", text: "We wave a magic wand to deploy the service quickly." }] }), "utf8");

    const lintRes = runVct(["lint-script", "--script", scriptFile, "--profile", profileFile]);
    assert.notEqual(lintRes.status, 0);
    const lintParsed = JSON.parse(lintRes.stdout);
    assert.equal(lintParsed.ok, false);
    assert.equal(lintParsed.language, "en");
    assert.equal(lintParsed.targetAudience, "technical");
    assert.equal(lintParsed.issues.some((i) => i.phrase === "magic wand"), true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
