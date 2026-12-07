(function () {
  let activeMasterSrc = null;
  let activeMasterAudio = null;
  const activeSegmentAudios = new Map();

  function defaultEl(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function disposeAudioElement(audioEl) {
    if (!audioEl) return;
    try {
      audioEl.pause();
    } catch {
      // Ignore media pause errors
    }
    audioEl.removeAttribute("src");
    if (typeof audioEl.load === "function") {
      audioEl.load();
    }
  }

  function createOrReuseAudio(src, className, id, existingSrc, existingEl, el, bindMediaSource, rawMediaUrl) {
    if (existingEl && existingSrc === src) {
      return existingEl;
    }
    disposeAudioElement(existingEl);
    const audio = el("audio", className);
    if (id) audio.id = id;
    audio.setAttribute("controls", "");
    audio.setAttribute("preload", "metadata");
    if (typeof bindMediaSource === "function" && rawMediaUrl) {
      bindMediaSource(audio, rawMediaUrl);
    } else {
      audio.src = src;
    }
    return audio;
  }

  function resetAudioState() {
    disposeAudioElement(activeMasterAudio);
    activeMasterAudio = null;
    activeMasterSrc = null;
    for (const entry of activeSegmentAudios.values()) {
      disposeAudioElement(entry.el);
    }
    activeSegmentAudios.clear();
  }

  function renderBrandInstructions(container, brandScript, voiceover, el) {
    const nodes = [];
    const bs = brandScript && typeof brandScript === "object" ? brandScript : {};
    const specs = [
      ["Tone", bs.tone],
      ["Style", bs.style],
      ["Detail", bs.detailLevel],
      ["Target WPM", bs.targetWpm !== undefined && bs.targetWpm !== null ? `${bs.targetWpm} wpm` : null],
      ["Hook Style", bs.hookStyle],
      ["Audience", bs.targetAudience]
    ].filter(([, val]) => val !== undefined && val !== null && String(val).trim() !== "");

    if (specs.length > 0) {
      const grid = el("div", "specs-grid");
      for (const [label, value] of specs) {
        const box = el("div", "spec-box");
        box.append(el("div", "spec-label", label), el("div", "spec-val", String(value)));
        grid.append(box);
      }
      nodes.push(grid);
    }

    if (typeof bs.instructions === "string" && bs.instructions.trim()) {
      const box = el("div", "brand-instructions-box");
      box.append(el("div", "spec-label", "Script Instructions"), el("div", "segment-text", bs.instructions.trim()));
      nodes.push(box);
    }

    if (Array.isArray(bs.forbiddenPhrases) && bs.forbiddenPhrases.length > 0) {
      const row = el("div", "rule-meta");
      row.append(el("span", "spec-label", "Forbidden:"));
      for (const phrase of bs.forbiddenPhrases.slice(0, 12)) {
        row.append(el("span", "pill pill-warn", phrase));
      }
      nodes.push(row);
    }

    const voBadges = el("div", "rule-meta");
    const quantization = voiceover?.quantization || "auto";
    const backend = voiceover?.backend || "auto";
    voBadges.append(
      el("span", "pill pill-accent pill-mono", `Quant: ${quantization}`),
      el("span", "pill pill-mono", `Backend: ${backend}`)
    );
    if (voiceover?.speed !== undefined && voiceover?.speed !== null) {
      voBadges.append(el("span", "pill pill-mono", `${voiceover.speed}x`));
    }
    if (voiceover?.targetLufs !== undefined && voiceover?.targetLufs !== null) {
      voBadges.append(el("span", "pill pill-mono", `${voiceover.targetLufs} LUFS`));
    }
    if (voiceover?.cloning?.enabled) {
      const cloneLabel = voiceover.cloning.voiceName
        ? `Voice Clone: ${voiceover.cloning.voiceName}`
        : `Voice Clone: ${voiceover.cloning.referenceAudio}`;
      const clonePill = el("span", "pill pill-ok", cloneLabel);
      if (voiceover.cloning.referenceAudio) {
        clonePill.title = `${voiceover.cloning.referenceAudio}`;
      }
      voBadges.append(clonePill);
    } else if (voiceover?.cloning?.voiceName) {
      voBadges.append(el("span", "pill pill-muted", `Voice: ${voiceover.cloning.voiceName}`));
    }
    nodes.push(voBadges);

    container.replaceChildren(...nodes);
  }

  function renderMasterVoiceover(container, voiceover, buildMediaSrc, bindMediaSource, el) {
    const masterSrc = voiceover?.masterAudioUrl ? buildMediaSrc(voiceover.masterAudioUrl) : "";
    const nodes = [];

    if (masterSrc) {
      activeMasterAudio = createOrReuseAudio(
        masterSrc,
        "audio-player",
        "voiceover-master-player",
        activeMasterSrc,
        activeMasterAudio,
        el,
        bindMediaSource,
        voiceover.masterAudioUrl
      );
      activeMasterSrc = masterSrc;

      const metaRow = el("div", "featured-video-meta");
      const durText =
        voiceover.totalDurationSec !== null && voiceover.totalDurationSec !== undefined
          ? `${voiceover.totalDurationSec}s`
          : "--";
      const srText = voiceover.sampleRate ? `${voiceover.sampleRate} Hz` : "--";
      metaRow.append(
        el("strong", null, "Master Voiceover (voiceover.wav)"),
        el("span", "meta-text", `${durText} · ${srText} · ${voiceover.targetLufs ?? -16} LUFS`)
      );
      nodes.push(metaRow, activeMasterAudio);
    } else {
      disposeAudioElement(activeMasterAudio);
      activeMasterAudio = null;
      activeMasterSrc = null;
      if (voiceover?.error) {
        nodes.push(el("div", "empty-note", `Voiceover manifest error: ${voiceover.error}`));
      }
    }

    if (voiceover?.captionsPreview) {
      const capWrap = el("div", "stack-sm");
      capWrap.append(
        el("div", "spec-label", "Captions Preview (captions.srt)"),
        el("pre", "captions-preview", voiceover.captionsPreview)
      );
      nodes.push(capWrap);
    }

    container.classList.toggle("hidden", nodes.length === 0);
    container.replaceChildren(...nodes);
  }

  function resolveMergedSegments(script, voiceover) {
    const scriptSegs = Array.isArray(script?.segments) ? script.segments : [];
    const voSegs = Array.isArray(voiceover?.segments) ? voiceover.segments : [];
    if (scriptSegs.length > 0) {
      return scriptSegs;
    }
    return voSegs.map((v, idx) => ({
      index: v.index ?? idx + 1,
      id: v.id || `seg_${String(idx + 1).padStart(2, "0")}`,
      title: v.title || `Segment ${idx + 1}`,
      text: "",
      visualCue: "",
      shotKind: "voiceover",
      durationSec: v.durationSec,
      estimatedDurationSec: v.durationSec,
      actualDurationSec: v.durationSec,
      stale: false,
      cached: v.cached,
      audioUrl: v.audioUrl || null
    }));
  }

  function getSegmentStatus(seg) {
    if (seg.stale) return { label: "stale", cls: "pill-warn" };
    if (seg.audioUrl) {
      return seg.cached ? { label: "cached", cls: "pill-muted" } : { label: "synthesized", cls: "pill-ok" };
    }
    return { label: "pending", cls: "pill-muted" };
  }

  function renderScriptAndVoiceover({ brandSystem, script, voiceover } = {}, deps = {}) {
    const el = deps.el || defaultEl;
    const buildMediaSrc = deps.buildMediaSrc || ((u) => u || "");
    const bindMediaSource = deps.bindMediaSource || null;

    const summaryPill = document.getElementById("script-summary-pill");
    const modelPill = document.getElementById("voiceover-model-pill");
    const stalePill = document.getElementById("script-stale-pill");
    const instructionsEl = document.getElementById("script-brand-instructions");
    const masterEl = document.getElementById("voiceover-master-box");
    const segmentsEl = document.getElementById("script-segments-list");
    if (!summaryPill || !modelPill || !stalePill || !instructionsEl || !masterEl || !segmentsEl) return;

    const segs = resolveMergedSegments(script, voiceover);
    if (script?.exists) {
      const wpmText = script.targetWpm ? ` @ ${script.targetWpm} WPM` : "";
      summaryPill.textContent = `${script.segmentCount ?? segs.length} segs · ${script.totalWordCount ?? 0} words · ${script.totalDurationSec ?? 0}s${wpmText}`;
      summaryPill.className = "pill pill-mono pill-ok";
    } else if (segs.length > 0) {
      summaryPill.textContent = `${segs.length} voiceover segment${segs.length === 1 ? "" : "s"}`;
      summaryPill.className = "pill pill-mono pill-accent";
    } else {
      summaryPill.textContent = script?.error ? "Script Error" : "No script";
      summaryPill.className = `pill pill-mono ${script?.error ? "pill-err" : "pill-muted"}`;
    }

    const voQuant = voiceover?.quantization || brandSystem?.brand?.voiceover?.quantization || "auto";
    const voBackend = voiceover?.backend || brandSystem?.brand?.voiceover?.backend || "auto";
    modelPill.textContent = `${voQuant} · ${voBackend}`;
    modelPill.className = voiceover?.exists ? "pill pill-accent pill-mono" : "pill pill-muted pill-mono";

    const staleCount = Number(script?.staleCount || 0);
    stalePill.textContent = `${staleCount} stale`;
    stalePill.classList.toggle("hidden", staleCount <= 0);
    if (staleCount > 0) {
      stalePill.className = "pill pill-warn";
    }

    renderBrandInstructions(instructionsEl, brandSystem?.brand?.script, voiceover, el);
    renderMasterVoiceover(masterEl, voiceover, buildMediaSrc, bindMediaSource, el);

    const activeKeys = new Set();
    if (segs.length === 0) {
      for (const entry of activeSegmentAudios.values()) {
        disposeAudioElement(entry.el);
      }
      activeSegmentAudios.clear();
      segmentsEl.replaceChildren(
        el(
          "div",
          "empty-note",
          script?.error
            ? `Script error: ${script.error}`
            : "No .vct/script.json or voiceover segments yet. Run vct_script and vct_voiceover to populate."
        )
      );
      return;
    }

    const cards = segs.map((seg, idx) => {
      const segKey = seg.id || `seg_${idx + 1}`;
      activeKeys.add(segKey);

      const card = el("div", "segment-card");
      const head = el("div", "shot-head");
      head.append(
        el("span", "shot-title", `#${seg.index ?? idx + 1} ${seg.title || segKey}`),
        el("span", "pill pill-mono", `${seg.actualDurationSec ?? seg.estimatedDurationSec ?? "--"}s`)
      );

      const badgeRow = el("div", "rule-meta");
      const status = getSegmentStatus(seg);
      badgeRow.append(
        el("span", `pill ${status.cls}`, status.label),
        el("span", "pill pill-mono", seg.shotKind || "scene")
      );
      card.append(head, badgeRow);

      if (seg.text) {
        card.append(el("div", "segment-text", seg.text));
      }
      if (seg.visualCue) {
        card.append(el("div", "segment-cue", `Visual cue: ${seg.visualCue}`));
      }

      const segSrc = seg.audioUrl ? buildMediaSrc(seg.audioUrl) : "";
      if (segSrc) {
        const prev = activeSegmentAudios.get(segKey);
        const audioEl = createOrReuseAudio(
          segSrc,
          "audio-player segment-audio-player",
          null,
          prev?.src || null,
          prev?.el || null,
          el,
          bindMediaSource,
          seg.audioUrl
        );
        activeSegmentAudios.set(segKey, { src: segSrc, el: audioEl });
        card.append(audioEl);
      } else if (activeSegmentAudios.has(segKey)) {
        disposeAudioElement(activeSegmentAudios.get(segKey).el);
        activeSegmentAudios.delete(segKey);
      }

      return card;
    });

    for (const [key, entry] of activeSegmentAudios.entries()) {
      if (!activeKeys.has(key)) {
        disposeAudioElement(entry.el);
        activeSegmentAudios.delete(key);
      }
    }

    segmentsEl.replaceChildren(...cards);
  }

  window.VctStudioScript = {
    renderScriptAndVoiceover,
    resetAudioState
  };
})();
