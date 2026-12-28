import fs from "node:fs";
import path from "node:path";
import { runEditorialGate } from "./editorial-gate.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { analyzeScript, buildResearchAxisTakeaways, extractYouTubeVideoId } from "./research.js";
import { resolveProjectFile, runPythonScriptJson, slugifyName } from "./media.js";
import { resolveToolVideoContext } from "./video-context.js";

/**
 * Create the `vct_research` MCP tool handler for YouTube outlier scans, clip downloads, transcripts, and script checks.
 */
export function createResearchTools({
  store,
  readStore = null,
  getCwd,
  getSessionId,
  youtubeFetcher,
  pythonRunner,
  binaryRunner,
  pythonResolver
}) {
  const roStore = readStore || store;
  return {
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
    }
  };
}
