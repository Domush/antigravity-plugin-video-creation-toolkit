(function () {
  const TAB_STORAGE_KEY = "vct_studio_active_tab";
  const VALID_TABS = new Set(["timeline", "review", "brand", "activity"]);
  const LEGACY_SECTION_TO_TAB = {
    script: "timeline",
    voiceover: "timeline",
    storyboard: "timeline",
    "beat-sync": "timeline",
    qa: "review",
    "media-review": "review",
    "brand-system": "brand",
    "learned-rules": "brand",
    "pipeline-jobs": "activity"
  };

  function createSectionManager() {
    let activeTab = "timeline";
    let healthOpen = false;
    let monitorCollapsed = false;
    const listeners = [];

    function on(el, event, fn) {
      if (!el) return;
      el.addEventListener(event, fn);
      listeners.push({ el, event, fn });
    }

    function loadExpandedSections() {
      try {
        const saved = window.sessionStorage?.getItem?.(TAB_STORAGE_KEY);
        if (saved && VALID_TABS.has(saved)) activeTab = saved;
      } catch {
        // Ignore storage restrictions
      }
    }

    function setActiveTab(tabId) {
      if (!VALID_TABS.has(tabId)) return;
      activeTab = tabId;
      try { window.sessionStorage?.setItem?.(TAB_STORAGE_KEY, tabId); } catch { /* ignore */ }
      syncAll();
    }

    function setHealthOpen(nextOpen) {
      healthOpen = Boolean(nextOpen);
      const drawer = document.getElementById("health-drawer");
      const btn = document.getElementById("health-btn");
      drawer?.classList.toggle("hidden", !healthOpen);
      btn?.setAttribute("aria-expanded", healthOpen ? "true" : "false");
    }

    function setMonitorCollapsed(collapsed) {
      monitorCollapsed = Boolean(collapsed);
      const panel = document.getElementById("monitor-panel");
      const body = document.getElementById("monitor-body");
      const btn = document.getElementById("monitor-collapse-btn");
      panel?.classList.toggle("is-collapsed", monitorCollapsed);
      body?.classList.toggle("hidden", monitorCollapsed);
      btn?.setAttribute("aria-expanded", monitorCollapsed ? "false" : "true");
    }

    function openSection(sectionId) {
      if (sectionId === "runtime-health") {
        setHealthOpen(true);
        return;
      }
      if (sectionId === "latest-video") {
        setMonitorCollapsed(false);
        return;
      }
      const mapped = VALID_TABS.has(sectionId) ? sectionId : LEGACY_SECTION_TO_TAB[sectionId];
      if (mapped) setActiveTab(mapped);
    }

    function syncAll() {
      for (const btn of document.querySelectorAll("[data-tab-target]")) {
        const isCurrent = btn.getAttribute("data-tab-target") === activeTab;
        btn.classList.toggle("is-active", isCurrent);
        btn.setAttribute("aria-selected", isCurrent ? "true" : "false");
      }
      for (const panel of document.querySelectorAll("[data-tab-panel]")) {
        const isCurrent = panel.getAttribute("data-tab-panel") === activeTab;
        panel.classList.toggle("hidden", !isCurrent);
      }
      setHealthOpen(healthOpen);
      setMonitorCollapsed(monitorCollapsed);
    }

    function unbind() {
      while (listeners.length > 0) {
        const { el, event, fn } = listeners.pop();
        el.removeEventListener(event, fn);
      }
    }

    function bind() {
      unbind();
      for (const btn of document.querySelectorAll("[data-tab-target]")) {
        on(btn, "click", () => setActiveTab(btn.getAttribute("data-tab-target")));
      }
      on(document.getElementById("health-btn"), "click", () => setHealthOpen(!healthOpen));
      on(document.getElementById("health-close-btn"), "click", () => setHealthOpen(false));
      on(document.getElementById("monitor-collapse-btn"), "click", () => setMonitorCollapsed(!monitorCollapsed));
      syncAll();
    }

    return {
      loadExpandedSections,
      syncAll,
      openSection,
      setActiveTab,
      setHealthOpen,
      setMonitorCollapsed,
      bind,
      unbind
    };
  }

  window.VctStudioSections = { createSectionManager };
})();
