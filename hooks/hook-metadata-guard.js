import fs from "node:fs";
import path from "node:path";
import {
  SERIES_FILENAME,
  VIDEO_FILENAME,
  WORKSPACE_FILENAME,
  validateLibrarySlug
} from "../lib/library-paths.js";
import {
  validateSeriesRecord,
  validateVideoRecord,
  validateWorkspacePointer
} from "../lib/library-schema.js";
import { LEGACY_BRAND_FILENAME, PROFILE_FILENAME, validateProfile } from "../lib/profile-schema.js";

const PROFILE_BASENAME_LOWER = PROFILE_FILENAME.toLowerCase();
const LEGACY_BASENAME_LOWER = LEGACY_BRAND_FILENAME.toLowerCase();
const WORKSPACE_BASENAME_LOWER = WORKSPACE_FILENAME.toLowerCase();
const SERIES_BASENAME_LOWER = SERIES_FILENAME.toLowerCase();
const VIDEO_BASENAME_LOWER = VIDEO_FILENAME.toLowerCase();

export const PROTECTED_VCT_ROOT_BASENAMES = new Set([
  PROFILE_BASENAME_LOWER,
  LEGACY_BASENAME_LOWER,
  WORKSPACE_BASENAME_LOWER
]);
export const METADATA_FILE_KINDS = new Set(["workspace", "series", "video"]);

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const VIDEO_JSON_RE = new RegExp(`/\\.vct/series/([^/]+)/videos/([^/]+)/${escapeRegex(VIDEO_BASENAME_LOWER)}$`, "i");
const SERIES_JSON_RE = new RegExp(`/\\.vct/series/([^/]+)/${escapeRegex(SERIES_BASENAME_LOWER)}$`, "i");
const VIDEO_DIR_RE = /\/\.vct\/series\/([^/]+)\/videos\/([^/]+)$/i;
const VIDEOS_DIR_RE = /\/\.vct\/series\/([^/]+)\/videos$/i;
const SERIES_ITEM_DIR_RE = /\/\.vct\/series\/([^/]+)$/i;

