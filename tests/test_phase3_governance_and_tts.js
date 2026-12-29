import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { auditLearnedRules, DEFAULT_NEAR_DUPLICATE_THRESHOLD, planRuleDedup } from "../lib/rules-audit.js";
import { createLearnTools } from "../lib/tools-learn.js";
import { validateBrandingSection, validateForbiddenPhrases, validatePublishingSection, validateStructuredScriptRules } from "../lib/profile-extensions.js";
import { ProfileValidationError, validateProfile } from "../lib/profile-schema.js";
import { checkScopedForbiddenPhrases, runEditorialGate } from "../lib/editorial-gate.js";
import { createHiggsAudioProvider, createTtsProviderRegistry, DEFAULT_TTS_PROVIDER_ID } from "../lib/tts-providers.js";
import { createVoiceoverTools } from "../lib/tools-voiceover.js";
import { computeCacheHash } from "../lib/voiceover-helpers.js";
import { LibraryValidationError, validateVideoRecord, WORKSPACE_SCHEMA_VERSION } from "../lib/library-schema.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { createBrandTools } from "../lib/tools-brand.js";
import { resolveClonedMediumPatch, validateApplyAxes } from "../lib/tools-brand-axes.js";
import { VctStore } from "../lib/store.js";
import { makeValidWavBuffer } from "./helpers/mock_tts.js";

