import fs from "node:fs";
import path from "node:path";
import { DEFAULT_LONG_TIMEOUT_MS, execBinary, resolveProjectFile } from "./media.js";

function validateFiniteNumber(value, name, { min = Number.NEGATIVE_INFINITY, max = Number.POSITIVE_INFINITY, allowZeroMin = true } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`${name} must be a finite number`);
  }
  const belowMin = allowZeroMin ? value < min : value <= min;
  if (belowMin || value > max) {
    throw new TypeError(`${name} must be a finite number between ${min} and ${max}`);
  }
  return value;
}

/**
 * Validate audio mastering filtergraph and mixing parameters fail-fast.
 */
export function validateAudioMasterParams({
  targetLufs = -14,
  maxTruePeakDb = -1.5,
  lra = 7,
  bgmGainDb = -14,
  fadeOutStartSec = null,
  fadeOutDurationSec = 1.5,
  voicePolish = true,
  twoPassLoudnorm = true,
  sampleRate = 48000,
  sfxCues = [],
  requireCuePath = false
} = {}) {
  const cleanLufs = Math.round(validateFiniteNumber(targetLufs, "targetLufs", { min: -60, max: 0 }) * 100) / 100;
  const cleanTp = validateFiniteNumber(maxTruePeakDb, "maxTruePeakDb", { min: -60, max: 0 });
  const cleanLra = validateFiniteNumber(lra, "lra", { min: 0, max: 50, allowZeroMin: false });
  const cleanBgmGain = validateFiniteNumber(bgmGainDb, "bgmGainDb", { min: -120, max: 40 });
  const cleanFadeStart =
    fadeOutStartSec === null || fadeOutStartSec === undefined
      ? null
      : validateFiniteNumber(fadeOutStartSec, "fadeOutStartSec", { min: 0 });
  const cleanFadeDur = validateFiniteNumber(fadeOutDurationSec, "fadeOutDurationSec", { min: 0, allowZeroMin: false });
  if (typeof voicePolish !== "boolean") {
    throw new TypeError("voicePolish must be a boolean");
  }
  if (typeof twoPassLoudnorm !== "boolean") {
    throw new TypeError("twoPassLoudnorm must be a boolean");
  }
  if (typeof sampleRate !== "number" || !Number.isSafeInteger(sampleRate) || sampleRate < 8000 || sampleRate > 384000) {
    throw new TypeError("sampleRate must be an integer between 8000 and 384000");
  }
  if (!Array.isArray(sfxCues)) {
    throw new TypeError("sfxCues must be an array");
  }
  const cleanCues = sfxCues.map((cue, idx) => {
    if (!cue || typeof cue !== "object" || Array.isArray(cue)) {
      throw new TypeError(`sfxCues[${idx}] must be an object`);
    }
    if (requireCuePath && (typeof cue.path !== "string" || !cue.path.trim())) {
      throw new TypeError(`sfxCues[${idx}].path must be a non-empty string`);
    }
    const atSec =
      cue.atSec === undefined || cue.atSec === null
        ? 0
        : validateFiniteNumber(cue.atSec, `sfxCues[${idx}].atSec`, { min: 0 });
    const gainDb =
      cue.gainDb === undefined || cue.gainDb === null
        ? -14
        : validateFiniteNumber(cue.gainDb, `sfxCues[${idx}].gainDb`, { min: -120, max: 40 });
    return { ...cue, atSec, gainDb };
  });
  return {
    targetLufs: cleanLufs,
    maxTruePeakDb: cleanTp,
    lra: cleanLra,
    bgmGainDb: cleanBgmGain,
    fadeOutStartSec: cleanFadeStart,
    fadeOutDurationSec: cleanFadeDur,
    voicePolish,
    twoPassLoudnorm,
    sampleRate,
    sfxCues: cleanCues
  };
}

/**
 * Parse FFmpeg loudnorm JSON statistics from stderr for linear two-pass normalization.
 */
