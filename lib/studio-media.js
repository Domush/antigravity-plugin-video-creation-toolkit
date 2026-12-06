import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";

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

/**
 * Validate and resolve an image or video path strictly inside `<workspaceRoot>/.vct/`.
 * Rejects path traversal, symlinks escaping `.vct/`, oversized files, and disallowed extensions.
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

  const segments = rawPath.split(/[\\/]+/);
  if (segments.some((seg) => seg === "..")) {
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
  let candidate;
  if (path.isAbsolute(rawPath)) {
    candidate = path.resolve(rawPath);
  } else if (/^\.vct(?:[\\/]|$)/i.test(rawPath)) {
    candidate = path.resolve(resolvedRoot, rawPath);
  } else {
    candidate = path.resolve(vctDir, rawPath);
  }

  if (!isStrictChildPath(vctDir, candidate)) {
    throw new MediaSecurityError("Requested media path escapes workspace .vct directory", 403);
  }

  if (!fs.existsSync(vctDir) || !fs.existsSync(candidate)) {
    throw new MediaSecurityError("Requested media file does not exist", 404);
  }

  const realVctDir = fs.realpathSync.native ? fs.realpathSync.native(vctDir) : fs.realpathSync(vctDir);
  const realTarget = fs.realpathSync.native ? fs.realpathSync.native(candidate) : fs.realpathSync(candidate);

  if (!isStrictChildPath(realVctDir, realTarget)) {
    throw new MediaSecurityError("Symlink or junction target escapes workspace .vct directory", 403);
  }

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

  const relPath = path.relative(realVctDir, realTarget).replace(/\\/g, "/");
  return {
    filePath: realTarget,
    contentType,
    isVideo,
    isAudio,
    fileName: path.basename(realTarget),
    relativePath: relPath,
    sizeBytes: stat.size
  };
}

/**
 * Parse a single HTTP `Range` header (`bytes=...`) against `totalSize`.
 * Returns `{ kind: "full" }`, `{ kind: "partial", start, end }`, or `{ kind: "unsatisfiable" }`.
 */
export function parseByteRangeHeader(rangeHeader, totalSize) {
  if (typeof rangeHeader !== "string" || !rangeHeader.trim()) {
    return { kind: "full" };
  }
  if (!Number.isSafeInteger(totalSize) || totalSize <= 0) {
    return { kind: "unsatisfiable" };
  }

  const match = /^bytes\s*=\s*(.+)$/i.exec(rangeHeader.trim());
  if (!match) {
    return { kind: "unsatisfiable" };
  }

  const spec = match[1].trim();
  if (!spec || spec.includes(",")) {
    return { kind: "unsatisfiable" };
  }

  const rangeParts = /^(\d*)-(\d*)$/.exec(spec);
  if (!rangeParts) {
    return { kind: "unsatisfiable" };
  }

  const [, startStr, endStr] = rangeParts;
  if (!startStr && !endStr) {
    return { kind: "unsatisfiable" };
  }

  if (!startStr) {
    const suffixLength = Number(endStr);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) {
      return { kind: "unsatisfiable" };
    }
    const start = Math.max(0, totalSize - suffixLength);
    return { kind: "partial", start, end: totalSize - 1 };
  }

  const start = Number(startStr);
  if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) {
    return { kind: "unsatisfiable" };
  }

  if (!endStr) {
    return { kind: "partial", start, end: totalSize - 1 };
  }

  const end = Number(endStr);
  if (!Number.isSafeInteger(end) || start > end) {
    return { kind: "unsatisfiable" };
  }

  return { kind: "partial", start, end: Math.min(end, totalSize - 1) };
}

/**
 * Stream a resolved media file over HTTP with `Accept-Ranges` and `206 Partial Content` support.
 */
