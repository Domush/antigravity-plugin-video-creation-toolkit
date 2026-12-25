import fs from "node:fs";
import path from "node:path";
import { exportHyperframesBrandTemplate } from "./hyperframes-variables.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { DEFAULT_SERIES_ID, LibraryNotFoundError, validateLibrarySlug } from "./library-paths.js";
import { parseStrictPositiveRuleId, validateRulePatch } from "./store-rules.js";
import { GLOBAL_RULE_ID_OFFSET } from "./store-schema.js";
import { resolveProjectFile, runNodeScriptJson, runPythonScriptJson } from "./media.js";
import { getBundle, listBundles, resolveBundleProfile } from "./presets.js";
import { resolveAxisMerge } from "./profile-schema.js";
import { AUDIENCE_PROFILES } from "./script-linter.js";
import {
  applyAxisSelections,
  applyScopedBrandSet,
  buildClonedAxesPatch,
  buildSparseAxisPatches,
  isPlainObject,
  resolveBrandGet,
  resolveSeriesChainIds,
  validateActiveEngine,
  validateApplyAxes,
  validateBrandScope
} from "./tools-brand-axes.js";
import {
  buildAxisCatalog,
  handleInstallTheme,
  handleThemeCatalog,
  resolveLocalFontFaceCss
} from "./tools-brand-themes.js";
import { resolveJobScopeForRecord } from "./video-context.js";

/**
 * Create 5-axis profile/brand and self-learning rule MCP tool handlers.
 */
