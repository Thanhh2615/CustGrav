#!/usr/bin/env node
/**
 * Opt-in zero-patch IDE fallback command.
 * Does NOT patch Antigravity binary/JS files, edit PowerShell $PROFILE, or create .lnk shortcuts.
 * Fails closed whenever primary `custgrav ide` management state or lock files are present.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { parseSettings, proxyEndpoint } from './ide.mjs';
import { serviceCommand } from './proxy.mjs';

const SETTING = 'jetski.cloudCodeUrl';
const HASH = /^[a-f0-9]{64}$/;
const MAX_SETTINGS = 4 * 1024 * 1024;
const MAX_STATE = 1024 * 1024;
const ZERO_PATCH_COMMANDS = ['detect', 'status', 'sync-ide', 'launch', 'install', 'uninstall'];
const DARWIN_SYSTEM_ALIASES = new Map([
  ['/var', 'private/var'],
  ['/tmp', 'private/tmp'],
  ['/etc', 'private/etc'],
]);

export const ZERO_PATCH_HELP_TEXT = [
  'custgrav zero-patch — Opt-in zero-patch IDE fallback manager',
  '',
  'Usage:',
  '  custgrav zero-patch <detect|status|sync-ide|launch|install|uninstall> [options]',
  '',
  'Options:',
  '  --port <n>          Local loopback proxy port (default: 50999)',
  '  --data-dir <path>   CustGrav data/state directory',
  '  --settings <path>   Explicit IDE settings.json path',
  '  --executable <path> Explicit Antigravity executable path',
  '  --dry-run           Inspect planned changes without writing files',
  '  --json              Print machine-readable JSON output',
  '  --model-url         Advertise gemini-api:// model URLs (default)',
  '  --no-model-url      Disable gemini-api:// model URLs',
  '  --keep-proxy        Keep proxy running during uninstall',
  '  --show-token        Include raw management bearer token URL in output',
  '  --synthetic-gemini-key Inject synthetic GEMINI_API_KEY fallback during launch',
  '  -h, --help          Show this help message',
].join('\n');

function isOsSystemAlias(current, platform = process.platform) {
  if (platform !== 'darwin') return false;
  const expected = DARWIN_SYSTEM_ALIASES.get(current);
  if (!expected) return false;
  try {
    const target = fs.readlinkSync(current);
    return target === expected || target === `/${expected}`;
  } catch {
    return false;
  }
}

function resolveSafeExecutable(candidate) {
  if (!exists(candidate)) return null;
  let resolved;
  try {
    resolved = fs.realpathSync(candidate);
  } catch {
    return null;
  }
  const stat = fs.statSync(resolved);
  return stat.isFile() ? resolved : null;
}

function isProcessAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code !== 'ESRCH';
  }
}

function parseLockRecord(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^\d+$/.test(trimmed)) {
    const pid = Number(trimmed);
    return Number.isSafeInteger(pid) && pid > 0 ? { pid, token: '' } : null;
  }
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && Number.isSafeInteger(parsed.pid) && parsed.pid > 0) {
      return { pid: parsed.pid, token: typeof parsed.token === 'string' ? parsed.token : '' };
    }
  } catch {
    // Treat unreadable/mid-flight lock content as active.
  }
  return null;
}

function reclaimLockAtomically(lockPath) {
  const claimed = `${lockPath}.${randomUUID()}.reclaim`;
  try {
    fs.renameSync(lockPath, claimed);
    try {
      fs.unlinkSync(claimed);
    } catch (unlinkError) {
      if (unlinkError?.code !== 'ENOENT') throw unlinkError;
    }
    return true;
  } catch (error) {
    return error?.code === 'ENOENT';
  }
}

function redactProxyToken(result, showToken = false) {
  if (showToken || !result || typeof result !== 'object') return result;
  if (result.proxy && typeof result.proxy === 'object' && 'managementUrl' in result.proxy) {
    const { managementUrl: _omitted, ...safeProxy } = result.proxy;
    return { ...result, proxy: safeProxy };
  }
  return result;
}

function fail(code, message) {
  throw Object.assign(new Error(`${code}: ${message}`), { code });
}

function exists(filename) {
  try {
    fs.lstatSync(filename);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function noLinks(filename) {
  const resolved = path.resolve(filename);
  const root = path.parse(resolved).root;
  let current = root;
  for (const part of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    if (exists(current) && fs.lstatSync(current).isSymbolicLink() && !isOsSystemAlias(current)) {
      fail('UNSAFE_PATH', `Refusing linked path: ${current}`);
    }
  }
}

function readBoundedSettings(filename) {
  noLinks(filename);
  if (!exists(filename)) return null;
  const stat = fs.statSync(filename);
  if (!stat.isFile() || stat.size > MAX_SETTINGS) {
    fail('INVALID_SETTINGS', 'Expected a settings file smaller than 4 MB.');
  }
  return fs.readFileSync(filename);
}

function atomicWrite(filename, contents, beforeRename) {
  noLinks(filename);
  fs.mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    const mode = exists(filename) ? fs.statSync(filename).mode & 0o777 : 0o600;
    fs.writeFileSync(temporary, contents, { flag: 'wx', mode });
    beforeRename?.();
    fs.renameSync(temporary, filename);
  } finally {
    try {
      if (exists(temporary)) fs.unlinkSync(temporary);
    } catch {
      // Preserve original write/rename error if temporary cleanup fails.
    }
  }
}

export function editZeroPatchSetting(source, rawValue) {
  const tree = parseSettings(source);
  const position = tree.entries.findIndex((entry) => entry.key.value === SETTING);
  const entry = tree.entries[position];
  let result;

  if (entry && rawValue !== null) {
    result = source.slice(0, entry.value.start) + rawValue + source.slice(entry.value.end);
  } else if (entry) {
    const edits = [{ start: entry.start, end: entry.end }];
    if (entry.comma) {
      edits.push({ start: entry.comma.start, end: entry.comma.end });
    }
    if (position === tree.entries.length - 1 && position > 0 && tree.entries[position - 1]?.comma) {
      const prevComma = tree.entries[position - 1].comma;
      edits.push({ start: prevComma.start, end: prevComma.end });
    }
    result = source;
    for (const edit of edits.sort((a, b) => b.start - a.start)) {
      result = result.slice(0, edit.start) + result.slice(edit.end);
    }
  } else if (rawValue !== null) {
    const newline = source.includes('\r\n') ? '\r\n' : '\n';
    const last = tree.entries.at(-1);
    result = source;
    if (last && !last.comma) {
      result = result.slice(0, last.end) + ',' + result.slice(last.end);
    }
    const closing = tree.close + (last && !last.comma ? 1 : 0);
    result =
      result.slice(0, closing) +
      `${newline}  ${JSON.stringify(SETTING)}: ${rawValue}${newline}` +
      result.slice(closing);
  } else {
    result = source;
  }

  parseSettings(result);
  return result;
}

export function zeroPatchPaths(settingsPath) {
  const resolved = path.resolve(settingsPath);
  const directory = `${resolved}.custgrav-zero-patch`;
  return {
    settings: resolved,
    directory,
    state: path.join(directory, 'state.json'),
    backup: path.join(directory, 'original.jsonc'),
    lock: path.join(directory, 'lock'),
  };
}

export function inspectPrimaryIdeConflict(settingsPath) {
  const resolvedSettings = path.resolve(settingsPath);
  const primaryDir = `${resolvedSettings}.custgrav-runtime`;
  try {
    noLinks(path.dirname(resolvedSettings));
  } catch (error) {
    return { conflict: true, reason: error.message };
  }
  if (!exists(primaryDir)) {
    return { conflict: false, status: 'absent' };
  }
  const dirStat = fs.lstatSync(primaryDir);
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    return { conflict: true, reason: `Unsafe primary IDE state directory: ${primaryDir}` };
  }
  const lockPath = path.join(primaryDir, 'lock');
  if (exists(lockPath)) {
    return { conflict: true, reason: `Primary IDE operation lock exists: ${lockPath}` };
  }
  const statePath = path.join(primaryDir, 'state.json');
  if (!exists(statePath)) {
    return { conflict: false, status: 'absent' };
  }
  const stateStat = fs.lstatSync(statePath);
  if (stateStat.isSymbolicLink() || !stateStat.isFile() || stateStat.size > MAX_STATE) {
    return { conflict: true, reason: `Invalid or linked primary IDE state manifest: ${statePath}` };
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  } catch {
    return { conflict: true, reason: `Corrupt primary IDE state manifest: ${statePath}` };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { conflict: true, reason: `Invalid primary IDE state manifest: ${statePath}` };
  }
  if (parsed.status !== 'restored') {
    return {
      conflict: true,
      status: String(parsed.status ?? 'unknown'),
      reason: `Primary \`custgrav ide\` configuration is in "${String(parsed.status ?? 'unknown')}" state. Restore it with \`custgrav ide restore\` before using zero-patch fallback.`,
    };
  }
  return { conflict: false, status: 'restored' };
}

export function assertNoPrimaryIdeConflict(settingsPath) {
  const inspection = inspectPrimaryIdeConflict(settingsPath);
  if (inspection.conflict) {
    fail('PRIMARY_CONFLICT', inspection.reason);
  }
  return inspection;
}

function loadZeroPatchState(names) {
  noLinks(names.state);
  noLinks(names.backup);
  if (!exists(names.state)) return null;
  const stat = fs.statSync(names.state);
  if (!stat.isFile() || stat.size > MAX_STATE) {
    fail('INVALID_STATE', 'Invalid zero-patch state manifest.');
  }
  let state;
  try {
    state = JSON.parse(fs.readFileSync(names.state, 'utf8'));
  } catch {
    fail('INVALID_STATE', 'Cannot read zero-patch state manifest.');
  }
  if (
    !state ||
    state.schema !== 1 ||
    state.mode !== 'zero-patch' ||
    path.resolve(String(state.settings || '')) !== names.settings ||
    !['prepared', 'active', 'restored'].includes(state.status) ||
    typeof state.originalExists !== 'boolean' ||
    !HASH.test(state.originalHash) ||
    !HASH.test(state.patchedHash) ||
    !Number.isInteger(state.port) ||
    state.endpoint !== proxyEndpoint({ port: state.port })
  ) {
    fail('INVALID_STATE', 'Invalid zero-patch state manifest.');
  }
  const backup = readBoundedSettings(names.backup);
  if (!backup || hash(backup) !== state.originalHash) {
    fail('BACKUP_INVALID', 'Original settings backup for zero-patch is missing or changed.');
  }
  parseSettings(backup.toString('utf8'));
  return { ...state, backup };
}

function detectTargets(options = {}, hooks = {}) {
  const platform = hooks.platform || process.platform;
  const env = hooks.env || process.env;
  const home = hooks.homeDir || os.homedir();

  const candidateExecutables = options.executable
    ? [path.resolve(options.executable)]
    : platform === 'win32'
      ? [
          path.join(env.LOCALAPPDATA || path.join(home, 'AppData/Local'), 'Programs/Antigravity IDE/Antigravity IDE.exe'),
          path.join(env.LOCALAPPDATA || path.join(home, 'AppData/Local'), 'Programs/Antigravity/Antigravity.exe'),
          path.join(env.LOCALAPPDATA || path.join(home, 'AppData/Local'), 'Antigravity/Antigravity.exe'),
          ...(env.ProgramFiles ? [path.join(env.ProgramFiles, 'Antigravity IDE/Antigravity IDE.exe')] : []),
          ...(env.ProgramFiles ? [path.join(env.ProgramFiles, 'Antigravity/Antigravity.exe')] : []),
        ]
      : platform === 'darwin'
        ? [
            '/Applications/Antigravity IDE.app/Contents/MacOS/Electron',
            '/Applications/Antigravity.app/Contents/MacOS/Electron',
            path.join(home, 'Applications/Antigravity IDE.app/Contents/MacOS/Electron'),
            path.join(home, 'Applications/Antigravity.app/Contents/MacOS/Electron'),
          ]
        : [
            '/opt/antigravity-ide/antigravity-ide',
            '/opt/antigravity/antigravity',
            '/usr/bin/antigravity',
            path.join(home, '.local/bin/antigravity'),
          ];

  let executable = null;
  for (const candidate of candidateExecutables) {
    try {
      // Allow legitimate package-manager symlinks (e.g. /usr/bin/antigravity) as long as the
      // resolved target exists and is a regular file; config/state/backup paths keep strict noLinks().
      const resolved = resolveSafeExecutable(candidate);
      if (resolved) {
        executable = resolved;
        break;
      }
    } catch {
      // Skip dangling or inaccessible candidates during detection.
    }
  }

  let settings;
  if (options.settings) {
    settings = path.resolve(options.settings);
  } else {
    const baseConfig =
      platform === 'win32'
        ? env.APPDATA || path.join(home, 'AppData/Roaming')
        : platform === 'darwin'
          ? path.join(home, 'Library/Application Support')
          : env.XDG_CONFIG_HOME || path.join(home, '.config');
    const candidateNames = ['Antigravity IDE', 'Antigravity'];
    settings = path.join(baseConfig, candidateNames[0], 'User/settings.json');
    for (const folder of candidateNames) {
      const candidateSettings = path.join(baseConfig, folder, 'User/settings.json');
      if (exists(candidateSettings)) {
        settings = candidateSettings;
        break;
      }
    }
    settings = path.resolve(settings);
  }

  return { executable, settings };
}

function withZeroPatchLock(names, callback) {
  noLinks(names.directory);
  fs.mkdirSync(names.directory, { recursive: true, mode: 0o700 });
  noLinks(names.lock);
  const token = randomUUID();
  const payload = JSON.stringify({ pid: process.pid, token });
  const tryOpen = () => {
    const fd = fs.openSync(names.lock, 'wx', 0o600);
    try {
      fs.writeFileSync(fd, payload, 'utf8');
      return fd;
    } catch (error) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore close failure
      }
      try {
        fs.unlinkSync(names.lock);
      } catch {
        // ignore cleanup failure
      }
      throw error;
    }
  };
  let lock;
  try {
    lock = tryOpen();
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    noLinks(names.lock);
    let record = null;
    try {
      record = parseLockRecord(fs.readFileSync(names.lock, 'utf8'));
    } catch (readError) {
      if (readError?.code === 'ENOENT') {
        record = { pid: 0, token: '' };
      }
    }
    if (!record || (record.pid > 0 && isProcessAlive(record.pid))) {
      fail('INSTALL_BUSY', `Another zero-patch operation is active (${names.lock}).`);
    }
    if (record.pid > 0) {
      const guardPath = `${names.lock}.reclaiming`;
      let guardFd;
      try {
        guardFd = fs.openSync(guardPath, 'wx', 0o600);
        const recheck = parseLockRecord(fs.readFileSync(names.lock, 'utf8'));
        if (recheck && recheck.pid === record.pid && recheck.token === record.token && !isProcessAlive(recheck.pid)) {
          reclaimLockAtomically(names.lock);
        }
      } catch (reclaimError) {
        if (reclaimError?.code !== 'ENOENT' && reclaimError?.code !== 'EEXIST') throw reclaimError;
      } finally {
        if (guardFd !== undefined) {
          try {
            fs.closeSync(guardFd);
          } catch {
            // ignore
          }
          try {
            fs.unlinkSync(guardPath);
          } catch {
            // ignore
          }
        }
      }
    }
    try {
      lock = tryOpen();
    } catch (retryError) {
      if (retryError.code === 'EEXIST') {
        fail('INSTALL_BUSY', `Another zero-patch operation is active (${names.lock}).`);
      }
      throw retryError;
    }
  }
  try {
    return callback();
  } finally {
    try {
      fs.closeSync(lock);
    } catch {
      // ignore close failure
    }
    try {
      const current = parseLockRecord(fs.readFileSync(names.lock, 'utf8'));
      if (current?.token === token) fs.unlinkSync(names.lock);
    } catch (unlinkError) {
      if (unlinkError?.code !== 'ENOENT') throw unlinkError;
    }
  }
}

function readCurrentSettingInfo(settingsPath) {
  const bytes = readBoundedSettings(settingsPath);
  const source = bytes?.toString('utf8') ?? '{}\n';
  const tree = parseSettings(source);
  const entry = tree.entries.find((item) => item.key.value === SETTING);
  if (entry && entry.value.kind !== 'string') {
    fail('INVALID_SETTINGS', `${SETTING} must be a string.`);
  }
  return { bytes, source, entry, endpoint: entry?.value.value };
}

export function parseZeroPatchArgs(args) {
  if (args.includes('--help') || args.includes('-h')) {
    return { help: true };
  }
  const options = {
    command: undefined,
    port: 50999,
    dataDirectory: path.join(os.homedir(), '.gemini', 'antigravity'),
    settings: undefined,
    executable: undefined,
    dryRun: false,
    json: false,
    advertiseModelUrl: true,
    keepProxy: false,
    showToken: false,
    syntheticGeminiApiKey: false,
  };
  const valueFlags = {
    '--port': 'port',
    '--data-dir': 'dataDirectory',
    '--settings': 'settings',
    '--executable': 'executable',
  };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--dry-run') options.dryRun = true;
    else if (arg === '--json') options.json = true;
    else if (arg === '--no-model-url') options.advertiseModelUrl = false;
    else if (arg === '--model-url') options.advertiseModelUrl = true;
    else if (arg === '--keep-proxy') options.keepProxy = true;
    else if (arg === '--show-token') options.showToken = true;
    else if (arg === '--synthetic-gemini-key') options.syntheticGeminiApiKey = true;
    else if (valueFlags[arg]) {
      if (!args[i + 1] || args[i + 1].startsWith('--')) {
        fail('INVALID_ARGS', `Missing value for ${arg}`);
      }
      const value = args[++i];
      if (arg === '--port') options.port = Number(value);
      else options[valueFlags[arg]] = path.resolve(value);
    } else if (arg.startsWith('--')) {
      fail('INVALID_ARGS', `Unknown option: ${arg}`);
    } else if (!options.command) {
      options.command = arg;
    } else {
      fail('INVALID_ARGS', `Unexpected argument: ${arg}`);
    }
  }
  if (!options.command || !ZERO_PATCH_COMMANDS.includes(options.command)) {
    fail('INVALID_ACTION', `Use one of: ${ZERO_PATCH_COMMANDS.join(', ')}.`);
  }
  proxyEndpoint({ port: options.port });
  return options;
}

function buildStateBytes(state) {
  const { backup: _backup, ...serializable } = state;
  return JSON.stringify(serializable, null, 2) + '\n';
}

function planSyncIde(options, settingsPath, endpoint) {
  assertNoPrimaryIdeConflict(settingsPath);
  const names = zeroPatchPaths(settingsPath);
  const existingState = loadZeroPatchState(names);
  const now = readCurrentSettingInfo(settingsPath);
  const nextSource = editZeroPatchSetting(now.source, JSON.stringify(endpoint));
  const nextBytes = Buffer.from(nextSource, 'utf8');
  return { names, existingState, now, nextBytes };
}

function applySyncIde(options, settingsPath, endpoint, hooks = {}) {
  const planned = planSyncIde(options, settingsPath, endpoint);
  if (options.dryRun) {
    return {
      action: 'sync-ide',
      dryRun: true,
      settings: settingsPath,
      endpoint,
      changed: !planned.now.bytes || !planned.now.bytes.equals(planned.nextBytes),
    };
  }
  return withZeroPatchLock(planned.names, () => {
    assertNoPrimaryIdeConflict(settingsPath);
    const current = readCurrentSettingInfo(settingsPath);
    const currentState = loadZeroPatchState(planned.names);
    const activeState =
      currentState && (currentState.status === 'active' || currentState.status === 'prepared') ? currentState : null;
    const updatedSource = editZeroPatchSetting(current.source, JSON.stringify(endpoint));
    const updatedBytes = Buffer.from(updatedSource, 'utf8');
    const originalExists = activeState ? activeState.originalExists : current.bytes !== null;
    const originalBytes = activeState ? activeState.backup : current.bytes ?? Buffer.from('{}\n', 'utf8');
    const originalHash = hash(originalBytes);
    const patchedHash = hash(updatedBytes);
    const preparedState = {
      schema: 1,
      mode: 'zero-patch',
      status: 'prepared',
      settings: planned.names.settings,
      port: options.port,
      endpoint,
      originalExists,
      originalHash,
      patchedHash,
    };

    if (!activeState) {
      atomicWrite(planned.names.backup, originalBytes);
    }
    // Persist restore metadata BEFORE mutating settings.json so an interruption mid-apply remains recoverable.
    atomicWrite(planned.names.state, Buffer.from(buildStateBytes(preparedState), 'utf8'));
    try {
      atomicWrite(settingsPath, updatedBytes, () => {
        hooks.beforeSettingsRename?.({ settings: settingsPath, action: 'sync-ide' });
        assertNoPrimaryIdeConflict(settingsPath);
      });
    } catch (error) {
      try {
        const afterBytes = readBoundedSettings(settingsPath);
        const unchanged =
          (current.bytes === null && afterBytes === null) ||
          (current.bytes !== null && afterBytes !== null && current.bytes.equals(afterBytes));
        if (unchanged) {
          if (currentState) {
            atomicWrite(planned.names.state, Buffer.from(buildStateBytes(currentState), 'utf8'));
          } else if (exists(planned.names.state)) {
            fs.unlinkSync(planned.names.state);
          }
        }
      } catch {
        // Preserve the primary failure; prepared state remains on disk for safe recovery.
      }
      throw error;
    }
    atomicWrite(planned.names.state, Buffer.from(buildStateBytes({ ...preparedState, status: 'active' }), 'utf8'));
    return {
      action: 'sync-ide',
      dryRun: false,
      settings: settingsPath,
      endpoint,
      changed: !current.bytes || !current.bytes.equals(updatedBytes),
      status: 'configured',
    };
  });
}

function planUninstall(settingsPath) {
  assertNoPrimaryIdeConflict(settingsPath);
  const names = zeroPatchPaths(settingsPath);
  const state = loadZeroPatchState(names);
  if (!state || state.status === 'restored') {
    return { names, state, unconfigured: true };
  }
  const current = readCurrentSettingInfo(settingsPath);
  const originalUnchanged =
    state.status === 'prepared' &&
    (state.originalExists ? current.bytes !== null && hash(current.bytes) === state.originalHash : current.bytes === null);
  if (originalUnchanged) {
    return { names, state, unconfigured: false, current, preparedUnchanged: true };
  }
  if (current.bytes !== null) {
    if (current.entry && current.entry.value.kind !== 'string') {
      fail('INVALID_SETTINGS', `${SETTING} must be a string.`);
    }
    if (current.entry && current.endpoint !== state.endpoint) {
      fail(
        'OWNERSHIP_CONFLICT',
        `${SETTING} currently points to "${current.endpoint}" instead of our managed "${state.endpoint}".`,
      );
    }
  }
  return { names, state, unconfigured: false, current };
}

function applyUninstallSettings(options, settingsPath, hooks = {}) {
  const planned = planUninstall(settingsPath);
  if (planned.unconfigured) {
    return { action: 'uninstall', settings: settingsPath, status: 'unconfigured', changed: false, dryRun: Boolean(options.dryRun) };
  }
  if (options.dryRun) {
    return {
      action: 'uninstall',
      dryRun: true,
      settings: settingsPath,
      status: 'would-restore',
      changed: true,
    };
  }
  return withZeroPatchLock(planned.names, () => {
    const locked = planUninstall(settingsPath);
    if (locked.unconfigured) {
      return { action: 'uninstall', settings: settingsPath, status: 'unconfigured', changed: false, dryRun: false };
    }
    const { state, current, preparedUnchanged } = locked;
    let changed = false;
    if (!preparedUnchanged && current.bytes !== null) {
      if (hash(current.bytes) === state.patchedHash) {
        if (!state.originalExists) {
          hooks.beforeSettingsRename?.({ settings: settingsPath, action: 'uninstall-unlink' });
          assertNoPrimaryIdeConflict(settingsPath);
          fs.unlinkSync(settingsPath);
          changed = true;
        } else {
          atomicWrite(settingsPath, state.backup, () => {
            hooks.beforeSettingsRename?.({ settings: settingsPath, action: 'uninstall-restore' });
            assertNoPrimaryIdeConflict(settingsPath);
          });
          changed = true;
        }
      } else if (current.entry && current.endpoint === state.endpoint) {
        const priorEntry = parseSettings(state.backup.toString('utf8')).entries.find(
          (item) => item.key.value === SETTING,
        );
        const restoredSource =
          priorEntry && state.originalExists
            ? editZeroPatchSetting(current.source, JSON.stringify(priorEntry.value.value))
            : editZeroPatchSetting(current.source, null);
        atomicWrite(settingsPath, Buffer.from(restoredSource, 'utf8'), () => {
          hooks.beforeSettingsRename?.({ settings: settingsPath, action: 'uninstall-surgical' });
          assertNoPrimaryIdeConflict(settingsPath);
        });
        changed = true;
      }
    }
    const updatedState = { ...state, status: 'restored' };
    atomicWrite(planned.names.state, Buffer.from(buildStateBytes(updatedState), 'utf8'));
    return {
      action: 'uninstall',
      dryRun: false,
      settings: settingsPath,
      status: 'restored',
      changed,
    };
  });
}

export async function zeroPatchCommand(rawOptions = {}, hooks = {}) {
  const options = {
    port: 50999,
    dataDirectory: path.join(os.homedir(), '.gemini', 'antigravity'),
    dryRun: false,
    advertiseModelUrl: true,
    keepProxy: false,
    syntheticGeminiApiKey: false,
    ...rawOptions,
  };
  if (!options.command || !ZERO_PATCH_COMMANDS.includes(options.command)) {
    fail('INVALID_ACTION', `Use one of: ${ZERO_PATCH_COMMANDS.join(', ')}.`);
  }
  const endpoint = proxyEndpoint({ port: options.port });
  options.port = Number(options.port);
  const env = hooks.env || process.env;
  const serviceCmd = hooks.serviceCommandFn || serviceCommand;
  const spawnImpl = hooks.spawnFn || spawn;
  const { executable, settings } = detectTargets(options, hooks);
  const primary = inspectPrimaryIdeConflict(settings);

  if (options.command === 'detect') {
    const proxy = await serviceCmd({ command: 'status', port: options.port, dataDirectory: options.dataDirectory });
    return {
      action: 'detect',
      mode: 'zero-patch',
      executable,
      settings,
      endpoint,
      primaryConflict: primary,
      proxy,
    };
  }

  if (options.command === 'status') {
    const names = zeroPatchPaths(settings);
    // Fail closed on corrupt state, tampered backups, or symlinked paths; absent state returns null.
    const zeroPatchState = loadZeroPatchState(names);
    const current = readCurrentSettingInfo(settings);
    const proxy = await serviceCmd({ command: 'status', port: options.port, dataDirectory: options.dataDirectory });
    return {
      action: 'status',
      mode: 'zero-patch',
      settings,
      endpoint,
      configuredEndpoint: current.endpoint || null,
      applied: zeroPatchState?.status === 'active' && current.endpoint === endpoint,
      primaryConflict: primary,
      proxy,
    };
  }

  if (options.command === 'sync-ide') {
    return applySyncIde(options, settings, endpoint, hooks);
  }

  if (options.command === 'install') {
    planSyncIde(options, settings, endpoint);
    if (options.dryRun) {
      return {
        action: 'install',
        mode: 'zero-patch',
        dryRun: true,
        endpoint,
        advertiseModelUrl: options.advertiseModelUrl,
        proxy: { status: 'dry-run', endpoint, advertiseModelUrl: options.advertiseModelUrl },
        ide: applySyncIde(options, settings, endpoint, hooks),
      };
    }
    const beforeStatus = await serviceCmd({
      command: 'status',
      port: options.port,
      dataDirectory: options.dataDirectory,
    });
    const startedFreshProxy = beforeStatus?.status !== 'running';
    const proxy = await serviceCmd({
      command: 'start',
      port: options.port,
      dataDirectory: options.dataDirectory,
      open: false,
      showToken: Boolean(options.showToken),
      advertiseModelUrl: options.advertiseModelUrl,
    });
    let ideResult;
    try {
      ideResult = applySyncIde(options, settings, endpoint, hooks);
    } catch (error) {
      if (startedFreshProxy) {
        try {
          await serviceCmd({
            command: 'stop',
            port: options.port,
            dataDirectory: options.dataDirectory,
          });
        } catch {
          // Preserve original sync-ide error if rollback stop fails.
        }
      }
      throw error;
    }
    return {
      action: 'install',
      mode: 'zero-patch',
      dryRun: false,
      endpoint,
      advertiseModelUrl: options.advertiseModelUrl,
      proxy,
      ide: ideResult,
    };
  }

  if (options.command === 'uninstall') {
    const ideResult = applyUninstallSettings(options, settings, hooks);
    let proxyResult = { status: 'unchanged' };
    if (!options.dryRun && !options.keepProxy) {
      const currentProxy = await serviceCmd({
        command: 'status',
        port: options.port,
        dataDirectory: options.dataDirectory,
      });
      if (currentProxy?.status === 'running') {
        proxyResult = await serviceCmd({
          command: 'stop',
          port: options.port,
          dataDirectory: options.dataDirectory,
        });
      }
    }
    return {
      ...ideResult,
      proxy: proxyResult,
    };
  }

  // `launch`
  assertNoPrimaryIdeConflict(settings);
  if (!executable) {
    fail('EXECUTABLE_NOT_FOUND', 'Antigravity executable not found. Pass --executable PATH.');
  }
  const resolvedExecutable = resolveSafeExecutable(executable);
  if (!resolvedExecutable) {
    fail('EXECUTABLE_INVALID', `Executable is not a regular file: ${executable}`);
  }
  const inheritedEnv = {};
  let geminiApiKey;
  for (const [key, value] of Object.entries(env)) {
    if (key.toLowerCase() === 'gemini_api_key') {
      if (
        typeof value === 'string' &&
        value.trim().length > 0 &&
        (key === 'GEMINI_API_KEY' || typeof geminiApiKey !== 'string' || geminiApiKey.trim().length === 0)
      ) {
        geminiApiKey = value;
      }
      continue;
    }
    inheritedEnv[key] = value;
  }
  const hasRealGeminiApiKey = typeof geminiApiKey === 'string' && geminiApiKey.trim().length > 0;
  const useSyntheticGeminiKey = !hasRealGeminiApiKey && options.syntheticGeminiApiKey === true;
  const launchEnv = {
    ...inheritedEnv,
    CLOUD_CODE_URL: endpoint,
    GOOGLE_GEMINI_BASE_URL: endpoint,
    AICODE_ENDPOINT_URL: endpoint,
  };
  if (hasRealGeminiApiKey) launchEnv.GEMINI_API_KEY = geminiApiKey;
  else if (useSyntheticGeminiKey) launchEnv.GEMINI_API_KEY = 'custgrav-zero-patch-local';
  const envKeys = ['CLOUD_CODE_URL', 'GOOGLE_GEMINI_BASE_URL', 'AICODE_ENDPOINT_URL'];
  if (hasRealGeminiApiKey || useSyntheticGeminiKey) {
    envKeys.push('GEMINI_API_KEY');
  }
  if (options.dryRun) {
    return {
      action: 'launch',
      dryRun: true,
      executable: resolvedExecutable,
      endpoint,
      envKeys,
      preservedGeminiApiKey: hasRealGeminiApiKey,
      syntheticGeminiApiKey: useSyntheticGeminiKey,
    };
  }
  const proxy = await serviceCmd({
    command: 'start',
    port: options.port,
    dataDirectory: options.dataDirectory,
    open: false,
    showToken: Boolean(options.showToken),
    advertiseModelUrl: options.advertiseModelUrl,
  });
  await new Promise((resolve, reject) => {
    const child = spawnImpl(resolvedExecutable, [], {
      detached: true,
      stdio: 'ignore',
      windowsHide: false,
      shell: false,
      env: launchEnv,
    });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref?.();
      resolve();
    });
  });
  return {
    action: 'launch',
    dryRun: false,
    executable: resolvedExecutable,
    endpoint,
    proxy,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const options = parseZeroPatchArgs(process.argv.slice(2));
    if (options.help) {
      console.log(ZERO_PATCH_HELP_TEXT);
    } else {
      const result = await zeroPatchCommand(options);
      console.log(JSON.stringify(redactProxyToken(result, Boolean(options.showToken)), null, 2));
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
