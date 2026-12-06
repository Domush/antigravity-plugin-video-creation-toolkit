import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  createCdpClient,
  launchHeadlessCdpBrowser,
  terminateBrowserProcess
} from "./cdp_client.mjs";

const DEFAULT_VIEWPORT = Object.freeze({ width: 1920, height: 1080 });

/**
 * Parse a WxH viewport string into bounded integer dimensions.
 */
export function parseViewport(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new TypeError(`Invalid --viewport "${String(raw)}". Expected WxH (e.g. 1920x1080).`);
  }
  const trimmed = raw.trim();
  if (trimmed === "") return null;
  const match = /^(\d{2,5})x(\d{2,5})$/i.exec(trimmed);
  if (!match) {
    throw new TypeError(`Invalid --viewport "${raw}". Expected WxH (e.g. 1920x1080).`);
  }
  const width = Number.parseInt(match[1], 10);
  const height = Number.parseInt(match[2], 10);
  if (width < 64 || height < 64 || width > 16384 || height > 16384) {
    throw new TypeError(`Invalid --viewport "${raw}". Dimensions must be in [64..16384].`);
  }
  return { width, height };
}

function resolveTargetUrl(target) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) {
    const parsed = new URL(target);
    if (!["http:", "https:", "file:"].includes(parsed.protocol)) {
      throw new Error(`Unsupported URL protocol "${parsed.protocol}" for shot target: ${target}`);
    }
    return parsed.href;
  }
  const resolvedTarget = path.resolve(target);
  if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isFile()) {
    throw new Error(`HTML shot file not found: ${resolvedTarget}`);
  }
  return pathToFileURL(resolvedTarget).href;
}

/**
 * Page-context script: read [data-composition-id] dimensions and FPS if declared.
 */
function readCompositionMetadataInPage() {
  const el = document.querySelector("[data-composition-id]");
  if (!el) return null;
  const w = Number.parseInt(el.getAttribute("data-width") || "", 10);
  const h = Number.parseInt(el.getAttribute("data-height") || "", 10);
  const fpsAttr = Number.parseFloat(el.getAttribute("data-fps") || "");
  return {
    width: Number.isFinite(w) && w >= 64 && w <= 16384 ? w : null,
    height: Number.isFinite(h) && h >= 64 && h <= 16384 ? h : null,
    fps: Number.isFinite(fpsAttr) && fpsAttr > 0 && fpsAttr <= 240 ? fpsAttr : null
  };
}

/**
 * Page-context script: deterministically seek VCT/HyperFrames/GSAP timelines and await paint readiness.
 */
async function seekAndAwaitPaintInPage({ timestampSec, defaultFps }) {
  if (typeof timestampSec === "number" && Number.isFinite(timestampSec) && timestampSec >= 0) {
    const compEl = document.querySelector("[data-composition-id]");
    const attrFps = compEl ? Number.parseFloat(compEl.getAttribute("data-fps") || "") : Number.NaN;
    const fps = Number.isFinite(attrFps) && attrFps > 0 && attrFps <= 240 ? attrFps : defaultFps;
    const frame = Math.max(0, Math.round(timestampSec * fps));

    if (typeof window.__VCT_ADVANCE_FRAME === "function") {
      await window.__VCT_ADVANCE_FRAME(frame, timestampSec, fps);
    } else if (typeof window.__VCT_RENDER_FRAME === "function") {
      await window.__VCT_RENDER_FRAME(frame, timestampSec, fps);
    }

    if (window.__timelines && typeof window.__timelines === "object") {
      const tls = Array.isArray(window.__timelines)
        ? window.__timelines
        : window.__timelines instanceof Map
          ? Array.from(window.__timelines.values())
          : Object.values(window.__timelines);
      for (const tl of tls) {
        if (!tl) continue;
        if (typeof tl.pause === "function") {
          tl.pause(timestampSec, false);
        } else if (typeof tl.seek === "function") {
          tl.seek(timestampSec);
        }
      }
    }

    if (window.__hf && typeof window.__hf.seek === "function") {
      await window.__hf.seek(timestampSec);
    }
  }

  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready;
  }
  await new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });
}

async function evaluateCdpValue(cdp, expression) {
  const res = await cdp.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (res?.exceptionDetails) {
    const details = res.exceptionDetails;
    const desc =
      details.exception?.description ||
      details.exception?.value ||
      details.text ||
      "Uncaught page evaluation exception";
    throw new Error(`Browser page JS error: ${desc}`);
  }
  return res?.result?.value ?? null;
}

function assertNoPageErrors(pageErrors) {
  if (pageErrors.length > 0) {
    const first = pageErrors[0];
    throw new Error(`Browser page JS error: ${first?.message || String(first)}`);
  }
}

