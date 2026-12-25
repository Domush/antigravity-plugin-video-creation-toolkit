import fs from "node:fs";
import path from "node:path";
import { assertColorTokenKeys, isUnsafeKey } from "./color-tokens.js";
import {
  CONTROL_CHAR_RE,
  UNSAFE_CSS_VALUE_RE,
  assertCleanColor,
  assertCleanFont,
  assertCleanText,
  resolveContainedOutputPath
} from "./hyperframes-variables.js";
import {
  CAPTION_POSITIONS,
  CAPTION_STYLES,
  isPlainObject,
  validateThemeAxis
} from "./profile-schema.js";
import {
  ALLOWED_REMOTE_HOSTS,
  DEFAULT_TIMEOUT_MS,
  MAX_REMOTE_TEXT_BYTES,
  discoverHyperframesFramePresetsDir,
  fetchAllowlistedText,
  listAwesomeDesignMdCatalog,
  listHyperframesFramePresets,
  readCatalogCache,
  validateThemeSlug,
  writeCatalogCache
} from "./theme-catalog.js";
import {
  UNSAFE_CSS_FUNC_RE,
  isMissingPathError,
  isStrictlyInsideDir,
  resolveRealContainedPath
} from "./theme-css-guard.js";
import { atomicWriteFile, auditThemeFonts, buildFontFaceCss, resolveThemeFonts } from "./theme-fonts.js";
import { parseDesignMd, parseFrameMd } from "./theme-parser.js";

export {
  ALLOWED_REMOTE_HOSTS,
  discoverHyperframesFramePresetsDir,
  listAwesomeDesignMdCatalog,
  listHyperframesFramePresets,
  validateThemeSlug
};

const CAPTION_POSITION_SET = new Set(CAPTION_POSITIONS);
const MAX_SLUG_LENGTH = 100;
const AWESOME_RAW_BASE = "https://raw.githubusercontent.com/VoltAgent/awesome-design-md/main/design-md";
const HF_PRESETS_RAW_BASE =
  "https://raw.githubusercontent.com/heygen-com/hyperframes/main/skills/hyperframes/assets/frame-presets";
const INSTALL_SOURCES = new Set(["hyperframes-frame-preset", "awesome-design-md", "local"]);

function slugifyFilename(filePath) {
  const stem = path.basename(filePath, path.extname(filePath))
    .toLowerCase().replace(/[^a-z0-9.-]+/g, "-").replace(/\.+/g, ".").replace(/^[^a-z0-9]+|[.-]+$/g, "").slice(0, MAX_SLUG_LENGTH);
  return validateThemeSlug(stem || "custom-theme");
}

function resolveThemesDir(workspaceDir) {
  if (typeof workspaceDir !== "string" || !workspaceDir.trim()) throw new TypeError("workspaceDir must be a non-empty directory path");
  return path.resolve(workspaceDir, ".vct", "themes");
}

function resolveInstalledThemePath(workspaceDir, slug) {
  const cleanSlug = validateThemeSlug(slug);
  const absWorkspace = path.resolve(workspaceDir);
  const themesDir = resolveThemesDir(absWorkspace);
  const candidate = path.resolve(themesDir, `${cleanSlug}.json`);
  const realThemesDir = resolveRealContainedPath(absWorkspace, themesDir, { rejectSymlinkTarget: true, label: "Themes directory" });
  const realTarget = resolveRealContainedPath(absWorkspace, candidate, { rejectSymlinkTarget: true, label: `Theme "${cleanSlug}"` });
  if (path.dirname(realTarget) !== realThemesDir || path.basename(realTarget) !== `${cleanSlug}.json`) {
    throw new Error(`Theme "${cleanSlug}" escapes "${realThemesDir}"`);
  }
  return realTarget;
}

function toRelativeThemePath(workspaceDir, absPath) {
  return path.relative(path.resolve(workspaceDir), absPath).replace(/\\/g, "/");
}

