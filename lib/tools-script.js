import fs from "node:fs";
import path from "node:path";
import { readJsonObjectStrict } from "./config.js";
import { resolveActiveVideoPaths } from "./library-paths.js";
import { analyzeScript } from "./research.js";
import {
  DEFAULT_TARGET_AUDIENCE,
  buildScriptDocument,
  getAudienceProfile,
  markSegmentStale,
  normalizeLanguageCode,
  normalizeScriptSegment,
  normalizeTargetAudience,
  recalculateScriptTimeline,
  scriptToStoryboardShots,
  validateTargetWpm
} from "./script.js";
import { assertHubAction } from "./tool-action-guard.js";
import { resolveSeriesChainIds } from "./tools-brand-axes.js";
import { saveStoryboardShots } from "./tools-media.js";

const TIMELINE_ACTION_MAP = Object.freeze({
  timeline_resolve: "resolve",
  align_words: "align_words",
  caption_chunks: "caption_chunks"
});

export const SCRIPT_ACTIONS = Object.freeze([
  "get",
  "save",
  "patch_segment",
  "to_storyboard",
  ...Object.keys(TIMELINE_ACTION_MAP)
]);

const PATCHABLE_SEGMENT_FIELDS = [
  "title",
  "text",
  "visualCue",
  "shotKind",
  "pauseAfterMs",
  "pronunciationHints"
];

