import fs from "node:fs";
import path from "node:path";

function resolveFfprobeBin(ffmpegBin, explicitFfprobe = "") {
  if (explicitFfprobe && explicitFfprobe.trim()) return explicitFfprobe.trim();
  if (process.env.FFPROBE_PATH && process.env.FFPROBE_PATH.trim()) return process.env.FFPROBE_PATH.trim();
  if (typeof ffmpegBin === "string" && /ffmpeg/i.test(path.basename(ffmpegBin))) {
    const sibling = path.join(path.dirname(ffmpegBin), path.basename(ffmpegBin).replace(/ffmpeg/i, "ffprobe"));
    if (fs.existsSync(sibling)) return sibling;
  }
  return "ffprobe";
}

async function probeVideoDurationSec(videoPath, ffprobeBin, runExec) {
  try {
    const { stdout } = await runExec(ffprobeBin, ["-v", "quiet", "-print_format", "json", "-show_format", videoPath], 15000);
    const dur = Number.parseFloat(JSON.parse(stdout || "{}")?.format?.duration);
    return Number.isFinite(dur) && dur > 0 ? dur : null;
  } catch {
    return null;
  }
}

export async function runVideoContactSheet({
  videoPath,
  outPath,
  stillsDir,
  mode,
  interval,
  cols,
  rows,
  tileWidth,
  ffmpegBin,
  ffprobeBin,
  fontOpt,
  runExec
}) {
  const resolvedVideo = path.resolve(videoPath);
  if (!fs.existsSync(resolvedVideo) || !fs.statSync(resolvedVideo).isFile()) {
    throw new Error(`Video file not found: ${resolvedVideo}`);
  }

  const durationSec = await probeVideoDurationSec(resolvedVideo, resolveFfprobeBin(ffmpegBin, ffprobeBin), runExec);
  const expectedFrames = durationSec ? Math.max(1, Math.ceil(durationSec / interval)) : cols * rows;
  const actualRows = Math.max(rows, Math.ceil(expectedFrames / cols));

  const timestampDrawtext = `drawtext=${fontOpt}text='%{pts\\:hms}':fontcolor=white:fontsize=15:box=1:boxcolor=black@0.65:boxborderw=4:x=8:y=8`;

  if (mode === "stills") {
    const resolvedStills = path.resolve(stillsDir || path.join(path.dirname(path.resolve(outPath)), "stills"));
    fs.mkdirSync(resolvedStills, { recursive: true });
    for (const entry of fs.readdirSync(resolvedStills)) {
      if (/^still_\d+\.png$/i.test(entry)) {
        fs.rmSync(path.join(resolvedStills, entry), { force: true });
      }
    }

    const maxFrames = cols * actualRows;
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
      rows: actualRows,
      tileWidth,
      intervalSeconds: interval,
      shotCount: stillPaths.length
    };
  }

  const resolvedOut = path.resolve(outPath);
  fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
  const vf = [`fps=1/${interval}`, `scale=${tileWidth}:-1`, timestampDrawtext, `tile=${cols}x${actualRows}`].join(",");

  await runExec(ffmpegBin, ["-y", "-i", resolvedVideo, "-vf", vf, "-frames:v", "1", resolvedOut], 120000);
  return {
    ok: true,
    mode: "video_contact_sheet",
    videoPath: resolvedVideo,
    outPath: resolvedOut,
    stillsDir: null,
    stillPaths: [],
    columns: cols,
    rows: actualRows,
    tileWidth,
    intervalSeconds: interval,
    shotCount: 0
  };
}
