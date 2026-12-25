import React from 'react';
import {
  Workflow,
  ShieldCheck,
  Sparkles,
  Check,
  X,
  Lock,
  Cpu,
} from 'lucide-react';
import {
  LIFECYCLE_HOOKS,
  PIPELINE_STAGES,
  PRODUCTION_GATES,
  SKILLS,
} from '../data/siteContent.js';

const STAGE_ACCENTS = [
  'text-teal-800 border-teal-700/25 bg-teal-600/10 dark:text-teal-300 dark:border-teal-500/35 dark:bg-teal-500/10',
  'text-sky-800 border-sky-700/25 bg-sky-600/10 dark:text-sky-300 dark:border-sky-500/35 dark:bg-sky-500/10',
  'text-amber-800 border-amber-700/30 bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35 dark:bg-amber-500/10',
  'text-violet-800 border-violet-700/25 bg-violet-600/10 dark:text-violet-300 dark:border-violet-500/35 dark:bg-violet-500/10',
  'text-teal-800 border-teal-700/25 bg-teal-600/10 dark:text-teal-300 dark:border-teal-500/35 dark:bg-teal-500/10',
  'text-sky-800 border-sky-700/25 bg-sky-600/10 dark:text-sky-300 dark:border-sky-500/35 dark:bg-sky-500/10',
];

const COMPARISON_ROWS = [
  {
    label: 'Brand Consistency',
    adhoc: 'Re-typed colors and fonts drift every prompt',
    vct: '5-axis profile inherits Base → Parent → Series → Video',
  },
  {
    label: 'Derivative Cuts',
    adhoc: 'Duplicates multi-GB footage and resets scripts',
    vct: 'Spawn Cut links source media in place with lineage',
  },
  {
    label: 'Visual Verification',
    adhoc: 'Waits for full render to discover cropped text',
    vct: 'Mandatory contact sheet + 7–10s smoke-test gates',
  },
  {
    label: 'Revision Memory',
    adhoc: 'Fixes forgotten on the very next video',
    vct: 'Rules persist across Global, Workspace, and Series',
  },
  {
    label: 'Audio & Pacing',
    adhoc: 'Unnormalized cloud voiceovers & dead air',
    vct: 'Local Higgs Audio v3, Whisper trims, EBU R128 QA',
  },
];

