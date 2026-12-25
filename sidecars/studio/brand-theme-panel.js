(function () {
  const COLOR_KEYS = ["background", "surface", "primary", "accent", "text", "muted", "border"];
  const FONT_MODES = [
    { id: "download", label: "Download .woff2" },
    { id: "map", label: "Map to bundled" },
    { id: "passthrough", label: "Keep exact" }
  ];

  function getThemePolarity(rawBg) {
    const themeSync = window.VctThemeSync;
    if (typeof themeSync?.parseCssColor !== "function" || typeof themeSync?.relativeLuminance !== "function") {
      throw new Error("VctThemeSync must be loaded before brand-theme-panel.js");
    }
    const rgb = themeSync.parseCssColor(rawBg || "#101318");
    return rgb && themeSync.relativeLuminance(rgb) >= 0.45 ? "light" : "dark";
  }

  function safeColor(val, fallback) {
    if (typeof window.VctBrandPreview?.safeColor !== "function") {
      throw new Error("VctBrandPreview.safeColor must be loaded before brand-theme-panel.js");
    }
    return window.VctBrandPreview.safeColor(val, fallback);
  }

  function safeRadius(val, fallback) {
    if (typeof window.VctBrandPreview?.safeRadius !== "function") {
      throw new Error("VctBrandPreview.safeRadius must be loaded before brand-theme-panel.js");
    }
    return window.VctBrandPreview.safeRadius(val, fallback);
  }

  function formatFontFamilyCss(family, fallback) {
    if (typeof window.VctBrandPreview?.formatFontFamilyCss !== "function") {
      throw new Error("VctBrandPreview.formatFontFamilyCss must be loaded before brand-theme-panel.js");
    }
    return window.VctBrandPreview.formatFontFamilyCss(family, fallback);
  }

  function computeContrastInkHex(bgColor, backdropColor) {
    if (typeof window.VctBrandPreview?.computeContrastInkHex !== "function") {
      throw new Error("VctBrandPreview.computeContrastInkHex must be loaded before brand-theme-panel.js");
    }
    return window.VctBrandPreview.computeContrastInkHex(bgColor, backdropColor);
  }

  function computeMutedFallbackHex(surfaceColor, backdropColor) {
    if (typeof window.VctBrandPreview?.computeMutedFallbackHex !== "function") {
      throw new Error("VctBrandPreview.computeMutedFallbackHex must be loaded before brand-theme-panel.js");
    }
    return window.VctBrandPreview.computeMutedFallbackHex(surfaceColor, backdropColor);
  }

  function diffTokenDraft(origTheme, nextTokens) {
    const patch = {};
    const nextColors = nextTokens.colors || {};
    const origColors = origTheme?.colors || {};
    const changedColors = {};
    for (const key of COLOR_KEYS) {
      const nextVal = String(nextColors[key] || "").trim();
      const origVal = String(origColors[key] || "").trim();
      if (nextVal && nextVal !== origVal) changedColors[key] = nextVal;
    }
    if (Object.keys(changedColors).length > 0) patch.colors = changedColors;
    const nextFonts = nextTokens.fonts || {};
    const origFonts = origTheme?.fonts || {};
    const changedFonts = {};
    for (const role of ["heading", "body", "mono"]) {
      const nextVal = String(nextFonts[role] || "").trim();
      const origVal = String(origFonts[role] || "").trim();
      if (nextVal && nextVal !== origVal) changedFonts[role] = nextVal;
    }
    if (Object.keys(changedFonts).length > 0) patch.fonts = changedFonts;
    const nextCap = nextTokens.captions?.style || "clean";
    const origCap = origTheme?.captions?.style || "clean";
    if (nextCap !== origCap) patch.captions = { style: nextCap };
    return patch;
  }

  function applyCardThemeVars(node, theme) {
    const c = theme?.colors || {};
    const f = theme?.fonts || {};
    const tcBg = safeColor(c.background, "#101318");
    const tcSurface = safeColor(c.surface, "#1A1F28");
    const tcAccent = safeColor(c.accent, "#2DD4BF");
    const tcMuted = safeColor(c.muted, "") || computeMutedFallbackHex(tcSurface, tcBg);
    node.style.setProperty("--tc-bg", tcBg);
    node.style.setProperty("--tc-surface", tcSurface);
    node.style.setProperty("--tc-accent", tcAccent);
    node.style.setProperty("--tc-accent-fg", computeContrastInkHex(tcAccent, tcBg));
    node.style.setProperty("--tc-text", safeColor(c.text, "#F9FAFB"));
    node.style.setProperty("--tc-muted", tcMuted);
    node.style.setProperty("--tc-border", safeColor(c.border, "#2B3240"));
    node.style.setProperty("--tc-radius", safeRadius(theme?.borders?.radius, "6px"));
    node.style.setProperty("--tc-font-h", formatFontFamilyCss(f.heading, "var(--vct-font-sans)"));
    node.style.setProperty("--tc-font-b", formatFontFamilyCss(f.body, "var(--vct-font-sans)"));
  }

  function normalizeHexForPicker(raw) {
    const s = String(raw || "").trim();
    if (/^#[0-9a-f]{6}$/i.test(s)) return s;
    const m3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(s);
    if (m3) return `#${m3[1]}${m3[1]}${m3[2]}${m3[2]}${m3[3]}${m3[3]}`;
    return "#101318";
  }

  function buildThemeCard({ theme, isSelected, badgeLabel, el, onActivate }) {
    const card = el("button", `axis-card${isSelected ? " is-selected" : ""}`);
    card.type = "button";
    const preview = el("div", "tc-preview");
    applyCardThemeVars(preview, theme);

    const polarity = getThemePolarity(theme?.colors?.background);
    const miniHead = el("div", "axis-card-head");
    miniHead.append(
      el("span", "tc-mini-title", theme?.name || theme?.id || "Theme"),
      el("span", "tc-accent-pill", polarity)
    );
    const miniCard = el("div", "tc-mini-card");
    const dots = el("div", "tc-mini-dot-bar");
    for (const role of ["background", "surface", "primary", "accent", "text"]) {
      const safe = safeColor(theme?.colors?.[role], "");
      if (!safe) continue;
      const d = el("span", "tc-swatch-dot");
      d.style.setProperty("--swatch-bg", safe);
      dots.append(d);
    }
    miniCard.append(el("span", null, theme?.fonts?.heading || "Inter"), dots);
    preview.append(miniHead, miniCard);

    const meta = el("div", "axis-card-meta");
    meta.append(
      el("span", `badge ${isSelected ? "badge-ok" : "badge-muted"}`, isSelected ? "Active" : badgeLabel),
      el("span", null, `${theme?.fonts?.heading || "Inter"} / ${theme?.fonts?.body || "Inter"}`)
    );
    if (theme?.fontAudit?.status) {
      const s = theme.fontAudit.status;
      meta.append(el("span", `badge ${s === "bundled" || s === "downloaded" ? "badge-ok" : "badge-warn"}`, `font: ${s}`));
    }
    card.append(preview, meta);
    card.addEventListener("click", () => onActivate(theme));
    return card;
  }

  function buildTokenOverrideEditor({ draft, isLowConfidence, warnings, bundledFonts, captionStyles, el, onConfirm, onCancel, provCtx }) {
    const box = el("div", `token-editor-box${isLowConfidence ? " is-warning" : ""}`);
    const scopeHelper = !isLowConfidence ? window.VctBrandScope : null;
    const addFieldLabel = (field, text, fieldPath) => {
      const row = el("span", "prov-field-row");
      row.append(el("span", null, text));
      const ctrl = scopeHelper?.renderFieldResetControl?.({ ...provCtx, el, axis: "theme", fieldPath });
      if (ctrl) row.append(ctrl);
      field.append(row);
    };
    const head = el("div", "axis-card-head");
    head.append(
      el("strong", null, isLowConfidence ? "Confirm Low-Confidence DESIGN.md Tokens" : "Edit Active Theme Tokens"),
      el("span", `badge ${isLowConfidence ? "badge-warn" : "badge-accent"}`, isLowConfidence ? "review required" : "live edit")
    );
    box.append(head);
    if (Array.isArray(warnings) && warnings.length > 0) {
      for (const w of warnings.slice(0, 5)) box.append(el("div", "mono-dim", `⚠ ${w}`));
    }

    const colorDraft = { ...(draft.colors || {}) };
    const fontDraft = { ...(draft.fonts || {}) };
    const capDraft = { ...(draft.captions || {}) };

    const grid = el("div", "token-grid");
    for (const key of COLOR_KEYS) {
      const field = el("label", "token-field");
      addFieldLabel(field, `color.${key}`, `colors.${key}`);
      const row = el("div", "token-color-row");
      const picker = el("input", "token-color-picker");
      picker.type = "color";
      picker.value = normalizeHexForPicker(colorDraft[key]);
      const hexInput = el("input", "cfg-input token-hex-input");
      hexInput.type = "text";
      hexInput.value = colorDraft[key] || "";
      picker.addEventListener("input", () => { colorDraft[key] = picker.value; hexInput.value = picker.value; });
      hexInput.addEventListener("input", () => {
        colorDraft[key] = hexInput.value.trim();
        if (/^#[0-9a-f]{6}$/i.test(colorDraft[key])) picker.value = colorDraft[key];
      });
      row.append(picker, hexInput);
      field.append(row);
      grid.append(field);
    }

    const fontListId = "vct-bundled-fonts-datalist";
    const datalist = document.createElement("datalist");
    datalist.id = fontListId;
    for (const f of bundledFonts || []) {
      const opt = document.createElement("option");
      opt.value = f;
      datalist.append(opt);
    }

    for (const role of ["heading", "body", "mono"]) {
      const field = el("label", "token-field");
      addFieldLabel(field, `font.${role}`, `fonts.${role}`);
      const input = el("input", "cfg-input");
      input.type = "text";
      input.setAttribute("list", fontListId);
      input.value = fontDraft[role] || "";
      input.addEventListener("input", () => { fontDraft[role] = input.value.trim(); });
      field.append(input);
      grid.append(field);
    }

    const capField = el("label", "token-field");
    addFieldLabel(capField, "captions.style", "captions.style");
    const capSelect = el("select", "cfg-select");
    for (const style of captionStyles || ["none", "clean", "bold-highlight", "karaoke", "boxed"]) {
      const opt = document.createElement("option");
      opt.value = style;
      opt.textContent = style;
      if (capDraft.style === style) opt.selected = true;
      capSelect.append(opt);
    }
    capSelect.addEventListener("change", () => { capDraft.style = capSelect.value; });
    capField.append(capSelect);
    grid.append(capField);

    const errEl = el("div", "cfg-inline-err hidden");
    box.append(datalist, grid, errEl);
    const showErr = (msg) => { errEl.textContent = msg; errEl.classList.toggle("hidden", !msg); };
    const actions = el("div", "review-actions");
    const confirmBtn = el("button", "btn btn-primary btn-xs", isLowConfidence ? "Confirm & Install Theme" : "Save Token Overrides");
    confirmBtn.type = "button";
    confirmBtn.addEventListener("click", async () => {
      const colors = {};
      for (const key of COLOR_KEYS) {
        const val = (colorDraft[key] || "").trim();
        if (val) colors[key] = val;
      }
      const fonts = {};
      for (const role of ["heading", "body", "mono"]) {
        const val = (fontDraft[role] || "").trim();
        if (!val) { showErr(`Font "${role}" cannot be empty.`); return; }
        fonts[role] = val;
      }
      showErr("");
      const nextTokens = { colors, fonts, captions: { style: capDraft.style || "clean" } };
      const isScopedEdit = !isLowConfidence && Boolean(provCtx?.scope && provCtx.scope !== "workspace");
      const payload = isScopedEdit ? diffTokenDraft(draft, nextTokens) : nextTokens;
      if (isScopedEdit && Object.keys(payload).length === 0) { onCancel?.(); return; }
      confirmBtn.disabled = true;
      try {
        const result = await onConfirm(payload);
        if (result && result.ok === false) showErr(result.error || "Failed to save token overrides.");
      } catch (err) {
        showErr(err?.message || "Failed to save token overrides.");
      } finally {
        confirmBtn.disabled = false;
      }
    });
    const cancelBtn = el("button", "btn btn-ghost btn-xs", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", onCancel);
    actions.append(confirmBtn, cancelBtn);
    box.append(actions);
    return box;
  }

  function renderThemePanel(ctx) {
    const {
      el, axes, profile, uiState, onRerender, onProfileUpdate,
      onInstallTheme, onResolveFonts, onLoadCatalog, provCtx = null
    } = ctx;
    const root = el("div", "stack-sm");
    const axisProvBar = provCtx && window.VctBrandScope?.renderAxisProvenanceBar?.({ ...provCtx, el, axis: "theme" });
    if (axisProvBar) root.append(axisProvBar);
    const activeTheme = profile?.theme || null;
    const activeId = activeTheme?.id || "";

    // Toolbar: Search + Source chips + Catalog refresh + Edit Active Tokens
    const resultsWrap = el("div", "stack-sm");
    const toolbar = el("div", "cfg-toolbar");
    const search = el("input", "cfg-input cfg-search");
    search.type = "search";
    search.placeholder = "Search built-in, installed, frame-presets, awesome-design-md...";
    search.value = uiState.themeSearch || "";
    search.addEventListener("input", () => {
      uiState.themeSearch = search.value;
      renderThemeResults(resultsWrap);
    });
    const fontModeSel = el("select", "cfg-select");
    fontModeSel.setAttribute("aria-label", "Font handling mode for installs");
    for (const fm of FONT_MODES) {
      const opt = document.createElement("option");
      opt.value = fm.id;
      opt.textContent = fm.label;
      if ((uiState.fontMode || "download") === fm.id) opt.selected = true;
      fontModeSel.append(opt);
    }
    fontModeSel.addEventListener("change", () => { uiState.fontMode = fontModeSel.value; });
    const editBtn = el("button", "btn btn-ghost btn-xs", uiState.editingActiveTokens ? "Close Editor" : "Edit Tokens");
    editBtn.type = "button";
    editBtn.disabled = !activeTheme;
    editBtn.addEventListener("click", () => { uiState.editingActiveTokens = !uiState.editingActiveTokens; onRerender(); });
    toolbar.append(search, fontModeSel, editBtn);
    root.append(toolbar);

    const filterRow = el("div", "cfg-filter-row");
    for (const [id, label] of [
      ["all", "All"], ["builtin", "Built-in"], ["installed", "Installed"],
      ["hyperframes-frame-preset", "HyperFrames (13)"], ["awesome-design-md", "awesome-design-md"]
    ]) {
      const chip = el("button", `cfg-chip${(uiState.themeSource || "all") === id ? " is-active" : ""}`, label);
      chip.type = "button";
      chip.addEventListener("click", () => {
        uiState.themeSource = id;
        if ((id === "hyperframes-frame-preset" || id === "awesome-design-md") && !uiState.catalogLoaded && !uiState.catalogLoading) {
          onLoadCatalog(false);
        }
        onRerender();
      });
      filterRow.append(chip);
    }
    const refreshCatBtn = el("button", "btn btn-ghost btn-xs", uiState.catalogLoading ? "Loading..." : "Sync Catalog");
    refreshCatBtn.type = "button";
    refreshCatBtn.disabled = Boolean(uiState.catalogLoading);
    refreshCatBtn.addEventListener("click", () => onLoadCatalog(true));
    filterRow.append(refreshCatBtn);
    root.append(filterRow);

    // Pending low-confidence confirmation editor
    if (uiState.pendingThemeConfirm) {
      const pending = uiState.pendingThemeConfirm;
      root.append(
        buildTokenOverrideEditor({
          draft: pending.theme,
          isLowConfidence: true,
          warnings: pending.warnings || [],
          bundledFonts: axes?.bundledFonts,
          captionStyles: axes?.captionStyles,
          el,
          onConfirm: (overrides) => onInstallTheme({
            source: pending.source,
            slug: pending.slug,
            fontMode: uiState.fontMode || "download",
            allowLowConfidence: true,
            overrides
          }),
          onCancel: () => { uiState.pendingThemeConfirm = null; onRerender(); }
        })
      );
    } else if (uiState.editingActiveTokens && activeTheme) {
      root.append(
        buildTokenOverrideEditor({
          draft: activeTheme,
          isLowConfidence: false,
          warnings: [],
          bundledFonts: axes?.bundledFonts,
          captionStyles: axes?.captionStyles,
          el,
          provCtx,
          onConfirm: async (overrides) => {
            const res = await onProfileUpdate({ axis: "theme", patch: overrides });
            if (res?.ok) { uiState.editingActiveTokens = false; onRerender(); }
            return res;
          },
          onCancel: () => { uiState.editingActiveTokens = false; onRerender(); }
        })
      );
    }

    // Active Font Audit box
    const auditSlots = Array.isArray(axes?.fontAuditSlots) ? axes.fontAuditSlots : [];
    if (activeTheme && auditSlots.length > 0) {
      const auditBox = el("div", "font-audit-box");
      const aHead = el("div", "axis-card-head");
      aHead.append(el("span", "spec-label", "Font Audit (Active Theme)"));
      const btnGroup = el("div", "review-actions");
      for (const fm of FONT_MODES) {
        const b = el("button", "btn btn-ghost btn-xs", fm.label);
        b.type = "button";
        b.addEventListener("click", () => onResolveFonts(fm.id));
        btnGroup.append(b);
      }
      aHead.append(btnGroup);
      auditBox.append(aHead);
      for (const slot of auditSlots) {
        const row = el("div", "font-slot-row");
        const ok = slot.status === "bundled" || slot.status === "downloaded";
        row.append(
          el("span", "mono-dim", `${slot.role}: ${slot.requestedFamily}`),
          el("span", `badge ${ok ? "badge-ok" : "badge-warn"}`, slot.status === "missing" ? `missing (→ ${slot.mappedFamily})` : slot.status)
        );
        auditBox.append(row);
      }
      root.append(auditBox);
    }

    function renderThemeResults(target) {
      const nodes = [];
      const q = (uiState.themeSearch || "").trim().toLowerCase();
      const src = uiState.themeSource || "all";
      const matchesQ = (t) => !q || String(t?.name || "").toLowerCase().includes(q) || String(t?.id || t?.slug || "").toLowerCase().includes(q);

      const cards = [];
      if (src === "all" || src === "builtin") {
        for (const t of (axes?.builtinThemes || []).filter(matchesQ)) {
          cards.push(buildThemeCard({
            theme: t, isSelected: activeId === t.id, badgeLabel: "built-in", el,
            onActivate: (theme) => onProfileUpdate({ axis: "theme", presetId: theme.id, replace: true })
          }));
        }
      }
      if (src === "all" || src === "installed") {
        for (const rec of (axes?.installedThemes || []).filter((r) => matchesQ(r.theme || r))) {
          const t = rec.theme || rec;
          cards.push(buildThemeCard({
            theme: t, isSelected: activeId === t.id, badgeLabel: "installed", el,
            onActivate: (theme) => onProfileUpdate({ axis: "theme", patch: theme, replace: true })
          }));
        }
      }
      if (cards.length > 0) {
        const grid = el("div", "axis-grid");
        grid.append(...cards);
        nodes.push(grid);
      }

      if (src === "all" || src === "hyperframes-frame-preset" || src === "awesome-design-md") {
        const catHead = el("div", "axis-card-head");
        catHead.append(el("span", "spec-label", "Theme Catalog (frame-presets & awesome-design-md)"));
        if (!uiState.catalogLoaded && !uiState.catalogLoading) {
          const loadBtn = el("button", "btn btn-accent btn-xs", "Load Catalog");
          loadBtn.type = "button";
          loadBtn.addEventListener("click", () => onLoadCatalog(false));
          catHead.append(loadBtn);
        }
        nodes.push(catHead);

        if (Array.isArray(uiState.catalogWarnings) && uiState.catalogWarnings.length > 0) {
          for (const w of uiState.catalogWarnings) nodes.push(el("div", "mono-dim", `⚠ ${w}`));
        }

        const hfItems = (src === "all" || src === "hyperframes-frame-preset") ? (uiState.catalog?.hyperframesPresets || []).filter(matchesQ) : [];
        const awItems = (src === "all" || src === "awesome-design-md") ? (uiState.catalog?.awesomeDesignMd || []).filter(matchesQ) : [];
        const combined = [...hfItems, ...awItems];

        if (uiState.catalogLoaded && combined.length === 0) {
          nodes.push(el("div", "empty-note", "No catalog themes match your filter."));
        } else if (combined.length > 0) {
          const list = el("div", "catalog-list");
          const installedKeys = new Set((axes?.installedThemes || []).map((t) => `${t.source || "custom"}:${t.slug || t.theme?.id}`));
          const limit = 120;
          for (const item of combined.slice(0, limit)) {
            const isInstalled = installedKeys.has(`${item.source}:${item.slug}`);
            const row = el("div", "catalog-row");
            const main = el("div", "catalog-row-main");
            main.append(
              el("span", "axis-card-title", item.name || item.slug),
              el("span", `badge ${item.source === "hyperframes-frame-preset" ? "badge-accent" : "badge-muted"}`,
                item.source === "hyperframes-frame-preset" ? "HyperFrames" : "awesome-design-md")
            );
            if (isInstalled) main.append(el("span", "badge badge-ok", "installed"));
            const btn = el("button", "btn btn-xs btn-primary", isInstalled ? "Use" : "Install");
            btn.type = "button";
            btn.addEventListener("click", () => onInstallTheme({
              source: item.source,
              slug: item.slug,
              fontMode: uiState.fontMode || "download"
            }));
            row.append(main, btn);
            list.append(row);
          }
          nodes.push(list);
          if (combined.length > limit) {
            nodes.push(el("div", "mono-dim", `Showing ${limit} of ${combined.length} catalog themes. Narrow your search to see more.`));
          }
        }
      }
      target.replaceChildren(...nodes);
    }

    renderThemeResults(resultsWrap);
    root.append(resultsWrap);
    return root;
  }

  window.VctBrandThemePanel = { renderThemePanel };
})();
