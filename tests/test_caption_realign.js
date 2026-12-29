import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildCaptionCuesFromWords,
  buildSrtFromWords,
  buildWhisperInitialPrompt,
  formatSrtTimestamp,
  realignVoiceoverCaptions,
  reconcileWhisperWordsWithSegments
} from "../lib/caption-realign.js";
import { projectCanonicalTokens } from "../lib/caption-projection.js";
import {
  buildPronunciationHints,
  loadPronunciationDictionary,
  mergePronunciationHints
} from "../lib/pronunciation-hints.js";
import { computeCacheHash } from "../lib/voiceover-helpers.js";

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

function assertMonotonicWords(words) {
  for (let i = 0; i < words.length; i += 1) {
    assert.equal(Number.isFinite(words[i].startSec), true, `word[${i}].startSec must be finite`);
    assert.equal(Number.isFinite(words[i].endSec), true, `word[${i}].endSec must be finite`);
    assert.equal(words[i].startSec <= words[i].endSec, true, `word[${i}] must have startSec <= endSec`);
    if (i > 0) {
      assert.equal(
        words[i].startSec >= words[i - 1].startSec,
        true,
        `word[${i}].startSec (${words[i].startSec}) < prev (${words[i - 1].startSec})`
      );
      assert.equal(
        words[i].startSec >= words[i - 1].endSec,
        true,
        `word[${i}].startSec (${words[i].startSec}) overlaps prev endSec (${words[i - 1].endSec})`
      );
    }
  }
}

function assertValidSrtBlocks(srtText, expectedMinCues = 1) {
  const trimmed = srtText.trim();
  const blocks = trimmed.length === 0 ? [] : trimmed.split(/\r?\n\r?\n/);
  assert.equal(blocks.length >= expectedMinCues, true, `Expected >= ${expectedMinCues} SRT blocks, got ${blocks.length}`);
  const tsRe = /^(\d{2}:\d{2}:\d{2},\d{3}) --> (\d{2}:\d{2}:\d{2},\d{3})$/;
  blocks.forEach((block, idx) => {
    const lines = block.split(/\r?\n/);
    assert.equal(lines.length >= 3, true, `SRT block ${idx + 1} must have >= 3 lines`);
    assert.equal(lines[0], String(idx + 1), `SRT block numbering mismatch at index ${idx}`);
    assert.match(lines[1], tsRe, `SRT timestamp format invalid: ${lines[1]}`);
    assert.equal(lines.slice(2).join(" ").trim().length > 0, true, `SRT block ${idx + 1} text must be non-empty`);
  });
}

test("buildWhisperInitialPrompt: handles empty/null, whitespace normalization, and maxChars truncation", () => {
  assert.equal(buildWhisperInitialPrompt([]), "");
  assert.equal(buildWhisperInitialPrompt(null), "");
  assert.equal(buildWhisperInitialPrompt(undefined), "");

  const normalized = buildWhisperInitialPrompt([
    { text: "  Hello\n\t  world  " },
    "  FFmpeg   and\r\nSQLite   FTS5.  ",
    { text: "   " }
  ]);
  assert.equal(normalized, "Hello world FFmpeg and SQLite FTS5.");

  const longSegments = [
    { text: "Alpha beta gamma delta epsilon zeta eta theta iota kappa." }
  ];
  const truncated = buildWhisperInitialPrompt(longSegments, { maxChars: 28 });
  assert.equal(truncated.length <= 28, true);
  assert.equal(truncated, "Alpha beta gamma delta");
});

