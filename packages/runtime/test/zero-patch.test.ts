import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { allocateModelIdentities } from '../src/catalog/model-identity';
import { buildCloudCodeCatalog } from '../src/engine/catalog-injector';
import type { CustomModel } from '../src/engine/server';
import { HELP_TEXT, resolveCommand } from '../../cli/bin.mjs';
import { acquireLock, parseServiceOptions, serviceCommand } from '../../cli/commands/proxy.mjs';
import {
  assertNoPrimaryIdeConflict,
  editZeroPatchSetting,
  inspectPrimaryIdeConflict,
  parseZeroPatchArgs,
  zeroPatchCommand,
  zeroPatchPaths,
} from '../../cli/commands/zero-patch.mjs';

vi.setConfig({ hookTimeout: 20000, testTimeout: 20000 });

const directories: string[] = [];
const servers: http.Server[] = [];
const activeServices: Array<{ port: number; dataDirectory: string }> = [];

function makeTempDir(prefix = 'agy-zero-patch-'): string {
  // macOS exposes /private/var through /var; canonicalize temp roots so deliberate
  // linked-profile rejection is not confused with the system alias (matches ide.test.ts).
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  directories.push(dir);
  return dir;
}

async function unusedPort(): Promise<number> {
  const s = http.createServer();
  servers.push(s);
  await new Promise<void>((resolve) => s.listen(0, '127.0.0.1', resolve));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((resolve) => s.close(() => resolve()));
  return port;
}

