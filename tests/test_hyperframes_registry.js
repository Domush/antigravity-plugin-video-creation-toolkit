import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  installHyperframesRegistryItem,
  parseRegistryJsonOutput,
  resolveHyperframesCli,
  searchHyperframesRegistry
} from "../lib/hyperframes-registry.js";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function withTempDir(prefix, fn) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(tmpRoot);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

async function withTempDirAsync(prefix, fn) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return await fn(tmpRoot);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}

test("resolveHyperframesCli - HYPERFRAMES_CLI env overrides, Windows extensionless expansion, directory rejection, and missing errors", () => {
  withTempDir("vct-hf-env-", (tmpRoot) => {
    const binFile = path.join(tmpRoot, "hyperframes.cmd");
    const jsScript = path.join(tmpRoot, "custom-hf.mjs");
    const dirCollision = path.join(tmpRoot, "hf-dir");
    fs.writeFileSync(binFile, "@echo off\r\n", "utf8");
    fs.writeFileSync(jsScript, "console.log('{}');\n", "utf8");
    fs.mkdirSync(dirCollision, { recursive: true });

    const absBin = resolveHyperframesCli({ cwd: tmpRoot, env: { HYPERFRAMES_CLI: binFile } });
    assert.deepEqual(absBin, { command: binFile, prefixArgs: [], source: "env" });

    const relScript = resolveHyperframesCli({ cwd: tmpRoot, env: { HYPERFRAMES_CLI: "custom-hf.mjs" } });
    assert.deepEqual(relScript, { command: process.execPath, prefixArgs: [jsScript], source: "env" });

    const seenCandidates = [];
    const winOverride = resolveHyperframesCli({
      cwd: tmpRoot,
      env: { HYPERFRAMES_CLI: "hf-shim" },
      platform: "win32",
      pathFinder: (candidates) => {
        seenCandidates.push(candidates);
        return "C:\\tools\\hf-shim.cmd";
      }
    });
    assert.deepEqual(seenCandidates, [["hf-shim.cmd", "hf-shim.bat", "hf-shim.exe", "hf-shim"]]);
    assert.deepEqual(winOverride, { command: "C:\\tools\\hf-shim.cmd", prefixArgs: [], source: "env" });

    assert.throws(
      () => resolveHyperframesCli({ cwd: tmpRoot, env: { HYPERFRAMES_CLI: dirCollision } }),
      (err) => err instanceof Error && err.message.includes("Configured HYPERFRAMES_CLI does not exist or is not executable")
    );
    assert.throws(
      () => resolveHyperframesCli({ cwd: tmpRoot, env: { HYPERFRAMES_CLI: path.join(tmpRoot, "missing-hf.cmd") } }),
      (err) => err instanceof Error && err.message.includes("Configured HYPERFRAMES_CLI does not exist or is not executable")
    );
    for (const invalidVal of ["", "   ", 123, {}]) {
      assert.throws(
        () => resolveHyperframesCli({ cwd: tmpRoot, env: { HYPERFRAMES_CLI: invalidVal } }),
        (err) => err instanceof TypeError && err.message.includes("HYPERFRAMES_CLI must be a non-empty binary or script path")
      );
    }
  });
});

