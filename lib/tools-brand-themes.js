import {
  DEFAULT_SERIES_ID,
  DEFAULT_VIDEO_ID,
  LibraryConflictError
} from "./library-paths.js";
import { setSparseOverride } from "./library-schema.js";
import {
  getBuiltinTheme,
  listBuiltinThemes,
  listBundles,
  listEditorials,
  listFormats,
  listMediums,
  resolveBundleProfile
} from "./presets.js";
import { validateProfile, validateThemeAxis } from "./profile-schema.js";
import { AUDIENCE_PROFILES } from "./script-linter.js";
import { buildFontFaceCss } from "./theme-fonts.js";
import {
  getInstalledTheme,
  installTheme,
  listAwesomeDesignMdCatalog,
  listHyperframesFramePresets,
  listInstalledThemes
} from "./theme-importer.js";
import { resolveJobScopeForRecord } from "./video-context.js";

const THEME_CATALOG_SOURCES = new Set([
  "all",
  "builtin",
  "installed",
  "hyperframes-frame-preset",
  "awesome-design-md"
]);

function matchesQuery(item, normQuery) {
  if (!normQuery) return true;
  const hay = [
    item.slug,
    item.id,
    item.name,
    item.description,
    item.source,
    ...(Array.isArray(item.tags) ? item.tags : [])
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return hay.includes(normQuery);
}

/**
 * Return the full 5-axis preset catalog (formats, builtin themes, mediums, editorials, bundles, audiences).
 */
export function buildAxisCatalog({ workspaceDir = null } = {}) {
  return {
    formats: listFormats(),
    themes: listBuiltinThemes(),
    installedThemes: workspaceDir ? listInstalledThemes(workspaceDir) : [],
    mediums: listMediums(),
    editorials: listEditorials(),
    bundles: listBundles(),
    audiences: Object.values(AUDIENCE_PROFILES)
  };
}

/**
 * List available themes across built-in presets, workspace-installed themes, HyperFrames frame-presets,
 * and the VoltAgent/awesome-design-md catalog.
 */
export async function handleThemeCatalog({
  workspaceDir,
  source = "all",
  query = null,
  forceRefresh = false,
  fetchImpl = globalThis.fetch,
  cacheOptions = {},
  cliOptions = {}
} = {}) {
  const cleanSource = source === null || source === undefined ? "all" : String(source).trim().toLowerCase();
  if (!THEME_CATALOG_SOURCES.has(cleanSource)) {
    throw new TypeError(
      `Invalid theme_catalog source "${String(source)}". Expected one of: ${Array.from(THEME_CATALOG_SOURCES).join(", ")}`
    );
  }
  const normQuery = typeof query === "string" && query.trim() ? query.trim().toLowerCase() : null;
  const warnings = [];
  const items = [];

  if (cleanSource === "all" || cleanSource === "builtin") {
    for (const theme of listBuiltinThemes()) {
      const entry = {
        slug: theme.id,
        id: theme.id,
        name: theme.name || theme.id,
        description: theme.description || "",
        source: "builtin",
        location: "bundled"
      };
      if (matchesQuery(entry, normQuery)) items.push(entry);
    }
  }

  if (cleanSource === "all" || cleanSource === "installed") {
    for (const installed of listInstalledThemes(workspaceDir)) {
      const entry = {
        slug: installed.slug,
        id: installed.theme?.id || installed.slug,
        name: installed.theme?.name || installed.slug,
        source: installed.source || "installed",
        location: "installed",
        confidence: installed.confidence || null,
        installedPath: installed.installedPath || null
      };
      if (matchesQuery(entry, normQuery)) items.push(entry);
    }
  }

  if (cleanSource === "all" || cleanSource === "hyperframes-frame-preset") {
    try {
      const hf = await listHyperframesFramePresets({
        fetchImpl,
        cacheOptions,
        cliOptions,
        forceRefresh: Boolean(forceRefresh)
      });
      for (const preset of hf.items || []) {
        if (matchesQuery(preset, normQuery)) items.push(preset);
      }
    } catch (err) {
      warnings.push(`hyperframes-frame-preset catalog unavailable: ${err?.message || String(err)}`);
    }
  }

  if (cleanSource === "all" || cleanSource === "awesome-design-md") {
    try {
      const awesome = await listAwesomeDesignMdCatalog({
        forceRefresh: Boolean(forceRefresh),
        fetchImpl,
        cacheOptions
      });
      for (const preset of awesome.items || []) {
        if (matchesQuery(preset, normQuery)) items.push(preset);
      }
    } catch (err) {
      warnings.push(`awesome-design-md catalog unavailable: ${err?.message || String(err)}`);
    }
  }

  return {
    action: "theme_catalog",
    source: cleanSource,
    query: normQuery,
    count: items.length,
    items,
    warnings
  };
}

/**
 * Install a theme via lib/theme-importer.js and optionally apply it to the workspace v2 profile.
 * Never mutates the profile when DESIGN.md confidence is low and allowLowConfidence is false.
 */
export async function handleInstallTheme({
  store,
  cwd,
  sessionId,
  scope = "workspace",
  seriesId = null,
  videoId = null,
  source,
  slug = null,
  localFilePath = null,
  fontMode = "download",
  overrides = null,
  allowLowConfidence = false,
  strictDownload = false,
  forceRefresh = false,
  applyToProfile = true,
  fetchImpl = globalThis.fetch,
  cacheOptions = {},
  cliOptions = {},
  start = Date.now()
} = {}) {
  const normalizedScope = scope === undefined || scope === null ? "workspace" : String(scope).trim().toLowerCase();
  if (normalizedScope !== "workspace" && normalizedScope !== "series" && normalizedScope !== "video") {
    throw new TypeError(`Invalid install_theme scope "${String(scope)}". Expected "workspace", "series", or "video"`);
  }

  const installed = await installTheme({
    source,
    slug,
    localFilePath,
    workspaceDir: cwd,
    fontMode,
    overrides,
    allowLowConfidence: Boolean(allowLowConfidence),
    strictDownload: Boolean(strictDownload),
    forceRefresh: Boolean(forceRefresh),
    fetchImpl,
    cacheOptions,
    cliOptions
  });

  if (installed.needsConfirmation) {
    return {
      action: "install_theme",
      appliedToProfile: false,
      scope: normalizedScope,
      ...installed
    };
  }

  let savedProfile = null;
  let targetSeriesId = seriesId ?? null;
  let targetVideoId = videoId ?? null;
  let effectiveResult = null;
  if (applyToProfile) {
    store.ensureLibraryInitialized(cwd);
    const validatedTheme = validateThemeAxis(installed.theme, `profile.theme(${installed.slug})`);
    if (normalizedScope === "workspace") {
      const existing = store.loadProfile(cwd);
      const baseProfile = existing?.profile
        ? structuredClone(existing.profile)
        : resolveBundleProfile("creator");
      const nextProfile = validateProfile({
        ...baseProfile,
        theme: validatedTheme
      });
      savedProfile = store.saveProfile(cwd, nextProfile, {
        sourceVideos: existing?.sourceVideos || [],
        writeFiles: true
      });
      effectiveResult = { profile: savedProfile.profile, profilePath: savedProfile.profilePath, markdownPath: savedProfile.markdownPath };
    } else if (normalizedScope === "series") {
      const ptr = store.readWorkspacePointer(cwd);
      targetSeriesId = targetSeriesId ?? ptr?.activeSeriesId ?? DEFAULT_SERIES_ID;
      const rec = store.getSeries(cwd, targetSeriesId);
      const nextOverrides = setSparseOverride(rec.profileOverrides, "theme", validatedTheme, { replace: true });
      store.updateSeries(cwd, rec.id, { profileOverrides: nextOverrides });
      const resolved = store.resolveEffectiveProfile(cwd, { seriesId: rec.id, videoId: null });
      targetVideoId = null;
      effectiveResult = { profile: resolved.profile, provenance: resolved.provenance, profileOverrides: nextOverrides };
    } else {
      const ptr = store.readWorkspacePointer(cwd);
      targetVideoId = targetVideoId ?? ptr?.activeVideoId ?? DEFAULT_VIDEO_ID;
      const rec = store.getVideo(cwd, targetVideoId);
      if (targetSeriesId && targetSeriesId !== rec.seriesId) {
        throw new LibraryConflictError(
          `Video "${rec.id}" belongs to series "${rec.seriesId}", not "${targetSeriesId}"`,
          { code: "VIDEO_SERIES_MISMATCH" }
        );
      }
      targetSeriesId = rec.seriesId;
      const nextOverrides = setSparseOverride(rec.profileOverrides, "theme", validatedTheme, { replace: true });
      store.updateVideo(cwd, rec.id, { profileOverrides: nextOverrides });
      const resolved = store.resolveEffectiveProfile(cwd, { seriesId: rec.seriesId, videoId: rec.id });
      effectiveResult = { profile: resolved.profile, provenance: resolved.provenance, profileOverrides: nextOverrides };
    }
  }

  const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId: targetSeriesId, videoId: targetVideoId });
  store.recordJob({
    sessionId,
    worktree: cwd,
    ...jobScope.scopeArgs,
    tool: "vct_brand",
    engine: "theme_importer",
    status: "ok",
    outputPath: installed.installedPath || effectiveResult?.profilePath || null,
    durationMs: Date.now() - start,
    metadata: {
      action: "install_theme",
      scope: normalizedScope,
      source: installed.source,
      slug: installed.slug,
      confidence: installed.confidence,
      appliedToProfile: Boolean(effectiveResult),
      ...jobScope.metadataExtra
    }
  });

  return {
    action: "install_theme",
    scope: normalizedScope,
    seriesId: targetSeriesId,
    videoId: targetVideoId,
    appliedToProfile: Boolean(effectiveResult),
    ...(effectiveResult || {}),
    ...installed
  };
}

