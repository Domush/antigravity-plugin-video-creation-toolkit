import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const WINDOWS_DRIVE_PREFIX_RE = /^[a-zA-Z]:/;
const ROOT_OR_UNC_PREFIX_RE = /^[/\\]/;

/**
 * Validate that a relative package/script segment cannot escape `node_modules`.
 */
function assertSafeRelativeSegment(value, label) {
  if (typeof value !== "string") {
    throw new TypeError(`resolveNodeScriptBinary requires a string ${label}`);
  }
  if (value.includes("\0")) {
    throw new TypeError(`resolveNodeScriptBinary rejected null byte in ${label}`);
  }
  const trimmed = value.trim();
  if (!trimmed) {
    throw new TypeError(`resolveNodeScriptBinary requires a non-empty ${label} string`);
  }
  if (path.isAbsolute(trimmed) || WINDOWS_DRIVE_PREFIX_RE.test(trimmed) || ROOT_OR_UNC_PREFIX_RE.test(trimmed)) {
    throw new TypeError(`resolveNodeScriptBinary rejected absolute or rooted ${label}: ${trimmed}`);
  }
  const segments = trimmed.split(/[/\\]+/).filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === "..")) {
    throw new TypeError(`resolveNodeScriptBinary rejected path traversal in ${label}: ${trimmed}`);
  }
  return trimmed;
}

/**
 * Normalize a filesystem path for containment checks (case-folded on Windows).
 */
