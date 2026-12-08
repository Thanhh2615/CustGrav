#!/usr/bin/env node
/**
 * Zero-dependency SemVer bump utility for CustGrav monorepo.
 *
 * Syncs root package.json, all workspace package.json files, package-lock.json,
 * fallback version literals, and CHANGELOG.md (preserving LF line endings).
 *
 * Usage:
 *   node packages/cli/build/bump-version.mjs [auto|patch|minor|major|X.Y.Z] [--check-unreleased] [--date YYYY-MM-DD]
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const WORKSPACE_DIRS = ['packages/kernel', 'packages/runtime', 'packages/hub', 'packages/cli'];

function runGit(args) {
  return execFileSync('git', ['-C', REPO_ROOT, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function tagExists(tagName) {
  try {
    runGit(['rev-parse', '--verify', '--quiet', `refs/tags/${tagName}`]);
    return true;
  } catch {
    return false;
  }
}

function latestVersionTag() {
  try {
    const out = runGit(['tag', '--list', 'v*', '--sort=-v:refname']);
    const tags = out
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((tag) => SEMVER_RE.test(tag.replace(/^v/, '')));
    return tags[0] || '';
  } catch {
    return '';
  }
}

function commitsSince(tagName) {
  const range = tagName ? `${tagName}..HEAD` : 'HEAD';
  try {
    const raw = runGit(['log', range, '--no-merges', '--pretty=format:%s%x1f%b%x1e']);
    return raw
      .split('\x1e')
      .map((chunk) => chunk.trim())
      .filter(Boolean)
      .map((chunk) => {
        const [subject = '', body = ''] = chunk.split('\x1f');
        return { subject: subject.trim(), body: body.trim() };
      })
      .filter(
        (entry) =>
          entry.subject.length > 0 &&
          !/^chore\(release\):\s*v\d+\.\d+\.\d+/i.test(entry.subject) &&
          !entry.subject.includes('[skip release]'),
      );
  } catch {
    return [];
  }
}

function computeNextVersion(currentVersion, mode, commits) {
  if (SEMVER_RE.test(mode)) return mode;
  const match = SEMVER_RE.exec(currentVersion);
  if (!match) throw new Error(`Invalid current version in package.json: "${currentVersion}"`);
  let [major, minor, patch] = match.slice(1).map(Number);
  let level = mode;
  if (level === 'auto') {
    const hasBreaking = commits.some(
      (c) => /^[a-z]+(?:\([^)]*\))?!:/.test(c.subject) || /\bBREAKING[ -]CHANGE:/m.test(c.body),
    );
    const hasFeat = commits.some((c) => /^feat(?:\([^)]*\))?:/i.test(c.subject));
    level = hasBreaking ? 'major' : hasFeat ? 'minor' : 'patch';
  }
  if (level === 'major') {
    major += 1;
    minor = 0;
    patch = 0;
  } else if (level === 'minor') {
    minor += 1;
    patch = 0;
  } else if (level === 'patch') {
    patch += 1;
  } else {
    throw new Error(`Unsupported bump mode "${mode}". Expected auto, patch, minor, major, or X.Y.Z.`);
  }
  return `${major}.${minor}.${patch}`;
}

function writeJsonLf(relPath, data) {
  const fullPath = path.join(REPO_ROOT, relPath);
  fs.writeFileSync(fullPath, `${JSON.stringify(data, null, 2)}\n`, 'utf8');
}

function replaceVersionLiteral(relPath, pattern, replacement) {
  const fullPath = path.join(REPO_ROOT, relPath);
  if (!fs.existsSync(fullPath)) return;
  const before = fs.readFileSync(fullPath, 'utf8').replace(/\r\n/g, '\n');
  const after = before.replace(pattern, replacement);
  if (after !== before) fs.writeFileSync(fullPath, after, 'utf8');
}

function updateChangelog(nextVersion, releaseDate, commits) {
  const changelogPath = path.join(REPO_ROOT, 'CHANGELOG.md');
  if (!fs.existsSync(changelogPath)) return;
  const text = fs.readFileSync(changelogPath, 'utf8').replace(/\r\n/g, '\n');
  const escaped = nextVersion.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  if (new RegExp(`^## \\[${escaped}\\][^\\n]*$`, 'm').test(text)) return;

  const bullets =
    commits.length > 0
      ? commits.slice(0, 25).map((c) => `- ${c.subject}`)
      : ['- Maintenance release synced from `main`.'];
  const section = `## [${nextVersion}] — ${releaseDate}\n\n### Changed\n${bullets.join('\n')}\n`;
  const marker = '## [Unreleased]\n';
  const updated = text.includes(marker)
    ? text.replace(marker, `${marker}\n${section}`)
    : `${section}\n${text}`;
  fs.writeFileSync(changelogPath, updated, 'utf8');
}

const argv = process.argv.slice(2);
let mode = 'auto';
let checkUnreleased = false;
let releaseDate = new Date().toISOString().slice(0, 10);

for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (arg === '--check-unreleased') {
    checkUnreleased = true;
  } else if (arg === '--date' && argv[i + 1]) {
    releaseDate = argv[++i];
  } else if (arg === '-h' || arg === '--help') {
    console.log(
      'Usage: node packages/cli/build/bump-version.mjs [auto|patch|minor|major|X.Y.Z] [--check-unreleased] [--date YYYY-MM-DD]',
    );
    process.exit(0);
  } else if (!arg.startsWith('-')) {
    mode = arg;
  } else {
    throw new Error(`Unknown option: ${arg}`);
  }
}

const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
const currentVersion = String(rootPkg.version || '').trim();
if (!SEMVER_RE.test(currentVersion)) {
  throw new Error(`package.json version must be X.Y.Z (got "${currentVersion}")`);
}

if (checkUnreleased && !tagExists(`v${currentVersion}`)) {
  console.log(JSON.stringify({ version: currentVersion, tag: `v${currentVersion}`, bumped: false, previous: currentVersion }));
  process.exit(0);
}

const lastTag = latestVersionTag();
const commits = commitsSince(lastTag);
const nextVersion = computeNextVersion(currentVersion, mode, commits);

if (nextVersion === currentVersion) {
  console.log(JSON.stringify({ version: currentVersion, tag: `v${currentVersion}`, bumped: false, previous: currentVersion }));
  process.exit(0);
}

rootPkg.version = nextVersion;
writeJsonLf('package.json', rootPkg);

for (const dir of WORKSPACE_DIRS) {
  const rel = `${dir}/package.json`;
  const full = path.join(REPO_ROOT, rel);
  if (!fs.existsSync(full)) continue;
  const pkg = JSON.parse(fs.readFileSync(full, 'utf8'));
  pkg.version = nextVersion;
  writeJsonLf(rel, pkg);
}

const lockPath = path.join(REPO_ROOT, 'package-lock.json');
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
  lock.version = nextVersion;
  if (lock.packages && typeof lock.packages === 'object') {
    if (lock.packages['']) lock.packages[''].version = nextVersion;
    for (const dir of WORKSPACE_DIRS) {
      if (lock.packages[dir]) lock.packages[dir].version = nextVersion;
    }
  }
  writeJsonLf('package-lock.json', lock);
}

replaceVersionLiteral('packages/cli/commands/manifest.mjs', /return '\d+\.\d+\.\d+';/, `return '${nextVersion}';`);
replaceVersionLiteral(
  'packages/runtime/src/catalog/model-management.ts',
  /cachedBuildInfo = \{ version: '\d+\.\d+\.\d+', commit: '', branch: UPSTREAM_BRANCH \};/,
  `cachedBuildInfo = { version: '${nextVersion}', commit: '', branch: UPSTREAM_BRANCH };`,
);
replaceVersionLiteral('packages/cli/build/bundle-overlay.mjs', /let version = '\d+\.\d+\.\d+';/, `let version = '${nextVersion}';`);

updateChangelog(nextVersion, releaseDate, commits);

console.log(JSON.stringify({ version: nextVersion, tag: `v${nextVersion}`, bumped: true, previous: currentVersion }));
