/**
 * JSON Schema tool definitions for pipeline, storyboard, QA, routing, render, and status tools.
 */
export const PIPELINE_TOOL_DEFINITIONS = [
  {
    name: "vct_transcribe",
    description:
      "Transcribe spoken audio/video locally via Whisper, detect silences and repeated-phrase retakes, and generate .vct/series/<seriesId>/videos/<videoId>/voiceover/transcripts artifacts (words.json, cuts.json, transcript.srt, filter_complex.txt).",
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
        },
        seriesId: {
          type: "string",
          description: "Optional series slug override (defaults to active series from .vct/workspace.json)"
        },
        videoId: {
          type: "string",
          description: "Optional video slug override (defaults to active video from .vct/workspace.json)"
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
          description: "Project FPS for frame alignment (defaults to active profile.format.fps or config defaultFps)"
        },
        sensitivity: {
          type: "number",
          description: "Onset detection sensitivity between 0.1 and 1.0 (default: 0.5)"
        },
        seriesId: {
          type: "string",
          description: "Optional series slug override (defaults to active series from .vct/workspace.json)"
        },
        videoId: {
          type: "string",
          description: "Optional video slug override (defaults to active video from .vct/workspace.json)"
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
          enum: ["get", "save_shots", "patch_shot", "contact_sheet"],
          description: "Storyboard action (default: get)"
        },
        shotId: {
          type: "string",
          description: "Target shotId/id/segmentId for action='patch_shot'"
        },
        id: {
          type: "string",
          description: "Alias for shotId when action='patch_shot'"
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
      "Audit a rendered video against EBU R128 loudness (LUFS, true peak dBTP), bt709 color space, resolution, fps, and duration bounds via lib/qa-media.js, run optional preflight checks, and extract sample QA frames.",
    inputSchema: {
      type: "object",
      properties: {
        videoPath: {
          type: "string",
          description: "Path to the rendered video file to audit (optional when mode='preflight')"
        },
        mode: {
          type: "string",
          enum: ["full", "preflight"],
          description: "QA mode: 'full' media + frame audit (default) or 'preflight' only"
        },
        includePreflight: {
          type: "boolean",
          description: "Include runPreflight workspace checks during mode='full' (default: false)"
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
          description: "Number of evenly spaced PNG frames to extract into .vct/series/<seriesId>/videos/<videoId>/qa_frames/ (default: 4, 0 disables)"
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
    name: "vct_route",
    description:
      "Recommend the optimal local video engine, runtime fallback, suggested bundle, matched mediums (25 presets), and shot recipes using the 4-axis profile + activeBundle, browse presets, resolve a theme slug, or search/install 400+ HyperFrames registry items.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["recommend", "list_presets", "get_preset", "registry_search", "registry_add"],
          description: "Routing or registry operation (default: recommend)"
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
          enum: ["16:9", "9:16", "1:1", "4:5", "21:9"],
          description: "Target aspect ratio (defaults to active profile.format.aspectRatio or 16:9)"
        },
        themeSlug: {
          type: "string",
          description: "Optional catalog theme slug to resolve from installed themes, built-in presets, HyperFrames frame-presets, or awesome-design-md"
        },
        category: {
          type: "string",
          enum: ["all", "format", "theme", "medium", "editorial", "bundle", "shot"],
          description: "Preset category filter for list_presets or get_preset"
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
          description: "Free-text search filter for list_presets or English intent query for registry_search"
        },
        id: {
          type: "string",
          description: "Preset ID to retrieve when action is 'get_preset', or single registry item name/tag fallback for 'registry_add' when names is omitted"
        },
        type: {
          type: "string",
          enum: ["block", "component"],
          description: "HyperFrames registry item type filter for registry_search ('block' or 'component')"
        },
        onDevice: {
          type: "boolean",
          description: "Enable HyperFrames on-device semantic search for registry_search (default: false; opt-in only, downloads ~33 MB model on first use)"
        },
        limit: {
          type: "integer",
          description: "Maximum HyperFrames registry items to return for registry_search (1-200, default: 25)"
        },
        names: {
          type: "array",
          items: { type: "string" },
          description: "Registry item name(s) or tag(s) to install into the workspace when action is 'registry_add'"
        },
        vars: {
          type: "object",
          description: "Optional JSON variable overrides to bake into the registry_add mount snippet"
        },
        force: {
          type: "boolean",
          description: "Overwrite locally modified files when action is 'registry_add' (default: false)"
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
          description: "Optional audio track path (defaults to .vct/series/<seriesId>/videos/<videoId>/voiceover/voiceover.wav if present and useVoiceover is not false)"
        },
        captionsPath: {
          type: "string",
          description: "Optional SRT/ASS subtitle file to burn in with FFmpeg or link in JianYing draft (defaults to .vct/series/<seriesId>/videos/<videoId>/voiceover/captions.srt if present)"
        },
        storyboardPath: {
          type: "string",
          description: "Optional external compiled storyboard JSON path satisfying the storyboard gate"
        },
        useVoiceover: {
          type: "boolean",
          description: "Auto-attach .vct/series/<seriesId>/videos/<videoId>/voiceover/voiceover.wav and captions.srt when present on disk (default: true)"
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
        seriesId: { type: "string", description: "Optional series slug filter when action='list'" },
        videoId: { type: "string", description: "Optional video slug filter when action='list'" },
        limit: { type: "integer", description: "Maximum recent jobs to include when listing (default: 15, max: 200)" }
      }
    }
  }
];
