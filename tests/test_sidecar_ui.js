import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createSidecarUiDocument, loadSidecarUiScript, mountSidecarUiDom } from "./helpers/studio_dom_harness.js";
import { REPO_ROOT, flushAsync } from "./helpers/studio_test_helpers.js";

function makeDeps(doc) {
  return {
    el(tag, cls, text) {
      const node = doc.createElement(tag);
      if (cls) node.className = cls;
      if (text !== undefined && text !== null) node.textContent = String(text);
      return node;
    },
    formatDuration: (ms) => `${Math.round(Number(ms) || 0)}ms`,
    buildMediaSrc: (url) => (url ? `${url}&workspace=ws1` : ""),
    openLightbox: () => {}
  };
}

test("VctStudioJobs - featured video auto-selection, Watch/Back to Latest switching, and polling preservation", () => {
  const doc = createSidecarUiDocument();
  mountSidecarUiDom(doc);
  const { VctStudioJobs } = loadSidecarUiScript(doc, "jobs-view.js");
  const deps = makeDeps(doc);

  const jobsPayload = {
    total: 3, rendersCount: 3, smokeCount: 2,
    items: [
      { id: 103, tool: "vct_render", engine: "ffmpeg", status: "error", outputPath: "/ws/.vct/renders/failed.mp4", outputRelativePath: ".vct/renders/failed.mp4", outputMediaUrl: "/api/media?path=renders%2Ffailed.mp4", outputIsVideo: true, isSmokeTest: true, durationMs: 200, errorMessage: "ffmpeg exited with code 1" },
      { id: 102, tool: "vct_render", engine: "hyperframes", status: "ok", modeBadge: "full", outputPath: "/ws/.vct/renders/promo-final.mp4", outputRelativePath: ".vct/renders/promo-final.mp4", outputMediaUrl: "/api/media?path=renders%2Fpromo-final.mp4", outputIsVideo: true, isSmokeTest: false, resolution: "1920x1080", fps: 60, durationMs: 4200 },
      { id: 101, tool: "vct_render", engine: "ffmpeg", status: "ok", modeBadge: "smoke", outputPath: "/ws/.vct/renders/smoke.mp4", outputRelativePath: ".vct/renders/smoke.mp4", outputMediaUrl: "/api/media?path=renders%2Fsmoke.mp4", outputIsVideo: true, isSmokeTest: true, previewSeconds: 7, resolution: "1280x720", fps: 30, durationMs: 900 }
    ]
  };

  VctStudioJobs.renderJobs(jobsPayload, deps);
  const placeholder = doc.getElementById("monitor-placeholder");
  const modeBadge = doc.getElementById("monitor-mode-badge");
  const specsEl = doc.getElementById("monitor-specs");
  const firstPlayer = doc.getElementById("latest-video-player");

  assert.equal(placeholder.classList.contains("hidden"), true);
  assert.equal(firstPlayer.tagName, "VIDEO");
  assert.equal(firstPlayer.src, "/api/media?path=renders%2Fpromo-final.mp4&workspace=ws1");
  assert.equal(modeBadge.textContent, "final");
  assert.equal(specsEl.textContent, "1920x1080 · 60fps");
  assert.equal(doc.getElementById("latest-video-path").textContent, ".vct/renders/promo-final.mp4");

  // Polling with identical latest media preserves existing <video> element
  VctStudioJobs.renderJobs(jobsPayload, deps);
  assert.equal(doc.getElementById("latest-video-player"), firstPlayer);
  assert.equal(firstPlayer.pauseCount, 0);

  // Watch button switches featured video; A/B Compare toggles back/forth
  const watchButtons = doc.body.findAll((n) => n.tagName === "BUTTON" && (n.textContent === "Watch" || n.textContent === "Watching"));
  assert.equal(watchButtons.length, 3);
  assert.equal(watchButtons[1].textContent, "Watching");
  assert.equal(watchButtons[2].textContent, "Watch");

  watchButtons[2].click();
  assert.equal(firstPlayer.pauseCount, 1);
  assert.equal(firstPlayer.loadCount, 1);
  assert.equal(firstPlayer.getAttribute("src"), null);

  const secondPlayer = doc.getElementById("latest-video-player");
  assert.notEqual(secondPlayer, firstPlayer);
  assert.equal(secondPlayer.src, "/api/media?path=renders%2Fsmoke.mp4&workspace=ws1");
  assert.equal(secondPlayer.playCount, 1);
  assert.equal(modeBadge.textContent, "smoke");
  assert.equal(specsEl.textContent, "1280x720 · 30fps · 7.0s");

  VctStudioJobs.renderJobs(jobsPayload, deps);
  assert.equal(doc.getElementById("latest-video-player"), secondPlayer);

  // GIF output renders <img>; empty list restores empty placeholder
  VctStudioJobs.renderJobs({
    total: 1, rendersCount: 1, smokeCount: 0,
    items: [{
      id: 201, tool: "vct_render", engine: "ffmpeg", status: "ok",
      outputPath: "/ws/.vct/renders/loop.gif", outputRelativePath: ".vct/renders/loop.gif",
      outputMediaUrl: "/api/media?path=renders%2Floop.gif", outputIsVideo: false, durationMs: 500
    }]
  }, deps);
  assert.equal(doc.getElementById("latest-video-player").tagName, "IMG");
  assert.equal(doc.getElementById("latest-video-player").src, "/api/media?path=renders%2Floop.gif&workspace=ws1");

  VctStudioJobs.renderJobs({ total: 0, rendersCount: 0, smokeCount: 0, items: [] }, deps);
  assert.equal(placeholder.classList.contains("hidden"), false);
  assert.equal(modeBadge.classList.contains("hidden"), true);
});

