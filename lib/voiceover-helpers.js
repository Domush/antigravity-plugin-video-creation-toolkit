import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { VALID_TTS_BACKENDS, VALID_TTS_MODES, VALID_TTS_QUANTIZATIONS, readJsonObjectStrict } from "./config.js";
import { resolveActiveVideoPaths, writeFileAtomic } from "./library-paths.js";
import { resolveEffectiveWhisperModel } from "./whisper-model-selector.js";
import { findWhisperCppBinary, findWhisperCppModel, normalizeWhisperBackend, runWhisperCppPerSegment, runWhisperCppTranscribe } from "./whisper-cpp.js";
import { computeHumanPauseMs } from "./tts-chunker.js";
import { resolveProjectFile, runPythonScriptJson } from "./media.js";
import { markSegmentStale, recalculateScriptTimeline, validatePronunciationHints } from "./script.js";
import { saveStoryboardShots } from "./tools-media.js";
import { getVoiceProfile } from "./voice-library.js";
import { resolveCanonicalDisplayText, verifyCanonicalCaptionParity } from "./caption-projection.js";
import {
  buildWhisperInitialPrompt,
  realignVoiceoverCaptions,
  reconcileWhisperWordsWithSegments
} from "./caption-realign.js";
import {
  applyPronunciationHints,
  attachPronunciationHintsToScript,
  buildPronunciationHints,
  loadPronunciationDictionary,
  mergePronunciationHints
} from "./pronunciation-hints.js";

export {
  applyPronunciationHints, attachPronunciationHintsToScript, buildPronunciationHints,
  buildWhisperInitialPrompt, loadPronunciationDictionary, mergePronunciationHints,
  realignVoiceoverCaptions, reconcileWhisperWordsWithSegments
};

export function round3(value) {
  return Math.round(value * 1000) / 1000;
}

export function round2(value) {
  return Math.round(value * 100) / 100;
}

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function resolveBooleanOpt(value, fallback, name) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== "boolean") {
    throw new TypeError(`vct_audio ${name} must be a boolean`);
  }
  return value;
}

/**
 * Resolve and validate quantization and backend from args -> brand.voiceover -> config.
 */
export function resolveQuantizationAndBackend({ args = {}, brandVo = {}, config = {} } = {}) {
  const rawQuant = args.quantization ?? brandVo?.quantization ?? config?.ttsQuantization ?? "auto";
  if (typeof rawQuant !== "string" || !VALID_TTS_QUANTIZATIONS.has(rawQuant.trim().toLowerCase())) {
    throw new TypeError(`vct_audio quantization must be one of: ${Array.from(VALID_TTS_QUANTIZATIONS).join(", ")}`);
  }
  const quantization = rawQuant.trim().toLowerCase();

  const rawBackend = args.backend ?? brandVo?.backend ?? config?.ttsBackend ?? "auto";
  if (typeof rawBackend !== "string" || !VALID_TTS_BACKENDS.has(rawBackend.trim().toLowerCase())) {
    throw new TypeError(`vct_audio backend must be one of: ${Array.from(VALID_TTS_BACKENDS).join(", ")}`);
  }
  const backend = rawBackend.trim().toLowerCase();

  return { quantization, backend };
}

/**
 * Build a deterministic, path-safe per-segment WAV filename keyed by segment ID.
 */
export function buildSegmentWavFilename(segId) {
  const raw = typeof segId === "string" && segId.trim() ? segId.trim() : "seg";
  const safe = raw.replace(/[^a-zA-Z0-9_-]+/g, "_").replace(/^_+|_+$/g, "") || "seg";
  const prefix = safe.startsWith("seg_") ? safe : `seg_${safe}`;
  if (safe === raw && prefix.length <= 64) {
    return `${prefix}.wav`;
  }
  const hash = crypto.createHash("sha256").update(raw).digest("hex").slice(0, 8);
  return `${prefix.slice(0, 48)}_${hash}.wav`;
}

/**
 * Resolve and validate voiceover synthesis settings from args -> brand.voiceover -> config.
 */
