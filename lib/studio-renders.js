import fs from "node:fs";
import path from "node:path";
import {
  ALLOWED_VIDEO_EXTENSIONS,
  formatMediaUrl,
  redactPathForHttp,
  resolveSafeMediaFile
} from "./studio-media.js";

const RENDER_EXTENSIONS = new Set([...ALLOWED_VIDEO_EXTENSIONS.keys(), ".gif"]);

function normalizeKeyPath(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function parseJsonSafe(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function pickNonEmptyString(...values) {
  for (const val of values) {
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

/**
 * Extract structured render/pipeline metadata fields from a job metadata JSON object.
 */
export function extractJobMetaFields(meta, workspaceRoot = null) {
  const obj = meta && typeof meta === "object" && !Array.isArray(meta) ? meta : {};
  const rawProgress = obj.progressPct;
  const progressPct =
    rawProgress !== null && rawProgress !== undefined && rawProgress !== "" && Number.isFinite(Number(rawProgress))
      ? Number(rawProgress)
      : null;
  const rawPid = obj.pid;
  const pid = Number.isSafeInteger(Number(rawPid)) && Number(rawPid) > 0 ? Number(rawPid) : null;
  const rawDurSec = obj.durationSec;
  const durationSec =
    rawDurSec !== null && rawDurSec !== undefined && rawDurSec !== "" && Number.isFinite(Number(rawDurSec))
      ? Number(rawDurSec)
      : null;

  return {
    stage: pickNonEmptyString(obj.stage),
    progressPct,
    pid,
    logPath: redactPathForHttp(workspaceRoot, pickNonEmptyString(obj.logPath)),
    jianyingDraftDir: redactPathForHttp(workspaceRoot, pickNonEmptyString(obj.jianyingDraftDir)),
    durationSec,
    errorMessage: pickNonEmptyString(obj.error, obj.message, obj.reason)
  };
}

/**
 * Resolve a job's output path into workspace-relative display fields and a cache-busted media URL.
 */
export function resolveJobOutputFields(workspaceRoot, rawOutputPath) {
  if (typeof rawOutputPath !== "string" || !rawOutputPath.trim()) {
    return {
      outputPath: null,
      outputRelativePath: null,
      outputMediaUrl: null,
      outputIsVideo: false,
      mtimeMs: null,
      sizeBytes: null,
      canonicalFilePath: null
    };
  }

  const trimmed = rawOutputPath.trim();
  const absOutput = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(workspaceRoot, trimmed);
  const outputRelativePath = redactPathForHttp(workspaceRoot, trimmed);

  let outputMediaUrl = null;
  let outputIsVideo = false;
  let mtimeMs = null;
  let sizeBytes = null;
  let canonicalFilePath = null;
  try {
    const safe = resolveSafeMediaFile(workspaceRoot, absOutput);
    const vctShadowExists =
      !safe.inVctDir && fs.existsSync(path.join(workspaceRoot, ".vct", safe.relativePath));
    const urlPath = vctShadowExists ? `./${safe.relativePath}` : safe.relativePath;
    outputMediaUrl = formatMediaUrl(urlPath, safe.mtimeMs, safe.sizeBytes);
    outputIsVideo = Boolean(safe.isVideo);
    mtimeMs = safe.mtimeMs;
    sizeBytes = safe.sizeBytes;
    canonicalFilePath = safe.filePath;
  } catch {
    outputMediaUrl = null;
    outputIsVideo = false;
  }

  return {
    outputPath: outputRelativePath,
    outputRelativePath,
    outputMediaUrl,
    outputIsVideo,
    mtimeMs,
    sizeBytes,
    canonicalFilePath
  };
}

/**
 * Normalize a SQLite job row into the Studio API job payload shape.
 */
export function normalizeStudioJobRow(workspaceRoot, row, libraryLookups = null) {
  const meta = parseJsonSafe(row.metadata_json) || {};
  const isRender = row.tool === "vct_render";
  const isSmokeTest = isRender ? Boolean(meta.isSmokeTest) : false;
  const outputFields = resolveJobOutputFields(workspaceRoot, row.output_path);
  const metaFields = extractJobMetaFields(meta, workspaceRoot);
  const seriesId = row.series_id || meta.seriesId || null;
  const videoId = row.video_id || meta.videoId || null;
  const seriesName = seriesId ? (libraryLookups?.seriesNameById?.get(seriesId) || meta.seriesName || seriesId) : null;
  const videoTitle = videoId ? (libraryLookups?.videoTitleById?.get(videoId) || meta.videoTitle || videoId) : null;

  return {
    id: row.id,
    sessionId: row.session_id,
    seriesId,
    seriesName,
    videoId,
    videoTitle,
    tool: row.tool,
    engine: row.engine || null,
    status: row.status,
    inputPath: redactPathForHttp(workspaceRoot, row.input_path),
    outputPath: outputFields.outputPath,
    outputRelativePath: outputFields.outputRelativePath,
    outputMediaUrl: outputFields.outputMediaUrl,
    outputIsVideo: outputFields.outputIsVideo,
    mtimeMs: outputFields.mtimeMs,
    sizeBytes: outputFields.sizeBytes,
    durationMs: row.duration_ms || 0,
    createdAt: row.created_at,
    modeBadge: isRender ? (isSmokeTest ? "smoke" : "full") : meta.mode || null,
    isSmokeTest,
    previewSeconds: meta.previewSeconds ?? null,
    resolution: meta.resolution ?? null,
    fps: meta.fps ?? null,
    exportJianying: Boolean(meta.exportJianying),
    ...metaFields,
    _canonicalFilePath: outputFields.canonicalFilePath
  };
}

function scanRenderDirectory(workspaceRoot, rootDir, { allowDotSubdirs = false } = {}) {
  if (!fs.existsSync(rootDir)) return [];
  const discovered = [];

  const walk = (currentDir) => {
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!allowDotSubdirs && entry.name.startsWith(".")) continue;
      const fullPath = path.join(currentDir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (!RENDER_EXTENSIONS.has(ext)) continue;
      try {
        const safe = resolveSafeMediaFile(workspaceRoot, fullPath);
        const vctShadowExists =
          !safe.inVctDir && fs.existsSync(path.join(workspaceRoot, ".vct", safe.relativePath));
        const urlPath = vctShadowExists ? `./${safe.relativePath}` : safe.relativePath;
        const displayRel = safe.inVctDir ? `.vct/${safe.relativePath}` : safe.relativePath;
        discovered.push({
          safe,
          displayRel,
          mediaUrl: formatMediaUrl(urlPath, safe.mtimeMs, safe.sizeBytes)
        });
      } catch {
        // Skip files rejected by security/size validation
      }
    }
  };

  walk(rootDir);
  return discovered;
}

/**
 * Discover renders on disk under `.vct/renders/` and `renders/`, merged with DB `vct_render` rows.
 */
export function discoverWorkspaceRenders(workspaceRoot, dbRenderRows = [], options = {}) {
  const videoPaths = options?.videoPaths || null;
  const libraryLookups = options?.libraryLookups || null;
  const normalizedDbRows = dbRenderRows.map((row) => normalizeStudioJobRow(workspaceRoot, row, libraryLookups));
  const dbByCanonicalPath = new Map();
  for (const job of normalizedDbRows) {
    if (!job._canonicalFilePath) continue;
    const key = normalizeKeyPath(job._canonicalFilePath);
    if (!dbByCanonicalPath.has(key)) {
      dbByCanonicalPath.set(key, job);
    }
  }

  const videoRenderDir = videoPaths?.rendersDir || path.join(workspaceRoot, ".vct", "renders");
  const diskEntries = [
    ...scanRenderDirectory(workspaceRoot, videoRenderDir, { allowDotSubdirs: true }),
    ...scanRenderDirectory(workspaceRoot, path.join(workspaceRoot, "renders"), { allowDotSubdirs: false })
  ];
  const diskSeriesId = videoPaths?.seriesId || null;
  const diskVideoId = videoPaths?.videoId || null;
  const diskSeriesName = diskSeriesId ? (libraryLookups?.seriesNameById?.get(diskSeriesId) || diskSeriesId) : null;
  const diskVideoTitle = diskVideoId ? (libraryLookups?.videoTitleById?.get(diskVideoId) || diskVideoId) : null;

  const seenCanonicalKeys = new Set();
  const renders = [];

  for (const entry of diskEntries) {
    const key = normalizeKeyPath(entry.safe.filePath);
    if (seenCanonicalKeys.has(key)) continue;
    seenCanonicalKeys.add(key);

    const matchedDb = dbByCanonicalPath.get(key) || null;
    if (matchedDb) {
      const { _canonicalFilePath, ...cleanDb } = matchedDb;
      renders.push({
        ...cleanDb,
        outputMediaUrl: entry.mediaUrl,
        outputIsVideo: Boolean(entry.safe.isVideo),
        mtimeMs: entry.safe.mtimeMs,
        sizeBytes: entry.safe.sizeBytes,
        onDisk: true,
        source: "db+disk"
      });
    } else {
      const isSmokeTest = /_smoke\./i.test(entry.safe.fileName);
      renders.push({
        id: `disk:${entry.displayRel}`,
        sessionId: null,
        seriesId: diskSeriesId,
        seriesName: diskSeriesName,
        videoId: diskVideoId,
        videoTitle: diskVideoTitle,
        tool: "vct_render",
        engine: null,
        status: "ok",
        inputPath: null,
        outputPath: entry.displayRel,
        outputRelativePath: entry.displayRel,
        outputMediaUrl: entry.mediaUrl,
        outputIsVideo: Boolean(entry.safe.isVideo),
        mtimeMs: entry.safe.mtimeMs,
        sizeBytes: entry.safe.sizeBytes,
        durationMs: 0,
        createdAt: new Date(entry.safe.mtimeMs).toISOString(),
        modeBadge: isSmokeTest ? "smoke" : "full",
        isSmokeTest,
        previewSeconds: null,
        resolution: null,
        fps: null,
        durationSec: null,
        exportJianying: false,
        stage: null,
        progressPct: null,
        pid: null,
        logPath: null,
        jianyingDraftDir: null,
        errorMessage: null,
        onDisk: true,
        source: "disk"
      });
    }
  }

  for (const job of normalizedDbRows) {
    const key = job._canonicalFilePath ? normalizeKeyPath(job._canonicalFilePath) : null;
    if (key && seenCanonicalKeys.has(key)) continue;
    const { _canonicalFilePath, ...cleanDb } = job;
    renders.push({
      ...cleanDb,
      onDisk: Boolean(cleanDb.outputMediaUrl),
      source: "db"
    });
  }

  renders.sort((a, b) => {
    const aMs = Number.isFinite(a.mtimeMs) ? a.mtimeMs : Date.parse(a.createdAt || "") || 0;
    const bMs = Number.isFinite(b.mtimeMs) ? b.mtimeMs : Date.parse(b.createdAt || "") || 0;
    if (bMs !== aMs) return bMs - aMs;
    const aId = typeof a.id === "number" ? a.id : 0;
    const bId = typeof b.id === "number" ? b.id : 0;
    return bId - aId;
  });

  return renders;
}

function isPlayableRender(render) {
  if (!render || render.status !== "ok" || !render.outputMediaUrl) return false;
  return Boolean(render.outputIsVideo || /\.gif(?:$|\?)/i.test(render.outputMediaUrl));
}

/**
 * Select the featured render for "Latest Rendered Video", ranked primarily by recency (`mtimeMs` descending)
 * and breaking ties on equal timestamps in favor of non-smoke full renders on disk.
 */
export function selectFeaturedVideo(renders = []) {
  const eligible = renders.filter(isPlayableRender);
  if (eligible.length === 0) return null;

  const sorted = [...eligible].sort((a, b) => {
    const aMs = Number.isFinite(a.mtimeMs) ? a.mtimeMs : Date.parse(a.createdAt || "") || 0;
    const bMs = Number.isFinite(b.mtimeMs) ? b.mtimeMs : Date.parse(b.createdAt || "") || 0;
    if (bMs !== aMs) return bMs - aMs;

    const aFull = a.isSmokeTest ? 0 : 1;
    const bFull = b.isSmokeTest ? 0 : 1;
    if (bFull !== aFull) return bFull - aFull;

    const aDisk = a.onDisk ? 1 : 0;
    const bDisk = b.onDisk ? 1 : 0;
    if (bDisk !== aDisk) return bDisk - aDisk;

    const aId = typeof a.id === "number" ? a.id : 0;
    const bId = typeof b.id === "number" ? b.id : 0;
    return bId - aId;
  });

  return sorted[0];
}
