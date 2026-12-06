import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  PLUGIN_DIR_NAME,
  LEGACY_PLUGIN_DIR_NAME,
  REQUIRED_FILES,
  OPTIONAL_FILES,
  REQUIRED_DIRS,
  OPTIONAL_DIRS,
  loadPackageVersion,
  removePluginEntry,
  runCli
} from "../lib/cli.js";

const PKG_VERSION = loadPackageVersion(path.resolve(import.meta.dirname, ".."));

function createFakeBundle(bundleDir, version = PKG_VERSION, { withOptional = false } = {}) {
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
  if (withOptional) {
    for (const file of OPTIONAL_FILES) {
      fs.writeFileSync(path.join(bundleDir, file), `opt:${file}`, "utf8");
    }
    for (const dir of OPTIONAL_DIRS) {
      const subDir = path.join(bundleDir, dir);
      fs.mkdirSync(subDir, { recursive: true });
      fs.writeFileSync(path.join(subDir, "marker.txt"), `optdir:${dir}`, "utf8");
    }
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

test("loadPackageVersion - valid and fail-fast error cases", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-ver-"));
  try {
    for (const invalid of ["", "   ", null, undefined, 42]) {
      assert.throws(
        () => loadPackageVersion(invalid),
        (err) => err instanceof TypeError && err.message.includes("non-empty rootDir string")
      );
    }

    const missingDir = path.join(tmpRoot, "missing");
    fs.mkdirSync(missingDir);
    assert.throws(() => loadPackageVersion(missingDir), /Failed to read package\.json/);

    const badJsonDir = path.join(tmpRoot, "bad-json");
    fs.mkdirSync(badJsonDir);
    fs.writeFileSync(path.join(badJsonDir, "package.json"), "{invalid json", "utf8");
    assert.throws(() => loadPackageVersion(badJsonDir), /Failed to parse package\.json/);

    for (const [idx, payload] of [{}, { version: "" }, { version: "   " }, { version: 123 }].entries()) {
      const badVerDir = path.join(tmpRoot, `bad-ver-${idx}`);
      fs.mkdirSync(badVerDir);
      fs.writeFileSync(path.join(badVerDir, "package.json"), JSON.stringify(payload), "utf8");
      assert.throws(() => loadPackageVersion(badVerDir), /Invalid or missing "version" field/);
    }

    const validDir = path.join(tmpRoot, "valid");
    fs.mkdirSync(validDir);
    fs.writeFileSync(path.join(validDir, "package.json"), JSON.stringify({ version: ` ${PKG_VERSION} ` }), "utf8");
    assert.equal(loadPackageVersion(validDir), PKG_VERSION);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runCli - empty argv, --help, and --version", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-help-"));
  try {
    const bundleDir = createFakeBundle(path.join(tmpRoot, "bundle"), PKG_VERSION);

    const empty = execCli({ argv: [], rootDir: bundleDir, env: {} });
    assert.deepEqual(empty.res, { handled: false, exitCode: 0 });
    assert.equal(empty.out, "");
    assert.equal(empty.err, "");

    for (const flag of ["--version", "-v"]) {
      const r = execCli({ argv: [flag], rootDir: bundleDir, env: {} });
      assert.deepEqual(r.res, { handled: true, exitCode: 0 });
      assert.equal(r.out, `antigravity-plugin-video-creation-toolkit v${PKG_VERSION}`);
      assert.equal(r.err, "");
    }

    for (const flag of ["--help", "-h"]) {
      const r = execCli({ argv: [flag], rootDir: bundleDir, env: {} });
      assert.deepEqual(r.res, { handled: true, exitCode: 0 });
      assert.ok(r.out.includes(`Antigravity Video Creation Toolkit CLI (v${PKG_VERSION})`));
      assert.ok(r.out.includes("--global, -g"));
      assert.ok(r.out.includes("--workspace, -w"));
    }

    const extraVer = execCli({ argv: ["--version", "--extra"], rootDir: bundleDir, env: {} });
    assert.deepEqual(extraVer.res, { handled: true, exitCode: 1 });
    assert.ok(extraVer.err.includes("Unknown option(s) for --version"));

    const extraHelp = execCli({ argv: ["-h", "extra"], rootDir: bundleDir, env: {} });
    assert.deepEqual(extraHelp.res, { handled: true, exitCode: 1 });
    assert.ok(extraHelp.err.includes("Unknown option(s) for -h"));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runCli - global and workspace install/uninstall with required and optional bundle items", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-inst-"));
  try {
    const bundleDir = createFakeBundle(path.join(tmpRoot, "bundle"), PKG_VERSION, { withOptional: true });
    const tmpHome = path.join(tmpRoot, "home-userprofile");
    const tmpAltHome = path.join(tmpRoot, "home-posix");
    const tmpWorkspace = path.join(tmpRoot, "workspace");
    fs.mkdirSync(tmpHome);
    fs.mkdirSync(tmpAltHome);
    fs.mkdirSync(tmpWorkspace);

    const inst = execCli({ argv: ["install"], rootDir: bundleDir, cwd: tmpRoot, env: { USERPROFILE: tmpHome } });
    assert.deepEqual(inst.res, { handled: true, exitCode: 0 });
    const globalTarget = path.join(tmpHome, ".gemini", "config", "plugins", PLUGIN_DIR_NAME);
    assert.ok(inst.out.includes(globalTarget));

    for (const file of [...REQUIRED_FILES, ...OPTIONAL_FILES]) {
      assert.equal(fs.existsSync(path.join(globalTarget, file)), true, `Missing installed file ${file}`);
    }
    for (const dir of REQUIRED_DIRS) {
      assert.equal(fs.readFileSync(path.join(globalTarget, dir, "marker.txt"), "utf8"), `dir:${dir}`);
    }
    for (const dir of OPTIONAL_DIRS) {
      assert.equal(fs.readFileSync(path.join(globalTarget, dir, "marker.txt"), "utf8"), `optdir:${dir}`);
    }

    const uninst = execCli({ argv: ["uninstall", "-g"], rootDir: bundleDir, cwd: tmpRoot, env: { USERPROFILE: tmpHome } });
    assert.deepEqual(uninst.res, { handled: true, exitCode: 0 });
    assert.equal(fs.existsSync(globalTarget), false);
    assert.ok(uninst.out.includes("successfully removed"));

    const absent = execCli({ argv: ["uninstall"], rootDir: bundleDir, cwd: tmpRoot, env: { USERPROFILE: tmpHome } });
    assert.deepEqual(absent.res, { handled: true, exitCode: 0 });
    assert.ok(absent.out.includes("Plugin not found at:"));

    const homeFb = execCli({ argv: ["install", "--global"], rootDir: bundleDir, cwd: tmpRoot, env: { HOME: tmpAltHome } });
    assert.deepEqual(homeFb.res, { handled: true, exitCode: 0 });
    assert.equal(
      fs.existsSync(path.join(tmpAltHome, ".gemini", "config", "plugins", PLUGIN_DIR_NAME, "server.js")),
      true
    );

    const wsInst = execCli({ argv: ["install", "--workspace"], rootDir: bundleDir, cwd: tmpWorkspace, env: {} });
    assert.deepEqual(wsInst.res, { handled: true, exitCode: 0 });
    const wsTarget = path.join(tmpWorkspace, ".gemini", "plugins", PLUGIN_DIR_NAME);
    assert.equal(fs.existsSync(path.join(wsTarget, "plugin.json")), true);

    const wsUninst = execCli({ argv: ["uninstall", "-w"], rootDir: bundleDir, cwd: tmpWorkspace, env: {} });
    assert.deepEqual(wsUninst.res, { handled: true, exitCode: 0 });
    assert.equal(fs.existsSync(wsTarget), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runCli - legacy directory and symlink/junction safety", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-legacy-"));
  try {
    const bundleDir = createFakeBundle(path.join(tmpRoot, "bundle"), PKG_VERSION);
    const tmpHome = path.join(tmpRoot, "home");
    const pluginsDir = path.join(tmpHome, ".gemini", "config", "plugins");
    const targetDir = path.join(pluginsDir, PLUGIN_DIR_NAME);
    const legacyDir = path.join(pluginsDir, LEGACY_PLUGIN_DIR_NAME);

    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(path.join(legacyDir, "old.txt"), "legacy", "utf8");

    const r1 = execCli({ argv: ["install"], rootDir: bundleDir, cwd: tmpRoot, env: { USERPROFILE: tmpHome } });
    assert.deepEqual(r1.res, { handled: true, exitCode: 0 });
    assert.equal(fs.existsSync(legacyDir), false);
    assert.equal(fs.existsSync(targetDir), true);

    const externalTarget = path.join(tmpRoot, "external-target");
    fs.mkdirSync(externalTarget, { recursive: true });
    fs.writeFileSync(path.join(externalTarget, "keep.txt"), "keep", "utf8");
    createDirLink(externalTarget, legacyDir);

    const r2 = execCli({ argv: ["install"], rootDir: bundleDir, cwd: tmpRoot, env: { USERPROFILE: tmpHome } });
    assert.deepEqual(r2.res, { handled: true, exitCode: 0 });
    assert.equal(fs.existsSync(legacyDir), false);
    assert.equal(fs.readFileSync(path.join(externalTarget, "keep.txt"), "utf8"), "keep");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("runCli - rejects invalid flags, conflicting scopes, missing home, and self-overwrite", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-err-"));
  try {
    const bundleDir = createFakeBundle(path.join(tmpRoot, "bundle"), PKG_VERSION);

    const badCmd = execCli({ argv: ["status"], rootDir: bundleDir, env: {} });
    assert.deepEqual(badCmd.res, { handled: true, exitCode: 1 });

    const conflict = execCli({ argv: ["install", "--global", "--workspace"], rootDir: bundleDir, env: { USERPROFILE: tmpRoot } });
    assert.deepEqual(conflict.res, { handled: true, exitCode: 1 });
    assert.ok(conflict.err.includes("Cannot specify both --global and --workspace"));

    const noHome = execCli({ argv: ["install"], rootDir: bundleDir, env: {} });
    assert.deepEqual(noHome.res, { handled: true, exitCode: 1 });
    assert.ok(noHome.err.includes("Could not determine home directory"));

    const selfTargetHome = path.join(tmpRoot, "self-home");
    const selfRepo = createFakeBundle(
      path.join(selfTargetHome, ".gemini", "config", "plugins", PLUGIN_DIR_NAME),
      PKG_VERSION
    );
    const selfInst = execCli({ argv: ["install"], rootDir: selfRepo, cwd: tmpRoot, env: { USERPROFILE: selfTargetHome } });
    assert.deepEqual(selfInst.res, { handled: true, exitCode: 1 });
    assert.ok(selfInst.err.includes("refusing self-overwrite"));

    assert.throws(() => removePluginEntry(""), TypeError);
    assert.throws(() => removePluginEntry(path.parse(tmpRoot).root), /Refusing to remove filesystem root/);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("repo bundle validates and executes server.js CLI end-to-end", () => {
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const ver = loadPackageVersion(repoRoot);
  const pluginJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "plugin.json"), "utf8"));
  assert.equal(pluginJson.name, PLUGIN_DIR_NAME);
  assert.equal(pluginJson.version, ver);
  assert.equal(fs.existsSync(path.join(repoRoot, pluginJson.logo)), true);

  const helpRun = spawnSync(process.execPath, [path.join(repoRoot, "server.js"), "--help"], {
    encoding: "utf8"
  });
  assert.equal(helpRun.status, 0);
  assert.ok(helpRun.stdout.includes("Antigravity Video Creation Toolkit CLI"));

  const verRun = spawnSync(process.execPath, [path.join(repoRoot, "server.js"), "--version"], {
    encoding: "utf8"
  });
  assert.equal(verRun.status, 0);
  assert.equal(verRun.stdout.trim(), `antigravity-plugin-video-creation-toolkit v${ver}`);
});

test("release-readiness (DEF-01): package.json bin matches package name and files covers required CLI bundle entries", () => {
  const repoRoot = path.resolve(import.meta.dirname, "..");
  const packageJson = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));

  assert.equal(packageJson.name, "antigravity-plugin-video-creation-toolkit");
  assert.equal(typeof packageJson.bin, "object");
  assert.notEqual(packageJson.bin, null);
  assert.equal(Array.isArray(packageJson.bin), false);
  assert.equal(packageJson.bin["antigravity-plugin-video-creation-toolkit"], "server.js");
  assert.equal(packageJson.bin[packageJson.name], "server.js");
  assert.equal(fs.statSync(path.join(repoRoot, packageJson.bin[packageJson.name])).isFile(), true);

  assert.equal(Array.isArray(packageJson.files), true);
  const filesSet = new Set(
    packageJson.files.map((entry) => entry.replace(/^\.\//, "").replace(/\/+$/, ""))
  );
  assert.equal(filesSet.has("!package.json"), false);

  const isCoveredByFiles = (entry) => {
    if (filesSet.has(entry)) return true;
    const parts = entry.split("/");
    for (let i = 1; i < parts.length; i += 1) {
      if (filesSet.has(parts.slice(0, i).join("/"))) return true;
    }
    return false;
  };

  // npm implicitly includes package.json in tarballs; every other REQUIRED_FILE and REQUIRED_DIR must be in files.
  for (const reqFile of REQUIRED_FILES) {
    assert.equal(fs.statSync(path.join(repoRoot, reqFile)).isFile(), true);
    if (reqFile === "package.json") continue;
    assert.equal(
      isCoveredByFiles(reqFile),
      true,
      `REQUIRED_FILES entry "${reqFile}" must be covered by package.json files`
    );
  }

  for (const reqDir of REQUIRED_DIRS) {
    assert.equal(fs.statSync(path.join(repoRoot, reqDir)).isDirectory(), true);
    assert.equal(
      isCoveredByFiles(reqDir),
      true,
      `REQUIRED_DIRS entry "${reqDir}" must be covered by package.json files`
    );
  }
});

test("release-readiness (DEF-05): install skips nested node_modules and __pycache__ directories in required dirs", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cli-filter-"));
  try {
    const bundleDir = createFakeBundle(path.join(tmpRoot, "bundle"), PKG_VERSION);
    const tmpWorkspace = path.join(tmpRoot, "workspace");
    fs.mkdirSync(tmpWorkspace, { recursive: true });

    const nestedSidecarNodeModules = path.join(bundleDir, "sidecars", "hyperframes", "node_modules", "fake-pkg");
    const directToolsNodeModules = path.join(bundleDir, "tools", "node_modules", "dep");
    const nestedLibPycache = path.join(bundleDir, "lib", "sub", "__pycache__");
    const directToolsPycache = path.join(bundleDir, "tools", "__pycache__");
    for (const dir of [nestedSidecarNodeModules, directToolsNodeModules, nestedLibPycache, directToolsPycache]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(path.join(nestedSidecarNodeModules, "index.js"), "module.exports = {};", "utf8");
    fs.writeFileSync(path.join(directToolsNodeModules, "dep.js"), "export default 1;", "utf8");
    fs.writeFileSync(path.join(nestedLibPycache, "helper.cpython-312.pyc"), "bytecode", "utf8");
    fs.writeFileSync(path.join(directToolsPycache, "tool.cpython-312.pyo"), "bytecode", "utf8");
    fs.writeFileSync(path.join(bundleDir, "tools", "stale.pyc"), "bytecode", "utf8");
    fs.writeFileSync(path.join(bundleDir, "tools", "stale.pyo"), "bytecode", "utf8");

    fs.mkdirSync(path.join(bundleDir, "sidecars", "hyperframes"), { recursive: true });
    fs.mkdirSync(path.join(bundleDir, "tools", "sub"), { recursive: true });
    fs.writeFileSync(path.join(bundleDir, "sidecars", "hyperframes", "index.mjs"), "export const ok = true;", "utf8");
    fs.writeFileSync(path.join(bundleDir, "tools", "sub", "script.py"), "print('ok')", "utf8");
    fs.writeFileSync(path.join(bundleDir, "tools", "node_modules_readme.txt"), "keep-boundary", "utf8");

    const inst = execCli({
      argv: ["install", "--workspace"],
      rootDir: bundleDir,
      cwd: tmpWorkspace,
      env: {}
    });
    assert.deepEqual(inst.res, { handled: true, exitCode: 0 });
    assert.equal(inst.err, "");

    const wsTarget = path.join(tmpWorkspace, ".gemini", "plugins", PLUGIN_DIR_NAME);
    assert.equal(fs.existsSync(path.join(wsTarget, "sidecars", "hyperframes", "node_modules")), false);
    assert.equal(fs.existsSync(path.join(wsTarget, "tools", "node_modules")), false);
    assert.equal(fs.existsSync(path.join(wsTarget, "lib", "sub", "__pycache__")), false);
    assert.equal(fs.existsSync(path.join(wsTarget, "tools", "__pycache__")), false);
    assert.equal(fs.existsSync(path.join(wsTarget, "tools", "stale.pyc")), false);
    assert.equal(fs.existsSync(path.join(wsTarget, "tools", "stale.pyo")), false);

    assert.equal(
      fs.readFileSync(path.join(wsTarget, "sidecars", "hyperframes", "index.mjs"), "utf8"),
      "export const ok = true;"
    );
    assert.equal(fs.readFileSync(path.join(wsTarget, "tools", "sub", "script.py"), "utf8"), "print('ok')");
    assert.equal(fs.readFileSync(path.join(wsTarget, "tools", "node_modules_readme.txt"), "utf8"), "keep-boundary");
    assert.equal(fs.readFileSync(path.join(wsTarget, "tools", "marker.txt"), "utf8"), "dir:tools");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
