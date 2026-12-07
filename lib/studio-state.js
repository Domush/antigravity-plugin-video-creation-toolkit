import fs from "node:fs";
import path from "node:path";
import { loadPackageVersion } from "./cli.js";
import { DEFAULT_CONFIG, loadConfig, readJsonObjectStrict } from "./config.js";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS, getEngineInstallHint, runDoctor, summarizeDoctorReport } from "./doctor.js";
import {
  ALLOWED_AUDIO_EXTENSIONS, ALLOWED_IMAGE_EXTENSIONS, ALLOWED_MEDIA_EXTENSIONS, ALLOWED_VIDEO_EXTENSIONS,
  MediaSecurityError, collectBeatSyncSection, collectStoryboardAndQaSection, parseByteRangeHeader,
  resolveSafeMediaFile, streamSafeMediaResponse
} from "./studio-media.js";
import { discoverWorkspaceRenders, normalizeStudioJobRow, selectFeaturedVideo } from "./studio-renders.js";
import { collectMediaReviewSection, resolveSafePreviewHtmlFile } from "./studio-review.js";
import { collectScriptAndVoiceoverSection } from "./studio-script.js";

export {
  ALLOWED_AUDIO_EXTENSIONS, ALLOWED_IMAGE_EXTENSIONS, ALLOWED_MEDIA_EXTENSIONS, ALLOWED_VIDEO_EXTENSIONS,
  MediaSecurityError, parseByteRangeHeader, resolveSafeMediaFile, resolveSafePreviewHtmlFile, streamSafeMediaResponse
};

const PLUGIN_ROOT = path.resolve(import.meta.dirname, "..");

function getInstallHintForRuntime(id, platform, fullReport) {
  switch (id) {
    case "ffmpeg":
    case "ffprobe":
      return getEngineInstallHint("ffmpeg", platform, fullReport);
    case "python":
      return platform === "win32"
        ? "winget install Python.Python.3.12"
        : platform === "darwin"
          ? "brew install python"
          : "sudo apt install python3 python3-pip";
    case "whisper":
      return "pip install faster-whisper";
    case "librosa":
      return "pip install librosa numpy";
    case "ytDlp":
      return "pip install yt-dlp";
    case "hyperframes":
      return getEngineInstallHint("hyperframes", platform, fullReport);
    case "remotion":
      return getEngineInstallHint("remotion", platform, fullReport);
    case "browser":
      return "Install Google Chrome, Microsoft Edge, or Playwright Chromium (npx playwright install chromium)";
    case "blender":
      return getEngineInstallHint("blender", platform, fullReport);
    case "higgs_audio":
    case "tts":
      return getEngineInstallHint("tts", platform, fullReport);
    default:
      return "Run vct_doctor to inspect setup requirements.";
  }
}

function mergeUniqueRecommendations(base = [], extra = []) {
  const seen = new Set();
  const merged = [];
  for (const item of [...(Array.isArray(base) ? base : []), ...(Array.isArray(extra) ? extra : [])]) {
    if (typeof item !== "string" || !item.trim()) continue;
    if (!seen.has(item)) {
      seen.add(item);
      merged.push(item);
    }
  }
  return merged;
}

/**
 * Normalize cached or probed doctor telemetry into Studio UI runtime pills.
 */
export function buildRuntimeHealthPayload({
  summary = null,
  fullReport = null,
  platform = process.platform,
  cached = true,
  configWarnings = []
} = {}) {
  const flags = summary?.flags && typeof summary.flags === "object" ? summary.flags : {};
  const rt = fullReport?.runtimes && typeof fullReport.runtimes === "object" ? fullReport.runtimes : {};
  const hasSummary = Boolean(summary && typeof summary === "object");

  const specs = [
    { id: "ffmpeg", label: "FFmpeg", core: true },
    { id: "ffprobe", label: "FFprobe", core: true },
    { id: "python", label: "Python", core: true },
    { id: "whisper", label: "Whisper", core: false },
    { id: "librosa", label: "librosa", core: false },
    { id: "ytDlp", label: "yt-dlp", core: false },
    { id: "hyperframes", label: "HyperFrames", core: false },
    { id: "remotion", label: "Remotion", core: false },
    { id: "browser", label: "Chrome / Browser", core: true },
    { id: "blender", label: "Blender", core: false },
    { id: "higgs_audio", label: "Higgs Audio v3", core: false }
  ];

  const items = specs.map((spec) => {
    const ok = Boolean(flags[spec.id]);
    const rtInfo = spec.id === "higgs_audio" ? rt.tts : rt[spec.id];
    const detail = ok
      ? rtInfo?.output || rtInfo?.version || rtInfo?.path || rtInfo?.command || "Detected"
      : hasSummary
        ? rtInfo?.error || "Not detected"
        : "Not probed yet";
    const severity = !hasSummary ? "muted" : ok ? "ok" : spec.core ? "warn" : "muted";
    return {
      id: spec.id,
      label: spec.label,
      core: spec.core,
      ok,
      severity,
      detail,
      installCommand: ok ? null : getInstallHintForRuntime(spec.id, platform, fullReport)
    };
  });

  const readyCount = items.filter((item) => item.ok).length;
  const missingItems = items.filter((item) => !item.ok);

  return {
    probed: hasSummary,
    cached,
    updatedAt: summary?.updatedAt || null,
    readyCount,
    totalCount: items.length,
    items,
    recommendations: mergeUniqueRecommendations(
      Array.isArray(fullReport?.recommendations)
        ? fullReport.recommendations
        : missingItems.map((m) => `${m.label}: ${m.installCommand}`),
      configWarnings
    )
  };
}

