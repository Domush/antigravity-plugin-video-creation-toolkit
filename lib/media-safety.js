/**
 * Unified remote media hygiene facade:
 * - Binary image dimension parsing (PNG, GIF, JPEG, WebP, SVG)
 * - SSRF blocking for loopback, private, link-local, and obfuscated IPs
 * - RIFF animated-WebP detection and atomic poster PNG conversion
 * - Magic-byte validation, deterministic cache keys, and bounded safe downloading
 */
import { createHash } from "node:crypto";
import path from "node:path";
import { assertPathInsideDir, writeFileAtomic } from "./fs-safe.js";
import {
  PNG_SIGNATURE,
  SVG_HEADER_SCAN_BYTES,
  inspectImageDimensions,
  parseGifDimensions,
  parseJpegDimensions,
  parsePngDimensions,
  parseSvgDimensions,
  parseWebpDimensions,
  stripXmlProlog
} from "./media-dimensions.js";
import { isPrivateOrReservedIp, validateRemoteUrl } from "./media-ssrf.js";
import {
  MIN_VALID_PNG_BYTES,
  convertAnimatedWebpToStaticPng,
  isAnimatedWebpBuffer,
  isAnimatedWebpFile,
  normalizeAnimatedWebpEntry,
  validatePngBuffer
} from "./media-webp.js";

export {
  MIN_VALID_PNG_BYTES,
  PNG_SIGNATURE,
  SVG_HEADER_SCAN_BYTES,
  convertAnimatedWebpToStaticPng,
  inspectImageDimensions,
  isAnimatedWebpBuffer,
  isAnimatedWebpFile,
  isPrivateOrReservedIp,
  normalizeAnimatedWebpEntry,
  parseGifDimensions,
  parseJpegDimensions,
  parsePngDimensions,
  parseSvgDimensions,
  parseWebpDimensions,
  stripXmlProlog,
  validatePngBuffer,
  validateRemoteUrl
};

const ALLOWED_CONTENT_TYPES = new Map([
  ["image/png", ".png"],
  ["image/jpeg", ".jpg"],
  ["image/jpg", ".jpg"],
  ["image/webp", ".webp"],
  ["image/gif", ".gif"],
  ["image/svg+xml", ".svg"]
]);

const DEFAULT_MIN_IMAGE_BYTES = 128;
const DEFAULT_MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const DEFAULT_FETCH_TIMEOUT_MS = 15_000;
const DEFAULT_MAX_REDIRECTS = 5;

function sanitizeSlugSegment(value, fallback = "asset") {
  const clean = String(value || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 48);
  return clean || fallback;
}

/**
 * Compute a deterministic, traversal-safe cache filename and SHA-256 key for a remote asset URL.
 */
export function computeMediaCacheKey(rawUrl, { prefix = "asset", ext = "" } = {}) {
  const normalizedUrl = String(rawUrl || "").trim();
  if (!normalizedUrl) throw new TypeError("computeMediaCacheKey requires a non-empty URL string.");
  const hash = createHash("sha256").update(normalizedUrl).digest("hex");
  const safePrefix = sanitizeSlugSegment(prefix, "asset");
  const cleanExt = ext && /^\.[a-z0-9]+$/i.test(ext) ? ext.toLowerCase() : "";
  return {
    key: hash,
    shortKey: hash.slice(0, 16),
    fileName: `${safePrefix}-${hash.slice(0, 16)}${cleanExt}`
  };
}

/**
 * Detect raster image extension from binary magic bytes (returns null for SVG/unknown).
 */
export function detectImageMagicExtension(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 3) return null;
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) return ".png";
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return ".jpg";
  if (buf.length >= 6) {
    const gif = buf.subarray(0, 6).toString("ascii");
    if (gif === "GIF87a" || gif === "GIF89a") return ".gif";
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") return ".webp";
  return null;
}

function hasSvgRootElement(buf) {
  const stripped = stripXmlProlog(buf.subarray(0, SVG_HEADER_SCAN_BYTES).toString("utf8"));
  return stripped !== null && /^<svg(?=[\s/>])/i.test(stripped);
}

/**
 * Read a Fetch Response body enforcing an upper byte limit to prevent memory exhaustion.
 */
export async function readResponseBodyWithLimit(res, maxBytes = DEFAULT_MAX_IMAGE_BYTES) {
  if (!res || typeof maxBytes !== "number" || !Number.isFinite(maxBytes) || maxBytes <= 0) {
    throw new TypeError("readResponseBodyWithLimit requires a Response and positive maxBytes.");
  }
  const contentLength = Number.parseInt(res.headers?.get?.("content-length") || "", 10);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`Remote media exceeds maximum allowed size (${contentLength} > ${maxBytes} bytes).`);
  }
  if (!res.body || typeof res.body.getReader !== "function") {
    const ab = await res.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new Error(`Remote media exceeds maximum allowed size (${ab.byteLength} > ${maxBytes} bytes).`);
    }
    return Buffer.from(ab);
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      total += chunk.length;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error(`Remote media exceeds maximum allowed size (${total} > ${maxBytes} bytes).`);
      }
      chunks.push(chunk);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

