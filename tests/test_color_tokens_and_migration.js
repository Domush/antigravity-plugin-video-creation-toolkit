import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readProfileJsonIfExists } from "../lib/profile-file-io.js";
import { resolveRealContainedPath } from "../lib/theme-css-guard.js";
import { getInstalledTheme, importLocalThemeFile } from "../lib/theme-importer.js";
import {
  COLOR_KEYS_ALLOWED,
  COLOR_KEYS_REQUIRED,
  DISALLOWED_COLOR_KEYS,
  RESERVED_COLOR_VAR_OWNERS,
  RESERVED_COLOR_VAR_SLUGS,
  UNSAFE_KEYS,
  assertColorTokenKeys,
  isValidCustomColorKey,
  toColorVarSlug
} from "../lib/color-tokens.js";
import { formatProfileMarkdown, migrateV1ToV2 } from "../lib/profile-migration.js";
import {
  ProfileMigrationError,
  ProfileValidationError,
  validateProfile,
  validateThemeAxis
} from "../lib/profile-schema.js";
import {
  EXTENDED_CUSTOM_COLOR_KEYS,
  EXTENDED_V1_COLORS,
  makeExtendedV1Fixture,
  makeMinimalThemeAxis,
  withOwnProperty
} from "./helpers/v1_profile_fixture.js";

const CTX = "ctx-sentinel-42";

function expectContextError(fn, expectedClass, expectedCode, label) {
  assert.throws(
    fn,
    (err) => {
      assert.ok(err instanceof expectedClass, `${label}: expected ${expectedClass.name}, got ${err?.constructor?.name}: ${err?.message}`);
      if (expectedCode) {
        assert.equal(err.code, expectedCode, `${label}: expected code "${expectedCode}", got "${err.code}"`);
      }
      assert.ok(err.message.includes(CTX), `${label}: error message must include context "${CTX}", got "${err.message}"`);
      return true;
    },
    label
  );
}

test("color-tokens - exported arrays and owner map are deeply immutable", () => {
  const exportedArrays = [
    ["UNSAFE_KEYS", UNSAFE_KEYS],
    ["DISALLOWED_COLOR_KEYS", DISALLOWED_COLOR_KEYS],
    ["COLOR_KEYS_REQUIRED", COLOR_KEYS_REQUIRED],
    ["COLOR_KEYS_ALLOWED", COLOR_KEYS_ALLOWED],
    ["RESERVED_COLOR_VAR_SLUGS", RESERVED_COLOR_VAR_SLUGS]
  ];
  for (const [name, arr] of exportedArrays) {
    assert.equal(Array.isArray(arr), true, `${name} must be an array`);
    assert.equal(Object.isFrozen(arr), true, `${name} must be frozen`);
    assert.throws(() => arr.push("mutated"), TypeError, `${name}.push must throw TypeError`);
  }
  assert.equal(Object.isFrozen(RESERVED_COLOR_VAR_OWNERS), true);
  assert.throws(() => { RESERVED_COLOR_VAR_OWNERS.extra = "nope"; }, TypeError);
  assert.deepEqual([...RESERVED_COLOR_VAR_SLUGS], ["ground", "ink", "caption-highlight"]);
  assert.deepEqual([...COLOR_KEYS_REQUIRED], ["background", "surface", "primary", "accent", "text"]);
});

