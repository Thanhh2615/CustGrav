import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import * as zlib from 'node:zlib';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  mergeAICodeOrchestratorRoles,
  mergeOrchestratorModelRoles,
  resolveEffectiveSwarmConfig,
  type EffectiveSwarmSummary,
  type SwarmModelCandidate,
} from '../src/engine/model-catalog';
import * as modelCatalog from '../src/engine/model-catalog';
import * as protobufCodec from '../src/engine/protobuf-codec';
import * as httpHelpers from '../src/engine/http-helpers';
import * as fileResolver from '../src/engine/file-resolver';
import * as catalogInjector from '../src/engine/catalog-injector';
import * as googleForwarder from '../src/engine/google-forwarder';
import * as modelCache from '../src/engine/model-cache';
import * as modelIdentity from '../src/catalog/model-identity';
import * as schemaValidator from '../src/vault/schema-validator';
import { validateCustomModel } from '../src/vault/schema-validator';
import * as modelStore from '../src/vault/model-store';
import { ModelStore, writeJsonAtomic } from '../src/vault/model-store';
import { listenProxy } from '../src/engine/listen';
import { CloudCodeRouting, callerKey } from '../src/engine/cloud-code-routing';
import { createModelManager } from '../src/catalog/model-management';
import { createModelActions } from '../src/catalog/model-actions';
import * as customRequest from '../src/engine/request-executor';
import * as googlePoolFailover from '../src/engine/google-pool-failover';
import * as loopbackSecurity from '../src/engine/loopback-security';
import * as subagentRoutingModule from '../src/engine/subagent-routing';
import * as subagentModels from '../src/engine/subagent-models';
import * as nativeSubagentResponse from '../src/engine/native-subagent-response';
import type { ProxyStartOptions } from '../src/engine/server';

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const compiledProxy = ts.transpileModule(
  fs.readFileSync(path.resolve('packages/runtime/src/engine/server.ts'), 'utf8'),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  },
).outputText;

const servers: http.Server[] = [];
const proxies: { stopProxy(): Promise<void> }[] = [];
const directories: string[] = [];

const codec = {
  encryptString: (value: string) => `enc:${Buffer.from(value).toString('base64')}`,
  decryptString: (value: string) =>
    value.startsWith('enc:') ? Buffer.from(value.slice(4), 'base64').toString('utf8') : value,
};

afterEach(async () => {
  for (const server of servers) server.closeAllConnections();
  for (const proxy of proxies.splice(0)) await proxy.stopProxy();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  for (const directory of directories.splice(0)) {
    if (path.dirname(directory) !== path.resolve(tmpdir()) || !path.basename(directory).startsWith('agy-orch-roles-')) {
      throw new Error('Unexpected fixture cleanup path');
    }
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'agy-orch-roles-'));
  directories.push(directory);
  return directory;
}

async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  return `http://127.0.0.1:${await listenProxy(server, 0)}`;
}

async function proxyFixture(
  upstream: string,
  models: Record<string, unknown>[],
  ideCloudCodeRouting = false,
  lookup?: ConstructorParameters<typeof CloudCodeRouting>[1],
) {
  const directory = makeTempDir();
  fs.writeFileSync(path.join(directory, 'custom_models.json'), JSON.stringify({ models }));
  const forwarded: { target: string; headers: http.OutgoingHttpHeaders }[] = [];
  const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn() };
  const dependencies: Record<string, unknown> = {
    http: {
      ...http,
      createServer: (handler: http.RequestListener) => {
        const server = http.createServer(handler);
        servers.push(server);
        return server;
      },
    },
    https: {
      request: (target: URL, options: http.RequestOptions, callback: (response: http.IncomingMessage) => void) => {
        forwarded.push({ target: target.href, headers: { ...options.headers } });
        return http.request(new URL(target.pathname + target.search, upstream), options, callback);
      },
    },
    fs,
    path,
    zlib,
    electron: { app: { getAppPath: () => path.resolve('scratch/orchestrator-roles-fixture') } },
    'electron-log': log,
    './shared': { startCleanupInterval: vi.fn(), stopCleanupInterval: vi.fn(), recordOfficialQuota: vi.fn() },
    './model-cache': modelCache,
    './model-catalog': modelCatalog,
    './protobuf-codec': protobufCodec,
    './http-helpers': httpHelpers,
    './file-resolver': fileResolver,
    './catalog-injector': catalogInjector,
    './google-forwarder': googleForwarder,
    '../catalog/model-identity': modelIdentity,
    './subagent-routing': subagentRoutingModule,
    './subagent-models': subagentModels,
    './google-pool-failover': googlePoolFailover,
    './native-subagent-response': nativeSubagentResponse,
    './cloud-code-routing': {
      callerKey,
      CloudCodeRouting: class extends CloudCodeRouting {
        constructor() {
          super(Date.now, lookup);
        }
      },
    },
    './request-executor': customRequest,
    '../vault/model-store': { ...modelStore, readModelConfig: () => models, writeJsonAtomic },
    '../vault/schema-validator': { validateCustomModel },
    '../vault/crypto-store': {
      isEncryptionAvailable: () => false,
      encryptModels: (items: unknown) => JSON.parse(JSON.stringify(items)),
      protectStoredSecret: (value: string) => value,
      decryptModels: (items: unknown) => JSON.parse(JSON.stringify(items)),
      decryptString: (value: string) => value,
      removePlaintextBackup: () => false,
    },
    './loopback-security': loopbackSecurity,
    './listen': {
      getRequiredProxyPort: () => undefined,
      listenProxy: (server: http.Server) => listenProxy(server, 0),
    },
  };
  const module = {
    exports: {} as { startProxy(options: ProxyStartOptions): Promise<number>; stopProxy(): Promise<void> },
  };
  runInNewContext(compiledProxy, {
    module,
    exports: module.exports,
    URL,
    Buffer,
    AbortController,
    process,
    setTimeout,
    clearTimeout,
    require: (id: string) => {
      if (!Object.hasOwn(dependencies, id)) throw new Error(`Unexpected proxy dependency: ${id}`);
      return dependencies[id];
    },
  });
  proxies.push(module.exports);
  const port = await module.exports.startProxy({ dataDirectory: directory, ideCloudCodeRouting });
  return {
    url: `http://127.0.0.1:${port}`,
    forwarded,
    log,
    directory,
    startProxy: () => module.exports.startProxy({ dataDirectory: directory, ideCloudCodeRouting }),
    stopProxy: () => module.exports.stopProxy(),
  };
}

function post(url: string, body = '{}') {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const request = http.request(
      url,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer orchestrator-roles-token',
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(body),
          'accept-encoding': 'gzip',
        },
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('error', reject);
        response.on('end', () =>
          resolve({ status: response.statusCode || 0, headers: response.headers, body: Buffer.concat(chunks) }),
        );
      },
    );
    request.setTimeout(3000, () => request.destroy(new Error('Request timed out')));
    request.on('error', reject);
    request.end(body);
  });
}

