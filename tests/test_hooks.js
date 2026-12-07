import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { BRAND_TEMPLATES, VctStore } from "../lib/store.js";
import { DOCTOR_CACHE_KEY, DOCTOR_CACHE_TTL_MS } from "../lib/doctor.js";
import { handleSessionStart } from "../hooks/session-start.js";
import { handlePreToolUse } from "../hooks/pre-tool-use.js";
import { handlePreInvocation } from "../hooks/pre-invocation.js";
import {
  extractHookCwd,
  openHookStore,
  parseHookPayload,
  readActiveWorkspace,
  recordActiveWorkspace,
  resolveActiveWorkspaceFile,
  resolveSharedSessionId
} from "../hooks/hook-utils.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function withIsolatedWorkspace(prefix, fn) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const worktree = path.join(tmpRoot, "workspace");
  const dbPath = path.join(tmpRoot, "state", "vct.db");
  const globalDbPath = path.join(tmpRoot, "state", "global.db");
  const configPath = path.join(tmpRoot, "state", "vct.json");
  const activeWorkspaceFile = path.join(tmpRoot, "state", "active-workspace.json");
  fs.mkdirSync(worktree, { recursive: true });

  const isolatedEnv = { VCT_DB_PATH: dbPath, VCT_GLOBAL_DB_PATH: globalDbPath, VCT_CONFIG_PATH: configPath, VCT_ACTIVE_WORKSPACE_FILE: activeWorkspaceFile };
  const prevEnv = Object.fromEntries(Object.keys(isolatedEnv).map((k) => [k, process.env[k]]));
  Object.assign(process.env, isolatedEnv);
  const store = new VctStore({ dbPath, globalDbPath, env: isolatedEnv, cwd: worktree });

  try {
    return await fn({ tmpRoot, worktree, dbPath, globalDbPath, configPath, activeWorkspaceFile, isolatedEnv, store });
  } finally {
    try { store.close(); } catch { /* ignore */ }
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

function seedRuntimeCache(store, available = ["node", "ffmpeg"], missing = ["blender"]) {
  const summary = {
    updatedAt: "2026-01-01T00:00:00.000Z",
    available,
    missing,
    flags: { node: available.includes("node"), ffmpeg: available.includes("ffmpeg"), blender: available.includes("blender") }
  };
  store.setRuntimeCache(DOCTOR_CACHE_KEY, summary, { ttlMs: DOCTOR_CACHE_TTL_MS });
  return summary;
}

function runHookSubprocess(relScriptPath, { cwd, isolatedEnv, stdinText = null, keepStdinOpen = false, timeoutMs = 6000 }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(REPO_ROOT, relScriptPath)], {
      cwd, env: { ...process.env, ...isolatedEnv }, stdio: ["pipe", "pipe", "pipe"], windowsHide: true
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`Hook subprocess timed out after ${timeoutMs}ms: ${relScriptPath}`));
    }, timeoutMs);
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (err) => { if (!settled) { settled = true; clearTimeout(timer); reject(err); } });
    child.on("close", (code, signal) => { if (!settled) { settled = true; clearTimeout(timer); resolve({ code, signal, stdout, stderr }); } });
    if (!keepStdinOpen) {
      if (stdinText !== null) child.stdin.write(stdinText);
      child.stdin.end();
    }
  });
}

function parseFrontmatter(markdown) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  assert.ok(match, "Expected YAML frontmatter block delimited by ---");
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    const val = line.slice(idx + 1).trim();
    fields[key] = val;
  }
  return fields;
}

