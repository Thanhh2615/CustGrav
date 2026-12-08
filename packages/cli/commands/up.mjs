#!/usr/bin/env node
/** Single-command build check, host auto-detect & apply, proxy restart, and diagnostics summary. */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { verifyBuildManifest, readPackageVersion, DIST_MANIFEST_FILENAME } from './manifest.mjs';
import { configureIde, launchIde, proxyEndpoint } from './ide.mjs';
import { zeroPatchCommand } from './zero-patch.mjs';
import { serviceCommand } from './proxy.mjs';
import { diagnose } from './doctor.mjs';

let hostModulePromise = null;
function loadHostModule() {
  if (!hostModulePromise) hostModulePromise = import('./host.mjs');
  return hostModulePromise;
}

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DEFAULT_DIST = path.join(ROOT, 'packages', 'runtime', 'dist');
const VALID_MODES = ['auto', 'ide', 'desktop', 'zero-patch'];
const BUILD_WATCH_DIRS = [
  path.join('packages', 'kernel', 'src'),
  path.join('packages', 'runtime', 'src'),
  path.join('packages', 'cli', 'build'),
];
const BUILD_WATCH_EXTS = new Set(['.ts', '.tsx', '.mts', '.cts', '.mjs', '.js', '.json']);
const MAX_WALK_DEPTH = 16;
const MAX_WALK_ENTRIES = 10_000;
const PROBE_MISS_IDE_CODES = new Set(['IDE_NOT_FOUND', 'UNSUPPORTED_IDE']);
const PROBE_MISS_DESKTOP_CODES = new Set(['APP_NOT_FOUND', 'NOT_SUPPORTED']);

export const UP_HELP_TEXT = [
  'custgrav up — One-command build check, host apply, proxy reload, and health check',
  '',
  'Usage:',
  '  custgrav up [options]',
  '  custgrav apply [options]',
  '',
  'Options:',
  '  --mode <auto|ide|desktop|zero-patch>  Host mode (default: auto-detect)',
  '  --build                               Always rebuild workspace artifacts first',
  '  --no-build                            Fail instead of rebuilding when dist is missing/stale',
  '  --no-restart                          Keep an already-running proxy untouched',
  '  --no-doctor                           Skip final doctor check',
  '  --launch                              Launch Antigravity after applying',
  '  --open                                Open browser management UI when starting IDE proxy',
  '  --dry-run                             Inspect build and host state without writing changes',
  '  --json                                Print machine-readable JSON output',
  '  --resources <path>                    Explicit Antigravity resources directory',
  '  --settings <path>                     Explicit IDE settings.json path',
  '  --executable <path>                   Explicit Antigravity executable path (with --launch)',
  '  --data-dir <path>                     CustGrav data/state directory',
  '  --port <n>                            Local loopback proxy port (default: 50999)',
  '  --settings-only                       IDE mode: update settings.json without launcher injection',
  '  --allow-unverified-commit             IDE mode: allow unrecognized build commits',
  '  --patch-language-server               Desktop mode: apply language-server binary patch',
  '  --model-url                           Advertise gemini-api:// model URLs in IDE/zero-patch mode',
  '  --no-model-url                        Disable gemini-api:// model URLs (overrides zero-patch default)',
  '  --show-token                          Include raw management bearer token URL in JSON output',
  '  -h, --help                            Show this help message',
].join('\n');

const PREBUILT_PACKAGE_MESSAGE =
  'Cannot run source build inside an installed npm package. Reinstall or upgrade via "npm i -g custgrav@latest".';

export function isSourceCheckout(rootDir = ROOT) {
  const resolved = path.resolve(rootDir);
  const srcDir = path.join(resolved, 'packages', 'runtime', 'src');
  let srcStat;
  try {
    srcStat = fs.lstatSync(srcDir);
  } catch {
    return false;
  }
  if (srcStat.isSymbolicLink() || !srcStat.isDirectory()) return false;
  if (fs.existsSync(path.join(resolved, '.git'))) return true;
  if (resolved.split(path.sep).includes('node_modules')) return false;
  const hasBuildScripts = fs.existsSync(path.join(resolved, 'packages', 'cli', 'build'));
  const hasTypeScript = fs.existsSync(path.join(resolved, 'node_modules', 'typescript', 'package.json'));
  return hasBuildScripts && hasTypeScript;
}

