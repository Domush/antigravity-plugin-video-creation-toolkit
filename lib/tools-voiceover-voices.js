import { resolveProjectFile } from "./media.js";
import {
  auditionVoiceProfile,
  getVoiceProfile,
  listVoiceProfiles,
  saveVoiceProfile
} from "./voice-library.js";

function requireVoiceId(args) {
  const raw = args?.id ?? args?.voiceId;
  if (typeof raw !== "string" || !raw.trim()) {
    throw new TypeError(`vct_voiceover action='${args?.action}' requires a non-empty id`);
  }
  return raw.trim();
}

/**
 * Handle vct_voiceover voice library actions (voice_list, voice_get, voice_save, voice_audition).
 */
export async function handleVoiceLibraryAction({
  action,
  args = {},
  cwd,
  sessionId,
  seriesId,
  videoId,
  config,
  store,
  ttsDaemon,
  env = process.env,
  startMs = Date.now()
}) {
  if (action === "voice_list") {
    const voices = listVoiceProfiles({ env });
    return { action, voices, count: voices.length };
  }

  if (action === "voice_get") {
    const id = requireVoiceId(args);
    const voice = getVoiceProfile(id, { env });
    if (!voice) {
      return { action, id, exists: false, voice: null };
    }
    return { action, id: voice.id, exists: true, voice };
  }

  if (action === "voice_save") {
    const id = requireVoiceId(args);
    if (typeof args.referenceAudio !== "string" || !args.referenceAudio.trim()) {
      throw new TypeError("vct_voiceover action='voice_save' requires a non-empty referenceAudio path");
    }
    if (typeof args.referenceText !== "string" || !args.referenceText.trim()) {
      throw new TypeError("vct_voiceover action='voice_save' requires a non-empty referenceText transcript");
    }
    const resolvedRef = resolveProjectFile(cwd, args.referenceAudio);
    const voice = saveVoiceProfile({
      id,
      name: args.name ?? null,
      referenceAudio: resolvedRef,
      referenceText: args.referenceText,
      tone: args.tone ?? "",
      archetype: args.archetype ?? "custom",
      recommendedWpm: args.recommendedWpm ?? 150,
      recommendedLufs: args.recommendedLufs ?? -14,
      tags: Array.isArray(args.tags) ? args.tags : [],
      auditionText: args.auditionText ?? null,
      env
    });
    store?.recordJob?.({
      sessionId,
      worktree: cwd,
      seriesId,
      videoId,
      tool: "vct_voiceover",
      engine: "voice-library",
      status: "ok",
      outputPath: voice.referenceAudio,
      durationMs: Date.now() - startMs,
      metadata: { action, id: voice.id }
    });
    return { action, voice };
  }

  if (action === "voice_audition") {
    const id = requireVoiceId(args);
    if (args.lockAsReference !== undefined && typeof args.lockAsReference !== "boolean") {
      throw new TypeError("vct_voiceover lockAsReference must be a boolean");
    }
    const result = await auditionVoiceProfile({
      id,
      text: args.text ?? null,
      ttsDaemon,
      config,
      lockAsReference: Boolean(args.lockAsReference),
      env
    });
    store?.recordJob?.({
      sessionId,
      worktree: cwd,
      seriesId,
      videoId,
      tool: "vct_voiceover",
      engine: "higgs_audio_v3",
      status: "ok",
      outputPath: result.auditionPath,
      durationMs: Date.now() - startMs,
      metadata: { action, id: result.id, lockedAsReference: result.lockedAsReference }
    });
    return { action, ...result };
  }

  return null;
}
