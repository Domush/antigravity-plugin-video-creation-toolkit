/**
 * Extensible TTS pronunciation hint loader and applicator.
 * Merges layered dictionaries (`global -> workspace -> series -> video -> segment`)
 * so canonical on-screen script and caption text stays untouched while voiceover
 * synthesis receives clean phonetic spellings.
 */
import fs from "node:fs";
import path from "node:path";
import { readJsonFile } from "./fs-safe.js";

const DEFAULT_PRESET_PATH = path.resolve(import.meta.dirname, "..", "presets", "pronunciation-tech.json");

const DIGIT_WORDS = Object.freeze([
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"
]);
const ONES_AND_TEENS = Object.freeze([
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine",
  "ten", "eleven", "twelve", "thirteen", "fourteen", "fifteen",
  "sixteen", "seventeen", "eighteen", "nineteen"
]);
const TENS_WORDS = Object.freeze([
  "", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety"
]);

function integerToSpoken(rawInt) {
  const cleaned = String(rawInt || "").replace(/^0+(?=\d)/, "") || "0";
  const num = Number.parseInt(cleaned, 10);
  if (!Number.isInteger(num) || num < 0) return cleaned;
  if (num < 20) return ONES_AND_TEENS[num];
  if (num < 100) {
    const tens = Math.floor(num / 10);
    const rem = num % 10;
    return rem === 0 ? TENS_WORDS[tens] : `${TENS_WORDS[tens]} ${ONES_AND_TEENS[rem]}`;
  }
  return cleaned.split("").map((d) => DIGIT_WORDS[Number(d)] ?? d).join(" ");
}

function decimalToSpoken(raw) {
  const [intPart, fracPart = ""] = String(raw).split(".");
  const spokenInt = integerToSpoken(intPart);
  const spokenFrac = fracPart.split("").map((d) => DIGIT_WORDS[Number(d)] ?? d).join(" ");
  return spokenFrac ? `${spokenInt} point ${spokenFrac}` : spokenInt;
}

function versionToSpoken(raw) {
  const parts = String(raw).split(".");
  return parts
    .map((part, idx) => (idx === 0 ? integerToSpoken(part) : part.split("").map((d) => DIGIT_WORDS[Number(d)] ?? d).join(" ")))
    .join(" dot ");
}

const GENERIC_HINT_RULES = Object.freeze([
  { pattern: /\bGPL-(\d+)\.(\d+)\b/gi, format: (_m, maj, min) => `G-P-L ${decimalToSpoken(`${maj}.${min}`)}` },
  { pattern: /\bTTFT\b/g, format: () => "time to first token" },
  { pattern: /\bCLI\b/g, format: () => "C-L-I" },
  { pattern: /\bIDE\b/g, format: () => "I-D-E" },
  { pattern: /\bGUIs\b/gi, format: () => "gooeys" },
  { pattern: /\bGUI\b/gi, format: () => "gooey" },
  { pattern: /\bnpm\b/gi, format: () => "N-P-M" },
  { pattern: /(?<!\d\.)\bv(\d+\.\d+)\b(?!\.\d)/gi, format: (_m, ver) => `version ${versionToSpoken(ver)}` },
  { pattern: /(?<!\d\.)\b(\d+\.\d+)\b(?!\.\d)/g, format: (match) => decimalToSpoken(match) }
]);

function validateHintMap(raw, label) {
  if (raw === null || raw === undefined) return {};
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new TypeError(`${label} pronunciation hints must be a plain object mapping term -> spoken replacement.`);
  }
  const out = {};
  for (const [term, replacement] of Object.entries(raw)) {
    if (typeof term !== "string" || !term.trim()) {
      throw new TypeError(`${label} pronunciation hints keys must be non-empty strings.`);
    }
    if (typeof replacement !== "string" || !replacement.trim()) {
      throw new TypeError(`${label} pronunciation hint for "${term}" must be a non-empty string.`);
    }
    out[term.trim()] = replacement.trim();
  }
  return out;
}

function loadOptionalDict(filePath, label) {
  if (!filePath || typeof filePath !== "string") return {};
  const abs = path.resolve(filePath);
  if (!fs.existsSync(abs)) return {};
  return validateHintMap(readJsonFile(abs, label), label);
}

/**
 * Load and merge pronunciation hint dictionaries across scope layers:
 * `preset (defaults to presets/pronunciation-tech.json) -> global -> workspace -> series -> video -> overrides`.
 */
