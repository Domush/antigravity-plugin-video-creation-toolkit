import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";

import {
  normalizeTimedWords,
  alignDisplayWords,
  buildCaptionChunks,
  resolveTimeline
} from "../lib/timeline-resolver.js";
import { parseLoudnormStats, buildAudioMasterFilter, masterAudioMix } from "../lib/audio-master.js";
import { runMediaQa } from "../lib/qa-media.js";
import { lintScriptQuality, DEFAULT_AI_CLICHES } from "../lib/script-linter.js";
import { generateTactileSfxPack, TACTILE_SFX_NAMES } from "../lib/sfx-synth.js";
import { extractWavWaveform } from "../lib/waveform.js";
import { listVoiceProfiles, saveVoiceProfile, getVoiceProfile } from "../lib/voice-library.js";
import { runPreflight } from "../lib/preflight.js";
import { buildVctInitScript } from "../lib/vct-runtime-script.js";
import { resolveVideoPaths } from "../lib/library-paths.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";
import {
  updateMediaReviewDecision,
  readReviewNotes,
  addReviewNote,
  deleteReviewNote,
  promoteNoteToRule,
  patchScriptSegmentInline,
  readJobLogTail,
  cancelWorkspaceJob,
  selectWorkspaceVoice,
  createStudioActionHandlers
} from "../lib/studio-actions.js";
import { sanitizeVoiceProfile } from "../lib/studio-brand-actions.js";
import { MediaSecurityError, collectStoryboardAndQaSection } from "../lib/studio-media.js";

test("timeline-resolver - aligns display tokens, builds caption chunks, and resolves word-anchored/relative cues", () => {
  const words = normalizeTimedWords([
    { word: "context", start: 0.1, end: 0.45 },
    { word: "mode", start: 0.46, end: 0.72 },
    { word: "cuts", start: 0.75, end: 1.02 },
    { word: "tokens", start: 1.05, end: 1.4 },
    { word: "ninety", start: 1.45, end: 1.78 },
    { word: "percent", start: 1.8, end: 2.15 }
  ]);
  assert.equal(words.length, 6);

  const aligned = alignDisplayWords("context-mode cuts tokens 90%.", words, 0, 2.2);
  assert.equal(aligned.length, 4);
  assert.equal(aligned[0].word, "context-mode");

  const chunks = buildCaptionChunks(aligned, { maxWordsPerGroup: 3, highlightWords: ["90%"] });
  assert.equal(chunks.length, 2);
  assert.equal(chunks[1].words.some((w) => w.highlight === true), true);

  const resolved = resolveTimeline({
    storyboard: {
      scenes: [
        {
          id: "hook",
          narration: "context-mode cuts tokens ninety percent",
          pauseAfterMs: 150,
          highlightWords: ["ninety", "percent"],
          cues: [
            { onWord: "tokens", wordOffsetSec: 0.05, sfx: "node_ping" },
            { offsetSec: 0.25, sfx: "ui_snap_in" }
          ]
        },
        {
          id: "verdict",
          narration: "Solid daily driver.",
          cues: [{ offsetSec: 0.1, sfx: "score_lock_chord" }]
        }
      ]
    },
    voiceoverManifest: {
      segments: [
        { id: "hook", durationSec: 2.2 },
        { id: "verdict", durationSec: 1.4 }
      ]
    },
    wordsData: { words },
    fps: 30,
    tailPadSec: 0.25
  });

  assert.equal(resolved.shotCount, 2);
  assert.equal(resolved.shots[0].startSec, 0);
  assert.equal(resolved.shots[0].speechEndSec, 2.2);
  assert.equal(resolved.shots[0].endSec, 2.35); // includes 150ms pause
  assert.equal(resolved.shots[1].startSec, 2.35);
  assert.equal(resolved.shots[1].endSec, 4.0); // 2.35 + 1.4 + 0.25 tailPad
  assert.equal(resolved.cues[0].atSec, 1.1); // matched "tokens" (1.05) + 0.05
  assert.equal(resolved.cues[1].atSec, 0.25);
  assert.equal(resolved.cues[2].atSec, 2.45); // shot 2 startSec 2.35 + 0.10
});

