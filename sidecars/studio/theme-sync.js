(function () {
  const LIGHT_INK = [255, 255, 255];
  const DARK_INK = [6, 19, 29];
  const INK_HEX = Object.freeze({ light: "#ffffff", dark: "#06131d" });
  const NAMED_COLORS = { white: [255, 255, 255], black: [0, 0, 0] };
  const ALPHA_RE = /^[+-]?(?:\d+\.?\d*|\.\d+)(%)?$/;
  let canvasCtx = null;
  let probeEl = null;
  let activeCleanup = null;

  function clampByte(n) {
    return Math.max(0, Math.min(255, Math.round(n)));
  }

  function srgbToLinear(c) {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  }

  function relativeLuminance(rgb) {
    return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2]);
  }

  function contrastRatio(lumA, lumB) {
    const hi = Math.max(lumA, lumB);
    const lo = Math.min(lumA, lumB);
    return (hi + 0.05) / (lo + 0.05);
  }

  function pickContrastInk(rgb) {
    const lum = relativeLuminance(rgb);
    const vsWhite = contrastRatio(lum, relativeLuminance(LIGHT_INK));
    const vsDark = contrastRatio(lum, relativeLuminance(DARK_INK));
    return vsWhite >= vsDark ? "light" : "dark";
  }

  function compositeOver(fgRgba, bgRgb) {
    const a = fgRgba[3];
    if (a >= 1) return [fgRgba[0], fgRgba[1], fgRgba[2]];
    return [
      clampByte(fgRgba[0] * a + bgRgb[0] * (1 - a)),
      clampByte(fgRgba[1] * a + bgRgb[1] * (1 - a)),
      clampByte(fgRgba[2] * a + bgRgb[2] * (1 - a))
    ];
  }

  function parseChannel(raw, maxVal) {
    const s = String(raw || "").trim();
    if (!ALPHA_RE.test(s)) return null;
    if (s.endsWith("%")) {
      const pct = Number.parseFloat(s.slice(0, -1));
      return Number.isFinite(pct) ? clampByte((pct / 100) * 255) : null;
    }
    const num = Number.parseFloat(s);
    return Number.isFinite(num) ? clampByte((num / maxVal) * 255) : null;
  }

  function parseAlpha(raw) {
    if (raw === undefined || raw === null || raw === "") return 1;
    const s = String(raw).trim();
    const match = ALPHA_RE.exec(s);
    if (!match) return null;
    const num = Number.parseFloat(match[1] ? s.slice(0, -1) : s);
    if (!Number.isFinite(num)) return null;
    const val = match[1] ? num / 100 : num;
    if (val < 0) return null;
    return Math.min(1, val);
  }

  function parseViaCanvas(raw) {
    if (typeof document === "undefined" || typeof document.createElement !== "function") return null;
    if (!canvasCtx) {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      canvasCtx = canvas.getContext ? canvas.getContext("2d", { willReadFrequently: true }) : null;
    }
    if (!canvasCtx) return null;
    canvasCtx.clearRect(0, 0, 1, 1);
    canvasCtx.fillStyle = "rgba(0, 0, 0, 0)";
    canvasCtx.fillStyle = raw;
    canvasCtx.fillRect(0, 0, 1, 1);
    const data = canvasCtx.getImageData(0, 0, 1, 1).data;
    if (!data || data[3] <= 0) return null;
    return [data[0], data[1], data[2], data[3] / 255];
  }

  function parseSpaceColorArgs(inner, maxVal) {
    const trimmed = String(inner || "").trim();
    if (!trimmed || trimmed.includes(",")) return null;
    const slashParts = trimmed.split("/");
    if (slashParts.length > 2) return null;
    const chanParts = slashParts[0].trim().split(/\s+/).filter(Boolean);
    if (chanParts.length !== 3) return null;
    let alpha = 1;
    if (slashParts.length === 2) {
      const alphaStr = slashParts[1].trim();
      if (!alphaStr || /\s/.test(alphaStr)) return null;
      alpha = parseAlpha(alphaStr);
      if (alpha === null || alpha <= 0) return null;
    }
    const r = parseChannel(chanParts[0], maxVal);
    const g = parseChannel(chanParts[1], maxVal);
    const b = parseChannel(chanParts[2], maxVal);
    return r !== null && g !== null && b !== null ? [r, g, b, alpha] : null;
  }

  function parseLegacyRgbArgs(inner) {
    const match = /^([^,/\s]+)\s*,\s*([^,/\s]+)\s*,\s*([^,/\s]+)(?:\s*,\s*([^,/\s]+))?$/.exec(String(inner || "").trim());
    if (!match) return null;
    const pctCount = [match[1], match[2], match[3]].filter((tok) => tok.endsWith("%")).length;
    if (pctCount !== 0 && pctCount !== 3) return null;
    const alpha = match[4] !== undefined ? parseAlpha(match[4]) : 1;
    if (alpha === null || alpha <= 0) return null;
    const r = parseChannel(match[1], 255);
    const g = parseChannel(match[2], 255);
    const b = parseChannel(match[3], 255);
    return r !== null && g !== null && b !== null ? [r, g, b, alpha] : null;
  }

  function parseCssColorRgba(value) {
    const raw = String(value || "").trim().toLowerCase();
    if (
      !raw
      || raw === "transparent"
      || raw === "none"
      || raw === "inherit"
      || raw === "initial"
      || raw === "unset"
      || raw === "revert"
      || raw === "revert-layer"
      || raw === "currentcolor"
    ) {
      return null;
    }
    if (Object.hasOwn(NAMED_COLORS, raw)) {
      const c = NAMED_COLORS[raw];
      return [c[0], c[1], c[2], 1];
    }

    const hexMatch = /^#([0-9a-f]{3,8})$/.exec(raw);
    if (hexMatch) {
      const h = hexMatch[1];
      if (h.length === 3 || h.length === 4) {
        const a = h.length === 4 ? parseInt(h[3] + h[3], 16) / 255 : 1;
        return a > 0 ? [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), a] : null;
      }
      if (h.length === 6 || h.length === 8) {
        const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
        return a > 0 ? [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), a] : null;
      }
      return null;
    }

    const rgbMatch = /^rgba?\(([^)]+)\)$/.exec(raw);
    if (rgbMatch) {
      const inner = rgbMatch[1];
      return inner.includes(",") ? parseLegacyRgbArgs(inner) : parseSpaceColorArgs(inner, 255);
    }

    const srgbMatch = /^color\(\s*srgb\s+([^)]+)\)$/.exec(raw);
    if (srgbMatch) {
      return parseSpaceColorArgs(srgbMatch[1], 1);
    }

    return parseViaCanvas(raw);
  }

  function currentSchemeFallbackRgb() {
    const scheme = typeof document !== "undefined" ? document.documentElement?.getAttribute("data-vct-scheme") : null;
    if (scheme === "light") return [246, 247, 249];
    if (scheme === "dark") return [15, 17, 22];
    const osLight = Boolean(typeof window?.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: light)").matches);
    return osLight ? [246, 247, 249] : [15, 17, 22];
  }

  function parseCssColor(value, backdropRgb = null) {
    const rgba = parseCssColorRgba(value);
    if (!rgba) return null;
    if (rgba[3] >= 1) return [rgba[0], rgba[1], rgba[2]];
    const bg = Array.isArray(backdropRgb) && backdropRgb.length >= 3 ? backdropRgb : currentSchemeFallbackRgb();
    return compositeOver(rgba, bg);
  }

  function ensureProbe() {
    if (typeof document === "undefined" || !document.documentElement) return null;
    const mount = document.body || document.documentElement;
    if (probeEl && probeEl.isConnected) {
      if (document.body && probeEl.parentNode !== document.body) {
        document.body.appendChild(probeEl);
      }
      return probeEl;
    }
    probeEl = document.createElement("span");
    probeEl.className = "vct-theme-probe";
    probeEl.setAttribute("aria-hidden", "true");
    mount.appendChild(probeEl);
    return probeEl;
  }

  function readCustomProp(node, name) {
    const inlineVal = node?.style?.getPropertyValue?.(name)?.trim();
    if (inlineVal) return inlineVal;
    if (typeof window === "undefined" || typeof window.getComputedStyle !== "function" || !node) return "";
    return window.getComputedStyle(node).getPropertyValue(name)?.trim() || "";
  }

  function isProbeStyled(cs) {
    if (!cs) return false;
    if (cs.position !== undefined && cs.position !== "fixed") return false;
    if (cs.visibility !== undefined && cs.visibility !== "hidden") return false;
    return true;
  }

  function getHostBgRaw(root, probe, preferLiteral = false) {
    const body = typeof document !== "undefined" ? document.body : null;
    const sources = [body, probe, root];
    let firstAny = "";
    for (const node of sources) {
      if (!node) continue;
      for (const prop of ["--background", "--vscode-editor-background"]) {
        const val = readCustomProp(node, prop);
        if (!val) continue;
        if (!preferLiteral) return val;
        if (!firstAny) firstAny = val;
        if (!/^var\(/i.test(val)) return val;
      }
    }
    return firstAny;
  }

  function setRootAttrIfChanged(root, name, value) {
    if (root.getAttribute(name) !== value) root.setAttribute(name, value);
  }

  function resolveScheme(root, probe, cs, probeStyled, osLight, forcedColors) {
    const rawHostBg = getHostBgRaw(root, probe, forcedColors || !probeStyled);
    if (!rawHostBg) return osLight ? "light" : "dark";
    const baseRgb = osLight ? [255, 255, 255] : [15, 17, 22];
    if (!/^var\(/i.test(rawHostBg)) {
      const directRgb = parseCssColor(rawHostBg, baseRgb);
      if (directRgb) return relativeLuminance(directRgb) >= 0.45 ? "light" : "dark";
    }
    if (!forcedColors && probeStyled && cs) {
      const bgRgb = parseCssColor(cs.color, baseRgb);
      if (bgRgb) return relativeLuminance(bgRgb) >= 0.45 ? "light" : "dark";
    }
    return osLight ? "light" : "dark";
  }

  let resolvedBgRgb = [15, 17, 22];

  function getResolvedBgRgb() {
    return [...resolvedBgRgb];
  }

  function syncTheme() {
    if (typeof document === "undefined" || !document.documentElement) return null;
    const root = document.documentElement;
    const probe = ensureProbe();
    const cs = probe && typeof window?.getComputedStyle === "function" ? window.getComputedStyle(probe) : null;
    const probeStyled = isProbeStyled(cs);
    const osLight = Boolean(typeof window?.matchMedia === "function" && window.matchMedia("(prefers-color-scheme: light)").matches);
    const forcedColors = Boolean(typeof window?.matchMedia === "function" && window.matchMedia("(forced-colors: active)").matches);

    const scheme = resolveScheme(root, probe, cs, probeStyled, osLight, forcedColors);
    setRootAttrIfChanged(root, "data-vct-scheme", scheme);

    const fallbackBg = scheme === "light" ? [246, 247, 249] : [15, 17, 22];
    const parsedBg = !forcedColors && probeStyled && cs ? parseCssColor(cs.color, fallbackBg) : null;
    resolvedBgRgb = parsedBg || fallbackBg;

    const accentRgb = !forcedColors && probeStyled && cs ? parseCssColor(cs.backgroundColor, resolvedBgRgb) : null;
    if (accentRgb) {
      setRootAttrIfChanged(root, "data-vct-accent-fg", pickContrastInk(accentRgb));
    } else {
      setRootAttrIfChanged(root, "data-vct-accent-fg", scheme === "light" ? "light" : "dark");
    }
    return { scheme, accentFg: root.getAttribute("data-vct-accent-fg") };
  }

  function isStyleMutation(mutation) {
    if (!mutation) return false;
    if (mutation.type === "characterData") {
      const parentTag = String(mutation.target?.parentNode?.tagName || "").toUpperCase();
      return parentTag === "STYLE";
    }
    if (mutation.type === "attributes") {
      const targetTag = String(mutation.target?.tagName || "").toUpperCase();
      return targetTag === "LINK" || targetTag === "STYLE";
    }
    if (mutation.type === "childList") {
      const targetTag = String(mutation.target?.tagName || "").toUpperCase();
      if (targetTag === "STYLE") return true;
      for (const node of [...Array.from(mutation.addedNodes || []), ...Array.from(mutation.removedNodes || [])]) {
        const tag = String(node?.tagName || "").toUpperCase();
        if (tag === "STYLE" || tag === "LINK") return true;
      }
      return false;
    }
    return false;
  }

  function isStylesheetLink(node) {
    if (String(node?.tagName || "").toUpperCase() !== "LINK") return false;
    const rel = String(node.getAttribute?.("rel") || node.rel || "").trim().toLowerCase();
    return !rel || rel.split(/\s+/).includes("stylesheet");
  }

  function initThemeSync() {
    if (typeof document === "undefined" || !document.documentElement) return () => {};
    if (activeCleanup) {
      activeCleanup();
      activeCleanup = null;
    }

    syncTheme();
    const attrOpts = { attributes: true, attributeFilter: ["style", "class", "data-theme"] };
    const headOpts = {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["href", "disabled", "media", "rel"]
    };
    let bodyObserved = false;
    let observedHead = null;
    const attrObserver = typeof MutationObserver === "function" ? new MutationObserver(() => { syncTheme(); }) : null;
    const headObserver = typeof MutationObserver === "function"
      ? new MutationObserver((mutations) => { if (mutations.some(isStyleMutation)) syncTheme(); })
      : null;
    const onStylesheetLoad = (e) => {
      if (isStylesheetLink(e?.target)) syncTheme();
    };
    const attachHeadListeners = () => {
      if (!document.head || observedHead === document.head) return;
      if (observedHead) observedHead.removeEventListener?.("load", onStylesheetLoad, true);
      observedHead = document.head;
      headObserver?.observe(observedHead, headOpts);
      observedHead.addEventListener?.("load", onStylesheetLoad, true);
    };

    if (attrObserver) {
      attrObserver.observe(document.documentElement, attrOpts);
      if (document.body) {
        attrObserver.observe(document.body, attrOpts);
        bodyObserved = true;
      }
    }
    attachHeadListeners();

    const onDomReady = () => {
      if (attrObserver && document.body && !bodyObserved) {
        attrObserver.observe(document.body, attrOpts);
        bodyObserved = true;
      }
      attachHeadListeners();
      syncTheme();
    };
    if (document.readyState === "loading" && typeof document.addEventListener === "function") {
      document.addEventListener("DOMContentLoaded", onDomReady, { once: true });
    }

    const mqScheme = typeof window?.matchMedia === "function" ? window.matchMedia("(prefers-color-scheme: light)") : null;
    const mqForced = typeof window?.matchMedia === "function" ? window.matchMedia("(forced-colors: active)") : null;
    const onMqChange = () => { syncTheme(); };
    if (mqScheme?.addEventListener) mqScheme.addEventListener("change", onMqChange);
    if (mqForced?.addEventListener) mqForced.addEventListener("change", onMqChange);

    const onPageHide = () => { cleanup(); };
    const cleanup = () => {
      attrObserver?.disconnect();
      headObserver?.disconnect();
      observedHead?.removeEventListener?.("load", onStylesheetLoad, true);
      observedHead = null;
      document.removeEventListener?.("DOMContentLoaded", onDomReady);
      if (mqScheme?.removeEventListener) mqScheme.removeEventListener("change", onMqChange);
      if (mqForced?.removeEventListener) mqForced.removeEventListener("change", onMqChange);
      window?.removeEventListener?.("pagehide", onPageHide);
      if (probeEl?.parentNode) probeEl.parentNode.removeChild(probeEl);
      probeEl = null;
      if (activeCleanup === cleanup) activeCleanup = null;
    };
    activeCleanup = cleanup;
    window?.addEventListener?.("pagehide", onPageHide, { once: true });
    return cleanup;
  }

  window.VctThemeSync = {
    INK_HEX,
    syncTheme,
    initThemeSync,
    getResolvedBgRgb,
    parseCssColor,
    parseCssColorRgba,
    relativeLuminance,
    contrastRatio,
    pickContrastInk
  };

  if (typeof document !== "undefined") initThemeSync();
})();