export function loadPronunciationDictionary({
  presetPath = DEFAULT_PRESET_PATH,
  globalPath = null,
  workspacePath = null,
  seriesPath = null,
  videoPath = null,
  globalHints = null,
  workspaceHints = null,
  seriesHints = null,
  videoHints = null,
  overrides = null
} = {}) {
  const merged = {};
  if (presetPath) Object.assign(merged, loadOptionalDict(presetPath, "preset pronunciation dictionary"));
  if (globalPath) Object.assign(merged, loadOptionalDict(globalPath, "global pronunciation dictionary"));
  if (globalHints) Object.assign(merged, validateHintMap(globalHints, "global"));
  if (workspacePath) Object.assign(merged, loadOptionalDict(workspacePath, "workspace pronunciation dictionary"));
  if (workspaceHints) Object.assign(merged, validateHintMap(workspaceHints, "workspace"));
  if (seriesPath) Object.assign(merged, loadOptionalDict(seriesPath, "series pronunciation dictionary"));
  if (seriesHints) Object.assign(merged, validateHintMap(seriesHints, "series"));
  if (videoPath) Object.assign(merged, loadOptionalDict(videoPath, "video pronunciation dictionary"));
  if (videoHints) Object.assign(merged, validateHintMap(videoHints, "video"));
  if (overrides) Object.assign(merged, validateHintMap(overrides, "override"));
  return merged;
}

/**
 * Merge layered hint maps (lowest -> highest precedence) without mutating inputs.
 */
export function mergePronunciationHints(...layers) {
  const merged = {};
  for (let i = 0; i < layers.length; i += 1) {
    const layer = layers[i];
    if (layer === null || layer === undefined) continue;
    Object.assign(merged, validateHintMap(layer, `layer[${i}]`));
  }
  return merged;
}

function overlapsClaimed(claimed, start, end) {
  return claimed.some((span) => start < span.end && end > span.start);
}

/**
 * Scan narration text and build a deterministic map of tokens (acronyms, decimals, etc.)
 * to spoken TTS replacements without modifying the input text.
 */
export function buildPronunciationHints(text, dictionary = null) {
  const source = String(text ?? "");
  const hints = {};
  if (!source) return hints;

  const claimed = [];
  if (dictionary && typeof dictionary === "object") {
    const entries = Object.entries(validateHintMap(dictionary, "dictionary")).sort(([a], [b]) => b.length - a.length);
    for (const [term, replacement] of entries) {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, "g");
      for (const match of source.matchAll(re)) {
        const start = match.index ?? 0;
        const end = start + match[0].length;
        if (overlapsClaimed(claimed, start, end)) continue;
        claimed.push({ start, end });
        hints[term] = replacement;
      }
    }
  }

  for (const rule of GENERIC_HINT_RULES) {
    const re = new RegExp(rule.pattern.source, rule.pattern.flags);
    for (const match of source.matchAll(re)) {
      const token = match[0];
      const start = match.index ?? 0;
      const end = start + token.length;
      if (overlapsClaimed(claimed, start, end)) continue;
      claimed.push({ start, end });
      if (!Object.hasOwn(hints, token)) hints[token] = rule.format(...match);
    }
  }
  return hints;
}

/**
 * Apply pronunciation hints to produce a TTS-ready string while leaving canonical text untouched.
 * Matches longest terms first using non-word lookaround boundaries so symbols like "C++" or ".vct" work.
 */
export function applyPronunciationHints(text, hints) {
  if (typeof text !== "string") {
    throw new TypeError("applyPronunciationHints requires a string text argument.");
  }
  if (!hints || typeof hints !== "object") return text;
  let result = text;
  const entries = Object.entries(hints)
    .filter(([term, replacement]) => Boolean(term && replacement))
    .sort(([a], [b]) => b.length - a.length);

  for (const [term, replacement] of entries) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    result = result.replace(new RegExp(`(?<![A-Za-z0-9_])${escaped}(?![A-Za-z0-9_])`, "g"), () => replacement);
  }
  return result;
}

/**
 * Return a shallow copy of scriptJson with merged pronunciationHints attached to each segment.
 * Does NOT mutate segment.text (canonical caption text remains unchanged).
 */
export function attachPronunciationHintsToScript(scriptJson, dictionary = null) {
  if (!scriptJson || !Array.isArray(scriptJson.segments)) return scriptJson;
  return {
    ...scriptJson,
    segments: scriptJson.segments.map((seg) => {
      const autoHints = buildPronunciationHints(seg?.text || "", dictionary);
      const existing = seg?.pronunciationHints && typeof seg.pronunciationHints === "object" ? seg.pronunciationHints : {};
      return {
        ...seg,
        pronunciationHints: mergePronunciationHints(autoHints, existing)
      };
    })
  };
}
