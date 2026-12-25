import fs from "node:fs";
import path from "node:path";
import {
  LEARNED_RULES_FILENAME,
  LibraryNotFoundError,
  resolveSeriesPaths,
  validateLibrarySlug,
  writeFileAtomic
} from "./library-paths.js";
import { resolveSeriesChain } from "./library-schema.js";
import { getSeriesMap, getSeriesRow } from "./store-library.js";
import { GLOBAL_RULE_ID_OFFSET, normalizeWorktree } from "./store-schema.js";
import { resolveRealContainedPath } from "./theme-css-guard.js";

function lstatIfExists(targetPath) {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    if (err?.code === "ENOENT") return null;
    throw err;
  }
}

function resolveSafeProjectRulesPath(worktree) {
  const rootDir = path.resolve(worktree);
  const safeVctDir = resolveRealContainedPath(rootDir, path.join(rootDir, ".vct"), {
    rejectSymlinkTarget: true,
    label: ".vct directory"
  });
  return resolveRealContainedPath(safeVctDir, path.join(safeVctDir, LEARNED_RULES_FILENAME), {
    rejectSymlinkTarget: true,
    label: "project LEARNED_RULES.md"
  });
}

function validateCategory(category, fnName) {
  if (category === undefined || category === null) {
    return "general";
  }
  if (typeof category !== "string" || !category.trim()) {
    throw new TypeError(`${fnName} category must be a non-empty string when provided`);
  }
  return category.trim().toLowerCase();
}

function validateOptionalCategoryFilter(category, fnName) {
  if (category === undefined || category === null) {
    return null;
  }
  if (typeof category !== "string") {
    throw new TypeError(`${fnName} category must be a string or null`);
  }
  return category.trim() ? category.trim().toLowerCase() : null;
}

function validateTimestampRef(timestampRef, fnName) {
  if (timestampRef === undefined || timestampRef === null) {
    return null;
  }
  if (typeof timestampRef !== "string") {
    throw new TypeError(`${fnName} timestampRef must be a string or null`);
  }
  return timestampRef.trim() ? timestampRef.trim() : null;
}

const CANONICAL_POSITIVE_INT_RE = /^[1-9]\d*$/;

/** Parse a positive safe integer or canonical positive base-10 integer string. */
export function parseStrictPositiveRuleId(rawId) {
  if (typeof rawId === "number") {
    return Number.isSafeInteger(rawId) && rawId > 0 ? rawId : null;
  }
  if (typeof rawId === "string" && CANONICAL_POSITIVE_INT_RE.test(rawId)) {
    const num = Number(rawId);
    return Number.isSafeInteger(num) && num > 0 ? num : null;
  }
  return null;
}

function validatePositiveRuleId(id, fnName) {
  const numId = parseStrictPositiveRuleId(id);
  if (numId === null) {
    throw new TypeError(`${fnName} requires a positive integer id`);
  }
  return numId;
}

/** Validate and normalize a partial learned rule update payload. */
export function validateRulePatch({ category = undefined, timestampRef = undefined, ruleText = undefined }, fnName) {
  const patch = {};
  const sets = [];
  const params = [];
  if (ruleText !== undefined) {
    if (typeof ruleText !== "string" || ruleText.trim().length === 0) {
      throw new TypeError(`${fnName} ruleText must be a non-empty string when provided`);
    }
    patch.ruleText = ruleText.trim();
    sets.push("rule_text = ?");
    params.push(patch.ruleText);
  }
  if (category !== undefined) {
    if (typeof category !== "string" || !category.trim()) {
      throw new TypeError(`${fnName} category must be a non-empty string when provided`);
    }
    patch.category = category.trim().toLowerCase();
    sets.push("category = ?");
    params.push(patch.category);
  }
  if (timestampRef !== undefined) {
    if (timestampRef !== null && typeof timestampRef !== "string") {
      throw new TypeError(`${fnName} timestampRef must be a string or null`);
    }
    patch.timestampRef = typeof timestampRef === "string" && timestampRef.trim() ? timestampRef.trim() : null;
    sets.push("timestamp_ref = ?");
    params.push(patch.timestampRef);
  }
  if (sets.length === 0) {
    throw new TypeError(`${fnName} requires at least one field to update (ruleText, category, or timestampRef)`);
  }
  return { patch, sets, params };
}

function validateLimit(limit, fnName) {
  if (limit === undefined || limit === null) {
    return 50;
  }
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 500) {
    throw new TypeError(`${fnName} limit must be an integer between 1 and 500`);
  }
  return limit;
}

/**
 * Render learned editing rules to a Markdown document.
 */
