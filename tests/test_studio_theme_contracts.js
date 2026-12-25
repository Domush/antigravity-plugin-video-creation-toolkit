import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { loadSidecarSdk } from "../sidecars/studio/handlers.mjs";
import { REPO_ROOT } from "./helpers/studio_test_helpers.js";
import { createMockElement } from "./helpers/studio_dom_harness.js";

const STUDIO_DIR = path.join(REPO_ROOT, "sidecars", "studio");
const readStudio = (name) => fs.readFileSync(path.join(STUDIO_DIR, name), "utf8");

function makeMiniDom() {
  const doc = {
    readyState: "complete",
    head: null,
    body: null,
    createElement: (tag) => {
      const el = createMockElement(tag, doc);
      el.dataset = {};
      el.pauseCalls = 0;
      el.loadCalls = 0;
      el.removedAttrs = [];
      el.pause = () => { el.pauseCalls += 1; };
      el.load = () => { el.loadCalls += 1; };
      const origRemoveAttr = el.removeAttribute;
      el.removeAttribute = (k) => { el.removedAttrs.push(k); origRemoveAttr(k); };
      el._asyncListeners = new Map();
      const origAddListener = el.addEventListener;
      el.addEventListener = (type, fn) => {
        if (!el._asyncListeners.has(type)) el._asyncListeners.set(type, []);
        el._asyncListeners.get(type).push(fn);
        origAddListener(type, fn);
      };
      el.triggerAsync = async (type) => {
        const evt = { type, target: el, currentTarget: el };
        for (const fn of el._asyncListeners.get(type) || []) await fn.call(el, evt);
      };
      el.getBoundingClientRect = () => ({ left: 0, width: 100 });
      return el;
    },
    createElementNS: (_ns, tag) => doc.createElement(tag),
    getElementById: (id) => doc.body.findAll((n) => n.id === id)[0] || null
  };
  doc.head = doc.createElement("head");
  doc.body = doc.createElement("body");
  return doc;
}

