import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  BUNDLED_HYPERFRAMES_FONTS,
  CONTROL_CHAR_RE,
  UNSAFE_CSS_VALUE_RE,
  assertCleanFont
} from "./hyperframes-variables.js";
import { resolveRealContainedPath } from "./theme-css-guard.js";
import { cleanPrimaryFontName } from "./theme-parser.js";

const BUNDLED_LOOKUP = new Map(BUNDLED_HYPERFRAMES_FONTS.map((f) => [f.toLowerCase(), f]));
const FONT_ROLES = Object.freeze(["heading", "body", "mono"]);
const FONT_MODES = new Set(["download", "map", "passthrough"]);
const FONT_ALLOWED_CSS_HOST = "fonts.googleapis.com";
const FONT_ALLOWED_BIN_HOST = "fonts.gstatic.com";
const MAX_FONT_CSS_BYTES = 512 * 1024;
const MAX_FONT_FILE_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 5;
const MAX_FILES_PER_FAMILY = 8;
const MAX_FONT_SLUG_LEN = 64;
const DEFAULT_TIMEOUT_MS = 15000;
const WOFF2_MAGIC = Buffer.from([0x77, 0x4f, 0x46, 0x32]);
const SAFE_LOCAL_FONT_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.woff2$/;
const SENSITIVE_REDIRECT_HEADERS = new Set(["authorization", "proxy-authorization", "cookie"]);
const ALLOWED_WOFF2_CONTENT_TYPES = new Set([
  "font/woff2", "application/font-woff2", "application/octet-stream", "binary/octet-stream"
]);
const MODERN_WOFF2_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

function normalizeFontSlug(family) {
  const slug = String(family || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_FONT_SLUG_LEN)
    .replace(/-+$/g, "");
  return slug || "font";
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isValidWoff2Buffer(buf) {
  return Buffer.isBuffer(buf) && buf.length >= 4 && buf.subarray(0, 4).equals(WOFF2_MAGIC);
}

/** Atomically write a Buffer or UTF-8 string via sibling temp file + rename. */
export function atomicWriteFile(targetPath, data) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = path.join(dir, `.${path.basename(targetPath)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`);
  try {
    fs.writeFileSync(tmpPath, data);
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch (cleanupErr) {
      err.message = `${err.message} (temp cleanup failed: ${cleanupErr.message})`;
    }
    throw err;
  }
}

async function cancelUnreadBody(response) {
  const cancel = response?.body?.cancel;
  if (typeof cancel !== "function") return null;
  try {
    await cancel.call(response.body);
    return null;
  } catch (err) {
    return err?.message || String(err);
  }
}

function stripCrossOriginHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    if (!SENSITIVE_REDIRECT_HEADERS.has(k.toLowerCase())) out[k] = v;
  }
  return out;
}

function assertSafeAllowlistedUrl(urlObj, hostSet, label) {
  if (urlObj.protocol !== "https:") {
    throw new Error(`${label} rejected non-HTTPS URL: ${urlObj.toString()}`);
  }
  if (urlObj.username || urlObj.password) {
    throw new Error(`${label} rejected URL with embedded credentials`);
  }
  if (urlObj.port && urlObj.port !== "443") {
    throw new Error(`${label} rejected non-default HTTPS port "${urlObj.port}"`);
  }
  if (!hostSet.has(urlObj.hostname.toLowerCase())) {
    throw new Error(`${label} rejected non-allowlisted host "${urlObj.hostname}"`);
  }
}