test("resolveHyperframesCli - workspace local bin, Windows PATH .cmd precedence, skills launcher, homeDir safety, and npx fallback", () => {
  withTempDir("vct-hf-prec-", (tmpRoot) => {
    const workspaceWin = path.join(tmpRoot, "ws-win");
    const winLocalBin = path.join(workspaceWin, "node_modules", ".bin", "hyperframes.cmd");
    fs.mkdirSync(path.dirname(winLocalBin), { recursive: true });
    fs.writeFileSync(winLocalBin, "@echo off\r\n", "utf8");
    const fromWinWs = resolveHyperframesCli({
      cwd: workspaceWin,
      env: {},
      platform: "win32",
      pathFinder: () => "C:\\global\\hyperframes.cmd"
    });
    assert.deepEqual(fromWinWs, { command: winLocalBin, prefixArgs: [], source: "workspace" });

    const workspacePosix = path.join(tmpRoot, "ws-posix");
    const posixLocalBin = path.join(workspacePosix, "node_modules", ".bin", "hyperframes");
    fs.mkdirSync(path.dirname(posixLocalBin), { recursive: true });
    fs.writeFileSync(posixLocalBin, "#!/bin/sh\n", "utf8");
    const fromPosixWs = resolveHyperframesCli({
      cwd: workspacePosix,
      env: {},
      platform: "linux",
      pathFinder: () => "/usr/local/bin/hyperframes"
    });
    assert.deepEqual(fromPosixWs, { command: posixLocalBin, prefixArgs: [], source: "workspace" });

    // Directory named like local bin must not be treated as a binary
    const dirBinWs = path.join(tmpRoot, "ws-dir-bin");
    fs.mkdirSync(path.join(dirBinWs, "node_modules", ".bin", "hyperframes"), { recursive: true });
    const dirSkipped = resolveHyperframesCli({
      cwd: dirBinWs,
      env: {},
      platform: "linux",
      homeDir: null,
      pathFinder: (candidates) => (candidates.includes("npx") ? "/usr/bin/npx" : null)
    });
    assert.equal(dirSkipped.source, "npx");

    // Windows PATH candidates check .cmd before .exe and extensionless POSIX shim
    const pathChecks = [];
    const pathBinDir = path.join(tmpRoot, "path-bin");
    fs.mkdirSync(pathBinDir, { recursive: true });
    const posixShim = path.join(pathBinDir, "hyperframes");
    const cmdShim = path.join(pathBinDir, "hyperframes.cmd");
    fs.writeFileSync(posixShim, "#!/bin/sh\n", "utf8");
    fs.writeFileSync(cmdShim, "@echo off\r\n", "utf8");

    const fromPathMock = resolveHyperframesCli({
      cwd: tmpRoot,
      env: { PATH: pathBinDir },
      platform: "win32",
      pathFinder: (candidates) => {
        pathChecks.push(candidates);
        return candidates[0] === "hyperframes.cmd" ? cmdShim : null;
      }
    });
    assert.deepEqual(pathChecks[0], ["hyperframes.cmd", "hyperframes.exe", "hyperframes"]);
    assert.deepEqual(fromPathMock, { command: cmdShim, prefixArgs: [], source: "path" });

    if (process.platform === "win32") {
      const fromRealWinPath = resolveHyperframesCli({
        cwd: tmpRoot,
        env: { PATH: pathBinDir, PATHEXT: ".EXE;.CMD;.BAT" }
      });
      assert.deepEqual(fromRealWinPath, { command: cmdShim, prefixArgs: [], source: "path" });
    }

    // Skills launcher via homeDir
    const fakeHome = path.join(tmpRoot, "home");
    const skillsScript = path.join(fakeHome, ".gemini", "config", "skills", "hyperframes", "scripts", "plugin-cli.mjs");
    fs.mkdirSync(path.dirname(skillsScript), { recursive: true });
    fs.writeFileSync(skillsScript, "export {};\n", "utf8");
    const fromSkills = resolveHyperframesCli({ cwd: tmpRoot, env: {}, homeDir: fakeHome, pathFinder: () => null });
    assert.deepEqual(fromSkills, { command: process.execPath, prefixArgs: [skillsScript], source: "skills" });

    // Safe handling when homeDir is null / empty / missing -> falls back to npx --no-install
    for (const missingHome of [null, "", "   ", path.join(tmpRoot, "no-such-home")]) {
      const npxChecks = [];
      const fromNpx = resolveHyperframesCli({
        cwd: tmpRoot,
        env: {},
        platform: "win32",
        homeDir: missingHome,
        pathFinder: (candidates) => {
          npxChecks.push(candidates);
          return candidates.includes("npx.cmd") ? "C:\\node\\npx.cmd" : null;
        }
      });
      assert.deepEqual(npxChecks, [["hyperframes.cmd", "hyperframes.exe", "hyperframes"], ["npx.cmd", "npx"]]);
      assert.deepEqual(fromNpx, { command: "C:\\node\\npx.cmd", prefixArgs: ["--no-install", "hyperframes"], source: "npx" });
    }

    // Fail-fast install guidance when no runner exists
    assert.throws(
      () => resolveHyperframesCli({ cwd: tmpRoot, env: {}, homeDir: null, pathFinder: () => null }),
      (err) =>
        err instanceof Error &&
        err.message === 'HyperFrames CLI not found. Install it with "npm install --save-dev hyperframes" or set HYPERFRAMES_CLI.'
    );
  });
});

