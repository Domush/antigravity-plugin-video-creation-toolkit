(function () {
  function restoreSelectionAndFocus(prevActive, prevRanges) {
    try {
      const sel = typeof window !== "undefined" && typeof window.getSelection === "function"
        ? window.getSelection()
        : null;
      if (sel && prevRanges.length > 0 && typeof sel.removeAllRanges === "function" && typeof sel.addRange === "function") {
        sel.removeAllRanges();
        for (const range of prevRanges) sel.addRange(range);
      }
    } catch {
      // Ignore selection restoration failures when host DOM detaches nodes
    }
    if (prevActive && typeof prevActive.focus === "function") {
      try {
        prevActive.focus({ preventScroll: true });
      } catch {
        // Ignore focus restoration failures when prior element is disconnected
      }
    }
  }

  function legacyExecCommandCopy(text) {
    if (typeof document === "undefined" || typeof document.createElement !== "function" || !document.body) {
      return false;
    }
    if (typeof document.execCommand !== "function") {
      return false;
    }
    const prevActive = document.activeElement || null;
    const prevRanges = [];
    try {
      const sel = typeof window !== "undefined" && typeof window.getSelection === "function"
        ? window.getSelection()
        : null;
      if (sel && typeof sel.rangeCount === "number" && typeof sel.getRangeAt === "function") {
        for (let i = 0; i < sel.rangeCount; i += 1) {
          prevRanges.push(sel.getRangeAt(i));
        }
      }
    } catch {
      // Ignore unreadable prior selection state
    }

    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("aria-hidden", "true");
    ta.setAttribute("tabindex", "-1");
    if (ta.style) {
      ta.style.position = "fixed";
      ta.style.top = "0";
      ta.style.left = "-9999px";
      ta.style.width = "2em";
      ta.style.height = "2em";
      ta.style.padding = "0";
      ta.style.border = "0";
      ta.style.outline = "none";
      ta.style.boxShadow = "none";
      ta.style.background = "transparent";
      ta.style.fontSize = "16px";
    }
    document.body.appendChild(ta);
    let ok = false;
    try {
      if (typeof ta.focus === "function") ta.focus({ preventScroll: true });
      if (typeof ta.select === "function") ta.select();
      if (typeof ta.setSelectionRange === "function") ta.setSelectionRange(0, ta.value.length);
      ok = Boolean(document.execCommand("copy"));
    } catch {
      ok = false;
    } finally {
      if (ta.parentNode && typeof ta.parentNode.removeChild === "function") {
        ta.parentNode.removeChild(ta);
      } else if (typeof document.body.removeChild === "function") {
        try { document.body.removeChild(ta); } catch { /* node already removed */ }
      }
      restoreSelectionAndFocus(prevActive, prevRanges);
    }
    return ok;
  }

  /**
   * Copy text reliably across sandboxed webview iframes and standalone browsers.
   * Attempts synchronous execCommand("copy") first while transient user activation
   * is active, then falls back to navigator.clipboard.writeText().
   */
  async function copyText(text) {
    if (typeof text !== "string" || text.length === 0) return false;
    if (legacyExecCommandCopy(text)) return true;
    const clip = typeof navigator !== "undefined" ? navigator.clipboard : null;
    if (clip && typeof clip.writeText === "function") {
      try {
        await clip.writeText(text);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }

  /**
   * Create a standardized Studio copy button with transient feedback state.
   */
  function createCopyBtn(el, textToCopy, label = "Copy", options = {}) {
    const btn = el("button", options.className || "btn btn-ghost btn-xs", label);
    btn.type = "button";
    btn.title = options.title || `Copy: ${textToCopy}`;
    if (options.ariaLabel) btn.setAttribute("aria-label", options.ariaLabel);
    const copiedLabel = options.copiedLabel || "Copied";
    const failedLabel = options.failedLabel || "Failed";
    const resetMs = Number.isFinite(options.resetMs) ? options.resetMs : 1400;
    let resetTimer = null;

    btn.addEventListener("click", async () => {
      const ok = await copyText(textToCopy);
      if (resetTimer !== null) clearTimeout(resetTimer);
      btn.textContent = ok ? copiedLabel : failedLabel;
      btn.setAttribute("data-copy-state", ok ? "ok" : "error");
      if (typeof options.onResult === "function") options.onResult(ok, textToCopy);
      resetTimer = setTimeout(() => {
        resetTimer = null;
        if (btn.isConnected === false) return;
        btn.textContent = label;
        btn.removeAttribute("data-copy-state");
      }, resetMs);
    });
    return btn;
  }

  window.VctStudioClipboard = {
    copyText,
    createCopyBtn
  };
})();