function resolveDesktopExecutable(resources, requested, platform = process.platform) {
  if (requested) {
    const candidate = path.resolve(requested);
    try {
      const real = fs.realpathSync(candidate);
      if (fs.statSync(real).isFile()) return real;
    } catch {
      // Fall through to explicit error below.
    }
    fail('DESKTOP_EXECUTABLE_NOT_FOUND', `Antigravity Desktop executable not found: ${candidate}`);
  }
  if (!resources) return null;
  const root = path.dirname(path.resolve(resources));
  const candidates =
    platform === 'win32'
      ? [path.join(root, 'Antigravity.exe'), path.join(root, 'Google Antigravity.exe')]
      : platform === 'darwin'
        ? ['Antigravity', 'Google Antigravity', 'Electron'].map((name) => path.join(root, 'MacOS', name))
        : [path.join(root, 'antigravity'), path.join(root, 'Antigravity')];
  for (const candidate of candidates) {
    try {
      const real = fs.realpathSync(candidate);
      if (fs.statSync(real).isFile()) return real;
    } catch {
      // Skip missing or inaccessible candidates.
    }
  }
  return null;
}

async function defaultLaunchDesktop(executable) {
  await new Promise((resolve, reject) => {
    const child = spawn(executable, [], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      shell: false,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref?.();
      resolve();
    });
  });
}

function stripProxyToken(proxyObj) {
  if (!proxyObj || typeof proxyObj !== 'object' || !('managementUrl' in proxyObj)) return proxyObj;
  const { managementUrl: _omitted, ...rest } = proxyObj;
  return rest;
}

export function sanitizeUpReport(report, showToken = false) {
  if (showToken || !report || typeof report !== 'object') return report;
  const next = { ...report };
  if (next.proxy) next.proxy = stripProxyToken(next.proxy);
  if (next.apply && typeof next.apply === 'object' && next.apply.proxy) {
    next.apply = { ...next.apply, proxy: stripProxyToken(next.apply.proxy) };
  }
  if (next.launched && typeof next.launched === 'object' && next.launched.proxy) {
    next.launched = { ...next.launched, proxy: stripProxyToken(next.launched.proxy) };
  }
  return next;
}

function fail(code, message) {
  throw Object.assign(new Error(`${code}: ${message}`), { code });
}

function newestSourceMtime(dir, state = { entries: 0, newest: 0 }, depth = 0) {
  if (depth > MAX_WALK_DEPTH) {
    fail('UNSAFE_BUILD', `Source directory depth exceeded safety limit (${MAX_WALK_DEPTH}): ${dir}`);
  }
  let dirStat;
  try {
    dirStat = fs.lstatSync(dir);
  } catch (error) {
    if (error?.code === 'ENOENT') return state.newest;
    throw error;
  }
  if (dirStat.isSymbolicLink()) {
    fail('UNSAFE_BUILD', `Refusing symlinked source directory: ${dir}`);
  }
  if (!dirStat.isDirectory()) return state.newest;
  for (const name of fs.readdirSync(dir)) {
    if (++state.entries > MAX_WALK_ENTRIES) {
      fail('UNSAFE_BUILD', `Source tree entry count exceeded safety limit (${MAX_WALK_ENTRIES}).`);
    }
    const full = path.join(dir, name);
    const stat = fs.lstatSync(full);
    if (stat.isSymbolicLink()) {
      fail('UNSAFE_BUILD', `Refusing symlinked source path: ${full}`);
    }
    if (stat.isDirectory()) {
      newestSourceMtime(full, state, depth + 1);
    } else if (stat.isFile() && BUILD_WATCH_EXTS.has(path.extname(name))) {
      if (stat.mtimeMs > state.newest) state.newest = stat.mtimeMs;
    }
  }
  return state.newest;
}