test("audio-master - parses loudnorm stats, builds sidechain+SFX normalize=0 graph, and masters in two passes", async () => {
  const sampleStderr = `
[Parsed_loudnorm_0 @ 000] {
  "input_i" : "-18.42",
  "input_tp" : "-3.10",
  "input_lra" : "4.50",
  "input_thresh" : "-28.80",
  "target_offset" : "0.12"
}`;
  const stats = parseLoudnormStats(sampleStderr);
  assert.deepEqual(stats, {
    measuredI: -18.42,
    measuredTp: -3.1,
    measuredLra: 4.5,
    measuredThresh: -28.8,
    offset: 0.12
  });

  const graph = buildAudioMasterFilter({
    hasMusic: true,
    sfxCues: [{ atSec: 1.25, gainDb: -16 }],
    targetLufs: -14,
    measuredLoudnorm: stats
  });
  assert.match(graph, /sidechaincompress=/);
  assert.match(graph, /adelay=1250\|1250/);
  assert.match(graph, /amix=inputs=3:duration=first:dropout_transition=0:normalize=0/);
  assert.match(graph, /linear=true/);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-master-"));
  try {
    const voicePath = path.join(tmpRoot, "voice.wav");
    const musicPath = path.join(tmpRoot, "music.wav");
    const sfxPath = path.join(tmpRoot, "ping.wav");
    const outPath = path.join(tmpRoot, "master.wav");
    for (const f of [voicePath, musicPath, sfxPath]) fs.writeFileSync(f, "RIFF0000WAVEfmt ", "utf8");

    const calls = [];
    const res = await masterAudioMix({
      voicePath,
      musicPath,
      sfxCues: [{ atSec: 0.5, path: sfxPath, gainDb: -14 }],
      outputPath: outPath,
      cwd: tmpRoot,
      binaryRunner: async (_bin, args) => {
        calls.push(args);
        if (calls.length === 1) return { code: 0, stdout: "", stderr: sampleStderr };
        fs.writeFileSync(outPath, "RIFF1111WAVEfmt ", "utf8");
        return { code: 0, stdout: "", stderr: "" };
      }
    });
    assert.equal(calls.length, 2);
    assert.equal(res.twoPassApplied, true);
    assert.equal(res.sfxCount, 1);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("qa-media - probes stream specs, resolution, duration, and EBU R128 loudness thresholds", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-qa-media-"));
  try {
    const mp4 = path.join(tmpRoot, "out.mp4");
    fs.writeFileSync(mp4, "fake-mp4", "utf8");

    const passRes = await runMediaQa({
      videoPath: mp4,
      expectedResolution: "1080x1920",
      minDurationSec: 15,
      maxDurationSec: 59,
      targetLufs: -14,
      lufsTolerance: 2,
      maxTruePeakDb: -1,
      cwd: tmpRoot,
      binaryRunner: async (bin) => {
        if (bin.includes("ffprobe")) {
          return {
            stdout: JSON.stringify({
              format: { duration: "28.4" },
              streams: [
                { codec_type: "video", width: 1080, height: 1920, avg_frame_rate: "30/1", color_space: "bt709" },
                { codec_type: "audio" }
              ]
            }),
            stderr: ""
          };
        }
        return {
          stdout: "",
          stderr: JSON.stringify({
            input_i: "-14.2",
            input_tp: "-1.6",
            input_lra: "5.2",
            input_thresh: "-24.5",
            target_offset: "0.2"
          })
        };
      }
    });
    assert.equal(passRes.passed, true);
    assert.equal(passRes.metrics.resolution, "1080x1920");
    assert.equal(passRes.metrics.integratedLufs, -14.2);

    const failRes = await runMediaQa({
      videoPath: mp4,
      expectedResolution: "1080x1920",
      maxDurationSec: 20,
      cwd: tmpRoot,
      binaryRunner: async (bin) => {
        if (bin.includes("ffprobe")) {
          return {
            stdout: JSON.stringify({
              format: { duration: "25.0" },
              streams: [{ codec_type: "video", width: 1280, height: 720, avg_frame_rate: "30/1", color_space: "bt601" }]
            }),
            stderr: ""
          };
        }
        return { stdout: "", stderr: "" };
      }
    });
    assert.equal(failRes.passed, false);
    assert.ok(failRes.errors.some((e) => e.includes("exceeds maximum 20s")));
    assert.ok(failRes.errors.some((e) => e.includes("No audio stream")));
    assert.ok(failRes.warnings.some((w) => w.includes("bt709")));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("script-linter - catches AI clichés, markup, placeholders, generic openers, and opt-in contractions", () => {
  assert.ok(DEFAULT_AI_CLICHES.includes("game-changer"));
  const bad = lintScriptQuality(
    [
      { id: "hook", text: "Hey guys, today we are going to unlock the power of this **game-changer** https://example.com tool." },
      { id: "b2", text: "One two three four five. Six seven eight nine ten. One two three four five. Six seven eight nine ten." },
      { id: "b3", text: "One two three four five six. Seven eight nine ten eleven twelve. One two three four five six. Seven eight nine ten eleven twelve." }
    ],
    { requireContractionsWhenWordsAtLeast: 55 }
  );
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.some((i) => i.code === "cliche_phrase"));
  assert.ok(bad.issues.some((i) => i.code === "raw_markup_in_speech"));
  assert.ok(bad.warnings.some((w) => w.code === "generic_opener"));
  assert.ok(bad.warnings.some((w) => w.code === "zero_contractions"));

  // Formal English or non-English scripts do not get forced into contractions by default
  const formal = lintScriptQuality([
    { id: "s1", text: "Across the twentieth century, urban transit systems evolved through deliberate municipal investment and careful long-term engineering across dozens of growing metropolitan regions." }
  ]);
  assert.equal(formal.ok, true);
  assert.equal(formal.warnings.some((w) => w.code === "zero_contractions"), false);

  const clean = lintScriptQuality([
    { id: "hook", text: "This plugin cuts token waste fast." },
    { id: "how", text: "It intercepts tool output before it hits your context window, and doesn't drop errors." },
    { id: "verdict", text: "Install it if your sessions keep hitting compaction early." }
  ]);
  assert.equal(clean.ok, true);
  assert.equal(clean.issues.length, 0);
});

test("sfx-synth, waveform, voice-library, and preflight work deterministically", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-kit-"));
  try {
    const sfxDir = path.join(tmpRoot, "sfx");
    const generated = generateTactileSfxPack(sfxDir);
    assert.equal(generated.files.length, TACTILE_SFX_NAMES.length);

    const wf = extractWavWaveform(generated.files[0].path, { barCount: 32 });
    assert.equal(wf.bars.length, 32);
    assert.equal(wf.sampleRate, 48000);
    assert.equal(wf.peakDb <= 0, true);

    const env = { VCT_VOICES_DIR: path.join(tmpRoot, "voices") };
    const before = listVoiceProfiles({ env });
    assert.ok(before.some((v) => v.id === "engineer-dry" && v.ready === false));
    saveVoiceProfile({
      id: "engineer-dry",
      name: "Dry Senior Engineer",
      referenceAudio: generated.files[0].path,
      referenceText: "Context mode cuts output bloat cleanly.",
      env
    });
    const prof = getVoiceProfile("engineer-dry", { env });
    assert.equal(prof.ready, true);

    const htmlPath = path.join(tmpRoot, "index.html");
    fs.writeFileSync(htmlPath, "<html><style>@font-face{font-family:'Space Grotesk';src:url(a.woff2);}</style></html>", "utf8");
    fs.writeFileSync(path.join(tmpRoot, "sb.json"), JSON.stringify({ totalDurationSec: 65, scenes: [{ id: "a", durationSec: 20 }, { id: "b", durationSec: 45 }] }), "utf8");
    const pre = runPreflight({
      cwd: tmpRoot,
      entry: htmlPath,
      storyboardPath: "sb.json",
      maxDurationSec: 59
    });
    assert.equal(pre.passed, false);
    assert.ok(pre.errors.some((w) => w.includes("59s")));

    // 9:16 v2 profiles without an explicit maxDurationSec do not trigger an arbitrary 59s error
    const profile9x16 = resolveBundleProfile("shorts-vertical");
    profile9x16.format.maxDurationSec = null;
    profile9x16.theme.fonts.heading = "Space Grotesk";
    fs.writeFileSync(path.join(tmpRoot, "profile-9x16.json"), JSON.stringify(profile9x16), "utf8");
    const preUnbounded = runPreflight({
      cwd: tmpRoot,
      entry: htmlPath,
      profilePath: "profile-9x16.json",
      storyboardPath: "sb.json"
    });
    assert.equal(preUnbounded.passed, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("vct-runtime-script generates timeline helper runtime", () => {
  const initCode = buildVctInitScript({
    fps: 30,
    scenes: [
      { id: "s1", startSec: 0, endSec: 2, words: [{ word: "Hello", startSec: 0.1, endSec: 0.5 }], captions: [{ startSec: 0.1, endSec: 0.5, text: "Hello" }], cues: [{ atSec: 0.2, sfx: "node_ping" }] }
    ]
  });
  const domMock = { getAnimations: () => [] };
  const sandbox = {
    window: null,
    document: domMock,
    Date: Object.assign(function () {}, { now: () => 0 }),
    performance: { now: () => 0 },
    Math,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise
  };
  sandbox.window = sandbox;
  sandbox.window.setTimeout = (fn) => { fn(); return 1; };
  vm.runInNewContext(initCode, sandbox);
  assert.equal(sandbox.window.__VCT__.sceneAt(1.0).id, "s1");
  assert.equal(sandbox.window.__VCT__.wordAt(0.25).word, "Hello");
  assert.equal(sandbox.window.__VCT__.cueProgress("node_ping", 0.5, null, 0.6), 0.5);
});

test("studio-actions - review decisions, corrupt manifest 409, notes lifecycle, rule promotion, inline script patch, log tail containment, voice selection", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-actions-"));
  const otherWs = path.join(tmpRoot, "other-ws");
  const isoEnv = { VCT_VOICES_DIR: path.join(tmpRoot, "voices"), VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"), VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json") };
  let store = null;
  try {
    const vctDir = path.join(tmpRoot, ".vct");
    const vp = resolveVideoPaths(tmpRoot);
    fs.mkdirSync(vp.logsDir, { recursive: true });
    fs.mkdirSync(otherWs, { recursive: true });
    store = new VctStore({ cwd: tmpRoot, dbPath: path.join(vctDir, "vct.db"), globalDbPath: isoEnv.VCT_GLOBAL_DB_PATH, env: isoEnv });
    const initialProfile = resolveBundleProfile("shorts-vertical");
    store.saveProfile(tmpRoot, initialProfile, { writeFiles: true });
    fs.writeFileSync(vp.scriptPath, JSON.stringify({
      version: 1, targetWpm: 150,
      segments: [
        { id: "hook", index: 1, title: "Hook", text: "Old hook line", visualCue: "Hero card", stale: false },
        { id: "outro", index: 2, title: "Outro", text: "Final wrap up line", visualCue: "Outro card", stale: false }
      ]
    }), "utf8");
    fs.writeFileSync(path.join(vp.logsDir, "job.log"), `${"x".repeat(2048)}\nline1\nline2\nline3\n`, "utf8");
    const assertHttp = (fn, status) => assert.throws(fn, (err) => err instanceof MediaSecurityError && err.statusCode === status);

    const dec = updateMediaReviewDecision({ workspaceRoot: tmpRoot, id: "shot_1", status: "approved", notes: "Clean" });
    assert.equal(dec.status, "approved");
    assertHttp(() => updateMediaReviewDecision({ workspaceRoot: tmpRoot, id: "   ", status: "approved" }), 400);
    assertHttp(() => updateMediaReviewDecision({ workspaceRoot: tmpRoot, id: "shot_1", status: "maybe" }), 400);

    // Corrupt media-review.json must fail fast with 409 Conflict
    fs.writeFileSync(vp.mediaReviewPath, "{corrupt-json", "utf8");
    assert.throws(() => updateMediaReviewDecision({ workspaceRoot: tmpRoot, id: "shot_1", status: "rejected" }),
      (err) => err instanceof MediaSecurityError && err.statusCode === 409 && /Malformed JSON/i.test(err.message));
    fs.writeFileSync(vp.mediaReviewPath, JSON.stringify({ version: 1, items: [] }), "utf8");

    assertHttp(() => addReviewNote({ workspaceRoot: tmpRoot, timeSec: 1, category: "pacing", text: "   " }), 400);
    assertHttp(() => deleteReviewNote({ workspaceRoot: tmpRoot, id: "" }), 400);
    assertHttp(() => promoteNoteToRule({ workspaceRoot: tmpRoot, store, id: "missing-note", scope: "project" }), 404);

    const added = addReviewNote({ workspaceRoot: tmpRoot, timeSec: 12.5, category: "pacing", text: "Tighten cut at 12s" });
    assert.equal(added.items.length, 1);
    const promoted = promoteNoteToRule({ workspaceRoot: tmpRoot, store, id: added.note.id, scope: "project" });
    assert.equal(promoted.items[0].promoted, true);
    assert.ok(fs.readFileSync(path.join(vctDir, "LEARNED_RULES.md"), "utf8").includes("Tighten cut at 12s"));
    assert.equal(deleteReviewNote({ workspaceRoot: tmpRoot, id: added.note.id }).items.length, 0);
    assert.equal(readReviewNotes(tmpRoot).length, 0);

    assertHttp(() => patchScriptSegmentInline({ workspaceRoot: tmpRoot, store, segmentId: "", text: "x" }), 400);
    assertHttp(() => patchScriptSegmentInline({ workspaceRoot: tmpRoot, store, segmentId: "unknown", text: "x" }), 404);
    assert.equal(patchScriptSegmentInline({ workspaceRoot: tmpRoot, store, segmentId: "hook", text: "New concise hook line", pauseAfterMs: 140 }).ok, true);
    const updatedScript = JSON.parse(fs.readFileSync(vp.scriptPath, "utf8"));
    assert.equal(updatedScript.segments[0].stale, true);
    assert.equal(updatedScript.segments[0].pauseAfterMs, 140);
    fs.writeFileSync(vp.scriptPath, "{bad-script", "utf8");
    assertHttp(() => patchScriptSegmentInline({ workspaceRoot: tmpRoot, store, segmentId: "hook", text: "x" }), 409);

    // readJobLogTail enforces relative path inside video logs/ and clamps maxBytes to [1024, 262144]
    const jobLogRel = `${vp.relativeVideoDir}/logs/job.log`;
    assertHttp(() => readJobLogTail({ workspaceRoot: tmpRoot, logPath: "" }), 400);
    assertHttp(() => readJobLogTail({ workspaceRoot: tmpRoot, logPath: `${vp.relativeVideoDir}/logs/missing.log` }), 404);
    const tail = readJobLogTail({ workspaceRoot: tmpRoot, logPath: jobLogRel, maxBytes: 128 });
    assert.ok(tail.content.includes("line3"));
    assert.equal(tail.logPath, jobLogRel);
    assert.equal(tail.truncated, true);
    assert.equal(Buffer.byteLength(tail.content, "utf8"), 1024);
    assertHttp(() => readJobLogTail({ workspaceRoot: tmpRoot, logPath: ".vct/profile.json" }), 403);
    assertHttp(() => readJobLogTail({ workspaceRoot: tmpRoot, logPath: path.join(vp.logsDir, "job.log") }), 403);

    // cancelWorkspaceJob strictly scopes to job.worktree and rejects invalid/missing/terminal jobs
    assertHttp(() => cancelWorkspaceJob({ workspaceRoot: tmpRoot, store, jobId: "not-an-id" }), 400);
    const existingMaxJobId = Math.max(0, ...store.listJobs({ worktree: tmpRoot, limit: 100 }).map((j) => Number(j.id) || 0));
    const missingJobId = existingMaxJobId + 10000;
    assertHttp(() => cancelWorkspaceJob({ workspaceRoot: tmpRoot, store, jobId: missingJobId }), 404);
    const foreignJob = store.recordJob({ sessionId: "s-other", worktree: otherWs, tool: "vct_render", engine: "hyperframes", status: "running" });
    assert.throws(() => cancelWorkspaceJob({ workspaceRoot: tmpRoot, store, jobId: foreignJob }),
      (err) => err instanceof MediaSecurityError && err.statusCode === 403 && /does not belong/i.test(err.message));
    assertHttp(() => cancelWorkspaceJob({ workspaceRoot: tmpRoot, store: { getJob: () => ({ id: 99, status: "running", pid: null, worktree: null }) }, jobId: 99 }), 403);
    const localJob = store.recordJob({ sessionId: "s-local", worktree: tmpRoot, tool: "vct_render", engine: "hyperframes", status: "running", pid: null });
    const cancelled = cancelWorkspaceJob({ workspaceRoot: tmpRoot, store, jobId: localJob });
    assert.equal(cancelled.ok, true);
    assert.equal(cancelled.jobId, localJob);
    assert.equal(store.getJob(localJob).status, "cancelled");
    assertHttp(() => cancelWorkspaceJob({ workspaceRoot: tmpRoot, store, jobId: localJob }), 409);

    // selectWorkspaceVoice clears activeBundle, redacts referenceAudio to "reference.wav", and preserves full path on disk
    assertHttp(() => selectWorkspaceVoice({ workspaceRoot: tmpRoot, store, voiceId: "no-such-voice", env: isoEnv }), 404);
    const generated = generateTactileSfxPack(path.join(tmpRoot, "sfx"));
    saveVoiceProfile({ id: "engineer-dry", name: "Dry Senior Engineer", referenceAudio: generated.files[0].path, referenceText: "Context mode cuts output bloat cleanly.", env: isoEnv });
    const rawVoice = getVoiceProfile("engineer-dry", { env: isoEnv });
    const voiceSel = selectWorkspaceVoice({ workspaceRoot: tmpRoot, store, voiceId: "engineer-dry", env: isoEnv });
    assert.equal(voiceSel.voiceId, "engineer-dry");
    assert.equal(voiceSel.ready, true);
    assert.equal(voiceSel.profile.activeBundle, null);
    assert.equal(voiceSel.profile.editorial.voiceover.referenceAudio, "reference.wav");
    assert.equal(path.isAbsolute(voiceSel.profile.editorial.voiceover.referenceAudio), false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(vctDir, "profile.json"), "utf8")).editorial.voiceover.referenceAudio, rawVoice.referenceAudio);

    const dto = sanitizeVoiceProfile(rawVoice, isoEnv);
    assert.equal("auditionPath" in dto, false);
    assert.equal("referenceAudio" in dto, false);

    // Seed an installed theme to verify non-vacuous installedPath stripping
    const themesDir = path.join(vctDir, "themes");
    fs.mkdirSync(themesDir, { recursive: true });
    fs.writeFileSync(path.join(themesDir, "acme-theme.json"), JSON.stringify({ slug: "acme-theme", source: "local", installedPath: ".vct/themes/acme-theme.json", theme: initialProfile.theme }), "utf8");

    const handlers = createStudioActionHandlers({ resolveWorkspace: () => tmpRoot, getStoreForWorkspace: () => store, env: isoEnv });
    const voicesDto = handlers.getVoices();
    assert.ok(voicesDto.items.length > 0);
    for (const v of voicesDto.items) { assert.equal("auditionPath" in v, false); assert.equal("referenceAudio" in v, false); }
    const axesDto = handlers.getAxes({ workspace: tmpRoot });
    assert.equal(axesDto.installedThemes.length, 1);
    for (const t of axesDto.installedThemes) assert.equal("installedPath" in t, false);

    // parseBool("false") via axis + patch merge preserves sibling theme keys
    const mergedTheme = handlers.postProfileUpdate({ workspace: tmpRoot, axis: "theme", patch: { colors: { accent: "#22d3ee" } }, replace: "false" });
    assert.equal(mergedTheme.ok, true);
    assert.equal(mergedTheme.profile.theme.colors.accent, "#22d3ee");
    assert.equal(mergedTheme.profile.theme.colors.background, initialProfile.theme.colors.background);
    assertHttp(() => handlers.postProfileUpdate({ workspace: tmpRoot, axis: "invalid-axis", patch: {} }), 400);

    // Corrupt .vct/profile.json returns 409 from selectWorkspaceVoice
    fs.writeFileSync(path.join(vctDir, "profile.json"), "{bad-profile", "utf8");
    assertHttp(() => selectWorkspaceVoice({ workspaceRoot: tmpRoot, store, voiceId: "engineer-dry", env: isoEnv }), 409);

    fs.writeFileSync(path.join(vctDir, "storyboard.json"), JSON.stringify({
      updatedAt: "2026-12-13T10:00:00.000Z", totalDurationSec: 4.5,
      shots: [{ index: 1, id: "shot_01", segmentId: "hook", title: "Hook", durationSec: 4.5, kind: "infographic", notes: "Hook" }]
    }), "utf8");
    const sbSection = collectStoryboardAndQaSection(vctDir, tmpRoot, { listJobs: () => [] });
    assert.equal(sbSection.storyboard.shots[0].segmentId, "hook");
    assert.equal(sbSection.storyboard.shots[0].id, "shot_01");
  } finally {
    if (store) store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
