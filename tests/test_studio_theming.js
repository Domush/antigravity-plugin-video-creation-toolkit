import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { REPO_ROOT } from "./helpers/studio_test_helpers.js";

const STUDIO_DIR = path.join(REPO_ROOT, "sidecars", "studio");
const COLLIDING_VARS = "card|border|bg|panel|well|text|text-dim|text-muted|accent|border-strong|ok|warn|err|font-sans|font-mono";
const COLLIDING_REF_RE = new RegExp(`var\\(\\s*--(?:${COLLIDING_VARS})\\s*[,)]`, "g");
const COLLIDING_DEF_RE = new RegExp(`(?:^|[;{\\s'"])--(?:${COLLIDING_VARS})\\s*:`, "gm");
const LEGACY_CHROME_RE = /rgba\(\s*20\s*,\s*23\s*,\s*30|#06070a|#101319|#121722|pill-accent|meta-text|--pv-primary|--tc-primary/i;

function readStudio(name) {
  return fs.readFileSync(path.join(STUDIO_DIR, name), "utf8");
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, " ");
}

function extractBlockBody(css, selector) {
  const idx = css.indexOf(selector);
  assert.ok(idx >= 0, `Missing CSS block for ${selector}`);
  const open = css.indexOf("{", idx);
  assert.ok(open >= 0, `Missing opening brace for ${selector}`);
  let depth = 0;
  for (let i = open; i < css.length; i += 1) {
    if (css[i] === "{") depth += 1;
    else if (css[i] === "}") {
      depth -= 1;
      if (depth === 0) return { start: open, end: i, body: css.slice(open + 1, i) };
    }
  }
  throw new Error(`Unclosed CSS block for ${selector}`);
}

function parseCustomProps(blockBody) {
  const props = new Map();
  for (const m of blockBody.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+)/gi)) {
    props.set(m[1].toLowerCase(), m[2].trim());
  }
  return props;
}

