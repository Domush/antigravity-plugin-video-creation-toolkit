#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { findBrowserBinary, resolveExecInvocation } from "../../lib/doctor.js";
import { buildVctInitScript } from "../../lib/vct-runtime-script.js";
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
  evaluateChecked,
  launchHeadlessCdpBrowser,
  terminateBrowserProcess
} from "./cdp_client.mjs";
import { buildCanvasLayoutProbeExpression, parseSafeZoneArg } from "./safe_zone_probe.mjs";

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
      "  --data <path>                Optional JSON file injected as window.__VCT_DATA__",
      "  --safe-zone <preset|margins> Safe-zone preset ('shorts', 'reels', or 'top,right,bottom,left')",
      "  --check-layout               Fail fast if sampled frames clip text or overlap safe zones",
      "  --ffmpeg <bin>               FFmpeg binary path (default: ffmpeg)",
      "  --browser <path>             Chrome/Edge/Chromium binary path",
      "  --playwright-module <path>   Optional Playwright module entrypoint",
      "  --allow-blank                Allow solid single-color blank frames without failing",
      "  --image-format <jpeg|png>    Pipe frame encoding format (default: jpeg)",
      "  --jpeg-quality <1-100>       JPEG capture quality when --image-format=jpeg (default: 94)",
      "  --help, -h                   Show this help text"
    ].join("\n") + "\n"
  );
}

export function buildVirtualClockInitScript(dataPayload = null) {
  return buildVctInitScript(dataPayload);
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
  const parsed = Number(String(raw ?? "").trim());
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new TypeError(`Invalid ${flagName} "${raw}". Must be a positive number.`);
  }
  return parsed;
}

