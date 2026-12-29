/**
 * MCP tool handler factory for project-agnostic YouTube publishing (`vct_publish`).
 */
import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { resolveContainedProjectFile } from "./media.js";
import { runVideoDirProductionGate } from "./production-gate.js";
import { PUBLISH_ACTIONS } from "./tool-schemas-publish.js";
import { resolveToolVideoContext } from "./video-context.js";
import { refreshYoutubeAccessToken } from "./youtube-oauth.js";
import {
  DEFAULT_PROCESSING_POLL_INTERVAL_MS,
  DEFAULT_PROCESSING_TIMEOUT_MS,
  MAX_VIDEOS_PER_BATCH,
  draftYoutubeMetadata,
  fetchLiveVideoStatuses,
  publishVideoToYoutube
} from "./youtube-publish.js";

function readOptionalProjectJson(cwd, filePath, label) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  return readJsonObjectStrict(resolveContainedProjectFile(cwd, filePath, { label }), label);
}

function assertBooleanFlag(value, name) {
  if (value !== undefined && value !== null && typeof value !== "boolean") {
    throw new TypeError(`vct_publish ${name} must be a boolean`);
  }
}

async function resolveAccessToken({ explicitToken, env, fetchImpl }) {
  if (typeof explicitToken === "string" && explicitToken.trim()) return explicitToken.trim();
  const clientId = typeof env?.YOUTUBE_CLIENT_ID === "string" ? env.YOUTUBE_CLIENT_ID.trim() : "";
  const clientSecret = typeof env?.YOUTUBE_CLIENT_SECRET === "string" ? env.YOUTUBE_CLIENT_SECRET.trim() : "";
  const refreshToken = typeof env?.YOUTUBE_REFRESH_TOKEN === "string" ? env.YOUTUBE_REFRESH_TOKEN.trim() : "";
  const missing = [!clientId && "YOUTUBE_CLIENT_ID", !clientSecret && "YOUTUBE_CLIENT_SECRET", !refreshToken && "YOUTUBE_REFRESH_TOKEN"].filter(Boolean);
  if (missing.length > 0) {
    throw new Error(`Missing YouTube OAuth credentials: ${missing.join(", ")}. Pass accessToken or configure OAuth environment variables.`);
  }
  return refreshYoutubeAccessToken({ clientId, clientSecret, refreshToken, fetchImpl });
}

function loadVideoArtifacts(cwd, paths) {
  return {
    script: readOptionalProjectJson(cwd, paths?.videoDir ? path.join(paths.videoDir, "script.json") : null, "vct_publish script.json"),
    voiceoverManifest: readOptionalProjectJson(cwd, paths?.voiceoverDir ? path.join(paths.voiceoverDir, "manifest.json") : null, "vct_publish voiceover manifest.json")
  };
}

function validateSyncVideoIds(videoIds) {
  if (!Array.isArray(videoIds) || videoIds.length === 0) {
    throw new TypeError("vct_publish action='sync_status' requires a non-empty videoIds array");
  }
  const seen = new Set();
  const cleanIds = [];
  for (let i = 0; i < videoIds.length; i += 1) {
    if (typeof videoIds[i] !== "string" || !videoIds[i].trim()) {
      throw new TypeError(`vct_publish videoIds[${i}] must be a non-empty string`);
    }
    const id = videoIds[i].trim();
    if (!seen.has(id)) { seen.add(id); cleanIds.push(id); }
  }
  return cleanIds;
}

/**
 * Create the `vct_publish` MCP tool handler with injectable store, fetch, sleep, clock, and env.
 */