export function resolveVoiceSettings({ args, brandVo, config, cwd }) {
  const { quantization, backend } = resolveQuantizationAndBackend({ args, brandVo, config });

  const rawMode = args.ttsMode ?? config?.ttsMode ?? "managed_http";
  if (typeof rawMode !== "string" || !VALID_TTS_MODES.has(rawMode.trim())) {
    throw new TypeError(`vct_audio ttsMode must be one of: ${Array.from(VALID_TTS_MODES).join(", ")}`);
  }
  const ttsMode = rawMode.trim();

  const speed = args.speed ?? brandVo?.speed ?? 1.0;
  if (typeof speed !== "number" || !Number.isFinite(speed) || speed < 0.5 || speed > 2.0) {
    throw new TypeError("vct_audio speed must be a finite number between 0.5 and 2.0");
  }

  const pauseBetweenSegmentsMs = args.pauseBetweenSegmentsMs ?? brandVo?.pauseBetweenSegmentsMs ?? 250;
  if (
    typeof pauseBetweenSegmentsMs !== "number" ||
    !Number.isSafeInteger(pauseBetweenSegmentsMs) ||
    pauseBetweenSegmentsMs < 0 ||
    pauseBetweenSegmentsMs > 30000
  ) {
    throw new TypeError("vct_audio pauseBetweenSegmentsMs must be an integer between 0 and 30000");
  }

  const targetLufs = args.targetLufs ?? brandVo?.targetLufs ?? -16;
  if (typeof targetLufs !== "number" || !Number.isFinite(targetLufs) || targetLufs < -60 || targetLufs > 0) {
    throw new TypeError("vct_audio targetLufs must be a finite number between -60 and 0");
  }

  const autoTranscribe = resolveBooleanOpt(args.autoTranscribe, brandVo?.autoTranscribe ?? true, "autoTranscribe");
  const syncStoryboard = resolveBooleanOpt(args.syncStoryboard, true, "syncStoryboard");
  const autoDownload = resolveBooleanOpt(args.autoDownload, false, "autoDownload");
  const force = resolveBooleanOpt(args.force, false, "force");

  const hasExplicitRef = args.referenceAudio !== undefined || args.referenceText !== undefined;
  const requestedProfileId = args.voiceProfile ?? brandVo?.voiceProfile ?? brandVo?.voiceName ?? null;
  const matchedProfile =
    !hasExplicitRef && !brandVo?.referenceAudio && requestedProfileId
      ? getVoiceProfile(requestedProfileId)
      : null;
  const rawRefAudio = hasExplicitRef
    ? args.referenceAudio
    : (brandVo?.referenceAudio || (matchedProfile?.ready ? matchedProfile.referenceAudio : null));
  const rawRefText = hasExplicitRef
    ? args.referenceText
    : (brandVo?.referenceText || (matchedProfile?.ready ? matchedProfile.referenceText : null));
  const hasRefAudio = typeof rawRefAudio === "string" && rawRefAudio.trim().length > 0;
  const hasRefText = typeof rawRefText === "string" && rawRefText.trim().length > 0;

  if (hasRefAudio !== hasRefText) {
    throw new TypeError("Zero-shot voice cloning requires both referenceAudio and referenceText together.");
  }
  if (rawRefAudio !== undefined && rawRefAudio !== null && !hasRefAudio) {
    throw new TypeError("vct_audio referenceAudio must be a non-empty file path string or null");
  }
  if (rawRefText !== undefined && rawRefText !== null && !hasRefText) {
    throw new TypeError("vct_audio referenceText must be a non-empty transcript string or null");
  }

  let referenceAudio = null;
  let referenceText = null;
  let referenceAudioHash = null;
  if (hasRefAudio) {
    referenceAudio = resolveProjectFile(cwd, rawRefAudio);
    if (!fs.existsSync(referenceAudio)) {
      throw new Error(`Reference audio file not found: ${referenceAudio}`);
    }
    const stat = fs.statSync(referenceAudio);
    if (!stat.isFile() || stat.size === 0) {
      throw new Error(`Reference audio file must be a non-empty file: ${referenceAudio}`);
    }
    referenceAudioHash = crypto.createHash("sha256").update(fs.readFileSync(referenceAudio)).digest("hex");
    referenceText = rawRefText.trim();
  }

  return {
    quantization, backend, ttsMode, speed: round2(speed), pauseBetweenSegmentsMs, targetLufs: round2(targetLufs),
    autoTranscribe, syncStoryboard, autoDownload, force, referenceAudio, referenceText, referenceAudioHash
  };
}

