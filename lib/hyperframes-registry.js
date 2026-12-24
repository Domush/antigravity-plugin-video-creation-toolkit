import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { findExecutableInPath } from "./doctor-bins.js";
import { buildMediaChildEnv, execBinary } from "./media.js";
import { isPluginRootPath } from "./store-schema.js";

const VALID_REGISTRY_TYPES = new Set(["block", "component"]);
const DEFAULT_CATALOG_TIMEOUT_MS = 30000;
const DEFAULT_INSTALL_TIMEOUT_MS = 120000;

function isPlainObject(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Parse a JSON object or array from HyperFrames CLI stdout, tolerating leading or trailing non-JSON lines,
 * and fail fast if the JSON payload explicitly reports an error.
 */
export function parseRegistryJsonOutput(stdout, stderr = "", label = "hyperframes") {
  const rawOut = typeof stdout === "string" ? stdout.trim() : "";
  let parsedPayload = null;

  if (rawOut) {
    try {
      const direct = JSON.parse(rawOut);
      if (direct && typeof direct === "object") {
        parsedPayload = direct;
      }
    } catch {
      // Fall through to line-bounded extraction for leading/trailing non-JSON output
    }

    if (!parsedPayload) {
      const lines = rawOut.split(/\r?\n/);
      outer: for (let i = 0; i < lines.length; i += 1) {
        const startTrimmed = lines[i].trimStart();
        const openChar = startTrimmed[0];
        if (openChar !== "{" && openChar !== "[") {
          continue;
        }
        const closeChar = openChar === "{" ? "}" : "]";
        for (let j = lines.length - 1; j >= i; j -= 1) {
          if (!lines[j].trimEnd().endsWith(closeChar)) {
            continue;
          }
          const candidate = lines.slice(i, j + 1).join("\n").trim();
          try {
            const parsed = JSON.parse(candidate);
            if (parsed && typeof parsed === "object") {
              parsedPayload = parsed;
              break outer;
            }
          } catch {
            // Continue narrowing trailing boundary or advancing start line
          }
        }
      }
    }
  }

  if (!parsedPayload) {
    const errSnip = String(stderr || "").trim().slice(0, 500);
    const outSnip = rawOut.slice(0, 500);
    throw new Error(
      `${label} did not return valid JSON on stdout (stdout: ${JSON.stringify(outSnip)}, stderr: ${JSON.stringify(errSnip)})`
    );
  }

  if (!Array.isArray(parsedPayload)) {
    const errText =
      typeof parsedPayload.error === "string"
        ? parsedPayload.error.trim()
        : parsedPayload.error && typeof parsedPayload.error === "object" && typeof parsedPayload.error.message === "string"
          ? parsedPayload.error.message.trim()
          : "";
    if (parsedPayload.ok === false || errText.length > 0) {
      throw new Error(`${label} reported an error: ${errText || JSON.stringify(parsedPayload)}`);
    }
  }

  return parsedPayload;
}

/**
 * Resolve the HyperFrames CLI invocation portably without hardcoded machine-specific paths.
 * Precedence: env.HYPERFRAMES_CLI -> <cwd>/node_modules/.bin/hyperframes -> PATH -> user skills launcher -> npx --no-install.
 */
export function resolveHyperframesCli({
  cwd = process.cwd(),
  env = process.env,
  fileExists = fs.existsSync,
  pathFinder = findExecutableInPath,
  platform = process.platform,
  homeDir = os.homedir()
} = {}) {
  const activeEnv = env && typeof env === "object" ? env : {};
  const isFileTarget = (candidate) => {
    if (!candidate || typeof candidate !== "string" || !fileExists(candidate)) {
      return false;
    }
    if (fileExists === fs.existsSync) {
      try {
        return fs.statSync(candidate).isFile();
      } catch {
        return false;
      }
    }
    return true;
  };

  if (Object.hasOwn(activeEnv, "HYPERFRAMES_CLI") && activeEnv.HYPERFRAMES_CLI !== undefined && activeEnv.HYPERFRAMES_CLI !== null) {
    if (typeof activeEnv.HYPERFRAMES_CLI !== "string" || !activeEnv.HYPERFRAMES_CLI.trim()) {
      throw new TypeError("HYPERFRAMES_CLI must be a non-empty binary or script path when set");
    }
    const rawOverride = activeEnv.HYPERFRAMES_CLI.trim();
    const hasPathSep = rawOverride.includes("/") || rawOverride.includes("\\") || path.isAbsolute(rawOverride);
    const resolvedOverride = path.isAbsolute(rawOverride)
      ? path.resolve(rawOverride)
      : path.resolve(cwd || process.cwd(), rawOverride);

    let resolvedTarget = null;
    if (isFileTarget(resolvedOverride)) {
      resolvedTarget = resolvedOverride;
    } else if (isFileTarget(rawOverride)) {
      resolvedTarget = rawOverride;
    } else if (!hasPathSep) {
      const overrideCandidates =
        platform === "win32" && !path.extname(rawOverride)
          ? [`${rawOverride}.cmd`, `${rawOverride}.bat`, `${rawOverride}.exe`, rawOverride]
          : [rawOverride];
      resolvedTarget = pathFinder(overrideCandidates, activeEnv);
    }

    if (!resolvedTarget) {
      throw new Error(`Configured HYPERFRAMES_CLI does not exist or is not executable: ${rawOverride}`);
    }

    if (/\.(mjs|js|cjs)$/i.test(resolvedTarget)) {
      return { command: process.execPath, prefixArgs: [resolvedTarget], source: "env" };
    }
    return { command: resolvedTarget, prefixArgs: [], source: "env" };
  }

  if (typeof cwd === "string" && cwd.trim()) {
    const localBin = path.join(
      path.resolve(cwd.trim()),
      "node_modules",
      ".bin",
      platform === "win32" ? "hyperframes.cmd" : "hyperframes"
    );
    if (isFileTarget(localBin)) {
      return { command: localBin, prefixArgs: [], source: "workspace" };
    }
  }

  const pathCandidates = platform === "win32" ? ["hyperframes.cmd", "hyperframes.exe", "hyperframes"] : ["hyperframes"];
  const pathBin = pathFinder(pathCandidates, activeEnv);
  if (pathBin) {
    return { command: pathBin, prefixArgs: [], source: "path" };
  }

  if (typeof homeDir === "string" && homeDir.trim()) {
    const skillsLauncher = path.join(
      homeDir.trim(),
      ".gemini",
      "config",
      "skills",
      "hyperframes",
      "scripts",
      "plugin-cli.mjs"
    );
    if (isFileTarget(skillsLauncher)) {
      return { command: process.execPath, prefixArgs: [skillsLauncher], source: "skills" };
    }
  }

  const npxNames = platform === "win32" ? ["npx.cmd", "npx"] : ["npx"];
  const npxBin = pathFinder(npxNames, activeEnv);
  if (npxBin) {
    return { command: npxBin, prefixArgs: ["--no-install", "hyperframes"], source: "npx" };
  }

  throw new Error('HyperFrames CLI not found. Install it with "npm install --save-dev hyperframes" or set HYPERFRAMES_CLI.');
}

async function runHyperframesCommand({ cli, args, cwd, env, timeoutMs, execRunner }) {
  const childEnv = buildMediaChildEnv({}, env || process.env);
  const fullArgs = [...cli.prefixArgs, ...args];
  try {
    return await execRunner(cli.command, fullArgs, { cwd, env: childEnv, timeoutMs });
  } catch (err) {
    const detail = [err?.message, err?.stderr, err?.stdout].filter(Boolean).join(" ").trim();
    if (
      cli.source === "npx" &&
      /(could not determine executable|not found|enoent|404|err_npm|is not recognized)/i.test(detail)
    ) {
      throw new Error(
        `HyperFrames CLI is unavailable via npx (${detail}). Install it with "npm install --save-dev hyperframes" or set HYPERFRAMES_CLI.`
      );
    }
    throw new Error(`HyperFrames CLI (${args[0]}) failed: ${detail || "unknown error"}`);
  }
}

function validateRegistryNames(names) {
  const rawList = typeof names === "string" ? [names] : names;
  if (!Array.isArray(rawList) || rawList.length === 0) {
    throw new TypeError("names must be a non-empty string or non-empty array of registry item names");
  }
  const cleanNames = [];
  const seen = new Set();
  for (const item of rawList) {
    if (typeof item !== "string" || !item.trim()) {
      throw new TypeError("Every entry in names must be a non-empty string");
    }
    const trimmed = item.trim();
    if (trimmed.startsWith("-")) {
      throw new TypeError(`Invalid registry name "${trimmed}": names cannot start with "-"`);
    }
    if (/[\s\0\\/]/.test(trimmed) || trimmed.includes("..")) {
      throw new TypeError(`Invalid registry name "${trimmed}": whitespace, null bytes, and path separators are forbidden`);
    }
    if (!seen.has(trimmed)) {
      seen.add(trimmed);
      cleanNames.push(trimmed);
    }
  }
  return cleanNames;
}

function serializeRegistryVars(vars) {
  if (vars === undefined || vars === null) {
    return null;
  }
  let obj = vars;
  if (typeof vars === "string") {
    const trimmed = vars.trim();
    if (!trimmed) {
      throw new TypeError("vars JSON string cannot be empty");
    }
    try {
      obj = JSON.parse(trimmed);
    } catch (err) {
      throw new TypeError(`vars must be valid JSON representing an object: ${err.message}`);
    }
  }
  if (!isPlainObject(obj)) {
    throw new TypeError("vars must be a plain JSON object");
  }
  return JSON.stringify(obj);
}

/**
 * Search HyperFrames' 400+ block and component registry via `hyperframes catalog --json`.
 */
export async function searchHyperframesRegistry({
  cwd = process.cwd(),
  query = null,
  type = null,
  tag = null,
  onDevice = false,
  limit = 25,
  env = process.env,
  fileExists = fs.existsSync,
  pathFinder = findExecutableInPath,
  execRunner = null,
  binaryRunner = null
} = {}) {
  if (cwd !== undefined && cwd !== null && (typeof cwd !== "string" || !cwd.trim())) {
    throw new TypeError("cwd must be a non-empty directory path string when provided");
  }
  const resolvedCwd = path.resolve(cwd || process.cwd());

  let cleanType = null;
  if (type !== undefined && type !== null && type !== "") {
    if (typeof type !== "string") {
      throw new TypeError('type must be "block" or "component"');
    }
    cleanType = type.trim().toLowerCase();
    if (!VALID_REGISTRY_TYPES.has(cleanType)) {
      throw new TypeError(`Invalid registry type "${type}". Expected "block" or "component".`);
    }
  }

  let cleanTag = null;
  if (tag !== undefined && tag !== null) {
    if (typeof tag !== "string" || !tag.trim()) {
      throw new TypeError("tag must be a non-empty string when provided");
    }
    cleanTag = tag.trim();
    if (cleanTag.startsWith("-")) {
      throw new TypeError(`Invalid registry tag "${cleanTag}": tags cannot start with "-"`);
    }
    if (/[\s\r\n\0\\/]/.test(cleanTag) || cleanTag.includes("..")) {
      throw new TypeError(`Invalid registry tag "${cleanTag}": whitespace, control characters, and path separators are forbidden`);
    }
  }

  let cleanQuery = null;
  if (query !== undefined && query !== null) {
    if (typeof query !== "string") {
      throw new TypeError("query must be a string when provided");
    }
    if (/[\r\n\0]/.test(query)) {
      throw new TypeError("query cannot contain newline or null control characters");
    }
    const trimmed = query.trim();
    if (trimmed.length > 0) {
      cleanQuery = trimmed;
    }
  }

  if (typeof onDevice !== "boolean") {
    throw new TypeError("onDevice must be a boolean");
  }

  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new TypeError("limit must be an integer between 1 and 200");
  }

  const cli = resolveHyperframesCli({ cwd: resolvedCwd, env, fileExists, pathFinder });
  const args = ["catalog", "--json"];
  if (cleanType) args.push(`--type=${cleanType}`);
  if (cleanTag) args.push(`--tag=${cleanTag}`);
  if (cleanQuery) args.push(`--query=${cleanQuery}`);
  if (onDevice) args.push("--on-device", "--yes");

  const runner = execRunner || binaryRunner || execBinary;
  const timeoutMs = onDevice ? DEFAULT_INSTALL_TIMEOUT_MS : DEFAULT_CATALOG_TIMEOUT_MS;
  const { stdout, stderr } = await runHyperframesCommand({
    cli,
    args,
    cwd: resolvedCwd,
    env,
    timeoutMs,
    execRunner: runner
  });

  const parsed = parseRegistryJsonOutput(stdout, stderr, "hyperframes catalog");
  const rawItems = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed.results)
      ? parsed.results
      : Array.isArray(parsed.items)
        ? parsed.items
        : [];
  const items = rawItems.slice(0, limit);
  const totalMatches =
    typeof parsed.shown === "number"
      ? parsed.shown
      : typeof parsed.totalMatches === "number"
        ? parsed.totalMatches
        : rawItems.length;

  return {
    ok: true,
    tier: typeof parsed.tier === "string" ? parsed.tier : onDevice ? "on-device" : "words",
    totalMatches,
    returned: items.length,
    items,
    reportGap: typeof parsed.report_gap === "string" ? parsed.report_gap : typeof parsed.reportGap === "string" ? parsed.reportGap : null,
    meta: {
      cliSource: cli.source,
      query: parsed.query ?? cleanQuery,
      type: cleanType,
      tag: cleanTag,
      tierDetail: parsed.tier_detail ?? null,
      catalogTotal: typeof parsed.total === "number" ? parsed.total : null,
      dropped: typeof parsed.dropped === "number" ? parsed.dropped : 0,
      unindexed: typeof parsed.unindexed === "number" ? parsed.unindexed : 0,
      warnings: Array.isArray(parsed.warnings) ? parsed.warnings : []
    }
  };
}

