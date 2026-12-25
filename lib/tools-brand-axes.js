import { VALID_ENGINES } from "./config.js";
import {
  getEditorial,
  getFormat,
  getMedium,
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
import { normalizeLanguageCode, normalizeTargetAudience } from "./script-linter.js";
import { resolveThemePreset } from "./tools-brand-themes.js";

export const DEFAULT_CLONE_AXES = Object.freeze(["format", "theme", "editorial"]);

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
