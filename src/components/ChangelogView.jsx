import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Sparkles,
  RefreshCw,
  Wrench,
  GitBranch,
  Palette,
} from 'lucide-react';

const HIGHLIGHTS = [
  {
    version: 'v3.1.0',
    tone: 'border-teal-700/30 bg-teal-600/10 text-teal-800 dark:border-teal-500/40 dark:bg-teal-500/10 dark:text-teal-200',
    icon: GitBranch,
    title: 'Multi-Video & Series Library',
    summary:
      'Inheriting series hierarchies, sparse 4-axis overrides, Spawn Cut derivative lineage without media duplication, Series-scoped learned rules, and Studio switcher with tagged Activity workers.',
  },
  {
    version: 'v3.0.0',
    tone: 'border-violet-700/30 bg-violet-600/10 text-violet-800 dark:border-violet-500/40 dark:bg-violet-500/10 dark:text-violet-200',
    icon: Palette,
    title: '5-Axis Profiles & 25 Mediums',
    summary:
      'Separated Format, Theme, Medium & Motion, Voice & Editorial, and Shot Recipes with 13 installable HyperFrames FRAME.md presets, VoltAgent awesome-design-md support, and font auditing.',
  },
];

const FILTERS = ['all', 'added', 'changed', 'fixed'];

const BUCKET_META = {
  added: {
    label: 'Added',
    tone: 'bg-teal-600/10 text-teal-800 border-teal-700/25 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/35',
  },
  changed: {
    label: 'Changed',
    tone: 'bg-sky-600/10 text-sky-800 border-sky-700/25 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/35',
  },
  fixed: {
    label: 'Fixed',
    tone: 'bg-amber-500/15 text-amber-800 border-amber-700/30 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35',
  },
};

