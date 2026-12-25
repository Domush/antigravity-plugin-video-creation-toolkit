import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { resolveRealContainedPath } from "./theme-css-guard.js";

export const WORKSPACE_SCHEMA_VERSION = 1;
export const WORKSPACE_FILENAME = "workspace.json";
export const SERIES_FILENAME = "series.json";
export const VIDEO_FILENAME = "video.json";
export const DEFAULT_SERIES_ID = "default";
export const DEFAULT_VIDEO_ID = "default";
export const SERIES_DIR_NAME = "series";
export const VIDEOS_DIR_NAME = "videos";
export const LEARNED_RULES_FILENAME = "LEARNED_RULES.md";

export const VIDEO_FILES = Object.freeze([
  "video.json",
  "script.json",
  "SCRIPT.md",
  "storyboard.json",
  "media-review.json",
  "review-notes.json"
]);

export const VIDEO_DIRS = Object.freeze([
  "renders",
  "voiceover",
  "logs",
  "shots",
  "qa_frames"
]);

export const WINDOWS_RESERVED_NAMES = Object.freeze(
  new Set([
    "con", "prn", "aux", "nul",
    "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
    "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9"
  ])
);

const LIBRARY_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const UNSAFE_POINTER_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const ALLOWED_POINTER_KEYS = new Set(["schemaVersion", "activeSeriesId", "activeVideoId", "updatedAt"]);

export class LibraryValidationError extends Error {
  constructor(message, { code = "INVALID_LIBRARY_INPUT", field = null, cause = undefined } = {}) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "LibraryValidationError";
    this.code = code;
    this.field = field;
  }
}

export class LibraryConflictError extends Error {
  constructor(message, { code = "LIBRARY_CONFLICT", cause = undefined } = {}) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "LibraryConflictError";
    this.code = code;
  }
}

export class LibraryNotFoundError extends Error {
  constructor(message, { code = "LIBRARY_NOT_FOUND", cause = undefined } = {}) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "LibraryNotFoundError";
    this.code = code;
  }
}

/**
 * Validate a strict lowercase ASCII slug suitable for series and video directory names.
 */
export function validateLibrarySlug(slug, label = "id") {
  if (typeof slug !== "string" || !LIBRARY_SLUG_RE.test(slug)) {
    throw new LibraryValidationError(
      `Invalid ${label} "${String(slug)}": must match /^[a-z0-9][a-z0-9-]{0,63}$/`,
      { code: "INVALID_SLUG", field: label }
    );
  }
  if (WINDOWS_RESERVED_NAMES.has(slug)) {
    throw new LibraryValidationError(
      `Invalid ${label} "${slug}": Windows reserved device names are not allowed`,
      { code: "RESERVED_SLUG", field: label }
    );
  }
  return slug;
}

/**
 * Atomically write UTF-8 text or binary Buffer contents via temp file, fsync, and rename.
 */