async function readResponseWithLimit(response, maxBytes, label, signal) {
  const declaredRaw = response.headers?.get?.("content-length");
  const declared = declaredRaw !== null && declaredRaw !== undefined && String(declaredRaw).trim() !== ""
    ? Number.parseInt(String(declaredRaw), 10)
    : NaN;
  if (Number.isFinite(declared) && declared > maxBytes) {
    await cancelUnreadBody(response);
    throw new Error(`${label} response exceeds max size (${declared} > ${maxBytes} bytes)`);
  }
  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    while (true) {
      if (signal?.aborted) {
        try {
          await reader.cancel();
        } catch (cancelErr) {
          throw new Error(`${label} aborted (stream cancel failed: ${cancelErr.message})`);
        }
        throw new DOMException("Aborted", "AbortError");
      }
      const { done, value } = await reader.read();
      if (done) break;
      const buf = Buffer.from(value);
      total += buf.length;
      if (total > maxBytes) {
        let cancelNote = "";
        try {
          await reader.cancel();
        } catch (cancelErr) {
          cancelNote = ` (stream cancel failed: ${cancelErr.message})`;
        }
        throw new Error(`${label} response exceeded max size (${maxBytes} bytes)${cancelNote}`);
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks);
  }
  if (response.body && typeof response.body[Symbol.asyncIterator] === "function") {
    const chunks = [];
    let total = 0;
    for await (const chunk of response.body) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const buf = Buffer.from(chunk);
      total += buf.length;
      if (total > maxBytes) {
        throw new Error(`${label} response exceeded max size (${maxBytes} bytes)`);
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks);
  }
  if (!Number.isFinite(declared) || declared < 0) {
    throw new Error(`${label} refused to buffer non-streaming response without a bounded Content-Length`);
  }
  const buf = Buffer.from(await response.arrayBuffer());
  if (buf.length > maxBytes) throw new Error(`${label} response exceeded max size (${maxBytes} bytes)`);
  return buf;
}

/**
 * Fetch an HTTPS resource restricted to an exact hostname allowlist, validating every redirect hop,
 * rejecting embedded credentials/non-443 ports, enforcing timeout across headers + body streaming,
 * draining unread bodies, and bounding total response bytes.
 */
export async function fetchAllowlistedResource(
  initialUrl,
  { allowedHosts, maxBytes, headers = {}, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, label = "remote fetch" }
) {
  if (typeof fetchImpl !== "function") throw new Error(`No fetch implementation available for ${label}`);
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    throw new TypeError("timeoutMs must be a positive finite number");
  }
  const hostSet = new Set(allowedHosts.map((h) => h.toLowerCase()));
  let currentUrl = new URL(initialUrl);
  let activeHeaders = { ...headers };

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    assertSafeAllowlistedUrl(currentUrl, hostSet, label);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        headers: activeHeaders,
        signal: controller.signal
      });
      if (response.status >= 300 && response.status < 400) {
        await cancelUnreadBody(response);
        const location = response.headers?.get?.("location");
        if (!location) throw new Error(`${label} redirect missing Location header (HTTP ${response.status})`);
        if (hop === MAX_REDIRECTS) throw new Error(`${label} exceeded max redirect limit (${MAX_REDIRECTS})`);
        const nextUrl = new URL(location, currentUrl);
        if (nextUrl.hostname.toLowerCase() !== currentUrl.hostname.toLowerCase()) {
          activeHeaders = stripCrossOriginHeaders(activeHeaders);
        }
        currentUrl = nextUrl;
        continue;
      }
      if (!response.ok) {
        await cancelUnreadBody(response);
        const err = new Error(`${label} failed with HTTP ${response.status}`);
        err.status = response.status;
        throw err;
      }
      const buffer = await readResponseWithLimit(response, maxBytes, label, controller.signal);
      const contentType = String(response.headers?.get?.("content-type") || "").split(";")[0].trim().toLowerCase();
      return { buffer, contentType, url: currentUrl.toString() };
    } catch (err) {
      if (err?.name === "AbortError") throw new Error(`${label} timed out after ${timeoutMs}ms`);
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`${label} redirect resolution failed`);
}

