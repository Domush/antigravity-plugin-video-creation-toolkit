#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SNAPSHOT_META_PREFIX,
  buildSessionDeltaState,
  collectWorkspaceSnapshot,
  extractHookCwd,
  formatSystemMessageResponse,
  openHookStore,
  parseHookPayload,
  readStdin,
  recordActiveWorkspace,
  resolveSharedSessionId
} from "./hook-utils.js";

/**
 * Compute concise delta lines between two session snapshots.
 * Emits notices ONLY when brand config, learned rules count, or cached runtime availability changes.
 */
export function buildDeltaLines(prev, curr) {
  const changes = [];
  if (prev.brandSig !== curr.brandSig) {
    changes.push(`Brand updated: ${curr.brandLabel}`);
  }
  if (prev.rulesCount !== curr.rulesCount) {
    changes.push(`Learned rules: ${curr.rulesCount} (was ${prev.rulesCount})`);
  }
  if (prev.runtimeSig !== curr.runtimeSig) {
    changes.push(`Runtimes updated: ${curr.runtimeLabel}`);
  }
  return changes;
}

/**
 * Handle Antigravity PreInvocation hook payload.
 * Returns {} when unchanged; emits injectSteps delta notice only on mid-session changes.
 */
export async function handlePreInvocation(payload = {}, { env = process.env } = {}) {
  const cwd = extractHookCwd(payload, env);
  const sessionId = resolveSharedSessionId(payload, env);
  recordActiveWorkspace(cwd, sessionId, env);
  const store = openHookStore(cwd, env);
  if (!store) {
    return {};
  }

  try {
    const snapshot = collectWorkspaceSnapshot({ cwd, store, env });
    const currState = buildSessionDeltaState(snapshot);
    const metaKey = `${SNAPSHOT_META_PREFIX}${sessionId}`;
    const prevRaw = store.getMeta(metaKey);

    if (!prevRaw) {
      store.setMeta(metaKey, JSON.stringify(currState));
      return {};
    }

    let prevState = null;
    try {
      prevState = JSON.parse(prevRaw);
    } catch {
      prevState = null;
    }

    if (!prevState || typeof prevState !== "object") {
      store.setMeta(metaKey, JSON.stringify(currState));
      return {};
    }

    const changes = buildDeltaLines(prevState, currState);
    if (changes.length === 0) {
      return {};
    }

    store.setMeta(metaKey, JSON.stringify(currState));
    const message = [
      "[video-creation-toolkit update]",
      ...changes.map((line) => `• ${line}`)
    ].join("\n");

    return formatSystemMessageResponse(message);
  } finally {
    try {
      store.close();
    } catch {
      // Ignore close error on shutdown
    }
  }
}

async function main() {
  const rawInput = await readStdin();
  const payload = parseHookPayload(rawInput);
  const response = await handlePreInvocation(payload);
  process.stdout.write(JSON.stringify(response) + "\n");
}

const isMain = Boolean(
  process.argv[1] &&
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase() ===
      path.resolve(process.argv[1]).toLowerCase()
);

if (isMain) {
  main().catch(() => {
    process.stdout.write(JSON.stringify({}) + "\n");
  });
}
