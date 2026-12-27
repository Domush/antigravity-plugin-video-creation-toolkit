import { VALID_ENGINES } from "./config.js";
import {
  DEFAULT_SERIES_ID,
  DEFAULT_VIDEO_ID,
  LibraryConflictError,
  validateLibrarySlug
} from "./library-paths.js";
import { removeOverrideField, resolveSeriesChain, setSparseOverride } from "./library-schema.js";
import {
  getEditorial,
  getFormat,
  getMedium,
  listBundles,
  listEditorials,
  listFormats,
  listMediums
} from "./presets.js";
import {
  AXIS_NAMES,
  PROFILE_SCHEMA_VERSION,
  ProfileValidationError,
  resolveAxisMerge,
  validateProfile
} from "./profile-schema.js";
import { AUDIENCE_PROFILES, normalizeLanguageCode, normalizeTargetAudience } from "./script-linter.js";
import path from "node:path";
import { resolveThemePreset } from "./tools-brand-themes.js";

export const DEFAULT_CLONE_AXES = Object.freeze(["format", "theme", "editorial"]);
export const BRAND_SCOPES = Object.freeze(["workspace", "series", "video"]);

export function validateBrandScope(scope, { fallback = "workspace" } = {}) {
  const resolved = scope === undefined || scope === null ? fallback : String(scope).trim().toLowerCase();
  if (!BRAND_SCOPES.includes(resolved)) {
    throw new TypeError(`Invalid brand scope "${String(scope)}". Expected one of: ${BRAND_SCOPES.join(", ")}`);
  }
  return resolved;
}

export function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function validateActiveEngine(activeEngine) {
  if (activeEngine === null || activeEngine === undefined) return null;
  if (typeof activeEngine !== "string" || !VALID_ENGINES.has(activeEngine.trim().toLowerCase())) {
    throw new TypeError(
      `Invalid activeEngine "${String(activeEngine)}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`
    );
  }
  return activeEngine.trim().toLowerCase();
}

const CLONEABLE_AXES = Object.freeze(["format", "theme", "editorial"]);

export function validateApplyAxes(applyAxes) {
  if (applyAxes === undefined || applyAxes === null) return [...DEFAULT_CLONE_AXES];
  if (!Array.isArray(applyAxes) || applyAxes.length === 0) {
    throw new TypeError(`vct_brand clone_style applyAxes must be a non-empty array of axes (${CLONEABLE_AXES.join(", ")})`);
  }
  const seen = new Set();
  for (const axis of applyAxes) {
    if (typeof axis !== "string") {
      throw new TypeError(`Invalid applyAxes entry "${String(axis)}". Expected one of: ${CLONEABLE_AXES.join(", ")}`);
    }
    const clean = axis.trim();
    if (clean === "medium") {
      throw new TypeError(
        'Axis "medium" cannot be auto-applied by clone_style because style_probe only extracts heuristic mediumHints. Inspect styleProbe.extractedAxes.mediumHints and the contact sheet PNG(s), then set it via vct_brand(action: "set", medium: "<preset-id>").'
      );
    }
    if (!CLONEABLE_AXES.includes(clean)) {
      throw new TypeError(`Invalid applyAxes entry "${String(axis)}". Expected one of: ${CLONEABLE_AXES.join(", ")}`);
    }
    seen.add(clean);
  }
  return Array.from(seen);
}

function resolveAxisInput(axisName, value, workspaceDir) {
  if (typeof value === "string") {
    const id = value.trim();
    if (!id) throw new TypeError(`vct_brand ${axisName} preset ID must be a non-empty string`);
    if (axisName === "format") {
      const f = getFormat(id);
      if (!f) throw new Error(`Unknown format preset "${id}". Valid formats: ${listFormats().map((x) => x.id).join(", ")}`);
      return { mode: "replace", value: structuredClone(f) };
    }
    if (axisName === "theme") {
      const t = resolveThemePreset(workspaceDir, id);
      if (!t) throw new Error(`Unknown theme preset "${id}". Use vct_brand(action: "theme_catalog") or install_theme first.`);
      return { mode: "replace", value: t.theme };
    }
    if (axisName === "medium") {
      const m = getMedium(id);
      if (!m) throw new Error(`Unknown medium preset "${id}". Valid mediums: ${listMediums().map((x) => x.id).join(", ")}`);
      return { mode: "replace", value: structuredClone(m) };
    }
    if (axisName === "editorial") {
      const e = getEditorial(id);
      if (!e) throw new Error(`Unknown editorial preset "${id}". Valid editorials: ${listEditorials().map((x) => x.id).join(", ")}`);
      return { mode: "replace", value: structuredClone(e) };
    }
  }
  if (isPlainObject(value)) {
    return { mode: "merge", value };
  }
  throw new TypeError(`vct_brand ${axisName} must be a preset ID string or a plain object`);
}