/**
 * Resolve a theme ID or slug against built-in presets, then workspace-installed themes.
 */
export function resolveThemePreset(workspaceDir, themeIdOrSlug) {
  if (typeof themeIdOrSlug !== "string" || !themeIdOrSlug.trim()) {
    throw new TypeError("Theme ID or slug must be a non-empty string");
  }
  const cleanId = themeIdOrSlug.trim();
  const builtin = getBuiltinTheme(cleanId);
  if (builtin) return { theme: structuredClone(builtin), source: "builtin", installed: null };

  if (workspaceDir) {
    const installed = getInstalledTheme(workspaceDir, cleanId);
    if (installed?.theme) {
      return { theme: structuredClone(installed.theme), source: installed.source || "installed", installed };
    }
  }
  return null;
}

/**
 * Resolve a theme slug from installed themes, built-in themes, or upstream catalogs (auto-installing when found).
 */
export async function resolveOrInstallThemeSlug(
  workspaceDir,
  themeSlug,
  {
    fetchImpl = globalThis.fetch,
    cacheOptions = {},
    cliOptions = {}
  } = {}
) {
  const cleanSlug = String(themeSlug || "").trim();
  if (!cleanSlug) return null;

  const localMatch = resolveThemePreset(workspaceDir, cleanSlug);
  if (localMatch) {
    return {
      slug: cleanSlug,
      source: localMatch.source,
      theme: localMatch.theme,
      installedPath: localMatch.installed?.installedPath || null,
      fontFaceCss: localMatch.installed?.fontFaceCss || "",
      needsConfirmation: false,
      warnings: localMatch.installed?.warnings || []
    };
  }

  const lookupWarnings = [];
  // Check HyperFrames frame-presets catalog, then awesome-design-md catalog
  try {
    const hf = await listHyperframesFramePresets({ fetchImpl, cacheOptions, cliOptions });
    if ((hf.items || []).some((i) => i.slug === cleanSlug)) {
      return await installTheme({
        source: "hyperframes-frame-preset",
        slug: cleanSlug,
        workspaceDir,
        fontMode: "download",
        fetchImpl,
        cacheOptions,
        cliOptions
      });
    }
  } catch (err) {
    lookupWarnings.push(`hyperframes-frame-preset lookup skipped: ${err?.message || String(err)}`);
  }

  let awesome;
  try {
    awesome = await listAwesomeDesignMdCatalog({ fetchImpl, cacheOptions });
  } catch (err) {
    lookupWarnings.push(`awesome-design-md lookup skipped: ${err?.message || String(err)}`);
    throw new Error(
      `Theme slug "${cleanSlug}" could not be resolved (${lookupWarnings.join("; ")}).`
    );
  }
  if ((awesome.items || []).some((i) => i.slug === cleanSlug)) {
    const installed = await installTheme({
      source: "awesome-design-md",
      slug: cleanSlug,
      workspaceDir,
      fontMode: "download",
      fetchImpl,
      cacheOptions,
      cliOptions
    });
    return {
      ...installed,
      warnings: [...lookupWarnings, ...(installed.warnings || [])]
    };
  }

  throw new Error(
    `Theme slug "${cleanSlug}" was not found in built-in presets, installed themes, HyperFrames frame-presets, or awesome-design-md.` +
      (lookupWarnings.length ? ` (${lookupWarnings.join("; ")})` : "")
  );
}

/**
 * Build local @font-face CSS from an installed theme record matching the active theme ID.
 */
export function resolveLocalFontFaceCss(workspaceDir, theme) {
  if (!workspaceDir || !theme) return "";
  const candidateSlug = typeof theme.id === "string" ? theme.id.trim() : "";
  if (!candidateSlug) return "";
  const installed = getInstalledTheme(workspaceDir, candidateSlug);
  if (!installed) return "";
  if (typeof installed.fontFaceCss === "string" && installed.fontFaceCss.trim()) {
    return installed.fontFaceCss;
  }
  if (installed.fontAudit) {
    return buildFontFaceCss(installed.fontAudit);
  }
  return "";
}
