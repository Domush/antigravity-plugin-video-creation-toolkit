(function () {
  const GALLERY_PAGE_SIZE = 12;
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

  function syncLightboxGallery() {
    const merged = [];
    const seen = new Set();
    for (const item of [...storyboardCarouselItems, ...qaCarouselItems]) {
      if (!item?.src || seen.has(item.src)) continue;
      seen.add(item.src);
      merged.push(item);
    }
    window.VctStudioLightbox?.setGallery(merged);
    return merged;
  }

  function buildCollector(buildMediaSrc, targetList) {
    const seen = new Map();
    return (label, mediaUrl, caption = "") => {
      const src = buildMediaSrc(mediaUrl);
      if (!src) return { src: "", mediaUrl: "", index: -1 };
      if (seen.has(src)) return { src, mediaUrl, index: seen.get(src) };
      const index = targetList.length;
      targetList.push({ label, src, mediaUrl, caption });
      seen.set(src, index);
      return { src, mediaUrl, index };
    };
  }

  function renderGalleryGrid({ container, thumbs, expanded, onToggleExpanded, el, bindMediaSource, openCarouselEntry }) {
    if (!container) return;
    if (thumbs.length === 0) {
      container.replaceChildren();
      return;
    }
    const visible = expanded ? thumbs : thumbs.slice(0, GALLERY_PAGE_SIZE);
    const grid = el("div", "gallery-block");
    for (const item of visible) {
      const card = el("div", "thumb-card");
      const btn = el("button", "shot-thumb-btn");
      btn.type = "button";
      btn.setAttribute("aria-label", `Preview ${item.label}`);
      const img = el("img", "thumb-img");
      if (typeof bindMediaSource === "function" && item.mediaUrl) bindMediaSource(img, item.mediaUrl);
      else img.src = item.src;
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
      footer.append(el("span", "mono-dim", `${visible.length} / ${thumbs.length}`));
      const toggleBtn = el("button", "btn btn-ghost btn-xs", expanded ? "Show fewer" : `Show all (${thumbs.length})`);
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
    const headerDot = document.getElementById("health-dot");
    const headerLabel = document.getElementById("health-btn-label");
    if (!grid || !summaryPill || !hintsEl) return;

    const items = Array.isArray(health?.items) ? health.items : [];
    const ready = health?.readyCount ?? 0;
    const total = health?.totalCount ?? items.length;
    const allOk = total > 0 && ready === total;

    if (headerDot) headerDot.className = `dot ${allOk ? "dot-ok" : total > 0 ? "dot-warn" : "dot-muted"}`;
    if (headerLabel) headerLabel.textContent = `${ready}/${total}`;
    summaryPill.textContent = `${ready} / ${total} ready`;
    summaryPill.className = `badge ${allOk ? "badge-ok" : "badge-warn"}`;

    grid.replaceChildren(
      ...items.map((item) => {
        const pill = el("div", "runtime-pill");
        pill.title = item.ok
          ? `${item.label}: ${item.detail || "Ready"}`
          : `${item.label}: ${item.detail || "Missing"}${item.installCommand ? ` — ${item.installCommand}` : ""}`;
        const dotCls = item.severity === "ok" ? "dot-ok" : item.severity === "warn" ? "dot-warn" : "dot-muted";
        pill.append(el("span", `dot ${dotCls}`), el("span", null, item.label));
        return pill;
      })
    );

    const missing = items.filter((i) => !i.ok && i.installCommand);
    if (missing.length === 0) {
      hintsEl.replaceChildren(el("div", "empty-note", "All probed runtimes and packages are ready."));
    } else {
      hintsEl.replaceChildren(
        ...missing.map((m) => {
          const row = el("div", "hint-row");
          row.append(el("strong", null, `${m.label} (${m.core ? "core" : "optional"})`), el("code", "hint-cmd", m.installCommand));
          return row;
        })
      );
    }
    hintsEl.classList.toggle("hidden", !hintsExpanded);
  }

  function renderBrandSystem(brandSystem, deps = {}) {
    if (window.VctStudioBrand?.render) {
      window.VctStudioBrand.render(brandSystem, deps);
      return;
    }
    const el = deps.el || defaultEl;
    const statusPill = document.getElementById("brand-status-pill");
    const contentEl = document.getElementById("brand-configurator-root");
    if (!statusPill || !contentEl) return;
    const p = brandSystem?.profile;
    statusPill.textContent = p?.name || (brandSystem?.error ? "Invalid profile" : "Unconfigured");
    statusPill.className = `badge ${p ? "badge-ok" : brandSystem?.error ? "badge-err" : "badge-muted"}`;
    contentEl.replaceChildren(
      el("div", "empty-note", p ? `Active v2 profile: ${p.name}` : (brandSystem?.error ? `Profile error: ${brandSystem.error}` : "Brand configurator script not loaded."))
    );
  }

  function renderLearnedRules(learnedRules, deps = {}) {
    const el = deps.el || defaultEl;
    const pill = document.getElementById("rules-count-pill");
    const list = document.getElementById("learned-rules-list");
    if (!pill || !list) return;
    const rules = Array.isArray(learnedRules?.items) ? learnedRules.items : [];
    pill.textContent = `${rules.length} rule${rules.length === 1 ? "" : "s"}`;
    if (rules.length === 0) {
      list.replaceChildren(el("div", "empty-note", "No learned editing rules recorded yet."));
      return;
    }
    list.replaceChildren(
      ...rules.map((r) => {
        const row = el("div", "rule-row");
        const meta = el("div", "rule-meta");
        const scopeCls = r.scope === "global" ? "badge-accent" : r.scope === "series" ? "badge-series" : "badge-ok";
        const scopeLabel = r.scope === "project" ? "workspace" : r.scope === "series" ? `series: ${r.seriesId || "default"}` : r.scope;
        meta.append(
          el("span", `badge ${scopeCls}`, scopeLabel),
          el("span", "mono-dim", r.category || "general")
        );
        if (r.timestampRef) meta.append(el("span", "mono-dim", `@ ${r.timestampRef}`));
        row.append(meta, el("div", "rule-text", r.ruleText));
        return row;
      })
    );
  }

  function renderBeatSync(beatSync, deps = {}) {
    const el = deps.el || defaultEl;
    const strip = document.getElementById("beat-sync-strip");
    if (!strip) return;
    const items = Array.isArray(beatSync?.items) ? beatSync.items : [];
    strip.classList.toggle("hidden", items.length === 0);
    if (items.length === 0) { strip.replaceChildren(); return; }
    strip.replaceChildren(
      ...items.map((b) => el("span", "badge badge-accent", `${b.inputName}: ${b.bpm ?? "--"} BPM · ${b.beatCount} beats`))
    );
  }

  function renderStoryboardGallery(storyboard, deps = {}) {
    const el = deps.el || defaultEl;
    const buildMediaSrc = deps.buildMediaSrc || ((u) => u || "");
    const bindMediaSource = deps.bindMediaSource || null;
    const openCarouselEntry = deps.openCarouselEntry || (() => {});
    const block = document.getElementById("storyboard-gallery-block");
    const countPill = document.getElementById("storyboard-count-pill");
    const galleryEl = document.getElementById("media-gallery");
    if (!galleryEl) return;

    storyboardCarouselItems = [];
    const collect = buildCollector(buildMediaSrc, storyboardCarouselItems);
    const thumbs = [];
    for (const [prefix, list] of [["Sheet", storyboard?.contactSheets], ["Still", storyboard?.stills]]) {
      for (const entry of list || []) {
        const label = `${prefix}: ${entry.name}`;
        const { src, mediaUrl, index } = collect(label, entry.mediaUrl);
        if (src) thumbs.push({ label, src, mediaUrl, index });
      }
    }
    if (countPill) countPill.textContent = `${thumbs.length} asset${thumbs.length === 1 ? "" : "s"}`;
    block?.classList.toggle("hidden", thumbs.length === 0);
    renderGalleryGrid({
      container: galleryEl,
      thumbs,
      expanded: storyboardGalleryExpanded,
      onToggleExpanded: () => { storyboardGalleryExpanded = !storyboardGalleryExpanded; renderStoryboardGallery(storyboard, deps); },
      el,
      bindMediaSource,
      openCarouselEntry
    });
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
    const collect = buildCollector(buildMediaSrc, qaCarouselItems);
    const thumbs = [];
    for (const entry of qa?.images || []) {
      const label = `QA: ${entry.name}`;
      const { src, mediaUrl, index } = collect(label, entry.mediaUrl);
      if (src) thumbs.push({ label, src, mediaUrl, index });
    }
    if (framesPill) {
      framesPill.textContent = `${thumbs.length} frame${thumbs.length === 1 ? "" : "s"}`;
      framesPill.classList.toggle("hidden", thumbs.length === 0);
    }
    renderGalleryGrid({
      container: qaGalleryEl,
      thumbs,
      expanded: qaGalleryExpanded,
      onToggleExpanded: () => { qaGalleryExpanded = !qaGalleryExpanded; renderQa(qa, deps); },
      el,
      bindMediaSource,
      openCarouselEntry
    });

    const latestQa = qa?.latestJob;
    const reports = Array.isArray(qa?.reports) ? qa.reports : [];
    if (!latestQa && reports.length === 0) {
      qaPill.textContent = "QA: none";
      qaPill.className = "badge badge-muted";
      qaEl.replaceChildren(el("div", "empty-note", thumbs.length > 0 ? "QA frame captures loaded below." : "No QA reports recorded yet."));
      syncLightboxGallery();
      return;
    }

    const passed = latestQa ? latestQa.passed : reports.every((r) => r.passed !== false);
    qaPill.textContent = passed ? "QA: passed" : `QA: ${(latestQa?.warnings || []).length || 1} issue(s)`;
    qaPill.className = `badge ${passed ? "badge-ok" : "badge-warn"}`;
    const nodes = [];
    if (latestQa?.audioVolume) {
      nodes.push(el("div", "mono-dim", `Audio: mean ${latestQa.audioVolume.meanDb ?? "--"} dB · max ${latestQa.audioVolume.maxDb ?? "--"} dB`));
    }
    for (const w of latestQa?.warnings || []) nodes.push(el("span", "badge badge-warn", w));
    for (const r of reports) if (r.notes) nodes.push(el("div", "mono-dim", `${r.fileName || "QA"}: ${r.notes}`));
    qaEl.replaceChildren(...nodes);
    syncLightboxGallery();
  }

  window.VctStudioOverview = {
    renderRuntimeHealth,
    renderBrandSystem,
    renderLearnedRules,
    renderBeatSync,
    renderStoryboardGallery,
    renderQa
  };
})();
