/**
 * Strict per-line GPU and hardware-encoder failure classifier for safe CPU fallback retries.
 * Parses @hf-diagnostic and [Render] Failure summary JSON payloads using balanced-delimiter
 * scanning, strips informational GPU startup banners, and requires error semantics on the
 * same line as hardware keywords.
 */

export const NON_GPU_DIAGNOSTIC_CODES = Object.freeze(
  new Set([
    "ASSET_MEDIA_TYPE_MISMATCH",
    "NOT_MEDIA_PAYLOAD",
    "EMPTY_COMPOSITION",
    "MISSING_COMPOSITION",
    "INVALID_COMPOSITION",
    "LINT_ERROR",
    "TEXT_ART_MEDIA"
  ])
);

const NON_GPU_PHASE_RE = /^(?:compil|lint|validat|asset)/i;
const GPU_BANNER_LINE_RE = /^[ \t]*(?:\[Render\][ \t]+)?GPU:[ \t]+encoder[ \t]+GPU\b.*$/gim;
const ERROR_SEMANTICS_RE =
  /\b(?:fail\w*|errors?|cannot|could\s+not|unable|unavailable|not\s+available|unsupported|not\s+supported|does(?:\s+not|n't)\s+support|no\s+capable\s+devices?\s+found|unknown\s+encoder|minimum\s+required\s+(?:[\w-]+\s+){0,4}driver|crash\w*|lost|removed|denied|refused|disabled|invalid|not\s+found|timeout|timed\s+out|hang\w*|hung|abort\w*|kill\w*|exited|terminated?|oom|out\s+of\s+memory|bad\s+context)\b/i;
const BENIGN_BANNER_PHRASE_RE =
  /\b(?:(?:software|cpu|hw|hardware)\s+)?fallback\s+disabled\b|\bdisabled\s+(?:(?:software|cpu|hw|hardware)\s+)?fallback\b|\b(?:no|zero|0)\s+errors?\b|\berrors?\s*[:=]\s*0+(?!\.\d)\b/gi;

const SELF_DESCRIBING_GPU_ERROR_PATTERNS = [
  /\b(?:DXGI_ERROR_[A-Z0-9_]+|CUDA_ERROR_[A-Z0-9_]+|VK_ERROR_[A-Z0-9_]+|EGL_(?:BAD_[A-Z0-9_]+|NOT_[A-Z0-9_]+|CONTEXT_LOST)|GL_OUT_OF_MEMORY|CL_(?:OUT_OF_(?:HOST|DEVICE)_MEMORY|INVALID_[A-Z0-9_]+)|NV_ENC_ERR_[A-Z0-9_]+)\b/i,
  /\b(?:cannot|could\s+not|unable\s+to|fail\w*\s+to)\s+(?:open|init\w*)\s+(?:codec|encoder)\b/i,
  /\berror\s+(?:while\s+opening|initializing)\s+(?:codec|encoder)\b/i,
  /\bencoder\s+(?:not\s+found|error|fail\w*)\b/i,
  /\bdevice\s+(?:lost|removed|unavailable)\b/i,
  /(?<![\w/\\-])gpu(?::\s+|\s+)(?:is\s+)?(?:unavailable|unsupported|disabled|errors?|fail\w*|crash\w*|hang\w*|hung|timeout|timed\s+out|oom)\b(?!\.[a-z][a-z0-9]{0,11}\b)/i,
  /\bwebgl2?\s+(?:is\s+)?(?:unavailable|not\s+available|unsupported|not\s+supported|disabled|error|fail\w*|context\s+(?:lost|error|fail\w*))\b/i,
  /(?<![\w/\\-])(?:gpu|webgl2?|opengl|vulkan|d3d\d*|direct3d\d*|egl|cuda)\b[^.\r\n]{0,80}\bcontext\s+lost\b/i,
  /(?<![\w/\\-])ANGLE\b[^.\r\n]{0,80}\b[Cc][Oo][Nn][Tt][Ee][Xx][Tt]\s+[Ll][Oo][Ss][Tt]\b/
];

const HW_CODEC_TOKEN = "(?:(?:h264|hevc|av1|vp9)_)?(?:nvenc|amf|qsv|vaapi|videotoolbox|dxva2?)";
const ERROR_LINE_HARDWARE_PATTERNS = [
  new RegExp(`(?<![\\w/\\\\-])${HW_CODEC_TOKEN}(?:\\/${HW_CODEC_TOKEN})*(?![\\w/\\\\-])(?!\\.[a-z][a-z0-9]{0,11}\\b)`, "i"),
  /(?:^|[\s/\\:"'(])libcuda(?:\.so(?:\.\d+)*|\.dll|\.dylib)(?![\w./\\-])/i,
  /(?<![\w/\\-])(?:cuda|opencl|webgpu|webgl2?|vulkan|d3d11|d3d12|dxgi|swiftshader)(?![\w/\\-])(?!\.(?!dll\b|so\b|dylib\b)[a-z][a-z0-9]{0,11}\b)/i,
  /(?<![\w/\\-])ANGLE(?:\s*[:(]|\s*\/(?:D3D\d*|Direct3D\d*|OpenGL|Vulkan|Metal|SwiftShader|GLES\d*|backend|renderer)\b(?!\.[a-z][a-z0-9]{0,11}\b)|\s+(?:D3D\d*|Direct3D\d*|OpenGL|Vulkan|Metal|SwiftShader|GLES\d*|context|backend|renderer|display|driver|init\w*|error|fail\w*)\b(?!\.[a-z][a-z0-9]{0,11}\b))|\b(?:open|init\w*|create)\s+ANGLE(?![\w/\\-])(?!\.[a-z][a-z0-9]{0,11}\b)/,
  /(?<![\w/\\-])gpu(?::\s+|[-_\s]+)(?:process|memory|init\w*|driver\w*|context|device|render\w*|encoder)\b(?!\.[a-z][a-z0-9]{0,11}\b)/i,
  /\b(?:hwaccel|hardware[-_\s]+(?:encod\w*|accel\w*))\b/i,
  /\b(?:opengl|egl)\s+(?:context|display|init\w*)\b/i,
  /\bencoder\s+init\w*\b/i
];

function buildBalancedCloseMap(text, openCh, closeCh, startFrom) {
  const closeMap = new Map();
  const stack = [];
  let inString = false;
  let escaped = false;
  for (let i = startFrom; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (ch === "\r" || ch === "\n") {
        inString = false;
        escaped = false;
        stack.length = 0;
      } else if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (stack.length === 0) {
      if (ch === openCh) stack.push(i);
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === openCh) stack.push(i);
    else if (ch === closeCh) closeMap.set(stack.pop(), i);
  }
  return closeMap;
}

function extractBalancedDelimited(text, startIdx, closeMap) {
  const closeIdx = closeMap.get(startIdx);
  if (closeIdx === undefined) return { status: "unclosed", raw: "" };
  return { status: "ok", raw: text.slice(startIdx, closeIdx + 1) };
}

function extractJsonStringLiteral(text, startIdx) {
  let escaped = false;
  for (let i = startIdx + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\r" || ch === "\n") return { status: "unclosed", raw: "" };
    if (escaped) escaped = false;
    else if (ch === "\\") escaped = true;
    else if (ch === '"') return { status: "ok", raw: text.slice(startIdx, i + 1) };
  }
  return { status: "unclosed", raw: "" };
}

function extractJsonValueToken(text, startIdx, closeMaps) {
  if (startIdx >= text.length) return { status: "ok", raw: "" };
  const first = text[startIdx];
  if (first === "{") {
    if (!closeMaps.brace) closeMaps.brace = buildBalancedCloseMap(text, "{", "}", startIdx);
    return extractBalancedDelimited(text, startIdx, closeMaps.brace);
  }
  if (first === "[") {
    if (!closeMaps.bracket) closeMaps.bracket = buildBalancedCloseMap(text, "[", "]", startIdx);
    return extractBalancedDelimited(text, startIdx, closeMaps.bracket);
  }
  if (first === '"') return extractJsonStringLiteral(text, startIdx);
  let end = startIdx;
  while (end < text.length && !/\s/.test(text[end])) end += 1;
  return { status: "ok", raw: text.slice(startIdx, end) };
}

function parseJsonPayloadsAfterMarker(text, markerRe, label, warn) {
  const payloads = [];
  const closeMaps = { brace: null, bracket: null };
  markerRe.lastIndex = 0;
  let match;
  while ((match = markerRe.exec(text)) !== null) {
    const valueStart = match.index + match[0].length;
    const token = extractJsonValueToken(text, valueStart, closeMaps);
    if (token.status === "unclosed") {
      warn(`[gpu-error-classifier] ignoring unclosed ${label} JSON payload`);
      continue;
    }
    let parsed;
    try {
      parsed = JSON.parse(token.raw);
    } catch (err) {
      warn(`[gpu-error-classifier] ignoring malformed ${label} JSON: ${err.message}`);
      continue;
    }
    const tokenEnd = valueStart + token.raw.length;
    if (tokenEnd > markerRe.lastIndex) markerRe.lastIndex = tokenEnd;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      warn(`[gpu-error-classifier] ignoring non-object ${label} JSON payload`);
      continue;
    }
    payloads.push(parsed);
  }
  return payloads;
}

function isDeterministicNonGpuFailure(text, warn) {
  const diagnostics = parseJsonPayloadsAfterMarker(text, /(?<!\w)@hf-diagnostic\s+/g, "@hf-diagnostic", warn);
  for (const payload of diagnostics) {
    if (NON_GPU_DIAGNOSTIC_CODES.has(String(payload.code || "").toUpperCase())) return true;
  }
  const summaries = parseJsonPayloadsAfterMarker(
    text,
    /(?<!\w)\[Render\]\s+Failure summary\s+/g,
    "render Failure summary",
    warn
  );
  for (const summary of summaries) {
    const failedPhase = String(summary.observedFailedPhase || "").trim();
    const failedStage = String(summary.failedStage || "").trim();
    if (NON_GPU_PHASE_RE.test(failedPhase) || NON_GPU_PHASE_RE.test(failedStage)) return true;
  }
  return false;
}

function stripInformationalGpuBanners(text) {
  return text.replace(GPU_BANNER_LINE_RE, (line) => {
    const withoutBenign = line.replace(BENIGN_BANNER_PHRASE_RE, "");
    const hasError =
      ERROR_SEMANTICS_RE.test(withoutBenign) ||
      SELF_DESCRIBING_GPU_ERROR_PATTERNS.some((pattern) => pattern.test(withoutBenign));
    return hasError ? line : "";
  });
}

function isGpuErrorLine(line) {
  if (!line) return false;
  const withoutBenign = line.replace(BENIGN_BANNER_PHRASE_RE, "");
  if (SELF_DESCRIBING_GPU_ERROR_PATTERNS.some((pattern) => pattern.test(withoutBenign))) return true;
  if (!ERROR_SEMANTICS_RE.test(withoutBenign)) return false;
  return ERROR_LINE_HARDWARE_PATTERNS.some((pattern) => pattern.test(withoutBenign));
}

/**
 * Determine whether render diagnostics represent a genuine GPU or hardware-encoder
 * failure warranting a single CPU fallback retry.
 * Accepts either a diagnostic string or `{ stdout, stderr, errorMessage }`.
 */
export function isGpuRenderError(input, { onWarning = null } = {}) {
  if (onWarning != null && typeof onWarning !== "function") {
    throw new TypeError(`Expected onWarning to be a function, null, or undefined; received ${typeof onWarning}.`);
  }
  const warn = onWarning ?? (() => {});
  let stdout = "";
  let stderr = "";
  let errorMessage = "";

  if (input && typeof input === "object") {
    stdout = String(input.stdout || "");
    stderr = String(input.stderr || "");
    errorMessage = String(input.errorMessage || "");
  } else {
    stdout = String(input || "");
  }

  const streams = [errorMessage, stderr, stdout].filter(Boolean);
  if (streams.length === 0 || streams.some((chunk) => isDeterministicNonGpuFailure(chunk, warn))) {
    return false;
  }

  const sanitized = streams.map(stripInformationalGpuBanners).join("\n");
  return sanitized.split(/\r?\n/).some((line) => isGpuErrorLine(line.trim()));
}