export function renderLearnedRulesMarkdown(rules, title) {
  const lines = [`# ${title}`, ""];
  if (rules.length === 0) {
    lines.push("_No learned editing rules recorded yet._");
  } else {
    for (const r of rules) {
      const ts = r.timestamp_ref ? ` (${r.timestamp_ref})` : "";
      const date = String(r.created_at || "").slice(0, 10);
      lines.push(`- **[${date}] [${r.category}]${ts}** — ${r.rule_text}`);
    }
  }
  return lines.join("\n") + "\n";
}

function writeProjectRulesMarkdown(worktree, db) {
  const safeRulesPath = resolveSafeProjectRulesPath(worktree);
  const key = normalizeWorktree(worktree);
  const rules = db
    .prepare("SELECT * FROM learned_rules WHERE scope = 'project' AND worktree = ? ORDER BY id DESC LIMIT 200")
    .all(key);
  writeFileAtomic(safeRulesPath, renderLearnedRulesMarkdown(rules, "Project Learned Editing Rules"));
}

function writeSeriesRulesMarkdown(worktree, db, seriesId) {
  const key = normalizeWorktree(worktree);
  const sp = resolveSeriesPaths(worktree, seriesId);
  if (!getSeriesRow(db, worktree, sp.seriesId) && !fs.existsSync(sp.seriesJsonPath)) {
    throw new LibraryNotFoundError(`Series "${sp.seriesId}" not found`, { code: "SERIES_NOT_FOUND" });
  }
  const rules = db
    .prepare("SELECT * FROM learned_rules WHERE scope = 'series' AND worktree = ? AND series_id = ? ORDER BY id DESC LIMIT 200")
    .all(key, sp.seriesId);
  writeFileAtomic(
    sp.learnedRulesPath,
    renderLearnedRulesMarkdown(rules, `Series Learned Editing Rules (${sp.seriesId})`)
  );
}

function resolveOrderedSeriesIds(db, worktree, { seriesId = null, seriesChain = null } = {}) {
  if (Array.isArray(seriesChain) && seriesChain.length > 0) {
    return seriesChain.map((item) => {
      const raw = typeof item === "string" ? item : item?.id;
      return validateLibrarySlug(raw, "seriesId");
    });
  }
  if (seriesId === null || seriesId === undefined) {
    return [];
  }
  const validId = validateLibrarySlug(seriesId, "seriesId");
  const map = getSeriesMap(db, worktree);
  if (map.has(validId)) {
    return resolveSeriesChain(map, validId).map((s) => s.id);
  }
  return [validId];
}

function queryGlobalRules(db, globalStore, cleanCat, maxRows) {
  if (globalStore) {
    return globalStore.listGlobalRules({ category: cleanCat, limit: maxRows });
  }
  const params = cleanCat ? [cleanCat, maxRows] : [maxRows];
  return db
    .prepare(`SELECT * FROM learned_rules WHERE scope = 'global'${cleanCat ? " AND category = ?" : ""} ORDER BY id DESC LIMIT ?`)
    .all(...params);
}

function querySeriesRulesOrdered(db, key, orderedIds, cleanCat, maxRows) {
  if (orderedIds.length === 0) return [];
  const collected = [];
  for (const sid of orderedIds) {
    const params = [key, sid];
    let sql = "SELECT * FROM learned_rules WHERE scope = 'series' AND worktree = ? AND series_id = ?";
    if (cleanCat) {
      sql += " AND category = ?";
      params.push(cleanCat);
    }
    sql += " ORDER BY id DESC LIMIT ?";
    params.push(maxRows);
    collected.push(db.prepare(sql).all(...params));
  }
  return collected;
}

function mergeLayersWithPrecedenceLimit(layers, maxRows) {
  let remaining = maxRows;
  const kept = new Array(layers.length);
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    const layer = layers[i];
    if (remaining <= 0 || layer.length === 0) {
      kept[i] = [];
      continue;
    }
    const slice = layer.slice(0, remaining);
    kept[i] = slice;
    remaining -= slice.length;
  }
  return kept.flat();
}

/**
 * Add a global-, workspace-, or series-scoped learned rule, routing global rules to VctGlobalStore when available.
 */
