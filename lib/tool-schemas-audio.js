import { TACTILE_SFX_NAMES } from "./sfx-synth.js";
import { AUDIO_ACTIONS } from "./tools-audio.js";

/**
 * JSON Schema tool definition for the consolidated `vct_audio` MCP tool
 * (Higgs Audio v3 voiceover/voice library, Whisper transcription, librosa beat sync, mastering, and tactile SFX).
 */
export const AUDIO_TOOL_DEFINITIONS = [
  {
    name: "vct_audio",
    description:
      "Unified audio production hub: synthesize neural voiceover and manage voice profiles (Higgs Audio v3 / audio.cpp), transcribe audio/video with silence and retake cuts (Whisper), extract beat/onset sync markers (librosa), master voiceover + ducked music + SFX to target LUFS (FFmpeg), or generate tactile micro-SFX WAV cues.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: [...AUDIO_ACTIONS],
          description:
            "Audio operation to perform: synthesize, synthesize_segment, status, stop, setup, voice_list, voice_get, voice_save, voice_audition, transcribe, beat_sync, master, or generate_sfx"
        },
        providerId: {
          type: "string",
          description: "Optional TTS provider ID override for voiceover actions"
        },
        id: {
          type: "string",
          description: "Voice profile ID for voice_get, voice_save, or voice_audition"
        },
        voiceId: {
          type: "string",
          description: "Alias for id when managing voice library profiles"
        },
        name: {
          type: "string",
          description: "Display name for voice_save"
        },
        tone: {
          type: "string",
          description: "Optional voice tone description for voice_save"
        },
        archetype: {
          type: "string",
          description: "Optional voice archetype label for voice_save"
        },
        recommendedWpm: {
          type: "number",
          description: "Optional recommended WPM pacing for voice_save (default: 150)"
        },
        recommendedLufs: {
          type: "number",
          description: "Optional recommended target LUFS for voice_save (default: -14)"
        },
        tags: {
          type: "array",
          items: { type: "string" },
          description: "Optional metadata tags for voice_save"
        },
        auditionText: {
          type: "string",
          description: "Optional default audition sample text for voice_save"
        },
        lockAsReference: {
          type: "boolean",
          description: "Save generated audition WAV as the locked reference voice for voice_audition (default: false)"
        },
        text: {
          type: "string",
          description: "Optional inline voiceover text when synthesizing or auditioning without script.json"
        },
        segments: {
          type: "array",
          description: "Optional inline array of segments ({ id, title, text, pauseAfterMs, pronunciationHints })",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              title: { type: "string" },
              text: { type: "string" },
              pauseAfterMs: { type: "integer" },
              pronunciationHints: { type: "object" }
            },
            required: ["text"]
          }
        },
        segmentId: {
          type: "string",
          description: "Target segment ID for action='synthesize_segment'"
        },
        index: {
          type: "integer",
          description: "1-based segment index for action='synthesize_segment' when segmentId is omitted"
        },
        quantization: {
          type: "string",
          enum: ["auto", "q8_0", "bf16"],
          description: "Higgs Audio v3 GGUF quantization ('auto', 'q8_0' ~5.1 GB, 'bf16' ~8.5 GB)"
        },
        backend: {
          type: "string",
          enum: ["auto", "vulkan", "cpu", "metal"],
          description: "audio.cpp execution backend"
        },
        ttsMode: {
          type: "string",
          enum: ["managed_http", "external_http", "oneshot"],
          description: "Override TTS invocation mode (defaults to config.ttsMode)"
        },
        speed: {
          type: "number",
          description: "Speech speed multiplier in [0.5, 2.0] (default: 1.0)"
        },
        pauseBetweenSegmentsMs: {
          type: "integer",
          description: "Default silence gap between segments in ms (0-30000; default: 250)"
        },
        targetLufs: {
          type: "number",
          description: "Target integrated loudness in LUFS (-60 to 0; defaults to profile.format.targetLufs or -14/-16)"
        },
        referenceAudio: {
          type: "string",
          description: "Optional workspace .wav path for zero-shot voice cloning (requires referenceText)"
        },
        referenceText: {
          type: "string",
          description: "Verbatim transcript of referenceAudio (required when referenceAudio is provided)"
        },
        autoTranscribe: {
          type: "boolean",
          description: "Run Whisper alignment on voiceover.wav to generate captions.srt and words.json (default: true)"
        },
        language: {
          type: "string",
          description: "Optional ISO language code (e.g. en, es, ja, zh) for Whisper alignment/transcription"
        },
        syncStoryboard: {
          type: "boolean",
          description: "Sync matching segmentId shot durations in storyboard.json (default: true)"
        },
        autoDownload: {
          type: "boolean",
          description: "Auto-download audio.cpp binaries and GGUF weights if missing during synthesis (default: false)"
        },
        force: {
          type: "boolean",
          description: "Bypass segment SHA-256 cache and re-synthesize all segments (default: false)"
        },
        binDir: {
          type: "string",
          description: "Optional audio.cpp binaries directory override for action='setup'"
        },
        cacheDir: {
          type: "string",
          description: "Optional Higgs Audio v3 GGUF cache directory override for action='setup'"
        },
        inputPath: {
          type: "string",
          description: "Path to local audio or video file for action='transcribe'"
        },
        model: {
          type: "string",
          enum: ["tiny", "base", "small", "medium", "large-v3", "turbo"],
          description: "Whisper model size for action='transcribe' (defaults to config whisperModel)"
        },
        detectSilences: {
          type: "boolean",
          description: "Detect pauses longer than minSilenceMs during action='transcribe' (default: true)"
        },
        minSilenceMs: {
          type: "integer",
          description: "Minimum silence duration in ms to mark as a cut during action='transcribe'"
        },
        detectRetakes: {
          type: "boolean",
          description: "Detect repeated-phrase restarts and retakes during action='transcribe' (default: true)"
        },
        audioPath: {
          type: "string",
          description: "Path to local audio or video track for action='beat_sync'"
        },
        fps: {
          type: "number",
          description: "Project FPS for frame alignment during action='beat_sync'"
        },
        sensitivity: {
          type: "number",
          description: "Onset detection sensitivity in (0, 1] for action='beat_sync' (default: 0.5)"
        },
        voicePath: {
          type: "string",
          description: "Voiceover WAV/audio path (required when action='master')"
        },
        outputPath: {
          type: "string",
          description: "Output mastered WAV path for action='master'"
        },
        musicPath: {
          type: "string",
          description: "Optional background music track path for action='master' (looped and sidechain-ducked)"
        },
        sfxCues: {
          type: "array",
          description: "Optional array of SFX cue objects ({ path, atSec, gainDb }) for action='master'",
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
        maxTruePeakDb: {
          type: "number",
          description: "True peak ceiling in dBTP for action='master' (default: -1.5)"
        },
        lra: {
          type: "number",
          description: "Target loudness range for action='master' (default: 7)"
        },
        bgmGainDb: {
          type: "number",
          description: "Music bed gain in dB before sidechain ducking (default: -14)"
        },
        fadeOutStartSec: {
          type: "number",
          description: "Optional music fade-out start time in seconds for action='master'"
        },
        fadeOutDurationSec: {
          type: "number",
          description: "Music fade-out duration in seconds for action='master' (default: 1.5)"
        },
        voicePolish: {
          type: "boolean",
          description: "Apply highpass/EQ/compression polish to voice track during action='master' (default: true)"
        },
        twoPassLoudnorm: {
          type: "boolean",
          description: "Use two-pass linear FFmpeg loudnorm during action='master' (default: true)"
        },
        sampleRate: {
          type: "integer",
          description: "Output WAV sample rate in Hz for action='master' (default: 48000)"
        },
        outDir: {
          type: "string",
          description: "Output directory when action='generate_sfx' (defaults to video sfx/ dir)"
        },
        names: {
          type: "array",
          items: { type: "string", enum: [...TACTILE_SFX_NAMES] },
          description: "Subset of tactile SFX cue names to synthesize when action='generate_sfx'"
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
