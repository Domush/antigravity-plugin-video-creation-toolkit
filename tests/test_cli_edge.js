import test, { mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import {
  PLUGIN_DIR_NAME,
  LEGACY_PLUGIN_DIR_NAME,
  REQUIRED_FILES,
  REQUIRED_DIRS,
  loadPackageVersion,
  removePluginEntry,
  runCli
} from "../lib/cli.js";

const PKG_VERSION = loadPackageVersion(path.resolve(import.meta.dirname, ".."));

function createFakeBundle(bundleDir, version = PKG_VERSION) {
  fs.mkdirSync(bundleDir, { recursive: true });
  for (const file of REQUIRED_FILES) {
    const content =
      file === "package.json"
        ? JSON.stringify({ name: "antigravity-plugin-video-creation-toolkit", version })
        : `content:${file}`;
    fs.writeFileSync(path.join(bundleDir, file), content, "utf8");
  }
  for (const dir of REQUIRED_DIRS) {
    const subDir = path.join(bundleDir, dir);
    fs.mkdirSync(subDir, { recursive: true });
    fs.writeFileSync(path.join(subDir, "marker.txt"), `dir:${dir}`, "utf8");
  }
  return bundleDir;
}

function execCli(opts) {
  const outLines = [];
  const errLines = [];
  const res = runCli({
    ...opts,
    stdout: (msg = "") => outLines.push(String(msg)),
    stderr: (msg = "") => errLines.push(String(msg))
  });
  return { res, out: outLines.join("\n"), err: errLines.join("\n") };
}

function createDirLink(targetDir, linkPath) {
  fs.mkdirSync(path.dirname(linkPath), { recursive: true });
  fs.symlinkSync(targetDir, linkPath, process.platform === "win32" ? "junction" : "dir");
}

test("runCli - TypeError guards on argv, env, rootDir, and workspace cwd plus CLI flag guards", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-edge-guards-"));
  try {
    const bundleDir = createFakeBundle(path.join(tmpRoot, "bundle"), PKG_VERSION);

    for (const badArgv of [null, "install", {}, 42]) {
      assert.throws(
        () => runCli({ argv: badArgv, rootDir: bundleDir, env: {} }),
        (err) => err instanceof TypeError && err.message.includes("argv to be an array")
      );
    }

    for (const badEnv of [null, [], "env", 42]) {
      assert.throws(
        () => runCli({ argv: ["install"], rootDir: bundleDir, env: badEnv }),
        (err) => err instanceof TypeError && err.message.includes("env to be an object")
      );
    }

    for (const badRoot of ["", "   ", null, undefined, 42]) {
      assert.throws(
        () => runCli({ argv: ["--version"], rootDir: badRoot, env: {} }),
        (err) => err instanceof TypeError && err.message.includes("non-empty rootDir string")
      );
    }

    for (const badCwd of ["", "   ", null, 42]) {
      assert.throws(
        () => runCli({ argv: ["install", "--workspace"], rootDir: bundleDir, cwd: badCwd, env: {} }),
        (err) => err instanceof TypeError && err.message.includes("non-empty cwd string")
      );
      assert.throws(
        () => runCli({ argv: ["uninstall", "-w"], rootDir: bundleDir, cwd: badCwd, env: {} }),
        (err) => err instanceof TypeError && err.message.includes("non-empty cwd string")
      );
    }

    const unknownInstallFlag = execCli({ argv: ["install", "--bogus"], rootDir: bundleDir, env: {} });
    assert.deepEqual(unknownInstallFlag.res, { handled: true, exitCode: 1 });
    assert.ok(unknownInstallFlag.err.includes('Unknown option "--bogus" for install'));

    const unknownUninstallFlag = execCli({ argv: ["uninstall", "--bogus"], rootDir: bundleDir, env: {} });
    assert.deepEqual(unknownUninstallFlag.res, { handled: true, exitCode: 1 });
    assert.ok(unknownUninstallFlag.err.includes('Unknown option "--bogus" for uninstall'));

    const uninstallConflict = execCli({
      argv: ["uninstall", "--global", "--workspace"],
      rootDir: bundleDir,
      cwd: tmpRoot,
      env: { USERPROFILE: tmpRoot }
    });
    assert.deepEqual(uninstallConflict.res, { handled: true, exitCode: 1 });
    assert.ok(uninstallConflict.err.includes("Cannot specify both --global and --workspace for uninstall"));

    const whitespaceHome = execCli({
      argv: ["install"],
      rootDir: bundleDir,
      cwd: tmpRoot,
      env: { USERPROFILE: "   ", HOME: "\t\n" }
    });
    assert.deepEqual(whitespaceHome.res, { handled: true, exitCode: 1 });
    assert.ok(whitespaceHome.err.includes("Could not determine home directory"));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runCli - nested-path self-overwrite refusals (rootDir inside targetDir and targetDir inside rootDir)", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-edge-nested-"));
  try {
    const bundleDir = createFakeBundle(path.join(tmpRoot, "bundle"), PKG_VERSION);

    // 1. Exact workspace self-overwrite
    const selfWs = path.join(tmpRoot, "self-ws");
    const selfRoot = createFakeBundle(path.join(selfWs, ".gemini", "plugins", PLUGIN_DIR_NAME), PKG_VERSION);
    const selfRes = execCli({ argv: ["install", "-w"], rootDir: selfRoot, cwd: selfWs, env: {} });
    assert.deepEqual(selfRes.res, { handled: true, exitCode: 1 });
    assert.ok(selfRes.err.includes("matches or encloses source directory"));
    assert.ok(selfRes.err.includes("refusing self-overwrite"));

    // 2. targetDir encloses rootDir (rootDir nested inside targetDir)
    const encWs = path.join(tmpRoot, "enc-ws");
    const nestedBundle = createFakeBundle(
      path.join(encWs, ".gemini", "plugins", PLUGIN_DIR_NAME, "nested"),
      PKG_VERSION
    );
    const encRes = execCli({ argv: ["install", "-w"], rootDir: nestedBundle, cwd: encWs, env: {} });
    assert.deepEqual(encRes.res, { handled: true, exitCode: 1 });
    assert.ok(encRes.err.includes("matches or encloses source directory"));
    assert.ok(encRes.err.includes("refusing self-overwrite"));

    // 3. targetDir nested inside required source bundle directories (lib, sidecars)
    for (const dirName of ["lib", "sidecars"]) {
      const nestedRes = execCli({
        argv: ["install", "-w"],
        rootDir: bundleDir,
        cwd: path.join(bundleDir, dirName),
        env: {}
      });
      assert.deepEqual(nestedRes.res, { handled: true, exitCode: 1 });
      assert.ok(nestedRes.err.includes(`cannot be inside source bundle directory (${dirName})`));
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runCli - bundle validation rejects missing or non-matching required files and directories", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-edge-bundle-"));
  try {
    const targetHome = path.join(tmpRoot, "home");
    fs.mkdirSync(targetHome, { recursive: true });
    const expectedTarget = path.join(targetHome, ".gemini", "config", "plugins", PLUGIN_DIR_NAME);

    for (const missingFile of ["hooks.json", "mcp_config.json", "plugin.json", "server.js"]) {
      const bundleDir = createFakeBundle(path.join(tmpRoot, `missing-file-${missingFile}`), PKG_VERSION);
      fs.rmSync(path.join(bundleDir, missingFile));
      const res = execCli({
        argv: ["install"],
        rootDir: bundleDir,
        cwd: tmpRoot,
        env: { USERPROFILE: targetHome }
      });
      assert.deepEqual(res.res, { handled: true, exitCode: 1 });
      assert.ok(res.err.includes("Missing required plugin file"));
      assert.ok(res.err.includes(missingFile));
      assert.equal(fs.existsSync(expectedTarget), false);
    }

    // Required file path exists as a directory instead of a file
    const fileAsDirBundle = createFakeBundle(path.join(tmpRoot, "file-as-dir"), PKG_VERSION);
    fs.rmSync(path.join(fileAsDirBundle, "hooks.json"));
    fs.mkdirSync(path.join(fileAsDirBundle, "hooks.json"));
    const fileAsDirRes = execCli({
      argv: ["install"],
      rootDir: fileAsDirBundle,
      cwd: tmpRoot,
      env: { USERPROFILE: targetHome }
    });
    assert.deepEqual(fileAsDirRes.res, { handled: true, exitCode: 1 });
    assert.ok(fileAsDirRes.err.includes("Missing required plugin file"));
    assert.ok(fileAsDirRes.err.includes("hooks.json"));
    assert.equal(fs.existsSync(expectedTarget), false);

    for (const missingDir of ["sidecars", "presets", "tools", "assets"]) {
      const bundleDir = createFakeBundle(path.join(tmpRoot, `missing-dir-${missingDir}`), PKG_VERSION);
      fs.rmSync(path.join(bundleDir, missingDir), { recursive: true, force: true });
      const res = execCli({
        argv: ["install"],
        rootDir: bundleDir,
        cwd: tmpRoot,
        env: { USERPROFILE: targetHome }
      });
      assert.deepEqual(res.res, { handled: true, exitCode: 1 });
      assert.ok(res.err.includes("Missing required plugin directory"));
      assert.ok(res.err.includes(missingDir));
      assert.equal(fs.existsSync(expectedTarget), false);
    }

    // Required directory path exists as a regular file instead of a directory
    const dirAsFileBundle = createFakeBundle(path.join(tmpRoot, "dir-as-file"), PKG_VERSION);
    fs.rmSync(path.join(dirAsFileBundle, "presets"), { recursive: true, force: true });
    fs.writeFileSync(path.join(dirAsFileBundle, "presets"), "not-a-directory", "utf8");
    const dirAsFileRes = execCli({
      argv: ["install"],
      rootDir: dirAsFileBundle,
      cwd: tmpRoot,
      env: { USERPROFILE: targetHome }
    });
    assert.deepEqual(dirAsFileRes.res, { handled: true, exitCode: 1 });
    assert.ok(dirAsFileRes.err.includes("Missing required plugin directory"));
    assert.ok(dirAsFileRes.err.includes("presets"));
    assert.equal(fs.existsSync(expectedTarget), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runCli - symlink/junction replacement at targetDir, legacyDir uninstall, and active source in legacyDir", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-edge-links-"));
  try {
    const bundleDir = createFakeBundle(path.join(tmpRoot, "bundle"), PKG_VERSION);
    const tmpHome = path.join(tmpRoot, "home");
    const pluginsDir = path.join(tmpHome, ".gemini", "config", "plugins");
    const targetDir = path.join(pluginsDir, PLUGIN_DIR_NAME);
    const legacyDir = path.join(pluginsDir, LEGACY_PLUGIN_DIR_NAME);

    // 1. Real legacy directory removed on uninstall even when targetDir does not exist
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "old.txt"), "legacy-only", "utf8");
    const legacyOnlyUninst = execCli({
      argv: ["uninstall"],
      rootDir: bundleDir,
      cwd: tmpRoot,
      env: { USERPROFILE: tmpHome }
    });
    assert.deepEqual(legacyOnlyUninst.res, { handled: true, exitCode: 0 });
    assert.equal(fs.existsSync(legacyDir), false);
    assert.ok(legacyOnlyUninst.out.includes("Removed legacy plugin directory"));
    assert.equal(legacyOnlyUninst.out.includes("successfully removed"), false);
    assert.equal(legacyOnlyUninst.out.includes("Plugin not found at:"), false);

    // 2. Symlink/junction at both targetDir and legacyDir preserves external link target files on install & uninstall
    const externalTarget = path.join(tmpRoot, "external-repo");
    fs.mkdirSync(externalTarget, { recursive: true });
    const protectedFile = path.join(externalTarget, "keep.txt");
    fs.writeFileSync(protectedFile, "DO_NOT_DELETE", "utf8");

    createDirLink(externalTarget, legacyDir);
    createDirLink(externalTarget, targetDir);

    const instRes = execCli({
      argv: ["install"],
      rootDir: bundleDir,
      cwd: tmpRoot,
      env: { USERPROFILE: tmpHome }
    });
    assert.deepEqual(instRes.res, { handled: true, exitCode: 0 });
    assert.equal(fs.existsSync(legacyDir), false);
    assert.equal(fs.lstatSync(targetDir).isSymbolicLink(), false);
    assert.equal(fs.readFileSync(path.join(targetDir, "sidecars", "marker.txt"), "utf8"), "dir:sidecars");
    assert.ok(instRes.out.includes("Replaced symlinked plugin directory"));
    assert.ok(instRes.out.includes("Migrated legacy plugin directory"));
    assert.equal(fs.readFileSync(protectedFile, "utf8"), "DO_NOT_DELETE");

    createDirLink(externalTarget, legacyDir);
    const uninstRes = execCli({
      argv: ["uninstall"],
      rootDir: bundleDir,
      cwd: tmpRoot,
      env: { USERPROFILE: tmpHome }
    });
    assert.deepEqual(uninstRes.res, { handled: true, exitCode: 0 });
    assert.equal(fs.existsSync(legacyDir), false);
    assert.equal(fs.existsSync(targetDir), false);
    assert.ok(uninstRes.out.includes("successfully removed"));
    assert.ok(uninstRes.out.includes("Removed legacy plugin directory"));
    assert.equal(fs.readFileSync(protectedFile, "utf8"), "DO_NOT_DELETE");

    // 3. Skipping legacyDir removal when rootDir is equal to or nested inside legacyDir
    const activeWs = path.join(tmpRoot, "active-legacy-ws");
    const activeLegacyRoot = createFakeBundle(
      path.join(activeWs, ".gemini", "plugins", LEGACY_PLUGIN_DIR_NAME),
      PKG_VERSION
    );
    const activeRes = execCli({ argv: ["install", "-w"], rootDir: activeLegacyRoot, cwd: activeWs, env: {} });
    assert.deepEqual(activeRes.res, { handled: true, exitCode: 0 });
    assert.equal(fs.existsSync(activeLegacyRoot), true);
    assert.ok(activeRes.out.includes("Skipping automatic removal of active source directory"));

    const nestedWs = path.join(tmpRoot, "nested-legacy-ws");
    const nestedLegacySrc = createFakeBundle(
      path.join(nestedWs, ".gemini", "plugins", LEGACY_PLUGIN_DIR_NAME, "sub-bundle"),
      PKG_VERSION
    );
    const nestedRes = execCli({ argv: ["install", "-w"], rootDir: nestedLegacySrc, cwd: nestedWs, env: {} });
    assert.deepEqual(nestedRes.res, { handled: true, exitCode: 0 });
    assert.equal(fs.existsSync(nestedLegacySrc), true);
    assert.ok(nestedRes.out.includes("Skipping automatic removal of active source directory"));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runCli & removePluginEntry - mocked EACCES lstatSync/rmSync error handling and entry guards", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-edge-eacces-"));
  try {
    const bundleDir = createFakeBundle(path.join(tmpRoot, "bundle"), PKG_VERSION);

    for (const invalidPath of ["", "   ", null, undefined, 42, {}]) {
      assert.throws(
        () => removePluginEntry(invalidPath),
        (err) => err instanceof TypeError && err.message.includes("non-empty entryPath string")
      );
    }
    const fsRoot = path.parse(tmpRoot).root;
    assert.throws(() => removePluginEntry(fsRoot), /Refusing to remove filesystem root/);
    assert.equal(removePluginEntry(path.join(tmpRoot, "does-not-exist")), false);

    // Mocked EACCES on lstatSync propagates through removePluginEntry, uninstall, and install
    const lstatMock = mock.method(fs, "lstatSync", () => {
      const err = new Error("Simulated EACCES");
      err.code = "EACCES";
      throw err;
    });
    try {
      assert.throws(
        () => removePluginEntry(path.join(tmpRoot, "some-entry")),
        (err) => err.code === "EACCES" && err.message === "Simulated EACCES"
      );

      const uninstErr = execCli({ argv: ["uninstall", "-w"], rootDir: bundleDir, cwd: tmpRoot, env: {} });
      assert.deepEqual(uninstErr.res, { handled: true, exitCode: 1 });
      assert.ok(uninstErr.err.includes("Uninstall failed: Simulated EACCES"));

      const instErr = execCli({ argv: ["install", "-w"], rootDir: bundleDir, cwd: tmpRoot, env: {} });
      assert.deepEqual(instErr.res, { handled: true, exitCode: 1 });
      assert.ok(instErr.err.includes("Installation failed: Simulated EACCES"));
    } finally {
      lstatMock.mock.restore();
    }

    // Non-lock error (EACCES) during legacyDir removal aborts install with exitCode 1
    const wsWithLegacy = path.join(tmpRoot, "ws-legacy-eacces");
    const legacyDir = path.join(wsWithLegacy, ".gemini", "plugins", LEGACY_PLUGIN_DIR_NAME);
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "locked.txt"), "data", "utf8");

    const origRmSync = fs.rmSync.bind(fs);
    const rmMock = mock.method(fs, "rmSync", (target, options) => {
      if (path.resolve(target) === path.resolve(legacyDir)) {
        const err = new Error("Simulated legacy EACCES");
        err.code = "EACCES";
        throw err;
      }
      return origRmSync(target, options);
    });
    try {
      const legacyErrRes = execCli({
        argv: ["install", "-w"],
        rootDir: bundleDir,
        cwd: wsWithLegacy,
        env: {}
      });
      assert.deepEqual(legacyErrRes.res, { handled: true, exitCode: 1 });
      assert.ok(legacyErrRes.err.includes("Installation failed: Simulated legacy EACCES"));
    } finally {
      rmMock.mock.restore();
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runCli - active-session lock on legacyDir logs warning and completes install with exitCode 0", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-edge-lock-"));
  let lockHolder = null;
  let spawnErrored = false;

  try {
    const bundleDir = createFakeBundle(path.join(tmpRoot, "bundle"), PKG_VERSION);
    const tmpHome = path.join(tmpRoot, "home");
    const pluginsDir = path.join(tmpHome, ".gemini", "config", "plugins");
    const targetDir = path.join(pluginsDir, PLUGIN_DIR_NAME);
    const legacyDir = path.join(pluginsDir, LEGACY_PLUGIN_DIR_NAME);
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "active.lock"), "in-use", "utf8");

    lockHolder = spawn(
      process.execPath,
      ["-e", "process.stdout.write('READY\\n'); process.stdin.resume();"],
      { cwd: legacyDir, stdio: ["pipe", "pipe", "pipe"] }
    );
    lockHolder.on("error", () => {
      spawnErrored = true;
    });

    await new Promise((resolve, reject) => {
      let buf = "";
      let timer = null;
      const cleanup = () => {
        clearTimeout(timer);
        lockHolder.off("error", onError);
        lockHolder.off("exit", onExit);
        lockHolder.stdout.off("data", onData);
      };
      const onError = (err) => {
        spawnErrored = true;
        cleanup();
        reject(err);
      };
      const onExit = (code) => {
        cleanup();
        reject(new Error(`Lock-holder child exited prematurely with code ${code}`));
      };
      const onData = (chunk) => {
        buf += chunk.toString("utf8");
        if (buf.includes("READY")) {
          cleanup();
          resolve();
        }
      };
      timer = setTimeout(() => {
        cleanup();
        reject(new Error("Timed out waiting for lock-holder child process to become ready"));
      }, 5000);
      lockHolder.once("error", onError);
      lockHolder.once("exit", onExit);
      lockHolder.stdout.on("data", onData);
    });

    const r = execCli({ argv: ["install"], rootDir: bundleDir, cwd: tmpRoot, env: { USERPROFILE: tmpHome } });
    assert.deepEqual(r.res, { handled: true, exitCode: 0 });
    assert.equal(fs.existsSync(path.join(targetDir, "server.js")), true);
    assert.equal(fs.readFileSync(path.join(targetDir, "sidecars", "marker.txt"), "utf8"), "dir:sidecars");
    assert.ok(r.out.includes("Installation complete!"));

    if (process.platform === "win32") {
      assert.equal(fs.existsSync(legacyDir), true);
      assert.equal(r.out.includes("Migrated legacy plugin directory"), false);
      assert.ok(r.err.includes(legacyDir), `Expected legacyDir in stderr warning: ${r.err}`);
      assert.ok(r.err.includes("currently in use by an active session"));
      assert.match(r.err, /\((EPERM|EBUSY|ENOTEMPTY)\)/);
    } else {
      assert.equal(r.err, "");
      assert.equal(fs.existsSync(legacyDir), false);
      assert.ok(r.out.includes("Migrated legacy plugin directory"));
    }
  } finally {
    if (
      lockHolder &&
      lockHolder.pid !== undefined &&
      !spawnErrored &&
      lockHolder.exitCode === null &&
      lockHolder.signalCode === null
    ) {
      await new Promise((resolve) => {
        let settled = false;
        let killTimer = null;
        let hardTimer = null;
        const finish = () => {
          if (settled) return;
          settled = true;
          clearTimeout(killTimer);
          clearTimeout(hardTimer);
          lockHolder.off("exit", finish);
          resolve();
        };
        lockHolder.once("exit", finish);
        killTimer = setTimeout(() => {
          if (lockHolder.exitCode === null && lockHolder.signalCode === null) {
            lockHolder.kill("SIGKILL");
          }
        }, 1500);
        hardTimer = setTimeout(finish, 3000);
        lockHolder.kill();
      });
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
