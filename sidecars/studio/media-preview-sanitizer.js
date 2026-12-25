(function () {
  const SHADOW_BASE_CSS = [
    ":host { display: block; color: var(--vct-text, var(--foreground, inherit)); background: transparent; font-family: var(--vct-font-sans, -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, sans-serif); font-size: 12px; line-height: 1.45; }",
    ".vct-preview-body { display: block; }",
    "img, video { max-width: 100%; height: auto; border-radius: 4px; }",
    "audio { width: 100%; }"
  ].join("\n");

  const FORBIDDEN_TAGS = ["script", "iframe", "object", "embed", "base"];
  const URL_ATTRS = new Set(["src", "href", "poster", "action", "formaction", "xlink:href"]);
  const SAFE_LINK_TAGS = new Set(["a", "area"]);
  const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon)(?:;|,)/i;
  const ENTITY_FALLBACK_RE = /&(tab|newline|colon|amp|lt|gt|quot|apos);/gi;
  const ENTITY_FALLBACK_MAP = { tab: "\t", newline: "\n", colon: ":", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

  function requireCssAdapter() {
    const adapter = window.VctPreviewCssAdapter;
    if (typeof adapter?.adaptPreviewCss !== "function" || typeof adapter?.ensurePairedPreviewColor !== "function") {
      throw new Error("VctPreviewCssAdapter must be loaded before media-preview-sanitizer.js");
    }
    return adapter;
  }

  function extractPreviewPath(previewUrl) {
    if (typeof previewUrl !== "string" || !previewUrl.trim()) return "";
    try {
      return new URL(previewUrl, "http://127.0.0.1").searchParams.get("path") || "";
    } catch {
      return "";
    }
  }

  function normalizeUrlCheck(rawValue) {
    if (typeof rawValue !== "string") return "";
    return rawValue
      .replace(ENTITY_FALLBACK_RE, (_, name) => ENTITY_FALLBACK_MAP[name.toLowerCase()] || "")
      .replace(/&#(x[0-9a-f]+|\d+);?/gi, (_, body) => {
        const isHex = body[0] === "x" || body[0] === "X";
        const c = Number.parseInt(isHex ? body.slice(1) : body, isHex ? 16 : 10);
        return Number.isFinite(c) && c > 0 && c <= 0x10ffff && (c < 0xd800 || c > 0xdfff)
          ? String.fromCodePoint(c)
          : "";
      })
      .replace(/[\u0000-\u0020\u007f]+/g, "");
  }

  function isSafeApiMediaUrl(rawValue) {
    if (typeof rawValue !== "string") return false;
    const trimmed = rawValue.trim();
    if (!trimmed.startsWith("/api/media?")) return false;
    try {
      const parsed = new URL(trimmed, "http://127.0.0.1");
      if (parsed.pathname !== "/api/media") return false;
      const mediaPath = parsed.searchParams.get("path");
      return Boolean(
        mediaPath
        && mediaPath.trim()
        && !mediaPath.includes("\0")
        && !mediaPath.split(/[\\/]+/).some((s) => s === "..")
      );
    } catch {
      return false;
    }
  }

  function isSafeDataImageUrl(rawValue) {
    return typeof rawValue === "string" && SAFE_DATA_IMAGE_RE.test(normalizeUrlCheck(rawValue));
  }

  function isPassThroughDataOrBlob(rawValue) {
    return isSafeDataImageUrl(rawValue) || (typeof rawValue === "string" && /^blob:/i.test(rawValue.trim()));
  }

  function isSafeExternalHttpUrl(rawValue) {
    if (typeof rawValue !== "string") return false;
    const trimmed = rawValue.trim();
    if (!trimmed || /[\u0000-\u0020\u007f]/.test(trimmed) || !/^https?:\/\//i.test(trimmed)) return false;
    try {
      const protocol = new URL(trimmed).protocol;
      return protocol === "http:" || protocol === "https:";
    } catch {
      return false;
    }
  }

  function isAllowedSanitizedUrl(tagName, attrName, rawValue) {
    if (typeof rawValue !== "string") return false;
    const trimmed = rawValue.trim();
    const compact = normalizeUrlCheck(rawValue);
    if (!trimmed || !compact || trimmed.startsWith("//") || compact.startsWith("//")) return false;
    const lowerTag = String(tagName || "").toLowerCase();
    const lowerAttr = String(attrName || "").toLowerCase();
    if (lowerAttr === "action" || lowerAttr === "formaction") return false;
    if (lowerAttr === "href") {
      if (trimmed.startsWith("#") && compact.startsWith("#")) return true;
      return (SAFE_LINK_TAGS.has(lowerTag) && isSafeExternalHttpUrl(trimmed)) || isSafeApiMediaUrl(trimmed);
    }
    if (lowerAttr === "xlink:href") {
      return (trimmed.startsWith("#") && compact.startsWith("#"))
        || (lowerTag === "a" && isSafeExternalHttpUrl(trimmed));
    }
    if (lowerAttr === "src" || lowerAttr === "poster") {
      return isSafeApiMediaUrl(trimmed) || isSafeDataImageUrl(rawValue);
    }
    return false;
  }

  function collectDeep(root, pred) {
    const found = [];
    const walk = (node) => {
      for (const child of Array.from(node?.children || [])) {
        if (!pred || pred(child)) found.push(child);
        walk(child);
      }
    };
    walk(root);
    return found;
  }

  function sanitizeNodeAttributes(node) {
    for (const attr of Array.from(node.attributes || [])) {
      const lower = String(attr.name || "").toLowerCase();
      const dropUrl = URL_ATTRS.has(lower) && !isAllowedSanitizedUrl(node.tagName, lower, attr.value);
      if (lower.startsWith("on") || lower === "ping" || lower === "srcset" || dropUrl) {
        node.removeAttribute?.(attr.name);
      }
    }
  }

  function sanitizeParsedDoc(parsed) {
    if (!parsed) return;
    if (typeof parsed.querySelectorAll !== "function") {
      for (const root of [parsed.head, parsed.body].filter(Boolean)) {
        for (const node of collectDeep(root)) {
          if (FORBIDDEN_TAGS.includes(String(node.tagName || "").toLowerCase())) {
            node.parentNode?.removeChild(node);
          } else {
            sanitizeNodeAttributes(node);
          }
        }
      }
      return;
    }
    for (const tag of FORBIDDEN_TAGS) {
      for (const bad of Array.from(parsed.querySelectorAll(tag))) {
        bad.parentNode?.removeChild(bad);
      }
    }
    for (const node of Array.from(parsed.querySelectorAll("*"))) {
      sanitizeNodeAttributes(node);
    }
  }

  function importCleanNode(node) {
    if (typeof document.importNode === "function") return document.importNode(node, true);
    return typeof node.cloneNode === "function" ? node.cloneNode(true) : node;
  }

  function adoptPreviewStyles(mountRoot, cssChunks) {
    if (!mountRoot || typeof CSSStyleSheet !== "function" || !("adoptedStyleSheets" in mountRoot)) return;
    const sheets = [];
    for (const cssText of cssChunks) {
      if (!cssText) continue;
      try {
        const sheet = new CSSStyleSheet();
        if (typeof sheet.replaceSync === "function") {
          sheet.replaceSync(cssText);
          sheets.push(sheet);
        }
      } catch (err) {
        console.warn("Skipped invalid preview stylesheet:", err?.message || err);
      }
    }
    if (sheets.length === 0) return;
    try {
      const existing = Array.isArray(mountRoot.adoptedStyleSheets) ? mountRoot.adoptedStyleSheets : [];
      mountRoot.adoptedStyleSheets = [...existing, ...sheets];
    } catch (err) {
      console.warn("Unable to adopt preview stylesheet:", err?.message || err);
    }
  }

  window.VctMediaPreviewSanitizer = {
    SHADOW_BASE_CSS,
    extractPreviewPath,
    isSafeApiMediaUrl,
    isPassThroughDataOrBlob,
    adaptPreviewCss: (cssText) => requireCssAdapter().adaptPreviewCss(cssText),
    ensurePairedPreviewColor: (cssChunks, inlineBodyStyle) => requireCssAdapter().ensurePairedPreviewColor(cssChunks, inlineBodyStyle),
    collectDeep,
    sanitizeParsedDoc,
    importCleanNode,
    adoptPreviewStyles
  };
})();
