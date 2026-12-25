import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { formatToolResultMarkdown } from "../lib/format.js";
import {
  buildBrandCompositionVariables,
  buildHyperframesStarterHtml,
  exportHyperframesBrandTemplate,
  renderBrandCssVariables,
  renderCompositionVariablesAttribute
} from "../lib/hyperframes-variables.js";
import { VctStore } from "../lib/store.js";
import { createBrandTools } from "../lib/tools-brand.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLI_PATH = path.resolve(__dirname, "..", "tools", "node", "vct_cli.mjs");

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeSampleBrand(overrides = {}) {
  return {
    id: "editorial-test",
    name: "Editorial Test",
    resolution: "1080x1920",
    fps: 30,
    colors: {
      background: "#FAF9F5",
      surface: "#EFE9DE",
      primary: "#CC785C",
      accent: "#181715",
      text: "#141413",
      highlightBand: "rgba(204, 120, 92, 0.25)"
    },
    fonts: {
      heading: "EB Garamond",
      body: "Inter",
      mono: "JetBrains Mono"
    },
    captions: {
      enabled: true,
      highlightColor: "#F59E0B"
    },
    script: {
      language: "en-US"
    },
    ...overrides
  };
}

function decodeHtmlAttr(raw) {
  return raw
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
}

test("buildBrandCompositionVariables maps canonical colors, custom colors, caption highlight, and fonts", () => {
  const vars = buildBrandCompositionVariables(makeSampleBrand());
  const byId = Object.fromEntries(vars.map((v) => [v.id, v]));

  assert.equal(byId["color-ground"].type, "color");
  assert.equal(byId["color-ground"].default, "#FAF9F5");
  assert.equal(byId["color-surface"].default, "#EFE9DE");
  assert.equal(byId["color-primary"].default, "#CC785C");
  assert.equal(byId["color-accent"].default, "#181715");
  assert.equal(byId["color-ink"].default, "#141413");
  assert.equal(byId["color-highlight-band"].default, "rgba(204, 120, 92, 0.25)");
  assert.equal(byId["color-caption-highlight"].default, "#F59E0B");
  assert.equal(byId["font-display"].type, "string");
  assert.equal(byId["font-display"].default, "EB Garamond");
  assert.equal(byId["font-body"].default, "Inter");
  assert.equal(byId["font-mono"].default, "JetBrains Mono");

  const colorsOnly = buildBrandCompositionVariables(makeSampleBrand(), {
    includeFonts: false,
    includeCaptions: false
  });
  assert.ok(!colorsOnly.some((v) => v.id.startsWith("font-")));
  assert.ok(!colorsOnly.some((v) => v.id === "color-caption-highlight"));
});

test("buildBrandCompositionVariables and renderBrandCssVariables fail fast on invalid or unsafe inputs", () => {
  assert.throws(() => buildBrandCompositionVariables(null), TypeError);
  assert.throws(() => buildBrandCompositionVariables({ colors: "nope" }), TypeError);
  assert.throws(
    () => buildBrandCompositionVariables({ colors: { background: "#fff; background:url(x)" } }),
    TypeError
  );
  assert.throws(
    () => buildBrandCompositionVariables({ fonts: { heading: "Inter'; } body { display:none" } }),
    TypeError
  );
  assert.throws(
    () => buildBrandCompositionVariables({ colors: { "!!!": "#000000" } }),
    TypeError
  );
  assert.throws(() => renderBrandCssVariables([{ id: "BAD_ID", type: "color", default: "#fff" }]), TypeError);
});

