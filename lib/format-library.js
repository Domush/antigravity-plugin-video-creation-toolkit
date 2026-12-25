import { escapeMdCell, fencedBlock, inlineCode } from "./markdown.js";

function summarizeOverrideAxes(overrides) {
  if (!overrides || typeof overrides !== "object") return "_none_";
  const axes = Object.keys(overrides).filter(
    (k) => overrides[k] && typeof overrides[k] === "object" && Object.keys(overrides[k]).length > 0
  );
  return axes.length > 0 ? axes.map((a) => inlineCode(a)).join(", ") : "_none_";
}

function summarizeProvenanceCounts(provenance) {
  if (!provenance || typeof provenance !== "object") return [];
  const counts = new Map();
  for (const axisMap of Object.values(provenance)) {
    if (!axisMap || typeof axisMap !== "object") continue;
    for (const src of Object.values(axisMap)) {
      const label = typeof src === "string" ? src : (src?.label || src?.source || "unknown");
      counts.set(label, (counts.get(label) || 0) + 1);
    }
  }
  return [...counts.entries()].map(([label, count]) => `${inlineCode(label)} (${count})`);
}

/**
 * Format vct_library results into concise Markdown for the agent.
 */
export function formatLibrary(result) {
  const { action } = result;

  if (action === "series_list") {
    const items = Array.isArray(result.series) ? result.series : [];
    const lines = [
      "## vct_library (Series List)",
      "",
      `- **Worktree:** ${inlineCode(result.worktree)}`,
      `- **Active Pointer:** ${inlineCode(`${result.activeSeriesId}/${result.activeVideoId}`)}`,
      `- **Count:** ${result.count ?? items.length}`
    ];
    if (items.length === 0) {
      lines.push("", "_No series found._");
    } else {
      lines.push(
        "",
        "| ID | Name | Extends | Status | Overrides |",
        "| :--- | :--- | :--- | :---: | :--- |",
        ...items.map(
          (s) =>
            `| ${inlineCode(s.id)}${s.id === result.activeSeriesId ? " *" : ""} | ${escapeMdCell(s.name)} | ${s.extends ? inlineCode(s.extends) : "_workspace_"} | ${escapeMdCell(s.status)} | ${summarizeOverrideAxes(s.profileOverrides)} |`
        )
      );
    }
    return lines.join("\n");
  }

  if (action === "series_get" || action === "series_create" || action === "series_update" || action === "series_archive") {
    const s = result.series || {};
    const lines = [
      `## vct_library (${action})`,
      "",
      `- **Series ID:** ${inlineCode(s.id || "")}`,
      `- **Name:** ${s.name || ""}`,
      `- **Extends:** ${s.extends ? inlineCode(s.extends) : "_workspace_"}`,
      `- **Status:** ${s.status || "active"}`,
      `- **Override Axes:** ${summarizeOverrideAxes(s.profileOverrides)}`
    ];
    if (s.description) lines.push(`- **Description:** ${s.description}`);
    if (result.isActive !== undefined) lines.push(`- **Active:** ${result.isActive ? "Yes" : "No"}`);
    if (s.profileOverrides && Object.keys(s.profileOverrides).length > 0) {
      lines.push("", fencedBlock(JSON.stringify(s.profileOverrides, null, 2), "json"));
    }
    return lines.join("\n");
  }

  if (action === "video_list") {
    const items = Array.isArray(result.videos) ? result.videos : [];
    const lines = [
      "## vct_library (Video List)",
      "",
      `- **Worktree:** ${inlineCode(result.worktree)}`,
      `- **Active Pointer:** ${inlineCode(`${result.activeSeriesId}/${result.activeVideoId}`)}`,
      ...(result.seriesFilter ? [`- **Series Filter:** ${inlineCode(result.seriesFilter)}`] : []),
      `- **Count:** ${result.count ?? items.length}`
    ];
    if (items.length === 0) {
      lines.push("", "_No videos found._");
    } else {
      lines.push(
        "",
        "| ID | Series | Title | Status | Source Cut | Overrides |",
        "| :--- | :--- | :--- | :---: | :--- | :--- |",
        ...items.map(
          (v) =>
            `| ${inlineCode(v.id)}${v.id === result.activeVideoId ? " *" : ""} | ${inlineCode(v.seriesId)} | ${escapeMdCell(v.title)} | ${escapeMdCell(v.status)} | ${v.sourceVideoId ? inlineCode(v.sourceVideoId) : "_none_"} | ${summarizeOverrideAxes(v.profileOverrides)} |`
        )
      );
    }
    return lines.join("\n");
  }

  if (action === "video_get" || action === "video_create" || action === "video_update" || action === "video_archive") {
    const v = result.video || {};
    const lines = [
      `## vct_library (${action})`,
      "",
      `- **Video ID:** ${inlineCode(v.id || "")}`,
      `- **Series ID:** ${inlineCode(v.seriesId || "")}`,
      `- **Title:** ${v.title || ""}`,
      `- **Status:** ${v.status || "draft"}`,
      `- **Source Video:** ${v.sourceVideoId ? inlineCode(v.sourceVideoId) : "_none_"}`,
      `- **Media Refs:** ${Array.isArray(v.sourceMediaRefs) ? v.sourceMediaRefs.length : 0}`,
      `- **Override Axes:** ${summarizeOverrideAxes(v.profileOverrides)}`
    ];
    if (result.paths?.relativeVideoDir) lines.push(`- **Directory:** ${inlineCode(result.paths.relativeVideoDir)}`);
    if (result.isActive !== undefined) lines.push(`- **Active:** ${result.isActive ? "Yes" : "No"}`);
    if (v.profileOverrides && Object.keys(v.profileOverrides).length > 0) {
      lines.push("", fencedBlock(JSON.stringify(v.profileOverrides, null, 2), "json"));
    }
    return lines.join("\n");
  }

  if (action === "video_select") {
    return [
      "## vct_library (video_select)",
      "",
      `- **Active Series:** ${inlineCode(result.activeSeriesId)}`,
      `- **Active Video:** ${inlineCode(result.activeVideoId)}`,
      `- **Title:** ${result.video?.title || ""}`,
      ...(result.paths?.relativeVideoDir ? [`- **Directory:** ${inlineCode(result.paths.relativeVideoDir)}`] : [])
    ].join("\n");
  }

  if (action === "video_move") {
    return [
      "## vct_library (video_move)",
      "",
      `- **Moved:** ${result.moved ? "Yes" : "No (already in target series)"}`,
      `- **Video ID:** ${inlineCode(result.video?.id || "")}`,
      `- **From Series:** ${inlineCode(result.previousSeriesId)}`,
      `- **To Series:** ${inlineCode(result.targetSeriesId)}`,
      `- **Rewritten Jobs:** ${result.rewrittenJobs ?? 0}`,
      ...(result.paths?.relativeVideoDir ? [`- **Directory:** ${inlineCode(result.paths.relativeVideoDir)}`] : [])
    ].join("\n");
  }

  if (action === "video_spawn_cut") {
    const v = result.video || {};
    const refs = Array.isArray(result.sourceMediaRefs) ? result.sourceMediaRefs : [];
    return [
      "## vct_library (video_spawn_cut)",
      "",
      `- **New Cut Video:** ${inlineCode(v.id || "")} (${v.title || ""})`,
      `- **Series ID:** ${inlineCode(v.seriesId || "")}`,
      `- **Source Video:** ${inlineCode(result.sourceVideo?.id || v.sourceVideoId || "")}`,
      `- **Read-Only Media Refs:** ${refs.length}`,
      `- **Copied Script:** ${result.copiedScript ? "Yes" : "No"}`,
      `- **Copied Storyboard:** ${result.copiedStoryboard ? "Yes" : "No"}`,
      `- **Override Axes:** ${summarizeOverrideAxes(v.profileOverrides)}`,
      ...(result.paths?.relativeVideoDir ? [`- **Directory:** ${inlineCode(result.paths.relativeVideoDir)}`] : [])
    ].join("\n");
  }

  if (action === "resolve_profile") {
    const chain = Array.isArray(result.inheritanceChain) ? result.inheritanceChain : [];
    const provSummary = summarizeProvenanceCounts(result.provenance);
    const lines = [
      "## vct_library (resolve_profile)",
      "",
      `- **Series:** ${result.series?.id ? inlineCode(result.series.id) : "_none_"}`,
      `- **Video:** ${result.video?.id ? inlineCode(result.video.id) : "_none_"}`,
      `- **Inheritance Chain:** ${chain.map((c) => inlineCode(c)).join(" -> ") || "_workspace_"}`,
      ...(provSummary.length > 0 ? [`- **Provenance Summary:** ${provSummary.join(", ")}`] : []),
      "",
      fencedBlock(JSON.stringify(result.profile, null, 2), "json")
    ];
    return lines.join("\n");
  }

  return `## vct_library (${action})\n\n${fencedBlock(JSON.stringify(result, null, 2), "json")}`;
}
