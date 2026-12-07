(function () {
  let selectedJobId = null;
  let renderedMediaKey = null;
  let activeVideoEl = null;
  let lastItems = [];
  let lastFeaturedVideo = null;
  let lastDeps = null;
  const expandedErrorJobIds = new Set();

  function getJobKey(job, index) {
    if (job && job.id !== undefined && job.id !== null && job.id !== "") return `id:${job.id}`;
    return `fallback:${job?.tool ?? ""}:${job?.createdAt ?? ""}:${job?.outputPath ?? ""}:${index}`;
  }

  function hasJobError(job) {
    return Boolean(job && job.status === "error" && job.errorMessage);
  }

  function pruneExpandedErrorJobIds(items) {
    const activeKeys = new Set(items.map((job, i) => (hasJobError(job) ? getJobKey(job, i) : null)).filter(Boolean));
    for (const key of expandedErrorJobIds) {
      if (!activeKeys.has(key)) expandedErrorJobIds.delete(key);
    }
  }

  function isGifJob(job) {
    return Boolean(job && !job.outputIsVideo && typeof job.outputMediaUrl === "string" && /\.gif(?:$|\?)/i.test(job.outputMediaUrl));
  }

  function isPlayableJob(job) {
    return Boolean(job && job.outputMediaUrl && (job.outputIsVideo || isGifJob(job)));
  }

  function isLatestEligibleJob(job) {
    return Boolean(isPlayableJob(job) && job.status === "ok");
  }

  function formatJobSpecs(job) {
    const parts = [];
    if (job?.resolution) parts.push(String(job.resolution));
    const fps = Number(job?.fps);
    if (Number.isFinite(fps) && fps > 0) parts.push(`${fps} fps`);
    const previewSec = Number(job?.previewSeconds);
    if (job?.isSmokeTest && Number.isFinite(previewSec) && previewSec > 0) parts.push(`${previewSec}s`);
    return parts.join(" · ");
  }

  function formatFeaturedDurationLabel(job) {
    if (!job) return "";
    const kind = job.isSmokeTest ? "smoke" : "final";
    const sec = job.isSmokeTest ? Number(job.previewSeconds) : Number(job.durationSec);
    return Number.isFinite(sec) && sec > 0 ? `${Math.round(sec)}s ${kind}` : kind;
  }

  async function copyTextToClipboard(text) {
    if (!text) return false;
    if (navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall back to execCommand copy
      }
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    } finally {
      document.body.removeChild(ta);
    }
    return copied;
  }

  function createCopyButton(el, textToCopy, defaultLabel = "Copy") {
    const btn = el("button", "btn btn-xs", defaultLabel);
    btn.type = "button";
    btn.title = `Copy full path: ${textToCopy}`;
    let resetTimer = null;
    btn.addEventListener("click", async () => {
      const ok = await copyTextToClipboard(textToCopy);
      btn.textContent = ok ? "Copied" : "Failed";
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => { btn.textContent = defaultLabel; }, 1500);
    });
    return btn;
  }

  function createOpenLink(el, mediaSrc, rawMediaUrl, resolveMediaObjectUrl, kind = "video") {
    const link = el("a", "btn btn-xs", "Open");
    link.href = mediaSrc;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = "Open media in new tab";
    const isBlobPage = typeof window !== "undefined" && window.location?.protocol === "blob:";
    if (isBlobPage && typeof resolveMediaObjectUrl === "function" && rawMediaUrl) {
      link.addEventListener("click", async (e) => {
        e.preventDefault();
        link.textContent = "Opening...";
        try {
          const objUrl = await resolveMediaObjectUrl(mediaSrc, { kind });
          if (objUrl) window.open(objUrl, "_blank", "noopener,noreferrer");
          link.textContent = "Open";
        } catch (err) {
          link.textContent = "Failed";
          link.title = err?.message || "Failed to open media";
        }
      });
    }
    return link;
  }

  function disposeActiveVideo() {
    if (!activeVideoEl) return;
    try {
      activeVideoEl.pause();
    } catch {
      // Ignore media pause errors
    }
    if (activeVideoEl.dataset) delete activeVideoEl.dataset.vctMediaSrc;
    activeVideoEl.removeAttribute("src");
    activeVideoEl.load?.();
    activeVideoEl = null;
  }

  function closeVideoPreview() {
    selectedJobId = null;
    renderedMediaKey = null;
    expandedErrorJobIds.clear();
    disposeActiveVideo();
    document.getElementById("latest-video-section")?.classList.add("is-empty");
    document.getElementById("latest-video-duration-pill")?.classList.add("hidden");
    document.getElementById("latest-video-mode-pill")?.classList.add("hidden");
    document.getElementById("latest-video-specs-pill")?.classList.add("hidden");
    document.getElementById("latest-video-actions")?.replaceChildren();
    document.getElementById("latest-video-body")?.replaceChildren();
  }

  function selectRenderForFeatured(jobId) {
    selectedJobId = jobId;
    if (!lastDeps) return;
    lastDeps.onSelectVideo?.();
    const activeJobId = renderFeaturedVideo(lastItems, lastDeps, { autoplay: true, featuredVideo: lastFeaturedVideo });
    renderJobsTable(lastItems, lastDeps, activeJobId);
    document.getElementById("latest-video-section")?.scrollIntoView?.({ behavior: "smooth", block: "nearest" });
  }

  function resetFeaturedToLatest() {
    selectedJobId = null;
    if (!lastDeps) return;
    const activeJobId = renderFeaturedVideo(lastItems, lastDeps, { autoplay: false, featuredVideo: lastFeaturedVideo });
    renderJobsTable(lastItems, lastDeps, activeJobId);
  }

  function renderFeaturedVideo(items, deps, { autoplay = false, featuredVideo = null } = {}) {
    const { el, buildMediaSrc, bindMediaSource, resolveMediaObjectUrl } = deps;
    const section = document.getElementById("latest-video-section");
    const durPill = document.getElementById("latest-video-duration-pill");
    const modePill = document.getElementById("latest-video-mode-pill");
    const specsPill = document.getElementById("latest-video-specs-pill");
    const actionsEl = document.getElementById("latest-video-actions");
    const bodyEl = document.getElementById("latest-video-body");
    if (!section || !modePill || !specsPill || !actionsEl || !bodyEl) return null;

    const latestJob = isLatestEligibleJob(featuredVideo) ? featuredVideo : items.find(isLatestEligibleJob) || null;
    let selectedJob = null;
    if (selectedJobId !== null) {
      selectedJob = items.find((j) => j.id === selectedJobId && isPlayableJob(j)) || null;
      if (!selectedJob && latestJob?.id === selectedJobId) selectedJob = latestJob;
      if (!selectedJob) selectedJobId = null;
    }

    const activeJob = selectedJob || latestJob;
    if (!activeJob) {
      disposeActiveVideo();
      renderedMediaKey = null;
      section.classList.add("is-empty");
      durPill?.classList.add("hidden");
      modePill.classList.add("hidden");
      specsPill.classList.add("hidden");
      actionsEl.replaceChildren();
      bodyEl.replaceChildren(el("div", "empty-note", "No rendered video yet. Run vct_render (smoke or full) to preview output here."));
      return null;
    }

    section.classList.remove("is-empty");
    const mediaSrc = buildMediaSrc(activeJob.outputMediaUrl);
    const fullPath = activeJob.outputPath || "";
    const displayPath = activeJob.outputRelativePath || fullPath;
    const isViewingOlder = Boolean(latestJob && activeJob.id !== latestJob.id);

    if (durPill) {
      durPill.textContent = formatFeaturedDurationLabel(activeJob);
      durPill.className = `pill pill-mono ${activeJob.isSmokeTest ? "pill-warn" : "pill-ok"}`;
    }
    const modeText = activeJob.modeBadge || (activeJob.tool === "vct_render" ? (activeJob.isSmokeTest ? "smoke" : "full") : "");
    modePill.textContent = modeText;
    modePill.className = modeText ? `pill ${activeJob.isSmokeTest ? "pill-warn" : "pill-accent"}` : "pill hidden";

    const specsText = formatJobSpecs(activeJob);
    specsPill.textContent = specsText;
    specsPill.className = specsText ? "pill pill-mono" : "pill pill-mono hidden";

    const actionNodes = [];
    if (isViewingOlder) {
      const resetBtn = el("button", "btn btn-secondary btn-xs", "Back to Latest");
      resetBtn.id = "latest-video-reset-btn";
      resetBtn.type = "button";
      resetBtn.addEventListener("click", resetFeaturedToLatest);
      actionNodes.push(resetBtn);
    }
    actionNodes.push(createOpenLink(el, mediaSrc, activeJob.outputMediaUrl, resolveMediaObjectUrl, activeJob.outputIsVideo ? "video" : "image"));
    if (fullPath || displayPath) actionNodes.push(createCopyButton(el, fullPath || displayPath, "Copy Path"));
    actionsEl.replaceChildren(...actionNodes);

    const nextKey = `${activeJob.id ?? ""}::${mediaSrc}`;
    if (renderedMediaKey === nextKey && document.getElementById("latest-video-player")) return activeJob.id;

    disposeActiveVideo();
    renderedMediaKey = nextKey;

    const mediaNode = document.createElement(activeJob.outputIsVideo ? "video" : "img");
    mediaNode.id = "latest-video-player";
    mediaNode.className = "featured-video-player";
    if (activeJob.outputIsVideo) {
      mediaNode.controls = true;
      mediaNode.preload = "metadata";
    } else {
      mediaNode.alt = displayPath || "Latest rendered animation";
    }
    if (typeof bindMediaSource === "function") {
      bindMediaSource(mediaNode, activeJob.outputMediaUrl, { autoplay });
    } else {
      mediaNode.src = mediaSrc;
      if (autoplay && activeJob.outputIsVideo) mediaNode.play().catch(() => {});
    }
    if (activeJob.outputIsVideo) activeVideoEl = mediaNode;

    const metaBar = el("div", "featured-video-meta");
    const pathSpan = el("span", "meta-text path-wrap", displayPath);
    pathSpan.id = "latest-video-path";
    pathSpan.title = fullPath || displayPath;
    metaBar.append(pathSpan);
    if (activeJob.engine) metaBar.append(el("span", "pill pill-mono", activeJob.engine));

    bodyEl.replaceChildren(mediaNode, metaBar);
    return activeJob.id;
  }

  function createErrorPanel(el, errorMessage, panelId) {
    const panel = el("div", "job-error-note job-error-panel", String(errorMessage));
    panel.id = panelId;
    return panel;
  }

  function syncErrorToggleBtn(btn, isExpanded) {
    btn.textContent = isExpanded ? "Hide error" : "Show error";
    btn.classList.toggle("is-active", isExpanded);
    btn.setAttribute("aria-expanded", isExpanded ? "true" : "false");
    btn.title = isExpanded ? "Hide error details" : "Show full error details";
  }

  function createErrorToggle(el, job, jobKey, wrap, errorPanelId) {
    const isExpanded = expandedErrorJobIds.has(jobKey);
    const btn = el("button", "btn btn-xs btn-error-toggle");
    btn.type = "button";
    btn.setAttribute("aria-controls", errorPanelId);
    syncErrorToggleBtn(btn, isExpanded);

    let panelEl = isExpanded ? createErrorPanel(el, job.errorMessage, errorPanelId) : null;
    btn.addEventListener("click", () => {
      const nextExpanded = !expandedErrorJobIds.has(jobKey);
      if (nextExpanded) {
        expandedErrorJobIds.add(jobKey);
        if (!panelEl) panelEl = createErrorPanel(el, job.errorMessage, errorPanelId);
        wrap.append(panelEl);
      } else {
        expandedErrorJobIds.delete(jobKey);
        if (panelEl?.parentNode === wrap) wrap.removeChild(panelEl);
        panelEl = null;
      }
      syncErrorToggleBtn(btn, nextExpanded);
    });
    return { btn, panelEl };
  }

  function buildJobMetaBadges(el, job) {
    const badges = [];
    if (job.stage) badges.push(el("span", "pill pill-mono", `stage: ${job.stage}`));
    if (job.progressPct !== null && job.progressPct !== undefined) badges.push(el("span", "pill pill-accent pill-mono", `${job.progressPct}%`));
    if (job.pid) badges.push(el("span", "pill pill-mono", `pid ${job.pid}`));
    if (job.logPath) {
      const logSpan = el("span", "pill pill-mono", "log");
      logSpan.title = job.logPath;
      badges.push(logSpan);
    }
    if (job.jianyingDraftDir) {
      const jySpan = el("span", "pill pill-ok pill-mono", "JianYing draft");
      jySpan.title = job.jianyingDraftDir;
      badges.push(jySpan);
    }
    if (badges.length === 0) return null;
    const row = el("div", "job-meta-row");
    row.append(...badges);
    return row;
  }

  function buildOutputCell(job, jobIndex, deps, activeJobId) {
    const { el, buildMediaSrc, resolveMediaObjectUrl, openLightbox } = deps;
    const outTd = el("td", "path-cell");
    const fullPath = job.outputPath || "";
    const displayPath = job.outputRelativePath || fullPath;
    outTd.title = fullPath || "";

    const wrap = el("div", "output-cell-wrap");
    const jobKey = getJobKey(job, jobIndex);
    const errorPanelId = `job-error-panel-${String(jobKey).replace(/[^a-zA-Z0-9_-]/g, "_")}`;
    const errorToggle = hasJobError(job) ? createErrorToggle(el, job, jobKey, wrap, errorPanelId) : null;

    if (displayPath) {
      const row = el("div", "output-path-row");
      const actions = el("div", "output-actions");
      if (job.outputMediaUrl) {
        const mediaSrc = buildMediaSrc(job.outputMediaUrl);
        const playable = isPlayableJob(job);
        const isWatching = playable && job.id === activeJobId;
        const linkBtn = el("button", "output-link-btn", displayPath);
        linkBtn.type = "button";
        linkBtn.title = fullPath || displayPath;
        linkBtn.addEventListener("click", () => (playable ? selectRenderForFeatured(job.id) : openLightbox(displayPath, mediaSrc)));
        if (playable) {
          const watchBtn = el("button", `btn btn-xs btn-watch${isWatching ? " is-active" : ""}`, isWatching ? "Watching" : "Watch");
          watchBtn.type = "button";
          watchBtn.setAttribute("aria-pressed", isWatching ? "true" : "false");
          watchBtn.title = "Load this render in the featured player above";
          watchBtn.addEventListener("click", () => selectRenderForFeatured(job.id));
          actions.append(watchBtn);
        }
        actions.append(createOpenLink(el, mediaSrc, job.outputMediaUrl, resolveMediaObjectUrl, job.outputIsVideo ? "video" : "image"), createCopyButton(el, fullPath || displayPath));
        row.append(linkBtn, actions);
      } else {
        const pathSpan = el("span", "output-path-text", displayPath);
        pathSpan.title = fullPath || displayPath;
        actions.append(createCopyButton(el, fullPath || displayPath));
        row.append(pathSpan, actions);
      }
      if (errorToggle) actions.append(errorToggle.btn);
      wrap.append(row);
    } else if (errorToggle) {
      const row = el("div", "output-path-row");
      const actions = el("div", "output-actions");
      actions.append(errorToggle.btn);
      row.append(el("span", "meta-text", "--"), actions);
      wrap.append(row);
    } else {
      wrap.append(el("span", "meta-text", "--"));
    }

    const metaRow = buildJobMetaBadges(el, job);
    if (metaRow) wrap.append(metaRow);
    if (errorToggle?.panelEl) wrap.append(errorToggle.panelEl);
    outTd.append(wrap);
    return outTd;
  }

  function renderJobsTable(items, deps, activeJobId) {
    const { el, formatDuration } = deps;
    const container = document.getElementById("jobs-container");
    if (!container) return;
    if (items.length === 0) {
      container.replaceChildren(el("div", "empty-note", "No recorded pipeline jobs yet."));
      return;
    }

    const table = el("table", "jobs-table");
    const thead = el("thead");
    const headRow = el("tr");
    for (const h of ["Tool", "Engine", "Status", "Mode", "Duration", "Output"]) headRow.append(el("th", null, h));
    thead.append(headRow);

    const tbody = el("tbody");
    items.forEach((job, jobIndex) => {
      const tr = el("tr");
      if (activeJobId !== null && job.id === activeJobId && isPlayableJob(job)) tr.classList.add("is-watching");
      tr.append(el("td", "pill-mono", job.tool), el("td", null, job.engine || "--"));

      const statusTd = el("td");
      const statusClass = job.status === "ok" ? "pill-ok" : job.status === "warn" ? "pill-warn" : "pill-err";
      const statusPill = el("span", `pill ${statusClass}`, job.status);
      if (job.status === "error" && job.errorMessage) statusPill.title = job.errorMessage;
      statusTd.append(statusPill);
      tr.append(statusTd);

      const modeTd = el("td");
      if (job.modeBadge) {
        modeTd.append(el("span", `pill ${job.isSmokeTest ? "pill-warn" : "pill-accent"}`, job.modeBadge));
      } else {
        modeTd.textContent = "--";
      }
      tr.append(modeTd);

      tr.append(el("td", "pill-mono", formatDuration(job.durationMs)), buildOutputCell(job, jobIndex, deps, activeJobId));
      tbody.append(tr);
    });

    table.append(thead, tbody);
    container.replaceChildren(table);
  }

  function renderJobs(jobs, deps) {
    const countPill = document.getElementById("jobs-count-pill");
    const smokePill = document.getElementById("jobs-smoke-pill");
    if (!countPill || !smokePill) return;

    const items = Array.isArray(jobs?.items) ? jobs.items : [];
    const featuredVideo = deps?.featuredVideo ?? jobs?.featuredVideo ?? null;
    pruneExpandedErrorJobIds(items);
    lastItems = items;
    lastFeaturedVideo = featuredVideo;
    lastDeps = deps;

    countPill.textContent = `${jobs?.total ?? items.length} job${items.length === 1 ? "" : "s"}`;
    smokePill.textContent = `Renders: ${jobs?.rendersCount ?? 0} (${jobs?.smokeCount ?? 0} smoke)`;

    const activeJobId = renderFeaturedVideo(items, deps, { featuredVideo });
    renderJobsTable(items, deps, activeJobId);
  }

  window.VctStudioJobs = { renderJobs, closeVideoPreview, resetFeaturedToLatest };
})();
