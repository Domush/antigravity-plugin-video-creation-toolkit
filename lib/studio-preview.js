import fs from "node:fs";
import path from "node:path";
import { MediaSecurityError, resolveSafeMediaFile } from "./studio-media.js";

const FORBIDDEN_CONTAINER_TAGS = new Set(["script", "iframe", "object"]);
const FORBIDDEN_VOID_TAGS = new Set(["embed", "base"]);
const MAX_STRIP_PASSES = 64;
const URL_ATTRS = new Set(["src", "href", "poster", "action", "formaction", "xlink:href"]);
const REWRITABLE_MEDIA_ATTRS = new Set(["src", "href", "poster"]);
const SAFE_LINK_TAGS = new Set(["a", "area"]);
const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon)(?:;|,)/i;

const NAMED_HTML_ENTITIES = new Map(Object.entries({
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", colon: ":", tab: "\t", newline: "\n", nbsp: "\u00a0",
  semi: ";", sol: "/", bsol: "\\", lpar: "(", rpar: ")", num: "#", quest: "?", equals: "=", plus: "+",
  comma: ",", period: ".", excl: "!", commat: "@", percnt: "%", ast: "*", lowbar: "_", hyphen: "-",
  dash: "-", vert: "|", lsqb: "[", rsqb: "]", lcub: "{", rcub: "}", dollar: "$", hat: "^", grave: "`", tilde: "~"
}));

const LEGACY_SEMICOLON_OPTIONAL_ENTITIES = new Set(["amp", "lt", "gt", "quot", "nbsp"]);