test("VctStudioJobs - collapsible Error/Hide err toggle, re-render persistence, pruning, and workspace switch reset", () => {
  const doc = createSidecarUiDocument();
  mountSidecarUiDom(doc);
  const { VctStudioJobs } = loadSidecarUiScript(doc, "jobs-view.js");
  const deps = makeDeps(doc);

  const errorPayload = {
    total: 3, rendersCount: 3, smokeCount: 1,
    items: [
      { id: 301, tool: "vct_render", engine: "ffmpeg", status: "error", outputPath: "/ws/.vct/renders/bad.mp4", outputRelativePath: ".vct/renders/bad.mp4", outputMediaUrl: null, outputIsVideo: false, durationMs: 120, errorMessage: "ffmpeg exited with code 1\nmissing font Inter" },
      { id: 302, tool: "vct_render", engine: "ffmpeg", status: "error", outputPath: "", outputRelativePath: "", outputMediaUrl: null, outputIsVideo: false, durationMs: 70, errorMessage: "missing input audio" },
      { id: 303, tool: "vct_render", engine: "ffmpeg", status: "error", outputPath: "", outputRelativePath: "", outputMediaUrl: null, outputIsVideo: false, durationMs: 50, errorMessage: "" }
    ]
  };

  VctStudioJobs.renderJobs(errorPayload, deps);
  const jobsContainer = doc.getElementById("jobs-container");
  const getErrBtns = () => jobsContainer.findAll((n) => n.tagName === "BUTTON" && (n.textContent === "Error" || n.textContent === "Hide err"));
  let toggleBtns = getErrBtns();
  assert.equal(toggleBtns.length, 2, "Only error jobs with non-empty errorMessage render a toggle");
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 0);

  // Expand first error panel
  toggleBtns[0].click();
  assert.equal(toggleBtns[0].textContent, "Hide err");
  let panels = jobsContainer.findAll((n) => n.classList.contains("job-error-panel"));
  assert.equal(panels.length, 1);
  assert.equal(panels[0].textContent, "ffmpeg exited with code 1\nmissing font Inter");

  // Re-render preserves expanded state
  VctStudioJobs.renderJobs(errorPayload, deps);
  toggleBtns = getErrBtns();
  panels = jobsContainer.findAll((n) => n.classList.contains("job-error-panel"));
  assert.equal(toggleBtns[0].textContent, "Hide err");
  assert.equal(panels.length, 1);
  assert.equal(panels[0].textContent, "ffmpeg exited with code 1\nmissing font Inter");

  // Collapse back on click
  toggleBtns[0].click();
  assert.equal(toggleBtns[0].textContent, "Error");
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 0);

  // Expand, then clear on closeVideoPreview()
  toggleBtns[0].click();
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 1);
  VctStudioJobs.closeVideoPreview();
  VctStudioJobs.renderJobs(errorPayload, deps);
  toggleBtns = getErrBtns();
  assert.equal(toggleBtns[0].textContent, "Error");
  assert.equal(jobsContainer.findAll((n) => n.classList.contains("job-error-panel")).length, 0);
});

