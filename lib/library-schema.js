import path from "node:path";
import { VALID_ENGINES } from "./config.js";
import {
  LibraryConflictError, LibraryNotFoundError, LibraryValidationError,
  WORKSPACE_SCHEMA_VERSION, validateLibrarySlug
} from "./library-paths.js";
import {
  AXIS_NAMES, AXIS_OWNED_KEYS, PROFILE_SCHEMA_VERSION, ProfileValidationError, isUnsafeKey,
  assertNoUnsafeKeys, isPlainObject, resolveAxisMerge,
  validateEditorialAxis, validateFormatAxis, validateMediumAxis, validateProfile, validateThemeAxis
} from "./profile-schema.js";

export { LibraryConflictError, LibraryNotFoundError, LibraryValidationError, WORKSPACE_SCHEMA_VERSION };
export const SERIES_STATUSES = Object.freeze(["active", "archived"]);
export const VIDEO_STATUSES = Object.freeze([
  "draft", "scripting", "voicing", "storyboarding", "rendering", "review", "published", "archived"
]);
export const MEDIA_REVIEW_MODES = Object.freeze(["advisory", "required"]);

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/;
const AXIS_METADATA_KEYS = new Set(["id", "name", "description"]);
const WORKSPACE_KEYS = new Set(["schemaVersion", "activeSeriesId", "activeVideoId", "updatedAt"]);
const SERIES_KEYS = new Set([
  "schemaVersion", "id", "name", "description", "extends",
  "status", "profileOverrides", "createdAt", "updatedAt"
]);
const VIDEO_KEYS = new Set([
  "schemaVersion", "id", "seriesId", "title", "status", "mediaReviewMode",
  "sourceVideoId", "sourceMediaRefs", "profileOverrides", "createdAt", "updatedAt"
]);
const MEDIA_REF_KEYS = new Set(["role", "path", "sourceVideoId"]);
const AXIS_OWNER_MAP = new Map(AXIS_NAMES.flatMap((axis) => AXIS_OWNED_KEYS[axis].map((k) => [k, axis])));
const AXIS_VALIDATORS = Object.freeze({
  format: validateFormatAxis, theme: validateThemeAxis, medium: validateMediumAxis, editorial: validateEditorialAxis
});

const NEUTRAL_PROFILE_BASE = Object.freeze({
  schemaVersion: PROFILE_SCHEMA_VERSION,
  name: "neutral-validation-base",
  activeBundle: null,
  format: {
    aspectRatio: "16:9", resolution: "1920x1080", fps: 30, maxDurationSec: null,
    safeZones: { top: 0, right: 0, bottom: 0, left: 0 }, targetLufs: -14
  },
  theme: {
    source: "custom",
    colors: { background: "#000000", surface: "#111111", primary: "#ffffff", accent: "#38bdf8", text: "#ffffff" },
    fonts: { heading: "sans-serif", body: "sans-serif", mono: "monospace" },
    captions: { style: "none", highlightColor: "#38bdf8", position: "bottom-center", maxWordsPerLine: 6 },
    borders: { radius: "0px", width: "1px", style: "solid" },
    surfaces: { elevation: "none", backdrop: "none", grainOpacity: 0 },
    fontAudit: null
  },
  medium: {
    engine: "hyperframes", compatibleEngines: ["ffmpeg", "hyperframes", "blender"], runtime: "gsap-dom",
    runtimeRequirements: [], fallbackMediumId: null, aestheticTags: ["neutral"],
    motionGrammar: { easing: "cubic-bezier(0.22, 1, 0.36, 1)", cadence: "steady", cameraStyle: "static", transitions: [], textures: [] }
  },
  editorial: {
    script: {
      language: "en", targetAudience: "general", tone: "neutral", style: "informative",
      detailLevel: "balanced", targetWpm: 150, hookStyle: "direct", instructions: "Clear natural spoken prose.", forbiddenPhrases: []
    },
    voiceover: {
      quantization: "auto", backend: "auto", voiceName: "default", referenceAudio: null,
      referenceText: null, speed: 1.0, pauseBetweenSegmentsMs: 250, autoTranscribe: false
    },
    pacing: { maxShotSeconds: 6, cutOnSilenceMs: 450, zoomOnEmphasis: false },
    sfx: { pack: "none", ambienceDb: -24, transitionDb: -12, accentDb: -10, bgmDuckDb: -14 }
  }
});