test("caption-realign: accepts canonical { id, displayText, narration } segments without duplicate text", () => {
  const segments = [
    { id: "seg_01", displayText: "AGY v2.0 GUI", narration: "A G Y v two dot zero gooey" },
    { id: "seg_02", narration: "Runs locally with FFmpeg." }
  ];
  assert.equal(buildWhisperInitialPrompt(segments), "AGY v2.0 GUI Runs locally with FFmpeg.");

  const result = reconcileWhisperWordsWithSegments({
    segments,
    whisperWords: [
      { word: "agy", start: 0.0, end: 0.25 },
      { word: "v20", start: 0.26, end: 0.55 },
      { word: "gooey", start: 0.56, end: 0.85 },
      { word: "Runs", start: 0.9, end: 1.1 },
      { word: "locally", start: 1.12, end: 1.4 },
      { word: "with", start: 1.42, end: 1.55 },
      { word: "ffmpeg", start: 1.56, end: 1.9 }
    ]
  });
  assert.equal(result.alignedWordCount, 7);
  assert.equal(result.words.map((w) => w.word).join(" "), "AGY v2.0 GUI Runs locally with FFmpeg.");
  assertMonotonicWords(result.words);
});

test("formatSrtTimestamp: zero, negative clamp, fractional ms carry-over, and > 3600s", () => {
  assert.equal(formatSrtTimestamp(0), "00:00:00,000");
  assert.equal(formatSrtTimestamp(-5.25), "00:00:00,000");
  assert.equal(formatSrtTimestamp(Number.NaN), "00:00:00,000");
  assert.equal(formatSrtTimestamp(0.9999), "00:00:01,000");
  assert.equal(formatSrtTimestamp(59.9999), "00:01:00,000");
  assert.equal(formatSrtTimestamp(3599.9999), "01:00:00,000");
  assert.equal(formatSrtTimestamp(3661.234), "01:01:01,234");
  assert.equal(formatSrtTimestamp(7325.005), "02:02:05,005");
});

test("buildCaptionCuesFromWords and buildSrtFromWords: empty input, caps, pauses, and monotonicity", () => {
  assert.deepEqual(buildCaptionCuesFromWords([]), []);
  assert.deepEqual(buildCaptionCuesFromWords(null), []);
  assert.equal(buildSrtFromWords([]), "");

  const words = [
    { segmentId: "s1", word: "One", startSec: 0.0, endSec: 0.2 },
    { segmentId: "s1", word: "two", startSec: 0.25, endSec: 0.45 },
    { segmentId: "s1", word: "three", startSec: 0.5, endSec: 0.7 },
    { segmentId: "s1", word: "four", startSec: 1.5, endSec: 1.7 },
    { segmentId: "s1", word: "five", startSec: 1.75, endSec: 1.95 },
    { segmentId: "s2", word: "six", startSec: 2.0, endSec: 2.2 }
  ];

  const cues = buildCaptionCuesFromWords(words, { maxWordsPerCue: 2, maxCharsPerCue: 76, pauseBreakSec: 0.55 });
  assert.equal(cues.length, 4);
  assert.deepEqual(cues.map((c) => c.text), ["One two", "three", "four five", "six"]);
  assert.deepEqual(cues.map((c) => c.id), [1, 2, 3, 4]);
  assert.equal(cues[0].startSec, 0.0);
  assert.equal(cues[0].endSec, 0.45);
  assert.equal(cues[1].startSec, 0.5);
  assert.equal(cues[2].startSec, 1.5);
  assert.equal(cues[3].segmentId, "s2");
  for (let i = 1; i < cues.length; i += 1) {
    assert.equal(cues[i].startSec >= cues[i - 1].startSec, true);
  }

  const charCapped = buildCaptionCuesFromWords(
    [
      { segmentId: "s1", word: "superlongword", startSec: 0.0, endSec: 0.4 },
      { segmentId: "s1", word: "anotherword", startSec: 0.45, endSec: 0.8 }
    ],
    { maxWordsPerCue: 10, maxCharsPerCue: 16, pauseBreakSec: 2.0 }
  );
  assert.equal(charCapped.length, 2);
  assert.deepEqual(charCapped.map((c) => c.text), ["superlongword", "anotherword"]);

  const srt = buildSrtFromWords(words, { maxWordsPerCue: 2, pauseBreakSec: 0.55 });
  assertValidSrtBlocks(srt, 4);
});

