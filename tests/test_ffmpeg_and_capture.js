import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import {
  findAllExecutablesInPath,
  findSiblingFfprobe,
  getStandardFfmpegPaths,
  isHealthyFfmpegSync,
  parseFfmpegCapabilities,
  resolveFfmpegRuntime
} from "../lib/doctor-ffmpeg.js";
import { buildMediaChildEnv, resolveMediaBinaries } from "../lib/media.js";
import {
  detectCompositionEmbeddedMedia,
  mapAspectRatioToResolution
} from "../lib/render-resolution.js";
import {
  assertNonBlankPng,
  findCompositionRoot,
  startLocalStaticServer
} from "../tools/node/browser_http.mjs";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makeRgbaPng(width, height, pixelFn) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bitDepth
  ihdr[9] = 6; // RGBA
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * (stride + 1);
    raw[rowOff] = 0; // filter None
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = pixelFn(x, y);
      const pxOff = rowOff + 1 + x * 4;
      raw[pxOff] = r;
      raw[pxOff + 1] = g;
      raw[pxOff + 2] = b;
      raw[pxOff + 3] = a;
    }
  }
  return Buffer.concat([
    sig,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", zlib.deflateSync(raw)),
    pngChunk("IEND", Buffer.alloc(0))
  ]);
}

test("parseFfmpegCapabilities - validates full, stripped, failed, and naive version mocks", () => {
  const full = parseFfmpegCapabilities({
    versionRes: { ok: true, output: "ffmpeg version 7.0" },
    encodersRes: { ok: true, stdout: "Encoders:\n V..... libx264 libx264 H.264\n A..... aac AAC\n" },
    filtersRes: { ok: true, stdout: "Filters:\n ... subtitles V->V Render subtitles\n" }
  });
  assert.equal(full.healthy, true);
  assert.deepEqual(full.encoders, { libx264: true, aac: true });
  assert.equal(full.filters.subtitles, true);
  assert.equal(full.filters.drawtext, false);
  assert.deepEqual(full.missingCapabilities, []);
  assert.deepEqual(full.missingOptionalFilters, ["drawtext", "loudnorm", "sidechaincompress", "silenceremove"]);

  const stripped = parseFfmpegCapabilities({
    versionRes: { ok: true, output: "ffmpeg version 6.1.1" },
    encodersRes: { ok: true, stdout: "Encoders:\n A..... aac AAC\n" },
    filtersRes: { ok: true, stdout: "Filters:\n ... scale V->V Scale\n" }
  });
  assert.equal(stripped.healthy, false);
  assert.deepEqual(stripped.encoders, { libx264: false, aac: true });
  assert.equal(stripped.filters.subtitles, false);
  assert.deepEqual(stripped.missingCapabilities, ["libx264", "subtitles"]);

  const failedVer = parseFfmpegCapabilities({
    versionRes: { ok: false, output: "" },
    encodersRes: { ok: true, stdout: " V..... libx264\n A..... aac\n" },
    filtersRes: { ok: true, stdout: " ... subtitles\n" }
  });
  assert.equal(failedVer.healthy, false);
  assert.deepEqual(failedVer.missingCapabilities, []);

  const failedProbes = parseFfmpegCapabilities({
    versionRes: { ok: true, output: "ffmpeg version 7.0" },
    encodersRes: { ok: false, stdout: "" },
    filtersRes: { ok: false, stdout: "" }
  });
  assert.equal(failedProbes.healthy, false);
  assert.deepEqual(failedProbes.missingCapabilities, ["libx264", "aac", "subtitles"]);

  const naiveMock = parseFfmpegCapabilities({
    versionRes: { ok: true, output: "ffmpeg version 7.1" },
    encodersRes: { ok: true, output: "ffmpeg version 7.1" },
    filtersRes: { ok: true, output: "ffmpeg version 7.1" }
  });
  assert.equal(naiveMock.healthy, true);
  assert.deepEqual(naiveMock.missingCapabilities, []);
});

