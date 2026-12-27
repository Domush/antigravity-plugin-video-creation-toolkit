/**
 * JSON Schema tool definitions for script authoring (and future voiceover tools).
 */
export const SCRIPT_TOOL_DEFINITIONS = [
  {
    name: "vct_script",
    description:
      "Get, validate/save, patch a single segment, or convert an agent-authored spoken script into .vct/series/<seriesId>/videos/<videoId>/storyboard.json while tracking profile editorial guidelines, WPM timing, and segment staleness.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: ["get", "save", "patch_segment", "to_storyboard"],
          description: "Script operation to perform (default: get)"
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
          description: "Intended viewer audience (starter presets: general-public, end-users, technical, experts; or any custom audience description; defaults to profile.editorial.script.targetAudience or end-users)"
        },
        language: {
          type: "string",
          description: "Optional script language code (ISO/BCP-47, e.g. en, es, fr, ja, zh, ar, hi; defaults to profile.editorial.script.language)"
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
        syncVoiceoverDurations: {
          type: "boolean",
          description: "When converting to storyboard, use exact durations from .vct/series/<seriesId>/videos/<videoId>/voiceover/manifest.json if available (default: true)"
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
    name: "vct_voiceover",
    description:
      "Synthesize local neural voiceover via Higgs Audio v3 (audio.cpp v0.9.7 with tiered GGUF quantization, per-segment SHA-256 caching, segment-0 voice chaining, FFmpeg LUFS normalization, Whisper caption alignment, and storyboard duration sync), or manage TTS setup/server lifecycle.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "synthesize",
            "synthesize_segment",
            "status",
            "stop",
            "setup",
            "voice_list",
            "voice_get",
            "voice_save",
            "voice_audition"
          ],
          description: "Voiceover operation to perform (default: synthesize)"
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
          description: "Optional inline voiceover text when synthesizing without .vct/series/<seriesId>/videos/<videoId>/script.json"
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
          description: "Higgs Audio v3 GGUF quantization ('auto' selects bf16/q8_0 by VRAM/RAM, 'q8_0' ~5.1 GB, 'bf16' ~8.5 GB)"
        },
        backend: {
          type: "string",
          enum: ["auto", "vulkan", "cpu", "metal"],
          description: "audio.cpp execution backend (defaults to profile.editorial.voiceover.backend or config.ttsBackend)"
        },
        ttsMode: {
          type: "string",
          enum: ["managed_http", "external_http", "oneshot"],
          description: "Override TTS invocation mode (defaults to config.ttsMode)"
        },
        speed: {
          type: "number",
          description: "Speech speed multiplier in [0.5, 2.0] (defaults to profile.editorial.voiceover.speed or 1.0)"
        },
        pauseBetweenSegmentsMs: {
          type: "integer",
          description: "Default silence gap between segments in ms (0-30000; defaults to profile.editorial.voiceover.pauseBetweenSegmentsMs or 250)"
        },
        targetLufs: {
          type: "number",
          description: "Target integrated loudness in LUFS (-60 to 0; defaults to profile.format.targetLufs or -16)"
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
          description: "Optional ISO language code (e.g. en, es, ja, zh) for Whisper caption alignment (defaults to script/profile language or auto-detect)"
        },
        syncStoryboard: {
          type: "boolean",
          description: "Sync matching segmentId shot durations in .vct/series/<seriesId>/videos/<videoId>/storyboard.json (default: true)"
        },
        autoDownload: {
          type: "boolean",
          description: "Automatically download audio.cpp binaries and Higgs Audio v3 GGUF weights if missing during synthesis (default: false)"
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
