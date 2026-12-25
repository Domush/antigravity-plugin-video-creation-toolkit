import React, { useState, useMemo } from 'react';
import {
  FolderTree,
  GitBranch,
  Link2,
  Film,
  ShieldCheck,
  Clock,
  ChevronRight,
} from 'lucide-react';
import {
  SERIES_TREE,
  resolveVideoProvenance,
  getScopeBadgeState,
} from '../data/seriesMock.js';

const SCOPE_OPTIONS = Object.freeze([
  { id: 'workspace', label: 'Workspace Base' },
  { id: 'series', label: 'Series' },
  { id: 'video', label: 'This Video' },
]);

const STATUS_BADGE = Object.freeze({
  ready: 'bg-teal-600/10 text-teal-800 border-teal-700/25 dark:bg-teal-400/15 dark:text-teal-300 dark:border-teal-400/35',
  rendering: 'bg-amber-500/15 text-amber-800 border-amber-700/30 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/35',
  storyboard: 'bg-sky-600/10 text-sky-800 border-sky-700/25 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/35',
});

const SCOPE_BADGE_STYLE = Object.freeze({
  inherited: 'bg-slate-200/80 text-slate-700 border-slate-300 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700',
  overridden: 'bg-amber-500/15 text-amber-800 border-amber-700/30 dark:bg-amber-400/15 dark:text-amber-300 dark:border-amber-400/40',
  'video-override': 'bg-violet-600/10 text-violet-800 border-violet-700/30 dark:bg-violet-400/15 dark:text-violet-200 dark:border-violet-400/40',
  base: 'bg-sky-600/10 text-sky-800 border-sky-700/30 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/40',
});

const RULE_SCOPE_STYLE = Object.freeze({
  global: 'bg-slate-200/80 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200 dark:border-slate-600',
  workspace: 'bg-sky-600/10 text-sky-800 border-sky-700/25 dark:bg-sky-400/15 dark:text-sky-300 dark:border-sky-400/35',
  series: 'bg-violet-600/10 text-violet-800 border-violet-700/25 dark:bg-violet-400/15 dark:text-violet-200 dark:border-violet-400/35',
});

