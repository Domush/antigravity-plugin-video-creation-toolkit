import path from "node:path";

export const REPO_ROOT = path.resolve(import.meta.dirname, "..", "..");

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
  return Buffer.from(
    "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082",
    "hex"
  );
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
