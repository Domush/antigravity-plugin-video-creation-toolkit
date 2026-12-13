import React, { useState } from 'react';
import { LayoutDashboard, ChevronRight, ChevronsUpDown } from 'lucide-react';
import {
  ACTIVE_BRAND,
  STUDIO_SECTIONS,
  INITIAL_MEDIA_REVIEW,
} from './studio/studioMockData.js';
import { StudioCorePanels } from './studio/StudioSectionPanels.jsx';
import { StudioMediaPanels } from './studio/StudioMediaPanels.jsx';

const PILL_TONE_CLASSES = {
  ok: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  warn: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  accent: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  mono: 'bg-slate-900 text-slate-300 border-slate-700',
};

const STATUS_CYCLE = {
  pending: 'approved',
  approved: 'rejected',
  rejected: 'pending',
};

export default function StudioPreviewSection() {
  // Matches sidecars/studio/index.html: all 11 sections start collapsed by default
  const [expandedIds, setExpandedIds] = useState(() => new Set());
  const [playingId, setPlayingId] = useState(null);
  const [reviewItems, setReviewItems] = useState(INITIAL_MEDIA_REVIEW);
  const [inlineHtmlOpen, setInlineHtmlOpen] = useState(false);

  const toggleSection = (id) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleExpandAll = () => {
    setExpandedIds((prev) =>
      prev.size === STUDIO_SECTIONS.length
        ? new Set()
        : new Set(STUDIO_SECTIONS.map((s) => s.id))
    );
  };

  const toggleAudioPreview = (id) => {
    setPlayingId((prev) => (prev === id ? null : id));
  };

  const cycleReviewStatus = (id) => {
    setReviewItems((prev) =>
      prev.map((item) =>
        item.id === id ? { ...item, status: STATUS_CYCLE[item.status] || 'pending' } : item
      )
    );
  };

  const pendingCount = reviewItems.filter((i) => i.status === 'pending').length;
  const approvedCount = reviewItems.filter((i) => i.status === 'approved').length;
  const rejectedCount = reviewItems.filter((i) => i.status === 'rejected').length;
  const reviewSummaryText = [
    pendingCount > 0 ? `${pendingCount} pending` : null,
    approvedCount > 0 ? `${approvedCount} approved` : null,
    rejectedCount > 0 ? `${rejectedCount} rejected` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  const allExpanded = expandedIds.size === STUDIO_SECTIONS.length;

  return (
    <section id="studio" className="py-16 border-t border-slate-900 bg-slate-950/70">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="text-center max-w-3xl mx-auto mb-10">
          <div className="inline-flex items-center gap-2 bg-cyan-500/10 text-cyan-300 border border-cyan-500/20 px-3 py-1 rounded-full text-xs font-mono mb-3">
            <LayoutDashboard className="w-3.5 h-3.5" />
            Sidecar Studio Aux Pane (v1.0.0)
          </div>
          <h2 className="text-2xl sm:text-3xl font-bold tracking-tight text-white">
            Live Studio Inspection Inside Antigravity
          </h2>
          <p className="text-slate-400 text-sm sm:text-base mt-2">
            Organized into <strong className="text-slate-200">11 collapsed-by-default collapsible sections</strong> scoped to each project&apos;s <code className="text-slate-300">.vct/</code> directory — featuring Higgs Audio v3 telemetry, interactive <strong className="text-slate-200">Media &amp; Asset Approval</strong> cards, HTTP <code className="text-slate-300">206</code> byte-range video streaming, and detached worker job tracking.
          </p>
        </div>

        <div className="bg-slate-900/90 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl glow-emerald">
          {/* Window Chrome */}
          <div className="bg-slate-950 border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <span className="w-3 h-3 rounded-full bg-rose-500/80" />
              <span className="w-3 h-3 rounded-full bg-amber-500/80" />
              <span className="w-3 h-3 rounded-full bg-emerald-500/80" />
              <span className="ml-2 font-mono text-xs text-slate-200 font-semibold">
                Video Creation Studio
              </span>
              <span className="px-2 py-0.5 rounded-full bg-slate-900 border border-slate-700 text-[10px] font-mono text-emerald-300">
                v1.0.0
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                Engine: hyperframes
              </span>
              <span className="px-2 py-0.5 rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                {ACTIVE_BRAND.resolution.replace('x', '×')} @ {ACTIVE_BRAND.fps}fps
              </span>
              <button
                type="button"
                onClick={toggleExpandAll}
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded bg-slate-900 hover:bg-slate-800 text-slate-200 border border-slate-700 transition-colors"
              >
                <ChevronsUpDown className="w-3 h-3 text-cyan-400" />
                {allExpanded ? 'Collapse All' : 'Expand All 11'}
              </button>
            </div>
          </div>

          <div className="p-4 sm:p-5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400 pb-1">
              <span>Workspace: ./my-launch-video/.vct/ (project-local isolation)</span>
              <span>Click any section header to expand ({expandedIds.size}/11 open)</span>
            </div>

            {STUDIO_SECTIONS.map((sec) => {
              const isExpanded = expandedIds.has(sec.id);
              const pills =
                sec.id === 'media-review'
                  ? [{ text: reviewSummaryText || '0 candidates', tone: pendingCount > 0 ? 'warn' : 'ok' }]
                  : sec.pills;

              return (
                <div
                  key={sec.id}
                  className="bg-slate-950/85 border border-slate-800 rounded-xl overflow-hidden transition-colors hover:border-slate-700"
                >
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleSection(sec.id)}
                    className="w-full px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-left"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <ChevronRight
                        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                          isExpanded ? 'rotate-90 text-emerald-400' : ''
                        }`}
                      />
                      <span className="text-xs sm:text-sm font-semibold text-white">
                        {sec.title}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {pills.map((pill) => (
                        <span
                          key={pill.text}
                          className={`px-2 py-0.5 rounded-full border text-[10px] font-mono ${
                            PILL_TONE_CLASSES[pill.tone] || PILL_TONE_CLASSES.mono
                          }`}
                        >
                          {pill.text}
                        </span>
                      ))}
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-800/80">
                      <StudioCorePanels
                        sectionId={sec.id}
                        playingId={playingId}
                        onToggleAudio={toggleAudioPreview}
                      />
                      <StudioMediaPanels
                        sectionId={sec.id}
                        reviewItems={reviewItems}
                        onCycleReviewStatus={cycleReviewStatus}
                        inlineHtmlOpen={inlineHtmlOpen}
                        onToggleInlineHtml={() => setInlineHtmlOpen((v) => !v)}
                        playingId={playingId}
                        onToggleAudio={toggleAudioPreview}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </section>
  );
}
