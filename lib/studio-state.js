import fs from "node:fs";
import path from "node:path";
import { loadPackageVersion } from "./cli.js";
import { DEFAULT_CONFIG, readJsonObjectStrict } from "./config.js";
import {
  DOCTOR_CACHE_KEY,
  DOCTOR_CACHE_TTL_MS,
  getEngineInstallHint,
  runDoctor,
  summarizeDoctorReport
} from "./doctor.js";
import {
  ALLOWED_AUDIO_EXTENSIONS,
  ALLOWED_IMAGE_EXTENSIONS,
  ALLOWED_MEDIA_EXTENSIONS,
  ALLOWED_VIDEO_EXTENSIONS,
  MediaSecurityError,
  collectBeatSyncSection,
  collectStoryboardAndQaSection,
  parseByteRangeHeader,
  resolveSafeMediaFile,
  streamSafeMediaResponse
} from "./studio-media.js";
import { collectScriptAndVoiceoverSection } from "./studio-script.js";

export {
  ALLOWED_AUDIO_EXTENSIONS,
  ALLOWED_IMAGE_EXTENSIONS,
  ALLOWED_MEDIA_EXTENSIONS,
  ALLOWED_VIDEO_EXTENSIONS,
  MediaSecurityError,
  parseByteRangeHeader,
  resolveSafeMediaFile,
  streamSafeMediaResponse
};

const PLUGIN_ROOT = path.resolve(import.meta.dirname, "..");

function parseJsonSafe(raw) {
  if (typeof raw !== "string" || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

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

/**
 * Normalize cached or probed doctor telemetry into Studio UI runtime pills.
 */
export function buildRuntimeHealthPayload({
  summary = null,
  fullReport = null,
  platform = process.platform,
  cached = true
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
    recommendations: Array.isArray(fullReport?.recommendations)
      ? fullReport.recommendations
      : missingItems.map((m) => `${m.label}: ${m.installCommand}`)
  };
}

function collectBrandSection(store, workspaceRoot) {
  const diskPath = path.join(workspaceRoot, ".vct", "brand-design-system.json");
  let brandEntry = null;
  let error = null;

  if (fs.existsSync(diskPath)) {
    try {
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
    } catch (err) {
      error = err.message;
    }
  } else {
    brandEntry = store.getBrandSystem(workspaceRoot);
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

function resolveJobOutputFields(workspaceRoot, rawOutputPath) {
  if (typeof rawOutputPath !== "string" || !rawOutputPath.trim()) {
    return {
      outputPath: null,
      outputRelativePath: null,
      outputMediaUrl: null,
      outputIsVideo: false
    };
  }

  const trimmed = rawOutputPath.trim();
  const absOutput = path.isAbsolute(trimmed)
    ? path.resolve(trimmed)
    : path.resolve(workspaceRoot, trimmed);
  const relRaw = path.relative(workspaceRoot, absOutput);
  const isInsideWorkspace =
    Boolean(relRaw) &&
    relRaw !== "." &&
    relRaw !== ".." &&
    !relRaw.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relRaw);
  const outputRelativePath = isInsideWorkspace
    ? relRaw.replace(/\\/g, "/")
    : trimmed.replace(/\\/g, "/");

  let outputMediaUrl = null;
  let outputIsVideo = false;
  try {
    const safe = resolveSafeMediaFile(workspaceRoot, absOutput);
    const vctShadowExists =
      !safe.inVctDir && fs.existsSync(path.join(workspaceRoot, ".vct", safe.relativePath));
    const urlPath = vctShadowExists ? `./${safe.relativePath}` : safe.relativePath;
    outputMediaUrl = `/api/media?path=${encodeURIComponent(urlPath)}`;
    outputIsVideo = Boolean(safe.isVideo);
  } catch {
    outputMediaUrl = null;
    outputIsVideo = false;
  }

  return {
    outputPath: trimmed,
    outputRelativePath,
    outputMediaUrl,
    outputIsVideo
  };
}

function collectJobsSection(store, workspaceRoot) {
  const rows = store.listJobs({ worktree: workspaceRoot, limit: 40 });
  const items = rows.map((row) => {
    const meta = parseJsonSafe(row.metadata_json) || {};
    const isRender = row.tool === "vct_render";
    const isSmokeTest = isRender ? Boolean(meta.isSmokeTest) : false;
    const outputFields = resolveJobOutputFields(workspaceRoot, row.output_path);
    return {
      id: row.id,
      sessionId: row.session_id,
      tool: row.tool,
      engine: row.engine || null,
      status: row.status,
      inputPath: row.input_path || null,
      ...outputFields,
      durationMs: row.duration_ms || 0,
      createdAt: row.created_at,
      modeBadge: isRender ? (isSmokeTest ? "smoke" : "full") : meta.mode || null,
      isSmokeTest,
      previewSeconds: meta.previewSeconds ?? null,
      resolution: meta.resolution ?? null,
      fps: meta.fps ?? null,
      exportJianying: Boolean(meta.exportJianying),
      errorMessage: typeof meta.error === "string" ? meta.error : null
    };
  });

  return {
    total: items.length,
    rendersCount: items.filter((j) => j.tool === "vct_render").length,
    smokeCount: items.filter((j) => j.isSmokeTest).length,
    items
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
  const config = store.getConfig(workspaceRoot);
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
      cached: false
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
  platform = process.platform
} = {}) {
  const runtimeHealth = buildRuntimeHealthPayload({ summary, fullReport, platform, cached });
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
    jobs: { total: 0, rendersCount: 0, smokeCount: 0, items: [] }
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
  const config = store.getConfig(workspaceRoot);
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
        cached: true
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
        cached: false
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
  const jobs = collectJobsSection(store, workspaceRoot);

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
    jobs,
    _fullDoctorReport: nextFullReport
  };
}
