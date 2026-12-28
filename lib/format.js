import {
  escapeMdCell,
  fencedBlock,
  formatBytes,
  formatDuration,
  inlineCode
} from "./markdown.js";
import { formatBrand } from "./format-brand.js";
import { formatLibrary } from "./format-library.js";
import { formatRender, formatRoute } from "./format-render.js";
import { formatScript, formatVoiceover } from "./format-script.js";
import { formatAsyncJobEnqueued, formatStatus } from "./format-status.js";

function getConfigWarnings(result) {
  const warnings = result?.configSources?.warnings ?? result?.config?._sources?.warnings;
  return Array.isArray(warnings) ? warnings.filter(Boolean) : [];
}

function formatDoctor(result) {
  const { runtimes = {}, capabilities = {}, recommendations = [], workspaceStats = {} } = result;
  const lines = [
    "## vct_system (Doctor)",
    "",
    `- **Platform:** ${result.platform} (${result.arch})`,
    `- **Workspace:** ${inlineCode(workspaceStats.worktree || process.cwd())}`,
    `- **Profile Configured:** ${workspaceStats.hasProfile ? "Yes" : "No"}`,
    `- **SQLite DB:** ${inlineCode(workspaceStats.dbPath || "")} (${formatBytes(workspaceStats.dbSizeBytes || 0)})`,
    "",
    "### Runtimes",
    "",
    "| Runtime | Status | Details |",
    "| :--- | :---: | :--- |",
    `| Node.js | ${runtimes.node?.ok ? "OK" : "OLD"} | ${escapeMdCell(runtimes.node?.version)} |`,
    `| FFmpeg | ${runtimes.ffmpeg?.ok ? "OK" : "MISSING"} | ${escapeMdCell(runtimes.ffmpeg?.output || runtimes.ffmpeg?.error)} |`,
    `| ffprobe | ${runtimes.ffprobe?.ok ? "OK" : "MISSING"} | ${escapeMdCell(runtimes.ffprobe?.output || runtimes.ffprobe?.error)} |`,
    `| Python | ${runtimes.python?.ok ? "OK" : "MISSING"} | ${escapeMdCell(runtimes.python?.output || runtimes.python?.error)} |`,
    `| HyperFrames CLI | ${runtimes.hyperframes?.ok ? "OK" : "NOT INSTALLED"} | ${escapeMdCell(runtimes.hyperframes?.output || runtimes.hyperframes?.error)} |`,
    `| Chrome / Edge | ${runtimes.browser?.ok ? "OK" : "MISSING"} | ${escapeMdCell(runtimes.browser?.path || "not detected")} |`,
    `| Blender | ${runtimes.blender?.ok ? "OK" : "MISSING"} | ${escapeMdCell(runtimes.blender?.path || runtimes.blender?.error)} |`,
    `| Higgs Audio v3 (audio.cpp) | ${runtimes.tts?.ok ? "OK" : "NOT INSTALLED"} | ${escapeMdCell(runtimes.tts?.output || runtimes.tts?.error || "not provisioned")} |`
  ];

  const pyMods = runtimes.python?.modules || {};
  if (Object.keys(pyMods).length > 0) {
    lines.push(
      "",
      "### Python Packages",
      "",
      Object.entries(pyMods)
        .map(([k, v]) => `- \`${k}\`: ${v ? "installed" : "missing"}`)
        .join("\n")
    );
  }

  lines.push(
    "",
    "### Stage Readiness",
    "",
    Object.entries(capabilities)
      .map(([k, v]) => `- **${k}:** ${v ? "Ready" : "Unavailable"}`)
      .join("\n")
  );

  if (recommendations.length > 0) {
    lines.push("", "### Setup Recommendations", "", ...recommendations.map((r) => `- ${r}`));
  }

  const configWarnings = getConfigWarnings(result);
  if (configWarnings.length > 0) {
    lines.push("", "### Config Warnings", "", ...configWarnings.map((w) => `- ${w}`));
  }

  if (result.axisTakeaways) {
    lines.push(
      "",
      "### Per-Axis Takeaways",
      "",
      `- **Format:** ${result.axisTakeaways.format}`,
      `- **Theme:** ${result.axisTakeaways.theme}`,
      `- **Medium:** ${result.axisTakeaways.medium}`,
      `- **Editorial:** ${result.axisTakeaways.editorial}`
    );
  }
  return lines.join("\n");
}

