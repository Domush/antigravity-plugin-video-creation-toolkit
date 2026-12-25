import fs from "node:fs";
import path from "node:path";
import { VALID_ENGINES } from "./config.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import { resolveProjectFile, runNodeScriptJson, runPythonScriptJson } from "./media.js";
import { getBrandTemplate, listBrandTemplates, validateBrandScriptAndVoiceover } from "./brand-templates.js";
import { exportHyperframesBrandTemplate } from "./hyperframes-variables.js";
import { AUDIENCE_PROFILES, normalizeLanguageCode, normalizeTargetAudience } from "./script-linter.js";
import { BRAND_TEMPLATES } from "./store.js";

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const BRAND_SECTIONS = ["colors", "fonts", "captions", "pacing", "sfx", "script", "voiceover"];

function validateActiveEngine(activeEngine) {
  if (activeEngine === null || activeEngine === undefined) return null;
  if (typeof activeEngine !== "string" || !VALID_ENGINES.has(activeEngine.trim().toLowerCase())) {
    throw new TypeError(
      `Invalid activeEngine "${String(activeEngine)}". Expected one of: ${Array.from(VALID_ENGINES).join(", ")}`
    );
  }
  return activeEngine.trim().toLowerCase();
}

function mergeBrandConfig(base, brandOverrides) {
  if (!brandOverrides) {
    validateBrandScriptAndVoiceover(base, "brand");
    return base;
  }
  for (const section of BRAND_SECTIONS) {
    if (brandOverrides[section] !== undefined && !isPlainObject(brandOverrides[section])) {
      throw new TypeError(`vct_brand config.${section} must be a plain object`);
    }
  }
  const merged = {
    ...base,
    ...brandOverrides,
    colors: { ...(base.colors || {}), ...(brandOverrides.colors || {}) },
    fonts: { ...(base.fonts || {}), ...(brandOverrides.fonts || {}) },
    captions: { ...(base.captions || {}), ...(brandOverrides.captions || {}) },
    pacing: { ...(base.pacing || {}), ...(brandOverrides.pacing || {}) },
    sfx: { ...(base.sfx || {}), ...(brandOverrides.sfx || {}) },
    script: { ...(base.script || {}), ...(brandOverrides.script || {}) },
    voiceover: { ...(base.voiceover || {}), ...(brandOverrides.voiceover || {}) }
  };
  validateBrandScriptAndVoiceover(merged, "brand");
  return merged;
}

