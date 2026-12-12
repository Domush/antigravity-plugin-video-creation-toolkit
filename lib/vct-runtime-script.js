/**
 * Build the self-contained browser init script injected before page load.
 * Provides virtual clock stepping, Web Animations scrubbing, and window.__VCT__ helpers.
 */
export function buildVctInitScript(dataPayload = null) {
  const serialized =
    dataPayload !== null && dataPayload !== undefined
      ? JSON.stringify(dataPayload).replace(/<\//g, "<\\/")
      : "null";

  return `(() => {
  const baseEpoch = 1700000000000;
  let virtualMs = 0;
  let rafSeq = 0;
  const rafQueue = new Map();
  const realSetTimeout = window.setTimeout.bind(window);
  const data = ${serialized};
  if (data !== null) {
    window.__VCT_DATA__ = data;
  }

  window.performance.now = () => virtualMs;
  Date.now = () => baseEpoch + Math.floor(virtualMs);
  window.requestAnimationFrame = (cb) => {
    rafSeq += 1;
    rafQueue.set(rafSeq, cb);
    return rafSeq;
  };
  window.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };

  const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const remap = (v, inLo, inHi, outLo = 0, outHi = 1) =>
    inHi === inLo ? outLo : lerp(outLo, outHi, clamp((v - inLo) / (inHi - inLo)));

  const ease = Object.freeze({
    outExpo: (t) => { const x = clamp(t); return x >= 1 ? 1 : 1 - Math.pow(2, -10 * x); },
    outCubic: (t) => 1 - Math.pow(1 - clamp(t), 3),
    inCubic: (t) => Math.pow(clamp(t), 3),
    inOutCubic: (t) => { const x = clamp(t); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; },
    outQuart: (t) => 1 - Math.pow(1 - clamp(t), 4),
    // Crisp, critically-damped entrance (no cartoonish rubber bounce)
    snapOut: (t) => { const x = clamp(t); return 1 - Math.exp(-8 * x) * Math.cos(1.8 * x); }
  });

  function rng(seed = 1337) {
    let a = (Number(seed) || 1337) >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function scenes() {
    if (!data) return [];
    if (Array.isArray(data.scenes) && data.scenes.length) return data.scenes;
    if (Array.isArray(data.timeline?.shots) && data.timeline.shots.length) return data.timeline.shots;
    return [];
  }

  function sceneAt(timeSec) {
    const list = scenes();
    for (let i = 0; i < list.length; i += 1) {
      const s = list[i];
      if (timeSec >= Number(s.startSec || 0) && timeSec < Number(s.endSec || 0)) return s;
    }
    return list[list.length - 1] || null;
  }

  function wordAt(timeSec, scene = null) {
    const s = scene || sceneAt(timeSec);
    const words = Array.isArray(s?.words) ? s.words : Array.isArray(data?.words) ? data.words : [];
    for (let i = 0; i < words.length; i += 1) {
      const w = words[i];
      if (timeSec >= w.startSec - 0.02 && timeSec <= w.endSec + 0.04) {
        const span = Math.max(0.04, w.endSec - w.startSec);
        return { ...w, index: i, progress: clamp((timeSec - w.startSec) / span) };
      }
    }
    return null;
  }

  function captionAt(timeSec, scene = null) {
    const s = scene || sceneAt(timeSec);
    const chunks = Array.isArray(s?.captions) ? s.captions : [];
    return (
      chunks.find((c) => timeSec >= c.startSec - 0.04 && timeSec <= c.endSec + 0.08) ||
      chunks.find((c) => timeSec < c.startSec) ||
      null
    );
  }

  function cueProgress(nameOrIndex, timeSec, scene = null, durationSec = 0.6) {
    const s = scene || sceneAt(timeSec);
    const cues = Array.isArray(s?.cues) ? s.cues : [];
    const cue =
      typeof nameOrIndex === "number"
        ? cues[nameOrIndex]
        : cues.find((c) => c.sfx === nameOrIndex || c.id === nameOrIndex || c.onWord === nameOrIndex);
    const anchor = Number.isFinite(Number(cue?.atSec)) ? Number(cue.atSec) : Number(s?.startSec || 0) + 0.25;
    return clamp((timeSec - anchor) / Math.max(0.05, durationSec));
  }

  function stagger(localSec, index, stepSec = 0.065, durSec = 0.34, startOffsetSec = 0.08) {
    return clamp((localSec - (startOffsetSec + index * stepSec)) / Math.max(0.05, durSec));
  }

  window.__VCT__ = Object.freeze({
    data,
    clamp,
    lerp,
    remap,
    ease,
    rng,
    stagger,
    scenes,
    sceneAt,
    wordAt,
    captionAt,
    cueProgress
  });

  function syncWebAnimations(ms) {
    if (typeof document === "undefined" || typeof document.getAnimations !== "function") return;
    for (const anim of document.getAnimations()) {
      try {
        if (anim.playState === "running") anim.pause();
        anim.currentTime = ms;
      } catch {
        // Ignore read-only or scroll-linked animations
      }
    }
  }

  window.__VCT_ADVANCE_FRAME = async (frame, timeSec, fps) => {
    virtualMs = timeSec * 1000;
    syncWebAnimations(virtualMs);
    if (typeof window.__VCT_RENDER_FRAME === "function") {
      await window.__VCT_RENDER_FRAME(frame, timeSec, fps);
    } else {
      const pending = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of pending) {
        if (typeof cb === "function") cb(virtualMs);
      }
    }
    syncWebAnimations(virtualMs);
    await new Promise((resolve) => realSetTimeout(resolve, 0));
  };
})();`;
}
