import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_END_USER_BANNED_JARGON,
  assertProductionGate,
  isNonTechnicalAudience,
  runProductionGate,
  runVideoDirProductionGate
} from "../lib/index.js";
import { runEditorialGate } from "../lib/editorial-gate.js";
import { createPublishTools } from "../lib/tools-publish.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";

function makeCleanProfile(overrides = {}) {
  return {
    theme: { presetId: "obsidian-neon" },
    editorial: {
      script: {
        targetAudience: "end-users",
        forbiddenPhrases: ["legacy mode"],
        ...overrides
      }
    }
  };
}

function makeCleanScript() {
  return {
    title: "Calm Workspace Guide",
    brand: "StudioFlow",
    segments: [
      { id: "intro", title: "Opening", narration: "Welcome to a calmer way to organize your daily notes." },
      { id: "setup", title: "Quick Start", narration: "Open the app, pick a folder, and start writing right away." },
      { id: "wrap", title: "Finish", narration: "Your count starts at zero and grows as you save ideas." }
    ]
  };
}

function makeCanonicalWords(script) {
  const words = [];
  for (const seg of script.segments) {
    for (const token of seg.narration.split(/\s+/)) {
      words.push({ word: token, startSec: 0, endSec: 0.2 });
    }
  }
  return { canonicalProjected: true, words };
}

function makeCleanStoryboard() {
  return [
    { id: "c1", layout: "hero", screenshot: "shot-1.png", kicker: "Start", title: "Calm Workspace" },
    { id: "c2", layout: "split", screenshot: "shot-2.png", kicker: "Flow", title: "Daily Notes" },
    { id: "c3", layout: "grid", screenshot: "shot-3.png", kicker: "Summary", title: "Stay Organized" }
  ];
}

test("isNonTechnicalAudience distinguishes everyday vs developer audiences", () => {
  for (const a of ["end-users", "general", "general-public", "beginners", "everyday", "consumers", "newcomers"]) {
    assert.equal(isNonTechnicalAudience(a), true, a);
  }
  for (const a of ["technical", "experts", "developers", "engineers", "", null]) {
    assert.equal(isNonTechnicalAudience(a), false, String(a));
  }
});

test("runProductionGate passes clean end-user fixture", () => {
  const script = makeCleanScript();
  const res = runProductionGate({
    profile: makeCleanProfile(),
    script,
    wordsData: makeCanonicalWords(script),
    chapters: makeCleanStoryboard(),
    themePresetId: "obsidian-neon",
    siblingThemes: ["solar-paper", "emerald-ink"],
    allowedThemes: ["obsidian-neon", "solar-paper", "emerald-ink"]
  });
  assert.equal(res.ok, true);
  assert.deepEqual(res.violations, []);
  assert.equal(res.metrics.captionParity, 1);
  assert.ok(DEFAULT_END_USER_BANNED_JARGON.includes("FTS5"));
});

test("runProductionGate rejects banned jargon and honors allowedTerms override", () => {
  const script = {
    segments: [{ id: "s1", narration: "This tool runs FTS5 and SQLite inside an MCP server." }]
  };
  const rejected = runProductionGate({ profile: makeCleanProfile(), script });
  assert.equal(rejected.ok, false);
  const terms = rejected.violations.filter((v) => v.code === "banned_jargon").map((v) => v.message);
  assert.equal(terms.length, 3);

  const allowed = runProductionGate({
    profile: makeCleanProfile(),
    script,
    allowedTerms: ["FTS5", "SQLite", "MCP"]
  });
  assert.equal(allowed.ok, true);
  assert.deepEqual(allowed.violations, []);
});

test("runProductionGate enforces profile forbiddenPhrases across title, brand, and narration", () => {
  const script = {
    title: "Switching from legacy mode",
    brand: "legacy mode labs",
    segments: [{ id: "s1", narration: "Avoid legacy mode when starting out." }]
  };
  const res = runProductionGate({ profile: makeCleanProfile(), script });
  assert.equal(res.ok, false);
  const hits = res.violations.filter((v) => v.code === "forbidden_phrase");
  assert.equal(hits.length, 3);
});

test("runProductionGate enforces spoken rules: zero <noun>, URL/npx, version point, setup beat version", () => {
  const script = {
    segments: [
      { id: "setup", title: "Setup", narration: "Install with npx demo-tool or visit https://example.github.io for version 2 point 1." },
      { id: "body", narration: "Enjoy zero friction with no setup guesswork." }
    ]
  };
  const res = runProductionGate({
    profile: makeCleanProfile({ noVersionOnSetupBeat: true }),
    script
  });
  assert.equal(res.ok, false);
  const codes = new Set(res.violations.map((v) => v.code));
  assert.deepEqual(codes, new Set([
    "spoken_url_or_command",
    "spoken_version_point",
    "spoken_zero_noun",
    "version_on_setup_beat"
  ]));
  assert.equal(res.violations.length, 4);

  const digitSetup = runProductionGate({
    profile: makeCleanProfile({ noVersionOnSetupBeat: true }),
    script: { segments: [{ id: "setup", narration: "Start with version 3 right here." }] }
  });
  assert.equal(digitSetup.ok, false);
  assert.deepEqual(digitSetup.violations.map((v) => v.code), ["version_on_setup_beat"]);
});

