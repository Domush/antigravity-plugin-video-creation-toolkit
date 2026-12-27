/**
 * Domain-neutral pre-voice editorial quality and anti-duplication gate.
 * Checks spoken URLs/paths, markup/JSON/HTML-entity/truncation leaks, wall-of-text ceilings,
 * duplicate screenshots/headlines/metric-charts/description fragments across scenes,
 * WPM pacing drift, and profile forbiddenPhrases.
 */

import { FORBIDDEN_PHRASE_SCOPES, FORBIDDEN_PHRASE_SEVERITIES } from "./profile-extensions.js";

const VALID_SCOPE_SET = new Set(FORBIDDEN_PHRASE_SCOPES);
const VALID_SEVERITY_SET = new Set(FORBIDDEN_PHRASE_SEVERITIES);

const SPOKEN_PATH_OR_URL_RE =
  /(?:\\|https?:\/\/|(?<![a-z0-9_.-])@[a-z0-9_.-]+\/[a-z0-9_./-]+|\bpath\/to(?:\/[a-z0-9_.-]+)+|(?<![a-z0-9_.-])\.{1,2}\/[a-z0-9_.-]+|\.(?:ps1|sh|mjs|js|py|ts|json|yaml|yml|toml|bat|cmd)(?![a-z0-9])|(?<![:/@a-z0-9_.-])\/[a-z0-9_.-]+\/[a-z0-9_./-]+)/i;
const RELATIVE_MULTI_PATH_RE = /(?<![:/@a-z0-9_.-])\.?[a-z][a-z0-9_-]*(?:\.[a-z0-9_-]+)*(?:\/\.?[a-z0-9_-]+(?:\.[a-z0-9_-]+)*){2,}\/?/gi;
const ALLOWED_SPOKEN_JS_LIBS_RE = /(?<![\\/.a-zA-Z0-9_-])(?:Chart|Node|Next|Three|D3|Vue|Nuxt|Express|React|Svelte)\.js(?![a-zA-Z0-9_/\\-]|\.[a-zA-Z0-9])/g;
const SPOKEN_SLASH_TERMS = new Set([
  "macos", "mac", "linux", "windows", "win", "ios", "android", "web", "desktop", "mobile", "cloud",
  "cli", "ide", "gui", "tui", "api", "sdk", "html", "css", "js", "ts", "json", "yaml", "sql",
  "http", "https", "read", "write", "create", "update", "delete", "build", "test", "lint", "deploy",
  "run", "start", "stop", "input", "output", "cpu", "gpu", "ram", "ui", "ux", "dev", "prod", "ci", "cd", "qa"
]);

