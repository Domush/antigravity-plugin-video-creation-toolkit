import fs from "node:fs";
import path from "node:path";
import { peekLibraryMigrationNeeded } from "./library-migration.js";
import {
  DEFAULT_SERIES_ID, DEFAULT_VIDEO_ID,
  LibraryConflictError, LibraryNotFoundError, LibraryValidationError,
  readWorkspacePointerReadOnly, resolveActiveVideoPaths, resolveSeriesPaths,
  resolveVideoPaths, validateLibrarySlug
} from "./library-paths.js";
import {
  removeOverrideField, resolveEffectiveProfile, resolveSeriesChain,
  setSparseOverride, validateProfileOverrides
} from "./library-schema.js";
import { AXIS_NAMES, ProfileValidationError, resolveAxisMerge, validateProfile } from "./profile-schema.js";
import {
  getSeriesReadOnly, getVideoReadOnly, listSeriesReadOnly,
  listVideosReadOnly, resolveEffectiveProfileReadOnly
} from "./store-library.js";
import { loadReadOnlyProfile } from "./store-profiles.js";
import { MediaSecurityError } from "./studio-media.js";

const VALID_BRAND_SCOPES = new Set(["workspace", "series", "video"]);
const VALID_RULE_SCOPES = new Set(["global", "project", "series"]);

/** Map Studio, library, and validation errors to deterministic HTTP status codes. */
export function mapStudioErrorStatus(err) {
  if (err instanceof MediaSecurityError) return err.statusCode;
  if (err instanceof LibraryValidationError) return 400;
  if (err instanceof LibraryNotFoundError) return 404;
  if (err instanceof LibraryConflictError) return 409;
  if (err instanceof ProfileValidationError || err instanceof TypeError) return 400;
  return 500;
}

export function parseLibraryBool(val, defaultVal = false) {
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0;
  if (typeof val === "string") {
    const clean = val.trim().toLowerCase();
    if (clean === "true" || clean === "1" || clean === "yes") return true;
    if (clean === "false" || clean === "0" || clean === "no") return false;
  }
  return defaultVal;
}

const assertPlainObject = (v, label) => { if (!v || typeof v !== "object" || Array.isArray(v)) throw new MediaSecurityError(`${label} must be a JSON object`, 400); return v; };
const assertWorkspace = (ws) => { if (!ws || typeof ws !== "string") throw new MediaSecurityError("No active project workspace is open", 400); return path.resolve(ws); };
const assertStore = (store) => { if (!store || typeof store.listSeries !== "function") throw new MediaSecurityError("Workspace store is unavailable", 500); return store; };
const optionalSlug = (raw) => { if (raw === undefined || raw === null) return null; const t = String(raw).trim(); return t ? validateLibrarySlug(t, "id") : null; };
const pickFields = (src, keys) => Object.fromEntries(keys.filter((k) => src[k] !== undefined).map((k) => [k, src[k]]));

/** Normalize and validate a 3-way Brand scope (`"workspace" | "series" | "video"`). */
export function normalizeBrandScope(rawScope = "workspace") {
  if (rawScope === undefined || rawScope === null || String(rawScope).trim() === "") return "workspace";
  const clean = String(rawScope).trim().toLowerCase();
  if (!VALID_BRAND_SCOPES.has(clean)) {
    throw new MediaSecurityError(`Invalid scope "${rawScope}". Expected one of: workspace, series, video.`, 400);
  }
  return clean;
}

/** Normalize and validate a learned rule scope (`"global" | "project" | "series"`). */
export function normalizeRuleScope(rawScope = "project") {
  if (rawScope === undefined || rawScope === null || String(rawScope).trim() === "") return "project";
  const clean = String(rawScope).trim().toLowerCase();
  if (!VALID_RULE_SCOPES.has(clean)) {
    throw new MediaSecurityError(`Invalid rule scope "${rawScope}". Expected one of: global, project, series.`, 400);
  }
  return clean;
}