export function streamSafeMediaResponse(req, res, resolved, baseSecurityHeaders = {}) {
  const totalSize = resolved.sizeBytes;
  const parsed = parseByteRangeHeader(req.headers?.range, totalSize);
  const commonHeaders = {
    ...baseSecurityHeaders,
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store"
  };

  if (parsed.kind === "unsatisfiable") {
    res.writeHead(416, {
      ...commonHeaders,
      "Content-Type": "application/json; charset=utf-8",
      "Content-Range": `bytes */${totalSize}`
    });
    res.end(req.method === "HEAD" ? undefined : JSON.stringify({ error: "Range Not Satisfiable" }));
    return;
  }

  const isPartial = parsed.kind === "partial";
  const status = isPartial ? 206 : 200;
  const contentLength = isPartial ? parsed.end - parsed.start + 1 : totalSize;
  const headers = {
    ...commonHeaders,
    "Content-Type": resolved.contentType,
    "Content-Length": String(contentLength)
  };
  if (isPartial) {
    headers["Content-Range"] = `bytes ${parsed.start}-${parsed.end}/${totalSize}`;
  }

  res.writeHead(status, headers);
  if (req.method === "HEAD" || contentLength === 0) {
    res.end();
    return;
  }

  const streamOpts = isPartial ? { start: parsed.start, end: parsed.end } : undefined;
  const stream = fs.createReadStream(resolved.filePath, streamOpts);
  const cleanup = () => {
    if (!stream.destroyed) {
      stream.destroy();
    }
  };
  res.once("close", cleanup);
  stream.once("error", (err) => {
    res.removeListener("close", cleanup);
    if (!res.destroyed) {
      res.destroy(err);
    }
  });
  stream.pipe(res);
}

function buildMediaUrl(vctDir, filePath) {
  const rel = path.relative(vctDir, filePath).replace(/\\/g, "/");
  return {
    relPath: rel,
    mediaUrl: `/api/media?path=${encodeURIComponent(rel)}`
  };
}

function listAllowedImagesInDir(dirPath, vctDir, { recursive = false, maxItems = 40 } = {}) {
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
        const { relPath, mediaUrl } = buildMediaUrl(vctDir, fullPath);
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
export function collectStoryboardAndQaSection(vctDir, workspaceRoot, store) {
  const storyboardJsonPath = path.join(vctDir, "storyboard.json");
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
    ...listAllowedImagesInDir(path.join(vctDir, "storyboard_stills"), vctDir),
    ...listAllowedImagesInDir(path.join(vctDir, "storyboard"), vctDir, { recursive: true })
  ];

  const contactSheets = [];
  for (const ext of ALLOWED_IMAGE_EXTENSIONS.keys()) {
    const candidate = path.join(vctDir, `storyboard_contact_sheet${ext}`);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const { relPath, mediaUrl } = buildMediaUrl(vctDir, candidate);
      contactSheets.push({ name: path.basename(candidate), relPath, mediaUrl });
    }
  }
  for (const img of stills) {
    if (/contact|sheet/i.test(img.name) && !contactSheets.some((c) => c.relPath === img.relPath)) {
      contactSheets.push({ name: img.name, relPath: img.relPath, mediaUrl: img.mediaUrl });
    }
  }

  const filteredStills = stills.filter((img) => !contactSheets.some((c) => c.relPath === img.relPath));
  const rawShots = Array.isArray(storyboard?.shots) ? storyboard.shots : [];
  const shots = rawShots.map((shot, idx) => {
    const shotIndex = shot?.index ?? idx + 1;
    let mediaUrl = null;
    if (typeof shot?.imagePath === "string" && shot.imagePath.trim()) {
      try {
        const safe = resolveSafeMediaFile(workspaceRoot, shot.imagePath);
        if (!safe.isVideo && !safe.isAudio) {
          mediaUrl = `/api/media?path=${encodeURIComponent(safe.relativePath)}`;
        }
      } catch {
        mediaUrl = null;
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
      title: shot?.title || `Shot ${shotIndex}`,
      durationSec: shot?.durationSec ?? null,
      kind: shot?.kind || "scene",
      notes: shot?.notes || "",
      mediaUrl
    };
  });

  const qaImages = [
    ...listAllowedImagesInDir(path.join(vctDir, "qa_frames"), vctDir),
    ...listAllowedImagesInDir(path.join(vctDir, "qa"), vctDir, { recursive: true })
  ];

  const qaReports = [];
  const qaDir = path.join(vctDir, "qa");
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

  const qaJobs = store.listJobs({ worktree: workspaceRoot, tool: "vct_qa", limit: 5 }).map((row) => {
    const meta = parseJsonSafe(row.metadata_json) || {};
    return {
      id: row.id,
      status: row.status,
      passed: row.status === "ok" && (!Array.isArray(meta.warnings) || meta.warnings.length === 0),
      inputPath: row.input_path || null,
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
