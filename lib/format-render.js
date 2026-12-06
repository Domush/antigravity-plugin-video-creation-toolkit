import { escapeMdCell, fencedBlock, inlineCode } from "./markdown.js";

/**
 * Format vct_route output into concise Markdown.
 */
export function formatRoute(result) {
  if (result.action === "list_presets") {
    const presets = Array.isArray(result.presets) ? result.presets : [];
    const lines = [
      "## vct_route (Presets)",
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
            `| ${inlineCode(p.id)} | ${escapeMdCell(p.category)} | ${escapeMdCell(p.engine || "brand")} | ${escapeMdCell(p.name)} |`
        )
      );
    }
    return lines.join("\n");
  }

  if (result.action === "get_preset") {
    const p = result.preset;
    return [
      `## vct_route (${p.id})`,
      "",
      `- **Category:** ${p.category}`,
      `- **Name:** ${p.name}`,
      ...(p.engine ? [`- **Engine:** ${inlineCode(p.engine)}`] : []),
      "",
      fencedBlock(JSON.stringify(p, null, 2), "json")
    ].join("\n");
  }

  const lines = [
    "## vct_route (Recommendation)",
    "",
    `- **Primary Engine:** ${inlineCode(result.primaryEngine)} (${result.runtimeAvailable === true ? "Ready" : result.runtimeAvailable === false ? "Unavailable" : "Unknown"})`,
    `- **Reason:** ${result.routingReason}`,
    `- **Aspect Ratio:** ${result.aspectRatio}`,
    `- **Suggested Brand Template:** ${inlineCode(result.suggestedBrandTemplate)}`
  ];

  if (result.runtimeAvailable === false) {
    if (result.fallbackEngine) {
      lines.push(`- **Available Fallback Engine:** ${inlineCode(result.fallbackEngine)}`);
    }
    if (result.installHint) {
      lines.push(`- **Install Hint:** ${inlineCode(result.installHint)}`);
    }
  }

  if (Array.isArray(result.stylePresets) && result.stylePresets.length > 0) {
    lines.push(
      "",
      "### Matched Style Presets",
      "",
      ...result.stylePresets.map((s) => `- ${inlineCode(s.id)} (${s.engine}) — ${s.summary}`)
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
