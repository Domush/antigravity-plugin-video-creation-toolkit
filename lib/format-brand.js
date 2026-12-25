import { escapeMdCell, fencedBlock, inlineCode } from "./markdown.js";
import { AXIS_NAMES } from "./profile-schema.js";

function formatScopeLabel(result) {
  if (!result?.scope) return null;
  if (result.scope === "series") {
    return `series:${result.seriesId || "default"}`;
  }
  if (result.scope === "video") {
    return `video:${result.videoId || "default"}`;
  }
  return String(result.scope);
}

function formatProvenanceSummary(provenance) {
  if (!provenance || typeof provenance !== "object") return null;
  const counts = new Map();
  const entries = Object.entries(provenance);
  const values = entries.map(([, v]) => v);
  const isAxisGrouped =
    entries.length > 0 &&
    entries.every(([k, v]) => AXIS_NAMES.includes(k) && v && typeof v === "object" && !Array.isArray(v)) &&
    entries.some(([, v]) => !("source" in v && "label" in v && Object.keys(v).length === 2));
  const recordSource = (src) => {
    const label = typeof src === "string" ? src : (src?.label || src?.source || "unknown");
    counts.set(label, (counts.get(label) || 0) + 1);
  };
  if (isAxisGrouped) {
    for (const axisMap of values) {
      if (!axisMap || typeof axisMap !== "object") continue;
      for (const src of Object.values(axisMap)) recordSource(src);
    }
  } else {
    for (const src of values) recordSource(src);
  }
  if (counts.size === 0) return null;
  return [...counts.entries()].map(([label, count]) => `${inlineCode(label)} (${count})`).join(", ");
}

function pushScopeAndProvenanceLines(lines, result) {
  const scopeLabel = formatScopeLabel(result);
  if (scopeLabel) {
    lines.push(`- **Scope:** ${inlineCode(scopeLabel)}`);
  }
  const provSummary = formatProvenanceSummary(result.provenance);
  if (provSummary) {
    lines.push(`- **Provenance:** ${provSummary}`);
  }
}

/**
 * Format vct_brand output (5-axis profile, catalog, themes, clone_style, export_hyperframes) into concise Markdown.
 */
