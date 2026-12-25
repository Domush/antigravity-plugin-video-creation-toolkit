import fs from "node:fs";
import path from "node:path";
import { resolveSeriesPaths } from "./library-paths.js";
import {
  computeSegmentTextHash, markSegmentStale, recalculateScriptTimeline, renderScriptMarkdown
} from "./script.js";
import { normalizeWorktree } from "./store-schema.js";
import {
  buildStudioAxesPayload, buildStudioFontFaceCss, getStudioThemesCatalog, installStudioTheme,
  resolveActiveThemeFonts, resolveStudioFontFile, resolveVoiceAuditionFile, sanitizeVoiceCatalog,
  updateWorkspaceProfile
} from "./studio-brand-actions.js";
import {
  createLibraryActionHandlers, normalizeBrandScope, normalizeRuleScope,
  parseLibraryBool, resolveStudioVideoContext
} from "./studio-library-actions.js";
import { createRuleActionHandlers } from "./studio-rules-actions.js";
import { MediaSecurityError } from "./studio-state.js";
import { atomicWriteFile } from "./theme-fonts.js";
import { getVoiceProfile } from "./voice-library.js";

const VALID_DECISIONS = new Set(["approved", "rejected", "pending"]);
const VALID_NOTE_CATEGORIES = new Set(["layout", "pacing", "audio", "copy", "style", "general"]);
const MAX_SIG_DIR_FILES = 64;
const MAX_JOB_LOG_BYTES = 256 * 1024;
const VIDEO_LOG_REL_RE = /^\.vct[\\/]series[\\/][a-z0-9][a-z0-9-]{0,63}[\\/]videos[\\/][a-z0-9][a-z0-9-]{0,63}[\\/]logs[\\/]/i;
const LEGACY_LOG_REL_RE = /^\.vct[\\/]logs[\\/]/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,63}$/i;
const isIgnorableFsError = (err) => err?.code === "ENOENT" || err?.code === "ENOTDIR";

const writeJsonAtomic = (filePath, data) => {
  const abs = path.resolve(filePath);
  atomicWriteFile(abs, JSON.stringify(data, null, 2) + "\n");
  return abs;
};

function readJsonStrictOrFallback(filePath, fallback, label) {
  if (!fs.existsSync(filePath)) return fallback;
  let raw;
  try {
    raw = fs.readFileSync(filePath, "utf8");
  } catch (err) {
    throw new MediaSecurityError(`Failed to read ${label}: ${err.message}`, 500);
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    throw new MediaSecurityError(`Malformed JSON in ${label}: ${err.message}`, 409);
  }
}

function isInsideDir(parentDir, childPath) {
  const p = process.platform === "win32" ? path.resolve(parentDir).toLowerCase() : path.resolve(parentDir);
  const c = process.platform === "win32" ? path.resolve(childPath).toLowerCase() : path.resolve(childPath);
  const prefix = p.endsWith(path.sep) ? p : p + path.sep;
  return c.startsWith(prefix);
}

function assertWorkspace(workspaceRoot) {
  if (!workspaceRoot || typeof workspaceRoot !== "string") {
    throw new MediaSecurityError("No active project workspace is open", 400);
  }
  return path.resolve(workspaceRoot);
}

/**
 * Persist an Approve / Reject / Pending decision into the target video's `media-review.json`.
 */
