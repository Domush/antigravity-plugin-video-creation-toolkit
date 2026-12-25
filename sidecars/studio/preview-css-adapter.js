(function () {
  const AT_GROUP_NAMES = new Set([
    "media", "supports", "layer", "container", "scope", "document", "-moz-document"
  ]);
  const BG_KEYWORDS = new Set([
    "no-repeat", "repeat", "repeat-x", "repeat-y", "fixed", "scroll", "local",
    "center", "top", "bottom", "left", "right", "cover", "contain", "none",
    "border-box", "padding-box", "content-box", "space", "round", "important", "auto"
  ]);
  const NON_SCREEN_MEDIA_TYPES = new Set([
    "print", "speech", "aural", "braille", "embossed", "handheld", "projection", "tty", "tv"
  ]);
  const RESET_BG_KEYWORDS = new Set(["transparent", "initial", "unset", "inherit", "revert", "revert-layer"]);
  const IGNORED_COLOR_KEYWORDS = new Set(["inherit", "unset", "initial", "revert", "revert-layer"]);
  const SAFE_INLINE_COLOR_KEYWORDS = new Set(["currentcolor", "inherit", "initial", "unset"]);
  const SAFE_INLINE_BG_KEYWORDS = new Set(["transparent", "inherit", "initial", "unset"]);
  const UNSAFE_INLINE_CHAR_RE = /[{}<>\\;\0\r\n@]/;
  const UNSAFE_INLINE_FN_RE = /(?:url|image-set|-webkit-image-set|image|cross-fade|element|-moz-element|expression|src)\s*\(/i;
  const UNSAFE_INLINE_SCHEME_RE = /(?:javascript|vbscript|data|https?|file):/i;

  function requireLexer() {
    const lexer = window.VctPreviewCssLexer;
    if (
      typeof lexer?.walkCssBlocks !== "function"
      || typeof lexer?.stripCommentsLexical !== "function"
      || typeof lexer?.splitTopLevel !== "function"
      || typeof lexer?.scanBackgroundTokens !== "function"
    ) {
      throw new Error("VctPreviewCssLexer must be loaded before preview-css-adapter.js");
    }
    return lexer;
  }

  function isSelectorIdentChar(ch) {
    if (!ch) return false;
    const code = ch.charCodeAt(0);
    return (code >= 48 && code <= 57)
      || (code >= 65 && code <= 90)
      || (code >= 97 && code <= 122)
      || code === 45
      || code === 95
      || code >= 0x80;
  }

  function readSelectorIdentEnd(src, start, lexer) {
    let i = start;
    let hasEscape = false;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\") {
        hasEscape = true;
        i = lexer.readEscapeEnd(src, i);
        continue;
      }
      if (isSelectorIdentChar(ch)) {
        i += 1;
        continue;
      }
      break;
    }
    return { end: i, hasEscape };
  }

  function rewriteSelectorList(selector, lexer) {
    let out = "";
    let prevChar = "";
    let i = 0;
    while (i < selector.length) {
      const ch = selector[i];
      if (ch === "/" && selector[i + 1] === "*") {
        const next = lexer.skipCommentEnd(selector, i);
        out += selector.slice(i, next);
        prevChar = "";
        i = next;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const next = lexer.readQuoted(selector, i);
        out += selector.slice(i, next);
        prevChar = "";
        i = next;
        continue;
      }
      if (ch === "[") {
        const start = i++;
        while (i < selector.length && selector[i] !== "]") {
          if (selector[i] === "\\") {
            i = lexer.readEscapeEnd(selector, i);
            continue;
          }
          if (selector[i] === '"' || selector[i] === "'") {
            i = lexer.readQuoted(selector, i);
            continue;
          }
          i += 1;
        }
        i = Math.min(selector.length, i + 1);
        out += selector.slice(start, i);
        prevChar = "";
        continue;
      }
      if (
        ch === ":"
        && prevChar !== ":"
        && selector[i + 1] !== ":"
        && (isSelectorIdentChar(selector[i + 1]) || selector[i + 1] === "\\")
      ) {
        const { end, hasEscape } = readSelectorIdentEnd(selector, i + 1, lexer);
        const rawIdent = selector.slice(i + 1, end);
        out += !hasEscape && rawIdent.toLowerCase() === "root" ? ":host" : selector.slice(i, end);
        prevChar = "";
        i = end;
        continue;
      }
      if (isSelectorIdentChar(ch) || ch === "\\") {
        const { end, hasEscape } = readSelectorIdentEnd(selector, i, lexer);
        const rawIdent = selector.slice(i, end);
        const canRewriteType = !hasEscape && prevChar !== "." && prevChar !== "#" && prevChar !== ":" && prevChar !== "|";
        const lower = canRewriteType ? rawIdent.toLowerCase() : "";
        if (lower === "html") out += ":host";
        else if (lower === "body") out += ".vct-preview-body";
        else out += rawIdent;
        prevChar = "";
        i = end;
        continue;
      }
      out += ch;
      prevChar = ch;
      i += 1;
    }
    return out;
  }

  function classifyAtRule(preamble) {
    const m = /^@(-?[a-z][a-z0-9-]*)/i.exec(String(preamble || "").trim());
    const name = m ? m[1].toLowerCase() : "";
    return AT_GROUP_NAMES.has(name) ? "at-group" : "at-opaque";
  }

  function adaptPreviewCss(cssText) {
    const lexer = requireLexer();
    let out = "";
    lexer.walkCssBlocks(cssText, {
      onOpenBlock({ buf, trimmedClean, isSelectorContext }) {
        if (!isSelectorContext) {
          out += `${buf}{`;
          return { kind: "at-opaque" };
        }
        if (trimmedClean.startsWith("@")) {
          out += `${buf}{`;
          return { kind: classifyAtRule(trimmedClean) };
        }
        out += `${rewriteSelectorList(buf, lexer)}{`;
        return { kind: "rule" };
      },
      onCloseBlock({ buf }) {
        out += `${buf}}`;
      },
      onStatement({ buf }) {
        out += `${buf};`;
      },
      onTail({ buf }) {
        out += buf;
      }
    });
    return out;
  }

  function evaluateSchemePreference(expected) {
    const attrScheme = typeof document !== "undefined" ? document.documentElement?.getAttribute("data-vct-scheme") : null;
    if (attrScheme === "light" || attrScheme === "dark") return attrScheme === expected;
    if (typeof window?.matchMedia === "function") {
      return Boolean(window.matchMedia(`(prefers-color-scheme: ${expected})`).matches);
    }
    return null;
  }

  function splitMediaCombinator(expr, keyword, lexer) {
    const parts = [];
    const len = keyword.length;
    let depth = 0;
    let partStart = 0;
    let i = 0;
    while (i < expr.length) {
      const ch = expr[i];
      if (ch === "\\") {
        i = lexer.readEscapeEnd(expr, i);
        continue;
      }
      if (ch === '"' || ch === "'") {
        i = lexer.readQuoted(expr, i);
        continue;
      }
      if (ch === "(") {
        depth += 1;
        i += 1;
        continue;
      }
      if (ch === ")") {
        depth = Math.max(0, depth - 1);
        i += 1;
        continue;
      }
      if (
        depth === 0
        && expr.slice(i, i + len).toLowerCase() === keyword
        && !isSelectorIdentChar(expr[i - 1])
        && !isSelectorIdentChar(expr[i + len])
      ) {
        parts.push(expr.slice(partStart, i).trim());
        i += len;
        partStart = i;
        continue;
      }
      i += 1;
    }
    parts.push(expr.slice(partStart).trim());
    return parts;
  }

  function evalMediaFactor(rawFactor, lexer) {
    const s = String(rawFactor || "").trim();
    if (!s) return false;
    if (/^not(?=\s|\(|$)/i.test(s)) {
      const inner = evalMediaFactor(s.slice(3), lexer);
      return inner === null ? null : !inner;
    }
    if (s.startsWith("(") && lexer.readBalancedParens(s, 0) === s.length) {
      return evalMediaOr(s.slice(1, -1), lexer);
    }
    const lower = s.toLowerCase();
    if (lower === "all" || lower === "screen") return true;
    if (NON_SCREEN_MEDIA_TYPES.has(lower)) return false;
    const schemeMatch = /^prefers-color-scheme\s*:\s*([\s\S]*)$/i.exec(s);
    if (schemeMatch) {
      const valMatch = /^(light|dark)(?=\s|$)/i.exec(schemeMatch[1].trim());
      if (!valMatch || schemeMatch[1].trim().length !== valMatch[1].length) return false;
      return evaluateSchemePreference(valMatch[1].toLowerCase());
    }
    return null;
  }

  function evalMediaAnd(expr, lexer) {
    const parts = splitMediaCombinator(expr, "and", lexer);
    let sawUnknown = false;
    for (const part of parts) {
      const res = evalMediaFactor(part, lexer);
      if (res === false) return false;
      if (res === null) sawUnknown = true;
    }
    return sawUnknown ? null : true;
  }

  function evalMediaOr(expr, lexer) {
    const parts = splitMediaCombinator(expr, "or", lexer);
    let sawUnknown = false;
    for (const part of parts) {
      const res = evalMediaAnd(part, lexer);
      if (res === true) return true;
      if (res === null) sawUnknown = true;
    }
    return sawUnknown ? null : false;
  }

  function evalMediaBranch(rawBranch, lexer) {
    const branch = String(rawBranch || "").trim().toLowerCase();
    if (!branch) return false;
    if (/^not\s+all\s*$/.test(branch)) return false;
    let body = branch;
    let isNegated = false;
    if (/^not(?=\s|\(|$)/.test(body)) {
      isNegated = true;
      body = body.slice(3).trim();
    } else if (/^only(?=\s|\(|$)/.test(body)) {
      body = body.slice(4).trim();
    }
    if (!body) return false;
    const evaluated = evalMediaOr(body, lexer);
    if (evaluated === null) return true;
    return isNegated ? !evaluated : evaluated;
  }

  function mediaMatchesCurrentScheme(preamble, lexer) {
    const clean = lexer.stripCommentsLexical(preamble).trim();
    const mediaMatch = /^@media(?=\s|\(|$)/i.exec(clean);
    if (!mediaMatch) return true;
    const queryList = clean.slice(mediaMatch[0].length).trim();
    if (!queryList) return true;
    return lexer.splitTopLevel(queryList, ",").some((branch) => evalMediaBranch(branch, lexer));
  }

  function collectStyleRules(cssText, lexer) {
    const rules = [];
    const allMediaActive = (stack) => stack.every((frame) => frame.active);
    lexer.walkCssBlocks(cssText, {
      onOpenBlock({ trimmedClean, isSelectorContext, stack }) {
        if (!isSelectorContext) {
          return { kind: "at-opaque", active: false };
        }
        if (trimmedClean.startsWith("@")) {
          const kind = classifyAtRule(trimmedClean);
          return { kind, active: kind === "at-group" && mediaMatchesCurrentScheme(trimmedClean, lexer) };
        }
        return { kind: "rule", selector: trimmedClean, active: allMediaActive(stack) };
      },
      onCloseBlock({ buf, frame }) {
        if (frame?.kind === "rule" && frame.active) {
          rules.push({ selector: frame.selector, body: buf });
        }
      },
      onStatement() {}
    });
    return rules;
  }

  function singleSelectorTargetsRoot(sel, lexer) {
    const s = lexer.stripCommentsLexical(sel).trim().toLowerCase();
    if (s === ":host" || s === ".vct-preview-body" || s === ":host .vct-preview-body" || s === ":host > .vct-preview-body") {
      return true;
    }
    const fnMatch = /^:(?:is|where)\(([\s\S]+)\)$/.exec(s);
    if (fnMatch) return lexer.splitTopLevel(fnMatch[1], ",").some((part) => singleSelectorTargetsRoot(part, lexer));
    return false;
  }

  function selectorTargetsRoot(selectorText, lexer) {
    return lexer.splitTopLevel(selectorText, ",").some((part) => singleSelectorTargetsRoot(part, lexer));
  }

  function extractBackgroundColor(value, themeSync, backdropRgb, lexer) {
    const scan = lexer.scanBackgroundTokens(value);
    if (scan.hasUnclosedFunction || scan.hasVar || scan.hasEscape) return null;
    for (const tok of scan.tokens) {
      if (tok.kind === "ident" && RESET_BG_KEYWORDS.has(tok.text.toLowerCase())) {
        return null;
      }
    }
    for (const tok of scan.tokens) {
      if (tok.kind === "color-mix") {
        return themeSync.parseCssColor(tok.text, backdropRgb) || null;
      }
      if (tok.kind === "ident" && BG_KEYWORDS.has(tok.text.toLowerCase())) continue;
      const rgb = themeSync.parseCssColor(tok.text, backdropRgb);
      if (rgb) return rgb;
    }
    return null;
  }

  function applyDeclarations(declBody, state, themeSync, backdropRgb, lexer) {
    const cleanBody = lexer.stripCommentsLexical(declBody);
    for (const rawDecl of lexer.splitTopLevel(cleanBody, ";")) {
      const colon = rawDecl.indexOf(":");
      if (colon <= 0) continue;
      const prop = rawDecl.slice(0, colon).trim().toLowerCase();
      const rawVal = rawDecl.slice(colon + 1).trim();
      if (!rawVal) continue;
      const { value, important } = lexer.extractImportant(rawVal);
      if (!value) continue;

      if (prop === "color") {
        const lower = value.toLowerCase();
        if (IGNORED_COLOR_KEYWORDS.has(lower)) {
          if (!state.colorImportant || important) {
            state.hasColor = false;
            state.colorImportant = important;
          }
        } else if (!state.colorImportant || important) {
          state.hasColor = true;
          state.colorImportant = important;
        }
      } else if (prop === "background" || prop === "background-color") {
        if (!state.bgImportant || important) {
          state.bgRgb = extractBackgroundColor(value, themeSync, backdropRgb, lexer);
          state.bgImportant = important;
        }
      }
    }
  }

  function sanitizeInlineBodyDeclarations(inlineBodyStyle, themeSync, backdropRgb, lexer) {
    const cleanStyle = lexer.stripCommentsLexical(inlineBodyStyle);
    const safeDecls = [];
    for (const rawDecl of lexer.splitTopLevel(cleanStyle, ";")) {
      const colon = rawDecl.indexOf(":");
      if (colon <= 0) continue;
      const prop = rawDecl.slice(0, colon).trim().toLowerCase();
      if (prop !== "background" && prop !== "background-color" && prop !== "color") continue;
      const rawVal = rawDecl.slice(colon + 1).trim();
      if (!rawVal) continue;
      const { value, important } = lexer.extractImportant(rawVal);
      if (
        !value
        || UNSAFE_INLINE_CHAR_RE.test(value)
        || UNSAFE_INLINE_FN_RE.test(value)
        || UNSAFE_INLINE_SCHEME_RE.test(value)
        || !lexer.hasBalancedQuotesAndParens(value)
      ) {
        continue;
      }
      const lower = value.toLowerCase();
      let allowed = false;
      if (prop === "color") {
        allowed = Boolean(themeSync.parseCssColor(value, backdropRgb)) || SAFE_INLINE_COLOR_KEYWORDS.has(lower);
      } else if (prop === "background-color") {
        allowed = Boolean(themeSync.parseCssColor(value, backdropRgb)) || SAFE_INLINE_BG_KEYWORDS.has(lower);
      } else {
        const scan = lexer.scanBackgroundTokens(value);
        allowed = !scan.hasUnclosedFunction && !scan.hasVar && !scan.hasEscape && (
          Boolean(extractBackgroundColor(value, themeSync, backdropRgb, lexer))
          || scan.hasGradient
          || SAFE_INLINE_BG_KEYWORDS.has(lower)
          || lower === "none"
        );
      }
      if (allowed) safeDecls.push(`${prop}: ${value}${important ? " !important" : ""}`);
    }
    return safeDecls;
  }

  function ensurePairedPreviewColor(cssChunks, inlineBodyStyle = "") {
    const lexer = requireLexer();
    const themeSync = window.VctThemeSync;
    if (!themeSync?.parseCssColor || !themeSync?.pickContrastInk) return;
    const backdropRgb = themeSync.getResolvedBgRgb ? themeSync.getResolvedBgRgb() : null;
    const state = { hasColor: false, colorImportant: false, bgRgb: null, bgImportant: false };

    for (const chunk of cssChunks.slice(1)) {
      if (!chunk) continue;
      for (const rule of collectStyleRules(chunk, lexer)) {
        if (selectorTargetsRoot(rule.selector, lexer)) {
          applyDeclarations(rule.body, state, themeSync, backdropRgb, lexer);
        }
      }
    }

    const safeInlineDecls = inlineBodyStyle
      ? sanitizeInlineBodyDeclarations(inlineBodyStyle, themeSync, backdropRgb, lexer)
      : [];
    if (safeInlineDecls.length > 0) {
      const inlineDeclText = `${safeInlineDecls.join("; ")};`;
      cssChunks.push(`.vct-preview-body { ${inlineDeclText} }`);
      applyDeclarations(inlineDeclText, state, themeSync, backdropRgb, lexer);
    }

    if (state.hasColor || !state.bgRgb) return;
    const inkKey = themeSync.pickContrastInk(state.bgRgb);
    const inkHex = themeSync.INK_HEX?.[inkKey] || (inkKey === "light" ? "#ffffff" : "#06131d");
    cssChunks.push(`:host, .vct-preview-body { color: ${inkHex}; }`);
  }

  window.VctPreviewCssAdapter = { adaptPreviewCss, ensurePairedPreviewColor };
})();
