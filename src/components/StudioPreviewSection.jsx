import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  GitFork,
  Layers,
  MessageSquare,
  Palette,
  Terminal,
  Clock,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import {
  DEFAULT_STUDIO_SELECTION,
  INITIAL_MEDIA_REVIEW,
  PIPELINE_JOBS,
  REVIEW_NOTES,
  SERIES_TREE,
  STUDIO_BRAND_SUBTABS,
  STUDIO_SCOPE_PILLS,
  STUDIO_SECTIONS,
  resolveVideoProvenance,
} from './studio/studioMockData.js';
import {
  BrandScopeIntersectionPreview,
  BrandSubTabPanel,
  TimelineSectionBody,
} from './studio/StudioSectionPanels.jsx';
import {
  ActivityJobsTab,
  LatestVideoPanel,
  MediaReviewPanel,
  ReviewNotesTab,
  SpawnCutDialog,
} from './studio/StudioMediaPanels.jsx';

const TABS = [
  { id: 'timeline', label: 'Timeline', icon: Layers },
  { id: 'review', label: 'Review', icon: MessageSquare },
  { id: 'brand', label: 'Brand', icon: Palette },
  { id: 'activity', label: 'Activity', icon: Terminal },
];

const PILL_TONES = {
  ok: 'bg-teal-600/10 text-teal-800 border-teal-700/25 dark:bg-teal-500/15 dark:text-teal-300 dark:border-teal-500/30',
  accent: 'bg-sky-600/10 text-sky-800 border-sky-700/25 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30',
  warn: 'bg-amber-500/15 text-amber-800 border-amber-700/30 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30',
  mono: 'bg-slate-200/80 text-slate-700 border-slate-300 dark:bg-slate-800/80 dark:text-slate-300 dark:border-slate-700/80',
};

const STUDIO_HIGHLIGHTS = [
  {
    icon: GitFork,
    title: 'Series / Video Switcher & Spawn Cut',
    desc: 'Inspect parent extends chains, override counts (ovr), and spawn derivative vertical cuts (cut) that link raw footage without duplicating files.',
  },
  {
    icon: Palette,
    title: '3-Way Brand Scope Pill',
    desc: 'Edit Workspace Base, Series, or This Video sparse overrides across Bundles, Format, Theme, Medium & Motion, Voice & Editorial, and Shot Recipes.',
  },
  {
    icon: Sparkles,
    title: 'Rule Promotion Cascade',
    desc: 'Promote any timestamped Review note directly to Global, Workspace, or This Series scope with automatic inheritance across child series.',
  },
  {
    icon: Clock,
    title: 'Tagged Background Activity',
    desc: 'Monitor detached async: true renders, storyboards, and voiceovers tagged by [Series / Video] with clean ellipsis truncation.',
  },
];

