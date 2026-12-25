(function () {
  const SUBTABS = [
    { id: "bundles", label: "Bundles" }, { id: "format", label: "Format" }, { id: "theme", label: "Theme" },
    { id: "medium", label: "Medium & Motion" }, { id: "editorial", label: "Voice & Editorial" }, { id: "shots", label: "Shot Recipes" }
  ];

  const state = {
    activeSubtab: "bundles", axes: null, axesLoadedFor: null, axesLoading: false, axesReqId: 0, profile: null,
    saveStatus: "idle", saveMessage: "", mediumFilter: "all", mediumSearch: "", themeSearch: "", themeSource: "all",
    fontMode: "download", editingActiveTokens: false, pendingThemeConfirm: null,
    catalog: null, catalogLoaded: false, catalogLoading: false, catalogWarnings: [],
    auditionVoiceId: null, fontCssVersion: 0, workspaceGen: 0,
    scope: "workspace", seriesId: null, videoId: null, provenance: null,
    seriesOverrides: {}, videoOverrides: {}, libraryCtx: null, lastDeps: null, lastBrandSystem: null
  };
  const scopeParams = () => ({ scope: state.scope, ...(state.seriesId ? { seriesId: state.seriesId } : {}), ...(state.videoId ? { videoId: state.videoId } : {}) });
  const targetPath = () => window.VctBrandScope?.getSaveTargetPath?.(state.scope, state.seriesId, state.videoId) || ".vct/profile.json";
  function syncScopePayload(payload) {
    if (payload?.profile !== undefined) state.profile = payload.profile ?? null;
    if (payload?.provenance !== undefined) state.provenance = payload.provenance ?? null;
    if (payload?.seriesOverrides) state.seriesOverrides = payload.seriesOverrides;
    if (payload?.videoOverrides) state.videoOverrides = payload.videoOverrides;
    if (state.axes && payload?.profile) {
      state.axes.profile = payload.profile;
      state.axes.activeBundle = payload.activeBundle ?? payload.profile.activeBundle ?? null;
      if (Array.isArray(payload.fontAuditSlots)) state.axes.fontAuditSlots = payload.fontAuditSlots;
    }
  }
  function makeProvCtx(deps) {
    return {
      scope: state.scope, seriesId: state.seriesId, videoId: state.videoId,
      provenance: state.provenance, seriesOverrides: state.seriesOverrides, videoOverrides: state.videoOverrides,
      libraryCtx: state.libraryCtx,
      onResetAxis: (axis) => applyProfileUpdate(deps, { resetAxis: axis }),
      onResetField: (axis, fieldPath) => applyProfileUpdate(deps, { resetAxis: axis, resetField: fieldPath })
    };
  }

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

  function isTypingInBrand() {
    const activeEl = document.activeElement;
    return Boolean(activeEl && (activeEl.tagName === "INPUT" || activeEl.tagName === "TEXTAREA" || activeEl.tagName === "SELECT") &&
      document.getElementById("brand-configurator-root")?.contains(activeEl));
  }

  async function apiJson(deps, path, options = {}) {
    const res = await deps.apiFetch(deps.buildUrl(path, options.query || {}), {
      method: options.method || "GET",
      ...(options.body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) } : {})
    });
    let payload = null;
    try { payload = await res.json(); } catch { payload = null; }
    if (!res.ok) {
      const detail = payload?.error || "";
      const err = new Error(detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return payload;
  }

  async function loadAxes(deps, force = false) {
    if (!deps?.apiFetch || !deps?.buildUrl) return;
    const wsKey = `${deps.workspaceKey || "default"}::${state.scope}::${state.seriesId || ""}::${state.videoId || ""}`;
    if (!force && state.axesLoadedFor === wsKey && state.axes) return;
    if (state.axesLoading && !force) return;
    const gen = state.workspaceGen;
    const reqId = ++state.axesReqId;
    state.axesLoading = true;
    try {
      const payload = await apiJson(deps, "/api/axes", { query: scopeParams() });
      if (gen !== state.workspaceGen || reqId !== state.axesReqId) return;
      state.axes = payload;
      state.axesLoadedFor = wsKey;
      syncScopePayload(payload);
      state.fontCssVersion += 1;
      syncPreviewFontLink(deps);
      if (!isTypingInBrand()) rerender();
    } catch (err) {
      if (gen === state.workspaceGen && reqId === state.axesReqId) setSaveBanner("err", `Failed to load 5-axis catalog: ${err.message}`);
    } finally {
      if (gen === state.workspaceGen && reqId === state.axesReqId) state.axesLoading = false;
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

  async function runScopedAction(deps, path, body, { savingMsg, okMsg, errLabel, onSuccess, returnResult = false } = {}) {
    const gen = state.workspaceGen;
    setSaveBanner("saving", savingMsg);
    try {
      const payload = await apiJson(deps, path, { method: "POST", body: { ...scopeParams(), ...body } });
      if (gen !== state.workspaceGen) return { ok: false, error: "Scope changed" };
      if (onSuccess) {
        const handled = onSuccess(payload);
        if (handled) return handled;
      }
      syncScopePayload(payload);
      state.fontCssVersion += 1;
      syncPreviewFontLink(deps);
      setSaveBanner("ok", typeof okMsg === "function" ? okMsg(payload) : okMsg);
      if (payload?.brandState) updateHeaderPills(payload.brandState);
      rerender();
      deps.onRefreshRequested?.();
      return returnResult ? { ok: true, payload } : undefined;
    } catch (err) {
      if (gen === state.workspaceGen) {
        setSaveBanner("err", `${errLabel}: ${err.message}`);
        if (returnResult) deps.setStatusText?.(`Profile error: ${err.message}`);
      }
      return returnResult ? { ok: false, error: err.message } : undefined;
    }
  }
  const applyProfileUpdate = (deps, body) => {
    const tgt = targetPath();
    return runScopedAction(deps, "/api/profile/update", body, {
      savingMsg: `Saving to ${tgt}...`,
      okMsg: () => `Saved to ${tgt} at ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`,
      errLabel: "Save failed", returnResult: true,
      onSuccess: () => { deps.setStatusText?.("Profile saved"); }
    });
  };
  const installThemeAction = (deps, body) => runScopedAction(deps, "/api/themes/install", body, {
    savingMsg: `Installing theme "${body.slug}"...`, okMsg: `Installed & activated "${body.slug}"`,
    errLabel: "Theme install failed", returnResult: true,
    onSuccess: (payload) => {
      if (payload?.needsConfirmation) {
        state.pendingThemeConfirm = { source: payload.source || body.source, slug: payload.slug || body.slug, theme: payload.theme, warnings: payload.warnings || [] };
        setSaveBanner("idle", `Review extracted tokens for "${body.slug}" before saving.`);
        rerender();
        return { ok: true, needsConfirmation: true };
      }
      state.pendingThemeConfirm = null;
      if (state.axes && Array.isArray(payload.installedThemes)) state.axes.installedThemes = payload.installedThemes;
    }
  });
  const resolveFontsAction = (deps, fontMode) => runScopedAction(deps, "/api/themes/fonts/resolve", { fontMode }, {
    savingMsg: `Resolving fonts (${fontMode})...`,
    okMsg: (p) => `Fonts updated (${fontMode}${Array.isArray(p?.warnings) && p.warnings.length ? `, ${p.warnings.length} note(s)` : ""})`,
    errLabel: "Font resolution failed"
  });
  const selectVoiceAction = (deps, voiceId, voiceName) => runScopedAction(deps, "/api/voices/select", { voiceId }, {
    savingMsg: `Setting voice to ${voiceName}...`, okMsg: `Voice set to ${voiceName}`, errLabel: "Voice update failed"
  });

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
    const wrap = el("div", "stack-sm");
    if (state.scope !== "workspace") {
      const scopeLabel = state.scope === "series" ? "the selected Series" : "this video";
      wrap.append(el("div", "lib-info-note", `Selecting a bundle applies all 4 axes as overrides on ${scopeLabel} (${targetPath()}) instead of changing Workspace Base.`));
    }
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
    wrap.append(grid);
    return wrap;
  }

  function renderFormatTab(el, deps) {
    const wrap = el("div", "stack-sm");
    const provBar = window.VctBrandScope?.renderAxisProvenanceBar?.({ ...makeProvCtx(deps), el, axis: "format" });
    if (provBar) wrap.append(provBar);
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
    wrap.append(grid);
    return wrap;
  }

  function renderMediumTab(el, deps) {
    const wrap = el("div", "stack-sm");
    const provBar = window.VctBrandScope?.renderAxisProvenanceBar?.({ ...makeProvCtx(deps), el, axis: "medium" });
    if (provBar) wrap.append(provBar);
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

    const saveBar = el("div", `brand-save-bar${state.saveStatus === "saving" ? " is-saving" : state.saveStatus === "ok" ? " is-ok" : state.saveStatus === "err" ? " is-err" : ""}`, state.saveMessage || `Changes save immediately to ${targetPath()}`);
    saveBar.id = "brand-save-bar";
    wrap.append(saveBar);

    const provCtx = makeProvCtx(deps);
    const scopeBar = window.VctBrandScope?.renderScopePillBar?.({
      ...provCtx, el,
      onChangeScope: (nextScope) => {
        state.scope = nextScope;
        state.workspaceGen += 1;
        state.axesLoadedFor = null;
        state.axesLoading = false;
        state.saveStatus = "idle";
        state.saveMessage = "";
        rerender();
        loadAxes(deps, true);
      }
    });
    if (scopeBar) wrap.append(scopeBar);

    if (window.VctBrandPreview?.renderIntersectionPreview) {
      wrap.append(window.VctBrandPreview.renderIntersectionPreview(state.profile, { ...deps, ...provCtx }));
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
        el, axes: state.axes, profile: state.profile, uiState: state, onRerender: rerender, provCtx,
        onProfileUpdate: (b) => applyProfileUpdate(deps, b),
        onInstallTheme: (b) => installThemeAction(deps, b),
        onResolveFonts: (m) => resolveFontsAction(deps, m),
        onLoadCatalog: (f) => loadCatalog(deps, f)
      }));
    } else if (state.activeSubtab === "medium") {
      wrap.append(renderMediumTab(el, deps));
    } else if (state.activeSubtab === "editorial" && window.VctBrandEditorialPanel?.renderEditorialPanel) {
      wrap.append(window.VctBrandEditorialPanel.renderEditorialPanel({
        el, axes: state.axes, profile: state.profile, uiState: state, buildUrl: deps.buildUrl, provCtx,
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
    state.libraryCtx = deps.library || state.libraryCtx;
    const nextSeries = brandSystem?.seriesId || deps.library?.targetSeriesId || deps.library?.activeSeriesId || null;
    const nextVideo = brandSystem?.videoId || deps.library?.targetVideoId || deps.library?.activeVideoId || null;
    const targetChanged = nextSeries !== state.seriesId || nextVideo !== state.videoId;
    state.seriesId = nextSeries;
    state.videoId = nextVideo;
    if (brandSystem?.seriesOverrides) state.seriesOverrides = brandSystem.seriesOverrides;
    if (brandSystem?.videoOverrides) state.videoOverrides = brandSystem.videoOverrides;
    let forceAxes = targetChanged;
    if (state.scope === "video") {
      if (brandSystem?.provenance !== undefined) state.provenance = brandSystem.provenance;
      state.profile = brandSystem?.profile ?? null;
    } else if (state.scope === "workspace") {
      state.provenance = null;
      if (brandSystem?.baseProfile !== undefined) state.profile = brandSystem.baseProfile ?? null;
      else if (!brandSystem?.scope || brandSystem.scope === "workspace") state.profile = brandSystem?.profile ?? null;
      else forceAxes = true;
    } else if (brandSystem?.scope === "series" && brandSystem?.seriesId === state.seriesId) {
      if (brandSystem?.provenance !== undefined) state.provenance = brandSystem.provenance;
      state.profile = brandSystem?.profile ?? null;
    } else {
      forceAxes = true;
    }
    if (state.axes && !forceAxes) state.axes.profile = state.profile;
    updateHeaderPills(brandSystem);
    if (!isTypingInBrand()) rerender();
    loadAxes(deps, forceAxes);
  }

  function resetForVideoSwitch() {
    state.workspaceGen += 1;
    state.axesLoadedFor = null;
    state.axesLoading = false;
    state.saveStatus = "idle";
    state.saveMessage = "";
  }

  function resetForWorkspace() {
    resetForVideoSwitch();
    Object.assign(state, {
      axes: null, catalogLoading: false, profile: null, scope: "workspace",
      seriesId: null, videoId: null, provenance: null, seriesOverrides: {}, videoOverrides: {},
      libraryCtx: null, pendingThemeConfirm: null, editingActiveTokens: false, auditionVoiceId: null
    });
  }

  window.VctStudioBrand = { render, rerender, resetForWorkspace, resetForVideoSwitch };
})();
