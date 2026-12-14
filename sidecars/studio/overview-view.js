(function () {
  const HEX_COLOR_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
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

  function validateHexColor(value) {
    if (typeof value !== "string") return null;
    const trimmed = value.trim();
    return HEX_COLOR_RE.test(trimmed) ? trimmed : null;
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
    const el = deps.el || defaultEl;
    const statusPill = document.getElementById("brand-status-pill");
    const specsPill = document.getElementById("brand-specs-pill");
    const sourceLabel = document.getElementById("brand-source-label");
    const contentEl = document.getElementById("brand-content");
    if (!statusPill || !contentEl) return;

    const brand = brandSystem?.brand;
    if (!brandSystem?.configured || !brand) {
      statusPill.textContent = brandSystem?.error ? "Invalid JSON" : "Unconfigured";
      statusPill.className = `badge ${brandSystem?.error ? "badge-err" : "badge-muted"}`;
      specsPill?.classList.add("hidden");
      if (sourceLabel) sourceLabel.textContent = "";
      contentEl.replaceChildren(
        el("div", "empty-note", brandSystem?.error ? `Brand error: ${brandSystem.error}` : "Run vct_brand to initialize your design system.")
      );
      return;
    }

    statusPill.textContent = brand.name || brand.id || "Active";
    statusPill.className = "badge badge-ok";
    if (specsPill) {
      specsPill.textContent = `${brand.aspectRatio || "--"} · ${brand.resolution || "--"} @ ${brand.fps || "--"}fps`;
      specsPill.classList.remove("hidden");
    }
    if (sourceLabel) sourceLabel.textContent = brandSystem.source || "";

    const nodes = [];
    const colorEntries = Object.entries(brand.colors || {});
    if (colorEntries.length > 0) {
      const strip = el("div", "palette-strip");
      const legend = el("div", "palette-legend");
      for (const [role, rawColor] of colorEntries) {
        const hex = validateHexColor(rawColor) || "#334155";
        const barSeg = el("button", "palette-bar-seg");
        barSeg.type = "button";
        barSeg.style.backgroundColor = hex;
        barSeg.title = `${role}: ${hex} (click to copy)`;
        barSeg.addEventListener("click", () => {
          navigator.clipboard?.writeText?.(hex).catch(() => {});
          deps.setStatusText?.(`Copied ${role} ${hex}`);
        });
        strip.append(barSeg);
        const chip = el("span", "swatch-chip");
        const dot = el("span", "swatch-dot");
        dot.style.backgroundColor = hex;
        chip.append(dot, el("span", "mono-dim", `${role} ${hex}`));
        legend.append(chip);
      }
      nodes.push(strip, legend);
    }

    const specimen = el("div", "type-specimen");
    const hSample = el("div", "spec-heading-sample", `${brand.fonts?.heading || "Inter"} — Heading Specimen`);
    if (brand.fonts?.heading) hSample.style.fontFamily = `"${brand.fonts.heading}", var(--font-sans)`;
    const bSample = el("div", "spec-body-sample", `${brand.fonts?.body || "Inter"} · Clean body copy for captions and callouts.`);
    if (brand.fonts?.body) bSample.style.fontFamily = `"${brand.fonts.body}", var(--font-sans)`;
    const mSample = el("div", "spec-mono-sample", `${brand.fonts?.mono || "JetBrains Mono"} · 00:54:12 · -14.0 LUFS · 9.3/10`);
    specimen.append(hSample, bSample, mSample);
    nodes.push(specimen);

    const safe = brand.safeZones
      ? `T${brand.safeZones.top} R${brand.safeZones.right} B${brand.safeZones.bottom} L${brand.safeZones.left}`
      : "Default";
    const specs = [
      ["Engine", brand.activeEngine || deps.activeEngine || "hyperframes"],
      ["Motion", brand.motion?.enterEase ? `${brand.motion.enterEase}${brand.motion.staggerMs ? ` · ${brand.motion.staggerMs}ms` : ""}` : "GSAP"],
      ["Format", `${brand.aspectRatio || "--"} · ${brand.resolution || "--"}`],
      ["FPS", `${brand.fps || "--"} fps`],
      ["Safe Zones", safe],
      ["Captions", brand.captions?.enabled ? (brand.captions.position || "on") : "off"],
      ["Audience", brand.script?.targetAudience || "end-users"],
      ...(brand.script?.language ? [["Language", brand.script.language]] : []),
      ...(brand.maxDurationSec ? [["Max Duration", `${brand.maxDurationSec}s`]] : []),
      ["Target WPM", brand.script?.targetWpm ? `${brand.script.targetWpm} wpm` : "--"],
      ["Loudness", brand.voiceover?.targetLufs !== undefined ? `${brand.voiceover.targetLufs} LUFS` : "--"]
    ];
    const grid = el("div", "specs-grid");
    for (const [k, v] of specs) {
      const box = el("div", "spec-box");
      box.append(el("div", "spec-label", k), el("div", "spec-val", v));
      grid.append(box);
    }
    nodes.push(grid);

    const voices = Array.isArray(deps.voices) ? deps.voices : [];
    if (voices.length > 0) {
      const activeVoice = brand.voiceover?.voiceProfile || brand.voiceover?.voiceName || "";
      const voiceWrap = el("div", "stack-xs");
      voiceWrap.append(el("div", "spec-label", "Voice Library"));
      const vList = el("div", "rules-list");
      for (const v of voices) {
        const isSelected = activeVoice && activeVoice.toLowerCase() === v.id.toLowerCase();
        const row = el("div", "note-row");
        const info = el("div", "note-row-main");
        const meta = el("div", "note-row-meta");
        meta.append(
          el("span", "shot-title", v.name),
          el("span", `badge ${v.ready ? "badge-ok" : "badge-muted"}`, v.ready ? "locked ref" : "preset")
        );
        info.append(meta, el("div", "mono-dim", v.tone || v.archetype));
        const useBtn = el("button", `btn btn-xs ${isSelected ? "btn-ok-soft" : "btn-ghost"}`, isSelected ? "Active" : "Use");
        useBtn.type = "button";
        useBtn.disabled = isSelected;
        useBtn.addEventListener("click", async () => {
          if (typeof deps.apiFetch !== "function") return;
          useBtn.disabled = true;
          try {
            const res = await deps.apiFetch(deps.buildUrl("/api/voices/select"), {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ voiceId: v.id })
            });
            if (res.ok) {
              deps.setStatusText?.(`Voice set to ${v.name}`);
              deps.onRefreshRequested?.();
            }
          } finally {
            useBtn.disabled = false;
          }
        });
        row.append(info, useBtn);
        vList.append(row);
      }
      voiceWrap.append(vList);
      nodes.push(voiceWrap);
    }

    contentEl.replaceChildren(...nodes);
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
        meta.append(
          el("span", `badge ${r.scope === "global" ? "badge-accent" : "badge-ok"}`, r.scope),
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