test("parseRegistryJsonOutput & searchHyperframesRegistry - positive paths, stdout parsing, and npx error wrapping", async () => {
  await withTempDirAsync("vct-hf-search-", async (tmpRoot) => {
    const fakeCli = path.join(tmpRoot, "node_modules", ".bin", process.platform === "win32" ? "hyperframes.cmd" : "hyperframes");
    fs.mkdirSync(path.dirname(fakeCli), { recursive: true });
    fs.writeFileSync(fakeCli, "stub", "utf8");

    const calls = [];
    const sampleItems = [
      { name: "crt-scanlines", type: "block", tags: ["retro", "overlay"], description: "CRT effect" },
      { name: "film-grain", type: "block", tags: ["retro"], description: "35mm grain" },
      { name: "vhs-tracking", type: "block", tags: ["retro"], description: "VHS distortion" }
    ];

    const res = await searchHyperframesRegistry({
      cwd: tmpRoot,
      query: "  crt scanlines  ",
      type: " Block ",
      tag: "retro",
      onDevice: false,
      limit: 2,
      env: {},
      execRunner: async (cmd, args, opts) => {
        calls.push({ cmd, args, opts });
        return {
          stdout: [
            "npm warn exec Notice: cached metadata",
            JSON.stringify({
              tier: "words",
              shown: 3,
              total: 452,
              dropped: 1,
              unindexed: 0,
              warnings: ["Showing top matches"],
              results: sampleItems
            }, null, 2),
            "Done in 0.14s."
          ].join("\n"),
          stderr: ""
        };
      }
    });

    assert.equal(calls.length, 1);
    assert.equal(calls[0].cmd, fakeCli);
    assert.deepEqual(calls[0].args, ["catalog", "--json", "--type=block", "--tag=retro", "--query=crt scanlines"]);
    assert.equal(calls[0].opts.timeoutMs, 30000);
    assert.equal(res.ok, true);
    assert.equal(res.tier, "words");
    assert.equal(res.totalMatches, 3);
    assert.equal(res.returned, 2);
    assert.deepEqual(res.items.map((i) => i.name), ["crt-scanlines", "film-grain"]);
    assert.equal(res.meta.cliSource, "workspace");
    assert.equal(res.meta.catalogTotal, 452);
    assert.equal(res.meta.dropped, 1);
    assert.deepEqual(res.meta.warnings, ["Showing top matches"]);

    // onDevice: true + array-root JSON with leading/trailing noise + whitespace query normalization
    const onDeviceCalls = [];
    const onDeviceRes = await searchHyperframesRegistry({
      cwd: tmpRoot,
      query: "   ",
      type: "component",
      onDevice: true,
      limit: 10,
      env: {},
      execRunner: async (cmd, args, opts) => {
        onDeviceCalls.push({ cmd, args, opts });
        return {
          stdout: ["Initializing on-device index...", JSON.stringify([{ name: "kinetic-headline", type: "component" }]), "Telemetry skipped"].join("\n"),
          stderr: ""
        };
      }
    });
    assert.deepEqual(onDeviceCalls[0].args, ["catalog", "--json", "--type=component", "--on-device", "--yes"]);
    assert.equal(onDeviceCalls[0].opts.timeoutMs, 120000);
    assert.equal(onDeviceRes.tier, "on-device");
    assert.equal(onDeviceRes.totalMatches, 1);
    assert.equal(onDeviceRes.returned, 1);
    assert.equal(onDeviceRes.items[0].name, "kinetic-headline");

    // Exit 0 payloads with ok: false or error must fail fast
    for (const errPayload of [JSON.stringify({ ok: false }), JSON.stringify({ error: "registry offline" }), JSON.stringify({ ok: true, error: { message: "bad tag filter" } })]) {
      assert.throws(
        () => parseRegistryJsonOutput(errPayload, "", "hyperframes catalog"),
        (err) => err instanceof Error && err.message.includes("hyperframes catalog reported an error:")
      );
    }
    for (const badOut of ["", "not json at all", "{broken", "warn line\nstill not json"]) {
      assert.throws(
        () => parseRegistryJsonOutput(badOut, "stderr detail", "hyperframes catalog"),
        (err) => err instanceof Error && err.message.includes("hyperframes catalog did not return valid JSON on stdout")
      );
    }

    // npx invocation failure produces actionable install guidance
    await assert.rejects(
      () =>
        searchHyperframesRegistry({
          cwd: path.join(tmpRoot, "empty-ws"),
          env: {},
          fileExists: () => false,
          pathFinder: (names) => (names.includes("npx") || names.includes("npx.cmd") ? "npx" : null),
          execRunner: async () => {
            throw new Error("npm ERR! could not determine executable to run");
          }
        }),
      (err) => err instanceof Error && err.message.includes("HyperFrames CLI is unavailable via npx") && err.message.includes("npm install --save-dev hyperframes")
    );
  });
});

