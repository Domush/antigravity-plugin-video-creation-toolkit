#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, readJsonObjectStrict } from "../lib/config.js";
import { resolveSeriesPaths, resolveVideoPaths } from "../lib/library-paths.js";
import { resolveRealContainedPath } from "../lib/theme-css-guard.js";
import {
  METADATA_FILE_KINDS,
  classifyProtectedTarget,
  detectInlineProtectedMutation,
  findProtectedCopyOverwrite,
  inspectGitSegment,
  inspectTarSegment,
  protectedDenyMessage,
  validateProtectedJsonText
} from "./hook-metadata-guard.js";
import {
  extractHookCwd,
  openHookStoreWithStatus,
  parseHookPayload,
  readActiveLibraryMetaReadOnly,
  readStdin,
  readWorkspaceStoryboard,
  recordActiveWorkspace,
  resolveSharedSessionId
} from "./hook-utils.js";
import {
  extractInlineScript,
  extractLeadingCommand,
  extractWrapperScript,
  normalizeCmdName,
  partitionRedirections,
  resolveCdTarget,
  splitShellSegments,
  tokenizeArgs
} from "./shell-parse.js";

const BINARY_MEDIA_EXTENSIONS = new Set([
  ".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v",
  ".mp3", ".wav", ".aac", ".flac", ".ogg", ".m4a",
  ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp",
  ".blend"
]);
const SPECIAL_OUTPUT_SINKS = new Set(["-", "nul", "/dev/null"]);
const DESTRUCTIVE_VERBS = new Set([
  "rm", "del", "erase", "rmdir", "rd", "ri", "remove-item", "clear-content", "clc",
  "set-content", "sc", "add-content", "ac", "out-file", "truncate", "mv", "move",
  "move-item", "mi", "rename-item", "rni", "ren", "rename", "tee-object", "tee",
  "unlink", "shred", "new-item", "ni", "mklink", "ln", "touch", "expand-archive"
]);
const COPY_VERBS = new Set(["cp", "copy", "copy-item", "ci", "robocopy", "xcopy"]);
const CD_VERBS = new Set(["cd", "chdir", "set-location", "sl", "pushd", "push-location"]);
const SHELL_WRAPPERS = new Set(["powershell", "pwsh", "cmd", "bash", "sh", "zsh"]);
const POSIX_WRAPPERS = new Set(["bash", "sh", "zsh"]);
const SCRIPT_RUNTIMES = new Set(["node", "python", "python3", "py", "perl", "ruby", "deno", "bun"]);
const INLINE_MUTATION_RE =
  /\b(?:unlink|unlinkSync|rm|rmSync|rmdir|rmdirSync|remove|rmtree|writeFile|writeFileSync|writeSync|writevSync|write_text|write_bytes|appendFile|appendFileSync|truncate|truncateSync|ftruncate|ftruncateSync|rename|renameSync|copyFile|copyFileSync|cpSync|openSync|symlink|symlinkSync|linkSync|execSync|execFileSync|spawnSync|child_process|subprocess|copy2|copyfile|copytree|move)\b|\bos\.(?:replace|system|popen)\b|\bPath\s*\([^)]*\)\.replace\b|\bshutil\.copy\w*\b|\bcopy\s*\(|\bopen\s*\([^)]*['"][rwxab+]*[wa+x]/i;
const FFMPEG_VALUE_OPTIONS = new Set([
  "-f", "-c", "-c:v", "-c:a", "-c:s", "-codec", "-vcodec", "-acodec", "-scodec",
  "-vf", "-af", "-filter_complex", "-filter_complex_script", "-filter:v", "-filter:a",
  "-ss", "-t", "-to", "-r", "-s", "-b:v", "-b:a", "-b", "-pix_fmt", "-preset",
  "-crf", "-qp", "-map", "-metadata", "-ar", "-ac", "-threads", "-loglevel", "-v",
  "-passlogfile", "-movflags", "-frames:v", "-frames:a", "-vframes", "-aframes",
  "-aspect", "-tag:v", "-tag:a", "-disposition", "-progress", "-stream_loop", "-itsoffset"
]);
const FILE_MUTATION_TOOLS = new Set(["write_file", "edit_file", "replace_file_content", "multi_replace_file_content", "delete_file"]);

function normalizeComparablePath(targetPath, cwd) {
  const cleaned = String(targetPath || "").trim();
  if (!cleaned) return "";
  const resolved = path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(cwd, cleaned);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function inspectFfmpegSegment(segment, cwd, parseOpts) {
  const { args: tokens } = partitionRedirections(tokenizeArgs(segment, parseOpts));
  const ffmpegIdx = tokens.findIndex((tok) => normalizeCmdName(tok) === "ffmpeg");
  if (ffmpegIdx === -1) return null;
  const args = tokens.slice(ffmpegIdx + 1);
  const inputPaths = new Set();
  let lastInputIndex = -1;
  let hasNullMuxer = false;

  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (tok === "-i" && i + 1 < args.length) {
      const normIn = normalizeComparablePath(args[i + 1], cwd);
      if (normIn) inputPaths.add(normIn);
      lastInputIndex = i + 1;
      i += 1;
      continue;
    }
    if (tok === "-f" && i + 1 < args.length && String(args[i + 1]).toLowerCase() === "null") hasNullMuxer = true;
  }
  if (inputPaths.size === 0 || hasNullMuxer) return null;

  for (let i = lastInputIndex + 1; i < args.length; i += 1) {
    const cand = args[i];
    if (!cand) continue;
    if (cand.startsWith("-")) { if (FFMPEG_VALUE_OPTIONS.has(cand.toLowerCase())) i += 1; continue; }
    const lowerCand = cand.toLowerCase();
    if (SPECIAL_OUTPUT_SINKS.has(lowerCand) || lowerCand.startsWith("pipe:")) continue;
    if (inputPaths.has(normalizeComparablePath(cand, cwd))) {
      return `[video-creation-toolkit guard] FFmpeg cannot overwrite input media file "${cand}" in-place. Write to a separate output path (e.g. under ".vct/series/<seriesId>/videos/<videoId>/renders/").`;
    }
  }
  return null;
}

function inspectCopyOverwrite(rest, cwd, cmd = "cp") {
  let destArg = null;
  let isRecursive = false;
  const positional = [];
  if (cmd === "robocopy" || cmd === "xcopy") {
    for (const tok of rest) {
      const lower = tok.toLowerCase();
      if (/^\/(?:s|e|mir|move)(?::|$)/.test(lower)) { isRecursive = true; continue; }
      if (tok.startsWith("/") || tok.startsWith("-")) continue;
      positional.push(tok);
    }
    const dest = positional.length >= 2 ? positional[1] : "";
    const destTarget = classifyProtectedTarget(dest, cwd);
    if (!destTarget) return null;
    const sources = [positional[0], ...positional.slice(2)].filter(Boolean);
    return findProtectedCopyOverwrite(destTarget, sources, { isRecursive: isRecursive || positional.length <= 2, cwd });
  }
  let afterDoubleDash = false;
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i];
    if (afterDoubleDash) { positional.push(tok); continue; }
    if (tok === "--") { afterDoubleDash = true; continue; }
    const longTargetDir = /^--target-directory=(.+)$/i.exec(tok);
    if (longTargetDir) { destArg = longTargetDir[1]; continue; }
    if (/^--target-directory$/i.test(tok) && i + 1 < rest.length) { destArg = rest[i + 1]; i += 1; continue; }
    if (tok === "--recursive" || tok === "--archive" || /^-r(?:ec(?:u(?:r(?:s(?:e)?)?)?)?)?$/i.test(tok)) { isRecursive = true; continue; }
    const inlineDest = /^-(?:destination|dest|d)[:=](.+)$/i.exec(tok);
    if (inlineDest) { destArg = inlineDest[1]; continue; }
    if (/^-(?:destination|dest|d)$/i.test(tok) && i + 1 < rest.length) { destArg = rest[i + 1]; i += 1; continue; }
    const inlinePath = /^-(?:path|literalpath)[:=](.+)$/i.exec(tok);
    if (inlinePath) { positional.push(inlinePath[1]); continue; }
    if (/^-(?:path|literalpath)$/i.test(tok) && i + 1 < rest.length) { positional.push(rest[i + 1]); i += 1; continue; }
    if (cmd === "cp" && /^-t(.+)$/.test(tok)) { destArg = tok.slice(2); continue; }
    if (cmd === "cp" && /^-[a-zA-Z]+$/.test(tok)) {
      if (/[rRa]/.test(tok)) isRecursive = true;
      if (tok.endsWith("t") && i + 1 < rest.length) { destArg = rest[i + 1]; i += 1; }
      continue;
    }
    if (!tok.startsWith("-")) positional.push(tok);
  }
  const dest = destArg || (positional.length >= 2 ? positional[positional.length - 1] : "");
  const destTarget = classifyProtectedTarget(dest, cwd);
  if (!destTarget) return null;
  const sources = destArg ? positional : positional.slice(0, -1);
  return findProtectedCopyOverwrite(destTarget, sources, { isRecursive, cwd });
}

