import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  buildFfmpegEnv,
  collectFfmpegCandidates,
  ffmpegHasLibx264,
  getLibx264InstallHint,
  resolveFfmpegWithLibx264
} from "../lib/ffmpeg-resolver.js";
import { decodeHtmlEntities } from "../lib/html-entities.js";
import { isGpuRenderError } from "../lib/gpu-error-classifier.js";
import {
  PNG_SIGNATURE,
  inspectImageDimensions,
  parseGifDimensions,
  parseJpegDimensions,
  parsePngDimensions,
  parseSvgDimensions,
  parseWebpDimensions,
  stripXmlProlog
} from "../lib/media-dimensions.js";
import { isPrivateOrReservedIp, validateRemoteUrl } from "../lib/media-ssrf.js";
import {
  convertAnimatedWebpToStaticPng,
  isAnimatedWebpBuffer,
  isAnimatedWebpFile,
  validatePngBuffer
} from "../lib/media-webp.js";
import {
  cacheRemoteMediaAsset,
  computeMediaCacheKey,
  detectImageMagicExtension,
  readResponseBodyWithLimit
} from "../lib/media-safety.js";

async function removeDirWithRetry(dirPath, { maxAttempts = 20, delayMs = 50 } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return;
    } catch (err) {
      const retryable = err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "ENOTEMPTY";
      if (!retryable || attempt === maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

function makeTempDir(t, prefix = "vct-p2-media-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(async () => {
    await removeDirWithRetry(dir);
  });
  return dir;
}

function makeValidPngBuffer(width = 16, height = 12, extraIdatBytes = 128) {
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(width, 0);
  ihdrData.writeUInt32BE(height, 4);
  ihdrData[8] = 8;
  ihdrData[9] = 2;
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    return Buffer.concat([len, Buffer.from(type, "ascii"), data, Buffer.alloc(4, 0xaa)]);
  };
  return Buffer.concat([PNG_SIGNATURE, chunk("IHDR", ihdrData), chunk("IDAT", Buffer.alloc(extraIdatBytes, 0x42)), chunk("IEND", Buffer.alloc(0))]);
}

function wrapRiffWebp(body) {
  const riffSize = Buffer.alloc(4);
  riffSize.writeUInt32LE(body.length, 0);
  return Buffer.concat([Buffer.from("RIFF", "ascii"), riffSize, body]);
}

function makeWebpVp8x(width, height, { animated = false, withAnimChunk = false } = {}) {
  const vp8xPayload = Buffer.alloc(10, 0);
  if (animated) vp8xPayload[0] = 0x02;
  vp8xPayload.writeUIntLE(width - 1, 4, 3);
  vp8xPayload.writeUIntLE(height - 1, 7, 3);
  const anim = withAnimChunk ? Buffer.concat([Buffer.from("ANIM", "ascii"), Buffer.from([6, 0, 0, 0]), Buffer.alloc(6, 0)]) : Buffer.alloc(0);
  return wrapRiffWebp(Buffer.concat([Buffer.from("WEBP", "ascii"), Buffer.from("VP8X", "ascii"), Buffer.from([10, 0, 0, 0]), vp8xPayload, anim]));
}

function makeWebpVp8Lossy(width, height) {
  const payload = Buffer.alloc(10, 0);
  payload.set([0x9d, 0x01, 0x2a], 3);
  payload.writeUInt16LE(width & 0x3fff, 6);
  payload.writeUInt16LE(height & 0x3fff, 8);
  return wrapRiffWebp(Buffer.concat([Buffer.from("WEBP", "ascii"), Buffer.from("VP8 ", "ascii"), Buffer.from([10, 0, 0, 0]), payload]));
}

