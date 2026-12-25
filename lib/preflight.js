import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { LEGACY_BRAND_FILENAME, PROFILE_FILENAME, validateProfile } from "./profile-schema.js";

const SYSTEM_GENERIC_FONTS = new Set([
  "sans-serif",
  "serif",
  "monospace",
  "system-ui",
  "ui-sans-serif",
  "ui-monospace",
  "arial",
  "helvetica",
  "segoe ui",
  "consolas"
]);

const FONT_VARIANT_SUFFIX_RE =
  /^(?:thin|extralight|ultralight|light|regular|roman|book|normal|medium|semibold|demibold|bold|extrabold|ultrabold|black|heavy|italic|oblique|variable|vf|mono|sans|serif|display|text|condensed|compressed|narrow|extended|expanded|\d{3})+$/;

function collectInstalledFontStems() {
  const winFontsDir = path.join(process.env.WINDIR || process.env.SystemRoot || "C:\\Windows", "Fonts");
  const dirs =
    process.platform === "win32"
      ? [
          winFontsDir,
          path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Microsoft", "Windows", "Fonts")
        ]
      : process.platform === "darwin"
        ? ["/System/Library/Fonts", "/Library/Fonts", path.join(os.homedir(), "Library", "Fonts")]
        : ["/usr/share/fonts", "/usr/local/share/fonts", path.join(os.homedir(), ".local", "share", "fonts")];

  const found = [];
  const walk = (dir, depth = 0) => {
    if (depth > 3 || !fs.existsSync(dir)) return;
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch (err) {
      if (err?.code === "EACCES" || err?.code === "EPERM" || err?.code === "ENOENT") {
        return;
      }
      throw err;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full, depth + 1);
      } else if (entry.isFile() && /\.(ttf|otf|ttc|woff2?)$/i.test(entry.name)) {
        const stem = path.basename(entry.name, path.extname(entry.name)).toLowerCase();
        found.push(stem.replace(/[^a-z0-9]+/g, ""));
      }
    }
  };
  for (const d of dirs) walk(d);
  return found;
}

function isFontResolvable(fontFamily, installedStems, entryHtmlText = "") {
  const clean = String(fontFamily || "").trim();
  if (!clean) return true;
  const lower = clean.toLowerCase();
  if (SYSTEM_GENERIC_FONTS.has(lower)) return true;
  if (entryHtmlText && entryHtmlText.toLowerCase().includes(lower)) {
    if (/@font-face|fonts\.googleapis\.com/i.test(entryHtmlText)) return true;
  }
  const compact = lower.replace(/[^a-z0-9]+/g, "");
  return installedStems.some((stem) => {
    if (stem === compact) return true;
    if (!stem.startsWith(compact)) return false;
    return FONT_VARIANT_SUFFIX_RE.test(stem.slice(compact.length));
  });
}

function readJsonStrictOptional(filePath, label, errors) {
  if (!filePath || !fs.existsSync(filePath)) {
    return null;
  }
  try {
    return readJsonObjectStrict(filePath, label);
  } catch (err) {
    errors.push(err.message);
    return null;
  }
}

function loadValidatedProfileForPreflight(root, explicitProfilePath, errors, checks) {
  const resolvedProfilePath = explicitProfilePath
    ? path.resolve(root, explicitProfilePath)
    : path.join(root, ".vct", PROFILE_FILENAME);
  const legacyBrandPath = path.join(root, ".vct", LEGACY_BRAND_FILENAME);

  if (fs.existsSync(resolvedProfilePath)) {
    try {
      const raw = readJsonObjectStrict(resolvedProfilePath, "profile");
      const profile = validateProfile(raw, resolvedProfilePath);
      checks.push({ name: "profile", ok: true, detail: resolvedProfilePath });
      return profile;
    } catch (err) {
      errors.push(`Invalid profile at ${resolvedProfilePath}: ${err.message}`);
      checks.push({ name: "profile", ok: false, detail: err.message });
      return null;
    }
  }

  if (explicitProfilePath) {
    errors.push(`Profile file not found: ${resolvedProfilePath}`);
    checks.push({ name: "profile", ok: false, detail: `not found: ${resolvedProfilePath}` });
    return null;
  }

  if (fs.existsSync(legacyBrandPath)) {
    const msg =
      `Legacy .vct/${LEGACY_BRAND_FILENAME} detected without .vct/${PROFILE_FILENAME}. ` +
      'Run vct_brand(action: "get") or load the workspace profile to perform the non-destructive one-way v1-to-v2 migration before rendering.';
    errors.push(msg);
    checks.push({
      name: "profile_migration",
      ok: false,
      detail: `legacy .vct/${LEGACY_BRAND_FILENAME} pending one-way migration to .vct/${PROFILE_FILENAME}`
    });
    checks.push({
      name: "profile",
      ok: false,
      detail: `missing ${resolvedProfilePath} (legacy backup present)`
    });
  }

  return null;
}

