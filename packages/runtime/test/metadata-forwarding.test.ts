import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as http from 'node:http';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import * as zlib from 'node:zlib';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { listenProxy } from '../src/engine/listen';
import {
  decodeMetadataBuffer,
  DecompressedResponseLimitError,
  MAX_DECOMPRESS_LAYERS,
} from '../src/engine/http-helpers';
import {
  forwardAICodeFetchConfig,
  forwardCloudCodeCatalog,
  forwardCloudCodeExperiments,
  type CatalogForwardDeps,
} from '../src/engine/catalog-injector';
import * as modelCatalog from '../src/engine/model-catalog';
import * as protobufCodec from '../src/engine/protobuf-codec';
import * as httpHelpers from '../src/engine/http-helpers';
import * as fileResolver from '../src/engine/file-resolver';
import * as catalogInjector from '../src/engine/catalog-injector';
import * as googleForwarder from '../src/engine/google-forwarder';
import * as modelIdentity from '../src/catalog/model-identity';
import * as customRequest from '../src/engine/request-executor';
import * as loopbackSecurity from '../src/engine/loopback-security';
import * as googlePoolFailover from '../src/engine/google-pool-failover';
import * as subagentRoutingModule from '../src/engine/subagent-routing';
import * as subagentModels from '../src/engine/subagent-models';
import * as nativeSubagentResponse from '../src/engine/native-subagent-response';
import { CloudCodeRouting } from '../src/engine/cloud-code-routing';
import { recordOfficialQuota } from '../src/engine/shared';

const servers: http.Server[] = [];
const proxies: { stopProxy(): Promise<void> }[] = [];
const directories: string[] = [];

const compiledServer = ts.transpileModule(
  fs.readFileSync(path.resolve('packages/runtime/src/engine/server.ts'), 'utf8'),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
  },
).outputText;

afterEach(async () => {
  for (const server of servers) server.closeAllConnections();
  for (const proxy of proxies.splice(0)) await proxy.stopProxy();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  for (const directory of directories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  return `http://127.0.0.1:${await listenProxy(server, 0)}`;
}

function makeDeps(): {
  deps: CatalogForwardDeps;
  logs: { info: ReturnType<typeof vi.fn>; warn: ReturnType<typeof vi.fn>; error: ReturnType<typeof vi.fn> };
  requests: http.ClientRequest[];
} {
  const logs = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const requests: http.ClientRequest[] = [];
  const deps: CatalogForwardDeps = {
    httpsRequest: ((
      url: URL | string,
      options: http.RequestOptions,
      cb?: (res: http.IncomingMessage) => void,
    ): http.ClientRequest => {
      const target = typeof url === 'string' ? new URL(url) : url;
      return http.request(
        {
          hostname: target.hostname,
          port: target.port,
          path: target.pathname + target.search,
          method: options.method,
          headers: options.headers,
        },
        cb,
      );
    }) as unknown as CatalogForwardDeps['httpsRequest'],
    trackUpstream: (req) => requests.push(req),
    isStopping: () => false,
    log: logs,
  };
  return { deps, logs, requests };
}

function rawHttpRequest(url: string, method = 'GET', body?: Buffer): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const req = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: target.pathname + target.search,
        method,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
      },
    );
    req.on('error', reject);
    req.end(body);
  });
}

