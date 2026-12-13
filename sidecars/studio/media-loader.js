(function () {
  const CHUNK_SIZE_BYTES = 512 * 1024;
  const MAX_IMAGE_CACHE_ENTRIES = 48;

  function defaultIsBlobMode() {
    return typeof window !== "undefined" && window.location?.protocol === "blob:";
  }

  function defaultIsSidecarStreamMode() {
    return typeof window !== "undefined" && typeof window.sidecar?.fetch === "function";
  }

  function parseContentRangeHeader(headerValue) {
    if (typeof headerValue !== "string") return null;
    const match = /^bytes\s+(\d+)-(\d+)\/(\d+)$/i.exec(headerValue.trim());
    if (!match) return null;
    const [start, end, total] = [Number(match[1]), Number(match[2]), Number(match[3])];
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || !Number.isSafeInteger(total)) return null;
    if (start < 0 || end < start || total <= 0 || end >= total) return null;
    return { start, end, total };
  }

  function withRangeQuery(mediaSrc, start, end) {
    const loc = typeof window !== "undefined" ? window.location : null;
    const baseOrigin = loc?.origin && loc.origin !== "null" && loc.protocol !== "blob:" ? loc.origin : "http://127.0.0.1";
    const url = new URL(mediaSrc, baseOrigin);
    url.searchParams.set("range", `bytes=${start}-${end}`);
    return url.pathname + url.search;
  }

  function revokeUrlSafe(objUrl) {
    if (!objUrl || typeof URL === "undefined" || typeof URL.revokeObjectURL !== "function") return;
    try { URL.revokeObjectURL(objUrl); } catch { /* Ignore already-revoked object URLs */ }
  }

  function getErrorHost(mediaEl) {
    let host = mediaEl?.parentNode || null;
    while (host && String(host.tagName || "").toUpperCase() === "BUTTON" && host.parentNode) {
      host = host.parentNode;
    }
    return host;
  }

  function clearMediaError(mediaEl) {
    const host = getErrorHost(mediaEl);
    if (!host) return;
    const children = Array.from(host.children || []);
    for (const child of children) {
      if (child.classList?.contains("media-error-badge") && child._vctForMediaEl === mediaEl) {
        host.removeChild(child);
      }
    }
  }

  function showMediaError(mediaEl, message, onRetry) {
    const host = getErrorHost(mediaEl);
    if (!host || typeof document === "undefined") return;
    clearMediaError(mediaEl);
    const badge = document.createElement("div");
    badge.className = "media-error-badge";
    badge.setAttribute("role", "alert");
    badge._vctForMediaEl = mediaEl;

    const text = document.createElement("span");
    text.className = "media-error-text";
    text.textContent = message || "Media load failed";
    badge.append(text);

    if (typeof onRetry === "function") {
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn btn-xs btn-retry";
      retryBtn.textContent = "Retry";
      retryBtn.addEventListener("click", (e) => {
        e?.preventDefault?.();
        e?.stopPropagation?.();
        clearMediaError(mediaEl);
        onRetry();
      });
      badge.append(retryBtn);
    }

    host.append(badge);
  }

  function createMediaLoader({
    apiFetch,
    buildMediaSrc,
    isBlobMode = defaultIsBlobMode,
    isSidecarStreamMode = defaultIsSidecarStreamMode
  } = {}) {
    if (typeof apiFetch !== "function") throw new TypeError("createMediaLoader requires an apiFetch function");
    if (typeof buildMediaSrc !== "function") throw new TypeError("createMediaLoader requires a buildMediaSrc function");

    let cacheEpoch = 0;
    let destroyed = false;
    const imageBlobCache = new Map();
    const activeElementUrls = new Map();
    const elementControllers = new Map();
    const activeControllers = new Set();

    function abortElementController(mediaEl) {
      const existingCtrl = elementControllers.get(mediaEl);
      if (!existingCtrl) return;
      elementControllers.delete(mediaEl);
      activeControllers.delete(existingCtrl);
      try { existingCtrl.abort(); } catch { /* Ignore abort errors */ }
    }

    function releaseElementUrl(mediaEl) {
      const existing = activeElementUrls.get(mediaEl);
      if (existing) {
        revokeUrlSafe(existing);
        activeElementUrls.delete(mediaEl);
      }
    }

    function detachPlaybackListeners(mediaEl) {
      if (!mediaEl) return;
      if (mediaEl._vctStallTimer) {
        clearTimeout(mediaEl._vctStallTimer);
        mediaEl._vctStallTimer = null;
      }
      const prev = mediaEl._vctPlaybackHandlers;
      if (prev && typeof mediaEl.removeEventListener === "function") {
        for (const [ev, fn] of Object.entries(prev)) {
          mediaEl.removeEventListener(ev, fn);
        }
      }
      mediaEl._vctPlaybackHandlers = null;
      if (mediaEl._vctErrorHandler && typeof mediaEl.removeEventListener === "function") {
        mediaEl.removeEventListener("error", mediaEl._vctErrorHandler);
        mediaEl._vctErrorHandler = null;
      }
    }

    function releaseMediaSource(mediaEl) {
      if (!mediaEl) return;
      detachPlaybackListeners(mediaEl);
      abortElementController(mediaEl);
      releaseElementUrl(mediaEl);
      clearMediaError(mediaEl);
      if (mediaEl.dataset) {
        delete mediaEl.dataset.vctMediaSrc;
        delete mediaEl.dataset.vctBlobFallback;
      }
      if (typeof mediaEl.removeAttribute === "function") mediaEl.removeAttribute("src");
      mediaEl.load?.();
    }

    function evictImageCacheIfNeeded() {
      while (imageBlobCache.size > MAX_IMAGE_CACHE_ENTRIES) {
        const oldestKey = imageBlobCache.keys().next().value;
        const entry = imageBlobCache.get(oldestKey);
        imageBlobCache.delete(oldestKey);
        if (entry?.objUrl) {
          revokeUrlSafe(entry.objUrl);
        }
      }
    }

    async function fetchChunkedBlobUrl(mediaSrc, epoch, externalSignal = null) {
      const controller = typeof AbortController === "function" ? new AbortController() : null;
      if (controller) activeControllers.add(controller);
      const onExternalAbort = controller && externalSignal ? () => controller.abort() : null;
      if (externalSignal && onExternalAbort) {
        if (externalSignal.aborted) {
          controller.abort();
        } else if (typeof externalSignal.addEventListener === "function") {
          externalSignal.addEventListener("abort", onExternalAbort, { once: true });
        }
      }

      try {
        const assertActive = () => {
          if (destroyed || epoch !== cacheEpoch || externalSignal?.aborted) throw new Error("Media load cancelled");
        };
        assertActive();
        const signal = controller ? controller.signal : undefined;
        const firstRes = await apiFetch(withRangeQuery(mediaSrc, 0, CHUNK_SIZE_BYTES - 1), { method: "GET", signal });
        if (!firstRes.ok) throw new Error(`Media HTTP ${firstRes.status}`);
        assertActive();

        const contentType = firstRes.headers?.get?.("content-type") || "application/octet-stream";
        const firstBytes = new Uint8Array(await firstRes.arrayBuffer());

        if (firstRes.status !== 206) {
          const rawLen = firstRes.headers?.get?.("content-length");
          const expectedLen = rawLen !== null && rawLen !== undefined ? Number(rawLen) : null;
          if (Number.isSafeInteger(expectedLen) && firstBytes.byteLength !== expectedLen) {
            throw new Error(`Incomplete media payload: ${firstBytes.byteLength} != ${expectedLen}`);
          }
          return URL.createObjectURL(new Blob([firstBytes], { type: contentType }));
        }

        const firstRange = parseContentRangeHeader(firstRes.headers?.get?.("content-range"));
        if (!firstRange || firstRange.start !== 0) throw new Error("Invalid Content-Range header on initial media slice");
        const expectedFirstLen = firstRange.end - firstRange.start + 1;
        if (firstBytes.byteLength !== expectedFirstLen) {
          throw new Error(`Truncated initial media slice: ${firstBytes.byteLength} != ${expectedFirstLen}`);
        }

        const totalSize = firstRange.total;
        const parts = [firstBytes];
        let received = firstBytes.byteLength;
        let offset = firstRange.end + 1;

        while (offset < totalSize) {
          assertActive();
          const nextEnd = Math.min(offset + CHUNK_SIZE_BYTES - 1, totalSize - 1);
          const partRes = await apiFetch(withRangeQuery(mediaSrc, offset, nextEnd), { method: "GET", signal });
          if (!partRes.ok || partRes.status !== 206) throw new Error(`Media chunk HTTP ${partRes.status}`);
          const partRange = parseContentRangeHeader(partRes.headers?.get?.("content-range"));
          if (!partRange || partRange.start !== offset || partRange.total !== totalSize) {
            throw new Error("Mismatched Content-Range on media slice");
          }
          const partBytes = new Uint8Array(await partRes.arrayBuffer());
          const expectedPartLen = partRange.end - partRange.start + 1;
          if (partBytes.byteLength !== expectedPartLen) {
            throw new Error(`Truncated media slice: ${partBytes.byteLength} != ${expectedPartLen}`);
          }
          parts.push(partBytes);
          received += partBytes.byteLength;
          offset = partRange.end + 1;
        }

        if (received !== totalSize) throw new Error(`Incomplete media stream: ${received} != ${totalSize}`);
        assertActive();
        return URL.createObjectURL(new Blob(parts, { type: contentType }));
      } finally {
        if (externalSignal && onExternalAbort && typeof externalSignal.removeEventListener === "function") {
          externalSignal.removeEventListener("abort", onExternalAbort);
        }
        if (controller) activeControllers.delete(controller);
      }
    }

    async function resolveMediaObjectUrl(mediaSrc, { kind = "image", signal = null } = {}) {
      if (!mediaSrc) return "";
      if (!isBlobMode()) return mediaSrc;
      if (destroyed) throw new Error("Media loader destroyed");

      const epoch = cacheEpoch;
      if (kind !== "image") {
        return fetchChunkedBlobUrl(mediaSrc, epoch, signal);
      }

      const existing = imageBlobCache.get(mediaSrc);
      if (existing) {
        imageBlobCache.delete(mediaSrc);
        imageBlobCache.set(mediaSrc, existing);
        return existing.objUrl || existing.promise;
      }

      const promise = fetchChunkedBlobUrl(mediaSrc, epoch)
        .then((objUrl) => {
          if (destroyed || epoch !== cacheEpoch) {
            revokeUrlSafe(objUrl);
            imageBlobCache.delete(mediaSrc);
            throw new Error("Media load cancelled");
          }
          imageBlobCache.set(mediaSrc, { objUrl, promise: null });
          evictImageCacheIfNeeded();
          return objUrl;
        })
        .catch((err) => {
          imageBlobCache.delete(mediaSrc);
          throw err;
        });

      imageBlobCache.set(mediaSrc, { objUrl: null, promise });
      evictImageCacheIfNeeded();
      return promise;
    }

    function playWithErrorSurface(mediaEl, mediaUrl, opts) {
      if (!opts.autoplay || typeof mediaEl.play !== "function") return;
      mediaEl.play().catch((err) => {
        if (err?.name === "NotAllowedError" || err?.name === "AbortError") return;
        showMediaError(mediaEl, err?.message || "Media playback failed", () => {
          if (mediaEl.dataset) delete mediaEl.dataset.vctMediaSrc;
          bindMediaSource(mediaEl, mediaUrl, opts);
        });
      });
    }

    function attachElementErrorListener(mediaEl, fullSrc, mediaUrl, opts) {
      detachPlaybackListeners(mediaEl);
      const handler = () => {
        if (mediaEl.dataset?.vctMediaSrc !== fullSrc) return;
        showMediaError(mediaEl, "Failed to load media", () => {
          if (mediaEl.dataset) {
            delete mediaEl.dataset.vctMediaSrc;
            delete mediaEl.dataset.vctBlobFallback;
          }
          bindMediaSource(mediaEl, mediaUrl, opts);
        });
      };
      mediaEl._vctErrorHandler = handler;
      if (typeof mediaEl.addEventListener === "function") {
        mediaEl.addEventListener("error", handler);
      }
    }

    function loadBlobIntoElement({
      mediaEl, fullSrc, mediaUrl, kind, opts, fetcher,
      resumeAt = 0, autoResume = Boolean(opts.autoplay),
      errorFallback = "Media fetch failed", reattachError = false
    }) {
      const bindEpoch = cacheEpoch;
      const elController = typeof AbortController === "function" ? new AbortController() : null;
      if (elController) {
        elementControllers.set(mediaEl, elController);
        activeControllers.add(elController);
      }
      const untrack = () => {
        if (elementControllers.get(mediaEl) === elController) elementControllers.delete(mediaEl);
        if (elController) activeControllers.delete(elController);
      };
      const isStale = () => (
        destroyed || bindEpoch !== cacheEpoch || elController?.signal?.aborted || mediaEl.dataset?.vctMediaSrc !== fullSrc
      );

      fetcher(bindEpoch, elController?.signal || null)
        .then((objUrl) => {
          untrack();
          if (isStale()) {
            if (kind !== "image") revokeUrlSafe(objUrl);
            return;
          }
          if (reattachError) attachElementErrorListener(mediaEl, fullSrc, mediaUrl, opts);
          if (kind !== "image") {
            releaseElementUrl(mediaEl);
            activeElementUrls.set(mediaEl, objUrl);
          }
          if (resumeAt > 0 && typeof mediaEl.addEventListener === "function") {
            mediaEl.addEventListener("loadedmetadata", () => {
              if (mediaEl.dataset?.vctMediaSrc !== fullSrc) return;
              const dur = Number.isFinite(mediaEl.duration) ? mediaEl.duration : resumeAt;
              mediaEl.currentTime = Math.max(0, Math.min(resumeAt, dur));
              if (autoResume && typeof mediaEl.play === "function") mediaEl.play().catch(() => {});
            }, { once: true });
          }
          mediaEl.src = objUrl;
          mediaEl.load?.();
          if (resumeAt <= 0 && autoResume) playWithErrorSurface(mediaEl, mediaUrl, { ...opts, autoplay: true });
        })
        .catch((err) => {
          untrack();
          if (isStale()) return;
          showMediaError(mediaEl, err?.message || errorFallback, () => {
            if (mediaEl.dataset) {
              delete mediaEl.dataset.vctMediaSrc;
              delete mediaEl.dataset.vctBlobFallback;
            }
            bindMediaSource(mediaEl, mediaUrl, opts);
          });
          if (typeof opts.onError === "function") opts.onError(err);
        });
    }

    function bindChunkedBlobFallback(mediaEl, fullSrc, mediaUrl, kind, opts) {
      const clearTimer = () => {
        if (mediaEl._vctStallTimer) {
          clearTimeout(mediaEl._vctStallTimer);
          mediaEl._vctStallTimer = null;
        }
      };

      const triggerBlobFallback = () => {
        clearTimer();
        if (destroyed || mediaEl.dataset?.vctMediaSrc !== fullSrc || mediaEl.dataset?.vctBlobFallback === "1") return;
        if (mediaEl.dataset) mediaEl.dataset.vctBlobFallback = "1";
        detachPlaybackListeners(mediaEl);
        loadBlobIntoElement({
          mediaEl,
          fullSrc,
          mediaUrl,
          kind,
          opts,
          fetcher: (epoch, signal) => fetchChunkedBlobUrl(fullSrc, epoch, signal),
          resumeAt: Number.isFinite(mediaEl.currentTime) ? mediaEl.currentTime : 0,
          autoResume: Boolean(opts.autoplay || !mediaEl.paused),
          errorFallback: "Media playback stalled",
          reattachError: true
        });
      };

      const scheduleStallCheck = () => {
        if (mediaEl.paused || mediaEl.ended || mediaEl.dataset?.vctBlobFallback === "1") return;
        clearTimer();
        mediaEl._vctStallTimer = setTimeout(() => {
          if (!mediaEl.paused && !mediaEl.ended && Number(mediaEl.readyState || 0) < 3) triggerBlobFallback();
        }, 1800);
      };

      const handlers = {
        error: triggerBlobFallback,
        stalled: scheduleStallCheck,
        waiting: scheduleStallCheck,
        playing: clearTimer,
        timeupdate: clearTimer,
        ended: () => {
          clearTimer();
          const dur = Number(mediaEl.duration);
          const cur = Number(mediaEl.currentTime || 0);
          if (Number.isFinite(dur) && dur > 1.5 && cur < dur - 0.75) triggerBlobFallback();
        },
        pause: clearTimer
      };
      mediaEl._vctPlaybackHandlers = handlers;
      if (typeof mediaEl.addEventListener === "function") {
        for (const [ev, fn] of Object.entries(handlers)) mediaEl.addEventListener(ev, fn);
      }
    }

    function bindMediaSource(mediaEl, mediaUrl, opts = {}) {
      if (!mediaEl) return;
      clearMediaError(mediaEl);

      if (!mediaUrl || typeof mediaUrl !== "string") {
        releaseMediaSource(mediaEl);
        return;
      }

      const fullSrc = buildMediaSrc(mediaUrl);
      if (mediaEl.dataset?.vctMediaSrc === fullSrc && mediaEl.getAttribute("src")) {
        playWithErrorSurface(mediaEl, mediaUrl, opts);
        return;
      }

      detachPlaybackListeners(mediaEl);
      abortElementController(mediaEl);
      if (mediaEl.dataset) {
        mediaEl.dataset.vctMediaSrc = fullSrc;
        delete mediaEl.dataset.vctBlobFallback;
      }

      const tag = String(mediaEl.tagName || "").toUpperCase();
      const kind = tag === "VIDEO" ? "video" : tag === "AUDIO" ? "audio" : "image";
      const isStreamKind = kind === "video" || kind === "audio";

      if (!isBlobMode() && !(isStreamKind && isSidecarStreamMode())) {
        if (isStreamKind) bindChunkedBlobFallback(mediaEl, fullSrc, mediaUrl, kind, opts);
        else attachElementErrorListener(mediaEl, fullSrc, mediaUrl, opts);
        releaseElementUrl(mediaEl);
        mediaEl.src = fullSrc;
        mediaEl.load?.();
        playWithErrorSurface(mediaEl, mediaUrl, opts);
        return;
      }
      attachElementErrorListener(mediaEl, fullSrc, mediaUrl, opts);
      loadBlobIntoElement({
        mediaEl,
        fullSrc,
        mediaUrl,
        kind,
        opts,
        fetcher: (epoch, signal) =>
          (isBlobMode() ? resolveMediaObjectUrl(fullSrc, { kind, signal }) : fetchChunkedBlobUrl(fullSrc, epoch, signal))
      });
    }

    function invalidateCache() {
      cacheEpoch += 1;
      for (const controller of activeControllers) {
        try { controller.abort(); } catch { /* Ignore abort errors */ }
      }
      activeControllers.clear();
      elementControllers.clear();
      for (const entry of imageBlobCache.values()) {
        if (entry?.objUrl) revokeUrlSafe(entry.objUrl);
      }
      imageBlobCache.clear();
      for (const objUrl of activeElementUrls.values()) revokeUrlSafe(objUrl);
      activeElementUrls.clear();
    }

    function destroy() {
      destroyed = true;
      invalidateCache();
    }

    return { resolveMediaObjectUrl, bindMediaSource, releaseMediaSource, releaseElementUrl, invalidateCache, destroy };
  }

  window.VctStudioMediaLoader = { createMediaLoader, CHUNK_SIZE_BYTES, MAX_IMAGE_CACHE_ENTRIES };
})();
