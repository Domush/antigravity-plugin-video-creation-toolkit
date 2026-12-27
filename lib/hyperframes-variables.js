import fs from "node:fs";
import path from "node:path";
import { resolveProjectFile } from "./media.js";
import { assertColorTokenKeys, toColorVarSlug } from "./color-tokens.js";
import { PROFILE_SCHEMA_VERSION, isPlainObject } from "./profile-schema.js";
import { parseResolution } from "./render-resolution.js";
import {
  UNSAFE_CSS_FUNC_RE,
  assertSafeFontFaceCss,
  isValidCssNamedColor,
  resolveRealContainedPath
} from "./theme-css-guard.js";
export {
  buildDecoupledCoverLayout,
  normalizeCoverHoldSec,
  renderCoverOverlayMount
} from "./hyperframes-cover.js";

/** Exact 18 font families bundled with HyperFrames renderers. */
export const BUNDLED_HYPERFRAMES_FONTS = Object.freeze([
  "Inter", "Montserrat", "Outfit", "Nunito", "Oswald", "League Gothic",
  "Archivo Black", "Space Mono", "IBM Plex Mono", "JetBrains Mono",
  "EB Garamond", "Playfair Display", "Source Code Pro", "Noto Sans JP",
  "Roboto", "Open Sans", "Lato", "Poppins"
]);

const COLOR_VAR_MAP = Object.freeze([
  ["background", "color-ground", "Background"],
  ["surface", "color-surface", "Surface"],
  ["primary", "color-primary", "Primary"],
  ["accent", "color-accent", "Accent"],
  ["text", "color-ink", "Text"],
  ["muted", "color-muted", "Muted"],
  ["border", "color-border", "Border"]
]);
const FONT_VAR_MAP = Object.freeze([
  ["heading", "font-display", "Display Font"],
  ["body", "font-body", "Body Font"],
  ["mono", "font-mono", "Monospace Font"]
]);
const BORDER_VAR_MAP = Object.freeze([
  ["radius", "border-radius", "Border Radius"],
  ["width", "border-width", "Border Width"],
  ["style", "border-style", "Border Style"]
]);
const SURFACE_STR_VAR_MAP = Object.freeze([
  ["elevation", "surface-elevation", "Surface Elevation"],
  ["backdrop", "surface-backdrop", "Surface Backdrop"]
]);

