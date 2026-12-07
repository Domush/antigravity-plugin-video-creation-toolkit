(function () {
  const openInlinePreviewIds = new Set();
  const previewBlobUrls = new Map();

  function defaultEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function isBlobProtocol() {
    return typeof window !== "undefined" && window.location?.protocol === "blob:";
  }

  function revokePreviewBlobUrls() {
    if (typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") {
      previewBlobUrls.clear();
      return;
    }
    for (const objUrl of previewBlobUrls.values()) {
      try {
        URL.revokeObjectURL(objUrl);
      } catch {
        // Ignore already-revoked object URLs
      }
    }
    previewBlobUrls.clear();
  }

  async function fetchPreviewHtml(previewSrc, apiFetch) {
    const fetcher = typeof apiFetch === "function" ? apiFetch : fetch;
    const res = await fetcher(previewSrc, { method: "GET" });
    if (!res.ok) {
      throw new Error(`Preview HTTP ${res.status}`);
    }
    return await res.text();
  }

  function showPreviewError(wrap, message, onRetry, el) {
    for (const child of Array.from(wrap.children || [])) {
      if (child.classList?.contains("media-error-badge")) {
        wrap.removeChild(child);
      }
    }
    const badge = el("div", "media-error-badge");
    badge.setAttribute("role", "alert");
    badge.append(el("span", "media-error-text", message || "Preview failed"));
    const retryBtn = el("button", "btn btn-xs btn-retry", "Retry");
    retryBtn.type = "button";
    retryBtn.addEventListener("click", (e) => {
      e?.preventDefault?.();
      e?.stopPropagation?.();
      if (badge.parentNode === wrap) wrap.removeChild(badge);
      onRetry();
    });
    badge.append(retryBtn);
    wrap.append(badge);
  }

  function statusPillClass(status) {
    if (status === "approved") return "pill-ok";
    if (status === "rejected") return "pill-err";
    return "pill-warn";
  }

  function buildSummaryText(review) {
    const parts = [];
    if (review.pendingCount > 0) parts.push(`${review.pendingCount} pending`);
    if (review.approvedCount > 0) parts.push(`${review.approvedCount} approved`);
    if (review.rejectedCount > 0) parts.push(`${review.rejectedCount} rejected`);
    if (parts.length === 0) return `${review.totalCount || 0} candidate${review.totalCount === 1 ? "" : "s"}`;
    return parts.join(" · ");
  }

  function createHtmlPreviewControls(item, previewSrc, el, apiFetch) {
    const wrap = el("div", "stack-sm");
    const actions = el("div", "review-actions");

    const openLink = el("a", "btn btn-xs", "Open Preview");
    openLink.href = previewSrc;
    openLink.target = "_blank";
    openLink.rel = "noopener noreferrer";

    const openInBlobMode = async () => {
      openLink.textContent = "Opening...";
      try {
        let objUrl = previewBlobUrls.get(previewSrc);
        if (!objUrl) {
          const html = await fetchPreviewHtml(previewSrc, apiFetch);
          objUrl = URL.createObjectURL(new Blob([html], { type: "text/html" }));
          previewBlobUrls.set(previewSrc, objUrl);
        }
        window.open(objUrl, "_blank", "noopener,noreferrer");
        openLink.textContent = "Open Preview";
      } catch (err) {
        openLink.textContent = "Open Preview";
        showPreviewError(wrap, err?.message || "Failed to load HTML preview", openInBlobMode, el);
      }
    };

    if (isBlobProtocol()) {
      openLink.addEventListener("click", (e) => {
        e.preventDefault();
        openInBlobMode();
      });
    }

    const isOpen = openInlinePreviewIds.has(item.id);
    const toggleBtn = el("button", "btn btn-xs", isOpen ? "Hide Preview" : "Inline Preview");
    toggleBtn.type = "button";
    toggleBtn.setAttribute("aria-expanded", isOpen ? "true" : "false");

    let frameEl = null;
    let mountGen = 0;
    const mountFrame = () => {
      if (frameEl) return;
      const currentGen = ++mountGen;
      const frame = document.createElement("iframe");
      frame.className = "review-html-frame";
      frame.setAttribute("sandbox", "");
      frame.title = item.label || "HTML Preview";
      frameEl = frame;
      wrap.append(frame);

      if (!isBlobProtocol()) {
        frame.src = previewSrc;
        return;
      }

      fetchPreviewHtml(previewSrc, apiFetch)
        .then((html) => {
          if (currentGen !== mountGen || frameEl !== frame) return;
          frame.srcdoc = html;
        })
        .catch((err) => {
          if (currentGen !== mountGen || frameEl !== frame) return;
          if (frame.parentNode === wrap) wrap.removeChild(frame);
          frameEl = null;
          showPreviewError(wrap, err?.message || "Failed to load inline preview", mountFrame, el);
        });
    };

    if (isOpen) {
      mountFrame();
    }

    toggleBtn.addEventListener("click", () => {
      const nextOpen = !openInlinePreviewIds.has(item.id);
      if (nextOpen) {
        openInlinePreviewIds.add(item.id);
        mountFrame();
      } else {
        openInlinePreviewIds.delete(item.id);
        mountGen += 1;
        if (frameEl && frameEl.parentNode === wrap) {
          wrap.removeChild(frameEl);
        }
        frameEl = null;
      }
      toggleBtn.textContent = nextOpen ? "Hide Preview" : "Inline Preview";
      toggleBtn.setAttribute("aria-expanded", nextOpen ? "true" : "false");
    });

    actions.append(openLink, toggleBtn);
    wrap.prepend(actions);
    return wrap;
  }

  function renderMediaReview(mediaReview, deps = {}) {
    const el = deps.el || defaultEl;
    const buildMediaSrc = deps.buildMediaSrc || ((u) => u || "");
    const bindMediaSource = deps.bindMediaSource || null;
    const openLightbox = deps.openLightbox || (() => {});
    const apiFetch = deps.apiFetch || null;

    const summaryPill = document.getElementById("media-review-summary-pill");
    const listEl = document.getElementById("media-review-list");
    if (!summaryPill || !listEl) return;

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
      listEl.replaceChildren(
        el(
          "div",
          "empty-note",
          mediaReview?.error
            ? `Media review error: ${mediaReview.error}`
            : "No candidate media in .vct/media-review.json or .vct/previews/*.html yet."
        )
      );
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
      if (item.relativePath) {
        badges.append(el("span", "meta-text path-wrap", item.relativePath));
      }
      card.append(head, badges);

      if (item.kind === "image" && item.mediaUrl) {
        const src = buildMediaSrc(item.mediaUrl);
        const btn = el("button", "shot-thumb-btn");
        btn.type = "button";
        btn.setAttribute("aria-label", `Preview ${item.label || item.id}`);
        const img = el("img", "thumb-img");
        if (typeof bindMediaSource === "function") {
          bindMediaSource(img, item.mediaUrl);
        } else {
          img.src = src;
        }
        img.alt = item.label || "Candidate image";
        btn.append(img);
        btn.addEventListener("click", () => openLightbox(item.label || "Candidate", src));
        card.append(btn);
      } else if (item.kind === "video" && item.mediaUrl) {
        const video = document.createElement("video");
        video.className = "review-video-player";
        video.controls = true;
        video.preload = "metadata";
        if (typeof bindMediaSource === "function") {
          bindMediaSource(video, item.mediaUrl);
        } else {
          video.src = buildMediaSrc(item.mediaUrl);
        }
        card.append(video);
      } else if (item.kind === "audio" && item.mediaUrl) {
        const audio = el("audio", "audio-player");
        audio.setAttribute("controls", "");
        audio.setAttribute("preload", "metadata");
        if (typeof bindMediaSource === "function") {
          bindMediaSource(audio, item.mediaUrl);
        } else {
          audio.src = buildMediaSrc(item.mediaUrl);
        }
        card.append(audio);
      } else if (item.kind === "html" && item.previewUrl) {
        card.append(createHtmlPreviewControls(item, buildMediaSrc(item.previewUrl), el, apiFetch));
      } else {
        card.append(el("div", "empty-note", "Asset path unavailable or outside workspace."));
      }

      if (item.notes) {
        card.append(el("div", "shot-notes", item.notes));
      }
      return card;
    });

    listEl.replaceChildren(...cards);
  }

  function resetReviewState() {
    openInlinePreviewIds.clear();
    revokePreviewBlobUrls();
  }

  window.VctStudioMediaReview = {
    renderMediaReview,
    resetReviewState
  };
})();
