import { EXTRA_TOOL_DEFINITIONS } from "./tool-schemas-extras.js";
import { LIBRARY_TOOL_DEFINITIONS } from "./tool-schemas-library.js";
import { PIPELINE_TOOL_DEFINITIONS } from "./tool-schemas-pipeline.js";
import { PUBLISH_TOOL_DEFINITIONS } from "./tool-schemas-publish.js";
import { SCRIPT_TOOL_DEFINITIONS } from "./tool-schemas-script.js";

/**
 * JSON Schema tool definitions advertised via MCP tools/list.
 */
const BASE_TOOL_DEFINITIONS = [
  {
    name: "vct_doctor",
    description:
      "Check local video creation runtimes (Node, FFmpeg, ffprobe, Python, Whisper, librosa, yt-dlp, HyperFrames, Chrome/Edge, Blender, Higgs Audio v3) and workspace readiness.",
    inputSchema: {
      type: "object",
      properties: {}
    }
  },
  {
    name: "vct_brand",
    description:
      "Manage the 4-axis video profile (format, theme, medium, editorial + activeBundle) across workspace (.vct/profile.json), series, and video scopes, browse axes/bundles/themes, install themes from DESIGN.md/FRAME.md/local files, clone reference video axes, or export HyperFrames composition variables.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "get",
            "init",
            "set",
            "reset",
            "axes_list",
            "bundle_list",
            "theme_catalog",
            "install_theme",
            "clone_style",
            "export_hyperframes"
          ],
          description: "Profile/brand operation to perform (default: get)"
        },
        bundle: {
          type: "string",
          description: "Starter bundle ID when action is 'init' (e.g. neutral, creator, tech-promo, documentary, shorts-vertical, dev-technical)"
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
          description: "Format axis preset ID string or partial object override (aspectRatio, resolution, fps, maxDurationSec, safeZones, targetLufs)"
        },
        theme: {
          description: "Theme axis preset ID/installed slug or partial object override (source, colors, fonts, captions, borders, surfaces, fontAudit)"
        },
        medium: {
          description: "Medium axis preset ID string or partial object override (engine, runtime, motionGrammar, aestheticTags, etc.)"
        },
        editorial: {
          description: "Editorial axis preset ID string or partial object override (script, voiceover, pacing, sfx)"
        },
        config: {
          type: "object",
          description: "Optional profile patch object containing axis objects (format, theme, medium, editorial), name, or activeBundle"
        },
        referenceVideos: {
          type: "array",
          items: { type: "string" },
          description: "1 to 3 local video paths or URLs to probe when action is 'clone_style'"
        },
        applyAxes: {
          type: "array",
          items: { type: "string", enum: ["format", "theme", "editorial"] },
          description: "Subset of cloneable axes to apply from style_probe extractedAxes during 'clone_style' (default: ['format', 'theme', 'editorial']). Medium is only applied when applyMedium is true."
        },
        applyMedium: {
          type: "boolean",
          description: "Opt-in flag to also apply a heuristically matched medium preset from style_probe mediumHints during 'clone_style' (default: false)."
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
          description: "Intended viewer audience (starter presets: general-public, end-users, technical, experts; or custom description)"
        },
        language: {
          type: "string",
          description: "Optional project language code (ISO/BCP-47, e.g. en, es, fr, ja, zh, ar, hi)"
        },
        maxDurationSec: {
          type: ["number", "null"],
          description: "Optional maximum duration ceiling in seconds for preflight and Studio warnings (null means unlimited)"
        },
        source: {
          type: "string",
          description: "Theme source filter for theme_catalog ('all', 'builtin', 'installed', 'hyperframes-frame-preset', 'awesome-design-md') or install_theme source ('hyperframes-frame-preset', 'awesome-design-md', 'local')"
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
          description: "Persist and apply theme even when DESIGN.md extraction confidence is low (default: false)"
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
          description: "Apply installed theme to the target scope profile (workspace .vct/profile.json, series overrides, or video overrides based on scope; default: true)"
        },
        query: {
          type: "string",
          description: "Optional substring filter for action='theme_catalog'"
        },
        outPath: {
          type: "string",
          description: "Optional workspace file path to write starter HyperFrames HTML when action is 'export_hyperframes'"
        },
        title: {
          type: "string",
          description: "Optional composition title when action is 'export_hyperframes' (default: 'VCT Composition')"
        },
        compositionId: {
          type: "string",
          description: "Optional root composition id when action is 'export_hyperframes' (default: 'main')"
        },
        durationSec: {
          type: "number",
          description: "Optional starter composition duration in seconds when action is 'export_hyperframes' (default: 10)"
        },
        scope: {
          type: "string",
          enum: ["workspace", "series", "video"],
          description: "Target profile scope (default: 'workspace' for init/clone_style, active scope for get/set/install_theme/export_hyperframes)"
        },
        seriesId: {
          type: "string",
          description: "Optional series slug override (defaults to active series from .vct/workspace.json)"
        },
        videoId: {
          type: "string",
          description: "Optional video slug override (defaults to active video from .vct/workspace.json)"
        },
        resetAxis: {
          type: "string",
          enum: ["format", "theme", "medium", "editorial"],
          description: "Axis whose sparse override should be reset on series or video scope"
        },
        resetField: {
          type: "string",
          description: "Optional dotted leaf field path inside resetAxis to reset (e.g. 'colors.accent' or 'fps')"
        }
      }
    }
  },
  {
    name: "vct_learn",
    description:
      "Persist, list, update, remove, audit, or deduplicate dated video editing rules learned from timestamped user revision feedback.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["add", "list", "update", "remove", "audit", "dedup"],
          description: "Rule operation (default: list)"
        },
        scope: {
          type: "string",
          enum: ["project", "series", "global", "all"],
          description: "Rule scope (default: project for add, all for list/update/remove)"
        },
        seriesId: {
          type: "string",
          description: "Optional series slug for scope='series' (defaults to active series from .vct/workspace.json)"
        },
        category: {
          type: "string",
          description: "Rule category (e.g. captions, pacing, audio, layout, b-roll; defaults to 'general' on add, optional on update, unfiltered on list)"
        },
        timestamp: {
          type: ["string", "null"],
          description: "Optional video timestamp reference (e.g. '0:23'; pass '' or null on update to clear)"
        },
        rule: {
          type: "string",
          description: "Editing rule text when action is 'add' or 'update'"
        },
        id: {
          type: "integer",
          description: "Rule ID to target when action is 'update' or 'remove'"
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 500,
          description: "Maximum rules to return or scan (1-500; default: 50 for list, 500 for audit)"
        },
        removeIds: {
          type: "array",
          items: { type: "integer", minimum: 1 },
          description: "Explicit positive rule IDs to remove during action='dedup'"
        },
        confirm: {
          type: "boolean",
          description: "Must be true to authorize rule removal during action='dedup'"
        },
        nearDuplicateThreshold: {
          type: "number",
          minimum: 0,
          maximum: 1,
          description: "Optional Jaccard similarity threshold in [0, 1] for action='audit' near-duplicate detection (default: 0.72)"
        }
      }
    }
  },
  {
    name: "vct_probe",
    description:
      "Inspect a local video, audio, or image file via ffprobe and return duration, container format, resolution, fps, codecs, and audio channel details.",
    inputSchema: {
      type: "object",
      properties: {
        filePath: {
          type: "string",
          description: "Path to the local media file to probe"
        }
      },
      required: ["filePath"]
    }
  },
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
          description: "Optional target audience (starter presets: general-public, end-users, technical, experts; or any custom audience description)"
        },
        language: {
          type: "string",
          description: "Optional script language code (ISO/BCP-47, e.g. en, es, fr, ja, zh) for multilingual word/sentence analysis"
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
  ...LIBRARY_TOOL_DEFINITIONS,
  ...PIPELINE_TOOL_DEFINITIONS,
  ...SCRIPT_TOOL_DEFINITIONS,
  ...EXTRA_TOOL_DEFINITIONS,
  ...PUBLISH_TOOL_DEFINITIONS
];

const ASYNC_CAPABLE_TOOLS = new Set([
  "vct_render",
  "vct_voiceover",
  "vct_storyboard",
  "vct_transcribe",
  "vct_beat_sync",
  "vct_research",
  "vct_brand",
  "vct_qa",
  "vct_route",
  "vct_audio_mix",
  "vct_thumbnail",
  "vct_publish"
]);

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
      description: "Run in detached background mode and return jobId immediately for vct_status + schedule sleep/wake polling (recommended for long tasks)"
    };
    changed = true;
  }
  return changed ? { ...tool, inputSchema: { ...tool.inputSchema, properties: nextProps } } : tool;
});
