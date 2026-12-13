import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import readline from "node:readline";
import { PassThrough } from "node:stream";
import { pathToFileURL } from "node:url";
import { VctStore } from "../lib/store.js";
import { startMcpServer } from "../lib/mcp-server.js";

const PKG_VERSION = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "..", "package.json"), "utf8")
).version;

async function waitFor(predicate, timeoutMs = 3000, description = "condition") {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= deadline) {
      throw new Error(`Timed out after ${timeoutMs}ms waiting for ${description}`);
    }
    await new Promise((r) => setImmediate(r));
  }
}

async function withMcpServer(fn, { extraEnv = {}, useDbPathOverride = true } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-mcp-"));
  const tmpDbPath = path.join(tmpDir, "vct-test.db");
  const globalDbPath = path.join(tmpDir, "global.db");
  const configPath = path.join(tmpDir, "vct.json");
  const activeWorkspaceFile = path.join(tmpDir, "active-workspace.json");
  const serverPath = path.resolve("server.js");
  const isolatedEnv = {
    VCT_GLOBAL_DB_PATH: globalDbPath,
    VCT_CONFIG_PATH: configPath,
    VCT_ACTIVE_WORKSPACE_FILE: activeWorkspaceFile,
    VCT_AUDIOCPP_DIR: path.join(tmpDir, "no-audiocpp"),
    VCT_TTS_CACHE_DIR: path.join(tmpDir, "no-tts-cache")
  };
  const childEnv = { ...process.env, ...isolatedEnv };
  if (useDbPathOverride) {
    childEnv.VCT_DB_PATH = tmpDbPath;
  } else {
    delete childEnv.VCT_DB_PATH;
  }
  delete childEnv.ANTIGRAVITY_PROJECT_ROOT;
  delete childEnv.VCT_WORKSPACE_DIR;
  delete childEnv.ANTIGRAVITY_ROOT_CONVERSATION_ID;
  delete childEnv.ANTIGRAVITY_PARENT_CONVERSATION_ID;
  delete childEnv.ANTIGRAVITY_CONVERSATION_ID;
  delete childEnv.CONVERSATION_ID;
  Object.assign(childEnv, extraEnv);

  const child = spawn(process.execPath, [serverPath], {
    stdio: ["pipe", "pipe", "pipe"],
    env: childEnv
  });

  const rl = readline.createInterface({ input: child.stdout, terminal: false });
  const stderrChunks = [];
  child.stderr.on("data", (chunk) => stderrChunks.push(chunk.toString("utf8")));

  const queuedResponses = [];
  const waiters = [];
  let parseError = null;

  function flushWaiters() {
    for (let i = 0; i < waiters.length; i += 1) {
      const waiter = waiters[i];
      if (parseError) {
        waiters.splice(i, 1);
        i -= 1;
        clearTimeout(waiter.timer);
        waiter.reject(parseError);
        continue;
      }
      const idx = queuedResponses.findIndex((r) => r.id === waiter.id);
      if (idx !== -1) {
        const [match] = queuedResponses.splice(idx, 1);
        waiters.splice(i, 1);
        i -= 1;
        clearTimeout(waiter.timer);
        waiter.resolve(match);
      }
    }
  }

  rl.on("line", (line) => {
    if (line.trim()) {
      try {
        queuedResponses.push(JSON.parse(line));
      } catch (err) {
        parseError = new Error(`Malformed JSON on server stdout: ${line} (${err.message})`);
      }
      flushWaiters();
    }
  });

  function send(msg) {
    child.stdin.write(JSON.stringify(msg) + "\n");
  }

  function sendRaw(rawLine) {
    child.stdin.write(rawLine);
  }

  function waitForResponse(id, timeoutMs = 8000) {
    if (parseError) return Promise.reject(parseError);
    const existingIdx = queuedResponses.findIndex((r) => r.id === id);
    if (existingIdx !== -1) {
      const [match] = queuedResponses.splice(existingIdx, 1);
      return Promise.resolve(match);
    }
    return new Promise((resolve, reject) => {
      const entry = { id, resolve, reject, timer: null };
      entry.timer = setTimeout(() => {
        const idx = waiters.indexOf(entry);
        if (idx !== -1) waiters.splice(idx, 1);
        reject(new Error(`Timed out waiting for id ${String(id)}: ${stderrChunks.join("")}`));
      }, timeoutMs);
      waiters.push(entry);
    });
  }

  try {
    await fn({ tmpDir, tmpDbPath, env: isolatedEnv, send, sendRaw, waitForResponse, stderrChunks });
  } finally {
    rl.close();
    if (child.exitCode === null && child.signalCode === null) {
      await new Promise((resolve) => {
        let killTimer;
        let exitTimer;
        const finish = () => {
          clearTimeout(killTimer);
          clearTimeout(exitTimer);
          child.removeListener("exit", finish);
          resolve();
        };
        child.once("exit", finish);
        killTimer = setTimeout(() => child.kill(), 300);
        exitTimer = setTimeout(finish, 2000);
        child.stdin.end();
      });
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test("MCP Server - JSON-RPC handshake, tools/list, and core vct_* tool calls", async () => {
  await withMcpServer(async ({ tmpDir, send, waitForResponse }) => {
    const projectDir = path.join(tmpDir, "workspace");
    fs.mkdirSync(projectDir, { recursive: true });

    send({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { rootPath: projectDir, sessionId: "mcp-test-session" }
    });
    const initRes = await waitForResponse(1);
    assert.equal(initRes.result.serverInfo.name, "vct");
    assert.equal(initRes.result.serverInfo.version, PKG_VERSION);

    send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const listRes = await waitForResponse(2);
    const toolNames = listRes.result.tools.map((t) => t.name);
    for (const expected of [
      "vct_doctor",
      "vct_brand",
      "vct_learn",
      "vct_probe",
      "vct_research",
      "vct_storyboard",
      "vct_qa",
      "vct_status"
    ]) {
      assert.ok(toolNames.includes(expected), `Missing tool ${expected}`);
    }

    send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "vct_doctor", arguments: {} } });
    const docRes = await waitForResponse(3);
    assert.equal(docRes.result.isError, false);
    assert.ok(docRes.result.content[0].text.includes("## vct_doctor"));

    send({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "vct_brand", arguments: { action: "init", templateId: "tech-promo" } }
    });
    const brandRes = await waitForResponse(4);
    assert.equal(brandRes.result.isError, false);
    assert.ok(brandRes.result.content[0].text.includes("tech-promo"));

    send({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "vct_research",
        arguments: {
          mode: "script_check",
          text: "Here is why local code-driven video editing beats manual timelines in half the time."
        }
      }
    });
    const researchRes = await waitForResponse(5);
    assert.equal(researchRes.result.isError, false);
    assert.ok(researchRes.result.content[0].text.includes("## vct_research (Script Check)"));

    send({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "vct_status", arguments: {} }
    });
    const statusRes = await waitForResponse(6);
    assert.equal(statusRes.result.isError, false);
    assert.ok(statusRes.result.content[0].text.includes("Brand System:** Configured"));

    send({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "vct_unknown", arguments: {} }
    });
    const unknownRes = await waitForResponse(7);
    assert.equal(unknownRes.error.code, -32601);
  });
});

