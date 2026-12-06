#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { pathToFileURL } from "node:url";
import { parseArgs, promisify } from "node:util";
import { resolveExecInvocation } from "../../lib/doctor.js";

const execFileAsync = promisify(execFile);

function findSystemFontFile() {
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Windows\\Fonts\\arial.ttf",
          "C:\\Windows\\Fonts\\segoeui.ttf",
          "C:\\Windows\\Fonts\\consola.ttf"
        ]
      : process.platform === "darwin"
        ? [
            "/System/Library/Fonts/Helvetica.ttc",
            "/Library/Fonts/Arial.ttf"
          ]
        : [
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
            "/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf"
          ];
  return candidates.find((p) => fs.existsSync(p)) || null;
}

function escapeFfmpegPath(filePath) {
  return String(filePath || "")
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "'\\\\\\''");
}

function formatTs(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}`;
}

async function runExec(bin, args, timeoutMs = 120000) {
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

async function captureHtmlWithBrowser({ target, outPng, browserBin, playwrightModule, width = 1280, height = 720 }) {
  let targetUrl;
  if (/^(https?|file):\/\//i.test(target)) {
    const parsed = new URL(target);
    if (!["http:", "https:", "file:"].includes(parsed.protocol)) {
      throw new Error(`Unsupported URL protocol "${parsed.protocol}" for shot target: ${target}`);
    }
    targetUrl = parsed.href;
  } else {
    const resolvedTarget = path.resolve(target);
    if (!fs.existsSync(resolvedTarget) || !fs.statSync(resolvedTarget).isFile()) {
      throw new Error(`HTML shot file not found: ${resolvedTarget}`);
    }
    targetUrl = pathToFileURL(resolvedTarget).href;
  }

  if (playwrightModule && fs.existsSync(playwrightModule)) {
    const pw = await import(pathToFileURL(path.resolve(playwrightModule)).href);
    const chromium = pw.chromium || pw.default?.chromium;
    if (chromium) {
      const browser = await chromium.launch({ headless: true });
      try {
        const page = await browser.newPage({ viewport: { width, height } });
        await page.goto(targetUrl, { waitUntil: "networkidle", timeout: 30000 });
        await page.screenshot({ path: outPng });
      } finally {
        await browser.close();
      }
      return;
    }
  }

  if (!browserBin || !fs.existsSync(browserBin)) {
    throw new Error(
      `HTML/URL shot capture requires Chrome/Edge or workspace Playwright (no browser binary found for "${target}").`
    );
  }

  await runExec(
    browserBin,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--no-first-run",
      "--no-default-browser-check",
      `--window-size=${width},${height}`,
      `--screenshot=${path.resolve(outPng)}`,
      targetUrl
    ],
    45000
  );
  if (!fs.existsSync(outPng)) {
    throw new Error(`Browser screenshot did not produce output file: ${outPng}`);
  }
}

function buildDrawtextOpt(fontFile) {
  return fontFile ? `fontfile='${escapeFfmpegPath(fontFile)}':` : "";
}

async function runVideoContactSheet({ videoPath, outPath, stillsDir, mode, interval, cols, rows, tileWidth, ffmpegBin }) {
  const resolvedVideo = path.resolve(videoPath);
  if (!fs.existsSync(resolvedVideo) || !fs.statSync(resolvedVideo).isFile()) {
    throw new Error(`Video file not found: ${resolvedVideo}`);
  }

  const fontOpt = buildDrawtextOpt(findSystemFontFile());
  const timestampDrawtext = `drawtext=${fontOpt}text='%{pts\\:hms}':fontcolor=white:fontsize=15:box=1:boxcolor=black@0.65:boxborderw=4:x=8:y=8`;

  if (mode === "stills") {
    const resolvedStills = path.resolve(stillsDir || path.join(path.dirname(path.resolve(outPath)), "stills"));
    fs.mkdirSync(resolvedStills, { recursive: true });
    for (const entry of fs.readdirSync(resolvedStills)) {
      if (/^still_\d+\.png$/i.test(entry)) {
        fs.rmSync(path.join(resolvedStills, entry), { force: true });
      }
    }

    const maxFrames = cols * rows;
    const vf = [`fps=1/${interval}`, `scale=${tileWidth}:-1`, timestampDrawtext].join(",");
    const patternOut = path.join(resolvedStills, "still_%02d.png");
    await runExec(ffmpegBin, ["-y", "-i", resolvedVideo, "-vf", vf, "-frames:v", String(maxFrames), patternOut], 120000);

    const stillPaths = fs
      .readdirSync(resolvedStills)
      .filter((entry) => /^still_\d+\.png$/i.test(entry))
      .sort()
      .map((entry) => path.join(resolvedStills, entry));

    return {
      ok: true,
      mode: "video_stills",
      videoPath: resolvedVideo,
      outPath: null,
      stillsDir: resolvedStills,
      stillPaths,
      columns: cols,
      rows,
      tileWidth,
      intervalSeconds: interval,
      shotCount: stillPaths.length
    };
  }

  const resolvedOut = path.resolve(outPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });

  const vf = [`fps=1/${interval}`, `scale=${tileWidth}:-1`, timestampDrawtext, `tile=${cols}x${rows}`].join(",");

  await runExec(ffmpegBin, ["-y", "-i", resolvedVideo, "-vf", vf, "-frames:v", "1", resolvedOut], 120000);
  return {
    ok: true,
    mode: "video_contact_sheet",
    videoPath: resolvedVideo,
    outPath: resolvedOut,
    stillsDir: null,
    stillPaths: [],
    columns: cols,
    rows,
    tileWidth,
    intervalSeconds: interval,
    shotCount: 0
  };
}

function resolveAssetPath(assetPath, fallbackDir) {
  if (path.isAbsolute(assetPath)) return assetPath;
  const cwdCandidate = path.resolve(assetPath);
  if (fs.existsSync(cwdCandidate)) return cwdCandidate;
  return path.resolve(fallbackDir, assetPath);
}

async function renderShotStill({
  shot,
  idx,
  cumSec,
  stillsDir,
  shotsBaseDir,
  tileWidth,
  tileHeight,
  ffmpegBin,
  browserBin,
  playwrightModule,
  fontOpt
}) {
  const shotId = String(shot.index ?? idx + 1).padStart(2, "0");
  const rawPath = path.join(stillsDir, `_raw_shot_${shotId}.png`);
  const finalPath = path.join(stillsDir, `shot_${shotId}.png`);
  const tempFiles = [rawPath];

  const writeTempText = (suffix, content) => {
    const txtPath = path.join(stillsDir, `_txt_${shotId}_${suffix}.txt`);
    const safeText = String(content || "").replace(/\r?\n/g, " ") || " ";
    fs.writeFileSync(txtPath, safeText, "utf8");
    tempFiles.push(txtPath);
    return txtPath;
  };

  try {
    if (shot.imagePath) {
      const img = resolveAssetPath(shot.imagePath, shotsBaseDir);
      if (!fs.existsSync(img) || !fs.statSync(img).isFile()) {
        throw new Error(`Shot #${shotId} imagePath not found: ${img}`);
      }
      fs.copyFileSync(img, rawPath);
    } else if (shot.sourcePath || shot.videoPath) {
      const vid = resolveAssetPath(shot.sourcePath || shot.videoPath, shotsBaseDir);
      if (!fs.existsSync(vid) || !fs.statSync(vid).isFile()) {
        throw new Error(`Shot #${shotId} video not found: ${vid}`);
      }
      const ts = Number.isFinite(shot.timestampSec) && shot.timestampSec >= 0 ? shot.timestampSec : 0;
      await runExec(ffmpegBin, ["-y", "-ss", ts.toFixed(2), "-i", vid, "-frames:v", "1", rawPath], 45000);
    } else if (shot.htmlPath) {
      const target = resolveAssetPath(shot.htmlPath, shotsBaseDir);
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        throw new Error(`Shot #${shotId} htmlPath not found: ${target}`);
      }
      await captureHtmlWithBrowser({
        target,
        outPng: rawPath,
        browserBin,
        playwrightModule
      });
    } else if (shot.url) {
      let parsedUrl;
      try {
        parsedUrl = new URL(String(shot.url));
      } catch {
        throw new Error(`Shot #${shotId} has invalid url: ${shot.url}`);
      }
      if (!["http:", "https:", "file:"].includes(parsedUrl.protocol)) {
        throw new Error(
          `Shot #${shotId} url must use http://, https://, or file:// protocol (received "${parsedUrl.protocol}").`
        );
      }
      await captureHtmlWithBrowser({
        target: parsedUrl.href,
        outPng: rawPath,
        browserBin,
        playwrightModule
      });
    } else {
      const titleFile = writeTempText("title", (shot.title || `Shot ${shotId}`).slice(0, 32));
      const kindFile = writeTempText("kind", `${shot.kind || "scene"} | ${shot.durationSec ?? 3}s`);
      const cardVf = [
        `drawtext=${fontOpt}textfile='${escapeFfmpegPath(titleFile)}':expansion=none:fontcolor=#F8FAFC:fontsize=18:x=(w-text_w)/2:y=(h-text_h)/2-12`,
        `drawtext=${fontOpt}textfile='${escapeFfmpegPath(kindFile)}':expansion=none:fontcolor=#94A3B8:fontsize=13:x=(w-text_w)/2:y=(h-text_h)/2+16`
      ].join(",");
      await runExec(
        ffmpegBin,
        ["-y", "-f", "lavfi", "-i", `color=c=#12131A:s=${tileWidth}x${tileHeight}:d=0.1`, "-vf", cardVf, "-frames:v", "1", rawPath],
        30000
      );
    }

    const labelFile = writeTempText("label", `#${shotId} ${formatTs(cumSec)} ${(shot.title || "").slice(0, 22)}`.trim());
    const labelVf = [
      `scale=${tileWidth}:${tileHeight}:force_original_aspect_ratio=decrease`,
      `pad=${tileWidth}:${tileHeight}:(ow-iw)/2:(oh-ih)/2:color=#0F172A`,
      `drawtext=${fontOpt}textfile='${escapeFfmpegPath(labelFile)}':expansion=none:fontcolor=white:fontsize=14:box=1:boxcolor=black@0.7:boxborderw=4:x=8:y=8`
    ].join(",");

    await runExec(ffmpegBin, ["-y", "-i", rawPath, "-vf", labelVf, "-frames:v", "1", finalPath], 30000);
    return finalPath;
  } finally {
    for (const tmp of tempFiles) {
      fs.rmSync(tmp, { force: true });
    }
  }
}

