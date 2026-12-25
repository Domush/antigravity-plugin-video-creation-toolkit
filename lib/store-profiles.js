import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import {
  LEGACY_BRAND_FILENAME,
  PROFILE_FILENAME,
  PROFILE_SCHEMA_VERSION,
  formatProfileMarkdown,
  migrateV1ToV2,
  validateProfile
} from "./profile-schema.js";
import { normalizeWorktree } from "./store-schema.js";

function readProfileJsonIfExists(filePath, label) {
  let fd = null;
  let stat;
  let raw;
  try {
    fd = fs.openSync(filePath, "r");
    stat = fs.fstatSync(fd);
    raw = fs.readFileSync(fd, "utf8");
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw new Error(`Failed to read ${label} file "${filePath}": ${err.message}`);
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Malformed ${label} JSON in "${filePath}": ${err.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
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
    fs.writeFileSync(fd, content, "utf8");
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
      if (fs.existsSync(tmpPath)) {
        fs.unlinkSync(tmpPath);
      }
    } catch {
      // Preserve original atomic write error
    }
    throw err;
  }
}

function captureFileSnapshot(filePath) {
  if (!fs.existsSync(filePath)) {
    return { existed: false, content: null };
  }
  return { existed: true, content: fs.readFileSync(filePath) };
}

function restoreFileSnapshot(filePath, snapshot) {
  try {
    if (snapshot.existed) {
      writeFileAtomic(filePath, snapshot.content);
    } else if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  } catch (restoreErr) {
    process.stderr.write(
      `[video-creation-toolkit] Failed to roll back "${filePath}" after profile persistence error: ${restoreErr.message}\n`
    );
  }
}

