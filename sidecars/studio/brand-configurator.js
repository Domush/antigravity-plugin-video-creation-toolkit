(function () {
  const SUBTABS = [
    { id: "bundles", label: "Bundles" },
    { id: "format", label: "Format" },
    { id: "theme", label: "Theme" },
    { id: "medium", label: "Medium & Motion" },
    { id: "editorial", label: "Voice & Editorial" },
    { id: "shots", label: "Shot Recipes" }
  ];

  const state = {
    activeSubtab: "bundles",
    axes: null,
    axesLoadedFor: null,
    axesLoading: false,
    profile: null,
    saveStatus: "idle",
    saveMessage: "",
    mediumFilter: "all",
    mediumSearch: "",
    themeSearch: "",
    themeSource: "all",
    fontMode: "download",
    editingActiveTokens: false,
    pendingThemeConfirm: null,
    catalog: null,
    catalogLoaded: false,
    catalogLoading: false,
    catalogWarnings: [],
    auditionVoiceId: null,
    fontCssVersion: 0,
    workspaceGen: 0,
    lastDeps: null,
    lastBrandSystem: null
  };

  function defaultEl(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function syncPreviewFontLink(deps) {
    if (!deps?.buildUrl) return;
    let link = document.getElementById("vct-preview-fonts");
    if (!link) {
      link = document.createElement("link");
      link.id = "vct-preview-fonts";
      link.rel = "stylesheet";
      document.head.appendChild(link);
    }
    const nextHref = deps.buildUrl("/api/fonts/css", { v: state.fontCssVersion || 1 });
    if (link.getAttribute("href") !== nextHref) link.setAttribute("href", nextHref);
  }

  function setSaveBanner(status, message) {
    state.saveStatus = status;
    state.saveMessage = message;
    const bar = document.getElementById("brand-save-bar");
    if (!bar) return;
    bar.className = `brand-save-bar${status === "saving" ? " is-saving" : status === "ok" ? " is-ok" : status === "err" ? " is-err" : ""}`;
    bar.textContent = message;
  }

  async function apiJson(deps, path, options = {}) {
    const res = await deps.apiFetch(deps.buildUrl(path, options.query || {}), {
      method: options.method || "GET",
      ...(options.body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) } : {})
    });
    let payload = null;
    try { payload = await res.json(); } catch { payload = null; }
    if (!res.ok) throw new Error(payload?.error || `HTTP ${res.status}`);
    return payload;
  }

  async function loadAxes(deps, force = false) {
    if (!deps?.apiFetch || !deps?.buildUrl) return;
    const wsKey = deps.workspaceKey || "default";
    if (!force && state.axesLoadedFor === wsKey && state.axes) return;
    if (state.axesLoading) return;
    const gen = state.workspaceGen;
    state.axesLoading = true;
    try {
      const payload = await apiJson(deps, "/api/axes");
      if (gen !== state.workspaceGen) return;
      state.axes = payload;
      state.axesLoadedFor = wsKey;
      state.profile = payload?.profile ?? null;
      state.fontCssVersion += 1;
      syncPreviewFontLink(deps);
      rerender();
    } catch (err) {
      if (gen === state.workspaceGen) setSaveBanner("err", `Failed to load 5-axis catalog: ${err.message}`);
    } finally {
      if (gen === state.workspaceGen) state.axesLoading = false;
    }
  }

  async function loadCatalog(deps, forceRefresh = false) {
    if (state.catalogLoading) return;
    const gen = state.workspaceGen;
    state.catalogLoading = true;
    rerender();
    try {
      const payload = await apiJson(deps, "/api/themes/catalog", {
        query: forceRefresh ? { forceRefresh: "1" } : {}
      });
      if (gen !== state.workspaceGen) return;
      state.catalog = payload;
      state.catalogLoaded = true;
      state.catalogWarnings = Array.isArray(payload?.warnings) ? payload.warnings : [];
      if (state.catalogWarnings.length > 0) setSaveBanner("idle", `Catalog loaded (${state.catalogWarnings.length} warning(s))`);
    } catch (err) {
      if (gen !== state.workspaceGen) return;
      state.catalogWarnings = [err.message];
      setSaveBanner("err", `Catalog load failed: ${err.message}`);
    } finally {
      if (gen === state.workspaceGen) { state.catalogLoading = false; rerender(); }
    }
  }

  async function applyProfileUpdate(deps, body) {
    const gen = state.workspaceGen;
    setSaveBanner("saving", "Saving to .vct/profile.json...");
    try {
      const payload = await apiJson(deps, "/api/profile/update", { method: "POST", body });
      if (gen !== state.workspaceGen) return { ok: false, error: "Workspace changed" };
      state.profile = payload?.profile ?? null;
      if (state.axes) {
        state.axes.profile = payload.profile;
        state.axes.activeBundle = payload.activeBundle ?? null;
        if (Array.isArray(payload.fontAuditSlots)) state.axes.fontAuditSlots = payload.fontAuditSlots;
      }
      state.fontCssVersion += 1;
      syncPreviewFontLink(deps);
      const t = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      setSaveBanner("ok", `Saved to .vct/profile.json at ${t}`);
      deps.setStatusText?.("Profile saved");
      updateHeaderPills(payload.brandState || null);
      rerender();
      deps.onRefreshRequested?.();
      return { ok: true, payload };
    } catch (err) {
      if (gen === state.workspaceGen) {
        setSaveBanner("err", `Save failed: ${err.message}`);
        deps.setStatusText?.(`Profile error: ${err.message}`);
      }
      return { ok: false, error: err.message };
    }
  }

  async function installThemeAction(deps, body) {
    const gen = state.workspaceGen;
    setSaveBanner("saving", `Installing theme "${body.slug}"...`);
    try {
      const payload = await apiJson(deps, "/api/themes/install", { method: "POST", body });
      if (gen !== state.workspaceGen) return { ok: false, error: "Workspace changed" };
      if (payload?.needsConfirmation) {
        state.pendingThemeConfirm = {
          source: payload.source || body.source,
          slug: payload.slug || body.slug,
          theme: payload.theme,
          warnings: payload.warnings || []
        };
        setSaveBanner("idle", `Review extracted tokens for "${body.slug}" before saving.`);
        rerender();
        return { ok: true, needsConfirmation: true };
      }
      state.pendingThemeConfirm = null;
      if (payload?.profile) state.profile = payload.profile;
      if (state.axes) {
        if (Array.isArray(payload.installedThemes)) state.axes.installedThemes = payload.installedThemes;
        if (Array.isArray(payload.fontAuditSlots)) state.axes.fontAuditSlots = payload.fontAuditSlots;
        if (payload.profile) {
          state.axes.profile = payload.profile;
          state.axes.activeBundle = payload.profile.activeBundle ?? null;
        }
      }
      state.fontCssVersion += 1;
      syncPreviewFontLink(deps);
      setSaveBanner("ok", `Installed & activated "${body.slug}"`);
      updateHeaderPills(payload.brandState || null);
      rerender();
      deps.onRefreshRequested?.();
      return { ok: true, payload };
    } catch (err) {
      if (gen === state.workspaceGen) setSaveBanner("err", `Theme install failed: ${err.message}`);
      return { ok: false, error: err.message };
    }
  }

  async function resolveFontsAction(deps, fontMode) {
    const gen = state.workspaceGen;
    setSaveBanner("saving", `Resolving fonts (${fontMode})...`);
    try {
      const payload = await apiJson(deps, "/api/themes/fonts/resolve", { method: "POST", body: { fontMode } });
      if (gen !== state.workspaceGen) return;
      if (payload?.profile) state.profile = payload.profile;
      if (state.axes) {
        state.axes.profile = payload.profile;
        state.axes.activeBundle = payload.profile?.activeBundle ?? null;
        if (Array.isArray(payload.fontAuditSlots)) state.axes.fontAuditSlots = payload.fontAuditSlots;
      }
      state.fontCssVersion += 1;
      syncPreviewFontLink(deps);
      const warnCount = Array.isArray(payload?.warnings) ? payload.warnings.length : 0;
      setSaveBanner("ok", `Fonts updated (${fontMode}${warnCount ? `, ${warnCount} note(s)` : ""})`);
      rerender();
      deps.onRefreshRequested?.();
    } catch (err) {
      if (gen === state.workspaceGen) setSaveBanner("err", `Font resolution failed: ${err.message}`);
    }
  }

  async function selectVoiceAction(deps, voiceId, voiceName) {
    const gen = state.workspaceGen;
    setSaveBanner("saving", `Setting voice to ${voiceName}...`);
    try {
      const payload = await apiJson(deps, "/api/voices/select", { method: "POST", body: { voiceId } });
      if (gen !== state.workspaceGen) return;
      if (payload?.profile) state.profile = payload.profile;
      if (state.axes && payload?.profile) {
        state.axes.profile = payload.profile;
        state.axes.activeBundle = payload.profile.activeBundle ?? null;
      }
      setSaveBanner("ok", `Voice set to ${voiceName}`);
      rerender();
      deps.onRefreshRequested?.();
    } catch (err) {
      if (gen === state.workspaceGen) setSaveBanner("err", `Voice update failed: ${err.message}`);
    }
  }

  function updateHeaderPills(brandSystem) {
    const statusPill = document.getElementById("brand-status-pill");
    const specsPill = document.getElementById("brand-specs-pill");
    const sourceLabel = document.getElementById("brand-source-label");
    if (!statusPill) return;
    const p = brandSystem?.profile || state.profile;
    if (!p) {
      statusPill.textContent = brandSystem?.error ? "Invalid profile" : "Unconfigured";
      statusPill.className = `badge ${brandSystem?.error ? "badge-err" : "badge-muted"}`;
      specsPill?.classList.add("hidden");
      if (sourceLabel) sourceLabel.textContent = "";
      return;
    }
    statusPill.textContent = p.name || p.activeBundle || "Active Profile";
    statusPill.className = "badge badge-ok";
    if (specsPill) {
      specsPill.textContent = `${p.format?.aspectRatio || "--"} · ${p.format?.resolution || "--"} @ ${p.format?.fps || "--"}fps · ${p.medium?.engine || "--"}`;
      specsPill.classList.remove("hidden");
    }
    if (sourceLabel) sourceLabel.textContent = brandSystem?.source || "v2 profile.json";
  }

  function renderBundlesTab(el, deps) {
    const bundles = state.axes?.bundles || [];
    const activeBundle = state.profile?.activeBundle || null;
    const grid = el("div", "axis-grid");
    for (const b of bundles) {
      const selected = activeBundle === b.id;
      const card = el("button", `axis-card${selected ? " is-selected" : ""}`);
      card.type = "button";
      const head = el("div", "axis-card-head");
      head.append(el("span", "axis-card-title", b.name), selected ? el("span", "badge badge-ok", "Active") : el("span", "badge badge-muted", b.id));
      card.append(
        head,
        el("div", "axis-card-desc", b.description || ""),
        el("div", "axis-card-meta", `${b.format} · ${b.theme} · ${b.medium} · ${b.editorial}`)
      );
      card.addEventListener("click", () => applyProfileUpdate(deps, { bundleId: b.id }));
      grid.append(card);
    }
    return grid;
  }

  function renderFormatTab(el, deps) {
    const formats = state.axes?.formats || [];
    const activeId = state.profile?.format?.id || "";
    const grid = el("div", "axis-grid-compact");
    for (const fmt of formats) {
      const selected = activeId === fmt.id;
      const card = el("button", `axis-card${selected ? " is-selected" : ""}`);
      card.type = "button";
      const stage = el("div", "wf-thumb-stage");
      const parsed = window.VctBrandPreview?.parseResolution?.(fmt.resolution) || { w: 1920, h: 1080 };
      const box = el("div", "wf-thumb-box");
      box.style.setProperty("--wf-ratio", `${parsed.w} / ${parsed.h}`);
      if (window.VctBrandPreview?.buildSafeZoneSvg) {
        box.append(window.VctBrandPreview.buildSafeZoneSvg(fmt.resolution, fmt.safeZones, "wf-thumb-svg"));
      }
      stage.append(box);
      const sz = fmt.safeZones || {};
      card.append(
        stage,
        el("div", "axis-card-title", fmt.name || fmt.id),
        el("div", "axis-card-meta", `${fmt.aspectRatio} · ${fmt.resolution} · ${fmt.fps}fps`),
        el("div", "axis-card-meta", `LUFS ${fmt.targetLufs} · Safe T${sz.top ?? 0} R${sz.right ?? 0} B${sz.bottom ?? 0} L${sz.left ?? 0}`)
      );
      card.addEventListener("click", () => applyProfileUpdate(deps, { axis: "format", presetId: fmt.id, replace: true }));
      grid.append(card);
    }
    return grid;
  }

  function renderMediumTab(el, deps) {
    const wrap = el("div", "stack-sm");
    const resultsBox = el("div", "stack-sm");
    const toolbar = el("div", "cfg-toolbar");
    const search = el("input", "cfg-input cfg-search");
    search.type = "search";
    search.placeholder = "Filter 25 mediums by name, runtime, or tag...";
    search.value = state.mediumSearch;
    search.addEventListener("input", () => { state.mediumSearch = search.value; fillMediumResults(); });
    toolbar.append(search);
    for (const eng of ["all", "hyperframes", "blender", "ffmpeg"]) {
      const chip = el("button", `cfg-chip${state.mediumFilter === eng ? " is-active" : ""}`, eng === "all" ? "All (25)" : eng);
      chip.type = "button";
      chip.addEventListener("click", () => { state.mediumFilter = eng; rerender(); });
      toolbar.append(chip);
    }
    wrap.append(toolbar, resultsBox);

    function fillMediumResults() {
      const q = state.mediumSearch.trim().toLowerCase();
      const activeId = state.profile?.medium?.id || "";
      const filtered = (state.axes?.mediums || []).filter((m) => {
        if (state.mediumFilter !== "all" && m.engine !== state.mediumFilter) return false;
        if (!q) return true;
        return `${m.id} ${m.name} ${m.runtime} ${(m.aestheticTags || []).join(" ")}`.toLowerCase().includes(q);
      });
      if (filtered.length === 0) {
        resultsBox.replaceChildren(el("div", "empty-note", "No mediums match that filter."));
        return;
      }
      const grid = el("div", "axis-grid");
      for (const m of filtered) {
        const selected = activeId === m.id;
        const isWebGpu = m.runtime === "webgpu";
        const card = el("button", `axis-card${selected ? " is-selected" : ""}`);
        card.type = "button";
        const head = el("div", "axis-card-head");
        head.append(el("span", "axis-card-title", m.name || m.id));
        const badges = el("div", "axis-card-meta");
        badges.append(
          el("span", "badge badge-accent", m.engine),
          el("span", `badge ${isWebGpu ? "badge-webgpu" : "badge-muted"}`, isWebGpu ? "WebGPU Required" : m.runtime)
        );
        if (selected) badges.append(el("span", "badge badge-ok", "Active"));
        card.append(head, badges, el("div", "axis-card-desc", m.description || ""));
        card.append(el("div", "axis-card-meta", `Feel: ${m.motionGrammar?.cadence || m.motionGrammar?.easing || "custom"}`));
        if (isWebGpu) {
          card.append(el("div", "ix-webgpu-note", `Requires WebGPU browser. Fallback: ${m.fallbackMediumId || "editorial-dark-ui"}.`));
        }
        card.addEventListener("click", () => applyProfileUpdate(deps, { axis: "medium", presetId: m.id, replace: true }));
        grid.append(card);
      }
      resultsBox.replaceChildren(grid);
    }

    fillMediumResults();
    return wrap;
  }

  function renderShotsTab(el) {
    const wrap = el("div", "stack-sm");
    wrap.append(el("div", "empty-note", "Reference library of all 15 shot layouts. Layouts are applied per shot inside the Timeline tab."));
    const grid = el("div", "axis-grid");
    for (const s of state.axes?.shots || []) {
      const card = el("div", "axis-card is-readonly");
      const head = el("div", "axis-card-head");
      head.append(el("span", "axis-card-title", s.name || s.id), el("span", "badge badge-muted", `${s.defaultDurationSec ?? "--"}s`));
      const meta = el("div", "axis-card-meta");
      meta.append(el("span", "badge badge-accent", s.engine || "hyperframes"));
      for (const ar of s.aspectRatios || []) meta.append(el("span", "badge", ar));
      card.append(head, meta, el("div", "axis-card-desc", s.summary || ""));
      if (Array.isArray(s.inputs) && s.inputs.length > 0) {
        card.append(el("div", "axis-card-meta", `Slots: ${s.inputs.join(", ")}`));
      }
      grid.append(card);
    }
    wrap.append(grid);
    return wrap;
  }

  function rerender() {
    const root = document.getElementById("brand-configurator-root");
    const deps = state.lastDeps;
    if (!root || !deps) return;
    const el = deps.el || defaultEl;
    const wrap = el("div", "brand-cfg");

    const saveBar = el("div", `brand-save-bar${state.saveStatus === "saving" ? " is-saving" : state.saveStatus === "ok" ? " is-ok" : state.saveStatus === "err" ? " is-err" : ""}`, state.saveMessage || "Changes save immediately to .vct/profile.json");
    saveBar.id = "brand-save-bar";
    wrap.append(saveBar);

    if (window.VctBrandPreview?.renderIntersectionPreview) {
      wrap.append(window.VctBrandPreview.renderIntersectionPreview(state.profile, deps));
    }

    const tabBar = el("div", "axis-subtabs");
    tabBar.setAttribute("role", "tablist");
    for (const tab of SUBTABS) {
      const btn = el("button", `axis-subtab${state.activeSubtab === tab.id ? " is-active" : ""}`, tab.label);
      btn.type = "button";
      btn.setAttribute("role", "tab");
      btn.setAttribute("aria-selected", state.activeSubtab === tab.id ? "true" : "false");
      btn.addEventListener("click", () => { state.activeSubtab = tab.id; rerender(); });
      tabBar.append(btn);
    }
    wrap.append(tabBar);

    if (!state.axes) {
      wrap.append(el("div", "empty-note", state.axesLoading ? "Loading 5-axis presets..." : "Preset catalog not loaded yet."));
    } else if (state.activeSubtab === "bundles") {
      wrap.append(renderBundlesTab(el, deps));
    } else if (state.activeSubtab === "format") {
      wrap.append(renderFormatTab(el, deps));
    } else if (state.activeSubtab === "theme" && window.VctBrandThemePanel?.renderThemePanel) {
      wrap.append(window.VctBrandThemePanel.renderThemePanel({
        el, axes: state.axes, profile: state.profile, uiState: state, onRerender: rerender,
        onProfileUpdate: (b) => applyProfileUpdate(deps, b),
        onInstallTheme: (b) => installThemeAction(deps, b),
        onResolveFonts: (m) => resolveFontsAction(deps, m),
        onLoadCatalog: (f) => loadCatalog(deps, f)
      }));
    } else if (state.activeSubtab === "medium") {
      wrap.append(renderMediumTab(el, deps));
    } else if (state.activeSubtab === "editorial" && window.VctBrandEditorialPanel?.renderEditorialPanel) {
      wrap.append(window.VctBrandEditorialPanel.renderEditorialPanel({
        el, axes: state.axes, profile: state.profile, uiState: state, buildUrl: deps.buildUrl,
        onRerender: rerender,
        onProfileUpdate: (b) => applyProfileUpdate(deps, b),
        onSelectVoice: (id, name) => selectVoiceAction(deps, id, name)
      }));
    } else if (state.activeSubtab === "shots") {
      wrap.append(renderShotsTab(el));
    }

    root.replaceChildren(wrap);
  }

  function render(brandSystem, deps = {}) {
    state.lastDeps = deps;
    state.lastBrandSystem = brandSystem;
    state.profile = brandSystem?.profile ?? null;
    updateHeaderPills(brandSystem);
    const activeEl = document.activeElement;
    const isTypingInBrand = activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.tagName === "SELECT") &&
      document.getElementById("brand-configurator-root")?.contains(activeEl);
    if (!isTypingInBrand) rerender();
    loadAxes(deps, false);
  }

  function resetForWorkspace() {
    state.workspaceGen += 1;
    state.axes = null;
    state.axesLoadedFor = null;
    state.axesLoading = false;
    state.catalogLoading = false;
    state.profile = null;
    state.pendingThemeConfirm = null;
    state.editingActiveTokens = false;
    state.auditionVoiceId = null;
    state.saveStatus = "idle";
    state.saveMessage = "";
  }

  window.VctStudioBrand = { render, rerender, resetForWorkspace };
})();
