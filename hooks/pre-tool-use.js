#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../lib/config.js";
import { LEGACY_BRAND_FILENAME, PROFILE_FILENAME, validateProfile } from "../lib/profile-schema.js";
import {
  extractHookCwd,
  openHookStoreWithStatus,
  parseHookPayload,
  readStdin,
  readWorkspaceStoryboard,
  recordActiveWorkspace,
  resolveSharedSessionId
} from "./hook-utils.js";
import {
  extractLeadingCommand,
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
const PROFILE_BASENAME_LOWER = PROFILE_FILENAME.toLowerCase();
const LEGACY_BASENAME_LOWER = LEGACY_BRAND_FILENAME.toLowerCase();
const PROTECTED_BASENAMES = new Set([PROFILE_BASENAME_LOWER, LEGACY_BASENAME_LOWER]);
const DESTRUCTIVE_VERBS = new Set([
  "rm", "del", "erase", "rmdir", "rd", "ri", "remove-item", "clear-content", "clc",
  "set-content", "sc", "add-content", "ac", "out-file", "truncate", "mv", "move",
  "move-item", "mi", "rename-item", "rni", "ren", "rename", "tee-object", "tee",
  "unlink", "shred"
]);
const COPY_VERBS = new Set(["cp", "copy", "copy-item", "ci"]);
const CD_VERBS = new Set(["cd", "chdir", "set-location", "sl", "pushd", "push-location"]);
const SHELL_WRAPPERS = new Set(["powershell", "pwsh", "cmd", "bash", "sh", "zsh"]);
const POSIX_WRAPPERS = new Set(["bash", "sh", "zsh"]);
const SCRIPT_RUNTIMES = new Set(["node", "python", "python3", "py", "perl", "ruby", "deno", "bun"]);
const INLINE_MUTATION_RE =
  /\b(?:unlink|unlinkSync|rm|rmSync|rmdir|rmdirSync|remove|rmtree|writeFile|writeFileSync|write_text|write_bytes|appendFile|appendFileSync|truncate|truncateSync|rename|renameSync|copyFile|copyFileSync|cpSync|openSync|copy2|copyfile|move)\b|\bos\.replace\b|\bPath\s*\([^)]*\)\.replace\b|\bshutil\.copy\w*\b|\bcopy\s*\(|\bopen\s*\([^)]*['"][rwxab+]*[wa+x]/i;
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

function normalizeSlashAbs(rawTarget, cwd) {
  const cleaned = String(rawTarget || "").trim().replace(/^["']|["']$/g, "");
  if (!cleaned || cleaned === "-") return "";
  const collapsed = cleaned.replace(/\\/g, "/").replace(/\/+/g, "/");
  return path.resolve(cwd, collapsed).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function classifyProtectedTarget(rawTarget, cwd) {
  const norm = normalizeSlashAbs(rawTarget, cwd);
  if (!norm) return null;
  if (norm.endsWith(`/.vct/${PROFILE_BASENAME_LOWER}`)) return { kind: "profile", relPath: `.vct/${PROFILE_FILENAME}` };
  if (norm.endsWith(`/.vct/${LEGACY_BASENAME_LOWER}`)) return { kind: "legacy-backup", relPath: `.vct/${LEGACY_BRAND_FILENAME}` };
  if (norm.endsWith("/.vct")) return { kind: "vct-dir", relPath: ".vct" };
  return null;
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
      return `[video-creation-toolkit guard] FFmpeg cannot overwrite input media file "${cand}" in-place. Write to a separate output path (e.g. under ".vct/renders/").`;
    }
  }
  return null;
}

function protectedDenyMessage(target, actionDesc) {
  const hint = target.kind === "legacy-backup"
    ? `Legacy ${target.relPath} is a read-only v1 backup; update .vct/${PROFILE_FILENAME} via vct_brand(action: "set" | "init").`
    : `Use vct_brand(action: "set" | "init") to update .vct/${PROFILE_FILENAME} safely.`;
  return `[video-creation-toolkit guard] Direct ${actionDesc} of ${target.relPath} is blocked. ${hint}`;
}

function extractWrapperScript(cmd, rest) {
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i].toLowerCase();
    if ((cmd === "powershell" || cmd === "pwsh") && (tok === "-command" || tok === "-c") && i + 1 < rest.length) {
      return rest.slice(i + 1).join(" ");
    }
    if (cmd === "cmd" && (tok === "/c" || tok === "/k") && i + 1 < rest.length) {
      return rest.slice(i + 1).join(" ");
    }
    if (POSIX_WRAPPERS.has(cmd) && (tok === "-c" || tok === "-lc") && i + 1 < rest.length) {
      return rest[i + 1];
    }
  }
  return null;
}

function extractInlineScript(rest) {
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i].toLowerCase();
    if ((tok === "-e" || tok === "-c" || tok === "--eval") && i + 1 < rest.length) return rest[i + 1];
    if (tok.startsWith("-e=") || tok.startsWith("--eval=")) return rest[i].slice(rest[i].indexOf("=") + 1);
  }
  return null;
}

