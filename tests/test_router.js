import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_PRESETS_DIR,
  clearPresetCache,
  getBundle,
  getBuiltinTheme,
  getEditorial,
  getFormat,
  getMedium,
  getShot,
  listBundles,
  listBuiltinThemes,
  listEditorials,
  listFormats,
  listMediums,
  listShots,
  resolveBundleProfile
} from "../lib/presets.js";
import {
  AXIS_NAMES,
  CAPTION_POSITIONS,
  CAPTION_STYLES,
  FONT_AUDIT_STATUSES,
  MEDIUM_RUNTIMES,
  PROFILE_SCHEMA_VERSION,
  ProfileMigrationError,
  ProfileValidationError,
  THEME_SOURCES,
  validateBundlePointer,
  validateEditorialAxis,
  validateFormatAxis,
  validateMediumAxis,
  validateProfile,
  validateThemeAxis,
  resolveAxisMerge
} from "../lib/profile-schema.js";
import { formatProfileMarkdown, migrateV1ToV2 } from "../lib/profile-migration.js";
import {
  FALLBACK_CHAINS,
  checkEngineAvailability,
  checkMediumRuntimeRequirements,
  recommendRoute
} from "../lib/router.js";

function withTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function copyPresetsDir(destRoot) {
  fs.cpSync(DEFAULT_PRESETS_DIR, destRoot, { recursive: true });
  return destRoot;
}

function makeUnsafeObject(key, value) {
  return JSON.parse(`{"${key}":${JSON.stringify(value)}}`);
}

function makeBaseValidProfile() {
  return resolveBundleProfile("neutral");
}

test("lib/presets.js - 5-axis catalog counts, defensive clones, and lookups", () => {
  const formats = listFormats();
  const themes = listBuiltinThemes();
  const mediums = listMediums();
  const editorials = listEditorials();
  const bundles = listBundles();
  const shots = listShots();

  assert.equal(formats.length, 6);
  assert.equal(themes.length, 5);
  assert.equal(mediums.length, 25);
  assert.equal(editorials.length, 6);
  assert.equal(bundles.length, 6);
  assert.equal(shots.length, 15);

  assert.deepEqual(themes.map((item) => item.id).sort(), [
    "editorial-midnight",
    "neutral-dark",
    "neutral-light",
    "terminal-slate",
    "warm-paper"
  ]);
  assert.deepEqual(
    bundles.map((item) => item.id).sort(),
    ["creator", "dev-technical", "documentary", "neutral", "shorts-vertical", "tech-promo"]
  );

  // Defensive clone guarantee
  const before = formats[0].aspectRatio;
  formats[0].aspectRatio = "99:1";
  assert.equal(getFormat(formats[0].id).aspectRatio, before);

  assert.equal(getFormat("youtube-16x9").resolution, "1920x1080");
  assert.equal(getBuiltinTheme("neutral-dark").source, "builtin");
  assert.equal(getMedium("liquid-glass-ui").fallbackMediumId, "editorial-dark-ui");
  assert.equal(getEditorial("dev-changelog").script.targetAudience, "technical");
  assert.equal(getBundle("dev-technical").editorial, "dev-changelog");
  assert.equal(getShot("browser-tour").category, "shot");
  assert.equal(getFormat("does-not-exist"), null);
  assert.equal(getMedium("does-not-exist"), null);
  assert.equal(getShot("does-not-exist"), null);

  assert.throws(() => getFormat(""), { name: "TypeError" });
  assert.throws(() => listMediums({ engine: "remotion" }), { name: "TypeError" });
  assert.throws(() => listMediums({ runtime: "flash" }), { name: "TypeError" });
  assert.throws(() => listShots({ engine: "invalid" }), { name: "TypeError" });
});

test("lib/presets.js - filtering mediums, editorials, and shots", () => {
  const webgpuMediums = listMediums({ runtime: "webgpu" });
  assert.deepEqual(webgpuMediums.map((m) => m.id), ["liquid-glass-ui"]);

  const blenderMediums = listMediums({ engine: "blender" });
  assert.equal(blenderMediums.some((m) => m.engine === "blender"), true);
  assert.equal(blenderMediums.every((m) => m.engine === "blender" || m.compatibleEngines.includes("blender")), true);

  const taggedMediums = listMediums({ tag: "glass" });
  assert.equal(taggedMediums.some((m) => m.id === "liquid-glass-ui"), true);

  const techEditorials = listEditorials({ audience: "technical" });
  assert.equal(techEditorials.some((e) => e.id === "dev-changelog"), true);

  const glassShots = listShots({ medium: "liquid-glass-ui" });
  assert.equal(glassShots.some((s) => s.id === "browser-tour"), true);
});