function collectBrandSection(store, workspaceRoot) {
  const diskPath = path.join(workspaceRoot, ".vct", "brand-design-system.json");
  let brandEntry = null;
  let error = null;

  try {
    if (fs.existsSync(diskPath)) {
      const parsed = readJsonObjectStrict(diskPath, "brand design system");
      brandEntry = {
        source: "workspace-file",
        brand: parsed,
        sourceVideos: [],
        updatedAt: fs.statSync(diskPath).mtime.toISOString()
      };
      const dbEntry = store.getBrandSystem(workspaceRoot);
      if (dbEntry?.sourceVideos?.length) {
        brandEntry.sourceVideos = dbEntry.sourceVideos;
      }
    } else {
      brandEntry = store.getBrandSystem(workspaceRoot);
    }
  } catch (err) {
    error = err.message;
  }

  const brand = brandEntry?.brand || null;
  return {
    configured: Boolean(brand),
    error,
    source: brandEntry?.source || null,
    updatedAt: brandEntry?.updatedAt || null,
    sourceVideos: brandEntry?.sourceVideos || [],
    brand: brand
      ? {
          id: brand.id || "custom",
          name: brand.name || "Custom Brand",
          aspectRatio: brand.aspectRatio || "16:9",
          resolution: brand.resolution || "1920x1080",
          fps: brand.fps || 30,
          colors: brand.colors && typeof brand.colors === "object" ? brand.colors : {},
          fonts: brand.fonts && typeof brand.fonts === "object" ? brand.fonts : {},
          captions: brand.captions && typeof brand.captions === "object" ? brand.captions : {},
          pacing: brand.pacing && typeof brand.pacing === "object" ? brand.pacing : {},
          sfx: brand.sfx && typeof brand.sfx === "object" ? brand.sfx : {},
          script: brand.script && typeof brand.script === "object" ? brand.script : {},
          voiceover: brand.voiceover && typeof brand.voiceover === "object" ? brand.voiceover : {}
        }
      : null
  };
}

function collectJobsAndRendersSection(store, workspaceRoot) {
  const recentRows = store.listJobs({ worktree: workspaceRoot, limit: 40 });
  const dbRenderRows = store.listJobs({ worktree: workspaceRoot, tool: "vct_render", limit: 25 });
  const renders = discoverWorkspaceRenders(workspaceRoot, dbRenderRows);
  const renderById = new Map(renders.map((r) => [r.id, r]));

  const recentItems = recentRows.map((row) => {
    const matchedRender = row.tool === "vct_render" ? renderById.get(row.id) : null;
    if (matchedRender) {
      return matchedRender;
    }
    const normalized = normalizeStudioJobRow(workspaceRoot, row);
    const { _canonicalFilePath, ...clean } = normalized;
    return clean;
  });

  const seenIds = new Set(recentItems.map((j) => j.id));
  const extraRenders = renders.filter((r) => !seenIds.has(r.id));
  const items = [...recentItems, ...extraRenders];

  const allRenderIds = new Set(renders.map((r) => r.id));
  const extraRecentRenders = recentItems.filter((j) => j.tool === "vct_render" && !allRenderIds.has(j.id));
  const combinedRenders = [...renders, ...extraRecentRenders];

  return {
    jobs: {
      total: items.length,
      rendersCount: combinedRenders.length,
      smokeCount: combinedRenders.filter((j) => j.isSmokeTest).length,
      items
    },
    renders,
    featuredVideo: selectFeaturedVideo(renders)
  };
}

/**
 * Probe runtimes via doctorRunner and update SQLite runtime_cache.
 */