function formatLearn(result) {
  if (result.action === "rule_add" || result.action === "add") {
    const r = result.added;
    return [
      "## vct_brand (Rule Added)",
      "",
      `- **ID:** ${r.id}`,
      `- **Scope:** ${r.scope}`,
      `- **Category:** ${r.category}`,
      ...(r.timestamp_ref ? [`- **Timestamp:** ${inlineCode(r.timestamp_ref)}`] : []),
      `- **Rule:** ${r.rule_text}`
    ].join("\n");
  }
  if (result.action === "rule_update" || result.action === "update") {
    const r = result.updated;
    return [
      "## vct_brand (Rule Updated)",
      "",
      `- **ID:** ${r.id}`,
      `- **Scope:** ${r.scope}`,
      `- **Category:** ${r.category}`,
      ...(r.timestamp_ref ? [`- **Timestamp:** ${inlineCode(r.timestamp_ref)}`] : []),
      `- **Rule:** ${r.rule_text}`
    ].join("\n");
  }
  if (result.action === "rule_remove" || result.action === "remove") {
    return `## vct_brand (Rule Remove)\n\n- **ID:** ${result.id}\n- **Removed:** ${result.removed}`;
  }
  const rules = result.rules || [];
  const lines = [`## vct_brand (${result.action || "rule_list"})`, "", `- **Count:** ${rules.length}`, ""];
  if (rules.length === 0) {
    lines.push("_No learned rules found._");
  } else {
    lines.push("| ID | Scope | Category | Timestamp | Rule |", "| :---: | :--- | :--- | :--- | :--- |");
    for (const r of rules) {
      lines.push(
        `| ${r.id} | ${escapeMdCell(r.scope)} | ${escapeMdCell(r.category)} | ${escapeMdCell(r.timestamp_ref)} | ${escapeMdCell(r.rule_text)} |`
      );
    }
  }
  if (result.axisTakeaways) {
    lines.push(
      "",
      "### Per-Axis Takeaways",
      "",
      `- **Format:** ${result.axisTakeaways.format}`,
      `- **Theme:** ${result.axisTakeaways.theme}`,
      `- **Medium:** ${result.axisTakeaways.medium}`,
      `- **Editorial:** ${result.axisTakeaways.editorial}`
    );
  }
  return lines.join("\n");
}

function formatProbe(result) {
  const lines = [
    "## vct_qa (Probe)",
    "",
    `- **File:** ${inlineCode(result.filePath)}`,
    `- **Size:** ${formatBytes(result.sizeBytes)}`,
    `- **Duration:** ${result.durationSeconds !== null ? `${formatDuration(result.durationSeconds)} (${result.durationSeconds}s)` : "unknown"}`,
    `- **Container:** ${result.formatName || "unknown"}`
  ];
  if (result.video) {
    lines.push(
      `- **Video:** ${result.video.codec || "unknown"} | ${result.video.width}x${result.video.height} | ${result.video.fps ?? "?"} fps | ${result.video.pixFmt || "?"}`
    );
  }
  if (result.audio) {
    lines.push(
      `- **Audio:** ${result.audio.codec || "unknown"} | ${result.audio.sampleRate ?? "?"} Hz | ${result.audio.channels ?? "?"} ch`
    );
  }
  if (result.axisTakeaways) {
    lines.push(
      "",
      "### Per-Axis Takeaways",
      "",
      `- **Format:** ${result.axisTakeaways.format}`,
      `- **Theme:** ${result.axisTakeaways.theme}`,
      `- **Medium:** ${result.axisTakeaways.medium}`,
      `- **Editorial:** ${result.axisTakeaways.editorial}`
    );
  }
  return lines.join("\n");
}