export default function StudioPreviewSection() {
  const [selectedKey, setSelectedKey] = useState(
    `${DEFAULT_STUDIO_SELECTION.seriesId}::${DEFAULT_STUDIO_SELECTION.videoId}`
  );
  const [activeTab, setActiveTab] = useState('brand');
  const [activeScope, setActiveScope] = useState(DEFAULT_STUDIO_SELECTION.scope);
  const [brandSubTab, setBrandSubTab] = useState(DEFAULT_STUDIO_SELECTION.brandSubTab);
  const [openSections, setOpenSections] = useState({ 'runtime-health': true, 'brand-system': true, 'media-review': true });
  const [mediaItems, setMediaItems] = useState(INITIAL_MEDIA_REVIEW);
  const [notes, setNotes] = useState(REVIEW_NOTES);
  const [spawnOpen, setSpawnOpen] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimerRef = useRef(null);
  const tabRefs = useRef([]);
  const scopeRefs = useRef([]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    };
  }, []);

  const [seriesId, videoId] = selectedKey.split('::');
  const provenance = useMemo(() => resolveVideoProvenance(seriesId, videoId), [seriesId, videoId]);

  const showToast = (msg) => {
    setToast(msg);
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
      toastTimerRef.current = null;
    }, 3200);
  };

  const handleTabKeyDown = (event, index) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % TABS.length;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + TABS.length) % TABS.length;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = TABS.length - 1;
    if (nextIndex === -1) return;
    event.preventDefault();
    setActiveTab(TABS[nextIndex].id);
    if (tabRefs.current[nextIndex]) tabRefs.current[nextIndex].focus();
  };

  const handleScopeKeyDown = (event, index) => {
    let nextIndex = -1;
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown') {
      nextIndex = (index + 1) % STUDIO_SCOPE_PILLS.length;
    }
    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') {
      nextIndex = (index - 1 + STUDIO_SCOPE_PILLS.length) % STUDIO_SCOPE_PILLS.length;
    }
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = STUDIO_SCOPE_PILLS.length - 1;
    if (nextIndex === -1) return;
    event.preventDefault();
    setActiveScope(STUDIO_SCOPE_PILLS[nextIndex].id);
    if (scopeRefs.current[nextIndex]) scopeRefs.current[nextIndex].focus();
  };

  const toggleSection = (id) => {
    setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleMediaStatus = (id, status) => {
    setMediaItems((prev) => prev.map((it) => (it.id === id ? { ...it, status } : it)));
    showToast(`Asset ${id} marked ${status}.`);
  };

  const handlePromoteNote = (noteId, targetScope) => {
    setNotes((prev) => prev.map((n) => (n.id === noteId ? { ...n, promoted: true } : n)));
    showToast(`Promoted note to ${targetScope.toUpperCase()} rule scope.`);
  };

  const handleSpawnConfirm = ({ targetSeriesId, cutTitle }) => {
    setSpawnOpen(false);
    showToast(`Spawned "${cutTitle}" inside series "${targetSeriesId}" (media linked in place).`);
  };

  const overrideCount =
    Object.keys(provenance.series.overrides || {}).length +
    Object.keys(provenance.video.overrides || {}).length;

  const activeScopeMeta = STUDIO_SCOPE_PILLS.find((p) => p.id === activeScope) || STUDIO_SCOPE_PILLS[2];

  return (
    <section id="studio" className="py-16 sm:py-24 border-t border-hairline">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="max-w-3xl mb-10 space-y-3">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border border-teal-700/25 bg-teal-600/10 text-teal-800 dark:border-teal-500/30 dark:bg-teal-500/10 dark:text-teal-300 font-mono text-xs">
            <Palette className="w-3.5 h-3.5" />
            Video Creation Studio · v4.0.0 Interactive Preview
          </div>
          <h2 className="text-3xl sm:text-4xl font-display font-bold tracking-tight text-slate-900 dark:text-white">
            Visual Control Room Inside Your Workspace
          </h2>
          <p className="text-slate-700 dark:text-slate-400 text-sm sm:text-base leading-relaxed">
            Explore the sidebar layout shipped with v4.0.0—adaptive to Antigravity light, dark, and high-contrast themes. Switch series and companion cuts, toggle the 3-way <strong className="text-slate-900 dark:text-slate-200">Workspace Base | Series | This Video</strong> scope pill, edit and audit cascaded editing rules inline, and track tagged background jobs.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Interactive Studio Sidebar */}
          <div className="lg:col-span-7 relative glass-panel-elevated rounded-2xl overflow-hidden shadow-panel">
            {/* Top Header Switcher */}
            <div className="px-4 py-3 bg-elevated/80 dark:bg-[#090d14]/95 border-b border-hairline dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <div className="w-6 h-6 rounded-md bg-teal-600/15 border border-teal-700/30 dark:bg-teal-500/20 dark:border-teal-400/40 flex items-center justify-center shrink-0">
                  <span className="w-2 h-2 rounded-full bg-teal-700 dark:bg-teal-400" />
                </div>
                <label htmlFor="studio-video-switcher" className="sr-only">
                  Select active Series and Video
                </label>
                <select
                  id="studio-video-switcher"
                  value={selectedKey}
                  onChange={(e) => setSelectedKey(e.target.value)}
                  className="bg-panel border border-slate-300 hover:border-teal-700/50 text-slate-900 dark:bg-slate-900 dark:border-slate-700/90 dark:hover:border-teal-400/50 rounded-lg px-2.5 py-1.5 text-xs font-mono dark:text-slate-100 min-w-0 flex-1 max-w-[300px]"
                >
                  {SERIES_TREE.flatMap((series) =>
                    series.videos.map((video) => (
                      <option key={`${series.id}::${video.id}`} value={`${series.id}::${video.id}`}>
                        {series.id} / {video.id}
                      </option>
                    ))
                  )}
                </select>
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                {provenance.series.extends && (
                  <span className="px-1.5 py-0.5 rounded bg-violet-600/10 border border-violet-700/25 text-violet-800 dark:bg-violet-500/15 dark:border-violet-500/35 dark:text-violet-300 font-mono text-[10px]">
                    extends:{provenance.series.extends}
                  </span>
                )}
                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-700/30 text-amber-800 dark:bg-amber-500/15 dark:border-amber-500/35 dark:text-amber-300 font-mono text-[10px] tabular-nums">
                  {overrideCount} ovr
                </span>
                {provenance.video.spawnedFrom && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-600/10 border border-sky-700/25 text-sky-800 dark:bg-sky-500/15 dark:border-sky-500/35 dark:text-sky-300 font-mono text-[10px]">
                    cut
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setSpawnOpen(true)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-teal-600/10 hover:bg-teal-600/20 border border-teal-700/30 text-teal-800 dark:bg-teal-500/15 dark:hover:bg-teal-500/25 dark:border-teal-400/40 dark:text-teal-300 font-mono text-[10px] transition-colors"
                >
                  <GitFork className="w-3 h-3" />
                  Spawn Cut
                </button>
              </div>
            </div>

            {/* 4 Primary Studio Tabs */}
            <div role="tablist" aria-label="Studio workspace tabs" className="grid grid-cols-4 border-b border-hairline dark:border-slate-800 bg-elevated/45 dark:bg-[#0b1018]">
              {TABS.map((tab, index) => {
                const Icon = tab.icon;
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    ref={(el) => { tabRefs.current[index] = el; }}
                    id={`studio-tab-${tab.id}`}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    aria-controls={`studio-panel-${tab.id}`}
                    tabIndex={active ? 0 : -1}
                    onClick={() => setActiveTab(tab.id)}
                    onKeyDown={(e) => handleTabKeyDown(e, index)}
                    className={`py-2.5 px-2 text-xs font-medium flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                      active
                        ? 'border-teal-700 text-teal-800 bg-teal-600/10 dark:border-teal-400 dark:text-teal-300 dark:bg-teal-500/5'
                        : 'border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Tab Content Viewport */}
            <div
              id={`studio-panel-${activeTab}`}
              role="tabpanel"
              aria-labelledby={`studio-tab-${activeTab}`}
              className="p-4 space-y-4 max-h-[580px] overflow-y-auto"
            >
              {toast && (
                <div
                  role="status"
                  className="rounded-lg border border-teal-700/35 bg-teal-600/10 text-teal-900 dark:border-teal-500/40 dark:bg-teal-500/10 px-3 py-2 text-xs font-mono dark:text-teal-200 flex items-center gap-2"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                  <span className="truncate">{toast}</span>
                </div>
              )}

              {activeTab === 'brand' && (
                <div className="space-y-4">
                  {/* 3-Way Scope Pill */}
                  <div className="space-y-1.5">
                    <div
                      role="radiogroup"
                      aria-label="Brand override scope"
                      className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-elevated dark:bg-slate-950 border border-hairline dark:border-slate-800"
                    >
                      {STUDIO_SCOPE_PILLS.map((pill, index) => {
                        const selected = activeScope === pill.id;
                        return (
                          <button
                            key={pill.id}
                            ref={(el) => { scopeRefs.current[index] = el; }}
                            type="button"
                            role="radio"
                            aria-checked={selected}
                            tabIndex={selected ? 0 : -1}
                            onClick={() => setActiveScope(pill.id)}
                            onKeyDown={(e) => handleScopeKeyDown(e, index)}
                            className={`px-2 py-1.5 rounded-lg text-[11px] font-medium transition-colors truncate ${
                              selected
                                ? 'bg-panel text-teal-800 border border-teal-700/35 shadow-sm dark:bg-teal-500/20 dark:text-teal-200 dark:border-teal-400/40 dark:shadow-none'
                                : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 border border-transparent'
                            }`}
                          >
                            {pill.label}
                          </button>
                        );
                      })}
                    </div>
                    <div className="text-[10px] font-mono text-slate-600 dark:text-slate-500 truncate px-1">
                      target file: <span className="text-slate-800 dark:text-slate-300">{activeScopeMeta.path.replace('<seriesId>', provenance.series.id).replace('<videoId>', provenance.video.id)}</span>
                    </div>
                  </div>

                  {/* Live Canvas Intersection Preview SVG */}
                  <BrandScopeIntersectionPreview provenance={provenance} scope={activeScope} />

                  {/* 6 Brand Sub-Tabs */}
                  <div
                    role="group"
                    aria-label="Brand configurator sections"
                    className="flex flex-wrap gap-1.5 border-b border-hairline dark:border-slate-800/80 pb-2.5"
                  >
                    {STUDIO_BRAND_SUBTABS.map((sub) => {
                      const active = brandSubTab === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setBrandSubTab(sub.id)}
                          className={`px-2.5 py-1 rounded-md text-[11px] font-mono transition-colors ${
                            active
                              ? 'bg-sky-600/10 text-sky-800 border border-sky-700/30 dark:bg-sky-500/20 dark:text-sky-200 dark:border-sky-400/40'
                              : 'bg-elevated/70 text-slate-700 border border-hairline hover:text-slate-900 dark:bg-slate-900/70 dark:text-slate-400 dark:border-slate-800 dark:hover:text-slate-200'
                          }`}
                        >
                          {sub.label}
                        </button>
                      );
                    })}
                  </div>

                  <BrandSubTabPanel subTab={brandSubTab} scope={activeScope} provenance={provenance} />
                </div>
              )}

              {activeTab === 'timeline' && (
                <div className="space-y-2">
                  {STUDIO_SECTIONS.map((sec) => {
                    const isOpen = Boolean(openSections[sec.id]);
                    return (
                      <div key={sec.id} className="rounded-xl border border-hairline dark:border-slate-800/90 bg-elevated/45 dark:bg-slate-950/60 overflow-hidden">
                        <button
                          type="button"
                          onClick={() => toggleSection(sec.id)}
                          aria-expanded={isOpen}
                          aria-controls={`studio-section-panel-${sec.id}`}
                          className="w-full px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-elevated dark:hover:bg-slate-900/60 transition-colors"
                        >
                          <span className="flex items-center gap-2 text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                            {isOpen ? (
                              <ChevronDown className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400 shrink-0" />
                            ) : (
                              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                            )}
                            <span className="truncate">{sec.title}</span>
                          </span>
                          <span className="flex items-center gap-1 shrink-0">
                            {sec.pills.slice(0, 1).map((p) => (
                              <span
                                key={p.text}
                                className={`px-1.5 py-0.5 rounded border font-mono text-[10px] tabular-nums ${
                                  PILL_TONES[p.tone] || PILL_TONES.mono
                                }`}
                              >
                                {p.text}
                              </span>
                            ))}
                          </span>
                        </button>
                        {isOpen && (
                          <div
                            id={`studio-section-panel-${sec.id}`}
                            className="px-3 pb-3 pt-1 border-t border-hairline dark:border-slate-800/70"
                          >
                            {sec.id === 'media-review' ? (
                              <MediaReviewPanel items={mediaItems} onUpdateStatus={handleMediaStatus} />
                            ) : sec.id === 'latest-video' ? (
                              <LatestVideoPanel provenance={provenance} />
                            ) : (
                              <TimelineSectionBody sectionId={sec.id} provenance={provenance} />
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {activeTab === 'review' && (
                <ReviewNotesTab notes={notes} onPromoteNote={handlePromoteNote} />
              )}

              {activeTab === 'activity' && <ActivityJobsTab jobs={PIPELINE_JOBS} />}
            </div>

            <SpawnCutDialog
              open={spawnOpen}
              sourceProvenance={provenance}
              onClose={() => setSpawnOpen(false)}
              onConfirmSpawn={handleSpawnConfirm}
            />
          </div>

          {/* Right Explanation Column */}
          <div className="lg:col-span-5 space-y-4">
            {STUDIO_HIGHLIGHTS.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.title} className="glass-panel rounded-xl p-4 space-y-1.5">
                  <h3 className="text-sm font-display font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                    <span className="w-7 h-7 rounded-lg bg-teal-600/10 border border-teal-700/25 dark:bg-teal-500/15 dark:border-teal-400/30 flex items-center justify-center shrink-0">
                      <Icon className="w-3.5 h-3.5 text-teal-700 dark:text-teal-300" />
                    </span>
                    {item.title}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-700 dark:text-slate-400 leading-relaxed pl-9">
                    {item.desc}
                  </p>
                </div>
              );
            })}

            <div className="rounded-xl border border-hairline dark:border-slate-800 bg-panel dark:bg-[#090d14] p-4 font-mono text-[11px] space-y-2 shadow-sm dark:shadow-none">
              <div className="text-slate-600 dark:text-slate-400 uppercase tracking-wider text-[10px]">
                Active Resolution Chain
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-slate-800 dark:text-slate-200">
                <span className="px-2 py-0.5 rounded bg-elevated border border-hairline dark:bg-slate-900 dark:border-slate-700">Base</span>
                <span className="text-slate-500">→</span>
                {provenance.parentChain.map((parent) => (
                  <React.Fragment key={parent.id}>
                    <span className="px-2 py-0.5 rounded bg-violet-600/10 border border-violet-700/25 text-violet-800 dark:bg-violet-500/15 dark:border-violet-500/30 dark:text-violet-300">
                      {parent.id}
                    </span>
                    <span className="text-slate-500">→</span>
                  </React.Fragment>
                ))}
                <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-700/30 text-amber-800 dark:bg-amber-500/15 dark:border-amber-500/30 dark:text-amber-300">
                  {provenance.series.id}
                </span>
                <span className="text-slate-500">→</span>
                <span className="px-2 py-0.5 rounded bg-teal-600/10 border border-teal-700/25 text-teal-800 dark:bg-teal-500/15 dark:border-teal-500/30 dark:text-teal-300">
                  {provenance.video.id}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
