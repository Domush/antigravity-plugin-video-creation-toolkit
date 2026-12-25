// Domain-agnostic programmatic SDK for external pipelines and CI.
export {
  AUDIENCE_PROFILES,
  buildScriptDocument,
  DEFAULT_AI_CLICHES,
  DEFAULT_TARGET_AUDIENCE,
  TARGET_AUDIENCES,
  detectAudienceJargon,
  lintScriptQuality,
  normalizeTargetAudience,
  scriptToStoryboardShots
} from "./script.js";
export { resolveTimeline, normalizeTimedWords, alignDisplayWords, buildCaptionChunks } from "./timeline-resolver.js";
export {
  readWavInfo,
  buildVoiceoverConcatFilter,
  concatenateVoiceoverSegments,
  buildAudioMasterFilter,
  masterAudioMix,
  parseLoudnormStats,
  applyAudioSpeed
} from "./media-audio.js";
export { applyPronunciationHints, runWhisperAlignment } from "./voiceover-helpers.js";
export {
  buildBrandCompositionVariables,
  buildHyperframesStarterHtml,
  exportHyperframesBrandTemplate,
  renderBrandCssVariables,
  renderCompositionVariablesAttribute
} from "./hyperframes-variables.js";
export { buildRenderPlan, executeRenderPlan } from "./render-adapters.js";
export { runMediaQa } from "./qa-media.js";
export { recommendRoute, checkEngineAvailability } from "./router.js";
export { createTtsDaemon, ttsDaemon } from "./tts-daemon.js";
export { generateTactileSfxPack, TACTILE_SFX_NAMES } from "./sfx-synth.js";
export { listVoiceProfiles, getVoiceProfile, saveVoiceProfile, auditionVoiceProfile } from "./voice-library.js";
export { extractWavWaveform } from "./waveform.js";
export { runPreflight } from "./preflight.js";
export { extractSmartThumbnail } from "./thumbnail.js";
export { VctStore } from "./store.js";
export { saveStoryboardShots } from "./tools-media.js";
export {
  DEFAULT_SERIES_ID,
  DEFAULT_VIDEO_ID,
  LEARNED_RULES_FILENAME,
  LibraryConflictError,
  LibraryNotFoundError,
  LibraryValidationError,
  SERIES_DIR_NAME,
  SERIES_FILENAME,
  VIDEOS_DIR_NAME,
  VIDEO_DIRS,
  VIDEO_FILENAME,
  VIDEO_FILES,
  WORKSPACE_FILENAME,
  WORKSPACE_SCHEMA_VERSION,
  readWorkspacePointerReadOnly,
  resolveActiveVideoPaths,
  resolveSeriesPaths,
  resolveVideoPaths,
  resolveWorkspaceLibraryPaths,
  validateLibrarySlug
} from "./library-paths.js";
export {
  SERIES_STATUSES,
  VIDEO_STATUSES,
  removeOverrideField,
  resolveEffectiveProfile,
  resolveSeriesChain,
  setSparseOverride,
  validateProfileOverrides,
  validateSeriesRecord,
  validateVideoRecord,
  validateWorkspacePointer
} from "./library-schema.js";
export {
  archiveSeries,
  archiveVideo,
  createSeries,
  createVideo,
  ensureLibraryInitialized,
  getSeries,
  getVideo,
  listSeries,
  listVideos,
  moveVideoToSeries,
  resolveEffectiveProfileForTarget,
  selectActiveVideo,
  spawnCutVideo,
  updateSeries,
  updateVideo
} from "./library-ops.js";
export {
  LIBRARY_MIGRATION_META_KEY,
  migrateLegacyWorkspaceToLibrary,
  peekLibraryMigrationNeeded
} from "./library-migration.js";
