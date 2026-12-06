import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_CONFIG,
  loadConfig,
  readJsonObjectStrict,
  resolveGlobalConfigPath,
  resolveProjectConfigPath
} from "../lib/config.js";

test("loadConfig - applies layered precedence defaults < global < project < env", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cfg-"));
  try {
    const dbPath = path.join(tmpRoot, "global", "vct.db");
    const globalCfgPath = resolveGlobalConfigPath({}, dbPath);
    const projectDir = path.join(tmpRoot, "project");
    const projectCfgPath = resolveProjectConfigPath(projectDir);

    fs.mkdirSync(path.dirname(globalCfgPath), { recursive: true });
    fs.writeFileSync(
      globalCfgPath,
      JSON.stringify({
        defaultFps: 60,
        defaultEngine: "remotion",
        whisperModel: "small",
        requireStoryboardGate: false
      }),
      "utf8"
    );

    fs.mkdirSync(path.dirname(projectCfgPath), { recursive: true });
    fs.writeFileSync(
      projectCfgPath,
      JSON.stringify({
        defaultFps: 24,
        defaultResolution: "3840x2160"
      }),
      "utf8"
    );

    const cfg = loadConfig({
      cwd: projectDir,
      dbPath,
      env: {
        VCT_DEFAULT_FPS: "30",
        VCT_SMOKE_TEST_SECONDS: "12"
      }
    });

    assert.equal(cfg.defaultFps, 30);
    assert.equal(cfg.defaultResolution, "3840x2160");
    assert.equal(cfg.defaultEngine, "remotion");
    assert.equal(cfg.whisperModel, "small");
    assert.equal(cfg.requireStoryboardGate, false);
    assert.equal(cfg.smokeTestSeconds, 12);
    assert.equal(cfg._sources.globalLoaded, true);
    assert.equal(cfg._sources.projectLoaded, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("loadConfig - creates global vct.json when requested and ignores invalid overrides", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cfg-init-"));
  try {
    const dbPath = path.join(tmpRoot, "state", "vct.db");
    const cfg = loadConfig({
      cwd: tmpRoot,
      dbPath,
      createGlobalIfMissing: true,
      env: {
        VCT_DEFAULT_RESOLUTION: "invalid",
        VCT_DEFAULT_ENGINE: "unknown-engine",
        VCT_DEFAULT_FPS: "-5"
      }
    });

    const expectedGlobal = path.join(tmpRoot, "state", "vct.json");
    assert.equal(fs.existsSync(expectedGlobal), true);
    assert.equal(cfg.defaultResolution, DEFAULT_CONFIG.defaultResolution);
    assert.equal(cfg.defaultEngine, DEFAULT_CONFIG.defaultEngine);
    assert.equal(cfg.defaultFps, DEFAULT_CONFIG.defaultFps);
    assert.equal(cfg.verticalAspect, "1080x1920");
    assert.equal(cfg.smokeTestSeconds, 10);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("loadConfig - exposes verticalAspect and smokeTestSeconds defaults and env overrides", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cfg-defaults-"));
  try {
    const dbPath = path.join(tmpRoot, "vct.db");
    assert.equal(DEFAULT_CONFIG.verticalAspect, "1080x1920");
    assert.equal(DEFAULT_CONFIG.smokeTestSeconds, 10);

    const cfgDefault = loadConfig({ cwd: tmpRoot, dbPath, env: {} });
    assert.equal(cfgDefault.verticalAspect, "1080x1920");
    assert.equal(cfgDefault.smokeTestSeconds, 10);

    const cfgOverride = loadConfig({
      cwd: tmpRoot,
      dbPath,
      env: { VCT_VERTICAL_ASPECT: "720x1280", VCT_SMOKE_TEST_SECONDS: "0", VCT_TTS_IDLE_TIMEOUT_MS: "0" }
    });
    assert.equal(cfgOverride.verticalAspect, "720x1280");
    // smokeTestSeconds requires a positive integer (> 0), so "0" is ignored and default 10 remains
    assert.equal(cfgOverride.smokeTestSeconds, 10);
    // ttsIdleTimeoutMs allows 0 to disable idle auto-shutdown
    assert.equal(cfgOverride.ttsIdleTimeoutMs, 0);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("loadConfig - emits warnings in _sources.warnings for malformed or non-object config files", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cfg-warn-"));
  try {
    const dbPath = path.join(tmpRoot, "state", "vct.db");
    const globalCfgPath = resolveGlobalConfigPath({}, dbPath);
    const projectDir = path.join(tmpRoot, "project");
    const projectCfgPath = resolveProjectConfigPath(projectDir);

    fs.mkdirSync(path.dirname(globalCfgPath), { recursive: true });
    fs.writeFileSync(globalCfgPath, "{not: valid json", "utf8");
    fs.mkdirSync(path.dirname(projectCfgPath), { recursive: true });
    fs.writeFileSync(projectCfgPath, JSON.stringify(["array-not-object"]), "utf8");

    const cfg = loadConfig({ cwd: projectDir, dbPath, env: {} });
    assert.equal(cfg._sources.globalLoaded, false);
    assert.equal(cfg._sources.projectLoaded, false);
    assert.equal(cfg._sources.warnings.length, 2);
    assert.ok(cfg._sources.warnings[0].includes("Malformed JSON"));
    assert.ok(cfg._sources.warnings[0].includes(globalCfgPath));
    assert.ok(cfg._sources.warnings[1].includes("expected a JSON object"));
    assert.ok(cfg._sources.warnings[1].includes(projectCfgPath));
    assert.equal(cfg.defaultFps, DEFAULT_CONFIG.defaultFps);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("readJsonObjectStrict - parses valid objects and throws informative path-bearing errors", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cfg-strict-"));
  try {
    const missingPath = path.join(tmpRoot, "missing.json");
    assert.throws(
      () => readJsonObjectStrict(missingPath, "brand design system"),
      (err) => err instanceof Error && err.message.includes("Failed to read brand design system file") && err.message.includes(missingPath)
    );

    const corruptPath = path.join(tmpRoot, "corrupt.json");
    fs.writeFileSync(corruptPath, "{broken", "utf8");
    assert.throws(
      () => readJsonObjectStrict(corruptPath, "storyboard"),
      (err) => err instanceof Error && err.message.includes("Malformed storyboard JSON") && err.message.includes(corruptPath)
    );

    const arrayPath = path.join(tmpRoot, "array.json");
    fs.writeFileSync(arrayPath, "[1, 2, 3]", "utf8");
    assert.throws(
      () => readJsonObjectStrict(arrayPath, "manifest"),
      (err) => err instanceof Error && err.message.includes("Invalid manifest") && err.message.includes(arrayPath) && err.message.includes("JSON object")
    );

    const validPath = path.join(tmpRoot, "valid.json");
    fs.writeFileSync(validPath, JSON.stringify({ ok: true, count: 3 }), "utf8");
    assert.deepEqual(readJsonObjectStrict(validPath, "manifest"), { ok: true, count: 3 });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
