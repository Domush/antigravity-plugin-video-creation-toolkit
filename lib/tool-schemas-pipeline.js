import { QA_ACTIONS, STORYBOARD_ACTIONS } from "./tools-media.js";

/**
 * JSON Schema tool definitions for the consolidated `vct_storyboard`, `vct_qa`, and `vct_render` MCP tools.
 */
export const PIPELINE_TOOL_DEFINITIONS = [
  {
    name: "vct_storyboard",
    description:
      "Save, retrieve, patch, and render shot-by-shot storyboards/contact sheets, recommend engines/mediums/shot recipes from the 4-axis profile, browse presets, search/install 400+ HyperFrames registry blocks/components, or score and extract the sharpest video thumbnail PNG.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: [...STORYBOARD_ACTIONS],
          description:
            "Storyboard/routing/thumbnail operation: get, save_shots, patch_shot, contact_sheet, route_recommend, preset_list, preset_get, registry_search, registry_add, or thumbnail_score"
        },
        shotId: {
          type: "string",
          description: "Target shotId/id/segmentId for action='patch_shot'"
        },
        id: {
          type: "string",
          description: "Shot ID alias (patch_shot), preset ID (preset_get), or registry item fallback (registry_add)"
        },
        index: {
          type: "integer",
          description: "1-based shot index for action='patch_shot' when shotId is omitted"
        },
        patch: {
          type: "object",
          description: "Shot fields to update for action='patch_shot'"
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
              id: { type: "string" },
              shotId: { type: "string" },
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
          description: "Source video path for contact_sheet (without shots) or thumbnail_score"
        },
        outPath: {
          type: "string",
          description: "Output PNG path for action='thumbnail_score' (defaults to video thumbnail.png)"
        },
        sampleCount: {
          type: "integer",
          description: "Number of candidate frames to sample for action='thumbnail_score' (3-20, default: 8)"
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
        },
        contentType: {
          type: "string",
          description: "Target video type for action='route_recommend' (e.g. talking-head, saas-promo, documentary)"
        },
        aesthetic: {
          type: "string",
          description: "Desired visual aesthetic or style family for action='route_recommend'"
        },
        inputs: {
          description: "Input signals object or array of input file paths for action='route_recommend'"
        },
        aspectRatio: {
          type: "string",
          enum: ["16:9", "9:16", "1:1", "4:5", "21:9"],
          description: "Target aspect ratio for action='route_recommend'"
        },
        themeSlug: {
          type: "string",
          description: "Optional catalog theme slug to resolve during action='route_recommend'"
        },
        category: {
          type: "string",
          enum: ["all", "format", "theme", "medium", "editorial", "bundle", "shot"],
          description: "Preset category filter for preset_list or preset_get"
        },
        engine: {
          type: "string",
          enum: ["ffmpeg", "hyperframes", "blender"],
          description: "Filter presets by compatible rendering engine"
        },
        tag: {
          type: "string",
          description: "Filter presets or HyperFrames registry items by tag"
        },
        query: {
          type: "string",
          description: "Free-text search filter for preset_list or registry_search"
        },
        type: {
          type: "string",
          enum: ["block", "component"],
          description: "HyperFrames registry item type filter for registry_search"
        },
        onDevice: {
          type: "boolean",
          description: "Enable on-device semantic search for registry_search (default: false)"
        },
        limit: {
          type: "integer",
          description: "Maximum HyperFrames registry items to return for registry_search (1-200, default: 25)"
        },
        names: {
          type: "array",
          items: { type: "string" },
          description: "Registry item name(s) or tag(s) to install when action='registry_add'"
        },
        vars: {
          type: "object",
          description: "Optional JSON variable overrides to bake into the registry_add mount snippet"
        },
        force: {
          type: "boolean",
          description: "Overwrite locally modified files when action='registry_add' (default: false)"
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
  {
    name: "vct_qa",
    description:
      "Inspect local media files via ffprobe (probe), audit rendered videos against EBU R128 loudness, bt709 color space, resolution, fps, and duration bounds with sample QA frames (qa), or run workspace preflight checks (preflight).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: [...QA_ACTIONS],
          description: "QA operation: probe (ffprobe inspection, sync-only), qa (full media + frame audit), or preflight (workspace checks)"
        },
        filePath: {
          type: "string",
          description: "Path to the local media file to inspect when action='probe'"
        },
        videoPath: {
          type: "string",
          description: "Path to the rendered video file to audit (required for action='qa', optional for action='preflight')"
        },
        includePreflight: {
          type: "boolean",
          description: "Include runPreflight workspace checks during action='qa' (default: false)"
        },
        expectedResolution: {
          type: "string",
          description: "Expected WxH resolution override (defaults to active profile.format.resolution)"
        },
        minDurationSec: {
          type: "number",
          description: "Optional minimum duration bound in seconds"
        },
        maxDurationSec: {
          type: "number",
          description: "Optional maximum duration bound in seconds (defaults to active profile.format.maxDurationSec)"
        },
        targetLufs: {
          type: "number",
          description: "Target integrated loudness in LUFS (defaults to active profile.format.targetLufs or -14)"
        },
        lufsTolerance: {
          type: "number",
          description: "Acceptable LUFS deviation tolerance (default: 1.5)"
        },
        maxTruePeakDb: {
          type: "number",
          description: "Maximum true peak ceiling in dBTP (default: -1.0)"
        },
        requireAudio: {
          type: "boolean",
          description: "Fail QA if no audio stream is present (default: true)"
        },
        sampleCount: {
          type: "integer",
          description: "Number of evenly spaced PNG frames to extract into qa_frames/ (default: 4, 0 disables)"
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
  {
    name: "vct_render",
    description:
      "Execute a deterministic local video render across FFmpeg, HyperFrames, or Blender with profile/storyboard gates and optional JianYing/CapCut draft export.",
    inputSchema: {
      type: "object",
      properties: {
        engine: {
          type: "string",
          enum: ["ffmpeg", "hyperframes", "blender"],
          description: "Rendering engine (defaults to active project engine or config defaultEngine)"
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
          description: "Output MP4 path (defaults to .vct/series/<seriesId>/videos/<videoId>/renders/<name>.mp4)"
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
          description: "Output WxH resolution (defaults to active profile.format.resolution or config defaultResolution)"
        },
        fps: {
          type: "number",
          description: "Output frame rate (defaults to active profile.format.fps or config defaultFps)"
        },
        composition: {
          type: "string",
          description: "Optional HyperFrames composition HTML path or name"
        },
        audioPath: {
          type: "string",
          description: "Optional audio track path (defaults to voiceover/voiceover.wav if present and useVoiceover is not false)"
        },
        captionsPath: {
          type: "string",
          description: "Optional SRT/ASS subtitle file to burn in with FFmpeg or link in JianYing draft"
        },
        storyboardPath: {
          type: "string",
          description: "Optional external compiled storyboard JSON path satisfying the storyboard gate"
        },
        useVoiceover: {
          type: "boolean",
          description: "Auto-attach voiceover.wav and captions.srt when present on disk (default: true)"
        },
        exportJianying: {
          type: "boolean",
          description: "Generate a JianYing/CapCut draft directory alongside the rendered MP4 (default: false)"
        },
        jianyingName: {
          type: "string",
          description: "Optional draft folder name when exportJianying is true"
        },
        skipPreflight: {
          type: "boolean",
          description: "Explicitly bypass pre-render runPreflight validation checks (default: false)"
        },
        musicPath: {
          type: "string",
          description: "Optional background music track path to mix and sidechain-duck under voiceover before muxing"
        },
        sfxCues: {
          type: "array",
          description: "Optional SFX cues ({ path, atSec, gainDb }) mixed into the voiceover master before muxing",
          items: {
            type: "object",
            properties: {
              path: { type: "string" },
              atSec: { type: "number" },
              gainDb: { type: "number" }
            },
            required: ["path"]
          }
        },
        bgmGainDb: {
          type: "number",
          description: "Optional music bed gain in dB before sidechain ducking (default: -14)"
        },
        targetLufs: {
          type: "number",
          description: "Optional target loudness in LUFS when mastering audio during render"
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
  }
];
