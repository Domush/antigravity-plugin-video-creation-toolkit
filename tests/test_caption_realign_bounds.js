import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildCaptionCuesFromWords,
  realignVoiceoverCaptions,
  reconcileWhisperWordsWithSegments
} from "../lib/caption-realign.js";
import { projectCanonicalTokens } from "../lib/caption-projection.js";
import { applyPronunciationHints } from "../lib/pronunciation-hints.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const CLI_PATH = path.join(REPO_ROOT, "tools", "node", "vct_cli.mjs");
const PRESET_PATH = path.join(REPO_ROOT, "presets", "pronunciation-tech.json");

function makeTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  });
  return dir;
}

function writeJson(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + "\n", "utf8");
  return filePath;
}

function seedBasicVoiceover(root, { withTranscript = true } = {}) {
  const voDir = path.join(root, "voiceover");
  fs.mkdirSync(voDir, { recursive: true });
  const rawPayload = {
    durationSec: 1.4,
    words: [
      { word: "Run", start: 0.0, end: 0.25 },
      { word: "Thief", start: 0.3, end: 0.55 },
      { word: "MPEG", start: 0.58, end: 0.95 }
    ]
  };
  const rawPath = withTranscript
    ? writeJson(path.join(voDir, "transcripts", "words.json"), rawPayload)
    : writeJson(path.join(voDir, "words.json"), rawPayload);
  const scriptPath = writeJson(path.join(root, "script.json"), {
    segments: [{ id: "s1", text: "Run FFmpeg" }]
  });
  return { voDir, rawPath, scriptPath, rawPayload };
}

test("DEF-01/DEF-02: missing explicit manifestPath, raw collision, symlink/file voiceoverDir, and raw snapshot", (t) => {
  const root = makeTempDir(t, "vct-def01-02-");
  const { voDir, rawPath, scriptPath } = seedBasicVoiceover(root);

  // (a) Missing explicit manifestPath throws
  assert.throws(
    () =>
      realignVoiceoverCaptions({
        voiceoverDir: voDir,
        scriptPath,
        manifestPath: path.join(root, "missing-manifest.json")
      }),
    /Required file missing/i
  );

  // (b) outWordsPath colliding with raw transcripts/words.json throws
  assert.throws(
    () =>
      realignVoiceoverCaptions({
        voiceoverDir: voDir,
        scriptPath,
        outWordsPath: rawPath
      }),
    /(?:overwrite|raw|same|collide)/i
  );

  // (c) regular-file voiceoverDir throws
  const notADir = path.join(root, "regular-file.txt");
  fs.writeFileSync(notADir, "hello", "utf8");
  assert.throws(() => realignVoiceoverCaptions({ voiceoverDir: notADir }), /not a directory/i);

  // (c) symlink / junction voiceoverDir throws
  const linkPath = path.join(root, "vo-link");
  fs.symlinkSync(voDir, linkPath, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => realignVoiceoverCaptions({ voiceoverDir: linkPath }), /symlink|junction/i);

  // Top-level words.json snapshot into transcripts/words.json when absent
  const snapRoot = makeTempDir(t, "vct-def02-snap-");
  const snap = seedBasicVoiceover(snapRoot, { withTranscript: false });

  // P2 guard: outSrtPath must not overwrite top-level words.json in fellBackToTopWords mode
  assert.throws(
    () =>
      realignVoiceoverCaptions({
        voiceoverDir: snap.voDir,
        scriptPath: snap.scriptPath,
        outSrtPath: snap.rawPath
      }),
    /Refusing to overwrite raw Whisper words source/i
  );

  const snapRes = realignVoiceoverCaptions({ voiceoverDir: snap.voDir, scriptPath: snap.scriptPath });
  const snapshotPath = path.join(snap.voDir, "transcripts", "words.json");
  assert.equal(snapRes.ok, true);
  assert.equal(fs.existsSync(snapshotPath), true);
  const snapWords = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
  assert.deepEqual(snapWords.words.map((w) => w.word), ["Run", "Thief", "MPEG"]);
});

test("DEF-03: presets/pronunciation-tech.json has no duplicate keys, no untrimmed values, and no ctx_", () => {
  const raw = fs.readFileSync(PRESET_PATH, "utf8");
  const keyMatches = [...raw.matchAll(/^\s*"((?:\\.|[^"\\])*)"\s*:/gm)].map((m) => JSON.parse(`"${m[1]}"`));
  assert.equal(keyMatches.length > 0, true);
  assert.equal(new Set(keyMatches).size, keyMatches.length, "Duplicate keys found in pronunciation-tech.json");

  const parsed = JSON.parse(raw);
  assert.equal(Object.hasOwn(parsed, "ctx_"), false, "ctx_ should be removed from pronunciation-tech.json");
  for (const [key, value] of Object.entries(parsed)) {
    assert.equal(key, key.trim(), `Untrimmed key in preset: "${key}"`);
    assert.equal(typeof value, "string");
    assert.equal(value.length > 0, true, `Empty value for "${key}"`);
    assert.equal(value, value.trim(), `Untrimmed value for "${key}": "${value}"`);
  }
});

