import {
  escapeMdCell,
  fencedBlock,
  formatBytes,
  formatDuration,
  inlineCode
} from "./markdown.js";
import { formatRender, formatRoute } from "./format-render.js";
import { formatScript, formatVoiceover } from "./format-script.js";

function getConfigWarnings(result) {
  const warnings = result?.configSources?.warnings ?? result?.config?._sources?.warnings;
  return Array.isArray(warnings) ? warnings.filter(Boolean) : [];
}

function formatDoctor(result) {
  const { runtimes = {}, capabilities = {}, recommendations = [], workspaceStats = {} } = result;
  const lines = [
    "## vct_doctor",
    "",
    `- **Platform:** ${result.platform} (${result.arch})`,
    `- **Workspace:** ${inlineCode(workspaceStats.worktree || process.cwd())}`,
    `- **Brand System Configured:** ${workspaceStats.hasBrandSystem ? "Yes" : "No"}`,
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
    `| Remotion CLI | ${runtimes.remotion?.ok ? "OK" : "NOT INSTALLED"} | ${escapeMdCell(runtimes.remotion?.output || runtimes.remotion?.error)} |`,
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

  return lines.join("\n");
}

function formatBrand(result) {
  if (result.action === "template_list") {
    return [
      "## vct_brand (Templates)",
      "",
      "| Template ID | Name | Resolution | FPS |",
      "| :--- | :--- | :--- | :---: |",
      ...(result.templates || []).map(
        (t) => `| ${inlineCode(t.id)} | ${escapeMdCell(t.name)} | ${escapeMdCell(t.resolution)} | ${t.fps} |`
      )
    ].join("\n");
  }

  if (result.action === "get") {
    const lines = [
      "## vct_brand",
      "",
      `- **Configured:** ${result.configured ? "Yes" : "No"}`,
      `- **Worktree:** ${inlineCode(result.worktree)}`
    ];
    if (result.configured && result.brand) {
      lines.push(
        `- **Source:** ${result.source}`,
        `- **Brand:** ${result.brand.name || "Custom"} (${result.brand.resolution || "n/a"} @ ${result.brand.fps || "n/a"} fps)`,
        `- **Learned Rules Active:** ${result.learnedRulesCount ?? 0}`,
        "",
        fencedBlock(JSON.stringify(result.brand, null, 2), "json")
      );
    } else {
      lines.push(`- **Available Starter Templates:** ${(result.templatesAvailable || []).map((t) => inlineCode(t)).join(", ")}`);
    }
    return lines.join("\n");
  }

  if (result.action === "clone_style") {
    const agg = result.styleProbe?.aggregate || {};
    const lines = [
      "## vct_brand (Cloned Style)",
      "",
      `- **Videos Analyzed:** ${result.styleProbe?.videoCount ?? 0}`,
      `- **Resolution / Aspect:** ${agg.resolution || "?"} (${agg.aspectRatio || "?"}) @ ${agg.fps ?? "?"} fps`,
      `- **Pacing:** ${agg.avgCutsPerMinute ?? 0} cuts/min (avg shot ${agg.avgShotSeconds ?? 0}s)`,
      `- **Brand JSON:** ${result.brandPath ? inlineCode(result.brandPath) : "_memory only_"}`,
      `- **Brand Markdown:** ${result.brandMarkdownPath ? inlineCode(result.brandMarkdownPath) : "_none_"}`
    ];
    if (Array.isArray(agg.contactSheetPaths) && agg.contactSheetPaths.length > 0) {
      lines.push(
        `- **Reference Sheets:** ${agg.contactSheetPaths.map((p) => inlineCode(p)).join(", ")}`
      );
    }
    lines.push("", fencedBlock(JSON.stringify(result.brand, null, 2), "json"));
    return lines.join("\n");
  }

  return [
    `## vct_brand (${result.action})`,
    "",
    `- **Brand JSON:** ${result.brandPath ? inlineCode(result.brandPath) : "_memory only_"}`,
    `- **Brand Markdown:** ${result.brandMarkdownPath ? inlineCode(result.brandMarkdownPath) : "_none_"}`,
    `- **Updated:** ${result.updatedAt}`,
    "",
    fencedBlock(JSON.stringify(result.brand, null, 2), "json")
  ].join("\n");
}

function formatLearn(result) {
  if (result.action === "add") {
    const r = result.added;
    return [
      "## vct_learn (Added)",
      "",
      `- **ID:** ${r.id}`,
      `- **Scope:** ${r.scope}`,
      `- **Category:** ${r.category}`,
      ...(r.timestamp_ref ? [`- **Timestamp:** ${inlineCode(r.timestamp_ref)}`] : []),
      `- **Rule:** ${r.rule_text}`
    ].join("\n");
  }
  if (result.action === "remove") {
    return `## vct_learn (Remove)\n\n- **ID:** ${result.id}\n- **Removed:** ${result.removed}`;
  }
  const rules = result.rules || [];
  const lines = ["## vct_learn (Rules)", "", `- **Count:** ${rules.length}`, ""];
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
  return lines.join("\n");
}

function formatProbe(result) {
  const lines = [
    "## vct_probe",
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
  return lines.join("\n");
}

function formatResearch(result) {
  if (result.mode === "script_check") {
    const a = result.analysis;
    const lines = [
      "## vct_research (Script Check)",
      "",
      `- **Words:** ${a.wordCount} (~${formatDuration(a.estimatedSeconds)} at ${a.wpm} WPM)`,
      `- **Sentences:** ${a.sentenceCount}`,
      `- **Hook Preview:** ${inlineCode(a.hookPreview)}`
    ];
    if (a.warnings.length > 0) {
      lines.push("", "### Warnings", "", ...a.warnings.map((w) => `- ${w}`));
    }
    if (a.longSentences.length > 0) {
      lines.push(
        "",
        "### Long Sentences (>25 words)",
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
  const lines = [
    "## vct_qa",
    "",
    `- **Verdict:** ${result.passed ? "PASS" : "WARN"}`,
    `- **File:** ${inlineCode(result.probe.filePath)}`,
    `- **Duration:** ${result.probe.durationSeconds ?? "?"}s`
  ];
  if (result.audioVolume) {
    lines.push(`- **Audio Loudness:** mean ${result.audioVolume.meanDb ?? "?"} dB / peak ${result.audioVolume.maxDb ?? "?"} dB`);
  }
  if (result.framePaths.length > 0) {
    lines.push(
      "",
      "### Extracted QA Frames",
      "",
      ...result.framePaths.map((f) => `- **${f.timestampSec}s:** ${inlineCode(f.path)}`)
    );
  }
  if (result.warnings.length > 0) {
    lines.push("", "### Warnings", "", ...result.warnings.map((w) => `- ${w}`));
  }
  return lines.join("\n");
}

function formatStatus(result) {
  const { stats, jobs = [], learnedRules = [] } = result;
  const lines = [
    "## vct_status",
    "",
    `- **Workspace:** ${inlineCode(stats.worktree)}`,
    `- **Active Engine:** ${stats.project?.active_engine || result.config?.defaultEngine}`,
    `- **Brand System:** ${stats.hasBrandSystem ? "Configured" : "Not configured"}`,
    `- **Total Jobs:** ${stats.totalJobs}`,
    `- **Learned Rules:** ${stats.totalRules}`,
    `- **Database:** ${inlineCode(stats.dbPath)} (${formatBytes(stats.dbSizeBytes)})`
  ];
  if (jobs.length > 0) {
    lines.push(
      "",
      "### Recent Jobs",
      "",
      "| ID | Tool | Engine | Status | Duration | Created |",
      "| :---: | :--- | :--- | :---: | :---: | :--- |",
      ...jobs.map(
        (j) =>
          `| ${j.id} | ${inlineCode(j.tool)} | ${escapeMdCell(j.engine)} | ${escapeMdCell(j.status)} | ${j.duration_ms} ms | ${escapeMdCell(j.created_at)} |`
      )
    );
  }
  if (learnedRules.length > 0) {
    lines.push(
      "",
      "### Active Learned Rules",
      "",
      ...learnedRules.slice(0, 5).map((r) => `- [${r.category}] ${r.rule_text}`)
    );
  }
  const configWarnings = getConfigWarnings(result);
  if (configWarnings.length > 0) {
    lines.push("", "### Config Warnings", "", ...configWarnings.map((w) => `- ${w}`));
  }
  return lines.join("\n");
}

function formatTranscribe(result) {
  const art = result.artifacts || {};
  const lines = [
    "## vct_transcribe",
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
  return lines.join("\n");
}

function formatBeatSync(result) {
  const beats = Array.isArray(result.beatsSec) ? result.beatsSec : [];
  const downbeats = Array.isArray(result.downbeatsSec) ? result.downbeatsSec : [];
  const lines = [
    "## vct_beat_sync",
    "",
    `- **Tempo:** ${result.bpm ?? "?"} BPM`,
    `- **FPS / Sensitivity:** ${result.fps ?? 30} fps / ${result.sensitivity ?? 0.5}`,
    `- **Duration:** ${formatDuration(result.durationSec ?? 0)} (${result.durationSec ?? 0}s)`,
    `- **Beats / Onsets:** ${result.beatCount ?? beats.length} beats, ${result.onsetCount ?? 0} onsets`,
    ...(downbeats.length > 0 ? [`- **First Downbeats (s):** ${downbeats.slice(0, 8).join(", ")}`] : []),
    ...(result.artifactPath ? [`- **Artifact JSON:** ${inlineCode(result.artifactPath)}`] : [])
  ];
  return lines.join("\n");
}

const FORMATTERS = {
  vct_doctor: formatDoctor,
  vct_brand: formatBrand,
  vct_learn: formatLearn,
  vct_probe: formatProbe,
  vct_research: formatResearch,
  vct_transcribe: formatTranscribe,
  vct_beat_sync: formatBeatSync,
  vct_storyboard: formatStoryboard,
  vct_qa: formatQa,
  vct_route: formatRoute,
  vct_render: formatRender,
  vct_script: formatScript,
  vct_voiceover: formatVoiceover,
  vct_status: formatStatus
};

/**
 * Format any vct_* tool result into concise Markdown for the agent.
 */
export function formatToolResultMarkdown(toolName, result) {
  if (typeof result === "string") return result;
  const formatter = FORMATTERS[toolName];
  if (formatter) {
    return formatter(result);
  }
  return fencedBlock(JSON.stringify(result, null, 2), "json");
}
