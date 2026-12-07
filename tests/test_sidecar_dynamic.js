import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { startStudioServer } from "../sidecars/studio/server.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function createStubDoctorReport({ ffmpegOk = true, blenderOk = false } = {}) {
  return {
    platform: process.platform,
    arch: process.arch,
    runtimes: {
      node: { ok: true, version: process.version },
      ffmpeg: ffmpegOk ? { ok: true, output: "ffmpeg version 7.0" } : { ok: false, error: "not found in PATH" },
      ffprobe: ffmpegOk ? { ok: true, output: "ffprobe version 7.0" } : { ok: false, error: "not found in PATH" },
      python: { ok: true, command: "python", output: "Python 3.12.1", modules: { faster_whisper: true, whisper: false, librosa: true, yt_dlp: true, cv2: true, PIL: true } },
      hyperframes: { ok: true, output: "0.9.0" },
      remotion: { ok: false, error: "not found" },
      browser: { ok: true, path: "/usr/bin/chromium" },
      blender: blenderOk ? { ok: true, output: "Blender 4.2", path: "blender" } : { ok: false, error: "not found in PATH", path: null }
    },
    capabilities: {},
    recommendations: []
  };
}

test("startStudioServer - dynamic fallback workspace resolution, workspaceMissing: true, and plugin-root isolation", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sidecar-dynamic-"));
  const pointerFile = path.join(tmpRoot, "active-workspace.json");
  const globalDbPath = path.join(tmpRoot, "global.db");
  const configPath = path.join(tmpRoot, "vct.json");
  const workspaceB = path.join(tmpRoot, "workspace-b");
  const studioDir = path.join(REPO_ROOT, "sidecars", "studio");
  const studioVctDir = path.join(studioDir, ".vct");
  const origCwd = process.cwd();
  let serverHandle = null;

  try {
    fs.mkdirSync(workspaceB, { recursive: true });
    process.chdir(studioDir);
    const isoEnv = {
      VCT_ACTIVE_WORKSPACE_FILE: pointerFile,
      VCT_GLOBAL_DB_PATH: globalDbPath,
      VCT_CONFIG_PATH: configPath
    };

    let doctorCalls = 0;
    serverHandle = await startStudioServer({
      cwd: null,
      port: 0,
      forceStandalone: true,
      env: isoEnv,
      doctorRunner: async () => {
        doctorCalls += 1;
        return createStubDoctorReport({ ffmpegOk: true, blenderOk: false });
      }
    });

    // 1. With cwd inside sidecars/studio and no active workspace, returns waiting state without creating sidecars/studio/.vct/
    const waitingRes = await fetch(`${serverHandle.url}/api/state`);
    assert.equal(waitingRes.status, 200);
    const waitingJson = await waitingRes.json();
    assert.equal(waitingJson.workspaceMissing, true);
    assert.equal(waitingJson.workspace.path, null);
    assert.equal(waitingJson.workspace.hasVctDir, false);
    assert.equal(fs.existsSync(studioVctDir), false);

    // 2. Doctor refresh works in waiting state using VctGlobalStore
    const waitDocRes = await fetch(`${serverHandle.url}/api/doctor/refresh`, { method: "POST", body: "{}" });
    assert.equal(waitDocRes.status, 200);
    const waitDocJson = await waitDocRes.json();
    assert.equal(waitDocJson.workspaceMissing, true);
    assert.equal(waitDocJson.workspace, null);
    assert.equal(waitDocJson.runtimeHealth.items.find((i) => i.id === "ffmpeg")?.ok, true);
    assert.equal(doctorCalls, 1);

    // 3. Media request while no workspace is active returns 400
    const noMediaRes = await fetch(`${serverHandle.url}/api/media?path=${encodeURIComponent("renders/clip.mp4")}`);
    assert.equal(noMediaRes.status, 400);

    // 4. Querying ?workspace=<PLUGIN_ROOT>/sidecars/studio returns waiting state rather than creating .vct/ inside plugin
    const pluginWsRes = await fetch(`${serverHandle.url}/api/state?workspace=${encodeURIComponent(studioDir)}`);
    assert.equal(pluginWsRes.status, 200);
    assert.equal((await pluginWsRes.json()).workspaceMissing, true);
    assert.equal(fs.existsSync(studioVctDir), false);

    // 5. Updating VCT_ACTIVE_WORKSPACE_FILE dynamically switches fallback workspace without restarting server
    fs.writeFileSync(pointerFile, JSON.stringify({ workspaceRoot: workspaceB }), "utf8");
    const activeRes = await fetch(`${serverHandle.url}/api/state`);
    assert.equal(activeRes.status, 200);
    const activeJson = await activeRes.json();
    assert.equal(activeJson.workspaceMissing, false);
    assert.equal(activeJson.workspace.path, path.resolve(workspaceB));
    assert.equal(fs.existsSync(path.join(workspaceB, ".vct", "vct.db")), true);
  } finally {
    process.chdir(origCwd);
    if (serverHandle) await serverHandle.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