async function runShotsContactSheet({
  shotsJsonPath,
  outPath,
  stillsDir,
  mode,
  cols,
  rows,
  tileWidth,
  ffmpegBin,
  browserBin,
  playwrightModule
}) {
  const resolvedJson = path.resolve(shotsJsonPath);
  if (!fs.existsSync(resolvedJson) || !fs.statSync(resolvedJson).isFile()) {
    throw new Error(`Shots JSON file not found: ${resolvedJson}`);
  }
  const parsed = JSON.parse(fs.readFileSync(resolvedJson, "utf8"));
  const shots = Array.isArray(parsed) ? parsed : parsed?.shots;
  if (!Array.isArray(shots) || shots.length === 0) {
    throw new Error(`Shots JSON "${resolvedJson}" must contain a non-empty shots array.`);
  }

  const resolvedOut = outPath ? path.resolve(outPath) : null;
  const resolvedStills = path.resolve(
    stillsDir || (resolvedOut ? path.join(path.dirname(resolvedOut), "stills") : path.join(path.dirname(resolvedJson), "stills"))
  );
  fs.mkdirSync(resolvedStills, { recursive: true });

  const tileHeight = Math.round((tileWidth * 9) / 16);
  const fontOpt = buildDrawtextOpt(findSystemFontFile());
  const stillPaths = [];
  let cumSec = 0;

  for (let i = 0; i < shots.length; i += 1) {
    const shot = shots[i];
    const still = await renderShotStill({
      shot,
      idx: i,
      cumSec,
      stillsDir: resolvedStills,
      shotsBaseDir: path.dirname(resolvedJson),
      tileWidth,
      tileHeight,
      ffmpegBin,
      browserBin,
      playwrightModule,
      fontOpt
    });
    stillPaths.push(still);
    cumSec += Number.isFinite(shot.durationSec) && shot.durationSec > 0 ? shot.durationSec : 3;
  }

  const actualRows = Math.max(rows, Math.ceil(stillPaths.length / cols));
  if (mode === "stills") {
    return {
      ok: true,
      mode: "shots_stills",
      outPath: null,
      stillsDir: resolvedStills,
      stillPaths,
      columns: cols,
      rows: actualRows,
      tileWidth,
      shotCount: shots.length
    };
  }

  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
  if (stillPaths.length === 1) {
    fs.copyFileSync(stillPaths[0], resolvedOut);
  } else {
    const inputs = stillPaths.flatMap((p) => ["-i", p]);
    const streamTags = stillPaths.map((_, idx) => `[${idx}:v]`).join("");
    const filterComplex = `${streamTags}concat=n=${stillPaths.length}:v=1:a=0,tile=${cols}x${actualRows}[out]`;
    await runExec(
      ffmpegBin,
      ["-y", ...inputs, "-filter_complex", filterComplex, "-map", "[out]", "-frames:v", "1", resolvedOut],
      90000
    );
  }

  return {
    ok: true,
    mode: "shots_contact_sheet",
    outPath: resolvedOut,
    stillsDir: resolvedStills,
    stillPaths,
    columns: cols,
    rows: actualRows,
    tileWidth,
    shotCount: shots.length
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      video: { type: "string" },
      "shots-json": { type: "string" },
      out: { type: "string" },
      "stills-dir": { type: "string" },
      mode: { type: "string", default: "contact_sheet" },
      interval: { type: "string", default: "2" },
      columns: { type: "string", default: "4" },
      rows: { type: "string", default: "3" },
      "tile-width": { type: "string", default: "320" },
      ffmpeg: { type: "string", default: "ffmpeg" },
      browser: { type: "string", default: "" },
      "playwright-module": { type: "string", default: "" }
    },
    strict: true
  });

  const mode = values.mode;
  if (mode !== "contact_sheet" && mode !== "stills") {
    throw new Error(`Invalid --mode "${mode}". Expected "contact_sheet" or "stills".`);
  }
  if (mode === "contact_sheet" && !values.out) {
    throw new Error("--out is required when --mode is contact_sheet.");
  }
  if (mode === "stills" && !values["stills-dir"] && !values.out) {
    throw new Error("--stills-dir or --out is required when --mode is stills.");
  }

  const cols = Number.parseInt(values.columns, 10);
  const rows = Number.parseInt(values.rows, 10);
  const tileWidth = Number.parseInt(values["tile-width"], 10);
  const interval = Number.parseFloat(values.interval);
  if (!Number.isSafeInteger(cols) || cols < 1 || cols > 12) throw new Error("Invalid --columns");
  if (!Number.isSafeInteger(rows) || rows < 1 || rows > 12) throw new Error("Invalid --rows");
  if (!Number.isSafeInteger(tileWidth) || tileWidth < 120 || tileWidth > 960) throw new Error("Invalid --tile-width");
  if (!Number.isFinite(interval) || interval <= 0) throw new Error("Invalid --interval");

  let result;
  if (values["shots-json"]) {
    result = await runShotsContactSheet({
      shotsJsonPath: values["shots-json"],
      outPath: values.out,
      stillsDir: values["stills-dir"],
      mode,
      cols,
      rows,
      tileWidth,
      ffmpegBin: values.ffmpeg,
      browserBin: values.browser,
      playwrightModule: values["playwright-module"]
    });
  } else if (values.video) {
    result = await runVideoContactSheet({
      videoPath: values.video,
      outPath: values.out,
      stillsDir: values["stills-dir"],
      mode,
      interval,
      cols,
      rows,
      tileWidth,
      ffmpegBin: values.ffmpeg
    });
  } else {
    throw new Error("Either --video or --shots-json must be provided.");
  }

  process.stdout.write(JSON.stringify(result) + "\n");
}

main().catch((err) => {
  process.stderr.write(`Error: ${err?.message || String(err)}\n`);
  process.exit(1);
});
