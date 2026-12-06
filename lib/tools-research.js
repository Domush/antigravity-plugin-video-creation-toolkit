import fs from "node:fs";
import path from "node:path";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "./doctor.js";
import { analyzeScript, extractYouTubeVideoId } from "./research.js";
import { resolveProjectFile, runPythonScriptJson, slugifyName } from "./media.js";

/**
 * Create environment diagnostic, research, and workspace status MCP tool handlers.
 */
export function createResearchTools({
  store,
  getCwd,
  getSessionId,
  doctorRunner,
  youtubeFetcher,
  pythonRunner,
  binaryRunner,
  pythonResolver
}) {
  return {
    async vct_doctor() {
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);
      const report = await doctorRunner({ config, cwd });
      const stats = store.getStats(cwd);
      store.setRuntimeCache(DOCTOR_CACHE_KEY, summarizeDoctorReport(report), { ttlMs: DOCTOR_CACHE_TTL_MS });

      store.recordJob({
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
      url = "",
      lang = "en",
      days = 90,
      maxItems = 20,
      includeContactSheet = false,
      scriptPath = "",
      text = "",
      save = false
    } = {}) {
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();
      const config = store.getConfig(cwd);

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
        const brandEntry = store.getBrandSystem(cwd);
        const wpm =
          typeof brandEntry?.brand?.script?.targetWpm === "number" && Number.isFinite(brandEntry.brand.script.targetWpm)
            ? brandEntry.brand.script.targetWpm
            : 150;
        const forbiddenPhrases = Array.isArray(brandEntry?.brand?.script?.forbiddenPhrases)
          ? brandEntry.brand.script.forbiddenPhrases
          : [];
        const analysis = analyzeScript(content, { wpm, forbiddenPhrases });
        store.recordJob({
          sessionId,
          worktree: cwd,
          tool: "vct_research",
          status: "ok",
          inputPath: resolvedScript,
          durationMs: Date.now() - start,
          metadata: { mode, wordCount: analysis.wordCount }
        });
        return { mode, scriptPath: resolvedScript, analysis };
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
          tool: "vct_research",
          engine: channel.source || "yt_dlp",
          status: "ok",
          inputPath: url.trim(),
          outputPath: savedPath,
          durationMs: Date.now() - start,
          metadata: { mode, totalItems: channel.totalItems, medianViews: channel.medianViews }
        });

        return { mode, savedPath, channel };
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
          tool: "vct_research",
          engine,
          status: "ok",
          inputPath: video.url,
          outputPath: savedPath || video.contactSheetPath || video.videoPath || null,
          durationMs: Date.now() - start,
          metadata: { mode, videoId: video.videoId }
        });
        return { mode, savedPath, video };
      }

      throw new Error(
        `Unsupported vct_research mode "${mode}". Expected video, channel, transcript, or script_check.`
      );
    },

    async vct_status({ limit = 15 } = {}) {
      const cwd = getCwd();
      const config = store.getConfig(cwd);
      store.maybePrune({
        maxJobAgeDays: config.maxJobAgeDays,
        maxDatabaseSizeMB: config.maxDatabaseSizeMB
      });
      const stats = store.getStats(cwd);
      const jobs = store.listJobs({ worktree: cwd, limit });
      const learnedRules = store.listLearnedRules({ scope: "all", worktree: cwd, limit: 20 });

      return {
        stats,
        config,
        jobs,
        learnedRules
      };
    }
  };
}