/** Redact absolute `referenceAudio` filesystem paths inside sparse 4-axis overrides to basenames. */
export function sanitizeOverridesForHttp(overrides) {
  if (!overrides || typeof overrides !== "object" || Array.isArray(overrides)) return {};
  const copy = structuredClone(overrides);
  const rawRef = copy.editorial?.voiceover?.referenceAudio;
  if (typeof rawRef === "string" && rawRef.trim()) copy.editorial.voiceover.referenceAudio = path.basename(rawRef.trim());
  return copy;
}
function emptyScopedEntry(scope, seriesId, videoId, baseEntry = null) {
  const profile = baseEntry?.profile || null;
  return {
    scope, seriesId, videoId, profile, provenance: null, baseProfile: profile,
    seriesOverrides: {}, videoOverrides: {}, series: null, video: null, seriesChain: [],
    activeBundle: baseEntry?.activeBundle ?? profile?.activeBundle ?? null,
    source: baseEntry?.source || null, updatedAt: baseEntry?.updatedAt || null
  };
}

export function sanitizeSeriesDto(series, { chain = [], videoCount = 0, activeJobCount = 0 } = {}) {
  const safeOverrides = sanitizeOverridesForHttp(series.profileOverrides);
  return {
    id: series.id, name: series.name, description: series.description || "",
    extends: series.extends ?? null, parentSeriesId: series.extends ?? null, status: series.status,
    profileOverrides: safeOverrides, hasOverrides: Object.keys(safeOverrides).length > 0,
    chain, videoCount, activeJobCount, createdAt: series.createdAt, updatedAt: series.updatedAt
  };
}

export function sanitizeVideoDto(video, { activeJobCount = 0 } = {}) {
  const safeOverrides = sanitizeOverridesForHttp(video.profileOverrides);
  return {
    id: video.id, seriesId: video.seriesId, title: video.title, status: video.status,
    sourceVideoId: video.sourceVideoId ?? null,
    sourceMediaRefs: Array.isArray(video.sourceMediaRefs) ? video.sourceMediaRefs : [],
    profileOverrides: safeOverrides, hasOverrides: Object.keys(safeOverrides).length > 0,
    activeJobCount, createdAt: video.createdAt, updatedAt: video.updatedAt
  };
}

function assertVideoSeriesMatch(video, reqSeries) {
  if (reqSeries !== null && reqSeries !== video.seriesId) {
    throw new LibraryConflictError(
      `Video "${video.id}" belongs to series "${video.seriesId}", not "${reqSeries}"`,
      { code: "VIDEO_SERIES_MISMATCH" }
    );
  }
}

function resolveDefaultVideoIdForSeries(store, root, reqSeries, pointer, { allowEmpty = false } = {}) {
  store.getSeries(root, reqSeries);
  const seriesVideos = store.listVideos(root, { seriesId: reqSeries, includeArchived: false });
  if (pointer?.activeVideoId && seriesVideos.some((v) => v.id === pointer.activeVideoId)) {
    return pointer.activeVideoId;
  }
  if (seriesVideos.length > 0) return seriesVideos[0].id;
  if (allowEmpty) return null;
  throw new LibraryNotFoundError(`Series "${reqSeries}" has no active videos`);
}

