import fs from "node:fs";
import path from "node:path";
import { validateLibrarySlug } from "./library-paths.js";
import { parseStrictPositiveRuleId } from "./store-rules.js";
import { GLOBAL_RULE_ID_OFFSET } from "./store-schema.js";
import { MediaSecurityError } from "./studio-media.js";

const VALID_RULE_QUERY_SCOPES = new Set(["all", "global", "project", "series"]);

function normalizeRuleDto(row) {
  return {
    id: row.id,
    scope: row.scope,
    seriesId: row.series_id || null,
    category: row.category,
    timestampRef: row.timestamp_ref || null,
    ruleText: row.rule_text,
    createdAt: row.created_at,
    updatedAt: row.updated_at || null
  };
}

function parsePositiveRuleId(rawId) {
  const numId = parseStrictPositiveRuleId(rawId);
  if (numId === null) {
    throw new MediaSecurityError("Rule id must be a positive integer", 400);
  }
  return numId;
}

function parseOptionalRuleScope(rawScope) {
  if (rawScope === undefined || rawScope === null || String(rawScope).trim() === "") {
    return "all";
  }
  const clean = String(rawScope).trim().toLowerCase();
  if (!VALID_RULE_QUERY_SCOPES.has(clean)) {
    throw new MediaSecurityError(`Invalid rule scope "${rawScope}". Expected one of: all, global, project, series.`, 400);
  }
  return clean;
}

function parseOptionalSeriesId(rawSeriesId) {
  if (rawSeriesId === undefined || rawSeriesId === null) return null;
  const trimmed = String(rawSeriesId).trim();
  return trimmed ? validateLibrarySlug(trimmed, "seriesId") : null;
}

function parseRulePatch({ category = undefined, timestampRef = undefined, ruleText = undefined }) {
  const patch = {};
  let hasField = false;

  if (ruleText !== undefined) {
    if (typeof ruleText !== "string" || ruleText.trim().length === 0) {
      throw new MediaSecurityError("ruleText must be a non-empty string", 400);
    }
    patch.ruleText = ruleText.trim();
    hasField = true;
  }
  if (category !== undefined) {
    if (typeof category !== "string" || category.trim().length === 0) {
      throw new MediaSecurityError("category must be a non-empty string", 400);
    }
    patch.category = category.trim().toLowerCase();
    hasField = true;
  }
  if (timestampRef !== undefined) {
    if (timestampRef !== null && typeof timestampRef !== "string") {
      throw new MediaSecurityError("timestampRef must be a string or null", 400);
    }
    patch.timestampRef = typeof timestampRef === "string" && timestampRef.trim() ? timestampRef.trim() : null;
    hasField = true;
  }
  if (!hasField) {
    throw new MediaSecurityError("At least one field (ruleText, category, or timestampRef) is required", 400);
  }
  return patch;
}

/**
 * Update a learned rule in-place across workspace (project/series) or global SQLite stores.
 */
export function updateLearnedRuleAction({
  workspaceRoot,
  store = null,
  globalStore = null,
  id,
  scope,
  seriesId,
  category,
  timestampRef,
  ruleText
}) {
  const numId = parsePositiveRuleId(id);
  const resolvedScope = parseOptionalRuleScope(scope);
  const cleanSeriesId = parseOptionalSeriesId(seriesId);
  const patch = parseRulePatch({ category, timestampRef, ruleText });

  let updated = null;
  if (resolvedScope === "global" && globalStore) {
    updated = globalStore.updateGlobalRule(numId, patch);
  } else if (store) {
    updated = store.updateLearnedRule(numId, {
      scope: resolvedScope,
      worktree: workspaceRoot,
      seriesId: cleanSeriesId,
      ...patch,
      writeFiles: true
    });
  } else if (globalStore && (resolvedScope === "global" || resolvedScope === "all")) {
    updated = globalStore.updateGlobalRule(numId, patch);
  } else if (resolvedScope === "project" || resolvedScope === "series") {
    throw new MediaSecurityError("No initialized project workspace is open for workspace or series rules", 400);
  } else {
    throw new MediaSecurityError("Learned rules store is unavailable", 500);
  }

  if (!updated) {
    throw new MediaSecurityError(`Learned rule #${numId} not found`, 404);
  }
  return { ok: true, rule: normalizeRuleDto(updated) };
}

/**
 * Remove a learned rule by ID across workspace (project/series) or global SQLite stores.
 */
export function removeLearnedRuleAction({
  workspaceRoot,
  store = null,
  globalStore = null,
  id,
  scope,
  seriesId
}) {
  const numId = parsePositiveRuleId(id);
  const resolvedScope = parseOptionalRuleScope(scope);
  const cleanSeriesId = parseOptionalSeriesId(seriesId);

  let removed = false;
  if (resolvedScope === "global" && globalStore) {
    removed = globalStore.removeGlobalRule(numId);
  } else if (store) {
    removed = store.removeLearnedRule(numId, {
      scope: resolvedScope,
      worktree: workspaceRoot,
      seriesId: cleanSeriesId,
      writeFiles: true
    });
  } else if (globalStore && (resolvedScope === "global" || resolvedScope === "all")) {
    removed = globalStore.removeGlobalRule(numId);
  } else if (resolvedScope === "project" || resolvedScope === "series") {
    throw new MediaSecurityError("No initialized project workspace is open for workspace or series rules", 400);
  } else {
    throw new MediaSecurityError("Learned rules store is unavailable", 500);
  }

  if (!removed) {
    throw new MediaSecurityError(`Learned rule #${numId} not found`, 404);
  }
  return { ok: true, id: numId, removed: true };
}

/**
 * Build bound Studio action handlers for editing and deleting learned rules.
 */
export function createRuleActionHandlers({ resolveWorkspace, getStoreForWorkspace, getGlobalStore = null }) {
  const resolveStores = (workspaceRoot, params) => {
    const gs = typeof getGlobalStore === "function" ? getGlobalStore() : null;
    const rawScope = typeof params.scope === "string" ? params.scope.trim().toLowerCase() : "";
    const numId = parseStrictPositiveRuleId(params.id);
    const isGlobalOnly = rawScope === "global" || ((rawScope === "" || rawScope === "all") && numId !== null && numId > GLOBAL_RULE_ID_OFFSET);
    if (isGlobalOnly && gs) {
      return { store: null, globalStore: gs };
    }
    const hasVctDir = Boolean(workspaceRoot && fs.existsSync(path.join(workspaceRoot, ".vct")));
    const store = hasVctDir && typeof getStoreForWorkspace === "function" ? getStoreForWorkspace(workspaceRoot) : null;
    return { store, globalStore: gs };
  };

  return {
    postUpdateLearnedRule: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      const { store, globalStore } = resolveStores(workspaceRoot, params);
      return updateLearnedRuleAction({
        workspaceRoot,
        store,
        globalStore,
        id: params.id,
        scope: params.scope,
        seriesId: params.seriesId,
        category: params.category,
        timestampRef: params.timestampRef,
        ruleText: params.ruleText
      });
    },
    postDeleteLearnedRule: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      const { store, globalStore } = resolveStores(workspaceRoot, params);
      return removeLearnedRuleAction({
        workspaceRoot,
        store,
        globalStore,
        id: params.id,
        scope: params.scope,
        seriesId: params.seriesId
      });
    }
  };
}
