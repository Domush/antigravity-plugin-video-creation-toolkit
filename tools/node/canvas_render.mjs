#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import { findBrowserBinary, resolveExecInvocation } from "../../lib/doctor.js";
import {
  createCdpClient,
  evaluateChecked,
  launchHeadlessCdpBrowser,
  terminateBrowserProcess
} from "./cdp_client.mjs";

const execFileAsync = promisify(execFile);

export function printCanvasRenderHelp(stream = process.stdout) {
  stream.write(
    [
      "Usage: node tools/node/canvas_render.mjs --entry <html-or-url> --out <out.mp4> [options]",
      "",
      "Options:",
      "  --entry <path|url>           Local .html file or http(s)/file URL to render (required)",
      "  --out <path>                 Output MP4 video file path (required)",
      "  --resolution <WxH>           Canvas viewport & output size (default: 1920x1080)",
      "  --fps <number>               Frames per second in (0, 240] (default: 30)",
      "  --duration <seconds>         Render duration in seconds > 0 (default: 5)",
      "  --preview-seconds <seconds>  Optional smoke-test duration cap in seconds > 0",
      "  --audio <path>               Optional audio track to mux into MP4",
      "  --ffmpeg <bin>               FFmpeg binary path (default: ffmpeg)",
      "  --browser <path>             Chrome/Edge/Chromium binary path",
      "  --playwright-module <path>   Optional Playwright module entrypoint",
      "  --help, -h                   Show this help text"
    ].join("\n") + "\n"
  );
}

export function parseResolutionString(resolution) {
  const match = /^(\d{2,5})x(\d{2,5})$/i.exec(String(resolution || "").trim());
  if (!match) {
    throw new TypeError(`Invalid --resolution "${resolution}". Expected WxH (e.g. 1920x1080).`);
  }
  const width = Number.parseInt(match[1], 10);
  const height = Number.parseInt(match[2], 10);
  if (width < 64 || height < 64 || width > 16384 || height > 16384) {
    throw new TypeError(`Resolution "${resolution}" out of supported bounds [64..16384].`);
  }
  return { width, height };
}

function parseStrictPositiveNumber(raw, flagName) {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    throw new TypeError(`Invalid ${flagName} "${raw}". Must be a positive number.`);
  }
  const parsed = Number(raw.trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new TypeError(`Invalid ${flagName} "${raw}". Must be a positive number.`);
  }
  return parsed;
}

export function resolveEntryUrl(entry) {
  if (typeof entry !== "string" || entry.trim().length === 0) {
    throw new TypeError("--entry must be a non-empty file path or URL");
  }
  const trimmed = entry.trim();
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    let parsed;
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new TypeError(`Invalid --entry URL: ${trimmed}`);
    }
    if (!["http:", "https:", "file:"].includes(parsed.protocol)) {
      throw new TypeError(`Unsupported --entry URL protocol "${parsed.protocol}" (expected http, https, or file)`);
    }
    if (parsed.protocol === "file:") {
      const localPath = fileURLToPath(parsed);
      if (!fs.existsSync(localPath) || !fs.statSync(localPath).isFile()) {
        throw new Error(`Entry HTML file not found: ${localPath}`);
      }
    }
    return parsed.href;
  }

  const resolved = path.resolve(trimmed);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error(`Entry HTML file not found: ${resolved}`);
  }
  return pathToFileURL(resolved).href;
}

