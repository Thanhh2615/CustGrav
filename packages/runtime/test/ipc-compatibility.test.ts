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
});