function hexToRgb(hex) {
  const h = hex.replace("#", "");
  assert.match(h, /^[0-9a-f]{6}$/i, `Expected 6-digit hex color, got ${hex}`);
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function luminance(hex) {
  const lin = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function wcagContrast(hexA, hexB) {
  const a = luminance(hexA);
  const b = luminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function createEventTarget(tagName = "") {
  const listeners = new Map();
  const keyFor = (type, capture) => `${type}:${capture ? "1" : "0"}`;
  const target = {
    tagName,
    attributes: new Map(),
    children: [],
    parentNode: null,
    isConnected: true,
    style: { _props: new Map(), getPropertyValue(k) { return this._props.get(k) || ""; }, setProperty(k, v) { this._props.set(k, String(v)); } },
    getAttribute(k) { return target.attributes.get(k) ?? null; },
    setAttribute(k, v) { target.attributes.set(k, String(v)); },
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = target;
      child.isConnected = true;
      target.children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = target.children.indexOf(child);
      if (idx >= 0) { target.children.splice(idx, 1); child.parentNode = null; child.isConnected = false; }
      return child;
    },
    addEventListener(type, fn, opts) {
      const k = keyFor(type, Boolean(opts === true || opts?.capture));
      if (!listeners.has(k)) listeners.set(k, new Set());
      listeners.get(k).add(fn);
    },
    removeEventListener(type, fn, opts) {
      listeners.get(keyFor(type, Boolean(opts === true || opts?.capture)))?.delete(fn);
    },
    dispatch(type, evt = {}, capture = false) {
      for (const fn of Array.from(listeners.get(keyFor(type, capture)) || [])) fn(evt);
    },
    listenerCount(type, capture = false) {
      return listeners.get(keyFor(type, capture))?.size || 0;
    },
    totalListeners() {
      let total = 0;
      for (const s of listeners.values()) total += s.size;
      return total;
    }
  };
  return target;
}

function createThemeSandbox({ hostVars = {}, probeCs = null, osLight = false, forcedColors = false, readyState = "complete", includeHead = true } = {}) {
  const root = createEventTarget("HTML");
  const body = createEventTarget("BODY");
  const head = includeHead ? createEventTarget("HEAD") : null;
  for (const [k, v] of Object.entries(hostVars)) root.style.setProperty(k, v);
  const observers = [];
  const mqMap = new Map();
  const winTarget = createEventTarget("WINDOW");
  const docTarget = createEventTarget("DOCUMENT");
  let computedStyleCalls = 0;

  class MockMutationObserver {
    constructor(cb) { this.cb = cb; this.observations = []; this.disconnected = false; observers.push(this); }
    observe(target, options) { this.observations.push({ target, options }); }
    disconnect() { this.disconnected = true; }
    emit(mutations) { if (!this.disconnected) this.cb(mutations); }
  }

  const getMq = (query) => {
    if (!mqMap.has(query)) {
      const t = createEventTarget("MQ");
      mqMap.set(query, {
        query,
        matches: query.includes("prefers-color-scheme: light") ? osLight : (query.includes("forced-colors: active") ? forcedColors : false),
        addEventListener: t.addEventListener,
        removeEventListener: t.removeEventListener,
        listenerCount: () => t.listenerCount("change", false),
        emitChange() { t.dispatch("change", { matches: this.matches }, false); }
      });
    }
    return mqMap.get(query);
  };

  const defaultProbeCs = { position: "fixed", visibility: "hidden", color: "rgb(15, 17, 22)", backgroundColor: "rgb(56, 189, 248)" };
  const activeProbeCs = probeCs || defaultProbeCs;
  const doc = {
    readyState,
    documentElement: root,
    body,
    head,
    createElement: (tag) => createEventTarget(String(tag).toUpperCase()),
    addEventListener: docTarget.addEventListener,
    removeEventListener: docTarget.removeEventListener,
    emit: (type, evt) => docTarget.dispatch(type, evt, false)
  };
  const sandbox = {
    window: null,
    document: doc,
    MutationObserver: MockMutationObserver,
    matchMedia: getMq,
    getComputedStyle(node) {
      computedStyleCalls += 1;
      const base = { getPropertyValue: (prop) => node?.style?.getPropertyValue(prop) || "" };
      if (node?.className === "vct-theme-probe") {
        return Object.assign(Object.create(activeProbeCs), base);
      }
      return base;
    },
    addEventListener: winTarget.addEventListener,
    removeEventListener: winTarget.removeEventListener,
    emit: (type, evt) => winTarget.dispatch(type, evt, false),
    Date, Promise, Map, Set, Array, Object, String, Number, Boolean, Math, JSON, RegExp, Error, TypeError, URL
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(readStudio("theme-sync.js"), sandbox, { filename: "theme-sync.js" });
  return {
    sandbox, doc, root, body, head, observers, winTarget, docTarget,
    getMq, getComputedStyleCalls: () => computedStyleCalls, resetComputedStyleCalls: () => { computedStyleCalls = 0; },
    setOsLight(v) { osLight = v; if (mqMap.has("(prefers-color-scheme: light)")) mqMap.get("(prefers-color-scheme: light)").matches = v; },
    setForcedColors(v) { forcedColors = v; if (mqMap.has("(forced-colors: active)")) mqMap.get("(forced-colors: active)").matches = v; }
  };
}

test("Static Studio CSS/token hygiene, probe rules, forced-colors, index order, and WCAG contrast", () => {
  const files = fs.readdirSync(STUDIO_DIR).filter((f) => /\.(?:css|js|mjs|html)$/i.test(f));
  const definedVct = new Set();
  const referencedVct = new Set();

  for (const file of files) {
    const raw = readStudio(file);
    assert.equal(LEGACY_CHROME_RE.test(raw), false, `Legacy dark chrome token found in ${file}`);
    const cleaned = file.endsWith(".css") ? stripCssComments(raw) : raw;
    assert.equal(COLLIDING_DEF_RE.test(cleaned), false, `Un-namespaced colliding var definition found in ${file}`);
    COLLIDING_DEF_RE.lastIndex = 0;

    let refScanText = cleaned;
    if (file === "styles.css") {
      const rootBlock = extractBlockBody(cleaned, ":root {");
      refScanText = cleaned.slice(0, rootBlock.start) + cleaned.slice(rootBlock.end + 1);
    }
    const collidingRefs = refScanText.match(COLLIDING_REF_RE) || [];
    assert.deepEqual(collidingRefs, [], `Unexpected colliding var read(s) in ${file}: ${collidingRefs.join(", ")}`);

    for (const m of cleaned.matchAll(/(--vct-[a-z0-9-]+)\s*:/gi)) definedVct.add(m[1].toLowerCase());
    for (const m of cleaned.matchAll(/var\(\s*(--vct-[a-z0-9-]+)/gi)) referencedVct.add(m[1].toLowerCase());
  }

  const undefinedVct = [...referencedVct].filter((v) => !definedVct.has(v)).sort();
  const unusedVct = [...definedVct].filter((v) => !referencedVct.has(v)).sort();
  assert.deepEqual(undefinedVct, [], `Undefined --vct-* tokens: ${undefinedVct.join(", ")}`);
  assert.deepEqual(unusedVct, [], `Unused --vct-* tokens: ${unusedVct.join(", ")}`);

  const styles = stripCssComments(readStudio("styles.css"));
  const probeBody = extractBlockBody(styles, ".vct-theme-probe").body;
  assert.match(probeBody, /forced-color-adjust\s*:\s*none/i);
  const darkVars = parseCustomProps(extractBlockBody(styles, ':root[data-vct-scheme="dark"]').body);
  const lightVars = parseCustomProps(extractBlockBody(styles, ':root[data-vct-scheme="light"]').body);
  extractBlockBody(styles, "@media (prefers-contrast: more)");
  const forcedBlock = extractBlockBody(styles, "@media (forced-colors: active)").body;
  for (const sel of [".dot", ".pacing-seg-over", ".pacing-seg:focus-visible", ".vo-wf-bar", ".vo-wf-bar-clip"]) {
    assert.ok(forcedBlock.includes(sel), `Expected @media (forced-colors: active) to style ${sel}`);
  }

  const lightAccentFg = lightVars.get("--vct-fb-accent-fg");
  const darkAccentFg = darkVars.get("--vct-fb-accent-fg");
  assert.ok(wcagContrast(lightVars.get("--vct-fb-accent"), lightAccentFg) >= 4.5, `Light accent vs ${lightAccentFg} must be >= 4.5:1`);
  assert.ok(wcagContrast(darkVars.get("--vct-fb-accent"), darkAccentFg) >= 4.5, `Dark accent vs ${darkAccentFg} must be >= 4.5:1`);
  for (const dotVar of ["--vct-fb-ok", "--vct-fb-warn", "--vct-fb-err"]) {
    assert.ok(wcagContrast(lightVars.get(dotVar), lightVars.get("--vct-fb-panel")) >= 3.0, `Light ${dotVar} vs panel < 3.0`);
    assert.ok(wcagContrast(darkVars.get(dotVar), darkVars.get("--vct-fb-panel")) >= 3.0, `Dark ${dotVar} vs panel < 3.0`);
  }

  const indexHtml = readStudio("index.html");
  const lastCssIdx = Math.max(...[...indexHtml.matchAll(/<link[^>]+rel="stylesheet"[^>]*>/gi)].map((m) => m.index));
  const order = ["/theme-sync.js", "/preview-css-lexer.js", "/preview-css-adapter.js", "/media-preview-sanitizer.js", "/media-review-view.js"];
  const positions = order.map((asset) => {
    const idx = indexHtml.indexOf(`src="${asset}"`);
    assert.ok(idx > 0, `Missing script ${asset} in index.html`);
    return idx;
  });
  assert.ok(lastCssIdx < positions[0], "Stylesheets must load before /theme-sync.js");
  for (let i = 1; i < positions.length; i += 1) {
    assert.ok(positions[i - 1] < positions[i], `Expected ${order[i - 1]} before ${order[i]} in index.html`);
  }
});

test("theme-sync.js - polarity mismatch, accent contrast, forced-colors, and unstyled probe guard", () => {
  const lightAgDarkOs = createThemeSandbox({ hostVars: { "--background": "#ffffff" }, osLight: false });
  assert.equal(lightAgDarkOs.root.getAttribute("data-vct-scheme"), "light");

  const darkAgLightOs = createThemeSandbox({ hostVars: { "--background": "#111318" }, osLight: true });
  assert.equal(darkAgLightOs.root.getAttribute("data-vct-scheme"), "dark");

  for (const [accent, expected] of [["#0066cc", "light"], ["#0f4a85", "light"], ["#38bdf8", "dark"], ["#60a5fa", "dark"]]) {
    const env = createThemeSandbox({
      hostVars: { "--background": "#ffffff" },
      probeCs: { position: "fixed", visibility: "hidden", color: "#ffffff", backgroundColor: accent }
    });
    assert.equal(env.root.getAttribute("data-vct-accent-fg"), expected, `Accent ${accent} should pick ${expected} ink`);
  }

  // forced-colors skips overridden cs.color and skips var(...) --background for literal --vscode-editor-background
  const forcedEnv = createThemeSandbox({
    hostVars: { "--background": "var(--vscode-editor-background)", "--vscode-editor-background": "#f8fafc" },
    probeCs: { position: "fixed", visibility: "hidden", color: "#000000", backgroundColor: "#000000" },
    osLight: false,
    forcedColors: true
  });
  assert.equal(forcedEnv.root.getAttribute("data-vct-scheme"), "light");

  const forcedFallback = createThemeSandbox({
    hostVars: { "--background": "var(--missing)" },
    probeCs: { position: "fixed", visibility: "hidden", color: "#ffffff", backgroundColor: "#38bdf8" },
    osLight: false,
    forcedColors: true
  });
  assert.equal(forcedFallback.root.getAttribute("data-vct-scheme"), "dark");

  // Unstyled probe must not read cs.color or cs.backgroundColor
  let colorReads = 0;
  let bgReads = 0;
  const unstyledCs = {
    position: "static",
    visibility: "visible",
    get color() { colorReads += 1; return "#ffffff"; },
    get backgroundColor() { bgReads += 1; return "#0066cc"; }
  };
  const unstyledEnv = createThemeSandbox({ hostVars: { "--background": "var(--missing)" }, probeCs: unstyledCs, osLight: true });
  assert.equal(colorReads, 0);
  assert.equal(bgReads, 0);
  assert.equal(unstyledEnv.root.getAttribute("data-vct-scheme"), "light");
});

test("theme-sync.js - parseCssColor / parseCssColorRgba negative paths, alpha clamp, and compositing", () => {
  const { parseCssColor, parseCssColorRgba } = createThemeSandbox().sandbox.VctThemeSync;
  const rejected = [
    "", "   ", "transparent", "none", "inherit", "initial", "unset", "revert", "revert-layer", "currentcolor",
    "rgb(255,255,255,abc)", "rgba(255,255,255,-0.1)", "rgb(255 255 255 / -10%)",
    "#12", "#12345", "#1234567", "#123456789",
    "rgb(255, 0, 0 / 0.5)", "rgb(255, 0, 0,)", "rgb(255 0 0 /)", "rgb(100%, 0, 0)",
    "rgba(255, 255, 255, 0)", "#ffffff00", "#fff0"
  ];
  for (const val of rejected) {
    assert.equal(parseCssColorRgba(val), null, `Expected parseCssColorRgba to reject "${val}"`);
    assert.equal(parseCssColor(val), null, `Expected parseCssColor to reject "${val}"`);
  }
  assert.deepEqual(structuredClone(parseCssColorRgba("rgba(10, 20, 30, 2.5)")), [10, 20, 30, 1]);
  assert.deepEqual(structuredClone(parseCssColorRgba("rgb(10 20 30 / 150%)")), [10, 20, 30, 1]);
  assert.deepEqual(structuredClone(parseCssColor("rgba(255, 255, 255, 0.5)", [0, 0, 0])), [128, 128, 128]);
  assert.deepEqual(structuredClone(parseCssColor("#0f8")), [0, 255, 136]);
  assert.deepEqual(structuredClone(parseCssColor("color(srgb 1 0.5 0)")), [255, 128, 0]);
});

test("theme-sync.js - MutationObserver filtering, head capturing load listener, and idempotent cleanup", () => {
  const env = createThemeSandbox({ hostVars: { "--background": "#0f1116" } });
  let activeCleanup = () => env.winTarget.dispatch("pagehide", {}, false);
  try {
    const attrObserver = env.observers.find((o) => o.observations.some((obs) => obs.target === env.root));
    const headObserver = env.observers.find((o) => o.observations.some((obs) => obs.target === env.head));
    assert.ok(attrObserver, "Expected MutationObserver attached to documentElement");
    assert.ok(headObserver, "Expected MutationObserver attached to document.head");
    assert.equal(env.head.listenerCount("load", true), 1, "Expected capturing load listener on document.head");

    env.resetComputedStyleCalls();
    headObserver.emit([{ type: "childList", target: env.head, addedNodes: [{ tagName: "META" }], removedNodes: [] }]);
    assert.equal(env.getComputedStyleCalls(), 0, "META mutation must be ignored");

    headObserver.emit([{ type: "childList", target: { tagName: "STYLE" }, addedNodes: [], removedNodes: [] }]);
    assert.ok(env.getComputedStyleCalls() > 0, "STYLE childList mutation must trigger syncTheme");

    env.resetComputedStyleCalls();
    headObserver.emit([{ type: "characterData", target: { parentNode: { tagName: "DIV" } } }]);
    assert.equal(env.getComputedStyleCalls(), 0, "Non-STYLE characterData mutation must be ignored");

    headObserver.emit([{ type: "characterData", target: { parentNode: { tagName: "STYLE" } } }]);
    assert.ok(env.getComputedStyleCalls() > 0, "STYLE characterData mutation must trigger syncTheme");

    for (const attrTarget of ["LINK", "STYLE"]) {
      env.resetComputedStyleCalls();
      headObserver.emit([{ type: "attributes", target: { tagName: attrTarget }, attributeName: "href" }]);
      assert.ok(env.getComputedStyleCalls() > 0, `${attrTarget} attribute mutation must trigger syncTheme`);
    }

    env.resetComputedStyleCalls();
    env.head.dispatch("load", { target: { tagName: "LINK", rel: "icon", getAttribute: () => "icon" } }, true);
    assert.equal(env.getComputedStyleCalls(), 0, "Non-stylesheet link load must be ignored");
    env.head.dispatch("load", { target: { tagName: "LINK", rel: "stylesheet", getAttribute: () => "stylesheet" } }, true);
    assert.ok(env.getComputedStyleCalls() > 0, "Stylesheet link load must trigger syncTheme");

    // Re-init cleans up prior observers and listeners without leaking duplicates
    const prevObserverCount = env.observers.length;
    const cleanup2 = env.sandbox.VctThemeSync.initThemeSync();
    activeCleanup = cleanup2;
    assert.equal(attrObserver.disconnected, true);
    assert.equal(headObserver.disconnected, true);
    assert.equal(env.head.listenerCount("load", true), 1);
    assert.equal(env.getMq("(prefers-color-scheme: light)").listenerCount(), 1);
    assert.equal(env.getMq("(forced-colors: active)").listenerCount(), 1);
    assert.equal(env.winTarget.listenerCount("pagehide", false), 1);

    // pagehide triggers full teardown and subsequent cleanup2() is idempotent
    const reinitObservers = env.observers.slice(prevObserverCount);
    assert.equal(reinitObservers.length, 2);
    env.winTarget.dispatch("pagehide", {}, false);
    assert.equal(reinitObservers[0].disconnected, true);
    assert.equal(reinitObservers[1].disconnected, true);
    assert.equal(env.head.listenerCount("load", true), 0);
    assert.equal(env.getMq("(prefers-color-scheme: light)").listenerCount(), 0);
    assert.equal(env.getMq("(forced-colors: active)").listenerCount(), 0);
    assert.equal(env.winTarget.listenerCount("pagehide", false), 0);
    assert.equal(env.body.children.length, 0);

    cleanup2();
    assert.equal(env.head.listenerCount("load", true), 0);
    assert.equal(env.winTarget.listenerCount("pagehide", false), 0);
    activeCleanup = null;
  } finally {
    if (activeCleanup) activeCleanup();
  }
});