/** Validate a local `.woff2` filename strictly inside real `<workspaceDir>/assets/fonts/` (blocks symlinks at any level). */
export function resolveSafeLocalFontPath(workspaceDir, filename) {
  if (typeof workspaceDir !== "string" || !workspaceDir.trim()) throw new TypeError("workspaceDir must be a non-empty directory path");
  if (typeof filename !== "string" || !SAFE_LOCAL_FONT_NAME_RE.test(filename) || filename.includes("..")) {
    throw new TypeError(`Invalid local font filename "${String(filename)}": expected safe .woff2 basename`);
  }
  const absWorkspace = path.resolve(workspaceDir);
  const fontsDir = path.resolve(absWorkspace, "assets", "fonts");
  const candidate = path.resolve(fontsDir, filename);
  const realTarget = resolveRealContainedPath(absWorkspace, candidate, { rejectSymlinkTarget: true, label: "Font path" });
  const realFontsDir = resolveRealContainedPath(absWorkspace, fontsDir, { rejectSymlinkTarget: true, label: "Fonts directory" });
  if (path.dirname(realTarget) !== realFontsDir || path.basename(realTarget) !== filename) {
    throw new Error(`Font path "${filename}" escapes "${realFontsDir}"`);
  }
  return realTarget;
}

function findLocalWoff2Files(dirPath, slug) {
  if (!dirPath) return [];
  let entries;
  try {
    entries = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw new Error(`Failed to read font directory "${dirPath}": ${err.message}`);
  }
  const pattern = new RegExp(
    `^${escapeRegExp(slug)}(?:-(?:normal|italic)-(?:100|200|300|400|500|600|700|800|900)-[0-9a-f]{8})?\\.woff2$`,
    "i"
  );
  return entries
    .filter((e) => e.isFile() && SAFE_LOCAL_FONT_NAME_RE.test(e.name) && !e.name.includes(".."))
    .map((e) => e.name)
    .filter((name) => pattern.test(name))
    .sort();
}

/** Deterministically map any font family to the nearest of the 18 bundled HyperFrames fonts. */
export function findNearestBundledFont(family) {
  const cleaned = cleanPrimaryFontName(String(family || "")) || "Inter";
  const lower = cleaned.toLowerCase();
  if (BUNDLED_LOOKUP.has(lower)) return BUNDLED_LOOKUP.get(lower);
  if (/(noto\s+sans\s+jp|cjk|\bjp\b|\bsc\b|\btc\b|\bkr\b|han|wenkai|hiragino|meiryo|yu\s*gothic|pingfang|malgun|kosugi|m\s*plus)/.test(lower)) return "Noto Sans JP";
  if (/(mono|code|courier|consolas|menlo|fira\s*code|inconsolata|cascadia|hack|terminal|victor|geist\s*mono|sf\s*mono|dm\s*mono|berkeley|jetbrains|ibm\s*plex\s*mono|space\s*mono)/.test(lower)) {
    return /(ibm|plex|industrial|geist)/.test(lower) ? "IBM Plex Mono" : /(space|geometric|futur)/.test(lower) ? "Space Mono"
      : /(source|adobe|editorial)/.test(lower) ? "Source Code Pro" : "JetBrains Mono";
  }
  if (/(gothic|condensed|compressed|narrow|bebas|anton|league|poster|impact|banner)/.test(lower)) {
    return /(league|poster|impact|ultra|compressed)/.test(lower) ? "League Gothic" : "Oswald";
  }
  if (/(archivo|black|heavy|brutal|grotesk\s*black|syne|unbounded)/.test(lower)) return "Archivo Black";
  if (/(serif|garamond|playfair|times|georgia|merriweather|lora|baskerville|caslon|bodoni|newsreader|fraunces|literata|charter|cambria|palatino|cormorant|spectral|crimson|didot|editorial)/.test(lower)) {
    return /(playfair|bodoni|didot|high[- ]contrast|display|fashion|headline)/.test(lower) ? "Playfair Display" : "EB Garamond";
  }
  if (/(rounded|nunito|quicksand|fredoka|comfortaa|soft|friendly)/.test(lower)) return "Nunito";
  if (/(montserrat|futura|gotham|proxima|avenir|geometric)/.test(lower)) return "Montserrat";
  if (/(poppins|circular|gilroy|jakarta|plus\s+jakarta)/.test(lower)) return "Poppins";
  if (/(outfit|sora|urbanist|space\s*grotesk|dm\s*sans|epilogue|manrope)/.test(lower)) return "Outfit";
  if (/(roboto|noto\s+sans|android|material)/.test(lower)) return "Roboto";
  if (/(open\s+sans|source\s+sans|pt\s+sans)/.test(lower)) return "Open Sans";
  if (/(lato|mulish|karla|work\s+sans)/.test(lower)) return "Lato";
  return "Inter";
}

