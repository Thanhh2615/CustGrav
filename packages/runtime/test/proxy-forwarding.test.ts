import * as googlePoolFailover from '../src/engine/google-pool-failover';
import * as loopbackSecurity from '../src/engine/loopback-security';
import * as subagentRoutingModule from '../src/engine/subagent-routing';
import * as subagentModels from '../src/engine/subagent-models';
import * as nativeSubagentResponse from '../src/engine/native-subagent-response';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as http from 'node:http';
import * as zlib from 'node:zlib';
import { tmpdir } from 'node:os';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { listenProxy } from '../src/engine/listen';
import { CloudCodeRouting } from '../src/engine/cloud-code-routing';
import * as modelCatalog from '../src/engine/model-catalog';
import * as protobufCodec from '../src/engine/protobuf-codec';
import * as httpHelpers from '../src/engine/http-helpers';
import * as fileResolver from '../src/engine/file-resolver';
import * as catalogInjector from '../src/engine/catalog-injector';
import * as googleForwarder from '../src/engine/google-forwarder';
import * as modelIdentity from '../src/catalog/model-identity';
import * as customRequest from '../src/engine/request-executor';
import type { ProxyStartOptions } from '../src/engine/server';
import { clearOfficialQuota, getOfficialQuota, recordOfficialQuota } from '../src/engine/shared';
import { mapGoogleChunkToGemini } from '@custgrav/kernel';

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const compiled = ts.transpileModule(fs.readFileSync(path.resolve('packages/runtime/src/engine/server.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
}).outputText;
const servers: http.Server[] = [];
const proxies: { stopProxy(): Promise<void> }[] = [];
const directories: string[] = [];

afterEach(async () => {
  clearOfficialQuota();
  // Close sockets even when a malformed forwarded response makes the client reject.
  for (const server of servers) server.closeAllConnections();
  for (const proxy of proxies.splice(0)) await proxy.stopProxy();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  for (const directory of directories.splice(0)) {
    if (path.dirname(directory) !== path.resolve(tmpdir()) || !path.basename(directory).startsWith('agy-forwarding-'))
      throw new Error('Unexpected fixture cleanup path');
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

async function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  return `http://127.0.0.1:${await listenProxy(server, 0)}`;
}

async function fixture(
  upstream: string,
  ideCloudCodeRouting = false,
  lookup?: ConstructorParameters<typeof CloudCodeRouting>[1],
  shutdownGraceMs?: number,
  models: Record<string, unknown>[] = [],
  onHttpRequest?: (req: http.ClientRequest, options: http.RequestOptions) => void,
) {
  const directory = fs.mkdtempSync(path.join(tmpdir(), 'agy-forwarding-'));
  directories.push(directory);
  fs.writeFileSync(path.join(directory, 'custom_models.json'), '{"models":[]}');
  // Only the transport destination changes: both sides use real HTTP parsers and sockets.
  const forwarded: { target: string; headers: http.OutgoingHttpHeaders }[] = [];
  const log = { info: vi.fn(), error: vi.fn(), warn: vi.fn() };
  const dependencies: Record<string, unknown> = {
    http: {
      ...http,
      request: (
        urlOrOptions: string | URL | http.RequestOptions,
        optionsOrCb?: http.RequestOptions | ((response: http.IncomingMessage) => void),
        maybeCb?: (response: http.IncomingMessage) => void,
      ) => {
        const req = (http.request as (...args: unknown[]) => http.ClientRequest)(
          urlOrOptions,
          optionsOrCb,
          maybeCb,
        );
        if (onHttpRequest && typeof urlOrOptions === 'object' && !(urlOrOptions instanceof URL)) {
          onHttpRequest(req, urlOrOptions);
        }
        return req;
      },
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
    electron: { app: { getAppPath: () => path.resolve('scratch/forwarding-fixture') } },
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
          super(Date.now, lookup);
        }
      },
    },
    './request-executor': customRequest,
    '../vault/model-store': { readModelConfig: () => models },
    '../vault/schema-validator': { validateCustomModel: () => ({ valid: true }) },
    '../vault/crypto-store': {
      isEncryptionAvailable: () => false,
      decryptModels: (models: unknown) => JSON.parse(JSON.stringify(models)),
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
    exports: {} as {
      startProxy(options: ProxyStartOptions): Promise<number>;
      stopProxy(): Promise<void>;
      setLanguageServerPortResolver(resolve: () => number | undefined): void;
    },
  };
  runInNewContext(compiled, {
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
  return {
    directory,
    url: `http://127.0.0.1:${await module.exports.startProxy({ dataDirectory: directory, ideCloudCodeRouting, shutdownGraceMs })}`,
    forwarded,
    log,
    stop: module.exports.stopProxy,
    setLanguageServerPortResolver: module.exports.setLanguageServerPortResolver,
  };
}

function post(url: string, body: string, chunked: boolean) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
    const request = http.request(
      url,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer forwarding-fixture-token',
          'content-type': 'application/json',
          ...(chunked ? { 'transfer-encoding': 'chunked' } : { 'content-length': Buffer.byteLength(body) }),
          'accept-encoding': 'gzip',
          connection: 'close, x-fixture-request-hop',
          'x-fixture-request-hop': 'must-not-forward',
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
    request.setTimeout(3000, () => request.destroy(new Error('Forwarding fixture timed out')));
    request.on('error', reject);
    if (chunked) {
      request.write(body.slice(0, 3));
      request.end(body.slice(3));
    } else request.end(body);
  });
}

describe('OpenAI tool reasoning through the desktop HTTP proxy', () => {
  it.each([
    { stream: false, omitThought: false },
    { stream: true, omitThought: false },
    { stream: false, omitThought: true },
    { stream: true, omitThought: true },
  ])(
    'replays reasoning with a tool result without exposing it as content (stream=$stream, IDE omits thought=$omitThought)',
    async ({ stream, omitThought }) => {
      const reasoning = 'Inspect the fixture before answering. Keep this analysis with the tool call.';
      const visible = 'I will read the fixture.';
      const toolCall = {
        id: 'reasoning-replay-call',
        type: 'function',
        function: { name: 'fixture_read', arguments: JSON.stringify({ path: '/fixture.txt' }) },
      };
      const received: {
        path: string;
        body: { model: string; stream: boolean; messages: Record<string, unknown>[] };
      }[] = [];
      const upstream = await serve((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          received.push({ path: req.url || '', body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
          const firstTurn = received.length === 1;
          if (stream) {
            res.setHeader('Content-Type', 'text/event-stream');
            const deltas = firstTurn
              ? [
                  { delta: { reasoning_content: reasoning } },
                  { delta: { content: visible } },
                  { delta: { tool_calls: [{ index: 0, ...toolCall }] }, finish_reason: 'tool_calls' },
                ]
              : [{ delta: { content: 'Fixture read successfully.' }, finish_reason: 'stop' }];
            for (const choice of deltas) res.write(`data: ${JSON.stringify({ choices: [choice] })}\n\n`);
            res.end('data: [DONE]\n\n');
          } else {
            res.setHeader('Content-Type', 'application/json');
            res.end(
              JSON.stringify({
                choices: [
                  {
                    message: firstTurn
                      ? { role: 'assistant', content: visible, reasoning_content: reasoning, tool_calls: [toolCall] }
                      : { role: 'assistant', content: 'Fixture read successfully.' },
                    finish_reason: firstTurn ? 'tool_calls' : 'stop',
                  },
                ],
              }),
            );
          }
        });
      });
      const modelName = 'models/reasoning-replay-fixture';
      const proxy = await fixture(upstream, false, undefined, undefined, [
        {
          name: modelName,
          displayName: 'Reasoning replay fixture',
          description: '',
          provider: 'openai',
          apiKey: 'local-fixture-key',
          encrypted: true,
          apiUrl: upstream,
          externalModelName: 'reasoning-fixture',
          maxRetries: 0,
        },
      ]);
      const endpoint = `${proxy.url}/v1beta/${modelName}:${stream ? 'streamGenerateContent' : 'generateContent'}`;
      const user = { role: 'user', parts: [{ text: 'Read the fixture, then answer.' }] };
      const tools = [
        {
          functionDeclarations: [
            {
              name: 'fixture_read',
              parameters: { type: 'OBJECT', properties: { path: { type: 'STRING' } }, required: ['path'] },
            },
          ],
        },
      ];
      const labels = { cascade_id: 'reasoning-replay-fixture-cascade' };
      const first = await post(endpoint, JSON.stringify({ contents: [user], tools, labels }), false);
      expect(first.status).toBe(200);
      type Part = { text?: string; thought?: boolean; functionCall?: { id: string; name: string; args: unknown } };
      type Reply = { candidates: { content: { parts: Part[] } }[] };
      const replies: Reply[] = stream
        ? first.body
            .toString('utf8')
            .split('\n')
            .filter((line) => line.startsWith('data: '))
            .map((line) => JSON.parse(line.slice(6)))
        : [JSON.parse(first.body.toString('utf8'))];
      const parts = replies.flatMap((reply) => reply.candidates.flatMap((candidate) => candidate.content.parts));
      expect(
        parts
          .filter((part) => part.thought)
          .map((part) => part.text)
          .join(''),
      ).toBe(reasoning);
      expect(
        parts
          .filter((part) => !part.thought && part.text)
          .map((part) => part.text)
          .join(''),
      ).toBe(visible);
      expect(parts.filter((part) => part.functionCall)).toEqual([
        {
          functionCall: {
            id: toolCall.id,
            name: toolCall.function.name,
            args: { path: '/fixture.txt' },
          },
        },
      ]);
      const toolResult = { content: 'fixture file content' };
      const replay = await post(
        endpoint,
        JSON.stringify({
          contents: [
            user,
            { role: 'model', parts: omitThought ? parts.filter((part) => !part.thought) : parts },
            {
              role: 'user',
              parts: [
                {
                  functionResponse: {
                    id: toolCall.id,
                    name: toolCall.function.name,
                    response: toolResult,
                  },
                },
              ],
            },
          ],
          tools,
          labels,
        }),
        true,
      );
      expect(replay.status).toBe(200);
      expect(replay.body.toString('utf8')).toContain('Fixture read successfully.');
      expect(received).toHaveLength(2);
      expect(received.map((request) => request.path)).toEqual(['/v1/chat/completions', '/v1/chat/completions']);
      expect(received[1].body).toMatchObject({ model: 'reasoning-fixture', stream });
      expect(received[1].body.messages).toEqual([
        { role: 'user', content: 'Read the fixture, then answer.' },
        { role: 'assistant', content: visible, reasoning_content: reasoning, tool_calls: [toolCall] },
        { role: 'tool', content: JSON.stringify(toolResult), tool_call_id: toolCall.id },
      ]);
    },
  );
});

describe('IDE history that omits tool reasoning', () => {
  type Part = { text?: string; thought?: boolean; functionCall?: { id: string; name: string; args: unknown } };
  type Content = { role: string; parts: Record<string, unknown>[] };
  type Call = { id: string; type: 'function'; function: { name: string; arguments: string } };
  type Turn = { reasoning: string; calls: Call[] };
  const identity = { labels: { cascade_id: 'omitted-reasoning-cascade' } };
  const call = (id: string, file: string): Call => ({
    id,
    type: 'function',
    function: { name: 'fixture_read', arguments: JSON.stringify({ path: file }) },
  });

  async function replayFixture(stream: boolean, turns: Turn[], outcome: 'success' | 'truncated' | 'error' = 'success') {
    const received: { model: string; messages: Record<string, unknown>[] }[] = [];
    const upstream = await serve((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const turn = turns[received.length];
        received.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        if (stream) {
          res.setHeader('Content-Type', 'text/event-stream');
          const choices = turn
            ? [
                { delta: { reasoning_content: turn.reasoning } },
                {
                  delta: { tool_calls: turn.calls.map((tool, index) => ({ index, ...tool })) },
                  ...(outcome === 'truncated' ? {} : { finish_reason: 'tool_calls' }),
                },
              ]
            : [{ delta: { content: 'Finished.' }, finish_reason: 'stop' }];
          for (const choice of choices) res.write(`data: ${JSON.stringify({ choices: [choice] })}\n\n`);
          if (turn && outcome === 'error')
            res.end(`data: ${JSON.stringify({ error: { message: 'Fixture failure.' } })}\n\n`);
          else res.end(turn && outcome === 'truncated' ? '' : 'data: [DONE]\n\n');
        } else {
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: turn
                    ? { content: '', reasoning_content: turn.reasoning, tool_calls: turn.calls }
                    : { content: 'Finished.' },
                  finish_reason: turn ? 'tool_calls' : 'stop',
                },
              ],
            }),
          );
        }
      });
    });
    const model = {
      name: 'models/omitted-reasoning-fixture',
      displayName: 'Omitted reasoning fixture',
      provider: 'openai',
      apiKey: 'omitted-reasoning-local-key',
      encrypted: true,
      apiUrl: upstream,
      externalModelName: 'omitted-reasoning-model',
      maxRetries: 0,
    };
    const proxy = await fixture(upstream, false, undefined, undefined, [model]);
    return {
      model,
      received,
      async send(contents: Content[], scope: Record<string, unknown>, expectStreamError = false) {
        const endpoint = `${proxy.url}/v1beta/${model.name}:${stream ? 'streamGenerateContent' : 'generateContent'}`;
        const response = await post(endpoint, JSON.stringify({ contents, ...scope }), false);
        expect(response.status).toBe(200);
        const replies: { candidates?: { content: { parts: Part[] } }[]; error?: unknown }[] = stream
          ? response.body
              .toString('utf8')
              .split('\n')
              .filter((line) => line.startsWith('data: '))
              .map((line) => JSON.parse(line.slice(6)))
          : [JSON.parse(response.body.toString('utf8'))];
        expect(replies.some((reply) => reply.error)).toBe(expectStreamError);
        return replies.flatMap((reply) => reply.candidates?.flatMap((candidate) => candidate.content.parts) || []);
      },
    };
  }

  function appendToolTurn(history: Content[], parts: Part[]): Content[] {
    return [
      ...history,
      { role: 'model', parts: parts.filter((part) => !part.thought) },
      {
        role: 'user',
        parts: parts
          .filter((part) => part.functionCall)
          .map((part) => ({
            functionResponse: {
              id: part.functionCall!.id,
              name: part.functionCall!.name,
              response: { content: `Result for ${part.functionCall!.id}` },
            },
          })),
      },
    ];
  }

  it.each([false, true])(
    'restores each sequential turn and its parallel calls independently (stream=%s)',
    async (stream) => {
      const turns: Turn[] = [
        {
          reasoning: 'Read the two fixtures together.',
          calls: [call('parallel-a', '/a.txt'), call('parallel-b', '/b.txt')],
        },
        { reasoning: 'Compare those results with the third fixture.', calls: [call('sequential-c', '/c.txt')] },
      ];
      const fixture = await replayFixture(stream, turns);
      let history: Content[] = [{ role: 'user', parts: [{ text: 'Compare the three fixtures.' }] }];
      for (const turn of turns) {
        const parts = await fixture.send(history, identity);
        expect(
          parts
            .filter((part) => part.thought)
            .map((part) => part.text)
            .join(''),
        ).toBe(turn.reasoning);
        history = appendToolTurn(history, parts);
      }
      await fixture.send(history, identity);
      expect(fixture.received).toHaveLength(3);
      expect(fixture.received[2].messages.filter((message) => message.role === 'assistant')).toEqual(
        turns.map((turn) => ({
          role: 'assistant',
          content: null,
          reasoning_content: turn.reasoning,
          tool_calls: turn.calls,
        })),
      );
      expect(
        fixture.received[2].messages
          .filter((message) => message.role === 'tool')
          .map((message) => message.tool_call_id),
      ).toEqual(['parallel-a', 'parallel-b', 'sequential-c']);
      expect(history.flatMap((content) => content.parts).some((part) => part.thought)).toBe(false);
    },
  );

  it.each(['conversation', 'missing identity', 'configured model', 'external model', 'endpoint', 'credential'])(
    'does not replay cached reasoning after changing %s',
    async (changedScope) => {
      const turn = {
        reasoning: 'This reasoning belongs only to the original request scope.',
        calls: [call('scoped-call', '/a.txt')],
      };
      const fixture = await replayFixture(true, [turn]);
      const initial: Content[] = [{ role: 'user', parts: [{ text: 'Read the fixture.' }] }];
      const history = appendToolTurn(initial, await fixture.send(initial, identity));
      let scope: Record<string, unknown> = identity;
      if (changedScope === 'conversation') scope = { labels: { cascade_id: 'other-reasoning-cascade' } };
      if (changedScope === 'missing identity') scope = {};
      if (changedScope === 'configured model') fixture.model.name = 'models/other-reasoning-fixture';
      if (changedScope === 'external model') fixture.model.externalModelName = 'other-reasoning-model';
      if (changedScope === 'endpoint') fixture.model.apiUrl += '/other-provider';
      if (changedScope === 'credential') fixture.model.apiKey = 'different-local-fixture-key';
      await fixture.send(history, scope);
      expect(fixture.received).toHaveLength(2);
      const assistant = fixture.received[1].messages.find((message) => message.role === 'assistant')!;
      expect(assistant.reasoning_content || '').toBe('');
      expect(assistant.tool_calls).toEqual(turn.calls);
    },
  );

  it.each(['truncated', 'error'] as const)('does not cache reasoning from a %s stream', async (outcome) => {
    const turn = {
      reasoning: 'Reasoning from an unsuccessful fixture response.',
      calls: [call('failed-call', '/a.txt')],
    };
    const fixture = await replayFixture(true, [turn], outcome);
    const initial: Content[] = [{ role: 'user', parts: [{ text: 'Read the fixture.' }] }];
    await fixture.send(initial, identity, true);
    const history = appendToolTurn(
      initial,
      turn.calls.map((tool) => ({
        functionCall: { id: tool.id, name: tool.function.name, args: JSON.parse(tool.function.arguments) },
      })),
    );
    await fixture.send(history, identity);
    const assistant = fixture.received[1].messages.find((message) => message.role === 'assistant')!;
    expect(assistant.reasoning_content || '').toBe('');
    expect(assistant.tool_calls).toEqual(turn.calls);
  });

  it('clears retained reasoning when custom requests stop', async () => {
    const turn = { reasoning: 'Reasoning retained until the proxy stops.', calls: [call('stop-call', '/a.txt')] };
    const fixture = await replayFixture(true, [turn]);
    const initial: Content[] = [{ role: 'user', parts: [{ text: 'Read the fixture.' }] }];
    const history = appendToolTurn(initial, await fixture.send(initial, identity));
    customRequest.stopCustomRequests();
    await fixture.send(history, identity);
    const assistant = fixture.received[1].messages.find((message) => message.role === 'assistant')!;
    expect(assistant.reasoning_content || '').toBe('');
    expect(assistant.tool_calls).toEqual(turn.calls);
  });
});

