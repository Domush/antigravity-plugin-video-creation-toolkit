/**
 * Sibling Studio action handlers for YouTube metadata drafting and learned-rule auditing.
 * Keeps `lib/studio-actions.js` untouched while exposing clean composable handlers.
 */
import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { resolveContainedProjectFile } from "./media.js";
import { auditLearnedRules } from "./rules-audit.js";
import { MediaSecurityError } from "./studio-media.js";
import { resolveToolVideoContext } from "./video-context.js";
import { draftYoutubeMetadata } from "./youtube-publish.js";

const VALID_AUDIT_SCOPES = new Set(["all", "global", "project", "series"]);

const readOptionalJsonContained = (root, filePath, label) =>
  filePath && fs.existsSync(filePath)
    ? readJsonObjectStrict(resolveContainedProjectFile(root, filePath, { label }), label)
    : null;

function collectRulesForAudit({ workspaceRoot, store, globalStore, scope, seriesId, seriesChain }) {
  if (scope === "global") return globalStore?.listGlobalRules?.({ limit: 500 }) ?? [];
  if (store?.listLearnedRules) {
    return store.listLearnedRules({ scope, worktree: workspaceRoot, seriesId, seriesChain, limit: 500 });
  }
  return scope === "all" ? (globalStore?.listGlobalRules?.({ limit: 500 }) ?? []) : [];
}

/**
 * Draft YouTube metadata (title, description, chapters, tags) for the active or specified Studio video.
 */
export function handlePublishDraftAction({
  workspaceRoot,
  store = null,
  seriesId = null,
  videoId = null,
  publishingProfile = null
} = {}) {
  if (typeof workspaceRoot !== "string" || !workspaceRoot.trim()) {
    throw new MediaSecurityError("A valid workspaceRoot is required to draft publishing metadata", 400);
  }
  const absRoot = path.resolve(workspaceRoot);
  const ctx = resolveToolVideoContext(store, absRoot, { seriesId, videoId, initialize: false });
  const script = readOptionalJsonContained(
    absRoot,
    ctx.paths?.videoDir ? path.join(ctx.paths.videoDir, "script.json") : null,
    "Studio publish draft script.json"
  );
  const voiceoverManifest = readOptionalJsonContained(
    absRoot,
    ctx.paths?.voiceoverDir ? path.join(ctx.paths.voiceoverDir, "manifest.json") : null,
    "Studio publish draft manifest.json"
  );
  return {
    ok: true,
    seriesId: ctx.seriesId,
    videoId: ctx.videoId,
    ...draftYoutubeMetadata({ script, voiceoverManifest, video: ctx.video, publishingProfile })
  };
}

/**
 * Audit learned rules across global, project, or series scopes using `auditLearnedRules`
 * (or an injected `auditFn(rules, options)` when provided).
 */
export function handleRulesAuditAction({
  workspaceRoot = null,
  store = null,
  globalStore = null,
  scope = "all",
  seriesId = null,
  seriesChain = null,
  auditFn = null,
  nearDuplicateThreshold = undefined
} = {}) {
  const cleanScope = scope === null || scope === undefined || String(scope).trim() === ""
    ? "all"
    : String(scope).trim().toLowerCase();
  if (!VALID_AUDIT_SCOPES.has(cleanScope)) {
    throw new MediaSecurityError(
      `Invalid rule audit scope "${scope}". Expected one of: all, global, project, series.`,
      400
    );
  }
  if ((cleanScope === "project" || cleanScope === "series") && !store) {
    throw new MediaSecurityError("An initialized workspace store is required to audit project or series rules", 400);
  }
  if (auditFn !== null && auditFn !== undefined && typeof auditFn !== "function") {
    throw new MediaSecurityError("auditFn must be a function when provided", 400);
  }

  const rules = collectRulesForAudit({ workspaceRoot, store, globalStore, scope: cleanScope, seriesId, seriesChain });
  const options = nearDuplicateThreshold !== undefined ? { nearDuplicateThreshold } : undefined;
  const report = auditFn
    ? auditFn(rules, options)
    : options
      ? auditLearnedRules(rules, options)
      : auditLearnedRules(rules);
  return { ok: true, scope: cleanScope, ...report };
}