export function addLearnedRuleRecord({
  db,
  globalStore = null,
  scope = "project",
  worktree,
  seriesId = null,
  category = "general",
  timestampRef = null,
  ruleText,
  writeFiles = true
}) {
  if (typeof ruleText !== "string" || ruleText.trim().length === 0) {
    throw new TypeError("addLearnedRule requires a non-empty ruleText string");
  }
  if (scope !== "project" && scope !== "global" && scope !== "series") {
    throw new TypeError(`Invalid scope "${String(scope)}" for addLearnedRule; expected "project", "series", or "global"`);
  }
  const cleanCat = validateCategory(category, "addLearnedRule");
  const cleanTs = validateTimestampRef(timestampRef, "addLearnedRule");

  if (scope === "global" && globalStore) {
    return globalStore.addGlobalRule({ category: cleanCat, timestampRef: cleanTs, ruleText });
  }

  let cleanSeriesId = null;
  if (scope === "series") {
    cleanSeriesId = validateLibrarySlug(seriesId, "seriesId");
    const sp = resolveSeriesPaths(worktree, cleanSeriesId);
    if (!getSeriesRow(db, worktree, cleanSeriesId) && !fs.existsSync(sp.seriesJsonPath)) {
      throw new LibraryNotFoundError(`Series "${cleanSeriesId}" not found`, { code: "SERIES_NOT_FOUND" });
    }
  } else if (scope === "project" && writeFiles) {
    resolveSafeProjectRulesPath(worktree);
  }

  const key = scope === "global" ? "*" : normalizeWorktree(worktree);
  const now = new Date().toISOString();

  const info = db
    .prepare(
      `INSERT INTO learned_rules(scope, worktree, series_id, category, timestamp_ref, rule_text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .run(scope, key, cleanSeriesId, cleanCat, cleanTs, ruleText.trim(), now);

  if (writeFiles) {
    if (scope === "project") writeProjectRulesMarkdown(worktree, db);
    if (scope === "series") writeSeriesRulesMarkdown(worktree, db, cleanSeriesId);
  }

  return db.prepare("SELECT * FROM learned_rules WHERE id = ?").get(Number(info.lastInsertRowid));
}

/**
 * List learned rules merged in precedence order: Global -> Workspace -> Parent Series -> Series.
 */
export function listLearnedRuleRecords({
  db,
  globalStore = null,
  scope = "all",
  worktree,
  seriesId = null,
  seriesChain = null,
  category = null,
  limit = 50
}) {
  if (scope !== "all" && scope !== "project" && scope !== "series" && scope !== "global") {
    throw new TypeError(
      `Invalid scope "${String(scope)}" for listLearnedRules; expected "project", "series", "global", or "all"`
    );
  }
  const key = normalizeWorktree(worktree);
  const maxRows = validateLimit(limit, "listLearnedRules");
  const cleanCat = validateOptionalCategoryFilter(category, "listLearnedRules");

  if (scope === "global") {
    return queryGlobalRules(db, globalStore, cleanCat, maxRows);
  }

  if (scope === "series") {
    const orderedIds = resolveOrderedSeriesIds(db, worktree, { seriesId, seriesChain });
    if (orderedIds.length === 0) {
      throw new TypeError("listLearnedRules with scope \"series\" requires seriesId or seriesChain");
    }
    return mergeLayersWithPrecedenceLimit(querySeriesRulesOrdered(db, key, orderedIds, cleanCat, maxRows), maxRows);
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

  const globalRows = queryGlobalRules(db, globalStore, cleanCat, maxRows);
  const orderedIds = resolveOrderedSeriesIds(db, worktree, { seriesId, seriesChain });
  const seriesLayers = querySeriesRulesOrdered(db, key, orderedIds, cleanCat, maxRows);

  return mergeLayersWithPrecedenceLimit([globalRows, projectRows, ...seriesLayers], maxRows);
}

/**
 * Update a learned rule in-place by ID in project DB (project/series scope) or global DB.
 */
export function updateLearnedRuleRecord({
  db,
  globalStore = null,
  id,
  scope = "all",
  worktree,
  seriesId = null,
  category = undefined,
  timestampRef = undefined,
  ruleText = undefined,
  writeFiles = true
}) {
  const numId = validatePositiveRuleId(id, "updateLearnedRule");
  const resolvedScope = scope === undefined || scope === null ? "all" : scope;
  if (resolvedScope !== "all" && resolvedScope !== "project" && resolvedScope !== "series" && resolvedScope !== "global") {
    throw new TypeError(
      `Invalid scope "${String(resolvedScope)}" for updateLearnedRule; expected "project", "series", "global", or "all"`
    );
  }
  const { patch, sets, params } = validateRulePatch({ category, timestampRef, ruleText }, "updateLearnedRule");
  const key = normalizeWorktree(worktree);
  const now = new Date().toISOString();
  const sqlSet = `${sets.join(", ")}, updated_at = ?`;

  if (resolvedScope === "series" || resolvedScope === "all") {
    const cleanSeriesId = resolvedScope === "series"
      ? validateLibrarySlug(seriesId, "seriesId")
      : seriesId ? validateLibrarySlug(seriesId, "seriesId") : null;
    const existing = cleanSeriesId
      ? db.prepare("SELECT id, series_id FROM learned_rules WHERE id = ? AND scope = 'series' AND worktree = ? AND series_id = ?").get(numId, key, cleanSeriesId)
      : db.prepare("SELECT id, series_id FROM learned_rules WHERE id = ? AND scope = 'series' AND worktree = ?").get(numId, key);
    if (existing) {
      const sp = writeFiles && existing.series_id ? resolveSeriesPaths(worktree, existing.series_id) : null;
      db.prepare(`UPDATE learned_rules SET ${sqlSet} WHERE id = ?`).run(...params, now, existing.id);
      if (sp) {
        const seriesExists = Boolean(getSeriesRow(db, worktree, sp.seriesId) || fs.existsSync(sp.seriesJsonPath));
        if (seriesExists && lstatIfExists(sp.seriesDir)) writeSeriesRulesMarkdown(worktree, db, existing.series_id);
      }
      return db.prepare("SELECT * FROM learned_rules WHERE id = ?").get(existing.id);
    }
    if (resolvedScope === "series") return null;
  }

  if (resolvedScope === "project" || resolvedScope === "all") {
    const existing = db
      .prepare("SELECT id FROM learned_rules WHERE id = ? AND scope = 'project' AND worktree = ?")
      .get(numId, key);
    if (existing) {
      const vctDir = path.join(path.resolve(worktree), ".vct");
      if (writeFiles && lstatIfExists(vctDir)) resolveSafeProjectRulesPath(worktree);
      db.prepare(`UPDATE learned_rules SET ${sqlSet} WHERE id = ?`).run(...params, now, existing.id);
      if (writeFiles && lstatIfExists(vctDir)) writeProjectRulesMarkdown(worktree, db);
      return db.prepare("SELECT * FROM learned_rules WHERE id = ?").get(existing.id);
    }
    if (resolvedScope === "project") return null;
  }

  if (globalStore) {
    if (numId <= GLOBAL_RULE_ID_OFFSET) return null;
    return globalStore.updateGlobalRule(numId, patch);
  }
  const gInfo = db
    .prepare(`UPDATE learned_rules SET ${sqlSet} WHERE id = ? AND scope = 'global'`)
    .run(...params, now, numId);
  if ((gInfo.changes || 0) === 0) return null;
  return db.prepare("SELECT * FROM learned_rules WHERE id = ?").get(numId);
}

/**
 * Remove a learned rule by ID from project DB (project/series scope) and/or global DB.
 */
export function removeLearnedRuleRecord({
  db,
  globalStore = null,
  id,
  scope = "all",
  worktree,
  seriesId = null,
  writeFiles = true
}) {
  const numId = validatePositiveRuleId(id, "removeLearnedRule");
  const resolvedScope = scope === undefined || scope === null ? "all" : scope;
  if (resolvedScope !== "all" && resolvedScope !== "project" && resolvedScope !== "series" && resolvedScope !== "global") {
    throw new TypeError(
      `Invalid scope "${String(resolvedScope)}" for removeLearnedRule; expected "project", "series", "global", or "all"`
    );
  }

  const key = normalizeWorktree(worktree);
  if (resolvedScope === "series" || resolvedScope === "all") {
    const cleanSeriesId = resolvedScope === "series" ? validateLibrarySlug(seriesId, "seriesId") : seriesId ? validateLibrarySlug(seriesId, "seriesId") : null;
    const existing = cleanSeriesId
      ? db.prepare("SELECT id, series_id FROM learned_rules WHERE id = ? AND scope = 'series' AND worktree = ? AND series_id = ?").get(numId, key, cleanSeriesId)
      : db.prepare("SELECT id, series_id FROM learned_rules WHERE id = ? AND scope = 'series' AND worktree = ?").get(numId, key);
    if (existing) {
      if (writeFiles && existing.series_id) {
        const sp = resolveSeriesPaths(worktree, existing.series_id);
        const seriesExists = Boolean(getSeriesRow(db, worktree, sp.seriesId) || fs.existsSync(sp.seriesJsonPath));
        db.prepare("DELETE FROM learned_rules WHERE id = ?").run(existing.id);
        if (seriesExists && lstatIfExists(sp.seriesDir)) {
          writeSeriesRulesMarkdown(worktree, db, existing.series_id);
        }
      } else {
        db.prepare("DELETE FROM learned_rules WHERE id = ?").run(existing.id);
      }
      return true;
    }
    if (resolvedScope === "series") return false;
  }

  if (resolvedScope === "project" || resolvedScope === "all") {
    const existing = db
      .prepare("SELECT id FROM learned_rules WHERE id = ? AND scope = 'project' AND worktree = ?")
      .get(numId, key);
    if (existing) {
      const vctDir = path.join(path.resolve(worktree), ".vct");
      if (writeFiles && lstatIfExists(vctDir)) resolveSafeProjectRulesPath(worktree);
      db.prepare("DELETE FROM learned_rules WHERE id = ?").run(existing.id);
      if (writeFiles && lstatIfExists(vctDir)) writeProjectRulesMarkdown(worktree, db);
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
