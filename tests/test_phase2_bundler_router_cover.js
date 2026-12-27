import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  bundleFonts,
  copyOfflineAssetFiles,
  stageVendorAssets,
  verifyBundledAssetsManifest
} from "../lib/asset-bundler.js";
import {
  buildDecoupledCoverLayout,
  normalizeCoverHoldSec,
  renderCoverOverlayMount
} from "../lib/hyperframes-cover.js";
import { hasComparisonProps, recommendRoute } from "../lib/router.js";

async function removeDirWithRetry(dirPath, { maxAttempts = 20, delayMs = 100 } = {}) {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      fs.rmSync(dirPath, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
      return;
    } catch (err) {
      const retryable = err?.code === "EPERM" || err?.code === "EBUSY" || err?.code === "ENOTEMPTY";
      if (!retryable || attempt === maxAttempts) throw err;
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
}

function makeTempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => removeDirWithRetry(dir));
  return dir;
}

function writeBinary(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const buf = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
  fs.writeFileSync(filePath, buf);
  return {
    filePath,
    bytes: buf.length,
    sha256: createHash("sha256").update(buf).digest("hex")
  };
}

function tryCreateSymlink(target, linkPath, type = "file") {
  try {
    fs.symlinkSync(target, linkPath, type);
    return true;
  } catch (err) {
    if (err?.code === "EPERM" || err?.code === "EACCES") return false;
    throw err;
  }
}

test("copyOfflineAssetFiles: copies allowed extensions with exact SHA-256 and rejects missing dir", (t) => {
  const dir = makeTempDir(t, "vct-p2-copy-");
  const srcDir = path.join(dir, "src");
  const dstDir = path.join(dir, "dst");
  const font = writeBinary(path.join(srcDir, "body.woff2"), Buffer.from("woff2-payload-01"));
  writeBinary(path.join(srcDir, "meta.json"), '{"ok":true}');
  writeBinary(path.join(srcDir, "ignored.exe"), "nope");

  const res = copyOfflineAssetFiles(srcDir, dstDir);
  assert.equal(res.count, 2);
  const woffEntry = res.entries.find((e) => e.fileName === "body.woff2");
  assert.equal(woffEntry.bytes, font.bytes);
  assert.equal(woffEntry.sha256, font.sha256);
  assert.equal(fs.existsSync(path.join(dstDir, "ignored.exe")), false);

  assert.throws(
    () => copyOfflineAssetFiles(path.join(dir, "missing"), dstDir),
    /Required offline asset directory missing/
  );
});

test("bundleFonts: bundles fontsource + local font, writes verified manifest, rejects bad specs", (t) => {
  const rootDir = makeTempDir(t, "vct-p2-fonts-");
  const pkgDir = path.join(rootDir, "node_modules", "@fontsource", "inter");
  const woff = writeBinary(path.join(pkgDir, "files", "inter-latin-400-normal.woff2"), "font-bytes-400");
  writeBinary(path.join(pkgDir, "LICENSE"), "MIT License");

  const outDir = path.join(rootDir, "assets", "fonts");
  const local = writeBinary(path.join(outDir, "custom-700.woff2"), "local-font-700");

  const res = bundleFonts({
    rootDir,
    outDir,
    fontSpecs: [
      {
        family: "Inter",
        pkg: "@fontsource/inter",
        filePrefix: "inter-latin",
        weights: [400],
        licenseFile: "INTER-LICENSE.txt"
      }
    ],
    localFonts: [{ family: "Custom", weight: 700, fileName: "custom-700.woff2" }]
  });

  assert.equal(res.count, 2);
  assert.equal(res.fonts[0].bytes, woff.bytes);
  assert.equal(res.fonts[0].sha256, woff.sha256);
  assert.equal(res.fonts[0].license, "INTER-LICENSE.txt");
  assert.equal(res.fonts[1].source, "vendored-local");
  assert.equal(res.fonts[1].bytes, local.bytes);
  assert.equal(res.fonts[1].sha256, local.sha256);

  const check = verifyBundledAssetsManifest(res.manifestPath);
  assert.deepEqual(check, { ok: true, checked: 2, errors: [] });

  assert.throws(() => bundleFonts({ rootDir, outDir, fontSpecs: "bad" }), TypeError);
  assert.throws(() => bundleFonts({ rootDir, outDir, fontSpecs: [{ family: "X" }] }), TypeError);
  assert.throws(() => bundleFonts({ rootDir, outDir, localFonts: [{ family: "X" }] }), TypeError);
  assert.throws(
    () => bundleFonts({ rootDir, outDir, fontSpecs: [{ family: "X", pkg: "@fontsource/missing", filePrefix: "x", weights: [400] }] }),
    /Font package directory not found/
  );
  assert.throws(
    () => bundleFonts({ rootDir, outDir, fontSpecs: [{ family: "Inter", pkg: "@fontsource/inter", filePrefix: "inter-latin", weights: [900] }] }),
    /Expected font file missing/
  );
});

