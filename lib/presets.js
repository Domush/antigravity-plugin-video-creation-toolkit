import fs from "node:fs";
import path from "node:path";
import { VALID_ENGINES, readJsonObjectStrict } from "./config.js";

const DEFAULT_PRESETS_DIR = path.resolve(import.meta.dirname, "..", "presets");

export const PRESET_CATEGORIES = Object.freeze(["brand-template", "style", "shot"]);

const CATEGORY_DIRS = Object.freeze({
  "brand-template": "brand-templates",
  style: "styles",
  shot: "shots"
});

const catalogCache = new Map();

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function deepFreeze(value) {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      deepFreeze(item);
    }
    return Object.freeze(value);
  }
  for (const val of Object.values(value)) {
    deepFreeze(val);
  }
  return Object.freeze(value);
}

function assertNonEmptyString(val, field, filePath) {
  if (typeof val !== "string" || val.trim().length === 0) {
    throw new Error(`Invalid preset "${filePath}": "${field}" must be a non-empty string`);
  }
  return val.trim();
}

function assertStringArray(val, field, filePath, { minLength = 0 } = {}) {
  if (!Array.isArray(val) || val.length < minLength || val.some((x) => typeof x !== "string" || !x.trim())) {
    throw new Error(
      `Invalid preset "${filePath}": "${field}" must be an array of ${minLength > 0 ? "at least " + minLength + " " : ""}non-empty strings`
    );
  }
  return val.map((x) => x.trim());
}

function validateBrandTemplatePreset(data, filePath) {
  const id = assertNonEmptyString(data.id, "id", filePath);
  const name = assertNonEmptyString(data.name, "name", filePath);
  const aspectRatio = assertNonEmptyString(data.aspectRatio, "aspectRatio", filePath);
  const resolution = assertNonEmptyString(data.resolution, "resolution", filePath);
  if (typeof data.fps !== "number" || !Number.isFinite(data.fps) || data.fps <= 0 || data.fps > 240) {
    throw new Error(`Invalid preset "${filePath}": "fps" must be a finite number in (0, 240]`);
  }
  for (const section of ["colors", "fonts", "captions", "pacing", "sfx", "script", "voiceover"]) {
    if (!isPlainObject(data[section])) {
      throw new Error(`Invalid preset "${filePath}": "${section}" must be a plain object`);
    }
  }
  return {
    ...data,
    id,
    name,
    aspectRatio,
    resolution,
    category: "brand-template"
  };
}

function validateStylePreset(data, filePath) {
  const id = assertNonEmptyString(data.id, "id", filePath);
  const name = assertNonEmptyString(data.name, "name", filePath);
  const engine = assertNonEmptyString(data.engine, "engine", filePath).toLowerCase();
  if (!VALID_ENGINES.has(engine)) {
    throw new Error(`Invalid preset "${filePath}": unknown engine "${engine}"`);
  }
  const compatibleEngines = assertStringArray(data.compatibleEngines, "compatibleEngines", filePath, { minLength: 1 }).map(
    (e) => {
      const lower = e.toLowerCase();
      if (!VALID_ENGINES.has(lower)) {
        throw new Error(`Invalid preset "${filePath}": unknown compatibleEngine "${e}"`);
      }
      return lower;
    }
  );
  const tags = assertStringArray(data.tags, "tags", filePath, { minLength: 1 }).map((t) => t.toLowerCase());
  const summary = assertNonEmptyString(data.summary, "summary", filePath);
  if (!isPlainObject(data.tokens)) {
    throw new Error(`Invalid preset "${filePath}": "tokens" must be a plain object`);
  }
  return {
    ...data,
    id,
    name,
    category: "style",
    engine,
    compatibleEngines,
    tags,
    summary
  };
}

