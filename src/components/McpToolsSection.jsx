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
  const [expanded, setExpanded] = useState({ vct_library: true, vct_brand: true });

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
        tool.params.some((p) => p.toLowerCase().includes(q))
      );
    });
  }, [category, query]);

  const toggleExpanded = (name) => {
    setExpanded((prev) => ({ ...prev, [name]: !prev[name] }));
  };

  return (
    <section id="mcp-tools" className="py-16 sm:py-24 border-t border-slate-800/70">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
          <div className="max-w-3xl space-y-3">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-teal-500/30 bg-teal-500/10 text-teal-300 font-mono text-xs">
              <Wrench className="w-3.5 h-3.5" />
              {MCP_TOOL_SUMMARY.totalTools} Local MCP Tools · v3.1.0 Exact Schema
            </div>
            <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-white">
              Complete MCP Tool Surface
            </h2>
            <p className="text-slate-400 text-sm sm:text-base leading-relaxed">
              Every tool, action, and scope parameter shipped in v3.1.0—highlighting{' '}
              <strong className="text-teal-300 font-mono">vct_library [14 actions]</strong> and{' '}
              <strong className="text-sky-300 font-mono">vct_brand [9 actions]</strong> with multi-video <code className="text-slate-200">seriesId</code> / <code className="text-slate-200">videoId</code> scoping.
            </p>
          </div>

          <div className="flex flex-wrap gap-2 font-mono text-xs tabular-nums shrink-0">
            <span className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-slate-200">
              {MCP_TOOL_SUMMARY.totalTools} tools
            </span>
            <span className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/35 text-amber-300">
              {MCP_TOOL_SUMMARY.asyncTools} async:true
            </span>
            <span className="px-2.5 py-1.5 rounded-lg bg-teal-500/15 border border-teal-500/35 text-teal-300">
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
              placeholder="Search tools, actions (e.g. video_spawn_cut, install_theme), or parameters..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 pl-10 pr-4 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-teal-400"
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
                      ? 'border-teal-400/50 bg-teal-500/15 text-teal-200'
                      : 'border-slate-800 bg-slate-900/70 text-slate-400 hover:text-slate-200'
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
            const isFeatured = tool.name === 'vct_library' || tool.name === 'vct_brand';

            return (
              <div
                key={tool.name}
                className={`rounded-2xl border overflow-hidden transition-colors ${
                  isFeatured
                    ? 'border-teal-500/40 bg-[#0d141d]'
                    : 'border-slate-800/90 bg-[#0b1018]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => toggleExpanded(tool.name)}
                  aria-expanded={isOpen}
                  aria-controls={`mcp-tool-panel-${tool.name}`}
                  className="w-full p-4 text-left flex items-start justify-between gap-3 hover:bg-slate-900/50 transition-colors"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-sm font-semibold text-white">
                        {tool.name}
                      </span>
                      {tool.actions.length > 0 && (
                        <span
                          className={`px-1.5 py-0.5 rounded border font-mono text-[10px] tabular-nums ${
                            tool.name === 'vct_library'
                              ? 'bg-teal-500/20 border-teal-400/45 text-teal-200'
                              : tool.name === 'vct_brand'
                                ? 'bg-sky-500/20 border-sky-400/45 text-sky-200'
                                : 'bg-slate-800 border-slate-700 text-slate-300'
                          }`}
                        >
                          {tool.actions.length} actions
                        </span>
                      )}
                      {tool.asyncCapable && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 font-mono text-[10px] text-amber-300">
                          <Zap className="w-2.5 h-2.5" />
                          async
                        </span>
                      )}
                      {tool.scoping.includes('seriesId') && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/35 font-mono text-[10px] text-violet-300">
                          <GitBranch className="w-2.5 h-2.5" />
                          {tool.scoping.join('/')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {tool.summary}
                    </p>
                  </div>
                  {isOpen ? (
                    <ChevronDown className="w-4 h-4 text-teal-400 shrink-0 mt-1" />
                  ) : (
                    <ChevronRight className="w-4 h-4 text-slate-500 shrink-0 mt-1" />
                  )}
                </button>

                {isOpen && (
                  <div
                    id={`mcp-tool-panel-${tool.name}`}
                    className="px-4 pb-4 pt-2 border-t border-slate-800/80 space-y-3"
                  >
                    {tool.actions.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                          Actions ({tool.actions.length})
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {tool.actions.map((act) => (
                            <span
                              key={act}
                              className="px-2 py-0.5 rounded bg-teal-500/10 border border-teal-500/25 font-mono text-[10px] text-teal-200"
                            >
                              {act}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="space-y-1.5">
                      <div className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                        Parameters ({tool.params.length})
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {tool.params.map((param) => (
                          <span
                            key={param}
                            className={`px-1.5 py-0.5 rounded border font-mono text-[10px] ${
                              param === 'seriesId' || param === 'videoId' || param === 'scope'
                                ? 'bg-violet-500/15 border-violet-500/35 text-violet-200'
                                : 'bg-slate-900 border-slate-800 text-slate-300'
                            }`}
                          >
                            {param}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="relative rounded-lg bg-[#06090e] border border-slate-800 p-3 pr-10">
                      <pre className="font-mono text-[10px] text-sky-200 overflow-x-auto leading-relaxed">
                        {exampleJson}
                      </pre>
                      <button
                        type="button"
                        onClick={() => typeof onCopy === 'function' && onCopy(exampleJson)}
                        aria-label={`Copy example payload for ${tool.name}`}
                        className="absolute top-2 right-2 p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
                      >
                        {isCopied ? <Check className="w-3.5 h-3.5 text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {filteredTools.length === 0 && (
          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-8 text-center text-sm text-slate-400">
            No MCP tools match <span className="font-mono text-slate-200">"{query}"</span> in category <span className="font-mono text-slate-200">{category}</span>.
          </div>
        )}
      </div>
    </section>
  );
}
