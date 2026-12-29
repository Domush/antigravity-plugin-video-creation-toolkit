import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  DEFAULT_PROPER_NOUNS,
  computeHumanPauseMs,
  detectHostWhisperCapabilities,
  normalizeTtsText,
  repairSegmentTimingCoverage,
  reprojectCanonicalCaptions,
  resolveEffectiveWhisperModel,
  selectBestWhisperModel,
  verifySegmentTimingCoverage
} from "../lib/index.js";
import { validateTranscribeInputs } from "../lib/render-resolution.js";
import { resolveSegmentsSource } from "../lib/voiceover-helpers.js";

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-audio-craft-"));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("selectBestWhisperModel honors explicit valid models and fails fast on invalid ones", () => {
  assert.equal(selectBestWhisperModel({ explicitModel: "SMALL", hasCuda: true, gpuVramGb: 24 }), "small");
  assert.equal(selectBestWhisperModel({ explicitModel: "medium", cpuCores: 2, totalRamGb: 4 }), "medium");
  assert.throws(
    () => selectBestWhisperModel({ explicitModel: "giant-v99" }),
    (err) => err instanceof TypeError && /Invalid Whisper model/.test(err.message)
  );
  assert.throws(
    () => selectBestWhisperModel({ explicitModel: "auto", validModels: [] }),
    (err) => err instanceof TypeError && /validModels/.test(err.message)
  );
});

test("selectBestWhisperModel chooses largest sustainable model across GPU and CPU tiers", () => {
  assert.equal(selectBestWhisperModel({ hasCuda: true, gpuVramGb: 12, cpuCores: 4, totalRamGb: 8 }), "large-v3");
  assert.equal(
    selectBestWhisperModel({ hasCuda: true, gpuVramGb: 12, validModels: new Set(["tiny", "base", "small", "medium", "turbo"]) }),
    "turbo"
  );
  assert.equal(
    selectBestWhisperModel({ hasCuda: true, gpuVramGb: 12, validModels: new Set(["tiny", "base", "small", "medium"]) }),
    "medium"
  );
  assert.equal(selectBestWhisperModel({ hasCuda: true, gpuVramGb: 8, cpuCores: 4, totalRamGb: 8 }), "turbo");
  assert.equal(
    selectBestWhisperModel({ hasCuda: true, gpuVramGb: 8, validModels: new Set(["tiny", "base", "small", "medium"]) }),
    "medium"
  );
  assert.equal(selectBestWhisperModel({ hasRocm: true, gpuVramGb: 16, cpuCores: 8, totalRamGb: 32 }), "large-v3");
  assert.equal(selectBestWhisperModel({ hasRocm: true, gpuVramGb: 8, cpuCores: 4, totalRamGb: 8 }), "turbo");
  assert.equal(selectBestWhisperModel({ hasMetal: true, gpuVramGb: 4, cpuCores: 8, totalRamGb: 8 }), "small");
  assert.equal(selectBestWhisperModel({ hasMetal: true, gpuVramGb: 0, cpuCores: 8, totalRamGb: 16 }), "medium");
  assert.equal(selectBestWhisperModel({ hasMetal: true, gpuVramGb: 0, cpuCores: 10, totalRamGb: 32 }), "large-v3");
  assert.equal(
    selectBestWhisperModel({ hasCuda: false, hasMetal: false, hasRocm: false, hasVulkan: true, cpuCores: 12, totalRamGb: 96 }),
    "turbo"
  );
  assert.equal(
    selectBestWhisperModel({
      hasCuda: false,
      hasMetal: false,
      hasRocm: false,
      hasVulkan: true,
      cpuCores: 12,
      totalRamGb: 96,
      validModels: new Set(["tiny", "base", "small", "medium"])
    }),
    "medium"
  );
  assert.equal(selectBestWhisperModel({ hasCuda: false, hasMetal: false, hasRocm: false, cpuCores: 8, totalRamGb: 32 }), "medium");
  assert.equal(selectBestWhisperModel({ hasCuda: false, hasMetal: false, hasRocm: false, cpuCores: 6, totalRamGb: 16 }), "small");
  assert.equal(selectBestWhisperModel({ hasCuda: false, hasMetal: false, hasRocm: false, cpuCores: 4, totalRamGb: 8 }), "base");
  assert.equal(selectBestWhisperModel({ hasCuda: false, hasMetal: false, hasRocm: false, cpuCores: 16, totalRamGb: 32 }), "medium");
  assert.equal(selectBestWhisperModel({ hasCuda: false, hasMetal: false, hasRocm: false, cpuCores: 12, totalRamGb: 16 }), "small");
  assert.equal(selectBestWhisperModel({ hasCuda: false, hasMetal: false, hasRocm: false, cpuCores: 8, totalRamGb: 16 }), "small");
  assert.equal(selectBestWhisperModel({ hasCuda: false, hasMetal: false, hasRocm: false, cpuCores: 16, totalRamGb: 8 }), "base");
});

