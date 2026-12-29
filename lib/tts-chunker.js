/**
 * Deterministic narration chunker and sequential synthesis helper for Higgs Audio v3.
 * Splits long narration cleanly at sentence boundaries, then clause boundaries, then
 * word boundaries as a last resort, concatenating chunk WAVs with a short natural pause.
 */
import fs from "node:fs";
import path from "node:path";
import { concatenateVoiceoverSegments, readWavInfo } from "./media-audio.js";
import { execBinary } from "./media.js";

export const DEFAULT_TTS_CHUNK_MAX_WORDS = 45;
export const DEFAULT_TTS_CHUNK_MAX_CHARS = 320;
export const DEFAULT_INTER_CHUNK_PAUSE_MS = 90;

function validatePositiveInt(value, name) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new TypeError(`${name} must be a positive safe integer (received ${String(value)})`);
  }
  return value;
}

function countWords(text) {
  const trimmed = String(text ?? "").trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function hashStringDeterministic(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/**
 * Compute a deterministic, non-robotic breath pause in milliseconds.
 * Seeded strictly from `prevText` and `index` (never `Math.random()`) so renders stay reproducible.
 */
export function computeHumanPauseMs({
  prevText = "",
  isChapterBreak = false,
  isChunkBreak = false,
  index = 0,
  explicitPauseMs = null,
  humanize = true
} = {}) {
  if (explicitPauseMs !== null && explicitPauseMs !== undefined) {
    if (typeof explicitPauseMs !== "number" || !Number.isFinite(explicitPauseMs) || explicitPauseMs < 0) {
      throw new TypeError(`computeHumanPauseMs explicitPauseMs must be a non-negative finite number (received ${String(explicitPauseMs)})`);
    }
    if (humanize === false) {
      return Math.round(explicitPauseMs);
    }
  }

  let minMs;
  let maxMs;
  if (isChunkBreak) {
    minMs = 90;
    maxMs = 160;
  } else if (isChapterBreak) {
    minMs = 540;
    maxMs = 760;
  } else if (countWords(prevText) >= 18) {
    minMs = 380;
    maxMs = 540;
  } else {
    minMs = 240;
    maxMs = 370;
  }

  const seed = hashStringDeterministic(`${String(prevText ?? "")}:${String(index ?? 0)}`);
  const span = maxMs - minMs + 1;
  return minMs + (seed % span);
}

function fitsChunk(text, maxWords, maxChars) {
  return countWords(text) <= maxWords && text.length <= maxChars;
}

/**
 * Split text by a boundary regex while preserving trailing punctuation attached to each unit.
 */
function splitKeepingBoundary(text, boundaryRe) {
  const parts = [];
  let lastIndex = 0;
  boundaryRe.lastIndex = 0;
  let match;
  while ((match = boundaryRe.exec(text)) !== null) {
    const end = match.index + match[0].length;
    const piece = text.slice(lastIndex, end).trim();
    if (piece) parts.push(piece);
    lastIndex = end;
  }
  const remainder = text.slice(lastIndex).trim();
  if (remainder) parts.push(remainder);
  return parts;
}

function splitByWords(text, maxWords, maxChars) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const chunks = [];
  let current = [];
  let currentLen = 0;

  for (const word of words) {
    const nextLen = current.length === 0 ? word.length : currentLen + 1 + word.length;
    const wouldExceed = current.length > 0 && (current.length + 1 > maxWords || nextLen > maxChars);
    if (wouldExceed) {
      chunks.push(current.join(" "));
      current = [word];
      currentLen = word.length;
    } else {
      current.push(word);
      currentLen = nextLen;
    }
  }
  if (current.length > 0) chunks.push(current.join(" "));
  return chunks;
}

function packUnits(units, maxWords, maxChars) {
  const packed = [];
  let current = "";
  for (const unit of units) {
    if (!unit) continue;
    if (!current) {
      current = unit;
      continue;
    }
    const candidate = `${current} ${unit}`;
    if (fitsChunk(candidate, maxWords, maxChars)) {
      current = candidate;
    } else {
      packed.push(current);
      current = unit;
    }
  }
  if (current) packed.push(current);
  return packed;
}

/**
 * Split long narration into Higgs-safe chunks preserving exact word order and punctuation.
 * Returns `[text]` untouched (trimmed) when already within `maxWords` and `maxChars`.
 */
export function splitNarrationIntoChunks(
  text,
  { maxWords = DEFAULT_TTS_CHUNK_MAX_WORDS, maxChars = DEFAULT_TTS_CHUNK_MAX_CHARS } = {}
) {
  if (typeof text !== "string") {
    throw new TypeError("splitNarrationIntoChunks requires text to be a string");
  }
  const cleanMaxWords = validatePositiveInt(maxWords, "maxWords");
  const cleanMaxChars = validatePositiveInt(maxChars, "maxChars");

  const trimmed = text.trim();
  if (!trimmed) return [];
  if (fitsChunk(trimmed, cleanMaxWords, cleanMaxChars)) {
    return [trimmed];
  }

  // 1. Prefer sentence boundaries (. ! ? optionally followed by closing quote/bracket)
  const sentences = splitKeepingBoundary(trimmed, /[.!?]["')\]]*(?=\s+)/g);
  const refined = [];

  for (const sentence of sentences) {
    if (fitsChunk(sentence, cleanMaxWords, cleanMaxChars)) {
      refined.push(sentence);
      continue;
    }
    // 2. Fall back to clause boundaries (; : ,)
    const clauses = splitKeepingBoundary(sentence, /[;:,](?=\s+)/g);
    const clausePacked = packUnits(clauses, cleanMaxWords, cleanMaxChars);
    for (const clause of clausePacked) {
      if (fitsChunk(clause, cleanMaxWords, cleanMaxChars)) {
        refined.push(clause);
      } else {
        // 3. Word boundary split as last resort
        refined.push(...splitByWords(clause, cleanMaxWords, cleanMaxChars));
      }
    }
  }

  return packUnits(refined, cleanMaxWords, cleanMaxChars);
}

/**
 * Synthesize a segment via `provider`, automatically chunking long narration into
 * sequential Higgs-safe calls and concatenating them cleanly with a short pause.
 */
export async function synthesizeWithAutoChunking({
  provider,
  text,
  outputPath,
  quantization,
  backend,
  speed = 1.0,
  referenceAudio = null,
  referenceText = null,
  autoDownload = false,
  config = {},
  cwd = process.cwd(),
  maxWords = DEFAULT_TTS_CHUNK_MAX_WORDS,
  maxChars = DEFAULT_TTS_CHUNK_MAX_CHARS,
  interChunkPauseMs = undefined,
  humanizePauses = undefined,
  targetLufs = -16,
  ffmpegPath = "ffmpeg",
  binaryRunner = execBinary
}) {
  if (!provider || typeof provider.synthesize !== "function") {
    throw new TypeError("synthesizeWithAutoChunking requires a provider with a synthesize() method");
  }
  const chunks = splitNarrationIntoChunks(text, { maxWords, maxChars });
  if (chunks.length === 0) {
    throw new TypeError("synthesizeWithAutoChunking requires non-empty narration text");
  }

  if (chunks.length === 1) {
    const res = await provider.synthesize({
      text: chunks[0],
      outputPath,
      quantization,
      backend,
      speed,
      referenceAudio,
      referenceText,
      autoDownload,
      config,
      cwd
    });
    return { ...res, chunkCount: 1, chunks };
  }

  const absOut = path.resolve(outputPath);
  const tempDir = fs.mkdtempSync(
    path.join(path.dirname(absOut), `.chunks_${path.basename(absOut, path.extname(absOut))}_`)
  );

  const chunkPaths = [];
  let lastRes = null;
  let detectedSampleRate = null;
  let chunk0RefAudio = referenceAudio;
  let chunk0RefText = referenceText;

  try {
    for (let i = 0; i < chunks.length; i += 1) {
      const chunkText = chunks[i];
      const chunkPath = path.join(tempDir, `chunk_${String(i).padStart(3, "0")}.wav`);
      const synthRes = await provider.synthesize({
        text: chunkText,
        outputPath: chunkPath,
        quantization,
        backend,
        speed,
        referenceAudio: chunk0RefAudio,
        referenceText: chunk0RefText,
        autoDownload,
        config,
        cwd
      });
      if (!fs.existsSync(chunkPath) || fs.statSync(chunkPath).size === 0) {
        throw new Error(`TTS chunk #${i + 1}/${chunks.length} did not produce a non-empty WAV at ${chunkPath}`);
      }
      const info = readWavInfo(chunkPath);
      if (!detectedSampleRate && (synthRes?.sampleRate || info?.sampleRate)) {
        detectedSampleRate = synthRes?.sampleRate || info?.sampleRate;
      }
      if (i === 0 && !referenceAudio) {
        chunk0RefAudio = chunkPath;
        chunk0RefText = chunkText;
      }
      const hasExplicitChunkPause = interChunkPauseMs !== undefined && interChunkPauseMs !== null;
      const effectivePauseBase = hasExplicitChunkPause ? interChunkPauseMs : DEFAULT_INTER_CHUNK_PAUSE_MS;
      const shouldHumanizeChunk = humanizePauses !== undefined ? Boolean(humanizePauses) : !hasExplicitChunkPause;
      const chunkPauseMs = i < chunks.length - 1
        ? computeHumanPauseMs({
            prevText: chunkText,
            isChunkBreak: true,
            index: i,
            explicitPauseMs: effectivePauseBase,
            humanize: shouldHumanizeChunk
          })
        : 0;
      chunkPaths.push({ audioPath: chunkPath, pauseAfterMs: chunkPauseMs });
      lastRes = synthRes;
    }

    const concatRes = await concatenateVoiceoverSegments({
      segments: chunkPaths,
      pauseBetweenSegmentsMs: interChunkPauseMs ?? DEFAULT_INTER_CHUNK_PAUSE_MS,
      outputPath: absOut,
      targetLufs,
      sampleRate: detectedSampleRate,
      ffmpegPath,
      binaryRunner,
      cwd
    });

    const outInfo = readWavInfo(absOut);
    const totalDurationSec =
      outInfo?.durationSec ??
      chunkPaths.reduce((acc, p, idx) => {
        const d = readWavInfo(p.audioPath)?.durationSec ?? 0;
        const pause = idx < chunkPaths.length - 1 ? (p.pauseAfterMs ?? interChunkPauseMs ?? DEFAULT_INTER_CHUNK_PAUSE_MS) / 1000 : 0;
        return acc + d + pause;
      }, 0);

    return {
      ...lastRes,
      outputPath: absOut,
      durationSec: Math.round(totalDurationSec * 1000) / 1000,
      sampleRate: outInfo?.sampleRate || concatRes.sampleRate || detectedSampleRate || 24000,
      chunkCount: chunks.length,
      chunks
    };
  } finally {
    if (fs.existsSync(tempDir)) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch (cleanupErr) {
        process.stderr.write(`[vct] Warning: failed to remove temporary chunk directory "${tempDir}": ${cleanupErr.message}\n`);
      }
    }
  }
}
