(function () {
  let galleryItems = [];
  let activeItems = [];
  let currentIndex = 0;
  let initialized = false;
  let keyListenerAttached = false;
  let lastFocusedEl = null;
  let bindMediaSourceFn = null;

  function getEls() {
    return {
      modal: document.getElementById("lightbox-modal"),
      titleEl: document.getElementById("lightbox-title"),
      imgEl: document.getElementById("lightbox-img"),
      captionEl: document.getElementById("lightbox-caption"),
      prevBtn: document.getElementById("lightbox-prev-btn"),
      nextBtn: document.getElementById("lightbox-next-btn"),
      closeBtn: document.getElementById("lightbox-close-btn")
    };
  }

  function isOpen() {
    const { modal } = getEls();
    return Boolean(modal && !modal.classList.contains("hidden"));
  }

  function attachKeyListener() {
    if (keyListenerAttached) return;
    document.addEventListener("keydown", handleKeyDown);
    keyListenerAttached = true;
  }

  function detachKeyListener() {
    if (!keyListenerAttached) return;
    document.removeEventListener("keydown", handleKeyDown);
    keyListenerAttached = false;
  }

  function renderCurrent() {
    const { modal, titleEl, imgEl, captionEl, prevBtn, nextBtn } = getEls();
    if (!modal || !titleEl || !imgEl || activeItems.length === 0) return;

    const total = activeItems.length;
    const normalizedIdx = ((currentIndex % total) + total) % total;
    currentIndex = normalizedIdx;
    const item = activeItems[normalizedIdx];

    const label = item.label || "Preview";
    titleEl.textContent = total > 1 ? `${normalizedIdx + 1} / ${total} — ${label}` : `1 / 1 — ${label}`;
    if (typeof bindMediaSourceFn === "function" && (item.mediaUrl || item.src)) {
      bindMediaSourceFn(imgEl, item.mediaUrl || item.src);
    } else {
      imgEl.src = item.src;
    }
    imgEl.alt = label;

    if (captionEl) {
      const captionText = typeof item.caption === "string" ? item.caption.trim() : "";
      captionEl.textContent = captionText;
      captionEl.classList.toggle("hidden", captionText.length === 0);
    }

    const disableNav = total <= 1;
    if (prevBtn) prevBtn.disabled = disableNav;
    if (nextBtn) nextBtn.disabled = disableNav;
  }

  function showAt(index) {
    if (activeItems.length === 0) return;
    const total = activeItems.length;
    currentIndex = ((index % total) + total) % total;
    renderCurrent();
  }

  function next() {
    if (activeItems.length <= 1) return;
    showAt(currentIndex + 1);
  }

  function prev() {
    if (activeItems.length <= 1) return;
    showAt(currentIndex - 1);
  }

  function handleKeyDown(e) {
    if (!isOpen()) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      prev();
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      next();
    } else if (e.key === "Tab") {
      const { prevBtn, nextBtn, closeBtn } = getEls();
      const focusables = [prevBtn, nextBtn, closeBtn].filter((btn) => btn && !btn.disabled);
      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }
      const activeIdx = focusables.indexOf(document.activeElement);
      const nextIdx = e.shiftKey
        ? (activeIdx <= 0 ? focusables.length - 1 : activeIdx - 1)
        : (activeIdx === -1 || activeIdx >= focusables.length - 1 ? 0 : activeIdx + 1);
      e.preventDefault();
      if (typeof focusables[nextIdx].focus === "function") {
        focusables[nextIdx].focus();
      }
    }
  }

  function openWithItems(items, index) {
    init();
    const { modal, closeBtn } = getEls();
    if (!modal || !Array.isArray(items) || items.length === 0) return;

    if (
      !isOpen() &&
      typeof HTMLElement !== "undefined" &&
      document.activeElement instanceof HTMLElement
    ) {
      lastFocusedEl = document.activeElement;
    }

    activeItems = items;
    currentIndex = Math.max(0, Math.min(index, items.length - 1));
    renderCurrent();
    modal.classList.remove("hidden");
    attachKeyListener();

    if (closeBtn && typeof closeBtn.focus === "function") {
      closeBtn.focus();
    }
  }

  function openAt(index) {
    if (galleryItems.length === 0) return;
    openWithItems(galleryItems, Number.isFinite(index) ? index : 0);
  }

  function open(title, src) {
    if (!src) return;
    const matchedIdx = galleryItems.findIndex((item) => item.src === src);
    if (matchedIdx >= 0) {
      openAt(matchedIdx);
      return;
    }
    openWithItems([{ label: title || "Preview", src, caption: "" }], 0);
  }

  function close() {
    const { modal, imgEl, captionEl } = getEls();
    if (modal) modal.classList.add("hidden");
    if (imgEl) {
      if (typeof bindMediaSourceFn === "function") {
        bindMediaSourceFn(imgEl, null);
      } else {
        if (imgEl.dataset) delete imgEl.dataset.vctMediaSrc;
        imgEl.removeAttribute("src");
      }
    }
    if (captionEl) {
      captionEl.textContent = "";
      captionEl.classList.add("hidden");
    }
    detachKeyListener();
    if (lastFocusedEl && lastFocusedEl.isConnected && typeof lastFocusedEl.focus === "function") {
      lastFocusedEl.focus();
    }
    lastFocusedEl = null;
  }

  function setGallery(items) {
    const previousSrc = isOpen() && activeItems[currentIndex] ? activeItems[currentIndex].src : null;
    galleryItems = Array.isArray(items)
      ? items.filter((item) => item && typeof item.src === "string" && item.src.length > 0)
      : [];

    if (isOpen() && previousSrc) {
      const nextIdx = galleryItems.findIndex((item) => item.src === previousSrc);
      if (nextIdx >= 0) {
        activeItems = galleryItems;
        currentIndex = nextIdx;
        renderCurrent();
      }
    }
  }

  function onModalClick(e) {
    if (e.target === e.currentTarget) close();
  }

  function init(deps = {}) {
    if (deps && typeof deps.bindMediaSource === "function") {
      bindMediaSourceFn = deps.bindMediaSource;
    }
    if (initialized) return;
    const { modal, prevBtn, nextBtn, closeBtn } = getEls();
    if (!modal) return;
    initialized = true;

    prevBtn?.addEventListener("click", prev);
    nextBtn?.addEventListener("click", next);
    closeBtn?.addEventListener("click", close);
    modal.addEventListener("click", onModalClick);
  }

  function destroy() {
    close();
    const { modal, prevBtn, nextBtn, closeBtn } = getEls();
    prevBtn?.removeEventListener("click", prev);
    nextBtn?.removeEventListener("click", next);
    closeBtn?.removeEventListener("click", close);
    modal?.removeEventListener("click", onModalClick);
    initialized = false;
    galleryItems = [];
    activeItems = [];
    currentIndex = 0;
  }

  window.VctStudioLightbox = {
    init,
    setGallery,
    open,
    openAt,
    close,
    next,
    prev,
    isOpen,
    destroy
  };
})();
