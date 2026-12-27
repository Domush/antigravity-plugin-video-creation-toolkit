import { SERIES_STATUSES, VIDEO_STATUSES } from "./library-schema.js";

export const LIBRARY_ACTIONS = Object.freeze([
  "series_list",
  "series_get",
  "series_create",
  "series_update",
  "series_archive",
  "video_list",
  "video_get",
  "video_create",
  "video_update",
  "video_select",
  "video_move",
  "video_spawn_cut",
  "video_archive",
  "resolve_profile",
  "sync"
]);

/**
 * JSON Schema tool definition for multi-video & series library management.
 */
export const LIBRARY_TOOL_DEFINITIONS = [
  {
    name: "vct_library",
    description:
      "Manage the multi-series, multi-video production library (.vct/series/<seriesId>/videos/<videoId>/): list/create/update/archive series (with single-parent extends inheritance) and videos, select the active video, atomically move videos across series, spawn zero-duplication companion cuts, resolve effective 4-axis profiles with field-level provenance, and reconcile disk records into SQLite.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [...LIBRARY_ACTIONS],
          description: "Library operation to perform (default: series_list)"
        },
        cwd: {
          type: "string",
          description: "Optional workspace directory override (defaults to active workspace)"
        },
        seriesId: {
          type: "string",
          description: "Target series slug (used by series_get/update/archive, video_list filter, video_create, video_spawn_cut target fallback, and resolve_profile)"
        },
        videoId: {
          type: "string",
          description: "Target video slug (used by video_get/update/select/move/archive and resolve_profile)"
        },
        targetSeriesId: {
          type: "string",
          description: "Destination series slug for video_move or video_spawn_cut"
        },
        sourceVideoId: {
          type: "string",
          description: "Source video slug for video_spawn_cut (or optional lineage reference on video_create/video_update)"
        },
        id: {
          type: "string",
          description: "New lowercase ASCII slug for series_create, video_create, or video_spawn_cut (or target id alias for get/update/select/move/archive actions)"
        },
        name: {
          type: "string",
          description: "Display name for series_create or series_update"
        },
        title: {
          type: "string",
          description: "Display title for video_create, video_update, or video_spawn_cut"
        },
        description: {
          type: "string",
          description: "Optional series description for series_create or series_update"
        },
        extends: {
          type: ["string", "null"],
          description: "Optional single-parent series slug to inherit from (null clears inheritance on series_update)"
        },
        status: {
          type: "string",
          description: `Status value: series (${SERIES_STATUSES.join(" | ")}) or video (${VIDEO_STATUSES.join(" | ")})`
        },
        profileOverrides: {
          type: "object",
          description: "Sparse 4-axis profile override object ({ format, theme, medium, editorial }) merged on update or applied on create/spawn"
        },
        resetAxis: {
          type: "string",
          enum: ["format", "theme", "medium", "editorial"],
          description: "Axis whose override should be cleared (or scoped to resetField) on series_update or video_update"
        },
        resetField: {
          type: "string",
          description: "Optional dotted leaf field path inside resetAxis to clear (e.g. 'colors.accent' or 'fps'); requires resetAxis"
        },
        includeArchived: {
          type: "boolean",
          description: "Include archived series or videos in series_list / video_list (default: false)"
        },
        copyScript: {
          type: "boolean",
          description: "Copy source video script.json/SCRIPT.md as an independent draft when running video_spawn_cut (default: true)"
        },
        copyStoryboard: {
          type: "boolean",
          description: "Copy source video storyboard.json as an independent draft when running video_spawn_cut (default: true)"
        }
      }
    }
  }
];
