import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { formatMediaUrl, MediaSecurityError, resolveSafeMediaFile } from "./studio-media.js";

const VALID_KINDS = new Set(["image", "video", "audio", "html"]);
const VALID_STATUSES = new Set(["pending", "approved", "rejected"]);
const MAX_PREVIEW_HTML_BYTES = 5 * 1024 * 1024;

function normalizeContainmentPath(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isStrictChildPath(parentDir, childPath) {
  const parentNorm = normalizeContainmentPath(parentDir);
  const childNorm = normalizeContainmentPath(childPath);
  if (parentNorm === childNorm) return false;
  const prefix = parentNorm.endsWith(path.sep) ? parentNorm : parentNorm + path.sep;
  return childNorm.startsWith(prefix);
}

/**
 * Validate and resolve a temporary HTML comparison preview strictly inside `<workspaceRoot>/.vct/previews/`.
 */
export function resolveSafePreviewHtmlFile(workspaceRoot, requestedPath) {
  if (typeof workspaceRoot !== "string" || !workspaceRoot.trim()) {
    throw new MediaSecurityError("Invalid workspace root", 400);
  }
  if (typeof requestedPath !== "string" || !requestedPath.trim()) {
    throw new MediaSecurityError("Missing required preview path parameter", 400);
  }
  const rawPath = requestedPath.trim();
  if (rawPath.includes("\0")) {
    throw new MediaSecurityError("Invalid null byte in preview path", 400);
  }
  if (rawPath.split(/[\\/]+/).some((seg) => seg === "..")) {
    throw new MediaSecurityError("Path traversal segments ('..') are forbidden", 403);
  }

  const ext = path.extname(rawPath).toLowerCase();
  if (ext !== ".html" && ext !== ".htm") {
    throw new MediaSecurityError("Preview path must be an .html or .htm file", 403);
  }

  const resolvedRoot = path.resolve(workspaceRoot);
  const previewsDir = path.join(resolvedRoot, ".vct", "previews");
  if (!fs.existsSync(previewsDir)) {
    throw new MediaSecurityError("Requested preview file does not exist", 404);
  }

  let candidate;
  if (path.isAbsolute(rawPath)) {
    candidate = path.resolve(rawPath);
  } else {
    const stripped = rawPath
      .replace(/^\.vct[\\/]+previews[\\/]+/i, "")
      .replace(/^previews[\\/]+/i, "");
    candidate = path.resolve(previewsDir, stripped);
  }

  if (!isStrictChildPath(previewsDir, candidate)) {
    throw new MediaSecurityError("Requested preview path escapes .vct/previews directory", 403);
  }
  if (!fs.existsSync(candidate)) {
    throw new MediaSecurityError("Requested preview file does not exist", 404);
  }

  const realPreviewsDir = fs.realpathSync.native
    ? fs.realpathSync.native(previewsDir)
    : fs.realpathSync(previewsDir);
  const realTarget = fs.realpathSync.native
    ? fs.realpathSync.native(candidate)
    : fs.realpathSync(candidate);

  if (!isStrictChildPath(realPreviewsDir, realTarget)) {
    throw new MediaSecurityError("Symlink target escapes .vct/previews directory", 403);
  }
  const rel = path.relative(realPreviewsDir, realTarget).replace(/\\/g, "/");
  if (rel.split("/").some((seg) => !seg || seg.startsWith("."))) {
    throw new MediaSecurityError("Hidden preview files are forbidden", 403);
  }

  const stat = fs.statSync(realTarget);
  if (!stat.isFile()) {
    throw new MediaSecurityError("Requested preview path is not a regular file", 400);
  }
  if (stat.size > MAX_PREVIEW_HTML_BYTES) {
    throw new MediaSecurityError("Preview HTML exceeds 5 MB limit", 413);
  }

  return {
    filePath: realTarget,
    contentType: "text/html; charset=utf-8",
    relativePath: rel,
    fileName: path.basename(realTarget),
    sizeBytes: stat.size,
    mtimeMs: stat.mtimeMs
  };
}

function formatPreviewHtmlUrl(relativePath, mtimeMs, sizeBytes) {
  const version =
    Number.isFinite(mtimeMs) && Number.isFinite(sizeBytes)
      ? `&v=${Math.trunc(mtimeMs)}-${Math.trunc(sizeBytes)}`
      : "";
  return `/api/preview?path=${encodeURIComponent(relativePath)}${version}`;
}

function listPreviewHtmlFiles(vctDir) {
  const previewsDir = path.join(vctDir, "previews");
  if (!fs.existsSync(previewsDir)) return [];
  const results = [];

  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath);
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = path.extname(entry.name).toLowerCase();
      if (ext !== ".html" && ext !== ".htm") continue;
      results.push(fullPath);
    }
  };

  walk(previewsDir);
  results.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return results;
}