export function parseCanvasRenderArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      entry: { type: "string" },
      out: { type: "string" },
      resolution: { type: "string", default: "1920x1080" },
      fps: { type: "string", default: "30" },
      duration: { type: "string" },
      "preview-seconds": { type: "string" },
      audio: { type: "string", default: "" },
      ffmpeg: { type: "string", default: "ffmpeg" },
      browser: { type: "string", default: "" },
      "playwright-module": { type: "string", default: "" },
      help: { type: "boolean", short: "h", default: false }
    },
    strict: true
  });

  if (values.help) {
    return { help: true };
  }

  if (!values.entry || !values.entry.trim()) {
    throw new TypeError("--entry is required");
  }
  if (!values.out || !values.out.trim()) {
    throw new TypeError("--out is required");
  }

  const { width, height } = parseResolutionString(values.resolution);
  const fps = parseStrictPositiveNumber(values.fps, "--fps");
  if (fps > 240) {
    throw new TypeError(`Invalid --fps "${values.fps}". Must be in (0, 240].`);
  }

  let durationSec = 5;
  if (values.duration !== undefined) {
    durationSec = parseStrictPositiveNumber(values.duration, "--duration");
  }

  let previewSeconds = null;
  if (values["preview-seconds"] !== undefined) {
    previewSeconds = parseStrictPositiveNumber(values["preview-seconds"], "--preview-seconds");
    durationSec = values.duration !== undefined ? Math.min(durationSec, previewSeconds) : previewSeconds;
  }

  let audioPath = null;
  if (values.audio && values.audio.trim()) {
    audioPath = path.resolve(values.audio.trim());
    if (!fs.existsSync(audioPath) || !fs.statSync(audioPath).isFile()) {
      throw new Error(`Audio file not found: ${audioPath}`);
    }
  }

  const targetUrl = resolveEntryUrl(values.entry);
  const outPath = path.resolve(values.out.trim());
  const totalFrames = Math.max(1, Math.round(durationSec * fps));

  return {
    help: false,
    entry: values.entry.trim(),
    targetUrl,
    outPath,
    width,
    height,
    fps,
    durationSec,
    previewSeconds,
    totalFrames,
    audioPath,
    ffmpegBin: values.ffmpeg,
    browserBin: values.browser.trim(),
    playwrightModule: values["playwright-module"].trim()
  };
}

export function buildVirtualClockInitScript() {
  return `(() => {
    const baseEpoch = 1700000000000;
    let virtualMs = 0;
    let rafSeq = 0;
    const rafQueue = new Map();
    const realSetTimeout = window.setTimeout.bind(window);

    window.performance.now = () => virtualMs;
    Date.now = () => baseEpoch + Math.floor(virtualMs);
    window.requestAnimationFrame = (cb) => {
      rafSeq += 1;
      rafQueue.set(rafSeq, cb);
      return rafSeq;
    };
    window.cancelAnimationFrame = (id) => {
      rafQueue.delete(id);
    };

    window.__VCT_ADVANCE_FRAME = async (frame, timeSec, fps) => {
      virtualMs = timeSec * 1000;
      if (typeof window.__VCT_RENDER_FRAME === "function") {
        await window.__VCT_RENDER_FRAME(frame, timeSec, fps);
      } else {
        const pending = Array.from(rafQueue.entries());
        rafQueue.clear();
        for (const [, cb] of pending) {
          if (typeof cb === "function") cb(virtualMs);
        }
      }
      await new Promise((resolve) => realSetTimeout(resolve, 0));
    };
  })();`;
}

export function buildMuxArgs({ framesDir, fps, outPath, audioPath = null }) {
  const framePattern = path.join(framesDir, "frame_%06d.png");
  const args = ["-y", "-framerate", String(fps), "-i", framePattern];
  if (audioPath) {
    args.push("-i", audioPath);
  }
  args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart");
  if (audioPath) {
    args.push("-c:a", "aac", "-shortest");
  }
  args.push(outPath);
  return args;
}

async function runExec(bin, args, timeoutMs = 180000) {
  try {
    const { file, args: execArgs, extraOptions } = resolveExecInvocation(bin, args);
    return await execFileAsync(file, execArgs, {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 16 * 1024 * 1024,
      ...extraOptions
    });
  } catch (err) {
    if (err?.code === "ENOENT") {
      throw new Error(`Required binary "${bin}" was not found in PATH.`);
    }
    throw new Error(`${bin} failed: ${err?.stderr?.trim() || err?.message || "unknown error"}`);
  }
}

