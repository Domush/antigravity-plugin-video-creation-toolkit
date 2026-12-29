/**
 * Content-agnostic, profile-driven production quality gate.
 * Enforces audience jargon bans, forbidden phrases, natural spoken rules,
 * canonical caption parity, theme preset rotation uniqueness, and storyboard hygiene.
 */
import fs from "node:fs";
import path from "node:path";
import { normalizeAlignToken } from "./caption-projection.js";
import { buildPhraseRegex, checkScopedForbiddenPhrases, hasSpokenPathOrUrl } from "./editorial-gate.js";

export const DEFAULT_MIN_CAPTION_PARITY = 0.98;

export const DEFAULT_END_USER_BANNED_JARGON = Object.freeze([
  "FTS5", "BM25", "Trigram", "reciprocal rank fusion", "AST", "Semgrep",
  "Ed25519", "zip-slip", "PreToolUse", "PreInvocation", "stdio", "AUX_PANE",
  "node:sqlite", "SQLite", "ETag", "symlink", "symlinks", "SHA-256",
  "40-character", "40-char", "JSON", "daemon", "mutex", "stdin", "stdout",
  "stderr", "regex", "glob", "MCP", "CLI", "SDK", "OAuth", "PKCE",
  "LUFS", "dBTP", "CRLF", "UTF-8 BOM", "API"
]);

const NON_TECHNICAL_AUDIENCE_RE =
  /\b(?:end[-_\s]?users?|general(?:[-_\s]?public)?|beginners?|everyday|consumers?|newcomers?|non[-_\s]?technical|laypersons?|everyone|public|novices?)\b/i;
const TECHNICAL_AUDIENCE_EXACT = new Set(["technical", "experts", "developers", "engineers", "specialists"]);
const SPOKEN_URL_EXTRA_RE = /(?:https?:\/\/|\.github\.io\b|\bnpx\s+[a-z0-9@/_-]+)/i;
const SPOKEN_VERSION_POINT_RE = /\bversion\s+\d+\s+point\s+\d+\b/i;
const SPOKEN_VERSION_DIGIT_RE = /\bversion\s+\d+(?:\.\d+)*\b/i;
const ZERO_NEXT_WORD_RE = /\bzero\s+([a-z][a-z-]*)\b/gi;
const SETUP_BEAT_RE = /(?:^|[_-\s])setup(?:$|[_-\s])/i;

const ZERO_NON_NOUN_FOLLOWERS = new Set([
  "to", "and", "or", "in", "on", "at", "of", "for", "is", "was", "are", "were",
  "be", "has", "have", "had", "can", "will", "would", "should", "could",
  "plus", "minus", "times", "divided", "equals", "percent", "point", "dot",
  "degrees", "because", "when", "if", "then", "so", "but", "that", "which",
  "as", "by", "with", "from", "into", "until", "while", "means", "gives", "returns"
]);

function normalizeKey(value) {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim();
}

function normalizeTermSet(terms) {
  const out = new Set();
  for (const raw of Array.isArray(terms) ? terms : []) {
    if (typeof raw === "string" && raw.trim()) out.add(raw.trim().toLowerCase());
  }
  return out;
}

function extractScriptSegments(script) {
  if (Array.isArray(script)) return script;
  if (script && typeof script === "object") {
    if (Array.isArray(script.segments)) return script.segments;
    if (Array.isArray(script.scenes)) return script.scenes;
  }
  return [];
}

function extractStoryboardEntries(storyboard, chapters) {
  if (Array.isArray(chapters) && chapters.length > 0) return chapters;
  if (Array.isArray(storyboard)) return storyboard;
  if (storyboard && typeof storyboard === "object") {
    if (Array.isArray(storyboard.chapters)) return storyboard.chapters;
    if (Array.isArray(storyboard.shots)) return storyboard.shots;
    if (Array.isArray(storyboard.scenes)) return storyboard.scenes;
  }
  return [];
}

function tokenizeCanonicalText(text) {
  return String(text ?? "").split(/\s+/).map((tok) => normalizeAlignToken(tok)).filter(Boolean);
}

function computeTokenParity(scriptTokens, captionTokens) {
  if (scriptTokens.length === 0 && captionTokens.length === 0) return 1;
  if (scriptTokens.length === 0 || captionTokens.length === 0) return 0;
  const counts = new Map();
  for (const tok of scriptTokens) counts.set(tok, (counts.get(tok) || 0) + 1);
  let matched = 0;
  for (const tok of captionTokens) {
    const remaining = counts.get(tok) || 0;
    if (remaining > 0) {
      matched += 1;
      counts.set(tok, remaining - 1);
    }
  }
  return matched / Math.max(scriptTokens.length, captionTokens.length);
}