export function createPublishTools({
  store, readStore = null, getCwd, getSessionId = () => "default",
  fetchImpl = globalThis.fetch, sleepImpl = undefined, nowFn = Date.now, env = process.env
} = {}) {
  const roStore = readStore || store;

  return {
    async vct_publish({
      action = "draft_metadata", seriesId = null, videoId = null, videoPath = null, thumbnailPath = null,
      title = null, description = null, tags = null, categoryId = null, privacyStatus = null, publishAt = null,
      playlistId = null, playlistTitle = null, resumeVideoId = null, waitForProcessing = true,
      processingTimeoutMs = DEFAULT_PROCESSING_TIMEOUT_MS, processingPollIntervalMs = DEFAULT_PROCESSING_POLL_INTERVAL_MS,
      containsSyntheticMedia = null, publishingProfile = null, videoIds = null, accessToken = null,
      requireProductionGate = false, skipProductionGate = false,
      dryRun = false, async: asyncMode = false
    } = {}) {
      if (!PUBLISH_ACTIONS.includes(action)) {
        throw new Error(`Unsupported vct_publish action "${action}". Expected one of: ${PUBLISH_ACTIONS.join(", ")}.`);
      }
      assertBooleanFlag(dryRun, "dryRun");
      assertBooleanFlag(asyncMode, "async");
      assertBooleanFlag(waitForProcessing, "waitForProcessing");
      assertBooleanFlag(requireProductionGate, "requireProductionGate");
      assertBooleanFlag(skipProductionGate, "skipProductionGate");

      const start = Date.now();
      const cwd = getCwd();
      const sessionId = typeof getSessionId === "function" ? getSessionId() : "default";

      if (action === "draft_metadata") {
        const ctx = resolveToolVideoContext(roStore, cwd, { seriesId, videoId, initialize: false });
        const { script, voiceoverManifest } = loadVideoArtifacts(cwd, ctx.paths);
        return { action, seriesId: ctx.seriesId, videoId: ctx.videoId, ...draftYoutubeMetadata({ script, voiceoverManifest, video: ctx.video, publishingProfile }) };
      }

      if (action === "sync_status") {
        const cleanIds = validateSyncVideoIds(videoIds);
        if (dryRun) {
          const batches = [];
          for (let i = 0; i < cleanIds.length; i += MAX_VIDEOS_PER_BATCH) {
            batches.push(cleanIds.slice(i, i + MAX_VIDEOS_PER_BATCH));
          }
          return {
            action,
            dryRun: true,
            totalIds: cleanIds.length,
            batchCount: batches.length,
            maxVideosPerBatch: MAX_VIDEOS_PER_BATCH,
            batches
          };
        }
        const token = await resolveAccessToken({ explicitToken: accessToken, env, fetchImpl });
        const statusMap = await fetchLiveVideoStatuses(cleanIds, { accessToken: token, fetchImpl, batchSize: MAX_VIDEOS_PER_BATCH });
        return {
          action,
          batches: Math.ceil(cleanIds.length / MAX_VIDEOS_PER_BATCH),
          totalQueried: cleanIds.length,
          foundCount: statusMap.size,
          missingIds: cleanIds.filter((id) => !statusMap.has(id)),
          statuses: Object.fromEntries(statusMap.entries())
        };
      }

      const ctx = resolveToolVideoContext(dryRun ? roStore : store, cwd, { seriesId, videoId, initialize: !dryRun });
      const cleanResumeId = typeof resumeVideoId === "string" && resumeVideoId.trim() ? resumeVideoId.trim() : null;
      if (!cleanResumeId && (typeof videoPath !== "string" || !videoPath.trim())) {
        throw new TypeError("vct_publish action='upload' requires videoPath unless resumeVideoId is provided");
      }
      const containedVideoPath = cleanResumeId ? null : resolveContainedProjectFile(cwd, videoPath, { label: "vct_publish videoPath" });
      const containedThumbPath = thumbnailPath !== null && thumbnailPath !== undefined
        ? resolveContainedProjectFile(cwd, thumbnailPath, { label: "vct_publish thumbnailPath" })
        : null;

      const { script, voiceoverManifest } = loadVideoArtifacts(cwd, ctx.paths);
      const productionGate = runVideoDirProductionGate({
        paths: ctx.paths, profile: ctx.profile, script,
        requireGate: Boolean(requireProductionGate),
        skip: Boolean(skipProductionGate),
        throwOnFailure: !dryRun
      });
      const draft = draftYoutubeMetadata({ script, voiceoverManifest, video: ctx.video, publishingProfile });
      const mergedMetadata = {
        ...draft,
        ...(typeof title === "string" && title.trim() ? { title: title.trim() } : {}),
        ...(typeof description === "string" ? { description } : {}),
        ...(Array.isArray(tags) ? { tags } : {}),
        ...(typeof categoryId === "string" && categoryId.trim() ? { categoryId: categoryId.trim() } : {}),
        ...(typeof containsSyntheticMedia === "boolean" ? { containsSyntheticMedia } : {})
      };
      const resolvedPrivacy = privacyStatus || draft.privacyStatus || "private";
      const resolvedPlaylistId = playlistId ?? draft.playlistId ?? null;
      const resolvedPlaylistTitle = playlistTitle ?? draft.playlistTitle ?? null;

      if (asyncMode === true && dryRun !== true) {
        return enqueueAsyncToolJob({
          cwd, sessionId, seriesId: ctx.seriesId, videoId: ctx.videoId,
          tool: "vct_publish", engine: "youtube", inputPath: containedVideoPath, estimatedSec: 120, store,
          args: {
            action: "upload", seriesId: ctx.seriesId, videoId: ctx.videoId,
            videoPath: containedVideoPath, thumbnailPath: containedThumbPath,
            title: mergedMetadata.title, description: mergedMetadata.description, tags: mergedMetadata.tags,
            categoryId: mergedMetadata.categoryId, privacyStatus: resolvedPrivacy, publishAt,
            playlistId: resolvedPlaylistId, playlistTitle: resolvedPlaylistTitle, resumeVideoId: cleanResumeId,
            waitForProcessing, processingTimeoutMs, processingPollIntervalMs,
            requireProductionGate: Boolean(requireProductionGate), skipProductionGate: Boolean(skipProductionGate),
            containsSyntheticMedia: mergedMetadata.containsSyntheticMedia, dryRun: false, async: false
          }
        });
      }

      const token = dryRun ? null : await resolveAccessToken({ explicitToken: accessToken, env, fetchImpl });
      const result = await publishVideoToYoutube({
        videoPath: containedVideoPath, thumbnailPath: containedThumbPath, metadata: mergedMetadata,
        privacyStatus: resolvedPrivacy, publishAt, playlistId: resolvedPlaylistId, playlistTitle: resolvedPlaylistTitle,
        resumeVideoId: cleanResumeId, waitForProcessing, processingTimeoutMs, processingPollIntervalMs,
        dryRun: Boolean(dryRun), accessToken: token, fetchImpl, ...(sleepImpl ? { sleepImpl } : {}), nowFn
      });

      if (!dryRun && result.status === "published" && result.dryRun === false) {
        if (ctx.videoId && typeof store?.updateVideo === "function") {
          store.updateVideo(cwd, ctx.videoId, { status: "published" });
        }
        if (typeof store?.recordJob === "function") {
          store.recordJob({
            sessionId, worktree: cwd, seriesId: ctx.seriesId, videoId: ctx.videoId,
            tool: "vct_publish", engine: "youtube", status: "ok",
            inputPath: containedVideoPath, outputPath: result.watchUrl, durationMs: Date.now() - start,
            metadata: { youtubeVideoId: result.videoId, privacyStatus: result.privacyStatus, publishAt: result.publishAt, scheduled: result.scheduled }
          });
        }
      }
      return {
        action,
        seriesId: ctx.seriesId,
        videoId: ctx.videoId,
        productionGate: { ok: productionGate.ok, skipped: productionGate.skipped, violations: productionGate.violations, metrics: productionGate.metrics, ...(productionGate.warning ? { warning: productionGate.warning } : {}) },
        ...result
      };
    }
  };
}