/**
 * Install one or more HyperFrames registry blocks, components, or tags into a project workspace.
 */
export async function installHyperframesRegistryItem({
  cwd,
  names,
  vars = null,
  force = false,
  env = process.env,
  fileExists = fs.existsSync,
  pathFinder = findExecutableInPath,
  execRunner = null,
  binaryRunner = null
} = {}) {
  if (typeof cwd !== "string" || !cwd.trim()) {
    throw new TypeError("cwd must be a non-empty project directory path");
  }
  const resolvedCwd = path.resolve(cwd.trim());
  if (isPluginRootPath(resolvedCwd)) {
    throw new Error(`Refusing to install HyperFrames registry items into the VCT plugin directory (${resolvedCwd})`);
  }
  if (!fs.existsSync(resolvedCwd) || !fs.statSync(resolvedCwd).isDirectory()) {
    throw new Error(`Target workspace directory does not exist or is not a directory: ${resolvedCwd}`);
  }

  const cleanNames = validateRegistryNames(names);
  const varsJson = serializeRegistryVars(vars);
  if (typeof force !== "boolean") {
    throw new TypeError("force must be a boolean");
  }

  const cli = resolveHyperframesCli({ cwd: resolvedCwd, env, fileExists, pathFinder });
  const args = ["add", ...cleanNames, `--dir=${resolvedCwd}`, "--no-clipboard", "--json"];
  if (force) args.push("--force");
  if (varsJson !== null) args.push(`--vars=${varsJson}`);

  const runner = execRunner || binaryRunner || execBinary;
  const { stdout, stderr } = await runHyperframesCommand({
    cli,
    args,
    cwd: resolvedCwd,
    env,
    timeoutMs: DEFAULT_INSTALL_TIMEOUT_MS,
    execRunner: runner
  });

  const parsed = parseRegistryJsonOutput(stdout, stderr, "hyperframes add");
  const files = Array.isArray(parsed.files)
    ? parsed.files
    : Array.isArray(parsed.writtenFiles)
      ? parsed.writtenFiles
      : Array.isArray(parsed.written)
        ? parsed.written
        : [];
  const snippet = parsed.snippet ?? parsed.includeSnippet ?? null;
  const dependencies = Array.isArray(parsed.dependencies) ? parsed.dependencies : [];

  return {
    ok: true,
    names: cleanNames,
    projectDir: resolvedCwd,
    files,
    snippet,
    dependencies,
    result: parsed
  };
}