test("MCP Server - initialize rootPath: null, valid file:// rootUri, and invalid root params (-32602)", async () => {
  await withMcpServer(async ({ tmpDir, send, waitForResponse }) => {
    const uriDir = path.join(tmpDir, "uri-workspace");
    const regularFile = path.join(tmpDir, "not-a-dir.txt");
    fs.mkdirSync(uriDir, { recursive: true });
    fs.writeFileSync(regularFile, "file", "utf8");

    send({ jsonrpc: "2.0", id: 10, method: "initialize", params: { rootPath: null } });
    const nullRootRes = await waitForResponse(10);
    assert.equal(nullRootRes.result.protocolVersion, "2024-11-05");
    assert.equal(nullRootRes.result.serverInfo.name, "vct");

    send({ jsonrpc: "2.0", id: 11, method: "initialize", params: { rootUri: pathToFileURL(uriDir).href } });
    const uriRes = await waitForResponse(11);
    assert.equal(uriRes.result.serverInfo.name, "vct");

    send({ jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "vct_brand", arguments: { action: "get" } } });
    const brandGetRes = await waitForResponse(12);
    assert.equal(brandGetRes.result.isError, false);
    assert.ok(brandGetRes.result.content[0].text.includes(path.resolve(uriDir)));

    const badInits = [
      { rootPath: path.join(tmpDir, "missing-dir") },
      { rootPath: regularFile },
      { rootPath: "   " },
      { rootUri: "not-a-file-uri" },
      { rootUri: pathToFileURL(path.join(tmpDir, "missing-uri-dir")).href }
    ];
    for (let i = 0; i < badInits.length; i += 1) {
      const reqId = 20 + i;
      send({ jsonrpc: "2.0", id: reqId, method: "initialize", params: badInits[i] });
      const errRes = await waitForResponse(reqId);
      assert.equal(errRes.error.code, -32602);
    }
  });
});

