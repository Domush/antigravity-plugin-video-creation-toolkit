import crypto from "node:crypto";
import {
  AUDIENCE_PROFILES,
  DEFAULT_TARGET_AUDIENCE,
  getAudienceProfile,
  normalizeLanguageCode,
  normalizeTargetAudience,
  segmentWords
} from "./script-linter.js";

const MIN_TARGET_WPM = 60;
const MAX_TARGET_WPM = 300;
const MAX_PAUSE_MS = 30000;

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function round2(num) {
  return Math.round(num * 100) / 100;
}

/**
 * Validate spoken words-per-minute target within realistic bounds [60, 300].
 */
export function validateTargetWpm(wpm = 150) {
  if (typeof wpm !== "number" || !Number.isFinite(wpm) || wpm < MIN_TARGET_WPM || wpm > MAX_TARGET_WPM) {
    throw new TypeError(`targetWpm must be a finite number between ${MIN_TARGET_WPM} and ${MAX_TARGET_WPM}`);
  }
  return Math.round(wpm * 100) / 100;
}

/**
 * Validate optional pronunciation hints map ({ term: phoneticHint }).
 */
export function validatePronunciationHints(hints, context = "segment") {
  if (hints === undefined || hints === null) {
    return {};
  }
  if (!isPlainObject(hints)) {
    throw new TypeError(`${context} pronunciationHints must be a plain object mapping term -> pronunciation`);
  }
  const normalized = {};
  for (const [term, replacement] of Object.entries(hints)) {
    if (typeof term !== "string" || !term.trim()) {
      throw new TypeError(`${context} pronunciationHints keys must be non-empty strings`);
    }
    if (typeof replacement !== "string" || !replacement.trim()) {
      throw new TypeError(`${context} pronunciationHints["${term}"] must be a non-empty string`);
    }
    normalized[term.trim()] = replacement.trim();
  }
  return normalized;
}

/**
 * Compute deterministic SHA-256 hash of a segment's spoken text and pronunciation hints.
 */
export function computeSegmentTextHash(segment) {
  if (!isPlainObject(segment) || typeof segment.text !== "string" || !segment.text.trim()) {
    throw new TypeError("computeSegmentTextHash requires a segment object with non-empty text");
  }
  const hints = validatePronunciationHints(segment.pronunciationHints, "computeSegmentTextHash");
  const sortedHints = Object.fromEntries(Object.entries(hints).sort(([a], [b]) => a.localeCompare(b)));
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ text: segment.text.trim(), pronunciationHints: sortedHints }))
    .digest("hex");
}

/**
 * Compute deterministic SHA-256 hash for incremental segment voiceover synthesis caching.
 */
export function computeSegmentHash(segment, voiceConfig = {}) {
  if (!isPlainObject(segment) || typeof segment.text !== "string" || !segment.text.trim()) {
    throw new TypeError("computeSegmentHash requires a segment object with non-empty text");
  }
  const hints = validatePronunciationHints(segment.pronunciationHints, "computeSegmentHash");
  const sortedHints = Object.fromEntries(Object.entries(hints).sort(([a], [b]) => a.localeCompare(b)));
  const payload = {
    text: segment.text.trim(),
    pronunciationHints: sortedHints,
    quantization:
      typeof voiceConfig?.quantization === "string" && voiceConfig.quantization.trim()
        ? voiceConfig.quantization.trim()
        : "auto",
    backend:
      typeof voiceConfig?.backend === "string" && voiceConfig.backend.trim()
        ? voiceConfig.backend.trim()
        : "auto",
    speed: typeof voiceConfig?.speed === "number" && Number.isFinite(voiceConfig.speed) ? voiceConfig.speed : 1.0,
    referenceAudio:
      typeof voiceConfig?.referenceAudio === "string" && voiceConfig.referenceAudio.trim()
        ? voiceConfig.referenceAudio.trim()
        : null,
    referenceText:
      typeof voiceConfig?.referenceText === "string" && voiceConfig.referenceText.trim()
        ? voiceConfig.referenceText.trim()
        : null
  };
  return crypto.createHash("sha256").update(JSON.stringify(payload)).digest("hex");
}

/**
 * Return a copy of a segment with its stale flag explicitly set.
 */
