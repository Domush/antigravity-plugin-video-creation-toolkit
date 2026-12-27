/**
 * Animated-WebP RIFF chunk detection, strict PNG integrity validation, and atomic
 * FFmpeg poster PNG conversion so HTML <img> elements never receive animated WebP streams.
 */
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolveFfmpegWithLibx264 } from "./ffmpeg-resolver.js";
import { assertPathInsideDir, assertRegularNonSymlinkFile, lstatIfExists } from "./fs-safe.js";
import { PNG_SIGNATURE, parsePngDimensions } from "./media-dimensions.js";

const WEBP_HEADER_BYTES = 12;
const WEBP_ANIM_FLAG = 0x02;
const MAX_RIFF_CHUNKS = 1024;
const FFMPEG_CONVERT_TIMEOUT_MS = 60_000;
export const MIN_VALID_PNG_BYTES = 58;

function isWebpRiffHeader(header) {
  return (
    header.length >= WEBP_HEADER_BYTES &&
    header.toString("ascii", 0, 4) === "RIFF" &&
    header.toString("ascii", 8, 12) === "WEBP"
  );
}

function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function safeUnlink(targetPath) {
  try {
    fs.rmSync(targetPath, { force: true });
  } catch (cleanupErr) {
    process.stderr.write(`media-webp: failed to remove temp file "${targetPath}": ${cleanupErr.message}\n`);
  }
}

/**
 * Return true when an in-memory WebP buffer declares animation via the VP8X animation flag
 * or contains ANIM/ANMF chunks. Fails fast if a WebP exceeds MAX_RIFF_CHUNKS.
 */
export function isAnimatedWebpBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 21 || !isWebpRiffHeader(buf)) return false;
  let offset = WEBP_HEADER_BYTES;
  for (let i = 0; i < MAX_RIFF_CHUNKS; i += 1) {
    if (offset + 8 > buf.length) return false;
    const fourcc = buf.toString("ascii", offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const payloadStart = offset + 8;
    if (fourcc === "VP8X" && chunkSize >= 10 && payloadStart < buf.length && (buf[payloadStart] & WEBP_ANIM_FLAG) !== 0) {
      return true;
    }
    if (fourcc === "ANIM" || fourcc === "ANMF") return true;
    const nextOffset = payloadStart + chunkSize + (chunkSize & 1);
    if (nextOffset <= offset || nextOffset > buf.length) return false;
    offset = nextOffset;
  }
  if (offset + 8 <= buf.length) {
    throw new Error(`WebP buffer exceeds maximum inspected RIFF chunk limit (${MAX_RIFF_CHUNKS}).`);
  }
  return false;
}

/**
 * Inspect RIFF chunk headers on disk without loading the full image into memory.
 */
export function isAnimatedWebpFile(filePath) {
  if (!filePath || typeof filePath !== "string") return false;
  const lst = lstatIfExists(filePath);
  if (!lst) return false;
  let effectiveStat = lst;
  if (lst.isSymbolicLink()) {
    try {
      effectiveStat = fs.statSync(filePath);
    } catch (err) {
      if (err?.code === "ENOENT" || err?.code === "EISDIR") return false;
      throw new Error(`Unable to stat symlink target "${filePath}": ${err.message}`, { cause: err });
    }
  }
  if (!effectiveStat.isFile() || effectiveStat.size < 21) return false;

  let fd;
  try {
    fd = fs.openSync(filePath, "r");
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "EISDIR") return false;
    throw new Error(`Unable to inspect WebP header for "${filePath}": ${err.message}`, { cause: err });
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size < 21) return false;
    const header = Buffer.alloc(WEBP_HEADER_BYTES);
    if (fs.readSync(fd, header, 0, WEBP_HEADER_BYTES, 0) < WEBP_HEADER_BYTES || !isWebpRiffHeader(header)) {
      return false;
    }
    const chunkHead = Buffer.alloc(9);
    let offset = WEBP_HEADER_BYTES;
    for (let i = 0; i < MAX_RIFF_CHUNKS; i += 1) {
      if (offset + 8 > st.size) return false;
      const toRead = Math.min(9, st.size - offset);
      const read = fs.readSync(fd, chunkHead, 0, toRead, offset);
      if (read < 8) return false;
      const fourcc = chunkHead.toString("ascii", 0, 4);
      const chunkSize = chunkHead.readUInt32LE(4);
      if (fourcc === "VP8X" && chunkSize >= 10 && read >= 9 && (chunkHead[8] & WEBP_ANIM_FLAG) !== 0) return true;
      if (fourcc === "ANIM" || fourcc === "ANMF") return true;
      const nextOffset = offset + 8 + chunkSize + (chunkSize & 1);
      if (nextOffset <= offset || nextOffset > st.size) return false;
      offset = nextOffset;
    }
    if (offset + 8 <= st.size) {
      throw new Error(`WebP file "${filePath}" exceeds maximum inspected RIFF chunk limit (${MAX_RIFF_CHUNKS}).`);
    }
    return false;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Validate PNG signature, strict IHDR header, non-empty IDAT payload, and exact EOF IEND chunk.
 */
