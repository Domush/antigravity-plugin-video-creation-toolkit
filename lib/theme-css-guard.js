import fs from "node:fs";
import path from "node:path";

/** Complete CSS Color Level 4 named colors mapped to `[r, g, b]` triples (excludes non-CSS names like "cream"/"charcoal"). */
export const CSS_NAMED_COLOR_RGB = Object.freeze({
  aliceblue: [240, 248, 255], antiquewhite: [250, 235, 215], aqua: [0, 255, 255], aquamarine: [127, 255, 212],
  azure: [240, 255, 255], beige: [245, 245, 220], bisque: [255, 228, 196], black: [0, 0, 0],
  blanchedalmond: [255, 235, 205], blue: [0, 0, 255], blueviolet: [138, 43, 226], brown: [165, 42, 42],
  burlywood: [222, 184, 135], cadetblue: [95, 158, 160], chartreuse: [127, 255, 0], chocolate: [210, 105, 30],
  coral: [255, 127, 80], cornflowerblue: [100, 149, 237], cornsilk: [255, 248, 220], crimson: [220, 20, 60],
  cyan: [0, 255, 255], darkblue: [0, 0, 139], darkcyan: [0, 139, 139], darkgoldenrod: [184, 134, 11],
  darkgray: [169, 169, 169], darkgreen: [0, 100, 0], darkgrey: [169, 169, 169], darkkhaki: [189, 183, 107],
  darkmagenta: [139, 0, 139], darkolivegreen: [85, 107, 47], darkorange: [255, 140, 0], darkorchid: [153, 50, 204],
  darkred: [139, 0, 0], darksalmon: [233, 150, 122], darkseagreen: [143, 188, 143], darkslateblue: [72, 61, 139],
  darkslategray: [47, 79, 79], darkslategrey: [47, 79, 79], darkturquoise: [0, 206, 209], darkviolet: [148, 0, 211],
  deeppink: [255, 20, 147], deepskyblue: [0, 191, 255], dimgray: [105, 105, 105], dimgrey: [105, 105, 105],
  dodgerblue: [30, 144, 255], firebrick: [178, 34, 34], floralwhite: [255, 250, 240], forestgreen: [34, 139, 34],
  fuchsia: [255, 0, 255], gainsboro: [220, 220, 220], ghostwhite: [248, 248, 255], gold: [255, 215, 0],
  goldenrod: [218, 165, 32], gray: [128, 128, 128], green: [0, 128, 0], greenyellow: [173, 255, 47],
  grey: [128, 128, 128], honeydew: [240, 255, 240], hotpink: [255, 105, 180], indianred: [205, 92, 92],
  indigo: [75, 0, 130], ivory: [255, 255, 240], khaki: [240, 230, 140], lavender: [230, 230, 250],
  lavenderblush: [255, 240, 245], lawngreen: [124, 252, 0], lemonchiffon: [255, 250, 205], lightblue: [173, 216, 230],
  lightcoral: [240, 128, 128], lightcyan: [224, 255, 255], lightgoldenrodyellow: [250, 250, 210], lightgray: [211, 211, 211],
  lightgreen: [144, 238, 144], lightgrey: [211, 211, 211], lightpink: [255, 182, 193], lightsalmon: [255, 160, 122],
  lightseagreen: [32, 178, 170], lightskyblue: [135, 206, 250], lightslategray: [119, 136, 153], lightslategrey: [119, 136, 153],
  lightsteelblue: [176, 196, 222], lightyellow: [255, 255, 224], lime: [0, 255, 0], limegreen: [50, 205, 50],
  linen: [250, 240, 230], magenta: [255, 0, 255], maroon: [128, 0, 0], mediumaquamarine: [102, 205, 170],
  mediumblue: [0, 0, 205], mediumorchid: [186, 85, 211], mediumpurple: [147, 112, 219], mediumseagreen: [60, 179, 113],
  mediumslateblue: [123, 104, 238], mediumspringgreen: [0, 250, 154], mediumturquoise: [72, 209, 204], mediumvioletred: [199, 21, 133],
  midnightblue: [25, 25, 112], mintcream: [245, 255, 250], mistyrose: [255, 228, 225], moccasin: [255, 228, 181],
  navajowhite: [255, 222, 173], navy: [0, 0, 128], oldlace: [253, 245, 230], olive: [128, 128, 0],
  olivedrab: [107, 142, 35], orange: [255, 165, 0], orangered: [255, 69, 0], orchid: [218, 112, 214],
  palegoldenrod: [238, 232, 170], palegreen: [152, 251, 152], paleturquoise: [175, 238, 238], palevioletred: [219, 112, 147],
  papayawhip: [255, 239, 213], peachpuff: [255, 218, 185], peru: [205, 133, 63], pink: [255, 192, 203],
  plum: [221, 160, 221], powderblue: [176, 224, 230], purple: [128, 0, 128], rebeccapurple: [102, 51, 153],
  red: [255, 0, 0], rosybrown: [188, 143, 143], royalblue: [65, 105, 225], saddlebrown: [139, 69, 19],
  salmon: [250, 128, 114], sandybrown: [244, 164, 96], seagreen: [46, 139, 87], seashell: [255, 245, 238],
  sienna: [160, 82, 45], silver: [192, 192, 192], skyblue: [135, 206, 235], slateblue: [106, 90, 205],
  slategray: [112, 128, 144], slategrey: [112, 128, 144], snow: [255, 250, 250], springgreen: [0, 255, 127],
  steelblue: [70, 130, 180], tan: [210, 180, 140], teal: [0, 128, 128], thistle: [216, 191, 216],
  tomato: [255, 99, 71], turquoise: [64, 224, 208], violet: [238, 130, 238], wheat: [245, 222, 179],
  white: [255, 255, 255], whitesmoke: [245, 245, 245], yellow: [255, 255, 0], yellowgreen: [154, 205, 50]
});