export function updateMediaReviewDecision({ workspaceRoot, store = null, seriesId = null, videoId = null, id, status, notes = null } = {}) {
  const ctx = resolveStudioVideoContext({ workspaceRoot, store, seriesId, videoId });
  const cleanId = typeof id === "string" ? id.trim() : "";
  const cleanStatus = typeof status === "string" ? status.trim().toLowerCase() : "";
  if (!cleanId) throw new MediaSecurityError("Media review decision requires a non-empty item id", 400);
  if (!VALID_DECISIONS.has(cleanStatus)) {
    throw new MediaSecurityError(`Invalid status "${status}". Expected approved, rejected, or pending.`, 400);
  }
  const manifestPath = ctx.paths.mediaReviewPath;
  const relLabel = `${ctx.paths.relativeVideoDir}/media-review.json`;
  const existing = readJsonStrictOrFallback(manifestPath, { version: 1, items: [] }, relLabel);
  if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
    throw new MediaSecurityError(`Malformed ${relLabel}: expected JSON object`, 409);
  }
  const items = Array.isArray(existing?.items) ? [...existing.items] : [];
  const idx = items.findIndex((item) => item && String(item.id) === cleanId);
  const now = new Date().toISOString();

  if (idx >= 0) {
    items[idx] = { ...items[idx], status: cleanStatus, decidedAt: now, ...(typeof notes === "string" ? { notes: notes.trim() } : {}) };
  } else {
    items.push({
      id: cleanId, label: cleanId, kind: cleanId.endsWith(".html") ? "html" : "image",
      status: cleanStatus, decidedAt: now, ...(typeof notes === "string" && notes.trim() ? { notes: notes.trim() } : {})
    });
  }
  writeJsonAtomic(manifestPath, { ...existing, updatedAt: now, items });
  return { ok: true, id: cleanId, status: cleanStatus, seriesId: ctx.seriesId, videoId: ctx.videoId, manifestPath };
}

/**
 * Read persisted timestamped revision notes from the target video's `review-notes.json`.
 */
export function readReviewNotes(workspaceRoot, { store = null, seriesId = null, videoId = null } = {}) {
  if (!workspaceRoot) return [];
  const ctx = resolveStudioVideoContext({ workspaceRoot, store, seriesId, videoId });
  const doc = readJsonStrictOrFallback(ctx.paths.reviewNotesPath, null, `${ctx.paths.relativeVideoDir}/review-notes.json`);
  const items = Array.isArray(doc?.items) ? doc.items : Array.isArray(doc) ? doc : [];
  return items
    .filter((n) => n && typeof n.text === "string" && n.text.trim())
    .sort((a, b) => (Number(a.timeSec) || 0) - (Number(b.timeSec) || 0));
}

export function addReviewNote({ workspaceRoot, store = null, seriesId = null, videoId = null, timeSec = 0, timecode = "0:00", category = "layout", text, shotId = null } = {}) {
  const ctx = resolveStudioVideoContext({ workspaceRoot, store, seriesId, videoId });
  const cleanText = typeof text === "string" ? text.trim() : "";
  if (!cleanText) throw new MediaSecurityError("Review note text must be non-empty", 400);
  const cleanCat = VALID_NOTE_CATEGORIES.has(String(category || "").toLowerCase()) ? String(category).toLowerCase() : "general";
  const cleanSec = Number.isFinite(Number(timeSec)) && Number(timeSec) >= 0 ? Math.round(Number(timeSec) * 100) / 100 : 0;
  const items = readReviewNotes(ctx.root, { store, seriesId: ctx.seriesId, videoId: ctx.videoId });
  const entry = {
    id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timeSec: cleanSec, timecode: String(timecode || "0:00").trim(), category: cleanCat,
    text: cleanText, ...(shotId ? { shotId: String(shotId) } : {}),
    promoted: false, createdAt: new Date().toISOString()
  };
  items.push(entry);
  items.sort((a, b) => (Number(a.timeSec) || 0) - (Number(b.timeSec) || 0));
  writeJsonAtomic(ctx.paths.reviewNotesPath, { version: 1, updatedAt: new Date().toISOString(), items });
  return { ok: true, seriesId: ctx.seriesId, videoId: ctx.videoId, note: entry, items };
}

export function deleteReviewNote({ workspaceRoot, store = null, seriesId = null, videoId = null, id } = {}) {
  const ctx = resolveStudioVideoContext({ workspaceRoot, store, seriesId, videoId });
  const cleanId = typeof id === "string" ? id.trim() : "";
  if (!cleanId) throw new MediaSecurityError("Note id is required", 400);
  const items = readReviewNotes(ctx.root, { store, seriesId: ctx.seriesId, videoId: ctx.videoId }).filter((n) => n.id !== cleanId);
  writeJsonAtomic(ctx.paths.reviewNotesPath, { version: 1, updatedAt: new Date().toISOString(), items });
  return { ok: true, seriesId: ctx.seriesId, videoId: ctx.videoId, id: cleanId, items };
}