function makeWebpVp8Lossless(width, height) {
  const payload = Buffer.alloc(5, 0);
  payload[0] = 0x2f;
  payload.writeUInt32LE((((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14)) >>> 0, 1);
  return wrapRiffWebp(Buffer.concat([Buffer.from("WEBP", "ascii"), Buffer.from("VP8L", "ascii"), Buffer.from([5, 0, 0, 0]), payload]));
}

function makeJpegSof0(width, height) {
  return Buffer.from([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, // APP0 len=4
    0xff, 0xc0, 0x00, 0x0b, 0x08, // SOF0 len=11, precision=8
    (height >> 8) & 0xff, height & 0xff,
    (width >> 8) & 0xff, width & 0xff,
    0x03, 0x01, 0x11, 0x00
  ]);
}

function makeGif(width, height, sig = "GIF89a") {
  const buf = Buffer.alloc(10, 0);
  buf.write(sig, 0, "ascii");
  buf.writeUInt16LE(width, 6);
  buf.writeUInt16LE(height, 8);
  return buf;
}

// ---------------------------------------------------------------------------
// 1. ffmpeg-resolver.js
// ---------------------------------------------------------------------------
test("ffmpeg-resolver: collectFfmpegCandidates orders env overrides and deduplicates", (t) => {
  const dir = makeTempDir(t);
  const exeName = process.platform === "win32" ? "ffmpeg.exe" : "ffmpeg";
  const pathBin = path.join(dir, exeName);
  fs.writeFileSync(pathBin, "stub");
  const candidates = collectFfmpegCandidates({
    baseEnv: { VCT_FFMPEG_PATH: "/custom/vct/ffmpeg", HYPERFRAMES_FFMPEG_PATH: "/custom/hf/ffmpeg", FFMPEG_PATH: "  /custom/vct/ffmpeg  ", PATH: dir },
    extraCandidates: ["", "   ", "/extra/ffmpeg", "/custom/hf/ffmpeg"],
    platform: "linux"
  });
  assert.equal(candidates[0], "/custom/vct/ffmpeg");
  assert.equal(candidates[1], "/custom/hf/ffmpeg");
  assert.equal(candidates[2], "/extra/ffmpeg");
  assert.ok(candidates.includes(pathBin));
  assert.equal(candidates.filter((c) => c === "/custom/vct/ffmpeg").length, 1);
  assert.equal(candidates.filter((c) => c === "/custom/hf/ffmpeg").length, 1);
});

test("ffmpeg-resolver: ffmpegHasLibx264 handles libx264, stripped conda, error, non-zero exit, and invalid arg", () => {
  assert.throws(() => ffmpegHasLibx264(""), TypeError);
  assert.throws(() => ffmpegHasLibx264(null), TypeError);

  assert.deepEqual(ffmpegHasLibx264("ffmpeg", { spawnSyncFn: () => ({ status: 0, stdout: " V..... libx264  H.264 / AVC\n", stderr: "" }) }), { ok: true, reason: "supports libx264" });
  assert.deepEqual(ffmpegHasLibx264("conda-ffmpeg", { spawnSyncFn: () => ({ status: 0, stdout: " V..... libopenh264\n", stderr: "" }) }), { ok: false, reason: "missing libx264 encoder" });
  assert.deepEqual(ffmpegHasLibx264("missing-ffmpeg", { spawnSyncFn: () => ({ error: new Error("spawn ENOENT") }) }), { ok: false, reason: "spawn ENOENT" });
  const badExit = ffmpegHasLibx264("broken-ffmpeg", { spawnSyncFn: () => ({ status: 1, stdout: "", stderr: "fatal decoder init failure" }) });
  assert.equal(badExit.ok, false);
  assert.match(badExit.reason, /^exit 1: fatal decoder init failure$/);
});

test("ffmpeg-resolver: resolveFfmpegWithLibx264 skips stripped binary and reports diagnostics on failure", (t) => {
  const dir = makeTempDir(t);
  const stripped = path.join(dir, "stripped-ffmpeg");
  const full = path.join(dir, "full-ffmpeg");
  const missing = path.join(dir, "does-not-exist");
  fs.writeFileSync(stripped, "bin");
  fs.writeFileSync(full, "bin");

  const resolved = resolveFfmpegWithLibx264({
    baseEnv: { PATH: "" },
    extraCandidates: [missing, stripped, full],
    platform: "linux",
    spawnSyncFn: (cmd) =>
      cmd === full
        ? { status: 0, stdout: " V....D libx264\n", stderr: "" }
        : { status: 0, stdout: " V....D mpeg4\n", stderr: "" }
  });
  assert.equal(resolved, full);

  assert.throws(
    () =>
      resolveFfmpegWithLibx264({
        baseEnv: { PATH: "" },
        extraCandidates: [missing, stripped],
        platform: "darwin",
        spawnSyncFn: () => ({ status: 0, stdout: " V....D mpeg4\n", stderr: "" })
      }),
    (err) => {
      assert.match(err.message, /No FFmpeg executable with libx264 support found/);
      assert.match(err.message, /file not found/);
      assert.match(err.message, /missing libx264 encoder/);
      assert.ok(err.message.includes(getLibx264InstallHint("darwin")));
      return true;
    }
  );
});

test("ffmpeg-resolver: buildFfmpegEnv sets env vars and prepends bin dir to PATH", (t) => {
  const dir = makeTempDir(t);
  const binDir = path.join(dir, "bin");
  fs.mkdirSync(binDir);
  const fakeBin = path.join(binDir, "ffmpeg");
  fs.writeFileSync(fakeBin, "bin");

  const env = buildFfmpegEnv({
    baseEnv: { Path: "/usr/bin" },
    extraCandidates: [fakeBin],
    platform: "linux",
    spawnSyncFn: () => ({ status: 0, stdout: " libx264 ", stderr: "" })
  });
  assert.equal(env.HYPERFRAMES_FFMPEG_PATH, fakeBin);
  assert.equal(env.FFMPEG_PATH, fakeBin);
  assert.equal(env.Path, `${binDir}${path.delimiter}/usr/bin`);
});

// ---------------------------------------------------------------------------
// 2. html-entities.js
// ---------------------------------------------------------------------------
test("html-entities: single-pass decode rejects NUL, surrogates, out-of-range, and avoids double-decode", () => {
  assert.equal(decodeHtmlEntities("A &amp; B &lt;C&gt; &quot;D&quot; &apos;E&apos; &nbsp;&mdash;&ndash;&hellip;"), "A & B <C> \"D\" 'E'  —–…");
  assert.equal(decodeHtmlEntities("&AMP; &rsquo;&lsquo;&rdquo;&ldquo;&middot;"), "& ’‘”“·");
  assert.equal(decodeHtmlEntities("&#65; &#x42; &#x1F680;"), "A B \u{1F680}");
  // Single-pass: no double-decode
  assert.equal(decodeHtmlEntities("&amp;lt;script&amp;gt;"), "&lt;script&gt;");
  assert.equal(decodeHtmlEntities("&amp;#65;"), "&#65;");
  // Unsafe/invalid numeric references left unchanged
  assert.equal(decodeHtmlEntities("&#0; &#x0;"), "&#0; &#x0;");
  assert.equal(decodeHtmlEntities("&#x110000; &#1114112;"), "&#x110000; &#1114112;");
  assert.equal(decodeHtmlEntities("&#xD800; &#xDFFF; &#55296;"), "&#xD800; &#xDFFF; &#55296;");
  assert.equal(decodeHtmlEntities("&notanentity;"), "&notanentity;");
  assert.equal(decodeHtmlEntities(null), "");
  assert.equal(decodeHtmlEntities(undefined), "");
});

// ---------------------------------------------------------------------------
// 3. gpu-error-classifier.js
// ---------------------------------------------------------------------------
test("gpu-error-classifier: distinguishes benign banners and non-GPU diagnostics from real GPU errors", () => {
  assert.equal(isGpuRenderError(""), false);
  assert.equal(isGpuRenderError(null), false);
  assert.equal(isGpuRenderError("GPU: encoder GPU (fallback disabled)\n[Render] GPU: encoder GPU no errors errors: 0"), false);
  assert.equal(isGpuRenderError('@hf-diagnostic {"code":"ASSET_MEDIA_TYPE_MISMATCH","msg":"DXGI_ERROR_DEVICE_REMOVED"}'), false);
  assert.equal(isGpuRenderError('[Render] Failure summary {"observedFailedPhase":"compiling","failedStage":"lint"} DXGI_ERROR_DEVICE_LOST'), false);
  assert.equal(isGpuRenderError("ffmpeg failed: DXGI_ERROR_DEVICE_REMOVED while encoding"), true);
  assert.equal(isGpuRenderError({ stderr: "h264_nvenc: cannot open codec: NV_ENC_ERR_NO_ENCODE_DEVICE" }), true);
  assert.equal(isGpuRenderError({ errorMessage: "ANGLE D3D11 context lost" }), true);
  assert.equal(isGpuRenderError("WebGL2 is unavailable in headless mode"), true);
  assert.equal(isGpuRenderError("syntax error in composition script"), false);

  const warnings = [];
  assert.equal(
    isGpuRenderError('@hf-diagnostic {bad json}\nCUDA_ERROR_OUT_OF_MEMORY', { onWarning: (msg) => warnings.push(msg) }),
    true
  );
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /ignoring malformed @hf-diagnostic JSON/);

  const unclosedWarnings = [];
  isGpuRenderError('[Render] Failure summary {"phase": "render"', { onWarning: (msg) => unclosedWarnings.push(msg) });
  assert.equal(unclosedWarnings.length, 1);
  assert.match(unclosedWarnings[0], /unclosed/);

  assert.throws(() => isGpuRenderError("boom", { onWarning: "nope" }), TypeError);
});