export function resolveEntryUrl(entry) {
  if (typeof entry !== "string" || !entry.trim()) {
    throw new TypeError("--entry must be a non-empty file path or URL");
  }
  const trimmed = entry.trim();
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    const parsed = new URL(trimmed);
    if (!["http:", "https:", "file:"].includes(parsed.protocol)) {
      throw new TypeError(`Unsupported --entry URL protocol "${parsed.protocol}"`);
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

const BT709_VIDEO_ARGS = [
  "-c:v",
  "libx264",
  "-crf",
  "18",
  "-pix_fmt",
  "yuv420p",
  "-colorspace",
  "bt709",
  "-color_primaries",
  "bt709",
  "-color_trc",
  "bt709",
  "-movflags",
  "+faststart"
];

export function buildPipeMuxArgs({ fps, outPath, audioPath = null, crf = 18, imageFormat = "jpeg" }) {
  const vcodec = imageFormat === "png" ? "png" : "mjpeg";
  const args = ["-y", "-f", "image2pipe", "-vcodec", vcodec, "-framerate", String(fps), "-i", "pipe:0"];
  if (audioPath) args.push("-i", audioPath);
  args.push(
    "-c:v",
    "libx264",
    "-crf",
    String(crf),
    "-pix_fmt",
    "yuv420p",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-movflags",
    "+faststart"
  );
  if (audioPath) args.push("-c:a", "aac", "-ar", "48000", "-b:a", "192k", "-shortest");
  args.push(outPath);
  return args;
}

export function buildMuxArgs({ framesDir, fps, outPath, audioPath = null }) {
  const framePattern = path.join(framesDir, "frame_%06d.png");
  const args = ["-y", "-framerate", String(fps), "-i", framePattern];
  if (audioPath) args.push("-i", audioPath);
  args.push(...BT709_VIDEO_ARGS);
  if (audioPath) args.push("-c:a", "aac", "-ar", "48000", "-b:a", "192k", "-shortest");
  args.push(outPath);
  return args;
}

function computeQaSampleFrames(totalFrames, fps, dataPayload) {
  const samples = new Set();
  const scenes = Array.isArray(dataPayload?.scenes)
    ? dataPayload.scenes
    : Array.isArray(dataPayload?.timeline?.shots)
      ? dataPayload.timeline.shots
      : [];
  if (scenes.length > 0) {
    for (const s of scenes) {
      const midSec = (Number(s.startSec || 0) + Number(s.endSec || 0)) / 2;
      const f = Math.min(totalFrames - 1, Math.max(0, Math.round(midSec * fps)));
      samples.add(f);
    }
  } else {
    samples.add(Math.floor(totalFrames / 2));
    if (totalFrames >= 10) {
      samples.add(Math.floor(totalFrames * 0.25));
      samples.add(Math.floor(totalFrames * 0.75));
    }
  }
  return samples;
}

function spawnFfmpegPipeEncoder({ ffmpegBin, fps, outPath, audioPath, imageFormat = "jpeg" }) {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const muxArgs = buildPipeMuxArgs({ fps, outPath, audioPath, imageFormat });
  const { file, args: execArgs, extraOptions } = resolveExecInvocation(ffmpegBin, muxArgs);
  const proc = spawn(file, execArgs, {
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
    ...extraOptions
  });

  let stderrBuf = "";
  proc.stderr?.on("data", (chunk) => {
    stderrBuf = (stderrBuf + chunk.toString("utf8")).slice(-8192);
  });
  proc.stdin?.on("error", () => {});

  const exitPromise = new Promise((resolveExit, rejectExit) => {
    proc.once("error", (err) => {
      if (err?.code === "ENOENT") rejectExit(new Error(`Required binary "${ffmpegBin}" was not found in PATH.`));
      else rejectExit(err);
    });
    proc.once("close", (code) => {
      if (code === 0) resolveExit({ ok: true });
      else rejectExit(new Error(`${ffmpegBin} exited with code ${code}: ${stderrBuf.trim() || "unknown error"}`));
    });
  });

  async function writeFrame(pngBuf) {
    if (proc.exitCode !== null) {
      await exitPromise;
      throw new Error("FFmpeg encoder closed unexpectedly before all frames were written.");
    }
    if (!proc.stdin.write(pngBuf)) {
      await once(proc.stdin, "drain");
    }
  }

  async function finish() {
    proc.stdin.end();
    await exitPromise;
  }

  function abort() {
    try { proc.stdin.destroy(); } catch { /* ignore */ }
    if (proc.exitCode === null) {
      try { proc.kill("SIGTERM"); } catch { /* ignore */ }
    }
  }

  return { writeFrame, finish, abort };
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
      data: { type: "string", default: "" },
      "safe-zone": { type: "string", default: "" },
      "check-layout": { type: "boolean", default: false },
      ffmpeg: { type: "string", default: process.env.FFMPEG_PATH || "ffmpeg" },
      browser: { type: "string", default: "" },
      "playwright-module": { type: "string", default: "" },
      "allow-blank": { type: "boolean", default: false },
      "image-format": { type: "string", default: "jpeg" },
      "jpeg-quality": { type: "string", default: "94" },
      help: { type: "boolean", short: "h", default: false }
    },
    strict: true
  });

  if (values.help) return { help: true };
  if (!values.entry?.trim()) throw new TypeError("--entry is required");
  if (!values.out?.trim()) throw new TypeError("--out is required");

  const { width, height } = parseResolutionString(values.resolution);
  const fps = parseStrictPositiveNumber(values.fps, "--fps");
  if (fps > 240) throw new TypeError(`Invalid --fps "${values.fps}". Must be in (0, 240].`);

  let dataPayload = null;
  if (values.data.trim()) {
    const dataPath = path.resolve(values.data.trim());
    if (!fs.existsSync(dataPath) || !fs.statSync(dataPath).isFile()) {
      throw new Error(`Data JSON file not found: ${dataPath}`);
    }
    dataPayload = JSON.parse(fs.readFileSync(dataPath, "utf8"));
  }

  let durationSec =
    values.duration !== undefined
      ? parseStrictPositiveNumber(values.duration, "--duration")
      : Number(dataPayload?.totalDurationSec ?? dataPayload?.timeline?.totalDurationSec ?? 5);
  let previewSeconds = null;
  if (values["preview-seconds"] !== undefined) {
    previewSeconds = parseStrictPositiveNumber(values["preview-seconds"], "--preview-seconds");
    durationSec = Math.min(durationSec, previewSeconds);
  }

  let audioPath = null;
  if (values.audio.trim()) {
    audioPath = path.resolve(values.audio.trim());
    if (!fs.existsSync(audioPath) || !fs.statSync(audioPath).isFile()) {
      throw new Error(`Audio file not found: ${audioPath}`);
    }
  }

  const safeZone = parseSafeZoneArg(values["safe-zone"]) || dataPayload?.brand?.safeZones || null;
  const rawFormat = String(values["image-format"] || "jpeg").trim().toLowerCase();
  if (rawFormat !== "jpeg" && rawFormat !== "png") {
    throw new TypeError(`Invalid --image-format "${values["image-format"]}". Expected "jpeg" or "png".`);
  }
  const jpegQuality = Math.max(1, Math.min(100, Math.round(Number(values["jpeg-quality"] ?? 94) || 94)));

  return {
    help: false,
    entry: values.entry.trim(),
    targetUrl: resolveEntryUrl(values.entry),
    outPath: path.resolve(values.out.trim()),
    width,
    height,
    fps,
    durationSec,
    previewSeconds,
    totalFrames: Math.max(1, Math.round(durationSec * fps)),
    audioPath,
    dataPayload,
    safeZone,
    checkLayout: Boolean(values["check-layout"]),
    ffmpegBin: values.ffmpeg,
    browserBin: values.browser.trim(),
    playwrightModule: values["playwright-module"].trim(),
    allowBlank: Boolean(values["allow-blank"]),
    imageFormat: rawFormat,
    jpegQuality
  };
}

