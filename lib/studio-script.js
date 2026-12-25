import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { formatMediaUrl, resolveSafeMediaFile } from "./studio-media.js";
import { buildSegmentWavFilename } from "./voiceover-helpers.js";

function resolveSafeAudioUrl(workspaceRoot, rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) return null;
  try {
    const safe = resolveSafeMediaFile(workspaceRoot, rawPath);
    return safe.isAudio ? formatMediaUrl(safe.relativePath, safe.mtimeMs, safe.sizeBytes) : null;
  } catch {
    return null;
  }
}

function isInsideDir(parentDir, childPath) {
  const parentResolved = path.resolve(parentDir);
  const childResolved = path.resolve(childPath);
  const parentNorm = process.platform === "win32" ? parentResolved.toLowerCase() : parentResolved;
  const childNorm = process.platform === "win32" ? childResolved.toLowerCase() : childResolved;
  const prefix = parentNorm.endsWith(path.sep) ? parentNorm : parentNorm + path.sep;
  return childNorm.startsWith(prefix);
}

const MAX_CAPTIONS_PREVIEW_BYTES = 64 * 1024;

function readCaptionsPreview(vctDir, rawCaptionsPath) {
  const candidates = [];
  if (typeof rawCaptionsPath === "string" && rawCaptionsPath.trim()) {
    const resolved = path.isAbsolute(rawCaptionsPath.trim())
      ? path.resolve(rawCaptionsPath.trim())
      : path.resolve(vctDir, rawCaptionsPath.trim().replace(/^\.vct[\\/]/i, ""));
    candidates.push(resolved);
  }
  candidates.push(path.join(vctDir, "voiceover", "captions.srt"));

  for (const candidate of candidates) {
    if (!isInsideDir(vctDir, candidate) || !fs.existsSync(candidate)) continue;
    try {
      const realVct = fs.realpathSync(vctDir);
      const realFile = fs.realpathSync(candidate);
      if (!isInsideDir(realVct, realFile)) continue;
      const stat = fs.statSync(realFile);
      if (!stat.isFile() || stat.size === 0) continue;
      const bytesToRead = Math.min(stat.size, MAX_CAPTIONS_PREVIEW_BYTES);
      const buf = Buffer.alloc(bytesToRead);
      const fd = fs.openSync(realFile, "r");
      try {
        fs.readSync(fd, buf, 0, bytesToRead, 0);
      } finally {
        fs.closeSync(fd);
      }
      const raw = buf.toString("utf8");
      const lines = raw.split(/\r?\n/).slice(0, 40).join("\n").trim();
      return lines.length > 2000 ? `${lines.slice(0, 2000)}\n...` : lines;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Collect script beats/WPM/staleness and Higgs Audio v3 voiceover manifest/audio URLs for Studio.
 */
export function collectScriptAndVoiceoverSection({
  store,
  vctDir,
  workspaceRoot,
  brand = null,
  profile = null,
  config = {}
} = {}) {
  const scriptDiskPath = path.join(vctDir, "script.json");
  let scriptDoc = null;
  let scriptSource = null;
  let scriptUpdatedAt = null;
  let scriptError = null;

  if (fs.existsSync(scriptDiskPath)) {
    try {
      scriptDoc = readJsonObjectStrict(scriptDiskPath, "script");
      scriptSource = "workspace-file";
      scriptUpdatedAt = fs.statSync(scriptDiskPath).mtime.toISOString();
    } catch (err) {
      scriptError = err.message;
    }
  } else if (store && typeof store.getProjectScript === "function") {
    try {
      const entry = store.getProjectScript(workspaceRoot);
      if (entry?.script) {
        scriptDoc = entry.script;
        scriptSource = entry.source || "sqlite";
        scriptUpdatedAt = entry.updatedAt || null;
      }
    } catch (err) {
      scriptError = err.message;
    }
  }

  const manifestPath = path.join(vctDir, "voiceover", "manifest.json");
  let manifest = null;
  let voiceoverError = null;
  if (fs.existsSync(manifestPath)) {
    try {
      manifest = readJsonObjectStrict(manifestPath, "voiceover manifest");
    } catch (err) {
      voiceoverError = err.message;
    }
  }

  const voSegById = new Map();
  const rawVoSegments = Array.isArray(manifest?.segments) ? manifest.segments : [];
  const voSegments = rawVoSegments.map((seg, idx) => {
    const segIndex = seg?.index ?? idx + 1;
    const segId = typeof seg?.id === "string" && seg.id.trim() ? seg.id.trim() : `seg_${String(segIndex).padStart(2, "0")}`;
    const fallbackRel = `voiceover/segments/${buildSegmentWavFilename(segId)}`;
    const audioUrl =
      resolveSafeAudioUrl(workspaceRoot, seg?.audioPath) ||
      resolveSafeAudioUrl(workspaceRoot, fallbackRel);
    const entry = {
      id: segId,
      index: segIndex,
      title: seg?.title || `Segment ${segIndex}`,
      startSec: seg?.startSec ?? null,
      endSec: seg?.endSec ?? null,
      durationSec: seg?.durationSec ?? null,
      pauseAfterMs: seg?.pauseAfterMs ?? null,
      cached: Boolean(seg?.cached),
      audioUrl
    };
    voSegById.set(segId, entry);
    return entry;
  });

  const rawBeats = Array.isArray(scriptDoc?.segments) ? scriptDoc.segments : [];
  const beats = rawBeats.map((seg, idx) => {
    const segIndex = seg?.index ?? idx + 1;
    const segId = typeof seg?.id === "string" && seg.id.trim() ? seg.id.trim() : `seg_${String(segIndex).padStart(2, "0")}`;
    const matchedVo = voSegById.get(segId) || null;
    return {
      index: segIndex,
      id: segId,
      title: seg?.title || `Segment ${segIndex}`,
      text: typeof seg?.text === "string" ? seg.text : "",
      visualCue: typeof seg?.visualCue === "string" ? seg.visualCue : "",
      shotKind: seg?.shotKind || "scene",
      wordCount: seg?.wordCount ?? 0,
      estimatedDurationSec: seg?.estimatedDurationSec ?? null,
      actualDurationSec: matchedVo?.durationSec ?? null,
      startSec: matchedVo?.startSec ?? seg?.startSec ?? null,
      endSec: matchedVo?.endSec ?? seg?.endSec ?? null,
      pauseAfterMs: seg?.pauseAfterMs ?? null,
      stale: Boolean(seg?.stale),
      cached: matchedVo ? matchedVo.cached : null,
      audioUrl: matchedVo?.audioUrl || null
    };
  });

  const staleCount = beats.filter((b) => b.stale).length;
  const masterAudioUrl =
    resolveSafeAudioUrl(workspaceRoot, manifest?.voiceoverPath) ||
    resolveSafeAudioUrl(workspaceRoot, "voiceover/voiceover.wav");
  const captionsPreview = readCaptionsPreview(vctDir, manifest?.captionsPath);

  const brandScript =
    profile?.editorial?.script && typeof profile.editorial.script === "object"
      ? profile.editorial.script
      : brand?.script && typeof brand.script === "object"
        ? brand.script
        : {};
  const brandVo =
    profile?.editorial?.voiceover && typeof profile.editorial.voiceover === "object"
      ? profile.editorial.voiceover
      : brand?.voiceover && typeof brand.voiceover === "object"
        ? brand.voiceover
        : {};
  const profileTargetLufs = profile?.format?.targetLufs ?? brand?.targetLufs ?? brand?.voiceover?.targetLufs ?? -16;
  const cloningRefAudio =
    typeof brandVo.referenceAudio === "string" && brandVo.referenceAudio.trim()
      ? brandVo.referenceAudio.trim()
      : null;
  const cloningRefAudioName = cloningRefAudio ? path.basename(cloningRefAudio) : null;
  const cloningRefText =
    typeof brandVo.referenceText === "string" && brandVo.referenceText.trim()
      ? brandVo.referenceText.trim()
      : null;

  return {
    script: {
      exists: Boolean(scriptDoc),
      error: scriptError,
      source: scriptSource,
      updatedAt: scriptDoc?.updatedAt || scriptUpdatedAt,
      title: scriptDoc?.title || null,
      targetAudience: scriptDoc?.targetAudience || brandScript.targetAudience || "end-users",
      language: scriptDoc?.language || brandScript.language || null,
      targetWpm: scriptDoc?.targetWpm ?? brandScript.targetWpm ?? null,
      segmentCount: beats.length,
      totalWordCount: scriptDoc?.totalWordCount ?? 0,
      totalDurationSec: scriptDoc?.totalDurationSec ?? 0,
      staleCount,
      warnings: Array.isArray(scriptDoc?.analysis?.warnings) ? scriptDoc.analysis.warnings : [],
      beats,
      segments: beats
    },
    voiceover: {
      exists: Boolean(manifest || masterAudioUrl),
      error: voiceoverError,
      updatedAt: manifest?.updatedAt || null,
      quantization: manifest?.quantization || brandVo.quantization || config?.ttsQuantization || "auto",
      backend: manifest?.backend || brandVo.backend || config?.ttsBackend || "auto",
      speed: manifest?.speed ?? brandVo.speed ?? 1.0,
      targetLufs: manifest?.targetLufs ?? profileTargetLufs,
      sampleRate: manifest?.sampleRate ?? null,
      totalDurationSec: manifest?.totalDurationSec ?? null,
      masterAudioUrl,
      captionsPreview,
      cloning: {
        enabled: Boolean(cloningRefAudio && cloningRefText),
        hasReferenceAudio: Boolean(cloningRefAudio),
        voiceName: brandVo.voiceName || null,
        referenceAudio: cloningRefAudioName,
        referenceText: cloningRefText
      },
      segments: voSegments
    }
  };
}
