import React, { useState, useMemo } from 'react';
import { Sliders, Cpu, AlertTriangle, CheckCircle2, Layers, ArrowRight } from 'lucide-react';
import { simulateRoute } from '../data/engines.js';

const CONTENT_PRESETS = [
  { id: 'saas-promo', label: 'SaaS Product Launch', aesthetic: 'glassmorphism' },
  { id: 'talking-head', label: 'Talking-Head YouTube', aesthetic: 'editorial' },
  { id: 'documentary', label: 'Mini Documentary', aesthetic: 'neo-noir' },
  { id: 'hand-painted-2d', label: '2D Brush Explainer', aesthetic: 'watercolor' },
  { id: 'pixel-vfx', label: 'Retro Arcade / Glitch', aesthetic: 'retro-crt' },
  { id: '3d-physics', label: '3D Physics Drop', aesthetic: 'rapier hologram' },
  { id: 'cgi-hardware', label: 'Exploded Hardware CGI', aesthetic: 'cycles blender' },
  { id: 'montage', label: 'Beat-Synced Montage', aesthetic: 'fast beat' },
];

export default function RouterPlayground() {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [aspectRatio, setAspectRatio] = useState('16:9');
  const [runtimes, setRuntimes] = useState({
    ffmpeg: true,
    hyperframes: true,
    remotion: true,
    browser: true,
    blender: false,
  });

  const activePreset = CONTENT_PRESETS[selectedIdx];
  const result = useMemo(
    () =>
      simulateRoute({
        contentType: activePreset.id,
        aesthetic: activePreset.aesthetic,
        aspectRatio,
        runtimes,
      }),
    [activePreset, aspectRatio, runtimes]
  );

  const toggleRuntime = (key) => {
    setRuntimes((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  return (
    <section id="router" className="py-16 sm:py-24 border-t border-slate-900 bg-slate-950">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-12">
          <div className="inline-flex items-center gap-2 bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 px-3 py-1 rounded-full text-xs font-mono mb-3">
            <Sliders className="w-3.5 h-3.5" />
            Interactive vct_route Simulator
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Smart Engine &amp; 29-Preset Router
          </h2>
          <p className="text-slate-400 text-sm sm:text-base mt-2">
            Pick a video style and toggle which local runtimes are installed on your machine to preview deterministic engine selection, fallback chains, and matched presets.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Controls Column */}
          <div className="lg:col-span-5 bg-slate-900/70 border border-slate-800 rounded-2xl p-6 space-y-6">
            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-slate-400 mb-3">
                1. Video Format &amp; Aesthetic
              </div>
              <div className="grid grid-cols-2 gap-2">
                {CONTENT_PRESETS.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSelectedIdx(idx)}
                    className={`text-left px-3 py-2 rounded-xl border text-xs font-medium transition-all ${
                      selectedIdx === idx
                        ? 'bg-emerald-500/15 border-emerald-500 text-emerald-300 font-semibold'
                        : 'bg-slate-950/70 border-slate-800 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                    }`}
                  >
                    <div>{item.label}</div>
                    <div className="text-[10px] font-mono text-slate-500 mt-0.5">{item.aesthetic}</div>
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-slate-400 mb-2.5">
                2. Aspect Ratio
              </div>
              <div className="grid grid-cols-4 gap-2">
                {['16:9', '9:16', '1:1', '4:5'].map((ar) => (
                  <button
                    key={ar}
                    type="button"
                    onClick={() => setAspectRatio(ar)}
                    className={`py-2 rounded-lg font-mono text-xs border transition-colors ${
                      aspectRatio === ar
                        ? 'bg-cyan-500 text-slate-950 font-bold border-cyan-400'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    {ar}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="text-xs font-mono uppercase tracking-wider text-slate-400 mb-2.5">
                3. Simulated Local Runtimes (vct_doctor)
              </div>
              <div className="flex flex-wrap gap-2">
                {[
                  ['ffmpeg', 'FFmpeg'],
                  ['hyperframes', 'HyperFrames'],
                  ['remotion', 'Remotion'],
                  ['browser', 'Chrome/Edge'],
                  ['blender', 'Blender'],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => toggleRuntime(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-mono border transition-all ${
                      runtimes[key]
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                        : 'bg-slate-950 border-slate-800 text-slate-500 line-through'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Output Column */}
          <div className="lg:col-span-7 bg-slate-900/70 border border-slate-800 rounded-2xl p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
                <div>
                  <div className="text-xs font-mono text-slate-400">Primary Engine Recommendation</div>
                  <div className="flex flex-wrap items-center gap-2.5 mt-1">
                    <Cpu className="w-5 h-5 text-emerald-400" />
                    <span className="text-2xl font-extrabold text-white font-mono">{result.primaryEngine}</span>
                    <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 text-xs font-mono">
                      brand: {result.brandTemplate} ({result.brandMeta.resolution} @ {result.brandMeta.fps}fps)
                    </span>
                    <div className="flex items-center gap-1" title={`${result.brandMeta.name} palette`}>
                      {Object.values(result.brandMeta.colors).map((hex, i) => (
                        <span
                          key={`${result.brandMeta.id}-${i}`}
                          className="w-3.5 h-3.5 rounded-full border border-slate-700"
                          style={{ backgroundColor: hex }}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              {result.runtimeAvailable ? (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-xs font-mono">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Ready Locally
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 text-xs font-mono">
                  <AlertTriangle className="w-3.5 h-3.5" /> Missing: {result.missingRuntimes.join(', ')}
                </span>
              )}
            </div>

            <p className="text-xs sm:text-sm text-slate-300">{result.reason}</p>

            {!result.runtimeAvailable && (
              <div className="bg-amber-500/10 border border-amber-500/30 rounded-xl p-3.5 text-xs font-mono space-y-1.5">
                <div className="text-amber-300 font-semibold">
                  Automatic Fallback Engine: {result.fallbackEngine || 'None (install required runtime)'}
                </div>
                <div className="text-amber-200/80">Install hint: {result.installHint}</div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4">
                <div className="text-xs font-mono text-cyan-400 uppercase mb-2.5 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" /> Top Style Presets
                </div>
                <ul className="space-y-2">
                  {result.stylePresets.map((sp) => (
                    <li key={sp.id} className="text-xs">
                      <div className="font-mono text-white font-semibold">{sp.id}</div>
                      <div className="text-slate-400 text-[11px]">{sp.name}</div>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-4">
                <div className="text-xs font-mono text-emerald-400 uppercase mb-2.5 flex items-center gap-1.5">
                  <Layers className="w-3.5 h-3.5" /> Recommended Shots
                </div>
                <ul className="space-y-2">
                  {result.shotPresets.map((sh) => (
                    <li key={sh.id} className="text-xs">
                      <div className="font-mono text-white font-semibold">{sh.id}</div>
                      <div className="text-slate-400 text-[11px]">{sh.name}</div>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="bg-black/60 border border-slate-800 rounded-xl p-4">
              <div className="text-[11px] font-mono uppercase text-slate-400 mb-2.5">
                Recommended Execution Pipeline
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {result.steps.map((step, i) => (
                  <React.Fragment key={step.tool}>
                    <div
                      title={step.note}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono"
                    >
                      <span className="text-emerald-400 font-semibold">{step.tool}</span>
                      <span className="text-slate-400 ml-1.5 hidden sm:inline">
                        {step.required ? '(gate)' : '(opt)'}
                      </span>
                    </div>
                    {i < result.steps.length - 1 && <ArrowRight className="w-3.5 h-3.5 text-slate-600" />}
                  </React.Fragment>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