test("reconcileWhisperWordsWithSegments: recovers real-world mishears and preserves exact word count", () => {
  const segments = [
    {
      id: "seg_01",
      text: "FFmpeg with agy-help in Antigravity earns an A Tier five-axis plugin rating."
    }
  ];
  const whisperWords = [
    { word: "Thief", start: 0.1, end: 0.3 },
    { word: "MPEG", start: 0.32, end: 0.65 },
    { word: "with", start: 0.7, end: 0.85 },
    { word: "AGOI", start: 0.88, end: 1.15 },
    { word: "Help", start: 1.18, end: 1.4 },
    { word: "in", start: 1.45, end: 1.55 },
    { word: "anti-gravity", start: 1.58, end: 2.1 },
    { word: "earns", start: 2.15, end: 2.4 },
    { word: "an", start: 2.42, end: 2.5 },
    { word: "8-year", start: 2.55, end: 2.9 },
    { word: "five", start: 2.95, end: 3.15 },
    { word: "access", start: 3.18, end: 3.48 },
    { word: "plug-in", start: 3.5, end: 3.85 },
    { word: "rating.", start: 3.9, end: 4.3 }
  ];

  const expectedTokens = segments[0].text.split(/\s+/);
  const res = reconcileWhisperWordsWithSegments({
    whisperWords,
    segments,
    totalDurationSec: 4.5
  });

  assert.equal(res.alignedWordCount, expectedTokens.length);
  assert.deepEqual(res.words.map((w) => w.word), expectedTokens);
  assert.equal(res.rawWordCount, whisperWords.length);
  assert.equal(res.changedTokenCount > 0, true);
  assert.equal(res.wordsPayload.alignedToScript, true);
  assertMonotonicWords(res.words);
  assertValidSrtBlocks(res.srt, 1);
  assert.equal(res.srt.includes("FFmpeg"), true);
  assert.equal(res.srt.includes("agy-help"), true);
  assert.equal(res.srt.includes("Antigravity"), true);
  assert.equal(res.srt.includes("A Tier"), true);
  assert.equal(res.srt.includes("five-axis"), true);
  assert.equal(res.srt.includes("plugin"), true);
});

