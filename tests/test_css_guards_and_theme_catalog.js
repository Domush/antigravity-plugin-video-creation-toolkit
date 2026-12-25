import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { toColorVarSlug } from "../lib/color-tokens.js";
import {
  UNSAFE_CSS_VALUE_RE,
  buildBrandCompositionVariables,
  exportHyperframesBrandTemplate,
  renderBrandCssVariables
} from "../lib/hyperframes-variables.js";
import { LibraryValidationError, validateProfileOverrides } from "../lib/library-schema.js";
import { resolveBundleProfile } from "../lib/presets.js";
import {
  CAPTION_POSITIONS,
  ProfileValidationError,
  validateThemeAxis
} from "../lib/profile-schema.js";
import { listAwesomeDesignMdCatalog } from "../lib/theme-catalog.js";
import { UNSAFE_CSS_FUNC_RE } from "../lib/theme-css-guard.js";
import * as themeImporter from "../lib/theme-importer.js";
import {
  applyThemeToOverrides,
  importLocalThemeFile,
  listInstalledThemes
} from "../lib/theme-importer.js";
import {
  EXTENDED_CUSTOM_COLOR_KEYS,
  EXTENDED_V1_COLORS,
  makeMinimalThemeAxis,
  withOwnProperty
} from "./helpers/v1_profile_fixture.js";

function withTempDir(t, prefix = "vct-css-theme-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function makeMockResponse({ status = 200, body = "", contentType = "text/plain" } = {}) {
  const buf = Buffer.from(body, "utf8");
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get(name) {
        const lower = String(name).toLowerCase();
        if (lower === "content-type") return contentType;
        if (lower === "content-length") return String(buf.length);
        return null;
      }
    },
    body: {
      getReader() {
        let done = false;
        return {
          async read() {
            if (done) return { done: true, value: undefined };
            done = true;
            return { done: false, value: buf };
          },
          async cancel() {}
        };
      }
    }
  };
}

function makeNoopReadCacheDb() {
  return {
    prepare() {
      return { get: () => undefined, all: () => [], run: () => ({ changes: 1 }) };
    }
  };
}

test("hyperframes-variables - custom camelCase color tokens export as --color-<kebab>", () => {
  const theme = makeMinimalThemeAxis({ colors: { ...EXTENDED_V1_COLORS } });
  const vars = buildBrandCompositionVariables(theme);
  const byId = new Map(vars.map((v) => [v.id, v]));

  assert.equal(byId.get("color-ground").default, EXTENDED_V1_COLORS.background);
  assert.equal(byId.get("color-ink").default, EXTENDED_V1_COLORS.text);
  for (const key of EXTENDED_CUSTOM_COLOR_KEYS) {
    const id = `color-${toColorVarSlug(key)}`;
    assert.equal(byId.has(id), true, `Missing variable ${id} for color key ${key}`);
    assert.equal(byId.get(id).type, "color");
    assert.equal(byId.get(id).default, EXTENDED_V1_COLORS[key]);
  }
  assert.equal(byId.get("color-accent-pass").label, "Accent Pass");
  assert.equal(byId.get("color-background-deep").label, "Background Deep");
  assert.equal(byId.get("color-text-secondary").label, "Text Secondary");

  const css = renderBrandCssVariables(vars);
  assert.ok(css.includes("  --color-accent-pass: #16a34a;"));
  assert.ok(css.includes("  --color-background-deep: #0b1020;"));
  assert.ok(css.includes("  --color-caution-text: #92400e;"));
  assert.ok(css.includes("  --color-ink-dark: #0f172a;"));
  assert.ok(css.includes("  --color-indigo: #4f46e5;"));
  assert.ok(css.includes("  --color-teal: #0d9488;"));
  assert.ok(css.includes("  --color-update: #0284c7;"));
});

