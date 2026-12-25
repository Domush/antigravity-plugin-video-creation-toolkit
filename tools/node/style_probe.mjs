#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { parseArgs, promisify } from "node:util";
import { resolveExecInvocation } from "../../lib/doctor.js";

const execFileAsync = promisify(execFile);

function computeAspectRatio(width, height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return "16:9";
  }
  const ratio = width / height;
  const canonical = [
    { label: "21:9", value: 21 / 9, tol: 0.1 },
    { label: "16:9", value: 16 / 9, tol: 0.08 },
    { label: "1:1", value: 1, tol: 0.06 },
    { label: "4:5", value: 4 / 5, tol: 0.06 },
    { label: "9:16", value: 9 / 16, tol: 0.06 }
  ];
  let best = null;
  for (const cand of canonical) {
    const diff = Math.abs(ratio - cand.value);
    if (diff <= cand.tol && (!best || diff < best.diff)) {
      best = { label: cand.label, diff };
    }
  }
  if (best) return best.label;
  // Snap any remaining aspect ratio to the closest supported canonical ratio so downstream format validation succeeds.
  let closest = canonical[0];
  let minDiff = Math.abs(ratio - closest.value);
  for (const cand of canonical.slice(1)) {
    const diff = Math.abs(ratio - cand.value);
    if (diff < minDiff) {
      closest = cand;
      minDiff = diff;
    }
  }
  return closest.label;
}

function parseFps(rateStr) {
  if (typeof rateStr !== "string" || !rateStr.includes("/")) {
    const n = Number.parseFloat(rateStr);
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
  }
  const [nStr, dStr] = rateStr.split("/");
  const n = Number.parseFloat(nStr);
  const d = Number.parseFloat(dStr);
  return Number.isFinite(n) && Number.isFinite(d) && d !== 0 ? Math.round((n / d) * 100) / 100 : null;
}

function slugify(name) {
  return name.replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").toLowerCase() || "video";
}

function toHex(r, g, b) {
  const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, "0").toUpperCase())
      .join("")
  );
}

function colorDistance(a, b) {
  return Math.sqrt((a.r - b.r) ** 2 + (a.g - b.g) ** 2 + (a.b - b.b) ** 2);
}

function rgbLuminance(c) {
  return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
}

function rgbSaturation(c) {
  const max = Math.max(c.r, c.g, c.b);
  const min = Math.min(c.r, c.g, c.b);
  return max === 0 ? 0 : (max - min) / max;
}

function extractDominantColors(rawBuffer, maxColors = 5) {
  if (!Buffer.isBuffer(rawBuffer) || rawBuffer.length < 3) {
    return [];
  }
  const buckets = new Map();
  for (let i = 0; i + 2 < rawBuffer.length; i += 3) {
    const r = rawBuffer[i];
    const g = rawBuffer[i + 1];
    const b = rawBuffer[i + 2];
    const qr = Math.min(248, (r >> 4) * 16 + 8);
    const qg = Math.min(248, (g >> 4) * 16 + 8);
    const qb = Math.min(248, (b >> 4) * 16 + 8);
    const key = (qr << 16) | (qg << 8) | qb;
    const entry = buckets.get(key);
    if (entry) {
      entry.count += 1;
      entry.sumR += r;
      entry.sumG += g;
      entry.sumB += b;
    } else {
      buckets.set(key, { count: 1, sumR: r, sumG: g, sumB: b });
    }
  }

  const sorted = Array.from(buckets.values())
    .map((e) => {
      const r = Math.round(e.sumR / e.count);
      const g = Math.round(e.sumG / e.count);
      const b = Math.round(e.sumB / e.count);
      return { r, g, b, count: e.count, hex: toHex(r, g, b) };
    })
    .sort((a, b) => b.count - a.count);

  const selected = [];
  for (const cand of sorted) {
    if (selected.every((s) => colorDistance(s, cand) >= 42)) {
      selected.push(cand);
      if (selected.length >= maxColors) break;
    }
  }
  return selected;
}