export function formatBrand(result) {
  if (result.action === "axes_list") {
    return [
      "## vct_brand (5-Axis Catalog)",
      "",
      `- **Formats (${(result.formats || []).length}):** ${(result.formats || []).map((x) => inlineCode(x.id)).join(", ")}`,
      `- **Built-in Themes (${(result.themes || []).length}):** ${(result.themes || []).map((x) => inlineCode(x.id)).join(", ")}`,
      `- **Installed Themes (${(result.installedThemes || []).length}):** ${(result.installedThemes || []).map((x) => inlineCode(x.slug)).join(", ") || "_none_"}`,
      `- **Mediums (${(result.mediums || []).length}):** ${(result.mediums || []).map((x) => inlineCode(x.id)).join(", ")}`,
      `- **Editorials (${(result.editorials || []).length}):** ${(result.editorials || []).map((x) => inlineCode(x.id)).join(", ")}`,
      `- **Bundles (${(result.bundles || []).length}):** ${(result.bundles || []).map((x) => inlineCode(x.id)).join(", ")}`
    ].join("\n");
  }

  if (result.action === "bundle_list") {
    return [
      "## vct_brand (Starter Bundles)",
      "",
      "| Bundle ID | Name | Format | Theme | Medium | Editorial |",
      "| :--- | :--- | :--- | :--- | :--- | :--- |",
      ...(result.bundles || []).map(
        (b) =>
          `| ${inlineCode(b.id)} | ${escapeMdCell(b.name)} | ${inlineCode(b.format)} | ${inlineCode(b.theme)} | ${inlineCode(b.medium)} | ${inlineCode(b.editorial)} |`
      )
    ].join("\n");
  }

  if (result.action === "theme_catalog") {
    const items = Array.isArray(result.items) ? result.items : [];
    const lines = [
      "## vct_brand (Theme Catalog)",
      "",
      `- **Source Filter:** ${inlineCode(result.source || "all")}`,
      `- **Count:** ${result.count ?? items.length}`
    ];
    if (result.query) lines.push(`- **Query:** ${inlineCode(result.query)}`);
    if (items.length > 0) {
      lines.push(
        "",
        "| Slug | Source | Location | Name |",
        "| :--- | :--- | :--- | :--- |",
        ...items.slice(0, 60).map(
          (i) => `| ${inlineCode(i.slug || i.id)} | ${escapeMdCell(i.source)} | ${escapeMdCell(i.location || "")} | ${escapeMdCell(i.name || "")} |`
        )
      );
    }
    if (Array.isArray(result.warnings) && result.warnings.length > 0) {
      lines.push("", "### Warnings", "", ...result.warnings.map((w) => `- ${w}`));
    }
    return lines.join("\n");
  }

  if (result.action === "install_theme") {
    const lines = [
      `## vct_brand (Install Theme: ${result.slug})`,
      "",
      `- **Source:** ${inlineCode(result.source)}`,
      `- **Confidence:** ${result.confidence || "unknown"} (${result.confidenceScore ?? "n/a"})`,
      `- **Needs Confirmation:** ${result.needsConfirmation ? "Yes (profile unchanged)" : "No"}`,
      `- **Applied to Profile:** ${result.appliedToProfile ? "Yes" : "No"}`,
      `- **Installed Path:** ${result.installedPath ? inlineCode(result.installedPath) : "_not written_"}`
    ];
    pushScopeAndProvenanceLines(lines, result);
    if (result.fontAudit) {
      const status = result.fontAudit.status || (Array.isArray(result.fontAudit.slots) ? `${result.fontAudit.slots.length} slot(s)` : "checked");
      lines.push(`- **Font Audit:** ${status}`);
    }
    if (Array.isArray(result.warnings) && result.warnings.length > 0) {
      lines.push("", "### Warnings", "", ...result.warnings.map((w) => `- ${w}`));
    }
    return lines.join("\n");
  }

  if (result.action === "get") {
    const lines = [
      "## vct_brand",
      "",
      `- **Configured:** ${result.configured ? "Yes" : "No"}`,
      `- **Worktree:** ${inlineCode(result.worktree)}`
    ];
    pushScopeAndProvenanceLines(lines, result);
    if (result.configured && result.profile) {
      const fmt = result.profile.format || {};
      lines.push(
        `- **Source:** ${result.source}`,
        `- **Profile:** ${result.profile.name || "Custom"} (${fmt.resolution || "n/a"} @ ${fmt.fps || "n/a"} fps)`,
        `- **Active Bundle:** ${result.activeBundle ? inlineCode(result.activeBundle) : "_none_"}`,
        `- **Axes:** format=${inlineCode(fmt.id || "custom")}, theme=${inlineCode(result.profile.theme?.id || result.profile.theme?.source || "custom")}, medium=${inlineCode(result.profile.medium?.id || "custom")}, editorial=${inlineCode(result.profile.editorial?.id || "custom")}`,
        `- **Learned Rules Active:** ${result.learnedRulesCount ?? 0}`,
        "",
        fencedBlock(JSON.stringify(result.profile, null, 2), "json")
      );
    } else {
      lines.push(`- **Available Starter Bundles:** ${(result.bundlesAvailable || []).map((t) => inlineCode(t)).join(", ")}`);
    }
    return lines.join("\n");
  }

  if (result.action === "clone_style") {
    const agg = result.styleProbe?.aggregate || {};
    const hints = result.styleProbe?.extractedAxes?.mediumHints || null;
    const lines = [
      "## vct_brand (Cloned Style)",
      "",
      `- **Videos Analyzed:** ${result.styleProbe?.videoCount ?? 0}`,
      `- **Applied Axes:** ${(result.appliedAxes || []).map((a) => inlineCode(a)).join(", ")}`,
      `- **Resolution / Aspect:** ${agg.resolution || "?"} (${agg.aspectRatio || "?"}) @ ${agg.fps ?? "?"} fps`,
      `- **Pacing:** ${agg.avgCutsPerMinute ?? 0} cuts/min (avg shot ${agg.avgShotSeconds ?? 0}s)`,
      `- **Profile JSON:** ${result.profilePath ? inlineCode(result.profilePath) : "_memory only_"}`,
      `- **Profile Markdown:** ${result.markdownPath ? inlineCode(result.markdownPath) : "_none_"}`
    ];
    if (hints) {
      lines.push(`- **Medium Hints:** ${hints.cadence}, ${hints.brightness}, ${hints.saturation} (${(hints.tags || []).join(", ")})`);
    }
    if (Array.isArray(agg.contactSheetPaths) && agg.contactSheetPaths.length > 0) {
      lines.push(`- **Reference Sheets:** ${agg.contactSheetPaths.map((p) => inlineCode(p)).join(", ")}`);
    }
    lines.push("", fencedBlock(JSON.stringify(result.profile, null, 2), "json"));
    return lines.join("\n");
  }

  if (result.action === "export_hyperframes") {
    const vars = Array.isArray(result.variables) ? result.variables : [];
    const lines = [
      "## vct_brand (HyperFrames Composition Variables)",
      "",
      `- **Composition ID:** ${inlineCode(result.compositionId || "main")}`,
      `- **Canvas:** ${result.width}x${result.height} (${result.durationSec}s)`,
      `- **Variables Exported:** ${result.variableCount ?? vars.length}`,
      `- **Output File:** ${result.outPath ? inlineCode(result.outPath) : "_preview only (not written)_"}`,
      ""
    ];
    if (vars.length > 0) {
      lines.push(
        "| Variable ID | Type | Label | Default |",
        "| :--- | :--- | :--- | :--- |",
        ...vars.map(
          (v) =>
            `| ${inlineCode(v.id)} | ${escapeMdCell(v.type)} | ${escapeMdCell(v.label)} | ${inlineCode(String(v.default ?? ""))} |`
        ),
        ""
      );
    }
    if (result.css) {
      lines.push("### CSS Custom Properties", "", fencedBlock(result.css, "css"));
    }
    return lines.join("\n");
  }

  const lines = [
    `## vct_brand (${result.action})`,
    "",
    `- **Profile JSON:** ${result.profilePath ? inlineCode(result.profilePath) : "_memory only_"}`,
    `- **Profile Markdown:** ${result.markdownPath ? inlineCode(result.markdownPath) : "_none_"}`,
    `- **Updated:** ${result.updatedAt}`
  ];
  pushScopeAndProvenanceLines(lines, result);
  lines.push("", fencedBlock(JSON.stringify(result.profile, null, 2), "json"));
  return lines.join("\n");
}