function loadProjectScriptDoc(store, cwd, { seriesId = null, videoId = null } = {}) {
  if (store && typeof store.getProjectScript === "function") {
    return store.getProjectScript(cwd, { seriesId, videoId })?.script || null;
  }
  const diskPath = resolveActiveVideoPaths(cwd, { seriesId, videoId }).scriptPath;
  if (!fs.existsSync(diskPath)) return null;
  return readJsonObjectStrict(diskPath, "script");
}

/**
 * Resolve script segments from inline segments/text or the target video's script.json.
 */
export function resolveSegmentsSource({ text, segments, defaultPauseMs, humanizePauses = true, store, cwd, seriesId = null, videoId = null }) {
  const fallbackPauseMs = (segText, idx) =>
    defaultPauseMs === 0 ? 0 : computeHumanPauseMs({ prevText: segText, index: idx, explicitPauseMs: defaultPauseMs, humanize: humanizePauses });
  if (segments !== undefined && segments !== null) {
    if (!Array.isArray(segments) || segments.length === 0) {
      throw new TypeError("vct_audio segments must be a non-empty array");
    }
    const normalized = segments.map((seg, idx) => {
      if (!isPlainObject(seg) || typeof seg.text !== "string" || !seg.text.trim()) {
        throw new TypeError(`vct_audio segment #${idx + 1} must be an object with non-empty text`);
      }
      const id =
        typeof seg.id === "string" && seg.id.trim()
          ? seg.id.trim()
          : `seg_${String(idx + 1).padStart(2, "0")}`;
      const title =
        typeof seg.title === "string" && seg.title.trim() ? seg.title.trim() : `Segment ${idx + 1}`;
      const pauseAfterMs =
        seg.pauseAfterMs !== undefined && seg.pauseAfterMs !== null ? seg.pauseAfterMs : fallbackPauseMs(seg.text, idx);
      if (typeof pauseAfterMs !== "number" || !Number.isFinite(pauseAfterMs) || pauseAfterMs < 0 || pauseAfterMs > 30000) {
        throw new TypeError(`vct_audio segment #${idx + 1} pauseAfterMs must be between 0 and 30000`);
      }
      const pronunciationHints = validatePronunciationHints(seg.pronunciationHints, `Segment #${idx + 1}`);
      return {
        index: idx + 1,
        id,
        title,
        text: seg.text.trim(),
        pauseAfterMs: Math.round(pauseAfterMs),
        pronunciationHints,
        stale: false
      };
    });
    return { segments: normalized, scriptDoc: null, fromProjectScript: false };
  }

  if (text !== undefined && text !== null) {
    if (typeof text !== "string" || !text.trim()) {
      throw new TypeError("vct_audio text must be a non-empty string");
    }
    return {
      segments: [
        {
          index: 1,
          id: "seg_01",
          title: "Voiceover",
          text: text.trim(),
          pauseAfterMs: 0,
          pronunciationHints: {},
          stale: false
        }
      ],
      scriptDoc: null,
      fromProjectScript: false
    };
  }

  const scriptDoc = loadProjectScriptDoc(store, cwd, { seriesId, videoId });
  if (!scriptDoc || !Array.isArray(scriptDoc.segments) || scriptDoc.segments.length === 0) {
    throw new Error(
      "No script found for voiceover synthesis. Save a script with vct_script({ action: 'save', segments: [...] }) or pass inline text/segments."
    );
  }
  const normalized = scriptDoc.segments.map((seg, idx) => ({
    ...seg,
    index: idx + 1,
    id: seg.id || `seg_${String(idx + 1).padStart(2, "0")}`,
    title: seg.title || `Segment ${idx + 1}`,
    pauseAfterMs: seg.pauseAfterMs ?? fallbackPauseMs(seg.text, idx),
    pronunciationHints: seg.pronunciationHints || {}
  }));
  return { segments: normalized, scriptDoc, fromProjectScript: true };
}

export function computeFileSha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