function wrapProfileError(err, fallbackField) {
  if (err instanceof ProfileValidationError) {
    throw new LibraryValidationError(err.message, {
      code: err.code || "INVALID_OVERRIDE",
      field: err.field ? `${fallbackField}.${err.field}` : fallbackField,
      cause: err
    });
  }
  throw err;
}

function assertSafePlainObject(value, context) {
  if (!isPlainObject(value)) {
    throw new LibraryValidationError(`${context}: expected a plain object`, { code: "INVALID_TYPE", field: context });
  }
  try {
    assertNoUnsafeKeys(value, context, null);
  } catch (err) {
    throw new LibraryValidationError(err.message, { code: err.code || "UNSAFE_KEY", field: err.field || context, cause: err });
  }
}

function assertAllowedKeys(obj, allowed, context) {
  for (const key of Object.keys(obj)) {
    if (isUnsafeKey(key)) {
      throw new LibraryValidationError(`${context}: disallowed prototype key "${key}"`, { code: "UNSAFE_KEY", field: key });
    }
    if (!allowed.has(key)) {
      throw new LibraryValidationError(`${context}: unexpected key "${key}"`, { code: "UNKNOWN_KEY", field: key });
    }
  }
}

function assertSchemaVersion(obj, context) {
  if (obj.schemaVersion !== WORKSPACE_SCHEMA_VERSION) {
    throw new LibraryValidationError(
      `${context}.schemaVersion: expected ${WORKSPACE_SCHEMA_VERSION}, got ${String(obj.schemaVersion)}`,
      { code: "INVALID_SCHEMA_VERSION", field: "schemaVersion" }
    );
  }
}

function assertTextField(value, field, { allowEmpty = false } = {}) {
  if (typeof value !== "string" || CONTROL_CHAR_RE.test(value)) {
    throw new LibraryValidationError(`${field}: must be a string without control characters`, { code: "INVALID_FIELD", field });
  }
  const trimmed = value.trim();
  if (!allowEmpty && !trimmed) {
    throw new LibraryValidationError(`${field}: must be a non-empty string`, { code: "INVALID_FIELD", field });
  }
  return trimmed;
}

function assertSafeRelativeMediaPath(rawPath, field) {
  const clean = assertTextField(rawPath, field);
  if (path.isAbsolute(clean) || WINDOWS_DRIVE_RE.test(clean) || clean.startsWith("/") || clean.startsWith("\\")) {
    throw new LibraryValidationError(`${field}: must be a workspace-relative path`, { code: "UNSAFE_PATH", field });
  }
  const segments = clean.split(/[\\/]+/);
  if (segments.some((seg) => seg === "..")) {
    throw new LibraryValidationError(`${field}: parent directory traversal ("..") is not allowed`, { code: "UNSAFE_PATH", field });
  }
  return segments.filter((seg) => seg.length > 0 && seg !== ".").join("/");
}

function stripUndefinedDeep(value) {
  if (Array.isArray(value)) return value.map(stripUndefinedDeep);
  if (!isPlainObject(value)) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (v !== undefined) out[k] = stripUndefinedDeep(v);
  }
  return out;
}

function stripEmptyPlainObjectsDeep(value) {
  if (Array.isArray(value)) return value.map(stripEmptyPlainObjectsDeep);
  if (!isPlainObject(value)) return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (v === undefined) continue;
    const cleaned = stripEmptyPlainObjectsDeep(v);
    if (isPlainObject(cleaned) && Object.keys(cleaned).length === 0) continue;
    out[k] = cleaned;
  }
  return out;
}

/**
 * Validate sparse 4-axis `profileOverrides` without cross-axis overlap or unsafe keys.
 */