function formatResearch(result) {
  if (result.mode === "script_check") {
    const a = result.analysis;
    const lines = [
      "## vct_research (Script Check)",
      "",
      `- **Words:** ${a.wordCount} (~${formatDuration(a.estimatedSeconds)} at ${a.wpm} WPM)`,
      ...(a.language ? [`- **Language:** ${a.language}`] : []),
      `- **Target Audience:** ${a.targetAudience || "end-users"}`,
      `- **Sentences:** ${a.sentenceCount}`,
      `- **Hook Preview:** ${inlineCode(a.hookPreview)}`
    ];
    if (a.warnings.length > 0) {
      lines.push("", "### Warnings", "", ...a.warnings.map((w) => `- ${w}`));
    }
    if (a.longSentences.length > 0) {
      lines.push(
        "",
        `### Long Sentences (>${a.maxSentenceWords || 40} words)`,
        "",
        ...a.longSentences.map((s) => `- Sentence #${s.index} (${s.wordCount} words): ${s.preview}`)
      );
    }
    return lines.join("\n");
  }

  if (result.mode === "channel") {
    const ch = result.channel || {};
    const videos = Array.isArray(ch.videos) ? ch.videos : [];
    const lines = [
      "## vct_research (Channel Outlier Scan)",
      "",
      `- **Channel:** ${ch.channelTitle || ch.channelUrl || "unknown"}`,
      `- **Source:** ${ch.source || "yt_dlp"}`,
      `- **Lookback / Items:** ${ch.days ?? 90}d / ${ch.totalItems ?? videos.length} videos`,
      `- **Median Views:** ${ch.medianViews ?? 0}`
    ];
    if (result.savedPath) {
      lines.push(`- **Saved:** ${inlineCode(result.savedPath)}`);
    }
    if (videos.length > 0) {
      lines.push(
        "",
        "| Outlier | Views | Title | URL |",
        "| :---: | :---: | :--- | :--- |",
        ...videos
          .slice(0, 15)
          .map(
            (v) =>
              `| ${v.outlierScore ?? 0}x | ${v.viewCount ?? 0} | ${escapeMdCell((v.title || "").slice(0, 60))} | ${escapeMdCell(v.url)} |`
          )
      );
    }
    if (result.axisTakeaways) {
      lines.push(
        "",
        "### Per-Axis Takeaways",
        "",
        `- **Format:** ${result.axisTakeaways.format}`,
        `- **Theme:** ${result.axisTakeaways.theme}`,
        `- **Medium:** ${result.axisTakeaways.medium}`,
        `- **Editorial:** ${result.axisTakeaways.editorial}`
      );
    }
    return lines.join("\n");
  }

  const v = result.video;
  const lines = [
    `## vct_research (${result.mode})`,
    "",
    `- **Title:** ${v.title || "unknown"}`,
    `- **Channel:** ${v.author || "unknown"}`,
    `- **URL:** ${v.url}`,
    `- **Duration:** ${v.lengthSeconds ? formatDuration(v.lengthSeconds) : "unknown"}`,
    `- **Transcript Language:** ${v.transcriptLanguage || "none"}`
  ];
  if (v.width && v.height) {
    lines.push(`- **Video Stream:** ${v.width}x${v.height} @ ${v.fps ?? "?"} fps`);
  }
  if (v.videoPath) {
    lines.push(`- **Downloaded Video:** ${inlineCode(v.videoPath)}`);
  }
  if (v.contactSheetPath) {
    lines.push(`- **Contact Sheet:** ${inlineCode(v.contactSheetPath)}`);
  }
  if (result.savedPath) {
    lines.push(`- **Saved:** ${inlineCode(result.savedPath)}`);
  }
  if (v.transcriptText) {
    const preview = v.transcriptText.slice(0, 2500);
    lines.push("", "### Transcript Preview", "", fencedBlock(preview, "text"));
  }
  if (result.axisTakeaways) {
    lines.push(
      "",
      "### Per-Axis Takeaways",
      "",
      `- **Format:** ${result.axisTakeaways.format}`,
      `- **Theme:** ${result.axisTakeaways.theme}`,
      `- **Medium:** ${result.axisTakeaways.medium}`,
      `- **Editorial:** ${result.axisTakeaways.editorial}`
    );
  }
  return lines.join("\n");
}

function formatStoryboard(result) {
  if (result.action === "get") {
    if (!result.exists) {
      return "## vct_storyboard\n\n_No storyboard saved for this workspace yet._";
    }
    return [
      "## vct_storyboard",
      "",
      `- **Shots:** ${result.storyboard?.shots?.length ?? 0}`,
      `- **Total Duration:** ${result.storyboard?.totalDurationSec ?? 0}s`,
      `- **File:** ${inlineCode(result.jsonPath)}`,
      "",
      fencedBlock(JSON.stringify(result.storyboard, null, 2), "json")
    ].join("\n");
  }
  if (result.action === "contact_sheet") {
    const heading = result.mode === "stills" ? "## vct_storyboard (Stills)" : "## vct_storyboard (Contact Sheet)";
    const lines = [
      heading,
      "",
      ...(result.videoPath ? [`- **Video:** ${inlineCode(result.videoPath)}`] : []),
      ...(result.shotCount ? [`- **Shots Rendered:** ${result.shotCount}`] : []),
      ...(result.sheetPath ? [`- **Contact Sheet:** ${inlineCode(result.sheetPath)}`] : []),
      ...(result.stillsDir ? [`- **Stills Directory:** ${inlineCode(result.stillsDir)}`] : []),
      `- **Grid:** ${result.grid} (every ${result.intervalSeconds}s)`
    ];
    return lines.join("\n");
  }
  return [
    "## vct_storyboard (Saved)",
    "",
    `- **Shots:** ${result.storyboard.shots.length}`,
    `- **Total Duration:** ${result.storyboard.totalDurationSec}s`,
    `- **JSON:** ${inlineCode(result.jsonPath)}`,
    `- **Markdown:** ${inlineCode(result.mdPath)}`
  ].join("\n");
}