test("color-tokens & profile-schema - accepts 16 custom camelCase colors and enforces 5 required via Object.hasOwn", () => {
  const theme = validateThemeAxis(makeMinimalThemeAxis({ colors: { ...EXTENDED_V1_COLORS } }), "theme-custom");
  assert.equal(Object.keys(theme.colors).length, 21);
  for (const key of EXTENDED_CUSTOM_COLOR_KEYS) {
    assert.equal(isValidCustomColorKey(key), true, `Expected "${key}" to be valid custom color key`);
    assert.equal(theme.colors[key], EXTENDED_V1_COLORS[key]);
  }
  assert.equal(toColorVarSlug("accentPass"), "accent-pass");
  assert.equal(toColorVarSlug("backgroundDeep"), "background-deep");
  assert.equal(toColorVarSlug("captionHighlight"), "caption-highlight");

  for (const reqKey of COLOR_KEYS_REQUIRED) {
    const partial = { ...EXTENDED_V1_COLORS };
    delete partial[reqKey];
    assert.throws(
      () => validateThemeAxis(makeMinimalThemeAxis({ colors: partial }), "theme-missing"),
      (err) => err instanceof ProfileValidationError && err.code === "MISSING_FIELD" && err.field === `colors.${reqKey}`
    );
  }

  const nullProtoMissing = Object.assign(Object.create(null), EXTENDED_V1_COLORS);
  delete nullProtoMissing.accent;
  assert.throws(
    () => validateThemeAxis(makeMinimalThemeAxis({ colors: nullProtoMissing }), "theme-null-proto"),
    (err) => err instanceof ProfileValidationError && err.code === "MISSING_FIELD" && err.field === "colors.accent"
  );

  // Temporarily attach inherited background on Object.prototype to prove Object.hasOwn enforcement.
  const withoutBg = { ...EXTENDED_V1_COLORS };
  delete withoutBg.background;
  Object.defineProperty(Object.prototype, "background", { value: "#000000", configurable: true });
  try {
    assert.throws(
      () => validateThemeAxis(makeMinimalThemeAxis({ colors: withoutBg }), "theme-inherited"),
      (err) => err instanceof ProfileValidationError && err.code === "MISSING_FIELD" && err.field === "colors.background"
    );
  } finally {
    delete Object.prototype.background;
  }
});

test("color-tokens & profile-schema - rejects prototype, Object.prototype, non-camelCase, reserved, and colliding keys", () => {
  const base = makeMinimalThemeAxis().colors;
  const unsafeKeys = ["__proto__", "constructor", "prototype"];
  const protoMethodKeys = [
    "toString",
    "valueOf",
    "hasOwnProperty",
    "toLocaleString",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__"
  ];
  for (const key of [...unsafeKeys, ...protoMethodKeys]) {
    const colors = withOwnProperty(base, key, "#112233");
    assert.equal(isValidCustomColorKey(key), false, `Key "${key}" must be rejected`);
    assert.throws(
      () => validateThemeAxis(makeMinimalThemeAxis({ colors }), "theme-unsafe"),
      (err) => err instanceof ProfileValidationError && err.code === "UNSAFE_KEY" && err.field === `colors.${key}`,
      `Expected UNSAFE_KEY for "${key}"`
    );
  }

  for (const badKey of ["", "AccentPass", "accent-pass", "accent_pass", "123", "ground!", "foo bar"]) {
    const colors = withOwnProperty(base, badKey, "#112233");
    assert.equal(isValidCustomColorKey(badKey), false, `Invalid key "${badKey}" must be rejected`);
    assert.throws(
      () => validateThemeAxis(makeMinimalThemeAxis({ colors }), "theme-bad-ident"),
      (err) => err instanceof ProfileValidationError && err.code === "INVALID_FIELD" && err.field === `colors.${badKey}`,
      `Expected INVALID_FIELD for "${badKey}"`
    );
  }

  for (const [reservedKey, expectedOwner] of [
    ["ground", "background"],
    ["ink", "text"],
    ["captionHighlight", "captions.highlightColor"]
  ]) {
    const colors = { ...base, [reservedKey]: "#112233" };
    assert.equal(isValidCustomColorKey(reservedKey), false);
    assert.throws(
      () => validateThemeAxis(makeMinimalThemeAxis({ colors }), "theme-reserved"),
      (err) =>
        err instanceof ProfileValidationError &&
        err.code === "COLOR_KEY_COLLISION" &&
        err.field === `colors.${reservedKey}` &&
        err.message.includes(`"${expectedOwner}"`)
    );
  }

  assert.throws(
    () => validateThemeAxis(makeMinimalThemeAxis({ colors: { ...base, accentPass: "#111111", accentPASS: "#222222" } }), "theme-collision"),
    (err) =>
      err instanceof ProfileValidationError &&
      err.code === "COLOR_KEY_COLLISION" &&
      err.field === "colors.accentPASS" &&
      err.message.includes("--color-accent-pass") &&
      err.message.includes('"accentPass"')
  );
});