export function computeCacheHash(seg, voice, effectiveRef = null) {
  const hints = validatePronunciationHints(seg.pronunciationHints, `Segment ${seg.id}`);
  const sortedHints = Object.fromEntries(Object.entries(hints).sort(([a], [b]) => a.localeCompare(b)));
  const refAudioHash = effectiveRef ? (effectiveRef.referenceAudioHash ?? null) : (voice.referenceAudioHash ?? null);
  const refText = effectiveRef ? (effectiveRef.referenceText ?? null) : (voice.referenceText ?? null);
  const engineId = effectiveRef?.engineId ?? voice?.engineId ?? null;
  return crypto
    .createHash("sha256")
    .update(
      JSON.stringify({
        engineId,
        text: seg.text.trim(),
        pronunciationHints: sortedHints,
        quantization: voice.quantization,
        backend: voice.backend,
        speed: voice.speed,
        referenceAudioHash: refAudioHash,
        referenceText: refText
      })
    )
    .digest("hex");
}

export function resolveTargetSegmentIndex(segments, { segmentId = null, index = null } = {}) {
  if (segmentId !== null && segmentId !== undefined) {
    if (typeof segmentId !== "string" || !segmentId.trim()) {
      throw new TypeError("vct_audio synthesize_segment segmentId must be a non-empty string");
    }
    const idx = segments.findIndex((s) => s.id === segmentId.trim());
    if (idx === -1) {
      throw new Error(`Voiceover segment "${segmentId.trim()}" not found`);
    }
    return idx;
  }
  if (index !== null && index !== undefined) {
    if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 1 || index > segments.length) {
      throw new TypeError(`vct_audio synthesize_segment index must be between 1 and ${segments.length}`);
    }
    return index - 1;
  }
  throw new TypeError("vct_audio action='synthesize_segment' requires segmentId or 1-based index");
}

export function readExistingManifest(manifestPath) {
  if (!fs.existsSync(manifestPath)) return null;
  return readJsonObjectStrict(manifestPath, "voiceover manifest");
}

export function clearSynthesizedStaleFlags({ store, cwd, scriptDoc, synthesizedIds, seriesId = null, videoId = null }) {
  const nextSegments = scriptDoc.segments.map((seg) =>
    synthesizedIds.has(seg.id) ? markSegmentStale(seg, { stale: false }) : { ...seg }
  );
  const timeline = recalculateScriptTimeline(nextSegments, { targetWpm: scriptDoc.targetWpm ?? 150 });
  const updatedDoc = {
    ...scriptDoc,
    segmentCount: timeline.segments.length,
    totalWordCount: timeline.totalWordCount,
    totalDurationSec: timeline.totalDurationSec,
    updatedAt: new Date().toISOString(),
    segments: timeline.segments
  };
  if (store && typeof store.setProjectScript === "function") {
    store.setProjectScript(cwd, updatedDoc, { writeFiles: true, seriesId, videoId });
    return;
  }
  const videoPaths = resolveActiveVideoPaths(cwd, { seriesId, videoId });
  fs.mkdirSync(videoPaths.videoDir, { recursive: true });
  writeFileAtomic(videoPaths.scriptPath, JSON.stringify(updatedDoc, null, 2) + "\n");
}

