import React from 'react';
import {
  Palette,
  Monitor,
  Layers,
  MessageSquare,
  Film,
} from 'lucide-react';
import {
  BUILTIN_THEMES,
  EDITORIALS,
  FORMATS,
  HYPERFRAMES_FRAME_PRESETS,
  MEDIUMS,
  SHOT_RECIPES,
  STARTER_BUNDLES,
} from '../../data/axes.js';
import { getScopeBadgeState } from './studioMockData.js';

const BADGE_TONES = {
  base: 'bg-sky-600/10 text-sky-800 border-sky-700/25 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
  overridden: 'bg-amber-500/15 text-amber-800 border-amber-700/30 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  'video-override': 'bg-violet-600/10 text-violet-800 border-violet-700/25 dark:bg-violet-500/15 dark:text-violet-300 dark:border-violet-500/30',
  inherited: 'bg-slate-200/80 text-slate-700 border-slate-300 dark:bg-slate-800/80 dark:text-slate-400 dark:border-slate-700/80',
};

export function ScopeStatusBadge({ fieldProvenance, scope }) {
  const state = getScopeBadgeState(fieldProvenance, scope);
  return (
    <span
      className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono border shrink-0 ${
        BADGE_TONES[state.status] || BADGE_TONES.inherited
      }`}
    >
      {state.label}
    </span>
  );
}

/**
 * Live aspect-ratio, safe-zone, theme token, and caption lane SVG preview.
 */
export function BrandScopeIntersectionPreview({ provenance, scope }) {
  const formatId = provenance?.resolved?.format?.id || 'youtube-16x9';
  const format = FORMATS.find((f) => f.id === formatId) || FORMATS[0];
  const themeAccent = provenance?.resolved?.theme?.accent || '#2DD4BF';
  const themeBg = provenance?.resolved?.theme?.background || '#101318';
  const themeSurface = provenance?.resolved?.theme?.surface || '#1A1F28';
  const captionStyle = provenance?.resolved?.theme?.captionStyle || 'clean';
  const mediumId = provenance?.resolved?.medium?.id || 'editorial-dark-ui';
  const wpm = provenance?.resolved?.editorial?.targetWpm || 150;

  const isVertical = format.aspectRatio === '9:16' || format.aspectRatio === '4:5';
  const isWide = format.aspectRatio === '21:9' || format.aspectRatio === '2.39:1';
  const frameW = isVertical ? 68 : isWide ? 168 : format.aspectRatio === '1:1' ? 92 : 142;
  const frameH = isVertical ? 114 : isWide ? 74 : format.aspectRatio === '1:1' ? 92 : 80;
  const frameX = (220 - frameW) / 2;
  const frameY = (128 - frameH) / 2;

  return (
    <div className="rounded-xl border border-hairline dark:border-slate-800/90 bg-elevated/60 dark:bg-[#080c12] p-3">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-[11px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400">
          Effective Canvas Preview
        </span>
        <span className="text-[10px] font-mono text-teal-700 dark:text-teal-300 tabular-nums">
          {scope === 'workspace' ? 'Base' : scope === 'series' ? provenance.series.id : provenance.video.id}
        </span>
      </div>

      <svg
        viewBox="0 0 220 128"
        role="img"
        aria-label={`Canvas preview for ${format.aspectRatio} aspect ratio with accent ${themeAccent}`}
        className="w-full h-32 rounded-lg border border-slate-300 dark:border-slate-800/80 bg-[#05080d]"
      >
        <defs>
          <pattern id="studioSafeGrid" width="12" height="12" patternUnits="userSpaceOnUse">
            <path d="M 12 0 L 0 0 0 12" fill="none" stroke="rgba(148,163,184,0.08)" strokeWidth="0.6" />
          </pattern>
        </defs>
        <rect x="0" y="0" width="220" height="128" fill="url(#studioSafeGrid)" />
        <rect x={frameX} y={frameY} width={frameW} height={frameH} rx="6" fill={themeBg} stroke={themeAccent} strokeWidth="1.4" />
        <rect
          x={frameX + 8}
          y={frameY + 8}
          width={frameW - 16}
          height={frameH - 16}
          rx="3"
          fill={themeSurface}
          fillOpacity="0.65"
          stroke="rgba(148,163,184,0.35)"
          strokeWidth="0.8"
          strokeDasharray="3 2"
        />
        <rect x={frameX + 14} y={frameY + 15} width={Math.min(frameW - 28, 42)} height="5" rx="2" fill={themeAccent} />
        <rect x={frameX + 14} y={frameY + 24} width={Math.max(frameW - 36, 18)} height="4" rx="2" fill="#e2e8f0" fillOpacity="0.72" />
        <rect
          x={frameX + 14}
          y={frameY + frameH - 22}
          width={frameW - 28}
          height="9"
          rx="3"
          fill={captionStyle === 'boxed' ? '#0f172a' : themeAccent}
          fillOpacity={captionStyle === 'boxed' ? '0.92' : '0.24'}
          stroke={themeAccent}
          strokeOpacity="0.55"
          strokeWidth="0.6"
        />
        <text
          x="110"
          y={frameY + frameH - 15.5}
          textAnchor="middle"
          fill="#f8fafc"
          fontSize="5.6"
          fontFamily="JetBrains Mono, monospace"
        >
          {captionStyle.toUpperCase()}
        </text>
      </svg>

      <div className="mt-2.5 grid grid-cols-3 gap-1.5 text-[10px] font-mono tabular-nums">
        <div className="rounded-md bg-panel dark:bg-slate-900/90 border border-hairline dark:border-slate-800 px-2 py-1 text-slate-700 dark:text-slate-300 truncate">
          {format.aspectRatio} · {format.fps}fps
        </div>
        <div className="rounded-md bg-panel dark:bg-slate-900/90 border border-hairline dark:border-slate-800 px-2 py-1 text-teal-700 dark:text-teal-300 truncate">
          {format.targetLufs} LUFS
        </div>
        <div className="rounded-md bg-panel dark:bg-slate-900/90 border border-hairline dark:border-slate-800 px-2 py-1 text-sky-700 dark:text-sky-300 truncate">
          {wpm} WPM
        </div>
      </div>
      <div className="mt-1.5 flex items-center justify-between text-[10px] font-mono text-slate-600 dark:text-slate-400">
        <span className="truncate">medium: {mediumId}</span>
        <span className="flex items-center gap-1.5 shrink-0">
          <span
            className="w-2.5 h-2.5 rounded-sm border border-slate-300 dark:border-white/20"
            style={{ backgroundColor: themeAccent }}
            aria-hidden="true"
          />
          {themeAccent}
        </span>
      </div>
    </div>
  );
}

/**
 * Renders the 6 Brand sub-tabs inside Video Creation Studio's Brand tab.
 */
export function BrandSubTabPanel({ subTab, scope, provenance }) {
  if (subTab === 'bundles') {
    const targetPath =
      scope === 'workspace'
        ? '.vct/profile.json'
        : scope === 'series'
          ? provenance.series.path
          : provenance.video.path;
    return (
      <div className="space-y-2">
        <div className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
          6 Starter Bundles · Atomic seed into <span className="text-slate-900 dark:text-slate-200">{targetPath}</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {STARTER_BUNDLES.map((bundle) => {
            const active =
              bundle.medium === provenance.resolved.medium?.id &&
              bundle.format === provenance.resolved.format?.id;
            return (
              <div
                key={bundle.id}
                className={`rounded-lg border p-2.5 transition-colors ${
                  active ? 'border-teal-700/40 bg-teal-600/10 dark:border-teal-400/50 dark:bg-teal-500/10' : 'border-hairline dark:border-slate-800/90 bg-panel dark:bg-slate-900/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">{bundle.name}</span>
                  {active && <span className="text-[10px] font-mono text-teal-700 dark:text-teal-300 shrink-0">Active</span>}
                </div>
                <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 leading-snug line-clamp-2">{bundle.description}</p>
                <div className="mt-2 flex flex-wrap gap-1 text-[10px] font-mono text-slate-700 dark:text-slate-300">
                  <span className="px-1.5 py-0.5 rounded bg-elevated dark:bg-slate-950/80 border border-hairline dark:border-slate-800">{bundle.format}</span>
                  <span className="px-1.5 py-0.5 rounded bg-elevated dark:bg-slate-950/80 border border-hairline dark:border-slate-800">{bundle.editorial}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (subTab === 'format') {
    const activeFormatId = provenance.resolved.format?.id;
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <Monitor className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
            Canvas Format &amp; Loudness
          </span>
          <ScopeStatusBadge fieldProvenance={provenance.provenance.format?.id} scope={scope} />
        </div>
        <div className="space-y-1.5">
          {FORMATS.map((fmt) => {
            const selected = fmt.id === activeFormatId;
            return (
              <div
                key={fmt.id}
                className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 ${
                  selected ? 'border-sky-700/35 bg-sky-600/10 dark:border-sky-400/50 dark:bg-sky-500/10' : 'border-hairline dark:border-slate-800 bg-panel dark:bg-slate-900/50'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">{fmt.name}</div>
                  <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                    {fmt.resolution} · {fmt.fps}fps · {fmt.targetLufs} LUFS
                  </div>
                </div>
                <span className={`text-[10px] font-mono px-1.5 py-0.5 rounded border shrink-0 ${selected ? 'border-sky-700/30 text-sky-800 bg-sky-600/10 dark:border-sky-400/40 dark:text-sky-300 dark:bg-sky-500/10' : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-400'}`}>
                  {fmt.aspectRatio}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (subTab === 'theme') {
    return (
      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <Palette className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400" />
            Built-In + FRAME.md Themes
          </span>
          <ScopeStatusBadge fieldProvenance={provenance.provenance.theme?.accent} scope={scope} />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {BUILTIN_THEMES.map((theme) => (
            <div key={theme.id} className="rounded-lg border border-hairline dark:border-slate-800 bg-panel dark:bg-slate-900/60 p-2.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">{theme.name}</span>
                <span className="text-[10px] font-mono text-teal-700 dark:text-teal-300">bundled</span>
              </div>
              <div className="mt-2 flex items-center gap-1.5">
                {[theme.colors.background, theme.colors.surface, theme.colors.accent, theme.colors.primary].map((hex) => (
                  <span key={hex} className="w-4 h-4 rounded border border-slate-300 dark:border-white/15" style={{ backgroundColor: hex }} title={hex} />
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="rounded-lg border border-hairline dark:border-slate-800/90 bg-elevated/55 dark:bg-slate-950/70 p-2.5">
          <div className="text-[10px] font-mono uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-2">
            Installable HyperFrames FRAME.md ({HYPERFRAMES_FRAME_PRESETS.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {HYPERFRAMES_FRAME_PRESETS.slice(0, 8).map((preset) => (
              <span key={preset.id} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-hairline dark:border-slate-800 bg-panel dark:bg-slate-900/80 text-[10px] font-mono text-slate-700 dark:text-slate-300">
                <span className="w-2 h-2 rounded-full border border-slate-300/60 dark:border-transparent" style={{ backgroundColor: preset.swatches[2] || preset.swatches[0] }} aria-hidden="true" />
                {preset.id}
              </span>
            ))}
          </div>
        </div>
      </div>
    );
  }

  if (subTab === 'medium') {
    const activeMediumId = provenance.resolved.medium?.id;
    const featured = MEDIUMS.filter(
      (m) => m.id === activeMediumId || ['editorial-dark-ui', 'dev-editorial-telemetry', 'code-morph-cinema', 'liquid-glass-ui', 'blender-exploded-hardware', 'd3-data-atlas'].includes(m.id)
    ).slice(0, 6);
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <Layers className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
            Medium &amp; Motion ({MEDIUMS.length} presets)
          </span>
          <ScopeStatusBadge fieldProvenance={provenance.provenance.medium?.id} scope={scope} />
        </div>
        <div className="space-y-1.5">
          {featured.map((med) => {
            const active = med.id === activeMediumId;
            return (
              <div key={med.id} className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 ${active ? 'border-teal-700/40 bg-teal-600/10 dark:border-teal-400/50 dark:bg-teal-500/10' : 'border-hairline dark:border-slate-800 bg-panel dark:bg-slate-900/50'}`}>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">{med.name}</div>
                  <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400 truncate">{med.engine} · {med.runtime}</div>
                </div>
                {med.runtimeRequirements?.includes('webgpu-browser') ? (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-800 border border-amber-700/30 dark:text-amber-300 dark:border-amber-500/30 shrink-0">WebGPU</span>
                ) : (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-elevated text-slate-700 dark:bg-slate-800 dark:text-slate-300 shrink-0">{active ? 'Active' : med.sourceFamily}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (subTab === 'editorial') {
    const activeEditorialId = provenance.resolved.editorial?.id;
    return (
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
            Voice &amp; Editorial ({EDITORIALS.length} presets)
          </span>
          <ScopeStatusBadge fieldProvenance={provenance.provenance.editorial?.targetWpm} scope={scope} />
        </div>
        <div className="space-y-1.5">
          {EDITORIALS.map((ed) => {
            const active = ed.id === activeEditorialId;
            return (
              <div key={ed.id} className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 ${active ? 'border-amber-700/35 bg-amber-500/10 dark:border-amber-400/50 dark:bg-amber-500/10' : 'border-hairline dark:border-slate-800 bg-panel dark:bg-slate-900/50'}`}>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">{ed.name}</div>
                  <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400 truncate">{ed.tone} · {ed.hookStyle} · {ed.forbiddenCount} bans</div>
                </div>
                <span className="text-[10px] font-mono text-amber-700 dark:text-amber-300 tabular-nums shrink-0">{ed.targetWpm} WPM</span>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
          <Film className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
          Shot Recipes ({SHOT_RECIPES.length} reusable layouts)
        </span>
        <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">{provenance.video.shots.length} pinned</span>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
        {SHOT_RECIPES.slice(0, 8).map((shot) => {
          const pinned = provenance.video.shots.includes(shot.id);
          return (
            <div key={shot.id} className={`rounded-lg border px-2.5 py-2 ${pinned ? 'border-teal-700/35 bg-teal-600/10 dark:border-teal-400/45 dark:bg-teal-500/10' : 'border-hairline dark:border-slate-800 bg-panel dark:bg-slate-900/50'}`}>
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-mono text-slate-900 dark:text-slate-100 truncate">{shot.id}</span>
                <span className="text-[10px] font-mono text-slate-600 dark:text-slate-400 tabular-nums shrink-0">{shot.defaultDurationSec}s</span>
              </div>
              <div className="text-[10px] text-slate-600 dark:text-slate-400 truncate mt-0.5">{shot.name}</div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