test("stageVendorAssets: stages nested files with forward slashes and rejects invalid/traversal inputs", (t) => {
  const dir = makeTempDir(t, "vct-p2-vendor-");
  const sourceRoot = path.join(dir, "src");
  const vendorDst = path.join(dir, "vendor");
  const jsAsset = writeBinary(path.join(sourceRoot, "lib", "core.min.js"), "window.Core={};");

  const res = stageVendorAssets({
    sourceRoot,
    vendorDst,
    files: [path.join("lib", "core.min.js")]
  });
  assert.equal(res.count, 1);
  assert.equal(res.assets[0].file, "lib/core.min.js");
  assert.equal(res.assets[0].bytes, jsAsset.bytes);
  assert.equal(res.assets[0].sha256, jsAsset.sha256);

  assert.deepEqual(verifyBundledAssetsManifest(res.manifestPath), { ok: true, checked: 1, errors: [] });

  assert.throws(() => stageVendorAssets({ sourceRoot: "", vendorDst, files: ["a.js"] }), TypeError);
  assert.throws(() => stageVendorAssets({ sourceRoot, vendorDst: "  ", files: ["a.js"] }), TypeError);
  assert.throws(() => stageVendorAssets({ sourceRoot, vendorDst, files: [] }), TypeError);
  assert.throws(() => stageVendorAssets({ sourceRoot, vendorDst, files: ["../escape.js"] }), /escapes|outside|traversal/i);
});

test("verifyBundledAssetsManifest: catches size mismatch, SHA-256 mismatch, missing file, and invalid manifest", (t) => {
  const dir = makeTempDir(t, "vct-p2-verify-");
  const asset = writeBinary(path.join(dir, "a.woff2"), "abcdef");
  const manifestPath = path.join(dir, "manifest.json");

  // SHA-256 mismatch (same byte count)
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ assets: [{ file: "a.woff2", bytes: asset.bytes, sha256: "0".repeat(64) }] }),
    "utf8"
  );
  const badHash = verifyBundledAssetsManifest(manifestPath);
  assert.equal(badHash.ok, false);
  assert.equal(badHash.checked, 1);
  assert.match(badHash.errors[0], /SHA-256 mismatch/);

  // Byte size mismatch
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ assets: [{ file: "a.woff2", bytes: asset.bytes + 10, sha256: asset.sha256 }] }),
    "utf8"
  );
  const badSize = verifyBundledAssetsManifest(manifestPath);
  assert.equal(badSize.ok, false);
  assert.match(badSize.errors[0], /Byte size mismatch/);

  // Missing file
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ assets: [{ file: "missing.woff2", bytes: 4, sha256: "0".repeat(64) }] }),
    "utf8"
  );
  const missing = verifyBundledAssetsManifest(manifestPath);
  assert.equal(missing.ok, false);
  assert.equal(missing.errors.length, 1);

  // Invalid manifest structure
  fs.writeFileSync(manifestPath, JSON.stringify({ nope: [] }), "utf8");
  assert.throws(() => verifyBundledAssetsManifest(manifestPath), TypeError);
});

test("asset-bundler: refuses symlinked files when OS permits symlinks", (t) => {
  const dir = makeTempDir(t, "vct-p2-sym-");
  const target = writeBinary(path.join(dir, "real.woff2"), "real-font-bytes").filePath;
  const linkDir = path.join(dir, "bundle");
  fs.mkdirSync(linkDir, { recursive: true });
  const linkPath = path.join(linkDir, "linked.woff2");
  if (!tryCreateSymlink(target, linkPath, "file")) {
    t.skip("Host OS denied symlink creation (EPERM/EACCES)");
    return;
  }

  const manifestPath = path.join(linkDir, "manifest.json");
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({ assets: [{ file: "linked.woff2", bytes: 15, sha256: "0".repeat(64) }] }),
    "utf8"
  );
  assert.throws(() => verifyBundledAssetsManifest(manifestPath), /symlink/i);
  assert.throws(() => copyOfflineAssetFiles(linkDir, path.join(dir, "dst")), /symlink/i);
});