export function markSegmentStale(segment, { stale = true } = {}) {
  if (!isPlainObject(segment)) {
    throw new TypeError("markSegmentStale requires a plain segment object");
  }
  return {
    ...segment,
    stale: Boolean(stale)
  };
}

function estimateSegmentTiming(text, targetWpm, pauseAfterMs, language = null) {
  const words = segmentWords(text, language);
  const wordCount = words.length;
  const speechSec = Math.max(0.5, round2((wordCount / targetWpm) * 60));
  const pauseSec = round2(pauseAfterMs / 1000);
  return {
    wordCount,
    estimatedSpeechSec: speechSec,
    estimatedDurationSec: round2(speechSec + pauseSec)
  };
}

/**
 * Validate and normalize a single script segment.
 */
export function normalizeScriptSegment(
  seg,
  idx,
  { defaultPauseMs = 250, targetWpm = 150, language = null, existingById = null, forceStale = false } = {}
) {
  const label = `Segment #${idx + 1}`;
  if (!isPlainObject(seg)) {
    throw new TypeError(`${label} must be a plain object`);
  }

  let id;
  if (seg.id !== undefined && seg.id !== null) {
    if (typeof seg.id !== "string" || !seg.id.trim()) {
      throw new TypeError(`${label} id must be a non-empty string`);
    }
    id = seg.id.trim();
  } else {
    id = `seg_${String(idx + 1).padStart(2, "0")}`;
  }

  if (typeof seg.title !== "string" || !seg.title.trim()) {
    throw new TypeError(`${label} must include a non-empty title`);
  }
  if (typeof seg.text !== "string" || !seg.text.trim()) {
    throw new TypeError(`${label} must include non-empty spoken text`);
  }

  let visualCue = "";
  if (seg.visualCue !== undefined && seg.visualCue !== null) {
    if (typeof seg.visualCue !== "string") {
      throw new TypeError(`${label} visualCue must be a string`);
    }
    visualCue = seg.visualCue.trim();
  }

  let shotKind = "scene";
  if (seg.shotKind !== undefined && seg.shotKind !== null) {
    if (typeof seg.shotKind !== "string" || !seg.shotKind.trim()) {
      throw new TypeError(`${label} shotKind must be a non-empty string`);
    }
    shotKind = seg.shotKind.trim();
  }

  let pauseAfterMs = defaultPauseMs;
  if (seg.pauseAfterMs !== undefined && seg.pauseAfterMs !== null) {
    if (typeof seg.pauseAfterMs !== "number" || !Number.isFinite(seg.pauseAfterMs) || seg.pauseAfterMs < 0 || seg.pauseAfterMs > MAX_PAUSE_MS) {
      throw new TypeError(`${label} pauseAfterMs must be a finite number between 0 and ${MAX_PAUSE_MS}`);
    }
    pauseAfterMs = Math.round(seg.pauseAfterMs);
  }

  const pronunciationHints = validatePronunciationHints(seg.pronunciationHints, label);
  const cleanText = seg.text.trim();
  const timing = estimateSegmentTiming(cleanText, targetWpm, pauseAfterMs, language);
  const textHash = computeSegmentTextHash({ text: cleanText, pronunciationHints });

  const previous = existingById instanceof Map ? existingById.get(id) : null;
  const stale = forceStale
    ? true
    : previous && previous.textHash === textHash && previous.stale === false
      ? false
      : true;

  return {
    index: idx + 1,
    id,
    title: seg.title.trim(),
    text: cleanText,
    visualCue,
    shotKind,
    pauseAfterMs,
    pronunciationHints,
    wordCount: timing.wordCount,
    estimatedSpeechSec: timing.estimatedSpeechSec,
    estimatedDurationSec: timing.estimatedDurationSec,
    startSec: 0,
    endSec: 0,
    textHash,
    stale
  };
}

/**
 * Recompute cumulative segment indices, start/end timestamps, and document totals.
 */