test("searchHyperframesRegistry - negative and security validation", async () => {
  await withTempDirAsync("vct-hf-search-neg-", async (tmpRoot) => {
    const runner = async () => {
      throw new Error("execRunner must not be called on invalid input");
    };
    for (const badType of ["widget", "preset", 123, []]) {
      await assert.rejects(() => searchHyperframesRegistry({ cwd: tmpRoot, type: badType, execRunner: runner }), TypeError);
    }
    for (const badTag of ["", "   ", "--all", "-x", "a b", "a\tb", "a..b", "a/b", "a\\b", "a\nb", "a\rb", "a\0b", 42]) {
      await assert.rejects(() => searchHyperframesRegistry({ cwd: tmpRoot, tag: badTag, execRunner: runner }), TypeError);
    }
    for (const badQuery of ["line1\nline2", "line1\rline2", "null\0byte", 42, ["crt"]]) {
      await assert.rejects(() => searchHyperframesRegistry({ cwd: tmpRoot, query: badQuery, execRunner: runner }), TypeError);
    }
    for (const badOnDevice of ["true", 1, null, {}]) {
      await assert.rejects(() => searchHyperframesRegistry({ cwd: tmpRoot, onDevice: badOnDevice, execRunner: runner }), TypeError);
    }
    for (const badLimit of [0, -1, 201, 1.5, Number.NaN, "10"]) {
      await assert.rejects(
        () => searchHyperframesRegistry({ cwd: tmpRoot, limit: badLimit, execRunner: runner }),
        (err) => err instanceof TypeError && err.message.includes("limit must be an integer between 1 and 200")
      );
    }
    for (const badCwd of ["", "   ", 123]) {
      await assert.rejects(
        () => searchHyperframesRegistry({ cwd: badCwd, execRunner: runner }),
        (err) => err instanceof TypeError && err.message.includes("cwd must be a non-empty directory path string")
      );
    }
  });
});

