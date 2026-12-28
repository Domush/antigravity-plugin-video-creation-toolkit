import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, summarizeDoctorReport } from "./doctor.js";
import { assertHubAction } from "./tool-action-guard.js";
import { resolveSeriesChainIds } from "./tools-brand-axes.js";
import { readTailLogLines, resolveJobLogPath, terminateWorkerPid } from "./video-context.js";

export const SYSTEM_ACTIONS = Object.freeze([
  "doctor",
  "job_get",
  "job_list",
  "job_logs",
  "job_cancel"
]);

function parseJobMetadata(rawJson) {
  if (typeof rawJson !== "string" || !rawJson.trim()) return {};
  try {
    return JSON.parse(rawJson);
  } catch (err) {
    process.stderr.write(`[vct-system] Failed to parse job metadata_json: ${err?.message || String(err)}\n`);
    return { rawMetadata: rawJson };
  }
}

/**
 * Create the consolidated `vct_system` MCP tool handler (doctor diagnostics and background job lifecycle).
 */
export function createSystemTools({
  store,
  readStore = null,
  getCwd,
  getSessionId,
  doctorRunner
}) {
  const roStore = readStore || store;
  return {
    async vct_system({
      action = undefined,
      jobId = null,
      seriesId = null,
      videoId = null,
      tailLines = 25,
      limit = 15,
      tool = null,
      status = null
    } = {}) {
      const resolvedAction = assertHubAction("vct_system", action, SYSTEM_ACTIONS);
      const cwd = getCwd();
      const sessionId = getSessionId();

      if (resolvedAction === "doctor") {
        const start = Date.now();
        const config = roStore.getConfig(cwd, { allowMalformedConfig: true });
        const report = await doctorRunner({ config, cwd });
        const stats = roStore.getStats(cwd);
        // Global runtime cache updates intentionally share doctor summaries across workspaces;
        // roStore.recordJob is a no-op when the workspace DB is not yet open.
        roStore.setRuntimeCache(DOCTOR_CACHE_KEY, summarizeDoctorReport(report), { ttlMs: DOCTOR_CACHE_TTL_MS });
        roStore.recordJob({
          sessionId,
          worktree: cwd,
          tool: "vct_system",
          status: "ok",
          durationMs: Date.now() - start,
          metadata: { action: "doctor" }
        });
        return {
          action: "doctor",
          ...report,
          configSources: config._sources,
          workspaceStats: stats
        };
      }

      const rawTail = tailLines ?? 25;
      if (typeof rawTail !== "number" || !Number.isSafeInteger(rawTail) || rawTail < 1) {
        throw new TypeError("vct_system tailLines must be a positive integer");
      }
      const tailCount = Math.min(500, rawTail);

      if (resolvedAction === "job_list") {
        const rawLimit = limit ?? 15;
        if (typeof rawLimit !== "number" || !Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) {
          throw new TypeError("vct_system limit must be an integer between 1 and 200");
        }
        if (tool !== null && tool !== undefined && (typeof tool !== "string" || !tool.trim())) {
          throw new TypeError("vct_system tool filter must be a non-empty string when provided");
        }
        if (status !== null && status !== undefined && (typeof status !== "string" || !status.trim())) {
          throw new TypeError("vct_system status filter must be a non-empty string when provided");
        }
        const config = roStore.getConfig(cwd);
        // roStore.maybePrune is an intentional no-op on read-only views so listing status never creates a workspace DB.
        roStore.maybePrune({
          maxJobAgeDays: config.maxJobAgeDays,
          maxDatabaseSizeMB: config.maxDatabaseSizeMB
        });
        const stats = roStore.getStats(cwd);
        const jobs = roStore.listJobs({
          worktree: cwd,
          tool: tool?.trim() || null,
          status: status?.trim() || null,
          ...(seriesId ? { seriesId } : {}),
          ...(videoId ? { videoId } : {}),
          limit: rawLimit
        });
        const pointer = roStore.readWorkspacePointer(cwd);
        const activeSeriesId = pointer?.activeSeriesId ?? stats?.activeSeriesId ?? stats?.project?.active_series_id ?? "default";
        const activeVideoId = pointer?.activeVideoId ?? stats?.activeVideoId ?? stats?.project?.active_video_id ?? "default";
        const effectiveSeriesId = seriesId ?? pointer?.activeSeriesId ?? null;
        const seriesChain = effectiveSeriesId ? resolveSeriesChainIds(roStore, cwd, effectiveSeriesId) : null;
        const learnedRules = roStore.listLearnedRules({
          scope: "all",
          worktree: cwd,
          ...(effectiveSeriesId ? { seriesId: effectiveSeriesId, seriesChain } : {}),
          limit: 20
        });
        return { action: "job_list", activeSeriesId, activeVideoId, pointer, stats, config, jobs, learnedRules };
      }

      if (typeof jobId !== "number" || !Number.isSafeInteger(jobId) || jobId <= 0) {
        throw new TypeError(`vct_system action='${resolvedAction}' requires a positive integer jobId`);
      }

      const job = roStore.getJob(jobId);
      if (!job) {
        throw new Error(`Job #${jobId} not found in workspace ${cwd}`);
      }

      if (resolvedAction === "job_cancel") {
        if (job.status !== "running") {
          return {
            action: "job_cancel",
            jobId: job.id,
            cancelled: false,
            terminatedPid: null,
            job
          };
        }
        const terminated = terminateWorkerPid(job.pid);
        const createdMs = Date.parse(job.created_at);
        const durationMs = Number.isFinite(createdMs) ? Math.max(job.duration_ms || 0, Date.now() - createdMs) : (job.duration_ms || 0);
        const updated = store.updateJob(job.id, {
          status: "cancelled",
          stage: "cancelled",
          durationMs,
          metadata: {
            ...parseJobMetadata(job.metadata_json),
            cancelledAt: new Date().toISOString(),
            terminatedPid: terminated ? job.pid : null
          }
        });
        return {
          action: "job_cancel",
          jobId: job.id,
          cancelled: true,
          terminatedPid: terminated ? job.pid : null,
          job: updated || { ...job, status: "cancelled", stage: "cancelled" }
        };
      }

      const resolvedLogPath = resolveJobLogPath(cwd, job);
      const logInfo = readTailLogLines(resolvedLogPath, tailCount);
      if (resolvedAction === "job_logs") {
        return {
          action: "job_logs",
          jobId: job.id,
          seriesId: job.series_id ?? null,
          videoId: job.video_id ?? null,
          status: job.status,
          stage: job.stage ?? null,
          pid: job.pid ?? null,
          logPath: resolvedLogPath ?? null,
          tailLines: tailCount,
          totalLogLines: logInfo.totalLines,
          logLines: logInfo.lines
        };
      }

      return {
        action: "job_get",
        jobId: job.id,
        seriesId: job.series_id ?? null,
        videoId: job.video_id ?? null,
        job: {
          ...job,
          progressPct: job.progress_pct ?? null,
          outputPath: job.output_path ?? null,
          logPath: resolvedLogPath ?? null,
          heartbeatAt: job.heartbeat_at ?? null,
          metadata: parseJobMetadata(job.metadata_json)
        },
        tailLines: tailCount,
        totalLogLines: logInfo.totalLines,
        logLines: logInfo.lines
      };
    }
  };
}
