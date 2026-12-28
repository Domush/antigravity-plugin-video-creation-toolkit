import fs from "node:fs";
import path from "node:path";
import { DEFAULT_SERIES_ID, LibraryNotFoundError, validateLibrarySlug } from "./library-paths.js";
import { auditLearnedRules, planRuleDedup } from "./rules-audit.js";
import { parseStrictPositiveRuleId, validateRulePatch } from "./store-rules.js";
import { GLOBAL_RULE_ID_OFFSET } from "./store-schema.js";
import { resolveSeriesChainIds } from "./tools-brand-axes.js";
import { resolveJobScopeForRecord } from "./video-context.js";

const VALID_RULE_SCOPES = Object.freeze(["project", "series", "global", "all"]);
const AUDIT_DEFAULT_LIMIT = 500;
const MAX_RULE_LIMIT = 500;
const SINGLE_SCOPE_MD_LIMIT = 200;

function resolveLearnLimit(limit, defaultLimit, actionName) {
  if (limit === undefined || limit === null) return defaultLimit;
  if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_RULE_LIMIT) {
    throw new TypeError(`vct_brand ${actionName} limit must be an integer between 1 and ${MAX_RULE_LIMIT}`);
  }
  return limit;
}

function buildTruncationMeta(rules, resolvedScope, effectiveLimit) {
  const scopeCap = resolvedScope === "project" || resolvedScope === "series"
    ? Math.min(effectiveLimit, SINGLE_SCOPE_MD_LIMIT)
    : effectiveLimit;
  if (rules.length < scopeCap) return { truncated: false };
  return {
    truncated: true,
    truncatedWarning:
      `Returned ${rules.length} rule(s), reaching the ${scopeCap}-rule cap for scope "${resolvedScope}"; older rules may be omitted.`
  };
}

function assertValidScope(scope, fallback, actionName) {
  const resolved = scope === undefined || scope === null ? fallback : scope;
  const allowed = actionName === "add" ? ["project", "series", "global"] : VALID_RULE_SCOPES;
  if (!allowed.includes(resolved)) {
    const formatted = allowed.length === 1
      ? `"${allowed[0]}"`
      : `${allowed.slice(0, -1).map((s) => `"${s}"`).join(", ")}, or "${allowed[allowed.length - 1]}"`;
    throw new TypeError(`Invalid scope "${String(resolved)}" for vct_brand ${actionName}; expected ${formatted}`);
  }
  return resolved;
}

function resolveTargetSeriesId(resolvedScope, seriesId, activeSeriesId) {
  if (resolvedScope === "series") {
    return validateLibrarySlug(seriesId ?? activeSeriesId ?? DEFAULT_SERIES_ID, "seriesId");
  }
  if (seriesId) return validateLibrarySlug(seriesId, "seriesId");
  return resolvedScope === "all" && activeSeriesId ? activeSeriesId : null;
}

/**
 * Create the internal learned-rules CRUD, non-destructive audit,
 * and explicitly confirmed deduplication handler backing `vct_brand` (`rule_*` actions).
 */
