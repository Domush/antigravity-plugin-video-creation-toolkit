import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  applyPronunciationHints,
  attachPronunciationHintsToScript,
  buildPronunciationHints,
  loadPronunciationDictionary,
  mergePronunciationHints
} from "../lib/pronunciation-hints.js";
import * as voiceoverHelpers from "../lib/voiceover-helpers.js";
import {
  buildProjectedCaptionGroups,
  levenshteinDistance,
  normalizeAlignToken,
  projectCanonicalTokens
} from "../lib/caption-projection.js";
import { resolveTimeline } from "../lib/timeline-resolver.js";
import {
  checkWpmDrift,
  hasSpokenPathOrUrl,
  runEditorialGate
} from "../lib/editorial-gate.js";
import * as scriptLinter from "../lib/script-linter.js";
import { createResearchTools } from "../lib/tools-research.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";
import { makeIsolatedEnv } from "./helpers/studio_test_helpers.js";

async function removeDirWithRetry(dirPath, { maxAttempts = 20, delayMs = 100 } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      return;
    } catch (err) {
      const retryable = err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "ENOTEMPTY";
      if (!retryable || attempt === maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

function makeTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => removeDirWithRetry(dir));
  return dir;
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
  return filePath;
}

function makeResearchWorkspace(t) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-p2-res-"));
  const workspace = path.join(tmpRoot, "workspace");
  fs.mkdirSync(workspace, { recursive: true });
  const env = makeIsolatedEnv(tmpRoot);
  const store = new VctStore({
    cwd: workspace,
    dbPath: path.join(workspace, ".vct", "vct.db"),
    globalDbPath: env.VCT_GLOBAL_DB_PATH,
    env
  });
  const profile = resolveBundleProfile("neutral");
  profile.editorial.script.targetWpm = 150;
  profile.editorial.script.forbiddenPhrases = ["magic wand"];
  store.saveProfile(workspace, profile);
  t.after(async () => {
    try {
      store.close();
    } finally {
      await removeDirWithRetry(tmpRoot);
    }
  });
  const tools = createResearchTools({
    store,
    getCwd: () => workspace,
    getSessionId: () => "sess_phase2",
    doctorRunner: async () => ({ runtimes: {} }),
    youtubeFetcher: async () => ({}),
    pythonRunner: async () => ({}),
    binaryRunner: async () => ({}),
    pythonResolver: () => null
  });
  return { workspace, store, tools };
}

test("pronunciation-hints: re-exports match voiceover-helpers", () => {
  assert.equal(voiceoverHelpers.loadPronunciationDictionary, loadPronunciationDictionary);
  assert.equal(voiceoverHelpers.mergePronunciationHints, mergePronunciationHints);
  assert.equal(voiceoverHelpers.buildPronunciationHints, buildPronunciationHints);
  assert.equal(voiceoverHelpers.applyPronunciationHints, applyPronunciationHints);
  assert.equal(voiceoverHelpers.attachPronunciationHintsToScript, attachPronunciationHintsToScript);
});

test("loadPronunciationDictionary: layered merge precedence preset -> global -> workspace -> series -> video -> override", (t) => {
  const dir = makeTempDir(t, "vct-p2-pron-");
  const presetPath = writeJson(path.join(dir, "preset.json"), { alpha: "p0", beta: "p0", gamma: "p0", delta: "p0", eps: "p0" });
  const globalPath = writeJson(path.join(dir, "global.json"), { alpha: "gp", beta: "gp", gamma: "gp", delta: "gp" });
  const workspacePath = writeJson(path.join(dir, "workspace.json"), { alpha: "wp", beta: "wp", gamma: "wp" });
  const seriesPath = writeJson(path.join(dir, "series.json"), { alpha: "sp", beta: "sp" });
  const videoPath = writeJson(path.join(dir, "video.json"), { alpha: "vp" });

  const merged = loadPronunciationDictionary({
    presetPath,
    globalPath,
    globalHints: { beta: "gh", eps: "gh" },
    workspacePath,
    workspaceHints: { gamma: "wh" },
    seriesPath,
    seriesHints: { delta: "sh" },
    videoPath,
    videoHints: { alpha: "vh" },
    overrides: { alpha: "ov", zeta: "ov" }
  });

  assert.deepEqual(merged, {
    alpha: "ov",
    beta: "sp",
    gamma: "wh",
    delta: "sh",
    eps: "gh",
    zeta: "ov"
  });
});

