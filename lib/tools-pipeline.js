import fs from "node:fs";
import path from "node:path";
import { resolveEffectiveWhisperModel } from "./whisper-model-selector.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { resolveContainedProjectFile, runPythonScriptJson, slugifyName } from "./media.js";
import { buildRenderPlan } from "./render-adapters.js";
import {
  applyRenderAudioMastering,
  hasRenderMasteringOptions,
  resolveEffectiveRenderPlan,
  runRenderPreflightAndStaleness,
  validateRenderExtraInputs
} from "./render-preflight-master.js";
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
import { runVideoDirProductionGate } from "./production-gate.js";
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
 * Create internal pipeline handlers (transcribe, beat_sync) and the `vct_render` MCP tool handler.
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
    async handleTranscribe({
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
          tool: "vct_audio",
          engine: "faster-whisper",
          inputPath: resolvedInput,
          args: { action: "transcribe", inputPath, seriesId: ctx.seriesId, videoId: ctx.videoId, language, model: resolvedModel, detectSilences, minSilenceMs: resolvedSilenceMs, detectRetakes, async: false },
          estimatedSec: 45,
          store
        });
      }

      const slug = slugifyName(path.parse(resolvedInput).name, "recording");
      const outDir = path.join(ctx.paths.voiceoverDir, "transcripts", slug);

      const effectiveModel = await resolveEffectiveWhisperModel(resolvedModel);
      const args = [
        "--input",
        resolvedInput,
        "--out-dir",
        outDir,
        "--model",
        effectiveModel,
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
        tool: "vct_audio",
        engine: result.engine || "faster-whisper",
        status: "ok",
        inputPath: resolvedInput,
        outputPath: result.artifacts?.cutsJson || outDir,
        durationMs: Date.now() - start,
        metadata: {
          action: "transcribe",
          language: result.language,
          wordCount: result.wordCount,
          cutCount: result.cutCount
        }
      });

      return result;
    },

    async handleBeatSync({ audioPath, seriesId = null, videoId = null, fps = null, sensitivity = 0.5, async: asyncMode = false } = {}) {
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
          tool: "vct_audio",
          engine: "librosa",
          inputPath: resolvedAudio,
          args: { action: "beat_sync", audioPath, seriesId: ctx.seriesId, videoId: ctx.videoId, fps: resolvedFps, sensitivity, async: false },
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
        tool: "vct_audio",
        engine: "librosa",
        status: "ok",
        inputPath: resolvedAudio,
        outputPath: result.artifactPath || outDir,
        durationMs: Date.now() - start,
        metadata: {
          action: "beat_sync",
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
      skipPreflight = false,
      skipProductionGate = false,
      musicPath = null,
      sfxCues = null,
      bgmGainDb = null,
      targetLufs = null,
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
      validateRenderExtraInputs({ skipPreflight, musicPath, sfxCues, bgmGainDb, targetLufs });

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
      const preflightInfo = runRenderPreflightAndStaleness({
        cwd, seriesId: ctx.seriesId, videoId: ctx.videoId, entry,
        storyboardPath, scriptPath: ctx.paths.scriptPath, hasStoryboard,
        audioPath: voiceover.audioPath, maxDurationSec: profile?.format?.maxDurationSec ?? null,
        skipPreflight
      });
      const productionGate = runVideoDirProductionGate({
        paths: ctx.paths, profile, skip: Boolean(skipProductionGate), throwOnFailure: !isSmokeTest
      });
      if (productionGate.warning) preflightInfo.warnings.push(productionGate.warning);
      if (isSmokeTest && !productionGate.ok) {
        preflightInfo.warnings.push(`Production gate reported ${productionGate.violations.length} violation(s) during smoke test.`);
      }
      const embedded =
        resolvedEngine === "ffmpeg"
          ? { embeddedAudio: false, embeddedCaptions: false }
          : detectCompositionEmbeddedMedia({ cwd, entry });
      if (embedded.embeddedAudio && hasRenderMasteringOptions({ musicPath, sfxCues, bgmGainDb, targetLufs })) {
        throw new Error(
          "vct_render mastering options (musicPath, sfxCues, bgmGainDb, targetLufs) cannot be combined with a composition that embeds its own audio; remove embedded audio or run vct_audio({ action: \"master\" }) separately."
        );
      }
      const planAudioPath =
        embedded.embeddedAudio &&
        (voiceover.autoAttachedAudio || path.basename(String(voiceover.audioPath || "")).toLowerCase() === "voiceover.wav")
          ? null
          : voiceover.audioPath;
      const planCaptionsPath = embedded.embeddedCaptions ? null : voiceover.captionsPath;

      const planOpts = {
        engine: resolvedEngine, cwd, entry, inputs, outPath: targetOut,
        resolution: resolvedResolution, fps: resolvedFps, previewSeconds: cleanPreview,
        durationSec, composition, config
      };
      const plan = buildRenderPlan({ ...planOpts, audioPath: planAudioPath, captionsPath: planCaptionsPath });

      const doctorReport = await doctorRunner({ config, cwd });
      const availability = checkEngineAvailability(resolvedEngine, doctorReport, { entry });
      if (!availability.available) {
        const fallback = findAvailableFallback(resolvedEngine, doctorReport);
        const fallbackNote = fallback
          ? ` Available fallback engine: "${fallback}" (re-run with engine: "${fallback}" if you want to switch).`
          : "";
        throw new Error(
          `Required runtime missing for engine "${resolvedEngine}" (${availability.missing.join(", ")}). Run vct_system({ action: "doctor" }) and install: ${availability.installHint}.${fallbackNote}`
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
            skipPreflight,
            skipProductionGate,
            musicPath,
            sfxCues,
            bgmGainDb,
            targetLufs,
            async: false
          },
          estimatedSec: cleanPreview ?? durationSec ?? 60,
          store
        });
      }

      try {
        const mastered = await applyRenderAudioMastering({
          cwd, voiceoverDir: ctx.paths.voiceoverDir, voiceover,
          musicPath, sfxCues, bgmGainDb, targetLufs, profile, config, binaryRunner
        });
        const effectiveVoiceover = mastered.voiceover;
        const effectivePlan = resolveEffectiveRenderPlan({
          plan, audioMaster: mastered.audioMaster, embedded, planOpts, planCaptionsPath
        });
        const { execRes, postMux } = await executeRenderWithVoiceover({
          plan: effectivePlan,
          engine: resolvedEngine,
          cwd,
          entry,
          inputs,
          resolution: resolvedResolution,
          fps: resolvedFps,
          previewSeconds: cleanPreview,
          durationSec,
          composition,
          voiceover: effectiveVoiceover,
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
              captionsPath: effectiveVoiceover.captionsPath
            })
          : null;

        const ttsStopped = await maybeStopTtsAfterRender({
          previewSeconds: cleanPreview,
          config,
          ttsDaemon
        });

        const baseResult = recordAndBuildRenderResult({
          store,
          sessionId,
          seriesId: ctx.seriesId,
          videoId: ctx.videoId,
          cwd,
          resolvedEngine,
          entry,
          inputs,
          plan: effectivePlan,
          durationMs: Date.now() - start,
          resolvedResolution,
          resolvedFps,
          cleanPreview,
          isSmokeTest,
          exportJianying,
          jianying,
          voiceover: effectiveVoiceover,
          postMux,
          execRes,
          ttsStopped
        });
        return {
          ...baseResult,
          storyboardStaleness: preflightInfo.storyboardStaleness,
          productionGate: { ok: productionGate.ok, skipped: productionGate.skipped, violations: productionGate.violations, metrics: productionGate.metrics },
          ...(preflightInfo.preflight ? { preflight: preflightInfo.preflight } : {}),
          ...(preflightInfo.warnings.length > 0 ? { warnings: preflightInfo.warnings } : {}),
          ...(mastered.audioMaster ? { audioMaster: mastered.audioMaster } : {})
        };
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
