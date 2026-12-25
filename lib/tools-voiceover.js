import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { resolvePythonCommand } from "./doctor.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { execBinary } from "./media.js";
import { concatenateVoiceoverSegments, readWavInfo } from "./media-audio.js";
import { ttsDaemon as defaultTtsDaemon } from "./tts-daemon.js";
import {
  applyPronunciationHints,
  buildSegmentWavFilename,
  clearSynthesizedStaleFlags,
  computeCacheHash,
  computeFileSha256,
  readExistingManifest,
  resolveQuantizationAndBackend,
  resolveSegmentsSource,
  resolveTargetSegmentIndex,
  resolveVoiceSettings,
  round3,
  runWhisperAlignment,
  syncStoryboardDurations
} from "./voiceover-helpers.js";

/**
 * Create vct_voiceover MCP tool handler for Higgs Audio v3 (audio.cpp) synthesis, caching, LUFS concat, Whisper alignment, and storyboard sync.
 */
export function createVoiceoverTools({
  store = null,
  config: staticConfig = null,
  getCwd = null,
  cwd: staticCwd = null,
  getSessionId = () => "ephemeral",
  ttsDaemon = defaultTtsDaemon,
  binaryRunner = execBinary,
  pythonRunner = null,
  pythonResolver = resolvePythonCommand
} = {}) {
  return {
    async vct_voiceover(args = {}) {
      const start = Date.now();
      const action = args.action || "synthesize";
      if (args.async !== undefined && typeof args.async !== "boolean") {
        throw new TypeError("vct_voiceover async must be a boolean");
      }
      const runAsync = Boolean(args.async);
      const cwd = typeof getCwd === "function" ? getCwd() : (staticCwd || process.cwd());
      const sessionId = typeof getSessionId === "function" ? getSessionId() : "ephemeral";
      const config = store ? store.getConfig(cwd) : (staticConfig || {});
      const profileEntry = store ? store.loadProfile(cwd) : null;
      const editorialVo = profileEntry?.profile?.editorial?.voiceover || {};
      const formatLufs = profileEntry?.profile?.format?.targetLufs;
      const brandVo = {
        ...editorialVo,
        ...(typeof formatLufs === "number" && Number.isFinite(formatLufs) ? { targetLufs: formatLufs } : {})
      };

      if (action === "status") {
        const manifestPath = path.join(path.resolve(cwd), ".vct", "voiceover", "manifest.json");
        const manifest = readExistingManifest(manifestPath);
        return {
          action,
          daemon: ttsDaemon.getStatus(),
          manifestExists: Boolean(manifest),
          manifestPath: manifest ? manifestPath : null,
          manifest
        };
      }

      if (action === "stop") {
        const stopped = await ttsDaemon.stopServer();
        return { action, ok: true, stopped: Boolean(stopped?.stopped), ...stopped };
      }

      if (action === "setup") {
        const { quantization, backend } = resolveQuantizationAndBackend({ args, brandVo, config });
        if (args.binDir !== undefined && args.binDir !== null && typeof args.binDir !== "string") {
          throw new TypeError("vct_voiceover binDir must be a string or null");
        }
        if (args.cacheDir !== undefined && args.cacheDir !== null && typeof args.cacheDir !== "string") {
          throw new TypeError("vct_voiceover cacheDir must be a string or null");
        }
        if (runAsync) {
          if (!store) {
            throw new Error("vct_voiceover async mode requires an active VctStore");
          }
          return enqueueAsyncToolJob({
            cwd,
            sessionId,
            tool: "vct_voiceover",
            engine: "higgs_audio_v3",
            inputPath: null,
            args: { ...args, action: "setup", quantization, backend, async: false },
            estimatedSec: 180,
            store
          });
        }
        const setupRes = await ttsDaemon.setupModels({
          quantization,
          backend,
          binDir: args.binDir ?? config?.ttsBinDir ?? null,
          cacheDir: args.cacheDir ?? config?.ttsCacheDir ?? null,
          config,
          cwd
        });
        store?.recordJob?.({
          sessionId,
          worktree: cwd,
          tool: "vct_voiceover",
          engine: "higgs_audio_v3",
          status: "ok",
          durationMs: Date.now() - start,
          metadata: {
            action: "setup",
            quantization: setupRes?.quantization || quantization,
            backend: setupRes?.backend || backend
          }
        });
        return { action, ...setupRes };
      }

      if (action !== "synthesize" && action !== "synthesize_segment") {
        throw new Error(
          `Unsupported vct_voiceover action "${action}". Expected synthesize, synthesize_segment, status, stop, or setup.`
        );
      }

      const voice = resolveVoiceSettings({ args, brandVo, config, cwd });
      const effectiveConfig = { ...config, ttsMode: voice.ttsMode };
      const source = resolveSegmentsSource({
        text: args.text,
        segments: args.segments,
        defaultPauseMs: voice.pauseBetweenSegmentsMs,
        store,
        cwd
      });

      const targetIdx =
        action === "synthesize_segment"
          ? resolveTargetSegmentIndex(source.segments, { segmentId: args.segmentId, index: args.index })
          : null;

      if (runAsync) {
        if (!store) {
          throw new Error("vct_voiceover async mode requires an active VctStore");
        }
        return enqueueAsyncToolJob({
          cwd,
          sessionId,
          tool: "vct_voiceover",
          engine: "higgs_audio_v3",
          inputPath: null,
          args: { ...args, action, async: false },
          estimatedSec: action === "synthesize_segment" ? 15 : Math.max(15, source.segments.length * 15),
          store
        });
      }

      const voiceoverDir = path.join(path.resolve(cwd), ".vct", "voiceover");
      const segmentsDir = path.join(voiceoverDir, "segments");
      const manifestPath = path.join(voiceoverDir, "manifest.json");
      const masterWavPath = path.join(voiceoverDir, "voiceover.wav");
      fs.mkdirSync(segmentsDir, { recursive: true });

      const prevManifest = readExistingManifest(manifestPath);
      const prevById = new Map();
      for (const prevSeg of prevManifest?.segments || []) {
        if (prevSeg?.id) prevById.set(prevSeg.id, prevSeg);
      }

      const synthesizedIds = new Set();
      const usedWavNames = new Set();
      const segResults = [];
      let detectedSampleRate = prevManifest?.sampleRate || null;
      let resolvedQuantization = prevManifest?.quantization || voice.quantization;
      let resolvedBackend = prevManifest?.backend || voice.backend;

      // Chain segment-0 WAV + text as voice_ref/reference_text for segments >= 1 when no user referenceAudio is given
      let seg0RefAudio = null;
      let seg0RefText = null;
      let seg0RefHash = null;

      for (let i = 0; i < source.segments.length; i += 1) {
        const seg = source.segments[i];
        let segWavName = buildSegmentWavFilename(seg.id);
        if (usedWavNames.has(segWavName)) {
          const idHash = crypto.createHash("sha256").update(String(seg.id)).digest("hex").slice(0, 8);
          segWavName = `${segWavName.replace(/\.wav$/i, "")}_${idHash}.wav`;
        }
        usedWavNames.add(segWavName);
        const segWavPath = path.join(segmentsDir, segWavName);
        const ttsText = applyPronunciationHints(seg.text, seg.pronunciationHints);

        const useChainedRef = !voice.referenceAudio && i > 0;
        const effRefAudio = voice.referenceAudio || (useChainedRef ? seg0RefAudio : null);
        const effRefText = voice.referenceAudio ? voice.referenceText : (useChainedRef ? seg0RefText : null);
        const effRefHash = voice.referenceAudio ? voice.referenceAudioHash : (useChainedRef ? seg0RefHash : null);

        const segHash = computeCacheHash(seg, voice, {
          referenceAudioHash: effRefHash,
          referenceText: effRefText
        });
        const prevSeg = prevById.get(seg.id);
        const wavExists = fs.existsSync(segWavPath) && fs.statSync(segWavPath).isFile() && fs.statSync(segWavPath).size > 0;
        const prevPathMatches = prevSeg?.audioPath === segWavPath;

        if (action === "synthesize_segment" && i !== targetIdx) {
          if (!wavExists || !prevPathMatches) {
            throw new Error(
              `Sibling segment WAV missing or out of date for "${seg.id}" (${segWavPath}). Run vct_voiceover({ action: "synthesize" }) first.`
            );
          }
          const wavInfo = readWavInfo(segWavPath);
          const durationSec = wavInfo?.durationSec ?? prevSeg?.durationSec ?? seg.estimatedDurationSec ?? 1;
          if (!detectedSampleRate && wavInfo?.sampleRate) detectedSampleRate = wavInfo.sampleRate;
          segResults.push({ seg, audioPath: segWavPath, hash: prevSeg?.hash || segHash, durationSec, cached: true });
          if (i === 0 && !voice.referenceAudio) {
            seg0RefAudio = segWavPath;
            seg0RefText = ttsText;
            seg0RefHash = computeFileSha256(segWavPath);
          }
          continue;
        }

        const isCacheHit =
          action === "synthesize" &&
          !voice.force &&
          wavExists &&
          prevPathMatches &&
          prevSeg?.hash === segHash &&
          seg.stale !== true;

        if (isCacheHit) {
          const wavInfo = readWavInfo(segWavPath);
          const durationSec = wavInfo?.durationSec ?? prevSeg?.durationSec ?? seg.estimatedDurationSec ?? 1;
          if (!detectedSampleRate && wavInfo?.sampleRate) detectedSampleRate = wavInfo.sampleRate;
          synthesizedIds.add(seg.id);
          segResults.push({ seg, audioPath: segWavPath, hash: segHash, durationSec, cached: true });
          if (i === 0 && !voice.referenceAudio) {
            seg0RefAudio = segWavPath;
            seg0RefText = ttsText;
            seg0RefHash = computeFileSha256(segWavPath);
          }
          continue;
        }

        const synthRes = await ttsDaemon.synthesize({
          text: ttsText,
          outputPath: segWavPath,
          quantization: voice.quantization,
          backend: voice.backend,
          speed: voice.speed,
          referenceAudio: effRefAudio,
          referenceText: effRefText,
          autoDownload: voice.autoDownload,
          config: effectiveConfig,
          cwd
        });

        if (!fs.existsSync(segWavPath) || fs.statSync(segWavPath).size === 0) {
          throw new Error(`TTS synthesis did not produce a non-empty WAV file at ${segWavPath}`);
        }
        const wavInfo = readWavInfo(segWavPath);
        if (synthRes?.sampleRate || wavInfo?.sampleRate) {
          detectedSampleRate = synthRes?.sampleRate || wavInfo?.sampleRate;
        }
        if (synthRes?.quantization) resolvedQuantization = synthRes.quantization;
        if (synthRes?.backend) resolvedBackend = synthRes.backend;
        const durationSec = synthRes?.durationSec ?? wavInfo?.durationSec ?? seg.estimatedDurationSec ?? 1;
        synthesizedIds.add(seg.id);
        segResults.push({ seg, audioPath: segWavPath, hash: segHash, durationSec, cached: false });

        if (i === 0 && !voice.referenceAudio) {
          seg0RefAudio = segWavPath;
          seg0RefText = ttsText;
          seg0RefHash = computeFileSha256(segWavPath);
        }
      }

      const concatRes = await concatenateVoiceoverSegments({
        segments: segResults.map((r) => ({ audioPath: r.audioPath, pauseAfterMs: r.seg.pauseAfterMs })),
        pauseBetweenSegmentsMs: voice.pauseBetweenSegmentsMs,
        outputPath: masterWavPath,
        targetLufs: voice.targetLufs,
        sampleRate: detectedSampleRate,
        ffmpegPath: config?.ffmpegPath || "ffmpeg",
        binaryRunner,
        cwd
      });

      let cursorSec = 0;
      const manifestSegments = segResults.map((r, idx) => {
        const startSec = round3(cursorSec);
        const dur = round3(r.durationSec);
        const endSec = round3(startSec + dur);
        const pauseAfterMs = idx < segResults.length - 1 ? (r.seg.pauseAfterMs ?? voice.pauseBetweenSegmentsMs) : 0;
        cursorSec = round3(endSec + pauseAfterMs / 1000);
        return {
          id: r.seg.id,
          index: r.seg.index,
          title: r.seg.title,
          audioPath: r.audioPath,
          hash: r.hash,
          startSec,
          endSec,
          durationSec: dur,
          pauseAfterMs,
          cached: r.cached
        };
      });

      if (source.fromProjectScript && source.scriptDoc) {
        clearSynthesizedStaleFlags({ store, cwd, scriptDoc: source.scriptDoc, synthesizedIds });
      }

      const warnings = [];
      let captionsPath = null;
      let wordsPath = null;
      const alignmentLanguage =
        (typeof args.language === "string" && args.language.trim()) ||
        source.scriptDoc?.language ||
        profileEntry?.profile?.editorial?.script?.language ||
        "";
      if (voice.autoTranscribe) {
        try {
          const aligned = await runWhisperAlignment({
            masterWavPath,
            voiceoverDir,
            cwd,
            config,
            language: alignmentLanguage,
            pythonRunner,
            binaryRunner,
            pythonResolver
          });
          captionsPath = aligned.captionsPath;
          wordsPath = aligned.wordsPath;
        } catch (err) {
          warnings.push(`Whisper alignment skipped: ${err?.message || String(err)}`);
        }
      }

      const manifest = {
        version: 1,
        engine: "higgs_audio_v3",
        updatedAt: new Date().toISOString(),
        quantization: resolvedQuantization,
        backend: resolvedBackend,
        speed: voice.speed,
        sampleRate: concatRes.sampleRate || detectedSampleRate || 44100,
        totalDurationSec: round3(cursorSec),
        targetLufs: voice.targetLufs,
        pauseBetweenSegmentsMs: voice.pauseBetweenSegmentsMs,
        voiceoverPath: masterWavPath,
        captionsPath,
        wordsPath,
        segments: manifestSegments
      };
      fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");

      const sbSync = voice.syncStoryboard && store
        ? syncStoryboardDurations({ store, cwd, sessionId, manifestSegments, startMs: start })
        : { storyboardSynced: false, updatedShotCount: 0 };

      const synthesizedCount = manifestSegments.filter((s) => !s.cached).length;
      const cachedCount = manifestSegments.filter((s) => s.cached).length;

      store?.recordJob?.({
        sessionId,
        worktree: cwd,
        tool: "vct_voiceover",
        engine: "higgs_audio_v3",
        status: warnings.length > 0 ? "warn" : "ok",
        outputPath: masterWavPath,
        durationMs: Date.now() - start,
        metadata: {
          action,
          quantization: resolvedQuantization,
          backend: resolvedBackend,
          segmentCount: manifestSegments.length,
          synthesizedCount,
          cachedCount,
          totalDurationSec: manifest.totalDurationSec,
          warnings
        }
      });

      return {
        action,
        engine: "higgs_audio_v3",
        quantization: resolvedQuantization,
        backend: resolvedBackend,
        speed: voice.speed,
        sampleRate: manifest.sampleRate,
        totalDurationSec: manifest.totalDurationSec,
        targetLufs: voice.targetLufs,
        voiceoverPath: masterWavPath,
        manifestPath,
        captionsPath,
        wordsPath,
        segments: manifestSegments,
        synthesizedCount,
        cachedCount,
        storyboardSynced: sbSync.storyboardSynced,
        updatedShotCount: sbSync.updatedShotCount,
        warnings
      };
    }
  };
}
