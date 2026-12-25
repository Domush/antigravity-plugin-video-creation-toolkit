import fs from "node:fs";
import path from "node:path";
import { exportHyperframesBrandTemplate } from "./hyperframes-variables.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { resolveProjectFile, runNodeScriptJson, runPythonScriptJson } from "./media.js";
import { getBundle, listBundles, resolveBundleProfile } from "./presets.js";
import { resolveAxisMerge } from "./profile-schema.js";
import { AUDIENCE_PROFILES } from "./script-linter.js";
import {
  applyAxisSelections,
  buildClonedAxesPatch,
  isPlainObject,
  validateActiveEngine,
  validateApplyAxes
} from "./tools-brand-axes.js";
import {
  buildAxisCatalog,
  handleInstallTheme,
  handleThemeCatalog,
  resolveLocalFontFaceCss
} from "./tools-brand-themes.js";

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
        const entry = roStore.loadProfile(cwd);
        const project = roStore.getProject(cwd);
        const rules = roStore.listLearnedRules({ scope: "all", worktree: cwd, limit: 50 });
        return {
          action,
          worktree: path.resolve(cwd),
          configured: Boolean(entry),
          profile: entry?.profile || null,
          activeBundle: entry?.activeBundle || entry?.profile?.activeBundle || null,
          profilePath: entry?.profilePath || null,
          markdownPath: entry?.markdownPath || null,
          source: entry?.source || null,
          updatedAt: entry?.updatedAt || null,
          project,
          learnedRulesCount: rules.length,
          bundlesAvailable: listBundles().map((b) => b.id),
          audiencesAvailable: Object.values(AUDIENCE_PROFILES)
        };
      }

      if (action === "clone_style") {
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
            tool: "vct_brand",
            engine: "style_probe",
            inputPath: localPaths[0] || urls[0] || referenceVideos[0],
            args: {
              action: "clone_style",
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
        const saved = store.saveProfile(cwd, merged, { sourceVideos: referenceVideos, writeFiles: true });
        if (normalizedEngine) {
          store.upsertProject({ worktree: cwd, activeEngine: normalizedEngine, profilePath: saved.profilePath });
        }

        store.recordJob({
          sessionId, worktree: cwd, tool: "vct_brand", engine: "style_probe", status: "ok",
          inputPath: localPaths[0], outputPath: saved.profilePath, durationMs: Date.now() - start,
          metadata: { action: "clone_style", videoCount: localPaths.length, appliedAxes: axesToApply }
        });

        return { action, appliedAxes: axesToApply, ...saved, styleProbe };
      }

      if (action === "init" || action === "set") {
        if (configObj !== null && configObj !== undefined && !isPlainObject(configObj)) {
          throw new TypeError("vct_brand config must be a plain object");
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
          configObj,
          name,
          activeBundle,
          targetAudience,
          language,
          maxDurationSec,
          workspaceDir: cwd
        });
        const saved = store.saveProfile(cwd, merged, { sourceVideos, writeFiles: true });
        if (normalizedEngine) {
          store.upsertProject({ worktree: cwd, activeEngine: normalizedEngine, profilePath: saved.profilePath });
        }

        store.recordJob({
          sessionId, worktree: cwd, tool: "vct_brand", engine: normalizedEngine,
          status: "ok", outputPath: saved.profilePath, durationMs: Date.now() - start
        });
        return { action, ...saved };
      }

      if (action === "export_hyperframes") {
        const existing = roStore.loadProfile(cwd);
        if (!existing?.profile && !isPlainObject(configObj)) {
          throw new Error('No workspace profile configured. Run vct_brand(action: "init") first or pass a config object.');
        }
        const baseProfile = existing?.profile ? structuredClone(existing.profile) : resolveBundleProfile("creator");
        const profileForExport = applyAxisSelections(baseProfile, {
          axes: { format, theme, medium, editorial },
          configObj,
          name,
          activeBundle,
          targetAudience,
          language,
          maxDurationSec,
          workspaceDir: cwd
        });
        const fontFaceCss = resolveLocalFontFaceCss(cwd, profileForExport.theme);
        const exported = exportHyperframesBrandTemplate({
          profile: profileForExport, cwd, outPath, title, compositionId, durationSec, fontFaceCss
        });
        if (exported.outPath) {
          store.recordJob({
            sessionId, worktree: cwd, tool: "vct_brand", engine: "hyperframes", status: "ok",
            outputPath: exported.outPath, durationMs: Date.now() - start,
            metadata: { action: "export_hyperframes", variableCount: exported.variableCount }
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
      category = undefined,
      timestamp = null,
      rule = "",
      id = null,
      limit = 50
    } = {}) {
      const cwd = getCwd();
      const sessionId = getSessionId();

      if (action === "add") {
        const resolvedScope = scope === undefined || scope === null ? "project" : scope;
        if (resolvedScope !== "project" && resolvedScope !== "global") {
          throw new TypeError(`Invalid scope "${String(resolvedScope)}" for vct_learn add; expected "project" or "global"`);
        }
        const resolvedCategory = category === undefined || category === null ? "general" : category;
        const added = store.addLearnedRule({
          scope: resolvedScope, worktree: cwd, category: resolvedCategory,
          timestampRef: timestamp, ruleText: rule, writeFiles: true
        });
        store.recordJob({
          sessionId, worktree: cwd, tool: "vct_learn", status: "ok",
          metadata: { action: "add", id: added.id, category: added.category }
        });
        return { action, added };
      }

      if (action === "remove") {
        const resolvedScope = scope === undefined || scope === null ? "all" : scope;
        if (resolvedScope !== "all" && resolvedScope !== "project" && resolvedScope !== "global") {
          throw new TypeError(`Invalid scope "${String(resolvedScope)}" for vct_learn remove; expected "project", "global", or "all"`);
        }
        const removed = store.removeLearnedRule(id, { scope: resolvedScope, worktree: cwd, writeFiles: true });
        return { action, id, scope: resolvedScope, removed };
      }

      if (action === "list") {
        const resolvedScope = scope === undefined || scope === null ? "all" : scope;
        if (resolvedScope !== "all" && resolvedScope !== "project" && resolvedScope !== "global") {
          throw new TypeError(`Invalid scope "${String(resolvedScope)}" for vct_learn list; expected "project", "global", or "all"`);
        }
        const resolvedCategory = category === undefined || category === null || category === "all" ? null : category;
        const rules = roStore.listLearnedRules({ scope: resolvedScope, worktree: cwd, category: resolvedCategory, limit });
        return { action, scope: resolvedScope, rules };
      }

      throw new Error(`Unsupported vct_learn action "${action}". Expected add, list, or remove.`);
    }
  };
}
