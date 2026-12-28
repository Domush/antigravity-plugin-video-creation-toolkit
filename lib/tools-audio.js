import { assertHubAction } from "./tool-action-guard.js";

export const VOICEOVER_ACTIONS = Object.freeze([
  "synthesize",
  "synthesize_segment",
  "status",
  "stop",
  "setup",
  "voice_list",
  "voice_get",
  "voice_save",
  "voice_audition"
]);

export const AUDIO_ACTIONS = Object.freeze([
  ...VOICEOVER_ACTIONS,
  "transcribe",
  "beat_sync",
  "master",
  "generate_sfx"
]);

const VOICEOVER_ACTION_SET = new Set(VOICEOVER_ACTIONS);

/**
 * Create the consolidated `vct_audio` MCP tool handler delegating to voiceover, transcribe, beat_sync, and audio mastering/SFX handlers.
 */
export function createAudioTools({
  voiceoverHandler,
  transcribeHandler,
  beatSyncHandler,
  audioMixHandler
}) {
  if (typeof voiceoverHandler !== "function") {
    throw new TypeError("createAudioTools requires voiceoverHandler");
  }
  if (typeof transcribeHandler !== "function") {
    throw new TypeError("createAudioTools requires transcribeHandler");
  }
  if (typeof beatSyncHandler !== "function") {
    throw new TypeError("createAudioTools requires beatSyncHandler");
  }
  if (typeof audioMixHandler !== "function") {
    throw new TypeError("createAudioTools requires audioMixHandler");
  }

  return {
    async vct_audio(args = {}) {
      const action = assertHubAction("vct_audio", args?.action, AUDIO_ACTIONS);
      if (args.async !== undefined && args.async !== null && typeof args.async !== "boolean") {
        throw new TypeError("vct_audio async must be a boolean");
      }

      if (VOICEOVER_ACTION_SET.has(action)) {
        const result = await voiceoverHandler({ ...args, action });
        return result && typeof result === "object" ? { ...result, action } : result;
      }

      if (action === "transcribe") {
        const result = await transcribeHandler({ ...args, action });
        return result && typeof result === "object" ? { ...result, action } : result;
      }

      if (action === "beat_sync") {
        const result = await beatSyncHandler({ ...args, action });
        return result && typeof result === "object" ? { ...result, action } : result;
      }

      const result = await audioMixHandler({ ...args, action });
      return result && typeof result === "object" ? { ...result, action } : result;
    }
  };
}