async function renderFramesWithPlaywright({ playwrightModule, targetUrl, width, height, fps, totalFrames, framesDir }) {
  const pw = await import(pathToFileURL(path.resolve(playwrightModule)).href);
  const chromium = pw.chromium || pw.default?.chromium;
  if (!chromium) {
    throw new Error(`Playwright module "${playwrightModule}" does not export chromium`);
  }

  const browser = await chromium.launch({
    headless: true,
    args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"]
  });
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const pageErrors = [];
    page.on("pageerror", (err) => pageErrors.push(err));
    await page.addInitScript(buildVirtualClockInitScript());
    await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 45000 });
    await page.evaluate(() => document.fonts?.ready);
    if (pageErrors.length > 0) {
      throw new Error(`Canvas scene JS error: ${pageErrors[0].message}`);
    }

    for (let frame = 0; frame < totalFrames; frame += 1) {
      const timeSec = frame / fps;
      await page.evaluate(
        ({ f, t, rate }) => window.__VCT_ADVANCE_FRAME(f, t, rate),
        { f: frame, t: timeSec, rate: fps }
      );
      if (pageErrors.length > 0) {
        throw new Error(`Canvas scene JS error: ${pageErrors[0].message}`);
      }
      const framePath = path.join(framesDir, `frame_${String(frame + 1).padStart(6, "0")}.png`);
      await page.screenshot({ path: framePath });
    }
  } finally {
    await browser.close();
  }
}

async function renderFramesWithCdp({ browserBin, targetUrl, width, height, fps, totalFrames, framesDir }) {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cdp-profile-"));
  let browserProc = null;
  let cdp = null;
  try {
    const launched = await launchHeadlessCdpBrowser(browserBin, profileDir, width, height);
    browserProc = launched.child;
    cdp = await createCdpClient(launched.wsUrl);

    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");
    await cdp.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: false
    });
    await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
      source: buildVirtualClockInitScript()
    });

    const loaded = cdp.waitForEvent("Page.loadEventFired", 45000);
    await cdp.send("Page.navigate", { url: targetUrl });
    await loaded;
    await evaluateChecked(cdp, "document.fonts ? document.fonts.ready : Promise.resolve()");

    for (let frame = 0; frame < totalFrames; frame += 1) {
      const timeSec = frame / fps;
      await evaluateChecked(cdp, `window.__VCT_ADVANCE_FRAME(${frame}, ${timeSec}, ${fps})`);
      const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
      const framePath = path.join(framesDir, `frame_${String(frame + 1).padStart(6, "0")}.png`);
      fs.writeFileSync(framePath, Buffer.from(shot.data, "base64"));
    }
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
      // Best-effort cleanup after browser exit; avoid masking primary render result or error
    }
  }
}

export async function runCanvasRender(opts) {
  const framesDir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-canvas-frames-"));
  let renderer = "cdp";
  try {
    const hasPw = Boolean(opts.playwrightModule && fs.existsSync(opts.playwrightModule));
    if (hasPw) {
      renderer = "playwright";
      await renderFramesWithPlaywright({ ...opts, framesDir });
    } else {
      const resolvedBrowser = opts.browserBin || findBrowserBinary();
      if (!resolvedBrowser || !fs.existsSync(resolvedBrowser)) {
        throw new Error(
          "No Chrome, Edge, Chromium, or Playwright runtime found for HTML canvas rendering. Run vct_doctor for install instructions."
        );
      }
      await renderFramesWithCdp({ ...opts, browserBin: resolvedBrowser, framesDir });
    }

    fs.mkdirSync(path.dirname(opts.outPath), { recursive: true });
    const muxArgs = buildMuxArgs({
      framesDir,
      fps: opts.fps,
      outPath: opts.outPath,
      audioPath: opts.audioPath
    });
    await runExec(opts.ffmpegBin, muxArgs, 180000);

    return {
      ok: true,
      entry: opts.entry,
      outPath: opts.outPath,
      width: opts.width,
      height: opts.height,
      fps: opts.fps,
      durationSec: opts.durationSec,
      totalFrames: opts.totalFrames,
      renderer
    };
  } finally {
    fs.rmSync(framesDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
}

async function main() {
  const parsed = parseCanvasRenderArgs(process.argv.slice(2));
  if (parsed.help) {
    printCanvasRenderHelp(process.stdout);
    return;
  }
  const result = await runCanvasRender(parsed);
  process.stdout.write(JSON.stringify(result) + "\n");
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  main().catch((err) => {
    process.stderr.write(`Error: ${err?.message || String(err)}\n`);
    process.exit(1);
  });
}
