#!/usr/bin/env node
import path from "node:path";
import { parseArgs } from "node:util";
import { readJsonFile, writeJsonAtomic } from "../../lib/fs-safe.js";
import { resolveTimeline } from "../../lib/timeline-resolver.js";
import { masterAudioMix } from "../../lib/media-audio.js";
import { runMediaQa } from "../../lib/qa-media.js";
import { lintScriptQuality } from "../../lib/script.js";
import { buildRenderPlan, executeRenderPlan } from "../../lib/render-adapters.js";
import { generateTactileSfxPack } from "../../lib/sfx-synth.js";
import { auditionVoiceProfile, listVoiceProfiles, saveVoiceProfile } from "../../lib/voice-library.js";
import { ttsDaemon } from "../../lib/tts-daemon.js";
import { extractWavWaveform } from "../../lib/waveform.js";
import { runPreflight } from "../../lib/preflight.js";
import { extractSmartThumbnail } from "../../lib/thumbnail.js";
import { installHyperframesRegistryItem, searchHyperframesRegistry } from "../../lib/hyperframes-registry.js";
import { exportHyperframesBrandTemplate } from "../../lib/hyperframes-variables.js";
import { formatRoute } from "../../lib/format-render.js";
import { realignVoiceoverCaptions } from "../../lib/caption-realign.js";
import { handlePatchCaptions } from "./vct_cli_captions.mjs";

function readJson(filePath) {
  return readJsonFile(filePath, "CLI input");
}

function writeJson(filePath, data) {
  return writeJsonAtomic(filePath, data);
}

function printUsage() {
  process.stdout.write(
    [
      "VCT Headless Pipeline CLI",
      "Commands:",
      "  lint-script      --script <json> [--profile <json>]",
      "  resolve-timeline --storyboard <json> [--manifest <json>] [--words <json>] --out <json> [--fps 30]",
      "  master-audio     --voice <wav> --out <wav> [--music <audio>] [--cues <json>] [--lufs -14] [--bgm-db -14] [--fade-start <sec>]",
      "  render           --entry <path> --out <mp4> [--engine hyperframes|ffmpeg|blender] [--resolution 1080x1920] [--fps 30] [--duration <sec>]",
      "  qa               --video <mp4> [--resolution 1080x1920] [--min-duration 10] [--max-duration 59] [--lufs -14] [--tolerance 1.5] [--max-tp -1.0]",
      "  generate-sfx     --out-dir <dir>",
      "  voices           list | save --id <id> --ref <wav> --text <transcript> | audition --id <id> [--lock] [--text <sample>]",
      "  preflight        [--entry <html>] [--profile <json>] [--storyboard <json>] [--audio <wav>] [--max-duration 59]",
      "  waveform         --input <wav> [--bars 96]",
      "  thumbnail        --video <mp4> --out <cover.png> [--samples 8]",
      "  registry-search  [--query <text>] [--type block|component] [--tag <tag>] [--on-device] [--limit 25] [--cwd <dir>] [--json]",
      "  registry-add     --names <a,b> [--vars <json>] [--force] [--cwd <dir>] [--json]",
      "  export-hyperframes (--profile <json> | --theme <json>) [--out <index.html>] [--title <text>] [--composition-id <id>] [--duration <sec>] [--cwd <dir>] [--json]",
      "  realign-captions --voiceover-dir <dir> [--script <json>] [--manifest <json>] [--raw-words <json>] [--out-words <json>] [--out-srt <srt>]",
      "  patch-captions   --input <mp4> --output <mp4> [--captions <srt> | --words <json>] [--audio <wav/mp3>] [--no-burn] [--font <name>] [--font-size <n>] [--margin-v <n>] [--primary-color <#hex>] [--highlight-color <#hex>] (burns on top of input; use clean base MP4 for caption replacement, or audio-only swap on any MP4)"
    ].join("\n") + "\n"
  );
}

