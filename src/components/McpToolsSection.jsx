import React, { useState } from 'react';
import { Cpu, ChevronRight, Copy, Check } from 'lucide-react';
import { MCP_TOOLS } from '../data/tools.js';

export default function McpToolsSection({ copiedText, onCopy }) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const activeTool = MCP_TOOLS[selectedIdx];
  const isCopied = copiedText === activeTool.example;

  return (
    <section id="mcp-tools" className="py-16 sm:py-24 border-t border-slate-900 bg-slate-950/90">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-14">
          <div className="inline-flex items-center gap-2 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-3 py-1 rounded-full text-xs font-mono mb-3">
            <Cpu className="w-3.5 h-3.5" />
            Native Model Context Protocol
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            The 14 Dedicated MCP Tools
          </h2>
          <p className="text-slate-400 text-sm sm:text-base mt-2">
            Every tool is registered natively via <code className="text-slate-300">mcp_config.json</code> with strict JSON Schema validation in <code className="text-slate-300">lib/tool-schemas.js</code> and <code className="text-slate-300">lib/tool-schemas-script.js</code>.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Master List */}
          <div className="lg:col-span-4 space-y-1.5">
            {MCP_TOOLS.map((tool, idx) => (
              <button
                key={tool.id}
                type="button"
                onClick={() => setSelectedIdx(idx)}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl border transition-all flex items-center justify-between ${
                  selectedIdx === idx
                    ? 'bg-emerald-500/15 border-emerald-500 text-white shadow-sm'
                    : 'bg-slate-900/60 border-slate-800/80 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                }`}
              >
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-xs sm:text-sm font-bold text-emerald-300">
                      {tool.name}
                    </span>
                    {tool.asyncCapable && (
                      <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/25 text-[10px] font-mono">
                        async
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-400">{tool.category}</div>
                </div>
                <ChevronRight
                  className={`w-4 h-4 transition-transform ${
                    selectedIdx === idx ? 'text-emerald-400 translate-x-0.5' : 'text-slate-600'
                  }`}
                />
              </button>
            ))}
          </div>

          {/* Detail Inspector */}
          <div className="lg:col-span-8 bg-slate-900/70 border border-slate-800 rounded-2xl p-6 sm:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-4">
              <div>
                <span className="text-[11px] font-mono uppercase tracking-wider text-cyan-400">
                  {activeTool.category}
                </span>
                <h3 className="text-2xl font-extrabold font-mono text-white mt-0.5">
                  {activeTool.name}
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {activeTool.asyncCapable && (
                  <span className="px-2.5 py-1 rounded-full bg-cyan-500/10 text-cyan-300 border border-cyan-500/30 text-xs font-mono">
                    async: true supported
                  </span>
                )}
                <span className="px-2.5 py-1 rounded-full bg-indigo-500/10 text-indigo-300 border border-indigo-500/30 text-xs font-mono">
                  projectDir isolated
                </span>
                <span className="px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/30 text-xs font-mono">
                  MCP Tool
                </span>
              </div>
            </div>

            <p className="text-sm text-slate-300 leading-relaxed">{activeTool.description}</p>

            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-slate-400 mb-3">
                Input Parameters
              </div>
              {activeTool.params.length === 0 ? (
                <div className="text-xs font-mono text-slate-400 bg-slate-950/80 border border-slate-800 rounded-lg p-3">
                  No required parameters — pass <code className="text-emerald-300">{'{}'}</code> to inspect the workspace.
                </div>
              ) : (
                <div className="space-y-2">
                  {activeTool.params.map((p) => (
                    <div
                      key={p.name}
                      className="bg-slate-950/80 border border-slate-800 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
                    >
                      <div className="flex items-center gap-2">
                        <span className="text-emerald-300 font-semibold">{p.name}</span>
                        {p.req && (
                          <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px]">
                            required
                          </span>
                        )}
                      </div>
                      <span className="text-slate-400">{p.type}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-mono uppercase tracking-wider text-slate-400">
                  Sample Payload &amp; Output
                </span>
                <button
                  type="button"
                  onClick={() => onCopy(activeTool.example)}
                  className="text-xs font-mono text-slate-400 hover:text-emerald-400 flex items-center gap-1"
                >
                  {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {isCopied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="bg-black/90 border border-slate-800 rounded-xl p-4 text-xs font-mono text-emerald-300 overflow-x-auto leading-relaxed">
                <code>{activeTool.example}</code>
              </pre>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