export async function refreshStudioDoctor({
  store,
  cwd = process.cwd(),
  doctorRunner = runDoctor,
  env = process.env
}) {
  if (!store) {
    throw new TypeError("refreshStudioDoctor requires a VctStore instance");
  }
  const workspaceRoot = path.resolve(cwd);
  const config = store.getConfig(workspaceRoot, { allowMalformedConfig: true });
  const fullReport = await doctorRunner({ config, cwd: workspaceRoot, env });
  const summary = summarizeDoctorReport(fullReport);
  store.setRuntimeCache(DOCTOR_CACHE_KEY, summary, { ttlMs: DOCTOR_CACHE_TTL_MS });

  return {
    summary,
    fullReport,
    runtimeHealth: buildRuntimeHealthPayload({
      summary,
      fullReport,
      platform: fullReport?.platform || process.platform,
      cached: false,
      configWarnings: config?._sources?.warnings || []
    })
  };
}

/**
 * Build an empty Studio payload when no non-plugin project workspace is active yet.
 */
export function collectWaitingStudioState({
  summary = null,
  fullReport = null,
  cached = false,
  platform = process.platform,
  configWarnings = []
} = {}) {
  const runtimeHealth = buildRuntimeHealthPayload({ summary, fullReport, platform, cached, configWarnings });
  return {
    version: loadPackageVersion(PLUGIN_ROOT),
    generatedAt: new Date().toISOString(),
    workspaceMissing: true,
    workspace: { path: null, name: null, activeEngine: DEFAULT_CONFIG.defaultEngine, hasVctDir: false },
    runtimeHealth,
    brandSystem: { configured: false, error: null, source: null, updatedAt: null, sourceVideos: [], brand: null },
    script: {
      exists: false, error: null, source: null, updatedAt: null, title: null,
      targetWpm: null, segmentCount: 0, totalWordCount: 0, totalDurationSec: 0,
      staleCount: 0, warnings: [], beats: [], segments: []
    },
    voiceover: {
      exists: false, error: null, updatedAt: null,
      quantization: DEFAULT_CONFIG.ttsQuantization, backend: DEFAULT_CONFIG.ttsBackend,
      speed: 1.0, targetLufs: -16, sampleRate: null, totalDurationSec: null,
      masterAudioUrl: null, captionsPreview: null,
      cloning: { enabled: false, voiceName: null, referenceAudio: null, referenceText: null },
      segments: []
    },
    learnedRules: { totalCount: 0, projectCount: 0, globalCount: 0, items: [] },
    storyboard: {
      exists: false, error: null, updatedAt: null, totalDurationSec: null,
      shotCount: 0, shots: [], contactSheets: [], stills: []
    },
    beatSync: { count: 0, items: [] },
    qa: { images: [], reports: [], latestJob: null },
    mediaReview: {
      exists: false, error: null, title: null, updatedAt: null,
      totalCount: 0, pendingCount: 0, approvedCount: 0, rejectedCount: 0, items: []
    },
    featuredVideo: null,
    renders: [],
    jobs: { total: 0, rendersCount: 0, smokeCount: 0, items: [] }
  };
}

/**
 * Build read-only unconfigured Studio state without creating `<workspace>/.vct/vct.db`.
 */
export async function collectReadOnlyStudioState({
  globalStore = null,
  cwd = process.cwd(),
  doctorRunner = runDoctor,
  refresh = false,
  probeIfMissing = true,
  cachedFullReport = null,
  env = process.env
} = {}) {
  const workspaceRoot = path.resolve(cwd);
  const config = loadConfig({ cwd: workspaceRoot, env, createGlobalIfMissing: false, allowMalformedConfig: true });
  let summary = globalStore ? globalStore.getRuntimeCache(DOCTOR_CACHE_KEY) : null;
  let nextFullReport = cachedFullReport;
  let cached = Boolean(summary);

  if ((refresh || (!summary && probeIfMissing)) && typeof doctorRunner === "function") {
    nextFullReport = await doctorRunner({ config, cwd: workspaceRoot, env });
    summary = summarizeDoctorReport(nextFullReport);
    if (globalStore) {
      globalStore.setRuntimeCache(DOCTOR_CACHE_KEY, summary, { ttlMs: DOCTOR_CACHE_TTL_MS });
    }
    cached = false;
  }

  const globalRulesRaw = !globalStore
    ? []
    : typeof globalStore.listGlobalRules === "function"
      ? globalStore.listGlobalRules({ limit: 100 })
      : typeof globalStore.listLearnedRules === "function"
        ? globalStore.listLearnedRules({ scope: "global", limit: 100 })
        : (() => {
            throw new TypeError("collectReadOnlyStudioState globalStore must implement listGlobalRules() or listLearnedRules()");
          })();
  const globalRules = globalRulesRaw.map((r) => ({
    id: r.id,
    scope: r.scope,
    category: r.category,
    timestampRef: r.timestamp_ref || null,
    ruleText: r.rule_text,
    createdAt: r.created_at
  }));

  const renders = discoverWorkspaceRenders(workspaceRoot, []);
  const featuredVideo = selectFeaturedVideo(renders);
  const waiting = collectWaitingStudioState({
    summary,
    fullReport: nextFullReport,
    cached,
    platform: nextFullReport?.platform || process.platform,
    configWarnings: config?._sources?.warnings || []
  });

  return {
    ...waiting,
    workspaceMissing: false,
    workspace: {
      path: workspaceRoot,
      name: path.basename(workspaceRoot),
      activeEngine: config.defaultEngine,
      hasVctDir: false
    },
    learnedRules: {
      totalCount: globalRules.length,
      projectCount: 0,
      globalCount: globalRules.length,
      items: globalRules
    },
    featuredVideo,
    renders,
    jobs: {
      total: renders.length,
      rendersCount: renders.length,
      smokeCount: renders.filter((r) => r.isSmokeTest).length,
      items: renders
    },
    _fullDoctorReport: nextFullReport
  };
}