test("loadPronunciationDictionary: missing optional paths return empty map and invalid inputs throw", (t) => {
  const dir = makeTempDir(t, "vct-p2-pron-neg-");
  const empty = loadPronunciationDictionary({
    presetPath: null,
    globalPath: path.join(dir, "does-not-exist.json"),
    workspacePath: path.join(dir, "missing-ws.json")
  });
  assert.deepEqual(empty, {});

  assert.throws(
    () => loadPronunciationDictionary({ presetPath: null, overrides: ["bad"] }),
    TypeError
  );
  assert.throws(
    () => loadPronunciationDictionary({ presetPath: null, overrides: { "  ": "spoken" } }),
    TypeError
  );
  assert.throws(
    () => loadPronunciationDictionary({ presetPath: null, overrides: { API: "   " } }),
    TypeError
  );
});

test("mergePronunciationHints: immutability, null skipping, and validation", () => {
  const base = { API: "A P I" };
  const top = { API: "ay-pee-eye", SDK: "S D K" };
  const merged = mergePronunciationHints(null, base, undefined, top);
  assert.deepEqual(merged, { API: "ay-pee-eye", SDK: "S D K" });
  assert.deepEqual(base, { API: "A P I" });
  assert.deepEqual(top, { API: "ay-pee-eye", SDK: "S D K" });
  assert.throws(() => mergePronunciationHints("invalid"), TypeError);
});

test("buildPronunciationHints and applyPronunciationHints: non-word boundaries and longest-match-first", () => {
  const dict = {
    "SQLite FTS5": "sequel-lite F T S five",
    SQLite: "sequel-lite",
    "C++": "C plus plus",
    ".vct": "dot V C T",
    CLI: "C L I"
  };
  const text = "Use C++ and .vct inside SQLite FTS5 with the CLI, not CLICK, under GPL-3.0 and version 2.15 or npm GUIs.";
  const hints = buildPronunciationHints(text, dict);

  assert.equal(hints["SQLite FTS5"], "sequel-lite F T S five");
  assert.equal(hints.SQLite, undefined);
  assert.equal(hints["C++"], "C plus plus");
  assert.equal(hints[".vct"], "dot V C T");
  assert.equal(hints.CLI, "C L I");
  assert.equal(hints["GPL-3.0"], "G-P-L three point zero");
  assert.equal(hints["2.15"], "two point one five");
  assert.equal(hints.npm, "N-P-M");
  assert.equal(hints.GUIs, "gooeys");

  const spoken = applyPronunciationHints(text, hints);
  assert.equal(spoken.includes("C plus plus"), true);
  assert.equal(spoken.includes("dot V C T"), true);
  assert.equal(spoken.includes("sequel-lite F T S five"), true);
  assert.equal(spoken.includes("CLICK"), true);
  assert.equal(spoken.includes("G-P-L three point zero"), true);
  assert.equal(spoken.includes("N-P-M gooeys"), true);

  assert.equal(applyPronunciationHints("plain text", null), "plain text");
  assert.throws(() => applyPronunciationHints(123, {}), TypeError);

  // Semver / multi-dot versions must not be partially mangled
  for (const s of ["release 1.2.3", "Node 22.11.0", "10.20.30", "1.2.3.4"]) {
    assert.deepEqual(buildPronunciationHints(s, {}), {}, `expected {} for ${s}`);
  }
  assert.equal(buildPronunciationHints("version 2.15", {})["2.15"], "two point one five");
  assert.equal(buildPronunciationHints("score 9.8.", {})["9.8"], "nine point eight");
  assert.deepEqual(buildPronunciationHints("v2.15", {}), { "v2.15": "version two point one five" });
  assert.deepEqual(buildPronunciationHints("v1.2.3 dev2.15", {}), {});
});

test("attachPronunciationHintsToScript: preserves canonical text and prioritizes existing segment hints", () => {
  const script = {
    segments: [
      { id: "s1", text: "Check the CLI and npm package.", pronunciationHints: { CLI: "custom-cli" } },
      { id: "s2", text: "Plain narration." }
    ]
  };
  const updated = attachPronunciationHintsToScript(script, { CLI: "C L I", npm: "N P M" });
  assert.notEqual(updated, script);
  assert.equal(updated.segments[0].text, "Check the CLI and npm package.");
  assert.equal(updated.segments[0].pronunciationHints.CLI, "custom-cli");
  assert.equal(updated.segments[0].pronunciationHints.npm, "N P M");
  assert.deepEqual(updated.segments[1].pronunciationHints, {});
  assert.deepEqual(script.segments[0].pronunciationHints, { CLI: "custom-cli" });
  assert.equal(attachPronunciationHintsToScript(null), null);
});

