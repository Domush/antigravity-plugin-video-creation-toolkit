(function () {
  const AUDIENCE_OPTIONS = [
    { id: "end-users", label: "End-Users", desc: "Everyday value, plain language" },
    { id: "general-public", label: "General Public", desc: "Accessible analogies, zero jargon" },
    { id: "technical", label: "Technical", desc: "Accurate engineering workflows" },
    { id: "experts", label: "Experts", desc: "Dense specialist precision" }
  ];

  const SFX_SLIDERS = [
    { key: "ambienceDb", label: "Ambience" },
    { key: "transitionDb", label: "Transition" },
    { key: "accentDb", label: "Accent" },
    { key: "bgmDuckDb", label: "BGM Duck" }
  ];

  function renderEditorialPanel(ctx) {
    const {
      el, axes, profile, uiState, buildUrl, onRerender,
      onProfileUpdate, onSelectVoice, provCtx = null
    } = ctx;
    const root = el("div", "stack-sm");
    const axisProvBar = provCtx && window.VctBrandScope?.renderAxisProvenanceBar?.({ ...provCtx, el, axis: "editorial" });
    if (axisProvBar) root.append(axisProvBar);
    const scopeHelper = provCtx ? window.VctBrandScope : null;
    const mkFieldLabel = (text, fieldPath) => {
      const row = el("span", "prov-field-row");
      row.append(el("span", null, text));
      const ctrl = scopeHelper?.renderFieldResetControl?.({ ...provCtx, el, axis: "editorial", fieldPath });
      if (ctrl) row.append(ctrl);
      return row;
    };
    const ed = profile?.editorial || {};
    const sc = ed.script || {};
    const vo = ed.voiceover || {};
    const pa = ed.pacing || {};
    const sfx = ed.sfx || {};

    if (!profile) {
      root.append(el("div", "empty-note", "Select a Bundle first to configure Voice & Editorial settings."));
      return root;
    }

    const patchEditorial = (patch) => onProfileUpdate({ axis: "editorial", patch });

    // 1. Editorial Presets quick selector
    const presetBox = el("div", "ed-section");
    presetBox.append(el("span", "spec-label", "Editorial Preset"));
    const presetRow = el("div", "cfg-filter-row");
    for (const preset of axes?.editorials || []) {
      const btn = el("button", `cfg-chip${ed.id === preset.id ? " is-active" : ""}`, preset.name || preset.id);
      btn.type = "button";
      btn.title = preset.description || "";
      btn.addEventListener("click", () => onProfileUpdate({ axis: "editorial", presetId: preset.id, replace: true }));
      presetRow.append(btn);
    }
    presetBox.append(presetRow);
    root.append(presetBox);

    // 2. Audience Selector Cards
    const audBox = el("div", "ed-section");
    const audLabel = mkFieldLabel("Target Audience", "script.targetAudience");
    audLabel.classList.add("spec-label");
    audBox.append(audLabel);
    const audGrid = el("div", "axis-grid-compact");
    for (const aud of AUDIENCE_OPTIONS) {
      const card = el("button", `axis-card${sc.targetAudience === aud.id ? " is-selected" : ""}`);
      card.type = "button";
      card.append(el("div", "axis-card-title", aud.label), el("div", "axis-card-desc", aud.desc));
      card.addEventListener("click", () => patchEditorial({ script: { targetAudience: aud.id } }));
      audGrid.append(card);
    }
    audBox.append(audGrid);
    root.append(audBox);

    // 3. Language, Tone, Style, Detail, Hook, WPM
    const scriptBox = el("div", "ed-section");
    scriptBox.append(el("span", "spec-label", "Script & Register"));
    const grid = el("div", "ed-form-grid");

    const addTextField = (label, value, onCommit, opts = {}) => {
      const field = el("label", "ed-field");
      field.append(opts.fieldPath ? mkFieldLabel(label, opts.fieldPath) : el("span", null, label));
      const input = el("input", "cfg-input");
      input.type = opts.type || "text";
      if (opts.min !== undefined) input.min = String(opts.min);
      if (opts.max !== undefined) input.max = String(opts.max);
      if (opts.step !== undefined) input.step = String(opts.step);
      input.value = value ?? "";
      input.addEventListener("change", () => onCommit(input.value));
      field.append(input);
      grid.append(field);
    };

    const scriptErrEl = el("div", "cfg-inline-err hidden");
    const showScriptErr = (msg) => { scriptErrEl.textContent = msg; scriptErrEl.classList.toggle("hidden", !msg); };
    const BCP47_RE = /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/;

    addTextField("Language (BCP-47)", sc.language || "en", (v) => {
      const clean = v.trim();
      if (!BCP47_RE.test(clean)) { showScriptErr("Language must be a valid BCP-47 tag (e.g. en, en-US, ja, es)."); return; }
      showScriptErr(""); patchEditorial({ script: { language: clean } });
    }, { fieldPath: "script.language" });
    addTextField("Tone", sc.tone || "", (v) => {
      if (!v.trim()) { showScriptErr("Tone cannot be empty."); return; }
      showScriptErr(""); patchEditorial({ script: { tone: v.trim() } });
    }, { fieldPath: "script.tone" });
    addTextField("Style", sc.style || "", (v) => {
      if (!v.trim()) { showScriptErr("Style cannot be empty."); return; }
      showScriptErr(""); patchEditorial({ script: { style: v.trim() } });
    }, { fieldPath: "script.style" });
    addTextField("Detail Level", sc.detailLevel || "", (v) => {
      if (!v.trim()) { showScriptErr("Detail Level cannot be empty."); return; }
      showScriptErr(""); patchEditorial({ script: { detailLevel: v.trim() } });
    }, { fieldPath: "script.detailLevel" });
    addTextField("Hook Style", sc.hookStyle || "", (v) => {
      if (!v.trim()) { showScriptErr("Hook Style cannot be empty."); return; }
      showScriptErr(""); patchEditorial({ script: { hookStyle: v.trim() } });
    }, { fieldPath: "script.hookStyle" });
    addTextField("Target WPM", sc.targetWpm ?? 150, (v) => {
      const n = Number(v);
      if (!Number.isFinite(n) || n < 60 || n > 320) { showScriptErr("Target WPM must be between 60 and 320."); return; }
      showScriptErr(""); patchEditorial({ script: { targetWpm: n } });
    }, { type: "number", min: 60, max: 320, step: 5, fieldPath: "script.targetWpm" });

    scriptBox.append(grid, scriptErrEl);

    const instrLabel = el("label", "ed-field");
    instrLabel.append(mkFieldLabel("Writing Instructions", "script.instructions"));
    const instrTa = el("textarea", "cfg-textarea");
    instrTa.value = sc.instructions || "";
    instrTa.addEventListener("change", () => {
      if (!instrTa.value.trim()) { showScriptErr("Writing instructions cannot be empty."); return; }
      showScriptErr(""); patchEditorial({ script: { instructions: instrTa.value.trim() } });
    });
    instrLabel.append(instrTa);
    scriptBox.append(instrLabel);

    // Forbidden Phrases Tag Editor
    const phrasesWrap = el("div", "stack-xs");
    const phrasesLabel = mkFieldLabel("Forbidden Phrases", "script.forbiddenPhrases");
    phrasesLabel.classList.add("spec-label");
    phrasesWrap.append(phrasesLabel);
    const chipsRow = el("div", "phrase-chips");
    const phrases = Array.isArray(sc.forbiddenPhrases) ? sc.forbiddenPhrases : [];
    for (const phrase of phrases) {
      const chip = el("span", "phrase-chip");
      chip.append(el("span", null, phrase));
      const rm = el("button", "phrase-chip-rm", "×");
      rm.type = "button";
      rm.title = `Remove "${phrase}"`;
      rm.addEventListener("click", () => {
        patchEditorial({ script: { forbiddenPhrases: phrases.filter((p) => p !== phrase) } });
      });
      chip.append(rm);
      chipsRow.append(chip);
    }
    if (phrases.length === 0) chipsRow.append(el("span", "mono-dim", "None set."));
    const addPhraseForm = el("form", "cfg-toolbar");
    const addInput = el("input", "cfg-input cfg-search");
    addInput.type = "text";
    addInput.placeholder = "Add forbidden phrase and press Enter...";
    const addBtn = el("button", "btn btn-ghost btn-xs", "Add");
    addBtn.type = "submit";
    addPhraseForm.addEventListener("submit", (e) => {
      e.preventDefault();
      const val = addInput.value.trim();
      if (!val) { showScriptErr("Enter a non-empty phrase before adding."); return; }
      if (phrases.some((p) => p.toLowerCase() === val.toLowerCase())) { showScriptErr(`"${val}" is already in Forbidden Phrases.`); return; }
      showScriptErr("");
      patchEditorial({ script: { forbiddenPhrases: [...phrases, val] } });
      addInput.value = "";
    });
    addPhraseForm.append(addInput, addBtn);
    phrasesWrap.append(chipsRow, addPhraseForm);
    scriptBox.append(phrasesWrap);
    root.append(scriptBox);

    // 4. Voice Selector + Audition Playback
    const voiceBox = el("div", "ed-section");
    const voiceLabel = mkFieldLabel("Voice Library & Audition", "voiceover.voiceName");
    voiceLabel.classList.add("spec-label");
    voiceBox.append(voiceLabel);
    if (scopeHelper?.isFieldOverriddenInScope) {
      const extraVoFields = ["voiceover.referenceAudio", "voiceover.referenceText", "voiceover.speed", "voiceover.pauseBetweenSegmentsMs", "voiceover.backend", "voiceover.quantization", "voiceover.autoTranscribe"];
      const overriddenVo = extraVoFields.filter((fp) => scopeHelper.isFieldOverriddenInScope(provCtx.provenance, "editorial", fp, provCtx.scope, provCtx.seriesId, provCtx.videoId));
      if (overriddenVo.length > 0) {
        const voResetRow = el("div", "prov-meta-group");
        for (const fp of overriddenVo) {
          const ctrl = scopeHelper.renderFieldResetControl?.({ ...provCtx, el, axis: "editorial", fieldPath: fp });
          if (ctrl) voResetRow.append(el("span", "mono-dim", fp.replace("voiceover.", "")), ctrl);
        }
        voiceBox.append(voResetRow);
      }
    }
    const voices = Array.isArray(axes?.voices) ? axes.voices : [];
    if (voices.length === 0) {
      voiceBox.append(el("div", "empty-note", "No voice profiles found."));
    } else {
      for (const v of voices) {
        const isActive = (vo.voiceName || "").toLowerCase() === v.id.toLowerCase();
        const row = el("div", "voice-row");
        const info = el("div", "note-row-main");
        const meta = el("div", "note-row-meta");
        meta.append(
          el("span", "axis-card-title", v.name),
          el("span", `badge ${v.ready ? "badge-ok" : "badge-muted"}`, v.ready ? "locked ref" : "preset"),
          el("span", "mono-dim", `${v.recommendedWpm ?? 150} wpm`)
        );
        info.append(meta, el("div", "mono-dim", v.tone || v.archetype || ""));
        const actions = el("div", "voice-actions");
        const hasAudio = Boolean(v.hasAuditionAudio);
        const auditionBtn = el("button", "btn btn-ghost btn-xs", uiState.auditionVoiceId === v.id ? "Hide Sample" : "Audition");
        auditionBtn.type = "button";
        auditionBtn.disabled = !hasAudio;
        auditionBtn.title = hasAudio ? "Play real voice sample from disk" : "No sample audio file on disk for this preset";
        auditionBtn.addEventListener("click", () => {
          uiState.auditionVoiceId = uiState.auditionVoiceId === v.id ? null : v.id;
          onRerender();
        });
        const useBtn = el("button", `btn btn-xs ${isActive ? "btn-ok-soft" : "btn-primary"}`, isActive ? "Active" : "Use");
        useBtn.type = "button";
        useBtn.disabled = isActive;
        useBtn.addEventListener("click", () => onSelectVoice(v.id, v.name));
        actions.append(auditionBtn, useBtn);
        row.append(info, actions);
        if (hasAudio && uiState.auditionVoiceId === v.id) {
          const audio = document.createElement("audio");
          audio.className = "voice-audio-preview";
          audio.controls = true;
          audio.preload = "metadata";
          audio.src = buildUrl("/api/voices/audition", { voiceId: v.id });
          const audioErr = el("div", "cfg-inline-err hidden");
          audio.addEventListener("error", () => {
            audioErr.textContent = `Unable to load audition sample for "${v.name}".`;
            audioErr.classList.remove("hidden");
          });
          row.append(audio, audioErr);
        }
        voiceBox.append(row);
      }
    }
    root.append(voiceBox);

    // 5. Pacing Controls
    const paceBox = el("div", "ed-section");
    paceBox.append(el("span", "spec-label", "Pacing"));
    const pGrid = el("div", "ed-form-grid");
    const paceErrEl = el("div", "cfg-inline-err hidden");
    const showPaceErr = (msg) => { paceErrEl.textContent = msg; paceErrEl.classList.toggle("hidden", !msg); };
    const addPaceNum = (label, key, min, max, step) => {
      const field = el("label", "ed-field");
      field.append(mkFieldLabel(label, `pacing.${key}`));
      const inp = el("input", "cfg-input");
      inp.type = "number"; inp.min = String(min); inp.max = String(max); inp.step = String(step);
      inp.value = pa[key] ?? "";
      inp.addEventListener("change", () => {
        const n = Number(inp.value);
        if (!Number.isFinite(n) || n < min || n > max) { showPaceErr(`${label} must be between ${min} and ${max}.`); return; }
        showPaceErr(""); patchEditorial({ pacing: { [key]: n } });
      });
      field.append(inp);
      pGrid.append(field);
    };
    addPaceNum("Max Shot (sec)", "maxShotSeconds", 0.5, 120, 0.5);
    addPaceNum("Cut Silence (ms)", "cutOnSilenceMs", 0, 10000, 50);
    paceBox.append(pGrid, paceErrEl);
    const checks = el("div", "ed-check-row");
    for (const [label, key] of [["Zoom on emphasis", "zoomOnEmphasis"], ["Beat sync cuts", "beatSync"]]) {
      const lbl = el("label", "ed-check");
      const cb = document.createElement("input");
      cb.type = "checkbox";
      cb.checked = Boolean(pa[key]);
      cb.addEventListener("change", () => patchEditorial({ pacing: { [key]: cb.checked } }));
      lbl.append(cb, el("span", null, label));
      const ctrl = scopeHelper?.renderFieldResetControl?.({ ...provCtx, el, axis: "editorial", fieldPath: `pacing.${key}` });
      if (ctrl) lbl.append(ctrl);
      checks.append(lbl);
    }
    paceBox.append(checks);
    root.append(paceBox);

    // 6. Canonical SFX Mix Sliders
    const sfxBox = el("div", "ed-section");
    const sfxHead = el("div", "axis-card-head");
    sfxHead.append(el("span", "spec-label", "SFX Mix (dB)"));
    const packWrap = el("div", "prov-meta-group");
    const packInput = el("input", "cfg-input");
    packInput.type = "text";
    packInput.placeholder = "SFX pack";
    packInput.value = sfx.pack || "default";
    packInput.addEventListener("change", () => {
      if (packInput.value.trim()) patchEditorial({ sfx: { pack: packInput.value.trim() } });
    });
    packWrap.append(packInput);
    const packReset = scopeHelper?.renderFieldResetControl?.({ ...provCtx, el, axis: "editorial", fieldPath: "sfx.pack" });
    if (packReset) packWrap.append(packReset);
    sfxHead.append(packWrap);
    sfxBox.append(sfxHead);
    for (const spec of SFX_SLIDERS) {
      const row = el("div", "sfx-slider-row");
      const rawVal = sfx[spec.key];
      const parsedVal = rawVal !== null && rawVal !== undefined && rawVal !== "" ? Number(rawVal) : NaN;
      const valNum = Number.isFinite(parsedVal) ? parsedVal : -20;
      const readout = el("span", "sfx-db-val", `${valNum} dB`);
      const range = el("input", "sfx-range");
      range.type = "range"; range.min = "-60"; range.max = "0"; range.step = "1";
      range.value = String(valNum);
      range.addEventListener("input", () => { readout.textContent = `${range.value} dB`; });
      range.addEventListener("change", () => patchEditorial({ sfx: { [spec.key]: Number(range.value) } }));
      row.append(mkFieldLabel(spec.label, `sfx.${spec.key}`), range, readout);
      sfxBox.append(row);
    }
    root.append(sfxBox);

    return root;
  }

  window.VctBrandEditorialPanel = { renderEditorialPanel };
})();
