import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveBundleProfile } from "../lib/presets.js";
import {
  BUNDLED_HYPERFRAMES_FONTS,
  assertCleanColor,
  buildBrandCompositionVariables,
  buildHyperframesStarterHtml,
  exportHyperframesBrandTemplate,
  renderBrandCssVariables,
  renderCompositionVariablesAttribute
} from "../lib/hyperframes-variables.js";
import {
  assertSafeFontFaceCss,
  isValidCssNamedColor,
  resolveRealContainedPath
} from "../lib/theme-css-guard.js";
import {
  ThemeParseError,
  normalizeCssColor,
  parseDesignMd,
  parseYamlFrontmatter
} from "../lib/theme-parser.js";
import {
  auditThemeFonts,
  fetchAllowlistedResource,
  resolveThemeFonts
} from "../lib/theme-fonts.js";
import {
  importLocalThemeFile,
  installTheme,
  listAwesomeDesignMdCatalog,
  validateThemeSlug
} from "../lib/theme-importer.js";

const WOFF2_VALID = Buffer.concat([Buffer.from([0x77, 0x4f, 0x46, 0x32]), Buffer.alloc(16, 0x01)]);

function withTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeMockResponse({ status = 200, body = "", contentType = "text/plain", headers = {} } = {}) {
  const buf = Buffer.isBuffer(body) ? body : Buffer.from(body, "utf8");
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        const lower = String(name).toLowerCase();
        if (lower === "content-type") return contentType;
        if (lower === "content-length") return String(buf.length);
        return headers[lower] ?? null;
      }
    },
    body: {
      getReader() {
        let sent = false;
        return {
          async read() {
            if (sent) return { done: true, value: undefined };
            sent = true;
            return { done: false, value: buf };
          },
          async cancel() {}
        };
      },
      async cancel() {}
    }
  };
}

test("hyperframes-variables - 18 bundled fonts, v2 profile/theme export, rejects v1, hex length rules", (t) => {
  assert.equal(BUNDLED_HYPERFRAMES_FONTS.length, 18);
  assert.equal(BUNDLED_HYPERFRAMES_FONTS.includes("Inter"), true);
  assert.equal(BUNDLED_HYPERFRAMES_FONTS.includes("JetBrains Mono"), true);

  const profile = resolveBundleProfile("dev-technical");
  const vars = buildBrandCompositionVariables(profile, { includeFormatMeta: true });
  assert.equal(Array.isArray(vars), true);
  assert.equal(vars.find((v) => v.id === "format-resolution")?.default, "1080x1920");
  assert.equal(vars.find((v) => v.id === "format-aspect-ratio")?.default, "9:16");
  assert.equal(vars.find((v) => v.id === "format-fps")?.default, 30);

  const themeOnlyVars = buildBrandCompositionVariables(profile.theme);
  assert.equal(Array.isArray(themeOnlyVars), true);
  assert.equal(themeOnlyVars.some((v) => v.id === "color-ground"), true);

  const css = renderBrandCssVariables(profile);
  assert.equal(css.includes("--color-ground:"), true);
  assert.equal(css.includes("--font-display:"), true);

  const attr = renderCompositionVariablesAttribute(vars);
  assert.equal(attr.startsWith("data-composition-variables='"), true);
  assert.equal(attr.includes("color-accent"), true);
  assert.throws(() => renderCompositionVariablesAttribute(profile), { name: "TypeError" });

  const ws = withTempDir(t, "vct-hv-export-");
  const exported = exportHyperframesBrandTemplate({
    profile,
    cwd: ws,
    outPath: "scenes/brand-vars.html",
    compositionId: "promo-main"
  });
  assert.equal(exported.width, 1080);
  assert.equal(exported.height, 1920);
  assert.equal(exported.fps, 30);
  assert.equal(fs.existsSync(exported.outPath), true);
  const html = buildHyperframesStarterHtml({ profile, compositionId: "promo-main" });
  assert.equal(html.includes('id="root" data-composition-id="promo-main"'), true);

  // Reject v1 profile
  assert.throws(
    () => buildBrandCompositionVariables({ schemaVersion: 1, colors: {} }),
    { name: "TypeError" }
  );

  // Accept 3/4/6/8-digit hex, reject 5/7-digit hex
  assert.equal(assertCleanColor("#abc", "c"), "#abc");
  assert.equal(assertCleanColor("#abcd", "c"), "#abcd");
  assert.equal(assertCleanColor("#112233", "c"), "#112233");
  assert.equal(assertCleanColor("#112233ff", "c"), "#112233ff");
  assert.throws(() => assertCleanColor("#12345", "c"), { name: "TypeError" });
  assert.throws(() => assertCleanColor("#1234567", "c"), { name: "TypeError" });
});

