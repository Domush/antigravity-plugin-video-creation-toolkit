/**
 * Canonical script-word caption projection using Levenshtein/DP token alignment.
 * Maps exact canonical display spellings (acronyms, version numbers, brands) onto
 * Whisper word timestamps while handling insertions, deletions, splits, and merges.
 */

const NUMBER_WORDS = Object.freeze({
  zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5",
  six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  eleven: "11", twelve: "12", thirteen: "13", fourteen: "14", fifteen: "15",
  sixteen: "16", seventeen: "17", eighteen: "18", nineteen: "19",
  twenty: "20", thirty: "30", forty: "40", fifty: "50",
  sixty: "60", seventy: "70", eighty: "80", ninety: "90"
});

function round3(n) {
  return Number(Number(n).toFixed(3));
}

function wordStart(w) {
  return Number(w?.startSec ?? w?.start ?? 0);
}

function wordEnd(w) {
  return Number(w?.endSec ?? w?.end ?? wordStart(w));
}

function wordText(w) {
  return String(w?.word ?? w?.text ?? "").trim();
}

/**
 * Normalize a token for canonical-script-to-Whisper alignment comparisons.
 */
export function normalizeAlignToken(raw) {
  const trimmed = String(raw ?? "").trim().toLowerCase();
  if (trimmed === "&") return "and";
  const stripped = trimmed.replace(/^[^a-z0-9+]+|[^a-z0-9+]+$/gi, "");
  if (Object.hasOwn(NUMBER_WORDS, stripped)) return NUMBER_WORDS[stripped];
  return stripped
    .replace(/^(\d+)(?:st|nd|rd|th)$/, "$1")
    .replace(/\+/g, "plus")
    .replace(/[^a-z0-9]/g, "");
}

export function levenshteinDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Uint16Array(n + 1);
  const curr = new Uint16Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j += 1) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    prev.set(curr);
  }
  return prev[n];
}

function scoreSingleForm(targetNorm, whisperNorm, spanCount) {
  if (!targetNorm && !whisperNorm) return 0.5;
  if (!targetNorm || !whisperNorm) return -0.8;
  if (targetNorm === whisperNorm) return 2.2 + (spanCount - 1) * 0.55;
  const maxLen = Math.max(targetNorm.length, whisperNorm.length);
  const ratio = 1 - levenshteinDistance(targetNorm, whisperNorm) / maxLen;
  if (ratio >= 0.68) return ratio * 2.1 + (spanCount - 1) * 0.25;
  return -1.1 + ratio * 0.7;
}

function collapseSpokenDecimal(joinedWhisperNorm) {
  if (!joinedWhisperNorm.includes("point") && !joinedWhisperNorm.includes("dot")) return joinedWhisperNorm;
  const match = /^(version|v)?(\d+(?:(?:dot|point)\d+)+)$/.exec(joinedWhisperNorm);
  if (!match) return joinedWhisperNorm;
  const prefix = match[1] ? "v" : "";
  return `${prefix}${match[2].replace(/dot|point/g, "")}`;
}

function scoreTokenPair(scriptNorm, whisperNorm, spanCount, altNorms = null) {
  let best = scoreSingleForm(scriptNorm, whisperNorm, spanCount);
  const decimalNorm = collapseSpokenDecimal(whisperNorm);
  if (decimalNorm !== whisperNorm) {
    const decScore = scoreSingleForm(scriptNorm, decimalNorm, spanCount);
    if (decScore > best) best = decScore;
  }
  if (Array.isArray(altNorms)) {
    for (const alt of altNorms) {
      if (!alt) continue;
      const altScore = scoreSingleForm(alt, whisperNorm, spanCount);
      if (altScore > best) best = altScore;
      if (decimalNorm !== whisperNorm) {
        const altDecScore = scoreSingleForm(alt, decimalNorm, spanCount);
        if (altDecScore > best) best = altDecScore;
      }
    }
  }
  return best;
}