test("renderCompositionVariablesAttribute and buildHyperframesStarterHtml escape entities and preserve HyperFrames contract", () => {
  const brand = makeSampleBrand();
  const vars = buildBrandCompositionVariables(brand);
  const attr = renderCompositionVariablesAttribute(vars);
  assert.ok(attr.startsWith("data-composition-variables='"));
  assert.ok(attr.endsWith("'"));

  const rawJson = decodeHtmlAttr(attr.slice("data-composition-variables='".length, -1));
  assert.deepEqual(JSON.parse(rawJson), vars);

  const html = buildHyperframesStarterHtml({
    brand,
    title: `Launch <Live> & 'Now'`,
    compositionId: "promo-main",
    durationSec: 12
  });

  assert.match(html, /^<!doctype html>/i);
  assert.match(html, /<html lang="en-US" data-composition-variables='/);
  assert.match(html, /data-composition-id="promo-main"/);
  assert.match(html, /data-duration="12"/);
  assert.match(html, /data-width="1080" data-height="1920"/);
  assert.match(html, /--color-ground:\s*#FAF9F5;/);
  assert.match(html, /--font-display:\s*"EB Garamond",\s*sans-serif;/);
  assert.match(html, /<div class="vct-bg" aria-hidden="true"><\/div>/);
  assert.match(html, /\.vct-bg\s*\{[^}]*background:\s*var\(--color-ground\)/);
  assert.match(html, /<title>Launch &lt;Live&gt; &amp; 'Now'<\/title>/);
  assert.match(html, /window\.__timelines\["promo-main"\]\s*=\s*gsap\.timeline\(\{\s*paused:\s*true\s*\}\)/);
});

test("exportHyperframesBrandTemplate rejects workspace escape, bad ids, and invalid dimensions", () => {
  const parent = makeTempDir("vct-hf-vars-");
  const dir = path.join(parent, "ws");
  fs.mkdirSync(dir, { recursive: true });
  try {
    const brand = makeSampleBrand();
    assert.throws(
      () => exportHyperframesBrandTemplate({ brand, cwd: dir, outPath: "../outside.html" }),
      /escapes workspace/i
    );
    assert.throws(
      () => exportHyperframesBrandTemplate({ brand, cwd: dir, compositionId: "123-bad" }),
      TypeError
    );
    assert.throws(
      () => exportHyperframesBrandTemplate({ brand, cwd: dir, durationSec: 0 }),
      TypeError
    );
    assert.throws(
      () => exportHyperframesBrandTemplate({ brand, cwd: dir, width: 1280 }),
      TypeError
    );

    const preview = exportHyperframesBrandTemplate({ brand, cwd: dir });
    assert.equal(preview.outPath, null);
    assert.equal(preview.width, 1080);
    assert.equal(preview.height, 1920);
    assert.ok(preview.variableCount >= 9);

    const written = exportHyperframesBrandTemplate({
      brand,
      cwd: dir,
      outPath: "scenes/index.html",
      title: "Demo"
    });
    assert.equal(written.outPath, path.join(dir, "scenes", "index.html"));
    assert.ok(fs.existsSync(written.outPath));
    assert.equal(fs.readFileSync(written.outPath, "utf8"), written.html);
  } finally {
    fs.rmSync(parent, { recursive: true, force: true });
  }
});

test("vct_brand export_hyperframes works via MCP tool handler and formatToolResult", async () => {
  const dir = makeTempDir("vct-hf-brand-");
  let store;
  try {
    store = new VctStore({ cwd: dir, dbPath: path.join(dir, ".vct", "vct.db"), globalDbPath: path.join(dir, "global.db") });
    const tools = createBrandTools({
      store,
      getCwd: () => dir,
      getSessionId: () => "test-session"
    });

    await assert.rejects(
      () => tools.vct_brand({ action: "export_hyperframes" }),
      /No brand design system configured/i
    );

    await tools.vct_brand({
      action: "init",
      templateId: "documentary",
      activeEngine: "hyperframes"
    });

    const exported = await tools.vct_brand({
      action: "export_hyperframes",
      outPath: "index.html",
      title: "Doc Film",
      compositionId: "film-root",
      durationSec: 15
    });

    assert.equal(exported.action, "export_hyperframes");
    assert.equal(exported.compositionId, "film-root");
    assert.equal(exported.width, 1920);
    assert.equal(exported.height, 1080);
    assert.ok(fs.existsSync(exported.outPath));

    const md = formatToolResultMarkdown("vct_brand", exported);
    assert.match(md, /## vct_brand \(HyperFrames Composition Variables\)/);
    assert.match(md, /`color-ground`/);
    assert.match(md, /`font-display`/);
  } finally {
    store?.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("vct CLI export-hyperframes writes starter HTML and supports --json", () => {
  const dir = makeTempDir("vct-hf-cli-");
  try {
    const brandPath = path.join(dir, "brand.json");
    fs.writeFileSync(brandPath, JSON.stringify(makeSampleBrand(), null, 2), "utf8");

    const stdout = execFileSync(
      process.execPath,
      [
        CLI_PATH,
        "export-hyperframes",
        "--brand",
        brandPath,
        "--cwd",
        dir,
        "--out",
        "index.html",
        "--title",
        "CLI Demo",
        "--composition-id",
        "cli-main",
        "--duration",
        "8",
        "--json"
      ],
      { encoding: "utf8" }
    );
    const payload = JSON.parse(stdout);
    assert.equal(payload.ok, true);
    assert.equal(payload.compositionId, "cli-main");
    assert.equal(payload.durationSec, 8);
    assert.ok(fs.existsSync(path.join(dir, "index.html")));
    assert.match(fs.readFileSync(path.join(dir, "index.html"), "utf8"), /data-composition-variables='/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
