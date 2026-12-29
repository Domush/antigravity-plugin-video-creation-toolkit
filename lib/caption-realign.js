/**
 * Canonical script-to-Whisper caption reconciliation and SRT generation.
 *
 * Re-projects raw Whisper word timestamps onto authored script tokens via DP
 * alignment (`projectCanonicalTokens`) so `words.json` and `captions.srt`
 * preserve exact spellings, casing, acronyms, numbers, and punctuation while
 * keeping raw Whisper outputs untouched in `voiceover/transcripts/`.
 */
import fs from "node:fs";
import path from "node:path";
import { projectCanonicalTokens, resolveCanonicalDisplayText } from "./caption-projection.js";
import { lstatIfExists, normalizePathForCompare, readJsonFile, writeFileAtomic } from "./fs-safe.js";
import {
  buildPronunciationHints,
  loadPronunciationDictionary,
  mergePronunciationHints
} from "./pronunciation-hints.js";
import { normalizeTimedWords } from "./timeline-resolver.js";

const SENTENCE_END_RE = /[.!?]["')\]]*$/;
const CLAUSE_END_RE = /[,;:—–]$/;

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

function normalizeTextForCompare(raw) {
  return String(raw ?? "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function extractRawWordList(rawInput) {
  if (Array.isArray(rawInput)) {
    return { meta: {}, words: normalizeTimedWords(rawInput) };
  }
  if (!rawInput || typeof rawInput !== "object") {
    throw new TypeError("reconcileWhisperWordsWithSegments requires a Whisper words array or JSON object.");
  }
  const meta = {};
  for (const key of ["engine", "model", "language", "languageProbability", "durationSec"]) {
    if (rawInput[key] !== undefined) meta[key] = rawInput[key];
  }
  return { meta, words: normalizeTimedWords(rawInput) };
}

function validateScriptSegments(segments) {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new TypeError("reconcileWhisperWordsWithSegments requires a non-empty segments array.");
  }
  return segments.map((seg, idx) => {
    const resolvedText = resolveCanonicalDisplayText(seg);
    if (!seg || typeof seg !== "object" || !resolvedText) {
      throw new TypeError(`Script segment #${idx + 1} must be an object with non-empty displayText, narration, or text.`);
    }
    const id = typeof seg.id === "string" && seg.id.trim() ? seg.id.trim() : `seg_${String(idx + 1).padStart(2, "0")}`;
    const hints = seg.pronunciationHints && typeof seg.pronunciationHints === "object" && !Array.isArray(seg.pronunciationHints)
      ? seg.pronunciationHints
      : {};
    return { id, text: resolvedText, pronunciationHints: hints };
  });
}

/**
 * Build a bounded Whisper `initial_prompt` string from authored script segments
 * so first-pass ASR recognizes proper nouns, acronyms, and brand casing.
 */
export function buildWhisperInitialPrompt(segments, { maxChars = 1200 } = {}) {
  if (!Array.isArray(segments) || segments.length === 0) return "";
  const limit = Number.isFinite(Number(maxChars)) && Number(maxChars) > 0 ? Math.floor(Number(maxChars)) : 1200;
  const joined = segments
    .map((seg) => resolveCanonicalDisplayText(seg))
    .map((text) => text.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .join(" ");
  if (joined.length <= limit) return joined;
  const sliced = joined.slice(0, limit);
  const lastSpace = sliced.lastIndexOf(" ");
  return lastSpace > limit * 0.6 ? sliced.slice(0, lastSpace) : sliced;
}

/**
 * Format a timestamp in seconds as SRT `HH:MM:SS,mmm`.
 */
export function formatSrtTimestamp(seconds) {
  const safeSec = Number.isFinite(Number(seconds)) ? Math.max(0, Number(seconds)) : 0;
  const totalMs = Math.round(safeSec * 1000);
  const hrs = Math.floor(totalMs / 3_600_000);
  const mins = Math.floor((totalMs % 3_600_000) / 60_000);
  const secs = Math.floor((totalMs % 60_000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

/**
 * Build readable SRT cue objects from aligned word entries, honoring segment
 * boundaries, sentence endings, clause breaks, pause gaps, and word/char caps.
 */
export function buildCaptionCuesFromWords(
  words,
  { maxWordsPerCue = 14, maxCharsPerCue = 76, pauseBreakSec = 0.55 } = {}
) {
  const list = Array.isArray(words) ? words : [];
  const cues = [];
  let bucket = [];
  let bucketChars = 0;

  const flush = () => {
    if (bucket.length === 0) return;
    const text = bucket.map((w) => String(w.word ?? w.text ?? "").trim()).filter(Boolean).join(" ");
    if (!text) {
      bucket = [];
      bucketChars = 0;
      return;
    }
    const startSec = round3(bucket[0].startSec ?? bucket[0].start ?? 0);
    const endSec = round3(Math.max(startSec + 0.05, bucket[bucket.length - 1].endSec ?? bucket[bucket.length - 1].end ?? startSec + 0.05));
    cues.push({
      id: cues.length + 1,
      ...(bucket[0].segmentId ? { segmentId: bucket[0].segmentId } : {}),
      startSec,
      endSec,
      text
    });
    bucket = [];
    bucketChars = 0;
  };

  for (const w of list) {
    const token = String(w?.word ?? w?.text ?? "").trim();
    if (!token) continue;
    if (bucket.length > 0) {
      const prev = bucket[bucket.length - 1];
      const prevText = String(prev.word ?? prev.text ?? "").trim();
      const prevEnd = Number(prev.endSec ?? prev.end ?? 0);
      const currStart = Number(w.startSec ?? w.start ?? prevEnd);
      const gap = currStart - prevEnd;
      const segChanged = Boolean(prev.segmentId && w.segmentId && prev.segmentId !== w.segmentId);
      const sentenceEnd = SENTENCE_END_RE.test(prevText);
      const clauseSplit = bucket.length >= 6 && bucketChars >= 36 && CLAUSE_END_RE.test(prevText);
      const tooLong = bucket.length >= maxWordsPerCue || bucketChars + 1 + token.length > maxCharsPerCue;
      if (segChanged || sentenceEnd || gap >= pauseBreakSec || clauseSplit || tooLong) {
        flush();
      }
    }
    bucket.push(w);
    bucketChars += token.length + (bucket.length > 1 ? 1 : 0);
  }
  flush();
  for (let i = 0; i < cues.length - 1; i += 1) {
    if (cues[i].endSec > cues[i + 1].startSec) {
      cues[i].endSec = round3(Math.max(cues[i].startSec, cues[i + 1].startSec));
    }
  }
  return cues;
}

function formatCuesAsSrt(cues) {
  if (!Array.isArray(cues) || cues.length === 0) return "";
  return cues
    .map((cue) => `${cue.id}\n${formatSrtTimestamp(cue.startSec)} --> ${formatSrtTimestamp(cue.endSec)}\n${cue.text}\n`)
    .join("\n");
}

/**
 * Render aligned word entries into standard SRT subtitle text.
 */
export function buildSrtFromWords(words, options = {}) {
  return formatCuesAsSrt(buildCaptionCuesFromWords(words, options));
}

function buildEffectiveHintsForSegment(seg, baseDict) {
  const autoHints = buildPronunciationHints(seg.text, baseDict);
  return mergePronunciationHints(baseDict, autoHints, seg.pronunciationHints);
}

function resolveSegmentWindows(segments, manifestSegments, fallbackEndSec) {
  if (!Array.isArray(manifestSegments) || manifestSegments.length === 0) return null;
  const byId = new Map();
  for (const m of manifestSegments) {
    if (
      m &&
      typeof m.id === "string" &&
      typeof m.startSec === "number" &&
      Number.isFinite(m.startSec) &&
      typeof m.endSec === "number" &&
      Number.isFinite(m.endSec)
    ) {
      byId.set(m.id, m);
    }
  }
  if (!segments.every((seg) => byId.has(seg.id))) return null;

  const windows = [];
  let prevEnd = 0;
  for (let i = 0; i < segments.length; i += 1) {
    const m = byId.get(segments[i].id);
    const nextM = i + 1 < segments.length ? byId.get(segments[i + 1].id) : null;
    const startSec = i === 0 ? 0 : prevEnd;
    const rawEnd = nextM
      ? (Number(m.endSec) + Number(nextM.startSec)) / 2
      : Math.max(Number(m.endSec), fallbackEndSec);
    const endSec = round3(Math.max(startSec + 0.1, rawEnd));
    windows.push({
      startSec,
      endSec,
      segEndRaw: Number(m.endSec),
      nextStartRaw: nextM ? Number(nextM.startSec) : null
    });
    prevEnd = endSec;
  }
  return windows;
}

function bucketWhisperWordsByWindow(rawWords, segments, windows) {
  const buckets = segments.map(() => []);
  for (const w of rawWords) {
    const mid = (w.startSec + w.endSec) / 2;
    let targetIdx = segments.length - 1;
    for (let i = 0; i < windows.length; i += 1) {
      const low = i === 0 ? -Infinity : windows[i].startSec;
      const high = i === windows.length - 1 ? Infinity : windows[i].endSec;
      if (mid >= low && mid < high) {
        targetIdx = i;
        break;
      }
    }
    buckets[targetIdx].push(w);
  }

  // Pull boundary-straddling opening words into the next segment when Whisper bridges a pause.
  for (let i = 0; i < segments.length - 1; i += 1) {
    const currList = buckets[i];
    const nextFirst = normalizeTextForCompare(segments[i + 1].text.split(/\s+/)[0]);
    const segEndRaw = windows[i].segEndRaw;
    const nextStartRaw = windows[i].nextStartRaw;
    if (currList.length > 1 && nextFirst && nextStartRaw !== null) {
      const lastW = currList[currList.length - 1];
      if (lastW.endSec > segEndRaw && normalizeTextForCompare(lastW.word) === nextFirst) {
        currList.pop();
        const shiftedStart = round3(Math.max(nextStartRaw, lastW.startSec));
        const shiftedEnd = round3(Math.max(shiftedStart + 0.03, lastW.endSec));
        buckets[i + 1].unshift({ ...lastW, startSec: shiftedStart, endSec: shiftedEnd });
      }
    }
  }
  return buckets;
}

function countTokenDifferences(rawWords, alignedWords) {
  let a = rawWords.map((w) => String(w.word ?? "").trim());
  let b = alignedWords.map((w) => String(w.word ?? "").trim());
  if (a.length === b.length) {
    let diffs = 0;
    for (let i = 0; i < a.length; i += 1) {
      if (a[i] !== b[i]) diffs += 1;
    }
    return diffs;
  }
  if (b.length > a.length) {
    const tmp = a;
    a = b;
    b = tmp;
  }
  const n = a.length;
  const m = b.length;
  const prev = new Uint32Array(m + 1);
  const curr = new Uint32Array(m + 1);
  for (let j = 0; j <= m; j += 1) prev[j] = j;
  for (let i = 1; i <= n; i += 1) {
    curr[0] = i;
    const tokA = a[i - 1];
    for (let j = 1; j <= m; j += 1) {
      const cost = tokA === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev.set(curr);
  }
  return prev[m];
}

/**
 * Reconcile raw Whisper word timestamps onto canonical authored script segments.
 * Returns aligned `words.json` payload, SRT cue text, and change telemetry.
 */
export function reconcileWhisperWordsWithSegments({
  whisperWords,
  segments,
  manifestSegments = null,
  totalDurationSec = null,
  pronunciationDictionary = null
}) {
  const { meta, words: rawWords } = extractRawWordList(whisperWords);
  const cleanSegments = validateScriptSegments(segments);
  const baseDict = pronunciationDictionary && typeof pronunciationDictionary === "object"
    ? pronunciationDictionary
    : loadPronunciationDictionary();

  const lastWhisperEnd = rawWords.length > 0 ? rawWords[rawWords.length - 1].endSec : 0;
  const safeDuration = round3(Math.max(Number(totalDurationSec) || 0, Number(meta.durationSec) || 0, lastWhisperEnd, 0.1));
  const windows = resolveSegmentWindows(cleanSegments, manifestSegments, safeDuration);

  const alignedWords = [];
  if (windows) {
    const buckets = bucketWhisperWordsByWindow(rawWords, cleanSegments, windows);
    for (let i = 0; i < cleanSegments.length; i += 1) {
      const seg = cleanSegments[i];
      const hints = buildEffectiveHintsForSegment(seg, baseDict);
      const projected = projectCanonicalTokens(
        seg.text,
        buckets[i],
        windows[i].startSec,
        windows[i].endSec,
        seg.id,
        alignedWords.length,
        { pronunciationHints: hints }
      );
      alignedWords.push(...projected);
    }
  } else {
    const combinedHints = mergePronunciationHints(
      baseDict,
      ...cleanSegments.map((seg) => buildEffectiveHintsForSegment(seg, baseDict))
    );
    const fullText = cleanSegments.map((seg) => seg.text).join(" ");
    const segTokenOwners = [];
    for (const seg of cleanSegments) {
      const count = seg.text.split(/\s+/).filter(Boolean).length;
      for (let k = 0; k < count; k += 1) segTokenOwners.push(seg.id);
    }
    const projected = projectCanonicalTokens(
      fullText,
      rawWords,
      0,
      safeDuration,
      cleanSegments[0].id,
      0,
      { pronunciationHints: combinedHints }
    );
    for (let i = 0; i < projected.length; i += 1) {
      alignedWords.push({ ...projected[i], segmentId: segTokenOwners[i] || cleanSegments[cleanSegments.length - 1].id });
    }
  }

  const cues = buildCaptionCuesFromWords(alignedWords);
  const srt = formatCuesAsSrt(cues);
  const changedTokenCount = countTokenDifferences(rawWords, alignedWords);

  const wordsPayload = {
    ...meta,
    durationSec: safeDuration,
    alignedToScript: true,
    rawWordCount: rawWords.length,
    alignedWordCount: alignedWords.length,
    changedTokenCount,
    words: alignedWords,
    segments: cues
  };

  return {
    wordsPayload,
    words: alignedWords,
    segments: cues,
    srt,
    rawWordCount: rawWords.length,
    alignedWordCount: alignedWords.length,
    changedTokenCount
  };
}

function requireOptionalPath(value, name) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`realignVoiceoverCaptions ${name} must be a non-empty path string when provided.`);
  }
  return path.resolve(value.trim());
}

/**
 * Re-align an already-synthesized video's `words.json` and `captions.srt` from
 * `script.json` + raw Whisper timestamps without re-running TTS synthesis.
 */
export function realignVoiceoverCaptions({
  voiceoverDir,
  scriptPath = null,
  scriptDoc = null,
  manifestPath = null,
  rawWordsPath = null,
  outWordsPath = null,
  outSrtPath = null,
  pronunciationDictionary = null
}) {
  if (typeof voiceoverDir !== "string" || !voiceoverDir.trim()) {
    throw new TypeError("realignVoiceoverCaptions requires a non-empty voiceoverDir path.");
  }
  const absVoDir = path.resolve(voiceoverDir.trim());
  const voStat = lstatIfExists(absVoDir);
  if (!voStat) {
    throw new Error(`Voiceover directory not found: ${absVoDir}`);
  }
  if (voStat.isSymbolicLink()) {
    throw new Error(`Voiceover directory must not be a symlink or junction: ${absVoDir}`);
  }
  if (!voStat.isDirectory()) {
    throw new Error(`Voiceover path is not a directory: ${absVoDir}`);
  }

  const explicitScriptPath = requireOptionalPath(scriptPath, "scriptPath");
  const explicitManifestPath = requireOptionalPath(manifestPath, "manifestPath");
  const explicitRawWordsPath = requireOptionalPath(rawWordsPath, "rawWordsPath");
  const explicitOutWordsPath = requireOptionalPath(outWordsPath, "outWordsPath");
  const explicitOutSrtPath = requireOptionalPath(outSrtPath, "outSrtPath");

  const resolvedScript = scriptDoc
    || readJsonFile(explicitScriptPath || path.join(path.dirname(absVoDir), "script.json"), "script");
  const segments = validateScriptSegments(resolvedScript?.segments);

  const transcriptsDir = path.join(absVoDir, "transcripts");
  const defaultTranscriptWords = path.join(transcriptsDir, "words.json");
  const defaultTopWords = path.join(absVoDir, "words.json");
  let chosenRawWordsPath = null;
  let fellBackToTopWords = false;
  if (explicitRawWordsPath) {
    if (!fs.existsSync(explicitRawWordsPath)) {
      throw new Error(`Raw Whisper words file not found: ${explicitRawWordsPath}`);
    }
    chosenRawWordsPath = explicitRawWordsPath;
  } else if (fs.existsSync(defaultTranscriptWords)) {
    chosenRawWordsPath = defaultTranscriptWords;
  } else if (fs.existsSync(defaultTopWords)) {
    chosenRawWordsPath = defaultTopWords;
    fellBackToTopWords = true;
  } else {
    throw new Error(
      `No Whisper words.json found in "${defaultTranscriptWords}" or "${defaultTopWords}". Run Whisper transcription first.`
    );
  }

  const targetWordsPath = explicitOutWordsPath || defaultTopWords;
  const targetSrtPath = explicitOutSrtPath || path.join(absVoDir, "captions.srt");
  const rawNorm = normalizePathForCompare(chosenRawWordsPath);
  const transcriptsPrefix = `${normalizePathForCompare(transcriptsDir)}${path.sep}`;
  const targetWordsNorm = normalizePathForCompare(targetWordsPath);
  const targetSrtNorm = normalizePathForCompare(targetSrtPath);
  if (targetWordsNorm.startsWith(transcriptsPrefix) || targetSrtNorm.startsWith(transcriptsPrefix)) {
    throw new Error(
      `Refusing to overwrite raw Whisper transcripts inside "${transcriptsDir}". Choose output paths outside transcripts/.`
    );
  }
  if (targetSrtNorm === rawNorm || (!fellBackToTopWords && targetWordsNorm === rawNorm)) {
    throw new Error(
      `Refusing to overwrite raw Whisper words source "${chosenRawWordsPath}". Choose a different outWordsPath/outSrtPath.`
    );
  }

  const rawPayload = readJsonFile(chosenRawWordsPath, "raw Whisper words");
  const manifest = explicitManifestPath
    ? readJsonFile(explicitManifestPath, "voiceover manifest")
    : (fs.existsSync(path.join(absVoDir, "manifest.json"))
        ? readJsonFile(path.join(absVoDir, "manifest.json"), "voiceover manifest")
        : null);

  if (fellBackToTopWords && targetWordsNorm === rawNorm && rawPayload?.alignedToScript !== true) {
    fs.mkdirSync(transcriptsDir, { recursive: true });
    writeFileAtomic(defaultTranscriptWords, JSON.stringify(rawPayload, null, 2) + "\n");
    chosenRawWordsPath = defaultTranscriptWords;
  }

  const reconciled = reconcileWhisperWordsWithSegments({
    whisperWords: rawPayload,
    segments,
    manifestSegments: manifest?.segments || null,
    totalDurationSec: manifest?.totalDurationSec ?? rawPayload?.durationSec ?? null,
    pronunciationDictionary
  });

  writeFileAtomic(targetWordsPath, JSON.stringify(reconciled.wordsPayload, null, 2) + "\n");
  writeFileAtomic(targetSrtPath, reconciled.srt);

  return {
    ok: true,
    voiceoverDir: absVoDir,
    rawWordsPath: chosenRawWordsPath,
    wordsPath: targetWordsPath,
    captionsPath: targetSrtPath,
    segmentCount: segments.length,
    rawWordCount: reconciled.rawWordCount,
    alignedWordCount: reconciled.alignedWordCount,
    changedTokenCount: reconciled.changedTokenCount
  };
}