function formatQa(result) {
  const verdict = result.passed ? "PASS" : (Array.isArray(result.errors) && result.errors.length > 0 ? "FAIL" : "WARN");
  const lines = [
    "## vct_qa",
    "",
    `- **Verdict:** ${verdict}`,
    ...(result.mode ? [`- **Mode:** ${result.mode}`] : [])
  ];
  if (result.probe) {
    lines.push(
      `- **File:** ${inlineCode(result.probe.filePath)}`,
      `- **Duration:** ${result.probe.durationSeconds ?? "?"}s`
    );
  }
  if (result.loudness && result.loudness.integratedLufs !== null && result.loudness.integratedLufs !== undefined) {
    lines.push(
      `- **Audio Loudness:** ${result.loudness.integratedLufs.toFixed(2)} LUFS / true peak ${result.loudness.truePeakDb ?? "?"} dBTP (target ${result.loudness.targetLufs ?? "?"} LUFS)`
    );
  } else if (result.audioVolume) {
    lines.push(`- **Audio Loudness:** mean ${result.audioVolume.meanDb ?? "?"} dB / peak ${result.audioVolume.maxDb ?? "?"} dB`);
  }
  if (Array.isArray(result.framePaths) && result.framePaths.length > 0) {
    lines.push(
      "",
      "### Extracted QA Frames",
      "",
      ...result.framePaths.map((f) => `- **${f.timestampSec}s:** ${inlineCode(f.path)}`)
    );
  }
  if (Array.isArray(result.errors) && result.errors.length > 0) {
    lines.push("", "### Errors", "", ...result.errors.map((e) => `- ${e}`));
  }
  if (Array.isArray(result.warnings) && result.warnings.length > 0) {
    lines.push("", "### Warnings", "", ...result.warnings.map((w) => `- ${w}`));
  }
  if (result.axisTakeaways) {
    lines.push(
      "",
      "### Per-Axis Takeaways",
      "",
      `- **Format:** ${result.axisTakeaways.format}`,
      `- **Theme:** ${result.axisTakeaways.theme}`,
      `- **Medium:** ${result.axisTakeaways.medium}`,
      `- **Editorial:** ${result.axisTakeaways.editorial}`
    );
  }
  return lines.join("\n");
}

function formatTranscribe(result) {
  const art = result.artifacts || {};
  const lines = [
    "## vct_audio (Transcribe)",
    "",
    `- **Engine / Model:** ${result.engine || "whisper"} (${result.model || "base"})`,
    `- **Language:** ${result.language || "auto"}`,
    `- **Duration:** ${formatDuration(result.durationSec ?? 0)} (${result.durationSec ?? 0}s)`,
    `- **Words / Segments:** ${result.wordCount ?? 0} words / ${result.segmentCount ?? 0} segments`,
    `- **Detected Cuts:** ${result.cutCount ?? 0} (${result.silenceCutCount ?? 0} silences, ${result.retakeCutCount ?? 0} retakes; -${result.totalCutSec ?? 0}s -> ${result.keptSec ?? 0}s kept)`,
    ...(art.wordsJson ? [`- **Words JSON:** ${inlineCode(art.wordsJson)}`] : []),
    ...(art.cutsJson ? [`- **Cuts JSON:** ${inlineCode(art.cutsJson)}`] : []),
    ...(art.transcriptSrt ? [`- **SRT Captions:** ${inlineCode(art.transcriptSrt)}`] : []),
    ...(art.filterComplexTxt ? [`- **FFmpeg Filter:** ${inlineCode(art.filterComplexTxt)}`] : [])
  ];
  const cuts = Array.isArray(result.cutsPreview) ? result.cutsPreview : [];
  if (cuts.length > 0) {
    lines.push(
      "",
      "| Reason | Start | End | Text |",
      "| :--- | :---: | :---: | :--- |",
      ...cuts
        .slice(0, 15)
        .map(
          (c) =>
            `| ${escapeMdCell(c.reason)} | ${c.startSec}s | ${c.endSec}s | ${escapeMdCell((c.text || "").slice(0, 60))} |`
        )
    );
  }
  if (result.axisTakeaways) {
    lines.push(
      "",
      "### Per-Axis Takeaways",
      "",
      `- **Format:** ${result.axisTakeaways.format}`,
      `- **Theme:** ${result.axisTakeaways.theme}`,
      `- **Medium:** ${result.axisTakeaways.medium}`,
      `- **Editorial:** ${result.axisTakeaways.editorial}`
    );
  }
  return lines.join("\n");
}