test("brand-preview.js & brand-theme-panel.js - fail-fast deps and contrast ink calculation", async () => {
  const mkSandbox = () => {
    const doc = makeMiniDom();
    const s = { window: null, document: doc, URL, Date, Promise, Map, Set, Array, Object, String, Number, Boolean, Math, JSON, RegExp, Error, navigator: {} };
    s.window = s;
    vm.createContext(s);
    return { doc, s };
  };
  const run = (s, file) => vm.runInContext(readStudio(file), s, { filename: file });

  // brand-preview.js throws when VctThemeSync is missing
  const noSync = mkSandbox();
  run(noSync.s, "brand-preview.js");
  assert.throws(() => noSync.s.VctBrandPreview.computeContrastInkHex("#0f4a85"), /VctThemeSync must be loaded before brand-preview\.js/);

  // Accurate --pv-accent-fg across light & dark video themes + sanitizer guards
  const pvEnv = mkSandbox();
  run(pvEnv.s, "theme-sync.js");
  run(pvEnv.s, "clipboard.js");
  run(pvEnv.s, "brand-preview.js");
  const darkThemeCard = pvEnv.s.VctBrandPreview.renderIntersectionPreview({
    name: "Dark Accent", theme: { colors: { background: "#0f1116", accent: "#2DD4BF", text: "#f9fafb" } }
  });
  const lightThemeCard = pvEnv.s.VctBrandPreview.renderIntersectionPreview({
    name: "Light Accent", theme: { colors: { background: "#ffffff", accent: "#0f4a85", text: "#111827" } }
  });
  assert.equal(darkThemeCard.findAll((n) => n.classList.contains("ix-theme-card"))[0].style["--pv-accent-fg"], "#06131d");
  assert.equal(lightThemeCard.findAll((n) => n.classList.contains("ix-theme-card"))[0].style["--pv-accent-fg"], "#ffffff");
  assert.equal(pvEnv.s.VctBrandPreview.safeColor("url(javascript:1)", "#123456"), "#123456");
  assert.equal(pvEnv.s.VctBrandPreview.safeRadius("10px; color:red", "6px"), "6px");
  assert.equal(pvEnv.s.VctBrandPreview.formatFontFamilyCss('Inter"; evil', "sans-serif"), '"Inter evil", sans-serif');

  // brand-theme-panel.js fail-fast checks for each missing dependency
  const panelCtx = (el) => ({
    el, uiState: {}, onRerender() {}, onProfileUpdate() {}, onInstallTheme() {}, onResolveFonts() {}, onLoadCatalog() {},
    profile: { theme: { id: "t1", colors: { background: "#ffffff", accent: "#0f4a85" } } },
    axes: { builtinThemes: [{ id: "t1", name: "T1", colors: { background: "#ffffff", accent: "#0f4a85" } }], installedThemes: [] }
  });
  const mkEl = (doc) => (tag, cls, text) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = String(text);
    return n;
  };
  const stubPreview = () => ({
    safeColor: (v, f) => v || f, safeRadius: (v, f) => v || f,
    formatFontFamilyCss: (f, fb) => f || fb, computeContrastInkHex: () => "#ffffff",
    computeMutedFallbackHex: () => "#475569"
  });
  const missingCases = [
    ["safeColor", /VctBrandPreview\.safeColor must be loaded before brand-theme-panel\.js/],
    ["computeContrastInkHex", /VctBrandPreview\.computeContrastInkHex must be loaded before brand-theme-panel\.js/],
    ["computeMutedFallbackHex", /VctBrandPreview\.computeMutedFallbackHex must be loaded before brand-theme-panel\.js/],
    ["safeRadius", /VctBrandPreview\.safeRadius must be loaded before brand-theme-panel\.js/],
    ["formatFontFamilyCss", /VctBrandPreview\.formatFontFamilyCss must be loaded before brand-theme-panel\.js/]
  ];
  for (const [omitted, expectedRe] of missingCases) {
    const env = mkSandbox();
    env.s.VctBrandPreview = stubPreview();
    delete env.s.VctBrandPreview[omitted];
    run(env.s, "brand-theme-panel.js");
    assert.throws(() => env.s.VctBrandThemePanel.renderThemePanel(panelCtx(mkEl(env.doc))), expectedRe);
  }
  const noThemeSync = mkSandbox();
  noThemeSync.s.VctBrandPreview = stubPreview();
  run(noThemeSync.s, "brand-theme-panel.js");
  assert.throws(() => noThemeSync.s.VctBrandThemePanel.renderThemePanel(panelCtx(mkEl(noThemeSync.doc))), /VctThemeSync must be loaded before brand-theme-panel\.js/);

  // Light theme card omitting colors.muted sets --tc-muted: #475569 (>= 4.5:1 contrast)
  const lightPanelEnv = mkSandbox();
  run(lightPanelEnv.s, "theme-sync.js");
  run(lightPanelEnv.s, "clipboard.js");
  run(lightPanelEnv.s, "brand-preview.js");
  run(lightPanelEnv.s, "brand-theme-panel.js");
  const lightBg = "#ffffff";
  const lightSurface = "#f8fafc";
  const lightNode = lightPanelEnv.s.VctBrandThemePanel.renderThemePanel({
    el: mkEl(lightPanelEnv.doc), uiState: {}, onRerender() {}, onProfileUpdate() {}, onInstallTheme() {}, onResolveFonts() {}, onLoadCatalog() {},
    profile: { theme: { id: "light-1", colors: { background: lightBg, surface: lightSurface, accent: "#0f4a85", text: "#111827" } } },
    axes: {
      builtinThemes: [{ id: "light-1", name: "Light 1", colors: { background: lightBg, surface: lightSurface, accent: "#0f4a85", text: "#111827" } }],
      installedThemes: []
    }
  });
  const tcPreviews = lightNode.findAll((n) => n.classList.contains("tc-preview"));
  assert.equal(tcPreviews.length, 1);
  assert.equal(tcPreviews[0].style["--tc-muted"], "#475569");
  const ts = lightPanelEnv.s.VctThemeSync;
  const mutedRatio = ts.contrastRatio(ts.relativeLuminance(ts.parseCssColor(lightSurface)), ts.relativeLuminance(ts.parseCssColor("#475569")));
  assert.equal(mutedRatio >= 4.5, true, `Expected --tc-muted contrast >= 4.5, got ${mutedRatio.toFixed(2)}`);

  // computeContrastInkHex & computeMutedFallbackHex with null/transparent backdrop follow themeSync.getResolvedBgRgb()
  const origGetResolvedBg = pvEnv.s.VctThemeSync.getResolvedBgRgb;
  try {
    pvEnv.s.VctThemeSync.getResolvedBgRgb = () => [15, 17, 22];
    assert.equal(pvEnv.s.VctBrandPreview.computeContrastInkHex("transparent", null), "#ffffff");
    assert.equal(pvEnv.s.VctBrandPreview.computeMutedFallbackHex("transparent", null), "#94A3B8");
    assert.equal(pvEnv.s.VctBrandPreview.computeContrastInkHex(null, null), "#ffffff");
    assert.equal(pvEnv.s.VctBrandPreview.computeMutedFallbackHex(null, null), "#94A3B8");

    pvEnv.s.VctThemeSync.getResolvedBgRgb = () => [246, 247, 249];
    assert.equal(pvEnv.s.VctBrandPreview.computeContrastInkHex("transparent", null), "#06131d");
    assert.equal(pvEnv.s.VctBrandPreview.computeMutedFallbackHex("transparent", null), "#475569");
    assert.equal(pvEnv.s.VctBrandPreview.computeContrastInkHex(null, null), "#06131d");
    assert.equal(pvEnv.s.VctBrandPreview.computeMutedFallbackHex(null, null), "#475569");

    pvEnv.s.VctThemeSync.getResolvedBgRgb = undefined;
    assert.equal(pvEnv.s.VctBrandPreview.computeContrastInkHex("transparent", null), "#06131d");
    assert.equal(pvEnv.s.VctBrandPreview.computeMutedFallbackHex("transparent", null), "#94A3B8");
  } finally {
    pvEnv.s.VctThemeSync.getResolvedBgRgb = origGetResolvedBg;
  }

  // computeMutedFallbackHex achieves >= 4.5:1 across every 0..255 gray (0 failures)
  const grayFailures = [];
  for (let g = 0; g <= 255; g += 1) {
    const fgHex = pvEnv.s.VctBrandPreview.computeMutedFallbackHex(`rgb(${g}, ${g}, ${g})`);
    const fgRgb = pvEnv.s.VctThemeSync.parseCssColor(fgHex);
    const ratio = pvEnv.s.VctThemeSync.contrastRatio(
      pvEnv.s.VctThemeSync.relativeLuminance([g, g, g]),
      pvEnv.s.VctThemeSync.relativeLuminance(fgRgb)
    );
    if (ratio < 4.5) grayFailures.push(`${g}:${fgHex}:${ratio.toFixed(2)}`);
  }
  assert.equal(grayFailures.length, 0, `Muted fallback contrast < 4.5 on grays: ${grayFailures.slice(0, 5).join(", ")}`);

  // brand-styles.css .wf-thumb-box enforces non-shrinking aspect-ratio width
  const wfBlockMatch = /\.wf-thumb-box\s*\{([^}]*)\}/.exec(readStudio("brand-styles.css"));
  assert.notEqual(wfBlockMatch, null, "Expected .wf-thumb-box rule in brand-styles.css");
  assert.equal(wfBlockMatch[1].includes("flex-shrink: 0;"), true);
  assert.equal(wfBlockMatch[1].includes("width: min(100%, calc(50px * var(--wf-ratio, 16 / 9)));"), true);

  // brand-preview.js swatch copy requires VctStudioClipboard (fail-fast throw when missing)
  const noClipEnv = mkSandbox();
  run(noClipEnv.s, "theme-sync.js");
  run(noClipEnv.s, "brand-preview.js");
  const noClipCard = noClipEnv.s.VctBrandPreview.renderIntersectionPreview({
    name: "No Clipboard", theme: { colors: { background: "#0f1116", accent: "#2DD4BF", text: "#f9fafb" } }
  });
  const noClipSwatch = noClipCard.findAll((n) => n.classList.contains("ix-swatch-btn"))[0];
  await assert.rejects(
    () => noClipSwatch.triggerAsync("click"),
    /VctStudioClipboard must be loaded before brand-preview\.js/
  );

  // With VctStudioClipboard present, swatch click reports copied / failed status
  const clipStatuses = [];
  let copyOutcome = true;
  const clipEnv = mkSandbox();
  run(clipEnv.s, "theme-sync.js");
  clipEnv.s.VctStudioClipboard = { async copyText() { return copyOutcome; } };
  run(clipEnv.s, "brand-preview.js");
  const clipCard = clipEnv.s.VctBrandPreview.renderIntersectionPreview(
    { name: "With Clipboard", theme: { colors: { accent: "#2DD4BF" } } },
    { setStatusText: (m) => clipStatuses.push(m) }
  );
  const clipSwatch = clipCard.findAll((n) => n.classList.contains("ix-swatch-btn"))[0];
  await clipSwatch.triggerAsync("click");
  assert.equal(clipStatuses.at(-1), "Copied accent #2DD4BF");
  copyOutcome = false;
  await clipSwatch.triggerAsync("click");
  assert.equal(clipStatuses.at(-1), "Copy failed for accent #2DD4BF");
});

