#!/usr/bin/env node
/**
 * Zero-dependency bundler for the sandboxed custom-model renderer preload.
 * Type-checks and compiles src/preload/*.ts via ts.createProgram against
 * tsconfig.preload.json into a single deterministic LF dist/customPreload.js
 * whose only external require() is require('electron'), preserving patchPreload()
 * and standaloneService.ts sandbox invariants without creating dist/preload/*.js.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { planRuntimePatch, validatePreloadSandboxAst } from './runtime-patch.mjs';

const REPO_ROOT = path.resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_PRELOAD_DIR = path.join(REPO_ROOT, 'src', 'preload');
const DEFAULT_OUTPUT_FILE = path.join(REPO_ROOT, 'dist', 'customPreload.js');
const DEFAULT_ORPHAN_DIR = path.join(REPO_ROOT, 'dist', 'preload');
const DEFAULT_TSCONFIG_PATH = path.join(REPO_ROOT, 'tsconfig.preload.json');

export const PRELOAD_MODULES = [
  'types',
  'themeAndDom',
  'googleFleetPanel',
  'modelManagerPanel',
  'pickerObserver',
  'index',
];

const ALLOWED_LOCAL_IDS = new Set(PRELOAD_MODULES.map((name) => `./${name}`));

function normalizePathKey(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function normalizeLf(text) {
  return text.replace(/\r\n/g, '\n');
}

function staticLiteralText(node) {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return undefined;
}

function isTypeOrPropertyName(node) {
  const parent = node.parent;
  if (!parent) return false;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return true;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return true;
  if (ts.isPropertySignature(parent) && parent.name === node) return true;
  if (ts.isMethodSignature(parent) && parent.name === node) return true;
  if (ts.isMethodDeclaration(parent) && parent.name === node) return true;
  if (ts.isGetAccessorDeclaration(parent) && parent.name === node) return true;
  if (ts.isSetAccessorDeclaration(parent) && parent.name === node) return true;
  if (ts.isLabeledStatement(parent) && parent.label === node) return true;
  if ((ts.isBreakStatement(parent) || ts.isContinueStatement(parent)) && parent.label === node) return true;
  return false;
}

/**
 * Inspect the pre-transpile TypeScript AST so dynamic import(), computed
 * exposeInMainWorld, aliased/parenthesized/shadowed require, and unapproved
 * module imports are rejected before CommonJS lowering can obscure them.
 */
function validatePreloadTsAst(fileName, sourceFile) {
  const fail = (detail) => {
    throw new Error(`Disallowed preload construct in ${fileName}: ${detail}`);
  };
  const checkSpecifier = (specNode) => {
    if (!specNode || !ts.isStringLiteral(specNode)) {
      fail('non-literal module specifier');
    }
    const spec = specNode.text;
    if (spec !== 'electron' && !ALLOWED_LOCAL_IDS.has(spec)) {
      fail(`unapproved module specifier "${spec}"`);
    }
  };
  const walk = (node) => {
    if (ts.isImportDeclaration(node)) {
      checkSpecifier(node.moduleSpecifier);
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      checkSpecifier(node.moduleSpecifier);
    }
    if (ts.isExternalModuleReference(node)) {
      fail('export/import = require(...) is forbidden');
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      fail('dynamic import() is forbidden');
    }
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'exposeInMainWorld') {
      fail('exposeInMainWorld is forbidden');
    }
    if (ts.isElementAccessExpression(node)) {
      const prop = staticLiteralText(node.argumentExpression);
      if (prop === 'exposeInMainWorld') fail('computed exposeInMainWorld access is forbidden');
      if (prop === 'require') fail('computed require access is forbidden');
    }
    if (ts.isBindingElement(node)) {
      const boundProp = node.propertyName
        ? ts.isIdentifier(node.propertyName)
          ? node.propertyName.text
          : staticLiteralText(node.propertyName)
        : ts.isIdentifier(node.name)
          ? node.name.text
          : undefined;
      if (boundProp === 'exposeInMainWorld') fail('destructured exposeInMainWorld is forbidden');
      if (boundProp === 'require') fail('destructured require is forbidden');
    }
    if (ts.isIdentifier(node) && !isTypeOrPropertyName(node)) {
      if (node.text === 'exposeInMainWorld') fail('exposeInMainWorld identifier is forbidden');
      if (node.text === 'require') fail('require identifier (direct, aliased, or shadowed) is forbidden in preload TS');
    }
    ts.forEachChild(node, walk);
  };
  walk(sourceFile);
}

