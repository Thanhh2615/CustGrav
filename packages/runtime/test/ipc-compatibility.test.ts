import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createModelManager } from '../src/catalog/model-management';
import { createModelActions } from '../src/catalog/model-actions';
import * as path from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { buildPreloadSource } from '../../cli/build/bundle-overlay.mjs';

const fixtureHomes: string[] = [];
afterEach(() => {
  for (const home of fixtureHomes.splice(0)) rmSync(home, { recursive: true, force: true });
});

type Handler = (...args: unknown[]) => unknown;

// Execute the production CommonJS addon modules with an explicit Electron boundary.
// No app, shell or network operation runs here; model files use isolated temporary homes.
const compiled = new Map([
  ...[['customIpc', 'ipc-bridge'], ['contextUsagePreload', 'context-usage-preload']].map(([name, file]): [string, string] => [
    name,
    ts.transpileModule(readFileSync(path.resolve('packages/runtime/src/host', `${file}.ts`), 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    }).outputText,
  ]),
  ['customPreload', buildPreloadSource()],
]);

function loadModule(name: string, dependencies: Record<string, unknown>, globals: Record<string, unknown> = {}) {
  const module = { exports: {} as Record<string, Handler> };
  runInNewContext(compiled.get(name)!, {
    module,
    exports: module.exports,
    require: (id: string) => {
      if (!Object.hasOwn(dependencies, id)) throw new Error(`Unexpected dependency: ${id}`);
      return dependencies[id];
    },
    process,
    console,
    URL,
    setTimeout: (...args: unknown[]) => setTimeout(...(args as Parameters<typeof setTimeout>)),
    clearTimeout: (id: unknown) => clearTimeout(id as ReturnType<typeof setTimeout>),
    ...globals,
  });
  return module.exports;
}

function createFixture() {
  const handlers = new Map<string, Handler>();
  const listeners = new Map<string, Set<Handler>>();
  const exposed: Record<string, Record<string, Handler>> = {};
  const stat = vi.fn();
  const homePath = mkdtempSync(path.join(tmpdir(), 'custgrav-ipc-'));
  fixtureHomes.push(homePath);
  let savedModels = '{"models":[]}';
  const readFile = vi.fn(async () => savedModels);
  const writeFile = vi.fn(async (_filename: string, contents: string) => {
    savedModels = contents;
  });
  const mkdir = vi.fn();
  const showOpenDialog = vi.fn();
  const showItemInFolder = vi.fn();
  let responseStatus = 200;
  const request = vi.fn((_options: unknown, onResponse: (response: unknown) => void) => ({
    setTimeout: vi.fn(),
    on: vi.fn(),
    end: () => onResponse({ statusCode: responseStatus, resume: vi.fn() }),
  }));
  const send = vi.fn((channel: string, ...args: unknown[]) => {
    for (const callback of listeners.get(channel) || []) callback({}, ...args);
  });
  const electron = {
    app: { isPackaged: false, getPath: () => homePath },
    BrowserWindow: { getAllWindows: () => [{ webContents: { send } }] },
    dialog: { showOpenDialog },
    shell: { showItemInFolder },
    ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
    ipcRenderer: {
      invoke: async (channel: string, ...args: unknown[]) => {
        const handler = handlers.get(channel);
        if (!handler) throw new Error(`No handler registered for ${channel}`);
        return handler({ senderFrame: { url: 'https://127.0.0.1:50999/' } }, ...args);
      },
      on: (channel: string, callback: Handler) => {
        if (!listeners.has(channel)) listeners.set(channel, new Set());
        listeners.get(channel)!.add(callback);
      },
      removeListener: (channel: string, callback: Handler) => listeners.get(channel)?.delete(callback),
    },
    contextBridge: {
      exposeInMainWorld: (name: string, api: Record<string, Handler>) => {
        exposed[name] = api;
      },
    },
    webFrame: {},
  };
  const dependencies = {
    electron,
    path,
    'node:path': path,
    'node:fs': fs,
    '../catalog/model-management': { createModelManager },
    '../catalog/model-actions': { createModelActions },
    child_process: {},
    'node:child_process': {},
    'electron-log/main': {},
    'fs/promises': { stat, readFile, writeFile, mkdir },
    http: { request },
    https: { request },
    '../vault/crypto-store': {
      encryptString: (value: string) => `encrypted:${value}`,
      decryptString: (value: string) => value.replace(/^encrypted:/, ''),
    },
  };
  const customIpc = loadModule('customIpc', dependencies);
  customIpc.registerCustomModelHandlers();
  const globals = { window: { addEventListener: vi.fn() } };
  loadModule('customPreload', dependencies, globals);
  loadModule('contextUsagePreload', dependencies, globals);
  return {
    handlers,
    app: electron.app,
    invoke: electron.ipcRenderer.invoke,
    invokeWithEvent: async (event: unknown, channel: string, ...args: unknown[]) => {
      const handler = handlers.get(channel);
      if (!handler) throw new Error(`No handler registered for ${channel}`);
      return handler(event, ...args);
    },
    readFile,
    writeFile,
    mkdir,
    homePath,
    exposed,
    stat,
    showOpenDialog,
    showItemInFolder,
    send,
    request,
    setResponseStatus: (status: number) => {
      responseStatus = status;
    },
  };
}

