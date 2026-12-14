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
    summary: "Everyday viewers with zero technical or video-production background; write complete, natural sentences using relatable examples and clear everyday language with no jargon or acronyms.",
    jargonLimit: "none"
  }),
  "end-users": Object.freeze({
    id: "end-users",
    label: "End-Users",
    summary: "Everyday users who may have never used the tool before; write complete, conversational sentences in clear everyday language without insider, developer, or videography jargon.",
    jargonLimit: "minimal"
  }),
  "technical": Object.freeze({
    id: "technical",
    label: "Technical",
    summary: "Practical builders, creators, and practitioners comfortable with workflows, tools, and standard engineering terminology.",
    jargonLimit: "moderate"
  }),
  "experts": Object.freeze({
    id: "experts",
    label: "Experts",
    summary: "Specialists and domain engineers; dense architectural trade-offs, internals, and domain terminology are welcomed.",
    jargonLimit: "unrestricted"
  })
});

const GENERAL_PUBLIC_JARGON_RE = /\b(?:c99|external deps?|deps|clamping|payloads?|syscalls?|daemons?|fifos?|ast-grep|subprocess|fts5|bm25|trigram|sqlite|node-gyp|cli|sdk|api|mcp|json|yaml|toml|regex|webhook|stdout|stderr|lufs|gguf|wasm|resync|resyncing|inline|timeline|timelines|frame-accurate|keyframes?|compositing|codec|bitrate|loudnorm|atempo|renders)\b/gi;
const END_USER_JARGON_RE = /\b(?:c99|external deps?|clamping|payloads?|syscalls?|daemons?|fifos?|ast-grep|subprocess|fts5|bm25|trigram|sqlite|node-gyp|cli|stdout|stderr|regex|mcp|sdk|yaml|resync|resyncing|inline|timeline|timelines|frame-accurate|keyframes?|compositing|loudnorm|atempo)\b/gi;
const TELEGRAPHIC_CLIP_RE = /(?:\b(?:tone|audio|video|text|cards?|menus?|lists?|ui|state|cache|output|files?|code|copy)\s+(?:clean|smooth|tight|neat|quick|loud|crisp)\b|\b(?:no|zero)\s+(?:[a-z]+\s+){1,2}work\b)/i;
const EXCLUSIONARY_LANGUAGE_RE = /\bplain[- ]english\b/i;

/**
 * Normalize and validate a canonical target audience value fail-fast.
 */
export function normalizeTargetAudience(value, context = "targetAudience") {
  if (value === undefined || value === null || value === "") {
    return DEFAULT_TARGET_AUDIENCE;
  }
  if (typeof value !== "string") {
    throw new TypeError(`${context} must be a string (${TARGET_AUDIENCES.join(", ")})`);
  }
  const slug = value.trim().toLowerCase().replace(/[\s_]+/g, "-");
  if (!TARGET_AUDIENCES.includes(slug)) {
    throw new TypeError(
      `Invalid ${context} "${value}". Must be one of: ${TARGET_AUDIENCES.join(", ")}`
    );
  }
  return slug;
}

/**
 * Detect clipped telegraphic phrasing where articles/adverbial endings were stripped (e.g. "Match viewer tone clean").
 */
export function detectTelegraphicPhrasing(text) {
  if (typeof text !== "string" || !text.trim()) return [];
  const matches = [];
  for (const m of text.matchAll(new RegExp(TELEGRAPHIC_CLIP_RE.source, "gi"))) {
    const clean = m[0].trim();
    if (!matches.includes(clean)) matches.push(clean);
  }
  for (const m of text.matchAll(new RegExp(EXCLUSIONARY_LANGUAGE_RE.source, "gi"))) {
    const clean = m[0].trim();
    if (!matches.includes(clean)) matches.push(clean);
  }
  return matches;
}

/**
 * Detect technical, developer, or video-production jargon inappropriate for newcomer audiences.
 */
export function detectAudienceJargon(text, targetAudience = DEFAULT_TARGET_AUDIENCE) {
  const resolved = normalizeTargetAudience(targetAudience);
  const pattern =
    resolved === "general-public"
      ? GENERAL_PUBLIC_JARGON_RE
      : resolved === "end-users"
        ? END_USER_JARGON_RE
        : null;
  if (!pattern || typeof text !== "string" || !text.trim()) return [];
  const found = [];
  for (const match of text.match(pattern) || []) {
    const clean = match.toLowerCase();
    if (!found.includes(clean)) found.push(clean);
  }
  return found;
}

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

/**
 * Lint spoken narration for common "AI-slop" tells: buzzword clichés, generic openers,
 * robotic zero-contraction prose, raw URLs/markdown in TTS copy, and monotonous cadence.
 */