function isPlainObject(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function resolveProfileScriptSettings(profileEntry, targetWpmOverride, targetAudienceOverride, languageOverride) {
  const editorialScript = profileEntry?.profile?.editorial?.script || {};
  const editorialVoiceover = profileEntry?.profile?.editorial?.voiceover || {};
  const wpm = validateTargetWpm(
    targetWpmOverride !== undefined && targetWpmOverride !== null
      ? targetWpmOverride
      : editorialScript.targetWpm ?? 150
  );
  const targetAudience = normalizeTargetAudience(
    targetAudienceOverride !== undefined && targetAudienceOverride !== null
      ? targetAudienceOverride
      : editorialScript.targetAudience ?? DEFAULT_TARGET_AUDIENCE,
    "vct_script targetAudience"
  );
  const language = normalizeLanguageCode(
    languageOverride !== undefined && languageOverride !== null
      ? languageOverride
      : editorialScript.language ?? null,
    "vct_script language"
  );
  const defaultPauseMs =
    typeof editorialVoiceover.pauseBetweenSegmentsMs === "number" &&
    Number.isFinite(editorialVoiceover.pauseBetweenSegmentsMs)
      ? editorialVoiceover.pauseBetweenSegmentsMs
      : 250;
  const forbiddenPhrases = Array.isArray(editorialScript.forbiddenPhrases)
    ? editorialScript.forbiddenPhrases
    : [];
  return { wpm, targetAudience, language, defaultPauseMs, forbiddenPhrases };
}

function resolveTargetSegmentIndex(segments, { segmentId = null, index = null } = {}) {
  if (segmentId !== null && segmentId !== undefined) {
    if (typeof segmentId !== "string" || !segmentId.trim()) {
      throw new TypeError("vct_script patch_segment segmentId must be a non-empty string");
    }
    const cleanId = segmentId.trim();
    const foundIdx = segments.findIndex((seg) => seg.id === cleanId);
    if (foundIdx === -1) {
      throw new Error(`Script segment "${cleanId}" not found`);
    }
    return foundIdx;
  }

  if (index !== null && index !== undefined) {
    if (typeof index !== "number" || !Number.isSafeInteger(index) || index < 1 || index > segments.length) {
      throw new TypeError(`vct_script patch_segment index must be a 1-based integer between 1 and ${segments.length}`);
    }
    return index - 1;
  }

  throw new TypeError("vct_script action='patch_segment' requires segmentId or 1-based index");
}

function extractSegmentPatchFields({ patch = null, ...topLevel } = {}) {
  if (patch !== null && patch !== undefined && !isPlainObject(patch)) {
    throw new TypeError("vct_script patch must be a plain object");
  }
  const source = patch || {};
  const updates = {};
  for (const field of PATCHABLE_SEGMENT_FIELDS) {
    if (Object.hasOwn(source, field) && source[field] !== undefined) {
      updates[field] = source[field];
    } else if (Object.hasOwn(topLevel, field) && topLevel[field] !== undefined) {
      updates[field] = topLevel[field];
    }
  }
  if (Object.keys(updates).length === 0) {
    throw new TypeError(
      `vct_script action='patch_segment' requires at least one field to update (${PATCHABLE_SEGMENT_FIELDS.join(", ")})`
    );
  }
  return updates;
}

function resolveEffectiveProfileOrBase(targetStore, cwd, { seriesId, videoId }) {
  const baseEntry = targetStore.loadProfile(cwd);
  const pointer = targetStore.readWorkspacePointer(cwd);
  if (baseEntry?.profile && (pointer || seriesId || videoId)) {
    const eff = targetStore.resolveEffectiveProfile(cwd, { seriesId, videoId });
    return {
      profile: eff.profile,
      provenance: eff.provenance,
      seriesId: eff.series?.id ?? seriesId ?? null,
      videoId: eff.video?.id ?? videoId ?? null,
      paths: eff.paths || null
    };
  }
  const paths = resolveActiveVideoPaths(cwd, { seriesId, videoId });
  return {
    profile: baseEntry?.profile || null,
    provenance: null,
    seriesId: seriesId ?? paths.seriesId,
    videoId: videoId ?? paths.videoId,
    paths
  };
}

/**
 * Create the consolidated `vct_script` MCP tool handler (script authoring and timeline/caption resolution).
 */
export function createScriptTools({ store, readStore = null, getCwd, getSessionId, timelineHandler = null }) {
  const roStore = readStore || store;
  return {
    async vct_script({
      action = undefined,
      seriesId = null,
      videoId = null,
      title = undefined,
      segments = null,
      notes = undefined,
      targetWpm = undefined,
      targetAudience = undefined,
      language = undefined,
      segmentId = null,
      index = null,
      patch = null,
      syncVoiceoverDurations = true,
      ...rest
    } = {}) {
      const resolvedAction = assertHubAction("vct_script", action, SCRIPT_ACTIONS);
      if (Object.hasOwn(TIMELINE_ACTION_MAP, resolvedAction)) {
        if (typeof timelineHandler !== "function") {
          throw new Error(`vct_script action='${resolvedAction}' requires timelineHandler`);
        }
        const timelineRes = await timelineHandler({
          ...rest,
          seriesId,
          videoId,
          action: TIMELINE_ACTION_MAP[resolvedAction]
        });
        return timelineRes && typeof timelineRes === "object"
          ? { ...timelineRes, action: resolvedAction }
          : timelineRes;
      }
      action = resolvedAction;
      const start = Date.now();
      const cwd = getCwd();
      const sessionId = getSessionId();

      if (action === "get") {
        const profileEntry = resolveEffectiveProfileOrBase(roStore, cwd, { seriesId, videoId });
        const scriptEntry = roStore.getProjectScript(cwd, { seriesId: profileEntry.seriesId, videoId: profileEntry.videoId });
        const seriesChain = profileEntry.seriesId ? resolveSeriesChainIds(roStore, cwd, profileEntry.seriesId) : null;
        const learnedRules = roStore.listLearnedRules({
          scope: "all",
          worktree: cwd,
          ...(profileEntry.seriesId ? { seriesId: profileEntry.seriesId, seriesChain } : {}),
          limit: 50
        });
        const scriptRules = learnedRules.filter((r) => r.category === "script");
        const resolvedAudience = normalizeTargetAudience(
          scriptEntry?.script?.targetAudience ?? profileEntry?.profile?.editorial?.script?.targetAudience ?? DEFAULT_TARGET_AUDIENCE
        );
        const resolvedLanguage = normalizeLanguageCode(
          scriptEntry?.script?.language ?? profileEntry?.profile?.editorial?.script?.language ?? null
        );

        return {
          action,
          worktree: path.resolve(cwd),
          seriesId: scriptEntry?.seriesId ?? profileEntry.seriesId,
          videoId: scriptEntry?.videoId ?? profileEntry.videoId,
          scriptPath: scriptEntry?.scriptPath ?? profileEntry.paths?.scriptPath ?? null,
          exists: Boolean(scriptEntry),
          source: scriptEntry?.source || null,
          script: scriptEntry?.script || null,
          updatedAt: scriptEntry?.updatedAt || null,
          targetAudience: resolvedAudience,
          language: resolvedLanguage,
          audienceProfile: getAudienceProfile(resolvedAudience),
          editorialScript: profileEntry?.profile?.editorial?.script || null,
          editorialVoiceover: profileEntry?.profile?.editorial?.voiceover || null,
          scriptRules,
          learnedRules
        };
      }

      if (action === "save") {
        store.ensureLibraryInitialized(cwd);
        const profileEntry = resolveEffectiveProfileOrBase(store, cwd, { seriesId, videoId });
        const existingEntry = store.getProjectScript(cwd, { seriesId: profileEntry.seriesId, videoId: profileEntry.videoId });
        const existingScript = existingEntry?.script || null;
        const {
          wpm,
          targetAudience: resolvedAudience,
          language: resolvedLanguage,
          defaultPauseMs,
          forbiddenPhrases
        } = resolveProfileScriptSettings(
          profileEntry,
          targetWpm,
          targetAudience ?? existingScript?.targetAudience,
          language ?? existingScript?.language
        );

        const resolvedTitle =
          title !== undefined && title !== null ? title : existingScript?.title || "Untitled Video Script";
        const resolvedNotes =
          notes !== undefined && notes !== null ? notes : existingScript?.notes || "";

        const scriptDoc = buildScriptDocument({
          title: resolvedTitle,
          segments,
          targetWpm: wpm,
          targetAudience: resolvedAudience,
          language: resolvedLanguage,
          defaultPauseMs,
          notes: resolvedNotes,
          existingScript,
          analysis: null
        });

        const fullText = scriptDoc.segments.map((s) => s.text).join("\n\n");
        const analysis = analyzeScript(fullText, {
          wpm: scriptDoc.targetWpm,
          forbiddenPhrases,
          targetAudience: resolvedAudience,
          language: resolvedLanguage
        });
        scriptDoc.analysis = analysis;

        const saved = store.setProjectScript(cwd, scriptDoc, {
          writeFiles: true,
          seriesId: profileEntry.seriesId,
          videoId: profileEntry.videoId
        });
        store.recordJob({
          sessionId,
          worktree: cwd,
          seriesId: saved.seriesId,
          videoId: saved.videoId,
          tool: "vct_script",
          status: "ok",
          outputPath: saved.scriptPath,
          durationMs: Date.now() - start,
          metadata: {
            action: "save",
            targetAudience: resolvedAudience,
            language: resolvedLanguage,
            segmentCount: scriptDoc.segmentCount,
            totalWordCount: scriptDoc.totalWordCount,
            totalDurationSec: scriptDoc.totalDurationSec
          }
        });

        return { action, ...saved, analysis };
      }

      if (action === "patch_segment") {
        store.ensureLibraryInitialized(cwd);
        const profileEntry = resolveEffectiveProfileOrBase(store, cwd, { seriesId, videoId });
        const existingEntry = store.getProjectScript(cwd, { seriesId: profileEntry.seriesId, videoId: profileEntry.videoId });
        if (!existingEntry?.script || !Array.isArray(existingEntry.script.segments) || existingEntry.script.segments.length === 0) {
          throw new Error("No saved project script found. Run vct_script({ action: 'save', segments: [...] }) first.");
        }

        const existingScript = existingEntry.script;
        const {
          wpm,
          targetAudience: resolvedAudience,
          language: resolvedLanguage,
          defaultPauseMs,
          forbiddenPhrases
        } = resolveProfileScriptSettings(
          profileEntry,
          targetWpm ?? existingScript.targetWpm,
          targetAudience ?? existingScript.targetAudience,
          language ?? existingScript.language
        );

        const targetIdx = resolveTargetSegmentIndex(existingScript.segments, { segmentId, index });
        const updates = extractSegmentPatchFields({ patch, ...rest, ...(title !== undefined ? { title } : {}) });
        const currentSeg = existingScript.segments[targetIdx];
        const mergedInput = {
          ...currentSeg,
          ...updates,
          id: currentSeg.id
        };

        const patchedSeg = markSegmentStale(
          normalizeScriptSegment(mergedInput, targetIdx, {
            defaultPauseMs,
            targetWpm: wpm,
            language: resolvedLanguage,
            forceStale: true
          }),
          { stale: true }
        );

        const nextSegments = existingScript.segments.map((seg, i) => (i === targetIdx ? patchedSeg : { ...seg }));
        const timeline = recalculateScriptTimeline(nextSegments, { targetWpm: wpm, language: resolvedLanguage });
        const fullText = timeline.segments.map((s) => s.text).join("\n\n");
        const analysis = analyzeScript(fullText, {
          wpm,
          forbiddenPhrases,
          targetAudience: resolvedAudience,
          language: resolvedLanguage
        });

        const updatedDoc = {
          ...existingScript,
          version: existingScript.version || 1,
          targetWpm: wpm,
          targetAudience: resolvedAudience,
          language: resolvedLanguage,
          segmentCount: timeline.segments.length,
          totalWordCount: timeline.totalWordCount,
          totalDurationSec: timeline.totalDurationSec,
          updatedAt: new Date().toISOString(),
          analysis,
          segments: timeline.segments
        };

        const saved = store.setProjectScript(cwd, updatedDoc, {
          writeFiles: true,
          seriesId: profileEntry.seriesId,
          videoId: profileEntry.videoId
        });
        store.recordJob({
          sessionId,
          worktree: cwd,
          seriesId: saved.seriesId,
          videoId: saved.videoId,
          tool: "vct_script",
          status: "ok",
          outputPath: saved.scriptPath,
          durationMs: Date.now() - start,
          metadata: {
            action: "patch_segment",
            patchedSegmentId: patchedSeg.id,
            totalDurationSec: updatedDoc.totalDurationSec
          }
        });

        return {
          action,
          patchedSegmentId: patchedSeg.id,
          ...saved,
          analysis
        };
      }

      if (action === "to_storyboard") {
        store.ensureLibraryInitialized(cwd);
        const profileEntry = resolveEffectiveProfileOrBase(store, cwd, { seriesId, videoId });
        const existingEntry = store.getProjectScript(cwd, { seriesId: profileEntry.seriesId, videoId: profileEntry.videoId });
        if (!existingEntry?.script || !Array.isArray(existingEntry.script.segments) || existingEntry.script.segments.length === 0) {
          throw new Error("No saved project script found. Run vct_script({ action: 'save', segments: [...] }) first.");
        }

        const videoPaths = profileEntry.paths || resolveActiveVideoPaths(cwd, { seriesId: profileEntry.seriesId, videoId: profileEntry.videoId });
        const manifestPath = path.join(videoPaths.voiceoverDir, "manifest.json");
        let voiceoverManifest = null;
        if (syncVoiceoverDurations !== false && fs.existsSync(manifestPath)) {
          voiceoverManifest = readJsonObjectStrict(manifestPath, "voiceover manifest");
        }

        const shots = scriptToStoryboardShots(existingEntry.script, voiceoverManifest);
        const savedStoryboard = saveStoryboardShots({
          store,
          cwd,
          sessionId,
          seriesId: profileEntry.seriesId,
          videoId: profileEntry.videoId,
          shots,
          tool: "vct_script",
          startMs: start
        });

        return {
          action,
          ...savedStoryboard,
          usedVoiceoverManifest: Boolean(voiceoverManifest)
        };
      }

      throw new TypeError(
        `Unsupported vct_script action "${action}". Expected one of: ${SCRIPT_ACTIONS.join(", ")}.`
      );
    }
  };
}
