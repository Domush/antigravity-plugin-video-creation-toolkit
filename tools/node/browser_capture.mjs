import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  assertNoBrowserErrors,
  assertNonBlankPng,
  attachCdpErrorListeners,
  attachPlaywrightErrorListeners,
  findCompositionRoot,
  startLocalStaticServer
} from "./browser_http.mjs";
import {
  createCdpClient,
  launchHeadlessCdpBrowser,
  terminateBrowserProcess
} from "./cdp_client.mjs";
import { buildVctInitScript } from "../../lib/vct-runtime-script.js";
import { inspectLayoutInPage } from "./safe_zone_probe.mjs";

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

function classifyTarget(target) {
  if (typeof target !== "string" || !target.trim()) {
    throw new Error("HTML shot target must be a non-empty file path or URL");
  }
  const trimmed = target.trim();
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    const parsed = new URL(trimmed);
    if (!["http:", "https:", "file:"].includes(parsed.protocol)) {
      throw new Error(`Unsupported URL protocol "${parsed.protocol}" for shot target: ${target}`);
    }
    if (parsed.protocol === "file:") {
      const localPath = fileURLToPath(parsed);
      if (!fs.existsSync(localPath) || !fs.statSync(localPath).isFile()) {
        throw new Error(`HTML shot file not found: ${localPath}`);
      }
      return { kind: "local", localPath };
    }
    return { kind: "remote", url: parsed.href };
  }
  const resolvedTarget = path.resolve(trimmed);
  if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isFile()) {
    throw new Error(`HTML shot file not found: ${resolvedTarget}`);
  }
  return { kind: "local", localPath: resolvedTarget };
}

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