test("DEF-04: applyPronunciationHints treats $& and $$ literally in replacements", () => {
  const out = applyPronunciationHints("Price tag", { Price: "$&-$$" });
  assert.equal(out, "$&-$$ tag");
});

test("DEF-05: buildCaptionCuesFromWords keeps cues non-overlapping for adjacent 30ms words", () => {
  const words = [
    { segmentId: "s1", word: "One", startSec: 0.0, endSec: 0.03 },
    { segmentId: "s1", word: "two", startSec: 0.03, endSec: 0.06 },
    { segmentId: "s2", word: "three", startSec: 0.06, endSec: 0.09 },
    { segmentId: "s2", word: "four", startSec: 0.09, endSec: 0.12 }
  ];
  const cues = buildCaptionCuesFromWords(words, { maxWordsPerCue: 1, pauseBreakSec: 10 });
  assert.equal(cues.length, 4);
  for (let i = 0; i < cues.length; i += 1) {
    assert.equal(cues[i].startSec <= cues[i].endSec, true, `cue[${i}] startSec > endSec`);
    if (i > 0) {
      assert.equal(
        cues[i].startSec >= cues[i - 1].endSec,
        true,
        `cue[${i}] overlaps cue[${i - 1}] (${cues[i].startSec} < ${cues[i - 1].endSec})`
      );
    }
  }
});

test("DEF-06: unmanifested multi-segment fallback ignores non-numeric manifest bounds", () => {
  const segments = [
    { id: "s1", text: "Alpha beta" },
    { id: "s2", text: "gamma delta" }
  ];
  const whisperWords = [
    { word: "Alpha", start: 0.0, end: 0.3 },
    { word: "beta", start: 0.32, end: 0.6 },
    { word: "gamma", start: 0.7, end: 1.0 },
    { word: "delta", start: 1.05, end: 1.4 }
  ];
  const badManifest = [
    { id: "s1", startSec: "0", endSec: "0.65" },
    { id: "s2", startSec: "0.66", endSec: "1.5" }
  ];
  const res = reconcileWhisperWordsWithSegments({
    whisperWords,
    segments,
    manifestSegments: badManifest,
    totalDurationSec: 1.6
  });
  assert.equal(res.alignedWordCount, 4);
  assert.deepEqual(res.words.map((w) => w.segmentId), ["s1", "s1", "s2", "s2"]);
  assert.deepEqual(res.words.map((w) => w.word), ["Alpha", "beta", "gamma", "delta"]);
});

test("DEF-07: collapses 8-token 'version 1 dot 2 dot 3 dot 4' into 'v1.2.3.4'", () => {
  const tokens = ["version", "1", "dot", "2", "dot", "3", "dot", "4"];
  const seq = tokens.map((word, idx) => ({
    word,
    start: Number((0.1 + idx * 0.2).toFixed(2)),
    end: Number((0.1 + idx * 0.2 + 0.16).toFixed(2))
  }));
  const out = projectCanonicalTokens("v1.2.3.4", seq, 0, 2.0, "sem", 0);
  assert.equal(out.length, 1);
  assert.equal(out[0].word, "v1.2.3.4");
  assert.equal(out[0].startSec, seq[0].start);
  assert.equal(out[0].endSec, seq[seq.length - 1].end);
});

test("DEF-08: realign-captions CLI rejects empty-string flags and supports custom --out-words/--out-srt", (t) => {
  const root = makeTempDir(t, "vct-def08-cli-");
  const { voDir } = seedBasicVoiceover(root);

  for (const flag of ["--script", "--manifest", "--raw-words", "--out-words", "--out-srt"]) {
    const fail = spawnSync(
      process.execPath,
      [CLI_PATH, "realign-captions", "--voiceover-dir", voDir, flag, "   "],
      { encoding: "utf8" }
    );
    assert.notEqual(fail.status, 0, `Expected non-zero exit for empty ${flag}`);
    assert.match(fail.stderr, new RegExp(flag));
  }

  const customWords = path.join(root, "custom", "out-words.json");
  const customSrt = path.join(root, "custom", "out-captions.srt");
  const ok = spawnSync(
    process.execPath,
    [
      CLI_PATH,
      "realign-captions",
      "--voiceover-dir",
      voDir,
      "--out-words",
      customWords,
      "--out-srt",
      customSrt
    ],
    { encoding: "utf8" }
  );
  assert.equal(ok.status, 0, ok.stderr);
  const parsed = JSON.parse(ok.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.wordsPath, path.resolve(customWords));
  assert.equal(parsed.captionsPath, path.resolve(customSrt));
  assert.equal(fs.existsSync(customWords), true);
  assert.equal(fs.existsSync(customSrt), true);
});
