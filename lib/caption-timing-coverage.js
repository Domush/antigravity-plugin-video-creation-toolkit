/**
 * Per-segment timing coverage verification and proportional auto-repair.
 * Detects dropped Whisper windows (leading/trailing/internal gaps or compressed bursts)
 * and redistributes canonical words smoothly inside real segment audio bounds.
 */

const MIN_CHECK_DURATION_SEC = 1.5;
const MIN_CHECK_WORD_COUNT = 3;
const EDGE_PAD_SEC = 0.06;

function round3(n) {
  return Number(Number(n).toFixed(3));
}

function readWordStart(w) {
  const val = Number(w?.startSec ?? w?.start ?? 0);
  return Number.isFinite(val) ? val : 0;
}

function readWordEnd(w) {
  const val = Number(w?.endSec ?? w?.end ?? readWordStart(w));
  return Number.isFinite(val) ? val : readWordStart(w);
}

function readWordLabel(w) {
  return String(w?.word ?? w?.text ?? "").trim();
}

function computeSpokenWordWeight(word) {
  const label = readWordLabel(word);
  const alnum = label.replace(/[^a-z0-9]/gi, "");
  let weight = Math.max(1, alnum.length);
  if (/[,;:]$/.test(label)) weight += 0.8;
  else if (/[.!?]["')\]]*$/.test(label)) weight += 1.4;
  return weight;
}

function normalizeCoverageOptions(options = {}) {
  const minCoverageRatio = options.minCoverageRatio ?? 0.55;
  const maxLeadingGapSec = options.maxLeadingGapSec ?? 1.8;
  const maxInternalGapSec = options.maxInternalGapSec ?? 2.0;
  const minAvgWordSec = options.minAvgWordSec ?? 0.14;
  if (typeof minCoverageRatio !== "number" || !Number.isFinite(minCoverageRatio) || minCoverageRatio < 0 || minCoverageRatio > 1) {
    throw new TypeError("minCoverageRatio must be a finite number in [0, 1]");
  }
  if (typeof maxLeadingGapSec !== "number" || !Number.isFinite(maxLeadingGapSec) || maxLeadingGapSec < 0) {
    throw new TypeError("maxLeadingGapSec must be a non-negative finite number");
  }
  if (typeof maxInternalGapSec !== "number" || !Number.isFinite(maxInternalGapSec) || maxInternalGapSec < 0) {
    throw new TypeError("maxInternalGapSec must be a non-negative finite number");
  }
  if (typeof minAvgWordSec !== "number" || !Number.isFinite(minAvgWordSec) || minAvgWordSec < 0) {
    throw new TypeError("minAvgWordSec must be a non-negative finite number");
  }
  return { minCoverageRatio, maxLeadingGapSec, maxInternalGapSec, minAvgWordSec };
}

/**
 * Inspect timing coverage health for a single segment's projected words against its real audio bounds.
 */
export function verifySegmentTimingCoverage(segmentWords, segStart, segEnd, options = {}) {
  if (!Array.isArray(segmentWords)) {
    throw new TypeError("verifySegmentTimingCoverage requires segmentWords to be an array");
  }
  const start = Number(segStart);
  const end = Number(segEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    throw new TypeError(`verifySegmentTimingCoverage requires finite bounds with segEnd >= segStart (got ${segStart}..${segEnd})`);
  }
  const opts = normalizeCoverageOptions(options);
  const segDurSec = round3(Math.max(0, end - start));
  const wordCount = segmentWords.length;

  if (segDurSec < MIN_CHECK_DURATION_SEC || wordCount < MIN_CHECK_WORD_COUNT) {
    return {
      ok: true,
      checked: false,
      reason: null,
      triggers: [],
      segDurSec,
      coveredSpanSec: 0,
      coverageRatio: 1,
      leadingGapSec: 0,
      trailingGapSec: 0,
      maxInternalGapSec: 0,
      avgWordSec: 0,
      wordCount
    };
  }

  const firstStart = readWordStart(segmentWords[0]);
  const lastEnd = readWordEnd(segmentWords[wordCount - 1]);
  const coveredSpanSec = round3(Math.max(0, lastEnd - firstStart));
  const coverageRatio = segDurSec > 0 ? round3(coveredSpanSec / segDurSec) : 1;
  const leadingGapSec = round3(Math.max(0, firstStart - start));
  const trailingGapSec = round3(Math.max(0, end - lastEnd));
  const avgWordSec = wordCount > 0 ? round3(coveredSpanSec / wordCount) : 0;

  let maxInternalGapSec = 0;
  for (let i = 1; i < wordCount; i += 1) {
    const gap = readWordStart(segmentWords[i]) - readWordEnd(segmentWords[i - 1]);
    if (gap > maxInternalGapSec) maxInternalGapSec = gap;
  }
  maxInternalGapSec = round3(Math.max(0, maxInternalGapSec));

  const triggers = [];
  if (coverageRatio < opts.minCoverageRatio) triggers.push("low_coverage");
  if (leadingGapSec > opts.maxLeadingGapSec) triggers.push("leading_gap_exceeded");
  if (trailingGapSec > opts.maxLeadingGapSec) triggers.push("trailing_gap_exceeded");
  if (maxInternalGapSec > opts.maxInternalGapSec) triggers.push("internal_gap_exceeded");
  if (avgWordSec < opts.minAvgWordSec) triggers.push("compressed_words");

  return {
    ok: triggers.length === 0,
    checked: true,
    reason: triggers.length > 0 ? triggers.join(",") : null,
    triggers,
    segDurSec,
    coveredSpanSec,
    coverageRatio,
    leadingGapSec,
    trailingGapSec,
    maxInternalGapSec,
    avgWordSec,
    wordCount
  };
}

/**
 * Repair a segment whose Whisper-projected timestamps tripped coverage, gap, or burst thresholds.
 * Redistributes word timestamps smoothly by spoken word weight within `[segStart + 0.06, segEnd - 0.06]`.
 */
export function repairSegmentTimingCoverage(segmentWords, segStart, segEnd, options = {}) {
  const health = verifySegmentTimingCoverage(segmentWords, segStart, segEnd, options);
  if (health.ok) {
    return {
      words: segmentWords.map((w) => ({ ...w })),
      repaired: false,
      report: null,
      health
    };
  }

  const start = Number(segStart);
  const end = Number(segEnd);
  const segDur = end - start;
  const pad = Math.min(EDGE_PAD_SEC, segDur * 0.05);
  const winStart = start + pad;
  const winEnd = Math.max(winStart + segmentWords.length * 0.03, end - pad);
  const span = Math.max(0.03 * segmentWords.length, winEnd - winStart);
  const weights = segmentWords.map(computeSpokenWordWeight);
  const totalWeight = weights.reduce((acc, w) => acc + w, 0);

  const repairedWords = [];
  let cursor = winStart;
  let prevEnd = start;
  for (let i = 0; i < segmentWords.length; i += 1) {
    const share = span * (weights[i] / totalWeight);
    const rawStart = i === 0 ? winStart : cursor;
    cursor += share;
    const rawEnd = i === segmentWords.length - 1 ? winEnd : cursor;
    const startSec = round3(Math.max(prevEnd, Math.min(end - 0.03, rawStart)));
    const endSec = round3(Math.max(startSec + 0.03, Math.min(end, rawEnd)));
    repairedWords.push({
      ...segmentWords[i],
      startSec,
      endSec
    });
    prevEnd = endSec;
  }

  const beforeGapSec = round3(Math.max(health.leadingGapSec, health.trailingGapSec, health.maxInternalGapSec));
  return {
    words: repairedWords,
    repaired: true,
    report: {
      reason: health.reason,
      beforeGapSec,
      beforeCoverageRatio: health.coverageRatio,
      wordCount: health.wordCount
    },
    health
  };
}
