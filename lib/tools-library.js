import fs from "node:fs";
import path from "node:path";
import {
  archiveSeries,
  archiveVideo,
  createSeries,
  createVideo,
  moveVideoToSeries,
  selectActiveVideo,
  spawnCutVideo,
  updateSeries,
  updateVideo
} from "./library-ops.js";
import { syncLibraryFromDisk } from "./library-sync.js";
import {
  DEFAULT_SERIES_ID,
  DEFAULT_VIDEO_ID,
  LibraryValidationError,
  resolveVideoPaths
} from "./library-paths.js";
import {
  removeOverrideField,
  setSparseOverride,
  validateProfileOverrides
} from "./library-schema.js";
import { isPluginRootPath } from "./store-schema.js";
import { LIBRARY_ACTIONS } from "./tool-schemas-library.js";

function resolveTargetCwd(cwdArg, getCwd) {
  const baseCwd = getCwd();
  let resolved;
  if (cwdArg !== undefined && cwdArg !== null) {
    if (typeof cwdArg !== "string" || !cwdArg.trim()) {
      throw new LibraryValidationError("vct_library cwd must be a non-empty string when provided", {
        code: "INVALID_CWD",
        field: "cwd"
      });
    }
    const raw = cwdArg.trim();
    resolved = path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(baseCwd || process.cwd(), raw);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new LibraryValidationError(`vct_library cwd does not exist or is not a directory: ${resolved}`, {
        code: "INVALID_CWD",
        field: "cwd"
      });
    }
  } else {
    resolved = baseCwd ? path.resolve(baseCwd) : "";
  }
  if (!resolved || isPluginRootPath(resolved)) {
    throw new LibraryValidationError(
      `vct_library requires a valid project workspace outside the VCT plugin directory (${resolved || "none active"})`,
      { code: "INVALID_WORKSPACE", field: "cwd" }
    );
  }
  return resolved;
}

function requireParam(value, label) {
  if (value === undefined || value === null || (typeof value === "string" && !value.trim())) {
    throw new LibraryValidationError(`vct_library requires "${label}" for this action`, {
      code: "MISSING_PARAMETER",
      field: label
    });
  }
  return typeof value === "string" ? value.trim() : value;
}

function computeUpdatedOverrides(existingOverrides, { profileOverrides, resetAxis, resetField }) {
  if (resetField !== undefined && resetField !== null && (resetAxis === undefined || resetAxis === null)) {
    throw new LibraryValidationError("resetField requires resetAxis", {
      code: "MISSING_RESET_AXIS",
      field: "resetAxis"
    });
  }
  let next = existingOverrides ? structuredClone(existingOverrides) : {};
  if (profileOverrides !== undefined && profileOverrides !== null) {
    const validatedPatch = validateProfileOverrides(profileOverrides, "profileOverrides");
    if (resetAxis !== undefined && resetAxis !== null && Object.hasOwn(validatedPatch, resetAxis)) {
      throw new LibraryValidationError(
        `Cannot both override and reset axis "${resetAxis}" in the same update call`,
        { code: "CONFLICTING_OVERRIDE_RESET", field: "resetAxis" }
      );
    }
    for (const [axis, patch] of Object.entries(validatedPatch)) {
      next = setSparseOverride(next, axis, patch);
    }
  }
  if (resetAxis !== undefined && resetAxis !== null) {
    next = removeOverrideField(next, resetAxis, resetField ?? null);
  }
  return next;
}

function hasOverrideMutation({ profileOverrides, resetAxis, resetField }) {
  return (
    (profileOverrides !== undefined && profileOverrides !== null) ||
    (resetAxis !== undefined && resetAxis !== null) ||
    (resetField !== undefined && resetField !== null)
  );
}

/**
 * Create the vct_library MCP tool handler delegating reads to readStore/store and mutations to lib/library-ops.js.
 */