test("theme-css-guard - assertSafeFontFaceCss, CSS Color Level 4 names, and resolveRealContainedPath", (t) => {
  const validCss = `@font-face {\n  font-family: "Expression Serif";\n  font-style: normal;\n  font-weight: 400;\n  font-display: swap;\n  unicode-range: U+0000-00FF;\n  src: url("/api/fonts/expression-serif-normal-400-abcd1234.woff2") format("woff2");\n}`;
  assert.equal(assertSafeFontFaceCss(validCss), validCss);

  for (const bad of [
    `@import url("https://evil.example/x.css");`,
    `body { color: red; }`,
    `/* comment */ @font-face { font-family: "A"; src: url("/a.woff2") format("woff2"); }`,
    `@font-face { font-family: "A"; src: url("https://evil.example/a.woff2") format("woff2"); }`,
    `@font-face { font-family: "A"; src: url("/api/../secret.woff2") format("woff2"); }`
  ]) {
    assert.throws(() => assertSafeFontFaceCss(bad), Error, `Expected reject for CSS: ${bad}`);
  }

  assert.equal(isValidCssNamedColor("rebeccapurple"), true);
  assert.equal(isValidCssNamedColor("transparent"), true);
  assert.equal(isValidCssNamedColor("cream"), false);
  assert.equal(isValidCssNamedColor("charcoal"), false);
  assert.throws(() => normalizeCssColor("cream"), (err) => err instanceof ThemeParseError && err.code === "INVALID_COLOR");
  assert.throws(() => normalizeCssColor("charcoal"), (err) => err instanceof ThemeParseError && err.code === "INVALID_COLOR");
  assert.equal(normalizeCssColor("#112233"), "#112233");
  assert.throws(() => normalizeCssColor("#12345"), ThemeParseError);

  const root = withTempDir(t, "vct-css-contain-");
  const ws = path.join(root, "ws");
  const sibling = path.join(root, "ws-evil");
  fs.mkdirSync(ws, { recursive: true });
  fs.mkdirSync(sibling, { recursive: true });
  assert.equal(resolveRealContainedPath(ws, path.join(ws, "a", "b.txt")).endsWith(path.join("a", "b.txt")), true);
  assert.throws(() => resolveRealContainedPath(ws, path.join(sibling, "leak.txt")), Error);
  assert.throws(() => resolveRealContainedPath(ws, path.join(ws, "..", "escape.txt")), Error);

  // Symlink escape and symlink-target rejection
  const outsideFile = path.join(sibling, "secret.txt");
  fs.writeFileSync(outsideFile, "secret", "utf8");
  const insideFile = path.join(ws, "real.txt");
  fs.writeFileSync(insideFile, "ok", "utf8");
  const escapeLink = path.join(ws, "escape-dir");
  const targetLink = path.join(ws, "link-to-real.txt");
  const symlinkSkips = [];
  let symlinksCreated = false;
  try {
    fs.symlinkSync(sibling, escapeLink, process.platform === "win32" ? "junction" : "dir");
    symlinksCreated = true;
  } catch (err) {
    if (err?.code !== "EPERM" && err?.code !== "EACCES") throw err;
  }
  if (symlinksCreated) {
    assert.throws(() => resolveRealContainedPath(ws, path.join(escapeLink, "secret.txt")), Error);
  } else {
    symlinkSkips.push("directory symlink/junction");
  }
  let fileLinkCreated = false;
  try {
    fs.symlinkSync(insideFile, targetLink, "file");
    fileLinkCreated = true;
  } catch (err) {
    if (err?.code !== "EPERM" && err?.code !== "EACCES") throw err;
  }
  if (fileLinkCreated) {
    assert.throws(
      () => resolveRealContainedPath(ws, targetLink, { rejectSymlinkTarget: true, label: "symlink target" }),
      /symlink/i
    );
  } else {
    symlinkSkips.push("file symlink");
  }
  if (symlinkSkips.length > 0) {
    t.skip(`Symlink creation not permitted (EPERM/EACCES): ${symlinkSkips.join(", ")}`);
  }
});

test("theme-parser - single-pass YAML unescape with null prototype and Foreground -> text mapping", () => {
  const md = `---\nname: "Line\\\\nBreak"\ncolors:\n  background: "#0B0F19"\n  accent: "#38BDF8"\n---\nBody`;
  const parsedYaml = parseYamlFrontmatter(md);
  assert.equal(Object.getPrototypeOf(parsedYaml.data), null);
  assert.equal(Object.getPrototypeOf(parsedYaml.data.colors), null);
  // Single-pass unescape: \\n becomes literal backslash + n, NOT a newline
  assert.equal(parsedYaml.data.name, "Line\\nBreak");

  const designMd = [
    "# Acme Brand Design",
    "## Colors",
    "- Background: #0B0F19",
    "- Surface: #161B26",
    "- Foreground: #FFFFFF",
    "- Primary: #2563EB",
    "- Accent: #2DD4BF",
    "## Typography",
    "- Heading: Inter",
    "- Body: Inter",
    "- Mono: JetBrains Mono"
  ].join("\n");
  const parsed = parseDesignMd(designMd, { id: "acme" });
  assert.equal(parsed.theme.colors.text, "#FFFFFF");
  assert.equal(parsed.theme.colors.background, "#0B0F19");
  assert.equal(parsed.confidence, "high");
});