export function createLearnTools({ store, readStore = null, getCwd, getSessionId }) {
  const roStore = readStore || store;
  return {
    async runRuleAction({
      action = "list",
      scope = undefined,
      seriesId = null,
      category = undefined,
      timestamp = undefined,
      rule = undefined,
      id = null,
      limit = undefined,
      removeIds = undefined,
      confirm = undefined,
      nearDuplicateThreshold = undefined
    } = {}) {
      const cwd = getCwd();
      const sessionId = getSessionId();

      if (action === "add") {
        const resolvedScope = assertValidScope(scope, "project", "rule_add");
        let targetSeriesId = null;
        if (resolvedScope !== "global") store.ensureLibraryInitialized(cwd);
        if (resolvedScope === "series") {
          targetSeriesId = validateLibrarySlug(
            seriesId ?? store.readWorkspacePointer(cwd)?.activeSeriesId ?? DEFAULT_SERIES_ID,
            "seriesId"
          );
          store.getSeries(cwd, targetSeriesId);
        }
        const resolvedCategory = category === undefined || category === null ? "general" : category;
        const added = store.addLearnedRule({
          scope: resolvedScope,
          worktree: cwd,
          seriesId: targetSeriesId,
          category: resolvedCategory,
          timestampRef: timestamp ?? null,
          ruleText: rule ?? "",
          writeFiles: true
        });
        const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId: targetSeriesId, videoId: null });
        store.recordJob({
          sessionId,
          worktree: cwd,
          ...jobScope.scopeArgs,
          tool: "vct_brand",
          status: "ok",
          metadata: { action: "rule_add", id: added.id, scope: resolvedScope, category: added.category, ...jobScope.metadataExtra }
        });
        return { action: "rule_add", scope: resolvedScope, seriesId: targetSeriesId, added };
      }

      if (action === "update") {
        const resolvedScope = assertValidScope(scope, "all", "rule_update");
        const numId = parseStrictPositiveRuleId(id);
        if (numId === null) throw new TypeError("vct_brand rule_update requires a positive integer id");
        validateRulePatch({ category, timestampRef: timestamp, ruleText: rule }, "vct_brand rule_update");
        const targetSeriesId = resolvedScope === "series"
          ? validateLibrarySlug(seriesId ?? store.readWorkspacePointer(cwd)?.activeSeriesId ?? DEFAULT_SERIES_ID, "seriesId")
          : seriesId ? validateLibrarySlug(seriesId, "seriesId") : null;
        const isGlobalId = numId > GLOBAL_RULE_ID_OFFSET;
        const hasVctDir = fs.existsSync(path.join(cwd, ".vct"));
        if (resolvedScope !== "global" && !isGlobalId) store.ensureLibraryInitialized(cwd);
        const updated = store.updateLearnedRule(numId, {
          scope: resolvedScope,
          worktree: cwd,
          seriesId: targetSeriesId,
          category,
          timestampRef: timestamp,
          ruleText: rule,
          writeFiles: true
        });
        if (!updated) {
          throw new LibraryNotFoundError(`Learned rule #${numId} not found`, { code: "RULE_NOT_FOUND" });
        }
        if (hasVctDir || updated.scope !== "global") {
          const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId: updated.series_id || targetSeriesId, videoId: null });
          store.recordJob({
            sessionId,
            worktree: cwd,
            ...jobScope.scopeArgs,
            tool: "vct_brand",
            status: "ok",
            metadata: { action: "rule_update", id: updated.id, scope: updated.scope, category: updated.category, ...jobScope.metadataExtra }
          });
        }
        return { action: "rule_update", id: updated.id, scope: updated.scope, seriesId: updated.series_id || null, updated };
      }

      if (action === "remove") {
        const resolvedScope = assertValidScope(scope, "all", "rule_remove");
        const numId = parseStrictPositiveRuleId(id);
        if (numId === null) throw new TypeError("vct_brand rule_remove requires a positive integer id");
        const targetSeriesId = resolvedScope === "series"
          ? validateLibrarySlug(seriesId ?? store.readWorkspacePointer(cwd)?.activeSeriesId ?? DEFAULT_SERIES_ID, "seriesId")
          : seriesId ? validateLibrarySlug(seriesId, "seriesId") : null;
        const isGlobalId = numId > GLOBAL_RULE_ID_OFFSET;
        const hasVctDir = fs.existsSync(path.join(cwd, ".vct"));
        if (resolvedScope !== "global" && !isGlobalId) store.ensureLibraryInitialized(cwd);
        const removed = store.removeLearnedRule(numId, {
          scope: resolvedScope,
          worktree: cwd,
          seriesId: targetSeriesId,
          writeFiles: true
        });
        if (removed && (hasVctDir || (resolvedScope !== "global" && !isGlobalId))) {
          const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId: targetSeriesId, videoId: null });
          store.recordJob({
            sessionId,
            worktree: cwd,
            ...jobScope.scopeArgs,
            tool: "vct_brand",
            status: "ok",
            metadata: { action: "rule_remove", id: numId, scope: resolvedScope, ...jobScope.metadataExtra }
          });
        }
        return { action: "rule_remove", id: numId, scope: resolvedScope, seriesId: targetSeriesId, removed };
      }

      if (action === "list") {
        const resolvedScope = assertValidScope(scope, "all", "rule_list");
        const pointer = roStore.readWorkspacePointer(cwd);
        const targetSeriesId = resolveTargetSeriesId(resolvedScope, seriesId, pointer?.activeSeriesId);
        const seriesChain = targetSeriesId ? resolveSeriesChainIds(roStore, cwd, targetSeriesId) : null;
        const resolvedCategory = category === undefined || category === null || category === "all" ? null : category;
        const effectiveLimit = resolveLearnLimit(limit, 50, "rule_list");
        const rules = roStore.listLearnedRules({
          scope: resolvedScope,
          worktree: cwd,
          seriesId: targetSeriesId,
          seriesChain,
          category: resolvedCategory,
          limit: effectiveLimit
        });
        return { action: "rule_list", scope: resolvedScope, seriesId: targetSeriesId, rules };
      }

      if (action === "audit") {
        const resolvedScope = assertValidScope(scope, "all", "rule_audit");
        const pointer = roStore.readWorkspacePointer(cwd);
        const targetSeriesId = resolveTargetSeriesId(resolvedScope, seriesId, pointer?.activeSeriesId);
        const seriesChain = targetSeriesId ? resolveSeriesChainIds(roStore, cwd, targetSeriesId) : null;
        const resolvedCategory = category === undefined || category === null || category === "all" ? null : category;
        const effectiveLimit = resolveLearnLimit(limit, AUDIT_DEFAULT_LIMIT, "rule_audit");
        const rules = roStore.listLearnedRules({
          scope: resolvedScope,
          worktree: cwd,
          seriesId: targetSeriesId,
          seriesChain,
          category: resolvedCategory,
          limit: effectiveLimit
        });
        const truncation = buildTruncationMeta(rules, resolvedScope, effectiveLimit);
        const auditOpts = nearDuplicateThreshold !== undefined && nearDuplicateThreshold !== null
          ? { nearDuplicateThreshold }
          : {};
        const report = auditLearnedRules(rules, auditOpts);
        return { action: "rule_audit", scope: resolvedScope, seriesId: targetSeriesId, ...report, ...truncation };
      }

      if (action === "dedup") {
        if (confirm !== true) {
          throw new TypeError("vct_brand rule_dedup requires confirm: true to remove duplicate rules");
        }
        const resolvedScope = assertValidScope(scope, "all", "rule_dedup");
        const pointer = store.readWorkspacePointer(cwd);
        const targetSeriesId = resolveTargetSeriesId(resolvedScope, seriesId, pointer?.activeSeriesId);
        const seriesChain = targetSeriesId ? resolveSeriesChainIds(store, cwd, targetSeriesId) : null;
        const resolvedCategory = category === undefined || category === null || category === "all" ? null : category;
        const effectiveLimit = resolveLearnLimit(limit, AUDIT_DEFAULT_LIMIT, "rule_dedup");
        const hasVctDir = fs.existsSync(path.join(cwd, ".vct"));
        const allGlobal = Array.isArray(removeIds) && removeIds.length > 0 && removeIds.every(
          (item) => typeof item === "number" && item > GLOBAL_RULE_ID_OFFSET
        );
        if (resolvedScope !== "global" && !allGlobal) store.ensureLibraryInitialized(cwd);
        const rules = store.listLearnedRules({
          scope: resolvedScope,
          worktree: cwd,
          seriesId: targetSeriesId,
          seriesChain,
          category: resolvedCategory,
          limit: effectiveLimit
        });
        const truncation = buildTruncationMeta(rules, resolvedScope, effectiveLimit);
        const plan = planRuleDedup(rules, removeIds);
        const removedIds = [];
        for (const ruleId of plan.removeIds) {
          const removed = store.removeLearnedRule(ruleId, {
            scope: resolvedScope,
            worktree: cwd,
            seriesId: targetSeriesId,
            writeFiles: true
          });
          if (removed) removedIds.push(ruleId);
        }
        if (removedIds.length > 0 && (hasVctDir || (resolvedScope !== "global" && !allGlobal))) {
          const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId: targetSeriesId, videoId: null });
          store.recordJob({
            sessionId,
            worktree: cwd,
            ...jobScope.scopeArgs,
            tool: "vct_brand",
            status: "ok",
            metadata: { action: "rule_dedup", removedCount: removedIds.length, scope: resolvedScope, ...jobScope.metadataExtra }
          });
        }
        return {
          action: "rule_dedup",
          scope: resolvedScope,
          seriesId: targetSeriesId,
          removedIds,
          retainedCount: rules.length - removedIds.length,
          ...truncation
        };
      }

      throw new TypeError(`Unsupported vct_brand rule action "${action}". Expected rule_add, rule_list, rule_update, rule_remove, rule_audit, or rule_dedup.`);
    }
  };
}
