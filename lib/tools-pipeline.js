import fs from "node:fs";
import path from "node:path";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { resolveProjectFile, runPythonScriptJson, slugifyName } from "./media.js";
import { getPreset, listPresets } from "./presets.js";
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
import { FALLBACK_CHAINS, checkEngineAvailability, recommendRoute } from "./router.js";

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
 * Create pipeline, routing, and render MCP tool handlers (vct_transcribe, vct_beat_sync, vct_route, vct_render).
 */
export function createPipelineTools({
  store,
  getCwd,
  getSessionId,
  doctorRunner,
  pythonRunner,
  nodeRunner = null,
  binaryRunner,
  pythonResolver,
  browserFinder,
  ttsDaemon = null
}) {
  return {
    async vct_transcribe({
      inputPath,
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

      const { resolvedInput, resolvedModel, resolvedSilenceMs } = validateTranscribeInputs({
        cwd,
        config,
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
          tool: "vct_transcribe",
          engine: "faster-whisper",
          inputPath: resolvedInput,
          args: { inputPath, language, model: resolvedModel, detectSilences, minSilenceMs: resolvedSilenceMs, detectRetakes, async: false },
          estimatedSec: 45,
          store
        });
      }

      const slug = slugifyName(path.parse(resolvedInput).name, "recording");
      const outDir = path.join(path.resolve(cwd), ".vct", "transcripts", slug);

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

    async vct_beat_sync({ audioPath, fps = null, sensitivity = 0.5, async: asyncMode = false } = {}) {
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);
      const brandEntry = store.getBrandSystem(cwd);

      const { resolvedAudio, resolvedFps } = validateBeatSyncInputs({
        cwd,
        config,
        brandEntry,
        audioPath,
        fps,
        sensitivity,
        asyncMode
      });

      if (asyncMode === true) {
        return enqueueAsyncToolJob({
          cwd,
          sessionId,
          tool: "vct_beat_sync",
          engine: "librosa",
          inputPath: resolvedAudio,
          args: { audioPath, fps: resolvedFps, sensitivity, async: false },
          estimatedSec: 20,
          store
        });
      }

      const outDir = path.join(path.resolve(cwd), ".vct", "beat_sync");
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

    async vct_route({
      action = "recommend",
      contentType = "",
      aesthetic = "",
      inputs = null,
      aspectRatio = null,
      category = "all",
      engine = null,
      tag = null,
      query = null,
      id = null
    } = {}) {
      if (action === "list_presets") {
        const presets = listPresets({ category, engine, tag, query });
        return { action, category, presets };
      }

      if (action === "get_preset") {
        const cleanCategory = category === "all" || category === null ? null : category;
        const preset = getPreset(id, { category: cleanCategory });
        if (!preset) {
          throw new Error(`Preset not found: "${id}". Run vct_route(action: "list_presets") to inspect available presets.`);
        }
        return { action, preset };
      }

      if (action === "recommend") {
        const start = Date.now();
        const cwd = getCwd();
        const sessionId = getSessionId();
        const config = store.getConfig(cwd);
        const brandEntry = store.getBrandSystem(cwd);
        const resolvedAspect = aspectRatio || brandEntry?.brand?.aspectRatio || "16:9";
        const doctorReport = await doctorRunner({ config, cwd });

        const route = recommendRoute({
          contentType,
          aesthetic,
          inputs,
          availableRuntimes: doctorReport,
          aspectRatio: resolvedAspect
        });

        store.recordJob({
          sessionId,
          worktree: cwd,
          tool: "vct_route",
          engine: route.primaryEngine,
          status: "ok",
          durationMs: Date.now() - start,
          metadata: {
            contentType: route.contentType,
            aesthetic: route.aesthetic,
            runtimeAvailable: route.runtimeAvailable,
            fallbackEngine: route.fallbackEngine
          }
        });

        return { action, ...route };
      }

      throw new Error(`Unsupported vct_route action "${action}". Expected recommend, list_presets, or get_preset.`);
    },

    async vct_render({
      engine = null,
      entry = "",
      inputs = null,
      outPath = "",
      previewSeconds = null,
      durationSec = null,
      resolution = null,
      fps = null,
      composition = "Main",
      audioPath = null,
      captionsPath = null,
      dataPath = null,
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
      const brandEntry = store.getBrandSystem(cwd);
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

      if (config.requireBrandSystem && !brandEntry) {
        throw new Error(
          'Brand gate blocked vct_render: no brand design system is configured for this workspace. Run vct_brand(action: "init") or vct_brand(action: "clone_style") first.'
        );
      }

      const storyboardPath =
        typeof explicitStoryboardPath === "string" && explicitStoryboardPath.trim()
          ? resolveProjectFile(cwd, explicitStoryboardPath)
          : path.join(path.resolve(cwd), ".vct", "storyboard.json");
      const hasStoryboard = fs.existsSync(storyboardPath);
      const isSmokeTest = cleanPreview !== null && cleanPreview <= config.smokeTestSeconds;
      if (config.requireStoryboardGate && !hasStoryboard && !isSmokeTest) {
        throw new Error(
          `Storyboard gate blocked full render: no storyboard exists for this workspace yet. Run vct_storyboard(action: "save_shots") or vct_storyboard(action: "contact_sheet") first, or run a smoke test with previewSeconds <= ${config.smokeTestSeconds}.`
        );
      }

      const resolvedResolution = resolveRenderResolution({ resolution, brandEntry, config });
      const resolvedFps = fps ?? brandEntry?.brand?.fps ?? config.defaultFps ?? 30;
      const entryName = typeof entry === "string" && entry.trim() ? path.parse(entry.trim()).name : resolvedEngine;
      const defaultStem = slugifyName(entryName, "render");
      const targetOut =
        typeof outPath === "string" && outPath.trim()
          ? outPath.trim()
          : path.join(".vct", "renders", `${defaultStem}${isSmokeTest ? "_smoke" : ""}.mp4`);

      const voiceover = resolveProjectVoiceover({ cwd, audioPath, captionsPath, useVoiceover });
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
        dataPath,
        config,
        browserFinder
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
          tool: "vct_render",
          engine: resolvedEngine,
          inputPath: entry || (Array.isArray(inputs) ? inputs[0] : null) || null,
          args: {
            engine: resolvedEngine,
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
            dataPath,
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
          dataPath,
          voiceover,
          useVoiceover,
          config,
          browserFinder,
          binaryRunner,
          nodeRunner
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