/** Audit `heading`, `body`, and `mono` slots against bundled fonts and `<workspaceDir>/assets/fonts/`. */
export function auditThemeFonts(fonts, { workspaceDir = null } = {}) {
  if (!fonts || typeof fonts !== "object" || Array.isArray(fonts)) throw new TypeError("auditThemeFonts requires a fonts plain object");
  const wsFontsDir = workspaceDir ? path.resolve(workspaceDir, "assets", "fonts") : null;
  return FONT_ROLES.map((role) => {
    const raw = typeof fonts[role] === "string" ? fonts[role] : role === "mono" ? "JetBrains Mono" : "Inter";
    const requestedFamily = cleanPrimaryFontName(raw) || (role === "mono" ? "JetBrains Mono" : "Inter");
    const bundledExact = BUNDLED_LOOKUP.get(requestedFamily.toLowerCase()) || null;
    if (bundledExact) return { role, requestedFamily, status: "bundled", mappedFamily: bundledExact, localFiles: [] };
    const localFiles = wsFontsDir ? findLocalWoff2Files(wsFontsDir, normalizeFontSlug(requestedFamily)) : [];
    if (localFiles.length > 0) return { role, requestedFamily, status: "downloaded", mappedFamily: requestedFamily, localFiles };
    return { role, requestedFamily, status: "missing", mappedFamily: findNearestBundledFont(requestedFamily), localFiles: [] };
  });
}