test("lib/presets.js - resolveBundleProfile supports overrides and rejects unsafe/invalid keys", () => {
  const resolved = resolveBundleProfile("neutral", {
    name: "Custom Studio",
    activeBundle: "dev-technical",
    format: "square-1x1",
    theme: { colors: { accent: "#38BDF8" } }
  });
  assert.equal(resolved.schemaVersion, PROFILE_SCHEMA_VERSION);
  assert.equal(resolved.name, "Custom Studio");
  assert.equal(resolved.activeBundle, "dev-technical");
  assert.equal(resolved.format.aspectRatio, "1:1");
  assert.equal(resolved.format.resolution, "1080x1080");
  assert.equal(resolved.theme.colors.accent, "#38BDF8");

  assert.throws(
    () => resolveBundleProfile("neutral", { unknownKey: 123 }),
    (err) => err instanceof ProfileValidationError && err.code === "UNKNOWN_OVERRIDE_KEY"
  );
  assert.throws(
    () => resolveBundleProfile("neutral", makeUnsafeObject("__proto__", { polluted: true })),
    (err) => err instanceof ProfileValidationError && err.code === "UNSAFE_KEY"
  );
  assert.throws(
    () => resolveBundleProfile("neutral", { name: "   " }),
    (err) => err instanceof ProfileValidationError && err.code === "INVALID_FIELD" && err.field === "name"
  );
  assert.throws(
    () => resolveBundleProfile("neutral", { activeBundle: "   " }),
    (err) => err instanceof ProfileValidationError && err.code === "INVALID_FIELD" && err.field === "activeBundle"
  );
  assert.throws(
    () => resolveBundleProfile("missing-bundle"),
    (err) => err instanceof ProfileValidationError && err.code === "UNKNOWN_BUNDLE"
  );
  assert.throws(
    () => resolveBundleProfile("neutral", { format: "missing-format" }),
    (err) => err instanceof ProfileValidationError && err.code === "UNKNOWN_PRESET"
  );
  assert.throws(
    () => resolveBundleProfile("neutral", { theme: 42 }),
    (err) => err instanceof ProfileValidationError && err.code === "INVALID_OVERRIDE"
  );
});

test("lib/presets.js - detects missing fallbackMediumId and fallback cycles in catalog", (t) => {
  const dirMissing = copyPresetsDir(path.join(withTempDir(t, "vct-preset-miss-"), "presets"));
  const mPath1 = path.join(dirMissing, "mediums", "liquid-glass-ui.json");
  const m1 = JSON.parse(fs.readFileSync(mPath1, "utf8"));
  m1.fallbackMediumId = "ghost-medium";
  fs.writeFileSync(mPath1, JSON.stringify(m1, null, 2));

  t.after(() => clearPresetCache());
  assert.throws(
    () => listMediums({ presetsDir: dirMissing }),
    (err) => err instanceof ProfileValidationError && err.code === "UNKNOWN_FALLBACK_MEDIUM"
  );

  const dirCycle = copyPresetsDir(path.join(withTempDir(t, "vct-preset-cycle-"), "presets"));
  const aPath = path.join(dirCycle, "mediums", "liquid-glass-ui.json");
  const bPath = path.join(dirCycle, "mediums", "editorial-dark-ui.json");
  const mA = JSON.parse(fs.readFileSync(aPath, "utf8"));
  const mB = JSON.parse(fs.readFileSync(bPath, "utf8"));
  mA.fallbackMediumId = "editorial-dark-ui";
  mB.fallbackMediumId = "liquid-glass-ui";
  fs.writeFileSync(aPath, JSON.stringify(mA, null, 2));
  fs.writeFileSync(bPath, JSON.stringify(mB, null, 2));

  assert.throws(
    () => listMediums({ presetsDir: dirCycle }),
    (err) => err instanceof ProfileValidationError && err.code === "FALLBACK_CYCLE"
  );
});

