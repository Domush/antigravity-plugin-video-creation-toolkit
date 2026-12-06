(function () {
  let activePreviewUrl = null;
  let activeVideoEl = null;

  async function copyTextToClipboard(text) {
    if (!text) return false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // Fall back to execCommand copy below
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

  function createCopyButton(el, textToCopy) {
    const btn = el("button", "btn btn-xs", "Copy");
    btn.type = "button";
    btn.title = `Copy full path: ${textToCopy}`;
    let resetTimer = null;
    btn.addEventListener("click", async () => {
      const ok = await copyTextToClipboard(textToCopy);
      btn.textContent = ok ? "Copied" : "Failed";
      if (resetTimer) clearTimeout(resetTimer);
      resetTimer = setTimeout(() => {
        btn.textContent = "Copy";
      }, 1500);
    });
    return btn;
  }

  function createOpenLink(el, mediaSrc) {
    const link = el("a", "btn btn-xs", "Open");
    link.href = mediaSrc;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.title = "Open media in new tab";
    return link;
  }

  function closeVideoPreview() {
    const panel = document.getElementById("jobs-video-preview");
    if (activeVideoEl) {
      try {
        activeVideoEl.pause();
      } catch {
        // Ignore media element pause errors
      }
      activeVideoEl.removeAttribute("src");
      if (typeof activeVideoEl.load === "function") {
        activeVideoEl.load();
      }
      activeVideoEl = null;
    }
    activePreviewUrl = null;
    if (panel) {
      panel.classList.add("hidden");
      panel.replaceChildren();
    }
  }

  function openVideoPreview(preview, el) {
    const panel = document.getElementById("jobs-video-preview");
    if (!panel || !preview?.mediaSrc) return;

    // Preserve active playback across periodic 5s state refreshes when same URL is selected.
    if (activePreviewUrl === preview.mediaSrc && !panel.classList.contains("hidden")) {
      return;
    }

    closeVideoPreview();
    activePreviewUrl = preview.mediaSrc;

    const head = el("div", "video-preview-head");
    const titleWrap = el("div", "video-preview-meta");
    const titleLabel = el("span", "pill pill-accent", preview.isVideo ? "Video Preview" : "Animation Preview");
    const pathLabel = el("span", "meta-text path-wrap", preview.displayPath);
    pathLabel.title = preview.fullPath || preview.displayPath;
    titleWrap.append(titleLabel, pathLabel);

    const actions = el("div", "output-actions");
    const closeBtn = el("button", "btn btn-secondary btn-xs", "Close");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", closeVideoPreview);
    actions.append(createOpenLink(el, preview.mediaSrc));
    if (preview.fullPath) {
      actions.append(createCopyButton(el, preview.fullPath));
    }
    actions.append(closeBtn);
    head.append(titleWrap, actions);

    let mediaNode;
    if (preview.isVideo) {
      const video = document.createElement("video");
      video.className = "video-preview-player";
      video.controls = true;
      video.autoplay = true;
      video.preload = "metadata";
      video.src = preview.mediaSrc;
      activeVideoEl = video;
      mediaNode = video;
    } else {
      const img = document.createElement("img");
      img.className = "video-preview-player";
      img.src = preview.mediaSrc;
      img.alt = preview.displayPath || "Studio animation preview";
      mediaNode = img;
    }

    panel.replaceChildren(head, mediaNode);
    panel.classList.remove("hidden");
  }

  function buildOutputCell(job, deps) {
    const { el, buildMediaSrc, openLightbox } = deps;
    const outTd = el("td", "path-cell");
    const fullPath = job.outputPath || "";
    const displayPath = job.outputRelativePath || fullPath;
    outTd.title = fullPath || job.errorMessage || "";

    const wrap = el("div", "output-cell-wrap");

    if (displayPath) {
      const row = el("div", "output-path-row");
      if (job.outputMediaUrl) {
        const mediaSrc = buildMediaSrc(job.outputMediaUrl);
        const isGif = !job.outputIsVideo && /\.gif(?:$|\?)/i.test(job.outputMediaUrl);
        const linkBtn = el("button", "output-link-btn", displayPath);
        linkBtn.type = "button";
        linkBtn.title = fullPath || displayPath;
        linkBtn.addEventListener("click", () => {
          if (job.outputIsVideo || isGif) {
            openVideoPreview(
              {
                mediaSrc,
                displayPath,
                fullPath,
                isVideo: Boolean(job.outputIsVideo)
              },
              el
            );
          } else {
            openLightbox(displayPath, mediaSrc);
          }
        });

        const actions = el("div", "output-actions");
        actions.append(createOpenLink(el, mediaSrc), createCopyButton(el, fullPath || displayPath));
        row.append(linkBtn, actions);
      } else {
        const pathSpan = el("span", "output-path-text", displayPath);
        pathSpan.title = fullPath || displayPath;
        const actions = el("div", "output-actions");
        actions.append(createCopyButton(el, fullPath || displayPath));
        row.append(pathSpan, actions);
      }
      wrap.append(row);
    } else if (!job.errorMessage) {
      wrap.append(el("span", "meta-text", "--"));
    }

    if (job.status === "error" && job.errorMessage) {
      const errNote = el("div", "job-error-note", job.errorMessage);
      errNote.title = job.errorMessage;
      wrap.append(errNote);
    }

    outTd.append(wrap);
    return outTd;
  }

  function renderJobs(jobs, deps) {
    const { el, formatDuration } = deps;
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
      const statusPill = el("span", `pill ${statusClass}`, job.status);
      if (job.status === "error" && job.errorMessage) {
        statusPill.title = job.errorMessage;
      }
      statusTd.append(statusPill);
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
      tr.append(buildOutputCell(job, deps));
      tbody.append(tr);
    }

    table.append(thead, tbody);
    container.replaceChildren(table);
  }

  window.VctStudioJobs = {
    renderJobs,
    closeVideoPreview
  };
})();