// ---------------------------------------------------------------------------
// 4. media-dimensions.js
// ---------------------------------------------------------------------------
test("media-dimensions: parses valid PNG/GIF/JPEG/WebP/SVG and rejects malformed/truncated buffers", () => {
  assert.deepEqual(parsePngDimensions(makeValidPngBuffer(320, 180)), { width: 320, height: 180 });
  assert.equal(parsePngDimensions(makeValidPngBuffer(0, 180)), null);
  assert.equal(parsePngDimensions(Buffer.from([0x89, 0x50, 0x4e, 0x47])), null);

  assert.deepEqual(parseGifDimensions(makeGif(64, 48, "GIF87a")), { width: 64, height: 48 });
  assert.deepEqual(parseGifDimensions(makeGif(80, 60, "GIF89a")), { width: 80, height: 60 });
  assert.equal(parseGifDimensions(Buffer.from("GIF89a")), null);

  assert.deepEqual(parseJpegDimensions(makeJpegSof0(1024, 768)), { width: 1024, height: 768 });
  assert.equal(parseJpegDimensions(Buffer.from([0xff, 0xd8, 0xff, 0xd9])), null);

  assert.deepEqual(parseWebpDimensions(makeWebpVp8x(200, 100)), { width: 200, height: 100 });
  assert.deepEqual(parseWebpDimensions(makeWebpVp8Lossy(150, 90)), { width: 150, height: 90 });
  assert.deepEqual(parseWebpDimensions(makeWebpVp8Lossless(77, 55)), { width: 77, height: 55 });
  assert.equal(parseWebpDimensions(makeWebpVp8x(200, 100).subarray(0, 18)), null);

  const svgVb = Buffer.from('\uFEFF<!-- c --><!DOCTYPE svg [<!ELEMENT svg ANY>]><svg viewBox="0 0 120 60"></svg>');
  assert.deepEqual(parseSvgDimensions(svgVb), { width: 120, height: 60 });
  assert.deepEqual(parseSvgDimensions(Buffer.from('<svg width="48px" height="24"></svg>')), { width: 48, height: 24 });
  assert.equal(parseSvgDimensions(Buffer.from('<svg viewBox="0 0 0 10"></svg>')), null);
  assert.equal(stripXmlProlog("<!-- unclosed comment"), null);
  assert.equal(stripXmlProlog("<!DOCTYPE svg [<!ENTITY x 'y'>"), null);

  assert.deepEqual(inspectImageDimensions(makeValidPngBuffer(10, 20)), { width: 10, height: 20 });
  assert.deepEqual(inspectImageDimensions(svgVb, ".svg"), { width: 120, height: 60 });
  assert.equal(inspectImageDimensions(Buffer.alloc(4)), null);
});

