/**
 * Single-pass HTML entity decoder for metadata, scraped descriptions, and transcripts.
 * Avoids double-decoding (e.g. "&amp;lt;" decodes to "&lt;", never "<") and rejects
 * NUL, out-of-range, and lone surrogate numeric code points.
 */

export const NAMED_HTML_ENTITIES = Object.freeze({
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  middot: "·"
});

const HTML_ENTITY_RE = /&(?:([a-z]+)|#(\d+)|#x([0-9a-f]+));/gi;

/**
 * Decode common named and numeric HTML entities in a single pass.
 * Leaves unrecognized entities, NUL (0), lone surrogates, and out-of-range references unchanged.
 */
export function decodeHtmlEntities(text) {
  const src = String(text ?? "");
  if (!src.includes("&")) return src;
  return src.replace(HTML_ENTITY_RE, (match, named, dec, hex) => {
    if (named) {
      const key = named.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, key)
        ? NAMED_HTML_ENTITIES[key]
        : match;
    }
    const codePoint = dec ? Number.parseInt(dec, 10) : Number.parseInt(hex, 16);
    if (
      !Number.isInteger(codePoint) ||
      codePoint <= 0 ||
      codePoint > 0x10ffff ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff)
    ) {
      return match;
    }
    return String.fromCodePoint(codePoint);
  });
}
