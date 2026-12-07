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

  const mediaBlobCache = new Map();
  const mediaBlobUrls = new Map();

  function getSidecarToken() {
    const injected =
      typeof window.__ANTIGRAVITY_SIDECAR_CONFIG__ === "object" &&
      window.__ANTIGRAVITY_SIDECAR_CONFIG__ !== null
        ? window.__ANTIGRAVITY_SIDECAR_CONFIG__
        : null;
    if (injected && typeof injected.token === "string" && injected.token) {
      return injected.token;
    }
    const rawSearch =
      typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === "string" && window.__ANTIGRAVITY_SIDECAR_SEARCH__
        ? window.__ANTIGRAVITY_SIDECAR_SEARCH__
        : window.location.search || "";
    const search = rawSearch && !rawSearch.startsWith("?") ? `?${rawSearch}` : rawSearch;
    return new URLSearchParams(search).get("token");
  }

  function buildUrl(basePath, extraParams = {}) {
    const baseOrigin =
      window.location.origin && window.location.origin !== "null" && window.location.protocol !== "blob:"
        ? window.location.origin
        : "http://127.0.0.1";
    const url = new URL(basePath, baseOrigin);
    if (activeWorkspaceUri) {
      url.searchParams.set("workspace", activeWorkspaceUri);
    }
    for (const [k, v] of Object.entries(extraParams)) {
      if (v !== undefined && v !== null && v !== "") {
        url.searchParams.set(k, String(v));
      }
    }
    const token = getSidecarToken();
    if (token && !url.searchParams.has("token")) {
      url.searchParams.set("token", token);
    }
    return url.pathname + url.search;
  }

  function buildMediaSrc(mediaUrl) {
    if (!mediaUrl || typeof mediaUrl !== "string") return "";
    const baseOrigin =
      window.location.origin && window.location.origin !== "null" && window.location.protocol !== "blob:"
        ? window.location.origin
        : "http://127.0.0.1";
    const url = new URL(mediaUrl, baseOrigin);
    if (activeWorkspaceUri && !url.searchParams.has("workspace")) {
      url.searchParams.set("workspace", activeWorkspaceUri);
    }
    const token = getSidecarToken();
    if (token && !url.searchParams.has("token")) {
      url.searchParams.set("token", token);
    }
    return url.pathname + url.search;
  }

  function shouldUseAuthenticatedBlobMedia() {
    return window.location.protocol === "blob:" || Boolean(window.sidecar && typeof window.sidecar.fetch === "function");
  }

  async function resolveMediaObjectUrl(mediaSrc) {
    if (!mediaSrc) return "";
    if (!shouldUseAuthenticatedBlobMedia()) return mediaSrc;
    if (mediaBlobUrls.has(mediaSrc)) return mediaBlobUrls.get(mediaSrc);
    if (mediaBlobCache.has(mediaSrc)) return mediaBlobCache.get(mediaSrc);

    const promise = (async () => {
      const res = await apiFetch(mediaSrc, { method: "GET" });
      if (!res.ok) {
        throw new Error(`Media HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      mediaBlobUrls.set(mediaSrc, objUrl);
      return objUrl;
    })().catch((err) => {
      mediaBlobCache.delete(mediaSrc);
      throw err;
    });

    mediaBlobCache.set(mediaSrc, promise);
    return promise;
  }

  function bindMediaSource(mediaEl, mediaUrl, { autoplay = false } = {}) {
    if (!mediaEl) return;
    if (!mediaUrl || typeof mediaUrl !== "string") {
      delete mediaEl.dataset.vctMediaSrc;
      mediaEl.removeAttribute("src");
      if (typeof mediaEl.load === "function") mediaEl.load();
      return;
    }

    const fullSrc = buildMediaSrc(mediaUrl);
    if (mediaEl.dataset.vctMediaSrc === fullSrc && mediaEl.getAttribute("src")) {
      if (autoplay && typeof mediaEl.play === "function") {
        mediaEl.play().catch(() => {});
      }
      return;
    }

    mediaEl.dataset.vctMediaSrc = fullSrc;
    if (!shouldUseAuthenticatedBlobMedia()) {
      mediaEl.src = fullSrc;
      if (autoplay && typeof mediaEl.play === "function") {
        mediaEl.play().catch(() => {});
      }
      return;
    }

    resolveMediaObjectUrl(fullSrc)
      .then((objUrl) => {
        if (mediaEl.dataset.vctMediaSrc !== fullSrc) return;
        mediaEl.src = objUrl;
        if (autoplay && typeof mediaEl.play === "function") {
          mediaEl.play().catch(() => {});
        }
      })
      .catch(() => {
        // Fallback to direct tokenized src if blob fetch fails
        if (mediaEl.dataset.vctMediaSrc === fullSrc) {
          mediaEl.src = fullSrc;
        }
      });
  }

  function revokeCachedMediaBlobs() {
    for (const objUrl of mediaBlobUrls.values()) {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        // Ignore revoke errors
      }
    }
    mediaBlobUrls.clear();
    mediaBlobCache.clear();
  }

  async function apiFetch(path, options = {}) {
    const token = getSidecarToken();
    const headers = new Headers(options.headers || {});
    if (token && !headers.has("X-Sidecar-Token")) {
      headers.set("X-Sidecar-Token", token);
    }
    if (window.sidecar && typeof window.sidecar.fetch === "function") {
      try {
        return await window.sidecar.fetch(path, { ...options, headers });
      } catch {
        // Fall through to native fetch
      }
    }
    return fetch(path, { ...options, headers });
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
      if (state.workspaceMissing) {
        wsEl.textContent = "Waiting for a project workspace...";
        wsEl.title = "Open a project workspace or run a vct_* tool to activate Studio.";
      } else {
        wsEl.textContent = state.workspace?.path || "--";
        wsEl.title = state.workspace?.path || "";
      }
    }
    if (engEl) {
      engEl.textContent = state.workspaceMissing ? "Engine: --" : `Engine: ${state.workspace?.activeEngine || "--"}`;
    }
    if (updateStatus) {
      if (state.workspaceMissing) {
        setStatusText("Waiting for workspace");
      } else {
        const ts = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
        setStatusText(`Updated ${ts}`);
      }
    }
  }

  function renderRuntimeHealth(health) {
    window.VctStudioOverview?.renderRuntimeHealth?.(health, { el, hintsExpanded });
  }

  function renderBrandAndRules(brandSystem, learnedRules) {
    window.VctStudioOverview?.renderBrandAndRules?.(brandSystem, learnedRules, { el });
  }

  function renderStoryboardAndQa(storyboard, beatSync, qa) {
    window.VctStudioOverview?.renderStoryboardAndQa?.(storyboard, beatSync, qa, {
      el,
      buildMediaSrc,
      bindMediaSource,
      openCarouselEntry
    });
  }

  function renderScriptAndVoiceover(brandSystem, script, voiceover) {
    window.VctStudioScript?.renderScriptAndVoiceover?.(
      { brandSystem, script, voiceover },
      { el, buildMediaSrc, bindMediaSource }
    );
  }

  function renderJobs(jobs) {
    window.VctStudioJobs?.renderJobs?.(jobs, {
      el,
      formatDuration,
      buildMediaSrc,
      bindMediaSource,
      resolveMediaObjectUrl,
      openLightbox
    });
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
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const state = await res.json();
      if (!initialized || reqGen !== stateGeneration) return;
      const healthIsFresh = !isRunningDoctor && reqHealthGen === healthGeneration;
      renderHeader(state, { updateStatus: healthIsFresh });
      if (healthIsFresh) {
        renderRuntimeHealth(state.runtimeHealth);
      }
      renderBrandAndRules(state.brandSystem, state.learnedRules);
      renderScriptAndVoiceover(state.brandSystem, state.script, state.voiceover);
      renderStoryboardAndQa(state.storyboard, state.beatSync, state.qa);
      renderJobs(state.jobs);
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
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (!initialized || doctorWorkspaceGen !== stateGeneration || doctorHealthGen !== healthGeneration) return;
      if (data.runtimeHealth) {
        renderRuntimeHealth(data.runtimeHealth);
      }
      setStatusText("Doctor probe complete");
    } catch (err) {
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
    if (typeof candidate === "string") {
      const trimmed = candidate.trim();
      return trimmed.length > 0 ? trimmed : null;
    }
    if (candidate && typeof candidate === "object") {
      const raw = candidate.uri ?? candidate.path ?? candidate.fsPath ?? candidate.workspaceRoot;
      if (typeof raw === "string") {
        const trimmed = raw.trim();
        return trimmed.length > 0 ? trimmed : null;
      }
    }
    return null;
  }

  function handleWorkspaceChange(uris) {
    if (!initialized) return;
    const nextUri = extractWorkspaceUri(uris);
    if (!nextUri) {
      return;
    }
    if (nextUri !== activeWorkspaceUri) {
      activeWorkspaceUri = nextUri;
      stateGeneration += 1;
      healthGeneration += 1;
      pendingManualRefresh = false;
      window.VctStudioJobs?.closeVideoPreview?.();
      window.VctStudioScript?.resetAudioState?.();
      window.VctStudioLightbox?.close?.();
      revokeCachedMediaBlobs();
      refreshState(false, { queueIfBusy: true });
    }
  }

  function onRefreshClick() {
    refreshState(false, { queueIfBusy: true, manual: true });
  }

  function onToggleHintsClick() {
    hintsExpanded = !hintsExpanded;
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

    document.getElementById("refresh-btn")?.removeEventListener("click", onRefreshClick);
    document.getElementById("doctor-btn")?.removeEventListener("click", runDoctorRefresh);
    document.getElementById("toggle-hints-btn")?.removeEventListener("click", onToggleHintsClick);
    document.removeEventListener?.("DOMContentLoaded", init);
    window.VctStudioLightbox?.destroy?.();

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

  window.VctStudioApp = {
    init,
    refreshState,
    runDoctorRefresh,
    destroy
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