function getEffectiveBannedJargon(profileScript, bannedJargonOverride, allowedTermsOverride) {
  const allowed = normalizeTermSet([
    ...(Array.isArray(profileScript?.allowedTerms) ? profileScript.allowedTerms : []),
    ...(Array.isArray(allowedTermsOverride) ? allowedTermsOverride : [])
  ]);
  const base = Array.isArray(bannedJargonOverride)
    ? bannedJargonOverride
    : Array.isArray(profileScript?.bannedJargon)
      ? [...DEFAULT_END_USER_BANNED_JARGON, ...profileScript.bannedJargon]
      : [...DEFAULT_END_USER_BANNED_JARGON];
  const seen = new Set();
  const terms = [];
  for (const raw of base) {
    if (typeof raw !== "string") continue;
    const clean = raw.trim();
    const lower = clean.toLowerCase();
    if (!clean || allowed.has(lower) || seen.has(lower)) continue;
    seen.add(lower);
    terms.push(clean);
  }
  return terms;
}

/**
 * Determine whether a targetAudience label represents non-technical viewers.
 */
export function isNonTechnicalAudience(targetAudience) {
  if (typeof targetAudience !== "string") return false;
  const clean = targetAudience.trim().toLowerCase();
  if (!clean || TECHNICAL_AUDIENCE_EXACT.has(clean)) return false;
  return NON_TECHNICAL_AUDIENCE_RE.test(clean);
}

function checkForbiddenPhrases({ script, segments, forbiddenRaw, pushViolation }) {
  if (!Array.isArray(forbiddenRaw) || forbiddenRaw.length === 0) return;
  const narrationRules = checkScopedForbiddenPhrases(forbiddenRaw, { scope: "narration" });
  const titleRules = checkScopedForbiddenPhrases(forbiddenRaw, { scope: "title" });
  const hookRules = checkScopedForbiddenPhrases(forbiddenRaw, { scope: "hook" });
  const allRules = checkScopedForbiddenPhrases(forbiddenRaw, { scope: "all" });
  const checkText = (text, rules, location) => {
    if (!text) return;
    for (const entry of rules) {
      if (entry.severity === "warn") continue;
      if (buildPhraseRegex(entry.phrase).test(text)) {
        pushViolation("forbidden_phrase", "profile_forbidden_phrases", location, `${location} contains forbidden phrase "${entry.phrase}".`);
      }
    }
  };
  if (script && typeof script === "object" && !Array.isArray(script)) {
    checkText(String(script.title ?? "").trim(), titleRules, "script.title");
    checkText(String(script.brand ?? "").trim(), allRules, "script.brand");
  }
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i] || {};
    const segId = String(seg.id || seg.segmentId || `seg_${i + 1}`).trim();
    const isHook = /^(?:hook|intro)(?:$|[_\-\s\d])/i.test(segId) || String(seg.type || "").toLowerCase() === "hook";
    checkText(String(seg.title ?? "").trim(), titleRules, `${segId}.title`);
    checkText(String(seg.narration ?? seg.text ?? "").trim(), isHook ? hookRules : narrationRules, `${segId}.narration`);
  }
}

function checkSpokenRulesForSegment({ segId, seg, narration, allowZeroAsDigit, noVersionOnSetupBeat, pushViolation }) {
  if (SPOKEN_URL_EXTRA_RE.test(narration) || hasSpokenPathOrUrl(narration)) {
    pushViolation("spoken_url_or_command", "natural_spoken", `${segId}.narration`, `${segId}.narration contains a raw URL, path, or npx command unsuitable for speech.`);
  }
  ZERO_NEXT_WORD_RE.lastIndex = 0;
  let zeroMatch = ZERO_NEXT_WORD_RE.exec(narration);
  while (zeroMatch !== null) {
    if (!(allowZeroAsDigit && ZERO_NON_NOUN_FOLLOWERS.has(zeroMatch[1].toLowerCase()))) {
      pushViolation("spoken_zero_noun", "natural_spoken", `${segId}.narration`, `${segId}.narration uses "zero ${zeroMatch[1]}"; prefer "no ${zeroMatch[1]}".`);
      break;
    }
    zeroMatch = ZERO_NEXT_WORD_RE.exec(narration);
  }
  if (SPOKEN_VERSION_POINT_RE.test(narration)) {
    pushViolation("spoken_version_point", "natural_spoken", `${segId}.narration`, `${segId}.narration speaks "point" inside a version number (say e.g. "version 2 1" or drop the decimal).`);
  }
  if (noVersionOnSetupBeat) {
    const beatName = `${segId} ${String(seg?.beat ?? seg?.role ?? seg?.title ?? "")}`;
    if (SETUP_BEAT_RE.test(beatName) && SPOKEN_VERSION_DIGIT_RE.test(narration)) {
      pushViolation("version_on_setup_beat", "natural_spoken", `${segId}.narration`, `${segId}.narration mentions a version number on the setup beat.`);
    }
  }
}