export const CSS_SPECIAL_COLOR_KEYWORDS = new Set(["transparent", "currentcolor"]);

export const UNSAFE_CSS_FUNC_RE = new RegExp(
  "\\b(?:url|expression|image-set|cross-fade)\\s*\\(|"
    + "(?:^|[^a-z0-9_-])(?:behavior|-moz-binding)\\s*:|@(?:import|charset)\\b|javascript\\s*:",
  "i"
);

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const FONT_FACE_ALLOWED_PROPS = new Set([
  "font-family",
  "font-style",
  "font-weight",
  "font-display",
  "unicode-range",
  "src"
]);
const FONT_DISPLAY_VALUES = new Set(["auto", "block", "swap", "fallback", "optional"]);
const FONT_STYLE_RE = /^(?:normal|italic|oblique(?:\s+-?\d+(?:\.\d+)?deg(?:\s+-?\d+(?:\.\d+)?deg)?)?)$/i;
const FONT_WEIGHT_RE = /^(?:normal|bold|[1-9]00(?:\s+[1-9]00)?)$/i;
const UNICODE_RANGE_RE = /^U\+[0-9A-Fa-f?-]{1,13}(?:\s*,\s*U\+[0-9A-Fa-f?-]{1,13})*$/;
const SAFE_LOCAL_FONT_URL_RE = /^(?:\/|\.\/)?(?:[a-zA-Z0-9][a-zA-Z0-9._-]*\/)*[a-zA-Z0-9][a-zA-Z0-9._-]*\.woff2$/;

/** Return true if `name` is a valid CSS Color Level 4 named color or keyword. */
export function isValidCssNamedColor(name) {
  if (typeof name !== "string") return false;
  const lower = name.trim().toLowerCase();
  return Object.hasOwn(CSS_NAMED_COLOR_RGB, lower) || CSS_SPECIAL_COLOR_KEYWORDS.has(lower);
}

const clampColor = (n, min, max) => Math.min(max, Math.max(min, n));

