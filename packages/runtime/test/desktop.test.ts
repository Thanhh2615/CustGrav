import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { format, inspect } from 'node:util';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

vi.mock('electron', () => ({
  app: { getPath: () => tmpdir(), getAppPath: () => tmpdir() },
  ipcMain: { handle: vi.fn() },
  shell: { openExternal: vi.fn() },
}));

import * as httpHelpers from '../src/engine/http-helpers';
import { isAllowedIpcSender, type IpcSenderValidationOptions } from '../src/host/ipc-bridge';
import { loadOrchestratorRolesConfigState } from '../src/vault/model-store';

const compiled = ts.transpileModule(readFileSync('packages/runtime/src/host/desktop-hook.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;

const tempDirs: string[] = [];
afterEach(() => {
  delete process.env.WINDOW_ORIGIN;
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

interface MockWebContents {
  id: number;
  events: Map<string, (...args: unknown[]) => void>;
  session?: unknown;
  getType: () => string;
  getURL: () => string;
  setURL: (nextUrl: string) => void;
  isDestroyed: () => boolean;
  on: (name: string, fn: (...args: unknown[]) => void) => void;
  once: (name: string, fn: (...args: unknown[]) => void) => void;
}

function createMockWebContents(
  id: number,
  initialUrl: string,
  type = 'window',
  wcSession?: unknown,
): MockWebContents {
  const state = { url: initialUrl };
  const events = new Map<string, (...args: unknown[]) => void>();
  return {
    id,
    events,
    ...(wcSession !== undefined ? { session: wcSession } : {}),
    getType: () => type,
    getURL: () => state.url,
    setURL: (nextUrl: string) => {
      state.url = nextUrl;
    },
    isDestroyed: () => false,
    on: (name: string, fn: (...args: unknown[]) => void) => {
      events.set(name, fn);
    },
    once: (name: string, fn: (...args: unknown[]) => void) => {
      events.set(name, fn);
    },
  };
}

interface FixtureOptions {
  baseWindows?: unknown[] | (() => unknown[]);
  browserWindows?: unknown[] | (() => unknown[]);
  BaseWindowCtor?: unknown;
  BrowserWindowCtor?: unknown;
  defaultSession?: Record<string, unknown>;
  consoleError?: (...args: unknown[]) => void;
  omitHttpHelpers?: boolean;
}

async function fixture(proxyPort = 50999, lsPort = 54321, options: FixtureOptions = {}) {
  const events = new Map<string, (...args: unknown[]) => void>();
  let intercept: (details: { url: string }, callback: ReturnType<typeof vi.fn>) => void;
  const register = vi.fn<(options?: IpcSenderValidationOptions) => void>();
  const stop = vi.fn().mockResolvedValue(undefined);
  const setLanguageServerPortResolver = vi.fn();
  const showErrorBox = vi.fn();
  const exported: { install?: (getPort: () => number) => void } = {};
  const consoleError = options.consoleError ?? vi.fn();
  const sandboxConsole = { ...console, error: consoleError };
  const getBaseWindows = (): unknown[] =>
    typeof options.baseWindows === 'function' ? options.baseWindows() : (options.baseWindows ?? []);
  const getBrowserWindows = (): unknown[] =>
    typeof options.browserWindows === 'function' ? options.browserWindows() : (options.browserWindows ?? []);
  const defaultSession = options.defaultSession ?? {
    webRequest: {
      onBeforeRequest: (fn: (details: { url: string }, callback: ReturnType<typeof vi.fn>) => void) =>
        (intercept = fn),
    },
  };
  if (!('webRequest' in defaultSession)) {
    defaultSession.webRequest = {
      onBeforeRequest: (fn: (details: { url: string }, callback: ReturnType<typeof vi.fn>) => void) =>
        (intercept = fn),
    };
  }
  const dependencies: Record<string, unknown> = {
    electron: {
      app: { whenReady: () => Promise.resolve(), on: (name: string, fn: (...args: unknown[]) => void) => events.set(name, fn) },
      BaseWindow: options.BaseWindowCtor ?? { getAllWindows: getBaseWindows },
      BrowserWindow: options.BrowserWindowCtor ?? { getAllWindows: getBrowserWindows },
      session: { defaultSession },
      dialog: { showErrorBox },
    },
    './ipc-bridge': { registerCustomModelHandlers: register },
    '../engine/server': { getProxyPort: () => proxyPort, stopProxy: stop, setLanguageServerPortResolver },
    ...(options.omitHttpHelpers ? {} : { '../engine/http-helpers': httpHelpers }),
  };
  runInNewContext(compiled, {
    exports: exported,
    require: (name: string) => dependencies[name],
    URL,
    process,
    console: sandboxConsole,
  });
  exported.install?.(() => lsPort);
  exported.install?.(() => lsPort);
  await Promise.resolve();
  const registerOptions = register.mock.calls[0]?.[0];
  return {
    events,
    register,
    registerOptions,
    stop,
    setLanguageServerPortResolver,
    showErrorBox,
    consoleError,
    request(url: string) {
      const callback = vi.fn();
      intercept({ url }, callback);
      expect(callback).toHaveBeenCalledTimes(1);
      return callback.mock.calls[0][0];
    },
  };
}

describe('additive desktop integration', () => {
  const route = '/exa.language_server_pb.LanguageServerService/';

  it('registers only once, redirects local model lists and leaves generation to the LS', async () => {
    const f = await fixture();
    expect(f.register).toHaveBeenCalledTimes(1);
    expect(f.setLanguageServerPortResolver).toHaveBeenCalledTimes(1);
    expect(f.setLanguageServerPortResolver.mock.calls[0][0]()).toBe(54321);
    const url = `https://127.0.0.1:54321${route}GetAvailableModels`;
    expect(f.request(url)).toEqual({
      redirectURL: `http://127.0.0.1:50999/GetAvailableModels?ls=${encodeURIComponent(url)}`,
    });
    expect(f.request(`https://127.0.0.1:54321${route}SetCloudCodeURL`)).toEqual({ cancel: true });
    expect(f.request(`https://127.0.0.1:54321${route}GenerateContent`)).toEqual({});
  });

  it.each([
    'https://example.com:54321',
    'https://127.0.0.1:11111',
    'http://127.0.0.1:50999',
    'https://localhost.evil.example:54321',
  ])('does not intercept other origins: %s', async (origin) => {
    const f = await fixture();
    expect(f.request(`${origin}${route}GetAvailableModels`)).toEqual({});
    expect(f.request(`${origin}${route}SetCloudCodeURL`)).toEqual({});
  });

  it.each([
    [0, 54321],
    [50999, 0],
  ])('passes through without both local services (proxy %s, LS %s)', async (proxy, ls) => {
    const f = await fixture(proxy, ls);
    expect(f.request(`https://127.0.0.1:54321${route}SetCloudCodeURL`)).toEqual({});
  });

  it('closes its proxy on exit', async () => {
    const f = await fixture();
    f.events.get('will-quit')!();
    expect(f.stop).toHaveBeenCalledTimes(1);
  });

  it('reports document load failures while ignoring subframes and canceled navigation', async () => {
    const f = await fixture();
    const events = new Map<string, (...args: unknown[]) => void>();
    f.events.get('browser-window-created')!(
      {},
      {
        isDestroyed: () => false,
        webContents: { on: (name, callback) => events.set(name, callback) },
      },
    );
    const onFailed = events.get('did-fail-load')!;
    onFailed({}, -3, 'ERR_ABORTED', '', true);
    onFailed({}, -202, 'ERR_CERT_AUTHORITY_INVALID', '', false);
    expect(f.showErrorBox).not.toHaveBeenCalled();
    onFailed({}, -202, 'ERR_CERT_AUTHORITY_INVALID', '', true);
    expect(f.showErrorBox).toHaveBeenCalledWith(
      'Antigravity could not load',
      expect.stringContaining('ERR_CERT_AUTHORITY_INVALID'),
    );
  });

  it('allows IPC from BaseWindow Hub WebContentsView even when auxiliary BrowserWindows open before or after', async () => {
    const preExistingRemoteWc = createMockWebContents(201, 'https://remote.example/pre-ssh');
    const preExistingCaptureWc = createMockWebContents(203, 'about:blank');
    const hubWc = createMockWebContents(101, 'http://127.0.0.1:41234/c/abc');
    const baseWindow = {
      isDestroyed: () => false,
      contentView: { children: [{ webContents: hubWc }] },
    };

    const f = await fixture(50999, 54321, {
      baseWindows: [baseWindow],
      browserWindows: [
        { isDestroyed: () => false, webContents: preExistingRemoteWc },
        { isDestroyed: () => false, webContents: preExistingCaptureWc },
      ],
    });

    const remoteWc = createMockWebContents(202, 'https://remote.example/ssh');
    const browserWindowCreated = f.events.get('browser-window-created');
    expect(browserWindowCreated).toBeTypeOf('function');
    browserWindowCreated?.({}, { isDestroyed: () => false, webContents: remoteWc });

    const allowedIds = f.registerOptions?.allowedWebContentsIds;
    expect(allowedIds?.has(101)).toBe(true);
    expect(allowedIds?.has(201)).toBe(false);
    expect(allowedIds?.has(202)).toBe(false);
    expect(allowedIds?.has(203)).toBe(false);

    const hubFrame: { url: string; detached: boolean; parent: null; top: unknown } = {
      url: 'http://127.0.0.1:41234/c/abc',
      detached: false,
      parent: null,
      top: null,
    };
    hubFrame.top = hubFrame;
    expect(
      isAllowedIpcSender(
        { senderFrame: hubFrame, sender: { id: 101, mainFrame: hubFrame, isDestroyed: () => false, getType: () => 'window' } },
        f.registerOptions,
      ),
    ).toBe(true);
    expect(
      isAllowedIpcSender(
        { senderFrame: hubFrame, sender: { id: 202, mainFrame: hubFrame, isDestroyed: () => false, getType: () => 'window' } },
        f.registerOptions,
      ),
    ).toBe(false);

    expect(hubWc.events.has('did-fail-load')).toBe(true);
    expect(hubWc.events.has('preload-error')).toBe(true);

    hubWc.events.get('destroyed')?.();
    expect(allowedIds?.has(101)).toBe(false);
    expect(allowedIds?.size).toBe(0);
    // Fail-closed once the last tracked Hub webContents is destroyed
    expect(
      isAllowedIpcSender(
        { senderFrame: hubFrame, sender: { id: 101, mainFrame: hubFrame, isDestroyed: () => false, getType: () => 'window' } },
        f.registerOptions,
      ),
    ).toBe(false);
  });

  it('rejects local preview BrowserWindows opened before or after Hub BaseWindow without WINDOW_ORIGIN', async () => {
    const baseWindows: unknown[] = [];
    const previewBeforeWc = createMockWebContents(205, 'http://localhost:3000/preview-before');
    const previewBeforeWin = { isDestroyed: () => false, webContents: previewBeforeWc };
    const f = await fixture(50999, 54321, {
      baseWindows: () => baseWindows,
      browserWindows: [previewBeforeWin],
    });

    const allowedIds = f.registerOptions?.allowedWebContentsIds;
    // Before any BaseWindow Hub exists (no WINDOW_ORIGIN), legacy BrowserWindow mode is active
    expect(allowedIds?.has(205)).toBe(true);

    // Hub BaseWindow opens and mounts its WebContentsView
    const hubWc = createMockWebContents(101, '');
    const hubBaseWindow = {
      isDestroyed: () => false,
      contentView: { children: [{ webContents: hubWc }] },
    };
    baseWindows.push(hubBaseWindow);
    f.events.get('web-contents-created')?.({}, hubWc);
    hubWc.setURL('http://127.0.0.1:41234/c/hub');
    hubWc.events.get('did-navigate')?.({}, 'http://127.0.0.1:41234/c/hub');

    // Switching to BaseWindow Hub mode must prune previously tracked legacy BrowserWindow IDs
    expect(allowedIds?.has(101)).toBe(true);
    expect(allowedIds?.has(205)).toBe(false);

    // A local preview BrowserWindow opened AFTER Hub BaseWindow must also be rejected
    const previewAfterWc = createMockWebContents(206, 'http://localhost:3000/preview-after');
    const previewAfterWin = { isDestroyed: () => false, webContents: previewAfterWc };
    f.events.get('browser-window-created')?.({}, previewAfterWin);
    f.events.get('web-contents-created')?.({}, previewAfterWc);
    previewAfterWc.events.get('did-navigate')?.({}, 'http://localhost:3000/preview-after');
    expect(allowedIds?.has(206)).toBe(false);

    const previewFrame: { url: string; detached: boolean; parent: null; top: unknown } = {
      url: 'http://localhost:3000/preview-after',
      detached: false,
      parent: null,
      top: null,
    };
    previewFrame.top = previewFrame;
    expect(
      isAllowedIpcSender(
        {
          senderFrame: previewFrame,
          sender: { id: 205, mainFrame: previewFrame, isDestroyed: () => false, getType: () => 'window' },
        },
        f.registerOptions,
      ),
    ).toBe(false);
    expect(
      isAllowedIpcSender(
        {
          senderFrame: previewFrame,
          sender: { id: 206, mainFrame: previewFrame, isDestroyed: () => false, getType: () => 'window' },
        },
        f.registerOptions,
      ),
    ).toBe(false);
  });

  it('rejects local preview BrowserWindows opened before or after Hub BaseWindow when WINDOW_ORIGIN is pinned', async () => {
    process.env.WINDOW_ORIGIN = 'http://127.0.0.1:41234';
    const baseWindows: unknown[] = [];
    const previewBeforeWc = createMockWebContents(205, 'http://localhost:3000/preview-before');
    const f = await fixture(50999, 54321, {
      baseWindows: () => baseWindows,
      browserWindows: [{ isDestroyed: () => false, webContents: previewBeforeWc }],
    });

    const allowedIds = f.registerOptions?.allowedWebContentsIds;
    // Even before Hub BaseWindow opens, mismatched WINDOW_ORIGIN preview is rejected and IPC fails closed
    expect(allowedIds?.has(205)).toBe(false);
    expect(allowedIds?.size).toBe(0);

    const hubWc = createMockWebContents(101, 'http://127.0.0.1:41234/c/hub');
    baseWindows.push({
      isDestroyed: () => false,
      contentView: { children: [{ webContents: hubWc }] },
    });
    f.events.get('web-contents-created')?.({}, hubWc);
    expect(allowedIds?.has(101)).toBe(true);

    const previewAfterWc = createMockWebContents(206, 'http://localhost:3000/preview-after');
    f.events.get('browser-window-created')?.({}, { isDestroyed: () => false, webContents: previewAfterWc });
    expect(allowedIds?.has(206)).toBe(false);
  });

  it('rejects <webview> guest webContents, tracks/prunes dynamic navigations, and scrubs secrets from console.error logs', async () => {
    const consoleError = vi.fn();
    const hubWc = createMockWebContents(101, 'http://127.0.0.1:41234/c/abc');
    const baseChildren: Array<{ webContents: MockWebContents }> = [{ webContents: hubWc }];
    const f = await fixture(50999, 54321, {
      baseWindows: [{ isDestroyed: () => false, contentView: { children: baseChildren } }],
      consoleError,
    });

    const webContentsCreated = f.events.get('web-contents-created');
    expect(webContentsCreated).toBeTypeOf('function');

    const guestWc = createMockWebContents(303, 'http://127.0.0.1:41234/guest', 'webview');
    webContentsCreated?.({}, guestWc);
    guestWc.events.get('did-navigate')?.({}, 'http://127.0.0.1:41234/guest');
    expect(f.registerOptions?.allowedWebContentsIds?.has(303)).toBe(false);

    // Dynamic WebContentsView attached to Hub BaseWindow starts blank, becomes allowed on Hub navigation, and is pruned if navigated away
    const dynamicHubWc = createMockWebContents(304, '');
    baseChildren.push({ webContents: dynamicHubWc });
    webContentsCreated?.({}, dynamicHubWc);
    expect(f.registerOptions?.allowedWebContentsIds?.has(304)).toBe(false);
    dynamicHubWc.setURL('http://127.0.0.1:41234/c/dynamic');
    dynamicHubWc.events.get('did-navigate')?.({}, 'http://127.0.0.1:41234/c/dynamic');
    expect(f.registerOptions?.allowedWebContentsIds?.has(304)).toBe(true);
    dynamicHubWc.setURL('https://remote.example/untrusted');
    dynamicHubWc.events.get('did-navigate')?.({}, 'https://remote.example/untrusted');
    expect(f.registerOptions?.allowedWebContentsIds?.has(304)).toBe(false);

    // Unattached web-contents-created on localhost must NOT be admitted once BaseWindow Hub mode is active
    const unattachedLocalWc = createMockWebContents(305, 'http://localhost:3000/preview');
    webContentsCreated?.({}, unattachedLocalWc);
    unattachedLocalWc.events.get('did-navigate')?.({}, 'http://localhost:3000/preview');
    expect(f.registerOptions?.allowedWebContentsIds?.has(305)).toBe(false);

    // Trigger did-fail-load and preload-error with secrets on hubWc
    hubWc.events.get('did-fail-load')?.(
      {},
      -105,
      'ERR_FAILED https://generativelanguage.googleapis.com/v1beta?key=AIzaSyTestSecretKey1234567890 x-goog-api-key: AIzaSyHeaderSecretKey987654321',
      'http://127.0.0.1:41234/c/abc',
      true,
    );
    hubWc.events.get('preload-error')?.({}, 'preload.js', new Error('Auth failed: Bearer tok_secret_123'));

    const serialized = consoleError.mock.calls
      .flatMap((call) =>
        call.map((arg) => (arg instanceof Error ? `${arg.name}: ${arg.message}\n${arg.stack ?? ''}` : String(arg))),
      )
      .join('\n');
    expect(serialized).toContain('[REDACTED]');
    expect(serialized).not.toContain('AIzaSyTestSecretKey1234567890');
    expect(serialized).not.toContain('AIzaSyHeaderSecretKey987654321');
    expect(serialized).not.toContain('tok_secret_123');
  });

  it('does not log extra Error properties or cause from a different realm', async () => {
    const consoleError = vi.fn<(...args: unknown[]) => void>();
    const hubWc = createMockWebContents(101, 'http://127.0.0.1:41234/c/abc');
    await fixture(50999, 54321, {
      baseWindows: [{ contentView: { children: [{ webContents: hubWc }] } }],
      consoleError,
    });
    const foreignError: unknown = runInNewContext(`Object.assign(
      new Error('Could not load settings', { cause: new Error('Bearer synthetic_cause_token') }),
      { name: 'Err Bearer synthetic_name_token', providerHint: 'x-goog-api-key: synthetic_header_value', authorization: 'Bearer raw_auth_secret' },
    )`);
    hubWc.events.get('preload-error')?.({}, 'preload.js', foreignError);

    expect(consoleError).toHaveBeenCalledTimes(1);
    const logged = consoleError.mock.calls.map((args) => format(...args)).join('\n');
    expect(logged).toContain('Could not load settings');
    expect(logged).toContain('[REDACTED]');
    expect(logged).not.toContain('synthetic_cause_token');
    expect(logged).not.toContain('synthetic_name_token');
    expect(logged).not.toContain('synthetic_header_value');
    expect(logged).not.toContain('raw_auth_secret');

    // Direct util.inspect check on scrubConsoleValue with clean message/stack but secret cause & custom props
    const scrubbedDirect = httpHelpers.scrubConsoleValue(foreignError);
    expect(scrubbedDirect).not.toBe(foreignError);
    const inspected = inspect(scrubbedDirect, { depth: 6 });
    expect(inspected).toContain('Could not load settings');
    expect(inspected).not.toContain('synthetic_cause_token');
    expect(inspected).not.toContain('synthetic_name_token');
    expect(inspected).not.toContain('synthetic_header_value');
    expect(inspected).not.toContain('raw_auth_secret');

    // Fail-closed when http-helpers is absent in a minimal sandbox
    const fallbackConsoleError = vi.fn<(...args: unknown[]) => void>();
    const fallbackHubWc = createMockWebContents(102, 'http://127.0.0.1:41234/c/abc');
    await fixture(50999, 54321, {
      baseWindows: [{ contentView: { children: [{ webContents: fallbackHubWc }] } }],
      consoleError: fallbackConsoleError,
      omitHttpHelpers: true,
    });
    fallbackHubWc.events.get('preload-error')?.({}, 'preload.js', new Error('Bearer fail_closed_secret_token'));
    const fallbackLogged = fallbackConsoleError.mock.calls.map((args) => format(...args)).join('\n');
    expect(fallbackLogged).toContain('[REDACTED]');
    expect(fallbackLogged).not.toContain('fail_closed_secret_token');
  });

  it('exports scrubConsoleValue and scrubs secrets from model-store corrupt roles fallback console.warn', () => {
    const scrubConsoleValue = Reflect.get(httpHelpers, 'scrubConsoleValue');
    expect(scrubConsoleValue).toBeTypeOf('function');
    if (typeof scrubConsoleValue === 'function') {
      const scrubbedErr = scrubConsoleValue(
        new Error('Leak ?key=AIzaSyDirectSecretKey1234567890 Bearer bearer_secret_999'),
      );
      expect(scrubbedErr).toBeInstanceOf(Error);
      const errMsg = scrubbedErr instanceof Error ? scrubbedErr.message : '';
      expect(errMsg).toContain('[REDACTED]');
      expect(errMsg).not.toContain('AIzaSyDirectSecretKey1234567890');
      expect(errMsg).not.toContain('bearer_secret_999');
    }

    const dir = mkdtempSync(path.join(tmpdir(), 'custgrav-roles-warn-'));
    tempDirs.push(dir);
    writeFileSync(
      path.join(dir, 'orchestrator_roles_config.json'),
      JSON.stringify({ 'Bearer secret_roles_token_123 AIzaSyRolesSecretKey1234567890': true }),
      'utf8',
    );
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const state = loadOrchestratorRolesConfigState(dir);
      expect(state.source).toBe('corrupt-fallback');
      expect(warnSpy).toHaveBeenCalled();
      const warningText = warnSpy.mock.calls.flat().map(String).join('\n');
      expect(warningText).toContain('[REDACTED]');
      expect(warningText).not.toContain('secret_roles_token_123');
      expect(warningText).not.toContain('AIzaSyRolesSecretKey1234567890');
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('redacts JSON-quoted keys, URL userinfo, Basic auth, Buffers/TypedArrays, camelCase/cookie fields, and handles throwing getters safely', () => {
    const jsonWithSecrets = '{"x-goog-api-key":"my-personal-key-99999","access_token":"tok_abcdef123456"}';
    const scrubbedJson = httpHelpers.scrubSensitiveLogText(jsonWithSecrets);
    expect(scrubbedJson).not.toContain('my-personal-key-99999');
    expect(scrubbedJson).not.toContain('tok_abcdef123456');
    expect(scrubbedJson).toContain('[REDACTED]');

    const urlCreds = 'Failed to connect to https://alice:SuperSecretPass123@proxy.internal:8080/v1';
    const scrubbedUrl = httpHelpers.scrubSensitiveLogText(urlCreds);
    expect(scrubbedUrl).not.toContain('alice');
    expect(scrubbedUrl).not.toContain('SuperSecretPass123');
    expect(scrubbedUrl).toContain('https://[REDACTED]:[REDACTED]@proxy.internal:8080/v1');

    const basicAuth = 'Authorization: Basic dXNlcjpzZWNyZXRwYXNz';
    const scrubbedBasic = httpHelpers.scrubSensitiveLogText(basicAuth);
    expect(scrubbedBasic).not.toContain('dXNlcjpzZWNyZXRwYXNz');
    expect(scrubbedBasic).toContain('Basic [REDACTED]');

    expect(httpHelpers.scrubConsoleValue(Buffer.from('Bearer secret_buf_12345'))).toBe('[Buffer]');
    expect(httpHelpers.scrubConsoleValue(new Uint8Array([1, 2, 3]))).toBe('[Binary]');

    const camelAndCookieObj = {
      accessToken: 'raw_access_1',
      refreshToken: 'raw_refresh_2',
      clientSecret: 'raw_client_3',
      idToken: 'raw_id_4',
      gemini_api_key: 'raw_gemini_5',
      cookie: 'session=raw_cookie_6',
      'set-cookie': 'session=raw_set_cookie_7',
      'proxy-authorization': 'Basic raw_proxy_8',
    };
    const scrubbedObj = httpHelpers.scrubConsoleValue(camelAndCookieObj);
    expect(scrubbedObj).toEqual({
      accessToken: '[REDACTED]',
      refreshToken: '[REDACTED]',
      clientSecret: '[REDACTED]',
      idToken: '[REDACTED]',
      gemini_api_key: '[REDACTED]',
      cookie: '[REDACTED]',
      'set-cookie': '[REDACTED]',
      'proxy-authorization': '[REDACTED]',
    });

    const throwingPlain: Record<string, unknown> = { safeField: 'Bearer inline_secret_tok' };
    Object.defineProperty(throwingPlain, 'badProp', {
      enumerable: true,
      get() {
        throw new Error('plain getter boom');
      },
    });
    const scrubbedPlain = httpHelpers.scrubConsoleValue(throwingPlain);
    expect(scrubbedPlain).toEqual({
      safeField: 'Bearer [REDACTED]',
      badProp: '[Unreadable]',
    });

    const throwingError = new Error('Outer Bearer err_secret_tok');
    Object.defineProperty(throwingError, 'badErrProp', {
      enumerable: true,
      get() {
        throw new Error('error getter boom');
      },
    });
    const scrubbedErr = httpHelpers.scrubConsoleValue(throwingError);
    expect(scrubbedErr).toBeInstanceOf(Error);
    const inspectedErr = inspect(scrubbedErr, { depth: 4 });
    expect(inspectedErr).toContain('[Unreadable]');
    expect(inspectedErr).not.toContain('err_secret_tok');
  });

  it('continues scanning valid BaseWindows/BrowserWindows when closing views throw destroyed-object errors', async () => {
    const throwingBaseWin: Record<string, unknown> = { isDestroyed: () => false };
    Object.defineProperty(throwingBaseWin, 'contentView', {
      enumerable: true,
      get() {
        throw new Error('Object has been destroyed');
      },
    });
    const throwingChildView: Record<string, unknown> = {};
    Object.defineProperty(throwingChildView, 'webContents', {
      enumerable: true,
      get() {
        throw new Error('Object has been destroyed');
      },
    });
    Object.defineProperty(throwingChildView, 'children', {
      enumerable: true,
      get() {
        throw new Error('Object has been destroyed');
      },
    });
    const throwingBrowserWin: Record<string, unknown> = { isDestroyed: () => false };
    Object.defineProperty(throwingBrowserWin, 'webContents', {
      enumerable: true,
      get() {
        throw new Error('Object has been destroyed');
      },
    });

    const hubWc = createMockWebContents(101, 'http://127.0.0.1:41234/c/valid');
    const validBaseWin = {
      isDestroyed: () => false,
      contentView: { children: [throwingChildView, { webContents: hubWc }] },
    };

    const f = await fixture(50999, 54321, {
      baseWindows: [throwingBaseWin, validBaseWin],
      browserWindows: [throwingBrowserWin],
    });
    expect(f.registerOptions?.allowedWebContentsIds?.has(101)).toBe(true);
  });

  it('logs initial did-fail-load and early preload-error on newly created blank BaseWindow Hub views while suppressing non-Hub URLs', async () => {
    const consoleError = vi.fn<(...args: unknown[]) => void>();
    const baseWindows: unknown[] = [];
    const f = await fixture(50999, 54321, {
      baseWindows: () => baseWindows,
      consoleError,
    });

    const webContentsCreated = f.events.get('web-contents-created');
    expect(webContentsCreated).toBeTypeOf('function');

    // Non-Hub blank webContents failing on an untrusted URL must be suppressed
    const remoteBlankWc = createMockWebContents(311, '');
    webContentsCreated?.({}, remoteBlankWc);
    remoteBlankWc.events.get('did-fail-load')?.({}, -105, 'ERR_NAME_NOT_RESOLVED', 'https://remote.example/bad', true);
    expect(f.showErrorBox).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();

    // Newly created Hub BaseWindow child view starts blank before initial load completes
    const blankHubWc = createMockWebContents(312, '');
    webContentsCreated?.({}, blankHubWc);
    baseWindows.push({
      isDestroyed: () => false,
      contentView: { children: [{ webContents: blankHubWc }] },
    });

    blankHubWc.events.get('preload-error')?.({}, 'preload.js', new Error('Early preload Bearer early_secret_tok'));
    expect(consoleError).toHaveBeenCalledTimes(1);
    const earlyPreloadLog = consoleError.mock.calls.map((args) => format(...args)).join('\n');
    expect(earlyPreloadLog).toContain('[REDACTED]');
    expect(earlyPreloadLog).not.toContain('early_secret_tok');

    blankHubWc.events.get('did-fail-load')?.(
      {},
      -102,
      'ERR_CONNECTION_REFUSED ?key=AIzaSyInitFailSecret1234567890',
      'http://127.0.0.1:41234/c/init',
      true,
    );
    expect(f.showErrorBox).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalledTimes(2);
    const initFailLog = consoleError.mock.calls[1].map((arg) => format(arg)).join(' ');
    expect(initFailLog).toContain('[REDACTED]');
    expect(initFailLog).not.toContain('AIzaSyInitFailSecret1234567890');
  });

  it('tracks offscreen-loaded WebContentsView when attached to a BaseWindow and focused via browser-window-focus', async () => {
    const baseWindows: unknown[] = [];
    const f = await fixture(50999, 54321, {
      baseWindows: () => baseWindows,
    });
    const webContentsCreated = f.events.get('web-contents-created');
    const browserWindowFocus = f.events.get('browser-window-focus');
    expect(webContentsCreated).toBeTypeOf('function');
    expect(browserWindowFocus).toBeTypeOf('function');

    const offscreenHubWc = createMockWebContents(404, 'http://127.0.0.1:41234/c/offscreen');
    webContentsCreated?.({}, offscreenHubWc);
    offscreenHubWc.events.get('did-finish-load')?.({});
    expect(f.registerOptions?.allowedWebContentsIds?.has(404)).toBe(false);

    const attachedBaseWin = {
      isDestroyed: () => false,
      contentView: { children: [{ webContents: offscreenHubWc }] },
    };
    baseWindows.push(attachedBaseWin);
    browserWindowFocus?.({}, attachedBaseWin);
    expect(f.registerOptions?.allowedWebContentsIds?.has(404)).toBe(true);

    // Local preview BrowserWindow receiving focus stays excluded once BaseWindow Hub mode is active
    const previewWc = createMockWebContents(405, 'http://localhost:3000/preview');
    const previewWin = { isDestroyed: () => false, webContents: previewWc };
    browserWindowFocus?.({}, previewWin);
    expect(f.registerOptions?.allowedWebContentsIds?.has(405)).toBe(false);
  });

  it('tracks Antigravity 2.39.0 shimmed BaseWindow (defineProperty webContents -> hubWcv.webContents) while rejecting built-in browser tabs and BrowserWindows', async () => {
    const allBaseWindows: unknown[] = [];
    const allBrowserWindows: unknown[] = [];
    class MockBaseWindow {
      contentView: { children: unknown[]; webContents?: MockWebContents };
      constructor() {
        this.contentView = { children: [] };
        allBaseWindows.push(this);
      }
      isDestroyed(): boolean {
        return false;
      }
      static getAllWindows(): unknown[] {
        return [...allBaseWindows];
      }
    }
    class MockBrowserWindow extends MockBaseWindow {
      webContents: MockWebContents;
      constructor(wc: MockWebContents) {
        super();
        this.webContents = wc;
        // Real Electron BrowserWindow has a contentView referencing its own webContents (not a child view)
        this.contentView.webContents = wc;
        allBrowserWindows.push(this);
      }
      static override getAllWindows(): unknown[] {
        return [...allBrowserWindows];
      }
    }

    const defaultSession: Record<string, unknown> = { tag: 'default-session' };
    const browserTabSession = { tag: 'persist:hub-browser-tab1' };
    const sshSession = { tag: 'persist:ssh-host1' };

    const f = await fixture(50999, 54321, {
      BaseWindowCtor: MockBaseWindow,
      BrowserWindowCtor: MockBrowserWindow,
      defaultSession,
    });
    const webContentsCreated = f.events.get('web-contents-created');
    const browserWindowCreated = f.events.get('browser-window-created');
    expect(webContentsCreated).toBeTypeOf('function');

    // Exact Antigravity v2.39.0 dist/utils.js:903-997 lifecycle:
    // 1. BaseWindow created (no browser-window-created event)
    const baseWin = new MockBaseWindow();
    const clipView: { children: unknown[] } = { children: [] };
    const curtainWc = createMockWebContents(500, 'data:text/html;charset=utf-8,curtain', 'window', defaultSession);
    const hubWc = createMockWebContents(501, '', 'window', defaultSession);
    const catcherWc = createMockWebContents(502, 'data:text/html;charset=utf-8,catcher', 'window', defaultSession);
    const siblingDefaultWc = createMockWebContents(506, 'https://127.0.0.1:54321/aux-view', 'window', defaultSession);

    // 2. WebContentsViews emit web-contents-created BEFORE addChildView and BEFORE defineProperty
    webContentsCreated?.({}, curtainWc);
    webContentsCreated?.({}, hubWc);
    webContentsCreated?.({}, catcherWc);
    webContentsCreated?.({}, siblingDefaultWc);

    // 3. Views are attached to baseWin.contentView
    baseWin.contentView.children.push(
      clipView,
      { webContents: curtainWc },
      { webContents: hubWc },
      { webContents: catcherWc },
      { webContents: siblingDefaultWc },
    );

    // 4. Antigravity shims baseWin.webContents to point to hubWcv.webContents
    Object.defineProperty(baseWin, 'webContents', {
      get: () => hubWc,
      configurable: true,
    });

    // Pre-navigation race: while hubWc is still blank, an auxiliary localhost BrowserWindow MUST already be rejected
    const earlyAuxWc = createMockWebContents(507, 'http://localhost:3000/early-aux', 'window', defaultSession);
    const earlyAuxWin = new MockBrowserWindow(earlyAuxWc);
    browserWindowCreated?.({}, earlyAuxWin);
    webContentsCreated?.({}, earlyAuxWc);
    earlyAuxWc.events.get('did-navigate')?.({}, 'http://localhost:3000/early-aux');
    expect(f.registerOptions?.allowedWebContentsIds?.has(507)).toBe(false);

    // 5. Hub navigates to https://127.0.0.1:54321/#t=...
    hubWc.setURL('https://127.0.0.1:54321/#t=bootstrap-token');
    hubWc.events.get('did-navigate')?.({}, 'https://127.0.0.1:54321/#t=bootstrap-token');
    hubWc.events.get('did-finish-load')?.({});

    const allowedIds = f.registerOptions?.allowedWebContentsIds;
    expect(allowedIds?.has(501)).toBe(true);
    expect(allowedIds?.has(500)).toBe(false);
    expect(allowedIds?.has(502)).toBe(false);
    expect(allowedIds?.has(506)).toBe(false);

    const makeMainFrameEvent = (wc: MockWebContents, url: string) => {
      const frame: { url: string; detached: boolean; parent: null; top: unknown } = {
        url,
        detached: false,
        parent: null,
        top: null,
      };
      frame.top = frame;
      return { senderFrame: frame, sender: Object.assign({}, wc, { mainFrame: frame }) };
    };

    expect(isAllowedIpcSender(makeMainFrameEvent(hubWc, 'https://127.0.0.1:54321/#t=bootstrap-token'), f.registerOptions)).toBe(
      true,
    );
    // Non-hub sibling default-session child view inside a shimmed BaseWindow MUST be rejected even on IPC
    expect(isAllowedIpcSender(makeMainFrameEvent(siblingDefaultWc, 'https://127.0.0.1:54321/aux-view'), f.registerOptions)).toBe(
      false,
    );
    expect(isAllowedIpcSender(makeMainFrameEvent(curtainWc, 'data:text/html;charset=utf-8,curtain'), f.registerOptions)).toBe(
      false,
    );
    expect(isAllowedIpcSender(makeMainFrameEvent(catcherWc, 'data:text/html;charset=utf-8,catcher'), f.registerOptions)).toBe(
      false,
    );

    // 6. Built-in browser tab WebContentsView attached inside clipView on localhost MUST be rejected
    const browserTabWc = createMockWebContents(503, 'http://localhost:3000/app', 'window', browserTabSession);
    webContentsCreated?.({}, browserTabWc);
    clipView.children.push({ webContents: browserTabWc });
    browserTabWc.events.get('did-navigate')?.({}, 'http://localhost:3000/app');
    browserTabWc.events.get('did-finish-load')?.({});
    expect(allowedIds?.has(503)).toBe(false);
    expect(isAllowedIpcSender(makeMainFrameEvent(browserTabWc, 'http://localhost:3000/app'), f.registerOptions)).toBe(false);

    // 7. Real BrowserWindow (capture/preview on localhost or SSH on custom partition) extending BaseWindow MUST be rejected
    const previewWc = createMockWebContents(504, 'http://localhost:3000/preview', 'window', defaultSession);
    const previewWin = new MockBrowserWindow(previewWc);
    browserWindowCreated?.({}, previewWin);
    webContentsCreated?.({}, previewWc);
    previewWc.events.get('did-navigate')?.({}, 'http://localhost:3000/preview');
    expect(allowedIds?.has(504)).toBe(false);
    expect(isAllowedIpcSender(makeMainFrameEvent(previewWc, 'http://localhost:3000/preview'), f.registerOptions)).toBe(false);

    const sshWc = createMockWebContents(505, 'https://127.0.0.1:54321/', 'window', sshSession);
    const sshWin = new MockBrowserWindow(sshWc);
    browserWindowCreated?.({}, sshWin);
    webContentsCreated?.({}, sshWc);
    sshWc.events.get('did-navigate')?.({}, 'https://127.0.0.1:54321/');
    expect(allowedIds?.has(505)).toBe(false);
    expect(isAllowedIpcSender(makeMainFrameEvent(sshWc, 'https://127.0.0.1:54321/'), f.registerOptions)).toBe(false);

    // 8. If shimmed baseWin.webContents getter throws (e.g. closing hubWcv), NEVER downgrade to pure BaseWindow and admit sibling views
    Object.defineProperty(baseWin, 'webContents', {
      get: () => {
        throw new Error('Object has been destroyed');
      },
      configurable: true,
    });
    expect(isAllowedIpcSender(makeMainFrameEvent(siblingDefaultWc, 'https://127.0.0.1:54321/aux-view'), f.registerOptions)).toBe(
      false,
    );
    expect(allowedIds?.has(506)).toBe(false);
  });

  it('admits an inactive shimmed BaseWindow Hub WebContentsView on IPC even when attached after load without focus, and stays fail-closed after destroy', async () => {
    const allBaseWindows: unknown[] = [];
    class MockBaseWindow {
      contentView: { children: unknown[] };
      constructor() {
        this.contentView = { children: [] };
        allBaseWindows.push(this);
      }
      isDestroyed(): boolean {
        return false;
      }
      static getAllWindows(): unknown[] {
        return [...allBaseWindows];
      }
    }
    const defaultSession: Record<string, unknown> = { tag: 'default-session' };
    const f = await fixture(50999, 54321, {
      BaseWindowCtor: MockBaseWindow,
      defaultSession,
    });

    const inactiveHubWc = createMockWebContents(601, 'https://127.0.0.1:54321/', 'window', defaultSession);
    f.events.get('web-contents-created')?.({}, inactiveHubWc);
    // Loaded BEFORE addChildView, and window opens inactive (no browser-window-focus)
    inactiveHubWc.events.get('did-navigate')?.({}, 'https://127.0.0.1:54321/');
    inactiveHubWc.events.get('did-finish-load')?.({});
    expect(f.registerOptions?.allowedWebContentsIds?.has(601)).toBe(false);

    const inactiveWin = new MockBaseWindow();
    inactiveWin.contentView.children.push({ webContents: inactiveHubWc });
    Object.defineProperty(inactiveWin, 'webContents', {
      get: () => inactiveHubWc,
      configurable: true,
    });

    const frame: { url: string; detached: boolean; parent: null; top: unknown } = {
      url: 'https://127.0.0.1:54321/',
      detached: false,
      parent: null,
      top: null,
    };
    frame.top = frame;
    const senderEvent = {
      senderFrame: frame,
      sender: Object.assign(inactiveHubWc, { mainFrame: frame }),
    };

    expect(isAllowedIpcSender(senderEvent, f.registerOptions)).toBe(true);
    expect(f.registerOptions?.allowedWebContentsIds?.has(601)).toBe(true);

    // Once destroyed, ID 601 must never be re-admitted
    inactiveHubWc.events.get('destroyed')?.();
    expect(f.registerOptions?.allowedWebContentsIds?.has(601)).toBe(false);
    expect(isAllowedIpcSender(senderEvent, f.registerOptions)).toBe(false);
  });

  it('rejects non-default-session SSH BrowserWindows even before any BaseWindow Hub opens', async () => {
    const defaultSession: Record<string, unknown> = { tag: 'default-session' };
    const sshSession = { tag: 'persist:ssh-host1' };
    const sshWc = createMockWebContents(701, 'https://127.0.0.1:54321/', 'window', sshSession);
    const f = await fixture(50999, 54321, {
      browserWindows: [{ isDestroyed: () => false, webContents: sshWc }],
      defaultSession,
    });
    expect(f.registerOptions?.allowedWebContentsIds?.has(701)).toBe(false);
  });
});
