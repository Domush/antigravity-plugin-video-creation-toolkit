import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { parseByteRangeHeader, streamSafeMediaResponse } from "./studio-http.js";

export { parseByteRangeHeader, streamSafeMediaResponse };

export const ALLOWED_IMAGE_EXTENSIONS = new Map([
  [".png", "image/png"],
  [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"],
  [".webp", "image/webp"],
  [".gif", "image/gif"]
]);

export const ALLOWED_VIDEO_EXTENSIONS = new Map([
  [".mp4", "video/mp4"],
  [".webm", "video/webm"],
  [".mov", "video/quicktime"]
]);

export const ALLOWED_AUDIO_EXTENSIONS = new Map([
  [".wav", "audio/wav"],
  [".mp3", "audio/mpeg"],
  [".m4a", "audio/mp4"]
]);

export const ALLOWED_MEDIA_EXTENSIONS = new Map([
  ...ALLOWED_IMAGE_EXTENSIONS,
  ...ALLOWED_VIDEO_EXTENSIONS,
  ...ALLOWED_AUDIO_EXTENSIONS
]);

export const MAX_IMAGE_FILE_BYTES = 50 * 1024 * 1024;
export const MAX_AUDIO_FILE_BYTES = 250 * 1024 * 1024;
export const MAX_VIDEO_FILE_BYTES = 1024 * 1024 * 1024;

export class MediaSecurityError extends Error {
  constructor(message, statusCode = 403) {
    super(message);
    this.name = "MediaSecurityError";
    this.statusCode = statusCode;
  }
}

function normalizeForContainment(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isStrictChildPath(parentDir, childPath) {
  const parentNorm = normalizeForContainment(parentDir);
  const childNorm = normalizeForContainment(childPath);
  if (parentNorm === childNorm) return false;
  const prefix = parentNorm.endsWith(path.sep) ? parentNorm : parentNorm + path.sep;
  return childNorm.startsWith(prefix);
}

function assertSafeWorkspaceSubpath(rootDir, targetPath, containmentErrorMessage) {
  if (!isStrictChildPath(rootDir, targetPath)) {
    throw new MediaSecurityError(containmentErrorMessage, 403);
  }
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  const segments = rel.split(/[\\/]+/).filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === "." || seg === "..")) {
    throw new MediaSecurityError(containmentErrorMessage, 403);
  }
  const firstSegment = process.platform === "win32" ? segments[0].toLowerCase() : segments[0];
  const startsInVct = firstSegment === ".vct";
  const tailSegments = startsInVct ? segments.slice(1) : segments;
  if (tailSegments.length === 0 || tailSegments.some((seg) => seg.startsWith("."))) {
    throw new MediaSecurityError("Access to hidden dot-files or dot-directories outside .vct is forbidden", 403);
  }
}

/**
 * Validate and resolve an image, audio, or video path strictly inside `<workspaceRoot>`.
 * Allows `.vct/`-relative paths as well as non-hidden workspace-relative/absolute paths inside `<workspaceRoot>`.
 * Rejects path traversal, hidden dot-directories outside `.vct`, symlinks escaping `<workspaceRoot>`, oversized files, and disallowed extensions.
 */