async function captureWithPlaywright({ chromium, targetUrl, outPng, initialWidth, initialHeight, timestampSec, defaultFps }) {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: initialWidth, height: initialHeight },
      deviceScaleFactor: 1
    });
    const pageErrors = [];
    if (typeof page.on === "function") {
      page.on("pageerror", (err) => pageErrors.push(err));
    }
    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 30000 });
    assertNoPageErrors(pageErrors);

    if (typeof page.evaluate === "function") {
      const meta = await page.evaluate(readCompositionMetadataInPage);
      const targetWidth = meta?.width ?? initialWidth;
      const targetHeight = meta?.height ?? initialHeight;
      if (
        typeof page.setViewportSize === "function" &&
        (targetWidth !== initialWidth || targetHeight !== initialHeight)
      ) {
        await page.setViewportSize({ width: targetWidth, height: targetHeight });
      }
      await page.evaluate(seekAndAwaitPaintInPage, { timestampSec, defaultFps });
      assertNoPageErrors(pageErrors);
    }

    fs.mkdirSync(path.dirname(path.resolve(outPng)), { recursive: true });
    await page.screenshot({ path: outPng });
    assertNoPageErrors(pageErrors);
  } finally {
    await browser.close();
  }
}

async function captureWithCdp({ browserBin, targetUrl, outPng, initialWidth, initialHeight, timestampSec, defaultFps }) {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cs-cdp-"));
  let browserProc = null;
  let cdp = null;
  try {
    const launched = await launchHeadlessCdpBrowser(browserBin, profileDir, initialWidth, initialHeight);
    browserProc = launched.child;
    cdp = await createCdpClient(launched.wsUrl);

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width: initialWidth,
      height: initialHeight,
      deviceScaleFactor: 1,
      mobile: false
    });

    const loaded = cdp.waitForEvent("Page.loadEventFired", 30000);
    loaded.catch(() => {});
    await cdp.send("Page.navigate", { url: targetUrl });
    await loaded;

    const meta = await evaluateCdpValue(cdp, `(${readCompositionMetadataInPage.toString()})()`);
    const targetWidth = meta?.width ?? initialWidth;
    const targetHeight = meta?.height ?? initialHeight;
    if (targetWidth !== initialWidth || targetHeight !== initialHeight) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: targetWidth,
        height: targetHeight,
        deviceScaleFactor: 1,
        mobile: false
      });
    }

    const seekPayload = JSON.stringify({ timestampSec, defaultFps });
    await evaluateCdpValue(cdp, `(${seekAndAwaitPaintInPage.toString()})(${seekPayload})`);

    const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
    fs.mkdirSync(path.dirname(path.resolve(outPng)), { recursive: true });
    fs.writeFileSync(outPng, Buffer.from(shot.data, "base64"));
  } finally {
    if (cdp) {
      try {
        cdp.close();
      } catch {
        // Ignore WebSocket teardown errors
      }
    }
    await terminateBrowserProcess(browserProc);
    try {
      fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    } catch {
      // Best-effort cleanup after browser exit
    }
  }
}

/**
 * Capture an HTML file or URL screenshot via Playwright or Chrome/Edge CDP,
 * sizing the viewport to [data-composition-id] or fallback dimensions and seeking to timestampSec.
 */
export async function captureHtmlWithBrowser({
  target,
  outPng,
  browserBin,
  playwrightModule,
  width = DEFAULT_VIEWPORT.width,
  height = DEFAULT_VIEWPORT.height,
  timestampSec = null,
  defaultFps = 30
}) {
  const targetUrl = resolveTargetUrl(target);
  const initialWidth = Number.isFinite(width) && width >= 64 ? width : DEFAULT_VIEWPORT.width;
  const initialHeight = Number.isFinite(height) && height >= 64 ? height : DEFAULT_VIEWPORT.height;
  const cleanTimestamp =
    typeof timestampSec === "number" && Number.isFinite(timestampSec) && timestampSec >= 0 ? timestampSec : null;

  let capturedWithPlaywright = false;
  if (playwrightModule && fs.existsSync(playwrightModule)) {
    const pw = await import(pathToFileURL(path.resolve(playwrightModule)).href);
    const chromium = pw.chromium || pw.default?.chromium;
    if (chromium) {
      await captureWithPlaywright({
        chromium,
        targetUrl,
        outPng,
        initialWidth,
        initialHeight,
        timestampSec: cleanTimestamp,
        defaultFps
      });
      capturedWithPlaywright = true;
    }
  }

  if (!capturedWithPlaywright) {
    if (!browserBin || !fs.existsSync(browserBin)) {
      throw new Error(
        `HTML/URL shot capture requires Chrome/Edge or workspace Playwright (no browser binary found for "${target}").`
      );
    }

    await captureWithCdp({
      browserBin,
      targetUrl,
      outPng,
      initialWidth,
      initialHeight,
      timestampSec: cleanTimestamp,
      defaultFps
    });
  }

  if (!fs.existsSync(outPng)) {
    throw new Error(`Browser screenshot did not produce output file: ${outPng}`);
  }
}