function inspectShellSegment(segment, cwd, depth = 0, parseOpts = { posixQuoting: false }) {
  if (depth > 3) return { error: null, nextCwd: cwd };
  const ffmpegErr = inspectFfmpegSegment(segment, cwd, parseOpts);
  if (ffmpegErr) return { error: ffmpegErr, nextCwd: cwd };

  const { args, writeTargets } = partitionRedirections(tokenizeArgs(segment, parseOpts));
  const { cmd, rest, envChdir } = extractLeadingCommand(args);
  const effectiveCwd = envChdir ? path.resolve(cwd, envChdir) : cwd;

  for (const wt of writeTargets) {
    const target = classifyProtectedTarget(wt, effectiveCwd);
    if (target) return { error: protectedDenyMessage(target, "shell redirection overwrite"), nextCwd: cwd };
  }
  if (!cmd) return { error: null, nextCwd: cwd };

  if (CD_VERBS.has(cmd)) {
    const nextArg = resolveCdTarget(rest);
    return { error: null, nextCwd: nextArg ? path.resolve(effectiveCwd, nextArg) : effectiveCwd };
  }

  if (SHELL_WRAPPERS.has(cmd)) {
    const wrapped = extractWrapperScript(cmd, rest);
    if (wrapped?.script) {
      const innerOpts = { posixQuoting: POSIX_WRAPPERS.has(cmd) };
      let innerCwd = effectiveCwd;
      for (const innerSeg of splitShellSegments(wrapped.script, innerOpts)) {
        const res = inspectShellSegment(innerSeg, innerCwd, depth + 1, innerOpts);
        if (res.error) return res;
        innerCwd = res.nextCwd;
      }
    }
    if (wrapped?.encoded) {
      return {
        error: "[video-creation-toolkit guard] Encoded PowerShell commands (-EncodedCommand / -enc) are blocked because they bypass .vct/ metadata inspection. Pass an explicit -Command string instead.",
        nextCwd: cwd
      };
    }
    return { error: null, nextCwd: cwd };
  }

  if (cmd === "tar") return { error: inspectTarSegment(rest, effectiveCwd), nextCwd: cwd };
  if (cmd === "git") return { error: inspectGitSegment(rest, effectiveCwd), nextCwd: cwd };

  const isInPlaceEdit =
    (cmd === "sed" && rest.some((t) => t === "-i" || t.startsWith("-i") || t === "--in-place" || t.startsWith("--in-place="))) ||
    (cmd === "perl" && rest.some((t) => /^-[a-z]*i/.test(t)));

  if (DESTRUCTIVE_VERBS.has(cmd) || isInPlaceEdit) {
    for (const tok of rest) {
      const inlineVal = /^-[A-Za-z-]+[:=](.+)$/.exec(tok)?.[1];
      const candidate = inlineVal !== undefined ? inlineVal : tok.startsWith("-") ? null : tok;
      if (!candidate) continue;
      const target = classifyProtectedTarget(candidate, effectiveCwd);
      if (target) return { error: protectedDenyMessage(target, `shell "${cmd}" modification`), nextCwd: cwd };
    }
  }

  if (SCRIPT_RUNTIMES.has(cmd)) {
    const code = extractInlineScript(rest);
    if (code && INLINE_MUTATION_RE.test(code)) {
      const codeNorm = code.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/\/\.\//g, "/").toLowerCase();
      const err = detectInlineProtectedMutation(codeNorm);
      if (err) return { error: err, nextCwd: cwd };
    }
    return { error: null, nextCwd: cwd };
  }

  if (COPY_VERBS.has(cmd)) return { error: inspectCopyOverwrite(rest, effectiveCwd, cmd), nextCwd: cwd };
  return { error: null, nextCwd: cwd };
}

