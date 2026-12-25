import fs from "node:fs";
import path from "node:path";
import { BUNDLED_HYPERFRAMES_FONTS, CONTROL_CHAR_RE, UNSAFE_CSS_VALUE_RE, assertCleanColor, assertCleanFont } from "./hyperframes-variables.js";
import { getBuiltinTheme, getEditorial, getFormat, getMedium, listBuiltinThemes, listBundles, listEditorials, listFormats, listMediums, listShots, resolveBundleProfile } from "./presets.js";
import { AXIS_NAMES, CAPTION_STYLES, PROFILE_SCHEMA_VERSION, ProfileValidationError, resolveAxisMerge, validateProfile } from "./profile-schema.js";
import { resolveProfilePaths } from "./store-profiles.js";
import { applyScopedOverrideMutation, normalizeBrandScope, resolveScopedProfileEntry, sanitizeOverridesForHttp } from "./studio-library-actions.js";
import { MediaSecurityError } from "./studio-media.js";
import { auditThemeFonts, buildFontFaceCss, resolveSafeLocalFontPath, resolveThemeFonts } from "./theme-fonts.js";
import { getInstalledTheme, installTheme, listAwesomeDesignMdCatalog, listHyperframesFramePresets, listInstalledThemes } from "./theme-importer.js";
import { getGlobalVoicesDir, getVoiceProfile, listVoiceProfiles } from "./voice-library.js";

const AUDIO_CONTENT_TYPES = Object.freeze({
  ".wav": "audio/wav", ".mp3": "audio/mpeg", ".m4a": "audio/mp4",
  ".aac": "audio/aac", ".ogg": "audio/ogg", ".flac": "audio/flac"
});

function assertWorkspaceRoot(workspaceRoot) {
  if (!workspaceRoot || typeof workspaceRoot !== "string") {
    throw new MediaSecurityError("No active project workspace is open", 400);
  }
  return path.resolve(workspaceRoot);
}

function isInsideDir(parentDir, childPath) {
  const p = process.platform === "win32" ? path.resolve(parentDir).toLowerCase() : path.resolve(parentDir);
  const c = process.platform === "win32" ? path.resolve(childPath).toLowerCase() : path.resolve(childPath);
  const prefix = p.endsWith(path.sep) ? p : p + path.sep;
  return c.startsWith(prefix);
}

function hasSafeVoiceAudioFile(candidate, voicesDir) {
  if (!candidate || !voicesDir || !fs.existsSync(voicesDir) || !fs.existsSync(candidate)) return false;
  try {
    const realVoicesDir = fs.realpathSync(voicesDir);
    const realCandidate = fs.realpathSync(candidate);
    if (!isInsideDir(realVoicesDir, realCandidate)) return false;
    const ext = path.extname(realCandidate).toLowerCase();
    return Object.hasOwn(AUDIO_CONTENT_TYPES, ext) && fs.statSync(realCandidate).isFile();
  } catch {
    return false;
  }
}

/** Return a safe voice profile DTO omitting absolute OS filesystem paths. */
export function sanitizeVoiceProfile(v, env = process.env) {
  if (!v || typeof v !== "object") return null;
  const voicesDir = getGlobalVoicesDir(env);
  const hasAuditionAudio =
    hasSafeVoiceAudioFile(v.auditionPath, voicesDir) ||
    hasSafeVoiceAudioFile(v.referenceAudio, voicesDir);
  return {
    id: v.id,
    name: v.name,
    archetype: v.archetype,
    tone: v.tone,
    recommendedWpm: v.recommendedWpm,
    recommendedLufs: v.recommendedLufs,
    tags: Array.isArray(v.tags) ? v.tags : [],
    auditionText: v.auditionText || "",
    source: v.source || "preset",
    ready: Boolean(v.ready),
    referenceText: v.referenceText || null,
    referenceDurationSec: v.referenceDurationSec ?? null,
    hasAuditionAudio
  };
}

export const sanitizeVoiceCatalog = (env = process.env) =>
  listVoiceProfiles({ env }).map((v) => sanitizeVoiceProfile(v, env)).filter(Boolean);

function sanitizeInstalledThemeRecord(rec) {
  if (!rec || typeof rec !== "object") return null;
  const { installedPath: _omitted, ...safe } = rec;
  return safe;
}

function sanitizeCatalogItem(item) {
  if (!item || typeof item !== "object") return null;
  const { presetDir: _omitted, ...safe } = item;
  return safe;
}