export function isBuildStale(rootDir = ROOT, distDir = DEFAULT_DIST) {
  const manifestPath = path.join(distDir, DIST_MANIFEST_FILENAME);
  let manifestStat;
  try {
    manifestStat = fs.lstatSync(manifestPath);
  } catch (error) {
    if (error?.code === 'ENOENT') return { stale: true, reason: 'missing-manifest' };
    throw error;
  }
  if (manifestStat.isSymbolicLink()) {
    fail('UNSAFE_BUILD', `Build manifest must not be a symlink: ${manifestPath}`);
  }
  let verified;
  try {
    verified = verifyBuildManifest(distDir);
  } catch (error) {
    if (error?.code === 'UNSAFE_BUILD') throw error;
    return { stale: true, reason: error.code || 'invalid-manifest', error: error.message };
  }
  if (!isSourceCheckout(rootDir)) {
    return { stale: false, files: verified.length, prebuilt: true };
  }
  const manifestMtime = manifestStat.mtimeMs;
  const walkState = { entries: 0, newest: 0 };
  for (const rel of BUILD_WATCH_DIRS) {
    newestSourceMtime(path.join(rootDir, rel), walkState, 0);
  }
  if (walkState.newest > manifestMtime) {
    return { stale: true, reason: 'sources-newer', files: verified.length };
  }
  return { stale: false, files: verified.length };
}

export function parseUpArgs(args = []) {
  let modelUrlFlag = false;
  let noModelUrlFlag = false;
  const options = {
    mode: 'auto',
    forceBuild: false,
    noBuild: false,
    noRestart: false,
    noDoctor: false,
    launch: false,
    open: false,
    dryRun: false,
    json: false,
    allowUnverifiedCommit: false,
    settingsOnly: false,
    patchLanguageServer: false,
    showToken: false,
    advertiseModelUrl: undefined,
    resources: undefined,
    settings: undefined,
    executable: undefined,
    dataDirectory: undefined,
    port: 50999,
    help: false,
  };
  const valueFlags = {
    '--mode': 'mode',
    '--resources': 'resources',
    '--settings': 'settings',
    '--executable': 'executable',
    '--data-dir': 'dataDirectory',
    '--port': 'port',
  };
  const boolFlags = {
    '--build': 'forceBuild',
    '--no-build': 'noBuild',
    '--no-restart': 'noRestart',
    '--no-doctor': 'noDoctor',
    '--launch': 'launch',
    '--open': 'open',
    '--dry-run': 'dryRun',
    '--json': 'json',
    '--allow-unverified-commit': 'allowUnverifiedCommit',
    '--settings-only': 'settingsOnly',
    '--patch-language-server': 'patchLanguageServer',
    '--show-token': 'showToken',
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '-h' || arg === '--help' || arg === 'help') {
      options.help = true;
      continue;
    }
    if (arg === '--model-url') {
      modelUrlFlag = true;
      continue;
    }
    if (arg === '--no-model-url') {
      noModelUrlFlag = true;
      continue;
    }
    if (Object.hasOwn(boolFlags, arg)) {
      options[boolFlags[arg]] = true;
      continue;
    }
    if (Object.hasOwn(valueFlags, arg)) {
      const next = args[i + 1];
      if (!next || next.startsWith('--')) fail('INVALID_ARGUMENT', `Missing value for ${arg}`);
      const key = valueFlags[arg];
      if (key === 'port') {
        const parsed = Number(next);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
          fail('INVALID_ARGUMENT', '--port must be an integer between 1 and 65535.');
        }
        options.port = parsed;
      } else if (['resources', 'settings', 'executable', 'dataDirectory'].includes(key)) {
        options[key] = path.resolve(next);
      } else {
        options[key] = next;
      }
      i++;
      continue;
    }
    fail('INVALID_ARGUMENT', `Unknown option: ${arg}`);
  }
  if (!VALID_MODES.includes(options.mode)) {
    fail('INVALID_ARGUMENT', `--mode must be one of: ${VALID_MODES.join(', ')}.`);
  }
  if (options.forceBuild && options.noBuild) {
    fail('INVALID_ARGUMENT', 'Cannot combine --build and --no-build.');
  }
  if (modelUrlFlag && noModelUrlFlag) {
    fail('INVALID_ARGUMENT', 'Cannot combine --model-url and --no-model-url.');
  }
  if (modelUrlFlag) options.advertiseModelUrl = true;
  else if (noModelUrlFlag) options.advertiseModelUrl = false;
  return options;
}