test("hyperframes-cover: normalizeCoverHoldSec bounds and invalid inputs", () => {
  assert.equal(normalizeCoverHoldSec(), 0);
  assert.equal(normalizeCoverHoldSec(0), 0);
  assert.equal(normalizeCoverHoldSec(null), 0);
  assert.equal(normalizeCoverHoldSec(undefined), 0);
  assert.equal(normalizeCoverHoldSec(0.4), 0.4);
  assert.equal(normalizeCoverHoldSec(1.23456), 1.235);
  assert.equal(normalizeCoverHoldSec(5), 5);

  assert.throws(() => normalizeCoverHoldSec(-0.1), RangeError);
  assert.throws(() => normalizeCoverHoldSec(5.01), RangeError);
  assert.throws(() => normalizeCoverHoldSec(Number.NaN), TypeError);
  assert.throws(() => normalizeCoverHoldSec(Number.POSITIVE_INFINITY), TypeError);
  assert.throws(() => normalizeCoverHoldSec("0.4"), TypeError);
});

test("hyperframes-cover: buildDecoupledCoverLayout disabled vs 0.4s hold and boundary errors", () => {
  const disabled = buildDecoupledCoverLayout({ totalDurationSec: 10, hookDurationSec: 3, coverHoldSec: 0 });
  assert.equal(disabled.enabled, false);
  assert.equal(disabled.coverOverlay, null);
  assert.equal(disabled.voiceover.startSec, 0);
  assert.equal(disabled.voiceover.durationSec, 10);
  assert.equal(disabled.hookScene.startSec, 0);
  assert.equal(disabled.hookScene.durationSec, 3);
  assert.equal(disabled.chromeOverlay.startSec, 0);
  assert.equal(disabled.captionsTrack.startSec, 0);

  const active = buildDecoupledCoverLayout({
    totalDurationSec: 10,
    hookDurationSec: 3,
    coverHoldSec: 0.4,
    width: 1080,
    height: 1920
  });
  assert.equal(active.enabled, true);
  assert.equal(active.coverHoldSec, 0.4);
  assert.equal(active.width, 1080);
  assert.equal(active.height, 1920);
  assert.deepEqual(active.voiceover, { startSec: 0, durationSec: 10, trackIndex: 4 });
  assert.deepEqual(active.coverOverlay, { id: "cover-overlay", startSec: 0, durationSec: 0.4, trackIndex: 4, zIndex: 40 });
  assert.deepEqual(active.hookScene, { startSec: 0.4, durationSec: 2.6, trackIndex: 1 });
  assert.deepEqual(active.chromeOverlay, { startSec: 0.4, durationSec: 9.6, trackIndex: 2, zIndex: 20 });
  assert.deepEqual(active.captionsTrack, { startSec: 0.4, durationSec: 9.6, trackIndex: 3, zIndex: 30 });

  assert.throws(() => buildDecoupledCoverLayout({ totalDurationSec: 0 }), TypeError);
  assert.throws(() => buildDecoupledCoverLayout({ totalDurationSec: 10, width: 0 }), TypeError);
  assert.throws(() => buildDecoupledCoverLayout({ totalDurationSec: 0.4, coverHoldSec: 0.4 }), RangeError);
  assert.throws(() => buildDecoupledCoverLayout({ totalDurationSec: 10, hookDurationSec: 0.4, coverHoldSec: 0.4 }), RangeError);
});