test("runProductionGate rejects raw Whisper captions and parity below 98%", () => {
  const script = makeCleanScript();
  const rawWhisper = { ...makeCanonicalWords(script), canonicalProjected: false };
  const rawRes = runProductionGate({ profile: makeCleanProfile(), script, wordsData: rawWhisper });
  assert.equal(rawRes.ok, false);
  assert.deepEqual(rawRes.violations.map((v) => v.code), ["raw_whisper_captions"]);

  const words = makeCanonicalWords(script);
  words.words.splice(0, 5);
  const lowParity = runProductionGate({ profile: makeCleanProfile(), script, wordsData: words, minCaptionParity: 0.98 });
  assert.equal(lowParity.ok, false);
  assert.deepEqual(lowParity.violations.map((v) => v.code), ["caption_parity_below_threshold"]);
  assert.ok(lowParity.metrics.captionParity < 0.98);
});

test("runProductionGate validates theme uniqueness, adjacent mode, and allowlist", () => {
  const dup = runProductionGate({
    themePresetId: "solar-paper",
    siblingThemes: ["solar-paper", "emerald-ink"],
    allowedThemes: ["solar-paper", "emerald-ink"]
  });
  assert.deepEqual(dup.violations.map((v) => v.code), ["duplicate_theme_preset"]);

  const adjacentOk = runProductionGate({
    themePresetId: "solar-paper",
    siblingThemes: ["solar-paper", "emerald-ink"],
    rotationMode: "adjacent"
  });
  assert.equal(adjacentOk.ok, true);
  assert.deepEqual(adjacentOk.violations, []);

  const adjacentFail = runProductionGate({
    themePresetId: "emerald-ink",
    siblingThemes: ["solar-paper", "emerald-ink"],
    rotationMode: "adjacent"
  });
  assert.deepEqual(adjacentFail.violations.map((v) => v.code), ["adjacent_duplicate_theme"]);

  const invalid = runProductionGate({
    themePresetId: "unknown-theme",
    allowedThemes: ["solar-paper", "emerald-ink"]
  });
  assert.deepEqual(invalid.violations.map((v) => v.code), ["invalid_theme_preset"]);
});

test("runProductionGate rejects adjacent identical layout, duplicate screenshot, and kicker/title overlap", () => {
  const res = runProductionGate({
    chapters: [
      { id: "c1", layout: "split", screenshot: "a.png", kicker: "Overview", title: "Overview" },
      { id: "c2", layout: "split", screenshot: "a.png", kicker: "Step", title: "Next Step" }
    ]
  });
  assert.equal(res.ok, false);
  assert.equal(res.violations.length, 3);
  assert.deepEqual(
    new Set(res.violations.map((v) => v.code)),
    new Set(["adjacent_identical_layout", "duplicate_screenshot", "kicker_title_overlap"])
  );
});

test("assertProductionGate throws typed VCT_PRODUCTION_GATE_FAILED error", () => {
  assert.throws(
    () => assertProductionGate({ profile: makeCleanProfile(), script: { segments: [{ id: "s1", narration: "Uses JSON." }] } }),
    (err) => err.code === "VCT_PRODUCTION_GATE_FAILED"
      && Array.isArray(err.violations)
      && err.violations.length === 1
      && err.violations[0].code === "banned_jargon"
  );
});

test("vct_publish dryRun reports productionGate verdict and live upload blocks before reading secrets", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-pg-pub-"));
  const store = new VctStore(path.join(dir, ".vct", "state.db"));
  t.after(() => {
    try { store.close(); } catch { /* already closed */ }
    fs.rmSync(dir, { recursive: true, force: true });
  });
  store.saveProfile(dir, resolveBundleProfile("creator"));
  store.ensureLibraryInitialized(dir);
  const pointer = store.readWorkspacePointer(dir);
  const videoDir = path.join(dir, ".vct", "series", pointer.activeSeriesId, "videos", pointer.activeVideoId);
  fs.mkdirSync(path.join(videoDir, "voiceover"), { recursive: true });
  fs.writeFileSync(path.join(videoDir, "script.json"), JSON.stringify({
    title: "Raw Jargon Video",
    segments: [{ id: "s1", narration: "Here is FTS5 with zero friction.", startSec: 0 }]
  }));
  const videoPath = path.join(dir, "video.mp4");
  fs.writeFileSync(videoPath, Buffer.alloc(32, 0x10));

  const tools = createPublishTools({
    store,
    getCwd: () => dir,
    env: {},
    fetchImpl: () => { throw new Error("fetch must not be called"); }
  });

  const dry = await tools.vct_publish({ action: "upload", videoPath, dryRun: true });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.productionGate.ok, false);
  assert.equal(dry.productionGate.skipped, false);
  assert.deepEqual(
    new Set(dry.productionGate.violations.map((v) => v.code)),
    new Set(["banned_jargon", "spoken_zero_noun"])
  );

  await assert.rejects(
    () => tools.vct_publish({ action: "upload", videoPath, dryRun: false }),
    (err) => err.code === "VCT_PRODUCTION_GATE_FAILED"
  );
});