function resolveToolTargetPath(args, cwd) {
  const rawPath = args.Path || args.path || args.filePath || args.TargetFile || "";
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  const trimmed = rawPath.trim();
  return { rawPath: trimmed, absTarget: path.isAbsolute(trimmed) ? path.normalize(trimmed) : path.resolve(cwd, trimmed) };
}

function applyEditsToText(original, toolName, args) {
  let next = original;
  const pairs = toolName === "edit_file"
    ? Array.isArray(args.Edits) ? args.Edits.map((e) => ({ target: e?.Target, replacement: e?.Replacement }))
      : typeof args.Target === "string" ? [{ target: args.Target, replacement: args.Replacement }] : []
    : toolName === "replace_file_content" ? [{ target: args.TargetContent, replacement: args.ReplacementContent }]
    : toolName === "multi_replace_file_content" && Array.isArray(args.ReplacementChunks)
      ? args.ReplacementChunks.map((c) => ({ target: c?.TargetContent, replacement: c?.ReplacementContent })) : [];
  if (pairs.length === 0) return { ok: false, error: "missing edit payload" };
  for (const { target, replacement } of pairs) {
    if (typeof target !== "string" || !target || typeof replacement !== "string" || !next.includes(target)) {
      return { ok: false, error: "edit target could not be matched cleanly for schema validation" };
    }
    next = next.replaceAll(target, replacement);
  }
  return { ok: true, text: next };
}

