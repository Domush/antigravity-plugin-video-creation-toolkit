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
    maxMonotoneSentenceRun = 4
  } = {}
) {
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

  return { ok: issues.length === 0, totalWords, issues, warnings };
}