test("voiceover-helpers computeCacheHash: key-order invariant and sensitive to hint edits", () => {
  const voice = { quantization: "q4", backend: "local", speed: 1.0, referenceAudioHash: null, referenceText: null };
  const h1 = voiceoverHelpers.computeCacheHash({ id: "s1", text: "Run API.", pronunciationHints: { B: "bee", A: "ay" } }, voice);
  const h2 = voiceoverHelpers.computeCacheHash({ id: "s1", text: "Run API.", pronunciationHints: { A: "ay", B: "bee" } }, voice);
  const h3 = voiceoverHelpers.computeCacheHash({ id: "s1", text: "Run API.", pronunciationHints: { A: "eh", B: "bee" } }, voice);
  assert.equal(h1, h2);
  assert.notEqual(h1, h3);
});

test("caption-projection: normalizeAlignToken and levenshteinDistance", () => {
  assert.equal(normalizeAlignToken("&"), "and");
  assert.equal(normalizeAlignToken("Two"), "2");
  assert.equal(normalizeAlignToken("2nd"), "2");
  assert.equal(normalizeAlignToken("C++!"), "cplusplus");
  assert.equal(normalizeAlignToken("  v2.1.0, "), "v210");

  assert.equal(levenshteinDistance("", ""), 0);
  assert.equal(levenshteinDistance("abc", ""), 3);
  assert.equal(levenshteinDistance("", "xyz"), 3);
  assert.equal(levenshteinDistance("kitten", "sitting"), 3);
  assert.equal(levenshteinDistance("same", "same"), 0);
});

test("projectCanonicalTokens: handles splits, merges, acronyms, versions, insertions, deletions, and empty fallbacks", () => {
  // Split Whisper acronym + version number + insertion + deletion
  const aligned = projectCanonicalTokens(
    "MCP v2.1.0 API key",
    [
      { text: "M", start: 0.1, end: 0.2 },
      { text: "C", start: 0.2, end: 0.3 },
      { text: "P", start: 0.3, end: 0.45 },
      { text: "um", start: 0.45, end: 0.55 },
      { text: "v2.1.0", start: 0.6, end: 1.0 },
      { text: "apikey", start: 1.05, end: 1.45 }
    ],
    0,
    1.6,
    "seg_01",
    10
  );

  assert.equal(aligned.length, 4);
  assert.deepEqual(aligned.map((w) => w.word), ["MCP", "v2.1.0", "API", "key"]);
  assert.deepEqual(aligned.map((w) => w.id), ["w10", "w11", "w12", "w13"]);
  assert.equal(aligned[0].startSec, 0.1);
  assert.equal(aligned[0].endSec, 0.45);
  assert.equal(aligned[1].startSec, 0.6);
  assert.equal(aligned[1].endSec, 1.0);
  assert.ok(aligned[2].startSec >= 1.05 && aligned[2].endSec <= aligned[3].startSec);
  assert.equal(aligned[3].endSec, 1.45);

  // Empty Whisper fallback distributes monotonically within segment bounds
  const fallback = projectCanonicalTokens("One two three", [], 1.0, 2.5, "seg_02", 0);
  assert.equal(fallback.length, 3);
  assert.deepEqual(fallback.map((w) => w.word), ["One", "two", "three"]);
  assert.ok(fallback[0].startSec >= 1.0);
  assert.ok(fallback[2].endSec <= 2.5);
  assert.ok(fallback[0].endSec <= fallback[1].startSec);
  assert.ok(fallback[1].endSec <= fallback[2].startSec);

  // Empty narration returns Whisper tokens directly
  const rawOnly = projectCanonicalTokens("", [{ word: "alpha", startSec: 0.2, endSec: 0.5 }], 0, 1, "seg_03", 5);
  assert.equal(rawOnly.length, 1);
  assert.equal(rawOnly[0].id, "w5");
  assert.equal(rawOnly[0].word, "alpha");
});