function inspectFileMutationCall(toolName, args, cwd) {
  const resolved = resolveToolTargetPath(args, cwd);
  if (!resolved) return null;
  const { rawPath, absTarget } = resolved;
  const target = classifyProtectedTarget(absTarget, cwd);
  if (toolName === "delete_file") return target ? protectedDenyMessage(target, "delete_file") : null;
  if (target?.kind === "legacy-backup") return protectedDenyMessage(target, `${toolName} write`);
  if (target?.kind === "profile" || (target && METADATA_FILE_KINDS.has(target.kind))) {
    if (toolName === "write_file") return validateProtectedJsonText(target, args.Content ?? args.content ?? "");
    const initHint = target.kind === "profile" ? 'vct_brand(action: "init")' : "vct_library";
    if (!fs.existsSync(absTarget)) {
      return `[video-creation-toolkit guard] Refusing to edit missing ${target.relPath}. Use ${initHint} instead.`;
    }
    const simulated = applyEditsToText(fs.readFileSync(absTarget, "utf8"), toolName, args);
    return simulated.ok
      ? validateProtectedJsonText(target, simulated.text)
      : `[video-creation-toolkit guard] Refusing to modify ${target.relPath}: ${simulated.error}.`;
  }
  if (toolName === "write_file" && BINARY_MEDIA_EXTENSIONS.has(path.extname(absTarget).toLowerCase()) && fs.existsSync(absTarget)) {
    return `[video-creation-toolkit guard] Refusing to overwrite binary media file "${rawPath}" with text via write_file. Use FFmpeg or vct_render with a separate output path instead.`;
  }
  return null;
}

