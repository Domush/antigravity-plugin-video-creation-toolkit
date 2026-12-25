(function () {
  const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
  const WINDOWS_RESERVED_NAMES = new Set([
    "con", "prn", "aux", "nul",
    "com1", "com2", "com3", "com4", "com5", "com6", "com7", "com8", "com9",
    "lpt1", "lpt2", "lpt3", "lpt4", "lpt5", "lpt6", "lpt7", "lpt8", "lpt9"
  ]);

  function validateSlug(slug, label = "ID") {
    if (!SLUG_RE.test(slug)) return `${label} must be lowercase letters, numbers, or hyphens (starting with letter/digit, max 64 chars).`;
    if (WINDOWS_RESERVED_NAMES.has(slug)) return `${label} "${slug}" is a reserved Windows device name.`;
    return null;
  }

  function slugify(input) {
    return String(input || "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
  }

  function makeField(el, label, inputEl, hint = "") {
    const wrap = el("label", "lib-field");
    wrap.append(el("span", "lib-field-label", label), inputEl);
    if (hint) wrap.append(el("span", "lib-field-hint", hint));
    return wrap;
  }

  function makeInput(el, { type = "text", placeholder = "", value = "", required = false } = {}) {
    const inp = el("input", "lib-input");
    inp.type = type;
    inp.placeholder = placeholder;
    inp.value = value;
    if (required) inp.required = true;
    return inp;
  }

  function makeSelect(el, options, selectedValue = "") {
    const sel = el("select", "lib-select");
    for (const optDef of options) {
      const opt = el("option", null, optDef.label);
      opt.value = optDef.value;
      if (String(optDef.value) === String(selectedValue)) opt.selected = true;
      sel.append(opt);
    }
    return sel;
  }

  function makeCheckbox(el, label, checked = true) {
    const wrap = el("label", "lib-check-row");
    const cb = el("input");
    cb.type = "checkbox";
    cb.checked = Boolean(checked);
    wrap.append(cb, el("span", null, label));
    return { wrap, cb };
  }

  function formatApiError(err) {
    if (err?.status === 409) return `Conflict (409): ${err.message}`;
    if (err?.status === 400) return `Invalid input (400): ${err.message}`;
    return err?.message || "Request failed";
  }

  const TITLES = {
    "new-series": "New Series",
    "new-video": "New Video",
    "spawn-cut": "Spawn Companion Cut",
    "move-video": "Move Video to Another Series",
    archive: "Archive Video or Series"
  };

  function buildModalController({ kind, data, activeSeries, activeVideo, deps, apiJson, refreshLibrary, onClose, isCancelled }) {
    let closed = false;
    const checkCancelled = () => closed || Boolean(typeof isCancelled === "function" && isCancelled());
    const safeClose = (restore) => { if (closed) return; closed = true; onClose(restore); };
    const el = deps.el || ((tag, cls, text) => {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined && text !== null) n.textContent = String(text);
      return n;
    });
    const seriesList = Array.isArray(data?.series) ? data.series : [];

    const backdrop = el("div", "lib-modal-backdrop");
    backdrop.addEventListener("mousedown", (e) => {
      if (e.target === backdrop) safeClose(true);
    });

    const card = el("div", "lib-modal-card");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    const titleId = `lib-modal-title-${kind}`;
    card.setAttribute("aria-labelledby", titleId);
    card.addEventListener("keydown", (e) => {
      if (e.key !== "Tab" || typeof card.querySelectorAll !== "function") return;
      const focusables = Array.from(card.querySelectorAll(
        'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])'
      )).filter((n) => n.offsetParent !== null || typeof n.getBoundingClientRect !== "function");
      if (focusables.length === 0) return;
      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    });

    const head = el("div", "lib-modal-head");
    const heading = el("h3", "lib-modal-title", TITLES[kind] || "Library");
    heading.id = titleId;
    const closeBtn = el("button", "btn btn-ghost btn-xs", "×");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close dialog");
    closeBtn.addEventListener("click", () => safeClose(true));
    head.append(heading, closeBtn);

    const form = el("form");
    const body = el("div", "lib-modal-body");
    const errBanner = el("div", "lib-error-banner hidden");
    errBanner.setAttribute("role", "alert");
    const showErr = (msg) => {
      errBanner.textContent = msg;
      errBanner.classList.toggle("hidden", !msg);
    };

    const foot = el("div", "lib-modal-foot");
    const cancelBtn = el("button", "btn btn-ghost btn-xs", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.addEventListener("click", () => safeClose(true));
    const submitBtn = el("button", `btn btn-xs ${kind === "archive" ? "btn-danger-soft" : "btn-primary"}`, "Save");
    submitBtn.type = "submit";
    foot.append(cancelBtn, submitBtn);

    let focusTarget = closeBtn;
    let onSubmit = async () => {};

    if (kind === "new-series") {
      submitBtn.textContent = "Create Series";
      const nameInput = makeInput(el, { placeholder: "e.g. Product Reviews Shorts", required: true });
      const idInput = makeInput(el, { placeholder: "e.g. reviews-shorts", required: true });
      let idTouched = false;
      idInput.addEventListener("input", () => { idTouched = true; });
      nameInput.addEventListener("input", () => { if (!idTouched) idInput.value = slugify(nameInput.value); });
      const descInput = el("textarea", "lib-textarea");
      descInput.placeholder = "Optional series description or format intent...";
      const parentSel = makeSelect(el, [
        { value: "", label: "None (inherits Workspace Base directly)" },
        ...seriesList.map((s) => ({ value: s.id, label: `${s.name} (${s.id})` }))
      ], "");
      body.append(
        makeField(el, "Series Name", nameInput),
        makeField(el, "Series ID (slug)", idInput, "Lowercase letters, numbers, and hyphens."),
        makeField(el, "Extends Parent Series (optional)", parentSel, "Child series inherits parent overrides before applying its own."),
        makeField(el, "Description", descInput),
        errBanner
      );
      focusTarget = nameInput;
      onSubmit = async () => {
        const id = idInput.value.trim();
        const name = nameInput.value.trim();
        if (!name) { showErr("Series name is required."); return; }
        const slugErr = validateSlug(id, "Series ID");
        if (slugErr) { showErr(slugErr); return; }
        const res = await apiJson(deps, "/api/library/series/create", {
          method: "POST",
          body: { id, name, description: descInput.value.trim(), extends: parentSel.value || null }
        });
        if (checkCancelled()) return;
        await refreshLibrary(deps, { force: true });
        if (checkCancelled()) return;
        deps.setStatusText?.(`Created series "${res?.series?.name || name}"`);
        deps.onLibraryChanged?.();
        safeClose(true);
      };
    } else if (kind === "new-video") {
      submitBtn.textContent = "Create Video";
      const titleInput = makeInput(el, { placeholder: "e.g. Episode 04 Launch Review", required: true });
      const idInput = makeInput(el, { placeholder: "e.g. ep04-review", required: true });
      let idTouched = false;
      idInput.addEventListener("input", () => { idTouched = true; });
      titleInput.addEventListener("input", () => { if (!idTouched) idInput.value = slugify(titleInput.value); });
      const seriesSel = makeSelect(
        el,
        seriesList.map((s) => ({ value: s.id, label: `${s.name} (${s.id})` })),
        activeSeries?.id || ""
      );
      const { wrap: selectWrap, cb: selectCb } = makeCheckbox(el, "Switch to this video immediately", true);
      body.append(
        makeField(el, "Video Title", titleInput),
        makeField(el, "Video ID (slug)", idInput, "Lowercase letters, numbers, and hyphens."),
        makeField(el, "Series", seriesSel),
        selectWrap,
        errBanner
      );
      focusTarget = titleInput;
      onSubmit = async () => {
        const id = idInput.value.trim();
        const title = titleInput.value.trim();
        if (!title) { showErr("Video title is required."); return; }
        const slugErr = validateSlug(id, "Video ID");
        if (slugErr) { showErr(slugErr); return; }
        await apiJson(deps, "/api/library/video/create", {
          method: "POST",
          body: { id, seriesId: seriesSel.value || activeSeries?.id, title, select: selectCb.checked }
        });
        if (checkCancelled()) return;
        await refreshLibrary(deps, { force: true });
        if (checkCancelled()) return;
        deps.setStatusText?.(`Created video "${title}"`);
        if (selectCb.checked) deps.onVideoSelected?.({ seriesId: seriesSel.value, videoId: id });
        else deps.onLibraryChanged?.();
        safeClose(true);
      };
    } else if (kind === "spawn-cut") {
      submitBtn.textContent = "Spawn Cut";
      const srcId = activeVideo?.id || "";
      const titleInput = makeInput(el, { value: activeVideo ? `${activeVideo.title} (Short)` : "", required: true });
      const idInput = makeInput(el, { value: activeVideo ? slugify(`${activeVideo.id}-short`) : "", required: true });
      const targetSel = makeSelect(
        el,
        seriesList.map((s) => ({ value: s.id, label: `${s.name} (${s.id})` })),
        activeSeries?.id || ""
      );
      const { wrap: cpScriptWrap, cb: cpScriptCb } = makeCheckbox(el, "Copy draft script (editable independently)", true);
      const { wrap: cpBoardWrap, cb: cpBoardCb } = makeCheckbox(el, "Copy storyboard shots (editable independently)", true);
      const { wrap: selectWrap, cb: selectCb } = makeCheckbox(el, "Switch to spawned cut immediately", true);
      body.append(
        el("div", "lib-info-note", `Source video: ${activeVideo?.title || srcId}. Raw source footage and transcripts are linked read-only via sourceMediaRefs — large media files are never duplicated.`),
        makeField(el, "Target Series", targetSel),
        makeField(el, "New Cut Title", titleInput),
        makeField(el, "New Cut ID (slug)", idInput),
        cpScriptWrap, cpBoardWrap, selectWrap, errBanner
      );
      focusTarget = titleInput;
      onSubmit = async () => {
        const newId = idInput.value.trim();
        const title = titleInput.value.trim();
        if (!srcId) { showErr("Select a source video first."); return; }
        if (!title) { showErr("Cut title is required."); return; }
        const slugErr = validateSlug(newId, "Cut ID");
        if (slugErr) { showErr(slugErr); return; }
        await apiJson(deps, "/api/library/video/spawn-cut", {
          method: "POST",
          body: {
            sourceVideoId: srcId, newId, targetSeriesId: targetSel.value, title,
            copyScript: cpScriptCb.checked, copyStoryboard: cpBoardCb.checked, select: selectCb.checked
          }
        });
        if (checkCancelled()) return;
        await refreshLibrary(deps, { force: true });
        if (checkCancelled()) return;
        deps.setStatusText?.(`Spawned cut "${title}"`);
        if (selectCb.checked) deps.onVideoSelected?.({ seriesId: targetSel.value, videoId: newId });
        else deps.onLibraryChanged?.();
        safeClose(true);
      };
    } else if (kind === "move-video") {
      submitBtn.textContent = "Move Video";
      const candidates = seriesList.filter((s) => s.id !== activeVideo?.seriesId);
      const targetSel = makeSelect(el, candidates.map((s) => ({ value: s.id, label: `${s.name} (${s.id})` })), candidates[0]?.id || "");
      const warnText = activeVideo?.activeJobCount > 0
        ? `This video has ${activeVideo.activeJobCount} running/queued job(s). Move will be rejected (409) until active jobs finish.`
        : "Moves the video folder atomically and updates SQLite paths. Blocked (409) while jobs are running or queued.";
      body.append(
        el("div", activeVideo?.activeJobCount > 0 ? "lib-warn-note" : "lib-info-note", warnText),
        el("div", "mono-dim", `Moving: ${activeVideo?.title || "--"} (from ${activeSeries?.name || activeVideo?.seriesId || "--"})`),
        makeField(el, "Destination Series", targetSel),
        errBanner
      );
      focusTarget = targetSel;
      onSubmit = async () => {
        if (!activeVideo?.id || !targetSel.value) { showErr("Select a destination series."); return; }
        const res = await apiJson(deps, "/api/library/video/move", {
          method: "POST",
          body: { id: activeVideo.id, targetSeriesId: targetSel.value }
        });
        if (checkCancelled()) return;
        await refreshLibrary(deps, { force: true });
        if (checkCancelled()) return;
        deps.setStatusText?.(`Moved "${activeVideo.title}" to ${targetSel.value}`);
        deps.onVideoSelected?.({ seriesId: res?.targetSeriesId || targetSel.value, videoId: activeVideo.id });
        safeClose(true);
      };
    } else if (kind === "archive") {
      submitBtn.textContent = "Confirm Archive";
      const targetSel = makeSelect(el, [
        ...(activeVideo ? [{ value: "video", label: `Video: ${activeVideo.title} (${activeVideo.id})` }] : []),
        ...(activeSeries ? [{ value: "series", label: `Series: ${activeSeries.name} (${activeSeries.id})` }] : [])
      ], activeVideo ? "video" : "series");
      body.append(
        el("div", "lib-warn-note", "Archived items are hidden from the active switcher. Archiving is blocked (409) when jobs are running/queued or if it is the last active item."),
        makeField(el, "Item to Archive", targetSel),
        errBanner
      );
      focusTarget = targetSel;
      onSubmit = async () => {
        if (targetSel.value === "video" && activeVideo) {
          await apiJson(deps, "/api/library/video/archive", { method: "POST", body: { id: activeVideo.id } });
          if (checkCancelled()) return;
          deps.setStatusText?.(`Archived video "${activeVideo.title}"`);
        } else if (targetSel.value === "series" && activeSeries) {
          await apiJson(deps, "/api/library/series/archive", { method: "POST", body: { id: activeSeries.id } });
          if (checkCancelled()) return;
          deps.setStatusText?.(`Archived series "${activeSeries.name}"`);
        } else {
          showErr("Nothing selected to archive.");
          return;
        }
        await refreshLibrary(deps, { force: true });
        if (checkCancelled()) return;
        deps.onLibraryChanged?.();
        safeClose(true);
      };
    }

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      showErr("");
      submitBtn.disabled = true;
      try {
        await onSubmit();
      } catch (err) {
        if (!checkCancelled()) showErr(formatApiError(err));
      } finally {
        if (!checkCancelled()) submitBtn.disabled = false;
      }
    });

    form.append(body, foot);
    card.append(head, form);
    backdrop.append(card);
    return { backdrop, focusTarget };
  }

  window.VctLibraryDialogs = { buildModalController, formatApiError };
})();
