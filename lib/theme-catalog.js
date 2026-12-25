import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveHyperframesCli } from "./hyperframes-registry.js";
import { isPlainObject } from "./profile-schema.js";
import { getRuntimeCacheEntry, setRuntimeCacheEntry } from "./store-cache.js";
import { isMissingPathError } from "./theme-css-guard.js";
import { fetchAllowlistedResource } from "./theme-fonts.js";

export const ALLOWED_REMOTE_HOSTS = Object.freeze([
  "raw.githubusercontent.com",
  "api.github.com",
  "fonts.googleapis.com",
  "fonts.gstatic.com"
]);
export const MAX_REMOTE_TEXT_BYTES = 512 * 1024;
export const DEFAULT_TIMEOUT_MS = 15000;
const CACHE_TTL_MS = 86400000;
const THEME_SLUG_RE = /^[a-z0-9][a-z0-9.-]*$/;
const MAX_SLUG_LENGTH = 100;
const AWESOME_API_URL = "https://api.github.com/repos/VoltAgent/awesome-design-md/contents/design-md";
const AWESOME_README_URL = "https://raw.githubusercontent.com/VoltAgent/awesome-design-md/main/README.md";
const HF_PRESETS_API_URL =
  "https://api.github.com/repos/heygen-com/hyperframes/contents/skills/hyperframes/assets/frame-presets";
const CACHE_KEY_AWESOME_CATALOG = "theme:catalog:awesome-design-md";
const CACHE_KEY_HF_CATALOG = "theme:catalog:hyperframes-frame-presets";

function isValidThemeSlug(name) {
  try {
    validateThemeSlug(name);
    return true;
  } catch (err) {
    if (err instanceof TypeError) return false;
    throw err;
  }
}

/** Validate theme slugs strictly (`^[a-z0-9][a-z0-9.-]*$`, max 100 chars, no `..`, trailing `.`, or slashes). */
export function validateThemeSlug(slug) {
  if (typeof slug !== "string") throw new TypeError("Theme slug must be a non-empty string");
  const clean = slug.trim();
  if (!clean || clean.length > MAX_SLUG_LENGTH) {
    throw new TypeError(`Invalid theme slug "${slug}": must be 1..${MAX_SLUG_LENGTH} characters`);
  }
  if (
    clean.includes("..") ||
    clean.endsWith(".") ||
    clean.includes("/") ||
    clean.includes("\\") ||
    !THEME_SLUG_RE.test(clean)
  ) {
    throw new TypeError(
      `Invalid theme slug "${slug}": must match ^[a-z0-9][a-z0-9.-]*$ without consecutive dots, trailing dot, or path separators`
    );
  }
  return clean;
}

const buildCacheOpts = (opts) => ({ scope: "global", ...(isPlainObject(opts) ? opts : {}) });
export const readCatalogCache = (key, opts) => getRuntimeCacheEntry(key, buildCacheOpts(opts));
export const writeCatalogCache = (key, value, opts) =>
  setRuntimeCacheEntry(key, value, CACHE_TTL_MS, buildCacheOpts(opts));