test("hyperframes-cover: renderCoverOverlayMount escaping and zero-opacity default", () => {
  assert.equal(renderCoverOverlayMount({ coverHoldSec: 0 }), "");
  const html = renderCoverOverlayMount({
    coverHoldSec: 0.4,
    compositionSrc: 'compositions/a&b"c\'<d>.html',
    width: 1280,
    height: 720,
    trackIndex: 5,
    zIndex: 50
  });
  assert.ok(html.includes('id="cover-overlay"'));
  assert.ok(html.includes('data-composition-src="compositions/a&amp;b&quot;c&#39;&lt;d&gt;.html"'));
  assert.ok(html.includes('data-start="0" data-duration="0.4"'));
  assert.ok(html.includes('style="z-index:50;"'));
  assert.equal(/opacity/i.test(html), false);
  assert.throws(() => renderCoverOverlayMount({ coverHoldSec: 0.4, compositionSrc: "   " }), TypeError);
  // Reject CSS-injection zIndex and invalid integer bounds for dimensions/trackIndex
  assert.throws(() => renderCoverOverlayMount({ coverHoldSec: 0.4, zIndex: "40;background:url(evil)" }), TypeError);
  assert.throws(() => renderCoverOverlayMount({ coverHoldSec: 0.4, width: 1080.5 }), TypeError);
  assert.throws(() => renderCoverOverlayMount({ coverHoldSec: 0.4, width: 0 }), TypeError);
  assert.throws(() => renderCoverOverlayMount({ coverHoldSec: 0.4, height: -1 }), TypeError);
  assert.throws(() => renderCoverOverlayMount({ coverHoldSec: 0.4, trackIndex: -1 }), TypeError);
  assert.throws(() => renderCoverOverlayMount({ coverHoldSec: 0.4, trackIndex: "0" }), TypeError);
  const validNegZ = renderCoverOverlayMount({ coverHoldSec: 0.4, width: 1080, height: 1920, trackIndex: 0, zIndex: -5 });
  assert.ok(validNegZ.includes('data-width="1080"'));
  assert.ok(validNegZ.includes('data-height="1920"'));
  assert.ok(validNegZ.includes('data-track-index="0"'));
  assert.ok(validNegZ.includes('style="z-index:-5;"'));
});

test("router: hasComparisonProps positive and negative matrix", () => {
  const positives = [
    { before: "old", after: "new" },
    { beforeLabel: "A", afterLabel: "B" },
    { left: 1, right: 2 },
    { leftLabel: "Slow", rightLabel: "Fast" },
    { optionA: { x: 1 }, optionB: { x: 2 } },
    { a: "yes", b: "no" },
    { comparison: ["one", "two"] },
    { columns: ["c1", "c2"] }
  ];
  for (const props of positives) {
    assert.equal(hasComparisonProps(props), true, `Expected true for ${JSON.stringify(props)}`);
  }

  const negatives = [
    null,
    undefined,
    [],
    {},
    { left: "only-one" },
    { before: "   ", after: "new" },
    { a: Number.NaN, b: 1 },
    { optionA: {}, optionB: { ok: true } },
    { comparison: ["only-one"] },
    { columns: ["only-one"] }
  ];
  for (const props of negatives) {
    assert.equal(hasComparisonProps(props), false, `Expected false for ${JSON.stringify(props)}`);
  }
});

test("router: allowedMediumIds, excludedShotIds, sceneProps comparison blocking, and aspectRatio validation", () => {
  const allowed = recommendRoute({
    contentType: "tutorial",
    aesthetic: "clean",
    allowedMediumIds: ["editorial-dark-ui"]
  });
  assert.equal(allowed.matchedMediums.length, 1);
  assert.equal(allowed.primaryMedium.id, "editorial-dark-ui");

  // Unmatched allowlist safely falls back to catalog rather than crashing
  const fallbackAllow = recommendRoute({
    contentType: "tutorial",
    allowedMediumIds: ["nonexistent-medium-id"]
  });
  assert.ok(fallbackAllow.matchedMediums.length > 0);

  // Without comparison props, split-versus is blocked
  const blocked = recommendRoute({
    contentType: "compare before after",
    aesthetic: "versus split",
    sceneProps: { headline: "Single metric view" }
  });
  assert.equal(blocked.shotPresets.some((s) => s.id === "split-versus"), false);

  // With comparison props, split-versus is eligible
  const allowedCompare = recommendRoute({
    contentType: "compare before after",
    aesthetic: "versus split",
    sceneProps: { before: "Legacy", after: "Modern" }
  });
  assert.equal(allowedCompare.shotPresets.some((s) => s.id === "split-versus"), true);

  // excludedShotIds removes explicit shot even when comparison props exist
  const excluded = recommendRoute({
    contentType: "compare before after",
    aesthetic: "versus split",
    sceneProps: { before: "Legacy", after: "Modern" },
    excludedShotIds: ["split-versus"]
  });
  assert.equal(excluded.shotPresets.some((s) => s.id === "split-versus"), false);

  assert.throws(() => recommendRoute({ aspectRatio: "4:3" }), TypeError);
});