/**
 * Promote a timestamped note into a persistent learned editing rule (`global`, `project`, or `series`).
 */
export function promoteNoteToRule({ workspaceRoot, store = null, seriesId = null, videoId = null, id, scope = "project" } = {}) {
  const ctx = resolveStudioVideoContext({ workspaceRoot, store, seriesId, videoId });
  const cleanId = typeof id === "string" ? id.trim() : "";
  if (!cleanId) throw new MediaSecurityError("Review note id is required", 400);
  const cleanScope = normalizeRuleScope(scope);
  const targetSeriesId = cleanScope === "series" ? (seriesId || ctx.seriesId) : null;
  if (!store || typeof store.addLearnedRule !== "function") {
    throw new MediaSecurityError("Workspace store is unavailable for promoting learned rules", 500);
  }
  const items = readReviewNotes(ctx.root, { store, seriesId: ctx.seriesId, videoId: ctx.videoId });
  const note = items.find((n) => n.id === cleanId);
  if (!note) throw new MediaSecurityError(`Review note "${cleanId}" not found`, 404);

  store.addLearnedRule({
    worktree: ctx.root, scope: cleanScope, seriesId: targetSeriesId,
    category: note.category || "general", timestampRef: note.timecode || null, ruleText: note.text
  });

  note.promoted = true;
  note.promotedScope = cleanScope;
  if (targetSeriesId) note.promotedSeriesId = targetSeriesId;
  writeJsonAtomic(ctx.paths.reviewNotesPath, { version: 1, updatedAt: new Date().toISOString(), items });
  return { ok: true, id: cleanId, scope: cleanScope, seriesId: targetSeriesId, videoId: ctx.videoId, items };
}

/**
 * Inline patch for a single script segment in the target video; marks ONLY that segment stale.
 */
export function patchScriptSegmentInline({ workspaceRoot, store = null, seriesId = null, videoId = null, segmentId, text, visualCue = undefined, pauseAfterMs = undefined } = {}) {
  const ctx = resolveStudioVideoContext({ workspaceRoot, store, seriesId, videoId });
  const cleanId = typeof segmentId === "string" ? segmentId.trim() : "";
  if (!cleanId) throw new MediaSecurityError("segmentId is required", 400);
  const scriptPath = ctx.paths.scriptPath;
  let scriptDoc = null;
  if (typeof store?.getProjectScript === "function") {
    try {
      scriptDoc = store.getProjectScript(ctx.root, { seriesId: ctx.seriesId, videoId: ctx.videoId })?.script || null;
    } catch (err) {
      if (err instanceof MediaSecurityError) throw err;
      if (err instanceof SyntaxError || /^(?:Malformed|Invalid) script/i.test(err?.message || "")) {
        throw new MediaSecurityError(err.message, 409);
      }
      throw err;
    }
  }
  if (!scriptDoc) scriptDoc = readJsonStrictOrFallback(scriptPath, null, `${ctx.paths.relativeVideoDir}/script.json`);
  if (!scriptDoc || !Array.isArray(scriptDoc.segments)) {
    throw new MediaSecurityError(`No script.json found for video "${ctx.videoId}"`, 404);
  }

  let found = false;
  const nextSegments = scriptDoc.segments.map((seg) => {
    if (seg.id !== cleanId) return { ...seg };
    found = true;
    const nextText = typeof text === "string" && text.trim() ? text.trim() : seg.text;
    const nextCue = visualCue !== undefined ? String(visualCue || "").trim() : seg.visualCue;
    const nextPause = pauseAfterMs !== undefined && Number.isFinite(Number(pauseAfterMs)) && Number(pauseAfterMs) >= 0
      ? Math.round(Number(pauseAfterMs)) : seg.pauseAfterMs;
    const nextHash = computeSegmentTextHash({ text: nextText, pronunciationHints: seg.pronunciationHints || {} });
    const patched = { ...seg, text: nextText, visualCue: nextCue, pauseAfterMs: nextPause, textHash: nextHash };
    return nextText !== seg.text ? markSegmentStale(patched, { stale: true }) : patched;
  });
  if (!found) throw new MediaSecurityError(`Script segment "${cleanId}" not found`, 404);

  const timeline = recalculateScriptTimeline(nextSegments, { targetWpm: scriptDoc.targetWpm ?? 150 });
  const updatedDoc = {
    ...scriptDoc, segmentCount: timeline.segments.length, totalWordCount: timeline.totalWordCount,
    totalDurationSec: timeline.totalDurationSec, updatedAt: new Date().toISOString(), segments: timeline.segments
  };
  if (store && typeof store.setProjectScript === "function") {
    store.setProjectScript(ctx.root, updatedDoc, { writeFiles: true, seriesId: ctx.seriesId, videoId: ctx.videoId });
  } else {
    writeJsonAtomic(scriptPath, updatedDoc);
    atomicWriteFile(ctx.paths.scriptMarkdownPath, renderScriptMarkdown(updatedDoc));
  }
  return { ok: true, seriesId: ctx.seriesId, videoId: ctx.videoId, segmentId: cleanId, totalDurationSec: updatedDoc.totalDurationSec, totalWordCount: updatedDoc.totalWordCount };
}

