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
export {
  buildRenderPlan,
  computeRenderTimeoutMs,
  executeRenderPlan,
  removeStaleSceneFiles
} from "./render-adapters.js";
export { runMediaQa } from "./qa-media.js";
export { recommendRoute, checkEngineAvailability, hasComparisonProps } from "./router.js";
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
export { syncLibraryFromDisk } from "./library-sync.js";
export { RESOLUTION_MAX, RESOLUTION_MIN, RESOLUTION_RE } from "./config.js";
export {
  DEFAULT_JARGON_TERMS,
  buildJargonRegex,
  loadDefaultJargonTerms
} from "./script-linter.js";
export {
  DEFAULT_PRESETS_DIR,
  clearPresetCache,
  getBuiltinTheme,
  getBundle,
  getEditorial,
  getFormat,
  getMedium,
  getShot,
  listBuiltinThemes,
  listBundles,
  listEditorials,
  listFormats,
  listMediums,
  listShots,
  resolveBundleProfile
} from "./presets.js";
export {
  collectMediaReviewSection,
  resolveSafePreviewHtmlFile
} from "./studio-review.js";
export {
  buildFfmpegEnv,
  collectFfmpegCandidates,
  ffmpegHasLibx264,
  getLibx264InstallHint,
  isCondaBinaryPath,
  resolveFfmpegWithLibx264,
  resolveFfprobeForFfmpeg
} from "./ffmpeg-resolver.js";
export {
  MIN_VALID_PNG_BYTES,
  PNG_SIGNATURE,
  SVG_HEADER_SCAN_BYTES,
  cacheRemoteMediaAsset,
  computeMediaCacheKey,
  convertAnimatedWebpToStaticPng,
  detectImageMagicExtension,
  inspectImageDimensions,
  isAnimatedWebpBuffer,
  isAnimatedWebpFile,
  isPrivateOrReservedIp,
  normalizeAnimatedWebpEntry,
  parseGifDimensions,
  parseJpegDimensions,
  parsePngDimensions,
  parseSvgDimensions,
  parseWebpDimensions,
  readResponseBodyWithLimit,
  stripXmlProlog,
  validatePngBuffer,
  validateRemoteUrl
} from "./media-safety.js";
export { NON_GPU_DIAGNOSTIC_CODES, isGpuRenderError } from "./gpu-error-classifier.js";
export { NAMED_HTML_ENTITIES, decodeHtmlEntities } from "./html-entities.js";
export {
  assertPathInsideDir,
  assertRegularNonSymlinkFile,
  assertSafeSlug,
  lstatIfExists,
  normalizePathForCompare,
  readJsonFile,
  resolveSafeChildPath,
  writeFileAtomic,
  writeJsonAtomic
} from "./fs-safe.js";
export {
  attachPronunciationHintsToScript,
  buildPronunciationHints,
  loadPronunciationDictionary,
  mergePronunciationHints
} from "./pronunciation-hints.js";
export {
  buildProjectedCaptionGroups,
  levenshteinDistance,
  normalizeAlignToken,
  projectCanonicalTokens,
  repairSegmentTimingCoverage,
  reprojectCanonicalCaptions,
  resolveCanonicalDisplayText,
  verifyCanonicalCaptionParity,
  verifySegmentTimingCoverage
} from "./caption-projection.js";
export {
  buildCaptionCuesFromWords,
  buildSrtFromWords,
  buildWhisperInitialPrompt,
  formatSrtTimestamp,
  realignVoiceoverCaptions,
  reconcileWhisperWordsWithSegments
} from "./caption-realign.js";
export {
  buildAssFromWordsOrSrt,
  formatAssTimestamp,
  patchVideoCaptionsAndAudio
} from "./caption-patch.js";
export {
  checkWpmDrift,
  extractDurationSec,
  hasSpokenPathOrUrl,
  runEditorialGate
} from "./editorial-gate.js";
export {
  DEFAULT_END_USER_BANNED_JARGON,
  DEFAULT_MIN_CAPTION_PARITY,
  assertProductionGate,
  isNonTechnicalAudience,
  runProductionGate,
  runVideoDirProductionGate
} from "./production-gate.js";
export {
  bundleFonts,
  copyOfflineAssetFiles,
  stageVendorAssets,
  verifyBundledAssetsManifest
} from "./asset-bundler.js";
export {
  buildDecoupledCoverLayout,
  normalizeCoverHoldSec,
  renderCoverOverlayMount
} from "./hyperframes-cover.js";
export {
  DEFAULT_NEAR_DUPLICATE_THRESHOLD,
  auditLearnedRules,
  planRuleDedup
} from "./rules-audit.js";
export {
  BRANDING_KEYS,
  FORBIDDEN_PHRASE_SCOPES,
  FORBIDDEN_PHRASE_SEVERITIES,
  PUBLISHING_KEYS,
  PUBLISHING_PRIVACIES,
  validateBrandingSection,
  validateForbiddenPhrases,
  validatePublishingSection,
  validateStructuredScriptRules
} from "./profile-extensions.js";
export {
  DEFAULT_TTS_PROVIDER_ID,
  createHiggsAudioProvider,
  createTtsProviderRegistry,
  getTtsProvider,
  listTtsProviders,
  registerTtsProvider
} from "./tts-providers.js";
export {
  DEFAULT_OAUTH_TIMEOUT_SEC,
  DEFAULT_YOUTUBE_OAUTH_SCOPES,
  YOUTUBE_OAUTH_AUTH_URL,
  YOUTUBE_OAUTH_TOKEN_URL,
  buildAuthUrl,
  createPkcePair,
  exchangeAuthCode,
  mintYoutubeRefreshToken,
  openBrowserSafe,
  refreshYoutubeAccessToken,
  renderOAuthCallbackHtml,
  safeStateEqual,
  sanitizeApiErrorText
} from "./youtube-oauth.js";
export {
  DEFAULT_PROCESSING_POLL_INTERVAL_MS,
  DEFAULT_PROCESSING_TIMEOUT_MS,
  DEFAULT_UPLOAD_CHUNK_BYTES,
  MAX_THUMBNAIL_BYTES,
  MAX_VIDEOS_PER_BATCH,
  YOUTUBE_PLAYLISTS_API_URL,
  YOUTUBE_PLAYLIST_ITEMS_API_URL,
  YOUTUBE_THUMBNAIL_UPLOAD_URL,
  YOUTUBE_UPLOAD_VIDEOS_URL,
  YOUTUBE_VIDEOS_API_URL,
  deriveYoutubeChapters,
  draftYoutubeMetadata,
  fetchLiveVideoStatuses,
  publishVideoToYoutube,
  validateThumbnailFile,
  waitForVideoProcessing
} from "./youtube-publish.js";
export {
  handlePublishDraftAction,
  handleRulesAuditAction
} from "./studio-publish-actions.js";
export {
  computeHumanPauseMs,
  splitNarrationIntoChunks,
  synthesizeWithAutoChunking
} from "./tts-chunker.js";
export {
  DEFAULT_PROPER_NOUNS,
  normalizeTtsText
} from "./tts-text-normalizer.js";
export {
  detectHostWhisperCapabilities,
  resolveEffectiveWhisperModel,
  selectBestWhisperModel
} from "./whisper-model-selector.js";
export {
  WHISPER_CPP_DTW_PRESETS,
  WHISPER_CPP_HF_BASE,
  WHISPER_CPP_MODEL_FILES,
  WHISPER_CPP_RELEASE_BASE,
  WHISPER_CPP_VERSION,
  ensureWhisperCppModel,
  findWhisperCppBinary,
  findWhisperCppModel,
  installWhisperCppVulkan,
  parseWhisperCppBackendFromLogs,
  parseWhisperCppJsonOutput,
  probeWhisperCppInstallation,
  resolveWhisperCppDtwPreset,
  resolveWhisperCppEngineDir,
  resolveWhisperCppModelsDir,
  runWhisperCppPerSegment,
  runWhisperCppTranscribe,
  selectWhisperCppReleaseAsset
} from "./whisper-cpp.js";
export {
  execBinaryWithProgress,
  resolveHyperframesCli,
  resolveNodeScriptBinary
} from "./cli.js";