/** Resolve active or explicitly targeted video context without exposing absolute paths externally. */
export function resolveStudioVideoContext({ workspaceRoot, store = null, seriesId = null, videoId = null } = {}) {
  const root = assertWorkspace(workspaceRoot);
  const reqSeries = optionalSlug(seriesId);
  const reqVideo = optionalSlug(videoId);

  if (store && typeof store.resolveEffectiveProfile === "function" && fs.existsSync(path.join(root, ".vct"))) {
    store.ensureLibraryInitialized(root);
    if (reqVideo !== null) {
      const video = store.getVideo(root, reqVideo);
      assertVideoSeriesMatch(video, reqSeries);
      return { root, seriesId: video.seriesId, videoId: video.id, video, series: store.getSeries(root, video.seriesId), paths: resolveVideoPaths(root, video.seriesId, video.id) };
    }
    const pointer = store.readWorkspacePointer(root);
    const resolvedSeries = reqSeries ?? pointer?.activeSeriesId ?? DEFAULT_SERIES_ID;
    const resolvedVideo = reqSeries !== null
      ? resolveDefaultVideoIdForSeries(store, root, resolvedSeries, pointer)
      : (pointer?.activeVideoId ?? DEFAULT_VIDEO_ID);
    const paths = resolveVideoPaths(root, resolvedSeries, resolvedVideo);
    const series = fs.existsSync(resolveSeriesPaths(root, resolvedSeries).seriesJsonPath) ? store.getSeries(root, resolvedSeries) : null;
    const video = fs.existsSync(paths.videoJsonPath) ? store.getVideo(root, resolvedVideo) : null;
    return { root, seriesId: resolvedSeries, videoId: resolvedVideo, video, series, paths };
  }

  let resolvedSeries = reqSeries;
  let video = null;
  if (reqVideo !== null) {
    try {
      video = getVideoReadOnly(root, reqVideo);
      assertVideoSeriesMatch(video, reqSeries);
      resolvedSeries = video.seriesId;
    } catch (err) {
      if (err instanceof LibraryConflictError) throw err;
    }
  }
  const paths = resolveActiveVideoPaths(root, { seriesId: resolvedSeries, videoId: reqVideo });
  let series = null;
  if (fs.existsSync(resolveSeriesPaths(root, paths.seriesId).seriesJsonPath)) {
    try { series = getSeriesReadOnly(root, paths.seriesId); } catch { series = null; }
  }
  return { root, seriesId: paths.seriesId, videoId: paths.videoId, video, series, paths };
}

function shapeScopedResult(scope, reqSeries, reqVideo, baseEntry, resolved) {
  return {
    scope,
    seriesId: resolved.series?.id ?? reqSeries ?? null,
    videoId: resolved.video?.id ?? reqVideo ?? null,
    profile: resolved.profile, provenance: resolved.provenance, baseProfile: resolved.baseProfile,
    seriesOverrides: resolved.series?.profileOverrides || {},
    videoOverrides: resolved.video?.profileOverrides || {},
    series: resolved.series, video: resolved.video, seriesChain: resolved.seriesChain,
    activeBundle: baseEntry?.activeBundle ?? resolved.baseProfile?.activeBundle ?? null,
    source: baseEntry?.source || "workspace-file",
    updatedAt: resolved.video?.updatedAt || resolved.series?.updatedAt || baseEntry?.updatedAt || null
  };
}

/** Resolve effective profile, provenance, base profile, and sparse overrides for a Brand scope. */
export function resolveScopedProfileEntry({ workspaceRoot, store = null, scope = "workspace", seriesId = null, videoId = null } = {}) {
  const root = path.resolve(workspaceRoot);
  const cleanScope = normalizeBrandScope(scope);
  const reqSeries = optionalSlug(seriesId);
  const reqVideo = optionalSlug(videoId);
  const hasVct = fs.existsSync(path.join(root, ".vct"));

  if (store && typeof store.resolveEffectiveProfile === "function" && hasVct) {
    store.ensureLibraryInitialized(root);
    const pointer = store.readWorkspacePointer(root);
    const targetSeriesId = cleanScope === "series" ? (reqSeries ?? pointer?.activeSeriesId ?? DEFAULT_SERIES_ID) : reqSeries;
    const targetVideoId = cleanScope === "series"
      ? null
      : (reqVideo ?? (reqSeries !== null
        ? resolveDefaultVideoIdForSeries(store, root, reqSeries, pointer, { allowEmpty: cleanScope !== "video" })
        : (pointer?.activeVideoId ?? DEFAULT_VIDEO_ID)));
    const resolved = store.resolveEffectiveProfile(root, { seriesId: targetSeriesId, videoId: targetVideoId });
    return shapeScopedResult(cleanScope, targetSeriesId, targetVideoId, store.loadProfile(root), resolved);
  }

  const baseEntry = loadReadOnlyProfile(root);
  if (!baseEntry?.profile) return emptyScopedEntry(cleanScope, reqSeries, reqVideo);
  const hasLib = fs.existsSync(path.join(root, ".vct", "workspace.json")) || fs.existsSync(path.join(root, ".vct", "series"));
  if (!hasLib) return emptyScopedEntry(cleanScope, reqSeries, reqVideo, baseEntry);
  const resolved = resolveEffectiveProfileReadOnly(root, {
    seriesId: reqSeries,
    videoId: cleanScope === "series" ? null : reqVideo
  });
  return shapeScopedResult(cleanScope, reqSeries, reqVideo, baseEntry, resolved);
}

