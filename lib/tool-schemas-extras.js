import { TACTILE_SFX_NAMES } from "./sfx-synth.js";

/**
 * JSON Schema tool definitions for audio mastering/SFX, thumbnail scoring, and timeline resolution.
 */
export const EXTRA_TOOL_DEFINITIONS = [
  {
    name: "vct_audio_mix",
    description:
      "Master voiceover audio with EQ/compression, sidechain-ducked background music, timestamped SFX cues, and two-pass linear EBU R128 loudnorm, or generate deterministic tactile micro-SFX WAV files.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["master", "generate_sfx"],
          description: "Audio mixing operation (default: master)"
        },
        voicePath: {
          type: "string",
          description: "Voiceover WAV/audio path (required when action='master')"
        },
        outputPath: {
          type: "string",
          description: "Output mastered WAV path (defaults to video voiceover/voiceover_master.wav)"
        },
        musicPath: {
          type: "string",
          description: "Optional background music track path (looped and sidechain-ducked under speech)"
        },
        sfxCues: {
          type: "array",
          description: "Optional array of SFX cue objects ({ path, atSec, gainDb })",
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
        targetLufs: {
          type: "number",
          description: "Target integrated loudness in LUFS (-60 to 0; defaults to profile.format.targetLufs or -14)"
        },
        maxTruePeakDb: { type: "number", description: "True peak ceiling in dBTP (default: -1.5)" },
        lra: { type: "number", description: "Target loudness range (default: 7)" },
        bgmGainDb: { type: "number", description: "Music bed gain in dB before sidechain ducking (default: -14)" },
        fadeOutStartSec: { type: "number", description: "Optional music fade-out start time in seconds" },
        fadeOutDurationSec: { type: "number", description: "Music fade-out duration in seconds (default: 1.5)" },
        voicePolish: { type: "boolean", description: "Apply highpass/EQ/compression polish to voice track (default: true)" },
        twoPassLoudnorm: { type: "boolean", description: "Use two-pass linear FFmpeg loudnorm (default: true)" },
        sampleRate: { type: "integer", description: "Output WAV sample rate in Hz (default: 48000)" },
        outDir: { type: "string", description: "Output directory when action='generate_sfx' (defaults to video sfx/ dir)" },
        names: {
          type: "array",
          items: { type: "string", enum: [...TACTILE_SFX_NAMES] },
          description: "Subset of tactile SFX cue names to synthesize (defaults to all 9 cues)"
        },
        seriesId: { type: "string", description: "Optional series slug override" },
        videoId: { type: "string", description: "Optional video slug override" }
      }
    }
  },
  {
    name: "vct_thumbnail",
    description:
      "Sample candidate frames across a rendered video, score sharpness and contrast via Laplacian variance, and extract the highest-scoring thumbnail PNG.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["score"],
          description: "Thumbnail operation (default: score)"
        },
        videoPath: {
          type: "string",
          description: "Path to source video file"
        },
        outPath: {
          type: "string",
          description: "Output PNG path (defaults to video thumbnail.png)"
        },
        sampleCount: {
          type: "integer",
          description: "Number of candidate frames to sample (3-20, default: 8)"
        },
        seriesId: { type: "string", description: "Optional series slug override" },
        videoId: { type: "string", description: "Optional video slug override" }
      },
      required: ["videoPath"]
    }
  },
  {
    name: "vct_timeline",
    description:
      "Resolve a frame-accurate video timeline from storyboard/script/voiceover/Whisper data, align canonical display tokens to Whisper timestamps, or build compact caption chunks.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["resolve", "align_words", "caption_chunks"],
          description: "Timeline operation (default: resolve)"
        },
        storyboard: { type: "object", description: "Optional storyboard object override for action='resolve'" },
        script: { type: "object", description: "Optional script object override for action='resolve'" },
        voiceoverManifest: { type: "object", description: "Optional voiceover manifest object override for action='resolve'" },
        wordsData: { description: "Optional Whisper words payload override for action='resolve'" },
        fps: { type: "number", description: "Timeline frame rate (defaults to profile.format.fps or 30)" },
        tailPadSec: { type: "number", description: "Extra trailing hold seconds on final shot (default: 0.25)" },
        maxWordsPerCaption: { type: "integer", description: "Words per caption group for action='resolve' (default: 3)" },
        displayText: { type: "string", description: "Canonical display narration text for action='align_words'" },
        segmentWords: { type: "array", description: "Whisper timed words within the segment window for action='align_words'" },
        segStartSec: { type: "number", description: "Segment start timestamp in seconds for action='align_words'" },
        segEndSec: { type: "number", description: "Segment end timestamp in seconds for action='align_words'" },
        words: { type: "array", description: "Timed words array for action='caption_chunks'" },
        maxWordsPerGroup: { type: "integer", description: "Max words per caption chunk (1-8, default: 3)" },
        highlightWords: { type: "array", items: { type: "string" }, description: "Words to flag as highlighted in caption chunks" },
        seriesId: { type: "string", description: "Optional series slug override" },
        videoId: { type: "string", description: "Optional video slug override" }
      }
    }
  }
];