test("reconcileWhisperWordsWithSegments: collapses spoken decimals and version tokens", () => {
  const segments = [
    { id: "v1", text: "Score is 9.7 on v2.3 with release 1.0.12 shipped." }
  ];
  const whisperWords = [
    { word: "Score", start: 0.0, end: 0.25 },
    { word: "is", start: 0.26, end: 0.38 },
    { word: "nine", start: 0.4, end: 0.6 },
    { word: "point", start: 0.61, end: 0.8 },
    { word: "seven", start: 0.82, end: 1.1 },
    { word: "on", start: 1.15, end: 1.25 },
    { word: "version", start: 1.26, end: 1.5 },
    { word: "2", start: 1.52, end: 1.65 },
    { word: "point", start: 1.66, end: 1.85 },
    { word: "3", start: 1.86, end: 2.0 },
    { word: "with", start: 2.05, end: 2.2 },
    { word: "release", start: 2.22, end: 2.5 },
    { word: "one", start: 2.52, end: 2.7 },
    { word: "point", start: 2.71, end: 2.9 },
    { word: "zero", start: 2.91, end: 3.15 },
    { word: "point", start: 3.16, end: 3.35 },
    { word: "twelve", start: 3.36, end: 3.7 },
    { word: "shipped.", start: 3.75, end: 4.1 }
  ];

  const expectedTokens = segments[0].text.split(/\s+/);
  const res = reconcileWhisperWordsWithSegments({
    whisperWords,
    segments,
    totalDurationSec: 4.3
  });

  assert.equal(res.alignedWordCount, expectedTokens.length);
  assert.deepEqual(res.words.map((w) => w.word), expectedTokens);
  assert.equal(res.words[2].startSec, 0.4);
  assert.equal(res.words[2].endSec, 1.1);
  assert.equal(res.words[4].startSec, 1.26);
  assert.equal(res.words[4].endSec, 2.0);
  assertMonotonicWords(res.words);

  // Multi-segment "dot" semver collapses (including dj <= 7 span for 1.2.3.4)
  const mkSeq = (tokens, start = 0.2, step = 0.2) =>
    tokens.map((word, idx) => ({ word, start: Number((start + idx * step).toFixed(2)), end: Number((start + idx * step + 0.16).toFixed(2)) }));
  const dotCases = [
    ["4.0.1", ["four", "dot", "zero", "dot", "one"]],
    ["4.0.1", ["4", "dot", "0", "dot", "1"]],
    ["v4.0.1", ["version", "four", "dot", "zero", "dot", "one"]],
    ["1.2.3.4", ["1", "dot", "2", "dot", "3", "dot", "4"]],
    ["v2.3", ["version", "two", "dot", "three"]]
  ];
  for (const [canon, spoken] of dotCases) {
    const seq = mkSeq(spoken);
    const out = projectCanonicalTokens(canon, seq, 0, seq[seq.length - 1].end + 0.2, "sem", 0);
    assert.equal(out.length, 1, `expected 1 token for ${canon}`);
    assert.equal(out[0].word, canon);
    assert.equal(out[0].startSec, seq[0].start, `${canon} startSec mismatch`);
    assert.equal(out[0].endSec, seq[seq.length - 1].end, `${canon} endSec mismatch`);
    assertMonotonicWords(out);
  }
});

test("projectCanonicalTokens: pronunciationHints scores phonetic FFmpeg match accurately", () => {
  const whisper = [
    { word: "Use", start: 0.0, end: 0.2 },
    { word: "eff", start: 0.22, end: 0.4 },
    { word: "eff", start: 0.42, end: 0.6 },
    { word: "em", start: 0.62, end: 0.8 },
    { word: "peg", start: 0.82, end: 1.05 },
    { word: "now", start: 1.1, end: 1.35 }
  ];
  const projected = projectCanonicalTokens(
    "Use FFmpeg now",
    whisper,
    0,
    1.5,
    "seg_01",
    0,
    { pronunciationHints: { FFmpeg: "eff-eff-em-peg" } }
  );
  assert.equal(projected.length, 3);
  assert.deepEqual(projected.map((w) => w.word), ["Use", "FFmpeg", "now"]);
  assert.equal(projected[1].startSec, 0.22);
  assert.equal(projected[1].endSec, 1.05);
  assertMonotonicWords(projected);
});

