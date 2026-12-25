import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { REPO_ROOT } from "./helpers/studio_test_helpers.js";

const STUDIO_DIR = path.join(REPO_ROOT, "sidecars", "studio");
const readStudio = (name) => fs.readFileSync(path.join(STUDIO_DIR, name), "utf8");

function loadPreviewCssStack({ scheme = "dark", osLight = false, withLexer = true, withAdapter = true, withTheme = true } = {}) {
  const hostBg = scheme === "light" ? "#ffffff" : "#0f1116";
  const hostAccent = scheme === "light" ? "#0369a1" : "#38bdf8";
  const winListeners = new Map();

  function makeStyle(initial = {}) {
    const props = new Map(Object.entries(initial));
    return {
      getPropertyValue: (k) => props.get(k) || "",
      setProperty: (k, v) => props.set(k, String(v))
    };
  }

  function makeNode(tagName, styleInit = {}) {
    const attrs = new Map();
    const node = {
      tagName: String(tagName).toUpperCase(),
      className: "",
      children: [],
      parentNode: null,
      isConnected: true,
      style: makeStyle(styleInit),
      getAttribute: (k) => attrs.get(k) ?? null,
      setAttribute: (k, v) => attrs.set(k, String(v)),
      appendChild(child) {
        if (child.parentNode) child.parentNode.removeChild(child);
        child.parentNode = node;
        child.isConnected = true;
        node.children.push(child);
        return child;
      },
      removeChild(child) {
        const idx = node.children.indexOf(child);
        if (idx >= 0) {
          node.children.splice(idx, 1);
          child.parentNode = null;
          child.isConnected = false;
        }
        return child;
      }
    };
    return node;
  }

  const root = makeNode("html", { "--background": hostBg });
  root.setAttribute("data-vct-scheme", scheme);
  const sandbox = {
    window: null,
    document: {
      documentElement: root,
      createElement: (tag) => makeNode(tag)
    },
    matchMedia: (q) => ({ matches: q.includes("prefers-color-scheme: light") ? osLight : false }),
    getComputedStyle: (node) => ({
      position: "fixed",
      visibility: "hidden",
      color: hostBg,
      backgroundColor: hostAccent,
      getPropertyValue: (k) => node?.style?.getPropertyValue(k) || ""
    }),
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => {
      winListeners.get(type)?.delete(fn);
    },
    Date, Promise, Map, Set, Array, Object, String, Number, Boolean, Math, JSON, RegExp, Error, TypeError, URL
  };
  sandbox.window = sandbox;
  vm.createContext(sandbox);
  if (withTheme) vm.runInContext(readStudio("theme-sync.js"), sandbox, { filename: "theme-sync.js" });
  if (withLexer) vm.runInContext(readStudio("preview-css-lexer.js"), sandbox, { filename: "preview-css-lexer.js" });
  if (withAdapter) vm.runInContext(readStudio("preview-css-adapter.js"), sandbox, { filename: "preview-css-adapter.js" });
  return {
    sandbox,
    root,
    cleanup() {
      for (const fn of Array.from(winListeners.get("pagehide") || [])) fn();
      winListeners.clear();
    }
  };
}

function withPreviewCssStack(opts, fn) {
  const ctx = loadPreviewCssStack(opts);
  try {
    return fn(ctx);
  } finally {
    ctx.cleanup();
  }
}

test("preview-css-adapter & media-preview-sanitizer - fail fast when prerequisites are missing", () => {
  withPreviewCssStack({ withLexer: false, withAdapter: true }, ({ sandbox: noLexer }) => {
    assert.throws(
      () => noLexer.VctPreviewCssAdapter.adaptPreviewCss("body { margin: 0; }"),
      /VctPreviewCssLexer must be loaded before preview-css-adapter\.js/
    );
    assert.throws(
      () => noLexer.VctPreviewCssAdapter.ensurePairedPreviewColor(["", "body { background: #fff; }"]),
      /VctPreviewCssLexer must be loaded before preview-css-adapter\.js/
    );
  });

  withPreviewCssStack({ withAdapter: false }, ({ sandbox: noAdapter }) => {
    vm.runInContext(readStudio("media-preview-sanitizer.js"), noAdapter, { filename: "media-preview-sanitizer.js" });
    assert.throws(
      () => noAdapter.VctMediaPreviewSanitizer.adaptPreviewCss("body { margin: 0; }"),
      /VctPreviewCssAdapter must be loaded before media-preview-sanitizer\.js/
    );
    assert.throws(
      () => noAdapter.VctMediaPreviewSanitizer.ensurePairedPreviewColor(["", "body { background: #fff; }"]),
      /VctPreviewCssAdapter must be loaded before media-preview-sanitizer\.js/
    );
  });
});