async function startProxyWithHttpsUpstream(upstreamOrigin: string) {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'agy-meta-fwd-'));
  directories.push(directory);
  fs.writeFileSync(
    path.join(directory, 'custom_models.json'),
    JSON.stringify({
      models: [
        {
          name: 'models/custom-gpt-5',
          displayName: 'Custom GPT 5',
          description: '',
          provider: 'openai',
          apiFormat: 'openai',
          apiKey: 'test-key',
          apiUrl: 'https://api.openai.com/v1/chat/completions',
          externalModelName: 'gpt-5',
          enabled: true,
        },
      ],
    }),
  );
  const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn(), debug: vi.fn() };
  const target = new URL(upstreamOrigin);
  const modelsFixture = [
    {
      name: 'models/custom-gpt-5',
      displayName: 'Custom GPT 5',
      description: '',
      provider: 'ollama',
      apiFormat: 'openai',
      apiKey: 'none',
      apiUrl: 'http://localhost:11434/v1/chat/completions',
      externalModelName: 'gpt-5',
      enabled: true,
    },
  ];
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
        urlOrOptions: string | URL | http.RequestOptions,
        optionsOrCb?: http.RequestOptions | ((response: http.IncomingMessage) => void),
        maybeCb?: (response: http.IncomingMessage) => void,
      ) => {
        const cb = typeof optionsOrCb === 'function' ? optionsOrCb : maybeCb;
        const opts = typeof optionsOrCb === 'function' ? {} : optionsOrCb || {};
        const parsed = urlOrOptions instanceof URL ? urlOrOptions : new URL(String(urlOrOptions));
        return http.request(
          {
            hostname: target.hostname,
            port: target.port,
            path: parsed.pathname + parsed.search,
            method: opts.method || 'GET',
            headers: opts.headers,
          },
          cb,
        );
      },
    },
    fs,
    path,
    zlib,
    electron: { app: { getAppPath: () => path.resolve('scratch/metadata-forwarding-fixture') } },
    'electron-log': log,
    './shared': { startCleanupInterval: vi.fn(), stopCleanupInterval: vi.fn(), recordOfficialQuota },
    './model-cache': {
      getCachedModels: (_f: string, _i: boolean, _e: boolean, loader: () => unknown[]) => loader(),
      invalidateCustomModelsCache: () => {},
      getCustomModelsCacheStats: () => ({ hits: 0, misses: 0 }),
    },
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
      CloudCodeRouting: class extends CloudCodeRouting {
        constructor() {
          super(Date.now);
        }
      },
    },
    './request-executor': customRequest,
    '../vault/model-store': { readModelConfig: () => modelsFixture },
    '../vault/schema-validator': { validateCustomModel: () => ({ valid: true }) },
    '../vault/crypto-store': {
      isEncryptionAvailable: () => false,
      encryptModels: (list: unknown) => JSON.parse(JSON.stringify(list)),
      decryptModels: (list: unknown) => JSON.parse(JSON.stringify(list)),
      decryptString: (value: string) => value,
      removePlaintextBackup: () => false,
    },
    './loopback-security': loopbackSecurity,
    './listen': {
      getRequiredProxyPort: () => undefined,
      listenProxy: (server: http.Server) => listenProxy(server, 0),
    },
  };
  const mod = { exports: {} as Record<string, unknown> };
  const load = (specifier: string) =>
    Object.prototype.hasOwnProperty.call(dependencies, specifier) ? dependencies[specifier] : require(specifier);
  runInNewContext(compiledServer, {
    exports: mod.exports,
    module: mod,
    require: load,
    __dirname: path.resolve('packages/runtime/src/engine'),
    __filename: path.resolve('packages/runtime/src/engine/server.ts'),
    process,
    Buffer,
    URL,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });
  const serverExports = mod.exports as {
    startProxy(opts: { port?: number; dataDirectory?: string }): Promise<number>;
    stopProxy(): Promise<void>;
  };
  proxies.push(serverExports);
  const port = await serverExports.startProxy({ dataDirectory: directory });
  return `http://127.0.0.1:${port}`;
}