/** Safely tail a job log file confined to a video's `logs/` directory (or legacy `.vct/logs/`). */
export function readJobLogTail({ workspaceRoot, store = null, seriesId = null, videoId = null, logPath = "", maxBytes = 16384 } = {}) {
  const root = assertWorkspace(workspaceRoot);
  const raw = typeof logPath === "string" ? logPath.trim() : "";
  if (!raw) throw new MediaSecurityError("logPath is required", 400);
  if (path.isAbsolute(raw)) throw new MediaSecurityError("Log path must be workspace-relative inside logs/", 403);
  if (raw.split(/[\\/]+/).some((seg) => seg === "..")) throw new MediaSecurityError("Path traversal segments ('..') are forbidden", 403);

  const candidate = path.resolve(root, raw);
  const allowedDirs = [];
  if (VIDEO_LOG_REL_RE.test(raw)) {
    const parts = raw.split(/[\\/]+/);
    allowedDirs.push(path.resolve(root, parts[0], parts[1], parts[2], parts[3], parts[4], parts[5]));
  } else if (LEGACY_LOG_REL_RE.test(raw)) {
    allowedDirs.push(path.resolve(root, ".vct", "logs"));
  } else {
    const ctx = resolveStudioVideoContext({ workspaceRoot: root, store, seriesId, videoId });
    allowedDirs.push(ctx.paths.logsDir, path.resolve(root, ".vct", "logs"));
  }
  const matchedDir = allowedDirs.find((dir) => isInsideDir(dir, candidate));
  if (!matchedDir) throw new MediaSecurityError("Log path must reside inside a video logs/ directory or .vct/logs/", 403);
  if (!fs.existsSync(matchedDir) || !fs.existsSync(candidate)) throw new MediaSecurityError("Job log file not found", 404);
  const realRoot = fs.realpathSync(root);
  const realMatchedDir = fs.realpathSync(matchedDir);
  if (!isInsideDir(realRoot, realMatchedDir)) {
    throw new MediaSecurityError("Logs directory escapes workspace root", 403);
  }
  const realCandidate = fs.realpathSync(candidate);
  if (!isInsideDir(realMatchedDir, realCandidate)) {
    throw new MediaSecurityError("Log path escapes allowed logs directory", 403);
  }
  const stat = fs.statSync(realCandidate);
  if (!stat.isFile()) throw new MediaSecurityError("Job log file not found", 404);
  const requested = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0 ? Math.floor(Number(maxBytes)) : 16384;
  const bytesToRead = Math.min(stat.size, Math.min(MAX_JOB_LOG_BYTES, Math.max(1024, requested)));
  const buf = Buffer.alloc(bytesToRead);
  const fd = fs.openSync(realCandidate, "r");
  try { fs.readSync(fd, buf, 0, bytesToRead, Math.max(0, stat.size - bytesToRead)); } finally { fs.closeSync(fd); }
  return { ok: true, logPath: path.relative(realRoot, realCandidate).replace(/\\/g, "/"), sizeBytes: stat.size, truncated: stat.size > bytesToRead, content: buf.toString("utf8") };
}

