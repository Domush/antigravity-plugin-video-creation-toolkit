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

  function formatTs(sec) {
    const clean = Math.max(0, Number(sec) || 0);
    const m = Math.floor(clean / 60);
    const s = Math.floor(clean % 60);
    const tenths = Math.floor((clean % 1) * 10);
    return `${m}:${String(s).padStart(2, "0")}.${tenths}`;
  }

  function disposeAudioElement(audioEl) {
    if (!audioEl) return;
    try { audioEl.pause(); } catch (err) { console.warn("Audio pause failed during dispose:", err?.message || err); }
    if (audioEl.dataset) delete audioEl.dataset.vctMediaSrc;
    audioEl.removeAttribute("src");
    audioEl.load?.();
  }

  function createOrReuseAudio(src, className, id, existingSrc, existingEl, el, bindMediaSource, rawMediaUrl) {
    if (existingEl && existingSrc === src) return existingEl;
    disposeAudioElement(existingEl);
    const audio = el("audio", className);
    if (id) audio.id = id;
    audio.setAttribute("controls", "");
    audio.setAttribute("preload", "metadata");
    if (typeof bindMediaSource === "function" && rawMediaUrl) bindMediaSource(audio, rawMediaUrl);
    else audio.src = src;
    return audio;
  }

  function resetAudioState() {
    disposeAudioElement(activeMasterAudio);
    activeMasterAudio = null;
    activeMasterSrc = null;
    for (const entry of activeSegmentAudios.values()) disposeAudioElement(entry.el);
    activeSegmentAudios.clear();
  }

  function mergeTimelineScenes(storyboard, script, voiceover) {
    const shots = Array.isArray(storyboard?.shots) ? storyboard.shots : [];
    const scriptSegs = Array.isArray(script?.segments) ? script.segments : [];
    const voSegs = Array.isArray(voiceover?.segments) ? voiceover.segments : [];
    const scriptById = new Map(scriptSegs.map((s) => [s.id, s]));
    const voById = new Map(voSegs.map((v) => [v.segmentId || v.id, v]));
    const baseList = shots.length > 0 ? shots : scriptSegs.length > 0 ? scriptSegs : voSegs;

    let cursor = 0;
    return baseList.map((item, idx) => {
      const candidateId = item.segmentId || item.id || null;
      const s = (candidateId && scriptById.get(candidateId)) || scriptSegs[idx] || null;
      const segId = s?.id || candidateId || `seg_${String(idx + 1).padStart(2, "0")}`;
      const v = voById.get(segId) || (candidateId && voById.get(candidateId)) || voSegs[idx] || null;
      const shot = shots[idx] || null;
      const durationSec = Number(
        v?.durationSec ?? shot?.durationSec ?? s?.actualDurationSec ?? s?.estimatedDurationSec ?? item.durationSec ?? 3
      );
      const startSec = Number.isFinite(Number(item.startSec)) ? Number(item.startSec) : cursor;
      const endSec = Number.isFinite(Number(item.endSec)) ? Number(item.endSec) : startSec + (Number.isFinite(durationSec) ? durationSec : 3);
      cursor = endSec;
      return {
        index: item.index ?? idx + 1,
        id: segId,
        title: shot?.title || s?.title || v?.title || `Scene ${idx + 1}`,
        kind: shot?.kind || s?.shotKind || item.template || "scene",
        startSec,
        endSec,
        durationSec: Math.max(0.1, endSec - startSec),
        text: s?.text || item.narration || "",
        visualCue: s?.visualCue || shot?.notes || "",
        stale: Boolean(s?.stale),
        cached: Boolean(v?.cached),
        mediaUrl: shot?.mediaUrl || null,
        audioUrl: v?.audioUrl || s?.audioUrl || null
      };
    });
  }

  function renderPacingBar(scenes, brandSystem, deps) {
    const { el, onSeekMonitor } = deps;
    const barEl = document.getElementById("pacing-bar");
    const summaryEl = document.getElementById("pacing-summary");
    if (!barEl) return;
    const totalSec = scenes.reduce((acc, s) => acc + s.durationSec, 0);
    const maxDur = Number(brandSystem?.brand?.maxDurationSec);
    const overLimit = Number.isFinite(maxDur) && maxDur > 0 && totalSec > maxDur;
    if (summaryEl) {
      summaryEl.textContent = `${scenes.length} scene${scenes.length === 1 ? "" : "s"} · ${totalSec.toFixed(1)}s${overLimit ? ` (>${maxDur}s!)` : ""}`;
      summaryEl.style.color = overLimit ? "var(--vct-err-text)" : "";
    }
    if (scenes.length === 0 || totalSec <= 0) {
      barEl.replaceChildren();
      return;
    }
    const segBtns = scenes.map((scene, idx) => {
      const pct = Math.max(4, (scene.durationSec / totalSec) * 100);
      const btn = el("button", `pacing-seg pacing-seg-${idx % 6}${overLimit ? " pacing-seg-over" : ""}`, `#${scene.index}`);
      btn.type = "button";
      btn.style.flex = `0 0 ${pct.toFixed(2)}%`;
      btn.title = `#${scene.index} ${scene.title} (${formatTs(scene.startSec)} – ${formatTs(scene.endSec)} · ${scene.durationSec.toFixed(1)}s)`;
      btn.addEventListener("click", () => onSeekMonitor?.(scene.startSec));
      return btn;
    });
    barEl.replaceChildren(...segBtns);
  }

  function buildWaveformSvg(wf) {
    const NS = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", `0 0 ${wf.bars.length * 4} 36`);
    svg.setAttribute("preserveAspectRatio", "none");
    svg.classList.add("vo-waveform-svg");
    const titleEl = document.createElementNS(NS, "title");
    titleEl.textContent = `Peak ${wf.peakDb} dBFS · Lead silence ${wf.leadingSilenceMs}ms · Click to seek`;
    svg.appendChild(titleEl);
    wf.bars.forEach((amp, i) => {
      const h = Math.max(2, Math.round(amp * 30));
      const rect = document.createElementNS(NS, "rect");
      rect.setAttribute("x", String(i * 4 + 0.6));
      rect.setAttribute("y", String((36 - h) / 2));
      rect.setAttribute("width", "2.6");
      rect.setAttribute("height", String(h));
      rect.setAttribute("rx", "1");
      rect.setAttribute("class", amp >= 0.98 ? "vo-wf-bar vo-wf-bar-clip" : "vo-wf-bar");
      svg.appendChild(rect);
    });
    svg.addEventListener("click", (e) => {
      const rect = svg.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      if (activeMasterAudio && Number.isFinite(activeMasterAudio.duration)) {
        activeMasterAudio.currentTime = ratio * activeMasterAudio.duration;
      }
    });
    return svg;
  }

  function renderMasterVoiceover(brandSystem, voiceover, deps) {
    const { el, buildMediaSrc, bindMediaSource } = deps;
    const summaryPill = document.getElementById("voiceover-summary-pill");
    const modelPill = document.getElementById("voiceover-model-pill");
    const specsEl = document.getElementById("voiceover-brand-specs");
    const masterEl = document.getElementById("voiceover-master-box");
    const voSegs = Array.isArray(voiceover?.segments) ? voiceover.segments : [];
    if (summaryPill) {
      summaryPill.textContent = voiceover?.exists
        ? `${voiceover.totalDurationSec ?? "--"}s · ${voSegs.length} segs`
        : voiceover?.error ? "Error" : "No audio";
    }
    if (modelPill) {
      const q = voiceover?.quantization || brandSystem?.brand?.voiceover?.quantization || "auto";
      const b = voiceover?.backend || brandSystem?.brand?.voiceover?.backend || "auto";
      modelPill.textContent = `${q} · ${b}`;
    }
    if (specsEl) {
      const bits = [];
      if (voiceover?.targetLufs !== undefined) bits.push(`${voiceover.targetLufs} LUFS`);
      if (voiceover?.sampleRate) bits.push(`${voiceover.sampleRate} Hz`);
      if (voiceover?.cloning?.enabled) bits.push(`Clone: ${voiceover.cloning.voiceName || "custom"}`);
      else if (voiceover?.cloning?.voiceName) bits.push(`Voice: ${voiceover.cloning.voiceName}`);
      specsEl.textContent = bits.join(" · ");
    }
    if (!masterEl) return;
    const masterSrc = voiceover?.masterAudioUrl ? buildMediaSrc(voiceover.masterAudioUrl) : "";
    if (!masterSrc) {
      disposeAudioElement(activeMasterAudio);
      activeMasterAudio = null;
      activeMasterSrc = null;
      masterEl.classList.add("hidden");
      masterEl.replaceChildren();
      return;
    }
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
    const nodes = [activeMasterAudio];
    if (Array.isArray(voiceover?.waveform?.bars) && voiceover.waveform.bars.length > 0) {
      nodes.unshift(buildWaveformSvg(voiceover.waveform));
    }
    if (voiceover?.captionsPreview) {
      nodes.push(el("pre", "captions-preview", voiceover.captionsPreview));
    }
    masterEl.replaceChildren(...nodes);
    masterEl.classList.remove("hidden");
  }

  function renderUnifiedTimeline({ brandSystem, storyboard, script, voiceover } = {}, deps = {}) {
    const el = deps.el || defaultEl;
    const buildMediaSrc = deps.buildMediaSrc || ((u) => u || "");
    const bindMediaSource = deps.bindMediaSource || null;
    const openLightbox = deps.openLightbox || (() => {});
    const onSeekMonitor = deps.onSeekMonitor || (() => {});

    const scenes = mergeTimelineScenes(storyboard, script, voiceover);
    renderPacingBar(scenes, brandSystem, { el, onSeekMonitor });
    renderMasterVoiceover(brandSystem, voiceover, { el, buildMediaSrc, bindMediaSource });

    const scriptSummary = document.getElementById("script-summary-pill");
    const stalePill = document.getElementById("script-stale-pill");
    if (scriptSummary) {
      scriptSummary.textContent = script?.exists
        ? `${script.totalWordCount ?? 0} words @ ${script.targetWpm ?? 150} WPM`
        : "No script";
    }
    const staleCount = Number(script?.staleCount || 0);
    if (stalePill) {
      stalePill.textContent = `${staleCount} stale`;
      stalePill.classList.toggle("hidden", staleCount <= 0);
    }

    const listEl = document.getElementById("timeline-scene-list");
    if (!listEl) return;
    const activeKeys = new Set();
    if (scenes.length === 0) {
      for (const entry of activeSegmentAudios.values()) disposeAudioElement(entry.el);
      activeSegmentAudios.clear();
      listEl.replaceChildren(el("div", "empty-note", "No scenes yet. Save a script or storyboard to populate the timeline."));
      return;
    }

    const rows = scenes.map((scene) => {
      const row = el("div", `scene-row${scene.mediaUrl ? "" : " no-thumb"}${scene.stale ? " is-stale" : ""}`);
      if (scene.mediaUrl) {
        const thumbCol = el("div", "scene-thumb-col");
        const btn = el("button", "shot-thumb-btn");
        btn.type = "button";
        btn.setAttribute("aria-label", `Preview scene ${scene.index}`);
        const img = el("img", "thumb-img");
        if (typeof bindMediaSource === "function") bindMediaSource(img, scene.mediaUrl);
        else img.src = buildMediaSrc(scene.mediaUrl);
        img.alt = scene.title;
        btn.append(img);
        btn.addEventListener("click", () => openLightbox(`#${scene.index} ${scene.title}`, buildMediaSrc(scene.mediaUrl)));
        thumbCol.append(btn);
        row.append(thumbCol);
      }

      const main = el("div", "scene-main");
      const head = el("div", "scene-head");
      const left = el("div", "block-title-row");
      left.append(el("span", "scene-title", `#${scene.index} ${scene.title}`), el("span", "mono-dim", scene.kind));
      if (scene.stale) left.append(el("span", "badge badge-warn", "stale"));
      const tcBtn = el("button", "scene-tc-btn", `${formatTs(scene.startSec)} · ${scene.durationSec.toFixed(1)}s`);
      tcBtn.type = "button";
      tcBtn.title = "Seek monitor to scene start";
      tcBtn.addEventListener("click", () => onSeekMonitor(scene.startSec));
      head.append(left, tcBtn);
      main.append(head);

      if (scene.text) main.append(el("div", "scene-narration", scene.text));
      if (scene.visualCue) main.append(el("div", "scene-cue", scene.visualCue));
      if (scene.text && typeof deps.apiFetch === "function") {
        const editBtn = el("button", "btn btn-ghost btn-xs", "Edit");
        editBtn.type = "button";
        editBtn.style.alignSelf = "flex-start";
        editBtn.addEventListener("click", () => {
          const form = el("form", "stack-xs");
          const ta = document.createElement("textarea");
          ta.className = "note-input";
          ta.rows = 3;
          ta.value = scene.text;
          const bar = el("div", "review-actions");
          const saveBtn = el("button", "btn btn-primary btn-xs", "Save (mark stale)");
          saveBtn.type = "submit";
          const cancelBtn = el("button", "btn btn-ghost btn-xs", "Cancel");
          cancelBtn.type = "button";
          cancelBtn.addEventListener("click", () => form.replaceWith(editBtn));
          form.addEventListener("submit", async (e) => {
            e.preventDefault();
            const trimmedText = ta.value.trim();
            if (!trimmedText) {
              deps.setStatusText?.("Edit failed: narration text cannot be empty");
              ta.focus();
              return;
            }
            saveBtn.disabled = true;
            try {
              const res = await deps.apiFetch(deps.buildUrl("/api/script/segment"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ segmentId: scene.id, text: trimmedText, ...(deps.library?.targetSeriesId ? { seriesId: deps.library.targetSeriesId } : {}), ...(deps.library?.targetVideoId ? { videoId: deps.library.targetVideoId } : {}) })
              });
              if (!res.ok) {
                let detail = "";
                try { detail = (await res.json())?.error || ""; } catch (err) { console.warn("Segment patch error body parse failed:", err?.message || err); }
                throw new Error(detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`);
              }
              deps.setStatusText?.(`Patched ${scene.id} (marked stale)`);
              deps.onRefreshRequested?.();
            } catch (err) {
              deps.setStatusText?.(`Edit failed: ${err?.message || "error"}`);
              saveBtn.disabled = false;
            }
          });
          bar.append(saveBtn, cancelBtn);
          form.append(ta, bar);
          editBtn.replaceWith(form);
          ta.focus();
        });
        main.append(editBtn);
      }

      if (scene.audioUrl) {
        activeKeys.add(scene.id);
        const segSrc = buildMediaSrc(scene.audioUrl);
        const prev = activeSegmentAudios.get(scene.id);
        const audioEl = createOrReuseAudio(
          segSrc,
          "audio-player segment-audio-player",
          null,
          prev?.src || null,
          prev?.el || null,
          el,
          bindMediaSource,
          scene.audioUrl
        );
        activeSegmentAudios.set(scene.id, { src: segSrc, el: audioEl });
        main.append(audioEl);
      }
      row.append(main);
      return row;
    });

    for (const [k, entry] of activeSegmentAudios.entries()) {
      if (!activeKeys.has(k)) {
        disposeAudioElement(entry.el);
        activeSegmentAudios.delete(k);
      }
    }
    listEl.replaceChildren(...rows);
  }

  window.VctStudioScript = {
    renderUnifiedTimeline,
    resetAudioState
  };
})();
