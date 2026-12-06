export const BRAND_TEMPLATES = Object.freeze({
  creator: {
    id: "creator",
    name: "Creator Talking-Head",
    aspectRatio: "16:9",
    resolution: "1920x1080",
    fps: 30,
    colors: {
      background: "#12131A",
      surface: "#1E202B",
      primary: "#4285F4",
      accent: "#F43F5E",
      text: "#F8FAFC"
    },
    fonts: {
      heading: "Inter",
      body: "Inter",
      mono: "JetBrains Mono"
    },
    captions: {
      enabled: true,
      position: "bottom-center",
      highlightColor: "#FACC15",
      maxWordsPerLine: 4
    },
    pacing: {
      maxShotSeconds: 6,
      cutOnSilenceMs: 450,
      zoomOnEmphasis: true
    },
    sfx: {
      whooshDb: -16,
      popDb: -18,
      bgmDuckDb: -24
    }
  },
  "tech-promo": {
    id: "tech-promo",
    name: "SaaS & Product Launch Promo",
    aspectRatio: "16:9",
    resolution: "1920x1080",
    fps: 60,
    colors: {
      background: "#09090B",
      surface: "#18181B",
      primary: "#6366F1",
      accent: "#24C1E0",
      text: "#FFFFFF"
    },
    fonts: {
      heading: "Plus Jakarta Sans",
      body: "Inter",
      mono: "JetBrains Mono"
    },
    captions: {
      enabled: false,
      position: "bottom-center",
      highlightColor: "#24C1E0",
      maxWordsPerLine: 5
    },
    pacing: {
      maxShotSeconds: 3,
      beatSync: true,
      zoomOnEmphasis: true
    },
    sfx: {
      riserDb: -14,
      hitDb: -12,
      bgmDuckDb: -18
    }
  },
  documentary: {
    id: "documentary",
    name: "Editorial & Documentary",
    aspectRatio: "16:9",
    resolution: "1920x1080",
    fps: 24,
    colors: {
      background: "#161412",
      surface: "#24201C",
      primary: "#D97706",
      accent: "#E5E7EB",
      text: "#F5F5F4"
    },
    fonts: {
      heading: "Instrument Serif",
      body: "Inter",
      mono: "IBM Plex Mono"
    },
    captions: {
      enabled: true,
      position: "bottom-center",
      highlightColor: "#F59E0B",
      maxWordsPerLine: 7
    },
    pacing: {
      maxShotSeconds: 9,
      cutOnSilenceMs: 650,
      zoomOnEmphasis: false
    },
    sfx: {
      ambienceDb: -26,
      transitionDb: -20,
      bgmDuckDb: -22
    }
  },
  "shorts-vertical": {
    id: "shorts-vertical",
    name: "Vertical Shorts & Reels",
    aspectRatio: "9:16",
    resolution: "1080x1920",
    fps: 30,
    colors: {
      background: "#0F172A",
      surface: "#1E293B",
      primary: "#38BDF8",
      accent: "#FB7185",
      text: "#FFFFFF"
    },
    fonts: {
      heading: "Montserrat",
      body: "Inter",
      mono: "JetBrains Mono"
    },
    captions: {
      enabled: true,
      position: "center-lower",
      highlightColor: "#FDE047",
      maxWordsPerLine: 3
    },
    pacing: {
      maxShotSeconds: 2.5,
      cutOnSilenceMs: 300,
      zoomOnEmphasis: true
    },
    sfx: {
      whooshDb: -14,
      popDb: -14,
      bgmDuckDb: -20
    }
  }
});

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