export function recalculateScriptTimeline(segments, { targetWpm = 150, language = null } = {}) {
  const validWpm = validateTargetWpm(targetWpm);
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new TypeError("Script requires a non-empty segments array");
  }
  const seenIds = new Set();
  let cursor = 0;
  let totalWordCount = 0;
  const recalculated = segments.map((seg, idx) => {
    if (seenIds.has(seg.id)) {
      throw new TypeError(`Duplicate script segment id "${seg.id}"`);
    }
    seenIds.add(seg.id);
    const effectivePauseMs = idx < segments.length - 1 ? (seg.pauseAfterMs ?? 0) : 0;
    const timing = estimateSegmentTiming(seg.text, validWpm, effectivePauseMs, language);
    const startSec = round2(cursor);
    const endSec = round2(startSec + timing.estimatedDurationSec);
    cursor = endSec;
    totalWordCount += timing.wordCount;
    return {
      ...seg,
      index: idx + 1,
      pauseAfterMs: effectivePauseMs,
      wordCount: timing.wordCount,
      estimatedSpeechSec: timing.estimatedSpeechSec,
      estimatedDurationSec: timing.estimatedDurationSec,
      startSec,
      endSec
    };
  });

  return {
    segments: recalculated,
    totalWordCount,
    totalDurationSec: round2(cursor)
  };
}

/**
 * Build and validate a complete script document ready for persistence.
 */
export function buildScriptDocument({
  title = "Untitled Video Script",
  segments,
  targetWpm = 150,
  targetAudience = DEFAULT_TARGET_AUDIENCE,
  language = null,
  defaultPauseMs = 250,
  notes = "",
  existingScript = null,
  analysis = null
} = {}) {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new TypeError("vct_script requires a non-empty segments array");
  }
  if (typeof title !== "string" || !title.trim()) {
    throw new TypeError("Script title must be a non-empty string");
  }
  if (notes !== undefined && notes !== null && typeof notes !== "string") {
    throw new TypeError("Script notes must be a string");
  }
  const validWpm = validateTargetWpm(targetWpm);
  const validAudience = normalizeTargetAudience(targetAudience, "Script targetAudience");
  const validLanguage = normalizeLanguageCode(language, "Script language");
  if (typeof defaultPauseMs !== "number" || !Number.isFinite(defaultPauseMs) || defaultPauseMs < 0 || defaultPauseMs > MAX_PAUSE_MS) {
    throw new TypeError(`defaultPauseMs must be a finite number between 0 and ${MAX_PAUSE_MS}`);
  }

  const existingById = new Map();
  if (Array.isArray(existingScript?.segments)) {
    for (const prev of existingScript.segments) {
      if (prev && typeof prev.id === "string") {
        existingById.set(prev.id, prev);
      }
    }
  }

  const normalized = segments.map((seg, idx) =>
    normalizeScriptSegment(seg, idx, {
      defaultPauseMs: Math.round(defaultPauseMs),
      targetWpm: validWpm,
      language: validLanguage,
      existingById
    })
  );
  const timeline = recalculateScriptTimeline(normalized, { targetWpm: validWpm, language: validLanguage });

  return {
    version: 1,
    title: title.trim(),
    targetWpm: validWpm,
    targetAudience: validAudience,
    language: validLanguage,
    segmentCount: timeline.segments.length,
    totalWordCount: timeline.totalWordCount,
    totalDurationSec: timeline.totalDurationSec,
    notes: typeof notes === "string" ? notes.trim() : "",
    updatedAt: new Date().toISOString(),
    analysis: analysis || null,
    segments: timeline.segments
  };
}

/**
 * Render a script document to human-readable .vct/SCRIPT.md Markdown.
 */
export function renderScriptMarkdown(scriptDoc) {
  if (!isPlainObject(scriptDoc) || !Array.isArray(scriptDoc.segments)) {
    throw new TypeError("renderScriptMarkdown requires a valid script document with segments");
  }
  const lines = [
    `# Script: ${scriptDoc.title || "Untitled Video Script"}`,
    "",
    `- **Updated:** ${scriptDoc.updatedAt || "n/a"}`,
    `- **Target Audience:** ${getAudienceProfile(scriptDoc.targetAudience).label}`,
    ...(scriptDoc.language ? [`- **Language:** ${scriptDoc.language}`] : []),
    `- **Target WPM:** ${scriptDoc.targetWpm ?? 150}`,
    `- **Segments:** ${scriptDoc.segments.length}`,
    `- **Total Words:** ${scriptDoc.totalWordCount ?? 0}`,
    `- **Estimated Duration:** ${scriptDoc.totalDurationSec ?? 0}s`
  ];
  if (scriptDoc.notes) {
    lines.push(`- **Notes:** ${scriptDoc.notes}`);
  }
  if (Array.isArray(scriptDoc.analysis?.warnings) && scriptDoc.analysis.warnings.length > 0) {
    lines.push("", "## Script Warnings", "", ...scriptDoc.analysis.warnings.map((w) => `- ${w}`));
  }

  for (const seg of scriptDoc.segments) {
    lines.push(
      "",
      `## ${seg.index}. ${seg.title} (\`${seg.id}\`)`,
      `- **Timing:** ${seg.startSec}s - ${seg.endSec}s (~${seg.estimatedDurationSec}s, ${seg.wordCount} words, pause ${seg.pauseAfterMs ?? 0}ms)`,
      `- **Shot Kind:** ${seg.shotKind || "scene"}`,
      `- **Voiceover State:** ${seg.stale ? "stale (needs synthesis)" : "fresh"}`,
      ...(seg.visualCue ? [`- **Visual Cue:** ${seg.visualCue}`] : []),
      "",
      `> ${seg.text}`
    );
  }

  return lines.join("\n") + "\n";
}