/** Cancel a running/queued async pipeline job strictly scoped to `workspaceRoot`. */
export function cancelWorkspaceJob({ workspaceRoot, store = null, jobId } = {}) {
  const root = assertWorkspace(workspaceRoot);
  const numericId = Number(jobId);
  if (!Number.isSafeInteger(numericId) || numericId <= 0) throw new MediaSecurityError("A valid positive numeric jobId is required", 400);
  if (!store || typeof store.getJob !== "function") throw new MediaSecurityError("Workspace store is unavailable", 500);
  const job = store.getJob(numericId);
  if (!job) throw new MediaSecurityError(`Job ${numericId} not found`, 404);
  if (!job.worktree || normalizeWorktree(job.worktree) !== normalizeWorktree(root)) {
    throw new MediaSecurityError("Job does not belong to the active workspace", 403);
  }
  if (job.status !== "running" && job.status !== "queued") {
    throw new MediaSecurityError(`Job ${numericId} is not active (status: ${job.status})`, 409);
  }
  const targetPid = Number.isSafeInteger(Number(job.pid)) && Number(job.pid) > 1 ? Number(job.pid) : null;
  let signalled = false;
  if (targetPid && targetPid !== process.pid) {
    try { process.kill(targetPid, "SIGTERM"); signalled = true; }
    catch (err) { if (err?.code !== "ESRCH") throw new MediaSecurityError(`Failed to cancel PID ${targetPid}: ${err.message}`, 500); }
  }
  if (typeof store.updateJob === "function") {
    store.updateJob(numericId, { status: "cancelled", stage: "cancelled", metadata: { error: "Cancelled from Video Creation Studio" } });
  } else if (typeof store.updateJobStatus === "function") {
    store.updateJobStatus(numericId, "cancelled", { error: "Cancelled from Video Creation Studio" });
  }
  return { ok: true, jobId: numericId, pid: targetPid, signalled };
}

/** Select a voice profile for workspace base, series override, or video override (`editorial.voiceover`). */
export function selectWorkspaceVoice({ workspaceRoot, store = null, scope = "workspace", seriesId = null, videoId = null, voiceId, env = process.env } = {}) {
  const root = assertWorkspace(workspaceRoot);
  const cleanScope = normalizeBrandScope(scope);
  const voice = getVoiceProfile(voiceId, { env });
  if (!voice) throw new MediaSecurityError(`Voice profile "${voiceId}" not found`, 404);
  const nextRefAudio = voice.ready ? voice.referenceAudio : null;
  const nextRefText = voice.ready ? voice.referenceText : null;
  const saved = updateWorkspaceProfile({
    workspaceRoot: root, store, scope: cleanScope, seriesId, videoId,
    axis: "editorial", patch: { voiceover: { voiceName: voice.id, referenceAudio: nextRefAudio, referenceText: nextRefText } }
  });
  return {
    ok: true, voiceId: voice.id, ready: voice.ready,
    scope: saved.scope, seriesId: saved.seriesId, videoId: saved.videoId,
    profile: saved.profile, provenance: saved.provenance, updatedAt: saved.updatedAt
  };
}

function statDirContentsSignature(root, dirPath) {
  try {
    const st = fs.statSync(dirPath);
    if (!st.isDirectory()) return `${path.relative(root, dirPath)}:${Math.round(st.mtimeMs)}:${st.size}`;
    const names = fs.readdirSync(dirPath).sort().slice(0, MAX_SIG_DIR_FILES);
    const parts = names.map((name) => {
      try {
        const fst = fs.statSync(path.join(dirPath, name));
        return `${name}:${Math.round(fst.mtimeMs)}:${fst.size}`;
      } catch (err) {
        if (!isIgnorableFsError(err)) console.warn(`[vct studio] stat failed for ${name}: ${err.message}`);
        return `${name}:0`;
      }
    });
    return `${path.relative(root, dirPath)}[${parts.join(",")}]`;
  } catch (err) {
    if (!isIgnorableFsError(err)) console.warn(`[vct studio] dir stat failed for ${path.relative(root, dirPath)}: ${err.message}`);
    return `${path.relative(root, dirPath)}:0`;
  }
}

