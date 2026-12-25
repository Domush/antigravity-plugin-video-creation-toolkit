import React, { useRef, useState } from 'react';
import { PlayCircle, Copy, Check, ArrowRight, Terminal } from 'lucide-react';
import { EXAMPLE_WORKFLOWS, ONBOARDING_STEPS } from '../data/workflows.js';

export default function WorkflowWalkthroughSection({ copiedText = '', onCopy }) {
  const [activeId, setActiveId] = useState(EXAMPLE_WORKFLOWS[0].id);
  const tabRefs = useRef([]);
  const activeWorkflow =
    EXAMPLE_WORKFLOWS.find((w) => w.id === activeId) || EXAMPLE_WORKFLOWS[0];

  const handleTabKeyDown = (event, index) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % EXAMPLE_WORKFLOWS.length;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + EXAMPLE_WORKFLOWS.length) % EXAMPLE_WORKFLOWS.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = EXAMPLE_WORKFLOWS.length - 1;
    if (nextIndex === -1) return;
    event.preventDefault();
    setActiveId(EXAMPLE_WORKFLOWS[nextIndex].id);
    if (tabRefs.current[nextIndex]) tabRefs.current[nextIndex].focus();
  };

  const handleCopy = (cmd) => {
    if (typeof onCopy === 'function') {
      onCopy(cmd);
    }
  };

  return (
    <section id="examples" className="py-16 sm:py-24 border-t border-hairline">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
        <div className="max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-teal-700/25 bg-teal-600/10 text-teal-800 dark:border-teal-500/30 dark:bg-teal-500/10 dark:text-teal-300 font-mono text-xs">
            <PlayCircle className="w-3.5 h-3.5" />
            Onboarding &amp; 4 End-to-End Workflows
          </div>
          <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
            From Fresh Workspace to Mastered Multi-Cut Series
          </h2>
          <p className="text-slate-700 dark:text-slate-400 text-sm sm:text-base leading-relaxed">
            Start in four steps, then explore real v3.1.0 call sequences spanning Series Companion Cuts, native <code className="text-slate-900 dark:text-slate-200">FRAME.md</code> theme installs, Higgs Audio v3 rough cuts, and mixed-media Blender CGI.
          </p>
        </div>

        {/* 4-Step Onboarding Stepper */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {ONBOARDING_STEPS.map((step) => {
            const isCopied = copiedText === step.cmd;
            return (
              <div key={step.step} className="glass-panel rounded-2xl p-4 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-teal-700 dark:text-teal-300 tabular-nums">
                    STEP {step.step}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopy(step.cmd)}
                    aria-label={`Copy command for step ${step.step}`}
                    className="p-1.5 rounded-md border border-hairline bg-elevated hover:border-teal-700/40 text-slate-600 hover:text-teal-800 dark:border-slate-800 dark:bg-slate-900/80 dark:hover:border-teal-400/50 dark:text-slate-400 dark:hover:text-teal-300 transition-colors"
                  >
                    {isCopied ? <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
                <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                  {step.title}
                </h3>
                <code className="block rounded-lg bg-elevated/90 border border-slate-200 dark:bg-slate-950 dark:border-slate-800 px-2.5 py-2 font-mono text-[10px] text-sky-800 dark:text-sky-300 break-all">
                  {step.cmd}
                </code>
                <p className="text-xs text-slate-700 dark:text-slate-400 leading-relaxed flex-1">
                  {step.desc}
                </p>
              </div>
            );
          })}
        </div>

        {/* Interactive Workflow Selector */}
        <div className="glass-panel-elevated rounded-2xl overflow-hidden">
          <div
            role="tablist"
            aria-label="Example production workflows"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border-b border-hairline dark:border-slate-800 bg-elevated/70 dark:bg-[#090d14]"
          >
            {EXAMPLE_WORKFLOWS.map((wf, index) => {
              const active = wf.id === activeId;
              return (
                <button
                  key={wf.id}
                  ref={(el) => { tabRefs.current[index] = el; }}
                  id={`workflow-tab-${wf.id}`}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  aria-controls={`workflow-panel-${wf.id}`}
                  tabIndex={active ? 0 : -1}
                  onClick={() => setActiveId(wf.id)}
                  onKeyDown={(e) => handleTabKeyDown(e, index)}
                  className={`p-4 text-left border-b-2 transition-colors ${
                    active
                      ? 'border-teal-700 bg-teal-600/10 text-slate-900 dark:border-teal-400 dark:bg-teal-500/10 dark:text-white'
                      : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-elevated dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-900/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-[10px] font-mono uppercase tracking-wider text-teal-700 dark:text-teal-300">
                      {wf.badge}
                    </span>
                    <ArrowRight className={`w-3.5 h-3.5 transition-opacity ${active ? 'opacity-100 text-teal-700 dark:text-teal-300' : 'opacity-0'}`} />
                  </div>
                  <div className="text-xs sm:text-sm font-display font-semibold leading-snug">
                    {wf.title}
                  </div>
                </button>
              );
            })}
          </div>

          <div
            id={`workflow-panel-${activeWorkflow.id}`}
            role="tabpanel"
            aria-labelledby={`workflow-tab-${activeWorkflow.id}`}
            className="p-5 sm:p-6 space-y-6"
          >
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="max-w-2xl space-y-1.5">
                <h3 className="text-xl font-display font-bold text-slate-900 dark:text-white">
                  {activeWorkflow.title}
                </h3>
                <p className="text-sm text-slate-700 dark:text-slate-400 leading-relaxed">
                  {activeWorkflow.summary}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs font-mono shrink-0">
                <span className="px-2.5 py-1 rounded-lg bg-elevated border border-hairline text-slate-800 dark:bg-slate-900 dark:border-slate-700 dark:text-slate-200">
                  {activeWorkflow.duration}
                </span>
                <span className="px-2.5 py-1 rounded-lg bg-sky-600/10 border border-sky-700/25 text-sky-800 dark:bg-sky-500/15 dark:border-sky-500/35 dark:text-sky-300">
                  {activeWorkflow.engine}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {activeWorkflow.steps.map((step, idx) => {
                const isCopied = copiedText === step.cmd;
                return (
                  <div key={step.label} className="rounded-xl border border-hairline dark:border-slate-800 bg-panel dark:bg-slate-950/80 p-4 space-y-2.5 shadow-sm dark:shadow-none">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-5 h-5 rounded-md bg-teal-600/10 border border-teal-700/25 text-teal-800 dark:bg-teal-500/15 dark:border-teal-400/35 font-mono text-[10px] dark:text-teal-300 flex items-center justify-center tabular-nums shrink-0">
                          {idx + 1}
                        </span>
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {step.label}
                        </span>
                      </div>
                      <span className="px-2 py-0.5 rounded bg-elevated border border-hairline text-amber-800 dark:bg-slate-900 dark:border-slate-700 font-mono text-[10px] dark:text-amber-300 shrink-0">
                        {step.tool}
                      </span>
                    </div>

                    <div className="relative rounded-lg bg-elevated/80 border border-slate-200 dark:bg-[#06090e] dark:border-slate-800/90 p-2.5 pr-9">
                      <Terminal className="w-3 h-3 text-slate-500 inline mr-1.5" />
                      <code className="font-mono text-[11px] text-teal-800 dark:text-teal-200 break-all">
                        {step.cmd}
                      </code>
                      <button
                        type="button"
                        onClick={() => handleCopy(step.cmd)}
                        aria-label={`Copy MCP call for ${step.label}`}
                        className="absolute top-2 right-2 p-1 rounded hover:bg-slate-200 text-slate-600 hover:text-slate-900 dark:hover:bg-slate-800 dark:text-slate-400 dark:hover:text-white transition-colors"
                      >
                        {isCopied ? <Check className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>

                    <p className="text-xs text-slate-700 dark:text-slate-400 leading-relaxed">
                      {step.detail}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
