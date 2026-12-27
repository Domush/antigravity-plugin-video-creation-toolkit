/**
 * Pure binary image header dimension parsers for PNG, GIF, JPEG, WebP, and SVG payloads.
 * Strictly validates signatures, chunk bounds, marker rules, and finite positive dimensions.
 */

export const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const SVG_HEADER_SCAN_BYTES = 8192;

const STRICT_POSITIVE_DEC_RE = /^(?:\d+(?:\.\d+)?|\.\d+)$/;
const STRICT_SIGNED_DEC_RE = /^[-+]?(?:\d+(?:\.\d+)?|\.\d+)$/;

function parsePositiveFinite(raw) {
  if (typeof raw !== "string" || !STRICT_POSITIVE_DEC_RE.test(raw)) return null;
  const num = Number(raw);
  return Number.isFinite(num) && num > 0 ? num : null;
}

export function parsePngDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;
  if (!buf.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  if (buf.readUInt32BE(8) !== 13 || buf.toString("ascii", 12, 16) !== "IHDR") return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : null;
}

export function parseGifDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10) return null;
  const sig = buf.toString("ascii", 0, 6);
  if (sig !== "GIF87a" && sig !== "GIF89a") return null;
  const width = buf.readUInt16LE(6);
  const height = buf.readUInt16LE(8);
  return width > 0 && height > 0 ? { width, height } : null;
}

function isJpegSofMarker(marker) {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

function isJpegStandaloneMarker(marker) {
  return (
    marker === 0x00 ||
    marker === 0x01 ||
    marker === 0xd8 ||
    marker === 0xd9 ||
    (marker >= 0xd0 && marker <= 0xd7)
  );
}

export function parseJpegDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null;
  let offset = 2;
  while (offset + 1 < buf.length) {
    if (buf[offset] !== 0xff) {
      offset += 1;
      continue;
    }
    while (offset + 1 < buf.length && buf[offset + 1] === 0xff) offset += 1;
    if (offset + 1 >= buf.length) break;
    const marker = buf[offset + 1];
    if (marker === 0xd9 || marker === 0xda) return null;
    if (isJpegStandaloneMarker(marker)) {
      offset += 2;
      continue;
    }
    if (offset + 4 > buf.length) break;
    const segmentLen = buf.readUInt16BE(offset + 2);
    if (segmentLen < 2 || offset + 2 + segmentLen > buf.length) break;
    if (isJpegSofMarker(marker)) {
      if (segmentLen < 8 || offset + 10 > buf.length) return null;
      const height = buf.readUInt16BE(offset + 5);
      const width = buf.readUInt16BE(offset + 7);
      return width > 0 && height > 0 ? { width, height } : null;
    }
    offset += 2 + segmentLen;
  }
  return null;
}

export function parseWebpDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 25) return null;
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WEBP") return null;
  const chunk = buf.toString("ascii", 12, 16);
  const chunkSize = buf.readUInt32LE(16);
  if (20 + chunkSize > buf.length) return null;

  if (chunk === "VP8X" && chunkSize >= 10 && buf.length >= 30) {
    const width = 1 + buf.readUIntLE(24, 3);
    const height = 1 + buf.readUIntLE(27, 3);
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8 " && chunkSize >= 10 && buf.length >= 30 && buf[23] === 0x9d && buf[24] === 0x01 && buf[25] === 0x2a) {
    const width = buf.readUInt16LE(26) & 0x3fff;
    const height = buf.readUInt16LE(28) & 0x3fff;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  if (chunk === "VP8L" && chunkSize >= 5 && buf.length >= 25 && buf[20] === 0x2f) {
    const bits = buf.readUInt32LE(21);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >> 14) & 0x3fff) + 1;
    return width > 0 && height > 0 ? { width, height } : null;
  }
  return null;
}

function skipDoctypeDeclaration(text, startIdx) {
  let inQuote = null;
  let bracketDepth = 0;
  for (let i = startIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuote) {
      if (ch === inQuote) inQuote = null;
      continue;
    }
    if (bracketDepth > 0 && text.startsWith("<!--", i)) {
      const end = text.indexOf("-->", i + 4);
      if (end === -1) return -1;
      i = end + 2;
      continue;
    }
    if (bracketDepth > 0 && text.startsWith("<?", i)) {
      const end = text.indexOf("?>", i + 2);
      if (end === -1) return -1;
      i = end + 1;
      continue;
    }
    if (ch === '"' || ch === "'") inQuote = ch;
    else if (ch === "[") bracketDepth += 1;
    else if (ch === "]") {
      if (bracketDepth > 0) bracketDepth -= 1;
    } else if (ch === ">" && bracketDepth === 0) return i + 1;
  }
  return -1;
}

/**
 * Strip leading UTF-8 BOM, whitespace, XML comments, processing instructions, and DOCTYPE
 * declarations (including quoted strings and internal `[...]` subsets).
 * Returns null if any prolog construct is unclosed.
 */