test("installHyperframesRegistryItem - positive, negative, security, and plugin-root guard", async () => {
  await withTempDirAsync("vct-hf-add-", async (tmpRoot) => {
    const cliFile = path.join(tmpRoot, "hf-cli.cmd");
    const workspace = path.join(tmpRoot, "project");
    const regularFile = path.join(tmpRoot, "not-a-dir.txt");
    fs.writeFileSync(cliFile, "@echo off\r\n", "utf8");
    fs.mkdirSync(workspace, { recursive: true });
    fs.writeFileSync(regularFile, "file", "utf8");

    const addCalls = [];
    const singleRes = await installHyperframesRegistryItem({
      cwd: workspace,
      names: "crt-scanlines",
      vars: { intensity: 0.5, label: "REC" },
      force: true,
      env: { HYPERFRAMES_CLI: cliFile },
      execRunner: async (cmd, args, opts) => {
        addCalls.push({ cmd, args, opts });
        return {
          stdout: [
            "Installing block...",
            JSON.stringify({
              files: [{ path: "src/blocks/crt-scanlines.html", overwritten: true }],
              snippet: '<div data-hf-block="crt-scanlines"></div>',
              dependencies: ["gsap"]
            })
          ].join("\n"),
          stderr: ""
        };
      }
    });

    assert.equal(addCalls.length, 1);
    assert.equal(addCalls[0].cmd, cliFile);
    assert.deepEqual(addCalls[0].args, [
      "add",
      "crt-scanlines",
      `--dir=${workspace}`,
      "--no-clipboard",
      "--json",
      "--force",
      '--vars={"intensity":0.5,"label":"REC"}'
    ]);
    assert.equal(addCalls[0].opts.timeoutMs, 120000);
    assert.equal(singleRes.ok, true);
    assert.deepEqual(singleRes.names, ["crt-scanlines"]);
    assert.equal(singleRes.projectDir, workspace);
    assert.equal(singleRes.files.length, 1);
    assert.equal(singleRes.snippet, '<div data-hf-block="crt-scanlines"></div>');
    assert.deepEqual(singleRes.dependencies, ["gsap"]);

    // Array names deduplication + string vars JSON + force: false omits --force
    const multiCalls = [];
    const multiRes = await installHyperframesRegistryItem({
      cwd: workspace,
      names: ["crt-scanlines", "film-grain", "crt-scanlines"],
      vars: '{"opacity":0.25}',
      force: false,
      env: { HYPERFRAMES_CLI: cliFile },
      execRunner: async (_cmd, args) => {
        multiCalls.push(args);
        return {
          stdout: JSON.stringify({
            writtenFiles: ["src/blocks/crt-scanlines.html", "src/blocks/film-grain.html"],
            includeSnippet: "<hf-include />"
          }),
          stderr: ""
        };
      }
    });
    assert.deepEqual(multiCalls[0], ["add", "crt-scanlines", "film-grain", `--dir=${workspace}`, "--no-clipboard", "--json", '--vars={"opacity":0.25}']);
    assert.deepEqual(multiRes.names, ["crt-scanlines", "film-grain"]);
    assert.deepEqual(multiRes.files, ["src/blocks/crt-scanlines.html", "src/blocks/film-grain.html"]);
    assert.equal(multiRes.snippet, "<hf-include />");
    assert.deepEqual(multiRes.dependencies, []);

    const neverRun = async () => {
      throw new Error("execRunner must not be called on invalid input");
    };
    for (const badNames of ["", "   ", [], null, undefined, 42, [""], [123], "--force", "-x", ["ok", "--dir=/tmp"], "../foo", "a..b", "a/b", "a\\b", "a b", "a\0b"]) {
      await assert.rejects(() => installHyperframesRegistryItem({ cwd: workspace, names: badNames, env: { HYPERFRAMES_CLI: cliFile }, execRunner: neverRun }), TypeError);
    }
    for (const badVars of ["not-json", "", "   ", "[]", "42", "null", [], 123, true]) {
      await assert.rejects(() => installHyperframesRegistryItem({ cwd: workspace, names: "crt-scanlines", vars: badVars, env: { HYPERFRAMES_CLI: cliFile }, execRunner: neverRun }), TypeError);
    }
    for (const badForce of ["true", 1, null]) {
      await assert.rejects(() => installHyperframesRegistryItem({ cwd: workspace, names: "crt-scanlines", force: badForce, env: { HYPERFRAMES_CLI: cliFile }, execRunner: neverRun }), TypeError);
    }
    for (const badCwd of ["", "   ", null, undefined, 42]) {
      await assert.rejects(() => installHyperframesRegistryItem({ cwd: badCwd, names: "crt-scanlines", execRunner: neverRun }), TypeError);
    }
    for (const nonDirCwd of [path.join(tmpRoot, "does-not-exist"), regularFile]) {
      await assert.rejects(
        () => installHyperframesRegistryItem({ cwd: nonDirCwd, names: "crt-scanlines", execRunner: neverRun }),
        (err) => err instanceof Error && err.message.includes("Target workspace directory does not exist or is not a directory")
      );
    }
    for (const pluginPath of [REPO_ROOT, path.join(REPO_ROOT, "lib")]) {
      await assert.rejects(
        () => installHyperframesRegistryItem({ cwd: pluginPath, names: "crt-scanlines", execRunner: neverRun }),
        (err) => err instanceof Error && err.message.includes("Refusing to install HyperFrames registry items into the VCT plugin directory")
      );
    }
  });
});