export async function runWhisperAlignment({
  masterWavPath, voiceoverDir, cwd, config, language = "", initialPrompt = "", vadFilter = false,
  segments = null, manifestSegments = null, totalDurationSec = null, pronunciationDictionary = null,
  whisperBackend = undefined, pythonRunner, binaryRunner, pythonResolver,
  whisperCppRunner = runWhisperCppTranscribe, whisperCppPerSegmentRunner = runWhisperCppPerSegment,
  whisperCppBinaryFinder = findWhisperCppBinary, whisperCppModelFinder = findWhisperCppModel,
  whisperModelResolver = resolveEffectiveWhisperModel
}) {
  const whisperOutDir = path.join(path.resolve(voiceoverDir), "transcripts");
  const hasCanonicalSegments = Array.isArray(segments) && segments.length > 0;
  const effectivePrompt = typeof initialPrompt === "string" && initialPrompt.trim()
    ? initialPrompt.trim()
    : (hasCanonicalSegments ? buildWhisperInitialPrompt(segments, { maxChars: 1200 }) : "");
  const requestedBackend = normalizeWhisperBackend(whisperBackend ?? config?.whisperBackend ?? "auto");
  const requestedWhisperModel = String(config?.whisperModel ?? "base").trim().toLowerCase();
  const cppBin = requestedBackend === "faster-whisper" ? null : whisperCppBinaryFinder({ config });
  let whisperModel = await whisperModelResolver(config?.whisperModel ?? "base", {
    whisperBackend: requestedBackend,
    whisperCppAvailable: Boolean(cppBin)
  });
  let cppModel = cppBin ? whisperCppModelFinder(whisperModel, { config }) : null;
  if (requestedBackend === "auto" && cppBin && !cppModel && requestedWhisperModel === "auto") {
    const tierOrder = ["large-v3", "turbo", "medium", "small", "base", "tiny"];
    const startIdx = tierOrder.indexOf(String(whisperModel).trim().toLowerCase());
    for (const candidate of startIdx >= 0 ? tierOrder.slice(startIdx + 1) : []) {
      const found = whisperCppModelFinder(candidate, { config });
      if (found) {
        cppModel = found;
        whisperModel = candidate;
        break;
      }
    }
  }
  if (requestedBackend === "whisper.cpp" && (!cppBin || !cppModel)) {
    throw new Error(`whisper.cpp backend requested for model "${whisperModel}", but ${!cppBin ? "binary (whisper-cli)" : `GGML model for "${whisperModel}"`} was not found.`);
  }
  const useWhisperCpp = Boolean(cppBin && cppModel && requestedBackend !== "faster-whisper");
  let srcSrt = path.join(whisperOutDir, "transcript.srt");
  let srcWords = path.join(whisperOutDir, "words.json");
  let chosenBackend = "faster-whisper";
  if (useWhisperCpp) {
    fs.mkdirSync(whisperOutDir, { recursive: true });
    const effectiveLang = (typeof language === "string" && language.trim()) ? language.trim() : "en";
    const hasPerSegWavs = Array.isArray(manifestSegments) && manifestSegments.length > 0 &&
      manifestSegments.every((s) => s?.audioPath && fs.existsSync(s.audioPath) && Number.isFinite(Number(s.startSec)) && Number(s.endSec) > Number(s.startSec));
    const cppRes = hasPerSegWavs
      ? await whisperCppPerSegmentRunner({
        segments: manifestSegments, modelPath: cppModel.path, binaryPath: cppBin.path, libDirs: cppBin.libDirs || [],
        language: effectiveLang, modelName: whisperModel, enableDtw: true, config
      })
      : await whisperCppRunner({
        audioPath: masterWavPath, modelPath: cppModel.path, binaryPath: cppBin.path, libDirs: cppBin.libDirs || [],
        language: effectiveLang, initialPrompt: effectivePrompt, modelName: whisperModel, enableDtw: true,
        outputBasePath: path.join(whisperOutDir, "whisper-cpp"), config
      });
    chosenBackend = `whisper.cpp (${cppRes.backend || "cpu"})`;
    writeFileAtomic(srcWords, JSON.stringify(cppRes, null, 2) + "\n");
    const modeLabel = hasPerSegWavs ? `per-segment-dtw (${manifestSegments.length} segments)` : "single-file-dtw";
    process.stderr.write(`[vct_audio] Whisper alignment backend=${chosenBackend} model=${whisperModel} mode=${modeLabel}\n`);
  } else {
    process.stderr.write(`[vct_audio] Whisper alignment backend=faster-whisper model=${whisperModel}\n`);
    const args = ["--input", masterWavPath, "--out-dir", whisperOutDir, "--model", whisperModel, "--no-detect-silences", "--no-detect-retakes"];
    if (typeof language === "string" && language.trim()) args.push("--language", language.trim());
    if (!vadFilter) args.push("--no-vad");
    if (effectivePrompt) args.push("--initial-prompt", effectivePrompt.slice(0, 1200));
    if (config?.ffprobePath) args.push("--ffprobe-path", config.ffprobePath);
    const whisperRes = await runPythonScriptJson("tools/python/whisper_cut.py", args, { cwd, config, pythonRunner, binaryRunner, pythonResolver });
    srcSrt = whisperRes?.artifacts?.transcriptSrt || srcSrt;
    srcWords = whisperRes?.artifacts?.wordsJson || srcWords;
  }

  const destSrt = path.join(voiceoverDir, "captions.srt");
  const destWords = path.join(voiceoverDir, "words.json");
  let captionsPath = null;
  let wordsPath = null;
  let alignedToScript = false;
  let rawWordCount = 0;
  let alignedWordCount = 0;
  let changedTokenCount = 0;

  if (hasCanonicalSegments && srcWords && fs.existsSync(srcWords)) {
    const rawPayload = readJsonObjectStrict(srcWords, "raw Whisper words");
    writeFileAtomic(path.join(voiceoverDir, "words.raw-whisper.json"), JSON.stringify(rawPayload, null, 2) + "\n");
    const reconciled = reconcileWhisperWordsWithSegments({
      whisperWords: rawPayload, segments, manifestSegments,
      totalDurationSec: totalDurationSec ?? rawPayload?.durationSec ?? null, pronunciationDictionary
    });
    const canonicalText = segments.map(resolveCanonicalDisplayText).filter(Boolean).join(" ");
    const captionParity = verifyCanonicalCaptionParity(reconciled.words, canonicalText);
    if (reconciled.rawWordCount > 0 && !captionParity.ok) {
      throw new Error(`Canonical caption parity check failed (${captionParity.parity} < 0.98, expected ${captionParity.expectedCount} words, got ${captionParity.actualCount}).`);
    }
    const wordsPayload = { ...reconciled.wordsPayload, canonicalProjected: true, captionParity };
    writeFileAtomic(destWords, JSON.stringify(wordsPayload, null, 2) + "\n");
    writeFileAtomic(destSrt, reconciled.srt);
    wordsPath = destWords; captionsPath = destSrt; alignedToScript = true;
    rawWordCount = reconciled.rawWordCount; alignedWordCount = reconciled.alignedWordCount; changedTokenCount = reconciled.changedTokenCount;
  } else {
    if (srcSrt && fs.existsSync(srcSrt)) {
      fs.copyFileSync(srcSrt, destSrt);
      captionsPath = destSrt;
    }
    if (srcWords && fs.existsSync(srcWords)) {
      fs.copyFileSync(srcWords, destWords);
      wordsPath = destWords;
    }
  }
  return {
    captionsPath,
    wordsPath,
    rawCaptionsPath: srcSrt && fs.existsSync(srcSrt) ? srcSrt : null,
    rawWordsPath: srcWords && fs.existsSync(srcWords) ? srcWords : null,
    alignedToScript,
    rawWordCount,
    alignedWordCount,
    changedTokenCount,
    backend: chosenBackend,
    model: whisperModel
  };
}