function rewritePreloadRequires(fileName) {
  return (context) => {
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'require') {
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
      return ts.visitEachChild(node, visit, context);
    };
    return (sourceFile) => ts.visitNode(sourceFile, visit);
  };
}

function loadPreloadCompilerOptions(tsconfigPath) {
  const readResult = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (readResult.error) {
    throw new Error(
      `Failed to read ${tsconfigPath}: ${ts.flattenDiagnosticMessageText(readResult.error.messageText, '\n')}`,
    );
  }
  const parsed = ts.parseJsonConfigFileContent(readResult.config, ts.sys, path.dirname(tsconfigPath));
  if (parsed.errors.length > 0) {
    const formatted = parsed.errors.map((diag) => ts.flattenDiagnosticMessageText(diag.messageText, '\n')).join('\n');
    throw new Error(`Invalid ${tsconfigPath}:\n${formatted}`);
  }
  return {
    ...parsed.options,
    noEmit: false,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
    esModuleInterop: true,
    newLine: ts.NewLineKind.LineFeed,
    sourceMap: false,
    declaration: false,
    declarationMap: false,
  };
}

export function buildPreloadSource(options = {}) {
  const preloadDir = options.preloadDir ? path.resolve(options.preloadDir) : DEFAULT_PRELOAD_DIR;
  const tsconfigPath = options.tsconfigPath ? path.resolve(options.tsconfigPath) : DEFAULT_TSCONFIG_PATH;
  const compilerOptions = loadPreloadCompilerOptions(tsconfigPath);
  if (options.preloadDir) {
    delete compilerOptions.rootDir;
  }

  const overrideMap = new Map();
  if (options.fileOverrides) {
    for (const [key, content] of Object.entries(options.fileOverrides)) {
      const targetPath = path.isAbsolute(key) ? key : path.join(preloadDir, key);
      overrideMap.set(normalizePathKey(targetPath), normalizeLf(String(content)));
    }
  }

  const baseHost = ts.createCompilerHost(compilerOptions, true);
  const preloadDirKey = normalizePathKey(preloadDir);
  const isInsidePreloadDir = (fileName) => {
    const key = normalizePathKey(fileName);
    return key === preloadDirKey || key.startsWith(`${preloadDirKey}${path.sep}`);
  };
  const host = {
    ...baseHost,
    fileExists(fileName) {
      if (overrideMap.has(normalizePathKey(fileName))) return true;
      return baseHost.fileExists(fileName);
    },
    readFile(fileName) {
      const key = normalizePathKey(fileName);
      if (overrideMap.has(key)) return overrideMap.get(key);
      const raw = baseHost.readFile(fileName);
      if (raw === undefined) return undefined;
      return isInsidePreloadDir(fileName) ? normalizeLf(raw) : raw;
    },
    getSourceFile(fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile) {
      const key = normalizePathKey(fileName);
      if (overrideMap.has(key)) {
        return ts.createSourceFile(fileName, overrideMap.get(key), languageVersionOrOptions, true);
      }
      if (isInsidePreloadDir(fileName)) {
        const content = host.readFile(fileName);
        if (content !== undefined) {
          return ts.createSourceFile(fileName, content, languageVersionOrOptions, true);
        }
      }
      return baseHost.getSourceFile(fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile);
    },
  };

  const moduleFiles = PRELOAD_MODULES.map((name) => ({
    name,
    relName: `src/preload/${name}.ts`,
    filePath: path.join(preloadDir, `${name}.ts`),
  }));
  const rootNames = [...moduleFiles.map((entry) => entry.filePath), path.join(REPO_ROOT, 'src', 'types.d.ts')];
  const program = ts.createProgram({ rootNames, options: compilerOptions, host });

  for (const entry of moduleFiles) {
    const sf = program.getSourceFile(entry.filePath);
    if (!sf) {
      throw new Error(`Missing preload module source file: ${entry.filePath}`);
    }
    validatePreloadTsAst(entry.relName, sf);
  }

  const diagnostics = ts.getPreEmitDiagnostics(program);
  if (diagnostics.length > 0) {
    const formatted = ts.formatDiagnostics(diagnostics, {
      getCanonicalFileName: (fileName) => fileName,
      getCurrentDirectory: () => REPO_ROOT,
      getNewLine: () => '\n',
    });
    throw new Error(`TypeScript diagnostics in preload bundle:\n${formatted}`);
  }

  const sections = [];
  for (const entry of moduleFiles) {
    const sf = program.getSourceFile(entry.filePath);
    let emitted = '';
    const emitResult = program.emit(
      sf,
      (_fileName, text) => {
        emitted = normalizeLf(text);
      },
      undefined,
      false,
      {
        after: [rewritePreloadRequires(entry.relName)],
      },
    );
    if (emitResult.diagnostics.length > 0) {
      const formatted = emitResult.diagnostics
        .map((diag) => ts.flattenDiagnosticMessageText(diag.messageText, '\n'))
        .join('\n');
      throw new Error(`Failed to emit ${entry.relName}:\n${formatted}`);
    }
    const body = emitted.replace(/^"use strict";\n?/, '').trimEnd();
    sections.push(`  './${entry.name}': function (exports, module) {\n${body}\n  },`);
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
    '  try {',
    '    factory(mod.exports, mod);',
    '  } catch (err) {',
    '    delete __cache[id];',
    '    throw err;',
    '  }',
    '  return mod.exports;',
    '}',
    "__load('./index');",
    '',
  ].join('\n');

  const parsedBundle = ts.createSourceFile('customPreload.js', bundle, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  validatePreloadSandboxAst('customPreload.js', parsedBundle, (name, reason) => {
    throw new Error(`Bundled ${name} failed AST guard: ${reason}`);
  });
  return bundle;
}

function verifyWithRuntimePatch(bundle) {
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
}

export function emitPreloadBundle(options = {}) {
  const outputFile = options.outputFile ? path.resolve(options.outputFile) : DEFAULT_OUTPUT_FILE;
  const orphanDir = options.orphanDir ? path.resolve(options.orphanDir) : DEFAULT_ORPHAN_DIR;

  if (fs.existsSync(orphanDir)) {
    throw new Error(
      `Orphaned directory detected at ${orphanDir}; remove this leftover directory from earlier builds and ensure tsconfig.json excludes src/preload/**.`,
    );
  }

  const bundle = buildPreloadSource(options);
  verifyWithRuntimePatch(bundle);

  fs.mkdirSync(path.dirname(outputFile), { recursive: true });
  const tempFile = `${outputFile}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tempFile, bundle, 'utf8');
    fs.renameSync(tempFile, outputFile);
  } catch (err) {
    try {
      if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
    } catch {
      /* ignore cleanup error */
    }
    throw err;
  }
  return outputFile;
}

export function watchPreloadBundle(options = {}) {
  const preloadDir = options.preloadDir ? path.resolve(options.preloadDir) : DEFAULT_PRELOAD_DIR;
  const debounceMs = typeof options.debounceMs === 'number' ? options.debounceMs : 120;
  const onBuild = typeof options.onBuild === 'function' ? options.onBuild : null;
  const onError = typeof options.onError === 'function' ? options.onError : null;

  const rebuild = () => {
    try {
      const out = emitPreloadBundle(options);
      onBuild?.(out);
    } catch (error) {
      if (onError) onError(error);
      else console.error('[bundle-preload] Rebuild failed:', error instanceof Error ? error.message : String(error));
    }
  };

  rebuild();

  let timer = null;
  let closed = false;
  const scheduleRebuild = () => {
    if (closed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!closed) rebuild();
    }, debounceMs);
  };

  const watcher = fs.watch(preloadDir, (_eventType, filename) => {
    if (filename && !String(filename).endsWith('.ts')) return;
    scheduleRebuild();
  });

  return {
    close() {
      closed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      watcher.close();
    },
  };
}

function runWatchDev() {
  const preloadWatcher = watchPreloadBundle({
    onBuild: (out) => console.log(`[bundle-preload] Updated ${path.relative(REPO_ROOT, out)}`),
  });
  const tscBin = path.join(REPO_ROOT, 'node_modules', 'typescript', 'bin', 'tsc');
  const tscChild = spawn(process.execPath, [tscBin, '--watch', '--preserveWatchOutput'], {
    cwd: REPO_ROOT,
    stdio: 'inherit',
  });
  const shutdown = (code = 0) => {
    preloadWatcher.close();
    if (!tscChild.killed) tscChild.kill();
    process.exit(code);
  };
  process.once('SIGINT', () => shutdown(0));
  process.once('SIGTERM', () => shutdown(0));
  tscChild.once('exit', (code) => {
    preloadWatcher.close();
    process.exit(code ?? 0);
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  if (process.argv.includes('--watch-dev')) {
    runWatchDev();
  } else if (process.argv.includes('--watch')) {
    watchPreloadBundle({
      onBuild: (out) => console.log(`[bundle-preload] Updated ${path.relative(REPO_ROOT, out)}`),
    });
  } else {
    emitPreloadBundle();
  }
}
