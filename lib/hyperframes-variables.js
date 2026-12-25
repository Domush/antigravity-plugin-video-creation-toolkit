import fs from "node:fs";
import path from "node:path";
import { resolveProjectFile } from "./media.js";
import { parseResolution } from "./render-resolution.js";

const COLOR_VAR_MAP = Object.freeze([
  ["background", "color-ground", "Background"],
  ["surface", "color-surface", "Surface"],
  ["primary", "color-primary", "Primary"],
  ["accent", "color-accent", "Accent"],
  ["text", "color-ink", "Text"]
]);

const FONT_VAR_MAP = Object.freeze([
  ["heading", "font-display", "Display Font"],
  ["body", "font-body", "Body Font"],
  ["mono", "font-mono", "Monospace Font"]
]);

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const UNSAFE_CSS_VALUE_RE = /[;{}<>\\]|\/\*|\*\//;
const SAFE_COLOR_RE = /^(#[0-9a-fA-F]{3,8}|(?:rgba?|hsla?)\([0-9.,%\s/+-]+\)|[a-zA-Z]{3,32})$/;
const SAFE_COMPOSITION_ID_RE = /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/;
const SAFE_LANG_RE = /^[a-zA-Z]{2,8}(?:-[a-zA-Z0-9]{1,8})*$/;

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function escapeHtmlAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/'/g, "&#39;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtmlText(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function toKebabCase(key) {
  return String(key)
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

function toTitleLabel(key) {
  return toKebabCase(key)
    .split("-")
    .filter(Boolean)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(" ");
}

function assertCleanColor(value, context) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${context} must be a non-empty CSS color string`);
  }
  const trimmed = value.trim();
  if (CONTROL_CHAR_RE.test(trimmed) || UNSAFE_CSS_VALUE_RE.test(trimmed) || !SAFE_COLOR_RE.test(trimmed)) {
    throw new TypeError(`${context} contains an invalid CSS color value: "${trimmed}"`);
  }
  return trimmed;
}

function assertCleanFont(value, context) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${context} must be a non-empty font family string`);
  }
  const trimmed = value.trim();
  if (CONTROL_CHAR_RE.test(trimmed) || UNSAFE_CSS_VALUE_RE.test(trimmed) || trimmed.includes('"') || trimmed.includes("'")) {
    throw new TypeError(`${context} contains unsupported characters for CSS font family: "${trimmed}"`);
  }
  return trimmed;
}