test("detectHostWhisperCapabilities never throws when GPU probes fail and detects ROCm/Vulkan", async () => {
  const caps = await detectHostWhisperCapabilities({
    platform: "linux",
    arch: "x64",
    cpusFn: () => new Array(12).fill({ model: "mock" }),
    totalMemFn: () => 24 * 1024 ** 3,
    execRunner: async () => ({ ok: false, stdout: "", stderr: "command not found", error: "ENOENT" }),
    fileExists: () => false
  });
  assert.equal(caps.cpuCores, 12);
  assert.equal(caps.totalRamGb, 24);
  assert.equal(caps.hasCuda, false);
  assert.equal(caps.hasMetal, false);
  assert.equal(caps.hasRocm, false);
  assert.equal(caps.hasVulkan, false);
  assert.equal(selectBestWhisperModel({ explicitModel: "auto", ...caps }), "small");

  const rocmCaps = await detectHostWhisperCapabilities({
    platform: "linux",
    arch: "x64",
    cpusFn: () => new Array(12).fill({ model: "mock" }),
    totalMemFn: () => 96 * 1024 ** 3,
    fileExists: () => false,
    execRunner: async (cmd, args) => {
      if (cmd === "rocm-smi" && args.includes("--json")) {
        return {
          ok: true,
          stdout: JSON.stringify({ card0: { "VRAM Total Memory (B)": "17163091968", "VRAM Total Used Memory (B)": "1024" } }),
          stderr: ""
        };
      }
      if (cmd === "vulkaninfo") {
        return { ok: true, stdout: "deviceName = AMD Radeon RX 7900 XT", stderr: "" };
      }
      return { ok: false, stdout: "", stderr: "not found", error: "ENOENT" };
    }
  });
  assert.equal(rocmCaps.hasRocm, true);
  assert.equal(rocmCaps.hasVulkan, true);
  assert.ok(rocmCaps.gpuVramGb >= 15);
  assert.equal(selectBestWhisperModel({ explicitModel: "auto", ...rocmCaps }), "large-v3");
});

test("resolveEffectiveWhisperModel probes only for auto and validateTranscribeInputs accepts auto", async () => {
  let probed = 0;
  const detectFn = async () => {
    probed += 1;
    return { gpuVramGb: 16, hasCuda: true, hasMetal: false, cpuCores: 16, totalRamGb: 32 };
  };
  assert.equal(await resolveEffectiveWhisperModel("base", { detectFn }), "base");
  assert.equal(probed, 0);
  assert.equal(await resolveEffectiveWhisperModel("auto", { detectFn }), "large-v3");
  assert.equal(probed, 1);

  withTempDir((dir) => {
    const mediaPath = path.join(dir, "sample.wav");
    fs.writeFileSync(mediaPath, Buffer.alloc(64));
    const validated = validateTranscribeInputs({
      cwd: dir,
      config: { whisperModel: "auto", minSilenceMs: 450 },
      inputPath: mediaPath,
      language: "en",
      model: "auto",
      detectSilences: true,
      minSilenceMs: 450,
      detectRetakes: false,
      asyncMode: false
    });
    assert.equal(validated.resolvedModel, "auto");
  });
});