test("hyperframes-variables - invalid, reserved, colliding, and prototype color keys fail even when null or undefined", () => {
  const badColorCases = [
    [withOwnProperty({}, "__proto__", null), 'theme.colors.__proto__: disallowed prototype key "__proto__"'],
    [withOwnProperty({}, "__proto__", undefined), 'theme.colors.__proto__: disallowed prototype key "__proto__"'],
    [{ constructor: null }, 'theme.colors.constructor: disallowed prototype key "constructor"'],
    [{ prototype: undefined }, 'theme.colors.prototype: disallowed prototype key "prototype"'],
    [{ toString: null }, 'theme.colors.toString: disallowed Object.prototype color key "toString"'],
    [{ ground: undefined }, 'theme.colors.ground: custom color key "ground" collides with "background" on CSS variable "--color-ground"'],
    [{ ink: null }, 'theme.colors.ink: custom color key "ink" collides with "text" on CSS variable "--color-ink"'],
    [{ captionHighlight: undefined }, 'theme.colors.captionHighlight: custom color key "captionHighlight" collides with "captions.highlightColor" on CSS variable "--color-caption-highlight"'],
    [{ "bad-key": null }, 'theme.colors.bad-key: invalid custom color key "bad-key"'],
    [{ AccentPass: undefined }, 'theme.colors.AccentPass: invalid custom color key "AccentPass"'],
    [{ accentPass: "#16a34a", accentPASS: undefined }, 'theme.colors.accentPASS: color key "accentPASS" collides with "accentPass" on CSS variable "--color-accent-pass"'],
    [{ accentPass: "#16a34a", accentPASS: null }, 'theme.colors.accentPASS: color key "accentPASS" collides with "accentPass" on CSS variable "--color-accent-pass"']
  ];
  for (const [colors, expected] of badColorCases) {
    assert.throws(
      () => buildBrandCompositionVariables(makeMinimalThemeAxis({ colors })),
      (err) => err instanceof TypeError && err.message.includes(expected),
      `Expected TypeError containing ${expected}`
    );
  }
});

test("css guards - all 3 guards block -moz-binding/behavior directives while allowing scroll-behavior", () => {
  const forbidden = [
    "-moz-binding: x",
    "a -moz-binding: x",
    "behavior: x",
    "BEHAVIOR : x",
    "url(https://evil.example/x.css)"
  ];
  const allowed = [
    "scroll-behavior: smooth",
    "overscroll-behavior: contain"
  ];

  for (const sample of forbidden) {
    assert.equal(UNSAFE_CSS_FUNC_RE.test(sample), true, `UNSAFE_CSS_FUNC_RE must reject "${sample}"`);
    assert.equal(UNSAFE_CSS_VALUE_RE.test(sample), true, `UNSAFE_CSS_VALUE_RE must reject "${sample}"`);
    assert.throws(
      () => validateThemeAxis(makeMinimalThemeAxis({ surfaces: { elevation: "flat", backdrop: sample, grainOpacity: 0 } }), "css-guard"),
      (err) => err instanceof ProfileValidationError && err.code === "UNSAFE_VALUE",
      `SAFE_CSS_FORBIDDEN_RE must reject "${sample}"`
    );
  }

  for (const sample of allowed) {
    assert.equal(UNSAFE_CSS_FUNC_RE.test(sample), false, `UNSAFE_CSS_FUNC_RE must allow "${sample}"`);
    assert.equal(UNSAFE_CSS_VALUE_RE.test(sample), false, `UNSAFE_CSS_VALUE_RE must allow "${sample}"`);
    const validated = validateThemeAxis(
      makeMinimalThemeAxis({ surfaces: { elevation: "flat", backdrop: sample, grainOpacity: 0 } }),
      "css-guard-allow"
    );
    assert.equal(validated.surfaces.backdrop, sample);
  }
});

test("hyperframes-variables - exportHyperframesBrandTemplate embeds precomputed attribute and css verbatim", () => {
  const fontFaceCss = '@font-face { font-family: "DemoSans"; src: url("./fonts/demo.woff2") format("woff2"); font-display: swap; }';
  const theme = makeMinimalThemeAxis({ colors: { ...EXTENDED_V1_COLORS } });
  const exported = exportHyperframesBrandTemplate({
    theme,
    title: "Verbatim Check",
    compositionId: "verbatimMain",
    durationSec: 12,
    fontFaceCss
  });
  assert.ok(exported.html.includes(`<html lang="en" ${exported.attribute}>`));
  const indentedCss = exported.css.split("\n").map((l) => (l ? `      ${l}` : "")).join("\n");
  assert.ok(exported.html.includes(indentedCss));
  assert.equal(exported.css.startsWith(fontFaceCss), true);
  assert.equal(exported.variableCount, exported.variables.length);
});

