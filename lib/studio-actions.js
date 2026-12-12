import fs from "node:fs";
import path from "node:path";
import {
  computeSegmentTextHash,
  markSegmentStale,
  recalculateScriptTimeline,
  renderScriptMarkdown
} from "./script.js";
import { MediaSecurityError } from "./studio-state.js";
import { getVoiceProfile, listVoiceProfiles } from "./voice-library.js";

const VALID_DECISIONS = new Set(["approved", "rejected", "pending"]);
const VALID_NOTE_CATEGORIES = new Set(["layout", "pacing", "audio", "copy", "style", "general"]);

function writeJsonAtomic(filePath, data) {
  const abs = path.resolve(filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  fs.renameSync(tmp, abs);
  return abs;
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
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
  const existing = readJsonSafe(manifestPath, { version: 1, items: [] });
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
  const doc = readJsonSafe(notesPath, null);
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
  const scriptDoc = store?.getProjectScript?.(root)?.script || readJsonSafe(scriptPath, null);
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
    fs.writeFileSync(path.join(root, ".vct", "SCRIPT.md"), renderScriptMarkdown(updatedDoc), "utf8");
  }
  return { ok: true, segmentId: cleanId, totalDurationSec: updatedDoc.totalDurationSec, totalWordCount: updatedDoc.totalWordCount };
}

/**
 * Safely tail a job log file strictly confined to <workspace>/.vct/logs/.
 */
export function readJobLogTail({ workspaceRoot, logPath = "", maxBytes = 16384 } = {}) {
  const root = assertWorkspace(workspaceRoot);
  if (typeof logPath !== "string" || !logPath.trim()) {
    throw new MediaSecurityError("logPath is required", 400);
  }
  const logsDir = path.resolve(root, ".vct", "logs");
  const candidate = path.isAbsolute(logPath) ? path.resolve(logPath) : path.resolve(root, logPath);
  const rel = path.relative(logsDir, candidate);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new MediaSecurityError("Log path must reside inside .vct/logs/", 403);
  }
  if (!fs.existsSync(candidate) || !fs.statSync(candidate).isFile()) {
    throw new MediaSecurityError("Job log file not found", 404);
  }
  const stat = fs.statSync(candidate);
  const bytesToRead = Math.min(stat.size, Math.max(1024, Number(maxBytes) || 16384));
  const buf = Buffer.alloc(bytesToRead);
  const fd = fs.openSync(candidate, "r");
  try {
    fs.readSync(fd, buf, 0, bytesToRead, Math.max(0, stat.size - bytesToRead));
  } finally {
    fs.closeSync(fd);
  }
  return { ok: true, logPath: candidate, sizeBytes: stat.size, truncated: stat.size > bytesToRead, content: buf.toString("utf8") };
}

/**
 * Cancel a running async pipeline job by terminating its worker PID and updating store status.
 */
export function cancelWorkspaceJob({ workspaceRoot, store = null, jobId, pid = null } = {}) {
  assertWorkspace(workspaceRoot);
  let targetPid = Number.isSafeInteger(Number(pid)) && Number(pid) > 1 ? Number(pid) : null;
  if (!targetPid && store && typeof store.getJob === "function" && jobId) {
    const job = store.getJob(jobId);
    if (job?.pid && Number.isSafeInteger(Number(job.pid))) targetPid = Number(job.pid);
  }
  let signalled = false;
  if (targetPid && targetPid !== process.pid) {
    try {
      process.kill(targetPid, "SIGTERM");
      signalled = true;
    } catch (err) {
      if (err?.code !== "ESRCH") throw new MediaSecurityError(`Failed to cancel PID ${targetPid}: ${err.message}`, 500);
    }
  }
  if (store && typeof store.updateJobStatus === "function" && jobId) {
    try {
      store.updateJobStatus(jobId, "cancelled", { error: "Cancelled from Video Creation Studio" });
    } catch {
      // Non-fatal once PID is signalled
    }
  }
  return { ok: true, jobId: jobId ?? null, pid: targetPid, signalled };
}

/**
 * Select a global/preset voice profile into .vct/brand-design-system.json.
 */
export function selectWorkspaceVoice({ workspaceRoot, voiceId, env = process.env } = {}) {
  const root = assertWorkspace(workspaceRoot);
  const profile = getVoiceProfile(voiceId, { env });
  if (!profile) throw new MediaSecurityError(`Voice profile "${voiceId}" not found`, 404);
  const brandPath = path.join(root, ".vct", "brand-design-system.json");
  if (!fs.existsSync(brandPath)) throw new MediaSecurityError("No .vct/brand-design-system.json configured yet", 404);
  const brand = JSON.parse(fs.readFileSync(brandPath, "utf8"));
  brand.voiceover = {
    ...(brand.voiceover || {}),
    voiceName: profile.id,
    voiceProfile: profile.id,
    referenceAudio: profile.ready ? profile.referenceAudio : null,
    referenceText: profile.ready ? profile.referenceText : null,
    targetLufs: brand.voiceover?.targetLufs ?? profile.recommendedLufs
  };
  writeJsonAtomic(brandPath, brand);
  return { ok: true, voiceId: profile.id, ready: profile.ready };
}

/**
 * Compute a lightweight mtime signature across key .vct/ artifacts for SSE change pushes.
 */
export function computeWorkspaceMtimeSignature(workspaceRoot) {
  if (!workspaceRoot) return "waiting";
  const vctDir = path.join(path.resolve(workspaceRoot), ".vct");
  if (!fs.existsSync(vctDir)) return "empty";
  const probes = [
    "vct.db",
    "vct.db-wal",
    "brand-design-system.json",
    "script.json",
    "storyboard.json",
    "media-review.json",
    "review-notes.json",
    "LEARNED_RULES.md",
    path.join("voiceover", "manifest.json"),
    "renders",
    "logs"
  ];
  return probes
    .map((rel) => {
      try {
        const st = fs.statSync(path.join(vctDir, rel));
        return `${rel}:${Math.round(st.mtimeMs)}:${st.size}`;
      } catch {
        return `${rel}:0`;
      }
    })
    .join("|");
}

/**
 * Build bound Studio handler functions for write-back actions, logs, voices, and SSE signatures.
 */
export function createStudioActionHandlers({ resolveWorkspace, getStoreForWorkspace, env = process.env }) {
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
      return cancelWorkspaceJob({ workspaceRoot, store: workspaceRoot ? getStoreForWorkspace(workspaceRoot) : null, jobId: params.jobId, pid: params.pid });
    },
    getVoices: () => ({ ok: true, items: listVoiceProfiles({ env }) }),
    postSelectVoice: (params = {}) => selectWorkspaceVoice({ workspaceRoot: resolveWorkspace(params.workspace), voiceId: params.voiceId, env }),
    getWorkspaceSignature: (params = {}) => computeWorkspaceMtimeSignature(resolveWorkspace(params.workspace))
  };
}