test("color-tokens - collecting onError emits strictly 1 error per bad key and preserves canonical seen map", () => {
  let colorMap = {
    background: "#0f172a",
    accentPass: "#16a34a",
    accentPASS: "#15803d",
    accentPAss: "#14532d",
    ground: "#000000",
    ink: "#ffffff",
    captionHighlight: "#38bdf8"
  };
  for (const [k, v] of [
    ["__proto__", "#111111"],
    ["constructor", "#222222"],
    ["toString", "#333333"],
    ["AccentPass", "#444444"],
    ["accent-pass", "#555555"],
    ["", "#666666"]
  ]) {
    colorMap = withOwnProperty(colorMap, k, v);
  }

  const emitted = [];
  const seen = assertColorTokenKeys(colorMap, {
    context: "collectTest",
    onError: (message, meta) => emitted.push({ message, ...meta })
  });

  // 2 collisions + 3 reserved + 3 unsafe/prototype + 3 invalid identifiers = 11 errors.
  assert.equal(emitted.length, 11);
  assert.deepEqual(
    emitted.map((e) => [e.field, e.code]),
    [
      ["colors.accentPASS", "COLOR_KEY_COLLISION"],
      ["colors.accentPAss", "COLOR_KEY_COLLISION"],
      ["colors.ground", "COLOR_KEY_COLLISION"],
      ["colors.ink", "COLOR_KEY_COLLISION"],
      ["colors.captionHighlight", "COLOR_KEY_COLLISION"],
      ["colors.__proto__", "UNSAFE_KEY"],
      ["colors.constructor", "UNSAFE_KEY"],
      ["colors.toString", "UNSAFE_KEY"],
      ["colors.AccentPass", "INVALID_FIELD"],
      ["colors.accent-pass", "INVALID_FIELD"],
      ["colors.", "INVALID_FIELD"]
    ]
  );
  assert.ok(emitted[0].message.includes('collides with "accentPass"'));
  assert.ok(emitted[1].message.includes('collides with "accentPass"'));

  // Rejected keys must not pollute seen, and canonical owner must remain "accentPass".
  assert.deepEqual([...seen.entries()], [
    ["background", "background"],
    ["accent-pass", "accentPass"]
  ]);
});

test("profile-migration - extended v1 fixture migrates cleanly preserving custom tokens and canonical fields", () => {
  const v1 = makeExtendedV1Fixture();
  const migrated = migrateV1ToV2(v1, { context: CTX });
  const validated = validateProfile(migrated, "roundtrip");
  assert.deepEqual(migrated, validated);
  assert.equal(migrated.schemaVersion, 2);
  assert.equal(migrated.name, "Synthetic Channel Brand");
  assert.equal(migrated.activeBundle, null);
  assert.equal(migrated.format.aspectRatio, "9:16");
  assert.equal(migrated.format.resolution, "1080x1920");
  assert.equal(migrated.format.fps, 60);
  assert.equal(migrated.format.maxDurationSec, 120);
  assert.equal(migrated.format.targetLufs, -14);
  assert.deepEqual(migrated.format.safeZones, { top: 160, right: 96, bottom: 320, left: 64 });

  assert.equal(Object.keys(migrated.theme.colors).length, 21);
  assert.deepEqual(migrated.theme.colors, EXTENDED_V1_COLORS);
  assert.deepEqual(migrated.theme.fonts, { heading: "Space Grotesk", body: "Inter", mono: "JetBrains Mono" });
  assert.deepEqual(migrated.theme.captions, {
    style: "karaoke",
    highlightColor: "#38bdf8",
    position: "safe-lower",
    maxWordsPerLine: 4
  });
  assert.deepEqual(migrated.editorial.sfx, {
    pack: "tactile",
    ambienceDb: -30,
    transitionDb: -16,
    accentDb: -14,
    bgmDuckDb: -24
  });
  assert.deepEqual(migrated.editorial.pacing, {
    maxShotSeconds: 4.5,
    cutOnSilenceMs: 380,
    zoomOnEmphasis: true,
    beatSync: true
  });
  assert.equal(migrated.medium.engine, "hyperframes");
  assert.equal(migrated.medium.motionGrammar.enterEase, "power3.out");
  assert.equal(migrated.medium.motionGrammar.banLinear, true);

  const md = formatProfileMarkdown(migrated);
  assert.ok(md.includes("- **accentPass:** `#16a34a`"));
  assert.ok(md.includes("- **backgroundDeep:** `#0b1020`"));
  assert.ok(md.includes("(safe-lower, max 4 words/line, highlight `#38bdf8`)"));
});

