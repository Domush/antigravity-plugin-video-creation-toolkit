(function () {
  const COLOR_FN_NAMES = new Set([
    "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color"
  ]);

  function isHexDigit(ch) {
    return (ch >= "0" && ch <= "9") || (ch >= "a" && ch <= "f") || (ch >= "A" && ch <= "F");
  }

  function isCssWhitespace(ch) {
    return ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f";
  }

  function isIdentChar(ch) {
    if (!ch) return false;
    const code = ch.charCodeAt(0);
    return (code >= 48 && code <= 57)
      || (code >= 65 && code <= 90)
      || (code >= 97 && code <= 122)
      || code === 45
      || code === 95
      || code >= 0x80;
  }

  function readEscapeEnd(src, start) {
    let i = start + 1;
    if (i >= src.length) return src.length;
    if (!isHexDigit(src[i])) {
      if (src[i] === "\r" && src[i + 1] === "\n") return i + 2;
      return i + 1;
    }
    let digits = 0;
    while (i < src.length && digits < 6 && isHexDigit(src[i])) {
      i += 1;
      digits += 1;
    }
    if (i < src.length && isCssWhitespace(src[i])) {
      i += src[i] === "\r" && src[i + 1] === "\n" ? 2 : 1;
    }
    return i;
  }

  function readQuoted(src, start) {
    const q = src[start];
    let i = start + 1;
    while (i < src.length && src[i] !== q) {
      if (src[i] === "\\") {
        i = i + 1 < src.length ? i + 2 : src.length;
        continue;
      }
      i += 1;
    }
    return Math.min(src.length, i + 1);
  }

  function skipCommentEnd(src, start) {
    const end = src.indexOf("*/", start + 2);
    return end === -1 ? src.length : end + 2;
  }

  function stripCommentsLexical(text) {
    const src = String(text || "");
    let out = "";
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\" && i + 1 < src.length) {
        const next = readEscapeEnd(src, i);
        out += src.slice(i, next);
        i = next;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const next = readQuoted(src, i);
        out += src.slice(i, next);
        i = next;
        continue;
      }
      if (ch === "/" && src[i + 1] === "*") {
        out += " ";
        i = skipCommentEnd(src, i);
        continue;
      }
      out += ch;
      i += 1;
    }
    return out;
  }

  function walkCssBlocks(cssText, handlers) {
    const src = String(cssText || "");
    const stack = [];
    let buf = "";
    let i = 0;
    const isSelectorContext = () => {
      const top = stack[stack.length - 1] || null;
      return top === null || top.kind === "at-group";
    };

    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\") {
        const next = readEscapeEnd(src, i);
        buf += src.slice(i, next);
        i = next;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const next = readQuoted(src, i);
        buf += src.slice(i, next);
        i = next;
        continue;
      }
      if (ch === "/" && src[i + 1] === "*") {
        const next = skipCommentEnd(src, i);
        buf += src.slice(i, next);
        i = next;
        continue;
      }
      if (ch === "{") {
        const trimmedClean = stripCommentsLexical(buf).trim();
        const frame = handlers.onOpenBlock({ buf, trimmedClean, isSelectorContext: isSelectorContext(), stack });
        stack.push(frame);
        buf = "";
        i += 1;
        continue;
      }
      if (ch === "}") {
        const frame = stack.pop() || null;
        handlers.onCloseBlock({ buf, frame, stack });
        buf = "";
        i += 1;
        continue;
      }
      if (ch === ";" && isSelectorContext()) {
        handlers.onStatement({ buf, stack });
        buf = "";
        i += 1;
        continue;
      }
      buf += ch;
      i += 1;
    }
    if (buf && typeof handlers.onTail === "function") {
      handlers.onTail({ buf, stack });
    }
  }

  function splitTopLevel(text, delimiter) {
    const src = String(text || "");
    const parts = [];
    let buf = "";
    let parenDepth = 0;
    let bracketDepth = 0;
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\") {
        const next = readEscapeEnd(src, i);
        buf += src.slice(i, next);
        i = next;
        continue;
      }
      if (ch === '"' || ch === "'") {
        const next = readQuoted(src, i);
        buf += src.slice(i, next);
        i = next;
        continue;
      }
      if (ch === "/" && src[i + 1] === "*") {
        const next = skipCommentEnd(src, i);
        buf += src.slice(i, next);
        i = next;
        continue;
      }
      if (ch === "(") parenDepth += 1;
      else if (ch === ")") parenDepth = Math.max(0, parenDepth - 1);
      else if (ch === "[") bracketDepth += 1;
      else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
      else if (ch === delimiter && parenDepth === 0 && bracketDepth === 0) {
        parts.push(buf);
        buf = "";
        i += 1;
        continue;
      }
      buf += ch;
      i += 1;
    }
    if (buf) parts.push(buf);
    return parts;
  }

  function readBalancedParens(src, openIdx) {
    let depth = 0;
    let i = openIdx;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\") {
        i = readEscapeEnd(src, i);
        continue;
      }
      if (ch === '"' || ch === "'") {
        i = readQuoted(src, i);
        continue;
      }
      if (ch === "/" && src[i + 1] === "*") {
        i = skipCommentEnd(src, i);
        continue;
      }
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) return i + 1;
      }
      i += 1;
    }
    return -1;
  }

  function hasBalancedQuotesAndParens(text) {
    const src = String(text || "");
    let depth = 0;
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\") {
        i = readEscapeEnd(src, i);
        continue;
      }
      if (ch === '"' || ch === "'") {
        let j = i + 1;
        while (j < src.length && src[j] !== ch) {
          j = src[j] === "\\" ? (j + 1 < src.length ? j + 2 : src.length) : j + 1;
        }
        if (j >= src.length) return false;
        i = j + 1;
        continue;
      }
      if (ch === "/" && src[i + 1] === "*") {
        i = skipCommentEnd(src, i);
        continue;
      }
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth < 0) return false;
      }
      i += 1;
    }
    return depth === 0;
  }

  function extractImportant(rawValue) {
    const clean = stripCommentsLexical(rawValue).trim();
    const m = /^([\s\S]*?)!\s*important$/i.exec(clean);
    if (!m) return { value: clean, important: false };
    return { value: m[1].trim(), important: true };
  }

  function isGradientFnName(lowerName) {
    return /(?:^|-)(?:linear|radial|conic)-gradient$/.test(lowerName);
  }

  function isStrippedImageFnName(lowerName) {
    return lowerName === "url"
      || lowerName === "image-set"
      || lowerName === "-webkit-image-set"
      || isGradientFnName(lowerName);
  }

  function decodeCssEscape(src, start) {
    const end = readEscapeEnd(src, start);
    const first = src[start + 1];
    if (first === undefined) return { char: "\uFFFD", end };
    if (first === "\n" || first === "\r" || first === "\f") return { char: "", end };
    if (!isHexDigit(first)) return { char: first, end };
    let hexEnd = start + 1;
    while (hexEnd < end && isHexDigit(src[hexEnd])) hexEnd += 1;
    const codePoint = Number.parseInt(src.slice(start + 1, hexEnd), 16);
    const valid = codePoint > 0 && codePoint <= 0x10ffff && !(codePoint >= 0xd800 && codePoint <= 0xdfff);
    return { char: valid ? String.fromCodePoint(codePoint) : "\uFFFD", end };
  }

  function readIdentDecoded(src, start) {
    let i = start;
    let decoded = "";
    let hasEscape = false;
    while (i < src.length) {
      const ch = src[i];
      if (ch === "\\") {
        hasEscape = true;
        const esc = decodeCssEscape(src, i);
        decoded += esc.char;
        i = esc.end;
        continue;
      }
      if (isIdentChar(ch)) {
        decoded += ch;
        i += 1;
        continue;
      }
      break;
    }
    return { raw: src.slice(start, i), decoded, hasEscape, end: i };
  }

  function scanFnArgs(text) {
    const src = String(text || "");
    let hasVar = false;
    let hasEscape = false;
    let i = 0;
    while (i < src.length) {
      const ch = src[i];
      if (ch === '"' || ch === "'") {
        i = readQuoted(src, i);
        continue;
      }
      if (ch === "/" && src[i + 1] === "*") {
        i = skipCommentEnd(src, i);
        continue;
      }
      if (isIdentChar(ch) || ch === "\\") {
        const ident = readIdentDecoded(src, i);
        if (ident.hasEscape) hasEscape = true;
        i = ident.end;
        if (src[i] === "(" && ident.decoded.toLowerCase() === "var") {
          hasVar = true;
        }
        continue;
      }
      i += 1;
    }
    return { hasVar, hasEscape };
  }

  function scanBackgroundTokens(rawValue) {
    const src = stripCommentsLexical(rawValue);
    const tokens = [];
    let hasUnclosedFunction = false;
    let hasVar = false;
    let hasGradient = false;
    let hasEscape = false;
    let i = 0;

    while (i < src.length) {
      const ch = src[i];
      if (ch === '"' || ch === "'") {
        i = readQuoted(src, i);
        continue;
      }
      if (ch === "#") {
        let j = i + 1;
        while (j < src.length && isHexDigit(src[j])) j += 1;
        const hex = src.slice(i, j);
        if (hex.length >= 4 && hex.length <= 9 && !isIdentChar(src[j])) {
          tokens.push({ kind: "color", text: hex });
          i = j;
          continue;
        }
        i += 1;
        continue;
      }
      if ((ch >= "0" && ch <= "9") || (ch === "." && src[i + 1] >= "0" && src[i + 1] <= "9")) {
        while (i < src.length && /[0-9.a-zA-Z%]/.test(src[i])) i += 1;
        continue;
      }
      if (isIdentChar(ch) || ch === "\\") {
        const start = i;
        const ident = readIdentDecoded(src, i);
        if (ident.hasEscape) hasEscape = true;
        i = ident.end;
        const lower = ident.decoded.toLowerCase();
        if (src[i] === "(") {
          const openIdx = i;
          const end = readBalancedParens(src, openIdx);
          if (end === -1) {
            hasUnclosedFunction = true;
            break;
          }
          const fnText = src.slice(start, end);
          const innerText = src.slice(openIdx + 1, end - 1);
          const argFlags = scanFnArgs(innerText);
          if (argFlags.hasVar) hasVar = true;
          if (argFlags.hasEscape) hasEscape = true;
          i = end;
          if (isGradientFnName(lower)) {
            hasGradient = true;
            continue;
          }
          if (isStrippedImageFnName(lower)) continue;
          if (lower === "var") {
            hasVar = true;
            continue;
          }
          if (lower === "color-mix") {
            if (!argFlags.hasVar && !argFlags.hasEscape) {
              tokens.push({ kind: "color-mix", text: fnText });
            }
            continue;
          }
          if (COLOR_FN_NAMES.has(lower) && !argFlags.hasVar && !argFlags.hasEscape) {
            tokens.push({ kind: "color", text: fnText });
          }
          continue;
        }
        if (ident.decoded && !ident.hasEscape) {
          tokens.push({ kind: "ident", text: ident.raw });
        }
        continue;
      }
      i += 1;
    }
    return { tokens, hasUnclosedFunction, hasVar, hasGradient, hasEscape };
  }

  window.VctPreviewCssLexer = {
    readEscapeEnd,
    readQuoted,
    skipCommentEnd,
    stripCommentsLexical,
    walkCssBlocks,
    splitTopLevel,
    readBalancedParens,
    hasBalancedQuotesAndParens,
    extractImportant,
    scanBackgroundTokens
  };
})();
