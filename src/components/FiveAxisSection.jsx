import React, { useState, useRef } from 'react';
import { Monitor, Palette, Layers, Mic, LayoutGrid, ArrowDown, AlertTriangle, ExternalLink, Volume2, Clock } from 'lucide-react';
import {
  FORMATS,
  BUILTIN_THEMES,
  HYPERFRAMES_FRAME_PRESETS,
  CAPTION_STYLES,
  MEDIUMS,
  EDITORIALS,
  SHOT_RECIPES,
} from '../data/axes.js';

const AXIS_TABS = Object.freeze([
  { id: 'format', label: 'Format', count: FORMATS.length, icon: Monitor },
  { id: 'theme', label: 'Theme', count: `${BUILTIN_THEMES.length}+${HYPERFRAMES_FRAME_PRESETS.length}`, icon: Palette },
  { id: 'medium', label: 'Medium & Motion', count: MEDIUMS.length, icon: Layers },
  { id: 'editorial', label: 'Voice & Editorial', count: EDITORIALS.length, icon: Mic },
  { id: 'shots', label: 'Shot Recipes', count: SHOT_RECIPES.length, icon: LayoutGrid },
]);

const HIGHLIGHT_MEDIUM_IDS = [
  'dev-editorial-telemetry', 'editorial-dark-ui', 'code-morph-cinema',
  'liquid-glass-ui', 'talking-head-clean', 'blender-exploded-hardware',
];

const EDITORIAL_AUDIO_MAP = Object.freeze({
  'creator-casual': { voice: 'Higgs v3 / Creator Mic', sfx: 'Subtle whoosh & tap' },
  'dev-changelog': { voice: 'Higgs v3 / Crisp Baritone', sfx: 'Keyboard tick & ping' },
  'doc-narrator': { voice: 'Higgs v3 / Warm Essay', sfx: 'Soft ambient swell' },
  'educator-clear': { voice: 'Higgs v3 / Neutral Studio', sfx: 'Clean UI click' },
  'news-brief': { voice: 'Higgs v3 / Energetic Lead', sfx: 'Punchy riser hit' },
  'product-pitch': { voice: 'Higgs v3 / Confident Host', sfx: 'Precision bass pop' },
});

const SHOT_INPUT_SLOTS = Object.freeze({
  'annotated-terminal': ['command', 'diffLines', 'callout'],
  'beat-montage': ['clips[]', 'beatMarkers[]', 'lut'],
  'browser-tour': ['captureUrl', 'cursorPath', 'zoomBox'],
  'changelog-diff': ['version', 'added[]', 'changed[]'],
  'exploded-callout': ['glbAsset', 'callouts[]', 'cameraArc'],
  'hand-drawn-diagram': ['nodes[]', 'edges[]', 'palette'],
  'kinetic-chart': ['series[]', 'unit', 'peakLabel'],
  'lower-third': ['speaker', 'role', 'accent'],
  'particle-reveal': ['headline', 'svgMask', 'seed'],
  'physics-drop': ['tokens[]', 'gravity', 'floorColor'],
  'quote-card': ['quote', 'author', 'highlight'],
  'score-verdict-dial': ['score', 'delta', 'subScores[4]'],
  'split-versus': ['leftLabel', 'rightLabel', 'verdict'],
  'talking-head-callout': ['sourceClip', 'bRoll', 'badge'],
  'word-screen': ['words[]', 'beatTimes[]', 'emphasis'],
});

const ENGINE_STYLE = Object.freeze({
  hyperframes: 'bg-sky-600/10 text-sky-800 border-sky-700/25 dark:bg-sky-400/10 dark:text-sky-300 dark:border-sky-400/30',
  ffmpeg: 'bg-teal-600/10 text-teal-800 border-teal-700/25 dark:bg-teal-400/10 dark:text-teal-300 dark:border-teal-400/30',
  blender: 'bg-amber-500/15 text-amber-800 border-amber-700/30 dark:bg-amber-400/10 dark:text-amber-300 dark:border-amber-400/30',
});

