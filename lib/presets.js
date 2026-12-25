import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { VALID_ENGINES, readJsonObjectStrict } from "./config.js";
import {
  AXIS_NAMES,
  MEDIUM_RUNTIMES,
  PROFILE_SCHEMA_VERSION,
  ProfileValidationError,
  isUnsafeKey,
  assertNoUnsafeKeys,
  isPlainObject,
  resolveAxisMerge,
  validateBundlePointer,
  validateEditorialAxis,
  validateFormatAxis,
  validateMediumAxis,
  validateProfile,
  validateThemeAxis
} from "./profile-schema.js";

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PRESETS_DIR = path.resolve(MODULE_DIR, "..", "presets");

const SHOT_ALLOWED_KEYS = new Set([
  "id", "name", "category", "sourceFamily", "engine", "compatibleEngines", "compatibleMediums",
  "tags", "defaultDurationSec", "aspectRatios", "summary", "parameters", "inputs", "notes"
]);
const BUNDLE_OVERRIDE_KEYS = new Set(["name", "activeBundle", ...AXIS_NAMES]);
const PRESET_DIRS = Object.freeze({
  formats: "formats", themes: "themes", mediums: "mediums", editorial: "editorial", bundles: "bundles", shots: "shots"
});

const catalogCache = new Map();

const failPreset = (message, opts) => {
  throw new ProfileValidationError(message, opts);
};

function deepFreeze(value) {
  if (value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) {
    for (const item of value) deepFreeze(item);
    return Object.freeze(value);
  }
  for (const val of Object.values(value)) deepFreeze(val);
  return Object.freeze(value);
}

function assertNonEmptyString(val, field, filePath) {
  if (typeof val !== "string" || val.trim().length === 0) {
    failPreset(`Invalid preset "${filePath}": "${field}" must be a non-empty string`, { code: "INVALID_FIELD", field });
  }
  return val.trim();
}

function assertStringArray(val, field, filePath, { minLength = 0, lowercase = false } = {}) {
  if (!Array.isArray(val) || val.length < minLength || val.some((x) => typeof x !== "string" || !x.trim())) {
    failPreset(`Invalid preset "${filePath}": "${field}" must be an array of non-empty strings`, { code: "INVALID_FIELD", field });
  }
  return val.map((x) => (lowercase ? x.trim().toLowerCase() : x.trim()));
}