/**
 * Merge axis preset selections, partial axis patches, and top-level metadata onto a base v2 profile,
 * validating the resulting profile strictly via validateProfile.
 */
export function applyAxisSelections(
  baseProfile,
  { axes, configObj, name, activeBundle, targetAudience, language, maxDurationSec, workspaceDir }
) {
  const next = structuredClone(baseProfile);
  if (configObj !== null && configObj !== undefined && !isPlainObject(configObj)) {
    throw new TypeError("vct_brand config must be a plain object");
  }
  if (configObj) {
    for (const key of Object.keys(configObj)) {
      if (key !== "name" && key !== "activeBundle" && key !== "schemaVersion" && !AXIS_NAMES.includes(key)) {
        throw new TypeError(`Unknown vct_brand config key "${key}". Expected axis objects (${AXIS_NAMES.join(", ")}), name, activeBundle, or schemaVersion.`);
      }
    }
    if (Object.hasOwn(configObj, "schemaVersion") && configObj.schemaVersion !== undefined) {
      if (configObj.schemaVersion !== PROFILE_SCHEMA_VERSION) {
        throw new ProfileValidationError(
          `vct_brand config.schemaVersion: expected ${PROFILE_SCHEMA_VERSION}, got ${String(configObj.schemaVersion)}`,
          { code: "INVALID_SCHEMA_VERSION", field: "schemaVersion" }
        );
      }
    }
  }

  for (const axisName of AXIS_NAMES) {
    const directVal = axes[axisName];
    const cfgVal = configObj?.[axisName];
    if (directVal !== undefined && directVal !== null) {
      const resolved = resolveAxisInput(axisName, directVal, workspaceDir);
      next[axisName] = resolved.mode === "replace" ? resolved.value : resolveAxisMerge(next[axisName], resolved.value, axisName);
    }
    if (cfgVal !== undefined && cfgVal !== null) {
      const resolved = resolveAxisInput(axisName, cfgVal, workspaceDir);
      next[axisName] = resolved.mode === "replace" ? resolved.value : resolveAxisMerge(next[axisName], resolved.value, axisName);
    }
  }

  const resolvedAudience = targetAudience !== undefined && targetAudience !== null
    ? normalizeTargetAudience(targetAudience, "vct_brand targetAudience")
    : null;
  const resolvedLanguage = language !== undefined && language !== null
    ? normalizeLanguageCode(language, "vct_brand language")
    : null;
  if (resolvedAudience || resolvedLanguage) {
    next.editorial = resolveAxisMerge(next.editorial, {
      script: {
        ...(resolvedAudience ? { targetAudience: resolvedAudience } : {}),
        ...(resolvedLanguage ? { language: resolvedLanguage } : {})
      }
    }, "editorial");
  }
  if (maxDurationSec !== undefined) {
    next.format = resolveAxisMerge(next.format, { maxDurationSec }, "format");
  }
  if (typeof name === "string" && name.trim()) {
    next.name = name.trim();
  } else if (typeof configObj?.name === "string" && configObj.name.trim()) {
    next.name = configObj.name.trim();
  }
  if (activeBundle !== undefined) {
    next.activeBundle = activeBundle === null ? null : String(activeBundle).trim() || null;
  } else if (configObj && Object.hasOwn(configObj, "activeBundle")) {
    next.activeBundle = configObj.activeBundle === null ? null : String(configObj.activeBundle).trim() || null;
  }

  return validateProfile(next, "profile");
}

/**
 * Convert style_probe.mjs extractedAxes / aggregate output into schema-compliant per-axis patches.
 */