export function createLibraryTools({ store, readStore = null, getCwd }) {
  const roStore = readStore || store;

  return {
    async vct_library({
      action = "series_list",
      cwd = undefined,
      seriesId = undefined,
      videoId = undefined,
      targetSeriesId = undefined,
      sourceVideoId = undefined,
      id = undefined,
      name = undefined,
      title = undefined,
      description = undefined,
      extends: extendsSeries = undefined,
      status = undefined,
      profileOverrides = undefined,
      resetAxis = undefined,
      resetField = undefined,
      includeArchived = false,
      copyScript = true,
      copyStoryboard = true
    } = {}) {
      const targetCwd = resolveTargetCwd(cwd, getCwd);

      switch (action) {
        case "series_list": {
          const pointer = roStore.readWorkspacePointer(targetCwd);
          const series = roStore.listSeries(targetCwd, { includeArchived: Boolean(includeArchived) });
          return {
            action,
            worktree: targetCwd,
            activeSeriesId: pointer?.activeSeriesId ?? DEFAULT_SERIES_ID,
            activeVideoId: pointer?.activeVideoId ?? DEFAULT_VIDEO_ID,
            pointer,
            series,
            count: series.length
          };
        }

        case "series_get": {
          const targetId = requireParam(seriesId ?? id, "seriesId");
          const pointer = roStore.readWorkspacePointer(targetCwd);
          const series = roStore.getSeries(targetCwd, targetId);
          return {
            action,
            worktree: targetCwd,
            series,
            isActive: pointer ? pointer.activeSeriesId === series.id : series.id === DEFAULT_SERIES_ID
          };
        }

        case "series_create": {
          const series = createSeries(store, targetCwd, {
            id: requireParam(id ?? seriesId, "id"),
            name: requireParam(name ?? title, "name"),
            description,
            extends: extendsSeries,
            status,
            profileOverrides
          });
          return { action, worktree: targetCwd, series };
        }

        case "series_update": {
          const targetId = requireParam(seriesId ?? id, "seriesId");
          const patch = {};
          if (name !== undefined) patch.name = name;
          if (description !== undefined) patch.description = description;
          if (extendsSeries !== undefined) patch.extends = extendsSeries;
          if (status !== undefined) patch.status = status;
          if (hasOverrideMutation({ profileOverrides, resetAxis, resetField })) {
            const existing = store.getSeries(targetCwd, targetId);
            patch.profileOverrides = computeUpdatedOverrides(existing.profileOverrides, {
              profileOverrides,
              resetAxis,
              resetField
            });
          }
          const series = updateSeries(store, targetCwd, targetId, patch);
          return { action, worktree: targetCwd, series };
        }

        case "series_archive": {
          const targetId = requireParam(seriesId ?? id, "seriesId");
          const series = archiveSeries(store, targetCwd, targetId);
          return { action, worktree: targetCwd, series };
        }

        case "video_list": {
          const pointer = roStore.readWorkspacePointer(targetCwd);
          if (seriesId !== undefined && seriesId !== null) {
            roStore.getSeries(targetCwd, seriesId);
          }
          const videos = roStore.listVideos(targetCwd, {
            seriesId: seriesId ?? null,
            includeArchived: Boolean(includeArchived)
          });
          return {
            action,
            worktree: targetCwd,
            activeSeriesId: pointer?.activeSeriesId ?? DEFAULT_SERIES_ID,
            activeVideoId: pointer?.activeVideoId ?? DEFAULT_VIDEO_ID,
            seriesFilter: seriesId ?? null,
            pointer,
            videos,
            count: videos.length
          };
        }

        case "video_get": {
          const targetId = requireParam(videoId ?? id, "videoId");
          const pointer = roStore.readWorkspacePointer(targetCwd);
          const video = roStore.getVideo(targetCwd, targetId);
          return {
            action,
            worktree: targetCwd,
            video,
            paths: resolveVideoPaths(targetCwd, video.seriesId, video.id),
            isActive: pointer
              ? pointer.activeVideoId === video.id
              : video.seriesId === DEFAULT_SERIES_ID && video.id === DEFAULT_VIDEO_ID
          };
        }

        case "video_create": {
          const video = createVideo(store, targetCwd, {
            id: requireParam(id ?? videoId, "id"),
            seriesId,
            title: requireParam(title ?? name, "title"),
            status,
            sourceVideoId,
            profileOverrides
          });
          return {
            action,
            worktree: targetCwd,
            video,
            paths: resolveVideoPaths(targetCwd, video.seriesId, video.id)
          };
        }

        case "video_update": {
          const targetId = requireParam(videoId ?? id, "videoId");
          const patch = {};
          if (title !== undefined) patch.title = title;
          if (status !== undefined) patch.status = status;
          if (sourceVideoId !== undefined) patch.sourceVideoId = sourceVideoId;
          if (hasOverrideMutation({ profileOverrides, resetAxis, resetField })) {
            const existing = store.getVideo(targetCwd, targetId);
            patch.profileOverrides = computeUpdatedOverrides(existing.profileOverrides, {
              profileOverrides,
              resetAxis,
              resetField
            });
          }
          const video = updateVideo(store, targetCwd, targetId, patch);
          return {
            action,
            worktree: targetCwd,
            video,
            paths: resolveVideoPaths(targetCwd, video.seriesId, video.id)
          };
        }

        case "video_select": {
          const targetId = requireParam(videoId ?? id, "videoId");
          const selected = selectActiveVideo(store, targetCwd, targetId);
          return { action, worktree: targetCwd, ...selected };
        }

        case "video_move": {
          const targetId = requireParam(videoId ?? id, "videoId");
          const destinationSeriesId = requireParam(targetSeriesId, "targetSeriesId");
          const moved = moveVideoToSeries(store, targetCwd, targetId, destinationSeriesId);
          return { action, worktree: targetCwd, ...moved };
        }

        case "video_spawn_cut": {
          const srcId = requireParam(sourceVideoId ?? videoId, "sourceVideoId");
          const newId = requireParam(id, "id");
          const newTitle = requireParam(title ?? name, "title");
          const spawned = spawnCutVideo(store, targetCwd, srcId, {
            targetSeriesId: targetSeriesId ?? seriesId ?? null,
            id: newId,
            title: newTitle,
            copyScript: Boolean(copyScript),
            copyStoryboard: Boolean(copyStoryboard),
            profileOverrides: profileOverrides ?? {}
          });
          return { action, worktree: targetCwd, ...spawned };
        }

        case "video_archive": {
          const targetId = requireParam(videoId ?? id, "videoId");
          const video = archiveVideo(store, targetCwd, targetId);
          return { action, worktree: targetCwd, video };
        }

        case "resolve_profile": {
          const resolved = roStore.resolveEffectiveProfile(targetCwd, {
            seriesId: seriesId ?? null,
            videoId: videoId ?? null
          });
          const inheritanceChain = [
            "workspace",
            ...(resolved.seriesChain || []).map((s) => `series:${s.id}`),
            ...(resolved.video ? [`video:${resolved.video.id}`] : [])
          ];
          return {
            action,
            worktree: targetCwd,
            seriesId: resolved.series?.id ?? (seriesId ?? null),
            videoId: resolved.video?.id ?? null,
            inheritanceChain,
            ...resolved
          };
        }

        case "sync": {
          const syncResult = syncLibraryFromDisk(store, targetCwd);
          return { action, ...syncResult };
        }

        default:
          throw new LibraryValidationError(
            `Unknown vct_library action "${String(action)}". Expected one of: ${LIBRARY_ACTIONS.join(", ")}`,
            { code: "UNKNOWN_ACTION", field: "action" }
          );
      }
    }
  };
}
