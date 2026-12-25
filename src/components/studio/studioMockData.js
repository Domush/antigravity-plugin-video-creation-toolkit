/**
 * Refreshed v3.1.0 Video Creation Studio mock state.
 * Mirrors the real Studio sidecar: Series/Video switcher, 3-way Brand scope pill
 * (Workspace Base | Series | This Video), 6 Brand sub-tabs, Review timestamped notes
 * with Global/Workspace/This Series rule promotion, and Series/Video-tagged Activity jobs.
 */
import { LEARNED_RULES_CASCADE } from '../../data/seriesMock.js';

export {
  LEARNED_RULES_CASCADE,
  SERIES_TREE,
  WORKSPACE_BASE_PROFILE,
  getScopeBadgeState,
  resolveVideoProvenance,
} from '../../data/seriesMock.js';

export const STUDIO_SCOPE_PILLS = Object.freeze([
  { id: 'workspace', label: 'Workspace Base', short: 'Base', path: '.vct/profile.json' },
  { id: 'series', label: 'Series', short: 'Series', path: '.vct/series/<seriesId>/series.json' },
  { id: 'video', label: 'This Video', short: 'Video', path: '.vct/series/<seriesId>/videos/<videoId>/video.json' },
]);

export const STUDIO_BRAND_SUBTABS = Object.freeze([
  { id: 'bundles', label: 'Bundles' },
  { id: 'format', label: 'Format' },
  { id: 'theme', label: 'Theme' },
  { id: 'medium', label: 'Medium & Motion' },
  { id: 'editorial', label: 'Voice & Editorial' },
  { id: 'shots', label: 'Shot Recipes' },
]);

export const RULE_PROMOTION_SCOPES = Object.freeze([
  { id: 'global', label: 'Global', desc: 'Applies across every workspace.' },
  { id: 'workspace', label: 'Workspace', desc: 'Applies to every series in this project.' },
  { id: 'series', label: 'This Series', desc: 'Inherits down to child series and videos.' },
]);

export const DEFAULT_STUDIO_SELECTION = Object.freeze({
  seriesId: 'reviews-shorts',
  videoId: 'rev-ep01-short',
  scope: 'video',
  brandSubTab: 'bundles',
});

export const STUDIO_SECTIONS = Object.freeze([
  {
    id: 'runtime-health',
    title: 'Runtime Health',
    pills: [{ text: '6 / 6 core ready', tone: 'ok' }],
  },
  {
    id: 'brand-system',
    title: 'Brand Configurator (5-Axis)',
    pills: [
      { text: 'reviews-shorts', tone: 'accent' },
      { text: '9:16 · 1080×1920 @ 30fps', tone: 'mono' },
    ],
  },
  {
    id: 'learned-rules',
    title: 'Learned Editing Rules',
    pills: [{ text: `${LEARNED_RULES_CASCADE.length} cascaded`, tone: 'mono' }],
  },
  {
    id: 'script',
    title: 'Script',
    pills: [
      { text: '3 beats · 170 WPM', tone: 'mono' },
      { text: '0 stale', tone: 'ok' },
    ],
  },
  {
    id: 'voiceover',
    title: 'Voiceover',
    pills: [
      { text: '58.0s · -14 LUFS', tone: 'mono' },
      { text: 'Higgs Audio v3 · q8_0', tone: 'accent' },
    ],
  },
  {
    id: 'beat-sync',
    title: 'Beat Sync',
    pills: [{ text: '124.0 BPM', tone: 'mono' }],
  },
  {
    id: 'storyboard',
    title: 'Storyboard',
    pills: [{ text: '4 shots', tone: 'mono' }],
  },
  {
    id: 'qa',
    title: 'QA',
    pills: [
      { text: 'QA: PASS', tone: 'ok' },
      { text: '4 frames', tone: 'mono' },
    ],
  },
  {
    id: 'media-review',
    title: 'Media & Asset Approval',
    pills: [{ text: '1 pending · 2 approved', tone: 'warn' }],
  },
  {
    id: 'latest-video',
    title: 'Latest Rendered Video',
    pills: [
      { text: '58s companion cut', tone: 'ok' },
      { text: 'final.mp4', tone: 'mono' },
    ],
  },
]);

export const RUNTIMES = Object.freeze([
  { name: 'Node 22+', ok: true, detail: 'v22.14.0' },
  { name: 'FFmpeg (libx264/aac/subtitles)', ok: true, detail: '7.1 capability-probed' },
  { name: 'Python (Whisper + librosa + cv2)', ok: true, detail: '3.12.6' },
  { name: 'Higgs Audio v3 (audio.cpp)', ok: true, detail: 'vulkan · q8_0' },
  { name: 'Chrome / Edge (headless capture)', ok: true, detail: 'Chrome 134' },
  { name: 'HyperFrames (400+ blocks)', ok: true, detail: 'bundled 18 fonts' },
  { name: 'Blender CLI (Cycles PBR)', ok: false, hint: 'winget install BlenderFoundation.Blender' },
]);

