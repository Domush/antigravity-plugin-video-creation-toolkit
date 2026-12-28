import React, { useState, useMemo } from 'react';
import { Copy, Check, ArrowRight, BookOpen, Sliders, Radio, Sparkles } from 'lucide-react';
import { STARTER_BUNDLES, FORMATS, BUILTIN_THEMES, MEDIUMS, EDITORIALS } from '../data/axes.js';
import { BUNDLED_VERSION, HERO_METRICS } from '../data/siteContent.js';

const INSTALL_CMD = 'npx antigravity-plugin-video-creation-toolkit install';
const BUNDLE_ORDER = ['creator', 'dev-technical', 'documentary', 'shorts-vertical', 'tech-promo', 'neutral'];
const ORDERED_BUNDLES = BUNDLE_ORDER.map((id) => STARTER_BUNDLES.find((b) => b.id === id)).filter(Boolean);

const CAPTION_SAMPLE_BY_EDITORIAL = Object.freeze({
  'creator-casual': 'Here is why local cuts beat cloud queues.',
  'dev-changelog': 'v4.0.0 ships 10 consolidated MCP tools.',
  'doc-narrator': 'Every frame obeys deterministic timing.',
  'news-brief': 'Stop duplicating 4K source footage.',
  'product-pitch': 'One workspace. Every aspect ratio.',
  'educator-clear': 'Configure five orthogonal axes once.',
});

const ENGINE_BADGE = Object.freeze({
  hyperframes: 'bg-sky-600/10 text-sky-800 border-sky-700/25 dark:bg-sky-400/10 dark:text-sky-300 dark:border-sky-400/30',
  ffmpeg: 'bg-teal-600/10 text-teal-800 border-teal-700/25 dark:bg-teal-400/10 dark:text-teal-300 dark:border-teal-400/30',
  blender: 'bg-amber-500/15 text-amber-800 border-amber-700/30 dark:bg-amber-400/10 dark:text-amber-300 dark:border-amber-400/30',
});

const METRIC_TOP_BAR = [
  'bg-teal-700 dark:bg-teal-400',
  'bg-sky-700 dark:bg-sky-400',
  'bg-violet-700 dark:bg-violet-400',
  'bg-amber-700 dark:bg-amber-400',
];

function parseDimensions(resolution) {
  const parts = String(resolution || '1920x1080').split('x').map(Number);
  return { width: parts[0] > 0 ? parts[0] : 1920, height: parts[1] > 0 ? parts[1] : 1080 };
}

function AspectWireframe({ format, theme, captionText }) {
  const { width, height } = parseDimensions(format.resolution);
  const scale = Math.min(240 / width, 148 / height);
  const frameW = Math.round(width * scale);
  const frameH = Math.round(height * scale);
  const frameX = Math.round((280 - frameW) / 2);
  const frameY = Math.round((168 - frameH) / 2);
  const safeTop = Math.round(format.safeZones.top * scale);
  const safeRight = Math.round(format.safeZones.right * scale);
  const safeBottom = Math.round(format.safeZones.bottom * scale);
  const safeLeft = Math.round(format.safeZones.left * scale);
  const safeW = Math.max(24, frameW - safeLeft - safeRight);
  const safeH = Math.max(24, frameH - safeTop - safeBottom);
  const bottomPct = Math.max(8, Math.round(((168 - (frameY + frameH)) / 168) * 100) + 5);

  return (
    <div className="relative rounded-xl border border-slate-300 dark:border-hairline bg-[#0b1018] dark:bg-obsidian/90 p-3 overflow-hidden shadow-sm">
      <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mb-1.5">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-1.5 h-1.5 rounded-full bg-teal-400" aria-hidden="true" />
          SAFE-ZONE MONITOR
        </span>
        <span className="tabular-nums text-slate-300">{format.aspectRatio} · {format.resolution}</span>
      </div>
      <div className="relative">
        <svg
          viewBox="0 0 280 168"
          className="w-full h-auto block"
          role="img"
          aria-label={`${format.name} safe-zone wireframe at ${format.resolution}`}
        >
          <rect x="0" y="0" width="280" height="168" rx="8" fill="#07090d" />
          <rect x={frameX} y={frameY} width={frameW} height={frameH} rx="4" fill={theme.colors.background} stroke="rgba(148,163,184,0.45)" strokeWidth="1.25" />
          <rect
            x={frameX + safeLeft}
            y={frameY + safeTop}
            width={safeW}
            height={safeH}
            rx="2"
            fill={theme.colors.surface}
            fillOpacity="0.6"
            stroke="#2dd4bf"
            strokeWidth="1"
            strokeDasharray="4 3"
          />
          <line x1={frameX + frameW / 2} y1={frameY + safeTop + 6} x2={frameX + frameW / 2} y2={frameY + safeTop + safeH - 6} stroke="rgba(148,163,184,0.16)" strokeWidth="0.75" />
          <line x1={frameX + safeLeft + 6} y1={frameY + safeTop + safeH / 2} x2={frameX + safeLeft + safeW - 6} y2={frameY + safeTop + safeH / 2} stroke="rgba(148,163,184,0.16)" strokeWidth="0.75" />
        </svg>
        <div
          className="pointer-events-none absolute left-1/2 -translate-x-1/2 max-w-[88%] truncate bg-[#07090d]/85 border border-white/15 px-2 py-0.5 rounded text-[10px] font-medium text-slate-100 leading-snug backdrop-blur-sm"
          style={{ bottom: `${bottomPct}%` }}
        >
          {captionText}
        </div>
      </div>
    </div>
  );
}