test("tools-publish and tools-pipeline forward async=false and gate flags to enqueueAsyncToolJob (DEF-04)", () => {
  const publishSrc = fs.readFileSync(path.join(import.meta.dirname, "..", "lib", "tools-publish.js"), "utf8");
  assert.match(publishSrc, /if\s*\(\s*asyncMode\s*===\s*true\s*&&\s*dryRun\s*!==\s*true\s*\)\s*\{[\s\S]*?enqueueAsyncToolJob\(/);
  assert.match(publishSrc, /requireProductionGate:\s*Boolean\(requireProductionGate\),\s*skipProductionGate:\s*Boolean\(skipProductionGate\)/);
  assert.match(publishSrc, /dryRun:\s*false,\s*async:\s*false/);

  const pipelineSrc = fs.readFileSync(path.join(import.meta.dirname, "..", "lib", "tools-pipeline.js"), "utf8");
  assert.match(pipelineSrc, /if\s*\(\s*asyncMode\s*===\s*true\s*\)\s*\{[\s\S]*?tool:\s*"vct_render"[\s\S]*?async:\s*false/);
});

test("runVideoDirProductionGate enforces requireGate, strips UTF-8 BOM, and throws on malformed BOM JSON (DEF-02, DEF-07)", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-pg-bom-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const voDir = path.join(dir, "voiceover");
  fs.mkdirSync(voDir, { recursive: true });
  const script = makeCleanScript();
  fs.writeFileSync(path.join(dir, "script.json"), "\uFEFF" + JSON.stringify(script), "utf8");

  const missingWordsRes = runVideoDirProductionGate({
    paths: { videoDir: dir, voiceoverDir: voDir, scriptPath: path.join(dir, "script.json") },
    profile: makeCleanProfile(),
    requireGate: true
  });
  assert.equal(missingWordsRes.ok, false);
  assert.deepEqual(missingWordsRes.violations.map((v) => v.code), ["missing_canonical_captions"]);

  fs.writeFileSync(path.join(voDir, "words.json"), "\uFEFF" + JSON.stringify(makeCanonicalWords(script)), "utf8");
  const bomOkRes = runVideoDirProductionGate({
    paths: { videoDir: dir, voiceoverDir: voDir, scriptPath: path.join(dir, "script.json") },
    profile: makeCleanProfile(),
    requireGate: true
  });
  assert.equal(bomOkRes.ok, true);
  assert.deepEqual(bomOkRes.violations, []);

  fs.writeFileSync(path.join(voDir, "words.json"), "\uFEFF{ not valid json", "utf8");
  assert.throws(
    () => runVideoDirProductionGate({
      paths: { videoDir: dir, voiceoverDir: voDir, scriptPath: path.join(dir, "script.json") },
      profile: makeCleanProfile(),
      requireGate: true
    }),
    (err) => err instanceof Error
      && /Invalid JSON in words\.json/.test(err.message)
      && err.cause instanceof SyntaxError
  );
});

test("editorial-gate enforces scope=all, scope=title, and ignores scope=narration on headlines (DEF-06)", () => {
  const allRes = runEditorialGate({
    scenes: [{ id: "s1", headline: "Avoid bannedphrase here", narration: "Clean everyday copy." }],
    forbiddenPhrases: [{ phrase: "bannedphrase", scope: "all", severity: "error" }]
  });
  assert.equal(allRes.ok, false);
  assert.equal(allRes.errors.length, 1);
  assert.equal(allRes.errors[0].code, "forbidden_phrase");
  assert.equal(allRes.errors[0].phrase, "bannedphrase");

  const narrationOnlyRes = runEditorialGate({
    scenes: [{ id: "s1", headline: "Avoid bannedphrase here", narration: "Clean everyday copy." }],
    forbiddenPhrases: [{ phrase: "bannedphrase", scope: "narration", severity: "error" }]
  });
  assert.equal(narrationOnlyRes.ok, true);
  assert.deepEqual(narrationOnlyRes.errors, []);

  const titleOnlyRes = runEditorialGate({
    scenes: [{ id: "s1", headline: "Avoid bannedphrase here", narration: "Clean everyday copy." }],
    forbiddenPhrases: [{ phrase: "bannedphrase", scope: "title", severity: "error" }]
  });
  assert.equal(titleOnlyRes.ok, false);
  assert.equal(titleOnlyRes.errors.length, 1);
  assert.equal(titleOnlyRes.errors[0].code, "forbidden_phrase");
  assert.equal(titleOnlyRes.errors[0].scope, "title");
});