export function resolveSafeMediaFile(workspaceRoot, requestedPath) {
  if (typeof workspaceRoot !== "string" || !workspaceRoot.trim()) {
    throw new MediaSecurityError("Invalid workspace root", 400);
  }
  if (typeof requestedPath !== "string" || !requestedPath.trim()) {
    throw new MediaSecurityError("Missing required media path parameter", 400);
  }

  const rawPath = requestedPath.trim();
  if (rawPath.includes("\0")) {
    throw new MediaSecurityError("Invalid null byte in media path", 400);
  }
  if (rawPath.split(/[\\/]+/).some((seg) => seg === "..")) {
    throw new MediaSecurityError("Path traversal segments ('..') are forbidden", 403);
  }

  const ext = path.extname(rawPath).toLowerCase();
  const contentType = ALLOWED_MEDIA_EXTENSIONS.get(ext);
  if (!contentType) {
    throw new MediaSecurityError(
      `Disallowed media extension "${ext || "(none)"}". Allowed: ${Array.from(ALLOWED_MEDIA_EXTENSIONS.keys()).join(", ")}`,
      403
    );
  }

  const resolvedRoot = path.resolve(workspaceRoot);
  const vctDir = path.join(resolvedRoot, ".vct");
  let candidate = null;

  if (path.isAbsolute(rawPath)) {
    candidate = path.resolve(rawPath);
    assertSafeWorkspaceSubpath(resolvedRoot, candidate, "Requested media path escapes workspace directory");
  } else if (/^\.vct(?:[\\/]|$)/i.test(rawPath)) {
    candidate = path.resolve(resolvedRoot, rawPath);
    if (!isStrictChildPath(vctDir, candidate)) {
      throw new MediaSecurityError("Requested media path escapes workspace .vct directory", 403);
    }
    assertSafeWorkspaceSubpath(resolvedRoot, candidate, "Requested media path escapes workspace .vct directory");
  } else if (/^\.[/\\]/.test(rawPath)) {
    candidate = path.resolve(resolvedRoot, rawPath);
    assertSafeWorkspaceSubpath(resolvedRoot, candidate, "Requested media path escapes workspace directory");
  } else {
    const vctCandidate = path.resolve(vctDir, rawPath);
    const wsCandidate = path.resolve(resolvedRoot, rawPath);
    if (isStrictChildPath(vctDir, vctCandidate) && fs.existsSync(vctDir) && fs.existsSync(vctCandidate)) {
      candidate = vctCandidate;
    } else {
      candidate = wsCandidate;
    }
    assertSafeWorkspaceSubpath(resolvedRoot, candidate, "Requested media path escapes workspace directory");
  }

  if (!fs.existsSync(resolvedRoot) || !fs.existsSync(candidate)) {
    throw new MediaSecurityError("Requested media file does not exist", 404);
  }

  const realRoot = fs.realpathSync.native ? fs.realpathSync.native(resolvedRoot) : fs.realpathSync(resolvedRoot);
  const realTarget = fs.realpathSync.native ? fs.realpathSync.native(candidate) : fs.realpathSync(candidate);
  assertSafeWorkspaceSubpath(realRoot, realTarget, "Symlink or junction target escapes workspace directory");

  const stat = fs.statSync(realTarget);
  if (!stat.isFile()) {
    throw new MediaSecurityError("Requested media path is not a regular file", 400);
  }

  const isVideo = ALLOWED_VIDEO_EXTENSIONS.has(ext);
  const isAudio = ALLOWED_AUDIO_EXTENSIONS.has(ext);
  const maxBytes = isVideo ? MAX_VIDEO_FILE_BYTES : isAudio ? MAX_AUDIO_FILE_BYTES : MAX_IMAGE_FILE_BYTES;
  if (stat.size > maxBytes) {
    throw new MediaSecurityError(
      `Requested media file exceeds maximum size limit (${stat.size} > ${maxBytes} bytes)`,
      413
    );
  }

  const realVctDir = fs.existsSync(vctDir)
    ? (fs.realpathSync.native ? fs.realpathSync.native(vctDir) : fs.realpathSync(vctDir))
    : null;
  const inVctDir = Boolean(realVctDir && isStrictChildPath(realVctDir, realTarget));
  const relPath = path.relative(inVctDir ? realVctDir : realRoot, realTarget).replace(/\\/g, "/");
  return {
    filePath: realTarget,
    contentType,
    isVideo,
    isAudio,
    inVctDir,
    fileName: path.basename(realTarget),
    relativePath: relPath,
    sizeBytes: stat.size,
    mtimeMs: stat.mtimeMs
  };
}

/**
 * Redact a filesystem path into a workspace-relative POSIX path, or a basename when outside the workspace.
 */
export function redactPathForHttp(workspaceRoot, rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  const trimmed = rawPath.trim();
  const normalizedSlash = trimmed.replace(/\\/g, "/");
  const isWinAbs = /^[a-zA-Z]:\//.test(normalizedSlash) || normalizedSlash.startsWith("//");
  if (typeof workspaceRoot === "string" && workspaceRoot.trim() && (!isWinAbs || process.platform === "win32")) {
    const absRoot = path.resolve(workspaceRoot);
    const absTarget = path.isAbsolute(trimmed) ? path.resolve(trimmed) : path.resolve(absRoot, trimmed);
    const rel = path.relative(absRoot, absTarget);
    if (!rel || rel === ".") return ".";
    if (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel)) {
      return rel.replace(/\\/g, "/");
    }
  }
  const hasTraversal = normalizedSlash.split("/").some((seg) => seg === "..");
  if (path.isAbsolute(trimmed) || isWinAbs || hasTraversal) {
    const base = path.posix.basename(normalizedSlash);
    return base && base !== "." && base !== ".." && !/^[a-zA-Z]:$/.test(base) ? base : null;
  }
  return normalizedSlash;
}

/**
 * Build a cache-busted Studio media URL from a relative path, mtimeMs, and sizeBytes.
 */
export function formatMediaUrl(relativePath, mtimeMs, sizeBytes) {
  const version =
    Number.isFinite(mtimeMs) && Number.isFinite(sizeBytes)
      ? `&v=${Math.trunc(mtimeMs)}-${Math.trunc(sizeBytes)}`
      : "";
  return `/api/media?path=${encodeURIComponent(relativePath)}${version}`;
}

