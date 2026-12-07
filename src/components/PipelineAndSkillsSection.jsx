import React from 'react';
import {
  Workflow,
  AlertTriangle,
  CheckCircle2,
  Shield,
  Sparkles,
  Terminal,
} from 'lucide-react';
import {
  PIPELINE_STAGES,
  SKILLS,
  LIFECYCLE_HOOKS,
  PRODUCTION_GATES,
} from '../data/siteContent.js';

export default function PipelineAndSkillsSection() {
  return (
    <section id="how-it-works" className="py-16 sm:py-24 border-t border-slate-900 bg-slate-950/80">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 space-y-20">
        {/* Generic AI Video Slop vs. Video Creation Toolkit */}
        <div>
          <div className="text-center max-w-3xl mx-auto mb-12">
            <div className="inline-flex items-center gap-2 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-3 py-1 rounded-full text-xs font-mono mb-3">
              <Workflow className="w-3.5 h-3.5" />
              Why VCT?
            </div>
            <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
              Ad-Hoc Prompting vs. Video Creation Toolkit
            </h2>
            <p className="text-slate-400 text-sm sm:text-base mt-2">
              Replace brittle one-off video prompts and wasted full-length renders with deterministic brand locking, storyboard verification, and code-driven rendering.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="bg-slate-900/50 border border-rose-500/25 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 text-rose-400 font-mono text-sm font-bold">
                <AlertTriangle className="w-4 h-4" />
                Generic AI Video Prompts
              </div>
              <ul className="space-y-3 text-sm text-slate-400">
                <li>• Guesses random colors, fonts, FPS, and caption placement on every turn.</li>
                <li>• Renders entire multi-minute videos blindly before checking shot framing.</li>
                <li>• Re-generates unrelated scenes when you ask to fix a typo at 0:23.</li>
                <li>• Leaves raw Whisper JSON and FFmpeg stderr flooding your chat context.</li>
              </ul>
            </div>

            <div className="bg-slate-900/70 border border-emerald-500/35 rounded-2xl p-6 space-y-4 glow-emerald-sm">
              <div className="flex items-center gap-2 text-emerald-400 font-mono text-sm font-bold">
                <CheckCircle2 className="w-4 h-4" />
                Antigravity Video Creation Toolkit
              </div>
              <ul className="space-y-3 text-sm text-slate-300">
                <li>• Locks palette, typography, script voice, and TTS cloning profile into <code className="text-emerald-300">.vct/BRAND.md</code> first.</li>
                <li>• Authors timed scripts (<code className="text-emerald-300">vct_script</code>) &amp; synthesizes local <code className="text-emerald-300">Higgs Audio v3</code> voiceovers with Whisper captions.</li>
                <li>• Previews candidate assets for approval, inspects aspect-aware storyboard stills, &amp; runs 7–10s smoke tests + <code className="text-emerald-300">async: true</code> jobs.</li>
                <li>• Patches only the target segment/shot (<code className="text-emerald-300">patch_segment</code> / <code className="text-emerald-300">synthesize_segment</code>) and saves rules via <code className="text-emerald-300">vct_learn</code>.</li>
              </ul>
            </div>
          </div>
        </div>

        {/* 6-Stage Production Pipeline */}
        <div>
          <div className="text-center max-w-3xl mx-auto mb-10">
            <h3 className="text-xl sm:text-2xl font-bold text-white">
              Coherent 6-Stage Production Pipeline
            </h3>
            <p className="text-slate-400 text-sm mt-2">
              Every stage maps directly to local MCP tools and progressive workflow skills.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {PIPELINE_STAGES.map((stage) => (
              <div
                key={stage.num}
                className="bg-slate-900/70 border border-slate-800 hover:border-emerald-500/40 rounded-xl p-5 transition-colors space-y-2.5"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-mono font-bold text-emerald-400 bg-emerald-500/10 border border-emerald-500/30 px-2 py-0.5 rounded">
                    Stage {stage.num}
                  </span>
                  <code className="text-[11px] font-mono text-cyan-300">{stage.tool}</code>
                </div>
                <h4 className="text-base font-bold text-white">{stage.title}</h4>
                <p className="text-xs text-slate-400 leading-relaxed">{stage.desc}</p>
              </div>
            ))}
          </div>
        </div>

        {/* 6 Skills + 3 Hooks + 9 Gates */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-6 space-y-6">
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-sm font-mono text-cyan-400 uppercase tracking-wider">
                <Sparkles className="w-4 h-4" />
                6 Guided Agent Skills
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {SKILLS.map((skill) => (
                  <div
                    key={skill.id}
                    className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 space-y-1.5"
                  >
                    <div className="font-mono text-xs text-emerald-400 font-semibold">{skill.id}</div>
                    <div className="text-sm font-bold text-white">{skill.title}</div>
                    <p className="text-xs text-slate-400 leading-relaxed">{skill.desc}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex items-center gap-2 text-sm font-mono text-emerald-400 uppercase tracking-wider">
                <Terminal className="w-4 h-4" />
                3 Lifecycle Hooks
              </div>
              <div className="space-y-2.5">
                {LIFECYCLE_HOOKS.map((hk) => (
                  <div
                    key={hk.hook}
                    className="bg-slate-900/60 border border-slate-800 rounded-xl p-3.5 space-y-1"
                  >
                    <div className="flex items-center justify-between text-xs font-mono">
                      <span className="text-white font-bold">{hk.hook}</span>
                      <span className="text-slate-500">{hk.file}</span>
                    </div>
                    <p className="text-xs text-slate-400">{hk.desc}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-6 space-y-3">
            <div className="flex items-center gap-2 text-sm font-mono text-indigo-400 uppercase tracking-wider">
              <Shield className="w-4 h-4" />
              9 Always-On Production Gates
            </div>
            <div className="bg-slate-900/60 border border-slate-800 rounded-xl p-4 sm:p-5 space-y-3">
              {PRODUCTION_GATES.map((gate) => (
                <div key={gate.title} className="text-xs leading-relaxed border-b border-slate-800/70 last:border-b-0 pb-2.5 last:pb-0">
                  <div className="font-semibold text-white">{gate.title}</div>
                  <div className="text-slate-400 mt-0.5">{gate.desc}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
