import { VALID_TTS_BACKENDS, VALID_TTS_QUANTIZATIONS } from "./config.js";
import { getPreset, listPresets, loadBrandTemplatesMap } from "./presets.js";
import {
  getAudienceProfile,
  normalizeLanguageCode,
  normalizeTargetAudience
} from "./script-linter.js";

export const BRAND_TEMPLATES = loadBrandTemplatesMap();

const VALID_DETAIL_LEVELS = new Set(["concise", "balanced", "deep-dive"]);

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Validate brand.script and brand.voiceover configuration fail-fast.
 */
export function validateBrandScriptAndVoiceover(brand, context = "brand") {
  if (!isPlainObject(brand)) {
    throw new TypeError(`${context} must be a plain object`);
  }

  if (brand.maxDurationSec !== undefined && brand.maxDurationSec !== null) {
    if (typeof brand.maxDurationSec !== "number" || !Number.isFinite(brand.maxDurationSec) || brand.maxDurationSec <= 0) {
      throw new TypeError(`${context}.maxDurationSec must be a positive finite number or null`);
    }
  }

  if (brand.script !== undefined) {
    if (!isPlainObject(brand.script)) {
      throw new TypeError(`${context}.script must be a plain object`);
    }
    const s = brand.script;
    if (s.targetWpm !== undefined && s.targetWpm !== null) {
      if (typeof s.targetWpm !== "number" || !Number.isFinite(s.targetWpm) || s.targetWpm < 60 || s.targetWpm > 300) {
        throw new TypeError(`${context}.script.targetWpm must be a finite number between 60 and 300`);
      }
    }
    if (s.detailLevel !== undefined && s.detailLevel !== null) {
      if (typeof s.detailLevel !== "string" || !VALID_DETAIL_LEVELS.has(s.detailLevel.trim())) {
        throw new TypeError(`${context}.script.detailLevel must be one of: concise, balanced, deep-dive`);
      }
    }
    s.targetAudience = normalizeTargetAudience(s.targetAudience, `${context}.script.targetAudience`);
    if (s.language !== undefined && s.language !== null) {
      s.language = normalizeLanguageCode(s.language, `${context}.script.language`);
    }
    if (s.forbiddenPhrases !== undefined && s.forbiddenPhrases !== null) {
      if (!Array.isArray(s.forbiddenPhrases) || s.forbiddenPhrases.some((p) => typeof p !== "string" || !p.trim())) {
        throw new TypeError(`${context}.script.forbiddenPhrases must be an array of non-empty strings`);
      }
    }
  }

  if (brand.voiceover !== undefined) {
    if (!isPlainObject(brand.voiceover)) {
      throw new TypeError(`${context}.voiceover must be a plain object`);
    }
    const v = brand.voiceover;
    if (v.quantization !== undefined && v.quantization !== null) {
      if (typeof v.quantization !== "string" || !VALID_TTS_QUANTIZATIONS.has(v.quantization.trim().toLowerCase())) {
        throw new TypeError(`${context}.voiceover.quantization must be one of: auto, q8_0, bf16`);
      }
    }
    if (v.backend !== undefined && v.backend !== null) {
      if (typeof v.backend !== "string" || !VALID_TTS_BACKENDS.has(v.backend.trim().toLowerCase())) {
        throw new TypeError(`${context}.voiceover.backend must be one of: auto, vulkan, cpu, metal`);
      }
    }

    const hasRefAudio = v.referenceAudio !== undefined && v.referenceAudio !== null;
    const hasRefText = v.referenceText !== undefined && v.referenceText !== null;
    if (hasRefAudio && (typeof v.referenceAudio !== "string" || !v.referenceAudio.trim())) {
      throw new TypeError(`${context}.voiceover.referenceAudio must be a non-empty file path string or null`);
    }
    if (hasRefText && (typeof v.referenceText !== "string" || !v.referenceText.trim())) {
      throw new TypeError(`${context}.voiceover.referenceText must be a non-empty transcript string or null`);
    }
    if (hasRefAudio && !hasRefText) {
      throw new TypeError(`${context}.voiceover.referenceText is required when ${context}.voiceover.referenceAudio is set`);
    }
    if (hasRefText && !hasRefAudio) {
      throw new TypeError(`${context}.voiceover.referenceAudio is required when ${context}.voiceover.referenceText is set`);
    }

    if (v.speed !== undefined && v.speed !== null) {
      if (typeof v.speed !== "number" || !Number.isFinite(v.speed) || v.speed < 0.5 || v.speed > 2.0) {
        throw new TypeError(`${context}.voiceover.speed must be a finite number between 0.5 and 2.0`);
      }
    }
    if (v.pauseBetweenSegmentsMs !== undefined && v.pauseBetweenSegmentsMs !== null) {
      if (
        typeof v.pauseBetweenSegmentsMs !== "number" ||
        !Number.isSafeInteger(v.pauseBetweenSegmentsMs) ||
        v.pauseBetweenSegmentsMs < 0 ||
        v.pauseBetweenSegmentsMs > 10000
      ) {
        throw new TypeError(`${context}.voiceover.pauseBetweenSegmentsMs must be an integer between 0 and 10000`);
      }
    }
    if (v.targetLufs !== undefined && v.targetLufs !== null) {
      if (typeof v.targetLufs !== "number" || !Number.isFinite(v.targetLufs) || v.targetLufs < -60 || v.targetLufs > 0) {
        throw new TypeError(`${context}.voiceover.targetLufs must be a finite number between -60 and 0`);
      }
    }
    if (v.autoTranscribe !== undefined && v.autoTranscribe !== null && typeof v.autoTranscribe !== "boolean") {
      throw new TypeError(`${context}.voiceover.autoTranscribe must be a boolean`);
    }
  }
}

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