function buildMediaUrl(vctDir, filePath, stat = null) {
  const rel = path.relative(vctDir, filePath).replace(/\\/g, "/");
  const fileStat = stat || fs.statSync(filePath);
  return {
    relPath: rel,
    mediaUrl: formatMediaUrl(rel, fileStat.mtimeMs, fileStat.size),
    mtimeMs: fileStat.mtimeMs,
    sizeBytes: fileStat.size
  };
}

function listAllowedImagesInDir(dirPath, vctDir, { recursive = false, maxItems = Infinity } = {}) {
  if (!fs.existsSync(dirPath)) return [];
  const results = [];

  const walk = (currentDir) => {
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= maxItems) return;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        if (recursive) walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) continue;
      try {
        const stat = fs.statSync(fullPath);
        const { relPath, mediaUrl } = buildMediaUrl(vctDir, fullPath, stat);
        results.push({
          name: entry.name,
          relPath,
          mediaUrl,
          mtimeMs: stat.mtimeMs,
          updatedAt: stat.mtime.toISOString(),
          sizeBytes: stat.size
        });
      } catch {
        // Skip unreadable entry
      }
    }
  };

  walk(dirPath);
  return results.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
}

function parseJsonSafe(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Collect beat-sync BPM and marker summaries from `.vct/beat_sync/*.json`.
 */
export function collectBeatSyncSection(vctDir) {
  const beatDir = path.join(vctDir, "beat_sync");
  if (!fs.existsSync(beatDir)) {
    return { count: 0, items: [] };
  }

  let files = [];
  try {
    files = fs
      .readdirSync(beatDir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".json"))
      .map((entry) => {
        const full = path.join(beatDir, entry.name);
        return { name: entry.name, full, mtimeMs: fs.statSync(full).mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, 10);
  } catch {
    return { count: 0, items: [] };
  }

  const items = [];
  for (const f of files) {
    try {
      const parsed = readJsonObjectStrict(f.full, "beat_sync");
      items.push({
        fileName: f.name,
        inputName: parsed.inputPath ? path.basename(String(parsed.inputPath)) : f.name,
        bpm: Number.isFinite(parsed.bpm) ? parsed.bpm : null,
        beatCount: Number.isFinite(parsed.beatCount) ? parsed.beatCount : 0,
        onsetCount: Number.isFinite(parsed.onsetCount) ? parsed.onsetCount : 0,
        durationSec: Number.isFinite(parsed.durationSec) ? parsed.durationSec : null,
        fps: Number.isFinite(parsed.fps) ? parsed.fps : null,
        downbeatsSec: Array.isArray(parsed.downbeatsSec) ? parsed.downbeatsSec.slice(0, 12) : [],
        beatsSec: Array.isArray(parsed.beatsSec) ? parsed.beatsSec.slice(0, 16) : []
      });
    } catch {
      // Skip malformed beat_sync JSON artifact
    }
  }
  return { count: items.length, items };
}

/**
 * Collect storyboard shots, contact sheets, stills, and QA strips/reports under `.vct/`.
 */
export function collectStoryboardAndQaSection(vctDir, workspaceRoot, store, options = {}) {
  const videoPaths = options?.videoPaths || null;
  const baseDir = videoPaths?.videoDir || vctDir;
  const targetVideoId = options?.videoId ?? videoPaths?.videoId ?? null;
  const storyboardJsonPath = videoPaths?.storyboardPath || path.join(baseDir, "storyboard.json");
  let storyboard = null;
  let storyboardError = null;
  if (fs.existsSync(storyboardJsonPath)) {
    try {
      storyboard = readJsonObjectStrict(storyboardJsonPath, "storyboard");
    } catch (err) {
      storyboardError = err.message;
    }
  }

  const stills = [
    ...listAllowedImagesInDir(path.join(baseDir, "storyboard_stills"), vctDir),
    ...listAllowedImagesInDir(path.join(baseDir, "storyboard"), vctDir, { recursive: true }),
    ...listAllowedImagesInDir(videoPaths?.shotsDir || path.join(baseDir, "shots"), vctDir)
  ];

  const contactSheets = [];
  for (const ext of ALLOWED_IMAGE_EXTENSIONS.keys()) {
    const candidate = path.join(baseDir, `storyboard_contact_sheet${ext}`);
    if (fs.existsSync(candidate)) {
      const stat = fs.statSync(candidate);
      if (stat.isFile()) {
        const { relPath, mediaUrl } = buildMediaUrl(vctDir, candidate, stat);
        contactSheets.push({
          name: path.basename(candidate),
          relPath,
          mediaUrl,
          mtimeMs: stat.mtimeMs,
          sizeBytes: stat.size
        });
      }
    }
  }
  for (const img of stills) {
    if (/contact|sheet/i.test(img.name) && !contactSheets.some((c) => c.relPath === img.relPath)) {
      contactSheets.push({
        name: img.name,
        relPath: img.relPath,
        mediaUrl: img.mediaUrl,
        mtimeMs: img.mtimeMs,
        sizeBytes: img.sizeBytes
      });
    }
  }

  const filteredStills = stills.filter((img) => !contactSheets.some((c) => c.relPath === img.relPath));
  const rawShots = Array.isArray(storyboard?.shots) ? storyboard.shots : [];
  const shots = rawShots.map((shot, idx) => {
    const shotIndex = shot?.index ?? idx + 1;
    let mediaUrl = null;
    if (typeof shot?.imagePath === "string" && shot.imagePath.trim()) {
      const rawImg = shot.imagePath.trim();
      const candidates = !path.isAbsolute(rawImg) && !/^\.vct(?:[\\/]|$)/i.test(rawImg)
        ? [path.resolve(baseDir, rawImg), rawImg]
        : [rawImg];
      for (const candidate of candidates) {
        try {
          const safe = resolveSafeMediaFile(workspaceRoot, candidate);
          if (!safe.isVideo && !safe.isAudio) {
            const vctShadowExists =
              !safe.inVctDir && fs.existsSync(path.join(workspaceRoot, ".vct", safe.relativePath));
            const urlPath = vctShadowExists ? `./${safe.relativePath}` : safe.relativePath;
            mediaUrl = formatMediaUrl(urlPath, safe.mtimeMs, safe.sizeBytes);
            break;
          }
        } catch {
          mediaUrl = null;
        }
      }
    }
    if (!mediaUrl) {
      const escapedIndex = escapeRegex(shotIndex);
      const matched = filteredStills.find((st) =>
        new RegExp(`(?:shot[_-]?0*${escapedIndex}|^0*${escapedIndex}[_.-])`, "i").test(st.name)
      );
      if (matched) mediaUrl = matched.mediaUrl;
    }
    return {
      index: shotIndex,
      id: typeof shot?.id === "string" && shot.id.trim() ? shot.id.trim() : null,
      segmentId: typeof shot?.segmentId === "string" && shot.segmentId.trim() ? shot.segmentId.trim() : null,
      title: shot?.title || `Shot ${shotIndex}`,
      durationSec: shot?.durationSec ?? null,
      kind: shot?.kind || "scene",
      notes: shot?.notes || "",
      mediaUrl
    };
  });

  const qaImages = [
    ...listAllowedImagesInDir(videoPaths?.qaFramesDir || path.join(baseDir, "qa_frames"), vctDir),
    ...listAllowedImagesInDir(path.join(baseDir, "qa"), vctDir, { recursive: true })
  ];

  const qaReports = [];
  const qaDir = path.join(baseDir, "qa");
  if (fs.existsSync(qaDir)) {
    try {
      for (const entry of fs.readdirSync(qaDir, { withFileTypes: true })) {
        if (entry.isFile() && entry.name.toLowerCase().endsWith(".json")) {
          try {
            const parsed = readJsonObjectStrict(path.join(qaDir, entry.name), "qa report");
            qaReports.push({ fileName: entry.name, ...parsed });
          } catch {
            // Skip malformed QA report JSON
          }
        }
      }
    } catch {
      // Ignore unreadable QA folder
    }
  }

  const qaQuery = { worktree: workspaceRoot, tool: "vct_qa", limit: 5 };
  if (targetVideoId) qaQuery.videoId = targetVideoId;
  const qaJobs = store.listJobs(qaQuery).map((row) => {
    const meta = parseJsonSafe(row.metadata_json) || {};
    return {
      id: row.id,
      status: row.status,
      passed: row.status === "ok" && (!Array.isArray(meta.warnings) || meta.warnings.length === 0),
      inputPath: redactPathForHttp(workspaceRoot, row.input_path),
      warnings: Array.isArray(meta.warnings) ? meta.warnings : [],
      audioVolume: meta.audioVolume || null,
      frameCount: meta.frameCount ?? qaImages.length,
      createdAt: row.created_at
    };
  });

  return {
    storyboard: {
      exists: Boolean(storyboard),
      error: storyboardError,
      updatedAt: storyboard?.updatedAt || null,
      totalDurationSec: storyboard?.totalDurationSec ?? null,
      shotCount: shots.length,
      shots,
      contactSheets,
      stills: filteredStills
    },
    qa: {
      images: qaImages,
      reports: qaReports,
      latestJob: qaJobs[0] || null
    }
  };
}
