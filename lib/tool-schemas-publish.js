/**
 * Strict JSON Schema definition for the project-agnostic `vct_publish` MCP tool.
 */

export const PUBLISH_ACTIONS = Object.freeze([
  "draft_metadata",
  "upload",
  "sync_status"
]);

export const PUBLISH_PRIVACY_VALUES = Object.freeze([
  "private",
  "unlisted",
  "public"
]);

export const PUBLISH_TOOL_DEFINITIONS = [
  {
    name: "vct_publish",
    description:
      "Draft YouTube publishing metadata (title, description, chapters, tags) from active video artifacts, upload rendered videos using strict race-free ordering (private upload -> processing poll -> thumbnail <= 2 MiB -> playlist -> final status/schedule), and batch-sync live video privacy/schedule statuses in chunks of 50.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        action: {
          type: "string",
          enum: [...PUBLISH_ACTIONS],
          description: "Publishing operation to perform (default: draft_metadata)"
        },
        seriesId: {
          type: "string",
          description: "Optional series slug override (defaults to active workspace series)"
        },
        videoId: {
          type: "string",
          description: "Optional video slug override (defaults to active workspace video)"
        },
        videoPath: {
          type: "string",
          description: "Workspace-contained path to the rendered MP4 file for action='upload' (not required when resumeVideoId is set)"
        },
        thumbnailPath: {
          type: "string",
          description: "Optional workspace-contained path to a PNG/JPEG thumbnail (<= 2 MiB) for action='upload'"
        },
        title: {
          type: "string",
          description: "Optional title override for action='upload' (defaults to drafted metadata title)"
        },
        description: {
          type: "string",
          description: "Optional description override for action='upload' (defaults to drafted metadata description)"
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Optional tag list override for action='upload'"
        },
        categoryId: {
          type: "string",
          description: "Optional YouTube category ID (default: '22')"
        },
        privacyStatus: {
          type: "string",
          enum: [...PUBLISH_PRIVACY_VALUES],
          description: "Target final privacy status for action='upload' (default: 'private')"
        },
        publishAt: {
          type: "string",
          description: "Optional future ISO-8601 schedule timestamp for action='upload' (video remains private until live)"
        },
        playlistId: {
          type: "string",
          description: "Optional target YouTube playlist ID for action='upload'"
        },
        playlistTitle: {
          type: "string",
          description: "Optional target YouTube playlist title resolved on the channel when playlistId is omitted"
        },
        resumeVideoId: {
          type: "string",
          description: "Optional existing YouTube video ID to resume post-upload steps (processing wait, thumbnail, playlist, status)"
        },
        waitForProcessing: {
          type: "boolean",
          description: "Wait for YouTube video processing to finish before thumbnail and status steps (default: true)"
        },
        processingTimeoutMs: {
          type: "number",
          minimum: 0,
          description: "Maximum milliseconds to poll video processing status (default: 600000)"
        },
        processingPollIntervalMs: {
          type: "number",
          minimum: 0,
          description: "Milliseconds between processing status polls (default: 15000)"
        },
        containsSyntheticMedia: {
          type: "boolean",
          description: "Declare altered or synthetic media disclosure flag on upload (default: false)"
        },
        publishingProfile: {
          type: "object",
          additionalProperties: false,
          description: "Optional caller-supplied publishing defaults for metadata drafting",
          properties: {
            defaultPrivacy: { type: "string", enum: [...PUBLISH_PRIVACY_VALUES] },
            defaultTags: { type: "array", items: { type: "string" } },
            categoryId: { type: "string" },
            defaultLanguage: { type: "string" },
            defaultAudioLanguage: { type: "string" },
            descriptionFooter: { type: "string" },
            containsSyntheticMedia: { type: "boolean" },
            playlistId: { type: "string" },
            playlistTitle: { type: "string" },
            maxTitleLength: { type: "integer", minimum: 1, maximum: 100 },
            maxDescriptionLength: { type: "integer", minimum: 1, maximum: 5000 }
          }
        },
        videoIds: {
          type: "array",
          items: { type: "string", minLength: 1 },
          minItems: 1,
          description: "Non-empty array of YouTube video IDs to query for action='sync_status'"
        },
        accessToken: {
          type: "string",
          description: "Optional OAuth2 access token override (never read when dryRun=true)"
        },
        dryRun: {
          type: "boolean",
          description: "Validate inputs and return the ordered publish plan with zero API calls, secret reads, or writes (default: false)"
        },
        async: {
          type: "boolean",
          description: "Enqueue action='upload' as a background job and return jobId immediately (default: false)"
        }
      }
    }
  }
];
