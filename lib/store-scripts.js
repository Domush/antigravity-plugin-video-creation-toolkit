import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { renderScriptMarkdown } from "./script.js";
import { normalizeWorktree } from "./store-schema.js";

/**
 * Retrieve a persisted project script from SQLite or fallback .vct/script.json.
 */
export function getProjectScriptRecord(db, worktree) {
  const key = normalizeWorktree(worktree);
  const row = db.prepare("SELECT * FROM project_scripts WHERE project_id = ?").get(key);
  if (row) {
    return {
      source: "sqlite",
      script: JSON.parse(row.script_json),
      updatedAt: row.updated_at
    };
  }

  const diskPath = path.join(path.resolve(worktree), ".vct", "script.json");
  if (fs.existsSync(diskPath)) {
    const parsed = readJsonObjectStrict(diskPath, "script");
    return {
      source: "workspace-file",
      script: parsed,
      updatedAt: fs.statSync(diskPath).mtime.toISOString()
    };
  }

  return null;
}

/**
 * Persist a project script to SQLite project_scripts and optional .vct/script.json + .vct/SCRIPT.md.
 */
export function setProjectScriptRecord(db, worktree, scriptDoc, { writeFiles = true, ensureProject } = {}) {
  if (!scriptDoc || typeof scriptDoc !== "object" || Array.isArray(scriptDoc)) {
    throw new TypeError("scriptDoc must be a non-null object");
  }
  if (typeof ensureProject !== "function") {
    throw new TypeError("setProjectScriptRecord requires an ensureProject callback");
  }

  const key = normalizeWorktree(worktree);
  const now = new Date().toISOString();

  // Parent projects row must exist before inserting into project_scripts due to ON DELETE CASCADE FK.
  ensureProject(worktree);

  db.prepare(
    `INSERT INTO project_scripts(project_id, script_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET
       script_json = excluded.script_json,
       updated_at = excluded.updated_at`
  ).run(key, JSON.stringify(scriptDoc, null, 2), now);

  let scriptPath = null;
  let scriptMarkdownPath = null;
  if (writeFiles) {
    const vctDir = path.join(path.resolve(worktree), ".vct");
    fs.mkdirSync(vctDir, { recursive: true });
    scriptPath = path.join(vctDir, "script.json");
    scriptMarkdownPath = path.join(vctDir, "SCRIPT.md");
    fs.writeFileSync(scriptPath, JSON.stringify(scriptDoc, null, 2) + "\n", "utf8");
    fs.writeFileSync(scriptMarkdownPath, renderScriptMarkdown(scriptDoc), "utf8");
  }

  return {
    script: scriptDoc,
    scriptPath,
    scriptMarkdownPath,
    updatedAt: now
  };
}