async function seekAndAwaitPaintInPage({ timestampSec, defaultFps }) {
  if (typeof timestampSec === "number" && Number.isFinite(timestampSec) && timestampSec >= 0) {
    const compEl = document.querySelector("[data-composition-id]");
    const attrFps = compEl ? Number.parseFloat(compEl.getAttribute("data-fps") || "") : Number.NaN;
    const fps = Number.isFinite(attrFps) && attrFps > 0 && attrFps <= 240 ? attrFps : defaultFps;
    const frame = Math.max(0, Math.round(timestampSec * fps));

    if (typeof document.getAnimations === "function") {
      const targetMs = timestampSec * 1000;
      for (const anim of document.getAnimations()) {
        try {
          if (anim.playState === "running") anim.pause();
          anim.currentTime = targetMs;
        } catch {
          // Ignore read-only or scroll-linked animations
        }
      }
    }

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
        if (typeof tl.pause === "function") tl.pause(timestampSec, false);
        else if (typeof tl.seek === "function") tl.seek(timestampSec);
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

/**
 * Create a reusable headless browser + static HTTP server session for fast multi-shot captures.
 */
export function createBrowserCaptureSession({ browserBin = "", playwrightModule = "", rootDir = null } = {}) {
  let pwChromium = null;
  let pwChecked = false;
  let pwBrowser = null;
  let cdpState = null;
  const servers = new Map();

  async function resolvePlaywrightChromium() {
    if (pwChecked) return pwChromium;
    pwChecked = true;
    if (playwrightModule && fs.existsSync(playwrightModule)) {
      const pw = await import(pathToFileURL(path.resolve(playwrightModule)).href);
      pwChromium = pw.chromium || pw.default?.chromium || null;
    }
    return pwChromium;
  }

  async function getHttpUrlForLocalFile(localPath) {
    for (const srv of servers.values()) {
      const hit = srv.toHttpUrl(localPath);
      if (hit) return hit;
    }
    const compRoot = findCompositionRoot(localPath, rootDir);
    const srv = await startLocalStaticServer(compRoot);
    servers.set(srv.realRoot, srv);
    const url = srv.toHttpUrl(localPath);
    if (!url) {
      throw new Error(`Failed to map local HTML file "${localPath}" inside static server root "${compRoot}"`);
    }
    return url;
  }

  async function ensurePlaywrightBrowser() {
    if (pwBrowser) return pwBrowser;
    const chromium = await resolvePlaywrightChromium();
    if (!chromium) return null;
    pwBrowser = await chromium.launch({ headless: true });
    return pwBrowser;
  }

  async function ensureCdpSession(initialWidth, initialHeight) {
    if (cdpState) return cdpState;
    if (!browserBin || !fs.existsSync(browserBin)) {
      throw new Error("HTML/URL shot capture requires Chrome/Edge or workspace Playwright (no browser binary found).");
    }
    const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cs-cdp-"));
    let launched = null;
    let cdp = null;
    try {
      launched = await launchHeadlessCdpBrowser(browserBin, profileDir, initialWidth, initialHeight);
      cdp = await createCdpClient(launched.wsUrl);
      await cdp.send("Page.enable");
      await cdp.send("Runtime.enable");
      await cdp.send("Network.enable");
      cdpState = { profileDir, browserProc: launched.child, cdp };
      return cdpState;
    } catch (err) {
      if (cdp) {
        try {
          cdp.close();
        } catch {
          // Ignore WebSocket teardown errors during failed startup
        }
      }
      await terminateBrowserProcess(launched?.child);
      try {
        fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // Best-effort profile cleanup on startup failure
      }
      throw err;
    }
  }

  async function captureWithPlaywrightSession({
    browser,
    targetUrl,
    outPng,
    initialWidth,
    initialHeight,
    timestampSec,
    defaultFps,
    allowBlank,
    dataPayload = null,
    inspectLayout = false,
    safeZone = null
  }) {
    const page = await browser.newPage({
      viewport: { width: initialWidth, height: initialHeight },
      deviceScaleFactor: 1
    });
    const browserErrors = [];
    attachPlaywrightErrorListeners(page, browserErrors);
    let layoutReport = null;
    try {
      if ((timestampSec !== null || dataPayload !== null) && typeof page.addInitScript === "function") {
        await page.addInitScript(buildVctInitScript(dataPayload));
      }
      await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 30000 });
      assertNoBrowserErrors(browserErrors, "Browser page JS error");

      if (typeof page.evaluate === "function") {
        const meta = await page.evaluate(readCompositionMetadataInPage);
        const targetWidth = meta?.width ?? initialWidth;
        const targetHeight = meta?.height ?? initialHeight;
        if (typeof page.setViewportSize === "function" && (targetWidth !== initialWidth || targetHeight !== initialHeight)) {
          await page.setViewportSize({ width: targetWidth, height: targetHeight });
        }
        await page.evaluate(seekAndAwaitPaintInPage, { timestampSec, defaultFps });
        assertNoBrowserErrors(browserErrors, "Browser page JS error");
        if (inspectLayout) {
          layoutReport = await page.evaluate(inspectLayoutInPage, { safeZone });
        }
      }

      fs.mkdirSync(path.dirname(path.resolve(outPng)), { recursive: true });
      await page.screenshot({ path: outPng });
      assertNoBrowserErrors(browserErrors, "Browser page JS error");
      assertNonBlankPng(outPng, { allowBlank, label: "Browser screenshot" });
      return layoutReport;
    } finally {
      if (typeof page.close === "function") {
        await page.close();
      }
    }
  }

  async function captureWithCdpSession({
    targetUrl,
    outPng,
    initialWidth,
    initialHeight,
    timestampSec,
    defaultFps,
    allowBlank,
    dataPayload = null,
    inspectLayout = false,
    safeZone = null
  }) {
    const state = await ensureCdpSession(initialWidth, initialHeight);
    const { cdp } = state;
    const browserErrors = [];
    const detachListeners = attachCdpErrorListeners(cdp, browserErrors);
    let scriptIdentifier = null;
    let layoutReport = null;
    try {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: initialWidth,
        height: initialHeight,
        deviceScaleFactor: 1,
        mobile: false
      });

      if (timestampSec !== null || dataPayload !== null) {
        const added = await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
          source: buildVctInitScript(dataPayload)
        });
        scriptIdentifier = added?.identifier || null;
      }

      const loaded = cdp.waitForEvent("Page.loadEventFired", 30000);
      loaded.catch(() => {});
      await cdp.send("Page.navigate", { url: targetUrl });
      await loaded;
      assertNoBrowserErrors(browserErrors, "Browser page error");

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
      assertNoBrowserErrors(browserErrors, "Browser page error");
      if (inspectLayout) {
        layoutReport = await evaluateCdpValue(cdp, `(${inspectLayoutInPage.toString()})(${JSON.stringify({ safeZone })})`);
      }

      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      assertNoBrowserErrors(browserErrors, "Browser page error");
      const pngBuf = Buffer.from(shot.data, "base64");
      assertNonBlankPng(pngBuf, { allowBlank, label: "Browser screenshot" });
      fs.mkdirSync(path.dirname(path.resolve(outPng)), { recursive: true });
      fs.writeFileSync(outPng, pngBuf);
      return layoutReport;
    } finally {
      if (scriptIdentifier) {
        try {
          await cdp.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: scriptIdentifier });
        } catch {
          // Ignore cleanup errors on closing CDP session
        }
      }
      detachListeners();
    }
  }

  async function capture({
    target,
    outPng,
    width = DEFAULT_VIEWPORT.width,
    height = DEFAULT_VIEWPORT.height,
    timestampSec = null,
    defaultFps = 30,
    allowBlank = false,
    dataPayload = null,
    inspectLayout = false,
    safeZone = null
  }) {
    const classified = classifyTarget(target);
    const initialWidth = Number.isFinite(width) && width >= 64 ? width : DEFAULT_VIEWPORT.width;
    const initialHeight = Number.isFinite(height) && height >= 64 ? height : DEFAULT_VIEWPORT.height;
    const cleanTimestamp =
      typeof timestampSec === "number" && Number.isFinite(timestampSec) && timestampSec >= 0 ? timestampSec : null;

    const browser = await ensurePlaywrightBrowser();
    if (!browser && (!browserBin || !fs.existsSync(browserBin))) {
      throw new Error(
        `HTML/URL shot capture requires Chrome/Edge or workspace Playwright (no browser binary found for "${target}").`
      );
    }

    const targetUrl =
      classified.kind === "local" ? await getHttpUrlForLocalFile(classified.localPath) : classified.url;

    let layoutReport = null;
    if (browser) {
      layoutReport = await captureWithPlaywrightSession({
        browser,
        targetUrl,
        outPng,
        initialWidth,
        initialHeight,
        timestampSec: cleanTimestamp,
        defaultFps,
        allowBlank,
        dataPayload,
        inspectLayout,
        safeZone
      });
    } else {
      layoutReport = await captureWithCdpSession({
        targetUrl,
        outPng,
        initialWidth,
        initialHeight,
        timestampSec: cleanTimestamp,
        defaultFps,
        allowBlank,
        dataPayload,
        inspectLayout,
        safeZone
      });
    }

    if (!fs.existsSync(outPng)) {
      throw new Error(`Browser screenshot did not produce output file: ${outPng}`);
    }
    return layoutReport;
  }

  async function close() {
    const errors = [];
    if (pwBrowser) {
      const browser = pwBrowser;
      pwBrowser = null;
      try {
        await browser.close();
      } catch (err) {
        errors.push(err);
      }
    }
    if (cdpState) {
      const { cdp, browserProc, profileDir } = cdpState;
      cdpState = null;
      if (cdp) {
        try {
          cdp.close();
        } catch (err) {
          errors.push(err);
        }
      }
      try {
        await terminateBrowserProcess(browserProc);
      } catch (err) {
        errors.push(err);
      }
      try {
        fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
      } catch {
        // Best-effort cleanup after browser exit
      }
    }
    for (const srv of servers.values()) {
      try {
        await srv.close();
      } catch (err) {
        errors.push(err);
      }
    }
    servers.clear();
    if (errors.length === 1) {
      throw errors[0];
    }
    if (errors.length > 1) {
      throw new AggregateError(errors, `Multiple errors during browser capture session cleanup (${errors.length})`);
    }
  }

  return { capture, close };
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
  defaultFps = 30,
  allowBlank = false
}) {
  const session = createBrowserCaptureSession({ browserBin, playwrightModule });
  try {
    await session.capture({ target, outPng, width, height, timestampSec, defaultFps, allowBlank });
  } finally {
    await session.close();
  }
}
