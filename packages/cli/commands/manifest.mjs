/** Zero-dependency build manifest verification helpers shared by host, up, and doctor commands. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const HASH = /^[a-f0-9]{64}$/;
export const DEFAULT_DIST_DIR = path.join(PROJECT, 'packages', 'runtime', 'dist');
export const DIST_MANIFEST_FILENAME = 'manifest.json';

export function readPackageVersion() {
  for (const candidate of [
    path.join(PROJECT, 'packages', 'cli', 'package.json'),
    path.join(PROJECT, 'package.json'),
  ]) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      if (typeof parsed?.version === 'string' && parsed.version.trim()) return parsed.version.trim();
    } catch {
      // Installed npm packages may omit the workspace package.json under packages/cli/.
    }
  }
  return '2.0.1';
}

function fail(code, message) {
  const error = new Error(`${code}: ${message}`);
  error.code = code;
  throw error;
}

function exists(target) {
  try {
    fs.lstatSync(target);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function hashFile(filename) {
  const hash = createHash('sha256');
  const fd = fs.openSync(filename, 'r');
  const buffer = Buffer.alloc(1024 * 1024);
  try {
    let count;
    while ((count = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) hash.update(buffer.subarray(0, count));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

export function walk(root, relative = '') {
  const result = [];
  for (const name of fs.readdirSync(path.join(root, relative)).sort()) {
    const item = relative ? `${relative}/${name}` : name;
    const stat = fs.lstatSync(path.join(root, item));
    result.push({ name: item, stat });
    if (stat.isDirectory()) result.push(...walk(root, item));
  }
  return result;
}

function isSafeManifestRelPath(entryPath) {
  if (typeof entryPath !== 'string' || !entryPath.endsWith('.js')) return false;
  if (entryPath.startsWith('/') || entryPath.includes('\\') || entryPath.includes('\0')) return false;
  const segments = entryPath.split('/');
  if (segments.some((seg) => !seg || seg === '.' || seg === '..')) return false;
  return path.posix.normalize(entryPath) === entryPath;
}

export function readBuildManifest(dist = DEFAULT_DIST_DIR) {
  const manifestPath = path.join(dist, DIST_MANIFEST_FILENAME);
  if (!exists(manifestPath)) {
    fail('BUILD_MISSING', `Missing build manifest ${manifestPath}. Run npm ci and npm run build first.`);
  }
  const manifestStat = fs.lstatSync(manifestPath);
  if (manifestStat.isSymbolicLink()) {
    fail('UNSAFE_BUILD', `Build manifest must not be a symlink: ${manifestPath}`);
  }
  if (!manifestStat.isFile()) {
    fail('BUILD_INVALID', `Build manifest must be a regular file: ${manifestPath}`);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch (err) {
    fail('BUILD_INVALID', `Invalid JSON in build manifest ${manifestPath}: ${err.message}`);
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    parsed.version !== 1 ||
    !Array.isArray(parsed.files) ||
    parsed.files.length === 0
  ) {
    fail('BUILD_INVALID', `Build manifest ${manifestPath} must declare version 1 and a non-empty files array.`);
  }
  const seen = new Set();
  const entries = [];
  for (const item of parsed.files) {
    if (
      !item ||
      typeof item !== 'object' ||
      !isSafeManifestRelPath(item.path) ||
      typeof item.sha256 !== 'string' ||
      !HASH.test(item.sha256)
    ) {
      fail('BUILD_INVALID', `Invalid build manifest entry in ${manifestPath}: ${JSON.stringify(item?.path ?? item)}`);
    }
    if (seen.has(item.path)) {
      fail('BUILD_INVALID', `Duplicate build manifest entry: ${item.path}`);
    }
    seen.add(item.path);
    entries.push({ path: item.path, sha256: item.sha256 });
  }
  return entries;
}

export function verifyBuildManifest(dist = DEFAULT_DIST_DIR) {
  const entries = readBuildManifest(dist);
  if (walk(dist).some(({ stat }) => stat.isSymbolicLink())) {
    fail('UNSAFE_BUILD', 'Compiled dist must not contain symlinks.');
  }
  const files = [];
  for (const entry of entries) {
    const filename = path.join(dist, entry.path);
    if (!exists(filename) || !fs.statSync(filename).isFile() || fs.statSync(filename).size === 0) {
      fail('BUILD_MISSING', `Missing compiled patch ${filename}. Run npm ci and npm run build first.`);
    }
    const actual = createHash('sha256').update(fs.readFileSync(filename)).digest('hex');
    if (actual !== entry.sha256) {
      fail('BUILD_INVALID', `Build manifest checksum mismatch for ${entry.path}. Run npm run build.`);
    }
    files.push(entry.path);
  }
  return files;
}

export function writeDistManifest(dist) {
  const rootDir = path.resolve(dist);
  const files = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const stat = fs.lstatSync(full);
      if (stat.isSymbolicLink()) fail('UNSAFE_BUILD', `Compiled dist must not contain symlinks: ${full}`);
      if (stat.isDirectory()) {
        visit(full);
      } else if (stat.isFile() && entry.name.endsWith('.js')) {
        const rel = path.relative(rootDir, full).split(path.sep).join('/');
        files.push({ path: rel, sha256: hashFile(full) });
      }
    }
  };
  visit(rootDir);
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const manifestPath = path.join(rootDir, DIST_MANIFEST_FILENAME);
  fs.writeFileSync(manifestPath, `${JSON.stringify({ version: 1, files }, null, 2)}\n`, 'utf8');
  return manifestPath;
}

export function loadRequiredBuildFiles(dist = DEFAULT_DIST_DIR) {
  return readBuildManifest(dist).map((entry) => entry.path);
}