// ---------------------------------------------------------------------------
// 5. media-ssrf.js
// ---------------------------------------------------------------------------
test("media-ssrf: blocks loopback/private/reserved/obfuscated IPv4, IPv6, and unsafe DNS", async () => {
  for (const blocked of [
    "0.0.0.0", "10.0.0.1", "127.0.0.1", "100.64.0.1", "169.254.169.254",
    "172.16.0.1", "192.168.1.1", "224.0.0.1", "240.0.0.1",
    "2130706433", "0x7f000001", "0177.0.0.1", "127.1", "10.0.1",
    "::1", "::", "fc00::1", "fe80::1", "::ffff:127.0.0.1", "2001:db8::1", "2002:7f00:0001::",
    "", null
  ]) {
    assert.equal(isPrivateOrReservedIp(blocked), true, `expected ${String(blocked)} to be blocked`);
  }
  assert.equal(isPrivateOrReservedIp("93.184.216.34"), false);
  assert.equal(isPrivateOrReservedIp("::ffff:93.184.216.34"), false);
  assert.equal(isPrivateOrReservedIp("2606:2800:220:1:248:1893:25c8:1946"), false);

  await assert.rejects(() => validateRemoteUrl("file:///etc/passwd"), /Unsupported media protocol/);
  await assert.rejects(() => validateRemoteUrl("http://localhost/a.png"), /loopback or private-network/);
  await assert.rejects(() => validateRemoteUrl("https://api.internal/a.png"), /loopback or private-network/);
  await assert.rejects(
    () => validateRemoteUrl("https://evil.example/a.png", { lookupFn: async () => [{ address: "127.0.0.1" }] }),
    /resolving to private\/reserved address/
  );
  await assert.rejects(
    () => validateRemoteUrl("https://empty.example/a.png", { lookupFn: async () => [] }),
    /returned no addresses/
  );
  const ok = await validateRemoteUrl("https://cdn.example/img.png", {
    lookupFn: async () => [{ address: "93.184.216.34" }]
  });
  assert.equal(ok.hostname, "cdn.example");
});