const objOrEmpty = (v) => (v && typeof v === "object" ? v : {});

function assertStrictThemeTokens(theme) {
  if (!theme || typeof theme !== "object") return;
  if (theme.colors && typeof theme.colors === "object") {
    for (const [k, v] of Object.entries(theme.colors)) {
      assertCleanColor(v, `theme.colors.${k}`);
    }
  }
  if (theme.captions?.highlightColor !== undefined) {
    assertCleanColor(theme.captions.highlightColor, "theme.captions.highlightColor");
  }
  if (theme.fonts && typeof theme.fonts === "object") {
    for (const role of ["heading", "body", "mono"]) {
      if (theme.fonts[role] !== undefined) assertCleanFont(theme.fonts[role], `theme.fonts.${role}`);
    }
  }
}

function mapInstallErrorStatus(err) {
  if (err instanceof MediaSecurityError) return err.statusCode;
  const msg = String(err?.message || "").toLowerCase();
  if (err?.name === "AbortError" || msg.includes("timed out")) return 504;
  if (err?.status >= 500 || err?.status === 429 || msg.includes("failed with http 5") || msg.includes("fetch failed")) return 502;
  if (err instanceof TypeError || err instanceof ProfileValidationError || msg.includes("invalid") || msg.includes("escapes")) return 400;
  return 500;
}

/** Flatten a validated v2 profile into a UI-friendly brand summary object. */
export function flattenProfileForBrandView(profile) {
  if (!profile || typeof profile !== "object") return null;
  const { format = {}, theme = {}, medium = {}, editorial = {} } = profile;
  return {
    schemaVersion: PROFILE_SCHEMA_VERSION,
    id: profile.activeBundle || theme.id || "custom",
    name: profile.name || theme.name || "Project Profile",
    activeBundle: profile.activeBundle || null,
    aspectRatio: format.aspectRatio || "16:9",
    resolution: format.resolution || "1920x1080",
    fps: format.fps ?? 30,
    maxDurationSec: format.maxDurationSec ?? null,
    safeZones: format.safeZones && typeof format.safeZones === "object" ? format.safeZones : null,
    targetLufs: format.targetLufs ?? -16,
    activeEngine: medium.engine || "hyperframes",
    runtime: medium.runtime || "gsap-dom",
    colors: objOrEmpty(theme.colors),
    fonts: objOrEmpty(theme.fonts),
    captions: objOrEmpty(theme.captions),
    borders: objOrEmpty(theme.borders),
    surfaces: objOrEmpty(theme.surfaces),
    fontAudit: theme.fontAudit || null,
    motion: objOrEmpty(medium.motionGrammar),
    script: objOrEmpty(editorial.script),
    voiceover: { ...objOrEmpty(editorial.voiceover), targetLufs: format.targetLufs ?? -16 },
    pacing: objOrEmpty(editorial.pacing),
    sfx: objOrEmpty(editorial.sfx)
  };
}

export function sanitizeProfileForHttp(profile) {
  if (!profile || typeof profile !== "object") return null;
  const copy = structuredClone(profile);
  const rawRef = copy.editorial?.voiceover?.referenceAudio;
  if (typeof rawRef === "string" && rawRef.trim()) {
    copy.editorial.voiceover.referenceAudio = path.basename(rawRef.trim());
  }
  return copy;
}

/** Wrap a loaded profile entry into the Studio `brandSystem` state contract. */
export function buildBrandSystemState(entry, error = null) {
  const profile = sanitizeProfileForHttp(entry?.profile || null);
  const baseProfile = entry?.baseProfile ? sanitizeProfileForHttp(entry.baseProfile) : profile;
  return {
    configured: Boolean(profile),
    schemaVersion: PROFILE_SCHEMA_VERSION,
    activeBundle: entry?.activeBundle ?? profile?.activeBundle ?? null,
    scope: entry?.scope || "workspace",
    seriesId: entry?.seriesId || null,
    videoId: entry?.videoId || null,
    error: error || null,
    source: entry?.source || null,
    updatedAt: entry?.updatedAt || null,
    sourceVideos: Array.isArray(entry?.sourceVideos) ? entry.sourceVideos : [],
    profile,
    baseProfile,
    provenance: entry?.provenance || null,
    seriesOverrides: sanitizeOverridesForHttp(entry?.seriesOverrides),
    videoOverrides: sanitizeOverridesForHttp(entry?.videoOverrides),
    brand: flattenProfileForBrandView(profile)
  };
}

