import fs from "node:fs";
import path from "node:path";
import {
  computeSegmentTextHash,
  markSegmentStale,
  recalculateScriptTimeline,
  renderScriptMarkdown
} from "./script.js";
import { resolveBundleProfile } from "./presets.js";
import { resolveAxisMerge, validateProfile } from "./profile-schema.js";
import { normalizeWorktree } from "./store-schema.js";
import {
  buildStudioAxesPayload,
  buildStudioFontFaceCss,
  getStudioThemesCatalog,
  installStudioTheme,
  resolveActiveThemeFonts,
  resolveStudioFontFile,
  resolveVoiceAuditionFile,
  sanitizeProfileForHttp,
  sanitizeVoiceCatalog,
  updateWorkspaceProfile
} from "./studio-brand-actions.js";
import { MediaSecurityError } from "./studio-state.js";
import { atomicWriteFile } from "./theme-fonts.js";
import { getVoiceProfile } from "./voice-library.js";

const VALID_DECISIONS = new Set(["approved", "rejected", "pending"]);
const VALID_NOTE_CATEGORIES = new Set(["layout", "pacing", "audio", "copy", "style", "general"]);
const MAX_SIG_DIR_FILES = 64;
const MAX_JOB_LOG_BYTES = 256 * 1024;

function parseBool(val, defaultVal = false) {
  if (typeof val === "boolean") return val;
  if (typeof val === "number") return val !== 0;
  if (typeof val === "string") {
    const clean = val.trim().toLowerCase();
    if (clean === "true" || clean === "1" || clean === "yes") return true;
    if (clean === "false" || clean === "0" || clean === "no") return false;
  }
  return defaultVal;
}

function writeJsonAtomic(filePath, data) {
  const abs = path.resolve(filePath);
  atomicWriteFile(abs, JSON.stringify(data, null, 2) + "\n");
  return abs;
}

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
 * Persist an Approve / Reject / Pending decision into .vct/media-review.json.
 */
export function updateMediaReviewDecision({ workspaceRoot, id, status, notes = null } = {}) {
  const root = assertWorkspace(workspaceRoot);
  const cleanId = typeof id === "string" ? id.trim() : "";
  const cleanStatus = typeof status === "string" ? status.trim().toLowerCase() : "";
  if (!cleanId) throw new MediaSecurityError("Media review decision requires a non-empty item id", 400);
  if (!VALID_DECISIONS.has(cleanStatus)) {
    throw new MediaSecurityError(`Invalid status "${status}". Expected approved, rejected, or pending.`, 400);
  }
  const manifestPath = path.join(root, ".vct", "media-review.json");
  const existing = readJsonStrictOrFallback(manifestPath, { version: 1, items: [] }, ".vct/media-review.json");
  if (!existing || typeof existing !== "object" || Array.isArray(existing)) {
    throw new MediaSecurityError("Malformed .vct/media-review.json: expected JSON object", 409);
  }
  const items = Array.isArray(existing?.items) ? [...existing.items] : [];
  const idx = items.findIndex((item) => item && String(item.id) === cleanId);
  const now = new Date().toISOString();

  if (idx >= 0) {
    items[idx] = {
      ...items[idx],
      status: cleanStatus,
      decidedAt: now,
      ...(typeof notes === "string" ? { notes: notes.trim() } : {})
    };
  } else {
    items.push({
      id: cleanId,
      label: cleanId,
      kind: cleanId.endsWith(".html") ? "html" : "image",
      status: cleanStatus,
      decidedAt: now,
      ...(typeof notes === "string" && notes.trim() ? { notes: notes.trim() } : {})
    });
  }

  const nextDoc = {
    ...(existing && typeof existing === "object" && !Array.isArray(existing) ? existing : { version: 1 }),
    updatedAt: now,
    items
  };
  writeJsonAtomic(manifestPath, nextDoc);
  return { ok: true, id: cleanId, status: cleanStatus, manifestPath };
}

/**
 * Read persisted timestamped revision notes from .vct/review-notes.json.
 */
