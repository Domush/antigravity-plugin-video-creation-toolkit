const SEMVER_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;
const NUMERIC_ID_PATTERN = /^\d+$/;

/**
 * Parse a semantic version string into numeric components and prerelease identifiers.
 * Strips an optional leading "v" and ignores "+build" metadata per SemVer 2.0.0.
 *
 * @param {string} rawVersion
 * @returns {{ major: number, minor: number, patch: number, prerelease: string[], normalized: string } | null}
 */
export function parseSemver(rawVersion) {
  if (typeof rawVersion !== 'string') {
    return null;
  }
  const trimmed = rawVersion.trim().replace(/^v/i, '');
  if (!trimmed) {
    return null;
  }
  const coreAndPre = trimmed.split('+')[0];
  const match = coreAndPre.match(SEMVER_PATTERN);
  if (!match) {
    return null;
  }
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  const prerelease = match[4] ? match[4].split('.') : [];
  return {
    major,
    minor,
    patch,
    prerelease,
    normalized: coreAndPre,
  };
}

/**
 * Compare two semantic version strings according to SemVer 2.0.0 precedence.
 * Returns -1 when a < b, 0 when equal, and 1 when a > b.
 *
 * @param {string} a
 * @param {string} b
 * @returns {-1 | 0 | 1}
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;

  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1;
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1;
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1;

  const preA = pa.prerelease;
  const preB = pb.prerelease;
  if (preA.length === 0 && preB.length === 0) return 0;
  if (preA.length === 0) return 1;
  if (preB.length === 0) return -1;

  const len = Math.max(preA.length, preB.length);
  for (let i = 0; i < len; i += 1) {
    if (i >= preA.length) return -1;
    if (i >= preB.length) return 1;

    const idA = preA[i];
    const idB = preB[i];
    if (idA === idB) continue;

    const isNumA = NUMERIC_ID_PATTERN.test(idA);
    const isNumB = NUMERIC_ID_PATTERN.test(idB);

    if (isNumA && isNumB) {
      const numA = Number(idA);
      const numB = Number(idB);
      if (numA !== numB) return numA > numB ? 1 : -1;
    } else if (isNumA !== isNumB) {
      return isNumA ? -1 : 1;
    } else {
      return idA > idB ? 1 : -1;
    }
  }

  return 0;
}

/**
 * Return the highest valid semantic version among the given candidates.
 * Ignores null, undefined, empty, or non-semver values.
 *
 * @param {...(string | null | undefined)} versions
 * @returns {string | null}
 */
export function pickHighestVersion(...versions) {
  let best = null;
  for (const candidate of versions) {
    const parsed = parseSemver(candidate);
    if (!parsed) continue;
    if (best === null || compareSemver(parsed.normalized, best) > 0) {
      best = parsed.normalized;
    }
  }
  return best;
}

/**
 * Resolve a markdown level-3 subheading into a changelog bucket key.
 * Maps Breaking Changes -> breaking, Added -> added, Changed -> changed,
 * Fixed -> fixed, and any other heading (e.g. Improved, Security) -> added
 * so entries are never dropped.
 *
 * @param {string} headingText
 * @returns {'breaking' | 'added' | 'changed' | 'fixed'}
 */
function resolveSectionBucket(headingText) {
  const normalized = headingText.trim().toLowerCase();
  if (normalized.startsWith('breaking')) return 'breaking';
  if (normalized.startsWith('added')) return 'added';
  if (normalized.startsWith('changed')) return 'changed';
  if (normalized.startsWith('fixed')) return 'fixed';
  return 'added';
}

/**
 * Parse a Keep-a-Changelog style markdown document into structured releases.
 * Recognizes `## [X.Y.Z]` with or without `- YYYY-MM-DD`, supports `### Added`,
 * `### Changed`, `### Fixed`, and fallback `### <Heading>` sections, and parses
 * both `- **Title**: description` and plain `- text` bullets.
 *
 * @param {string} markdown
 * @returns {Array<{
 *   version: string,
 *   date: string,
 *   isLatest: boolean,
 *   breaking: Array<{ title: string, desc: string }>,
 *   added: Array<{ title: string, desc: string }>,
 *   changed: Array<{ title: string, desc: string }>,
 *   fixed: Array<{ title: string, desc: string }>
 * }>}
 */
export function parseMarkdownToChangelog(markdown) {
  if (typeof markdown !== 'string') {
    throw new TypeError('parseMarkdownToChangelog requires a markdown string');
  }

  const releases = [];
  let current = null;
  let mode = 'added';

  for (const rawLine of markdown.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;

    const verMatch = line.match(/^##\s+\[([^\]]+)\](?:\s*[-–—]\s*(.+))?$/);
    if (verMatch) {
      if (current) {
        releases.push(current);
      }
      current = {
        version: verMatch[1].trim().replace(/^v/i, ''),
        date: verMatch[2] ? verMatch[2].trim() : '',
        isLatest: false,
        breaking: [],
        added: [],
        changed: [],
        fixed: [],
      };
      mode = 'added';
      continue;
    }

    if (!current) continue;

    const sectionMatch = line.match(/^###\s+(.+)$/);
    if (sectionMatch) {
      mode = resolveSectionBucket(sectionMatch[1]);
      continue;
    }

    const richBulletMatch = line.match(/^[-*]\s+\*\*([^*]+?)(?::\*\*|\*\*\s*:)\s*(.+)$/);
    if (richBulletMatch) {
      current[mode].push({
        title: richBulletMatch[1].trim(),
        desc: richBulletMatch[2].trim(),
      });
      continue;
    }

    const plainBulletMatch = line.match(/^[-*]\s+(.+)$/);
    if (plainBulletMatch) {
      const cleanedText = plainBulletMatch[1].trim().replace(/^\*\*([^*]+)\*\*$/, '$1');
      current[mode].push({
        title: cleanedText,
        desc: '',
      });
    }
  }

  if (current) {
    releases.push(current);
  }

  return releases.map((rel, idx) => ({
    ...rel,
    isLatest: idx === 0,
  }));
}
