export const SAFE_ZONE_PRESETS = Object.freeze({
  shorts: Object.freeze({ top: 180, right: 140, bottom: 520, left: 60, baseWidth: 1080, baseHeight: 1920 }),
  reels: Object.freeze({ top: 180, right: 130, bottom: 480, left: 60, baseWidth: 1080, baseHeight: 1920 })
});

export function parseSafeZoneArg(raw) {
  if (!raw || !String(raw).trim()) return null;
  const clean = String(raw).trim().toLowerCase();
  if (SAFE_ZONE_PRESETS[clean]) return SAFE_ZONE_PRESETS[clean];
  const parts = clean.split(",").map((p) => Number.parseInt(p.trim(), 10));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0)) {
    throw new TypeError(`Invalid --safe-zone "${raw}". Use "shorts", "reels", or "top,right,bottom,left" pixels.`);
  }
  return { top: parts[0], right: parts[1], bottom: parts[2], left: parts[3], baseWidth: 1080, baseHeight: 1920 };
}

export function buildCanvasLayoutProbeExpression(safeZone) {
  return `(() => {
    const safeZone = ${JSON.stringify(safeZone)};
    const vw = window.innerWidth || 0;
    const vh = window.innerHeight || 0;
    const clipped = [];
    const collisions = [];
    for (const el of document.querySelectorAll("[data-vct-safe], h1, h2, h3, p, span, div")) {
      const st = window.getComputedStyle(el);
      if (st.display === "none" || st.visibility === "hidden" || Number.parseFloat(st.opacity || "1") <= 0.01) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      const hasText = Array.from(el.childNodes).some((n) => n.nodeType === 3 && n.textContent?.trim());
      if (hasText && (st.overflowX === "hidden" || st.overflowX === "clip") && el.scrollWidth > el.clientWidth + 2) {
        clipped.push({ text: el.textContent.trim().slice(0, 50), sw: el.scrollWidth, cw: el.clientWidth });
      }
      if (safeZone && el.hasAttribute("data-vct-safe")) {
        if (r.top < safeZone.top - 1 || r.bottom > vh - safeZone.bottom + 1 || r.left < safeZone.left - 1 || r.right > vw - safeZone.right + 1) {
          collisions.push({ cls: el.className, top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left), right: Math.round(r.right) });
        }
      }
    }
    return { fontsLoaded: !document.fonts || document.fonts.status === "loaded", clipped: clipped.slice(0, 8), collisions: collisions.slice(0, 8) };
  })()`;
}

export function buildSafeZoneDrawboxes(safeZone, tileWidth, tileHeight, viewport) {
  if (!safeZone) return [];
  const refW = viewport?.width || safeZone.baseWidth || 1080;
  const refH = viewport?.height || safeZone.baseHeight || 1920;
  const top = Math.round((safeZone.top / refH) * tileHeight);
  const bottom = Math.round((safeZone.bottom / refH) * tileHeight);
  const left = Math.round((safeZone.left / refW) * tileWidth);
  const right = Math.round((safeZone.right / refW) * tileWidth);
  const boxes = [];
  if (top > 0) boxes.push(`drawbox=x=0:y=0:w=${tileWidth}:h=${top}:color=red@0.28:t=fill`);
  if (bottom > 0) boxes.push(`drawbox=x=0:y=${Math.max(0, tileHeight - bottom)}:w=${tileWidth}:h=${bottom}:color=red@0.28:t=fill`);
  if (right > 0) boxes.push(`drawbox=x=${Math.max(0, tileWidth - right)}:y=${top}:w=${right}:h=${Math.max(1, tileHeight - top - bottom)}:color=red@0.24:t=fill`);
  if (left > 0) boxes.push(`drawbox=x=0:y=${top}:w=${left}:h=${Math.max(1, tileHeight - top - bottom)}:color=red@0.24:t=fill`);
  return boxes;
}

/**
 * Self-contained DOM layout & safe-zone QA probe evaluated inside Playwright or CDP pages.
 */
export function inspectLayoutInPage({ safeZone = null } = {}) {
  const vw = window.innerWidth || document.documentElement.clientWidth || 0;
  const vh = window.innerHeight || document.documentElement.clientHeight || 0;
  const clippedElements = [];
  const safeZoneCollisions = [];
  const nodes = document.querySelectorAll("[data-vct-safe], h1, h2, h3, p, span, div");

  for (const el of nodes) {
    const style = window.getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden" || Number.parseFloat(style.opacity || "1") <= 0.01) {
      continue;
    }
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    const hasDirectText = Array.from(el.childNodes).some(
      (n) => n.nodeType === 3 && n.textContent && n.textContent.trim().length > 0
    );
    if (hasDirectText) {
      const clipsX = (style.overflowX === "hidden" || style.overflowX === "clip") && el.scrollWidth > el.clientWidth + 2;
      const clipsY = (style.overflowY === "hidden" || style.overflowY === "clip") && el.scrollHeight > el.clientHeight + 2;
      if ((clipsX || clipsY) && clippedElements.length < 12) {
        clippedElements.push({
          tag: el.tagName.toLowerCase(),
          text: el.textContent.trim().slice(0, 60),
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight
        });
      }
    }

    if (safeZone && (el.hasAttribute("data-vct-safe") || hasDirectText)) {
      const topLimit = Number(safeZone.top || 0);
      const bottomLimit = vh - Number(safeZone.bottom || 0);
      const leftLimit = Number(safeZone.left || 0);
      const rightLimit = vw - Number(safeZone.right || 0);
      if (
        (rect.top < topLimit - 1 || rect.bottom > bottomLimit + 1 || rect.left < leftLimit - 1 || rect.right > rightLimit + 1) &&
        safeZoneCollisions.length < 12
      ) {
        safeZoneCollisions.push({
          tag: el.tagName.toLowerCase(),
          text: (el.textContent || "").trim().slice(0, 60),
          rect: {
            top: Math.round(rect.top),
            right: Math.round(rect.right),
            bottom: Math.round(rect.bottom),
            left: Math.round(rect.left)
          }
        });
      }
    }
  }

  const fontsLoaded = !document.fonts || document.fonts.status === "loaded";
  return { viewport: { width: vw, height: vh }, fontsLoaded, clippedElements, safeZoneCollisions };
}