export async function fetchAllowlistedText(
  url,
  { fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, headers = {}, label = "remote fetch" } = {}
) {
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

function hasFrameMdFile(dirPath) {
  try {
    return fs.statSync(path.join(dirPath, "FRAME.md")).isFile();
  } catch (err) {
    if (isMissingPathError(err)) return false;
    throw err;
  }
}

function isFramePresetsDir(candidate) {
  if (!candidate) return false;
  try {
    return fs.statSync(candidate).isDirectory()
      && fs.readdirSync(candidate, { withFileTypes: true }).some(
        (e) => e.isDirectory() && hasFrameMdFile(path.join(candidate, e.name))
      );
  } catch (err) {
    if (isMissingPathError(err)) return false;
    throw err;
  }
}

/** Dynamically locate local HyperFrames `assets/frame-presets` via `resolveHyperframesCli` and portable home skills layout. */
export function discoverHyperframesFramePresetsDir(cliOptions = {}) {
  const homeDir = typeof cliOptions.homeDir === "string" && cliOptions.homeDir.trim()
    ? cliOptions.homeDir.trim()
    : os.homedir();
  const seeds = [];
  try {
    const cli = resolveHyperframesCli(cliOptions);
    if (cli.prefixArgs?.length) seeds.push(cli.prefixArgs[0]);
    if (cli.command) seeds.push(cli.command);
  } catch (err) {
    const msg = String(err?.message || "");
    if (!msg.includes("HyperFrames CLI not found") && !isMissingPathError(err)) throw err;
  }

  const visited = new Set();
  const relCandidates = [
    "assets/frame-presets",
    "skills/hyperframes/assets/frame-presets",
    "node_modules/hyperframes/assets/frame-presets",
    "node_modules/hyperframes/skills/hyperframes/assets/frame-presets"
  ];
  for (const seed of seeds) {
    let start = path.resolve(seed);
    try {
      start = fs.realpathSync(start);
    } catch (err) {
      if (!isMissingPathError(err)) throw err;
    }
    let dir = path.dirname(start);
    for (let depth = 0; depth < 6; depth += 1) {
      if (visited.has(dir)) break;
      visited.add(dir);
      for (const rel of relCandidates) {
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
  localOnly = false,
  fetchImpl = globalThis.fetch,
  cacheOptions = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
  cliOptions = {},
  forceRefresh = false
} = {}) {
  const localDir = discoverHyperframesFramePresetsDir(cliOptions);
  if (localDir) {
    const items = fs.readdirSync(localDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && hasFrameMdFile(path.join(localDir, e.name)))
      .map((e) => e.name)
      .filter((name) => isValidThemeSlug(name))
      .sort()
      .map((slug) => ({ slug, name: titleizeSlug(slug), source: "hyperframes-frame-preset", location: "local" }));
    return { items, location: "local", fromCache: false };
  }
  if (localOnly) return { items: [], location: "none", fromCache: false };
  if (!forceRefresh) {
    const cached = readCatalogCache(CACHE_KEY_HF_CATALOG, cacheOptions);
    if (Array.isArray(cached)) return { items: cached, location: "remote", fromCache: true };
  }
  const { text } = await fetchAllowlistedText(HF_PRESETS_API_URL, {
    fetchImpl,
    timeoutMs,
    headers: { Accept: "application/vnd.github+json" },
    label: "HyperFrames frame-presets catalog"
  });
  const parsed = JSON.parse(text);
  if (!Array.isArray(parsed)) throw new Error("HyperFrames frame-presets GitHub API returned unexpected payload");
  const items = parsed
    .filter((e) => e?.type === "dir" && typeof e.name === "string")
    .filter((e) => isValidThemeSlug(e.name))
    .map((e) => ({ slug: e.name, name: titleizeSlug(e.name), source: "hyperframes-frame-preset", location: "remote" }))
    .sort((a, b) => a.slug.localeCompare(b.slug));
  writeCatalogCache(CACHE_KEY_HF_CATALOG, items, cacheOptions);
  return { items, location: "remote", fromCache: false };
}

function parseAwesomeReadmeSlugs(readmeText) {
  const slugs = new Set();
  const re = /design-md\/([a-z0-9][a-z0-9.-]*)(?:\/DESIGN\.md)?/gi;
  let m;
  while ((m = re.exec(readmeText)) !== null) {
    const candidate = m[1].toLowerCase().replace(/\.$/, "");
    if (isValidThemeSlug(candidate)) slugs.add(candidate);
  }
  return [...slugs].sort().map((slug) => ({ slug, source: "awesome-design-md" }));
}

/** Fetch and cache `VoltAgent/awesome-design-md` catalog index, falling back to `README.md` on API error/403/429. */
export async function listAwesomeDesignMdCatalog({
  forceRefresh = false,
  cacheOptions = {},
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS
} = {}) {
  if (!forceRefresh) {
    const cached = readCatalogCache(CACHE_KEY_AWESOME_CATALOG, cacheOptions);
    if (Array.isArray(cached) && cached.length > 0) return { items: cached, fromCache: true, sourceUsed: "cache" };
  }
  let items;
  let sourceUsed = "github-api";
  let apiWarning = null;
  try {
    const { text } = await fetchAllowlistedText(AWESOME_API_URL, {
      fetchImpl,
      timeoutMs,
      headers: { Accept: "application/vnd.github+json" },
      label: "awesome-design-md GitHub API"
    });
    const parsed = JSON.parse(text);
    if (!Array.isArray(parsed)) throw new Error("GitHub contents API returned non-array payload");
    items = parsed
      .filter((e) => e?.type === "dir" && typeof e.name === "string")
      .filter((e) => isValidThemeSlug(e.name))
      .map((e) => ({ slug: e.name, source: "awesome-design-md" }))
      .sort((a, b) => a.slug.localeCompare(b.slug));
  } catch (apiErr) {
    const errMsg = apiErr?.message || String(apiErr);
    if (
      apiErr instanceof ReferenceError ||
      apiErr instanceof RangeError ||
      (apiErr instanceof TypeError && !/fetch failed/i.test(errMsg)) ||
      errMsg.startsWith("No fetch implementation available")
    ) {
      throw apiErr;
    }
    const { text: readme } = await fetchAllowlistedText(AWESOME_README_URL, {
      fetchImpl,
      timeoutMs,
      headers: { Accept: "text/plain" },
      label: "awesome-design-md README fallback"
    });
    items = parseAwesomeReadmeSlugs(readme);
    if (items.length === 0) {
      throw new Error(`awesome-design-md API failed (${errMsg}) and README fallback found no valid slugs`);
    }
    sourceUsed = "readme-fallback";
    apiWarning = errMsg;
  }
  writeCatalogCache(CACHE_KEY_AWESOME_CATALOG, items, cacheOptions);
  return apiWarning
    ? { items, fromCache: false, sourceUsed, apiWarning }
    : { items, fromCache: false, sourceUsed };
}