function FormatWireframeMini({ format }) {
  const [w, h] = format.resolution.split('x').map(Number);
  const scale = Math.min(108 / w, 68 / h);
  const fw = Math.round(w * scale);
  const fh = Math.round(h * scale);
  const fx = Math.round((128 - fw) / 2);
  const fy = Math.round((80 - fh) / 2);
  const st = Math.round(format.safeZones.top * scale);
  const sr = Math.round(format.safeZones.right * scale);
  const sb = Math.round(format.safeZones.bottom * scale);
  const sl = Math.round(format.safeZones.left * scale);

  return (
    <svg viewBox="0 0 128 80" className="w-full h-20 rounded-lg bg-[#07090d] border border-slate-300 dark:border-hairline" aria-hidden="true">
      <rect x={fx} y={fy} width={fw} height={fh} rx="2" fill="#0d121a" stroke="rgba(148,163,184,0.5)" strokeWidth="1" />
      <rect x={fx + sl} y={fy + st} width={Math.max(8, fw - sl - sr)} height={Math.max(8, fh - st - sb)} rx="1" fill="rgba(45,212,191,0.08)" stroke="#2dd4bf" strokeWidth="0.9" strokeDasharray="3 2" />
      <text x="64" y={fy + fh / 2 + 2.5} textAnchor="middle" fill="#cbd5e1" fontSize="8" fontFamily="JetBrains Mono, monospace">{format.aspectRatio}</text>
    </svg>
  );
}

