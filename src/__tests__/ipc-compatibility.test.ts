import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createModelManager } from '../modelManagement';
import { createModelActions } from '../modelActions';
import * as path from 'node:path';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { buildPreloadSource } from '../../scripts/bundle-preload.mjs';

const fixtureHomes: string[] = [];
afterEach(() => {
  for (const home of fixtureHomes.splice(0)) rmSync(home, { recursive: true, force: true });
});

type Handler = (...args: unknown[]) => unknown;
type State = { type: string; update?: { version: string } };

// Execute the production CommonJS modules with an explicit Electron boundary.
// No app, updater, shell or network operation runs here; model files use isolated temporary homes.
const compiled = new Map([
  ...['updater', 'ipcHandlers', 'customIpc', 'preload', 'contextUsagePreload'].map((name): [string, string] => [
    name,
    ts.transpileModule(readFileSync(path.resolve('src', `${name}.ts`), 'utf8'), {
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
    ...globals,
  });
  return module.exports;
}

function createFixture(customOnly = false) {
  const handlers = new Map<string, Handler>();
  const listeners = new Map<string, Set<Handler>>();
  const exposed: Record<string, Record<string, Handler>> = {};
  const stat = vi.fn();
  const homePath = mkdtempSync(path.join(tmpdir(), 'antigravity-ipc-'));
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
  const idePath = path.resolve('fixture', 'Antigravity IDE');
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
    './modelManagement': { createModelManager },
    './modelActions': { createModelActions },
    child_process: {},
    'electron-updater': { autoUpdater: {} },
    'electron-log/main': {},
    'fs/promises': { stat, readFile, writeFile, mkdir },
    http: { request },
    https: { request },
    './cryptoStore': {
      encryptString: (value: string) => `encrypted:${value}`,
      decryptString: (value: string) => value.replace(/^encrypted:/, ''),
    },
    './customScheme': { extensionAuthorities: new Map() },
    './tray': {},
    './ideInstall/constants': { getIdeInstallPath: () => idePath },
  };
  const updateItems = vi.fn(async () => undefined);
  const getItems = vi.fn(() => ({}));
  const updater = loadModule('updater', dependencies);
  const customIpc = loadModule('customIpc', dependencies);
  if (customOnly) {
    customIpc.registerCustomModelHandlers();
  } else {
    const ipc = loadModule('ipcHandlers', { ...dependencies, './updater': updater, './customIpc': customIpc });
    ipc.registerIpcHandlers({ getItems, updateItems });
  }
  const globals = { window: { addEventListener: vi.fn() } };
  const customPreload = loadModule('customPreload', dependencies, globals);
  const contextUsagePreload = loadModule('contextUsagePreload', dependencies, globals);
  if (!customOnly)
    loadModule(
      'preload',
      { ...dependencies, './customPreload': customPreload, './contextUsagePreload': contextUsagePreload },
      globals,
    );
  return {
    handlers,
    getItems,
    updateItems,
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
    updater,
    stat,
    showOpenDialog,
    showItemInFolder,
    idePath,
    send,
    request,
    setResponseStatus: (status: number) => {
      responseStatus = status;
    },
  };
}

describe('renderer compatibility IPC contracts', () => {
  let fixture: ReturnType<typeof createFixture>;
  beforeEach(() => {
    fixture = createFixture();
  });

  it('resolves the renderer startup state before an updater event has occurred', async () => {
    await expect(fixture.exposed.electronUpdater.getState()).resolves.toEqual({ type: 'idle' });
  });

  it('recovers missed updater events and returns independent state snapshots', async () => {
    const state = { type: 'ready', update: { version: '2.12.2' } };
    fixture.updater.broadcastState(state);
    state.update.version = 'mutated input';
    const snapshot = (await fixture.exposed.electronUpdater.getState()) as State;
    expect(snapshot).toEqual({ type: 'ready', update: { version: '2.12.2' } });
    snapshot.update!.version = 'mutated snapshot';
    await expect(fixture.exposed.electronUpdater.getState()).resolves.toEqual({
      type: 'ready',
      update: { version: '2.12.2' },
    });
  });

  it('preserves subscriptions, unsubscribe, and the existing apply API', async () => {
    const changed = vi.fn();
    const unsubscribe = fixture.exposed.electronUpdater.onStateChanged(changed) as () => void;
    await fixture.exposed.electronUpdater.applyUpdate();
    expect(changed).toHaveBeenCalledWith({ type: 'ready' });
    await expect(fixture.exposed.electronUpdater.getState()).resolves.toEqual({ type: 'ready' });
    unsubscribe();
    fixture.updater.broadcastState({ type: 'idle' });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it('returns all selected workspaces while preserving the singular API', async () => {
    const folders = [path.resolve('first folder'), path.resolve('second folder')];
    fixture.showOpenDialog.mockResolvedValue({ canceled: false, filePaths: folders });
    await expect(fixture.exposed.dialog.showOpenMultipleFolderDialog()).resolves.toEqual(folders);
    expect(fixture.showOpenDialog).toHaveBeenLastCalledWith({
      properties: ['openDirectory', 'createDirectory', 'multiSelections'],
      title: 'Open workspaces',
    });
    await expect(fixture.exposed.dialog.showOpenDialog()).resolves.toBe(folders[0]);
    expect(fixture.showOpenDialog.mock.lastCall![0].properties).not.toContain('multiSelections');
  });

  it.each([
    { canceled: true, filePaths: [path.resolve('ignored')] },
    { canceled: false, filePaths: [] },
  ])('returns undefined for a canceled or empty folder selection: %j', async (result) => {
    fixture.showOpenDialog.mockResolvedValue(result);
    await expect(fixture.exposed.dialog.showOpenMultipleFolderDialog()).resolves.toBeUndefined();
  });

  it('reveals an existing absolute path without executing a command', async () => {
    const filename = path.resolve('fixture', 'folder with spaces', 'report.txt');
    fixture.stat.mockResolvedValue({ isDirectory: () => false });
    await expect(fixture.exposed.electronNative.revealInFilePicker(filename)).resolves.toBeUndefined();
    expect(fixture.stat).toHaveBeenCalledWith(filename);
    expect(fixture.showItemInFolder).toHaveBeenCalledWith(filename);
  });

  it.each(['', '   ', 'relative/path', 'https://example.com/file', `bad\0path`, null, 42])(
    'rejects an invalid reveal argument before accessing the filesystem: %j',
    async (filename) => {
      await expect(fixture.exposed.electronNative.revealInFilePicker(filename)).rejects.toThrow(
        'absolute filesystem path',
      );
      expect(fixture.stat).not.toHaveBeenCalled();
      expect(fixture.showItemInFolder).not.toHaveBeenCalled();
    },
  );

  it('does not reveal a missing file', async () => {
    fixture.stat.mockRejectedValue(Object.assign(new Error('File not found'), { code: 'ENOENT' }));
    await expect(fixture.exposed.electronNative.revealInFilePicker(path.resolve('missing'))).rejects.toThrow(
      'File not found',
    );
    expect(fixture.showItemInFolder).not.toHaveBeenCalled();
  });

  it('reports an existing IDE installation directory', async () => {
    fixture.stat.mockResolvedValue({ isDirectory: () => true });
    await expect(fixture.exposed.ide.isInstalled()).resolves.toBe(true);
    expect(fixture.stat).toHaveBeenCalledWith(fixture.idePath);
  });

  it('does not mistake a file for an IDE installation', async () => {
    fixture.stat.mockResolvedValue({ isDirectory: () => false });
    await expect(fixture.exposed.ide.isInstalled()).resolves.toBe(false);
  });

  it.each(['ENOENT', 'EACCES'])('keeps startup working when IDE lookup returns %s', async (code) => {
    fixture.stat.mockRejectedValue(Object.assign(new Error(code), { code }));
    await expect(fixture.exposed.ide.isInstalled()).resolves.toBe(false);
  });

  // Provider HTTP status/body/credential behavior is exercised against real local
  // servers in model-management.test.ts.
});

describe('standalone custom model addon', () => {
  it('registers only addon storage channels and exposes no replacement renderer APIs', () => {
    const fixture = createFixture(true);
    expect([...fixture.handlers.keys()]).toEqual([
      'storage:get-custom-models',
      'storage:save-custom-model',
      'storage:set-model-reasoning-effort',
      'storage:check-upstream-update',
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
    ]);
    expect(fixture.exposed).toEqual({});
  });

  it('persists, masks, edits and deletes models using the existing configuration location', async () => {
    const fixture = createFixture(true);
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
    const fixture = createFixture(true);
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
    const fixture = createFixture(true);

    await expect(
      fixture.invoke('storage:test-model-connection', {
        apiUrl: 'file:///not-an-api',
        provider: 'openai',
      }),
    ).resolves.toMatchObject({ success: false, error: expect.stringContaining('HTTP(S)') });
  });

  it('persists and clears reasoningEffort via both undefined and JSON-serialized null', async () => {
    const fixture = createFixture(true);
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
    const fixture = createFixture(false);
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
      await expect(fixture.invokeWithEvent(deniedEvent, 'storage:update-items', { k: 'v' })).rejects.toThrow(
        'IPC_ORIGIN_DENIED',
      );
    }

    // Every single registered IPC channel must reject untrusted origins before mutating state.
    const foreign = { senderFrame: { url: 'https://evil.example/' } };
    for (const channel of fixture.handlers.keys()) {
      await expect(fixture.invokeWithEvent(foreign, channel, {})).rejects.toThrow('IPC_ORIGIN_DENIED');
    }
    expect(fixture.updateItems).not.toHaveBeenCalled();
    expect(fixture.getItems).not.toHaveBeenCalled();
    expect(fixture.showOpenDialog).not.toHaveBeenCalled();
    expect(fixture.showItemInFolder).not.toHaveBeenCalled();
    expect(fixture.writeFile).not.toHaveBeenCalled();
  });
});