function validateShotPreset(data, filePath) {
  for (const key of Object.keys(data)) {
    if (isUnsafeKey(key)) failPreset(`Invalid shot "${filePath}": disallowed prototype key "${key}"`, { code: "UNSAFE_KEY", field: key });
    if (!SHOT_ALLOWED_KEYS.has(key)) failPreset(`Invalid shot "${filePath}": unexpected key "${key}"`, { code: "UNKNOWN_KEY", field: key });
  }
  const id = assertNonEmptyString(data.id, "id", filePath);
  const name = assertNonEmptyString(data.name, "name", filePath);
  const engine = assertNonEmptyString(data.engine, "engine", filePath).toLowerCase();
  if (!VALID_ENGINES.has(engine)) failPreset(`Invalid shot "${filePath}": unknown engine "${engine}"`, { code: "INVALID_ENUM", field: "engine" });
  const compatibleEngines = assertStringArray(data.compatibleEngines, "compatibleEngines", filePath, { minLength: 1, lowercase: true });
  for (const eng of compatibleEngines) {
    if (!VALID_ENGINES.has(eng)) {
      failPreset(`Invalid shot "${filePath}": unknown compatibleEngine "${eng}"`, {
        code: "INVALID_ENUM",
        field: "compatibleEngines"
      });
    }
  }
  if (!compatibleEngines.includes(engine)) {
    failPreset(`Invalid shot "${filePath}": compatibleEngines must include primary engine "${engine}"`, {
      code: "INCONSISTENT_ENGINE",
      field: "compatibleEngines"
    });
  }
  const tags = assertStringArray(data.tags, "tags", filePath, { minLength: 1, lowercase: true });
  const summary = assertNonEmptyString(data.summary, "summary", filePath);
  if (typeof data.defaultDurationSec !== "number" || !Number.isFinite(data.defaultDurationSec) || data.defaultDurationSec <= 0) {
    failPreset(`Invalid shot "${filePath}": "defaultDurationSec" must be a positive number`, { code: "INVALID_RANGE", field: "defaultDurationSec" });
  }
  const shot = { id, name, category: "shot", engine, compatibleEngines, tags, defaultDurationSec: data.defaultDurationSec, summary };
  if (data.sourceFamily !== undefined) shot.sourceFamily = assertNonEmptyString(data.sourceFamily, "sourceFamily", filePath);
  if (data.aspectRatios !== undefined) shot.aspectRatios = assertStringArray(data.aspectRatios, "aspectRatios", filePath, { minLength: 1 });
  if (data.inputs !== undefined) shot.inputs = assertStringArray(data.inputs, "inputs", filePath);
  if (data.notes !== undefined) shot.notes = assertNonEmptyString(data.notes, "notes", filePath);
  if (data.parameters !== undefined) {
    if (!isPlainObject(data.parameters)) {
      failPreset(`Invalid shot "${filePath}": "parameters" must be a plain object`, {
        code: "INVALID_TYPE",
        field: "parameters"
      });
    }
    assertNoUnsafeKeys(data.parameters, `${filePath}.parameters`, null);
    shot.parameters = structuredClone(data.parameters);
  }
  if (data.compatibleMediums !== undefined) {
    shot.compatibleMediums = assertStringArray(data.compatibleMediums, "compatibleMediums", filePath);
  }
  return shot;
}

function loadValidatedDir(rootDir, key, validator) {
  const dirPath = path.join(rootDir, PRESET_DIRS[key]);
  let dirStat;
  try {
    dirStat = fs.statSync(dirPath);
  } catch (err) {
    if (err?.code === "ENOENT" || err?.code === "ENOTDIR") {
      throw new Error(`Presets directory missing for "${key}": ${dirPath}`);
    }
    throw err;
  }
  if (!dirStat.isDirectory()) {
    throw new Error(`Presets directory missing for "${key}": ${dirPath}`);
  }
  const files = fs.readdirSync(dirPath).filter((name) => name.toLowerCase().endsWith(".json")).sort();
  if (files.length === 0) throw new Error(`No preset JSON files found in "${dirPath}"`);

  const seenIds = new Set();
  const items = [];
  for (const fileName of files) {
    const fullPath = path.join(dirPath, fileName);
    const parsed = readJsonObjectStrict(fullPath, `${key} preset`);
    const validated = validator(parsed, fullPath);
    if (!validated.id) failPreset(`Invalid preset "${fullPath}": missing required "id"`, { code: "INVALID_FIELD", field: "id" });
    const baseName = fileName.replace(/\.json$/i, "");
    if (baseName !== validated.id) {
      failPreset(`Invalid preset "${fullPath}": filename "${baseName}" does not match id "${validated.id}"`, { code: "FILENAME_ID_MISMATCH", field: "id" });
    }
    if (seenIds.has(validated.id)) failPreset(`Duplicate preset id "${validated.id}" in "${dirPath}"`, { code: "DUPLICATE_ID", field: "id" });
    seenIds.add(validated.id);
    items.push(deepFreeze(validated));
  }
  return Object.freeze(items);
}

function indexById(items) {
  const map = new Map();
  for (const item of items) map.set(item.id, item);
  return map;
}

