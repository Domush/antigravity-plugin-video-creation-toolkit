import React from 'react';
import {
  CheckCircle2,
  XCircle,
  Sparkles,
  FileText,
  Mic,
  Activity,
  LayoutGrid,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import {
  RUNTIMES,
  SCRIPT_BEATS,
  SHOTS,
  QA_FRAMES,
} from './studioMockData.js';

export {
  ScopeStatusBadge,
  BrandScopeIntersectionPreview,
  BrandSubTabPanel,
} from './StudioBrandPanels.jsx';

/**
 * Renders collapsible section details inside the Studio Timeline tab.
 */
export function TimelineSectionBody({ sectionId, provenance }) {
  if (sectionId === 'runtime-health') {
    return (
      <div className="space-y-1.5">
        {RUNTIMES.map((rt) => (
          <div key={rt.name} className="flex items-center justify-between gap-2 text-[11px]">
            <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 truncate">
              {rt.ok ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
              ) : (
                <XCircle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
              )}
              <span className="truncate">{rt.name}</span>
            </span>
            <span className="font-mono text-[10px] text-slate-600 dark:text-slate-400 shrink-0">
              {rt.ok ? rt.detail : 'optional'}
            </span>
          </div>
        ))}
      </div>
    );
  }

  if (sectionId === 'brand-system') {
    return (
      <div className="space-y-2 text-[11px]">
        <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
          <div className="rounded bg-panel dark:bg-slate-950/80 border border-hairline dark:border-slate-800 px-2 py-1 text-slate-700 dark:text-slate-300 truncate">
            fmt: {provenance.resolved.format.id}
          </div>
          <div className="rounded bg-panel dark:bg-slate-950/80 border border-hairline dark:border-slate-800 px-2 py-1 text-amber-700 dark:text-amber-300 truncate">
            med: {provenance.resolved.medium.id}
          </div>
          <div className="rounded bg-panel dark:bg-slate-950/80 border border-hairline dark:border-slate-800 px-2 py-1 text-sky-700 dark:text-sky-300 truncate">
            acc: {provenance.resolved.theme.accent}
          </div>
          <div className="rounded bg-panel dark:bg-slate-950/80 border border-hairline dark:border-slate-800 px-2 py-1 text-teal-700 dark:text-teal-300 truncate">
            wpm: {provenance.resolved.editorial.targetWpm}
          </div>
        </div>
        <p className="text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
          <Sliders className="w-3 h-3 text-teal-700 dark:text-teal-400 shrink-0" />
          Switch to the <strong className="text-slate-900 dark:text-slate-200">Brand</strong> tab for the 3-way scope pill and all 6 sub-tabs.
        </p>
      </div>
    );
  }

  if (sectionId === 'learned-rules') {
    return (
      <div className="space-y-1.5">
        {provenance.rules.map((rule) => (
          <div key={rule.id} className="rounded-lg border border-hairline dark:border-slate-800 bg-panel dark:bg-slate-950/70 p-2 text-[11px]">
            <div className="flex items-center justify-between gap-2 mb-0.5">
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-teal-700 dark:text-teal-300">
                <Sparkles className="w-3 h-3" />
                {rule.scopeLabel}
              </span>
              <span className="font-mono text-[10px] text-slate-600 dark:text-slate-500 tabular-nums">
                {rule.timestamp || rule.date}
              </span>
            </div>
            <p className="text-slate-700 dark:text-slate-300 leading-snug">{rule.rule}</p>
          </div>
        ))}
      </div>
    );
  }

  if (sectionId === 'script') {
    return (
      <div className="space-y-1.5">
        {SCRIPT_BEATS.map((beat) => (
          <div key={beat.id} className="rounded-lg border border-hairline dark:border-slate-800 bg-panel dark:bg-slate-950/70 p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-slate-900 dark:text-slate-100 flex items-center gap-1.5 truncate">
                <FileText className="w-3 h-3 text-sky-700 dark:text-sky-400 shrink-0" />
                {beat.title}
              </span>
              <span className="font-mono text-[10px] text-teal-700 dark:text-teal-300 tabular-nums shrink-0">{beat.sec}</span>
            </div>
            <p className="mt-1 text-[11px] text-slate-600 dark:text-slate-400 leading-snug">{beat.text}</p>
          </div>
        ))}
      </div>
    );
  }

  if (sectionId === 'voiceover') {
    return (
      <div className="rounded-lg border border-hairline dark:border-slate-800 bg-panel dark:bg-slate-950/70 p-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <Mic className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-[11px] font-medium text-slate-900 dark:text-slate-100 truncate">Higgs Audio v3 · audio.cpp</div>
            <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400 truncate">SHA-256 cached · zero-shot ref active</div>
          </div>
        </div>
        <span className="font-mono text-[10px] text-teal-700 dark:text-teal-300 tabular-nums shrink-0">-14.0 LUFS</span>
      </div>
    );
  }

  if (sectionId === 'beat-sync') {
    return (
      <div className="rounded-lg border border-hairline dark:border-slate-800 bg-panel dark:bg-slate-950/70 p-2.5 flex items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300">
          <Activity className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" />
          librosa downbeats locked to cuts
        </span>
        <span className="font-mono text-[10px] text-amber-700 dark:text-amber-300 tabular-nums">124.0 BPM</span>
      </div>
    );
  }

  if (sectionId === 'storyboard') {
    return (
      <div className="grid grid-cols-2 gap-1.5">
        {SHOTS.map((shot) => (
          <div key={shot.id} className="rounded-lg border border-hairline dark:border-slate-800 bg-panel dark:bg-slate-950/70 p-2">
            <div className="flex items-center justify-between font-mono text-[10px]">
              <span className="text-teal-700 dark:text-teal-300 flex items-center gap-1">
                <LayoutGrid className="w-3 h-3" />
                {shot.id}
              </span>
              <span className="text-slate-600 dark:text-slate-500 tabular-nums">{shot.sec}</span>
            </div>
            <div className="mt-1 text-[11px] text-slate-800 dark:text-slate-200 truncate">{shot.title}</div>
            <div className="text-[10px] font-mono text-slate-600 dark:text-slate-400 truncate">{shot.tag}</div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      {QA_FRAMES.map((frame) => (
        <div key={frame.id} className="flex items-center justify-between gap-2 text-[11px] rounded bg-panel dark:bg-slate-950/70 border border-hairline dark:border-slate-800 px-2.5 py-1.5">
          <span className="flex items-center gap-1.5 text-slate-700 dark:text-slate-300 truncate">
            <ShieldCheck className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
            <span className="truncate">{frame.note}</span>
          </span>
          <span className="font-mono text-[10px] text-slate-600 dark:text-slate-400 tabular-nums shrink-0">{frame.ts}</span>
        </div>
      ))}
    </div>
  );
}
