/**
 * SHA-256-verified offline font (.woff2) and vendor script staging with manifest generation.
 * Eliminates CDN flakiness and symlink hazards during headless HyperFrames renders.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { assertPathInsideDir, assertRegularNonSymlinkFile, writeJsonAtomic } from "./fs-safe.js";

function sha256Hex(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function copyVerifiedFile(srcPath, dstPath, label) {
  assertRegularNonSymlinkFile(srcPath, label, { allowEmpty: false });
  fs.mkdirSync(path.dirname(dstPath), { recursive: true });
  fs.copyFileSync(srcPath, dstPath);
  const st = assertRegularNonSymlinkFile(dstPath, `copied ${label}`, { allowEmpty: false });
  const buf = fs.readFileSync(dstPath);
  return { bytes: st.size, sha256: sha256Hex(buf) };
}

/**
 * Copy matching offline font files (`.woff2`, `.json`, `.txt`) from `srcDir` into `dstDir`
 * with symlink rejection and SHA-256 integrity verification.
 */
export function copyOfflineAssetFiles(srcDir, dstDir, { allowedExts = [".woff2", ".json", ".txt"] } = {}) {
  if (!fs.existsSync(srcDir)) {
    throw new Error(`Required offline asset directory missing: "${srcDir}".`);
  }
  const dirStat = fs.lstatSync(srcDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error(`Offline asset directory must be a real directory (not a symlink): "${srcDir}".`);
  }
  const extSet = new Set(allowedExts.map((e) => e.toLowerCase()));
  fs.mkdirSync(dstDir, { recursive: true });
  const entries = [];
  for (const name of fs.readdirSync(srcDir)) {
    const ext = path.extname(name).toLowerCase();
    if (!extSet.has(ext)) continue;
    const srcPath = assertPathInsideDir(srcDir, name, `source asset "${name}"`, { rejectSymlink: true });
    const dstPath = assertPathInsideDir(dstDir, name, `destination asset "${name}"`, { rejectSymlink: true });
    const { bytes, sha256 } = copyVerifiedFile(srcPath, dstPath, `asset "${name}"`);
    entries.push({ fileName: name, bytes, sha256 });
  }
  return { count: entries.length, entries };
}

/**
 * Bundle offline `.woff2` fonts and optional LICENSE files from `@fontsource/*` specs
 * (plus any local vendored font entries) into `outDir` and emit `fonts-manifest.json`.
 */
export function bundleFonts({
  rootDir = process.cwd(),
  outDir = path.join(rootDir, "assets", "fonts"),
  fontSpecs = [],
  localFonts = [],
  manifestFileName = "fonts-manifest.json"
} = {}) {
  if (!Array.isArray(fontSpecs) || !Array.isArray(localFonts)) {
    throw new TypeError("bundleFonts expects fontSpecs and localFonts to be arrays.");
  }
  fs.mkdirSync(outDir, { recursive: true });
  const manifestEntries = [];

  for (const spec of fontSpecs) {
    if (!spec?.family || !spec?.pkg || !spec?.filePrefix || !Array.isArray(spec?.weights)) {
      throw new TypeError("Each fontSpec requires family, pkg, filePrefix, and weights array.");
    }
    const nodeModulesDir = path.join(rootDir, "node_modules");
    const pkgDir = assertPathInsideDir(nodeModulesDir, String(spec.pkg), `font package "${spec.pkg}"`, { rejectSymlink: false });
    const srcDir = path.join(pkgDir, "files");
    if (!fs.existsSync(srcDir)) {
      throw new Error(`Font package directory not found: "${srcDir}". Install "${spec.pkg}" first.`);
    }

    let licenseRel = null;
    if (spec.licenseFile) {
      const pkgLicenseSrc = path.join(pkgDir, "LICENSE");
      const pkgLicenseDest = assertPathInsideDir(outDir, spec.licenseFile, "font license destination", { rejectSymlink: true });
      if (fs.existsSync(pkgLicenseSrc)) {
        copyVerifiedFile(pkgLicenseSrc, pkgLicenseDest, `license for ${spec.pkg}`);
        licenseRel = path.basename(spec.licenseFile);
      }
    }

    for (const weight of spec.weights) {
      const style = spec.style || "normal";
      const fileName = `${spec.filePrefix}-${weight}-${style}.woff2`;
      const srcPath = assertPathInsideDir(srcDir, fileName, `font source "${fileName}"`, { rejectSymlink: false });
      if (!fs.existsSync(srcPath)) {
        throw new Error(`Expected font file missing: "${srcPath}".`);
      }
      const destPath = assertPathInsideDir(outDir, fileName, `font destination "${fileName}"`, { rejectSymlink: true });
      const { bytes, sha256 } = copyVerifiedFile(srcPath, destPath, `font "${fileName}"`);
      manifestEntries.push({
        family: spec.family,
        weight,
        style,
        file: fileName,
        source: spec.pkg,
        bytes,
        sha256,
        ...(licenseRel ? { license: licenseRel } : {})
      });
    }
  }

  for (const local of localFonts) {
    if (!local?.family || !local?.fileName || !Number.isFinite(local?.weight)) {
      throw new TypeError("Each localFont entry requires family, weight, and fileName.");
    }
    const destPath = assertPathInsideDir(outDir, local.fileName, `local font "${local.fileName}"`, { rejectSymlink: true });
    const st = assertRegularNonSymlinkFile(destPath, `local font "${local.fileName}"`, { allowEmpty: false });
    const sha256 = sha256Hex(fs.readFileSync(destPath));
    manifestEntries.push({
      family: local.family,
      weight: local.weight,
      style: local.style || "normal",
      file: path.basename(local.fileName),
      source: "vendored-local",
      bytes: st.size,
      sha256,
      ...(local.licenseFile ? { license: path.basename(local.licenseFile) } : {})
    });
  }

  const manifest = {
    schemaVersion: "1.0.0",
    source: "@fontsource/* + vendored-local",
    fonts: manifestEntries
  };
  const manifestPath = assertPathInsideDir(outDir, manifestFileName, "fonts manifest", { rejectSymlink: true });
  writeJsonAtomic(manifestPath, manifest);
  return { outDir, count: manifestEntries.length, manifestPath, fonts: manifestEntries };
}