export const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
export const UNSAFE_CSS_VALUE_RE = new RegExp(
  "[;{}<>\\\\]|\\/\\*|\\*\\/|\\b(?:url|expression|image-set|cross-fade)\\s*\\(|"
    + "(?:^|[^a-z0-9_-])(?:behavior|-moz-binding)\\s*:|@(?:import|charset)\\b|javascript\\s*:",
  "i"
);
export const SAFE_COLOR_RE = /^(#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgba?|hsla?)\([0-9.,%\s/+-]+\)|[a-zA-Z]{3,32})$/;
export const SAFE_COMPOSITION_ID_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
export const SAFE_LANG_RE = /^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/;
const SAFE_CSS_VAR_ID_RE = /^[a-z][a-z0-9-]*$/;
const SAFE_ASPECT_RATIO_RE = /^\d+(?:\.\d+)?:\d+(?:\.\d+)?$/;

export function escapeHtmlAttr(value) {
  return String(value).replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export function escapeHtmlText(value) {
  return String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function toTitleLabel(key) {
  return toColorVarSlug(key).split("-").filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join(" ");
}

export function assertCleanColor(value, context) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${context} must be a non-empty CSS color string`);
  const trimmed = value.trim();
  if (CONTROL_CHAR_RE.test(trimmed) || UNSAFE_CSS_VALUE_RE.test(trimmed) || !SAFE_COLOR_RE.test(trimmed)) {
    throw new TypeError(`${context} contains an invalid CSS color value: "${trimmed}"`);
  }
  if (/^[a-zA-Z]+$/.test(trimmed) && !isValidCssNamedColor(trimmed)) {
    throw new TypeError(`${context} contains an unknown CSS named color: "${trimmed}"`);
  }
  return trimmed;
}

export function assertCleanFont(value, context) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${context} must be a non-empty font family string`);
  const trimmed = value.trim();
  if (CONTROL_CHAR_RE.test(trimmed) || UNSAFE_CSS_VALUE_RE.test(trimmed) || trimmed.includes('"') || trimmed.includes("'")) {
    throw new TypeError(`${context} contains unsupported characters for CSS font family: "${trimmed}"`);
  }
  return trimmed;
}

export function assertCleanText(value, context) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${context} must be a non-empty string`);
  const trimmed = value.trim();
  if (CONTROL_CHAR_RE.test(trimmed)) throw new TypeError(`${context} must not contain control characters`);
  return trimmed;
}

function assertCleanCssScalar(value, context) {
  const clean = assertCleanText(value, context);
  if (UNSAFE_CSS_VALUE_RE.test(clean) || UNSAFE_CSS_FUNC_RE.test(clean)) {
    throw new TypeError(`${context} contains unsupported CSS characters`);
  }
  return clean;
}

export function resolveContainedOutputPath(cwd, outPath) {
  if (typeof cwd !== "string" || !cwd.trim()) throw new TypeError("cwd must be a non-empty directory path string");
  if (typeof outPath !== "string" || !outPath.trim()) throw new TypeError("outPath must be a non-empty relative or workspace path string");
  const absCwd = path.resolve(cwd);
  const resolved = resolveProjectFile(absCwd, outPath.trim());
  return resolveRealContainedPath(absCwd, resolved, { rejectSymlinkTarget: true, label: "outPath" });
}

function normalizeCompositionId(compositionId) {
  const id = assertCleanText(compositionId, "compositionId");
  if (!SAFE_COMPOSITION_ID_RE.test(id)) {
    throw new TypeError(`compositionId "${id}" must start with a letter and contain only letters, digits, hyphens, or underscores (max 64 chars)`);
  }
  return id;
}

function unwrapProfileOrTheme(input, fnName) {
  if (!isPlainObject(input)) throw new TypeError(`${fnName} requires a v2 profile object or standalone theme plain object`);
  if (Object.hasOwn(input, "schemaVersion")) {
    if (input.schemaVersion !== PROFILE_SCHEMA_VERSION) {
      throw new TypeError(`${fnName} only supports profile schemaVersion ${PROFILE_SCHEMA_VERSION}, got ${String(input.schemaVersion)}`);
    }
    if (!isPlainObject(input.theme)) throw new TypeError(`${fnName} requires profile.theme to be a plain object`);
    if (input.format !== undefined && input.format !== null && !isPlainObject(input.format)) {
      throw new TypeError(`${fnName} requires profile.format to be a plain object when provided`);
    }
    if (input.editorial !== undefined && input.editorial !== null && !isPlainObject(input.editorial)) {
      throw new TypeError(`${fnName} requires profile.editorial to be a plain object when provided`);
    }
    const lang = isPlainObject(input.editorial?.script) && typeof input.editorial.script.language === "string"
      ? input.editorial.script.language.trim()
      : null;
    return { isProfile: true, theme: input.theme, format: input.format || null, language: lang };
  }
  return { isProfile: false, theme: input, format: null, language: null };
}

function resolveDimensions({ format, width, height }) {
  if (width !== null && width !== undefined && height !== null && height !== undefined) {
    if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
      throw new TypeError("width and height must be positive integers");
    }
    return { width, height };
  }
  if (width !== null && width !== undefined) throw new TypeError("height is required when width is specified");
  if (height !== null && height !== undefined) throw new TypeError("width is required when height is specified");
  return parseResolution(typeof format?.resolution === "string" && format.resolution.trim() ? format.resolution.trim() : "1920x1080");
}

function resolveFps(format, explicitFps) {
  const candidate = explicitFps !== undefined && explicitFps !== null ? explicitFps : format?.fps;
  if (candidate === undefined || candidate === null) return null;
  if (typeof candidate !== "number" || !Number.isFinite(candidate) || candidate < 1 || candidate > 240) {
    throw new TypeError("fps must be a finite number between 1 and 240");
  }
  return candidate;
}

/**
 * Convert a VCT v2 profile or standalone theme axis into HyperFrames composition variables
 * matching `data-composition-variables` (`[{ id, type, label, default }]`).
 */
export function buildBrandCompositionVariables(
  profileOrTheme,
  { includeFonts = true, includeCaptions = true, includeBorders = true, includeSurfaces = true, includeFormatMeta = false } = {}
) {
  const { theme, format } = unwrapProfileOrTheme(profileOrTheme, "buildBrandCompositionVariables");
  for (const [k, v] of Object.entries({ includeFonts, includeCaptions, includeBorders, includeSurfaces, includeFormatMeta })) {
    if (typeof v !== "boolean") throw new TypeError(`${k} must be a boolean`);
  }

  const variables = [];
  const seenIds = new Set();
  const pushVar = (entry) => {
    if (seenIds.has(entry.id)) return;
    seenIds.add(entry.id);
    variables.push(entry);
  };
  const pushMapped = (section, name, map, type, sanitize) => {
    if (section === undefined || section === null) return;
    if (!isPlainObject(section)) throw new TypeError(`${name} must be a plain object`);
    for (const [key, varId, label] of map) {
      if (Object.hasOwn(section, key) && section[key] !== undefined && section[key] !== null) {
        pushVar({ id: varId, type, label, default: sanitize(section[key], `${name}.${key}`) });
      }
    }
  };

  if (theme.colors !== undefined && theme.colors !== null) {
    if (!isPlainObject(theme.colors)) throw new TypeError("theme.colors must be a plain object");
    const mappedKeys = new Set(COLOR_VAR_MAP.map(([k]) => k));
    const initialSlugs = new Map(
      COLOR_VAR_MAP
        .filter(([k]) => Object.hasOwn(theme.colors, k) && theme.colors[k] !== undefined && theme.colors[k] !== null)
        .map(([k, varId]) => [varId.slice(6), k])
    );
    assertColorTokenKeys(theme.colors, { context: "theme", initialSlugs });
    pushMapped(theme.colors, "theme.colors", COLOR_VAR_MAP, "color", assertCleanColor);
    for (const [key, value] of Object.entries(theme.colors)) {
      if (mappedKeys.has(key) || value === undefined || value === null) continue;
      const slug = toColorVarSlug(key);
      if (!slug || !SAFE_CSS_VAR_ID_RE.test(slug)) {
        throw new TypeError(`theme.colors key "${key}" cannot be converted into a valid CSS variable id`);
      }
      pushVar({ id: `color-${slug}`, type: "color", label: toTitleLabel(key), default: assertCleanColor(value, `theme.colors.${key}`) });
    }
  }

  if (includeCaptions && theme.captions !== undefined && theme.captions !== null) {
    if (!isPlainObject(theme.captions)) throw new TypeError("theme.captions must be a plain object");
    const cap = theme.captions;
    if (cap.style !== undefined && cap.style !== null) {
      pushVar({ id: "caption-style", type: "string", label: "Caption Style", default: assertCleanCssScalar(cap.style, "theme.captions.style") });
    }
    if (cap.highlightColor !== undefined && cap.highlightColor !== null) {
      pushVar({
        id: "color-caption-highlight",
        type: "color",
        label: "Caption Highlight",
        default: assertCleanColor(cap.highlightColor, "theme.captions.highlightColor")
      });
    }
    if (cap.position !== undefined && cap.position !== null) {
      pushVar({ id: "caption-position", type: "string", label: "Caption Position", default: assertCleanCssScalar(cap.position, "theme.captions.position") });
    }
    if (cap.maxWordsPerLine !== undefined && cap.maxWordsPerLine !== null) {
      if (typeof cap.maxWordsPerLine !== "number" || !Number.isInteger(cap.maxWordsPerLine) || cap.maxWordsPerLine < 1 || cap.maxWordsPerLine > 16) {
        throw new TypeError("theme.captions.maxWordsPerLine must be an integer between 1 and 16");
      }
      pushVar({ id: "caption-max-words", type: "number", label: "Caption Max Words", default: cap.maxWordsPerLine });
    }
  }

  if (includeFonts) pushMapped(theme.fonts, "theme.fonts", FONT_VAR_MAP, "string", assertCleanFont);
  if (includeBorders) pushMapped(theme.borders, "theme.borders", BORDER_VAR_MAP, "string", assertCleanCssScalar);
  if (includeSurfaces && theme.surfaces !== undefined && theme.surfaces !== null) {
    pushMapped(theme.surfaces, "theme.surfaces", SURFACE_STR_VAR_MAP, "string", assertCleanCssScalar);
    const grain = theme.surfaces.grainOpacity;
    if (grain !== undefined && grain !== null) {
      if (typeof grain !== "number" || !Number.isFinite(grain) || grain < 0 || grain > 1) {
        throw new TypeError("theme.surfaces.grainOpacity must be a finite number between 0 and 1");
      }
      pushVar({ id: "surface-grain-opacity", type: "number", label: "Surface Grain Opacity", default: grain });
    }
  }

  if (includeFormatMeta && format) {
    if (typeof format.resolution === "string" && format.resolution.trim()) {
      const dims = parseResolution(format.resolution.trim());
      pushVar({ id: "format-resolution", type: "string", label: "Format Resolution", default: `${dims.width}x${dims.height}` });
    }
    if (typeof format.aspectRatio === "string" && format.aspectRatio.trim()) {
      const ar = format.aspectRatio.trim();
      if (!SAFE_ASPECT_RATIO_RE.test(ar)) throw new TypeError(`format.aspectRatio contains invalid value: "${ar}"`);
      pushVar({ id: "format-aspect-ratio", type: "string", label: "Aspect Ratio", default: ar });
    }
    const fpsVal = resolveFps(format, null);
    if (fpsVal !== null) pushVar({ id: "format-fps", type: "number", label: "Format FPS", default: fpsVal });
  }
  return variables;
}

/** Serialize and escape a HyperFrames variables array into a single-quoted HTML attribute string. */
export function renderCompositionVariablesAttribute(variables) {
  if (!Array.isArray(variables)) throw new TypeError("renderCompositionVariablesAttribute requires an array of variable definitions");
  return `data-composition-variables='${escapeHtmlAttr(JSON.stringify(variables))}'`;
}

/** Render optional local `@font-face` rules plus `:root` CSS custom properties. */
export function renderBrandCssVariables(profileOrThemeOrVariables, { fontFaceCss = "" } = {}) {
  const safeFontCss = assertSafeFontFaceCss(fontFaceCss);
  const variables = Array.isArray(profileOrThemeOrVariables)
    ? profileOrThemeOrVariables
    : buildBrandCompositionVariables(profileOrThemeOrVariables);

  const lines = [":root {"];
  for (const item of variables) {
    if (!isPlainObject(item) || typeof item.id !== "string" || !SAFE_CSS_VAR_ID_RE.test(item.id)) {
      throw new TypeError("Each composition variable must have a valid kebab-case id");
    }
    if (item.type === "color") {
      lines.push(`  --${item.id}: ${assertCleanColor(item.default, `variables.${item.id}`)};`);
    } else if (item.type === "string" && item.id.startsWith("font-")) {
      lines.push(`  --${item.id}: "${assertCleanFont(item.default, `variables.${item.id}`)}", ${item.id === "font-mono" ? "monospace" : "sans-serif"};`);
    } else if (item.type === "number") {
      if (typeof item.default !== "number" || !Number.isFinite(item.default)) throw new TypeError(`variables.${item.id} must be a finite number`);
      lines.push(`  --${item.id}: ${item.default};`);
    } else if (item.default !== undefined && item.default !== null) {
      lines.push(`  --${item.id}: ${assertCleanCssScalar(String(item.default), `variables.${item.id}`)};`);
    }
  }
  lines.push("}");
  const rootBlock = lines.join("\n");
  return safeFontCss ? `${safeFontCss}\n\n${rootBlock}` : rootBlock;
}

function resolveTargetInput({ profileOrTheme, profile, theme }) {
  if (profileOrTheme !== undefined) return profileOrTheme;
  if (profile !== undefined) return profile;
  if (theme !== undefined) return theme;
  throw new TypeError("Expected a v2 profile or standalone theme axis (pass `profile`, `theme`, or `profileOrTheme`)");
}

function renderHyperframesStarterHtml({
  unwrapped, variables, attribute = null, css = null, title, compositionId,
  durationSec, width, height, fps, language, fontFaceCss
}) {
  const cleanTitle = assertCleanText(title, "title");
  if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec <= 0) {
    throw new TypeError("durationSec must be a positive finite number");
  }
  const rawLang = typeof language === "string" && language.trim() ? language.trim() : unwrapped.language || "en";
  const htmlLang = SAFE_LANG_RE.test(rawLang) ? rawLang : "en";
  const varsAttr = attribute ?? renderCompositionVariablesAttribute(variables);
  const cssVarsBlock = (css ?? renderBrandCssVariables(variables, { fontFaceCss }))
    .split("\n").map((l) => (l ? `      ${l}` : "")).join("\n");

  const hasVar = (id) => variables.some((v) => v.id === id);
  const bgExpr = hasVar("color-ground") ? "var(--color-ground)" : "#111111";
  const inkExpr = hasVar("color-ink") ? "var(--color-ink)" : "#F5F5F5";
  const accentExpr = hasVar("color-accent") ? "var(--color-accent)" : hasVar("color-primary") ? "var(--color-primary)" : "#3B82F6";
  const displayFontExpr = hasVar("font-display") ? "var(--font-display)" : "sans-serif";
  const bodyFontExpr = hasVar("font-body") ? "var(--font-body)" : "sans-serif";
  const fpsAttr = fps !== null ? ` data-fps="${fps}"` : "";

  return [
    "<!doctype html>",
    `<html lang="${escapeHtmlAttr(htmlLang)}" ${varsAttr}>`,
    "  <head>",
    '    <meta charset="utf-8" />',
    `    <title>${escapeHtmlText(cleanTitle)}</title>`,
    '    <script src="https://cdn.jsdelivr.net/npm/gsap@3.14.2/dist/gsap.min.js"></script>',
    "    <style>",
    cssVarsBlock,
    "      *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }",
    "      html, body { width: 100%; height: 100%; overflow: hidden; background: transparent; }",
    `      #root { position: relative; width: ${width}px; height: ${height}px; overflow: hidden; font-family: ${bodyFontExpr}; color: ${inkExpr}; }`,
    `      .vct-bg { position: absolute; inset: 0; background: ${bgExpr}; }`,
    "      .vct-stage { position: relative; z-index: 1; width: 100%; height: 100%; display: flex; "
      + "flex-direction: column; justify-content: center; padding: 8%; gap: 24px; }",
    `      .vct-title { font-family: ${displayFontExpr}; font-size: clamp(48px, 6vw, 112px); line-height: 1.05; color: ${inkExpr}; }`,
    `      .vct-accent-bar { width: 96px; height: 6px; border-radius: 3px; background: ${accentExpr}; }`,
    "    </style>",
    "  </head>",
    "  <body>",
    `    <div id="root" data-composition-id="${escapeHtmlAttr(compositionId)}" data-start="0" `
      + `data-duration="${durationSec}" data-width="${width}" data-height="${height}"${fpsAttr}>`,
    '      <div class="vct-bg" aria-hidden="true"></div>',
    '      <main class="vct-stage">',
    '        <div class="vct-accent-bar" aria-hidden="true"></div>',
    `        <h1 class="vct-title">${escapeHtmlText(cleanTitle)}</h1>`,
    "      </main>",
    "    </div>",
    "    <script>",
    "      window.__timelines = window.__timelines || {};",
    `      window.__timelines[${JSON.stringify(compositionId)}] = gsap.timeline({ paused: true });`,
    "    </script>",
    "  </body>",
    "</html>",
    ""
  ].join("\n");
}