export default function PipelineAndSkillsSection() {
  return (
    <section id="how-it-works" className="py-16 sm:py-24 border-t border-hairline">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-14">
        {/* Header */}
        <div className="max-w-3xl space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-violet-700/25 bg-violet-600/10 text-violet-800 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-300 font-mono text-xs">
            <Workflow className="w-3.5 h-3.5" />
            6-Stage Production Pipeline · 6 Skills
          </div>
          <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
            Engineered Repeatable Direction, Not Lucky Prompts
          </h2>
          <p className="text-slate-700 dark:text-slate-400 text-sm sm:text-base leading-relaxed">
            Six orchestrated stages, specialized Antigravity skills, hard production gates, and lifecycle hooks keep every render deterministic, local-first, and brand-locked.
          </p>
        </div>

        {/* 6-Stage Pipeline Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {PIPELINE_STAGES.map((stage, idx) => (
            <div key={stage.num} className="glass-panel rounded-2xl p-5 space-y-3 flex flex-col">
              <div className="flex items-center justify-between gap-2">
                <span className={`px-2.5 py-0.5 rounded-full border font-mono text-xs tabular-nums ${STAGE_ACCENTS[idx % STAGE_ACCENTS.length]}`}>
                  STAGE {stage.num}
                </span>
                <span className="font-mono text-[10px] text-slate-600 dark:text-slate-400 truncate">
                  {stage.tool}
                </span>
              </div>
              <h3 className="text-base font-display font-semibold text-slate-900 dark:text-white">
                {stage.title}
              </h3>
              <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-400 leading-relaxed flex-1">
                {stage.desc}
              </p>
            </div>
          ))}
        </div>

        {/* Comparison Card: Ad-Hoc Prompting vs VCT 3.1 */}
        <div className="glass-panel-elevated rounded-2xl overflow-hidden">
          <div className="px-5 py-4 border-b border-hairline dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 bg-elevated/70 dark:bg-[#090d14]">
            <h3 className="text-base font-display font-semibold text-slate-900 dark:text-white flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              Ad-Hoc Prompting vs. VCT 3.1
            </h3>
            <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
              Deterministic studio architecture
            </span>
          </div>
          <div className="divide-y divide-hairline dark:divide-slate-800/80">
            {COMPARISON_ROWS.map((row) => (
              <div
                key={row.label}
                className="grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-4 px-5 py-3.5 text-xs sm:text-sm items-center"
              >
                <div className="md:col-span-3 font-medium text-slate-900 dark:text-white">{row.label}</div>
                <div className="md:col-span-4 flex items-start gap-2 text-slate-600 dark:text-slate-400">
                  <X className="w-4 h-4 text-rose-700/85 dark:text-rose-400/80 shrink-0 mt-0.5" />
                  <span>{row.adhoc}</span>
                </div>
                <div className="md:col-span-5 flex items-start gap-2 text-teal-800 dark:text-teal-200">
                  <Check className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5" />
                  <span>{row.vct}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* 6 Skills Grid */}
        <div className="space-y-4">
          <h3 className="text-xl font-display font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Cpu className="w-5 h-5 text-sky-700 dark:text-sky-400" />
            Specialized Antigravity Skills ({SKILLS.length})
          </h3>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {SKILLS.map((skill) => (
              <div key={skill.id} className="rounded-xl border border-hairline dark:border-slate-800/90 bg-panel dark:bg-slate-950/75 p-4 space-y-2 shadow-sm dark:shadow-none">
                <div className="font-mono text-xs text-sky-800 bg-sky-600/10 border border-sky-700/25 dark:text-sky-300 dark:bg-sky-500/10 dark:border-sky-500/25 inline-block px-2 py-0.5 rounded">
                  {skill.id}
                </div>
                <h4 className="text-sm font-display font-semibold text-slate-900 dark:text-white">
                  {skill.title}
                </h4>
                <p className="text-xs text-slate-700 dark:text-slate-400 leading-relaxed">
                  {skill.desc}
                </p>
              </div>
            ))}
          </div>
        </div>

        {/* Production Gates + Lifecycle Hooks */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <div className="lg:col-span-8 space-y-4">
            <h3 className="text-xl font-display font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-teal-700 dark:text-teal-400" />
              Production Gates ({PRODUCTION_GATES.length})
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {PRODUCTION_GATES.map((gate) => (
                <div key={gate.id} className="rounded-xl border border-hairline dark:border-slate-800 bg-panel dark:bg-[#0b1018] p-4 space-y-1.5 shadow-sm dark:shadow-none">
                  <div className="text-xs font-display font-semibold text-teal-800 dark:text-teal-200">
                    {gate.title}
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-400 leading-relaxed">
                    {gate.desc}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <div className="lg:col-span-4 space-y-4">
            <h3 className="text-xl font-display font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Lock className="w-5 h-5 text-amber-700 dark:text-amber-400" />
              Lifecycle Hooks
            </h3>
            {LIFECYCLE_HOOKS.map((hook) => (
              <div
                key={hook.event}
                className="glass-panel rounded-xl p-4 space-y-3 border border-amber-700/30 dark:border-amber-500/25"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-700/30 text-amber-800 dark:border-amber-500/35 font-mono text-xs dark:text-amber-300">
                    {hook.event}
                  </span>
                  <span className="font-mono text-[10px] text-slate-600 dark:text-slate-400 tabular-nums">
                    timeout: {hook.timeoutSec}s
                  </span>
                </div>
                <div className="rounded-lg bg-elevated/80 border border-hairline dark:bg-slate-950 dark:border-slate-800 px-3 py-2 font-mono text-[11px] text-slate-800 dark:text-slate-300 break-all">
                  matcher: {hook.matcher}
                </div>
                <div className="font-mono text-[11px] text-teal-700 dark:text-teal-300">{hook.script}</div>
                <p className="text-xs text-slate-700 dark:text-slate-400 leading-relaxed">{hook.desc}</p>
              </div>
            ))}
            <div className="rounded-xl border border-hairline dark:border-slate-800 bg-panel dark:bg-slate-950/75 p-4 text-xs text-slate-700 dark:text-slate-400 leading-relaxed shadow-sm dark:shadow-none">
              <div className="font-mono text-[11px] text-sky-700 dark:text-sky-300 mb-1">Safe Auto-Migration</div>
              Earlier single-video <code className="text-slate-900 dark:text-slate-200">.vct/</code> workspaces auto-migrate atomically into <code className="text-slate-900 dark:text-slate-200">.vct/series/default/videos/default/</code> without overwriting source footage or history.
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