test("isHealthyFfmpegSync - rejects invalid, missing, directory, and non-ffmpeg paths", () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-ff-sync-"));
  try {
    assert.equal(isHealthyFfmpegSync(null), false);
    assert.equal(isHealthyFfmpegSync(""), false);
    assert.equal(isHealthyFfmpegSync(tmpRoot), false);
    assert.equal(isHealthyFfmpegSync(path.join(tmpRoot, "missing-ffmpeg")), false);

    const bogusFile = path.join(tmpRoot, "not-a-binary.txt");
    fs.writeFileSync(bogusFile, "hello", "utf8");
    assert.equal(isHealthyFfmpegSync(bogusFile), false);
    assert.equal(isHealthyFfmpegSync(process.execPath), false);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("resolveFfmpegRuntime & findSiblingFfprobe - detects PATH shadowing and resolves fallback full build", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-ff-shadow-"));
  try {
    const strippedDir = path.join(tmpRoot, "conda");
    const fullDir = path.join(tmpRoot, "full");
    fs.mkdirSync(strippedDir, { recursive: true });
    fs.mkdirSync(fullDir, { recursive: true });

    const exeName = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
    const probeName = process.platform === "win32" ? "ffprobe.exe" : "ffprobe";
    const strippedBin = path.join(strippedDir, exeName);
    const fullBin = path.join(fullDir, exeName);
    const fullProbe = path.join(fullDir, probeName);
    fs.writeFileSync(strippedBin, "stub", "utf8");
    fs.writeFileSync(fullBin, "stub", "utf8");
    fs.writeFileSync(fullProbe, "stub", "utf8");

    const env = { PATH: `${strippedDir}${path.delimiter}${fullDir}` };
    const { ffmpegRes, shadowWarning } = await resolveFfmpegRuntime({
      config: {},
      env,
      probeRunner: async (cmd, args) => {
        const isFull = path.resolve(cmd).toLowerCase() === path.resolve(fullBin).toLowerCase();
        if (args[0] === "-version") return { ok: true, command: cmd, output: "ffmpeg version 7.0" };
        if (args[0] === "-encoders") {
          return {
            ok: true,
            command: cmd,
            stdout: isFull ? "Encoders:\n V..... libx264\n A..... aac\n" : "Encoders:\n A..... aac\n"
          };
        }
        if (args[0] === "-filters") {
          return {
            ok: true,
            command: cmd,
            stdout: isFull ? "Filters:\n ... subtitles\n" : "Filters:\n ... scale\n"
          };
        }
        return { ok: false, command: cmd, error: "unexpected" };
      }
    });

    assert.equal(ffmpegRes.ok, true);
    assert.equal(ffmpegRes.path, fullBin);
    assert.equal(ffmpegRes.shadowedByPath, strippedBin);
    assert.deepEqual(ffmpegRes.shadowedMissing, ["libx264", "subtitles"]);
    assert.match(shadowWarning, /PATH shadows full FFmpeg build/);
    assert.match(shadowWarning, /libx264, subtitles/);
    assert.equal(findSiblingFfprobe(fullBin, {}, env), fullProbe);

    // Explicit config.ffmpegPath bypasses PATH shadowing scan
    const explicit = await resolveFfmpegRuntime({
      config: { ffmpegPath: fullBin },
      env,
      probeRunner: async (cmd, args) => {
        if (args[0] === "-version") return { ok: true, command: cmd, output: "ffmpeg version 7.0" };
        if (args[0] === "-encoders") return { ok: true, command: cmd, stdout: "Encoders:\n V..... libx264\n A..... aac\n" };
        return { ok: true, command: cmd, stdout: "Filters:\n ... subtitles\n" };
      }
    });
    assert.equal(explicit.ffmpegRes.ok, true);
    assert.equal(explicit.ffmpegRes.path, fullBin);
    assert.equal(explicit.shadowWarning, null);

    // All candidates broken -> returns primary failure without shadowWarning
    const allBroken = await resolveFfmpegRuntime({
      config: {},
      env,
      probeRunner: async (cmd) => ({ ok: false, command: cmd, error: "missing" })
    });
    assert.equal(allBroken.ffmpegRes.ok, false);
    assert.equal(allBroken.ffmpegRes.path, strippedBin);
    assert.equal(allBroken.shadowWarning, null);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("buildMediaChildEnv & resolveMediaBinaries - sets HYPERFRAMES_FFMPEG_PATH, FFMPEG_PATH, FFPROBE_PATH, and PATH", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-media-env-"));
  try {
    const binDir = path.join(tmpRoot, "ffbin");
    const extraDir = path.join(tmpRoot, "extra");
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(extraDir, { recursive: true });

    const ffBin = path.join(binDir, process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg");
    const fpBin = path.join(binDir, process.platform === "win32" ? "ffprobe.exe" : "ffprobe");
    fs.writeFileSync(ffBin, "bin", "utf8");
    fs.writeFileSync(fpBin, "bin", "utf8");

    const isolatedBaseEnv = {
      LOCALAPPDATA: tmpRoot,
      SCOOP: tmpRoot,
      ChocolateyInstall: tmpRoot,
      USERPROFILE: tmpRoot,
      HOME: tmpRoot,
      ProgramFiles: tmpRoot
    };
    const baseEnv = { ...isolatedBaseEnv, Path: `${extraDir}${path.delimiter}${binDir}`, KEEP_ME: "1" };

    const explicitResolved = resolveMediaBinaries({ ffmpegPath: ffBin, ffprobePath: fpBin }, baseEnv);
    assert.equal(explicitResolved.ffmpegPath, ffBin);
    assert.equal(explicitResolved.ffprobePath, fpBin);
    assert.equal(explicitResolved.ffmpegResolved, true);
    assert.equal(explicitResolved.ffprobeResolved, true);

    const env = buildMediaChildEnv({ ffmpegPath: ffBin, ffprobePath: fpBin }, baseEnv);

    assert.equal(env.HYPERFRAMES_FFMPEG_PATH, ffBin);
    assert.equal(env.FFMPEG_PATH, ffBin);
    assert.equal(env.HYPERFRAMES_FFPROBE_PATH, fpBin);
    assert.equal(env.FFPROBE_PATH, fpBin);
    assert.equal(env.KEEP_ME, "1");
    const pathParts = env.Path.split(path.delimiter);
    assert.equal(pathParts[0], binDir);
    assert.equal(pathParts.filter((d) => d.toLowerCase() === binDir.toLowerCase()).length, 1);
    assert.equal(baseEnv.FFMPEG_PATH, undefined);

    assert.deepEqual(findAllExecutablesInPath(["ffmpeg"], { PATH: binDir }), [ffBin]);
    assert.deepEqual(findAllExecutablesInPath(["ffmpeg"], { PATH: "" }), []);
    assert.equal(findSiblingFfprobe(ffBin, {}, { ...isolatedBaseEnv, PATH: "" }), fpBin);

    // Auto-discovery from isolated PATH & empty-PATH behavior when no hardcoded host FFmpeg exists
    const hasHardcodedHostFfmpeg = getStandardFfmpegPaths(isolatedBaseEnv).some((p) => fs.existsSync(p));
    if (!hasHardcodedHostFfmpeg) {
      const discovered = resolveMediaBinaries({}, { ...isolatedBaseEnv, PATH: binDir });
      assert.equal(discovered.ffmpegPath, ffBin);
      assert.equal(discovered.ffprobePath, fpBin);
      assert.equal(discovered.ffmpegResolved, true);
      assert.equal(discovered.ffprobeResolved, true);

      const autoEnv = buildMediaChildEnv({}, { ...isolatedBaseEnv, PATH: binDir });
      assert.equal(autoEnv.HYPERFRAMES_FFMPEG_PATH, ffBin);
      assert.equal(autoEnv.FFMPEG_PATH, ffBin);
      assert.equal(autoEnv.FFPROBE_PATH, fpBin);

      const emptyResolved = resolveMediaBinaries({}, { ...isolatedBaseEnv, PATH: "" });
      assert.equal(emptyResolved.ffmpegPath, "ffmpeg");
      assert.equal(emptyResolved.ffprobePath, "ffprobe");
      assert.equal(emptyResolved.ffmpegResolved, false);
      assert.equal(emptyResolved.ffprobeResolved, false);

      const emptyChildEnv = buildMediaChildEnv({}, { ...isolatedBaseEnv, PATH: "" });
      assert.equal(emptyChildEnv.HYPERFRAMES_FFMPEG_PATH, undefined);
      assert.equal(emptyChildEnv.FFMPEG_PATH, undefined);
      assert.equal(emptyChildEnv.FFPROBE_PATH, undefined);
    }

    // Empty PATH + failing probeRunner reports missing runtime without fabricating paths
    const missingRuntime = await resolveFfmpegRuntime({
      config: {},
      env: { ...isolatedBaseEnv, PATH: "" },
      probeRunner: async (cmd) => ({ ok: false, command: cmd, error: "missing" })
    });
    assert.equal(missingRuntime.ffmpegRes.ok, false);
    assert.equal(missingRuntime.ffmpegRes.path, "ffmpeg");
    assert.equal(missingRuntime.shadowWarning, null);
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("mapAspectRatioToResolution & detectCompositionEmbeddedMedia - valid mappings and boundary rejections", () => {
  assert.equal(mapAspectRatioToResolution("16:9"), "1920x1080");
  assert.equal(mapAspectRatioToResolution("9:16"), "1080x1920");
  assert.equal(mapAspectRatioToResolution("1:1"), "1080x1080");
  assert.equal(mapAspectRatioToResolution(" 4:5 "), "1080x1350");
  assert.equal(mapAspectRatioToResolution("21:9"), "2560x1080");
  assert.equal(mapAspectRatioToResolution("16:9", { defaultResolution: "1280x720" }), "1280x720");
  assert.equal(mapAspectRatioToResolution("9:16", { verticalAspect: "720x1280" }), "720x1280");

  for (const badRatio of ["", "   ", null, undefined, 169, "3:2"]) {
    assert.throws(
      () => mapAspectRatioToResolution(badRatio),
      (err) => err instanceof TypeError && /Invalid aspectRatio/.test(err.message)
    );
  }
  assert.throws(
    () => mapAspectRatioToResolution("16:9", { defaultResolution: "32x32" }),
    (err) => err instanceof TypeError && /out of supported bounds \[64\.\.16384\]/.test(err.message)
  );

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-comp-media-"));
  try {
    const htmlBoth = path.join(tmpRoot, "both.html");
    fs.writeFileSync(
      htmlBoth,
      '<html><body data-vct-audio="embedded" data-vct-captions="embedded"><audio src=".vct/voiceover/voiceover.wav"></audio></body></html>',
      "utf8"
    );
    assert.deepEqual(detectCompositionEmbeddedMedia({ cwd: tmpRoot, entry: "both.html" }), {
      embeddedAudio: true,
      embeddedCaptions: true,
      inspectedFiles: 1
    });

    const compDir = path.join(tmpRoot, "remotion-src");
    const subDir = path.join(compDir, "components");
    const ignoredDir = path.join(compDir, "node_modules", "pkg");
    fs.mkdirSync(subDir, { recursive: true });
    fs.mkdirSync(ignoredDir, { recursive: true });
    fs.writeFileSync(path.join(compDir, "index.tsx"), 'export const main = () => "<Audio src=\\"voiceover.wav\\" />";', "utf8");
    fs.writeFileSync(path.join(subDir, "captions.ts"), 'export function renderCaptions() { return "ok"; }', "utf8");
    fs.writeFileSync(path.join(ignoredDir, "noise.js"), 'const x = "captions.srt";', "utf8");
    assert.deepEqual(detectCompositionEmbeddedMedia({ cwd: tmpRoot, entry: "remotion-src" }), {
      embeddedAudio: true,
      embeddedCaptions: true,
      inspectedFiles: 2
    });

    const cleanHtml = path.join(tmpRoot, "clean.html");
    fs.writeFileSync(cleanHtml, "<html><body><h1>Title</h1></body></html>", "utf8");
    assert.deepEqual(detectCompositionEmbeddedMedia({ cwd: tmpRoot, entry: "clean.html" }), {
      embeddedAudio: false,
      embeddedCaptions: false,
      inspectedFiles: 1
    });

    assert.deepEqual(detectCompositionEmbeddedMedia({ cwd: tmpRoot, entry: "https://example.com/app.html" }), {
      embeddedAudio: false,
      embeddedCaptions: false,
      inspectedFiles: 0
    });
    assert.deepEqual(detectCompositionEmbeddedMedia({ cwd: tmpRoot, entry: "missing.html" }), {
      embeddedAudio: false,
      embeddedCaptions: false,
      inspectedFiles: 0
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("browser_http - static server path-traversal rejection, MIME resolution, and assertNonBlankPng", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "vct-browser-http-"));
  const compDir = path.join(tmpRoot, "comp");
  const subDir = path.join(compDir, "slides");
  const outsideDir = path.join(tmpRoot, "outside");
  let server = null;

  try {
    fs.mkdirSync(path.join(compDir, ".vct"), { recursive: true });
    fs.mkdirSync(subDir, { recursive: true });
    fs.mkdirSync(outsideDir, { recursive: true });

    const htmlPath = path.join(subDir, "intro.html");
    fs.writeFileSync(htmlPath, "<html><body>Hi</body></html>", "utf8");
    fs.writeFileSync(path.join(compDir, "app.mjs"), "export const x = 1;", "utf8");
    fs.writeFileSync(path.join(compDir, "style.css"), "body{}", "utf8");
    fs.writeFileSync(path.join(compDir, "data.bin"), "raw", "utf8");
    const secretFile = path.join(outsideDir, "secret.txt");
    fs.writeFileSync(secretFile, "TOP_SECRET", "utf8");

    assert.equal(findCompositionRoot(htmlPath), compDir);
    server = await startLocalStaticServer(compDir);
    assert.match(server.baseUrl, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(server.toHttpUrl(htmlPath), `${server.baseUrl}/slides/intro.html`);
    assert.equal(server.toHttpUrl(secretFile), null);

    const htmlRes = await fetch(`${server.baseUrl}/slides/intro.html`);
    assert.equal(htmlRes.status, 200);
    assert.equal(htmlRes.headers.get("content-type"), "text/html; charset=utf-8");

    const mjsRes = await fetch(`${server.baseUrl}/app.mjs`);
    assert.equal(mjsRes.status, 200);
    assert.equal(mjsRes.headers.get("content-type"), "application/javascript; charset=utf-8");

    const cssRes = await fetch(`${server.baseUrl}/style.css`);
    assert.equal(cssRes.status, 200);
    assert.equal(cssRes.headers.get("content-type"), "text/css; charset=utf-8");

    const binRes = await fetch(`${server.baseUrl}/data.bin`);
    assert.equal(binRes.status, 200);
    assert.equal(binRes.headers.get("content-type"), "application/octet-stream");

    const rawGetStatus = (rawPath) =>
      new Promise((resolve, reject) => {
        const req = http.get({ hostname: "127.0.0.1", port: server.port, path: rawPath }, (res) => {
          res.resume();
          resolve(res.statusCode);
        });
        req.on("error", reject);
      });

    assert.equal((await fetch(`${server.baseUrl}/favicon.ico`)).status, 204);
    assert.equal((await fetch(`${server.baseUrl}/missing.html`)).status, 404);
    assert.equal(await rawGetStatus("/../outside/secret.txt"), 403);
    assert.equal(await rawGetStatus("/%2e%2e/outside/secret.txt"), 403);
    assert.equal(await rawGetStatus("/%2e%2e%2foutside%2fsecret.txt"), 403);
    assert.equal(await rawGetStatus("/%E0%A4%A"), 400);

    // Symlink escape containment
    const linkPath = path.join(compDir, "escape.txt");
    let symlinkCreated = false;
    try {
      fs.symlinkSync(secretFile, linkPath);
      symlinkCreated = true;
    } catch {
      // OS policy prevents file symlink creation without elevation
    }
    if (symlinkCreated) {
      assert.equal((await fetch(`${server.baseUrl}/escape.txt`)).status, 403);
    }

    // assertNonBlankPng checks
    const whitePng = makeRgbaPng(4, 4, () => [255, 255, 255, 255]);
    const blackPng = makeRgbaPng(4, 4, () => [0, 0, 0, 255]);
    const multiPng = makeRgbaPng(4, 4, (x, y) => [x * 60, y * 60, 128, 255]);
    const oneByOne = makeRgbaPng(1, 1, () => [255, 255, 255, 255]);

    assert.throws(() => assertNonBlankPng(whitePng, { label: "White frame" }), /#ffffff, 4x4/);
    assert.throws(() => assertNonBlankPng(blackPng, { label: "Black frame" }), /#000000, 4x4/);
    assert.deepEqual(assertNonBlankPng(multiPng), { width: 4, height: 4, checked: true, blank: false });
    assert.deepEqual(assertNonBlankPng(oneByOne), { width: 1, height: 1, checked: false });
    assert.deepEqual(assertNonBlankPng(whitePng, { allowBlank: true }), { skipped: true });
    assert.throws(() => assertNonBlankPng(Buffer.from("not-a-png")), /not a valid PNG image/);
  } finally {
    if (server) await server.close();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
