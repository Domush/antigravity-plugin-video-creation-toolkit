(function () {
  const SVG_NS = "http://www.w3.org/2000/svg";
  const SAFE_COLOR_RE = /^(?:#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgba?|hsla?)\(\s*[\d.\s,%+\/-]+\s*\))$/;
  const SAFE_RADIUS_RE = /^(?:0|\d+(?:\.\d+)?(?:px|rem|em|%))(?:\s+(?:0|\d+(?:\.\d+)?(?:px|rem|em|%))){0,3}$/i;

  function safeColor(val, fallback) {
    const clean = typeof val === "string" ? val.trim() : "";
    return SAFE_COLOR_RE.test(clean) ? clean : fallback;
  }

  function safeRadius(val, fallback) {
    const clean = typeof val === "string" ? val.trim() : "";
    return SAFE_RADIUS_RE.test(clean) ? clean : fallback;
  }

  function mkEl(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function parseResolution(resStr) {
    const m = /^(\d+)x(\d+)$/i.exec(String(resStr || ""));
    if (!m) return { w: 1920, h: 1080 };
    return { w: Math.max(64, Number(m[1])), h: Math.max(64, Number(m[2])) };
  }

  function buildSafeZoneSvg(resolution, safeZones, className) {
    const { w, h } = parseResolution(resolution);
    const sz = safeZones && typeof safeZones === "object" ? safeZones : { top: 0, right: 0, bottom: 0, left: 0 };
    const svg = document.createElementNS(SVG_NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    svg.setAttribute("class", className);
    svg.setAttribute("aria-hidden", "true");
    const rect = document.createElementNS(SVG_NS, "rect");
    const x = Math.max(0, Number(sz.left) || 0);
    const y = Math.max(0, Number(sz.top) || 0);
    const rw = Math.max(20, w - x - (Number(sz.right) || 0));
    const rh = Math.max(20, h - y - (Number(sz.bottom) || 0));
    rect.setAttribute("x", String(x));
    rect.setAttribute("y", String(y));
    rect.setAttribute("width", String(rw));
    rect.setAttribute("height", String(rh));
    rect.setAttribute("fill", "none");
    rect.setAttribute("class", "ix-wf-safe-rect");
    rect.setAttribute("stroke-width", String(Math.max(4, Math.round(Math.min(w, h) * 0.014))));
    rect.setAttribute("stroke-dasharray", `${Math.round(Math.min(w, h) * 0.05)} ${Math.round(Math.min(w, h) * 0.035)}`);
    svg.appendChild(rect);
    return svg;
  }

  function formatFontFamilyCss(family, fallback) {
    const clean = String(family || "").replace(/["\\;\r\n]/g, "").trim();
    return clean ? `"${clean}", ${fallback}` : fallback;
  }

  const MUTED_ON_LIGHT = "#475569";
  const MUTED_ON_DARK = "#94A3B8";
  const MUTED_ON_LIGHT_RGB = [71, 85, 105];
  const MUTED_ON_DARK_RGB = [148, 163, 184];

  function requireThemeSync() {
    const themeSync = window.VctThemeSync;
    if (
      typeof themeSync?.parseCssColor !== "function"
      || typeof themeSync?.pickContrastInk !== "function"
      || typeof themeSync?.relativeLuminance !== "function"
      || typeof themeSync?.contrastRatio !== "function"
    ) {
      throw new Error("VctThemeSync must be loaded before brand-preview.js");
    }
    return themeSync;
  }

  function computeContrastInkHex(bgColor, backdropColor) {
    const themeSync = requireThemeSync();
    const backdropRgb = backdropColor ? themeSync.parseCssColor(backdropColor) : null;
    const rgb = themeSync.parseCssColor(bgColor, backdropRgb) || backdropRgb || themeSync.getResolvedBgRgb?.() || null;
    if (!rgb) return themeSync.INK_HEX?.dark || "#06131d";
    const inkKey = themeSync.pickContrastInk(rgb);
    return themeSync.INK_HEX?.[inkKey] || (inkKey === "light" ? "#ffffff" : "#06131d");
  }

  function computeMutedFallbackHex(surfaceColor, backdropColor) {
    const themeSync = requireThemeSync();
    const backdropRgb = backdropColor ? themeSync.parseCssColor(backdropColor) : null;
    const rgb = themeSync.parseCssColor(surfaceColor, backdropRgb) || backdropRgb || themeSync.getResolvedBgRgb?.() || null;
    if (!rgb) return MUTED_ON_DARK;
    const surfaceLum = themeSync.relativeLuminance(rgb);
    const vsLightMuted = themeSync.contrastRatio(surfaceLum, themeSync.relativeLuminance(MUTED_ON_DARK_RGB));
    const vsDarkMuted = themeSync.contrastRatio(surfaceLum, themeSync.relativeLuminance(MUTED_ON_LIGHT_RGB));
    const bestHex = vsDarkMuted >= vsLightMuted ? MUTED_ON_LIGHT : MUTED_ON_DARK;
    if (Math.max(vsDarkMuted, vsLightMuted) >= 4.5) return bestHex;
    const vsWhite = themeSync.contrastRatio(surfaceLum, 1);
    const vsBlack = themeSync.contrastRatio(surfaceLum, 0);
    return vsWhite >= vsBlack ? "#FFFFFF" : "#000000";
  }

  function renderIntersectionPreview(profile, deps = {}) {
    const el = deps.el || mkEl;
    const scopeHelper = window.VctBrandScope;
    const scope = deps.scope || "workspace";
    const seriesId = deps.seriesId || null;
    const videoId = deps.videoId || null;
    const wrap = el("div", "ix-preview");

    const head = el("div", "ix-preview-head");
    const titleGroup = el("div", "block-title-row");
    titleGroup.append(el("span", "spec-label", "Live Intersection Preview"));
    if (profile?.activeBundle) {
      titleGroup.append(el("span", "badge badge-accent", `Bundle: ${profile.activeBundle}`));
    }
    if (scope !== "workspace" && scopeHelper) {
      const sLabel = scope === "series"
        ? `Series: ${scopeHelper.getSeriesDisplayName(seriesId, deps.libraryCtx)}`
        : "This Video";
      titleGroup.append(el("span", "badge badge-series", sLabel));
    }
    head.append(titleGroup);
    head.append(el("span", "mono-dim", profile?.name || "Unconfigured"));
    wrap.append(head);

    if (!profile) {
      const target = scopeHelper?.getSaveTargetPath?.(scope, seriesId, videoId) || ".vct/profile.json";
      wrap.append(el("div", "empty-note", `Choose a starting Bundle below to initialize ${target}.`));
      return wrap;
    }

    const fmt = profile.format || {};
    const theme = profile.theme || {};
    const med = profile.medium || {};
    const ed = profile.editorial || {};
    const colors = theme.colors || {};
    const fonts = theme.fonts || {};
    const cap = theme.captions || {};
    const mg = med.motionGrammar || {};
    const sc = ed.script || {};
    const vo = ed.voiceover || {};
    const sfx = ed.sfx || {};

    const grid = el("div", "ix-preview-grid");

    // 1. Format wireframe column
    const wfCol = el("div", "ix-wf-col");
    const { w, h } = parseResolution(fmt.resolution);
    const wfBox = el("div", "ix-wf-box");
    wfBox.style.setProperty("--wf-ratio", `${w} / ${h}`);
    wfBox.append(buildSafeZoneSvg(fmt.resolution, fmt.safeZones, "ix-wf-svg"));
    wfCol.append(
      wfBox,
      el("div", "ix-wf-meta", `${fmt.aspectRatio || "--"} · ${fmt.fps || "--"}fps\n${fmt.resolution || "--"} · ${fmt.targetLufs ?? "--"} LUFS`)
    );

    // 2. Theme live swatch + font pairing card
    const tCard = el("div", "ix-theme-card");
    const themeSync = requireThemeSync();
    const pvBg = safeColor(colors.background, "#101318");
    const pvSurface = safeColor(colors.surface, "#1A1F28");
    const pvAccent = safeColor(colors.accent, "#2DD4BF");
    const pvMuted = safeColor(colors.muted, "") || computeMutedFallbackHex(pvSurface, pvBg);
    const pvBgRgb = themeSync.parseCssColor(pvBg);
    const pvSurfaceRgb = themeSync.parseCssColor(pvSurface, pvBgRgb) || pvBgRgb;
    const pvSurfaceBackdrop = pvSurfaceRgb
      ? `rgb(${pvSurfaceRgb[0]}, ${pvSurfaceRgb[1]}, ${pvSurfaceRgb[2]})`
      : pvBg;
    tCard.style.setProperty("--pv-bg", pvBg);
    tCard.style.setProperty("--pv-surface", pvSurface);
    tCard.style.setProperty("--pv-accent", pvAccent);
    tCard.style.setProperty("--pv-accent-fg", computeContrastInkHex(pvAccent, pvSurfaceBackdrop));
    tCard.style.setProperty("--pv-text", safeColor(colors.text, "#F9FAFB"));
    tCard.style.setProperty("--pv-muted", pvMuted);
    tCard.style.setProperty("--pv-border", safeColor(colors.border, "#2B3240"));
    tCard.style.setProperty("--pv-radius", safeRadius(theme.borders?.radius, "8px"));
    tCard.style.setProperty("--pv-font-heading", formatFontFamilyCss(fonts.heading, "var(--vct-font-sans)"));
    tCard.style.setProperty("--pv-font-body", formatFontFamilyCss(fonts.body, "var(--vct-font-sans)"));
    tCard.style.setProperty("--pv-font-mono", formatFontFamilyCss(fonts.mono, "var(--vct-font-mono)"));

    const tTop = el("div", "ix-theme-top");
    tTop.append(el("div", "ix-theme-heading", theme.name || fonts.heading || "Heading Sample"));
    const swatches = el("div", "ix-swatches");
    for (const role of ["background", "surface", "primary", "accent", "text"]) {
      const hex = safeColor(colors[role], "");
      if (!hex) continue;
      const btn = el("button", "ix-swatch-btn");
      btn.type = "button";
      btn.style.setProperty("--swatch-bg", hex);
      btn.title = `${role}: ${hex} (click to copy)`;
      btn.addEventListener("click", async () => {
        if (!window.VctStudioClipboard || typeof window.VctStudioClipboard.copyText !== "function") {
          throw new Error("VctStudioClipboard must be loaded before brand-preview.js");
        }
        const ok = await window.VctStudioClipboard.copyText(hex);
        deps.setStatusText?.(ok ? `Copied ${role} ${hex}` : `Copy failed for ${role} ${hex}`);
      });
      swatches.append(btn);
    }
    tTop.append(swatches);

    const tSurface = el("div", "ix-theme-surface");
    tSurface.append(
      el("span", "ix-theme-body", `${fonts.heading || "Inter"} / ${fonts.body || "Inter"}`),
      el("span", "ix-theme-pill", `${fonts.mono || "Mono"} · 00:12:04`)
    );

    const capSample = el("div", "ix-caption-sample");
    capSample.append(
      el("span", null, `Caption (${cap.style || "clean"}): "Keep it `),
      el("span", "ix-caption-hi", sc.tone || "crisp"),
      el("span", null, ` at ${sc.targetWpm ?? 150} wpm"`)
    );

    tCard.append(tTop, tSurface, capSample);
    grid.append(wfCol, tCard);
    wrap.append(grid);

    // 3. Medium & Voice/Editorial summary strip
    const metaStrip = el("div", "ix-meta-strip");
    metaStrip.append(
      el("span", "badge badge-accent", med.engine || "hyperframes"),
      el("span", `badge ${med.runtime === "webgpu" ? "badge-webgpu" : "badge-muted"}`, med.runtime === "webgpu" ? "WebGPU" : (med.runtime || "gsap-dom")),
      el("span", "badge", mg.cadence || mg.easing || "motion"),
      el("span", "badge", `${sc.language || "en"} · ${sc.targetAudience || "end-users"}`),
      el("span", "badge", `Voice: ${vo.voiceName || "default"}`),
      el("span", "badge badge-muted", `SFX: ${sfx.pack || "default"} (${sfx.accentDb ?? -18}dB)`)
    );
    wrap.append(metaStrip);

    if (med.runtime === "webgpu") {
      wrap.append(
        el("div", "ix-webgpu-note", `WebGPU required for "${med.name || med.id}". Automatic fallback: ${med.fallbackMediumId || "editorial-dark-ui"}.`)
      );
    }

    return wrap;
  }

  window.VctBrandPreview = {
    renderIntersectionPreview,
    buildSafeZoneSvg,
    parseResolution,
    formatFontFamilyCss,
    computeContrastInkHex,
    computeMutedFallbackHex,
    safeColor,
    safeRadius
  };
})();
