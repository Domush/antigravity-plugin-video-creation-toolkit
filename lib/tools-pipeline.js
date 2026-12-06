import fs from "node:fs";
import path from "node:path";
import { VALID_ENGINES, VALID_WHISPER_MODELS } from "./config.js";
import { resolveProjectFile, runPythonScriptJson, slugifyName } from "./media.js";
import { getPreset, listPresets } from "./presets.js";
import { buildRenderPlan, parseResolution } from "./render-adapters.js";
import {
  executeRenderWithVoiceover,
  exportJianyingRenderDraft,
  maybeStopTtsAfterRender,
  resolveProjectVoiceover
} from "./render-voiceover.js";
import { FALLBACK_CHAINS, checkEngineAvailability, recommendRoute } from "./router.js";

function resolveWorkingDir(projectDir, getCwd) {
  if (projectDir !== undefined && projectDir !== null) {
    if (typeof projectDir !== "string" || !projectDir.trim()) {
      throw new TypeError("projectDir must be a non-empty string when provided");
    }
    return path.resolve(projectDir.trim());
  }
  return getCwd();
}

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
      detectRetakes = true
    } = {}) {
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);

      const resolvedInput = resolveProjectFile(cwd, inputPath);
      if (!fs.existsSync(resolvedInput) || !fs.statSync(resolvedInput).isFile()) {
        throw new Error(`Input media file not found: ${resolvedInput}`);
      }
      if (typeof detectSilences !== "boolean") {
        throw new TypeError("vct_transcribe detectSilences must be a boolean");
      }
      if (typeof detectRetakes !== "boolean") {
        throw new TypeError("vct_transcribe detectRetakes must be a boolean");
      }

      const resolvedModel = (model ?? config.whisperModel ?? "base").toString().trim().toLowerCase();
      if (!VALID_WHISPER_MODELS.has(resolvedModel)) {
        throw new TypeError(
          `Invalid Whisper model "${resolvedModel}". Expected one of: ${Array.from(VALID_WHISPER_MODELS).join(", ")}`
        );
      }

      const resolvedSilenceMs = minSilenceMs ?? config.minSilenceMs ?? 450;
      if (typeof resolvedSilenceMs !== "number" || !Number.isSafeInteger(resolvedSilenceMs) || resolvedSilenceMs <= 0) {
        throw new TypeError("vct_transcribe minSilenceMs must be a positive integer");
      }

      if (language !== null && language !== undefined && typeof language !== "string") {
        throw new TypeError("vct_transcribe language must be a string");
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

    async vct_beat_sync({ audioPath, fps = null, sensitivity = 0.5 } = {}) {
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);
      const brandEntry = store.getBrandSystem(cwd);

      const resolvedAudio = resolveProjectFile(cwd, audioPath);
      if (!fs.existsSync(resolvedAudio) || !fs.statSync(resolvedAudio).isFile()) {
        throw new Error(`Audio file not found: ${resolvedAudio}`);
      }

      const resolvedFps = fps ?? brandEntry?.brand?.fps ?? config.defaultFps ?? 30;
      if (typeof resolvedFps !== "number" || !Number.isFinite(resolvedFps) || resolvedFps <= 0 || resolvedFps > 240) {
        throw new TypeError("vct_beat_sync fps must be in (0, 240] (greater than 0 and at most 240)");
      }
      if (typeof sensitivity !== "number" || !Number.isFinite(sensitivity) || sensitivity <= 0 || sensitivity > 1) {
        throw new TypeError("vct_beat_sync sensitivity must be a number in (0, 1]");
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
      projectDir = null,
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
        const cwd = resolveWorkingDir(projectDir, getCwd);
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
      projectDir = null,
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
      useVoiceover = true,
      exportJianying = false,
      jianyingName = null
    } = {}) {
      const start = Date.now();
      const cwd = resolveWorkingDir(projectDir, getCwd);
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);
      const brandEntry = store.getBrandSystem(cwd);
      const project = store.getProject(cwd);

      const resolvedEngine = String(engine || project?.active_engine || config.defaultEngine || "")
        .trim()
        .toLowerCase();
      if (!VALID_ENGINES.has(resolvedEngine)) {
        throw new TypeError(
          `Invalid vct_render engine "${String(engine)}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`
        );
      }
      if (typeof exportJianying !== "boolean") {
        throw new TypeError("vct_render exportJianying must be a boolean");
      }
      if (entry !== null && entry !== undefined && typeof entry !== "string") {
        throw new TypeError("vct_render entry must be a string");
      }
      if (inputs !== null && inputs !== undefined && !Array.isArray(inputs)) {
        throw new TypeError("vct_render inputs must be an array of file paths");
      }
      if (outPath !== null && outPath !== undefined && typeof outPath !== "string") {
        throw new TypeError("vct_render outPath must be a string");
      }
      if (jianyingName !== null && jianyingName !== undefined && typeof jianyingName !== "string") {
        throw new TypeError("vct_render jianyingName must be a string");
      }
      if (audioPath !== null && audioPath !== undefined && typeof audioPath !== "string") {
        throw new TypeError("vct_render audioPath must be a string");
      }
      if (captionsPath !== null && captionsPath !== undefined && typeof captionsPath !== "string") {
        throw new TypeError("vct_render captionsPath must be a string");
      }
      if (composition !== null && composition !== undefined && typeof composition !== "string") {
        throw new TypeError("vct_render composition must be a string");
      }

      let cleanPreview = null;
      if (previewSeconds !== null && previewSeconds !== undefined) {
        if (typeof previewSeconds !== "number" || !Number.isFinite(previewSeconds) || previewSeconds <= 0) {
          throw new TypeError("vct_render previewSeconds must be a positive number");
        }
        cleanPreview = previewSeconds;
      }

      if (config.requireBrandSystem && !brandEntry) {
        throw new Error(
          'Brand gate blocked vct_render: no brand design system is configured for this workspace. Run vct_brand(action: "init") or vct_brand(action: "clone_style") first.'
        );
      }

      const storyboardPath = path.join(path.resolve(cwd), ".vct", "storyboard.json");
      const hasStoryboard = Boolean(project?.last_storyboard_at || fs.existsSync(storyboardPath));
      const isSmokeTest = cleanPreview !== null && cleanPreview <= config.smokeTestSeconds;
      if (config.requireStoryboardGate && !hasStoryboard && !isSmokeTest) {
        throw new Error(
          `Storyboard gate blocked full render: no storyboard exists for this workspace yet. Run vct_storyboard(action: "save_shots") or vct_storyboard(action: "contact_sheet") first, or run a smoke test with previewSeconds <= ${config.smokeTestSeconds}.`
        );
      }

      const resolvedResolution = parseResolution(
        resolution || brandEntry?.brand?.resolution || config.defaultResolution || "1920x1080"
      ).normalized;
      const resolvedFps = fps ?? brandEntry?.brand?.fps ?? config.defaultFps ?? 30;
      const entryName = typeof entry === "string" && entry.trim() ? path.parse(entry.trim()).name : resolvedEngine;
      const defaultStem = slugifyName(entryName, "render");
      const targetOut =
        typeof outPath === "string" && outPath.trim()
          ? outPath.trim()
          : path.join(".vct", "renders", `${defaultStem}${isSmokeTest ? "_smoke" : ""}.mp4`);

      const voiceover = resolveProjectVoiceover({ cwd, audioPath, captionsPath, useVoiceover });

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
        audioPath: voiceover.audioPath,
        captionsPath: voiceover.captionsPath,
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

        const durationMs = Date.now() - start;
        store.recordJob({
          sessionId,
          worktree: cwd,
          tool: "vct_render",
          engine: resolvedEngine,
          status: "ok",
          inputPath: entry || (Array.isArray(inputs) ? inputs[0] : null) || null,
          outputPath: plan.outPath,
          durationMs,
          metadata: {
            resolution: resolvedResolution,
            fps: resolvedFps,
            previewSeconds: cleanPreview,
            isSmokeTest,
            exportJianying,
            jianyingDraftDir: jianying?.draftDir || null,
            autoAttachedAudio: voiceover.autoAttachedAudio,
            autoAttachedCaptions: voiceover.autoAttachedCaptions,
            postMuxed: Boolean(postMux),
            ttsStopped
          }
        });

        return {
          engine: resolvedEngine,
          outPath: plan.outPath,
          resolution: resolvedResolution,
          fps: resolvedFps,
          previewSeconds: cleanPreview,
          isSmokeTest,
          durationMs,
          commandPreview: `${path.basename(plan.command)} ${plan.args.slice(0, 6).join(" ")}`,
          adapterResult: execRes.result,
          voiceover: {
            audioPath: voiceover.audioPath,
            captionsPath: voiceover.captionsPath,
            autoAttachedAudio: voiceover.autoAttachedAudio,
            autoAttachedCaptions: voiceover.autoAttachedCaptions,
            postMuxed: Boolean(postMux)
          },
          ttsStopped,
          jianying: jianying
            ? {
                draftDir: jianying.draftDir,
                draftContentPath: jianying.draftContentPath,
                draftMetaPath: jianying.draftMetaPath
              }
            : null
        };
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
