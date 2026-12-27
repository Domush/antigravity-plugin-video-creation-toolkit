(function () {
  const ACTIVE_POLL_MS = 2000;
  const IDLE_POLL_MS = 8000;
  let activeWorkspaceUri = null;
  let hintsExpanded = false;
  let isRefreshing = false;
  let isRunningDoctor = false;
  let activeManualRefresh = false;
  let pendingRefresh = false;
  let pendingManualRefresh = false;
  let stateGeneration = 0;
  let healthGeneration = 0;
  let activeRefreshGen = 0;
  let activeDoctorGen = 0;
  let initialized = false;
  let pollTimer = null;
  let eventSource = null;
  let hasActiveJobs = false;
  let workspaceListenerBound = false;
  let workspaceUnsubscribe = null;
  let mediaLoader = null;
  let sectionManager = null;
  const sectionSnapshots = new Map();

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function formatDuration(ms) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n < 0) return "--";
    return n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(1)}s`;
  }

  function getSidecarToken() {
    const injected = typeof window.__ANTIGRAVITY_SIDECAR_CONFIG__ === "object" && window.__ANTIGRAVITY_SIDECAR_CONFIG__ !== null
      ? window.__ANTIGRAVITY_SIDECAR_CONFIG__
      : null;
    if (injected?.token) return injected.token;
    const rawSearch = typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === "string" && window.__ANTIGRAVITY_SIDECAR_SEARCH__
      ? window.__ANTIGRAVITY_SIDECAR_SEARCH__
      : window.location.search || "";
    const search = rawSearch && !rawSearch.startsWith("?") ? `?${rawSearch}` : rawSearch;
    return new URLSearchParams(search).get("token");
  }

  function resolveBaseOrigin() {
    return window.location.origin && window.location.origin !== "null" && window.location.protocol !== "blob:"
      ? window.location.origin
      : "http://127.0.0.1";
  }

  function buildUrl(basePath, extraParams = {}) {
    const url = new URL(basePath, resolveBaseOrigin());
    if (activeWorkspaceUri) url.searchParams.set("workspace", activeWorkspaceUri);
    for (const [k, v] of Object.entries(extraParams)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v));
    }
    const token = getSidecarToken();
    if (token && !url.searchParams.has("token")) url.searchParams.set("token", token);
    return url.pathname + url.search;
  }

  function buildMediaSrc(mediaUrl) {
    if (!mediaUrl || typeof mediaUrl !== "string") return "";
    const url = new URL(mediaUrl, resolveBaseOrigin());
    if (activeWorkspaceUri && !url.searchParams.has("workspace")) url.searchParams.set("workspace", activeWorkspaceUri);
    const token = getSidecarToken();
    if (token && !url.searchParams.has("token")) url.searchParams.set("token", token);
    return url.pathname + url.search;
  }

  async function apiFetch(reqPath, options = {}) {
    const token = getSidecarToken();
    const headers = new Headers(options.headers || {});
    if (token && !headers.has("X-Sidecar-Token")) headers.set("X-Sidecar-Token", token);
    if (window.sidecar?.fetch) {
      try { return await window.sidecar.fetch(reqPath, { ...options, headers }); } catch { /* fallback */ }
    }
    return fetch(reqPath, { ...options, headers });
  }

  function ensureMediaLoader() {
    if (!mediaLoader && window.VctStudioMediaLoader?.createMediaLoader) {
      mediaLoader = window.VctStudioMediaLoader.createMediaLoader({ apiFetch, buildMediaSrc });
    }
    return mediaLoader;
  }

  function ensureSectionManager() {
    if (!sectionManager && window.VctStudioSections?.createSectionManager) {
      sectionManager = window.VctStudioSections.createSectionManager();
    }
    return sectionManager;
  }

  function bindMediaSource(mediaEl, mediaUrl, opts = {}) {
    const loader = ensureMediaLoader();
    if (loader) { loader.bindMediaSource(mediaEl, mediaUrl, opts); return; }
    if (!mediaEl) return;
    if (!mediaUrl) { mediaEl.removeAttribute("src"); return; }
    mediaEl.src = buildMediaSrc(mediaUrl);
  }

  function releaseMediaSource(mediaEl) {
    const loader = ensureMediaLoader();
    if (loader?.releaseMediaSource) { loader.releaseMediaSource(mediaEl); return; }
    mediaEl?.removeAttribute?.("src");
  }

  function resolveMediaObjectUrl(mediaSrc, opts) {
    const loader = ensureMediaLoader();
    return loader ? loader.resolveMediaObjectUrl(mediaSrc, opts) : Promise.resolve(mediaSrc || "");
  }

  async function buildHttpError(res) {
    let detail = "";
    try { detail = (await res.json())?.error || ""; } catch { /* ignore */ }
    return new Error(detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`);
  }

  async function openWorkspaceTarget({ path: targetPath, kind = "media" } = {}) {
    const body = activeWorkspaceUri ? { path: targetPath, kind, workspace: activeWorkspaceUri } : { path: targetPath, kind };
    const res = await apiFetch(buildUrl("/api/open"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body)
    });
    if (!res.ok) throw await buildHttpError(res);
    return res.json();
  }

  function hasSectionChanged(key, payload) {
    const sig = JSON.stringify(payload ?? null);
    if (sectionSnapshots.get(key) === sig) return false;
    sectionSnapshots.set(key, sig);
    return true;
  }

  function setStatusText(text) {
    const statusEl = document.getElementById("status-message");
    if (statusEl) {
      statusEl.textContent = text;
      statusEl.title = text || "";
    }
  }

  function setTabBadge(id, count) {
    const elNode = document.getElementById(id);
    if (!elNode) return;
    const n = Number(count || 0);
    elNode.textContent = String(n);
    elNode.classList.toggle("hidden", n <= 0);
  }

  function updateReviewBadge(pendingMedia, qaWarnings, notesCount) {
    const total = Number(pendingMedia || 0) + Number(qaWarnings || 0) + Number(notesCount || 0);
    setTabBadge("tab-badge-review", total);
  }

  function formatWorkspaceShortName(fullPath) {
    if (!fullPath) return "Waiting for workspace...";
    const parts = String(fullPath).replace(/[\\/]+$/, "").split(/[\\/]/);
    return parts[parts.length - 1] || fullPath;
  }

  function renderHeader(state, { updateStatus = true } = {}) {
    const verEl = document.getElementById("studio-version");
    const wsEl = document.getElementById("workspace-label");
    const engEl = document.getElementById("engine-badge");
    if (verEl) verEl.textContent = `v${state.version || "--"}`;
    if (wsEl) {
      wsEl.textContent = state.workspaceMissing ? "Waiting for workspace..." : formatWorkspaceShortName(state.workspace?.path);
      wsEl.title = state.workspaceMissing ? "Open a workspace or run a vct_* tool." : (state.workspace?.path || "");
    }
    if (engEl) engEl.textContent = state.workspaceMissing ? "Engine: --" : `Engine: ${state.workspace?.activeEngine || "--"}`;
    if (updateStatus) {
      setStatusText(state.workspaceMissing
        ? "Idle"
        : `Synced ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`);
    }
  }

  function openLightbox(title, src) {
    window.VctStudioLightbox?.open(title, src);
  }

  function openCarouselEntry(index, label, src) {
    if (index >= 0 && window.VctStudioLightbox?.openAt) window.VctStudioLightbox.openAt(index);
    else openLightbox(label, src);
  }

  function resetVideoScopedViews() {
    sectionSnapshots.clear();
    window.VctStudioJobs?.closeVideoPreview?.();
    window.VctStudioScript?.resetAudioState?.();
    window.VctStudioMediaReview?.resetReviewState?.();
    window.VctStudioRules?.resetRulesUiState?.();
    window.VctStudioLightbox?.close?.();
    mediaLoader?.invalidateCache?.();
  }
  function renderStateSections(state, { healthIsFresh }) {
    const overview = window.VctStudioOverview;
    const library = state.library || null;
    const wsKey = state.workspace?.path || activeWorkspaceUri || "default";
    const mediaDeps = { el, buildMediaSrc, bindMediaSource, openCarouselEntry, setStatusText };
    const onRefreshRequested = () => { sectionSnapshots.clear(); refreshState(false, { queueIfBusy: true }); };
    window.VctStudioLibrary?.render?.(library, {
      el, apiFetch, buildUrl, setStatusText, workspaceKey: wsKey, workspaceMissing: Boolean(state.workspaceMissing),
      onVideoSelected: () => { resetVideoScopedViews(); window.VctStudioBrand?.resetForVideoSwitch?.(); refreshState(false, { queueIfBusy: true }); },
      onLibraryChanged: onRefreshRequested
    });

    const jobItems = Array.isArray(state.jobs?.items) ? state.jobs.items : [];
    hasActiveJobs = jobItems.some((j) => j.status === "running" || j.status === "queued");

    if (healthIsFresh && hasSectionChanged("runtimeHealth", { health: state.runtimeHealth, hintsExpanded })) {
      overview?.renderRuntimeHealth?.(state.runtimeHealth, { el, hintsExpanded });
    }
    if (hasSectionChanged("brandSystem", [state.brandSystem, state.voices, library])) {
      overview?.renderBrandSystem?.(state.brandSystem, {
        el, setStatusText, voices: state.voices ?? [], apiFetch, buildUrl, onRefreshRequested,
        activeEngine: state.workspace?.activeEngine, workspaceKey: wsKey, library
      });
    }
    const actionDeps = { el, buildMediaSrc, bindMediaSource, releaseMediaSource, resolveMediaObjectUrl, openLightbox, openWorkspaceTarget, setStatusText, apiFetch, buildUrl, onRefreshRequested, library };
    if (hasSectionChanged("learnedRules", [state.learnedRules, library])) overview?.renderLearnedRules?.(state.learnedRules, actionDeps);
    if (hasSectionChanged("beatSync", state.beatSync)) overview?.renderBeatSync?.(state.beatSync, { el });
    if (hasSectionChanged("storyboardGallery", [state.storyboard?.contactSheets, state.storyboard?.stills])) {
      overview?.renderStoryboardGallery?.(state.storyboard, mediaDeps);
    }
    if (hasSectionChanged("qa", state.qa)) overview?.renderQa?.(state.qa, mediaDeps);
    if (hasSectionChanged("timeline", [state.brandSystem?.brand, state.storyboard?.shots, state.script, state.voiceover, library])) {
      window.VctStudioScript?.renderUnifiedTimeline?.(
        { brandSystem: state.brandSystem, storyboard: state.storyboard, script: state.script, voiceover: state.voiceover },
        { el, buildMediaSrc, bindMediaSource, openLightbox, apiFetch, buildUrl, setStatusText, onRefreshRequested, library, onSeekMonitor: (sec) => window.VctStudioJobs?.seekTo?.(sec) }
      );
    }

    if (hasSectionChanged("mediaReview", [state.mediaReview, library])) window.VctStudioMediaReview?.renderMediaReview?.(state.mediaReview, actionDeps);

    const storyboardFallback = state.storyboard?.contactSheets?.[0] || state.storyboard?.stills?.[0] || null;
    if (hasSectionChanged("jobs", [state.featuredVideo, state.jobs, storyboardFallback, state.reviewNotes, library])) {
      window.VctStudioJobs?.renderJobs?.(state.jobs, {
        ...actionDeps, formatDuration, featuredVideo: state.featuredVideo ?? null, storyboardFallback, reviewNotes: state.reviewNotes ?? [],
        onSelectVideo: () => sectionManager?.openSection("latest-video"),
        onNotesChange: (notesCount) => updateReviewBadge(state.mediaReview?.pendingCount, state.qa?.latestJob?.warnings?.length, notesCount)
      });
    }

    const sceneCount = state.storyboard?.shotCount || state.script?.segmentCount || state.voiceover?.segments?.length || 0;
    setTabBadge("tab-badge-timeline", sceneCount);
    setTabBadge("tab-badge-activity", state.jobs?.total ?? state.jobs?.items?.length ?? 0);
    updateReviewBadge(
      state.mediaReview?.pendingCount,
      state.qa?.latestJob?.passed === false ? (state.qa?.latestJob?.warnings?.length || 1) : 0,
      window.VctStudioJobs?.getNotesCount?.() || 0
    );
  }

  function syncActionButtons() {
    const refBtn = document.getElementById("refresh-btn");
    const docBtn = document.getElementById("doctor-btn");
    const refBusy = activeManualRefresh || pendingManualRefresh;
    if (refBtn) {
      if (refBtn.disabled !== refBusy) refBtn.disabled = refBusy;
      refBtn.setAttribute("aria-busy", refBusy ? "true" : "false");
    }
    if (docBtn) {
      if (docBtn.disabled !== isRunningDoctor) docBtn.disabled = isRunningDoctor;
      docBtn.setAttribute("aria-busy", isRunningDoctor ? "true" : "false");
    }
  }

  function flushPendingRefresh() {
    if (!initialized) return;
    if (pendingRefresh && !isRunningDoctor && !isRefreshing) {
      const nextManual = pendingManualRefresh;
      pendingRefresh = false;
      pendingManualRefresh = false;
      refreshState(false, { manual: nextManual });
      return;
    }
    syncActionButtons();
  }

  async function refreshState(forceDoctor = false, { queueIfBusy = false, manual = false } = {}) {
    if (!initialized) return;
    if (isRunningDoctor || isRefreshing) {
      if (queueIfBusy) {
        pendingRefresh = true;
        if (manual) { pendingManualRefresh = true; syncActionButtons(); }
      }
      return;
    }
    isRefreshing = true;
    activeManualRefresh = Boolean(manual);
    const reqGen = ++stateGeneration;
    const reqHealthGen = healthGeneration;
    activeRefreshGen = reqGen;
    if (activeManualRefresh) { syncActionButtons(); setStatusText("Syncing..."); }
    try {
      const res = await apiFetch(buildUrl("/api/state", forceDoctor ? { refresh: "1" } : {}), { method: "GET" });
      if (!res.ok) throw await buildHttpError(res);
      const state = await res.json();
      if (!initialized || reqGen !== stateGeneration) return;
      const healthIsFresh = !isRunningDoctor && reqHealthGen === healthGeneration;
      renderHeader(state, { updateStatus: healthIsFresh });
      renderStateSections(state, { healthIsFresh });
    } catch (err) {
      if (initialized && reqGen === stateGeneration && !isRunningDoctor && reqHealthGen === healthGeneration) {
        setStatusText(`Sync error: ${err.message}`);
      }
    } finally {
      if (activeRefreshGen === reqGen) {
        isRefreshing = false;
        activeManualRefresh = false;
        activeRefreshGen = 0;
        flushPendingRefresh();
      }
    }
  }

  async function runDoctorRefresh() {
    if (!initialized || isRunningDoctor) return;
    isRunningDoctor = true;
    const wsGen = stateGeneration;
    const hGen = ++healthGeneration;
    activeDoctorGen = hGen;
    syncActionButtons();
    setStatusText("Probing runtimes...");
    try {
      const res = await apiFetch(buildUrl("/api/doctor/refresh"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(activeWorkspaceUri ? { workspace: activeWorkspaceUri } : {})
      });
      if (!res.ok) throw await buildHttpError(res);
      const data = await res.json();
      if (!initialized || wsGen !== stateGeneration || hGen !== healthGeneration) return;
      if (data.runtimeHealth) {
        sectionSnapshots.delete("runtimeHealth");
        window.VctStudioOverview?.renderRuntimeHealth?.(data.runtimeHealth, { el, hintsExpanded });
      }
      setStatusText("Doctor complete");
    } catch (err) {
      if (initialized && wsGen === stateGeneration && hGen === healthGeneration) {
        setStatusText(`Doctor failed: ${err.message}`);
      }
    } finally {
      if (activeDoctorGen === hGen) {
        isRunningDoctor = false;
        activeDoctorGen = 0;
        flushPendingRefresh();
      }
    }
  }

  function extractWorkspaceUri(payload) {
    const candidate = Array.isArray(payload) ? payload[0] : payload;
    if (typeof candidate === "string") return candidate.trim() || null;
    if (candidate && typeof candidate === "object") {
      const raw = candidate.uri ?? candidate.path ?? candidate.fsPath ?? candidate.workspaceRoot;
      if (typeof raw === "string") return raw.trim() || null;
    }
    return null;
  }

  function disconnectLiveEvents() {
    if (eventSource) {
      try { eventSource.close(); } catch { /* ignore */ }
      eventSource = null;
    }
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function scheduleAdaptivePoll() {
    if (!initialized || eventSource) return;
    if (pollTimer !== null) clearTimeout(pollTimer);
    pollTimer = setTimeout(() => {
      refreshState(false).finally(() => scheduleAdaptivePoll());
    }, hasActiveJobs ? ACTIVE_POLL_MS : IDLE_POLL_MS);
  }

  function connectLiveEvents() {
    disconnectLiveEvents();
    if (!initialized) return;
    if (typeof EventSource === "function" && window.location.protocol !== "blob:") {
      try {
        const es = new EventSource(buildUrl("/api/events"));
        es.addEventListener("update", () => refreshState(false, { queueIfBusy: true }));
        es.onerror = () => {
          es.close();
          if (eventSource === es) eventSource = null;
          scheduleAdaptivePoll();
        };
        eventSource = es;
        return;
      } catch {
        // Fall through to adaptive polling
      }
    }
    scheduleAdaptivePoll();
  }

  function handleWorkspaceChange(uris) {
    if (!initialized) return;
    const isClearedList = Array.isArray(uris) && uris.length === 0;
    const nextUri = extractWorkspaceUri(uris);
    if (!nextUri && !isClearedList) return;
    if (nextUri === activeWorkspaceUri) return;
    activeWorkspaceUri = nextUri;
    stateGeneration += 1;
    healthGeneration += 1;
    pendingManualRefresh = false;
    resetVideoScopedViews();
    window.VctStudioLibrary?.resetForWorkspace?.();
    window.VctStudioBrand?.resetForWorkspace?.();
    refreshState(false, { queueIfBusy: true });
    connectLiveEvents();
  }

  function onRefreshClick() { refreshState(false, { queueIfBusy: true, manual: true }); }
  function onToggleHintsClick() {
    hintsExpanded = !hintsExpanded;
    sectionSnapshots.delete("runtimeHealth");
    document.getElementById("runtime-hints")?.classList.toggle("hidden", !hintsExpanded);
  }

  function destroy() {
    disconnectLiveEvents();
    initialized = false;
    isRunningDoctor = false;
    isRefreshing = false;
    activeManualRefresh = false;
    pendingRefresh = false;
    pendingManualRefresh = false;
    syncActionButtons();
    stateGeneration += 1;
    healthGeneration += 1;
    sectionSnapshots.clear();
    document.getElementById("refresh-btn")?.removeEventListener("click", onRefreshClick);
    document.getElementById("doctor-btn")?.removeEventListener("click", runDoctorRefresh);
    document.getElementById("toggle-hints-btn")?.removeEventListener("click", onToggleHintsClick);
    sectionManager?.unbind();
    window.VctStudioLibrary?.destroy?.();
    window.VctStudioBrand?.resetForWorkspace?.();
    window.VctStudioRules?.resetRulesUiState?.();
    window.VctStudioLightbox?.destroy?.();
    mediaLoader?.destroy?.();
    mediaLoader = null;
    if (workspaceUnsubscribe) { workspaceUnsubscribe(); workspaceUnsubscribe = null; workspaceListenerBound = false; }
  }

  function init() {
    if (initialized) return;
    initialized = true;
    const sm = ensureSectionManager();
    sm?.loadExpandedSections();
    sm?.bind();
    sm?.syncAll();
    ensureMediaLoader();
    document.getElementById("refresh-btn")?.addEventListener("click", onRefreshClick);
    document.getElementById("doctor-btn")?.addEventListener("click", runDoctorRefresh);
    document.getElementById("toggle-hints-btn")?.addEventListener("click", onToggleHintsClick);
    window.VctStudioLightbox?.init?.({ bindMediaSource });
    if (!workspaceListenerBound && window.sidecar?.onWorkspaceChange) {
      const maybeUnsub = window.sidecar.onWorkspaceChange(handleWorkspaceChange);
      workspaceUnsubscribe = typeof maybeUnsub === "function" ? maybeUnsub : null;
      workspaceListenerBound = true;
    }
    syncActionButtons();
    refreshState(false);
    connectLiveEvents();
  }

  window.VctStudioApp = { init, refreshState, runDoctorRefresh, destroy };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