function defaultRunBuild(rootDir, quiet) {
  const isWin = process.platform === 'win32';
  const comspec = process.env.ComSpec || 'cmd.exe';
  const result = isWin
    ? spawnSync(comspec, ['/d', '/s', '/c', 'npm run build'], {
        cwd: rootDir,
        env: { ...process.env, NoDefaultCurrentDirectoryInExePath: '1' },
        stdio: quiet ? 'pipe' : 'inherit',
        windowsHide: true,
        encoding: 'utf8',
      })
    : spawnSync('npm', ['run', 'build'], {
        cwd: rootDir,
        stdio: quiet ? 'pipe' : 'inherit',
        windowsHide: true,
        encoding: 'utf8',
      });
  if (result.error) {
    fail('BUILD_FAILED', result.error.message);
  }
  if (result.signal) {
    fail('BUILD_FAILED', `npm run build terminated by signal ${result.signal}`);
  }
  if (result.status !== 0) {
    const detail = `${result.stderr || ''}${result.stdout || ''}`.trim();
    fail('BUILD_FAILED', detail ? `npm run build failed: ${detail}` : `npm run build exited with code ${result.status}`);
  }
}

export function summarizeDetectedHost(mode, info) {
  if (!info || typeof info !== 'object') return null;
  return {
    mode,
    ...(info.resources ? { resources: info.resources } : {}),
    ...(info.settings ? { settings: info.settings } : {}),
    ...(info.executable ? { executable: info.executable } : {}),
    ...(info.version ? { version: info.version } : {}),
    ...(info.ideVersion ? { ideVersion: info.ideVersion } : {}),
    ...(info.endpoint ? { endpoint: info.endpoint } : {}),
    ...(typeof info.status === 'string' ? { status: info.status } : {}),
    ...(typeof info.applied === 'boolean' ? { applied: info.applied } : {}),
    ...(mode === 'desktop' ? { patched: Boolean(info.state) } : {}),
  };
}