async function runExec(bin, args, { encoding = "utf8", timeoutMs = 120000 } = {}) {
  try {
    const { file, args: execArgs, extraOptions } = resolveExecInvocation(bin, args);
    return await execFileAsync(file, execArgs, {
      encoding,
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 24 * 1024 * 1024,
      ...extraOptions
    });
  } catch (err) {
    if (err?.code === "ENOENT") {
      throw new Error(`Required binary "${bin}" was not found in PATH.`);
    }
    const stderrText = Buffer.isBuffer(err?.stderr) ? err.stderr.toString("utf8") : err?.stderr || "";
    throw new Error(`${bin} failed: ${stderrText.trim() || err?.message || "unknown error"}`);
  }
}

async function probeSingleVideo(videoPath, idx, { outDir, sceneThreshold, ffmpegBin, ffprobeBin }) {
  const resolved = path.resolve(videoPath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`Reference video not found: ${resolved}`);
  }

  const probeRes = await runExec(ffprobeBin, [
    "-v",
    "quiet",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    resolved
  ]);
  const parsed = JSON.parse(probeRes.stdout || "{}");
  const streams = Array.isArray(parsed.streams) ? parsed.streams : [];
  const fmt = parsed.format || {};
  const vStream = streams.find((s) => s.codec_type === "video");
  const aStream = streams.find((s) => s.codec_type === "audio");
  if (!vStream) {
    throw new Error(`No video stream found in reference file: ${resolved}`);
  }

  const width = vStream.width || 1920;
  const height = vStream.height || 1080;
  const aspectRatio = computeAspectRatio(width, height);
  const fps = parseFps(vStream.avg_frame_rate || vStream.r_frame_rate) || 30;
  const durationSec = fmt.duration ? Math.round(Number.parseFloat(fmt.duration) * 100) / 100 : 0;

  let audioLoudness = null;
  if (aStream) {
    const volRes = await runExec(ffmpegBin, [
      "-i",
      resolved,
      "-af",
      "volumedetect",
      "-vn",
      "-sn",
      "-dn",
      "-f",
      "null",
      "-"
    ]);
    const meanM = /mean_volume:\s*([-\d.]+)\s*dB/i.exec(volRes.stderr || "");
    const maxM = /max_volume:\s*([-\d.]+)\s*dB/i.exec(volRes.stderr || "");
    audioLoudness = {
      meanDb: meanM ? Number.parseFloat(meanM[1]) : null,
      maxDb: maxM ? Number.parseFloat(maxM[1]) : null
    };
  }

  const sceneRes = await runExec(ffmpegBin, [
    "-i",
    resolved,
    "-vf",
    `select='gt(scene,${sceneThreshold})',showinfo`,
    "-f",
    "null",
    "-"
  ]);
  const sceneCutTimestamps = [];
  const ptsRegex = /pts_time:\s*([\d.]+)/g;
  let match;
  while ((match = ptsRegex.exec(sceneRes.stderr || "")) !== null) {
    const ts = Math.round(Number.parseFloat(match[1]) * 100) / 100;
    if (Number.isFinite(ts)) {
      sceneCutTimestamps.push(ts);
    }
  }

  const cutCount = sceneCutTimestamps.length;
  const cutsPerMinute = durationSec > 0 ? Math.round(((cutCount / durationSec) * 60) * 100) / 100 : 0;
  const avgShotSeconds = durationSec > 0 ? Math.round((durationSec / (cutCount + 1)) * 100) / 100 : 0;

  const sampleInterval = Math.max(0.5, Math.round((Math.max(durationSec, 4) / 12) * 100) / 100);
  const rgbRes = await runExec(
    ffmpegBin,
    ["-i", resolved, "-vf", `fps=1/${sampleInterval},scale=64:36,format=rgb24`, "-f", "rawvideo", "pipe:1"],
    { encoding: "buffer" }
  );
  const palette = extractDominantColors(rgbRes.stdout, 5);

  const sheetPath = path.join(outDir, `${idx + 1}_${slugify(path.parse(resolved).name)}_style_sheet.png`);
  const sheetVf = `fps=1/${sampleInterval},scale=320:-1,tile=4x3`;
  await runExec(ffmpegBin, ["-y", "-i", resolved, "-vf", sheetVf, "-frames:v", "1", sheetPath]);

  return {
    videoPath: resolved,
    resolution: `${width}x${height}`,
    width,
    height,
    aspectRatio,
    fps,
    durationSec,
    videoCodec: vStream.codec_name || null,
    audioCodec: aStream?.codec_name || null,
    audioLoudness,
    cutCount,
    cutsPerMinute,
    avgShotSeconds,
    sceneCutTimestamps,
    dominantColors: palette.map((c) => c.hex),
    paletteDetails: palette,
    contactSheetPath: sheetPath
  };
}

