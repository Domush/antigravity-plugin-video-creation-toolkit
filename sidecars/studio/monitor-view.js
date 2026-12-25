(function () {
  const SAFE_MODES = ["off", "shorts", "reels", "16:9"];
  const SPEED_STEPS = [1, 1.5, 0.5];
  let safeZoneMode = "off";
  let speedIdx = 0;
  let renderedMediaKey = null;
  let activeVideoEl = null;
  let activeFps = 30;
  let controlsBound = false;
  let pinnedNotes = [];
  let ctxDeps = null;
  let ctxCallbacks = null;

  function formatTimecode(sec, fps = 30) {
    const clean = Math.max(0, Number(sec) || 0);
    const totalFrames = Math.floor(clean * fps);
    const frames = totalFrames % Math.round(fps);
    const totalSec = Math.floor(clean);
    return `${String(Math.floor(totalSec / 60)).padStart(2, "0")}:${String(totalSec % 60).padStart(2, "0")}:${String(frames).padStart(2, "0")}`;
  }

  function formatShortTs(sec) {
    const clean = Math.max(0, Number(sec) || 0);
    return `${Math.floor(clean / 60)}:${String(Math.floor(clean % 60)).padStart(2, "0")}`;
  }

  function formatJobSpecs(job) {
    const parts = [];
    if (job?.resolution) parts.push(String(job.resolution));
    const fps = Number(job?.fps);
    if (Number.isFinite(fps) && fps > 0) parts.push(`${fps}fps`);
    const sec = job?.isSmokeTest ? Number(job.previewSeconds) : Number(job?.durationSec);
    if (Number.isFinite(sec) && sec > 0) parts.push(`${sec.toFixed(1)}s`);
    return parts.join(" · ");
  }

  async function copyText(text) {
    if (!text) return false;
    if (navigator.clipboard?.writeText) {
      try { await navigator.clipboard.writeText(text); return true; } catch { /* fallback */ }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.className = "sr-only-copy-ta";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; } finally { document.body.removeChild(ta); }
    return ok;
  }

  function renderSafeZoneSvg() {
    const svg = document.getElementById("monitor-safe-overlay");
    const btn = document.getElementById("monitor-safe-btn");
    if (!svg) return;
    const labels = { off: "Safe: Off", shorts: "Safe: Shorts", reels: "Safe: Reels", "16:9": "Safe: 16:9" };
    if (btn) {
      btn.textContent = labels[safeZoneMode] || "Safe: Off";
      btn.classList.toggle("is-active", safeZoneMode !== "off");
    }
    if (safeZoneMode === "off") { svg.classList.add("hidden"); svg.replaceChildren(); return; }
    const NS = "http://www.w3.org/2000/svg";
    const mk = (tag, attrs) => {
      const n = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
      return n;
    };
    svg.classList.remove("hidden");
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
    if (safeZoneMode === "16:9") {
      svg.setAttribute("viewBox", "0 0 1920 1080");
      svg.replaceChildren(
        mk("rect", { x: 96, y: 54, width: 1728, height: 972, fill: "none", stroke: "#38bdf8", "stroke-width": 4, "stroke-dasharray": "14 10", opacity: 0.75 }),
        mk("rect", { x: 192, y: 108, width: 1536, height: 864, fill: "none", stroke: "#34d399", "stroke-width": 3, "stroke-dasharray": "8 8", opacity: 0.75 })
      );
      return;
    }
    const bottom = safeZoneMode === "reels" ? 480 : 520;
    const right = safeZoneMode === "reels" ? 130 : 140;
    const top = 180;
    const left = 60;
    svg.setAttribute("viewBox", "0 0 1080 1920");
    svg.replaceChildren(
      mk("rect", { x: 0, y: 0, width: 1080, height: top, fill: "rgba(248,113,113,0.28)" }),
      mk("rect", { x: 0, y: 1920 - bottom, width: 1080, height: bottom, fill: "rgba(248,113,113,0.32)" }),
      mk("rect", { x: 1080 - right, y: top, width: right, height: 1920 - top - bottom, fill: "rgba(248,113,113,0.24)" }),
      mk("rect", { x: 0, y: top, width: left, height: 1920 - top - bottom, fill: "rgba(248,113,113,0.18)" }),
      mk("rect", { x: left, y: top, width: 1080 - left - right, height: 1920 - top - bottom, fill: "none", stroke: "#38bdf8", "stroke-width": 4, "stroke-dasharray": "14 10" })
    );
  }

  function updateTimecodeReadout() {
    const tcEl = document.getElementById("monitor-tc");
    if (tcEl) tcEl.textContent = formatTimecode(activeVideoEl ? activeVideoEl.currentTime : 0, activeFps);
  }

  function stepFrame(deltaFrames) {
    if (!activeVideoEl) return;
    try { activeVideoEl.pause(); } catch { /* ignore */ }
    const dur = Number.isFinite(activeVideoEl.duration) ? activeVideoEl.duration : Infinity;
    activeVideoEl.currentTime = Math.max(0, Math.min(dur, activeVideoEl.currentTime + deltaFrames / activeFps));
    updateTimecodeReadout();
  }

  function seekTo(seconds) {
    if (!activeVideoEl) return;
    const targetSec = Math.max(0, Number(seconds) || 0);
    const applySeek = () => {
      if (!activeVideoEl) return;
      const dur = Number.isFinite(activeVideoEl.duration) ? activeVideoEl.duration : targetSec;
      activeVideoEl.currentTime = Math.min(targetSec, dur);
      updateTimecodeReadout();
    };
    if (Number(activeVideoEl.readyState || 0) >= 1) applySeek();
    else activeVideoEl.addEventListener("loadedmetadata", applySeek, { once: true });
    ctxDeps?.onSelectVideo?.();
  }

  function openNoteComposer() {
    const bar = document.getElementById("monitor-note-bar");
    const tcChip = document.getElementById("monitor-note-tc");
    const input = document.getElementById("monitor-note-input");
    if (!bar || !input) return;
    if (activeVideoEl) { try { activeVideoEl.pause(); } catch { /* ignore */ } }
    const sec = activeVideoEl ? activeVideoEl.currentTime : 0;
    bar.dataset.timeSec = String(Math.round(sec * 100) / 100);
    if (tcChip) tcChip.textContent = formatShortTs(sec);
    bar.classList.remove("hidden");
    input.focus();
  }

  function renderNotesList() {
    const listEl = document.getElementById("review-notes-list");
    const countEl = document.getElementById("review-notes-count");
    const copyBtn = document.getElementById("review-notes-copy-btn");
    if (!listEl) return;
    if (countEl) countEl.textContent = String(pinnedNotes.length);
    copyBtn?.classList.toggle("hidden", pinnedNotes.length === 0);
    const el = ctxDeps?.el || ((tag, cls, txt) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (txt !== undefined) n.textContent = String(txt);
      return n;
    });
    if (pinnedNotes.length === 0) {
      listEl.replaceChildren(el("div", "empty-note", "Click '+ Note' in the Monitor toolbar to pin timestamped revision feedback."));
      return;
    }
    const rows = pinnedNotes.map((note) => {
      const row = el("div", "note-row");
      const main = el("div", "note-row-main");
      const meta = el("div", "note-row-meta");
      const tcBtn = el("button", "scene-tc-btn", note.timecode);
      tcBtn.type = "button";
      tcBtn.title = "Seek monitor to this timestamp";
      tcBtn.addEventListener("click", () => seekTo(note.timeSec));
      meta.append(tcBtn, el("span", "badge badge-accent", note.category));
      main.append(meta, el("div", "note-row-text", note.text));
      const actions = el("div", "job-actions");
      const lib = ctxDeps?.library || null;
      const targetSeriesId = lib?.targetSeriesId || lib?.activeSeriesId || null;
      const targetVideoId = lib?.targetVideoId || lib?.activeVideoId || null;
      if (!note.promoted) {
        const group = el("div", "note-promote-group");
        const scopeSel = el("select", "note-scope-select");
        scopeSel.setAttribute("aria-label", "Promote rule scope");
        for (const [val, lbl] of [["global", "Global"], ["project", "Workspace"], ["series", "This Series"]]) {
          const opt = el("option", null, lbl);
          opt.value = val;
          if (val === (targetSeriesId ? "series" : "project")) opt.selected = true;
          scopeSel.append(opt);
        }
        const promoteBtn = el("button", "btn btn-ghost btn-xs", "→ Rule");
        promoteBtn.type = "button";
        promoteBtn.title = "Promote note to Learned Editing Rule";
        promoteBtn.addEventListener("click", async () => {
          promoteBtn.disabled = true;
          scopeSel.disabled = true;
          try {
            const res = await ctxDeps?.apiFetch?.(ctxDeps.buildUrl("/api/notes/promote"), {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                id: note.id,
                scope: scopeSel.value,
                ...(targetSeriesId ? { seriesId: targetSeriesId } : {}),
                ...(targetVideoId ? { videoId: targetVideoId } : {})
              })
            });
            if (res?.ok) {
              ctxDeps?.setStatusText?.(`Promoted note (${scopeSel.value}) to Learned Rules`);
              ctxDeps?.onRefreshRequested?.();
            } else {
              let msg = res ? `HTTP ${res.status}` : "Unavailable";
              try { msg = (await res?.json?.())?.error || msg; } catch { /* ignore */ }
              ctxDeps?.setStatusText?.(`Promote failed: ${msg}`);
            }
          } catch (err) {
            ctxDeps?.setStatusText?.(`Promote failed: ${err?.message || "error"}`);
          } finally {
            promoteBtn.disabled = false;
            scopeSel.disabled = false;
          }
        });
        group.append(scopeSel, promoteBtn);
        actions.append(group);
      } else {
        const pScope = note.promotedScope || "project";
        const badgeCls = pScope === "global" ? "badge-accent" : pScope === "series" ? "badge-series" : "badge-ok";
        const badgeText = pScope === "series"
          ? `rule · series: ${note.promotedSeriesId || targetSeriesId || "default"}`
          : pScope === "global" ? "rule · global" : "rule · workspace";
        actions.append(el("span", `badge ${badgeCls}`, badgeText));
      }
      const delBtn = el("button", "btn btn-ghost btn-xs", "×");
      delBtn.type = "button";
      delBtn.title = "Remove note";
      delBtn.addEventListener("click", async () => {
        try {
          const res = await ctxDeps?.apiFetch?.(ctxDeps.buildUrl("/api/notes/delete"), {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: note.id,
              ...(targetSeriesId ? { seriesId: targetSeriesId } : {}),
              ...(targetVideoId ? { videoId: targetVideoId } : {})
            })
          });
          if (res && !res.ok) throw new Error(`HTTP ${res.status}`);
          pinnedNotes = pinnedNotes.filter((n) => n.id !== note.id);
          renderNotesList();
          ctxDeps?.onNotesChange?.(pinnedNotes.length);
        } catch (err) {
          ctxDeps?.setStatusText?.(`Delete note failed: ${err?.message || "error"}`);
        }
      });
      actions.append(delBtn);
      row.append(main, actions);
      return row;
    });
    listEl.replaceChildren(...rows);
  }

  function bindMonitorControls() {
    if (controlsBound) return;
    controlsBound = true;
    document.getElementById("monitor-step-back")?.addEventListener("click", () => stepFrame(-1));
    document.getElementById("monitor-step-fwd")?.addEventListener("click", () => stepFrame(1));
    document.getElementById("monitor-speed-btn")?.addEventListener("click", (e) => {
      speedIdx = (speedIdx + 1) % SPEED_STEPS.length;
      const rate = SPEED_STEPS[speedIdx];
      if (activeVideoEl) activeVideoEl.playbackRate = rate;
      e.currentTarget.textContent = `${rate}x`;
    });
    document.getElementById("monitor-safe-btn")?.addEventListener("click", () => {
      safeZoneMode = SAFE_MODES[(SAFE_MODES.indexOf(safeZoneMode) + 1) % SAFE_MODES.length];
      renderSafeZoneSvg();
    });
    document.getElementById("monitor-ab-btn")?.addEventListener("click", () => {
      const resumeTime = activeVideoEl ? activeVideoEl.currentTime : 0;
      const wasPlaying = Boolean(activeVideoEl && !activeVideoEl.paused);
      ctxCallbacks?.onToggleCompare?.({ resumeTime, wasPlaying });
    });
    document.getElementById("monitor-note-btn")?.addEventListener("click", openNoteComposer);
    document.getElementById("monitor-note-cancel")?.addEventListener("click", () => {
      document.getElementById("monitor-note-bar")?.classList.add("hidden");
    });
    document.getElementById("monitor-note-bar")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const bar = document.getElementById("monitor-note-bar");
      const input = document.getElementById("monitor-note-input");
      const cat = document.getElementById("monitor-note-cat");
      const text = input?.value?.trim();
      if (!text) return;
      const timeSec = Number(bar?.dataset?.timeSec || 0);
      const lib = ctxDeps?.library || null;
      const targetSeriesId = lib?.targetSeriesId || lib?.activeSeriesId || null;
      const targetVideoId = lib?.targetVideoId || lib?.activeVideoId || null;
      const payload = {
        timeSec, timecode: formatShortTs(timeSec), category: cat?.value || "layout", text,
        ...(targetSeriesId ? { seriesId: targetSeriesId } : {}),
        ...(targetVideoId ? { videoId: targetVideoId } : {})
      };
      const submitBtn = bar?.querySelector?.('button[type="submit"]') || null;
      if (submitBtn) submitBtn.disabled = true;
      try {
        const res = await ctxDeps?.apiFetch?.(ctxDeps.buildUrl("/api/notes"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        if (!res) throw new Error("Notes API unavailable");
        let data = null;
        try { data = await res.json(); } catch { data = null; }
        if (!res.ok) {
          const detail = data?.error || "";
          throw new Error(detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`);
        }
        if (Array.isArray(data?.items)) pinnedNotes = data.items;
        else if (data?.note) pinnedNotes = [...pinnedNotes, data.note];
        input.value = "";
        bar.classList.add("hidden");
        renderNotesList();
        ctxDeps?.onNotesChange?.(pinnedNotes.length);
        ctxDeps?.setStatusText?.(`Saved note at ${formatShortTs(timeSec)}`);
      } catch (err) {
        ctxDeps?.setStatusText?.(`Save note failed: ${err?.message || "error"}`);
      } finally {
        if (submitBtn) submitBtn.disabled = false;
      }
    });
    document.getElementById("review-notes-copy-btn")?.addEventListener("click", async (e) => {
      const prompt = pinnedNotes.map((n) => `- at ${n.timecode} [${n.category}]: ${n.text}`).join("\n");
      const ok = await copyText(`Apply these timestamped revisions:\n${prompt}`);
      const btn = e.currentTarget;
      btn.textContent = ok ? "Copied Prompt" : "Copy Failed";
      setTimeout(() => { btn.textContent = "Copy Patch Prompt"; }, 1500);
    });
    document.addEventListener("keydown", (e) => {
      if (!activeVideoEl) return;
      const tag = String(document.activeElement?.tagName || "").toUpperCase();
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (e.key === ",") { e.preventDefault(); stepFrame(-1); }
      else if (e.key === ".") { e.preventDefault(); stepFrame(1); }
    });
  }

  function disposeActiveVideo() {
    if (!activeVideoEl) return;
    try { activeVideoEl.pause(); } catch { /* ignore */ }
    if (typeof ctxDeps?.releaseMediaSource === "function") ctxDeps.releaseMediaSource(activeVideoEl);
    else { activeVideoEl.removeAttribute("src"); activeVideoEl.load?.(); }
    activeVideoEl = null;
  }

  function resetMonitor() {
    renderedMediaKey = null;
    pinnedNotes = [];
    disposeActiveVideo();
    document.getElementById("monitor-media-host")?.classList.add("hidden");
    document.getElementById("monitor-toolbar")?.classList.add("hidden");
    document.getElementById("monitor-path-bar")?.classList.add("hidden");
    document.getElementById("monitor-placeholder")?.classList.remove("hidden");
    renderNotesList();
  }

  function renderMonitorView({ activeJob, prevJob, compareMode, storyboardFallback, deps, callbacks, autoplay = false, resumeTime = null }) {
    ctxDeps = deps;
    ctxCallbacks = callbacks;
    bindMonitorControls();
    const { el, buildMediaSrc, bindMediaSource, createOpenBtn, createCopyBtn } = deps;
    const placeholder = document.getElementById("monitor-placeholder");
    const mediaHost = document.getElementById("monitor-media-host");
    const frameWrap = document.getElementById("monitor-frame-wrap");
    const safeSvg = document.getElementById("monitor-safe-overlay");
    const toolbar = document.getElementById("monitor-toolbar");
    const pathBar = document.getElementById("monitor-path-bar");
    const modeBadge = document.getElementById("monitor-mode-badge");
    const specsEl = document.getElementById("monitor-specs");
    const actionsEl = document.getElementById("monitor-actions");
    const abBtn = document.getElementById("monitor-ab-btn");
    const pathSpan = document.getElementById("latest-video-path");
    const engMeta = document.getElementById("monitor-engine-meta");
    if (!frameWrap || !mediaHost || !placeholder) return null;

    if (abBtn) {
      abBtn.classList.toggle("hidden", !prevJob);
      abBtn.classList.toggle("is-active", compareMode && Boolean(prevJob));
      abBtn.textContent = compareMode && prevJob ? "Viewing B (Prev)" : "A/B Compare";
    }

    if (!activeJob) {
      disposeActiveVideo();
      renderedMediaKey = null;
      toolbar?.classList.add("hidden");
      pathBar?.classList.add("hidden");
      modeBadge?.classList.add("hidden");
      if (specsEl) specsEl.textContent = "";
      actionsEl?.replaceChildren();
      if (storyboardFallback?.mediaUrl) {
        placeholder.classList.add("hidden");
        mediaHost.classList.remove("hidden");
        const img = document.createElement("img");
        img.className = "featured-video-player";
        img.alt = storyboardFallback.name || "Storyboard preview";
        if (typeof bindMediaSource === "function") bindMediaSource(img, storyboardFallback.mediaUrl);
        else img.src = buildMediaSrc(storyboardFallback.mediaUrl);
        frameWrap.replaceChildren(img, safeSvg);
        if (modeBadge) { modeBadge.textContent = "storyboard"; modeBadge.className = "badge badge-accent"; }
        renderSafeZoneSvg();
      } else {
        mediaHost.classList.add("hidden");
        placeholder.classList.remove("hidden");
      }
      return null;
    }

    placeholder.classList.add("hidden");
    mediaHost.classList.remove("hidden");
    toolbar?.classList.toggle("hidden", !activeJob.outputIsVideo);
    pathBar?.classList.remove("hidden");
    const parsedFps = Number(activeJob.fps);
    activeFps = Number.isFinite(parsedFps) && parsedFps > 0 ? parsedFps : 30;
    if (modeBadge) {
      modeBadge.textContent = compareMode && activeJob === prevJob ? "B · prev" : (activeJob.isSmokeTest ? "smoke" : "final");
      modeBadge.className = `badge ${activeJob.isSmokeTest ? "badge-warn" : "badge-ok"}`;
    }
    if (specsEl) specsEl.textContent = formatJobSpecs(activeJob);
    const displayPath = activeJob.outputRelativePath || activeJob.outputPath || "";
    if (pathSpan) { pathSpan.textContent = displayPath; pathSpan.title = activeJob.outputPath || displayPath; }
    if (engMeta) engMeta.textContent = activeJob.engine || "";
    const actionBtns = [createOpenBtn(el, displayPath, deps)];
    if (displayPath) actionBtns.push(createCopyBtn(el, activeJob.outputPath || displayPath, "Copy Path"));
    actionsEl?.replaceChildren(...actionBtns);

    const mediaSrc = buildMediaSrc(activeJob.outputMediaUrl);
    const nextKey = `${activeJob.id ?? ""}::${mediaSrc}`;
    if (renderedMediaKey === nextKey && document.getElementById("latest-video-player")) {
      if (resumeTime !== null && activeVideoEl) activeVideoEl.currentTime = resumeTime;
      if (autoplay && activeJob.outputIsVideo) activeVideoEl?.play?.().catch(() => {});
      renderSafeZoneSvg();
      return activeJob.id;
    }

    disposeActiveVideo();
    renderedMediaKey = nextKey;
    const mediaNode = document.createElement(activeJob.outputIsVideo ? "video" : "img");
    mediaNode.id = "latest-video-player";
    mediaNode.className = "featured-video-player";
    if (activeJob.outputIsVideo) {
      mediaNode.controls = true;
      mediaNode.preload = "auto";
      mediaNode.playbackRate = SPEED_STEPS[speedIdx];
      mediaNode.addEventListener("timeupdate", updateTimecodeReadout);
      mediaNode.addEventListener("seeked", updateTimecodeReadout);
      if (resumeTime !== null) {
        mediaNode.addEventListener("loadedmetadata", () => {
          const targetSec = Math.max(0, Math.min(resumeTime, Number.isFinite(mediaNode.duration) ? mediaNode.duration : resumeTime));
          if (targetSec > 0 && Math.abs((mediaNode.currentTime || 0) - targetSec) > 0.01) {
            if (autoplay) {
              mediaNode.addEventListener("seeked", () => {
                if (activeVideoEl === mediaNode) mediaNode.play?.().catch(() => {});
              }, { once: true });
            }
            mediaNode.currentTime = targetSec;
          } else if (autoplay) {
            mediaNode.play?.().catch(() => {});
          }
          updateTimecodeReadout();
        }, { once: true });
      }
      activeVideoEl = mediaNode;
    } else {
      mediaNode.alt = displayPath || "Rendered preview";
    }
    const deferredAutoplay = Boolean(autoplay && resumeTime === null);
    if (typeof bindMediaSource === "function") bindMediaSource(mediaNode, activeJob.outputMediaUrl, { autoplay: deferredAutoplay });
    else { mediaNode.src = mediaSrc; if (deferredAutoplay && activeJob.outputIsVideo) mediaNode.play().catch(() => {}); }
    frameWrap.replaceChildren(mediaNode, safeSvg);
    updateTimecodeReadout();
    renderSafeZoneSvg();
    return activeJob.id;
  }

  window.VctStudioMonitor = {
    renderMonitorView,
    renderNotesList,
    resetMonitor,
    seekTo,
    setNotes: (notes) => { pinnedNotes = Array.isArray(notes) ? notes : []; },
    getNotesCount: () => pinnedNotes.length
  };
})();