test("manifest, rules/AGENTS.md, and all 6 skills/*/SKILL.md contracts", () => {
  const hooksJsonPath = path.join(REPO_ROOT, "hooks.json");
  assert.equal(fs.existsSync(hooksJsonPath), true);
  const manifest = JSON.parse(fs.readFileSync(hooksJsonPath, "utf8"));
  const vctHooks = manifest["video-creation-toolkit"];
  assert.equal(typeof vctHooks, "object");

  assert.equal(vctHooks.PreToolUse.length, 1);
  assert.equal(vctHooks.PreToolUse[0].matcher, "run_command|write_file|.*vct_render");
  assert.equal(vctHooks.PreToolUse[0].hooks[0].command, "node ./hooks/pre-tool-use.js");
  assert.equal(vctHooks.SessionStart.length, 1);
  assert.equal(vctHooks.SessionStart[0].command, "node ./hooks/session-start.js");
  assert.equal(vctHooks.PreInvocation.length, 1);
  assert.equal(vctHooks.PreInvocation[0].command, "node ./hooks/pre-invocation.js");

  for (const rel of ["hooks/session-start.js", "hooks/pre-tool-use.js", "hooks/pre-invocation.js"]) {
    assert.equal(fs.existsSync(path.join(REPO_ROOT, rel)), true, `Missing hook script: ${rel}`);
  }

  const agentsPath = path.join(REPO_ROOT, "rules", "AGENTS.md");
  assert.equal(fs.existsSync(agentsPath), true);
  const agentsMd = fs.readFileSync(agentsPath, "utf8");
  for (const requiredToken of [
    "Brand-First Gate",
    "vct_brand",
    "Storyboard-Before-Render Gate",
    "vct_storyboard",
    "Smoke-Test First",
    "previewSeconds",
    "Timestamped Feedback",
    "vct_learn",
    "No Raw Binary Dumps"
  ]) {
    assert.equal(agentsMd.includes(requiredToken), true, `rules/AGENTS.md missing ${requiredToken}`);
  }

  const skillExpectations = {
    "video-creation-toolkit": ["vct_doctor", "vct_route", "vct_render"],
    "yt-research": ["vct_research", "script_check"],
    "brand-griller": ["vct_brand", "ask_question"],
    "talking-head-cut": ["cutOnSilenceMs", "vct_transcribe"],
    "motion-director": ["downbeatsSec", "vct_beat_sync"],
    "visual-qa-learner": ["vct_storyboard", "vct_qa", "vct_learn"]
  };

  for (const [skillName, expectedTokens] of Object.entries(skillExpectations)) {
    const skillPath = path.join(REPO_ROOT, "skills", skillName, "SKILL.md");
    assert.equal(fs.existsSync(skillPath), true, `Missing skill file: ${skillPath}`);
    const body = fs.readFileSync(skillPath, "utf8");
    const fm = parseFrontmatter(body);
    assert.equal(fm.name, skillName);
    assert.equal(typeof fm.description, "string");
    assert.equal(fm.description.length > 30, true);
    for (const token of expectedTokens) {
      assert.equal(body.includes(token), true, `${skillName}/SKILL.md missing ${token}`);
    }
  }
});