export function parseLoudnormStats(stderrText) {
  const matches = String(stderrText || "").match(/\{[\s\S]*?"input_i"[\s\S]*?\}/g);
  if (!matches || matches.length === 0) return null;
  try {
    const parsed = JSON.parse(matches[matches.length - 1]);
    const required = ["input_i", "input_tp", "input_lra", "input_thresh", "target_offset"];
    for (const key of required) {
      const num = Number(parsed[key]);
      if (!Number.isFinite(num)) return null;
    }
    return {
      measuredI: Number(parsed.input_i),
      measuredTp: Number(parsed.input_tp),
      measuredLra: Number(parsed.input_lra),
      measuredThresh: Number(parsed.input_thresh),
      offset: Number(parsed.target_offset)
    };
  } catch {
    return null;
  }
}

/**
 * Build a composable broadcast mastering filtergraph:
 * voice EQ/compression + sidechain-ducked music bed + timestamped SFX cues + loudnorm.
 */
export function buildAudioMasterFilter({
  hasMusic = false,
  sfxCues = [],
  targetLufs = -14,
  maxTruePeakDb = -1.5,
  lra = 7,
  bgmGainDb = -14,
  fadeOutStartSec = null,
  fadeOutDurationSec = 1.5,
  voicePolish = true,
  sampleRate = 48000,
  measuredLoudnorm = null
} = {}) {
  const v = validateAudioMasterParams({
    targetLufs,
    maxTruePeakDb,
    lra,
    bgmGainDb,
    fadeOutStartSec,
    fadeOutDurationSec,
    voicePolish,
    sampleRate,
    sfxCues,
    requireCuePath: false
  });
  const parts = [];
  const voiceChain = v.voicePolish
    ? `aformat=sample_rates=${v.sampleRate}:channel_layouts=stereo,highpass=f=80,equalizer=f=3200:t=q:w=1.2:g=2,acompressor=threshold=-18dB:ratio=2.5:attack=10:release=120`
    : `aformat=sample_rates=${v.sampleRate}:channel_layouts=stereo`;

  const mixInputs = [];
  if (hasMusic) {
    parts.push(`[0:a]${voiceChain},asplit=2[vo_mix][vo_sc]`);
    mixInputs.push("[vo_mix]");
    const fadePart =
      v.fadeOutStartSec !== null
        ? `,afade=t=out:st=${v.fadeOutStartSec.toFixed(3)}:d=${Math.max(0.1, v.fadeOutDurationSec).toFixed(3)}`
        : "";
    parts.push(
      `[1:a]aformat=sample_rates=${v.sampleRate}:channel_layouts=stereo,equalizer=f=2200:t=q:w=1.0:g=-3.5,volume=${v.bgmGainDb.toFixed(1)}dB${fadePart}[bgm_pre]`
    );
    parts.push(
      `[bgm_pre][vo_sc]sidechaincompress=threshold=0.03:ratio=6:attack=25:release=280[bgm_duck]`
    );
    mixInputs.push("[bgm_duck]");
  } else {
    parts.push(`[0:a]${voiceChain}[vo_mix]`);
    mixInputs.push("[vo_mix]");
  }

  const sfxStartIndex = hasMusic ? 2 : 1;
  for (let i = 0; i < v.sfxCues.length; i += 1) {
    const cue = v.sfxCues[i];
    const delayMs = Math.max(0, Math.round(cue.atSec * 1000));
    parts.push(
      `[${sfxStartIndex + i}:a]aformat=sample_rates=${v.sampleRate}:channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=${cue.gainDb.toFixed(1)}dB[sfx${i}]`
    );
    mixInputs.push(`[sfx${i}]`);
  }

  const loudnormExpr = measuredLoudnorm
    ? `loudnorm=I=${v.targetLufs}:TP=${v.maxTruePeakDb}:LRA=${v.lra}:measured_I=${measuredLoudnorm.measuredI}:measured_TP=${measuredLoudnorm.measuredTp}:measured_LRA=${measuredLoudnorm.measuredLra}:measured_thresh=${measuredLoudnorm.measuredThresh}:offset=${measuredLoudnorm.offset}:linear=true`
    : `loudnorm=I=${v.targetLufs}:TP=${v.maxTruePeakDb}:LRA=${v.lra}`;

  if (mixInputs.length === 1) {
    parts.push(`${mixInputs[0]}${loudnormExpr}[aout]`);
  } else {
    parts.push(
      `${mixInputs.join("")}amix=inputs=${mixInputs.length}:duration=first:dropout_transition=0:normalize=0,${loudnormExpr}[aout]`
    );
  }

  return parts.join(";");
}

