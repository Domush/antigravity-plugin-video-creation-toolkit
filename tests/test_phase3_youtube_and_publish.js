import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  buildAuthUrl, createPkcePair, exchangeAuthCode, mintYoutubeRefreshToken,
  openBrowserSafe, refreshYoutubeAccessToken, renderOAuthCallbackHtml,
  safeStateEqual, sanitizeApiErrorText
} from "../lib/youtube-oauth.js";
import {
  MAX_THUMBNAIL_BYTES, deriveYoutubeChapters, draftYoutubeMetadata,
  fetchLiveVideoStatuses, publishVideoToYoutube, validateThumbnailFile,
  waitForVideoProcessing
} from "../lib/youtube-publish.js";
import { createPublishTools } from "../lib/tools-publish.js";
import { handlePublishDraftAction, handleRulesAuditAction } from "../lib/studio-publish-actions.js";
import { validateThemeAxis } from "../lib/profile-schema.js";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";

const REPO_ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([a-zA-Z]:)/, "$1")), "..");
const jsonRes = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

async function removeDirWithRetry(dirPath, { maxAttempts = 20, delayMs = 80 } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try { fs.rmSync(dirPath, { recursive: true, force: true }); return; } catch (err) {
      const retryable = err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "ENOTEMPTY";
      if (!retryable || attempt === maxAttempts) throw err;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

function makeTempDir(t, prefix = "vct-p3-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => removeDirWithRetry(dir));
  return dir;
}

function makeWorkspaceFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-pub-ws-"));
  const store = new VctStore(path.join(dir, ".vct", "state.db"));
  t.after(async () => {
    try { store.close(); } catch { /* already closed */ }
    await removeDirWithRetry(dir);
  });
  store.saveProfile(dir, resolveBundleProfile("creator"));
  store.ensureLibraryInitialized(dir);
  const pointer = store.readWorkspacePointer(dir);
  const videoDir = path.join(dir, ".vct", "series", pointer.activeSeriesId, "videos", pointer.activeVideoId);
  const voiceoverDir = path.join(videoDir, "voiceover");
  fs.mkdirSync(voiceoverDir, { recursive: true });
  const script = {
    title: "Modular Audio Routing Guide", summary: "Walkthrough of clean signal paths.", tags: ["audio", "routing", "Audio"],
    segments: [
      { id: "s1", title: "Intro", text: "Welcome to the walkthrough.", startSec: 0 },
      { id: "s2", title: "Bus Setup", text: "Group tracks into buses.", startSec: 12 },
      { id: "s3", title: "Final Mix", text: "Balance levels carefully.", startSec: 45 }
    ]
  };
  const manifest = { segments: [{ id: "s1", startSec: 0 }, { id: "s2", startSec: 15 }, { id: "s3", startSec: 72 }] };
  fs.writeFileSync(path.join(videoDir, "script.json"), JSON.stringify(script));
  fs.writeFileSync(path.join(voiceoverDir, "manifest.json"), JSON.stringify(manifest));
  const videoPath = path.join(dir, "final.mp4");
  const thumbPath = path.join(dir, "cover.png");
  fs.writeFileSync(videoPath, Buffer.alloc(64, 0x20));
  fs.writeFileSync(thumbPath, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  return { dir, store, seriesId: pointer.activeSeriesId, videoId: pointer.activeVideoId, videoPath, thumbPath };
}

function httpGetText(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body }));
    }).on("error", reject);
  });
}

async function waitForJobTerminal(store, jobId, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = store.getJob(jobId);
    if (job && job.status !== "running") return job;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  return store.getJob(jobId);
}

// --- 1. lib/youtube-oauth.js ---

test("sanitizeApiErrorText and safeStateEqual handle redaction and timing-safe checks", () => {
  assert.equal(sanitizeApiErrorText("bad secret_abc and tok_xyz plus secret_abc", ["secret_abc", "tok_xyz", "", null]), "bad [REDACTED] and [REDACTED] plus [REDACTED]");
  assert.equal(sanitizeApiErrorText("plain text", "missing"), "plain text");
  assert.equal(safeStateEqual("state-123", "state-123"), true);
  assert.equal(safeStateEqual("state-123", "state-124"), false);
  assert.equal(safeStateEqual("short", "much-longer-state"), false);
  assert.equal(safeStateEqual("", ""), false);
  assert.equal(safeStateEqual(null, "state-123"), false);
});