/**
 * Aggregate full Studio sidecar state for a workspace.
 */
export async function collectStudioState({
  store,
  cwd = process.cwd(),
  doctorRunner = runDoctor,
  refresh = false,
  probeIfMissing = true,
  cachedFullReport = null,
  env = process.env
} = {}) {
  if (!store) {
    throw new TypeError("collectStudioState requires a VctStore instance");
  }

  const workspaceRoot = path.resolve(cwd);
  const vctDir = path.join(workspaceRoot, ".vct");
  const config = store.getConfig(workspaceRoot, { allowMalformedConfig: true });
  const project = store.getProject(workspaceRoot);

  let runtimeHealth;
  let nextFullReport = cachedFullReport;
  if (refresh) {
    const probed = await refreshStudioDoctor({ store, cwd: workspaceRoot, doctorRunner, env });
    runtimeHealth = probed.runtimeHealth;
    nextFullReport = probed.fullReport;
  } else {
    const cachedSummary = store.getRuntimeCache(DOCTOR_CACHE_KEY);
    if (cachedSummary) {
      runtimeHealth = buildRuntimeHealthPayload({
        summary: cachedSummary,
        fullReport: cachedFullReport,
        platform: cachedFullReport?.platform || process.platform,
        cached: true,
        configWarnings: config?._sources?.warnings || []
      });
    } else if (probeIfMissing) {
      const probed = await refreshStudioDoctor({ store, cwd: workspaceRoot, doctorRunner, env });
      runtimeHealth = probed.runtimeHealth;
      nextFullReport = probed.fullReport;
    } else {
      runtimeHealth = buildRuntimeHealthPayload({
        summary: null,
        fullReport: null,
        platform: process.platform,
        cached: false,
        configWarnings: config?._sources?.warnings || []
      });
    }
  }

  const brandSystem = collectBrandSection(store, workspaceRoot);
  const rules = store.listLearnedRules({ scope: "all", worktree: workspaceRoot, limit: 100 });
  const normalizedRules = rules.map((r) => ({
    id: r.id,
    scope: r.scope,
    category: r.category,
    timestampRef: r.timestamp_ref || null,
    ruleText: r.rule_text,
    createdAt: r.created_at
  }));

  const beatSync = collectBeatSyncSection(vctDir);
  const { script, voiceover } = collectScriptAndVoiceoverSection({
    store,
    vctDir,
    workspaceRoot,
    brand: brandSystem.brand,
    config
  });
  const { storyboard, qa } = collectStoryboardAndQaSection(vctDir, workspaceRoot, store);
  const mediaReview = collectMediaReviewSection(vctDir, workspaceRoot);
  const { jobs, renders, featuredVideo } = collectJobsAndRendersSection(store, workspaceRoot);

  return {
    version: loadPackageVersion(PLUGIN_ROOT),
    generatedAt: new Date().toISOString(),
    workspaceMissing: false,
    workspace: {
      path: workspaceRoot,
      name: path.basename(workspaceRoot),
      activeEngine: project?.active_engine || config.defaultEngine,
      hasVctDir: fs.existsSync(vctDir)
    },
    runtimeHealth,
    brandSystem,
    script,
    voiceover,
    learnedRules: {
      totalCount: normalizedRules.length,
      projectCount: normalizedRules.filter((r) => r.scope === "project").length,
      globalCount: normalizedRules.filter((r) => r.scope === "global").length,
      items: normalizedRules
    },
    storyboard,
    beatSync,
    qa,
    mediaReview,
    featuredVideo,
    renders,
    jobs,
    _fullDoctorReport: nextFullReport
  };
}
