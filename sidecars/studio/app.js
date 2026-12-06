(function () {
  const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

  let activeWorkspaceUri = null;
  let hintsExpanded = false;
  let isBusy = false;
  let pendingRefresh = false;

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

  function validateHexColor(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return HEX_COLOR_RE.test(trimmed) ? trimmed : null;
  }

  function buildUrl(basePath, extraParams = {}) {
    const baseOrigin =
      window.location.origin && window.location.origin !== "null"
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
    const pageParams = new URLSearchParams(window.location.search);
    const token = pageParams.get("token");
    if (token && !url.searchParams.has("token")) {
      url.searchParams.set("token", token);
    }
    return url.pathname + url.search;
  }

  function buildMediaSrc(mediaUrl) {
    if (!mediaUrl || typeof mediaUrl !== "string") return "";
    if (!activeWorkspaceUri) return mediaUrl;
    const sep = mediaUrl.includes("?") ? "&" : "?";
    return `${mediaUrl}${sep}workspace=${encodeURIComponent(activeWorkspaceUri)}`;
  }

  async function apiFetch(path, options = {}) {
    const pageParams = new URLSearchParams(window.location.search);
    const token = pageParams.get("token");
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
    const modal = document.getElementById("lightbox-modal");
    const titleEl = document.getElementById("lightbox-title");
    const imgEl = document.getElementById("lightbox-img");
    if (!modal || !titleEl || !imgEl) return;
    titleEl.textContent = title || "Preview";
    imgEl.src = src;
    modal.classList.remove("hidden");
  }

  function closeLightbox() {
    const modal = document.getElementById("lightbox-modal");
    const imgEl = document.getElementById("lightbox-img");
    if (modal) modal.classList.add("hidden");
    if (imgEl) imgEl.removeAttribute("src");
  }

  function renderHeader(state) {
    const verEl = document.getElementById("studio-version");
    const wsEl = document.getElementById("workspace-label");
    const engEl = document.getElementById("engine-badge");
    const statusEl = document.getElementById("status-message");

    if (verEl) verEl.textContent = `v${state.version || "--"}`;
    if (wsEl) {
      wsEl.textContent = state.workspace?.path || "--";
      wsEl.title = state.workspace?.path || "";
    }
    if (engEl) {
      engEl.textContent = `Engine: ${state.workspace?.activeEngine || "--"}`;
    }
    if (statusEl) {
      const ts = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      statusEl.textContent = `Updated ${ts}`;
    }
  }

  function renderRuntimeHealth(health) {
    const grid = document.getElementById("runtime-pills");
    const summaryPill = document.getElementById("health-summary-pill");
    const hintsEl = document.getElementById("runtime-hints");
    if (!grid || !summaryPill || !hintsEl) return;

    const items = Array.isArray(health?.items) ? health.items : [];
    summaryPill.textContent = `${health?.readyCount ?? 0} / ${health?.totalCount ?? items.length} ready`;
    summaryPill.className = `pill pill-mono ${health?.readyCount === health?.totalCount ? "pill-ok" : "pill-warn"}`;

    const pills = items.map((item) => {
      const pill = el("div", "runtime-pill");
      pill.title = item.ok
        ? `${item.label}: ${item.detail || "Ready"}`
        : `${item.label}: ${item.detail || "Missing"}${item.installCommand ? ` — ${item.installCommand}` : ""}`;
      const dotClass = item.severity === "ok" ? "dot-ok" : item.severity === "warn" ? "dot-warn" : "dot-muted";
      pill.append(el("span", `dot ${dotClass}`), el("span", null, item.label));
      return pill;
    });
    grid.replaceChildren(...pills);

    const missing = items.filter((i) => !i.ok && i.installCommand);
    if (missing.length === 0) {
      hintsEl.replaceChildren(el("div", "empty-note", "All probed runtimes and packages are ready."));
    } else {
      const hintRows = missing.map((m) => {
        const row = el("div", "hint-row");
        row.append(el("strong", null, `${m.label} (${m.core ? "core" : "optional"})`), el("code", "hint-cmd", m.installCommand));
        return row;
      });
      hintsEl.replaceChildren(...hintRows);
    }
    hintsEl.classList.toggle("hidden", !hintsExpanded);
  }

  function renderBrandAndRules(brandSystem, learnedRules) {
    const statusPill = document.getElementById("brand-status-pill");
    const sourceLabel = document.getElementById("brand-source-label");
    const contentEl = document.getElementById("brand-content");
    const rulesPill = document.getElementById("rules-count-pill");
    const rulesList = document.getElementById("learned-rules-list");
    if (!statusPill || !sourceLabel || !contentEl || !rulesPill || !rulesList) return;

    const brand = brandSystem?.brand;
    if (!brandSystem?.configured || !brand) {
      statusPill.textContent = brandSystem?.error ? "Invalid JSON" : "Unconfigured";
      statusPill.className = `pill ${brandSystem?.error ? "pill-err" : "pill-muted"}`;
      sourceLabel.textContent = "";
      contentEl.replaceChildren(
        el(
          "div",
          "empty-note",
          brandSystem?.error
            ? `Brand config error: ${brandSystem.error}`
            : "No .vct/brand-design-system.json configured yet. Run vct_brand to initialize."
        )
      );
    } else {
      statusPill.textContent = brand.name || brand.id || "Active";
      statusPill.className = "pill pill-ok";
      sourceLabel.textContent = brandSystem.source || "";

      const nodes = [];
      const colorEntries = Object.entries(brand.colors || {});
      if (colorEntries.length > 0) {
        const swatchGrid = el("div", "swatches-grid");
        for (const [role, rawColor] of colorEntries) {
          const safeHex = validateHexColor(rawColor);
          const chip = el("div", "swatch-chip");
          const dot = el("span", "swatch-dot");
          dot.style.backgroundColor = safeHex || "#334155";
          const meta = el("div", "swatch-meta");
          meta.append(el("span", "swatch-role", role), el("span", "swatch-hex", safeHex ? safeHex : `${String(rawColor)} (invalid)`));
          chip.append(dot, meta);
          swatchGrid.append(chip);
        }
        nodes.push(swatchGrid);
      }

      const specs = [
        ["Aspect / Res", `${brand.aspectRatio || "--"} · ${brand.resolution || "--"}`],
        ["Frame Rate", `${brand.fps || "--"} fps`],
        ["Heading Font", brand.fonts?.heading || "--"],
        ["Body Font", brand.fonts?.body || "--"],
        ["Captions", `${brand.captions?.style || "--"} (${brand.captions?.placement || "bottom"})`],
        ["Pacing", `max ${brand.pacing?.maxShotSeconds ?? "--"}s · ${brand.pacing?.cutsPerMinute ?? "--"} cpm`],
        ["Dialogue dB", brand.sfx?.targetDialogueDb !== undefined ? `${brand.sfx.targetDialogueDb} dB` : "--"]
      ];
      const specsGrid = el("div", "specs-grid");
      for (const [label, value] of specs) {
        const box = el("div", "spec-box");
        box.append(el("div", "spec-label", label), el("div", "spec-val", value));
        specsGrid.append(box);
      }
      nodes.push(specsGrid);
      contentEl.replaceChildren(...nodes);
    }

    const rules = Array.isArray(learnedRules?.items) ? learnedRules.items : [];
    rulesPill.textContent = `${rules.length}`;
    if (rules.length === 0) {
      rulesList.replaceChildren(el("div", "empty-note", "No learned editing rules recorded yet."));
    } else {
      const ruleNodes = rules.slice(0, 20).map((r) => {
        const row = el("div", "rule-row");
        const meta = el("div", "rule-meta");
        meta.append(
          el("span", `pill ${r.scope === "global" ? "pill-accent" : "pill-ok"}`, r.scope),
          el("span", "pill pill-mono", r.category || "general")
        );
        if (r.timestampRef) meta.append(el("span", "pill pill-mono", r.timestampRef));
        if (r.createdAt) meta.append(el("span", "meta-text", String(r.createdAt).slice(0, 10)));
        row.append(meta, el("div", "rule-text", r.ruleText));
        return row;
      });
      rulesList.replaceChildren(...ruleNodes);
    }
  }

  function renderStoryboardAndQa(storyboard, beatSync, qa) {
    const countPill = document.getElementById("storyboard-count-pill");
    const qaPill = document.getElementById("qa-status-pill");
    const beatEl = document.getElementById("beat-sync-strip");
    const galleryEl = document.getElementById("media-gallery");
    const shotsEl = document.getElementById("storyboard-shots");
    const qaEl = document.getElementById("qa-summary");
    if (!countPill || !qaPill || !beatEl || !galleryEl || !shotsEl || !qaEl) return;

    const shotCount = storyboard?.shotCount || 0;
    countPill.textContent = `${shotCount} shot${shotCount === 1 ? "" : "s"}`;

    const beatItems = Array.isArray(beatSync?.items) ? beatSync.items : [];
    if (beatItems.length === 0) {
      beatEl.replaceChildren(el("span", "pill pill-muted", "Beat Sync: none"));
    } else {
      const badges = beatItems.map((b) =>
        el(
          "span",
          "pill pill-accent pill-mono",
          `${b.inputName}: ${b.bpm ?? "--"} BPM · ${b.beatCount} beats · ${b.onsetCount} onsets`
        )
      );
      beatEl.replaceChildren(...badges);
    }

    const galleryThumbs = [];
    for (const sheet of storyboard?.contactSheets || []) {
      galleryThumbs.push({ label: `Sheet: ${sheet.name}`, src: buildMediaSrc(sheet.mediaUrl) });
    }
    for (const qaImg of qa?.images || []) {
      galleryThumbs.push({ label: `QA: ${qaImg.name}`, src: buildMediaSrc(qaImg.mediaUrl) });
    }
    for (const still of storyboard?.stills || []) {
      galleryThumbs.push({ label: `Still: ${still.name}`, src: buildMediaSrc(still.mediaUrl) });
    }

    if (galleryThumbs.length === 0) {
      galleryEl.replaceChildren();
    } else {
      const thumbNodes = galleryThumbs.slice(0, 16).map((item) => {
        const btn = el("button", "thumb-card");
        btn.type = "button";
        const img = el("img", "thumb-img");
        img.src = item.src;
        img.alt = item.label;
        img.loading = "lazy";
        btn.append(img, el("span", "thumb-caption", item.label));
        btn.addEventListener("click", () => openLightbox(item.label, item.src));
        return btn;
      });
      galleryEl.replaceChildren(...thumbNodes);
    }

    const shots = Array.isArray(storyboard?.shots) ? storyboard.shots : [];
    if (shots.length === 0) {
      shotsEl.replaceChildren(
        el(
          "div",
          "empty-note",
          storyboard?.error
            ? `Storyboard error: ${storyboard.error}`
            : "No .vct/storyboard.json shots saved yet."
        )
      );
    } else {
      const shotNodes = shots.map((s) => {
        const card = el("div", "shot-card");
        const head = el("div", "shot-head");
        head.append(
          el("span", "shot-title", `#${s.index} ${s.title}`),
          el("span", "pill pill-mono", `${s.durationSec ?? "--"}s`)
        );
        card.append(head, el("span", "pill pill-muted", s.kind || "scene"));
        if (s.mediaUrl) {
          const img = el("img", "thumb-img");
          const src = buildMediaSrc(s.mediaUrl);
          img.src = src;
          img.alt = s.title;
          img.addEventListener("click", () => openLightbox(`Shot #${s.index}: ${s.title}`, src));
          card.append(img);
        }
        if (s.notes) card.append(el("div", "shot-notes", s.notes));
        return card;
      });
      shotsEl.replaceChildren(...shotNodes);
    }

    const latestQa = qa?.latestJob;
    if (!latestQa) {
      qaPill.textContent = "QA: none";
      qaPill.className = "pill pill-muted";
      qaEl.replaceChildren();
    } else {
      qaPill.textContent = latestQa.passed ? "QA: passed" : `QA: ${latestQa.warnings.length} warning(s)`;
      qaPill.className = `pill ${latestQa.passed ? "pill-ok" : "pill-warn"}`;
      const qaNodes = [];
      if (latestQa.audioVolume) {
        qaNodes.push(
          el(
            "div",
            "meta-text",
            `Audio loudness: mean ${latestQa.audioVolume.meanDb ?? "--"} dB · max ${latestQa.audioVolume.maxDb ?? "--"} dB`
          )
        );
      }
      for (const warn of latestQa.warnings || []) {
        qaNodes.push(el("span", "pill pill-warn", warn));
      }
      qaEl.replaceChildren(...qaNodes);
    }
  }

  function renderJobs(jobs) {
    const countPill = document.getElementById("jobs-count-pill");
    const smokePill = document.getElementById("jobs-smoke-pill");
    const container = document.getElementById("jobs-container");
    if (!countPill || !smokePill || !container) return;

    const items = Array.isArray(jobs?.items) ? jobs.items : [];
    countPill.textContent = `${jobs?.total ?? items.length} job${items.length === 1 ? "" : "s"}`;
    smokePill.textContent = `Renders: ${jobs?.rendersCount ?? 0} (${jobs?.smokeCount ?? 0} smoke)`;

    if (items.length === 0) {
      container.replaceChildren(el("div", "empty-note", "No recorded pipeline jobs yet."));
      return;
    }

    const table = el("table", "jobs-table");
    const thead = el("thead");
    const headRow = el("tr");
    for (const h of ["Tool", "Engine", "Status", "Mode", "Duration", "Output"]) {
      headRow.append(el("th", null, h));
    }
    thead.append(headRow);

    const tbody = el("tbody");
    for (const job of items) {
      const tr = el("tr");
      tr.append(el("td", "pill-mono", job.tool));
      tr.append(el("td", null, job.engine || "--"));

      const statusTd = el("td");
      const statusClass = job.status === "ok" ? "pill-ok" : job.status === "warn" ? "pill-warn" : "pill-err";
      statusTd.append(el("span", `pill ${statusClass}`, job.status));
      tr.append(statusTd);

      const modeTd = el("td");
      if (job.modeBadge) {
        const modeClass = job.isSmokeTest ? "pill-warn" : "pill-accent";
        modeTd.append(el("span", `pill ${modeClass}`, job.modeBadge));
      } else {
        modeTd.textContent = "--";
      }
      tr.append(modeTd);

      tr.append(el("td", "pill-mono", formatDuration(job.durationMs)));

      const outTd = el("td", "path-cell", job.outputPath || job.errorMessage || "--");
      outTd.title = job.outputPath || job.errorMessage || "";
      tr.append(outTd);
      tbody.append(tr);
    }

    table.append(thead, tbody);
    container.replaceChildren(table);
  }

  function setBusy(busy) {
    isBusy = busy;
    const refreshBtn = document.getElementById("refresh-btn");
    const doctorBtn = document.getElementById("doctor-btn");
    if (refreshBtn) refreshBtn.disabled = busy;
    if (doctorBtn) doctorBtn.disabled = busy;
  }

  async function refreshState(forceDoctor = false, { queueIfBusy = false } = {}) {
    if (isBusy) {
      if (queueIfBusy) pendingRefresh = true;
      return;
    }
    setBusy(true);
    try {
      const res = await apiFetch(buildUrl("/api/state", forceDoctor ? { refresh: "1" } : {}), { method: "GET" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const state = await res.json();
      renderHeader(state);
      renderRuntimeHealth(state.runtimeHealth);
      renderBrandAndRules(state.brandSystem, state.learnedRules);
      renderStoryboardAndQa(state.storyboard, state.beatSync, state.qa);
      renderJobs(state.jobs);
    } catch (err) {
      const statusEl = document.getElementById("status-message");
      if (statusEl) statusEl.textContent = `Sync error: ${err.message}`;
    } finally {
      setBusy(false);
      if (pendingRefresh) {
        pendingRefresh = false;
        refreshState(false);
      }
    }
  }

  async function runDoctorRefresh() {
    if (isBusy) return;
    setBusy(true);
    const statusEl = document.getElementById("status-message");
    if (statusEl) statusEl.textContent = "Probing local runtimes...";
    try {
      const res = await apiFetch(buildUrl("/api/doctor/refresh"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(activeWorkspaceUri ? { workspace: activeWorkspaceUri } : {})
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (data.runtimeHealth) {
        renderRuntimeHealth(data.runtimeHealth);
      }
      if (statusEl) statusEl.textContent = "Doctor probe complete";
    } catch (err) {
      if (statusEl) statusEl.textContent = `Doctor failed: ${err.message}`;
    } finally {
      setBusy(false);
      if (pendingRefresh) {
        pendingRefresh = false;
        refreshState(false);
      }
    }
  }

  function init() {
    document.getElementById("refresh-btn")?.addEventListener("click", () => refreshState(false));
    document.getElementById("doctor-btn")?.addEventListener("click", runDoctorRefresh);
    document.getElementById("toggle-hints-btn")?.addEventListener("click", () => {
      hintsExpanded = !hintsExpanded;
      document.getElementById("runtime-hints")?.classList.toggle("hidden", !hintsExpanded);
    });
    document.getElementById("lightbox-close-btn")?.addEventListener("click", closeLightbox);
    document.getElementById("lightbox-modal")?.addEventListener("click", (e) => {
      if (e.target === e.currentTarget) closeLightbox();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeLightbox();
    });

    if (window.sidecar && typeof window.sidecar.onWorkspaceChange === "function") {
      window.sidecar.onWorkspaceChange((uris) => {
        const nextUri = Array.isArray(uris) && uris.length > 0 ? uris[0] : null;
        if (nextUri !== activeWorkspaceUri) {
          activeWorkspaceUri = nextUri;
          refreshState(false, { queueIfBusy: true });
        }
      });
    }

    refreshState(false);
    setInterval(() => refreshState(false), 5000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