/**
 * Mix voiceover, optional ducked music bed, and optional SFX cues with linear two-pass LUFS mastering.
 */
export async function masterAudioMix({
  voicePath,
  outputPath,
  musicPath = null,
  sfxCues = [],
  targetLufs = -14,
  maxTruePeakDb = -1.5,
  lra = 7,
  bgmGainDb = -14,
  fadeOutStartSec = null,
  fadeOutDurationSec = 1.5,
  voicePolish = true,
  twoPassLoudnorm = true,
  sampleRate = 48000,
  ffmpegPath = "ffmpeg",
  binaryRunner = execBinary,
  cwd = process.cwd()
} = {}) {
  const v = validateAudioMasterParams({
    targetLufs,
    maxTruePeakDb,
    lra,
    bgmGainDb,
    fadeOutStartSec,
    fadeOutDurationSec,
    voicePolish,
    twoPassLoudnorm,
    sampleRate,
    sfxCues,
    requireCuePath: true
  });
  const resolvedVoice = resolveProjectFile(cwd, voicePath);
  if (!fs.existsSync(resolvedVoice) || !fs.statSync(resolvedVoice).isFile()) {
    throw new Error(`Voiceover file not found: ${resolvedVoice}`);
  }
  const resolvedMusic = musicPath ? resolveProjectFile(cwd, musicPath) : null;
  if (resolvedMusic && (!fs.existsSync(resolvedMusic) || !fs.statSync(resolvedMusic).isFile())) {
    throw new Error(`Music bed file not found: ${resolvedMusic}`);
  }

  const resolvedSfx = v.sfxCues.map((cue, idx) => {
    const p = resolveProjectFile(cwd, cue.path);
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) {
      throw new Error(`SFX cue #${idx + 1} file not found: ${p}`);
    }
    return { path: p, atSec: cue.atSec, gainDb: cue.gainDb };
  });

  const inputArgs = ["-i", resolvedVoice];
  if (resolvedMusic) inputArgs.push("-stream_loop", "-1", "-i", resolvedMusic);
  for (const cue of resolvedSfx) {
    inputArgs.push("-i", cue.path);
  }

  const ffmpegBin = typeof ffmpegPath === "string" && ffmpegPath.trim() ? ffmpegPath.trim() : "ffmpeg";
  const baseOpts = {
    hasMusic: Boolean(resolvedMusic),
    sfxCues: resolvedSfx,
    targetLufs,
    maxTruePeakDb,
    lra,
    bgmGainDb,
    fadeOutStartSec,
    fadeOutDurationSec,
    voicePolish,
    sampleRate
  };

  let measured = null;
  if (twoPassLoudnorm) {
    const pass1Graph = buildAudioMasterFilter(baseOpts).replace(
      /loudnorm=([^[]+)\[aout\]$/,
      "loudnorm=$1:print_format=json[aout]"
    );
    const pass1Args = ["-y", ...inputArgs, "-filter_complex", pass1Graph, "-map", "[aout]", "-f", "null", "-"];
    const pass1Res = await binaryRunner(ffmpegBin, pass1Args, { cwd, timeoutMs: DEFAULT_LONG_TIMEOUT_MS });
    measured = parseLoudnormStats(pass1Res?.stderr || pass1Res?.stdout || "");
  }

  const resolvedOut = resolveProjectFile(cwd, outputPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
  const finalGraph = buildAudioMasterFilter({ ...baseOpts, measuredLoudnorm: measured });
  const pass2Args = [
    "-y",
    ...inputArgs,
    "-filter_complex",
    finalGraph,
    "-map",
    "[aout]",
    "-ar",
    String(sampleRate),
    "-ac",
    "2",
    "-c:a",
    "pcm_s16le",
    resolvedOut
  ];
  await binaryRunner(ffmpegBin, pass2Args, { cwd, timeoutMs: DEFAULT_LONG_TIMEOUT_MS });

  return {
    outputPath: resolvedOut,
    targetLufs,
    twoPassApplied: Boolean(measured),
    measuredLoudnorm: measured,
    sfxCount: resolvedSfx.length,
    hasMusic: Boolean(resolvedMusic)
  };
}