test("adaptPreviewCss - escapes, pseudo-classes, attributes, namespaces, comments, and at-rules", () => {
  withPreviewCssStack({}, ({ sandbox }) => {
    const { adaptPreviewCss } = sandbox.VctPreviewCssAdapter;

    // Backslash-escaped identifiers, double-colon pseudo-elements, escaped root, non-ASCII prefix, and namespace pipe stay untouched
    const unchangedCases = [
      ".sm\\:body { color: red; }",
      ".md\\:html { color: red; }",
      ".my\\20 body { color: red; }",
      "body\\:hover { color: red; }",
      ":r\\6f ot { --x: 1; }",
      "::root { color: red; }",
      "\\:root { color: red; }",
      "ébody { color: red; }",
      "|body { color: red; }"
    ];
    for (const css of unchangedCases) {
      assert.equal(adaptPreviewCss(css), css, `Expected selector to stay untouched: ${css}`);
    }

    assert.equal(adaptPreviewCss(":is(html, body) { margin: 0; }"), ":is(:host, .vct-preview-body) { margin: 0; }");
    assert.equal(adaptPreviewCss('a[title="body"] body { padding: 0; }'), 'a[title="body"] .vct-preview-body { padding: 0; }');
    assert.equal(adaptPreviewCss("html.foo { color: red; }"), ":host.foo { color: red; }");
    assert.equal(adaptPreviewCss("body#bar { color: red; }"), ".vct-preview-body#bar { color: red; }");
    assert.equal(adaptPreviewCss(":root { --a: 1; }"), ":host { --a: 1; }");

    // Comments, quoted strings, and opaque @keyframes (including leading comments) remain intact
    const commentKeyframes = "/* lead */ @keyframes body { from { opacity: 0; } to { opacity: 1; } }";
    assert.equal(adaptPreviewCss(commentKeyframes), commentKeyframes);
    const quotedContent = 'body::after { content: "body html :root /* x */"; }';
    assert.equal(adaptPreviewCss(quotedContent), '.vct-preview-body::after { content: "body html :root /* x */"; }');
    const leadMedia = "/* header */ @media screen { body { margin: 0; } }";
    assert.equal(adaptPreviewCss(leadMedia), "/* header */ @media screen { .vct-preview-body { margin: 0; } }");

    // Grouping @-moz-document must descend and rewrite inner selectors
    const mozDoc = "@-moz-document url-prefix() { html, body { color: #000; } }";
    assert.equal(adaptPreviewCss(mozDoc), "@-moz-document url-prefix() { :host, .vct-preview-body { color: #000; } }");
  });
});

