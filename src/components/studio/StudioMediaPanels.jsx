import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  X,
  RotateCcw,
  Play,
  ArrowUpRight,
  GitFork,
  Terminal,
  Sparkles,
  CheckCircle2,
  Clock,
  AlertCircle,
} from 'lucide-react';
import {
  RULE_PROMOTION_SCOPES,
  SERIES_TREE,
} from './studioMockData.js';

/**
 * Interactive Media & Asset Approval panel inside the Timeline tab.
 */
export function MediaReviewPanel({ items, onUpdateStatus }) {
  return (
    <div className="space-y-2">
      {items.map((item) => {
        const tone =
          item.status === 'approved'
            ? 'border-teal-500/35 bg-teal-500/10 text-teal-300'
            : item.status === 'rejected'
              ? 'border-rose-500/35 bg-rose-500/10 text-rose-300'
              : 'border-amber-500/35 bg-amber-500/10 text-amber-300';
        return (
          <div key={item.id} className="rounded-lg border border-slate-800 bg-slate-950/75 p-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate-100 truncate">{item.label}</div>
                <div className="text-[10px] font-mono text-slate-500 truncate mt-0.5">
                  {item.relativePath}
                </div>
              </div>
              <span className={`px-1.5 py-0.5 rounded border font-mono text-[10px] uppercase shrink-0 ${tone}`}>
                {item.status}
              </span>
            </div>
            <p className="mt-1.5 text-[11px] text-slate-400 leading-snug">{item.notes}</p>
            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => onUpdateStatus(item.id, 'approved')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-teal-500/35 bg-teal-500/10 hover:bg-teal-500/20 text-teal-300 text-[10px] font-mono transition-colors"
              >
                <Check className="w-3 h-3" />
                Approve
              </button>
              <button
                type="button"
                onClick={() => onUpdateStatus(item.id, 'rejected')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-700 bg-slate-900 hover:border-rose-500/40 hover:text-rose-300 text-slate-300 text-[10px] font-mono transition-colors"
              >
                <X className="w-3 h-3" />
                Reject
              </button>
              <button
                type="button"
                onClick={() => onUpdateStatus(item.id, 'pending')}
                aria-label={`Reset approval status for ${item.label}`}
                className="inline-flex items-center gap-1 px-1.5 py-1 rounded border border-slate-800 bg-slate-900/70 hover:text-white text-slate-400 text-[10px] font-mono transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Latest rendered video preview widget styled as a broadcast monitor card.
 */
export function LatestVideoPanel({ provenance }) {
  const isVertical = provenance.resolved.format.aspectRatio === '9:16';
  return (
    <div className="rounded-xl border border-slate-800 bg-[#06090e] overflow-hidden">
      <div className="relative h-28 flex items-center justify-center bg-gradient-to-br from-slate-900 via-[#0b121c] to-[#081519]">
        <div
          className={`rounded-md border border-teal-400/45 bg-slate-950/80 flex items-center justify-center shadow-lg ${
            isVertical ? 'w-12 h-20' : 'w-32 h-20'
          }`}
        >
          <Play className="w-5 h-5 text-teal-300 fill-teal-300/20" />
        </div>
        <span className="absolute top-2 left-2 px-1.5 py-0.5 rounded bg-slate-950/85 border border-slate-800 font-mono text-[10px] text-teal-300">
          MASTER · PASS
        </span>
        <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-slate-950/85 border border-slate-800 font-mono text-[10px] text-slate-300 tabular-nums">
          {provenance.video.durationSec}s · {provenance.resolved.format.targetLufs} LUFS
        </span>
      </div>
      <div className="px-3 py-2 flex items-center justify-between gap-2 text-[10px] font-mono border-t border-slate-800/80">
        <span className="text-slate-300 truncate">
          .vct/series/{provenance.series.id}/videos/{provenance.video.id}/renders/final.mp4
        </span>
        <span className="text-sky-300 shrink-0">{provenance.resolved.format.resolution}</span>
      </div>
    </div>
  );
}

/**
 * Interactive Review tab featuring timestamped notes and the Global | Workspace | This Series
 * rule-promotion dropdown beside the -> Rule button.
 */
export function ReviewNotesTab({ notes, onPromoteNote }) {
  const [scopeById, setScopeById] = useState({});

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400">
          Timestamped Notes ({notes.length})
        </span>
        <span className="text-[10px] font-mono text-teal-300">
          Global → Workspace → Series
        </span>
      </div>
      {notes.map((note) => {
        const chosenScope = scopeById[note.id] || note.suggestedScope || 'series';
        return (
          <div key={note.id} className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 font-mono text-[10px] text-sky-300 tabular-nums shrink-0">
                  {note.ts}
                </span>
                <span className="font-mono text-[10px] text-slate-400 truncate">
                  {note.category}
                </span>
              </div>
              {note.promoted && (
                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-teal-500/15 border border-teal-500/35 font-mono text-[10px] text-teal-300 shrink-0">
                  <Sparkles className="w-2.5 h-2.5" />
                  Rule saved
                </span>
              )}
            </div>

            <p className="text-xs text-slate-200 leading-relaxed">{note.text}</p>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/70">
              <span className="text-[10px] font-mono text-slate-500 truncate">
                [{note.seriesId} / {note.videoId}]
              </span>
              <div className="flex items-center gap-1.5">
                <label className="sr-only" htmlFor={`scope-${note.id}`}>
                  Target rule scope for note at {note.ts}
                </label>
                <select
                  id={`scope-${note.id}`}
                  value={chosenScope}
                  onChange={(e) =>
                    setScopeById((prev) => ({ ...prev, [note.id]: e.target.value }))
                  }
                  className="bg-slate-900 border border-slate-700 rounded-md px-2 py-1 text-[10px] font-mono text-slate-200 focus:border-teal-400"
                >
                  {RULE_PROMOTION_SCOPES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onPromoteNote(note.id, chosenScope)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-teal-500/15 hover:bg-teal-500/25 border border-teal-400/40 text-teal-300 font-mono text-[10px] transition-colors shrink-0"
                >
                  <ArrowUpRight className="w-3 h-3" />
                  → Rule
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Interactive Activity tab with ellipsis-truncated [Series / Video] tags.
 */
export function ActivityJobsTab({ jobs }) {
  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-mono uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
          <Terminal className="w-3.5 h-3.5 text-teal-400" />
          Detached Async Workers
        </span>
        <span className="text-[10px] font-mono text-slate-400 tabular-nums">
          {jobs.length} tracked
        </span>
      </div>
      {jobs.map((job) => {
        const running = job.status === 'running';
        return (
          <div key={job.id} className="rounded-xl border border-slate-800 bg-slate-950/75 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="flex items-center gap-2 min-w-0">
                {running ? (
                  <Clock className="w-3.5 h-3.5 text-amber-400 animate-pulse-soft shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                )}
                <span className="font-mono text-xs text-slate-100 shrink-0">{job.tool}</span>
                <span
                  className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700/80 font-mono text-[10px] text-sky-300 truncate max-w-[140px]"
                  title={`${job.seriesId} / ${job.videoId}`}
                >
                  [{job.seriesId} / {job.videoId}]
                </span>
              </div>
              <span className="font-mono text-[10px] text-slate-400 tabular-nums shrink-0">
                {job.elapsed}
              </span>
            </div>

            <div className="h-1.5 w-full rounded-full bg-slate-900 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  running ? 'bg-gradient-to-r from-teal-400 to-sky-400' : 'bg-teal-500/80'
                }`}
                style={{ width: `${job.progress}%` }}
              />
            </div>

            <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-400">
              <span className="truncate">{job.detail}</span>
              <span className="tabular-nums shrink-0 text-slate-300">{job.progress}%</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/**
 * Interactive Spawn Cut preview dialog demonstrating derivative video lineage without media duplication.
 */
export function SpawnCutDialog({ open, sourceProvenance, onClose, onConfirmSpawn }) {
  const [targetSeriesId, setTargetSeriesId] = useState('reviews-shorts');
  const [cutTitle, setCutTitle] = useState('EP01 Short · 45s Hook Cut');
  const [copyScript, setCopyScript] = useState(true);
  const [copyStoryboard, setCopyStoryboard] = useState(true);
  const closeButtonRef = useRef(null);
  const previousFocusRef = useRef(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return undefined;
    previousFocusRef.current = document.activeElement;
    if (closeButtonRef.current) {
      closeButtonRef.current.focus();
    }

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (typeof onCloseRef.current === 'function') {
          onCloseRef.current();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      const prev = previousFocusRef.current;
      if (prev && typeof prev.focus === 'function') {
        prev.focus();
      }
    };
  }, [open]);

  if (!open) return null;

  const trimmedTitle = cutTitle.trim();
  const isTitleValid = trimmedTitle.length > 0;

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!isTitleValid) return;
    onConfirmSpawn({ targetSeriesId, cutTitle: trimmedTitle, copyScript, copyStoryboard });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="spawn-cut-title"
      className="absolute inset-0 z-30 bg-[#05080d]/90 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-xl border border-teal-500/40 bg-[#0d121a] p-4 shadow-2xl space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 id="spawn-cut-title" className="text-sm font-display font-semibold text-white flex items-center gap-2">
            <GitFork className="w-4 h-4 text-teal-400" />
            Spawn Companion Cut
          </h4>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close Spawn Cut dialog"
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-[11px] text-slate-400 leading-relaxed flex items-start gap-1.5">
          <AlertCircle className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
          Links directly to <span className="font-mono text-slate-200">{sourceProvenance.series.id}/{sourceProvenance.video.id}</span> footage &amp; Whisper transcript with zero duplicate GBs.
        </p>

        <div className="space-y-1">
          <label htmlFor="spawn-target-series" className="block text-[10px] font-mono uppercase text-slate-400">
            Target Series
          </label>
          <select
            id="spawn-target-series"
            value={targetSeriesId}
            onChange={(e) => setTargetSeriesId(e.target.value)}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs font-mono text-slate-100"
          >
            {SERIES_TREE.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.id})
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1">
          <label htmlFor="spawn-cut-label" className="block text-[10px] font-mono uppercase text-slate-400">
            Cut Title
          </label>
          <input
            id="spawn-cut-label"
            type="text"
            required
            aria-invalid={!isTitleValid}
            value={cutTitle}
            onChange={(e) => setCutTitle(e.target.value)}
            className={`w-full rounded-lg border bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 ${
              isTitleValid ? 'border-slate-700' : 'border-amber-500/70'
            }`}
          />
          {!isTitleValid && (
            <p className="text-[10px] font-mono text-amber-300">
              Enter a cut title before creating a companion cut.
            </p>
          )}
        </div>

        <div className="flex items-center gap-4 text-[11px] text-slate-300">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={copyScript}
              onChange={(e) => setCopyScript(e.target.checked)}
              className="accent-teal-400"
            />
            copyScript
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={copyStoryboard}
              onChange={(e) => setCopyStoryboard(e.target.checked)}
              className="accent-teal-400"
            />
            copyStoryboard
          </label>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-800">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs text-slate-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!isTitleValid}
            className="px-3 py-1.5 rounded-lg bg-teal-500 hover:bg-teal-400 disabled:opacity-45 disabled:cursor-not-allowed disabled:hover:bg-teal-500 text-slate-950 font-semibold text-xs transition-colors"
          >
            Create Cut
          </button>
        </div>
      </form>
    </div>
  );
}