test("session-start - reports missing vs populated workspace state without running slow probes when cached", async () => {
  await withIsolatedWorkspace("vct-hook-ss-", async ({ worktree, activeWorkspaceFile, isolatedEnv, store }) => {
    seedRuntimeCache(store, ["node", "ffmpeg", "ffprobe"], ["blender"]);
    let doctorCalls = 0;
    const failIfCalledDoctor = async () => {
      doctorCalls += 1;
      throw new Error("doctorRunner should not be called when runtime_cache is populated");
    };

    const emptyRes = await handleSessionStart(
      { cwd: worktree, conversationId: "sess-ss-1" },
      { doctorRunner: failIfCalledDoctor, env: isolatedEnv }
    );
    assert.equal(doctorCalls, 0);
    assert.equal(fs.existsSync(activeWorkspaceFile), true);
    assert.equal(readActiveWorkspace(isolatedEnv), path.resolve(worktree));
    assert.equal(Array.isArray(emptyRes.injectSteps), true);
    assert.equal(emptyRes.injectSteps.length, 1);
    const emptyMsg = emptyRes.injectSteps[0].systemMessage.systemMessage;
    assert.equal(emptyMsg.includes("[video-creation-toolkit active]"), true);
    assert.equal(emptyMsg.includes("Runtimes: node, ffmpeg, ffprobe (missing: blender)"), true);
    assert.equal(emptyMsg.includes("Brand: Not configured"), true);
    assert.equal(emptyMsg.includes("Storyboard none yet | Learned rules: 0"), true);

    store.setBrandSystem(worktree, BRAND_TEMPLATES.creator, { writeFiles: true });
    fs.mkdirSync(path.join(worktree, ".vct"), { recursive: true });
    fs.writeFileSync(
      path.join(worktree, ".vct", "storyboard.json"),
      JSON.stringify({ updatedAt: "2026-01-01T00:00:00.000Z", shots: [{ title: "Hook" }, { title: "Demo" }] }),
      "utf8"
    );
    store.addLearnedRule({ scope: "project", worktree, category: "layout", ruleText: "Keep titles centered." });
    store.addLearnedRule({ scope: "global", worktree, category: "audio", ruleText: "Duck music -18 dB." });

    const populatedRes = await handleSessionStart(
      { cwd: worktree, conversationId: "sess-ss-1" },
      { doctorRunner: failIfCalledDoctor, env: isolatedEnv }
    );
    assert.equal(doctorCalls, 0);
    const populatedMsg = populatedRes.injectSteps[0].systemMessage.systemMessage;
    assert.equal(populatedMsg.includes("Brand: Creator Talking-Head (1920x1080 @ 30fps, 16:9)"), true);
    assert.equal(populatedMsg.includes("Storyboard 2 shots | Learned rules: 2"), true);
  });

  // Negative path: uncached runtime_cache + failing doctorRunner degrades gracefully
  await withIsolatedWorkspace("vct-hook-ss-err-", async ({ worktree, isolatedEnv }) => {
    const res = await handleSessionStart(
      { cwd: worktree, conversationId: "sess-ss-err" },
      { doctorRunner: async () => { throw new Error("probe unavailable"); }, env: isolatedEnv }
    );
    const msg = res.injectSteps[0].systemMessage.systemMessage;
    assert.equal(msg.includes("Runtimes: uncached (run vct_doctor to probe local runtimes)"), true);
  });
});

test("session-start - subprocess exits cleanly on open stdin timeout without hanging", async () => {
  await withIsolatedWorkspace("vct-hook-ss-proc-", async ({ worktree, isolatedEnv, store }) => {
    seedRuntimeCache(store, ["node", "ffmpeg"], []);
    const result = await runHookSubprocess("hooks/session-start.js", {
      cwd: worktree,
      isolatedEnv,
      keepStdinOpen: true,
      timeoutMs: 6000
    });

    assert.equal(result.code, 0);
    assert.equal(result.signal, null);
    const parsed = JSON.parse(result.stdout.trim());
    assert.equal(parsed.injectSteps.length, 1);
    const msg = parsed.injectSteps[0].systemMessage.systemMessage;
    assert.equal(msg.includes("[video-creation-toolkit active]"), true);
    assert.equal(msg.includes("Runtimes: node, ffmpeg"), true);
  });
});

test("pre-tool-use - run_command FFmpeg and brand guards", async () => {
  await withIsolatedWorkspace("vct-hook-cmd-", async ({ worktree }) => {
    for (const cmd of [
      "ffmpeg -i clip.mp4 clip.mp4",
      "ffmpeg -y -i clip.mp4 clip.mp4 > ffmpeg.log 2>&1",
      "ffmpeg -i clip.mp4 clip.mp4 2>err.log",
      "ffmpeg -i clip.mp4 clip.mp4 -y",
      "echo step1 && ffmpeg -i ./clip.mp4 clip.mp4"
    ]) {
      const res = await handlePreToolUse({ cwd: worktree, toolCall: { name: "run_command", args: { CommandLine: cmd } } });
      assert.equal(res.decision, "deny", `Expected deny for: ${cmd}`);
      assert.equal(res.reason.includes("cannot overwrite input media file"), true);
    }

    for (const cmd of [
      "ffmpeg -i clip.mp4 out.mp4",
      "ffmpeg -i clip.mp4 -f null -",
      "ffmpeg -i clip.mp4 /dev/null",
      "ffprobe -v quiet -print_format json clip.mp4",
      "Get-Content .vct/brand-design-system.json",
      "cp .vct/brand-design-system.json .vct/brand-backup.json"
    ]) {
      const res = await handlePreToolUse({ cwd: worktree, toolCall: { name: "run_command", args: { command: cmd } } });
      assert.deepEqual(res, { decision: "allow" }, `Expected allow for: ${cmd}`);
    }

    for (const cmd of [
      "rm .vct/brand-design-system.json",
      'powershell -Command "Remove-Item .vct/brand-design-system.json"',
      "cp other.json .vct/brand-design-system.json",
      "mv other.json .vct/brand-design-system.json",
      "echo {} > .vct/brand-design-system.json",
      "Copy-Item -Path other.json -Destination .vct\\brand-design-system.json"
    ]) {
      const res = await handlePreToolUse({ cwd: worktree, toolCall: { name: "run_command", args: { CommandLine: cmd } } });
      assert.equal(res.decision, "deny", `Expected deny for: ${cmd}`);
      assert.equal(res.reason.includes(".vct/brand-design-system.json"), true);
    }
  });
});

