import React, { useMemo, useState } from 'react';
import {
  Cpu,
  AlertTriangle,
  ArrowRight,
  Layers,
  Film,
  Sparkles,
  CheckCircle2,
  XCircle,
  Package,
} from 'lucide-react';
import { FORMATS } from '../data/axes.js';
import { ENGINES, ROUTER_SCENARIOS, simulateRoute } from '../data/engines.js';

const ENGINE_BADGE = {
  hyperframes: 'bg-teal-600/10 text-teal-800 border-teal-700/25 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/35',
  ffmpeg: 'bg-sky-600/10 text-sky-800 border-sky-700/25 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/35',
  blender: 'bg-amber-500/15 text-amber-800 border-amber-700/30 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/35',
};

export default function RouterPlayground() {
  const [selectedScenarioId, setSelectedScenarioId] = useState('liquid-glass');
  const [prompt, setPrompt] = useState(ROUTER_SCENARIOS.find((s) => s.id === 'liquid-glass').aesthetic);
  const [contentType, setContentType] = useState(ROUTER_SCENARIOS.find((s) => s.id === 'liquid-glass').contentType);
  const [preferredMediumId, setPreferredMediumId] = useState('liquid-glass-ui');
  const [aspectRatio, setAspectRatio] = useState('16:9');
  const [engineConstraint, setEngineConstraint] = useState('auto');
  const [runtimes, setRuntimes] = useState({
    hyperframes: true,
    ffmpeg: true,
    blender: false,
    webgpu: false,
  });

  const handleSelectScenario = (scenario) => {
    setSelectedScenarioId(scenario.id);
    setPrompt(scenario.aesthetic);
    setContentType(scenario.contentType);
    setPreferredMediumId(scenario.preferredMediumId);
    setAspectRatio(scenario.aspectRatio);
  };

  const toggleRuntime = (key) => {
    setRuntimes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const result = useMemo(() => {
    const effectiveRuntimes = {
      ...runtimes,
      webgl: true,
      wasm: true,
      lottie: true,
    };
    const base = simulateRoute({
      contentType,
      aesthetic: prompt,
      mediumId: engineConstraint === 'auto' ? preferredMediumId : '',
      aspectRatio,
      runtimes: effectiveRuntimes,
    });
    if (engineConstraint !== 'auto' && base.primaryEngine.id !== engineConstraint) {
      return {
        ...base,
        constraintNotice: `Constraint "${ENGINES[engineConstraint].label}" overrides auto-picked "${base.primaryEngine.label}". Re-run vct_storyboard(action: "route_recommend") with engine: "${engineConstraint}" to lock compatible presets.`,
      };
    }
    return { ...base, constraintNotice: '' };
  }, [aspectRatio, contentType, engineConstraint, preferredMediumId, prompt, runtimes]);

  const hasWebGpuWarning =
    result.medium.id === 'liquid-glass-ui' && !runtimes.webgpu;

  return (
    <section id="router" className="py-16 sm:py-24 border-t border-hairline">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-10 space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-sky-700/25 bg-sky-600/10 text-sky-800 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-300 font-mono text-xs">
            <Cpu className="w-3.5 h-3.5" />
            v4.0.0 · 5-Axis + 25-Medium Smart Router
          </div>
          <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
            Deterministic Engine &amp; Medium Router
          </h2>
          <p className="text-slate-700 dark:text-slate-400 text-sm sm:text-base leading-relaxed">
            Test how <code className="text-teal-700 dark:text-teal-300">vct_storyboard(action: &quot;route_recommend&quot;)</code> matches a prompt and aspect ratio across 3 local engines and 25 mediums—complete with automatic runtime checks, <strong className="text-amber-700 dark:text-amber-300">WebGPU Required</strong> fallback guards, compatible Shot Recipes, and Starter Bundle recommendations.
          </p>
        </div>

        {/* Scenario Chips */}
        <div role="group" aria-label="Preset routing scenarios" className="flex flex-wrap gap-2 mb-6">
          {ROUTER_SCENARIOS.map((sc) => {
            const active = selectedScenarioId === sc.id;
            return (
              <button
                key={sc.id}
                type="button"
                aria-pressed={active}
                onClick={() => handleSelectScenario(sc)}
                className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition-colors ${
                  active
                    ? 'border-teal-700/45 bg-teal-600/10 text-teal-900 dark:border-teal-400/50 dark:bg-teal-500/15 dark:text-teal-200 font-semibold'
                    : 'border-hairline bg-panel text-slate-700 hover:border-slate-400 hover:text-slate-900 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-300 dark:hover:border-slate-600'
                }`}
              >
                {sc.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Controls */}
          <div className="lg:col-span-5 glass-panel rounded-2xl p-5 space-y-5">
            <div className="space-y-1.5">
              <label htmlFor="router-prompt" className="block text-xs font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Visual &amp; Aesthetic Prompt
              </label>
              <input
                id="router-prompt"
                type="text"
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  setPreferredMediumId('');
                  setSelectedScenarioId('');
                }}
                placeholder="e.g., shiki syntax diff magic move terminal"
                className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-panel dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 focus:border-teal-700 dark:focus:border-teal-400"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label htmlFor="router-format" className="block text-xs font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  Canvas Format
                </label>
                <select
                  id="router-format"
                  value={aspectRatio}
                  onChange={(e) => setAspectRatio(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-panel dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  {FORMATS.map((f) => (
                    <option key={f.id} value={f.aspectRatio}>
                      {f.aspectRatio} · {f.resolution}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="router-engine" className="block text-xs font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  Engine Constraint
                </label>
                <select
                  id="router-engine"
                  value={engineConstraint}
                  onChange={(e) => setEngineConstraint(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-panel dark:bg-slate-950 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100"
                >
                  <option value="auto">Auto (All 3 Engines)</option>
                  <option value="hyperframes">HyperFrames Only</option>
                  <option value="ffmpeg">FFmpeg Only</option>
                  <option value="blender">Blender Only</option>
                </select>
              </div>
            </div>

            {/* Runtime Availability Toggles */}
            <div className="space-y-2.5 pt-2 border-t border-hairline">
              <div className="text-xs font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400">
                Simulated Local Runtimes
              </div>
              <div className="grid grid-cols-2 gap-2">
                {[
                  ['hyperframes', 'HyperFrames'],
                  ['ffmpeg', 'FFmpeg'],
                  ['blender', 'Blender CLI'],
                  ['webgpu', 'WebGPU Browser'],
                ].map(([key, label]) => {
                  const enabled = Boolean(runtimes[key]);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => toggleRuntime(key)}
                      aria-pressed={enabled}
                      className={`px-3 py-2 rounded-xl border text-xs font-mono flex items-center justify-between gap-2 transition-colors ${
                        enabled
                          ? 'border-teal-700/35 bg-teal-600/10 text-teal-900 dark:border-teal-500/40 dark:bg-teal-500/10 dark:text-teal-200'
                          : 'border-hairline bg-elevated/60 text-slate-600 hover:border-slate-400 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-400 dark:hover:border-slate-700'
                      }`}
                    >
                      <span className="truncate">{label}</span>
                      {enabled ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                Try toggling <strong className="text-amber-700 dark:text-amber-300">WebGPU Browser</strong> off on Liquid Glass UI to inspect the automatic safe fallback to <code className="text-slate-800 dark:text-slate-200">editorial-dark-ui</code>.
              </p>
            </div>
          </div>

          {/* Decision Output */}
          <div className="lg:col-span-7 glass-panel-elevated rounded-2xl p-5 space-y-5">
            {(hasWebGpuWarning || !result.runtimeAvailable) && (
              <div
                role="alert"
                className="rounded-xl border border-amber-700/35 bg-amber-500/10 dark:border-amber-500/45 dark:bg-amber-500/10 p-3.5 flex items-start gap-2.5"
              >
                <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 text-xs">
                  <div className="font-mono font-semibold text-amber-800 dark:text-amber-300">
                    {hasWebGpuWarning ? 'WebGPU Required' : `Missing Runtime: ${result.missingRuntimes.join(', ')}`}
                  </div>
                  <p className="text-amber-900 dark:text-amber-100/85 leading-relaxed">
                    {result.warnings[0] || result.reason}
                  </p>
                </div>
              </div>
            )}

            {result.constraintNotice && (
              <div className="rounded-xl border border-violet-700/30 bg-violet-600/10 text-violet-900 dark:border-violet-500/35 dark:bg-violet-500/10 px-3.5 py-2.5 text-xs dark:text-violet-200">
                {result.constraintNotice}
              </div>
            )}

            {/* Primary Medium + Fallback Chain */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-stretch">
              <div className="md:col-span-7 rounded-xl border border-hairline dark:border-slate-700/80 bg-panel dark:bg-slate-950/80 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1">
                    <Layers className="w-3 h-3 text-teal-700 dark:text-teal-400" />
                    Matched Primary Medium
                  </span>
                  <span className={`px-2 py-0.5 rounded border font-mono text-[10px] ${ENGINE_BADGE[result.primaryEngine.id] || ENGINE_BADGE.hyperframes}`}>
                    {result.primaryEngine.label}
                  </span>
                </div>
                <div className="text-lg font-display font-bold text-slate-900 dark:text-white">
                  {result.medium.name}
                </div>
                <div className="text-[11px] font-mono text-teal-700 dark:text-teal-300">
                  {result.medium.id} · runtime: {result.medium.runtime}
                </div>
                <p className="text-xs text-slate-700 dark:text-slate-400 leading-relaxed">
                  {result.medium.summary}
                </p>
                <div className="flex flex-wrap gap-1 pt-1">
                  {result.medium.aestheticTags.slice(0, 5).map((tag) => (
                    <span key={tag} className="px-1.5 py-0.5 rounded bg-elevated border border-hairline dark:bg-slate-900 dark:border-slate-800 font-mono text-[10px] text-slate-700 dark:text-slate-300">
                      #{tag}
                    </span>
                  ))}
                </div>
              </div>

              <div className="md:col-span-5 rounded-xl border border-hairline dark:border-slate-800 bg-elevated/60 dark:bg-[#080c12] p-4 flex flex-col justify-between gap-3">
                <div className="space-y-1.5">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    Fallback Chain
                  </div>
                  <div className="flex items-center gap-1.5 text-xs font-mono text-slate-800 dark:text-slate-200 flex-wrap">
                    <span className="px-2 py-0.5 rounded bg-panel border border-hairline dark:bg-slate-900 dark:border-slate-700 truncate">
                      {result.medium.id}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span className={`px-2 py-0.5 rounded border truncate ${!result.runtimeAvailable ? 'bg-amber-500/15 border-amber-700/35 text-amber-800 dark:border-amber-500/40 dark:text-amber-300' : 'bg-panel border-hairline text-teal-800 dark:bg-slate-900 dark:border-slate-700 dark:text-teal-300'}`}>
                      {result.fallbackMedium?.id || (result.fallbackEngine ? result.fallbackEngine.id : 'editorial-dark-ui')}
                    </span>
                  </div>
                </div>

                <div className="pt-2.5 border-t border-hairline space-y-1">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1">
                    <Package className="w-3 h-3 text-sky-700 dark:text-sky-400" />
                    Suggested Starter Bundle
                  </div>
                  <div className="text-sm font-semibold text-slate-900 dark:text-white">
                    {result.suggestedBundle.name}
                  </div>
                  <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400">
                    {result.suggestedBundle.id} · {result.suggestedBundle.editorial} · {result.suggestedBundle.targetWpm} WPM
                  </div>
                </div>
              </div>
            </div>

            {/* Compatible Shot Recipes */}
            <div className="space-y-2">
              <div className="text-xs font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                <Film className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                Compatible Shot Recipes ({result.compatibleShots.length})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {result.compatibleShots.map((shot) => (
                  <div key={shot.id} className="rounded-lg border border-hairline dark:border-slate-800 bg-panel dark:bg-slate-950/75 px-3 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-xs text-slate-900 dark:text-slate-100 truncate">{shot.id}</span>
                      <span className="font-mono text-[10px] text-teal-700 dark:text-teal-300 tabular-nums shrink-0">
                        {shot.defaultDurationSec}s
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 truncate mt-0.5">{shot.summary}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Deterministic Execution Steps */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-elevated/80 dark:bg-[#06090e] p-3.5 space-y-1.5">
              <div className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                <Sparkles className="w-3 h-3 text-sky-700 dark:text-sky-400" />
                Simulated vct_storyboard Routing Plan
              </div>
              {result.steps.map((step, idx) => (
                <div key={step} className="font-mono text-[11px] text-slate-800 dark:text-slate-300 flex items-start gap-2">
                  <span className="text-teal-700 dark:text-teal-400 tabular-nums shrink-0">0{idx + 1}.</span>
                  <span className="break-words min-w-0">{step}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