async function fetchWithValidatedRedirects(rawUrl, { fetchFn, timeoutMs, maxRedirects, lookupFn }) {
  let currentUrl = rawUrl;
  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const parsed = await validateRemoteUrl(currentUrl, { lookupFn });
    const res = await fetchFn(parsed.href, {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs)
    });
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers?.get?.("location");
      if (!location) throw new Error(`Redirect response (${res.status}) missing Location header for "${currentUrl}".`);
      if (res.body && typeof res.body.cancel === "function") await res.body.cancel();
      currentUrl = new URL(location, parsed.href).href;
      continue;
    }
    if (!res.ok) {
      if (res.body && typeof res.body.cancel === "function") await res.body.cancel();
      throw new Error(`Remote media download failed with HTTP ${res.status} for "${currentUrl}".`);
    }
    return { res, finalUrl: parsed.href };
  }
  throw new Error(`Remote media exceeded maximum redirect hops (${maxRedirects}) for "${rawUrl}".`);
}

/**
 * Download, SSRF-check, magic-byte-verify, dimension-check, and atomically cache a remote image.
 * Converts animated WebP assets into static poster PNGs automatically when `convertAnimatedWebp` is true.
 */
export async function cacheRemoteMediaAsset({
  url,
  cacheDir,
  prefix = "asset",
  role = "screenshot",
  minBytes = DEFAULT_MIN_IMAGE_BYTES,
  maxBytes = DEFAULT_MAX_IMAGE_BYTES,
  timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
  maxRedirects = DEFAULT_MAX_REDIRECTS,
  convertAnimatedWebp = true,
  fetchFn = globalThis.fetch,
  lookupFn = undefined,
  ffmpegPath = null
} = {}) {
  if (typeof cacheDir !== "string" || !cacheDir.trim()) {
    throw new TypeError("cacheRemoteMediaAsset requires a non-empty cacheDir.");
  }
  if (typeof fetchFn !== "function") {
    throw new TypeError("cacheRemoteMediaAsset requires a valid fetchFn.");
  }

  const { res, finalUrl } = await fetchWithValidatedRedirects(url, { fetchFn, timeoutMs, maxRedirects, lookupFn });
  const normalizedType = String(res.headers?.get?.("content-type") || "").split(";")[0].trim().toLowerCase();
  const isOctet = normalizedType === "application/octet-stream";
  if (!isOctet && !ALLOWED_CONTENT_TYPES.has(normalizedType)) {
    if (res.body && typeof res.body.cancel === "function") await res.body.cancel();
    throw new Error(`Unsupported remote image content-type "${normalizedType || "unknown"}" for "${finalUrl}".`);
  }

  const buf = await readResponseBodyWithLimit(res, maxBytes);
  if (buf.length < minBytes) {
    throw new Error(`Remote image payload too small (${buf.length} < ${minBytes} bytes) for "${finalUrl}".`);
  }

  const magicExt = detectImageMagicExtension(buf);
  const resolvedExt = magicExt || (hasSvgRootElement(buf) ? ".svg" : null);
  if (!resolvedExt) {
    throw new Error(`Remote payload from "${finalUrl}" failed image magic-byte verification.`);
  }
  const declaredExt = ALLOWED_CONTENT_TYPES.get(normalizedType) || null;
  if (declaredExt && declaredExt !== resolvedExt) {
    throw new Error(`Remote image content-type "${normalizedType}" conflicts with detected format "${resolvedExt}".`);
  }
  if (resolvedExt === ".png") validatePngBuffer(buf, `Remote PNG "${finalUrl}"`);

  const dims = inspectImageDimensions(buf, resolvedExt);
  if (!dims || dims.width <= 0 || dims.height <= 0) {
    throw new Error(`Remote image "${finalUrl}" reported missing or invalid pixel dimensions.`);
  }

  const { key, fileName } = computeMediaCacheKey(url, { prefix, ext: resolvedExt });
  const localPath = assertPathInsideDir(cacheDir, path.join(cacheDir, fileName), "cached media asset", { rejectSymlink: true });
  writeFileAtomic(localPath, buf);
  const sha256 = createHash("sha256").update(buf).digest("hex");

  const baseMeta = {
    cacheKey: key,
    url,
    finalUrl,
    role,
    fileName,
    localPath,
    bytes: buf.length,
    sha256,
    sourceSha256: sha256,
    width: dims.width,
    height: dims.height
  };

  if (convertAnimatedWebp && resolvedExt === ".webp" && isAnimatedWebpBuffer(buf)) {
    const poster = normalizeAnimatedWebpEntry({ sourcePath: localPath, cacheDir, role, baseMeta, ffmpegPath });
    if (poster) return poster;
  }
  return baseMeta;
}
