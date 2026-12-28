import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Sparkles,
  Layers,
  Youtube,
  AudioWaveform,
  ShieldCheck,
  Palette,
  CheckSquare,
  Lock,
  Layout,
  GitBranch,
  Sliders,
  Zap,
  Copy,
  Check,
  BookOpen,
  Wrench,
  Terminal,
  AlertTriangle,
} from 'lucide-react';
import { BUILTIN_THEMES } from '../data/axes.js';
import {
  WHATS_NEW_STATS,
  RELEASE_TIMELINE,
  CONSOLIDATION_MAP,
  FEATURE_PILLARS,
  UPGRADE_STEPS,
} from '../data/whatsNew.js';

const ICON_MAP = {
  Layers,
  Youtube,
  AudioWaveform,
  ShieldCheck,
  Palette,
  CheckSquare,
  Lock,
  Layout,
  GitBranch,
  Sliders,
};

const TONE_BAR = {
  teal: 'bg-teal-700 dark:bg-teal-400',
  amber: 'bg-amber-700 dark:bg-amber-400',
  violet: 'bg-violet-700 dark:bg-violet-400',
  sky: 'bg-sky-700 dark:bg-sky-400',
};

const BADGE_STYLE = {
  rose: 'border-rose-700/30 bg-rose-600/10 text-rose-800 dark:border-rose-400/35 dark:bg-rose-500/15 dark:text-rose-200',
  sky: 'border-sky-700/25 bg-sky-600/10 text-sky-800 dark:border-sky-400/30 dark:bg-sky-500/15 dark:text-sky-200',
  teal: 'border-teal-700/25 bg-teal-600/10 text-teal-800 dark:border-teal-400/30 dark:bg-teal-500/15 dark:text-teal-200',
  violet: 'border-violet-700/25 bg-violet-600/10 text-violet-800 dark:border-violet-400/30 dark:bg-violet-500/15 dark:text-violet-200',
  amber: 'border-amber-700/30 bg-amber-500/15 text-amber-800 dark:border-amber-400/30 dark:bg-amber-500/15 dark:text-amber-200',
};

const SCOPE_FILTERS = Object.freeze([
  { id: 'all', label: 'Everything Since v2.1.0' },
  { id: 'since-310', label: 'New Since v3.1.0 (3.2–4.0)' },
  { id: 'breaking', label: 'Breaking in v4.0' },
]);