describe('buffered Google metadata forwarding', () => {
  it('attributes native quota only to a matching saved credential and its actual request scope', async () => {
    const quota = { buckets: [{ modelId: 'gemini-pro', remainingFraction: 0.4 }] };
    const upstream = await serve((_req, res) => res.end(JSON.stringify(quota)));
    const proxy = await fixture(upstream, false, undefined, undefined, [
      {
        name: 'models/quota-fixture',
        provider: 'google-cloudcode',
        encryptedGoogleAccounts: true,
        googleAccounts: [
          {
            id: 'matched',
            clientId: 'desktop',
            project: 'different-saved-project',
            accessToken: 'forwarding-fixture-token',
          },
          { id: 'unrelated', clientId: 'desktop', project: 'actual-project', accessToken: 'another-token' },
        ],
      },
    ]);
    const response = await post(
      `${proxy.url}/v1internal:retrieveUserQuotaSummary`,
      '{"project":"actual-project"}',
      false,
    );
    expect(response.status).toBe(200);
    const observedScope = {
      accountId: 'matched',
      clientId: 'desktop',
      project: 'actual-project',
      endpoint: 'https://daily-cloudcode-pa.googleapis.com',
    };
    expect(getOfficialQuota(observedScope)?.data).toEqual(quota);
    expect(getOfficialQuota({ ...observedScope, accountId: 'unrelated' })).toBeUndefined();
    expect(getOfficialQuota({ ...observedScope, project: 'different-saved-project' })).toBeUndefined();
    expect(getOfficialQuota({ ...observedScope, endpoint: 'https://cloudcode-pa.googleapis.com' })).toBeUndefined();
  });
  it('delivers a catalogue that completes within the shutdown grace period', async () => {
    let received!: () => void;
    const accepted = new Promise<void>((resolve) => {
      received = resolve;
    });
    let upstreamResponse!: http.ServerResponse;
    const upstream = await serve((_req, res) => {
      upstreamResponse = res;
      received();
    });
    const proxy = await fixture(upstream, false, undefined, 1000);
    const result = post(`${proxy.url}/v1internal:fetchAvailableModels`, '{}', false);
    await accepted;
    const stopping = proxy.stop();
    upstreamResponse.end(JSON.stringify({ models: { 'native-fixture': { displayName: 'Native fixture' } } }));
    const response = await result;
    await stopping;
    expect(response.status).toBe(200);
    expect(JSON.parse(response.body.toString())).toMatchObject({
      models: { 'native-fixture': { displayName: 'Native fixture' } },
    });
  });

  it.each(
    ['/v1internal:loadCodeAssist', '/v1internal:fetchAvailableModels', '/v1beta/models'].flatMap((route) =>
      [true, false].map((headers) => ({ route, headers })),
    ),
  )('releases an unfinished upstream socket during shutdown: $route (headers=$headers)', async ({ route, headers }) => {
    let received!: () => void;
    let closed!: () => void;
    const accepted = new Promise<void>((resolve) => {
      received = resolve;
    });
    const upstreamClosed = new Promise<void>((resolve) => {
      closed = resolve;
    });
    const upstream = await serve((req, res) => {
      req.socket.once('close', closed);
      if (headers) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.write('{"pending":');
      }
      received();
    });
    const proxy = await fixture(upstream, false, undefined, 50);
    const request = http.request(`${proxy.url}${route}`, { method: route === '/v1beta/models' ? 'GET' : 'POST' });
    request.on('error', () => {});
    request.on('response', (response) => {
      response.on('error', () => {});
      response.resume();
    });
    request.end();
    try {
      await accepted;
      await proxy.stop();
      await upstreamClosed;
      expect(proxy.forwarded).toHaveLength(1);
    } finally {
      request.destroy();
    }
  });

  it('discovers a signed-in caller before forwarding exactly one native generation unchanged', async () => {
    const bodies: string[] = [];
    const upstream = await serve((request, response) => {
      let body = '';
      request.setEncoding('utf8');
      request.on('data', (chunk) => (body += chunk));
      request.on('end', () => {
        bodies.push(body);
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end('{"candidates":[]}');
      });
    });
    const lookup = vi.fn().mockResolvedValue({ status: 200, body: { paidTier: { usesGcpTos: false } } });
    const proxy = await fixture(upstream, true, lookup);
    const body = JSON.stringify({ model: 'gemini-native', project: 'same-project', request: { contents: [] } });
    const result = await post(proxy.url + '/v1internal:streamGenerateContent', body, true);
    expect(result.status).toBe(200);
    expect(bodies).toEqual([body]);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(proxy.forwarded).toHaveLength(1);
    expect(proxy.forwarded[0].target).toBe(
      'https://daily-cloudcode-pa.googleapis.com/v1internal:streamGenerateContent',
    );
    expect(proxy.forwarded[0].headers.authorization).toBe('Bearer forwarding-fixture-token');
  });

  it('reports a failed route lookup without sending generation to an assumed account endpoint', async () => {
    const upstream = await serve((_request, response) => response.end('unexpected generation'));
    const proxy = await fixture(upstream, true, async () => ({
      status: 429,
      body: { error: { status: 'RESOURCE_EXHAUSTED' } },
    }));
    const result = await post(proxy.url + '/v1internal:streamGenerateContent', '{"model":"native"}', true);
    expect(result.status).toBe(502);
    expect(result.body.toString()).toContain('Could not determine the native Cloud Code account route');
    expect(proxy.forwarded).toEqual([]);
  });

  it('looks up an unknown account route before forwarding the native model catalog', async () => {
    const upstream = await serve((request, response) => {
      request.resume();
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ models: { 'native-fixture': { displayName: 'Native fixture' } } }));
      });
    });
    const lookup = vi.fn().mockResolvedValue({ status: 200, body: { paidTier: { usesGcpTos: false } } });
    const proxy = await fixture(upstream, true, lookup);
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await post(proxy.url + '/v1internal:fetchAvailableModels', '{"project":"same-project"}', false);
      expect(result.status).toBe(200);
      expect(JSON.parse(result.body.toString('utf8'))).toMatchObject({
        models: { 'native-fixture': { displayName: 'Native fixture' } },
      });
    }
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(proxy.forwarded.map((entry) => entry.target)).toEqual([
      'https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels',
      'https://daily-cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels',
    ]);
  });

  it('still forwards the native model catalog when the account route lookup fails', async () => {
    const upstream = await serve((request, response) => {
      request.resume();
      request.on('end', () => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ models: { 'native-fixture': { displayName: 'Native fixture' } } }));
      });
    });
    const proxy = await fixture(upstream, true, async () => {
      throw new Error('lookup unavailable');
    });
    const result = await post(proxy.url + '/v1internal:fetchAvailableModels', '{}', false);
    expect(result.status).toBe(200);
    expect(JSON.parse(result.body.toString('utf8'))).toMatchObject({ models: { 'native-fixture': {} } });
    expect(proxy.forwarded.map((entry) => entry.target)).toEqual([
      'https://cloudcode-pa.googleapis.com/v1internal:fetchAvailableModels',
    ]);
  });

  it('logs why the native model catalog is missing instead of failing silently', async () => {
    const upstream = await serve((request, response) => {
      request.resume();
      request.on('end', () => {
        response.writeHead(403, { 'content-type': 'application/json' });
        response.end('{"error":{"status":"PERMISSION_DENIED"}}');
      });
    });
    const proxy = await fixture(upstream);
    const result = await post(proxy.url + '/v1internal:fetchAvailableModels', '{}', false);
    expect(result.status).toBe(200);
    expect(proxy.log.warn).toHaveBeenCalledWith(expect.stringContaining('Native model catalog unavailable'));
    expect(proxy.log.warn).toHaveBeenCalledWith(expect.stringContaining('HTTP 403'));
    expect(JSON.stringify(proxy.log.warn.mock.calls)).not.toContain('forwarding-fixture-token');
  });

  it('preserves the IDE tier route across metadata and model-catalog requests', async () => {
    let loadCalls = 0;
    const received: { path: string; authorization?: string; host?: string }[] = [];
    const upstream = await serve((request, response) => {
      request.resume();
      request.on('end', () => {
        received.push({
          path: request.url || '',
          authorization: request.headers.authorization,
          host: request.headers.host,
        });
        const body =
          request.url === '/v1internal:loadCodeAssist'
            ? { paidTier: { usesGcpTos: ++loadCalls === 2 } }
            : { models: {}, agentModelSorts: [] };
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(body));
      });
    });
    const proxy = await fixture(upstream, true);
    const paths = [
      '/v1internal:loadCodeAssist',
      '/v1internal:fetchAvailableModels',
      '/v1internal:loadCodeAssist',
      '/v1internal:fetchAvailableModels',
    ];
    for (const endpoint of paths) {
      const result = await post(proxy.url + endpoint, '{}', true);
      expect(result.status).toBe(200);
      expect(JSON.parse(result.body.toString('utf8'))).toBeTypeOf('object');
    }
    const hosts = [
      'cloudcode-pa.googleapis.com',
      'daily-cloudcode-pa.googleapis.com',
      'daily-cloudcode-pa.googleapis.com',
      'cloudcode-pa.googleapis.com',
    ];
    expect(proxy.forwarded.map((entry) => entry.target)).toEqual(
      paths.map((endpoint, index) => `https://${hosts[index]}${endpoint}`),
    );
    expect(received).toEqual(
      paths.map((endpoint, index) => ({
        path: endpoint,
        host: hosts[index],
        authorization: 'Bearer forwarding-fixture-token',
      })),
    );
    for (const entry of proxy.forwarded) {
      expect(entry.headers.host).toBe(new URL(entry.target).host);
      expect(entry.headers.authorization).toBe('Bearer forwarding-fixture-token');
      expect(entry.headers['transfer-encoding']).toBeUndefined();
    }
  });

  it.each([false, true].flatMap((gzip) => [false, true].map((chunkedRequest) => ({ gzip, chunkedRequest }))))(
    'reframes metadata when gzip=$gzip and chunkedRequest=$chunkedRequest',
    async ({ gzip, chunkedRequest }) => {
      const observed: { path: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
      const payload = JSON.stringify({
        message: 'Türkçe metadata ✓',
        endpoint: 'https://daily-cloudcode-pa.googleapis.com/v1internal:generateContent',
        alternate: 'https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist',
        publicEndpoint: 'https://generativelanguage.googleapis.com/v1beta/models',
      });
      const upstream = await serve((request, response) => {
        let body = '';
        request.setEncoding('utf8');
        request.on('data', (chunk: string) => {
          body += chunk;
        });
        request.on('end', () => {
          observed.push({ path: request.url || '', headers: request.headers, body });
          response.writeHead(203, {
            'content-type': 'application/json; charset=utf-8',
            'transfer-encoding': 'chunked',
            connection: 'close, x-fixture-response-hop',
            'x-fixture-response-hop': 'must-not-forward',
            'keep-alive': 'timeout=5',
            trailer: 'x-fixture-trailer',
            ...(gzip ? { 'content-encoding': 'gzip' } : {}),
          });
          const bytes = gzip ? zlib.gzipSync(payload) : Buffer.from(payload);
          const middle = Math.floor(bytes.length / 2);
          response.write(bytes.subarray(0, middle));
          response.addTrailers({ 'x-fixture-trailer': 'must-not-forward' });
          response.end(bytes.subarray(middle));
        });
      });
      const proxy = await fixture(upstream);
      const requestBody = JSON.stringify({ fixture: true });
      const result = await post(`${proxy.url}/v1internal:loadCodeAssist?fixture=1`, requestBody, chunkedRequest);

      expect(result.status).toBe(203);
      expect(result.headers['content-type']).toBe('application/json; charset=utf-8');
      expect(result.headers['transfer-encoding']).toBeUndefined();
      expect(result.headers['content-encoding']).toBeUndefined();
      expect(result.headers['x-fixture-response-hop']).toBeUndefined();
      expect(result.headers['keep-alive']).toBeUndefined();
      expect(result.headers.trailer).toBeUndefined();
      expect(result.headers['content-length']).toBe(String(result.body.length));
      expect(JSON.parse(result.body.toString('utf8'))).toEqual({
        message: 'Türkçe metadata ✓',
        endpoint: `${proxy.url}/v1internal:generateContent`,
        alternate: `${proxy.url}/v1internal:loadCodeAssist`,
        publicEndpoint: `${proxy.url}/v1beta/models`,
      });
      expect(observed).toHaveLength(1);
      expect(observed[0]).toMatchObject({
        path: '/v1internal:loadCodeAssist?fixture=1',
        headers: { authorization: 'Bearer forwarding-fixture-token', host: 'daily-cloudcode-pa.googleapis.com' },
        body: requestBody,
      });
      expect(observed[0].headers['accept-encoding']).toBeUndefined();
      expect(observed[0].headers['transfer-encoding']).toBeUndefined();
      expect(observed[0].headers['x-fixture-request-hop']).toBeUndefined();
      expect(observed[0].headers['content-length']).toBe(String(Buffer.byteLength(requestBody)));
      expect(proxy.forwarded).toHaveLength(1);
      expect(proxy.forwarded[0].target).toBe(
        'https://daily-cloudcode-pa.googleapis.com/v1internal:loadCodeAssist?fixture=1',
      );
      expect(proxy.forwarded[0].headers.connection).toBeUndefined();
    },
  );
});