describe('mergeOrchestratorModelRoles', () => {
  const sampleResponse = () => ({
    experimentIds: ['101', '202'],
    flags: [
      { name: 'use-aicode-mendel', boolValue: false },
      {
        name: 'orchestrator-model-roles',
        flagId: '42',
        stringValue: JSON.stringify({
          orchestrators: ['gemini-4-neon', 'claude-opus-5-5'],
          executors: ['gemini-4-hydrogen'],
        }),
      },
      { name: 'other-flag', intValue: '7' },
    ],
  });

  it('appends opted-in catalog IDs to requested roles only, keeping existing order and other flags intact', () => {
    const upstream = sampleResponse();
    const orchOnly = mergeOrchestratorModelRoles(upstream, {
      orchestrators: ['custom-planner'],
      executors: [],
    });
    expect(orchOnly.changed).toBe(true);
    const flags = (orchOnly.payload as { flags: Record<string, unknown>[] }).flags;
    expect(flags[0]).toEqual({ name: 'use-aicode-mendel', boolValue: false });
    expect(flags[2]).toEqual({ name: 'other-flag', intValue: '7' });
    expect(flags[1].flagId).toBe('42');
    expect(JSON.parse(flags[1].stringValue as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'claude-opus-5-5', 'custom-planner'],
      executors: ['gemini-4-hydrogen'],
    });

    const execOnly = mergeOrchestratorModelRoles(upstream, {
      orchestrators: [],
      executors: ['custom-worker'],
    });
    expect(execOnly.changed).toBe(true);
    const execFlags = (execOnly.payload as { flags: Record<string, unknown>[] }).flags;
    expect(JSON.parse(execFlags[1].stringValue as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'claude-opus-5-5'],
      executors: ['gemini-4-hydrogen', 'custom-worker'],
    });
  });

  it('supports snake_case string_value while preserving field name', () => {
    const upstream = {
      flags: [
        {
          name: 'orchestrator-model-roles',
          string_value: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: ['gemini-4-hydrogen'] }),
        },
      ],
    };
    const merged = mergeOrchestratorModelRoles(upstream, {
      orchestrators: ['custom-a'],
      executors: ['custom-b'],
    });
    expect(merged.changed).toBe(true);
    const flag = (merged.payload as { flags: Record<string, unknown>[] }).flags[0];
    expect(flag.stringValue).toBeUndefined();
    expect(JSON.parse(flag.string_value as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'custom-a'],
      executors: ['gemini-4-hydrogen', 'custom-b'],
    });
  });

  it('adds no duplicates and never reorders or removes existing entries', () => {
    const upstream = sampleResponse();
    const alreadyPresent = mergeOrchestratorModelRoles(upstream, {
      orchestrators: ['gemini-4-neon', 'claude-opus-5-5'],
      executors: ['gemini-4-hydrogen'],
    });
    expect(alreadyPresent.changed).toBe(false);
    expect(alreadyPresent.payload).toBe(upstream);

    const mixed = mergeOrchestratorModelRoles(upstream, {
      orchestrators: ['claude-opus-5-5', 'custom-new', 'custom-new'],
      executors: ['gemini-4-hydrogen', 'custom-exec', 'custom-exec'],
    });
    expect(mixed.changed).toBe(true);
    const parsed = JSON.parse((mixed.payload as { flags: Record<string, unknown>[] }).flags[1].stringValue as string);
    expect(parsed.orchestrators).toEqual(['gemini-4-neon', 'claude-opus-5-5', 'custom-new']);
    expect(parsed.executors).toEqual(['gemini-4-hydrogen', 'custom-exec']);
  });

  it('keeps exact opted-in IDs without generating stripped effort-suffix aliases', () => {
    const upstream = sampleResponse();
    const merged = mergeOrchestratorModelRoles(upstream, {
      orchestrators: ['custom-gpt-6-2-high'],
      executors: ['custom-deepseek-max'],
    });
    expect(merged.changed).toBe(true);
    const parsed = JSON.parse((merged.payload as { flags: Record<string, unknown>[] }).flags[1].stringValue as string);
    expect(parsed.orchestrators).toEqual(['gemini-4-neon', 'claude-opus-5-5', 'custom-gpt-6-2-high']);
    expect(parsed.orchestrators).not.toContain('custom-gpt-6-2');
    expect(parsed.executors).toEqual(['gemini-4-hydrogen', 'custom-deepseek-max']);
    expect(parsed.executors).not.toContain('custom-deepseek');
  });

  it('leaves response unchanged when flag is missing, malformed, or response has unexpected shape', () => {
    const roles = { orchestrators: ['custom-a'], executors: ['custom-b'] };
    const cases: unknown[] = [
      null,
      [],
      {},
      { flags: 'not-an-array' },
      { flags: [{ name: 'other-flag', stringValue: '{}' }] },
      { flags: [{ name: 'orchestrator-model-roles', boolValue: true }] },
      { flags: [{ name: 'orchestrator-model-roles', stringValue: '{not-valid-json' }] },
      { flags: [{ name: 'orchestrator-model-roles', stringValue: '[]' }] },
      { flags: [{ name: 'orchestrator-model-roles', stringValue: '{"orchestrators":["a"]}' }] },
      { flags: [{ name: 'orchestrator-model-roles', stringValue: '{"orchestrators":"a","executors":[]}' }] },
    ];
    for (const payload of cases) {
      const result = mergeOrchestratorModelRoles(payload, roles);
      expect(result.changed).toBe(false);
      expect(result.payload).toBe(payload);
      expect(Object.hasOwn(result, 'synthesized')).toBe(false);
    }
  });

  it('extracts native catalog IDs across models/availableModels/available_models/groupedModels while excluding custom, placeholders, and deprecated IDs', () => {
    const extract = (modelCatalog as Record<string, unknown>).extractNativeCatalogIds as (
      upstream: unknown,
    ) => Set<string>;
    expect(typeof extract).toBe('function');
    expect(extract(null)).toEqual(new Set());
    expect(extract([])).toEqual(new Set());

    const ids = extract({
      deprecatedModelIds: ['models/gemini-old-deprecated', 'claude-deprecated-high'],
      models: {
        'models/gemini-4-neon': { displayName: 'Neon' },
        'gemini-4-carbon-thinking': { displayName: 'Carbon' },
        'custom-user-model': { displayName: 'Custom' },
        MODEL_PLACEHOLDER_M12: { displayName: 'Placeholder' },
        'models/gemini-old-deprecated': { displayName: 'Deprecated' },
      },
      availableModels: [
        { name: 'models/claude-opus-5-5-thinking' },
        { model: 'gemini-4-argon-high' },
        { id: 'claude-sonnet-5-5-max' },
        { name: 'custom-list-item' },
        { name: 'MODEL_PLACEHOLDER_M99' },
        { name: 'claude-deprecated-high' },
      ],
      available_models: {
        'gemini-4-hydrogen': { displayName: 'Hydrogen' },
      },
      groupedModels: {
        'gemini-4-ultra': { displayName: 'Ultra' },
        'custom-grouped': { displayName: 'Custom Grouped' },
      },
    });

    expect(ids.has('gemini-4-neon')).toBe(true);
    expect(ids.has('gemini-4-carbon-thinking')).toBe(true);
    expect(ids.has('gemini-4-carbon')).toBe(true);
    expect(ids.has('claude-opus-5-5-thinking')).toBe(true);
    expect(ids.has('claude-opus-5-5')).toBe(true);
    expect(ids.has('gemini-4-argon-high')).toBe(true);
    expect(ids.has('gemini-4-argon')).toBe(true);
    expect(ids.has('claude-sonnet-5-5-max')).toBe(true);
    expect(ids.has('claude-sonnet-5-5')).toBe(true);
    expect(ids.has('gemini-4-hydrogen')).toBe(true);
    expect(ids.has('gemini-4-ultra')).toBe(true);
    expect(ids.has('gemini-4')).toBe(true);

    expect(ids.has('custom-user-model')).toBe(false);
    expect(ids.has('custom-list-item')).toBe(false);
    expect(ids.has('custom-grouped')).toBe(false);
    expect(ids.has('MODEL_PLACEHOLDER_M12')).toBe(false);
    expect(ids.has('MODEL_PLACEHOLDER_M99')).toBe(false);
    expect(ids.has('gemini-old-deprecated')).toBe(false);
    expect(ids.has('claude-deprecated-high')).toBe(false);
  });

  it('resolves fallback native seeds with upstream filtering, explicit empty seed arrays, replace mode, and per-role seedDrift', () => {
    const defaults = (modelCatalog as Record<string, unknown>).DEFAULT_NATIVE_ORCHESTRATOR_ROLES as {
      orchestrators: readonly string[];
      executors: readonly string[];
    };
    const resolveFallback = (modelCatalog as Record<string, unknown>).resolveFallbackNativeRoles as (
      policy?: Record<string, unknown>,
    ) => { roles: { orchestrators: string[]; executors: string[] }; seedDrift: boolean };

    expect(defaults).toEqual({
      orchestrators: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'claude-opus-5-5'],
      executors: ['gemini-4-hydrogen', 'claude-sonnet-5-5'],
    });
    expect(resolveFallback()).toEqual({
      roles: {
        orchestrators: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'claude-opus-5-5'],
        executors: ['gemini-4-hydrogen', 'claude-sonnet-5-5'],
      },
      seedDrift: false,
    });
    expect(resolveFallback({ mode: 'replace' })).toEqual({
      roles: { orchestrators: [], executors: [] },
      seedDrift: false,
    });

    const filtered = resolveFallback({
      nativeCatalogIds: new Set(['gemini-4-neon', 'claude-sonnet-5-5']),
      filterByUpstreamCatalog: true,
    });
    expect(filtered).toEqual({
      roles: { orchestrators: ['gemini-4-neon'], executors: ['claude-sonnet-5-5'] },
      seedDrift: false,
    });

    const drifted = resolveFallback({
      nativeCatalogIds: new Set(['brand-new-model']),
      filterByUpstreamCatalog: true,
    });
    expect(drifted).toEqual({
      roles: {
        orchestrators: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'claude-opus-5-5'],
        executors: ['gemini-4-hydrogen', 'claude-sonnet-5-5'],
      },
      seedDrift: true,
    });

    const explicitEmpty = resolveFallback({
      nativeSeeds: { orchestrators: [], executors: ['custom-native-exec'] },
      nativeCatalogIds: new Set(['custom-native-exec']),
    });
    expect(explicitEmpty).toEqual({
      roles: { orchestrators: [], executors: ['custom-native-exec'] },
      seedDrift: false,
    });
  });

  it('synthesizes missing flag only when synthesizeWhenMissing is true, respects snake_case, policy modes, and soft-error fail-closed', () => {
    const merge = mergeOrchestratorModelRoles as (
      upstream: unknown,
      roles: { orchestrators: string[]; executors: string[] },
      policy?: Record<string, unknown>,
    ) => { changed: boolean; payload: unknown; synthesized?: boolean; seedDrift?: boolean };

    // Blank custom roles + no active native policy remains a no-op even when synthesizeWhenMissing is true
    const emptyCustom = { flags: [{ name: 'use-aicode-mendel', boolValue: false }] };
    expect(merge(emptyCustom, { orchestrators: ['  '], executors: [] }, { synthesizeWhenMissing: true })).toEqual({
      changed: false,
      payload: emptyCustom,
    });

    // Soft-error payloads fail closed even when synthesizeWhenMissing is true
    for (const softErr of [
      { error: { code: 403, message: 'denied' } },
      { errors: [{ message: 'fail' }] },
      { code: 500, message: 'internal' },
      { flags: [], error: { message: 'denied' } },
    ]) {
      expect(merge(softErr, { orchestrators: ['custom-a'], executors: [] }, { synthesizeWhenMissing: true })).toEqual({
        changed: false,
        payload: softErr,
      });
    }

    // Snake-case synthesis with seedDrift and prepend placement
    const snakeRes = merge(
      { experiment_ids: ['1'], flags: [{ name: 'other', bool_value: true }] },
      { orchestrators: ['custom-orch'], executors: ['custom-exec'] },
      {
        synthesizeWhenMissing: true,
        customPlacement: 'prepend',
        nativeCatalogIds: new Set(['gemini-5-unlisted']),
        pinned: { orchestrators: ['pinned-orch'] },
        exclude: { executors: ['claude-sonnet-5-5'] },
      },
    );
    expect(snakeRes.changed).toBe(true);
    expect(snakeRes.synthesized).toBe(true);
    expect(snakeRes.seedDrift).toBe(true);
    const snakeFlags = (snakeRes.payload as { flags: Record<string, unknown>[] }).flags;
    expect(snakeFlags).toHaveLength(2);
    expect(snakeFlags[1].name).toBe('orchestrator-model-roles');
    expect(snakeFlags[1].stringValue).toBeUndefined();
    expect(JSON.parse(snakeFlags[1].string_value as string)).toEqual({
      orchestrators: [
        'pinned-orch',
        'custom-orch',
        'gemini-4-neon',
        'gemini-4-carbon',
        'gemini-4-argon',
        'claude-opus-5-5',
      ],
      executors: ['custom-exec', 'gemini-4-hydrogen'],
    });

    // Replace mode with empty custom roles still strips native roles cleanly
    const replaceRes = merge(
      sampleResponse(),
      { orchestrators: [], executors: [] },
      { mode: 'replace', pinned: { orchestrators: ['only-orch'] } },
    );
    expect(replaceRes.changed).toBe(true);
    expect(Object.hasOwn(replaceRes, 'synthesized')).toBe(false);
    const replacedFlags = (replaceRes.payload as { flags: Record<string, unknown>[] }).flags;
    expect(JSON.parse(replacedFlags[1].stringValue as string)).toEqual({
      orchestrators: ['only-orch'],
      executors: [],
    });
  });

  it('merges all duplicate orchestrator-model-roles flags including legacy value, and fails closed if any duplicate is malformed', () => {
    const merge = mergeOrchestratorModelRoles as (
      upstream: unknown,
      roles: { orchestrators: string[]; executors: string[] },
      policy?: Record<string, unknown>,
    ) => { changed: boolean; payload: unknown };

    const duplicates = {
      flags: [
        {
          name: 'orchestrator-model-roles',
          stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: [] }),
        },
        {
          name: 'orchestrator-model-roles',
          value: { orchestrators: ['gemini-4-carbon'], executors: ['gemini-4-hydrogen'] },
        },
      ],
    };
    const mergedDup = merge(duplicates, { orchestrators: ['custom-a'], executors: ['custom-b'] });
    expect(mergedDup.changed).toBe(true);
    const dupFlags = (mergedDup.payload as { flags: Record<string, unknown>[] }).flags;
    expect(JSON.parse(dupFlags[0].stringValue as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'custom-a'],
      executors: ['custom-b'],
    });
    expect(dupFlags[1].value).toEqual({
      orchestrators: ['gemini-4-carbon', 'custom-a'],
      executors: ['gemini-4-hydrogen', 'custom-b'],
    });

    const oneBadDuplicate = {
      flags: [
        {
          name: 'orchestrator-model-roles',
          stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: [] }),
        },
        { name: 'orchestrator-model-roles', boolValue: true },
      ],
    };
    expect(merge(oneBadDuplicate, { orchestrators: ['custom-a'], executors: [] })).toEqual({
      changed: false,
      payload: oneBadDuplicate,
    });
  });

  it('preserves existing native entries, duplicates, and ordering verbatim in default merge+append mode', () => {
    const withNativeDups = {
      flags: [
        {
          name: 'orchestrator-model-roles',
          stringValue: JSON.stringify({
            orchestrators: ['native-z', 'native-a', 'native-z', ''],
            executors: ['exec-b', 'exec-a', 'exec-b'],
          }),
        },
      ],
    };
    const merged = mergeOrchestratorModelRoles(withNativeDups, {
      orchestrators: ['native-a', 'custom-orch', 'custom-orch'],
      executors: ['exec-b'],
    });
    expect(merged.changed).toBe(true);
    const parsed = JSON.parse((merged.payload as { flags: { stringValue: string }[] }).flags[0].stringValue);
    expect(parsed).toEqual({
      orchestrators: ['native-z', 'native-a', 'native-z', '', 'custom-orch'],
      executors: ['exec-b', 'exec-a', 'exec-b'],
    });
  });
});

