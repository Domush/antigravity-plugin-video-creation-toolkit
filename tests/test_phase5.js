import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { probeTtsAssets, runDoctor, summarizeDoctorReport } from "../lib/doctor.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";
import { collectScriptAndVoiceoverSection } from "../lib/studio-script.js";
import { ALLOWED_AUDIO_EXTENSIONS, collectStudioState, resolveSafeMediaFile } from "../lib/studio-state.js";
import { startStudioServer } from "../sidecars/studio/server.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function createMockDoc() {
  const doc = { body: null, createElement(tag) { return makeNode(tag, doc); }, getElementById(id) { return doc.body?.find((n) => n.id === id) || null; } };
  function makeNode(tag, owner) {
    const attrs = new Map();
    const classes = new Set();
    const node = {
      tagName: tag.toUpperCase(),
      ownerDocument: owner,
      children: [],
      parentNode: null,
      style: {},
      src: "",
      _text: "",
      playCount: 0,
      pauseCount: 0,
      loadCount: 0,
      classList: {
        add: (...t) => t.forEach((x) => x && classes.add(x)),
        remove: (...t) => t.forEach((x) => classes.delete(x)),
        contains: (x) => classes.has(x),
        toggle: (x, f) => { const next = f === undefined ? !classes.has(x) : Boolean(f); next ? classes.add(x) : classes.delete(x); return next; }
      },
      get id() { return attrs.get("id") || ""; },
      set id(v) { v ? attrs.set("id", String(v)) : attrs.delete("id"); },
      get className() { return Array.from(classes).join(" "); },
      set className(v) { classes.clear(); String(v || "").split(/\s+/).filter(Boolean).forEach((c) => classes.add(c)); },
      get textContent() { return node.children.length ? node.children.map((c) => c.textContent).join("") : node._text; },
      set textContent(v) { node.children = []; node._text = v == null ? "" : String(v); },
      setAttribute(k, v) { attrs.set(k, String(v)); if (k === "class") node.className = String(v); if (k === "src") node.src = String(v); },
      getAttribute(k) { return k === "class" ? node.className || null : k === "src" ? node.src || attrs.get("src") || null : attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); if (k === "src") node.src = ""; },
      append(...items) {
        for (const c of items) {
          if (!c) continue;
          if (c.parentNode) c.parentNode.removeChild(c);
          c.parentNode = node;
          node.children.push(c);
        }
      },
      removeChild(c) { const idx = node.children.indexOf(c); if (idx >= 0) { node.children.splice(idx, 1); c.parentNode = null; } return c; },
      remove() { node.parentNode?.removeChild(node); },
      addEventListener() {},
      removeEventListener() {},
      replaceChildren(...items) { node.children.forEach((c) => { c.parentNode = null; }); node.children = []; node._text = ""; node.append(...items); },
      pause() { node.pauseCount += 1; },
      load() { node.loadCount += 1; },
      find(pred) { for (const c of node.children) { if (pred(c)) return c; const deep = c.find(pred); if (deep) return deep; } return null; },
      findAll(pred, out = []) { for (const c of node.children) { if (pred(c)) out.push(c); c.findAll(pred, out); } return out; }
    };
    return node;
  }
  doc.body = makeNode("body", doc);
  for (const [tag, id] of [
    ["span", "pacing-summary"],
    ["div", "pacing-bar"],
    ["span", "script-summary-pill"],
    ["span", "voiceover-summary-pill"],
    ["span", "voiceover-model-pill"],
    ["div", "voiceover-brand-specs"],
    ["span", "script-stale-pill"],
    ["div", "script-brand-instructions"],
    ["div", "voiceover-master-box"],
    ["div", "timeline-scene-list"]
  ]) {
    const el = doc.createElement(tag);
    el.id = id;
    doc.body.append(el);
  }
  return doc;
}

