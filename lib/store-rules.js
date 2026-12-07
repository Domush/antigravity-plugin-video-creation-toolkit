import fs from "node:fs";
import path from "node:path";
import { renderLearnedRulesMarkdown } from "./brand-templates.js";
import { GLOBAL_RULE_ID_OFFSET, normalizeWorktree } from "./store-schema.js";

function writeProjectRulesMarkdown(worktree, db) {
  const vctDir = path.join(path.resolve(worktree), ".vct");
  fs.mkdirSync(vctDir, { recursive: true });
  const key = normalizeWorktree(worktree);
  const rules = db
    .prepare("SELECT * FROM learned_rules WHERE scope = 'project' AND worktree = ? ORDER BY id DESC LIMIT 200")
    .all(key);
  fs.writeFileSync(
    path.join(vctDir, "LEARNED_RULES.md"),
    renderLearnedRulesMarkdown(rules, "Project Learned Editing Rules"),
    "utf8"
  );
}

/**
 * Add a project-scoped or global-scoped learned rule, routing global rules to VctGlobalStore when available.
 */
export function addLearnedRuleRecord({
  db,
  globalStore = null,
  scope = "project",
  worktree,
  category = "general",
  timestampRef = null,
  ruleText,
  writeFiles = true
}) {
  if (typeof ruleText !== "string" || ruleText.trim().length === 0) {
    throw new TypeError("addLearnedRule requires a non-empty ruleText string");
  }
  if (scope !== "project" && scope !== "global") {
    throw new TypeError(`Invalid scope "${String(scope)}" for addLearnedRule; expected "project" or "global"`);
  }
  if (scope === "global" && globalStore) {
    return globalStore.addGlobalRule({ category, timestampRef, ruleText });
  }

  const key = scope === "global" ? "*" : normalizeWorktree(worktree);
  const cleanCat = typeof category === "string" && category.trim() ? category.trim().toLowerCase() : "general";
  const cleanTs = typeof timestampRef === "string" && timestampRef.trim() ? timestampRef.trim() : null;
  const now = new Date().toISOString();

  const info = db
    .prepare(
      `INSERT INTO learned_rules(scope, worktree, category, timestamp_ref, rule_text, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(scope, key, cleanCat, cleanTs, ruleText.trim(), now);

  if (writeFiles && scope === "project") {
    writeProjectRulesMarkdown(worktree, db);
  }

  return db.prepare("SELECT * FROM learned_rules WHERE id = ?").get(Number(info.lastInsertRowid));
}

/**
 * List project-scoped, global-scoped, or combined learned rules.
 */
export function listLearnedRuleRecords({
  db,
  globalStore = null,
  scope = "all",
  worktree,
  category = null,
  limit = 50
}) {
  if (scope !== "all" && scope !== "project" && scope !== "global") {
    throw new TypeError(`Invalid scope "${String(scope)}" for listLearnedRules; expected "project", "global", or "all"`);
  }
  const key = normalizeWorktree(worktree);
  const maxRows = Math.max(1, Math.min(500, Number.isFinite(limit) ? limit : 50));
  const cleanCat = category && typeof category === "string" && category.trim() ? category.trim().toLowerCase() : null;

  if (scope === "global") {
    if (globalStore) {
      return globalStore.listGlobalRules({ category: cleanCat, limit: maxRows });
    }
    const params = cleanCat ? [cleanCat, maxRows] : [maxRows];
    return db
      .prepare(`SELECT * FROM learned_rules WHERE scope = 'global'${cleanCat ? " AND category = ?" : ""} ORDER BY id DESC LIMIT ?`)
      .all(...params);
  }

  const projParams = [key];
  let projSql = "SELECT * FROM learned_rules WHERE scope = 'project' AND worktree = ?";
  if (cleanCat) {
    projSql += " AND category = ?";
    projParams.push(cleanCat);
  }
  projSql += " ORDER BY id DESC LIMIT ?";
  projParams.push(maxRows);
  const projectRows = db.prepare(projSql).all(...projParams);

  if (scope === "project") {
    return projectRows;
  }

  const globalRows = globalStore
    ? globalStore.listGlobalRules({ category: cleanCat, limit: maxRows })
    : db
        .prepare(
          `SELECT * FROM learned_rules WHERE scope = 'global'${cleanCat ? " AND category = ?" : ""} ORDER BY id DESC LIMIT ?`
        )
        .all(...(cleanCat ? [cleanCat, maxRows] : [maxRows]));

  return [...projectRows, ...globalRows]
    .sort((a, b) => {
      const cmp = String(b.created_at || "").localeCompare(String(a.created_at || ""));
      return cmp !== 0 ? cmp : (b.id || 0) - (a.id || 0);
    })
    .slice(0, maxRows);
}

/**
 * Remove a learned rule by ID from project DB and/or global DB.
 */
export function removeLearnedRuleRecord({
  db,
  globalStore = null,
  id,
  scope = "all",
  worktree,
  writeFiles = true
}) {
  const numId = Number(id);
  if (!Number.isSafeInteger(numId) || numId <= 0) {
    throw new TypeError("removeLearnedRule requires a positive integer id");
  }
  const resolvedScope = scope === undefined || scope === null ? "all" : scope;
  if (resolvedScope !== "all" && resolvedScope !== "project" && resolvedScope !== "global") {
    throw new TypeError(
      `Invalid scope "${String(resolvedScope)}" for removeLearnedRule; expected "project", "global", or "all"`
    );
  }

  const key = normalizeWorktree(worktree);
  if (resolvedScope === "project" || resolvedScope === "all") {
    const info = db
      .prepare("DELETE FROM learned_rules WHERE id = ? AND scope = 'project' AND worktree = ?")
      .run(numId, key);
    if ((info.changes || 0) > 0) {
      if (writeFiles && fs.existsSync(path.join(path.resolve(worktree), ".vct"))) {
        writeProjectRulesMarkdown(worktree, db);
      }
      return true;
    }
    if (resolvedScope === "project") return false;
  }

  if (globalStore) {
    if (numId <= GLOBAL_RULE_ID_OFFSET) {
      return false;
    }
    return globalStore.removeGlobalRule(numId);
  }
  const gInfo = db.prepare("DELETE FROM learned_rules WHERE id = ? AND scope = 'global'").run(numId);
  return (gInfo.changes || 0) > 0;
}