test("MCP Server - malformed JSON (-32700), tool failure isError: true, and invalid tools/call params (-32602)", async () => {
  await withMcpServer(async ({ tmpDir, send, sendRaw, waitForResponse }) => {
    const ws = path.join(tmpDir, "ws");
    fs.mkdirSync(ws, { recursive: true });
    send({ jsonrpc: "2.0", id: 30, method: "initialize", params: { rootPath: ws } });
    assert.equal((await waitForResponse(30)).result.serverInfo.name, "vct");

    sendRaw("{broken json line\n");
    const parseErr = await waitForResponse(null);
    assert.equal(parseErr.error.code, -32700);
    assert.equal(parseErr.error.message, "Parse error");

    send({ jsonrpc: "2.0", id: 31, method: "tools/call", params: { name: "vct_probe", arguments: { filePath: "does-not-exist.mp4" } } });
    const toolFailRes = await waitForResponse(31);
    assert.equal(toolFailRes.result.isError, true);
    assert.ok(toolFailRes.result.content[0].text.includes("Tool error (vct_probe): Media file not found"));

    send({ jsonrpc: "2.0", id: 32, method: "tools/call", params: { name: "vct_status", arguments: ["bad"] } });
    const badArgsRes = await waitForResponse(32);
    assert.equal(badArgsRes.error.code, -32602);

    send({ jsonrpc: "2.0", id: 33, method: "tools/call", params: { name: "" } });
    const emptyNameRes = await waitForResponse(33);
    assert.equal(emptyNameRes.error.code, -32602);
  });
});