function checkCaptionParity({ segments, wordsData, requireCanonicalCaptions, minCaptionParity, pushViolation, metrics }) {
  if (!wordsData) {
    if (requireCanonicalCaptions) {
      pushViolation("missing_canonical_captions", "canonical_captions", "wordsData", "Canonical projected caption timing data (wordsData) is required.");
    }
    return;
  }
  if (wordsData.canonicalProjected !== true) {
    pushViolation("raw_whisper_captions", "canonical_captions", "wordsData.canonicalProjected", "wordsData.canonicalProjected must be true (raw Whisper transcripts are rejected).");
  }
  const captionTokens = [];
  for (const entry of Array.isArray(wordsData.words) ? wordsData.words : []) {
    if (!entry) continue;
    captionTokens.push(...tokenizeCanonicalText(typeof entry === "string" ? entry : (entry.displayText ?? entry.word ?? entry.text ?? "")));
  }
  const scriptTokens = [];
  for (const seg of segments) {
    scriptTokens.push(...tokenizeCanonicalText(seg?.displayText || seg?.narration || seg?.text || ""));
  }
  const parity = computeTokenParity(scriptTokens, captionTokens);
  metrics.scriptTokenCount = scriptTokens.length;
  metrics.captionTokenCount = captionTokens.length;
  metrics.captionParity = Number(parity.toFixed(4));
  if (parity < minCaptionParity) {
    pushViolation("caption_parity_below_threshold", "canonical_captions", "wordsData.words", `Caption token parity ${(parity * 100).toFixed(2)}% is below required ${(minCaptionParity * 100).toFixed(2)}%.`);
  }
}

function checkThemeRotation({ themePresetId, siblingThemes, allowedThemes, rotationMode, requireDistinctTheme, pushViolation }) {
  if (!requireDistinctTheme && !Array.isArray(siblingThemes) && !Array.isArray(allowedThemes)) return;
  const cleanTheme = typeof themePresetId === "string" ? themePresetId.trim() : "";
  if (!cleanTheme) {
    pushViolation("missing_theme_preset", "theme_uniqueness", "themePresetId", "themePresetId is required for round-robin theme rotation checks.");
    return;
  }
  const targetLower = cleanTheme.toLowerCase();
  if (Array.isArray(allowedThemes) && allowedThemes.length > 0) {
    const allowedSet = new Set(allowedThemes.map((t) => String(t).trim().toLowerCase()).filter(Boolean));
    if (!allowedSet.has(targetLower)) {
      pushViolation("invalid_theme_preset", "theme_uniqueness", "themePresetId", `themePresetId "${cleanTheme}" is not in allowedThemes.`);
    }
  }
  if (Array.isArray(siblingThemes) && siblingThemes.length > 0) {
    const siblings = siblingThemes.map((t) => String(t ?? "").trim().toLowerCase()).filter(Boolean);
    if (rotationMode === "adjacent") {
      if (siblings[siblings.length - 1] === targetLower) {
        pushViolation("adjacent_duplicate_theme", "theme_uniqueness", "themePresetId", `themePresetId "${cleanTheme}" repeats the adjacent video's theme preset.`);
      }
    } else if (siblings.includes(targetLower)) {
      pushViolation("duplicate_theme_preset", "theme_uniqueness", "themePresetId", `themePresetId "${cleanTheme}" collides with a sibling video's theme preset.`);
    }
  }
}