describe('proxy.ts parity: fail-closed identity, GET /v1beta/models, and Cloud Code forwarding', () => {
  it('fails closed without forwarding to Google for unmatched custom-*, disabled models, and owned MODEL_PLACEHOLDER_M* selectors', async () => {
    const upstream = await serve((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"shouldNotReachGoogle":true}');
    });
    const proxy = await fixture(upstream, false, undefined, undefined, [
      {
        name: 'models/disabled-one',
        displayName: 'Disabled One',
        provider: 'openai',
        apiUrl: `${upstream}/v1/chat/completions`,
        apiKey: '',
        enabled: false,
      },
    ]);
    // Write an owned placeholder identity record for an orphaned placeholder.
    fs.writeFileSync(
      path.join(proxy.directory, 'custom_model_identities.json'),
      JSON.stringify({ version: 1, reserved: [], assignments: { 'models/orphaned-custom': 412 } }),
    );

    const targets = [
      { method: 'POST', path: '/v1beta/models/custom-does-not-exist:generateContent', body: '{"contents":[]}' },
      { method: 'POST', path: '/v1/models/MODEL_PLACEHOLDER_M412:streamGenerateContent?alt=sse', body: '{"contents":[]}' },
      { method: 'POST', path: '/v1beta/models/custom-does-not-exist:countTokens', body: '{"contents":[]}' },
      { method: 'POST', path: '/v1internal:countTokens', body: JSON.stringify({ model: 'MODEL_PLACEHOLDER_M412', request: { contents: [] } }) },
      { method: 'POST', path: '/v1internal:generateContent', body: JSON.stringify({ model: 'disabled-one', request: { contents: [] } }) },
      { method: 'GET', path: '/v1beta/models/custom-does-not-exist', body: undefined },
    ];
    for (const target of targets) {
      const res = await fetch(`${proxy.url}${target.path}`, {
        method: target.method,
        ...(target.body ? { body: target.body, headers: { 'Content-Type': 'application/json' } } : {}),
      });
      expect(res.status, target.path).toBeGreaterThanOrEqual(400);
      expect(res.status, target.path).toBeLessThan(500);
      const errJson = await res.json();
      expect(errJson.error?.code).toBe(res.status);
    }
    expect(proxy.forwarded).toHaveLength(0);
  });

  it('decodes chunked UTF-8 and handles pre-header timeouts on GET /v1beta/models with aligned fallback schema', async () => {
    const upstream = await serve((req, res) => {
      if (req.url === '/v1beta/models') {
        if (req.headers['x-force-timeout'] === '1') {
          // Hang before headers; proxy setTimeout must still abort cleanly without calling inside response callback.
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        const full = Buffer.from(JSON.stringify({ models: [{ name: 'models/native-utf8', displayName: 'Tiếng Việt ✓' }] }), 'utf8');
        // Split right inside a multi-byte UTF-8 sequence.
        const splitIdx = full.indexOf('✓') + 1;
        res.write(full.subarray(0, splitIdx));
        setTimeout(() => res.end(full.subarray(splitIdx)), 10);
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const proxy = await fixture(upstream, false, undefined, undefined, [
      {
        name: 'models/fb-custom',
        displayName: 'Fallback Custom',
        provider: 'openai',
        apiUrl: `${upstream}/v1/chat/completions`,
        apiKey: '',
      },
    ]);
    const okRes = await fetch(`${proxy.url}/v1beta/models`);
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { models: Record<string, unknown>[] };
    expect(okBody.models.some((m) => m.displayName === 'Tiếng Việt ✓')).toBe(true);
    const customEntry = okBody.models.find((m) => m.displayName === 'Fallback Custom')!;
    expect(customEntry.version).toBe('1.0');
    expect(Array.isArray(customEntry.supportedGenerationMethods)).toBe(true);
    expect(customEntry.supportedGenerationMethods).toContain('countTokens');
  });

  it('routes /v1internal:retrieveUserQuotaSummary via cloudCodeRouting and decompresses gzip/br/deflate Cloud Code responses', async () => {
    const upstream = await serve((req, res) => {
      if (req.url === '/v1internal:retrieveUserQuotaSummary') {
        const compressed = zlib.brotliCompressSync(JSON.stringify({ summary: 'alt-routed' }));
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Encoding': 'br' });
        res.end(compressed);
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{}');
    });
    const lookupCalls: string[] = [];
    const proxy = await fixture(upstream, true, async (_headers, bodyBuf) => {
      lookupCalls.push(bodyBuf.toString('utf8'));
      return { status: 200, body: { paidTier: { usesGcpTos: true } } };
    });
    const res = await fetch(`${proxy.url}/v1internal:retrieveUserQuotaSummary`, {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-quota-1', 'Content-Type': 'application/json' },
      body: JSON.stringify({ project: 'p1' }),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ summary: 'alt-routed' });
    expect(lookupCalls).toHaveLength(1);
    expect(proxy.forwarded[0].target).toBe('https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuotaSummary');
  });
});

describe('bounded buffering and stream error/abort resilience', () => {
  it('aborts buffered forwardToGoogle responses exceeding 16 MiB with HTTP 502', async () => {
    const chunk = Buffer.alloc(4 * 1024 * 1024, 0x61); // 4 MiB
    let chunksSent = 0;
    let serverClosed = false;
    const upstream = await serve((req, res) => {
      req.resume();
      req.socket.once('close', () => {
        serverClosed = true;
      });
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        const pump = () => {
          if (serverClosed || res.destroyed || res.writableEnded || chunksSent >= 20) {
            if (!res.destroyed && !res.writableEnded) res.end();
            return;
          }
          chunksSent++;
          const canContinue = res.write(chunk);
          if (canContinue) {
            setTimeout(pump, 10);
          } else {
            res.once('drain', () => setTimeout(pump, 10));
          }
        };
        pump();
      });
    });
    const proxy = await fixture(upstream);
    const result = await post(`${proxy.url}/v1internal:loadCodeAssist`, '{}', false);
    expect(result.status).toBe(502);
    expect(JSON.parse(result.body.toString('utf8')).error?.message).toContain('buffer limit');
    expect(chunksSent).toBeLessThan(20);
  });

  it('aborts gzip-compressed buffered forwardToGoogle responses whose decompressed body exceeds 16 MiB with HTTP 502', async () => {
    const oversizedPlaintext = Buffer.alloc(17 * 1024 * 1024, 0x61); // 17 MiB > 16 MiB
    const compressedBomb = zlib.gzipSync(oversizedPlaintext);
    expect(compressedBomb.length).toBeLessThan(1024 * 1024); // Small wire size (< 1 MiB)
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Encoding': 'gzip',
        });
        res.end(compressedBomb);
      });
    });
    const proxy = await fixture(upstream);
    const result = await post(`${proxy.url}/v1internal:loadCodeAssist`, '{}', false);
    expect(result.status).toBe(502);
    expect(JSON.parse(result.body.toString('utf8')).error?.message).toContain('buffer limit');
  });

  it('returns HTTP 502 cleanly when buffered or piped upstream proxyRes emits error or aborted', async () => {
    let mode: 'buffered-reset' | 'piped-reset' | 'ok' = 'buffered-reset';
    const upstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        if (mode === 'ok') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end('{"ok":true}');
          return;
        }
        res.writeHead(200, {
          'Content-Type': mode === 'buffered-reset' ? 'application/json' : 'text/event-stream',
        });
        res.write(mode === 'buffered-reset' ? '{"partial":' : 'data: {"partial":true}\n\n');
        setTimeout(() => {
          res.socket?.destroy();
        }, 10);
      });
    });
    const proxy = await fixture(upstream);

    // 1. Buffered path (shouldBufferAndModify = true) returns clean HTTP 502
    mode = 'buffered-reset';
    const bufferedResult = await post(`${proxy.url}/v1internal:loadCodeAssist`, '{}', false);
    expect(bufferedResult.status).toBe(502);

    // 2. Streaming pipe path (else proxyRes.pipe(res)) destroys response cleanly on mid-stream reset without hanging
    mode = 'piped-reset';
    const pipedOutcome = await new Promise<{ status: number; interrupted: boolean; timedOut: boolean }>((resolve) => {
      let settled = false;
      const done = (outcome: { status: number; interrupted: boolean; timedOut: boolean }) => {
        if (settled) return;
        settled = true;
        resolve(outcome);
      };
      const req = http.request(
        `${proxy.url}/v1beta/models/gemini-2.5-flash:streamGenerateContent`,
        { method: 'POST', headers: { 'content-type': 'application/json' } },
        (response) => {
          const status = response.statusCode || 0;
          response.resume();
          response.once('error', () => done({ status, interrupted: true, timedOut: false }));
          response.once('aborted', () => done({ status, interrupted: true, timedOut: false }));
          response.once('close', () => done({ status, interrupted: !response.complete, timedOut: false }));
          response.once('end', () => done({ status, interrupted: false, timedOut: false }));
        },
      );
      req.setTimeout(2000, () => {
        req.destroy();
        done({ status: 0, interrupted: false, timedOut: true });
      });
      req.on('error', () => done({ status: 0, interrupted: true, timedOut: false }));
      req.end('{}');
    });
    expect(pipedOutcome.timedOut).toBe(false);
    expect(pipedOutcome.status).toBe(200);
    expect(pipedOutcome.interrupted).toBe(true);

    // Proxy stays healthy after both failures
    mode = 'ok';
    const recovery = await post(`${proxy.url}/v1internal:loadCodeAssist`, '{}', false);
    expect(recovery.status).toBe(200);
  });

  it('bounds /GetAvailableModels upstream buffer and returns 502 on lsRes error or lsReq timeout', async () => {
    let lsMode: 'overflow' | 'abort' | 'timeout' = 'overflow';
    let activeLsReq: http.ClientRequest | undefined;
    const observedTimeouts: number[] = [];
    const chunk = Buffer.alloc(4 * 1024 * 1024, 0x62);
    let chunksSent = 0;
    let lsClosed = false;

    const lsServer = await serve((req, res) => {
      req.resume();
      req.socket.once('close', () => {
        lsClosed = true;
      });
      req.on('end', () => {
        if (lsMode === 'overflow') {
          res.writeHead(200, { 'Content-Type': 'application/grpc-web+proto' });
          const pump = () => {
            if (lsClosed || res.destroyed || res.writableEnded || chunksSent >= 20) {
              if (!res.destroyed && !res.writableEnded) res.end();
              return;
            }
            chunksSent++;
            const canContinue = res.write(chunk);
            if (canContinue) {
              setTimeout(pump, 10);
            } else {
              res.once('drain', () => setTimeout(pump, 10));
            }
          };
          pump();
        } else if (lsMode === 'abort') {
          res.writeHead(200, { 'Content-Type': 'application/grpc-web+proto' });
          res.write(Buffer.from([0, 0, 0, 0, 10, 1, 2]));
          setTimeout(() => {
            res.socket?.destroy();
          }, 10);
        } else {
          // Hang until timeout event triggers on lsReq
          setTimeout(() => {
            activeLsReq?.emit('timeout');
          }, 10);
        }
      });
    });

    const lsPort = Number(new URL(lsServer).port);
    const proxy = await fixture(lsServer, false, undefined, undefined, [], (req, options) => {
      if (String(options.path || '').includes('GetAvailableModels')) {
        activeLsReq = req;
        const origSetTimeout = req.setTimeout.bind(req);
        req.setTimeout = ((msecs: number, cb?: () => void) => {
          observedTimeouts.push(msecs);
          return origSetTimeout(msecs, cb);
        }) as typeof req.setTimeout;
      }
    });
    proxy.setLanguageServerPortResolver(() => lsPort);
    const targetUrl = `${lsServer}/exa.language_server_pb.LanguageServerService/GetAvailableModels`;
    const gavUrl = `${proxy.url}/GetAvailableModels?ls=${encodeURIComponent(targetUrl)}`;

    // 1. >16 MiB buffer limit -> 502
    lsMode = 'overflow';
    const overflowRes = await post(gavUrl, Buffer.from([0, 0, 0, 0, 0]).toString(), false);
    expect(overflowRes.status).toBe(502);
    expect(chunksSent).toBeLessThan(20);

    // 2. lsRes mid-stream abort -> 502
    lsMode = 'abort';
    const abortRes = await post(gavUrl, Buffer.from([0, 0, 0, 0, 0]).toString(), false);
    expect(abortRes.status).toBe(502);

    // 3. lsReq timeout (30s configured) -> clean 504/502 without hanging
    lsMode = 'timeout';
    const timeoutRes = await post(gavUrl, Buffer.from([0, 0, 0, 0, 0]).toString(), false);
    expect(observedTimeouts).toContain(30_000);
    expect([502, 504]).toContain(timeoutRes.status);
  });

  it('forwards allowlisted auth and CSRF headers on /GetAvailableModels to verified loopback LS', async () => {
    const receivedHeaders: http.IncomingHttpHeaders[] = [];
    const lsServer = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        receivedHeaders.push({ ...req.headers });
        res.writeHead(200, { 'Content-Type': 'application/grpc-web+proto' });
        res.end(Buffer.from([0x80, 0, 0, 0, 0]));
      });
    });
    const lsPort = Number(new URL(lsServer).port);
    const proxy = await fixture(lsServer);
    proxy.setLanguageServerPortResolver(() => lsPort);

    const targetUrl = `${lsServer}/exa.language_server_pb.LanguageServerService/GetAvailableModels`;
    const response = await new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
      const req = http.request(
        `${proxy.url}/GetAvailableModels?ls=${encodeURIComponent(targetUrl)}`,
        {
          method: 'POST',
          headers: {
            authorization: 'Bearer ls-secret-token',
            'x-codeium-csrf-token': 'csrf-token-value',
            'connect-protocol-version': '1',
            'content-type': 'application/connect+proto',
            connection: 'close, x-fixture-request-hop',
            'x-fixture-request-hop': 'must-not-forward',
            'keep-alive': 'timeout=5',
            'x-unexpected-header': 'must-not-forward',
            cookie: 'session=must-not-forward',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('error', reject);
          res.on('end', () => resolve({ status: res.statusCode || 0, body: Buffer.concat(chunks) }));
        },
      );
      req.on('error', reject);
      req.end(Buffer.from([0, 0, 0, 0, 0]));
    });

    expect(response.status).toBe(200);
    expect(receivedHeaders).toHaveLength(1);
    expect(receivedHeaders[0].authorization).toBe('Bearer ls-secret-token');
    expect(receivedHeaders[0]['x-codeium-csrf-token']).toBe('csrf-token-value');
    expect(receivedHeaders[0]['connect-protocol-version']).toBe('1');
    expect(receivedHeaders[0]['content-type']).toBe('application/connect+proto');
    expect(receivedHeaders[0]['x-fixture-request-hop']).toBeUndefined();
    expect(receivedHeaders[0]['keep-alive']).toBeUndefined();
    expect(receivedHeaders[0]['x-unexpected-header']).toBeUndefined();
    expect(receivedHeaders[0].cookie).toBeUndefined();
  });
});