/**
 * Stage vendored JS assets (for example GSAP / Three.js) into `vendorDst` with SHA-256 manifest.
 */
export function stageVendorAssets({
  sourceRoot,
  vendorDst,
  files = [],
  manifestFileName = "vendor-manifest.json"
} = {}) {
  if (typeof sourceRoot !== "string" || !sourceRoot.trim()) {
    throw new TypeError("stageVendorAssets requires a non-empty sourceRoot.");
  }
  if (typeof vendorDst !== "string" || !vendorDst.trim()) {
    throw new TypeError("stageVendorAssets requires a non-empty vendorDst.");
  }
  if (!Array.isArray(files) || files.length === 0) {
    throw new TypeError("stageVendorAssets requires a non-empty files list.");
  }
  fs.mkdirSync(vendorDst, { recursive: true });
  const staged = [];
  for (const rel of files) {
    if (typeof rel !== "string" || !rel.trim()) {
      throw new TypeError("stageVendorAssets file entries must be non-empty relative path strings.");
    }
    const srcPath = assertPathInsideDir(sourceRoot, rel, `vendor source "${rel}"`, { rejectSymlink: true });
    const dstPath = assertPathInsideDir(vendorDst, rel, `vendor destination "${rel}"`, { rejectSymlink: true });
    const { bytes, sha256 } = copyVerifiedFile(srcPath, dstPath, `vendor asset "${rel}"`);
    staged.push({ file: rel.split(path.sep).join("/"), bytes, sha256 });
  }
  const manifestPath = assertPathInsideDir(vendorDst, manifestFileName, "vendor manifest", { rejectSymlink: true });
  writeJsonAtomic(manifestPath, { schemaVersion: "1.0.0", assets: staged });
  return { vendorDst, count: staged.length, manifestPath, assets: staged };
}

/**
 * Verify every asset listed in a bundle manifest still exists on disk with matching byte size and SHA-256.
 */
export function verifyBundledAssetsManifest(manifestPath) {
  const absManifest = path.resolve(manifestPath);
  assertRegularNonSymlinkFile(absManifest, "bundle manifest", { allowEmpty: false });
  const raw = JSON.parse(fs.readFileSync(absManifest, "utf8"));
  const baseDir = path.dirname(absManifest);
  const list = Array.isArray(raw?.fonts) ? raw.fonts : Array.isArray(raw?.assets) ? raw.assets : null;
  if (!list) {
    throw new TypeError(`Invalid bundle manifest at "${absManifest}": missing fonts or assets array.`);
  }
  const errors = [];
  for (const entry of list) {
    const filePath = assertPathInsideDir(baseDir, entry.file, `manifest entry "${entry.file}"`, { rejectSymlink: true });
    try {
      const st = assertRegularNonSymlinkFile(filePath, `manifest entry "${entry.file}"`, { allowEmpty: false });
      const actualHash = sha256Hex(fs.readFileSync(filePath));
      if (Number.isFinite(entry.bytes) && st.size !== entry.bytes) {
        errors.push(`Byte size mismatch for "${entry.file}": expected ${entry.bytes}, got ${st.size}`);
      }
      if (entry.sha256 && actualHash !== entry.sha256) {
        errors.push(`SHA-256 mismatch for "${entry.file}": expected ${entry.sha256}, got ${actualHash}`);
      }
    } catch (err) {
      errors.push(err.message);
    }
  }
  return { ok: errors.length === 0, checked: list.length, errors };
}