test("theme-importer - CAPTION_POSITIONS parity and single source of truth", () => {
  assert.equal(Object.hasOwn(themeImporter, "CAPTION_POSITIONS"), false);
  assert.equal(themeImporter.CAPTION_POSITIONS, undefined);
  assert.equal(CAPTION_POSITIONS.includes("safe-lower"), true);
  assert.equal(CAPTION_POSITIONS.includes("middle-left"), false);

  const installed = { theme: makeMinimalThemeAxis() };
  const ok = applyThemeToOverrides(installed, { captions: { position: "safe-lower" } });
  assert.equal(ok.theme.captions.position, "safe-lower");

  assert.throws(
    () => applyThemeToOverrides(installed, { captions: { position: "middle-left" } }),
    (err) => err instanceof TypeError && err.message.includes("safe-lower")
  );
});

test("theme-importer - applyThemeToOverrides guards all 5 sections, unsafe keys, empties, and undefined", () => {
  const baseInstalled = { theme: makeMinimalThemeAxis() };

  // Non-object base theme sections must fail fast for all 5 sections.
  for (const section of ["colors", "fonts", "captions", "borders", "surfaces"]) {
    const broken = { theme: makeMinimalThemeAxis({ [section]: null }) };
    assert.throws(
      () => applyThemeToOverrides(broken, { [section]: {} }),
      (err) => err instanceof TypeError && err.message.includes(`installedTheme.theme.${section} must be a plain object`)
    );
  }

  // Reject unsafe and unknown override keys at top-level and inside subsections.
  assert.throws(
    () => applyThemeToOverrides(baseInstalled, withOwnProperty({}, "__proto__", {})),
    (err) => err instanceof TypeError && err.message.includes('disallowed prototype key "__proto__"')
  );
  assert.throws(
    () => applyThemeToOverrides(baseInstalled, { unknownTop: true }),
    (err) => err instanceof TypeError && err.message.includes('unsupported override key "unknownTop"')
  );
  for (const [section, badKey] of [
    ["fonts", "extraFont"],
    ["captions", "enabled"],
    ["borders", "shadow"],
    ["surfaces", "blur"]
  ]) {
    assert.throws(
      () => applyThemeToOverrides(baseInstalled, { [section]: { [badKey]: "x" } }),
      (err) => err instanceof TypeError && err.message.includes(`unsupported override key "${badKey}"`)
    );
    assert.throws(
      () => applyThemeToOverrides(baseInstalled, { [section]: withOwnProperty({}, "constructor", "x") }),
      (err) => err instanceof TypeError && err.message.includes('disallowed prototype key "constructor"')
    );
  }

  // Reject explicit empty/whitespace/non-string name and description.
  for (const field of ["name", "description"]) {
    for (const bad of ["", "   ", 123, null]) {
      assert.throws(
        () => applyThemeToOverrides(baseInstalled, { [field]: bad }),
        (err) => err instanceof TypeError && err.message.includes(`overrides.${field}`)
      );
    }
  }

  // Explicit undefined is skipped consistently across all 5 sections without mutating base values.
  const preserved = applyThemeToOverrides(baseInstalled, {
    colors: { primary: undefined, accentPass: undefined },
    fonts: { heading: undefined, body: undefined, mono: undefined },
    captions: { style: undefined, highlightColor: undefined, position: undefined, maxWordsPerLine: undefined },
    borders: { radius: undefined, width: undefined, style: undefined },
    surfaces: { elevation: undefined, backdrop: undefined, grainOpacity: undefined }
  });
  assert.deepEqual(preserved.theme, baseInstalled.theme);

  // Invalid color keys must still fail even when their value is undefined.
  for (const [badColors, expected] of [
    [withOwnProperty({}, "__proto__", undefined), 'overrides.colors.__proto__: disallowed prototype key "__proto__"'],
    [{ ground: undefined }, 'overrides.colors.ground: custom color key "ground" collides with "background" on CSS variable "--color-ground"'],
    [{ "bad-color": undefined }, 'overrides.colors.bad-color: invalid custom color key "bad-color"'],
    [{ accentPass: "#16a34a", accentPASS: undefined }, 'overrides.colors.accentPASS: color key "accentPASS" collides with "accentPass" on CSS variable "--color-accent-pass"']
  ]) {
    assert.throws(
      () => applyThemeToOverrides(baseInstalled, { colors: badColors }),
      (err) => err instanceof TypeError && err.message.includes(expected)
    );
  }
});