export default function HeroSection({ latestVersion = BUNDLED_VERSION, navigateTo, copiedText = '', onCopy }) {
  const [activeBundleId, setActiveBundleId] = useState('dev-technical');
  const isCopied = copiedText === INSTALL_CMD;

  const activeConfig = useMemo(() => {
    const bundle = ORDERED_BUNDLES.find((b) => b.id === activeBundleId) || ORDERED_BUNDLES[0];
    const format = FORMATS.find((f) => f.id === bundle.format) || FORMATS[0];
    const theme = BUILTIN_THEMES.find((t) => t.id === bundle.theme) || BUILTIN_THEMES[0];
    const medium = MEDIUMS.find((m) => m.id === bundle.medium) || MEDIUMS[0];
    const editorial = EDITORIALS.find((e) => e.id === bundle.editorial) || EDITORIALS[0];
    return { bundle, format, theme, medium, editorial };
  }, [activeBundleId]);

  const handleInstallCopy = () => {
    if (typeof onCopy === 'function') onCopy(INSTALL_CMD);
  };

  const swatchEntries = [
    { key: 'BG', hex: activeConfig.theme.colors.background },
    { key: 'SRF', hex: activeConfig.theme.colors.surface },
    { key: 'ACC', hex: activeConfig.theme.colors.accent },
    { key: 'TXT', hex: activeConfig.theme.colors.text },
    { key: 'BRD', hex: activeConfig.theme.colors.border },
  ];

  const engineStyle = ENGINE_BADGE[activeConfig.medium.engine] || ENGINE_BADGE.hyperframes;

  return (
    <section className="relative overflow-hidden control-grid-bg film-grain-overlay border-b border-hairline">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-16 sm:pt-16 sm:pb-20 relative">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-start">
          {/* Left Console Copy */}
          <div className="lg:col-span-7 space-y-6 animate-fade-up">
            <div className="inline-flex items-center gap-2 rounded-full border border-teal-700/25 bg-teal-600/10 text-teal-800 dark:border-teal-400/30 dark:bg-teal-400/10 px-3.5 py-1 text-xs font-mono dark:text-teal-300">
              <Radio className="w-3.5 h-3.5 animate-pulse-soft" aria-hidden="true" />
              <span className="tabular-nums">v{latestVersion} · Local-First Video Production Console</span>
            </div>

            <h1 className="font-display text-4xl sm:text-5xl xl:text-6xl font-bold tracking-tight text-slate-900 dark:text-slate-50 leading-[1.06]">
              Direct Every Frame.
              <span className="block text-teal-700 dark:text-teal-400 mt-1">Ship Whole Series.</span>
            </h1>

            <p className="text-base sm:text-lg text-slate-700 dark:text-slate-300 max-w-2xl leading-relaxed">
              Separate <strong className="text-slate-900 dark:text-slate-100">Format</strong>, <strong className="text-slate-900 dark:text-slate-100">Theme</strong>,{' '}
              <strong className="text-slate-900 dark:text-slate-100">Medium &amp; Motion</strong>, <strong className="text-slate-900 dark:text-slate-100">Voice &amp; Editorial</strong>, and{' '}
              <strong className="text-slate-900 dark:text-slate-100">Shot Recipes</strong> into inheriting series profiles. Synthesize local{' '}
              <strong className="text-slate-900 dark:text-slate-100">Higgs Audio v3</strong> narration, rough-cut with Whisper, and render deterministically across{' '}
              <strong className="text-sky-700 dark:text-sky-300">HyperFrames</strong>, <strong className="text-teal-700 dark:text-teal-300">FFmpeg</strong>, and{' '}
              <strong className="text-amber-700 dark:text-amber-300">Blender</strong>.
            </p>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => navigateTo && navigateTo('whats-new')}
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-400 dark:hover:bg-teal-300 dark:text-[#07090d] font-semibold px-5 py-2.5 text-sm transition-colors shadow-glow-teal"
              >
                <Sparkles className="w-4 h-4" aria-hidden="true" />
                What&apos;s New in 4.0
              </button>
              <a
                href="#five-axis"
                className="inline-flex items-center gap-2 rounded-xl border border-violet-700/30 bg-violet-600/10 hover:bg-violet-600/15 text-violet-800 dark:border-violet-400/35 dark:bg-violet-400/10 dark:hover:bg-violet-400/20 dark:text-violet-200 font-semibold px-5 py-2.5 text-sm transition-colors"
              >
                <Sliders className="w-4 h-4" aria-hidden="true" />
                Explore 5-Axis
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </a>
              <button
                type="button"
                onClick={() => navigateTo && navigateTo('changelog')}
                className="inline-flex items-center gap-2 rounded-xl border border-hairline bg-panel/90 hover:border-slate-400 dark:hover:border-slate-500 text-slate-800 hover:text-slate-900 dark:text-slate-200 dark:hover:text-white font-medium px-4 py-2.5 text-sm transition-colors"
              >
                <BookOpen className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                v{latestVersion} Notes
              </button>
            </div>

            <div className="max-w-xl">
              <button
                type="button"
                onClick={handleInstallCopy}
                aria-label={isCopied ? 'Install command copied to clipboard' : `Copy install command: ${INSTALL_CMD}`}
                className="w-full group flex items-center justify-between gap-3 rounded-xl border border-slate-300 dark:border-hairline hover:border-teal-700/50 dark:hover:border-teal-400/50 bg-panel dark:bg-obsidian/90 px-4 py-3 font-mono text-xs sm:text-[13px] transition-colors shadow-sm dark:shadow-none"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="text-teal-700 dark:text-teal-400 font-bold shrink-0">$</span>
                  <span className="text-slate-900 dark:text-slate-100 truncate">{INSTALL_CMD}</span>
                </div>
                <span aria-live="polite" className="inline-flex items-center gap-1.5 text-xs shrink-0 text-slate-600 group-hover:text-teal-700 dark:text-slate-300 dark:group-hover:text-teal-300">
                  {isCopied ? <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" aria-hidden="true" /> : <Copy className="w-3.5 h-3.5" aria-hidden="true" />}
                  {isCopied ? 'Copied' : 'Copy'}
                </span>
              </button>
              <p className="mt-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                Installs globally into <code className="text-slate-800 dark:text-slate-300">~/.gemini/config/plugins/</code> · Zero cloud API keys required
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              {HERO_METRICS.map((metric, idx) => (
                <div key={metric.label} className="glass-panel rounded-xl px-3.5 py-3 relative overflow-hidden">
                  <div className={`absolute top-0 left-0 right-0 h-[2px] ${METRIC_TOP_BAR[idx] || 'bg-teal-700 dark:bg-teal-400'}`} aria-hidden="true" />
                  <div className="font-display text-2xl font-bold text-slate-900 dark:text-slate-50 tabular-nums leading-tight">{metric.value}</div>
                  <div className="text-xs font-medium text-slate-800 dark:text-slate-200 mt-0.5">{metric.label}</div>
                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">{metric.detail}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Right Live 5-Axis Composer Card */}
          <aside
            aria-label="Live 5-Axis Starter Bundle Composer"
            className="lg:col-span-5 glass-panel-elevated rounded-panel p-4 sm:p-5 shadow-panel space-y-4 animate-fade-up"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-hairline">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                <span className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">Live 5-Axis Composer</span>
              </div>
              <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">6 STARTER BUNDLES</span>
            </div>

            <div role="group" aria-label="Choose a Starter Bundle" className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
              {ORDERED_BUNDLES.map((bundle) => {
                const selected = bundle.id === activeConfig.bundle.id;
                return (
                  <button
                    key={bundle.id}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setActiveBundleId(bundle.id)}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono text-left transition-colors border truncate ${
                      selected
                        ? 'bg-teal-600/10 border-teal-700/40 text-teal-800 dark:bg-teal-400/15 dark:border-teal-400/50 dark:text-teal-200 font-semibold'
                        : 'bg-elevated/70 dark:bg-panel/80 border-hairline text-slate-700 hover:border-slate-400 hover:text-slate-900 dark:text-slate-300 dark:hover:border-slate-500 dark:hover:text-slate-100'
                    }`}
                  >
                    {bundle.id}
                  </button>
                );
              })}
            </div>

            <AspectWireframe
              format={activeConfig.format}
              theme={activeConfig.theme}
              captionText={CAPTION_SAMPLE_BY_EDITORIAL[activeConfig.editorial.id] || 'Five axes resolved deterministically.'}
            />

            <div className="rounded-xl border border-hairline bg-elevated/60 dark:bg-panel/75 p-3 space-y-2">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400">Active Medium</div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{activeConfig.medium.name}</div>
                </div>
                <span className={`shrink-0 inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-mono ${engineStyle}`}>
                  {activeConfig.medium.engine} · {activeConfig.medium.runtime}
                </span>
              </div>
              <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{activeConfig.bundle.description}</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-xl border border-hairline bg-elevated/60 dark:bg-panel/70 p-2.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-2">
                  Palette ({activeConfig.theme.id})
                </div>
                <div className="flex items-center gap-1.5">
                  {swatchEntries.map((sw) => (
                    <div key={sw.key} className="flex-1 min-w-0 text-center">
                      <div className="h-6 rounded-md border border-slate-300 dark:border-white/15" style={{ backgroundColor: sw.hex }} title={`${sw.key}: ${sw.hex}`} />
                      <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400 mt-1">{sw.key}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-hairline bg-elevated/60 dark:bg-panel/70 p-2.5 space-y-1.5">
                <div className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400">Font Pairing</div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400 font-mono text-[10px]">HEAD</span>
                  <span className="text-slate-900 dark:text-slate-100 font-medium">{activeConfig.theme.fonts.heading}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400 font-mono text-[10px]">BODY</span>
                  <span className="text-slate-900 dark:text-slate-100 font-medium">{activeConfig.theme.fonts.body}</span>
                </div>
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400 font-mono text-[10px]">MONO</span>
                  <span className="text-teal-700 dark:text-teal-300 font-mono text-[11px]">{activeConfig.theme.fonts.mono}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-4 gap-2 pt-1 text-center">
              <div className="rounded-lg border border-hairline bg-panel dark:bg-obsidian/80 px-2 py-2">
                <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400">WPM</div>
                <div className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">{activeConfig.editorial.targetWpm}</div>
              </div>
              <div className="rounded-lg border border-hairline bg-panel dark:bg-obsidian/80 px-2 py-2">
                <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400">LUFS</div>
                <div className="text-sm font-mono font-semibold text-teal-700 dark:text-teal-300 tabular-nums">{activeConfig.format.targetLufs}</div>
              </div>
              <div className="rounded-lg border border-hairline bg-panel dark:bg-obsidian/80 px-2 py-2">
                <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400">FPS</div>
                <div className="text-sm font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">{activeConfig.format.fps}</div>
              </div>
              <div className="rounded-lg border border-hairline bg-panel dark:bg-obsidian/80 px-2 py-2">
                <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400">HOOK</div>
                <div className="text-[11px] font-mono font-semibold text-amber-700 dark:text-amber-300 truncate" title={activeConfig.editorial.hookStyle}>
                  {activeConfig.editorial.hookStyle.split('-')[0]}
                </div>
              </div>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
