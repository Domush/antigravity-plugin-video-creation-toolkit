/**
 * Realistic v3.1.0 Multi-Video & Series Library model for interactive provenance demos.
 * Demonstrates Workspace Base -> Parent Series -> Series -> This Video inheritance,
 * companion cuts (Spawn Cut without duplicating media), and the 4-tier rule cascade.
 */

export const WORKSPACE_BASE_PROFILE = Object.freeze({
  id: 'workspace-base',
  label: 'Workspace Base',
  path: '.vct/profile.json',
  axes: {
    format: {
      id: 'youtube-16x9',
      aspectRatio: '16:9',
      resolution: '1920x1080',
      fps: 30,
      targetLufs: -16,
    },
    theme: {
      id: 'neutral-dark',
      background: '#101318',
      surface: '#1A1F28',
      accent: '#2DD4BF',
      headingFont: 'Outfit',
      bodyFont: 'Inter',
      monoFont: 'JetBrains Mono',
      captionStyle: 'clean',
    },
    medium: {
      id: 'editorial-dark-ui',
      engine: 'hyperframes',
      runtime: 'gsap-dom',
    },
    editorial: {
      id: 'educator-clear',
      targetWpm: 150,
      tone: 'clear',
      targetAudience: 'end-users',
      hookStyle: 'direct-promise',
    },
  },
});

export const SERIES_TREE = Object.freeze([
  {
    id: 'reviews',
    name: 'Tech Reviews',
    extends: null,
    description: 'Deep-dive 16:9 hardware and developer-tool reviews with crisp telemetry visuals and candid verdicts.',
    path: '.vct/series/reviews/series.json',
    overrides: {
      theme: { accent: '#38BDF8', captionStyle: 'bold-highlight' },
      editorial: { id: 'dev-changelog', targetWpm: 165, tone: 'candid-engineer', targetAudience: 'technical', hookStyle: 'concrete-problem' },
    },
    videos: [
      {
        id: 'rev-ep01',
        title: 'EP01 · Antigravity Local Voiceover Shootout',
        status: 'ready',
        durationSec: 492,
        spawnedFrom: null,
        sharedMedia: false,
        path: '.vct/series/reviews/videos/rev-ep01/video.json',
        overrides: {
          medium: { id: 'dev-editorial-telemetry', engine: 'hyperframes', runtime: 'gsap-dom' },
        },
        shots: ['annotated-terminal', 'score-verdict-dial', 'split-versus', 'kinetic-chart'],
      },
    ],
  },
  {
    id: 'reviews-shorts',
    name: 'Reviews Shorts',
    extends: 'reviews',
    description: 'Vertical 9:16 companion cuts spawned from Tech Reviews without duplicating source footage or transcripts.',
    path: '.vct/series/reviews-shorts/series.json',
    overrides: {
      format: { id: 'shorts-9x16', aspectRatio: '9:16', resolution: '1080x1920', fps: 30, targetLufs: -14 },
      medium: { id: 'dev-editorial-telemetry', engine: 'hyperframes', runtime: 'gsap-dom' },
      theme: { captionStyle: 'karaoke' },
    },
    videos: [
      {
        id: 'rev-ep01-short',
        title: 'EP01 Short · 58s Verdict Cut',
        status: 'rendering',
        durationSec: 58,
        spawnedFrom: 'reviews/rev-ep01',
        sharedMedia: true,
        path: '.vct/series/reviews-shorts/videos/rev-ep01-short/video.json',
        overrides: {
          editorial: { targetWpm: 170, hookStyle: 'concrete-problem' },
        },
        shots: ['score-verdict-dial', 'word-screen', 'split-versus'],
      },
    ],
  },
  {
    id: 'updates',
    name: 'Update Overviews',
    extends: null,
    description: 'Release changelog explainers showcasing code diffs, new workflows, and architecture diagrams.',
    path: '.vct/series/updates/series.json',
    overrides: {
      theme: { accent: '#F59E0B', headingFont: 'Outfit' },
      medium: { id: 'code-morph-cinema', engine: 'hyperframes', runtime: 'shiki' },
      editorial: { id: 'product-pitch', targetWpm: 160, tone: 'confident', targetAudience: 'technical', hookStyle: 'pain-point-contrast' },
    },
    videos: [
      {
        id: 'upd-v310',
        title: 'v3.1.0 Multi-Video & Series Walkthrough',
        status: 'storyboard',
        durationSec: 215,
        spawnedFrom: null,
        sharedMedia: false,
        path: '.vct/series/updates/videos/upd-v310/video.json',
        overrides: {
          theme: { captionStyle: 'boxed' },
        },
        shots: ['changelog-diff', 'browser-tour', 'annotated-terminal', 'lower-third'],
      },
    ],
  },
]);