/** Mutate or reset sparse 4-axis overrides for `"series"` or `"video"` scope with fail-fast validation. */
export function applyScopedOverrideMutation({
  workspaceRoot, store, scope, seriesId = null, videoId = null, bundleId = null, axis = null,
  presetId = null, patch = null, replace = false, resetAxis = null, resetField = null,
  loadAxisPreset, resolveBundleProfile = null, assertStrictThemeTokens
}) {
  const root = assertWorkspace(workspaceRoot);
  assertStore(store);
  store.ensureLibraryInitialized(root);
  const pointer = store.readWorkspacePointer(root);
  const reqSeries = optionalSlug(seriesId);
  const reqVideo = optionalSlug(videoId);
  const isSeries = scope === "series";
  const targetSeries = isSeries ? store.getSeries(root, reqSeries ?? pointer?.activeSeriesId ?? DEFAULT_SERIES_ID) : null;
  const resolvedVideoId = !isSeries
    ? (reqVideo ?? (reqSeries !== null ? resolveDefaultVideoIdForSeries(store, root, reqSeries, pointer) : (pointer?.activeVideoId ?? DEFAULT_VIDEO_ID)))
    : null;
  const targetVideo = !isSeries ? store.getVideo(root, resolvedVideoId) : null;
  if (targetVideo) assertVideoSeriesMatch(targetVideo, reqSeries);

  const currentEntry = resolveScopedProfileEntry({
    workspaceRoot: root, store, scope,
    seriesId: targetSeries?.id ?? targetVideo?.seriesId ?? null,
    videoId: targetVideo?.id ?? null
  });
  const existingOverrides = isSeries ? (targetSeries.profileOverrides || {}) : (targetVideo.profileOverrides || {});

  let nextOverrides;
  if (typeof resetAxis === "string" && resetAxis.trim()) {
    const cleanResetAxis = resetAxis.trim();
    if (!AXIS_NAMES.includes(cleanResetAxis)) {
      throw new MediaSecurityError(`Unknown resetAxis "${cleanResetAxis}". Expected one of: ${AXIS_NAMES.join(", ")}`, 400);
    }
    const cleanField = typeof resetField === "string" && resetField.trim() ? resetField.trim() : null;
    nextOverrides = removeOverrideField(existingOverrides, cleanResetAxis, cleanField);
  } else if (typeof bundleId === "string" && bundleId.trim()) {
    if (typeof resolveBundleProfile !== "function") {
      throw new MediaSecurityError("Bundle resolver is unavailable", 500);
    }
    let rawBundle;
    try { rawBundle = resolveBundleProfile(bundleId.trim()); }
    catch (err) { throw new MediaSecurityError(err?.message || `Unknown bundle "${bundleId.trim()}"`, 400); }
    nextOverrides = {};
    for (const axisName of AXIS_NAMES) {
      if (rawBundle?.[axisName] && typeof rawBundle[axisName] === "object" && !Array.isArray(rawBundle[axisName])) {
        nextOverrides = setSparseOverride(nextOverrides, axisName, structuredClone(rawBundle[axisName]), { replace: true });
      }
    }
  } else if (typeof axis === "string" && axis.trim()) {
    const cleanAxis = axis.trim();
    if (!AXIS_NAMES.includes(cleanAxis)) {
      throw new MediaSecurityError(`Unknown axis "${cleanAxis}". Expected one of: ${AXIS_NAMES.join(", ")}`, 400);
    }
    let nextPatch = null;
    if (typeof presetId === "string" && presetId.trim()) {
      const preset = loadAxisPreset(root, cleanAxis, presetId.trim());
      nextPatch = patch && typeof patch === "object" && !Array.isArray(patch) ? resolveAxisMerge(preset, patch, cleanAxis) : structuredClone(preset);
    } else if (patch && typeof patch === "object" && !Array.isArray(patch)) {
      nextPatch = structuredClone(patch);
    } else {
      throw new MediaSecurityError("Scoped override update requires bundleId, presetId, patch, or resetAxis", 400);
    }
    const ownRef = existingOverrides?.editorial?.voiceover?.referenceAudio;
    const baseRef = currentEntry.profile?.editorial?.voiceover?.referenceAudio;
    const incomingRef = nextPatch?.voiceover?.referenceAudio;
    if (cleanAxis === "editorial" && nextPatch.voiceover && Object.hasOwn(nextPatch.voiceover, "referenceAudio")) {
      if (typeof ownRef === "string" && ownRef.trim() && incomingRef === path.basename(ownRef.trim())) {
        nextPatch.voiceover.referenceAudio = ownRef.trim();
      } else if (!ownRef && typeof baseRef === "string" && baseRef.trim() && incomingRef === path.basename(baseRef.trim())) {
        delete nextPatch.voiceover.referenceAudio;
      }
    }
    nextOverrides = setSparseOverride(existingOverrides, cleanAxis, nextPatch, { replace: Boolean(replace) });
  } else {
    throw new MediaSecurityError("Scoped profile update requires bundleId, axis (with presetId/patch), or resetAxis", 400);
  }

  const candidateChain = isSeries
    ? currentEntry.seriesChain.map((s) => (s.id === targetSeries.id ? { ...s, profileOverrides: nextOverrides } : s))
    : currentEntry.seriesChain;
  const candidateVideo = !isSeries ? { ...targetVideo, profileOverrides: nextOverrides } : null;
  const { profile: validatedEffective } = resolveEffectiveProfile({
    baseProfile: currentEntry.baseProfile, seriesChain: candidateChain, video: candidateVideo
  });
  validateProfile(validatedEffective, "effectiveProfile");
  assertStrictThemeTokens(validatedEffective.theme);
  validateProfileOverrides(nextOverrides, "profileOverrides");

  if (isSeries) store.updateSeries(root, targetSeries.id, { profileOverrides: nextOverrides });
  else store.updateVideo(root, targetVideo.id, { profileOverrides: nextOverrides });

  return resolveScopedProfileEntry({
    workspaceRoot: root, store, scope,
    seriesId: targetSeries?.id ?? targetVideo?.seriesId ?? null,
    videoId: targetVideo?.id ?? null
  });
}

