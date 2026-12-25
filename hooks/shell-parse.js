import path from "node:path";

const ENV_VALUE_SHORT = new Set(["-u", "-C", "-S", "-a"]);
const ENV_VALUE_LONG = new Set(["--unset", "--chdir", "--split-string", "--argv0"]);
const ENV_BOOL_FLAGS = new Set(["-", "-i", "-0", "--ignore-environment", "--null", "--debug", "--list-signal-handling"]);
const POSIX_WRAPPER_RE = /(?:^|[\s;|&])(?:bash|sh|zsh)(?:\.exe)?\s+(?:-[a-z]*c\s+)$/i;

function isQuoteClosing(text, idx, quote, posixThisQuote) {
  const ch = text[idx];
  if (quote === "'") {
    if (ch !== "'") return { closed: false, skipNext: false };
    if (!posixThisQuote && text[idx + 1] === "'") return { closed: false, skipNext: true };
    return { closed: true, skipNext: false };
  }
  if (ch !== '"') return { closed: false, skipNext: false };
  if (!posixThisQuote) {
    return { closed: true, skipNext: false };
  }
  let backslashes = 0;
  for (let j = idx - 1; j >= 0 && text[j] === "\\"; j -= 1) {
    backslashes += 1;
  }
  return { closed: backslashes % 2 === 0, skipNext: false };
}

/**
 * Split a shell command line into sequential segments across `;`, newlines, `&&`, `||`, `|`,
 * and unquoted single `&` command separators (while preserving redirections like `2>&1` and
 * leading PowerShell call operator `&`). Uses backtick/literal-backslash quoting unless inside
 * a POSIX shell wrapper (`bash -c`, `sh -c`, `zsh -c`) or `posixQuoting: true`.
 */
export function splitShellSegments(commandLine, { posixQuoting = false } = {}) {
  const segments = [];
  let current = "";
  let quote = null;
  let posixThisQuote = posixQuoting;

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i];
    if (quote) {
      if (quote === '"' && !posixThisQuote && ch === "`" && i + 1 < commandLine.length) {
        current += ch + commandLine[i + 1];
        i += 1;
        continue;
      }
      if (quote === '"' && posixThisQuote && ch === "\\" && i + 1 < commandLine.length) {
        current += ch + commandLine[i + 1];
        i += 1;
        continue;
      }
      const res = isQuoteClosing(commandLine, i, quote, posixThisQuote);
      current += ch;
      if (res.skipNext) {
        current += commandLine[i + 1];
        i += 1;
        continue;
      }
      if (res.closed) {
        quote = null;
        posixThisQuote = posixQuoting;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      quote = ch;
      posixThisQuote = posixQuoting || (ch === '"' && POSIX_WRAPPER_RE.test(current));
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
    if (ch === "&") {
      const prev = i > 0 ? commandLine[i - 1] : "";
      const isRedirectAmp = prev === ">" || prev === "<";
      const isCallOperator = current.trim().length === 0;
      if (!isRedirectAmp && !isCallOperator) {
        segments.push(current.trim());
        current = "";
        continue;
      }
    }
    current += ch;
  }

  if (current.trim()) segments.push(current.trim());
  return segments;
}

/**
 * Tokenize a single shell segment while preserving quoted arguments (including spaces)
 * and separating unquoted redirection operators.
 */
export function tokenizeArgs(segment, { posixQuoting = false } = {}) {
  const tokens = [];
  let current = "";
  let quote = null;
  let posixThisQuote = posixQuoting;
  let inToken = false;

  const flush = () => {
    if (inToken) {
      tokens.push({ value: current, isRedir: false });
      current = "";
      inToken = false;
    }
  };

  for (let i = 0; i < segment.length; i += 1) {
    const ch = segment[i];
    if (quote) {
      if (quote === '"' && !posixThisQuote && ch === "`" && i + 1 < segment.length) {
        current += segment[i + 1];
        i += 1;
        continue;
      }
      if (quote === '"' && posixThisQuote && ch === "\\" && i + 1 < segment.length) {
        current += segment[i + 1];
        i += 1;
        continue;
      }
      const res = isQuoteClosing(segment, i, quote, posixThisQuote);
      if (res.skipNext) {
        current += "'";
        i += 1;
        continue;
      }
      if (res.closed) {
        quote = null;
        posixThisQuote = posixQuoting;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      const prefix = segment.slice(0, i);
      posixThisQuote = posixQuoting || (ch === '"' && POSIX_WRAPPER_RE.test(prefix));
      inToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      flush();
      continue;
    }
    const redirMatch = /^(?:[012&]?(?:>>|>|<)(?:&[012-])?)/.exec(segment.slice(i));
    if (redirMatch) {
      const op = redirMatch[0];
      if (!/^[012&]/.test(op) || current === "") {
        flush();
        tokens.push({ value: op, isRedir: true });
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

/**
 * Separate normal command arguments from write/append redirection target paths.
 */
export function partitionRedirections(tokens) {
  const args = [];
  const writeTargets = [];
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i];
    if (tok.isRedir) {
      if (!/^[012&]?(?:>>|>|<)&[012-]$/.test(tok.value) && i + 1 < tokens.length) {
        if (tok.value.includes(">")) writeTargets.push(tokens[i + 1].value);
        i += 1;
      }
      continue;
    }
    args.push(tok.value);
  }
  return { args, writeTargets };
}

/**
 * Normalize a command executable token to its lowercase base name without Windows script/binary extensions.
 */
export function normalizeCmdName(token) {
  if (!token) return "";
  return path.basename(token.replace(/\\/g, "/")).toLowerCase().replace(/\.(?:exe|cmd|bat|ps1)$/, "");
}

function consumeEnvPrefix(args, startIdx) {
  let idx = startIdx;
  let envChdir = null;
  while (idx < args.length) {
    const tok = args[idx];
    if (tok === "--") {
      idx += 1;
      break;
    }
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok)) {
      idx += 1;
      continue;
    }
    if (ENV_BOOL_FLAGS.has(tok) || tok.startsWith("--default-signal")) {
      idx += 1;
      continue;
    }
    if (ENV_VALUE_SHORT.has(tok)) {
      if (tok === "-C" && idx + 1 < args.length) envChdir = args[idx + 1];
      idx += idx + 1 < args.length ? 2 : 1;
      continue;
    }
    if (tok.startsWith("-u") || tok.startsWith("-C") || tok.startsWith("-S") || tok.startsWith("-a")) {
      if (tok.startsWith("-C") && tok.length > 2) envChdir = tok.slice(2);
      idx += 1;
      continue;
    }
    const eqIdx = tok.indexOf("=");
    if (eqIdx > 0 && ENV_VALUE_LONG.has(tok.slice(0, eqIdx))) {
      if (tok.slice(0, eqIdx) === "--chdir") envChdir = tok.slice(eqIdx + 1);
      idx += 1;
      continue;
    }
    if (ENV_VALUE_LONG.has(tok)) {
      if (tok === "--chdir" && idx + 1 < args.length) envChdir = args[idx + 1];
      idx += idx + 1 < args.length ? 2 : 1;
      continue;
    }
    break;
  }
  return { nextIdx: idx, envChdir };
}

/**
 * Extract the effective leading command verb, remaining arguments, and optional `env -C` directory override.
 */
export function extractLeadingCommand(args) {
  let idx = 0;
  let envChdir = null;
  while (idx < args.length) {
    const tok = args[idx];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tok) || tok === "&") {
      idx += 1;
      continue;
    }
    const cmd = normalizeCmdName(tok);
    if (cmd === "env") {
      const envRes = consumeEnvPrefix(args, idx + 1);
      idx = envRes.nextIdx;
      if (envRes.envChdir) envChdir = envRes.envChdir;
      continue;
    }
    return { cmd, rest: args.slice(idx + 1), envChdir };
  }
  return { cmd: "", rest: [], envChdir };
}