test("scanBackgroundTokens - decoded escapes, nested var(), quoted strings, and unclosed functions", () => {
  withPreviewCssStack({}, ({ sandbox }) => {
    const { scanBackgroundTokens } = sandbox.VctPreviewCssLexer;

    const escVar = scanBackgroundTokens("v\\61 r(--bg)");
    assert.equal(escVar.hasVar, true);
    assert.equal(escVar.hasEscape, true);
    assert.equal(escVar.tokens.length, 0);

    const escUrl = scanBackgroundTokens("u\\72 l(pic.png) #ffffff");
    assert.equal(escUrl.hasEscape, true);
    assert.equal(escUrl.hasVar, false);
    assert.deepEqual(structuredClone(escUrl.tokens), [{ kind: "color", text: "#ffffff" }]);

    for (const nested of [
      "linear-gradient(to right, var(--a), #fff)",
      "image-set(url(a.png) 1x, var(--img) 2x)",
      "cross-fade(var(--a), #000)",
      "color-mix(in srgb, var(--fg) 50%, #fff)",
      "rgb(var(--r) 0 0)"
    ]) {
      const res = scanBackgroundTokens(nested);
      assert.equal(res.hasVar, true, `Expected nested var() detection for: ${nested}`);
    }

    const quoted = scanBackgroundTokens('"var(--not-a-call)" #112233');
    assert.equal(quoted.hasVar, false);
    assert.deepEqual(structuredClone(quoted.tokens), [{ kind: "color", text: "#112233" }]);

    const escapedBackslashUrl = scanBackgroundTokens('url("foo\\\\bar.png") #abcdef');
    assert.equal(escapedBackslashUrl.hasUnclosedFunction, false);
    assert.equal(escapedBackslashUrl.hasEscape, false);
    assert.deepEqual(structuredClone(escapedBackslashUrl.tokens), [{ kind: "color", text: "#abcdef" }]);

    const unclosed = scanBackgroundTokens("rgb(1, 2");
    assert.equal(unclosed.hasUnclosedFunction, true);
  });
});

test("ensurePairedPreviewColor - MQ4 queries, strict scheme matching, cascade/!important, and chunk isolation", () => {
  const runPaired = (ctx, chunks, inlineBodyStyle = "") => {
    const arr = ["/* base */", ...chunks];
    ctx.VctPreviewCssAdapter.ensurePairedPreviewColor(arr, inlineBodyStyle);
    return arr;
  };

  withPreviewCssStack({ scheme: "dark" }, ({ sandbox: darkCtx, root: darkRoot }) => {
    assert.equal(darkRoot.getAttribute("data-vct-scheme"), "dark");
    // MQ4 or / and / parens / not / not all
    assert.equal(runPaired(darkCtx, ["@media (prefers-color-scheme: light) or (prefers-color-scheme: dark) { :host { background: #ffffff; } }"]).at(-1), ":host, .vct-preview-body { color: #06131d; }");
    assert.equal(runPaired(darkCtx, ["@media screen and (prefers-color-scheme: dark) { :host { background: #ffffff; } }"]).at(-1), ":host, .vct-preview-body { color: #06131d; }");
    assert.equal(runPaired(darkCtx, ["@media not (prefers-color-scheme: light) { :host { background: #ffffff; } }"]).at(-1), ":host, .vct-preview-body { color: #06131d; }");
    assert.equal(runPaired(darkCtx, ["@media not all { :host { background: #ffffff; } }"]).length, 2);

    // Strict prefers-color-scheme rejects malformed values
    assert.equal(runPaired(darkCtx, ["@media (prefers-color-scheme: light-dark) { :host { background: #ffffff; } }"]).length, 2);
    assert.equal(runPaired(darkCtx, ["@media (prefers-color-scheme: light garbage) { :host { background: #ffffff; } }"]).length, 2);

    withPreviewCssStack({ scheme: "light" }, ({ sandbox: lightCtx, root: lightRoot }) => {
      assert.equal(lightRoot.getAttribute("data-vct-scheme"), "light");
      assert.equal(runPaired(lightCtx, ["@media (prefers-color-scheme: dark) { :host { background: #ffffff; } }"]).length, 2);
      assert.equal(runPaired(lightCtx, ["@media (prefers-color-scheme: light) { :host { background: #101828; } }"]).at(-1), ":host, .vct-preview-body { color: #ffffff; }");
    });

    // Cascade order + !important precedence
    assert.equal(
      runPaired(darkCtx, [":host { background: #000000; } :host { background: #ffffff; }"]).at(-1),
      ":host, .vct-preview-body { color: #06131d; }"
    );
    assert.equal(
      runPaired(darkCtx, [":host { background: #000000 !important; } :host { background: #ffffff; }"]).at(-1),
      ":host, .vct-preview-body { color: #ffffff; }"
    );
    assert.equal(
      runPaired(darkCtx, [":host { background: #000000 !important; } :host { background: #ffffff !important; }"]).at(-1),
      ":host, .vct-preview-body { color: #06131d; }"
    );
    assert.equal(
      runPaired(darkCtx, [":host { color: #222222 !important; background: #000000; } :host { color: inherit; }"]).length,
      2,
      "Earlier !important color must override later color: inherit"
    );

    // Per-chunk isolation: unclosed comment or brace in chunk 1 must not swallow chunk 2
    assert.equal(
      runPaired(darkCtx, ["/* unclosed comment", ":host { background: #ffffff; }"]).at(-1),
      ":host, .vct-preview-body { color: #06131d; }"
    );
    assert.equal(
      runPaired(darkCtx, [":host { margin: 0;", ".vct-preview-body { background: #0f172a; }"]).at(-1),
      ":host, .vct-preview-body { color: #ffffff; }"
    );
  });
});

