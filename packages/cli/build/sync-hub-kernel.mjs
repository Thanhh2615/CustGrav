#!/usr/bin/env node
/**
 * Vendor compiled @custgrav/kernel ESM files into packages/hub/dist/kernel/
 * and rewrite bare `@custgrav/kernel[/subpath]` ESM imports/exports to relative
 * `.js` paths so the published `custgrav` npm package is 100% self-contained.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));

function assertContained(baseDir, candidatePath, label) {
  const resolvedBase = path.resolve(baseDir);
  const resolvedCandidate = path.resolve(candidatePath);
  if (resolvedCandidate !== resolvedBase && !resolvedCandidate.startsWith(`${resolvedBase}${path.sep}`)) {
    throw new Error(`Path traversal detected for ${label}: ${candidatePath}`);
  }
  return resolvedCandidate;
}

function walkFilesNoSymlinks(dir, predicate, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  const rootStat = fs.lstatSync(dir);
  if (rootStat.isSymbolicLink()) {
    throw new Error(`Refusing to traverse symlink directory: ${dir}`);
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      throw new Error(`Refusing to include or rewrite symlink: ${full}`);
    }
    if (stat.isDirectory()) {
      walkFilesNoSymlinks(full, predicate, acc);
    } else if (stat.isFile() && predicate(entry.name, full)) {
      acc.push(full);
    }
  }
  return acc;
}

function toPosixRelative(fromFile, targetFile) {
  let rel = path.relative(path.dirname(fromFile), targetFile).split(path.sep).join('/');
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return rel;
}

function loadKernelExportMap(kernelPkgPath) {
  const map = new Map();
  if (!fs.existsSync(kernelPkgPath)) return map;
  const pkg = JSON.parse(fs.readFileSync(kernelPkgPath, 'utf8'));
  const exportsField = pkg?.exports;
  if (!exportsField || typeof exportsField !== 'object') return map;
  for (const [key, entry] of Object.entries(exportsField)) {
    const importTarget = typeof entry === 'string' ? entry : entry?.import;
    if (typeof importTarget !== 'string') continue;
    const normalizedTarget = importTarget.replace(/^\.\/dist\/esm\//, '').replace(/^\.\//, '');
    const subpath = key === '.' ? '' : key.replace(/^\.\//, '');
    map.set(subpath, normalizedTarget);
  }
  return map;
}

function resolveKernelTarget(subpath, exportMap, targetKernelDir, sourceFile) {
  const raw = typeof subpath === 'string' ? subpath.trim() : '';
  if (raw.includes('..') || raw.includes('\\') || raw.startsWith('/')) {
    throw new Error(`Invalid @custgrav/kernel subpath "${raw}" in ${sourceFile}`);
  }
  const stripped = raw.replace(/\.js$/, '');
  const mapped = exportMap.get(raw) ?? exportMap.get(stripped);
  const targetRel = mapped ?? (stripped ? (stripped === 'codecs' ? 'codecs/index.js' : `${stripped}.js`) : 'index.js');
  const targetAbs = assertContained(targetKernelDir, path.join(targetKernelDir, targetRel), `@custgrav/kernel/${raw}`);
  if (!fs.existsSync(targetAbs) || fs.lstatSync(targetAbs).isSymbolicLink()) {
    throw new Error(`Unresolved @custgrav/kernel subpath "${raw}" in ${sourceFile} -> ${targetAbs}`);
  }
  return targetAbs;
}

const STATIC_FROM_RE = /(\bfrom\s*)(['"])@custgrav\/kernel(?:\/([^'"\r\n]+))?\2/g;
const SIDE_EFFECT_IMPORT_RE = /(\bimport\s*)(['"])@custgrav\/kernel(?:\/([^'"\r\n]+))?\2/g;
const DYNAMIC_IMPORT_RE = /(\bimport\s*\(\s*)(['"])@custgrav\/kernel(?:\/([^'"\r\n]+))?\2(\s*\))/g;
const REMAINING_BARE_SPECIFIER_RE =
  /(?:\bfrom\s*|\bimport\s*(?:\(\s*)?|\brequire\s*\(\s*)(['"])@custgrav\/kernel(?:\/[^'"\r\n]+)?\1/;

export function syncHubKernelIntoDist(options = {}) {
  const kernelPkgPath = path.resolve(options.kernelPkgPath ?? path.join(REPO_ROOT, 'packages', 'kernel', 'package.json'));
  const kernelEsmDir = path.resolve(options.kernelEsmDir ?? path.join(REPO_ROOT, 'packages', 'kernel', 'dist', 'esm'));
  const hubDistDir = path.resolve(options.hubDistDir ?? path.join(REPO_ROOT, 'packages', 'hub', 'dist'));
  const targetKernelDir = assertContained(hubDistDir, path.join(hubDistDir, 'kernel'), 'hub kernel dir');

  if (!fs.existsSync(path.join(kernelEsmDir, 'index.js'))) {
    throw new Error(`Missing compiled @custgrav/kernel ESM output at ${kernelEsmDir}. Run kernel build first.`);
  }
  if (!fs.existsSync(hubDistDir)) {
    throw new Error(`Missing compiled @custgrav/hub output at ${hubDistDir}. Run hub tsc first.`);
  }

  const exportMap = loadKernelExportMap(kernelPkgPath);

  if (fs.existsSync(targetKernelDir)) {
    if (fs.lstatSync(targetKernelDir).isSymbolicLink()) {
      throw new Error(`Refusing to remove symlink target: ${targetKernelDir}`);
    }
    fs.rmSync(targetKernelDir, { recursive: true, force: true });
  }

  const kernelJsFiles = walkFilesNoSymlinks(kernelEsmDir, (name) => name.endsWith('.js')).sort();
  const copiedRelPaths = [];
  for (const srcFile of kernelJsFiles) {
    const rel = path.relative(kernelEsmDir, srcFile);
    const dstFile = assertContained(targetKernelDir, path.join(targetKernelDir, rel), rel);
    fs.mkdirSync(path.dirname(dstFile), { recursive: true });
    const content = fs.readFileSync(srcFile, 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(dstFile, content, 'utf8');
    copiedRelPaths.push(`kernel/${rel.split(path.sep).join('/')}`);
  }

  const hubJsFiles = walkFilesNoSymlinks(hubDistDir, (name, full) => {
    if (!name.endsWith('.js')) return false;
    const rel = path.relative(hubDistDir, full).split(path.sep).join('/');
    return !rel.startsWith('kernel/');
  }).sort();

  for (const file of hubJsFiles) {
    const original = fs.readFileSync(file, 'utf8');
    let next = original.replace(/\r\n/g, '\n');

    if (next.includes('@custgrav/kernel')) {
      next = next.replace(STATIC_FROM_RE, (_m, prefix, quote, subpath) => {
        const targetAbs = resolveKernelTarget(subpath, exportMap, targetKernelDir, file);
        return `${prefix}${quote}${toPosixRelative(file, targetAbs)}${quote}`;
      });
      next = next.replace(SIDE_EFFECT_IMPORT_RE, (_m, prefix, quote, subpath) => {
        const targetAbs = resolveKernelTarget(subpath, exportMap, targetKernelDir, file);
        return `${prefix}${quote}${toPosixRelative(file, targetAbs)}${quote}`;
      });
      next = next.replace(DYNAMIC_IMPORT_RE, (_m, prefix, quote, subpath, suffix) => {
        const targetAbs = resolveKernelTarget(subpath, exportMap, targetKernelDir, file);
        return `${prefix}${quote}${toPosixRelative(file, targetAbs)}${quote}${suffix}`;
      });
    }

    const leftover = next.match(REMAINING_BARE_SPECIFIER_RE);
    if (leftover) {
      throw new Error(`Unrewritten bare @custgrav/kernel specifier (${leftover[0]}) remaining in ${file}`);
    }

    if (next !== original) {
      fs.writeFileSync(file, next, 'utf8');
    }
  }

  // Final sweep across all hub dist JS files (including vendored kernel) for zero bare specifiers.
  for (const file of walkFilesNoSymlinks(hubDistDir, (name) => name.endsWith('.js')).sort()) {
    const content = fs.readFileSync(file, 'utf8');
    const leftover = content.match(REMAINING_BARE_SPECIFIER_RE);
    if (leftover) {
      throw new Error(`Unrewritten bare @custgrav/kernel specifier (${leftover[0]}) detected in ${file}`);
    }
  }

  return copiedRelPaths.sort();
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  syncHubKernelIntoDist();
}