test("lib/profile-schema.js - exports and strict format/aspectRatio/resolution validation", () => {
  assert.deepEqual(AXIS_NAMES, ["format", "theme", "medium", "editorial"]);
  assert.deepEqual(CAPTION_STYLES, ["none", "clean", "bold-highlight", "karaoke", "boxed"]);
  assert.equal(CAPTION_POSITIONS.includes("safe-lower"), true);
  assert.equal(THEME_SOURCES.includes("awesome-design-md"), true);
  assert.equal(MEDIUM_RUNTIMES.includes("webgpu"), true);
  assert.equal(FONT_AUDIT_STATUSES.includes("downloaded"), true);

  const base = makeBaseValidProfile();
  const normalized = validateFormatAxis({ ...base.format, resolution: "01920X01080" });
  assert.equal(normalized.resolution, "1920x1080");

  const ultrawide = validateFormatAxis({ ...base.format, aspectRatio: "21:9", resolution: "2560x1080" });
  assert.equal(ultrawide.aspectRatio, "21:9");
  assert.equal(ultrawide.resolution, "2560x1080");

  for (const badAr of ["0:0", "16:0", "0:9", "wide", "-16:9"]) {
    assert.throws(
      () => validateFormatAxis({ ...base.format, aspectRatio: badAr }),
      (err) => err instanceof ProfileValidationError && err.field === "aspectRatio"
    );
  }
  assert.throws(
    () => validateFormatAxis({ ...base.format, resolution: "32x32" }),
    (err) => err instanceof ProfileValidationError && err.code === "INVALID_RANGE"
  );
  // Zero-overlap enforcement across axes
  assert.throws(
    () => validateFormatAxis({ ...base.format, colors: {} }),
    (err) => err instanceof ProfileValidationError && err.code === "CROSS_AXIS_OVERLAP"
  );
});

test("lib/profile-schema.js - theme, medium, editorial, and bundle strict validation", () => {
  const base = makeBaseValidProfile();

  // Theme CSS injection, legacy captions.enabled, captions.position enum, fontAudit.notes
  for (const badColor of ["#fff; color:red", "url(https://evil.example/x)", "expression(alert(1))", "@import 'x'", "javascript:1"]) {
    assert.throws(
      () => validateThemeAxis({ ...base.theme, colors: { ...base.theme.colors, accent: badColor } }),
      (err) => err instanceof ProfileValidationError && err.code === "UNSAFE_VALUE"
    );
  }
  assert.throws(
    () => validateThemeAxis({ ...base.theme, captions: { ...base.theme.captions, enabled: false } }),
    (err) => err instanceof ProfileValidationError && err.code === "LEGACY_FIELD"
  );
  assert.throws(
    () => validateThemeAxis({ ...base.theme, captions: { ...base.theme.captions, position: "middle-left" } }),
    (err) => err instanceof ProfileValidationError && err.code === "INVALID_ENUM"
  );
  assert.throws(
    () => validateThemeAxis({
      ...base.theme,
      fontAudit: { status: "pending", missingFonts: [], checkedAt: null, notes: 123 }
    }),
    (err) => err instanceof ProfileValidationError && err.code === "INVALID_TYPE" && err.field === "fontAudit.notes"
  );

  // Medium engine inclusion & self-fallback
  assert.throws(
    () => validateMediumAxis({ ...base.medium, engine: "blender", compatibleEngines: ["hyperframes"] }),
    (err) => err instanceof ProfileValidationError && err.code === "INCONSISTENT_ENGINE"
  );
  assert.throws(
    () => validateMediumAxis({ ...base.medium, id: "self-loop", fallbackMediumId: "self-loop" }),
    (err) => err instanceof ProfileValidationError && err.code === "SELF_FALLBACK"
  );

  // Editorial quantization/backend enums, referenceAudio traversal, cross-axis targetLufs, legacy SFX
  assert.throws(
    () => validateEditorialAxis({
      ...base.editorial,
      voiceover: { ...base.editorial.voiceover, quantization: "q4_k" }
    }),
    (err) => err instanceof ProfileValidationError && err.code === "INVALID_ENUM"
  );
  assert.throws(
    () => validateEditorialAxis({
      ...base.editorial,
      voiceover: { ...base.editorial.voiceover, backend: "cuda" }
    }),
    (err) => err instanceof ProfileValidationError && err.code === "INVALID_ENUM"
  );
  for (const badRef of ["../secret.wav", "audio\\..\\secret.wav", "good.wav\u0000.txt"]) {
    assert.throws(
      () => validateEditorialAxis({
        ...base.editorial,
        voiceover: { ...base.editorial.voiceover, referenceAudio: badRef }
      }),
      (err) => err instanceof ProfileValidationError && err.code === "UNSAFE_PATH"
    );
  }
  assert.throws(
    () => validateEditorialAxis({
      ...base.editorial,
      voiceover: { ...base.editorial.voiceover, targetLufs: -14 }
    }),
    (err) => err instanceof ProfileValidationError && err.code === "CROSS_AXIS_OVERLAP"
  );
  assert.throws(
    () => validateEditorialAxis({
      ...base.editorial,
      sfx: { ...base.editorial.sfx, whooshDb: -12 }
    }),
    (err) => err instanceof ProfileValidationError && err.code === "LEGACY_SFX_KEY"
  );

  // Bundle pointer & validateProfile schemaVersion check
  const bundle = validateBundlePointer(getBundle("neutral"));
  assert.equal(bundle.id, "neutral");
  assert.throws(
    () => validateProfile({ ...base, schemaVersion: 1 }),
    (err) => err instanceof ProfileValidationError && err.code === "INVALID_SCHEMA_VERSION"
  );
});

