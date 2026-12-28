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
  resolveProjectConfigPath,
  resolveTtsBinDir,
  resolveTtsCacheDir
} from "../lib/config.js";

test("resolveGlobalConfigPath - uses VCT_CONFIG_PATH or ~/.vct/vct.json and stays decoupled from project dbPath", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cfg-global-"));
  try {
    const customCfg = path.join(tmpRoot, "custom", "vct.json");
    assert.equal(resolveGlobalConfigPath({ VCT_CONFIG_PATH: customCfg }), path.resolve(customCfg));
    assert.equal(resolveGlobalConfigPath({ VCT_CONFIG_PATH: `  ${customCfg}  ` }), path.resolve(customCfg));

    const defaultPath = resolveGlobalConfigPath({});
    assert.equal(defaultPath, path.join(os.homedir(), ".vct", "vct.json"));

    // Passing a project directory with .vct/vct.db must never hijack global config path
    const projectDir = path.join(tmpRoot, "project-with-db");
    const projectVctDir = path.join(projectDir, ".vct");
    fs.mkdirSync(projectVctDir, { recursive: true });
    fs.writeFileSync(path.join(projectVctDir, "vct.db"), "sqlite-placeholder", "utf8");

    const isolatedGlobal = path.join(tmpRoot, "user-global", "vct.json");
    const cfg = loadConfig({
      cwd: projectDir,
      createGlobalIfMissing: true,
      env: { VCT_CONFIG_PATH: isolatedGlobal }
    });
    assert.equal(cfg._sources.globalPath, isolatedGlobal);
    assert.equal(fs.existsSync(isolatedGlobal), true);
    assert.equal(fs.existsSync(path.join(projectVctDir, "vct.json")), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("loadConfig - applies layered precedence defaults < global < project < env", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cfg-"));
  try {
    const globalCfgPath = path.join(tmpRoot, "global", "vct.json");
    const projectDir = path.join(tmpRoot, "project");
    const projectCfgPath = resolveProjectConfigPath(projectDir);

    fs.mkdirSync(path.dirname(globalCfgPath), { recursive: true });
    fs.writeFileSync(
      globalCfgPath,
      JSON.stringify({
        defaultFps: 60,
        defaultEngine: "blender",
        whisperModel: "small",
        requireStoryboardGate: false,
        ttsBackend: "vulkan",
        ttsQuantization: "bf16"
      }),
      "utf8"
    );

    fs.mkdirSync(path.dirname(projectCfgPath), { recursive: true });
    fs.writeFileSync(
      projectCfgPath,
      JSON.stringify({
        defaultFps: 24,
        defaultResolution: "3840x2160",
        ttsQuantization: "q8_0"
      }),
      "utf8"
    );

    const cfg = loadConfig({
      cwd: projectDir,
      env: {
        VCT_CONFIG_PATH: globalCfgPath,
        VCT_DEFAULT_FPS: "30",
        VCT_SMOKE_TEST_SECONDS: "12"
      }
    });

    assert.equal(cfg.defaultFps, 30);
    assert.equal(cfg.defaultResolution, "3840x2160");
    assert.equal(cfg.defaultEngine, "blender");
    assert.equal(cfg.whisperModel, "small");
    assert.equal(cfg.requireStoryboardGate, false);
    assert.equal(cfg.smokeTestSeconds, 12);
    assert.equal(cfg.ttsBackend, "vulkan");
    assert.equal(cfg.ttsQuantization, "q8_0");
    assert.equal(cfg._sources.globalPath, globalCfgPath);
    assert.equal(cfg._sources.projectPath, projectCfgPath);
    assert.equal(cfg._sources.globalLoaded, true);
    assert.equal(cfg._sources.projectLoaded, true);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("loadConfig - creates global vct.json when requested and ignores invalid overrides", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cfg-init-"));
  try {
    const globalCfgPath = path.join(tmpRoot, "state", "vct.json");
    const cfg = loadConfig({
      cwd: tmpRoot,
      createGlobalIfMissing: true,
      env: {
        VCT_CONFIG_PATH: globalCfgPath,
        VCT_DEFAULT_RESOLUTION: "invalid",
        VCT_DEFAULT_ENGINE: "unknown-engine",
        VCT_DEFAULT_FPS: "-5",
        VCT_TTS_BACKEND: "cuda",
        VCT_TTS_QUANTIZATION: "fp16",
        VCT_TTS_MODE: "grpc"
      }
    });

    assert.equal(fs.existsSync(globalCfgPath), true);
    assert.equal(cfg.defaultResolution, DEFAULT_CONFIG.defaultResolution);
    assert.equal(cfg.defaultEngine, DEFAULT_CONFIG.defaultEngine);
    assert.equal(cfg.defaultFps, DEFAULT_CONFIG.defaultFps);
    assert.equal(cfg.verticalAspect, "1080x1920");
    assert.equal(cfg.smokeTestSeconds, 10);
    assert.equal(cfg.ttsBackend, "auto");
    assert.equal(cfg.ttsQuantization, "auto");
    assert.equal(cfg.ttsMode, "managed_http");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("loadConfig - exposes Higgs Audio v3 & media defaults, env overrides, and TTS dir resolvers", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cfg-defaults-"));
  try {
    const globalCfgPath = path.join(tmpRoot, "global-vct.json");
    assert.equal(DEFAULT_CONFIG.verticalAspect, "1080x1920");
    assert.equal(DEFAULT_CONFIG.smokeTestSeconds, 10);
    assert.equal(DEFAULT_CONFIG.ttsQuantization, "auto");
    assert.equal(DEFAULT_CONFIG.ttsBackend, "auto");
    assert.equal(DEFAULT_CONFIG.ttsMode, "managed_http");
    assert.equal(DEFAULT_CONFIG.ttsIdleTimeoutMs, 300000);
    assert.equal(DEFAULT_CONFIG.ttsAutoStopAfterRender, true);

    const cfgDefault = loadConfig({ cwd: tmpRoot, env: { VCT_CONFIG_PATH: globalCfgPath } });
    assert.equal(cfgDefault.verticalAspect, "1080x1920");
    assert.equal(cfgDefault.smokeTestSeconds, 10);
    assert.equal(cfgDefault.ttsQuantization, "auto");
    assert.equal(cfgDefault.ttsBackend, "auto");

    const customBin = path.join(tmpRoot, "audiocpp");
    const customCache = path.join(tmpRoot, "higgs-gguf");
    const cfgOverride = loadConfig({
      cwd: tmpRoot,
      env: {
        VCT_CONFIG_PATH: globalCfgPath,
        VCT_VERTICAL_ASPECT: "720x1280",
        VCT_SMOKE_TEST_SECONDS: "0",
        VCT_TTS_IDLE_TIMEOUT_MS: "0",
        VCT_TTS_BACKEND: "metal",
        VCT_TTS_QUANTIZATION: "bf16",
        VCT_TTS_MODE: "oneshot",
        VCT_AUDIOCPP_DIR: customBin,
        VCT_TTS_CACHE_DIR: customCache
      }
    });
    assert.equal(cfgOverride.verticalAspect, "720x1280");
    // smokeTestSeconds requires a positive integer (> 0), so "0" is ignored and default 10 remains
    assert.equal(cfgOverride.smokeTestSeconds, 10);
    // ttsIdleTimeoutMs allows 0 to disable idle auto-shutdown
    assert.equal(cfgOverride.ttsIdleTimeoutMs, 0);
    assert.equal(cfgOverride.ttsBackend, "metal");
    assert.equal(cfgOverride.ttsQuantization, "bf16");
    assert.equal(cfgOverride.ttsMode, "oneshot");
    assert.equal(cfgOverride.ttsBinDir, customBin);
    assert.equal(cfgOverride.ttsCacheDir, customCache);

    assert.equal(resolveTtsBinDir({ ttsBinDir: customBin }, {}), path.resolve(customBin));
    assert.equal(resolveTtsBinDir({}, { VCT_AUDIOCPP_DIR: customBin }), path.resolve(customBin));
    assert.equal(resolveTtsBinDir({}, {}), path.join(os.homedir(), ".vct", "engines", "audio.cpp"));

    assert.equal(resolveTtsCacheDir({ ttsCacheDir: customCache }, {}), path.resolve(customCache));
    assert.equal(resolveTtsCacheDir({}, { VCT_TTS_CACHE_DIR: customCache }), path.resolve(customCache));
    assert.equal(resolveTtsCacheDir({}, {}), path.join(os.homedir(), ".vct", "models", "higgs-audio-v3"));
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("loadConfig - fails fast on malformed/non-object config by default and emits warnings only with allowMalformedConfig", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-cfg-warn-"));
  try {
    const globalCfgPath = path.join(tmpRoot, "state", "vct.json");
    const projectDir = path.join(tmpRoot, "project");
    const projectCfgPath = resolveProjectConfigPath(projectDir);

    fs.mkdirSync(path.dirname(globalCfgPath), { recursive: true });
    fs.writeFileSync(globalCfgPath, "{not: valid json", "utf8");
    fs.mkdirSync(path.dirname(projectCfgPath), { recursive: true });
    fs.writeFileSync(projectCfgPath, JSON.stringify(["array-not-object"]), "utf8");

    assert.throws(
      () => loadConfig({ cwd: projectDir, env: { VCT_CONFIG_PATH: globalCfgPath } }),
      (err) => err instanceof Error && err.message.includes("Malformed JSON in config file") && err.message.includes(globalCfgPath)
    );

    const cfg = loadConfig({
      cwd: projectDir,
      env: { VCT_CONFIG_PATH: globalCfgPath },
      allowMalformedConfig: true
    });
    assert.equal(cfg._sources.globalLoaded, false);
    assert.equal(cfg._sources.projectLoaded, false);
    assert.equal(cfg._sources.warnings.length, 2);
    assert.ok(cfg._sources.warnings[0].includes("Malformed JSON"));
    assert.ok(cfg._sources.warnings[0].includes(globalCfgPath));
    assert.ok(cfg._sources.warnings[1].includes("expected a JSON object"));
    assert.ok(cfg._sources.warnings[1].includes(projectCfgPath));
    assert.equal(cfg.defaultFps, DEFAULT_CONFIG.defaultFps);

    // Malformed project config alone also fails fast by default
    fs.writeFileSync(globalCfgPath, JSON.stringify({ defaultFps: 60 }), "utf8");
    assert.throws(
      () => loadConfig({ cwd: projectDir, env: { VCT_CONFIG_PATH: globalCfgPath } }),
      (err) => err instanceof Error && err.message.includes("expected a JSON object") && err.message.includes(projectCfgPath)
    );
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

    const bomValidPath = path.join(tmpRoot, "bom-valid.json");
    fs.writeFileSync(bomValidPath, '\uFEFF{"version":1,"title":"BOM OK"}', "utf8");
    assert.deepEqual(readJsonObjectStrict(bomValidPath, "script"), { version: 1, title: "BOM OK" });

    const bomInvalidPath = path.join(tmpRoot, "bom-invalid.json");
    fs.writeFileSync(bomInvalidPath, "\uFEFF{broken", "utf8");
    assert.throws(
      () => readJsonObjectStrict(bomInvalidPath, "script"),
      (err) => err instanceof Error && err.message.includes("Malformed script JSON")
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