export function lintScriptQuality(
  scriptOrSegments,
  {
    forbiddenPhrases = DEFAULT_AI_CLICHES,
    checkGenericOpener = true,
    requireContractionsWhenWordsAtLeast = 55,
    maxMonotoneSentenceRun = 4,
    targetAudience = DEFAULT_TARGET_AUDIENCE
  } = {}
) {
  const resolvedAudience = normalizeTargetAudience(targetAudience);
  const segments = Array.isArray(scriptOrSegments)
    ? scriptOrSegments
    : Array.isArray(scriptOrSegments?.segments)
      ? scriptOrSegments.segments
      : Array.isArray(scriptOrSegments?.scenes)
        ? scriptOrSegments.scenes
        : [];

  const issues = [];
  const warnings = [];
  const cleanPhrases = (Array.isArray(forbiddenPhrases) ? forbiddenPhrases : [])
    .map((p) => String(p || "").trim())
    .filter(Boolean);

  const allTexts = [];
  const allSentences = [];

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    const segId = seg?.id || `seg_${String(i + 1).padStart(2, "0")}`;
    const text = String(seg?.text ?? seg?.narration ?? "").trim();
    if (!text) continue;
    allTexts.push(text);

    const lower = text.toLowerCase();
    for (const phrase of cleanPhrases) {
      if (lower.includes(phrase.toLowerCase())) {
        issues.push({
          code: "cliche_phrase",
          segmentId: segId,
          phrase,
          message: `Segment "${segId}" contains cliché phrase "${phrase}".`
        });
      }
    }

    if (RAW_MARKUP_RE.test(text)) {
      issues.push({
        code: "raw_markup_in_speech",
        segmentId: segId,
        message: `Segment "${segId}" contains raw URL or markdown syntax unsuitable for TTS.`
      });
    }

    if (i === 0 && checkGenericOpener && GENERIC_OPENER_RE.test(text)) {
      warnings.push({
        code: "generic_opener",
        segmentId: segId,
        message: `Opening segment "${segId}" starts with a generic filler intro instead of an immediate hook.`
      });
    }

    for (const sentence of text.split(/[.!?]+/).map((s) => s.trim()).filter(Boolean)) {
      const wc = sentence.split(/\s+/).filter(Boolean).length;
      if (wc > 0) allSentences.push(wc);
    }
  }

  const combined = allTexts.join(" ");
  const totalWords = combined ? combined.split(/\s+/).filter(Boolean).length : 0;
  if (totalWords >= requireContractionsWhenWordsAtLeast && !CONTRACTION_RE.test(combined)) {
    warnings.push({
      code: "zero_contractions",
      message: "Script uses zero natural contractions across narration; add conversational contractions to avoid stiff TTS phrasing."
    });
  }

  if (allSentences.length >= maxMonotoneSentenceRun) {
    let run = 1;
    const bandOf = (wc) => (wc <= 6 ? "short" : wc <= 14 ? "medium" : "long");
    for (let i = 1; i < allSentences.length; i += 1) {
      if (bandOf(allSentences[i]) === bandOf(allSentences[i - 1])) {
        run += 1;
        if (run >= maxMonotoneSentenceRun) {
          warnings.push({
            code: "monotone_cadence",
            message: `${run} consecutive sentences fall into the same length band; vary short punchy lines with concrete detail lines.`
          });
          break;
        }
      } else {
        run = 1;
      }
    }
  }

  const jargonTerms = detectAudienceJargon(combined, resolvedAudience);
  if (jargonTerms.length > 0) {
    const label = AUDIENCE_PROFILES[resolvedAudience]?.label || resolvedAudience;
    warnings.push({
      code: "excessive_jargon",
      targetAudience: resolvedAudience,
      terms: jargonTerms,
      message: `Script contains jargon (${jargonTerms.join(", ")}) for target audience "${label}"; rewrite for someone who has never used the tool before in clear everyday language.`
    });
  }

  const telegraphicClips = detectTelegraphicPhrasing(combined);
  for (const clip of telegraphicClips) {
    if (EXCLUSIONARY_LANGUAGE_RE.test(clip)) {
      warnings.push({
        code: "exclusionary_language_label",
        phrase: clip,
        message: `Avoid language-exclusionary phrasing ("${clip}"); describe clear, audience-tailored everyday language so viewers in any language aren't alienated and multi-audience capabilities aren't narrowed.`
      });
    } else {
      warnings.push({
        code: "telegraphic_shorthand",
        phrase: clip,
        message: `Avoid clipped shorthand ("${clip}"); write a complete, natural sentence without dropping words.`
      });
    }
  }

  return { ok: issues.length === 0, totalWords, targetAudience: resolvedAudience, jargonFound: jargonTerms, issues, warnings };
}
