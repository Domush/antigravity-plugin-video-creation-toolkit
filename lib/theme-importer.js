import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveHyperframesCli } from "./hyperframes-registry.js";
import {
  CONTROL_CHAR_RE,
  UNSAFE_CSS_VALUE_RE,
  assertCleanColor,
  assertCleanFont,
  assertCleanText,
  resolveContainedOutputPath
} from "./hyperframes-variables.js";
import { CAPTION_STYLES, validateThemeAxis } from "./profile-schema.js";
import { getRuntimeCacheEntry, setRuntimeCacheEntry } from "./store-cache.js";
import { UNSAFE_CSS_FUNC_RE, isStrictlyInsideDir, resolveRealContainedPath } from "./theme-css-guard.js";
import { atomicWriteFile, auditThemeFonts, buildFontFaceCss, fetchAllowlistedResource, resolveThemeFonts } from "./theme-fonts.js";
import { parseDesignMd, parseFrameMd } from "./theme-parser.js";

export const ALLOWED_REMOTE_HOSTS = Object.freeze([
  "raw.githubusercontent.com",
  "api.github.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com"
]);
export const CAPTION_POSITIONS = Object.freeze([
  "top-left", "top-center", "top-right",
  "middle-left", "center", "middle-right",
  "bottom-left", "bottom-center", "bottom-right",
  "top", "bottom"
]);
const CAPTION_POSITION_SET = new Set(CAPTION_POSITIONS);
const MAX_REMOTE_TEXT_BYTES = 512 * 1024;
const DEFAULT_TIMEOUT_MS = 15000;
const CACHE_TTL_MS = 86400000;
const THEME_SLUG_RE = /^[a-z0-9][a-z0-9.-]*$/;
const MAX_SLUG_LENGTH = 100;
const AWESOME_API_URL = "https://api.github.com/repos/VoltAgent/awesome-design-md/contents/design-md";
const AWESOME_README_URL = "https://raw.githubusercontent.com/VoltAgent/awesome-design-md/main/README.md";
const AWESOME_RAW_BASE = "https://raw.githubusercontent.com/VoltAgent/awesome-design-md/main/design-md";
const HF_PRESETS_API_URL = "https://api.github.com/repos/heygen-com/hyperframes/contents/skills/hyperframes/assets/frame-presets";
const HF_PRESETS_RAW_BASE = "https://raw.githubusercontent.com/heygen-com/hyperframes/main/skills/hyperframes/assets/frame-presets";
const CACHE_KEY_AWESOME_CATALOG = "theme:catalog:awesome-design-md";
const CACHE_KEY_HF_CATALOG = "theme:catalog:hyperframes-frame-presets";
const INSTALL_SOURCES = new Set(["hyperframes-frame-preset", "awesome-design-md", "local"]);
const COLOR_KEYS_ALLOWED = new Set(["background", "surface", "primary", "accent", "text", "muted", "border", "caution", "danger", "success", "secondary"]);

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** Validate theme slugs strictly (`^[a-z0-9][a-z0-9.-]*$`, max 100 chars, no `..`, trailing `.`, or slashes). */
export function validateThemeSlug(slug) {
  if (typeof slug !== "string") throw new TypeError("Theme slug must be a non-empty string");
  const clean = slug.trim();
  if (!clean || clean.length > MAX_SLUG_LENGTH) {
    throw new TypeError(`Invalid theme slug "${slug}": must be 1..${MAX_SLUG_LENGTH} characters`);
  }
  if (clean.includes("..") || clean.endsWith(".") || clean.includes("/") || clean.includes("\\") || !THEME_SLUG_RE.test(clean)) {
    throw new TypeError(`Invalid theme slug "${slug}": must match ^[a-z0-9][a-z0-9.-]*$ without consecutive dots, trailing dot, or path separators`);
  }
  return clean;
}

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

const buildCacheOpts = (opts) => ({ scope: "global", ...(isPlainObject(opts) ? opts : {}) });
const readCache = (key, opts) => getRuntimeCacheEntry(key, buildCacheOpts(opts));
const writeCache = (key, value, opts) => setRuntimeCacheEntry(key, value, CACHE_TTL_MS, buildCacheOpts(opts));