test("lib/profile-schema.js - resolveAxisMerge blocks __proto__, constructor, prototype", () => {
  const base = makeBaseValidProfile().theme;
  for (const key of ["__proto__", "constructor", "prototype"]) {
    assert.throws(
      () => resolveAxisMerge(base, makeUnsafeObject(key, { x: 1 }), "theme"),
      (err) => err instanceof ProfileValidationError && err.code === "UNSAFE_KEY"
    );
    assert.throws(
      () => resolveAxisMerge(base, { colors: makeUnsafeObject(key, "#000000") }, "theme"),
      (err) => err instanceof ProfileValidationError && err.code === "UNSAFE_KEY"
    );
  }
  assert.throws(
    () => resolveAxisMerge(base, {}, "nonexistent"),
    (err) => err instanceof ProfileValidationError && err.code === "UNKNOWN_AXIS"
  );
});

test("lib/profile-migration.js - aspect defaults, fallback precedence, captions, SFX Math.max, strict rejections", () => {
  const sq = migrateV1ToV2({ name: "Square", aspectRatio: "1:1" });
  assert.equal(sq.format.resolution, "1080x1080");
  assert.equal(sq.format.targetLufs, -16);

  const ultra = migrateV1ToV2({ name: "Cinema", aspectRatio: "21:9" });
  assert.equal(ultra.format.resolution, "2560x1080");
  assert.equal(ultra.format.targetLufs, -16);

  // Explicit v1 values beat fallback*; captions.enabled: false wins over captions.style; Math.max SFX reduction
  const merged = migrateV1ToV2(
    {
      schemaVersion: 1,
      id: "creator",
      name: "Explicit Brand",
      aspectRatio: "4:5",
      fps: 60,
      colors: { accent: "#FF5500" },
      captions: { enabled: false, style: "karaoke", maxWordsPerLine: 3 },
      sfx: { whooshDb: -20, riserDb: -11, popDb: -24, uiSnapDb: -9, confirmDb: -15, hitDb: -13 },
      script: { targetWpm: 165, forbiddenPhrases: ["  synergy  "] },
      activeEngine: "blender"
    },
    {
      fallbackFormat: { fps: 24, targetLufs: -20 },
      fallbackTheme: { colors: { accent: "#0000FF" } },
      fallbackEditorial: { script: { targetWpm: 120 } }
    }
  );

  assert.equal(merged.activeBundle, "creator");
  assert.equal(merged.format.resolution, "1080x1350");
  assert.equal(merged.format.fps, 60);
  assert.equal(merged.format.targetLufs, -20);
  assert.equal(merged.theme.colors.accent, "#FF5500");
  assert.equal(merged.theme.captions.style, "none");
  assert.equal(merged.theme.captions.maxWordsPerLine, 3);
  assert.equal(merged.editorial.sfx.transitionDb, -11);
  assert.equal(merged.editorial.sfx.accentDb, -9);
  assert.equal(merged.editorial.script.targetWpm, 165);
  assert.deepEqual(merged.editorial.script.forbiddenPhrases, ["synergy"]);
  assert.equal(merged.medium.engine, "blender");

  const md = formatProfileMarkdown(merged);
  assert.equal(md.includes("# Creative Profile: Explicit Brand"), true);
  assert.equal(md.includes("2560x1080"), false);
  assert.equal(md.includes("1080x1350"), true);

  // Strict migration rejections
  assert.throws(
    () => migrateV1ToV2({ schemaVersion: 2 }),
    (err) => err instanceof ProfileMigrationError && err.code === "ALREADY_V2"
  );
  assert.throws(
    () => migrateV1ToV2({ schemaVersion: 99 }),
    (err) => err instanceof ProfileMigrationError && err.code === "UNSUPPORTED_SCHEMA_VERSION"
  );
  assert.throws(
    () => migrateV1ToV2({ activeEngine: "remotion" }),
    (err) => err instanceof ProfileMigrationError && err.code === "INVALID_ENGINE"
  );
  assert.throws(
    () => migrateV1ToV2({ captions: { style: "sparkle" } }),
    (err) => err instanceof ProfileMigrationError && err.code === "INVALID_CAPTIONS"
  );
  assert.throws(
    () => migrateV1ToV2({ script: { forbiddenPhrases: [""] } }),
    (err) => err instanceof ProfileMigrationError && err.code === "INVALID_FORBIDDEN_PHRASES"
  );
  assert.throws(
    () => migrateV1ToV2({ script: { forbiddenPhrases: "not-an-array" } }),
    (err) => err instanceof ProfileMigrationError && err.code === "INVALID_FORBIDDEN_PHRASES"
  );
  assert.throws(
    () => migrateV1ToV2({ sfx: { whooshDb: Number.NaN } }),
    (err) => err instanceof ProfileMigrationError && err.code === "INVALID_SFX"
  );
});

