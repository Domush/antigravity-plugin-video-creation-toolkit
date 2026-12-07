import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { MediaSecurityError, resolveSafeMediaFile } from "./studio-media.js";
import { resolveSafePreviewHtmlFile } from "./studio-review.js";

const VALID_OPEN_KINDS = new Set(["media", "preview"]);
const OPEN_TIMEOUT_MS = 15000;

/**
 * Build an authenticated local preview URL when a Studio server port is bound.
 */
export function buildLocalPreviewUrl({ port, workspaceRoot, relativePath, uiToken = null }) {
  const numPort = Number(port);
  if (!Number.isInteger(numPort) || numPort <= 0) {
    return null;
  }
  const params = new URLSearchParams({
    workspace: workspaceRoot,
    path: relativePath
  });
  if (typeof uiToken === "string" && uiToken.trim()) {
    params.set("token", uiToken.trim());
  }
  return `http://127.0.0.1:${numPort}/api/preview?${params.toString()}`;
}

/**
 * Resolve and validate an open request target strictly inside `<workspaceRoot>`.
 */
export function resolveOpenRequest({
  workspaceRoot,
  path: requestedPath,
  kind = "media",
  serverPort = null,
  uiToken = null
}) {
  if (!workspaceRoot) {
    throw new MediaSecurityError("No active project workspace is open", 400);
  }
  const normalizedKind =
    kind === undefined || kind === null || String(kind).trim() === ""
      ? "media"
      : String(kind).trim().toLowerCase();

  if (!VALID_OPEN_KINDS.has(normalizedKind)) {
    throw new MediaSecurityError("Invalid open kind; expected 'media' or 'preview'", 400);
  }

  if (normalizedKind === "preview") {
    const safe = resolveSafePreviewHtmlFile(workspaceRoot, requestedPath);
    const localUrl = buildLocalPreviewUrl({
      port: serverPort,
      workspaceRoot,
      relativePath: safe.relativePath,
      uiToken
    });
    return {
      kind: "preview",
      target: localUrl || safe.filePath,
      isUrl: Boolean(localUrl),
      filePath: safe.filePath,
      relativePath: `.vct/previews/${safe.relativePath}`
    };
  }

  const safe = resolveSafeMediaFile(workspaceRoot, requestedPath);
  return {
    kind: "media",
    target: safe.filePath,
    isUrl: false,
    filePath: safe.filePath,
    relativePath: safe.inVctDir ? `.vct/${safe.relativePath}` : safe.relativePath
  };
}

function getWindowsPowerShellExecutable(env) {
  const systemRoot = env.SystemRoot || env.WINDIR || "C:\\Windows";
  const fullPath = path.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return fs.existsSync(fullPath) ? fullPath : "powershell.exe";
}

/**
 * Launch a validated file path or local preview URL in the OS default application without shell interpolation.
 */
export function launchSystemTarget(target, { platform = process.platform, env = process.env } = {}) {
  if (typeof target !== "string" || !target.trim()) {
    throw new MediaSecurityError("Missing target to open", 400);
  }
  const cleanTarget = target.trim();

  let command;
  let args;
  let execEnv = env;

  if (platform === "win32") {
    command = getWindowsPowerShellExecutable(env);
    args = [
      "-NoProfile",
      "-NonInteractive",
      "-WindowStyle",
      "Hidden",
      "-Command",
      "Start-Process -FilePath $env:VCT_OPEN_TARGET"
    ];
    execEnv = { ...env, VCT_OPEN_TARGET: cleanTarget };
  } else if (platform === "darwin") {
    command = "open";
    args = [cleanTarget];
  } else if (platform === "linux") {
    command = "xdg-open";
    args = [cleanTarget];
  } else {
    throw new Error(`Unsupported platform for opening target: ${platform}`);
  }

  return new Promise((resolve, reject) => {
    execFile(
      command,
      args,
      { env: execEnv, shell: false, windowsHide: true, timeout: OPEN_TIMEOUT_MS },
      (err, _stdout, stderr) => {
        if (err) {
          const detail = stderr && String(stderr).trim() ? `: ${String(stderr).trim()}` : "";
          reject(new Error(`Failed to open target (${err.message})${detail}`));
          return;
        }
        resolve({ launched: true, target: cleanTarget });
      }
    );
  });
}
