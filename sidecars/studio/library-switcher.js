(function () {
  const state = {
    gen: 0,
    loading: false,
    loadedFor: null,
    data: null,
    lastSummary: null,
    lastSummarySig: null,
    refetchTimer: null,
    lastDeps: null,
    popoverOpen: false,
    lastFocusEl: null,
    modalEl: null,
    keyHandler: null,
    outsideClickHandler: null,
    workspaceMissing: false
  };

  function defaultEl(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  async function apiJson(deps, path, options = {}) {
    const res = await deps.apiFetch(deps.buildUrl(path, options.query || {}), {
      method: options.method || "GET",
      ...(options.body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(options.body) } : {})
    });
    let payload = null;
    try { payload = await res.json(); } catch { payload = null; }
    if (!res.ok) {
      const err = new Error(payload?.error || `HTTP ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return payload;
  }

  function buildSummarySig(summary) {
    if (!summary) return null;
    return `${summary.activeSeriesId || ""}::${summary.activeVideoId || ""}::${summary.activeSeriesName || ""}::${summary.activeVideoTitle || ""}`;
  }

  function clearRefetchTimer() {
    if (state.refetchTimer !== null) {
      clearTimeout(state.refetchTimer);
      state.refetchTimer = null;
    }
  }

  function scheduleRefetch(deps) {
    clearRefetchTimer();
    state.refetchTimer = setTimeout(() => {
      state.refetchTimer = null;
      if (!state.workspaceMissing && state.lastDeps) fetchLibrary(state.lastDeps, { force: true });
    }, 250);
  }

  function getActiveSeries(data) {
    const list = Array.isArray(data?.series) ? data.series : [];
    return list.find((s) => s.id === data?.activeSeriesId) || list[0] || null;
  }

  function getActiveVideo(data) {
    const list = Array.isArray(data?.videos) ? data.videos : [];
    return list.find((v) => v.id === data?.activeVideoId) || list[0] || null;
  }

  function getMount() {
    return document.getElementById("library-switcher-mount");
  }

  function cleanupGlobalHandlers() {
    if (state.keyHandler) {
      document.removeEventListener("keydown", state.keyHandler);
      state.keyHandler = null;
    }
    if (state.outsideClickHandler) {
      document.removeEventListener("mousedown", state.outsideClickHandler);
      state.outsideClickHandler = null;
    }
  }

  function restoreFocus() {
    const target = state.lastFocusEl;
    state.lastFocusEl = null;
    if (target && typeof target.focus === "function" && target.isConnected !== false) {
      target.focus();
    }
  }

  function closePopover(shouldRestoreFocus = false) {
    if (!state.popoverOpen) return;
    state.popoverOpen = false;
    cleanupGlobalHandlers();
    renderSwitcher();
    if (shouldRestoreFocus) restoreFocus();
  }

  function closeModal(shouldRestoreFocus = true) {
    if (state.modalEl) {
      state.modalEl.remove();
      state.modalEl = null;
    }
    cleanupGlobalHandlers();
    if (shouldRestoreFocus) restoreFocus();
  }

  function bindEscapeAndOutside({ isModal }) {
    cleanupGlobalHandlers();
    state.keyHandler = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        if (isModal) closeModal(true);
        else closePopover(true);
      }
    };
    document.addEventListener("keydown", state.keyHandler);
    if (!isModal) {
      state.outsideClickHandler = (e) => {
        const mount = getMount();
        if (mount && !mount.contains(e.target)) closePopover(false);
      };
      document.addEventListener("mousedown", state.outsideClickHandler);
    }
  }

  async function fetchLibrary(deps, { force = false } = {}) {
    if (!deps?.apiFetch || !deps?.buildUrl || state.workspaceMissing) return;
    const key = deps.workspaceKey || "default";
    if (!force && state.loadedFor === key && state.data) return;
    const reqGen = ++state.gen;
    state.loading = true;
    renderSwitcher();
    try {
      const payload = await apiJson(deps, "/api/library", { query: { includeArchived: "false" } });
      if (reqGen !== state.gen) return;
      state.data = payload;
      state.loadedFor = key;
    } catch (err) {
      if (reqGen === state.gen) deps.setStatusText?.(`Library error: ${err.message}`);
    } finally {
      if (reqGen === state.gen) {
        state.loading = false;
        renderSwitcher();
      }
    }
  }

  function openModal(kind, deps) {
    const dialogs = window.VctLibraryDialogs;
    if (!dialogs?.buildModalController) {
      deps.setStatusText?.("Library dialogs module not loaded");
      return;
    }
    closePopover(false);
    const prevFocus = state.lastFocusEl || document.activeElement;
    closeModal(false);
    state.lastFocusEl = prevFocus;
    const data = state.data || { series: [], videos: [] };
    const modalGen = state.gen;
    const { backdrop, focusTarget } = dialogs.buildModalController({
      kind,
      data,
      activeSeries: getActiveSeries(data),
      activeVideo: getActiveVideo(data),
      deps,
      apiJson,
      refreshLibrary: fetchLibrary,
      onClose: closeModal,
      isCancelled: () => modalGen !== state.gen || !state.modalEl
    });
    document.body.append(backdrop);
    state.modalEl = backdrop;
    bindEscapeAndOutside({ isModal: true });
    focusTarget?.focus?.();
  }

  function renderSwitcher() {
    const mount = getMount();
    const deps = state.lastDeps;
    if (!mount) return;
    const el = deps?.el || defaultEl;
    if (state.workspaceMissing || !deps) {
      mount.replaceChildren();
      return;
    }

    const data = state.data;
    const activeSeries = getActiveSeries(data);
    const activeVideo = getActiveVideo(data);
    const summary = state.lastSummary;
    const seriesLabel = summary?.activeSeriesName
      || (summary?.activeSeriesId && data?.activeSeriesId !== summary.activeSeriesId ? summary.activeSeriesId : activeSeries?.name)
      || summary?.activeSeriesId || activeSeries?.id || "default";
    const videoLabel = summary?.activeVideoTitle
      || (summary?.activeVideoId && data?.activeVideoId !== summary.activeVideoId ? summary.activeVideoId : activeVideo?.title)
      || summary?.activeVideoId || activeVideo?.id || "default";

    const pillBtn = el("button", "lib-switcher-btn");
    pillBtn.type = "button";
    pillBtn.setAttribute("aria-haspopup", "dialog");
    pillBtn.setAttribute("aria-expanded", state.popoverOpen ? "true" : "false");
    pillBtn.title = `Series: ${seriesLabel} / Video: ${videoLabel}`;
    pillBtn.append(
      el("span", "lib-switcher-series", seriesLabel),
      el("span", "lib-switcher-sep", "/"),
      el("span", "lib-switcher-video", videoLabel),
      el("span", "lib-caret", state.popoverOpen ? "▲" : "▼")
    );
    pillBtn.addEventListener("click", () => {
      if (state.popoverOpen) {
        closePopover(true);
      } else {
        state.lastFocusEl = pillBtn;
        state.popoverOpen = true;
        renderSwitcher();
        bindEscapeAndOutside({ isModal: false });
        fetchLibrary(deps, { force: true });
      }
    });

    const nodes = [pillBtn];
    if (state.popoverOpen) {
      const pop = el("div", "lib-popover");
      pop.setAttribute("role", "dialog");
      pop.setAttribute("aria-label", "Series and Video Library");

      const popHead = el("div", "lib-pop-head");
      popHead.append(
        el("span", "lib-pop-title", "Library"),
        el("span", "mono-dim", state.loading ? "Loading..." : `${data?.series?.length || 0}S · ${data?.videos?.length || 0}V`)
      );
      pop.append(popHead);

      const listWrap = el("div", "lib-pop-list");
      const seriesList = Array.isArray(data?.series) ? data.series : [];
      const videosList = Array.isArray(data?.videos) ? data.videos : [];
      if (seriesList.length === 0) {
        listWrap.append(el("div", "lib-pop-empty", state.loading ? "Loading library..." : "No series yet."));
      } else {
        for (const s of seriesList) {
          const group = el("div", "lib-pop-group");
          group.setAttribute("role", "group");
          group.setAttribute("aria-label", s.name || s.id);
          const sRow = el("div", "lib-pop-series-row");
          sRow.append(el("span", "lib-pop-series-name", s.name));
          const sBadges = el("span", "lib-pop-series-badges");
          if (s.extends) sBadges.append(el("span", "badge badge-muted", `← ${s.extends}`));
          if (s.hasOverrides) sBadges.append(el("span", "badge badge-warn", "ovr"));
          if (s.activeJobCount > 0) sBadges.append(el("span", "badge badge-accent", `${s.activeJobCount} active`));
          sRow.append(sBadges);
          group.append(sRow);

          const sVideos = videosList.filter((v) => v.seriesId === s.id);
          if (sVideos.length === 0) {
            group.append(el("div", "lib-pop-empty", "No videos in series."));
          } else {
            for (const v of sVideos) {
              const isAct = v.id === data?.activeVideoId;
              const item = el("button", `lib-pop-item${isAct ? " is-active" : ""}`);
              item.type = "button";
              if (isAct) item.setAttribute("aria-current", "true");
              const main = el("span", "lib-pop-item-main");
              main.append(el("span", `dot ${isAct ? "dot-ok" : "dot-muted"}`), el("span", "lib-pop-item-title", v.title));
              const meta = el("span", "lib-pop-item-meta");
              if (v.sourceVideoId) meta.append(el("span", "badge badge-series", "cut"));
              if (v.hasOverrides) meta.append(el("span", "badge badge-warn", "ovr"));
              if (v.activeJobCount > 0) meta.append(el("span", "badge badge-accent", `${v.activeJobCount} run`));
              item.append(main, meta);
              item.addEventListener("click", async () => {
                if (isAct) { closePopover(true); return; }
                item.disabled = true;
                try {
                  const res = await apiJson(deps, "/api/library/video/select", { method: "POST", body: { id: v.id } });
                  state.data = { ...state.data, activeSeriesId: res.activeSeriesId, activeVideoId: res.activeVideoId };
                  closePopover(true);
                  deps.setStatusText?.(`Switched to ${s.name} / ${v.title}`);
                  deps.onVideoSelected?.({ seriesId: res.activeSeriesId, videoId: res.activeVideoId });
                } catch (err) {
                  const msg = window.VctLibraryDialogs?.formatApiError?.(err) || err.message;
                  deps.setStatusText?.(`Switch failed: ${msg}`);
                  item.disabled = false;
                }
              });
              group.append(item);
            }
          }
          listWrap.append(group);
        }
      }
      pop.append(listWrap);

      const actBar = el("div", "lib-pop-actions");
      const mkAct = (label, kind, disabled, extraCls = "") => {
        const b = el("button", `btn btn-ghost btn-xs${extraCls ? ` ${extraCls}` : ""}`, label);
        b.type = "button";
        b.disabled = Boolean(disabled);
        b.addEventListener("click", () => openModal(kind, deps));
        return b;
      };
      actBar.append(
        mkAct("+ New Series", "new-series", false),
        mkAct("+ New Video", "new-video", seriesList.length === 0),
        mkAct("Spawn Cut", "spawn-cut", !activeVideo),
        mkAct("Move Video", "move-video", !activeVideo || seriesList.length < 2),
        mkAct("Archive…", "archive", !activeVideo && !activeSeries, "lib-pop-action-span btn-danger-soft")
      );
      pop.append(actBar);
      nodes.push(pop);
    }

    mount.replaceChildren(...nodes);
  }

  function render(librarySummary, deps = {}) {
    const prevSig = state.lastSummarySig;
    const nextSig = buildSummarySig(librarySummary);
    state.lastSummary = librarySummary || null;
    state.lastSummarySig = nextSig;
    state.lastDeps = deps;
    state.workspaceMissing = Boolean(deps.workspaceMissing);
    renderSwitcher();
    if (!state.workspaceMissing && deps.workspaceKey) {
      if (state.loadedFor !== deps.workspaceKey && !state.loading) fetchLibrary(deps, { force: false });
      else if (state.loadedFor === deps.workspaceKey && prevSig && nextSig && prevSig !== nextSig) scheduleRefetch(deps);
    }
  }

  function resetForWorkspace() {
    state.gen += 1;
    clearRefetchTimer();
    state.loading = false;
    state.loadedFor = null;
    state.data = null;
    state.lastSummary = null;
    state.lastSummarySig = null;
    closeModal(false);
    closePopover(false);
    renderSwitcher();
  }

  function destroy() {
    state.gen += 1;
    clearRefetchTimer();
    closeModal(false);
    closePopover(false);
    cleanupGlobalHandlers();
  }

  window.VctStudioLibrary = {
    render,
    refresh: (force = true) => state.lastDeps && fetchLibrary(state.lastDeps, { force }),
    resetForWorkspace,
    destroy,
    getLibraryContext: () => state.lastSummary
  };
})();