const INLINE_VIDEO_JSON_RE = new RegExp(`\\.vct/series/([^'"\`\\s/]+)/videos/([^'"\`\\s/]+)/${escapeRegex(VIDEO_BASENAME_LOWER)}`, "i");
const INLINE_SERIES_JSON_RE = new RegExp(`\\.vct/series/([^'"\`\\s/]+)/${escapeRegex(SERIES_BASENAME_LOWER)}`, "i");
const INLINE_VIDEOS_DIR_RE = /['"`][^'"`]*\.vct\/series\/([^'"`\s/]+)\/videos\/?['"`]/i;
const INLINE_SERIES_DIR_RE = /['"`][^'"`]*\.vct\/series\/?['"`]/i;

const METADATA_VALIDATORS = Object.freeze({
  profile: validateProfile,
  workspace: validateWorkspacePointer,
  series: validateSeriesRecord,
  video: validateVideoRecord
});

const REL_SERIES_JSON_RE = new RegExp(`^\\.vct/series/([^/]+)/${escapeRegex(SERIES_BASENAME_LOWER)}$`, "i");
const REL_VIDEO_JSON_RE = new RegExp(`^\\.vct/series/([^/]+)/videos/([^/]+)/${escapeRegex(VIDEO_BASENAME_LOWER)}$`, "i");

/**
 * Strip Windows NTFS alternate data stream suffixes and trailing dots/spaces from a path segment.
 */
export function normalizeWindowsSegment(segment, isFirstSegment = false) {
  let seg = String(segment || "");
  if (!seg || seg === "." || seg === "..") return seg;
  const isDriveRoot = isFirstSegment && /^[a-zA-Z]:$/.test(seg);
  if (!isDriveRoot) {
    const colonIdx = seg.indexOf(":");
    if (colonIdx !== -1) {
      seg = seg.slice(0, colonIdx);
    }
    const stripped = seg.replace(/[. ]+$/, "");
    if (stripped) seg = stripped;
  }
  return seg;
}

function normalizeWindowsPathString(rawPath) {
  let cleaned = String(rawPath || "").trim().replace(/^["']|["']$/g, "");
  if (!cleaned || cleaned === "-") return "";
  cleaned = cleaned.replace(/\\/g, "/");
  if (/^\/\/[?.]\//.test(cleaned)) {
    cleaned = cleaned.slice(4);
  }
  const hasLeadingSlash = cleaned.startsWith("/");
  const collapsed = cleaned.replace(/\/+/g, "/");
  const parts = collapsed.split("/").map((seg, idx) => normalizeWindowsSegment(seg, !hasLeadingSlash && idx === 0));
  return parts.join("/");
}

function normalizeSlashAbsPreserveCase(rawTarget, cwd) {
  const preNorm = normalizeWindowsPathString(rawTarget);
  if (!preNorm) return "";
  const resolved = path.resolve(cwd, preNorm).replace(/\\/g, "/");
  const hasLeadingSlash = resolved.startsWith("/");
  const parts = resolved
    .replace(/\/+/g, "/")
    .split("/")
    .map((seg, idx) => normalizeWindowsSegment(seg, !hasLeadingSlash && idx === 0));
  return parts.join("/").replace(/\/+$/, "");
}

function resolvePathThroughSymlinks(absPath, maxDepth = 8) {
  let current = absPath;
  for (let depth = 0; depth < maxDepth; depth += 1) {
    const missing = [];
    let cursor = path.resolve(current);
    let followedDangling = false;
    while (true) {
      let stat = null;
      try {
        stat = fs.lstatSync(cursor);
      } catch (err) {
        if (err?.code !== "ENOENT" && err?.code !== "ENOTDIR") return absPath;
      }
      if (stat) {
        try {
          const realCur = fs.realpathSync(cursor);
          return missing.length > 0 ? path.join(realCur, ...missing.reverse()) : realCur;
        } catch {
          if (!stat.isSymbolicLink()) return absPath;
          try {
            const linkTarget = fs.readlinkSync(cursor);
            const resolvedLink = path.resolve(path.dirname(cursor), linkTarget);
            current = missing.length > 0 ? path.join(resolvedLink, ...missing.reverse()) : resolvedLink;
            followedDangling = true;
            break;
          } catch {
            return absPath;
          }
        }
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) return absPath;
      missing.push(path.basename(cursor));
      cursor = parent;
    }
    if (!followedDangling) return absPath;
  }
  return current;
}

function classifyNormalizedPath(normCase) {
  if (!normCase) return null;
  const lower = normCase.toLowerCase();
  if (lower.endsWith(`/.vct/${PROFILE_BASENAME_LOWER}`)) return { kind: "profile", relPath: `.vct/${PROFILE_FILENAME}` };
  if (lower.endsWith(`/.vct/${LEGACY_BASENAME_LOWER}`)) return { kind: "legacy-backup", relPath: `.vct/${LEGACY_BRAND_FILENAME}` };
  if (lower.endsWith(`/.vct/${WORKSPACE_BASENAME_LOWER}`)) return { kind: "workspace", relPath: `.vct/${WORKSPACE_FILENAME}` };
  const videoJson = VIDEO_JSON_RE.exec(normCase);
  if (videoJson) {
    return {
      kind: "video",
      seriesId: videoJson[1],
      videoId: videoJson[2],
      relPath: `.vct/series/${videoJson[1]}/videos/${videoJson[2]}/${VIDEO_FILENAME}`
    };
  }
  const seriesJson = SERIES_JSON_RE.exec(normCase);
  if (seriesJson) {
    return {
      kind: "series",
      seriesId: seriesJson[1],
      relPath: `.vct/series/${seriesJson[1]}/${SERIES_FILENAME}`
    };
  }
  const videoDir = VIDEO_DIR_RE.exec(normCase);
  if (videoDir) {
    return {
      kind: "video-item-dir",
      seriesId: videoDir[1],
      videoId: videoDir[2],
      relPath: `.vct/series/${videoDir[1]}/videos/${videoDir[2]}`
    };
  }
  const videosDir = VIDEOS_DIR_RE.exec(normCase);
  if (videosDir) {
    return {
      kind: "videos-dir",
      seriesId: videosDir[1],
      relPath: `.vct/series/${videosDir[1]}/videos`
    };
  }
  const seriesDir = SERIES_ITEM_DIR_RE.exec(normCase);
  if (seriesDir) {
    return {
      kind: "series-item-dir",
      seriesId: seriesDir[1],
      relPath: `.vct/series/${seriesDir[1]}`
    };
  }
  if (lower.endsWith("/.vct/series")) return { kind: "series-dir", relPath: ".vct/series" };
  if (lower.endsWith("/.vct")) return { kind: "vct-dir", relPath: ".vct" };
  return null;
}

/**
 * Classify a filesystem target (including Windows ADS/trailing dots/spaces and symlink resolution)
 * against protected `.vct/` metadata files and directories.
 */
export function classifyProtectedTarget(rawTarget, cwd) {
  const normCase = normalizeSlashAbsPreserveCase(rawTarget, cwd);
  if (!normCase) return null;
  const lexicalMatch = classifyNormalizedPath(normCase);
  if (lexicalMatch) return lexicalMatch;
  const realResolved = resolvePathThroughSymlinks(normCase);
  if (realResolved !== normCase) {
    const realNormCase = normalizeSlashAbsPreserveCase(realResolved, cwd);
    return classifyNormalizedPath(realNormCase);
  }
  return null;
}

/**
 * Format a clear guardrail denial message with the appropriate safe MCP tool hint.
 */
export function protectedDenyMessage(target, actionDesc) {
  let hint;
  if (target.kind === "legacy-backup") {
    hint = `Legacy ${target.relPath} is a read-only v1 backup; update .vct/${PROFILE_FILENAME} via vct_brand(action: "set" | "init").`;
  } else if (target.kind === "profile" || target.kind === "vct-dir") {
    hint = `Use vct_brand(action: "set" | "init") to update .vct/${PROFILE_FILENAME} safely.`;
  } else {
    hint = "Use vct_library to manage workspace, series, and video metadata safely.";
  }
  return `[video-creation-toolkit guard] Direct ${actionDesc} of ${target.relPath} is blocked. ${hint}`;
}

function isSourceDirectoryOnDisk(rawSrc, cwd) {
  if (!cwd) return false;
  try {
    const absSrc = path.resolve(cwd, normalizeWindowsPathString(rawSrc));
    const stat = fs.statSync(absSrc);
    return stat.isDirectory();
  } catch {
    return false;
  }
}

/**
 * Detect whether a shell copy operation targets a protected metadata file or directory.
 * Blocks all copy writes directly into `series-dir`, `videos-dir`, `series-item-dir`, and `video-item-dir`,
 * and blocks recursive/directory/protected-basename copies into `.vct/`.
 */
export function findProtectedCopyOverwrite(destTarget, sources, { isRecursive = false, cwd = null } = {}) {
  if (destTarget.kind !== "vct-dir") {
    return protectedDenyMessage(destTarget, "shell copy overwrite");
  }
  if (isRecursive) {
    return protectedDenyMessage(destTarget, "recursive shell copy overwrite into .vct/");
  }
  for (const src of sources) {
    if (typeof src !== "string" || !src.trim()) continue;
    const normSrc = normalizeWindowsPathString(src);
    const base = normalizeWindowsSegment(path.basename(normSrc), false);
    const lower = base.toLowerCase();
    if (!base || base === "." || base === ".." || /[*?]/.test(base) || isSourceDirectoryOnDisk(src, cwd)) {
      return protectedDenyMessage(destTarget, `shell copy overwrite into ${destTarget.relPath}/`);
    }
    if (PROTECTED_VCT_ROOT_BASENAMES.has(lower)) {
      const kind = lower === WORKSPACE_BASENAME_LOWER ? "workspace" : lower === LEGACY_BASENAME_LOWER ? "legacy-backup" : "profile";
      return protectedDenyMessage({ kind, relPath: `${destTarget.relPath}/${base}` }, `shell copy overwrite into ${destTarget.relPath}/`);
    }
    if (cwd) {
      const resolvedSrc = classifyProtectedTarget(src, cwd);
      if (resolvedSrc && (resolvedSrc.kind === "profile" || resolvedSrc.kind === "legacy-backup" || resolvedSrc.kind === "workspace")) {
        return protectedDenyMessage({ kind: resolvedSrc.kind, relPath: `${destTarget.relPath}/${path.basename(resolvedSrc.relPath)}` }, `shell copy overwrite into ${destTarget.relPath}/`);
      }
    }
  }
  return null;
}

/**
 * Inspect normalized inline script source for mutations targeting protected `.vct/` metadata.
 */
export function detectInlineProtectedMutation(codeNorm) {
  if (codeNorm.includes(`.vct/${PROFILE_BASENAME_LOWER}`)) {
    return protectedDenyMessage({ kind: "profile", relPath: `.vct/${PROFILE_FILENAME}` }, "inline script mutation");
  }
  if (codeNorm.includes(`.vct/${LEGACY_BASENAME_LOWER}`)) {
    return protectedDenyMessage({ kind: "legacy-backup", relPath: `.vct/${LEGACY_BRAND_FILENAME}` }, "inline script mutation");
  }
  if (codeNorm.includes(`.vct/${WORKSPACE_BASENAME_LOWER}`)) {
    return protectedDenyMessage({ kind: "workspace", relPath: `.vct/${WORKSPACE_FILENAME}` }, "inline script mutation");
  }
  const inlineVideo = INLINE_VIDEO_JSON_RE.exec(codeNorm);
  if (inlineVideo) {
    return protectedDenyMessage({ kind: "video", relPath: `.vct/series/${inlineVideo[1]}/videos/${inlineVideo[2]}/${VIDEO_FILENAME}` }, "inline script mutation");
  }
  const inlineSeries = INLINE_SERIES_JSON_RE.exec(codeNorm);
  if (inlineSeries) {
    return protectedDenyMessage({ kind: "series", relPath: `.vct/series/${inlineSeries[1]}/${SERIES_FILENAME}` }, "inline script mutation");
  }
  const inlineVideosDir = INLINE_VIDEOS_DIR_RE.exec(codeNorm);
  if (inlineVideosDir) {
    return protectedDenyMessage({ kind: "videos-dir", relPath: `.vct/series/${inlineVideosDir[1]}/videos` }, "inline script mutation");
  }
  if (INLINE_SERIES_DIR_RE.test(codeNorm)) {
    return protectedDenyMessage({ kind: "series-dir", relPath: ".vct/series" }, "inline script mutation");
  }
  if (/['"`][^'"`]*\.vct['"`/]/.test(codeNorm)) {
    return protectedDenyMessage({ kind: "vct-dir", relPath: ".vct" }, "inline script mutation");
  }
  return null;
}

