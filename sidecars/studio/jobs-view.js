(function () {
  let selectedJobId = null;
  let compareMode = false;
  let lastItems = [];
  let lastFeaturedVideo = null;
  let lastStoryboardFallback = null;
  let lastDeps = null;
  const expandedErrorJobIds = new Set();

  function getJobKey(job, index) {
    if (job && job.id !== undefined && job.id !== null && job.id !== "") return `id:${job.id}`;
    return `fallback:${job?.tool ?? ""}:${job?.createdAt ?? ""}:${job?.outputPath ?? ""}:${index}`;
  }
  function hasJobError(job) { return Boolean(job && job.status === "error" && job.errorMessage); }
  function isGifJob(job) { return Boolean(job && !job.outputIsVideo && typeof job.outputMediaUrl === "string" && /\.gif(?:$|\?)/i.test(job.outputMediaUrl)); }
  function isPlayableJob(job) { return Boolean(job && job.outputMediaUrl && (job.outputIsVideo || isGifJob(job))); }
  function isLatestEligibleJob(job) { return Boolean(isPlayableJob(job) && job.status === "ok"); }

  async function copyText(text) {
    if (!text) return false;
    if (navigator.clipboard?.writeText) {
      try { await navigator.clipboard.writeText(text); return true; } catch { /* fallback */ }
    }
    const ta = document.createElement("textarea");
    ta.className = "sr-only-copy-ta";
    ta.value = text;
    ta.setAttribute("readonly", "");
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch { ok = false; } finally { document.body.removeChild(ta); }
    return ok;
  }

  function createCopyBtn(el, textToCopy, label = "Copy") {
    const btn = el("button", "btn btn-ghost btn-xs", label);
    btn.type = "button";
    btn.title = `Copy: ${textToCopy}`;
    btn.addEventListener("click", async () => {
      btn.textContent = (await copyText(textToCopy)) ? "Copied" : "Failed";
      setTimeout(() => { btn.textContent = label; }, 1400);
    });
    return btn;
  }

  function createOpenBtn(el, targetPath, deps) {
    const btn = el("button", "btn btn-ghost btn-xs", "Open");
    btn.type = "button";
    btn.title = "Open in default system app";
    btn.addEventListener("click", async () => {
      if (!targetPath) return;
      btn.disabled = true;
      btn.textContent = "...";
      try { await deps?.openWorkspaceTarget?.({ path: targetPath, kind: "media" }); }
      catch (err) { deps?.setStatusText?.(`Open failed: ${err?.message || "error"}`); }
      finally { btn.textContent = "Open"; btn.disabled = false; }
    });
    return btn;
  }

  function getPlayableCandidates(items, featuredVideo) {
    const out = [];
    const seen = new Set();
    const pushIf = (j) => {
      if (!isPlayableJob(j)) return;
      const key = String(j.outputMediaUrl || j.outputRelativePath || j.outputPath || j.id || "");
      if (seen.has(key)) return;
      seen.add(key);
      out.push(j);
    };
    if (isLatestEligibleJob(featuredVideo)) pushIf(featuredVideo);
    for (const j of items) if (isLatestEligibleJob(j)) pushIf(j);
    return out;
  }

  function renderMonitor(items, deps, { autoplay = false, featuredVideo = null, storyboardFallback = null, resumeTime = null } = {}) {
    const candidates = getPlayableCandidates(items, featuredVideo);
    const latestJob = candidates[0] || null;
    const prevJob = candidates[1] || null;
    let activeJob = selectedJobId !== null ? (items.find((j) => j.id === selectedJobId && isPlayableJob(j)) || null) : null;
    if (!activeJob) activeJob = compareMode && prevJob ? prevJob : latestJob;

    return window.VctStudioMonitor?.renderMonitorView?.({
      activeJob,
      prevJob,
      compareMode,
      storyboardFallback,
      autoplay,
      resumeTime,
      deps: { ...deps, createOpenBtn, createCopyBtn },
      callbacks: {
        onToggleCompare: ({ resumeTime: rt, wasPlaying }) => {
          compareMode = !compareMode;
          selectedJobId = null;
          if (lastDeps) {
            const activeId = renderMonitor(lastItems, lastDeps, {
              featuredVideo: lastFeaturedVideo,
              storyboardFallback: lastStoryboardFallback,
              resumeTime: rt,
              autoplay: wasPlaying
            });
            renderActivityCards(lastItems, lastDeps, activeId);
          }
        }
      }
    }) ?? null;
  }

  function renderActivityCards(items, deps, activeJobId) {
    const { el, formatDuration, buildMediaSrc, openLightbox } = deps;
    const container = document.getElementById("jobs-container");
    if (!container) return;
    if (items.length === 0) {
      container.replaceChildren(el("div", "empty-note", "No recorded pipeline jobs yet."));
      return;
    }
    const cards = items.map((job, idx) => {
      const card = el("div", "job-card");
      const playable = isPlayableJob(job);
      const isWatching = playable && activeJobId !== null && job.id === activeJobId;
      if (isWatching) card.classList.add("is-watching");

      const top = el("div", "job-card-top");
      const idGroup = el("div", "job-card-id");
      const dotCls = job.status === "ok" ? "dot-ok" : job.status === "warn" ? "dot-warn" : job.status === "error" ? "dot-err" : "dot-muted";
      idGroup.append(el("span", `dot ${dotCls}`), el("span", "job-tool", job.tool));
      if (job.engine) idGroup.append(el("span", "mono-dim", job.engine));
      if (job.seriesId || job.videoId) {
        const sLbl = job.seriesName || job.seriesId || "";
        const vLbl = job.videoTitle || job.videoId || "";
        const tagText = sLbl && vLbl ? `${sLbl} / ${vLbl}` : (sLbl || vLbl);
        const libTag = el("span", "job-lib-tag", tagText);
        libTag.title = `Series: ${job.seriesId || "--"} / Video: ${job.videoId || "--"}`;
        idGroup.append(libTag);
      }
      if (job.modeBadge) idGroup.append(el("span", `badge ${job.isSmokeTest ? "badge-warn" : "badge-accent"}`, job.modeBadge));
      top.append(idGroup, el("span", "mono-dim", formatDuration(job.durationMs)));
      card.append(top);

      if (job.progressPct !== null && job.progressPct !== undefined && job.status !== "ok") {
        const bar = el("div", "job-progress");
        const fill = el("div", "job-progress-fill");
        fill.style.width = `${Math.max(0, Math.min(100, Number(job.progressPct)))}%`;
        bar.append(fill);
        card.append(bar);
      }

      const bottom = el("div", "job-card-bottom");
      const displayPath = job.outputRelativePath || job.outputPath || "";
      if (displayPath && job.outputMediaUrl) {
        const linkBtn = el("button", "output-link-btn", displayPath);
        linkBtn.type = "button";
        linkBtn.addEventListener("click", () => {
          if (playable) {
            selectedJobId = job.id;
            compareMode = false;
            deps.onSelectVideo?.();
            const nextId = renderMonitor(lastItems, lastDeps, { autoplay: true, featuredVideo: lastFeaturedVideo, storyboardFallback: lastStoryboardFallback });
            renderActivityCards(lastItems, lastDeps, nextId);
          } else {
            openLightbox(displayPath, buildMediaSrc(job.outputMediaUrl));
          }
        });
        bottom.append(linkBtn);
      } else {
        bottom.append(el("span", "mono-dim path-wrap", displayPath || (job.stage ? `stage: ${job.stage}` : "--")));
      }

      const actions = el("div", "job-actions");
      if (playable) {
        const watchBtn = el("button", `btn btn-ghost btn-xs${isWatching ? " is-active" : ""}`, isWatching ? "Watching" : "Watch");
        watchBtn.type = "button";
        watchBtn.addEventListener("click", () => {
          selectedJobId = job.id;
          compareMode = false;
          deps.onSelectVideo?.();
          const nextId = renderMonitor(lastItems, lastDeps, { autoplay: true, featuredVideo: lastFeaturedVideo, storyboardFallback: lastStoryboardFallback });
          renderActivityCards(lastItems, lastDeps, nextId);
        });
        actions.append(watchBtn);
      }
      if (displayPath) actions.append(createOpenBtn(el, displayPath, deps), createCopyBtn(el, job.outputPath || displayPath));
      if (job.logPath && typeof deps.apiFetch === "function") {
        let logPanel = null;
        const logBtn = el("button", "btn btn-ghost btn-xs", "Log");
        logBtn.type = "button";
        logBtn.addEventListener("click", async () => {
          if (logPanel) { logPanel.remove(); logPanel = null; logBtn.textContent = "Log"; return; }
          logBtn.disabled = true;
          logBtn.textContent = "...";
          try {
            const res = await deps.apiFetch(deps.buildUrl("/api/jobs/logs", {
              logPath: job.logPath,
              ...(job.seriesId ? { seriesId: job.seriesId } : {}),
              ...(job.videoId ? { videoId: job.videoId } : {})
            }));
            let data = null;
            try { data = await res.json(); } catch { data = null; }
            const text = res.ok ? (data?.content || "(empty log)") : (data?.error || `Failed to load log (HTTP ${res.status})`);
            logPanel = el("div", `job-error-panel${res.ok ? " job-log-panel" : ""}`, text);
            card.append(logPanel);
            logBtn.textContent = "Hide log";
          } catch (err) {
            logPanel = el("div", "job-error-panel", `Failed to load log: ${err?.message || err}`);
            card.append(logPanel);
            logBtn.textContent = "Log";
          } finally { logBtn.disabled = false; }
        });
        actions.append(logBtn);
      }
      if ((job.status === "running" || job.status === "queued") && job.id) {
        const cancelBtn = el("button", "btn btn-danger-soft btn-xs", "Cancel");
        cancelBtn.type = "button";
        cancelBtn.addEventListener("click", async () => {
          cancelBtn.disabled = true;
          try {
            const res = await deps.apiFetch?.(deps.buildUrl("/api/jobs/cancel"), {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ jobId: job.id })
            });
            if (res && !res.ok) {
              let detail = "";
              try { detail = (await res.json())?.error || ""; } catch { /* ignore */ }
              throw new Error(detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`);
            }
            deps.setStatusText?.(`Cancel signal sent to ${job.tool}`);
            deps.onRefreshRequested?.();
          } catch (err) {
            deps.setStatusText?.(`Cancel failed: ${err.message}`);
          } finally { cancelBtn.disabled = false; }
        });
        actions.append(cancelBtn);
      }
      const jobKey = getJobKey(job, idx);
      let errPanel = null;
      if (hasJobError(job)) {
        const isOpen = expandedErrorJobIds.has(jobKey);
        const errBtn = el("button", "btn btn-danger-soft btn-xs", isOpen ? "Hide err" : "Error");
        errBtn.type = "button";
        if (isOpen) errPanel = el("div", "job-error-panel", String(job.errorMessage));
        errBtn.addEventListener("click", () => {
          if (expandedErrorJobIds.has(jobKey)) {
            expandedErrorJobIds.delete(jobKey);
            errPanel?.remove?.();
            errPanel = null;
            errBtn.textContent = "Error";
          } else {
            expandedErrorJobIds.add(jobKey);
            errPanel = el("div", "job-error-panel", String(job.errorMessage));
            card.append(errPanel);
            errBtn.textContent = "Hide err";
          }
        });
        actions.append(errBtn);
      }
      bottom.append(actions);
      card.append(bottom);
      if (errPanel) card.append(errPanel);
      return card;
    });
    container.replaceChildren(...cards);
  }

  function renderJobs(jobs, deps) {
    const items = Array.isArray(jobs?.items) ? jobs.items : [];
    const featuredVideo = deps?.featuredVideo ?? jobs?.featuredVideo ?? null;
    const storyboardFallback = deps?.storyboardFallback ?? null;
    lastItems = items;
    lastFeaturedVideo = featuredVideo;
    lastStoryboardFallback = storyboardFallback;
    lastDeps = deps;
    if (Array.isArray(deps?.reviewNotes)) window.VctStudioMonitor?.setNotes?.(deps.reviewNotes);

    const countPill = document.getElementById("jobs-count-pill");
    const smokePill = document.getElementById("jobs-smoke-pill");
    if (countPill) countPill.textContent = `${jobs?.total ?? items.length} job${items.length === 1 ? "" : "s"}`;
    if (smokePill) smokePill.textContent = `${jobs?.rendersCount ?? 0} renders (${jobs?.smokeCount ?? 0} smoke)`;

    const activeJobId = renderMonitor(items, deps, { featuredVideo, storyboardFallback });
    renderActivityCards(items, deps, activeJobId);
    window.VctStudioMonitor?.renderNotesList?.();
  }

  function closeVideoPreview() {
    selectedJobId = null;
    compareMode = false;
    expandedErrorJobIds.clear();
    window.VctStudioMonitor?.resetMonitor?.();
  }

  window.VctStudioJobs = {
    renderJobs,
    closeVideoPreview,
    seekTo: (sec) => window.VctStudioMonitor?.seekTo?.(sec),
    getNotesCount: () => window.VctStudioMonitor?.getNotesCount?.() ?? 0
  };
})();