test("pre-tool-use - write_file binary media and brand JSON guards", async () => {
  await withIsolatedWorkspace("vct-hook-write-", async ({ worktree }) => {
    for (const mediaName of ["clip.mp4", "frame.png", "audio.wav"]) {
      fs.writeFileSync(path.join(worktree, mediaName), "binary-placeholder", "utf8");
      const res = await handlePreToolUse({
        cwd: worktree,
        toolCall: { name: "write_file", args: { Path: mediaName, Content: "corrupt text overwrite" } }
      });
      assert.equal(res.decision, "deny", `Expected deny for binary overwrite: ${mediaName}`);
      assert.equal(res.reason.includes("Refusing to overwrite binary media file"), true);
    }

    const brandRel = ".vct/brand-design-system.json";
    for (const [label, badContent] of [
      ["empty string", "   "],
      ["invalid JSON", "{not-valid-json"],
      ["empty object", "{}"],
      ["JSON array", "[]"]
    ]) {
      const res = await handlePreToolUse({
        cwd: worktree,
        toolCall: { name: "write_file", args: { path: brandRel, content: badContent } }
      });
      assert.equal(res.decision, "deny", `Expected deny for brand ${label}`);
      assert.equal(res.reason.includes(".vct/brand-design-system.json"), true);
    }

    const validBrandRes = await handlePreToolUse({
      cwd: worktree,
      toolCall: { name: "write_file", args: { Path: brandRel, Content: JSON.stringify({ id: "creator", name: "Creator Bold" }) } }
    });
    assert.deepEqual(validBrandRes, { decision: "allow" });

    const normalFileRes = await handlePreToolUse({
      cwd: worktree,
      toolCall: { name: "write_file", args: { Path: "scenes/main.html", Content: "<html></html>" } }
    });
    assert.deepEqual(normalFileRes, { decision: "allow" });
  });
});

test("pre-tool-use - vct_render storyboard gate, smoke-test boundary, and in-place clobber guard", async () => {
  await withIsolatedWorkspace("vct-hook-render-", async ({ worktree }) => {
    const blockedFull = await handlePreToolUse({
      cwd: worktree,
      toolCall: { name: "vct_render", args: { engine: "ffmpeg", entry: "in.mp4", outPath: "out.mp4" } }
    });
    assert.equal(blockedFull.decision, "deny");
    assert.equal(blockedFull.reason.includes("Storyboard gate blocked full vct_render"), true);

    for (const badPreview of [11, 0, -1]) {
      const res = await handlePreToolUse({
        cwd: worktree,
        toolCall: { name: "mcp__vct__vct_render", args: { engine: "hyperframes", entry: "scene.html", previewSeconds: badPreview } }
      });
      assert.equal(res.decision, "deny", `Expected deny for previewSeconds=${badPreview}`);
    }

    for (const okPreview of [8, 10]) {
      const res = await handlePreToolUse({
        cwd: worktree,
        toolCall: { name: "vct_render", args: { engine: "hyperframes", entry: "scene.html", previewSeconds: okPreview } }
      });
      assert.deepEqual(res, { decision: "allow" }, `Expected allow for previewSeconds=${okPreview}`);
    }

    const clobberEntry = await handlePreToolUse({
      cwd: worktree,
      toolCall: { name: "vct_render", args: { entry: "clips/raw.mp4", outPath: "clips/raw.mp4", previewSeconds: 5 } }
    });
    assert.equal(clobberEntry.decision, "deny");
    assert.equal(clobberEntry.reason.includes("matches input source"), true);

    const clobberInputs = await handlePreToolUse({
      cwd: worktree,
      toolCall: { name: "vct_render", args: { inputs: ["a.mp4", "b.mp4"], outPath: "./b.mp4", previewSeconds: 5 } }
    });
    assert.equal(clobberInputs.decision, "deny");
    assert.equal(clobberInputs.reason.includes("matches input source"), true);

    fs.mkdirSync(path.join(worktree, ".vct"), { recursive: true });
    fs.writeFileSync(
      path.join(worktree, ".vct", "storyboard.json"),
      JSON.stringify({ shots: [{ title: "Hook", durationSec: 3 }] }),
      "utf8"
    );
    const allowedFull = await handlePreToolUse({
      cwd: worktree,
      toolCall: { name: "vct_render", args: { engine: "ffmpeg", entry: "in.mp4", outPath: "out.mp4" } }
    });
    assert.deepEqual(allowedFull, { decision: "allow" });
  });
});

