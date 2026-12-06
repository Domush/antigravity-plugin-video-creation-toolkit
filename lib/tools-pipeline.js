import fs from "node:fs";
import path from "node:path";
import { VALID_WHISPER_MODELS } from "./config.js";
import { resolveProjectFile, runPythonScriptJson, slugifyName } from "./media.js";

/**
 * Create Python pipeline MCP tool handlers (vct_transcribe, vct_beat_sync).
 */
export function createPipelineTools({ store, getCwd, getSessionId, pythonRunner, binaryRunner, pythonResolver }) {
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
    }
  };
}