// ---------------------------------------------------------------------------
// 6. media-webp.js & media-safety.js
// ---------------------------------------------------------------------------
test("media-webp: detects animated vs static WebP, validates PNG, and converts with mocked FFmpeg", (t) => {
  const dir = makeTempDir(t);
  const staticBuf = makeWebpVp8x(32, 32, { animated: false });
  const animFlagBuf = makeWebpVp8x(32, 32, { animated: true });
  const animChunkBuf = makeWebpVp8x(32, 32, { animated: false, withAnimChunk: true });

  assert.equal(isAnimatedWebpBuffer(staticBuf), false);
  assert.equal(isAnimatedWebpBuffer(animFlagBuf), true);
  assert.equal(isAnimatedWebpBuffer(animChunkBuf), true);

  const staticPath = path.join(dir, "static.webp");
  const animPath = path.join(dir, "anim.webp");
  fs.writeFileSync(staticPath, staticBuf);
  fs.writeFileSync(animPath, animFlagBuf);
  assert.equal(isAnimatedWebpFile(staticPath), false);
  assert.equal(isAnimatedWebpFile(animPath), true);
  assert.equal(isAnimatedWebpFile(path.join(dir, "missing.webp")), false);

  const validPng = makeValidPngBuffer(20, 10);
  assert.deepEqual(validatePngBuffer(validPng), { width: 20, height: 10 });
  assert.throws(() => validatePngBuffer(validPng.subarray(0, 30)), /not a valid PNG/);
  assert.throws(() => validatePngBuffer(Buffer.concat([validPng, Buffer.from([0])])), /trailing bytes after IEND/);

  const outPath = path.join(dir, "poster.png");
  assert.throws(
    () =>
      convertAnimatedWebpToStaticPng({
        inputPath: animPath,
        outputPath: outPath,
        ffmpegPath: "mock-ffmpeg",
        spawnSyncFn: (_cmd, args) => {
          fs.writeFileSync(args[args.length - 1], "partial");
          return { status: 1, stderr: "decode error" };
        }
      }),
    /ffmpeg failed converting animated WebP.*decode error/
  );
  assert.deepEqual(fs.readdirSync(dir).filter((f) => f.endsWith(".tmp.png")), []);

  const converted = convertAnimatedWebpToStaticPng({
    inputPath: animPath,
    outputPath: outPath,
    ffmpegPath: "mock-ffmpeg",
    spawnSyncFn: (_cmd, args) => {
      fs.writeFileSync(args[args.length - 1], validPng);
      return { status: 0, stdout: "", stderr: "" };
    }
  });
  assert.equal(converted.reused, false);
  assert.deepEqual(converted.dims, { width: 20, height: 10 });

  const reused = convertAnimatedWebpToStaticPng({
    inputPath: animPath,
    outputPath: outPath,
    expectedSourceSha256: converted.sourceSha256,
    ffmpegPath: "mock-ffmpeg",
    spawnSyncFn: () => { throw new Error("should not spawn ffmpeg when reused"); }
  });
  assert.equal(reused.reused, true);
});