test("buildProjectedCaptionGroups: enforces maxWords, maxChars, pauseBreakSec, and segment boundaries", () => {
  const words = [
    { segmentId: "s1", word: "One", startSec: 0.0, endSec: 0.2 },
    { segmentId: "s1", word: "two", startSec: 0.25, endSec: 0.4 },
    { segmentId: "s1", word: "three", startSec: 1.0, endSec: 1.2 }, // pause gap 0.6 >= 0.45
    { segmentId: "s2", word: "four", startSec: 1.25, endSec: 1.4 }, // segment change
    { segmentId: "s2", word: "supercalifragilistic", startSec: 1.45, endSec: 1.9 }, // exceeds maxChars
    { segmentId: "s2", word: "  ", startSec: 1.95, endSec: 2.0 } // skipped
  ];
  const groups = buildProjectedCaptionGroups(words, { maxWordsPerGroup: 4, maxCharsPerGroup: 14, pauseBreakSec: 0.45 });
  assert.deepEqual(groups.map((g) => g.text), ["One two", "three", "four", "supercalifragilistic"]);
  assert.equal(groups[0].startSec, 0.0);
  assert.equal(groups[0].endSec, 0.4);
});

test("resolveTimeline: useDpAlignment true vs default false and invalid input rejection", () => {
  const storyboard = {
    shots: [{ id: "s1", text: "MCP rocks", durationSec: 1.5 }]
  };
  const wordsData = [
    { word: "M", startSec: 0.1, endSec: 0.2 },
    { word: "C", startSec: 0.2, endSec: 0.3 },
    { word: "P", startSec: 0.3, endSec: 0.5 },
    { word: "rocks", startSec: 0.55, endSec: 1.0 }
  ];

  const defaultRes = resolveTimeline({ storyboard, wordsData, tailPadSec: 0 });
  const dpRes = resolveTimeline({ storyboard, wordsData, tailPadSec: 0, useDpAlignment: true });

  assert.equal(defaultRes.shotCount, 1);
  assert.equal(dpRes.shotCount, 1);
  // Default positional alignment anchors "rocks" and leaves "MCP" spanning before it
  assert.equal(defaultRes.words[0].word, "MCP");
  assert.equal(defaultRes.words[0].id, undefined);
  // DP alignment attaches exact ids and merges split M-C-P onto canonical token
  assert.equal(dpRes.words[0].id, "w0");
  assert.equal(dpRes.words[0].word, "MCP");
  assert.equal(dpRes.words[0].startSec, 0.1);
  assert.equal(dpRes.words[0].endSec, 0.5);
  assert.equal(dpRes.words[1].startSec, 0.55);
  assert.equal(dpRes.words[1].endSec, 1.0);

  assert.throws(() => resolveTimeline({ storyboard: { shots: [] } }), TypeError);
});

test("editorial-gate & script-linter: re-exports and hasSpokenPathOrUrl allow/deny matrix", () => {
  assert.equal(scriptLinter.hasSpokenPathOrUrl, hasSpokenPathOrUrl);
  assert.equal(scriptLinter.checkWpmDrift, checkWpmDrift);
  assert.equal(scriptLinter.runEditorialGate, runEditorialGate);

  // Denied spoken URLs, paths, and extensions
  for (const sample of [
    "Visit https://example.com/docs today",
    "Open C:\\Users\\dev\\config.ini",
    "Install @scope/package-name now",
    "Edit path/to/output/file now",
    "Run ./build.sh first",
    "Load config.json before starting",
    "Check script.py for errors",
    "Look in src/lib/index.ts"
  ]) {
    assert.equal(hasSpokenPathOrUrl(sample), true, `Expected rejection for: ${sample}`);
  }

  // Allowed JS ecosystem names and spoken slash lists
  for (const sample of [
    "Built with Node.js and Chart.js for fast charts.",
    "Runs cleanly on macOS/Linux/Windows desktops.",
    "Supports CLI/IDE workflows with ease."
  ]) {
    assert.equal(hasSpokenPathOrUrl(sample), false, `Expected pass for: ${sample}`);
  }
});