function checkStoryboardHygiene({ entries, pushViolation }) {
  if (!Array.isArray(entries) || entries.length === 0) return;
  let prevLayout = null;
  const seenScreenshots = new Map();
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i] || {};
    const loc = String(entry.id || entry.segmentId || `chapter_${i + 1}`).trim();
    const layout = typeof entry.layout === "string" && entry.layout.trim() ? entry.layout.trim().toLowerCase() : null;
    if (layout && prevLayout && layout === prevLayout) {
      pushViolation("adjacent_identical_layout", "storyboard_hygiene", `${loc}.layout`, `${loc} uses the same layout "${entry.layout}" as the immediately preceding entry.`);
    }
    prevLayout = layout;
    const rawShot = typeof entry.screenshot === "string" ? entry.screenshot : entry.screenshot?.fileName || entry.imagePath || "";
    const shotKey = String(rawShot).trim().toLowerCase();
    if (shotKey) {
      if (seenScreenshots.has(shotKey)) {
        pushViolation("duplicate_screenshot", "storyboard_hygiene", `${loc}.screenshot`, `${loc} reuses screenshot "${rawShot}" already used in "${seenScreenshots.get(shotKey)}".`);
      } else {
        seenScreenshots.set(shotKey, loc);
      }
    }
    const kickerNorm = normalizeKey(entry.kicker);
    const titleNorm = normalizeKey(entry.title ?? entry.headline);
    if (kickerNorm && titleNorm && kickerNorm === titleNorm) {
      pushViolation("kicker_title_overlap", "storyboard_hygiene", `${loc}.kicker`, `${loc} kicker "${entry.kicker}" overlaps identically with title "${entry.title ?? entry.headline}".`);
    }
  }
}

/**
 * Run the full content-agnostic production gate over script, captions, theme rotation, and storyboard inputs.
 */
export function runProductionGate({
  profile = null, script = null, wordsData = null, storyboard = null, chapters = null,
  themePresetId = null, siblingThemes = null, allowedThemes = null, rotationMode = "unique",
  requireDistinctTheme = false, requireCanonicalCaptions = false, minCaptionParity = DEFAULT_MIN_CAPTION_PARITY,
  strictJargon = false, bannedJargon = null, allowedTerms = null, checkSpokenRules = null,
  allowZeroAsDigit = null, noVersionOnSetupBeat = null
} = {}) {
  if (typeof minCaptionParity !== "number" || !Number.isFinite(minCaptionParity) || minCaptionParity < 0 || minCaptionParity > 1) {
    throw new RangeError(`minCaptionParity must be a finite number in [0, 1] (got "${minCaptionParity}")`);
  }
  const profileScript = profile?.editorial?.script && typeof profile.editorial.script === "object" ? profile.editorial.script : {};
  const targetAudience = profileScript.targetAudience ?? null;
  const segments = extractScriptSegments(script);
  const storyboardEntries = extractStoryboardEntries(storyboard, chapters);
  const violations = [];
  const pushViolation = (code, rule, location, message) => violations.push({ code, rule, location, message });
  const enforceJargon = strictJargon === true || isNonTechnicalAudience(targetAudience);
  const activeJargonTerms = enforceJargon ? getEffectiveBannedJargon(profileScript, bannedJargon, allowedTerms) : [];
  const effectiveSpokenRules = checkSpokenRules !== null ? Boolean(checkSpokenRules) : profileScript.checkSpokenRules !== false;
  const effectiveAllowZero = allowZeroAsDigit !== null ? Boolean(allowZeroAsDigit) : profileScript.allowZeroAsDigit !== false;
  const effectiveNoVersionSetup = noVersionOnSetupBeat !== null ? Boolean(noVersionOnSetupBeat) : Boolean(profileScript.noVersionOnSetupBeat);

  const metrics = {
    segmentCount: segments.length, storyboardEntryCount: storyboardEntries.length,
    targetAudience: targetAudience || null, jargonEnforced: enforceJargon,
    captionParity: null, scriptTokenCount: 0, captionTokenCount: 0
  };

  if (enforceJargon && activeJargonTerms.length > 0) {
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i] || {};
      const segId = String(seg.id || seg.segmentId || `seg_${i + 1}`).trim();
      const narration = String(seg.narration ?? seg.text ?? "").trim();
      if (!narration) continue;
      for (const term of activeJargonTerms) {
        if (buildPhraseRegex(term).test(narration)) {
          pushViolation("banned_jargon", "audience_jargon", `${segId}.narration`, `${segId}.narration uses banned jargon "${term}" for audience "${targetAudience || "non-technical"}".`);
        }
      }
    }
  }

  checkForbiddenPhrases({ script, segments, forbiddenRaw: profileScript.forbiddenPhrases, pushViolation });

  if (effectiveSpokenRules) {
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i] || {};
      const segId = String(seg.id || seg.segmentId || `seg_${i + 1}`).trim();
      const narration = String(seg.narration ?? seg.text ?? "").trim();
      if (!narration) continue;
      checkSpokenRulesForSegment({ segId, seg, narration, allowZeroAsDigit: effectiveAllowZero, noVersionOnSetupBeat: effectiveNoVersionSetup, pushViolation });
    }
  }

  checkCaptionParity({ segments, wordsData, requireCanonicalCaptions: Boolean(requireCanonicalCaptions), minCaptionParity, pushViolation, metrics });
  checkThemeRotation({ themePresetId, siblingThemes, allowedThemes, rotationMode, requireDistinctTheme: Boolean(requireDistinctTheme), pushViolation });
  checkStoryboardHygiene({ entries: storyboardEntries, pushViolation });

  return { ok: violations.length === 0, violations, metrics };
}