function buildTokenAltNorms(scriptTokens, pronunciationHints) {
  if (!pronunciationHints || typeof pronunciationHints !== "object") return null;
  const entries = Object.entries(pronunciationHints).filter(
    ([term, spoken]) => typeof term === "string" && term.trim() && typeof spoken === "string" && spoken.trim()
  );
  if (entries.length === 0) return null;

  const altByKey = new Map();
  for (const [term, spoken] of entries) {
    const termNorm = normalizeAlignToken(term);
    const spokenParts = spoken.trim().split(/\s+/).map(normalizeAlignToken).filter(Boolean);
    const spokenNorm = spokenParts.join("");
    if (!termNorm || !spokenNorm) continue;
    const list = altByKey.get(termNorm) || [];
    if (!list.includes(spokenNorm)) list.push(spokenNorm);
    altByKey.set(termNorm, list);
  }

  return scriptTokens.map((tok) => {
    const norm = normalizeAlignToken(tok);
    return altByKey.get(norm) || null;
  });
}

function distributeAcrossWindow(tokens, winStart, winEnd, segmentId, startIdx) {
  const safeStart = Number(winStart);
  const safeEnd = Number(Math.max(safeStart + tokens.length * 0.04, winEnd));
  const weights = tokens.map((t) => Math.max(1, normalizeAlignToken(t).length));
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);
  let cursor = safeStart;
  return tokens.map((text, idx) => {
    const share = (safeEnd - safeStart) * (weights[idx] / totalWeight);
    const ws = round3(cursor);
    cursor += share;
    const we = round3(idx === tokens.length - 1 ? safeEnd : cursor);
    return {
      id: `w${startIdx + idx}`,
      segmentId,
      word: text,
      text,
      startSec: ws,
      endSec: Math.max(round3(ws + 0.03), we)
    };
  });
}

/**
 * Project canonical narration script tokens onto Whisper word timestamps via DP alignment.
 * Accepts either `{ word, startSec, endSec }` or `{ text, start, end }` Whisper entries.
 * Optional `options.pronunciationHints` improves matching for phonetic TTS substitutions.
 */