export async function detectHostMode(options = {}, deps = {}) {
  const distDir = options.dist || DEFAULT_DIST;
  const port = options.port ?? 50999;
  const dataDirectory = options.dataDirectory || path.join(os.homedir(), '.gemini', 'antigravity');
  if (options.mode && options.mode !== 'auto') {
    return { mode: options.mode, reason: 'explicit' };
  }
  const zpCmd = deps.zeroPatchCommand || zeroPatchCommand;
  const cfgIde = deps.configureIde || configureIde;

  // zeroPatchCommand('status') does not throw on an absent setup; any thrown error is an
  // integrity/symlink/corrupt-state error that must surface instead of falling back silently.
  const zp = await zpCmd({
    command: 'status',
    port,
    dataDirectory,
    ...(options.settings ? { settings: options.settings } : {}),
    ...(options.executable ? { executable: options.executable } : {}),
  });
  if (zp?.stateError) {
    fail('INVALID_STATE', String(zp.stateError));
  }

  let ide = null;
  let ideError = null;
  try {
    ide = cfgIde({
      action: 'status',
      port,
      ...(options.resources ? { resources: options.resources } : {}),
      ...(options.settings ? { settings: options.settings } : {}),
      ...(options.allowUnverifiedCommit ? { allowUnverifiedCommit: true } : {}),
    });
  } catch (error) {
    if (!PROBE_MISS_IDE_CODES.has(error?.code)) throw error;
    ideError = error;
  }

  let desktop = null;
  try {
    const hostPreflight = deps.preflight || (await loadHostModule()).preflight;
    desktop = hostPreflight({
      ...(options.resources ? { resources: options.resources } : {}),
      dist: distDir,
      ...(options.patchLanguageServer ? { patchLanguageServer: true } : {}),
    });
  } catch (error) {
    if (error?.code === 'BUILD_MISSING' || error?.code === 'BUILD_INVALID') {
      try {
        const inspectDesktop = deps.inspectForUpdate || (await loadHostModule()).inspectForUpdate;
        const inspected = inspectDesktop({
          ...(options.resources ? { resources: options.resources } : {}),
        });
        desktop = {
          resources: inspected.resources,
          version: inspected.version,
          state: inspected.status === 'managed' ? { managed: true } : null,
        };
      } catch (inspectError) {
        if (!PROBE_MISS_DESKTOP_CODES.has(inspectError?.code)) throw inspectError;
        desktop = null;
      }
    } else if (PROBE_MISS_DESKTOP_CODES.has(error?.code)) {
      desktop = null;
    } else {
      throw error;
    }
  }

  if (zp?.applied === true) {
    if (desktop?.state) {
      fail(
        'AMBIGUOUS_HOST',
        'Both an active zero-patch IDE configuration and a patched Desktop host were found. Pass --mode zero-patch or --mode desktop.',
      );
    }
    return { mode: 'zero-patch', reason: 'active-zero-patch', info: zp };
  }
  if (ide && desktop) {
    if (ide.applied && !desktop.state) {
      return { mode: 'ide', reason: 'active-ide', info: ide };
    }
    if (Boolean(desktop.state) && !ide.applied) {
      return { mode: 'desktop', reason: 'active-desktop', info: desktop };
    }
    fail(
      'AMBIGUOUS_HOST',
      'Both Antigravity Desktop and IDE installations were detected. Specify --mode ide or --mode desktop.',
    );
  }
  if (ide) {
    return { mode: 'ide', reason: ide.applied ? 'active-ide' : 'detected-ide', info: ide };
  }
  if (desktop) {
    return { mode: 'desktop', reason: desktop.state ? 'active-desktop' : 'detected-desktop', info: desktop };
  }
  if (ideError?.code === 'UNSUPPORTED_IDE' && zp && !zp.primaryConflict?.conflict) {
    fail(
      'UNVERIFIED_IDE',
      'Detected an unrecognized Antigravity IDE release. Re-run with --allow-unverified-commit or --mode zero-patch.',
    );
  }
  fail(
    'HOST_NOT_FOUND',
    'Could not detect a supported Antigravity Desktop or IDE installation. Pass --resources PATH or --mode zero-patch.',
  );
}

