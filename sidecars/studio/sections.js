(function () {
  const EXPANDED_STORAGE_KEY = "vct_studio_expanded_sections";

  function createSectionManager() {
    const expandedSections = new Set();
    const toggleListeners = [];

    function loadExpandedSections() {
      expandedSections.clear();
      try {
        const raw = window.sessionStorage?.getItem?.(EXPANDED_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const id of parsed) {
            if (typeof id === "string" && id) expandedSections.add(id);
          }
        }
      } catch {
        // sessionStorage unavailable in restricted sandboxes
      }
    }

    function saveExpandedSections() {
      try {
        window.sessionStorage?.setItem?.(
          EXPANDED_STORAGE_KEY,
          JSON.stringify(Array.from(expandedSections))
        );
      } catch {
        // Ignore storage persistence errors
      }
    }

    function syncSectionElement(sectionEl) {
      if (!sectionEl) return;
      const sectionId = sectionEl.getAttribute?.("data-section-id") || sectionEl.dataset?.sectionId;
      if (!sectionId) return;
      const isExpanded = expandedSections.has(sectionId);
      sectionEl.classList?.toggle("is-collapsed", !isExpanded);
      const toggleBtn = sectionEl.querySelector?.(".section-toggle");
      if (toggleBtn) {
        toggleBtn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
      }
      const bodyEl = sectionEl.querySelector?.(".section-body");
      if (bodyEl) {
        bodyEl.classList?.toggle("hidden", !isExpanded);
      }
    }

    function syncAll() {
      if (typeof document.querySelectorAll !== "function") return;
      for (const sec of document.querySelectorAll("[data-section-id]")) {
        syncSectionElement(sec);
      }
    }

    function openSection(sectionId) {
      if (!sectionId || expandedSections.has(sectionId)) return;
      expandedSections.add(sectionId);
      saveExpandedSections();
      if (typeof document.querySelector === "function") {
        syncSectionElement(document.querySelector(`[data-section-id="${sectionId}"]`));
      }
    }

    function unbind() {
      while (toggleListeners.length > 0) {
        const { btn, onClick } = toggleListeners.pop();
        btn.removeEventListener("click", onClick);
      }
    }

    function bind() {
      unbind();
      if (typeof document.querySelectorAll !== "function") return;
      for (const sec of document.querySelectorAll("[data-section-id]")) {
        const sectionId = sec.getAttribute("data-section-id");
        const toggleBtn = sec.querySelector(".section-toggle");
        if (!sectionId || !toggleBtn) continue;
        const onClick = () => {
          if (expandedSections.has(sectionId)) {
            expandedSections.delete(sectionId);
          } else {
            expandedSections.add(sectionId);
          }
          saveExpandedSections();
          syncSectionElement(sec);
        };
        toggleBtn.addEventListener("click", onClick);
        toggleListeners.push({ btn: toggleBtn, onClick });
        syncSectionElement(sec);
      }
    }

    return {
      loadExpandedSections,
      syncAll,
      openSection,
      bind,
      unbind
    };
  }

  window.VctStudioSections = {
    createSectionManager
  };
})();
