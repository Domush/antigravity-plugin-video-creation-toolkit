import React from 'react';
import {
  Sparkles,
  ArrowRight,
  Layers,
  Youtube,
  AudioWaveform,
  ShieldCheck,
  Palette,
  Lock,
  BookOpen,
} from 'lucide-react';
import { WHATS_NEW_STATS, FEATURE_PILLARS, RELEASE_TIMELINE } from '../data/whatsNew.js';

const ICON_MAP = {
  Layers,
  Youtube,
  AudioWaveform,
  ShieldCheck,
  Palette,
  Lock,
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

const SPOTLIGHT_IDS = [
  'production-resilience-42',
  'caption-alignment-41',
  'mcp-consolidation',
  'youtube-publish',
  'audio-hub',
  'rule-governance',
];

export default function WhatsNewSection({ onOpenWhatsNew, onOpenChangelog }) {
  const spotlights = SPOTLIGHT_IDS.map((id) => FEATURE_PILLARS.find((p) => p.id === id)).filter(Boolean);

  return (
    <section
      id="whats-new-4"
      className="py-16 sm:py-20 border-b border-hairline bg-elevated/35 dark:bg-panel/30"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        {/* Header */}
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-3xl space-y-3">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-rose-700/30 bg-rose-600/10 text-rose-800 dark:border-rose-400/35 dark:bg-rose-500/10 dark:text-rose-200 font-mono text-xs">
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
              v4 Release Series · Latest v4.2.0
            </div>
            <h2 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 dark:text-slate-50">
              What&apos;s New in v4
            </h2>
            <p className="text-slate-700 dark:text-slate-300 text-sm sm:text-base leading-relaxed">
              The biggest leap in Video Creation Toolkit history. Since the last official release (<code className="font-mono text-slate-900 dark:text-slate-100">v2.1.0</code>) and last website update (<code className="font-mono text-slate-900 dark:text-slate-100">v3.1.0</code>), we streamlined the MCP surface from <strong className="text-slate-900 dark:text-white">19 → 10 tools</strong>, added narration auto-chunking, canonical caption parity (&gt;=98%), safer FFmpeg selection, progress-aware render timeouts, profile-driven production &amp; publish gates, YouTube OAuth2 publishing, and 3 new offline themes.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onOpenWhatsNew}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-400 dark:hover:bg-teal-300 dark:text-[#07090d] font-semibold px-4 py-2.5 text-sm transition-colors shadow-glow-teal"
            >
              Open Full v4 Guide
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onOpenChangelog}
              className="inline-flex items-center gap-2 rounded-xl border border-hairline bg-panel hover:border-slate-400 dark:hover:border-slate-500 text-slate-800 dark:text-slate-200 font-medium px-4 py-2.5 text-sm transition-colors"
            >
              <BookOpen className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              Changelog
            </button>
          </div>
        </div>

        {/* 4 Headline Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
          {WHATS_NEW_STATS.map((stat) => (
            <div key={stat.label} className="glass-panel rounded-2xl p-4 relative overflow-hidden">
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

        {/* Compact Release Leap Strip */}
        <div className="glass-panel rounded-2xl p-4 overflow-x-auto">
          <div className="flex items-center gap-2 min-w-[680px]">
            {RELEASE_TIMELINE.map((node, idx) => {
              const isLatest = node.version === '4.2.0';
              const isBaseline = node.version === '2.1.0';
              return (
                <React.Fragment key={node.version}>
                  <div
                    className={`flex-1 min-w-0 rounded-xl border px-3 py-2 ${
                      isLatest
                        ? 'border-rose-700/35 bg-rose-600/10 dark:border-rose-400/40 dark:bg-rose-500/15'
                        : isBaseline
                          ? 'border-slate-300 bg-elevated/80 dark:border-slate-700 dark:bg-slate-900/70'
                          : 'border-hairline bg-panel/90 dark:bg-obsidian/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`font-mono text-xs font-bold tabular-nums ${
                          isLatest
                            ? 'text-rose-800 dark:text-rose-200'
                            : 'text-teal-800 dark:text-teal-300'
                        }`}
                      >
                        v{node.version}
                      </span>
                      {isLatest && (
                        <span className="text-[9px] font-mono uppercase tracking-wider px-1.5 py-0.5 rounded bg-rose-700/15 text-rose-800 dark:bg-rose-400/20 dark:text-rose-200">
                          Now
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] font-medium text-slate-800 dark:text-slate-200 leading-tight mt-0.5">
                      {node.label}
                    </div>
                  </div>
                  {idx < RELEASE_TIMELINE.length - 1 && (
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 dark:text-slate-600 shrink-0" aria-hidden="true" />
                  )}
                </React.Fragment>
              );
            })}
          </div>
        </div>

        {/* 6 Spotlight Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {spotlights.map((item) => {
            const Icon = ICON_MAP[item.icon] || Sparkles;
            const badge = BADGE_STYLE[item.accent] || BADGE_STYLE.teal;
            return (
              <article
                key={item.id}
                className="glass-panel-elevated rounded-2xl p-5 flex flex-col gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border font-mono text-[10px] tabular-nums ${badge}`}>
                    {item.version}
                    {item.breaking ? ' · Breaking' : ''}
                  </span>
                  <Icon className="w-4 h-4 text-slate-600 dark:text-slate-300 shrink-0" aria-hidden="true" />
                </div>
                <h3 className="font-display text-lg font-bold text-slate-900 dark:text-white leading-snug">
                  {item.title}
                </h3>
                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed flex-1">
                  {item.tagline}
                </p>
                <div className="pt-2 border-t border-hairline text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                  {item.highlights[0]}
                </div>
              </article>
            );
          })}
        </div>

        {/* Bottom CTA Strip */}
        <div className="glass-panel rounded-2xl p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 border-teal-700/25 dark:border-teal-400/25">
          <div className="space-y-1">
            <div className="font-display font-bold text-slate-900 dark:text-white text-base">
              Upgrading from v2.1.0 or v3.1.0?
            </div>
            <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
              See the full interactive <strong className="font-mono">19 → 10</strong> tool migration table, preview all 5 built-in offline themes, and grab the 4-step upgrade checklist.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenWhatsNew}
            className="shrink-0 inline-flex items-center gap-2 rounded-xl border border-teal-700/35 bg-teal-600/10 hover:bg-teal-600/15 text-teal-900 dark:border-teal-400/40 dark:bg-teal-400/10 dark:hover:bg-teal-400/20 dark:text-teal-200 font-semibold px-4 py-2 text-xs sm:text-sm transition-colors"
          >
            Explore Migration &amp; 4.0 Features
            <ArrowRight className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