test("repairSegmentTimingCoverage repairs s01b dropped-window burst inside real bounds", () => {
  const s01aText = "Open the terminal and run the quick check before exporting your video.";
  const s01bText = "Every single word in this second segment must stay smoothly aligned across the full six second audio window.";
  const s01bTokens = s01bText.split(/\s+/);
  assert.equal(s01bTokens.length, 18);

  const manifestSegments = [
    { id: "s01a", startSec: 0, endSec: 9.2 },
    { id: "s01b", startSec: 9.46, endSec: 15.48 },
    { id: "s01c", startSec: 15.78, endSec: 20.5 }
  ];

  // Whisper heard s01a and s01c properly, dropped 9.46s..15.48s speech of s01b and emitted a late tail burst
  const rawWhisperWords = [
    ...s01aText.split(/\s+/).map((word, idx) => ({
      word,
      startSec: Number((0.1 + idx * 0.72).toFixed(3)),
      endSec: Number((0.1 + idx * 0.72 + 0.55).toFixed(3))
    })),
    { word: "window.", startSec: 15.2, endSec: 15.45 },
    { word: "Next", startSec: 15.82, endSec: 16.2 },
    { word: "we", startSec: 16.24, endSec: 16.5 },
    { word: "review", startSec: 16.55, endSec: 17.2 },
    { word: "the", startSec: 17.25, endSec: 17.5 },
    { word: "final", startSec: 17.55, endSec: 18.4 },
    { word: "timeline", startSec: 18.45, endSec: 19.6 },
    { word: "now.", startSec: 19.65, endSec: 20.35 }
  ];

  const result = reprojectCanonicalCaptions({
    segments: [
      { id: "s01a", text: s01aText },
      { id: "s01b", text: s01bText },
      { id: "s01c", text: "Next we review the final timeline now." }
    ],
    rawWhisperWords,
    manifestSegments,
    totalDurationSec: 20.5
  });

  assert.equal(result.parity.ok, true);
  assert.equal(Array.isArray(result.parity.repairedSegments), true);
  const s01bRepair = result.parity.repairedSegments.find((r) => r.id === "s01b");
  assert.ok(s01bRepair, "expected s01b to be recorded in parity.repairedSegments");
  assert.equal(s01bRepair.wordCount, 18);

  const s01bWords = result.words.filter((w) => w.segmentId === "s01b");
  assert.equal(s01bWords.length, 18);
  assert.equal(s01bWords[0].startSec, 9.52);
  assert.equal(s01bWords[s01bWords.length - 1].endSec, 15.42);
  for (let i = 0; i < s01bWords.length; i += 1) {
    assert.ok(s01bWords[i].startSec >= 9.46, `word ${i} starts before s01b bound`);
    assert.ok(s01bWords[i].endSec <= 15.48, `word ${i} ends after s01b bound`);
    assert.ok(s01bWords[i].endSec > s01bWords[i].startSec, `word ${i} has positive duration`);
    if (i > 0) {
      assert.ok(s01bWords[i].startSec >= s01bWords[i - 1].endSec, `word ${i} is monotonic`);
    }
  }
});

test("verifySegmentTimingCoverage handles healthy, internal gap, compressed, short, and invalid inputs", () => {
  const healthy = [
    { word: "One", startSec: 1.08, endSec: 2.0 },
    { word: "two", startSec: 2.1, endSec: 3.1 },
    { word: "three", startSec: 3.2, endSec: 4.8 }
  ];
  assert.equal(verifySegmentTimingCoverage(healthy, 1.0, 5.0).ok, true);
  assert.equal(repairSegmentTimingCoverage(healthy, 1.0, 5.0).repaired, false);

  const internalGap = [
    { word: "First", startSec: 0.1, endSec: 0.5 },
    { word: "skipped", startSec: 3.1, endSec: 3.6 },
    { word: "ending", startSec: 3.7, endSec: 4.4 }
  ];
  const gapCheck = verifySegmentTimingCoverage(internalGap, 0, 4.5);
  assert.equal(gapCheck.ok, false);
  assert.ok(gapCheck.triggers.includes("internal_gap_exceeded"));
  assert.equal(repairSegmentTimingCoverage(internalGap, 0, 4.5).repaired, true);

  const compressed = [
    { word: "a", startSec: 1.0, endSec: 1.1 },
    { word: "b", startSec: 1.1, endSec: 1.2 },
    { word: "c", startSec: 1.2, endSec: 1.3 },
    { word: "d", startSec: 1.3, endSec: 1.4 }
  ];
  const burstCheck = verifySegmentTimingCoverage(compressed, 0, 2.0);
  assert.equal(burstCheck.ok, false);
  assert.ok(burstCheck.triggers.includes("compressed_words"));

  const shortSeg = verifySegmentTimingCoverage([{ word: "Hi", startSec: 0.1, endSec: 0.5 }], 0, 0.8);
  assert.equal(shortSeg.ok, true);
  assert.equal(shortSeg.checked, false);

  assert.throws(() => verifySegmentTimingCoverage("bad", 0, 2), TypeError);
  assert.throws(() => verifySegmentTimingCoverage(healthy, 5, 2), TypeError);
  assert.throws(() => verifySegmentTimingCoverage(healthy, 0, 5, { minCoverageRatio: 2 }), TypeError);
});

