/**
 * Optional v2 profile schema extensions: scoped forbidden phrases, structured script rules,
 * branding section, and publishing defaults.
 */

import { isUnsafeKey } from "./color-tokens.js";
import {
  assertAllowedKeys,
  assertBool,
  assertEnum,
  assertObject,
  assertOptStr,
  assertSafeRelativeMediaPath,
  assertStr,
  assertStrArr,
  failProfile as fail
} from "./profile-validators.js";

export const FORBIDDEN_PHRASE_SCOPES = Object.freeze(["title", "hook", "narration", "visual", "all"]);
export const FORBIDDEN_PHRASE_SEVERITIES = Object.freeze(["error", "warn"]);
export const PUBLISHING_PRIVACIES = Object.freeze(["public", "unlisted", "private"]);

export const BRANDING_KEYS = Object.freeze([
  "logo",
  "watermark",
  "introBumper",
  "outroBumper",
  "handle",
  "cta",
  "defaultBgm"
]);

export const PUBLISHING_KEYS = Object.freeze([
  "defaultPrivacy",
  "defaultPlaylistMap",
  "descriptionTemplate",
  "tagDefaults",
  "autoChapters"
]);

const FORBIDDEN_PHRASE_OBJ_KEYS = new Set(["phrase", "scope", "mode", "severity", "reason"]);
const SCRIPT_RULE_KEYS = new Set(["id", "rule", "scope", "mode", "severity"]);
const BRANDING_KEY_SET = new Set(BRANDING_KEYS);
const PUBLISHING_KEY_SET = new Set(PUBLISHING_KEYS);
const BRANDING_ASSET_KEYS = new Set(["logo", "watermark", "introBumper", "outroBumper", "defaultBgm"]);
const CONTROL_CHAR_NO_NL_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;

function assertSectionKeys(obj, allowedSet, sectionName, context, axisKeyOwnerMap) {
  for (const key of Object.keys(obj)) {
    if (isUnsafeKey(key)) {
      fail(`${context}.${key}: disallowed prototype key "${key}"`, {
        code: "UNSAFE_KEY",
        axis: null,
        field: `${sectionName}.${key}`
      });
    }
    if (allowedSet.has(key)) continue;
    if (axisKeyOwnerMap && axisKeyOwnerMap.has(key)) {
      const owner = axisKeyOwnerMap.get(key);
      fail(`${context}.${key}: key "${key}" belongs to axis "${owner}", not "${sectionName}"`, {
        code: "CROSS_AXIS_OVERLAP",
        axis: null,
        field: `${sectionName}.${key}`
      });
    }
    fail(`${context}.${key}: unexpected key "${key}" in "${sectionName}"`, {
      code: "UNKNOWN_KEY",
      axis: null,
      field: `${sectionName}.${key}`
    });
  }
}

/**
 * Validate `editorial.script.forbiddenPhrases`, accepting both plain strings (backward compatible)
 * and structured objects `{ phrase, scope, mode?, severity?, reason? }`.
 */
export function validateForbiddenPhrases(phrases, context = "editorial.script.forbiddenPhrases") {
  if (!Array.isArray(phrases)) {
    fail(`${context}: must be an array`, { code: "INVALID_FIELD", axis: "editorial", field: "script.forbiddenPhrases" });
  }
  return phrases.map((item, idx) => {
    const entryCtx = `${context}[${idx}]`;
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (!trimmed) {
        fail(`${entryCtx}: must be a non-empty string`, {
          code: "INVALID_FIELD",
          axis: "editorial",
          field: `script.forbiddenPhrases[${idx}]`
        });
      }
      return trimmed;
    }
    assertObject(item, entryCtx, "editorial");
    assertAllowedKeys(item, FORBIDDEN_PHRASE_OBJ_KEYS, "editorial", entryCtx);
    const out = {
      phrase: assertStr(item.phrase, "phrase", "editorial", entryCtx),
      scope: assertEnum(item.scope, FORBIDDEN_PHRASE_SCOPES, "scope", "editorial", entryCtx)
    };
    if (item.mode !== undefined && item.mode !== null) {
      out.mode = assertStr(item.mode, "mode", "editorial", entryCtx);
    }
    if (item.severity !== undefined && item.severity !== null) {
      out.severity = assertEnum(item.severity, FORBIDDEN_PHRASE_SEVERITIES, "severity", "editorial", entryCtx);
    }
    if (item.reason !== undefined && item.reason !== null) {
      out.reason = assertStr(item.reason, "reason", "editorial", entryCtx);
    }
    return out;
  });
}

/**
 * Validate optional `editorial.script.rules` array of structured `{ id?, rule, scope?, mode?, severity? }` objects.
 */
