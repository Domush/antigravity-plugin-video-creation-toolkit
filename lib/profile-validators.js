import path from "node:path";
import { isUnsafeKey } from "./color-tokens.js";

const SAFE_CSS_FORBIDDEN_RE = new RegExp(
  "[;{}<>\\\\\\r\\n\\u0000-\\u001f\\u007f]|(?:url|expression|image-set|cross-fade)\\s*\\(|"
    + "(?:^|[^a-z0-9_-])(?:behavior|-moz-binding)\\s*:|@(?:import|charset)\\b|javascript\\s*:",
  "i"
);
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const WINDOWS_DRIVE_RE = /^[a-zA-Z]:/;

export class ProfileValidationError extends Error {
  constructor(message, { code = "INVALID_PROFILE", axis = null, field = null } = {}) {
    super(message);
    this.name = "ProfileValidationError";
    this.code = code;
    this.axis = axis;
    this.field = field;
  }
}

export class ProfileMigrationError extends Error {
  constructor(message, { code = "MIGRATION_FAILED" } = {}) {
    super(message);
    this.name = "ProfileMigrationError";
    this.code = code;
  }
}

export function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export const failProfile = (message, opts) => {
  throw new ProfileValidationError(message, opts);
};

export function assertNoUnsafeKeys(value, context, axis) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      assertNoUnsafeKeys(value[i], `${context}[${i}]`, axis);
    }
    return;
  }
  if (!isPlainObject(value)) return;
  for (const key of Object.keys(value)) {
    if (isUnsafeKey(key)) {
      failProfile(`${context}: disallowed prototype key "${key}"`, { code: "UNSAFE_KEY", axis, field: key });
    }
    assertNoUnsafeKeys(value[key], `${context}.${key}`, axis);
  }
}

export function assertObject(value, context, axis) {
  if (!isPlainObject(value)) {
    failProfile(`${context}: expected a plain object`, { code: "INVALID_TYPE", axis, field: context });
  }
}

export function assertStr(value, field, axis, ctx, { safeCss = false } = {}) {
  if (typeof value !== "string" || value.trim().length === 0) {
    failProfile(`${ctx}.${field}: must be a non-empty string`, { code: "INVALID_FIELD", axis, field });
  }
  const clean = value.trim();
  if (safeCss && SAFE_CSS_FORBIDDEN_RE.test(clean)) {
    failProfile(`${ctx}.${field}: contains disallowed CSS characters or directives`, {
      code: "UNSAFE_VALUE",
      axis,
      field
    });
  }
  return clean;
}

export function assertOptStr(value, field, axis, ctx) {
  return value === null || value === undefined ? null : assertStr(value, field, axis, ctx);
}

export function assertSafeReferenceAudio(value, field, axis, ctx) {
  if (value === null || value === undefined) return null;
  const clean = assertStr(value, field, axis, ctx);
  if (CONTROL_CHAR_RE.test(clean)) {
    failProfile(`${ctx}.${field}: contains control characters`, { code: "UNSAFE_PATH", axis, field });
  }
  const segments = clean.split(/[\\/]+/);
  if (segments.includes("..")) {
    failProfile(`${ctx}.${field}: parent directory traversal ("..") is not allowed`, {
      code: "UNSAFE_PATH",
      axis,
      field
    });
  }
  return clean;
}

export function assertSafeRelativeMediaPath(value, field, axis, ctx) {
  if (value === null || value === undefined) return null;
  const clean = assertStr(value, field, axis, ctx);
  if (CONTROL_CHAR_RE.test(clean)) {
    failProfile(`${ctx}.${field}: contains control characters`, { code: "UNSAFE_PATH", axis, field });
  }
  if (path.isAbsolute(clean) || WINDOWS_DRIVE_RE.test(clean) || clean.startsWith("/") || clean.startsWith("\\")) {
    failProfile(`${ctx}.${field}: must be a workspace-relative path`, { code: "UNSAFE_PATH", axis, field });
  }
  const segments = clean.split(/[\\/]+/);
  if (segments.includes("..")) {
    failProfile(`${ctx}.${field}: parent directory traversal ("..") is not allowed`, {
      code: "UNSAFE_PATH",
      axis,
      field
    });
  }
  const normalized = segments.filter((seg) => seg.length > 0 && seg !== ".").join("/");
  if (!normalized) {
    failProfile(`${ctx}.${field}: must be a valid workspace-relative path`, { code: "UNSAFE_PATH", axis, field });
  }
  return normalized;
}

export function assertBool(value, field, axis, ctx) {
  if (typeof value !== "boolean") {
    failProfile(`${ctx}.${field}: must be a boolean`, { code: "INVALID_TYPE", axis, field });
  }
  return value;
}

export function assertEnum(value, allowed, field, axis, ctx, { lowercase = false } = {}) {
  const raw = assertStr(value, field, axis, ctx);
  const norm = lowercase ? raw.toLowerCase() : raw;
  const list = Array.isArray(allowed) ? allowed : Array.from(allowed);
  if (!list.includes(norm)) {
    failProfile(`${ctx}.${field}: invalid value "${raw}"`, { code: "INVALID_ENUM", axis, field });
  }
  return norm;
}

export function assertNum(value, field, axis, ctx, { min = -Infinity, max = Infinity, integer = false } = {}) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    failProfile(`${ctx}.${field}: must be a finite number in [${min}, ${max}]`, {
      code: "INVALID_RANGE",
      axis,
      field
    });
  }
  if (integer && !Number.isInteger(value)) {
    failProfile(`${ctx}.${field}: must be an integer`, { code: "INVALID_FIELD", axis, field });
  }
  return value;
}

export function assertStrArr(value, field, axis, ctx, { minLength = 0, lowercase = false } = {}) {
  if (!Array.isArray(value) || value.length < minLength || value.some((v) => typeof v !== "string" || !v.trim())) {
    failProfile(`${ctx}.${field}: must be an array of non-empty strings`, {
      code: "INVALID_FIELD",
      axis,
      field
    });
  }
  return value.map((v) => (lowercase ? v.trim().toLowerCase() : v.trim()));
}

export function assertAllowedKeys(obj, allowed, axis, ctx, prefix = "") {
  for (const key of Object.keys(obj)) {
    if (isUnsafeKey(key)) {
      const full = prefix ? `${prefix}.${key}` : key;
      failProfile(`${ctx}.${full}: disallowed prototype key "${key}"`, { code: "UNSAFE_KEY", axis, field: full });
    }
    if (!allowed.has(key)) {
      const full = prefix ? `${prefix}.${key}` : key;
      failProfile(`${ctx}.${full}: unexpected key "${key}"`, { code: "UNKNOWN_KEY", axis, field: full });
    }
  }
}

export function assertStrMap(obj, keys, axis, ctx, prefix, opts = {}) {
  const out = {};
  for (const key of keys) out[key] = assertStr(obj[key], `${prefix}.${key}`, axis, ctx, opts);
  return out;
}

export function assertDbGain(value, field, ctx) {
  return assertNum(value, field, "editorial", ctx, { min: -96, max: 12 });
}

export const assertStringArrayLower = (v, field, axis, ctx) =>
  assertStrArr(v, field, axis, ctx, { minLength: 1, lowercase: true });
