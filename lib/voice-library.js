import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readWavInfo } from "./media-audio.js";

const DEFAULT_CATALOG_PATH = path.resolve(import.meta.dirname, "..", "presets", "voices", "catalog.json");

function sanitizeVoiceId(raw) {
  const clean = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!clean) throw new TypeError("Voice profile id must contain alphanumeric characters.");
  return clean;
}

export function getGlobalVoicesDir(env = process.env) {
  const custom = typeof env?.VCT_VOICES_DIR === "string" && env.VCT_VOICES_DIR.trim();
  if (custom) return path.resolve(custom);
  const home = env?.USERPROFILE || env?.HOME || os.homedir();
  return path.join(home, ".vct", "voices");
}

export function loadBuiltinVoiceCatalog(catalogPath = DEFAULT_CATALOG_PATH) {
  if (!fs.existsSync(catalogPath)) return [];
  const parsed = JSON.parse(fs.readFileSync(catalogPath, "utf8"));
  return Array.isArray(parsed?.voices) ? parsed.voices : [];
}

function inspectProfileDir(dirPath, fallbackMeta = null) {
  const profileJson = path.join(dirPath, "profile.json");
  const refWav = path.join(dirPath, "reference.wav");
  const auditionWav = path.join(dirPath, "audition.wav");
  let meta = fallbackMeta ? { ...fallbackMeta } : {};
  if (fs.existsSync(profileJson)) {
    try {
      meta = { ...meta, ...JSON.parse(fs.readFileSync(profileJson, "utf8")) };
    } catch {
      // Ignore malformed profile metadata
    }
  }
  const hasRefWav = fs.existsSync(refWav) && fs.statSync(refWav).size > 44;
  const hasRefText = typeof meta.referenceText === "string" && meta.referenceText.trim().length > 0;
  const hasAudition = fs.existsSync(auditionWav) && fs.statSync(auditionWav).size > 44;
  const wavInfo = hasRefWav ? readWavInfo(refWav) : null;
  return {
    id: meta.id || path.basename(dirPath),
    name: meta.name || meta.id || path.basename(dirPath),
    archetype: meta.archetype || "custom",
    tone: meta.tone || "",
    recommendedWpm: meta.recommendedWpm ?? 150,
    recommendedLufs: meta.recommendedLufs ?? -14,
    tags: Array.isArray(meta.tags) ? meta.tags : [],
    auditionText: meta.auditionText || "Testing voice clarity, pacing, and natural rhythm.",
    source: fallbackMeta ? "preset" : "custom",
    ready: Boolean(hasRefWav && hasRefText),
    referenceAudio: hasRefWav ? refWav : null,
    referenceText: hasRefText ? meta.referenceText.trim() : null,
    referenceDurationSec: wavInfo?.durationSec ?? null,
    auditionPath: hasAudition ? auditionWav : null
  };
}

/**
 * List all built-in voice presets merged with global custom profiles from ~/.vct/voices/.
 */
export function listVoiceProfiles({ env = process.env, catalogPath = DEFAULT_CATALOG_PATH } = {}) {
  const voicesDir = getGlobalVoicesDir(env);
  const builtins = loadBuiltinVoiceCatalog(catalogPath);
  const byId = new Map();

  for (const preset of builtins) {
    const dir = path.join(voicesDir, preset.id);
    const inspected = fs.existsSync(dir)
      ? inspectProfileDir(dir, preset)
      : {
          ...preset,
          source: "preset",
          ready: false,
          referenceAudio: null,
          referenceText: null,
          referenceDurationSec: null,
          auditionPath: null
        };
    byId.set(preset.id, inspected);
  }

  if (fs.existsSync(voicesDir)) {
    for (const entry of fs.readdirSync(voicesDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || byId.has(entry.name)) continue;
      byId.set(entry.name, inspectProfileDir(path.join(voicesDir, entry.name), null));
    }
  }

  return Array.from(byId.values()).sort((a, b) => Number(b.ready) - Number(a.ready) || a.name.localeCompare(b.name));
}

/**
 * Resolve a voice profile by ID. Returns null if not found.
 */
