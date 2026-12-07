#!/usr/bin/env node
import "./lib/sqlite-runtime.js";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { readActiveWorkspace } from "./hooks/hook-utils.js";
import { loadPackageVersion, runCli } from "./lib/cli.js";
import { VctStoreRegistry, normalizeWorktree } from "./lib/store.js";
import { isPluginRootPath } from "./lib/store-schema.js";
import { createTools } from "./lib/tools.js";
import { TOOL_DEFINITIONS } from "./lib/tool-schemas.js";
import { startMcpServer } from "./lib/mcp-server.js";

export { TOOL_DEFINITIONS };

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkgVersion = loadPackageVersion(__dirname);

const cliResult = runCli({ rootDir: __dirname });
if (cliResult.handled) {
  process.exit(cliResult.exitCode);
}

let currentCwd = process.cwd();
const storeRegistry = new VctStoreRegistry(null, { env: process.env });

function resolveActiveWorkspaceCwd() {
  if (currentCwd && !isPluginRootPath(currentCwd)) {
    return path.resolve(currentCwd);
  }
  const envRoot = process.env.ANTIGRAVITY_PROJECT_ROOT || process.env.VCT_WORKSPACE_DIR;
  if (envRoot && envRoot.trim()) {
    const resolvedEnv = path.resolve(envRoot.trim());
    if (fs.existsSync(resolvedEnv) && fs.statSync(resolvedEnv).isDirectory() && !isPluginRootPath(resolvedEnv)) {
      return resolvedEnv;
    }
  }
  const activeWs = readActiveWorkspace(process.env);
  if (activeWs) {
    return activeWs;
  }
  return null;
}

const EPHEMERAL_SESSION_ID = `mcp:${process.pid}-${crypto.randomUUID().slice(0, 8)}`;

function resolveEnvSessionId() {
  const candidates = [
    process.env.ANTIGRAVITY_ROOT_CONVERSATION_ID,
    process.env.ANTIGRAVITY_PARENT_CONVERSATION_ID,
    process.env.ANTIGRAVITY_CONVERSATION_ID,
    process.env.CONVERSATION_ID
  ];
  return candidates.find((c) => typeof c === "string" && c.trim().length > 0)?.trim() || null;
}

let currentSessionId = resolveEnvSessionId();

const tools = createTools({
  store: null,
  storeRegistry,
  multiWorkspace: true,
  getCwd: resolveActiveWorkspaceCwd,
  getSessionId: () => currentSessionId || resolveEnvSessionId() || EPHEMERAL_SESSION_ID
});

startMcpServer({
  store: null,
  closeStores: () => storeRegistry.closeAll(),
  tools,
  pkgVersion,
  setCwd: (nextCwd) => {
    const prevResolved = resolveActiveWorkspaceCwd();
    const nextResolved = nextCwd ? path.resolve(nextCwd) : null;
    if (prevResolved && nextResolved && normalizeWorktree(prevResolved) !== normalizeWorktree(nextResolved)) {
      storeRegistry.closeExcept(nextResolved);
    }
    currentCwd = nextResolved;
  },
  setSessionId: (nextSessionId) => {
    currentSessionId = nextSessionId;
  }
});