function assertCleanText(value, context) {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${context} must be a non-empty string`);
  }
  const trimmed = value.trim();
  if (CONTROL_CHAR_RE.test(trimmed)) {
    throw new TypeError(`${context} must not contain control characters`);
  }
  return trimmed;
}

function resolveContainedOutputPath(cwd, outPath) {
  const absCwd = path.resolve(cwd);
  const resolved = resolveProjectFile(absCwd, outPath.trim());
  const rel = path.relative(absCwd, resolved);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`outPath "${outPath}" escapes workspace directory "${absCwd}"`);
  }
  return resolved;
}

function normalizeCompositionId(compositionId) {
  const id = assertCleanText(compositionId, "compositionId");
  if (!SAFE_COMPOSITION_ID_RE.test(id)) {
    throw new TypeError(
      `compositionId "${id}" must start with a letter and contain only letters, digits, hyphens, or underscores (max 64 chars)`
    );
  }
  return id;
}

function resolveDimensions({ brand, width, height }) {
  if (width !== null && width !== undefined && height !== null && height !== undefined) {
    if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0) {
      throw new TypeError("width and height must be positive integers");
    }
    return { width, height };
  }
  if (width !== null && width !== undefined) {
    throw new TypeError("height is required when width is specified");
  }
  if (height !== null && height !== undefined) {
    throw new TypeError("width is required when height is specified");
  }
  const res = typeof brand?.resolution === "string" && brand.resolution.trim() ? brand.resolution.trim() : "1920x1080";
  return parseResolution(res);
}

/**
 * Convert a VCT brand design system object into HyperFrames composition variables
 * matching the `data-composition-variables` schema (`[{ id, type, label, default }]`).
 */
export function buildBrandCompositionVariables(
  brand,
  { includeFonts = true, includeCaptions = true } = {}
) {
  if (!isPlainObject(brand)) {
    throw new TypeError("buildBrandCompositionVariables requires a brand plain object");
  }
  if (typeof includeFonts !== "boolean") {
    throw new TypeError("includeFonts must be a boolean");
  }
  if (typeof includeCaptions !== "boolean") {
    throw new TypeError("includeCaptions must be a boolean");
  }

  const variables = [];
  const seenIds = new Set();

  const pushVar = (entry) => {
    if (seenIds.has(entry.id)) return;
    seenIds.add(entry.id);
    variables.push(entry);
  };

  if (brand.colors !== undefined && brand.colors !== null) {
    if (!isPlainObject(brand.colors)) {
      throw new TypeError("brand.colors must be a plain object");
    }
    const mappedKeys = new Set();
    for (const [key, varId, label] of COLOR_VAR_MAP) {
      if (brand.colors[key] !== undefined && brand.colors[key] !== null) {
        mappedKeys.add(key);
        pushVar({
          id: varId,
          type: "color",
          label,
          default: assertCleanColor(brand.colors[key], `brand.colors.${key}`)
        });
      }
    }
    for (const [key, value] of Object.entries(brand.colors)) {
      if (mappedKeys.has(key) || value === undefined || value === null) continue;
      const slug = toKebabCase(key);
      if (!slug) {
        throw new TypeError(`brand.colors key "${key}" cannot be converted into a valid CSS variable id`);
      }
      pushVar({
        id: `color-${slug}`,
        type: "color",
        label: toTitleLabel(key),
        default: assertCleanColor(value, `brand.colors.${key}`)
      });
    }
  }

  if (includeCaptions && brand.captions !== undefined && brand.captions !== null) {
    if (!isPlainObject(brand.captions)) {
      throw new TypeError("brand.captions must be a plain object");
    }
    if (brand.captions.highlightColor !== undefined && brand.captions.highlightColor !== null) {
      pushVar({
        id: "color-caption-highlight",
        type: "color",
        label: "Caption Highlight",
        default: assertCleanColor(brand.captions.highlightColor, "brand.captions.highlightColor")
      });
    }
  }

  if (includeFonts && brand.fonts !== undefined && brand.fonts !== null) {
    if (!isPlainObject(brand.fonts)) {
      throw new TypeError("brand.fonts must be a plain object");
    }
    for (const [key, varId, label] of FONT_VAR_MAP) {
      if (brand.fonts[key] !== undefined && brand.fonts[key] !== null) {
        pushVar({
          id: varId,
          type: "string",
          label,
          default: assertCleanFont(brand.fonts[key], `brand.fonts.${key}`)
        });
      }
    }
  }

  return variables;
}

/**
 * Serialize and escape a HyperFrames variables array into a single-quoted HTML attribute string.
 */
export function renderCompositionVariablesAttribute(variables) {
  if (!Array.isArray(variables)) {
    throw new TypeError("renderCompositionVariablesAttribute requires an array of variable definitions");
  }
  const json = JSON.stringify(variables);
  const escaped = json
    .replace(/&/g, "&amp;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `data-composition-variables='${escaped}'`;
}

/**
 * Render a `:root` CSS custom-property block for a brand object or variable array.
 */
export function renderBrandCssVariables(brandOrVariables) {
  const variables = Array.isArray(brandOrVariables)
    ? brandOrVariables
    : buildBrandCompositionVariables(brandOrVariables);

  const lines = [":root {"];
  for (const item of variables) {
    if (!isPlainObject(item) || typeof item.id !== "string" || !/^[a-z][a-z0-9-]*$/.test(item.id)) {
      throw new TypeError("Each composition variable must have a valid kebab-case id");
    }
    if (item.type === "color") {
      lines.push(`  --${item.id}: ${assertCleanColor(item.default, `variables.${item.id}`)};`);
    } else if (item.type === "string" && item.id.startsWith("font-")) {
      lines.push(`  --${item.id}: "${assertCleanFont(item.default, `variables.${item.id}`)}", sans-serif;`);
    } else if (item.default !== undefined && item.default !== null) {
      const text = assertCleanText(String(item.default), `variables.${item.id}`);
      if (UNSAFE_CSS_VALUE_RE.test(text)) {
        throw new TypeError(`variables.${item.id} contains unsupported CSS characters`);
      }
      lines.push(`  --${item.id}: ${text};`);
    }
  }
  lines.push("}");
  return lines.join("\n");
}

/**
 * Build a complete, live-rebrandable HyperFrames starter `index.html` scaffold
 * wired with `data-composition-variables` and matching CSS custom properties.
 */
export function buildHyperframesStarterHtml({
  brand,
  title = "VCT Composition",
  compositionId = "main",
  durationSec = 10,
  width = null,
  height = null,
  includeFonts = true,
  includeCaptions = true
} = {}) {
  const variables = buildBrandCompositionVariables(brand, { includeFonts, includeCaptions });
  const cleanTitle = assertCleanText(title, "title");
  const cleanId = normalizeCompositionId(compositionId);
  if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec <= 0) {
    throw new TypeError("durationSec must be a positive finite number");
  }
  const dims = resolveDimensions({ brand, width, height });
  const rawLang = typeof brand?.script?.language === "string" ? brand.script.language.trim() : "en";
  const htmlLang = SAFE_LANG_RE.test(rawLang) ? rawLang : "en";
  const varsAttr = renderCompositionVariablesAttribute(variables);
  const cssVarsBlock = renderBrandCssVariables(variables)
    .split("\n")
    .map((line) => `      ${line}`)
    .join("\n");

  const hasVar = (id) => variables.some((v) => v.id === id);
  const bgExpr = hasVar("color-ground") ? "var(--color-ground)" : "#111111";
  const inkExpr = hasVar("color-ink") ? "var(--color-ink)" : "#F5F5F5";
  const accentExpr = hasVar("color-accent") ? "var(--color-accent)" : hasVar("color-primary") ? "var(--color-primary)" : "#3B82F6";
  const displayFontExpr = hasVar("font-display") ? "var(--font-display)" : "sans-serif";
  const bodyFontExpr = hasVar("font-body") ? "var(--font-body)" : "sans-serif";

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
    `      #root { position: relative; width: ${dims.width}px; height: ${dims.height}px; overflow: hidden; font-family: ${bodyFontExpr}; color: ${inkExpr}; }`,
    `      .vct-bg { position: absolute; inset: 0; background: ${bgExpr}; }`,
    "      .vct-stage { position: relative; z-index: 1; width: 100%; height: 100%; display: flex; flex-direction: column; justify-content: center; padding: 8%; gap: 24px; }",
    `      .vct-title { font-family: ${displayFontExpr}; font-size: clamp(48px, 6vw, 112px); line-height: 1.05; color: ${inkExpr}; }`,
    `      .vct-accent-bar { width: 96px; height: 6px; border-radius: 3px; background: ${accentExpr}; }`,
    "    </style>",
    "  </head>",
    "  <body>",
    `    <div id="root" data-composition-id="${escapeHtmlAttr(cleanId)}" data-start="0" data-duration="${durationSec}" data-width="${dims.width}" data-height="${dims.height}">`,
    '      <div class="vct-bg" aria-hidden="true"></div>',
    '      <main class="vct-stage">',
    '        <div class="vct-accent-bar" aria-hidden="true"></div>',
    `        <h1 class="vct-title">${escapeHtmlText(cleanTitle)}</h1>`,
    "      </main>",
    "    </div>",
    "    <script>",
    "      window.__timelines = window.__timelines || {};",
    `      window.__timelines[${JSON.stringify(cleanId)}] = gsap.timeline({ paused: true });`,
    "    </script>",
    "  </body>",
    "</html>",
    ""
  ].join("\n");
}

