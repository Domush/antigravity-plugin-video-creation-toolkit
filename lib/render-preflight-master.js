import path from "node:path";
import { masterAudioMix, validateAudioMasterParams } from "./audio-master.js";
import { buildRenderPlan } from "./render-adapters.js";
import { runPreflight } from "./preflight.js";
import { computeScriptStaleness } from "./tools-storyboard-qa.js";

/**
 * Determine whether any render audio-mastering option was explicitly requested.
 */
export function hasRenderMasteringOptions({ musicPath = null, sfxCues = null, bgmGainDb = null, targetLufs = null } = {}) {
  const hasMusic = typeof musicPath === "string" && musicPath.trim().length > 0;
  const hasSfx = Array.isArray(sfxCues) && sfxCues.length > 0;
  return hasMusic || hasSfx || bgmGainDb !== null || targetLufs !== null;
}

/**
 * Validate optional preflight and audio-mastering parameters on vct_render.
 */
export function validateRenderExtraInputs({
  skipPreflight = false,
  musicPath = null,
  sfxCues = null,
  bgmGainDb = null,
  targetLufs = null
}) {
  if (typeof skipPreflight !== "boolean") {
    throw new TypeError("vct_render skipPreflight must be a boolean");
  }
  if (musicPath !== null && musicPath !== undefined && typeof musicPath !== "string") {
    throw new TypeError("vct_render musicPath must be a string");
  }
  if (sfxCues !== null && sfxCues !== undefined && !Array.isArray(sfxCues)) {
    throw new TypeError("vct_render sfxCues must be an array");
  }
  if (bgmGainDb !== null && bgmGainDb !== undefined && (typeof bgmGainDb !== "number" || !Number.isFinite(bgmGainDb))) {
    throw new TypeError("vct_render bgmGainDb must be a finite number");
  }
  if (targetLufs !== null && targetLufs !== undefined && (typeof targetLufs !== "number" || !Number.isFinite(targetLufs) || targetLufs < -60 || targetLufs > 0)) {
    throw new TypeError("vct_render targetLufs must be a finite number between -60 and 0");
  }
  if (Array.isArray(sfxCues) && sfxCues.length > 0) {
    validateAudioMasterParams({
      sfxCues,
      bgmGainDb: bgmGainDb ?? -14,
      targetLufs: targetLufs ?? -14,
      requireCuePath: true
    });
  }
}

/**
 * Compute storyboard staleness vs script.json and run preflight checks before rendering.
 */
export function runRenderPreflightAndStaleness({
  cwd,
  seriesId,
  videoId,
  entry,
  storyboardPath,
  scriptPath,
  hasStoryboard,
  audioPath,
  maxDurationSec = null,
  skipPreflight = false
}) {
  const storyboardStaleness = computeScriptStaleness(scriptPath, storyboardPath);
  const warnings = [];
  if (storyboardStaleness.stale && hasStoryboard) {
    warnings.push(`Storyboard may be stale: ${storyboardStaleness.reason}. Re-run vct_script(action: "to_storyboard") if script changes affect timing.`);
  }

  let preflight = null;
  if (!skipPreflight) {
    preflight = runPreflight({
      cwd,
      seriesId,
      videoId,
      entry: typeof entry === "string" && entry.trim() ? entry.trim() : null,
      storyboardPath: hasStoryboard ? storyboardPath : null,
      audioPath: audioPath || null,
      maxDurationSec
    });
    warnings.push(...preflight.warnings);
    if (!preflight.passed) {
      throw new Error(`Preflight blocked vct_render: ${preflight.errors.join(" | ")}`);
    }
  }
  return { preflight, storyboardStaleness, warnings };
}

/**
 * Optionally run masterAudioMix on the resolved voiceover track when render mastering options are supplied.
 */
export async function applyRenderAudioMastering({
  cwd,
  voiceoverDir,
  voiceover,
  musicPath = null,
  sfxCues = null,
  bgmGainDb = null,
  targetLufs = null,
  profile = null,
  config = {},
  binaryRunner
}) {
  const hasMusic = typeof musicPath === "string" && musicPath.trim().length > 0;
  const cues = Array.isArray(sfxCues) ? sfxCues : [];
  if (!hasRenderMasteringOptions({ musicPath, sfxCues, bgmGainDb, targetLufs })) {
    return { voiceover, audioMaster: null };
  }
  if (!voiceover?.audioPath) {
    throw new Error("vct_render mastering options (musicPath, sfxCues, bgmGainDb, targetLufs) require a voiceover or audioPath track");
  }
  const outputPath = path.join(voiceoverDir, "voiceover_master.wav");
  const audioMaster = await masterAudioMix({
    voicePath: voiceover.audioPath,
    outputPath,
    musicPath: hasMusic ? musicPath.trim() : null,
    sfxCues: cues,
    bgmGainDb: bgmGainDb ?? -14,
    targetLufs: targetLufs ?? profile?.format?.targetLufs ?? -14,
    ffmpegPath: config?.ffmpegPath || "ffmpeg",
    binaryRunner,
    cwd
  });
  return {
    voiceover: { ...voiceover, audioPath: audioMaster.outputPath, autoAttachedAudio: false },
    audioMaster
  };
}

/**
 * Rebuild render plan with mastered audio path when mastering ran after initial planning.
 */
export function resolveEffectiveRenderPlan({ plan, audioMaster, embedded, planOpts, planCaptionsPath }) {
  if (!audioMaster) return plan;
  if (embedded?.embeddedAudio) {
    throw new Error(
      "vct_render mastering options (musicPath, sfxCues, bgmGainDb, targetLufs) cannot be combined with a composition that embeds its own audio; remove embedded audio or run vct_audio({ action: \"master\" }) separately."
    );
  }
  return buildRenderPlan({
    ...planOpts,
    audioPath: audioMaster.outputPath,
    captionsPath: planCaptionsPath
  });
}