/**
 * Validate raw JSON text against canonical profile/library schemas and enforce path slug identity
 * before permitting writes or simulated edits.
 */
export function validateProtectedJsonText(target, content) {
  if (target.kind === "legacy-backup") {
    return protectedDenyMessage(target, "write");
  }
  const validator = METADATA_VALIDATORS[target.kind];
  if (typeof validator !== "function") {
    return protectedDenyMessage(target, "write");
  }
  const toolHint = target.kind === "profile" ? 'vct_brand(action: "set" | "init")' : "vct_library";
  if (typeof content !== "string" || !content.trim()) {
    return `[video-creation-toolkit guard] Refusing to truncate ${target.relPath} with empty content. Use ${toolHint} instead.`;
  }
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    return `[video-creation-toolkit guard] Refusing to write invalid JSON to ${target.relPath}: ${err.message}`;
  }
  let validated;
  try {
    validated = validator(parsed, target.relPath);
  } catch (err) {
    const label = target.kind === "profile" ? "profile" : `${target.kind} metadata`;
    return `[video-creation-toolkit guard] Refusing to write schema-invalid ${label} to ${target.relPath}: ${err.message}`;
  }
  if (target.kind === "series") {
    const dirSlug = target.seriesId ?? REL_SERIES_JSON_RE.exec(target.relPath || "")?.[1] ?? "";
    try {
      validateLibrarySlug(dirSlug, "series directory slug");
    } catch (err) {
      return `[video-creation-toolkit guard] Refusing to write series metadata to invalid path ${target.relPath}: ${err.message}`;
    }
    if (validated.id !== dirSlug) {
      return `[video-creation-toolkit guard] Refusing to write series metadata to ${target.relPath}: parsed id "${validated.id}" does not match directory slug "${dirSlug}".`;
    }
  } else if (target.kind === "video") {
    const relMatch = REL_VIDEO_JSON_RE.exec(target.relPath || "");
    const parentSeriesSlug = target.seriesId ?? relMatch?.[1] ?? "";
    const dirSlug = target.videoId ?? relMatch?.[2] ?? "";
    try {
      validateLibrarySlug(parentSeriesSlug, "series directory slug");
      validateLibrarySlug(dirSlug, "video directory slug");
    } catch (err) {
      return `[video-creation-toolkit guard] Refusing to write video metadata to invalid path ${target.relPath}: ${err.message}`;
    }
    if (validated.seriesId !== parentSeriesSlug) {
      return `[video-creation-toolkit guard] Refusing to write video metadata to ${target.relPath}: parsed seriesId "${validated.seriesId}" does not match parent series slug "${parentSeriesSlug}".`;
    }
    if (validated.id !== dirSlug) {
      return `[video-creation-toolkit guard] Refusing to write video metadata to ${target.relPath}: parsed id "${validated.id}" does not match directory slug "${dirSlug}".`;
    }
  }
  return null;
}

