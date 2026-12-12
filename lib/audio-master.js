import fs from "node:fs";
import path from "node:path";
import { DEFAULT_LONG_TIMEOUT_MS, execBinary, resolveProjectFile } from "./media.js";

function validateTargetLufs(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < -60 || value > 0) {
    throw new TypeError("targetLufs must be a finite number between -60 and 0");
  }
  return Math.round(value * 100) / 100;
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
  const cleanLufs = validateTargetLufs(targetLufs);
  const parts = [];
  const voiceChain = voicePolish
    ? `aformat=sample_rates=${sampleRate}:channel_layouts=stereo,highpass=f=80,equalizer=f=3200:t=q:w=1.2:g=2,acompressor=threshold=-18dB:ratio=2.5:attack=10:release=120`
    : `aformat=sample_rates=${sampleRate}:channel_layouts=stereo`;

  const mixInputs = [];
  if (hasMusic) {
    parts.push(`[0:a]${voiceChain},asplit=2[vo_mix][vo_sc]`);
    mixInputs.push("[vo_mix]");
    const fadePart =
      typeof fadeOutStartSec === "number" && Number.isFinite(fadeOutStartSec) && fadeOutStartSec >= 0
        ? `,afade=t=out:st=${fadeOutStartSec.toFixed(3)}:d=${Math.max(0.1, Number(fadeOutDurationSec) || 1.5).toFixed(3)}`
        : "";
    parts.push(
      `[1:a]aformat=sample_rates=${sampleRate}:channel_layouts=stereo,equalizer=f=2200:t=q:w=1.0:g=-3.5,volume=${Number(bgmGainDb).toFixed(1)}dB${fadePart}[bgm_pre]`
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
  for (let i = 0; i < sfxCues.length; i += 1) {
    const cue = sfxCues[i];
    const delayMs = Math.max(0, Math.round((Number(cue?.atSec) || 0) * 1000));
    const gainDb = Number.isFinite(Number(cue?.gainDb)) ? Number(cue.gainDb) : -14;
    parts.push(
      `[${sfxStartIndex + i}:a]aformat=sample_rates=${sampleRate}:channel_layouts=stereo,adelay=${delayMs}|${delayMs},volume=${gainDb.toFixed(1)}dB[sfx${i}]`
    );
    mixInputs.push(`[sfx${i}]`);
  }

  const loudnormExpr = measuredLoudnorm
    ? `loudnorm=I=${cleanLufs}:TP=${maxTruePeakDb}:LRA=${lra}:measured_I=${measuredLoudnorm.measuredI}:measured_TP=${measuredLoudnorm.measuredTp}:measured_LRA=${measuredLoudnorm.measuredLra}:measured_thresh=${measuredLoudnorm.measuredThresh}:offset=${measuredLoudnorm.offset}:linear=true`
    : `loudnorm=I=${cleanLufs}:TP=${maxTruePeakDb}:LRA=${lra}`;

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
  const resolvedVoice = resolveProjectFile(cwd, voicePath);
  if (!fs.existsSync(resolvedVoice) || !fs.statSync(resolvedVoice).isFile()) {
    throw new Error(`Voiceover file not found: ${resolvedVoice}`);
  }
  const resolvedMusic = musicPath ? resolveProjectFile(cwd, musicPath) : null;
  if (resolvedMusic && (!fs.existsSync(resolvedMusic) || !fs.statSync(resolvedMusic).isFile())) {
    throw new Error(`Music bed file not found: ${resolvedMusic}`);
  }

  const resolvedSfx = (Array.isArray(sfxCues) ? sfxCues : []).map((cue, idx) => {
    const p = resolveProjectFile(cwd, cue?.path || "");
    if (!fs.existsSync(p) || !fs.statSync(p).isFile()) {
      throw new Error(`SFX cue #${idx + 1} file not found: ${p}`);
    }
    return { path: p, atSec: Number(cue?.atSec) || 0, gainDb: cue?.gainDb ?? -14 };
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