export function validateStructuredScriptRules(rules, context = "editorial.script.rules") {
  if (rules === undefined || rules === null) return undefined;
  if (!Array.isArray(rules)) {
    fail(`${context}: must be an array`, { code: "INVALID_FIELD", axis: "editorial", field: "script.rules" });
  }
  return rules.map((item, idx) => {
    const entryCtx = `${context}[${idx}]`;
    assertObject(item, entryCtx, "editorial");
    assertAllowedKeys(item, SCRIPT_RULE_KEYS, "editorial", entryCtx);
    const out = {
      rule: assertStr(item.rule, "rule", "editorial", entryCtx)
    };
    if (item.id !== undefined && item.id !== null) {
      out.id = assertStr(item.id, "id", "editorial", entryCtx);
    }
    if (item.scope !== undefined && item.scope !== null) {
      out.scope = assertEnum(item.scope, FORBIDDEN_PHRASE_SCOPES, "scope", "editorial", entryCtx);
    }
    if (item.mode !== undefined && item.mode !== null) {
      out.mode = assertStr(item.mode, "mode", "editorial", entryCtx);
    }
    if (item.severity !== undefined && item.severity !== null) {
      out.severity = assertEnum(item.severity, FORBIDDEN_PHRASE_SEVERITIES, "severity", "editorial", entryCtx);
    }
    return out;
  });
}

/**
 * Validate optional top-level `branding` profile section with strict owned keys and zero cross-axis overlap.
 */
export function validateBrandingSection(branding, context = "branding", axisKeyOwnerMap = null) {
  if (branding === undefined || branding === null) return undefined;
  assertObject(branding, context, null);
  assertSectionKeys(branding, BRANDING_KEY_SET, "branding", context, axisKeyOwnerMap);
  const out = {};
  for (const key of BRANDING_KEYS) {
    if (!Object.hasOwn(branding, key) || branding[key] === undefined) continue;
    if (BRANDING_ASSET_KEYS.has(key)) {
      out[key] = assertSafeRelativeMediaPath(branding[key], key, null, context);
      continue;
    }
    const val = assertOptStr(branding[key], key, null, context);
    if (val !== null && CONTROL_CHAR_RE.test(val)) {
      fail(`${context}.${key}: contains control characters`, { code: "INVALID_FIELD", axis: null, field: `branding.${key}` });
    }
    out[key] = val;
  }
  return out;
}

/**
 * Validate optional top-level `publishing` profile section with strict owned keys.
 */
export function validatePublishingSection(publishing, context = "publishing", axisKeyOwnerMap = null) {
  if (publishing === undefined || publishing === null) return undefined;
  assertObject(publishing, context, null);
  assertSectionKeys(publishing, PUBLISHING_KEY_SET, "publishing", context, axisKeyOwnerMap);
  const out = {};
  if (Object.hasOwn(publishing, "defaultPrivacy") && publishing.defaultPrivacy !== undefined) {
    out.defaultPrivacy = publishing.defaultPrivacy === null
      ? null
      : assertEnum(publishing.defaultPrivacy, PUBLISHING_PRIVACIES, "defaultPrivacy", null, context, { lowercase: true });
  }
  if (Object.hasOwn(publishing, "defaultPlaylistMap") && publishing.defaultPlaylistMap !== undefined) {
    if (publishing.defaultPlaylistMap === null) {
      out.defaultPlaylistMap = null;
    } else {
      assertObject(publishing.defaultPlaylistMap, `${context}.defaultPlaylistMap`, null);
      const mapOut = {};
      for (const key of Object.keys(publishing.defaultPlaylistMap)) {
        if (isUnsafeKey(key)) {
          fail(`${context}.defaultPlaylistMap: disallowed prototype key "${key}"`, {
            code: "UNSAFE_KEY",
            axis: null,
            field: `publishing.defaultPlaylistMap.${key}`
          });
        }
        if (!key.trim()) {
          fail(`${context}.defaultPlaylistMap: keys must be non-empty strings`, {
            code: "INVALID_FIELD",
            axis: null,
            field: "publishing.defaultPlaylistMap"
          });
        }
        mapOut[key.trim()] = assertStr(
          publishing.defaultPlaylistMap[key],
          `defaultPlaylistMap.${key}`,
          null,
          context
        );
      }
      out.defaultPlaylistMap = mapOut;
    }
  }
  if (Object.hasOwn(publishing, "descriptionTemplate") && publishing.descriptionTemplate !== undefined) {
    if (publishing.descriptionTemplate === null) {
      out.descriptionTemplate = null;
    } else if (typeof publishing.descriptionTemplate !== "string" || CONTROL_CHAR_NO_NL_RE.test(publishing.descriptionTemplate)) {
      fail(`${context}.descriptionTemplate: must be a string without control characters (newlines allowed)`, {
        code: "INVALID_FIELD",
        axis: null,
        field: "publishing.descriptionTemplate"
      });
    } else {
      out.descriptionTemplate = publishing.descriptionTemplate;
    }
  }
  if (Object.hasOwn(publishing, "tagDefaults") && publishing.tagDefaults !== undefined) {
    out.tagDefaults = publishing.tagDefaults === null
      ? null
      : assertStrArr(publishing.tagDefaults, "tagDefaults", null, context);
  }
  if (Object.hasOwn(publishing, "autoChapters") && publishing.autoChapters !== undefined) {
    out.autoChapters = publishing.autoChapters === null
      ? null
      : assertBool(publishing.autoChapters, "autoChapters", null, context);
  }
  return out;
}