function assembleLibraryResponse(pointer, allSeries, allVideos, { includeArchived, libraryNeedsMigration, countSeriesJobs, countVideoJobs }) {
  const seriesMap = new Map(allSeries.map((s) => [s.id, s]));
  const videosBySeries = new Map();
  for (const v of allVideos) {
    if (includeArchived || v.status !== "archived") videosBySeries.set(v.seriesId, (videosBySeries.get(v.seriesId) || 0) + 1);
  }
  return {
    ok: true,
    activeSeriesId: pointer?.activeSeriesId || DEFAULT_SERIES_ID,
    activeVideoId: pointer?.activeVideoId || DEFAULT_VIDEO_ID,
    series: allSeries
      .filter((s) => includeArchived || s.status !== "archived")
      .map((s) => sanitizeSeriesDto(s, {
        chain: resolveSeriesChain(seriesMap, s.id).map((e) => e.id),
        videoCount: videosBySeries.get(s.id) || 0,
        activeJobCount: countSeriesJobs(s.id)
      })),
    videos: allVideos
      .filter((v) => includeArchived || v.status !== "archived")
      .map((v) => sanitizeVideoDto(v, { activeJobCount: countVideoJobs(v.id) })),
    libraryNeedsMigration
  };
}

/** Build `/api/library` HTTP payload with sanitized series/video DTOs, inheritance chains, and active job counts. */
export function buildLibraryPayload({ workspaceRoot, store = null, includeArchived = false } = {}) {
  if (!workspaceRoot || !fs.existsSync(path.join(path.resolve(workspaceRoot), ".vct"))) {
    return { ok: true, activeSeriesId: null, activeVideoId: null, series: [], videos: [], libraryNeedsMigration: false };
  }
  const root = path.resolve(workspaceRoot);
  if (!store) {
    const peek = peekLibraryMigrationNeeded(root);
    return assembleLibraryResponse(
      readWorkspacePointerReadOnly(root),
      listSeriesReadOnly(root, { includeArchived: true }),
      listVideosReadOnly(root, { includeArchived: true }),
      { includeArchived, libraryNeedsMigration: Boolean(peek.needed), countSeriesJobs: () => 0, countVideoJobs: () => 0 }
    );
  }
  store.ensureLibraryInitialized(root);
  return assembleLibraryResponse(
    store.readWorkspacePointer(root),
    store.listSeries(root, { includeArchived: true }),
    store.listVideos(root, { includeArchived: true }),
    {
      includeArchived,
      libraryNeedsMigration: false,
      countSeriesJobs: (id) => (typeof store.countActiveJobsForSeries === "function" ? store.countActiveJobsForSeries(root, id) : 0),
      countVideoJobs: (id) => (typeof store.countActiveJobsForVideo === "function" ? store.countActiveJobsForVideo(root, id) : 0)
    }
  );
}

