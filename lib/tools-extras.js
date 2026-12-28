import fs from "node:fs";
import path from "node:path";
import { masterAudioMix, validateAudioMasterParams } from "./audio-master.js";
import { readJsonObjectStrict } from "./config.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { resolveContainedProjectFile } from "./media.js";
import { TACTILE_SFX_NAMES, generateTactileSfxPack } from "./sfx-synth.js";
import { extractSmartThumbnail } from "./thumbnail.js";
import { alignDisplayWords, buildCaptionChunks, resolveTimeline } from "./timeline-resolver.js";
import { resolveMediaFileWithSourceRefs, resolveToolVideoContext } from "./video-context.js";

function validateAsyncFlag(toolName, asyncMode) {
  if (asyncMode !== undefined && asyncMode !== null && typeof asyncMode !== "boolean") {
    throw new TypeError(`${toolName} async must be a boolean`);
  }
}

function readOptionalJson(filePath, label) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return readJsonObjectStrict(filePath, label);
}

/**
 * Create MCP tool handlers for audio mastering/SFX synthesis, thumbnail scoring, and timeline resolution.
 */
export function createExtraTools({ store, readStore = null, getCwd, getSessionId, binaryRunner }) {
  const roStore = readStore || store;

  return {
    async handleAudioMix({
      action = "master",
      seriesId = null,
      videoId = null,
      voicePath = null,
      outputPath = null,
      musicPath = null,
      sfxCues = [],
      targetLufs = null,
      maxTruePeakDb = -1.5,
      lra = 7,
      bgmGainDb = -14,
      fadeOutStartSec = null,
      fadeOutDurationSec = 1.5,
      voicePolish = true,
      twoPassLoudnorm = true,
      sampleRate = 48000,
      outDir = null,
      names = null,
      async: asyncMode = false
    } = {}) {
      validateAsyncFlag("vct_audio", asyncMode);
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);
      const ctx = resolveToolVideoContext(store, cwd, { seriesId, videoId, initialize: true });

      if (action === "generate_sfx") {
        const selectedNames = names === null || names === undefined ? TACTILE_SFX_NAMES : names;
        if (!Array.isArray(selectedNames) || selectedNames.length === 0 || selectedNames.some((n) => typeof n !== "string" || !n.trim())) {
          throw new TypeError("vct_audio action='generate_sfx' names must be a non-empty array of cue names");
        }
        if (outDir !== null && outDir !== undefined && (typeof outDir !== "string" || !outDir.trim())) {
          throw new TypeError("vct_audio outDir must be a non-empty string when provided");
        }
        const resolvedOutDir = outDir
          ? resolveContainedProjectFile(cwd, outDir, { label: "vct_audio outDir" })
          : path.join(ctx.paths.videoDir, "sfx");
        if (asyncMode === true) {
          return enqueueAsyncToolJob({
            cwd, sessionId, seriesId: ctx.seriesId, videoId: ctx.videoId,
            tool: "vct_audio", engine: "sfx-synth", inputPath: null,
            args: { action, seriesId: ctx.seriesId, videoId: ctx.videoId, outDir: resolvedOutDir, names: selectedNames, async: false },
            estimatedSec: 5, store
          });
        }
        const pack = generateTactileSfxPack(resolvedOutDir, selectedNames);
        store.recordJob({
          sessionId, worktree: cwd, seriesId: ctx.seriesId, videoId: ctx.videoId,
          tool: "vct_audio", engine: "sfx-synth", status: "ok", outputPath: pack.outDir,
          durationMs: Date.now() - start, metadata: { action, count: pack.files.length }
        });
        return { action, seriesId: ctx.seriesId, videoId: ctx.videoId, ...pack };
      }

      if (action !== "master") {
        throw new TypeError(`Unsupported vct_audio mix action "${action}". Expected master or generate_sfx.`);
      }

      if (typeof voicePath !== "string" || !voicePath.trim()) {
        throw new TypeError("vct_audio action='master' requires a non-empty voicePath");
      }
      if (!Array.isArray(sfxCues)) {
        throw new TypeError("vct_audio sfxCues must be an array");
      }
      if (outputPath !== null && outputPath !== undefined && (typeof outputPath !== "string" || !outputPath.trim())) {
        throw new TypeError("vct_audio outputPath must be a non-empty string when provided");
      }
      const effTargetLufs = targetLufs ?? ctx.profile?.format?.targetLufs ?? -14;
      const validated = validateAudioMasterParams({
        targetLufs: effTargetLufs,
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
      const resolvedOut = outputPath
        ? resolveContainedProjectFile(cwd, outputPath, { label: "vct_audio outputPath" })
        : path.join(ctx.paths.voiceoverDir, "voiceover_master.wav");

      if (asyncMode === true) {
        return enqueueAsyncToolJob({
          cwd, sessionId, seriesId: ctx.seriesId, videoId: ctx.videoId,
          tool: "vct_audio", engine: "ffmpeg", inputPath: voicePath,
          args: {
            action, seriesId: ctx.seriesId, videoId: ctx.videoId, voicePath, outputPath: resolvedOut,
            musicPath, sfxCues: validated.sfxCues, targetLufs: validated.targetLufs,
            maxTruePeakDb: validated.maxTruePeakDb, lra: validated.lra, bgmGainDb: validated.bgmGainDb,
            fadeOutStartSec: validated.fadeOutStartSec, fadeOutDurationSec: validated.fadeOutDurationSec,
            voicePolish: validated.voicePolish, twoPassLoudnorm: validated.twoPassLoudnorm,
            sampleRate: validated.sampleRate, async: false
          },
          estimatedSec: 30, store
        });
      }

      const mixed = await masterAudioMix({
        voicePath,
        outputPath: resolvedOut,
        musicPath,
        sfxCues: validated.sfxCues,
        targetLufs: validated.targetLufs,
        maxTruePeakDb: validated.maxTruePeakDb,
        lra: validated.lra,
        bgmGainDb: validated.bgmGainDb,
        fadeOutStartSec: validated.fadeOutStartSec,
        fadeOutDurationSec: validated.fadeOutDurationSec,
        voicePolish: validated.voicePolish,
        twoPassLoudnorm: validated.twoPassLoudnorm,
        sampleRate: validated.sampleRate,
        ffmpegPath: config?.ffmpegPath || "ffmpeg",
        binaryRunner,
        cwd
      });
      store.recordJob({
        sessionId, worktree: cwd, seriesId: ctx.seriesId, videoId: ctx.videoId,
        tool: "vct_audio", engine: "ffmpeg", status: "ok", inputPath: voicePath,
        outputPath: mixed.outputPath, durationMs: Date.now() - start,
        metadata: { action, targetLufs: effTargetLufs, hasMusic: mixed.hasMusic, sfxCount: mixed.sfxCount }
      });
      return { action, seriesId: ctx.seriesId, videoId: ctx.videoId, ...mixed };
    },

    async handleThumbnail({
      action = "score",
      seriesId = null,
      videoId = null,
      videoPath = null,
      outPath = null,
      sampleCount = 8,
      async: asyncMode = false
    } = {}) {
      validateAsyncFlag("vct_storyboard", asyncMode);
      if (action !== "score") {
        throw new TypeError(`Unsupported vct_storyboard thumbnail action "${action}". Expected thumbnail_score.`);
      }
      if (typeof videoPath !== "string" || !videoPath.trim()) {
        throw new TypeError("vct_storyboard action='thumbnail_score' requires a non-empty videoPath");
      }
      if (sampleCount !== undefined && sampleCount !== null) {
        if (typeof sampleCount !== "number" || !Number.isSafeInteger(sampleCount) || sampleCount < 3 || sampleCount > 20) {
          throw new TypeError("vct_storyboard sampleCount must be an integer between 3 and 20");
        }
      }
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);
      const ctx = resolveToolVideoContext(store, cwd, { seriesId, videoId, initialize: true });
      if (outPath !== null && outPath !== undefined && (typeof outPath !== "string" || !outPath.trim())) {
        throw new TypeError("vct_storyboard outPath must be a non-empty string when provided");
      }
      const resolvedVideo = resolveMediaFileWithSourceRefs(cwd, videoPath, ctx.video);
      const resolvedOut = outPath
        ? resolveContainedProjectFile(cwd, outPath, { label: "vct_storyboard outPath" })
        : path.join(ctx.paths.videoDir, "thumbnail.png");

      if (asyncMode === true) {
        return enqueueAsyncToolJob({
          cwd, sessionId, seriesId: ctx.seriesId, videoId: ctx.videoId,
          tool: "vct_storyboard", engine: "ffmpeg", inputPath: resolvedVideo,
          args: { action: "thumbnail_score", seriesId: ctx.seriesId, videoId: ctx.videoId, videoPath: resolvedVideo, outPath: resolvedOut, sampleCount, async: false },
          estimatedSec: 20, store
        });
      }

      const thumb = await extractSmartThumbnail({
        videoPath: resolvedVideo,
        outPath: resolvedOut,
        sampleCount,
        config,
        cwd,
        binaryRunner
      });
      store.recordJob({
        sessionId, worktree: cwd, seriesId: ctx.seriesId, videoId: ctx.videoId,
        tool: "vct_storyboard", engine: "ffmpeg", status: "ok", inputPath: resolvedVideo,
        outputPath: thumb.outPath, durationMs: Date.now() - start,
        metadata: { action: "thumbnail_score", selectedTimestampSec: thumb.selectedTimestampSec, score: thumb.score }
      });
      return { action: "thumbnail_score", seriesId: ctx.seriesId, videoId: ctx.videoId, ...thumb };
    },

    async handleTimeline({
      action = "resolve",
      seriesId = null,
      videoId = null,
      storyboard = null,
      script = null,
      voiceoverManifest = null,
      wordsData = null,
      fps = null,
      tailPadSec = 0.25,
      maxWordsPerCaption = 3,
      displayText = null,
      segmentWords = null,
      segStartSec = null,
      segEndSec = null,
      words = null,
      maxWordsPerGroup = 3,
      highlightWords = []
    } = {}) {
      if (action === "align_words") {
        if (typeof displayText !== "string") {
          throw new TypeError("vct_script action='align_words' requires displayText string");
        }
        if (segmentWords !== null && segmentWords !== undefined && !Array.isArray(segmentWords)) {
          throw new TypeError("vct_script segmentWords must be an array");
        }
        if (typeof segStartSec !== "number" || !Number.isFinite(segStartSec) || segStartSec < 0) {
          throw new TypeError("vct_script segStartSec must be a non-negative finite number");
        }
        if (typeof segEndSec !== "number" || !Number.isFinite(segEndSec) || segEndSec < segStartSec) {
          throw new TypeError("vct_script segEndSec must be a finite number >= segStartSec");
        }
        const aligned = alignDisplayWords(displayText, segmentWords || [], segStartSec, segEndSec);
        return { action: "align_words", words: aligned, wordCount: aligned.length };
      }

      if (action === "caption_chunks") {
        if (!Array.isArray(words)) {
          throw new TypeError("vct_script action='caption_chunks' requires a words array");
        }
        const chunks = buildCaptionChunks(words, { maxWordsPerGroup, highlightWords });
        return { action: "caption_chunks", chunks, chunkCount: chunks.length };
      }

      if (action !== "resolve") {
        throw new TypeError(`Unsupported vct_script timeline action "${action}". Expected timeline_resolve, align_words, or caption_chunks.`);
      }

      const cwd = getCwd();
      const ctx = resolveToolVideoContext(roStore, cwd, { seriesId, videoId, initialize: false });
      const effStoryboard = storyboard ?? readOptionalJson(ctx.paths.storyboardPath, "storyboard");
      const effScript = script ?? readOptionalJson(ctx.paths.scriptPath, "script");
      const effManifest = voiceoverManifest ?? readOptionalJson(path.join(ctx.paths.voiceoverDir, "manifest.json"), "voiceover manifest");
      const effWords = wordsData ?? readOptionalJson(path.join(ctx.paths.voiceoverDir, "words.json"), "voiceover words");
      const effFps = fps ?? ctx.profile?.format?.fps ?? 30;

      const timeline = resolveTimeline({
        storyboard: effStoryboard,
        script: effScript,
        voiceoverManifest: effManifest,
        wordsData: effWords,
        fps: effFps,
        tailPadSec,
        maxWordsPerCaption
      });
      return { action, seriesId: ctx.seriesId, videoId: ctx.videoId, ...timeline };
    }
  };
}