describe('standalone custom model addon', () => {
  it('registers only addon storage channels and exposes no replacement renderer APIs', () => {
    const fixture = createFixture();
    expect([...fixture.handlers.keys()]).toEqual([
      'storage:get-custom-models',
      'storage:save-custom-model',
      'storage:set-model-reasoning-effort',
      'storage:check-upstream-update',
      'storage:apply-upstream-update',
      'storage:open-upstream-url',
      'storage:delete-custom-model',
      'storage:test-model-connection',
      'storage:test-model-generation',
      'storage:test-model-tools',
      'storage:create-effort-variants',
      'storage:get-provider-presets',
      'storage:discover-models',
      'storage:discover-local',
      'storage:export-custom-models',
      'storage:import-custom-models',
      'storage:get-gateway',
      'storage:save-gateway',
      'storage:test-gateway',
      'storage:import-gateway-models',
      'storage:sync-gateway-models',
      'storage:open-gateway-dashboard',
      'storage:google-login',
      'storage:google-login-cancel',
      'storage:google-test-account',
      'storage:google-account-prepare',
      'storage:google-pool-status',
      'storage:google-link-account',
      'storage:google-select-account',
      'storage:google-remove-account',
      'storage:get-diagnostics',
      'storage:clear-diagnostics',
      'storage:get-overview',
      'storage:reset-circuits',
      'storage:get-chat-context-usage',
      'storage:get-orchestrator-roles-config',
      'storage:save-orchestrator-roles-config',
      'storage:reset-orchestrator-roles-config',
      'storage:refresh-model-metadata',
      'storage:restart-runtime',
    ]);
    expect(fixture.exposed).toEqual({});
  });

  it('handles storage:restart-runtime safely across relaunch and non-relaunch hosts', async () => {
    const fixture = createFixture();
    await expect(fixture.invoke('storage:restart-runtime')).resolves.toMatchObject({
      success: true,
      mode: 'proxy-reload',
      resetCircuits: expect.any(Number),
    });

    const relaunch = vi.fn();
    const quit = vi.fn();
    (fixture.app as Record<string, unknown>).relaunch = relaunch;
    (fixture.app as Record<string, unknown>).quit = quit;
    vi.useFakeTimers();
    try {
      await expect(fixture.invoke('storage:restart-runtime')).resolves.toMatchObject({
        success: true,
        mode: 'app-relaunch',
      });
      await expect(fixture.invoke('storage:restart-runtime')).resolves.toMatchObject({
        success: true,
        mode: 'app-relaunch',
      });
      await vi.advanceTimersByTimeAsync(150);
      expect(relaunch).toHaveBeenCalledTimes(1);
      expect(quit).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
    await expect(fixture.invoke('storage:apply-upstream-update')).resolves.toMatchObject({
      success: false,
      updateCommand: expect.stringContaining('git pull --ff-only'),
    });
  });

  it('resets relaunchScheduled when quit throws and after 50s fallback, and refuses dangling symlink at helperPath', async () => {
    const fixture = createFixture();
    const relaunch = vi.fn();
    let shouldThrow = true;
    const quit = vi.fn(() => {
      if (shouldThrow) throw new Error('simulated quit failure');
    });
    (fixture.app as Record<string, unknown>).relaunch = relaunch;
    (fixture.app as Record<string, unknown>).quit = quit;
    vi.useFakeTimers();
    try {
      await expect(fixture.invoke('storage:restart-runtime')).resolves.toMatchObject({
        success: true,
        mode: 'app-relaunch',
      });
      await vi.advanceTimersByTimeAsync(150);
      expect(relaunch).toHaveBeenCalledTimes(1);
      expect(quit).toHaveBeenCalledTimes(1);

      // Because quit() threw, relaunchScheduled must have reset so a retry is not ignored
      shouldThrow = false;
      await expect(fixture.invoke('storage:restart-runtime')).resolves.toMatchObject({
        success: true,
        mode: 'app-relaunch',
      });
      await vi.advanceTimersByTimeAsync(150);
      expect(relaunch).toHaveBeenCalledTimes(2);
      expect(quit).toHaveBeenCalledTimes(2);

      // Even if quit() does not throw (e.g., before-quit cancels exit), 50s fallback resets relaunchScheduled
      await vi.advanceTimersByTimeAsync(50_000);
      await expect(fixture.invoke('storage:restart-runtime')).resolves.toMatchObject({
        success: true,
        mode: 'app-relaunch',
      });
      await vi.advanceTimersByTimeAsync(150);
      expect(relaunch).toHaveBeenCalledTimes(3);
      expect(quit).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }

    // Dangling symlink at helperPath must be refused via lstatSync even when existsSync returns false
    const fakeRepo = mkdtempSync(path.join(tmpdir(), 'custgrav-ipc-repo-'));
    fixtureHomes.push(fakeRepo);
    const cliBin = path.join(fakeRepo, 'packages', 'cli', 'bin.mjs');
    fs.mkdirSync(path.dirname(cliBin), { recursive: true });
    fs.writeFileSync(cliBin, 'process.exit(0);\n', 'utf8');
    fs.mkdirSync(path.join(fakeRepo, 'packages', 'runtime', 'dist'), { recursive: true });
    fs.writeFileSync(path.join(fakeRepo, 'packages', 'runtime', 'dist', 'manifest.json'), '{"version":1}\n', 'utf8');

    const handlers = new Map<string, Handler>();
    const symlinkHome = mkdtempSync(path.join(tmpdir(), 'custgrav-ipc-symlink-'));
    fixtureHomes.push(symlinkHome);
    const wrappedFs = {
      ...fs,
      existsSync: (target: fs.PathLike) =>
        String(target).includes('custgrav-apply-update-') ? false : fs.existsSync(target),
      lstatSync: ((target: fs.PathLike, ...rest: unknown[]) =>
        String(target).includes('custgrav-apply-update-')
          ? ({ isSymbolicLink: () => true } as fs.Stats)
          : (fs.lstatSync as (...args: unknown[]) => fs.Stats)(target, ...rest)) as typeof fs.lstatSync,
    };
    const customIpc = loadModule('customIpc', {
      electron: {
        app: { isPackaged: false, getPath: () => symlinkHome, quit: vi.fn(), relaunch: vi.fn() },
        ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
        shell: { openExternal: vi.fn() },
      },
      path,
      'node:path': path,
      'node:fs': wrappedFs,
      'node:child_process': { spawn: vi.fn() },
      '../vault/crypto-store': {
        encryptString: (value: string) => value,
        decryptString: (value: string) => value,
      },
      '../catalog/model-management': {
        createModelManager: (dir: string, codecArg: unknown, openExt: (u: string) => Promise<void>) =>
          createModelManager(dir, codecArg as { encryptString(v: string): string; decryptString(v: string): string }, openExt, {
            inspectAutoUpdate: () => ({
              canAutoUpdate: true,
              mode: 'desktop-staged',
              repoRoot: fakeRepo,
              resources: fakeRepo,
              currentBranch: 'main',
              updateCommand: 'git pull --ff-only',
            }),
            runCommand: async (_file, args) => {
              if (args.includes('HEAD')) return { stdout: '1111111aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', stderr: '' };
              if (args.includes('origin/main')) return { stdout: '2222222bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', stderr: '' };
              return { stdout: '', stderr: '' };
            },
          }),
      },
      '../catalog/model-actions': { createModelActions },
    }, { Error });
    customIpc.registerCustomModelHandlers();
    const applyHandler = handlers.get('storage:apply-upstream-update')!;
    await expect(applyHandler({ senderFrame: { url: 'https://127.0.0.1:50999/' } })).resolves.toMatchObject({
      success: false,
      error: expect.stringContaining('Refusing to overwrite symlinked updater helper path'),
    });
  });

  it('rejects storage:restart-runtime while storage:apply-upstream-update is in flight', async () => {
    const home = mkdtempSync(path.join(tmpdir(), 'custgrav-actions-lock-'));
    fixtureHomes.push(home);
    let releaseGit!: () => void;
    const gitGate = new Promise<void>((resolve) => {
      releaseGit = resolve;
    });
    const manager = createModelManager(
      home,
      {
        encryptString: (v) => v,
        decryptString: (v) => v,
      },
      async () => undefined,
      {
        inspectAutoUpdate: () => ({
          canAutoUpdate: true,
          mode: 'desktop-staged',
          repoRoot: home,
          currentBranch: 'main',
          updateCommand: 'git pull --ff-only && npm run build && custgrav up',
        }),
        runCommand: async () => {
          await gitGate;
          throw new Error('stop after gate');
        },
      },
    );
    const onRestartRuntime = vi.fn(() => ({ mode: 'app-relaunch' as const, message: 'Restarting Antigravity…' }));
    const actions = createModelActions(manager, { onRestartRuntime });

    const pendingUpdate = actions['storage:apply-upstream-update']() as Promise<{ success: boolean }>;
    await expect(actions['storage:restart-runtime']()).resolves.toEqual({
      success: false,
      error: 'An update is currently running. Wait for it to finish before restarting.',
    });
    expect(onRestartRuntime).not.toHaveBeenCalled();

    releaseGit();
    await expect(pendingUpdate).resolves.toMatchObject({ success: false });
    await expect(actions['storage:restart-runtime']()).resolves.toMatchObject({
      success: true,
      mode: 'app-relaunch',
    });
    expect(onRestartRuntime).toHaveBeenCalledTimes(1);
  });

  it('persists, masks, edits and deletes models using the existing configuration location', async () => {
    const fixture = createFixture();
    const model = {
      name: 'models/my-model',
      displayName: 'My model',
      provider: 'openai',
      apiUrl: 'https://provider.example/v1',
      apiKey: 'secret-long-api-key',
      externalModelName: 'provider-model',
    };
    await expect(fixture.invoke('storage:save-custom-model', { ...model })).resolves.toEqual({ success: true });
    const filename = path.join(fixture.homePath, '.gemini', 'antigravity', 'custom_models.json');
    const persisted = JSON.parse(readFileSync(filename, 'utf8'));
    expect(persisted.models).toEqual([{ ...model, apiKey: 'encrypted:secret-long-api-key', encrypted: true }]);

    const models = (await fixture.invoke('storage:get-custom-models')) as Array<typeof model>;
    expect(models[0].apiKey).toBe('********');
    await fixture.invoke('storage:save-custom-model', { ...models[0], displayName: 'Renamed model' });
    const edited = JSON.parse(readFileSync(filename, 'utf8'));
    expect(edited.models).toHaveLength(1);
    expect(edited.models[0]).toMatchObject({
      displayName: 'Renamed model',
      apiKey: 'encrypted:secret-long-api-key',
      encrypted: true,
    });

    await expect(fixture.invoke('storage:delete-custom-model', model.name)).resolves.toEqual({ success: true });
    await expect(fixture.invoke('storage:get-custom-models')).resolves.toEqual([]);
  });

  it('serves a secret-free overview and resets circuit breakers over IPC', async () => {
    const fixture = createFixture();
    const model = {
      name: 'models/overview-ipc',
      displayName: 'Overview IPC',
      provider: 'openai',
      apiUrl: 'https://provider.example/v1',
      apiKey: 'secret-long-api-key',
      customHeaders: { 'x-tenant': 'private-header-value' },
      externalModelName: 'overview',
      fallbackModels: ['models/missing-ipc', 'models/overview-ipc'],
    };
    await expect(fixture.invoke('storage:save-custom-model', { ...model })).resolves.toEqual({ success: true });

    const overview = (await fixture.invoke('storage:get-overview')) as {
      success: boolean;
      models: Array<{ name: string; routingWarnings: string[] }>;
    };
    expect(overview.success).toBe(true);
    const saved = overview.models.find((entry) => entry.name === model.name)!;
    expect(saved.routingWarnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('Missing fallback target'),
        expect.stringContaining('Self-referencing fallback'),
      ]),
    );
    const serialized = JSON.stringify(overview);
    expect(serialized).not.toContain(model.apiKey);
    expect(serialized).not.toContain(model.customHeaders['x-tenant']);

    await expect(fixture.invoke('storage:reset-circuits')).resolves.toMatchObject({
      success: true,
      reset: expect.any(Number),
      circuits: { tracked: expect.any(Number), open: expect.any(Number), probing: expect.any(Number) },
    });
  });

  it('keeps provider connectivity failures available through its own IPC handler', async () => {
    const fixture = createFixture();

    await expect(
      fixture.invoke('storage:test-model-connection', {
        apiUrl: 'file:///not-an-api',
        provider: 'openai',
      }),
    ).resolves.toMatchObject({ success: false, error: expect.stringContaining('HTTP(S)') });
  });

  it('persists and clears reasoningEffort via both undefined and JSON-serialized null', async () => {
    const fixture = createFixture();
    const model = {
      name: 'models/codex-rpc',
      displayName: 'Codex RPC',
      provider: 'openai',
      apiUrl: 'https://provider.example/v1',
      apiKey: 'secret-long-api-key',
      externalModelName: 'codex-rpc',
      reasoningEffort: 'low',
    };
    await expect(fixture.invoke('storage:save-custom-model', { ...model })).resolves.toEqual({ success: true });

    await expect(
      fixture.invoke(
        'storage:set-model-reasoning-effort',
        { name: model.name, provider: 'openai', apiUrl: model.apiUrl, externalModelName: model.externalModelName },
        'high',
      ),
    ).resolves.toEqual({ success: true });
    let saved = (await fixture.invoke('storage:get-custom-models')) as Array<typeof model>;
    expect(saved[0].reasoningEffort).toBe('high');

    // Standalone JSON HTTP RPC serializes `undefined` as `null` when clearing effort back to Default.
    await expect(
      fixture.invoke(
        'storage:set-model-reasoning-effort',
        { name: model.name, provider: 'openai', apiUrl: model.apiUrl, externalModelName: model.externalModelName },
        null,
      ),
    ).resolves.toEqual({ success: true });
    saved = (await fixture.invoke('storage:get-custom-models')) as Array<typeof model>;
    expect(saved[0].reasoningEffort).toBeUndefined();

    // Direct Electron IPC passes `undefined` when clearing effort back to Default.
    await expect(
      fixture.invoke(
        'storage:set-model-reasoning-effort',
        { name: model.name, provider: 'openai', apiUrl: model.apiUrl, externalModelName: model.externalModelName },
        'medium',
      ),
    ).resolves.toEqual({ success: true });
    await expect(
      fixture.invoke(
        'storage:set-model-reasoning-effort',
        { name: model.name, provider: 'openai', apiUrl: model.apiUrl, externalModelName: model.externalModelName },
        undefined,
      ),
    ).resolves.toEqual({ success: true });
    saved = (await fixture.invoke('storage:get-custom-models')) as Array<typeof model>;
    expect(saved[0].reasoningEffort).toBeUndefined();

    for (const [name, provider, apiFormat] of [
      ['models/anthropic-rpc', 'anthropic', 'anthropic'],
      ['models/google-rpc', 'google', 'google'],
    ] as const) {
      await expect(
        fixture.invoke('storage:save-custom-model', { ...model, name, provider, apiFormat }),
      ).resolves.toEqual({ success: true });
      await expect(
        fixture.invoke(
          'storage:set-model-reasoning-effort',
          { name, provider, apiFormat, apiUrl: model.apiUrl, externalModelName: model.externalModelName },
          'high',
        ),
      ).resolves.toEqual({ success: true });
      const all = (await fixture.invoke('storage:get-custom-models')) as Array<typeof model>;
      expect(all.find((m) => m.name === name)?.reasoningEffort).toBe('high');
    }
  });

  it('enforces WINDOW_ORIGIN-aware IPC senderFrame validation across all registered channels with zero side effects', async () => {
    const fixture = createFixture();
    for (const allowedUrl of [
      'https://127.0.0.1:50999/',
      'https://127.0.0.1/',
      'https://localhost:50999/index.html',
      'https://localhost/',
      'http://127.0.0.1:50999/',
      'http://127.0.0.1/',
      'http://localhost/',
      'file:///app/index.html',
      'app://antigravity/index.html',
      'vscode-file://vscode-app/index.html',
    ]) {
      await expect(
        fixture.invokeWithEvent({ senderFrame: { url: allowedUrl } }, 'storage:get-custom-models'),
      ).resolves.toEqual([]);
    }

    const deniedEvents = [
      {},
      { senderFrame: null },
      { senderFrame: { url: '' } },
      { senderFrame: { url: 'https://evil.example/' } },
      { senderFrame: { url: 'http://192.168.1.5:50999/' } },
      { senderFrame: { url: 'https://127.0.0.1.evil.example/' } },
      { senderFrame: { url: 'https://user:pass@127.0.0.1:50999/' } },
      { senderFrame: { url: 'http://user@localhost/' } },
      { senderFrame: { url: 'data:text/html,<h1>x</h1>' } },
      { senderFrame: { url: 'javascript:alert(1)' } },
      { senderFrame: { url: 'file://evil.host/share/index.html' } },
      { senderFrame: { url: 'file:////server/share/index.html' } },
      { senderFrame: { url: 'file:///%5C%5Cserver/share/index.html' } },
    ];

    for (const deniedEvent of deniedEvents) {
      await expect(fixture.invokeWithEvent(deniedEvent, 'storage:get-custom-models')).rejects.toThrow(
        'IPC_ORIGIN_DENIED',
      );
    }

    // Every single registered IPC channel must reject untrusted origins before mutating state.
    const foreign = { senderFrame: { url: 'https://evil.example/' } };
    for (const channel of fixture.handlers.keys()) {
      await expect(fixture.invokeWithEvent(foreign, channel, {})).rejects.toThrow('IPC_ORIGIN_DENIED');
    }
    expect(fixture.showOpenDialog).not.toHaveBeenCalled();
    expect(fixture.showItemInFolder).not.toHaveBeenCalled();
    expect(fixture.writeFile).not.toHaveBeenCalled();
  });

  it('validates storage:sync-gateway-models options payload and returns unconfigured when no gateway token is stored', async () => {
    const fixture = createFixture();
    await expect(fixture.invoke('storage:sync-gateway-models', ['invalid'])).resolves.toEqual({
      success: false,
      error: 'Invalid gateway sync options',
    });
    await expect(fixture.invoke('storage:sync-gateway-models', { force: true, minIntervalMs: 5000 })).resolves.toMatchObject({
      success: true,
      status: 'skipped',
      changed: false,
      reason: 'unconfigured',
    });
  });

  it('fails closed when allowedWebContentsIds is supplied as an empty Set, while preserving behavior when omitted', async () => {
    const homePath = mkdtempSync(path.join(tmpdir(), 'custgrav-ipc-closed-'));
    fixtureHomes.push(homePath);
    const handlers = new Map<string, Handler>();
    const allowedWebContentsIds = new Set<number>();
    const customIpc = loadModule('customIpc', {
      electron: {
        app: { isPackaged: false, getPath: () => homePath },
        ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler) },
        shell: { openExternal: vi.fn() },
      },
      path,
      'node:path': path,
      'node:fs': fs,
      'node:child_process': {},
      '../catalog/model-management': { createModelManager },
      '../catalog/model-actions': { createModelActions },
      '../vault/crypto-store': {
        encryptString: (value: string) => value,
        decryptString: (value: string) => value,
      },
    });
    customIpc.registerCustomModelHandlers({ allowedWebContentsIds, requireMainFrame: true });
    const getModels = handlers.get('storage:get-custom-models');
    expect(getModels).toBeTypeOf('function');

    const mainFrame: { url: string; detached: boolean; parent: null; top: unknown } = {
      url: 'https://127.0.0.1:50999/',
      detached: false,
      parent: null,
      top: null,
    };
    mainFrame.top = mainFrame;
    const senderEvent = {
      senderFrame: mainFrame,
      sender: { id: 101, mainFrame, isDestroyed: () => false, getType: () => 'window' },
    };

    // Empty supplied Set must fail closed before Hub loads
    await expect(getModels?.(senderEvent)).rejects.toThrow('IPC_ORIGIN_DENIED');

    // Admitting sender ID allows IPC
    allowedWebContentsIds.add(101);
    await expect(getModels?.(senderEvent)).resolves.toEqual([]);

    // Removing last sender ID (Set becomes empty again) fails closed again
    allowedWebContentsIds.delete(101);
    await expect(getModels?.(senderEvent)).rejects.toThrow('IPC_ORIGIN_DENIED');

    // Omitting allowedWebContentsIds still permits valid local main-frame senders
    expect(customIpc.isAllowedIpcSender(senderEvent, { requireMainFrame: true })).toBe(true);

    // onUnrecognizedSender must remain fail-closed on throw, false return, or missing Set admission,
    // and must NOT be invoked when frame.url fails origin validation (zero side effects on denied origins)
    const deniedCallback = vi.fn(() => true);
    const foreignFrame: { url: string; detached: boolean; parent: null; top: unknown } = {
      url: 'https://evil.example/',
      detached: false,
      parent: null,
      top: null,
    };
    foreignFrame.top = foreignFrame;
    expect(
      customIpc.isAllowedIpcSender(
        { senderFrame: foreignFrame, sender: { id: 101, mainFrame: foreignFrame, isDestroyed: () => false, getType: () => 'window' } },
        {
          allowedWebContentsIds,
          requireMainFrame: true,
          onUnrecognizedSender: deniedCallback,
        },
      ),
    ).toBe(false);
    expect(deniedCallback).not.toHaveBeenCalled();

    expect(
      customIpc.isAllowedIpcSender(senderEvent, {
        allowedWebContentsIds,
        requireMainFrame: true,
        onUnrecognizedSender: () => false,
      }),
    ).toBe(false);
    expect(
      customIpc.isAllowedIpcSender(senderEvent, {
        allowedWebContentsIds,
        requireMainFrame: true,
        onUnrecognizedSender: () => {
          throw new Error('sync exploded');
        },
      }),
    ).toBe(false);
    expect(
      customIpc.isAllowedIpcSender(senderEvent, {
        allowedWebContentsIds,
        requireMainFrame: true,
        onUnrecognizedSender: () => true,
      }),
    ).toBe(false);
    expect(
      customIpc.isAllowedIpcSender(senderEvent, {
        allowedWebContentsIds,
        requireMainFrame: true,
        onUnrecognizedSender: (sender: { id?: number }) => {
          if (typeof sender.id === 'number') allowedWebContentsIds.add(sender.id);
          return true;
        },
      }),
    ).toBe(true);
    expect(allowedWebContentsIds.has(101)).toBe(true);
  });
});