function readTargetLibraryMetaError(projectDir, seriesId, videoId) {
  const activeMeta = readActiveLibraryMetaReadOnly(projectDir);
  if (activeMeta.libraryError) return activeMeta.libraryError;
  const cleanSeries = typeof seriesId === "string" && seriesId.trim() ? seriesId.trim() : null;
  const cleanVideo = typeof videoId === "string" && videoId.trim() ? videoId.trim() : null;
  if (!cleanSeries && !cleanVideo) return null;
  const targetSeries = cleanSeries || activeMeta.activeSeriesId;
  const targetVideo = cleanVideo || (targetSeries === activeMeta.activeSeriesId ? activeMeta.activeVideoId : null);
  if (targetSeries && targetSeries !== activeMeta.activeSeriesId) {
    try {
      const sp = resolveSeriesPaths(projectDir, targetSeries);
      if (fs.existsSync(sp.seriesJsonPath)) readJsonObjectStrict(sp.seriesJsonPath, "series metadata");
    } catch (err) {
      return err?.message || String(err);
    }
  }
  if (targetSeries && targetVideo && (targetSeries !== activeMeta.activeSeriesId || targetVideo !== activeMeta.activeVideoId)) {
    try {
      const vp = resolveVideoPaths(projectDir, targetSeries, targetVideo);
      if (fs.existsSync(vp.videoJsonPath)) readJsonObjectStrict(vp.videoJsonPath, "video metadata");
    } catch (err) {
      return err?.message || String(err);
    }
  }
  return null;
}

function inspectVctRenderCall(args, projectDir, env) {
  const outPath = typeof args.outPath === "string" && args.outPath.trim() ? args.outPath.trim() : "";
  if (outPath) {
    const normOut = normalizeComparablePath(outPath, projectDir);
    const candidates = [
      ...(typeof args.entry === "string" && args.entry.trim() ? [args.entry.trim()] : []),
      ...(Array.isArray(args.inputs) ? args.inputs.filter((i) => typeof i === "string" && i.trim()).map((i) => i.trim()) : [])
    ];
    for (const src of candidates) {
      if (normalizeComparablePath(src, projectDir) === normOut) {
        return `[video-creation-toolkit guard] vct_render outPath "${outPath}" matches input source "${src}". Write rendered output to a separate file path.`;
      }
    }
  }
  const { store, error: storeError } = openHookStoreWithStatus(projectDir, env);
  if (storeError) {
    return `[video-creation-toolkit guard] Workspace SQLite store failed to open/migrate (${storeError}); refusing vct_render until repaired.`;
  }
  try {
    const libraryError = readTargetLibraryMetaError(projectDir, args.seriesId, args.videoId);
    if (libraryError) {
      return `[video-creation-toolkit guard] Library metadata check failed closed for vct_render: ${libraryError}`;
    }
    const config = loadConfig({ cwd: projectDir, env, createGlobalIfMissing: false });
    if (!config.requireStoryboardGate) return null;
    const preview = args.previewSeconds;
    if (typeof preview === "number" && Number.isFinite(preview) && preview > 0 && preview <= config.smokeTestSeconds) return null;
    const storyboard = readWorkspaceStoryboard(projectDir, {
      seriesId: args.seriesId,
      videoId: args.videoId
    });
    if (storyboard.error) {
      return `[video-creation-toolkit guard] Storyboard check failed closed for vct_render: ${storyboard.error}`;
    }
    let hasExternalStoryboard = false;
    if (typeof args.storyboardPath === "string" && args.storyboardPath.trim()) {
      const rawSb = args.storyboardPath.trim();
      const candidateSb = path.isAbsolute(rawSb) ? path.normalize(rawSb) : path.resolve(projectDir, rawSb);
      let safeSbPath;
      try {
        safeSbPath = resolveRealContainedPath(projectDir, candidateSb, {
          rejectSymlinkTarget: true,
          label: "storyboardPath"
        });
      } catch (err) {
        return `[video-creation-toolkit guard] Storyboard gate rejected storyboardPath: ${err?.message || String(err)}`;
      }
      if (!fs.existsSync(safeSbPath) || !fs.statSync(safeSbPath).isFile()) {
        return `[video-creation-toolkit guard] Storyboard gate rejected storyboardPath "${rawSb}": file does not exist or is not a regular file.`;
      }
      let parsedSb;
      try {
        parsedSb = readJsonObjectStrict(safeSbPath, "storyboard");
      } catch (err) {
        return `[video-creation-toolkit guard] Storyboard gate rejected storyboardPath "${rawSb}": ${err?.message || String(err)}`;
      }
      if (!Array.isArray(parsedSb.shots) || parsedSb.shots.length === 0) {
        return `[video-creation-toolkit guard] Storyboard gate rejected storyboardPath "${rawSb}": expected a JSON object with a non-empty "shots" array.`;
      }
      hasExternalStoryboard = true;
    }
    if (!((storyboard.exists && storyboard.shotCount > 0) || hasExternalStoryboard)) {
      const targetDesc = storyboard.seriesId && storyboard.videoId ? `video "${storyboard.seriesId}/${storyboard.videoId}"` : "this workspace";
      return `[video-creation-toolkit guard] Storyboard gate blocked full vct_render: no storyboard shots found for ${targetDesc}. Run vct_storyboard(action: "save_shots") and vct_storyboard(action: "contact_sheet") first, or run a short smoke test with previewSeconds <= ${config.smokeTestSeconds}.`;
    }
    return null;
  } finally {
    if (store) {
      try {
        store.close();
      } catch (closeErr) {
        process.stderr.write(`[video-creation-toolkit guard] Failed to close hook store: ${closeErr?.message || String(closeErr)}\n`);
      }
    }
  }
}