/** Create bound Studio library API handlers for series and video CRUD, select, move, spawn-cut, and archive. */
export function createLibraryActionHandlers({ resolveWorkspace, getStoreForWorkspace }) {
  const safeStore = (ws) => (ws && fs.existsSync(path.join(ws, ".vct")) ? getStoreForWorkspace(ws) : null);
  const requireStore = (params) => {
    const root = assertWorkspace(resolveWorkspace(params.workspace));
    const store = assertStore(getStoreForWorkspace(root));
    store.ensureLibraryInitialized(root);
    return { root, store };
  };
  const seriesMeta = (store, root, record) => {
    const seriesMap = new Map(store.listSeries(root, { includeArchived: true }).map((s) => [s.id, s]));
    return sanitizeSeriesDto(record, {
      chain: resolveSeriesChain(seriesMap, record.id).map((e) => e.id),
      videoCount: store.listVideos(root, { seriesId: record.id, includeArchived: false }).length,
      activeJobCount: store.countActiveJobsForSeries(root, record.id)
    });
  };
  const videoMeta = (store, root, record) =>
    sanitizeVideoDto(record, { activeJobCount: store.countActiveJobsForVideo(root, record.id) });
  const ptrFields = (store, root) => {
    const p = store.readWorkspacePointer(root);
    return { activeSeriesId: p?.activeSeriesId || DEFAULT_SERIES_ID, activeVideoId: p?.activeVideoId || DEFAULT_VIDEO_ID };
  };

  return {
    getLibrary: (params = {}) => {
      const root = resolveWorkspace(params.workspace);
      return buildLibraryPayload({ workspaceRoot: root, store: safeStore(root), includeArchived: parseLibraryBool(params.includeArchived, false) });
    },
    postLibrarySeriesCreate: (params = {}) => {
      assertPlainObject(params, "Request body");
      const { root, store } = requireStore(params);
      const record = store.createSeries(root, {
        id: params.id, name: params.name, description: params.description ?? "",
        extends: params.extends ?? params.parentSeriesId ?? null,
        status: params.status ?? "active", profileOverrides: params.profileOverrides ?? {}
      });
      return { ok: true, series: seriesMeta(store, root, record), ...ptrFields(store, root) };
    },
    postLibrarySeriesUpdate: (params = {}) => {
      assertPlainObject(params, "Request body");
      const { root, store } = requireStore(params);
      const patch = pickFields(params, ["name", "description", "status", "profileOverrides"]);
      if (params.extends !== undefined || params.parentSeriesId !== undefined) patch.extends = params.extends !== undefined ? params.extends : params.parentSeriesId;
      return { ok: true, series: seriesMeta(store, root, store.updateSeries(root, params.id ?? params.seriesId, patch)) };
    },
    postLibrarySeriesArchive: (params = {}) => {
      assertPlainObject(params, "Request body");
      const { root, store } = requireStore(params);
      return { ok: true, series: seriesMeta(store, root, store.archiveSeries(root, params.id ?? params.seriesId)) };
    },
    postLibraryVideoCreate: (params = {}) => {
      assertPlainObject(params, "Request body");
      const { root, store } = requireStore(params);
      const record = store.createVideo(root, {
        id: params.id, seriesId: params.seriesId, title: params.title, status: params.status ?? "draft",
        sourceVideoId: params.sourceVideoId ?? null, sourceMediaRefs: params.sourceMediaRefs ?? [], profileOverrides: params.profileOverrides ?? {}
      });
      if (parseLibraryBool(params.select, false)) store.selectActiveVideo(root, record.id);
      return { ok: true, video: videoMeta(store, root, record), ...ptrFields(store, root) };
    },
    postLibraryVideoUpdate: (params = {}) => {
      assertPlainObject(params, "Request body");
      const { root, store } = requireStore(params);
      const patch = pickFields(params, ["title", "status", "sourceVideoId", "sourceMediaRefs", "profileOverrides"]);
      return { ok: true, video: videoMeta(store, root, store.updateVideo(root, params.id ?? params.videoId, patch)) };
    },
    postLibraryVideoSelect: (params = {}) => {
      assertPlainObject(params, "Request body");
      const { root, store } = requireStore(params);
      const result = store.selectActiveVideo(root, params.id ?? params.videoId);
      return { ok: true, activeSeriesId: result.activeSeriesId, activeVideoId: result.activeVideoId, video: videoMeta(store, root, result.video) };
    },
    postLibraryVideoMove: (params = {}) => {
      assertPlainObject(params, "Request body");
      const { root, store } = requireStore(params);
      const result = store.moveVideoToSeries(root, params.id ?? params.videoId, params.targetSeriesId ?? params.seriesId);
      return { ok: true, moved: result.moved, previousSeriesId: result.previousSeriesId, targetSeriesId: result.targetSeriesId, rewrittenJobs: result.rewrittenJobs, video: videoMeta(store, root, result.video) };
    },
    postLibraryVideoSpawnCut: (params = {}) => {
      assertPlainObject(params, "Request body");
      const { root, store } = requireStore(params);
      const result = store.spawnCutVideo(root, params.sourceVideoId, {
        id: params.newId ?? params.id ?? params.cutId,
        targetSeriesId: params.targetSeriesId ?? params.seriesId ?? null,
        title: params.title,
        copyScript: parseLibraryBool(params.copyScript, true),
        copyStoryboard: parseLibraryBool(params.copyStoryboard, true),
        profileOverrides: params.profileOverrides ?? {}
      });
      if (parseLibraryBool(params.select, false)) store.selectActiveVideo(root, result.video.id);
      return {
        ok: true, video: videoMeta(store, root, result.video), sourceVideo: videoMeta(store, root, result.sourceVideo),
        sourceMediaRefs: result.sourceMediaRefs, copiedScript: result.copiedScript, copiedStoryboard: result.copiedStoryboard,
        ...ptrFields(store, root)
      };
    },
    postLibraryVideoArchive: (params = {}) => {
      assertPlainObject(params, "Request body");
      const { root, store } = requireStore(params);
      return { ok: true, video: videoMeta(store, root, store.archiveVideo(root, params.id ?? params.videoId)) };
    }
  };
}
