import React, { useState, useMemo } from 'react';
import {
  Search,
  X,
  AlertTriangle,
  Blocks,
  Cpu,
  Sparkles,
} from 'lucide-react';
import { MEDIUMS } from '../data/axes.js';

const ENGINE_META = Object.freeze({
  all: {
    label: 'All',
    pillActive: 'bg-teal-700 text-white border-teal-700 dark:bg-teal-400 dark:text-[#07090d] dark:border-teal-400',
  },
  hyperframes: {
    label: 'HyperFrames',
    badge: 'bg-sky-600/10 text-sky-800 border-sky-700/25 dark:bg-sky-400/10 dark:text-sky-300 dark:border-sky-400/35',
    strokeClass: 'stroke-sky-700 dark:stroke-sky-400',
    pillActive: 'bg-sky-700 text-white border-sky-700 dark:bg-sky-400 dark:text-[#07090d] dark:border-sky-400',
  },
  ffmpeg: {
    label: 'FFmpeg',
    badge: 'bg-teal-600/10 text-teal-800 border-teal-700/25 dark:bg-teal-400/10 dark:text-teal-300 dark:border-teal-400/35',
    strokeClass: 'stroke-teal-700 dark:stroke-teal-400',
    pillActive: 'bg-teal-700 text-white border-teal-700 dark:bg-teal-400 dark:text-[#07090d] dark:border-teal-400',
  },
  blender: {
    label: 'Blender',
    badge: 'bg-amber-500/15 text-amber-800 border-amber-700/30 dark:bg-amber-400/10 dark:text-amber-300 dark:border-amber-400/35',
    strokeClass: 'stroke-amber-700 dark:stroke-amber-400',
    pillActive: 'bg-amber-700 text-white border-amber-700 dark:bg-amber-400 dark:text-[#07090d] dark:border-amber-400',
  },
});

const REGISTRY_CATEGORIES = Object.freeze([
  'Transitions',
  'Kinetic Type',
  'Captions',
  'Data Charts',
  'Map Overlays',
  '3D & Camera',
  'CRT & Grain VFX',
  'HUD Overlays',
]);

const CURVE_PATHS = Object.freeze({
  stepped: 'M 4 22 L 12 22 L 12 16 L 22 16 L 22 10 L 32 10 L 32 4 L 44 4',
  spring: 'M 4 22 C 12 22, 16 2, 24 4 C 30 6, 34 8, 44 4',
  expo: 'M 4 22 C 16 22, 20 4, 44 4',
  cinema: 'M 4 22 C 18 22, 24 4, 44 4',
  beat: 'M 4 22 L 14 22 C 17 22, 18 5, 22 5 L 30 5 C 33 5, 34 14, 38 14 L 44 4',
  physics: 'M 4 4 C 14 4, 18 22, 24 22 C 28 22, 30 14, 34 14 C 38 14, 40 22, 44 22',
});

function getMotionProfile(medium) {
  if (medium.id === 'stop-motion-tactile') {
    return { cadence: 'Stepped 12–15 fps', curve: 'stepped', banLinear: true };
  }
  if (medium.runtime === 'pixelfx') {
    return { cadence: 'Stepped Retro', curve: 'stepped', banLinear: true };
  }
  if (medium.id === 'kinetic-beat-montage') {
    return { cadence: 'Beat-Locked', curve: 'beat', banLinear: true };
  }
  if (medium.id === 'threejs-rapier-physics') {
    return { cadence: 'Rigid-Body Sim', curve: 'physics', banLinear: true };
  }
  if (medium.runtime === 'lottie' || medium.id === 'opus-kinetic-editorial' || medium.id === 'paper-collage-cutout') {
    return { cadence: 'Spring Kinetic', curve: 'spring', banLinear: true };
  }
  if (medium.engine === 'blender' || medium.id.includes('golden') || medium.id.includes('noir') || medium.runtime === 'webgl') {
    return { cadence: 'Cinema Smooth', curve: 'cinema', banLinear: true };
  }
  return { cadence: 'Crisp Expo Ease', curve: 'expo', banLinear: true };
}