export default function FiveAxisSection() {
  const [activeTab, setActiveTab] = useState('format');
  const tabRefs = useRef([]);

  const handleKeyDown = (event, index) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % AXIS_TABS.length;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + AXIS_TABS.length) % AXIS_TABS.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = AXIS_TABS.length - 1;
    if (nextIndex === -1) return;
    event.preventDefault();
    setActiveTab(AXIS_TABS[nextIndex].id);
    if (tabRefs.current[nextIndex]) tabRefs.current[nextIndex].focus();
  };

  const highlightMediums = HIGHLIGHT_MEDIUM_IDS.map((id) => MEDIUMS.find((m) => m.id === id)).filter(Boolean);

  return (
    <section id="five-axis" className="py-16 sm:py-20 border-b border-hairline bg-obsidian">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
        <div className="max-w-3xl space-y-3">
          <p className="text-xs font-mono uppercase tracking-[0.18em] text-teal-700 dark:text-teal-400">5 Orthogonal Axes</p>
          <h2 className="font-display text-3xl sm:text-4xl font-bold text-slate-900 dark:text-slate-50 tracking-tight">
            One Change Never Breaks Another Layer
          </h2>
          <p className="text-slate-700 dark:text-slate-300 text-sm sm:text-base leading-relaxed">
            Swap a 16:9 YouTube master into a 9:16 Short without rewriting fonts, switch visual mediums without losing pacing rules, or install a native <code className="text-teal-700 dark:text-teal-300 text-xs sm:text-sm">FRAME.md</code> design system while keeping every shot slot intact.
          </p>
        </div>

        <div className="overflow-x-auto pb-1">
          <div role="tablist" aria-label="5 Orthogonal Creative Axes" className="inline-flex min-w-full sm:min-w-0 items-center gap-1.5 rounded-xl border border-hairline bg-panel/90 p-1.5 shadow-sm dark:shadow-none">
            {AXIS_TABS.map((tab, index) => {
              const Icon = tab.icon;
              const selected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  ref={(el) => { tabRefs.current[index] = el; }}
                  id={`axis-tab-${tab.id}`}
                  role="tab"
                  type="button"
                  aria-selected={selected}
                  aria-controls={`axis-panel-${tab.id}`}
                  tabIndex={selected ? 0 : -1}
                  onClick={() => setActiveTab(tab.id)}
                  onKeyDown={(e) => handleKeyDown(e, index)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs sm:text-sm font-medium whitespace-nowrap transition-colors ${
                    selected
                      ? 'bg-teal-700 text-white shadow-glow-teal dark:bg-teal-400 dark:text-[#07090d] font-semibold'
                      : 'text-slate-700 hover:text-slate-900 hover:bg-elevated dark:text-slate-300 dark:hover:text-slate-50 dark:hover:bg-elevated'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>{tab.label}</span>
                  <span className={`font-mono text-[11px] tabular-nums px-1.5 py-0.5 rounded ${selected ? 'bg-white/20 text-white dark:bg-[#07090d]/15 dark:text-[#07090d]' : 'bg-elevated text-slate-700 dark:bg-obsidian dark:text-slate-400'}`}>
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <div id={`axis-panel-${activeTab}`} role="tabpanel" aria-labelledby={`axis-tab-${activeTab}`} className="glass-panel rounded-panel p-4 sm:p-6">
          {activeTab === 'format' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {FORMATS.map((fmt) => (
                <article key={fmt.id} className="rounded-xl border border-hairline bg-panel/90 p-4 space-y-3 hover:border-teal-700/40 dark:hover:border-teal-400/40 transition-colors">
                  <FormatWireframeMini format={fmt} />
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">{fmt.name}</h3>
                      <span className="font-mono text-[11px] text-teal-700 dark:text-teal-300 tabular-nums shrink-0">{fmt.targetLufs} LUFS</span>
                    </div>
                    <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400 mt-0.5">{fmt.id}</p>
                  </div>
                  <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{fmt.description}</p>
                  <div className="grid grid-cols-3 gap-1.5 pt-1 text-center font-mono text-[11px] tabular-nums">
                    <div className="rounded-md bg-elevated/80 dark:bg-obsidian border border-hairline py-1.5">
                      <div className="text-[9px] text-slate-600 dark:text-slate-400">RES</div><div className="text-slate-900 dark:text-slate-100">{fmt.resolution}</div>
                    </div>
                    <div className="rounded-md bg-elevated/80 dark:bg-obsidian border border-hairline py-1.5">
                      <div className="text-[9px] text-slate-600 dark:text-slate-400">FPS</div><div className="text-slate-900 dark:text-slate-100">{fmt.fps}</div>
                    </div>
                    <div className="rounded-md bg-elevated/80 dark:bg-obsidian border border-hairline py-1.5">
                      <div className="text-[9px] text-slate-600 dark:text-slate-400">MAX</div><div className="text-slate-900 dark:text-slate-100">{fmt.maxDurationSec ? `${fmt.maxDurationSec}s` : 'Open'}</div>
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums border-t border-hairline pt-2">
                    Safe zones (px): T {fmt.safeZones.top} · R {fmt.safeZones.right} · B {fmt.safeZones.bottom} · L {fmt.safeZones.left}
                  </div>
                </article>
              ))}
            </div>
          )}

          {activeTab === 'theme' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {BUILTIN_THEMES.map((theme) => (
                  <article key={theme.id} className="rounded-xl border border-hairline bg-panel/90 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <h3 className="font-display font-semibold text-base text-slate-900 dark:text-slate-100">{theme.name}</h3>
                        <span className="text-[11px] font-mono text-teal-700 dark:text-teal-300">built-in · {theme.id}</span>
                      </div>
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-teal-600/10 text-teal-800 border border-teal-700/25 dark:bg-teal-400/10 dark:text-teal-300 dark:border-teal-400/30">
                        {theme.isNewIn4 ? 'New · Offline' : 'Bundled Fonts'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{theme.description}</p>
                    <div className="grid grid-cols-5 gap-1.5">
                      {['background', 'surface', 'accent', 'text', 'border'].map((k) => (
                        <div key={k} className="text-center">
                          <div className="h-7 rounded-md border border-slate-300 dark:border-white/15" style={{ backgroundColor: theme.colors[k] }} />
                          <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400 mt-1 truncate">{theme.colors[k]}</div>
                        </div>
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-2 text-[11px] font-mono text-slate-700 dark:text-slate-300 pt-1">
                      <span className="px-2 py-0.5 rounded bg-elevated dark:bg-obsidian border border-hairline">Head: {theme.fonts.heading}</span>
                      <span className="px-2 py-0.5 rounded bg-elevated dark:bg-obsidian border border-hairline">Mono: {theme.fonts.mono}</span>
                      <span className="px-2 py-0.5 rounded bg-elevated dark:bg-obsidian border border-hairline">Caption: {theme.captions.style}</span>
                    </div>
                  </article>
                ))}
              </div>

              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">
                    13 Installable HyperFrames <code className="text-teal-700 dark:text-teal-300 font-mono text-xs">FRAME.md</code> Presets
                  </h3>
                  <a href="#themes" className="text-xs font-mono text-teal-700 hover:text-teal-900 dark:text-teal-300 dark:hover:text-teal-200 inline-flex items-center gap-1">
                    Open Font Audit &amp; Preview <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                  </a>
                </div>
                <div className="flex flex-wrap gap-2">
                  {HYPERFRAMES_FRAME_PRESETS.map((preset) => (
                    <div key={preset.id} className="inline-flex items-center gap-2 rounded-lg border border-hairline bg-panel dark:bg-obsidian/80 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200">
                      <span className="flex items-center -space-x-1" aria-hidden="true">
                        {preset.swatches.map((hex) => (
                          <span key={hex} className="w-3 h-3 rounded-full border border-slate-300 dark:border-obsidian" style={{ backgroundColor: hex }} />
                        ))}
                      </span>
                      <span className="font-medium">{preset.name}</span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-violet-700/25 bg-violet-600/5 dark:border-violet-400/30 dark:bg-violet-400/5 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-mono text-violet-700 dark:text-violet-300">External Dynamic Catalog</div>
                  <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    VoltAgent/awesome-design-md <span className="text-slate-600 dark:text-slate-400 font-normal">supported natively via</span>{' '}
                    <code className="text-teal-700 dark:text-teal-300 text-xs font-mono">vct_brand</code>
                  </p>
                  <p className="text-xs text-slate-700 dark:text-slate-300">
                    Pull curated brand <code className="font-mono text-slate-900 dark:text-slate-200">DESIGN.md</code> tokens over the strict HTTPS allowlist with automated CSS sanitization and font auditing.
                  </p>
                </div>
                <a
                  href="https://github.com/VoltAgent/awesome-design-md"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-violet-700/30 bg-panel text-violet-800 hover:bg-violet-600/10 dark:border-violet-400/40 dark:bg-obsidian text-xs font-mono dark:text-violet-200 dark:hover:text-white transition-colors"
                >
                  Catalog <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </div>

              <div className="space-y-2.5">
                <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">5 Caption Styles</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  {CAPTION_STYLES.map((cap) => (
                    <div key={cap.id} className="rounded-lg border border-hairline bg-elevated/60 dark:bg-obsidian/80 p-3 space-y-1">
                      <div className="font-mono text-xs text-teal-700 dark:text-teal-300">{cap.id}</div>
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{cap.label}</div>
                      <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">{cap.desc}</p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'medium' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {highlightMediums.map((med) => (
                  <article
                    key={med.id}
                    className={`rounded-xl border p-4 space-y-2.5 bg-panel/90 ${med.id === 'liquid-glass-ui' ? 'border-amber-700/40 dark:border-amber-400/45' : 'border-hairline hover:border-sky-700/40 dark:hover:border-sky-400/40'}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`px-2 py-0.5 rounded-md border text-[11px] font-mono ${ENGINE_STYLE[med.engine] || ENGINE_STYLE.hyperframes}`}>{med.engine}</span>
                      <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400">{med.runtime}</span>
                    </div>
                    <div>
                      <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">{med.name}</h3>
                      <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400">{med.id}</p>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{med.description}</p>
                    {med.fallbackMediumId && (
                      <div className="rounded-lg border border-amber-700/30 bg-amber-500/10 text-amber-800 dark:border-amber-400/35 dark:bg-amber-400/10 px-2.5 py-1.5 text-[11px] font-mono dark:text-amber-200 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>WebGPU required · fallback {med.fallbackMediumId}</span>
                      </div>
                    )}
                    <div className="flex flex-wrap gap-1 pt-0.5">
                      {med.aestheticTags.slice(0, 4).map((tag) => (
                        <span key={tag} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-elevated dark:bg-obsidian border border-hairline text-slate-700 dark:text-slate-300">#{tag}</span>
                      ))}
                    </div>
                  </article>
                ))}
              </div>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-hairline bg-elevated/60 dark:bg-obsidian/80 px-4 py-3">
                <p className="text-xs text-slate-700 dark:text-slate-300">
                  Showing 6 curated highlights across HyperFrames, FFmpeg, and Blender — explore the full filterable catalog with easing curves and runtime filters below.
                </p>
                <a href="#mediums" className="shrink-0 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sky-600/10 border border-sky-700/30 text-sky-800 hover:bg-sky-600/15 dark:bg-sky-400/15 dark:border-sky-400/40 dark:text-sky-200 dark:hover:bg-sky-400/25 text-xs font-semibold transition-colors">
                  Jump to all 25 Mediums <ArrowDown className="w-3.5 h-3.5" aria-hidden="true" />
                </a>
              </div>
            </div>
          )}

          {activeTab === 'editorial' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {EDITORIALS.map((ed) => {
                const audio = EDITORIAL_AUDIO_MAP[ed.id] || { voice: 'Higgs v3 / Local Voice', sfx: 'Subtle tactile UI' };
                return (
                  <article key={ed.id} className="rounded-xl border border-hairline bg-panel/90 p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">{ed.name}</h3>
                        <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400">{ed.id}</p>
                      </div>
                      <span className="shrink-0 px-2 py-0.5 rounded-md bg-teal-600/10 border border-teal-700/25 text-teal-800 dark:bg-teal-400/10 dark:border-teal-400/30 text-[11px] font-mono dark:text-teal-300 tabular-nums">{ed.targetWpm} WPM</span>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{ed.description}</p>
                    <div className="grid grid-cols-2 gap-2 text-[11px] font-mono">
                      <div className="rounded-md bg-elevated/70 dark:bg-obsidian border border-hairline px-2 py-1.5"><span className="text-slate-600 dark:text-slate-400 block text-[9px]">AUDIENCE</span><span className="text-slate-900 dark:text-slate-200">{ed.targetAudience}</span></div>
                      <div className="rounded-md bg-elevated/70 dark:bg-obsidian border border-hairline px-2 py-1.5"><span className="text-slate-600 dark:text-slate-400 block text-[9px]">TONE</span><span className="text-slate-900 dark:text-slate-200">{ed.tone}</span></div>
                      <div className="rounded-md bg-elevated/70 dark:bg-obsidian border border-hairline px-2 py-1.5"><span className="text-slate-600 dark:text-slate-400 block text-[9px]">HOOK</span><span className="text-amber-700 dark:text-amber-300">{ed.hookStyle}</span></div>
                      <div className="rounded-md bg-elevated/70 dark:bg-obsidian border border-hairline px-2 py-1.5"><span className="text-slate-600 dark:text-slate-400 block text-[9px]">GUARDED</span><span className="text-slate-900 dark:text-slate-200 tabular-nums">{ed.forbiddenCount} clichés</span></div>
                    </div>
                    <div className="border-t border-hairline pt-2.5 flex items-center justify-between gap-2 text-[11px] font-mono text-slate-700 dark:text-slate-300">
                      <span className="inline-flex items-center gap-1 truncate"><Volume2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" aria-hidden="true" />{audio.voice}</span>
                      <span className="text-slate-600 dark:text-slate-400 truncate">{audio.sfx}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}

          {activeTab === 'shots' && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {SHOT_RECIPES.map((shot) => {
                const slots = SHOT_INPUT_SLOTS[shot.id] || ['content', 'accent'];
                return (
                  <article key={shot.id} className="rounded-xl border border-hairline bg-panel/90 p-4 space-y-2.5 hover:border-teal-700/40 dark:hover:border-teal-400/40 transition-colors">
                    <div className="flex items-center justify-between gap-2">
                      <span className={`px-2 py-0.5 rounded-md border text-[11px] font-mono ${ENGINE_STYLE[shot.engine] || ENGINE_STYLE.hyperframes}`}>{shot.engine}</span>
                      <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-700 dark:text-slate-300 tabular-nums">
                        <Clock className="w-3 h-3 text-slate-600 dark:text-slate-400" aria-hidden="true" />{shot.defaultDurationSec}s
                      </span>
                    </div>
                    <div>
                      <h3 className="font-display font-semibold text-sm text-slate-900 dark:text-slate-100">{shot.name}</h3>
                      <p className="text-[11px] font-mono text-slate-600 dark:text-slate-400">{shot.id}</p>
                    </div>
                    <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">{shot.summary}</p>
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono">
                      {shot.aspectRatios.map((ratio) => (
                        <span key={ratio} className="px-1.5 py-0.5 rounded bg-elevated dark:bg-obsidian border border-hairline text-teal-800 dark:text-teal-300 tabular-nums">{ratio}</span>
                      ))}
                    </div>
                    <div className="border-t border-hairline pt-2 flex flex-wrap items-center gap-1">
                      <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400 mr-1">slots:</span>
                      {slots.map((slot) => (
                        <span key={slot} className="px-1.5 py-0.5 rounded bg-elevated text-[10px] font-mono text-slate-800 dark:text-slate-200">{slot}</span>
                      ))}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