function normalizeContainmentPath(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function decodeHtmlEntities(value) {
  return String(value).replace(/&(#x[0-9a-f]+;?|#\d+;?|[a-z][a-z0-9]*;?)/gi, (match, body, offset, full) => {
    const hasSemi = body.endsWith(";");
    const ent = hasSemi ? body.slice(0, -1) : body;
    const lower = ent.toLowerCase();
    if (lower.startsWith("#x") || lower.startsWith("#")) {
      const isHex = lower.startsWith("#x");
      const code = Number.parseInt(isHex ? lower.slice(2) : lower.slice(1), isHex ? 16 : 10);
      if (!Number.isFinite(code) || code <= 0) return "";
      if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\uFFFD";
      return String.fromCodePoint(code);
    }
    if (!hasSemi) {
      const nextChar = full[offset + match.length] || "";
      if (!LEGACY_SEMICOLON_OPTIONAL_ENTITIES.has(lower) || /[a-zA-Z0-9=]/.test(nextChar)) {
        return match;
      }
    }
    return NAMED_HTML_ENTITIES.has(lower) ? NAMED_HTML_ENTITIES.get(lower) : match;
  });
}

function escapeHtmlAttr(value) {
  return String(value).replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function normalizeSchemeCheck(rawValue) {
  return decodeHtmlEntities(rawValue).replace(/[\u0000-\u0020\u007f]+/g, "");
}

function buildApiMediaUrl(workspaceRoot, safe) {
  const hasVctShadow = !safe.inVctDir && fs.existsSync(path.join(workspaceRoot, ".vct", safe.relativePath));
  const relPathFromWorkspace = safe.inVctDir
    ? `.vct/${safe.relativePath}`
    : hasVctShadow
      ? `./${safe.relativePath}`
      : safe.relativePath;
  return `/api/media?workspace=${encodeURIComponent(workspaceRoot)}&path=${encodeURIComponent(relPathFromWorkspace)}`;
}

function validateApiMediaUrl(decodedUrl, workspaceRoot) {
  try {
    const parsed = new URL(decodedUrl, "http://127.0.0.1");
    if (parsed.pathname !== "/api/media") return null;
    const wsParam = parsed.searchParams.get("workspace");
    if (wsParam && normalizeContainmentPath(wsParam) !== normalizeContainmentPath(workspaceRoot)) return null;
    const mediaPath = parsed.searchParams.get("path");
    if (!mediaPath || !mediaPath.trim()) return null;
    return buildApiMediaUrl(workspaceRoot, resolveSafeMediaFile(workspaceRoot, mediaPath));
  } catch {
    return null;
  }
}

function rewriteWorkspaceMediaUrl(decodedUrl, workspaceRoot, previewDir) {
  const pathPart = decodedUrl.split(/[?#]/)[0];
  if (!pathPart) return null;

  let decodedPath = pathPart;
  try {
    decodedPath = decodeURIComponent(pathPart);
  } catch {
    decodedPath = pathPart;
  }

  if (
    !decodedPath ||
    decodedPath.includes("\0") ||
    path.isAbsolute(decodedPath) ||
    decodedPath.startsWith("/") ||
    decodedPath.startsWith("\\") ||
    /^[a-zA-Z]:/.test(decodedPath)
  ) {
    return null;
  }

  try {
    return buildApiMediaUrl(workspaceRoot, resolveSafeMediaFile(workspaceRoot, path.resolve(previewDir, decodedPath)));
  } catch {
    return null;
  }
}

function isSafeExternalHttpUrl(decodedUrl) {
  if (!decodedUrl || /[\u0000-\u0020\u007f]/.test(decodedUrl) || !/^https?:\/\//i.test(decodedUrl)) return false;
  try {
    const parsed = new URL(decodedUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function sanitizeUrlAttrValue(tagName, attrName, rawVal, { workspaceRoot, previewDir }) {
  const lowerTag = tagName.toLowerCase();
  const lowerAttr = attrName.toLowerCase();
  const decoded = decodeHtmlEntities(rawVal).trim();
  const normalized = normalizeSchemeCheck(rawVal);
  if (!decoded || !normalized || normalized.startsWith("//") || decoded.startsWith("//")) return null;
  if (lowerAttr === "action" || lowerAttr === "formaction") return null;

  if (decoded.startsWith("#") && normalized.startsWith("#")) {
    return lowerAttr === "href" || lowerAttr === "xlink:href" ? decoded : null;
  }
  if ((lowerAttr === "href" && SAFE_LINK_TAGS.has(lowerTag)) || (lowerAttr === "xlink:href" && lowerTag === "a")) {
    if (isSafeExternalHttpUrl(decoded)) return decoded;
  }
  if ((lowerAttr === "src" || lowerAttr === "poster") && SAFE_DATA_IMAGE_RE.test(normalized)) {
    return decoded;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(normalized)) return null;

  if (/^\/api\//i.test(decoded) || /^\/api\//i.test(normalized)) {
    return REWRITABLE_MEDIA_ATTRS.has(lowerAttr) ? validateApiMediaUrl(decoded, workspaceRoot) : null;
  }
  if (!REWRITABLE_MEDIA_ATTRS.has(lowerAttr)) return null;
  return rewriteWorkspaceMediaUrl(decoded, workspaceRoot, previewDir);
}

function sanitizeSrcsetValue(tagName, rawVal, context) {
  const decoded = decodeHtmlEntities(rawVal).trim();
  if (!decoded) return null;
  const cleanedEntries = [];
  for (const part of decoded.split(",")) {
    const trimmedPart = part.trim();
    if (!trimmedPart) continue;
    const wsMatch = /\s+/.exec(trimmedPart);
    const rawUrl = wsMatch ? trimmedPart.slice(0, wsMatch.index) : trimmedPart;
    const descriptor = wsMatch ? trimmedPart.slice(wsMatch.index).trim() : "";
    const safeUrl = sanitizeUrlAttrValue(tagName, "src", rawUrl, context);
    if (safeUrl) cleanedEntries.push(descriptor ? `${safeUrl} ${descriptor}` : safeUrl);
  }
  return cleanedEntries.length > 0 ? cleanedEntries.join(", ") : null;
}

function sanitizeParsedAttributes(tagName, attrs, context) {
  if (!attrs || attrs.length === 0) return "";
  const kept = [];
  for (const { name, value, hasValue } of attrs) {
    const lowerName = name.toLowerCase();
    if (lowerName.startsWith("on") || lowerName === "ping") continue;
    if (!hasValue) {
      kept.push(name);
      continue;
    }
    if (URL_ATTRS.has(lowerName)) {
      const safeUrl = sanitizeUrlAttrValue(tagName, lowerName, value, context);
      if (safeUrl) kept.push(`${name}="${escapeHtmlAttr(safeUrl)}"`);
      continue;
    }
    if (lowerName === "srcset") {
      const safeSrcset = sanitizeSrcsetValue(tagName, value, context);
      if (safeSrcset) kept.push(`${name}="${escapeHtmlAttr(safeSrcset)}"`);
      continue;
    }
    kept.push(`${name}="${escapeHtmlAttr(decodeHtmlEntities(value))}"`);
  }
  return kept.length > 0 ? ` ${kept.join(" ")}` : "";
}

function readTagName(html, startIndex) {
  if (startIndex >= html.length || !/[a-zA-Z]/.test(html[startIndex])) return null;
  let i = startIndex + 1;
  while (i < html.length && /[a-zA-Z0-9:-]/.test(html[i])) i += 1;
  return { tagName: html.slice(startIndex, i), nextIndex: i };
}

function parseTagAttributes(html, startIndex) {
  let i = startIndex;
  const attrs = [];
  let selfClose = false;
  let pendingSlash = false;

  while (i < html.length) {
    const ch = html[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "/") {
      pendingSlash = true;
      i += 1;
      continue;
    }
    if (ch === ">") {
      selfClose = pendingSlash;
      i += 1;
      break;
    }

    pendingSlash = false;
    const nameStart = i;
    while (i < html.length && !/[\s=/>]/.test(html[i])) i += 1;
    const name = html.slice(nameStart, i);
    if (!name) {
      i += 1;
      continue;
    }

    while (i < html.length && /\s/.test(html[i])) i += 1;
    let hasValue = false;
    let value = "";
    if (i < html.length && html[i] === "=") {
      hasValue = true;
      i += 1;
      while (i < html.length && /\s/.test(html[i])) i += 1;
      if (i < html.length && (html[i] === '"' || html[i] === "'")) {
        const quote = html[i];
        i += 1;
        const valStart = i;
        while (i < html.length && html[i] !== quote) i += 1;
        value = html.slice(valStart, i);
        if (i < html.length && html[i] === quote) i += 1;
      } else {
        const valStart = i;
        while (i < html.length && !/[\s>]/.test(html[i])) i += 1;
        value = html.slice(valStart, i);
      }
    }
    attrs.push({ name, value, hasValue });
  }
  return { attrs, selfClose, endIndex: i };
}

function findClosingRawTag(html, startIndex, targetLowerTag) {
  let pos = startIndex;
  while (pos < html.length) {
    const closeIdx = html.indexOf("</", pos);
    if (closeIdx === -1) return null;
    const parsed = readTagName(html, closeIdx + 2);
    if (
      parsed &&
      parsed.tagName.toLowerCase() === targetLowerTag &&
      (parsed.nextIndex >= html.length || /[\s/>]/.test(html[parsed.nextIndex]))
    ) {
      const gtIdx = html.indexOf(">", parsed.nextIndex);
      return { closeStart: closeIdx, closeEnd: gtIdx === -1 ? html.length : gtIdx + 1 };
    }
    pos = closeIdx + 2;
  }
  return null;
}

function findHtmlCommentEnd(html, lt) {
  let i = lt + 4;
  if (i < html.length && html[i] === ">") return i + 1;
  if (html.startsWith("->", i)) return i + 2;
  let state = 0; // 0: comment, 1: end-dash (-), 2: end (--), 3: end-bang (--!)
  for (; i < html.length; i += 1) {
    const ch = html[i];
    if (state === 0) {
      if (ch === "-") state = 1;
    } else if (state === 1) {
      state = ch === "-" ? 2 : 0;
    } else if (state === 2) {
      if (ch === ">") return i + 1;
      if (ch === "!") state = 3;
      else if (ch !== "-") state = 0;
    } else {
      if (ch === ">") return i + 1;
      state = ch === "-" ? 1 : 0;
    }
  }
  return html.length;
}

function popForeignTag(foreignStack, lowerTag) {
  for (let idx = foreignStack.length - 1; idx >= 0; idx -= 1) {
    if (foreignStack[idx] === lowerTag) {
      foreignStack.length = idx;
      return;
    }
  }
}

function scanHtml(html, { stripForbiddenOnly, context = null }) {
  let out = "";
  let pos = 0;
  const foreignStack = [];

  while (pos < html.length) {
    const lt = html.indexOf("<", pos);
    if (lt === -1) {
      out += html.slice(pos);
      break;
    }
    out += html.slice(pos, lt);

    if (html.startsWith("<!--", lt)) {
      pos = findHtmlCommentEnd(html, lt);
      continue;
    }

    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const gtIdx = html.indexOf(">", lt + 2);
      const nextPos = gtIdx === -1 ? html.length : gtIdx + 1;
      const slice = html.slice(lt, nextPos);
      if (/^<!doctype(?:\s|>|$)/i.test(slice)) {
        out += slice;
      }
      pos = nextPos;
      continue;
    }

    if (html.startsWith("</", lt)) {
      const parsed = readTagName(html, lt + 2);
      if (parsed && (parsed.nextIndex >= html.length || /[\s/>]/.test(html[parsed.nextIndex]))) {
        const gtIdx = html.indexOf(">", parsed.nextIndex);
        const nextPos = gtIdx === -1 ? html.length : gtIdx + 1;
        const lower = parsed.tagName.toLowerCase();
        if (!FORBIDDEN_CONTAINER_TAGS.has(lower) && !FORBIDDEN_VOID_TAGS.has(lower)) {
          if (lower === "svg" || lower === "math") popForeignTag(foreignStack, lower);
          out += stripForbiddenOnly ? html.slice(lt, nextPos) : `</${parsed.tagName}>`;
        }
        pos = nextPos;
        continue;
      }
      out += "<";
      pos = lt + 1;
      continue;
    }

    const parsed = readTagName(html, lt + 1);
    if (parsed && (parsed.nextIndex >= html.length || /[\s/>]/.test(html[parsed.nextIndex]))) {
      const { attrs, selfClose, endIndex } = parseTagAttributes(html, parsed.nextIndex);
      const lower = parsed.tagName.toLowerCase();

      if (FORBIDDEN_CONTAINER_TAGS.has(lower)) {
        const closing = findClosingRawTag(html, endIndex, lower);
        pos = closing ? closing.closeEnd : html.length;
        continue;
      }
      if (FORBIDDEN_VOID_TAGS.has(lower)) {
        pos = endIndex;
        continue;
      }

      if (!selfClose && (lower === "svg" || lower === "math")) {
        foreignStack.push(lower);
      }

      if (stripForbiddenOnly) {
        out += html.slice(lt, endIndex);
        pos = endIndex;
        continue;
      }

      const cleanAttrs = sanitizeParsedAttributes(parsed.tagName, attrs, context);
      out += `<${parsed.tagName}${cleanAttrs}${selfClose ? " /" : ""}>`;
      if (!selfClose && lower === "style" && foreignStack.length === 0) {
        const closing = findClosingRawTag(html, endIndex, "style");
        if (closing) {
          out += html.slice(endIndex, closing.closeStart) + "</style>";
          pos = closing.closeEnd;
          continue;
        }
        out += html.slice(endIndex);
        pos = html.length;
        continue;
      }
      pos = endIndex;
      continue;
    }

    out += "<";
    pos = lt + 1;
  }

  return out;
}

/**
 * Strip dangerous tags/attributes from an HTML preview and rewrite workspace-relative media URLs
 * to `/api/media?workspace=<encoded>&path=<relPathFromWorkspace>`.
 */
export function sanitizeAndRewritePreviewHtml(html, { workspaceRoot, previewFilePath }) {
  if (typeof html !== "string") {
    throw new TypeError("sanitizeAndRewritePreviewHtml requires an HTML string");
  }
  if (typeof workspaceRoot !== "string" || !workspaceRoot.trim()) {
    throw new TypeError("sanitizeAndRewritePreviewHtml requires workspaceRoot");
  }
  if (typeof previewFilePath !== "string" || !previewFilePath.trim()) {
    throw new TypeError("sanitizeAndRewritePreviewHtml requires previewFilePath");
  }

  const resolvedRoot = path.resolve(workspaceRoot);
  const previewDir = path.dirname(path.resolve(previewFilePath));

  let stripped = html;
  let converged = false;
  for (let i = 0; i < MAX_STRIP_PASSES; i += 1) {
    const next = scanHtml(stripped, { stripForbiddenOnly: true });
    if (next === stripped) {
      converged = true;
      break;
    }
    stripped = next;
  }
  if (!converged) {
    throw new MediaSecurityError(
      `Preview HTML sanitization failed to converge within ${MAX_STRIP_PASSES} passes`,
      422
    );
  }

  return scanHtml(stripped, {
    stripForbiddenOnly: false,
    context: { workspaceRoot: resolvedRoot, previewDir }
  });
}