test("runEditorialGate: markup/entity/ellipsis/placeholder leaks, forbidden phrase, and subtitle ceiling", () => {
  const dirty = runEditorialGate({
    scenes: [
      {
        id: "s1",
        narration: 'Use {"k": "v"} with (*note) and **bold** plus &amp; wait... TBD magic wand.',
        subtitle: "a".repeat(141)
      },
      {
        id: "s2",
        narration: "Exact subtitle boundary with Node.js and <insert title>.",
        subtitle: "b".repeat(140)
      }
    ],
    forbiddenPhrases: ["magic wand"],
    maxSubtitleChars: 140
  });

  assert.equal(dirty.ok, false);
  const codes = new Set(dirty.errors.map((e) => e.code));
  for (const expected of [
    "json_brace_leak",
    "json_key_leak",
    "markup_paren_star",
    "markdown_syntax",
    "html_entity_leak",
    "truncation_leak",
    "placeholder_marker",
    "forbidden_phrase",
    "subtitle_wall_of_text"
  ]) {
    assert.equal(codes.has(expected), true, `Missing expected error code: ${expected}`);
  }
  // Exact 140-char subtitle on s2 must NOT trigger subtitle_wall_of_text
  const s2SubErr = dirty.errors.find((e) => e.sceneId === "s2" && e.code === "subtitle_wall_of_text");
  assert.equal(s2SubErr, undefined);
});

test("runEditorialGate: duplicate screenshot, headline, metric chart, and n-gram fragments", () => {
  const res = runEditorialGate({
    scenes: [
      {
        id: "s1",
        imagePath: "shot-one.png",
        headline: "System Overview",
        narration: "This sequence demonstrates how every automated worker coordinates safely across steps.",
        props: { bars: [{ label: "Throughput (ops)" }] }
      },
      {
        id: "s2",
        imagePath: "SHOT-ONE.PNG",
        headline: "system overview!",
        narration: "Later we review how every automated worker coordinates safely across steps again.",
        props: { stats: [{ label: "Throughput" }] }
      }
    ]
  });

  assert.equal(res.ok, false);
  const codes = new Set(res.errors.map((e) => e.code));
  assert.equal(codes.has("duplicate_screenshot"), true);
  assert.equal(codes.has("duplicate_headline"), true);
  assert.equal(codes.has("duplicate_metric_chart"), true);
  assert.equal(codes.has("duplicate_description_fragment"), true);
});

test("checkWpmDrift: emits warnings outside 0.55x..1.45x and ignores short or disabled inputs", () => {
  const twelveWords = "one two three four five six seven eight nine ten eleven twelve";
  const tooFast = checkWpmDrift([{ sceneId: "s1", label: '"s1"', text: twelveWords, durationSec: 2 }], 150);
  assert.equal(tooFast.length, 2);
  assert.equal(tooFast[0].code, "pacing_wpm_drift");
  assert.equal(tooFast[0].sceneId, "s1");
  assert.equal(tooFast[1].sceneId, null);

  const tooSlow = checkWpmDrift([{ sceneId: "s1", label: '"s1"', text: twelveWords, durationSec: 12 }], 150);
  assert.equal(tooSlow.length, 2);

  const onTarget = checkWpmDrift([{ sceneId: "s1", label: '"s1"', text: twelveWords, durationSec: 5 }], 150);
  assert.deepEqual(onTarget, []);

  assert.deepEqual(checkWpmDrift([{ sceneId: "s1", label: '"s1"', text: "too short", durationSec: 0.5 }], 150), []);
  assert.deepEqual(checkWpmDrift([{ sceneId: "s1", label: '"s1"', text: twelveWords, durationSec: 2 }], 0), []);
});

test("vct_research script_check: returns editorialGate alongside existing analysis fields", async (t) => {
  const { workspace, tools } = makeResearchWorkspace(t);

  const clean = await tools.vct_research({
    mode: "script_check",
    text: "This clear walkthrough explains every single step using Node.js cleanly for newcomers."
  });
  assert.equal(clean.mode, "script_check");
  assert.equal(clean.editorialGate.ok, true);
  assert.deepEqual(clean.editorialGate.errors, []);
  assert.equal(typeof clean.analysis.wordCount, "number");
  assert.ok(clean.analysis.wordCount > 5);

  const flagged = await tools.vct_research({
    mode: "script_check",
    text: "Check https://example.com and use a magic wand to finish."
  });
  assert.equal(flagged.editorialGate.ok, false);
  const flaggedCodes = new Set(flagged.editorialGate.errors.map((e) => e.code));
  assert.equal(flaggedCodes.has("spoken_path_or_url"), true);
  assert.equal(flaggedCodes.has("forbidden_phrase"), true);

  await assert.rejects(
    () => tools.vct_research({ mode: "script_check", scriptPath: path.join(workspace, "missing.txt") }),
    /Script file not found/
  );
});