test("reconcileWhisperWordsWithSegments: boundary cases, Unicode/CJK/RTL/emoji, and negative inputs", () => {
  // Empty whisperWords falls back to even monotonic distribution
  const fallback = reconcileWhisperWordsWithSegments({
    whisperWords: [],
    segments: [{ id: "s1", text: "One two three four" }],
    totalDurationSec: 2.0
  });
  assert.equal(fallback.rawWordCount, 0);
  assert.equal(fallback.alignedWordCount, 4);
  assert.deepEqual(fallback.words.map((w) => w.word), ["One", "two", "three", "four"]);
  assertMonotonicWords(fallback.words);

  // Single word
  const single = reconcileWhisperWordsWithSegments({
    whisperWords: [{ word: "hello", start: 0.1, end: 0.5 }],
    segments: [{ id: "only", text: "Hello!" }],
    totalDurationSec: 0.6
  });
  assert.equal(single.alignedWordCount, 1);
  assert.equal(single.words[0].word, "Hello!");
  assert.equal(single.words[0].segmentId, "only");
  assertMonotonicWords(single.words);

  // Unicode / CJK / RTL / emoji tokens preserved verbatim
  const unicodeText = "你好 مرحبا 🚀 Antigravity";
  const unicodeRes = reconcileWhisperWordsWithSegments({
    whisperWords: [
      { word: "ni", start: 0.0, end: 0.2 },
      { word: "marhaba", start: 0.25, end: 0.55 },
      { word: "rocket", start: 0.6, end: 0.8 },
      { word: "antigravity", start: 0.85, end: 1.3 }
    ],
    segments: [{ id: "uni", text: unicodeText }],
    totalDurationSec: 1.5
  });
  assert.deepEqual(unicodeRes.words.map((w) => w.word), unicodeText.split(/\s+/));
  assertMonotonicWords(unicodeRes.words);

  // Negative-path validation errors
  assert.throws(
    () => reconcileWhisperWordsWithSegments({ whisperWords: null, segments: [{ id: "s1", text: "Hi" }] }),
    TypeError
  );
  assert.throws(
    () => reconcileWhisperWordsWithSegments({ whisperWords: [], segments: [] }),
    TypeError
  );
  assert.throws(
    () => reconcileWhisperWordsWithSegments({ whisperWords: [], segments: [{ id: "s1", text: "   " }] }),
    TypeError
  );
});

test("realignVoiceoverCaptions: writes canonical words/srt atomically without touching raw transcripts", (t) => {
  const root = makeTempDir(t, "vct-realign-e2e-");
  const voDir = path.join(root, "voiceover");
  const rawWordsPath = path.join(voDir, "transcripts", "words.json");
  const scriptPath = path.join(root, "script.json");
  const manifestPath = path.join(voDir, "manifest.json");

  const rawPayload = {
    engine: "whisper",
    model: "small",
    language: "en",
    durationSec: 2.8,
    words: [
      { word: "Thief", start: 0.05, end: 0.3 },
      { word: "MPEG", start: 0.32, end: 0.62 },
      { word: "powers", start: 0.68, end: 1.0 },
      { word: "our", start: 1.05, end: 1.2 },
      { word: "anti-gravity", start: 1.25, end: 1.9 },
      { word: "pipeline.", start: 1.95, end: 2.5 }
    ]
  };
  writeJson(rawWordsPath, rawPayload);
  const rawBytesBefore = fs.readFileSync(rawWordsPath);
  const rawMtimeBefore = fs.statSync(rawWordsPath).mtimeMs;

  writeJson(scriptPath, {
    segments: [
      { id: "seg_01", text: "FFmpeg powers" },
      { id: "seg_02", text: "our Antigravity pipeline." }
    ]
  });
  writeJson(manifestPath, {
    totalDurationSec: 2.8,
    segments: [
      { id: "seg_01", startSec: 0, endSec: 1.02 },
      { id: "seg_02", startSec: 1.03, endSec: 2.6 }
    ]
  });

  const result = realignVoiceoverCaptions({ voiceoverDir: voDir });
  assert.equal(result.ok, true);
  assert.equal(result.segmentCount, 2);
  assert.equal(result.rawWordCount, 6);
  assert.equal(result.alignedWordCount, 5);
  assert.equal(result.changedTokenCount > 0, true);

  // Raw transcript file remains completely untouched
  assert.equal(fs.readFileSync(rawWordsPath).equals(rawBytesBefore), true);
  assert.equal(fs.statSync(rawWordsPath).mtimeMs, rawMtimeBefore);

  const outWords = JSON.parse(fs.readFileSync(result.wordsPath, "utf8"));
  assert.equal(outWords.alignedToScript, true);
  assert.deepEqual(
    outWords.words.map((w) => w.word),
    ["FFmpeg", "powers", "our", "Antigravity", "pipeline."]
  );
  assertMonotonicWords(outWords.words);

  const srt = fs.readFileSync(result.captionsPath, "utf8");
  assertValidSrtBlocks(srt, 2);
  assert.equal(srt.includes("FFmpeg"), true);
  assert.equal(srt.includes("Antigravity"), true);

  // Negative paths
  assert.throws(() => realignVoiceoverCaptions({ voiceoverDir: "" }), TypeError);
  assert.throws(() => realignVoiceoverCaptions({ voiceoverDir: path.join(root, "does-not-exist") }), /not found/i);
  const emptyVo = path.join(root, "empty-vo");
  fs.mkdirSync(emptyVo, { recursive: true });
  writeJson(path.join(root, "empty-vo-script.json"), { segments: [{ id: "s1", text: "Test." }] });
  assert.throws(
    () => realignVoiceoverCaptions({ voiceoverDir: emptyVo, scriptPath: path.join(root, "empty-vo-script.json") }),
    /No Whisper words\.json found/i
  );
});