function safeAuditProfileFonts(profile, workspaceRoot, label = "profile") {
  if (!profile?.theme?.fonts) return [];
  try {
    return auditThemeFonts(profile.theme.fonts, { workspaceDir: workspaceRoot || null });
  } catch (err) {
    console.warn(`[vct studio] failed auditing fonts for ${label}: ${err.message}`);
    return [];
  }
}

/** Build combined `@font-face` CSS preserving workspace/token query parameters safely. */
export function buildStudioFontFaceCss({ workspaceRoot, store = null, workspaceParam = null, token = null, seriesId = null, videoId = null } = {}) {
  if (!workspaceRoot) return "";
  const root = path.resolve(workspaceRoot);
  const allSlots = [];
  const entry = resolveScopedProfileEntry({ workspaceRoot: root, store, scope: videoId ? "video" : seriesId ? "series" : "workspace", seriesId, videoId });
  if (entry?.profile?.theme?.fonts) allSlots.push(...safeAuditProfileFonts(entry.profile, root));
  for (const installed of listInstalledThemes(root)) {
    if (installed?.theme?.fonts) allSlots.push(...safeAuditProfileFonts(installed, root, installed.slug || "installed-theme"));
  }
  const downloaded = allSlots.filter((s) => Array.isArray(s.localFiles) && s.localFiles.length > 0);
  if (downloaded.length === 0) return "";
  const baseCss = buildFontFaceCss(downloaded, { baseUrl: "/api/fonts" });
  const qs = new URLSearchParams();
  if (typeof workspaceParam === "string" && workspaceParam.trim()) {
    const cleanWorkspace = workspaceParam.trim();
    if (CONTROL_CHAR_RE.test(cleanWorkspace) || /[;{}<>"'()\r\n]|url\s*\(/i.test(cleanWorkspace)) {
      throw new MediaSecurityError("Unsafe font query parameters", 400);
    }
    qs.set("workspace", cleanWorkspace);
  }
  if (typeof token === "string" && token.trim()) {
    const cleanToken = token.trim();
    if (!/^[A-Za-z0-9._-]+$/.test(cleanToken)) {
      throw new MediaSecurityError("Unsafe font token query parameter", 400);
    }
    qs.set("token", cleanToken);
  }
  const suffix = qs.toString();
  if (!suffix) return baseCss;
  if (CONTROL_CHAR_RE.test(suffix) || UNSAFE_CSS_VALUE_RE.test(suffix) || /["']/.test(suffix)) {
    throw new MediaSecurityError("Unsafe font query parameters", 400);
  }
  return baseCss.replace(/url\("(\/api\/fonts\/[a-zA-Z0-9._-]+\.woff2)"\)/g, (_m, p) => `url("${p}?${suffix}")`);
}

/** Build full `/api/axes` catalog payload including presets, installed themes, voices, provenance, and warnings. */
export function buildStudioAxesPayload({
  workspaceRoot = null, store = null, env = process.env, workspaceParam = null, token = null,
  scope = "workspace", seriesId = null, videoId = null
} = {}) {
  const cleanScope = normalizeBrandScope(scope);
  let profileEntry = null, profileError = null, installedThemes = [], fontFaceCss = "";
  const warnings = [];
  if (workspaceRoot) {
    const root = path.resolve(workspaceRoot);
    try { profileEntry = resolveScopedProfileEntry({ workspaceRoot: root, store, scope: cleanScope, seriesId, videoId }); }
    catch (err) { profileError = err.message; warnings.push(`Profile error: ${err.message}`); }
    try { installedThemes = listInstalledThemes(root).map(sanitizeInstalledThemeRecord).filter(Boolean); }
    catch (err) { warnings.push(`Failed to read installed themes: ${err.message}`); }
    try { fontFaceCss = buildStudioFontFaceCss({ workspaceRoot: root, store, workspaceParam, token, seriesId, videoId }); }
    catch (err) { warnings.push(`Font CSS generation failed: ${err.message}`); }
  }
  return {
    ok: true, schemaVersion: PROFILE_SCHEMA_VERSION,
    scope: cleanScope, seriesId: profileEntry?.seriesId ?? seriesId ?? null, videoId: profileEntry?.videoId ?? videoId ?? null,
    formats: listFormats(), builtinThemes: listBuiltinThemes(), installedThemes,
    mediums: listMediums(), editorials: listEditorials(), bundles: listBundles(), shots: listShots(),
    bundledFonts: [...BUNDLED_HYPERFRAMES_FONTS], captionStyles: [...CAPTION_STYLES], voices: sanitizeVoiceCatalog(env),
    profile: sanitizeProfileForHttp(profileEntry?.profile || null),
    baseProfile: sanitizeProfileForHttp(profileEntry?.baseProfile || null),
    provenance: profileEntry?.provenance || null,
    seriesOverrides: sanitizeOverridesForHttp(profileEntry?.seriesOverrides),
    videoOverrides: sanitizeOverridesForHttp(profileEntry?.videoOverrides),
    activeBundle: profileEntry?.activeBundle ?? profileEntry?.profile?.activeBundle ?? null,
    profileSource: profileEntry?.source || null, profileUpdatedAt: profileEntry?.updatedAt || null,
    profileError, warnings, fontAuditSlots: safeAuditProfileFonts(profileEntry?.profile, workspaceRoot), fontFaceCss
  };
}

function loadThemePresetById(workspaceRoot, presetId) {
  try { return getBuiltinTheme(presetId); } catch {
    const installed = workspaceRoot ? getInstalledTheme(workspaceRoot, presetId) : null;
    if (installed?.theme) return installed.theme;
    throw new MediaSecurityError(`Theme preset "${presetId}" not found`, 404);
  }
}

function loadAxisPreset(workspaceRoot, axis, presetId) {
  try {
    if (axis === "format") return getFormat(presetId);
    if (axis === "theme") return loadThemePresetById(workspaceRoot, presetId);
    if (axis === "medium") return getMedium(presetId);
    if (axis === "editorial") return getEditorial(presetId);
    throw new MediaSecurityError(`Unknown axis "${axis}"`, 400);
  } catch (err) {
    throw err instanceof MediaSecurityError ? err : new MediaSecurityError(err.message, 404);
  }
}

/** Validate and persist a workspace base, series override, or video override profile update/reset. */
export function updateWorkspaceProfile({
  workspaceRoot, store, scope = "workspace", seriesId = null, videoId = null,
  bundleId = null, axis = null, presetId = null, patch = null, replace = false,
  resetAxis = null, resetField = null, profile = null, name = null,
  preserveActiveBundle = false, workspaceParam = null, token = null
} = {}) {
  const root = assertWorkspaceRoot(workspaceRoot);
  const cleanScope = normalizeBrandScope(scope);
  if (!store || typeof store.saveProfile !== "function") throw new MediaSecurityError("Workspace store is unavailable", 500);
  if (cleanScope === "series" || cleanScope === "video") {
    const updated = applyScopedOverrideMutation({
      workspaceRoot: root, store, scope: cleanScope, seriesId, videoId,
      bundleId, axis, presetId, patch, replace, resetAxis, resetField,
      loadAxisPreset, resolveBundleProfile, assertStrictThemeTokens
    });
    const warnings = [];
    let fontFaceCss = "";
    try { fontFaceCss = buildStudioFontFaceCss({ workspaceRoot: root, store, workspaceParam, token, seriesId: updated.seriesId, videoId: updated.videoId }); }
    catch (err) { warnings.push(`Font CSS warning: ${err.message}`); }
    return {
      ok: true, scope: cleanScope, seriesId: updated.seriesId, videoId: updated.videoId,
      profile: sanitizeProfileForHttp(updated.profile), baseProfile: sanitizeProfileForHttp(updated.baseProfile),
      provenance: updated.provenance, seriesOverrides: sanitizeOverridesForHttp(updated.seriesOverrides),
      videoOverrides: sanitizeOverridesForHttp(updated.videoOverrides), activeBundle: updated.activeBundle,
      updatedAt: updated.updatedAt, brandState: buildBrandSystemState(updated),
      fontAuditSlots: safeAuditProfileFonts(updated.profile, root), fontFaceCss, warnings
    };
  }
  const isFullReplace = Boolean((typeof bundleId === "string" && bundleId.trim()) || (profile && typeof profile === "object" && !Array.isArray(profile)));
  let existingEntry = null;
  try { existingEntry = store.loadProfile(root); } catch (err) {
    if (!isFullReplace) {
      throw new MediaSecurityError(`Existing profile at ${path.basename(resolveProfilePaths(root).profilePath)} is invalid or unreadable: ${err.message}`, 409);
    }
  }
  let nextProfile;
  try {
    if (typeof bundleId === "string" && bundleId.trim()) {
      const rawBundle = resolveBundleProfile(bundleId.trim());
      if (typeof name === "string" && name.trim()) rawBundle.name = name.trim();
      nextProfile = validateProfile(rawBundle, "profile update");
    } else if (profile && typeof profile === "object" && !Array.isArray(profile)) {
      nextProfile = validateProfile(profile, "profile update");
    } else if (typeof axis === "string" && axis.trim()) {
      const cleanAxis = axis.trim();
      if (!AXIS_NAMES.includes(cleanAxis)) throw new MediaSecurityError(`Unknown axis "${cleanAxis}". Expected one of: ${AXIS_NAMES.join(", ")}`, 400);
      const baseProfile = existingEntry?.profile ? structuredClone(existingEntry.profile) : resolveBundleProfile("neutral");
      let nextAxis = typeof presetId === "string" && presetId.trim() ? loadAxisPreset(root, cleanAxis, presetId.trim()) : baseProfile[cleanAxis];
      if (patch && typeof patch === "object" && !Array.isArray(patch)) nextAxis = replace ? structuredClone(patch) : resolveAxisMerge(nextAxis, patch, cleanAxis);
      baseProfile[cleanAxis] = nextAxis;
      if (!preserveActiveBundle) baseProfile.activeBundle = null;
      if (typeof name === "string" && name.trim()) baseProfile.name = name.trim();
      nextProfile = validateProfile(baseProfile, "profile update");
    } else {
      throw new MediaSecurityError("Provide bundleId, axis (with presetId/patch), or full profile", 400);
    }
    assertStrictThemeTokens(nextProfile.theme);
    const existingRef = existingEntry?.profile?.editorial?.voiceover?.referenceAudio;
    const incomingRef = nextProfile.editorial?.voiceover?.referenceAudio;
    if (typeof existingRef === "string" && existingRef.trim() && incomingRef === path.basename(existingRef.trim())) {
      nextProfile.editorial.voiceover.referenceAudio = existingRef.trim();
    }
  } catch (err) {
    if (err instanceof MediaSecurityError) throw err;
    throw new MediaSecurityError(err instanceof ProfileValidationError || err instanceof TypeError ? err.message : (err.message || "Invalid profile update"), 400);
  }
  const saved = store.saveProfile(root, nextProfile, { sourceVideos: existingEntry?.sourceVideos || [], writeFiles: true });
  const resolved = resolveScopedProfileEntry({ workspaceRoot: root, store, scope: "workspace", seriesId, videoId });
  const warnings = [];
  let fontFaceCss = "";
  try { fontFaceCss = buildStudioFontFaceCss({ workspaceRoot: root, store, workspaceParam, token, seriesId: resolved.seriesId, videoId: resolved.videoId }); }
  catch (err) { warnings.push(`Font CSS warning: ${err.message}`); }
  return {
    ok: true, scope: "workspace", seriesId: resolved.seriesId, videoId: resolved.videoId,
    profile: sanitizeProfileForHttp(saved.profile), baseProfile: sanitizeProfileForHttp(saved.profile),
    provenance: resolved.provenance, seriesOverrides: sanitizeOverridesForHttp(resolved.seriesOverrides),
    videoOverrides: sanitizeOverridesForHttp(resolved.videoOverrides),
    profilePath: path.basename(saved.profilePath), markdownPath: path.basename(saved.markdownPath),
    activeBundle: saved.activeBundle, updatedAt: saved.updatedAt, brandState: buildBrandSystemState(resolved),
    fontAuditSlots: safeAuditProfileFonts(saved.profile, root), fontFaceCss, warnings
  };
}

/** Proxy HyperFrames `frame-presets` and `VoltAgent/awesome-design-md` catalogs through `lib/theme-importer.js`. */
export async function getStudioThemesCatalog({ source = "all", query = "", forceRefresh = false } = {}) {
  const cleanSource = String(source || "all").trim().toLowerCase();
  const cleanQuery = String(query || "").trim().toLowerCase();
  const warnings = [];
  let hyperframesPresets = [], awesomeDesignMd = [];
  let hfMeta = { location: "none", fromCache: false }, awesomeMeta = { fromCache: false, sourceUsed: "none" };
  if (cleanSource === "all" || cleanSource === "hyperframes-frame-preset" || cleanSource === "hyperframes") {
    try {
      const res = await listHyperframesFramePresets({ forceRefresh: Boolean(forceRefresh) });
      hyperframesPresets = res.items.map(sanitizeCatalogItem).filter(Boolean);
      hfMeta = { location: res.location, fromCache: Boolean(res.fromCache) };
    } catch (err) { warnings.push(`HyperFrames frame-presets unavailable: ${err.message}`); }
  }
  if (cleanSource === "all" || cleanSource === "awesome-design-md" || cleanSource === "awesome") {
    try {
      const res = await listAwesomeDesignMdCatalog({ forceRefresh: Boolean(forceRefresh) });
      awesomeDesignMd = res.items.map(sanitizeCatalogItem).filter(Boolean);
      awesomeMeta = { fromCache: Boolean(res.fromCache), sourceUsed: res.sourceUsed || "unknown" };
      if (res.apiWarning) warnings.push(`awesome-design-md API fallback: ${res.apiWarning}`);
    } catch (err) { warnings.push(`awesome-design-md catalog unavailable: ${err.message}`); }
  }
  const match = (item) => !cleanQuery || item.slug.toLowerCase().includes(cleanQuery) || String(item.name || "").toLowerCase().includes(cleanQuery);
  return {
    ok: true,
    hyperframesPresets: hyperframesPresets.filter(match),
    awesomeDesignMd: awesomeDesignMd.filter(match),
    meta: { hyperframes: hfMeta, awesomeDesignMd: awesomeMeta },
    warnings
  };
}

/** Install a theme via `lib/theme-importer.js`, handling low-confidence confirmation and optional activation. */
export async function installStudioTheme({
  workspaceRoot, store = null, scope = "workspace", seriesId = null, videoId = null,
  source, slug = null, localFilePath = null, fontMode = "download",
  allowLowConfidence = false, overrides = null, activate = true,
  forceRefresh = false, workspaceParam = null, token = null
} = {}) {
  const root = assertWorkspaceRoot(workspaceRoot);
  if (activate && !store) throw new MediaSecurityError("Workspace store is unavailable for theme activation", 500);
  let result;
  try {
    result = await installTheme({
      source, slug, localFilePath, workspaceDir: root, fontMode,
      overrides: overrides && typeof overrides === "object" ? overrides : null,
      allowLowConfidence: Boolean(allowLowConfidence), forceRefresh: Boolean(forceRefresh)
    });
  } catch (err) { throw new MediaSecurityError(err.message || "Theme installation failed", mapInstallErrorStatus(err)); }
  const safeResult = sanitizeInstalledThemeRecord(result);
  if (safeResult.needsConfirmation) return { ok: true, installed: false, needsConfirmation: true, ...safeResult };
  let saved = null;
  if (activate) {
    saved = updateWorkspaceProfile({ workspaceRoot: root, store, scope, seriesId, videoId, axis: "theme", patch: safeResult.theme, replace: true, workspaceParam, token });
  }
  let fontFaceCss = saved?.fontFaceCss || "";
  if (!fontFaceCss) { try { fontFaceCss = buildStudioFontFaceCss({ workspaceRoot: root, store, workspaceParam, token, seriesId, videoId }); } catch { fontFaceCss = ""; } }
  return {
    ok: true, installed: true, needsConfirmation: false, ...safeResult,
    scope: saved?.scope || normalizeBrandScope(scope), seriesId: saved?.seriesId ?? seriesId ?? null, videoId: saved?.videoId ?? videoId ?? null,
    profile: saved?.profile || null, baseProfile: saved?.baseProfile || null, provenance: saved?.provenance || null,
    seriesOverrides: saved?.seriesOverrides || {}, videoOverrides: saved?.videoOverrides || {},
    brandState: saved?.brandState || null,
    installedThemes: listInstalledThemes(root).map(sanitizeInstalledThemeRecord).filter(Boolean),
    fontAuditSlots: safeAuditProfileFonts(saved?.profile || { theme: safeResult.theme }, root), fontFaceCss
  };
}

/** Resolve fonts for the active scoped profile theme using `"download"`, `"map"`, or `"passthrough"`. */
export async function resolveActiveThemeFonts({
  workspaceRoot, store, scope = "workspace", seriesId = null, videoId = null,
  fontMode = "download", workspaceParam = null, token = null
} = {}) {
  const root = assertWorkspaceRoot(workspaceRoot);
  if (!store || typeof store.loadProfile !== "function") throw new MediaSecurityError("Workspace store is unavailable", 500);
  const existing = resolveScopedProfileEntry({ workspaceRoot: root, store, scope, seriesId, videoId });
  if (!existing?.profile) throw new MediaSecurityError("No active profile configured yet", 404);
  let resolved;
  try { resolved = await resolveThemeFonts(existing.profile.theme, { mode: fontMode, workspaceDir: root }); }
  catch (err) { throw new MediaSecurityError(err.message || "Font resolution failed", mapInstallErrorStatus(err)); }
  const saved = updateWorkspaceProfile({
    workspaceRoot: root, store, scope: existing.scope, seriesId: existing.seriesId, videoId: existing.videoId,
    axis: "theme", patch: resolved.theme, replace: true, preserveActiveBundle: true, workspaceParam, token
  });
  return {
    ok: true, mode: fontMode, scope: saved.scope, seriesId: saved.seriesId, videoId: saved.videoId,
    warnings: resolved.warnings || [], downloadedFiles: resolved.fontAudit?.downloadedFiles || [],
    fontAudit: resolved.fontAudit || null, fontAuditSlots: safeAuditProfileFonts(saved.profile, root),
    fontFaceCss: saved.fontFaceCss, profile: saved.profile, baseProfile: saved.baseProfile,
    provenance: saved.provenance, seriesOverrides: saved.seriesOverrides, videoOverrides: saved.videoOverrides,
    brandState: saved.brandState
  };
}

/** Strictly validate and locate a downloaded `.woff2` file inside `<workspace>/assets/fonts/`. */
export function resolveStudioFontFile({ workspaceRoot, filename } = {}) {
  const root = assertWorkspaceRoot(workspaceRoot);
  let raw = typeof filename === "string" ? filename : "";
  try { raw = decodeURIComponent(raw); } catch { throw new MediaSecurityError("Invalid font filename encoding", 400); }
  let candidate;
  try { candidate = resolveSafeLocalFontPath(root, raw); } catch (err) { throw new MediaSecurityError(err.message, 400); }
  const fontsDir = path.resolve(root, "assets", "fonts");
  if (!fs.existsSync(fontsDir) || !fs.existsSync(candidate)) throw new MediaSecurityError("Font file not found", 404);
  const realCandidate = fs.realpathSync(candidate);
  if (!isInsideDir(fs.realpathSync(fontsDir), realCandidate)) throw new MediaSecurityError("Font file escapes assets/fonts/", 403);
  const stat = fs.statSync(realCandidate);
  if (!stat.isFile()) throw new MediaSecurityError("Font path is not a regular file", 400);
  return { filePath: realCandidate, filename: raw, contentType: "font/woff2", sizeBytes: stat.size, mtimeMs: stat.mtimeMs };
}

/** Resolve a voice profile's audition or reference audio safely inside `~/.vct/voices/`. */
export function resolveVoiceAuditionFile({ voiceId, env = process.env } = {}) {
  const profile = getVoiceProfile(voiceId, { env });
  if (!profile) throw new MediaSecurityError(`Voice profile "${voiceId}" not found`, 404);
  const voicesDir = getGlobalVoicesDir(env);
  if (!fs.existsSync(voicesDir)) throw new MediaSecurityError(`No audition audio sample on disk for voice "${profile.id}"`, 404);
  const realVoicesDir = fs.realpathSync(voicesDir);
  const candidates = [profile.auditionPath, profile.referenceAudio].filter((p) => typeof p === "string" && p.trim());
  for (const candidate of candidates) {
    if (!fs.existsSync(candidate)) continue;
    const realCandidate = fs.realpathSync(candidate);
    if (!isInsideDir(realVoicesDir, realCandidate)) throw new MediaSecurityError("Voice sample escapes global voices directory", 403);
    const stat = fs.statSync(realCandidate);
    const ext = path.extname(realCandidate).toLowerCase();
    if (!stat.isFile() || !Object.hasOwn(AUDIO_CONTENT_TYPES, ext)) continue;
    return { filePath: realCandidate, contentType: AUDIO_CONTENT_TYPES[ext], sizeBytes: stat.size, mtimeMs: stat.mtimeMs };
  }
  throw new MediaSecurityError(`No audition audio sample on disk for voice "${profile.id}"`, 404);
}
