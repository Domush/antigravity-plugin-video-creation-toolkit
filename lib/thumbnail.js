import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildMediaChildEnv, execBinary, resolveProjectFile } from "./media.js";

/**
 * Parse binary PGM (P5) buffer and compute non-blank contrast + Laplacian edge sharpness score.
 */
function scoreGrayscalePgm(buf) {
  if (!buf || buf.length < 16 || buf.toString("ascii", 0, 2) !== "P5") {
    return { score: 0, mean: 0, stdDev: 0, sharpness: 0 };
  }
  let idx = 2;
  const tokens = [];
  while (tokens.length < 3 && idx < buf.length) {
    while (idx < buf.length && /\s/.test(String.fromCharCode(buf[idx]))) idx += 1;
    if (buf[idx] === 35) {
      while (idx < buf.length && buf[idx] !== 10) idx += 1;
      continue;
    }
    const start = idx;
    while (idx < buf.length && !/\s/.test(String.fromCharCode(buf[idx]))) idx += 1;
    tokens.push(buf.toString("ascii", start, idx));
  }
  idx += 1; // single whitespace byte after maxval
  const width = Number.parseInt(tokens[0], 10);
  const height = Number.parseInt(tokens[1], 10);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width < 4 || height < 4 || idx + width * height > buf.length) {
    return { score: 0, mean: 0, stdDev: 0, sharpness: 0 };
  }
  const pixels = buf.subarray(idx, idx + width * height);
  const n = pixels.length;
  let sum = 0;
  for (let i = 0; i < n; i += 1) sum += pixels[i];
  const mean = sum / n;
  let varSum = 0;
  for (let i = 0; i < n; i += 1) {
    const d = pixels[i] - mean;
    varSum += d * d;
  }
  const stdDev = Math.sqrt(varSum / n);
  if (stdDev < 6) return { score: 0, mean, stdDev, sharpness: 0 };

  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;
  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const c = row + x;
      const lap = 4 * pixels[c] - pixels[c - 1] - pixels[c + 1] - pixels[c - width] - pixels[c + width];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount += 1;
    }
  }
  const lapMean = lapSum / Math.max(1, lapCount);
  const sharpness = Math.sqrt(Math.max(0, lapSqSum / Math.max(1, lapCount) - lapMean * lapMean));
  const exposureFactor = mean < 18 || mean > 240 ? 0.45 : 1.0;
  const score = Math.round((sharpness * 0.7 + stdDev * 0.3) * exposureFactor * 100) / 100;
  return {
    score,
    mean: Math.round(mean * 10) / 10,
    stdDev: Math.round(stdDev * 10) / 10,
    sharpness: Math.round(sharpness * 10) / 10
  };
}

/**
 * Sample candidate frames from videoPath, score sharpness/contrast, and extract the best cover frame.
 */
export async function extractSmartThumbnail({
  videoPath,
  outPath,
  sampleCount = 8,
  config = {},
  cwd = process.cwd(),
  binaryRunner = execBinary
} = {}) {
  const resolvedVideo = resolveProjectFile(cwd, videoPath);
  if (!fs.existsSync(resolvedVideo) || !fs.statSync(resolvedVideo).isFile()) {
    throw new Error(`Video file not found: ${resolvedVideo}`);
  }
  const resolvedOut = resolveProjectFile(cwd, outPath);
  const env = buildMediaChildEnv(config, process.env);
  const ffprobeBin = config?.ffprobePath || "ffprobe";
  const ffmpegBin = config?.ffmpegPath || "ffmpeg";

  const probeRes = await binaryRunner(
    ffprobeBin,
    ["-v", "quiet", "-print_format", "json", "-show_format", resolvedVideo],
    { cwd, timeoutMs: 20000, env }
  );
  const durationSec = Number.parseFloat(JSON.parse(probeRes?.stdout || "{}")?.format?.duration || "0");
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`Unable to probe positive duration for ${resolvedVideo}`);
  }

  const count = Math.max(3, Math.min(20, Math.round(Number(sampleCount) || 8)));
  const startSec = durationSec * 0.08;
  const endSec = durationSec * 0.92;
  const step = count > 1 ? (endSec - startSec) / (count - 1) : 0;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-thumb-"));
  try {
    const candidates = [];
    for (let i = 0; i < count; i += 1) {
      const ts = Math.round((startSec + i * step) * 1000) / 1000;
      const pgmPath = path.join(tmpDir, `cand_${i}.pgm`);
      await binaryRunner(
        ffmpegBin,
        ["-y", "-ss", String(ts), "-i", resolvedVideo, "-frames:v", "1", "-vf", "scale=320:-1,format=gray", pgmPath],
        { cwd, timeoutMs: 30000, env }
      );
      const metrics = fs.existsSync(pgmPath) ? scoreGrayscalePgm(fs.readFileSync(pgmPath)) : { score: 0 };
      candidates.push({ timestampSec: ts, ...metrics });
    }
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    await binaryRunner(
      ffmpegBin,
      ["-y", "-ss", String(best.timestampSec), "-i", resolvedVideo, "-frames:v", "1", resolvedOut],
      { cwd, timeoutMs: 45000, env }
    );
    return {
      ok: true,
      outPath: resolvedOut,
      selectedTimestampSec: best.timestampSec,
      score: best.score,
      candidates
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}
