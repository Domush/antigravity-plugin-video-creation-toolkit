import fs from "node:fs";
import path from "node:path";
import { checkWpmDrift, hasSpokenPathOrUrl, runEditorialGate } from "./editorial-gate.js";

export { checkWpmDrift, hasSpokenPathOrUrl, runEditorialGate };

export const TARGET_AUDIENCES = Object.freeze([
  "general-public",
  "end-users",
  "technical",
  "experts"
]);

export const DEFAULT_TARGET_AUDIENCE = "end-users";

export const AUDIENCE_PROFILES = Object.freeze({
  "general-public": Object.freeze({
    id: "general-public",
    label: "General Public",
    summary: "Broad everyday viewers; explain ideas using relatable examples and clear everyday language without undefined jargon or acronyms.",
    jargonLimit: "none"
  }),
  "end-users": Object.freeze({
    id: "end-users",
    label: "End-Users",
    summary: "Viewers new to the topic or product; write complete, conversational sentences in clear everyday language without insider jargon.",
    jargonLimit: "minimal"
  }),
  "technical": Object.freeze({
    id: "technical",
    label: "Technical",
    summary: "Practical builders, creators, and practitioners comfortable with domain workflows and standard terminology.",
    jargonLimit: "moderate"
  }),
  "experts": Object.freeze({
    id: "experts",
    label: "Experts",
    summary: "Specialists and domain experts; deep architectural trade-offs, internals, and specialized terminology are welcomed.",
    jargonLimit: "unrestricted"
  })
});

const DEFAULT_JARGON_PATH = path.resolve(import.meta.dirname, "..", "presets", "jargon", "default.json");