describe('Google Gemini continuationToken and string thinkingLevel forwarding (REQ-C3 / INV-06)', () => {
  it('preserves candidate.continuationToken in mapGoogleChunkToGemini on populated, finish-only, and token-only chunks', () => {
    const populated = mapGoogleChunkToGemini(
      {
        candidates: [
          {
            content: { role: 'model', parts: [{ text: 'Partial answer' }] },
            index: 0,
            continuationToken: 'cont-token-populated-1',
            safetyRatings: [{ category: 'HARM_CATEGORY_HATE_SPEECH', probability: 'NEGLIGIBLE' }],
          },
        ],
        modelVersion: 'gemini-4-neon',
      },
      'gemini-4-neon',
    );
    expect(populated).toEqual({
      content: { role: 'model', parts: [{ text: 'Partial answer' }] },
      finishReason: 'OTHER',
      index: 0,
      continuationToken: 'cont-token-populated-1',
      safetyRatings: [{ category: 'HARM_CATEGORY_HATE_SPEECH', probability: 'NEGLIGIBLE' }],
      modelVersion: 'gemini-4-neon',
    });

    const finishOnlyContinuation = mapGoogleChunkToGemini(
      {
        candidates: [
          {
            content: { role: 'model', parts: [] },
            finishReason: 'CONTINUATION',
            index: 0,
            continuationToken: 'cont-token-finish-2',
          },
        ],
        usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, totalTokenCount: 20 },
      },
      'gemini-4-neon',
    );
    expect(finishOnlyContinuation).toEqual({
      content: { parts: [], role: 'model' },
      finishReason: 'CONTINUATION',
      index: 0,
      continuationToken: 'cont-token-finish-2',
      usageMetadata: { promptTokenCount: 12, candidatesTokenCount: 8, totalTokenCount: 20 },
    });

    const finishOnlyWithoutContent = mapGoogleChunkToGemini(
      {
        candidates: [
          {
            finishReason: 'STOP',
            index: 1,
            continuationToken: 'cont-token-stop-3',
          },
        ],
      },
      'gemini-4-neon',
    );
    expect(finishOnlyWithoutContent).toEqual({
      content: { parts: [], role: 'model' },
      finishReason: 'STOP',
      index: 1,
      continuationToken: 'cont-token-stop-3',
    });

    const tokenOnly = mapGoogleChunkToGemini(
      {
        candidates: [{ continuationToken: 'cont-token-only-4' }],
      },
      'gemini-4-neon',
    );
    expect(tokenOnly).toEqual({
      content: { parts: [], role: 'model' },
      index: 0,
      continuationToken: 'cont-token-only-4',
    });

    const withoutToken = mapGoogleChunkToGemini(
      {
        candidates: [{ content: { role: 'model', parts: [{ text: 'Plain' }] }, finishReason: 'STOP' }],
      },
      'gemini-4-neon',
    );
    expect(withoutToken).not.toBeNull();
    expect(withoutToken).not.toHaveProperty('continuationToken');
  });

  it('forwards string thinkingLevel and streams candidate.continuationToken through the desktop HTTP proxy', async () => {
    const receivedBodies: Record<string, unknown>[] = [];
    const upstream = await serve((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        receivedBodies.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write(
          `data: ${JSON.stringify({
            candidates: [
              {
                content: { role: 'model', parts: [{ text: 'Step one' }] },
                index: 0,
                continuationToken: 'wire-cont-1',
              },
            ],
          })}\n\n`,
        );
        res.end(
          `data: ${JSON.stringify({
            candidates: [
              {
                content: { role: 'model', parts: [] },
                finishReason: 'CONTINUATION',
                index: 0,
                continuationToken: 'wire-cont-2',
              },
            ],
            usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4, totalTokenCount: 14 },
          })}\n\n`,
        );
      });
    });

    const modelName = 'models/google-gemini-4-neon-fixture';
    const proxy = await fixture(upstream, false, undefined, undefined, [
      {
        name: modelName,
        displayName: 'Gemini 4 Neon Fixture',
        description: '',
        provider: 'google',
        apiFormat: 'google',
        apiKey: 'local-fixture-key',
        encrypted: true,
        apiUrl: `${upstream}/v1beta`,
        externalModelName: 'gemini-4-neon',
        reasoningEffort: 'xhigh',
        maxRetries: 0,
      },
    ]);

    const response = await post(
      `${proxy.url}/v1beta/${modelName}:streamGenerateContent?alt=sse`,
      JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Continue analysis.' }] }] }),
      false,
    );
    expect(response.status).toBe(200);
    expect(receivedBodies).toHaveLength(1);
    const generationConfig = receivedBodies[0].generationConfig;
    expect(generationConfig).toEqual({ thinkingConfig: { thinkingLevel: 'XHIGH' } });

    const events = response.body
      .toString('utf8')
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)));
    expect(events).toHaveLength(2);
    expect(events[0].candidates[0].continuationToken).toBe('wire-cont-1');
    expect(events[1].candidates[0].finishReason).toBe('CONTINUATION');
    expect(events[1].candidates[0].continuationToken).toBe('wire-cont-2');
  });
});