export function readReviewNotes(workspaceRoot) {
  if (!workspaceRoot) return [];
  const notesPath = path.join(path.resolve(workspaceRoot), ".vct", "review-notes.json");
  const doc = readJsonStrictOrFallback(notesPath, null, ".vct/review-notes.json");
  const items = Array.isArray(doc?.items) ? doc.items : Array.isArray(doc) ? doc : [];
  return items
    .filter((n) => n && typeof n.text === "string" && n.text.trim())
    .sort((a, b) => (Number(a.timeSec) || 0) - (Number(b.timeSec) || 0));
}

export function addReviewNote({ workspaceRoot, timeSec = 0, timecode = "0:00", category = "layout", text, shotId = null } = {}) {
  const root = assertWorkspace(workspaceRoot);
  const cleanText = typeof text === "string" ? text.trim() : "";
  if (!cleanText) throw new MediaSecurityError("Review note text must be non-empty", 400);
  const cleanCat = VALID_NOTE_CATEGORIES.has(String(category || "").toLowerCase())
    ? String(category).toLowerCase()
    : "general";
  const cleanSec = Number.isFinite(Number(timeSec)) && Number(timeSec) >= 0 ? Math.round(Number(timeSec) * 100) / 100 : 0;
  const notesPath = path.join(root, ".vct", "review-notes.json");
  const items = readReviewNotes(root);
  const entry = {
    id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    timeSec: cleanSec,
    timecode: String(timecode || "0:00").trim(),
    category: cleanCat,
    text: cleanText,
    ...(shotId ? { shotId: String(shotId) } : {}),
    promoted: false,
    createdAt: new Date().toISOString()
  };
  items.push(entry);
  items.sort((a, b) => (Number(a.timeSec) || 0) - (Number(b.timeSec) || 0));
  writeJsonAtomic(notesPath, { version: 1, updatedAt: new Date().toISOString(), items });
  return { ok: true, note: entry, items };
}

export function deleteReviewNote({ workspaceRoot, id } = {}) {
  const root = assertWorkspace(workspaceRoot);
  const cleanId = typeof id === "string" ? id.trim() : "";
  if (!cleanId) throw new MediaSecurityError("Note id is required", 400);
  const notesPath = path.join(root, ".vct", "review-notes.json");
  const items = readReviewNotes(root).filter((n) => n.id !== cleanId);
  writeJsonAtomic(notesPath, { version: 1, updatedAt: new Date().toISOString(), items });
  return { ok: true, id: cleanId, items };
}

/**
 * Promote a timestamped note into a persistent learned editing rule (project or global).
 */
export function promoteNoteToRule({ workspaceRoot, store = null, id, scope = "project" } = {}) {
  const root = assertWorkspace(workspaceRoot);
  const cleanId = typeof id === "string" ? id.trim() : "";
  const cleanScope = scope === "global" ? "global" : "project";
  const notesPath = path.join(root, ".vct", "review-notes.json");
  const items = readReviewNotes(root);
  const note = items.find((n) => n.id === cleanId);
  if (!note) throw new MediaSecurityError(`Review note "${cleanId}" not found`, 404);

  if (store && typeof store.addRule === "function") {
    store.addRule({
      worktree: root,
      scope: cleanScope,
      category: note.category || "general",
      timestampRef: note.timecode || null,
      ruleText: note.text
    });
  } else {
    const mdPath = path.join(root, ".vct", "LEARNED_RULES.md");
    fs.mkdirSync(path.dirname(mdPath), { recursive: true });
    const date = new Date().toISOString().slice(0, 10);
    const line = `- **[${date}] [${note.category}] (${note.timecode})** — ${note.text}\n`;
    fs.appendFileSync(mdPath, line, "utf8");
  }

  note.promoted = true;
  note.promotedScope = cleanScope;
  writeJsonAtomic(notesPath, { version: 1, updatedAt: new Date().toISOString(), items });
  return { ok: true, id: cleanId, scope: cleanScope, items };
}

/**
 * Inline patch for a single script segment; updates textHash and marks ONLY that segment stale.
 */
