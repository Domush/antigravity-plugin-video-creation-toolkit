/**
 * Shared symlink/junction-safe path containment, atomic tmp+rename persistence,
 * strict JSON file I/O, slug validation, and stale scene HTML cleanup.
 */
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const SAFE_SLUG_RE = /^[a-z0-9][a-z0-9-]*$/i;
const DEFAULT_SCENE_HTML_RE = /^scene-[^/\\]+\.html$/i;

/**
 * Normalize paths for case-insensitive containment checks on Windows.
 */
export function normalizePathForCompare(targetPath) {
  return process.platform === "win32" ? targetPath.toLowerCase() : targetPath;
}

/**
 * Return lstat stats for targetPath, or null on ENOENT.
 * Rethrows all other filesystem errors with original cause preserved.
 */
export function lstatIfExists(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw new Error(`Failed to lstat "${targetPath}": ${err.message}`, { cause: err });
  }
}

function canonicalizeNearestAncestor(absPath, label, { rejectSymlink = true } = {}) {
  const trailing = [];
  let current = absPath;
  while (true) {
    const st = lstatIfExists(current);
    if (st) {
      if (st.isSymbolicLink() && (rejectSymlink || trailing.length > 0)) {
        throw new Error(`Refusing symlink/junction for ${label}: "${absPath}" (matched "${current}").`);
      }
      const resolvedBase = st.isSymbolicLink()
        ? path.join(fs.realpathSync(path.dirname(current)), path.basename(current))
        : fs.realpathSync(current);
      return trailing.length > 0 ? path.join(resolvedBase, ...trailing.reverse()) : resolvedBase;
    }
    const parent = path.dirname(current);
    if (parent === current) return absPath;
    trailing.push(path.basename(current));
    current = parent;
  }
}

/**
 * Resolve targetPath strictly inside baseDir using nearest-existing-ancestor realpath
 * canonicalization. Rejects symlinks/junctions (including ancestors) by default.
 */
export function assertPathInsideDir(baseDir, targetPath, label = "path", { rejectSymlink = true } = {}) {
  if (typeof baseDir !== "string" || !baseDir.trim()) {
    throw new TypeError(`assertPathInsideDir requires a non-empty base directory for ${label}.`);
  }
  if (typeof targetPath !== "string" || !targetPath.trim()) {
    throw new TypeError(`assertPathInsideDir requires a non-empty target path for ${label}.`);
  }
  const absBase = path.resolve(baseDir);
  const absTarget = path.resolve(absBase, targetPath);
  const canonicalBase = canonicalizeNearestAncestor(absBase, `${label} base directory`, { rejectSymlink: false });
  const canonicalTarget = canonicalizeNearestAncestor(absTarget, label, { rejectSymlink });

  const rel = path.relative(normalizePathForCompare(canonicalBase), normalizePathForCompare(canonicalTarget));
  if (!rel || rel === ".." || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new Error(`${label} path escapes base directory "${canonicalBase}": "${targetPath}".`);
  }
  return canonicalTarget;
}

/**
 * Verify filePath exists, is not a symlink/junction, is a regular file, and is non-empty unless allowed.
 */
export function assertRegularNonSymlinkFile(filePath, label = "file", { allowEmpty = false } = {}) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new TypeError(`Required ${label} path must be a non-empty string.`);
  }
  const st = lstatIfExists(filePath);
  if (!st) throw new Error(`Required file missing: "${filePath}" (${label}).`);
  if (st.isSymbolicLink()) throw new Error(`Refusing symlink/junction: "${filePath}" (${label}).`);
  if (!st.isFile()) throw new Error(`Expected regular file: "${filePath}" (${label}).`);
  if (!allowEmpty && st.size <= 0) throw new Error(`Required file is empty: "${filePath}" (${label}).`);
  return st;
}

/**
 * Write a Buffer or string atomically via an exclusive sibling temp file and rename.
 * Refuses to overwrite existing symlinks or non-files and cleans up temp files on failure.
 */