export function createBrandTools({
  store,
  readStore = null,
  getCwd,
  getSessionId,
  pythonRunner,
  nodeRunner,
  binaryRunner,
  pythonResolver
}) {
  const roStore = readStore || store;
  return {
    async vct_brand({
      action = "get",
      scope = undefined,
      seriesId = null,
      videoId = null,
      resetAxis = null,
      resetField = null,
      bundle = null,
      name = undefined,
      activeBundle = undefined,
      format = undefined,
      theme = undefined,
      medium = undefined,
      editorial = undefined,
      config: configObj = null,
      referenceVideos = [],
      applyAxes = undefined,
      sourceVideos = [],
      activeEngine = null,
      targetAudience = undefined,
      language = undefined,
      maxDurationSec = undefined,
      source = "all",
      slug = null,
      localFilePath = null,
      fontMode = "download",
      overrides = null,
      allowLowConfidence = false,
      strictDownload = false,
      forceRefresh = false,
      applyToProfile = true,
      query = null,
      outPath = null,
      title = "VCT Composition",
      compositionId = "main",
      durationSec = 10,
      async: asyncMode = false
    } = {}) {
      if (asyncMode !== undefined && asyncMode !== null && typeof asyncMode !== "boolean") {
        throw new TypeError("vct_brand async must be a boolean");
      }
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();

      if (action === "axes_list") {
        return { action, ...buildAxisCatalog({ workspaceDir: cwd }) };
      }

      if (action === "bundle_list") {
        return { action, bundles: listBundles(), audiences: Object.values(AUDIENCE_PROFILES) };
      }

      if (action === "theme_catalog") {
        return await handleThemeCatalog({ workspaceDir: cwd, source, query, forceRefresh });
      }

      if (action === "install_theme") {
        return await handleInstallTheme({
          store,
          cwd,
          sessionId,
          scope: validateBrandScope(scope, { fallback: "workspace" }),
          seriesId,
          videoId,
          source,
          slug,
          localFilePath,
          fontMode,
          overrides,
          allowLowConfidence,
          strictDownload,
          forceRefresh,
          applyToProfile,
          start
        });
      }

      if (action === "get") {
        return resolveBrandGet(roStore, cwd, { scope, seriesId, videoId });
      }

      if (action === "clone_style") {
        if (scope !== undefined && scope !== null && validateBrandScope(scope, { fallback: "workspace" }) !== "workspace") {
          throw new TypeError(`vct_brand action='clone_style' only supports scope="workspace" (received "${String(scope)}")`);
        }
        if (configObj !== null && configObj !== undefined && !isPlainObject(configObj)) {
          throw new TypeError("vct_brand config must be a plain object");
        }
        if (!Array.isArray(referenceVideos) || referenceVideos.length === 0 || referenceVideos.length > 3) {
          throw new TypeError("vct_brand action='clone_style' requires referenceVideos with 1 to 3 paths or URLs");
        }
        const axesToApply = validateApplyAxes(applyAxes);
        const normalizedEngine = validateActiveEngine(activeEngine);
        const cfg = store.getConfig(cwd);
        const probeDir = path.join(path.resolve(cwd), ".vct", "style_probe");

        const urls = [];
        const localPaths = [];
        for (const item of referenceVideos) {
          if (typeof item !== "string" || !item.trim()) {
            throw new TypeError("vct_brand referenceVideos entries must be non-empty strings");
          }
          const trimmed = item.trim();
          if (/^https?:\/\//i.test(trimmed)) urls.push(trimmed);
          else {
            const resolved = resolveProjectFile(cwd, trimmed);
            if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
              throw new Error(`Reference video file not found: ${resolved}`);
            }
            localPaths.push(resolved);
          }
        }

        if (asyncMode === true) {
          return enqueueAsyncToolJob({
            cwd,
            sessionId,
            seriesId,
            videoId,
            tool: "vct_brand",
            engine: "style_probe",
            inputPath: localPaths[0] || urls[0] || referenceVideos[0],
            args: {
              action: "clone_style",
              seriesId,
              videoId,
              config: configObj,
              referenceVideos,
              applyAxes: axesToApply,
              activeEngine: normalizedEngine,
              name,
              activeBundle,
              format,
              theme,
              medium,
              editorial,
              targetAudience,
              language,
              maxDurationSec,
              async: false
            },
            estimatedSec: urls.length > 0 ? 45 : 20,
            store
          });
        }

        if (urls.length > 0) {
          const dlDir = path.join(probeDir, "downloads");
          const pyArgs = ["--mode", "video", "--out-dir", dlDir, "--no-include-contact-sheet", "--urls", ...urls];
          if (cfg.ffmpegPath) pyArgs.push("--ffmpeg-path", cfg.ffmpegPath);
          if (cfg.ffprobePath) pyArgs.push("--ffprobe-path", cfg.ffprobePath);
          const dlResult = await runPythonScriptJson("tools/python/yt_research.py", pyArgs, {
            cwd, config: cfg, pythonRunner, binaryRunner, pythonResolver
          });
          for (const vid of dlResult.videos || []) {
            if (vid?.videoPath) localPaths.push(vid.videoPath);
          }
        }

        if (localPaths.length === 0) {
          throw new Error("No local or downloaded reference videos were available to probe.");
        }

        const probeArgs = [
          ...localPaths.flatMap((v) => ["--video", v]),
          "--out-dir", probeDir,
          ...(cfg.ffmpegPath ? ["--ffmpeg", cfg.ffmpegPath] : []),
          ...(cfg.ffprobePath ? ["--ffprobe", cfg.ffprobePath] : [])
        ];
        const styleProbe = await runNodeScriptJson("tools/node/style_probe.mjs", probeArgs, {
          cwd, config: cfg, nodeRunner, binaryRunner
        });

        const agg = styleProbe.aggregate || {};
        const existing = store.loadProfile(cwd);
        const defaultBundleId = agg.aspectRatio === "9:16" ? "shorts-vertical" : "creator";
        const baseProfile = existing?.profile ? structuredClone(existing.profile) : resolveBundleProfile(defaultBundleId);
        const extractedPatch = buildClonedAxesPatch(styleProbe.extractedAxes, agg);

        for (const axisName of axesToApply) {
          if (extractedPatch[axisName]) {
            baseProfile[axisName] = resolveAxisMerge(baseProfile[axisName], extractedPatch[axisName], axisName);
          }
        }

        const merged = applyAxisSelections(baseProfile, {
          axes: { format, theme, medium, editorial },
          configObj,
          name: name ?? (existing?.profile ? existing.profile.name : "Cloned Reference Style"),
          activeBundle: activeBundle !== undefined ? activeBundle : existing?.profile?.activeBundle ?? null,
          targetAudience,
          language,
          maxDurationSec,
          workspaceDir: cwd
        });
        store.ensureLibraryInitialized(cwd);
        const saved = store.saveProfile(cwd, merged, { sourceVideos: referenceVideos, writeFiles: true });
        if (normalizedEngine) {
          store.upsertProject({ worktree: cwd, activeEngine: normalizedEngine, profilePath: saved.profilePath });
        }

        const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId, videoId });
        store.recordJob({
          sessionId, worktree: cwd, ...jobScope.scopeArgs,
          tool: "vct_brand", engine: "style_probe", status: "ok",
          inputPath: localPaths[0], outputPath: saved.profilePath, durationMs: Date.now() - start,
          metadata: { action: "clone_style", videoCount: localPaths.length, appliedAxes: axesToApply, ...jobScope.metadataExtra }
        });

        return { action, appliedAxes: axesToApply, ...saved, styleProbe };
      }

      if (action === "init" || action === "set") {
        if (configObj !== null && configObj !== undefined && !isPlainObject(configObj)) {
          throw new TypeError("vct_brand config must be a plain object");
        }
        const targetScope = validateBrandScope(scope, { fallback: "workspace" });
        if (action === "init" && targetScope !== "workspace") {
          throw new TypeError(`vct_brand action='init' only supports scope="workspace" (received "${String(scope)}")`);
        }
        if (action === "set" && targetScope !== "workspace") {
          const unsupported = [
            activeEngine !== null && activeEngine !== undefined ? "activeEngine" : null,
            name !== undefined || (configObj && Object.hasOwn(configObj, "name")) ? "name" : null,
            activeBundle !== undefined || (configObj && Object.hasOwn(configObj, "activeBundle")) ? "activeBundle" : null,
            (Array.isArray(sourceVideos) ? sourceVideos.length > 0 : sourceVideos !== undefined && sourceVideos !== null) ? "sourceVideos" : null
          ].filter(Boolean);
          if (unsupported.length > 0) {
            throw new TypeError(`vct_brand action='set' (scope='${targetScope}') does not support workspace-only field(s): ${unsupported.join(", ")}`);
          }
          const patches = buildSparseAxisPatches({
            axes: { format, theme, medium, editorial },
            configObj, targetAudience, language, maxDurationSec, workspaceDir: cwd
          });
          const updated = applyScopedBrandSet({ store, cwd, scope: targetScope, seriesId, videoId, resetAxis, resetField, patches });
          const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId: updated.seriesId, videoId: updated.videoId });
          store.recordJob({
            sessionId, worktree: cwd, ...jobScope.scopeArgs,
            tool: "vct_brand", status: "ok", durationMs: Date.now() - start,
            metadata: { action: "set", scope: targetScope, resetAxis: resetAxis || null, resetField: resetField || null, ...jobScope.metadataExtra }
          });
          return { action, ...updated };
        }
        if ((resetAxis !== undefined && resetAxis !== null) || (resetField !== undefined && resetField !== null)) {
          throw new TypeError('vct_brand resetAxis/resetField only applies to scope="series" or scope="video"');
        }
        const normalizedEngine = validateActiveEngine(activeEngine);
        let baseProfile;
        if (action === "init") {
          const bundleId = bundle || "creator";
          if (!getBundle(bundleId)) {
            throw new Error(`Unknown bundle "${bundleId}". Valid bundles: ${listBundles().map((b) => b.id).join(", ")}`);
          }
          baseProfile = resolveBundleProfile(bundleId);
        } else {
          const hasAnyPatch =
            isPlainObject(configObj) ||
            [format, theme, medium, editorial].some((v) => v !== undefined && v !== null) ||
            activeBundle !== undefined ||
            typeof name === "string" ||
            targetAudience !== undefined ||
            language !== undefined ||
            maxDurationSec !== undefined;
          if (!hasAnyPatch) {
            throw new TypeError(
              "vct_brand action='set' requires at least one axis patch (format, theme, medium, editorial), config, name, activeBundle, targetAudience, language, or maxDurationSec"
            );
          }
          const existing = store.loadProfile(cwd);
          baseProfile = existing?.profile ? structuredClone(existing.profile) : resolveBundleProfile("creator");
        }

        const merged = applyAxisSelections(baseProfile, {
          axes: { format, theme, medium, editorial },
          configObj, name, activeBundle, targetAudience, language, maxDurationSec, workspaceDir: cwd
        });
        store.ensureLibraryInitialized(cwd);
        const saved = store.saveProfile(cwd, merged, { sourceVideos, writeFiles: true });
        if (normalizedEngine) {
          store.upsertProject({ worktree: cwd, activeEngine: normalizedEngine, profilePath: saved.profilePath });
        }

        const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId, videoId });
        store.recordJob({
          sessionId, worktree: cwd, ...jobScope.scopeArgs,
          tool: "vct_brand", engine: normalizedEngine, status: "ok", outputPath: saved.profilePath, durationMs: Date.now() - start,
          ...(Object.keys(jobScope.metadataExtra).length > 0 ? { metadata: jobScope.metadataExtra } : {})
        });
        return { action, scope: "workspace", ...saved };
      }

      if (action === "export_hyperframes") {
        const ptr = roStore.readWorkspacePointer(cwd);
        const existing = roStore.loadProfile(cwd);
        if (!existing?.profile && !isPlainObject(configObj)) {
          throw new Error('No workspace profile configured. Run vct_brand(action: "init") first or pass a config object.');
        }
        const effective = existing?.profile && (ptr || seriesId || videoId)
          ? roStore.resolveEffectiveProfile(cwd, { seriesId, videoId })
          : null;
        const baseProfile = effective?.profile ? structuredClone(effective.profile) : (existing?.profile ? structuredClone(existing.profile) : resolveBundleProfile("creator"));
        const profileForExport = applyAxisSelections(baseProfile, {
          axes: { format, theme, medium, editorial },
          configObj, name, activeBundle, targetAudience, language, maxDurationSec, workspaceDir: cwd
        });
        const fontFaceCss = resolveLocalFontFaceCss(cwd, profileForExport.theme);
        const exported = exportHyperframesBrandTemplate({
          profile: profileForExport, cwd, outPath, title, compositionId, durationSec, fontFaceCss
        });
        if (exported.outPath) {
          const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId, videoId });
          store.recordJob({
            sessionId, worktree: cwd, ...jobScope.scopeArgs,
            tool: "vct_brand", engine: "hyperframes", status: "ok",
            outputPath: exported.outPath, durationMs: Date.now() - start,
            metadata: { action: "export_hyperframes", variableCount: exported.variableCount, ...jobScope.metadataExtra }
          });
        }
        return { action, ...exported };
      }

      throw new Error(
        `Unsupported vct_brand action "${action}". Expected get, init, set, axes_list, bundle_list, theme_catalog, install_theme, clone_style, or export_hyperframes.`
      );
    },

    async vct_learn({
      action = "list",
      scope = undefined,
      seriesId = null,
      category = undefined,
      timestamp = undefined,
      rule = undefined,
      id = null,
      limit = 50
    } = {}) {
      const cwd = getCwd();
      const sessionId = getSessionId();

      if (action === "add") {
        const resolvedScope = scope === undefined || scope === null ? "project" : scope;
        if (resolvedScope !== "project" && resolvedScope !== "series" && resolvedScope !== "global") {
          throw new TypeError(`Invalid scope "${String(resolvedScope)}" for vct_learn add; expected "project", "series", or "global"`);
        }
        let targetSeriesId = null;
        if (resolvedScope !== "global") store.ensureLibraryInitialized(cwd);
        if (resolvedScope === "series") {
          targetSeriesId = validateLibrarySlug(seriesId ?? store.readWorkspacePointer(cwd)?.activeSeriesId ?? DEFAULT_SERIES_ID, "seriesId");
          store.getSeries(cwd, targetSeriesId);
        }
        const resolvedCategory = category === undefined || category === null ? "general" : category;
        const added = store.addLearnedRule({
          scope: resolvedScope, worktree: cwd, seriesId: targetSeriesId, category: resolvedCategory,
          timestampRef: timestamp ?? null, ruleText: rule ?? "", writeFiles: true
        });
        const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId: targetSeriesId, videoId: null });
        store.recordJob({
          sessionId, worktree: cwd, ...jobScope.scopeArgs,
          tool: "vct_learn", status: "ok",
          metadata: { action: "add", id: added.id, scope: resolvedScope, category: added.category, ...jobScope.metadataExtra }
        });
        return { action, scope: resolvedScope, seriesId: targetSeriesId, added };
      }

      if (action === "update") {
        const resolvedScope = scope === undefined || scope === null ? "all" : scope;
        if (resolvedScope !== "all" && resolvedScope !== "project" && resolvedScope !== "series" && resolvedScope !== "global") {
          throw new TypeError(`Invalid scope "${String(resolvedScope)}" for vct_learn update; expected "project", "series", "global", or "all"`);
        }
        const numId = parseStrictPositiveRuleId(id);
        if (numId === null) throw new TypeError("vct_learn update requires a positive integer id");
        validateRulePatch({ category, timestampRef: timestamp, ruleText: rule }, "vct_learn update");
        const targetSeriesId = resolvedScope === "series"
          ? validateLibrarySlug(seriesId ?? store.readWorkspacePointer(cwd)?.activeSeriesId ?? DEFAULT_SERIES_ID, "seriesId")
          : seriesId ? validateLibrarySlug(seriesId, "seriesId") : null;
        const isGlobalId = numId > GLOBAL_RULE_ID_OFFSET;
        const hasVctDir = fs.existsSync(path.join(cwd, ".vct"));
        if (resolvedScope !== "global" && !isGlobalId) store.ensureLibraryInitialized(cwd);
        const updated = store.updateLearnedRule(numId, {
          scope: resolvedScope, worktree: cwd, seriesId: targetSeriesId,
          category, timestampRef: timestamp, ruleText: rule, writeFiles: true
        });
        if (!updated) {
          throw new LibraryNotFoundError(`Learned rule #${numId} not found`, { code: "RULE_NOT_FOUND" });
        }
        if (hasVctDir || updated.scope !== "global") {
          const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId: updated.series_id || targetSeriesId, videoId: null });
          store.recordJob({
            sessionId, worktree: cwd, ...jobScope.scopeArgs,
            tool: "vct_learn", status: "ok",
            metadata: { action: "update", id: updated.id, scope: updated.scope, category: updated.category, ...jobScope.metadataExtra }
          });
        }
        return { action, id: updated.id, scope: updated.scope, seriesId: updated.series_id || null, updated };
      }

      if (action === "remove") {
        const resolvedScope = scope === undefined || scope === null ? "all" : scope;
        if (resolvedScope !== "all" && resolvedScope !== "project" && resolvedScope !== "series" && resolvedScope !== "global") {
          throw new TypeError(`Invalid scope "${String(resolvedScope)}" for vct_learn remove; expected "project", "series", "global", or "all"`);
        }
        const numId = parseStrictPositiveRuleId(id);
        if (numId === null) throw new TypeError("vct_learn remove requires a positive integer id");
        const targetSeriesId = resolvedScope === "series"
          ? validateLibrarySlug(seriesId ?? store.readWorkspacePointer(cwd)?.activeSeriesId ?? DEFAULT_SERIES_ID, "seriesId")
          : seriesId ? validateLibrarySlug(seriesId, "seriesId") : null;
        const isGlobalId = numId > GLOBAL_RULE_ID_OFFSET;
        const hasVctDir = fs.existsSync(path.join(cwd, ".vct"));
        if (resolvedScope !== "global" && !isGlobalId) store.ensureLibraryInitialized(cwd);
        const removed = store.removeLearnedRule(numId, { scope: resolvedScope, worktree: cwd, seriesId: targetSeriesId, writeFiles: true });
        if (removed && (hasVctDir || (resolvedScope !== "global" && !isGlobalId))) {
          const jobScope = resolveJobScopeForRecord(store, cwd, { seriesId: targetSeriesId, videoId: null });
          store.recordJob({
            sessionId, worktree: cwd, ...jobScope.scopeArgs,
            tool: "vct_learn", status: "ok",
            metadata: { action: "remove", id: numId, scope: resolvedScope, ...jobScope.metadataExtra }
          });
        }
        return { action, id: numId, scope: resolvedScope, seriesId: targetSeriesId, removed };
      }

      if (action === "list") {
        const resolvedScope = scope === undefined || scope === null ? "all" : scope;
        if (resolvedScope !== "all" && resolvedScope !== "project" && resolvedScope !== "series" && resolvedScope !== "global") {
          throw new TypeError(`Invalid scope "${String(resolvedScope)}" for vct_learn list; expected "project", "series", "global", or "all"`);
        }
        const pointer = roStore.readWorkspacePointer(cwd);
        const targetSeriesId = resolvedScope === "series"
          ? validateLibrarySlug(seriesId ?? pointer?.activeSeriesId ?? DEFAULT_SERIES_ID, "seriesId")
          : seriesId ? validateLibrarySlug(seriesId, "seriesId") : (resolvedScope === "all" && pointer?.activeSeriesId ? pointer.activeSeriesId : null);
        const seriesChain = targetSeriesId ? resolveSeriesChainIds(roStore, cwd, targetSeriesId) : null;
        const resolvedCategory = category === undefined || category === null || category === "all" ? null : category;
        const rules = roStore.listLearnedRules({
          scope: resolvedScope, worktree: cwd, seriesId: targetSeriesId, seriesChain, category: resolvedCategory, limit
        });
        return { action, scope: resolvedScope, seriesId: targetSeriesId, rules };
      }

      throw new Error(`Unsupported vct_learn action "${action}". Expected add, list, update, or remove.`);
    }
  };
}
