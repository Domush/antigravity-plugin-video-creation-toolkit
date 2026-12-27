import fs from "node:fs";
import path from "node:path";

const SAMPLE_RATE = 48000;

function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function encodeMonoWav(samples, sampleRate = SAMPLE_RATE) {
  const dataBytes = samples.length * 2;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write("RIFF", 0, "ascii");
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write("WAVE", 8, "ascii");
  buf.write("fmt ", 12, "ascii");
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(1, 22); // mono
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36, "ascii");
  buf.writeUInt32LE(dataBytes, 40);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return buf;
}

function applyFadeEdges(samples, fadeInMs = 3, fadeOutMs = 12) {
  const nIn = Math.min(samples.length, Math.round((fadeInMs / 1000) * SAMPLE_RATE));
  const nOut = Math.min(samples.length, Math.round((fadeOutMs / 1000) * SAMPLE_RATE));
  for (let i = 0; i < nIn; i += 1) samples[i] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / nIn);
  for (let i = 0; i < nOut; i += 1) {
    const idx = samples.length - 1 - i;
    samples[idx] *= 0.5 - 0.5 * Math.cos((Math.PI * i) / nOut);
  }
  return samples;
}

function synthCueSamples(name) {
  const rng = createRng(name.split("").reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) | 0, 7));

  if (name === "ui_snap_in") {
    const len = Math.round(0.14 * SAMPLE_RATE);
    const out = new Float32Array(len);
    let lp = 0;
    for (let i = 0; i < len; i += 1) {
      const t = i / SAMPLE_RATE;
      const thud = Math.sin(2 * Math.PI * (180 - 90 * (t / 0.14)) * t) * Math.exp(-t * 36) * 0.45;
      const noise = (rng() * 2 - 1) * Math.exp(-t * 55) * 0.35;
      lp += 0.22 * (noise - lp);
      out[i] = thud + lp;
    }
    return applyFadeEdges(out, 2, 18);
  }

  if (name === "node_ping") {
    const len = Math.round(0.24 * SAMPLE_RATE);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / SAMPLE_RATE;
      const env = Math.exp(-t * 17);
      out[i] = (Math.sin(2 * Math.PI * 660 * t) * 0.45 + Math.sin(2 * Math.PI * 1320 * t) * 0.14) * env;
    }
    return applyFadeEdges(out, 3, 25);
  }

  if (name === "metric_pop") {
    const len = Math.round(0.26 * SAMPLE_RATE);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / SAMPLE_RATE;
      const n1 = Math.sin(2 * Math.PI * 523.25 * t) * Math.exp(-t * 28) * 0.4;
      const t2 = Math.max(0, t - 0.055);
      const n2 = t >= 0.055 ? Math.sin(2 * Math.PI * 783.99 * t2) * Math.exp(-t2 * 18) * 0.48 : 0;
      out[i] = n1 + n2;
    }
    return applyFadeEdges(out, 2, 24);
  }

  if (name === "soft_tick_amber") {
    const len = Math.round(0.09 * SAMPLE_RATE);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / SAMPLE_RATE;
      out[i] = (Math.sin(2 * Math.PI * 390 * t) * 0.4 + Math.sin(2 * Math.PI * 980 * t) * 0.15) * Math.exp(-t * 58);
    }
    return applyFadeEdges(out, 1.5, 14);
  }

  if (name === "scanner_sweep") {
    const len = Math.round(0.38 * SAMPLE_RATE);
    const out = new Float32Array(len);
    let lp = 0;
    for (let i = 0; i < len; i += 1) {
      const t = i / SAMPLE_RATE;
      const p = t / 0.38;
      const freq = 320 + 540 * p;
      const env = Math.sin(Math.PI * p) * 0.28;
      const tone = Math.sin(2 * Math.PI * freq * t) * 0.5;
      lp += 0.08 * ((rng() * 2 - 1) * 0.3 - lp);
      out[i] = (tone + lp) * env;
    }
    return applyFadeEdges(out, 8, 30);
  }

  if (name === "score_lock_chord") {
    const len = Math.round(0.62 * SAMPLE_RATE);
    const out = new Float32Array(len);
    const freqs = [261.63, 329.63, 392.0, 587.33]; // C major add9
    for (let i = 0; i < len; i += 1) {
      const t = i / SAMPLE_RATE;
      let sum = 0;
      for (let k = 0; k < freqs.length; k += 1) {
        const tk = Math.max(0, t - k * 0.018);
        if (t >= k * 0.018) sum += Math.sin(2 * Math.PI * freqs[k] * tk) * Math.exp(-tk * 5.8);
      }
      out[i] = sum * 0.16;
    }
    return applyFadeEdges(out, 4, 60);
  }

  if (name === "keyboard_type_fast") {
    const len = Math.round(1.05 * SAMPLE_RATE);
    const out = new Float32Array(len);
    const clicks = [0.02, 0.11, 0.19, 0.29, 0.37, 0.48, 0.56, 0.67, 0.77, 0.89];
    for (const startSec of clicks) {
      const start = Math.round(startSec * SAMPLE_RATE);
      const clickLen = Math.round(0.022 * SAMPLE_RATE);
      const pitch = 1100 + rng() * 550;
      for (let j = 0; j < clickLen && start + j < len; j += 1) {
        const t = j / SAMPLE_RATE;
        const env = Math.exp(-t * 210);
        out[start + j] += ((rng() * 2 - 1) * 0.35 + Math.sin(2 * Math.PI * pitch * t) * 0.22) * env;
      }
    }
    return applyFadeEdges(out, 2, 20);
  }

  if (name === "ui_click_confirm") {
    const len = Math.round(0.16 * SAMPLE_RATE);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / SAMPLE_RATE;
      const tap1 = Math.sin(2 * Math.PI * 840 * t) * Math.exp(-t * 65) * 0.35;
      const t2 = Math.max(0, t - 0.045);
      const tap2 = t >= 0.045 ? Math.sin(2 * Math.PI * 1120 * t2) * Math.exp(-t2 * 34) * 0.42 : 0;
      out[i] = tap1 + tap2;
    }
    return applyFadeEdges(out, 1.5, 18);
  }

  if (name === "alert_pulse") {
    const len = Math.round(0.45 * SAMPLE_RATE);
    const out = new Float32Array(len);
    for (let i = 0; i < len; i += 1) {
      const t = i / SAMPLE_RATE;
      const env = Math.exp(-t * 7.5);
      out[i] = (Math.sin(2 * Math.PI * 220 * t) * 0.4 + Math.sin(2 * Math.PI * 311.13 * t) * 0.25) * env;
    }
    return applyFadeEdges(out, 5, 40);
  }

  throw new Error(`Unknown tactile SFX cue "${name}". Expected one of: ${TACTILE_SFX_NAMES.join(", ")}`);
}