test("profile-migration - rejects non-object sections preserving options.context", () => {
  const sections = ["colors", "fonts", "safeZones", "voiceover", "script", "pacing", "sfx", "captions", "motion"];
  for (const key of sections) {
    for (const bad of [[], "str", 42, true]) {
      expectContextError(
        () => migrateV1ToV2(makeExtendedV1Fixture({ [key]: bad }), { context: CTX }),
        ProfileMigrationError,
        `INVALID_${key.replace(/([A-Z])/g, "_$1").toUpperCase()}`,
        `non-object ${key}=${JSON.stringify(bad)}`
      );
    }
  }
});

test("profile-migration - rejects invalid safeZones, maxDurationSec, and resolution preserving options.context", () => {
  for (const side of ["top", "right", "bottom", "left"]) {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, null, "10", -1, 4001]) {
      expectContextError(
        () => migrateV1ToV2(makeExtendedV1Fixture({ safeZones: { top: 10, right: 10, bottom: 10, left: 10, [side]: bad } }), { context: CTX }),
        ProfileValidationError,
        "INVALID_RANGE",
        `safeZones.${side}=${String(bad)}`
      );
    }
  }

  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "120"]) {
    expectContextError(
      () => migrateV1ToV2(makeExtendedV1Fixture({ maxDurationSec: bad }), { context: CTX }),
      ProfileMigrationError,
      "INVALID_MAX_DURATION",
      `maxDurationSec=${String(bad)}`
    );
  }

  const badResolutions = [
    "",
    "   ",
    { width: 1080, height: 1920, extra: 1 },
    { width: 1080.5, height: 1920 },
    { width: 0, height: 1920 },
    { width: -1080, height: 1920 },
    { width: 1e20, height: 1920 },
    { width: Number.NaN, height: 1920 },
    { width: 1080 },
    Object.create({ width: 1080, height: 1920 })
  ];
  for (const bad of badResolutions) {
    expectContextError(
      () => migrateV1ToV2(makeExtendedV1Fixture({ resolution: bad }), { context: CTX }),
      ProfileMigrationError,
      "INVALID_RESOLUTION",
      `resolution=${JSON.stringify(bad)}`
    );
  }

  const definedProtoKeys = [];
  try {
    if (!Object.hasOwn(Object.prototype, "width")) {
      Object.defineProperty(Object.prototype, "width", { value: 1080, configurable: true });
      definedProtoKeys.push("width");
    }
    if (!Object.hasOwn(Object.prototype, "height")) {
      Object.defineProperty(Object.prototype, "height", { value: 1920, configurable: true });
      definedProtoKeys.push("height");
    }
    assert.equal(definedProtoKeys.length, 2, "Expected Object.prototype not to already own width/height");
    expectContextError(
      () => migrateV1ToV2(makeExtendedV1Fixture({ resolution: {} }), { context: CTX }),
      ProfileMigrationError,
      "INVALID_RESOLUTION",
      "resolution with inherited width/height"
    );
  } finally {
    for (const key of definedProtoKeys) {
      delete Object.prototype[key];
    }
  }
});

