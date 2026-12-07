import React, { useState } from 'react';
import {
  MessageSquare,
  Copy,
  Check,
  FolderOpen,
  Sparkles,
  Terminal,
  FileCode2,
  Wrench,
  Layers,
  ArrowRight,
} from 'lucide-react';
import { ONBOARDING_STEPS, EXAMPLE_WORKFLOWS } from '../data/workflows.js';

function CopyButton({ text, copiedText, onCopy, label = 'Copy prompt' }) {
  const isCopied = copiedText === text;
  return (
    <button
      type="button"
      onClick={() => onCopy(text)}
      aria-label={isCopied ? 'Copied to clipboard' : `${label} to clipboard`}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 hover:border-emerald-500/50 text-xs font-mono text-slate-200 transition-colors shrink-0"
    >
      {isCopied ? (
        <Check className="w-3.5 h-3.5 text-emerald-400" />
      ) : (
        <Copy className="w-3.5 h-3.5 text-slate-400" />
      )}
      <span>{isCopied ? 'Copied' : label}</span>
    </button>
  );
}

export default function WorkflowWalkthroughSection({ copiedText, onCopy }) {
  const [activeId, setActiveId] = useState(EXAMPLE_WORKFLOWS[0].id);
  const activeWorkflow =
    EXAMPLE_WORKFLOWS.find((item) => item.id === activeId) || EXAMPLE_WORKFLOWS[0];

  return (
    <section
      id="examples"
      className="py-16 sm:py-24 border-t border-slate-900 bg-slate-950/90"
    >
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        {/* Header */}
        <div className="text-center max-w-3xl mx-auto space-y-3">
          <div className="inline-flex items-center gap-2 bg-emerald-500/10 text-emerald-300 border border-emerald-500/25 px-3.5 py-1 rounded-full text-xs font-mono">
            <Sparkles className="w-3.5 h-3.5" />
            Zero Manual CLI Needed
          </div>
          <h2 className="text-2xl sm:text-4xl font-bold tracking-tight text-white">
            Start Here: Your First Video in Plain English
          </h2>
          <p className="text-slate-400 text-sm sm:text-base">
            Install the plugin once, open any folder in Google Antigravity, and describe what you want to make.
            Antigravity automatically enforces brand locking, media consent previews, script pacing, Higgs Audio v3 voiceovers, async job tracking, storyboarding, 7–10s smoke tests, and visual QA.
          </p>
        </div>

        {/* 3-Step Plain-English Onboarding Strip */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {ONBOARDING_STEPS.map((item, idx) => {
            const isInstallStep = idx === 0;
            const isCopied = copiedText === item.command;
            return (
              <div
                key={item.step}
                className="bg-slate-900/75 border border-slate-800 rounded-2xl p-5 flex flex-col justify-between gap-3 hover:border-emerald-500/40 transition-colors"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded">
                      Step {item.step}
                    </span>
                    {idx === 0 && <Terminal className="w-4 h-4 text-emerald-400" />}
                    {idx === 1 && <FolderOpen className="w-4 h-4 text-cyan-400" />}
                    {idx === 2 && <MessageSquare className="w-4 h-4 text-indigo-400" />}
                  </div>
                  <h3 className="text-base font-bold text-white">{item.title}</h3>
                  <p className="text-xs text-slate-400 leading-relaxed">{item.desc}</p>
                </div>

                {isInstallStep ? (
                  <button
                    type="button"
                    onClick={() => onCopy(item.command)}
                    aria-label={
                      isCopied
                        ? 'Install command copied to clipboard'
                        : `Copy install command: ${item.command}`
                    }
                    className="w-full text-left bg-black/80 border border-slate-800 hover:border-emerald-500/50 rounded-lg px-3 py-2 font-mono text-[11px] text-slate-200 flex items-center justify-between gap-2 transition-colors"
                  >
                    <span className="truncate">{item.command}</span>
                    {isCopied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    )}
                  </button>
                ) : (
                  <div className="bg-black/60 border border-slate-800/80 rounded-lg px-3 py-2 font-mono text-[11px] text-cyan-300 truncate">
                    {item.command}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 4 Interactive End-to-End Example Tabs */}
        <div className="space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-lg sm:text-xl font-bold text-white">
                4 Real-World End-to-End Walkthroughs
              </h3>
              <p className="text-xs sm:text-sm text-slate-400">
                Select a scenario to inspect the exact prompt, MCP tools, curated presets, <code className="text-slate-300">.vct/</code> artifacts, and timestamped revision loop.
              </p>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Example video workflows"
            className="grid grid-cols-2 lg:grid-cols-4 gap-2.5"
          >
            {EXAMPLE_WORKFLOWS.map((wf) => {
              const selected = wf.id === activeWorkflow.id;
              return (
                <button
                  key={wf.id}
                  id={`tab-${wf.id}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-controls={`panel-${wf.id}`}
                  onClick={() => setActiveId(wf.id)}
                  className={`text-left px-4 py-3 rounded-xl border transition-all ${
                    selected
                      ? 'bg-emerald-500/15 border-emerald-500 text-white shadow-sm glow-emerald-sm'
                      : 'bg-slate-900/70 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                  }`}
                >
                  <div className="text-xs sm:text-sm font-bold truncate">{wf.shortLabel}</div>
                  <div className="text-[11px] font-mono text-emerald-400/90 mt-0.5 truncate">
                    {wf.badge}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Active Workflow Detail Card */}
          <div
            role="tabpanel"
            id={`panel-${activeWorkflow.id}`}
            aria-labelledby={`tab-${activeWorkflow.id}`}
            className="bg-slate-900/80 border border-slate-800 rounded-2xl p-5 sm:p-7 space-y-6"
          >
            {/* Overview & Badges */}
            <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 border-b border-slate-800 pb-5">
              <div className="space-y-2 max-w-2xl">
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                  <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                    {activeWorkflow.formatMeta}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                    engine: {activeWorkflow.primaryEngine}
                  </span>
                  {activeWorkflow.brandTemplates.map((bt) => (
                    <span
                      key={bt}
                      className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30"
                    >
                      brand: {bt}
                    </span>
                  ))}
                </div>
                <h4 className="text-xl sm:text-2xl font-bold text-white">
                  {activeWorkflow.title}
                </h4>
                <p className="text-xs sm:text-sm text-slate-300">{activeWorkflow.goal}</p>
              </div>

              <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3.5 text-xs space-y-2 lg:w-80 shrink-0">
                <div className="font-mono text-[11px] uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5 text-cyan-400" />
                  Presets &amp; Workspace Inputs
                </div>
                <div className="text-[11px] font-mono text-slate-300">
                  <span className="text-slate-500">Styles:</span>{' '}
                  {activeWorkflow.stylePresets.join(', ')}
                </div>
                <div className="text-[11px] font-mono text-slate-300">
                  <span className="text-slate-500">Shots:</span>{' '}
                  {activeWorkflow.shotPresets.join(', ')}
                </div>
                <div className="text-[11px] font-mono text-slate-300">
                  <span className="text-slate-500">Skills:</span>{' '}
                  {activeWorkflow.skills.join(', ')}
                </div>
                <div className="text-[11px] font-mono text-slate-400 pt-1 border-t border-slate-800">
                  <span className="text-slate-500">Files:</span>{' '}
                  {activeWorkflow.workspaceFiles.join(' • ')}
                </div>
              </div>
            </div>

            {/* Starter Prompt Box */}
            <div className="bg-black/70 border border-emerald-500/30 rounded-xl p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-mono font-semibold text-emerald-400">
                  <MessageSquare className="w-3.5 h-3.5" />
                  What You Type in Antigravity (Starter Prompt)
                </div>
                <CopyButton
                  text={activeWorkflow.starterPrompt}
                  copiedText={copiedText}
                  onCopy={onCopy}
                />
              </div>
              <p className="text-xs sm:text-sm text-slate-200 leading-relaxed font-mono bg-slate-950/80 border border-slate-800 rounded-lg p-3">
                &ldquo;{activeWorkflow.starterPrompt}&rdquo;
              </p>
            </div>

            {/* Step-by-Step Stage Walkthrough */}
            <div className="space-y-3">
              <div className="text-xs font-mono uppercase tracking-wider text-slate-400">
                End-to-End Stage Execution
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {activeWorkflow.stages.map((st) => (
                  <div
                    key={st.stage}
                    className="bg-slate-950/80 border border-slate-800 rounded-xl p-4 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono font-bold text-emerald-400">
                        {st.stage}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-600" />
                    </div>
                    <div className="text-xs text-slate-300">
                      <span className="font-semibold text-white">You:</span> {st.userSays}
                    </div>
                    <div className="text-[11px] font-mono text-cyan-300 bg-slate-900/90 border border-slate-800 rounded-lg px-2.5 py-1.5">
                      {st.pluginRuns}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <FileCode2 className="w-3.5 h-3.5 text-indigo-400 shrink-0" />
                      {st.artifacts.map((art) => (
                        <code
                          key={art}
                          className="text-[10px] font-mono px-2 py-0.5 rounded bg-indigo-500/10 text-indigo-300 border border-indigo-500/20"
                        >
                          {art}
                        </code>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Timestamped Revision Example */}
            <div className="bg-amber-500/5 border border-amber-500/30 rounded-xl p-4 sm:p-5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-mono font-bold text-amber-300">
                  <Wrench className="w-4 h-4" />
                  Timestamped Revision Note ({activeWorkflow.revisionExample.timestamp})
                </div>
                <span className="text-[11px] font-mono text-amber-200/80 bg-amber-500/10 px-2 py-0.5 rounded border border-amber-500/20">
                  Surgical Shot Patch + vct_learn
                </span>
              </div>
              <p className="text-xs sm:text-sm text-white font-medium">
                &ldquo;{activeWorkflow.revisionExample.note}&rdquo;
              </p>
              <p className="text-xs text-slate-300">
                {activeWorkflow.revisionExample.pluginAction}
              </p>
              <code className="block text-[11px] font-mono text-emerald-300 bg-black/70 border border-slate-800 rounded-lg px-3 py-2 overflow-x-auto">
                {activeWorkflow.revisionExample.learnedRule}
              </code>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