test("media-safety: cache keys, magic detection, size limits, redirects, and caching", async (t) => {
  const dir = makeTempDir(t);
  assert.throws(() => computeMediaCacheKey(""), TypeError);
  const k1 = computeMediaCacheKey("https://example.com/a.png", { prefix: "My Logo!!", ext: ".PNG" });
  const k2 = computeMediaCacheKey("https://example.com/a.png", { prefix: "My Logo!!", ext: ".PNG" });
  assert.equal(k1.key, k2.key);
  assert.equal(k1.fileName, `my-logo-${k1.shortKey}.png`);

  const png = makeValidPngBuffer(16, 16, 140);
  assert.equal(detectImageMagicExtension(png), ".png");
  assert.equal(detectImageMagicExtension(makeGif(4, 4)), ".gif");
  assert.equal(detectImageMagicExtension(Buffer.from("<svg></svg>")), null);

  const oversizedHeader = new Response(png, { headers: { "content-length": "99999" } });
  await assert.rejects(() => readResponseBodyWithLimit(oversizedHeader, 100), /exceeds maximum allowed size/);
  await assert.rejects(() => readResponseBodyWithLimit(new Response(png), 0), TypeError);
  assert.deepEqual(await readResponseBodyWithLimit(new Response(png), png.length), png);

  const publicLookup = async () => [{ address: "93.184.216.34" }];
  await assert.rejects(
    () => cacheRemoteMediaAsset({
      url: "https://cdn.example/start.png", cacheDir: dir,
      lookupFn: async (host) => [{ address: host === "internal.example" ? "10.0.0.5" : "93.184.216.34" }],
      fetchFn: async () => new Response(null, { status: 302, headers: { location: "http://internal.example/secret.png" } })
    }),
    /private\/reserved address/
  );
  await assert.rejects(
    () => cacheRemoteMediaAsset({
      url: "https://cdn.example/bad.txt", cacheDir: dir, lookupFn: publicLookup,
      fetchFn: async () => new Response("text", { status: 200, headers: { "content-type": "text/plain" } })
    }),
    /Unsupported remote image content-type/
  );
  await assert.rejects(
    () => cacheRemoteMediaAsset({
      url: "https://cdn.example/spoof.jpg", cacheDir: dir, lookupFn: publicLookup,
      fetchFn: async () => new Response(png, { status: 200, headers: { "content-type": "image/jpeg" } })
    }),
    /conflicts with detected format/
  );

  let hop = 0;
  const cached = await cacheRemoteMediaAsset({
    url: "https://cdn.example/redirect.png",
    cacheDir: dir,
    prefix: "hero",
    lookupFn: publicLookup,
    fetchFn: async () => {
      hop += 1;
      if (hop === 1) return new Response(null, { status: 302, headers: { location: "https://cdn.example/real.png" } });
      return new Response(png, { status: 200, headers: { "content-type": "image/png" } });
    }
  });
  assert.equal(hop, 2);
  assert.equal(cached.finalUrl, "https://cdn.example/real.png");
  assert.equal(cached.width, 16);
  assert.equal(cached.height, 16);
  assert.equal(cached.bytes, png.length);
  assert.equal(fs.existsSync(cached.localPath), true);
});
