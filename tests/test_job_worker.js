import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { VctStore } from "../lib/store.js";
import { createTools } from "../lib/tools.js";
import { TOOL_DEFINITIONS } from "../lib/tool-schemas.js";
import { formatToolResultMarkdown } from "../lib/format.js";
import { readExistingManifest } from "../lib/voiceover-helpers.js";
import { readActiveWorkspace, recordActiveWorkspace } from "../hooks/hook-utils.js";
import { handlePreToolUse } from "../hooks/pre-tool-use.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function makeEnv(tmpRoot, worktree) {
  return {
    VCT_DB_PATH: path.join(worktree, ".vct", "vct.db"),
    VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json")
  };
}

async function pollUntilTerminal(tools, jobId, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await tools.vct_system({ action: "job_get", jobId, tailLines: 50 });
    if (res.job.status !== "running") {
      return res;
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out waiting for async job #${jobId}`);
}

test("tool-schemas & format - async schema exposure and vct_system job_get/job_logs/job_cancel formatting", () => {
  for (const name of ["vct_brand", "vct_research", "vct_audio", "vct_storyboard", "vct_qa", "vct_render", "vct_publish"]) {
    const def = TOOL_DEFINITIONS.find((t) => t.name === name);
    assert.equal(def?.inputSchema?.properties?.async?.type, "boolean", `Expected async boolean on ${name}`);
  }
  const sysDef = TOOL_DEFINITIONS.find((t) => t.name === "vct_system");
  assert.deepEqual(sysDef?.inputSchema?.properties?.action?.enum, ["doctor", "job_get", "job_list", "job_logs", "job_cancel"]);
  assert.equal(sysDef?.inputSchema?.properties?.jobId?.type, "integer");
  assert.equal(sysDef?.inputSchema?.properties?.tailLines?.type, "integer");
  assert.equal(sysDef?.inputSchema?.properties?.tool?.type, "string");
  assert.equal(sysDef?.inputSchema?.properties?.status?.type, "string");

  const asyncMd = formatToolResultMarkdown("vct_render", {
    async: true,
    jobId: 42,
    status: "running",
    pid: 1234,
    estimatedSec: 60,
    logPath: "/tmp/job.log",
    pollTool: "vct_system"
  });
  assert.match(asyncMd, /Async Job Enqueued/);
  assert.match(asyncMd, /\*\*Job ID:\*\* 42/);
  assert.match(asyncMd, /vct_system/);
});

test("job-worker & vct_system - detached worker executes tool without duplicate job rows, supports logs & cancel", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-async-worker-"));
  const worktree = path.join(tmpRoot, "project");
  const env = makeEnv(tmpRoot, worktree);
  const prevEnv = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  let store = null;

  try {
    fs.mkdirSync(worktree, { recursive: true });
    Object.assign(process.env, env);
    store = new VctStore({ dbPath: env.VCT_DB_PATH, globalDbPath: env.VCT_GLOBAL_DB_PATH, env, cwd: worktree });
    const tools = createTools({ store, getCwd: () => worktree, getSessionId: () => "async-sess", env });
    // 1. Detached worker executes vct_research mode="script_check" end-to-end
    const enqueued = await tools.vct_research({
      mode: "script_check",
      text: "Measure real frame times directly without guessing.",
      async: true
    });
    assert.equal(enqueued.async, true);
    assert.equal(enqueued.status, "running");
    assert.equal(enqueued.pollTool, "vct_system");
    assert.ok(Number.isInteger(enqueued.pid) && enqueued.pid > 0);
    assert.equal(fs.existsSync(enqueued.logPath), true);

    const completed = await pollUntilTerminal(tools, enqueued.jobId);
    assert.equal(completed.action, "job_get");
    assert.equal(completed.job.status, "ok");
    assert.equal(completed.job.stage, "completed");
    assert.equal(completed.job.progressPct, 100);
    assert.ok(completed.logLines.some((l) => l.includes("Starting vct_research")));
    assert.ok(completed.logLines.some((l) => l.includes("Completed status=ok")));

    // Verify worker did NOT insert duplicate child job rows
    const allJobs = store.listJobs({ worktree, limit: 20 });
    assert.equal(allJobs.length, 1);
    assert.equal(allJobs[0].id, enqueued.jobId);

    const logsRes = await tools.vct_system({ action: "job_logs", jobId: enqueued.jobId, tailLines: 10 });
    assert.equal(logsRes.action, "job_logs");
    assert.ok(logsRes.logLines.length > 0);
    assert.match(formatToolResultMarkdown("vct_system", completed), /Worker Log/);
    assert.match(formatToolResultMarkdown("vct_system", logsRes), /Logs — Job #/);

    // 2. Cancel transitions running job cleanly
    const runningId = store.createJob({
      sessionId: "async-sess",
      worktree,
      tool: "vct_render",
      status: "running",
      stage: "rendering",
      progressPct: 40
    });
    const cancelled = await tools.vct_system({ action: "job_cancel", jobId: runningId });
    assert.equal(cancelled.action, "job_cancel");
    assert.equal(cancelled.cancelled, true);
    assert.equal(cancelled.job.status, "cancelled");
    assert.match(formatToolResultMarkdown("vct_system", cancelled), /Cancelled — Job #/);

    // 2b. Cancel on already-terminal job does NOT overwrite status, stage, or duration_ms
    const skipCancel = await tools.vct_system({ action: "job_cancel", jobId: enqueued.jobId });
    assert.equal(skipCancel.action, "job_cancel");
    assert.equal(skipCancel.cancelled, false);
    assert.equal(skipCancel.terminatedPid, null);
    assert.equal(skipCancel.job.status, "ok");
    assert.equal(skipCancel.job.stage, "completed");
    assert.equal(skipCancel.job.duration_ms, completed.job.duration_ms);
    assert.match(formatToolResultMarkdown("vct_system", skipCancel), /Cancel Skipped/);

    // 2c. vct_system job_list validates limit, tool, and status filters, plus action/tailLines/jobId bounds
    await assert.rejects(
      () => tools.vct_system({ action: "job_list", limit: 0 }),
      (err) => err instanceof TypeError && /vct_system limit must be an integer between 1 and 200/.test(err.message)
    );
    await assert.rejects(
      () => tools.vct_system({ action: "job_list", limit: 201 }),
      (err) => err instanceof TypeError && /vct_system limit must be an integer between 1 and 200/.test(err.message)
    );
    await assert.rejects(
      () => tools.vct_system({ action: "job_list", tool: "  " }),
      (err) => err instanceof TypeError && /vct_system tool filter must be a non-empty string/.test(err.message)
    );
    await assert.rejects(
      () => tools.vct_system({ action: "job_list", status: "" }),
      (err) => err instanceof TypeError && /vct_system status filter must be a non-empty string/.test(err.message)
    );
    await assert.rejects(
      () => tools.vct_system({ action: "bogus" }),
      (err) => err instanceof TypeError && /Unsupported vct_system action/.test(err.message)
    );
    for (const badTail of [0, -1]) {
      await assert.rejects(
        () => tools.vct_system({ action: "job_get", jobId: enqueued.jobId, tailLines: badTail }),
        (err) => err instanceof TypeError && /vct_system tailLines must be a positive integer/.test(err.message)
      );
    }
    await assert.rejects(
      () => tools.vct_system({ action: "job_get" }),
      (err) => err instanceof TypeError && /requires a positive integer jobId/.test(err.message)
    );
    const missingJobId = enqueued.jobId + 10000;
    await assert.rejects(
      () => tools.vct_system({ action: "job_get", jobId: missingJobId }),
      (err) => err instanceof Error && new RegExp(`Job #${missingJobId} not found`).test(err.message)
    );

    // 2d. readExistingManifest propagates malformed JSON instead of returning null
    const badManifest = path.join(worktree, ".vct", "voiceover", "manifest.json");
    fs.mkdirSync(path.dirname(badManifest), { recursive: true });
    fs.writeFileSync(badManifest, "{broken-manifest", "utf8");
    assert.throws(() => readExistingManifest(badManifest), /Malformed voiceover manifest JSON/);

    // 3. vct_system doctor tolerates malformed config and reports Config Warnings
    fs.writeFileSync(env.VCT_CONFIG_PATH, "{broken-json", "utf8");
    const docTools = createTools({
      store,
      getCwd: () => worktree,
      getSessionId: () => "doc-sess",
      env,
      doctorRunner: async () => ({ platform: process.platform, arch: process.arch, runtimes: {}, capabilities: {}, recommendations: [] })
    });
    const docRes = await docTools.vct_system({ action: "doctor" });
    assert.ok(docRes.configSources.warnings.some((w) => w.includes("Malformed JSON")));
  } finally {
    if (store) store.close();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("hooks - session-scoped workspace pointer preservation and disk storyboard gate", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-hook-sess-"));
  const wsA = path.join(tmpRoot, "ws-a");
  const wsB = path.join(tmpRoot, "ws-b");
  fs.mkdirSync(wsA, { recursive: true });
  fs.mkdirSync(wsB, { recursive: true });
  const env = {
    VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"),
    VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpRoot, "active-workspace.json")
  };

  try {
    recordActiveWorkspace(wsA, "sess-A", env);
    recordActiveWorkspace(wsB, "sess-B", env);

    assert.equal(readActiveWorkspace(env, "sess-A"), path.resolve(wsA));
    assert.equal(readActiveWorkspace(env, "sess-B"), path.resolve(wsB));

    // PreToolUse vct_render with explicit sessionId must not clobber other sessions or overwrite sessionId with null
    await handlePreToolUse({ cwd: wsA, conversationId: "sess-A", toolCall: { name: "vct_render", args: { entry: "in.mp4", outPath: "out.mp4", previewSeconds: 5 } } }, { env });
    assert.equal(readActiveWorkspace(env, "sess-B"), path.resolve(wsB));
    const ptr = JSON.parse(fs.readFileSync(env.VCT_ACTIVE_WORKSPACE_FILE, "utf8"));
    assert.equal(ptr.sessionId, "sess-A");

    // Stale last_storyboard_at without .vct/storyboard.json on disk must still block full vct_render
    const storeA = new VctStore({ cwd: wsA, env });
    try {
      storeA.upsertProject({ worktree: wsA, lastStoryboardAt: new Date().toISOString() });
    } finally {
      storeA.close();
    }

    const blocked = await handlePreToolUse(
      { cwd: wsA, conversationId: "sess-A", toolCall: { name: "vct_render", args: { engine: "ffmpeg", entry: "in.mp4", outPath: "out.mp4" } } },
      { env }
    );
    assert.equal(blocked.decision, "deny");
    assert.match(blocked.reason, /Storyboard gate blocked/);

    // Malformed vct.json causes pre-tool-use.js CLI to fail closed (deny + stderr), never allow
    fs.writeFileSync(env.VCT_CONFIG_PATH, "{malformed", "utf8");
    const hookRun = spawnSync(process.execPath, [path.join(REPO_ROOT, "hooks", "pre-tool-use.js")], {
      cwd: wsA,
      env: { ...process.env, ...env },
      input: JSON.stringify({ cwd: wsA, toolCall: { name: "vct_render", args: { entry: "in.mp4", outPath: "out.mp4" } } }),
      encoding: "utf8",
      windowsHide: true
    });
    assert.notEqual(hookRun.status, 0);
    assert.match(hookRun.stderr, /PreToolUse evaluation error/);
    const hookDecision = JSON.parse(hookRun.stdout.trim());
    assert.equal(hookDecision.decision, "deny");
    assert.match(hookDecision.reason, /failed closed/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
