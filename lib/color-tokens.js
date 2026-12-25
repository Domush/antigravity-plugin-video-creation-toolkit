export const UNSAFE_KEYS = Object.freeze(["__proto__", "constructor", "prototype"]);
const UNSAFE_KEY_SET = new Set(UNSAFE_KEYS);

export const DISALLOWED_COLOR_KEYS = Object.freeze([
  ...UNSAFE_KEYS,
  "__defineGetter__",
  "__defineSetter__",
  "__lookupGetter__",
  "__lookupSetter__",
  "toString",
  "valueOf",
  "hasOwnProperty",
  "toLocaleString",
  "isPrototypeOf",
  "propertyIsEnumerable"
]);
const DISALLOWED_COLOR_KEY_SET = new Set(DISALLOWED_COLOR_KEYS);

export const COLOR_KEYS_REQUIRED = Object.freeze([
  "background",
  "surface",
  "primary",
  "accent",
  "text"
]);
export const COLOR_KEYS_ALLOWED = Object.freeze([
  ...COLOR_KEYS_REQUIRED,
  "muted",
  "border",
  "caution",
  "danger",
  "success",
  "secondary"
]);
const COLOR_KEY_ALLOWED_SET = new Set(COLOR_KEYS_ALLOWED);

export const CUSTOM_COLOR_KEY_RE = /^[a-z][a-zA-Z0-9]*$/;
export const RESERVED_COLOR_VAR_SLUGS = Object.freeze(["ground", "ink", "caption-highlight"]);
const RESERVED_COLOR_VAR_SLUG_SET = new Set(RESERVED_COLOR_VAR_SLUGS);

export const RESERVED_COLOR_VAR_OWNERS = Object.freeze({
  ground: "background",
  ink: "text",
  "caption-highlight": "captions.highlightColor"
});

export function isUnsafeKey(key) {
  return typeof key === "string" && UNSAFE_KEY_SET.has(key);
}

export function isDisallowedColorKey(key) {
  return typeof key === "string" && DISALLOWED_COLOR_KEY_SET.has(key);
}

export function isAllowedColorKey(key) {
  return typeof key === "string" && COLOR_KEY_ALLOWED_SET.has(key);
}

export function isReservedColorSlug(slug) {
  return typeof slug === "string" && RESERVED_COLOR_VAR_SLUG_SET.has(slug);
}

export function toColorVarSlug(key) {
  return String(key)
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

export function isValidCustomColorKey(key) {
  if (typeof key !== "string" || isDisallowedColorKey(key)) return false;
  if (!CUSTOM_COLOR_KEY_RE.test(key) || isAllowedColorKey(key)) return false;
  return !isReservedColorSlug(toColorVarSlug(key));
}

/**
 * Validate a single color token key against prototype, Object.prototype,
 * camelCase identifier, and reserved CSS custom-property rules.
 */
export function assertSingleColorKey(key, { context = "theme", onError } = {}) {
  const emit = (message, code) => {
    if (typeof onError === "function") {
      onError(message, { code, field: `colors.${key}` });
      return;
    }
    throw new TypeError(message);
  };
  if (isUnsafeKey(key)) {
    emit(`${context}.colors.${key}: disallowed prototype key "${key}"`, "UNSAFE_KEY");
    return { slug: null, isStandard: false };
  }
  if (isDisallowedColorKey(key)) {
    emit(`${context}.colors.${key}: disallowed Object.prototype color key "${key}"`, "UNSAFE_KEY");
    return { slug: null, isStandard: false };
  }
  const isStandard = isAllowedColorKey(key);
  if (!isStandard && !CUSTOM_COLOR_KEY_RE.test(key)) {
    emit(
      `${context}.colors.${key}: invalid custom color key "${key}" (expected camelCase identifier)`,
      "INVALID_FIELD"
    );
    return { slug: null, isStandard: false };
  }
  const slug = toColorVarSlug(key);
  if (!isStandard && isReservedColorSlug(slug)) {
    const owner = RESERVED_COLOR_VAR_OWNERS[slug] || "reserved role";
    emit(
      `${context}.colors.${key}: custom color key "${key}" collides with "${owner}" on CSS variable "--color-${slug}"`,
      "COLOR_KEY_COLLISION"
    );
    return { slug: null, isStandard: false };
  }
  return { slug, isStandard };
}

/**
 * Validate all own keys of a color-token object, catching prototype keys,
 * Object.prototype names, invalid identifiers, reserved CSS variables, and
 * duplicate kebab-case slug collisions.
 */
export function assertColorTokenKeys(colorMap, { context = "theme", onError, initialSlugs = null } = {}) {
  const emit = (message, code, field) => {
    if (typeof onError === "function") {
      onError(message, { code, field });
      return;
    }
    throw new TypeError(message);
  };
  const seen = initialSlugs instanceof Map ? new Map(initialSlugs) : new Map();
  for (const key of Object.keys(colorMap)) {
    const { slug } = assertSingleColorKey(key, { context, onError });
    if (slug === null) continue;
    const prev = seen.get(slug);
    if (prev && prev !== key) {
      emit(
        `${context}.colors.${key}: color key "${key}" collides with "${prev}" on CSS variable "--color-${slug}"`,
        "COLOR_KEY_COLLISION",
        `colors.${key}`
      );
      continue;
    }
    seen.set(slug, key);
  }
  return seen;
}