/** Convert HSL degrees and percentage saturation/lightness to `[r, g, b]` in 0..255. */
export function hslToRgb(h, sPct, lPct) {
  const hue = ((h % 360) + 360) % 360;
  const s = clampColor(sPct, 0, 100) / 100;
  const l = clampColor(lPct, 0, 100) / 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x]
    : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/** Parse hex, rgb()/rgba(), hsl()/hsla(), or valid CSS named colors into `[r, g, b]` (0..255) or null. */
export function cssColorToRgb(color) {
  if (typeof color !== "string") return null;
  const c = color.trim().toLowerCase();
  if (Object.hasOwn(CSS_NAMED_COLOR_RGB, c)) return CSS_NAMED_COLOR_RGB[c];
  if (/^#[0-9a-f]{3,8}$/.test(c)) {
    let body = c.slice(1);
    if (body.length === 3 || body.length === 4) body = body.split("").map((ch) => ch + ch).join("");
    return body.length === 6 || body.length === 8 ? [0, 2, 4].map((i) => Number.parseInt(body.slice(i, i + 2), 16)) : null;
  }
  const rgb = /^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)(?:\s*[,/]\s*[0-9.]+%?)?\s*\)$/.exec(c);
  if (rgb) {
    const ch = (v) => (v.endsWith("%") ? (Number.parseFloat(v) / 100) * 255 : Number.parseFloat(v));
    const vals = [ch(rgb[1]), ch(rgb[2]), ch(rgb[3])];
    return vals.every(Number.isFinite) ? vals.map((v) => clampColor(v, 0, 255)) : null;
  }
  const hsl = /^hsla?\(\s*(-?[0-9.]+)(?:deg)?\s*[,\s]\s*([0-9.]+)%\s*[,\s]\s*([0-9.]+)%(?:\s*[,/]\s*[0-9.]+%?)?\s*\)$/.exec(c);
  if (hsl) {
    const vals = [Number.parseFloat(hsl[1]), Number.parseFloat(hsl[2]), Number.parseFloat(hsl[3])];
    return vals.every(Number.isFinite) ? hslToRgb(vals[0], vals[1], vals[2]) : null;
  }
  return null;
}

/** O(n) single-pass stripper for HTML comments, `<script>`, `<style>`, and optionally all tags. */
export function stripHtmlBlocksLinear(input, { stripAllTags = false } = {}) {
  const lower = input.toLowerCase();
  const out = [];
  let i = 0;
  let changed = false;
  while (i < input.length) {
    const lt = input.indexOf("<", i);
    if (lt === -1) { out.push(input.slice(i)); break; }
    out.push(input.slice(i, lt));
    if (lower.startsWith("<!--", lt)) {
      const end = lower.indexOf("-->", lt + 4);
      i = end === -1 ? input.length : end + 3;
      out.push(" "); changed = true; continue;
    }
    const isScript = lower.startsWith("<script", lt) && (lt + 7 >= lower.length || /[\s/>]/.test(lower[lt + 7]));
    const isStyle = lower.startsWith("<style", lt) && (lt + 6 >= lower.length || /[\s/>]/.test(lower[lt + 6]));
    if (isScript || isStyle) {
      const closeTag = isScript ? "</script" : "</style";
      const endTagStart = lower.indexOf(closeTag, lt + (isScript ? 7 : 6));
      if (endTagStart === -1) i = input.length;
      else {
        const gt = input.indexOf(">", endTagStart + closeTag.length);
        i = gt === -1 ? input.length : gt + 1;
      }
      out.push(" "); changed = true; continue;
    }
    if (stripAllTags && (lower[lt + 1] === "/" || /[a-z!]/.test(lower[lt + 1] || ""))) {
      const gt = input.indexOf(">", lt + 1);
      i = gt === -1 ? input.length : gt + 1;
      out.push(" "); changed = true; continue;
    }
    out.push("<"); i = lt + 1;
  }
  return { text: out.join(""), changed };
}

