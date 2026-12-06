import React, { useState } from 'react';
import {
  LayoutDashboard,
  CheckCircle2,
  AlertCircle,
  Palette,
  Music,
  Film,
  Sparkles,
} from 'lucide-react';
import { BRAND_TEMPLATES } from '../data/engines.js';

const RUNTIMES = [
  { name: 'Node 22+', ok: true },
  { name: 'FFmpeg / ffprobe', ok: true },
  { name: 'Python (Whisper + librosa)', ok: true },
  { name: 'Chrome / Edge', ok: true },
  { name: 'HyperFrames', ok: true },
  { name: 'Remotion', ok: false, hint: 'npm i -D @remotion/cli remotion' },
];

const SHOTS = [
  { id: 'S01', title: 'Hook: 3s Problem Frame', sec: '0:00–0:04', tag: 'word-screen' },
  { id: 'S02', title: '2.5D UI Spotlight Tour', sec: '0:04–0:11', tag: 'browser-tour' },
  { id: 'S03', title: 'Rapier Rigid-Body Drop', sec: '0:11–0:16', tag: 'physics-drop' },
  { id: 'S04', title: 'Metric Growth Callout', sec: '0:16–0:22', tag: 'kinetic-chart' },
];

const ACTIVE_BRAND = BRAND_TEMPLATES.find((t) => t.id === 'tech-promo') || BRAND_TEMPLATES[0];

const SWATCH_ENTRIES = [
  ['Background', ACTIVE_BRAND.colors.background],
  ['Surface', ACTIVE_BRAND.colors.surface],
  ['Primary', ACTIVE_BRAND.colors.primary],
  ['Accent', ACTIVE_BRAND.colors.accent],
  ['Text', ACTIVE_BRAND.colors.text],
];