function parseGoogleFontsCss(cssText) {
  const entries = [];
  const blockRe = /@font-face\s*\{([^}]*)\}/gi;
  let m;
  while ((m = blockRe.exec(cssText)) !== null) {
    const urlMatch = /url\(\s*['"]?(https:\/\/fonts\.gstatic\.com\/[^'"\s)]+)['"]?\s*\)\s*format\(\s*['"]?woff2['"]?\s*\)/i.exec(m[1]);
    if (!urlMatch) continue;
    const range = /unicode-range\s*:\s*([^;]+)/i.exec(m[1])?.[1]?.trim() || "";
    const isLatin = !range || /U\+0000|U\+0020|U\+0000-00FF/i.test(range);
    entries.push({
      url: urlMatch[1],
      weight: /font-weight\s*:\s*(\d{3})/i.exec(m[1])?.[1] || "400",
      style: (/font-style\s*:\s*(normal|italic)/i.exec(m[1])?.[1] || "normal").toLowerCase(),
      isLatin
    });
  }
  const pool = entries.some((e) => e.isLatin) ? entries.filter((e) => e.isLatin) : entries;
  const deduped = [], seen = new Set();
  for (const item of pool) {
    const key = `${item.style}:${item.weight}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
    if (deduped.length >= MAX_FILES_PER_FAMILY) break;
  }
  return deduped;
}

function copyPresetWoff2Files(localPresetDir, workspaceDir, slug) {
  if (!localPresetDir || !fs.existsSync(localPresetDir)) return [];
  for (const dir of [localPresetDir, path.join(localPresetDir, "fonts")]) {
    const copied = [];
    for (const filename of findLocalWoff2Files(dir, slug)) {
      const srcPath = path.join(dir, filename);
      const stat = fs.lstatSync(srcPath);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_FONT_FILE_BYTES) continue;
      const data = fs.readFileSync(srcPath);
      if (!isValidWoff2Buffer(data)) continue;
      atomicWriteFile(resolveSafeLocalFontPath(workspaceDir, filename), data);
      copied.push(filename);
    }
    if (copied.length > 0) return copied;
  }
  return [];
}

async function downloadFontFamily(family, { workspaceDir, localPresetDir, fetchImpl, timeoutMs }) {
  const slug = normalizeFontSlug(family);
  const fromPreset = copyPresetWoff2Files(localPresetDir, workspaceDir, slug);
  if (fromPreset.length > 0) return { localFiles: fromPreset, source: "local-preset" };

  const cssUrl = `https://${FONT_ALLOWED_CSS_HOST}/css2?family=${encodeURIComponent(family).replace(/%20/g, "+")}:wght@400;500;600;700&display=swap`;
  const cssRes = await fetchAllowlistedResource(cssUrl, {
    allowedHosts: [FONT_ALLOWED_CSS_HOST], maxBytes: MAX_FONT_CSS_BYTES,
    headers: { "User-Agent": MODERN_WOFF2_UA, Accept: "text/css,*/*;q=0.1" },
    fetchImpl, timeoutMs, label: `Google Fonts CSS (${family})`
  });
  const faces = parseGoogleFontsCss(cssRes.buffer.toString("utf8"));
  if (faces.length === 0) throw new Error(`No WOFF2 @font-face entries returned for "${family}"`);

  const localFiles = [];
  for (const face of faces) {
    const binRes = await fetchAllowlistedResource(face.url, {
      allowedHosts: [FONT_ALLOWED_BIN_HOST], maxBytes: MAX_FONT_FILE_BYTES,
      headers: { "User-Agent": MODERN_WOFF2_UA, Accept: "font/woff2,*/*;q=0.1" },
      fetchImpl, timeoutMs, label: `Google Fonts WOFF2 (${family} ${face.weight})`
    });
    if (binRes.contentType && !ALLOWED_WOFF2_CONTENT_TYPES.has(binRes.contentType)) {
      throw new Error(`Unexpected Content-Type "${binRes.contentType}" for font "${family}"`);
    }
    if (!isValidWoff2Buffer(binRes.buffer)) {
      throw new Error(`Downloaded font payload for "${family}" failed WOFF2 magic-byte verification`);
    }
    const hash8 = crypto.createHash("sha256").update(binRes.buffer).digest("hex").slice(0, 8);
    const filename = `${slug}-${face.style}-${face.weight}-${hash8}.woff2`;
    atomicWriteFile(resolveSafeLocalFontPath(workspaceDir, filename), binRes.buffer);
    localFiles.push(filename);
  }
  return { localFiles, source: "google-fonts" };
}

/** Generate safe CSS `@font-face` rules strictly referencing local contained `.woff2` filenames. */
export function buildFontFaceCss(fontAudit, { baseUrl = "/api/fonts" } = {}) {
  const slots = Array.isArray(fontAudit) ? fontAudit : Array.isArray(fontAudit?.slots) ? fontAudit.slots : [];
  if (slots.length === 0) return "";
  if (typeof baseUrl !== "string" || !baseUrl.trim() || CONTROL_CHAR_RE.test(baseUrl) || UNSAFE_CSS_VALUE_RE.test(baseUrl) || /['":?#\\]|^\/\//.test(baseUrl)) {
    throw new TypeError(`Invalid font baseUrl "${String(baseUrl)}"`);
  }
  const cleanBase = baseUrl.trim().replace(/\/+$/, "");
  const rules = [], emitted = new Set();
  for (const slot of slots) {
    if (!slot || !Array.isArray(slot.localFiles) || slot.localFiles.length === 0) continue;
    const family = assertCleanFont(slot.mappedFamily || slot.requestedFamily, "fontFace.family");
    for (const filename of slot.localFiles) {
      if (typeof filename !== "string" || !SAFE_LOCAL_FONT_NAME_RE.test(filename) || filename.includes("..")) {
        throw new TypeError(`Unsafe font filename in fontAudit: "${String(filename)}"`);
      }
      const key = `${family}:${filename}`;
      if (emitted.has(key)) continue;
      emitted.add(key);
      const weight = /-(100|200|300|400|500|600|700|800|900)-/.exec(filename)?.[1] || "400";
      const style = /-italic-/i.test(filename) ? "italic" : "normal";
      rules.push(`@font-face {\n  font-family: "${family}";\n  font-style: ${style};\n  font-weight: ${weight};\n  font-display: swap;\n  src: url("${cleanBase}/${filename}") format("woff2");\n}`);
    }
  }
  return rules.join("\n\n");
}

/**
 * Resolve theme fonts using `"download"`, `"map"`, or `"passthrough"`.
 * Keeps `theme.fontAudit` strictly schema-valid (`{ status, missingFonts, checkedAt, notes }`).
 */
export async function resolveThemeFonts(
  theme,
  { mode = "download", workspaceDir = null, localPresetDir = null, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS, strictDownload = false } = {}
) {
  if (!theme || typeof theme !== "object" || Array.isArray(theme)) throw new TypeError("resolveThemeFonts requires a theme plain object");
  if (!FONT_MODES.has(mode)) throw new TypeError(`Invalid font resolution mode "${String(mode)}"; expected "download", "map", or "passthrough"`);
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs <= 0) throw new TypeError("timeoutMs must be a positive finite number");
  if (mode === "download" && (typeof workspaceDir !== "string" || !workspaceDir.trim())) {
    throw new TypeError('workspaceDir is required when font resolution mode is "download"');
  }

  const nextTheme = structuredClone(theme);
  const warnings = [], slots = [], downloadedFiles = [], missingFonts = [];
  const checkedAt = new Date().toISOString();

  for (const slot of auditThemeFonts(nextTheme.fonts || {}, { workspaceDir })) {
    if (slot.status === "bundled") { slots.push({ ...slot }); continue; }
    if (mode === "passthrough") {
      slots.push({ ...slot, status: "passthrough", mappedFamily: slot.requestedFamily, localFiles: [] });
      missingFonts.push(slot.requestedFamily);
      continue;
    }
    if (mode === "map") {
      const mapped = findNearestBundledFont(slot.requestedFamily);
      nextTheme.fonts[slot.role] = mapped;
      warnings.push(`Mapped missing ${slot.role} font "${slot.requestedFamily}" to bundled "${mapped}".`);
      slots.push({ ...slot, status: "mapped", mappedFamily: mapped, localFiles: [] });
      missingFonts.push(slot.requestedFamily);
      continue;
    }
    if (slot.status === "downloaded") {
      downloadedFiles.push(...slot.localFiles);
      slots.push({ ...slot });
      continue;
    }
    try {
      const res = await downloadFontFamily(slot.requestedFamily, { workspaceDir, localPresetDir, fetchImpl, timeoutMs });
      downloadedFiles.push(...res.localFiles);
      slots.push({ ...slot, status: "downloaded", mappedFamily: slot.requestedFamily, localFiles: res.localFiles });
    } catch (err) {
      if (strictDownload) throw err;
      const mapped = findNearestBundledFont(slot.requestedFamily);
      nextTheme.fonts[slot.role] = mapped;
      warnings.push(`Failed to download "${slot.requestedFamily}" (${err.message}); mapped to bundled "${mapped}".`);
      slots.push({ ...slot, status: "mapped", mappedFamily: mapped, localFiles: [] });
      missingFonts.push(slot.requestedFamily);
    }
  }

  const statuses = new Set(slots.map((s) => s.status));
  const overallStatus = statuses.has("passthrough") ? "passthrough"
    : statuses.has("mapped") ? "mapped" : statuses.has("downloaded") ? "downloaded" : "bundled";
  nextTheme.fontAudit = {
    status: overallStatus,
    missingFonts: [...new Set(missingFonts)],
    checkedAt,
    notes: warnings.length > 0 ? warnings.join(" ") : `Resolved via mode "${mode}".`
  };
  const fontAudit = { ...nextTheme.fontAudit, mode, slots, downloadedFiles: [...new Set(downloadedFiles)], warnings };
  return { theme: nextTheme, fontAudit, fontFaceCss: buildFontFaceCss(fontAudit), warnings };
}