/** Safely read and parse a workspace-contained local `.md` theme file (rejecting traversal and symlinks). */
export function importLocalThemeFile(workspaceDir, filePath, options = {}) {
  const absWorkspace = fs.realpathSync(path.resolve(workspaceDir));
  const resolved = resolveContainedOutputPath(absWorkspace, filePath);
  if (path.extname(resolved).toLowerCase() !== ".md") throw new TypeError(`Local theme file must have a .md extension: "${filePath}"`);
  let lstat;
  try {
    lstat = fs.lstatSync(resolved);
  } catch (err) {
    if (isMissingPathError(err)) throw new Error(`Local theme file not found: "${filePath}"`);
    throw err;
  }
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    throw new Error(`Local theme path must be a regular non-symlink file: "${filePath}"`);
  }
  const realTarget = fs.realpathSync(resolved);
  if (!isStrictlyInsideDir(absWorkspace, realTarget)) {
    throw new Error(`Local theme file "${filePath}" escapes workspace directory via symlink`);
  }
  if (lstat.size > MAX_REMOTE_TEXT_BYTES) {
    throw new Error(`Local theme file exceeds max size (${lstat.size} > ${MAX_REMOTE_TEXT_BYTES} bytes)`);
  }
  const markdown = fs.readFileSync(realTarget, "utf8");
  const slug = options.slug !== undefined && options.slug !== null
    ? validateThemeSlug(options.slug)
    : slugifyFilename(realTarget);
  const customName = options.name !== undefined && options.name !== null
    ? assertCleanText(options.name, "options.name")
    : null;
  const isFrameMd = path.basename(realTarget).toUpperCase() === "FRAME.MD"
    || (/^\uFEFF?---\r?\n/.test(markdown) && /\bcolors\s*:/i.test(markdown.slice(0, 2000)));
  const parsed = isFrameMd
    ? parseFrameMd(markdown, { id: slug, name: customName, source: "custom" })
    : parseDesignMd(markdown, { id: slug, name: customName, source: "custom" });
  return { ...parsed, slug, source: "local", format: isFrameMd ? "frame-md" : "design-md" };
}

/** List valid installed themes under `<workspaceDir>/.vct/themes/`, rejecting symlinks and isolating corrupt JSON files. */
export function listInstalledThemes(workspaceDir, { onWarning = null } = {}) {
  const absWorkspace = path.resolve(workspaceDir);
  const dir = resolveThemesDir(absWorkspace);
  const realDir = resolveRealContainedPath(absWorkspace, dir, { rejectSymlinkTarget: true, label: "Themes directory" });
  let entries;
  try {
    entries = fs.readdirSync(realDir);
  } catch (err) {
    if (isMissingPathError(err)) return [];
    throw err;
  }
  const items = [];
  const warnSkip = (message) => {
    if (typeof onWarning === "function") onWarning(message);
    else process.stderr.write(`[video-creation-toolkit] ${message}\n`);
  };
  for (const name of entries.filter((n) => n.toLowerCase().endsWith(".json")).sort()) {
    const fullPath = path.join(realDir, name);
    let skipReason = null;
    let record = null;
    try {
      const lstat = fs.lstatSync(fullPath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        skipReason = `Skipped symlink or non-file theme entry "${name}".`;
      } else {
        const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8"));
        if (!isPlainObject(parsed) || !isPlainObject(parsed.theme)) {
          skipReason = `Skipped invalid theme record "${name}".`;
        } else {
          const { installedPath: _omit, ...rest } = parsed;
          record = rest;
        }
      }
    } catch (err) {
      if (err instanceof SyntaxError || isMissingPathError(err)) {
        skipReason = `Skipped corrupt or missing theme file "${name}": ${err.message}`;
      } else {
        throw err;
      }
    }
    if (skipReason) {
      warnSkip(skipReason);
      continue;
    }
    items.push(record);
  }
  return items;
}

/** Read a single installed theme record from `<workspaceDir>/.vct/themes/<slug>.json`. */
export function getInstalledTheme(workspaceDir, slug) {
  const fullPath = resolveInstalledThemePath(workspaceDir, slug);
  let lstat;
  try {
    lstat = fs.lstatSync(fullPath);
  } catch (err) {
    if (isMissingPathError(err)) return null;
    throw err;
  }
  if (lstat.isSymbolicLink() || !lstat.isFile()) {
    throw new Error(`Installed theme "${slug}" must be a regular non-symlink file`);
  }
  const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8"));
  if (!isPlainObject(parsed) || !isPlainObject(parsed.theme)) {
    throw new Error(`Installed theme "${slug}" is corrupt or missing a theme axis`);
  }
  const { installedPath: _omit, ...rest } = parsed;
  return rest;
}