test("computeHumanPauseMs is deterministic, hits exact ranges, and varies across 10 sentences", () => {
  const sentences = [
    "Open the app.",
    "Check your settings first.",
    "Import the source clip now.",
    "Trim every long silence cleanly.",
    "Preview the beat markers.",
    "Pick a clear headline font.",
    "Align captions to the voiceover.",
    "Verify audio loudness levels.",
    "Export the final draft.",
    "Share the finished clip."
  ];

  const pauses = sentences.map((prevText, index) => computeHumanPauseMs({ prevText, index }));
  const pausesRepeat = sentences.map((prevText, index) => computeHumanPauseMs({ prevText, index }));
  assert.deepEqual(pauses, pausesRepeat);
  assert.ok(new Set(pauses).size >= 4, `expected varied pauses across 10 sentences, got ${JSON.stringify(pauses)}`);
  for (const p of pauses) {
    assert.ok(p >= 240 && p <= 370, `short sentence pause ${p} out of [240, 370]`);
  }

  const chunkPause = computeHumanPauseMs({ prevText: "First clause here,", isChunkBreak: true, index: 0 });
  assert.ok(chunkPause >= 90 && chunkPause <= 160, `chunk pause ${chunkPause} out of [90, 160]`);

  const denseText = new Array(20).fill("word").join(" ");
  const densePause = computeHumanPauseMs({ prevText: denseText, index: 2 });
  assert.ok(densePause >= 380 && densePause <= 540, `dense pause ${densePause} out of [380, 540]`);

  const chapterPause = computeHumanPauseMs({ prevText: denseText, isChapterBreak: true, index: 3 });
  assert.ok(chapterPause >= 540 && chapterPause <= 760, `chapter pause ${chapterPause} out of [540, 760]`);

  assert.equal(computeHumanPauseMs({ prevText: "Hello.", explicitPauseMs: 220, humanize: false }), 220);
  assert.throws(() => computeHumanPauseMs({ explicitPauseMs: -10, humanize: false }), TypeError);

  const resolvedZero = resolveSegmentsSource({
    segments: [{ id: "a", text: "Hello world." }, { id: "b", text: "Second line." }],
    defaultPauseMs: 0,
    cwd: process.cwd()
  });
  assert.equal(resolvedZero.segments[0].pauseAfterMs, 0);

  const resolvedHuman = resolveSegmentsSource({
    segments: [
      { id: "a", text: "Short sentence." },
      { id: "b", text: "Another short sentence.", pauseAfterMs: 410 }
    ],
    defaultPauseMs: 250,
    cwd: process.cwd()
  });
  assert.ok(resolvedHuman.segments[0].pauseAfterMs >= 240 && resolvedHuman.segments[0].pauseAfterMs <= 370);
  assert.equal(resolvedHuman.segments[1].pauseAfterMs, 410);
});

test("normalizeTtsText lowercases common sentence starts, preserves proper nouns/numbers, and trims awkward commas", () => {
  assert.equal(DEFAULT_PROPER_NOUNS.has("github"), true);
  assert.equal(normalizeTtsText("Polish the draft."), "polish the draft.");
  assert.equal(normalizeTtsText("Polish the workflow."), "polish the workflow.");
  assert.equal(normalizeTtsText("Polish speakers love it."), "Polish speakers love it.");
  assert.equal(normalizeTtsText("Today, Polish the workflow."), "today polish the workflow.");
  assert.equal(normalizeTtsText("Today, clean up the draft."), "today clean up the draft.");
  assert.equal(normalizeTtsText("Read the logs."), "read the logs.");
  assert.equal(normalizeTtsText("Google Antigravity makes editing fast."), "Google Antigravity makes editing fast.");
  assert.equal(normalizeTtsText("Context Mode cuts token bloat."), "Context Mode cuts token bloat.");
  assert.equal(normalizeTtsText("I love fast builds."), "I love fast builds.");
  assert.equal(normalizeTtsText("GitHub stars hit 65,242 overnight."), "GitHub stars hit 65,242 overnight.");
  assert.equal(normalizeTtsText("API keys stay local."), "API keys stay local.");
  assert.equal(normalizeTtsText("Today, read the logs. Even better, polish the draft."), "today read the logs. even better polish the draft.");
  assert.equal(normalizeTtsText("By default, run the check. For example, verify output."), "by default run the check. for example verify output.");
  assert.equal(normalizeTtsText("Red, blue, and green."), "red, blue and green.");
  assert.equal(normalizeTtsText("We counted 1,084 files and 65,242 lines."), "we counted 1,084 files and 65,242 lines.");
  assert.equal(
    normalizeTtsText("Numbers like 1,084, 2,048, and 4,096 stay intact."),
    "numbers like 1,084, 2,048, and 4,096 stay intact."
  );

  const longClauseSentence =
    "When you run the entire verification suite across every package in the workspace, the script automatically detects your hardware and reports the exact status.";
  assert.equal(
    normalizeTtsText(longClauseSentence),
    "when you run the entire verification suite across every package in the workspace, the script automatically detects your hardware and reports the exact status."
  );

  assert.throws(() => normalizeTtsText(123), TypeError);
});