/**
 * Run the production gate and throw a typed error (`VCT_PRODUCTION_GATE_FAILED`) on any violation.
 */
export function assertProductionGate(input = {}) {
  const result = runProductionGate(input);
  if (!result.ok) {
    const summary = result.violations.map((v) => `[${v.code}] ${v.location}: ${v.message}`).join("; ");
    const err = new Error(`Production gate failed with ${result.violations.length} violation(s): ${summary}`);
    err.code = "VCT_PRODUCTION_GATE_FAILED";
    err.violations = result.violations;
    err.metrics = result.metrics;
    throw err;
  }
  return result;
}

function readOptionalJsonFile(filePath, label) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${label} ("${filePath}"): ${err.message}`, { cause: err });
  }
}

/**
 * Load available script, caption words, and storyboard artifacts from a VCT video directory
 * and evaluate `runProductionGate`. Skips cleanly when no artifacts exist unless `requireGate` is true.
 */
export function runVideoDirProductionGate({
  paths = null, profile = null, script = undefined, storyboard = undefined, wordsData = undefined,
  themePresetId = null, siblingThemes = null, allowedThemes = null,
  requireGate = false, skip = false, throwOnFailure = false
} = {}) {
  if (skip) {
    return { skipped: true, hasArtifacts: false, ok: true, violations: [], metrics: null, warning: "Production gate was explicitly skipped (skipProductionGate: true)." };
  }
  const videoDir = paths?.videoDir || null;
  const voiceoverDir = paths?.voiceoverDir || null;
  const scriptPath = paths?.scriptPath || (videoDir ? path.join(videoDir, "script.json") : null);
  const storyboardPath = paths?.storyboardPath || (videoDir ? path.join(videoDir, "storyboard.json") : null);
  const wordsPath = voiceoverDir && fs.existsSync(path.join(voiceoverDir, "words.json"))
    ? path.join(voiceoverDir, "words.json")
    : videoDir && fs.existsSync(path.join(videoDir, "words.json"))
      ? path.join(videoDir, "words.json")
      : null;

  const resolvedScript = script !== undefined ? script : readOptionalJsonFile(scriptPath, "script.json");
  const resolvedWords = wordsData !== undefined ? wordsData : readOptionalJsonFile(wordsPath, "words.json");
  const resolvedStoryboard = storyboard !== undefined ? storyboard : readOptionalJsonFile(storyboardPath, "storyboard.json");
  const hasArtifacts = Boolean(resolvedScript || resolvedWords);
  if (!hasArtifacts && !requireGate) {
    return { skipped: true, hasArtifacts: false, ok: true, violations: [], metrics: null, warning: null };
  }
  const resolvedTheme = themePresetId
    ?? (typeof profile?.theme?.presetId === "string" ? profile.theme.presetId : null)
    ?? (typeof profile?.theme?.id === "string" ? profile.theme.id : null);
  const input = {
    profile, script: resolvedScript, wordsData: resolvedWords, storyboard: resolvedStoryboard,
    themePresetId: resolvedTheme, siblingThemes, allowedThemes,
    requireCanonicalCaptions: Boolean(requireGate)
  };
  const result = throwOnFailure ? assertProductionGate(input) : runProductionGate(input);
  return { skipped: false, hasArtifacts, ...result, warning: null };
}
