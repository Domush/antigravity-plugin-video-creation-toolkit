import fs from "node:fs";
import path from "node:path";
import {
  LibraryConflictError,
  captureFileSnapshot,
  ensureDirTracked,
  removeEmptyTrackedDirs,
  restoreFileSnapshot,
  writeFileAtomic
} from "./library-paths.js";
import { resolveSeriesChain } from "./library-schema.js";
import { resolveRealContainedPath } from "./theme-css-guard.js";

const RAW_MEDIA_EXTS = new Set([".mp4", ".mov", ".mkv", ".webm", ".wav", ".mp3", ".m4a", ".flac", ".ogg"]);
const TRANSCRIPT_FILENAMES = new Set(["transcript.json", "captions.json", "subtitles.srt", "subtitles.vtt"]);

/**
 * Roll back SQLite transaction, captured file snapshots, custom rollback hooks, and newly created empty directories.
 */
export function rollbackState({ db, inTx, snapshots = [], createdDirs = [], postRollback = null }, err) {
  const rbErrors = [];
  if (inTx) {
    try { db.exec("ROLLBACK;"); } catch (rbErr) { rbErrors.push(`SQLite rollback: ${rbErr.message}`); }
  }
  for (let i = snapshots.length - 1; i >= 0; i -= 1) {
    restoreFileSnapshot(snapshots[i].filePath, snapshots[i].snapshot, rbErrors);
  }
  if (typeof postRollback === "function") {
    try { postRollback(rbErrors); } catch (rbErr) { rbErrors.push(`rollback hook: ${rbErr.message}`); }
  }
  removeEmptyTrackedDirs(createdDirs, rbErrors);
  if (rbErrors.length > 0) {
    throw new Error(`${err.message} (rollback warnings: ${rbErrors.join("; ")})`, { cause: err });
  }
  throw err;
}

/**
 * Execute directory creation, atomic file writes, and a single SQLite `BEGIN IMMEDIATE` transaction
 * with deterministic rollback of DB state, files, and empty created directories on any failure.
 */
export function runWithFileAndDbTx(db, fileWrites, dbAction, { createdDirs = [], dirsToEnsure = [] } = {}) {
  const snapshots = fileWrites.map(({ filePath }) => ({ filePath, snapshot: captureFileSnapshot(filePath) }));
  let inTx = false;
  try {
    for (const dirPath of dirsToEnsure) {
      ensureDirTracked(dirPath, createdDirs);
    }
    for (const write of fileWrites) {
      const payload = write.content !== undefined ? write.content : JSON.stringify(write.data, null, 2) + "\n";
      writeFileAtomic(write.filePath, payload);
    }
    db.exec("BEGIN IMMEDIATE;");
    inTx = true;
    const result = dbAction();
    db.exec("COMMIT;");
    inTx = false;
    return result;
  } catch (err) {
    rollbackState({ db, inTx, snapshots, createdDirs }, err);
  }
}

/**
 * Ensure no ancestor series in `seriesId`'s inheritance chain is archived when activating or extending.
 */
export function assertParentChainActive(seriesMap, seriesId) {
  const chain = resolveSeriesChain(seriesMap, seriesId);
  for (let i = 0; i < chain.length - 1; i += 1) {
    const ancestor = chain[i];
    if (ancestor.status === "archived") {
      throw new LibraryConflictError(
        `Cannot extend archived series "${ancestor.id}" (unarchive it first)`,
        { code: "PARENT_SERIES_ARCHIVED" }
      );
    }
  }
}

function scanMediaDir(dir, rootDir, sourceVideoId, roleFor, refs) {
  let stat = null;
  try {
    stat = fs.lstatSync(dir);
  } catch (err) {
    if (err?.code === "ENOENT") return;
    throw err;
  }
  if (stat.isSymbolicLink() || !stat.isDirectory()) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink() || !entry.isFile()) continue;
    const lowerName = entry.name.toLowerCase();
    const ext = path.extname(lowerName);
    if (!RAW_MEDIA_EXTS.has(ext) && !TRANSCRIPT_FILENAMES.has(lowerName)) continue;
    const relPath = path.relative(rootDir, path.join(dir, entry.name)).split(path.sep).join("/");
    refs.push({ role: roleFor(lowerName), path: relPath, sourceVideoId });
  }
}

/**
 * Scan top-level video, voiceover, voiceover/segments, and renders directories for read-only media references
 * without following symbolic links.
 */
export function collectReadOnlySourceMediaRefs(sourcePaths, sourceVideoId) {
  const refs = [];
  const voiceoverRole = (n) => (TRANSCRIPT_FILENAMES.has(n) ? "transcript" : "voiceover");
  const segmentsDir = resolveRealContainedPath(
    sourcePaths.voiceoverDir,
    path.join(sourcePaths.voiceoverDir, "segments"),
    { rejectSymlinkTarget: true, label: "voiceover segments directory" }
  );
  const scanDirs = [
    { dir: sourcePaths.videoDir, roleFor: (n) => (TRANSCRIPT_FILENAMES.has(n) ? "transcript" : "media") },
    { dir: sourcePaths.voiceoverDir, roleFor: voiceoverRole },
    { dir: segmentsDir, roleFor: voiceoverRole },
    { dir: sourcePaths.rendersDir, roleFor: () => "render" }
  ];
  for (const { dir, roleFor } of scanDirs) {
    scanMediaDir(dir, sourcePaths.rootDir, sourceVideoId, roleFor, refs);
  }
  return refs;
}