function statFileSig(label, absPath) {
  try {
    const st = fs.statSync(absPath);
    return `${label}:${Math.round(st.mtimeMs)}:${st.size}`;
  } catch (err) {
    if (!isIgnorableFsError(err)) console.warn(`[vct studio] file stat failed for ${label}: ${err.message}`);
    return `${label}:0`;
  }
}

function collectSeriesChainSignatures(root, startSeriesId) {
  const sigs = [];
  const visited = new Set();
  let cur = typeof startSeriesId === "string" ? startSeriesId.trim() : null;
  while (cur && SLUG_RE.test(cur) && !visited.has(cur) && visited.size < 16) {
    visited.add(cur);
    const sp = resolveSeriesPaths(root, cur);
    sigs.push(statFileSig(`series.json:${cur}`, sp.seriesJsonPath), statFileSig(`series.rules:${cur}`, sp.learnedRulesPath));
    let parent = null;
    try {
      const doc = JSON.parse(fs.readFileSync(sp.seriesJsonPath, "utf8"));
      if (typeof doc?.extends === "string" && doc.extends.trim()) parent = doc.extends.trim();
    } catch (err) {
      if (!isIgnorableFsError(err)) console.warn(`[vct studio] failed reading series chain ${cur}: ${err.message}`);
    }
    cur = parent;
  }
  return sigs;
}

/**
 * Compute a lightweight mtime signature across `.vct/workspace.json`, active series/video files, and shared assets for SSE.
 */
export function computeWorkspaceMtimeSignature(workspaceRoot) {
  if (!workspaceRoot) return "waiting";
  const root = path.resolve(workspaceRoot);
  const vctDir = path.join(root, ".vct");
  if (!fs.existsSync(vctDir)) return "empty";
  const files = ["vct.db", "vct.db-wal", "workspace.json", "profile.json", "LEARNED_RULES.md"]
    .map((rel) => statFileSig(rel, path.join(vctDir, rel)));
  const dirs = [path.join(vctDir, "themes"), path.join(root, "assets", "fonts")];
  try {
    const ctx = resolveStudioVideoContext({ workspaceRoot: root });
    files.push(
      ...collectSeriesChainSignatures(root, ctx.seriesId),
      statFileSig("video.json", ctx.paths.videoJsonPath),
      statFileSig("script.json", ctx.paths.scriptPath),
      statFileSig("storyboard.json", ctx.paths.storyboardPath),
      statFileSig("media-review.json", ctx.paths.mediaReviewPath),
      statFileSig("review-notes.json", ctx.paths.reviewNotesPath),
      statFileSig("vo.manifest", path.join(ctx.paths.voiceoverDir, "manifest.json"))
    );
    dirs.push(ctx.paths.rendersDir, ctx.paths.logsDir);
  } catch (err) {
    if (!isIgnorableFsError(err)) console.warn(`[vct studio] signature context fallback: ${err.message}`);
  }
  return [...files, ...dirs.map((dirPath) => statDirContentsSignature(root, dirPath))].join("|");
}

/**
 * Build bound Studio handler functions for write-back actions, library CRUD, 3-way profile scope, themes, fonts, logs, voices, and SSE.
 */
