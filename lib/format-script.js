import { escapeMdCell, inlineCode } from "./markdown.js";

/**
 * Format vct_script output into concise Markdown.
 */
export function formatScript(result) {
  if (result.action === "get") {
    const lines = [
      "## vct_script",
      "",
      `- **Exists:** ${result.exists ? "Yes" : "No"}`,
      `- **Worktree:** ${inlineCode(result.worktree)}`
    ];
    if (result.exists && result.script) {
      lines.push(
        `- **Source:** ${result.source || "sqlite"}`,
        `- **Title:** ${result.script.title || "Untitled Video Script"}`,
        `- **Segments:** ${result.script.segments?.length ?? 0}`,
        `- **Words / Duration:** ${result.script.totalWordCount ?? 0} words (~${result.script.totalDurationSec ?? 0}s @ ${result.script.targetWpm ?? 150} WPM)`
      );
    }
    if (result.editorialScript) {
      lines.push(
        `- **Target Audience:** ${result.targetAudience || result.editorialScript.targetAudience || "end-users"}`,
        ...(result.language || result.editorialScript.language ? [`- **Language:** ${result.language || result.editorialScript.language}`] : []),
        `- **Editorial Script Style:** ${result.editorialScript.tone || "default"} / ${result.editorialScript.style || "default"} (${result.editorialScript.targetWpm ?? 150} WPM)`
      );
    } else if (result.targetAudience || result.language) {
      if (result.targetAudience) lines.push(`- **Target Audience:** ${result.targetAudience}`);
      if (result.language) lines.push(`- **Language:** ${result.language}`);
    }
    if (Array.isArray(result.scriptRules) && result.scriptRules.length > 0) {
      lines.push("", "### Script Learned Rules", "", ...result.scriptRules.map((r) => `- ${r.rule_text}`));
    }
    return lines.join("\n");
  }

  if (result.action === "to_storyboard") {
    return [
      "## vct_script (Converted to Storyboard)",
      "",
      `- **Shots:** ${result.storyboard?.shots?.length ?? 0}`,
      `- **Total Duration:** ${result.storyboard?.totalDurationSec ?? 0}s`,
      `- **Voiceover Manifest Used:** ${result.usedVoiceoverManifest ? "Yes" : "No (WPM estimates)"}`,
      `- **JSON:** ${inlineCode(result.jsonPath)}`,
      `- **Markdown:** ${inlineCode(result.mdPath)}`
    ].join("\n");
  }

  const script = result.script || {};
  const segments = Array.isArray(script.segments) ? script.segments : [];
  const lines = [
    `## vct_script (${result.action})`,
    "",
    `- **Title:** ${script.title || "Untitled Video Script"}`,
    `- **Target Audience:** ${script.targetAudience || "end-users"}`,
    ...(script.language ? [`- **Language:** ${script.language}`] : []),
    ...(result.patchedSegmentId ? [`- **Patched Segment:** ${inlineCode(result.patchedSegmentId)}`] : []),
    `- **Segments:** ${segments.length}`,
    `- **Total Words / Est. Duration:** ${script.totalWordCount ?? 0} words / ${script.totalDurationSec ?? 0}s (@ ${script.targetWpm ?? 150} WPM)`,
    `- **Script JSON:** ${result.scriptPath ? inlineCode(result.scriptPath) : "_memory only_"}`,
    `- **Script Markdown:** ${result.scriptMarkdownPath ? inlineCode(result.scriptMarkdownPath) : "_none_"}`
  ];

  if (segments.length > 0) {
    lines.push(
      "",
      "| # | ID | Title | Est. | Words | State |",
      "| :---: | :--- | :--- | :---: | :---: | :---: |",
      ...segments.map(
        (s) =>
          `| ${s.index} | ${inlineCode(s.id)} | ${escapeMdCell(s.title)} | ${s.estimatedDurationSec}s | ${s.wordCount} | ${s.stale ? "stale" : "fresh"} |`
      )
    );
  }

  const warnings = result.analysis?.warnings || [];
  if (warnings.length > 0) {
    lines.push("", "### Script Warnings", "", ...warnings.map((w) => `- ${w}`));
  }

  return lines.join("\n");
}