describe('decodeMetadataBuffer', () => {
  it('decodes gzip, br, deflate and rejects unknown encodings or > 4 layers', () => {
    const sample = Buffer.from(JSON.stringify({ ok: true }), 'utf8');
    expect(decodeMetadataBuffer(zlib.gzipSync(sample), 'gzip').toString('utf8')).toBe(sample.toString('utf8'));
    expect(decodeMetadataBuffer(zlib.brotliCompressSync(sample), 'br').toString('utf8')).toBe(sample.toString('utf8'));
    expect(decodeMetadataBuffer(zlib.deflateSync(sample), 'deflate').toString('utf8')).toBe(sample.toString('utf8'));
    expect(decodeMetadataBuffer(zlib.gzipSync(sample), 'gzip, identity').toString('utf8')).toBe(
      sample.toString('utf8'),
    );
    expect(() => decodeMetadataBuffer(sample, 'zstd')).toThrow(/Unsupported content-encoding/);

    let multi = sample;
    for (let i = 0; i < MAX_DECOMPRESS_LAYERS; i++) multi = zlib.gzipSync(multi);
    expect(decodeMetadataBuffer(multi, 'gzip, gzip, gzip, gzip').toString('utf8')).toBe(sample.toString('utf8'));
    expect(() => decodeMetadataBuffer(zlib.gzipSync(multi), 'gzip, gzip, gzip, gzip, gzip')).toThrow(
      /Too many content-encoding layers/,
    );
  });

  it('throws DecompressedResponseLimitError when decompressed output exceeds maxOutputLength', () => {
    const big = Buffer.alloc(4096, 0x61);
    const compressed = zlib.gzipSync(big);
    expect(() => decodeMetadataBuffer(compressed, 'gzip', 1024)).toThrow(DecompressedResponseLimitError);
  });
});