const GUARDED_GIT_SUBCOMMANDS = new Set(["rm", "mv", "checkout", "restore", "clean"]);

/**
 * Inspect a `tar` invocation for archive overwrites or extractions targeting protected `.vct/` metadata.
 */
export function inspectTarSegment(rest, cwd) {
  let isExtract = false;
  let isList = false;
  let isCreate = false;
  let targetDir = null;
  let archiveFile = null;
  const positional = [];
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i];
    if (tok === "--extract" || tok === "--get") { isExtract = true; continue; }
    if (tok === "--list") { isList = true; continue; }
    if (tok === "--create" || tok === "--append" || tok === "--update") { isCreate = true; continue; }
    const dirEq = /^--directory=(.+)$/.exec(tok);
    if (dirEq) { targetDir = dirEq[1]; continue; }
    if ((tok === "-C" || tok === "--directory") && i + 1 < rest.length) { targetDir = rest[i + 1]; i += 1; continue; }
    if (/^-C.+$/.test(tok)) { targetDir = tok.slice(2); continue; }
    const fileEq = /^--file=(.+)$/.exec(tok);
    if (fileEq) { archiveFile = fileEq[1]; continue; }
    if ((tok === "-f" || tok === "--file") && i + 1 < rest.length) { archiveFile = rest[i + 1]; i += 1; continue; }
    if (/^-f.+$/.test(tok)) { archiveFile = tok.slice(2); continue; }
    if (/^-[a-zA-Z]+$/.test(tok) || (i === 0 && /^[a-zA-Z]+$/.test(tok))) {
      if (tok.includes("x")) isExtract = true;
      if (tok.includes("t")) isList = true;
      if (/[cru]/.test(tok)) isCreate = true;
      if (tok.endsWith("f") && i + 1 < rest.length) { archiveFile = rest[i + 1]; i += 1; }
      continue;
    }
    positional.push(tok);
  }
  if (isCreate && archiveFile) {
    const archTarget = classifyProtectedTarget(archiveFile, cwd);
    if (archTarget) return protectedDenyMessage(archTarget, 'shell "tar" archive overwrite');
  }
  if (isExtract || (!isList && !isCreate && targetDir)) {
    const destCheck = targetDir || cwd;
    const destTarget = classifyProtectedTarget(destCheck, cwd);
    if (destTarget) return protectedDenyMessage(destTarget, 'shell "tar" extraction');
    for (const member of positional) {
      const target = classifyProtectedTarget(member, destCheck);
      if (target) return protectedDenyMessage(target, 'shell "tar" extraction');
    }
  }
  return null;
}

