/**
 * Non-destructive learned-rules auditor and deduplication planner.
 * Detects exact duplicates, near duplicates (Jaccard similarity), scope overlaps,
 * and deterministic contradictions across learned rule records.
 */

export const DEFAULT_NEAR_DUPLICATE_THRESHOLD = 0.72;

const LANGUAGE_NAMES = Object.freeze([
  "english", "spanish", "french", "german", "japanese", "chinese", "mandarin",
  "korean", "portuguese", "italian", "hindi", "arabic", "russian", "dutch",
  "polish", "turkish", "vietnamese", "thai", "swedish", "indonesian"
]);
const LANGUAGE_CONTEXT_RE = /\b(?:language|speak|spoken|narrat(?:e|ion|or)|script|write|voice|voiceover|caption|subtitle|only|always|must\s+be|use|in)\b/i;
const LANGUAGE_TOKEN_RE = new RegExp(`\\b(?:${LANGUAGE_NAMES.join("|")})\\b`, "gi");
const QUOTED_PHRASE_RE = /"[^"]*"|\u201c[^\u201d]*\u201d/g;
const PARENTHETICAL_EXAMPLE_RE = /\(\s*(?:for example|e\.g\.|such as|like|or refer to|never refer to)\b[^)]*\)/gi;
const NEGATED_LANG_CLAUSE_RE = /\b(?:never|do not|don't|avoid)\s+(?:use|say|write|mention|refer to)\b[^.;,)]*/gi;
const NON_LANG_PREFIX_RE = new RegExp(`\\bnon-(?:${LANGUAGE_NAMES.join("|")})\\b`, "gi");
const NEGATIVE_TEMPLATE_RE = /\b(?:no|avoid|never\s+use|ban|forbid|without|don'?t\s+use|do\s+not\s+use)\s+(?:a\s+|any\s+|the\s+)?(?:templates?|slotted\s+templates?)\b/i;
const MANDATORY_SLOT_RE = /\b(?:mandatory|required|must\s+use|always\s+use)\b[^.!?;]{0,40}\b(?:slots?|templates?)\b|\b(?:slots?|templates?)\b[^.!?;]{0,20}\b(?:is|are)\s+(?:mandatory|required)\b/i;

const CAP_SUBJECTS = "shot|shots|hook|intro|outro|video|videos|clip|clips|title|titles|caption|captions|subtitle|subtitles|sentence|sentences|script|narration|segment|segments|scene|scenes|line|lines|pause|pauses";
const BOUND_KW = "max(?:imum)?|cap(?:ped)?(?:\\s+at)?|under|at\\s+most|no\\s+more\\s+than|limit(?:ed)?\\s+to|min(?:imum)?|at\\s+least|no\\s+less\\s+than";
const SUFFIX_SUBJ = `(?:\\s+(?:per|for|on|of|in)\\s+(?:a\\s+|the\\s+|each\\s+)?(${CAP_SUBJECTS}))?`;
const DURATION_CAP_RE = new RegExp(`\\b(${BOUND_KW})\\s+(\\d+(?:\\.\\d+)?)\\s*(s|sec|secs|second|seconds|min|mins|minute|minutes)\\b${SUFFIX_SUBJ}`, "gi");
const WORD_CAP_RE = new RegExp(`\\b(${BOUND_KW})\\s+(\\d+(?:\\.\\d+)?)\\s*(words?|wpm)\\b${SUFFIX_SUBJ}`, "gi");
const INFIX_SUBJ = `(?:(?:a|the|each)\\s+)?(${CAP_SUBJECTS})(?:\\s+(?:length|duration|count|limit|cap))?`;
const INFIX_DURATION_CAP_RE = new RegExp(`\\b(cap|limit)\\s+${INFIX_SUBJ}\\s+(?:at|to)\\s+(\\d+(?:\\.\\d+)?)\\s*(s|sec|secs|second|seconds|min|mins|minute|minutes)\\b`, "gi");
const INFIX_WORD_CAP_RE = new RegExp(`\\b(cap|limit)\\s+${INFIX_SUBJ}\\s+(?:at|to)\\s+(\\d+(?:\\.\\d+)?)\\s*(words?|wpm)\\b`, "gi");
const PRE_SUBJECT_RE = new RegExp(`\\b(${CAP_SUBJECTS})\\b(?:\\s+(?:length|duration|count|limit|cap|must\\s+be|should\\s+be|is|are))?\\s*$`, "i");

function assertPositiveSafeId(id, label) {
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
    throw new TypeError(`${label}: expected a positive safe integer ID, got ${String(id)}`);
  }
  return id;
}

function normalizeRuleText(text) {
  return text.toLowerCase().replace(/[^\p{L}\p{N}\s]+/gu, " ").replace(/\s+/g, " ").trim();
}

function computeJaccardSimilarity(setA, setB) {
  if (setA.size === 0 && setB.size === 0) return 0;
  let intersection = 0;
  const [smaller, larger] = setA.size <= setB.size ? [setA, setB] : [setB, setA];
  for (const token of smaller) {
    if (larger.has(token)) intersection += 1;
  }
  const union = setA.size + setB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function normalizeRuleRecord(rule, index) {
  if (rule === null || typeof rule !== "object" || Array.isArray(rule)) {
    throw new TypeError(`auditLearnedRules: rules[${index}] must be a plain object`);
  }
  const id = assertPositiveSafeId(rule.id, `auditLearnedRules: rules[${index}].id`);
  const rawText = rule.rule_text ?? rule.rule ?? rule.text;
  if (typeof rawText !== "string" || !rawText.trim()) {
    throw new TypeError(`auditLearnedRules: rules[${index}] must include a non-empty string rule_text`);
  }
  if (rule.scope !== undefined && rule.scope !== null && typeof rule.scope !== "string") {
    throw new TypeError(`auditLearnedRules: rules[${index}].scope must be a string`);
  }
  const scope = typeof rule.scope === "string" && rule.scope.trim() ? rule.scope.trim().toLowerCase() : "project";
  const rawSeriesId = rule.series_id ?? rule.seriesId ?? null;
  if (rawSeriesId !== null && typeof rawSeriesId !== "string") {
    throw new TypeError(`auditLearnedRules: rules[${index}].series_id must be a string or null`);
  }
  const seriesId = rawSeriesId && rawSeriesId.trim() ? rawSeriesId.trim().toLowerCase() : null;
  const text = rawText.trim();
  const normalized = normalizeRuleText(text);
  return {
    id,
    scope,
    seriesId,
    scopeKey: scope === "series" ? `series:${seriesId || ""}` : scope,
    category: typeof rule.category === "string" && rule.category.trim() ? rule.category.trim().toLowerCase() : "general",
    text,
    normalized,
    tokens: normalized ? new Set(normalized.split(" ").filter(Boolean)) : new Set()
  };
}

function stripNonDirectiveLanguageText(text) {
  return text
    .replace(QUOTED_PHRASE_RE, " ")
    .replace(PARENTHETICAL_EXAMPLE_RE, " ")
    .replace(NEGATED_LANG_CLAUSE_RE, " ")
    .replace(NON_LANG_PREFIX_RE, " ");
}

function extractLanguageDirectives(text) {
  const cleaned = stripNonDirectiveLanguageText(text);
  if (!LANGUAGE_CONTEXT_RE.test(cleaned)) return new Set();
  const langs = new Set();
  for (const match of cleaned.matchAll(LANGUAGE_TOKEN_RE)) {
    const lang = match[0].toLowerCase();
    langs.add(lang === "mandarin" ? "chinese" : lang);
  }
  return langs;
}

function resolveSubject(text, matchIndex, explicitSubject) {
  const raw = explicitSubject || PRE_SUBJECT_RE.exec(text.slice(Math.max(0, matchIndex - 32), matchIndex))?.[1];
  if (!raw) return "general";
  const s = raw.toLowerCase();
  return s.endsWith("s") && s !== "wpm" ? s.slice(0, -1) : s;
}

function extractNumericCaps(text) {
  const caps = [];
  const parseMatches = (re, resolveMetric) => {
    for (const match of text.matchAll(re)) {
      const rawVal = Number.parseFloat(match[2]);
      if (!Number.isFinite(rawVal)) continue;
      const bound = /^(?:min|at\s+least|no\s+less)/i.test(match[1]) ? "min" : "max";
      const { metric, value } = resolveMetric(match[3], rawVal);
      caps.push({ metric, bound, value, subject: resolveSubject(text, match.index ?? 0, match[4]), raw: match[0] });
    }
  };
  const parseInfixMatches = (re, resolveMetric) => {
    for (const match of text.matchAll(re)) {
      const rawVal = Number.parseFloat(match[3]);
      if (!Number.isFinite(rawVal)) continue;
      const { metric, value } = resolveMetric(match[4], rawVal);
      caps.push({ metric, bound: "max", value, subject: resolveSubject(text, match.index ?? 0, match[2]), raw: match[0] });
    }
  };
  const durationMetric = (unit, val) => ({ metric: "duration_sec", value: /^min/i.test(unit) ? val * 60 : val });
  const wordMetric = (unit, val) => ({ metric: unit.toLowerCase() === "wpm" ? "wpm" : "words", value: val });
  parseMatches(DURATION_CAP_RE, durationMetric);
  parseMatches(WORD_CAP_RE, wordMetric);
  parseInfixMatches(INFIX_DURATION_CAP_RE, durationMetric);
  parseInfixMatches(INFIX_WORD_CAP_RE, wordMetric);
  return caps;
}

function detectPairContradictions(a, b, langsA, langsB, capsA, capsB) {
  const found = [];
  if ((NEGATIVE_TEMPLATE_RE.test(a.text) && MANDATORY_SLOT_RE.test(b.text)) || (NEGATIVE_TEMPLATE_RE.test(b.text) && MANDATORY_SLOT_RE.test(a.text))) {
    found.push({
      kind: "template_directive",
      ids: [a.id, b.id],
      scopes: [a.scope, b.scope],
      detail: "Conflicting template/slot rules: one forbids templates while the other requires mandatory slots/templates.",
      rules: [a.text, b.text]
    });
  }
  if (a.scopeKey !== b.scopeKey) return found;

  if (langsA.size > 0 && langsB.size > 0 && ![...langsA].some((lang) => langsB.has(lang))) {
    found.push({
      kind: "language_conflict",
      ids: [a.id, b.id],
      scopes: [a.scope, b.scope],
      detail: `Conflicting language requirements in scope "${a.scope}": [${[...langsA].join(", ")}] vs [${[...langsB].join(", ")}].`,
      rules: [a.text, b.text]
    });
  }

  for (const capA of capsA) {
    const capConflict = capsB.find((capB) => {
      if (capA.metric !== capB.metric || capA.subject !== capB.subject) return false;
      if (capA.bound === "max" && capB.bound === "max") return Math.abs(capA.value - capB.value) > 1e-6;
      const minCap = capA.bound === "min" ? capA : capB.bound === "min" ? capB : null;
      const maxCap = capA.bound === "max" ? capA : capB.bound === "max" ? capB : null;
      return Boolean(minCap && maxCap && minCap.value > maxCap.value + 1e-6);
    });
    if (capConflict) {
      found.push({
        kind: "numeric_cap_conflict",
        ids: [a.id, b.id],
        scopes: [a.scope, b.scope],
        detail: `Conflicting ${capA.metric} cap for "${capA.subject}" in scope "${a.scope}": ${capA.bound} ${capA.value} vs ${capConflict.bound} ${capConflict.value}.`,
        rules: [a.text, b.text]
      });
      break;
    }
  }
  return found;
}

/**
 * Analyze learned rules non-destructively for exact duplicates, near duplicates,
 * cross-scope overlaps, and deterministic contradictions.
 */
export function auditLearnedRules(rules, { nearDuplicateThreshold = DEFAULT_NEAR_DUPLICATE_THRESHOLD } = {}) {
  if (!Array.isArray(rules)) {
    throw new TypeError("auditLearnedRules: rules must be an array");
  }
  if (typeof nearDuplicateThreshold !== "number" || !Number.isFinite(nearDuplicateThreshold) || nearDuplicateThreshold < 0 || nearDuplicateThreshold > 1) {
    throw new RangeError(`auditLearnedRules: nearDuplicateThreshold must be a finite number in [0, 1], got ${String(nearDuplicateThreshold)}`);
  }

  const normalized = rules.map((rule, idx) => normalizeRuleRecord(rule, idx));
  const langsByIndex = normalized.map((r) => extractLanguageDirectives(r.text));
  const capsByIndex = normalized.map((r) => extractNumericCaps(r.text));
  const exactDuplicates = [];
  const nearDuplicates = [];
  const scopeOverlaps = [];
  const contradictions = [];

  for (let i = 0; i < normalized.length; i += 1) {
    const a = normalized[i];
    for (let j = i + 1; j < normalized.length; j += 1) {
      const b = normalized[j];
      if (a.normalized === b.normalized) {
        if (a.scopeKey === b.scopeKey) {
          exactDuplicates.push({ ids: [a.id, b.id], scope: a.scope, seriesId: a.seriesId, normalizedText: a.normalized, rules: [a.text, b.text] });
        } else {
          scopeOverlaps.push({ ids: [a.id, b.id], scopes: [a.scope, b.scope], seriesIds: [a.seriesId, b.seriesId], normalizedText: a.normalized, rules: [a.text, b.text] });
        }
      } else {
        const similarity = computeJaccardSimilarity(a.tokens, b.tokens);
        if (similarity >= nearDuplicateThreshold) {
          nearDuplicates.push({ ids: [a.id, b.id], scopes: [a.scope, b.scope], similarity: Math.round(similarity * 1000) / 1000, rules: [a.text, b.text] });
        }
      }
      contradictions.push(...detectPairContradictions(a, b, langsByIndex[i], langsByIndex[j], capsByIndex[i], capsByIndex[j]));
    }
  }

  return {
    totalRules: normalized.length,
    exactDuplicates,
    nearDuplicates,
    scopeOverlaps,
    contradictions,
    summary: {
      exactDuplicateCount: exactDuplicates.length,
      nearDuplicateCount: nearDuplicates.length,
      scopeOverlapCount: scopeOverlaps.length,
      contradictionCount: contradictions.length,
      hasIssues: exactDuplicates.length > 0 || nearDuplicates.length > 0 || scopeOverlaps.length > 0 || contradictions.length > 0
    }
  };
}

/**
 * Validate a deduplication removal plan against existing learned rules without mutating state.
 */
export function planRuleDedup(rules, removeIds) {
  if (!Array.isArray(rules)) {
    throw new TypeError("planRuleDedup: rules must be an array");
  }
  if (!Array.isArray(removeIds) || removeIds.length === 0) {
    throw new TypeError("planRuleDedup: removeIds must be a non-empty array of positive safe integers");
  }
  const existingIds = new Set();
  for (let i = 0; i < rules.length; i += 1) {
    const entry = rules[i];
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new TypeError(`planRuleDedup: rules[${i}] must be a plain object`);
    }
    existingIds.add(assertPositiveSafeId(entry.id, `planRuleDedup: rules[${i}].id`));
  }

  const seen = new Set();
  const validatedIds = [];
  for (let i = 0; i < removeIds.length; i += 1) {
    const id = assertPositiveSafeId(removeIds[i], `planRuleDedup: removeIds[${i}]`);
    if (!existingIds.has(id)) {
      throw new Error(`planRuleDedup: unknown rule ID ${id}; not present in provided rules`);
    }
    if (!seen.has(id)) {
      seen.add(id);
      validatedIds.push(id);
    }
  }

  return { removeIds: validatedIds, retainedCount: existingIds.size - validatedIds.length };
}