/**
 * Run deterministic pre-render sanity checks: profile schema/migration readiness, fonts, assets, stale segments, and duration caps.
 */
export function runPreflight({
  cwd = process.cwd(),
  entry = null,
  profilePath = null,
  scriptPath = null,
  storyboardPath = null,
  audioPath = null,
  maxDurationSec = null,
  extraAssets = []
} = {}) {
  const root = path.resolve(cwd);
  const errors = [];
  const warnings = [];
  const checks = [];

  const resolvedScriptPath = scriptPath ? path.resolve(root, scriptPath) : path.join(root, ".vct", "script.json");
  const resolvedSbPath = storyboardPath ? path.resolve(root, storyboardPath) : path.join(root, ".vct", "storyboard.json");

  const profile = loadValidatedProfileForPreflight(root, profilePath, errors, checks);
  const script = readJsonStrictOptional(resolvedScriptPath, "script", errors);
  const storyboard = readJsonStrictOptional(resolvedSbPath, "storyboard", errors);

  // 1. Entry & extra assets
  let entryText = "";
  if (entry && !/^https?:\/\//i.test(entry)) {
    const resolvedEntry = path.resolve(root, entry);
    if (!fs.existsSync(resolvedEntry) || !fs.statSync(resolvedEntry).isFile()) {
      errors.push(`Render entry not found or not a file: ${resolvedEntry}`);
    } else {
      checks.push({ name: "entry", ok: true, detail: resolvedEntry });
      if (/\.html?$/i.test(resolvedEntry)) {
        entryText = fs.readFileSync(resolvedEntry, "utf8");
        const cssPath = path.join(path.dirname(resolvedEntry), "styles.css");
        if (fs.existsSync(cssPath) && fs.statSync(cssPath).isFile()) {
          entryText += "\n" + fs.readFileSync(cssPath, "utf8");
        }
      }
    }
  }
  for (const asset of [audioPath, ...extraAssets].filter(Boolean)) {
    const abs = path.resolve(root, asset);
    const stat = fs.existsSync(abs) ? fs.statSync(abs) : null;
    if (!stat || !stat.isFile() || stat.size === 0) {
      errors.push(`Referenced asset missing, not a file, or empty: ${abs}`);
    }
  }

  // 2. Stale script segments
  if (Array.isArray(script?.segments)) {
    const staleIds = script.segments.filter((s) => s.stale).map((s) => s.id);
    if (staleIds.length > 0) {
      warnings.push(`${staleIds.length} script segment(s) are stale and need voiceover re-synthesis: ${staleIds.join(", ")}`);
    }
    checks.push({ name: "script_freshness", ok: staleIds.length === 0, detail: `${staleIds.length} stale` });
  }

  // 3. Optional duration ceiling (enforced only when explicitly requested via maxDurationSec or profile.format.maxDurationSec)
  const profileMaxDuration = profile?.format?.maxDurationSec;
  const effectiveMax =
    maxDurationSec !== null && maxDurationSec !== undefined && Number.isFinite(Number(maxDurationSec)) && Number(maxDurationSec) > 0
      ? Number(maxDurationSec)
      : profileMaxDuration !== null &&
          profileMaxDuration !== undefined &&
          Number.isFinite(Number(profileMaxDuration)) &&
          Number(profileMaxDuration) > 0
        ? Number(profileMaxDuration)
        : null;
  const rawDur =
    storyboard?.totalDurationSec ??
    storyboard?.timeline?.totalDurationSec ??
    script?.totalDurationSec;
  const totalDur =
    rawDur === undefined || rawDur === null || (typeof rawDur === "string" && rawDur.trim() === "")
      ? NaN
      : Number(rawDur);
  if (effectiveMax !== null && Number.isFinite(totalDur)) {
    if (totalDur > effectiveMax) {
      errors.push(`Total duration ${totalDur.toFixed(2)}s exceeds ceiling ${effectiveMax}s.`);
    }
    checks.push({ name: "duration_budget", ok: totalDur <= effectiveMax, detail: `${totalDur.toFixed(2)}s / ${effectiveMax}s` });
  }

  // 4. Font availability check (prevents silent fallback to Arial/Times)
  const declaredFonts = profile?.theme?.fonts
    ? Object.values(profile.theme.fonts).filter((f) => typeof f === "string" && f.trim())
    : [];
  if (declaredFonts.length > 0) {
    const installed = collectInstalledFontStems();
    const missingFonts = [...new Set(declaredFonts)].filter((f) => !isFontResolvable(f, installed, entryText));
    if (missingFonts.length > 0) {
      warnings.push(
        `Declared font(s) not detected locally or via @font-face: ${missingFonts.join(", ")} (headless Chrome may fall back to system fonts).`
      );
    }
    checks.push({
      name: "fonts",
      ok: missingFonts.length === 0,
      detail: missingFonts.length ? `missing: ${missingFonts.join(", ")}` : "all resolved"
    });
  }

  return {
    passed: errors.length === 0,
    errors,
    warnings,
    checks
  };
}
