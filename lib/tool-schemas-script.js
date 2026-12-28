import { SCRIPT_ACTIONS } from "./tools-script.js";

/**
 * JSON Schema tool definition for the consolidated `vct_script` MCP tool
 * (spoken script authoring, storyboard conversion, timeline resolution, word alignment, and caption chunking).
 */
export const SCRIPT_TOOL_DEFINITIONS = [
  {
    name: "vct_script",
    description:
      "Author, validate, patch, and convert spoken video scripts into storyboards, resolve frame-accurate timelines from storyboard/script/voiceover/Whisper data, align canonical display tokens to Whisper timestamps, or build compact caption chunks.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: [...SCRIPT_ACTIONS],
          description:
            "Script or timeline operation: get, save, patch_segment, to_storyboard, timeline_resolve, align_words, or caption_chunks"
        },
        title: {
          type: "string",
          description: "Script title when saving, or segment title override when patching a segment"
        },
        segments: {
          type: "array",
          description: "Ordered array of agent-authored script segments for action='save'",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Optional stable segment ID (defaults to seg_01, seg_02, ...)" },
              title: { type: "string", description: "Beat or section title" },
              text: { type: "string", description: "Spoken voiceover text for this segment" },
              visualCue: { type: "string", description: "Optional visual direction or B-roll cue" },
              shotKind: { type: "string", description: "Optional storyboard shot kind (e.g. talking-head, hyperframes, title)" },
              pauseAfterMs: { type: "integer", description: "Optional pause after this segment in milliseconds (0-30000)" },
              pronunciationHints: {
                type: "object",
                description: "Optional map of term -> phonetic pronunciation hint for TTS"
              }
            },
            required: ["title", "text"]
          }
        },
        notes: {
          type: "string",
          description: "Optional project-level script notes"
        },
        targetWpm: {
          type: "number",
          description: "Optional words-per-minute pacing override (60-300; defaults to profile.editorial.script.targetWpm or 150)"
        },
        targetAudience: {
          type: "string",
          description: "Intended viewer audience (starter presets or custom description)"
        },
        language: {
          type: "string",
          description: "Optional script language code (ISO/BCP-47, e.g. en, es, fr, ja, zh)"
        },
        segmentId: {
          type: "string",
          description: "Target segment ID for action='patch_segment'"
        },
        index: {
          type: "integer",
          description: "1-based segment index for action='patch_segment' when segmentId is omitted"
        },
        patch: {
          type: "object",
          description: "Fields to update on the targeted segment (title, text, visualCue, shotKind, pauseAfterMs, pronunciationHints)"
        },
        text: {
          type: "string",
          description: "Optional top-level spoken text override for action='patch_segment'"
        },
        visualCue: {
          type: "string",
          description: "Optional top-level visual cue override for action='patch_segment'"
        },
        shotKind: {
          type: "string",
          description: "Optional top-level shot kind override for action='patch_segment'"
        },
        pauseAfterMs: {
          type: "integer",
          description: "Optional top-level pauseAfterMs override for action='patch_segment'"
        },
        pronunciationHints: {
          type: "object",
          description: "Optional top-level pronunciationHints override for action='patch_segment'"
        },
        syncVoiceoverDurations: {
          type: "boolean",
          description: "When converting to storyboard, use exact durations from voiceover/manifest.json if available (default: true)"
        },
        storyboard: {
          type: "object",
          description: "Optional storyboard object override for action='timeline_resolve'"
        },
        script: {
          type: "object",
          description: "Optional script object override for action='timeline_resolve'"
        },
        voiceoverManifest: {
          type: "object",
          description: "Optional voiceover manifest object override for action='timeline_resolve'"
        },
        wordsData: {
          description: "Optional Whisper words payload override for action='timeline_resolve'"
        },
        fps: {
          type: "number",
          description: "Timeline frame rate for action='timeline_resolve' (defaults to profile.format.fps or 30)"
        },
        tailPadSec: {
          type: "number",
          description: "Extra trailing hold seconds on final shot for action='timeline_resolve' (default: 0.25)"
        },
        maxWordsPerCaption: {
          type: "integer",
          description: "Words per caption group for action='timeline_resolve' (default: 3)"
        },
        displayText: {
          type: "string",
          description: "Canonical display narration text for action='align_words'"
        },
        segmentWords: {
          type: "array",
          description: "Whisper timed words within the segment window for action='align_words'"
        },
        segStartSec: {
          type: "number",
          description: "Segment start timestamp in seconds for action='align_words'"
        },
        segEndSec: {
          type: "number",
          description: "Segment end timestamp in seconds for action='align_words'"
        },
        words: {
          type: "array",
          description: "Timed words array for action='caption_chunks'"
        },
        maxWordsPerGroup: {
          type: "integer",
          description: "Max words per caption chunk for action='caption_chunks' (1-8, default: 3)"
        },
        highlightWords: {
          type: "array",
          items: { type: "string" },
          description: "Words to flag as highlighted in caption chunks"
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