export function syncStoryboardDurations({ store, cwd, sessionId, manifestSegments, startMs, seriesId = null, videoId = null }) {
  const storyboardPath = resolveActiveVideoPaths(cwd, { seriesId, videoId }).storyboardPath;
  if (!fs.existsSync(storyboardPath)) {
    return { storyboardSynced: false, updatedShotCount: 0 };
  }
  const sb = readJsonObjectStrict(storyboardPath, "storyboard");
  if (!Array.isArray(sb.shots) || sb.shots.length === 0) {
    return { storyboardSynced: false, updatedShotCount: 0 };
  }

  const durBySegId = new Map();
  for (let i = 0; i < manifestSegments.length; i += 1) {
    const seg = manifestSegments[i];
    if (seg.id && typeof seg.durationSec === "number" && Number.isFinite(seg.durationSec) && seg.durationSec > 0) {
      const pauseSec =
        i < manifestSegments.length - 1 &&
        typeof seg.pauseAfterMs === "number" &&
        Number.isFinite(seg.pauseAfterMs) &&
        seg.pauseAfterMs > 0
          ? seg.pauseAfterMs / 1000
          : 0;
      durBySegId.set(seg.id, Math.max(0.1, round2(seg.durationSec + pauseSec)));
    }
  }

  let updatedShotCount = 0;
  const nextShots = sb.shots.map((shot) => {
    if (shot?.segmentId && durBySegId.has(shot.segmentId)) {
      updatedShotCount += 1;
      return { ...shot, durationSec: durBySegId.get(shot.segmentId) };
    }
    return { ...shot };
  });

  if (updatedShotCount === 0) {
    return { storyboardSynced: false, updatedShotCount: 0 };
  }

  saveStoryboardShots({ store, cwd, sessionId, seriesId, videoId, shots: nextShots, tool: "vct_audio", startMs });
  return { storyboardSynced: true, updatedShotCount };
}
