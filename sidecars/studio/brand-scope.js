(function () {
  const VALID_SCOPES = ["workspace", "series", "video"];

  function normalizeScope(rawScope) {
    const clean = typeof rawScope === "string" ? rawScope.trim().toLowerCase() : "";
    return VALID_SCOPES.includes(clean) ? clean : "workspace";
  }

  function defaultEl(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function getSeriesDisplayName(seriesId, libraryCtx) {
    if (!seriesId) return "default";
    if (libraryCtx?.activeSeriesId === seriesId && libraryCtx.activeSeriesName) return libraryCtx.activeSeriesName;
    return seriesId;
  }

  function getVideoDisplayTitle(videoId, libraryCtx) {
    if (!videoId) return "default";
    if (libraryCtx?.activeVideoId === videoId && libraryCtx.activeVideoTitle) return libraryCtx.activeVideoTitle;
    return videoId;
  }

  function getSaveTargetPath(scope, seriesId, videoId) {
    const cleanScope = normalizeScope(scope);
    if (cleanScope === "series") return `.vct/series/${seriesId || "default"}/series.json`;
    if (cleanScope === "video") return `.vct/series/${seriesId || "default"}/videos/${videoId || "default"}/video.json`;
    return ".vct/profile.json";
  }

  function getActiveScopeTag(scope, seriesId, videoId) {
    const cleanScope = normalizeScope(scope);
    if (cleanScope === "series") return `series:${seriesId || "default"}`;
    if (cleanScope === "video") return `video:${videoId || "default"}`;
    return "workspace";
  }

  function formatProvenanceSource(sourceTag, libraryCtx) {
    if (!sourceTag || sourceTag === "workspace") return "Workspace Base";
    if (sourceTag.startsWith("series:")) {
      const sid = sourceTag.slice("series:".length);
      return `Series: ${getSeriesDisplayName(sid, libraryCtx)}`;
    }
    if (sourceTag.startsWith("video:")) {
      const vid = sourceTag.slice("video:".length);
      return `Video: ${getVideoDisplayTitle(vid, libraryCtx)}`;
    }
    return sourceTag;
  }

  function countNestedLeaves(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return 0;
    let count = 0;
    for (const val of Object.values(obj)) {
      if (val && typeof val === "object" && !Array.isArray(val)) {
        const sub = countNestedLeaves(val);
        count += sub > 0 ? sub : 1;
      } else if (val !== undefined) {
        count += 1;
      }
    }
    return count;
  }

  function countAxisOverrides(overridesObj) {
    if (!overridesObj || typeof overridesObj !== "object" || Array.isArray(overridesObj)) return 0;
    return Object.keys(overridesObj).filter((k) => {
      const v = overridesObj[k];
      return v && typeof v === "object" && Object.keys(v).length > 0;
    }).length;
  }

  function summarizeAxisProvenance(provenance, axis, scope, seriesId, videoId, seriesOverrides, videoOverrides) {
    const cleanScope = normalizeScope(scope);
    const activeTag = getActiveScopeTag(cleanScope, seriesId, videoId);
    const axisProv = provenance && typeof provenance[axis] === "object" ? provenance[axis] : null;
    const activeOverrides = cleanScope === "series" ? seriesOverrides : cleanScope === "video" ? videoOverrides : null;
    const hasSparseOverride = Boolean(activeOverrides?.[axis] && Object.keys(activeOverrides[axis]).length > 0);
    const inheritedTags = new Set();
    let overrideCount = 0;
    let totalFields = 0;
    if (axisProv) {
      for (const tag of Object.values(axisProv)) {
        totalFields += 1;
        if (tag === activeTag) overrideCount += 1;
        else if (tag) inheritedTags.add(tag);
      }
    }
    if (overrideCount === 0 && hasSparseOverride) {
      overrideCount = countNestedLeaves(activeOverrides[axis]);
    }
    return {
      hasOverride: cleanScope !== "workspace" && (hasSparseOverride || overrideCount > 0),
      overrideCount,
      totalFields,
      inheritedSources: Array.from(inheritedTags),
      activeTag
    };
  }

  function isFieldOverriddenInScope(provenance, axis, fieldPath, scope, seriesId, videoId) {
    const cleanScope = normalizeScope(scope);
    if (cleanScope === "workspace") return false;
    const tag = provenance?.[axis]?.[fieldPath];
    return tag === getActiveScopeTag(cleanScope, seriesId, videoId);
  }

  function renderScopePillBar(ctx) {
    const el = ctx.el || defaultEl;
    const scope = normalizeScope(ctx.scope);
    const seriesId = ctx.seriesId || ctx.libraryCtx?.targetSeriesId || ctx.libraryCtx?.activeSeriesId || null;
    const videoId = ctx.videoId || ctx.libraryCtx?.targetVideoId || ctx.libraryCtx?.activeVideoId || null;
    const hasSeries = Boolean(seriesId);
    const hasVideo = Boolean(videoId);
    const seriesLabel = hasSeries ? `Series: ${getSeriesDisplayName(seriesId, ctx.libraryCtx)}` : "Series";
    const seriesOverrideAxes = countAxisOverrides(ctx.seriesOverrides);
    const videoOverrideAxes = countAxisOverrides(ctx.videoOverrides);

    const bar = el("div", "brand-scope-bar");
    const top = el("div", "brand-scope-top");

    const group = el("div", "scope-pill-group");
    group.setAttribute("role", "radiogroup");
    group.setAttribute("aria-label", "Profile edit scope");

    const defs = [
      { id: "workspace", label: "Workspace Base", disabled: false, overrideAxes: 0 },
      { id: "series", label: seriesLabel, disabled: !hasSeries, overrideAxes: seriesOverrideAxes },
      { id: "video", label: "This Video", disabled: !hasVideo, overrideAxes: videoOverrideAxes }
    ];

    for (const def of defs) {
      const active = scope === def.id;
      const suffix = def.overrideAxes > 0 ? ` (${def.overrideAxes})` : "";
      const btn = el("button", `scope-pill-btn${active ? " is-active" : ""}`, `${def.label}${suffix}`);
      btn.type = "button";
      btn.disabled = def.disabled;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", active ? "true" : "false");
      btn.title = def.disabled
        ? "Open or select a video in a workspace to edit this scope"
        : `Edit ${getSaveTargetPath(def.id, seriesId, videoId)}`;
      btn.addEventListener("click", () => {
        if (!def.disabled && scope !== def.id) ctx.onChangeScope?.(def.id);
      });
      group.append(btn);
    }

    const targetText = `Target: ${getSaveTargetPath(scope, seriesId, videoId)}`;
    top.append(group, el("span", "scope-save-target", targetText));
    bar.append(top);
    return bar;
  }

  function renderAxisProvenanceBar(ctx) {
    const el = ctx.el || defaultEl;
    const scope = normalizeScope(ctx.scope);
    const seriesId = ctx.seriesId || null;
    const videoId = ctx.videoId || null;
    if (scope === "workspace") return null;

    const summary = summarizeAxisProvenance(
      ctx.provenance, ctx.axis, scope, seriesId, videoId, ctx.seriesOverrides, ctx.videoOverrides
    );
    const bar = el("div", "axis-prov-bar");
    const meta = el("div", "prov-meta-group");

    if (summary.hasOverride) {
      meta.append(el("span", "prov-badge is-overridden", `Overridden (${summary.overrideCount})`));
      if (summary.inheritedSources.length > 0) {
        const names = summary.inheritedSources.map((s) => formatProvenanceSource(s, ctx.libraryCtx)).join(", ");
        meta.append(el("span", "mono-dim", `Other fields from ${names}`));
      }
    } else {
      const inheritedLabel = summary.inheritedSources.length > 0
        ? summary.inheritedSources.map((s) => formatProvenanceSource(s, ctx.libraryCtx)).join(", ")
        : "Workspace Base";
      meta.append(el("span", "prov-badge is-inherited", `Inherited from ${inheritedLabel}`));
    }

    bar.append(meta);
    if (summary.hasOverride && typeof ctx.onResetAxis === "function") {
      const resetBtn = el("button", "prov-reset-btn", "Reset axis");
      resetBtn.type = "button";
      resetBtn.title = `Remove ${ctx.axis} overrides from ${getSaveTargetPath(scope, seriesId, videoId)}`;
      resetBtn.addEventListener("click", () => ctx.onResetAxis(ctx.axis));
      bar.append(resetBtn);
    }
    return bar;
  }

  function renderFieldResetControl(ctx) {
    const el = ctx.el || defaultEl;
    const scope = normalizeScope(ctx.scope);
    if (scope === "workspace") return null;
    const tag = ctx.provenance?.[ctx.axis]?.[ctx.fieldPath];
    if (!tag) return null;
    const isOverridden = isFieldOverriddenInScope(ctx.provenance, ctx.axis, ctx.fieldPath, scope, ctx.seriesId, ctx.videoId);
    if (!isOverridden) {
      return el("span", "prov-badge is-inherited", `from ${formatProvenanceSource(tag, ctx.libraryCtx)}`);
    }
    const btn = el("button", "prov-reset-btn", "Reset");
    btn.type = "button";
    btn.title = `Reset ${ctx.axis}.${ctx.fieldPath} override`;
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      ctx.onResetField?.(ctx.axis, ctx.fieldPath);
    });
    return btn;
  }

  window.VctBrandScope = {
    VALID_SCOPES,
    normalizeScope,
    getSaveTargetPath,
    getSeriesDisplayName,
    getVideoDisplayTitle,
    formatProvenanceSource,
    summarizeAxisProvenance,
    isFieldOverriddenInScope,
    renderScopePillBar,
    renderAxisProvenanceBar,
    renderFieldResetControl
  };
})();
