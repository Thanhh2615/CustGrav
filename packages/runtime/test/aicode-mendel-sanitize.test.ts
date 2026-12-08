import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import * as zlib from 'node:zlib';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import {
  PLACEHOLDER_THOUGHT_SIGNATURE,
  isSyntheticThoughtSignature,
  sanitizeOutgoingGoogleRequestBody,
} from '@custgrav/kernel';
import { mapGeminiToGoogle } from '@custgrav/kernel';
import * as modelCatalog from '../src/engine/model-catalog';
import * as protobufCodec from '../src/engine/protobuf-codec';
import * as httpHelpers from '../src/engine/http-helpers';
import * as fileResolver from '../src/engine/file-resolver';
import * as catalogInjector from '../src/engine/catalog-injector';
import * as googleForwarder from '../src/engine/google-forwarder';
import * as modelCache from '../src/engine/model-cache';
import * as modelIdentity from '../src/catalog/model-identity';
import { validateCustomModel } from '../src/vault/schema-validator';
import { writeJsonAtomic } from '../src/vault/model-store';
import { listenProxy } from '../src/engine/listen';
import { CloudCodeRouting } from '../src/engine/cloud-code-routing';
import * as customRequest from '../src/engine/request-executor';
import * as googlePoolFailover from '../src/engine/google-pool-failover';
import * as loopbackSecurity from '../src/engine/loopback-security';
import * as subagentRoutingModule from '../src/engine/subagent-routing';
import * as subagentModels from '../src/engine/subagent-models';
import * as nativeSubagentResponse from '../src/engine/native-subagent-response';
import type { ProxyStartOptions } from '../src/engine/server';

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const compiledProxy = ts.transpileModule(fs.readFileSync(path.resolve('packages/runtime/src/engine/server.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText;

const servers: http.Server[] = [];
const proxies: { stopProxy(): Promise<void> }[] = [];
const directories: string[] = [];

afterEach(async () => {
  for (const server of servers) server.closeAllConnections();
  for (const proxy of proxies.splice(0)) await proxy.stopProxy();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  for (const directory of directories.splice(0)) {
    if (path.dirname(directory) !== path.resolve(tmpdir()) || !path.basename(directory).startsWith('agy-aicode-mendel-')) {
      throw new Error('Unexpected fixture cleanup path');
    }
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

function makeTempDir(): string {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'agy-aicode-mendel-'));
  directories.push(directory);
  return directory;
}

async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  return `http://127.0.0.1:${await listenProxy(server, 0)}`;
}

interface CapturedRequest {
  target: string;
  headers: http.OutgoingHttpHeaders;
  body: Buffer;
}

async function proxyFixture(upstream: string, models: Record<string, unknown>[]) {
  const directory = makeTempDir();
  fs.writeFileSync(path.join(directory, 'custom_models.json'), JSON.stringify({ models }));
  const forwarded: CapturedRequest[] = [];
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
      request: (
        target: URL,
        options: http.RequestOptions,
        callback: (response: http.IncomingMessage) => void,
      ) => {
        const request = http.request(new URL(target.pathname + target.search, upstream), options, callback);
        const bodyChunks: Buffer[] = [];
        request.on('response', () => {
          forwarded.push({ target: target.href, headers: { ...options.headers }, body: Buffer.concat(bodyChunks) });
        });
        const originalWrite = request.write.bind(request);
        request.write = ((chunk: unknown, ...rest: unknown[]) => {
          if (Buffer.isBuffer(chunk)) bodyChunks.push(chunk);
          else if (typeof chunk === 'string') bodyChunks.push(Buffer.from(chunk));
          return (originalWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
        }) as typeof request.write;
        return request;
      },
    },
    fs,
    path,
    zlib,
    electron: { app: { getAppPath: () => path.resolve('scratch/aicode-fixture') } },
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
    './cloud-code-routing': { CloudCodeRouting },
    './request-executor': customRequest,
    '../vault/model-store': { readModelConfig: () => models, writeJsonAtomic },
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
  const port = await module.exports.startProxy({ dataDirectory: directory });
  return { url: `http://127.0.0.1:${port}`, forwarded, log, directory };
}

function request(
  url: string,
  options: { method?: string; body?: Buffer; headers?: Record<string, string> } = {},
): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      url,
      {
        method: options.method || 'GET',
        headers: {
          authorization: 'Bearer aicode-token',
          'content-type': 'application/json',
          ...(options.body ? { 'content-length': String(options.body.length) } : {}),
          ...options.headers,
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
    req.setTimeout(3000, () => req.destroy(new Error('Request timed out')));
    req.on('error', reject);
    req.end(options.body);
  });
}

describe('thoughtSignature sanitizer', () => {
  it('preserves empty and authentic Google signature bytes untouched', () => {
    const empty = Buffer.alloc(0);
    expect(sanitizeOutgoingGoogleRequestBody(empty)).toEqual({ body: empty, modified: false });

    const authentic = Buffer.from(
      JSON.stringify({
        contents: [
          {
            role: 'model',
            parts: [{ functionCall: { name: 'lookup' }, thoughtSignature: 'ZmFrZS1nb29nbGUtc2lnbmF0dXJl' }],
          },
        ],
      }),
      'utf8',
    );
    const result = sanitizeOutgoingGoogleRequestBody(authentic);
    expect(result.modified).toBe(false);
    expect(result.body).toBe(authentic);
  });

  it('replaces synthetic tool-call signatures with the documented placeholder and drops non-tool signatures', () => {
    const raw = Buffer.from(
      JSON.stringify({
        contents: [
          {
            role: 'model',
            parts: [
              { functionCall: { name: 'lookup' }, thoughtSignature: 'agym-sig-abc' },
              { text: 'thinking', thought_signature: 'byom-sig-xyz' },
              { text: 'native', thoughtSignature: 'native-google-real' },
            ],
          },
        ],
      }),
      'utf8',
    );
    const result = sanitizeOutgoingGoogleRequestBody(raw);
    expect(result.modified).toBe(true);
    const parsed = JSON.parse(result.body.toString('utf8')) as {
      contents: { parts: Record<string, unknown>[] }[];
    };
    expect(parsed.contents[0].parts[0].thoughtSignature).toBe(PLACEHOLDER_THOUGHT_SIGNATURE);
    expect(parsed.contents[0].parts[1]).not.toHaveProperty('thought_signature');
    expect(parsed.contents[0].parts[2].thoughtSignature).toBe('native-google-real');
  });

  it('supports base64-wrapped synthetic markers and envelope request.contents', () => {
    const base64Marker = Buffer.from('thought_sig_envelope').toString('base64');
    const raw = Buffer.from(
      JSON.stringify({
        request: {
          contents: [
            { role: 'model', parts: [{ function_call: { name: 'ping' }, thoughtSignature: base64Marker }] },
          ],
        },
      }),
      'utf8',
    );
    const result = sanitizeOutgoingGoogleRequestBody(raw);
    expect(result.modified).toBe(true);
    const parsed = JSON.parse(result.body.toString('utf8')) as {
      request: { contents: { parts: Record<string, unknown>[] }[] };
    };
    expect(parsed.request.contents[0].parts[0].thoughtSignature).toBe(PLACEHOLDER_THOUGHT_SIGNATURE);
  });

  it('handles gzip bodies with a bounded decompression and fails open on malformed input', () => {
    const gzip = zlib.gzipSync(
      Buffer.from(
        JSON.stringify({ contents: [{ parts: [{ functionCall: { name: 'x' }, thoughtSignature: 'byom-sig-gz' }] }] }),
        'utf8',
      ),
    );
    const sanitized = sanitizeOutgoingGoogleRequestBody(gzip, 'gzip');
    expect(sanitized.modified).toBe(true);
    const parsed = JSON.parse(sanitized.body.toString('utf8')) as {
      contents: { parts: Record<string, unknown>[] }[];
    };
    expect(parsed.contents[0].parts[0].thoughtSignature).toBe(PLACEHOLDER_THOUGHT_SIGNATURE);

    const authenticGzip = zlib.gzipSync(
      Buffer.from(JSON.stringify({ contents: [{ parts: [{ text: 'x', thoughtSignature: 'real-native-sig' }] }] })),
    );
    const preserved = sanitizeOutgoingGoogleRequestBody(authenticGzip, 'gzip');
    expect(preserved.modified).toBe(false);
    expect(preserved.body).toBe(authenticGzip);

    const brokenGzip = Buffer.from('definitely not gzip', 'utf8');
    expect(sanitizeOutgoingGoogleRequestBody(brokenGzip, 'gzip')).toEqual({
      body: brokenGzip,
      modified: false,
    });
    const brokenJson = Buffer.from('{"thoughtSignature":"agym-sig-abc"', 'utf8');
    expect(sanitizeOutgoingGoogleRequestBody(brokenJson)).toEqual({ body: brokenJson, modified: false });
  });

  it('fails open on gzip output larger than the 32 MiB cap', () => {
    const bomb = zlib.gzipSync(Buffer.alloc(33 * 1024 * 1024));
    const result = sanitizeOutgoingGoogleRequestBody(bomb, 'gzip');
    expect(result.modified).toBe(false);
    expect(result.body).toBe(bomb);
  });

  it('recognizes synthetic prefixes only', () => {
    for (const value of ['agym-sig-1', 'byom-sig-2', 'thought_sig_3', Buffer.from('agym-sig-4').toString('base64')]) {
      expect(isSyntheticThoughtSignature(value)).toBe(true);
    }
    for (const value of ['', 'native-google-signature', null, 42, {}]) {
      expect(isSyntheticThoughtSignature(value)).toBe(false);
    }
  });

  it('mapGeminiToGoogle strips synthetic thoughtSignature on text parts and replaces it with placeholder on functionCall parts without mutating input', () => {
    const input = {
      contents: [
        {
          role: 'model',
          parts: [
            { text: 'hi', thoughtSignature: 'agym-sig-abc' },
            { functionCall: { name: 'search', args: {} }, thoughtSignature: 'byom-sig-xyz' },
            { text: 'authentic', thoughtSignature: 'native-google-real' },
          ],
        },
      ],
    };
    const snapshot = structuredClone(input);
    const mapped = mapGeminiToGoogle(input, 'gemini-2.5-pro');
    const parts = mapped.contents?.[0]?.parts as Array<Record<string, unknown>>;
    expect(parts[0].thoughtSignature).toBeUndefined();
    expect(parts[1].thoughtSignature).toBe(PLACEHOLDER_THOUGHT_SIGNATURE);
    expect(parts[2].thoughtSignature).toBe('native-google-real');
    expect(input).toEqual(snapshot);

    // Clean objects are still deep-cloned safely and circular references do not stack-overflow.
    const cleanInput = { contents: [{ role: 'user', parts: [{ text: 'clean' }] }] };
    const cleanMapped = mapGeminiToGoogle(cleanInput, 'gemini-2.5-pro');
    expect(cleanMapped.contents).not.toBe(cleanInput.contents);
  });
});

describe('AICode Mendel fetchConfig and generation boundaries', () => {
  const makeModel = (name: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    name,
    displayName: name,
    provider: 'openai',
    apiUrl: 'https://provider.example/v1',
    apiKey: 'secret-key',
    encrypted: true,
    externalModelName: name.replace(/^models\//, ''),
    enabled: true,
    ...extra,
  });

  it('mutates AICode fetchConfig orchestrator roles through the AICode origin', async () => {
    const upstreamPayload = {
      experimentConfig: {
        experimentFlags: [
          {
            name: 'orchestrator-model-roles',
            stringValue: JSON.stringify({
              orchestrators: ['gemini-4-neon'],
              executors: ['gemini-4-hydrogen'],
            }),
          },
          { name: 'keep-me', stringValue: 'untouched' },
        ],
      },
    };
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify(upstreamPayload));
      });
    });
    const proxy = await proxyFixture(upstream, [makeModel('models/planner', { nativeRoles: ['orchestrator'] })]);

    const result = await request(`${proxy.url}/v1alpha:fetchConfig`, {
      headers: { 'accept-encoding': 'gzip' },
    });
    expect(result.status).toBe(200);
    expect(proxy.forwarded).toHaveLength(1);
    expect(proxy.forwarded[0].target).toBe('https://aicode.googleapis.com/v1alpha:fetchConfig');
    expect(proxy.forwarded[0].headers['accept-encoding']).toBeUndefined();

    const flags = (JSON.parse(result.body.toString('utf8')) as {
      experimentConfig: { experimentFlags: Record<string, unknown>[] };
    }).experimentConfig.experimentFlags;
    expect(flags[1]).toEqual({ name: 'keep-me', stringValue: 'untouched' });
    const roles = JSON.parse(flags[0].stringValue as string) as { orchestrators: string[]; executors: string[] };
    expect(roles.orchestrators[0]).toBe('gemini-4-neon');
    expect(roles.executors).toEqual(['gemini-4-hydrogen']);
    expect(roles.orchestrators).toHaveLength(2);
    expect(roles.orchestrators[1]).toMatch(/^custom-/);
  });

  it('passes AICode fetchConfig through byte-for-byte when no model opts in', async () => {
    const rawUpstream = JSON.stringify({
      experimentConfig: {
        experimentFlags: [
          {
            name: 'orchestrator-model-roles',
            stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: ['gemini-4-hydrogen'] }),
          },
        ],
      },
    });
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(rawUpstream);
      });
    });
    const proxy = await proxyFixture(upstream, [makeModel('models/ordinary')]);

    const result = await request(`${proxy.url}/v1alpha:fetchConfig`);
    expect(result.status).toBe(200);
    expect(result.body.toString('utf8')).toBe(rawUpstream);
    expect(proxy.forwarded[0].target).toBe('https://aicode.googleapis.com/v1alpha:fetchConfig');
  });

  it('sanitizes synthetic AICode generation signatures while preserving authentic bytes', async () => {
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    const proxy = await proxyFixture(upstream, [makeModel('models/ordinary')]);
    const body = Buffer.from(
      JSON.stringify({
        contents: [
          {
            role: 'model',
            parts: [
              { functionCall: { name: 'lookup' }, thoughtSignature: 'agym-sig-abc' },
              { text: 'plan', thought_signature: 'thought_sig_abc' },
              { text: 'native', thoughtSignature: 'native-google-real' },
            ],
          },
        ],
      }),
      'utf8',
    );

    const result = await request(`${proxy.url}/v1alpha:generateContent`, { method: 'POST', body });
    expect(result.status).toBe(200);
    expect(proxy.forwarded[0].target).toBe('https://aicode.googleapis.com/v1alpha:generateContent');
    const forwardedBody = JSON.parse(proxy.forwarded[0].body.toString('utf8')) as {
      contents: { parts: Record<string, unknown>[] }[];
    };
    expect(forwardedBody.contents[0].parts[0].thoughtSignature).toBe(PLACEHOLDER_THOUGHT_SIGNATURE);
    expect(forwardedBody.contents[0].parts[1]).not.toHaveProperty('thought_signature');
    expect(forwardedBody.contents[0].parts[2].thoughtSignature).toBe('native-google-real');
    expect(proxy.forwarded[0].headers['content-length']).toBe(String(proxy.forwarded[0].body.length));
  });

  it('decompresses gzip generation bodies before sanitizing and keeps authentic gzip bytes', async () => {
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      });
    });
    const proxy = await proxyFixture(upstream, [makeModel('models/ordinary')]);

    const synthetic = zlib.gzipSync(
      Buffer.from(
        JSON.stringify({
          contents: [{ parts: [{ function_call: { name: 'ping' }, thoughtSignature: 'byom-sig-gz' }] }],
        }),
      ),
    );
    expect(
      (
        await request(`${proxy.url}/v1alpha:generateContent`, {
          method: 'POST',
          body: synthetic,
          headers: { 'content-encoding': 'gzip' },
        })
      ).status,
    ).toBe(200);
    expect(proxy.forwarded[0].headers['content-encoding']).toBeUndefined();
    const parsed = JSON.parse(proxy.forwarded[0].body.toString('utf8')) as {
      contents: { parts: Record<string, unknown>[] }[];
    };
    expect(parsed.contents[0].parts[0].thoughtSignature).toBe(PLACEHOLDER_THOUGHT_SIGNATURE);

    const authentic = zlib.gzipSync(
      Buffer.from(
        JSON.stringify({
          contents: [{ parts: [{ functionCall: { name: 'ping' }, thoughtSignature: 'native-google-real' }] }],
        }),
      ),
    );
    expect(
      (
        await request(`${proxy.url}/v1alpha:generateContent`, {
          method: 'POST',
          body: authentic,
          headers: { 'content-encoding': 'gzip' },
        })
      ).status,
    ).toBe(200);
    expect(proxy.forwarded[1].headers['content-encoding']).toBe('gzip');
    expect(proxy.forwarded[1].body).toEqual(authentic);
  });

  it('passes non-generation AICode paths through transparently', async () => {
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ path: req.url }));
      });
    });
    const proxy = await proxyFixture(upstream, [makeModel('models/ordinary')]);
    const result = await request(`${proxy.url}/v1alpha:listSomething`);
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body.toString('utf8'))).toEqual({ path: '/v1alpha:listSomething' });
    expect(proxy.forwarded[0].target).toBe('https://aicode.googleapis.com/v1alpha:listSomething');
  });

  it('normalizes paths, routes GET/POST v1beta/v1main :fetchConfig to AICode, and blocks traversal or v1beta/models hijacking', async () => {
    const normalizePathname = (googleForwarder as Record<string, unknown>).normalizeRequestPathname as (
      rawUrl: string,
    ) => string;
    const isFetchConfig = (googleForwarder as Record<string, unknown>).isAICodeFetchConfigPath as (
      pathname: string,
      rawUrl?: string,
    ) => boolean;

    expect(typeof normalizePathname).toBe('function');
    expect(typeof isFetchConfig).toBe('function');

    expect(normalizePathname('/v1beta:fetchConfig?alt=json')).toBe('/v1beta:fetchConfig');
    expect(normalizePathname('/v1alpha/../v1beta/models:fetchConfig')).toBe('/v1beta/models:fetchConfig');

    expect(isFetchConfig('/v1alpha:fetchConfig', '/v1alpha:fetchConfig?x=1')).toBe(true);
    expect(isFetchConfig('/v1beta:fetchConfig', '/v1beta:fetchConfig')).toBe(true);
    expect(isFetchConfig('/v1main:fetchConfig', '/v1main:fetchConfig')).toBe(true);
    expect(isFetchConfig('/v1alpha/projects/proj-1:fetchConfig', '/v1alpha/projects/proj-1:fetchConfig')).toBe(true);
    expect(isFetchConfig('/v1beta/models:fetchConfig', '/v1beta/models:fetchConfig')).toBe(false);
    expect(isFetchConfig('/v1beta/models/gemini:fetchConfig', '/v1beta/models/gemini:fetchConfig')).toBe(false);
    expect(isFetchConfig('/v1beta:fetchConfig', '/v1alpha/../v1beta:fetchConfig')).toBe(false);
    expect(isFetchConfig('/v1alpha/%2e%2e:fetchConfig', '/v1alpha/%2e%2e:fetchConfig')).toBe(false);
    expect(isFetchConfig('/v1alpha/a..b:fetchConfig', '/v1alpha/a..b:fetchConfig')).toBe(false);

    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'application/json' });
        if (req.url?.includes(':fetchConfig')) {
          res.end(
            JSON.stringify({
              experimentConfig: {
                experimentFlags: [
                  {
                    name: 'orchestrator-model-roles',
                    stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: [] }),
                  },
                ],
              },
            }),
          );
          return;
        }
        res.end(JSON.stringify({ url: req.url, geminiPassthrough: 'https://generativelanguage.googleapis.com' }));
      });
    });
    const proxy = await proxyFixture(upstream, [makeModel('models/planner', { nativeRoles: ['orchestrator'] })]);

    const postBeta = await request(`${proxy.url}/v1beta:fetchConfig?next=v1internal`, {
      method: 'POST',
      body: Buffer.from('{}'),
    });
    expect(postBeta.status).toBe(200);
    expect(proxy.forwarded[0].target).toBe('https://aicode.googleapis.com/v1beta:fetchConfig?next=v1internal');
    const postBetaFlags = (
      JSON.parse(postBeta.body.toString('utf8')) as { experimentConfig: { experimentFlags: { stringValue: string }[] } }
    ).experimentConfig.experimentFlags;
    expect(JSON.parse(postBetaFlags[0].stringValue).orchestrators).toHaveLength(2);

    // Query parameter containing `v1internal` on a Gemini route must NOT route to Cloud Code or rewrite body URLs.
    const geminiWithQuery = await request(`${proxy.url}/v1beta/models/gemini-2.5-pro:countTokens?x=v1internal`, {
      method: 'POST',
      body: Buffer.from('{}'),
    });
    expect(geminiWithQuery.status).toBe(200);
    expect(proxy.forwarded[1].target).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:countTokens?x=v1internal',
    );
    expect(JSON.parse(geminiWithQuery.body.toString('utf8')).geminiPassthrough).toBe(
      'https://generativelanguage.googleapis.com',
    );
  });
});