describe('Item 5 metadata forwarding decompression and validator strip', () => {
  it.each([
    ['gzip', (buf: Buffer) => zlib.gzipSync(buf)],
    ['br', (buf: Buffer) => zlib.brotliCompressSync(buf)],
    ['deflate', (buf: Buffer) => zlib.deflateSync(buf)],
  ])('decompresses %s Cloud Code catalog responses before merging custom models', async (encoding, compress) => {
    const upstream = await serve((_req, res) => {
      const payload = Buffer.from(JSON.stringify({ models: { native: { displayName: 'Native' } } }), 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': encoding });
      res.end(compress(payload));
    });
    const proxy = await serve((req, res) => {
      const { deps } = makeDeps();
      forwardCloudCodeCatalog(
        req,
        res,
        Buffer.from('{}'),
        upstream,
        (up) => ({ ...(up as Record<string, unknown>), injected: true }),
        deps,
      );
    });
    const resp = await fetch(`${proxy}/v1internal:fetchAvailableModels`, { method: 'POST', body: '{}' });
    expect(resp.status).toBe(200);
    const json = (await resp.json()) as { models?: Record<string, unknown>; injected?: boolean };
    expect(json.injected).toBe(true);
    expect(json.models).toHaveProperty('native');
  });

  it('falls back to custom-only catalog when upstream metadata uses unsupported encoding, corrupt gzip, or > 8 MB decompressed', async () => {
    const zstdUpstream = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'zstd' });
      res.end(Buffer.from('not-json-zstd'));
    });
    const corruptGzipUpstream = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      res.end(Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef]));
    });
    const bombUpstream = await serve((_req, res) => {
      const bigJson = Buffer.from(`{"blob":"${'x'.repeat(8 * 1024 * 1024 + 512)}"}`, 'utf8');
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      res.end(zlib.gzipSync(bigJson));
    });

    for (const upstream of [zstdUpstream, corruptGzipUpstream, bombUpstream]) {
      const { deps, logs } = makeDeps();
      const proxy = await serve((req, res) => {
        forwardCloudCodeCatalog(req, res, Buffer.from('{}'), upstream, () => ({ customOnly: true }), deps);
      });
      const resp = await fetch(`${proxy}/v1internal:fetchAvailableModels`, { method: 'POST', body: '{}' });
      expect(resp.status).toBe(200);
      expect(await resp.json()).toEqual({ customOnly: true });
      expect(logs.warn).toHaveBeenCalledTimes(1);
    }
  });

  it('injects roles into compressed 200 listExperiments & fetchConfig responses and strips etag/content-md5/digests', async () => {
    const upstream = await serve((req, res) => {
      const isAiCode = req.url?.includes(':fetchConfig');
      const raw = isAiCode
        ? {
            experimentConfig: {
              experimentFlags: [
                {
                  name: 'orchestrator-model-roles',
                  stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: ['gemini-4-argon'] }),
                },
              ],
            },
          }
        : {
            flags: [
              {
                name: 'orchestrator-model-roles',
                stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: ['gemini-4-argon'] }),
              },
            ],
          };
      const compressed = zlib.brotliCompressSync(Buffer.from(JSON.stringify(raw), 'utf8'));
      res.writeHead(200, {
        'Content-Type': 'application/json',
        'Content-Encoding': 'br',
        ETag: '"upstream-etag-1"',
        'Content-MD5': 'deadbeef==',
        'Content-Digest': 'sha-256=:abcd:',
        Digest: 'SHA-256=abcd',
        'Repr-Digest': 'sha-256=:abcd:',
      });
      res.end(compressed);
    });
    const proxy = await serve((req, res) => {
      const { deps } = makeDeps();
      const roles = { orchestrators: ['custom-orch'], executors: ['custom-exec'] };
      if (req.url?.includes(':fetchConfig')) {
        forwardAICodeFetchConfig(req, res, Buffer.alloc(0), upstream, roles, () => {}, deps);
      } else {
        forwardCloudCodeExperiments(req, res, Buffer.from('{}'), upstream, roles, () => {}, deps);
      }
    });

    for (const [routePath, method] of [
      ['/v1internal:listExperiments', 'POST'],
      ['/v1alpha:fetchConfig', 'GET'],
    ] as const) {
      const resp = await fetch(`${proxy}${routePath}`, { method, ...(method === 'POST' ? { body: '{}' } : {}) });
      expect(resp.status).toBe(200);
      for (const stripped of ['etag', 'content-md5', 'content-digest', 'digest', 'repr-digest', 'content-encoding']) {
        expect(resp.headers.get(stripped)).toBeNull();
      }
      const parsed = (await resp.json()) as {
        flags?: { stringValue: string }[];
        experimentConfig?: { experimentFlags: { stringValue: string }[] };
      };
      const flag = parsed.flags?.[0] ?? parsed.experimentConfig!.experimentFlags[0];
      expect(JSON.parse(flag.stringValue)).toEqual({
        orchestrators: ['gemini-4-neon', 'custom-orch'],
        executors: ['gemini-4-argon', 'custom-exec'],
      });
    }
  });

  it('passes raw bytes and headers untouched on 206 Partial Content, unknown encoding, corrupt gzip, or unchanged roles even with non-empty roles', async () => {
    const corruptGzip = Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xde, 0xad, 0xbe, 0xef]);
    const zstdBytes = Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 0x00]);
    const partialJson = Buffer.from(
      JSON.stringify({ flags: [{ name: 'orchestrator-model-roles', stringValue: '{}' }] }),
      'utf8',
    );
    const unchangedGzip = zlib.gzipSync(
      Buffer.from(JSON.stringify({ flags: [{ name: 'unrelated-flag', stringValue: 'x' }] }), 'utf8'),
    );

    const upstream = await serve((req, res) => {
      if (req.url === '/unchanged') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
          ETag: '"keep-etag"',
          'Content-MD5': 'keep-md5',
        });
        res.end(unchangedGzip);
        return;
      }
      if (req.url === '/partial') {
        res.writeHead(206, {
          'Content-Type': 'application/json',
          'Content-Range': 'bytes 0-10/100',
          ETag: '"partial-etag"',
        });
        res.end(partialJson);
        return;
      }
      if (req.url === '/corrupt-gzip') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
          ETag: '"corrupt-etag"',
          'Content-MD5': 'corrupt-md5',
        });
        res.end(corruptGzip);
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Encoding': 'zstd',
        ETag: '"zstd-etag"',
      });
      res.end(zstdBytes);
    });

    const proxy = await serve((req, res) => {
      const { deps } = makeDeps();
      const nonEmptyRoles = { orchestrators: ['custom-orch'], executors: ['custom-exec'] };
      const emptyRoles = { orchestrators: [], executors: [] };
      forwardCloudCodeExperiments(
        req,
        res,
        Buffer.from('{}'),
        upstream,
        req.url === '/unchanged' ? emptyRoles : nonEmptyRoles,
        () => {},
        deps,
      );
    });

    const unchanged = await rawHttpRequest(`${proxy}/unchanged`);
    expect(unchanged.status).toBe(200);
    expect(unchanged.headers.etag).toBe('"keep-etag"');
    expect(unchanged.headers['content-md5']).toBe('keep-md5');
    expect(unchanged.headers['content-encoding']).toBe('gzip');
    expect(unchanged.body.equals(unchangedGzip)).toBe(true);

    const partial = await rawHttpRequest(`${proxy}/partial`);
    expect(partial.status).toBe(206);
    expect(partial.headers['content-range']).toBe('bytes 0-10/100');
    expect(partial.headers.etag).toBe('"partial-etag"');
    expect(partial.body.equals(partialJson)).toBe(true);

    const corrupt = await rawHttpRequest(`${proxy}/corrupt-gzip`);
    expect(corrupt.status).toBe(200);
    expect(corrupt.headers.etag).toBe('"corrupt-etag"');
    expect(corrupt.headers['content-md5']).toBe('corrupt-md5');
    expect(corrupt.headers['content-encoding']).toBe('gzip');
    expect(corrupt.body.equals(corruptGzip)).toBe(true);

    const zstdResp = await rawHttpRequest(`${proxy}/zstd`);
    expect(zstdResp.status).toBe(200);
    expect(zstdResp.headers.etag).toBe('"zstd-etag"');
    expect(zstdResp.headers['content-encoding']).toBe('zstd');
    expect(zstdResp.body.equals(zstdBytes)).toBe(true);
  });

  it('aborts upstream request deterministically when client closes early for both catalog and role forwarding', async () => {
    for (const mode of ['catalog', 'experiments'] as const) {
      let resolveConnected!: () => void;
      let resolveAborted!: () => void;
      const connected = new Promise<void>((resolve) => {
        resolveConnected = resolve;
      });
      const aborted = new Promise<void>((resolve) => {
        resolveAborted = resolve;
      });
      const upstream = await serve((_req, res) => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{"partial":');
        resolveConnected();
        res.on('close', () => {
          if (!res.writableEnded) resolveAborted();
        });
      });
      const { deps } = makeDeps();
      const proxy = await serve((req, res) => {
        if (mode === 'catalog') {
          forwardCloudCodeCatalog(req, res, Buffer.from('{}'), upstream, () => ({ ok: true }), deps);
        } else {
          forwardCloudCodeExperiments(
            req,
            res,
            Buffer.from('{}'),
            upstream,
            { orchestrators: ['o'], executors: ['e'] },
            () => {},
            deps,
          );
        }
      });

      const port = Number(new URL(proxy).port);
      const clientReq = http.request({
        hostname: '127.0.0.1',
        port,
        path: mode === 'catalog' ? '/v1internal:fetchAvailableModels' : '/v1internal:listExperiments',
        method: 'POST',
      });
      clientReq.on('error', () => {});
      clientReq.end('{}');
      await connected;
      clientReq.destroy();
      await aborted;
    }
  });

  it('merges compressed GET /v1beta/models responses and falls back to custom-only on corrupt gzip', async () => {
    let mode: 'gzip-ok' | 'corrupt-gzip' = 'gzip-ok';
    const upstream = await serve((_req, res) => {
      if (mode === 'gzip-ok') {
        const body = zlib.gzipSync(
          Buffer.from(JSON.stringify({ models: [{ name: 'models/gemini-2.5-pro', displayName: 'Gemini 2.5 Pro' }] })),
        );
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', ETag: '"g-etag"' });
        res.end(body);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' });
      res.end(Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xff]));
    });
    const proxyBase = await startProxyWithHttpsUpstream(upstream);

    const okResp = await fetch(`${proxyBase}/v1beta/models`);
    expect(okResp.status).toBe(200);
    expect(okResp.headers.get('etag')).toBeNull();
    const okJson = (await okResp.json()) as { models: { name: string }[] };
    expect(okJson.models.some((m) => m.name === 'models/gemini-2.5-pro')).toBe(true);
    expect(okJson.models.some((m) => m.name.includes('custom-gpt-5'))).toBe(true);

    mode = 'corrupt-gzip';
    const fallbackResp = await fetch(`${proxyBase}/v1beta/models`);
    expect(fallbackResp.status).toBe(200);
    const fallbackJson = (await fallbackResp.json()) as { models: { name: string }[] };
    expect(fallbackJson.models.some((m) => m.name === 'models/gemini-2.5-pro')).toBe(false);
    expect(fallbackJson.models.some((m) => m.name.includes('custom-gpt-5'))).toBe(true);
  });

  it('strips conditional cache headers upstream, strips last-modified on mutation, omits GET content-length, and reports F7/outcome callbacks', async () => {
    const seenHeaders: http.IncomingHttpHeaders[] = [];
    const upstream = await serve((req, res) => {
      seenHeaders.push(req.headers);
      req.resume();
      req.on('end', () => {
        if (req.url?.includes(':fetchAvailableModels')) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ models: { 'gemini-4-neon': { displayName: 'Neon' } } }));
          return;
        }
        res.writeHead(200, {
          'Content-Type': 'application/json',
          ETag: '"v2"',
          'Last-Modified': 'Wed, 07 Dec 2026 00:00:00 GMT',
        });
        res.end(
          JSON.stringify({
            experimentConfig: {
              experimentFlags: [
                { name: 'use-aicode-mendel', boolValue: true },
                {
                  name: 'orchestrator-model-roles',
                  stringValue: JSON.stringify({ orchestrators: ['gemini-4-neon'], executors: [] }),
                },
              ],
            },
          }),
        );
      });
    });

    const upstreamCatalogCalls: unknown[] = [];
    const outcomes: unknown[] = [];
    const proxy = await serve((req, res) => {
      const { deps } = makeDeps();
      if (req.url?.includes(':fetchAvailableModels')) {
        (forwardCloudCodeCatalog as (...args: unknown[]) => void)(
          req,
          res,
          Buffer.from('{}'),
          upstream,
          (up: unknown) => ({ ...(up as Record<string, unknown>), merged: true }),
          deps,
          (up: unknown) => upstreamCatalogCalls.push(up),
        );
        return;
      }
      (forwardAICodeFetchConfig as (...args: unknown[]) => void)(
        req,
        res,
        Buffer.alloc(0),
        upstream,
        { orchestrators: ['custom-orch'], executors: [] },
        () => {},
        deps,
        { synthesizeWhenMissing: true },
        (outcome: unknown) => outcomes.push(outcome),
      );
    });

    const catResp = await fetch(`${proxy}/v1internal:fetchAvailableModels`, {
      method: 'POST',
      headers: { 'If-None-Match': '"old"', 'If-Modified-Since': 'Wed, 01 Dec 2026 00:00:00 GMT' },
      body: '{}',
    });
    expect(catResp.status).toBe(200);
    expect(seenHeaders[0]['if-none-match']).toBeUndefined();
    expect(seenHeaders[0]['if-modified-since']).toBeUndefined();
    expect(upstreamCatalogCalls).toHaveLength(1);

    const cfgResp = await fetch(`${proxy}/v1alpha:fetchConfig`, {
      method: 'GET',
      headers: { 'If-None-Match': '"old-cfg"', 'If-Modified-Since': 'Wed, 01 Dec 2026 00:00:00 GMT' },
    });
    expect(cfgResp.status).toBe(200);
    expect(cfgResp.headers.get('etag')).toBeNull();
    expect(cfgResp.headers.get('last-modified')).toBeNull();
    expect(seenHeaders[1]['if-none-match']).toBeUndefined();
    expect(seenHeaders[1]['if-modified-since']).toBeUndefined();
    expect(seenHeaders[1]['content-length']).toBeUndefined();
    expect(outcomes).toEqual([{ source: 'aicode', statusCode: 200, changed: true }]);

    // detectAicodeMendelFlag supports nested experimentConfig / experiment_config / experimentFlags shapes
    const detectFn = (catalogInjector as Record<string, unknown>).detectAicodeMendelFlag as (
      u: unknown,
    ) => boolean | undefined;
    expect(
      detectFn({
        experimentConfig: { experimentFlags: [{ name: 'use-aicode-mendel', boolValue: true }] },
      }),
    ).toBe(true);
    expect(
      detectFn({
        experiment_config: { experiment_flags: [{ name: 'use-aicode-mendel', bool_value: true }] },
      }),
    ).toBe(true);
    expect(detectFn({ experimentFlags: { 'use-aicode-mendel': false } })).toBe(false);
  });
});
