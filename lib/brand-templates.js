import { getPreset, listPresets, loadBrandTemplatesMap } from "./presets.js";

export const BRAND_TEMPLATES = loadBrandTemplatesMap();

/**
 * Return a fresh defensive copy of a starter brand template by ID, or null if unknown.
 */
export function getBrandTemplate(templateId) {
  if (typeof templateId !== "string" || templateId.trim().length === 0) {
    throw new TypeError("getBrandTemplate requires a non-empty templateId string");
  }
  const found = getPreset(templateId.trim(), { category: "brand-template" });
  if (!found) return null;
  delete found.category;
  return found;
}

/**
 * List defensive copies of all starter brand templates.
 */
export function listBrandTemplates() {
  return listPresets({ category: "brand-template" }).map((tpl) => {
    delete tpl.category;
    return tpl;
  });
}

/**
 * Render a brand design system object to human-readable Markdown.
 */
export function renderBrandMarkdown(brand) {
  const colors = brand.colors || {};
  const fonts = brand.fonts || {};
  const captions = brand.captions || {};
  const pacing = brand.pacing || {};
  const sfx = brand.sfx || {};

  return [
    `# Brand Design System: ${brand.name || "Custom Brand"}`,
    "",
    `- **Template ID:** ${brand.id || "custom"}`,
    `- **Aspect Ratio / Resolution:** ${brand.aspectRatio || "16:9"} (${brand.resolution || "1920x1080"} @ ${brand.fps || 30} fps)`,
    "",
    "## Color Palette",
    ...Object.entries(colors).map(([k, v]) => `- **${k}:** \`${v}\``),
    "",
    "## Typography",
    ...Object.entries(fonts).map(([k, v]) => `- **${k}:** ${v}`),
    "",
    "## Captions & Pacing",
    ...Object.entries(captions).map(([k, v]) => `- **captions.${k}:** ${String(v)}`),
    ...Object.entries(pacing).map(([k, v]) => `- **pacing.${k}:** ${String(v)}`),
    "",
    "## Sound Design Levels",
    ...Object.entries(sfx).map(([k, v]) => `- **sfx.${k}:** ${String(v)}`)
  ].join("\n") + "\n";
}

/**
 * Render learned editing rules to a Markdown file.
 */
export function renderLearnedRulesMarkdown(rules, title) {
  const lines = [`# ${title}`, ""];
  if (rules.length === 0) {
    lines.push("_No learned editing rules recorded yet._");
  } else {
    for (const r of rules) {
      const ts = r.timestamp_ref ? ` (${r.timestamp_ref})` : "";
      const date = String(r.created_at || "").slice(0, 10);
      lines.push(`- **[${date}] [${r.category}]${ts}** — ${r.rule_text}`);
    }
  }
  return lines.join("\n") + "\n";
}