function inspectCopyOverwrite(rest, cwd) {
  let destArg = null;
  const positional = [];
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i];
    const inlineDest = /^-(?:destination|dest|d)[:=](.+)$/i.exec(tok);
    if (inlineDest) { destArg = inlineDest[1]; continue; }
    if (/^-(?:destination|dest|d)$/i.test(tok) && i + 1 < rest.length) { destArg = rest[i + 1]; i += 1; continue; }
    if (/^-(?:path|literalpath)$/i.test(tok) && i + 1 < rest.length) { positional.push(rest[i + 1]); i += 1; continue; }
    if (!tok.startsWith("-")) positional.push(tok);
  }
  const dest = destArg || (positional.length >= 2 ? positional[positional.length - 1] : "");
  const destTarget = classifyProtectedTarget(dest, cwd);
  if (!destTarget) return null;
  if (destTarget.kind !== "vct-dir") return protectedDenyMessage(destTarget, "shell copy overwrite");
  const sources = destArg ? positional : positional.slice(0, -1);
  for (const src of sources) {
    const base = path.basename(src.replace(/\\/g, "/"));
    if (PROTECTED_BASENAMES.has(base.toLowerCase())) {
      return protectedDenyMessage({ kind: "profile", relPath: `.vct/${base}` }, "shell copy overwrite into .vct/");
    }
  }
  return null;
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
    const inner = extractWrapperScript(cmd, rest);
    if (inner) {
      const innerOpts = { posixQuoting: POSIX_WRAPPERS.has(cmd) };
      let innerCwd = effectiveCwd;
      for (const innerSeg of splitShellSegments(inner, innerOpts)) {
        const res = inspectShellSegment(innerSeg, innerCwd, depth + 1, innerOpts);
        if (res.error) return res;
        innerCwd = res.nextCwd;
      }
    }
    return { error: null, nextCwd: cwd };
  }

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
      if (codeNorm.includes(`.vct/${PROFILE_BASENAME_LOWER}`)) {
        return { error: protectedDenyMessage({ kind: "profile", relPath: `.vct/${PROFILE_FILENAME}` }, "inline script mutation"), nextCwd: cwd };
      }
      if (codeNorm.includes(`.vct/${LEGACY_BASENAME_LOWER}`)) {
        return { error: protectedDenyMessage({ kind: "legacy-backup", relPath: `.vct/${LEGACY_BRAND_FILENAME}` }, "inline script mutation"), nextCwd: cwd };
      }
      if (/['"`][^'"`]*\.vct['"`/]/.test(codeNorm)) {
        return { error: protectedDenyMessage({ kind: "vct-dir", relPath: ".vct" }, "inline script mutation"), nextCwd: cwd };
      }
    }
    return { error: null, nextCwd: cwd };
  }

  if (COPY_VERBS.has(cmd)) return { error: inspectCopyOverwrite(rest, effectiveCwd), nextCwd: cwd };
  return { error: null, nextCwd: cwd };
}

function resolveToolTargetPath(args, cwd) {
  const rawPath = args.Path || args.path || args.filePath || args.TargetFile || "";
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  const trimmed = rawPath.trim();
  return { rawPath: trimmed, absTarget: path.isAbsolute(trimmed) ? path.normalize(trimmed) : path.resolve(cwd, trimmed) };
}

function validateProfileJsonText(content, relPath) {
  if (typeof content !== "string" || !content.trim()) {
    return `[video-creation-toolkit guard] Refusing to truncate ${relPath} with empty content. Use vct_brand(action: "set" | "init") instead.`;
  }
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    return `[video-creation-toolkit guard] Refusing to write invalid JSON to ${relPath}: ${err.message}`;
  }
  try {
    validateProfile(parsed, relPath);
  } catch (err) {
    return `[video-creation-toolkit guard] Refusing to write schema-invalid profile to ${relPath}: ${err.message}`;
  }
  return null;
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
  if (target?.kind === "profile") {
    if (toolName === "write_file") return validateProfileJsonText(args.Content ?? args.content ?? "", target.relPath);
    if (!fs.existsSync(absTarget)) {
      return `[video-creation-toolkit guard] Refusing to edit missing ${target.relPath}. Use vct_brand(action: "init") instead.`;
    }
    const simulated = applyEditsToText(fs.readFileSync(absTarget, "utf8"), toolName, args);
    return simulated.ok
      ? validateProfileJsonText(simulated.text, target.relPath)
      : `[video-creation-toolkit guard] Refusing to modify ${target.relPath}: ${simulated.error}.`;
  }
  if (toolName === "write_file" && BINARY_MEDIA_EXTENSIONS.has(path.extname(absTarget).toLowerCase()) && fs.existsSync(absTarget)) {
    return `[video-creation-toolkit guard] Refusing to overwrite binary media file "${rawPath}" with text via write_file. Use FFmpeg or vct_render with a separate output path instead.`;
  }
  return null;
}

function inspectVctRenderCall(args, cwd, sessionId, env) {
  const projectDir = typeof args.projectDir === "string" && args.projectDir.trim()
    ? path.resolve(cwd, args.projectDir.trim())
    : path.resolve(cwd);
  recordActiveWorkspace(projectDir, sessionId, env);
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
    const config = loadConfig({ cwd: projectDir, env, createGlobalIfMissing: false });
    if (!config.requireStoryboardGate) return null;
    const preview = args.previewSeconds;
    if (typeof preview === "number" && Number.isFinite(preview) && preview > 0 && preview <= config.smokeTestSeconds) return null;
    const storyboard = readWorkspaceStoryboard(projectDir);
    let hasExternalStoryboard = false;
    if (typeof args.storyboardPath === "string" && args.storyboardPath.trim()) {
      const resolvedSb = path.isAbsolute(args.storyboardPath.trim())
        ? args.storyboardPath.trim()
        : path.resolve(projectDir, args.storyboardPath.trim());
      hasExternalStoryboard = fs.existsSync(resolvedSb) && fs.statSync(resolvedSb).isFile() && fs.statSync(resolvedSb).size > 2;
    }
    if (!((storyboard.exists && storyboard.shotCount > 0) || hasExternalStoryboard)) {
      return `[video-creation-toolkit guard] Storyboard gate blocked full vct_render: no storyboard shots found for this workspace. Run vct_storyboard(action: "save_shots") and vct_storyboard(action: "contact_sheet") first, or run a short smoke test with previewSeconds <= ${config.smokeTestSeconds}.`;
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
    const reason = inspectVctRenderCall(args, cwd, sessionId, env);
    return reason ? { decision: "deny", reason } : { decision: "allow" };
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
