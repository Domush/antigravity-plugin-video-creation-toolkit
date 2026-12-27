import { buildProjectedCaptionGroups, projectCanonicalTokens } from "./caption-projection.js";

export { buildProjectedCaptionGroups, projectCanonicalTokens };

function round3(n) {
  return Math.round(n * 1000) / 1000;
}

function normalizeToken(word) {
  return String(word || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Normalize Whisper word payloads from either { startSec, endSec } or { start, end }.
 */
export function normalizeTimedWords(rawWords) {
  const list = Array.isArray(rawWords)
    ? rawWords
    : Array.isArray(rawWords?.words)
      ? rawWords.words
      : Array.isArray(rawWords?.segments)
        ? rawWords.segments.flatMap((s) => (Array.isArray(s.words) ? s.words : []))
        : [];

  const normalized = [];
  for (const w of list) {
    const text = String(w?.word ?? w?.text ?? "").trim();
    if (!text) continue;
    const rawStart = w?.startSec ?? w?.start;
    const rawEnd = w?.endSec ?? w?.end;
    const startSec = Number.isFinite(Number(rawStart)) ? round3(Number(rawStart)) : null;
    const endSec = Number.isFinite(Number(rawEnd)) ? round3(Number(rawEnd)) : null;
    normalized.push({
      word: text,
      startSec,
      endSec,
      confidence: Number.isFinite(Number(w?.confidence ?? w?.probability))
        ? round3(Number(w.confidence ?? w.probability))
        : 1
    });
  }

  // Fill any missing edge timestamps via linear interpolation across neighbors.
  for (let i = 0; i < normalized.length; i += 1) {
    if (normalized[i].startSec !== null && normalized[i].endSec !== null) continue;
    const prevEnd = i > 0 && normalized[i - 1].endSec !== null ? normalized[i - 1].endSec : 0;
    let nextStart = prevEnd + 0.2;
    for (let j = i + 1; j < normalized.length; j += 1) {
      if (normalized[j].startSec !== null) {
        nextStart = normalized[j].startSec;
        break;
      }
    }
    const startSec = normalized[i].startSec ?? round3(prevEnd);
    const endSec = normalized[i].endSec ?? round3(Math.max(startSec + 0.05, nextStart));
    normalized[i].startSec = startSec;
    normalized[i].endSec = endSec;
  }

  return normalized;
}

/**
 * Reconcile Whisper word timings back to display script tokens within a segment window,
 * preserving exact technical spelling (e.g. "SQLite FTS5", "v2.1.0", "SHA-256") for captions.
 */
export function alignDisplayWords(displayText, segmentWords, segStartSec, segEndSec) {
  const displayTokens = String(displayText || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (displayTokens.length === 0) return [];

  const cleanSegWords = Array.isArray(segmentWords) ? segmentWords : [];
  if (cleanSegWords.length === 0) {
    const span = Math.max(0.1, segEndSec - segStartSec);
    const step = span / displayTokens.length;
    return displayTokens.map((word, i) => ({
      word,
      startSec: round3(segStartSec + i * step),
      endSec: round3(segStartSec + (i + 1) * step)
    }));
  }

  if (displayTokens.length === cleanSegWords.length) {
    return displayTokens.map((word, i) => ({
      word,
      startSec: cleanSegWords[i].startSec,
      endSec: cleanSegWords[i].endSec
    }));
  }

  // Anchor matching normalized tokens monotonically, then distribute unmatched spans proportionally.
  const anchors = [];
  let cursor = 0;
  for (let i = 0; i < displayTokens.length; i += 1) {
    const target = normalizeToken(displayTokens[i]);
    if (!target) continue;
    const searchLimit = Math.min(cleanSegWords.length, cursor + 6);
    for (let j = cursor; j < searchLimit; j += 1) {
      if (normalizeToken(cleanSegWords[j].word) === target) {
        anchors.push({ displayIdx: i, whisperIdx: j });
        cursor = j + 1;
        break;
      }
    }
  }

  const out = new Array(displayTokens.length);
  const segmentsToFill = [];
  let prevD = -1;
  let prevTime = segStartSec;

  for (const a of anchors) {
    const w = cleanSegWords[a.whisperIdx];
    out[a.displayIdx] = { word: displayTokens[a.displayIdx], startSec: w.startSec, endSec: w.endSec };
    if (a.displayIdx > prevD + 1) {
      segmentsToFill.push({ from: prevD + 1, to: a.displayIdx - 1, startSec: prevTime, endSec: w.startSec });
    }
    prevD = a.displayIdx;
    prevTime = w.endSec;
  }
  if (prevD < displayTokens.length - 1) {
    segmentsToFill.push({ from: prevD + 1, to: displayTokens.length - 1, startSec: prevTime, endSec: segEndSec });
  }

  for (const gap of segmentsToFill) {
    const count = gap.to - gap.from + 1;
    const span = Math.max(0.05, gap.endSec - gap.startSec);
    const step = span / count;
    for (let k = 0; k < count; k += 1) {
      out[gap.from + k] = {
        word: displayTokens[gap.from + k],
        startSec: round3(gap.startSec + k * step),
        endSec: round3(gap.startSec + (k + 1) * step)
      };
    }
  }

  return out;
}

/**
 * Group timed words into compact 2-4 word display chunks with highlight flags.
 */
export function buildCaptionChunks(words, { maxWordsPerGroup = 3, highlightWords = [] } = {}) {
  const cleanMax = Math.max(1, Math.min(8, Number(maxWordsPerGroup) || 3));
  const highlightSet = new Set(
    (Array.isArray(highlightWords) ? highlightWords : []).map(normalizeToken).filter(Boolean)
  );
  const chunks = [];
  for (let i = 0; i < words.length; i += cleanMax) {
    const slice = words.slice(i, i + cleanMax);
    if (slice.length === 0) continue;
    chunks.push({
      startSec: slice[0].startSec,
      endSec: slice[slice.length - 1].endSec,
      text: slice.map((w) => w.word).join(" "),
      words: slice.map((w) => ({
        ...w,
        highlight: highlightSet.has(normalizeToken(w.word))
      }))
    });
  }
  return chunks;
}

/**
 * Resolve cue triggers ({ offsetSec } or { onWord }) against a shot's concrete timing and words.
 */
function resolveShotCues(rawCues, { startSec, endSec, words, fps }) {
  if (!Array.isArray(rawCues) || rawCues.length === 0) return [];
  const duration = Math.max(0.1, endSec - startSec);
  return rawCues.map((cue) => {
    let atSec = null;
    if (typeof cue?.onWord === "string" && cue.onWord.trim()) {
      const target = normalizeToken(cue.onWord);
      const hit = words.find((w) => normalizeToken(w.word) === target || normalizeToken(w.word).includes(target));
      if (hit) {
        atSec = round3(hit.startSec + (Number(cue.wordOffsetSec) || 0));
      }
    }
    if (atSec === null && Number.isFinite(Number(cue?.offsetSec))) {
      atSec = round3(startSec + Math.max(0, Number(cue.offsetSec)));
    }
    if (atSec === null && Number.isFinite(Number(cue?.atSec))) {
      atSec = round3(Math.max(startSec, Math.min(endSec, Number(cue.atSec))));
    }
    if (atSec === null) {
      atSec = round3(startSec + duration * 0.35);
    }
    return {
      ...cue,
      atSec,
      frame: Math.max(0, Math.round(atSec * fps))
    };
  });
}

/**
 * Build a resolved timeline from flexible inputs: storyboard shots/scenes, voiceover manifest,
 * script segments, and Whisper word timestamps. Preserves custom shot fields without stripping them.
 */
export function resolveTimeline({
  storyboard = null,
  script = null,
  voiceoverManifest = null,
  wordsData = null,
  fps = 30,
  tailPadSec = 0.25,
  maxWordsPerCaption = 3,
  useDpAlignment = false
} = {}) {
  const cleanFps = Number.isFinite(Number(fps)) && Number(fps) > 0 ? Number(fps) : 30;
  const rawShots = Array.isArray(storyboard?.shots)
    ? storyboard.shots
    : Array.isArray(storyboard?.scenes)
      ? storyboard.scenes
      : Array.isArray(script?.segments)
        ? script.segments
        : [];

  if (rawShots.length === 0) {
    throw new TypeError("resolveTimeline requires storyboard.shots, storyboard.scenes, or script.segments");
  }

  const manifestById = new Map();
  for (const entry of Array.isArray(voiceoverManifest?.segments) ? voiceoverManifest.segments : []) {
    const key = entry?.segmentId || entry?.id;
    if (key) manifestById.set(String(key), entry);
  }

  const scriptById = new Map();
  for (const seg of Array.isArray(script?.segments) ? script.segments : []) {
    if (seg?.id) scriptById.set(String(seg.id), seg);
  }

  const allWhisperWords = normalizeTimedWords(wordsData);
  const resolvedShots = [];
  const allDisplayWords = [];
  const allResolvedCues = [];
  let cursor = 0;

  for (let i = 0; i < rawShots.length; i += 1) {
    const shot = rawShots[i];
    const isLast = i === rawShots.length - 1;
    const segId = String(shot.segmentId || shot.id || `seg_${String(i + 1).padStart(2, "0")}`);
    const mEntry = manifestById.get(segId) || null;
    const sEntry = scriptById.get(segId) || null;

    let speechDur = null;
    let pauseSec = 0;
    if (mEntry && Number.isFinite(Number(mEntry.durationSec)) && Number(mEntry.durationSec) > 0) {
      speechDur = Number(mEntry.durationSec);
      const rawPauseMs = mEntry.pauseAfterMs ?? sEntry?.pauseAfterMs ?? shot.pauseAfterMs ?? 0;
      pauseSec = !isLast && Number.isFinite(Number(rawPauseMs)) && Number(rawPauseMs) > 0 ? Number(rawPauseMs) / 1000 : 0;
    } else if (Number.isFinite(Number(shot.durationSec)) && Number(shot.durationSec) > 0) {
      speechDur = Number(shot.durationSec);
    } else if (Number.isFinite(Number(shot.endSec)) && Number.isFinite(Number(shot.startSec)) && Number(shot.endSec) > Number(shot.startSec)) {
      speechDur = Number(shot.endSec) - Number(shot.startSec);
    } else {
      speechDur = Number(sEntry?.estimatedDurationSec) || 3;
    }

    const startSec = round3(cursor);
    const speechEndSec = round3(startSec + speechDur);
    const extraTail = isLast && Number.isFinite(Number(tailPadSec)) && Number(tailPadSec) > 0 ? Number(tailPadSec) : 0;
    const endSec = round3(speechEndSec + pauseSec + extraTail);
    cursor = endSec;

    const displayText = String(shot.narration ?? shot.text ?? sEntry?.text ?? "").trim();
    const sliceWords = allWhisperWords.filter(
      (w) => w.startSec >= startSec - 0.08 && w.startSec < speechEndSec + 0.08
    );
    const alignedWords = displayText
      ? (useDpAlignment
          ? projectCanonicalTokens(displayText, sliceWords, startSec, speechEndSec, segId, allDisplayWords.length)
          : alignDisplayWords(displayText, sliceWords, startSec, speechEndSec))
      : sliceWords;
    allDisplayWords.push(...alignedWords);

    const rawCues = Array.isArray(shot.cues)
      ? shot.cues
      : Array.isArray(shot.sfxCues)
        ? shot.sfxCues
        : [];
    const resolvedCues = resolveShotCues(rawCues, { startSec, endSec, words: alignedWords, fps: cleanFps });
    allResolvedCues.push(...resolvedCues);

    const captionChunks = buildCaptionChunks(alignedWords, {
      maxWordsPerGroup: maxWordsPerCaption,
      highlightWords: shot.highlightWords || []
    });

    resolvedShots.push({
      ...shot,
      id: segId,
      segmentId: segId,
      startSec,
      speechEndSec,
      endSec,
      durationSec: round3(endSec - startSec),
      startFrame: Math.round(startSec * cleanFps),
      endFrame: Math.round(endSec * cleanFps),
      words: alignedWords,
      captions: captionChunks,
      cues: resolvedCues
    });
  }

  const totalDurationSec = round3(cursor);
  return {
    version: 1,
    fps: cleanFps,
    totalDurationSec,
    totalFrames: Math.max(1, Math.round(totalDurationSec * cleanFps)),
    shotCount: resolvedShots.length,
    shots: resolvedShots,
    words: allDisplayWords,
    cues: allResolvedCues
  };
}