export function validatePngBuffer(buf, label = "PNG buffer") {
  if (!Buffer.isBuffer(buf) || buf.length < MIN_VALID_PNG_BYTES || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    throw new Error(`${label} is not a valid PNG image.`);
  }
  let seenHeader = false;
  let seenNonEmptyIdat = false;
  let seenValidIend = false;
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const chunkLen = buf.readUInt32BE(offset);
    const chunkEnd = offset + 12 + chunkLen;
    if (chunkEnd > buf.length) break;
    const chunkType = buf.toString("ascii", offset + 4, offset + 8);
    if (chunkType === "IHDR") seenHeader = chunkLen === 13 && offset === 8;
    else if (chunkType === "IDAT" && chunkLen > 0) seenNonEmptyIdat = true;
    else if (chunkType === "IEND") {
      seenValidIend = seenHeader && seenNonEmptyIdat && chunkLen === 0 && chunkEnd === buf.length;
      break;
    }
    offset = chunkEnd;
  }
  if (!seenValidIend) {
    throw new Error(`${label} is structurally incomplete or contains trailing bytes after IEND.`);
  }
  const dims = parsePngDimensions(buf);
  if (!dims || dims.width <= 0 || dims.height <= 0) {
    throw new Error(`${label} reports invalid pixel dimensions.`);
  }
  return dims;
}

function tryReuseValidPoster(outputPath, inputStat, sourceSha256, expectedSourceSha256) {
  const outStat = lstatIfExists(outputPath);
  if (!outStat) return null;
  if (outStat.isSymbolicLink()) throw new Error(`Refusing to overwrite or reuse symlink poster path "${outputPath}".`);
  if (!outStat.isFile()) throw new Error(`Poster path "${outputPath}" exists and is not a regular file.`);
  if (outStat.size <= 0) return null;
  const fresh = expectedSourceSha256 ? expectedSourceSha256 === sourceSha256 : outStat.mtimeMs >= inputStat.mtimeMs;
  if (!fresh) return null;

  const buf = fs.readFileSync(outputPath);
  try {
    const dims = validatePngBuffer(buf, `Cached poster PNG "${outputPath}"`);
    return { outputPath, buf, dims, sourceSha256, reused: true };
  } catch (err) {
    throw new Error(`Cached poster PNG "${outputPath}" is corrupt and cannot be reused: ${err.message}`, { cause: err });
  }
}

/**
 * Extract a static PNG poster frame from an animated WebP via FFmpeg using an atomic rename.
 */