/**
 * Resolve the target directory for `cd` / `chdir` / `Set-Location` / `pushd`, skipping `/d` and parameter flags.
 */
export function resolveCdTarget(rest) {
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i];
    if (/^\/d$/i.test(tok)) continue;
    const inlinePath = /^-(?:path|literalpath)[:=](.+)$/i.exec(tok);
    if (inlinePath) return inlinePath[1];
    if (/^-(?:path|literalpath)$/i.test(tok) && i + 1 < rest.length) return rest[i + 1];
    if (tok.startsWith("-")) continue;
    return tok;
  }
  return null;
}

const POSIX_WRAPPER_NAMES = new Set(["bash", "sh", "zsh"]);
const INLINE_SCRIPT_FLAGS = new Set(["-e", "-c", "-p", "-pe", "-ep", "--eval", "--print"]);

/**
 * Return true for PowerShell `-EncodedCommand` and its unique prefix abbreviations (`-e`, `-enc`, etc., plus `-ec`).
 */
export function isPowerShellEncodedFlag(lowerTok) {
  return lowerTok === "-ec" || (lowerTok.startsWith("-e") && "-encodedcommand".startsWith(lowerTok));
}

/**
 * Extract an inline command string (or base64-decoded PowerShell `-EncodedCommand` payload) from a shell wrapper.
 */
export function extractWrapperScript(cmd, rest) {
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i].toLowerCase();
    if ((cmd === "powershell" || cmd === "pwsh") && isPowerShellEncodedFlag(tok)) {
      const rawEncoded = i + 1 < rest.length ? rest[i + 1] : "";
      let decoded = null;
      if (rawEncoded && /^[A-Za-z0-9+/=\s]+$/.test(rawEncoded)) {
        try {
          decoded = Buffer.from(rawEncoded.replace(/\s+/g, ""), "base64").toString("utf16le");
        } catch {
          decoded = null;
        }
      }
      return { encoded: true, script: decoded };
    }
    if ((cmd === "powershell" || cmd === "pwsh") && (tok === "-command" || tok === "-c") && i + 1 < rest.length) {
      return { encoded: false, script: rest.slice(i + 1).join(" ") };
    }
    if (cmd === "cmd" && (tok === "/c" || tok === "/k") && i + 1 < rest.length) {
      return { encoded: false, script: rest.slice(i + 1).join(" ") };
    }
    if (POSIX_WRAPPER_NAMES.has(cmd) && (tok === "-c" || tok === "-lc") && i + 1 < rest.length) {
      return { encoded: false, script: rest[i + 1] };
    }
  }
  return null;
}

/**
 * Extract an inline script argument from runtime eval/print flags (`-e`, `-c`, `-p`, `-pe`, `-ep`, `--eval`, `--print`).
 */
export function extractInlineScript(rest) {
  for (let i = 0; i < rest.length; i += 1) {
    const tok = rest[i].toLowerCase();
    if (INLINE_SCRIPT_FLAGS.has(tok)) {
      if (i + 1 >= rest.length) return null;
      if (INLINE_SCRIPT_FLAGS.has(rest[i + 1].toLowerCase())) continue;
      return rest[i + 1];
    }
    const eqIdx = tok.indexOf("=");
    if (eqIdx > 0 && INLINE_SCRIPT_FLAGS.has(tok.slice(0, eqIdx))) {
      return rest[i].slice(eqIdx + 1);
    }
  }
  return null;
}