test("script-view.js - waveform SVG includes <title> and removed segment audioUrl disposes Audio", () => {
  const doc = makeMiniDom();
  const masterBox = doc.createElement("div"); masterBox.id = "voiceover-master-box";
  const listEl = doc.createElement("div"); listEl.id = "timeline-scene-list";
  doc.body.append(masterBox, listEl);
  const sandbox = { window: null, document: doc, Map, Set, Array, Object, String, Number, Boolean, Math, console };
  sandbox.window = sandbox;
  vm.runInContext(readStudio("script-view.js"), vm.createContext(sandbox), { filename: "script-view.js" });

  try {
    sandbox.VctStudioScript.renderUnifiedTimeline({
      script: { exists: true, totalWordCount: 5, segments: [{ id: "seg_1", title: "Intro", text: "Hello world" }] },
      voiceover: {
        exists: true,
        masterAudioUrl: "/api/media?path=vo.wav",
        waveform: { bars: [0.2, 0.99, 0.4], peakDb: -0.5, leadingSilenceMs: 120 },
        segments: [{ segmentId: "seg_1", durationSec: 2.5, audioUrl: "/api/media?path=seg1.wav" }]
      }
    });

    const masterAudios = masterBox.findAll((n) => n.tagName === "AUDIO");
    assert.equal(masterAudios.length, 1);
    const masterAudio = masterAudios[0];
    masterAudio.dataset.vctMediaSrc = "/api/media?path=vo.wav";

    const titles = masterBox.findAll((n) => n.tagName === "TITLE");
    assert.equal(titles.length, 1);
    assert.equal(titles[0].textContent, "Peak -0.5 dBFS · Lead silence 120ms · Click to seek");
    const segAudios = listEl.findAll((n) => n.tagName === "AUDIO");
    assert.equal(segAudios.length, 1);
    const segAudio = segAudios[0];
    segAudio.dataset.vctMediaSrc = "/api/media?path=seg1.wav";

    sandbox.VctStudioScript.renderUnifiedTimeline({
      script: { exists: true, totalWordCount: 5, segments: [{ id: "seg_1", title: "Intro", text: "Hello world" }] },
      voiceover: { exists: false, segments: [] }
    });
    assert.equal(masterAudio.pauseCalls, 1);
    assert.equal(masterAudio.loadCalls, 1);
    assert.equal(masterAudio.removedAttrs.includes("src"), true);
    assert.equal(Object.hasOwn(masterAudio.dataset, "vctMediaSrc"), false);
    assert.equal(masterBox.findAll((n) => n.tagName === "AUDIO").length, 0);
    assert.equal(segAudio.pauseCalls, 1);
    assert.equal(segAudio.loadCalls, 1);
    assert.equal(segAudio.removedAttrs.includes("src"), true);
    assert.equal(Object.hasOwn(segAudio.dataset, "vctMediaSrc"), false);
    assert.equal(listEl.findAll((n) => n.tagName === "AUDIO").length, 0);
  } finally {
    sandbox.VctStudioScript.resetAudioState();
  }
});