/**
 * Inspect destructive `git` subcommands (`rm`, `mv`, `checkout`, `restore`, `clean`) against protected `.vct/` metadata.
 */
export function inspectGitSegment(rest, cwd) {
  let gitCwd = cwd;
  let idx = 0;
  while (idx < rest.length && rest[idx].startsWith("-")) {
    const tok = rest[idx];
    if (tok === "-C" && idx + 1 < rest.length) { gitCwd = path.resolve(gitCwd, rest[idx + 1]); idx += 2; continue; }
    if (tok.startsWith("-C") && tok.length > 2) { gitCwd = path.resolve(gitCwd, tok.slice(2)); idx += 1; continue; }
    if ((tok === "-c" || tok === "--git-dir" || tok === "--work-tree") && idx + 1 < rest.length) { idx += 2; continue; }
    idx += 1;
  }
  const subcmd = (rest[idx] || "").toLowerCase();
  if (!GUARDED_GIT_SUBCOMMANDS.has(subcmd)) return null;
  const subArgs = rest.slice(idx + 1);
  let hasDryRun = false;
  let hasCleanDirOrIgnored = false;
  const pathspecs = [];
  let afterDoubleDash = false;
  for (const tok of subArgs) {
    if (!afterDoubleDash && tok === "--") { afterDoubleDash = true; continue; }
    if (!afterDoubleDash && tok.startsWith("-")) {
      if (subcmd === "clean" && (tok === "--dry-run" || /^-[a-zA-Z]*n/.test(tok))) hasDryRun = true;
      if (subcmd === "clean" && /^-[a-zA-Z]*[dxX]/.test(tok)) hasCleanDirOrIgnored = true;
      continue;
    }
    pathspecs.push(tok);
  }
  if (subcmd === "clean" && hasDryRun) return null;
  for (const p of pathspecs) {
    const target = classifyProtectedTarget(p, gitCwd);
    if (target) return protectedDenyMessage(target, `shell "git ${subcmd}" modification`);
  }
  const vctPath = path.resolve(gitCwd, ".vct");
  const coversVct = (p) => {
    const resolved = path.resolve(gitCwd, p);
    const rel = path.relative(resolved, vctPath);
    return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
  };
  if (subcmd === "clean" && hasCleanDirOrIgnored && (pathspecs.length === 0 || pathspecs.some(coversVct))) {
    return protectedDenyMessage({ kind: "vct-dir", relPath: ".vct" }, 'shell "git clean"');
  }
  return null;
}