test("theme-importer - importLocalThemeFile rejects explicit empty options.slug and options.name", (t) => {
  const dir = withTempDir(t);
  const mdPath = path.join(dir, "custom.md");
  fs.writeFileSync(mdPath, "# Custom Theme\n\n- Background: #0f172a\n- Text: #f8fafc\n", "utf8");

  for (const [opts, expected] of [
    [{ slug: "" }, 'Invalid theme slug ""'],
    [{ slug: "   " }, 'Invalid theme slug "   "'],
    [{ name: "" }, "options.name must be a non-empty string"],
    [{ name: "   " }, "options.name must be a non-empty string"],
    [{ name: 42 }, "options.name must be a non-empty string"]
  ]) {
    assert.throws(
      () => importLocalThemeFile(dir, "custom.md", opts),
      (err) => err instanceof TypeError && err.message.includes(expected)
    );
  }

  const ok = importLocalThemeFile(dir, "custom.md", { slug: undefined, name: undefined });
  assert.equal(ok.slug, "custom");
  assert.equal(ok.source, "local");
});

test("theme-importer - listInstalledThemes isolates SyntaxError/ENOENT, rethrows EACCES and caller onWarning error", (t) => {
  const dir = withTempDir(t);
  const themesDir = path.join(dir, ".vct", "themes");
  fs.mkdirSync(themesDir, { recursive: true });
  const goodRecord = { slug: "good", theme: makeMinimalThemeAxis() };
  fs.writeFileSync(path.join(themesDir, "good.json"), JSON.stringify(goodRecord), "utf8");
  fs.writeFileSync(path.join(themesDir, "bad.json"), "{not-valid-json", "utf8");

  const warnings = [];
  const listed = listInstalledThemes(dir, { onWarning: (msg) => warnings.push(msg) });
  assert.equal(listed.length, 1);
  assert.equal(listed[0].slug, "good");
  assert.equal(warnings.length, 1);
  assert.ok(warnings[0].includes('bad.json'));

  // Caller SyntaxError thrown from onWarning must propagate unmodified and not be caught by read try/catch.
  const callerBoom = new SyntaxError("caller-onWarning-sentinel");
  let callCount = 0;
  assert.throws(
    () => listInstalledThemes(dir, {
      onWarning: () => {
        callCount += 1;
        throw callerBoom;
      }
    }),
    (err) => err === callerBoom
  );
  assert.equal(callCount, 1);

  // ENOENT race during readFileSync is skipped with warning; EACCES is rethrown without calling onWarning.
  fs.unlinkSync(path.join(themesDir, "bad.json"));
  const vanishedPath = path.join(themesDir, "vanished.json");
  fs.writeFileSync(vanishedPath, JSON.stringify(goodRecord), "utf8");
  const origReadFileSync = fs.readFileSync;
  fs.readFileSync = function patchedRead(target, ...rest) {
    if (target === vanishedPath) {
      const err = new Error("ENOENT vanished");
      err.code = "ENOENT";
      throw err;
    }
    return origReadFileSync.call(this, target, ...rest);
  };
  const enoentWarnings = [];
  try {
    const res = listInstalledThemes(dir, { onWarning: (msg) => enoentWarnings.push(msg) });
    assert.equal(res.length, 1);
    assert.equal(res[0].slug, "good");
    assert.equal(enoentWarnings.length, 1);
    assert.ok(enoentWarnings[0].includes("vanished.json"));
  } finally {
    fs.readFileSync = origReadFileSync;
  }

  let eaccesWarnCalls = 0;
  fs.readFileSync = function patchedReadEacces(target, ...rest) {
    if (target === vanishedPath) {
      const err = new Error("EACCES denied");
      err.code = "EACCES";
      throw err;
    }
    return origReadFileSync.call(this, target, ...rest);
  };
  try {
    assert.throws(
      () => listInstalledThemes(dir, { onWarning: () => { eaccesWarnCalls += 1; } }),
      (err) => err.code === "EACCES" && err.message.includes("EACCES denied")
    );
  } finally {
    fs.readFileSync = origReadFileSync;
  }
  assert.equal(eaccesWarnCalls, 0);
});