test("handlers.mjs - loadSidecarSdk warning semantics and zero fs.existsSync before extractWavWaveform", async () => {
  const handlersSrc = readStudio("handlers.mjs");
  assert.equal(/existsSync\(\s*masterWavPath\s*\)/.test(handlersSrc), false, "Must not call fs.existsSync(masterWavPath)");
  assert.match(handlersSrc, /extractWavWaveform\(masterWavPath[\s\S]*?err\?\.code\s*!==\s*"ENOENT"/);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-sdk-warn-"));
  const origWarn = console.warn;
  const warns = [];
  console.warn = (...args) => warns.push(args.join(" "));
  try {
    const baseline = await loadSidecarSdk({});
    assert.deepEqual(Object.keys(baseline).sort(), ["ResponseClass", "SidecarApp"]);

    const brokenSdk = path.join(tmpRoot, "broken.mjs");
    fs.writeFileSync(brokenSdk, 'throw new Error("sdk init boom");\n', "utf8");
    const resBroken = await loadSidecarSdk({ ANTIGRAVITY_SIDECAR_SDK_PATH: brokenSdk });
    assert.deepEqual(Object.keys(resBroken).sort(), ["ResponseClass", "SidecarApp"]);
    assert.deepEqual(resBroken, baseline);
    if (baseline.SidecarApp === null) {
      assert.deepEqual(resBroken, { SidecarApp: null, ResponseClass: null });
    } else {
      assert.equal(typeof resBroken.SidecarApp, "function");
      assert.equal(typeof resBroken.ResponseClass, "function");
    }
    assert.equal(warns.some((w) => w.includes(brokenSdk) && w.includes("sdk init boom")), true, "Expected warning for non-missing SDK error");

    warns.length = 0;
    const missingDepSdk = path.join(tmpRoot, "missing-dep.mjs");
    fs.writeFileSync(missingDepSdk, 'import "vct-nonexistent-sidecar-dep-99999";\n', "utf8");
    const resMissing = await loadSidecarSdk({ ANTIGRAVITY_SIDECAR_SDK_PATH: missingDepSdk });
    assert.deepEqual(resMissing, baseline);
    assert.equal(warns.some((w) => w.includes(missingDepSdk)), false, "Must stay silent on ERR_MODULE_NOT_FOUND");
  } finally {
    console.warn = origWarn;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