function validateMediumFallbacks(mediums, mediumsById) {
  for (const medium of mediums) {
    if (medium.fallbackMediumId && !mediumsById.has(medium.fallbackMediumId)) {
      failPreset(`Medium "${medium.id}" references unknown fallbackMediumId "${medium.fallbackMediumId}"`, {
        code: "UNKNOWN_FALLBACK_MEDIUM", axis: "medium", field: "fallbackMediumId"
      });
    }
  }
  const visited = new Set();
  for (const medium of mediums) {
    if (visited.has(medium.id)) continue;
    const chain = new Set();
    let current = medium;
    while (current && current.fallbackMediumId) {
      if (chain.has(current.id)) {
        failPreset(`Medium fallback cycle detected involving "${current.id}"`, {
          code: "FALLBACK_CYCLE", axis: "medium", field: "fallbackMediumId"
        });
      }
      chain.add(current.id);
      visited.add(current.id);
      current = mediumsById.get(current.fallbackMediumId);
    }
    visited.add(medium.id);
  }
}

function loadCatalog(presetsDir = DEFAULT_PRESETS_DIR) {
  const resolvedRoot = path.resolve(presetsDir || DEFAULT_PRESETS_DIR);
  if (catalogCache.has(resolvedRoot)) return catalogCache.get(resolvedRoot);

  const formats = loadValidatedDir(resolvedRoot, "formats", (d, p) => validateFormatAxis(d, p));
  const themes = loadValidatedDir(resolvedRoot, "themes", (d, p) => validateThemeAxis(d, p));
  const mediums = loadValidatedDir(resolvedRoot, "mediums", (d, p) => validateMediumAxis(d, p));
  const editorials = loadValidatedDir(resolvedRoot, "editorial", (d, p) => validateEditorialAxis(d, p));
  const bundles = loadValidatedDir(resolvedRoot, "bundles", (d, p) => validateBundlePointer(d, p));
  const shots = loadValidatedDir(resolvedRoot, "shots", validateShotPreset);

  const byId = Object.freeze({
    formats: indexById(formats),
    themes: indexById(themes),
    mediums: indexById(mediums),
    editorials: indexById(editorials),
    bundles: indexById(bundles),
    shots: indexById(shots)
  });

  validateMediumFallbacks(mediums, byId.mediums);

  const axisMaps = {
    format: byId.formats,
    theme: byId.themes,
    medium: byId.mediums,
    editorial: byId.editorials
  };
  for (const bundle of bundles) {
    for (const axis of AXIS_NAMES) {
      if (!axisMaps[axis].has(bundle[axis])) {
        failPreset(`Bundle "${bundle.id}" references unknown ${axis} "${bundle[axis]}"`, {
          code: "UNKNOWN_PRESET", axis, field: axis
        });
      }
    }
  }

  const catalog = Object.freeze({ presetsDir: resolvedRoot, formats, themes, mediums, editorials, bundles, shots, byId });
  catalogCache.set(resolvedRoot, catalog);
  return catalog;
}

function normalizeId(id, fnName) {
  if (typeof id !== "string" || id.trim().length === 0) {
    throw new TypeError(`${fnName} requires a non-empty preset id string`);
  }
  return id.trim();
}

function normalizeOptionalFilter(value, fieldName, fnName) {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") throw new TypeError(`${fnName} ${fieldName} filter must be a string`);
  const trimmed = value.trim().toLowerCase();
  return trimmed.length > 0 ? trimmed : null;
}

export function clearPresetCache() {
  catalogCache.clear();
}

