import React, { useState, useMemo } from 'react';
import {
  ArrowLeft,
  Search,
  Calendar,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';

export default function ChangelogView({
  changelogData,
  latestVersion,
  loading,
  sourceLabel,
  onBackHome,
}) {
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const matchesItem = (item, version) =>
      !q ||
      item.title.toLowerCase().includes(q) ||
      item.desc.toLowerCase().includes(q) ||
      version.includes(q);
    return changelogData
      .map((rel) => {
        const added =
          filterType === 'changed' || filterType === 'fixed'
            ? []
            : (rel.added || []).filter((item) => matchesItem(item, rel.version));
        const changed =
          filterType === 'added' || filterType === 'fixed'
            ? []
            : (rel.changed || []).filter((item) => matchesItem(item, rel.version));
        const fixed =
          filterType === 'added' || filterType === 'changed'
            ? []
            : (rel.fixed || []).filter((item) => matchesItem(item, rel.version));
        if (added.length === 0 && changed.length === 0 && fixed.length === 0) return null;
        return { ...rel, added, changed, fixed };
      })
      .filter(Boolean);
  }, [changelogData, search, filterType]);

  return (
    <section className="py-12 sm:py-16 min-h-[75vh]">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <button
            type="button"
            onClick={onBackHome}
            className="inline-flex items-center gap-2 text-xs font-mono text-slate-300 hover:text-emerald-400 bg-slate-900 border border-slate-800 px-3.5 py-2 rounded-lg transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            Back to Overview
          </button>

          <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
            {loading && <RefreshCw className="w-3.5 h-3.5 animate-spin text-emerald-400" />}
            <span>Source: {sourceLabel}</span>
            <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              Latest v{latestVersion}
            </span>
          </div>
        </div>

        <div className="space-y-2">
          <h1 className="text-3xl sm:text-4xl font-extrabold text-white tracking-tight">
            Release Changelog
          </h1>
          <p className="text-slate-400 text-sm sm:text-base">
            Version history for <code className="text-slate-300">antigravity-plugin-video-creation-toolkit</code>.
          </p>
        </div>

        {/* Filter Bar */}
        <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between bg-slate-900/70 border border-slate-800 rounded-xl p-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter features, presets, engines, or versions..."
              className="w-full bg-black/50 border border-slate-800 rounded-lg pl-9 pr-3 py-2 text-xs font-mono text-white placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex items-center gap-2">
            {[
              ['all', 'All Types'],
              ['added', 'Added Only'],
              ['changed', 'Changed Only'],
              ['fixed', 'Fixed Only'],
            ].map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterType(key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-mono font-medium transition-colors ${
                  filterType === key
                    ? 'bg-emerald-500 text-slate-950 font-bold'
                    : 'bg-black/40 text-slate-400 hover:text-white border border-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Release List */}
        <div className="space-y-8">
          {filtered.length === 0 ? (
            <div className="text-center py-16 bg-slate-900/40 border border-slate-800 rounded-xl font-mono text-xs text-slate-400">
              No release entries match &quot;{search}&quot;.
            </div>
          ) : (
            filtered.map((rel) => (
              <article
                key={rel.version}
                className="bg-slate-900/70 border border-slate-800 rounded-xl p-6 sm:p-8 hover:border-emerald-500/40 transition-colors"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4 mb-6">
                  <div className="flex items-center gap-3">
                    <span className="text-2xl font-extrabold text-white font-mono">
                      v{rel.version}
                    </span>
                    {rel.isLatest && (
                      <span className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-2.5 py-0.5 rounded-full text-xs font-mono font-semibold">
                        Latest Published
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-4 text-xs font-mono text-slate-400">
                    <div className="flex items-center gap-1.5">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      <span>{rel.date}</span>
                    </div>
                    <a
                      href={`https://github.com/Domush/antigravity-plugin-video-creation-toolkit/releases/tag/v${rel.version}`}
                      target="_blank"
                      rel="noreferrer"
                      className="hover:text-emerald-400 transition-colors flex items-center gap-1"
                    >
                      GitHub Tag <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>

                {rel.added && rel.added.length > 0 && (
                  <div className="mb-6 space-y-3">
                    <div className="flex items-center gap-2">
                      <span className="bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 px-2 py-0.5 rounded text-[11px] font-mono font-bold uppercase tracking-wider">
                        Added
                      </span>
                      <span className="text-xs text-slate-400 font-mono">
                        ({rel.added.length} capabilities)
                      </span>
                    </div>
                    <ul className="space-y-3">
                      {rel.added.map((item) => (
                        <li
                          key={item.title}
                          className="bg-slate-950/60 border border-slate-800/80 rounded-lg p-3.5"
                        >
                          <div className="text-sm font-semibold text-white">{item.title}</div>
                          <p className="text-xs text-slate-400 mt-1 leading-relaxed">{item.desc}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {rel.changed && rel.changed.length > 0 && (
                  <div className="mb-6 space-y-3">
                    <div className="flex items-center gap-2">
                      <span className="bg-indigo-500/10 text-indigo-400 border border-indigo-500/30 px-2 py-0.5 rounded text-[11px] font-mono font-bold uppercase tracking-wider">
                        Changed
                      </span>
                      <span className="text-xs text-slate-400 font-mono">
                        ({rel.changed.length} updates)
                      </span>
                    </div>
                    <ul className="space-y-3">
                      {rel.changed.map((item) => (
                        <li
                          key={item.title}
                          className="bg-slate-950/60 border border-slate-800/80 rounded-lg p-3.5"
                        >
                          <div className="text-sm font-semibold text-white">{item.title}</div>
                          <p className="text-xs text-slate-400 mt-1 leading-relaxed">{item.desc}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {rel.fixed && rel.fixed.length > 0 && (
                  <div className="space-y-3">
                    <span className="bg-cyan-500/10 text-cyan-400 border border-cyan-500/30 px-2 py-0.5 rounded text-[11px] font-mono font-bold uppercase tracking-wider">
                      Fixed
                    </span>
                    <ul className="space-y-3">
                      {rel.fixed.map((item) => (
                        <li
                          key={item.title}
                          className="bg-slate-950/60 border border-slate-800/80 rounded-lg p-3.5"
                        >
                          <div className="text-sm font-semibold text-white">{item.title}</div>
                          <p className="text-xs text-slate-400 mt-1 leading-relaxed">{item.desc}</p>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </article>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