export function buildClonedAxesPatch(extractedAxes, agg) {
  const formatPatch = extractedAxes?.format
    ? {
        resolution: extractedAxes.format.resolution,
        aspectRatio: extractedAxes.format.aspectRatio,
        fps: extractedAxes.format.fps,
        ...(Number.isFinite(extractedAxes.format.suggestedTargetLufs)
          ? { targetLufs: extractedAxes.format.suggestedTargetLufs }
          : {})
      }
    : {
        ...(agg.resolution ? { resolution: agg.resolution } : {}),
        ...(agg.aspectRatio ? { aspectRatio: agg.aspectRatio } : {}),
        ...(agg.fps ? { fps: agg.fps } : {})
      };

  const themePatch = {
    source: extractedAxes?.theme?.source || "reference-video",
    colors: { ...(extractedAxes?.theme?.colors || agg.colors || {}) }
  };

  const rawPacing = extractedAxes?.editorial?.pacing || {};
  const pacingPatch = {
    maxShotSeconds: Math.max(
      0.5,
      Math.min(120, Number.isFinite(rawPacing.maxShotSeconds) ? rawPacing.maxShotSeconds : Math.round((agg.avgShotSeconds || 4) * 10) / 10)
    ),
    zoomOnEmphasis: typeof rawPacing.zoomOnEmphasis === "boolean" ? rawPacing.zoomOnEmphasis : (agg.avgCutsPerMinute ?? 0) >= 12
  };
  // Only patch measured pacing fields; preserve existing/bundle SFX stem mix levels.
  const editorialPatch = {
    pacing: pacingPatch
  };

  return { format: formatPatch, theme: themePatch, editorial: editorialPatch };
}

/**
 * Resolve an opt-in medium patch from style_probe extractedAxes when `applyMedium: true`.
 */
export function resolveClonedMediumPatch(extractedAxes) {
  if (extractedAxes?.medium && isPlainObject(extractedAxes.medium)) {
    return structuredClone(extractedAxes.medium);
  }
  if (typeof extractedAxes?.medium === "string" && extractedAxes.medium.trim()) {
    const preset = getMedium(extractedAxes.medium.trim());
    if (preset) return structuredClone(preset);
  }
  const hints = extractedAxes?.mediumHints;
  if (!hints || !isPlainObject(hints)) return null;
  let presetId = "opus-kinetic-editorial";
  if (hints.cadence === "fast-kinetic") presetId = "kinetic-beat-montage";
  else if (hints.brightness === "dark") presetId = "editorial-dark-ui";
  else if (hints.brightness === "light") presetId = "print-paper-essay";
  const base = getMedium(presetId);
  if (!base) return null;
  const patch = structuredClone(base);
  if (Array.isArray(hints.tags) && hints.tags.length > 0) {
    const mergedTags = new Set([...(patch.aestheticTags || []), ...hints.tags.filter((t) => typeof t === "string" && t.trim())]);
    patch.aestheticTags = Array.from(mergedTags);
  }
  return patch;
}

function buildSingleAxisOverride(axisName, directVal, cfgVal, workspaceDir) {
  let merged = null;
  for (const val of [directVal, cfgVal]) {
    if (val === undefined || val === null) continue;
    const resolved = resolveAxisInput(axisName, val, workspaceDir);
    if (resolved.mode === "replace") {
      merged = resolved.value;
    } else {
      merged = merged ? resolveAxisMerge(merged, resolved.value, axisName) : structuredClone(resolved.value);
    }
  }
  return merged;
}

/**
 * Build sparse per-axis override patches from tool arguments (for series or video `profileOverrides`).
 */
