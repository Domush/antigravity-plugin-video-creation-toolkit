(function () {
  const POLL_INTERVAL_MS = 5000;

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
    if (n < 1000) return `${Math.round(n)}ms`;
    return `${(n / 1000).toFixed(1)}s`;
  }

  function getSidecarToken() {
    const injected =
      typeof window.__ANTIGRAVITY_SIDECAR_CONFIG__ === "object" &&
      window.__ANTIGRAVITY_SIDECAR_CONFIG__ !== null
        ? window.__ANTIGRAVITY_SIDECAR_CONFIG__
        : null;
    if (injected && typeof injected.token === "string" && injected.token) return injected.token;
    const rawSearch =
      typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === "string" && window.__ANTIGRAVITY_SIDECAR_SEARCH__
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

  async function apiFetch(path, options = {}) {
    const token = getSidecarToken();
    const headers = new Headers(options.headers || {});
    if (token && !headers.has("X-Sidecar-Token")) headers.set("X-Sidecar-Token", token);
    if (window.sidecar && typeof window.sidecar.fetch === "function") {
      try {
        return await window.sidecar.fetch(path, { ...options, headers });
      } catch {
        // Fall through to native fetch
      }
    }
    return fetch(path, { ...options, headers });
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

  function resolveMediaObjectUrl(mediaSrc, opts) {
    const loader = ensureMediaLoader();
    return loader ? loader.resolveMediaObjectUrl(mediaSrc, opts) : Promise.resolve(mediaSrc || "");
  }

  function bindMediaSource(mediaEl, mediaUrl, opts = {}) {
    const loader = ensureMediaLoader();
    if (loader) {
      loader.bindMediaSource(mediaEl, mediaUrl, opts);
      return;
    }
    if (!mediaEl) return;
    if (!mediaUrl) {
      if (mediaEl.dataset) delete mediaEl.dataset.vctMediaSrc;
      mediaEl.removeAttribute("src");
      return;
    }
    mediaEl.src = buildMediaSrc(mediaUrl);
  }

  function releaseMediaSource(mediaEl) {
    const loader = ensureMediaLoader();
    if (loader?.releaseMediaSource) { loader.releaseMediaSource(mediaEl); return; }
    if (!mediaEl) return;
    if (mediaEl.dataset) delete mediaEl.dataset.vctMediaSrc;
    mediaEl.removeAttribute?.("src");
    mediaEl.load?.();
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
    const nextSig = JSON.stringify(payload ?? null);
    if (sectionSnapshots.get(key) === nextSig) return false;
    sectionSnapshots.set(key, nextSig);
    return true;
  }

  function openLightbox(title, src) {
    window.VctStudioLightbox?.open(title, src);
  }

  function openCarouselEntry(index, label, src) {
    if (index >= 0 && window.VctStudioLightbox?.openAt) {
      window.VctStudioLightbox.openAt(index);
    } else {
      openLightbox(label, src);
    }
  }

  function setStatusText(text) {
    const statusEl = document.getElementById("status-message");
    if (statusEl) statusEl.textContent = text;
  }

  function renderHeader(state, { updateStatus = true } = {}) {
    const verEl = document.getElementById("studio-version");
    const wsEl = document.getElementById("workspace-label");
    const engEl = document.getElementById("engine-badge");
    if (verEl) verEl.textContent = `v${state.version || "--"}`;
    if (wsEl) {
      wsEl.textContent = state.workspaceMissing ? "Waiting for a project workspace..." : (state.workspace?.path || "--");
      wsEl.title = state.workspaceMissing ? "Open a project workspace or run a vct_* tool to activate Studio." : (state.workspace?.path || "");
    }
    if (engEl) engEl.textContent = state.workspaceMissing ? "Engine: --" : `Engine: ${state.workspace?.activeEngine || "--"}`;
    if (updateStatus) {
      setStatusText(state.workspaceMissing
        ? "Waiting for workspace"
        : `Updated ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`);
    }
  }

  function renderRuntimeHealth(health) {
    window.VctStudioOverview?.renderRuntimeHealth?.(health, { el, hintsExpanded });
  }

  function renderStateSections(state, { healthIsFresh }) {
    if (healthIsFresh && hasSectionChanged("runtimeHealth", { health: state.runtimeHealth, hintsExpanded })) {
      renderRuntimeHealth(state.runtimeHealth);
    }

    const overview = window.VctStudioOverview;
    if (overview) {
      if (overview.renderBrandSystem && overview.renderLearnedRules) {
        if (hasSectionChanged("brandSystem", state.brandSystem)) overview.renderBrandSystem(state.brandSystem, { el });
        if (hasSectionChanged("learnedRules", state.learnedRules)) overview.renderLearnedRules(state.learnedRules, { el });
      } else if (hasSectionChanged("brandAndRules", [state.brandSystem, state.learnedRules])) {
        overview.renderBrandAndRules?.(state.brandSystem, state.learnedRules, { el });
      }

      const mediaDeps = { el, buildMediaSrc, bindMediaSource, openCarouselEntry };
      if (overview.renderBeatSync && overview.renderStoryboard && overview.renderQa) {
        if (hasSectionChanged("beatSync", state.beatSync)) overview.renderBeatSync(state.beatSync, { el });
        if (hasSectionChanged("storyboard", state.storyboard)) overview.renderStoryboard(state.storyboard, mediaDeps);
        if (hasSectionChanged("qa", state.qa)) overview.renderQa(state.qa, mediaDeps);
      } else if (hasSectionChanged("storyboardAndQa", [state.storyboard, state.beatSync, state.qa])) {
        overview.renderStoryboardAndQa?.(state.storyboard, state.beatSync, state.qa, mediaDeps);
      }
    }

    const scriptView = window.VctStudioScript;
    if (scriptView) {
      const scriptDeps = { el, buildMediaSrc, bindMediaSource };
      if (scriptView.renderScript && scriptView.renderVoiceover) {
        if (hasSectionChanged("script", [state.brandSystem?.brand?.script, state.script])) {
          scriptView.renderScript({ brandSystem: state.brandSystem, script: state.script }, scriptDeps);
        }
        if (hasSectionChanged("voiceover", [state.brandSystem?.brand?.voiceover, state.script?.segments, state.voiceover])) {
          scriptView.renderVoiceover({ brandSystem: state.brandSystem, script: state.script, voiceover: state.voiceover }, scriptDeps);
        }
      } else if (hasSectionChanged("scriptAndVoiceover", [state.brandSystem, state.script, state.voiceover])) {
        scriptView.renderScriptAndVoiceover?.({ brandSystem: state.brandSystem, script: state.script, voiceover: state.voiceover }, scriptDeps);
      }
    }

    const actionDeps = {
      el, buildMediaSrc, bindMediaSource, releaseMediaSource, resolveMediaObjectUrl,
      openLightbox, openWorkspaceTarget, setStatusText, apiFetch, buildUrl
    };
    if (window.VctStudioMediaReview?.renderMediaReview && hasSectionChanged("mediaReview", state.mediaReview)) {
      window.VctStudioMediaReview.renderMediaReview(state.mediaReview, actionDeps);
    }

    if (window.VctStudioJobs?.renderJobs && hasSectionChanged("jobs", [state.featuredVideo, state.jobs])) {
      window.VctStudioJobs.renderJobs(state.jobs, {
        ...actionDeps,
        formatDuration,
        featuredVideo: state.featuredVideo ?? null,
        onSelectVideo: () => sectionManager?.openSection("latest-video")
      });
    }
  }

  function setButtonBusyState(btn, busy) {
    if (!btn) return;
    const nextBusy = Boolean(busy);
    if (btn.disabled !== nextBusy) btn.disabled = nextBusy;
    const nextAria = nextBusy ? "true" : "false";
    if (btn.getAttribute("aria-busy") !== nextAria) btn.setAttribute("aria-busy", nextAria);
  }

  function syncActionButtons() {
    setButtonBusyState(document.getElementById("refresh-btn"), activeManualRefresh || pendingManualRefresh);
    setButtonBusyState(document.getElementById("doctor-btn"), isRunningDoctor);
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

  async function buildHttpError(res) {
    let detail = "";
    try {
      const body = await res.json();
      if (body && typeof body.error === "string" && body.error.trim()) {
        detail = body.error.trim();
      }
    } catch {
      // Ignore non-JSON error body
    }
    return new Error(detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`);
  }

  async function refreshState(forceDoctor = false, { queueIfBusy = false, manual = false } = {}) {
    if (!initialized) return;
    if (isRunningDoctor || isRefreshing) {
      if (queueIfBusy) {
        pendingRefresh = true;
        if (manual) {
          pendingManualRefresh = true;
          syncActionButtons();
        }
      }
      return;
    }
    isRefreshing = true;
    activeManualRefresh = Boolean(manual);
    const reqGen = ++stateGeneration;
    const reqHealthGen = healthGeneration;
    activeRefreshGen = reqGen;
    if (activeManualRefresh) {
      syncActionButtons();
      setStatusText("Refreshing...");
    }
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
    const doctorWorkspaceGen = stateGeneration;
    const doctorHealthGen = ++healthGeneration;
    activeDoctorGen = doctorHealthGen;
    syncActionButtons();
    setStatusText("Probing local runtimes...");
    try {
      const res = await apiFetch(buildUrl("/api/doctor/refresh"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(activeWorkspaceUri ? { workspace: activeWorkspaceUri } : {})
      });
      if (!res.ok) throw await buildHttpError(res);
      const data = await res.json();
      if (!initialized || doctorWorkspaceGen !== stateGeneration || doctorHealthGen !== healthGeneration) return;
      if (data.runtimeHealth) {
        sectionSnapshots.delete("runtimeHealth");
        renderRuntimeHealth(data.runtimeHealth);
      }
      setStatusText("Doctor probe complete");
    } catch (err) {
      if (initialized && doctorWorkspaceGen === stateGeneration && doctorHealthGen !== healthGeneration) return;
      if (initialized && doctorWorkspaceGen === stateGeneration && doctorHealthGen === healthGeneration) {
        setStatusText(`Doctor failed: ${err.message}`);
      }
    } finally {
      if (activeDoctorGen === doctorHealthGen) {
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
    sectionSnapshots.clear();
    window.VctStudioJobs?.closeVideoPreview?.();
    window.VctStudioScript?.resetAudioState?.();
    window.VctStudioMediaReview?.resetReviewState?.();
    window.VctStudioLightbox?.close?.();
    mediaLoader?.invalidateCache?.();
    refreshState(false, { queueIfBusy: true });
  }

  function onRefreshClick() {
    refreshState(false, { queueIfBusy: true, manual: true });
  }

  function onToggleHintsClick() {
    hintsExpanded = !hintsExpanded;
    if (hintsExpanded) sectionManager?.openSection("runtime-health");
    sectionSnapshots.delete("runtimeHealth");
    document.getElementById("runtime-hints")?.classList.toggle("hidden", !hintsExpanded);
  }

  function destroy() {
    if (pollTimer !== null) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    initialized = false;
    stateGeneration += 1;
    healthGeneration += 1;
    activeRefreshGen = 0;
    activeDoctorGen = 0;
    isRefreshing = false;
    isRunningDoctor = false;
    pendingRefresh = false;
    pendingManualRefresh = false;
    activeManualRefresh = false;
    sectionSnapshots.clear();

    document.getElementById("refresh-btn")?.removeEventListener("click", onRefreshClick);
    document.getElementById("doctor-btn")?.removeEventListener("click", runDoctorRefresh);
    document.getElementById("toggle-hints-btn")?.removeEventListener("click", onToggleHintsClick);
    sectionManager?.unbind();
    document.removeEventListener?.("DOMContentLoaded", init);
    window.VctStudioLightbox?.destroy?.();
    mediaLoader?.destroy?.();
    mediaLoader = null;

    if (workspaceUnsubscribe) {
      workspaceUnsubscribe();
      workspaceUnsubscribe = null;
      workspaceListenerBound = false;
    }
    syncActionButtons();
  }

  function init() {
    if (initialized) return;
    initialized = true;
    const hintsEl = document.getElementById("runtime-hints");
    hintsExpanded = hintsEl ? !hintsEl.classList.contains("hidden") : false;
    const sm = ensureSectionManager();
    sm?.loadExpandedSections();
    sm?.bind();
    sm?.syncAll();
    ensureMediaLoader();

    document.getElementById("refresh-btn")?.addEventListener("click", onRefreshClick);
    document.getElementById("doctor-btn")?.addEventListener("click", runDoctorRefresh);
    document.getElementById("toggle-hints-btn")?.addEventListener("click", onToggleHintsClick);
    window.VctStudioLightbox?.init?.({ bindMediaSource });

    if (!workspaceListenerBound && window.sidecar && typeof window.sidecar.onWorkspaceChange === "function") {
      const maybeUnsub = window.sidecar.onWorkspaceChange(handleWorkspaceChange);
      workspaceUnsubscribe = typeof maybeUnsub === "function" ? maybeUnsub : null;
      workspaceListenerBound = true;
    }

    syncActionButtons();
    refreshState(false);
    pollTimer = setInterval(() => refreshState(false), POLL_INTERVAL_MS);
  }

  window.VctStudioApp = { init, refreshState, runDoctorRefresh, destroy };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