describe('mergeAICodeOrchestratorRoles', () => {
  const roles = { orchestrators: ['custom-planner'], executors: ['custom-worker'] };
  const nativeRoles = () => ({ orchestrators: ['gemini-4-neon'], executors: ['gemini-4-hydrogen'] });

  it('appends uniquely to a flags entry while preserving field names and other flags', () => {
    const upstream = {
      flags: [
        { name: 'use-aicode-mendel', boolValue: true },
        { name: 'orchestrator-model-roles', string_value: JSON.stringify(nativeRoles()) },
        { name: 'keep-me', stringValue: 'untouched' },
      ],
    };
    const merged = mergeAICodeOrchestratorRoles(upstream, roles);
    expect(merged.changed).toBe(true);
    const flags = (merged.payload as { flags: Record<string, unknown>[] }).flags;
    expect(flags[0]).toEqual({ name: 'use-aicode-mendel', boolValue: true });
    expect(flags[2]).toEqual({ name: 'keep-me', stringValue: 'untouched' });
    expect(flags[1].stringValue).toBeUndefined();
    expect(JSON.parse(flags[1].string_value as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'custom-planner'],
      executors: ['gemini-4-hydrogen', 'custom-worker'],
    });
  });

  it('supports experimentFlags nested under experimentConfig and config entries', () => {
    const upstream = {
      configs: [
        {
          experimentConfig: {
            experimentFlags: [{ name: 'orchestrator-model-roles', stringValue: JSON.stringify(nativeRoles()) }],
          },
        },
        { experimentFlags: [{ name: 'other', stringValue: 'kept' }] },
      ],
    };
    const merged = mergeAICodeOrchestratorRoles(upstream, roles);
    expect(merged.changed).toBe(true);
    const configs = (merged.payload as { configs: Record<string, unknown>[] }).configs;
    const nested = configs[0].experimentConfig as { experimentFlags: Record<string, unknown>[] };
    expect(JSON.parse(nested.experimentFlags[0].stringValue as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'custom-planner'],
      executors: ['gemini-4-hydrogen', 'custom-worker'],
    });
    expect(configs[1]).toEqual({ experimentFlags: [{ name: 'other', stringValue: 'kept' }] });
    expect(upstream.configs[0].experimentConfig.experimentFlags[0].stringValue).toBe(JSON.stringify(nativeRoles()));
  });

  it('supports a map keyed by orchestrator-model-roles with string or direct role shapes', () => {
    const stringKeyed = {
      flags: { 'orchestrator-model-roles': JSON.stringify(nativeRoles()), other: 'untouched' },
    };
    const mergedString = mergeAICodeOrchestratorRoles(stringKeyed, roles);
    expect(mergedString.changed).toBe(true);
    const stringFlags = (mergedString.payload as { flags: Record<string, unknown> }).flags;
    expect(JSON.parse(stringFlags['orchestrator-model-roles'] as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'custom-planner'],
      executors: ['gemini-4-hydrogen', 'custom-worker'],
    });
    expect(stringFlags.other).toBe('untouched');

    const directKeyed = { experimentFlags: { 'orchestrator-model-roles': nativeRoles() } };
    const mergedDirect = mergeAICodeOrchestratorRoles(directKeyed, roles);
    expect(mergedDirect.changed).toBe(true);
    expect(
      (mergedDirect.payload as { experimentFlags: Record<string, Record<string, unknown>> }).experimentFlags[
        'orchestrator-model-roles'
      ],
    ).toEqual({
      orchestrators: ['gemini-4-neon', 'custom-planner'],
      executors: ['gemini-4-hydrogen', 'custom-worker'],
    });
  });

  it('adds no duplicates and leaves unrelated or malformed payloads byte-identical', () => {
    const already = { flags: [{ name: 'orchestrator-model-roles', stringValue: JSON.stringify(nativeRoles()) }] };
    const unchanged = mergeAICodeOrchestratorRoles(already, { orchestrators: ['gemini-4-neon'], executors: [] });
    expect(unchanged.changed).toBe(false);
    expect(unchanged.payload).toBe(already);

    for (const payload of [
      null,
      [],
      {},
      { flags: [{ name: 'other', stringValue: '{}' }] },
      { flags: [{ name: 'orchestrator-model-roles', stringValue: '{broken' }] },
      { flags: [{ name: 'orchestrator-model-roles', stringValue: '[]' }] },
      { flags: [{ name: 'orchestrator-model-roles', stringValue: '{"orchestrators":[]}' }] },
    ]) {
      const result = mergeAICodeOrchestratorRoles(payload, roles);
      expect(result).toEqual({ changed: false, payload });
      expect(Object.hasOwn(result, 'synthesized')).toBe(false);
    }
  });

  it('merges all duplicate flags including legacy value without short-circuiting, and never synthesizes a duplicate when existing is present or malformed', () => {
    const merge = mergeAICodeOrchestratorRoles as (
      upstream: unknown,
      roles: { orchestrators: string[]; executors: string[] },
      policy?: Record<string, unknown>,
    ) => { changed: boolean; payload: unknown; synthesized?: boolean; seedDrift?: boolean };

    const multi = {
      configs: [
        { flags: [{ name: 'orchestrator-model-roles', value: { orchestrators: ['gemini-4-neon'], executors: [] } }] },
        {
          experimentConfig: {
            experimentFlags: [{ name: 'orchestrator-model-roles', stringValue: JSON.stringify(nativeRoles()) }],
          },
        },
      ],
    };
    const mergedMulti = merge(multi, roles, { synthesizeWhenMissing: true });
    expect(mergedMulti.changed).toBe(true);
    expect(Object.hasOwn(mergedMulti, 'synthesized')).toBe(false);
    const outConfigs = (mergedMulti.payload as { configs: Record<string, unknown>[] }).configs;
    expect((outConfigs[0].flags as Record<string, unknown>[])[0].value).toEqual({
      orchestrators: ['gemini-4-neon', 'custom-planner'],
      executors: ['custom-worker'],
    });
    const secondFlags = (outConfigs[1].experimentConfig as { experimentFlags: Record<string, unknown>[] })
      .experimentFlags;
    expect(JSON.parse(secondFlags[0].stringValue as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'custom-planner'],
      executors: ['gemini-4-hydrogen', 'custom-worker'],
    });

    // Existing malformed flag prevents synthesis of a duplicate flag even when synthesizeWhenMissing is true
    const malformedExisting = {
      experimentConfig: {
        experimentFlags: [{ name: 'orchestrator-model-roles', boolValue: true }],
      },
    };
    expect(merge(malformedExisting, roles, { synthesizeWhenMissing: true })).toEqual({
      changed: false,
      payload: malformedExisting,
    });

    // Existing satisfied flag prevents synthesis of a duplicate flag
    const satisfiedExisting = {
      flags: [{ name: 'orchestrator-model-roles', stringValue: JSON.stringify(nativeRoles()) }],
    };
    expect(
      merge(satisfiedExisting, { orchestrators: ['gemini-4-neon'], executors: [] }, { synthesizeWhenMissing: true }),
    ).toEqual({
      changed: false,
      payload: satisfiedExisting,
    });

    // Depth guard beyond MAX_AICODE_DEPTH (32) fails closed even when synthesizeWhenMissing is true
    let deep: Record<string, unknown> = {
      flags: [{ name: 'orchestrator-model-roles', stringValue: JSON.stringify(nativeRoles()) }],
    };
    for (let i = 0; i < 40; i++) deep = { nested: deep };
    expect(merge(deep, roles, { synthesizeWhenMissing: false })).toEqual({ changed: false, payload: deep });
    expect(merge(deep, roles, { synthesizeWhenMissing: true })).toEqual({ changed: false, payload: deep });
  });

  it('follows plan container priority for root stubs vs configs[] and validates all configs[] entries upfront', () => {
    const merge = mergeAICodeOrchestratorRoles as (
      upstream: unknown,
      roles: { orchestrators: string[]; executors: string[] },
      policy?: Record<string, unknown>,
    ) => { changed: boolean; payload: unknown; synthesized?: boolean };

    // Empty root stub (experimentConfig: {}) wins over configs[] per plan.md L132-133
    const stubBeforeConfigs = {
      experimentConfig: {},
      configs: [{ flags: [{ name: 'other', stringValue: '1' }] }],
    };
    const resStub = merge(stubBeforeConfigs, roles, { synthesizeWhenMissing: true });
    expect(resStub.changed).toBe(true);
    expect(resStub.synthesized).toBe(true);
    const outStub = resStub.payload as {
      experimentConfig: { experimentFlags: { name: string }[] };
      configs: { flags: unknown[] }[];
    };
    expect(outStub.experimentConfig.experimentFlags[0].name).toBe('orchestrator-model-roles');
    expect(outStub.configs[0].flags).toHaveLength(1);

    // Inside configs[], an entry with an existing flags/experimentConfig container wins over plain configs[0]
    const plainFirstConfig = {
      configs: [{ id: 'plain-0' }, { flags: [] }],
    };
    const resConfigs = merge(plainFirstConfig, roles, { synthesizeWhenMissing: true });
    expect(resConfigs.changed).toBe(true);
    const outConfigs = (resConfigs.payload as { configs: Record<string, unknown>[] }).configs;
    expect(outConfigs[0]).toEqual({ id: 'plain-0' });
    expect((outConfigs[1].flags as { name: string }[])[0].name).toBe('orchestrator-model-roles');

    // Malformed configs[1] fails closed upfront even when configs[0] or root flags is populated
    const badSecondConfigWithPopulatedRoot = {
      flags: [{ name: 'other', stringValue: 'kept' }],
      configs: [{ id: 'ok' }, { flags: 'malformed' }],
    };
    expect(merge(badSecondConfigWithPopulatedRoot, roles, { synthesizeWhenMissing: true })).toEqual({
      changed: false,
      payload: badSecondConfigWithPopulatedRoot,
    });
  });

  it('synthesizes missing flag into AICode containers by priority (populated beats empty stubs) and fails closed on invalid containers or soft errors', () => {
    const merge = mergeAICodeOrchestratorRoles as (
      upstream: unknown,
      roles: { orchestrators: string[]; executors: string[] },
      policy?: Record<string, unknown>,
    ) => { changed: boolean; payload: unknown; synthesized?: boolean; seedDrift?: boolean };

    // Invalid containers and soft-error payloads fail closed
    for (const invalid of [
      { experimentConfig: 'not-object' },
      { experiment_config: [] },
      { experimentFlags: 'not-container' },
      { flags: 123 },
      { configs: 'not-array' },
      { configs: ['not-object'] },
      { experimentConfig: { experimentFlags: 'bad' } },
      { error: { message: 'denied' } },
      { errors: ['denied'] },
      { code: 503, message: 'unavailable' },
    ]) {
      expect(merge(invalid, roles, { synthesizeWhenMissing: true })).toEqual({
        changed: false,
        payload: invalid,
      });
    }

    // Populated root experimentFlags beats empty experimentConfig stub
    const stubPlusPopulated = {
      experimentConfig: {},
      experimentFlags: [{ name: 'other', stringValue: 'kept' }],
    };
    const res1 = merge(stubPlusPopulated, roles, { synthesizeWhenMissing: true });
    expect(res1.changed).toBe(true);
    expect(res1.synthesized).toBe(true);
    const payload1 = res1.payload as {
      experimentConfig: Record<string, unknown>;
      experimentFlags: Record<string, unknown>[];
    };
    expect(payload1.experimentConfig).toEqual({});
    expect(payload1.experimentFlags).toHaveLength(2);
    expect(payload1.experimentFlags[1].name).toBe('orchestrator-model-roles');
    expect(JSON.parse(payload1.experimentFlags[1].stringValue as string)).toEqual({
      orchestrators: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'claude-opus-5-5', 'custom-planner'],
      executors: ['gemini-4-hydrogen', 'claude-sonnet-5-5', 'custom-worker'],
    });

    // Map-keyed plain object with object siblings gets plain roleMap, while mixed/string siblings get JSON string
    const objectMap = { flags: { 'other-flag': { enabled: true } } };
    const resObjMap = merge(objectMap, roles, { synthesizeWhenMissing: true });
    expect(resObjMap.synthesized).toBe(true);
    expect((resObjMap.payload as { flags: Record<string, unknown> }).flags['orchestrator-model-roles']).toEqual({
      orchestrators: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-4-argon', 'claude-opus-5-5', 'custom-planner'],
      executors: ['gemini-4-hydrogen', 'claude-sonnet-5-5', 'custom-worker'],
    });

    const stringMap = { flags: { 'other-flag': 'raw-value' } };
    const resStrMap = merge(stringMap, roles, { synthesizeWhenMissing: true });
    expect(typeof (resStrMap.payload as { flags: Record<string, unknown> }).flags['orchestrator-model-roles']).toBe(
      'string',
    );

    // configs[] flag list appends directly; configs: [] creates experimentConfig.experimentFlags
    const configsFlagList = { configs: [{ name: 'feature-x', bool_value: true }] };
    const resCfgFlags = merge(configsFlagList, roles, { synthesizeWhenMissing: true });
    const cfgItems = (resCfgFlags.payload as { configs: Record<string, unknown>[] }).configs;
    expect(cfgItems).toHaveLength(2);
    expect(cfgItems[1].name).toBe('orchestrator-model-roles');
    expect(typeof cfgItems[1].string_value).toBe('string');

    const emptyConfigs = { configs: [] };
    const resEmptyCfg = merge(emptyConfigs, roles, { synthesizeWhenMissing: true });
    expect(
      (resEmptyCfg.payload as { configs: Array<{ experimentConfig: { experimentFlags: unknown[] } }> }).configs[0]
        .experimentConfig.experimentFlags,
    ).toHaveLength(1);

    // Plain object fallback respects snake_case vs camelCase and emits seedDrift when catalog misses seeds
    const plainSnake = { experiment_ids: ['9'] };
    const resPlainSnake = merge(plainSnake, roles, {
      synthesizeWhenMissing: true,
      nativeCatalogIds: new Set(['unmatched-native']),
    });
    expect(resPlainSnake.changed).toBe(true);
    expect(resPlainSnake.synthesized).toBe(true);
    expect(resPlainSnake.seedDrift).toBe(true);
    const expCfg = (resPlainSnake.payload as { experiment_config: { experiment_flags: Record<string, unknown>[] } })
      .experiment_config;
    expect(typeof expCfg.experiment_flags[0].string_value).toBe('string');
  });
});

describe('nativeRoles schema validation and JSON import', () => {
  const baseModel = {
    name: 'models/deepseek',
    displayName: 'DeepSeek',
    provider: 'openai',
    apiUrl: 'https://api.example.com/v1',
    apiKey: 'secret-key',
    externalModelName: 'deepseek-v4.1-flash',
  };

  it('accepts omitted, empty, single, and dual roles and rejects invalid or duplicate entries', () => {
    expect(validateCustomModel({ ...baseModel }).valid).toBe(true);
    expect(validateCustomModel({ ...baseModel, nativeRoles: [] }).valid).toBe(true);
    expect(validateCustomModel({ ...baseModel, nativeRoles: ['orchestrator'] }).valid).toBe(true);
    expect(validateCustomModel({ ...baseModel, nativeRoles: ['executor'] }).valid).toBe(true);
    expect(validateCustomModel({ ...baseModel, nativeRoles: ['orchestrator', 'executor'] }).valid).toBe(true);

    expect(validateCustomModel({ ...baseModel, nativeRoles: ['planner'] }).valid).toBe(false);
    expect(validateCustomModel({ ...baseModel, nativeRoles: ['orchestrator', 'orchestrator'] }).valid).toBe(false);
    expect(validateCustomModel({ ...baseModel, nativeRoles: 'orchestrator' }).valid).toBe(false);
  });

  it('preserves nativeRoles through JSON import and drops empty arrays on save', () => {
    const dir = makeTempDir();
    const store = new ModelStore(path.join(dir, 'custom_models.json'), codec);
    store.import(
      JSON.stringify({
        models: [
          { ...baseModel, name: 'models/orch', nativeRoles: ['orchestrator'] },
          { ...baseModel, name: 'models/both', nativeRoles: ['orchestrator', 'executor'] },
          { ...baseModel, name: 'models/none', nativeRoles: [] },
        ],
      }),
    );
    const saved = store.read();
    expect(saved.find((m) => m.name === 'models/orch')?.nativeRoles).toEqual(['orchestrator']);
    expect(saved.find((m) => m.name === 'models/both')?.nativeRoles).toEqual(['orchestrator', 'executor']);
    expect(saved.find((m) => m.name === 'models/none')).not.toHaveProperty('nativeRoles');
  });
});

