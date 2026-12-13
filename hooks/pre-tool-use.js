#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../lib/config.js";
import {
  extractHookCwd,
  openHookStore,
  parseHookPayload,
  readStdin,
  readWorkspaceStoryboard,
  recordActiveWorkspace,
  resolveSharedSessionId
} from "./hook-utils.js";

const BINARY_MEDIA_EXTENSIONS = new Set([
  ".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v",
  ".mp3", ".wav", ".aac", ".flac", ".ogg", ".m4a",
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp",
  ".blend"
]);

const SPECIAL_OUTPUT_SINKS = new Set(["-", "nul", "/dev/null"]);

function normalizeComparablePath(targetPath, cwd) {
  const cleaned = String(targetPath || "").trim();
  if (!cleaned) return "";
  const resolved = path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(cwd, cleaned);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function isBrandDesignSystemTarget(absPath) {
  const slashNorm = String(absPath || "").replace(/\\/g, "/").toLowerCase();
  return slashNorm.endsWith("/.vct/brand-design-system.json");
}

function splitShellSegments(commandLine) {
  const segments = [];
  let current = "";
  let quote = null;

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i];
    if (quote) {
      current += ch;
      if (ch === quote && commandLine[i - 1] !== "\\") {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    if (ch === ";" || ch === "\n" || ch === "\r") {
      if (current.trim()) segments.push(current.trim());
      current = "";
      continue;
    }
    if ((ch === "&" || ch === "|") && commandLine[i + 1] === ch) {
      if (current.trim()) segments.push(current.trim());
      current = "";
      i += 1;
      continue;
    }
    if (ch === "|") {
      if (current.trim()) segments.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }

  if (current.trim()) segments.push(current.trim());
  return segments;
}

function tokenizeArgs(segment) {
  const tokens = [];
  let current = "";
  let quote = null;
  let inToken = false;

  const flush = () => {
    if (inToken) {
      tokens.push({ value: current, quoted: false });
      current = "";
      inToken = false;
    }
  };

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (quote) {
      if (ch === quote && segment[i - 1] !== "\\") {
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      flush();
      continue;
    }

    // Separate unquoted shell redirection operators so attached redirects (e.g. clip.mp4>log, 2>&1, 2>err.log)
    // do not corrupt command arguments.
    const rest = segment.slice(i);
    const redirMatch = /^(?:[012&]?(?:>>|>|<)(?:&[012-])?)/.exec(rest);
    if (redirMatch) {
      const op = redirMatch[0];
      const hasPrefixFd = /^[012&]/.test(op);
      const isPrefixPartOfCurrent = hasPrefixFd && current === "";
      if (isPrefixPartOfCurrent || !hasPrefixFd) {
        flush();
        tokens.push({ value: op, quoted: false, isRedir: true });
        i += op.length - 1;
        continue;
      }
    }

    current += ch;
    inToken = true;
  }

  flush();
  return tokens;
}

function stripRedirectionTokens(tokens) {
  const cleaned = [];
  let skipNextTarget = false;

  for (const tok of tokens) {
    if (skipNextTarget) {
      skipNextTarget = false;
      continue;
    }
    if (tok.isRedir) {
      // Self-contained fd redirects like 2>&1, 1>&2, >&- do not consume a separate filename token
      if (!/^[012&]?(?:>>|>|<)&[012-]$/.test(tok.value)) {
        skipNextTarget = true;
      }
      continue;
    }
    cleaned.push(tok.value);
  }
  return cleaned;
}

function isFfmpegBinaryToken(token) {
  if (!token) return false;
  const base = path.basename(token).toLowerCase();
  return base === "ffmpeg" || base === "ffmpeg.exe";
}

const FFMPEG_VALUE_OPTIONS = new Set([
  "-f", "-c", "-c:v", "-c:a", "-c:s", "-codec", "-vcodec", "-acodec", "-scodec",
  "-vf", "-af", "-filter_complex", "-filter_complex_script", "-filter:v", "-filter:a",
  "-ss", "-t", "-to", "-r", "-s", "-b:v", "-b:a", "-b", "-pix_fmt", "-preset",
  "-crf", "-qp", "-map", "-metadata", "-ar", "-ac", "-threads", "-loglevel", "-v",
  "-passlogfile", "-movflags", "-frames:v", "-frames:a", "-vframes", "-aframes",
  "-aspect", "-tag:v", "-tag:a", "-disposition", "-progress", "-stream_loop", "-itsoffset"
]);

function inspectFfmpegSegment(segment, cwd) {
  const tokens = stripRedirectionTokens(tokenizeArgs(segment));
  const ffmpegIdx = tokens.findIndex((tok) => isFfmpegBinaryToken(tok));
  if (ffmpegIdx === -1) return null;

  const args = tokens.slice(ffmpegIdx + 1);
  const inputPaths = new Set();
  let lastInputIndex = -1;
  let hasNullMuxer = false;

  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (tok === "-i" && i + 1 < args.length) {
      const rawIn = args[i + 1];
      const normIn = normalizeComparablePath(rawIn, cwd);
      if (normIn) {
        inputPaths.add(normIn);
      }
      lastInputIndex = i + 1;
      i += 1;
      continue;
    }
    if (tok === "-f" && i + 1 < args.length && String(args[i + 1]).toLowerCase() === "null") {
      hasNullMuxer = true;
    }
  }

  if (inputPaths.size === 0 || hasNullMuxer) {
    return null;
  }

  // Inspect every candidate positional output argument after the last -i flag
  for (let i = lastInputIndex + 1; i < args.length; i += 1) {
    const candidate = args[i];
    if (!candidate) continue;
    if (candidate.startsWith("-")) {
      if (FFMPEG_VALUE_OPTIONS.has(candidate.toLowerCase())) {
        i += 1;
      }
      continue;
    }
    const lowerCand = candidate.toLowerCase();
    if (SPECIAL_OUTPUT_SINKS.has(lowerCand) || lowerCand.startsWith("pipe:")) {
      continue;
    }
    const normOut = normalizeComparablePath(candidate, cwd);
    if (inputPaths.has(normOut)) {
      return (
        `[video-creation-toolkit guard] FFmpeg cannot overwrite input media file "${candidate}" in-place ` +
        `(this truncates and corrupts the source). Write to a separate output path (e.g. under ".vct/renders/").`
      );
    }
  }

  return null;
}

function inspectDestructiveBrandShellSegment(segment) {
  const normSeg = segment.replace(/\\/g, "/");
  if (!normSeg.toLowerCase().includes(".vct/brand-design-system.json")) {
    return null;
  }

  const hasDestructiveVerb =
    /(?:^|[\s;|&"'({])(?:rm|del|erase|rmdir|ri|remove-item|clear-content|clc|set-content|sc|out-file|truncate|mv|move|move-item|mi)\b/i.test(
      normSeg
    ) || /(?:^|[^-])>{1,2}\s*["']?[^"'\s]*\.vct\/brand-design-system\.json/i.test(normSeg);

  if (hasDestructiveVerb) {
    return (
      "[video-creation-toolkit guard] Direct shell deletion, move, or truncation of .vct/brand-design-system.json is blocked. " +
      'Use vct_brand(action: "set" | "init") to update the brand design system safely.'
    );
  }

  // Guard copy verbs (cp, copy, copy-item, ci) when .vct/brand-design-system.json is the destination
  if (/(?:^|[\s;|&"'({])(?:cp|copy|copy-item|ci)\b/i.test(normSeg)) {
    const rawTokens = stripRedirectionTokens(tokenizeArgs(segment));
    const innerTokens = rawTokens.flatMap((t) =>
      /[\\/]brand-design-system\.json/i.test(t) && /\s/.test(t)
        ? stripRedirectionTokens(tokenizeArgs(t))
        : [t]
    );

    let destArg = null;
    const positional = [];
    for (let i = 0; i < innerTokens.length; i += 1) {
      const tok = innerTokens[i];
      if (/^-destination$/i.test(tok) && i + 1 < innerTokens.length) {
        destArg = innerTokens[i + 1];
        break;
      }
      if (!tok.startsWith("-")) {
        positional.push(tok);
      }
    }

    const candidateDest = destArg || (positional.length >= 2 ? positional[positional.length - 1] : "");
    if (candidateDest.replace(/\\/g, "/").toLowerCase().endsWith(".vct/brand-design-system.json")) {
      return (
        "[video-creation-toolkit guard] Direct shell copy overwrite of .vct/brand-design-system.json is blocked. " +
        'Use vct_brand(action: "set" | "init") to update the brand design system safely.'
      );
    }
  }

  return null;
}

function inspectWriteFileCall(args, cwd) {
  const rawPath = args.Path || args.path || args.filePath || "";
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    return null;
  }

  const absTarget = path.isAbsolute(rawPath.trim())
    ? path.normalize(rawPath.trim())
    : path.resolve(cwd, rawPath.trim());

  if (isBrandDesignSystemTarget(absTarget)) {
    const content = args.Content ?? args.content ?? "";
    if (typeof content !== "string" || !content.trim()) {
      return (
        "[video-creation-toolkit guard] Refusing to truncate .vct/brand-design-system.json with empty content. " +
        'Use vct_brand(action: "set" | "init") instead.'
      );
    }
    try {
      const parsed = JSON.parse(content);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed) || Object.keys(parsed).length === 0) {
        return (
          "[video-creation-toolkit guard] Refusing to overwrite .vct/brand-design-system.json with an empty or non-object payload. " +
          'Use vct_brand(action: "set" | "init") instead.'
        );
      }
    } catch {
      return (
        "[video-creation-toolkit guard] Refusing to write invalid JSON to .vct/brand-design-system.json. " +
        'Use vct_brand(action: "set" | "init") instead.'
      );
    }
  }

  const ext = path.extname(absTarget).toLowerCase();
  if (BINARY_MEDIA_EXTENSIONS.has(ext) && fs.existsSync(absTarget)) {
    return (
      `[video-creation-toolkit guard] Refusing to overwrite binary media file "${rawPath}" with text via write_file. ` +
      "Use FFmpeg or vct_render with a separate output path instead."
    );
  }

  return null;
}

function inspectVctRenderCall(args, cwd, sessionId, env) {
  const projectDir = typeof args.projectDir === "string" && args.projectDir.trim()
    ? path.resolve(cwd, args.projectDir.trim())
    : path.resolve(cwd);
  recordActiveWorkspace(projectDir, sessionId, env);

  // Guard in-place overwrite via outPath matching entry or inputs
  const outPath = typeof args.outPath === "string" && args.outPath.trim() ? args.outPath.trim() : "";
  if (outPath) {
    const normOut = normalizeComparablePath(outPath, projectDir);
    const candidates = [];
    if (typeof args.entry === "string" && args.entry.trim()) {
      candidates.push(args.entry.trim());
    }
    if (Array.isArray(args.inputs)) {
      for (const item of args.inputs) {
        if (typeof item === "string" && item.trim()) {
          candidates.push(item.trim());
        }
      }
    }
    for (const src of candidates) {
      if (normalizeComparablePath(src, projectDir) === normOut) {
        return (
          `[video-creation-toolkit guard] vct_render outPath "${outPath}" matches input source "${src}". ` +
          "Write rendered output to a separate file path."
        );
      }
    }
  }

  const store = openHookStore(projectDir, env);
  try {
    const config = loadConfig({
      cwd: projectDir,
      env,
      createGlobalIfMissing: false
    });

    if (!config.requireStoryboardGate) {
      return null;
    }

    const preview = args.previewSeconds;
    const isSmokeTest =
      typeof preview === "number" &&
      Number.isFinite(preview) &&
      preview > 0 &&
      preview <= config.smokeTestSeconds;

    if (isSmokeTest) {
      return null;
    }

    const storyboard = readWorkspaceStoryboard(projectDir);
    if (store) {
      store.getProject(projectDir);
    }
    let hasExternalStoryboard = false;
    if (typeof args.storyboardPath === "string" && args.storyboardPath.trim()) {
      const resolvedSb = path.isAbsolute(args.storyboardPath.trim())
        ? args.storyboardPath.trim()
        : path.resolve(projectDir, args.storyboardPath.trim());
      try {
        hasExternalStoryboard = fs.existsSync(resolvedSb) && fs.statSync(resolvedSb).isFile() && fs.statSync(resolvedSb).size > 2;
      } catch {
        hasExternalStoryboard = false;
      }
    }
    const hasStoryboard = Boolean((storyboard.exists && storyboard.shotCount > 0) || hasExternalStoryboard);

    if (!hasStoryboard) {
      return (
        "[video-creation-toolkit guard] Storyboard gate blocked full vct_render: no storyboard shots found for this workspace. " +
        'Run vct_storyboard(action: "save_shots") and vct_storyboard(action: "contact_sheet") first, ' +
        `or run a short smoke test with previewSeconds <= ${config.smokeTestSeconds}.`
      );
    }

    return null;
  } finally {
    if (store) {
      try {
        store.close();
      } catch {
        // Ignore close error
      }
    }
  }
}

function isVctRenderToolName(toolName) {
  return toolName === "vct_render" || /(?:^|[:._/])vct_render$/i.test(toolName);
}

/**
 * Evaluate PreToolUse guardrails against run_command, write_file, and vct_render.
 */
export async function handlePreToolUse(payload = {}, { env = process.env } = {}) {
  const toolCall = payload.toolCall || {};
  const toolName = String(toolCall.name || "");
  const args = toolCall.args && typeof toolCall.args === "object" ? toolCall.args : {};
  const cwd = extractHookCwd(payload, env);
  const sessionId = resolveSharedSessionId(payload, env);

  if (toolName === "run_command") {
    const commandLine = String(args.CommandLine || args.commandLine || args.command || "");
    for (const seg of splitShellSegments(commandLine)) {
      const ffmpegErr = inspectFfmpegSegment(seg, cwd);
      if (ffmpegErr) {
        return { decision: "deny", reason: ffmpegErr };
      }
      const brandErr = inspectDestructiveBrandShellSegment(seg);
      if (brandErr) {
        return { decision: "deny", reason: brandErr };
      }
    }
    return { decision: "allow" };
  }

  if (toolName === "write_file") {
    const writeErr = inspectWriteFileCall(args, cwd);
    if (writeErr) {
      return { decision: "deny", reason: writeErr };
    }
    return { decision: "allow" };
  }

  if (isVctRenderToolName(toolName)) {
    const renderErr = inspectVctRenderCall(args, cwd, sessionId, env);
    if (renderErr) {
      return { decision: "deny", reason: renderErr };
    }
    return { decision: "allow" };
  }

  return { decision: "allow" };
}

async function main() {
  const rawInput = await readStdin();
  const payload = parseHookPayload(rawInput);
  const response = await handlePreToolUse(payload);
  process.stdout.write(JSON.stringify(response) + "\n");
}

const isMain = Boolean(
  process.argv[1] &&
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase() ===
      path.resolve(process.argv[1]).toLowerCase()
);

if (isMain) {
  main().catch((err) => {
    const msg = err?.message || String(err);
    process.stderr.write(`[video-creation-toolkit guard] PreToolUse evaluation error: ${msg}\n`);
    process.stdout.write(
      JSON.stringify({
        decision: "deny",
        reason: `[video-creation-toolkit guard] PreToolUse guardrail failed closed: ${msg}`
      }) + "\n"
    );
    process.exitCode = 1;
  });
}
