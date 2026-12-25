import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { formatProfileMarkdown } from "./profile-migration.js";
import { isPlainObject } from "./profile-schema.js";
import { isMissingPathError } from "./theme-css-guard.js";

export function readProfileJsonIfExists(filePath, label) {
  let fd = null;
  let stat;
  let raw;
  try {
    fd = fs.openSync(filePath, "r");
    stat = fs.fstatSync(fd);
    raw = fs.readFileSync(fd, "utf8");
  } catch (err) {
    if (isMissingPathError(err)) return null;
    throw new Error(`Failed to read ${label} file "${filePath}": ${err.message}`);
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Preserve primary read/fstat result or error
      }
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Malformed ${label} JSON in "${filePath}": ${err.message}`);
  }
  if (!isPlainObject(parsed)) {
    throw new Error(`Invalid ${label} in "${filePath}": expected a JSON object`);
  }
  return { data: parsed, mtimeMs: stat.mtimeMs };
}

function writeFileAtomic(targetPath, content) {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const nonce = crypto.randomBytes(6).toString("hex");
  const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.${nonce}.tmp`;
  let fd = null;
  try {
    fd = fs.openSync(tmpPath, "w");
    if (Buffer.isBuffer(content)) fs.writeFileSync(fd, content);
    else fs.writeFileSync(fd, content, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    fs.renameSync(tmpPath, targetPath);
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // Preserve original atomic write error
      }
    }
    try {
      fs.unlinkSync(tmpPath);
    } catch (unlinkErr) {
      if (unlinkErr?.code !== "ENOENT") {
        process.stderr.write(
          `[video-creation-toolkit] Failed to remove temp file "${tmpPath}": ${unlinkErr.message}\n`
        );
      }
    }
    throw err;
  }
}

function captureFileSnapshot(filePath) {
  try {
    return { existed: true, content: fs.readFileSync(filePath) };
  } catch (err) {
    if (err?.code === "ENOENT") return { existed: false, content: null };
    throw err;
  }
}

function restoreFileSnapshot(filePath, snapshot) {
  try {
    if (snapshot.existed) {
      writeFileAtomic(filePath, snapshot.content);
    } else {
      fs.unlinkSync(filePath);
    }
  } catch (restoreErr) {
    if (!snapshot.existed && restoreErr?.code === "ENOENT") return;
    process.stderr.write(
      `[video-creation-toolkit] Failed to roll back "${filePath}" after profile persistence error: ${restoreErr.message}\n`
    );
  }
}

export function runWithTransactionalProfileFiles(
  db,
  paths,
  { writeFiles, validatedProfile, persistDb, syncTimestamp = null }
) {
  let profileSnap = null;
  let markdownSnap = null;
  let filesWritten = false;
  let updatedAt = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE;");
  try {
    if (writeFiles) {
      profileSnap = captureFileSnapshot(paths.profilePath);
      markdownSnap = captureFileSnapshot(paths.markdownPath);
    }
    const dbResult = persistDb(updatedAt);
    if (writeFiles) {
      writeFileAtomic(paths.profilePath, JSON.stringify(validatedProfile, null, 2) + "\n");
      filesWritten = true;
      writeFileAtomic(paths.markdownPath, formatProfileMarkdown(validatedProfile));
      const diskMtimeMs = Math.ceil(fs.statSync(paths.profilePath).mtimeMs);
      const syncedIso = new Date(Math.max(Date.parse(updatedAt), diskMtimeMs)).toISOString();
      if (syncedIso !== updatedAt) {
        updatedAt = syncedIso;
        if (typeof syncTimestamp === "function") syncTimestamp(updatedAt, dbResult);
      }
    }
    db.exec("COMMIT;");
    return { ...dbResult, updatedAt };
  } catch (err) {
    try {
      db.exec("ROLLBACK;");
    } catch {
      // Preserve original transaction failure if rollback already occurred
    }
    if (filesWritten) {
      restoreFileSnapshot(paths.profilePath, profileSnap);
      restoreFileSnapshot(paths.markdownPath, markdownSnap);
    }
    throw err;
  }
}
