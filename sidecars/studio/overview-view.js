(function () {
  const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

  function defaultEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function validateHexColor(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return HEX_COLOR_RE.test(trimmed) ? trimmed : null;
  }

  function renderRuntimeHealth(health, deps = {}) {
    const el = deps.el || defaultEl;
    const hintsExpanded = Boolean(deps.hintsExpanded);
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

  function renderBrandAndRules(brandSystem, learnedRules, deps = {}) {
    const el = deps.el || defaultEl;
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
        el("div", "empty-note", brandSystem?.error
          ? `Brand config error: ${brandSystem.error}`
          : "No .vct/brand-design-system.json configured yet. Run vct_brand to initialize.")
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
        ["Captions", brand.captions?.enabled ? `${brand.captions?.position || "bottom-center"}` : "SRT sidecar"],
        ["Pacing", `max ${brand.pacing?.maxShotSeconds ?? "--"}s${brand.pacing?.cutsPerMinute ? ` · ${brand.pacing.cutsPerMinute} cpm` : ""}`],
        ["Audio Target", brand.voiceover?.targetLufs !== undefined ? `${brand.voiceover.targetLufs} LUFS` : brand.sfx?.targetDialogueDb !== undefined ? `${brand.sfx.targetDialogueDb} dB` : "--"]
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

  function renderStoryboardAndQa(storyboard, beatSync, qa, deps = {}) {
    const el = deps.el || defaultEl;
    const buildMediaSrc = deps.buildMediaSrc || ((u) => u || "");
    const bindMediaSource = deps.bindMediaSource || null;
    const openCarouselEntry = deps.openCarouselEntry || (() => {});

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
      beatEl.replaceChildren(
        ...beatItems.map((b) =>
          el("span", "pill pill-accent pill-mono", `${b.inputName}: ${b.bpm ?? "--"} BPM · ${b.beatCount} beats · ${b.onsetCount} onsets`)
        )
      );
    }

    const carouselItems = [];
    const srcToIndex = new Map();
    const addCarouselItem = (label, mediaUrl, caption = "") => {
      const src = buildMediaSrc(mediaUrl);
      if (!src) return { src: "", mediaUrl: "", index: -1 };
      if (srcToIndex.has(src)) {
        const existingIdx = srcToIndex.get(src);
        if (caption && !carouselItems[existingIdx].caption) carouselItems[existingIdx].caption = caption;
        return { src, mediaUrl, index: existingIdx };
      }
      const index = carouselItems.length;
      carouselItems.push({ label, src, mediaUrl, caption });
      srcToIndex.set(src, index);
      return { src, mediaUrl, index };
    };

    const galleryThumbs = [];
    for (const [prefix, list] of [["Sheet", storyboard?.contactSheets], ["QA", qa?.images], ["Still", storyboard?.stills]]) {
      for (const entry of list || []) {
        const label = `${prefix}: ${entry.name}`;
        const { src, mediaUrl, index } = addCarouselItem(label, entry.mediaUrl);
        galleryThumbs.push({ label, src, mediaUrl, index });
      }
    }

    if (galleryThumbs.length === 0) {
      galleryEl.replaceChildren();
    } else {
      const thumbNodes = galleryThumbs.slice(0, 16).map((item) => {
        const btn = el("button", "thumb-card");
        btn.type = "button";
        const img = el("img", "thumb-img");
        if (typeof bindMediaSource === "function" && item.mediaUrl) {
          bindMediaSource(img, item.mediaUrl);
        } else {
          img.src = item.src;
        }
        img.alt = item.label;
        img.loading = "lazy";
        btn.append(img, el("span", "thumb-caption", item.label));
        btn.addEventListener("click", () => openCarouselEntry(item.index, item.label, item.src));
        return btn;
      });
      galleryEl.replaceChildren(...thumbNodes);
    }

    const shots = Array.isArray(storyboard?.shots) ? storyboard.shots : [];
    if (shots.length === 0) {
      shotsEl.replaceChildren(
        el("div", "empty-note", storyboard?.error ? `Storyboard error: ${storyboard.error}` : "No .vct/storyboard.json shots saved yet.")
      );
    } else {
      const shotNodes = shots.map((s) => {
        const card = el("div", "shot-card");
        const head = el("div", "shot-head");
        head.append(el("span", "shot-title", `#${s.index} ${s.title}`), el("span", "pill pill-mono", `${s.durationSec ?? "--"}s`));
        card.append(head, el("span", "pill pill-muted", s.kind || "scene"));
        if (s.mediaUrl) {
          const shotLabel = `Shot #${s.index}: ${s.title}`;
          const shotCaption = s.notes ? `${shotLabel} — ${s.notes}` : shotLabel;
          const { src, index } = addCarouselItem(shotLabel, s.mediaUrl, shotCaption);
          const img = el("img", "thumb-img");
          if (typeof bindMediaSource === "function") {
            bindMediaSource(img, s.mediaUrl);
          } else {
            img.src = src;
          }
          img.alt = s.title;
          img.addEventListener("click", () => openCarouselEntry(index, shotLabel, src));
          card.append(img);
        }
        if (s.notes) card.append(el("div", "shot-notes", s.notes));
        return card;
      });
      shotsEl.replaceChildren(...shotNodes);
    }

    window.VctStudioLightbox?.setGallery(carouselItems);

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
          el("div", "meta-text", `Audio loudness: mean ${latestQa.audioVolume.meanDb ?? "--"} dB · max ${latestQa.audioVolume.maxDb ?? "--"} dB`)
        );
      }
      for (const warn of latestQa.warnings || []) {
        qaNodes.push(el("span", "pill pill-warn", warn));
      }
      qaEl.replaceChildren(...qaNodes);
    }
  }

  window.VctStudioOverview = {
    renderRuntimeHealth,
    renderBrandAndRules,
    renderStoryboardAndQa
  };
})();