export function stripXmlProlog(text) {
  if (typeof text !== "string") return null;
  let pos = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (pos < text.length) {
    while (pos < text.length && /\s/.test(text[pos])) pos += 1;
    if (pos >= text.length) return "";
    if (text.startsWith("<!--", pos)) {
      const end = text.indexOf("-->", pos + 4);
      if (end === -1) return null;
      pos = end + 3;
      continue;
    }
    if (text.startsWith("<?", pos)) {
      const end = text.indexOf("?>", pos + 2);
      if (end === -1) return null;
      pos = end + 2;
      continue;
    }
    if (text.slice(pos, pos + 9).toUpperCase() === "<!DOCTYPE") {
      const nextChar = text[pos + 9];
      if (nextChar === undefined) return null;
      if (/[\s[>]/.test(nextChar)) {
        const end = skipDoctypeDeclaration(text, pos + 9);
        if (end === -1) return null;
        pos = end;
        continue;
      }
    }
    return text.slice(pos);
  }
  return "";
}

function extractOpeningSvgTag(text) {
  const stripped = stripXmlProlog(text);
  if (!stripped || !/^<svg(?=[\s/>])/i.test(stripped)) return null;
  let inQuote = null;
  for (let i = 4; i < stripped.length; i += 1) {
    const ch = stripped[i];
    if (inQuote) {
      if (ch === inQuote) inQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'") inQuote = ch;
    else if (ch === ">") return stripped.slice(0, i + 1);
  }
  return null;
}

function parseSvgAttributes(openTag) {
  const attrs = new Map();
  let i = 4;
  const len = openTag.length;
  while (i < len) {
    while (i < len && /\s/.test(openTag[i])) i += 1;
    if (i >= len || openTag[i] === ">" || openTag[i] === "/") break;
    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(openTag[i])) i += 1;
    if (i === nameStart) return null;
    const key = openTag.slice(nameStart, i).toLowerCase();
    while (i < len && /\s/.test(openTag[i])) i += 1;
    if (openTag[i] !== "=") continue;
    i += 1;
    while (i < len && /\s/.test(openTag[i])) i += 1;
    const quote = openTag[i];
    if (quote !== '"' && quote !== "'") return null;
    const valStart = i + 1;
    const valEnd = openTag.indexOf(quote, valStart);
    if (valEnd === -1) return null;
    if (!attrs.has(key)) attrs.set(key, openTag.slice(valStart, valEnd));
    i = valEnd + 1;
  }
  return attrs;
}

export function parseSvgDimensions(buf) {
  if (!Buffer.isBuffer(buf)) return null;
  const openTag = extractOpeningSvgTag(buf.subarray(0, SVG_HEADER_SCAN_BYTES).toString("utf8"));
  if (!openTag) return null;
  const attrs = parseSvgAttributes(openTag);
  if (!attrs) return null;
  const rawViewBox = attrs.get("viewbox");
  if (rawViewBox !== undefined) {
    const vbMatch = rawViewBox.trim().match(/^([^\s,]+)(?:\s*,\s*|\s+)([^\s,]+)(?:\s*,\s*|\s+)([^\s,]+)(?:\s*,\s*|\s+)([^\s,]+)$/);
    if (vbMatch) {
      const minOk = STRICT_SIGNED_DEC_RE.test(vbMatch[1]) && STRICT_SIGNED_DEC_RE.test(vbMatch[2]);
      const width = parsePositiveFinite(vbMatch[3]);
      const height = parsePositiveFinite(vbMatch[4]);
      if (minOk && width !== null && height !== null) return { width, height };
    }
    return null;
  }
  const rawWidth = attrs.get("width");
  const rawHeight = attrs.get("height");
  if (rawWidth !== undefined && rawHeight !== undefined) {
    const width = parsePositiveFinite(rawWidth.trim().replace(/px$/i, ""));
    const height = parsePositiveFinite(rawHeight.trim().replace(/px$/i, ""));
    if (width !== null && height !== null) return { width, height };
  }
  return null;
}

/**
 * Inspect width and height from raw image bytes using the declared extension or magic bytes.
 */
export function inspectImageDimensions(buf, ext = "") {
  if (!Buffer.isBuffer(buf) || buf.length < 10) return null;
  const lower = String(ext || "").toLowerCase();
  if (lower === ".png") return parsePngDimensions(buf);
  if (lower === ".jpg" || lower === ".jpeg") return parseJpegDimensions(buf);
  if (lower === ".gif") return parseGifDimensions(buf);
  if (lower === ".webp") return parseWebpDimensions(buf);
  if (lower === ".svg") return parseSvgDimensions(buf);
  return parsePngDimensions(buf) || parseJpegDimensions(buf) || parseGifDimensions(buf) || parseWebpDimensions(buf);
}