export const LEARNED_RULES_CASCADE = Object.freeze([
  {
    id: 'rule_g1',
    scope: 'global',
    scopeLabel: 'Global',
    seriesId: null,
    date: '2026-12-14',
    timestamp: null,
    category: 'audio',
    rule: 'Normalize short-form cuts to -14 LUFS and long-form uploads to -16 LUFS with true-peak ceiling at -1 dBTP.',
  },
  {
    id: 'rule_w1',
    scope: 'workspace',
    scopeLabel: 'Workspace',
    seriesId: null,
    date: '2026-12-23',
    timestamp: '0:23',
    category: 'captions',
    rule: 'Keep kinetic captions inside the lower safe zone with tabular numerals on every benchmark readout.',
  },
  {
    id: 'rule_p1',
    scope: 'series',
    scopeLabel: 'Series: reviews',
    seriesId: 'reviews',
    date: '2026-12-25',
    timestamp: '1:12',
    category: 'visual',
    rule: 'Display delta badges next to radial score dials during final verdict beats.',
  },
  {
    id: 'rule_s1',
    scope: 'series',
    scopeLabel: 'Series: reviews-shorts',
    seriesId: 'reviews-shorts',
    date: '2026-12-25',
    timestamp: '0:03',
    category: 'pacing',
    rule: 'Open vertical companion cuts with the headline verdict frame inside the first 2.5 seconds.',
  },
]);

function getSeriesById(seriesId) {
  return SERIES_TREE.find((s) => s.id === seriesId) || null;
}

/**
 * Resolve leaf-level provenance for every field across
 * Workspace Base -> Parent Series chain -> Series -> This Video.
 */
export function resolveVideoProvenance(seriesId, videoId) {
  const series = getSeriesById(seriesId) || SERIES_TREE[0];
  const parentChain = [];
  let cursor = series.extends ? getSeriesById(series.extends) : null;
  const seen = new Set([series.id]);
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    parentChain.unshift(cursor);
    cursor = cursor.extends ? getSeriesById(cursor.extends) : null;
  }

  const video = series.videos.find((v) => v.id === videoId) || series.videos[0];
  const layers = [
    { source: 'workspace', label: 'Workspace Base', overrides: WORKSPACE_BASE_PROFILE.axes },
    ...parentChain.map((p) => ({
      source: 'parent-series',
      label: `Parent: ${p.name}`,
      seriesId: p.id,
      overrides: p.overrides || {},
    })),
    { source: 'series', label: `Series: ${series.name}`, seriesId: series.id, overrides: series.overrides || {} },
    { source: 'video', label: `This Video: ${video.id}`, videoId: video.id, overrides: video.overrides || {} },
  ];

  const resolved = {};
  const provenance = {};

  for (const axisName of Object.keys(WORKSPACE_BASE_PROFILE.axes)) {
    resolved[axisName] = {};
    provenance[axisName] = {};
    for (const layer of layers) {
      const axisPatch = layer.overrides?.[axisName];
      if (!axisPatch) continue;
      for (const [field, value] of Object.entries(axisPatch)) {
        resolved[axisName][field] = value;
        provenance[axisName][field] = {
          value,
          source: layer.source,
          label: layer.label,
          state: layer.source === 'workspace' ? 'inherited' : 'overridden',
        };
      }
    }
  }

  const activeSeriesIds = new Set([...parentChain.map((p) => p.id), series.id]);
  const rules = LEARNED_RULES_CASCADE.filter(
    (r) => r.scope === 'global' || r.scope === 'workspace' || activeSeriesIds.has(r.seriesId)
  );

  return {
    series,
    parentChain,
    video,
    resolved,
    provenance,
    rules,
  };
}

/**
 * Filter provenance fields relative to a selected Studio 3-way scope pill.
 */
export function getScopeBadgeState(fieldProvenance, activeScope) {
  if (!fieldProvenance) {
    return { status: 'inherited', label: 'Inherited' };
  }
  if (activeScope === 'workspace') {
    return { status: 'base', label: 'Base Default' };
  }
  if (activeScope === 'series') {
    if (fieldProvenance.source === 'series') return { status: 'overridden', label: 'Overridden' };
    if (fieldProvenance.source === 'video') return { status: 'video-override', label: 'Video Override' };
    return { status: 'inherited', label: 'Inherited' };
  }
  if (fieldProvenance.source === 'video') return { status: 'overridden', label: 'Overridden' };
  return { status: 'inherited', label: 'Inherited' };
}
