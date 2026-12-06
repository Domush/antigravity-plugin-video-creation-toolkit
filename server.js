#!/usr/bin/env node
import "./lib/sqlite-runtime.js";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadPackageVersion, runCli } from "./lib/cli.js";
import { VctStore } from "./lib/store.js";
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

const store = new VctStore();
let currentCwd = process.cwd();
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
  store,
  getCwd: () => currentCwd,
  getSessionId: () => currentSessionId || resolveEnvSessionId() || EPHEMERAL_SESSION_ID
});

startMcpServer({
  store,
  tools,
  pkgVersion,
  setCwd: (nextCwd) => {
    currentCwd = nextCwd;
  },
  setSessionId: (nextSessionId) => {
    currentSessionId = nextSessionId;
  }
});