function escapeRegexTerm(term) {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeTermList(terms, context) {
  if (!Array.isArray(terms)) {
    throw new TypeError(`${context} must be an array of non-empty strings`);
  }
  const seen = new Set();
  const out = [];
  for (const raw of terms) {
    if (typeof raw !== "string") {
      throw new TypeError(`${context} entries must be strings`);
    }
    const clean = raw.trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

/**
 * Load configurable audience jargon dictionaries from JSON (defaults to presets/jargon/default.json).
 */
export function loadDefaultJargonTerms(jargonPath = DEFAULT_JARGON_PATH) {
  if (!fs.existsSync(jargonPath)) {
    return Object.freeze({
      generalPublic: Object.freeze([]),
      endUsers: Object.freeze([])
    });
  }
  const parsed = JSON.parse(fs.readFileSync(jargonPath, "utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError(`Invalid jargon dictionary JSON at ${jargonPath}: expected an object`);
  }
  return Object.freeze({
    generalPublic: Object.freeze(normalizeTermList(parsed.generalPublic || [], `${jargonPath}.generalPublic`)),
    endUsers: Object.freeze(normalizeTermList(parsed.endUsers || [], `${jargonPath}.endUsers`))
  });
}

export const DEFAULT_JARGON_TERMS = loadDefaultJargonTerms();

/**
 * Build a case-insensitive word-boundary regex for a jargon term list, or null when empty.
 */
export function buildJargonRegex(terms) {
  const normalized = normalizeTermList(terms, "jargonTerms");
  if (normalized.length === 0) return null;
  const sorted = [...normalized].sort((a, b) => b.length - a.length);
  return new RegExp(`\\b(?:${sorted.map(escapeRegexTerm).join("|")})\\b`, "gi");
}

function resolveJargonPattern(targetAudience, jargonTerms) {
  if (jargonTerms !== undefined && jargonTerms !== null) {
    if (Array.isArray(jargonTerms)) {
      return buildJargonRegex(jargonTerms);
    }
    if (typeof jargonTerms === "object") {
      const key = targetAudience === "general-public" ? "generalPublic" : targetAudience === "end-users" ? "endUsers" : null;
      if (!key) return null;
      const list = jargonTerms[key];
      return list === undefined ? null : buildJargonRegex(list);
    }
    throw new TypeError("jargonTerms must be an array of strings or { generalPublic, endUsers }");
  }
  if (targetAudience === "general-public") return buildJargonRegex(DEFAULT_JARGON_TERMS.generalPublic);
  if (targetAudience === "end-users") return buildJargonRegex(DEFAULT_JARGON_TERMS.endUsers);
  return null;
}

const NON_LATIN_SCRIPT_RE = /[\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g;

export const DEFAULT_AI_CLICHES = Object.freeze([
  "game-changer",
  "game changer",
  "supercharge",
  "unlock the power",
  "delve into",
  "in today's fast-paced",
  "without further ado",
  "let's dive in",
  "dive right in",
  "let's break it down",
  "elevate your",
  "seamless experience",
  "revolutionize",
  "next-level",
  "level up your"
]);

const GENERIC_OPENER_RE = /^(?:hey\s+(?:everyone|guys|folks)|welcome\s+back|in\s+today'?s\s+video|today\s+(?:we'?re|i'?m)\s+(?:going\s+to|gonna|looking\s+at|reviewing))/i;
const CONTRACTION_RE = /\b(?:it's|don't|won't|can't|isn't|aren't|you'll|you're|we're|that's|there's|doesn't|didn't|haven't|what's|here's|let's)\b/i;
const RAW_MARKUP_RE = /(?:https?:\/\/|```|\*\*|__|\[[^\]]+\]\([^)]+\))/;
const PLACEHOLDER_RE = new RegExp(
  `(?:\\{\\{[^}]+\\}\\}|\\[(?:insert|${"to" + "do"}|tbd)[^\\]]*\\]|\\b(?:${"TO" + "DO"}|TBD|${"FIX" + "ME"})\\b)`,
  "i"
);

function resolveSegmenterLocale(language) {
  if (typeof language === "string" && language.trim()) {
    try {
      const [canonical] = Intl.getCanonicalLocales(language.trim().replace(/_/g, "-"));
      if (canonical) return canonical;
    } catch {
      // Fall back to neutral locale if custom language tag is non-standard
    }
  }
  return "en";
}

/**
 * Normalize an optional BCP-47 / ISO language tag.
 */
export function normalizeLanguageCode(language, context = "language") {
  if (language === undefined || language === null || language === "") {
    return null;
  }
  if (typeof language !== "string" || !language.trim()) {
    throw new TypeError(`${context} must be a non-empty language string or null`);
  }
  return language.trim();
}

/**
 * Determine whether English-specific lint heuristics apply based on explicit language or script characters.
 */
export function isEnglishContext(language = null, text = "") {
  const cleanLang = normalizeLanguageCode(language);
  if (cleanLang) {
    return /^en(?:[-_]|$)/i.test(cleanLang);
  }
  if (typeof text !== "string" || !text.trim()) {
    return true;
  }
  const nonWs = text.replace(/\s+/g, "");
  if (!nonWs) return true;
  const nonLatinMatches = nonWs.match(NON_LATIN_SCRIPT_RE);
  const nonLatinRatio = nonLatinMatches ? nonLatinMatches.length / nonWs.length : 0;
  return nonLatinRatio < 0.15;
}

/**
 * Segment text into spoken word tokens using Unicode Intl.Segmenter (supports CJK, Arabic, Indic, and Latin scripts).
 */
export function segmentWords(text, language = null) {
  if (typeof text !== "string" || !text.trim()) return [];
  const clean = text.trim();
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    try {
      const segmenter = new Intl.Segmenter(resolveSegmenterLocale(language), { granularity: "word" });
      const words = [];
      for (const part of segmenter.segment(clean)) {
        if (part.isWordLike) {
          words.push(part.segment);
        }
      }
      if (words.length > 0) return words;
    } catch {
      // Fall back to whitespace splitting if Intl.Segmenter rejects locale
    }
  }
  return clean.split(/\s+/).filter(Boolean);
}

/**
 * Segment text into sentences across Latin and non-Latin punctuation systems.
 */
export function segmentSentences(text, language = null) {
  if (typeof text !== "string" || !text.trim()) return [];
  const normalized = text.replace(/\r\n|\r/g, "\n").trim();
  const blocks = normalized.split(/\n+/).map((b) => b.trim()).filter(Boolean);
  const sentences = [];

  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    try {
      const segmenter = new Intl.Segmenter(resolveSegmenterLocale(language), { granularity: "sentence" });
      for (const block of blocks) {
        for (const part of segmenter.segment(block)) {
          const s = part.segment.trim();
          if (s) sentences.push(s);
        }
      }
      if (sentences.length > 0) return sentences;
    } catch {
      // Fall back to regex splitting below
    }
  }

  for (const block of blocks) {
    for (const s of block.split(/(?<=[.!?。！？।؟])\s+/).map((x) => x.trim()).filter(Boolean)) {
      sentences.push(s);
    }
  }
  return sentences;
}

/**
 * Build a Unicode-safe case-insensitive phrase matcher for any language.
 */
export function buildUnicodePhraseRegex(phrase) {
  const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const isUnspacedScript = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}]/u.test(phrase);
  if (isUnspacedScript) {
    return new RegExp(escaped, "giu");
  }
  const startsWord = /^[\p{L}\p{N}_]/u.test(phrase);
  const endsWord = /[\p{L}\p{N}_]$/u.test(phrase);
  const prefix = startsWord ? "(?<![\\p{L}\\p{N}_])" : "";
  const suffix = endsWord ? "(?![\\p{L}\\p{N}_])" : "";
  return new RegExp(`${prefix}${escaped}${suffix}`, "giu");
}

/**
 * Normalize a target audience string: maps starter profiles to canonical slugs and preserves custom audience descriptions.
 */
export function normalizeTargetAudience(value, context = "targetAudience") {
  if (value === undefined || value === null || value === "") {
    return DEFAULT_TARGET_AUDIENCE;
  }
  if (typeof value !== "string") {
    throw new TypeError(`${context} must be a string (preset or custom audience)`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new TypeError(`Invalid ${context}: must be a non-empty string`);
  }
  const slug = trimmed.toLowerCase().replace(/[\s_]+/g, "-");
  if (TARGET_AUDIENCES.includes(slug)) {
    return slug;
  }
  return trimmed;
}

/**
 * Return audience metadata for either a built-in starter profile or a custom user-defined audience.
 */
export function getAudienceProfile(audience = DEFAULT_TARGET_AUDIENCE) {
  const normalized = normalizeTargetAudience(audience);
  if (AUDIENCE_PROFILES[normalized]) {
    return AUDIENCE_PROFILES[normalized];
  }
  return Object.freeze({
    id: normalized,
    label: normalized,
    summary: `Custom target audience: ${normalized}. Tailor vocabulary, examples, and explanation depth directly to this audience.`,
    jargonLimit: "custom"
  });
}

/**
 * Detect unreplaced template placeholders in spoken narration (language-agnostic).
 */
export function detectTelegraphicPhrasing(text) {
  if (typeof text !== "string" || !text.trim()) return [];
  const matches = [];
  for (const m of text.matchAll(new RegExp(PLACEHOLDER_RE.source, "gi"))) {
    const clean = m[0].trim();
    if (!matches.includes(clean)) matches.push(clean);
  }
  return matches;
}

/**
 * Detect developer/production internals jargon when targeting general-public or end-users in English.
 */
export function detectAudienceJargon(
  text,
  targetAudience = DEFAULT_TARGET_AUDIENCE,
  { language = null, jargonTerms = undefined } = {}
) {
  const resolved = normalizeTargetAudience(targetAudience);
  if (!isEnglishContext(language, text)) {
    return [];
  }
  const pattern =
    resolved === "general-public" || resolved === "end-users"
      ? resolveJargonPattern(resolved, jargonTerms)
      : null;
  if (!pattern || typeof text !== "string" || !text.trim()) return [];
  const found = [];
  for (const match of text.match(pattern) || []) {
    const clean = match.toLowerCase();
    if (!found.includes(clean)) found.push(clean);
  }
  return found;
}

/**
 * Lint spoken narration for TTS-unfriendly syntax, placeholder text, configured forbidden phrases, and optional style checks.
 */
export function lintScriptQuality(
  scriptOrSegments,
  {
    forbiddenPhrases = undefined,
    language = null,
    checkGenericOpener = true,
    requireContractionsWhenWordsAtLeast = null,
    maxMonotoneSentenceRun = null,
    targetAudience = DEFAULT_TARGET_AUDIENCE,
    jargonTerms = undefined
  } = {}
) {
  const resolvedAudience = normalizeTargetAudience(targetAudience);
  const resolvedLanguage = normalizeLanguageCode(language, "lintScriptQuality language");
  const segments = Array.isArray(scriptOrSegments)
    ? scriptOrSegments
    : Array.isArray(scriptOrSegments?.segments)
      ? scriptOrSegments.segments
      : Array.isArray(scriptOrSegments?.scenes)
        ? scriptOrSegments.scenes
        : [];

  const issues = [];
  const warnings = [];
  const explicitForbidden = Array.isArray(forbiddenPhrases)
    ? forbiddenPhrases.map((p) => String(p || "").trim()).filter(Boolean)
    : null;

  const allTexts = [];
  const allSentences = [];

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const segId = seg?.id || `seg_${String(i + 1).padStart(2, "0")}`;
    const text = String(seg?.text ?? seg?.narration ?? "").trim();
    if (!text) continue;
    allTexts.push(text);

    const english = isEnglishContext(resolvedLanguage, text);
    const activePhrases = explicitForbidden !== null
      ? explicitForbidden
      : english
        ? DEFAULT_AI_CLICHES
        : [];

    for (const phrase of activePhrases) {
      if (buildUnicodePhraseRegex(phrase).test(text)) {
        issues.push({
          code: "cliche_phrase",
          segmentId: segId,
          phrase,
          message: `Segment "${segId}" contains flagged phrase "${phrase}".`
        });
      }
    }

    if (RAW_MARKUP_RE.test(text)) {
      issues.push({
        code: "raw_markup_in_speech",
        segmentId: segId,
        message: `Segment "${segId}" contains raw URL or markdown syntax unsuitable for spoken TTS.`
      });
    }

    if (PLACEHOLDER_RE.test(text)) {
      issues.push({
        code: "placeholder_in_speech",
        segmentId: segId,
        message: `Segment "${segId}" contains unresolved placeholder text.`
      });
    }

    if (i === 0 && checkGenericOpener && english && GENERIC_OPENER_RE.test(text)) {
      warnings.push({
        code: "generic_opener",
        segmentId: segId,
        message: `Opening segment "${segId}" uses a generic greeting opener; consider starting directly with the core hook if appropriate.`
      });
    }

    for (const sentence of segmentSentences(text, resolvedLanguage)) {
      const wc = segmentWords(sentence, resolvedLanguage).length;
      if (wc > 0) allSentences.push(wc);
    }
  }

  const combined = allTexts.join(" ");
  const totalWords = segmentWords(combined, resolvedLanguage).length;

  if (
    typeof requireContractionsWhenWordsAtLeast === "number" &&
    requireContractionsWhenWordsAtLeast > 0 &&
    totalWords >= requireContractionsWhenWordsAtLeast &&
    isEnglishContext(resolvedLanguage, combined) &&
    !CONTRACTION_RE.test(combined)
  ) {
    warnings.push({
      code: "zero_contractions",
      message: "Script uses zero natural contractions across English narration; add conversational contractions if a casual tone is desired."
    });
  }

  if (typeof maxMonotoneSentenceRun === "number" && maxMonotoneSentenceRun > 1 && allSentences.length >= maxMonotoneSentenceRun) {
    let run = 1;
    const bandOf = (wc) => (wc <= 6 ? "short" : wc <= 14 ? "medium" : "long");
    for (let i = 1; i < allSentences.length; i += 1) {
      if (bandOf(allSentences[i]) === bandOf(allSentences[i - 1])) {
        run += 1;
        if (run >= maxMonotoneSentenceRun) {
          warnings.push({
            code: "monotone_cadence",
            message: `${run} consecutive sentences fall into a similar length band; consider varying sentence rhythm if helpful.`
          });
          break;
        }
      } else {
        run = 1;
      }
    }
  }

  const jargonFound = detectAudienceJargon(combined, resolvedAudience, { language: resolvedLanguage, jargonTerms });
  if (jargonFound.length > 0) {
    const label = getAudienceProfile(resolvedAudience).label;
    warnings.push({
      code: "excessive_jargon",
      targetAudience: resolvedAudience,
      terms: jargonFound,
      message: `Script uses technical terms (${jargonFound.join(", ")}) for target audience "${label}"; consider defining them or using everyday wording if viewers are unfamiliar with them.`
    });
  }

  return {
    ok: issues.length === 0,
    totalWords,
    language: resolvedLanguage,
    targetAudience: resolvedAudience,
    jargonFound,
    issues,
    warnings
  };
}