export function validateProfileOverrides(overrides, context = "profileOverrides") {
  if (overrides === undefined || overrides === null) return {};
  assertSafePlainObject(overrides, context);
  assertAllowedKeys(overrides, new Set(AXIS_NAMES), context);

  const normalized = {};
  for (const axis of Object.keys(overrides)) {
    const rawPatch = overrides[axis];
    if (rawPatch === undefined) continue;
    assertSafePlainObject(rawPatch, `${context}.${axis}`);
    const allowedAxisKeys = new Set([...AXIS_METADATA_KEYS, ...AXIS_OWNED_KEYS[axis]]);
    for (const key of Object.keys(rawPatch)) {
      if (allowedAxisKeys.has(key)) continue;
      const owner = AXIS_OWNER_MAP.get(key);
      if (owner) {
        throw new LibraryValidationError(
          `${context}.${axis}: key "${key}" belongs to axis "${owner}", not "${axis}"`,
          { code: "CROSS_AXIS_OVERLAP", field: `${axis}.${key}` }
        );
      }
      throw new LibraryValidationError(`${context}.${axis}: unknown key "${key}" in axis "${axis}"`, {
        code: "UNKNOWN_KEY",
        field: `${axis}.${key}`
      });
    }

    const patch = stripEmptyPlainObjectsDeep(rawPatch);
    if (Object.keys(patch).length === 0) continue;

    const baseAxis = structuredClone(NEUTRAL_PROFILE_BASE[axis]);
    if (
      axis === "medium" &&
      patch.engine === undefined &&
      Array.isArray(patch.compatibleEngines) &&
      patch.compatibleEngines.length > 0 &&
      typeof patch.compatibleEngines[0] === "string"
    ) {
      const firstEngine = patch.compatibleEngines[0].trim().toLowerCase();
      if (VALID_ENGINES.has(firstEngine)) baseAxis.engine = firstEngine;
    }

    try {
      AXIS_VALIDATORS[axis](resolveAxisMerge(baseAxis, patch, axis), `${context}.${axis}`);
    } catch (err) {
      wrapProfileError(err, `${context}.${axis}`);
    }
    normalized[axis] = structuredClone(patch);
  }
  return normalized;
}

/**
 * Validate `.vct/workspace.json` pointer record.
 */
export function validateWorkspacePointer(obj, context = "workspace") {
  assertSafePlainObject(obj, context);
  assertAllowedKeys(obj, WORKSPACE_KEYS, context);
  assertSchemaVersion(obj, context);
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    activeSeriesId: validateLibrarySlug(obj.activeSeriesId, "activeSeriesId"),
    activeVideoId: validateLibrarySlug(obj.activeVideoId, "activeVideoId"),
    updatedAt: assertTextField(obj.updatedAt, `${context}.updatedAt`)
  };
}

/**
 * Validate a `series.json` record with cycle self-check and sparse 4-axis overrides.
 */
export function validateSeriesRecord(obj, context = "series") {
  assertSafePlainObject(obj, context);
  assertAllowedKeys(obj, SERIES_KEYS, context);
  assertSchemaVersion(obj, context);
  const id = validateLibrarySlug(obj.id, "id");
  const name = assertTextField(obj.name, `${context}.name`);
  const description = obj.description === undefined || obj.description === null
    ? ""
    : assertTextField(obj.description, `${context}.description`, { allowEmpty: true });
  const parentId = obj.extends === undefined || obj.extends === null ? null : validateLibrarySlug(obj.extends, "extends");
  if (parentId !== null && parentId === id) {
    throw new LibraryConflictError(`EXTENDS_CYCLE: series "${id}" cannot extend itself`, { code: "EXTENDS_CYCLE" });
  }
  const status = assertTextField(obj.status, `${context}.status`);
  if (!SERIES_STATUSES.includes(status)) {
    throw new LibraryValidationError(`${context}.status: invalid value "${status}"`, { code: "INVALID_ENUM", field: "status" });
  }
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    id,
    name,
    description,
    extends: parentId,
    status,
    profileOverrides: validateProfileOverrides(obj.profileOverrides, `${context}.profileOverrides`),
    createdAt: assertTextField(obj.createdAt, `${context}.createdAt`),
    updatedAt: assertTextField(obj.updatedAt, `${context}.updatedAt`)
  };
}

function validateSourceMediaRef(ref, index, context) {
  const field = `${context}[${index}]`;
  if (typeof ref === "string") return assertSafeRelativeMediaPath(ref, field);
  assertSafePlainObject(ref, field);
  assertAllowedKeys(ref, MEDIA_REF_KEYS, field);
  const out = {
    role: assertTextField(ref.role, `${field}.role`),
    path: assertSafeRelativeMediaPath(ref.path, `${field}.path`)
  };
  if (ref.sourceVideoId !== undefined && ref.sourceVideoId !== null) {
    out.sourceVideoId = validateLibrarySlug(ref.sourceVideoId, `${field}.sourceVideoId`);
  }
  return out;
}

