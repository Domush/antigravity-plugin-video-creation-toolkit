#!/usr/bin/env node
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runDoctor } from "../lib/doctor.js";
import {
  DOCTOR_CACHE_KEY,
  DOCTOR_CACHE_TTL_MS,
  SNAPSHOT_META_PREFIX,
  buildSessionDeltaState,
  collectWorkspaceSnapshot,
  extractHookCwd,
  formatRuntimeLine,
  formatSystemMessageResponse,
  openGlobalHookStore,
  openHookStore,
  parseHookPayload,
  readStdin,
  recordActiveWorkspace,
  resolveSharedSessionId,
  summarizeDoctorReport
} from "./hook-utils.js";

/**
 * Format the concise SessionStart status banner.
 */
export function buildSessionStartMessage(snapshot) {
  const storyboardText = snapshot.storyboardShotCount > 0
    ? `${snapshot.storyboardShotCount} shot${snapshot.storyboardShotCount === 1 ? "" : "s"}`
    : snapshot.hasStoryboard
      ? "recorded"
      : "none yet";

  const lines = [
    "[video-creation-toolkit active]",
    `• Runtimes: ${snapshot.runtimeLabel}`,
    `• Brand: ${snapshot.brandLabel} | Default engine: ${snapshot.activeEngine}`,
    `• Workspace: Storyboard ${storyboardText} | Learned rules: ${snapshot.rulesCount}`,
    `• Gates: Brand-First & Storyboard-Before-Render active (smoke tests allowed via previewSeconds <= ${snapshot.config.smokeTestSeconds})`
  ];
  return lines.join("\n");
}

/**
 * Handle Antigravity SessionStart hook payload and return injectSteps JSON.
 */
export async function handleSessionStart(
  payload = {},
  { doctorRunner = runDoctor, env = process.env } = {}
) {
  const cwd = extractHookCwd(payload, env);
  const sessionId = resolveSharedSessionId(payload, env);
  recordActiveWorkspace(cwd, sessionId, env);
  const store = openHookStore(cwd, env);
  const globalStore = store ? null : openGlobalHookStore(env);

  try {
    let snapshot = collectWorkspaceSnapshot({ cwd, store, globalStore, env });

    if (!snapshot.runtimeSummary && typeof doctorRunner === "function") {
      try {
        const report = await doctorRunner({ config: snapshot.config, cwd, env });
        const summary = summarizeDoctorReport(report);
        const cacheTarget = store || globalStore;
        if (cacheTarget) {
          cacheTarget.setRuntimeCache(DOCTOR_CACHE_KEY, summary, { ttlMs: DOCTOR_CACHE_TTL_MS });
        }
        snapshot = collectWorkspaceSnapshot({ cwd, store, globalStore, env });
        if (!snapshot.runtimeSummary) {
          snapshot = {
            ...snapshot,
            runtimeSummary: summary,
            runtimeLabel: formatRuntimeLine(summary)
          };
        }
      } catch {
        // Keep fast startup even if probing fails in restricted environments
      }
    }

    if (store) {
      const deltaState = buildSessionDeltaState(snapshot);
      store.setMeta(`${SNAPSHOT_META_PREFIX}${sessionId}`, JSON.stringify(deltaState));
    }

    return formatSystemMessageResponse(buildSessionStartMessage(snapshot));
  } finally {
    if (store) {
      try {
        store.close();
      } catch {
        // Ignore close error on shutdown
      }
    }
    if (globalStore) {
      try {
        globalStore.close();
      } catch {
        // Ignore close error on shutdown
      }
    }
  }
}

async function main() {
  const rawInput = await readStdin();
  const payload = parseHookPayload(rawInput);
  const response = await handleSessionStart(payload);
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
