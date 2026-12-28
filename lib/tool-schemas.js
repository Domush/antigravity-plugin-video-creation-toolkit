import { AUDIO_TOOL_DEFINITIONS } from "./tool-schemas-audio.js";
import { LIBRARY_TOOL_DEFINITIONS } from "./tool-schemas-library.js";
import { PIPELINE_TOOL_DEFINITIONS } from "./tool-schemas-pipeline.js";
import { PUBLISH_TOOL_DEFINITIONS } from "./tool-schemas-publish.js";
import { SCRIPT_TOOL_DEFINITIONS } from "./tool-schemas-script.js";
import { BRAND_ACTIONS } from "./tools-brand.js";
import { SYSTEM_ACTIONS } from "./tools-system.js";

/**
 * Exact set of 7 async-capable MCP tools in VCT v4.0.0.
 */
export const ASYNC_CAPABLE_TOOLS = Object.freeze(new Set([
  "vct_brand",
  "vct_research",
  "vct_audio",
  "vct_storyboard",
  "vct_qa",
  "vct_render",
  "vct_publish"
]));

/**
 * JSON Schema definitions for the 10 consolidated MCP tools advertised via tools/list.
 */
const BASE_TOOL_DEFINITIONS = [
  {
    name: "vct_system",
    description:
      "Check local video creation runtimes and workspace readiness (doctor), inspect workspace status and recent jobs (job_list), or inspect/tail/cancel detached async background jobs (job_get, job_logs, job_cancel).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: [...SYSTEM_ACTIONS],
          description: "System operation: doctor, job_get, job_list, job_logs, or job_cancel"
        },
        jobId: { type: "integer", description: "Target job ID for job_get, job_logs, or job_cancel" },
        tailLines: { type: "integer", description: "Trailing worker log lines to return (default: 25)" },
        tool: { type: "string", description: "Optional tool name filter when action='job_list'" },
        status: { type: "string", description: "Optional job status filter when action='job_list'" },
        seriesId: { type: "string", description: "Optional series slug filter when action='job_list'" },
        videoId: { type: "string", description: "Optional video slug filter when action='job_list'" },
        limit: { type: "integer", description: "Maximum recent jobs to include when action='job_list' (default: 15, max: 200)" }
      }
    }
  },
  {
    name: "vct_brand",
    description:
      "Manage the 4-axis video profile (format, theme, medium, editorial + activeBundle) across workspace, series, and video scopes, browse/install themes, clone reference styles, export HyperFrames variables, and manage dated learned editing rules (rule_add, rule_list, rule_update, rule_remove, rule_audit, rule_dedup).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: [...BRAND_ACTIONS],
          description: "Brand/profile or learned-rule operation to perform"
        },
        bundle: {
          type: "string",
          description: "Starter bundle ID when action='init' or 'reset'"
        },
        name: {
          type: "string",
          description: "Optional profile display name override"
        },
        activeBundle: {
          type: ["string", "null"],
          description: "Optional bundle pointer label to record on the profile"
        },
        format: {
          description: "Format axis preset ID string or partial object override"
        },
        theme: {
          description: "Theme axis preset ID/installed slug or partial object override"
        },
        medium: {
          description: "Medium axis preset ID string or partial object override"
        },
        editorial: {
          description: "Editorial axis preset ID string or partial object override"
        },
        config: {
          type: "object",
          description: "Optional profile patch object containing axis objects, name, or activeBundle"
        },
        referenceVideos: {
          type: "array",
          items: { type: "string" },
          description: "1 to 3 local video paths or URLs to probe when action='clone_style'"
        },
        applyAxes: {
          type: "array",
          items: { type: "string", enum: ["format", "theme", "editorial"] },
          description: "Subset of cloneable axes to apply during action='clone_style'"
        },
        applyMedium: {
          type: "boolean",
          description: "Opt-in flag to apply a heuristically matched medium preset during action='clone_style' (default: false)"
        },
        sourceVideos: {
          type: "array",
          items: { type: "string" },
          description: "Optional reference video URLs or paths associated with init/set"
        },
        activeEngine: {
          type: "string",
          enum: ["ffmpeg", "hyperframes", "blender"],
          description: "Optional default rendering engine to associate with the project"
        },
        targetAudience: {
          type: "string",
          description: "Intended viewer audience preset or custom description"
        },
        language: {
          type: "string",
          description: "Optional project language code (ISO/BCP-47)"
        },
        maxDurationSec: {
          type: ["number", "null"],
          description: "Optional maximum duration ceiling in seconds (null means unlimited)"
        },
        source: {
          type: "string",
          description: "Theme source filter for theme_catalog or source type for install_theme"
        },
        slug: {
          type: "string",
          description: "Theme slug for action='install_theme'"
        },
        localFilePath: {
          type: "string",
          description: "Workspace DESIGN.md/FRAME.md/JSON path for install_theme when source='local'"
        },
        fontMode: {
          type: "string",
          enum: ["download", "map", "passthrough"],
          description: "Font resolution strategy for action='install_theme' (default: 'download')"
        },
        overrides: {
          type: "object",
          description: "Optional custom theme token overrides for action='install_theme'"
        },
        allowLowConfidence: {
          type: "boolean",
          description: "Persist/apply theme even when extraction confidence is low (default: false)"
        },
        strictDownload: {
          type: "boolean",
          description: "Fail install_theme if font download fails in fontMode='download' (default: false)"
        },
        forceRefresh: {
          type: "boolean",
          description: "Bypass cache for theme_catalog or install_theme (default: false)"
        },
        applyToProfile: {
          type: "boolean",
          description: "Apply installed theme to target scope profile (default: true)"
        },
        query: {
          type: "string",
          description: "Optional substring filter for action='theme_catalog'"
        },
        outPath: {
          type: "string",
          description: "Optional workspace path to write starter HyperFrames HTML for action='export_hyperframes'"
        },
        title: {
          type: "string",
          description: "Optional composition title for action='export_hyperframes'"
        },
        compositionId: {
          type: "string",
          description: "Optional root composition id for action='export_hyperframes'"
        },
        durationSec: {
          type: "number",
          description: "Optional starter composition duration in seconds for action='export_hyperframes'"
        },
        scope: {
          type: "string",
          enum: ["workspace", "series", "video", "project", "global", "all"],
          description: "Target scope: workspace/series/video for profile actions; project/series/global/all for rule_* actions"
        },
        seriesId: {
          type: "string",
          description: "Optional series slug override (defaults to active series)"
        },
        videoId: {
          type: "string",
          description: "Optional video slug override (defaults to active video)"
        },
        resetAxis: {
          type: "string",
          enum: ["format", "theme", "medium", "editorial"],
          description: "Axis whose sparse override should be reset on series or video scope"
        },
        resetField: {
          type: "string",
          description: "Optional dotted leaf field path inside resetAxis to reset"
        },
        category: {
          type: "string",
          description: "Rule category for rule_* actions (e.g. captions, pacing, audio, layout, b-roll)"
        },
        timestamp: {
          type: ["string", "null"],
          description: "Optional video timestamp reference for rule_add/rule_update (e.g. '0:23')"
        },
        rule: {
          type: "string",
          description: "Editing rule text for rule_add or rule_update"
        },
        id: {
          type: "integer",
          description: "Rule ID to target for rule_update or rule_remove"
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 500,
          description: "Maximum rules to return or scan (1-500; default: 50 for rule_list, 500 for rule_audit)"
        },
        removeIds: {
          type: "array",
          items: { type: "integer", minimum: 1 },
          description: "Explicit positive rule IDs to remove during action='rule_dedup'"
        },
        confirm: {
          type: "boolean",
          description: "Must be true to authorize rule removal during action='rule_dedup'"
        },
        nearDuplicateThreshold: {
          type: "number",
          minimum: 0,
          maximum: 1,
          description: "Optional Jaccard similarity threshold in [0, 1] for action='rule_audit' (default: 0.72)"
        }
      }
    }
  },
  ...LIBRARY_TOOL_DEFINITIONS,
  {
    name: "vct_research",
    description:
      "Scan YouTube channels for outlier videos, download video/Reel/TikTok clips with contact sheets, fetch transcripts, or analyze spoken scripts.",
    inputSchema: {
      type: "object",
      properties: {
        mode: {
          type: "string",
          enum: ["video", "channel", "transcript", "script_check"],
          description: "Research mode (default: video)"
        },
        url: {
          type: "string",
          description: "YouTube video/channel URL or ID, or Reel/TikTok URL"
        },
        lang: {
          type: "string",
          description: "Preferred caption language code (default: en)"
        },
        days: {
          type: "integer",
          description: "Lookback window in days for channel outlier scans (default: 90)"
        },
        maxItems: {
          type: "integer",
          description: "Maximum recent videos to analyze in channel mode (default: 20)"
        },
        includeContactSheet: {
          type: "boolean",
          description: "Download video and generate an FFmpeg contact sheet PNG via yt_research.py (default: false)"
        },
        scriptPath: {
          type: "string",
          description: "Path to a local script file for script_check"
        },
        text: {
          type: "string",
          description: "Inline script text for script_check when scriptPath is omitted"
        },
        targetAudience: {
          type: "string",
          description: "Optional target audience preset or custom description"
        },
        language: {
          type: "string",
          description: "Optional script language code (ISO/BCP-47) for multilingual analysis"
        },
        maxSentenceWords: {
          type: "integer",
          description: "Optional long-sentence threshold in words (default: 40; pass 0 to disable)"
        },
        save: {
          type: "boolean",
          description: "Save fetched metadata and transcript into .vct/research/ (default: false)"
        },
        seriesId: {
          type: "string",
          description: "Optional series slug override (defaults to active series from .vct/workspace.json)"
        },
        videoId: {
          type: "string",
          description: "Optional video slug override (defaults to active video from .vct/workspace.json)"
        }
      }
    }
  },
  ...SCRIPT_TOOL_DEFINITIONS,
  ...AUDIO_TOOL_DEFINITIONS,
  ...PIPELINE_TOOL_DEFINITIONS,
  ...PUBLISH_TOOL_DEFINITIONS
];

export const TOOL_DEFINITIONS = BASE_TOOL_DEFINITIONS.map((tool) => {
  const props = tool?.inputSchema?.properties || {};
  const nextProps = { ...props };
  let changed = false;

  if (!Object.hasOwn(nextProps, "projectDir")) {
    nextProps.projectDir = { type: "string", description: "Optional project workspace directory override (defaults to active workspace)" };
    changed = true;
  }
  if (ASYNC_CAPABLE_TOOLS.has(tool.name) && !Object.hasOwn(nextProps, "async")) {
    nextProps.async = {
      type: "boolean",
      description: 'Run in detached background mode and return jobId immediately for vct_system({ action: "job_get", jobId }) + schedule sleep/wake polling (recommended for long tasks)'
    };
    changed = true;
  }
  return changed ? { ...tool, inputSchema: { ...tool.inputSchema, properties: nextProps } } : tool;
});