test("vct_cli.mjs realign-captions: succeeds on valid temp dir and fails without --voiceover-dir", (t) => {
  const root = makeTempDir(t, "vct-cli-realign-");
  const voDir = path.join(root, "voiceover");
  writeJson(path.join(voDir, "transcripts", "words.json"), {
    durationSec: 1.4,
    words: [
      { word: "Run", start: 0.0, end: 0.25 },
      { word: "Thief", start: 0.3, end: 0.55 },
      { word: "MPEG", start: 0.58, end: 0.95 }
    ]
  });
  writeJson(path.join(root, "script.json"), {
    segments: [{ id: "s1", text: "Run FFmpeg" }]
  });

  const okRun = spawnSync(process.execPath, [CLI_PATH, "realign-captions", "--voiceover-dir", voDir], {
    encoding: "utf8"
  });
  assert.equal(okRun.status, 0, okRun.stderr);
  const parsed = JSON.parse(okRun.stdout);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.alignedWordCount, 2);

  const failRun = spawnSync(process.execPath, [CLI_PATH, "realign-captions"], { encoding: "utf8" });
  assert.notEqual(failRun.status, 0);
  assert.match(failRun.stderr, /--voiceover-dir/);
});

test("presets/pronunciation-tech.json and cache hash stability for unrelated preset entries", () => {
  const preset = JSON.parse(fs.readFileSync(PRESET_PATH, "utf8"));
  assert.equal(preset.FFmpeg, "eff-eff-em-peg");
  assert.equal(preset.ffmpeg, "eff-eff-em-peg");
  for (const key of ["OAuth", "SQL", "FTS5", "HTML", "CSS", "YAML", "SRT", "GPU", "CPU", "TTS", "ASR"]) {
    assert.equal(Object.hasOwn(preset, key), true, `Missing required preset key "${key}"`);
  }
  for (const [key, value] of Object.entries(preset)) {
    assert.equal(typeof key, "string");
    assert.equal(key.trim().length > 0, true, "Preset key must be non-empty");
    assert.equal(typeof value, "string");
    assert.equal(value.trim().length > 0, true, `Preset value for "${key}" must be non-empty`);
  }

  // Unrelated preset entries must not change segment cache hashes
  const baseDict = loadPronunciationDictionary();
  const extendedDict = mergePronunciationHints(baseDict, {
    BrandNewTool: "brand new tool",
    AnotherAcronym: "A N"
  });
  const segText = "Welcome to the studio workflow overview.";
  const hintsA = buildPronunciationHints(segText, baseDict);
  const hintsB = buildPronunciationHints(segText, extendedDict);
  const voice = { quantization: "q8_0", backend: "cuda", speed: 1.0, referenceAudioHash: null, referenceText: null };

  const hashA = computeCacheHash({ id: "seg_01", text: segText, pronunciationHints: hintsA }, voice, { engineId: "higgs" });
  const hashB = computeCacheHash({ id: "seg_01", text: segText, pronunciationHints: hintsB }, voice, { engineId: "higgs" });
  assert.equal(hashA, hashB);
});