export function patchScriptSegmentInline({ workspaceRoot, store = null, segmentId, text, visualCue = undefined, pauseAfterMs = undefined } = {}) {
  const root = assertWorkspace(workspaceRoot);
  const cleanId = typeof segmentId === "string" ? segmentId.trim() : "";
  if (!cleanId) throw new MediaSecurityError("segmentId is required", 400);
  const scriptPath = path.join(root, ".vct", "script.json");
  let scriptDoc = null;
  if (typeof store?.getProjectScript === "function") {
    try {
      scriptDoc = store.getProjectScript(root)?.script || null;
    } catch (err) {
      if (err instanceof MediaSecurityError) throw err;
      if (err instanceof SyntaxError || /^(?:Malformed|Invalid) script/i.test(err?.message || "")) {
        throw new MediaSecurityError(err.message, 409);
      }
      throw err;
    }
  }
  if (!scriptDoc) {
    scriptDoc = readJsonStrictOrFallback(scriptPath, null, ".vct/script.json");
  }
  if (!scriptDoc || !Array.isArray(scriptDoc.segments)) {
    throw new MediaSecurityError("No .vct/script.json found in workspace", 404);
  }

  let found = false;
  const nextSegments = scriptDoc.segments.map((seg) => {
    if (seg.id !== cleanId) return { ...seg };
    found = true;
    const nextText = typeof text === "string" && text.trim() ? text.trim() : seg.text;
    const nextCue = visualCue !== undefined ? String(visualCue || "").trim() : seg.visualCue;
    const nextPause =
      pauseAfterMs !== undefined && Number.isFinite(Number(pauseAfterMs)) && Number(pauseAfterMs) >= 0
        ? Math.round(Number(pauseAfterMs))
        : seg.pauseAfterMs;
    const textChanged = nextText !== seg.text;
    const nextHash = computeSegmentTextHash({ text: nextText, pronunciationHints: seg.pronunciationHints || {} });
    const patched = { ...seg, text: nextText, visualCue: nextCue, pauseAfterMs: nextPause, textHash: nextHash };
    return textChanged ? markSegmentStale(patched, { stale: true }) : patched;
  });

  if (!found) throw new MediaSecurityError(`Script segment "${cleanId}" not found`, 404);

  const timeline = recalculateScriptTimeline(nextSegments, { targetWpm: scriptDoc.targetWpm ?? 150 });
  const updatedDoc = {
    ...scriptDoc,
    segmentCount: timeline.segments.length,
    totalWordCount: timeline.totalWordCount,
    totalDurationSec: timeline.totalDurationSec,
    updatedAt: new Date().toISOString(),
    segments: timeline.segments
  };

  if (store && typeof store.setProjectScript === "function") {
    store.setProjectScript(root, updatedDoc, { writeFiles: true });
  } else {
    writeJsonAtomic(scriptPath, updatedDoc);
    atomicWriteFile(path.join(root, ".vct", "SCRIPT.md"), renderScriptMarkdown(updatedDoc));
  }
  return { ok: true, segmentId: cleanId, totalDurationSec: updatedDoc.totalDurationSec, totalWordCount: updatedDoc.totalWordCount };
}