export function projectCanonicalTokens(
  narration,
  whisperWords = [],
  segStart = 0,
  segEnd = 1,
  segmentId = "seg_01",
  idOffset = 0,
  options = {}
) {
  const scriptTokens = String(narration ?? "").trim().split(/\s+/).filter(Boolean);
  const cleanWhisper = Array.isArray(whisperWords) ? whisperWords : [];
  if (scriptTokens.length === 0) {
    return cleanWhisper.map((w, idx) => ({
      id: `w${idOffset + idx}`,
      segmentId,
      word: wordText(w),
      text: wordText(w),
      startSec: round3(wordStart(w)),
      endSec: round3(Math.max(wordStart(w) + 0.03, wordEnd(w)))
    }));
  }
  if (cleanWhisper.length === 0) {
    return distributeAcrossWindow(scriptTokens, segStart + 0.06, Math.max(segStart + 0.3, segEnd - 0.06), segmentId, idOffset);
  }

  const sNorm = scriptTokens.map(normalizeAlignToken);
  const altNorms = buildTokenAltNorms(scriptTokens, options?.pronunciationHints || null);
  const wNorm = cleanWhisper.map((w) => normalizeAlignToken(wordText(w)));
  const n = scriptTokens.length;
  const m = cleanWhisper.length;
  const dp = Array.from({ length: n + 1 }, () => new Float64Array(m + 1).fill(-1e9));
  const back = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(null));
  dp[0][0] = 0;

  for (let i = 0; i <= n; i += 1) {
    for (let j = 0; j <= m; j += 1) {
      const base = dp[i][j];
      if (base <= -1e8) continue;
      if (i < n && base - 0.65 > dp[i + 1][j]) {
        dp[i + 1][j] = base - 0.65;
        back[i + 1][j] = { pi: i, pj: j, di: 1, dj: 0 };
      }
      if (j < m && base - 0.45 > dp[i][j + 1]) {
        dp[i][j + 1] = base - 0.45;
        back[i][j + 1] = { pi: i, pj: j, di: 0, dj: 1 };
      }
      if (i < n && j < m) {
        let joinedW = "";
        const maxDj = Math.min(8, m - j);
        for (let dj = 1; dj <= maxDj; dj += 1) {
          joinedW += wNorm[j + dj - 1];
          const next = base + scoreTokenPair(sNorm[i], joinedW, dj, altNorms ? altNorms[i] : null);
          if (next > dp[i + 1][j + dj]) {
            dp[i + 1][j + dj] = next;
            back[i + 1][j + dj] = { pi: i, pj: j, di: 1, dj };
          }
        }
        let joinedS = sNorm[i];
        const maxDi = Math.min(3, n - i);
        for (let di = 2; di <= maxDi; di += 1) {
          joinedS += sNorm[i + di - 1];
          const next = base + scoreTokenPair(joinedS, wNorm[j], 1) - 0.1 * (di - 1);
          if (next > dp[i + di][j + 1]) {
            dp[i + di][j + 1] = next;
            back[i + di][j + 1] = { pi: i, pj: j, di, dj: 1 };
          }
        }
      }
    }
  }

  const assigned = new Array(n).fill(null);
  let ci = n;
  let cj = m;
  while (ci > 0 || cj > 0) {
    const step = back[ci][cj];
    if (!step) break;
    if (step.di === 1 && step.dj >= 1) {
      assigned[step.pi] = {
        start: wordStart(cleanWhisper[step.pj]),
        end: wordEnd(cleanWhisper[step.pj + step.dj - 1])
      };
    } else if (step.di >= 2 && step.dj === 1) {
      const span = distributeAcrossWindow(
        scriptTokens.slice(step.pi, step.pi + step.di),
        wordStart(cleanWhisper[step.pj]),
        wordEnd(cleanWhisper[step.pj]),
        segmentId,
        0
      );
      for (let k = 0; k < step.di; k += 1) {
        assigned[step.pi + k] = { start: span[k].startSec, end: span[k].endSec };
      }
    }
    ci = step.pi;
    cj = step.pj;
  }

  let idx = 0;
  while (idx < n) {
    if (assigned[idx]) {
      idx += 1;
      continue;
    }
    let endIdx = idx;
    while (endIdx < n && !assigned[endIdx]) endIdx += 1;
    const leftBound = idx > 0 ? assigned[idx - 1].end : Math.max(segStart, wordStart(cleanWhisper[0]));
    const rightBound = endIdx < n ? assigned[endIdx].start : Math.min(segEnd, wordEnd(cleanWhisper[m - 1]));
    const fill = distributeAcrossWindow(
      scriptTokens.slice(idx, endIdx),
      leftBound,
      Math.max(leftBound + (endIdx - idx) * 0.06, rightBound),
      segmentId,
      0
    );
    for (let k = 0; k < fill.length; k += 1) {
      assigned[idx + k] = { start: fill[k].startSec, end: fill[k].endSec };
    }
    idx = endIdx;
  }

  const out = [];
  let prevEnd = segStart;
  for (let i = 0; i < n; i += 1) {
    const startSec = round3(Math.max(prevEnd, Math.min(segEnd - 0.04, assigned[i].start)));
    const endSec = round3(Math.max(startSec + 0.03, Math.min(segEnd, assigned[i].end)));
    out.push({ id: `w${idOffset + i}`, segmentId, word: scriptTokens[i], text: scriptTokens[i], startSec, endSec });
    prevEnd = endSec;
  }
  return out;
}

/**
 * Group aligned caption words into short readable display chunks respecting pause gaps.
 */
export function buildProjectedCaptionGroups(words, { maxWordsPerGroup = 4, maxCharsPerGroup = 28, pauseBreakSec = 0.45 } = {}) {
  const groups = [];
  let current = [];
  let currentChars = 0;
  const flush = () => {
    if (current.length === 0) return;
    groups.push({
      startSec: current[0].startSec,
      endSec: current[current.length - 1].endSec,
      text: current.map((w) => w.word || w.text).join(" "),
      words: current
    });
    current = [];
    currentChars = 0;
  };
  for (const w of Array.isArray(words) ? words : []) {
    const token = wordText(w);
    if (!token) continue;
    if (current.length > 0) {
      const prev = current[current.length - 1];
      const gap = wordStart(w) - wordEnd(prev);
      if (
        gap >= pauseBreakSec ||
        current.length >= maxWordsPerGroup ||
        currentChars + token.length + 1 > maxCharsPerGroup ||
        prev.segmentId !== w.segmentId
      ) {
        flush();
      }
    }
    current.push(w);
    currentChars += token.length + (current.length > 1 ? 1 : 0);
  }
  flush();
  return groups;
}
