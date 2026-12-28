/**
 * Pure ASS subtitle formatting, SRT parsing, and resolution-scaled caption layout.
 *
 * Generates valid v4.00+ ASS markup with crisp per-word active highlighting when
 * word timings are provided, zero underlines, safe-zone margins scaled for both
 * landscape (16:9) and vertical (9:16) frames, and safe text escaping against
 * unintended override-tag injection.
 */
import { buildCaptionCuesFromWords } from "./caption-realign.js";
import { decodeHtmlEntities } from "./html-entities.js";
import { normalizeTimedWords } from "./timeline-resolver.js";

const HEX_COLOR_RE = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const ASS_COLOR_RE = /^&H([0-9a-f]{6}|[0-9a-f]{8})&?$/i;
const SRT_TIME_RE = /^(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})(?:\s|$)/;
const INLINE_HTML_TAG_RE = /<\/?(?:i|b|u|s|em|strong|font|span)\b[^>]*>/gi;

function round3(value) {
  return Math.round(Number(value) * 1000) / 1000;
}

/**
 * Validate that value is a positive safe integer.
 */
export function validatePositiveInt(value, label) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError(`${label} must be a positive integer (received ${JSON.stringify(value)}).`);
  }
  return value;
}

function validateNonNegativeNumber(value, label) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw new TypeError(`${label} must be a non-negative finite number (received ${JSON.stringify(value)}).`);
  }
  return value;
}

/**
 * Format a timestamp in seconds as ASS `H:MM:SS.cc` (centiseconds).
 */