test("MCP Server - setSessionId overrides initial env session IDs across subsequent calls", async () => {
  await withMcpServer(
    async ({ tmpDir, tmpDbPath, env, send, waitForResponse }) => {
      const ws = path.join(tmpDir, "ws");
      fs.mkdirSync(ws, { recursive: true });

      send({
        jsonrpc: "2.0",
        id: 40,
        method: "initialize",
        params: { rootPath: ws }
      });
      await waitForResponse(40);

      send({
        jsonrpc: "2.0",
        id: 41,
        method: "tools/call",
        params: { name: "vct_research", arguments: { mode: "script_check", text: "Initial env session check." } }
      });
      const r1 = await waitForResponse(41);
      assert.equal(r1.result.isError, false);

      send({
        jsonrpc: "2.0",
        id: 42,
        method: "initialize",
        params: { rootPath: ws, sessionId: "override-init-session" }
      });
      await waitForResponse(42);

      send({
        jsonrpc: "2.0",
        id: 43,
        method: "tools/call",
        params: { name: "vct_research", arguments: { mode: "script_check", text: "After initialize override." } }
      });
      const r2 = await waitForResponse(43);
      assert.equal(r2.result.isError, false);

      send({
        jsonrpc: "2.0",
        id: 44,
        method: "tools/call",
        params: {
          name: "vct_research",
          _meta: { conversationId: "override-meta-session" },
          arguments: { mode: "script_check", text: "After _meta override." }
        }
      });
      const r3 = await waitForResponse(44);
      assert.equal(r3.result.isError, false);

      const inspectStore = new VctStore({
        dbPath: tmpDbPath,
        globalDbPath: path.join(tmpDir, "global.db"),
        env,
        cwd: ws
      });
      try {
        const jobs = inspectStore.listJobs({ worktree: ws, limit: 10 });
        assert.equal(jobs.length, 3);
        assert.equal(jobs[2].session_id, "env-conv-initial");
        assert.equal(jobs[1].session_id, "override-init-session");
        assert.equal(jobs[0].session_id, "override-meta-session");
      } finally {
        inspectStore.close();
      }
    },
    { extraEnv: { ANTIGRAVITY_CONVERSATION_ID: "env-conv-initial", CONVERSATION_ID: "env-fallback" } }
  );
});

