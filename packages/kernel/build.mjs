#!/usr/bin/env node
/**
 * Zero-dependency dual ESM + CJS builder for @custgrav/kernel.
 * Emits deterministic LF output under dist/esm and dist/cjs.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PKG_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(PKG_DIR, '..', '..');
const TSC_BIN = path.join(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
const DIST_DIR = path.join(PKG_DIR, 'dist');

function runTsc(configName) {
  execFileSync(process.execPath, [TSC_BIN, '-p', path.join(PKG_DIR, configName)], {
    cwd: PKG_DIR,
    stdio: 'inherit',
  });
}

fs.rmSync(DIST_DIR, { recursive: true, force: true });
runTsc('tsconfig.esm.json');
runTsc('tsconfig.cjs.json');

fs.writeFileSync(path.join(DIST_DIR, 'esm', 'package.json'), '{\n  "type": "module"\n}\n', 'utf8');
fs.writeFileSync(path.join(DIST_DIR, 'cjs', 'package.json'), '{\n  "type": "commonjs"\n}\n', 'utf8');