/**
 * Validate a `video.json` record with safe relative media references and sparse 4-axis overrides.
 */
export function validateVideoRecord(obj, context = "video") {
  assertSafePlainObject(obj, context);
  assertAllowedKeys(obj, VIDEO_KEYS, context);
  assertSchemaVersion(obj, context);
  const id = validateLibrarySlug(obj.id, "id");
  const seriesId = validateLibrarySlug(obj.seriesId, "seriesId");
  const title = assertTextField(obj.title, `${context}.title`);
  const status = assertTextField(obj.status, `${context}.status`);
  if (!VIDEO_STATUSES.includes(status)) {
    throw new LibraryValidationError(`${context}.status: invalid value "${status}"`, { code: "INVALID_ENUM", field: "status" });
  }
  const sourceVideoId = obj.sourceVideoId === undefined || obj.sourceVideoId === null
    ? null
    : validateLibrarySlug(obj.sourceVideoId, "sourceVideoId");
  if (sourceVideoId !== null && sourceVideoId === id) {
    throw new LibraryValidationError(`${context}.sourceVideoId: video "${id}" cannot reference itself`, {
      code: "INVALID_LINEAGE",
      field: "sourceVideoId"
    });
  }
  if (!Array.isArray(obj.sourceMediaRefs)) {
    throw new LibraryValidationError(`${context}.sourceMediaRefs: must be an array`, { code: "INVALID_TYPE", field: "sourceMediaRefs" });
  }
  let mediaReviewMode;
  if (obj.mediaReviewMode !== undefined && obj.mediaReviewMode !== null) {
    mediaReviewMode = assertTextField(obj.mediaReviewMode, `${context}.mediaReviewMode`);
    if (!MEDIA_REVIEW_MODES.includes(mediaReviewMode)) {
      throw new LibraryValidationError(
        `${context}.mediaReviewMode: invalid value "${mediaReviewMode}"`,
        { code: "INVALID_ENUM", field: "mediaReviewMode" }
      );
    }
  }
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    id,
    seriesId,
    title,
    status,
    ...(mediaReviewMode !== undefined ? { mediaReviewMode } : {}),
    sourceVideoId,
    sourceMediaRefs: obj.sourceMediaRefs.map((ref, idx) => validateSourceMediaRef(ref, idx, `${context}.sourceMediaRefs`)),
    profileOverrides: validateProfileOverrides(obj.profileOverrides, `${context}.profileOverrides`),
    createdAt: assertTextField(obj.createdAt, `${context}.createdAt`),
    updatedAt: assertTextField(obj.updatedAt, `${context}.updatedAt`)
  };
}

/**
 * Resolve series inheritance chain ordered `[rootParent, ..., targetSeries]`, failing fast on cycles or missing parents.
 */
export function resolveSeriesChain(seriesMap, seriesId) {
  const targetId = validateLibrarySlug(seriesId, "seriesId");
  const getEntry = (id) =>
    seriesMap instanceof Map ? (seriesMap.get(id) ?? null) : isPlainObject(seriesMap) && Object.hasOwn(seriesMap, id) ? (seriesMap[id] ?? null) : null;
  const chainReversed = [];
  const visited = new Set();
  let currentId = targetId;
  let childId = null;

  while (currentId !== null) {
    if (visited.has(currentId)) {
      throw new LibraryConflictError(`EXTENDS_CYCLE: circular series inheritance detected involving "${currentId}"`, { code: "EXTENDS_CYCLE" });
    }
    const entry = getEntry(currentId);
    if (!entry) {
      throw new LibraryNotFoundError(
        childId ? `Parent series "${currentId}" referenced by "${childId}" not found` : `Series "${currentId}" not found`,
        { code: childId ? "PARENT_SERIES_NOT_FOUND" : "SERIES_NOT_FOUND" }
      );
    }
    visited.add(currentId);
    chainReversed.push(entry);
    childId = currentId;
    currentId = entry.extends ?? null;
  }
  return chainReversed.reverse();
}

function stampProvenance(axisProv, patch, sourceTag, prefix = "") {
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    const fieldKey = prefix ? `${prefix}.${key}` : key;
    if (isPlainObject(value)) {
      if (Object.keys(value).length > 0) stampProvenance(axisProv, value, sourceTag, fieldKey);
      continue;
    }
    axisProv[fieldKey] = sourceTag;
  }
}