function formatBrandValue(value) {
  if (value === null || value === undefined) return "_none_";
  if (Array.isArray(value)) return value.length > 0 ? value.join(", ") : "_none_";
  return String(value);
}

/**
 * Render a brand design system object to human-readable Markdown.
 */
export function renderBrandMarkdown(brand) {
  const colors = brand.colors || {};
  const fonts = brand.fonts || {};
  const captions = brand.captions || {};
  const safeZones = brand.safeZones || {};
  const pacing = brand.pacing || {};
  const sfx = brand.sfx || {};
  const script = brand.script || {};
  const voiceover = brand.voiceover || {};

  const lines = [
    `# Brand Design System: ${brand.name || "Custom Brand"}`,
    "",
    `- **Template ID:** ${brand.id || "custom"}`,
    `- **Aspect Ratio / Resolution:** ${brand.aspectRatio || "16:9"} (${brand.resolution || "1920x1080"} @ ${brand.fps || 30} fps)`,
    ...(brand.maxDurationSec ? [`- **Max Duration:** ${brand.maxDurationSec}s`] : []),
    "",
    "## Color Palette",
    ...Object.entries(colors).map(([k, v]) => `- **${k}:** \`${v}\``),
    "",
    "## Typography",
    ...Object.entries(fonts).map(([k, v]) => `- **${k}:** ${v}`),
    "",
    "## Captions & Pacing",
    ...Object.entries(captions).map(([k, v]) => `- **captions.${k}:** ${String(v)}`),
    ...Object.entries(safeZones).map(([k, v]) => `- **safeZones.${k}:** ${String(v)}px`),
    ...Object.entries(pacing).map(([k, v]) => `- **pacing.${k}:** ${String(v)}`),
    "",
    "## Sound Design Levels",
    ...Object.entries(sfx).map(([k, v]) => `- **sfx.${k}:** ${String(v)}`)
  ];

  if (Object.keys(script).length > 0) {
    const profile = getAudienceProfile(script.targetAudience);
    lines.push(
      "",
      "## Script",
      ...Object.entries(script).map(([k, v]) =>
        k === "targetAudience"
          ? `- **script.targetAudience:** ${profile.label} (\`${profile.id}\`) — ${profile.summary}`
          : `- **script.${k}:** ${formatBrandValue(v)}`
      )
    );
  }

  if (Object.keys(voiceover).length > 0) {
    lines.push(
      "",
      "## Voiceover",
      ...Object.entries(voiceover).map(([k, v]) => `- **voiceover.${k}:** ${formatBrandValue(v)}`)
    );
  }

  return lines.join("\n") + "\n";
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