export function getVoiceProfile(voiceId, opts = {}) {
  if (typeof voiceId !== "string" || !voiceId.trim()) return null;
  const target = voiceId.trim().toLowerCase();
  return listVoiceProfiles(opts).find((v) => v.id.toLowerCase() === target) || null;
}

/**
 * Save or update a global reusable voice profile in ~/.vct/voices/<id>/
 * by copying a clean reference WAV and storing its verbatim transcript.
 */
export function saveVoiceProfile({
  id,
  name = null,
  referenceAudio,
  referenceText,
  tone = "",
  archetype = "custom",
  recommendedWpm = 150,
  recommendedLufs = -14,
  tags = [],
  auditionText = null,
  env = process.env
} = {}) {
  const cleanId = sanitizeVoiceId(id);
  const resolvedRef = path.resolve(String(referenceAudio || ""));
  if (!fs.existsSync(resolvedRef) || !fs.statSync(resolvedRef).isFile()) {
    throw new Error(`Reference WAV file not found: ${resolvedRef}`);
  }
  const cleanText = String(referenceText || "").trim();
  if (!cleanText) {
    throw new TypeError("saveVoiceProfile requires a non-empty verbatim referenceText transcript.");
  }

  const profileDir = path.join(getGlobalVoicesDir(env), cleanId);
  fs.mkdirSync(profileDir, { recursive: true });
  const destWav = path.join(profileDir, "reference.wav");
  if (path.resolve(destWav) !== resolvedRef) {
    fs.copyFileSync(resolvedRef, destWav);
  }

  const existingCatalog = loadBuiltinVoiceCatalog().find((v) => v.id === cleanId) || {};
  const profileDoc = {
    id: cleanId,
    name: (name && String(name).trim()) || existingCatalog.name || cleanId,
    archetype: existingCatalog.archetype || archetype,
    tone: tone || existingCatalog.tone || "",
    recommendedWpm: Number(recommendedWpm) || existingCatalog.recommendedWpm || 150,
    recommendedLufs: Number(recommendedLufs) || existingCatalog.recommendedLufs || -14,
    tags: Array.isArray(tags) && tags.length > 0 ? tags : existingCatalog.tags || [],
    auditionText: auditionText || existingCatalog.auditionText || cleanText,
    referenceText: cleanText,
    updatedAt: new Date().toISOString()
  };

  fs.writeFileSync(path.join(profileDir, "profile.json"), JSON.stringify(profileDoc, null, 2) + "\n", "utf8");
  return inspectProfileDir(profileDir, existingCatalog.id ? existingCatalog : null);
}

/**
 * Generate an audition WAV for a voice profile via Higgs Audio v3.
 * If lockAsReference is true on an unseeded preset, saves the take as its locked reference.wav
 * so every future episode reuses the exact same consistent voice identity.
 */
export async function auditionVoiceProfile({
  id,
  text = null,
  ttsDaemon,
  config = {},
  lockAsReference = false,
  env = process.env
} = {}) {
  if (!ttsDaemon || typeof ttsDaemon.synthesize !== "function") {
    throw new TypeError("auditionVoiceProfile requires a ttsDaemon with synthesize()");
  }
  const cleanId = sanitizeVoiceId(id);
  const profile = getVoiceProfile(cleanId, { env });
  const sampleText = String(
    text || profile?.auditionText || "Testing voice clarity, natural rhythm, and clean broadcast tone."
  ).trim();
  const profileDir = path.join(getGlobalVoicesDir(env), cleanId);
  fs.mkdirSync(profileDir, { recursive: true });
  const auditionPath = path.join(profileDir, "audition.wav");

  const synthRes = await ttsDaemon.synthesize({
    text: sampleText,
    outputPath: auditionPath,
    speed: 1.0,
    referenceAudio: profile?.ready ? profile.referenceAudio : null,
    referenceText: profile?.ready ? profile.referenceText : null,
    config
  });

  if (lockAsReference) {
    saveVoiceProfile({
      id: cleanId,
      name: profile?.name || cleanId,
      referenceAudio: auditionPath,
      referenceText: sampleText,
      tone: profile?.tone || "",
      env
    });
  }

  return {
    ok: true,
    id: cleanId,
    auditionPath,
    lockedAsReference: Boolean(lockAsReference),
    durationSec: synthRes.durationSec,
    sampleRate: synthRes.sampleRate
  };
}