function readHealth(port: number, token: string): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/_addon/health',
        method: 'GET',
        headers: { Authorization: `Bearer ${token}` },
      },
      (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (data += c));
        res.on('end', () => resolve({ status: res.statusCode || 0, body: JSON.parse(data) }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

afterEach(async () => {
  for (const svc of activeServices.splice(0)) {
    try {
      await serviceCommand({ command: 'stop', port: svc.port, dataDirectory: svc.dataDirectory, open: false });
    } catch {
      // ignore if already stopped
    }
  }
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  for (const dir of directories.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Item 1 opt-in zero-patch CLI fallback and advertiseModelUrl', () => {
  it('omits modelUrl by default in buildCloudCodeCatalog and includes it only with advertiseModelUrl: true', () => {
    const dir = makeTempDir();
    const model: CustomModel = {
      name: 'models/gpt-test',
      displayName: 'GPT Test',
      description: '',
      provider: 'openai',
      apiUrl: 'https://api.openai.com/v1/chat/completions',
      apiKey: 'secret',
      externalModelName: 'gpt-test',
      enabled: true,
    };
    const allocated = allocateModelIdentities(dir, [model]);
    const identities = new Map(allocated.map((entry) => [entry.name, entry]));
    const slug = identities.get(model.name)!.catalogId;

    const defaultCatalog = buildCloudCodeCatalog([model], identities, {}) as {
      models: Record<string, Record<string, unknown>>;
    };
    expect(defaultCatalog.models[slug]).toBeDefined();
    expect(defaultCatalog.models[slug].modelUrl).toBeUndefined();

    const advertisedCatalog = buildCloudCodeCatalog([model], identities, {}, { advertiseModelUrl: true }) as {
      models: Record<string, Record<string, unknown>>;
    };
    expect(advertisedCatalog.models[slug].modelUrl).toBe(`gemini-api://${slug}`);
  });

  it('registers zero-patch in CLI bin and supports --model-url on proxy service with mismatch detection', async () => {
    expect(HELP_TEXT).toContain('zero-patch');
    expect(resolveCommand(['zero-patch', 'status'])).toEqual({
      script: 'commands/zero-patch.mjs',
      args: ['status'],
    });

    const parsed = parseServiceOptions(['start', '--model-url', '--port', '51234']);
    expect(parsed.advertiseModelUrl).toBe(true);
    expect(parseServiceOptions(['start']).advertiseModelUrl).toBe(false);

    const dataDirectory = makeTempDir();
    const port = await unusedPort();
    activeServices.push({ port, dataDirectory });
    const started = await serviceCommand({
      command: 'start',
      port,
      dataDirectory,
      open: false,
      advertiseModelUrl: true,
    });
    expect(started.advertiseModelUrl).toBe(true);

    const token = new URLSearchParams(new URL(started.managementUrl).hash.slice(1)).get('token')!;
    const health = await readHealth(port, token);
    expect(health.status).toBe(200);
    expect(health.body.advertiseModelUrl).toBe(true);

    // Mismatched --model-url flag against already-running service fails explicitly
    await expect(
      serviceCommand({ command: 'start', port, dataDirectory, open: false, advertiseModelUrl: false }),
    ).rejects.toThrow(/advertiseModelUrl=true/);
  });

  it('removes trailing commas cleanly in JSONC, tracks state/backups, preserves edits, and enforces ownership', async () => {
    // Direct JSONC comma cleanup edge cases
    const removedTrailingComma = editZeroPatchSetting(
      '{\n  // comment\n  "editor.fontSize": 14,\n  "jetski.cloudCodeUrl": "http://127.0.0.1:50999",\n}',
      null,
    );
    expect(removedTrailingComma).toContain('"editor.fontSize": 14');
    expect(removedTrailingComma).not.toContain('cloudCodeUrl');
    expect(removedTrailingComma).not.toMatch(/,\s*\}/);

    const dir = makeTempDir();
    const settingsPath = path.join(dir, 'User', 'settings.json');
    const paths = zeroPatchPaths(settingsPath);
    const port = await unusedPort();

    // Unconfigured uninstall is a clean no-op
    const noop = await zeroPatchCommand({ command: 'uninstall', settings: settingsPath, port });
    expect(noop.status).toBe('unconfigured');
    expect(noop.changed).toBe(false);

    // Dry-run performs zero disk writes
    const drySync = await zeroPatchCommand({ command: 'sync-ide', settings: settingsPath, port, dryRun: true });
    expect(drySync.dryRun).toBe(true);
    expect(drySync.changed).toBe(true);
    expect(fs.existsSync(settingsPath)).toBe(false);
    expect(fs.existsSync(paths.directory)).toBe(false);

    // Sync creates settings with JSONC backup when originally absent, then uninstall unlinks cleanly
    await zeroPatchCommand({ command: 'sync-ide', settings: settingsPath, port });
    expect(JSON.parse(fs.readFileSync(settingsPath, 'utf8'))).toEqual({
      'jetski.cloudCodeUrl': `http://127.0.0.1:${port}`,
    });
    const fakeService = vi.fn(async () => ({ status: 'stopped' }));
    await zeroPatchCommand({ command: 'uninstall', settings: settingsPath, port }, { serviceCommandFn: fakeService });
    expect(fs.existsSync(settingsPath)).toBe(false);

    // Preserves comments and user additions; removes trailing comma when last entry
    const originalContent = '{\n  // User setting\n  "theme": "dark"\n}\n';
    fs.writeFileSync(settingsPath, originalContent, 'utf8');
    await zeroPatchCommand({ command: 'sync-ide', settings: settingsPath, port });
    const synced = fs.readFileSync(settingsPath, 'utf8');
    expect(synced).toContain('// User setting');
    expect(synced).toContain(`"http://127.0.0.1:${port}"`);

    // User adds another setting after sync; uninstall keeps user key and removes trailing comma cleanly
    const withUserAddition = synced.replace('"theme": "dark",', '"theme": "dark",\n  "user.custom": true,');
    fs.writeFileSync(settingsPath, withUserAddition, 'utf8');
    const uninstalled = await zeroPatchCommand(
      { command: 'uninstall', settings: settingsPath, port },
      { serviceCommandFn: fakeService },
    );
    expect(uninstalled.status).toBe('restored');
    const finalText = fs.readFileSync(settingsPath, 'utf8');
    expect(finalText).toContain('"user.custom": true');
    expect(finalText).not.toContain('cloudCodeUrl');
    expect(finalText).not.toMatch(/true,\s*\}/);

    // Ownership check refuses uninstall if another endpoint overwrote ours
    await zeroPatchCommand({ command: 'sync-ide', settings: settingsPath, port });
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ theme: 'dark', 'jetski.cloudCodeUrl': 'http://127.0.0.1:49999' }),
      'utf8',
    );
    await expect(
      zeroPatchCommand({ command: 'uninstall', settings: settingsPath, port }, { serviceCommandFn: fakeService }),
    ).rejects.toThrow(/OWNERSHIP_CONFLICT/);
  });

  it('enforces fail-closed primary conflict guard (including TOCTOU before rename) and rejects symlinks', async () => {
    const dir = makeTempDir();
    const settingsPath = path.join(dir, 'settings.json');
    fs.writeFileSync(settingsPath, '{}\n', 'utf8');
    const primaryDir = `${settingsPath}.custgrav-runtime`;
    const primaryLock = path.join(primaryDir, 'lock');
    const primaryState = path.join(primaryDir, 'state.json');

    // Primary lock blocks
    fs.mkdirSync(primaryDir, { recursive: true });
    fs.writeFileSync(primaryLock, '', 'utf8');
    expect(() => assertNoPrimaryIdeConflict(settingsPath)).toThrow(/PRIMARY_CONFLICT/);
    fs.unlinkSync(primaryLock);

    // Primary state prepared / active / corrupt block; restored allows
    for (const content of [
      JSON.stringify({ schema: 1, status: 'prepared' }),
      JSON.stringify({ schema: 1, status: 'active' }),
      '{corrupt-json',
    ]) {
      fs.writeFileSync(primaryState, content, 'utf8');
      expect(() => assertNoPrimaryIdeConflict(settingsPath)).toThrow(/PRIMARY_CONFLICT/);
    }
    fs.writeFileSync(primaryState, JSON.stringify({ schema: 1, status: 'restored' }), 'utf8');
    expect(inspectPrimaryIdeConflict(settingsPath)).toEqual({ conflict: false, status: 'restored' });

    // Symlinked primary dir blocks
    fs.rmSync(primaryDir, { recursive: true, force: true });
    const targetDir = makeTempDir('agy-real-primary-');
    fs.symlinkSync(targetDir, primaryDir, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => assertNoPrimaryIdeConflict(settingsPath)).toThrow(/PRIMARY_CONFLICT/);
    fs.rmSync(primaryDir, { recursive: true, force: true });

    // TOCTOU race right before rename fails closed without modifying settings.json
    const port = await unusedPort();
    await expect(
      zeroPatchCommand(
        { command: 'sync-ide', settings: settingsPath, port },
        {
          beforeSettingsRename: () => {
            fs.mkdirSync(primaryDir, { recursive: true });
            fs.writeFileSync(primaryLock, '', 'utf8');
          },
        },
      ),
    ).rejects.toThrow(/PRIMARY_CONFLICT/);
    expect(fs.readFileSync(settingsPath, 'utf8')).toBe('{}\n');
    fs.rmSync(primaryDir, { recursive: true, force: true });

    // Linked parent dir for settings fails UNSAFE_PATH
    const linkedSub = path.join(dir, 'linked-sub');
    fs.symlinkSync(targetDir, linkedSub, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(
      zeroPatchCommand({ command: 'sync-ide', settings: path.join(linkedSub, 'settings.json'), port }),
    ).rejects.toThrow(/UNSAFE_PATH/);
  });

  it('implements launch (preserving real GEMINI_API_KEY), install, detect, and CLI arg validation safely', async () => {
    expect(() => parseZeroPatchArgs(['unknown'])).toThrow(/Use one of/);
    expect(() => parseZeroPatchArgs(['launch', '--port', '80'])).toThrow(/INVALID_PORT/);
    const opts = parseZeroPatchArgs(['install', '--no-model-url', '--dry-run', '--port', '51111']);
    expect(opts.advertiseModelUrl).toBe(false);
    expect(opts.dryRun).toBe(true);
    expect(opts.syntheticGeminiApiKey).toBe(false);
    expect(parseZeroPatchArgs(['launch', '--synthetic-gemini-key']).syntheticGeminiApiKey).toBe(true);

    const dir = makeTempDir();
    const settingsPath = path.join(dir, 'User', 'settings.json');
    const exePath = path.join(dir, 'Antigravity.exe');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, '{}\n', 'utf8');
    fs.writeFileSync(exePath, 'stub', 'utf8');
    const port = await unusedPort();

    const spawnCalls: Array<{ cmd: string; env: NodeJS.ProcessEnv }> = [];
    const spawnFn = ((cmd: string, _args: readonly string[], options: { env: NodeJS.ProcessEnv }) => {
      spawnCalls.push({ cmd, env: options.env });
      const emitter = new EventEmitter() as EventEmitter & { unref?: () => void };
      emitter.unref = vi.fn();
      queueMicrotask(() => emitter.emit('spawn'));
      return emitter;
    }) as unknown as typeof import('node:child_process').spawn;

    const serviceStub = vi.fn(async (arg: { command: string; advertiseModelUrl?: boolean }) => ({
      status: arg.command === 'start' ? 'running' : 'stopped',
      endpoint: `http://127.0.0.1:${port}`,
      advertiseModelUrl: arg.advertiseModelUrl,
    }));

    // Default launch --dry-run does NOT inject synthetic GEMINI_API_KEY when unset
    const defaultDryLaunch = await zeroPatchCommand(
      { command: 'launch', settings: settingsPath, executable: exePath, port, dryRun: true },
      { env: { PATH: process.env.PATH }, spawnFn, serviceCommandFn: serviceStub },
    );
    expect(defaultDryLaunch.envKeys).toEqual(['CLOUD_CODE_URL', 'GOOGLE_GEMINI_BASE_URL', 'AICODE_ENDPOINT_URL']);
    expect(defaultDryLaunch.preservedGeminiApiKey).toBe(false);
    expect(defaultDryLaunch.syntheticGeminiApiKey).toBe(false);

    // Default launch omits GEMINI_API_KEY when unset
    await zeroPatchCommand(
      { command: 'launch', settings: settingsPath, executable: exePath, port },
      { env: { PATH: process.env.PATH }, spawnFn, serviceCommandFn: serviceStub },
    );
    expect(spawnCalls).toHaveLength(1);
    expect(spawnCalls[0].cmd).toBe(path.resolve(exePath));
    expect(spawnCalls[0].env.CLOUD_CODE_URL).toBe(`http://127.0.0.1:${port}`);
    expect(spawnCalls[0].env.GOOGLE_GEMINI_BASE_URL).toBe(`http://127.0.0.1:${port}`);
    expect(spawnCalls[0].env.AICODE_ENDPOINT_URL).toBe(`http://127.0.0.1:${port}`);
    expect(spawnCalls[0].env.GEMINI_API_KEY).toBeUndefined();
    expect(serviceStub).toHaveBeenCalledWith(
      expect.objectContaining({ command: 'start', advertiseModelUrl: true }),
    );

    // Opt-in --synthetic-gemini-key injects fallback sentinel when GEMINI_API_KEY is unset
    const syntheticDryLaunch = await zeroPatchCommand(
      { command: 'launch', settings: settingsPath, executable: exePath, port, dryRun: true, syntheticGeminiApiKey: true },
      { env: { PATH: process.env.PATH }, spawnFn, serviceCommandFn: serviceStub },
    );
    expect(syntheticDryLaunch.envKeys).toEqual([
      'CLOUD_CODE_URL',
      'GOOGLE_GEMINI_BASE_URL',
      'AICODE_ENDPOINT_URL',
      'GEMINI_API_KEY',
    ]);
    expect(syntheticDryLaunch.preservedGeminiApiKey).toBe(false);
    expect(syntheticDryLaunch.syntheticGeminiApiKey).toBe(true);

    await zeroPatchCommand(
      { command: 'launch', settings: settingsPath, executable: exePath, port, syntheticGeminiApiKey: true },
      { env: { PATH: process.env.PATH }, spawnFn, serviceCommandFn: serviceStub },
    );
    expect(spawnCalls[1].env.GEMINI_API_KEY).toBe('custgrav-zero-patch-local');

    // Real user GEMINI_API_KEY is preserved verbatim (even if --synthetic-gemini-key is passed)
    const preservedDryLaunch = await zeroPatchCommand(
      { command: 'launch', settings: settingsPath, executable: exePath, port, dryRun: true, syntheticGeminiApiKey: true },
      { env: { GEMINI_API_KEY: 'AIza-user-real-key' }, spawnFn, serviceCommandFn: serviceStub },
    );
    expect(preservedDryLaunch.envKeys).toContain('GEMINI_API_KEY');
    expect(preservedDryLaunch.preservedGeminiApiKey).toBe(true);
    expect(preservedDryLaunch.syntheticGeminiApiKey).toBe(false);

    await zeroPatchCommand(
      { command: 'launch', settings: settingsPath, executable: exePath, port },
      { env: { GEMINI_API_KEY: 'AIza-user-real-key' }, spawnFn, serviceCommandFn: serviceStub },
    );
    expect(spawnCalls[2].env.GEMINI_API_KEY).toBe('AIza-user-real-key');

    // Blank keys (including mixed-case variants on win32) are omitted in both preview and child environment.
    for (const envVariant of [
      { GEMINI_API_KEY: '' },
      { GEMINI_API_KEY: '  ' },
      { gemini_api_key: '  ' },
    ] as const) {
      const hooks = { env: envVariant, spawnFn, serviceCommandFn: serviceStub };
      const launchOptions = { command: 'launch', settings: settingsPath, executable: exePath, port };
      const preview = await zeroPatchCommand({ ...launchOptions, dryRun: true }, hooks);
      expect(preview.envKeys).not.toContain('GEMINI_API_KEY');
      expect(preview.preservedGeminiApiKey).toBe(false);
      expect(preview.syntheticGeminiApiKey).toBe(false);
      await zeroPatchCommand(launchOptions, hooks);
      const childEnv = spawnCalls.at(-1)?.env ?? {};
      expect(Object.keys(childEnv).some((key) => key.toLowerCase() === 'gemini_api_key')).toBe(false);
    }

    // Opt-in --synthetic-gemini-key strips blank mixed-case gemini_api_key without leaving duplicates
    const mixedSynthHooks = { env: { gemini_api_key: '  ' }, spawnFn, serviceCommandFn: serviceStub };
    await zeroPatchCommand(
      { command: 'launch', settings: settingsPath, executable: exePath, port, syntheticGeminiApiKey: true },
      mixedSynthHooks,
    );
    const mixedChildEnv = spawnCalls.at(-1)?.env ?? {};
    expect(mixedChildEnv).not.toHaveProperty('gemini_api_key');
    expect(mixedChildEnv.GEMINI_API_KEY).toBe('custgrav-zero-patch-local');

    // install starts service + writes settings; detect finds executable
    const detected = await zeroPatchCommand(
      { command: 'detect', settings: settingsPath, executable: exePath, port },
      { serviceCommandFn: serviceStub },
    );
    expect(detected.executable).toBe(path.resolve(exePath));

    const installed = await zeroPatchCommand(
      { command: 'install', settings: settingsPath, port: String(port) as unknown as number },
      { serviceCommandFn: serviceStub },
    );
    expect(installed.ide.status).toBe('configured');
    expect(JSON.parse(fs.readFileSync(settingsPath, 'utf8'))['jetski.cloudCodeUrl']).toBe(`http://127.0.0.1:${port}`);
    const savedState = JSON.parse(fs.readFileSync(zeroPatchPaths(settingsPath).state, 'utf8'));
    expect(savedState.port).toBe(port);
    expect(typeof savedState.port).toBe('number');

    // Surgical uninstall restores prior user jetski.cloudCodeUrl when settings.json was edited after sync-ide
    await zeroPatchCommand({ command: 'uninstall', settings: settingsPath, port }, { serviceCommandFn: serviceStub });
    fs.writeFileSync(settingsPath, JSON.stringify({ 'jetski.cloudCodeUrl': 'https://custom.example', theme: 'dark' }), 'utf8');
    await zeroPatchCommand({ command: 'sync-ide', settings: settingsPath, port });
    fs.writeFileSync(
      settingsPath,
      JSON.stringify({ 'jetski.cloudCodeUrl': `http://127.0.0.1:${port}`, theme: 'dark', extraKey: 1 }),
      'utf8',
    );
    await zeroPatchCommand(
      { command: 'uninstall', settings: settingsPath, port },
      { serviceCommandFn: serviceStub },
    );
    const restoredAfterEdit = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    expect(restoredAfterEdit).toEqual({ 'jetski.cloudCodeUrl': 'https://custom.example', theme: 'dark', extraKey: 1 });

    // Failed install rolls back newly started proxy daemon instead of leaving it orphaned
    const rollbackCalls: string[] = [];
    const rollbackService = vi.fn(async (arg: { command: string }) => {
      rollbackCalls.push(arg.command);
      return { status: arg.command === 'start' ? 'running' : 'stopped' };
    });
    await expect(
      zeroPatchCommand(
        { command: 'install', settings: settingsPath, port },
        {
          serviceCommandFn: rollbackService,
          beforeSettingsRename: () => {
            throw new Error('SIMULATED_SYNC_FAILURE');
          },
        },
      ),
    ).rejects.toThrow(/SIMULATED_SYNC_FAILURE/);
    expect(rollbackCalls).toEqual(['status', 'start', 'stop']);
  });

  it('fails closed in zeroPatchCommand status on corrupt state, tampered backup, and symlinked state', async () => {
    const dir = makeTempDir();
    const settingsPath = path.join(dir, 'User', 'settings.json');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, '{}\n', 'utf8');
    const port = await unusedPort();
    const fakeService = vi.fn(async () => ({ status: 'stopped' }));

    // Absent state does not throw
    const absent = await zeroPatchCommand(
      { command: 'status', settings: settingsPath, port },
      { serviceCommandFn: fakeService },
    );
    expect(absent.applied).toBe(false);

    // Corrupt state.json throws INVALID_STATE instead of returning applied: false
    const paths = zeroPatchPaths(settingsPath);
    fs.mkdirSync(paths.directory, { recursive: true });
    fs.writeFileSync(paths.state, '{not-valid-json', 'utf8');
    await expect(
      zeroPatchCommand({ command: 'status', settings: settingsPath, port }, { serviceCommandFn: fakeService }),
    ).rejects.toThrow(/INVALID_STATE/);

    // Tampered backup throws BACKUP_INVALID
    fs.rmSync(paths.directory, { recursive: true, force: true });
    await zeroPatchCommand({ command: 'sync-ide', settings: settingsPath, port });
    fs.writeFileSync(paths.backup, '{"tampered":true}\n', 'utf8');
    await expect(
      zeroPatchCommand({ command: 'status', settings: settingsPath, port }, { serviceCommandFn: fakeService }),
    ).rejects.toThrow(/BACKUP_INVALID/);

    // Symlinked state directory throws UNSAFE_PATH
    fs.rmSync(paths.directory, { recursive: true, force: true });
    const realTarget = makeTempDir('agy-zp-link-target-');
    fs.symlinkSync(realTarget, paths.directory, process.platform === 'win32' ? 'junction' : 'dir');
    await expect(
      zeroPatchCommand({ command: 'status', settings: settingsPath, port }, { serviceCommandFn: fakeService }),
    ).rejects.toThrow(/UNSAFE_PATH/);
  });

  it('recovers stale-PID zero-patch locks, refuses live locks, and keeps proxy acquireLock release idempotent without ENOENT', async () => {
    const dir = makeTempDir();
    const settingsPath = path.join(dir, 'User', 'settings.json');
    fs.mkdirSync(path.dirname(settingsPath), { recursive: true });
    fs.writeFileSync(settingsPath, '{}\n', 'utf8');
    const paths = zeroPatchPaths(settingsPath);
    const port = await unusedPort();

    // Live PID lock refuses with INSTALL_BUSY
    fs.mkdirSync(paths.directory, { recursive: true });
    fs.writeFileSync(paths.lock, JSON.stringify({ pid: process.pid, token: 'live-token' }), 'utf8');
    await expect(zeroPatchCommand({ command: 'sync-ide', settings: settingsPath, port })).rejects.toThrow(
      /INSTALL_BUSY/,
    );

    // Dead PID lock is atomically reclaimed
    const realKill = process.kill.bind(process);
    const killSpy = vi.spyOn(process, 'kill').mockImplementation((pid: number, signal?: string | number) => {
      if (pid === 999998 && signal === 0) {
        throw Object.assign(new Error('No such process'), { code: 'ESRCH' });
      }
      return realKill(pid, signal as number);
    });
    try {
      fs.writeFileSync(paths.lock, JSON.stringify({ pid: 999998, token: 'dead-token' }), 'utf8');
      const synced = await zeroPatchCommand({ command: 'sync-ide', settings: settingsPath, port });
      expect(synced.status).toBe('configured');
      expect(fs.existsSync(paths.lock)).toBe(false);
    } finally {
      killSpy.mockRestore();
    }

    // proxy.mjs acquireLock double release never throws ENOENT (even if unlinked externally)
    const dataDirectory = makeTempDir('agy-proxy-lock-');
    const release = acquireLock({ dataDirectory }, 'run.lock');
    expect(() => release()).not.toThrow();
    expect(() => release()).not.toThrow();

    const releaseExternal = acquireLock({ dataDirectory }, 'run.lock');
    fs.unlinkSync(path.join(dataDirectory, '.ide-proxy', 'run.lock'));
    expect(() => releaseExternal()).not.toThrow();

    // proxy.mjs rejects option values starting with '--' and hides management token by default in CLI args
    expect(() => parseServiceOptions(['start', '--port', '--open'])).toThrow(/Unknown or incomplete option/);
    expect(() => parseServiceOptions(['start', '--data-dir', '--model-url'])).toThrow(/Unknown or incomplete option/);
    expect(parseServiceOptions(['start']).showToken).toBe(false);
    expect(parseServiceOptions(['start', '--show-token']).showToken).toBe(true);
    expect(parseServiceOptions(['--help'])).toEqual({ help: true });
    expect(parseZeroPatchArgs(['--help'])).toEqual({ help: true });
    expect(parseZeroPatchArgs(['install']).showToken).toBe(false);
    expect(parseZeroPatchArgs(['install', '--show-token']).showToken).toBe(true);
  });

  it('omits managementUrl token when proxy start is invoked with parsed default CLI options', async () => {
    const dataDirectory = makeTempDir('agy-proxy-token-');
    const port = await unusedPort();
    activeServices.push({ port, dataDirectory });
    const defaultCliOpts = parseServiceOptions(['start', '--port', String(port), '--data-dir', dataDirectory]);
    const started = await serviceCommand(defaultCliOpts);
    expect(started.status).toBe('running');
    expect(started).not.toHaveProperty('managementUrl');

    const withTokenOpts = parseServiceOptions([
      'start',
      '--port',
      String(port),
      '--data-dir',
      dataDirectory,
      '--show-token',
    ]);
    const startedWithToken = await serviceCommand(withTokenOpts);
    expect(startedWithToken.managementUrl).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/_addon/#token=[a-f0-9]{64}$`));
  });

  it('allows symlinked regular executables during zero-patch detect while keeping settings noLinks strict', async () => {
    const dir = makeTempDir('agy-zp-bin-');
    const realExe = path.join(dir, 'real-antigravity');
    const linkedExe = path.join(dir, 'antigravity-link');
    const settingsPath = path.join(dir, 'settings.json');
    fs.writeFileSync(realExe, 'stub-binary', 'utf8');
    fs.writeFileSync(settingsPath, '{}\n', 'utf8');
    try {
      fs.symlinkSync(realExe, linkedExe, 'file');
    } catch (error) {
      if (process.platform === 'win32' && (error as NodeJS.ErrnoException)?.code === 'EPERM') {
        return;
      }
      throw error;
    }
    const fakeService = vi.fn(async () => ({ status: 'stopped' }));
    const detected = await zeroPatchCommand(
      { command: 'detect', settings: settingsPath, executable: linkedExe, port: await unusedPort() },
      { serviceCommandFn: fakeService },
    );
    expect(detected.executable).toBe(fs.realpathSync(realExe));
  });
});
