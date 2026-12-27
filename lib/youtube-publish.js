/**
 * Project-agnostic YouTube Data API v3 metadata drafting, processing polling,
 * batched status sync, and strict-order video publishing workflow.
 * Order: private upload -> processing poll -> thumbnail (<= 2 MiB) -> playlist -> final status/publishAt.
 */
import fs from "node:fs";
import path from "node:path";
import { sanitizeApiErrorText } from "./youtube-oauth.js";

export const MAX_VIDEOS_PER_BATCH = 50;
export const MAX_THUMBNAIL_BYTES = 2 * 1024 * 1024;
export const DEFAULT_PROCESSING_TIMEOUT_MS = 600_000;
export const DEFAULT_PROCESSING_POLL_INTERVAL_MS = 15_000;
export const DEFAULT_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;

export const YOUTUBE_VIDEOS_API_URL = "https://www.googleapis.com/youtube/v3/videos";
export const YOUTUBE_UPLOAD_VIDEOS_URL = "https://www.googleapis.com/upload/youtube/v3/videos";
export const YOUTUBE_THUMBNAIL_UPLOAD_URL = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set";
export const YOUTUBE_PLAYLISTS_API_URL = "https://www.googleapis.com/youtube/v3/playlists";
export const YOUTUBE_PLAYLIST_ITEMS_API_URL = "https://www.googleapis.com/youtube/v3/playlistItems";

const MAX_TITLE_LENGTH = 100;
const MAX_DESCRIPTION_LENGTH = 5000;
const MAX_TAGS_TOTAL_CHARS = 500;
const VALID_PRIVACY = new Set(["public", "unlisted", "private"]);
const FAILED_PROCESSING = new Set(["failed", "terminated"]);
const FAILED_UPLOAD = new Set(["failed", "rejected"]);
const ALLOWED_THUMB_MIME = new Map([[".png", "image/png"], [".jpg", "image/jpeg"], [".jpeg", "image/jpeg"]]);
const WRITABLE_STATUS_FIELDS = Object.freeze([
  "privacyStatus", "embeddable", "license", "publicStatsViewable",
  "selfDeclaredMadeForKids", "publishAt", "containsSyntheticMedia"
]);

const defaultSleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const isPlainObject = (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const resumeHint = (id) => `Video "${id}" remains safely private; resume with resumeVideoId="${id}".`;

function assertNonEmptyStr(value, name) {
  if (typeof value !== "string" || !value.trim()) throw new TypeError(`${name} must be a non-empty string`);
  return value.trim();
}

function formatChapterTimestamp(totalSeconds) {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(sec / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const rem = sec % 60;
  return hrs > 0
    ? `${hrs}:${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`
    : `${mins}:${String(rem).padStart(2, "0")}`;
}

function truncateAtWordBoundary(text, maxLen) {
  const clean = String(text ?? "").trim();
  if (clean.length <= maxLen) return clean;
  const sliced = clean.slice(0, maxLen).trimEnd();
  const lastSpace = sliced.lastIndexOf(" ");
  return lastSpace > Math.floor(maxLen * 0.6) ? sliced.slice(0, lastSpace).trimEnd() : sliced;
}

function normalizeTags(rawTags, maxTotalChars = MAX_TAGS_TOTAL_CHARS) {
  const seen = new Set();
  const out = [];
  let total = 0;
  for (const raw of Array.isArray(rawTags) ? rawTags : []) {
    if (typeof raw !== "string") continue;
    const tag = raw.trim();
    if (!tag || seen.has(tag.toLowerCase())) continue;
    if (total + tag.length + (out.length > 0 ? 1 : 0) > maxTotalChars) break;
    seen.add(tag.toLowerCase());
    out.push(tag);
    total += tag.length + (out.length > 1 ? 1 : 0);
  }
  return out;
}

function assertRegularFile(filePath, label) {
  const abs = path.resolve(assertNonEmptyStr(filePath, label));
  let stat;
  try { stat = fs.lstatSync(abs); } catch (err) { throw new Error(`${label} not found: "${abs}"`, { cause: err }); }
  if (stat.isSymbolicLink()) throw new Error(`Refusing symlink for ${label}: "${abs}"`);
  if (!stat.isFile()) throw new Error(`Expected regular file for ${label}: "${abs}"`);
  if (stat.size <= 0) throw new Error(`${label} is empty: "${abs}"`);
  return { abs, bytes: stat.size };
}

async function fetchJsonOrThrow(fetchImpl, url, init, { label, secrets, hint = "" }) {
  const res = await fetchImpl(url, init);
  if (!res?.ok) {
    const raw = typeof res?.text === "function" ? await res.text() : "";
    const detail = sanitizeApiErrorText(raw, secrets);
    throw new Error(`${label} failed (${res?.status ?? "unknown"}): ${detail}${hint ? `. ${hint}` : ""}`);
  }
  return res.json();
}

/**
 * Validate a PNG/JPEG thumbnail file against existence, symlink safety, and YouTube's 2 MiB ceiling.
 */
export function validateThumbnailFile(thumbnailPath, maxBytes = MAX_THUMBNAIL_BYTES) {
  const { abs, bytes } = assertRegularFile(thumbnailPath, "thumbnailPath");
  const ext = path.extname(abs).toLowerCase();
  const mimeType = ALLOWED_THUMB_MIME.get(ext);
  if (!mimeType) throw new Error(`Unsupported thumbnail format "${ext || "(none)"}" for "${abs}". Expected .png, .jpg, or .jpeg.`);
  if (bytes > maxBytes) throw new Error(`Thumbnail "${abs}" (${bytes} bytes) exceeds ${maxBytes} byte limit.`);
  return { path: abs, mimeType, bytes };
}

/**
 * Derive YouTube chapter markers from voiceover manifest timings (preferred) or script estimates.
 * Returns `{ chapters, text }` (empty when fewer than 3 strictly advancing markers exist).
 */
export function deriveYoutubeChapters({ script = null, voiceoverManifest = null } = {}) {
  const scriptSegs = Array.isArray(script?.segments) ? script.segments : [];
  const manifestSegs = Array.isArray(voiceoverManifest?.segments) ? voiceoverManifest.segments : [];
  const titleById = new Map();
  for (const seg of scriptSegs) {
    if (isPlainObject(seg) && typeof seg.id === "string" && typeof seg.title === "string" && seg.title.trim()) {
      titleById.set(seg.id, seg.title.trim());
    }
  }
  const source = manifestSegs.length > 0 ? manifestSegs : scriptSegs;
  const chapters = [];
  let lastSec = -1;
  for (let i = 0; i < source.length; i += 1) {
    const seg = source[i];
    if (!isPlainObject(seg)) continue;
    const rawSec = typeof seg.startSec === "number" && Number.isFinite(seg.startSec) ? Math.max(0, Math.floor(seg.startSec)) : 0;
    const sec = chapters.length === 0 ? 0 : rawSec;
    if (sec <= lastSec) continue;
    lastSec = sec;
    const rawTitle = (typeof seg.title === "string" && seg.title.trim()) || titleById.get(seg.id) || `Section ${i + 1}`;
    chapters.push({ id: typeof seg.id === "string" ? seg.id : `seg-${i + 1}`, seconds: sec, timestamp: formatChapterTimestamp(sec), title: rawTitle.replace(/\s+/g, " ").trim() });
  }
  if (chapters.length < 3) return { chapters: [], text: "" };
  return { chapters, text: chapters.map((c) => `${c.timestamp} ${c.title}`).join("\n") };
}

/**
 * Draft project-agnostic YouTube metadata (title, description, chapters, tags) from video artifacts.
 */
export function draftYoutubeMetadata({ script = null, voiceoverManifest = null, video = null, publishingProfile = null } = {}) {
  const pub = isPlainObject(publishingProfile) ? publishingProfile : {};
  const maxTitle = Number.isInteger(pub.maxTitleLength) && pub.maxTitleLength > 0 ? pub.maxTitleLength : MAX_TITLE_LENGTH;
  const maxDesc = Number.isInteger(pub.maxDescriptionLength) && pub.maxDescriptionLength > 0 ? pub.maxDescriptionLength : MAX_DESCRIPTION_LENGTH;
  const rawTitle = (typeof script?.title === "string" && script.title.trim()) || (typeof video?.title === "string" && video.title.trim()) || "Untitled Video";
  const { chapters, text: chapterText } = deriveYoutubeChapters({ script, voiceoverManifest });
  const lead = (typeof script?.summary === "string" && script.summary.trim()) || (typeof script?.description === "string" && script.description.trim()) || (typeof script?.segments?.[0]?.text === "string" ? script.segments[0].text.trim() : "");
  const sections = [lead, chapterText ? `Chapters:\n${chapterText}` : "", typeof pub.descriptionFooter === "string" ? pub.descriptionFooter.trim() : ""].filter(Boolean);
  const privacyRaw = typeof pub.defaultPrivacy === "string" ? pub.defaultPrivacy.trim().toLowerCase() : "private";
  return {
    title: truncateAtWordBoundary(rawTitle, maxTitle),
    description: truncateAtWordBoundary(sections.join("\n\n"), maxDesc),
    tags: normalizeTags([...(Array.isArray(script?.tags) ? script.tags : []), ...(Array.isArray(pub.defaultTags) ? pub.defaultTags : [])]),
    chapters,
    chapterText,
    categoryId: pub.categoryId ? String(pub.categoryId).trim() : "22",
    privacyStatus: VALID_PRIVACY.has(privacyRaw) ? privacyRaw : "private",
    defaultLanguage: typeof pub.defaultLanguage === "string" && pub.defaultLanguage.trim() ? pub.defaultLanguage.trim() : null,
    defaultAudioLanguage: typeof pub.defaultAudioLanguage === "string" && pub.defaultAudioLanguage.trim() ? pub.defaultAudioLanguage.trim() : null,
    containsSyntheticMedia: typeof pub.containsSyntheticMedia === "boolean" ? pub.containsSyntheticMedia : false,
    playlistId: typeof pub.playlistId === "string" && pub.playlistId.trim() ? pub.playlistId.trim() : null,
    playlistTitle: typeof pub.playlistTitle === "string" && pub.playlistTitle.trim() ? pub.playlistTitle.trim() : null
  };
}

/**
 * Poll YouTube `videos.list?part=processingDetails,status` until processing completes, fails, or times out.
 */
export async function waitForVideoProcessing({
  videoId, accessToken, timeoutMs = DEFAULT_PROCESSING_TIMEOUT_MS, pollIntervalMs = DEFAULT_PROCESSING_POLL_INTERVAL_MS,
  videosApiUrl = YOUTUBE_VIDEOS_API_URL, fetchImpl = globalThis.fetch, sleepImpl = defaultSleep, nowFn = Date.now, logger = null
} = {}) {
  const cleanId = assertNonEmptyStr(videoId, "waitForVideoProcessing videoId");
  const cleanToken = assertNonEmptyStr(accessToken, "waitForVideoProcessing accessToken");
  if (typeof timeoutMs !== "number" || !Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw new TypeError(`waitForVideoProcessing timeoutMs must be a non-negative finite number (got "${timeoutMs}")`);
  }
  if (typeof pollIntervalMs !== "number" || !Number.isFinite(pollIntervalMs) || pollIntervalMs < 0) {
    throw new TypeError(`waitForVideoProcessing pollIntervalMs must be a non-negative finite number (got "${pollIntervalMs}")`);
  }
  const endpoint = `${videosApiUrl}?part=processingDetails,status&id=${encodeURIComponent(cleanId)}`;
  const startedAt = nowFn();
  let polls = 0;
  while (true) {
    polls += 1;
    const payload = await fetchJsonOrThrow(
      fetchImpl, endpoint, { method: "GET", headers: { Authorization: `Bearer ${cleanToken}` } },
      { label: `YouTube processing check for "${cleanId}"`, secrets: cleanToken, hint: resumeHint(cleanId) }
    );
    const item = Array.isArray(payload?.items) ? payload.items[0] : null;
    if (!item) throw new Error(`YouTube video "${cleanId}" not found during processing check. ${resumeHint(cleanId)}`);
    const hasDetails = isPlainObject(item.processingDetails);
    const processingStatus = item.processingDetails?.processingStatus ?? null;
    const uploadStatus = item.status?.uploadStatus ?? null;
    const reason = item.processingDetails?.processingFailureReason ?? item.status?.failureReason ?? item.status?.rejectionReason ?? null;
    if (FAILED_PROCESSING.has(processingStatus) || FAILED_UPLOAD.has(uploadStatus)) {
      throw new Error(`YouTube video "${cleanId}" failed processing (processingStatus=${processingStatus}, uploadStatus=${uploadStatus}, reason=${reason || "unknown"}). ${resumeHint(cleanId)}`);
    }
    if (processingStatus === "succeeded" || (!hasDetails && uploadStatus === "processed")) {
      return { videoId: cleanId, processingStatus, uploadStatus, polls };
    }
    const elapsedMs = nowFn() - startedAt;
    if (elapsedMs >= timeoutMs) {
      throw new Error(`Timed out waiting for YouTube video "${cleanId}" processing after ${polls} poll(s) (processingStatus=${processingStatus}, uploadStatus=${uploadStatus}). ${resumeHint(cleanId)}`);
    }
    logger?.log?.(`Waiting for YouTube video "${cleanId}" (poll ${polls}, processingStatus=${processingStatus ?? "pending"}, uploadStatus=${uploadStatus ?? "unknown"})`);
    await sleepImpl(Math.min(pollIntervalMs, timeoutMs - elapsedMs));
  }
}

/**
 * Query YouTube `videos.list?part=status` in chunks of up to 50 IDs, failing fast on invalid IDs or batch errors.
 */
export async function fetchLiveVideoStatuses(
  videoIds,
  { accessToken, fetchImpl = globalThis.fetch, videosApiUrl = YOUTUBE_VIDEOS_API_URL, batchSize = MAX_VIDEOS_PER_BATCH, secrets = [] } = {}
) {
  if (!Array.isArray(videoIds)) throw new TypeError("fetchLiveVideoStatuses expects an array of videoIds");
  if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > MAX_VIDEOS_PER_BATCH) {
    throw new TypeError(`fetchLiveVideoStatuses batchSize must be an integer in [1, ${MAX_VIDEOS_PER_BATCH}]`);
  }
  if (typeof fetchImpl !== "function") throw new TypeError("fetchLiveVideoStatuses requires a fetchImpl function");
  const cleanUrl = assertNonEmptyStr(videosApiUrl, "fetchLiveVideoStatuses videosApiUrl");
  const seen = new Set();
  const cleanIds = [];
  for (let i = 0; i < videoIds.length; i += 1) {
    const id = assertNonEmptyStr(videoIds[i], `fetchLiveVideoStatuses videoIds[${i}]`);
    if (!seen.has(id)) { seen.add(id); cleanIds.push(id); }
  }
  const statusMap = new Map();
  if (cleanIds.length === 0) return statusMap;
  const cleanToken = assertNonEmptyStr(accessToken, "fetchLiveVideoStatuses accessToken");
  const redact = [cleanToken, ...(Array.isArray(secrets) ? secrets : [secrets])];
  const totalBatches = Math.ceil(cleanIds.length / batchSize);
  for (let b = 0; b < totalBatches; b += 1) {
    const chunk = cleanIds.slice(b * batchSize, (b + 1) * batchSize);
    const payload = await fetchJsonOrThrow(
      fetchImpl, `${cleanUrl}?part=status&id=${encodeURIComponent(chunk.join(","))}`,
      { method: "GET", headers: { Authorization: `Bearer ${cleanToken}` } },
      { label: `YouTube videos.list batch ${b + 1}/${totalBatches}`, secrets: redact }
    );
    if (!isPlainObject(payload) || !Array.isArray(payload.items)) {
      throw new Error(`YouTube videos.list batch ${b + 1}/${totalBatches} returned malformed payload (missing items array)`);
    }
    for (const item of payload.items) {
      if (isPlainObject(item) && typeof item.id === "string" && item.id.trim()) {
        statusMap.set(item.id.trim(), isPlainObject(item.status) ? item.status : {});
      }
    }
  }
  return statusMap;
}

async function uploadResumableVideo({ filePath, fileSize, resource, accessToken, uploadUrl, chunkBytes, fetchImpl }) {
  const initRes = await fetchImpl(`${uploadUrl}?uploadType=resumable&part=snippet,status`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Length": String(fileSize), "X-Upload-Content-Type": "video/mp4" },
    body: JSON.stringify(resource)
  });
  if (!initRes?.ok) {
    const raw = typeof initRes?.text === "function" ? await initRes.text() : "";
    throw new Error(`YouTube resumable init failed (${initRes?.status ?? "unknown"}): ${sanitizeApiErrorText(raw, accessToken)}`);
  }
  const sessionUrl = initRes.headers?.get?.("location");
  if (!sessionUrl) throw new Error("YouTube resumable init response missing Location header");

  const fd = fs.openSync(filePath, "r");
  let finalResponse = null;
  try {
    let offset = 0;
    while (offset < fileSize) {
      const len = Math.min(chunkBytes, fileSize - offset);
      const buf = Buffer.allocUnsafe(len);
      const bytesRead = fs.readSync(fd, buf, 0, len, offset);
      if (bytesRead <= 0) throw new Error(`Unexpected EOF reading "${filePath}" at offset ${offset}/${fileSize}`);
      const slice = bytesRead === len ? buf : buf.subarray(0, bytesRead);
      const putRes = await fetchImpl(sessionUrl, {
        method: "PUT",
        headers: { "Content-Length": String(bytesRead), "Content-Type": "video/mp4", "Content-Range": `bytes ${offset}-${offset + bytesRead - 1}/${fileSize}` },
        body: slice
      });
      if (putRes.status === 308) {
        const range = putRes.headers?.get?.("range");
        let nextOffset = offset + bytesRead;
        if (range) {
          const m = String(range).match(/^bytes=0-(\d+)$/i);
          if (!m) throw new Error(`Malformed HTTP 308 Range header: "${range}"`);
          nextOffset = Number(m[1]) + 1;
          if (!Number.isSafeInteger(nextOffset) || nextOffset > fileSize) throw new Error(`Out-of-bounds HTTP 308 Range header "${range}"`);
        }
        if (nextOffset <= offset) throw new Error(`YouTube resumable upload stalled at offset ${offset}`);
        offset = nextOffset;
        continue;
      }
      if (putRes.status === 200 || putRes.status === 201) { finalResponse = await putRes.json(); break; }
      const raw = typeof putRes?.text === "function" ? await putRes.text() : "";
      throw new Error(`YouTube chunk upload failed (${putRes.status}) at offset ${offset}: ${sanitizeApiErrorText(raw, accessToken)}`);
    }
  } finally {
    fs.closeSync(fd);
  }
  if (!finalResponse?.id) throw new Error("Upload completed without receiving a YouTube video ID");
  return String(finalResponse.id).trim();
}

