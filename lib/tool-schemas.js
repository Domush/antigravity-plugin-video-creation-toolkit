import { PIPELINE_TOOL_DEFINITIONS } from "./tool-schemas-pipeline.js";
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
      "Get, initialize, update, list starter templates, clone a style from 1-3 reference videos, or export live-editable HyperFrames composition variables into a starter index.html.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["get", "init", "set", "template_list", "clone_style", "export_hyperframes"],
          description: "Brand operation to perform (default: get)"
        },
        templateId: {
          type: "string",
          enum: ["neutral", "creator", "tech-promo", "documentary", "shorts-vertical", "dev-technical"],
          description: "Starter template ID when action is 'init'"
        },
        config: {
          type: "object",
          description: "Brand configuration object or partial overrides (colors, fonts, captions, pacing, sfx, script, voiceover, resolution, fps)"
        },
        referenceVideos: {
          type: "array",
          items: { type: "string" },
          description: "1 to 3 local video paths or URLs to probe and clone into a brand design system when action is 'clone_style'"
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
          description: "Intended viewer audience (starter presets: general-public, end-users, technical, experts; or any custom audience description; defaults to end-users)"
        },
        language: {
          type: "string",
          description: "Optional project language code (ISO/BCP-47, e.g. en, es, fr, ja, zh, ar, hi)"
        },
        maxDurationSec: {
          type: "number",
          description: "Optional maximum duration ceiling in seconds for preflight and Studio warnings (null/omitted means unlimited)"
        },
        outPath: {
          type: "string",
          description: "Optional workspace file path to write the starter HyperFrames HTML scaffold when action is 'export_hyperframes' (for example, 'index.html')"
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
        }
      }
    }
  },
  {
    name: "vct_learn",
    description:
      "Persist, list, or remove dated video editing rules learned from timestamped user revision feedback.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["add", "list", "remove"],
          description: "Rule operation (default: list)"
        },
        scope: {
          type: "string",
          enum: ["project", "global", "all"],
          description: "Rule scope (default: project for add, all for list; 'all' is valid only for list)"
        },
        category: {
          type: "string",
          description: "Rule category (e.g. captions, pacing, audio, layout, b-roll; defaults to 'general' on add, unfiltered on list)"
        },
        timestamp: {
          type: "string",
          description: "Optional video timestamp reference (e.g. '0:23')"
        },
        rule: {
          type: "string",
          description: "Editing rule text to persist when action is 'add'"
        },
        id: {
          type: "integer",
          description: "Rule ID to remove when action is 'remove'"
        },
        limit: {
          type: "integer",
          description: "Maximum rules to return when listing (default: 50)"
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
        }
      }
    }
  },
  ...PIPELINE_TOOL_DEFINITIONS,
  ...SCRIPT_TOOL_DEFINITIONS
];

const ASYNC_CAPABLE_TOOLS = new Set(["vct_render", "vct_voiceover", "vct_storyboard", "vct_transcribe", "vct_beat_sync", "vct_research", "vct_brand"]);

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