async function fetchAllowlistedText(url, { fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, headers = {}, label = "remote fetch" } = {}) {
  const res = await fetchAllowlistedResource(url, {
    allowedHosts: ALLOWED_REMOTE_HOSTS,
    maxBytes: MAX_REMOTE_TEXT_BYTES,
    headers: { "User-Agent": "video-creation-toolkit", ...headers },
    fetchImpl,
    timeoutMs,
    label
  });
  return { text: res.buffer.toString("utf8"), url: res.url };
}

function isFramePresetsDir(candidate) {
  try {
    return Boolean(candidate) && fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()
      && fs.readdirSync(candidate, { withFileTypes: true }).some((e) => e.isDirectory() && fs.existsSync(path.join(candidate, e.name, "FRAME.md")));
  } catch {
    return false;
  }
}

/** Dynamically locate local HyperFrames `assets/frame-presets` via `resolveHyperframesCli` and portable home skills layout. */
export function discoverHyperframesFramePresetsDir(cliOptions = {}) {
  const homeDir = typeof cliOptions.homeDir === "string" && cliOptions.homeDir.trim() ? cliOptions.homeDir.trim() : os.homedir();
  const seeds = [];
  try {
    const cli = resolveHyperframesCli(cliOptions);
    if (cli.prefixArgs?.length) seeds.push(cli.prefixArgs[0]);
    if (cli.command) seeds.push(cli.command);
  } catch { /* CLI optional when local skills directory exists */ }

  const visited = new Set();
  for (const seed of seeds) {
    let start = path.resolve(seed);
    try { start = fs.realpathSync(start); } catch { /* retain lexical path */ }
    let dir = path.dirname(start);
    for (let depth = 0; depth < 6; depth += 1) {
      if (visited.has(dir)) break;
      visited.add(dir);
      for (const rel of ["assets/frame-presets", "skills/hyperframes/assets/frame-presets", "node_modules/hyperframes/assets/frame-presets", "node_modules/hyperframes/skills/hyperframes/assets/frame-presets"]) {
        const candidate = path.join(dir, rel);
        if (isFramePresetsDir(candidate)) return path.resolve(candidate);
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  if (homeDir) {
    const skillsPresets = path.join(homeDir, ".gemini", "config", "skills", "hyperframes", "assets", "frame-presets");
    if (isFramePresetsDir(skillsPresets)) return path.resolve(skillsPresets);
  }
  return null;
}

const titleizeSlug = (slug) => slug.split("-").map((p) => (p ? p[0].toUpperCase() + p.slice(1) : "")).join(" ");

/** List available HyperFrames `frame-presets` (local first, GitHub API fallback with global cache). Omits internal OS paths. */
export async function listHyperframesFramePresets({
  localOnly = false, fetchImpl = globalThis.fetch, cacheOptions = {}, timeoutMs = DEFAULT_TIMEOUT_MS, cliOptions = {}, forceRefresh = false
} = {}) {
  const localDir = discoverHyperframesFramePresetsDir(cliOptions);
  if (localDir) {
    const items = fs.readdirSync(localDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && fs.existsSync(path.join(localDir, e.name, "FRAME.md")))
      .map((e) => e.name)
      .filter((name) => { try { validateThemeSlug(name); return true; } catch { return false; } })
      .sort()
      .map((slug) => ({ slug, name: titleizeSlug(slug), source: "hyperframes-frame-preset", location: "local" }));
    return { items, location: "local", fromCache: false };
  }
  if (localOnly) return { items: [], location: "none", fromCache: false };
  if (!forceRefresh) {
    const cached = readCache(CACHE_KEY_HF_CATALOG, cacheOptions);
    if (Array.isArray(cached)) return { items: cached, location: "remote", fromCache: true };
  }
  const { text } = await fetchAllowlistedText(HF_PRESETS_API_URL, {
    fetchImpl, timeoutMs, headers: { Accept: "application/vnd.github+json" }, label: "HyperFrames frame-presets catalog"
  });
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error("HyperFrames frame-presets GitHub API returned unexpected payload");
  const items = parsed
    .filter((e) => e?.type === "dir" && typeof e.name === "string")
    .filter((e) => { try { validateThemeSlug(e.name); return true; } catch { return false; } })
    .map((e) => ({ slug: e.name, name: titleizeSlug(e.name), source: "hyperframes-frame-preset", location: "remote" }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
  writeCache(CACHE_KEY_HF_CATALOG, items, cacheOptions);
  return { items, location: "remote", fromCache: false };
}

function parseAwesomeReadmeSlugs(readmeText) {
  const slugs = new Set();
  const re = /design-md\/([a-z0-9][a-z0-9.-]*)(?:\/DESIGN\.md)?/gi;
  let m;
  while ((m = re.exec(readmeText)) !== null) {
    try { slugs.add(validateThemeSlug(m[1].toLowerCase().replace(/\.$/, ""))); } catch { /* skip invalid link token */ }
  }
  return [...slugs].sort().map((slug) => ({ slug, source: "awesome-design-md" }));
}

/** Fetch and cache `VoltAgent/awesome-design-md` catalog index, falling back to `README.md` on API error/403/429. */
export async function listAwesomeDesignMdCatalog({
  forceRefresh = false, cacheOptions = {}, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  if (!forceRefresh) {
    const cached = readCache(CACHE_KEY_AWESOME_CATALOG, cacheOptions);
    if (Array.isArray(cached) && cached.length > 0) return { items: cached, fromCache: true, sourceUsed: "cache" };
  }
  try {
    const { text } = await fetchAllowlistedText(AWESOME_API_URL, {
      fetchImpl, timeoutMs, headers: { Accept: "application/vnd.github+json" }, label: "awesome-design-md GitHub API"
    });
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error("GitHub contents API returned non-array payload");
    const items = parsed
      .filter((e) => e?.type === "dir" && typeof e.name === "string")
      .filter((e) => { try { validateThemeSlug(e.name); return true; } catch { return false; } })
      .map((e) => ({ slug: e.name, source: "awesome-design-md" }))
      .sort((a, b) => a.slug.localeCompare(b.slug));
    writeCache(CACHE_KEY_AWESOME_CATALOG, items, cacheOptions);
    return { items, fromCache: false, sourceUsed: "github-api" };
  } catch (apiErr) {
    const { text: readme } = await fetchAllowlistedText(AWESOME_README_URL, {
      fetchImpl, timeoutMs, headers: { Accept: "text/plain" }, label: "awesome-design-md README fallback"
    });
    const items = parseAwesomeReadmeSlugs(readme);
    if (items.length === 0) throw new Error(`awesome-design-md API failed (${apiErr.message}) and README fallback found no valid slugs`);
    writeCache(CACHE_KEY_AWESOME_CATALOG, items, cacheOptions);
    return { items, fromCache: false, sourceUsed: "readme-fallback", apiWarning: apiErr.message };
  }
}

/** Safely read and parse a workspace-contained local `.md` theme file (rejecting traversal and symlinks). */
export function importLocalThemeFile(workspaceDir, filePath, options = {}) {
  const absWorkspace = fs.realpathSync(path.resolve(workspaceDir));
  const resolved = resolveContainedOutputPath(absWorkspace, filePath);
  if (path.extname(resolved).toLowerCase() !== ".md") throw new TypeError(`Local theme file must have a .md extension: "${filePath}"`);
  if (!fs.existsSync(resolved)) throw new Error(`Local theme file not found: "${filePath}"`);
  const lstat = fs.lstatSync(resolved);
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
  const slug = options.slug ? validateThemeSlug(options.slug) : slugifyFilename(realTarget);
  const isFrameMd = path.basename(realTarget).toUpperCase() === "FRAME.MD"
    || (/^\uFEFF?---\r?\n/.test(markdown) && /\bcolors\s*:/i.test(markdown.slice(0, 2000)));
  const parsed = isFrameMd
    ? parseFrameMd(markdown, { id: slug, name: options.name || null, source: "custom" })
    : parseDesignMd(markdown, { id: slug, name: options.name || null, source: "custom" });
  return { ...parsed, slug, source: "local", format: isFrameMd ? "frame-md" : "design-md" };
}

/** List valid installed themes under `<workspaceDir>/.vct/themes/`, rejecting symlinks and isolating corrupt JSON files. */
export function listInstalledThemes(workspaceDir, { onWarning = null } = {}) {
  const absWorkspace = path.resolve(workspaceDir);
  const dir = resolveThemesDir(absWorkspace);
  if (!fs.existsSync(dir)) return [];
  const realDir = resolveRealContainedPath(absWorkspace, dir, { rejectSymlinkTarget: true, label: "Themes directory" });
  const items = [];
  for (const name of fs.readdirSync(realDir).filter((n) => n.toLowerCase().endsWith(".json")).sort()) {
    const fullPath = path.join(realDir, name);
    try {
      const lstat = fs.lstatSync(fullPath);
      if (lstat.isSymbolicLink() || !lstat.isFile()) {
        if (typeof onWarning === "function") onWarning(`Skipped symlink or non-file theme entry "${name}".`);
        continue;
      }
      const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8"));
      if (!isPlainObject(parsed) || !isPlainObject(parsed.theme)) {
        if (typeof onWarning === "function") onWarning(`Skipped invalid theme record "${name}".`);
        continue;
      }
      const { installedPath: _omit, ...rest } = parsed;
      items.push(rest);
    } catch (err) {
      if (typeof onWarning === "function") onWarning(`Skipped corrupt theme file "${name}": ${err.message}`);
    }
  }
  return items;
}

/** Read a single installed theme record from `<workspaceDir>/.vct/themes/<slug>.json`. */
export function getInstalledTheme(workspaceDir, slug) {
  const fullPath = resolveInstalledThemePath(workspaceDir, slug);
  if (!fs.existsSync(fullPath)) return null;
  const lstat = fs.lstatSync(fullPath);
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
  if (typeof customTokenOverrides.name === "string" && customTokenOverrides.name.trim()) next.name = assertCleanText(customTokenOverrides.name, "overrides.name");
  if (typeof customTokenOverrides.description === "string" && customTokenOverrides.description.trim()) next.description = assertCleanText(customTokenOverrides.description, "overrides.description");
  if (customTokenOverrides.colors !== undefined) {
    if (!isPlainObject(customTokenOverrides.colors)) throw new TypeError("overrides.colors must be a plain object");
    for (const [k, v] of Object.entries(customTokenOverrides.colors)) {
      if (!COLOR_KEYS_ALLOWED.has(k)) throw new TypeError(`Unsupported override color key "${k}"`);
      next.colors[k] = assertCleanColor(v, `overrides.colors.${k}`);
    }
  }
  if (customTokenOverrides.fonts !== undefined) {
    if (!isPlainObject(customTokenOverrides.fonts)) throw new TypeError("overrides.fonts must be a plain object");
    for (const role of ["heading", "body", "mono"]) {
      if (customTokenOverrides.fonts[role] !== undefined) next.fonts[role] = assertCleanFont(customTokenOverrides.fonts[role], `overrides.fonts.${role}`);
    }
  }
  if (customTokenOverrides.captions !== undefined) {
    if (!isPlainObject(customTokenOverrides.captions)) throw new TypeError("overrides.captions must be a plain object");
    const cap = customTokenOverrides.captions;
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
    for (const k of ["radius", "width", "style"]) {
      if (customTokenOverrides.borders[k] !== undefined) next.borders[k] = safeCssScalar(customTokenOverrides.borders[k], `overrides.borders.${k}`);
    }
  }
  if (customTokenOverrides.surfaces !== undefined) {
    if (!isPlainObject(customTokenOverrides.surfaces)) throw new TypeError("overrides.surfaces must be a plain object");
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
    const cached = readCache(cacheKey, cacheOptions);
    if (typeof cached === "string" && cached.length > 0) return cached;
  }
  const { text } = await fetchAllowlistedText(url, { fetchImpl, timeoutMs, label });
  writeCache(cacheKey, text, cacheOptions);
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
      if (localMd && fs.existsSync(localMd)) {
        const containedMd = resolveRealContainedPath(root, localMd, { rejectSymlinkTarget: true, label: `FRAME.md (${resolvedSlug})` });
        const stat = fs.lstatSync(containedMd);
        if (!stat.isFile() || stat.isSymbolicLink()) {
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
