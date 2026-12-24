import { installHyperframesRegistryItem, searchHyperframesRegistry } from "./hyperframes-registry.js";
import { getPreset, listPresets } from "./presets.js";
import { recommendRoute } from "./router.js";

const HYPERFRAMES_REGISTRY_HINT =
  'Use vct_route(action: "registry_search", query: "...") and vct_route(action: "registry_add", names: ["..."]) to browse and install 400+ ready-made HyperFrames blocks and components.';

/**
 * Create the vct_route MCP tool handler (engine routing, presets, and HyperFrames registry search/install).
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
    async vct_route({
      action = "recommend",
      contentType = "",
      aesthetic = "",
      inputs = null,
      aspectRatio = null,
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
      force = false
    } = {}) {
      if (action === "list_presets") {
        const presets = listPresets({ category, engine, tag, query });
        return { action, category, presets };
      }

      if (action === "get_preset") {
        const cleanCategory = category === "all" || category === null ? null : category;
        const preset = getPreset(id, { category: cleanCategory });
        if (!preset) {
          throw new Error(`Preset not found: "${id}". Run vct_route(action: "list_presets") to inspect available presets.`);
        }
        return { action, preset };
      }

      if (action === "recommend") {
        const start = Date.now();
        const cwd = getCwd();
        const sessionId = getSessionId();
        const config = roStore.getConfig(cwd);
        const brandEntry = roStore.getBrandSystem(cwd);
        const resolvedAspect = aspectRatio || brandEntry?.brand?.aspectRatio || "16:9";
        const doctorReport = await doctorRunner({ config, cwd });

        const route = recommendRoute({
          contentType,
          aesthetic,
          inputs,
          availableRuntimes: doctorReport,
          aspectRatio: resolvedAspect
        });

        roStore.recordJob({
          sessionId,
          worktree: cwd,
          tool: "vct_route",
          engine: route.primaryEngine,
          status: "ok",
          durationMs: Date.now() - start,
          metadata: {
            action: "recommend",
            contentType: route.contentType,
            aesthetic: route.aesthetic,
            runtimeAvailable: route.runtimeAvailable,
            fallbackEngine: route.fallbackEngine
          }
        });

        return {
          action,
          ...route,
          ...(route.primaryEngine === "hyperframes" ? { registryHint: HYPERFRAMES_REGISTRY_HINT } : {})
        };
      }

      if (action === "registry_search") {
        const cwd = getCwd();
        const searchResult = await searchHyperframesRegistry({
          cwd,
          query,
          type,
          tag,
          onDevice,
          limit,
          env,
          execRunner: binaryRunner
        });
        return { action, ...searchResult };
      }

      if (action === "registry_add") {
        const targetNames = names ?? id;
        if (
          targetNames === undefined ||
          targetNames === null ||
          (typeof targetNames === "string" && !targetNames.trim()) ||
          (Array.isArray(targetNames) && targetNames.length === 0)
        ) {
          throw new TypeError('vct_route(action: "registry_add") requires a non-empty names or id.');
        }

        const start = Date.now();
        const cwd = getCwd();
        const sessionId = getSessionId();
        const installResult = await installHyperframesRegistryItem({
          cwd,
          names: targetNames,
          vars,
          force,
          env,
          execRunner: binaryRunner
        });
        const firstFile = installResult.files?.[0];
        const firstOutPath =
          typeof firstFile === "string"
            ? firstFile
            : firstFile && typeof firstFile === "object"
              ? firstFile.path || firstFile.file || null
              : null;

        store.recordJob({
          sessionId,
          worktree: cwd,
          tool: "vct_route",
          engine: "hyperframes",
          status: "ok",
          outputPath: firstOutPath || cwd,
          durationMs: Date.now() - start,
          metadata: {
            action: "registry_add",
            names: installResult.names ?? (typeof targetNames === "string" ? [targetNames] : targetNames),
            fileCount: Array.isArray(installResult.files) ? installResult.files.length : 0,
            force: Boolean(force)
          }
        });

        return { action, ...installResult };
      }

      throw new Error(
        `Unsupported vct_route action "${action}". Expected recommend, list_presets, get_preset, registry_search, or registry_add.`
      );
    }
  };
}