function formatBeatSync(result) {
  const beats = Array.isArray(result.beatsSec) ? result.beatsSec : [];
  const downbeats = Array.isArray(result.downbeatsSec) ? result.downbeatsSec : [];
  const lines = [
    "## vct_audio (Beat Sync)",
    "",
    `- **Tempo:** ${result.bpm ?? "?"} BPM`,
    `- **FPS / Sensitivity:** ${result.fps ?? 30} fps / ${result.sensitivity ?? 0.5}`,
    `- **Duration:** ${formatDuration(result.durationSec ?? 0)} (${result.durationSec ?? 0}s)`,
    `- **Beats / Onsets:** ${result.beatCount ?? beats.length} beats, ${result.onsetCount ?? 0} onsets`,
    ...(downbeats.length > 0 ? [`- **First Downbeats (s):** ${downbeats.slice(0, 8).join(", ")}`] : []),
    ...(result.artifactPath ? [`- **Artifact JSON:** ${inlineCode(result.artifactPath)}`] : [])
  ];
  if (result.axisTakeaways) {
    lines.push(
      "",
      "### Per-Axis Takeaways",
      "",
      `- **Format:** ${result.axisTakeaways.format}`,
      `- **Theme:** ${result.axisTakeaways.theme}`,
      `- **Medium:** ${result.axisTakeaways.medium}`,
      `- **Editorial:** ${result.axisTakeaways.editorial}`
    );
  }
  return lines.join("\n");
}

const BRAND_RULE_ACTIONS = new Set(["rule_add", "rule_list", "rule_update", "rule_remove", "rule_audit", "rule_dedup"]);
const ROUTE_FORMAT_ACTIONS = new Set(["route_recommend", "preset_list", "preset_get", "registry_search", "registry_add"]);

function formatSystem(result) {
  return result?.action === "doctor" ? formatDoctor(result) : formatStatus(result);
}

function formatBrandHub(result) {
  return BRAND_RULE_ACTIONS.has(result?.action) ? formatLearn(result) : formatBrand(result);
}

function formatAudioHub(result) {
  if (result?.action === "transcribe") return formatTranscribe(result);
  if (result?.action === "beat_sync") return formatBeatSync(result);
  if (result?.action === "master" || result?.action === "generate_sfx") {
    return `## vct_audio (${result.action})\n\n${fencedBlock(JSON.stringify(result, null, 2), "json")}`;
  }
  return formatVoiceover(result);
}

function formatStoryboardHub(result) {
  if (ROUTE_FORMAT_ACTIONS.has(result?.action)) return formatRoute(result);
  if (result?.action === "thumbnail_score") {
    return `## vct_storyboard (Thumbnail Score)\n\n${fencedBlock(JSON.stringify(result, null, 2), "json")}`;
  }
  return formatStoryboard(result);
}

function formatQaHub(result) {
  return result?.action === "probe" ? formatProbe(result) : formatQa(result);
}

const FORMATTERS = {
  vct_system: formatSystem,
  vct_brand: formatBrandHub,
  vct_library: formatLibrary,
  vct_research: formatResearch,
  vct_script: formatScript,
  vct_audio: formatAudioHub,
  vct_storyboard: formatStoryboardHub,
  vct_qa: formatQaHub,
  vct_render: formatRender
};

/**
 * Format any vct_* tool result into concise Markdown for the agent.
 */
export function formatToolResultMarkdown(toolName, result) {
  if (typeof result === "string") return result;
  if (result && typeof result === "object" && result.async === true && result.jobId) {
    return formatAsyncJobEnqueued(toolName, result);
  }
  const formatter = FORMATTERS[toolName];
  if (formatter) {
    return formatter(result);
  }
  return fencedBlock(JSON.stringify(result, null, 2), "json");
}
