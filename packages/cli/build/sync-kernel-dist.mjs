#!/usr/bin/env node
/**
 * Vendor compiled @custgrav/kernel CJS files into the runtime dist directory
 * and rewrite `require("@custgrav/kernel[/sub]")` specifiers to relative paths
 * so additive injection into an Electron app.asar stays 100% self-contained.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('../../..', import.meta.url)));

function walkFiles(dir, predicate, acc = []) {
  if (!fs.existsSync(dir)) return acc;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, predicate, acc);
    else if (predicate(entry.name, full)) acc.push(full);
  }
  return acc;
}

function toPosixRelative(fromFile, targetFile) {
  let rel = path.relative(path.dirname(fromFile), targetFile).split(path.sep).join('/');
  if (!rel.startsWith('.')) rel = `./${rel}`;
  return rel;
}

const KERNEL_REQUIRE_RE = /require\((['"])@custgrav\/kernel(?:\/([a-z0-9/_-]+))?\1\)/g;

export function syncKernelIntoDist(options = {}) {
  const kernelCjsDir = path.resolve(options.kernelCjsDir ?? path.join(REPO_ROOT, 'packages', 'kernel', 'dist', 'cjs'));
  const runtimeDistDir = path.resolve(options.runtimeDistDir ?? path.join(REPO_ROOT, 'packages', 'runtime', 'dist'));
  const targetKernelDir = path.join(runtimeDistDir, 'kernel');

  if (!fs.existsSync(path.join(kernelCjsDir, 'index.js'))) {
    throw new Error(`Missing compiled @custgrav/kernel CJS output at ${kernelCjsDir}. Run kernel build first.`);
  }

  fs.rmSync(targetKernelDir, { recursive: true, force: true });
  const jsFiles = walkFiles(kernelCjsDir, (name) => name.endsWith('.js'));
  const copiedRelPaths = [];
  for (const srcFile of jsFiles) {
    const rel = path.relative(kernelCjsDir, srcFile);
    const dstFile = path.join(targetKernelDir, rel);
    fs.mkdirSync(path.dirname(dstFile), { recursive: true });
    const content = fs.readFileSync(srcFile, 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(dstFile, content, 'utf8');
    copiedRelPaths.push(`kernel/${rel.split(path.sep).join('/')}`);
  }

  const distJsFiles = walkFiles(runtimeDistDir, (name, full) => {
    if (!name.endsWith('.js')) return false;
    const rel = path.relative(runtimeDistDir, full).split(path.sep).join('/');
    return !rel.startsWith('kernel/');
  });

  for (const file of distJsFiles) {
    const original = fs.readFileSync(file, 'utf8');
    if (!original.includes('@custgrav/kernel')) continue;
    const rewritten = original.replace(KERNEL_REQUIRE_RE, (_match, quote, subpath) => {
      const targetRel = subpath
        ? subpath === 'codecs'
          ? 'codecs/index.js'
          : `${subpath.replace(/\.js$/, '')}.js`
        : 'index.js';
      const targetAbs = path.join(targetKernelDir, targetRel);
      if (!fs.existsSync(targetAbs)) {
        throw new Error(`Unresolved @custgrav/kernel subpath "${subpath ?? ''}" in ${file}`);
      }
      return `require(${quote}${toPosixRelative(file, targetAbs)}${quote})`;
    });
    if (rewritten !== original) {
      fs.writeFileSync(file, rewritten.replace(/\r\n/g, '\n'), 'utf8');
    }
  }

  return copiedRelPaths.sort();
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncKernelIntoDist();
}