test("runDoctor & summarizeDoctorReport - probes Higgs Audio v3 (audio.cpp), GGUF cache, serverUrl, and flags", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-p5-doc-"));
  try {
    const emptyBinDir = path.join(tmpRoot, "missing-audiocpp");
    const emptyCache = path.join(tmpRoot, "missing-cache");
    const unprovisioned = await runDoctor({
      config: { ttsBinDir: emptyBinDir, ttsCacheDir: emptyCache },
      env: {},
      cwd: tmpRoot,
      pluginRoot: tmpRoot,
      ttsHardwareDetector: async () => ({
        platform: process.platform, arch: process.arch, ramBytes: 16 * 1024 ** 3, ramGb: 16,
        gpuVramBytes: 0, gpuVramGb: 0, gpuNames: [], vulkanAvailable: false, metalAvailable: false, cliDevices: null
      }),
      probeRunner: async (cmd, args) => {
        if (cmd === "ffmpeg" || cmd === "ffprobe") return { ok: true, command: cmd, output: "7.1" };
        if (cmd === "python" || cmd === "python3") {
          if (args[0] === "--version") return { ok: true, command: cmd, output: "Python 3.12" };
          return {
            ok: true,
            command: cmd,
            stdout: JSON.stringify({
              faster_whisper: true, whisper: false, librosa: true, yt_dlp: true, cv2: true, PIL: true
            })
          };
        }
        return { ok: false, command: cmd, error: "not found" };
      }
    });

    assert.equal(unprovisioned.runtimes.tts.ready, false);
    assert.equal(unprovisioned.runtimes.tts.binariesFound, false);
    assert.equal(unprovisioned.runtimes.tts.modelsFound, false);
    assert.equal(unprovisioned.capabilities.voiceover, false);
    assert.ok(unprovisioned.recommendations.some((r) => r.includes("Higgs Audio v3") && r.includes("vct_voiceover")));
    const unprovSummary = summarizeDoctorReport(unprovisioned);
    assert.equal(unprovSummary.flags.tts, false);
    assert.equal(unprovSummary.flags.higgs_audio, false);
    assert.ok(unprovSummary.missing.includes("higgs_audio"));

    // Provision audio.cpp v0.9.7 CPU binaries + Higgs Audio v3 q8_0 GGUF
    const binDir = path.join(tmpRoot, "audio.cpp");
    const cpuInstallDir = path.join(binDir, "v0.9.7", `${process.platform}-cpu`);
    const cacheDir = path.join(tmpRoot, "higgs-cache");
    const serverName = process.platform === "win32" ? "audiocpp_server.exe" : "audiocpp_server";
    const cliName = process.platform === "win32" ? "audiocpp_cli.exe" : "audiocpp_cli";
    fs.mkdirSync(cpuInstallDir, { recursive: true });
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(path.join(cpuInstallDir, serverName), "bin", "utf8");
    fs.writeFileSync(path.join(cpuInstallDir, cliName), "bin", "utf8");
    fs.writeFileSync(path.join(cacheDir, "higgs-audio-v3-tts-4b-q8_0.gguf"), "gguf-weights", "utf8");

    const assets = probeTtsAssets({ ttsBinDir: binDir, ttsCacheDir: cacheDir }, {});
    assert.equal(assets.binariesFound, true);
    assert.equal(assets.installedBackend, "cpu");
    assert.deepEqual(assets.installedBackends, ["cpu"]);
    assert.deepEqual(assets.installedQuantizations, ["q8_0"]);
    assert.equal(assets.modelsFound, true);

    const ttsReport = await runDoctor({
      config: { ttsBinDir: binDir, ttsCacheDir: cacheDir },
      env: {},
      cwd: tmpRoot,
      pluginRoot: tmpRoot,
      ttsHardwareDetector: async () => ({
        platform: process.platform, arch: process.arch, ramBytes: 16 * 1024 ** 3, ramGb: 16,
        gpuVramBytes: 0, gpuVramGb: 0, gpuNames: [], vulkanAvailable: false, metalAvailable: false, cliDevices: null
      }),
      probeRunner: async (cmd, args) => {
        if (cmd === "ffmpeg" || cmd === "ffprobe") return { ok: true, command: cmd, output: "7.1" };
        if (cmd === "python" || cmd === "python3") {
          if (args[0] === "--version") return { ok: true, command: cmd, output: "Python 3.12" };
          return {
            ok: true,
            command: cmd,
            stdout: JSON.stringify({
              faster_whisper: true, whisper: false, librosa: true, yt_dlp: true, cv2: true, PIL: true
            })
          };
        }
        return { ok: false, command: cmd, error: "not found" };
      }
    });
    assert.equal(ttsReport.runtimes.tts.binariesFound, true);
    assert.equal(ttsReport.runtimes.tts.modelsFound, true);
    assert.equal(ttsReport.runtimes.tts.ready, true);
    assert.equal(ttsReport.capabilities.voiceover, true);
    const ttsSummary = summarizeDoctorReport(ttsReport);
    assert.equal(ttsSummary.flags.tts, true);
    assert.equal(ttsSummary.flags.higgs_audio, true);
    assert.ok(ttsSummary.available.includes("higgs_audio"));

    // External serverUrl fallback
    const extReport = await runDoctor({
      config: { ttsBinDir: emptyBinDir, ttsCacheDir: emptyCache, ttsServerUrl: "http://127.0.0.1:8123/" },
      env: {},
      cwd: tmpRoot,
      pluginRoot: tmpRoot,
      ttsHardwareDetector: async () => null,
      probeRunner: async (cmd) => (cmd === "ffmpeg" || cmd === "ffprobe" ? { ok: true, command: cmd, output: "7.1" } : { ok: false, command: cmd, error: "not found" })
    });
    assert.equal(extReport.runtimes.tts.ready, true);
    assert.equal(extReport.runtimes.tts.serverUrl, "http://127.0.0.1:8123");
    assert.equal(extReport.capabilities.voiceover, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Studio media audio streaming, collectStudioState script/voiceover, and script-view.js UI", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-p5-studio-"));
  const workspace = path.join(tmpRoot, "workspace");
  const vctDir = path.join(workspace, ".vct");
  let store = null;
  let server = null;

  try {
    fs.mkdirSync(path.join(vctDir, "voiceover", "segments"), { recursive: true });
    fs.writeFileSync(path.join(vctDir, "voiceover", "voiceover.wav"), "RIFF0000WAVEfmt ", "utf8");
    fs.writeFileSync(path.join(vctDir, "voiceover", "segments", "seg_01.wav"), "RIFF1111WAVEfmt ", "utf8");
    fs.writeFileSync(path.join(vctDir, "voiceover", "sample.mp3"), "mp3data", "utf8");
    fs.writeFileSync(path.join(vctDir, "voiceover", "sample.m4a"), "m4adata", "utf8");
    fs.writeFileSync(path.join(vctDir, "voiceover", "captions.srt"), "1\n00:00:00,000 --> 00:00:02,000\nWelcome back.\n", "utf8");
    fs.writeFileSync(path.join(workspace, "ref.wav"), "RIFFref", "utf8");

    assert.equal(ALLOWED_AUDIO_EXTENSIONS.get(".wav"), "audio/wav");
    assert.equal(ALLOWED_AUDIO_EXTENSIONS.get(".mp3"), "audio/mpeg");
    assert.equal(ALLOWED_AUDIO_EXTENSIONS.get(".m4a"), "audio/mp4");

    const resolvedWav = resolveSafeMediaFile(workspace, "voiceover/voiceover.wav");
    assert.equal(resolvedWav.contentType, "audio/wav");
    assert.equal(resolvedWav.isAudio, true);
    assert.equal(resolvedWav.isVideo, false);

    const env = {
      VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
      VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
      VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json")
    };
    store = new VctStore({ cwd: workspace, dbPath: path.join(tmpRoot, "vct.db"), globalDbPath: env.VCT_GLOBAL_DB_PATH, env });
    const creatorProfile = resolveBundleProfile("creator", {
      name: "Creator",
      format: { aspectRatio: "16:9", resolution: "1920x1080", fps: 30, targetLufs: -16 },
      theme: {
        colors: { primary: "#6366f1" },
        fonts: { heading: "Inter", body: "Inter" },
        captions: { position: "bottom-center" }
      },
      editorial: {
        pacing: { maxShotSeconds: 6 },
        sfx: { transitionDb: -16 },
        script: {
          tone: "conversational",
          style: "storytelling",
          detailLevel: "balanced",
          targetWpm: 155,
          hookStyle: "contrarian-claim",
          instructions: "Keep it tight",
          forbiddenPhrases: ["in today's video"]
        },
        voiceover: {
          quantization: "q8_0",
          backend: "vulkan",
          voiceName: "phillip",
          referenceAudio: "ref.wav",
          referenceText: "Sample reference",
          speed: 1.05
        }
      }
    });
    store.saveProfile(workspace, creatorProfile, { writeFiles: true });
    const loadedProfile = store.loadProfile(workspace);
    assert.equal(loadedProfile.schemaVersion, 2);
    assert.equal(loadedProfile.profile.editorial.script.tone, "conversational");

    fs.writeFileSync(path.join(vctDir, "script.json"), JSON.stringify({
      version: 1,
      title: "Launch Walkthrough",
      targetWpm: 155,
      totalWordCount: 12,
      totalDurationSec: 5.5,
      updatedAt: "2026-12-06T10:00:00.000Z",
      segments: [
        { index: 1, id: "seg_01", title: "Hook", text: "Welcome back to the launch.", visualCue: "Hero UI zoom", shotKind: "screen-share", wordCount: 5, estimatedDurationSec: 2.0, stale: false },
        { index: 2, id: "seg_02", title: "Body", text: "Here is how it works.", visualCue: "Architecture diagram", shotKind: "motion", wordCount: 5, estimatedDurationSec: 3.5, stale: true }
      ]
    }), "utf8");

    fs.writeFileSync(path.join(vctDir, "voiceover", "manifest.json"), JSON.stringify({
      version: 1,
      updatedAt: "2026-12-06T10:01:00.000Z",
      quantization: "q8_0",
      backend: "vulkan",
      speed: 1.05,
      sampleRate: 24000,
      totalDurationSec: 5.4,
      targetLufs: -16,
      voiceoverPath: path.join(vctDir, "voiceover", "voiceover.wav"),
      captionsPath: path.join(vctDir, "voiceover", "captions.srt"),
      segments: [
        { id: "seg_01", index: 1, title: "Hook", audioPath: path.join(vctDir, "voiceover", "segments", "seg_01.wav"), startSec: 0, endSec: 2.1, durationSec: 2.1, cached: false }
      ]
    }), "utf8");

    const state = await collectStudioState({
      store,
      cwd: workspace,
      env,
      doctorRunner: async () => ({
        platform: process.platform,
        arch: process.arch,
        runtimes: { node: { ok: true }, ffmpeg: { ok: true }, ffprobe: { ok: true }, python: { ok: true, modules: {} }, hyperframes: { ok: false }, remotion: { ok: false }, browser: { ok: true }, blender: { ok: false }, tts: { ok: true, output: "Higgs Audio v3 (audio.cpp, vulkan, q8_0)" } },
        capabilities: { voiceover: true },
        recommendations: []
      })
    });

    assert.ok(state.runtimeHealth.items.find((i) => i.id === "higgs_audio" && i.ok === true));
    assert.equal(state.brandSystem.schemaVersion, 2);
    assert.equal(state.brandSystem.profile.editorial.script.tone, "conversational");
    assert.equal(state.brandSystem.profile.editorial.voiceover.quantization, "q8_0");
    assert.equal(state.brandSystem.profile.editorial.voiceover.backend, "vulkan");
    assert.equal(state.brandSystem.brand.script.tone, "conversational");
    assert.equal(state.brandSystem.brand.voiceover.quantization, "q8_0");
    assert.equal(state.brandSystem.brand.voiceover.backend, "vulkan");
    assert.equal(state.script.staleCount, 1);
    assert.equal(state.script.targetWpm, 155);
    assert.equal(state.script.beats.length, 2);
    assert.equal(state.voiceover.quantization, "q8_0");
    assert.equal(state.voiceover.backend, "vulkan");
    assert.equal(state.voiceover.cloning.enabled, true);
    const voStat = fs.statSync(path.join(vctDir, "voiceover", "voiceover.wav"));
    const expectedMasterUrl = `/api/media?path=voiceover%2Fvoiceover.wav&v=${Math.trunc(voStat.mtimeMs)}-${Math.trunc(voStat.size)}`;
    assert.match(state.voiceover.masterAudioUrl, /^\/api\/media\?path=voiceover%2Fvoiceover\.wav&v=\d+-\d+$/);
    assert.equal(state.voiceover.masterAudioUrl, expectedMasterUrl);
    assert.ok(state.voiceover.captionsPreview.includes("Welcome back."));
    const seg01Stat = fs.statSync(path.join(vctDir, "voiceover", "segments", "seg_01.wav"));
    assert.match(state.script.beats[0].audioUrl, /^\/api\/media\?path=voiceover%2Fsegments%2Fseg_01\.wav&v=\d+-\d+$/);
    assert.equal(state.script.beats[0].audioUrl, `/api/media?path=voiceover%2Fsegments%2Fseg_01.wav&v=${Math.trunc(seg01Stat.mtimeMs)}-${Math.trunc(seg01Stat.size)}`);

    server = await startStudioServer({ cwd: workspace, store, port: 0, forceStandalone: true, env });
    const wavRes = await fetch(`${server.url}${state.voiceover.masterAudioUrl}`);
    assert.equal(wavRes.status, 200);
    assert.equal(wavRes.headers.get("content-type"), "audio/wav");

    const scriptViewRes = await fetch(`${server.url}/script-view.js`);
    assert.equal(scriptViewRes.status, 200);

    // VM UI test for script-view.js
    const doc = createMockDoc();
    const sandbox = { window: null, document: doc, Map, Set, Array, Number, String, Boolean };
    sandbox.window = sandbox;
    vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "script-view.js"), "utf8"), vm.createContext(sandbox));
    sandbox.VctStudioScript.renderUnifiedTimeline(state, { buildMediaSrc: (u) => u });

    const masterAudio = doc.getElementById("voiceover-master-player");
    assert.ok(masterAudio && masterAudio.tagName === "AUDIO");
    assert.equal(masterAudio.src, expectedMasterUrl);
    const segAudios = doc.getElementById("timeline-scene-list").findAll((n) => n.tagName === "AUDIO");
    assert.equal(segAudios.length, 1);
    assert.equal(doc.getElementById("script-stale-pill").textContent, "1 stale");

    // Re-render preserves existing audio element across polling
    sandbox.VctStudioScript.renderUnifiedTimeline(state, { buildMediaSrc: (u) => u });
    assert.equal(doc.getElementById("voiceover-master-player"), masterAudio);
    sandbox.VctStudioScript.resetAudioState();
    assert.equal(masterAudio.pauseCount, 1);
  } finally {
    if (server) await server.close();
    if (store) store.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("collectScriptAndVoiceoverSection - matches strictly by segId without index or legacy WAV fallback", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-p5-segid-"));
  const workspace = path.join(tmpRoot, "workspace");
  const vctDir = path.join(workspace, ".vct");

  try {
    fs.mkdirSync(path.join(vctDir, "voiceover", "segments"), { recursive: true });
    // Orphaned index-based WAV that must NOT resolve for non-matching segment IDs
    fs.writeFileSync(path.join(vctDir, "voiceover", "segments", "seg_01.wav"), "RIFF1111WAVEfmt ", "utf8");
    fs.writeFileSync(path.join(vctDir, "voiceover", "segments", "seg_hook.wav"), "RIFF2222WAVEfmt ", "utf8");

    fs.writeFileSync(path.join(vctDir, "script.json"), JSON.stringify({
      version: 1,
      title: "Reordered Script",
      segments: [
        { index: 1, id: "teaser", title: "Teaser", text: "New teaser beat.", wordCount: 3, estimatedDurationSec: 1.5, stale: true },
        { index: 2, id: "hook", title: "Hook", text: "Original hook beat.", wordCount: 3, estimatedDurationSec: 2.0, stale: false }
      ]
    }), "utf8");

    fs.writeFileSync(path.join(vctDir, "voiceover", "manifest.json"), JSON.stringify({
      version: 1,
      segments: [
        { id: "hook", index: 1, title: "Hook", startSec: 0, endSec: 2.2, durationSec: 2.2, cached: true },
        { id: "orphan", index: 3, title: "Orphan" }
      ]
    }), "utf8");

    const section = collectScriptAndVoiceoverSection({ vctDir, workspaceRoot: workspace });
    assert.equal(section.script.beats.length, 2);
    // "teaser" at index 1 must NOT bind to manifest entry at index 1 ("hook")
    assert.equal(section.script.beats[0].id, "teaser");
    assert.equal(section.script.beats[0].audioUrl, null);
    assert.equal(section.script.beats[0].actualDurationSec, null);
    assert.equal(section.script.beats[0].cached, null);

    // "hook" moved to index 2 must still match manifest entry "hook" by ID and resolve seg_hook.wav
    const hookStat = fs.statSync(path.join(vctDir, "voiceover", "segments", "seg_hook.wav"));
    assert.equal(section.script.beats[1].id, "hook");
    assert.match(section.script.beats[1].audioUrl, /^\/api\/media\?path=voiceover%2Fsegments%2Fseg_hook\.wav&v=\d+-\d+$/);
    assert.equal(section.script.beats[1].audioUrl, `/api/media?path=voiceover%2Fsegments%2Fseg_hook.wav&v=${Math.trunc(hookStat.mtimeMs)}-${Math.trunc(hookStat.size)}`);
    assert.equal(section.script.beats[1].actualDurationSec, 2.2);
    assert.equal(section.script.beats[1].cached, true);

    // Manifest segment "orphan" (no audioPath, no seg_orphan.wav, index 3) must not resolve any audioUrl
    assert.equal(section.voiceover.segments[1].id, "orphan");
    assert.equal(section.voiceover.segments[1].audioUrl, null);

    // Explicitly verify manifest index 1 with missing audioPath and missing seg_<id>.wav does not fall back to seg_01.wav
    fs.writeFileSync(path.join(vctDir, "voiceover", "manifest.json"), JSON.stringify({
      version: 1,
      segments: [{ id: "custom", index: 1, title: "Custom" }]
    }), "utf8");
    const noLegacy = collectScriptAndVoiceoverSection({ vctDir, workspaceRoot: workspace });
    assert.equal(noLegacy.voiceover.segments[0].audioUrl, null);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Phase 5 skills, rules, README.md, and CHANGELOG.md contracts", () => {
  const agents = fs.readFileSync(path.join(REPO_ROOT, "rules", "AGENTS.md"), "utf8");
  assert.ok(agents.includes("Script -> Voiceover -> Storyboard -> Smoke Test -> Render"));
  assert.ok(agents.includes("vct_script") && agents.includes("vct_voiceover"));

  const griller = fs.readFileSync(path.join(REPO_ROOT, "skills", "brand-griller", "SKILL.md"), "utf8");
  for (const required of [
    "targetWpm",
    "referenceAudio",
    "bundle_list",
    "Studio",
    "presets/formats/",
    "presets/themes/",
    "presets/mediums/",
    "presets/editorial/",
    "presets/shots/"
  ]) {
    assert.equal(griller.includes(required), true, `skills/brand-griller/SKILL.md must document ${required}`);
  }

  const readme = fs.readFileSync(path.join(REPO_ROOT, "README.md"), "utf8");
  const changelog = fs.readFileSync(path.join(REPO_ROOT, "CHANGELOG.md"), "utf8");
  for (const forbidden of ["vct_script", "vct_voiceover", "resolveSafeMediaFile", "collectStudioState", "ttsBinDir"]) {
    assert.equal(readme.includes(forbidden), false, `README.md must not contain internal symbol ${forbidden}`);
    assert.equal(changelog.includes(forbidden), false, `CHANGELOG.md must not contain internal symbol ${forbidden}`);
  }
});