test("theme-fonts - streaming abort calls reader.cancel(), WOFF2 magic-byte check, Geist vs geist-mono- no collision", async (t) => {
  let cancelCalled = false;
  const mockAbortFetch = async (_url, { signal }) => ({
    ok: true,
    status: 200,
    headers: { get: () => "text/css" },
    body: {
      getReader() {
        let count = 0;
        return {
          async read() {
            count += 1;
            if (count === 1) {
              return new Promise((resolve) => {
                const timer = setTimeout(() => resolve({ done: false, value: Buffer.from("chunk") }), 500);
                signal.addEventListener("abort", () => {
                  clearTimeout(timer);
                  resolve({ done: false, value: Buffer.from("late") });
                }, { once: true });
              });
            }
            return { done: true, value: undefined };
          },
          async cancel() { cancelCalled = true; }
        };
      }
    }
  });

  await assert.rejects(
    () => fetchAllowlistedResource("https://fonts.googleapis.com/css2?family=Inter", {
      allowedHosts: ["fonts.googleapis.com"],
      maxBytes: 1024,
      fetchImpl: mockAbortFetch,
      timeoutMs: 25
    }),
    /timed out/i
  );
  assert.equal(cancelCalled, true);

  // Geist vs geist-mono- no collision
  const ws = withTempDir(t, "vct-font-geist-");
  const fontsDir = path.join(ws, "assets", "fonts");
  fs.mkdirSync(fontsDir, { recursive: true });
  fs.writeFileSync(path.join(fontsDir, "geist-mono-normal-400-12345678.woff2"), WOFF2_VALID);
  const audited = auditThemeFonts({ heading: "Geist", body: "Inter", mono: "Geist Mono" }, { workspaceDir: ws });
  const headingSlot = audited.find((s) => s.role === "heading");
  const monoSlot = audited.find((s) => s.role === "mono");
  assert.equal(headingSlot.status, "missing");
  assert.deepEqual(headingSlot.localFiles, []);
  assert.equal(monoSlot.status, "downloaded");
  assert.deepEqual(monoSlot.localFiles, ["geist-mono-normal-400-12345678.woff2"]);

  // WOFF2 magic-byte validation rejects non-WOFF2 payload in strictDownload mode
  const badFontFetch = async (url) => {
    if (String(url).startsWith("https://fonts.googleapis.com/")) {
      return makeMockResponse({
        contentType: "text/css",
        body: `@font-face { font-family: "FakeFont"; font-weight: 400; font-style: normal; src: url(https://fonts.gstatic.com/s/fake/v1/abc.woff2) format("woff2"); }`
      });
    }
    return makeMockResponse({ contentType: "font/woff2", body: Buffer.from("NOT_A_WOFF2_FILE") });
  };
  await assert.rejects(
    () => resolveThemeFonts(
      { fonts: { heading: "FakeFont", body: "Inter", mono: "JetBrains Mono" } },
      { mode: "download", workspaceDir: ws, fetchImpl: badFontFetch, strictDownload: true }
    ),
    /WOFF2/i
  );

  // Valid WOFF2 succeeds
  const okFontFetch = async (url) => {
    if (String(url).startsWith("https://fonts.googleapis.com/")) {
      return makeMockResponse({
        contentType: "text/css",
        body: `@font-face { font-family: "FakeFont"; font-weight: 400; font-style: normal; src: url(https://fonts.gstatic.com/s/fake/v1/abc.woff2) format("woff2"); }`
      });
    }
    return makeMockResponse({ contentType: "font/woff2", body: WOFF2_VALID });
  };
  const resolved = await resolveThemeFonts(
    { fonts: { heading: "FakeFont", body: "Inter", mono: "JetBrains Mono" } },
    { mode: "download", workspaceDir: ws, fetchImpl: okFontFetch, strictDownload: true }
  );
  assert.equal(resolved.fontAudit.status, "downloaded");
  assert.equal(resolved.fontAudit.downloadedFiles.length, 1);
});