test("startMcpServer - drains in-flight async tools/call on piped stdin EOF before closing store", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vct-mcp-drain-"));
  const dbPath = path.join(tmpDir, "vct.db");
  const globalDbPath = path.join(tmpDir, "global.db");
  const env = {
    VCT_GLOBAL_DB_PATH: globalDbPath,
    VCT_CONFIG_PATH: path.join(tmpDir, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(tmpDir, "active-workspace.json")
  };
  const store = new VctStore({ dbPath, globalDbPath, env, cwd: tmpDir });
  const input = new PassThrough();
  const output = new PassThrough();
  const outChunks = [];
  output.on("data", (chunk) => outChunks.push(chunk.toString("utf8")));

  let releaseTool;
  const toolStarted = new Promise((resolve) => {
    const startGate = resolve;
    const tools = {
      async vct_research() {
        startGate();
        await new Promise((r) => {
          releaseTool = r;
        });
        store.recordJob({ sessionId: "drain-sess", worktree: tmpDir, tool: "vct_research", status: "ok" });
        return {
          mode: "script_check",
          analysis: { wordCount: 2, estimatedSeconds: 1, wpm: 150, sentenceCount: 1, hookPreview: "ok", warnings: [], longSentences: [] }
        };
      }
    };

    startMcpServer({
      store,
      tools,
      pkgVersion: PKG_VERSION,
      setCwd: () => {},
      setSessionId: () => {},
      input,
      output
    });
  });

  try {
    input.write(JSON.stringify({ jsonrpc: "2.0", id: 99, method: "tools/call", params: { name: "vct_research", arguments: {} } }) + "\n");
    await toolStarted;
    input.end();

    // Yield to event loop so rl 'close' handler runs while tool is still in-flight
    await new Promise((r) => setImmediate(r));
    assert.equal(store._closed, false);

    releaseTool();
    await waitFor(() => store._closed, 3000, "store._closed after piped stdin EOF");

    const lines = outChunks.join("").trim().split(/\r?\n/).filter(Boolean);
    assert.equal(lines.length, 1);
    const response = JSON.parse(lines[0]);
    assert.equal(response.id, 99);
    assert.equal(response.result.isError, false);

    const verifyStore = new VctStore({ dbPath, globalDbPath, env, cwd: tmpDir });
    try {
      const jobs = verifyStore.listJobs({ worktree: tmpDir });
      assert.equal(jobs.length, 1);
      assert.equal(jobs[0].session_id, "drain-sess");
    } finally {
      verifyStore.close();
    }
  } finally {
    store.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("MCP Server - workspaceFolders & rootUri bind and switch project-local stores without VCT_DB_PATH", async () => {
  await withMcpServer(
    async ({ tmpDir, send, waitForResponse }) => {
      const wsA = path.join(tmpDir, "proj-alpha");
      const wsB = path.join(tmpDir, "proj-beta");
      fs.mkdirSync(wsA, { recursive: true });
      fs.mkdirSync(wsB, { recursive: true });

      // Calling a tool while cwd is PLUGIN_ROOT and no workspace is active must fail fast
      send({ jsonrpc: "2.0", id: 101, method: "tools/call", params: { name: "vct_brand", arguments: { action: "get" } } });
      const noWsErr = await waitForResponse(101);
      assert.equal(noWsErr.result.isError, true);
      assert.ok(noWsErr.result.content[0].text.includes("requires a valid project workspace outside the VCT plugin directory"));

      // Invalid workspaceFolders must fail fast with -32602
      send({ jsonrpc: "2.0", id: 102, method: "initialize", params: { workspaceFolders: "not-an-array" } });
      assert.equal((await waitForResponse(102)).error.code, -32602);
      send({ jsonrpc: "2.0", id: 103, method: "initialize", params: { workspaceFolders: [{}] } });
      assert.equal((await waitForResponse(103)).error.code, -32602);

      // Bind to wsA via workspaceFolders object URI
      send({ jsonrpc: "2.0", id: 104, method: "initialize", params: { workspaceFolders: [{ uri: pathToFileURL(wsA).href, name: "Alpha" }] } });
      assert.equal((await waitForResponse(104)).result.serverInfo.name, "vct");

      send({ jsonrpc: "2.0", id: 105, method: "tools/call", params: { name: "vct_brand", arguments: { action: "init", templateId: "tech-promo" } } });
      assert.equal((await waitForResponse(105)).result.isError, false);
      assert.equal(fs.existsSync(path.join(wsA, ".vct", "vct.db")), true);

      send({ jsonrpc: "2.0", id: 106, method: "tools/call", params: { name: "vct_learn", arguments: { action: "add", scope: "global", category: "audio", rule: "Global rule from Alpha." } } });
      assert.equal((await waitForResponse(106)).result.isError, false);

      // Switch workspace to wsB via rootUri -> read-only vct_brand(get) on wsB must NOT create wsB/.vct/vct.db yet
      send({ jsonrpc: "2.0", id: 107, method: "initialize", params: { rootUri: pathToFileURL(wsB).href } });
      assert.equal((await waitForResponse(107)).result.serverInfo.name, "vct");

      send({ jsonrpc: "2.0", id: 108, method: "tools/call", params: { name: "vct_brand", arguments: { action: "get" } } });
      const brandB = await waitForResponse(108);
      assert.equal(brandB.result.isError, false);
      assert.ok(brandB.result.content[0].text.includes(path.resolve(wsB)));
      assert.ok(brandB.result.content[0].text.includes("Configured:** No"));
      assert.equal(fs.existsSync(path.join(wsB, ".vct", "vct.db")), false);

      send({ jsonrpc: "2.0", id: 109, method: "tools/call", params: { name: "vct_learn", arguments: { action: "list" } } });
      const learnB = await waitForResponse(109);
      assert.equal(learnB.result.isError, false);
      assert.ok(learnB.result.content[0].text.includes("Global rule from Alpha."));
      assert.equal(fs.existsSync(path.join(wsB, ".vct", "vct.db")), false);

      // Mutating vct_brand(init) initializes wsB/.vct/vct.db cleanly
      send({ jsonrpc: "2.0", id: 110, method: "tools/call", params: { name: "vct_brand", arguments: { action: "init", templateId: "creator" } } });
      assert.equal((await waitForResponse(110)).result.isError, false);
      assert.equal(fs.existsSync(path.join(wsB, ".vct", "vct.db")), true);
    },
    { useDbPathOverride: false }
  );
});