const MARKUP_LEAK_CHECKS = Object.freeze([
  { id: "json_brace_leak", re: /[{}]/, label: 'raw brace/JSON leak ("{" or "}")' },
  { id: "json_key_leak", re: /":/, label: 'raw JSON key-value leak ("\\":")' },
  { id: "markup_paren_star", re: /\(\*/, label: 'raw markup leak ("(*")' },
  { id: "markdown_syntax", re: /(?:```|\*\*|__|\[[^\]]+\]\([^)]+\))/, label: "raw markdown syntax" }
]);
const HTML_ENTITY_LEAK_RE = /&(?:amp|lt|gt|quot|apos|nbsp|mdash|ndash|hellip|#\d+|#x[0-9a-f]+);/i;
const TRUNCATION_RE = /(?:\.{3}|…)/;
const PLACEHOLDER_TERMS = ["tbd", "placeholder", "lorem\\s+ipsum", "to" + "do", "fix" + "me"];
const PLACEHOLDER_ANGLE_TERMS = ["insert", "your", "placeholder", "to" + "do", "name", "title", "slug", "metric"];
const PLACEHOLDER_MARKER_RE = new RegExp(
  `\\b(?:${PLACEHOLDER_TERMS.join("|")})\\b|\\[\\s*insert\\b|<\\s*(?:${PLACEHOLDER_ANGLE_TERMS.join("|")})[^>]*>`,
  "i"
);

const DEFAULT_MAX_SUBTITLE_CHARS = 140;
const WPM_MIN_WORDS = 10;
const WPM_HIGH_FACTOR = 1.45;
const WPM_LOW_FACTOR = 0.55;

function normalizeText(value) {
  return String(value ?? "").toLowerCase().replace(/[^a-z0-9\s]+/g, " ").replace(/\s+/g, " ").trim();
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildPhraseRegex(phrase) {
  const escaped = escapeRegExp(phrase).replace(/\s+/g, "\\s+");
  return new RegExp(`(?<![\\p{L}\\p{N}_+$#])${escaped}(?![\\p{L}\\p{N}_+$#])`, "iu");
}

function countWords(text) {
  const trimmed = String(text ?? "").trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function isSpokenSlashList(token) {
  if (token.endsWith("/")) return false;
  const segments = token.split("/");
  if (segments.every((seg) => seg.length === 1)) return true;
  return segments.every((seg) => SPOKEN_SLASH_TERMS.has(seg.toLowerCase()));
}

/**
 * Return true if spoken narration text contains raw URLs, filesystem paths, or CLI script extensions.
 */
export function hasSpokenPathOrUrl(text) {
  const cleaned = String(text ?? "").replace(ALLOWED_SPOKEN_JS_LIBS_RE, " ");
  if (SPOKEN_PATH_OR_URL_RE.test(cleaned)) return true;
  for (const match of cleaned.matchAll(RELATIVE_MULTI_PATH_RE)) {
    if (!isSpokenSlashList(match[0])) return true;
  }
  return false;
}

/**
 * Extract positive duration in seconds from flexible scene/segment/script shapes.
 */
export function extractDurationSec(item) {
  if (typeof item?.durationSec === "number" && Number.isFinite(item.durationSec) && item.durationSec > 0) return item.durationSec;
  if (typeof item?.duration === "number" && Number.isFinite(item.duration) && item.duration > 0) return item.duration;
  if (typeof item?.durationMs === "number" && Number.isFinite(item.durationMs) && item.durationMs > 0) return item.durationMs / 1000;
  if (Number.isFinite(item?.startSec) && Number.isFinite(item?.endSec) && item.endSec > item.startSec) return item.endSec - item.startSec;
  if (Number.isFinite(item?.start) && Number.isFinite(item?.end) && item.end > item.start) return item.end - item.start;
  return 0;
}

function extractWordNgrams(texts, size = 6) {
  const grams = new Set();
  for (const raw of texts) {
    const words = normalizeText(raw).split(" ").filter(Boolean);
    for (let i = 0; i <= words.length - size; i += 1) {
      grams.add(words.slice(i, i + size).join(" "));
    }
  }
  return grams;
}

function collectSceneMetricLabels(scene) {
  const props = scene?.props && typeof scene.props === "object" ? scene.props : scene?.infographicProps || {};
  const entries = [
    ...(Array.isArray(props.bars) ? props.bars : []),
    ...(Array.isArray(props.stats) ? props.stats : [])
  ];
  const labels = new Map();
  for (const item of entries) {
    if (!item || typeof item !== "object" || typeof item.label !== "string") continue;
    const raw = item.label.trim();
    if (!raw) continue;
    const base = normalizeText(raw.replace(/\([^)]*\)/g, " "));
    if (base) labels.set(base, raw);
  }
  return labels;
}

function checkTextLeaks(text, sceneId, fieldLabel, { pushError }) {
  if (hasSpokenPathOrUrl(text)) {
    pushError({
      code: "spoken_path_or_url",
      sceneId,
      field: fieldLabel,
      message: `${fieldLabel}: contains raw URL or filesystem path unsuitable for spoken narration.`
    });
  }
  for (const check of MARKUP_LEAK_CHECKS) {
    if (check.re.test(text)) {
      pushError({
        code: check.id,
        sceneId,
        field: fieldLabel,
        message: `${fieldLabel}: contains ${check.label}.`
      });
    }
  }
  if (HTML_ENTITY_LEAK_RE.test(text)) {
    pushError({
      code: "html_entity_leak",
      sceneId,
      field: fieldLabel,
      message: `${fieldLabel}: contains undecoded HTML entity.`
    });
  }
  if (TRUNCATION_RE.test(text)) {
    pushError({
      code: "truncation_leak",
      sceneId,
      field: fieldLabel,
      message: `${fieldLabel}: contains ellipsis truncation marker ("..." or "…").`
    });
  }
  if (PLACEHOLDER_MARKER_RE.test(text)) {
    pushError({
      code: "placeholder_marker",
      sceneId,
      field: fieldLabel,
      message: `${fieldLabel}: contains unresolved placeholder/template marker.`
    });
  }
}

/**
 * Evaluate spoken WPM drift against targetWpm, emitting advisory warnings outside 0.55x..1.45x.
 */
export function checkWpmDrift(spokenEntries, targetWpm, { totalDurationSec = 0 } = {}) {
  if (!Number.isFinite(targetWpm) || targetWpm <= 0) return [];
  const warnings = [];
  let totalWords = 0;
  let summedDur = 0;
  let timedCount = 0;
  for (const entry of spokenEntries) {
    const words = countWords(entry.text);
    const dur = Number.isFinite(entry.durationSec) && entry.durationSec >= 0.1 ? entry.durationSec : 0;
    totalWords += words;
    if (dur > 0) {
      summedDur += dur;
      timedCount += 1;
    }
    if (words >= WPM_MIN_WORDS && dur > 0) {
      const wpm = words / (dur / 60);
      if (wpm > targetWpm * WPM_HIGH_FACTOR || wpm < targetWpm * WPM_LOW_FACTOR) {
        warnings.push({
          code: "pacing_wpm_drift",
          sceneId: entry.sceneId || null,
          wpm: Math.round(wpm),
          targetWpm,
          message: `Spoken ${entry.label}: ${Math.round(wpm)} WPM (${words} words in ${dur.toFixed(1)}s) drifts from target ${targetWpm} WPM.`
        });
      }
    }
  }
  const effTotal = totalDurationSec >= 0.1 ? totalDurationSec : (timedCount === spokenEntries.length ? summedDur : 0);
  if (totalWords >= WPM_MIN_WORDS && effTotal >= 0.1) {
    const totalWpm = totalWords / (effTotal / 60);
    if (totalWpm > targetWpm * WPM_HIGH_FACTOR || totalWpm < targetWpm * WPM_LOW_FACTOR) {
      warnings.push({
        code: "pacing_wpm_drift",
        sceneId: null,
        wpm: Math.round(totalWpm),
        targetWpm,
        message: `Total script: ${Math.round(totalWpm)} WPM (${totalWords} words in ${effTotal.toFixed(1)}s) drifts from target ${targetWpm} WPM.`
      });
    }
  }
  return warnings;
}

/**
 * Normalize and filter plain-string or structured `{ phrase, scope, mode?, severity?, reason? }`
 * forbidden phrase entries applicable to the given `{ scope, mode }`.
 */
export function checkScopedForbiddenPhrases(items, { scope = "all", mode = null } = {}) {
  if (!Array.isArray(items)) {
    throw new TypeError("checkScopedForbiddenPhrases: items must be an array");
  }
  const targetScope = String(scope ?? "all").trim().toLowerCase();
  if (!VALID_SCOPE_SET.has(targetScope)) {
    throw new RangeError(`checkScopedForbiddenPhrases: invalid scope "${String(scope)}"`);
  }
  if (mode !== null && mode !== undefined && typeof mode !== "string") {
    throw new TypeError("checkScopedForbiddenPhrases: mode must be a string or null");
  }
  const targetMode = typeof mode === "string" && mode.trim() ? mode.trim().toLowerCase() : null;
  const matched = [];
  for (let i = 0; i < items.length; i += 1) {
    const raw = items[i];
    let entry;
    if (typeof raw === "string") {
      const phrase = raw.trim();
      if (!phrase) continue;
      entry = { phrase, scope: "all", mode: null, severity: "error", reason: null, structured: false };
    } else if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      if (typeof raw.phrase !== "string" || !raw.phrase.trim()) {
        throw new TypeError(`checkScopedForbiddenPhrases: items[${i}].phrase must be a non-empty string`);
      }
      const entryScope = raw.scope === undefined || raw.scope === null ? "all" : String(raw.scope).trim().toLowerCase();
      if (!VALID_SCOPE_SET.has(entryScope)) {
        throw new RangeError(`checkScopedForbiddenPhrases: items[${i}].scope "${String(raw.scope)}" is invalid`);
      }
      const entrySeverity = raw.severity === undefined || raw.severity === null ? "error" : String(raw.severity).trim().toLowerCase();
      if (!VALID_SEVERITY_SET.has(entrySeverity)) {
        throw new RangeError(`checkScopedForbiddenPhrases: items[${i}].severity "${String(raw.severity)}" is invalid`);
      }
      const entryMode = typeof raw.mode === "string" && raw.mode.trim() ? raw.mode.trim() : null;
      const reason = typeof raw.reason === "string" && raw.reason.trim() ? raw.reason.trim() : null;
      entry = { phrase: raw.phrase.trim(), scope: entryScope, mode: entryMode, severity: entrySeverity, reason, structured: true };
    } else {
      throw new TypeError(`checkScopedForbiddenPhrases: items[${i}] must be a string or forbidden phrase object`);
    }
    const scopeMatches = entry.scope === "all" || entry.scope === targetScope;
    const modeMatches = entry.mode === null || (targetMode !== null && entry.mode.toLowerCase() === targetMode);
    if (scopeMatches && modeMatches) matched.push(entry);
  }
  return matched;
}

function evaluateForbiddenPhrases(text, entries, sceneId, pushError, pushWarning) {
  for (const entry of entries) {
    if (!buildPhraseRegex(entry.phrase).test(text)) continue;
    const payload = {
      code: "forbidden_phrase",
      sceneId,
      phrase: entry.phrase,
      message: `scene "${sceneId}": contains forbidden phrase "${entry.phrase}".`,
      ...(entry.structured ? { scope: entry.scope, severity: entry.severity, ...(entry.reason ? { reason: entry.reason } : {}) } : {})
    };
    if (entry.severity === "warn") pushWarning(payload);
    else pushError(payload);
  }
}

/**
 * Run domain-neutral pre-voice quality and anti-duplication checks over a script/storyboard.
 */
export function runEditorialGate({
  text = "",
  segments = null,
  scenes = null,
  targetWpm = null,
  forbiddenPhrases = [],
  mode = null,
  maxSubtitleChars = DEFAULT_MAX_SUBTITLE_CHARS,
  ngramSize = 6
} = {}) {
  const errors = [];
  const warnings = [];
  const pushError = (item) => errors.push(item);
  const pushWarning = (item) => warnings.push(item);

  const items = Array.isArray(scenes) && scenes.length > 0
    ? scenes
    : Array.isArray(segments) && segments.length > 0
      ? segments
      : (typeof text === "string" && text.trim() ? [{ id: "script", text: text.trim() }] : []);

  const rawForbidden = Array.isArray(forbiddenPhrases) ? forbiddenPhrases : [];
  const narrationForbidden = checkScopedForbiddenPhrases(rawForbidden, { scope: "narration", mode });
  const titleForbidden = checkScopedForbiddenPhrases(rawForbidden, { scope: "title", mode });
  const hookForbidden = checkScopedForbiddenPhrases(rawForbidden, { scope: "hook", mode });

  const seenScreenshots = new Map();
  const seenHeadlines = new Map();
  const seenMetricCharts = [];
  const sceneFragmentSets = [];
  const spokenEntries = [];

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i] || {};
    const sceneId = String(item.id || item.segmentId || `scene_${String(i + 1).padStart(2, "0")}`).trim();
    const spoken = String(item.narration ?? item.text ?? "").trim();
    const props = item.props && typeof item.props === "object" ? item.props : item.infographicProps || {};
    const dur = extractDurationSec(item);

    if (spoken) {
      spokenEntries.push({ sceneId, label: `"${sceneId}"`, text: spoken, durationSec: dur });
      checkTextLeaks(spoken, sceneId, `scene "${sceneId}" narration`, { pushError });
      const isHookScene = /^(?:hook|intro)(?:$|[_\-\s\d])/i.test(sceneId) || String(item.type || "").toLowerCase() === "hook";
      evaluateForbiddenPhrases(spoken, isHookScene ? hookForbidden : narrationForbidden, sceneId, pushError, pushWarning);
    }

    for (const subKey of ["subtitle", "caption", "screenshotCaption"]) {
      const val = typeof props[subKey] === "string" ? props[subKey].trim() : typeof item[subKey] === "string" ? item[subKey].trim() : "";
      if (val && val.length > maxSubtitleChars) {
        pushError({
          code: "subtitle_wall_of_text",
          sceneId,
          field: subKey,
          length: val.length,
          maxChars: maxSubtitleChars,
          message: `scene "${sceneId}" (${subKey}): ${val.length} chars exceeds ${maxSubtitleChars}-char subtitle limit.`
        });
      }
    }

    const shotRaw = item.screenshot?.fileName || item.imagePath || "";
    const shotName = String(shotRaw).trim().toLowerCase();
    if (shotName) {
      if (seenScreenshots.has(shotName)) {
        pushError({
          code: "duplicate_screenshot",
          sceneId,
          asset: shotRaw,
          message: `scene "${sceneId}" reuses image "${shotRaw}" already used in "${seenScreenshots.get(shotName)}".`
        });
      } else {
        seenScreenshots.set(shotName, sceneId);
      }
    }

    const headline = String(props.headline ?? props.title ?? item.headline ?? item.title ?? "").trim();
    const normHeadline = normalizeText(headline);
    if (headline && titleForbidden.length > 0) {
      evaluateForbiddenPhrases(headline, titleForbidden.filter((e) => e.scope === "title"), sceneId, pushError, pushWarning);
    }
    if (normHeadline) {
      if (seenHeadlines.has(normHeadline)) {
        pushError({
          code: "duplicate_headline",
          sceneId,
          headline,
          message: `scene "${sceneId}" repeats headline "${headline}" already used in "${seenHeadlines.get(normHeadline)}".`
        });
      } else {
        seenHeadlines.set(normHeadline, sceneId);
      }
    }

    const metricLabels = collectSceneMetricLabels(item);
    if (metricLabels.size > 0) {
      for (const prev of seenMetricCharts) {
        for (const [normKey, rawLabel] of metricLabels.entries()) {
          if (prev.labels.has(normKey)) {
            pushError({
              code: "duplicate_metric_chart",
              sceneId,
              metric: rawLabel,
              message: `scene "${sceneId}" repeats metric "${rawLabel}" already charted in "${prev.id}".`
            });
            break;
          }
        }
      }
      seenMetricCharts.push({ id: sceneId, labels: metricLabels });
    }

    const fragTexts = [headline, spoken].filter(Boolean);
    const grams = extractWordNgrams(fragTexts, ngramSize);
    for (const prev of sceneFragmentSets) {
      for (const gram of grams) {
        if (prev.grams.has(gram)) {
          pushError({
            code: "duplicate_description_fragment",
            sceneId,
            fragment: gram,
            message: `scene "${sceneId}" repeats verbatim phrase "${gram}" from "${prev.id}".`
          });
          break;
        }
      }
    }
    sceneFragmentSets.push({ id: sceneId, grams });
  }

  warnings.push(...checkWpmDrift(spokenEntries, targetWpm));

  return {
    ok: errors.length === 0,
    checkedCount: items.length,
    errors,
    warnings
  };
}