function runWithTransactionalProfileFiles(db, paths, { writeFiles, validatedProfile, persistDb }) {
  const profileSnap = writeFiles ? captureFileSnapshot(paths.profilePath) : null;
  const markdownSnap = writeFiles ? captureFileSnapshot(paths.markdownPath) : null;
  let filesWritten = false;
  let updatedAt = new Date().toISOString();

  db.exec("BEGIN IMMEDIATE;");
  try {
    const dbResult = persistDb(updatedAt);
    if (writeFiles) {
      writeFileAtomic(paths.profilePath, JSON.stringify(validatedProfile, null, 2) + "\n");
      filesWritten = true;
      writeFileAtomic(paths.markdownPath, formatProfileMarkdown(validatedProfile));
      const diskMtimeMs = Math.ceil(fs.statSync(paths.profilePath).mtimeMs);
      const syncedIso = new Date(Math.max(Date.parse(updatedAt), diskMtimeMs)).toISOString();
      if (syncedIso !== updatedAt) {
        updatedAt = syncedIso;
        db.prepare("UPDATE profiles SET updated_at = ? WHERE worktree = ?").run(updatedAt, dbResult.key);
        db.prepare("UPDATE projects SET updated_at = ? WHERE worktree = ?").run(updatedAt, dbResult.key);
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

function extractActiveBundle(profile) {
  if (typeof profile?.activeBundle === "string" && profile.activeBundle.trim().length > 0) {
    return profile.activeBundle.trim();
  }
  return null;
}

function parseSourceVideosJson(rawJson, worktree) {
  if (rawJson === null || rawJson === undefined || rawJson === "") {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    throw new Error(`Corrupt source_videos_json in profiles table for "${worktree}": ${err.message}`);
  }
  if (!Array.isArray(parsed) || parsed.some((item) => typeof item !== "string")) {
    throw new Error(`Invalid source_videos_json in profiles table for "${worktree}": expected array of strings`);
  }
  return parsed;
}

function upsertProfileRow(db, key, validatedProfile, sourceVideos, updatedAt) {
  const activeBundle = extractActiveBundle(validatedProfile);
  db.prepare(
    `INSERT INTO profiles(worktree, schema_version, active_bundle, profile_json, source_videos_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(worktree) DO UPDATE SET
       schema_version = excluded.schema_version,
       active_bundle = excluded.active_bundle,
       profile_json = excluded.profile_json,
       source_videos_json = excluded.source_videos_json,
       updated_at = excluded.updated_at`
  ).run(
    key,
    PROFILE_SCHEMA_VERSION,
    activeBundle,
    JSON.stringify(validatedProfile, null, 2),
    JSON.stringify(sourceVideos),
    updatedAt
  );
  return activeBundle;
}

function parseStoredProfileRow(row, worktree) {
  let parsed;
  try {
    parsed = JSON.parse(row.profile_json);
  } catch (err) {
    throw new Error(`Corrupt profile_json in profiles table for "${worktree}": ${err.message}`);
  }
  const validated = validateProfile(parsed, `sqlite profile (${worktree})`);
  return {
    validated,
    sourceVideos: parseSourceVideosJson(row.source_videos_json, worktree)
  };
}

function applyProjectLink(db, worktree, key, profilePath, updatedAt, ensureProject) {
  if (typeof ensureProject === "function") {
    ensureProject(worktree, profilePath);
  } else if (profilePath !== undefined) {
    db.prepare("UPDATE projects SET profile_path = ?, updated_at = ? WHERE worktree = ?").run(
      profilePath,
      updatedAt,
      key
    );
  }
}

/**
 * Resolve workspace `.vct/` profile file paths (v2 profile, legacy v1 backup, and BRAND.md).
 */
export function resolveProfilePaths(worktree) {
  const resolvedRoot = path.resolve(String(worktree || process.cwd()));
  const vctDir = path.join(resolvedRoot, ".vct");
  return {
    vctDir,
    profilePath: path.join(vctDir, PROFILE_FILENAME),
    legacyBrandPath: path.join(vctDir, LEGACY_BRAND_FILENAME),
    markdownPath: path.join(vctDir, "BRAND.md")
  };
}

/**
 * Perform non-destructive one-way v1 -> v2 profile migration when `.vct/profile.json` is absent
 * and `.vct/brand-design-system.json` exists. Keeps SQLite and disk consistent inside one transaction
 * and leaves the legacy v1 file untouched on disk.
 */
export function migrateLegacyProfileIfNeeded(db, worktree, { ensureProject = null } = {}) {
  const key = normalizeWorktree(worktree);
  const paths = resolveProfilePaths(worktree);

  if (fs.existsSync(paths.profilePath)) {
    return { migrated: false, profilePath: paths.profilePath, markdownPath: paths.markdownPath };
  }
  if (!fs.existsSync(paths.legacyBrandPath)) {
    return { migrated: false, profilePath: paths.profilePath, markdownPath: paths.markdownPath };
  }

  const existingRow = db.prepare("SELECT * FROM profiles WHERE worktree = ?").get(key) || null;
  let validated;
  let sourceVideos;
  let source;

  if (existingRow && existingRow.schema_version === PROFILE_SCHEMA_VERSION) {
    const parsed = parseStoredProfileRow(existingRow, key);
    validated = parsed.validated;
    sourceVideos = parsed.sourceVideos;
    source = "sqlite-materialized";
  } else {
    const v1Object = readJsonObjectStrict(paths.legacyBrandPath, "legacy brand design system");
    validated = validateProfile(migrateV1ToV2(v1Object), paths.legacyBrandPath);
    sourceVideos = existingRow ? parseSourceVideosJson(existingRow.source_videos_json, key) : [];
    source = "migrated-v1";
  }

  const txResult = runWithTransactionalProfileFiles(db, paths, {
    writeFiles: true,
    validatedProfile: validated,
    persistDb: (nowIso) => {
      const activeBundle = upsertProfileRow(db, key, validated, sourceVideos, nowIso);
      applyProjectLink(db, worktree, key, paths.profilePath, nowIso, ensureProject);
      return { key, activeBundle };
    }
  });

  return {
    migrated: true,
    source,
    profile: validated,
    profilePath: paths.profilePath,
    legacyBrandPath: paths.legacyBrandPath,
    markdownPath: paths.markdownPath,
    activeBundle: txResult.activeBundle,
    schemaVersion: validated.schemaVersion,
    sourceVideos,
    updatedAt: txResult.updatedAt
  };
}

/**
 * Load a validated v2 profile from SQLite / `.vct/profile.json`, triggering one-way v1 -> v2
 * migration when `.vct/profile.json` does not exist and legacy `.vct/brand-design-system.json` does.
 */
export function loadProfileRecord(db, worktree, { ensureProject = null } = {}) {
  const key = normalizeWorktree(worktree);
  const paths = resolveProfilePaths(worktree);

  if (!fs.existsSync(paths.profilePath) && fs.existsSync(paths.legacyBrandPath)) {
    const mig = migrateLegacyProfileIfNeeded(db, worktree, { ensureProject });
    if (mig.migrated) {
      return {
        source: mig.source,
        profile: mig.profile,
        profilePath: mig.profilePath,
        markdownPath: mig.markdownPath,
        legacyBrandPath: mig.legacyBrandPath,
        activeBundle: mig.activeBundle,
        schemaVersion: mig.schemaVersion,
        sourceVideos: mig.sourceVideos,
        updatedAt: mig.updatedAt
      };
    }
    // Fall through cleanly if another process materialized profile.json between checks.
  }

  const diskEntry = readProfileJsonIfExists(paths.profilePath, "profile");
  const row = db.prepare("SELECT * FROM profiles WHERE worktree = ?").get(key) || null;
  if (row && diskEntry) {
    // Validate existing SQLite row before comparing/updating so corrupt DB state is never silently masked.
    const stored = parseStoredProfileRow(row, key);
    const diskProfile = validateProfile(diskEntry.data, paths.profilePath);
    const dbMs = Number.isFinite(Date.parse(row.updated_at)) ? Date.parse(row.updated_at) : 0;

    if (diskEntry.mtimeMs > dbMs) {
      const diskUpdatedIso = new Date(diskEntry.mtimeMs).toISOString();
      const activeBundle = upsertProfileRow(db, key, diskProfile, stored.sourceVideos, diskUpdatedIso);
      return {
        source: "workspace-file",
        profile: diskProfile,
        profilePath: paths.profilePath,
        markdownPath: paths.markdownPath,
        activeBundle,
        schemaVersion: diskProfile.schemaVersion,
        sourceVideos: stored.sourceVideos,
        updatedAt: diskUpdatedIso
      };
    }
    return {
      source: "sqlite",
      profile: stored.validated,
      profilePath: paths.profilePath,
      markdownPath: paths.markdownPath,
      activeBundle: row.active_bundle ?? extractActiveBundle(stored.validated),
      schemaVersion: stored.validated.schemaVersion,
      sourceVideos: stored.sourceVideos,
      updatedAt: row.updated_at
    };
  }

  if (row) {
    const { validated, sourceVideos } = parseStoredProfileRow(row, key);
    return {
      source: "sqlite",
      profile: validated,
      profilePath: null,
      markdownPath: null,
      activeBundle: row.active_bundle ?? extractActiveBundle(validated),
      schemaVersion: validated.schemaVersion,
      sourceVideos,
      updatedAt: row.updated_at
    };
  }

  if (diskEntry) {
    const diskProfile = validateProfile(diskEntry.data, paths.profilePath);
    return {
      source: "workspace-file",
      profile: diskProfile,
      profilePath: paths.profilePath,
      markdownPath: paths.markdownPath,
      activeBundle: extractActiveBundle(diskProfile),
      schemaVersion: diskProfile.schemaVersion,
      sourceVideos: [],
      updatedAt: new Date(diskEntry.mtimeMs).toISOString()
    };
  }

  return null;
}

/**
 * Side-effect-free profile peek for hooks and stats. Never writes files or mutates SQLite.
 */
export function peekProfileRecord(db, worktree) {
  const key = normalizeWorktree(worktree);
  const paths = resolveProfilePaths(worktree);
  const diskEntry = readProfileJsonIfExists(paths.profilePath, "profile");
  if (diskEntry) {
    const validated = validateProfile(diskEntry.data, paths.profilePath);
    return {
      source: "workspace-file",
      profile: validated,
      profilePath: paths.profilePath,
      markdownPath: paths.markdownPath,
      activeBundle: extractActiveBundle(validated),
      schemaVersion: validated.schemaVersion,
      sourceVideos: [],
      needsMigration: false,
      updatedAt: new Date(diskEntry.mtimeMs).toISOString()
    };
  }

  const row = db.prepare("SELECT * FROM profiles WHERE worktree = ?").get(key) || null;
  if (row) {
    const { validated, sourceVideos } = parseStoredProfileRow(row, key);
    return {
      source: "sqlite",
      profile: validated,
      profilePath: null,
      markdownPath: null,
      activeBundle: row.active_bundle ?? extractActiveBundle(validated),
      schemaVersion: validated.schemaVersion,
      sourceVideos,
      needsMigration: fs.existsSync(paths.legacyBrandPath),
      updatedAt: row.updated_at
    };
  }

  if (fs.existsSync(paths.legacyBrandPath)) {
    return {
      source: "legacy-v1-pending-migration",
      profile: null,
      profilePath: null,
      legacyBrandPath: paths.legacyBrandPath,
      markdownPath: null,
      activeBundle: null,
      schemaVersion: null,
      sourceVideos: [],
      needsMigration: true,
      updatedAt: fs.statSync(paths.legacyBrandPath).mtime.toISOString()
    };
  }
  return null;
}

/**
 * Validate and persist a v2 profile to SQLite `profiles` and optionally atomic `.vct/profile.json` + `.vct/BRAND.md`.
 * Keeps SQLite and disk writes synchronized inside a single SQLite transaction with rollback on failure.
 */
export function saveProfileRecord(db, worktree, profile, { sourceVideos = [], writeFiles = true, ensureProject } = {}) {
  const validated = validateProfile(profile, "profile");
  if (!Array.isArray(sourceVideos) || sourceVideos.some((item) => typeof item !== "string")) {
    throw new TypeError("sourceVideos must be an array of strings");
  }
  if (typeof ensureProject !== "function") {
    throw new TypeError("saveProfileRecord requires an ensureProject callback");
  }

  const key = normalizeWorktree(worktree);
  const paths = resolveProfilePaths(worktree);
  const nextProfilePath = writeFiles ? paths.profilePath : undefined;

  const txResult = runWithTransactionalProfileFiles(db, paths, {
    writeFiles,
    validatedProfile: validated,
    persistDb: (nowIso) => {
      const activeBundle = upsertProfileRow(db, key, validated, sourceVideos, nowIso);
      applyProjectLink(db, worktree, key, nextProfilePath, nowIso, ensureProject);
      return { key, activeBundle };
    }
  });

  return {
    profile: validated,
    profilePath: writeFiles ? paths.profilePath : null,
    markdownPath: writeFiles ? paths.markdownPath : null,
    activeBundle: txResult.activeBundle,
    schemaVersion: validated.schemaVersion,
    sourceVideos,
    updatedAt: txResult.updatedAt
  };
}

/**
 * Side-effect-free profile loader for read-only store views. Never writes to disk or opens SQLite.
 */
export function loadReadOnlyProfile(worktree) {
  const paths = resolveProfilePaths(worktree);
  const diskEntry = readProfileJsonIfExists(paths.profilePath, "profile");
  if (diskEntry) {
    const validated = validateProfile(diskEntry.data, paths.profilePath);
    return {
      source: "workspace-file",
      profile: validated,
      profilePath: paths.profilePath,
      markdownPath: paths.markdownPath,
      activeBundle: extractActiveBundle(validated),
      schemaVersion: validated.schemaVersion,
      sourceVideos: [],
      needsMigration: false,
      updatedAt: new Date(diskEntry.mtimeMs).toISOString()
    };
  }
  if (fs.existsSync(paths.legacyBrandPath)) {
    const v1Object = readJsonObjectStrict(paths.legacyBrandPath, "legacy brand design system");
    const stat = fs.statSync(paths.legacyBrandPath);
    const validated = validateProfile(migrateV1ToV2(v1Object), paths.legacyBrandPath);
    return {
      source: "legacy-v1-preview",
      profile: validated,
      profilePath: null,
      legacyBrandPath: paths.legacyBrandPath,
      markdownPath: null,
      activeBundle: extractActiveBundle(validated),
      schemaVersion: validated.schemaVersion,
      sourceVideos: [],
      needsMigration: true,
      updatedAt: stat.mtime.toISOString()
    };
  }
  return null;
}