/** Build a complete, live-rebrandable HyperFrames starter `index.html` scaffold. */
export function buildHyperframesStarterHtml({
  profileOrTheme, profile, theme, title = "VCT Composition", compositionId = "main", durationSec = 10,
  width = null, height = null, fps = null, language = null, fontFaceCss = "",
  includeFonts = true, includeCaptions = true, includeBorders = true, includeSurfaces = true, includeFormatMeta = false
} = {}) {
  const input = resolveTargetInput({ profileOrTheme, profile, theme });
  const unwrapped = unwrapProfileOrTheme(input, "buildHyperframesStarterHtml");
  const variables = buildBrandCompositionVariables(input, { includeFonts, includeCaptions, includeBorders, includeSurfaces, includeFormatMeta });
  const cleanId = normalizeCompositionId(compositionId);
  const dims = resolveDimensions({ format: unwrapped.format, width, height });
  const resolvedFps = resolveFps(unwrapped.format, fps);
  return renderHyperframesStarterHtml({
    unwrapped, variables, title, compositionId: cleanId, durationSec,
    width: dims.width, height: dims.height, fps: resolvedFps, language, fontFaceCss
  });
}

/** Generate HyperFrames composition metadata and optionally write `index.html` inside `cwd`. */
export function exportHyperframesBrandTemplate({
  profileOrTheme, profile, theme, cwd = process.cwd(), outPath = null, title = "VCT Composition",
  compositionId = "main", durationSec = 10, width = null, height = null, fps = null, language = null, fontFaceCss = "",
  includeFonts = true, includeCaptions = true, includeBorders = true, includeSurfaces = true, includeFormatMeta = false
} = {}) {
  const input = resolveTargetInput({ profileOrTheme, profile, theme });
  const unwrapped = unwrapProfileOrTheme(input, "exportHyperframesBrandTemplate");
  const varOpts = { includeFonts, includeCaptions, includeBorders, includeSurfaces, includeFormatMeta };
  const variables = buildBrandCompositionVariables(input, varOpts);
  const attribute = renderCompositionVariablesAttribute(variables);
  const css = renderBrandCssVariables(variables, { fontFaceCss });
  const dims = resolveDimensions({ format: unwrapped.format, width, height });
  const resolvedFps = resolveFps(unwrapped.format, fps);
  const cleanId = normalizeCompositionId(compositionId);
  const html = renderHyperframesStarterHtml({
    unwrapped, variables, attribute, css, title, compositionId: cleanId, durationSec,
    width: dims.width, height: dims.height, fps: resolvedFps, language, fontFaceCss
  });
  let writtenPath = null;
  if (outPath !== null && outPath !== undefined) {
    const resolved = resolveContainedOutputPath(cwd, outPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, html, "utf8");
    writtenPath = resolved;
  }
  return {
    compositionId: cleanId,
    width: dims.width,
    height: dims.height,
    fps: resolvedFps,
    aspectRatio: typeof unwrapped.format?.aspectRatio === "string" ? unwrapped.format.aspectRatio : null,
    durationSec,
    variableCount: variables.length,
    variables,
    attribute,
    css,
    html,
    outPath: writtenPath
  };
}
