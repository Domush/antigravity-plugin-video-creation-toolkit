import React, { useState, useMemo } from 'react';
import {
  Palette,
  Shield,
  Download,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  ExternalLink,
  Type,
} from 'lucide-react';
import {
  HYPERFRAMES_FRAME_PRESETS,
  THEME_GUARDRAILS,
  BUNDLED_FONTS,
} from '../data/axes.js';

const BUNDLED_FONT_SET = new Set(BUNDLED_FONTS.map((f) => f.toLowerCase()));

const FONT_FALLBACK_MAP = Object.freeze({
  'Instrument Serif': 'Playfair Display',
  Archivo: 'Montserrat',
  'Space Grotesk': 'Inter',
  Shrikhand: 'Archivo Black',
  'Libre Baskerville': 'EB Garamond',
  Barlow: 'Oswald',
});

const AUDIT_MODES = Object.freeze([
  {
    id: 'download-woff2',
    label: 'Download .woff2',
    icon: Download,
    desc: 'Fetches verified WOFF2 binaries from fonts.gstatic.com, validates magic bytes (wOF2), caps at 2 MB / 8 files, and writes atomically to .vct/themes/.',
    offlineTag: 'Offline after install',
  },
  {
    id: 'map-bundled',
    label: 'Auto-map bundled',
    icon: RefreshCw,
    desc: 'Maps external font names to visually matched families inside the 18-font HyperFrames bundle with zero network requests.',
    offlineTag: 'Instant offline render',
  },
  {
    id: 'passthrough',
    label: 'Keep exact',
    icon: Type,
    desc: 'Preserves declared family names verbatim so workstations with locally installed fonts render with exact typographic fidelity.',
    offlineTag: 'Requires local install',
  },
]);

const FONT_CATEGORY_MAP = Object.freeze({
  Inter: { cat: 'Sans', cls: 'font-sans' },
  Montserrat: { cat: 'Display', cls: 'font-display' },
  Outfit: { cat: 'Display', cls: 'font-display' },
  Nunito: { cat: 'Sans', cls: 'font-sans' },
  Oswald: { cat: 'Display', cls: 'font-display' },
  'League Gothic': { cat: 'Display', cls: 'font-display' },
  'Archivo Black': { cat: 'Display', cls: 'font-display' },
  'Space Mono': { cat: 'Mono', cls: 'font-mono' },
  'IBM Plex Mono': { cat: 'Mono', cls: 'font-mono' },
  'JetBrains Mono': { cat: 'Mono', cls: 'font-mono' },
  'EB Garamond': { cat: 'Serif', cls: 'font-serif' },
  'Playfair Display': { cat: 'Serif', cls: 'font-serif' },
  'Source Code Pro': { cat: 'Mono', cls: 'font-mono' },
  'Noto Sans JP': { cat: 'CJK', cls: 'font-sans' },
  Roboto: { cat: 'Sans', cls: 'font-sans' },
  'Open Sans': { cat: 'Sans', cls: 'font-sans' },
  Lato: { cat: 'Sans', cls: 'font-sans' },
  Poppins: { cat: 'Sans', cls: 'font-sans' },
});

function resolveAuditOutcome(fontName, auditMode) {
  const isBundled = BUNDLED_FONT_SET.has(fontName.toLowerCase());
  if (isBundled) {
    return {
      isBundled: true,
      status: 'Bundled',
      resolved: `${fontName} (built-in)`,
      badgeCls: 'bg-teal-600/10 text-teal-800 border-teal-700/25 dark:bg-teal-400/15 dark:text-teal-300 dark:border-teal-400/35',
    };
  }
  if (auditMode === 'download-woff2') {
    return {
      isBundled: false,
      status: 'WOFF2 Cached',
      resolved: `.vct/themes/${fontName.toLowerCase().replace(/\s+/g, '-')}.woff2`,
      badgeCls: 'bg-sky-600/10 text-sky-800 border-sky-700/25 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/35',
    };
  }
  if (auditMode === 'map-bundled') {
    const mapped = FONT_FALLBACK_MAP[fontName] || 'Inter';
    return {
      isBundled: false,
      status: 'Mapped',
      resolved: `${fontName} → ${mapped}`,
      badgeCls: 'bg-violet-600/10 text-violet-800 border-violet-700/25 dark:bg-violet-400/15 dark:text-violet-200 dark:border-violet-400/35',
    };
  }
  return {
    isBundled: false,
    status: 'Exact Local',
    resolved: `${fontName} (system passthrough)`,
    badgeCls: 'bg-amber-500/15 text-amber-800 border-amber-700/30 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35',
  };
}