function normalizeForContainment(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * Return true iff `candidate` is strictly nested inside `rootDir`.
 */
function isStrictlyInside(rootDir, candidate) {
  const rel = path.relative(normalizeForContainment(rootDir), normalizeForContainment(candidate));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

/**
 * Resolve a filesystem entry's canonical realpath using native resolution when available.
 */
function resolveRealPath(targetPath) {
  return fs.realpathSync.native ? fs.realpathSync.native(targetPath) : fs.realpathSync(targetPath);
}

/**
 * Validate and resolve `nodeModulesDir/<safePkg>/<safeRelBin>` with strict lexical
 * and canonical realpath containment inside `nodeModulesDir`.
 */
function resolveScriptInNodeModules(nodeModulesDir, safePkg, safeRelBin) {
  const resolvedRoot = path.resolve(nodeModulesDir);
  const candidate = path.resolve(resolvedRoot, safePkg, safeRelBin);
  if (!isStrictlyInside(resolvedRoot, candidate)) {
    throw new TypeError(`resolveNodeScriptBinary rejected path escaping node_modules: ${candidate}`);
  }
  if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
    const realNodeModules = resolveRealPath(resolvedRoot);
    const realCandidate = resolveRealPath(candidate);
    if (!isStrictlyInside(realNodeModules, realCandidate)) {
      throw new TypeError(`resolveNodeScriptBinary rejected symlink escaping node_modules: ${candidate}`);
    }
    return candidate;
  }
  return null;
}

/**
 * Collect candidate global `node_modules` directories from environment and OS defaults.
 */
function collectGlobalNodeModulesDirs() {
  const seen = new Set();
  const dirs = [];
  const add = (dir) => {
    if (typeof dir !== "string" || !dir.trim()) return;
    const resolved = path.resolve(dir.trim());
    const key = normalizeForContainment(resolved);
    if (!seen.has(key)) {
      seen.add(key);
      dirs.push(resolved);
    }
  };

  const prefix = process.env.npm_config_prefix;
  if (typeof prefix === "string" && prefix.trim()) {
    add(
      process.platform === "win32"
        ? path.join(prefix.trim(), "node_modules")
        : path.join(prefix.trim(), "lib", "node_modules")
    );
  }
  if (process.platform === "win32") {
    if (process.env.APPDATA) {
      add(path.join(process.env.APPDATA, "npm", "node_modules"));
    }
  } else {
    add("/opt/homebrew/lib/node_modules");
    add("/usr/local/lib/node_modules");
    add("/usr/lib/node_modules");
  }
  return dirs;
}

/**
 * Shell-free fallback probe for `npm root -g` via `process.execPath` and `npm-cli.js`.
 */
function probeNpmGlobalRoot() {
  const binDir = path.dirname(process.execPath);
  const cliCandidates = [
    path.join(binDir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.join(binDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js")
  ];
  const npmCli = cliCandidates.find((p) => fs.existsSync(p));
  if (!npmCli) return null;
  try {
    const out = execFileSync(process.execPath, [npmCli, "root", "-g"], {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"]
    });
    const trimmed = String(out || "").trim();
    return trimmed ? path.resolve(trimmed) : null;
  } catch {
    return null;
  }
}

/**
 * Resolve a package's JS entry script from local/ancestor `node_modules` (and optionally
 * global `node_modules` when `allowGlobal !== false`) so it can be run directly via
 * `process.execPath` on Windows (avoiding `npx.cmd EINVAL` and Node `DEP0190`).
 * Enforces strict lexical and realpath containment inside `node_modules`.
 */
export function resolveNodeScriptBinary(pkgName, relBin, { cwd = process.cwd(), allowGlobal = true } = {}) {
  const safePkg = assertSafeRelativeSegment(pkgName, "pkgName");
  const safeRelBin = assertSafeRelativeSegment(relBin, "relBin");

  for (let dir = path.resolve(cwd); ; ) {
    const found = resolveScriptInNodeModules(path.resolve(dir, "node_modules"), safePkg, safeRelBin);
    if (found) return found;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  if (allowGlobal === false) return null;

  const globalDirs = collectGlobalNodeModulesDirs();
  for (const globalDir of globalDirs) {
    const found = resolveScriptInNodeModules(globalDir, safePkg, safeRelBin);
    if (found) return found;
  }

  const probedRoot = probeNpmGlobalRoot();
  if (probedRoot) {
    const probedKey = normalizeForContainment(probedRoot);
    if (!globalDirs.some((d) => normalizeForContainment(d) === probedKey)) {
      const found = resolveScriptInNodeModules(probedRoot, safePkg, safeRelBin);
      if (found) return found;
    }
  }

  return null;
}

/** Resolve `hyperframes/bin/hyperframes.mjs` for direct execution via `process.execPath`. */
export function resolveHyperframesCli(opts = {}) {
  return resolveNodeScriptBinary("hyperframes", path.join("bin", "hyperframes.mjs"), opts);
}

/**
 * Execute a binary while streaming output, resetting the idle watchdog on every chunk,
 * and killing cleanly only on genuine stall or hard ceiling timeout.
 */
export function execBinaryWithProgress(
  cmd, args = [],
  { env = process.env, cwd = undefined, timeoutMs = 600_000, idleTimeoutMs = 300_000, onProgress = null, spawnFn = spawn } = {}
) {
  if (typeof cmd !== "string" || !cmd.trim()) return Promise.reject(new TypeError("execBinaryWithProgress requires a non-empty command string"));
  const hardMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 600_000;
  const idleMs = Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0 ? idleTimeoutMs : 300_000;
  const startedAt = Date.now(), MAX_BUF = 16 * 1024 * 1024;
  return new Promise((resolve, reject) => {
    let stdout = "", stderr = "", lastLine = "", settled = false, idleTimer = null, killTimer = null;
    const child = spawnFn(cmd, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true, ...(cwd ? { cwd } : {}), ...(env ? { env } : {}) });
    const clearTimers = () => { clearTimeout(ceilingTimer); clearTimeout(idleTimer); if (killTimer) { clearTimeout(killTimer); killTimer = null; } };
    const terminateChild = () => { try { child.kill("SIGTERM"); } catch { /* ignore */ } killTimer = setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* ignore */ } }, 1500); killTimer.unref?.(); };
    const failTimeout = (kind, limitMs) => {
      if (settled) return;
      settled = true; clearTimers(); terminateChild();
      const elapsedMs = Date.now() - startedAt;
      reject(Object.assign(new Error(`${cmd} timed out (${kind} after ${elapsedMs}ms, limit ${limitMs}ms). Last output: ${lastLine || "<none>"}`), { timeoutKind: kind, elapsedMs, lastOutputLine: lastLine, stdout, stderr }));
    };
    const resetIdle = () => { clearTimeout(idleTimer); idleTimer = setTimeout(() => failTimeout("stall", idleMs), idleMs); idleTimer.unref?.(); };
    const ceilingTimer = setTimeout(() => failTimeout("ceiling", hardMs), hardMs);
    ceilingTimer.unref?.(); resetIdle();
    const onChunk = (stream, chunk) => {
      if (settled) return;
      const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk || "");
      if (!text) return;
      if (stream === "stdout") stdout = (stdout + text).slice(-MAX_BUF); else stderr = (stderr + text).slice(-MAX_BUF);
      const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (lines.length > 0) lastLine = lines[lines.length - 1].slice(0, 400);
      resetIdle();
      if (typeof onProgress === "function") {
        try { onProgress({ stream, chunk: text, line: lastLine, elapsedMs: Date.now() - startedAt }); } catch (err) {
          if (!settled) { settled = true; clearTimers(); terminateChild(); reject(err); }
        }
      }
    };
    child.stdout?.on("data", (c) => onChunk("stdout", c));
    child.stderr?.on("data", (c) => onChunk("stderr", c));
    child.once("error", (err) => { if (!settled) { settled = true; clearTimers(); reject(new Error(`${cmd} failed to start: ${err.message}`, { cause: err })); } });
    child.once("close", (code, signal) => {
      if (settled) return;
      settled = true; clearTimers();
      if (code === 0) return resolve({ stdout, stderr, exitCode: 0, elapsedMs: Date.now() - startedAt });
      const msg = `${cmd} exited with ${code !== null ? `code ${code}` : `signal ${signal}`}: ${lastLine || stderr.trim().slice(0, 300) || "unknown error"}`;
      reject(Object.assign(new Error(msg), { exitCode: code, stdout, stderr, elapsedMs: Date.now() - startedAt, lastOutputLine: lastLine }));
    });
  });
}