export function buildSparseAxisPatches({
  axes = {},
  configObj = null,
  targetAudience = undefined,
  language = undefined,
  maxDurationSec = undefined,
  workspaceDir = null
} = {}) {
  if (configObj !== null && configObj !== undefined && !isPlainObject(configObj)) {
    throw new TypeError("vct_brand config must be a plain object");
  }
  if (configObj) {
    for (const key of Object.keys(configObj)) {
      if (key !== "name" && key !== "activeBundle" && key !== "schemaVersion" && !AXIS_NAMES.includes(key)) {
        throw new TypeError(`Unknown vct_brand config key "${key}". Expected axis objects (${AXIS_NAMES.join(", ")}), name, activeBundle, or schemaVersion.`);
      }
    }
  }

  const patches = {};
  for (const axisName of AXIS_NAMES) {
    const patch = buildSingleAxisOverride(axisName, axes[axisName], configObj?.[axisName], workspaceDir);
    if (patch && Object.keys(patch).length > 0) {
      patches[axisName] = patch;
    }
  }

  const resolvedAudience = targetAudience !== undefined && targetAudience !== null
    ? normalizeTargetAudience(targetAudience, "vct_brand targetAudience")
    : null;
  const resolvedLanguage = language !== undefined && language !== null
    ? normalizeLanguageCode(language, "vct_brand language")
    : null;
  if (resolvedAudience || resolvedLanguage) {
    const scriptPatch = {
      ...(resolvedAudience ? { targetAudience: resolvedAudience } : {}),
      ...(resolvedLanguage ? { language: resolvedLanguage } : {})
    };
    patches.editorial = patches.editorial
      ? resolveAxisMerge(patches.editorial, { script: scriptPatch }, "editorial")
      : { script: scriptPatch };
  }
  if (maxDurationSec !== undefined) {
    patches.format = patches.format
      ? resolveAxisMerge(patches.format, { maxDurationSec }, "format")
      : { maxDurationSec };
  }
  return patches;
}

/**
 * Resolve the ordered `[rootParent, ..., seriesId]` ID chain for learned-rule inheritance.
 */
export function resolveSeriesChainIds(roStore, cwd, seriesId) {
  if (!seriesId) return null;
  const allSeries = roStore.listSeries(cwd, { includeArchived: true });
  const seriesMap = new Map(allSeries.map((s) => [s.id, s]));
  return seriesMap.has(seriesId) ? resolveSeriesChain(seriesMap, seriesId).map((s) => s.id) : [seriesId];
}

/**
 * Resolve a read-only `vct_brand(action: "get")` response with scope and provenance metadata.
 */
export function resolveBrandGet(roStore, cwd, { scope, seriesId, videoId } = {}) {
  const project = roStore.getProject(cwd);
  const pointer = roStore.readWorkspacePointer(cwd);
  const targetScope = scope !== undefined && scope !== null
    ? validateBrandScope(scope, { fallback: "workspace" })
    : videoId ? "video" : seriesId ? "series" : pointer ? "video" : "workspace";
  let effectiveVideoId = videoId ?? null;
  let resolvedSeriesId = targetScope === "workspace" ? null : (seriesId ?? pointer?.activeSeriesId ?? DEFAULT_SERIES_ID);
  if (targetScope === "video" && !effectiveVideoId) {
    const activeVidId = pointer?.activeVideoId ?? DEFAULT_VIDEO_ID;
    let activeVid = null;
    try {
      activeVid = roStore.getVideo(cwd, activeVidId);
    } catch (err) {
      if (err?.code !== "VIDEO_NOT_FOUND") throw err;
    }
    if (seriesId && (!activeVid || activeVid.seriesId !== seriesId)) {
      throw new LibraryConflictError(
        `vct_brand scope="video" with seriesId="${seriesId}" requires an explicit videoId` +
          (activeVid ? ` (active video "${activeVid.id}" belongs to series "${activeVid.seriesId}")` : ""),
        { code: "VIDEO_SERIES_MISMATCH" }
      );
    }
    if (activeVid) {
      effectiveVideoId = activeVid.id;
      resolvedSeriesId = activeVid.seriesId;
    }
  }
  const baseEntry = roStore.loadProfile(cwd);
  let effective = null;
  if (targetScope !== "workspace" && baseEntry?.profile && (pointer || seriesId || effectiveVideoId)) {
    effective = roStore.resolveEffectiveProfile(cwd, {
      seriesId: targetScope === "series" ? resolvedSeriesId : seriesId ?? null,
      videoId: targetScope === "video" ? effectiveVideoId : null
    });
  }
  const rulesSeriesId = effective?.series?.id ?? resolvedSeriesId;
  const rules = roStore.listLearnedRules({
    scope: "all",
    worktree: cwd,
    ...(rulesSeriesId ? { seriesId: rulesSeriesId, seriesChain: resolveSeriesChainIds(roStore, cwd, rulesSeriesId) } : {}),
    limit: 50
  });
  const outSeriesId = effective?.series?.id ?? (targetScope === "series" ? resolvedSeriesId : null);
  const outVideoId = effective?.video?.id ?? (targetScope === "video" ? effectiveVideoId : null);
  return {
    action: "get",
    worktree: path.resolve(cwd),
    scope: targetScope,
    seriesId: outSeriesId,
    videoId: outVideoId,
    configured: Boolean(baseEntry),
    profile: effective?.profile || baseEntry?.profile || null,
    provenance: effective?.provenance || null,
    seriesOverrides: effective?.series?.profileOverrides || null,
    videoOverrides: effective?.video?.profileOverrides || null,
    activeBundle: baseEntry?.activeBundle || baseEntry?.profile?.activeBundle || null,
    profilePath: baseEntry?.profilePath || null,
    markdownPath: baseEntry?.markdownPath || null,
    source: baseEntry?.source || null,
    updatedAt: baseEntry?.updatedAt || null,
    project,
    learnedRulesCount: rules.length,
    bundlesAvailable: listBundles().map((b) => b.id),
    audiencesAvailable: Object.values(AUDIENCE_PROFILES)
  };
}