test("createPkcePair and buildAuthUrl produce valid RFC 7636 PKCE parameters", () => {
  const pair = createPkcePair();
  assert.equal(pair.codeChallenge, createHash("sha256").update(pair.codeVerifier).digest("base64url"));
  assert.match(pair.state, /^[0-9a-f]{32}$/);
  const built = new URL(buildAuthUrl({ clientId: "cid-1", redirectUri: "http://127.0.0.1:8080/callback", state: pair.state, codeChallenge: pair.codeChallenge }));
  assert.equal(built.searchParams.get("client_id"), "cid-1");
  assert.equal(built.searchParams.get("response_type"), "code");
  assert.equal(built.searchParams.get("access_type"), "offline");
  assert.equal(built.searchParams.get("prompt"), "consent");
  assert.equal(built.searchParams.get("code_challenge_method"), "S256");
  assert.equal(built.searchParams.get("state"), pair.state);
  assert.throws(() => buildAuthUrl({ clientId: "c", redirectUri: "javascript:alert(1)", state: "s", codeChallenge: "ch" }), /http or https/);
  assert.throws(() => buildAuthUrl({ clientId: "c", redirectUri: "http://127.0.0.1/cb\n", state: "s", codeChallenge: "ch" }), /control characters/);
});

test("exchangeAuthCode and refreshYoutubeAccessToken handle success and scrub secrets on error", async () => {
  const okTokens = await exchangeAuthCode({
    clientId: "cid", clientSecret: "sec-1", code: "code-1", codeVerifier: "ver-1", redirectUri: "http://127.0.0.1:9000/callback",
    fetchImpl: async () => jsonRes({ access_token: "acc-1", refresh_token: "ref-1" })
  });
  assert.equal(okTokens.refresh_token, "ref-1");

  await assert.rejects(
    () => exchangeAuthCode({
      clientId: "cid", clientSecret: "sec-leak", code: "code-leak", codeVerifier: "ver-leak", redirectUri: "http://127.0.0.1:9000/callback",
      fetchImpl: async () => new Response("boom sec-leak code-leak ver-leak", { status: 400 })
    }),
    (err) => /400/.test(err.message) && !err.message.includes("sec-leak") && !err.message.includes("code-leak") && !err.message.includes("ver-leak") && err.message.includes("[REDACTED]")
  );

  await assert.rejects(
    () => exchangeAuthCode({
      clientId: "cid", clientSecret: "sec-json", code: "c", codeVerifier: "v", redirectUri: "http://127.0.0.1:9000/callback",
      fetchImpl: async () => new Response("not-json sec-json", { status: 502 })
    }),
    (err) => err.message.includes("invalid JSON") && !err.message.includes("sec-json")
  );

  const refreshed = await refreshYoutubeAccessToken({ clientId: "cid", clientSecret: "sec-r", refreshToken: "ref-r", fetchImpl: async () => jsonRes({ access_token: "  fresh-token  " }) });
  assert.equal(refreshed, "fresh-token");

  await assert.rejects(
    () => refreshYoutubeAccessToken({ clientId: "cid", clientSecret: "sec-r", refreshToken: "ref-r", fetchImpl: async () => new Response("denied sec-r ref-r", { status: 401 }) }),
    (err) => !err.message.includes("sec-r") && !err.message.includes("ref-r") && err.message.includes("[REDACTED]")
  );
  await assert.rejects(
    () => refreshYoutubeAccessToken({ clientId: "cid", clientSecret: "sec-r", refreshToken: "ref-r", fetchImpl: async () => jsonRes({ scope: "only-scope" }) }),
    /missing access_token/
  );
});

