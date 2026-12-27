import fs from "node:fs";
import path from "node:path";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "./doctor.js";
import { runEditorialGate } from "./editorial-gate.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { analyzeScript, buildResearchAxisTakeaways, extractYouTubeVideoId } from "./research.js";
import { resolveProjectFile, runPythonScriptJson, slugifyName } from "./media.js";
import { resolveSeriesChainIds } from "./tools-brand-axes.js";
import { readTailLogLines, resolveJobLogPath, resolveToolVideoContext, terminateWorkerPid } from "./video-context.js";

const VALID_STATUS_ACTIONS = new Set(["get", "list", "logs", "cancel"]);

function parseJobMetadata(rawJson) {
  if (typeof rawJson !== "string" || !rawJson.trim()) return {};
  try {
    return JSON.parse(rawJson);
  } catch (err) {
    process.stderr.write(`[vct-status] Failed to parse job metadata_json: ${err?.message || String(err)}\n`);
    return { rawMetadata: rawJson };
  }
}

/**
 * Create environment diagnostic, research, and workspace status MCP tool handlers.
 */
export function createResearchTools({
  store,
  readStore = null,
  getCwd,
  getSessionId,
  doctorRunner,
  youtubeFetcher,
  pythonRunner,
  binaryRunner,
  pythonResolver
}) {
  const roStore = readStore || store;
  return {
    async vct_doctor() {
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = roStore.getConfig(cwd, { allowMalformedConfig: true });
      const report = await doctorRunner({ config, cwd });
      const stats = roStore.getStats(cwd);
      // Global runtime cache updates intentionally share doctor summaries across workspaces;
      // roStore.recordJob is a no-op when the workspace DB is not yet open.
      roStore.setRuntimeCache(DOCTOR_CACHE_KEY, summarizeDoctorReport(report), { ttlMs: DOCTOR_CACHE_TTL_MS });

      roStore.recordJob({
        sessionId,
        worktree: cwd,
        tool: "vct_doctor",
        status: "ok",
        durationMs: Date.now() - start
      });

      return {
        ...report,
        configSources: config._sources,
        workspaceStats: stats
      };
    },

    async vct_research({
      mode = "video",
      seriesId = null,
      videoId = null,
      url = "",
      lang = "en",
      days = 90,
      maxItems = 20,
      includeContactSheet = false,
      scriptPath = "",
      text = "",
      targetAudience = undefined,
      language = undefined,
      maxSentenceWords = undefined,
      save = false,
      async: runAsync = false
    } = {}) {
      if (typeof runAsync !== "boolean") {
        throw new TypeError("vct_research async must be a boolean");
      }
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = (mode === "script_check" ? roStore : store).getConfig(cwd);

      if (mode === "script_check") {
        let content = text;
        let resolvedScript = null;
        if (scriptPath && typeof scriptPath === "string" && scriptPath.trim()) {
          resolvedScript = resolveProjectFile(cwd, scriptPath);
          if (!fs.existsSync(resolvedScript) || !fs.statSync(resolvedScript).isFile()) {
            throw new Error(`Script file not found: ${resolvedScript}`);
          }
          content = fs.readFileSync(resolvedScript, "utf8");
        }
        if (runAsync) {
          return enqueueAsyncToolJob({
            cwd,
            sessionId,
            seriesId,
            videoId,
            tool: "vct_research",
            engine: "script_check",
            inputPath: resolvedScript,
            args: { mode, seriesId, videoId, url, lang, days, maxItems, includeContactSheet, scriptPath, text, targetAudience, language, maxSentenceWords, save },
            estimatedSec: 2,
            store
          });
        }
        const ctx = resolveToolVideoContext(roStore, cwd, { seriesId, videoId, initialize: false });
        const editorialScript = ctx.profile?.editorial?.script || {};
        const wpm = typeof editorialScript.targetWpm === "number" && Number.isFinite(editorialScript.targetWpm) ? editorialScript.targetWpm : 150;
        const resolvedAudience = targetAudience ?? editorialScript.targetAudience ?? "end-users";
        const resolvedLanguage = language ?? editorialScript.language ?? null;
        const forbiddenPhrases = Array.isArray(editorialScript.forbiddenPhrases) ? editorialScript.forbiddenPhrases : [];
        const analysis = analyzeScript(content, {
          wpm,
          forbiddenPhrases,
          targetAudience: resolvedAudience,
          language: resolvedLanguage,
          ...(maxSentenceWords !== undefined ? { maxSentenceWords } : {})
        });
        const editorialGate = runEditorialGate({
          text: content,
          targetWpm: wpm,
          forbiddenPhrases
        });
        roStore.recordJob({
          sessionId,
          worktree: cwd,
          seriesId: ctx.seriesId,
          videoId: ctx.videoId,
          tool: "vct_research",
          status: "ok",
          inputPath: resolvedScript,
          durationMs: Date.now() - start,
          metadata: { mode, wordCount: analysis.wordCount, editorialOk: editorialGate.ok }
        });
        return { mode, seriesId: ctx.seriesId, videoId: ctx.videoId, scriptPath: resolvedScript, analysis, editorialGate };
      }

      if (mode === "channel") {
        if (typeof url !== "string" || !url.trim()) {
          throw new TypeError("vct_research mode='channel' requires a non-empty url");
        }
        if (typeof days !== "number" || !Number.isSafeInteger(days) || days < 0) {
          throw new TypeError("vct_research days must be a non-negative integer");
        }
        if (typeof maxItems !== "number" || !Number.isSafeInteger(maxItems) || maxItems <= 0 || maxItems > 100) {
          throw new TypeError("vct_research maxItems must be an integer between 1 and 100");
        }
        if (runAsync) {
          return enqueueAsyncToolJob({
            cwd,
            sessionId,
            seriesId,
            videoId,
            tool: "vct_research",
            engine: "yt_dlp",
            inputPath: url.trim(),
            args: { mode, seriesId, videoId, url, lang, days, maxItems, includeContactSheet, scriptPath, text, save },
            estimatedSec: 45,
            store
          });
        }

        const channel = await runPythonScriptJson(
          "tools/python/yt_research.py",
          ["--mode", "channel", "--url", url.trim(), "--days", String(days), "--max-items", String(maxItems)],
          { cwd, config, pythonRunner, binaryRunner, pythonResolver }
        );

        let savedPath = null;
        if (save) {
          const researchDir = path.join(path.resolve(cwd), ".vct", "research");
          fs.mkdirSync(researchDir, { recursive: true });
          const slug = slugifyName(channel.channelTitle || url.trim(), "channel");
          savedPath = path.join(researchDir, `channel_${slug}.json`);
          fs.writeFileSync(savedPath, JSON.stringify(channel, null, 2) + "\n", "utf8");
        }

        store.recordJob({
          sessionId,
          worktree: cwd,
          ...(seriesId ? { seriesId } : {}),
          ...(videoId ? { videoId } : {}),
          tool: "vct_research",
          engine: channel.source || "yt_dlp",
          status: "ok",
          inputPath: url.trim(),
          outputPath: savedPath,
          durationMs: Date.now() - start,
          metadata: { mode, totalItems: channel.totalItems, medianViews: channel.medianViews }
        });

        const axisTakeaways = buildResearchAxisTakeaways({ mode: "channel", channel });
        return { mode, savedPath, channel, axisTakeaways };
      }

      if (mode === "video" || mode === "transcript") {
        if (typeof url !== "string" || !url.trim()) {
          throw new TypeError(`vct_research mode='${mode}' requires a non-empty url`);
        }
        if (typeof lang !== "string" || !lang.trim()) {
          throw new TypeError("vct_research lang must be a non-empty string");
        }

        const trimmedUrl = url.trim();
        const ytId = extractYouTubeVideoId(trimmedUrl);
        const usePython = !ytId || (mode === "video" && Boolean(includeContactSheet));
        if (runAsync) {
          return enqueueAsyncToolJob({
            cwd,
            sessionId,
            seriesId,
            videoId,
            tool: "vct_research",
            engine: usePython ? "yt_dlp" : "youtubei",
            inputPath: trimmedUrl,
            args: { mode, seriesId, videoId, url, lang, days, maxItems, includeContactSheet, scriptPath, text, save },
            estimatedSec: usePython && includeContactSheet ? 60 : 15,
            store
          });
        }

        let video;
        let engine = "youtubei";
        if (usePython) {
          engine = "yt_dlp";
          if (mode === "transcript") {
            const pyRes = await runPythonScriptJson(
              "tools/python/yt_research.py",
              ["--mode", "transcript", "--url", trimmedUrl, "--lang", lang.trim()],
              { cwd, config, pythonRunner, binaryRunner, pythonResolver }
            );
            video = {
              videoId: pyRes.id || slugifyName(trimmedUrl, "video"),
              url: pyRes.url || trimmedUrl,
              title: pyRes.title || null,
              author: pyRes.author || null,
              lengthSeconds: pyRes.durationSec ?? null,
              availableCaptionLanguages: pyRes.availableCaptionLanguages || [],
              transcriptLanguage: pyRes.transcriptLanguage || null,
              transcriptText: pyRes.transcriptText || "",
              transcriptSegments: pyRes.transcriptSegments || []
            };
          } else {
            const videosOutDir = path.join(path.resolve(cwd), ".vct", "research", "videos");
            const args = [
              "--mode",
              "video",
              "--url",
              trimmedUrl,
              "--out-dir",
              videosOutDir,
              includeContactSheet ? "--include-contact-sheet" : "--no-include-contact-sheet"
            ];
            if (config.ffmpegPath) args.push("--ffmpeg-path", config.ffmpegPath);
            if (config.ffprobePath) args.push("--ffprobe-path", config.ffprobePath);

            const pyRes = await runPythonScriptJson("tools/python/yt_research.py", args, {
              cwd,
              config,
              pythonRunner,
              binaryRunner,
              pythonResolver
            });
            const first = (Array.isArray(pyRes.videos) && pyRes.videos[0]) || {};
            video = {
              videoId: first.id || ytId || slugifyName(trimmedUrl, "video"),
              url: first.url || trimmedUrl,
              title: first.title || null,
              author: first.author || null,
              lengthSeconds: first.durationSec ?? null,
              width: first.width ?? null,
              height: first.height ?? null,
              fps: first.fps ?? null,
              videoPath: first.videoPath || null,
              contactSheetPath: first.contactSheetPath || null,
              transcriptLanguage: null,
              transcriptText: "",
              transcriptSegments: []
            };
          }
        } else {
          video = await youtubeFetcher(trimmedUrl, { lang });
        }

        let savedPath = null;
        if (save) {
          const researchDir = path.join(path.resolve(cwd), ".vct", "research");
          fs.mkdirSync(researchDir, { recursive: true });
          const safeId = slugifyName(video.videoId, "research");
          savedPath = path.join(researchDir, `${safeId}.json`);
          fs.writeFileSync(savedPath, JSON.stringify(video, null, 2) + "\n", "utf8");
        }

        store.recordJob({
          sessionId,
          worktree: cwd,
          ...(seriesId ? { seriesId } : {}),
          ...(videoId ? { videoId } : {}),
          tool: "vct_research",
          engine,
          status: "ok",
          inputPath: video.url,
          outputPath: savedPath || video.contactSheetPath || video.videoPath || null,
          durationMs: Date.now() - start,
          metadata: { mode, videoId: video.videoId }
        });
        const axisTakeaways = mode === "video" ? buildResearchAxisTakeaways({ mode, video }) : null;
        return { mode, savedPath, video, ...(axisTakeaways ? { axisTakeaways } : {}) };
      }

      throw new Error(
        `Unsupported vct_research mode "${mode}". Expected video, channel, transcript, or script_check.`
      );
    },

    async vct_status({ jobId = null, action = null, seriesId = null, videoId = null, tailLines = 25, limit = 15, tool = null, status = null } = {}) {
      const cwd = getCwd();
      let resolvedAction;
      if (action !== null && action !== undefined) {
        if (typeof action !== "string" || !VALID_STATUS_ACTIONS.has(action.trim())) {
          throw new TypeError(
            `Invalid vct_status action "${String(action)}". Expected one of: get, list, logs, cancel.`
          );
        }
        resolvedAction = action.trim();
      } else {
        resolvedAction = jobId !== null && jobId !== undefined ? "get" : "list";
      }

      const rawTail = tailLines ?? 25;
      if (typeof rawTail !== "number" || !Number.isSafeInteger(rawTail) || rawTail < 1) {
        throw new TypeError("vct_status tailLines must be a positive integer");
      }
      const tailCount = Math.min(500, rawTail);

      if (resolvedAction === "list") {
        const rawLimit = limit ?? 15;
        if (typeof rawLimit !== "number" || !Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) {
          throw new TypeError("vct_status limit must be an integer between 1 and 200");
        }
        if (tool !== null && tool !== undefined && (typeof tool !== "string" || !tool.trim())) {
          throw new TypeError("vct_status tool filter must be a non-empty string when provided");
        }
        if (status !== null && status !== undefined && (typeof status !== "string" || !status.trim())) {
          throw new TypeError("vct_status status filter must be a non-empty string when provided");
        }
        const config = roStore.getConfig(cwd);
        // roStore.maybePrune is an intentional no-op on read-only views so listing status never creates a workspace DB.
        roStore.maybePrune({
          maxJobAgeDays: config.maxJobAgeDays,
          maxDatabaseSizeMB: config.maxDatabaseSizeMB
        });
        const stats = roStore.getStats(cwd);
        const jobs = roStore.listJobs({
          worktree: cwd,
          tool: tool?.trim() || null,
          status: status?.trim() || null,
          ...(seriesId ? { seriesId } : {}),
          ...(videoId ? { videoId } : {}),
          limit: rawLimit
        });
        const pointer = roStore.readWorkspacePointer(cwd);
        const activeSeriesId = pointer?.activeSeriesId ?? stats?.activeSeriesId ?? stats?.project?.active_series_id ?? "default";
        const activeVideoId = pointer?.activeVideoId ?? stats?.activeVideoId ?? stats?.project?.active_video_id ?? "default";
        const effectiveSeriesId = seriesId ?? pointer?.activeSeriesId ?? null;
        const seriesChain = effectiveSeriesId ? resolveSeriesChainIds(roStore, cwd, effectiveSeriesId) : null;
        const learnedRules = roStore.listLearnedRules({
          scope: "all",
          worktree: cwd,
          ...(effectiveSeriesId ? { seriesId: effectiveSeriesId, seriesChain } : {}),
          limit: 20
        });
        return { action: "list", activeSeriesId, activeVideoId, pointer, stats, config, jobs, learnedRules };
      }

      if (typeof jobId !== "number" || !Number.isSafeInteger(jobId) || jobId <= 0) {
        throw new TypeError(`vct_status action='${resolvedAction}' requires a positive integer jobId`);
      }

      const job = roStore.getJob(jobId);
      if (!job) {
        throw new Error(`Job #${jobId} not found in workspace ${cwd}`);
      }

      if (resolvedAction === "cancel") {
        if (job.status !== "running") {
          return {
            action: "cancel",
            jobId: job.id,
            cancelled: false,
            terminatedPid: null,
            job
          };
        }
        const terminated = terminateWorkerPid(job.pid);
        const createdMs = Date.parse(job.created_at);
        const durationMs = Number.isFinite(createdMs) ? Math.max(job.duration_ms || 0, Date.now() - createdMs) : (job.duration_ms || 0);
        const updated = store.updateJob(job.id, {
          status: "cancelled",
          stage: "cancelled",
          durationMs,
          metadata: {
            ...parseJobMetadata(job.metadata_json),
            cancelledAt: new Date().toISOString(),
            terminatedPid: terminated ? job.pid : null
          }
        });
        return {
          action: "cancel",
          jobId: job.id,
          cancelled: true,
          terminatedPid: terminated ? job.pid : null,
          job: updated || { ...job, status: "cancelled", stage: "cancelled" }
        };
      }

      const resolvedLogPath = resolveJobLogPath(cwd, job);
      const logInfo = readTailLogLines(resolvedLogPath, tailCount);
      if (resolvedAction === "logs") {
        return {
          action: "logs",
          jobId: job.id,
          seriesId: job.series_id ?? null,
          videoId: job.video_id ?? null,
          status: job.status,
          stage: job.stage ?? null,
          pid: job.pid ?? null,
          logPath: resolvedLogPath ?? null,
          tailLines: tailCount,
          totalLogLines: logInfo.totalLines,
          logLines: logInfo.lines
        };
      }

      return {
        action: "get",
        jobId: job.id,
        seriesId: job.series_id ?? null,
        videoId: job.video_id ?? null,
        job: {
          ...job,
          progressPct: job.progress_pct ?? null,
          outputPath: job.output_path ?? null,
          logPath: resolvedLogPath ?? null,
          heartbeatAt: job.heartbeat_at ?? null,
          metadata: parseJobMetadata(job.metadata_json)
        },
        tailLines: tailCount,
        totalLogLines: logInfo.totalLines,
        logLines: logInfo.lines
      };
    }
  };
}