test("ensurePairedPreviewColor - background none, color keywords, and inlineBodyStyle sanitization", () => {
  withPreviewCssStack({ scheme: "dark" }, ({ sandbox: ctx }) => {
    const runPaired = (chunks, inlineBodyStyle = "") => {
      const arr = ["/* base */", ...chunks];
      ctx.VctPreviewCssAdapter.ensurePairedPreviewColor(arr, inlineBodyStyle);
      return arr;
    };

    assert.equal(runPaired([".vct-preview-body { background: none #ffffff; }"]).at(-1), ":host, .vct-preview-body { color: #06131d; }");
    assert.equal(runPaired([".vct-preview-body { background: none; }"]).length, 2, "Standalone background: none must inject no ink");

    for (const kw of ["inherit", "unset", "initial", "revert", "revert-layer"]) {
      assert.equal(
        runPaired([`.vct-preview-body { background: #ffffff; color: ${kw}; }`]).at(-1),
        ":host, .vct-preview-body { color: #06131d; }",
        `color: ${kw} must not suppress paired contrast ink`
      );
    }
    assert.equal(runPaired([".vct-preview-body { background: #ffffff; color: #112233; }"]).length, 2);

    // Safe inlineBodyStyle emits .vct-preview-body rule + paired contrast ink
    const safeInline = runPaired([], "background: #ffffff; font-size: 14px");
    assert.equal(safeInline[1], ".vct-preview-body { background: #ffffff; }");
    assert.equal(safeInline[2], ":host, .vct-preview-body { color: #06131d; }");

    // Unsafe inlineBodyStyle declarations are rejected
    for (const unsafe of [
      "background: image('a.png')",
      "background: cross-fade(#fff, #000)",
      "background: var(--bg)",
      "background-color: url(https://evil.test/x.png)",
      "color: #fff\\; @import url(x)",
      "background: rgb(1, 2"
    ]) {
      const out = runPaired([], unsafe);
      assert.equal(out.length, 1, `Unsafe inlineBodyStyle must be rejected: ${unsafe}`);
    }

    // Non-screen media types and bare not/only queries must not inject ink
    for (const skippedMedia of [
      "@media print { :host { background: #ffffff; } }",
      "@media speech { :host { background: #ffffff; } }",
      "@media print and (prefers-color-scheme: dark) { :host { background: #ffffff; } }",
      "@media not { :host { background: #ffffff; } }",
      "@media only { :host { background: #ffffff; } }"
    ]) {
      assert.equal(runPaired([skippedMedia]).length, 2, `Expected no ink injection for: ${skippedMedia}`);
    }

    // Negated non-screen and media lists including screen must inject ink
    for (const activeMedia of [
      "@media not print { :host { background: #ffffff; } }",
      "@media print, screen { :host { background: #ffffff; } }"
    ]) {
      assert.equal(
        runPaired([activeMedia]).at(-1),
        ":host, .vct-preview-body { color: #06131d; }",
        `Expected ink injection for: ${activeMedia}`
      );
    }

    // CSS-wide revert / revert-layer background keywords must not inject ink
    for (const resetBg of [
      ".vct-preview-body { background: revert #ffffff; }",
      ".vct-preview-body { background: revert-layer #ffffff; }"
    ]) {
      assert.equal(runPaired([resetBg]).length, 2, `Expected no ink injection for: ${resetBg}`);
    }
  });
});