function derivePaletteRoles(analyses) {
  const allColors = analyses.flatMap((a) => a.paletteDetails || []);
  if (allColors.length === 0) {
    return {
      background: "#12131A",
      surface: "#1E202B",
      primary: "#4285F4",
      accent: "#F43F5E",
      text: "#F8FAFC"
    };
  }
  const byLum = [...allColors].sort((a, b) => rgbLuminance(a) - rgbLuminance(b));
  const bySat = [...allColors].sort((a, b) => rgbSaturation(b) - rgbSaturation(a));
  const bg = byLum[0].hex;
  const surface = (byLum[Math.min(1, byLum.length - 1)] || byLum[0]).hex;
  const text = rgbLuminance(byLum[byLum.length - 1]) > 160 ? byLum[byLum.length - 1].hex : "#F8FAFC";
  const primary = bySat[0].hex;
  const accent = (bySat.find((c) => c.hex !== primary && colorDistance(c, bySat[0]) >= 35) || bySat[0]).hex;
  return { background: bg, surface, primary, accent, text };
}

function deriveMediumHints({ avgCpm, avgShotSec, colors, avgMeanDb }) {
  const parseHexLum = (hex) => {
    const clean = String(hex || "").replace(/^#/, "");
    if (clean.length !== 6) return 128;
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const parseHexSat = (hex) => {
    const clean = String(hex || "").replace(/^#/, "");
    if (clean.length !== 6) return 0;
    const r = Number.parseInt(clean.slice(0, 2), 16);
    const g = Number.parseInt(clean.slice(2, 4), 16);
    const b = Number.parseInt(clean.slice(4, 6), 16);
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    return max === 0 ? 0 : (max - min) / max;
  };

  const cadence = avgCpm >= 18 ? "fast-kinetic" : avgCpm >= 8 ? "balanced" : "measured-editorial";
  const brightness = parseHexLum(colors.background) < 90 ? "dark" : parseHexLum(colors.background) > 175 ? "light" : "mid-tone";
  const saturation = Math.max(parseHexSat(colors.primary), parseHexSat(colors.accent)) >= 0.5 ? "high-contrast" : "muted";
  const motionTags = [];
  if (avgCpm >= 18) motionTags.push("rapid-cuts", "kinetic");
  else if (avgCpm >= 8) motionTags.push("dynamic-cuts");
  else motionTags.push("long-takes", "calm");
  if (avgShotSec > 0 && avgShotSec <= 3) motionTags.push("short-beats");
  if (brightness === "dark") motionTags.push("dark-ui");
  if (saturation === "high-contrast") motionTags.push("accent-driven");
  if (Number.isFinite(avgMeanDb) && avgMeanDb > -18) motionTags.push("punchy-audio");

  return {
    cadence,
    brightness,
    saturation,
    tags: motionTags,
    contactSheetRecommended: true,
    note: "Review the generated contact sheet PNG(s) with read_file to pick the closest visual medium preset before applying medium."
  };
}

function buildExtractedAxes({ primary, avgCpm, avgShotSec, avgMeanDb, colors }) {
  const aspectRatio = primary.aspectRatio || "16:9";
  const suggestedTargetLufs = aspectRatio === "9:16" || aspectRatio === "4:5" ? -14 : -16;
  const maxShotSeconds = Math.max(1.5, Math.min(12, Math.round((avgShotSec || 4) * 10) / 10));
  const zoomOnEmphasis = (avgCpm ?? 0) >= 12;

  return {
    format: {
      resolution: primary.resolution,
      aspectRatio,
      fps: primary.fps,
      suggestedTargetLufs
    },
    theme: {
      source: "reference-video",
      colors
    },
    editorial: {
      pacing: {
        maxShotSeconds,
        cutsPerMinute: avgCpm,
        avgShotSeconds: avgShotSec,
        zoomOnEmphasis
      },
      measuredMeanDb: avgMeanDb
    },
    mediumHints: deriveMediumHints({ avgCpm, avgShotSec, colors, avgMeanDb })
  };
}

async function main() {
  const { values } = parseArgs({
    options: {
      video: { type: "string", multiple: true, default: [] },
      videos: { type: "string", default: "" },
      "out-dir": { type: "string", default: "" },
      "scene-threshold": { type: "string", default: "0.35" },
      ffmpeg: { type: "string", default: "ffmpeg" },
      ffprobe: { type: "string", default: "ffprobe" }
    },
    strict: true
  });

  const videoList = [
    ...values.video,
    ...(values.videos ? values.videos.split(",").map((s) => s.trim()) : [])
  ].filter(Boolean);
  if (videoList.length === 0 || videoList.length > 3) {
    throw new Error("style_probe requires 1 to 3 reference videos (--video or --videos).");
  }

  const sceneThreshold = Number.parseFloat(values["scene-threshold"]);
  if (!Number.isFinite(sceneThreshold) || sceneThreshold <= 0.01 || sceneThreshold >= 0.99) {
    throw new Error("--scene-threshold must be between 0.01 and 0.99.");
  }

  const outDir = path.resolve(values["out-dir"] || path.join(process.cwd(), ".vct", "style_probe"));
  fs.mkdirSync(outDir, { recursive: true });

  const analyses = [];
  for (let i = 0; i < videoList.length; i += 1) {
    analyses.push(
      await probeSingleVideo(videoList[i], i, {
        outDir,
        sceneThreshold,
        ffmpegBin: values.ffmpeg,
        ffprobeBin: values.ffprobe
      })
    );
  }

  const primary = analyses[0];
  const avgCpm = Math.round((analyses.reduce((s, a) => s + a.cutsPerMinute, 0) / analyses.length) * 100) / 100;
  const avgShotSec = Math.round((analyses.reduce((s, a) => s + a.avgShotSeconds, 0) / analyses.length) * 100) / 100;
  const meanLoudnessValues = analyses.map((a) => a.audioLoudness?.meanDb).filter((v) => Number.isFinite(v));
  const avgMeanDb = meanLoudnessValues.length
    ? Math.round((meanLoudnessValues.reduce((s, v) => s + v, 0) / meanLoudnessValues.length) * 10) / 10
    : null;

  const colors = derivePaletteRoles(analyses);
  const extractedAxes = buildExtractedAxes({ primary, avgCpm, avgShotSec, avgMeanDb, colors });

  const summary = {
    ok: true,
    outDir,
    videoCount: analyses.length,
    videos: analyses.map(({ paletteDetails: _unused, ...rest }) => rest),
    aggregate: {
      resolution: primary.resolution,
      aspectRatio: primary.aspectRatio,
      fps: primary.fps,
      avgCutsPerMinute: avgCpm,
      avgShotSeconds: avgShotSec,
      avgAudioMeanDb: avgMeanDb,
      colors,
      contactSheetPaths: analyses.map((a) => a.contactSheetPath)
    },
    extractedAxes
  };

  const reportPath = path.join(outDir, "style_probe.json");
  summary.reportPath = reportPath;
  fs.writeFileSync(reportPath, JSON.stringify(summary, null, 2) + "\n", "utf8");

  process.stdout.write(JSON.stringify(summary) + "\n");
}

main().catch((err) => {
  process.stderr.write(`Error: ${err?.message || String(err)}\n`);
  process.exit(1);
});