function validateShotPreset(data, filePath) {
  const id = assertNonEmptyString(data.id, "id", filePath);
  const name = assertNonEmptyString(data.name, "name", filePath);
  const engine = assertNonEmptyString(data.engine, "engine", filePath).toLowerCase();
  if (!VALID_ENGINES.has(engine)) {
    throw new Error(`Invalid preset "${filePath}": unknown engine "${engine}"`);
  }
  const compatibleEngines = assertStringArray(data.compatibleEngines, "compatibleEngines", filePath, { minLength: 1 }).map(
    (e) => {
      const lower = e.toLowerCase();
      if (!VALID_ENGINES.has(lower)) {
        throw new Error(`Invalid preset "${filePath}": unknown compatibleEngine "${e}"`);
      }
      return lower;
    }
  );
  const tags = assertStringArray(data.tags, "tags", filePath, { minLength: 1 }).map((t) => t.toLowerCase());
  const summary = assertNonEmptyString(data.summary, "summary", filePath);
  if (typeof data.defaultDurationSec !== "number" || !Number.isFinite(data.defaultDurationSec) || data.defaultDurationSec <= 0) {
    throw new Error(`Invalid preset "${filePath}": "defaultDurationSec" must be a positive number`);
  }
  return {
    ...data,
    id,
    name,
    category: "shot",
    engine,
    compatibleEngines,
    tags,
    summary
  };
}

function validatePresetByCategory(category, data, filePath) {
  if (category === "brand-template") return validateBrandTemplatePreset(data, filePath);
  if (category === "style") return validateStylePreset(data, filePath);
  if (category === "shot") return validateShotPreset(data, filePath);
  throw new TypeError(`Unsupported preset category "${String(category)}"`);
}

function normalizeCategory(category, { allowAll = false } = {}) {
  if (category === null || category === undefined) {
    return allowAll ? "all" : null;
  }
  if (typeof category !== "string" || !category.trim()) {
    throw new TypeError("Preset category must be a non-empty string");
  }
  const raw = category.trim().toLowerCase();
  if (allowAll && raw === "all") return "all";
  if (raw === "brand-template" || raw === "brand-templates") return "brand-template";
  if (raw === "style" || raw === "styles") return "style";
  if (raw === "shot" || raw === "shots") return "shot";
  throw new TypeError(
    `Invalid preset category "${category}". Expected one of: ${allowAll ? "all, " : ""}${PRESET_CATEGORIES.join(", ")}`
  );
}

function loadCategoryItems(rootDir, category) {
  const dirPath = path.join(rootDir, CATEGORY_DIRS[category]);
  if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
    throw new Error(`Presets directory missing for "${category}": ${dirPath}`);
  }
  const files = fs
    .readdirSync(dirPath)
    .filter((name) => name.toLowerCase().endsWith(".json"))
    .sort();
  if (files.length === 0) {
    throw new Error(`No preset JSON files found in "${dirPath}"`);
  }

  const seenIds = new Set();
  const items = [];
  for (const fileName of files) {
    const fullPath = path.join(dirPath, fileName);
    const parsed = readJsonObjectStrict(fullPath, `${category} preset`);
    const validated = validatePresetByCategory(category, parsed, fullPath);
    if (seenIds.has(validated.id)) {
      throw new Error(`Duplicate preset id "${validated.id}" in "${dirPath}"`);
    }
    seenIds.add(validated.id);
    items.push(deepFreeze(validated));
  }
  return Object.freeze(items);
}

/**
 * Load, validate, and cache all curated presets from the presets/ directory.
 */
export function loadPresetCatalog({ presetsDir = DEFAULT_PRESETS_DIR, forceReload = false } = {}) {
  const resolvedRoot = path.resolve(presetsDir || DEFAULT_PRESETS_DIR);
  if (!forceReload && catalogCache.has(resolvedRoot)) {
    return catalogCache.get(resolvedRoot);
  }

  const brandTemplates = loadCategoryItems(resolvedRoot, "brand-template");
  const styles = loadCategoryItems(resolvedRoot, "style");
  const shots = loadCategoryItems(resolvedRoot, "shot");

  const catalog = Object.freeze({
    presetsDir: resolvedRoot,
    brandTemplates,
    styles,
    shots,
    all: Object.freeze([...brandTemplates, ...styles, ...shots])
  });
  catalogCache.set(resolvedRoot, catalog);
  return catalog;
}