/** Apply sanitized Studio manual token overrides onto an installed theme record and validate against v2 schema. */
export function applyThemeToOverrides(installedTheme, customTokenOverrides) {
  if (!isPlainObject(installedTheme) || !isPlainObject(installedTheme.theme)) {
    throw new TypeError("applyThemeToOverrides requires an installedTheme object containing a theme axis");
  }
  if (!isPlainObject(customTokenOverrides)) throw new TypeError("customTokenOverrides must be a plain object");
  const next = structuredClone(installedTheme.theme);
  const safeCssScalar = (val, ctx) => {
    const clean = assertCleanText(val, ctx);
    if (UNSAFE_CSS_VALUE_RE.test(clean) || UNSAFE_CSS_FUNC_RE.test(clean) || CONTROL_CHAR_RE.test(clean)) {
      throw new TypeError(`Unsafe override "${ctx}"`);
    }
    return clean;
  };
  const assertOverrideKeys = (obj, allowed, ctx) => {
    for (const key of Object.keys(obj)) {
      if (isUnsafeKey(key)) throw new TypeError(`${ctx}.${key}: disallowed prototype key "${key}"`);
      if (!allowed.has(key)) throw new TypeError(`${ctx}.${key}: unsupported override key "${key}"`);
    }
  };
  assertOverrideKeys(
    customTokenOverrides,
    new Set(["name", "description", "colors", "fonts", "captions", "borders", "surfaces"]),
    "overrides"
  );
  if (customTokenOverrides.name !== undefined) {
    next.name = assertCleanText(customTokenOverrides.name, "overrides.name");
  }
  if (customTokenOverrides.description !== undefined) {
    next.description = assertCleanText(customTokenOverrides.description, "overrides.description");
  }
  if (customTokenOverrides.colors !== undefined) {
    if (!isPlainObject(customTokenOverrides.colors)) throw new TypeError("overrides.colors must be a plain object");
    if (!isPlainObject(next.colors)) throw new TypeError("installedTheme.theme.colors must be a plain object");
    assertColorTokenKeys(customTokenOverrides.colors, { context: "overrides" });
    for (const [k, v] of Object.entries(customTokenOverrides.colors)) {
      if (v !== undefined) next.colors[k] = assertCleanColor(v, `overrides.colors.${k}`);
    }
  }
  if (customTokenOverrides.fonts !== undefined) {
    if (!isPlainObject(customTokenOverrides.fonts)) throw new TypeError("overrides.fonts must be a plain object");
    if (!isPlainObject(next.fonts)) throw new TypeError("installedTheme.theme.fonts must be a plain object");
    assertOverrideKeys(customTokenOverrides.fonts, new Set(["heading", "body", "mono"]), "overrides.fonts");
    for (const role of ["heading", "body", "mono"]) {
      if (customTokenOverrides.fonts[role] !== undefined) next.fonts[role] = assertCleanFont(customTokenOverrides.fonts[role], `overrides.fonts.${role}`);
    }
  }
  if (customTokenOverrides.captions !== undefined) {
    if (!isPlainObject(customTokenOverrides.captions)) throw new TypeError("overrides.captions must be a plain object");
    if (!isPlainObject(next.captions)) throw new TypeError("installedTheme.theme.captions must be a plain object");
    const cap = customTokenOverrides.captions;
    assertOverrideKeys(cap, new Set(["style", "highlightColor", "position", "maxWordsPerLine"]), "overrides.captions");
    if (cap.style !== undefined) {
      if (!CAPTION_STYLES.includes(cap.style)) throw new TypeError(`Invalid caption style "${String(cap.style)}"`);
      next.captions.style = cap.style;
    }
    if (cap.highlightColor !== undefined) next.captions.highlightColor = assertCleanColor(cap.highlightColor, "overrides.captions.highlightColor");
    if (cap.position !== undefined) {
      const pos = assertCleanText(cap.position, "overrides.captions.position").toLowerCase();
      if (!CAPTION_POSITION_SET.has(pos)) {
        throw new TypeError(`Invalid caption position "${pos}"; expected one of: ${CAPTION_POSITIONS.join(", ")}`);
      }
      next.captions.position = pos;
    }
    if (cap.maxWordsPerLine !== undefined) {
      if (!Number.isInteger(cap.maxWordsPerLine) || cap.maxWordsPerLine < 1 || cap.maxWordsPerLine > 16) {
        throw new TypeError("overrides.captions.maxWordsPerLine must be an integer in 1..16");
      }
      next.captions.maxWordsPerLine = cap.maxWordsPerLine;
    }
  }
  if (customTokenOverrides.borders !== undefined) {
    if (!isPlainObject(customTokenOverrides.borders)) throw new TypeError("overrides.borders must be a plain object");
    if (!isPlainObject(next.borders)) throw new TypeError("installedTheme.theme.borders must be a plain object");
    assertOverrideKeys(customTokenOverrides.borders, new Set(["radius", "width", "style"]), "overrides.borders");
    for (const k of ["radius", "width", "style"]) {
      if (customTokenOverrides.borders[k] !== undefined) next.borders[k] = safeCssScalar(customTokenOverrides.borders[k], `overrides.borders.${k}`);
    }
  }
  if (customTokenOverrides.surfaces !== undefined) {
    if (!isPlainObject(customTokenOverrides.surfaces)) throw new TypeError("overrides.surfaces must be a plain object");
    if (!isPlainObject(next.surfaces)) throw new TypeError("installedTheme.theme.surfaces must be a plain object");
    assertOverrideKeys(customTokenOverrides.surfaces, new Set(["elevation", "backdrop", "grainOpacity"]), "overrides.surfaces");
    for (const k of ["elevation", "backdrop"]) {
      if (customTokenOverrides.surfaces[k] !== undefined) next.surfaces[k] = safeCssScalar(customTokenOverrides.surfaces[k], `overrides.surfaces.${k}`);
    }
    if (customTokenOverrides.surfaces.grainOpacity !== undefined) {
      const g = customTokenOverrides.surfaces.grainOpacity;
      if (typeof g !== "number" || !Number.isFinite(g) || g < 0 || g > 1) throw new TypeError("overrides.surfaces.grainOpacity must be in [0, 1]");
      next.surfaces.grainOpacity = g;
    }
  }
  return { ...installedTheme, theme: validateThemeAxis(next, "applyThemeToOverrides.theme") };
}