/**
 * Apply sparse axis patches or remove a field/axis override on a series or video record.
 */
export function applyScopedBrandSet({ store, cwd, scope, seriesId, videoId, resetAxis, resetField, patches }) {
  store.ensureLibraryInitialized(cwd);
  const ptr = store.readWorkspacePointer(cwd);
  const hasReset = resetAxis !== undefined && resetAxis !== null;
  const hasResetField = resetField !== undefined && resetField !== null;
  if (hasResetField && !hasReset) {
    throw new TypeError("vct_brand resetField requires resetAxis");
  }
  if (hasReset && !AXIS_NAMES.includes(String(resetAxis))) {
    throw new TypeError(`Invalid resetAxis "${String(resetAxis)}". Expected one of: ${AXIS_NAMES.join(", ")}`);
  }
  if (hasReset && Object.keys(patches).length > 0) {
    throw new TypeError(
      `vct_brand action='set' (scope='${scope}') cannot combine resetAxis/resetField with axis patches (${Object.keys(patches).join(", ")})`
    );
  }
  if (!hasReset && Object.keys(patches).length === 0) {
    throw new TypeError(`vct_brand action='set' (scope='${scope}') requires at least one axis patch or resetAxis/resetField`);
  }
  const mutateOverrides = (existingOverrides) => {
    if (hasReset) return removeOverrideField(existingOverrides, String(resetAxis), resetField ?? null);
    let next = existingOverrides || {};
    for (const [axisName, patch] of Object.entries(patches)) {
      next = setSparseOverride(next, axisName, patch);
    }
    return next;
  };
  if (scope === "series") {
    const targetSeriesId = validateLibrarySlug(seriesId ?? ptr?.activeSeriesId ?? DEFAULT_SERIES_ID, "seriesId");
    const rec = store.getSeries(cwd, targetSeriesId);
    const nextOverrides = mutateOverrides(rec.profileOverrides);
    const updated = store.updateSeries(cwd, rec.id, { profileOverrides: nextOverrides });
    const resolved = store.resolveEffectiveProfile(cwd, { seriesId: rec.id, videoId: null });
    return { scope: "series", seriesId: rec.id, videoId: null, series: updated, profileOverrides: updated.profileOverrides, profile: resolved.profile, provenance: resolved.provenance };
  }
  const targetVideoId = validateLibrarySlug(videoId ?? ptr?.activeVideoId ?? DEFAULT_VIDEO_ID, "videoId");
  const rec = store.getVideo(cwd, targetVideoId);
  if (seriesId && seriesId !== rec.seriesId) {
    throw new LibraryConflictError(`Video "${rec.id}" belongs to series "${rec.seriesId}", not "${seriesId}"`, { code: "VIDEO_SERIES_MISMATCH" });
  }
  const nextOverrides = mutateOverrides(rec.profileOverrides);
  const updated = store.updateVideo(cwd, rec.id, { profileOverrides: nextOverrides });
  const resolved = store.resolveEffectiveProfile(cwd, { seriesId: rec.seriesId, videoId: rec.id });
  return { scope: "video", seriesId: rec.seriesId, videoId: rec.id, video: updated, profileOverrides: updated.profileOverrides, profile: resolved.profile, provenance: resolved.provenance };
}
