import { installHyperframesRegistryItem, searchHyperframesRegistry } from "./hyperframes-registry.js";
import { enqueueAsyncToolJob } from "./job-worker.js";
import {
  getBuiltinTheme,
  getBundle,
  getEditorial,
  getFormat,
  getMedium,
  getShot,
  listBuiltinThemes,
  listBundles,
  listEditorials,
  listFormats,
  listMediums,
  listShots
} from "./presets.js";
import { recommendRoute } from "./router.js";
import { resolveOrInstallThemeSlug } from "./tools-brand-themes.js";

const HYPERFRAMES_REGISTRY_HINT =
  'Use vct_storyboard(action: "registry_search", query: "...") and vct_storyboard(action: "registry_add", names: ["..."]) to browse and install 400+ ready-made HyperFrames blocks and components.';

const VALID_CATEGORIES = new Set(["all", "format", "theme", "medium", "editorial", "bundle", "shot"]);

function filterByQuery(items, query, tag) {
  let list = items;
  if (tag) {
    const t = tag.trim().toLowerCase();
    list = list.filter((item) => {
      const tags = [...(item.tags || []), ...(item.aestheticTags || [])].map((x) => String(x).toLowerCase());
      return tags.includes(t);
    });
  }
  if (query) {
    const q = query.trim().toLowerCase();
    list = list.filter((item) =>
      [item.id, item.name, item.description, item.summary, item.sourceFamily, item.runtime, ...(item.tags || []), ...(item.aestheticTags || [])]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(q)
    );
  }
  return list;
}

function listCategoryPresets({ category = "all", engine = null, tag = null, query = null }) {
  const cleanCat = String(category || "all").trim().toLowerCase();
  if (!VALID_CATEGORIES.has(cleanCat)) {
    throw new TypeError(`Invalid preset category "${String(category)}". Expected one of: ${Array.from(VALID_CATEGORIES).join(", ")}`);
  }
  const out = [];
  if (cleanCat === "all" || cleanCat === "format") {
    out.push(...filterByQuery(listFormats().map((x) => ({ ...x, category: "format" })), query, tag));
  }
  if (cleanCat === "all" || cleanCat === "theme") {
    out.push(...filterByQuery(listBuiltinThemes().map((x) => ({ ...x, category: "theme" })), query, tag));
  }
  if (cleanCat === "all" || cleanCat === "medium") {
    out.push(...filterByQuery(listMediums({ engine }).map((x) => ({ ...x, category: "medium" })), query, tag));
  }
  if (cleanCat === "all" || cleanCat === "editorial") {
    out.push(...filterByQuery(listEditorials({ query }).map((x) => ({ ...x, category: "editorial" })), null, tag));
  }
  if (cleanCat === "all" || cleanCat === "bundle") {
    out.push(...filterByQuery(listBundles().map((x) => ({ ...x, category: "bundle" })), query, tag));
  }
  if (cleanCat === "all" || cleanCat === "shot") {
    out.push(...filterByQuery(listShots({ engine, tag, query }).map((x) => ({ ...x, category: "shot" })), null, null));
  }
  return out;
}

function findPresetById(id, category = null) {
  if (typeof id !== "string" || !id.trim()) {
    throw new TypeError('vct_storyboard(action: "preset_get") requires a non-empty id.');
  }
  const cleanId = id.trim();
  const cat = category && category !== "all" ? String(category).trim().toLowerCase() : null;
  if (cat && !VALID_CATEGORIES.has(cat)) {
    throw new TypeError(`Invalid preset category "${String(category)}". Expected one of: ${Array.from(VALID_CATEGORIES).join(", ")}`);
  }
  const lookup = [
    ["medium", () => getMedium(cleanId)],
    ["shot", () => getShot(cleanId)],
    ["format", () => getFormat(cleanId)],
    ["theme", () => getBuiltinTheme(cleanId)],
    ["editorial", () => getEditorial(cleanId)],
    ["bundle", () => getBundle(cleanId)]
  ];
  for (const [name, getter] of lookup) {
    if (cat && cat !== name) continue;
    const hit = getter();
    if (hit) return { ...hit, category: name };
  }
  return null;
}

/**
 * Create internal routing/registry handlers backing `vct_storyboard` (`route_recommend`, `preset_list`, `preset_get`, `registry_search`, `registry_add`).
 */