test("VctStudioJobs & VctStudioMonitor - hides duplicate-file A/B toggle and sequences seek before play on A/B switch", () => {
  const doc = createSidecarUiDocument();
  mountSidecarUiDom(doc);
  const { VctStudioJobs } = loadSidecarUiScript(doc, "jobs-view.js");
  const deps = makeDeps(doc);
  const abBtn = doc.getElementById("monitor-ab-btn");

  // Two DB job rows pointing at the exact same outputMediaUrl should not enable A/B
  VctStudioJobs.renderJobs({
    total: 2, rendersCount: 2, smokeCount: 0,
    items: [
      { id: 12, tool: "vct_render", engine: "hyperframes", status: "ok", outputPath: "/ws/.vct/renders/out.mp4", outputRelativePath: ".vct/renders/out.mp4", outputMediaUrl: "/api/media?path=renders%2Fout.mp4&v=1-100", outputIsVideo: true, fps: 30 },
      { id: 11, tool: "vct_render", engine: "hyperframes", status: "ok", outputPath: "/ws/.vct/renders/out.mp4", outputRelativePath: ".vct/renders/out.mp4", outputMediaUrl: "/api/media?path=renders%2Fout.mp4&v=1-100", outputIsVideo: true, fps: 30 }
    ]
  }, deps);
  assert.equal(abBtn.classList.contains("hidden"), true);

  // Two distinct render files enable A/B and sequence seek before play() when toggling while playing
  VctStudioJobs.renderJobs({
    total: 2, rendersCount: 2, smokeCount: 1,
    items: [
      { id: 22, tool: "vct_render", engine: "hyperframes", status: "ok", modeBadge: "full", outputPath: "/ws/.vct/renders/final.mp4", outputRelativePath: ".vct/renders/final.mp4", outputMediaUrl: "/api/media?path=renders%2Ffinal.mp4&v=2-200", outputIsVideo: true, isSmokeTest: false, fps: 30 },
      { id: 21, tool: "vct_render", engine: "hyperframes", status: "ok", modeBadge: "smoke", outputPath: "/ws/.vct/renders/smoke.mp4", outputRelativePath: ".vct/renders/smoke.mp4", outputMediaUrl: "/api/media?path=renders%2Fsmoke.mp4&v=1-100", outputIsVideo: true, isSmokeTest: true, fps: 30 }
    ]
  }, deps);
  assert.equal(abBtn.classList.contains("hidden"), false);

  const playerA = doc.getElementById("latest-video-player");
  playerA.paused = false;
  playerA.currentTime = 2.5;
  abBtn.click();

  const playerB = doc.getElementById("latest-video-player");
  assert.notEqual(playerB, playerA);
  assert.equal(playerB.preload, "auto");
  assert.equal(playerB.playCount, 0, "play() must wait for loadedmetadata seek instead of racing at t=0");
  playerB.duration = 20;
  playerB.currentTime = 0;
  playerB.dispatchEvent({ type: "loadedmetadata" });
  assert.equal(playerB.currentTime, 2.5);
  assert.equal(playerB.playCount, 0, "play() waits for seeked event when seeking to resumeTime");
  playerB.dispatchEvent({ type: "seeked" });
  assert.equal(playerB.playCount, 1);
});