/**
 * Create brand design system and self-learning rule MCP tool handlers.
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
      templateId = "creator",
      config: brandOverrides = null,
      referenceVideos = [],
      sourceVideos = [],
      activeEngine = null,
      targetAudience = undefined,
      language = undefined,
      maxDurationSec = undefined,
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

      if (action === "template_list") {
        return {
          action,
          templates: listBrandTemplates(),
          audiences: Object.values(AUDIENCE_PROFILES)
        };
      }

      if (action === "get") {
        const brandEntry = roStore.getBrandSystem(cwd);
        const project = roStore.getProject(cwd);
        const rules = roStore.listLearnedRules({ scope: "all", worktree: cwd, limit: 50 });
        return {
          action,
          worktree: path.resolve(cwd),
          configured: Boolean(brandEntry),
          brand: brandEntry?.brand || null,
          source: brandEntry?.source || null,
          updatedAt: brandEntry?.updatedAt || null,
          project,
          learnedRulesCount: rules.length,
          templatesAvailable: Object.keys(BRAND_TEMPLATES),
          audiencesAvailable: Object.values(AUDIENCE_PROFILES)
        };
      }

      if (action === "clone_style") {
        if (!Array.isArray(referenceVideos) || referenceVideos.length === 0 || referenceVideos.length > 3) {
          throw new TypeError("vct_brand action='clone_style' requires referenceVideos with 1 to 3 paths or URLs");
        }
        if (brandOverrides !== null && brandOverrides !== undefined && !isPlainObject(brandOverrides)) {
          throw new TypeError("vct_brand action='clone_style' config must be a plain object");
        }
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
          if (/^https?:\/\//i.test(trimmed)) {
            urls.push(trimmed);
          } else {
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
              config: brandOverrides,
              referenceVideos,
              activeEngine: normalizedEngine,
              async: false
            },
            estimatedSec: urls.length > 0 ? 45 : 20,
            store
          });
        }

        if (urls.length > 0) {
          const dlDir = path.join(probeDir, "downloads");
          const pyArgs = [
            "--mode",
            "video",
            "--out-dir",
            dlDir,
            "--no-include-contact-sheet",
            "--urls",
            ...urls
          ];
          if (cfg.ffmpegPath) pyArgs.push("--ffmpeg-path", cfg.ffmpegPath);
          if (cfg.ffprobePath) pyArgs.push("--ffprobe-path", cfg.ffprobePath);

          const dlResult = await runPythonScriptJson("tools/python/yt_research.py", pyArgs, {
            cwd,
            config: cfg,
            pythonRunner,
            binaryRunner,
            pythonResolver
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
          "--out-dir",
          probeDir,
          ...(cfg.ffmpegPath ? ["--ffmpeg", cfg.ffmpegPath] : []),
          ...(cfg.ffprobePath ? ["--ffprobe", cfg.ffprobePath] : [])
        ];
        const styleProbe = await runNodeScriptJson("tools/node/style_probe.mjs", probeArgs, {
          cwd,
          config: cfg,
          nodeRunner,
          binaryRunner
        });

        const agg = styleProbe.aggregate || {};
        const baseTemplate = agg.aspectRatio === "9:16" ? BRAND_TEMPLATES["shorts-vertical"] : BRAND_TEMPLATES.creator;
        const clonedBase = {
          ...structuredClone(baseTemplate),
          id: "cloned-style",
          name: "Cloned Reference Style",
          aspectRatio: agg.aspectRatio || baseTemplate.aspectRatio,
          resolution: agg.resolution || baseTemplate.resolution,
          fps: agg.fps || baseTemplate.fps,
          colors: { ...baseTemplate.colors, ...(agg.colors || {}) },
          pacing: {
            ...baseTemplate.pacing,
            maxShotSeconds: Math.max(1.5, Math.min(12, Math.round((agg.avgShotSeconds || 4) * 10) / 10)),
            cutsPerMinute: agg.avgCutsPerMinute ?? 0,
            avgShotSeconds: agg.avgShotSeconds ?? 4,
            zoomOnEmphasis: (agg.avgCutsPerMinute ?? 0) >= 12
          },
          sfx: {
            ...baseTemplate.sfx,
            targetDialogueDb: agg.avgAudioMeanDb ?? -16
          }
        };

        const resolvedAudience = targetAudience !== undefined && targetAudience !== null
          ? normalizeTargetAudience(targetAudience, "vct_brand targetAudience")
          : null;
        const resolvedLanguage = language !== undefined && language !== null
          ? normalizeLanguageCode(language, "vct_brand language")
          : null;
        const scriptPatch = {
          ...(brandOverrides?.script || {}),
          ...(resolvedAudience ? { targetAudience: resolvedAudience } : {}),
          ...(resolvedLanguage ? { language: resolvedLanguage } : {})
        };
        const effectiveOverrides =
          Object.keys(scriptPatch).length > 0 || maxDurationSec !== undefined
            ? {
                ...(brandOverrides || {}),
                ...(maxDurationSec !== undefined ? { maxDurationSec } : {}),
                ...(Object.keys(scriptPatch).length > 0 ? { script: scriptPatch } : {})
              }
            : brandOverrides;
        const merged = mergeBrandConfig(clonedBase, effectiveOverrides);
        const saved = store.setBrandSystem(cwd, merged, { sourceVideos: referenceVideos, writeFiles: true });
        if (normalizedEngine) {
          store.upsertProject({ worktree: cwd, activeEngine: normalizedEngine, brandPath: saved.brandPath });
        }

        store.recordJob({
          sessionId,
          worktree: cwd,
          tool: "vct_brand",
          engine: "style_probe",
          status: "ok",
          inputPath: localPaths[0],
          outputPath: saved.brandPath,
          durationMs: Date.now() - start,
          metadata: { action: "clone_style", videoCount: localPaths.length }
        });

        return {
          action,
          ...saved,
          styleProbe
        };
      }

      if (action === "init" || action === "set") {
        const normalizedEngine = validateActiveEngine(activeEngine);

        let base;
        const resolvedAudience = targetAudience !== undefined && targetAudience !== null
          ? normalizeTargetAudience(targetAudience, "vct_brand targetAudience")
          : null;
        const resolvedLanguage = language !== undefined && language !== null
          ? normalizeLanguageCode(language, "vct_brand language")
          : null;
        if (action === "init") {
          const tpl = getBrandTemplate(templateId);
          if (!tpl) {
            throw new Error(
              `Unknown brand template "${templateId}". Valid templates: ${Object.keys(BRAND_TEMPLATES).join(", ")}`
            );
          }
          if (brandOverrides !== null && brandOverrides !== undefined && !isPlainObject(brandOverrides)) {
            throw new TypeError("vct_brand action='init' config must be a plain object");
          }
          base = tpl;
        } else {
          if (!isPlainObject(brandOverrides) && !resolvedAudience && !resolvedLanguage && maxDurationSec === undefined) {
            throw new TypeError("vct_brand action='set' requires a plain config object, targetAudience, language, or maxDurationSec");
          }
          const existing = store.getBrandSystem(cwd);
          base = existing ? structuredClone(existing.brand) : structuredClone(BRAND_TEMPLATES.creator);
        }

        const scriptPatch = {
          ...(brandOverrides?.script || {}),
          ...(resolvedAudience ? { targetAudience: resolvedAudience } : {}),
          ...(resolvedLanguage ? { language: resolvedLanguage } : {})
        };
        const effectiveOverrides =
          Object.keys(scriptPatch).length > 0 || maxDurationSec !== undefined
            ? {
                ...(brandOverrides || {}),
                ...(maxDurationSec !== undefined ? { maxDurationSec } : {}),
                ...(Object.keys(scriptPatch).length > 0 ? { script: scriptPatch } : {})
              }
            : brandOverrides;
        const merged = mergeBrandConfig(base, effectiveOverrides);
        const saved = store.setBrandSystem(cwd, merged, { sourceVideos, writeFiles: true });
        if (normalizedEngine) {
          store.upsertProject({ worktree: cwd, activeEngine: normalizedEngine, brandPath: saved.brandPath });
        }

        store.recordJob({
          sessionId,
          worktree: cwd,
          tool: "vct_brand",
          engine: normalizedEngine,
          status: "ok",
          outputPath: saved.brandPath,
          durationMs: Date.now() - start
        });

        return {
          action,
          ...saved
        };
      }

      if (action === "export_hyperframes") {
        const existing = roStore.getBrandSystem(cwd);
        if (!existing && !isPlainObject(brandOverrides)) {
          throw new Error(
            'No brand design system configured. Run vct_brand(action: "init") first or pass a config object.'
          );
        }
        const baseBrand = existing ? structuredClone(existing.brand) : {};
        const brandForExport = brandOverrides ? mergeBrandConfig(baseBrand, brandOverrides) : baseBrand;
        const exported = exportHyperframesBrandTemplate({
          brand: brandForExport,
          cwd,
          outPath,
          title,
          compositionId,
          durationSec
        });
        if (exported.outPath) {
          store.recordJob({
            sessionId,
            worktree: cwd,
            tool: "vct_brand",
            engine: "hyperframes",
            status: "ok",
            outputPath: exported.outPath,
            durationMs: Date.now() - start,
            metadata: { action: "export_hyperframes", variableCount: exported.variableCount }
          });
        }
        return {
          action,
          ...exported
        };
      }

      throw new Error(
        `Unsupported vct_brand action "${action}". Expected get, init, set, template_list, clone_style, or export_hyperframes.`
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
          throw new TypeError(
            `Invalid scope "${String(resolvedScope)}" for vct_learn add; expected "project" or "global"`
          );
        }
        const resolvedCategory = category === undefined || category === null ? "general" : category;
        const added = store.addLearnedRule({
          scope: resolvedScope,
          worktree: cwd,
          category: resolvedCategory,
          timestampRef: timestamp,
          ruleText: rule,
          writeFiles: true
        });
        store.recordJob({
          sessionId,
          worktree: cwd,
          tool: "vct_learn",
          status: "ok",
          metadata: { action: "add", id: added.id, category: added.category }
        });
        return { action, added };
      }

      if (action === "remove") {
        const resolvedScope = scope === undefined || scope === null ? "all" : scope;
        if (resolvedScope !== "all" && resolvedScope !== "project" && resolvedScope !== "global") {
          throw new TypeError(
            `Invalid scope "${String(resolvedScope)}" for vct_learn remove; expected "project", "global", or "all"`
          );
        }
        const removed = store.removeLearnedRule(id, { scope: resolvedScope, worktree: cwd, writeFiles: true });
        return { action, id, scope: resolvedScope, removed };
      }

      if (action === "list") {
        const resolvedScope = scope === undefined || scope === null ? "all" : scope;
        if (resolvedScope !== "all" && resolvedScope !== "project" && resolvedScope !== "global") {
          throw new TypeError(
            `Invalid scope "${String(resolvedScope)}" for vct_learn list; expected "project", "global", or "all"`
          );
        }
        const resolvedCategory = category === undefined || category === null || category === "all" ? null : category;
        const rules = roStore.listLearnedRules({
          scope: resolvedScope,
          worktree: cwd,
          category: resolvedCategory,
          limit
        });
        return { action, scope: resolvedScope, rules };
      }

      throw new Error(`Unsupported vct_learn action "${action}". Expected add, list, or remove.`);
    }
  };
}