export function createStudioActionHandlers({ resolveWorkspace, getStoreForWorkspace, getGlobalStore = null, env = process.env }) {
  const safeStore = (ws) => (ws && fs.existsSync(path.join(ws, ".vct")) ? getStoreForWorkspace(ws) : null);
  const libraryHandlers = createLibraryActionHandlers({ resolveWorkspace, getStoreForWorkspace });
  const ruleHandlers = createRuleActionHandlers({ resolveWorkspace, getStoreForWorkspace, getGlobalStore });
  return {
    ...libraryHandlers,
    ...ruleHandlers,
    postMediaReviewDecision: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return updateMediaReviewDecision({ workspaceRoot, store: safeStore(workspaceRoot), seriesId: params.seriesId, videoId: params.videoId, id: params.id, status: params.status, notes: params.notes });
    },
    getReviewNotes: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return { ok: true, items: readReviewNotes(workspaceRoot, { store: safeStore(workspaceRoot), seriesId: params.seriesId, videoId: params.videoId }) };
    },
    postReviewNote: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return addReviewNote({ workspaceRoot, store: safeStore(workspaceRoot), ...params });
    },
    postDeleteReviewNote: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return deleteReviewNote({ workspaceRoot, store: safeStore(workspaceRoot), seriesId: params.seriesId, videoId: params.videoId, id: params.id });
    },
    postPromoteReviewNote: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return promoteNoteToRule({ workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null, seriesId: params.seriesId, videoId: params.videoId, id: params.id, scope: params.scope });
    },
    postPatchScriptSegment: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return patchScriptSegmentInline({ workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null, ...params });
    },
    getJobLogs: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return readJobLogTail({ workspaceRoot, store: safeStore(workspaceRoot), seriesId: params.seriesId, videoId: params.videoId, logPath: params.logPath || params.path, maxBytes: params.maxBytes });
    },
    postCancelJob: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return cancelWorkspaceJob({ workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null, jobId: params.jobId });
    },
    getVoices: () => ({ ok: true, items: sanitizeVoiceCatalog(env) }),
    postSelectVoice: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return selectWorkspaceVoice({
        workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null,
        scope: params.scope || "workspace", seriesId: params.seriesId || null, videoId: params.videoId || null,
        voiceId: params.voiceId, env
      });
    },
    getAxes: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return buildStudioAxesPayload({
        workspaceRoot, store: safeStore(workspaceRoot), env,
        scope: params.scope || "workspace", seriesId: params.seriesId || null, videoId: params.videoId || null,
        workspaceParam: params.workspace || null, token: params.token || env.ANTIGRAVITY_SIDECAR_UI_TOKEN || null
      });
    },
    postProfileUpdate: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return updateWorkspaceProfile({
        workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null,
        scope: params.scope || "workspace", seriesId: params.seriesId || null, videoId: params.videoId || null,
        resetAxis: params.resetAxis || null, resetField: params.resetField || null,
        bundleId: params.bundleId, axis: params.axis, presetId: params.presetId, patch: params.patch,
        replace: parseLibraryBool(params.replace, false), profile: params.profile, name: params.name,
        workspaceParam: params.workspace || null, token: params.token || env.ANTIGRAVITY_SIDECAR_UI_TOKEN || null
      });
    },
    getThemesCatalog: (params = {}) =>
      getStudioThemesCatalog({ source: params.source, query: params.query || params.q, forceRefresh: parseLibraryBool(params.forceRefresh, false) }),
    postThemesInstall: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return installStudioTheme({
        workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null,
        scope: params.scope || "workspace", seriesId: params.seriesId || null, videoId: params.videoId || null,
        source: params.source, slug: params.slug, localFilePath: params.localFilePath,
        fontMode: params.fontMode || "download", allowLowConfidence: parseLibraryBool(params.allowLowConfidence, false),
        overrides: params.overrides || null, activate: parseLibraryBool(params.activate, true),
        forceRefresh: parseLibraryBool(params.forceRefresh, false),
        workspaceParam: params.workspace || null, token: params.token || env.ANTIGRAVITY_SIDECAR_UI_TOKEN || null
      });
    },
    postThemeFontsResolve: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return resolveActiveThemeFonts({
        workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null,
        scope: params.scope || "workspace", seriesId: params.seriesId || null, videoId: params.videoId || null,
        fontMode: params.fontMode || "download",
        workspaceParam: params.workspace || null, token: params.token || env.ANTIGRAVITY_SIDECAR_UI_TOKEN || null
      });
    },
    getFontsCss: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return buildStudioFontFaceCss({
        workspaceRoot, store: safeStore(workspaceRoot),
        seriesId: params.seriesId || null, videoId: params.videoId || null,
        workspaceParam: params.workspace || null, token: params.token || env.ANTIGRAVITY_SIDECAR_UI_TOKEN || null
      });
    },
    resolveFontAsset: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return resolveStudioFontFile({ workspaceRoot, filename: params.filename || params.file });
    },
    resolveVoiceAudition: (params = {}) => resolveVoiceAuditionFile({ voiceId: params.voiceId || params.id, env }),
    getWorkspaceSignature: (params = {}) => computeWorkspaceMtimeSignature(resolveWorkspace(params.workspace))
  };
}