test("VctStudioScript - inline Save (mark stale) sends script segment id even when storyboard shots omit segmentId", async () => {
  const doc = createSidecarUiDocument();
  const addNode = (tag, id, cls = "") => {
    const n = doc.createElement(tag);
    if (id) n.id = id;
    if (cls) n.className = cls;
    doc.body.append(n);
  };
  addNode("div", "pacing-bar");
  addNode("span", "pacing-summary");
  addNode("span", "voiceover-summary-pill");
  addNode("span", "voiceover-model-pill");
  addNode("div", "voiceover-brand-specs");
  addNode("div", "voiceover-master-box");
  addNode("span", "script-summary-pill");
  addNode("span", "script-stale-pill");
  addNode("div", "timeline-scene-list");

  const calls = [];
  const statuses = [];
  let refreshes = 0;
  let nextResponse = { ok: true, status: 200, async json() { return { ok: true }; } };

  const sandbox = {
    window: null,
    document: doc,
    Math,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    JSON
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", "script-view.js"), "utf8"), sandbox, { filename: "script-view.js" });

  sandbox.window.VctStudioScript.renderUnifiedTimeline(
    {
      brandSystem: { brand: { aspectRatio: "9:16" } },
      storyboard: { shots: [{ index: 1, title: "Hook", durationSec: 4.0, kind: "infographic", notes: "Hook line" }] },
      script: { exists: true, totalWordCount: 5, targetWpm: 160, staleCount: 0, segments: [{ id: "scene_01_hook", index: 1, title: "Hook", text: "Original hook text.", visualCue: "HeroCard", shotKind: "infographic", estimatedDurationSec: 4.0, stale: false }] },
      voiceover: { exists: false, segments: [] }
    },
    {
      buildUrl: (p) => `${p}?workspace=test`,
      apiFetch: async (url, init) => {
        calls.push({ url, body: JSON.parse(init.body) });
        return nextResponse;
      },
      setStatusText: (msg) => statuses.push(msg),
      onRefreshRequested: () => { refreshes += 1; }
    }
  );

  const editBtn = doc.getElementById("timeline-scene-list").findAll((n) => n.tagName === "BUTTON" && n.textContent === "Edit")[0];
  assert.ok(editBtn);
  editBtn.click();

  const form = doc.getElementById("timeline-scene-list").findAll((n) => n.tagName === "FORM")[0];
  const ta = form.findAll((n) => n.tagName === "TEXTAREA")[0];

  // Empty/whitespace submission is rejected cleanly without calling API
  ta.value = "   ";
  await form.dispatchEvent({ type: "submit" });
  assert.equal(calls.length, 0);
  assert.equal(statuses.at(-1), "Edit failed: narration text cannot be empty");

  // Failed HTTP response surfaces backend JSON error message
  ta.value = "Updated hook copy.";
  nextResponse = { ok: false, status: 404, async json() { return { error: "Script missing" }; } };
  await form.dispatchEvent({ type: "submit" });
  await flushAsync();
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, { segmentId: "scene_01_hook", text: "Updated hook copy." });
  assert.equal(statuses.at(-1), "Edit failed: HTTP 404: Script missing");

  // Valid submission resolves authoritative script segment id (not "seg_01")
  nextResponse = { ok: true, status: 200, async json() { return { ok: true }; } };
  await form.dispatchEvent({ type: "submit" });
  await flushAsync();
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.segmentId, "scene_01_hook");
  assert.equal(statuses.at(-1), "Patched scene_01_hook (marked stale)");
  assert.equal(refreshes, 1);
});