async function loadRemoteMarkdownWithCache({ cacheKey, url, forceRefresh, cacheOptions, fetchImpl, timeoutMs, label }) {
  if (!forceRefresh) {
    const cached = readCatalogCache(cacheKey, cacheOptions);
    if (typeof cached === "string" && cached.length > 0) return cached;
  }
  const { text } = await fetchAllowlistedText(url, { fetchImpl, timeoutMs, label });
  writeCatalogCache(cacheKey, text, cacheOptions);
  return text;
}

/**
 * Install a theme from HyperFrames `frame-presets`, `VoltAgent/awesome-design-md`, or a local `.md` file.
 * When `confidence === "low"` and `!allowLowConfidence`, returns a side-effect-free preview with
 * `needsConfirmation: true` (read-only font audit only — zero downloads and zero disk writes).
 */
export async function installTheme({
  source, slug = null, localFilePath = null, workspaceDir, fontMode = "download", overrides = null,
  allowLowConfidence = false, strictDownload = false, forceRefresh = false,
  fetchImpl = globalThis.fetch, cacheOptions = {}, timeoutMs = DEFAULT_TIMEOUT_MS, cliOptions = {}
} = {}) {
  if (!INSTALL_SOURCES.has(source)) throw new TypeError(`Invalid theme source "${String(source)}"`);
  if (typeof workspaceDir !== "string" || !workspaceDir.trim()) throw new TypeError("workspaceDir must be a non-empty directory path");

  let parsed, resolvedSlug, localPresetDir = null;
  if (source === "local") {
    if (!localFilePath) throw new TypeError('localFilePath is required when source is "local"');
    parsed = importLocalThemeFile(workspaceDir, localFilePath, { slug });
    resolvedSlug = parsed.slug;
  } else {
    resolvedSlug = validateThemeSlug(slug);
    if (!forceRefresh && !overrides) {
      const existing = getInstalledTheme(workspaceDir, resolvedSlug);
      const cachedFontMode = existing?.fontAudit?.mode || null;
      if (existing && existing.source === source && cachedFontMode === fontMode) {
        return { ...existing, installedPath: `.vct/themes/${resolvedSlug}.json`, fromInstalled: true };
      }
    }
    if (source === "hyperframes-frame-preset") {
      const root = discoverHyperframesFramePresetsDir(cliOptions);
      const localMd = root ? path.join(root, resolvedSlug, "FRAME.md") : null;
      let markdown;
      let containedMd = null;
      let localStat = null;
      if (localMd) {
        containedMd = resolveRealContainedPath(root, localMd, { rejectSymlinkTarget: true, label: `FRAME.md (${resolvedSlug})` });
        try {
          localStat = fs.lstatSync(containedMd);
        } catch (err) {
          if (!isMissingPathError(err)) throw err;
        }
      }
      if (localStat) {
        if (!localStat.isFile() || localStat.isSymbolicLink()) {
          throw new Error(`Local FRAME.md preset "${resolvedSlug}" must be a regular non-symlink file`);
        }
        localPresetDir = path.dirname(containedMd);
        markdown = fs.readFileSync(containedMd, "utf8");
      } else {
        markdown = await loadRemoteMarkdownWithCache({
          cacheKey: `theme:md:hyperframes-frame-preset:${resolvedSlug}`,
          url: `${HF_PRESETS_RAW_BASE}/${resolvedSlug}/FRAME.md`,
          forceRefresh, cacheOptions, fetchImpl, timeoutMs, label: `HyperFrames FRAME.md (${resolvedSlug})`
        });
      }
      parsed = parseFrameMd(markdown, { id: resolvedSlug, source: "hyperframes-frame-preset" });
    } else {
      const markdown = await loadRemoteMarkdownWithCache({
        cacheKey: `theme:md:awesome-design-md:${resolvedSlug}`,
        url: `${AWESOME_RAW_BASE}/${resolvedSlug}/DESIGN.md`,
        forceRefresh, cacheOptions, fetchImpl, timeoutMs, label: `awesome-design-md DESIGN.md (${resolvedSlug})`
      });
      parsed = parseDesignMd(markdown, { id: resolvedSlug, source: "awesome-design-md" });
    }
  }

  const workingTheme = overrides ? applyThemeToOverrides({ theme: parsed.theme }, overrides).theme : parsed.theme;
  const needsConfirmation = parsed.confidence === "low" && !allowLowConfidence;

  if (needsConfirmation) {
    const slots = auditThemeFonts(workingTheme.fonts || {}, { workspaceDir });
    const missingFonts = [...new Set(slots.filter((s) => s.status === "missing").map((s) => s.requestedFamily))];
    const previewAudit = {
      status: missingFonts.length > 0 ? "pending" : "bundled",
      missingFonts,
      checkedAt: new Date().toISOString(),
      notes: "Read-only font audit; downloads deferred until low-confidence theme is confirmed.",
      mode: fontMode,
      slots,
      downloadedFiles: [],
      warnings: []
    };
    const previewTheme = validateThemeAxis(
      { ...workingTheme, fontAudit: { status: previewAudit.status, missingFonts, checkedAt: previewAudit.checkedAt, notes: previewAudit.notes } },
      `installTheme(${resolvedSlug}).preview`
    );
    return {
      theme: previewTheme, slug: resolvedSlug, source,
      confidence: parsed.confidence, confidenceScore: parsed.confidenceScore,
      warnings: [...(parsed.warnings || [])], extractedTokens: parsed.extractedTokens, guidelines: parsed.guidelines || null,
      fontAudit: previewAudit, fontFaceCss: buildFontFaceCss(previewAudit), installedPath: null, needsConfirmation: true
    };
  }

  const fontRes = await resolveThemeFonts(workingTheme, { mode: fontMode, workspaceDir, localPresetDir, fetchImpl, timeoutMs, strictDownload });
  const validatedTheme = validateThemeAxis(fontRes.theme, `installTheme(${resolvedSlug})`);
  const fontFaceCss = buildFontFaceCss(fontRes.fontAudit);
  const targetPath = resolveInstalledThemePath(workspaceDir, resolvedSlug);
  const relativeInstalledPath = toRelativeThemePath(workspaceDir, targetPath);
  const persisted = {
    theme: validatedTheme, slug: resolvedSlug, source,
    confidence: parsed.confidence, confidenceScore: parsed.confidenceScore,
    warnings: [...(parsed.warnings || []), ...(fontRes.warnings || [])],
    extractedTokens: parsed.extractedTokens, guidelines: parsed.guidelines || null,
    fontAudit: fontRes.fontAudit, fontFaceCss,
    installedPath: relativeInstalledPath,
    installedAt: new Date().toISOString(),
    needsConfirmation: false
  };
  atomicWriteFile(targetPath, JSON.stringify(persisted, null, 2) + "\n");
  return persisted;
}