export function formatAssTimestamp(seconds) {
  const safeSec = Number.isFinite(Number(seconds)) ? Math.max(0, Number(seconds)) : 0;
  const totalCs = Math.round(safeSec * 100);
  const hrs = Math.floor(totalCs / 360000);
  const mins = Math.floor((totalCs % 360000) / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function parseColorToAss(rawColor, label) {
  if (typeof rawColor !== "string" || !rawColor.trim()) {
    throw new TypeError(`${label} must be a non-empty hex or ASS color string.`);
  }
  const trimmed = rawColor.trim();
  const assMatch = ASS_COLOR_RE.exec(trimmed);
  if (assMatch) {
    const body = assMatch[1].toUpperCase();
    const padded = body.length === 6 ? `00${body}` : body;
    return { style: `&H${padded}`, bgr: padded.slice(2) };
  }
  const hexMatch = HEX_COLOR_RE.exec(trimmed);
  if (!hexMatch) {
    throw new TypeError(`Invalid ${label} "${rawColor}": expected #RGB, #RRGGBB, #RRGGBBAA, or &HAABBGGRR.`);
  }
  let hex = hexMatch[1].toUpperCase();
  if (hex.length === 3) {
    hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
  }
  const rr = hex.slice(0, 2);
  const gg = hex.slice(2, 4);
  const bb = hex.slice(4, 6);
  const aa = hex.length === 8
    ? (255 - Number.parseInt(hex.slice(6, 8), 16)).toString(16).padStart(2, "0").toUpperCase()
    : "00";
  const bgr = `${bb}${gg}${rr}`;
  return { style: `&H${aa}${bgr}`, bgr };
}

function escapeAssText(rawText) {
  return String(rawText ?? "")
    .replace(/\\/g, "\uFF3C")
    .replace(/\{/g, "\uFF5B")
    .replace(/\}/g, "\uFF5D")
    .replace(/\r\n|\r|\n/g, "\\N");
}

function sanitizeAssFontFamily(rawFont) {
  if (typeof rawFont !== "string" || !rawFont.trim()) {
    throw new TypeError("fontFamily must be a non-empty string.");
  }
  const cleaned = rawFont.replace(/[\r\n,]+/g, " ").replace(/\s+/g, " ").trim();
  if (!cleaned) {
    throw new TypeError("fontFamily must contain valid non-delimiter characters.");
  }
  return cleaned;
}

function parseSrtTimestampMatch(hrs, mins, secs, msRaw) {
  const msStr = String(msRaw).padEnd(3, "0").slice(0, 3);
  return Number(hrs) * 3600 + Number(mins) * 60 + Number(secs) + Number(msStr) / 1000;
}

function parseSrtCues(srtContent) {
  const normalized = String(srtContent ?? "").replace(/^\uFEFF/, "").replace(/\r\n|\r/g, "\n").trim();
  if (!normalized) return [];
  const blocks = normalized.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
    if (lines.length < 2) continue;
    const timeIdx = lines.findIndex((line) => SRT_TIME_RE.test(line));
    if (timeIdx === -1) continue;
    const match = SRT_TIME_RE.exec(lines[timeIdx]);
    if (!match) continue;
    const startSec = round3(parseSrtTimestampMatch(match[1], match[2], match[3], match[4]));
    const endSec = round3(Math.max(startSec + 0.05, parseSrtTimestampMatch(match[5], match[6], match[7], match[8])));
    const textLines = lines.slice(timeIdx + 1)
      .map((line) => decodeHtmlEntities(line.replace(INLINE_HTML_TAG_RE, "")).trim())
      .filter(Boolean);
    if (textLines.length === 0) continue;
    cues.push({
      id: cues.length + 1,
      startSec,
      endSec,
      text: textLines.join("\n")
    });
  }
  for (let i = 0; i < cues.length - 1; i += 1) {
    if (cues[i].endSec > cues[i + 1].startSec) {
      cues[i].endSec = round3(Math.max(cues[i].startSec, cues[i + 1].startSec));
    }
  }
  return cues;
}

function groupWordsIntoCues(words, { maxWordsPerCue, maxCharsPerCue, pauseBreakSec }) {
  const normalized = normalizeTimedWords(words);
  if (normalized.length === 0) return [];
  const summaryCues = buildCaptionCuesFromWords(normalized, { maxWordsPerCue, maxCharsPerCue, pauseBreakSec });
  const grouped = [];
  let cursor = 0;
  for (const cue of summaryCues) {
    const expectedCount = cue.text.split(/\s+/).filter(Boolean).length;
    const cueWords = [];
    let collectedTokens = 0;
    while (cursor < normalized.length && collectedTokens < expectedCount) {
      const entry = normalized[cursor];
      const token = String(entry.word ?? entry.text ?? "").trim();
      cursor += 1;
      if (!token) continue;
      cueWords.push(entry);
      collectedTokens += token.split(/\s+/).filter(Boolean).length;
    }
    if (cueWords.length === 0) continue;
    grouped.push({
      id: cue.id,
      startSec: round3(cueWords[0].startSec),
      endSec: round3(Math.max(cueWords[0].startSec + 0.05, cueWords[cueWords.length - 1].endSec)),
      words: cueWords,
      text: cueWords.map((w) => String(w.word ?? w.text ?? "").trim()).join(" ")
    });
  }
  for (let i = 0; i < grouped.length - 1; i += 1) {
    if (grouped[i].endSec > grouped[i + 1].startSec) {
      grouped[i].endSec = round3(Math.max(grouped[i].startSec, grouped[i + 1].startSec));
    }
  }
  return grouped;
}

/**
 * Compile timed words or SRT content into `{ assContent, cueCount }`.
 */
export function compileAssDocument({
  words = null,
  srtContent = null,
  width = 1920,
  height = 1080,
  fontFamily = "Inter",
  fontSize = null,
  primaryColor = "#FFFFFF",
  highlightColor = "#FACC15",
  outlineColor = "#000000",
  backColor = "#00000080",
  marginV = undefined,
  alignment = 2,
  maxWordsPerCue = null,
  maxCharsPerCue = null,
  pauseBreakSec = 0.55
} = {}) {
  const playResX = validatePositiveInt(width, "width");
  const playResY = validatePositiveInt(height, "height");
  const cleanAlign = validatePositiveInt(alignment, "alignment");
  if (cleanAlign > 9) {
    throw new TypeError(`alignment must be an integer between 1 and 9 (received ${alignment}).`);
  }
  const hasWords = words !== null && words !== undefined;
  const hasSrt = typeof srtContent === "string" && srtContent.trim().length > 0;
  if (!hasWords && !hasSrt) {
    throw new TypeError("buildAssFromWordsOrSrt requires either words or non-empty srtContent.");
  }

  const isVertical = playResY > playResX;
  const resolvedFont = sanitizeAssFontFamily(fontFamily);
  const resolvedFontSize = fontSize !== null && fontSize !== undefined
    ? validatePositiveInt(fontSize, "fontSize")
    : Math.max(18, Math.round(isVertical ? playResX * 0.056 : playResY * 0.052));
  const resolvedMarginV = marginV !== undefined
    ? validateNonNegativeNumber(marginV, "marginV")
    : Math.round(playResY * (isVertical ? 0.16 : 0.08));
  const marginLR = Math.max(24, Math.round(playResX * (isVertical ? 0.08 : 0.07)));
  const outline = Math.max(2, Math.round(resolvedFontSize * 0.065 * 10) / 10);
  const shadow = Math.max(1, Math.round(resolvedFontSize * 0.035 * 10) / 10);

  const primary = parseColorToAss(primaryColor, "primaryColor");
  const highlight = parseColorToAss(highlightColor, "highlightColor");
  const outlineCol = parseColorToAss(outlineColor, "outlineColor");
  const backCol = parseColorToAss(backColor, "backColor");

  const resolvedMaxWords = maxWordsPerCue !== null && maxWordsPerCue !== undefined
    ? validatePositiveInt(maxWordsPerCue, "maxWordsPerCue")
    : (isVertical ? 4 : 7);
  const resolvedMaxChars = maxCharsPerCue !== null && maxCharsPerCue !== undefined
    ? validatePositiveInt(maxCharsPerCue, "maxCharsPerCue")
    : (isVertical ? 26 : 44);
  const resolvedPauseBreak = validateNonNegativeNumber(pauseBreakSec, "pauseBreakSec");

  const events = [];
  let cueCount = 0;
  if (hasWords) {
    const wordCues = groupWordsIntoCues(words, {
      maxWordsPerCue: resolvedMaxWords,
      maxCharsPerCue: resolvedMaxChars,
      pauseBreakSec: resolvedPauseBreak
    });
    if (wordCues.length === 0) {
      throw new Error("No valid timed words found to generate ASS subtitles.");
    }
    for (const cue of wordCues) {
      const cueWords = cue.words;
      const beforeCount = events.length;
      for (let i = 0; i < cueWords.length; i += 1) {
        const wStart = round3(Math.max(cue.startSec, cueWords[i].startSec));
        const rawEnd = i + 1 < cueWords.length ? Math.max(wStart, cueWords[i + 1].startSec) : cue.endSec;
        const wEnd = round3(Math.min(cue.endSec, rawEnd));
        if (Math.round(wEnd * 100) <= Math.round(wStart * 100)) continue;
        const renderedLine = cueWords
          .map((item, idx) => {
            const safeWord = escapeAssText(String(item.word ?? item.text ?? "").trim());
            if (idx === i) {
              return `{\\c&H${highlight.bgr}&}${safeWord}{\\c&H${primary.bgr}&}`;
            }
            return safeWord;
          })
          .join(" ");
        events.push(`Dialogue: 0,${formatAssTimestamp(wStart)},${formatAssTimestamp(wEnd)},Default,,0,0,0,,${renderedLine}`);
      }
      if (events.length > beforeCount) {
        cueCount += 1;
      }
    }
    if (events.length === 0) {
      throw new Error("No valid timed word dialogue events could be generated.");
    }
  } else {
    const srtCues = parseSrtCues(srtContent);
    if (srtCues.length === 0) {
      throw new Error("No valid SRT subtitle cues found to generate ASS subtitles.");
    }
    for (const cue of srtCues) {
      if (Math.round(cue.endSec * 100) <= Math.round(cue.startSec * 100)) continue;
      events.push(`Dialogue: 0,${formatAssTimestamp(cue.startSec)},${formatAssTimestamp(cue.endSec)},Default,,0,0,0,,${escapeAssText(cue.text)}`);
      cueCount += 1;
    }
    if (events.length === 0) {
      throw new Error("No valid SRT subtitle dialogue events could be generated.");
    }
  }

  const lines = [
    "[Script Info]",
    "Title: VCT Captions",
    "ScriptType: v4.00+",
    `PlayResX: ${playResX}`,
    `PlayResY: ${playResY}`,
    "WrapStyle: 0",
    "ScaledBorderAndShadow: yes",
    "YCbCr Matrix: TV.709",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Default,${resolvedFont},${resolvedFontSize},${primary.style},${highlight.style},${outlineCol.style},${backCol.style},1,0,0,0,100,100,0,0,1,${outline},${shadow},${cleanAlign},${marginLR},${marginLR},${Math.round(resolvedMarginV)},1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    ...events
  ];
  return { assContent: `${lines.join("\n")}\n`, cueCount };
}

/**
 * Build valid ASS subtitle markup with crisp active-word highlighting (when word
 * timings are supplied), zero underlines, and resolution-scaled safe margins.
 */
export function buildAssFromWordsOrSrt(options = {}) {
  return compileAssDocument(options).assContent;
}