async function uploadThumbnail({ videoId, thumbnail, accessToken, uploadUrl, fetchImpl }) {
  const payload = fs.readFileSync(thumbnail.path);
  const res = await fetchImpl(`${uploadUrl}?videoId=${encodeURIComponent(videoId)}&uploadType=media`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": thumbnail.mimeType, "Content-Length": String(payload.length) },
    body: payload
  });
  if (!res?.ok) {
    const raw = typeof res?.text === "function" ? await res.text() : "";
    throw new Error(`Thumbnail upload failed (${res?.status ?? "unknown"}) for "${videoId}": ${sanitizeApiErrorText(raw, accessToken)}. ${resumeHint(videoId)}`);
  }
  return { status: "uploaded", path: thumbnail.path, mimeType: thumbnail.mimeType, bytes: payload.length };
}

async function assignPlaylist({ videoId, playlistId, playlistTitle, accessToken, urls, fetchImpl }) {
  let targetId = typeof playlistId === "string" && playlistId.trim() ? playlistId.trim() : null;
  if (!targetId && typeof playlistTitle === "string" && playlistTitle.trim()) {
    const listData = await fetchJsonOrThrow(
      fetchImpl, `${urls.playlists}?part=snippet&mine=true&maxResults=50`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      { label: `Playlist lookup for "${videoId}"`, secrets: accessToken, hint: resumeHint(videoId) }
    );
    const match = (Array.isArray(listData?.items) ? listData.items : []).find(
      (p) => String(p?.snippet?.title || "").trim().toLowerCase() === playlistTitle.trim().toLowerCase()
    );
    if (!match?.id) throw new Error(`Could not find YouTube playlist "${playlistTitle}". ${resumeHint(videoId)}`);
    targetId = match.id;
  }
  const data = await fetchJsonOrThrow(
    fetchImpl, `${urls.playlistItems}?part=snippet`,
    { method: "POST", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify({ snippet: { playlistId: targetId, resourceId: { kind: "youtube#video", videoId } } }) },
    { label: `Playlist assignment for "${videoId}"`, secrets: accessToken, hint: resumeHint(videoId) }
  );
  return { status: "added", playlistId: targetId, playlistItemId: data?.id || null };
}