export default function StudioPreviewSection() {
  const [activeTab, setActiveTab] = useState('storyboard');

  return (
    <section id="studio" className="py-16 border-t border-slate-900 bg-slate-950/70">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-10">
          <div className="inline-flex items-center gap-2 bg-cyan-500/10 text-cyan-300 border border-cyan-500/20 px-3 py-1 rounded-full text-xs font-mono mb-3">
            <LayoutDashboard className="w-3.5 h-3.5" />
            Sidecar Studio Aux Pane
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Live Studio Inspection Inside Antigravity
          </h2>
          <p className="text-slate-400 text-sm sm:text-base mt-2">
            Monitor local runtime health, locked brand palettes, librosa beat markers, storyboard contact sheets, and render QA frames without raw terminal dumps.
          </p>
        </div>

        {/* Simulated Aux Pane Window */}
        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl glow-emerald">
          {/* Window Chrome */}
          <div className="bg-slate-950 border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-rose-500/80" />
              <span className="w-3 h-3 rounded-full bg-amber-500/80" />
              <span className="w-3 h-3 rounded-full bg-emerald-500/80" />
              <span className="ml-2 font-mono text-xs text-slate-300 font-semibold">
                VCT Studio Preview • .vct/brand-design-system.json
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-mono">
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                Brand Locked: {ACTIVE_BRAND.id}
              </span>
              <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                {ACTIVE_BRAND.resolution.replace('x', '×')} @ {ACTIVE_BRAND.fps}fps
              </span>
            </div>
          </div>

          <div className="p-5 sm:p-6 space-y-6">
            {/* Runtime Health Pills */}
            <div>
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-400 mb-2.5">
                vct_doctor Runtime Matrix
              </div>
              <div className="flex flex-wrap gap-2">
                {RUNTIMES.map((rt) => (
                  <div
                    key={rt.name}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono border ${
                      rt.ok
                        ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                        : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                    }`}
                  >
                    {rt.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-amber-400" />
                    )}
                    <span>{rt.name}</span>
                    {rt.hint && <span className="text-amber-200/70 hidden sm:inline">({rt.hint})</span>}
                  </div>
                ))}
              </div>
            </div>

            {/* Interactive Preview Sub-tabs */}
            <div className="flex flex-wrap gap-2 border-b border-slate-800 pb-3">
              {[
                ['storyboard', 'Storyboard Contact Sheet', Film],
                ['brand', 'Brand Tokens & Learned Rules', Palette],
                ['beat', 'Librosa Beat-Sync & Render QA', Music],
              ].map(([key, label, Icon]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActiveTab(key)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono flex items-center gap-1.5 transition-colors ${
                    activeTab === key
                      ? 'bg-emerald-500 text-slate-950 font-bold'
                      : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              ))}
            </div>

            {activeTab === 'storyboard' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {SHOTS.map((shot) => (
                  <div
                    key={shot.id}
                    className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden group hover:border-emerald-500/40 transition-colors"
                  >
                    <div className="h-24 bg-gradient-to-br from-slate-900 via-indigo-950/60 to-emerald-950/40 p-3 flex flex-col justify-between border-b border-slate-800">
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="px-1.5 py-0.5 rounded bg-black/60 text-emerald-300">{shot.id}</span>
                        <span className="text-slate-400">{shot.sec}</span>
                      </div>
                      <div className="text-[11px] font-mono text-cyan-300 truncate">{shot.tag}</div>
                    </div>
                    <div className="p-3">
                      <div className="text-xs font-semibold text-white">{shot.title}</div>
                      <div className="text-[11px] font-mono text-emerald-400 mt-1">Still verified ✓</div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {activeTab === 'brand' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-3">
                  <div className="text-xs font-mono text-slate-400 uppercase">
                    Active Brand Swatches ({ACTIVE_BRAND.id})
                  </div>
                  <div className="grid grid-cols-5 gap-2">
                    {SWATCH_ENTRIES.map(([name, hex]) => (
                      <div key={name} className="space-y-1">
                        <div className="h-9 rounded-lg border border-slate-700" style={{ backgroundColor: hex }} />
                        <div className="text-[10px] font-mono text-slate-300 truncate">{name}</div>
                        <div className="text-[10px] font-mono text-slate-500">{hex}</div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
                  <div className="text-xs font-mono text-slate-400 uppercase">Learned Editing Rules (vct_learn)</div>
                  <div className="text-xs font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg p-2.5">
                    [2026-12-05 • 0:23 • captions] Center kinetic captions above 18px bottom safe lane.
                  </div>
                  <div className="text-xs font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/20 rounded-lg p-2.5">
                    [2026-12-05 • 0:04 • pacing] Snap UI spotlight zoom-ins to nearest librosa downbeat.
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'beat' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-slate-400">librosa Audio Telemetry</span>
                    <span className="text-emerald-400 font-bold">124.0 BPM</span>
                  </div>
                  <div className="flex items-end gap-1 h-12 pt-2">
                    {[35, 80, 45, 65, 95, 40, 75, 50, 90, 42, 68, 88, 44, 72, 92, 38].map((h, i) => (
                      <div
                        key={i}
                        className={`flex-1 rounded-sm ${h > 85 ? 'bg-emerald-400' : 'bg-cyan-500/50'}`}
                        style={{ height: `${h}%` }}
                      />
                    ))}
                  </div>
                  <p className="text-[11px] font-mono text-slate-400">
                    Downbeats: 0.46s, 2.40s, 4.33s • Frame-aligned at {ACTIVE_BRAND.fps} fps
                  </p>
                </div>
                <div className="bg-slate-950 border border-slate-800 rounded-xl p-4 space-y-2">
                  <div className="flex items-center justify-between text-xs font-mono">
                    <span className="text-slate-400">Render &amp; Loudness Audit (vct_qa)</span>
                    <span className="text-emerald-400 inline-flex items-center gap-1">
                      <Sparkles className="w-3 h-3" /> PASS
                    </span>
                  </div>
                  <div className="text-xs font-mono text-slate-300 space-y-1">
                    <div>• Mean Loudness: <span className="text-emerald-400">-14.2 LUFS / dB</span></div>
                    <div>• Brand Resolution: <span className="text-emerald-400">{ACTIVE_BRAND.resolution} @ {ACTIVE_BRAND.fps}fps ✓</span></div>
                    <div>• JianYing Draft Export: <span className="text-cyan-400">.vct/drafts/launch-promo ✓</span></div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