export default function WhatsNewView({
  latestVersion = '4.0.0',
  copiedText = '',
  onCopy,
  onBackHome,
  onOpenChangelog,
  onJumpToTools,
}) {
  const [scopeFilter, setScopeFilter] = useState('all');
  const [mapFilter, setMapFilter] = useState('all');

  const visiblePillars = useMemo(() => {
    if (scopeFilter === 'breaking') return FEATURE_PILLARS.filter((p) => p.breaking);
    if (scopeFilter === 'since-310') return FEATURE_PILLARS.filter((p) => p.scope === 'since-310');
    return FEATURE_PILLARS;
  }, [scopeFilter]);

  const visibleMap = useMemo(() => {
    if (mapFilter === 'merged') return CONSOLIDATION_MAP.filter((r) => r.from.length > 1 || r.target === 'vct_qa' || r.target === 'vct_brand' || r.target === 'vct_script');
    if (mapFilter === 'async') return CONSOLIDATION_MAP.filter((r) => r.async);
    return CONSOLIDATION_MAP;
  }, [mapFilter]);

  return (
    <section className="py-12 sm:py-16 min-h-[75vh]">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 bg-panel hover:border-teal-700/45 text-slate-800 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900/80 dark:hover:border-teal-400/50 text-sm dark:text-slate-200 dark:hover:text-white transition-colors shadow-sm dark:shadow-none"
          >
            <ArrowLeft className="w-4 h-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
            Back to Overview
          </button>

          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <span className="px-2.5 py-1 rounded-full bg-rose-600/10 border border-rose-700/30 text-rose-800 dark:bg-rose-500/15 dark:border-rose-400/35 dark:text-rose-200">
              v{latestVersion} · Major Release
            </span>
            <button
              type="button"
              onClick={onOpenChangelog}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-panel border border-hairline text-slate-700 hover:border-teal-700/40 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-300 transition-colors"
            >
              <BookOpen className="w-3 h-3" aria-hidden="true" />
              Full Changelog
            </button>
          </div>
        </div>

        {/* Hero */}
        <header className="space-y-5 max-w-4xl">
          <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full border border-teal-700/25 bg-teal-600/10 text-teal-800 dark:border-teal-400/30 dark:bg-teal-400/10 dark:text-teal-300 font-mono text-xs">
            <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            Release Guide · v2.1.0 → v3.1.0 → v4.0.0
          </div>
          <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-slate-900 dark:text-white leading-[1.08]">
            What&apos;s New in{' '}
            <span className="text-teal-700 dark:text-teal-400">Video Creation Toolkit 4.0</span>
          </h1>
          <p className="text-slate-700 dark:text-slate-300 text-base sm:text-lg leading-relaxed max-w-3xl">
            Because the last official npm release was <code className="font-mono text-slate-900 dark:text-slate-100">v2.1.0</code> and the last website update was <code className="font-mono text-slate-900 dark:text-slate-100">v3.1.0</code>, this release brings a huge leap forward—culminating in a cleaner, faster <strong className="text-slate-900 dark:text-white">10-tool MCP surface (19 → 10)</strong>, direct YouTube publishing, 3 new offline themes, audio mastering &amp; SFX, learned rule auditing, EBU R128 QA, and end-to-end production hardening.
          </p>
        </header>

        {/* Headline Stats */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {WHATS_NEW_STATS.map((stat) => (
            <div key={stat.label} className="glass-panel rounded-2xl p-4 sm:p-5 relative overflow-hidden">
              <div className={`absolute top-0 left-0 right-0 h-[2px] ${TONE_BAR[stat.tone] || TONE_BAR.teal}`} aria-hidden="true" />
              <div className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white tabular-nums">
                {stat.value}
              </div>
              <div className="text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-200 mt-1">
                {stat.label}
              </div>
              <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
                {stat.detail}
              </div>
            </div>
          ))}
        </div>

        {/* Official Deep Dive Video */}
        <div className="glass-panel rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="inline-flex items-center gap-1.5 font-mono text-xs text-teal-700 dark:text-teal-300">
                <Youtube className="w-3.5 h-3.5" aria-hidden="true" />
                BUILT END-TO-END WITH VCT v4.0
              </div>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-slate-900 dark:text-white">
                Watch the Official v4.0 Deep Dive
              </h2>
            </div>
            <div className="flex flex-wrap gap-2 text-xs font-mono">
              <a
                href="https://youtu.be/PvFGmZqlEb0"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-teal-600 text-white hover:bg-teal-500 transition-colors"
              >
                16:9 Deep Dive (7:02)
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
              <a
                href="https://youtube.com/shorts/R49ZLnStsQQ"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-teal-600/50 dark:hover:border-teal-400/50 transition-colors"
              >
                9:16 Teaser Short (0:54)
              </a>
            </div>
          </div>
          <div className="aspect-video w-full overflow-hidden rounded-xl border border-slate-300 dark:border-slate-800 bg-black">
            <iframe
              className="w-full h-full"
              src="https://www.youtube.com/embed/PvFGmZqlEb0"
              title="Video Creation Toolkit v4.0 Deep Dive"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          </div>
        </div>

        {/* Release Journey Timeline */}
        <div className="space-y-4">
          <h2 className="font-display text-2xl font-bold text-slate-900 dark:text-white">
            The Journey from v2.1.0 to v4.0.0
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-3">
            {RELEASE_TIMELINE.map((step) => {
              const isBreaking = step.tag === 'breaking';
              const isBaseline = step.tag === 'baseline';
              const isSince310 = step.tag === 'since-310';
              return (
                <div
                  key={step.version}
                  className={`rounded-2xl border p-3.5 space-y-1.5 ${
                    isBreaking
                      ? 'border-rose-700/35 bg-rose-600/10 dark:border-rose-400/40 dark:bg-rose-500/15'
                      : isSince310
                        ? 'border-teal-700/30 bg-teal-600/[0.06] dark:border-teal-400/30 dark:bg-teal-500/10'
                        : isBaseline
                          ? 'border-slate-300 bg-elevated/70 dark:border-slate-700 dark:bg-slate-900/70'
                          : 'border-hairline bg-panel dark:bg-obsidian/80'
                  }`}
                >
                  <div className="font-mono text-xs font-bold text-slate-900 dark:text-white tabular-nums">
                    v{step.version}
                  </div>
                  <div className="text-xs font-semibold text-teal-800 dark:text-teal-300 leading-tight">
                    {step.label}
                  </div>
                  <p className="text-[11px] text-slate-700 dark:text-slate-300 leading-snug">
                    {step.summary}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Breaking Change Highlight + 19 -> 10 Consolidation Matrix */}
        <div className="space-y-5">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-2 max-w-3xl">
              <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-rose-700/30 bg-rose-600/10 text-rose-800 dark:border-rose-400/35 dark:bg-rose-500/15 dark:text-rose-200 font-mono text-[11px]">
                <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                Breaking in v4.0.0 · No Legacy Alias Tools
              </div>
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                MCP Tool Consolidation Map (19 → 10)
              </h2>
              <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
                Every capability from all 19 prior tools is preserved inside 10 domain-aligned tools—cutting per-turn schema overhead while simplifying agent routing.
              </p>
            </div>

            <div role="group" aria-label="Filter consolidation map" className="flex flex-wrap gap-1.5">
              {[
                { id: 'all', label: 'All 10 Tools' },
                { id: 'merged', label: 'Consolidated Hubs' },
                { id: 'async', label: '7 Async Workers' },
              ].map((btn) => {
                const active = mapFilter === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setMapFilter(btn.id)}
                    className={`px-3 py-1.5 rounded-lg font-mono text-xs border transition-colors ${
                      active
                        ? 'border-teal-700/45 bg-teal-600/10 text-teal-900 dark:border-teal-400/50 dark:bg-teal-500/15 dark:text-teal-200 font-semibold'
                        : 'border-hairline bg-panel text-slate-700 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300'
                    }`}
                  >
                    {btn.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="glass-panel-elevated rounded-2xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse min-w-[700px]">
                <thead>
                  <tr className="border-b border-hairline bg-elevated/80 dark:bg-[#090d14] text-[11px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    <th className="py-3 px-4">v4.0 Tool</th>
                    <th className="py-3 px-4">Consolidates</th>
                    <th className="py-3 px-4">Actions / Scope</th>
                    <th className="py-3 px-4">What Changed</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline dark:divide-slate-800/80 text-xs">
                  {visibleMap.map((row) => (
                    <tr key={row.target} className="hover:bg-elevated/40 dark:hover:bg-slate-900/40 transition-colors">
                      <td className="py-3.5 px-4 align-top whitespace-nowrap">
                        <div className="flex items-center gap-2">
                          <code className="font-mono font-semibold text-teal-800 dark:text-teal-300 text-xs">
                            {row.target}
                          </code>
                          {row.async && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-700/30 text-amber-800 dark:border-amber-500/35 dark:text-amber-300 font-mono text-[10px]">
                              <Zap className="w-2.5 h-2.5" aria-hidden="true" />
                              async
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{row.category}</div>
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <div className="flex flex-wrap gap-1">
                          {row.from.map((oldName) => (
                            <code
                              key={oldName}
                              className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${
                                oldName === row.target
                                  ? 'border-hairline bg-elevated text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
                                  : 'border-rose-700/25 bg-rose-600/10 text-rose-800 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-200 line-through decoration-rose-600/60'
                              }`}
                            >
                              {oldName}
                            </code>
                          ))}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 align-top text-slate-700 dark:text-slate-300 font-mono text-[11px] max-w-[210px]">
                        {row.actions}
                      </td>
                      <td className="py-3.5 px-4 align-top text-slate-700 dark:text-slate-300 leading-relaxed max-w-[260px]">
                        {row.note}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Filterable Feature Pillars */}
        <div className="space-y-5">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
            <div className="space-y-1.5">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
                Feature Deep-Dive
              </h2>
              <p className="text-sm text-slate-700 dark:text-slate-300">
                Toggle between every upgrade since <code className="font-mono">v2.1.0</code>, only what shipped after <code className="font-mono">v3.1.0</code>, or breaking changes in <code className="font-mono">v4.0.0</code>.
              </p>
            </div>

            <div role="group" aria-label="Filter feature highlights" className="flex flex-wrap gap-1.5">
              {SCOPE_FILTERS.map((f) => {
                const active = scopeFilter === f.id;
                return (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setScopeFilter(f.id)}
                    className={`px-3 py-1.5 rounded-lg font-mono text-xs border transition-colors ${
                      active
                        ? 'border-teal-700/45 bg-teal-600/10 text-teal-900 dark:border-teal-400/50 dark:bg-teal-500/15 dark:text-teal-200 font-semibold'
                        : 'border-hairline bg-panel text-slate-700 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300'
                    }`}
                  >
                    {f.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visiblePillars.map((pillar) => {
              const Icon = ICON_MAP[pillar.icon] || Sparkles;
              const badge = BADGE_STYLE[pillar.accent] || BADGE_STYLE.teal;
              return (
                <article key={pillar.id} className="glass-panel rounded-2xl p-5 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border font-mono text-[10px] tabular-nums ${badge}`}>
                      {pillar.version}
                      {pillar.breaking ? ' · Breaking' : ''}
                    </span>
                    <Icon className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white">
                      {pillar.title}
                    </h3>
                    <p className="text-xs sm:text-sm text-teal-800 dark:text-teal-300 font-medium mt-0.5">
                      {pillar.tagline}
                    </p>
                  </div>
                  <ul className="space-y-1.5 pt-1">
                    {pillar.highlights.map((pt) => (
                      <li key={pt} className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 flex items-start gap-2 leading-relaxed">
                        <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-teal-700 dark:bg-teal-400 shrink-0" aria-hidden="true" />
                        <span>{pt}</span>
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
        </div>

        {/* 5 Built-In Offline Themes Showcase */}
        <div className="space-y-5">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-amber-700/30 bg-amber-500/15 text-amber-800 dark:border-amber-400/35 dark:text-amber-200 font-mono text-[11px]">
              <Palette className="w-3 h-3" aria-hidden="true" />
              3 New in v3.4.0 · Bundled Fonts Only
            </div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
              All 5 Built-In Offline Themes
            </h2>
            <p className="text-sm text-slate-700 dark:text-slate-300 max-w-2xl">
              Render completely offline with zero font downloads. Three new curated presets—<strong>Editorial Midnight</strong>, <strong>Warm Paper</strong>, and <strong>Terminal Slate</strong>—join Neutral Dark and Neutral Light.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
            {BUILTIN_THEMES.map((theme) => (
              <div
                key={theme.id}
                className="rounded-2xl border border-hairline bg-panel overflow-hidden shadow-sm dark:shadow-none flex flex-col"
              >
                <div
                  className="p-3.5 space-y-2 border-b border-hairline"
                  style={{ backgroundColor: theme.colors.background, color: theme.colors.text }}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="font-mono text-[10px] opacity-80 truncate">{theme.id}</span>
                    {theme.isNewIn4 && (
                      <span
                        className="px-1.5 py-0.5 rounded text-[9px] font-mono font-bold uppercase"
                        style={{ backgroundColor: theme.colors.accent, color: theme.colors.background }}
                      >
                        New
                      </span>
                    )}
                  </div>
                  <div className="font-display font-bold text-sm leading-tight">{theme.name}</div>
                  <div className="flex items-center gap-1 pt-1">
                    {['background', 'surface', 'accent', 'text', 'border'].map((k) => (
                      <span
                        key={k}
                        className="h-3.5 flex-1 rounded border border-black/15"
                        style={{ backgroundColor: theme.colors[k] }}
                        title={`${k}: ${theme.colors[k]}`}
                      />
                    ))}
                  </div>
                </div>
                <div className="p-3 space-y-1.5 text-[11px] flex-1 flex flex-col justify-between">
                  <p className="text-slate-700 dark:text-slate-300 leading-snug">{theme.description}</p>
                  <div className="font-mono text-[10px] text-slate-600 dark:text-slate-400 pt-1 border-t border-hairline">
                    {theme.fonts.heading} / {theme.fonts.mono}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Upgrade Checklist */}
        <div className="space-y-4">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-slate-900 dark:text-white">
            4-Step Upgrade Checklist
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {UPGRADE_STEPS.map((step, idx) => {
              const isCopied = copiedText === step.cmd;
              return (
                <div key={step.id} className="glass-panel rounded-2xl p-4 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs text-teal-700 dark:text-teal-300 tabular-nums">
                      STEP 0{idx + 1}
                    </span>
                    <button
                      type="button"
                      onClick={() => typeof onCopy === 'function' && onCopy(step.cmd)}
                      aria-label={`Copy command: ${step.cmd}`}
                      className="p-1.5 rounded-md border border-hairline bg-elevated hover:border-teal-700/40 text-slate-600 dark:text-slate-400 transition-colors"
                    >
                      {isCopied ? <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                  <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-white">
                    {step.title}
                  </h3>
                  <div className="rounded-lg bg-elevated/90 border border-slate-200 dark:bg-[#06090e] dark:border-slate-800 px-2.5 py-2 font-mono text-[10px] text-sky-800 dark:text-sky-300 flex items-start gap-1.5">
                    <Terminal className="w-3 h-3 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
                    <code className="break-all leading-relaxed">{step.cmd}</code>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-400 leading-relaxed flex-1">
                    {step.desc}
                  </p>
                </div>
              );
            })}
          </div>
        </div>

        {/* Footer Action Strip */}
        <div className="glass-panel-elevated rounded-2xl p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-display text-lg font-bold text-slate-900 dark:text-white">
              Ready to Inspect Every Action &amp; Release Note?
            </h2>
            <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              Jump straight to the searchable 10-tool MCP schema explorer or browse the full release history back to v0.1.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onJumpToTools}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-400 dark:hover:bg-teal-300 dark:text-[#07090d] font-semibold px-4 py-2 text-sm transition-colors"
            >
              <Wrench className="w-4 h-4" aria-hidden="true" />
              Browse 10 MCP Tools
            </button>
            <button
              type="button"
              onClick={onOpenChangelog}
              className="inline-flex items-center gap-2 rounded-xl border border-hairline bg-panel hover:border-slate-400 dark:hover:border-slate-500 text-slate-800 dark:text-slate-200 font-medium px-4 py-2 text-sm transition-colors"
            >
              <BookOpen className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              Full Changelog
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