test("theme-importer - dotted slug, API 429 README fallback + cache hit, low-confidence gate, fontMode cache, and local traversal rejection", async (t) => {
  // Dotted slug validation
  assert.equal(validateThemeSlug("linear.app"), "linear.app");
  for (const badSlug of ["../bad", "a..b", "foo.", "sub/dir", ""]) {
    assert.throws(() => validateThemeSlug(badSlug), { name: "TypeError" });
  }

  const root = withTempDir(t, "vct-importer-");
  const ws = path.join(root, "ws");
  const cacheDbPath = path.join(root, "cache.db");
  fs.mkdirSync(ws, { recursive: true });

  // API 429 -> README fallback -> SQLite runtime_cache hit
  let fetchCalls = 0;
  const catalogFetch = async (url) => {
    fetchCalls += 1;
    if (String(url).includes("api.github.com")) {
      return makeMockResponse({ status: 429, body: "rate limited" });
    }
    return makeMockResponse({
      contentType: "text/plain",
      body: "See design-md/linear.app/DESIGN.md and design-md/stripe/DESIGN.md"
    });
  };
  const cat1 = await listAwesomeDesignMdCatalog({ fetchImpl: catalogFetch, cacheOptions: { dbPath: cacheDbPath } });
  assert.equal(cat1.sourceUsed, "readme-fallback");
  assert.equal(cat1.fromCache, false);
  assert.deepEqual(cat1.items.map((x) => x.slug), ["linear.app", "stripe"]);
  assert.equal(fetchCalls, 2);

  const cat2 = await listAwesomeDesignMdCatalog({ fetchImpl: catalogFetch, cacheOptions: { dbPath: cacheDbPath } });
  assert.equal(cat2.fromCache, true);
  assert.equal(cat2.sourceUsed, "cache");
  assert.equal(fetchCalls, 2);

  // Low-confidence DESIGN.md gate makes ZERO font fetches and ZERO disk writes
  const lowMd = "# Minimal\n\nNo colors or font specifications at all.";
  let lowFetchCount = 0;
  const lowFetch = async (url) => {
    lowFetchCount += 1;
    assert.equal(String(url).includes("fonts.googleapis.com"), false);
    return makeMockResponse({ contentType: "text/plain", body: lowMd });
  };
  const lowRes = await installTheme({
    source: "awesome-design-md",
    slug: "linear.app",
    workspaceDir: ws,
    fetchImpl: lowFetch,
    cacheOptions: { dbPath: cacheDbPath }
  });
  assert.equal(lowRes.needsConfirmation, true);
  assert.equal(lowFetchCount, 1);
  assert.equal(fs.existsSync(path.join(ws, ".vct", "themes", "linear.app.json")), false);

  // High-confidence install with fontMode cache check
  const highMd = "# Linear App\n- Background: #0A0B0E\n- Surface: #14171F\n- Foreground: #F4F5F8\n- Primary: #5E6AD2\n- Accent: #38BDF8\n- Heading: Inter\n- Body: Inter\n- Mono: JetBrains Mono";
  const highRes1 = await installTheme({
    source: "awesome-design-md",
    slug: "stripe",
    fontMode: "map",
    workspaceDir: ws,
    fetchImpl: async () => makeMockResponse({ contentType: "text/plain", body: highMd }),
    cacheOptions: { dbPath: cacheDbPath }
  });
  assert.equal(Boolean(highRes1.fromInstalled), false);
  assert.equal(fs.existsSync(path.join(ws, ".vct", "themes", "stripe.json")), true);

  const highResCached = await installTheme({
    source: "awesome-design-md",
    slug: "stripe",
    fontMode: "map",
    workspaceDir: ws,
    fetchImpl: async () => { throw new Error("should not refetch on matching fontMode"); },
    cacheOptions: { dbPath: cacheDbPath }
  });
  assert.equal(highResCached.fromInstalled, true);

  // Different fontMode bypasses installed cache
  const highResDifferentMode = await installTheme({
    source: "awesome-design-md",
    slug: "stripe",
    fontMode: "passthrough",
    workspaceDir: ws,
    fetchImpl: async () => makeMockResponse({ contentType: "text/plain", body: highMd }),
    cacheOptions: { dbPath: cacheDbPath }
  });
  assert.equal(Boolean(highResDifferentMode.fromInstalled), false);
  assert.equal(highResDifferentMode.fontAudit.mode, "passthrough");

  // importLocalThemeFile rejects traversal and non-.md
  const outsideMd = path.join(root, "outside.md");
  fs.writeFileSync(outsideMd, highMd, "utf8");
  assert.throws(() => importLocalThemeFile(ws, "../outside.md"), Error);
  const badExt = path.join(ws, "theme.txt");
  fs.writeFileSync(badExt, highMd, "utf8");
  assert.throws(() => importLocalThemeFile(ws, "theme.txt"), { name: "TypeError" });
});