const INLINE_MARKDOWN_PATTERN = /(\*\*[^*]+\*\*|`[^`]+`)/g;

/**
 * Safely render inline markdown (**bold** and `code`) as React elements
 * without injecting raw HTML.
 */
function renderInlineMarkdown(text) {
  if (typeof text !== 'string' || text.length === 0) {
    return null;
  }
  const parts = text.split(INLINE_MARKDOWN_PATTERN);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-slate-900 dark:text-slate-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-elevated border border-hairline text-teal-800 dark:bg-slate-900 dark:border-slate-800 font-mono text-[11px] dark:text-teal-200"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

export default function ChangelogView({
  changelogData = [],
  latestVersion = '3.1.0',
  loading = false,
  sourceLabel = 'Bundled Fallback',
  onBackHome,
}) {
  const [filter, setFilter] = useState('all');

  const releases = useMemo(
    () => (Array.isArray(changelogData) ? changelogData : []),
    [changelogData]
  );

  return (
    <section className="py-12 sm:py-16 min-h-[75vh]">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl border border-slate-300 bg-panel hover:border-teal-700/45 text-slate-800 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-900/80 dark:hover:border-teal-400/50 text-sm dark:text-slate-200 dark:hover:text-white transition-colors shadow-sm dark:shadow-none"
          >
            <ArrowLeft className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            Back to Overview
          </button>

          <div className="flex items-center gap-2 font-mono text-xs">
            <span className="px-2.5 py-1 rounded-full bg-teal-600/10 border border-teal-700/25 text-teal-800 dark:bg-teal-500/15 dark:border-teal-500/35 dark:text-teal-300">
              Latest: v{latestVersion}
            </span>
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-panel border border-hairline text-slate-700 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-300">
              <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin text-teal-700 dark:text-teal-400' : 'text-slate-500'}`} />
              {loading ? 'Checking live CHANGELOG…' : sourceLabel}
            </span>
          </div>
        </div>

        <div className="space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-sky-700/25 bg-sky-600/10 text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300 font-mono text-xs">
            <BookOpen className="w-3.5 h-3.5" />
            Release History
          </div>
          <h1 className="text-3xl sm:text-5xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
            Changelog &amp; Release Highlights
          </h1>
          <p className="text-slate-700 dark:text-slate-400 text-sm sm:text-base max-w-2xl leading-relaxed">
            Automatically synced with GitHub <code className="text-slate-900 dark:text-slate-200">CHANGELOG.md</code> and the npm registry, falling back cleanly to bundled v{latestVersion} release notes when offline.
          </p>
        </div>

        {/* v3.1.0 & v3.0.0 Highlight Banners */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {HIGHLIGHTS.map((item) => {
            const Icon = item.icon;
            return (
              <div key={item.version} className="glass-panel-elevated rounded-2xl p-5 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className={`px-2.5 py-0.5 rounded-full border font-mono text-xs ${item.tone}`}>
                    {item.version}
                  </span>
                  <Icon className="w-4 h-4 text-slate-600 dark:text-slate-300" />
                </div>
                <h2 className="text-lg font-display font-bold text-slate-900 dark:text-white">{item.title}</h2>
                <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-400 leading-relaxed">{item.summary}</p>
              </div>
            );
          })}
        </div>

        {/* Filter Pills */}
        <div
          role="group"
          aria-label="Filter changelog entries"
          className="flex flex-wrap items-center gap-2 border-b border-hairline dark:border-slate-800 pb-4"
        >
          {FILTERS.map((key) => {
            const active = filter === key;
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(key)}
                className={`px-3 py-1.5 rounded-lg font-mono text-xs uppercase tracking-wider border transition-colors ${
                  active
                    ? 'border-teal-700/45 bg-teal-600/10 text-teal-900 dark:border-teal-400/50 dark:bg-teal-500/15 dark:text-teal-200 font-semibold'
                    : 'border-hairline bg-panel text-slate-700 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400 dark:hover:text-slate-200'
                }`}
              >
                {key}
              </button>
            );
          })}
        </div>

        {/* Release Timeline */}
        <div className="space-y-6">
          {releases.map((rel) => {
            const buckets = ['added', 'changed', 'fixed'].filter(
              (b) => (filter === 'all' || filter === b) && Array.isArray(rel[b]) && rel[b].length > 0
            );
            if (buckets.length === 0 && filter !== 'all') return null;

            return (
              <article key={rel.version} className="glass-panel rounded-2xl p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-hairline dark:border-slate-800/80">
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-xl font-display font-bold text-slate-900 dark:text-white font-mono">
                      v{rel.version}
                    </h2>
                    {rel.isLatest && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-teal-600/10 border border-teal-700/30 text-teal-800 dark:bg-teal-500/15 dark:border-teal-400/40 font-mono text-[10px] dark:text-teal-300">
                        <Sparkles className="w-3 h-3" />
                        Latest
                      </span>
                    )}
                  </div>
                  {rel.date && (
                    <span className="font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                      {rel.date}
                    </span>
                  )}
                </div>

                <div className="space-y-4">
                  {buckets.map((bucket) => (
                    <div key={bucket} className="space-y-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded border font-mono text-[10px] uppercase tracking-wider ${BUCKET_META[bucket].tone}`}
                      >
                        <Wrench className="w-2.5 h-2.5" />
                        {BUCKET_META[bucket].label}
                      </span>
                      <ul className="space-y-1.5 pl-1">
                        {rel[bucket].map((entry, idx) => (
                          <li key={`${bucket}-${idx}`} className="text-xs sm:text-sm text-slate-700 dark:text-slate-300 leading-relaxed flex items-start gap-2">
                            <span className="mt-1.5 w-1.5 h-1.5 rounded-full bg-teal-700 dark:bg-teal-400 shrink-0" />
                            <span>
                              <strong className="text-slate-900 dark:text-slate-100">{renderInlineMarkdown(entry.title)}</strong>
                              {entry.desc ? <span className="text-slate-600 dark:text-slate-400"> — {renderInlineMarkdown(entry.desc)}</span> : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