test("openBrowserSafe uses rundll32 on Windows and renderOAuthCallbackHtml escapes markup", () => {
  const calls = [];
  assert.equal(openBrowserSafe("https://example.com/auth?a=1&b=2", {
    platform: "win32",
    spawnFn: (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { on() {}, unref() {} }; }
  }), true);
  assert.equal(calls[0].cmd, "rundll32");
  assert.deepEqual(calls[0].args, ["url.dll,FileProtocolHandler", "https://example.com/auth?a=1&b=2"]);

  const warnings = [];
  assert.equal(openBrowserSafe("https://example.com/auth", {
    platform: "win32", spawnFn: () => { throw new Error("spawn EACCES"); }, onWarning: (msg) => warnings.push(msg)
  }), false);
  assert.match(warnings[0], /spawn EACCES/);

  const html = renderOAuthCallbackHtml("<Title>", "msg & 'quote' \"x\"", { isError: true });
  assert.equal(html.includes("<Title>"), false);
  assert.match(html, /&lt;Title&gt;/);
  assert.match(html, /msg &amp; &#39;quote&#39; &quot;x&quot;/);
  assert.match(html, /#f87171/);
});

test("mintYoutubeRefreshToken rejects CSRF state mismatch then completes valid code exchange", async () => {
  let capturedAuth = null;
  let capturedRedirect = null;
  const flow = mintYoutubeRefreshToken({
    clientId: "cid-loop", clientSecret: "sec-loop", port: 0, timeoutSec: 10, openBrowser: false,
    onAuthUrl: ({ authUrl, redirectUri }) => { capturedAuth = new URL(authUrl); capturedRedirect = redirectUri; },
    fetchImpl: async () => jsonRes({ refresh_token: "minted-ref", access_token: "minted-acc", expires_in: 3600 })
  });
  await new Promise((resolve) => setTimeout(resolve, 25));
  const badRes = await httpGetText(`${capturedRedirect}?state=wrong-state&code=bad`);
  assert.equal(badRes.status, 400);
  assert.match(badRes.body, /State Mismatch/);

  const okRes = await httpGetText(`${capturedRedirect}?state=${encodeURIComponent(capturedAuth.searchParams.get("state"))}&code=good-code`);
  assert.equal(okRes.status, 200);
  assert.match(okRes.body, /Authorization Complete/);

  const result = await flow;
  assert.equal(result.refreshToken, "minted-ref");
  assert.equal(result.accessToken, "minted-acc");
  assert.equal(result.expiresInSec, 3600);
});

// --- 2. lib/youtube-publish.js ---

test("validateThumbnailFile enforces existence, extension, and 2 MiB ceiling", (t) => {
  const dir = makeTempDir(t, "vct-thumb-");
  const validPng = path.join(dir, "ok.png");
  const wrongExt = path.join(dir, "bad.webp");
  const tooBig = path.join(dir, "big.jpg");
  fs.writeFileSync(validPng, Buffer.alloc(32, 1));
  fs.writeFileSync(wrongExt, Buffer.alloc(32, 1));
  fs.writeFileSync(tooBig, Buffer.alloc(MAX_THUMBNAIL_BYTES + 1, 1));

  const ok = validateThumbnailFile(validPng);
  assert.equal(ok.mimeType, "image/png");
  assert.equal(ok.bytes, 32);
  assert.throws(() => validateThumbnailFile(path.join(dir, "missing.png")), /not found/);
  assert.throws(() => validateThumbnailFile(wrongExt), /Unsupported thumbnail format/);
  assert.throws(() => validateThumbnailFile(tooBig), /exceeds 2097152 byte limit/);
});

test("deriveYoutubeChapters and draftYoutubeMetadata compute deterministic output", () => {
  const script = {
    title: "System Design Basics", summary: "Short overview.", tags: ["design", "Design", "architecture"],
    segments: [{ id: "a", title: "Opening", startSec: 0 }, { id: "b", title: "Core Loop", startSec: 10 }, { id: "c", title: "Summary", startSec: 65 }]
  };
  const manifest = { segments: [{ id: "a", startSec: 0 }, { id: "b", startSec: 14 }, { id: "c", startSec: 92 }] };
  const chapters = deriveYoutubeChapters({ script, voiceoverManifest: manifest });
  assert.equal(chapters.chapters.length, 3);
  assert.equal(chapters.text, "0:00 Opening\n0:14 Core Loop\n1:32 Summary");
  assert.deepEqual(deriveYoutubeChapters({ script: { segments: [{ id: "a", startSec: 0 }, { id: "b", startSec: 5 }] } }), { chapters: [], text: "" });

  const draft = draftYoutubeMetadata({ script, voiceoverManifest: manifest, publishingProfile: { defaultTags: ["systems"], defaultPrivacy: "unlisted" } });
  assert.equal(draft.title, "System Design Basics");
  assert.deepEqual(draft.tags, ["design", "architecture", "systems"]);
  assert.equal(draft.privacyStatus, "unlisted");
  assert.match(draft.description, /Chapters:\n0:00 Opening/);
});

test("waitForVideoProcessing handles succeeded, processed, failure statuses, and timeout", async () => {
  const ok1 = await waitForVideoProcessing({
    videoId: "vid1", accessToken: "tok", pollIntervalMs: 0, sleepImpl: async () => {},
    fetchImpl: async () => jsonRes({ items: [{ processingDetails: { processingStatus: "succeeded" }, status: { uploadStatus: "processed" } }] })
  });
  assert.equal(ok1.processingStatus, "succeeded");
  assert.equal(ok1.polls, 1);

  const ok2 = await waitForVideoProcessing({
    videoId: "vid2", accessToken: "tok", pollIntervalMs: 0, sleepImpl: async () => {},
    fetchImpl: async () => jsonRes({ items: [{ status: { uploadStatus: "processed" } }] })
  });
  assert.equal(ok2.uploadStatus, "processed");

  for (const [processingStatus, uploadStatus] of [["failed", "uploaded"], ["terminated", "uploaded"], ["processing", "rejected"]]) {
    await assert.rejects(() => waitForVideoProcessing({
      videoId: "vid-fail", accessToken: "tok", pollIntervalMs: 0, sleepImpl: async () => {},
      fetchImpl: async () => jsonRes({ items: [{ processingDetails: { processingStatus }, status: { uploadStatus, failureReason: "codec" } }] })
    }), /failed processing/);
  }

  let clock = 0;
  await assert.rejects(() => waitForVideoProcessing({
    videoId: "vid-slow", accessToken: "tok", timeoutMs: 25, pollIntervalMs: 10,
    nowFn: () => clock, sleepImpl: async (ms) => { clock += ms; },
    fetchImpl: async () => jsonRes({ items: [{ processingDetails: { processingStatus: "processing" }, status: { uploadStatus: "uploaded" } }] })
  }), /Timed out waiting/);
});

test("fetchLiveVideoStatuses batches 120 IDs into [50, 50, 20] and fails fast on batch error", async () => {
  const ids = Array.from({ length: 120 }, (_, i) => `yt-${i + 1}`);
  const batchSizes = [];
  const statuses = await fetchLiveVideoStatuses(ids, {
    accessToken: "secret-tok",
    fetchImpl: async (url) => {
      const chunk = new URL(url).searchParams.get("id").split(",");
      batchSizes.push(chunk.length);
      return jsonRes({ items: chunk.map((id) => ({ id, status: { privacyStatus: "private" } })) });
    }
  });
  assert.deepEqual(batchSizes, [50, 50, 20]);
  assert.equal(statuses.size, 120);

  let callCount = 0;
  await assert.rejects(
    () => fetchLiveVideoStatuses(ids, {
      accessToken: "secret-tok",
      fetchImpl: async () => (++callCount === 2 ? new Response("quota secret-tok", { status: 403 }) : jsonRes({ items: [] }))
    }),
    (err) => /batch 2\/3/.test(err.message) && !err.message.includes("secret-tok") && err.message.includes("[REDACTED]")
  );
});

test("publishVideoToYoutube enforces strict call order, resumeVideoId skip, and dryRun isolation", async (t) => {
  const dir = makeTempDir(t, "vct-order-");
  const videoPath = path.join(dir, "clip.mp4");
  const thumbPath = path.join(dir, "thumb.png");
  fs.writeFileSync(videoPath, Buffer.alloc(48, 7));
  fs.writeFileSync(thumbPath, Buffer.alloc(16, 9));
  const futureIso = new Date(Date.now() + 86_400_000).toISOString();

  const dry = await publishVideoToYoutube({
    videoPath, thumbnailPath: thumbPath, metadata: { title: "Dry Run Title" },
    privacyStatus: "public", publishAt: futureIso, dryRun: true,
    fetchImpl: async () => { throw new Error("fetch must not be called during dryRun"); }
  });
  assert.equal(dry.status, "dry-run");
  assert.equal(dry.dryRun, true);
  assert.equal(dry.scheduled, true);

  const trace = [];
  let initBody = null;
  const mockFetch = async (url, init = {}) => {
    const u = String(url);
    if (u.includes("/upload/youtube/v3/videos") && init.method === "POST") {
      trace.push("upload-init"); initBody = JSON.parse(init.body);
      return new Response("", { status: 200, headers: { location: "https://upload.example/session-1" } });
    }
    if (u.startsWith("https://upload.example/session-1") && init.method === "PUT") { trace.push("upload-put"); return jsonRes({ id: "yt-new-1" }); }
    if (u.includes("part=processingDetails,status")) { trace.push("poll-processing"); return jsonRes({ items: [{ processingDetails: { processingStatus: "succeeded" }, status: { uploadStatus: "processed" } }] }); }
    if (u.includes("/thumbnails/set")) { trace.push("thumbnail"); return jsonRes({ items: [] }); }
    if (u.includes("/playlistItems")) { trace.push("playlist"); return jsonRes({ id: "pli-1" }); }
    if (u.includes("part=status&id=")) { trace.push("status-get"); return jsonRes({ items: [{ status: { privacyStatus: "private", embeddable: true } }] }); }
    if (u.includes("part=status") && init.method === "PUT") { trace.push("status-put"); return jsonRes({ status: JSON.parse(init.body).status }); }
    throw new Error(`Unexpected URL: ${u}`);
  };

  const live = await publishVideoToYoutube({
    videoPath, thumbnailPath: thumbPath, metadata: { title: "Strict Order Test" },
    privacyStatus: "public", publishAt: futureIso, playlistId: "PL123",
    accessToken: "tok-live", fetchImpl: mockFetch, sleepImpl: async () => {}
  });
  assert.equal(live.status, "published");
  assert.equal(live.videoId, "yt-new-1");
  assert.equal(initBody.status.privacyStatus, "private");
  assert.equal("publishAt" in initBody.status, false);
  assert.deepEqual(trace, ["upload-init", "upload-put", "poll-processing", "thumbnail", "playlist", "status-get", "status-put"]);

  trace.length = 0;
  const resumed = await publishVideoToYoutube({
    resumeVideoId: "yt-existing", thumbnailPath: thumbPath, metadata: { title: "Resume Test" },
    privacyStatus: "unlisted", accessToken: "tok-live", fetchImpl: mockFetch, sleepImpl: async () => {}
  });
  assert.equal(resumed.videoId, "yt-existing");
  assert.deepEqual(trace, ["poll-processing", "thumbnail", "status-get", "status-put"]);

  await assert.rejects(() => publishVideoToYoutube({ videoPath, metadata: { title: "Bad" }, privacyStatus: "secret", dryRun: true }), /Invalid privacyStatus/);
  await assert.rejects(() => publishVideoToYoutube({ videoPath, metadata: { title: "Past" }, publishAt: "2020-01-01T00:00:00Z", dryRun: true }), /future ISO-8601/);
});

// --- 3. lib/tools-publish.js ---

test("vct_publish covers draft_metadata, dryRun/live status transitions, sync_status, async enqueue, and traversal guard", async (t) => {
  const { dir, store, seriesId, videoId, videoPath, thumbPath } = makeWorkspaceFixture(t);
  const tools = createPublishTools({
    store, getCwd: () => dir, env: {}, sleepImpl: async () => {},
    fetchImpl: async (url, init = {}) => {
      const u = String(url);
      if (u.includes("/upload/youtube/v3/videos") && init.method === "POST") return new Response("", { status: 200, headers: { location: "https://upload.example/s2" } });
      if (u.startsWith("https://upload.example/s2")) return jsonRes({ id: "yt-tool-1" });
      if (u.includes("part=processingDetails,status")) return jsonRes({ items: [{ processingDetails: { processingStatus: "succeeded" } }] });
      if (u.includes("part=status&id=")) return jsonRes({ items: [{ id: new URL(u).searchParams.get("id"), status: { privacyStatus: "private" } }] });
      throw new Error(`Unexpected mock fetch: ${u}`);
    }
  });

  const draft = await tools.vct_publish({ action: "draft_metadata", seriesId, videoId });
  assert.equal(draft.action, "draft_metadata");
  assert.equal(draft.chapters.length, 3);
  assert.notEqual(store.getVideo(dir, videoId).status, "published");

  const dry = await tools.vct_publish({ action: "upload", seriesId, videoId, videoPath, thumbnailPath: thumbPath, dryRun: true });
  assert.equal(dry.status, "dry-run");
  assert.notEqual(store.getVideo(dir, videoId).status, "published");

  await assert.rejects(() => tools.vct_publish({ action: "sync_status", videoIds: [] }), /non-empty videoIds/);
  await assert.rejects(() => tools.vct_publish({ action: "sync_status", videoIds: ["  "], accessToken: "t" }), /non-empty string/);
  const synced = await tools.vct_publish({ action: "sync_status", videoIds: ["yt-tool-1"], accessToken: "t" });
  assert.equal(synced.foundCount, 1);
  assert.equal(synced.batches, 1);

  await assert.rejects(() => tools.vct_publish({ action: "upload", videoPath: "../outside.mp4", dryRun: true }), /escapes|outside|contained/i);
  await assert.rejects(() => tools.vct_publish({ action: "upload", videoPath, thumbnailPath: "../outside.png", dryRun: true }), /escapes|outside|contained/i);

  const live = await tools.vct_publish({ action: "upload", seriesId, videoId, videoPath, accessToken: "tok" });
  assert.equal(live.status, "published");
  assert.equal(store.getVideo(dir, videoId).status, "published");

  const enqueued = await tools.vct_publish({ action: "upload", seriesId, videoId, videoPath, async: true });
  assert.equal(enqueued.status, "running");
  assert.equal(enqueued.pollTool, "vct_system");
  assert.notEqual((await waitForJobTerminal(store, enqueued.jobId)).status, "running");
});

// --- 4. lib/studio-publish-actions.js ---

test("handlePublishDraftAction and handleRulesAuditAction validate inputs and support injected auditFn", (t) => {
  const { dir, store, seriesId, videoId } = makeWorkspaceFixture(t);
  assert.throws(() => handlePublishDraftAction({ workspaceRoot: "   " }), /valid workspaceRoot/);

  const draft = handlePublishDraftAction({ workspaceRoot: dir, store, seriesId, videoId });
  assert.equal(draft.ok, true);
  assert.equal(draft.title, "Modular Audio Routing Guide");
  assert.equal(draft.chapters.length, 3);

  store.addLearnedRule({ scope: "project", worktree: dir, category: "pacing", ruleText: "Keep intro under 10 seconds" });
  store.addLearnedRule({ scope: "project", worktree: dir, category: "pacing", ruleText: "Keep intro under 10 seconds" });

  const defaultAudit = handleRulesAuditAction({ workspaceRoot: dir, store, scope: "project" });
  assert.equal(defaultAudit.ok, true);
  assert.equal(defaultAudit.scope, "project");
  assert.equal(defaultAudit.exactDuplicates.length, 1);

  let injectedCount = -1;
  const customAudit = handleRulesAuditAction({
    workspaceRoot: dir, store, scope: "project", nearDuplicateThreshold: 0.7,
    auditFn: (rules, opts) => { injectedCount = rules.length; return { custom: true, threshold: opts.nearDuplicateThreshold }; }
  });
  assert.equal(injectedCount, 2);
  assert.equal(customAudit.custom, true);
  assert.equal(customAudit.threshold, 0.7);

  assert.throws(() => handleRulesAuditAction({ workspaceRoot: dir, store, scope: "bogus" }), /Invalid rule audit scope/);
  assert.throws(() => handleRulesAuditAction({ workspaceRoot: dir, store: null, scope: "project" }), /initialized workspace store/);
  assert.throws(() => handleRulesAuditAction({ workspaceRoot: dir, store, scope: "all", auditFn: "not-a-fn" }), /auditFn must be a function/);
});

// --- 5. Built-in Offline Themes ---

test("built-in themes editorial-midnight, warm-paper, and terminal-slate pass validateThemeAxis", () => {
  for (const name of ["editorial-midnight", "warm-paper", "terminal-slate"]) {
    const raw = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "presets", "themes", `${name}.json`), "utf8"));
    const validated = validateThemeAxis(raw, `theme:${name}`);
    assert.equal(validated.source, "builtin");
    assert.equal(validated.fontAudit.status, "bundled");
    assert.deepEqual(validated.fontAudit.missingFonts, []);
    assert.match(validated.colors.background, /^#[0-9a-f]{6}$/i);
    assert.match(validated.colors.accent, /^#[0-9a-f]{6}$/i);
  }
});

// --- 6. B3 Regression ---

test("B3: vct_publish sync_status dryRun skips fetchImpl and secret reads", async (t) => {
  const { dir, store } = makeWorkspaceFixture(t);
  let fetchCalls = 0;
  const tools = createPublishTools({
    store, getCwd: () => dir, env: {},
    fetchImpl: async () => { fetchCalls += 1; throw new Error("fetchImpl must not be called in dryRun"); }
  });
  const res = await tools.vct_publish({ action: "sync_status", videoIds: ["vid-1", "vid-2"], dryRun: true });
  assert.equal(fetchCalls, 0);
  assert.equal(res.action, "sync_status");
  assert.equal(res.dryRun, true);
  assert.equal(res.totalIds, 2);
  assert.equal(res.batchCount, 1);
  assert.deepEqual(res.batches, [["vid-1", "vid-2"]]);
});
