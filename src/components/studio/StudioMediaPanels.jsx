import React from 'react';
import {
  Play,
  Pause,
  CheckCircle2,
  XCircle,
  Eye,
  Film,
  FileCode2,
  Volume2,
  Image as ImageIcon,
} from 'lucide-react';
import { PIPELINE_JOBS } from './studioMockData.js';

export function StudioMediaPanels({
  sectionId,
  reviewItems,
  onCycleReviewStatus,
  inlineHtmlOpen,
  onToggleInlineHtml,
  playingId,
  onToggleAudio,
}) {
  if (sectionId === 'media-review') {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-400">
          <span>
            Sources: <code className="text-slate-300">.vct/media-review.json</code> &amp;{' '}
            <code className="text-slate-300">.vct/previews/*.html</code>
          </span>
          <span className="text-amber-300">Click status badge to simulate user review</span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {reviewItems.map((item) => {
            const badgeStyle =
              item.status === 'approved'
                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                : item.status === 'rejected'
                  ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

            return (
              <div
                key={item.id}
                className="bg-slate-900/85 border border-slate-800 rounded-xl p-3 space-y-2.5 flex flex-col justify-between"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-white truncate">{item.label}</span>
                    <button
                      type="button"
                      onClick={() => onCycleReviewStatus(item.id)}
                      className={`px-2 py-0.5 rounded-full border text-[10px] font-mono capitalize shrink-0 ${badgeStyle}`}
                    >
                      {item.status}
                    </button>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] font-mono text-slate-400">
                    <span className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-cyan-300">
                      {item.kind}
                    </span>
                    <span className="truncate">{item.relativePath}</span>
                  </div>

                  {item.kind === 'image' && (
                    <div className="h-16 rounded-lg bg-gradient-to-br from-emerald-950/60 via-slate-900 to-indigo-950/60 border border-slate-800 flex items-center justify-center gap-1.5 text-[11px] font-mono text-slate-300">
                      <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Preview Ready</span>
                    </div>
                  )}

                  {item.kind === 'audio' && (
                    <button
                      type="button"
                      onClick={() => onToggleAudio(item.id)}
                      className="w-full py-2 px-2.5 rounded-lg bg-slate-950 border border-slate-800 hover:border-emerald-500/40 flex items-center justify-between text-[11px] font-mono text-slate-300"
                    >
                      <span className="inline-flex items-center gap-1.5">
                        <Volume2 className="w-3.5 h-3.5 text-cyan-400" />
                        {playingId === item.id ? 'Playing WAV sample...' : 'Play reference WAV'}
                      </span>
                      {playingId === item.id ? (
                        <Pause className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Play className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                    </button>
                  )}

                  {item.kind === 'html' && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={onToggleInlineHtml}
                        className="w-full py-1.5 px-2.5 rounded-lg bg-slate-950 border border-slate-800 hover:border-cyan-500/40 flex items-center justify-between text-[11px] font-mono text-cyan-300"
                      >
                        <span className="inline-flex items-center gap-1.5">
                          <FileCode2 className="w-3.5 h-3.5" />
                          {inlineHtmlOpen ? 'Hide Sandboxed Preview' : 'Inline Preview (sandbox="")'}
                        </span>
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      {inlineHtmlOpen && (
                        <div className="rounded-lg bg-black/80 border border-cyan-500/30 p-2 text-[10px] font-mono space-y-1">
                          <div className="text-slate-400">Option A: Obsidian Indigo (#6366F1 / #24C1E0)</div>
                          <div className="text-slate-400">Option B: Cyber Amber (#F59E0B / #10B981)</div>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <p className="text-[11px] text-slate-400 leading-snug">{item.notes}</p>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  if (sectionId === 'latest-video') {
    return (
      <div className="space-y-3">
        <div className="bg-black/80 border border-slate-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <span className="text-white font-semibold inline-flex items-center gap-1.5">
              <Film className="w-4 h-4 text-emerald-400" />
              .vct/renders/launch-promo.mp4
            </span>
            <span className="text-cyan-300 text-[11px]">
              HTTP 206 Partial Content • Chunked blob: LRU • &amp;v=1765080000-14281920
            </span>
          </div>

          <div className="flex items-center gap-3 bg-slate-900/90 border border-slate-800 rounded-lg p-3">
            <button
              type="button"
              onClick={() => onToggleAudio('latest-video')}
              className="w-9 h-9 rounded-full bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center justify-center shrink-0 transition-colors"
              aria-label="Toggle rendered video playback preview"
            >
              {playingId === 'latest-video' ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
            </button>
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                <span>Accept-Ranges: bytes (seekable stream)</span>
                <span className="text-emerald-400">
                  {playingId === 'latest-video' ? '0:08 / 0:16' : '0:00 / 0:16'}
                </span>
              </div>
              <div className="h-2 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full bg-gradient-to-r from-emerald-400 via-cyan-400 to-indigo-400 transition-all ${
                    playingId === 'latest-video' ? 'w-1/2' : 'w-1/6'
                  }`}
                />
              </div>
            </div>
          </div>

          <div className="text-[11px] font-mono text-slate-400 flex flex-wrap gap-3">
            <span>Discovered from <code className="text-slate-300">.vct/renders/</code></span>
            <span>JianYing draft: <code className="text-cyan-300">.vct/renders/launch-promo.jianying/</code></span>
          </div>
        </div>
      </div>
    );
  }

  if (sectionId === 'pipeline-jobs') {
    return (
      <div className="space-y-2">
        {PIPELINE_JOBS.map((job) => (
          <div
            key={job.id}
            className="bg-slate-900/80 border border-slate-800 rounded-xl p-3 space-y-1.5 text-xs font-mono"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-emerald-400 font-bold">#{job.id}</span>
                <span className="text-white font-semibold">{job.tool}</span>
                <span className="px-1.5 py-0.5 rounded bg-slate-950 border border-slate-800 text-cyan-300 text-[10px]">
                  {job.engine}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[11px]">
                <span className="text-slate-400">PID {job.pid}</span>
                <span className="text-slate-400">{job.duration}</span>
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  {job.status === 'ok' ? (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 text-rose-400" />
                  )}
                  {job.status} ({job.progressPct}%)
                </span>
              </div>
            </div>
            <div className="text-[11px] text-slate-400 truncate">Output: {job.outputPath}</div>
            <div className="text-[10px] text-slate-500 bg-black/50 border border-slate-800/80 rounded px-2 py-1 truncate">
              {job.logTail}
            </div>
          </div>
        ))}
      </div>
    );
  }

  return null;
}