function formatDuration(sec) {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

export default function SeriesLibrarySection() {
  const [selectedSeriesId, setSelectedSeriesId] = useState('reviews-shorts');
  const [selectedVideoId, setSelectedVideoId] = useState('rev-ep01-short');
  const [activeScope, setActiveScope] = useState('video');

  const resolvedState = useMemo(
    () => resolveVideoProvenance(selectedSeriesId, selectedVideoId),
    [selectedSeriesId, selectedVideoId]
  );

  const handleSelectSeries = (series) => {
    setSelectedSeriesId(series.id);
    if (series.videos.length > 0) {
      setSelectedVideoId(series.videos[0].id);
    }
    setActiveScope('series');
  };

  const handleSelectVideo = (series, video) => {
    setSelectedSeriesId(series.id);
    setSelectedVideoId(video.id);
    setActiveScope('video');
  };

  const axisRows = useMemo(() => {
    const { provenance } = resolvedState;
    const entries = [];
    for (const axisName of ['format', 'theme', 'medium', 'editorial']) {
      const fields = provenance[axisName] || {};
      for (const [field, meta] of Object.entries(fields)) {
        entries.push({
          key: `${axisName}.${field}`,
          axis: axisName,
          field,
          ...meta,
          badge: getScopeBadgeState(meta, activeScope),
        });
      }
    }
    return entries;
  }, [resolvedState, activeScope]);

  const overrideCount = axisRows.filter((r) => r.badge.status === 'overridden').length;
  const activeTargetPath =
    activeScope === 'workspace'
      ? '.vct/profile.json'
      : activeScope === 'series'
        ? resolvedState.series.path
        : resolvedState.video.path;

  return (
    <section id="series" className="py-16 sm:py-20 border-b border-hairline bg-elevated/40 dark:bg-panel/35">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-mono uppercase tracking-[0.18em] text-violet-700 dark:text-violet-300">
              Multi-Video &amp; Series Inheritance
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
              Inherit Once. Override Sparsely. Spawn Cuts Without Copies.
            </h2>
            <p className="text-slate-700 dark:text-slate-300 text-sm sm:text-base leading-relaxed">
              Every series and video stores only sparse 4-axis diffs resolved across{' '}
              <span className="font-mono text-xs sm:text-sm text-slate-900 dark:text-slate-100">
                Workspace Base → Parent Series → Series → This Video
              </span>
              . Click any node below to inspect live provenance and rule cascades.
            </p>
          </div>
          <div className="glass-panel rounded-xl px-3.5 py-2.5 inline-flex items-center gap-3 self-start lg:self-auto text-xs font-mono">
            <span className="text-slate-600 dark:text-slate-400">Active diffs:</span>
            <span className="text-amber-700 dark:text-amber-300 font-semibold tabular-nums">
              {overrideCount} overridden
            </span>
            <span className="text-slate-400 dark:text-slate-600">|</span>
            <span className="text-violet-700 dark:text-violet-300 font-semibold tabular-nums">
              {resolvedState.rules.length} active rules
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Series & Video Tree */}
          <aside className="lg:col-span-4 glass-panel rounded-panel p-4 space-y-4">
            <div className="flex items-center justify-between border-b border-hairline pb-3">
              <span className="inline-flex items-center gap-2 font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                <FolderTree className="w-4 h-4 text-violet-700 dark:text-violet-400" aria-hidden="true" />
                Workspace Library Tree
              </span>
              <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400">3 SERIES</span>
            </div>

            <div className="space-y-3">
              {SERIES_TREE.map((series) => {
                const isSeriesSelected =
                  selectedSeriesId === series.id && activeScope === 'series';
                return (
                  <div
                    key={series.id}
                    className={`rounded-xl border transition-colors ${
                      selectedSeriesId === series.id
                        ? 'border-violet-700/40 bg-violet-600/5 dark:border-violet-400/45 dark:bg-elevated/60'
                        : 'border-hairline bg-elevated/40 dark:bg-obsidian/60'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => handleSelectSeries(series)}
                      aria-pressed={isSeriesSelected}
                      className="w-full text-left px-3 py-2.5 flex items-start justify-between gap-2 rounded-t-xl hover:bg-elevated/80 transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                            {series.name}
                          </span>
                          {series.extends && (
                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-600/10 border border-violet-700/25 text-violet-800 dark:bg-violet-400/15 dark:border-violet-400/35 text-[10px] font-mono dark:text-violet-200">
                              <GitBranch className="w-3 h-3" aria-hidden="true" />
                              ← {series.extends}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-1 line-clamp-2">
                          {series.description}
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
                    </button>

                    <div className="px-2.5 pb-2.5 space-y-1.5">
                      {series.videos.map((video) => {
                        const isVideoActive =
                          selectedSeriesId === series.id &&
                          selectedVideoId === video.id &&
                          activeScope === 'video';
                        return (
                          <button
                            key={video.id}
                            type="button"
                            onClick={() => handleSelectVideo(series, video)}
                            aria-pressed={isVideoActive}
                            className={`w-full text-left rounded-lg border px-2.5 py-2 transition-colors space-y-1 ${
                              isVideoActive
                                ? 'border-teal-700/45 bg-teal-600/10 dark:border-teal-400/50 dark:bg-teal-400/10'
                                : 'border-hairline bg-panel/90 hover:border-slate-400 dark:hover:border-slate-500'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="inline-flex items-center gap-1.5 font-mono text-[11px] text-slate-900 dark:text-slate-100 font-medium">
                                <Film className="w-3 h-3 text-teal-700 dark:text-teal-400 shrink-0" aria-hidden="true" />
                                {video.id}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded border text-[10px] font-mono ${
                                  STATUS_BADGE[video.status] || STATUS_BADGE.ready
                                }`}
                              >
                                {video.status}
                              </span>
                            </div>
                            <div className="text-xs text-slate-700 dark:text-slate-300 truncate">{video.title}</div>
                            <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-600 dark:text-slate-400">
                              <span className="tabular-nums inline-flex items-center gap-1">
                                <Clock className="w-3 h-3" aria-hidden="true" />
                                {formatDuration(video.durationSec)}
                              </span>
                              {video.spawnedFrom && (
                                <span className="inline-flex items-center gap-1 text-violet-700 dark:text-violet-300">
                                  <Link2 className="w-3 h-3" aria-hidden="true" />
                                  Spawn Cut
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </aside>

          {/* Right Live Provenance Inspector */}
          <div className="lg:col-span-8 glass-panel-elevated rounded-panel p-4 sm:p-5 space-y-5">
            {/* 3-Way Studio Scope Pill + Path */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-hairline pb-4">
              <div className="min-w-0">
                <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate">
                  Inspecting: <span className="text-teal-700 dark:text-teal-300">{activeTargetPath}</span>
                </div>
                <h3 className="font-display font-semibold text-base sm:text-lg text-slate-900 dark:text-slate-50 mt-0.5">
                  {activeScope === 'workspace'
                    ? 'Workspace Base Defaults'
                    : activeScope === 'series'
                      ? `${resolvedState.series.name} (${resolvedState.series.id})`
                      : resolvedState.video.title}
                </h3>
              </div>

              <div
                role="group"
                aria-label="Studio 3-way scope selector"
                className="inline-flex rounded-xl border border-hairline bg-elevated dark:bg-obsidian p-1 shrink-0"
              >
                {SCOPE_OPTIONS.map((opt) => {
                  const selected = activeScope === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => setActiveScope(opt.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono whitespace-nowrap transition-colors ${
                        selected
                          ? 'bg-violet-700 dark:bg-violet-500 text-white font-semibold'
                          : 'text-slate-700 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Companion Cut Lineage Callout */}
            {resolvedState.video.spawnedFrom && (
              <div className="rounded-xl border border-violet-700/30 bg-violet-600/10 dark:border-violet-400/40 dark:bg-violet-400/10 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <Link2 className="w-4 h-4 text-violet-700 dark:text-violet-300 mt-0.5 shrink-0" aria-hidden="true" />
                  <div className="space-y-0.5">
                    <div className="text-xs font-semibold text-violet-900 dark:text-violet-100">
                      Companion Cut Lineage (<code className="font-mono text-violet-800 dark:text-violet-200">sourceMediaRefs</code> read-only)
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-200">
                      Spawned from{' '}
                      <code className="font-mono text-teal-800 dark:text-teal-300">{resolvedState.video.spawnedFrom}</code>{' '}
                      — shares original footage and Whisper transcript in place with{' '}
                      <strong className="text-slate-900 dark:text-white">0 bytes duplicated</strong>.
                    </p>
                  </div>
                </div>
                <span className="shrink-0 px-2 py-1 rounded-md border border-violet-700/25 bg-panel text-violet-800 dark:border-violet-400/35 dark:bg-obsidian text-[10px] font-mono dark:text-violet-200">
                  linked read-only
                </span>
              </div>
            )}

            {/* Leaf-Level Provenance Table */}
            <div className="overflow-x-auto rounded-xl border border-hairline">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="bg-elevated dark:bg-obsidian/90 text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400 border-b border-hairline">
                  <tr>
                    <th className="py-2.5 px-3">Axis / Field</th>
                    <th className="py-2.5 px-3">Resolved Value</th>
                    <th className="py-2.5 px-3 hidden sm:table-cell">Origin Layer</th>
                    <th className="py-2.5 px-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline bg-panel/90 dark:bg-panel/70">
                  {axisRows.map((row) => {
                    const isHex = typeof row.value === 'string' && /^#[0-9a-f]{6}$/i.test(row.value);
                    return (
                      <tr key={row.key} className="hover:bg-elevated/60 dark:hover:bg-elevated/50 transition-colors">
                        <td className="py-2 px-3 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                          <span className="text-slate-500">{row.axis}.</span>
                          <span className="text-slate-900 dark:text-slate-100">{row.field}</span>
                        </td>
                        <td className="py-2 px-3 font-mono text-teal-700 dark:text-teal-300 whitespace-nowrap">
                          <span className="inline-flex items-center gap-2">
                            {isHex && (
                              <span
                                className="w-3 h-3 rounded-sm border border-slate-300 dark:border-white/20 shrink-0"
                                style={{ backgroundColor: row.value }}
                                aria-hidden="true"
                              />
                            )}
                            <span className="tabular-nums">{String(row.value)}</span>
                          </span>
                        </td>
                        <td className="py-2 px-3 text-slate-600 dark:text-slate-400 hidden sm:table-cell whitespace-nowrap">
                          {row.label}
                        </td>
                        <td className="py-2 px-3 text-right whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-full border text-[10px] font-mono ${
                              SCOPE_BADGE_STYLE[row.badge.status] || SCOPE_BADGE_STYLE.inherited
                            }`}
                          >
                            {row.badge.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* 4-Tier Learned Rules Cascade */}
        <div className="glass-panel rounded-panel p-4 sm:p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
              <h3 className="font-display font-semibold text-sm sm:text-base text-slate-900 dark:text-slate-100">
                Learned Rules Cascade
              </h3>
            </div>
            <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
              Global → Workspace → Parent Series → Series
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {resolvedState.rules.map((rule) => (
              <div
                key={rule.id}
                className="rounded-xl border border-hairline bg-elevated/55 dark:bg-obsidian/80 p-3.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`px-2 py-0.5 rounded border text-[10px] font-mono ${
                      RULE_SCOPE_STYLE[rule.scope] || RULE_SCOPE_STYLE.global
                    }`}
                  >
                    {rule.scopeLabel}
                  </span>
                  <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                    {rule.timestamp ? `@ ${rule.timestamp}` : rule.date}
                  </span>
                </div>
                <p className="text-xs text-slate-800 dark:text-slate-200 leading-relaxed">{rule.rule}</p>
                <div className="text-[10px] font-mono text-slate-600 dark:text-slate-500">
                  category: <span className="text-slate-800 dark:text-slate-300">{rule.category}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