export function listFormats({ presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  return loadCatalog(presetsDir).formats.map((item) => structuredClone(item));
}

export function getFormat(id, { presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  const found = loadCatalog(presetsDir).byId.formats.get(normalizeId(id, "getFormat"));
  return found ? structuredClone(found) : null;
}

export function listBuiltinThemes({ presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  return loadCatalog(presetsDir).themes.map((item) => structuredClone(item));
}

export function getBuiltinTheme(id, { presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  const found = loadCatalog(presetsDir).byId.themes.get(normalizeId(id, "getBuiltinTheme"));
  return found ? structuredClone(found) : null;
}

export function listMediums({ engine = null, runtime = null, tag = null, query = null, presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  const normEngine = normalizeOptionalFilter(engine, "engine", "listMediums");
  if (normEngine && !VALID_ENGINES.has(normEngine)) {
    throw new TypeError(`Invalid engine filter "${engine}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`);
  }
  const normRuntime = normalizeOptionalFilter(runtime, "runtime", "listMediums");
  if (normRuntime && !MEDIUM_RUNTIMES.includes(normRuntime)) {
    throw new TypeError(`Invalid runtime filter "${runtime}". Expected one of: ${MEDIUM_RUNTIMES.join(", ")}`);
  }
  const normTag = normalizeOptionalFilter(tag, "tag", "listMediums");
  const normQuery = normalizeOptionalFilter(query, "query", "listMediums");

  let items = loadCatalog(presetsDir).mediums;
  if (normEngine) items = items.filter((item) => item.engine === normEngine || item.compatibleEngines.includes(normEngine));
  if (normRuntime) items = items.filter((item) => item.runtime === normRuntime);
  if (normTag) items = items.filter((item) => item.aestheticTags.includes(normTag));
  if (normQuery) {
    items = items.filter((item) =>
      [item.id, item.name || "", item.description || "", item.runtime, item.sourceFamily || "", ...item.aestheticTags]
        .join(" ").toLowerCase().includes(normQuery)
    );
  }
  return items.map((item) => structuredClone(item));
}

export function getMedium(id, { presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  const found = loadCatalog(presetsDir).byId.mediums.get(normalizeId(id, "getMedium"));
  return found ? structuredClone(found) : null;
}

export function listEditorials({ audience = null, tag = null, query = null, presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  const normAudience = normalizeOptionalFilter(audience, "audience", "listEditorials");
  const normTag = normalizeOptionalFilter(tag, "tag", "listEditorials");
  const normQuery = normalizeOptionalFilter(query, "query", "listEditorials");

  let items = loadCatalog(presetsDir).editorials;
  if (normAudience) items = items.filter((item) => item.script.targetAudience.toLowerCase() === normAudience);
  if (normTag) {
    items = items.filter((item) =>
      item.script.tone.toLowerCase().includes(normTag) ||
      item.script.style.toLowerCase().includes(normTag) ||
      item.sfx.pack.toLowerCase().includes(normTag)
    );
  }
  if (normQuery) {
    items = items.filter((item) =>
      [item.id, item.name || "", item.description || "", item.script.targetAudience, item.script.tone, item.script.style, item.voiceover.voiceName]
        .join(" ").toLowerCase().includes(normQuery)
    );
  }
  return items.map((item) => structuredClone(item));
}

export function getEditorial(id, { presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  const found = loadCatalog(presetsDir).byId.editorials.get(normalizeId(id, "getEditorial"));
  return found ? structuredClone(found) : null;
}

export function listBundles({ presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  return loadCatalog(presetsDir).bundles.map((item) => structuredClone(item));
}

export function getBundle(id, { presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  const found = loadCatalog(presetsDir).byId.bundles.get(normalizeId(id, "getBundle"));
  return found ? structuredClone(found) : null;
}

export function resolveBundleProfile(bundleId, overrides = {}, { presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  const id = normalizeId(bundleId, "resolveBundleProfile");
  if (!isPlainObject(overrides)) failPreset("resolveBundleProfile overrides must be a plain object", { code: "INVALID_TYPE", field: "overrides" });
  for (const key of Object.keys(overrides)) {
    if (isUnsafeKey(key)) failPreset(`resolveBundleProfile overrides: disallowed prototype key "${key}"`, { code: "UNSAFE_KEY", field: key });
    if (!BUNDLE_OVERRIDE_KEYS.has(key)) failPreset(`resolveBundleProfile overrides: unknown key "${key}"`, { code: "UNKNOWN_OVERRIDE_KEY", field: key });
  }
  if (overrides.name !== undefined && (typeof overrides.name !== "string" || overrides.name.trim().length === 0)) {
    failPreset("resolveBundleProfile overrides.name must be a non-empty string", { code: "INVALID_FIELD", field: "name" });
  }
  if (
    overrides.activeBundle !== undefined &&
    overrides.activeBundle !== null &&
    (typeof overrides.activeBundle !== "string" || overrides.activeBundle.trim().length === 0)
  ) {
    failPreset("resolveBundleProfile overrides.activeBundle must be a non-empty string or null", { code: "INVALID_FIELD", field: "activeBundle" });
  }
  const catalog = loadCatalog(presetsDir);
  const bundle = catalog.byId.bundles.get(id);
  if (!bundle) failPreset(`Unknown bundle "${id}"`, { code: "UNKNOWN_BUNDLE", field: "bundleId" });

  const axisMaps = { format: catalog.byId.formats, theme: catalog.byId.themes, medium: catalog.byId.mediums, editorial: catalog.byId.editorials };
  const resolvedAxes = {};
  for (const axis of AXIS_NAMES) {
    const basePreset = axisMaps[axis].get(bundle[axis]);
    const override = overrides[axis];
    if (override === undefined) {
      resolvedAxes[axis] = structuredClone(basePreset);
    } else if (typeof override === "string") {
      const targetId = override.trim();
      const target = axisMaps[axis].get(targetId);
      if (!target) failPreset(`Unknown ${axis} preset "${targetId}"`, { code: "UNKNOWN_PRESET", axis, field: axis });
      resolvedAxes[axis] = structuredClone(target);
    } else if (isPlainObject(override)) {
      resolvedAxes[axis] = resolveAxisMerge(basePreset, override, axis);
    } else {
      failPreset(`Invalid ${axis} override: expected preset ID string or plain object`, { code: "INVALID_OVERRIDE", axis, field: axis });
    }
  }

  return validateProfile({
    schemaVersion: PROFILE_SCHEMA_VERSION,
    name: overrides.name !== undefined ? overrides.name.trim() : bundle.name,
    activeBundle: overrides.activeBundle !== undefined ? (overrides.activeBundle === null ? null : overrides.activeBundle.trim()) : bundle.id,
    ...resolvedAxes
  }, `bundle:${id}`);
}

export function listShots({ engine = null, medium = null, tag = null, query = null, presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  const normEngine = normalizeOptionalFilter(engine, "engine", "listShots");
  if (normEngine && !VALID_ENGINES.has(normEngine)) {
    throw new TypeError(`Invalid engine filter "${engine}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`);
  }
  const normMedium = normalizeOptionalFilter(medium, "medium", "listShots");
  const normTag = normalizeOptionalFilter(tag, "tag", "listShots");
  const normQuery = normalizeOptionalFilter(query, "query", "listShots");

  const catalog = loadCatalog(presetsDir);
  const mediumPreset = normMedium ? catalog.mediums.find((item) => item.id.toLowerCase() === normMedium) || null : null;
  let items = catalog.shots;
  if (normEngine) items = items.filter((item) => item.engine === normEngine || item.compatibleEngines.includes(normEngine));
  if (normMedium) {
    items = items.filter((item) =>
      (Array.isArray(item.compatibleMediums) && item.compatibleMediums.map((m) => m.toLowerCase()).includes(normMedium)) ||
      Boolean(mediumPreset && Array.isArray(mediumPreset.compatibleShots) && mediumPreset.compatibleShots.includes(item.id))
    );
  }
  if (normTag) items = items.filter((item) => item.tags.includes(normTag));
  if (normQuery) {
    items = items.filter((item) => [item.id, item.name, item.summary, item.sourceFamily || "", ...item.tags].join(" ").toLowerCase().includes(normQuery));
  }
  return items.map((item) => structuredClone(item));
}

export function getShot(id, { presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  const found = loadCatalog(presetsDir).byId.shots.get(normalizeId(id, "getShot"));
  return found ? structuredClone(found) : null;
}