function isVctRenderToolName(toolName) {
  return toolName === "vct_render" || /(?:^|[:._/])vct_render$/i.test(toolName);
}

/**
 * Evaluate PreToolUse guardrails against shell commands, file mutations, and vct_render.
 */
export async function handlePreToolUse(payload = {}, { env = process.env } = {}) {
  const toolCall = payload.toolCall || {};
  const toolName = String(toolCall.name || "");
  const args = toolCall.args && typeof toolCall.args === "object" ? toolCall.args : {};
  const cwd = extractHookCwd(payload, env);
  const sessionId = resolveSharedSessionId(payload, env);

  if (toolName === "run_command") {
    const commandLine = String(args.CommandLine || args.commandLine || args.command || "");
    let activeCwd = cwd;
    for (const seg of splitShellSegments(commandLine)) {
      const res = inspectShellSegment(seg, activeCwd);
      if (res.error) return { decision: "deny", reason: res.error };
      activeCwd = res.nextCwd;
    }
    return { decision: "allow" };
  }
  if (FILE_MUTATION_TOOLS.has(toolName)) {
    const reason = inspectFileMutationCall(toolName, args, cwd);
    return reason ? { decision: "deny", reason } : { decision: "allow" };
  }
  if (isVctRenderToolName(toolName)) {
    const projectDir = typeof args.projectDir === "string" && args.projectDir.trim()
      ? path.resolve(cwd, args.projectDir.trim())
      : path.resolve(cwd);
    const reason = inspectVctRenderCall(args, projectDir, env);
    if (reason) return { decision: "deny", reason };
    recordActiveWorkspace(projectDir, sessionId, env);
    return { decision: "allow" };
  }
  return { decision: "allow" };
}

async function main() {
  const response = await handlePreToolUse(parseHookPayload(await readStdin()));
  process.stdout.write(JSON.stringify(response) + "\n");
}

const isMain = Boolean(
  process.argv[1] &&
    path.resolve(fileURLToPath(import.meta.url)).toLowerCase() === path.resolve(process.argv[1]).toLowerCase()
);
if (isMain) {
  main().catch((err) => {
    const msg = err?.message || String(err);
    process.stderr.write(`[video-creation-toolkit guard] PreToolUse evaluation error: ${msg}\n`);
    process.stdout.write(JSON.stringify({ decision: "deny", reason: `[video-creation-toolkit guard] PreToolUse guardrail failed closed: ${msg}` }) + "\n");
    process.exitCode = 1;
  });
}