describe('Cloud Code /v1internal:listExperiments proxy boundary', () => {
  const makeModel = (
    name: string,
    externalModelName: string,
    extra: Record<string, unknown> = {},
  ): Record<string, unknown> => ({
    name,
    displayName: externalModelName,
    provider: 'openai',
    apiUrl: 'https://provider.example/v1',
    apiKey: 'secret-key',
    encrypted: true,
    externalModelName,
    enabled: true,
    ...extra,
  });

  it('forwards /v1internal:listExperiments untouched when no enabled model opts in', async () => {
    const rawUpstream = JSON.stringify({
      flags: [
        {
          name: 'orchestrator-model-roles',
          stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: ['gemini-4-hydrogen'] }),
        },
        { name: 'use-aicode-mendel', boolValue: true },
      ],
    });
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(rawUpstream);
      });
    });
    const proxy = await proxyFixture(upstream, [
      makeModel('models/ordinary', 'ordinary-model'),
      makeModel('models/disabled-opted', 'disabled-model', {
        enabled: false,
        nativeRoles: ['orchestrator', 'executor'],
      }),
    ]);

    const result = await post(`${proxy.url}/v1internal:listExperiments`);
    expect(result.status).toBe(200);
    expect(result.body.toString('utf8')).toBe(rawUpstream);
  });

  // The language server polls listExperiments. Without an opted-in model the proxy must not
  // allocate native identities (a file lock and a write) on every poll.
  it('does not allocate model identities for listExperiments when no enabled model opts in', async () => {
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ flags: [] }));
      });
    });
    const proxy = await proxyFixture(upstream, [makeModel('models/ordinary', 'ordinary-model')]);
    for (let poll = 0; poll < 3; poll++) {
      expect((await post(`${proxy.url}/v1internal:listExperiments`)).status).toBe(200);
    }
    expect(fs.readdirSync(proxy.directory).filter((name) => name.startsWith('custom_model_identities'))).toEqual([]);
  });

  it('appends exact catalog IDs for opted-in roles only on the same cloudCodeRouting route', async () => {
    const upstreamExperiments = {
      experimentIds: ['9001'],
      flags: [
        { name: 'use-aicode-mendel', boolValue: false },
        {
          name: 'orchestrator-model-roles',
          stringValue: JSON.stringify({
            orchestrators: ['gemini-4-neon', 'claude-opus-5-5'],
            executors: ['gemini-4-hydrogen'],
          }),
        },
        { name: 'keep-me', stringValue: 'untouched' },
      ],
    };
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url?.includes('/v1internal:fetchAvailableModels')) {
          res.end(JSON.stringify({ models: { 'gemini-4-neon': { displayName: 'Gemini 4 Neon' } } }));
          return;
        }
        res.end(JSON.stringify(upstreamExperiments));
      });
    });
    const lookup = vi.fn().mockResolvedValue({ status: 200, body: { paidTier: { usesGcpTos: true } } });
    const proxy = await proxyFixture(
      upstream,
      [
        makeModel('models/orch-only', 'planner-alpha', { nativeRoles: ['orchestrator'] }),
        makeModel('models/exec-only', 'worker-beta', { nativeRoles: ['executor'] }),
        makeModel('models/both-roles', 'dual-gamma', { nativeRoles: ['orchestrator', 'executor'] }),
        makeModel('models/default-off', 'plain-delta'),
        makeModel('models/disabled-dual', 'disabled-eps', {
          enabled: false,
          nativeRoles: ['orchestrator', 'executor'],
        }),
      ],
      true,
      lookup,
    );

    const catalogRes = await post(`${proxy.url}/v1internal:fetchAvailableModels`);
    expect(catalogRes.status).toBe(200);
    const catalogModels = Object.keys(
      (JSON.parse(catalogRes.body.toString('utf8')) as { models: Record<string, unknown> }).models,
    );

    const expRes = await post(`${proxy.url}/v1internal:listExperiments`);
    expect(expRes.status).toBe(200);
    expect(proxy.log.error).not.toHaveBeenCalled();

    // Same cloudCodeRouting account route as fetchAvailableModels, and uncompressed request.
    expect(proxy.forwarded.map((entry) => entry.target)).toEqual([
      'https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels',
      'https://cloudcode-pa.googleapis.com/v1internal:listExperiments',
    ]);
    expect(proxy.forwarded[1].headers['accept-encoding']).toBeUndefined();

    const parsed = JSON.parse(expRes.body.toString('utf8')) as {
      experimentIds: string[];
      flags: Record<string, unknown>[];
    };
    expect(parsed.experimentIds).toEqual(['9001']);
    expect(parsed.flags[0]).toEqual({ name: 'use-aicode-mendel', boolValue: false });
    expect(parsed.flags[2]).toEqual({ name: 'keep-me', stringValue: 'untouched' });

    const roles = JSON.parse(parsed.flags[1].stringValue as string) as {
      orchestrators: string[];
      executors: string[];
    };
    expect(roles.orchestrators).toEqual([
      'gemini-4-neon',
      'claude-opus-5-5',
      'custom-planner-alpha',
      'custom-dual-gamma',
    ]);
    expect(roles.executors).toEqual(['gemini-4-hydrogen', 'custom-worker-beta', 'custom-dual-gamma']);

    // Every appended ID matches what fetchAvailableModels advertises.
    for (const id of ['custom-planner-alpha', 'custom-worker-beta', 'custom-dual-gamma']) {
      expect(catalogModels).toContain(id);
    }
    expect(roles.orchestrators).not.toContain('custom-worker-beta');
    expect(roles.executors).not.toContain('custom-planner-alpha');
    expect(roles.orchestrators).not.toContain('custom-plain-delta');
    expect(roles.executors).not.toContain('custom-plain-delta');
    expect(roles.orchestrators).not.toContain('custom-disabled-eps');
    expect(roles.executors).not.toContain('custom-disabled-eps');
  });

  it('synthesizes missing flag under default fallbackSynthesis auto while passing malformed JSON and non-200 unchanged, and passes missing flag unchanged when fallbackSynthesis is never', async () => {
    const responses = [
      { status: 200, body: '{"flags":[{"name":"other","boolValue":true}]}' },
      { status: 200, body: '{"flags":[{"name":"orchestrator-model-roles","stringValue":"{broken"}]}' },
      { status: 403, body: '{"error":{"status":"PERMISSION_DENIED"}}' },
    ];
    let index = 0;
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        const next = responses[index % responses.length];
        index++;
        res.writeHead(next.status, { 'content-type': 'application/json' });
        res.end(next.body);
      });
    });
    const proxy = await proxyFixture(upstream, [
      makeModel('models/orch', 'planner-alpha', { nativeRoles: ['orchestrator'] }),
    ]);

    // Default fallbackSynthesis='auto' synthesizes missing orchestrator-model-roles flag
    const autoMissing = await post(`${proxy.url}/v1internal:listExperiments`);
    expect(autoMissing.status).toBe(200);
    const autoParsed = JSON.parse(autoMissing.body.toString('utf8')) as { flags: Record<string, unknown>[] };
    expect(autoParsed.flags).toHaveLength(2);
    expect(autoParsed.flags[1].name).toBe('orchestrator-model-roles');
    expect(JSON.parse(autoParsed.flags[1].stringValue as string).orchestrators).toContain('custom-planner-alpha');

    // Malformed flag and non-200 still pass through unchanged under auto
    for (const expected of responses.slice(1)) {
      const result = await post(`${proxy.url}/v1internal:listExperiments`);
      expect(result.status).toBe(expected.status);
      expect(result.body.toString('utf8')).toBe(expected.body);
    }

    // With fallbackSynthesis='never' saved on disk, missing flag also passes through unchanged
    fs.writeFileSync(
      path.join(proxy.directory, 'orchestrator_roles_config.json'),
      JSON.stringify({ schemaVersion: 1, fallbackSynthesis: 'never' }),
      'utf8',
    );
    const neverMissing = await post(`${proxy.url}/v1internal:listExperiments`);
    expect(neverMissing.status).toBe(200);
    expect(neverMissing.body.toString('utf8')).toBe(responses[0].body);
  });

  it.each(['boolValue', 'bool_value'] as const)(
    'never mutates use-aicode-mendel (%s), native-swarm-suggested-models, or policy flags',
    async (boolKey) => {
      const swarmFlagValue = JSON.stringify({
        models: [{ name: 'gemini-4-neon', notes: 'Native default' }],
        quotaBuckets: { default: 'standard' },
      });
      const upstreamPayload = {
        flags: [
          { name: 'use-aicode-mendel', [boolKey]: true },
          {
            name: 'orchestrator-model-roles',
            stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: ['gemini-4-hydrogen'] }),
          },
          { name: 'native-swarm-suggested-models', stringValue: swarmFlagValue },
          { name: 'host-approval-policy', stringValue: 'strict' },
        ],
      };
      const upstream = await serve((req, res) => {
        req.resume();
        req.on('end', () => {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(upstreamPayload));
        });
      });
      const proxy = await proxyFixture(upstream, [
        makeModel('models/orch-high', 'gpt-6-2-high', { nativeRoles: ['orchestrator'] }),
        makeModel('models/ordinary', 'ordinary-worker'),
      ]);

      const result = await post(`${proxy.url}/v1internal:listExperiments`);
      expect(result.status).toBe(200);
      const parsed = JSON.parse(result.body.toString('utf8')) as { flags: Record<string, unknown>[] };
      expect(parsed.flags.find((flag) => flag.name === 'use-aicode-mendel')).toEqual({
        name: 'use-aicode-mendel',
        [boolKey]: true,
      });
      expect(parsed.flags.find((flag) => flag.name === 'native-swarm-suggested-models')).toEqual({
        name: 'native-swarm-suggested-models',
        stringValue: swarmFlagValue,
      });
      expect(parsed.flags.find((flag) => flag.name === 'host-approval-policy')).toEqual({
        name: 'host-approval-policy',
        stringValue: 'strict',
      });
      const roles = JSON.parse(
        parsed.flags.find((flag) => flag.name === 'orchestrator-model-roles')?.stringValue as string,
      ) as { orchestrators: string[]; executors: string[] };
      expect(roles.orchestrators).toEqual(['gemini-4-neon', 'custom-gpt-6-2-high']);
      expect(roles.orchestrators).not.toContain('custom-gpt-6-2');
      expect(roles.executors).toEqual(['gemini-4-hydrogen']);

      const healthRes = await fetch(`${proxy.url}/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as { aicodeMendelActive?: boolean };
      expect(healthJson.aicodeMendelActive).toBe(true);
      expect(proxy.log.info).toHaveBeenCalledWith(expect.stringContaining('use-aicode-mendel'));

      // Verify state resets cleanly when upstream flips use-aicode-mendel back to false
      upstreamPayload.flags[0] = { name: 'use-aicode-mendel', [boolKey]: false };
      expect((await post(`${proxy.url}/v1internal:listExperiments`)).status).toBe(200);
      const updatedHealth = (await (await fetch(`${proxy.url}/health`)).json()) as { aicodeMendelActive?: boolean };
      expect(updatedHealth.aicodeMendelActive).toBe(false);
    },
  );

  it('tracks read-only use-aicode-mendel diagnostics via /health even when no model opts into nativeRoles', async () => {
    const upstreamPayload = {
      flags: [
        { name: 'use-aicode-mendel', boolValue: true },
        {
          name: 'orchestrator-model-roles',
          stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: ['gemini-4-hydrogen'] }),
        },
      ],
    };
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(upstreamPayload));
      });
    });
    const proxy = await proxyFixture(upstream, [makeModel('models/ordinary', 'ordinary-worker')]);

    const res = await post(`${proxy.url}/v1internal:listExperiments`);
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body.toString('utf8'))).toEqual(upstreamPayload);

    const healthJson = (await (await fetch(`${proxy.url}/health`)).json()) as { aicodeMendelActive?: boolean };
    expect(healthJson.aicodeMendelActive).toBe(true);
    expect(proxy.log.info).toHaveBeenCalledWith(expect.stringContaining('use-aicode-mendel'));

    upstreamPayload.flags[0] = { name: 'use-aicode-mendel', boolValue: false };
    expect((await post(`${proxy.url}/v1internal:listExperiments`)).status).toBe(200);
    const resetHealth = (await (await fetch(`${proxy.url}/health`)).json()) as { aicodeMendelActive?: boolean };
    expect(resetHealth.aicodeMendelActive).toBe(false);
  });

  it('resolves exact, group, and both roleIdModes without stripping singleton effort suffixes', () => {
    const collect = (catalogInjector as Record<string, unknown>).collectOptedInOrchestratorRoleIds as (
      models: Record<string, unknown>[],
      resolveIdentities: (
        models: Record<string, unknown>[],
      ) => Map<string, { name: string; catalogId: string; placeholderId?: string }>,
      options?: { roleIdMode?: 'exact' | 'group' | 'both' },
    ) => { orchestrators: string[]; executors: string[] };

    const resolveSpy = vi.fn((models: Record<string, unknown>[]) => {
      const map = new Map<string, { name: string; catalogId: string; placeholderId?: string }>();
      for (const m of models) {
        const ext = String(m.externalModelName || m.name);
        map.set(String(m.name), {
          name: String(m.name),
          catalogId: `custom-${ext}`,
          placeholderId: 'MODEL_PLACEHOLDER_M10',
        });
      }
      return map;
    });

    // Disabled opted-in model never invokes resolveIdentities
    expect(
      collect([makeModel('models/dis', 'dis-high', { enabled: false, nativeRoles: ['orchestrator'] })], resolveSpy, {
        roleIdMode: 'both',
      }),
    ).toEqual({ orchestrators: [], executors: [] });
    expect(resolveSpy).not.toHaveBeenCalled();

    const familyModels = [
      makeModel('models/fam-low', 'gpt-6-low', { nativeRoles: ['orchestrator'] }),
      makeModel('models/fam-high', 'gpt-6-high', { nativeRoles: ['orchestrator'] }),
      makeModel('models/singleton', 'deepseek-max', { nativeRoles: ['executor'] }),
    ];

    expect(collect(familyModels, resolveSpy, { roleIdMode: 'exact' })).toEqual({
      orchestrators: ['custom-gpt-6-low', 'custom-gpt-6-high'],
      executors: ['custom-deepseek-max'],
    });
    expect(collect(familyModels, resolveSpy, { roleIdMode: 'group' })).toEqual({
      orchestrators: ['custom-gpt-6'],
      executors: ['custom-deepseek-max'],
    });
    expect(collect(familyModels, resolveSpy, { roleIdMode: 'both' })).toEqual({
      orchestrators: ['custom-gpt-6-low', 'custom-gpt-6', 'custom-gpt-6-high'],
      executors: ['custom-deepseek-max'],
    });
  });

  it('scopes nativeCatalogByCaller per caller Bearer digest, exposes /health + /metrics telemetry, ignores query-spoofed paths, and resets on restart', async () => {
    let catalogCall = 0;
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        if (req.url === '/v1internal:fetchAvailableModels') {
          catalogCall++;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              models:
                catalogCall === 1
                  ? { 'gemini-4-neon': { displayName: 'Neon' }, 'gemini-4-hydrogen': { displayName: 'H' } }
                  : { 'future-gemini-9': { displayName: 'Future' } },
            }),
          );
          return;
        }
        if (req.url === '/v1internal:listExperiments') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ flags: [{ name: 'other', boolValue: true }] }));
          return;
        }
        if (req.url?.includes(':fetchConfig')) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end('not-valid-json');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ transparentPath: req.url }));
      });
    });

    const proxy = await proxyFixture(upstream, [
      makeModel('models/orch', 'planner-alpha', { nativeRoles: ['orchestrator'] }),
    ]);

    const postAs = (token: string, route: string) =>
      new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
        const req = http.request(
          `${proxy.url}${route}`,
          {
            method: 'POST',
            headers: {
              authorization: `Bearer ${token}`,
              'content-type': 'application/json',
              'content-length': '2',
            },
          },
          (res) => {
            const chunks: Buffer[] = [];
            res.on('data', (c: Buffer) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks) }));
          },
        );
        req.on('error', reject);
        req.end('{}');
      });

    // Caller A observes gemini-4-neon + gemini-4-hydrogen; Caller B observes future-gemini-9 (seedDrift)
    expect((await postAs('caller-alpha-token', '/v1internal:fetchAvailableModels')).status).toBe(200);
    expect((await postAs('caller-beta-token', '/v1internal:fetchAvailableModels')).status).toBe(200);

    const expA = JSON.parse(
      (await postAs('caller-alpha-token', '/v1internal:listExperiments')).body.toString('utf8'),
    ) as {
      flags: { name: string; stringValue?: string }[];
    };
    const rolesA = JSON.parse(expA.flags.find((f) => f.name === 'orchestrator-model-roles')!.stringValue!) as {
      orchestrators: string[];
      executors: string[];
    };
    expect(rolesA).toEqual({
      orchestrators: ['gemini-4-neon', 'custom-planner-alpha'],
      executors: ['gemini-4-hydrogen'],
    });

    const expB = JSON.parse(
      (await postAs('caller-beta-token', '/v1internal:listExperiments')).body.toString('utf8'),
    ) as {
      flags: { name: string; stringValue?: string }[];
    };
    const rolesB = JSON.parse(expB.flags.find((f) => f.name === 'orchestrator-model-roles')!.stringValue!) as {
      orchestrators: string[];
      executors: string[];
    };
    expect(rolesB.orchestrators).toContain('gemini-4-carbon');
    expect(rolesB.orchestrators).toContain('custom-planner-alpha');

    // Spoofed query containing /v1internal:listExperiments must not be intercepted as listExperiments
    const spoofed = await postAs(
      'caller-alpha-token',
      '/v1beta/models/other:generateContent?next=/v1internal:listExperiments',
    );
    expect(JSON.parse(spoofed.body.toString('utf8'))).toEqual({
      transparentPath: '/v1beta/models/other:generateContent?next=/v1internal:listExperiments',
    });

    // Unparseable 200 JSON on :fetchConfig passes through and logs warn once (edge-triggered)
    const badFetchCfg1 = await postAs('caller-alpha-token', '/v1beta:fetchConfig');
    const badFetchCfg2 = await postAs('caller-alpha-token', '/v1beta:fetchConfig');
    expect(badFetchCfg1.body.toString('utf8')).toBe('not-valid-json');
    expect(badFetchCfg2.body.toString('utf8')).toBe('not-valid-json');
    const parseWarns = proxy.log.warn.mock.calls.filter((args) => String(args[0]).includes('JSON'));
    expect(parseWarns).toHaveLength(1);

    const health = (await (await fetch(`${proxy.url}/health`)).json()) as {
      orchestratorRoles?: {
        configSource: string;
        fallbackSynthesis: string;
        mode: string;
        roleIdMode: string;
        aicodeFetchConfigSeen: boolean;
        seedDrift: boolean;
        observedCallers: number;
        lastEvent: string;
      };
    };
    expect(health.orchestratorRoles).toMatchObject({
      configSource: 'default',
      fallbackSynthesis: 'auto',
      mode: 'merge',
      roleIdMode: 'exact',
      aicodeFetchConfigSeen: true,
      seedDrift: true,
      observedCallers: 2,
    });

    const metrics = (await (await fetch(`${proxy.url}/metrics`)).json()) as {
      orchestratorRoles?: {
        synthesized: number;
        seedDrift: number;
        parseWarnings: number;
      };
    };
    expect(metrics.orchestratorRoles).toMatchObject({
      synthesized: 2,
      seedDrift: 1,
      parseWarnings: 2,
    });

    // Non-drifting merge on caller-alpha must NOT clear caller-beta's seedDrift telemetry
    const alphaMerge = await postAs('caller-alpha-token', '/v1internal:listExperiments');
    expect(alphaMerge.status).toBe(200);
    const healthAfterAlpha = (await (await fetch(`${proxy.url}/health`)).json()) as {
      orchestratorRoles?: { seedDrift: boolean };
    };
    expect(healthAfterAlpha.orchestratorRoles?.seedDrift).toBe(true);

    // Real stopProxy() + startProxy() on the same proxy instance resets all state and counters
    await proxy.stopProxy();
    const restartedPort = await proxy.startProxy();
    const restartedUrl = `http://127.0.0.1:${restartedPort}`;
    const freshHealth = (await (await fetch(`${restartedUrl}/health`)).json()) as {
      aicodeMendelActive?: boolean;
      orchestratorRoles?: {
        aicodeFetchConfigSeen: boolean;
        seedDrift: boolean;
        observedCallers: number;
        lastEvent: string | null;
      };
    };
    expect(freshHealth.aicodeMendelActive).toBe(false);
    expect(freshHealth.orchestratorRoles).toMatchObject({
      aicodeFetchConfigSeen: false,
      seedDrift: false,
      observedCallers: 0,
      lastEvent: null,
    });
    const freshMetrics = (await (await fetch(`${restartedUrl}/metrics`)).json()) as {
      orchestratorRoles?: { synthesized: number; seedDrift: number; parseWarnings: number };
    };
    expect(freshMetrics.orchestratorRoles).toMatchObject({
      synthesized: 0,
      seedDrift: 0,
      parseWarnings: 0,
    });
  });

  it('validates, persists, caches, fails open on corrupt file, exposes RPC actions, and applies config policy in proxy', async () => {
    const validateCfg = (schemaValidator as Record<string, unknown>).validateOrchestratorRolesConfig as (
      raw: unknown,
    ) => { valid: boolean; error?: string; value?: Record<string, unknown> };
    const defaultCfg = (schemaValidator as Record<string, unknown>).DEFAULT_ORCHESTRATOR_ROLES_CONFIG as Record<
      string,
      unknown
    >;

    expect(typeof validateCfg).toBe('function');
    expect(defaultCfg).toEqual({
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'merge',
      customPlacement: 'append',
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact',
    });

    expect(validateCfg({ schemaVersion: 1, mode: 'replace', roleIdMode: 'both' }).valid).toBe(true);
    expect(validateCfg({ schemaVersion: 2 }).valid).toBe(false);
    expect(validateCfg({ unknownField: true }).valid).toBe(false);
    expect(validateCfg({ fallbackSynthesis: 'always' }).valid).toBe(false);
    expect(validateCfg({ pinned: { orchestrators: ['a', ' a '] } }).valid).toBe(false);
    expect(validateCfg({ pinned: { orchestrators: ['bad\nchar'] } }).valid).toBe(false);
    expect(validateCfg({ exclude: { executors: [''] } }).valid).toBe(false);
    expect(validateCfg({ nativeSeeds: { orchestrators: Array.from({ length: 65 }, (_, i) => `m-${i}`) } }).valid).toBe(
      false,
    );

    const dir = makeTempDir();
    const loadCfg = (modelStore as Record<string, unknown>).loadOrchestratorRolesConfig as (
      d: string,
      opts?: { onWarn?: (msg: string) => void },
    ) => Record<string, unknown>;
    const saveCfg = (modelStore as Record<string, unknown>).saveOrchestratorRolesConfig as (
      d: string,
      input: unknown,
    ) => Record<string, unknown>;
    const resetCfg = (modelStore as Record<string, unknown>).resetOrchestratorRolesConfig as (
      d: string,
    ) => Record<string, unknown>;

    // Missing file returns default without creating file on disk
    expect(loadCfg(dir)).toEqual(defaultCfg);
    const configFile = path.join(dir, 'orchestrator_roles_config.json');
    expect(fs.existsSync(configFile)).toBe(false);

    // Corrupt file warns once per stat fingerprint and fails open to default
    const warnSpy = vi.fn();
    fs.writeFileSync(configFile, '{corrupt', 'utf8');
    expect(loadCfg(dir, { onWarn: warnSpy })).toEqual(defaultCfg);
    expect(loadCfg(dir, { onWarn: warnSpy })).toEqual(defaultCfg);
    expect(warnSpy).toHaveBeenCalledTimes(1);

    // Save writes plaintext 0o600 config atomically and invalidates corrupt cache
    const saved = saveCfg(dir, {
      schemaVersion: 1,
      fallbackSynthesis: 'auto',
      mode: 'replace',
      customPlacement: 'prepend',
      filterByUpstreamCatalog: false,
      roleIdMode: 'group',
      pinned: { orchestrators: ['pinned-orch'] },
    });
    expect(saved.mode).toBe('replace');
    expect(JSON.parse(fs.readFileSync(configFile, 'utf8'))).toMatchObject({ mode: 'replace', roleIdMode: 'group' });

    // Reset removes config file and returns defaults
    expect(resetCfg(dir)).toEqual(defaultCfg);
    expect(fs.existsSync(configFile)).toBe(false);

    // RPC actions via createModelActions
    const manager = createModelManager(dir, codec, async () => {});
    manager.saveModel({
      name: 'models/fam-low',
      displayName: 'Fam Low',
      provider: 'openai',
      apiUrl: 'https://provider.example/v1',
      apiKey: 'secret-key',
      externalModelName: 'fam-low',
      nativeRoles: ['orchestrator'],
    });
    manager.saveModel({
      name: 'models/fam-high',
      displayName: 'Fam High',
      provider: 'openai',
      apiUrl: 'https://provider.example/v1',
      apiKey: 'secret-key',
      externalModelName: 'fam-high',
      nativeRoles: ['orchestrator'],
    });
    const actions = createModelActions(manager);
    const initialRpc = actions['storage:get-orchestrator-roles-config']() as {
      config: Record<string, unknown>;
      defaults: Record<string, unknown>;
      effectiveRoles: { orchestrators: string[]; executors: string[] };
    };
    expect(initialRpc.config).toEqual(defaultCfg);
    expect(initialRpc.defaults).toEqual(defaultCfg);
    expect(initialRpc.effectiveRoles.orchestrators).toEqual(
      expect.arrayContaining(['gemini-4-neon', 'custom-fam-low', 'custom-fam-high']),
    );

    const savedRpc = (await actions['storage:save-orchestrator-roles-config']({
      schemaVersion: 1,
      mode: 'replace',
      roleIdMode: 'group',
      pinned: { executors: ['pinned-exec'] },
    })) as {
      success: boolean;
      config: Record<string, unknown>;
      effectiveRoles: { orchestrators: string[]; executors: string[] };
    };
    expect(savedRpc.success).toBe(true);
    expect(savedRpc.effectiveRoles).toEqual({
      orchestrators: ['custom-fam'],
      executors: ['pinned-exec'],
    });

    const resetRpc = (await actions['storage:reset-orchestrator-roles-config']()) as {
      success: boolean;
      config: Record<string, unknown>;
    };
    expect(resetRpc.success).toBe(true);
    expect(resetRpc.config).toEqual(defaultCfg);

    // Active native policy (pinned/replace without custom model opt-in) works via proxy without breaking no-op when inactive
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            flags: [
              {
                name: 'orchestrator-model-roles',
                stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: ['gemini-4-hydrogen'] }),
              },
            ],
          }),
        );
      });
    });
    const proxy = await proxyFixture(upstream, [makeModel('models/plain', 'plain-model')]);
    saveCfg(proxy.directory, {
      schemaVersion: 1,
      mode: 'replace',
      pinned: { orchestrators: ['pinned-only-orch'] },
    });
    const expRes = await post(`${proxy.url}/v1internal:listExperiments`);
    expect(expRes.status).toBe(200);
    const expParsed = JSON.parse(expRes.body.toString('utf8')) as { flags: { stringValue: string }[] };
    expect(JSON.parse(expParsed.flags[0].stringValue)).toEqual({
      orchestrators: ['pinned-only-orch'],
      executors: [],
    });
    expect(fs.readdirSync(proxy.directory).filter((name) => name.startsWith('custom_model_identities'))).toEqual([]);

    const health = (await (await fetch(`${proxy.url}/health`)).json()) as {
      orchestratorRoles?: { configSource: string; mode: string };
    };
    expect(health.orchestratorRoles).toMatchObject({ configSource: 'file', mode: 'replace' });
  });

  it('validates opt-in swarmDefaultWorkerModel and includeCustomInSwarmSuggestedModels (default OFF) and rejects invalid/prototype keys', () => {
    const emptyCleared = schemaValidator.validateOrchestratorRolesConfig({
      schemaVersion: 1,
      swarmDefaultWorkerModel: '   ',
      includeCustomInSwarmSuggestedModels: false,
    });
    expect(emptyCleared.valid).toBe(true);
    expect(emptyCleared.value).not.toHaveProperty('swarmDefaultWorkerModel');
    expect(emptyCleared.value).not.toHaveProperty('includeCustomInSwarmSuggestedModels');

    const optedIn = schemaValidator.validateOrchestratorRolesConfig({
      schemaVersion: 1,
      swarmDefaultWorkerModel: 'models/codex-sol',
      includeCustomInSwarmSuggestedModels: true,
    });
    expect(optedIn.valid).toBe(true);
    expect(optedIn.value?.swarmDefaultWorkerModel).toBe('models/codex-sol');
    expect(optedIn.value?.includeCustomInSwarmSuggestedModels).toBe(true);

    for (const bad of [
      { swarmDefaultWorkerModel: 123 },
      { swarmDefaultWorkerModel: 'models/bad\nline' },
      { swarmDefaultWorkerModel: 'a'.repeat(129) },
      { swarmDefaultWorkerModel: '__proto__' },
      { includeCustomInSwarmSuggestedModels: 'true' },
      JSON.parse('{"__proto__":{"polluted":true}}'),
    ]) {
      expect(schemaValidator.validateOrchestratorRolesConfig(bad).valid).toBe(false);
    }
  });

  it('appends deduplicated enabled custom catalogIds to native-swarm-suggested-models ONLY when includeCustomInSwarmSuggestedModels is true (C4)', async () => {
    const swarmFlag = JSON.stringify({
      models: [
        { name: 'gemini-4-neon', notes: 'Native default' },
        { name: 'custom-alpha', notes: 'Already suggested' },
      ],
      quotaBuckets: { default: 'standard' },
    });
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url?.includes('fetchConfig')) {
          res.end(
            JSON.stringify({
              experimentFlags: {
                'native-swarm-suggested-models': { stringValue: swarmFlag },
              },
            }),
          );
          return;
        }
        res.end(
          JSON.stringify({
            flags: [{ name: 'native-swarm-suggested-models', stringValue: swarmFlag }],
          }),
        );
      });
    });

    const proxy = await proxyFixture(upstream, [
      makeModel('models/alpha', 'alpha'),
      makeModel('models/beta', 'beta'),
      makeModel('models/disabled', 'disabled-one', { enabled: false }),
    ]);

    // Default OFF leaves native-swarm-suggested-models completely untouched
    const offRes = await post(`${proxy.url}/v1internal:listExperiments`);
    expect(offRes.status).toBe(200);
    const offParsed = JSON.parse(offRes.body.toString('utf8')) as { flags: { stringValue: string }[] };
    expect(offParsed.flags[0].stringValue).toBe(swarmFlag);

    // Opt-in ON appends custom-beta (deduplicating custom-alpha, excluding disabled) in both listExperiments and AICode fetchConfig
    fs.writeFileSync(
      path.join(proxy.directory, 'orchestrator_roles_config.json'),
      JSON.stringify({ schemaVersion: 1, includeCustomInSwarmSuggestedModels: true }),
      'utf8',
    );
    const onExp = await post(`${proxy.url}/v1internal:listExperiments`);
    expect(onExp.status).toBe(200);
    const onExpFlag = JSON.parse(
      (JSON.parse(onExp.body.toString('utf8')) as { flags: { name: string; stringValue: string }[] }).flags.find(
        (f) => f.name === 'native-swarm-suggested-models',
      )!.stringValue,
    ) as { models: { name: string; notes?: string }[]; quotaBuckets: Record<string, string> };
    expect(onExpFlag.models).toEqual([
      { name: 'gemini-4-neon', notes: 'Native default' },
      { name: 'custom-alpha', notes: 'Already suggested' },
      { name: 'custom-beta' },
    ]);
    expect(onExpFlag.quotaBuckets).toEqual({ default: 'standard' });

    const onAiCode = await post(`${proxy.url}/v1beta/config:fetchConfig`);
    expect(onAiCode.status).toBe(200);
    const onAiCodeFlag = JSON.parse(
      (
        JSON.parse(onAiCode.body.toString('utf8')) as {
          experimentFlags: { 'native-swarm-suggested-models': { stringValue: string } };
        }
      ).experimentFlags['native-swarm-suggested-models'].stringValue,
    ) as { models: { name: string; notes?: string }[] };
    expect(onAiCodeFlag.models.map((m) => m.name)).toEqual(['gemini-4-neon', 'custom-alpha', 'custom-beta']);
  });

  it('scrubs secrets before invoking custom options.onWarn in loadOrchestratorRolesConfigState', () => {
    const dir = makeTempDir();
    fs.writeFileSync(
      path.join(dir, 'orchestrator_roles_config.json'),
      JSON.stringify({ 'AIzaSyOnWarnSecretKey1234567890 Bearer warn_secret_tok_999': true }),
      'utf8',
    );
    const warnSpy = vi.fn<(message: string) => void>();
    const state = modelStore.loadOrchestratorRolesConfigState(dir, { onWarn: warnSpy });
    expect(state.source).toBe('corrupt-fallback');
    expect(warnSpy).toHaveBeenCalledTimes(1);
    const warned = warnSpy.mock.calls[0]?.[0] ?? '';
    expect(warned).toContain('[REDACTED]');
    expect(warned).not.toContain('AIzaSyOnWarnSecretKey1234567890');
    expect(warned).not.toContain('warn_secret_tok_999');
  });

  it('validates swarmSuggestedModels before normalization, enforces 12-key allowlist + prototype hardening, and isolates cloned arrays', () => {
    const validateCfg = schemaValidator.validateOrchestratorRolesConfig;

    // Unknown flag gate must remain rejected (12 keys total)
    expect(validateCfg({ schemaVersion: 1, enableSubagentDropdownModels: true }).valid).toBe(false);

    // Validate-before-normalize: invalid swarmSuggestedModels MUST fail even when includeCustomInSwarmSuggestedModels is false
    for (const bad of [
      { includeCustomInSwarmSuggestedModels: false, swarmSuggestedModels: ['__proto__'] },
      { includeCustomInSwarmSuggestedModels: false, swarmSuggestedModels: ['constructor'] },
      { includeCustomInSwarmSuggestedModels: false, swarmSuggestedModels: ['prototype'] },
      { includeCustomInSwarmSuggestedModels: false, swarmSuggestedModels: null },
      { includeCustomInSwarmSuggestedModels: false, swarmSuggestedModels: ['models/a', 'models/a'] },
      { swarmSuggestedModels: ['models/a\n'] },
      { swarmSuggestedModels: ['\tmodels/a'] },
      { swarmSuggestedModels: ['   '] },
      { swarmSuggestedModels: ['models/a', ' models/a '] },
      { swarmSuggestedModels: ['a'.repeat(129)] },
      { swarmSuggestedModels: Array.from({ length: 65 }, (_, i) => `models/m-${i}`) },
      { pinned: { orchestrators: ['__proto__'] } },
      { exclude: { executors: ['constructor'] } },
      { nativeSeeds: { orchestrators: ['prototype'] } },
      JSON.parse('{"nativeSeeds":{"__proto__":[]}}'),
    ]) {
      expect(validateCfg(bad).valid).toBe(false);
    }

    // Non-plain role list pair (custom prototype) must fail closed rather than silently stripping
    const protoInheritedPair = Object.create({ orchestrators: ['inherited-role'] });
    const withInheritedPair = validateCfg({ schemaVersion: 1, pinned: protoInheritedPair });
    expect(withInheritedPair.valid).toBe(false);

    // nativeSeeds preserves explicit empty arrays (keepEmpty = true)
    const emptySeed = validateCfg({ schemaVersion: 1, nativeSeeds: { orchestrators: [] } });
    expect(emptySeed.valid).toBe(true);
    expect(emptySeed.value?.nativeSeeds).toEqual({ orchestrators: [] });

    // Exact 64 items allowed
    const max64 = Array.from({ length: 64 }, (_, i) => `models/m-${i}`);
    const maxRes = validateCfg({ schemaVersion: 1, swarmSuggestedModels: max64 });
    expect(maxRes.valid).toBe(true);
    expect(maxRes.value?.includeCustomInSwarmSuggestedModels).toBe(true);
    expect(maxRes.value?.swarmSuggestedModels).toHaveLength(64);

    // 4-row truth table for Swarm mode normalization
    const falseWithSelected = validateCfg({
      schemaVersion: 1,
      includeCustomInSwarmSuggestedModels: false,
      swarmSuggestedModels: ['models/a'],
    });
    expect(falseWithSelected.valid).toBe(true);
    expect(falseWithSelected.value).not.toHaveProperty('includeCustomInSwarmSuggestedModels');
    expect(falseWithSelected.value).not.toHaveProperty('swarmSuggestedModels');

    const trueWithEmpty = validateCfg({
      schemaVersion: 1,
      includeCustomInSwarmSuggestedModels: true,
      swarmSuggestedModels: [],
    });
    expect(trueWithEmpty.valid).toBe(true);
    expect(trueWithEmpty.value).not.toHaveProperty('includeCustomInSwarmSuggestedModels');
    expect(trueWithEmpty.value).not.toHaveProperty('swarmSuggestedModels');

    const undefinedWithEmpty = validateCfg({ schemaVersion: 1, swarmSuggestedModels: [] });
    expect(undefinedWithEmpty.valid).toBe(true);
    expect(undefinedWithEmpty.value).not.toHaveProperty('includeCustomInSwarmSuggestedModels');
    expect(undefinedWithEmpty.value).not.toHaveProperty('swarmSuggestedModels');

    const trimmedSelected = validateCfg({
      schemaVersion: 1,
      swarmSuggestedModels: [' models/b ', 'models/a'],
    });
    expect(trimmedSelected.valid).toBe(true);
    expect(trimmedSelected.value?.includeCustomInSwarmSuggestedModels).toBe(true);
    expect(trimmedSelected.value?.swarmSuggestedModels).toEqual(['models/b', 'models/a']);

    const legacyAll = validateCfg({ schemaVersion: 1, includeCustomInSwarmSuggestedModels: true });
    expect(legacyAll.valid).toBe(true);
    expect(legacyAll.value?.includeCustomInSwarmSuggestedModels).toBe(true);
    expect(legacyAll.value).not.toHaveProperty('swarmSuggestedModels');

    // Store cache isolation: mutating saved or loaded swarmSuggestedModels does not affect cache or subsequent reads
    const dir = makeTempDir();
    const saved = modelStore.saveOrchestratorRolesConfig(dir, {
      schemaVersion: 1,
      swarmSuggestedModels: ['models/alpha', 'models/beta'],
    }) as Record<string, unknown>;
    expect(saved.includeCustomInSwarmSuggestedModels).toBe(true);
    expect(saved.swarmSuggestedModels).toEqual(['models/alpha', 'models/beta']);
    (saved.swarmSuggestedModels as string[]).push('models/mutated-after-save');

    const load1 = modelStore.loadOrchestratorRolesConfig(dir) as Record<string, unknown>;
    expect(load1.swarmSuggestedModels).toEqual(['models/alpha', 'models/beta']);
    (load1.swarmSuggestedModels as string[]).push('models/mutated-after-load1');

    const load2 = modelStore.loadOrchestratorRolesConfig(dir) as Record<string, unknown>;
    expect(load2.swarmSuggestedModels).toEqual(['models/alpha', 'models/beta']);
    expect(load2.swarmSuggestedModels).not.toBe(load1.swarmSuggestedModels);
  });

  it('rejects non-plain objects, symbol properties, sparse arrays and index/object getters without invoking getters', () => {
    const validateCfg = schemaValidator.validateOrchestratorRolesConfig;
    const trapGetter = vi.fn(() => {
      throw new Error('getter invoked');
    });

    const withSwarmGetter = Object.defineProperty({ schemaVersion: 1 }, 'swarmSuggestedModels', {
      enumerable: true,
      get: trapGetter,
    });
    const withModeGetter = Object.defineProperty({ schemaVersion: 1 }, 'mode', {
      enumerable: true,
      get: trapGetter,
    });
    const pinnedWithGetter = Object.defineProperty({}, 'orchestrators', {
      enumerable: true,
      get: trapGetter,
    });
    const arrayWithIndexGetter: string[] = [];
    Object.defineProperty(arrayWithIndexGetter, 0, { enumerable: true, get: trapGetter });

    const rootNonPlain = Object.create({ mode: 'replace' });
    const rootNonPlainWithOwn = Object.assign(Object.create({ mode: 'replace' }), { schemaVersion: 1 });
    const rootWithSymbol = { schemaVersion: 1, [Symbol('root')]: 1 };
    const pinnedWithSymbol = { schemaVersion: 1, pinned: { [Symbol('pair')]: 1 } };
    const arrayWithSymbol = Object.assign(['models/alpha'], { [Symbol('arr')]: 1 });
    const sparseArray = ['models/alpha'];
    sparseArray.length = 2;

    for (const bad of [
      withSwarmGetter,
      withModeGetter,
      { schemaVersion: 1, pinned: pinnedWithGetter },
      { schemaVersion: 1, swarmSuggestedModels: arrayWithIndexGetter },
      rootNonPlain,
      rootNonPlainWithOwn,
      { schemaVersion: 1, pinned: Object.create({ orchestrators: ['inherited-role'] }) },
      rootWithSymbol,
      pinnedWithSymbol,
      { schemaVersion: 1, swarmSuggestedModels: arrayWithSymbol },
      { schemaVersion: 1, swarmSuggestedModels: sparseArray },
    ]) {
      expect(validateCfg(bad).valid).toBe(false);
    }
    expect(trapGetter).not.toHaveBeenCalled();

    const nullProtoCfg = Object.assign(Object.create(null), {
      schemaVersion: 1,
      mode: 'replace',
      pinned: Object.assign(Object.create(null), { orchestrators: ['models/alpha'] }),
    });
    const nullProtoResult = validateCfg(nullProtoCfg);
    expect(nullProtoResult.valid).toBe(true);
    expect(nullProtoResult.value?.mode).toBe('replace');
    expect(nullProtoResult.value?.pinned).toEqual({ orchestrators: ['models/alpha'] });
  });

  it('shares one identity allocation between role and selected suggestions on both proxy routes', async () => {
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ flags: [] }));
      });
    });
    const allocate = vi.spyOn(modelIdentity, 'allocateModelIdentities');
    try {
      const proxy = await proxyFixture(upstream, [makeModel('models/alpha', 'alpha', { nativeRoles: ['executor'] })]);
      fs.writeFileSync(
        path.join(proxy.directory, 'orchestrator_roles_config.json'),
        JSON.stringify({ schemaVersion: 1, swarmSuggestedModels: ['models/alpha'] }),
      );
      for (const route of ['/v1internal:listExperiments', '/v1beta/config:fetchConfig']) {
        allocate.mockClear();
        await post(`${proxy.url}${route}`);
        expect(allocate).toHaveBeenCalledTimes(1);
      }
    } finally {
      allocate.mockRestore();
    }
  });

  it('injects only selected, enabled and unique saved models into an existing native-swarm-suggested-models flag', async () => {
    const swarmFlag = JSON.stringify({ models: [{ name: 'gemini-4-neon', notes: 'Native default' }] });
    const readNames = (body: Buffer, flagName = 'native-swarm-suggested-models') => {
      const parsed = JSON.parse(body.toString('utf8')) as { flags: { name: string; stringValue: string }[] };
      const flag = parsed.flags.find((f) => f.name === flagName)!;
      return (JSON.parse(flag.stringValue) as { models: { name: string }[] }).models.map((m) => m.name);
    };
    let upstreamBody = JSON.stringify({ flags: [{ name: 'native-swarm-suggested-models', stringValue: swarmFlag }] });
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(upstreamBody);
      });
    });

    // Fixture A: selected models with one valid entry, one disabled, one missing and one duplicated name.
    const proxyA = await proxyFixture(upstream, [
      makeModel('models/alpha', 'alpha'),
      makeModel('models/beta', 'beta'),
      makeModel('models/disabled', 'disabled-one', { enabled: false }),
      makeModel('models/dup', 'dup-one'),
      makeModel('models/dup', 'dup-two'),
    ]);
    fs.writeFileSync(
      path.join(proxyA.directory, 'orchestrator_roles_config.json'),
      JSON.stringify({
        schemaVersion: 1,
        swarmSuggestedModels: ['models/alpha', 'models/missing', 'models/disabled', 'models/dup'],
      }),
      'utf8',
    );
    const selectedRes = await post(`${proxyA.url}/v1internal:listExperiments`);
    expect(selectedRes.status).toBe(200);
    expect(readNames(selectedRes.body)).toEqual(['gemini-4-neon', 'custom-alpha']);

    // Fixture B: zero identity allocation for default-worker-only, disabled/missing-only selections and absent upstream flag.
    const proxyB = await proxyFixture(upstream, [
      makeModel('models/alpha', 'alpha'),
      makeModel('models/disabled', 'disabled-one', { enabled: false }),
    ]);
    const noIdentities = () =>
      fs.readdirSync(proxyB.directory).filter((name) => name.startsWith('custom_model_identities'));
    const rolesFileB = path.join(proxyB.directory, 'orchestrator_roles_config.json');

    fs.writeFileSync(rolesFileB, JSON.stringify({ schemaVersion: 1, swarmDefaultWorkerModel: 'models/alpha' }), 'utf8');
    const defaultOnly = await post(`${proxyB.url}/v1internal:listExperiments`);
    expect(defaultOnly.body.toString('utf8')).toBe(upstreamBody);
    expect(noIdentities()).toEqual([]);

    fs.writeFileSync(
      rolesFileB,
      JSON.stringify({ schemaVersion: 1, swarmSuggestedModels: ['models/disabled', 'models/missing'] }),
      'utf8',
    );
    const inactiveSelection = await post(`${proxyB.url}/v1internal:listExperiments`);
    expect(inactiveSelection.body.toString('utf8')).toBe(upstreamBody);
    expect(noIdentities()).toEqual([]);

    upstreamBody = JSON.stringify({ flags: [{ name: 'other', boolValue: true }] });
    fs.writeFileSync(rolesFileB, JSON.stringify({ schemaVersion: 1, swarmSuggestedModels: ['models/alpha'] }), 'utf8');
    const absentFlag = await post(`${proxyB.url}/v1internal:listExperiments`);
    expect(absentFlag.body.toString('utf8')).toBe(upstreamBody);
  });

  it('resolveEffectiveSwarmConfig evaluates modes lazily, handles duplicate/disabled/missing entries, and resolves defaultWorkerStatus', () => {
    const models: readonly SwarmModelCandidate[] = [
      { name: 'models/alpha', enabled: true, externalModelName: 'alpha' },
      { name: 'models/beta', enabled: true, externalModelName: 'beta' },
      { name: 'models/shared-cat', enabled: true, externalModelName: 'shared' },
      { name: 'models/dup', enabled: true, externalModelName: 'dup-1' },
      { name: 'models/dup', enabled: true, externalModelName: 'dup-2' },
      { name: 'models/disabled', enabled: false, externalModelName: 'disabled' },
      { name: 'models/no-placeholder', enabled: true, externalModelName: 'no-ph' },
      { name: 'models/no-catalog', enabled: true, externalModelName: 'no-cat' },
    ];
    const identityMap: Record<string, { catalogId?: string; placeholderId?: string } | undefined> = {
      'models/alpha': { catalogId: 'custom-alpha', placeholderId: 'MODEL_PLACEHOLDER_M1' },
      'models/beta': { catalogId: 'custom-beta', placeholderId: 'MODEL_PLACEHOLDER_M2' },
      'models/shared-cat': { catalogId: 'custom-alpha', placeholderId: 'MODEL_PLACEHOLDER_M3' },
      'models/dup': { catalogId: 'custom-dup', placeholderId: 'MODEL_PLACEHOLDER_M4' },
      'models/disabled': { catalogId: 'custom-disabled', placeholderId: 'MODEL_PLACEHOLDER_M5' },
      'models/no-placeholder': { catalogId: 'custom-no-ph' },
      'models/no-catalog': { catalogId: '   ', placeholderId: 'MODEL_PLACEHOLDER_M6' },
    };

    // 1. Lazy zero-allocation guarantees
    const spyOff = vi.fn((m: SwarmModelCandidate) => identityMap[m.name]);
    const offSummary: EffectiveSwarmSummary = resolveEffectiveSwarmConfig(
      models,
      { includeCustomInSwarmSuggestedModels: false, swarmSuggestedModels: ['models/alpha'] },
      spyOff,
    );
    expect(spyOff).not.toHaveBeenCalled();
    expect(offSummary).toEqual({
      mode: 'off',
      defaultWorkerStatus: 'inherit',
      suggestedModels: [],
      suggestedCatalogIds: [],
      unavailableModels: [],
    });

    const spyEmptyArr = vi.fn((m: SwarmModelCandidate) => identityMap[m.name]);
    expect(
      resolveEffectiveSwarmConfig(
        models,
        { includeCustomInSwarmSuggestedModels: true, swarmSuggestedModels: [] },
        spyEmptyArr,
      ).mode,
    ).toBe('off');
    expect(spyEmptyArr).not.toHaveBeenCalled();

    const spySelectedNoActive = vi.fn((m: SwarmModelCandidate) => identityMap[m.name]);
    const noActiveSelected = resolveEffectiveSwarmConfig(
      models,
      {
        swarmDefaultWorkerModel: 'models/disabled',
        includeCustomInSwarmSuggestedModels: true,
        swarmSuggestedModels: ['models/disabled', 'models/missing', 'models/dup'],
      },
      spySelectedNoActive,
    );
    expect(spySelectedNoActive).not.toHaveBeenCalled();
    expect(noActiveSelected).toEqual({
      mode: 'selected',
      defaultWorkerModel: 'models/disabled',
      defaultWorkerStatus: 'disabled',
      suggestedModels: [],
      suggestedCatalogIds: [],
      unavailableModels: ['models/disabled', 'models/missing', 'models/dup'],
    });

    const spyAllDisabled = vi.fn((m: SwarmModelCandidate) => identityMap[m.name]);
    const allDisabledSummary = resolveEffectiveSwarmConfig(
      [{ name: 'models/dis', enabled: false }],
      { includeCustomInSwarmSuggestedModels: true },
      spyAllDisabled,
    );
    expect(spyAllDisabled).not.toHaveBeenCalled();
    expect(allDisabledSummary).toEqual({
      mode: 'all',
      defaultWorkerStatus: 'inherit',
      suggestedModels: [],
      suggestedCatalogIds: [],
      unavailableModels: [],
    });

    // 2. Selected mode preserves order, dedupes saved names & catalogIds, flags unavailable/ambiguous/disabled/missing
    const selectedSummary = resolveEffectiveSwarmConfig(
      models,
      {
        swarmDefaultWorkerModel: '  models/beta  ',
        includeCustomInSwarmSuggestedModels: true,
        swarmSuggestedModels: [
          'models/beta',
          'models/no-placeholder',
          'models/alpha',
          'models/beta',
          'models/shared-cat',
          'models/no-catalog',
          'models/dup',
          'models/disabled',
          'models/missing',
        ],
      },
      (m) => identityMap[m.name],
    );
    expect(selectedSummary).toEqual({
      mode: 'selected',
      defaultWorkerModel: 'models/beta',
      defaultWorkerResolvedName: 'models/beta',
      defaultWorkerStatus: 'active',
      suggestedModels: ['models/beta', 'models/alpha', 'models/shared-cat'],
      suggestedCatalogIds: ['custom-beta', 'custom-alpha'],
      unavailableModels: [
        'models/no-placeholder',
        'models/no-catalog',
        'models/dup',
        'models/disabled',
        'models/missing',
      ],
    });

    // 3. All mode dedupes duplicate model.name and catalogIds, skips disabled & empty names
    const allSummary = resolveEffectiveSwarmConfig(
      [...models, { name: '', enabled: true }],
      { includeCustomInSwarmSuggestedModels: true },
      (m) => identityMap[m.name],
    );
    expect(allSummary).toEqual({
      mode: 'all',
      defaultWorkerStatus: 'inherit',
      suggestedModels: ['models/alpha', 'models/beta', 'models/shared-cat', 'models/dup'],
      suggestedCatalogIds: ['custom-alpha', 'custom-beta', 'custom-dup'],
      unavailableModels: ['models/no-placeholder', 'models/no-catalog'],
    });

    // 4. Default worker statuses: unavailable, missing (unmatched + ambiguous), and custom selector callback
    expect(
      resolveEffectiveSwarmConfig(
        models,
        { swarmDefaultWorkerModel: 'models/no-placeholder' },
        (m) => identityMap[m.name],
      ),
    ).toMatchObject({
      defaultWorkerModel: 'models/no-placeholder',
      defaultWorkerResolvedName: 'models/no-placeholder',
      defaultWorkerStatus: 'unavailable',
    });

    expect(
      resolveEffectiveSwarmConfig(models, { swarmDefaultWorkerModel: 'models/dup' }, (m) => identityMap[m.name]),
    ).toMatchObject({
      defaultWorkerModel: 'models/dup',
      defaultWorkerStatus: 'missing',
    });
    expect(
      resolveEffectiveSwarmConfig(models, { swarmDefaultWorkerModel: 'models/not-here' }, (m) => identityMap[m.name])
        .defaultWorkerStatus,
    ).toBe('missing');

    // Injected resolveDefaultSelector resolves aliases without creating circular dependency
    const withSelector = resolveEffectiveSwarmConfig(
      models,
      { swarmDefaultWorkerModel: 'alias-beta' },
      (m) => identityMap[m.name],
      (list, selector) =>
        selector === 'alias-beta'
          ? { status: 'active', model: list.find((m) => m.name === 'models/beta') }
          : { status: 'missing' },
    );
    expect(withSelector).toMatchObject({
      defaultWorkerModel: 'alias-beta',
      defaultWorkerResolvedName: 'models/beta',
      defaultWorkerStatus: 'active',
    });
  });
});