describe('Personal Gemini API keys and /v1|v1beta/models proxy hygiene', () => {
  it.each([
    { route: '/v1beta/models', status: 401, encoding: undefined },
    { route: '/v1/models?key=fixture-query-key', status: 403, encoding: 'gzip' },
  ])('preserves upstream HTTP $status and wire bytes on GET $route', async ({ route, status, encoding }) => {
    const contentType = 'application/json; charset=utf-8';
    const payload = Buffer.from(JSON.stringify({ error: { code: status, message: 'Key rejected' } }));
    const wireBody = encoding ? zlib.gzipSync(payload) : payload;
    const upstream = await serve((_req, res) => {
      res.writeHead(status, {
        'Content-Type': contentType,
        ...(encoding ? { 'Content-Encoding': encoding } : {}),
      });
      res.end(wireBody);
    });
    const proxy = await fixture(upstream);
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const request = http.get(`${proxy.url}${route}`, { headers: { 'x-goog-api-key': 'fixture-header-key' } }, resolve);
      request.setTimeout(3000, () => request.destroy(new Error('Models fixture timed out')));
      request.on('error', reject);
    });
    const chunks: Buffer[] = [];
    for await (const chunk of response) chunks.push(Buffer.from(chunk));
    expect(response.statusCode).toBe(status);
    expect(response.headers['content-type']).toBe(contentType);
    expect(response.headers['content-encoding']).toBe(encoding);
    expect(Buffer.concat(chunks)).toEqual(wireBody);
  });

  it('bypasses custom-model hijacking and 404 reservation on /v1beta/models/<native> when x-goog-api-key or ?key= is present', async () => {
    const customHits: string[] = [];
    const customUpstream = await serve((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        customHits.push(`${req.url || ''}:${Buffer.concat(chunks).toString('utf8')}`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'from-custom' }, finish_reason: 'stop' }] }));
      });
    });

    const googleHits: string[] = [];
    const googleUpstream = await serve((req, res) => {
      req.resume();
      req.on('end', () => {
        googleHits.push(`${req.method} ${req.url || ''}`);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        if (req.method === 'GET' && /^\/v1beta\/models(?:\?|$)/.test(req.url || '')) {
          res.end(JSON.stringify({ models: [{ name: 'models/gemini-2.5-pro', displayName: 'Native Gemini 2.5 Pro' }] }));
          return;
        }
        if (req.method === 'GET') {
          res.end(JSON.stringify({ name: 'models/gemini-2.5-pro', displayName: 'Native Gemini Metadata' }));
          return;
        }
        if ((req.url || '').includes(':countTokens')) {
          res.end(JSON.stringify({ totalTokens: 99 }));
          return;
        }
        res.end(JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'from-google' }] } }] }));
      });
    });

    const proxy = await fixture(googleUpstream, false, undefined, undefined, [
      {
        name: 'models/gemini-2.5-pro',
        displayName: 'Colliding Enabled Custom',
        description: '',
        provider: 'openai',
        apiKey: 'local-key',
        encrypted: true,
        apiUrl: customUpstream,
        externalModelName: 'colliding-pro',
        enabled: true,
        maxRetries: 0,
      },
      {
        name: 'models/gemini-2.5-flash',
        displayName: 'Colliding Disabled Custom',
        description: '',
        provider: 'openai',
        apiKey: 'local-key',
        encrypted: true,
        apiUrl: customUpstream,
        externalModelName: 'colliding-flash',
        enabled: false,
        maxRetries: 0,
      },
      {
        name: 'models/custom-abc123',
        displayName: 'Explicit Custom Placeholder',
        description: '',
        provider: 'openai',
        apiKey: 'local-key',
        encrypted: true,
        apiUrl: customUpstream,
        externalModelName: 'explicit-custom',
        enabled: true,
        maxRetries: 0,
      },
    ]);

    // 1. POST /v1beta/models/gemini-2.5-pro:generateContent with real x-goog-api-key -> forwards to Google
    const genEnabled = await fetch(`${proxy.url}/v1beta/models/gemini-2.5-pro:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIzaSyRealKey123' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
    });
    expect(genEnabled.status).toBe(200);
    expect(await genEnabled.text()).toContain('from-google');
    expect(customHits).toHaveLength(0);

    // 1b. Query param ?key= also bypasses custom-model hijacking
    const genQueryKey = await fetch(`${proxy.url}/v1beta/models/gemini-2.5-pro:streamGenerateContent?key=AIzaSyRealKey123`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
    });
    expect(genQueryKey.status).toBe(200);
    expect(await genQueryKey.text()).toContain('from-google');
    expect(customHits).toHaveLength(0);

    // 2. POST /v1beta/models/gemini-2.5-flash:generateContent (disabled) with x-goog-api-key -> forwards to Google, NOT 404
    const genDisabled = await fetch(`${proxy.url}/v1beta/models/gemini-2.5-flash:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIzaSyRealKey123' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
    });
    expect(genDisabled.status).toBe(200);
    expect(await genDisabled.text()).toContain('from-google');

    // 2b. countTokens and single-model GET with x-goog-api-key -> forwards to Google, NOT 404 / custom metadata
    const countDisabled = await fetch(`${proxy.url}/v1beta/models/gemini-2.5-flash:countTokens`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIzaSyRealKey123' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
    });
    expect(countDisabled.status).toBe(200);
    expect(await countDisabled.json()).toEqual({ totalTokens: 99 });

    const singleGet = await fetch(`${proxy.url}/v1beta/models/gemini-2.5-pro`, {
      headers: { 'x-goog-api-key': 'AIzaSyRealKey123' },
    });
    expect(singleGet.status).toBe(200);
    expect(await singleGet.json()).toEqual({ name: 'models/gemini-2.5-pro', displayName: 'Native Gemini Metadata' });

    // 3. GET /v1beta/models with x-goog-api-key on upstream 200 -> does NOT prepend custom models
    const listRes = await fetch(`${proxy.url}/v1beta/models`, {
      headers: { 'x-goog-api-key': 'AIzaSyRealKey123' },
    });
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toEqual({
      models: [{ name: 'models/gemini-2.5-pro', displayName: 'Native Gemini 2.5 Pro' }],
    });

    // 4. POST /v1beta/models/custom-abc123:generateContent even with x-goog-api-key -> still routes to custom model
    const explicitCustom = await fetch(`${proxy.url}/v1beta/models/custom-abc123:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'AIzaSyRealKey123' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
    });
    expect(explicitCustom.status).toBe(200);
    expect(await explicitCustom.text()).toContain('from-custom');
    expect(customHits).toHaveLength(1);

    // 5. Legacy custgrav-zero-patch-local sentinel still routes to custom model and injects custom models into list
    const sentinelGen = await fetch(`${proxy.url}/v1beta/models/gemini-2.5-pro:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': 'custgrav-zero-patch-local' },
      body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }),
    });
    expect(sentinelGen.status).toBe(200);
    expect(await sentinelGen.text()).toContain('from-custom');
    expect(customHits).toHaveLength(2);

    const sentinelList = await fetch(`${proxy.url}/v1beta/models`, {
      headers: { 'x-goog-api-key': 'custgrav-zero-patch-local' },
    });
    expect(sentinelList.status).toBe(200);
    expect(await sentinelList.json()).toMatchObject({
      models: expect.arrayContaining([expect.objectContaining({ displayName: 'Explicit Custom Placeholder' })]),
    });
    expect(googleHits.length).toBeGreaterThanOrEqual(7);
  });
});
