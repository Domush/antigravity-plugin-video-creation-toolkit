import fs from "node:fs";

/**
 * Extract lightweight visual waveform peaks and audio sanity stats from a local WAV file.
 */
export function extractWavWaveform(filePath, { barCount = 96, silenceThreshold = 0.01 } = {}) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const buf = fs.readFileSync(filePath);
  if (buf.length < 44 || buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    return null;
  }

  let audioFormat = 1;
  let channels = 1;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataSize = 0;
  let offset = 12;

  while (offset + 8 <= buf.length) {
    const id = buf.toString("ascii", offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    if (id === "fmt " && body + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(body);
      channels = buf.readUInt16LE(body + 2);
      sampleRate = buf.readUInt32LE(body + 4);
      bitsPerSample = buf.readUInt16LE(body + 14);
    } else if (id === "data") {
      dataStart = body;
      const remaining = Math.max(0, buf.length - body);
      dataSize = size === 0 || size === 0xffffffff || size > remaining ? remaining : size;
      break;
    }
    offset = body + size + (size % 2);
  }

  if (dataStart < 0 || dataSize <= 0 || channels <= 0 || sampleRate <= 0) return null;
  const bytesPerSample = bitsPerSample / 8;
  const frameSize = bytesPerSample * channels;
  if (![2, 3, 4].includes(bytesPerSample) || frameSize <= 0) return null;

  const totalFrames = Math.floor(dataSize / frameSize);
  if (totalFrames <= 0) return null;

  const readSample = (pos) => {
    if (audioFormat === 3 && bytesPerSample === 4) {
      return Math.max(-1, Math.min(1, buf.readFloatLE(pos)));
    }
    if (bytesPerSample === 2) return buf.readInt16LE(pos) / 32768;
    if (bytesPerSample === 3) {
      const b0 = buf[pos];
      const b1 = buf[pos + 1];
      const b2 = buf[pos + 2];
      let val = b0 | (b1 << 8) | (b2 << 16);
      if (val & 0x800000) val |= ~0xffffff;
      return val / 8388608;
    }
    if (bytesPerSample === 4) return buf.readInt32LE(pos) / 2147483648;
    return 0;
  };

  const cleanBars = Math.max(16, Math.min(256, Math.round(Number(barCount) || 96)));
  const framesPerBar = Math.max(1, Math.floor(totalFrames / cleanBars));
  const bars = new Array(cleanBars).fill(0);
  let maxAbs = 0;
  let clippedSamples = 0;
  let firstActiveFrame = -1;
  let lastActiveFrame = -1;

  // Stride slightly on very long clips (>60s) to stay under ~10ms
  const stride = totalFrames > sampleRate * 60 ? 4 : 1;
  for (let f = 0; f < totalFrames; f += stride) {
    let framePeak = 0;
    const base = dataStart + f * frameSize;
    for (let ch = 0; ch < channels; ch += 1) {
      const a = Math.abs(readSample(base + ch * bytesPerSample));
      if (a > framePeak) framePeak = a;
    }
    if (framePeak > maxAbs) maxAbs = framePeak;
    if (framePeak >= 0.995) clippedSamples += 1;
    if (framePeak >= silenceThreshold) {
      if (firstActiveFrame === -1) firstActiveFrame = f;
      lastActiveFrame = f;
    }
    const bucket = Math.min(cleanBars - 1, Math.floor(f / framesPerBar));
    if (framePeak > bars[bucket]) bars[bucket] = framePeak;
  }

  const durationSec = Math.round((totalFrames / sampleRate) * 1000) / 1000;
  const peakDb = maxAbs > 0 ? Math.round(20 * Math.log10(maxAbs) * 100) / 100 : -96;
  const leadingSilenceMs =
    firstActiveFrame === -1 ? Math.round(durationSec * 1000) : Math.round((firstActiveFrame / sampleRate) * 1000);
  const trailingSilenceMs =
    lastActiveFrame === -1
      ? Math.round(durationSec * 1000)
      : Math.round(((totalFrames - 1 - lastActiveFrame) / sampleRate) * 1000);

  return {
    sampleRate,
    channels,
    bitsPerSample,
    durationSec,
    peakDb,
    clippedSamples,
    leadingSilenceMs,
    trailingSilenceMs,
    bars: bars.map((v) => Math.round(v * 1000) / 1000)
  };
}