test("pre-invocation - baseline snapshot, unchanged silence, mid-session deltas, and subprocess parity", async () => {
  await withIsolatedWorkspace("vct-hook-pi-", async ({ worktree, isolatedEnv, store }) => {
    seedRuntimeCache(store, ["node", "ffmpeg"], ["blender"]);
    const payload = { cwd: worktree, rootConversationId: "conv-root-1" };

    // First invocation records baseline and returns {}
    const first = await handlePreInvocation(payload, { env: isolatedEnv });
    assert.deepEqual(first, {});
    const savedRaw = store.getMeta("vct_session_snapshot:conv-root-1");
    assert.equal(typeof savedRaw, "string");
    assert.equal(JSON.parse(savedRaw).rulesCount, 0);

    // Second unchanged invocation returns {}
    const second = await handlePreInvocation(payload, { env: isolatedEnv });
    assert.deepEqual(second, {});

    // Delta 1: Brand configured
    store.setBrandSystem(worktree, BRAND_TEMPLATES.creator, { writeFiles: true });
    const brandDelta = await handlePreInvocation(payload, { env: isolatedEnv });
    assert.equal(brandDelta.injectSteps.length, 1);
    const brandMsg = brandDelta.injectSteps[0].systemMessage.systemMessage;
    assert.equal(brandMsg.includes("[video-creation-toolkit update]"), true);
    assert.equal(brandMsg.includes("Brand updated: Creator Talking-Head (1920x1080 @ 30fps, 16:9)"), true);
    assert.deepEqual(await handlePreInvocation(payload, { env: isolatedEnv }), {});

    // Delta 2: Learned rule added
    store.addLearnedRule({
      scope: "project",
      worktree,
      category: "captions",
      ruleText: "Use max 4 words per caption line."
    });
    const ruleDelta = await handlePreInvocation(payload, { env: isolatedEnv });
    const ruleMsg = ruleDelta.injectSteps[0].systemMessage.systemMessage;
    assert.equal(ruleMsg.includes("Learned rules: 1 (was 0)"), true);
    assert.deepEqual(await handlePreInvocation(payload, { env: isolatedEnv }), {});

    // Delta 3: runtime_cache updated (verified via real subprocess invocation too)
    seedRuntimeCache(store, ["node", "ffmpeg", "blender"], []);
    const subRes = await runHookSubprocess("hooks/pre-invocation.js", {
      cwd: worktree,
      isolatedEnv,
      stdinText: JSON.stringify(payload)
    });
    assert.equal(subRes.code, 0);
    const parsedSub = JSON.parse(subRes.stdout.trim());
    const rtMsg = parsedSub.injectSteps[0].systemMessage.systemMessage;
    assert.equal(rtMsg.includes("Runtimes updated: node, ffmpeg, blender"), true);
    assert.deepEqual(await handlePreInvocation(payload, { env: isolatedEnv }), {});

    // Negative path: corrupted snapshot JSON self-heals cleanly without throwing
    store.setMeta("vct_session_snapshot:conv-root-1", "{corrupt-json");
    assert.deepEqual(await handlePreInvocation(payload, { env: isolatedEnv }), {});
    assert.equal(JSON.parse(store.getMeta("vct_session_snapshot:conv-root-1")).rulesCount, 1);
  });
});

