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
      "Get, initialize, update, list starter templates, or clone a style from 1-3 reference videos into .vct/brand-design-system.json and BRAND.md.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["get", "init", "set", "template_list", "clone_style"],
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
  {
    name: "vct_transcribe",
    description:
      "Transcribe spoken audio/video locally via Whisper, detect silences and repeated-phrase retakes, and generate .vct/transcripts artifacts (words.json, cuts.json, transcript.srt, filter_complex.txt).",
    inputSchema: {
      type: "object",
      properties: {
        inputPath: {
          type: "string",
          description: "Path to local audio or video file to transcribe"
        },
        language: {
          type: "string",
          description: "Optional ISO language code (e.g. en, hi, ur); auto-detected if omitted"
        },
        model: {
          type: "string",
          enum: ["tiny", "base", "small", "medium", "large-v3", "turbo"],
          description: "Whisper model size (defaults to config whisperModel)"
        },
        detectSilences: {
          type: "boolean",
          description: "Detect pauses longer than minSilenceMs (default: true)"
        },
        minSilenceMs: {
          type: "integer",
          description: "Minimum silence duration in ms to mark as a cut (defaults to config minSilenceMs)"
        },
        detectRetakes: {
          type: "boolean",
          description: "Detect repeated-phrase restarts and retakes (default: true)"
        }
      },
      required: ["inputPath"]
    }
  },
  {
    name: "vct_beat_sync",
    description:
      "Extract BPM, frame-aligned beat timestamps, downbeats, and onset markers from an audio or video file using librosa.",
    inputSchema: {
      type: "object",
      properties: {
        audioPath: {
          type: "string",
          description: "Path to local audio or video track"
        },
        fps: {
          type: "number",
          description: "Project FPS for frame alignment (defaults to active brand fps or config defaultFps)"
        },
        sensitivity: {
          type: "number",
          description: "Onset detection sensitivity between 0.1 and 1.0 (default: 0.5)"
        }
      },
      required: ["audioPath"]
    }
  },
  {
    name: "vct_storyboard",
    description:
      "Save or retrieve structured shot-by-shot storyboards, or generate labeled per-shot stills and FFmpeg/headless-browser contact sheets before full rendering.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["get", "save_shots", "contact_sheet"],
          description: "Storyboard action (default: get)"
        },
        mode: {
          type: "string",
          enum: ["stills", "contact_sheet"],
          description: "Output mode when rendering storyboard visuals (default: contact_sheet)"
        },
        shots: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              durationSec: { type: "number" },
              kind: { type: "string" },
              notes: { type: "string" },
              segmentId: { type: "string" },
              sourcePath: { type: "string" },
              videoPath: { type: "string" },
              htmlPath: { type: "string" },
              url: { type: "string" },
              imagePath: { type: "string" },
              timestampSec: { type: "number" }
            },
            required: ["title"]
          },
          description: "Shot list to save or render stills from"
        },
        videoPath: {
          type: "string",
          description: "Source video path when action is 'contact_sheet' without shots"
        },
        intervalSeconds: {
          type: "number",
          description: "Sampling interval in seconds for video contact_sheet (default: 2)"
        },
        columns: {
          type: "integer",
          description: "Contact sheet grid columns (default: 4)"
        },
        rows: {
          type: "integer",
          description: "Contact sheet grid rows (default: 3)"
        },
        tileWidth: {
          type: "integer",
          description: "Width of each tile in pixels (default: 320)"
        }
      }
    }
  },
  {
    name: "vct_qa",
    description:
      "Audit a rendered video against the active brand design system (resolution, fps), check audio loudness via FFmpeg volumedetect, and extract sample QA frames.",
    inputSchema: {
      type: "object",
      properties: {
        videoPath: {
          type: "string",
          description: "Path to the rendered video file to audit"
        },
        sampleCount: {
          type: "integer",
          description: "Number of evenly spaced PNG frames to extract into .vct/qa_frames/ (default: 4, 0 disables)"
        }
      },
      required: ["videoPath"]
    }
  },
  {
    name: "vct_route",
    description:
      "Recommend the optimal local video engine, runtime fallback, brand template, and curated style/shot presets, or browse the preset catalog.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["recommend", "list_presets", "get_preset"],
          description: "Routing operation (default: recommend)"
        },
        projectDir: {
          type: "string",
          description: "Optional project workspace directory override"
        },
        contentType: {
          type: "string",
          description: "Target video type (e.g. talking-head, saas-promo, documentary, 3d-physics, cgi-hardware, hand-painted-2d, pixel-vfx)"
        },
        aesthetic: {
          type: "string",
          description: "Desired visual aesthetic or style family (e.g. neo-noir, glassmorphism, watercolor, retro-crt, hologram)"
        },
        inputs: {
          description: "Input signals object (e.g. { hasTalkingHead, hasAudio, hasBlendFile }) or array of input file paths"
        },
        aspectRatio: {
          type: "string",
          enum: ["16:9", "9:16", "1:1", "4:5"],
          description: "Target aspect ratio (defaults to active brand aspectRatio or 16:9)"
        },
        category: {
          type: "string",
          enum: ["all", "brand-template", "style", "shot"],
          description: "Preset category filter for list_presets or get_preset"
        },
        engine: {
          type: "string",
          enum: ["ffmpeg", "hyperframes", "blender"],
          description: "Filter presets by compatible rendering engine"
        },
        tag: {
          type: "string",
          description: "Filter presets by tag"
        },
        query: {
          type: "string",
          description: "Free-text search filter for list_presets"
        },
        id: {
          type: "string",
          description: "Preset ID to retrieve when action is 'get_preset'"
        }
      }
    }
  },
  {
    name: "vct_render",
    description:
      "Execute a deterministic local video render across FFmpeg, HyperFrames, or Blender with brand/storyboard gates and optional JianYing/CapCut draft export.",
    inputSchema: {
      type: "object",
      properties: {
        engine: {
          type: "string",
          enum: ["ffmpeg", "hyperframes", "blender"],
          description: "Rendering engine (defaults to active project engine or config defaultEngine)"
        },
        projectDir: {
          type: "string",
          description: "Optional project workspace directory override"
        },
        entry: {
          type: "string",
          description: "Path to entry video, image, HyperFrames directory/.html composition, or .blend/.py Blender scene"
        },
        inputs: {
          type: "array",
          items: { type: "string" },
          description: "Optional array of input media files for FFmpeg multi-clip concatenation"
        },
        outPath: {
          type: "string",
          description: "Output MP4 path (defaults to .vct/renders/<name>.mp4)"
        },
        previewSeconds: {
          type: "number",
          description: "Short smoke-test duration in seconds (allows pre-storyboard smoke tests up to config.smokeTestSeconds)"
        },
        durationSec: {
          type: "number",
          description: "Target duration in seconds for image, HyperFrames, or Blender renders"
        },
        resolution: {
          type: "string",
          description: "Output WxH resolution (defaults to active brand resolution or config defaultResolution)"
        },
        fps: {
          type: "number",
          description: "Output frame rate (defaults to active brand fps or config defaultFps)"
        },
        composition: {
          type: "string",
          description: "Optional HyperFrames composition HTML path or name"
        },
        audioPath: {
          type: "string",
          description: "Optional audio track path (defaults to .vct/voiceover/voiceover.wav if present and useVoiceover is not false)"
        },
        captionsPath: {
          type: "string",
          description: "Optional SRT/ASS subtitle file to burn in with FFmpeg or link in JianYing draft (defaults to .vct/voiceover/captions.srt if present)"
        },
        storyboardPath: {
          type: "string",
          description: "Optional external compiled storyboard JSON path satisfying the storyboard gate"
        },
        useVoiceover: {
          type: "boolean",
          description: "Auto-attach .vct/voiceover/voiceover.wav and captions.srt when present on disk (default: true)"
        },
        exportJianying: {
          type: "boolean",
          description: "Generate a JianYing/CapCut draft directory alongside the rendered MP4 (default: false)"
        },
        jianyingName: {
          type: "string",
          description: "Optional draft folder name when exportJianying is true"
        }
      }
    }
  },
  {
    name: "vct_status",
    description:
      "Show Video Creation Toolkit workspace status, recent jobs, or inspect/tail/cancel a specific async background job by jobId.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["get", "list", "logs", "cancel"],
          description: "Status operation: 'list' (default, or 'get' when jobId is provided), 'get', 'logs', or 'cancel'"
        },
        jobId: { type: "integer", description: "Target job ID for action='get', 'logs', or 'cancel'" },
        tailLines: { type: "integer", description: "Trailing worker log lines to return (default: 25)" },
        tool: { type: "string", description: "Optional tool name filter when action='list'" },
        status: { type: "string", description: "Optional job status filter when action='list'" },
        limit: { type: "integer", description: "Maximum recent jobs to include when listing (default: 15, max: 200)" }
      }
    }
  },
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
