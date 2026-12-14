import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { VctStore } from "../lib/store.js";
import { normalizeWorktree } from "../lib/store-schema.js";
import { createTools } from "../lib/tools.js";
import { analyzeScript } from "../lib/research.js";
import {
  DEFAULT_TARGET_AUDIENCE,
  TARGET_AUDIENCES,
  buildScriptDocument,
  computeSegmentHash,
  computeSegmentTextHash,
  detectAudienceJargon,
  detectTelegraphicPhrasing,
  lintScriptQuality,
  markSegmentStale,
  normalizeTargetAudience,
  scriptToStoryboardShots
} from "../lib/script.js";

function createScriptEnv(prefix = "vct-script-") {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const worktree = path.join(tmpRoot, "project");
  const dbPath = path.join(tmpRoot, "vct.db");
  const globalDbPath = path.join(tmpRoot, "global.db");
  const env = {
    VCT_GLOBAL_DB_PATH: globalDbPath,
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json")
  };
  fs.mkdirSync(worktree, { recursive: true });
  const store = new VctStore({ dbPath, globalDbPath, env, cwd: worktree });
  const tools = createTools({ store, getCwd: () => worktree, getSessionId: () => "script-test-session", env });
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

test("vct_brand - sets script and voiceover sections, persists BRAND.md, and rejects invalid bounds", async () => {
  const ctx = createScriptEnv("vct-brand-script-");
  try {
    const initRes = await ctx.tools.vct_brand({
      action: "init",
      templateId: "creator",
      config: {
        script: { targetWpm: 165, detailLevel: "deep-dive", forbiddenPhrases: ["synergy", "magic bullet"] },
        voiceover: {
          quantization: "bf16",
          backend: "vulkan",
          speed: 1.15,
          pauseBetweenSegmentsMs: 350,
          targetLufs: -14,
          autoTranscribe: true,
          referenceAudio: "voice/ref.wav",
          referenceText: "Sample reference transcript."
        }
      }
    });

    assert.equal(initRes.action, "init");
    assert.equal(initRes.brand.script.targetWpm, 165);
    assert.equal(initRes.brand.script.detailLevel, "deep-dive");
    assert.deepEqual(initRes.brand.script.forbiddenPhrases, ["synergy", "magic bullet"]);
    assert.equal(initRes.brand.voiceover.quantization, "bf16");
    assert.equal(initRes.brand.voiceover.backend, "vulkan");
    assert.equal(initRes.brand.voiceover.speed, 1.15);
    assert.equal(initRes.brand.voiceover.pauseBetweenSegmentsMs, 350);
    assert.equal(initRes.brand.voiceover.targetLufs, -14);
    assert.equal(initRes.brand.voiceover.referenceAudio, "voice/ref.wav");
    assert.equal(initRes.brand.voiceover.referenceText, "Sample reference transcript.");

    const brandMd = fs.readFileSync(path.join(ctx.worktree, ".vct", "BRAND.md"), "utf8");
    assert.match(brandMd, /## Script/);
    assert.match(brandMd, /- \*\*script\.targetWpm:\*\* 165/);
    assert.match(brandMd, /- \*\*script\.forbiddenPhrases:\*\* synergy, magic bullet/);
    assert.match(brandMd, /## Voiceover/);
    assert.match(brandMd, /- \*\*voiceover\.speed:\*\* 1\.15/);
    assert.match(brandMd, /- \*\*voiceover\.targetLufs:\*\* -14/);

    const setRes = await ctx.tools.vct_brand({
      action: "set",
      config: { script: { targetWpm: 180 }, voiceover: { speed: 2.0, targetLufs: 0 } }
    });
    assert.equal(setRes.brand.script.targetWpm, 180);
    assert.equal(setRes.brand.script.detailLevel, "deep-dive");
    assert.equal(setRes.brand.voiceover.speed, 2.0);
    assert.equal(setRes.brand.voiceover.targetLufs, 0);

    const invalidCases = [
      [{ voiceover: { referenceAudio: "only-audio.wav", referenceText: null } }, /referenceText is required/],
      [{ voiceover: { referenceAudio: null, referenceText: "only text" } }, /referenceAudio is required/],
      [{ script: { targetWpm: 59 } }, /targetWpm must be a finite number between 60 and 300/],
      [{ script: { targetWpm: 301 } }, /targetWpm must be a finite number between 60 and 300/],
      [{ voiceover: { speed: 0.49 } }, /speed must be a finite number between 0\.5 and 2\.0/],
      [{ voiceover: { speed: 2.01 } }, /speed must be a finite number between 0\.5 and 2\.0/],
      [{ voiceover: { targetLufs: -60.1 } }, /targetLufs must be a finite number between -60 and 0/],
      [{ voiceover: { targetLufs: 0.1 } }, /targetLufs must be a finite number between -60 and 0/],
      [{ script: { detailLevel: "ultra" } }, /detailLevel must be one of/],
      [{ voiceover: { pauseBetweenSegmentsMs: -1 } }, /pauseBetweenSegmentsMs must be an integer between 0 and 10000/],
      [{ voiceover: { quantization: "fp32" } }, /quantization must be one of: auto, q8_0, bf16/],
      [{ voiceover: { backend: "cuda" } }, /backend must be one of: auto, vulkan, cpu, metal/]
    ];
    for (const [config, pattern] of invalidCases) {
      await assert.rejects(() => ctx.tools.vct_brand({ action: "set", config }), { name: "TypeError", message: pattern });
    }
  } finally {
    ctx.cleanup();
  }
});

test("vct_script get - returns null script with brand instructions and filtered learned rules", async () => {
  const ctx = createScriptEnv("vct-script-get-");
  try {
    await ctx.tools.vct_brand({
      action: "init",
      templateId: "creator",
      config: {
        script: { targetWpm: 145, detailLevel: "concise", forbiddenPhrases: ["buzzword"] },
        voiceover: { quantization: "q8_0", backend: "cpu", speed: 1.05 }
      }
    });
    await ctx.tools.vct_learn({ action: "add", scope: "project", category: "script", rule: "Open directly with a concrete metric." });
    await ctx.tools.vct_learn({ action: "add", scope: "project", category: "captions", rule: "Keep captions centered below lower third." });

    const res = await ctx.tools.vct_script({ action: "get" });
    assert.equal(res.action, "get");
    assert.equal(res.exists, false);
    assert.equal(res.source, null);
    assert.equal(res.script, null);
    assert.equal(res.updatedAt, null);
    assert.equal(res.brandScript.targetWpm, 145);
    assert.deepEqual(res.brandScript.forbiddenPhrases, ["buzzword"]);
    assert.equal(res.brandVoiceover.quantization, "q8_0");
    assert.equal(res.brandVoiceover.backend, "cpu");
    assert.equal(res.learnedRules.length, 2);
    assert.equal(res.scriptRules.length, 1);
    assert.equal(res.scriptRules[0].category, "script");
    assert.equal(res.scriptRules[0].rule_text, "Open directly with a concrete metric.");
  } finally {
    ctx.cleanup();
  }
});

test("vct_script save - validates segments, computes WPM timing, flags forbiddenPhrases, persists files & SQLite", async () => {
  const ctx = createScriptEnv("vct-script-save-");
  try {
    await ctx.tools.vct_brand({
      action: "init",
      templateId: "creator",
      config: {
        script: { targetWpm: 120, forbiddenPhrases: ["magic bullet", "C++ hack?"] },
        voiceover: { pauseBetweenSegmentsMs: 500 }
      }
    });

    const badSaves = [
      [{ segments: [] }, /non-empty segments array/],
      [{ segments: [{ title: "Bad", text: "   " }] }, /non-empty spoken text/],
      [{ segments: [{ id: "dup", title: "One", text: "First." }, { id: "dup", title: "Two", text: "Second." }] }, /Duplicate script segment id "dup"/],
      [{ segments: [{ id: "s1", title: "Neg", text: "Valid.", pauseAfterMs: -1 }] }, /pauseAfterMs must be a finite number between 0 and 30000/],
      [{ targetWpm: 59, segments: [{ id: "s1", title: "Slow", text: "Valid." }] }, /targetWpm must be a finite number between 60 and 300/]
    ];
    for (const [args, pattern] of badSaves) {
      await assert.rejects(() => ctx.tools.vct_script({ action: "save", ...args }), { name: "TypeError", message: pattern });
    }

    const saved = await ctx.tools.vct_script({
      action: "save",
      title: "Fast Build Demo",
      notes: "Keep pacing punchy.",
      segments: [
        { id: "hook", title: "Hook", text: "Here is the magic bullet for faster builds.", visualCue: "Terminal shot", shotKind: "title-card" },
        { id: "body", title: "Body", text: "Avoid any C++ hack? and measure real frame times.", pauseAfterMs: 0, pronunciationHints: { "C++": "see plus plus" } }
      ]
    });

    assert.equal(saved.action, "save");
    assert.equal(saved.script.title, "Fast Build Demo");
    assert.equal(saved.script.targetWpm, 120);
    assert.equal(saved.script.segmentCount, 2);
    assert.equal(saved.script.totalWordCount, 17);
    assert.equal(saved.script.totalDurationSec, 9);

    const [seg1, seg2] = saved.script.segments;
    assert.equal(seg1.id, "hook");
    assert.equal(seg1.wordCount, 8);
    assert.equal(seg1.estimatedSpeechSec, 4);
    assert.equal(seg1.pauseAfterMs, 500);
    assert.equal(seg1.estimatedDurationSec, 4.5);
    assert.equal(seg1.startSec, 0);
    assert.equal(seg1.endSec, 4.5);
    assert.equal(seg1.stale, true);
    assert.match(seg1.textHash, /^[a-f0-9]{64}$/);

    assert.equal(seg2.id, "body");
    assert.equal(seg2.wordCount, 9);
    assert.equal(seg2.estimatedSpeechSec, 4.5);
    assert.equal(seg2.pauseAfterMs, 0);
    assert.equal(seg2.estimatedDurationSec, 4.5);
    assert.equal(seg2.startSec, 4.5);
    assert.equal(seg2.endSec, 9);
    assert.deepEqual(seg2.pronunciationHints, { "C++": "see plus plus" });

    assert.deepEqual(saved.analysis.forbiddenPhrasesFound, ["magic bullet", "c++ hack?"]);
    assert.equal(saved.analysis.warnings.some((w) => w.includes("brand forbidden phrase(s): magic bullet, c++ hack?")), true);

    const diskJson = JSON.parse(fs.readFileSync(path.join(ctx.worktree, ".vct", "script.json"), "utf8"));
    assert.equal(diskJson.totalDurationSec, 9);
    assert.equal(diskJson.segments.length, 2);

    const diskMd = fs.readFileSync(path.join(ctx.worktree, ".vct", "SCRIPT.md"), "utf8");
    assert.match(diskMd, /# Script: Fast Build Demo/);
    assert.match(diskMd, /## 1\. Hook \(`hook`\)/);
    assert.match(diskMd, /Voiceover State:\*\* stale \(needs synthesis\)/);
    assert.match(diskMd, /magic bullet/);

    const expectedProjectId = normalizeWorktree(ctx.worktree);
    const dbRow = ctx.store.db.prepare("SELECT project_id, script_json FROM project_scripts WHERE project_id = ?").get(expectedProjectId);
    assert.equal(dbRow?.project_id, expectedProjectId);
    assert.equal(JSON.parse(dbRow.script_json).segmentCount, 2);

    const fetched = await ctx.tools.vct_script({ action: "get" });
    assert.equal(fetched.exists, true);
    assert.equal(fetched.source, "sqlite");
    assert.equal(fetched.script.segments[1].id, "body");
  } finally {
    ctx.cleanup();
  }
});

test("vct_script patch_segment - targets only selected segment by id/index and marks only it stale", async () => {
  const ctx = createScriptEnv("vct-script-patch-");
  try {
    await assert.rejects(
      () => ctx.tools.vct_script({ action: "patch_segment", segmentId: "hook", patch: { text: "Hi" } }),
      { message: /No saved project script found/ }
    );

    const saved = await ctx.tools.vct_script({
      action: "save",
      targetWpm: 120,
      segments: [
        { id: "hook", title: "Hook", text: "One two three four.", pauseAfterMs: 500 },
        { id: "body", title: "Body", text: "Five six seven eight.", pauseAfterMs: 0 }
      ]
    });

    const cleanDoc = { ...saved.script, segments: saved.script.segments.map((s) => markSegmentStale(s, { stale: false })) };
    ctx.store.setProjectScript(ctx.worktree, cleanDoc, { writeFiles: true });

    const byId = await ctx.tools.vct_script({
      action: "patch_segment",
      segmentId: "body",
      patch: { text: "Measure real frame times directly.", visualCue: "Profiler chart", pauseAfterMs: 1000 }
    });

    assert.equal(byId.action, "patch_segment");
    assert.equal(byId.patchedSegmentId, "body");
    assert.equal(byId.script.segments[0].id, "hook");
    assert.equal(byId.script.segments[0].stale, false);
    assert.equal(byId.script.segments[0].text, "One two three four.");
    assert.equal(byId.script.segments[0].textHash, cleanDoc.segments[0].textHash);

    const patchedBody = byId.script.segments[1];
    assert.equal(patchedBody.id, "body");
    assert.equal(patchedBody.stale, true);
    assert.equal(patchedBody.visualCue, "Profiler chart");
    assert.equal(patchedBody.wordCount, 5);
    assert.equal(patchedBody.estimatedSpeechSec, 2.5);
    assert.equal(patchedBody.pauseAfterMs, 0);
    assert.equal(patchedBody.estimatedDurationSec, 2.5);
    assert.equal(patchedBody.startSec, 2.5);
    assert.equal(patchedBody.endSec, 5);
    assert.equal(byId.script.totalWordCount, 9);
    assert.equal(byId.script.totalDurationSec, 5);

    const byIndex = await ctx.tools.vct_script({ action: "patch_segment", index: 1, patch: { title: "Revised Hook" } });
    assert.equal(byIndex.patchedSegmentId, "hook");
    assert.equal(byIndex.script.segments[0].title, "Revised Hook");
    assert.equal(byIndex.script.segments[0].stale, true);

    await assert.rejects(() => ctx.tools.vct_script({ action: "patch_segment", segmentId: "unknown", patch: { text: "X" } }), { message: /Script segment "unknown" not found/ });
    await assert.rejects(() => ctx.tools.vct_script({ action: "patch_segment", segmentId: "   ", patch: { text: "X" } }), { name: "TypeError", message: /segmentId must be a non-empty string/ });
    await assert.rejects(() => ctx.tools.vct_script({ action: "patch_segment", index: 0, patch: { text: "X" } }), { name: "TypeError", message: /1-based integer between 1 and 2/ });
    await assert.rejects(() => ctx.tools.vct_script({ action: "patch_segment", index: 3, patch: { text: "X" } }), { name: "TypeError", message: /1-based integer between 1 and 2/ });
    await assert.rejects(() => ctx.tools.vct_script({ action: "patch_segment", patch: { text: "X" } }), { name: "TypeError", message: /requires segmentId or 1-based index/ });
    await assert.rejects(() => ctx.tools.vct_script({ action: "patch_segment", segmentId: "hook", patch: {} }), { name: "TypeError", message: /requires at least one field to update/ });
    await assert.rejects(() => ctx.tools.vct_script({ action: "invalid_action" }), { message: /Unsupported vct_script action/ });
  } finally {
    ctx.cleanup();
  }
});

test("vct_script to_storyboard - uses voiceover manifest durations when present and WPM fallback otherwise", async () => {
  const ctx = createScriptEnv("vct-script-sb-");
  try {
    await assert.rejects(() => ctx.tools.vct_script({ action: "to_storyboard" }), { message: /No saved project script found/ });

    await ctx.tools.vct_script({
      action: "save",
      targetWpm: 120,
      segments: [
        { id: "hook", title: "Hook", text: "Four words right here.", visualCue: "Hero wide shot", shotKind: "title-card", pauseAfterMs: 500 },
        { id: "body", title: "Body", text: "Six words inside the main body.", shotKind: "b-roll", pauseAfterMs: 0 }
      ]
    });

    const fallbackRes = await ctx.tools.vct_script({ action: "to_storyboard" });
    assert.equal(fallbackRes.action, "to_storyboard");
    assert.equal(fallbackRes.usedVoiceoverManifest, false);
    assert.equal(fallbackRes.storyboard.shots.length, 2);
    assert.deepEqual(fallbackRes.storyboard.shots[0], {
      index: 1,
      title: "Hook",
      durationSec: 2.5,
      kind: "title-card",
      notes: 'Hero wide shot | VO: "Four words right here."',
      segmentId: "hook"
    });
    assert.equal(fallbackRes.storyboard.shots[1].segmentId, "body");
    assert.equal(fallbackRes.storyboard.shots[1].durationSec, 3);
    assert.equal(fallbackRes.storyboard.totalDurationSec, 5.5);
    assert.equal(fs.existsSync(path.join(ctx.worktree, ".vct", "storyboard.json")), true);
    assert.equal(fs.existsSync(path.join(ctx.worktree, ".vct", "STORYBOARD.md")), true);

    const manifestDir = path.join(ctx.worktree, ".vct", "voiceover");
    fs.mkdirSync(manifestDir, { recursive: true });
    fs.writeFileSync(
      path.join(manifestDir, "manifest.json"),
      JSON.stringify({ segments: [{ segmentId: "hook", totalDurationSec: 5.25 }, { id: "body", durationSec: 3.75 }] }),
      "utf8"
    );

    const manifestRes = await ctx.tools.vct_script({ action: "to_storyboard" });
    assert.equal(manifestRes.usedVoiceoverManifest, true);
    assert.equal(manifestRes.storyboard.shots[0].segmentId, "hook");
    assert.equal(manifestRes.storyboard.shots[0].durationSec, 5.25);
    assert.equal(manifestRes.storyboard.shots[1].segmentId, "body");
    assert.equal(manifestRes.storyboard.shots[1].durationSec, 3.75);
    assert.equal(manifestRes.storyboard.totalDurationSec, 9);

    const skippedManifestRes = await ctx.tools.vct_script({ action: "to_storyboard", syncVoiceoverDurations: false });
    assert.equal(skippedManifestRes.usedVoiceoverManifest, false);
    assert.equal(skippedManifestRes.storyboard.shots[0].durationSec, 2.5);
    assert.equal(skippedManifestRes.storyboard.shots[1].durationSec, 3);
  } finally {
    ctx.cleanup();
  }
});

test("lib/script.js and lib/research.js - hashing, stale retention, and forbiddenPhrases boundaries", () => {
  const seg = { id: "s1", title: "One", text: "Start fresh.", pronunciationHints: { b: "bee", a: "eh" } };
  assert.equal(
    computeSegmentTextHash({ text: "Start fresh.", pronunciationHints: { a: "eh", b: "bee" } }),
    computeSegmentTextHash(seg)
  );

  const c1 = computeSegmentHash(seg, { quantization: "bf16", backend: "vulkan", speed: 1.0 });
  const c2 = computeSegmentHash(seg, { quantization: "q8_0", backend: "vulkan", speed: 1.0 });
  const c3 = computeSegmentHash(seg, { quantization: "bf16", backend: "cpu", speed: 1.0 });
  const c4 = computeSegmentHash(seg, { quantization: "bf16", backend: "vulkan", speed: 1.25 });
  assert.notEqual(c1, c2);
  assert.notEqual(c1, c3);
  assert.notEqual(c1, c4);

  const initialDoc = buildScriptDocument({ segments: [{ id: "s1", title: "One", text: "Start fresh." }] });
  const freshExisting = { ...initialDoc, segments: initialDoc.segments.map((s) => markSegmentStale(s, { stale: false })) };
  const resaved = buildScriptDocument({ segments: [{ id: "s1", title: "One", text: "Start fresh." }], existingScript: freshExisting });
  assert.equal(resaved.segments[0].stale, false);

  const boundaryAnalysis = analyzeScript("Start the art project carefully.", { wpm: 150, forbiddenPhrases: ["art", "care"] });
  assert.deepEqual(boundaryAnalysis.forbiddenPhrasesFound, ["art"]);
  assert.throws(() => analyzeScript("Valid words.", { forbiddenPhrases: "not-an-array" }), { name: "TypeError", message: /forbiddenPhrases to be an array of strings/ });
  assert.throws(() => scriptToStoryboardShots({ segments: [] }), { name: "TypeError", message: /non-empty segments array/ });
});

test("targetAudience normalization, custom audiences, multilingual timing, and grammar-respecting linter", () => {
  assert.equal(DEFAULT_TARGET_AUDIENCE, "end-users");
  assert.deepEqual(TARGET_AUDIENCES, ["general-public", "end-users", "technical", "experts"]);
  assert.equal(normalizeTargetAudience("General public"), "general-public");
  assert.equal(normalizeTargetAudience("End Users"), "end-users");
  assert.equal(normalizeTargetAudience("TECHNICAL"), "technical");
  assert.equal(normalizeTargetAudience("Experts"), "experts");
  assert.equal(normalizeTargetAudience(undefined), "end-users");
  assert.equal(normalizeTargetAudience("Medical Students"), "Medical Students");
  assert.throws(() => normalizeTargetAudience("   "), { name: "TypeError", message: /Invalid targetAudience/ });

  const jargonText = "Our fast C99 hook clamps CLI payloads using SQLite FTS5 and BM25 without external deps.";
  assert.ok(detectAudienceJargon(jargonText, "end-users").length >= 4);
  assert.ok(detectAudienceJargon("It formats JSON via API.", "general-public").includes("api"));
  assert.deepEqual(detectAudienceJargon(jargonText, "technical"), []);
  assert.deepEqual(detectAudienceJargon(jargonText, "experts"), []);
  assert.deepEqual(detectAudienceJargon(jargonText, "Backend Engineers"), []);

  // Everyday words and grammatical English never false-positive
  const everydayGrammatical = "Keep the audio clean so there is no manual work on your project timeline, which renders the final review effortless.";
  assert.deepEqual(detectAudienceJargon(everydayGrammatical, "end-users"), []);
  assert.deepEqual(detectTelegraphicPhrasing(everydayGrammatical), []);
  const cleanEverydayLint = lintScriptQuality([{ id: "s1", text: everydayGrammatical }], { targetAudience: "end-users" });
  assert.equal(cleanEverydayLint.ok, true);
  assert.equal(cleanEverydayLint.warnings.length, 0);

  // 30-word natural compound sentence does not trigger premature brevity warnings
  const naturalSentence = "When you prepare a thoughtful documentary script for viewers across the world, keeping complete clauses and natural transitions makes every complex historical shift much easier to follow.";
  const naturalAnalysis = analyzeScript(naturalSentence, { targetAudience: "general-public" });
  assert.deepEqual(naturalAnalysis.longSentences, []);

  // Multilingual scripts (CJK and Spanish) segment accurately without English-only contraction warnings
  const jaDoc = buildScriptDocument({
    title: "日本語ガイド",
    language: "ja",
    targetAudience: "Small Business Owners",
    segments: [{ title: "導入", text: "このツールを使うと、毎日の動画編集作業を驚くほど簡単に自動化できます。音声と字幕も自動で揃います。" }]
  });
  assert.equal(jaDoc.language, "ja");
  assert.equal(jaDoc.targetAudience, "Small Business Owners");
  assert.ok(jaDoc.totalWordCount > 10);
  const jaLint = lintScriptQuality(jaDoc.segments, { language: "ja", targetAudience: "Small Business Owners" });
  assert.equal(jaLint.ok, true);
  assert.equal(jaLint.warnings.length, 0);

  const esAnalysis = analyzeScript(
    "Cuando grabas un tutorial paso a paso para tus clientes, explicar cada paso con claridad marca la diferencia desde el primer segundo.",
    { language: "es", targetAudience: "end-users", forbiddenPhrases: ["paso a paso"] }
  );
  assert.equal(esAnalysis.language, "es");
  assert.deepEqual(esAnalysis.forbiddenPhrasesFound, ["paso a paso"]);

  const endUserCheck = analyzeScript(jargonText, { targetAudience: "end-users" });
  assert.equal(endUserCheck.targetAudience, "end-users");
  assert.ok(endUserCheck.jargonFound.includes("c99"));
  assert.ok(endUserCheck.warnings.some((w) => w.includes('target audience "End-Users"')));

  const expertCheck = analyzeScript(jargonText, { targetAudience: "experts" });
  assert.equal(expertCheck.targetAudience, "experts");
  assert.deepEqual(expertCheck.jargonFound, []);

  const lintEndUser = lintScriptQuality([{ id: "s1", text: jargonText }], { targetAudience: "end-users" });
  assert.ok(lintEndUser.warnings.some((w) => w.code === "excessive_jargon"));
  const lintExpert = lintScriptQuality([{ id: "s1", text: jargonText }], { targetAudience: "experts" });
  assert.equal(lintExpert.warnings.some((w) => w.code === "excessive_jargon"), false);

  const ctx = createScriptEnv("vct-script-audience-");
  return (async () => {
    try {
      await ctx.tools.vct_brand({ action: "init", templateId: "creator", targetAudience: "general-public", language: "en" });
      const gotBefore = await ctx.tools.vct_script({ action: "get" });
      assert.equal(gotBefore.targetAudience, "general-public");
      assert.equal(gotBefore.language, "en");
      assert.equal(gotBefore.audienceProfile.label, "General Public");

      const saved = await ctx.tools.vct_script({
        action: "save",
        title: "Public Launch",
        segments: [{ title: "Hook", text: "You don't need JSON or an API to save hours each week." }]
      });
      assert.equal(saved.script.targetAudience, "general-public");
      assert.ok(saved.analysis.warnings.some((w) => w.includes("General Public")));

      await ctx.tools.vct_brand({ action: "set", targetAudience: "High School Students", language: "es" });
      const brandAfter = await ctx.tools.vct_brand({ action: "get" });
      assert.equal(brandAfter.brand.script.targetAudience, "High School Students");
      assert.equal(brandAfter.brand.script.language, "es");
      assert.throws(() => normalizeTargetAudience(123), TypeError);

      // Placeholder text detection works across languages
      assert.ok(detectTelegraphicPhrasing("Introduce {{product_name}} here [insert demo].").length >= 2);
      const placeholderLint = lintScriptQuality(
        [{ id: "s1", text: "Introduce {{product_name}} here before concluding." }],
        { targetAudience: "end-users" }
      );
      assert.equal(placeholderLint.ok, false);
      assert.ok(placeholderLint.issues.some((i) => i.code === "placeholder_in_speech"));
    } finally {
      ctx.cleanup();
    }
  })();
});