export function createRouteTools({
  store,
  readStore = null,
  getCwd,
  getSessionId,
  doctorRunner,
  binaryRunner,
  env = process.env
}) {
  const roStore = readStore || store;
  return {
    async handleRoute({
      action = "recommend",
      contentType = "",
      aesthetic = "",
      inputs = null,
      aspectRatio = null,
      seriesId = null,
      videoId = null,
      themeSlug = null,
      category = "all",
      engine = null,
      tag = null,
      query = null,
      id = null,
      type = null,
      onDevice = false,
      limit = 25,
      names = null,
      vars = null,
      force = false,
      async: asyncMode = false
    } = {}) {
      if (asyncMode !== undefined && asyncMode !== null && typeof asyncMode !== "boolean") {
        throw new TypeError("vct_storyboard async must be a boolean");
      }
      if (asyncMode === true && (action === "registry_search" || action === "registry_add")) {
        return enqueueAsyncToolJob({
          cwd: getCwd(),
          sessionId: getSessionId(),
          seriesId,
          videoId,
          tool: "vct_storyboard",
          engine: "hyperframes",
          inputPath: null,
          args: { action, seriesId, videoId, query, id, type, tag, onDevice, limit, names, vars, force, async: false },
          estimatedSec: action === "registry_search" && onDevice ? 60 : 20,
          store
        });
      }
      if (action === "list_presets") {
        const presets = listCategoryPresets({ category, engine, tag, query });
        return { action: "preset_list", category, presets };
      }

      if (action === "get_preset") {
        const preset = findPresetById(id, category);
        if (!preset) {
          throw new Error(`Preset not found: "${id}". Run vct_storyboard(action: "preset_list") to inspect available presets.`);
        }
        return { action: "preset_get", preset };
      }

      if (action === "recommend") {
        const start = Date.now();
        const cwd = getCwd();
        const sessionId = getSessionId();
        const config = roStore.getConfig(cwd);
        const pointer = roStore.readWorkspacePointer(cwd);
        const baseProfileEntry = roStore.loadProfile(cwd);
        const effectiveEntry = baseProfileEntry?.profile && (pointer || seriesId || videoId)
          ? roStore.resolveEffectiveProfile(cwd, { seriesId, videoId })
          : null;
        const profile = effectiveEntry?.profile || baseProfileEntry?.profile || null;
        const resolvedSeriesId = effectiveEntry?.series?.id ?? seriesId ?? pointer?.activeSeriesId ?? null;
        const resolvedVideoId = effectiveEntry?.video?.id ?? videoId ?? pointer?.activeVideoId ?? null;
        const resolvedAspect = aspectRatio || profile?.format?.aspectRatio || "16:9";
        const doctorReport = await doctorRunner({ config, cwd });

        let resolvedTheme = null;
        const extraWarnings = [];
        if (themeSlug !== null && themeSlug !== undefined && String(themeSlug).trim()) {
          resolvedTheme = await resolveOrInstallThemeSlug(cwd, String(themeSlug).trim());
          if (resolvedTheme?.needsConfirmation) {
            extraWarnings.push(
              `Theme "${resolvedTheme.slug}" has low DESIGN.md extraction confidence (${resolvedTheme.confidenceScore ?? "low"}); run vct_brand(action: "install_theme", slug: "${resolvedTheme.slug}", source: "${resolvedTheme.source}", allowLowConfidence: true) after reviewing tokens.`
            );
          }
          if (Array.isArray(resolvedTheme?.warnings)) extraWarnings.push(...resolvedTheme.warnings);
        }

        const route = recommendRoute({
          contentType,
          aesthetic,
          inputs,
          availableRuntimes: doctorReport,
          aspectRatio: resolvedAspect,
          profile
        });

        // Uses roStore proxy so read-only route checks never create a workspace SQLite DB; records only when open.
        roStore.recordJob({
          sessionId,
          worktree: cwd,
          ...(resolvedSeriesId ? { seriesId: resolvedSeriesId } : {}),
          ...(resolvedVideoId ? { videoId: resolvedVideoId } : {}),
          tool: "vct_storyboard",
          engine: route.primaryEngine,
          status: "ok",
          durationMs: Date.now() - start,
          metadata: {
            action: "route_recommend",
            contentType: route.contentType,
            aesthetic: route.aesthetic,
            primaryMedium: route.primaryMedium?.id || null,
            fallbackMediumId: route.fallbackMediumId || null,
            runtimeAvailable: route.runtimeAvailable,
            fallbackEngine: route.fallbackEngine
          }
        });

        return {
          action: "route_recommend",
          ...(resolvedSeriesId ? { seriesId: resolvedSeriesId } : {}),
          ...(resolvedVideoId ? { videoId: resolvedVideoId } : {}),
          ...route,
          ...(resolvedTheme ? { resolvedTheme } : {}),
          ...(extraWarnings.length > 0 ? { runtimeWarnings: [...route.runtimeWarnings, ...extraWarnings] } : {}),
          ...(route.primaryEngine === "hyperframes" ? { registryHint: HYPERFRAMES_REGISTRY_HINT } : {})
        };
      }

      if (action === "registry_search") {
        const cwd = getCwd();
        const searchResult = await searchHyperframesRegistry({
          cwd, query, type, tag, onDevice, limit, env, execRunner: binaryRunner
        });
        return { action, ...searchResult };
      }

      if (action === "registry_add") {
        const targetNames = names ?? id;
        if (
          targetNames === undefined || targetNames === null ||
          (typeof targetNames === "string" && !targetNames.trim()) ||
          (Array.isArray(targetNames) && targetNames.length === 0)
        ) {
          throw new TypeError('vct_storyboard(action: "registry_add") requires a non-empty names or id.');
        }

        const start = Date.now();
        const cwd = getCwd();
        const sessionId = getSessionId();
        const installResult = await installHyperframesRegistryItem({
          cwd, names: targetNames, vars, force, env, execRunner: binaryRunner
        });
        const firstFile = installResult.files?.[0];
        const firstOutPath =
          typeof firstFile === "string"
            ? firstFile
            : firstFile && typeof firstFile === "object" ? firstFile.path || firstFile.file || null : null;

        store.recordJob({
          sessionId, worktree: cwd,
          ...(seriesId ? { seriesId } : {}),
          ...(videoId ? { videoId } : {}),
          tool: "vct_storyboard", engine: "hyperframes",
          status: "ok", outputPath: firstOutPath || cwd, durationMs: Date.now() - start,
          metadata: {
            action: "registry_add",
            names: installResult.names ?? (typeof targetNames === "string" ? [targetNames] : targetNames),
            fileCount: Array.isArray(installResult.files) ? installResult.files.length : 0,
            force: Boolean(force)
          }
        });
        return { action, ...installResult };
      }

      throw new TypeError(
        `Unsupported vct_storyboard route action "${action}". Expected route_recommend, preset_list, preset_get, registry_search, or registry_add.`
      );
    }
  };
}