export function writeFileAtomic(filePath, content, encoding = undefined) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new TypeError("writeFileAtomic requires a non-empty file path.");
  }
  const abs = path.resolve(filePath);
  const existing = lstatIfExists(abs);
  if (existing) {
    if (existing.isSymbolicLink()) throw new Error(`Refusing to atomically overwrite symlink: "${abs}".`);
    if (!existing.isFile()) throw new Error(`Refusing to atomically overwrite non-file path: "${abs}".`);
  }
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmpPath = path.join(path.dirname(abs), `.${path.basename(abs)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    const opts = encoding ? { encoding, flag: "wx" } : { flag: "wx" };
    fs.writeFileSync(tmpPath, content, opts);
    fs.renameSync(tmpPath, abs);
  } catch (err) {
    try {
      fs.rmSync(tmpPath, { force: true });
    } catch (cleanupErr) {
      process.stderr.write(`fs-safe: failed to remove temp file "${tmpPath}": ${cleanupErr.message}\n`);
    }
    throw new Error(`Failed to atomically write "${abs}": ${err.message}`, { cause: err });
  }
  return abs;
}

/**
 * Read and parse a UTF-8 JSON file (stripping optional BOM) with contextual errors.
 */
export function readJsonFile(filePath, label = "JSON") {
  if (typeof filePath !== "string" || !filePath.trim()) {
    throw new TypeError(`readJsonFile requires a non-empty file path for ${label}.`);
  }
  const abs = path.resolve(filePath);
  assertRegularNonSymlinkFile(abs, label, { allowEmpty: false });
  const raw = fs.readFileSync(abs, "utf8").replace(/^\uFEFF/, "");
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new Error(`Failed to parse ${label} JSON at "${abs}": ${err.message}`, { cause: err });
  }
}

/**
 * Write JSON atomically using writeFileAtomic with formatted 2-space indentation.
 */
export function writeJsonAtomic(filePath, data) {
  return writeFileAtomic(filePath, `${JSON.stringify(data, null, 2)}\n`, "utf8");
}

/**
 * Validate that a slug contains only ASCII letters, digits, and internal hyphens.
 */
export function assertSafeSlug(rawSlug, label = "slug") {
  if (typeof rawSlug !== "string") {
    throw new TypeError(`Invalid ${label}: expected non-empty string.`);
  }
  const trimmed = rawSlug.trim();
  if (!trimmed || !SAFE_SLUG_RE.test(trimmed)) {
    throw new TypeError(`Invalid ${label} "${rawSlug}": must match /^[a-z0-9][a-z0-9-]*$/i.`);
  }
  return trimmed;
}

/**
 * Resolve a child path and assert it stays strictly inside baseDir without symlink escapes.
 */
export function resolveSafeChildPath(baseDir, childSegment, label = "path") {
  return assertPathInsideDir(baseDir, childSegment, label, { rejectSymlink: true });
}

/**
 * Symlink-safe cleanup of stale scene-*.html composition files inside compositionsDir.
 * Skips any filename listed in keepFilenames and refuses symlinked directories or entries.
 */
export function removeStaleSceneFiles(
  compositionsDir,
  keepFilenames = [],
  { baseDir = null, sceneFileRe = DEFAULT_SCENE_HTML_RE } = {}
) {
  if (typeof compositionsDir !== "string" || !compositionsDir.trim()) {
    throw new TypeError("removeStaleSceneFiles requires a non-empty compositionsDir path.");
  }
  const absComp = path.resolve(compositionsDir);
  const compStat = lstatIfExists(absComp);
  if (!compStat) return { removed: [], kept: [] };
  if (compStat.isSymbolicLink() || !compStat.isDirectory()) {
    throw new Error(`Refusing unsafe compositions directory (symlink or non-directory): "${absComp}".`);
  }
  if (baseDir !== null && baseDir !== undefined) {
    assertPathInsideDir(baseDir, absComp, "compositions directory", { rejectSymlink: true });
  }

  const keepSet = new Set();
  for (const name of keepFilenames || []) {
    if (typeof name === "string" && name.trim()) {
      keepSet.add(normalizePathForCompare(path.basename(name.trim())));
    }
  }

  const removed = [];
  const kept = [];
  for (const entry of fs.readdirSync(absComp, { withFileTypes: true })) {
    if (!sceneFileRe.test(entry.name)) continue;
    const key = normalizePathForCompare(entry.name);
    if (keepSet.has(key)) {
      kept.push(entry.name);
      continue;
    }
    const fullPath = assertPathInsideDir(absComp, entry.name, "stale scene file", { rejectSymlink: true });
    const st = lstatIfExists(fullPath);
    if (!st || st.isSymbolicLink() || !st.isFile()) continue;
    fs.unlinkSync(fullPath);
    removed.push(entry.name);
  }
  return { removed, kept };
}
