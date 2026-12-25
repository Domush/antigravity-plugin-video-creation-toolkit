import {
  CONTROL_CHAR_RE,
  UNSAFE_CSS_VALUE_RE,
  assertCleanColor,
  assertCleanFont,
  assertCleanText
} from "./hyperframes-variables.js";
import { cssColorToRgb, hslToRgb, isValidCssNamedColor, stripHtmlBlocksLinear } from "./theme-css-guard.js";

const MAX_MARKDOWN_BYTES = 512 * 1024;
const MAX_YAML_LINES = 2000;
const MAX_YAML_DEPTH = 6;
const MAX_WARNINGS = 50;
const GENERIC_FONT_TOKENS = new Set([
  "sans-serif", "serif", "monospace", "cursive", "fantasy", "system-ui", "ui-sans-serif", "ui-serif",
  "ui-monospace", "ui-rounded", "-apple-system", "blinkmacsystemfont", "segoe ui", "inherit", "initial", "unset"
]);
const DEFAULT_COLORS = Object.freeze({
  background: "#101318", surface: "#1A1F28", primary: "#E5E7EB", accent: "#2DD4BF", text: "#F9FAFB", muted: "#94A3B8", border: "#2B3240"
});
const DEFAULT_FONTS = Object.freeze({ heading: "Inter", body: "Inter", mono: "JetBrains Mono" });
const DEFAULT_BORDERS = Object.freeze({ radius: "10px", width: "1px", style: "solid" });
const CSS_BORDER_STYLES = new Set(["solid", "dashed", "dotted", "double", "none"]);
const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const DESIGN_COLOR_TOKEN_RE = /(#[0-9a-fA-F]{3,8}\b|rgba?\([^)]{1,64}\)|hsla?\([^)]{1,64}\))/g;
const DESIGN_LABEL_RE = /\b(background|foreground|highlight|secondary|primary|surface|border|canvas|ground|accent|muted|panel|brand|card|text|ink)\b/i;

export class ThemeParseError extends Error {
  constructor(message, { code = "THEME_PARSE_ERROR", line = null } = {}) {
    super(message);
    this.name = "ThemeParseError";
    this.code = code;
    this.line = line;
  }
}

const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
const toHexByte = (n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, "0").toUpperCase();

function createWarningCollector() {
  const list = [];
  let truncated = false;
  return {
    push(msg) {
      if (list.length < MAX_WARNINGS) list.push(msg);
      else if (!truncated) {
        truncated = true;
        list.push(`Additional parser warnings omitted (limit: ${MAX_WARNINGS}).`);
      }
    },
    get items() { return list; }
  };
}

function parseAlpha(raw) {
  if (raw === undefined || raw === null || raw === "") return 1;
  const str = String(raw).trim();
  const num = Number.parseFloat(str);
  if (!Number.isFinite(num)) return null;
  return str.endsWith("%") ? clamp(num / 100, 0, 1) : clamp(num, 0, 1);
}

function formatNormalizedColor(r, g, b, alpha, context) {
  return assertCleanColor(
    alpha >= 0.999
      ? `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`
      : `rgba(${Math.round(clamp(r, 0, 255))}, ${Math.round(clamp(g, 0, 255))}, ${Math.round(clamp(b, 0, 255))}, ${Number(alpha.toFixed(3))})`,
    context
  );
}

/** Normalize hex, rgb()/rgba(), hsl()/hsla(), or valid CSS named colors safely. */
export function normalizeCssColor(raw, context = "color") {
  if (typeof raw !== "string" || !raw.trim()) throw new ThemeParseError(`${context} must be a non-empty color string`, { code: "INVALID_COLOR" });
  const trimmed = raw.trim().replace(/^['"]|['"]$/g, "").trim();
  if (CONTROL_CHAR_RE.test(trimmed) || UNSAFE_CSS_VALUE_RE.test(trimmed)) {
    throw new ThemeParseError(`${context} contains unsafe characters: "${trimmed}"`, { code: "UNSAFE_COLOR" });
  }
  const hexMatch = /^#([0-9a-fA-F]{3,8})$/.exec(trimmed);
  if (hexMatch) {
    const h = hexMatch[1];
    if (![3, 4, 6, 8].includes(h.length)) throw new ThemeParseError(`${context} has invalid hex length: "${trimmed}"`, { code: "INVALID_COLOR" });
    const full = (h.length <= 4 ? h.split("").map((c) => c + c).join("") : h).toUpperCase();
    return assertCleanColor(`#${full.length === 8 && full.endsWith("FF") ? full.slice(0, 6) : full}`, context);
  }
  const rgbMatch = /^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/i.exec(trimmed);
  if (rgbMatch) {
    const chan = (v) => (v.endsWith("%") ? (Number.parseFloat(v) / 100) * 255 : Number.parseFloat(v));
    const [r, g, b, alpha] = [chan(rgbMatch[1]), chan(rgbMatch[2]), chan(rgbMatch[3]), parseAlpha(rgbMatch[4])];
    if (![r, g, b].every(Number.isFinite) || alpha === null) throw new ThemeParseError(`${context} has invalid rgb() value`, { code: "INVALID_COLOR" });
    return formatNormalizedColor(r, g, b, alpha, context);
  }
  const hslMatch = /^hsla?\(\s*(-?[0-9.]+)(?:deg)?\s*[,\s]\s*([0-9.]+)%\s*[,\s]\s*([0-9.]+)%(?:\s*[,/]\s*([0-9.]+%?))?\s*\)$/i.exec(trimmed);
  if (hslMatch) {
    const [h, s, l, alpha] = [Number.parseFloat(hslMatch[1]), Number.parseFloat(hslMatch[2]), Number.parseFloat(hslMatch[3]), parseAlpha(hslMatch[4])];
    if (![h, s, l].every(Number.isFinite) || alpha === null) throw new ThemeParseError(`${context} has invalid hsl() value`, { code: "INVALID_COLOR" });
    const [r, g, b] = hslToRgb(h, s, l);
    return formatNormalizedColor(r, g, b, alpha, context);
  }
  if (isValidCssNamedColor(trimmed)) return assertCleanColor(trimmed.toLowerCase(), context);
  throw new ThemeParseError(`${context} is not a recognized CSS color: "${trimmed}"`, { code: "INVALID_COLOR" });
}

function relativeLuminance(color) {
  const rgb = cssColorToRgb(color);
  if (!rgb) return null;
  const [r, g, b] = rgb.map((c) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function colorSaturation(color) {
  const rgb = cssColorToRgb(color);
  if (!rgb) return 0;
  const [r, g, b] = rgb.map((v) => v / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  if (max === min) return 0;
  const d = max - min;
  return (max + min) / 2 > 0.5 ? d / (2 - max - min) : d / (max + min);
}

function contrastRatio(a, b) {
  const la = relativeLuminance(a), lb = relativeLuminance(b);
  if (la === null || lb === null) return 0;
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Strip HTML, script/style blocks, comments, javascript: URLs, and control chars from untrusted prose. */
export function sanitizeUntrustedProse(text, maxLength = 2000) {
  if (typeof text !== "string" || !text) return "";
  const cleaned = stripHtmlBlocksLinear(text, { stripAllTags: true }).text
    .replace(/javascript\s*:/gi, "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/[ \t]+/g, " ")
    .replace(/\r?\n\s*\r?\n+/g, "\n")
    .trim();
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 3).trim()}...` : cleaned;
}

/** Extract and sanitize the primary font family from a CSS font stack, stripping generic fallbacks. */
export function cleanPrimaryFontName(raw) {
  if (typeof raw !== "string") return null;
  for (const part of raw.split(",")) {
    const cleaned = part.trim().replace(/^['"]|['"]$/g, "").trim();
    if (!cleaned || GENERIC_FONT_TOKENS.has(cleaned.toLowerCase())) continue;
    return assertCleanFont(cleaned, "font");
  }
  return null;
}

function scanQuoted(line, onChar) {
  let s = false, d = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === "\\" && d) { i += 1; continue; }
    if (ch === "'" && !d) s = !s;
    else if (ch === '"' && !s) d = !d;
    else if (!s && !d) { const stop = onChar(ch, i); if (stop !== undefined) return stop; }
  }
  return -1;
}

const stripYamlComment = (line) => {
  const idx = scanQuoted(line, (ch, i) => (ch === "#" && (i === 0 || /\s/.test(line[i - 1])) ? i : undefined));
  return idx >= 0 ? line.slice(0, idx) : line;
};
const findKeyColon = (text) => scanQuoted(text, (ch, i) => (ch === ":" && (i + 1 === text.length || /[\s{[]/.test(text[i + 1])) ? i : undefined));

function splitTopLevel(str, sep, lineNo) {
  const parts = [];
  let start = 0, s = false, d = false, depth = 0;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str[i];
    if (ch === "\\" && d) { i += 1; continue; }
    if (ch === "'" && !d) s = !s;
    else if (ch === '"' && !s) d = !d;
    else if (!s && !d) {
      if (ch === "{" || ch === "[") depth += 1;
      else if (ch === "}" || ch === "]") {
        if (--depth < 0) throw new ThemeParseError(`Unmatched closing "${ch}"`, { code: "YAML_SYNTAX", line: lineNo });
      } else if (ch === sep && depth === 0) { parts.push(str.slice(start, i)); start = i + 1; }
    }
  }
  if (s || d) throw new ThemeParseError("Unclosed quote in YAML value", { code: "YAML_SYNTAX", line: lineNo });
  if (depth !== 0) throw new ThemeParseError("Unclosed brace or bracket in YAML value", { code: "YAML_SYNTAX", line: lineNo });
  parts.push(str.slice(start));
  return parts;
}

function unescapeDoubleQuotedYaml(body) {
  return body.replace(/\\(["\\ntr])/g, (_, ch) => (ch === "n" ? "\n" : ch === "t" ? "\t" : ch === "r" ? "\r" : ch));
}

function parseYamlScalar(raw, lineNo, depth) {
  const t = raw.trim();
  if (!t) return "";
  if (/^!{1,2}\S/.test(t) || /^[&*][a-zA-Z0-9_-]+/.test(t)) {
    throw new ThemeParseError(`Disallowed YAML tag/anchor/alias "${t.slice(0, 32)}"`, { code: "YAML_UNSAFE", line: lineNo });
  }
  if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
    if (depth >= MAX_YAML_DEPTH) throw new ThemeParseError("YAML nesting depth exceeded", { code: "YAML_DEPTH", line: lineNo });
    const inner = t.slice(1, -1).trim();
    if (t.startsWith("[")) return inner ? splitTopLevel(inner, ",", lineNo).map((x) => parseYamlScalar(x, lineNo, depth + 1)) : [];
    const obj = Object.create(null);
    if (!inner) return obj;
    for (const entry of splitTopLevel(inner, ",", lineNo)) {
      const seg = entry.trim();
      const ci = findKeyColon(seg);
      if (!seg || ci <= 0) throw new ThemeParseError(`Invalid inline mapping entry "${seg}"`, { code: "YAML_SYNTAX", line: lineNo });
      const k = seg.slice(0, ci).trim().replace(/^['"]|['"]$/g, "");
      if (!k || FORBIDDEN_KEYS.has(k)) throw new ThemeParseError(`Invalid YAML key "${k}"`, { code: "YAML_UNSAFE", line: lineNo });
      obj[k] = parseYamlScalar(seg.slice(ci + 1), lineNo, depth + 1);
    }
    return obj;
  }
  if (t.startsWith('"') && t.endsWith('"')) return unescapeDoubleQuotedYaml(t.slice(1, -1));
  if (t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1).replace(/''/g, "'");
  if (t.startsWith('"') || t.startsWith("'") || t.startsWith("{") || t.startsWith("[")) {
    throw new ThemeParseError(`Unclosed delimiter in YAML value "${t.slice(0, 40)}"`, { code: "YAML_SYNTAX", line: lineNo });
  }
  if (t === "true") return true;
  if (t === "false") return false;
  if (t === "null" || t === "~") return null;
  if (/^-?(?:0|[1-9]\d*)(?:\.\d+)?$/.test(t)) return Number(t);
  return t;
}

/** Strict bounded YAML frontmatter parser (zero external dependencies, prototype-free mappings). */
export function parseYamlFrontmatter(markdown) {
  if (typeof markdown !== "string") throw new ThemeParseError("Markdown input must be a string", { code: "INVALID_INPUT" });
  if (Buffer.byteLength(markdown, "utf8") > MAX_MARKDOWN_BYTES) {
    throw new ThemeParseError(`Markdown exceeds max size (${MAX_MARKDOWN_BYTES} bytes)`, { code: "SIZE_LIMIT" });
  }
  const lines = markdown.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") throw new ThemeParseError("FRAME.md must begin with YAML frontmatter delimiter '---'", { code: "MISSING_FRONTMATTER", line: 1 });
  const endIdx = lines.findIndex((l, idx) => idx > 0 && l.trim() === "---");
  if (endIdx === -1) throw new ThemeParseError("Unclosed YAML frontmatter delimiter '---'", { code: "UNCLOSED_FRONTMATTER", line: 1 });
  if (endIdx > MAX_YAML_LINES) throw new ThemeParseError(`YAML frontmatter exceeds ${MAX_YAML_LINES} lines`, { code: "SIZE_LIMIT" });
  const yamlLines = lines.slice(1, endIdx);

  const parseBlock = (startIdx, minIndent, depth) => {
    if (depth > MAX_YAML_DEPTH) throw new ThemeParseError("YAML nesting depth exceeded", { code: "YAML_DEPTH", line: startIdx + 2 });
    const result = Object.create(null);
    let i = startIdx;
    while (i < yamlLines.length) {
      const lineNo = i + 2;
      const rawLine = yamlLines[i];
      if (/^\t/.test(rawLine)) throw new ThemeParseError("Tabs are not allowed for YAML indentation", { code: "YAML_SYNTAX", line: lineNo });
      const stripped = stripYamlComment(rawLine);
      if (!stripped.trim()) { i += 1; continue; }
      const indent = rawLine.length - rawLine.trimStart().length;
      if (indent < minIndent) break;
      if (indent > minIndent) throw new ThemeParseError("Unexpected indentation increase in YAML", { code: "YAML_SYNTAX", line: lineNo });
      const content = stripped.trim();
      const ci = findKeyColon(content);
      if (ci <= 0) throw new ThemeParseError(`Expected 'key: value' syntax, got "${content.slice(0, 50)}"`, { code: "YAML_SYNTAX", line: lineNo });
      const key = content.slice(0, ci).trim().replace(/^['"]|['"]$/g, "");
      if (!key || FORBIDDEN_KEYS.has(key)) throw new ThemeParseError(`Invalid or unsafe YAML key "${key}"`, { code: "YAML_UNSAFE", line: lineNo });
      const rest = content.slice(ci + 1).trim();

      if (rest === ">" || rest === ">-" || rest === "|" || rest === "|-") {
        const chunk = [];
        let j = i + 1, blockIndent = -1;
        while (j < yamlLines.length) {
          const bl = yamlLines[j];
          const bi = bl.length - bl.trimStart().length;
          if (!bl.trim()) { chunk.push(""); j += 1; continue; }
          if (bi <= indent) break;
          if (blockIndent === -1) blockIndent = bi;
          chunk.push(bl.slice(Math.min(bi, blockIndent)));
          j += 1;
        }
        result[key] = (rest.startsWith(">") ? chunk.join(" ").replace(/\s+/g, " ") : chunk.join("\n")).trim();
        i = j; continue;
      }
      if (rest === "") {
        let j = i + 1;
        while (j < yamlLines.length && !stripYamlComment(yamlLines[j]).trim()) j += 1;
        const nextIndent = j < yamlLines.length ? yamlLines[j].length - yamlLines[j].trimStart().length : -1;
        if (nextIndent > indent) {
          if (stripYamlComment(yamlLines[j]).trim().startsWith("- ")) {
            const arr = [];
            while (j < yamlLines.length) {
              const al = stripYamlComment(yamlLines[j]);
              if (!al.trim()) { j += 1; continue; }
              if (al.length - al.trimStart().length < nextIndent) break;
              if (!al.trim().startsWith("- ")) throw new ThemeParseError("Invalid YAML list item", { code: "YAML_SYNTAX", line: j + 2 });
              arr.push(parseYamlScalar(al.trim().slice(2), j + 2, depth + 1)); j += 1;
            }
            result[key] = arr;
          } else {
            const child = parseBlock(j, nextIndent, depth + 1);
            result[key] = child.value; j = child.nextIdx;
          }
          i = j; continue;
        }
        result[key] = ""; i += 1; continue;
      }
      result[key] = parseYamlScalar(rest, lineNo, depth);
      i += 1;
    }
    return { value: result, nextIdx: i };
  };
  return { data: parseBlock(0, 0, 0).value, body: lines.slice(endIdx + 1).join("\n") };
}

function mapColorsToSemanticRoles(rawEntries, warn) {
  const palette = Object.entries(rawEntries);
  if (palette.length === 0) return { colors: { ...DEFAULT_COLORS }, semanticSource: {} };
  const find = (re) => palette.find(([k]) => re.test(k.toLowerCase()))?.[1] || null;
  const explicit = {
    background: find(/^(background|ground|bg|canvas|paper|cream|base)$/),
    surface: find(/^(surface|card|tile|panel|elevated|tile-strong|navy-soft)$/),
    text: find(/^(text|ink|foreground|fg|on-background)$/),
    primary: find(/^(primary|brand|dominant|main)$/),
    accent: find(/^(accent|highlight|coral|voltage|secondary|pink|cta)$/),
    muted: find(/^(muted|subtle|caption|dim|gray|grey|slate)$/),
    border: find(/^(border|hairline|rule|divider|outline|line)$/)
  };
  const uniqueRgbColors = [...new Set(palette.map(([, v]) => v).filter((v) => cssColorToRgb(v) !== null))];
  const byLumAsc = [...uniqueRgbColors].sort((a, b) => (relativeLuminance(a) ?? 0.5) - (relativeLuminance(b) ?? 0.5));
  const background = explicit.background || byLumAsc[byLumAsc.length - 1] || DEFAULT_COLORS.background;
  const bgLum = relativeLuminance(background) ?? 0.1;
  const text = explicit.text
    || [...uniqueRgbColors].sort((a, b) => contrastRatio(b, background) - contrastRatio(a, background))[0]
    || (bgLum > 0.5 ? "#141413" : "#F9FAFB");
  const surface = explicit.surface
    || byLumAsc.find((c) => c !== background && c !== text && Math.abs((relativeLuminance(c) ?? 0) - bgLum) < 0.25)
    || byLumAsc.find((c) => c !== background && c !== text)
    || background;
  const rest = uniqueRgbColors.filter((c) => c !== background && c !== text && c !== surface);
  const accent = explicit.accent || [...rest].sort((a, b) => colorSaturation(b) - colorSaturation(a))[0] || DEFAULT_COLORS.accent;
  const primary = explicit.primary || rest.find((c) => c !== accent) || (byLumAsc[0] !== background ? byLumAsc[0] : text) || DEFAULT_COLORS.primary;
  const colors = { background, surface, primary, accent, text, ...(explicit.muted ? { muted: explicit.muted } : {}), ...(explicit.border ? { border: explicit.border } : {}) };
  if (!explicit.background) warn.push("Inferred background color from palette luminance.");
  if (!explicit.accent) warn.push("Inferred accent color from palette saturation.");
  const semanticSource = Object.fromEntries(Object.entries(explicit).map(([k, v]) => [k, Boolean(v)]));
  return { colors, semanticSource };
}

function extractGuidelines(body) {
  const dos = [], donts = [];
  let section = null;
  for (const line of body.split(/\r?\n/)) {
    const h = /^#{2,4}\s+(.*)$/.exec(line.trim());
    if (h) {
      const label = h[1].trim().toLowerCase();
      section = /^don['’]?ts?\b/.test(label) ? "dont" : (/^do['’]?s?\b/.test(label) || label === "do") ? "do" : null;
      continue;
    }
    const bullet = section && /^[-*+]\s+(.+)$/.exec(line.trim());
    const safe = bullet ? sanitizeUntrustedProse(bullet[1], 240) : "";
    if (!safe) continue;
    if (section === "do" && dos.length < 12) dos.push(safe);
    if (section === "dont" && donts.length < 12) donts.push(safe);
  }
  return { dos, donts };
}

function sanitizeBorderScalar(val, fallback = null) {
  if (typeof val !== "string" && typeof val !== "number") return fallback;
  const c = String(val).trim();
  return !c || CONTROL_CHAR_RE.test(c) || UNSAFE_CSS_VALUE_RE.test(c) || c.length > 48 ? fallback : c;
}

function sanitizeSpacingMap(rawSpacing) {
  const out = {};
  if (!rawSpacing || typeof rawSpacing !== "object" || Array.isArray(rawSpacing)) return out;
  for (const [k, v] of Object.entries(rawSpacing)) {
    if (FORBIDDEN_KEYS.has(k) || !/^[a-zA-Z0-9_-]{1,40}$/.test(k)) continue;
    const clean = sanitizeBorderScalar(v, null);
    if (clean !== null) out[k] = clean;
  }
  return out;
}

function buildThemeObject({ id, name, description, source, colors, fontRoles, borders, surfaces }) {
  const fonts = { heading: fontRoles.heading || fontRoles.body || DEFAULT_FONTS.heading, body: fontRoles.body || fontRoles.heading || DEFAULT_FONTS.body, mono: fontRoles.mono || DEFAULT_FONTS.mono };
  return {
    ...(id ? { id: assertCleanText(id, "id") } : {}),
    ...(name ? { name } : {}), ...(description ? { description } : {}),
    source, colors, fonts,
    captions: { style: "clean", highlightColor: colors.accent, position: "bottom-center", maxWordsPerLine: 5 },
    borders, surfaces,
    fontAudit: { status: "pending", missingFonts: [], checkedAt: null, notes: null }
  };
}

/** Strictly parse a HyperFrames `FRAME.md` document into a validated v2 theme payload. */
export function parseFrameMd(markdown, { id = null, name = null, source = "hyperframes-frame-preset" } = {}) {
  const { data, body } = parseYamlFrontmatter(markdown);
  const warn = createWarningCollector();
  if (!data.colors || typeof data.colors !== "object" || Array.isArray(data.colors)) {
    throw new ThemeParseError("FRAME.md frontmatter must define a non-empty 'colors' mapping", { code: "MISSING_COLORS" });
  }
  const normalizedColors = Object.fromEntries(Object.entries(data.colors).map(([k, v]) => [k, normalizeCssColor(String(v), `FRAME.md colors.${k}`)]));
  const { colors } = mapColorsToSemanticRoles(normalizedColors, warn);
  const fontRoles = {};
  if (data.typography && typeof data.typography === "object" && !Array.isArray(data.typography)) {
    for (const [role, entry] of Object.entries(data.typography)) {
      const fam = typeof entry === "string" ? entry : entry?.fontFamily;
      const clean = typeof fam === "string" ? cleanPrimaryFontName(fam) : null;
      if (!clean) continue;
      const k = role.toLowerCase();
      if (/(mono|code|label|kicker|caption|unit)/.test(k)) fontRoles.mono ||= clean;
      else if (/(^body$|body-|lead|text|card-title|reading|button|tag-)/.test(k)) fontRoles.body ||= clean;
      else if (/(display|headline|hero|quote-pull|stat-figure|title-card|^title$|^h[1-3]$|^name$)/.test(k)) {
        if (/^(display|headline)$/.test(k) || !fontRoles.heading) fontRoles.heading = clean;
      }
    }
  }
  if (typeof data.fontFamily === "string") { const clean = cleanPrimaryFontName(data.fontFamily); if (clean) { fontRoles.heading ||= clean; fontRoles.body ||= clean; } }
  if (!fontRoles.heading && !fontRoles.body) warn.push("No typography fontFamily found in FRAME.md; defaulted to Inter.");
  const spacing = sanitizeSpacingMap(data.spacing);
  const borderSrc = data.borders && typeof data.borders === "object" ? data.borders : {};
  const borders = {
    radius: sanitizeBorderScalar(spacing["radius-md"] || spacing["radius-card"] || spacing.radius || borderSrc.radius, DEFAULT_BORDERS.radius),
    width: sanitizeBorderScalar(spacing.hairline || spacing.rule || borderSrc.width, DEFAULT_BORDERS.width),
    style: CSS_BORDER_STYLES.has(String(borderSrc.style || "").toLowerCase()) ? String(borderSrc.style).toLowerCase() : DEFAULT_BORDERS.style
  };
  const hasShadow = data.shadows && typeof data.shadows === "object" && Object.entries(data.shadows).some(([k, v]) => k !== "none" && String(v).toLowerCase() !== "none");
  const safeName = (name || (typeof data.name === "string" ? data.name : null)) ? sanitizeUntrustedProse(name || data.name, 100) : null;
  const description = typeof data.description === "string" && data.description.trim() ? sanitizeUntrustedProse(data.description, 260) : null;
  const theme = buildThemeObject({ id, name: safeName, description, source, colors, fontRoles, borders, surfaces: { elevation: hasShadow ? "subtle" : "flat", backdrop: "solid", grainOpacity: 0 } });
  return { theme, confidence: "high", confidenceScore: 1, warnings: warn.items, extractedTokens: { colors: normalizedColors, fonts: fontRoles, borders, spacing, name: safeName, description }, guidelines: extractGuidelines(body) };
}

/** Best-effort heuristic parser for free-form `DESIGN.md` documents. */
export function parseDesignMd(markdown, { id = null, name = null, source = "awesome-design-md" } = {}) {
  if (typeof markdown !== "string") throw new ThemeParseError("DESIGN.md input must be a string", { code: "INVALID_INPUT" });
  if (Buffer.byteLength(markdown, "utf8") > MAX_MARKDOWN_BYTES) throw new ThemeParseError(`DESIGN.md exceeds max size (${MAX_MARKDOWN_BYTES} bytes)`, { code: "SIZE_LIMIT" });
  const warn = createWarningCollector();
  const rawNoBom = markdown.replace(/^\uFEFF/, "");
  const linear = stripHtmlBlocksLinear(rawNoBom, { stripAllTags: false });
  const stripped = linear.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "");
  if (linear.changed || stripped.length !== linear.text.length) warn.push("Stripped HTML comments, scripts/styles, or control characters from DESIGN.md.");
  const rawColors = {};
  const seenColorValues = new Set();
  for (const line of stripped.split(/\r?\n/)) {
    const tokens = line.match(DESIGN_COLOR_TOKEN_RE);
    if (!tokens) continue;
    const label = DESIGN_LABEL_RE.exec(line)?.[1]?.toLowerCase() || null;
    for (const tok of tokens) {
      try {
        const norm = normalizeCssColor(tok, "DESIGN.md color");
        if (label && !(label in rawColors)) { rawColors[label] = norm; seenColorValues.add(norm); }
        else if (!seenColorValues.has(norm)) { rawColors[`color${Object.keys(rawColors).length + 1}`] = norm; seenColorValues.add(norm); }
      } catch { warn.push(`Ignored invalid color token "${tok.slice(0, 32)}".`); }
    }
  }
  const { colors, semanticSource } = mapColorsToSemanticRoles(rawColors, warn);
  const fontRoles = {}, fontLineRe = /\b(heading|display|title|body|paragraph|mono|code|monospace|primary|font[- ]?family|typeface)\b[^:\n|]{0,24}[:|]\s*`?([^`\n|]+)`?/gi;
  let fm;
  while ((fm = fontLineRe.exec(stripped)) !== null) {
    const label = fm[1].toLowerCase(), candidate = fm[2].trim().replace(/\s*\(.*$/, "");
    if (!candidate || candidate.length > 80) continue;
    if (UNSAFE_CSS_VALUE_RE.test(candidate) || /['"]\s*;|expression|script/i.test(candidate)) { warn.push("Rejected unsafe font candidate in DESIGN.md."); continue; }
    try {
      const clean = cleanPrimaryFontName(candidate);
      if (!clean || !/^[a-zA-Z0-9][a-zA-Z0-9 .+-]{0,60}$/.test(clean)) continue;
      if (/(mono|code)/.test(label) && !fontRoles.mono) fontRoles.mono = clean;
      else if (/(body|paragraph)/.test(label) && !fontRoles.body) fontRoles.body = clean;
      else if (/(heading|display|title|primary|font|typeface)/.test(label) && !fontRoles.heading) fontRoles.heading = clean;
    } catch { warn.push("Skipped invalid font family candidate in DESIGN.md."); }
  }
  const explicitFonts = Object.keys(fontRoles).length;
  if (explicitFonts === 0) warn.push("No fonts extracted from DESIGN.md; defaulted to Inter / JetBrains Mono.");
  const radiusMatch = /border[- ]radius[:\s]+`?(\d+(?:\.\d+)?(?:px|rem|em))`?/i.exec(stripped);
  const borders = { radius: radiusMatch ? sanitizeBorderScalar(radiusMatch[1], DEFAULT_BORDERS.radius) : DEFAULT_BORDERS.radius, width: DEFAULT_BORDERS.width, style: DEFAULT_BORDERS.style };
  const surfaces = { elevation: /\b(drop[- ]shadow|elevated|box-shadow)\b/i.test(stripped) ? "subtle" : "flat", backdrop: /\b(glassmorphism|backdrop[- ]blur|frosted)\b/i.test(stripped) ? "glass" : "solid", grainOpacity: 0 };
  const safeName = sanitizeUntrustedProse(name || /^#\s+(.+)$/m.exec(stripped)?.[1] || id || "Imported Theme", 100) || "Imported Theme";
  const proseLine = stripped.split(/\r?\n/).map((l) => l.trim()).find((l) => l.length > 24 && !/^(#|\||```|[-*]\s*#)/.test(l));
  const toneSummary = proseLine ? sanitizeUntrustedProse(proseLine, 260) : null;
  const uniqueCount = seenColorValues.size;
  const score = (uniqueCount >= 5 ? 0.4 : uniqueCount >= 3 ? 0.3 : uniqueCount >= 1 ? 0.15 : 0)
    + Math.min(0.25, Object.values(semanticSource).filter(Boolean).length * 0.06) + Math.min(0.25, explicitFonts * 0.1)
    + (radiusMatch || toneSummary ? 0.05 : 0) + (uniqueCount >= 4 && explicitFonts >= 1 ? 0.05 : 0);
  const confidenceScore = Number(clamp(score, 0, 1).toFixed(2));
  const confidence = confidenceScore >= 0.7 && uniqueCount >= 4 && explicitFonts >= 1 ? "high"
    : confidenceScore >= 0.4 && uniqueCount >= 2 ? "medium" : "low";
  if (confidence === "low") warn.push("Low extraction confidence: manual token review and confirmation required before activating.");
  const theme = buildThemeObject({ id, name: safeName, description: toneSummary, source, colors, fontRoles, borders, surfaces });
  return { theme, confidence, confidenceScore, warnings: warn.items, extractedTokens: { colors: rawColors, semanticColorMap: semanticSource, fonts: fontRoles, borders, surfaces, toneSummary } };
}
