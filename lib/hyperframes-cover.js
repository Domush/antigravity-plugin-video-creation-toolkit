/**
 * Opt-in decoupled Frame-0 cover overlay helper for HyperFrames compositions.
 * Mounts a static `#cover-overlay` on `[0, coverHoldSec)` with zero GSAP root opacity sets,
 * shifts animated hook/chrome/captions to `coverHoldSec`, and keeps `#audio-voiceover` anchored at `0.0s`.
 */

function round3(val) {
  return Number(val.toFixed(3));
}

function escapeAttr(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/'/g, "&#39;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Validate an optional `coverHoldSec` duration. Returns `0` when omitted/disabled.
 */
export function normalizeCoverHoldSec(coverHoldSec = 0) {
  if (coverHoldSec === null || coverHoldSec === undefined || coverHoldSec === 0) return 0;
  if (typeof coverHoldSec !== "number" || !Number.isFinite(coverHoldSec)) {
    throw new TypeError(`Invalid coverHoldSec "${String(coverHoldSec)}". Expected a finite number between 0 and 5.`);
  }
  if (coverHoldSec < 0 || coverHoldSec > 5) {
    throw new RangeError(`Invalid coverHoldSec (${coverHoldSec}). Expected value between 0 and 5 seconds.`);
  }
  return round3(coverHoldSec);
}

/**
 * Compute decoupled track timings for a HyperFrames root composition when `coverHoldSec > 0`.
 * Keeps voiceover anchored at `0.0s` while starting hook scene, chrome, and captions at `coverHoldSec`.
 */
export function buildDecoupledCoverLayout({
  totalDurationSec,
  hookDurationSec = null,
  coverHoldSec = 0,
  width = 1920,
  height = 1080
} = {}) {
  if (typeof totalDurationSec !== "number" || !Number.isFinite(totalDurationSec) || totalDurationSec <= 0) {
    throw new TypeError("buildDecoupledCoverLayout requires a positive finite totalDurationSec.");
  }
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    throw new TypeError("buildDecoupledCoverLayout requires positive integer width and height.");
  }
  const hold = normalizeCoverHoldSec(coverHoldSec);
  const total = round3(totalDurationSec);
  if (hold > 0 && total <= hold) {
    throw new RangeError(`totalDurationSec (${total}s) must exceed coverHoldSec (${hold}s).`);
  }
  if (hookDurationSec !== null && hookDurationSec !== undefined) {
    if (typeof hookDurationSec !== "number" || !Number.isFinite(hookDurationSec) || hookDurationSec <= hold) {
      throw new RangeError(`hookDurationSec (${hookDurationSec}s) must exceed coverHoldSec (${hold}s).`);
    }
  }
  const effectiveHookEnd = hookDurationSec ? round3(hookDurationSec) : total;
  const contentDuration = round3(total - hold);

  return {
    enabled: hold > 0,
    coverHoldSec: hold,
    totalDurationSec: total,
    width,
    height,
    voiceover: { startSec: 0, durationSec: total, trackIndex: 4 },
    coverOverlay: hold > 0
      ? { id: "cover-overlay", startSec: 0, durationSec: hold, trackIndex: 4, zIndex: 40 }
      : null,
    hookScene: {
      startSec: hold,
      durationSec: round3(effectiveHookEnd - hold),
      trackIndex: 1
    },
    chromeOverlay: { startSec: hold, durationSec: contentDuration, trackIndex: 2, zIndex: 20 },
    captionsTrack: { startSec: hold, durationSec: contentDuration, trackIndex: 3, zIndex: 30 }
  };
}

/**
 * Render the static Frame-0 `#cover-overlay` mount tag (`0 -> coverHoldSec`, zero GSAP root opacity sets).
 * Returns an empty string when `coverHoldSec <= 0`.
 */
export function renderCoverOverlayMount({
  coverHoldSec = 0,
  compositionSrc = "compositions/cover-overlay.html",
  width = 1920,
  height = 1080,
  trackIndex = 4,
  zIndex = 40
} = {}) {
  const hold = normalizeCoverHoldSec(coverHoldSec);
  if (hold <= 0) return "";
  if (typeof compositionSrc !== "string" || !compositionSrc.trim()) {
    throw new TypeError("renderCoverOverlayMount requires a non-empty compositionSrc.");
  }
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
    throw new TypeError("renderCoverOverlayMount requires positive safe integer width and height.");
  }
  if (!Number.isSafeInteger(trackIndex) || trackIndex < 0) {
    throw new TypeError("renderCoverOverlayMount requires a non-negative safe integer trackIndex.");
  }
  if (!Number.isSafeInteger(zIndex)) {
    throw new TypeError("renderCoverOverlayMount requires a safe integer zIndex.");
  }
  return (
    `      <div id="cover-overlay" data-composition-id="cover-overlay" ` +
    `data-composition-src="${escapeAttr(compositionSrc.trim())}" ` +
    `data-start="0" data-duration="${hold}" data-track-index="${trackIndex}" ` +
    `data-track-kind="graphics" data-role="cover-overlay" ` +
    `data-width="${width}" data-height="${height}" style="z-index:${zIndex};"></div>`
  );
}