export const TACTILE_SFX_NAMES = Object.freeze([
  "ui_snap_in",
  "node_ping",
  "metric_pop",
  "soft_tick_amber",
  "scanner_sweep",
  "score_lock_chord",
  "keyboard_type_fast",
  "ui_click_confirm",
  "alert_pulse"
]);

/**
 * Materialize the full deterministic tactile micro-SFX WAV pack into outDir.
 */
export function generateTactileSfxPack(outDir, names = TACTILE_SFX_NAMES) {
  if (typeof outDir !== "string" || !outDir.trim()) {
    throw new TypeError("generateTactileSfxPack requires a non-empty outDir string");
  }
  if (!Array.isArray(names) || names.length === 0) {
    throw new TypeError("generateTactileSfxPack names must be a non-empty array of cue names");
  }
  for (const name of names) {
    if (typeof name !== "string" || !name.trim()) {
      throw new TypeError("generateTactileSfxPack cue names must be non-empty strings");
    }
    if (!TACTILE_SFX_NAMES.includes(name)) {
      throw new Error(`Unknown tactile SFX cue "${name}". Expected one of: ${TACTILE_SFX_NAMES.join(", ")}`);
    }
  }
  const absDir = path.resolve(outDir.trim());
  fs.mkdirSync(absDir, { recursive: true });
  const generated = [];
  for (const name of names) {
    const outPath = path.join(absDir, `${name}.wav`);
    const wavBuf = encodeMonoWav(synthCueSamples(name), SAMPLE_RATE);
    fs.writeFileSync(outPath, wavBuf);
    generated.push({ name, path: outPath, bytes: wavBuf.length });
  }
  return { outDir: absDir, sampleRate: SAMPLE_RATE, files: generated };
}
