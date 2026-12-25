(function () {
  const openInlinePreviewIds = new Set();
  const activeReleaseCallbacks = new Set();
  let reviewRenderGen = 0;

  function requireSanitizer() {
    const mod = window.VctMediaPreviewSanitizer;
    if (!mod) throw new Error("VctMediaPreviewSanitizer must be loaded before media-review-view.js");
    return mod;
  }

  function defaultEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function mountSanitizedPreviewHtml(host, html, deps) {
    const sanitizer = requireSanitizer();
    const { el, bindMediaSource, releaseMediaSource, resolveMediaObjectUrl, buildMediaSrc } = deps;
    const mountRoot = typeof host.attachShadow === "function" ? host.attachShadow({ mode: "open" }) : host;
    const boundMediaNodes = [];
    const cssChunks = [sanitizer.SHADOW_BASE_CSS];
    const bodyWrap = el("div", "vct-preview-body");
    let inlineBodyStyle = "";

    if (typeof DOMParser === "function") {
      const parsed = new DOMParser().parseFromString(String(html || ""), "text/html");
      sanitizer.sanitizeParsedDoc(parsed);
      inlineBodyStyle = parsed.body?.getAttribute?.("style") || "";
      const styleNodes = parsed.querySelectorAll
        ? Array.from(parsed.querySelectorAll("style"))
        : sanitizer.collectDeep(parsed.head, (n) => String(n.tagName || "").toLowerCase() === "style");
      for (const styleEl of styleNodes) {
        cssChunks.push(sanitizer.adaptPreviewCss(styleEl.textContent || ""));
        styleEl.parentNode?.removeChild(styleEl);
      }
      for (const child of Array.from(parsed.body?.childNodes || [])) {
        bodyWrap.append(sanitizer.importCleanNode(child));
      }
    } else {
      bodyWrap.append(el("pre", "captions-preview", String(html || "")));
    }

    sanitizer.ensurePairedPreviewColor(cssChunks, inlineBodyStyle);
    sanitizer.adoptPreviewStyles(mountRoot, cssChunks);
    mountRoot.append(bodyWrap);

    const mediaNodes = typeof mountRoot.querySelectorAll === "function"
      ? Array.from(mountRoot.querySelectorAll("img, audio, video"))
      : sanitizer.collectDeep(bodyWrap, (n) => ["IMG", "AUDIO", "VIDEO"].includes(String(n.tagName || "").toUpperCase()));

    for (const mediaNode of mediaNodes) {
      const tag = String(mediaNode.tagName || "").toUpperCase();
      if ((tag === "AUDIO" || tag === "VIDEO") && !mediaNode.getAttribute("src")) {
        const srcEl = typeof mediaNode.querySelector === "function"
          ? mediaNode.querySelector("source[src]")
          : sanitizer.collectDeep(
            mediaNode,
            (n) => String(n.tagName || "").toUpperCase() === "SOURCE" && n.getAttribute("src")
          )[0];
        if (srcEl) {
          const childSrc = srcEl.getAttribute("src");
          if (childSrc) mediaNode.setAttribute("src", childSrc);
          srcEl.removeAttribute("src");
        }
      }

      const poster = tag === "VIDEO" ? mediaNode.getAttribute("poster") : null;
      if (poster) {
        if (sanitizer.isSafeApiMediaUrl(poster)) {
          if (typeof resolveMediaObjectUrl === "function") {
            resolveMediaObjectUrl(buildMediaSrc(poster), { kind: "image" })
              .then((objUrl) => {
                if (mediaNode.isConnected === false || host.isConnected === false) return;
                if (objUrl) mediaNode.setAttribute("poster", objUrl);
              })
              .catch((err) => {
                console.warn("Preview poster load failed:", poster, err?.message || err);
                if (mediaNode.isConnected !== false) mediaNode.removeAttribute("poster");
              });
          } else {
            mediaNode.setAttribute("poster", buildMediaSrc(poster));
          }
        } else if (!sanitizer.isPassThroughDataOrBlob(poster)) {
          mediaNode.removeAttribute("poster");
        }
      }

      const rawSrc = mediaNode.getAttribute("src");
      if (!rawSrc || sanitizer.isPassThroughDataOrBlob(rawSrc)) continue;
      if (!sanitizer.isSafeApiMediaUrl(rawSrc)) {
        mediaNode.removeAttribute("src");
        continue;
      }
      mediaNode.removeAttribute("src");
      if (typeof bindMediaSource === "function") {
        bindMediaSource(mediaNode, rawSrc);
        boundMediaNodes.push(mediaNode);
      } else {
        mediaNode.src = buildMediaSrc(rawSrc);
        mediaNode.load?.();
      }
    }

    return () => {
      for (const mediaNode of boundMediaNodes) {
        if (typeof releaseMediaSource === "function") {
          releaseMediaSource(mediaNode);
        } else {
          mediaNode.removeAttribute?.("src");
          mediaNode.load?.();
        }
      }
      boundMediaNodes.length = 0;
    };
  }

  async function fetchPreviewHtml(previewSrc, apiFetch) {
    const fetcher = typeof apiFetch === "function" ? apiFetch : fetch;
    const res = await fetcher(previewSrc, { method: "GET" });
    if (!res.ok) throw new Error(`Preview HTTP ${res.status}`);
    return await res.text();
  }

  async function invokeServerPreviewOpen(deps, targetPath) {
    if (typeof deps.openWorkspaceTarget === "function") {
      return deps.openWorkspaceTarget({ path: targetPath, kind: "preview" });
    }
    if (typeof deps.apiFetch !== "function") throw new Error("Open handler unavailable");
    const endpoint = typeof deps.buildUrl === "function" ? deps.buildUrl("/api/open") : "/api/open";
    const res = await deps.apiFetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: targetPath, kind: "preview" })
    });
    if (!res.ok) {
      let detail = "";
      try {
        detail = (await res.json())?.error || "";
      } catch (err) {
        console.warn("Preview open error body parse failed:", err?.message || err);
      }
      throw new Error(detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`);
    }
    return res.json?.();
  }

  function showPreviewError(wrap, message, onRetry, el) {
    for (const child of Array.from(wrap.children || [])) {
      if (child.classList?.contains("media-error-badge")) wrap.removeChild(child);
    }
    const badge = el("div", "media-error-badge");
    badge.setAttribute("role", "alert");
    badge.append(el("span", "media-error-text", message || "Preview failed"));
    if (typeof onRetry === "function") {
      const retryBtn = el("button", "btn btn-xs btn-retry", "Retry");
      retryBtn.type = "button";
      retryBtn.addEventListener("click", (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        if (badge.parentNode === wrap) wrap.removeChild(badge);
        onRetry();
      });
      badge.append(retryBtn);
    }
    wrap.append(badge);
  }

  function statusPillClass(status) {
    return status === "approved" ? "pill-ok" : status === "rejected" ? "pill-err" : "pill-warn";
  }

  function buildSummaryText(review) {
    const parts = [];
    if (review.pendingCount > 0) parts.push(`${review.pendingCount} pending`);
    if (review.approvedCount > 0) parts.push(`${review.approvedCount} approved`);
    if (review.rejectedCount > 0) parts.push(`${review.rejectedCount} rejected`);
    return parts.length
      ? parts.join(" · ")
      : `${review.totalCount || 0} candidate${review.totalCount === 1 ? "" : "s"}`;
  }

  function createHtmlPreviewControls(item, previewSrc, deps) {
    const sanitizer = requireSanitizer();
    const { el, apiFetch, setStatusText } = deps;
    const wrap = el("div", "stack-sm");
    const actions = el("div", "review-actions");

    const openBtn = el("button", "btn btn-xs", "Open Preview");
    openBtn.type = "button";
    openBtn.title = "Open HTML preview in system browser";
    const targetPath = item.relativePath || item.path || sanitizer.extractPreviewPath(item.previewUrl);

    const openExternal = async () => {
      if (!targetPath) {
        showPreviewError(wrap, "Missing preview path to open", null, el);
        return;
      }
      openBtn.disabled = true;
      openBtn.textContent = "Opening...";
      try {
        await invokeServerPreviewOpen(deps, targetPath);
      } catch (err) {
        const msg = err?.message || "Failed to open HTML preview";
        showPreviewError(wrap, `Open failed: ${msg}`, openExternal, el);
        setStatusText?.(`Open preview failed: ${msg}`);
      } finally {
        openBtn.textContent = "Open Preview";
        openBtn.disabled = false;
      }
    };
    openBtn.addEventListener("click", openExternal);

    const isOpen = openInlinePreviewIds.has(item.id);
    const toggleBtn = el("button", "btn btn-xs", isOpen ? "Hide Preview" : "Inline Preview");
    toggleBtn.type = "button";
    toggleBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");

    let hostEl = null;
    let releaseMountedMedia = null;
    let mountGen = 0;

    const cleanupMountedHost = () => {
      mountGen += 1;
      if (releaseMountedMedia) {
        activeReleaseCallbacks.delete(releaseMountedMedia);
        releaseMountedMedia();
        releaseMountedMedia = null;
      }
      if (hostEl && hostEl.parentNode === wrap) wrap.removeChild(hostEl);
      hostEl = null;
    };

    const cleanupStaleHost = (host) => {
      if (host && host.parentNode === wrap) wrap.removeChild(host);
      if (hostEl === host) cleanupMountedHost();
    };

    const mountPreview = () => {
      if (hostEl) return;
      const currentGen = ++mountGen;
      const capturedRenderGen = reviewRenderGen;
      const host = el("div", "review-html-frame");
      hostEl = host;
      wrap.append(host);
      const isStaleMount = () => (
        currentGen !== mountGen
        || hostEl !== host
        || capturedRenderGen !== reviewRenderGen
        || wrap.isConnected === false
        || host.isConnected === false
      );
      fetchPreviewHtml(previewSrc, apiFetch)
        .then((html) => {
          if (isStaleMount()) {
            cleanupStaleHost(host);
            return;
          }
          releaseMountedMedia = mountSanitizedPreviewHtml(host, html, deps);
          activeReleaseCallbacks.add(releaseMountedMedia);
        })
        .catch((err) => {
          if (isStaleMount()) {
            cleanupStaleHost(host);
            return;
          }
          cleanupMountedHost();
          showPreviewError(wrap, err?.message || "Failed to load inline preview", mountPreview, el);
        });
    };

    if (isOpen) mountPreview();
    toggleBtn.addEventListener("click", () => {
      const nextOpen = !openInlinePreviewIds.has(item.id);
      if (nextOpen) {
        openInlinePreviewIds.add(item.id);
        mountPreview();
      } else {
        openInlinePreviewIds.delete(item.id);
        cleanupMountedHost();
      }
      toggleBtn.textContent = nextOpen ? "Hide Preview" : "Inline Preview";
      toggleBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
    });
    actions.append(openBtn, toggleBtn);
    wrap.prepend(actions);
    return wrap;
  }

  function releaseAllActivePreviewMedia() {
    for (const releaseFn of activeReleaseCallbacks) {
      try {
        releaseFn();
      } catch (err) {
        console.warn("Preview media cleanup failed:", err?.message || err);
      }
    }
    activeReleaseCallbacks.clear();
  }

  function renderMediaReview(mediaReview, deps = {}) {
    const el = deps.el || defaultEl;
    const buildMediaSrc = deps.buildMediaSrc || ((u) => u || "");
    const bindMediaSource = deps.bindMediaSource || null;
    const openLightbox = deps.openLightbox || (() => {});
    const normalizedDeps = {
      ...deps,
      el,
      buildMediaSrc,
      bindMediaSource,
      openLightbox,
      releaseMediaSource: deps.releaseMediaSource || null,
      resolveMediaObjectUrl: deps.resolveMediaObjectUrl || null,
      apiFetch: deps.apiFetch || null
    };
    const attachMediaSrc = (node, mediaUrl) => {
      if (typeof bindMediaSource === "function") bindMediaSource(node, mediaUrl);
      else node.src = buildMediaSrc(mediaUrl);
    };
    const summaryPill = document.getElementById("media-review-summary-pill");
    const listEl = document.getElementById("media-review-list");
    if (!summaryPill || !listEl) return;
    releaseAllActivePreviewMedia();
    reviewRenderGen += 1;
    const items = Array.isArray(mediaReview?.items) ? mediaReview.items : [];
    const activeIds = new Set(items.map((i) => i.id));
    for (const id of openInlinePreviewIds) {
      if (!activeIds.has(id)) openInlinePreviewIds.delete(id);
    }

    if (mediaReview?.error) {
      summaryPill.textContent = "Review Error";
      summaryPill.className = "pill pill-err";
    } else if (items.length === 0) {
      summaryPill.textContent = "0 candidates";
      summaryPill.className = "pill pill-muted";
    } else {
      summaryPill.textContent = buildSummaryText(mediaReview);
      summaryPill.className = `pill pill-mono ${mediaReview.pendingCount > 0 ? "pill-warn" : "pill-ok"}`;
    }

    if (items.length === 0) {
      const sid = deps.library?.targetSeriesId || deps.library?.activeSeriesId || null;
      const vid = deps.library?.targetVideoId || deps.library?.activeVideoId || null;
      const reviewPath = vid
        ? `.vct/series/${sid || "default"}/videos/${vid}/media-review.json`
        : "the active video's media-review.json";
      const msg = mediaReview?.error
        ? `Media review error: ${mediaReview.error}`
        : `No candidate media in ${reviewPath} or .vct/previews/*.html yet.`;
      listEl.replaceChildren(el("div", "empty-note", msg));
      return;
    }

    const cards = items.map((item) => {
      const card = el("div", "review-card");
      const head = el("div", "shot-head");
      head.append(
        el("span", "shot-title", item.label || item.id),
        el("span", `pill ${statusPillClass(item.status)}`, item.status || "pending")
      );
      const badges = el("div", "rule-meta");
      badges.append(el("span", "pill pill-mono", item.kind || "image"));
      if (item.relativePath) badges.append(el("span", "mono-dim path-wrap", item.relativePath));
      card.append(head, badges);

      if (item.kind === "image" && item.mediaUrl) {
        const src = buildMediaSrc(item.mediaUrl);
        const btn = el("button", "shot-thumb-btn");
        btn.type = "button";
        btn.setAttribute("aria-label", `Preview ${item.label || item.id}`);
        const img = el("img", "thumb-img");
        attachMediaSrc(img, item.mediaUrl);
        img.alt = item.label || "Candidate image";
        btn.append(img);
        btn.addEventListener("click", () => openLightbox(item.label || "Candidate", src));
        card.append(btn);
      } else if (item.kind === "video" && item.mediaUrl) {
        const video = document.createElement("video");
        video.className = "review-video-player";
        video.controls = true;
        video.preload = "metadata";
        attachMediaSrc(video, item.mediaUrl);
        card.append(video);
      } else if (item.kind === "audio" && item.mediaUrl) {
        const audio = el("audio", "audio-player");
        audio.setAttribute("controls", "");
        audio.setAttribute("preload", "metadata");
        attachMediaSrc(audio, item.mediaUrl);
        card.append(audio);
      } else if (item.kind === "html" && item.previewUrl) {
        card.append(createHtmlPreviewControls(item, buildMediaSrc(item.previewUrl), normalizedDeps));
      } else {
        card.append(el("div", "empty-note", "Asset path unavailable or outside workspace."));
      }

      if (item.notes) card.append(el("div", "shot-notes", item.notes));
      if (typeof deps.apiFetch === "function") {
        const decisionBar = el("div", "review-actions");
        const choices = [
          ["approved", "btn-ok-soft", "Approved ✓", "Approve"],
          ["rejected", "btn-danger-soft", "Rejected", "Reject"]
        ];
        for (const [targetStatus, activeCls, activeLabel, idleLabel] of choices) {
          const isCurrent = item.status === targetStatus;
          const btn = el("button", `btn btn-xs ${isCurrent ? activeCls : "btn-ghost"}`, isCurrent ? activeLabel : idleLabel);
          btn.type = "button";
          btn.addEventListener("click", async () => {
            btn.disabled = true;
            try {
              const endpoint = typeof deps.buildUrl === "function"
                ? deps.buildUrl("/api/media-review/decision")
                : "/api/media-review/decision";
              const payload = { id: item.id, status: isCurrent ? "pending" : targetStatus };
              if (deps.library?.targetSeriesId) payload.seriesId = deps.library.targetSeriesId;
              if (deps.library?.targetVideoId) payload.videoId = deps.library.targetVideoId;
              const res = await deps.apiFetch(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(payload)
              });
              if (!res.ok) throw new Error(`HTTP ${res.status}`);
              deps.setStatusText?.(`Marked "${item.label || item.id}" as ${isCurrent ? "pending" : targetStatus}`);
              deps.onRefreshRequested?.();
            } catch (err) {
              deps.setStatusText?.(`Decision failed: ${err?.message || "error"}`);
            } finally {
              btn.disabled = false;
            }
          });
          decisionBar.append(btn);
        }
        card.append(decisionBar);
      }
      return card;
    });

    listEl.replaceChildren(...cards);
  }

  function resetReviewState() {
    openInlinePreviewIds.clear();
    releaseAllActivePreviewMedia();
    reviewRenderGen += 1;
  }

  window.VctStudioMediaReview = { renderMediaReview, resetReviewState };
})();
