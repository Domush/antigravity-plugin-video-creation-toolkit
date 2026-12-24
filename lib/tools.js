import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { recordActiveWorkspace } from "../hooks/hook-utils.js";
import { findBrowserBinary, resolvePythonCommand, runDoctor } from "./doctor.js";
import { fetchYouTubeVideo } from "./research.js";
import { execBinary } from "./media.js";
import { VctGlobalStore, VctStoreRegistry, createReadOnlyStoreView } from "./store.js";
import { isPluginRootPath } from "./store-schema.js";
import { createBrandTools } from "./tools-brand.js";
import { createResearchTools } from "./tools-research.js";
import { createMediaTools } from "./tools-media.js";
import { createPipelineTools } from "./tools-pipeline.js";
import { createRouteTools } from "./tools-route.js";
import { createScriptTools } from "./tools-script.js";
import { createVoiceoverTools } from "./tools-voiceover.js";
import { ttsDaemon as defaultTtsDaemon } from "./tts-daemon.js";

const cwdStorage = new AsyncLocalStorage();

function createWorkspaceStoreProxy(registry, effectiveGetCwd) {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        const cwd = effectiveGetCwd();
        if (!cwd || isPluginRootPath(cwd)) {
          throw new Error(
            `Refusing to open VctStore without a valid non-plugin project workspace (got: ${cwd || "null"})`
          );
        }
        const activeStore = registry.getStore(cwd);
        const val = activeStore[prop];
        return typeof val === "function" ? val.bind(activeStore) : val;
      }
    }
  );
}

function createReadOnlyWorkspaceProxy(registry, effectiveGetCwd, env, getGlobalStore) {
  return new Proxy(
    {},
    {
      get(_target, prop) {
        const cwd = effectiveGetCwd();
        if (!cwd || isPluginRootPath(cwd)) {
          throw new Error(
            `Refusing to inspect VctStore without a valid non-plugin project workspace (got: ${cwd || "null"})`
          );
        }
        const activeStore = registry.hasStore(cwd)
          ? registry.getStore(cwd)
          : createReadOnlyStoreView(cwd, { env, getGlobalStore });
        const val = activeStore[prop];
        return typeof val === "function" ? val.bind(activeStore) : val;
      }
    }
  );
}

/**
 * Create all vct_* MCP tool handlers bound to VctStore and active context.
 */
export function createTools({
  store = null,
  storeRegistry = null,
  multiWorkspace = false,
  getCwd = () => process.cwd(),
  getSessionId = () => "ephemeral",
  env = process.env,
  doctorRunner = runDoctor,
  binaryRunner = execBinary,
  youtubeFetcher = fetchYouTubeVideo,
  pythonRunner = null,
  nodeRunner = null,
  pythonResolver = resolvePythonCommand,
  browserFinder = findBrowserBinary,
  ttsDaemon = defaultTtsDaemon
}) {
  if (!multiWorkspace && !store) {
    throw new TypeError("createTools requires a VctStore instance");
  }

  const registry = storeRegistry || (multiWorkspace ? new VctStoreRegistry(store, { env }) : null);
  let lazyGlobalStore = null;
  const getGlobalStore = () => {
    if (!lazyGlobalStore || lazyGlobalStore._closed) {
      lazyGlobalStore = new VctGlobalStore({ env });
    }
    return lazyGlobalStore;
  };
  if (registry && typeof registry.closeAll === "function") {
    const origCloseAll = registry.closeAll.bind(registry);
    registry.closeAll = () => {
      if (lazyGlobalStore && !lazyGlobalStore._closed) {
        try { lazyGlobalStore.close(); } catch { /* ignore */ }
      }
      return origCloseAll();
    };
  }
  const effectiveGetCwd = () => cwdStorage.getStore() || getCwd();
  const scopedStore = multiWorkspace
    ? createWorkspaceStoreProxy(registry, effectiveGetCwd)
    : store;
  const readStore = multiWorkspace
    ? createReadOnlyWorkspaceProxy(registry, effectiveGetCwd, env, getGlobalStore)
    : store;

  const rawTools = {
    ...createBrandTools({
      store: scopedStore,
      readStore,
      getCwd: effectiveGetCwd,
      getSessionId,
      pythonRunner,
      nodeRunner,
      binaryRunner,
      pythonResolver
    }),
    ...createResearchTools({
      store: scopedStore,
      readStore,
      getCwd: effectiveGetCwd,
      getSessionId,
      doctorRunner,
      youtubeFetcher,
      pythonRunner,
      binaryRunner,
      pythonResolver
    }),
    ...createMediaTools({
      store: scopedStore,
      readStore,
      getCwd: effectiveGetCwd,
      getSessionId,
      binaryRunner,
      nodeRunner,
      browserFinder
    }),
    ...createPipelineTools({
      store: scopedStore,
      getCwd: effectiveGetCwd,
      getSessionId,
      doctorRunner,
      pythonRunner,
      binaryRunner,
      pythonResolver,
      ttsDaemon
    }),
    ...createRouteTools({
      store: scopedStore,
      readStore,
      getCwd: effectiveGetCwd,
      getSessionId,
      doctorRunner,
      binaryRunner,
      env
    }),
    ...createScriptTools({
      store: scopedStore,
      readStore,
      getCwd: effectiveGetCwd,
      getSessionId
    }),
    ...createVoiceoverTools({
      store: scopedStore,
      getCwd: effectiveGetCwd,
      getSessionId,
      ttsDaemon,
      binaryRunner,
      pythonRunner,
      pythonResolver
    })
  };

  const wrappedTools = {};
  for (const [name, handler] of Object.entries(rawTools)) {
    wrappedTools[name] = async (args = {}) => {
      const baseCwd = getCwd();
      let targetCwd = baseCwd;
      let explicitProjectDir = false;

      if (args && args.projectDir !== undefined && args.projectDir !== null) {
        if (typeof args.projectDir !== "string" || !args.projectDir.trim()) {
          throw new TypeError(`${name} projectDir must be a non-empty string when provided`);
        }
        const rawDir = args.projectDir.trim();
        const resolved = path.isAbsolute(rawDir)
          ? path.resolve(rawDir)
          : path.resolve(baseCwd || process.cwd(), rawDir);
        if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
          throw new Error(`${name} projectDir does not exist or is not a directory: ${resolved}`);
        }
        targetCwd = resolved;
        explicitProjectDir = true;
      }

      if (!targetCwd || isPluginRootPath(targetCwd)) {
        throw new Error(
          `${name} requires a valid project workspace outside the VCT plugin directory (${targetCwd || "none active"}). Pass projectDir or open a project workspace.`
        );
      }

      if (explicitProjectDir) {
        recordActiveWorkspace(targetCwd, getSessionId(), env);
      }

      return cwdStorage.run(targetCwd, () => handler(args));
    };
  }
  return wrappedTools;
}
