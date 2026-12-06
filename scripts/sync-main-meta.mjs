#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMarkdownToChangelog, parseSemver } from '../src/utils/changelog.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const SITE_ROOT = path.resolve(__dirname, '..');

function resolveMainDir(argv) {
  let explicitDir = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--main-dir') {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        throw new Error('--main-dir requires a directory path argument');
      }
      explicitDir = next;
      i += 1;
    } else if (arg.startsWith('--main-dir=')) {
      const value = arg.slice('--main-dir='.length).trim();
      if (!value) {
        throw new Error('--main-dir= requires a non-empty directory path');
      }
      explicitDir = value;
    }
  }

  if (explicitDir) {
    const resolved = path.resolve(process.cwd(), explicitDir);
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
      throw new Error(`Specified --main-dir does not exist or is not a directory: ${resolved}`);
    }
    return resolved;
  }

  const candidates = [
    path.resolve(SITE_ROOT, '_main'),
    path.resolve(SITE_ROOT, '..', 'antigravity-plugin-video-creation-toolkit'),
  ];

  for (const candidate of candidates) {
    if (
      fs.existsSync(candidate) &&
      fs.statSync(candidate).isDirectory() &&
      fs.existsSync(path.join(candidate, 'package.json'))
    ) {
      return candidate;
    }
  }

  throw new Error(
    `Could not locate main repository directory. Checked: ${candidates.join(', ')}. Pass --main-dir <path>.`
  );
}

function main() {
  const mainDir = resolveMainDir(process.argv.slice(2));
  const pkgPath = path.join(mainDir, 'package.json');
  const changelogPath = path.join(mainDir, 'CHANGELOG.md');

  if (!fs.existsSync(pkgPath)) {
    throw new Error(`Missing package.json in main directory: ${pkgPath}`);
  }
  if (!fs.existsSync(changelogPath)) {
    throw new Error(`Missing CHANGELOG.md in main directory: ${changelogPath}`);
  }

  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  const parsedSemver = parseSemver(pkg?.version);
  if (!parsedSemver) {
    throw new Error(`Invalid or missing version in ${pkgPath}: ${String(pkg?.version)}`);
  }

  const changelogMarkdown = fs.readFileSync(changelogPath, 'utf8');
  const changelog = parseMarkdownToChangelog(changelogMarkdown);
  if (changelog.length === 0) {
    throw new Error(`Parsed 0 releases from ${changelogPath}`);
  }

  const outputPath = path.join(SITE_ROOT, 'src', 'data', 'liveFallback.json');
  fs.mkdirSync(path.dirname(outputPath), { recursive: true });
  const payload = {
    version: parsedSemver.normalized,
    changelog,
  };
  fs.writeFileSync(outputPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');

  console.log(
    `Synced ${path.relative(SITE_ROOT, outputPath)}: v${payload.version} (${changelog.length} releases) from ${mainDir}`
  );
}

main();