/**
 * Generate HyperFrames composition variable metadata and optionally write a starter `index.html` inside `cwd`.
 */
export function exportHyperframesBrandTemplate({
  brand,
  cwd = process.cwd(),
  outPath = null,
  title = "VCT Composition",
  compositionId = "main",
  durationSec = 10,
  width = null,
  height = null,
  includeFonts = true,
  includeCaptions = true
} = {}) {
  const variables = buildBrandCompositionVariables(brand, { includeFonts, includeCaptions });
  const attribute = renderCompositionVariablesAttribute(variables);
  const css = renderBrandCssVariables(variables);
  const dims = resolveDimensions({ brand, width, height });
  const cleanId = normalizeCompositionId(compositionId);
  const html = buildHyperframesStarterHtml({
    brand,
    title,
    compositionId: cleanId,
    durationSec,
    width: dims.width,
    height: dims.height,
    includeFonts,
    includeCaptions
  });

  let writtenPath = null;
  if (outPath !== null && outPath !== undefined) {
    if (typeof outPath !== "string" || !outPath.trim()) {
      throw new TypeError("outPath must be a non-empty relative or workspace path string");
    }
    const resolved = resolveContainedOutputPath(cwd, outPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    fs.writeFileSync(resolved, html, "utf8");
    writtenPath = resolved;
  }

  return {
    compositionId: cleanId,
    width: dims.width,
    height: dims.height,
    durationSec,
    variableCount: variables.length,
    variables,
    attribute,
    css,
    html,
    outPath: writtenPath
  };
}
