import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveBundleProfile } from "../lib/presets.js";
import { VctStore } from "../lib/store.js";
import {
  collectWorkspaceSnapshot,
  openHookStoreWithStatus
} from "../hooks/hook-utils.js";
import { handlePreToolUse } from "../hooks/pre-tool-use.js";
import {
  extractLeadingCommand,
  partitionRedirections,
  resolveCdTarget,
  splitShellSegments,
  tokenizeArgs
} from "../hooks/shell-parse.js";

function createHookEnv(t, prefix = "vct-hooks-") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const worktree = path.join(root, "project");
  const vctDir = path.join(worktree, ".vct");
  fs.mkdirSync(worktree, { recursive: true });
  const env = {
    VCT_GLOBAL_DB_PATH: path.join(root, "global.db"),
    VCT_CONFIG_PATH: path.join(root, "vct.json"),
    VCT_ACTIVE_WORKSPACE_FILE: path.join(root, "active-workspace.json")
  };
  const openStores = [];
  t.after(() => {
    for (const s of openStores) {
      if (!s._closed) s.close();
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    worktree,
    vctDir,
    env,
    track(s) { openStores.push(s); return s; }
  };
}

function runShellPayload(cwd, commandLine) {
  return { cwd, sessionId: "hook-test", toolCall: { name: "run_command", args: { CommandLine: commandLine } } };
}

test("hook-utils - collectWorkspaceSnapshot reports legacy migration, corrupt profile error, and valid profile without side effects", (t) => {
  const ctx = createHookEnv(t, "vct-hooks-snap-");
  fs.mkdirSync(ctx.vctDir, { recursive: true });

  // 1) Legacy v1 file pending migration -> no profile.json created
  const legacyPath = path.join(ctx.vctDir, "brand-design-system.json");
  fs.writeFileSync(legacyPath, JSON.stringify({ name: "Old Brand" }), "utf8");
  const snapLegacy = collectWorkspaceSnapshot({ cwd: ctx.worktree, env: ctx.env });
  assert.equal(snapLegacy.profileConfigured, false);
  assert.equal(snapLegacy.profileNeedsMigration, true);
  assert.equal(snapLegacy.profileError, null);
  assert.equal(snapLegacy.profileLabel.includes("brand-design-system.json"), true);
  assert.equal(fs.existsSync(path.join(ctx.vctDir, "profile.json")), false);

  // 2) Corrupt profile.json -> sets profileError without crashing
  const profilePath = path.join(ctx.vctDir, "profile.json");
  fs.writeFileSync(profilePath, "{broken-json", "utf8");
  const snapBad = collectWorkspaceSnapshot({ cwd: ctx.worktree, env: ctx.env });
  assert.equal(snapBad.profileConfigured, false);
  assert.equal(snapBad.profileNeedsMigration, false);
  assert.match(snapBad.profileError, /Malformed profile JSON/i);
  assert.equal(snapBad.profileLabel.includes("Invalid .vct/profile.json"), true);
  assert.equal(snapBad.profileSig.startsWith("error:"), true);

  // 3) Valid v2 profile -> profileConfigured true
  const valid = resolveBundleProfile("neutral");
  fs.writeFileSync(profilePath, JSON.stringify(valid, null, 2), "utf8");
  const snapOk = collectWorkspaceSnapshot({ cwd: ctx.worktree, env: ctx.env });
  assert.equal(snapOk.profileConfigured, true);
  assert.equal(snapOk.profileNeedsMigration, false);
  assert.equal(snapOk.profileError, null);
  assert.equal(snapOk.profileLabel.includes("1920x1080"), true);

  // 4) Schema-invalid v1 profile.json read through a valid VctStore.peekProfile surfaces profileError cleanly
  const store = ctx.track(new VctStore({ dbPath: path.join(ctx.vctDir, "vct.db"), globalDbPath: ctx.env.VCT_GLOBAL_DB_PATH, env: ctx.env, cwd: ctx.worktree }));
  fs.writeFileSync(profilePath, JSON.stringify({ ...valid, schemaVersion: 1 }), "utf8");
  const snapBadStore = collectWorkspaceSnapshot({ cwd: ctx.worktree, store, env: ctx.env });
  assert.equal(snapBadStore.profileConfigured, false);
  assert.match(snapBadStore.profileError, /schemaVersion: expected 2, got 1/);
});

test("pre-tool-use - vct_render fails closed on corrupt vct.db", async (t) => {
  const ctx = createHookEnv(t, "vct-hooks-corruptdb-");
  fs.mkdirSync(ctx.vctDir, { recursive: true });
  const dbPath = path.join(ctx.vctDir, "vct.db");
  fs.writeFileSync(dbPath, "NOT A VALID SQLITE DATABASE FILE", "utf8");

  const opened = openHookStoreWithStatus(ctx.worktree, ctx.env);
  assert.equal(opened.store, null);
  assert.equal(typeof opened.error, "string");

  const res = await handlePreToolUse(
    {
      cwd: ctx.worktree,
      sessionId: "hook-corrupt",
      toolCall: { name: "vct_render", args: { projectDir: ctx.worktree, previewSeconds: 5 } }
    },
    { env: ctx.env }
  );
  assert.equal(res.decision, "deny");
  assert.equal(res.reason.includes("SQLite store failed to open/migrate"), true);
});

test("pre-tool-use - file mutation tools protect .vct/profile.json and legacy backup even when absent", async (t) => {
  const ctx = createHookEnv(t, "vct-hooks-files-");
  const validProfile = resolveBundleProfile("neutral");
  const validJson = JSON.stringify(validProfile, null, 2);
  const profilePath = path.join(ctx.vctDir, "profile.json");
  const legacyPath = path.join(ctx.vctDir, "brand-design-system.json");

  // Legacy backup blocked for ALL 5 mutation tools even when absent on disk
  for (const toolName of ["write_file", "edit_file", "replace_file_content", "multi_replace_file_content", "delete_file"]) {
    const res = await handlePreToolUse(
      {
        cwd: ctx.worktree,
        sessionId: "hook-legacy",
        toolCall: { name: toolName, args: { Path: legacyPath, Content: validJson, Target: "a", Replacement: "b", TargetContent: "a", ReplacementContent: "b", ReplacementChunks: [{ TargetContent: "a", ReplacementContent: "b" }] } }
      },
      { env: ctx.env }
    );
    assert.equal(res.decision, "deny", `${toolName} must block legacy backup`);
    assert.equal(res.reason.includes("brand-design-system.json"), true);
  }

  // write_file rejects empty, invalid JSON, and schema-invalid v1 for .vct/profile.json
  for (const badContent of ["", "   ", "{bad", JSON.stringify({ schemaVersion: 1, name: "v1" })]) {
    const res = await handlePreToolUse(
      { cwd: ctx.worktree, toolCall: { name: "write_file", args: { Path: profilePath, Content: badContent } } },
      { env: ctx.env }
    );
    assert.equal(res.decision, "deny");
  }

  // write_file allows schema-valid v2 profile
  const okWrite = await handlePreToolUse(
    { cwd: ctx.worktree, toolCall: { name: "write_file", args: { Path: profilePath, Content: validJson } } },
    { env: ctx.env }
  );
  assert.equal(okWrite.decision, "allow");

  // Write valid profile to disk, then verify corrupting edits are denied across edit tools
  fs.mkdirSync(ctx.vctDir, { recursive: true });
  fs.writeFileSync(profilePath, validJson, "utf8");

  const corruptEdit = await handlePreToolUse(
    { cwd: ctx.worktree, toolCall: { name: "edit_file", args: { Path: profilePath, Target: '"schemaVersion": 2', Replacement: '"schemaVersion": 1' } } },
    { env: ctx.env }
  );
  assert.equal(corruptEdit.decision, "deny");

  const corruptReplace = await handlePreToolUse(
    { cwd: ctx.worktree, toolCall: { name: "replace_file_content", args: { TargetFile: profilePath, TargetContent: '"fps": 30', ReplacementContent: '"fps": -5' } } },
    { env: ctx.env }
  );
  assert.equal(corruptReplace.decision, "deny");

  const corruptMulti = await handlePreToolUse(
    { cwd: ctx.worktree, toolCall: { name: "multi_replace_file_content", args: { TargetFile: profilePath, ReplacementChunks: [{ TargetContent: '"aspectRatio": "16:9"', ReplacementContent: '"aspectRatio": "0:0"' }] } } },
    { env: ctx.env }
  );
  assert.equal(corruptMulti.decision, "deny");

  const validEdit = await handlePreToolUse(
    { cwd: ctx.worktree, toolCall: { name: "edit_file", args: { Path: profilePath, Target: `"name": "${validProfile.name}"`, Replacement: '"name": "Updated Studio"' } } },
    { env: ctx.env }
  );
  assert.equal(validEdit.decision, "allow");

  const delProfile = await handlePreToolUse(
    { cwd: ctx.worktree, toolCall: { name: "delete_file", args: { Path: profilePath } } },
    { env: ctx.env }
  );
  assert.equal(delProfile.decision, "deny");
});

test("pre-tool-use - denies all shell bypass vectors targeting .vct/profile.json and .vct", async (t) => {
  const ctx = createHookEnv(t, "vct-hooks-deny-");
  const subDir = path.join(ctx.worktree, "sub");
  fs.mkdirSync(subDir, { recursive: true });

  const mustDeny = [
    `env -i rm .vct/profile.json`,
    `env -u FOO rm .vct/profile.json`,
    `env -C .vct rm profile.json`,
    `cmd /c "echo hi & del .vct\\profile.json"`,
    `cd /d .vct && rm profile.json`,
    `cd "sub\\" ; rm ../.vct/profile.json`,
    `Add-Content .vct/profile.json "{}"`,
    `Rename-Item .vct/profile.json .vct/old.json`,
    `echo hi | Tee-Object .vct/profile.json`,
    `sed -i 's/a/b/' .vct/profile.json`,
    `perl -pi -e 's/a/b/' .vct/profile.json`,
    `rm .vct//profile.json`,
    `rm -rf .vct`,
    `echo bad > ".vct/profile.json"`,
    `Copy-Item foo.json -Destination:.vct/profile.json`,
    `node -e "fs.cpSync('a', '.vct/profile.json')"`,
    `node -e "fs.openSync('.vct/profile.json', 'w')"`,
    `python -c "import os; os.replace('a', '.vct/profile.json')"`,
    `python -c "import shutil; shutil.copy('a', '.vct/profile.json')"`,
    `python -c "open('.vct/profile.json', 'r+')"`,
    `python -c "open('.vct/profile.json', 'rb+')"`,
    `python -c "open('.vct/profile.json', 'x')"`,
    `bash -c "echo \\"hi\\"; rm .vct/profile.json"`
  ];

  for (const cmd of mustDeny) {
    const res = await handlePreToolUse(runShellPayload(ctx.worktree, cmd), { env: ctx.env });
    assert.equal(res.decision, "deny", `Expected DENY for: ${cmd}`);
    assert.equal(typeof res.reason, "string");
    assert.equal(res.reason.includes("[video-creation-toolkit guard]"), true);
  }
});

test("pre-tool-use - allows safe read-only and unrelated shell commands", async (t) => {
  const ctx = createHookEnv(t, "vct-hooks-allow-");
  const mustAllow = [
    `Get-Content "my sc/.vct/profile.json"`,
    `rg "rm" .vct/profile.json`,
    `python -c "print(open('.vct/profile.json', 'r').read())"`,
    `node -e "console.log('abc'.replace('a', 'b'))"`,
    `ffmpeg -i in.mp4 out.mp4 2>&1`,
    `& "C:\\bin\\ffmpeg.exe" -version`
  ];

  for (const cmd of mustAllow) {
    const res = await handlePreToolUse(runShellPayload(ctx.worktree, cmd), { env: ctx.env });
    assert.equal(res.decision, "allow", `Expected ALLOW for: ${cmd} (got: ${res.reason || "none"})`);
  }
});

test("shell-parse - segment splitting, redirections, env chdir, and cd target resolution", () => {
  assert.deepEqual(splitShellSegments(`ffmpeg -i a.mp4 b.mp4 2>&1`), [`ffmpeg -i a.mp4 b.mp4 2>&1`]);
  assert.deepEqual(splitShellSegments(`echo hi & del x`), ["echo hi", "del x"]);
  assert.deepEqual(
    splitShellSegments(`bash -c "echo \\"hi\\"; rm .vct/profile.json"`),
    [`bash -c "echo \\"hi\\"; rm .vct/profile.json"`]
  );

  const tokens = tokenizeArgs(`echo hi > "my dir/out.txt" 2>&1`);
  const { args, writeTargets } = partitionRedirections(tokens);
  assert.deepEqual(args, ["echo", "hi"]);
  assert.deepEqual(writeTargets, ["my dir/out.txt"]);

  const lead = extractLeadingCommand(["FOO=1", "env", "-i", "-C", ".vct", "rm", "profile.json"]);
  assert.equal(lead.cmd, "rm");
  assert.equal(lead.envChdir, ".vct");
  assert.deepEqual(lead.rest, ["profile.json"]);

  assert.equal(resolveCdTarget(["/d", "sub"]), "sub");
  assert.equal(resolveCdTarget(["-LiteralPath", "my dir"]), "my dir");
  assert.equal(resolveCdTarget(["-Path:other"]), "other");
});