export async function runUpCommand(rawOptions = {}, deps = {}) {
  const options = {
    mode: 'auto',
    forceBuild: false,
    noBuild: false,
    noRestart: false,
    noDoctor: false,
    launch: false,
    open: false,
    dryRun: false,
    json: false,
    allowUnverifiedCommit: false,
    settingsOnly: false,
    patchLanguageServer: false,
    showToken: false,
    advertiseModelUrl: undefined,
    port: 50999,
    ...rawOptions,
  };
  if (options.help) {
    return { help: true, text: UP_HELP_TEXT };
  }
  const rootDir = options.rootDir || ROOT;
  const distDir = options.dist || path.join(rootDir, 'packages', 'runtime', 'dist');
  const dataDirectory = options.dataDirectory || path.join(os.homedir(), '.gemini', 'antigravity');
  const sourceCheckout = deps.isSourceCheckout
    ? Boolean(deps.isSourceCheckout(rootDir))
    : deps.runBuild
      ? true
      : isSourceCheckout(rootDir);
  if (options.forceBuild && !sourceCheckout) {
    fail('PREBUILT_PACKAGE', PREBUILT_PACKAGE_MESSAGE);
  }
  const checkStale = deps.isBuildStale || isBuildStale;
  const verifyManifest = deps.verifyBuildManifest || verifyBuildManifest;
  const runBuild = deps.runBuild || ((cwd) => defaultRunBuild(cwd, Boolean(options.json)));
  const svcCmd = deps.serviceCommand || serviceCommand;
  const cfgIde = deps.configureIde || configureIde;
  const launchIdeFn = deps.launchIde || launchIde;
  const launchDesktopFn = deps.launchDesktop || defaultLaunchDesktop;
  const zpCmd = deps.zeroPatchCommand || zeroPatchCommand;
  const deployHost =
    deps.deploy ||
    (async (deployOpts) => {
      const { deploy } = await loadHostModule();
      return deploy(deployOpts);
    });
  const runDoctor = deps.diagnose || diagnose;
  const saveInstallMeta =
    deps.recordInstallMetadata ||
    ((targetDir, metadata) => {
      const hasInjectedApply = Boolean(deps.deploy || deps.configureIde || deps.zeroPatchCommand);
      if (hasInjectedApply && !rawOptions.dataDirectory) return;
      let tempFile = '';
      try {
        fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
        const metaPath = path.join(targetDir, 'custgrav_install.json');
        if (fs.existsSync(metaPath) && fs.lstatSync(metaPath).isSymbolicLink()) return;
        tempFile = `${metaPath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
        fs.writeFileSync(tempFile, `${JSON.stringify(metadata, null, 2)}\n`, {
          encoding: 'utf8',
          mode: 0o600,
          flag: 'wx',
        });
        fs.renameSync(tempFile, metaPath);
      } catch {
        try {
          if (tempFile && fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
        } catch {
          /* ignore cleanup error */
        }
      }
    });

  // 1. Build check & compilation BEFORE host preflight (desktop preflight verifies dist/manifest.json).
  const stale = options.forceBuild ? { stale: true, reason: 'forced' } : checkStale(rootDir, distDir);
  let build;
  if (stale.stale) {
    if (options.dryRun) {
      build = { status: 'needed', rebuilt: false, reason: stale.reason };
    } else if (!sourceCheckout) {
      fail('PREBUILT_PACKAGE', PREBUILT_PACKAGE_MESSAGE);
    } else if (options.noBuild) {
      fail(
        'BUILD_REQUIRED',
        'Runtime build is missing or out of date. Re-run `custgrav up` without `--no-build` or run `npm run build`.',
      );
    } else {
      await runBuild(rootDir);
      const verified = verifyManifest(distDir);
      build = { status: 'rebuilt', rebuilt: true, files: verified.length };
    }
  } else {
    build = { status: 'ok', rebuilt: false, files: stale.files };
  }

  // 2. Auto-detect host mode (unless --mode is explicit).
  const detected = await detectHostMode(
    {
      ...options,
      dist: distDir,
      dataDirectory,
    },
    deps,
  );
  const mode = detected.mode;
  const effectiveAdvertiseModelUrl = options.advertiseModelUrl ?? mode === 'zero-patch';

  if (options.dryRun) {
    const proxy =
      mode === 'desktop'
        ? { status: 'in-app' }
        : await svcCmd({ command: 'status', port: options.port, dataDirectory });
    return {
      ok: true,
      dryRun: true,
      mode,
      reason: detected.reason,
      build,
      host: summarizeDetectedHost(mode, detected.info),
      proxy,
    };
  }

  // 3. Apply host configuration and reload proxy/app cleanly.
  let apply;
  let proxy = null;
  let launched = null;

  if (mode === 'ide') {
    apply = cfgIde({
      action: 'apply',
      port: options.port,
      ...(options.resources ? { resources: options.resources } : {}),
      ...(options.settings ? { settings: options.settings } : {}),
      ...(options.settingsOnly ? { settingsOnly: true } : {}),
      ...(options.allowUnverifiedCommit ? { allowUnverifiedCommit: true } : {}),
    });
    proxy = await svcCmd({
      command: options.noRestart ? 'start' : 'restart',
      port: options.port,
      dataDirectory,
      open: Boolean(options.open),
      showToken: Boolean(options.showToken),
      advertiseModelUrl: effectiveAdvertiseModelUrl,
    });
    if (options.launch) {
      launched = await launchIdeFn(
        {
          port: options.port,
          dataDir: dataDirectory,
          ...(options.resources ? { resources: options.resources } : {}),
          ...(options.settings ? { settings: options.settings } : {}),
          ...(options.executable ? { executable: options.executable } : {}),
          ...(options.allowUnverifiedCommit ? { allowUnverifiedCommit: true } : {}),
        },
        // Reuse the verified proxy just started/restarted above so --model-url does not mismatch.
        { startService: async () => proxy },
      );
    }
  } else if (mode === 'zero-patch') {
    if (!options.noRestart) {
      const currentProxy = await svcCmd({ command: 'status', port: options.port, dataDirectory });
      if (currentProxy?.status === 'running') {
        await svcCmd({ command: 'stop', port: options.port, dataDirectory });
      }
    }
    apply = await zpCmd({
      command: 'install',
      port: options.port,
      dataDirectory,
      advertiseModelUrl: effectiveAdvertiseModelUrl,
      ...(options.showToken ? { showToken: true } : {}),
      ...(options.settings ? { settings: options.settings } : {}),
      ...(options.executable ? { executable: options.executable } : {}),
    });
    proxy = apply.proxy || null;
    if (options.open) {
      proxy = await svcCmd({
        command: 'start',
        port: options.port,
        dataDirectory,
        open: true,
        showToken: Boolean(options.showToken),
        advertiseModelUrl: effectiveAdvertiseModelUrl,
      });
    }
    if (options.launch) {
      launched = await zpCmd({
        command: 'launch',
        port: options.port,
        dataDirectory,
        advertiseModelUrl: effectiveAdvertiseModelUrl,
        ...(options.showToken ? { showToken: true } : {}),
        ...(options.settings ? { settings: options.settings } : {}),
        ...(options.executable ? { executable: options.executable } : {}),
      });
    }
  } else {
    try {
      apply = await deployHost({
        ...(options.resources ? { resources: options.resources } : {}),
        dist: distDir,
        ...(options.patchLanguageServer ? { patchLanguageServer: true } : {}),
      });
    } catch (error) {
      if (error?.code === 'APP_RUNNING') {
        fail(
          'APP_RUNNING',
          'Close all Google Antigravity windows before patching the Desktop host, then re-run "custgrav up".',
        );
      }
      throw error;
    }
    proxy = { status: 'in-app' };
    if (options.launch) {
      const desktopResources = apply?.resources || options.resources;
      const executable = resolveDesktopExecutable(desktopResources, options.executable);
      if (executable) {
        await launchDesktopFn(executable);
        launched = { action: 'launch', status: 'launched', mode: 'desktop', executable };
      } else {
        launched = {
          action: 'launch',
          status: 'not-found',
          mode: 'desktop',
          message:
            'Could not locate the Antigravity Desktop executable automatically. Pass --executable PATH or open Antigravity manually.',
        };
      }
    }
  }

  let installedCommit;
  if (sourceCheckout) {
    const rev = spawnSync('git', ['-C', path.resolve(rootDir), 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
      timeout: 3000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const sha = rev.status === 0 ? (rev.stdout || '').trim().toLowerCase() : '';
    if (/^[a-f0-9]{7,40}$/.test(sha)) installedCommit = sha;
  }

  saveInstallMeta(dataDirectory, {
    repoRoot: path.resolve(rootDir),
    mode,
    ...(mode === 'desktop' && apply?.resources ? { resources: path.resolve(apply.resources) } : {}),
    installedVersion: readPackageVersion(),
    ...(installedCommit ? { installedCommit } : {}),
    updatedAt: new Date().toISOString(),
  });

  // 4. Optional read-only diagnostics summary.
  let doctor = null;
  if (!options.noDoctor) {
    doctor = await runDoctor({
      dist: distDir,
      ...(rawOptions.dataDirectory ? { models: path.join(dataDirectory, 'custom_models.json') } : {}),
      ...(mode === 'desktop' && apply?.resources ? { resources: apply.resources } : {}),
      ...(mode !== 'desktop' ? { proxyUrl: proxyEndpoint({ port: options.port }) } : {}),
    });
  }

  return {
    ok: doctor ? doctor.healthy : true,
    dryRun: false,
    mode,
    reason: detected.reason,
    build,
    apply,
    proxy,
    ...(launched ? { launched } : {}),
    ...(doctor ? { doctor } : {}),
  };
}

export function formatUpSummary(report) {
  if (report?.help) return report.text;
  const lines = [];
  const prefix = report.dryRun ? '[DRY-RUN] ' : '';
  const buildLabel =
    report.build?.status === 'rebuilt'
      ? `rebuilt (${report.build.files} modules)`
      : report.build?.status === 'needed'
        ? `rebuild needed (${report.build.reason})`
        : `verified (${report.build?.files ?? 0} modules)`;
  lines.push(`[OK] ${prefix}Build: ${buildLabel}`);
  if (report.dryRun) {
    lines.push(`[INFO] ${prefix}Detected host mode: ${report.mode} (${report.reason})`);
  } else {
    const applyStatus = report.apply?.status || report.apply?.action || 'applied';
    lines.push(`[OK] Host (${report.mode}): ${applyStatus}`);
  }
  if (report.proxy) {
    if (report.proxy.status === 'in-app') {
      lines.push('[OK] Proxy: managed inside Antigravity Desktop runtime');
    } else if (report.proxy.status === 'running') {
      const action = report.proxy.restarted ? 'restarted' : 'running';
      lines.push(`[OK] Proxy: ${action} on ${report.proxy.endpoint} (PID ${report.proxy.pid})`);
    } else {
      lines.push(`[INFO] Proxy: ${report.proxy.status || 'unknown'}`);
    }
  }
  if (report.launched) {
    if (report.launched.status === 'not-found') {
      lines.push(`[WARN] Launch (${report.mode}): ${report.launched.message}`);
    } else {
      lines.push(`[OK] Launched Antigravity (${report.mode})`);
    }
  }
  if (report.doctor) {
    const checks = Array.isArray(report.doctor.checks) ? report.doctor.checks : [];
    const warnings = checks.filter((check) => check.status === 'warning').length;
    const errors = checks.filter((check) => check.status === 'error').length;
    const tag = report.doctor.healthy ? '[OK]' : '[WARN]';
    lines.push(`${tag} Doctor: ${checks.length} checks (${warnings} warning(s), ${errors} error(s))`);
    for (const item of checks) {
      if (item.status === 'warning' || item.status === 'error') {
        lines.push(`  - [${item.status.toUpperCase()}] ${item.name}: ${item.message}`);
      }
    }
  }
  if (!report.dryRun) {
    lines.push(
      'Tip: manage models, effort, and Orchestrator/Executor roles visually in Antigravity -> Settings -> Models & Usage.',
    );
  }
  return lines.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseUpArgs(process.argv.slice(2));
    if (options.help) {
      console.log(UP_HELP_TEXT);
    } else {
      const report = await runUpCommand(options);
      const output = sanitizeUpReport(report, Boolean(options.showToken));
      console.log(options.json ? JSON.stringify(output, null, 2) : formatUpSummary(output));
      if (!report.ok) process.exitCode = 1;
    }
  } catch (error) {
    console.error(`[ERROR] ${error.message}`);
    process.exitCode = 1;
  }
}