function resolveCandidateMedia(workspaceRoot, rawPath, declaredKind) {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    return { kind: declaredKind || "image", mediaUrl: null, previewUrl: null, mtimeMs: null, sizeBytes: null };
  }

  const ext = path.extname(rawPath.trim()).toLowerCase();
  if (declaredKind === "html" || ext === ".html" || ext === ".htm") {
    try {
      const safeHtml = resolveSafePreviewHtmlFile(workspaceRoot, rawPath);
      return {
        kind: "html",
        mediaUrl: null,
        previewUrl: formatPreviewHtmlUrl(safeHtml.relativePath, safeHtml.mtimeMs, safeHtml.sizeBytes),
        relativePath: `.vct/previews/${safeHtml.relativePath}`,
        mtimeMs: safeHtml.mtimeMs,
        sizeBytes: safeHtml.sizeBytes
      };
    } catch {
      return { kind: "html", mediaUrl: null, previewUrl: null, relativePath: rawPath.trim(), mtimeMs: null, sizeBytes: null };
    }
  }

  try {
    const safe = resolveSafeMediaFile(workspaceRoot, rawPath);
    const vctShadowExists =
      !safe.inVctDir && fs.existsSync(path.join(workspaceRoot, ".vct", safe.relativePath));
    const urlPath = vctShadowExists ? `./${safe.relativePath}` : safe.relativePath;
    const inferredKind = safe.isVideo ? "video" : safe.isAudio ? "audio" : "image";
    const kind = VALID_KINDS.has(declaredKind) ? declaredKind : inferredKind;
    return {
      kind,
      mediaUrl: formatMediaUrl(urlPath, safe.mtimeMs, safe.sizeBytes),
      previewUrl: null,
      relativePath: safe.inVctDir ? `.vct/${safe.relativePath}` : safe.relativePath,
      mtimeMs: safe.mtimeMs,
      sizeBytes: safe.sizeBytes
    };
  } catch {
    return {
      kind: VALID_KINDS.has(declaredKind) ? declaredKind : "image",
      mediaUrl: null,
      previewUrl: null,
      relativePath: rawPath.trim(),
      mtimeMs: null,
      sizeBytes: null
    };
  }
}

/**
 * Collect candidate images, clips, audio tracks, and temporary HTML previews from `.vct/media-review.json`
 * and `.vct/previews/*.html` for the Media & Asset Approval section.
 */
export function collectMediaReviewSection(vctDir, workspaceRoot) {
  const reviewPath = path.join(vctDir, "media-review.json");
  let reviewDoc = null;
  let reviewError = null;

  if (fs.existsSync(reviewPath)) {
    try {
      reviewDoc = readJsonObjectStrict(reviewPath, "media review");
    } catch (err) {
      reviewError = err.message;
    }
  }

  const rawItems = Array.isArray(reviewDoc?.items) ? reviewDoc.items : [];
  const items = [];
  const seenPreviewUrls = new Set();

  rawItems.forEach((raw, idx) => {
    if (!raw || typeof raw !== "object") return;
    const declaredKind = typeof raw.kind === "string" ? raw.kind.trim().toLowerCase() : "";
    const resolved = resolveCandidateMedia(workspaceRoot, raw.path, declaredKind);
    const statusRaw = typeof raw.status === "string" ? raw.status.trim().toLowerCase() : "pending";
    const status = VALID_STATUSES.has(statusRaw) ? statusRaw : "pending";
    if (resolved.previewUrl) seenPreviewUrls.add(resolved.previewUrl);

    items.push({
      id: typeof raw.id === "string" && raw.id.trim() ? raw.id.trim() : `candidate_${idx + 1}`,
      label: typeof raw.label === "string" && raw.label.trim() ? raw.label.trim() : path.basename(String(raw.path || `Candidate ${idx + 1}`)),
      kind: resolved.kind,
      status,
      path: typeof raw.path === "string" ? raw.path : null,
      relativePath: resolved.relativePath || null,
      mediaUrl: resolved.mediaUrl,
      previewUrl: resolved.previewUrl,
      notes: typeof raw.notes === "string" ? raw.notes : "",
      mtimeMs: resolved.mtimeMs,
      sizeBytes: resolved.sizeBytes
    });
  });

  for (const htmlFile of listPreviewHtmlFiles(vctDir)) {
    const resolved = resolveCandidateMedia(workspaceRoot, htmlFile, "html");
    if (!resolved.previewUrl || seenPreviewUrls.has(resolved.previewUrl)) continue;
    seenPreviewUrls.add(resolved.previewUrl);
    items.push({
      id: `preview:${path.basename(htmlFile)}`,
      label: path.basename(htmlFile),
      kind: "html",
      status: "pending",
      path: resolved.relativePath,
      relativePath: resolved.relativePath,
      mediaUrl: null,
      previewUrl: resolved.previewUrl,
      notes: "Temporary HTML comparison preview",
      mtimeMs: resolved.mtimeMs,
      sizeBytes: resolved.sizeBytes
    });
  }

  return {
    exists: Boolean(reviewDoc || items.length > 0),
    error: reviewError,
    title: typeof reviewDoc?.title === "string" && reviewDoc.title.trim() ? reviewDoc.title.trim() : null,
    updatedAt: typeof reviewDoc?.updatedAt === "string" ? reviewDoc.updatedAt : null,
    totalCount: items.length,
    pendingCount: items.filter((i) => i.status === "pending").length,
    approvedCount: items.filter((i) => i.status === "approved").length,
    rejectedCount: items.filter((i) => i.status === "rejected").length,
    items
  };
}