async function removeDirWithRetry(dirPath, { maxAttempts = 20, delayMs = 50 } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      return;
    } catch (err) {
      const retryable = err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "ENOTEMPTY";
      if (!retryable || attempt === maxAttempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

function makeWorkspace(t, prefix = "vct-p3-gov-") {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const workspace = path.join(tmpRoot, "workspace");
  const globalHome = path.join(tmpRoot, "home");
  fs.mkdirSync(workspace, { recursive: true });
  fs.mkdirSync(globalHome, { recursive: true });
  const store = new VctStore(path.join(tmpRoot, "vct.db"), { globalHome });
  t.after(async () => {
    store.close();
    await removeDirWithRetry(tmpRoot);
  });
  return { tmpRoot, workspace, store };
}

function makeVideoRecord(overrides = {}) {
  const now = "2026-12-27T00:00:00.000Z";
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION, id: "episode-one", seriesId: "default", title: "Episode One",
    status: "draft", sourceVideoId: null, sourceMediaRefs: [], profileOverrides: {}, createdAt: now, updatedAt: now, ...overrides
  };
}

function withUnsafeKey(base, key, value) {
  const obj = { ...base };
  Object.defineProperty(obj, key, { value, enumerable: true, configurable: true, writable: true });
  return obj;
}

// ---- 1. rules-audit.js & runRuleAction (audit / dedup) ----

test("auditLearnedRules detects exact duplicates, scope overlaps, and Jaccard near duplicates at boundary", () => {
  const rules = [
    { id: 1, scope: "project", rule_text: "Keep titles concise and clear!" },
    { id: 2, scope: "project", rule_text: "keep titles concise and clear" },
    { id: 3, scope: "global", rule_text: "Keep titles concise and clear" },
    { id: 4, scope: "project", rule_text: "alpha beta gamma delta epsilon" },
    { id: 5, scope: "project", rule_text: "alpha beta gamma delta zeta" }
  ];
  const def = auditLearnedRules(rules);
  assert.equal(DEFAULT_NEAR_DUPLICATE_THRESHOLD, 0.72);
  assert.equal(def.totalRules, 5);
  assert.equal(def.summary.exactDuplicateCount, 1);
  assert.deepEqual(def.exactDuplicates[0].ids, [1, 2]);
  assert.equal(def.summary.scopeOverlapCount, 2);
  assert.deepEqual(def.scopeOverlaps.map((o) => o.ids), [[1, 3], [2, 3]]);
  assert.equal(def.summary.nearDuplicateCount, 0);
  assert.equal(def.summary.hasIssues, true);

  // Jaccard({alpha,beta,gamma,delta,epsilon}, {alpha,beta,gamma,delta,zeta}) = 4/6 = 0.6666...
  const atBoundary = auditLearnedRules(rules, { nearDuplicateThreshold: 4 / 6 });
  assert.equal(atBoundary.summary.nearDuplicateCount, 1);
  assert.deepEqual(atBoundary.nearDuplicates[0].ids, [4, 5]);
  assert.equal(atBoundary.nearDuplicates[0].similarity, 0.667);
  assert.equal(auditLearnedRules(rules, { nearDuplicateThreshold: 0.67 }).summary.nearDuplicateCount, 0);
});

test("auditLearnedRules detects template, language, and numeric cap contradictions", () => {
  const rules = [
    { id: 10, scope: "global", rule_text: "Avoid templates for openings." },
    { id: 11, scope: "project", rule_text: "Using slots is mandatory for every scene." },
    { id: 12, scope: "project", rule_text: "Narration must be in English only." },
    { id: 13, scope: "project", rule_text: "Always narrate in Spanish." },
    { id: 14, scope: "project", rule_text: "Cap shot duration at 5 seconds." },
    { id: 15, scope: "project", rule_text: "Maximum 8 seconds per shot." },
    { id: 16, scope: "project", rule_text: "Minimum 10 seconds per shot." },
    { id: 17, scope: "series", series_id: "s1", rule_text: "Script language must be Mandarin." },
    { id: 18, scope: "series", series_id: "s1", rule_text: "Script language must be Chinese." }
  ];
  const kinds = auditLearnedRules(rules).contradictions.map((c) => `${c.kind}:${c.ids.join("-")}`).sort();
  assert.ok(kinds.includes("template_directive:10-11"), `Missing template_directive in ${kinds}`);
  assert.ok(kinds.includes("language_conflict:12-13"), `Missing language_conflict in ${kinds}`);
  assert.ok(kinds.includes("numeric_cap_conflict:14-15"), `Missing max-vs-max conflict in ${kinds}`);
  assert.ok(kinds.includes("numeric_cap_conflict:14-16"), `Missing min>max conflict in ${kinds}`);
  assert.ok(!kinds.some((k) => k.includes("17-18")), "Mandarin and Chinese must normalize identically");
});

test("auditLearnedRules rejects invalid rules arrays, thresholds, and record fields", () => {
  assert.throws(() => auditLearnedRules("not-an-array"), TypeError);
  for (const bad of [-0.01, 1.01, Number.NaN, "0.5"]) {
    assert.throws(() => auditLearnedRules([], { nearDuplicateThreshold: bad }), RangeError);
  }
  assert.throws(() => auditLearnedRules([{ id: 0, rule_text: "bad id" }]), TypeError);
  assert.throws(() => auditLearnedRules([{ id: 1, rule_text: "   " }]), TypeError);
});

test("planRuleDedup validates, deduplicates repeated IDs, and rejects invalid/unknown IDs", () => {
  const rules = [{ id: 1, rule_text: "First." }, { id: 2, rule_text: "Second." }, { id: 3, rule_text: "Third." }];
  assert.deepEqual(planRuleDedup(rules, [2, 2, 3]), { removeIds: [2, 3], retainedCount: 1 });
  assert.throws(() => planRuleDedup(rules, []), TypeError);
  assert.throws(() => planRuleDedup(rules, "2"), TypeError);
  assert.throws(() => planRuleDedup(rules, [1.5]), TypeError);
  assert.throws(() => planRuleDedup(rules, [99]), /unknown rule ID 99/);
  assert.throws(() => planRuleDedup("bad", [1]), TypeError);
});

test("runRuleAction audit is non-destructive and dedup requires confirm: true", async (t) => {
  const { workspace, store } = makeWorkspace(t, "vct-p3-learn-");
  const { runRuleAction } = createLearnTools({ store, getCwd: () => workspace, getSessionId: () => "sess-1" });
  const r1 = await runRuleAction({ action: "add", scope: "project", rule: "Keep captions centered." });
  const r2 = await runRuleAction({ action: "add", scope: "project", rule: "keep captions centered" });
  const r3 = await runRuleAction({ action: "add", scope: "project", rule: "Use calm transitions." });

  const audit = await runRuleAction({ action: "audit", scope: "project" });
  assert.equal(audit.action, "rule_audit");
  assert.equal(audit.totalRules, 3);
  assert.equal(audit.summary.exactDuplicateCount, 1);
  assert.deepEqual(audit.exactDuplicates[0].ids.slice().sort((a, b) => a - b), [r1.added.id, r2.added.id].sort((a, b) => a - b));
  assert.equal((await runRuleAction({ action: "list", scope: "project" })).rules.length, 3);

  await assert.rejects(() => runRuleAction({ action: "dedup", scope: "project", removeIds: [r2.added.id] }), /confirm: true/);
  await assert.rejects(() => runRuleAction({ action: "dedup", scope: "project", removeIds: [r2.added.id], confirm: false }), /confirm: true/);
  assert.equal((await runRuleAction({ action: "list", scope: "project" })).rules.length, 3);

  const dedup = await runRuleAction({ action: "dedup", scope: "project", removeIds: [r2.added.id], confirm: true });
  assert.deepEqual(dedup.removedIds, [r2.added.id]);
  assert.equal(dedup.retainedCount, 2);
  const remainingIds = (await runRuleAction({ action: "list", scope: "project" })).rules.map((r) => r.id).sort((a, b) => a - b);
  assert.deepEqual(remainingIds, [r1.added.id, r3.added.id].sort((a, b) => a - b));
});

// ---- 2. profile-extensions.js & profile-schema.js ----

test("validateForbiddenPhrases supports plain strings and structured objects while rejecting invalid entries", () => {
  const valid = validateForbiddenPhrases([
    "  legacy term  ",
    { phrase: "hype opener", scope: "hook", mode: "tutorial", severity: "warn", reason: "Keep openings calm" }
  ]);
  assert.deepEqual(valid, [
    "legacy term",
    { phrase: "hype opener", scope: "hook", mode: "tutorial", severity: "warn", reason: "Keep openings calm" }
  ]);
  assert.throws(() => validateForbiddenPhrases("not-array"), ProfileValidationError);
  assert.throws(() => validateForbiddenPhrases(["   "]), ProfileValidationError);
  assert.throws(() => validateForbiddenPhrases([{ phrase: "bad", scope: "footer" }]), ProfileValidationError);
  assert.throws(() => validateForbiddenPhrases([{ phrase: "bad", scope: "hook", severity: "fatal" }]), ProfileValidationError);
  assert.throws(() => validateForbiddenPhrases([{ phrase: "bad", scope: "hook", extra: true }]), ProfileValidationError);
  assert.throws(() => validateForbiddenPhrases([withUnsafeKey({ phrase: "demo", scope: "all" }, "__proto__", {})]), ProfileValidationError);
});

test("validateStructuredScriptRules accepts optional valid rules and rejects malformed rules", () => {
  assert.equal(validateStructuredScriptRules(undefined), undefined);
  assert.equal(validateStructuredScriptRules(null), undefined);
  const parsed = validateStructuredScriptRules([
    { id: "rule-1", rule: "Open with a concrete outcome.", scope: "hook", mode: "explainer", severity: "warn" },
    { rule: "State measurements plainly." }
  ]);
  assert.deepEqual(parsed, [
    { id: "rule-1", rule: "Open with a concrete outcome.", scope: "hook", mode: "explainer", severity: "warn" },
    { rule: "State measurements plainly." }
  ]);
  assert.throws(() => validateStructuredScriptRules({}), ProfileValidationError);
  assert.throws(() => validateStructuredScriptRules([{ id: "missing-rule" }]), ProfileValidationError);
  assert.throws(() => validateStructuredScriptRules([{ rule: "x", scope: "sidebar" }]), ProfileValidationError);
  assert.throws(() => validateStructuredScriptRules([{ rule: "x", severity: "critical" }]), ProfileValidationError);
  assert.throws(() => validateStructuredScriptRules([{ rule: "x", unknown: 1 }]), ProfileValidationError);
});

test("validateProfile supports v2 profiles with or without branding/publishing and rejects invalid sections", () => {
  const base = resolveBundleProfile("creator");
  const plain = validateProfile(base);
  assert.equal(plain.schemaVersion, 2);
  assert.equal(Object.hasOwn(plain, "branding"), false);
  assert.equal(Object.hasOwn(plain, "publishing"), false);

  const extended = validateProfile({
    ...base,
    branding: { logo: "assets/logo.png", watermark: null, handle: "@example", cta: "Subscribe for weekly guides" },
    publishing: {
      defaultPrivacy: "unlisted", defaultPlaylistMap: { tutorials: "PL_DEMO_1" },
      descriptionTemplate: "Line 1\nLine 2", tagDefaults: ["guide", "demo"], autoChapters: true
    }
  });
  assert.equal(extended.branding.logo, "assets/logo.png");
  assert.equal(extended.branding.watermark, null);
  assert.equal(extended.publishing.defaultPrivacy, "unlisted");
  assert.equal(extended.publishing.autoChapters, true);

  assert.throws(() => validateBrandingSection({ unknownKey: "x" }), (e) => e instanceof ProfileValidationError && e.code === "UNKNOWN_KEY");
  assert.throws(() => validateBrandingSection({ logo: "../outside/secret.png" }), ProfileValidationError);
  assert.throws(() => validateBrandingSection({ handle: "bad\u0007name" }), ProfileValidationError);
  assert.throws(() => validateProfile({ ...base, branding: { aspectRatio: "16:9" } }), (e) => e instanceof ProfileValidationError && e.code === "CROSS_AXIS_OVERLAP");
  assert.throws(() => validatePublishingSection({ extra: true }), (e) => e instanceof ProfileValidationError && e.code === "UNKNOWN_KEY");
  assert.throws(() => validatePublishingSection({ defaultPrivacy: "secret" }), ProfileValidationError);
  assert.throws(() => validateProfile({ ...base, publishing: { script: {} } }), (e) => e instanceof ProfileValidationError && e.code === "CROSS_AXIS_OVERLAP");
  assert.throws(
    () => validatePublishingSection({ defaultPlaylistMap: withUnsafeKey({}, "__proto__", "x") }),
    (e) => e instanceof ProfileValidationError && e.code === "UNSAFE_KEY"
  );
});

// ---- 3. editorial-gate.js ----

test("checkScopedForbiddenPhrases filters by scope, mode, severity, and plain-string compat", () => {
  const entries = [
    "plain ban",
    { phrase: "title only", scope: "title", severity: "error" },
    { phrase: "hook warn", scope: "hook", severity: "warn", reason: "Soft check" },
    { phrase: "tutorial only", scope: "narration", mode: "Tutorial", severity: "error" },
    { phrase: "visual only", scope: "visual", severity: "warn" }
  ];
  const hookMatches = checkScopedForbiddenPhrases(entries, { scope: "hook" });
  assert.deepEqual(hookMatches.map((m) => m.phrase), ["plain ban", "hook warn"]);
  assert.equal(hookMatches[0].structured, false);
  assert.equal(hookMatches[0].severity, "error");
  assert.equal(hookMatches[1].severity, "warn");
  assert.equal(hookMatches[1].reason, "Soft check");

  assert.deepEqual(checkScopedForbiddenPhrases(entries, { scope: "narration", mode: null }).map((m) => m.phrase), ["plain ban"]);
  assert.deepEqual(checkScopedForbiddenPhrases(entries, { scope: "narration", mode: "tutorial" }).map((m) => m.phrase), ["plain ban", "tutorial only"]);
  assert.deepEqual(checkScopedForbiddenPhrases(entries, { scope: "visual" }).map((m) => m.phrase), ["plain ban", "visual only"]);
  assert.throws(() => checkScopedForbiddenPhrases("bad"), TypeError);
  assert.throws(() => checkScopedForbiddenPhrases(entries, { scope: "caption" }), RangeError);
  assert.throws(() => checkScopedForbiddenPhrases(entries, { mode: 123 }), TypeError);
  assert.throws(() => checkScopedForbiddenPhrases([{ phrase: "x", scope: "all", severity: "high" }]), RangeError);
});

test("runEditorialGate routes hook_1 matches, title matches, and warn vs error severity", () => {
  const forbiddenPhrases = [
    { phrase: "clickbait opener", scope: "hook", severity: "warn", reason: "Prefer direct hooks" },
    { phrase: "strictly banned", scope: "narration", severity: "error" },
    { phrase: "shocking title", scope: "title", severity: "error" },
    { phrase: "mode gated", scope: "narration", mode: "deep-dive", severity: "error" }
  ];
  const warnOnly = runEditorialGate({
    scenes: [{ id: "hook_1", title: "Calm Title", narration: "This clickbait opener stays advisory and avoids strictly banned words." }],
    forbiddenPhrases
  });
  assert.equal(warnOnly.ok, true);
  assert.equal(warnOnly.errors.length, 0);
  assert.equal(warnOnly.warnings.length, 1);
  assert.deepEqual(
    { sceneId: warnOnly.warnings[0].sceneId, phrase: warnOnly.warnings[0].phrase, scope: warnOnly.warnings[0].scope, severity: warnOnly.warnings[0].severity },
    { sceneId: "hook_1", phrase: "clickbait opener", scope: "hook", severity: "warn" }
  );

  const withErrors = runEditorialGate({
    scenes: [
      { id: "hook_1", title: "Shocking Title Here", narration: "Opening words with strictly banned phrase." },
      { id: "body_1", title: "Body", narration: "Strictly banned and mode gated words appear here." }
    ],
    forbiddenPhrases,
    mode: "deep-dive"
  });
  assert.equal(withErrors.ok, false);
  assert.deepEqual(withErrors.errors.map((e) => `${e.sceneId}:${e.phrase}`).sort(), [
    "body_1:mode gated", "body_1:strictly banned", "hook_1:shocking title"
  ]);
});

// ---- 4. tts-providers.js & tools-voiceover.js ----

test("createTtsProviderRegistry enforces contracts and fails fast on unknown providers", () => {
  const registry = createTtsProviderRegistry();
  const custom = {
    id: "Custom_TTS", name: "Custom Synth", local: false, description: "Test custom provider",
    synthesize: async () => ({ sampleRate: 24000, durationSec: 0.5 }), describe: () => ({ streaming: true })
  };
  assert.equal(registry.registerTtsProvider(custom).id, "custom_tts");
  assert.equal(registry.getTtsProvider("CUSTOM_TTS").id, "custom_tts");
  assert.throws(() => registry.registerTtsProvider(custom), /already registered/);
  registry.registerTtsProvider({ ...custom, name: "Custom Synth V2" }, { replace: true });
  assert.equal(registry.getTtsProvider("custom_tts").name, "Custom Synth V2");

  const list = registry.listTtsProviders();
  assert.equal(list.length, 1);
  assert.equal(list[0].streaming, true);
  assert.deepEqual(list[0].capabilities, { synthesize: true, getStatus: false, stop: false, setupModels: false });

  assert.throws(() => registry.getTtsProvider("missing_voice"), /Unknown TTS provider "missing_voice".*Refusing to fall back/);
  assert.throws(() => registry.registerTtsProvider({ id: "bad", synthesize: "nope" }), TypeError);
  assert.throws(() => registry.registerTtsProvider({ id: "bad id!", synthesize: async () => ({}) }), TypeError);
});

test("createHiggsAudioProvider wraps daemon methods and validates daemon contract", async () => {
  assert.throws(() => createHiggsAudioProvider(null), TypeError);
  assert.throws(() => createHiggsAudioProvider({}), TypeError);
  const calls = [];
  const wrapped = createHiggsAudioProvider({
    synthesize: async (p) => { calls.push(["synth", p.text]); return { durationSec: 1 }; },
    getStatus: () => ({ running: true }),
    stopServer: async () => { calls.push(["stop"]); return { stopped: true }; },
    setupModels: async () => { calls.push(["setup"]); return { ok: true }; }
  });
  assert.equal(wrapped.id, DEFAULT_TTS_PROVIDER_ID);
  assert.equal(wrapped.local, true);
  assert.deepEqual(wrapped.getStatus(), { running: true });
  await wrapped.synthesize({ text: "hello" });
  await wrapped.stop();
  await wrapped.setupModels({});
  assert.deepEqual(calls, [["synth", "hello"], ["stop"], ["setup"]]);
});

test("createVoiceoverTools routes synthesize and status through custom provider", async (t) => {
  const { workspace, store } = makeWorkspace(t, "vct-p3-vo-");
  store.saveProfile(workspace, resolveBundleProfile("creator"), { writeFiles: true });
  const synthCalls = [];
  const customProvider = {
    id: "stub_cloud", name: "Stub Cloud TTS", local: false, description: "Deterministic routing provider",
    getStatus: () => ({ running: true, backend: "cloud" }),
    synthesize: async ({ text, outputPath }) => {
      synthCalls.push({ text, outputPath });
      fs.writeFileSync(outputPath, makeValidWavBuffer(0.25, 24000));
      return { sampleRate: 24000, durationSec: 0.25, quantization: "none", backend: "cloud" };
    }
  };
  const { handleVoiceover } = createVoiceoverTools({
    store, getCwd: () => workspace, getSessionId: () => "sess-vo", providerId: "stub_cloud",
    providerRegistry: createTtsProviderRegistry({ initialProviders: [customProvider] }),
    binaryRunner: async (_bin, args) => {
      const outPath = args[args.length - 1];
      if (outPath?.endsWith(".wav")) fs.writeFileSync(outPath, makeValidWavBuffer(0.25, 24000));
      return { stdout: "", stderr: "", exitCode: 0 };
    }
  });

  const status = await handleVoiceover({ action: "status" });
  assert.equal(status.provider, "stub_cloud");
  assert.deepEqual(status.providers.map((p) => p.id), ["stub_cloud"]);
  assert.deepEqual(status.daemon, { running: true, backend: "cloud" });
  await assert.rejects(() => handleVoiceover({ action: "status", providerId: "unknown_provider" }), /Unknown TTS provider "unknown_provider"/);

  const synth = await handleVoiceover({ action: "synthesize", text: "Hello from custom provider." });
  assert.equal(synth.action, "synthesize");
  assert.equal(synthCalls.length, 1);
  assert.equal(synthCalls[0].text, "hello from custom provider.");
});

// ---- 5. library-schema.js ----

test("validateVideoRecord validates mediaReviewMode omitted, null, advisory, required, and rejects invalid values", () => {
  assert.equal(Object.hasOwn(validateVideoRecord(makeVideoRecord()), "mediaReviewMode"), false);
  assert.equal(Object.hasOwn(validateVideoRecord(makeVideoRecord({ mediaReviewMode: null })), "mediaReviewMode"), false);
  assert.equal(validateVideoRecord(makeVideoRecord({ mediaReviewMode: "advisory" })).mediaReviewMode, "advisory");
  assert.equal(validateVideoRecord(makeVideoRecord({ mediaReviewMode: "required" })).mediaReviewMode, "required");
  assert.throws(() => validateVideoRecord(makeVideoRecord({ mediaReviewMode: "strict" })), (e) => e instanceof LibraryValidationError && e.code === "INVALID_ENUM");
  assert.throws(() => validateVideoRecord(makeVideoRecord({ mediaReviewMode: "" })), LibraryValidationError);
  assert.throws(() => validateVideoRecord(makeVideoRecord({ mediaReviewMode: 42 })), LibraryValidationError);
});

// ---- 6. tools-brand.js & tools-brand-axes.js ----

test("vct_brand reset restores workspace profile without deleting learned rules or library videos", async (t) => {
  const { workspace, store } = makeWorkspace(t, "vct-p3-brand-reset-");
  const tools = createBrandTools({ store, getCwd: () => workspace, getSessionId: () => "sess-brand" });
  await tools.vct_brand({ action: "init", bundle: "creator", name: "Custom Workspace Name" });
  store.createVideo(workspace, { seriesId: "default", id: "kept-video", title: "Kept Video" });
  await tools.vct_brand({ action: "rule_add", scope: "project", rule: "Keep learned rules across reset." });

  const reset = await tools.vct_brand({ action: "reset", bundle: "shorts-vertical" });
  assert.equal(reset.scope, "workspace");
  assert.equal(reset.bundle, "shorts-vertical");
  assert.equal(reset.profile.format.aspectRatio, "9:16");
  assert.equal(store.getVideo(workspace, "kept-video").title, "Kept Video");
  const rules = (await tools.vct_brand({ action: "rule_list", scope: "project" })).rules;
  assert.equal(rules.length, 1);
  assert.equal(rules[0].rule_text, "Keep learned rules across reset.");

  await assert.rejects(() => tools.vct_brand({ action: "reset", scope: "series" }), TypeError);
  await assert.rejects(() => tools.vct_brand({ action: "reset", bundle: "nonexistent-bundle" }), /Unknown bundle/);
});

test("vct_brand clone_style honors opt-in applyMedium and preserves default false", async (t) => {
  const { workspace, store } = makeWorkspace(t, "vct-p3-clone-");
  fs.writeFileSync(path.join(workspace, "ref.mp4"), "fake-video-bytes", "utf8");
  const mockProbe = {
    aggregate: { aspectRatio: "16:9", width: 1920, height: 1080, fps: 30, durationSec: 12 },
    extractedAxes: { format: { aspectRatio: "16:9" }, theme: {}, editorial: {}, mediumHints: { cadence: "fast-kinetic", brightness: "dark", tags: ["high-energy"] } }
  };
  const tools = createBrandTools({ store, getCwd: () => workspace, getSessionId: () => "sess-clone", nodeRunner: async () => mockProbe });
  await tools.vct_brand({ action: "init", bundle: "creator" });
  const initialMediumId = store.loadProfile(workspace).profile.medium.id;

  assert.throws(() => validateApplyAxes(["medium"]), /cannot be auto-applied/);
  await assert.rejects(() => tools.vct_brand({ action: "clone_style", referenceVideos: ["ref.mp4"], applyMedium: "yes" }), TypeError);

  const defaultClone = await tools.vct_brand({ action: "clone_style", referenceVideos: ["ref.mp4"] });
  assert.equal(defaultClone.appliedAxes.includes("medium"), false);
  assert.equal(defaultClone.profile.medium.id, initialMediumId);

  const expectedMedium = resolveClonedMediumPatch(mockProbe.extractedAxes);
  assert.equal(expectedMedium.id, "kinetic-beat-montage");
  assert.ok(expectedMedium.aestheticTags.includes("high-energy"));

  const appliedClone = await tools.vct_brand({ action: "clone_style", referenceVideos: ["ref.mp4"], applyMedium: true });
  assert.equal(appliedClone.appliedAxes.includes("medium"), true);
  assert.equal(appliedClone.profile.medium.id, "kinetic-beat-montage");
  assert.ok(appliedClone.profile.medium.aestheticTags.includes("high-energy"));
});

// ---- 7. B1 / B2 / B4 Regressions ----

test("B1: validateBrandingSection rejects absolute, drive-relative, UNC, and traversal logo paths", () => {
  for (const badPath of ["/etc/passwd", "C:\\Windows\\System32\\logo.png", "C:logo.png", "\\\\server\\share\\logo.png", "../logo.png"]) {
    assert.throws(() => validateBrandingSection({ logo: badPath }, "branding"), ProfileValidationError, `Expected reject for ${badPath}`);
  }
  const ok = validateBrandingSection({ logo: "assets/logo.png" }, "branding");
  assert.equal(ok.logo, "assets/logo.png");
});

test("B2: computeCacheHash includes engineId and handleVoiceover rejects stale cache on provider switch", async (t) => {
  const seg = { id: "s1", text: "Same script text", speed: 1, pauseAfterMs: 0 };
  assert.notEqual(computeCacheHash(seg, "default", { engineId: "provider_a" }), computeCacheHash(seg, "default", { engineId: "provider_b" }));

  const { workspace, store } = makeWorkspace(t, "vct-p3-b2-");
  store.saveProfile(workspace, resolveBundleProfile("creator"), { writeFiles: true });
  const calls = [];
  const mkProvider = (id, dur) => ({
    id, name: id, local: false, description: "stub", getStatus: () => ({ running: true }),
    synthesize: async ({ outputPath }) => {
      calls.push(id);
      fs.writeFileSync(outputPath, makeValidWavBuffer(dur, 24000));
      return { sampleRate: 24000, durationSec: dur, quantization: "none", backend: id };
    }
  });
  const registry = createTtsProviderRegistry({ initialProviders: [mkProvider("prov_a", 0.25), mkProvider("prov_b", 0.5)] });
  const { handleVoiceover } = createVoiceoverTools({
    store, getCwd: () => workspace, getSessionId: () => "sess-b2", providerId: "prov_a", providerRegistry: registry,
    binaryRunner: async (_bin, args) => {
      const outPath = args[args.length - 1];
      if (outPath?.endsWith(".wav")) fs.writeFileSync(outPath, makeValidWavBuffer(0.25, 24000));
      return { stdout: "", stderr: "", exitCode: 0 };
    }
  });
  await handleVoiceover({ action: "synthesize", text: "Same line.", providerId: "prov_a" });
  await handleVoiceover({ action: "synthesize", text: "Same line.", providerId: "prov_b" });
  assert.deepEqual(calls, ["prov_a", "prov_b"]);
});

test("B4: runRuleAction audit/dedup enforces limit bounds (1..500) and reports truncated: false under cap", async (t) => {
  const { workspace, store } = makeWorkspace(t, "vct-p3-b4-");
  const { runRuleAction } = createLearnTools({ store, getCwd: () => workspace, getSessionId: () => "sess-b4" });
  const schemaSrc = fs.readFileSync(new URL("../lib/tool-schemas.js", import.meta.url), "utf8");
  assert.match(schemaSrc, /minimum:\s*1,\s*maximum:\s*500/);
  await runRuleAction({ action: "add", scope: "project", rule: "Single unique rule." });
  for (const badLimit of [600, 1.5, -10]) {
    await assert.rejects(() => runRuleAction({ action: "audit", scope: "project", limit: badLimit }), TypeError);
    await assert.rejects(() => runRuleAction({ action: "dedup", scope: "project", limit: badLimit }), TypeError);
  }
  const audit = await runRuleAction({ action: "audit", scope: "project", limit: 10 });
  assert.equal(audit.truncated, false);
});

test("language_conflict ignores quoted, parenthetical, and negated examples but catches real conflicts", () => {
  const realConflict = auditLearnedRules([
    { id: 1, scope: "project", rule_text: "Write all narration in English." },
    { id: 2, scope: "project", rule_text: "Write all narration in Spanish." }
  ]);
  assert.equal(realConflict.contradictions.length, 1);
  assert.equal(realConflict.contradictions[0].kind, "language_conflict");

  const falsePositives = auditLearnedRules([
    { id: 15, scope: "project", rule_text: 'Never use the phrase "plain-English" or "plain English" (or refer to English specifically) in narration, on-screen copy, or CTAs.' },
    { id: 67, scope: "project", rule_text: 'Never join unrelated facts with contrastive conjunctions (for example, never write "screenshots show Chinese UI labels, though it adds no extra runtime dependencies").' },
    { id: 78, scope: "project", rule_text: "Drop the caveats beat when hasMaterialDrawbacks is false (e.g., never treat non-English README screenshots as a caveat when the plugin supports English)." }
  ]);
  assert.equal(falsePositives.contradictions.length, 0);
});