test("hook-utils - parseHookPayload, resolveSharedSessionId, extractHookCwd, and workspace pointer isolation", async () => {
  assert.deepEqual(parseHookPayload(""), {});
  assert.deepEqual(parseHookPayload("{invalid"), {});
  assert.deepEqual(parseHookPayload("[1,2,3]"), {});
  assert.deepEqual(parseHookPayload('{"cwd":"/tmp/a"}'), { cwd: "/tmp/a" });

  assert.equal(
    resolveSharedSessionId(
      { rootConversationId: "root-1", conversationId: "child-2" },
      { ANTIGRAVITY_CONVERSATION_ID: "env-3" }
    ),
    "root-1"
  );
  assert.equal(
    resolveSharedSessionId({}, { ANTIGRAVITY_PARENT_CONVERSATION_ID: "parent-9" }),
    "parent-9"
  );
  const unscoped = resolveSharedSessionId({ cwd: process.cwd() }, {});
  assert.equal(/^unscoped:[0-9a-f]{12}$/.test(unscoped), true);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-hook-iso-"));
  try {
    const wsA = path.join(tmpRoot, "ws-a");
    const wsB = path.join(tmpRoot, "ws-b");
    fs.mkdirSync(wsA, { recursive: true });
    fs.mkdirSync(wsB, { recursive: true });
    const pointerFile = path.join(tmpRoot, "pointer", "active.json");
    const env = { VCT_ACTIVE_WORKSPACE_FILE: pointerFile, VCT_GLOBAL_DB_PATH: path.join(tmpRoot, "global.db"), VCT_CONFIG_PATH: path.join(tmpRoot, "vct.json") };
    assert.equal(resolveActiveWorkspaceFile(env), path.resolve(pointerFile));

    assert.equal(extractHookCwd({ workspaceFolders: [pathToFileURL(wsA).href] }, {}), path.resolve(wsA));
    assert.equal(extractHookCwd({ workspaceFolders: [{ uri: pathToFileURL(wsB).href }] }, {}), path.resolve(wsB));
    assert.equal(extractHookCwd({}, { ANTIGRAVITY_PROJECT_ROOT: wsA }), path.resolve(wsA));
    assert.equal(extractHookCwd({}, { VCT_WORKSPACE_DIR: wsB }), path.resolve(wsB));

    recordActiveWorkspace(REPO_ROOT, "s1", env);
    recordActiveWorkspace(path.join(REPO_ROOT, "sidecars", "studio"), "s1", env);
    assert.equal(fs.existsSync(pointerFile), false);
    assert.equal(readActiveWorkspace(env), null);

    recordActiveWorkspace(wsA, "s1", env);
    assert.equal(readActiveWorkspace(env), path.resolve(wsA));

    fs.writeFileSync(pointerFile, "{broken-json", "utf8");
    assert.equal(readActiveWorkspace(env), null);
    fs.writeFileSync(pointerFile, JSON.stringify({ workspaceRoot: path.join(REPO_ROOT, "sidecars", "studio") }), "utf8");
    assert.equal(readActiveWorkspace(env), null);

    assert.equal(openHookStore(REPO_ROOT, env), null);
    assert.equal(openHookStore(path.join(REPO_ROOT, "sidecars", "studio"), env), null);

    const ssPlugin = await handleSessionStart({ cwd: path.join(REPO_ROOT, "sidecars", "studio"), conversationId: "plugin-sess" }, { doctorRunner: async () => { throw new Error("skip probe"); }, env });
    assert.equal(ssPlugin.injectSteps.length, 1);
    assert.equal(fs.existsSync(path.join(REPO_ROOT, "sidecars", "studio", ".vct")), false);
    assert.deepEqual(await handlePreInvocation({ cwd: REPO_ROOT, conversationId: "plugin-sess" }, { env }), {});
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