describe('optimistic roles revisions and guarded native role writes', () => {
  const QUIET = { onWarn: () => undefined };
  const CHANGED = 'Roles & Swarm configuration changed. Reload and try again.';
  const CORRUPT =
    'Roles & Swarm configuration file is invalid and using fallback defaults. Reset configuration before saving.';
  const MODEL_CHANGED = 'Saved model or its native roles changed. Reload and try again.';
  const revisionOf = (dir: string) => {
    const state = modelStore.loadOrchestratorRolesConfigState(dir, QUIET);
    return modelStore.computeOrchestratorRolesRevision(state.source, state.config);
  };

  it('computes a stable canonical SHA-256 revision that depends on source and array order only', () => {
    const base = {
      schemaVersion: 1 as const,
      fallbackSynthesis: 'auto' as const,
      mode: 'merge' as const,
      customPlacement: 'append' as const,
      filterByUpstreamCatalog: true,
      roleIdMode: 'exact' as const,
      pinned: { orchestrators: ['a', 'b'] },
    };
    const reordered = {
      pinned: { orchestrators: ['a', 'b'] },
      roleIdMode: 'exact' as const,
      filterByUpstreamCatalog: true,
      customPlacement: 'append' as const,
      mode: 'merge' as const,
      fallbackSynthesis: 'auto' as const,
      schemaVersion: 1 as const,
    };
    const revision = modelStore.computeOrchestratorRolesRevision('file', base);
    expect(revision).toMatch(/^[0-9a-f]{64}$/);
    expect(modelStore.computeOrchestratorRolesRevision('file', reordered)).toBe(revision);
    expect(modelStore.computeOrchestratorRolesRevision('default', base)).not.toBe(revision);
    expect(
      modelStore.computeOrchestratorRolesRevision('file', { ...base, pinned: { orchestrators: ['b', 'a'] } }),
    ).not.toBe(revision);
  });

  it('rejects malformed, stale and corrupt-fallback checked saves without writing and keeps legacy saves working', async () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'orchestrator_roles_config.json');
    const first = revisionOf(dir);

    await modelStore.saveOrchestratorRolesConfigAsync(
      dir,
      { schemaVersion: 1, fallbackSynthesis: 'never' },
      { expectedRevision: first },
    );
    const afterFirst = fs.readFileSync(file, 'utf8');
    expect(JSON.parse(afterFirst)).toMatchObject({ fallbackSynthesis: 'never' });

    await expect(
      modelStore.saveOrchestratorRolesConfigAsync(
        dir,
        { schemaVersion: 1, mode: 'replace' },
        { expectedRevision: first },
      ),
    ).rejects.toMatchObject({ status: 409, message: CHANGED });
    expect(fs.readFileSync(file, 'utf8')).toBe(afterFirst);

    for (const bad of ['', 'abc', 'g'.repeat(64), null, 5]) {
      await expect(
        modelStore.saveOrchestratorRolesConfigAsync(dir, { schemaVersion: 1 }, { expectedRevision: bad as never }),
      ).rejects.toMatchObject({ status: 400 });
    }
    expect(fs.readFileSync(file, 'utf8')).toBe(afterFirst);

    // Legacy 2-argument save remains unchecked.
    await modelStore.saveOrchestratorRolesConfigAsync(dir, { schemaVersion: 1, customPlacement: 'prepend' });
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ customPlacement: 'prepend' });

    // Corrupt files block checked saves but remain recoverable by a matching confirmed reset.
    fs.writeFileSync(file, '{corrupt', 'utf8');
    const corruptRevision = revisionOf(dir);
    await expect(
      modelStore.saveOrchestratorRolesConfigAsync(dir, { schemaVersion: 1 }, { expectedRevision: corruptRevision }),
    ).rejects.toMatchObject({ status: 409, message: CORRUPT });
    expect(fs.readFileSync(file, 'utf8')).toBe('{corrupt');
  });

  it('applies checked resets only when the revision matches, including a matching corrupt-fallback', async () => {
    const dir = makeTempDir();
    const file = path.join(dir, 'orchestrator_roles_config.json');
    await modelStore.saveOrchestratorRolesConfigAsync(dir, { schemaVersion: 1, fallbackSynthesis: 'never' });
    const stale = revisionOf(dir);
    await modelStore.saveOrchestratorRolesConfigAsync(dir, { schemaVersion: 1, customPlacement: 'prepend' });

    await expect(modelStore.resetOrchestratorRolesConfigAsync(dir, { expectedRevision: stale })).rejects.toMatchObject({
      status: 409,
      message: CHANGED,
    });
    await expect(
      modelStore.resetOrchestratorRolesConfigAsync(dir, { expectedRevision: 'nope' as never }),
    ).rejects.toMatchObject({ status: 400 });
    expect(fs.existsSync(file)).toBe(true);

    fs.writeFileSync(file, '{corrupt', 'utf8');
    const corruptRevision = revisionOf(dir);
    await expect(modelStore.resetOrchestratorRolesConfigAsync(dir, { expectedRevision: stale })).rejects.toMatchObject({
      status: 409,
    });
    expect(fs.readFileSync(file, 'utf8')).toBe('{corrupt');
    const reset = await modelStore.resetOrchestratorRolesConfigAsync(dir, { expectedRevision: corruptRevision });
    expect(reset).toEqual(schemaValidator.DEFAULT_ORCHESTRATOR_ROLES_CONFIG);
    expect(fs.existsSync(file)).toBe(false);

    // Legacy 1-argument reset remains unchecked.
    await modelStore.saveOrchestratorRolesConfigAsync(dir, { schemaVersion: 1, mode: 'replace' });
    await modelStore.resetOrchestratorRolesConfigAsync(dir);
    expect(fs.existsSync(file)).toBe(false);
  });

  it('snapshots guarded role arrays before entering the asynchronous write queue', async () => {
    const dir = makeTempDir();
    const store = new ModelStore(path.join(dir, 'custom_models.json'), codec);
    store.save({
      name: 'models/snapshot',
      provider: 'openai',
      apiUrl: 'https://example.test/v1',
      externalModelName: 'snapshot',
      nativeRoles: ['orchestrator'],
    });
    const next: ('orchestrator' | 'executor')[] = ['executor'];
    const expected: ('orchestrator' | 'executor')[] = ['orchestrator'];
    const pending = store.setModelNativeRolesAsync('models/snapshot', next, expected);
    next[0] = 'orchestrator';
    expected[0] = 'executor';
    await expect(pending).resolves.toMatchObject({ nativeRoles: ['executor'] });
    expect(store.read()[0].nativeRoles).toEqual(['executor']);
  });

  it('guards setModelNativeRolesAsync by exact name and an order-independent expected role set', async () => {
    const dir = makeTempDir();
    const filename = path.join(dir, 'custom_models.json');
    const store = new ModelStore(filename, codec);
    const entry = {
      name: 'models/guarded',
      provider: 'openai',
      apiUrl: 'https://example.test/v1',
      externalModelName: 'guarded-ext',
      apiKey: 'private-key-guarded',
      displayName: 'Guarded',
    };
    store.save({ ...entry, nativeRoles: ['orchestrator', 'executor'] });
    const before = fs.readFileSync(filename, 'utf8');
    const rawBefore = store.read()[0];

    // Mismatch, missing name and alias never write.
    await expect(store.setModelNativeRolesAsync(entry.name, ['executor'], ['orchestrator'])).rejects.toMatchObject({
      status: 409,
      message: MODEL_CHANGED,
    });
    await expect(
      store.setModelNativeRolesAsync('models/missing', ['executor'], ['orchestrator']),
    ).rejects.toMatchObject({
      status: 409,
      message: MODEL_CHANGED,
    });
    await expect(store.setModelNativeRolesAsync('guarded', ['executor'], [])).rejects.toMatchObject({ status: 409 });
    expect(fs.readFileSync(filename, 'utf8')).toBe(before);

    // Malformed names and role arrays are rejected with 400.
    const longName = `models/${'x'.repeat(130)}`;
    for (const badName of [
      '',
      ' models/guarded',
      'models/guarded ',
      'models/gu\narded',
      '__proto__',
      'constructor',
      longName,
    ]) {
      await expect(store.setModelNativeRolesAsync(badName, [], [])).rejects.toMatchObject({ status: 400 });
    }
    for (const [next, expected] of [
      [['planner'], []],
      [['orchestrator', 'orchestrator'], []],
      [[], ['executor', 'executor']],
      [[], null],
      ['orchestrator', []],
    ] as unknown[][]) {
      await expect(store.setModelNativeRolesAsync(entry.name, next as never, expected as never)).rejects.toMatchObject({
        status: 400,
      });
    }
    expect(fs.readFileSync(filename, 'utf8')).toBe(before);

    // Reordered expected set matches and only nativeRoles changes (secrets stay redacted in the response).
    const updated = await store.setModelNativeRolesAsync(entry.name, ['executor'], ['executor', 'orchestrator']);
    expect(updated.nativeRoles).toEqual(['executor']);
    expect(updated.apiKey).not.toBe(rawBefore.apiKey);
    expect(store.read()[0]).toEqual({ ...rawBefore, nativeRoles: ['executor'] });

    // Absent on-disk roles compare as an empty set; clearing removes the field.
    const cleared = await store.setModelNativeRolesAsync(entry.name, [], ['executor']);
    expect(cleared.nativeRoles).toBeUndefined();
    const readded = await store.setModelNativeRolesAsync(entry.name, ['orchestrator'], []);
    expect(readded.nativeRoles).toEqual(['orchestrator']);

    // Legacy 2-argument alias semantics are untouched.
    const legacy = await store.setModelNativeRolesAsync('guarded', ['executor']);
    expect(legacy.nativeRoles).toEqual(['executor']);
  });
});