export function convertAnimatedWebpToStaticPng({
  inputPath,
  outputPath,
  expectedSourceSha256 = null,
  ffmpegPath = null,
  spawnSyncFn = spawnSync
} = {}) {
  if (!inputPath || typeof inputPath !== "string") {
    throw new TypeError('convertAnimatedWebpToStaticPng requires a non-empty "inputPath".');
  }
  if (!outputPath || typeof outputPath !== "string") {
    throw new TypeError('convertAnimatedWebpToStaticPng requires a non-empty "outputPath".');
  }
  const inputStat = assertRegularNonSymlinkFile(inputPath, "animated WebP source");
  const sourceSha256 = sha256Hex(fs.readFileSync(inputPath));
  const cached = tryReuseValidPoster(outputPath, inputStat, sourceSha256, expectedSourceSha256);
  if (cached) return cached;

  const resolvedFfmpeg = ffmpegPath || resolveFfmpegWithLibx264();
  const outDir = path.dirname(outputPath);
  fs.mkdirSync(outDir, { recursive: true });
  const tmpPath = path.join(outDir, `.${path.basename(outputPath)}.${process.pid}.${randomUUID()}.tmp.png`);

  try {
    const res = spawnSyncFn(
      resolvedFfmpeg,
      ["-hide_banner", "-loglevel", "error", "-y", "-i", inputPath, "-vf", "thumbnail=n=60", "-frames:v", "1", "-fps_mode", "vfr", tmpPath],
      { encoding: "utf8", shell: false, windowsHide: true, timeout: FFMPEG_CONVERT_TIMEOUT_MS }
    );
    if (res.error) {
      throw new Error(`Failed to execute ffmpeg ("${resolvedFfmpeg}") on animated WebP "${inputPath}": ${res.error.message}`, { cause: res.error });
    }
    if (res.status !== 0) {
      const diag = String(res.stderr || res.stdout || "").trim();
      const sigLabel = res.signal ? `, signal ${res.signal}` : "";
      throw new Error(`ffmpeg failed converting animated WebP "${inputPath}" to static PNG (exit ${res.status}${sigLabel})${diag ? `: ${diag}` : ""}`);
    }
    assertRegularNonSymlinkFile(tmpPath, `converted poster PNG for "${inputPath}"`);
    const buf = fs.readFileSync(tmpPath);
    const dims = validatePngBuffer(buf, `Converted poster PNG for "${inputPath}"`);
    fs.renameSync(tmpPath, outputPath);
    return { outputPath, buf, dims, sourceSha256, reused: false };
  } catch (err) {
    safeUnlink(tmpPath);
    throw err;
  }
}

/**
 * If sourcePath is an animated WebP inside cacheDir (and not a badge), convert it to a sibling
 * static PNG poster and return normalized metadata; otherwise return null.
 */
export function normalizeAnimatedWebpEntry({
  sourcePath,
  cacheDir,
  role = "screenshot",
  baseMeta = {},
  ffmpegPath = null,
  spawnSyncFn = spawnSync
} = {}) {
  if (!cacheDir || typeof cacheDir !== "string" || !cacheDir.trim()) {
    throw new TypeError('normalizeAnimatedWebpEntry requires a non-empty "cacheDir".');
  }
  if (!sourcePath || typeof sourcePath !== "string" || !sourcePath.trim()) {
    throw new TypeError('normalizeAnimatedWebpEntry requires a non-empty "sourcePath".');
  }
  if (role === "badge") return null;

  const canonicalSource = assertPathInsideDir(cacheDir, sourcePath, "animated WebP source", { rejectSymlink: true });
  assertRegularNonSymlinkFile(canonicalSource, "animated WebP source");
  if (!isAnimatedWebpFile(canonicalSource)) return null;

  const posterFileName = `${path.basename(canonicalSource, path.extname(canonicalSource))}-poster.png`;
  const posterPath = assertPathInsideDir(cacheDir, path.join(cacheDir, posterFileName), "poster output", { rejectSymlink: true });
  const { buf, dims, sourceSha256 } = convertAnimatedWebpToStaticPng({
    inputPath: canonicalSource,
    outputPath: posterPath,
    expectedSourceSha256: baseMeta?.sourceSha256 || null,
    ffmpegPath,
    spawnSyncFn
  });

  return {
    ...baseMeta,
    role: role === "screenshot" ? "demo-webp" : role,
    fileName: posterFileName,
    localPath: posterPath,
    bytes: buf.length,
    sha256: sha256Hex(buf),
    sourceSha256,
    width: dims.width,
    height: dims.height,
    convertedFromAnimatedWebp: true
  };
}
