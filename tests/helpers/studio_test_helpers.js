import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

export const PKG_VERSION = JSON.parse(
  fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8")
).version;

const STUDIO_DIR = path.join(REPO_ROOT, "sidecars", "studio");
const LIB_DIR = path.join(REPO_ROOT, "lib");

const STATIC_MIME_BY_EXT = {
  ".css": "text/css",
  ".js": "application/javascript",
  ".svg": "image/svg+xml"
};

function discoverStudioFilesToCheck() {
  const libFiles = fs.readdirSync(LIB_DIR, { withFileTypes: true })
    .filter((d) => d.isFile() && /^studio-.*\.js$/.test(d.name))
    .map((d) => d.name)
    .sort()
    .map((name) => ["lib", name]);
  const studioFiles = fs.readdirSync(STUDIO_DIR, { withFileTypes: true })
    .filter((d) => d.isFile() && /\.(?:js|mjs|css|html)$/.test(d.name))
    .map((d) => d.name)
    .sort()
    .map((name) => ["sidecars", "studio", name]);
  return [...libFiles, ...studioFiles];
}

function discoverStudioStaticRoutes() {
  const indexHtml = fs.readFileSync(path.join(STUDIO_DIR, "index.html"), "utf8");
  const routeMap = new Map();
  const addRoute = (rawPath) => {
    const clean = String(rawPath || "").split(/[?#]/)[0];
    if (!clean.startsWith("/")) return;
    const ext = path.extname(clean).toLowerCase();
    const mime = STATIC_MIME_BY_EXT[ext];
    if (mime && !routeMap.has(clean)) routeMap.set(clean, mime);
  };
  for (const m of indexHtml.matchAll(/<script\b[^>]*\bsrc=["'](\/[^"']+)["']/gi)) {
    addRoute(m[1]);
  }
  for (const m of indexHtml.matchAll(/<link\b[^>]*\brel=["'](?:stylesheet|icon)["'][^>]*\bhref=["'](\/[^"']+)["']/gi)) {
    addRoute(m[1]);
  }
  for (const m of indexHtml.matchAll(/<link\b[^>]*\bhref=["'](\/[^"']+)["'][^>]*\brel=["'](?:stylesheet|icon)["']/gi)) {
    addRoute(m[1]);
  }
  for (const d of fs.readdirSync(STUDIO_DIR, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (d.isFile() && (d.name.endsWith(".js") || d.name.endsWith(".css"))) {
      addRoute(`/${d.name}`);
    }
  }
  return Array.from(routeMap.entries());
}

export const MIN_PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
  "hex"
);

export const STUDIO_FILES_TO_CHECK = discoverStudioFilesToCheck();

export const STUDIO_STATIC_ROUTES = discoverStudioStaticRoutes();

export function makeIsolatedEnv(tmpRoot) {
  return {
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json"),
    VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_VOICES_DIR: path.join(tmpRoot, "voices"),
    VCT_AUDIOCPP_DIR: path.join(tmpRoot, "engines", "audio.cpp"),
    VCT_TTS_CACHE_DIR: path.join(tmpRoot, "models", "higgs-audio-v3")
  };
}

export function createStubDoctorReport({ ffmpegOk = true, blenderOk = false } = {}) {
  return {
    platform: process.platform,
    arch: process.arch,
    runtimes: {
      node: { ok: true, version: process.version },
      ffmpeg: ffmpegOk ? { ok: true, output: "ffmpeg version 7.0" } : { ok: false, error: "not found in PATH" },
      ffprobe: ffmpegOk ? { ok: true, output: "ffprobe version 7.0" } : { ok: false, error: "not found in PATH" },
      python: {
        ok: true,
        command: "python",
        output: "Python 3.12.1",
        modules: { faster_whisper: true, whisper: false, librosa: true, yt_dlp: true, cv2: true, PIL: true }
      },
      hyperframes: { ok: true, output: "0.9.0" },
      remotion: { ok: false, error: "not found" },
      browser: { ok: true, path: "/usr/bin/chromium" },
      blender: blenderOk
        ? { ok: true, output: "Blender 4.2", path: "blender" }
        : { ok: false, error: "not found in PATH", path: null }
    },
    capabilities: {},
    recommendations: blenderOk ? [] : ["Install Blender for 3D CGI scenes."]
  };
}

export function makeMinimalPngBuffer() {
  return Buffer.from(MIN_PNG);
}

export function seedStudioStateFixtures({ vp, vctDir, workspace, tmpRoot, store }) {
  for (const sub of ["storyboard_stills", "qa_frames", "qa", "renders"]) {
    fs.mkdirSync(path.join(vp.videoDir, sub), { recursive: true });
  }
  fs.mkdirSync(path.join(vctDir, "beat_sync"), { recursive: true });
  fs.mkdirSync(path.join(workspace, "renders"), { recursive: true });
  fs.writeFileSync(vp.storyboardPath, JSON.stringify({
    updatedAt: "2026-12-05T10:00:00.000Z", totalDurationSec: 8,
    shots: [
      { index: 1, title: "Hook", durationSec: 3, kind: "talking-head", notes: "Tight crop" },
      { index: "[1(a+)+", title: "Metachar", durationSec: 5, kind: "screen-share", notes: "Safe regex" }
    ]
  }), "utf8");
  fs.writeFileSync(path.join(vp.videoDir, "storyboard_stills", "shot_1.png"), MIN_PNG);
  fs.writeFileSync(path.join(vp.videoDir, "storyboard_contact_sheet.png"), MIN_PNG);
  fs.writeFileSync(path.join(vctDir, "beat_sync", "intro_beat_sync.json"),
    JSON.stringify({ inputPath: "intro.wav", bpm: 124, beatCount: 32, onsetCount: 48, durationSec: 15.5, fps: 60 }), "utf8");
  fs.writeFileSync(path.join(vp.qaFramesDir, "qa_frame_1.png"), MIN_PNG);
  fs.writeFileSync(path.join(vp.videoDir, "qa", "summary.json"), JSON.stringify({ passed: true, notes: "Clean mix" }), "utf8");
  fs.writeFileSync(path.join(vp.rendersDir, "main_smoke.mp4"), "mp4-ok", "utf8");
  fs.writeFileSync(path.join(workspace, "renders", "outside_vct.mp4"), "mp4-outside-vct", "utf8");
  const externalRenderPath = path.join(tmpRoot, "external_render.mp4");
  fs.writeFileSync(externalRenderPath, "mp4-external", "utf8");
  const smokeRel = `${vp.relativeVideoDir}/renders/main_smoke.mp4`;
  const missingRel = `${vp.relativeVideoDir}/renders/missing_smoke.mp4`;
  for (const job of [
    { tool: "vct_render", engine: "hyperframes", status: "ok", outputPath: smokeRel, durationMs: 1420, metadata: { isSmokeTest: true, previewSeconds: 7, resolution: "1920x1080", fps: 60 } },
    { tool: "vct_render", engine: "ffmpeg", status: "error", outputPath: missingRel, durationMs: 210, metadata: { isSmokeTest: true, previewSeconds: 2, error: "ffmpeg exited with code 1" } },
    { tool: "vct_render", engine: "ffmpeg", status: "ok", outputPath: "renders/outside_vct.mp4", durationMs: 900, metadata: { isSmokeTest: false } },
    { tool: "vct_render", engine: "ffmpeg", status: "ok", outputPath: externalRenderPath, durationMs: 850, metadata: { isSmokeTest: false } },
    { tool: "vct_qa", engine: "ffmpeg", status: "ok", inputPath: smokeRel, durationMs: 320, metadata: { warnings: [], audioVolume: { meanDb: -16.2, maxDb: -1.4 }, frameCount: 1 } }
  ]) {
    store.recordJob({ sessionId: "s1", worktree: workspace, ...job });
  }
  return { externalRenderPath, smokeRel, missingRel };
}

export function seedMediaSecurityFixtures({ workspace, vctDir, outsideDir, siblingVct }) {
  fs.mkdirSync(path.join(vctDir, "storyboard_stills"), { recursive: true });
  fs.mkdirSync(path.join(vctDir, "renders"), { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.mkdirSync(siblingVct, { recursive: true });
  fs.mkdirSync(path.join(workspace, "renders"), { recursive: true });
  const validPng = path.join(vctDir, "storyboard_stills", "shot_1.png");
  const validWebp = path.join(vctDir, "qa_strip.webp");
  const validMp4 = path.join(vctDir, "renders", "clip.mp4");
  const validWebm = path.join(vctDir, "renders", "clip.webm");
  const validMov = path.join(vctDir, "renders", "clip.mov");
  const validGif = path.join(vctDir, "renders", "anim.gif");
  const outsidePng = path.join(outsideDir, "secret.png");
  const outsideMp4 = path.join(outsideDir, "secret.mp4");
  const siblingPng = path.join(siblingVct, "sneaky.png");
  const siblingMp4 = path.join(siblingVct, "sneaky.mp4");
  const rootRenderMp4 = path.join(workspace, "renders", "final_out.mp4");
  for (const imgPath of [validPng, validWebp, validGif, outsidePng, siblingPng]) fs.writeFileSync(imgPath, MIN_PNG);
  for (const vidPath of [validMp4, validWebm, validMov, rootRenderMp4, outsideMp4, siblingMp4]) fs.writeFileSync(vidPath, "video-bytes", "utf8");
  fs.writeFileSync(path.join(vctDir, "xss.svg"), "<svg></svg>", "utf8");
  return { validPng, validMp4, outsidePng, outsideMp4, siblingPng, siblingMp4, rootRenderMp4 };
}

export function createSidecarTempWorkspace(prefix, workspaceDirName = "workspace") {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    tmpRoot,
    workspace: path.join(tmpRoot, workspaceDirName),
    dbPath: path.join(tmpRoot, "vct.db"),
    env: makeIsolatedEnv(tmpRoot)
  };
}

export function captureEnv(keys) {
  return Object.fromEntries(keys.map((k) => [k, process.env[k]]));
}

export function restoreEnv(savedEnv) {
  for (const [k, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[k];
    else process.env[k] = value;
  }
}

export async function runTeardowns(steps) {
  const errors = [];
  for (const step of steps) {
    try {
      await step();
    } catch (err) {
      errors.push(err);
    }
  }
  if (errors.length === 1) throw errors[0];
  if (errors.length > 1) throw new AggregateError(errors, "One or more teardown steps failed");
}

export function makeDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

export function flushAsync() {
  return new Promise((resolve) => setImmediate(resolve));
}
