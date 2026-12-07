(function () {
  const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
  const GALLERY_PAGE_SIZE = 16;

  let storyboardGalleryExpanded = false;
  let qaGalleryExpanded = false;
  let storyboardCarouselItems = [];
  let qaCarouselItems = [];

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

  function syncLightboxGallery() {
    const merged = [];
    const seenSrc = new Set();
    for (const item of [...storyboardCarouselItems, ...qaCarouselItems]) {
      if (!item?.src || seenSrc.has(item.src)) continue;
      seenSrc.add(item.src);
      merged.push(item);
    }
    window.VctStudioLightbox?.setGallery(merged);
    return merged;
  }

  function buildCarouselCollector(buildMediaSrc, targetList) {
    const srcToIndex = new Map();
    return (label, mediaUrl, caption = "") => {
      const src = buildMediaSrc(mediaUrl);
      if (!src) return { src: "", mediaUrl: "", index: -1 };
      if (srcToIndex.has(src)) {
        const existingIdx = srcToIndex.get(src);
        if (caption && !targetList[existingIdx].caption) {
          targetList[existingIdx].caption = caption;
        }
        return { src, mediaUrl, index: existingIdx };
      }
      const index = targetList.length;
      targetList.push({ label, src, mediaUrl, caption });
      srcToIndex.set(src, index);
      return { src, mediaUrl, index };
    };
  }

  function renderGalleryGrid({
    container,
    thumbs,
    expanded,
    onToggleExpanded,
    el,
    bindMediaSource,
    openCarouselEntry,
    emptyText = ""
  }) {
    if (!container) return;
    if (thumbs.length === 0) {
      container.replaceChildren(...(emptyText ? [el("div", "empty-note", emptyText)] : []));
      return;
    }

    const visibleThumbs = expanded ? thumbs : thumbs.slice(0, GALLERY_PAGE_SIZE);
    const grid = el("div", "gallery-block");
    for (const item of visibleThumbs) {
      const card = el("div", "thumb-card");
      const btn = el("button", "shot-thumb-btn");
      btn.type = "button";
      btn.setAttribute("aria-label", `Preview ${item.label}`);
      const img = el("img", "thumb-img");
      if (typeof bindMediaSource === "function" && item.mediaUrl) {
        bindMediaSource(img, item.mediaUrl);
      } else {
        img.src = item.src;
      }
      img.alt = item.label;
      img.loading = "lazy";
      btn.append(img);
      btn.addEventListener("click", () => {
        const merged = syncLightboxGallery();
        const globalIdx = merged.findIndex((entry) => entry.src === item.src);
        openCarouselEntry(globalIdx >= 0 ? globalIdx : item.index, item.label, item.src);
      });
      card.append(btn, el("span", "thumb-caption", item.label));
      grid.append(card);
    }

    const nodes = [grid];
    if (thumbs.length > GALLERY_PAGE_SIZE) {
      const footer = el("div", "gallery-footer");
      footer.append(
        el("span", "meta-text", `Showing ${visibleThumbs.length} of ${thumbs.length} items`)
      );
      const toggleBtn = el(
        "button",
        "btn btn-xs",
        expanded ? "Show fewer" : `Show all (${thumbs.length})`
      );
      toggleBtn.type = "button";
      toggleBtn.addEventListener("click", onToggleExpanded);
      footer.append(toggleBtn);
      nodes.push(footer);
    }
    container.replaceChildren(...nodes);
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
        row.append(
          el("strong", null, `${m.label} (${m.core ? "core" : "optional"})`),
          el("code", "hint-cmd", m.installCommand)
        );
        return row;
      });
      hintsEl.replaceChildren(...hintRows);
    }
    hintsEl.classList.toggle("hidden", !hintsExpanded);
  }

  function renderBrandSystem(brandSystem, deps = {}) {
    const el = deps.el || defaultEl;
    const statusPill = document.getElementById("brand-status-pill");
    const specsPill = document.getElementById("brand-specs-pill");
    const sourceLabel = document.getElementById("brand-source-label");
    const contentEl = document.getElementById("brand-content");
    if (!statusPill || !sourceLabel || !contentEl) return;

    const brand = brandSystem?.brand;
    if (!brandSystem?.configured || !brand) {
      statusPill.textContent = brandSystem?.error ? "Invalid JSON" : "Unconfigured";
      statusPill.className = `pill ${brandSystem?.error ? "pill-err" : "pill-muted"}`;
      if (specsPill) {
        specsPill.textContent = "";
        specsPill.classList.add("hidden");
      }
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
      return;
    }

    statusPill.textContent = brand.name || brand.id || "Active";
    statusPill.className = "pill pill-ok";
    if (specsPill) {
      specsPill.textContent = `${brand.aspectRatio || "--"} · ${brand.resolution || "--"} @ ${brand.fps || "--"}fps`;
      specsPill.className = "pill pill-mono";
    }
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
        meta.append(
          el("span", "swatch-role", role),
          el("span", "swatch-hex", safeHex ? safeHex : `${String(rawColor)} (invalid)`)
        );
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
      [
        "Audio Target",
        brand.voiceover?.targetLufs !== undefined
          ? `${brand.voiceover.targetLufs} LUFS`
          : brand.sfx?.targetDialogueDb !== undefined
            ? `${brand.sfx.targetDialogueDb} dB`
            : "--"
      ]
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

  function renderLearnedRules(learnedRules, deps = {}) {
    const el = deps.el || defaultEl;
    const rulesPill = document.getElementById("rules-count-pill");
    const rulesList = document.getElementById("learned-rules-list");
    if (!rulesPill || !rulesList) return;

    const rules = Array.isArray(learnedRules?.items) ? learnedRules.items : [];
    rulesPill.textContent = `${rules.length} rule${rules.length === 1 ? "" : "s"}`;
    if (rules.length === 0) {
      rulesList.replaceChildren(el("div", "empty-note", "No learned editing rules recorded yet."));
      return;
    }

    const ruleNodes = rules.map((r) => {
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

  function renderBrandAndRules(brandSystem, learnedRules, deps = {}) {
    renderBrandSystem(brandSystem, deps);
    renderLearnedRules(learnedRules, deps);
  }

  function renderBeatSync(beatSync, deps = {}) {
    const el = deps.el || defaultEl;
    const summaryPill = document.getElementById("beat-sync-summary-pill");
    const beatEl = document.getElementById("beat-sync-strip");
    if (!beatEl) return;

    const beatItems = Array.isArray(beatSync?.items) ? beatSync.items : [];
    if (summaryPill) {
      if (beatItems.length === 0) {
        summaryPill.textContent = "none";
        summaryPill.className = "pill pill-muted";
      } else {
        const primary = beatItems[0];
        const bpmText = primary.bpm !== null && primary.bpm !== undefined ? `${primary.bpm} BPM` : `${beatItems.length} track(s)`;
        summaryPill.textContent = beatItems.length > 1 ? `${bpmText} (+${beatItems.length - 1})` : bpmText;
        summaryPill.className = "pill pill-accent pill-mono";
      }
    }

    if (beatItems.length === 0) {
      beatEl.replaceChildren(el("div", "empty-note", "No .vct/beat_sync/*.json analysis saved yet."));
      return;
    }
    beatEl.replaceChildren(
      ...beatItems.map((b) =>
        el(
          "span",
          "pill pill-accent pill-mono",
          `${b.inputName}: ${b.bpm ?? "--"} BPM · ${b.beatCount} beats · ${b.onsetCount} onsets`
        )
      )
    );
  }

  function renderStoryboard(storyboard, deps = {}) {
    const el = deps.el || defaultEl;
    const buildMediaSrc = deps.buildMediaSrc || ((u) => u || "");
    const bindMediaSource = deps.bindMediaSource || null;
    const openCarouselEntry = deps.openCarouselEntry || (() => {});

    const countPill = document.getElementById("storyboard-count-pill");
    const galleryEl = document.getElementById("media-gallery");
    const shotsEl = document.getElementById("storyboard-shots");
    if (!countPill || !galleryEl || !shotsEl) return;

    const shotCount = storyboard?.shotCount || 0;
    const durText = Number.isFinite(Number(storyboard?.totalDurationSec)) ? ` · ${storyboard.totalDurationSec}s` : "";
    countPill.textContent = `${shotCount} shot${shotCount === 1 ? "" : "s"}${durText}`;
    countPill.className = shotCount > 0 ? "pill pill-mono pill-ok" : "pill pill-mono";

    storyboardCarouselItems = [];
    const collectItem = buildCarouselCollector(buildMediaSrc, storyboardCarouselItems);
    const galleryThumbs = [];
    for (const [prefix, list] of [["Sheet", storyboard?.contactSheets], ["Still", storyboard?.stills]]) {
      for (const entry of list || []) {
        const label = `${prefix}: ${entry.name}`;
        const { src, mediaUrl, index } = collectItem(label, entry.mediaUrl);
        if (src) galleryThumbs.push({ label, src, mediaUrl, index });
      }
    }

    renderGalleryGrid({
      container: galleryEl,
      thumbs: galleryThumbs,
      expanded: storyboardGalleryExpanded,
      onToggleExpanded: () => {
        storyboardGalleryExpanded = !storyboardGalleryExpanded;
        renderStoryboard(storyboard, deps);
      },
      el,
      bindMediaSource,
      openCarouselEntry
    });

    const shots = Array.isArray(storyboard?.shots) ? storyboard.shots : [];
    if (shots.length === 0) {
      shotsEl.replaceChildren(
        el(
          "div",
          "empty-note",
          storyboard?.error ? `Storyboard error: ${storyboard.error}` : "No .vct/storyboard.json shots saved yet."
        )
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
          const { src, index } = collectItem(shotLabel, s.mediaUrl, shotCaption);
          const thumbBtn = el("button", "shot-thumb-btn");
          thumbBtn.type = "button";
          thumbBtn.setAttribute("aria-label", `Preview ${shotLabel}`);
          const img = el("img", "thumb-img");
          if (typeof bindMediaSource === "function") {
            bindMediaSource(img, s.mediaUrl);
          } else {
            img.src = src;
          }
          img.alt = s.title;
          thumbBtn.append(img);
          thumbBtn.addEventListener("click", () => {
            const merged = syncLightboxGallery();
            const globalIdx = merged.findIndex((entry) => entry.src === src);
            openCarouselEntry(globalIdx >= 0 ? globalIdx : index, shotLabel, src);
          });
          card.append(thumbBtn);
        }
        if (s.notes) card.append(el("div", "shot-notes", s.notes));
        return card;
      });
      shotsEl.replaceChildren(...shotNodes);
    }
    syncLightboxGallery();
  }

  function renderQa(qa, deps = {}) {
    const el = deps.el || defaultEl;
    const buildMediaSrc = deps.buildMediaSrc || ((u) => u || "");
    const bindMediaSource = deps.bindMediaSource || null;
    const openCarouselEntry = deps.openCarouselEntry || (() => {});

    const qaPill = document.getElementById("qa-status-pill");
    const framesPill = document.getElementById("qa-frames-pill");
    const qaGalleryEl = document.getElementById("qa-gallery");
    const qaEl = document.getElementById("qa-summary");
    if (!qaPill || !qaEl) return;

    qaCarouselItems = [];
    const collectItem = buildCarouselCollector(buildMediaSrc, qaCarouselItems);
    const qaThumbs = [];
    for (const entry of qa?.images || []) {
      const label = `QA: ${entry.name}`;
      const { src, mediaUrl, index } = collectItem(label, entry.mediaUrl);
      if (src) qaThumbs.push({ label, src, mediaUrl, index });
    }

    if (framesPill) {
      framesPill.textContent = `${qaThumbs.length} frame${qaThumbs.length === 1 ? "" : "s"}`;
      framesPill.classList.toggle("hidden", qaThumbs.length === 0);
    }

    if (qaGalleryEl) {
      renderGalleryGrid({
        container: qaGalleryEl,
        thumbs: qaThumbs,
        expanded: qaGalleryExpanded,
        onToggleExpanded: () => {
          qaGalleryExpanded = !qaGalleryExpanded;
          renderQa(qa, deps);
        },
        el,
        bindMediaSource,
        openCarouselEntry
      });
    }

    const latestQa = qa?.latestJob;
    const reports = Array.isArray(qa?.reports) ? qa.reports : [];
    if (!latestQa && reports.length === 0) {
      qaPill.textContent = "QA: none";
      qaPill.className = "pill pill-muted";
      qaEl.replaceChildren(
        el("div", "empty-note", qaThumbs.length > 0 ? "QA frame captures loaded above." : "No QA reports or frames recorded yet.")
      );
      syncLightboxGallery();
      return;
    }

    if (latestQa) {
      qaPill.textContent = latestQa.passed ? "QA: passed" : `QA: ${latestQa.warnings.length} warning(s)`;
      qaPill.className = `pill ${latestQa.passed ? "pill-ok" : "pill-warn"}`;
    } else {
      const allPassed = reports.every((r) => r.passed !== false);
      qaPill.textContent = allPassed ? "QA: passed" : "QA: warnings";
      qaPill.className = `pill ${allPassed ? "pill-ok" : "pill-warn"}`;
    }

    const qaNodes = [];
    if (latestQa?.audioVolume) {
      qaNodes.push(
        el(
          "div",
          "meta-text",
          `Audio loudness: mean ${latestQa.audioVolume.meanDb ?? "--"} dB · max ${latestQa.audioVolume.maxDb ?? "--"} dB`
        )
      );
    }
    for (const warn of latestQa?.warnings || []) {
      qaNodes.push(el("span", "pill pill-warn", warn));
    }
    for (const report of reports) {
      if (report.notes) {
        qaNodes.push(el("div", "meta-text", `${report.fileName || "QA"}: ${report.notes}`));
      }
    }
    qaEl.replaceChildren(...qaNodes);
    syncLightboxGallery();
  }

  function renderStoryboardAndQa(storyboard, beatSync, qa, deps = {}) {
    renderBeatSync(beatSync, deps);
    renderStoryboard(storyboard, deps);
    renderQa(qa, deps);
  }

  window.VctStudioOverview = {
    renderRuntimeHealth,
    renderBrandSystem,
    renderLearnedRules,
    renderBrandAndRules,
    renderBeatSync,
    renderStoryboard,
    renderQa,
    renderStoryboardAndQa
  };
})();