/** Safely tail a job log file strictly confined to <workspace>/.vct/logs/. */
export function readJobLogTail({ workspaceRoot, logPath = "", maxBytes = 16384 } = {}) {
  const root = assertWorkspace(workspaceRoot);
  if (typeof logPath !== "string" || !logPath.trim()) throw new MediaSecurityError("logPath is required", 400);
  if (path.isAbsolute(logPath.trim())) throw new MediaSecurityError("Log path must be workspace-relative inside .vct/logs/", 403);
  const logsDir = path.resolve(root, ".vct", "logs");
  const candidate = path.resolve(root, logPath.trim());
  if (!isInsideDir(logsDir, candidate)) throw new MediaSecurityError("Log path must reside inside .vct/logs/", 403);
  if (!fs.existsSync(logsDir) || !fs.existsSync(candidate)) throw new MediaSecurityError("Job log file not found", 404);
  const realCandidate = fs.realpathSync(candidate);
  if (!isInsideDir(fs.realpathSync(logsDir), realCandidate)) throw new MediaSecurityError("Log path must reside inside .vct/logs/", 403);
  const stat = fs.statSync(realCandidate);
  if (!stat.isFile()) throw new MediaSecurityError("Job log file not found", 404);
  const requested = Number.isFinite(Number(maxBytes)) && Number(maxBytes) > 0 ? Math.floor(Number(maxBytes)) : 16384;
  const bytesToRead = Math.min(stat.size, Math.min(MAX_JOB_LOG_BYTES, Math.max(1024, requested)));
  const buf = Buffer.alloc(bytesToRead);
  const fd = fs.openSync(realCandidate, "r");
  try { fs.readSync(fd, buf, 0, bytesToRead, Math.max(0, stat.size - bytesToRead)); } finally { fs.closeSync(fd); }
  return { ok: true, logPath: path.relative(root, realCandidate), sizeBytes: stat.size, truncated: stat.size > bytesToRead, content: buf.toString("utf8") };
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

/** Select a global/preset voice profile into `.vct/profile.json` (`editorial.voiceover`). */
export function selectWorkspaceVoice({ workspaceRoot, store = null, voiceId, env = process.env } = {}) {
  const root = assertWorkspace(workspaceRoot);
  const voice = getVoiceProfile(voiceId, { env });
  if (!voice) throw new MediaSecurityError(`Voice profile "${voiceId}" not found`, 404);
  if (!store || typeof store.loadProfile !== "function" || typeof store.saveProfile !== "function") {
    throw new MediaSecurityError("Workspace store is unavailable", 500);
  }
  let existing = null;
  try { existing = store.loadProfile(root); }
  catch (err) { throw new MediaSecurityError(`Existing profile is invalid or unreadable: ${err.message}`, 409); }
  const baseProfile = existing?.profile ? structuredClone(existing.profile) : resolveBundleProfile("neutral");
  const prevVo = baseProfile.editorial?.voiceover || {};
  const nextRefAudio = voice.ready ? voice.referenceAudio : null;
  const nextRefText = voice.ready ? voice.referenceText : null;
  const changed = prevVo.voiceName !== voice.id || prevVo.referenceAudio !== nextRefAudio || prevVo.referenceText !== nextRefText;
  baseProfile.editorial = resolveAxisMerge(baseProfile.editorial, { voiceover: { voiceName: voice.id, referenceAudio: nextRefAudio, referenceText: nextRefText } }, "editorial");
  if (changed) baseProfile.activeBundle = null;
  const validated = validateProfile(baseProfile, "selectWorkspaceVoice");
  const saved = store.saveProfile(root, validated, { sourceVideos: existing?.sourceVideos || [], writeFiles: true });
  return { ok: true, voiceId: voice.id, ready: voice.ready, profile: sanitizeProfileForHttp(saved.profile), updatedAt: saved.updatedAt };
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
      } catch {
        return `${name}:0`;
      }
    });
    return `${path.relative(root, dirPath)}[${parts.join(",")}]`;
  } catch {
    return `${path.relative(root, dirPath)}:0`;
  }
}

/**
 * Compute a lightweight mtime signature across key `.vct/` artifacts for SSE change pushes.
 */
export function computeWorkspaceMtimeSignature(workspaceRoot) {
  if (!workspaceRoot) return "waiting";
  const root = path.resolve(workspaceRoot);
  const vctDir = path.join(root, ".vct");
  if (!fs.existsSync(vctDir)) return "empty";
  const files = [
    "vct.db", "vct.db-wal", "profile.json", "script.json", "storyboard.json",
    "media-review.json", "review-notes.json", "LEARNED_RULES.md", path.join("voiceover", "manifest.json")
  ].map((rel) => {
    const abs = path.join(vctDir, rel);
    try {
      const st = fs.statSync(abs);
      return `${rel}:${Math.round(st.mtimeMs)}:${st.size}`;
    } catch {
      return `${rel}:0`;
    }
  });
  const dirs = [path.join(vctDir, "themes"), path.join(vctDir, "renders"), path.join(vctDir, "logs"), path.join(root, "assets", "fonts")]
    .map((dirPath) => statDirContentsSignature(root, dirPath));
  return [...files, ...dirs].join("|");
}