function EasingGlyph({ curveKey, strokeClass }) {
  const pathD = CURVE_PATHS[curveKey] || CURVE_PATHS.expo;
  return (
    <svg
      viewBox="0 0 48 26"
      width="48"
      height="26"
      aria-hidden="true"
      className="rounded border border-hairline bg-panel dark:bg-obsidian shrink-0"
    >
      <line x1="4" y1="22" x2="44" y2="22" className="stroke-slate-400/50 dark:stroke-slate-400/20" strokeWidth="0.75" />
      <line x1="4" y1="4" x2="4" y2="22" className="stroke-slate-400/50 dark:stroke-slate-400/20" strokeWidth="0.75" />
      <line x1="4" y1="22" x2="44" y2="4" className="stroke-slate-400/45 dark:stroke-slate-400/20" strokeWidth="0.75" strokeDasharray="2 2" />
      <path d={pathD} fill="none" className={strokeClass} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function MediumCatalogSection() {
  const [engineFilter, setEngineFilter] = useState('all');
  const [query, setQuery] = useState('');

  const engineCounts = useMemo(() => {
    const counts = { all: MEDIUMS.length, hyperframes: 0, ffmpeg: 0, blender: 0 };
    for (const m of MEDIUMS) {
      if (counts[m.engine] !== undefined) counts[m.engine] += 1;
    }
    return counts;
  }, []);

  const filteredMediums = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    return MEDIUMS.filter((med) => {
      if (engineFilter !== 'all' && med.engine !== engineFilter) return false;
      if (!trimmed) return true;
      const haystack = [
        med.id,
        med.name,
        med.engine,
        med.runtime,
        med.sourceFamily,
        med.description,
        ...(med.aestheticTags || []),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(trimmed);
    });
  }, [engineFilter, query]);

  const filterKeys = ['all', 'hyperframes', 'ffmpeg', 'blender'];

  return (
    <section id="mediums" className="py-16 sm:py-20 border-b border-hairline bg-obsidian">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
          <div className="max-w-3xl space-y-3">
            <p className="text-xs font-mono uppercase tracking-[0.18em] text-sky-700 dark:text-sky-400">
              Visual Catalog · 25 Presets
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
              Every Medium &amp; Motion Preset, Filterable by Engine
            </h2>
            <p className="text-slate-700 dark:text-slate-300 text-sm sm:text-base leading-relaxed">
              From deterministic DOM telemetry and Shiki code morphs to D3 cartography, p5.brush watercolor, PixelFX CRT, Three.js Rapier physics, FFmpeg beat montages, and Blender Cycles CGI.
            </p>
          </div>
          <div
            aria-live="polite"
            className="text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums shrink-0"
          >
            Showing <span className="text-slate-900 dark:text-slate-100 font-semibold">{filteredMediums.length}</span> of {MEDIUMS.length} mediums
          </div>
        </div>

        {/* Filter Bar */}
        <div className="glass-panel rounded-xl p-3 flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Filter mediums by rendering engine"
            className="flex flex-wrap items-center gap-1.5"
          >
            {filterKeys.map((key) => {
              const meta = ENGINE_META[key];
              const selected = engineFilter === key;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => setEngineFilter(key)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-mono transition-colors tabular-nums ${
                    selected
                      ? `${meta.pillActive} font-semibold`
                      : 'bg-elevated/70 dark:bg-obsidian/80 border-hairline text-slate-700 hover:border-slate-400 hover:text-slate-900 dark:text-slate-300 dark:hover:border-slate-500 dark:hover:text-white'
                  }`}
                >
                  {meta.label} ({engineCounts[key]})
                </button>
              );
            })}
          </div>

          <div className="relative w-full md:w-72">
            <Search
              className="w-4 h-4 text-slate-500 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search runtime, tag, or style…"
              aria-label="Search Medium and Motion presets"
              className="w-full rounded-lg border border-slate-300 dark:border-hairline bg-panel dark:bg-obsidian pl-9 pr-8 py-1.5 text-xs sm:text-sm text-slate-900 dark:text-slate-100 placeholder:text-slate-500 focus:border-teal-700 dark:focus:border-teal-400 focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear medium search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Medium Cards Grid */}
        {filteredMediums.length === 0 ? (
          <div className="glass-panel rounded-panel p-10 text-center space-y-3">
            <p className="text-sm text-slate-700 dark:text-slate-300">
              No Medium &amp; Motion presets match &ldquo;{query}&rdquo;.
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setEngineFilter('all');
              }}
              className="px-4 py-2 rounded-lg bg-teal-700 hover:bg-teal-800 text-white dark:bg-teal-400 dark:text-[#07090d] text-xs font-semibold dark:hover:bg-teal-300 transition-colors"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {filteredMediums.map((med) => {
              const engineStyle = ENGINE_META[med.engine] || ENGINE_META.hyperframes;
              const motion = getMotionProfile(med);
              const needsWebGpu = (med.runtimeRequirements || []).includes('webgpu-browser');

              return (
                <article
                  key={med.id}
                  className={`rounded-panel border p-4 flex flex-col gap-3 transition-colors ${
                    needsWebGpu
                      ? 'bg-gradient-to-b from-amber-500/[0.08] via-panel to-violet-600/[0.06] border-amber-700/40 shadow-sm dark:from-amber-400/[0.06] dark:via-panel dark:to-violet-400/[0.06] dark:border-amber-400/50 dark:shadow-none'
                      : 'glass-panel hover:border-sky-700/40 dark:hover:border-sky-400/40'
                  }`}
                >
                  {/* Header badges */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`px-2 py-0.5 rounded-md border text-[11px] font-mono shrink-0 ${engineStyle.badge}`}
                      >
                        {engineStyle.label}
                      </span>
                      <span className="px-2 py-0.5 rounded-md border border-hairline bg-elevated/80 dark:bg-obsidian text-[11px] font-mono text-slate-700 dark:text-slate-300 truncate">
                        {med.runtime}
                      </span>
                    </div>
                    <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400 truncate shrink-0">
                      {med.sourceFamily}
                    </span>
                  </div>

                  {/* Title */}
                  <div>
                    <h3 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100 leading-snug">
                      {med.name}
                    </h3>
                    <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-0.5">
                      {med.id}
                    </p>
                  </div>

                  {/* Description */}
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed flex-1">
                    {med.description}
                  </p>

                  {/* WebGPU Required + Fallback Banner */}
                  {needsWebGpu && med.fallbackMediumId && (
                    <div className="rounded-xl border border-amber-700/35 bg-amber-500/10 dark:border-amber-400/45 dark:bg-obsidian/90 p-2.5 flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
                      <div className="space-y-1 text-[11px] font-mono leading-snug">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-amber-800 dark:text-amber-300 font-semibold">WebGPU Required</span>
                          <span className="text-slate-500 dark:text-slate-600">·</span>
                          <span className="px-1.5 py-0.5 rounded bg-violet-600/10 border border-violet-700/25 text-violet-800 dark:bg-violet-400/15 dark:border-violet-400/35 dark:text-violet-200">
                            fallback: {med.fallbackMediumId}
                          </span>
                        </div>
                        <p className="text-slate-700 dark:text-slate-400 font-sans">
                          Automatically routes to Editorial Product UI on hosts without WebGPU capture.
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Easing Glyph + Cadence + banLinear */}
                  <div className="flex items-center justify-between gap-3 rounded-lg border border-hairline bg-elevated/70 dark:bg-obsidian/80 px-2.5 py-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <EasingGlyph curveKey={motion.curve} strokeClass={engineStyle.strokeClass} />
                      <div className="min-w-0">
                        <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400 uppercase">Cadence</div>
                        <div className="text-[11px] font-mono text-slate-900 dark:text-slate-100 truncate">
                          {motion.cadence}
                        </div>
                      </div>
                    </div>
                    {motion.banLinear && (
                      <span
                        title="Linear easing disallowed; physical easing curves enforced"
                        className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded border border-teal-700/25 bg-teal-600/10 text-teal-800 dark:border-teal-400/30 dark:bg-teal-400/10 text-[10px] font-mono dark:text-teal-300"
                      >
                        <Sparkles className="w-2.5 h-2.5" aria-hidden="true" />
                        banLinear
                      </span>
                    )}
                  </div>

                  {/* Aesthetic tags & compatible shots */}
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="flex flex-wrap gap-1 min-w-0">
                      {med.aestheticTags.slice(0, 4).map((tag) => (
                        <span
                          key={tag}
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-elevated text-slate-700 dark:text-slate-300"
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                    <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400 tabular-nums shrink-0 inline-flex items-center gap-1">
                      <Cpu className="w-3 h-3" aria-hidden="true" />
                      {med.compatibleShots.length} shots
                    </span>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* 400+ HyperFrames Registry Blocks Strip */}
        <div className="glass-panel-elevated rounded-panel p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-sky-700/25 dark:border-sky-400/25">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-600/10 border border-sky-700/25 dark:bg-sky-400/15 dark:border-sky-400/35 flex items-center justify-center shrink-0">
              <Blocks className="w-5 h-5 text-sky-700 dark:text-sky-300" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display font-semibold text-base text-slate-900 dark:text-slate-50">
                  400+ HyperFrames Registry Blocks
                </h3>
                <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-sky-600/10 text-sky-800 border border-sky-700/25 dark:bg-sky-400/10 dark:text-sky-300 dark:border-sky-400/30">
                  editable source
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-300">
                Install ready-made motion blocks locally via <code className="font-mono text-teal-700 dark:text-teal-300 text-xs">hyperframes add</code> before hand-building named visuals.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 lg:max-w-md lg:justify-end">
            {REGISTRY_CATEGORIES.map((cat) => (
              <span
                key={cat}
                className="px-2.5 py-1 rounded-md border border-hairline bg-elevated/80 dark:bg-obsidian/90 text-[11px] font-mono text-slate-800 dark:text-slate-200"
              >
                {cat}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
