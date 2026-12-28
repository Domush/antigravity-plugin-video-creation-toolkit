import React, { useMemo, useState } from 'react';
import {
  Search,
  Wrench,
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  Zap,
  GitBranch,
} from 'lucide-react';
import { MCP_TOOLS, MCP_TOOL_SUMMARY } from '../data/tools.js';

export default function McpToolsSection({ copiedText = '', onCopy }) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('All');
  const [expanded, setExpanded] = useState({ vct_brand: true, vct_audio: true });

  const categories = useMemo(() => {
    const unique = Array.from(new Set(MCP_TOOLS.map((t) => t.category)));
    return ['All', ...unique];
  }, []);

  const filteredTools = useMemo(() => {
    const q = query.trim().toLowerCase();
    return MCP_TOOLS.filter((tool) => {
      if (category !== 'All' && tool.category !== category) return false;
      if (!q) return true;
      return (
        tool.name.toLowerCase().includes(q) ||
        tool.summary.toLowerCase().includes(q) ||
        tool.category.toLowerCase().includes(q) ||
        tool.actions.some((a) => a.toLowerCase().includes(q)) ||
        tool.params.some((p) => p.toLowerCase().includes(q)) ||
        (Array.isArray(tool.replaces) && tool.replaces.some((r) => r.toLowerCase().includes(q)))
      );
    });
  }, [category, query]);

  const toggleExpanded = (name) => {
    setExpanded((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  return (
    <section id="mcp-tools" className="py-16 sm:py-24 border-t border-hairline">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-3xl space-y-3">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-teal-700/25 bg-teal-600/10 text-teal-800 dark:border-teal-500/30 dark:bg-teal-500/10 dark:text-teal-300 font-mono text-xs">
              <Wrench className="w-3.5 h-3.5" />
              {MCP_TOOL_SUMMARY.totalTools} Consolidated MCP Tools · v4.0.0 Exact Schema
            </div>
            <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
              Complete MCP Tool Surface
            </h2>
            <p className="text-slate-700 dark:text-slate-400 text-sm sm:text-base leading-relaxed">
              Every tool, action, and scope parameter shipped in v4.0.0—consolidated from 19 down to 10 domain-aligned tools with zero legacy aliases. Highlights:{' '}
              <strong className="text-sky-700 dark:text-sky-300 font-mono">vct_brand [{MCP_TOOL_SUMMARY.brandActions}]</strong>,{' '}
              <strong className="text-teal-700 dark:text-teal-300 font-mono">vct_library [{MCP_TOOL_SUMMARY.libraryActions}]</strong>, and{' '}
              <strong className="text-violet-700 dark:text-violet-300 font-mono">vct_audio [{MCP_TOOL_SUMMARY.audioActions}]</strong>.
            </p>
          </div>

          <div className="flex flex-wrap gap-2 font-mono text-xs tabular-nums shrink-0">
            <span className="px-2.5 py-1.5 rounded-lg bg-elevated border border-hairline text-slate-800 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200">
              {MCP_TOOL_SUMMARY.totalTools} tools
            </span>
            <span className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-700/30 text-amber-800 dark:border-amber-500/35 dark:text-amber-300">
              {MCP_TOOL_SUMMARY.asyncTools} async:true
            </span>
            <span className="px-2.5 py-1.5 rounded-lg bg-teal-600/10 border border-teal-700/25 text-teal-800 dark:bg-teal-500/15 dark:border-teal-500/35 dark:text-teal-300">
              {MCP_TOOL_SUMMARY.scopedTools} series-scoped
            </span>
          </div>
        </div>

        {/* Search & Category Filters */}
        <div className="glass-panel rounded-2xl p-4 space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Search MCP tools, actions, and parameters"
              placeholder="Search tools, actions (e.g. rule_audit, master, video_spawn_cut), or legacy tool names..."
              className="w-full rounded-xl border border-slate-300 bg-panel dark:border-slate-700 dark:bg-slate-950 pl-10 pr-4 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 focus:border-teal-700 dark:focus:border-teal-400"
            />
          </div>
          <div role="group" aria-label="Filter MCP tools by category" className="flex flex-wrap gap-1.5">
            {categories.map((cat) => {
              const active = category === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setCategory(cat)}
                  className={`px-2.5 py-1 rounded-lg font-mono text-[11px] border transition-colors ${
                    active
                      ? 'border-teal-700/45 bg-teal-600/10 text-teal-900 dark:border-teal-400/50 dark:bg-teal-500/15 dark:text-teal-200 font-semibold'
                      : 'border-hairline bg-elevated/60 text-slate-700 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-400 dark:hover:text-slate-200'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </div>

        {/* Tools List */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filteredTools.map((tool) => {
            const isOpen = Boolean(expanded[tool.name]);
            const exampleJson = JSON.stringify(tool.example, null, 2);
            const isCopied = copiedText === exampleJson;
            const isFeatured = tool.name === 'vct_library' || tool.name === 'vct_brand' || tool.name === 'vct_audio';

            return (
              <div
                key={tool.name}
                className={`rounded-2xl border overflow-hidden transition-colors shadow-sm dark:shadow-none ${
                  isFeatured
                    ? 'border-teal-700/35 bg-teal-600/[0.03] dark:border-teal-500/40 dark:bg-[#0d141d]'
                    : 'border-hairline bg-panel dark:border-slate-800/90 dark:bg-[#0b1018]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleExpanded(tool.name)}
                  aria-expanded={isOpen}
                  aria-controls={`mcp-tool-panel-${tool.name}`}
                  className="w-full p-4 text-left flex items-start justify-between gap-3 hover:bg-elevated/50 dark:hover:bg-slate-900/50 transition-colors"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                        {tool.name}
                      </span>
                      {tool.actions.length > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded border font-mono text-[10px] tabular-nums ${
                            tool.name === 'vct_library'
                              ? 'bg-teal-600/15 border-teal-700/35 text-teal-900 dark:bg-teal-500/20 dark:border-teal-400/45 dark:text-teal-200'
                              : tool.name === 'vct_brand'
                                ? 'bg-sky-600/15 border-sky-700/35 text-sky-900 dark:bg-sky-500/20 dark:border-sky-400/45 dark:text-sky-200'
                                : 'bg-elevated border-hairline text-slate-700 dark:bg-slate-800 dark:border-slate-700 dark:text-slate-300'
                          }`}
                        >
                          {tool.actions.length} actions
                        </span>
                      )}
                      {tool.asyncCapable && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-700/30 text-amber-800 dark:border-amber-500/35 font-mono text-[10px] dark:text-amber-300">
                          <Zap className="w-2.5 h-2.5" />
                          async
                        </span>
                      )}
                      {tool.scoping.includes('seriesId') && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-600/10 border border-violet-700/25 text-violet-800 dark:bg-violet-500/15 dark:border-violet-500/35 font-mono text-[10px] dark:text-violet-300">
                          <GitBranch className="w-2.5 h-2.5" />
                          {tool.scoping.join('/')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-400 leading-relaxed">
                      {tool.summary}
                    </p>
                  </div>
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-1" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0 mt-1" />
                  )}
                </button>

                {isOpen && (
                  <div
                    id={`mcp-tool-panel-${tool.name}`}
                    className="px-4 pb-4 pt-2 border-t border-hairline dark:border-slate-800/80 space-y-3"
                  >
                    {tool.actions.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400">
                          Actions ({tool.actions.length})
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {tool.actions.map((act) => (
                            <span
                              key={act}
                              className="px-2 py-0.5 rounded bg-teal-600/10 border border-teal-700/20 text-teal-900 dark:bg-teal-500/10 dark:border-teal-500/25 font-mono text-[10px] dark:text-teal-200"
                            >
                              {act}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400">
                        Parameters ({tool.params.length})
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {tool.params.map((param) => (
                          <span
                            key={param}
                            className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${
                              param === 'seriesId' || param === 'videoId' || param === 'scope'
                                ? 'bg-violet-600/10 border-violet-700/25 text-violet-800 dark:bg-violet-500/15 dark:border-violet-500/35 dark:text-violet-200'
                                : 'bg-elevated border-hairline text-slate-700 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-300'
                            }`}
                          >
                            {param}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="relative rounded-lg bg-elevated/85 border border-slate-200 dark:bg-[#06090e] dark:border-slate-800 p-3 pr-10">
                      <pre className="font-mono text-[10px] text-sky-900 dark:text-sky-200 overflow-x-auto leading-relaxed">
                        {exampleJson}
                      </pre>
                      <button
                        type="button"
                        onClick={() => typeof onCopy === 'function' && onCopy(exampleJson)}
                        aria-label={`Copy example payload for ${tool.name}`}
                        className="absolute top-2 right-2 p-1 rounded hover:bg-slate-200 text-slate-600 hover:text-slate-900 dark:hover:bg-slate-800 dark:text-slate-400 dark:hover:text-white"
                      >
                        {isCopied ? <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {filteredTools.length === 0 && (
          <div className="rounded-xl border border-hairline dark:border-slate-800 bg-panel dark:bg-slate-950/70 p-8 text-center text-sm text-slate-600 dark:text-slate-400">
            No MCP tools match <span className="font-mono text-slate-900 dark:text-slate-200">&quot;{query}&quot;</span> in category <span className="font-mono text-slate-900 dark:text-slate-200">{category}</span>.
          </div>
        )}
      </div>
    </section>
  );
}
