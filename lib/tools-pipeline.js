import fs from "node:fs";
import path from "node:path";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { resolveContainedProjectFile, runPythonScriptJson, slugifyName } from "./media.js";
import { buildRenderPlan } from "./render-adapters.js";
import {
  detectCompositionEmbeddedMedia,
  recordAndBuildRenderResult,
  resolveRenderResolution,
  validateBeatSyncInputs,
  validateRenderInputs,
  validateTranscribeInputs
} from "./render-resolution.js";
import {
  executeRenderWithVoiceover,
  exportJianyingRenderDraft,
  maybeStopTtsAfterRender,
  resolveProjectVoiceover
} from "./render-voiceover.js";
import { FALLBACK_CHAINS, checkEngineAvailability } from "./router.js";
import { resolveToolVideoContext } from "./video-context.js";

function findAvailableFallback(primaryEngine, doctorReport) {
  for (const candidate of FALLBACK_CHAINS[primaryEngine] || []) {
    const check = checkEngineAvailability(candidate, doctorReport);
    if (check.available) {
      return candidate;
    }
  }
  return null;
}

/**
 * Create pipeline and render MCP tool handlers (vct_transcribe, vct_beat_sync, vct_render).
 */
export function createPipelineTools({
  store,
  getCwd,
  getSessionId,
  doctorRunner,
  pythonRunner,
  binaryRunner,
  pythonResolver,
  ttsDaemon = null
}) {
  return {
    async vct_transcribe({
      inputPath,
      seriesId = null,
      videoId = null,
      language = "",
      model = null,
      detectSilences = true,
      minSilenceMs = null,
      detectRetakes = true,
      async: asyncMode = false
    } = {}) {
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);
      const ctx = resolveToolVideoContext(store, cwd, { seriesId, videoId, initialize: true });

      const { resolvedInput, resolvedModel, resolvedSilenceMs } = validateTranscribeInputs({
        cwd,
        config,
        video: ctx.video,
        inputPath,
        language,
        model,
        detectSilences,
        minSilenceMs,
        detectRetakes,
        asyncMode
      });

      if (asyncMode === true) {
        return enqueueAsyncToolJob({
          cwd,
          sessionId,
          seriesId: ctx.seriesId,
          videoId: ctx.videoId,
          tool: "vct_transcribe",
          engine: "faster-whisper",
          inputPath: resolvedInput,
          args: { inputPath, seriesId: ctx.seriesId, videoId: ctx.videoId, language, model: resolvedModel, detectSilences, minSilenceMs: resolvedSilenceMs, detectRetakes, async: false },
          estimatedSec: 45,
          store
        });
      }

      const slug = slugifyName(path.parse(resolvedInput).name, "recording");
      const outDir = path.join(ctx.paths.voiceoverDir, "transcripts", slug);

      const args = [
        "--input",
        resolvedInput,
        "--out-dir",
        outDir,
        "--model",
        resolvedModel,
        "--min-silence-ms",
        String(resolvedSilenceMs),
        detectSilences ? "--detect-silences" : "--no-detect-silences",
        detectRetakes ? "--detect-retakes" : "--no-detect-retakes"
      ];
      if (language && language.trim()) {
        args.push("--language", language.trim());
      }
      if (config.ffprobePath) {
        args.push("--ffprobe-path", config.ffprobePath);
      }

      const result = await runPythonScriptJson("tools/python/whisper_cut.py", args, {
        cwd,
        config,
        pythonRunner,
        binaryRunner,
        pythonResolver
      });

      store.recordJob({
        sessionId,
        worktree: cwd,
        seriesId: ctx.seriesId,
        videoId: ctx.videoId,
        tool: "vct_transcribe",
        engine: result.engine || "faster-whisper",
        status: "ok",
        inputPath: resolvedInput,
        outputPath: result.artifacts?.cutsJson || outDir,
        durationMs: Date.now() - start,
        metadata: {
          language: result.language,
          wordCount: result.wordCount,
          cutCount: result.cutCount
        }
      });

      return result;
    },

    async vct_beat_sync({ audioPath, seriesId = null, videoId = null, fps = null, sensitivity = 0.5, async: asyncMode = false } = {}) {
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);
      const ctx = resolveToolVideoContext(store, cwd, { seriesId, videoId, initialize: true });

      const { resolvedAudio, resolvedFps } = validateBeatSyncInputs({
        cwd,
        config,
        profile: ctx.profile,
        video: ctx.video,
        audioPath,
        fps,
        sensitivity,
        asyncMode
      });

      if (asyncMode === true) {
        return enqueueAsyncToolJob({
          cwd,
          sessionId,
          seriesId: ctx.seriesId,
          videoId: ctx.videoId,
          tool: "vct_beat_sync",
          engine: "librosa",
          inputPath: resolvedAudio,
          args: { audioPath, seriesId: ctx.seriesId, videoId: ctx.videoId, fps: resolvedFps, sensitivity, async: false },
          estimatedSec: 20,
          store
        });
      }

      const outDir = path.join(ctx.paths.videoDir, "beat_sync");
      const args = [
        "--input",
        resolvedAudio,
        "--fps",
        String(resolvedFps),
        "--sensitivity",
        String(sensitivity),
        "--out-dir",
        outDir
      ];

      const result = await runPythonScriptJson("tools/python/beat_sync.py", args, {
        cwd,
        config,
        pythonRunner,
        binaryRunner,
        pythonResolver
      });

      store.recordJob({
        sessionId,
        worktree: cwd,
        seriesId: ctx.seriesId,
        videoId: ctx.videoId,
        tool: "vct_beat_sync",
        engine: "librosa",
        status: "ok",
        inputPath: resolvedAudio,
        outputPath: result.artifactPath || outDir,
        durationMs: Date.now() - start,
        metadata: {
          bpm: result.bpm,
          beatCount: result.beatCount,
          onsetCount: result.onsetCount,
          fps: resolvedFps
        }
      });

      return result;
    },

    async vct_render({
      engine = null,
      seriesId = null,
      videoId = null,
      entry = "",
      inputs = null,
      outPath = "",
      previewSeconds = null,
      durationSec = null,
      resolution = null,
      fps = null,
      composition = null,
      audioPath = null,
      captionsPath = null,
      storyboardPath: explicitStoryboardPath = null,
      useVoiceover = true,
      exportJianying = false,
      jianyingName = null,
      async: asyncMode = false
    } = {}) {
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);
      const ctx = resolveToolVideoContext(store, cwd, { seriesId, videoId, initialize: true });
      const project = store.getProject(cwd);

      const { resolvedEngine, cleanPreview } = validateRenderInputs({
        engine,
        project,
        config,
        exportJianying,
        entry,
        inputs,
        outPath,
        jianyingName,
        audioPath,
        captionsPath,
        composition,
        previewSeconds,
        asyncMode
      });

      if (config.requireBrandSystem && !ctx.baseEntry) {
        throw new Error(
          'Profile gate blocked vct_render: no workspace profile (.vct/profile.json) is configured. Run vct_brand(action: "init") or vct_brand(action: "clone_style") first.'
        );
      }

      const storyboardPath =
        typeof explicitStoryboardPath === "string" && explicitStoryboardPath.trim()
          ? resolveContainedProjectFile(cwd, explicitStoryboardPath, { label: "storyboardPath" })
          : ctx.paths.storyboardPath;
      const hasStoryboard = fs.existsSync(storyboardPath);
      const isSmokeTest = cleanPreview !== null && cleanPreview <= config.smokeTestSeconds;
      if (config.requireStoryboardGate && !hasStoryboard && !isSmokeTest) {
        throw new Error(
          `Storyboard gate blocked full render: no storyboard exists for video "${ctx.videoId}" yet. Run vct_storyboard(action: "save_shots") or vct_storyboard(action: "contact_sheet") first, or run a smoke test with previewSeconds <= ${config.smokeTestSeconds}.`
        );
      }

      const profile = ctx.profile;
      const resolvedResolution = resolveRenderResolution({ resolution, profile, config });
      const resolvedFps = fps ?? profile?.format?.fps ?? config.defaultFps ?? 30;
      const entryName = typeof entry === "string" && entry.trim() ? path.parse(entry.trim()).name : resolvedEngine;
      const defaultStem = slugifyName(entryName, "render");
      const targetOut =
        typeof outPath === "string" && outPath.trim()
          ? outPath.trim()
          : path.join(ctx.paths.rendersDir, `${defaultStem}${isSmokeTest ? "_smoke" : ""}.mp4`);

      const voiceover = resolveProjectVoiceover({
        cwd, seriesId: ctx.seriesId, videoId: ctx.videoId, voiceoverDir: ctx.paths.voiceoverDir,
        audioPath, captionsPath, useVoiceover
      });
      const embedded =
        resolvedEngine === "ffmpeg"
          ? { embeddedAudio: false, embeddedCaptions: false }
          : detectCompositionEmbeddedMedia({ cwd, entry });
      const planAudioPath =
        embedded.embeddedAudio &&
        (voiceover.autoAttachedAudio || path.basename(String(voiceover.audioPath || "")).toLowerCase() === "voiceover.wav")
          ? null
          : voiceover.audioPath;
      const planCaptionsPath = embedded.embeddedCaptions ? null : voiceover.captionsPath;

      const plan = buildRenderPlan({
        engine: resolvedEngine,
        cwd,
        entry,
        inputs,
        outPath: targetOut,
        resolution: resolvedResolution,
        fps: resolvedFps,
        previewSeconds: cleanPreview,
        durationSec,
        composition,
        audioPath: planAudioPath,
        captionsPath: planCaptionsPath,
        config
      });

      const doctorReport = await doctorRunner({ config, cwd });
      const availability = checkEngineAvailability(resolvedEngine, doctorReport, { entry });
      if (!availability.available) {
        const fallback = findAvailableFallback(resolvedEngine, doctorReport);
        const fallbackNote = fallback
          ? ` Available fallback engine: "${fallback}" (re-run with engine: "${fallback}" if you want to switch).`
          : "";
        throw new Error(
          `Required runtime missing for engine "${resolvedEngine}" (${availability.missing.join(", ")}). Run vct_doctor and install: ${availability.installHint}.${fallbackNote}`
        );
      }

      if (asyncMode === true) {
        return enqueueAsyncToolJob({
          cwd,
          sessionId,
          seriesId: ctx.seriesId,
          videoId: ctx.videoId,
          tool: "vct_render",
          engine: resolvedEngine,
          inputPath: entry || (Array.isArray(inputs) ? inputs[0] : null) || null,
          args: {
            engine: resolvedEngine,
            seriesId: ctx.seriesId,
            videoId: ctx.videoId,
            entry,
            inputs,
            outPath: targetOut,
            previewSeconds: cleanPreview,
            durationSec,
            resolution: resolvedResolution,
            fps: resolvedFps,
            composition,
            audioPath,
            captionsPath,
            storyboardPath: explicitStoryboardPath,
            useVoiceover,
            exportJianying,
            jianyingName,
            async: false
          },
          estimatedSec: cleanPreview ?? durationSec ?? 60,
          store
        });
      }

      try {
        const { execRes, postMux } = await executeRenderWithVoiceover({
          plan,
          engine: resolvedEngine,
          cwd,
          entry,
          inputs,
          resolution: resolvedResolution,
          fps: resolvedFps,
          previewSeconds: cleanPreview,
          durationSec,
          composition,
          voiceover,
          useVoiceover,
          config,
          binaryRunner
        });
        const jianying = exportJianying
          ? exportJianyingRenderDraft({
              cwd,
              storyboardPath,
              outPath: plan.outPath,
              resolution: resolvedResolution,
              fps: resolvedFps,
              durationSec: cleanPreview ?? durationSec ?? 5,
              jianyingName,
              captionsPath: voiceover.captionsPath
            })
          : null;

        const ttsStopped = await maybeStopTtsAfterRender({
          previewSeconds: cleanPreview,
          config,
          ttsDaemon
        });

        return recordAndBuildRenderResult({
          store,
          sessionId,
          seriesId: ctx.seriesId,
          videoId: ctx.videoId,
          cwd,
          resolvedEngine,
          entry,
          inputs,
          plan,
          durationMs: Date.now() - start,
          resolvedResolution,
          resolvedFps,
          cleanPreview,
          isSmokeTest,
          exportJianying,
          jianying,
          voiceover,
          postMux,
          execRes,
          ttsStopped
        });
      } catch (err) {
        store.recordJob({
          sessionId,
          worktree: cwd,
          seriesId: ctx.seriesId,
          videoId: ctx.videoId,
          tool: "vct_render",
          engine: resolvedEngine,
          status: "error",
          inputPath: entry || (Array.isArray(inputs) ? inputs[0] : null) || null,
          outputPath: plan.outPath,
          durationMs: Date.now() - start,
          metadata: {
            resolution: resolvedResolution,
            fps: resolvedFps,
            previewSeconds: cleanPreview,
            isSmokeTest,
            exportJianying,
            error: err?.message || String(err)
          }
        });
        throw err;
      }
    }
  };
}