test("profile-migration - rejects invalid fonts, scalars, strings, legacy SFX, flags, and unsafe keys", () => {
  expectContextError(
    () => migrateV1ToV2(makeExtendedV1Fixture({ fonts: { heading: null, body: "Inter", mono: "JetBrains Mono" } }), { context: CTX }),
    ProfileValidationError,
    "INVALID_FIELD",
    "fonts.heading=null"
  );

  const numericCases = [
    ["fps", { fps: "60" }, ProfileMigrationError, "INVALID_FPS"],
    ["fps NaN", { fps: Number.NaN }, ProfileMigrationError, "INVALID_FPS"],
    ["captions.maxWordsPerLine", { captions: { maxWordsPerLine: "4" } }, ProfileMigrationError, "INVALID_CAPTIONS"],
    ["motion.staggerMs", { motion: { staggerMs: Number.POSITIVE_INFINITY } }, ProfileMigrationError, "INVALID_MOTION"],
    ["script.targetWpm", { script: { targetWpm: "150" } }, ProfileMigrationError, "INVALID_SCRIPT"],
    ["voiceover.speed", { voiceover: { speed: Number.NaN } }, ProfileMigrationError, "INVALID_VOICEOVER"],
    ["voiceover.pauseBetweenSegmentsMs", { voiceover: { pauseBetweenSegmentsMs: "200" } }, ProfileMigrationError, "INVALID_VOICEOVER"],
    ["pacing.maxShotSeconds", { pacing: { maxShotSeconds: "5" } }, ProfileMigrationError, "INVALID_PACING"],
    ["pacing.cutOnSilenceMs", { pacing: { cutOnSilenceMs: Number.NEGATIVE_INFINITY } }, ProfileMigrationError, "INVALID_PACING"],
    ["targetLufs", { targetLufs: "loud" }, ProfileMigrationError, "INVALID_LUFS"],
    ["voiceover.targetLufs", { voiceover: { targetLufs: Number.NaN } }, ProfileMigrationError, "INVALID_LUFS"]
  ];
  for (const [label, patch, cls, code] of numericCases) {
    expectContextError(() => migrateV1ToV2(makeExtendedV1Fixture(patch), { context: CTX }), cls, code, label);
  }

  const stringCases = [
    ["aspectRatio", { aspectRatio: "   " }, ProfileMigrationError, "INVALID_ASPECT_RATIO"],
    ["captions.highlightColor", { captions: { highlightColor: 123 } }, ProfileMigrationError, "INVALID_CAPTIONS"],
    ["captions.position empty", { captions: { position: "" } }, ProfileMigrationError, "INVALID_CAPTIONS"],
    ["captions.position enum", { captions: { position: "middle-left" } }, ProfileValidationError, "INVALID_ENUM"],
    ["sfx.pack", { sfx: { pack: "" } }, ProfileMigrationError, "INVALID_SFX"],
    ["activeEngine", { activeEngine: "unreal" }, ProfileMigrationError, "INVALID_ENGINE"]
  ];
  for (const [label, patch, cls, code] of stringCases) {
    expectContextError(() => migrateV1ToV2(makeExtendedV1Fixture(patch), { context: CTX }), cls, code, label);
  }

  // Invalid legacy SFX keys must fail even when canonical transitionDb/accentDb are present.
  expectContextError(
    () => migrateV1ToV2(makeExtendedV1Fixture({ sfx: { pack: "default", transitionDb: -12, whooshDb: "loud" } }), { context: CTX }),
    ProfileMigrationError,
    "INVALID_SFX",
    "invalid legacy whooshDb with valid canonical transitionDb"
  );
  expectContextError(
    () => migrateV1ToV2(makeExtendedV1Fixture({ sfx: { pack: "default", accentDb: -10, hitDb: Number.NaN } }), { context: CTX }),
    ProfileMigrationError,
    "INVALID_SFX",
    "invalid legacy hitDb with valid canonical accentDb"
  );

  for (const [label, patch, code] of [
    ["motion.banLinear", { motion: { banLinear: "true" } }, "INVALID_MOTION"],
    ["voiceover.autoTranscribe", { voiceover: { autoTranscribe: 1 } }, "INVALID_VOICEOVER"],
    ["pacing.zoomOnEmphasis", { pacing: { zoomOnEmphasis: "yes" } }, "INVALID_PACING"],
    ["pacing.beatSync", { pacing: { beatSync: 0 } }, "INVALID_PACING"]
  ]) {
    expectContextError(() => migrateV1ToV2(makeExtendedV1Fixture(patch), { context: CTX }), ProfileMigrationError, code, label);
  }

  expectContextError(
    () => migrateV1ToV2(makeExtendedV1Fixture({ colors: withOwnProperty(EXTENDED_V1_COLORS, "__proto__", "#000000") }), { context: CTX }),
    ProfileValidationError,
    "UNSAFE_KEY",
    "__proto__ in v1.colors"
  );
  expectContextError(
    () => migrateV1ToV2(makeExtendedV1Fixture(), {
      context: CTX,
      fallbackTheme: { colors: withOwnProperty({}, "__proto__", "#000000") }
    }),
    ProfileValidationError,
    "UNSAFE_KEY",
    "__proto__ in fallbackTheme"
  );
});