export async function runCanvasRender(opts) {
  let staticServer = null;
  let encoder = null;
  const layoutFindings = [];
  const qaSampleFrames = computeQaSampleFrames(opts.totalFrames, opts.fps, opts.dataPayload);

  try {
    let effectiveTargetUrl = opts.targetUrl;
    if (effectiveTargetUrl.startsWith("file://")) {
      const localPath = fileURLToPath(new URL(effectiveTargetUrl));
      const rootDir = findCompositionRoot(localPath);
      staticServer = await startLocalStaticServer(rootDir);
      effectiveTargetUrl = staticServer.toHttpUrl(localPath);
    }

    encoder = spawnFfmpegPipeEncoder({
      ffmpegBin: opts.ffmpegBin,
      fps: opts.fps,
      outPath: opts.outPath,
      audioPath: opts.audioPath,
      imageFormat: opts.imageFormat
    });

    const onFrameCaptured = async (frame, frameBuf, capturePngSampleFn, evalLayoutFn) => {
      if (qaSampleFrames.has(frame)) {
        if (!opts.allowBlank) {
          const pngSample = opts.imageFormat === "png" ? frameBuf : await capturePngSampleFn();
          assertNonBlankPng(pngSample, { allowBlank: false, label: `Scene QA sample frame #${frame + 1}` });
        }
        if (opts.checkLayout && typeof evalLayoutFn === "function") {
          const probe = await evalLayoutFn();
          if (probe && (!probe.fontsLoaded || probe.clipped.length > 0 || probe.collisions.length > 0)) {
            layoutFindings.push({ frame, timeSec: Math.round((frame / opts.fps) * 1000) / 1000, ...probe });
          }
        }
      }
      await encoder.writeFrame(frameBuf);
    };

    const hasPw = Boolean(opts.playwrightModule && fs.existsSync(opts.playwrightModule));
    let renderer = "cdp";

    if (hasPw) {
      renderer = "playwright";
      const pw = await import(pathToFileURL(path.resolve(opts.playwrightModule)).href);
      const chromium = pw.chromium || pw.default?.chromium;
      const browser = await chromium.launch({
        headless: true,
        args: ["--use-gl=angle", "--enable-webgl", "--ignore-gpu-blocklist"]
      });
      try {
        const page = await browser.newPage({ viewport: { width: opts.width, height: opts.height }, deviceScaleFactor: 1 });
        const browserErrors = [];
        attachPlaywrightErrorListeners(page, browserErrors);
        await page.addInitScript(buildVctInitScript(opts.dataPayload));
        await page.goto(effectiveTargetUrl, { waitUntil: "networkidle", timeout: 45000 });
        await page.evaluate(() => document.fonts?.ready);
        assertNoBrowserErrors(browserErrors, "Canvas scene JS error");

        const shotOpts = opts.imageFormat === "png" ? { type: "png" } : { type: "jpeg", quality: opts.jpegQuality };
        for (let frame = 0; frame < opts.totalFrames; frame += 1) {
          const timeSec = frame / opts.fps;
          await page.evaluate(({ f, t, rate }) => window.__VCT_ADVANCE_FRAME(f, t, rate), {
            f: frame,
            t: timeSec,
            rate: opts.fps
          });
          assertNoBrowserErrors(browserErrors, "Canvas scene JS error");
          const frameBuf = await page.screenshot(shotOpts);
          await onFrameCaptured(
            frame,
            frameBuf,
            () => page.screenshot({ type: "png" }),
            () => page.evaluate(buildCanvasLayoutProbeExpression(opts.safeZone))
          );
        }
      } finally {
        await browser.close();
      }
    } else {
      const resolvedBrowser = opts.browserBin || findBrowserBinary();
      if (!resolvedBrowser || !fs.existsSync(resolvedBrowser)) {
        throw new Error("No Chrome, Edge, Chromium, or Playwright runtime found. Run vct_doctor for install instructions.");
      }
      const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cdp-profile-"));
      let browserProc = null;
      let cdp = null;
      let detach = null;
      try {
        const launched = await launchHeadlessCdpBrowser(resolvedBrowser, profileDir, opts.width, opts.height);
        browserProc = launched.child;
        cdp = await createCdpClient(launched.wsUrl);
        await cdp.send("Page.enable");
        await cdp.send("Runtime.enable");
        const browserErrors = [];
        detach = attachCdpErrorListeners(cdp, browserErrors);
        await cdp.send("Emulation.setDeviceMetricsOverride", {
          width: opts.width,
          height: opts.height,
          deviceScaleFactor: 1,
          mobile: false
        });
        await cdp.send("Page.addScriptToEvaluateOnNewDocument", {
          source: buildVctInitScript(opts.dataPayload)
        });
        const loaded = cdp.waitForEvent("Page.loadEventFired", 45000);
        loaded.catch(() => {});
        await cdp.send("Page.navigate", { url: effectiveTargetUrl });
        await loaded;
        await evaluateChecked(cdp, "document.fonts ? document.fonts.ready : Promise.resolve()");
        assertNoBrowserErrors(browserErrors, "Canvas scene JS error");

        const cdpShotParams = opts.imageFormat === "png"
          ? { format: "png" }
          : { format: "jpeg", quality: opts.jpegQuality, optimizeForSpeed: true };
        for (let frame = 0; frame < opts.totalFrames; frame += 1) {
          const timeSec = frame / opts.fps;
          await evaluateChecked(cdp, `window.__VCT_ADVANCE_FRAME(${frame}, ${timeSec}, ${opts.fps})`);
          assertNoBrowserErrors(browserErrors, "Canvas scene JS error");
          const shot = await cdp.send("Page.captureScreenshot", cdpShotParams);
          const frameBuf = Buffer.from(shot.data, "base64");
          await onFrameCaptured(
            frame,
            frameBuf,
            async () => {
              const pngShot = await cdp.send("Page.captureScreenshot", { format: "png" });
              return Buffer.from(pngShot.data, "base64");
            },
            async () => {
              const res = await cdp.send("Runtime.evaluate", {
                expression: buildCanvasLayoutProbeExpression(opts.safeZone),
                returnByValue: true
              });
              return res?.result?.value ?? null;
            }
          );
        }
      } finally {
        if (detach) detach();
        if (cdp) {
          try { cdp.close(); } catch { /* ignore */ }
        }
        await terminateBrowserProcess(browserProc);
        try {
          fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
        } catch {
          // Best-effort cleanup
        }
      }
    }

    await encoder.finish();
    encoder = null;

    if (opts.checkLayout && layoutFindings.length > 0) {
      throw new Error(`Layout/safe-zone QA failed on ${layoutFindings.length} sampled frame(s): ${JSON.stringify(layoutFindings[0])}`);
    }

    return {
      ok: true,
      entry: opts.entry,
      outPath: opts.outPath,
      width: opts.width,
      height: opts.height,
      fps: opts.fps,
      durationSec: opts.durationSec,
      totalFrames: opts.totalFrames,
      renderer,
      streamingPipe: true,
      layoutFindings
    };
  } catch (err) {
    if (encoder) encoder.abort();
    throw err;
  } finally {
    if (staticServer) await staticServer.close();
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