export const REVIEW_NOTES = Object.freeze([
  {
    id: 'note_01',
    ts: '0:03',
    seriesId: 'reviews-shorts',
    videoId: 'rev-ep01-short',
    category: 'pacing',
    text: 'Bring the verdict score dial in 1.2s earlier so frame 1 hooks mobile scrollers.',
    suggestedScope: 'series',
    promoted: true,
  },
  {
    id: 'note_02',
    ts: '0:24',
    seriesId: 'reviews-shorts',
    videoId: 'rev-ep01-short',
    category: 'captions',
    text: 'Keep tabular numerals aligned when switching from latency ms to LUFS readings.',
    suggestedScope: 'workspace',
    promoted: false,
  },
  {
    id: 'note_03',
    ts: '0:51',
    seriesId: 'reviews-shorts',
    videoId: 'rev-ep01-short',
    category: 'audio',
    text: 'Duck bed music cleanly under the final spoken CTA before fading out.',
    suggestedScope: 'global',
    promoted: false,
  },
]);

export const SCRIPT_BEATS = Object.freeze([
  {
    id: 'seg_01',
    title: 'Hook: Verdict First',
    sec: '0:00–0:09 (9.0s)',
    pauseAfterMs: 220,
    status: 'Cached SHA-256 ✓',
    text: 'Three local voice engines went head-to-head on the exact same script—only one matched studio pacing.',
    cue: 'score-verdict-dial • tabular delta badge',
  },
  {
    id: 'seg_02',
    title: 'Split Comparison',
    sec: '0:09–0:36 (27.0s)',
    pauseAfterMs: 250,
    status: 'Shared Transcript ✓',
    text: 'Reusing our 16:9 review footage, this vertical cut trims dead air and snaps callouts to the beat.',
    cue: 'split-versus • karaoke safe-lower captions',
  },
  {
    id: 'seg_03',
    title: 'Final Score & CTA',
    sec: '0:36–0:58 (22.0s)',
    pauseAfterMs: 300,
    status: 'Synced ✓',
    text: 'Full benchmark charts and raw WAV samples live inside the linked parent review episode.',
    cue: 'word-screen • #38BDF8 sky accent',
  },
]);

export const SHOTS = Object.freeze([
  { id: 'S01', title: 'Verdict Dial Hook', sec: '0:00–0:09', tag: 'score-verdict-dial' },
  { id: 'S02', title: 'Old vs New Audio Split', sec: '0:09–0:24', tag: 'split-versus' },
  { id: 'S03', title: 'Annotated CLI Config', sec: '0:24–0:36', tag: 'annotated-terminal' },
  { id: 'S04', title: 'Headline Verdict CTA', sec: '0:36–0:58', tag: 'word-screen' },
]);

export const QA_FRAMES = Object.freeze([
  { id: 'qa_01', ts: '0:02', note: '9:16 top/bottom safe zones OK' },
  { id: 'qa_02', ts: '0:15', note: 'Split contrast & dial delta OK' },
  { id: 'qa_03', ts: '0:30', note: 'Karaoke caption legibility OK' },
  { id: 'qa_04', ts: '0:54', note: '-14.0 LUFS / -1.1 dBTP PASS' },
]);

export const INITIAL_MEDIA_REVIEW = Object.freeze([
  {
    id: 'cand_verdict_dial',
    label: 'Score Dial Still (rev-ep01-short)',
    kind: 'image',
    status: 'approved',
    relativePath: '.vct/series/reviews-shorts/videos/rev-ep01-short/stills/s01.png',
    notes: 'Aspect-aware 9:16 contact sheet frame with sky #38BDF8 delta badge.',
  },
  {
    id: 'cand_theme_code',
    label: 'Code Editorial FRAME.md Theme',
    kind: 'theme',
    status: 'pending',
    relativePath: '.vct/themes/code-editorial/theme.json',
    notes: 'Font audit mapped Display -> Inter; ready for Update Overviews series.',
  },
  {
    id: 'cand_voice_ref',
    label: 'Host Reference Voice Sample',
    kind: 'audio',
    status: 'approved',
    relativePath: 'audio/host-ref-clean.wav',
    notes: 'Paired referenceAudio + referenceText shared across reviews & reviews-shorts.',
  },
]);

export const PIPELINE_JOBS = Object.freeze([
  {
    id: 'job_84c1',
    tool: 'vct_render',
    seriesId: 'reviews-shorts',
    videoId: 'rev-ep01-short',
    status: 'running',
    progress: 68,
    detail: 'HyperFrames 1080×1920 @ 30fps · frame 1183 / 1740',
    elapsed: '00:42',
  },
  {
    id: 'job_7fa2',
    tool: 'vct_storyboard',
    seriesId: 'updates',
    videoId: 'upd-v310',
    status: 'completed',
    progress: 100,
    detail: '3×2 contact sheet saved · 4 shot recipes verified',
    elapsed: '00:11',
  },
  {
    id: 'job_63e9',
    tool: 'vct_voiceover',
    seriesId: 'reviews',
    videoId: 'rev-ep01',
    status: 'completed',
    progress: 100,
    detail: 'Higgs Audio v3 · 14 segments cached · -16.0 LUFS',
    elapsed: '01:54',
  },
]);

