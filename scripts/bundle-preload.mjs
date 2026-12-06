#!/usr/bin/env node
/**
 * Zero-dependency bundler for the sandboxed custom-model renderer preload.
 * Compiles src/preload/*.ts into a single dist/customPreload.js whose only
 * external require() is require('electron'), preserving patchPreload() and
 * standaloneService.ts sandbox invariants without creating dist/preload/*.js.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { planRuntimePatch } from './runtime-patch.mjs';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const PRELOAD_DIR = path.join(REPO_ROOT, 'src', 'preload');
const OUTPUT_FILE = path.join(REPO_ROOT, 'dist', 'customPreload.js');

export const PRELOAD_MODULES = [
  'types',
  'themeAndDom',
  'googleFleetPanel',
  'modelManagerPanel',
  'pickerObserver',
  'index',
];

const ALLOWED_LOCAL_IDS = new Set(PRELOAD_MODULES.map((name) => `./${name}`));

function rewritePreloadRequires(fileName) {
  return (context) => {
    const visit = (node) => {
      if (ts.isCallExpression(node)) {
        if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
          throw new Error(`Disallowed dynamic import() in preload module ${fileName}`);
        }
        if (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'exposeInMainWorld') {
          throw new Error(`Disallowed exposeInMainWorld() in preload module ${fileName}`);
        }
        if (ts.isIdentifier(node.expression) && node.expression.text === 'require') {
          if (node.arguments.length !== 1 || !ts.isStringLiteral(node.arguments[0])) {
            throw new Error(`Disallowed dynamic require() in preload module ${fileName}`);
          }
          const specifier = node.arguments[0].text;
          if (specifier === 'electron') {
            return ts.factory.createIdentifier('__electron');
          }
          if (ALLOWED_LOCAL_IDS.has(specifier)) {
            return ts.factory.createCallExpression(ts.factory.createIdentifier('__load'), undefined, [
              ts.factory.createStringLiteral(specifier),
            ]);
          }
          throw new Error(`Disallowed require("${specifier}") in preload module ${fileName}`);
        }
      }
      return ts.visitEachChild(node, visit, context);
    };
    return (sourceFile) => ts.visitNode(sourceFile, visit);
  };
}

function validateSandboxAst(source) {
  const tree = ts.createSourceFile('customPreload.js', source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const walk = (node) => {
    if (ts.isCallExpression(node)) {
      if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === 'require' &&
        (node.arguments.length !== 1 || !ts.isStringLiteral(node.arguments[0]) || node.arguments[0].text !== 'electron')
      ) {
        throw new Error('Bundled customPreload.js failed AST guard: non-electron require() detected.');
      }
      if (
        (ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'exposeInMainWorld') ||
        node.expression.kind === ts.SyntaxKind.ImportKeyword
      ) {
        throw new Error('Bundled customPreload.js failed AST guard: forbidden exposeInMainWorld or import() detected.');
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(tree);
}

export function buildPreloadSource() {
  const sections = [];
  for (const name of PRELOAD_MODULES) {
    const filename = path.join(PRELOAD_DIR, `${name}.ts`);
    const source = fs.readFileSync(filename, 'utf8');
    const transpiled = ts.transpileModule(source, {
      fileName: filename,
      reportDiagnostics: true,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
      transformers: {
        after: [rewritePreloadRequires(`src/preload/${name}.ts`)],
      },
    });
    if (transpiled.diagnostics?.length) {
      const formatted = transpiled.diagnostics
        .map((diag) => ts.flattenDiagnosticMessageText(diag.messageText, '\n'))
        .join('\n');
      throw new Error(`Failed to compile src/preload/${name}.ts:\n${formatted}`);
    }
    const body = transpiled.outputText.replace(/^"use strict";\r?\n?/, '').trimEnd();
    sections.push(`  './${name}': function (exports, module) {\n${body}\n  },`);
  }

  const bundle = [
    '/** Sandboxed custom-model UI bundle generated from src/preload/*.ts. Requires Electron only. */',
    "'use strict';",
    "const __electron = require('electron');",
    'const __modules = {',
    ...sections,
    '};',
    'const __cache = Object.create(null);',
    'function __load(id) {',
    '  if (Object.prototype.hasOwnProperty.call(__cache, id)) return __cache[id].exports;',
    '  const factory = __modules[id];',
    "  if (!factory) throw new Error('Unknown preload module: ' + id);",
    '  const mod = { exports: {} };',
    '  __cache[id] = mod;',
    '  factory(mod.exports, mod);',
    '  return mod.exports;',
    '}',
    "__load('./index');",
    '',
  ].join('\n');

  validateSandboxAst(bundle);
  return bundle;
}

export function emitPreloadBundle() {
  const bundle = buildPreloadSource();
  fs.mkdirSync(path.dirname(OUTPUT_FILE), { recursive: true });
  fs.writeFileSync(OUTPUT_FILE, bundle, 'utf8');

  const orphanDir = path.join(REPO_ROOT, 'dist', 'preload');
  if (fs.existsSync(orphanDir)) {
    throw new Error(`Orphaned directory detected at ${orphanDir}; tsconfig.json must exclude src/preload/**.`);
  }

  // Self-verify emitted bytes against scripts/runtime-patch.mjs patchPreload AST guard.
  const contextUsagePath = path.join(REPO_ROOT, 'dist', 'contextUsagePreload.js');
  const contextUsage = fs.existsSync(contextUsagePath) ? fs.readFileSync(contextUsagePath) : Buffer.from('');
  const vendorFixtures = {
    'dist/main.js': Buffer.from(
      "const electron_1 = require('electron');\nelectron_1.app.whenReady().then(async () => {});\n",
    ),
    'dist/languageServer.js': Buffer.from(
      "function startLanguageServer(port, csrf, options = {}) { const { headless, wsl } = options; return new Promise((resolve) => { const args = ['--https_server_port', String(port), '--api_server_url', 'https://generativelanguage.googleapis.com', '--cloud_code_endpoint', 'https://daily-cloudcode-pa.googleapis.com']; resolve({ port, args }); }); }\n",
    ),
    'dist/preload.js': Buffer.from(
      "const electron_1 = require('electron');\nelectron_1.contextBridge.exposeInMainWorld('wsl', {});\n",
    ),
  };
  const buildFixtures = {
    'customPreload.js': Buffer.from(bundle, 'utf8'),
    'contextUsagePreload.js': contextUsage,
  };
  planRuntimePatch(
    (name) => vendorFixtures[name],
    (name) => buildFixtures[name],
    'antigravity',
  );
  return OUTPUT_FILE;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  emitPreloadBundle();
}
