export const EXTENDED_CUSTOM_COLOR_KEYS = Object.freeze([
  "accentPass",
  "backgroundDeep",
  "cautionText",
  "indigo",
  "inkDark",
  "teal",
  "textMuted",
  "textSecondary",
  "update",
  "accentSoft",
  "badgeBg",
  "cardEdge",
  "codeBg",
  "dangerSoft",
  "infoTint",
  "successSoft"
]);

export const EXTENDED_V1_COLORS = Object.freeze({
  background: "#0f172a",
  surface: "#1e293b",
  primary: "#38bdf8",
  accent: "#2dd4bf",
  text: "#f8fafc",
  accentPass: "#16a34a",
  backgroundDeep: "#0b1020",
  cautionText: "#92400e",
  indigo: "#4f46e5",
  inkDark: "#0f172a",
  teal: "#0d9488",
  textMuted: "#64748b",
  textSecondary: "#475569",
  update: "#0284c7",
  accentSoft: "#38bdf8",
  badgeBg: "#e2e8f0",
  cardEdge: "#cbd5e1",
  codeBg: "#1e293b",
  dangerSoft: "#fee2e2",
  infoTint: "#e0f2fe",
  successSoft: "#dcfce7"
});

/**
 * Self-contained synthetic extended v1 brand-design-system fixture mirroring
 * custom camelCase colors, extended font metadata, object resolution,
 * safe-lower captions, legacy SFX keys, and extra top-level metadata.
 */
export function makeExtendedV1Fixture(overrides = {}) {
  const base = {
    schemaVersion: 1,
    id: "synthetic-channel",
    name: "Synthetic Channel Brand",
    activeEngine: "hyperframes",
    aspectRatio: "9:16",
    resolution: { width: 1080, height: 1920 },
    fps: 60,
    maxDurationSec: 120,
    targetLufs: -16,
    safeZones: { top: 160, right: 96, bottom: 320, left: 64 },
    colors: { ...EXTENDED_V1_COLORS },
    fonts: {
      heading: "Space Grotesk",
      body: "Inter",
      mono: "JetBrains Mono",
      bodyStack: "Inter, system-ui, sans-serif",
      bodyWeights: [400, 500, 700],
      display: "Space Grotesk",
      displayStack: "Space Grotesk, sans-serif",
      displayWeights: [600, 700],
      localFontDir: "assets/fonts",
      monoStack: "JetBrains Mono, monospace",
      monoWeights: [400, 500]
    },
    captions: {
      enabled: true,
      style: "karaoke",
      highlightColor: "#38bdf8",
      position: "safe-lower",
      maxWordsPerLine: 4,
      fontScale: 1.1,
      extraLegacyCaptionFlag: true
    },
    motion: {
      enterEase: "power3.out",
      exitEase: "power2.in",
      staggerMs: 45,
      banLinear: true
    },
    script: {
      language: "en",
      targetAudience: "developers",
      tone: "crisp",
      style: "explainer",
      detailLevel: "high",
      targetWpm: 160,
      hookStyle: "pattern-interrupt",
      instructions: "Write complete, natural spoken sentences.",
      forbiddenPhrases: ["game changer"]
    },
    voiceover: {
      quantization: "auto",
      backend: "auto",
      voiceName: "channel-host",
      speed: 1.05,
      pauseBetweenSegmentsMs: 200,
      autoTranscribe: true,
      targetLufs: -14,
      extraLegacyVoiceHint: "warm"
    },
    pacing: {
      maxShotSeconds: 4.5,
      cutOnSilenceMs: 380,
      zoomOnEmphasis: true,
      beatSync: true,
      legacyTempoHint: "fast"
    },
    sfx: {
      pack: "tactile",
      ambienceDb: -30,
      whooshDb: -16,
      riserDb: -20,
      popDb: -14,
      hitDb: -19,
      bgmDuckDb: -24
    },
    tagline: "Synthetic extra top-level metadata",
    updatedAt: "2026-12-01T00:00:00.000Z"
  };
  return { ...base, ...overrides };
}

export function makeMinimalThemeAxis(overrides = {}) {
  return {
    source: "custom",
    colors: {
      background: "#0f172a",
      surface: "#1e293b",
      primary: "#38bdf8",
      accent: "#2dd4bf",
      text: "#f8fafc"
    },
    fonts: { heading: "Inter", body: "Inter", mono: "JetBrains Mono" },
    captions: { style: "clean", highlightColor: "#38bdf8", position: "bottom-center", maxWordsPerLine: 5 },
    borders: { radius: "8px", width: "1px", style: "solid" },
    surfaces: { elevation: "flat", backdrop: "solid", grainOpacity: 0 },
    fontAudit: null,
    ...overrides
  };
}

export function withOwnProperty(base, key, value) {
  const obj = { ...base };
  Object.defineProperty(obj, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true
  });
  return obj;
}