test("profile-migration - FORMAT_DEFAULTS safeZones cloning prevents cross-call mutation", () => {
  const first = migrateV1ToV2({ name: "First", aspectRatio: "9:16" });
  assert.deepEqual(first.format.safeZones, { top: 180, right: 140, bottom: 520, left: 60 });
  first.format.safeZones.top = 9999;
  first.format.safeZones.bottom = 1;

  const second = migrateV1ToV2({ name: "Second", aspectRatio: "9:16" });
  assert.deepEqual(second.format.safeZones, { top: 180, right: 140, bottom: 520, left: 60 });
});

test("ENOTDIR handled cleanly while EACCES rethrows across profile IO, path guard, and theme importer", (t) => {
  const worktree = fs.mkdtempSync(path.join(os.tmpdir(), "vct-enotdir-"));
  t.after(() => fs.rmSync(worktree, { recursive: true, force: true }));
  const blocker = path.join(worktree, "not-a-dir");
  fs.writeFileSync(blocker, "file", "utf8");
  const profileChild = path.join(blocker, "profile.json");
  const themeMd = path.join(worktree, "brand.md");
  const installedPath = path.join(worktree, ".vct", "themes", "demo.json");
  const fsErr = (code, msg) => Object.assign(new Error(msg), { code });
  const origOpenSync = fs.openSync;
  const origLstatSync = fs.lstatSync;
  const hook = (fn, target, err) => {
    fs[fn] = (p, ...rest) => {
      if (path.resolve(String(p)) === path.resolve(target)) throw err;
      return (fn === "openSync" ? origOpenSync : origLstatSync).call(fs, p, ...rest);
    };
  };
  try {
    assert.equal(readProfileJsonIfExists(profileChild, "profile"), null);
    hook("openSync", profileChild, fsErr("ENOTDIR", "not a directory"));
    assert.equal(readProfileJsonIfExists(profileChild, "profile"), null);
    hook("openSync", profileChild, fsErr("EACCES", "permission denied"));
    assert.throws(() => readProfileJsonIfExists(profileChild, "profile"), /Failed to read profile file.*permission denied/);

    hook("lstatSync", profileChild, fsErr("ENOTDIR", "not a directory"));
    assert.equal(resolveRealContainedPath(worktree, profileChild, { label: "child" }), path.join(fs.realpathSync(worktree), "not-a-dir", "profile.json"));
    hook("lstatSync", profileChild, fsErr("EACCES", "denied lstat"));
    assert.throws(() => resolveRealContainedPath(worktree, profileChild, { label: "child" }), (e) => e.code === "EACCES");

    hook("lstatSync", themeMd, fsErr("ENOTDIR", "not a directory"));
    assert.throws(() => importLocalThemeFile(worktree, themeMd), /Local theme file not found:/);
    hook("lstatSync", themeMd, fsErr("EACCES", "denied md"));
    assert.throws(() => importLocalThemeFile(worktree, themeMd), (e) => e.code === "EACCES");

    hook("lstatSync", installedPath, fsErr("ENOTDIR", "not a directory"));
    assert.equal(getInstalledTheme(worktree, "demo"), null);
    hook("lstatSync", installedPath, fsErr("EACCES", "denied theme"));
    assert.throws(() => getInstalledTheme(worktree, "demo"), (e) => e.code === "EACCES");
  } finally {
    fs.openSync = origOpenSync;
    fs.lstatSync = origLstatSync;
  }
});