async function handleVoices(rest) {
  const [sub, ...subRest] = rest;
  if (!sub || sub === "list") {
    process.stdout.write(JSON.stringify({ ok: true, items: listVoiceProfiles() }, null, 2) + "\n");
    return;
  }
  if (sub === "save") {
    const { values } = parseArgs({
      args: subRest,
      options: {
        id: { type: "string" },
        name: { type: "string" },
        ref: { type: "string" },
        text: { type: "string" },
        tone: { type: "string" }
      },
      strict: true
    });
    const saved = saveVoiceProfile({
      id: values.id,
      name: values.name || null,
      referenceAudio: values.ref,
      referenceText: values.text,
      tone: values.tone || ""
    });
    process.stdout.write(JSON.stringify({ ok: true, profile: saved }, null, 2) + "\n");
    return;
  }
  if (sub === "audition") {
    const { values } = parseArgs({
      args: subRest,
      options: {
        id: { type: "string" },
        text: { type: "string" },
        lock: { type: "boolean", default: false }
      },
      strict: true
    });
    const res = await auditionVoiceProfile({
      id: values.id,
      text: values.text || null,
      ttsDaemon,
      lockAsReference: Boolean(values.lock)
    });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    return;
  }
  throw new Error(`Unknown voices subcommand "${sub}". Expected list, save, or audition.`);
}

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  if (!cmd || cmd === "--help" || cmd === "-h") {
    printUsage();
    return;
  }

  if (cmd === "lint-script") {
    const { values } = parseArgs({ args: rest, options: { script: { type: "string" }, profile: { type: "string" } }, strict: true });
    const script = readJson(values.script);
    const profile = values.profile ? readJson(values.profile) : null;
    const editorialScript = profile?.editorial?.script || null;
    const forbidden = editorialScript?.forbiddenPhrases;
    const res = lintScriptQuality(script, {
      ...(Array.isArray(forbidden) && forbidden.length > 0 ? { forbiddenPhrases: forbidden } : {}),
      ...(typeof editorialScript?.targetAudience === "string" && editorialScript.targetAudience.trim()
        ? { targetAudience: editorialScript.targetAudience }
        : {}),
      ...(typeof editorialScript?.language === "string" && editorialScript.language.trim()
        ? { language: editorialScript.language }
        : {})
    });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    if (!res.ok) process.exitCode = 1;
    return;
  }

  if (cmd === "resolve-timeline") {
    const { values } = parseArgs({
      args: rest,
      options: {
        storyboard: { type: "string" },
        script: { type: "string" },
        manifest: { type: "string" },
        words: { type: "string" },
        out: { type: "string" },
        fps: { type: "string", default: "30" },
        "tail-pad": { type: "string", default: "0.25" },
        "max-caption-words": { type: "string", default: "3" }
      },
      strict: true
    });
    const resolved = resolveTimeline({
      storyboard: values.storyboard ? readJson(values.storyboard) : null,
      script: values.script ? readJson(values.script) : null,
      voiceoverManifest: values.manifest ? readJson(values.manifest) : null,
      wordsData: values.words ? readJson(values.words) : null,
      fps: Number(values.fps),
      tailPadSec: Number(values["tail-pad"]),
      maxWordsPerCaption: Number(values["max-caption-words"])
    });
    const outPath = writeJson(values.out, resolved);
    process.stdout.write(JSON.stringify({ ok: true, outPath, totalDurationSec: resolved.totalDurationSec, totalFrames: resolved.totalFrames }) + "\n");
    return;
  }

  if (cmd === "master-audio") {
    const { values } = parseArgs({
      args: rest,
      options: {
        voice: { type: "string" },
        music: { type: "string" },
        cues: { type: "string" },
        out: { type: "string" },
        lufs: { type: "string", default: "-14" },
        "bgm-db": { type: "string", default: "-14" },
        "fade-start": { type: "string" }
      },
      strict: true
    });
    const cuesRaw = values.cues ? readJson(values.cues) : [];
    const sfxCues = Array.isArray(cuesRaw) ? cuesRaw : Array.isArray(cuesRaw?.cues) ? cuesRaw.cues : [];
    const res = await masterAudioMix({
      voicePath: values.voice,
      musicPath: values.music || null,
      sfxCues,
      outputPath: values.out,
      targetLufs: Number(values.lufs),
      bgmGainDb: Number(values["bgm-db"]),
      fadeOutStartSec: values["fade-start"] !== undefined ? Number(values["fade-start"]) : null
    });
    process.stdout.write(JSON.stringify({ ok: true, ...res }, null, 2) + "\n");
    return;
  }

  if (cmd === "render") {
    const { values } = parseArgs({
      args: rest,
      options: {
        engine: { type: "string", default: "hyperframes" },
        entry: { type: "string" },
        audio: { type: "string" },
        out: { type: "string" },
        resolution: { type: "string", default: "1080x1920" },
        fps: { type: "string", default: "30" },
        duration: { type: "string" }
      },
      strict: true
    });
    const durationSec = values.duration !== undefined ? Number(values.duration) : 5;
    const plan = buildRenderPlan({
      engine: values.engine,
      entry: values.entry,
      audioPath: values.audio || null,
      outPath: values.out,
      resolution: values.resolution,
      fps: Number(values.fps),
      durationSec
    });
    const execRes = await executeRenderPlan(plan);
    process.stdout.write(JSON.stringify({ ok: true, outPath: plan.outPath, result: execRes.result }, null, 2) + "\n");
    return;
  }

  if (cmd === "qa") {
    const { values } = parseArgs({
      args: rest,
      options: {
        video: { type: "string" },
        resolution: { type: "string" },
        "min-duration": { type: "string" },
        "max-duration": { type: "string" },
        lufs: { type: "string", default: "-14" },
        tolerance: { type: "string", default: "1.5" },
        "max-tp": { type: "string", default: "-1.0" }
      },
      strict: true
    });
    const report = await runMediaQa({
      videoPath: values.video,
      expectedResolution: values.resolution || null,
      minDurationSec: values["min-duration"] !== undefined ? Number(values["min-duration"]) : null,
      maxDurationSec: values["max-duration"] !== undefined ? Number(values["max-duration"]) : null,
      targetLufs: Number(values.lufs),
      lufsTolerance: Number(values.tolerance),
      maxTruePeakDb: Number(values["max-tp"])
    });
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    if (!report.passed) process.exitCode = 1;
    return;
  }

  if (cmd === "generate-sfx") {
    const { values } = parseArgs({ args: rest, options: { "out-dir": { type: "string" } }, strict: true });
    const res = generateTactileSfxPack(values["out-dir"]);
    process.stdout.write(JSON.stringify({ ok: true, ...res }, null, 2) + "\n");
    return;
  }

  if (cmd === "voices") {
    await handleVoices(rest);
    return;
  }

  if (cmd === "preflight") {
    const { values } = parseArgs({
      args: rest,
      options: {
        entry: { type: "string" },
        profile: { type: "string" },
        script: { type: "string" },
        storyboard: { type: "string" },
        audio: { type: "string" },
        "max-duration": { type: "string" }
      },
      strict: true
    });
    const report = runPreflight({
      entry: values.entry || null,
      profilePath: values.profile || null,
      scriptPath: values.script || null,
      storyboardPath: values.storyboard || null,
      audioPath: values.audio || null,
      maxDurationSec: values["max-duration"] !== undefined ? Number(values["max-duration"]) : null
    });
    process.stdout.write(JSON.stringify(report, null, 2) + "\n");
    if (!report.passed) process.exitCode = 1;
    return;
  }

  if (cmd === "waveform") {
    const { values } = parseArgs({ args: rest, options: { input: { type: "string" }, bars: { type: "string", default: "96" } }, strict: true });
    const wf = extractWavWaveform(path.resolve(values.input), { barCount: Number(values.bars) });
    if (!wf) throw new Error(`Unable to read WAV waveform from ${values.input}`);
    process.stdout.write(JSON.stringify({ ok: true, ...wf }, null, 2) + "\n");
    return;
  }

  if (cmd === "thumbnail") {
    const { values } = parseArgs({
      args: rest,
      options: { video: { type: "string" }, out: { type: "string" }, samples: { type: "string", default: "8" } },
      strict: true
    });
    const res = await extractSmartThumbnail({ videoPath: values.video, outPath: values.out, sampleCount: Number(values.samples) });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    return;
  }

  if (cmd === "registry-search") {
    const { values, positionals } = parseArgs({
      args: rest,
      options: {
        query: { type: "string" },
        type: { type: "string" },
        tag: { type: "string" },
        "on-device": { type: "boolean", default: false },
        limit: { type: "string", default: "25" },
        cwd: { type: "string" },
        json: { type: "boolean", default: false }
      },
      allowPositionals: true,
      strict: true
    });
    if (values.query !== undefined && positionals.length > 0) {
      throw new TypeError("registry-search accepts either --query or positional search words, not both");
    }
    const resolvedQuery =
      values.query !== undefined ? values.query : positionals.length > 0 ? positionals.join(" ") : null;
    const res = await searchHyperframesRegistry({
      cwd: values.cwd !== undefined ? values.cwd : process.cwd(),
      query: resolvedQuery,
      type: values.type ?? null,
      tag: values.tag ?? null,
      onDevice: Boolean(values["on-device"]),
      limit: Number(values.limit)
    });
    if (values.json) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else {
      process.stdout.write(formatRoute({ action: "registry_search", ...res }) + "\n");
    }
    return;
  }

  if (cmd === "registry-add") {
    const { values, positionals } = parseArgs({
      args: rest,
      options: {
        names: { type: "string" },
        vars: { type: "string" },
        force: { type: "boolean", default: false },
        cwd: { type: "string" },
        json: { type: "boolean", default: false }
      },
      allowPositionals: true,
      strict: true
    });
    const nameList = [];
    if (typeof values.names === "string" && values.names.trim()) {
      for (const part of values.names.split(",")) {
        if (part.trim()) nameList.push(part.trim());
      }
    }
    for (const pos of positionals) {
      if (pos.trim()) nameList.push(pos.trim());
    }
    const res = await installHyperframesRegistryItem({
      cwd: values.cwd !== undefined ? values.cwd : process.cwd(),
      names: nameList,
      vars: values.vars ?? null,
      force: Boolean(values.force)
    });
    if (values.json) {
      process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    } else {
      process.stdout.write(formatRoute({ action: "registry_add", ...res }) + "\n");
    }
    return;
  }

  if (cmd === "export-hyperframes") {
    const { values } = parseArgs({
      args: rest,
      options: {
        profile: { type: "string" },
        theme: { type: "string" },
        out: { type: "string" },
        title: { type: "string", default: "VCT Composition" },
        "composition-id": { type: "string", default: "main" },
        duration: { type: "string", default: "10" },
        cwd: { type: "string" },
        json: { type: "boolean", default: false }
      },
      strict: true
    });
    if (!values.profile && !values.theme) {
      throw new TypeError("export-hyperframes requires --profile <json> or --theme <json>");
    }
    if (values.profile && values.theme) {
      throw new TypeError("export-hyperframes accepts either --profile or --theme, not both");
    }
    const target = values.profile ? { profile: readJson(values.profile) } : { theme: readJson(values.theme) };
    const res = exportHyperframesBrandTemplate({
      ...target,
      cwd: values.cwd !== undefined ? values.cwd : process.cwd(),
      outPath: values.out ?? null,
      title: values.title,
      compositionId: values["composition-id"],
      durationSec: Number(values.duration)
    });
    if (values.json) {
      process.stdout.write(JSON.stringify({ ok: true, ...res }, null, 2) + "\n");
    } else {
      const summary = [
        `Exported ${res.variableCount} HyperFrames composition variables (${res.width}x${res.height}, ${res.durationSec}s).`,
        ...(res.outPath ? [`Wrote starter composition: ${res.outPath}`] : ["Preview only (pass --out to write index.html)."]),
        "",
        res.css
      ];
      process.stdout.write(summary.join("\n") + "\n");
    }
    return;
  }

  if (cmd === "realign-captions") {
    const { values } = parseArgs({
      args: rest,
      options: {
        "voiceover-dir": { type: "string" },
        script: { type: "string" },
        manifest: { type: "string" },
        "raw-words": { type: "string" },
        "out-words": { type: "string" },
        "out-srt": { type: "string" }
      },
      strict: true
    });
    const optionalFlag = (raw, name) => {
      if (raw === undefined) return null;
      if (typeof raw !== "string" || !raw.trim()) {
        throw new TypeError(`realign-captions --${name} must be a non-empty path string`);
      }
      return raw.trim();
    };
    if (!values["voiceover-dir"] || !values["voiceover-dir"].trim()) {
      throw new TypeError("realign-captions requires --voiceover-dir <dir>");
    }
    const res = realignVoiceoverCaptions({
      voiceoverDir: values["voiceover-dir"].trim(),
      scriptPath: optionalFlag(values.script, "script"),
      manifestPath: optionalFlag(values.manifest, "manifest"),
      rawWordsPath: optionalFlag(values["raw-words"], "raw-words"),
      outWordsPath: optionalFlag(values["out-words"], "out-words"),
      outSrtPath: optionalFlag(values["out-srt"], "out-srt")
    });
    process.stdout.write(JSON.stringify(res, null, 2) + "\n");
    return;
  }

  if (cmd === "patch-captions") {
    await handlePatchCaptions(rest);
    return;
  }

  throw new Error(`Unknown vct command "${cmd}". Run with --help for usage.`);
}

main().catch((err) => {
  process.stderr.write(`Error: ${err?.message || String(err)}\n`);
  process.exit(1);
});