/**
 * Format vct_voiceover output into concise Markdown.
 */
export function formatVoiceover(result) {
  if (result.action === "status") {
    const d = result.daemon || {};
    const m = result.manifest || null;
    const lines = [
      "## vct_voiceover (Status)",
      "",
      `- **Daemon Running:** ${d.running ? `Yes (PID ${d.pid}, port ${d.port})` : "No"}`,
      `- **TTS Mode:** ${d.mode || "managed_http"}`,
      `- **Loaded Quantization / Backend:** ${d.quantization || "auto"} (${d.backend || "auto"})`,
      `- **Manifest Present:** ${result.manifestExists ? "Yes" : "No"}`
    ];
    if (m) {
      lines.push(
        `- **Voiceover WAV:** ${inlineCode(m.voiceoverPath)} (${m.totalDurationSec ?? 0}s @ ${m.targetLufs ?? -16} LUFS)`,
        `- **Captions SRT:** ${m.captionsPath ? inlineCode(m.captionsPath) : "_none_"}`,
        `- **Segments:** ${m.segments?.length ?? 0}`
      );
    }
    return lines.join("\n");
  }

  if (result.action === "stop") {
    return [
      "## vct_voiceover (Stop)",
      "",
      `- **Stopped:** ${result.stopped ? "Yes" : "No (server was not running)"}`,
      ...(result.pid ? [`- **PID:** ${result.pid}`] : [])
    ].join("\n");
  }

  if (result.action === "setup") {
    return [
      "## vct_voiceover (Setup)",
      "",
      `- **Quantization:** ${inlineCode(result.quantization)}`,
      `- **Backend:** ${inlineCode(result.backend)}`,
      `- **Bin Dir:** ${inlineCode(result.binDir)}`,
      `- **Cache Dir:** ${inlineCode(result.cacheDir)}`,
      `- **GGUF Path:** ${inlineCode(result.ggufPath)}`
    ].join("\n");
  }

  const segments = Array.isArray(result.segments) ? result.segments : [];
  const lines = [
    `## vct_voiceover (${result.action})`,
    "",
    `- **Quantization / Backend:** ${inlineCode(result.quantization)} (${inlineCode(result.backend)}, ${result.speed ?? 1}x)`,
    `- **Duration / Loudness:** ${result.totalDurationSec ?? 0}s @ ${result.targetLufs ?? -16} LUFS (${result.sampleRate ?? 44100} Hz)`,
    `- **Synthesized / Cached:** ${result.synthesizedCount ?? 0} synthesized, ${result.cachedCount ?? 0} cached`,
    `- **Master WAV:** ${inlineCode(result.voiceoverPath)}`,
    `- **Manifest JSON:** ${inlineCode(result.manifestPath)}`,
    `- **Captions SRT:** ${result.captionsPath ? inlineCode(result.captionsPath) : "_skipped_"}`,
    `- **Storyboard Synced:** ${result.storyboardSynced ? `Yes (${result.updatedShotCount} shots updated)` : "No"}`
  ];

  if (segments.length > 0) {
    lines.push(
      "",
      "| # | ID | Title | Start | End | Dur | Source |",
      "| :---: | :--- | :--- | :---: | :---: | :---: | :---: |",
      ...segments.map(
        (s) =>
          `| ${s.index} | ${inlineCode(s.id)} | ${escapeMdCell(s.title)} | ${s.startSec}s | ${s.endSec}s | ${s.durationSec}s | ${s.cached ? "cached" : "synthesized"} |`
      )
    );
  }

  if (Array.isArray(result.warnings) && result.warnings.length > 0) {
    lines.push("", "### Voiceover Warnings", "", ...result.warnings.map((w) => `- ${w}`));
  }

  return lines.join("\n");
}
