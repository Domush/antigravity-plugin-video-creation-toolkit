import { escapeMdCell, fencedBlock, formatBytes, inlineCode } from "./markdown.js";

/**
 * Format an async job enqueue response returned by any async-capable vct_* tool.
 */
export function formatAsyncJobEnqueued(toolName, result) {
  const lines = [
    `## ${toolName} (Async Job Enqueued)`,
    "",
    `- **Job ID:** ${result.jobId}`,
    `- **Status:** ${result.status || "running"}`,
    `- **PID:** ${result.pid ?? "pending"}`,
    ...(result.estimatedSec !== null && result.estimatedSec !== undefined
      ? [`- **Estimated Duration:** ~${result.estimatedSec}s`]
      : []),
    `- **Log File:** ${result.logPath ? inlineCode(result.logPath) : "_none_"}`,
    `- **Poll Tool:** ${inlineCode(`vct_system({ action: "job_get", jobId: ${result.jobId} })`)}`
  ];
  return lines.join("\n");
}

function getConfigWarnings(result) {
  const warnings = result?.configSources?.warnings ?? result?.config?._sources?.warnings;
  return Array.isArray(warnings) ? warnings.filter(Boolean) : [];
}

function formatJobTargetTag(job) {
  const seriesId = job.series_id || job.seriesId || "default";
  const videoId = job.video_id || job.videoId || "default";
  const title = job.video_title || job.videoTitle || job.metadata?.videoTitle || null;
  const tag = `[${seriesId}/${videoId}]`;
  return title ? `${tag} ${title}` : tag;
}

/**
 * Format vct_system job responses for job_list, job_get, job_logs, and job_cancel actions.
 */
export function formatStatus(result) {
  if (result.action === "job_get" || result.action === "get") {
    const job = result.job || {};
    const lines = [
      `## vct_system (Job #${job.id ?? result.jobId})`,
      "",
      `- **Tool:** ${inlineCode(job.tool || "")}`,
      `- **Target:** ${escapeMdCell(formatJobTargetTag(job))}`,
      `- **Engine:** ${job.engine ? inlineCode(job.engine) : "_none_"}`,
      `- **Status:** ${job.status || "unknown"}`,
      `- **Stage / Progress:** ${job.stage || "n/a"} (${job.progress_pct ?? job.progressPct ?? 0}%)`,
      `- **PID:** ${job.pid ?? "n/a"}`,
      `- **Duration:** ${job.duration_ms ?? 0} ms`,
      `- **Heartbeat:** ${job.heartbeat_at || job.heartbeatAt || "n/a"}`,
      `- **Output Path:** ${job.output_path || job.outputPath ? inlineCode(job.output_path || job.outputPath) : "_none_"}`,
      `- **Log Path:** ${job.log_path || job.logPath ? inlineCode(job.log_path || job.logPath) : "_none_"}`
    ];
    if (job.metadata?.error) {
      lines.push(`- **Error:** ${job.metadata.error}`);
    }
    const logLines = Array.isArray(result.logLines) ? result.logLines : [];
    if (logLines.length > 0) {
      lines.push("", `### Worker Log (last ${logLines.length} lines)`, "", fencedBlock(logLines.join("\n"), "text"));
    }
    return lines.join("\n");
  }

  if (result.action === "job_logs" || result.action === "logs") {
    const logLines = Array.isArray(result.logLines) ? result.logLines : [];
    const lines = [
      `## vct_system (Logs — Job #${result.jobId})`,
      "",
      `- **Status:** ${result.status || "unknown"} (${result.stage || "n/a"})`,
      `- **PID:** ${result.pid ?? "n/a"}`,
      `- **Log Path:** ${result.logPath ? inlineCode(result.logPath) : "_none_"}`
    ];
    if (logLines.length > 0) {
      lines.push("", fencedBlock(logLines.join("\n"), "text"));
    } else {
      lines.push("", "_No worker log output yet._");
    }
    return lines.join("\n");
  }

  if (result.action === "job_cancel" || result.action === "cancel") {
    const job = result.job || {};
    if (result.cancelled === false) {
      return [
        `## vct_system (Cancel Skipped — Job #${result.jobId})`,
        "",
        `- **Cancelled:** No (job already in terminal state ${inlineCode(job.status || "unknown")})`,
        `- **Status:** ${job.status || "unknown"}`
      ].join("\n");
    }
    return [
      `## vct_system (Cancelled — Job #${result.jobId})`,
      "",
      `- **Status:** ${job.status || "cancelled"}`,
      `- **Terminated PID:** ${result.terminatedPid ?? "none (already exited)"}`
    ].join("\n");
  }

  const { stats, jobs = [], learnedRules = [] } = result;
  const activeSeriesId =
    result.activeSeriesId || result.pointer?.activeSeriesId || stats?.activeSeriesId || stats?.project?.active_series_id || "default";
  const activeVideoId =
    result.activeVideoId || result.pointer?.activeVideoId || stats?.activeVideoId || stats?.project?.active_video_id || "default";
  const lines = [
    "## vct_system (Jobs & Status)",
    "",
    `- **Workspace:** ${inlineCode(stats.worktree)}`,
    `- **Active Series:** ${inlineCode(activeSeriesId)}`,
    `- **Active Video:** ${inlineCode(activeVideoId)}`,
    `- **Active Engine:** ${stats.project?.active_engine || result.config?.defaultEngine}`,
    `- **Profile:** ${stats.hasProfile ? `Configured${stats.activeBundle ? ` (${stats.activeBundle})` : ""}` : "Not configured"}`,
    `- **Total Jobs:** ${stats.totalJobs}`,
    `- **Learned Rules:** ${stats.totalRules}`,
    `- **Database:** ${inlineCode(stats.dbPath)} (${formatBytes(stats.dbSizeBytes)})`
  ];
  if (jobs.length > 0) {
    lines.push(
      "",
      "### Recent Jobs",
      "",
      "| ID | Target | Tool | Engine | Status | Stage | Duration | Created |",
      "| :---: | :--- | :--- | :--- | :---: | :--- | :---: | :--- |",
      ...jobs.map(
        (j) =>
          `| ${j.id} | ${escapeMdCell(formatJobTargetTag(j))} | ${inlineCode(j.tool)} | ${escapeMdCell(j.engine)} | ${escapeMdCell(j.status)} | ${escapeMdCell(j.stage)} | ${j.duration_ms} ms | ${escapeMdCell(j.created_at)} |`
      )
    );
  }
  if (learnedRules.length > 0) {
    lines.push(
      "",
      "### Active Learned Rules",
      "",
      ...learnedRules.slice(0, 5).map((r) => `- [${r.category}] ${r.rule_text}`)
    );
  }
  const configWarnings = getConfigWarnings(result);
  if (configWarnings.length > 0) {
    lines.push("", "### Config Warnings", "", ...configWarnings.map((w) => `- ${w}`));
  }
  return lines.join("\n");
}
