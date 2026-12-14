import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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

function collectInstalledFontNames() {
  const dirs =
    process.platform === "win32"
      ? [
          "C:\\Windows\\Fonts",
          path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "Microsoft", "Windows", "Fonts")
        ]
      : process.platform === "darwin"
        ? ["/System/Library/Fonts", "/Library/Fonts", path.join(os.homedir(), "Library", "Fonts")]
        : ["/usr/share/fonts", "/usr/local/share/fonts", path.join(os.homedir(), ".local", "share", "fonts")];

  const found = [];
  const walk = (dir, depth = 0) => {
    if (depth > 3 || !fs.existsSync(dir)) return;
    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full, depth + 1);
        else if (/\.(ttf|otf|ttc|woff2?)$/i.test(entry.name)) {
          found.push(entry.name.toLowerCase().replace(/[^a-z0-9]+/g, ""));
        }
      }
    } catch {
      // Ignore unreadable font folders
    }
  };
  for (const d of dirs) walk(d);
  return found;
}

function isFontResolvable(fontFamily, installedCompact, entryHtmlText = "") {
  const clean = String(fontFamily || "").trim();
  if (!clean) return true;
  const lower = clean.toLowerCase();
  if (SYSTEM_GENERIC_FONTS.has(lower)) return true;
  if (entryHtmlText && entryHtmlText.toLowerCase().includes(lower)) {
    if (/@font-face|fonts\.googleapis\.com/i.test(entryHtmlText)) return true;
  }
  const compact = lower.replace(/[^a-z0-9]+/g, "");
  return installedCompact.some((fname) => fname.includes(compact));
}

function readJsonOptional(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

/**
 * Run deterministic pre-render sanity checks: fonts, assets, stale segments, and duration caps.
 */
export function runPreflight({
  cwd = process.cwd(),
  entry = null,
  brandPath = null,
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

  const resolvedBrandPath = brandPath ? path.resolve(root, brandPath) : path.join(root, ".vct", "brand-design-system.json");
  const resolvedScriptPath = scriptPath ? path.resolve(root, scriptPath) : path.join(root, ".vct", "script.json");
  const resolvedSbPath = storyboardPath ? path.resolve(root, storyboardPath) : path.join(root, ".vct", "storyboard.json");

  const brand = readJsonOptional(resolvedBrandPath);
  const script = readJsonOptional(resolvedScriptPath);
  const storyboard = readJsonOptional(resolvedSbPath);

  // 1. Entry & extra assets
  let entryText = "";
  if (entry && !/^https?:\/\//i.test(entry)) {
    const resolvedEntry = path.resolve(root, entry);
    if (!fs.existsSync(resolvedEntry)) {
      errors.push(`Render entry not found: ${resolvedEntry}`);
    } else {
      checks.push({ name: "entry", ok: true, detail: resolvedEntry });
      if (/\.html?$/i.test(resolvedEntry)) {
        entryText = fs.readFileSync(resolvedEntry, "utf8");
        const cssPath = path.join(path.dirname(resolvedEntry), "styles.css");
        if (fs.existsSync(cssPath)) entryText += "\n" + fs.readFileSync(cssPath, "utf8");
      }
    }
  }
  for (const asset of [audioPath, ...extraAssets].filter(Boolean)) {
    const abs = path.resolve(root, asset);
    if (!fs.existsSync(abs) || fs.statSync(abs).size === 0) {
      errors.push(`Referenced asset missing or empty: ${abs}`);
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

  // 3. Optional duration ceiling (enforced only when explicitly requested via maxDurationSec or brand.maxDurationSec)
  const effectiveMax =
    Number.isFinite(Number(maxDurationSec)) && Number(maxDurationSec) > 0
      ? Number(maxDurationSec)
      : Number.isFinite(Number(brand?.maxDurationSec)) && Number(brand.maxDurationSec) > 0
        ? Number(brand.maxDurationSec)
        : null;
  const totalDur = Number(
    storyboard?.totalDurationSec ??
      storyboard?.timeline?.totalDurationSec ??
      script?.totalDurationSec ??
      NaN
  );
  if (effectiveMax !== null && Number.isFinite(totalDur)) {
    if (totalDur > effectiveMax) {
      errors.push(`Total duration ${totalDur.toFixed(2)}s exceeds ceiling ${effectiveMax}s.`);
    }
    checks.push({ name: "duration_budget", ok: totalDur <= effectiveMax, detail: `${totalDur.toFixed(2)}s / ${effectiveMax}s` });
  }

  // 4. Font availability check (prevents silent fallback to Arial/Times)
  const declaredFonts = brand?.fonts ? Object.values(brand.fonts).filter((f) => typeof f === "string" && f.trim()) : [];
  if (declaredFonts.length > 0) {
    const installed = collectInstalledFontNames();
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