/**
 * Build bound Studio handler functions for write-back actions, 5-axis profile config, themes, fonts, logs, voices, and SSE signatures.
 */
export function createStudioActionHandlers({ resolveWorkspace, getStoreForWorkspace, env = process.env }) {
  const safeStore = (ws) => (ws && fs.existsSync(path.join(ws, ".vct")) ? getStoreForWorkspace(ws) : null);
  return {
    postMediaReviewDecision: (params = {}) =>
      updateMediaReviewDecision({ workspaceRoot: resolveWorkspace(params.workspace), id: params.id, status: params.status, notes: params.notes }),
    getReviewNotes: (params = {}) => ({ ok: true, items: readReviewNotes(resolveWorkspace(params.workspace)) }),
    postReviewNote: (params = {}) => addReviewNote({ workspaceRoot: resolveWorkspace(params.workspace), ...params }),
    postDeleteReviewNote: (params = {}) => deleteReviewNote({ workspaceRoot: resolveWorkspace(params.workspace), id: params.id }),
    postPromoteReviewNote: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return promoteNoteToRule({ workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null, id: params.id, scope: params.scope });
    },
    postPatchScriptSegment: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return patchScriptSegmentInline({ workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null, ...params });
    },
    getJobLogs: (params = {}) => readJobLogTail({ workspaceRoot: resolveWorkspace(params.workspace), logPath: params.logPath || params.path, maxBytes: params.maxBytes }),
    postCancelJob: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return cancelWorkspaceJob({ workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null, jobId: params.jobId });
    },
    getVoices: () => ({ ok: true, items: sanitizeVoiceCatalog(env) }),
    postSelectVoice: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return selectWorkspaceVoice({ workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null, voiceId: params.voiceId, env });
    },
    getAxes: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return buildStudioAxesPayload({
        workspaceRoot, store: safeStore(workspaceRoot), env,
        workspaceParam: params.workspace || null, token: params.token || env.ANTIGRAVITY_SIDECAR_UI_TOKEN || null
      });
    },
    postProfileUpdate: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return updateWorkspaceProfile({
        workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null,
        bundleId: params.bundleId, axis: params.axis, presetId: params.presetId, patch: params.patch,
        replace: parseBool(params.replace, false), profile: params.profile, name: params.name,
        workspaceParam: params.workspace || null, token: params.token || env.ANTIGRAVITY_SIDECAR_UI_TOKEN || null
      });
    },
    getThemesCatalog: (params = {}) =>
      getStudioThemesCatalog({ source: params.source, query: params.query || params.q, forceRefresh: parseBool(params.forceRefresh, false) }),
    postThemesInstall: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return installStudioTheme({
        workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null,
        source: params.source, slug: params.slug, localFilePath: params.localFilePath,
        fontMode: params.fontMode || "download", allowLowConfidence: parseBool(params.allowLowConfidence, false),
        overrides: params.overrides || null, activate: parseBool(params.activate, true),
        forceRefresh: parseBool(params.forceRefresh, false),
        workspaceParam: params.workspace || null, token: params.token || env.ANTIGRAVITY_SIDECAR_UI_TOKEN || null
      });
    },
    postThemeFontsResolve: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return resolveActiveThemeFonts({
        workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null,
        fontMode: params.fontMode || "download",
        workspaceParam: params.workspace || null, token: params.token || env.ANTIGRAVITY_SIDECAR_UI_TOKEN || null
      });
    },
    getFontsCss: (params = {}) => {
      const workspaceRoot = resolveWorkspace(params.workspace);
      return buildStudioFontFaceCss({
        workspaceRoot, store: safeStore(workspaceRoot),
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