async function applyFinalVideoStatus({ videoId, privacyStatus, publishAt, accessToken, videosApiUrl, fetchImpl }) {
  const getRes = await fetchJsonOrThrow(
    fetchImpl, `${videosApiUrl}?part=status&id=${encodeURIComponent(videoId)}`,
    { method: "GET", headers: { Authorization: `Bearer ${accessToken}` } },
    { label: `Status lookup for "${videoId}"`, secrets: accessToken, hint: resumeHint(videoId) }
  );
  const current = getRes?.items?.[0]?.status;
  if (!isPlainObject(current)) throw new Error(`Video "${videoId}" missing status object. ${resumeHint(videoId)}`);
  const nextStatus = {};
  for (const field of WRITABLE_STATUS_FIELDS) {
    if (Object.hasOwn(current, field) && current[field] !== undefined) nextStatus[field] = current[field];
  }
  if (publishAt) { nextStatus.privacyStatus = "private"; nextStatus.publishAt = publishAt; }
  else { nextStatus.privacyStatus = privacyStatus; delete nextStatus.publishAt; }
  const updated = await fetchJsonOrThrow(
    fetchImpl, `${videosApiUrl}?part=status`,
    { method: "PUT", headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json; charset=UTF-8" }, body: JSON.stringify({ id: videoId, status: nextStatus }) },
    { label: `Status update for "${videoId}"`, secrets: accessToken, hint: resumeHint(videoId) }
  );
  return { privacyStatus: updated?.status?.privacyStatus ?? nextStatus.privacyStatus, publishAt: updated?.status?.publishAt ?? nextStatus.publishAt ?? null };
}

/**
 * Publish a video to YouTube following strict race-free ordering.
 * Supports `resumeVideoId` for partial retries and `dryRun: true` with zero API, secret, or write side effects.
 */
export async function publishVideoToYoutube({
  videoPath = null, thumbnailPath = null, metadata = {}, privacyStatus = "private", publishAt = null,
  playlistId = null, playlistTitle = null, resumeVideoId = null, waitForProcessing = true,
  processingTimeoutMs = DEFAULT_PROCESSING_TIMEOUT_MS, processingPollIntervalMs = DEFAULT_PROCESSING_POLL_INTERVAL_MS,
  uploadChunkBytes = DEFAULT_UPLOAD_CHUNK_BYTES, dryRun = false, accessToken = null,
  fetchImpl = globalThis.fetch, sleepImpl = defaultSleep, nowFn = Date.now, apiUrls = {}, logger = null
} = {}) {
  const cleanPrivacy = String(privacyStatus || "private").trim().toLowerCase();
  if (!VALID_PRIVACY.has(cleanPrivacy)) throw new TypeError(`Invalid privacyStatus "${privacyStatus}". Expected public, unlisted, or private.`);
  let normalizedPublishAt = null;
  if (publishAt !== null && publishAt !== undefined && String(publishAt).trim() !== "") {
    const parsedMs = Date.parse(String(publishAt));
    if (Number.isNaN(parsedMs) || parsedMs <= nowFn()) throw new TypeError(`publishAt must be a valid future ISO-8601 timestamp (got "${publishAt}")`);
    normalizedPublishAt = new Date(parsedMs).toISOString();
  }
  const cleanResumeId = resumeVideoId ? assertNonEmptyStr(resumeVideoId, "resumeVideoId") : null;
  const title = truncateAtWordBoundary(assertNonEmptyStr(metadata?.title, "metadata.title"), MAX_TITLE_LENGTH);
  const videoInfo = cleanResumeId ? null : assertRegularFile(videoPath, "videoPath");
  const thumbInfo = thumbnailPath ? validateThumbnailFile(thumbnailPath, MAX_THUMBNAIL_BYTES) : null;
  if (!Number.isInteger(uploadChunkBytes) || uploadChunkBytes <= 0) throw new TypeError(`uploadChunkBytes must be a positive integer (got "${uploadChunkBytes}")`);

  const snippet = {
    title,
    description: truncateAtWordBoundary(String(metadata?.description ?? ""), MAX_DESCRIPTION_LENGTH),
    tags: normalizeTags(metadata?.tags),
    categoryId: metadata?.categoryId ? String(metadata.categoryId).trim() : "22",
    ...(metadata?.defaultLanguage ? { defaultLanguage: String(metadata.defaultLanguage).trim() } : {}),
    ...(metadata?.defaultAudioLanguage ? { defaultAudioLanguage: String(metadata.defaultAudioLanguage).trim() } : {})
  };
  const steps = [
    cleanResumeId ? `1. Resume videoId=${cleanResumeId} (skip MP4 upload)` : "1. Upload MP4 as privacyStatus=private (NO publishAt)",
    waitForProcessing ? `2. Poll processing (timeoutMs=${processingTimeoutMs}, pollIntervalMs=${processingPollIntervalMs})` : "2. Skip processing wait",
    thumbInfo ? `3. Upload thumbnail (${thumbInfo.path}, ${thumbInfo.bytes} bytes)` : "3. Skip thumbnail upload",
    playlistId || playlistTitle ? `4. Add to playlist (${playlistId || playlistTitle})` : "4. Skip playlist assignment",
    normalizedPublishAt ? `5. Schedule publishAt=${normalizedPublishAt} (privacyStatus=private)` : `5. Set final privacyStatus=${cleanPrivacy}`
  ];
  if (dryRun === true) {
    return {
      status: "dry-run", dryRun: true, videoId: cleanResumeId, videoPath: videoInfo?.abs ?? null, videoBytes: videoInfo?.bytes ?? 0,
      thumbnailPath: thumbInfo?.path ?? null, thumbnailBytes: thumbInfo?.bytes ?? 0, thumbnailMimeType: thumbInfo?.mimeType ?? null,
      privacyStatus: cleanPrivacy, publishAt: normalizedPublishAt, scheduled: Boolean(normalizedPublishAt),
      playlistId: playlistId || null, playlistTitle: playlistTitle || null, metadata: snippet, steps
    };
  }
  const cleanToken = assertNonEmptyStr(accessToken, "publishVideoToYoutube accessToken");
  const urls = {
    videos: apiUrls.videos || YOUTUBE_VIDEOS_API_URL, upload: apiUrls.upload || YOUTUBE_UPLOAD_VIDEOS_URL,
    thumbnail: apiUrls.thumbnail || YOUTUBE_THUMBNAIL_UPLOAD_URL, playlists: apiUrls.playlists || YOUTUBE_PLAYLISTS_API_URL,
    playlistItems: apiUrls.playlistItems || YOUTUBE_PLAYLIST_ITEMS_API_URL
  };
  const targetVideoId = cleanResumeId || await uploadResumableVideo({
    filePath: videoInfo.abs, fileSize: videoInfo.bytes, accessToken: cleanToken, uploadUrl: urls.upload, chunkBytes: uploadChunkBytes, fetchImpl,
    resource: { snippet, status: { privacyStatus: "private", selfDeclaredMadeForKids: false, containsSyntheticMedia: Boolean(metadata?.containsSyntheticMedia) } }
  });
  const processing = waitForProcessing
    ? await waitForVideoProcessing({ videoId: targetVideoId, accessToken: cleanToken, timeoutMs: processingTimeoutMs, pollIntervalMs: processingPollIntervalMs, videosApiUrl: urls.videos, fetchImpl, sleepImpl, nowFn, logger })
    : null;
  const thumbnail = thumbInfo ? await uploadThumbnail({ videoId: targetVideoId, thumbnail: thumbInfo, accessToken: cleanToken, uploadUrl: urls.thumbnail, fetchImpl }) : null;
  const playlist = playlistId || playlistTitle ? await assignPlaylist({ videoId: targetVideoId, playlistId, playlistTitle, accessToken: cleanToken, urls, fetchImpl }) : null;
  const finalStatus = normalizedPublishAt || cleanPrivacy !== "private"
    ? await applyFinalVideoStatus({ videoId: targetVideoId, privacyStatus: cleanPrivacy, publishAt: normalizedPublishAt, accessToken: cleanToken, videosApiUrl: urls.videos, fetchImpl })
    : { privacyStatus: "private", publishAt: null };
  return {
    status: "published", dryRun: false, videoId: targetVideoId,
    watchUrl: `https://www.youtube.com/watch?v=${targetVideoId}`, studioUrl: `https://studio.youtube.com/video/${targetVideoId}/edit`,
    privacyStatus: finalStatus.privacyStatus, publishAt: finalStatus.publishAt, scheduled: Boolean(finalStatus.publishAt),
    processing, thumbnail, playlist, metadata: snippet, steps
  };
}
