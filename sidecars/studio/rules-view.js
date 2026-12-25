(function () {
  let editingRuleId = null;
  let draft = null;
  let editError = "";
  let confirmDeleteId = null;
  let copyFallbackRuleId = null;
  const busyRuleIds = new Set();
  let lastItems = [];
  let lastDeps = {};

  function defaultEl(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function getClipboard() {
    if (!window.VctStudioClipboard || typeof window.VctStudioClipboard.createCopyBtn !== "function") {
      throw new Error("VctStudioClipboard must be loaded before rules-view.js");
    }
    return window.VctStudioClipboard;
  }

  function resetRulesUiState() {
    editingRuleId = null;
    draft = null;
    editError = "";
    confirmDeleteId = null;
    copyFallbackRuleId = null;
    busyRuleIds.clear();
  }

  function rerender() {
    renderLearnedRules({ items: lastItems }, lastDeps);
  }

  function createRuleMeta(el, r) {
    const meta = el("div", "rule-meta");
    const scopeCls = r.scope === "global" ? "badge-accent" : r.scope === "series" ? "badge-series" : "badge-ok";
    const scopeLabel = r.scope === "project" ? "workspace" : r.scope === "series" ? `series: ${r.seriesId || "default"}` : r.scope;
    meta.append(
      el("span", `badge ${scopeCls}`, scopeLabel),
      el("span", "mono-dim", r.category || "general")
    );
    if (r.timestampRef) meta.append(el("span", "mono-dim", `@ ${r.timestampRef}`));
    return meta;
  }

  function canMutateRules(deps) {
    return typeof deps?.apiFetch === "function" && typeof deps?.buildUrl === "function";
  }

  async function parseApiResponse(res) {
    if (!res) throw new Error("Rules API unavailable");
    let data = null;
    try { data = await res.json(); } catch { data = null; }
    if (!res.ok) throw new Error(data?.error || `HTTP ${res.status}`);
    return data;
  }

  function hasFallbackInput(row) {
    const children = row?.children || [];
    for (let i = 0; i < children.length; i += 1) {
      const cls = String(children[i]?.className || "");
      if (cls.split(/\s+/).includes("rule-copy-fallback")) return true;
    }
    return false;
  }

  async function saveRuleEdit(r) {
    if (busyRuleIds.has(r.id)) return;
    const currentDeps = lastDeps;
    if (!canMutateRules(currentDeps)) {
      editError = "Editing is unavailable in read-only mode.";
      rerender();
      return;
    }
    const nextText = String(draft?.ruleText ?? "").trim();
    const nextCat = String(draft?.category ?? "").trim().toLowerCase();
    const nextTs = String(draft?.timestampRef ?? "").trim();
    if (!nextText) {
      editError = "Rule text cannot be empty.";
      rerender();
      return;
    }
    if (!nextCat) {
      editError = "Category cannot be empty.";
      rerender();
      return;
    }

    busyRuleIds.add(r.id);
    editError = "";
    rerender();
    try {
      const res = await currentDeps.apiFetch(currentDeps.buildUrl("/api/rules/update"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: r.id,
          scope: r.scope,
          seriesId: r.seriesId || null,
          ruleText: nextText,
          category: nextCat,
          timestampRef: nextTs || null
        })
      });
      const data = await parseApiResponse(res);
      const serverRule = data?.rule && typeof data.rule === "object" ? data.rule : null;
      lastItems = lastItems.map((item) =>
        item.id === r.id
          ? (serverRule || { ...item, ruleText: nextText, category: nextCat, timestampRef: nextTs || null, updatedAt: new Date().toISOString() })
          : item
      );
      editingRuleId = null;
      draft = null;
      editError = "";
      currentDeps.setStatusText?.(`Updated rule #${r.id}`);
      currentDeps.onRefreshRequested?.();
    } catch (err) {
      editError = err?.message || "Failed to save rule update.";
    } finally {
      busyRuleIds.delete(r.id);
      rerender();
    }
  }

  async function deleteRule(r) {
    if (busyRuleIds.has(r.id)) return;
    const currentDeps = lastDeps;
    if (!canMutateRules(currentDeps)) {
      currentDeps.setStatusText?.("Removing rules is unavailable in read-only mode.");
      confirmDeleteId = null;
      rerender();
      return;
    }
    busyRuleIds.add(r.id);
    rerender();
    try {
      const res = await currentDeps.apiFetch(currentDeps.buildUrl("/api/rules/delete"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: r.id, scope: r.scope, seriesId: r.seriesId || null })
      });
      await parseApiResponse(res);
      lastItems = lastItems.filter((item) => item.id !== r.id);
      if (editingRuleId === r.id) {
        editingRuleId = null;
        draft = null;
        editError = "";
      }
      if (copyFallbackRuleId === r.id) copyFallbackRuleId = null;
      confirmDeleteId = null;
      currentDeps.setStatusText?.(`Removed rule #${r.id}`);
      currentDeps.onRefreshRequested?.();
    } catch (err) {
      confirmDeleteId = null;
      currentDeps.setStatusText?.(`Remove failed: ${err?.message || "error"}`);
    } finally {
      busyRuleIds.delete(r.id);
      rerender();
    }
  }

  function buildActionsBar(el, r, deps, isBusy) {
    const actions = el("div", "rule-actions");
    const clipboard = getClipboard();
    const copyBtn = clipboard.createCopyBtn(el, r.ruleText, "Copy", {
      title: "Copy rule text",
      ariaLabel: `Copy rule ${r.id}`,
      onResult: (ok) => {
        const currentDeps = lastDeps;
        if (ok) {
          copyFallbackRuleId = null;
          currentDeps.setStatusText?.(`Copied rule #${r.id}`);
          const mountedRow = findMountedRow(document.getElementById("learned-rules-list"), r.id);
          if (mountedRow && hasFallbackInput(mountedRow)) rerender();
        } else {
          copyFallbackRuleId = r.id;
          currentDeps.setStatusText?.(`Clipboard blocked — select rule #${r.id} text manually.`);
          const mountedRow = findMountedRow(document.getElementById("learned-rules-list"), r.id);
          if (mountedRow && editingRuleId !== r.id) {
            if (!hasFallbackInput(mountedRow)) mountedRow.append(buildCopyFallback(el, r));
          } else {
            rerender();
          }
        }
      }
    });
    actions.append(copyBtn);

    if (canMutateRules(deps)) {
      if (confirmDeleteId === r.id) {
        const confirmGroup = el("div", "rule-confirm-group");
        const confirmBtn = el("button", "btn btn-danger-soft btn-xs", isBusy ? "Removing..." : "Confirm");
        confirmBtn.type = "button";
        confirmBtn.disabled = isBusy;
        confirmBtn.setAttribute("aria-label", `Confirm remove rule ${r.id}`);
        confirmBtn.addEventListener("click", () => deleteRule(r));
        const cancelBtn = el("button", "btn btn-ghost btn-xs", "Cancel");
        cancelBtn.type = "button";
        cancelBtn.disabled = isBusy;
        cancelBtn.addEventListener("click", () => {
          confirmDeleteId = null;
          rerender();
        });
        confirmGroup.addEventListener("keydown", (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            confirmDeleteId = null;
            rerender();
          }
        });
        confirmGroup.append(confirmBtn, cancelBtn);
        actions.append(confirmGroup);
      } else {
        const editBtn = el("button", "btn btn-ghost btn-xs", editingRuleId === r.id ? "Editing" : "Edit");
        editBtn.type = "button";
        editBtn.disabled = isBusy || editingRuleId === r.id;
        editBtn.setAttribute("aria-label", `Edit rule ${r.id}`);
        editBtn.addEventListener("click", () => {
          editingRuleId = r.id;
          confirmDeleteId = null;
          copyFallbackRuleId = null;
          editError = "";
          draft = {
            ruleText: String(r.ruleText || ""),
            category: String(r.category || "general"),
            timestampRef: String(r.timestampRef || "")
          };
          rerender();
        });
        const delBtn = el("button", "btn btn-ghost btn-xs", "Delete");
        delBtn.type = "button";
        delBtn.disabled = isBusy;
        delBtn.setAttribute("aria-label", `Delete rule ${r.id}`);
        delBtn.addEventListener("click", () => {
          confirmDeleteId = r.id;
          rerender();
        });
        actions.append(editBtn, delBtn);
      }
    }
    return actions;
  }

  function buildCopyFallback(el, r) {
    const wrap = el("div", "rule-copy-fallback");
    const input = el("input", "note-input rule-copy-input");
    input.type = "text";
    input.readOnly = true;
    input.value = String(r.ruleText || "");
    input.setAttribute("aria-label", `Selectable text for rule ${r.id}`);
    input.addEventListener("focus", () => {
      if (typeof input.select === "function") input.select();
    });
    const closeBtn = el("button", "btn btn-ghost btn-xs", "Dismiss");
    closeBtn.type = "button";
    closeBtn.addEventListener("click", () => {
      copyFallbackRuleId = null;
      rerender();
    });
    wrap.append(input, closeBtn);
    return wrap;
  }

  function buildEditForm(el, r, deps, isBusy) {
    const form = el("form", "rule-edit-form");
    form.setAttribute("data-rule-edit-id", String(r.id));

    const textArea = el("textarea", "note-input rule-edit-textarea");
    textArea.rows = 2;
    textArea.value = String(draft?.ruleText ?? r.ruleText ?? "");
    textArea.disabled = isBusy;
    textArea.placeholder = "Editing rule text";
    textArea.setAttribute("aria-label", `Rule text for rule ${r.id}`);
    textArea.addEventListener("input", () => {
      if (!draft) draft = { ruleText: "", category: "", timestampRef: "" };
      draft.ruleText = textArea.value;
    });

    const metaRow = el("div", "rule-edit-meta");
    const catInput = el("input", "note-input rule-edit-category");
    catInput.type = "text";
    catInput.value = String(draft?.category ?? r.category ?? "general");
    catInput.disabled = isBusy;
    catInput.placeholder = "category";
    catInput.setAttribute("aria-label", `Category for rule ${r.id}`);
    catInput.addEventListener("input", () => {
      if (!draft) draft = { ruleText: "", category: "", timestampRef: "" };
      draft.category = catInput.value;
    });

    const tsInput = el("input", "note-input rule-edit-ts");
    tsInput.type = "text";
    tsInput.value = String(draft?.timestampRef ?? r.timestampRef ?? "");
    tsInput.disabled = isBusy;
    tsInput.placeholder = "timestamp (optional)";
    tsInput.setAttribute("aria-label", `Timestamp reference for rule ${r.id}`);
    tsInput.addEventListener("input", () => {
      if (!draft) draft = { ruleText: "", category: "", timestampRef: "" };
      draft.timestampRef = tsInput.value;
    });
    metaRow.append(catInput, tsInput);

    const onKeyDown = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        editingRuleId = null;
        draft = null;
        editError = "";
        rerender();
      } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        e.stopPropagation();
        saveRuleEdit(r);
      }
    };
    form.addEventListener("keydown", onKeyDown);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      saveRuleEdit(r);
    });

    form.append(textArea, metaRow);
    if (editError) {
      const errBanner = el("div", "rule-inline-error", editError);
      errBanner.setAttribute("role", "alert");
      form.append(errBanner);
    }

    const editActions = el("div", "rule-edit-actions");
    const saveBtn = el("button", "btn btn-primary btn-xs", isBusy ? "Saving..." : "Save");
    saveBtn.type = "submit";
    saveBtn.disabled = isBusy;
    const cancelBtn = el("button", "btn btn-ghost btn-xs", "Cancel");
    cancelBtn.type = "button";
    cancelBtn.disabled = isBusy;
    cancelBtn.addEventListener("click", () => {
      editingRuleId = null;
      draft = null;
      editError = "";
      rerender();
    });
    editActions.append(saveBtn, cancelBtn);
    form.append(editActions);
    return form;
  }

  function findMountedRow(list, ruleId) {
    const children = list?.children || [];
    for (let i = 0; i < children.length; i += 1) {
      const child = children[i];
      if (typeof child?.getAttribute === "function" && child.getAttribute("data-rule-id") === String(ruleId)) {
        return child;
      }
    }
    return null;
  }

  function buildRuleRow(el, r, deps) {
    const isBusy = busyRuleIds.has(r.id);
    const row = el("div", `rule-row${editingRuleId === r.id ? " is-editing" : ""}`);
    row.setAttribute("data-rule-id", String(r.id));
    const head = el("div", "rule-head");
    head.append(createRuleMeta(el, r), buildActionsBar(el, r, deps, isBusy));
    row.append(head);
    if (editingRuleId === r.id) {
      row.append(buildEditForm(el, r, deps, isBusy));
    } else {
      row.append(el("div", "rule-text", r.ruleText));
      if (copyFallbackRuleId === r.id) {
        row.append(buildCopyFallback(el, r));
      }
    }
    return row;
  }

  /**
   * Render Learned Editing Rules with Copy, inline Edit, and inline Delete controls.
   */
  function renderLearnedRules(learnedRules, deps = {}) {
    const el = deps.el || defaultEl;
    lastDeps = deps;
    const pill = document.getElementById("rules-count-pill");
    const list = document.getElementById("learned-rules-list");
    if (!pill || !list) return;
    const rules = Array.isArray(learnedRules?.items) ? learnedRules.items : [];
    lastItems = rules;

    if (editingRuleId !== null && !rules.some((r) => r.id === editingRuleId)) {
      const vanishedId = editingRuleId;
      editingRuleId = null;
      draft = null;
      editError = "";
      deps.setStatusText?.(`Rule #${vanishedId} was removed externally.`);
    }
    if (confirmDeleteId !== null && !rules.some((r) => r.id === confirmDeleteId)) {
      confirmDeleteId = null;
    }
    if (copyFallbackRuleId !== null && !rules.some((r) => r.id === copyFallbackRuleId)) {
      copyFallbackRuleId = null;
    }

    pill.textContent = `${rules.length} rule${rules.length === 1 ? "" : "s"}`;
    if (rules.length === 0) {
      list.replaceChildren(el("div", "empty-note", "No learned editing rules recorded yet."));
      return;
    }

    const activeEl = typeof document !== "undefined" ? document.activeElement : null;
    const preservedRow = editingRuleId !== null && !busyRuleIds.has(editingRuleId)
      ? findMountedRow(list, editingRuleId)
      : null;
    const keepMounted = Boolean(
      preservedRow &&
      activeEl &&
      typeof preservedRow.contains === "function" &&
      preservedRow.contains(activeEl)
    );

    list.replaceChildren(
      ...rules.map((r) => (keepMounted && r.id === editingRuleId ? preservedRow : buildRuleRow(el, r, deps)))
    );
  }

  window.VctStudioRules = {
    renderLearnedRules,
    resetRulesUiState
  };
})();