/**
 * List presets filtered by optional category, engine, tag, or free-text query.
 * Returns defensive cloned copies so callers cannot mutate cached presets.
 */
export function listPresets({
  category = "all",
  engine = null,
  tag = null,
  query = null,
  presetsDir = DEFAULT_PRESETS_DIR
} = {}) {
  const normCategory = normalizeCategory(category, { allowAll: true });

  let normEngine = null;
  if (engine !== null && engine !== undefined) {
    if (typeof engine !== "string") {
      throw new TypeError("listPresets engine filter must be a string");
    }
    if (engine.trim() !== "") {
      normEngine = engine.trim().toLowerCase();
      if (!VALID_ENGINES.has(normEngine)) {
        throw new TypeError(`Invalid engine filter "${engine}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`);
      }
    }
  }

  let normTag = null;
  if (tag !== null && tag !== undefined) {
    if (typeof tag !== "string") {
      throw new TypeError("listPresets tag filter must be a string");
    }
    if (tag.trim() !== "") {
      normTag = tag.trim().toLowerCase();
    }
  }

  let normQuery = null;
  if (query !== null && query !== undefined) {
    if (typeof query !== "string") {
      throw new TypeError("listPresets query filter must be a string");
    }
    if (query.trim() !== "") {
      normQuery = query.trim().toLowerCase();
    }
  }

  const catalog = loadPresetCatalog({ presetsDir });
  let items =
    normCategory === "all"
      ? catalog.all
      : normCategory === "brand-template"
        ? catalog.brandTemplates
        : normCategory === "style"
          ? catalog.styles
          : catalog.shots;

  if (normEngine) {
    items = items.filter(
      (item) =>
        item.engine === normEngine ||
        (Array.isArray(item.compatibleEngines) && item.compatibleEngines.includes(normEngine))
    );
  }
  if (normTag) {
    items = items.filter((item) => Array.isArray(item.tags) && item.tags.includes(normTag));
  }
  if (normQuery) {
    items = items.filter((item) => {
      const hay = [
        item.id,
        item.name,
        item.summary || "",
        item.sourceFamily || "",
        ...(Array.isArray(item.tags) ? item.tags : [])
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(normQuery);
    });
  }

  return items.map((item) => structuredClone(item));
}

/**
 * Retrieve a single preset by ID (optionally scoped by category), returning a defensive copy or null.
 */
export function getPreset(id, { category = null, presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  if (typeof id !== "string" || id.trim().length === 0) {
    throw new TypeError("getPreset requires a non-empty preset id string");
  }
  const targetId = id.trim();
  const normCategory = category ? normalizeCategory(category, { allowAll: false }) : null;
  const catalog = loadPresetCatalog({ presetsDir });
  const pool =
    normCategory === "brand-template"
      ? catalog.brandTemplates
      : normCategory === "style"
        ? catalog.styles
        : normCategory === "shot"
          ? catalog.shots
          : catalog.all;

  const found = pool.find((item) => item.id === targetId);
  return found ? structuredClone(found) : null;
}

/**
 * Build a frozen map of brand templates keyed by template ID for store and brand tools.
 */
export function loadBrandTemplatesMap({ presetsDir = DEFAULT_PRESETS_DIR } = {}) {
  const catalog = loadPresetCatalog({ presetsDir });
  const map = {};
  for (const tpl of catalog.brandTemplates) {
    const clean = structuredClone(tpl);
    delete clean.category;
    map[clean.id] = deepFreeze(clean);
  }
  return Object.freeze(map);
}