export function writeFileAtomic(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const nonce = crypto.randomBytes(6).toString("hex");
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${nonce}.tmp`;
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, "w");
    if (Buffer.isBuffer(content)) {
      fs.writeFileSync(fd, content);
    } else {
      fs.writeFileSync(fd, content, "utf8");
    }
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch (closeErr) {
        process.stderr.write(
          `[video-creation-toolkit] Failed to close temp file "${tmpPath}" after write error: ${closeErr.message}\n`
        );
      }
    }
    try {
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch (unlinkErr) {
      process.stderr.write(
        `[video-creation-toolkit] Failed to remove temp file "${tmpPath}" after write error: ${unlinkErr.message}\n`
      );
    }
    throw err;
  }
}

/**
 * Create `dirPath` (and missing parents), pushing every newly created directory onto `createdDirs` for rollback.
 */
export function ensureDirTracked(dirPath, createdDirs) {
  const missing = [];
  let cur = path.resolve(dirPath);
  while (!fs.existsSync(cur)) {
    missing.push(cur);
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  if (missing.length > 0) {
    fs.mkdirSync(dirPath, { recursive: true });
    for (const dir of missing.reverse()) createdDirs.push(dir);
  }
}

/**
 * Snapshot a file's existence and bytes prior to atomic overwrite for rollback support.
 */
export function captureFileSnapshot(filePath) {
  let stat = null;
  try {
    stat = fs.lstatSync(filePath);
  } catch (err) {
    if (err?.code === "ENOENT") return { existed: false, content: null };
    throw err;
  }
  if (stat.isSymbolicLink()) {
    throw new LibraryValidationError(`Refusing to snapshot symbolic link "${filePath}"`, { code: "SYMLINK_REJECTED" });
  }
  if (!stat.isFile()) {
    throw new LibraryValidationError(`Refusing to snapshot non-file path "${filePath}"`, { code: "NOT_A_FILE" });
  }
  return { existed: true, content: fs.readFileSync(filePath) };
}

/**
 * Restore a captured file snapshot, recording any rollback error into `errors`.
 */
export function restoreFileSnapshot(filePath, snapshot, errors) {
  try {
    if (snapshot.existed) {
      writeFileAtomic(filePath, snapshot.content);
      return;
    }
    let exists = false;
    try {
      fs.lstatSync(filePath);
      exists = true;
    } catch (statErr) {
      if (statErr?.code !== "ENOENT") throw statErr;
    }
    if (exists) fs.unlinkSync(filePath);
  } catch (err) {
    errors.push(`restore ${filePath}: ${err.message}`);
  }
}

/**
 * Remove tracked directories in reverse order if they are still empty, recording any errors into `errors`.
 */
export function removeEmptyTrackedDirs(createdDirs, errors) {
  for (let i = createdDirs.length - 1; i >= 0; i -= 1) {
    const dir = createdDirs[i];
    try {
      if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
    } catch (err) {
      errors.push(`rmdir ${dir}: ${err.message}`);
    }
  }
}

/**
 * Resolve shared workspace-level `.vct/` paths and the `.vct/series/` root directory.
 */
export function resolveWorkspaceLibraryPaths(worktree = process.cwd()) {
  const rootDir = path.resolve(String(worktree || process.cwd()));
  const vctDir = path.join(rootDir, ".vct");
  return {
    rootDir,
    vctDir,
    workspacePath: path.join(vctDir, WORKSPACE_FILENAME),
    profilePath: path.join(vctDir, "profile.json"),
    brandMarkdownPath: path.join(vctDir, "BRAND.md"),
    themesDir: path.join(vctDir, "themes"),
    cacheDir: path.join(vctDir, "cache"),
    learnedRulesPath: path.join(vctDir, LEARNED_RULES_FILENAME),
    dbPath: path.join(vctDir, "vct.db"),
    fontsDir: path.join(rootDir, "assets", "fonts"),
    seriesRootDir: path.join(vctDir, SERIES_DIR_NAME)
  };
}

function containChildPath(baseDir, childName, label) {
  return resolveRealContainedPath(baseDir, path.join(baseDir, childName), {
    rejectSymlinkTarget: true,
    label
  });
}

/**
 * Resolve and symlink-contain paths for a series directory `.vct/series/<seriesId>/`.
 */
export function resolveSeriesPaths(worktree = process.cwd(), seriesId = DEFAULT_SERIES_ID) {
  const validSeriesId = validateLibrarySlug(seriesId, "seriesId");
  const ws = resolveWorkspaceLibraryPaths(worktree);
  const safeSeriesRoot = resolveRealContainedPath(ws.rootDir, ws.seriesRootDir, {
    rejectSymlinkTarget: true,
    label: "series root directory"
  });
  const seriesDir = containChildPath(safeSeriesRoot, validSeriesId, "series directory");
  const videosDir = containChildPath(seriesDir, VIDEOS_DIR_NAME, "series videos directory");
  return {
    rootDir: ws.rootDir,
    vctDir: ws.vctDir,
    seriesRootDir: safeSeriesRoot,
    seriesId: validSeriesId,
    seriesDir,
    seriesJsonPath: containChildPath(seriesDir, SERIES_FILENAME, "series metadata file"),
    learnedRulesPath: containChildPath(seriesDir, LEARNED_RULES_FILENAME, "series learned rules file"),
    videosDir,
    relativeSeriesDir: `.vct/${SERIES_DIR_NAME}/${validSeriesId}`
  };
}

/**
 * Resolve and symlink-contain paths for a video directory `.vct/series/<seriesId>/videos/<videoId>/`.
 */
export function resolveVideoPaths(worktree = process.cwd(), seriesId = DEFAULT_SERIES_ID, videoId = DEFAULT_VIDEO_ID) {
  const validVideoId = validateLibrarySlug(videoId, "videoId");
  const sp = resolveSeriesPaths(worktree, seriesId);
  const videoDir = containChildPath(sp.videosDir, validVideoId, "video directory");
  return {
    rootDir: sp.rootDir,
    vctDir: sp.vctDir,
    seriesRootDir: sp.seriesRootDir,
    seriesId: sp.seriesId,
    videoId: validVideoId,
    seriesDir: sp.seriesDir,
    videosDir: sp.videosDir,
    videoDir,
    videoJsonPath: containChildPath(videoDir, VIDEO_FILENAME, "video metadata file"),
    scriptPath: containChildPath(videoDir, "script.json", "video script file"),
    scriptMarkdownPath: containChildPath(videoDir, "SCRIPT.md", "video script markdown file"),
    storyboardPath: containChildPath(videoDir, "storyboard.json", "video storyboard file"),
    mediaReviewPath: containChildPath(videoDir, "media-review.json", "video media review file"),
    reviewNotesPath: containChildPath(videoDir, "review-notes.json", "video review notes file"),
    rendersDir: containChildPath(videoDir, "renders", "video renders directory"),
    voiceoverDir: containChildPath(videoDir, "voiceover", "video voiceover directory"),
    logsDir: containChildPath(videoDir, "logs", "video logs directory"),
    shotsDir: containChildPath(videoDir, "shots", "video shots directory"),
    qaFramesDir: containChildPath(videoDir, "qa_frames", "video qa_frames directory"),
    relativeVideoDir: `.vct/${SERIES_DIR_NAME}/${sp.seriesId}/${VIDEOS_DIR_NAME}/${validVideoId}`,
    relativeToVctDir: `${SERIES_DIR_NAME}/${sp.seriesId}/${VIDEOS_DIR_NAME}/${validVideoId}`
  };
}

/**
 * Strictly read `.vct/workspace.json` without creating directories or modifying state.
 * Returns null if the file does not exist.
 */
export function readWorkspacePointerReadOnly(worktree = process.cwd()) {
  const ws = resolveWorkspaceLibraryPaths(worktree);
  if (!fs.existsSync(ws.workspacePath)) {
    return null;
  }
  const safePointerPath = resolveRealContainedPath(ws.rootDir, ws.workspacePath, {
    rejectSymlinkTarget: true,
    label: "workspace pointer"
  });
  const parsed = readJsonObjectStrict(safePointerPath, "workspace pointer");
  for (const key of Object.keys(parsed)) {
    if (UNSAFE_POINTER_KEYS.has(key)) {
      throw new LibraryValidationError(`workspace.json: disallowed key "${key}"`, { code: "UNSAFE_KEY", field: key });
    }
    if (!ALLOWED_POINTER_KEYS.has(key)) {
      throw new LibraryValidationError(`workspace.json: unexpected key "${key}"`, { code: "UNKNOWN_KEY", field: key });
    }
  }
  if (parsed.schemaVersion !== WORKSPACE_SCHEMA_VERSION) {
    throw new LibraryValidationError(
      `workspace.json: expected schemaVersion ${WORKSPACE_SCHEMA_VERSION}, got ${String(parsed.schemaVersion)}`,
      { code: "INVALID_SCHEMA_VERSION", field: "schemaVersion" }
    );
  }
  const activeSeriesId = validateLibrarySlug(parsed.activeSeriesId, "activeSeriesId");
  const activeVideoId = validateLibrarySlug(parsed.activeVideoId, "activeVideoId");
  if (typeof parsed.updatedAt !== "string" || !parsed.updatedAt.trim()) {
    throw new LibraryValidationError("workspace.json: updatedAt must be a non-empty string", {
      code: "INVALID_FIELD",
      field: "updatedAt"
    });
  }
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    activeSeriesId,
    activeVideoId,
    updatedAt: parsed.updatedAt.trim()
  };
}

/**
 * Resolve active video paths using explicit overrides when supplied, otherwise `.vct/workspace.json`
 * (defaulting to `default`/`default`). Pure filesystem helper without SQLite lookup.
 */
export function resolveActiveVideoPaths(worktree = process.cwd(), { seriesId = null, videoId = null } = {}) {
  if (seriesId !== null && seriesId !== undefined && videoId !== null && videoId !== undefined) {
    return resolveVideoPaths(worktree, seriesId, videoId);
  }
  const pointer = readWorkspacePointerReadOnly(worktree);
  const resolvedSeriesId = seriesId ?? pointer?.activeSeriesId ?? DEFAULT_SERIES_ID;
  const resolvedVideoId = videoId ?? pointer?.activeVideoId ?? DEFAULT_VIDEO_ID;
  return resolveVideoPaths(worktree, resolvedSeriesId, resolvedVideoId);
}
