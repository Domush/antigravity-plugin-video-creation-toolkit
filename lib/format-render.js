import { escapeMdCell, fencedBlock, inlineCode } from "./markdown.js";

/**
 * Format vct_storyboard routing/preset/registry output into concise Markdown.
 */
export function formatRoute(result) {
  if (result.action === "preset_list" || result.action === "list_presets") {
    const presets = Array.isArray(result.presets) ? result.presets : [];
    const lines = [
      "## vct_storyboard (Presets)",
      "",
      `- **Count:** ${presets.length}`,
      ""
    ];
    if (presets.length === 0) {
      lines.push("_No matching presets found._");
    } else {
      lines.push(
        "| ID | Category | Engine | Name |",
        "| :--- | :--- | :--- | :--- |",
        ...presets.map(
          (p) =>
            `| ${inlineCode(p.id)} | ${escapeMdCell(p.category)} | ${escapeMdCell(p.engine || p.category)} | ${escapeMdCell(p.name)} |`
        )
      );
    }
    return lines.join("\n");
  }

  if (result.action === "preset_get" || result.action === "get_preset") {
    const p = result.preset;
    return [
      `## vct_storyboard (${p.id})`,
      "",
      `- **Category:** ${p.category}`,
      `- **Name:** ${p.name}`,
      ...(p.engine ? [`- **Engine:** ${inlineCode(p.engine)}`] : []),
      "",
      fencedBlock(JSON.stringify(p, null, 2), "json")
    ].join("\n");
  }

  if (result.action === "registry_search") {
    const items = Array.isArray(result.items) ? result.items : [];
    const lines = [
      "## vct_storyboard (HyperFrames Registry Search)",
      "",
      `- **Tier:** ${inlineCode(result.tier || "words")}`,
      `- **Matches:** ${result.totalMatches ?? items.length} (showing ${result.returned ?? items.length})`
    ];
    if (result.meta?.catalogTotal !== null && result.meta?.catalogTotal !== undefined) {
      lines.push(`- **Catalog Total:** ${result.meta.catalogTotal}`);
    }
    if (result.meta?.query) lines.push(`- **Query:** ${inlineCode(result.meta.query)}`);
    if (result.meta?.type) lines.push(`- **Type:** ${inlineCode(result.meta.type)}`);
    if (result.meta?.tag) lines.push(`- **Tag:** ${inlineCode(result.meta.tag)}`);
    lines.push("");

    if (items.length === 0) {
      lines.push("_No matching HyperFrames registry items found._");
      if (result.reportGap) {
        lines.push("", `- **Report Gap:** ${inlineCode(result.reportGap)}`);
      }
    } else {
      lines.push(
        "| Name | Type | Tags | Summary |",
        "| :--- | :--- | :--- | :--- |",
        ...items.map((item) => {
          const itemName = item?.name || item?.id || "";
          const itemType = item?.type || "item";
          const itemTags = Array.isArray(item?.tags) ? item.tags.join(", ") : "";
          const itemSummary = item?.description || item?.title || item?.summary || "";
          return `| ${inlineCode(itemName)} | ${escapeMdCell(itemType)} | ${escapeMdCell(itemTags)} | ${escapeMdCell(itemSummary)} |`;
        })
      );
    }

    if (Array.isArray(result.meta?.warnings) && result.meta.warnings.length > 0) {
      lines.push("", "### Notes", "", ...result.meta.warnings.map((w) => `- ${w}`));
    }
    return lines.join("\n");
  }

  if (result.action === "registry_add") {
    const names = Array.isArray(result.names) ? result.names : [];
    const files = Array.isArray(result.files) ? result.files : [];
    const lines = [
      "## vct_storyboard (HyperFrames Registry Install)",
      "",
      `- **Items:** ${names.map((n) => inlineCode(n)).join(", ") || "_none_"}`,
      `- **Project Directory:** ${inlineCode(result.projectDir || "")}`,
      `- **Files Written:** ${files.length}`
    ];
    for (const fileEntry of files) {
      if (typeof fileEntry === "string") {
        lines.push(`  - ${inlineCode(fileEntry)}`);
      } else if (fileEntry && typeof fileEntry === "object") {
        const filePath = fileEntry.path || fileEntry.file || "";
        const status = fileEntry.status || (fileEntry.overwritten ? "overwritten" : fileEntry.skipped ? "skipped" : "");
        lines.push(`  - ${inlineCode(filePath)}${status ? ` (${status})` : ""}`);
      }
    }
    if (Array.isArray(result.dependencies) && result.dependencies.length > 0) {
      lines.push(`- **Dependencies:** ${result.dependencies.map((d) => inlineCode(d)).join(", ")}`);
    }
    if (result.snippet) {
      lines.push("", "### Mount Snippet", "", fencedBlock(String(result.snippet), "html"));
    }
    return lines.join("\n");
  }

  const lines = [
    "## vct_storyboard (Route Recommendation)",
    "",
    `- **Primary Engine:** ${inlineCode(result.primaryEngine)} (${result.runtimeAvailable === true ? "Ready" : result.runtimeAvailable === false ? "Unavailable" : "Unknown"})`,
    `- **Reason:** ${result.routingReason}`,
    `- **Aspect Ratio:** ${result.aspectRatio}`,
    `- **Suggested Bundle:** ${inlineCode(result.suggestedBundle || "creator")}`,
    ...(result.primaryMedium ? [`- **Primary Medium:** ${inlineCode(result.primaryMedium.id)} (${result.primaryMedium.runtime})`] : []),
    ...(result.fallbackMediumId ? [`- **Fallback Medium:** ${inlineCode(result.fallbackMediumId)}`] : []),
    ...(result.resolvedTheme ? [`- **Resolved Theme:** ${inlineCode(result.resolvedTheme.slug || result.resolvedTheme.theme?.id)} (${result.resolvedTheme.source})`] : [])
  ];

  if (Array.isArray(result.runtimeWarnings) && result.runtimeWarnings.length > 0) {
    lines.push("", "### Runtime Warnings", "", ...result.runtimeWarnings.map((w) => `- ${w}`));
  }

  if (result.registryHint) {
    lines.push(`- **HyperFrames Registry:** ${result.registryHint}`);
  }

  if (result.runtimeAvailable === false) {
    if (result.fallbackEngine) {
      lines.push(`- **Available Fallback Engine:** ${inlineCode(result.fallbackEngine)}`);
    }
    if (result.installHint) {
      lines.push(`- **Install Hint:** ${inlineCode(result.installHint)}`);
    }
  }

  if (Array.isArray(result.matchedMediums) && result.matchedMediums.length > 0) {
    lines.push(
      "",
      "### Matched Mediums",
      "",
      ...result.matchedMediums.map((m) => `- ${inlineCode(m.id)} (${m.engine} / ${m.runtime}) — ${m.description}`)
    );
  }

  if (Array.isArray(result.shotPresets) && result.shotPresets.length > 0) {
    lines.push(
      "",
      "### Matched Shot Presets",
      "",
      ...result.shotPresets.map((s) => `- ${inlineCode(s.id)} (${s.engine}, ${s.defaultDurationSec}s) — ${s.summary}`)
    );
  }

  if (Array.isArray(result.recommendedPipeline) && result.recommendedPipeline.length > 0) {
    lines.push(
      "",
      "### Recommended Pipeline",
      "",
      ...result.recommendedPipeline.map(
        (step, idx) => `${idx + 1}. ${inlineCode(step.tool)}${step.required ? " (required)" : ""} — ${step.reason}`
      )
    );
  }

  return lines.join("\n");
}

/**
 * Format vct_render output into concise Markdown.
 */
export function formatRender(result) {
  const lines = [
    "## vct_render",
    "",
    `- **Engine:** ${inlineCode(result.engine)}`,
    `- **Mode:** ${result.isSmokeTest ? `Smoke Test (${result.previewSeconds}s)` : result.previewSeconds ? `Preview (${result.previewSeconds}s)` : "Full Render"}`,
    `- **Resolution / FPS:** ${result.resolution} @ ${result.fps} fps`,
    `- **Output:** ${inlineCode(result.outPath)}`,
    `- **Duration:** ${result.durationMs} ms`
  ];
  if (result.commandPreview) {
    lines.push(`- **Command:** ${inlineCode(result.commandPreview)}`);
  }
  if (result.jianying?.draftDir) {
    lines.push(
      `- **JianYing Draft:** ${inlineCode(result.jianying.draftDir)}`,
      `- **Draft Content JSON:** ${inlineCode(result.jianying.draftContentPath)}`
    );
  }
  return lines.join("\n");
}
