import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { getShot, resolveBundleProfile } from "../lib/presets.js";
import { CAPTION_STYLES } from "../lib/profile-schema.js";
import { REPO_ROOT, flushAsync } from "./helpers/studio_test_helpers.js";
import { createMockElement, okJsonResponse } from "./helpers/studio_dom_harness.js";

test("Studio static assets - all scripts and HTML loaded by index.html obey strict CSP and < 500 lines", () => {
  const studioDir = path.join(REPO_ROOT, "sidecars", "studio");
  const indexHtml = fs.readFileSync(path.join(studioDir, "index.html"), "utf8");
  const loadedAssets = new Set(["index.html", "server.mjs", "handlers.mjs"]);
  for (const match of indexHtml.matchAll(/(?:src|href)="\/([^"?]+)"/g)) {
    const asset = match[1];
    if (asset === "preload.js" || asset === "icon.svg") continue;
    loadedAssets.add(asset);
  }

  for (const rel of loadedAssets) {
    const fullPath = path.join(studioDir, rel);
    assert.equal(fs.existsSync(fullPath), true, `Missing studio asset referenced by index.html: ${rel}`);
    const content = fs.readFileSync(fullPath, "utf8");
    const lineCount = content.split(/\r?\n/).length;
    assert.ok(lineCount < 500, `Expected ${rel} (${lineCount} lines) to be < 500 lines`);
    if (rel.endsWith(".js") || rel.endsWith(".mjs") || rel.endsWith(".html")) {
      assert.equal(/\.innerHTML\s*=/.test(content), false, `Forbidden innerHTML assignment in ${rel}`);
      assert.equal(/\.style\.cssText\s*=/.test(content), false, `Forbidden style.cssText assignment in ${rel}`);
    }
  }
});

test("VctStudioBrand - configurator renders pinned live intersection preview and 6 canonical sub-tabs", async () => {
  const doc = {
    readyState: "complete",
    activeElement: null,
    head: null,
    body: null,
    createElement(tag) { return createMockElement(tag, doc); },
    createElementNS(_ns, tag) { return createMockElement(tag, doc); },
    getElementById(id) { return id && doc.body ? doc.body.findAll((n) => n.id === id)[0] || null : null; },
    querySelector(sel) {
      const m = /^#(.+)$/.exec(sel);
      return m ? doc.getElementById(m[1]) : null;
    },
    addEventListener() {},
    removeEventListener() {}
  };
  doc.head = doc.createElement("head");
  doc.body = doc.createElement("body");
  const statusPill = doc.createElement("span"); statusPill.id = "brand-status-pill"; doc.body.append(statusPill);
  const sourceLabel = doc.createElement("span"); sourceLabel.id = "brand-source-label"; doc.body.append(sourceLabel);
  const specsPill = doc.createElement("span"); specsPill.id = "brand-specs-pill"; doc.body.append(specsPill);
  const cfgRoot = doc.createElement("div"); cfgRoot.id = "brand-configurator-root"; doc.body.append(cfgRoot);

  const sampleProfile = resolveBundleProfile("shorts-vertical");
  const sampleShot = getShot("word-screen");
  assert.ok(sampleShot, "Expected presets/shots/word-screen.json to exist");

  const sandbox = {
    window: null,
    document: doc,
    location: { origin: "http://127.0.0.1:8787", search: "" },
    URL, URLSearchParams, Headers, Date, Promise, Map, Set, Array, Object, String, Number, Boolean, Math, JSON,
    fetch: async () => okJsonResponse({
      ok: true,
      schemaVersion: 2,
      formats: [sampleProfile.format],
      builtinThemes: [sampleProfile.theme],
      installedThemes: [],
      mediums: [sampleProfile.medium],
      editorials: [sampleProfile.editorial],
      bundles: [{
        id: "shorts-vertical",
        name: sampleProfile.name,
        format: sampleProfile.format.id,
        theme: sampleProfile.theme.id,
        medium: sampleProfile.medium.id,
        editorial: sampleProfile.editorial.id
      }],
      shots: [sampleShot],
      bundledFonts: ["Inter", "JetBrains Mono"],
      captionStyles: [...CAPTION_STYLES],
      voices: [],
      profile: sampleProfile,
      activeBundle: "shorts-vertical",
      fontAuditSlots: [],
      fontFaceCss: ""
    })
  };
  sandbox.window = sandbox;
  const ctx = vm.createContext(sandbox);
  for (const script of ["theme-sync.js", "clipboard.js", "brand-preview.js", "brand-theme-panel.js", "brand-editorial-panel.js", "brand-configurator.js"]) {
    vm.runInContext(fs.readFileSync(path.join(REPO_ROOT, "sidecars", "studio", script), "utf8"), ctx, { filename: script });
  }

  assert.equal(typeof sandbox.VctBrandPreview?.renderIntersectionPreview, "function");
  assert.equal(typeof sandbox.VctBrandThemePanel?.renderThemePanel, "function");
  assert.equal(typeof sandbox.VctBrandEditorialPanel?.renderEditorialPanel, "function");
  assert.equal(typeof sandbox.VctStudioBrand?.render, "function");

  sandbox.VctStudioBrand.render(
    { configured: true, schemaVersion: 2, activeBundle: "shorts-vertical", source: "workspace-file", profile: sampleProfile },
    {
      workspaceKey: "/ws/test",
      buildUrl: (p) => p,
      apiFetch: sandbox.fetch,
      setStatusText() {},
      onRefreshRequested() {}
    }
  );
  await flushAsync();
  await flushAsync();

  assert.equal(statusPill.textContent, sampleProfile.name);
  const tabs = cfgRoot.findAll((n) => n.getAttribute("role") === "tab");
  assert.deepEqual(
    tabs.map((t) => t.textContent),
    ["Bundles", "Format", "Theme", "Medium & Motion", "Voice & Editorial", "Shot Recipes"]
  );
  assert.equal(tabs[0].getAttribute("aria-selected"), "true");

  // Pinned live intersection preview must appear above the tablist
  const wrap = cfgRoot.children[0];
  const tablistIdx = wrap.children.findIndex((c) => c.getAttribute("role") === "tablist");
  assert.ok(tablistIdx >= 2, "Expected save bar and pinned live intersection preview above tablist");

  // Switching across Format, Theme, Voice & Editorial, and Shot Recipes updates aria-selected
  for (const idx of [1, 2, 4, 5]) {
    tabs[idx].click();
    const updatedTabs = cfgRoot.findAll((n) => n.getAttribute("role") === "tab");
    assert.equal(updatedTabs[idx].getAttribute("aria-selected"), "true");
  }
});