test("lib/router.js - 25 mediums, liquid-glass-ui webgpu warning & fallback, engine chains, and error paths", () => {
  assert.deepEqual(FALLBACK_CHAINS.blender, ["hyperframes", "ffmpeg"]);
  assert.deepEqual(FALLBACK_CHAINS.hyperframes, ["ffmpeg"]);
  assert.deepEqual(FALLBACK_CHAINS.ffmpeg, []);

  const allMediums = listMediums();
  assert.equal(allMediums.length, 25);

  const glass = getMedium("liquid-glass-ui");
  const unmet = checkMediumRuntimeRequirements(glass, { ffmpeg: true, hyperframes: true });
  assert.deepEqual(unmet.unmetRequirements, ["webgpu-browser"]);
  assert.equal(unmet.fallbackMediumId, "editorial-dark-ui");
  assert.equal(unmet.warnings.length, 1);
  assert.equal(unmet.warnings[0].includes("webgpu-browser"), true);

  const met = checkMediumRuntimeRequirements(glass, { ffmpeg: true, hyperframes: true, webgpu: true });
  assert.deepEqual(met.unmetRequirements, []);
  assert.equal(met.fallbackMediumId, null);
  assert.deepEqual(met.warnings, []);

  const glassRoute = recommendRoute({
    contentType: "liquid-glass promo",
    aesthetic: "liquid-glass webgpu",
    availableRuntimes: { ffmpeg: true, hyperframes: true, webgpu: false }
  });
  assert.equal(glassRoute.primaryEngine, "hyperframes");
  assert.equal(glassRoute.primaryMedium.id, "liquid-glass-ui");
  assert.equal(glassRoute.fallbackMediumId, "editorial-dark-ui");
  assert.equal(glassRoute.runtimeWarnings.length, 1);
  assert.equal(glassRoute.matchedMediums.length, 3);
  assert.equal(glassRoute.shotPresets.length, 4);

  const blenderFallback = recommendRoute({
    contentType: "exploded hardware CGI",
    inputs: ["product.blend"],
    availableRuntimes: { blender: false, hyperframes: true, ffmpeg: true }
  });
  assert.equal(blenderFallback.primaryEngine, "blender");
  assert.equal(blenderFallback.runtimeAvailable, false);
  assert.deepEqual(blenderFallback.missingRuntimes, ["blender"]);
  assert.equal(blenderFallback.fallbackEngine, "hyperframes");
  assert.equal(blenderFallback.fallbackAvailable, true);

  const avail = checkEngineAvailability("ffmpeg", { ffmpeg: true });
  assert.equal(avail.available, true);
  assert.deepEqual(avail.missing, []);

  assert.throws(() => checkEngineAvailability("unknown", {}), { name: "TypeError" });
  assert.throws(() => recommendRoute({ aspectRatio: "2:1" }), { name: "TypeError" });
  assert.throws(() => recommendRoute({ contentType: 42 }), { name: "TypeError" });
  assert.throws(() => recommendRoute({ inputs: [123] }), { name: "TypeError" });
});