/** Separator-aware check that `candidatePath` is strictly nested inside `baseDir`. */
export function isStrictlyInsideDir(baseDir, candidatePath) {
  const rel = path.relative(baseDir, candidatePath);
  return Boolean(rel && rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** Return true when an fs error indicates a missing file or a non-directory path component. */
export function isMissingPathError(err) {
  return err?.code === "ENOENT" || err?.code === "ENOTDIR";
}

function resolveWithExistingAncestor(absPath, label) {
  const missing = [];
  let cur = path.resolve(absPath);
  while (true) {
    let stat = null;
    try {
      stat = fs.lstatSync(cur);
    } catch (err) {
      if (!isMissingPathError(err)) throw err;
    }
    if (stat) {
      let realCur;
      try {
        realCur = fs.realpathSync(cur);
      } catch (err) {
        throw new Error(`${label} traverses an unresolvable or broken symlink (${cur}): ${err.message}`);
      }
      return missing.length > 0 ? path.join(realCur, ...missing.reverse()) : realCur;
    }
    const parent = path.dirname(cur);
    if (parent === cur) return path.resolve(absPath);
    missing.push(path.basename(cur));
    cur = parent;
  }
}

/**
 * Resolve `candidatePath` strictly inside `baseDir` using `fs.realpathSync` on the nearest
 * existing ancestor so symlinks cannot escape the containment root.
 */
export function resolveRealContainedPath(baseDir, candidatePath, { rejectSymlinkTarget = true, label = "path" } = {}) {
  const absBase = path.resolve(baseDir);
  const absCandidate = path.resolve(candidatePath);
  if (!isStrictlyInsideDir(absBase, absCandidate)) {
    throw new Error(`${label} "${candidatePath}" escapes base directory "${absBase}"`);
  }
  const realBase = resolveWithExistingAncestor(absBase, `${label} base`);
  if (rejectSymlinkTarget) {
    let targetStat = null;
    try {
      targetStat = fs.lstatSync(absCandidate);
    } catch (err) {
      if (!isMissingPathError(err)) throw err;
    }
    if (targetStat && targetStat.isSymbolicLink()) {
      throw new Error(`${label} "${candidatePath}" must not be a symbolic link`);
    }
  }
  const realCandidate = resolveWithExistingAncestor(absCandidate, label);
  if (!isStrictlyInsideDir(realBase, realCandidate)) {
    throw new Error(`${label} "${candidatePath}" escapes base directory "${realBase}" via symlink`);
  }
  return realCandidate;
}

function validateFontFaceDescriptor(prop, rawValue) {
  const value = rawValue.trim();
  if (!value || CONTROL_CHARS_RE.test(value) || /[;{}<>\\]|\/\*|\*\//.test(value)) {
    throw new TypeError(`fontFaceCss descriptor "${prop}" contains unsafe characters`);
  }
  if (prop === "font-family") {
    const unquoted = value.replace(/^(['"])(.*)\1$/, "$2").trim();
    if (!unquoted || /['"]/.test(unquoted) || UNSAFE_CSS_FUNC_RE.test(unquoted)) {
      throw new TypeError(`fontFaceCss invalid font-family "${value}"`);
    }
    return;
  }
  if (prop === "font-style") {
    if (!FONT_STYLE_RE.test(value)) throw new TypeError(`fontFaceCss invalid font-style "${value}"`);
    return;
  }
  if (prop === "font-weight") {
    if (!FONT_WEIGHT_RE.test(value)) throw new TypeError(`fontFaceCss invalid font-weight "${value}"`);
    return;
  }
  if (prop === "font-display") {
    if (!FONT_DISPLAY_VALUES.has(value.toLowerCase())) throw new TypeError(`fontFaceCss invalid font-display "${value}"`);
    return;
  }
  if (prop === "unicode-range") {
    if (!UNICODE_RANGE_RE.test(value)) throw new TypeError(`fontFaceCss invalid unicode-range "${value}"`);
    return;
  }
  if (prop === "src") {
    const sources = value.split(",").map((s) => s.trim()).filter(Boolean);
    if (sources.length === 0) throw new TypeError("fontFaceCss src descriptor cannot be empty");
    for (const part of sources) {
      const m = /^url\(\s*(?:"([^"]+)"|'([^']+)'|([^"'\s)]+))\s*\)(?:\s+format\(\s*(?:"woff2"|'woff2'|woff2)\s*\))?$/i.exec(part);
      if (!m) throw new TypeError(`fontFaceCss src entry must be a local .woff2 url() source: "${part}"`);
      const urlPath = (m[1] ?? m[2] ?? m[3] ?? "").trim();
      if (
        !urlPath ||
        urlPath.startsWith("//") ||
        urlPath.includes("..") ||
        urlPath.includes(":") ||
        urlPath.includes("?") ||
        urlPath.includes("#") ||
        !SAFE_LOCAL_FONT_URL_RE.test(urlPath)
      ) {
        throw new TypeError(`fontFaceCss rejects non-local or unsafe font URL "${urlPath}"`);
      }
    }
    return;
  }
  throw new TypeError(`fontFaceCss descriptor "${prop}" is not allowlisted`);
}

/**
 * Strictly validate that `fontFaceCss` consists exclusively of `@font-face { ... }` blocks
 * with allowlisted descriptors and local/relative `.woff2` `url(...)` sources.
 */
export function assertSafeFontFaceCss(fontFaceCss) {
  if (fontFaceCss === undefined || fontFaceCss === null || fontFaceCss === "") return "";
  if (typeof fontFaceCss !== "string") throw new TypeError("fontFaceCss must be a string when provided");
  const trimmed = fontFaceCss.trim();
  if (!trimmed) return "";
  if (CONTROL_CHARS_RE.test(trimmed) || /[<>\\]|\/\*|\*\//.test(trimmed)) {
    throw new TypeError("fontFaceCss contains disallowed HTML, comment, or control characters");
  }
  let pos = 0;
  let blockCount = 0;
  while (pos < trimmed.length) {
    while (pos < trimmed.length && /\s/.test(trimmed[pos])) pos += 1;
    if (pos >= trimmed.length) break;
    if (!trimmed.startsWith("@font-face", pos)) {
      throw new TypeError("fontFaceCss may only contain @font-face blocks");
    }
    pos += "@font-face".length;
    while (pos < trimmed.length && /\s/.test(trimmed[pos])) pos += 1;
    if (trimmed[pos] !== "{") {
      throw new TypeError("fontFaceCss @font-face block is missing opening '{'");
    }
    const closeIdx = trimmed.indexOf("}", pos + 1);
    if (closeIdx === -1) {
      throw new TypeError("fontFaceCss @font-face block is missing closing '}'");
    }
    const body = trimmed.slice(pos + 1, closeIdx);
    if (body.includes("{")) throw new TypeError("fontFaceCss must not contain nested blocks");
    const declarations = body.split(";");
    let declCount = 0;
    for (const rawDecl of declarations) {
      const decl = rawDecl.trim();
      if (!decl) continue;
      const colonIdx = decl.indexOf(":");
      if (colonIdx <= 0) throw new TypeError(`fontFaceCss malformed declaration "${decl}"`);
      const prop = decl.slice(0, colonIdx).trim().toLowerCase();
      if (!FONT_FACE_ALLOWED_PROPS.has(prop)) {
        throw new TypeError(`fontFaceCss descriptor "${prop}" is not allowed`);
      }
      validateFontFaceDescriptor(prop, decl.slice(colonIdx + 1));
      declCount += 1;
    }
    if (declCount === 0) throw new TypeError("fontFaceCss @font-face block cannot be empty");
    blockCount += 1;
    pos = closeIdx + 1;
  }
  if (blockCount === 0) throw new TypeError("fontFaceCss must contain at least one valid @font-face block");
  return trimmed;
}