/**
 * Convert a script document (plus optional voiceover manifest) into normalized storyboard shots.
 */
export function scriptToStoryboardShots(scriptDoc, voiceoverManifest = null) {
  if (!isPlainObject(scriptDoc) || !Array.isArray(scriptDoc.segments) || scriptDoc.segments.length === 0) {
    throw new TypeError("scriptToStoryboardShots requires a script document with a non-empty segments array");
  }

  const manifestMap = new Map();
  if (Array.isArray(voiceoverManifest?.segments)) {
    for (const entry of voiceoverManifest.segments) {
      const key = entry?.segmentId || entry?.id;
      if (typeof key === "string" && key.trim()) {
        manifestMap.set(key.trim(), entry);
      }
    }
  }

  return scriptDoc.segments.map((seg, idx) => {
    const isLast = idx === scriptDoc.segments.length - 1;
    const manifestEntry = manifestMap.get(seg.id);
    let durationSec;
    if (manifestEntry) {
      if (
        typeof manifestEntry.totalDurationSec === "number" &&
        Number.isFinite(manifestEntry.totalDurationSec) &&
        manifestEntry.totalDurationSec > 0
      ) {
        durationSec = Math.max(0.1, round2(manifestEntry.totalDurationSec));
      } else if (
        typeof manifestEntry.durationSec === "number" &&
        Number.isFinite(manifestEntry.durationSec) &&
        manifestEntry.durationSec > 0
      ) {
        const rawPauseMs = manifestEntry.pauseAfterMs ?? seg.pauseAfterMs ?? 0;
        const pauseSec = !isLast && typeof rawPauseMs === "number" && Number.isFinite(rawPauseMs) && rawPauseMs > 0
          ? rawPauseMs / 1000
          : 0;
        durationSec = Math.max(0.1, round2(manifestEntry.durationSec + pauseSec));
      } else {
        durationSec = Math.max(0.5, round2(seg.estimatedDurationSec || 3));
      }
    } else if (typeof seg.estimatedSpeechSec === "number" && Number.isFinite(seg.estimatedSpeechSec)) {
      const rawPauseMs = seg.pauseAfterMs ?? 0;
      const pauseSec = !isLast && typeof rawPauseMs === "number" && Number.isFinite(rawPauseMs) && rawPauseMs > 0
        ? rawPauseMs / 1000
        : 0;
      durationSec = Math.max(0.5, round2(seg.estimatedSpeechSec + pauseSec));
    } else {
      durationSec = Math.max(0.5, round2(seg.estimatedDurationSec || 3));
    }

    const chars = Array.from(seg.text);
    const preview = chars.length > 120 ? `${chars.slice(0, 117).join("")}...` : seg.text;
    const notes = seg.visualCue ? `${seg.visualCue} | VO: "${preview}"` : `VO: "${preview}"`;

    return {
      segmentId: seg.id,
      title: seg.title,
      durationSec,
      kind: seg.shotKind || "scene",
      notes
    };
  });
}

export {
  AUDIENCE_PROFILES,
  DEFAULT_AI_CLICHES,
  DEFAULT_TARGET_AUDIENCE,
  TARGET_AUDIENCES,
  detectAudienceJargon,
  detectTelegraphicPhrasing,
  getAudienceProfile,
  lintScriptQuality,
  normalizeLanguageCode,
  normalizeTargetAudience,
  segmentSentences,
  segmentWords
} from "./script-linter.js";