export default function ThemeAndFontSection() {
  const [selectedPresetId, setSelectedPresetId] = useState('biennale-yellow');
  const [auditMode, setAuditMode] = useState('download-woff2');

  const selectedPreset = useMemo(
    () =>
      HYPERFRAMES_FRAME_PRESETS.find((p) => p.id === selectedPresetId) ||
      HYPERFRAMES_FRAME_PRESETS[0],
    [selectedPresetId]
  );

  const activeModeMeta =
    AUDIT_MODES.find((m) => m.id === auditMode) || AUDIT_MODES[0];

  const auditRows = useMemo(
    () =>
      selectedPreset.fonts.map((fontName) => ({
        fontName,
        ...resolveAuditOutcome(fontName, auditMode),
      })),
    [selectedPreset, auditMode]
  );

  return (
    <section id="themes" className="py-16 sm:py-20 border-b border-hairline bg-elevated/40 dark:bg-panel/35">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="max-w-3xl space-y-3">
          <p className="text-xs font-mono uppercase tracking-[0.18em] text-amber-700 dark:text-amber-400">
            Native Theme Auto-Install &amp; Font Audit
          </p>
          <h2 className="font-display text-3xl sm:text-4xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
            Install Any FRAME.md or DESIGN.md Safely
          </h2>
          <p className="text-slate-700 dark:text-slate-300 text-sm sm:text-base leading-relaxed">
            Pick one of 13 built-in HyperFrames <code className="font-mono text-teal-700 dark:text-teal-300 text-xs sm:text-sm">FRAME.md</code> presets or pull from <code className="font-mono text-violet-700 dark:text-violet-200 text-xs sm:text-sm">VoltAgent/awesome-design-md</code>. Every install runs through strict CSS sanitization, host allowlisting, and automated font auditing against the 18 bundled families.
          </p>
        </div>

        {/* Top 2-Column Layout: 13 Presets + Guardrails */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* 13 HyperFrames FRAME.md Presets */}
          <div className="lg:col-span-7 glass-panel rounded-panel p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2 border-b border-hairline pb-3">
              <span className="inline-flex items-center gap-2 font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                <Palette className="w-4 h-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                13 HyperFrames FRAME.md Presets
              </span>
              <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400">Click to audit</span>
            </div>

            <div className="flex flex-wrap gap-2">
              {HYPERFRAMES_FRAME_PRESETS.map((preset) => {
                const active = preset.id === selectedPreset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedPresetId(preset.id)}
                    className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-colors ${
                      active
                        ? 'border-teal-700/45 bg-teal-600/10 text-teal-900 dark:border-teal-400/60 dark:bg-teal-400/10 dark:text-teal-100 font-semibold'
                        : 'border-hairline bg-elevated/50 dark:bg-obsidian/80 text-slate-800 hover:border-slate-400 dark:text-slate-200 dark:hover:border-slate-500'
                    }`}
                  >
                    <span className="flex items-center -space-x-1" aria-hidden="true">
                      {preset.swatches.map((hex) => (
                        <span
                          key={hex}
                          className="w-3 h-3 rounded-full border border-slate-300 dark:border-obsidian"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </span>
                    <span>{preset.name}</span>
                  </button>
                );
              })}
            </div>

            {/* Selected Preset Preview */}
            <div className="rounded-xl border border-hairline bg-elevated/60 dark:bg-obsidian/90 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-display font-semibold text-base text-slate-900 dark:text-slate-50">
                    {selectedPreset.name}
                  </h3>
                  <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400">{selectedPreset.id}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  {selectedPreset.swatches.map((hex) => (
                    <div key={hex} className="text-center">
                      <div
                        className="w-7 h-5 rounded border border-slate-300 dark:border-white/15"
                        style={{ backgroundColor: hex }}
                        title={hex}
                      />
                    </div>
                  ))}
                </div>
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {selectedPreset.summary}
              </p>
              <div className="rounded-lg bg-panel border border-hairline px-3 py-2 font-mono text-[11px] text-teal-800 dark:text-teal-300 overflow-x-auto">
                vct_brand(action: &quot;install_theme&quot;, preset: &quot;{selectedPreset.id}&quot;)
              </div>
            </div>
          </div>

          {/* VoltAgent + 4 Guardrails */}
          <div className="lg:col-span-5 space-y-4">
            <div className="glass-panel-elevated rounded-panel p-4 sm:p-5 border-violet-700/25 dark:border-violet-400/30 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-mono text-violet-700 dark:text-violet-300 uppercase tracking-wider">
                  Dynamic Theme Catalog
                </span>
                <a
                  href="https://github.com/VoltAgent/awesome-design-md"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs font-mono text-violet-800 hover:text-slate-900 dark:text-violet-200 dark:hover:text-white"
                >
                  GitHub <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              </div>
              <h3 className="font-display font-semibold text-base text-slate-900 dark:text-slate-50">
                VoltAgent/awesome-design-md
              </h3>
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                Browse and install community brand <code className="font-mono text-slate-900 dark:text-slate-100">DESIGN.md</code> sheets dynamically inside Studio or chat. All tokens pass the security guardrails below before touching <code className="font-mono text-teal-700 dark:text-teal-300">.vct/themes/</code>.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-2.5">
              {THEME_GUARDRAILS.map((guard) => (
                <div
                  key={guard.id}
                  className="rounded-xl border border-hairline bg-panel dark:bg-obsidian/80 p-3 flex items-start gap-2.5"
                >
                  <Shield className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{guard.title}</div>
                    <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">{guard.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Interactive 3-Mode Font Audit Demo */}
        <div className="glass-panel-elevated rounded-panel p-4 sm:p-6 space-y-5">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-hairline pb-4">
            <div className="space-y-1">
              <h3 className="font-display font-semibold text-base sm:text-lg text-slate-900 dark:text-slate-50">
                Interactive Font Audit Simulator
              </h3>
              <p className="text-xs text-slate-700 dark:text-slate-300">
                Auditing fonts for <span className="font-mono text-teal-700 dark:text-teal-300">{selectedPreset.name}</span> against HyperFrames&apos; 18 bundled families.
              </p>
            </div>
            <div
              role="group"
              aria-label="Choose font audit resolution mode"
              className="flex flex-wrap gap-1.5"
            >
              {AUDIT_MODES.map((mode) => {
                const Icon = mode.icon;
                const active = auditMode === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setAuditMode(mode.id)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-mono transition-colors ${
                      active
                        ? 'bg-amber-700 text-white border-amber-700 dark:bg-amber-400 dark:text-[#07090d] dark:border-amber-400 font-semibold'
                        : 'bg-elevated/70 dark:bg-obsidian border-hairline text-slate-700 hover:border-slate-400 hover:text-slate-900 dark:text-slate-300 dark:hover:border-slate-500 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                    {mode.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
            <p className="text-slate-700 dark:text-slate-300 max-w-3xl">{activeModeMeta.desc}</p>
            <span className="shrink-0 px-2.5 py-1 rounded-full border border-teal-700/25 bg-teal-600/10 text-teal-800 dark:border-teal-400/30 dark:bg-teal-400/10 font-mono text-[11px] dark:text-teal-300">
              {activeModeMeta.offlineTag}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {auditRows.map((row) => (
              <div
                key={row.fontName}
                className="rounded-xl border border-hairline bg-elevated/60 dark:bg-obsidian/85 p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                    {row.fontName}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-mono shrink-0 ${row.badgeCls}`}
                  >
                    {row.isBundled ? (
                      <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                    ) : (
                      <AlertCircle className="w-3 h-3" aria-hidden="true" />
                    )}
                    {row.status}
                  </span>
                </div>
                <div className="text-[11px] font-mono text-slate-700 dark:text-slate-300 truncate" title={row.resolved}>
                  {row.resolved}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* All 18 Bundled Fonts Grid */}
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">
              18 Bundled HyperFrames Fonts
            </h3>
            <span className="text-[11px] font-mono text-teal-700 dark:text-teal-300 tabular-nums">
              {BUNDLED_FONTS.length} / {BUNDLED_FONTS.length} zero-network ready
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-2.5">
            {BUNDLED_FONTS.map((font, idx) => {
              const meta = FONT_CATEGORY_MAP[font] || { cat: 'Sans', cls: 'font-sans' };
              return (
                <div
                  key={font}
                  className="rounded-xl border border-hairline bg-panel/90 px-3 py-2.5 space-y-1 hover:border-teal-700/35 dark:hover:border-teal-400/35 transition-colors shadow-sm dark:shadow-none"
                >
                  <div className="flex items-center justify-between text-[10px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                    <span>{String(idx + 1).padStart(2, '0')}</span>
                    <span className="text-slate-700 dark:text-slate-300">{meta.cat}</span>
                  </div>
                  <div className={`text-xl font-semibold text-slate-900 dark:text-slate-100 leading-none ${meta.cls}`}>
                    Aa
                  </div>
                  <div className="text-[11px] font-medium text-slate-800 dark:text-slate-200 truncate" title={font}>
                    {font}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