/**
 * Deterministically merge `baseProfile -> ...seriesChain -> video.profileOverrides` and emit field-level provenance.
 */
export function resolveEffectiveProfile({ baseProfile, seriesChain = [], video = null } = {}) {
  let effective;
  try {
    effective = validateProfile(baseProfile, "baseProfile");
  } catch (err) {
    wrapProfileError(err, "baseProfile");
  }
  const provenance = { format: {}, theme: {}, medium: {}, editorial: {} };
  for (const axis of AXIS_NAMES) stampProvenance(provenance[axis], effective[axis], "workspace");

  const layers = [];
  for (const series of seriesChain) {
    if (!series) continue;
    layers.push({ tag: `series:${series.id}`, overrides: validateProfileOverrides(series.profileOverrides, `series(${series.id}).profileOverrides`) });
  }
  if (video) {
    layers.push({ tag: `video:${video.id}`, overrides: validateProfileOverrides(video.profileOverrides, `video(${video.id}).profileOverrides`) });
  }
  for (const layer of layers) {
    for (const axis of AXIS_NAMES) {
      const patch = layer.overrides[axis];
      if (!patch || Object.keys(patch).length === 0) continue;
      effective[axis] = resolveAxisMerge(effective[axis], patch, axis);
      stampProvenance(provenance[axis], patch, layer.tag);
    }
  }
  try {
    return { profile: validateProfile(effective, "effectiveProfile"), provenance };
  } catch (err) {
    wrapProfileError(err, "effectiveProfile");
  }
}

/**
 * Set or merge a sparse override patch for a single axis and validate the resulting sparse overrides map.
 */
export function setSparseOverride(existingOverrides, axis, patch, { replace = false } = {}) {
  if (!AXIS_NAMES.includes(axis)) {
    throw new LibraryValidationError(`Unknown axis "${String(axis)}"`, { code: "UNKNOWN_AXIS", field: "axis" });
  }
  const base = existingOverrides === undefined || existingOverrides === null ? {} : existingOverrides;
  assertSafePlainObject(base, "existingOverrides");
  assertSafePlainObject(patch, `overridePatch.${axis}`);

  const next = structuredClone(base);
  const cleanPatch = stripUndefinedDeep(patch);
  const mergedAxis = replace ? cleanPatch : resolveAxisMerge(next[axis] || {}, cleanPatch, axis);
  if (Object.keys(mergedAxis).length === 0) delete next[axis];
  else next[axis] = mergedAxis;
  return validateProfileOverrides(next, "profileOverrides");
}

function deleteNestedKey(target, segments) {
  const [head, ...rest] = segments;
  if (!isPlainObject(target) || !Object.hasOwn(target, head)) return;
  if (rest.length === 0) {
    delete target[head];
    return;
  }
  deleteNestedKey(target[head], rest);
  if (isPlainObject(target[head]) && Object.keys(target[head]).length === 0) delete target[head];
}

/**
 * Remove a specific field override (or the entire axis when `fieldPath` is null) from sparse overrides.
 */
export function removeOverrideField(existingOverrides, axis, fieldPath = null) {
  if (!AXIS_NAMES.includes(axis)) {
    throw new LibraryValidationError(`Unknown axis "${String(axis)}"`, { code: "UNKNOWN_AXIS", field: "axis" });
  }
  const base = existingOverrides === undefined || existingOverrides === null ? {} : existingOverrides;
  assertSafePlainObject(base, "existingOverrides");
  const next = structuredClone(base);

  if (fieldPath === null || fieldPath === undefined) {
    delete next[axis];
    return validateProfileOverrides(next, "profileOverrides");
  }
  const cleanPath = assertTextField(fieldPath, "fieldPath");
  const segments = cleanPath.split(".");
  for (const seg of segments) {
    if (!seg || isUnsafeKey(seg)) {
      throw new LibraryValidationError(`Invalid override fieldPath "${cleanPath}"`, { code: "INVALID_FIELD", field: "fieldPath" });
    }
  }
  if (next[axis]) {
    deleteNestedKey(next[axis], segments);
    if (Object.keys(next[axis]).length === 0) delete next[axis];
  }
  return validateProfileOverrides(next, "profileOverrides");
}