test("theme-catalog - listAwesomeDesignMdCatalog preserves write cache errors, timeoutMs TypeError, and string apiErr", async () => {
  // 1. writeCatalogCache error must propagate and must NOT trigger README fallback.
  let apiCalls = 0;
  const readOnlyCacheDb = {
    prepare(sql) {
      if (/^\s*SELECT/i.test(sql)) {
        return { get: () => undefined };
      }
      throw new Error("SQLITE_READONLY: attempt to write a readonly database");
    }
  };
  await assert.rejects(
    () => listAwesomeDesignMdCatalog({
      forceRefresh: true,
      cacheOptions: { db: readOnlyCacheDb },
      fetchImpl: async () => {
        apiCalls += 1;
        return makeMockResponse({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([{ type: "dir", name: "linear" }])
        });
      }
    }),
    /SQLITE_READONLY/
  );
  assert.equal(apiCalls, 1);

  // 2. Invalid timeoutMs TypeError must NOT fall back to README and must make 0 fetch calls.
  for (const badTimeout of [0, -1, Number.NaN, "100"]) {
    let calls = 0;
    await assert.rejects(
      () => listAwesomeDesignMdCatalog({
        forceRefresh: true,
        timeoutMs: badTimeout,
        cacheOptions: { db: makeNoopReadCacheDb() },
        fetchImpl: async () => {
          calls += 1;
          return makeMockResponse({ status: 200, body: "[]" });
        }
      }),
      (err) => err instanceof TypeError && err.message.includes("timeoutMs")
    );
    assert.equal(calls, 0);
  }

  // 3. Thrown non-Error string apiErr is normalized into apiWarning on README fallback.
  const fetchedUrls = [];
  const fallbackResult = await listAwesomeDesignMdCatalog({
    forceRefresh: true,
    cacheOptions: { db: makeNoopReadCacheDb() },
    fetchImpl: async (url) => {
      fetchedUrls.push(String(url));
      if (String(url).includes("api.github.com")) {
        throw "raw-network-string-failure";
      }
      return makeMockResponse({
        status: 200,
        body: "See design-md/stripe/DESIGN.md and design-md/linear/DESIGN.md"
      });
    }
  });
  assert.equal(fetchedUrls.length, 2);
  assert.equal(fallbackResult.sourceUsed, "readme-fallback");
  assert.equal(fallbackResult.apiWarning, "raw-network-string-failure");
  assert.deepEqual(fallbackResult.items.map((i) => i.slug), ["linear", "stripe"]);

  // 4. Empty README fallback error preserves normalized string apiErr.
  await assert.rejects(
    () => listAwesomeDesignMdCatalog({
      forceRefresh: true,
      cacheOptions: { db: makeNoopReadCacheDb() },
      fetchImpl: async (url) => {
        if (String(url).includes("api.github.com")) throw "string-boom";
        return makeMockResponse({ status: 200, body: "no design links here" });
      }
    }),
    (err) => err.message.includes("string-boom") && err.message.includes("found no valid slugs")
  );
});

test("presets & library-schema - unsafe key checks and empty plain object stripping", () => {
  assert.throws(
    () => resolveBundleProfile("creator", withOwnProperty({}, "__proto__", {})),
    (err) => err instanceof ProfileValidationError && err.code === "UNSAFE_KEY"
  );
  assert.throws(
    () => resolveBundleProfile("creator", { name: "   " }),
    (err) => err instanceof ProfileValidationError && err.code === "INVALID_FIELD"
  );
  assert.throws(
    () => resolveBundleProfile("creator", { activeBundle: "" }),
    (err) => err instanceof ProfileValidationError && err.code === "INVALID_FIELD"
  );

  // Empty nested plain objects are stripped cleanly by validateProfileOverrides.
  assert.deepEqual(validateProfileOverrides({ format: { safeZones: {} } }), {});
  assert.deepEqual(validateProfileOverrides({ theme: { colors: { background: undefined } } }), {});
  assert.throws(
    () => validateProfileOverrides({ medium: { runtimeRequirements: [{ nested: { a: undefined } }] } }),
    (err) =>
      err instanceof LibraryValidationError &&
      err.code === "INVALID_FIELD" &&
      err.field === "profileOverrides.medium.runtimeRequirements"
  );
});
