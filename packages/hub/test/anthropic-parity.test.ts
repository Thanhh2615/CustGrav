/**
 * Unit tests for GatewayMessagesAdapter header parity (Task D2) and
 * AnthropicAdapter parity with Desktop Proxy (Task D4).
 */
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { OpenAIMessage } from '../src/mapper.js';
import {
  AnthropicAdapter,
  ANTHROPIC_COMPAT_OPT_OUT_MAX,
  clearAnthropicCompatOptOuts,
} from '../src/adapters/anthropic.js';
import { GatewayMessagesAdapter } from '../src/adapters/gateway-messages.js';

class InspectableGatewayMessagesAdapter extends GatewayMessagesAdapter {
  inspectHeaders(config?: Record<string, unknown>): Record<string, string> {
    return this.buildHeaders(config);
  }
}

class InspectableAnthropicAdapter extends AnthropicAdapter {
  inspectBuildRequest(
    model: string,
    messages: OpenAIMessage[],
    tools?: Record<string, unknown>,
    config?: Record<string, unknown>,
  ): Record<string, unknown> {
    return this.buildRequest(model, messages, tools, config);
  }

  inspectConvertMessages(messages: OpenAIMessage[]): unknown[] {
    return this.convertMessages(messages);
  }

  inspectThinkingBudget(maxTokens: number, config?: Record<string, unknown>): number | null {
    return this.thinkingBudget(maxTokens, config);
  }
}

class MockStreamAnthropicAdapter extends AnthropicAdapter {
  private readonly responder: () => Promise<Response>;

  constructor(responder: () => Promise<Response>) {
    super('https://api.anthropic.com/v1', 'test-key');
    this.responder = responder;
  }

  protected override fetchResponse(): Promise<Response> {
    return this.responder();
  }
}

function sseResponse(chunks: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

async function startMockServer(
  handler: (req: http.IncomingMessage, body: Record<string, unknown>, attempt: number) => {
    status: number;
    contentType?: string;
    body: string;
  },
): Promise<{
  baseUrl: string;
  bodies: Array<Record<string, unknown>>;
  headers: http.IncomingHttpHeaders[];
  close: () => Promise<void>;
}> {
  const bodies: Array<Record<string, unknown>> = [];
  const headers: http.IncomingHttpHeaders[] = [];
  const server = http.createServer((req, res) => {
    const rawChunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => rawChunks.push(chunk));
    req.on('end', () => {
      const parsed: unknown = JSON.parse(Buffer.concat(rawChunks).toString('utf8'));
      const record = parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? Object.fromEntries(Object.entries(parsed))
        : {};
      bodies.push(record);
      headers.push(req.headers);
      const reply = handler(req, record, bodies.length);
      res.writeHead(reply.status, { 'content-type': reply.contentType ?? 'application/json' });
      res.end(reply.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    bodies,
    headers,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

const OK_SSE =
  'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n' +
  'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":1}}\n\n' +
  'data: {"type":"message_stop"}\n\n';

function asProp(obj: unknown, key: string): unknown {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return undefined;
  return Reflect.get(obj, key);
}

function asArrayItem(value: unknown, index: number): unknown {
  return Array.isArray(value) ? value[index] : undefined;
}

beforeEach(() => {
  clearAnthropicCompatOptOuts();
});

// ─── Task D2: GatewayMessagesAdapter anthropic-version header ───────────

test('D2-1: GatewayMessagesAdapter.buildHeaders includes anthropic-version 2023-06-01 (gw_02)', () => {
  const adapter = new InspectableGatewayMessagesAdapter('https://opencode.ai/zen/go/v1', 'sek', 'opencode-go');
  const headers = adapter.inspectHeaders({ providerOptions: { sessionId: 'sess-d2' } });
  assert.equal(headers['anthropic-version'], '2023-06-01');
  assert.equal(headers['Content-Type'], 'application/json');
  assert.equal(headers['Authorization'], 'Bearer sek');
  assert.equal(headers['x-opencode-session'], 'sess-d2');
  assert.equal(headers['User-Agent'], 'custgrav-gateway/1.0.0');
  assert.equal(headers['x-api-key'], undefined);

  const fallbackHeaders = adapter.inspectHeaders();
  assert.equal(fallbackHeaders['anthropic-version'], '2023-06-01');
  assert.ok(fallbackHeaders['x-opencode-session'].length > 0);
});

test('D2-2: GatewayMessagesAdapter.stream sends anthropic-version header over HTTP', async () => {
  const mock = await startMockServer(() => ({
    status: 200,
    contentType: 'text/event-stream',
    body: OK_SSE,
  }));
  try {
    const adapter = new GatewayMessagesAdapter(mock.baseUrl, 'sek', 'opencode-go');
    const chunks = [];
    for await (const chunk of adapter.stream('claude-sonnet-4-6', [{ role: 'user', content: 'hi' }])) {
      chunks.push(chunk);
    }
    assert.equal(mock.headers[0]['anthropic-version'], '2023-06-01');
    assert.equal(mock.headers[0]['authorization'], 'Bearer sek');
    assert.equal(mock.headers[0]['x-api-key'], undefined);
    assert.ok(chunks.some((c) => c.type === 'text' && c.content === 'ok'));
  } finally {
    await mock.close();
  }
});

// ─── Task D4: Per-block signature_delta buffering & redacted_thinking ───

test('D4-1: buffers split and interleaved signature_delta per block index and flushes on content_block_stop', async () => {
  const adapter = new MockStreamAnthropicAdapter(async () =>
    sseResponse([
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"first ","signature":"s0-"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"thought"}}\n\n',
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"redacted_thinking","data":"enc_blob_1"}}\n\n',
      'data: {"type":"content_block_start","index":2,"content_block":{"type":"thinking","thinking":"second"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"aa"}}\n\n',
      'data: {"type":"content_block_delta","index":2,"delta":{"type":"signature_delta","signature":"s2-xx"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"bb"}}\n\n',
      'data: {"type":"content_block_delta","index":2,"delta":{"type":"signature_delta","signature":"yy"}}\n\n',
      'data: {"type":"content_block_stop","index":0}\n\n',
      'data: {"type":"content_block_stop","index":2}\n\n',
      'data: {"type":"content_block_start","index":3,"content_block":{"type":"text","text":"initial "}}\n\n',
      'data: {"type":"content_block_delta","index":3,"delta":{"type":"text_delta","text":"answer"}}\n\n',
      'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":12}}\n\n',
      'data: {"type":"message_stop"}\n\n',
    ]),
  );

  const chunks = [];
  for await (const c of adapter.stream('claude-sonnet-4-6', [{ role: 'user', content: 'hi' }])) {
    chunks.push(c);
  }
  const sigChunks = chunks.filter((c) => c.type === 'thought' && typeof asProp(c, 'thoughtSignature') === 'string');
  assert.deepEqual(
    sigChunks.map((c) => asProp(c, 'thoughtSignature')),
    ['s0-aabb', 's2-xxyy'],
  );
  const redactedChunks = chunks.filter((c) => c.type === 'thought' && typeof asProp(c, 'redactedThinking') === 'string');
  assert.deepEqual(
    redactedChunks.map((c) => asProp(c, 'redactedThinking')),
    ['enc_blob_1'],
  );
  assert.equal(
    chunks.filter((c) => c.type === 'text').map((c) => c.content).join(''),
    'initial answer',
  );
});

test('D4-2: safety-flushes unclosed signature_delta on message_delta/message_stop without duplicate emission', async () => {
  const adapter = new MockStreamAnthropicAdapter(async () =>
    sseResponse([
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"thinking","thinking":"t1"}}\n\n',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"t0"}}\n\n',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"signature_delta","signature":"sig-1"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig-0"}}\n\n',
      'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":5}}\n\n',
      'data: {"type":"message_stop"}\n\n',
    ]),
  );
  const chunks = [];
  for await (const c of adapter.stream('claude-sonnet-4-6', [{ role: 'user', content: 'hi' }])) {
    chunks.push(c);
  }
  const sigs = chunks
    .filter((c) => c.type === 'thought' && typeof asProp(c, 'thoughtSignature') === 'string')
    .map((c) => asProp(c, 'thoughtSignature'));
  assert.deepEqual(sigs, ['sig-0', 'sig-1']);
});

test('D4-3: convertMessages round-trips signed thinking and redacted_thinking while dropping unsigned or synthetic signatures', () => {
  const adapter = new InspectableAnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const signedToolMsg: OpenAIMessage = Object.assign(
    {
      role: 'assistant' as const,
      content: 'calling tool',
      reasoning_content: 'checked input',
      tool_calls: [{ id: 'toolu_1', type: 'function' as const, function: { name: 'lookup', arguments: '{"q":"a"}' } }],
    },
    { thoughtSignature: 'EqoBCgIYAhIMreal_signature_abc', redactedThinking: 'redacted_blob_xyz' },
  );
  const unsignedMsg: OpenAIMessage = {
    role: 'assistant',
    content: 'plain reply',
    reasoning_content: 'unsigned thought must not be sent',
  };
  const syntheticSigMsg: OpenAIMessage = Object.assign(
    { role: 'assistant' as const, content: 'synthetic reply', reasoning_content: 'fake' },
    { thoughtSignature: 'skip_thought_signature_validator' },
  );
  const syntheticPrefixMsg: OpenAIMessage = Object.assign(
    { role: 'assistant' as const, content: 'prefix reply', reasoning_content: 'fake2' },
    { thoughtSignature: Buffer.from('agym-sig-123', 'utf8').toString('base64') },
  );
  const multiBlockMsg: OpenAIMessage = Object.assign(
    { role: 'assistant' as const, content: 'done' },
    {
      thinking_blocks: [
        { type: 'thinking', thinking: 'b1', signature: 'valid_sig_1' },
        { type: 'redacted_thinking', data: 'opaque_2' },
        { type: 'thinking', thinking: 'drop-unsigned', signature: '   ' },
      ],
    },
  );

  const converted = adapter.inspectConvertMessages([
    { role: 'user', content: 'start' },
    signedToolMsg,
    { role: 'tool', tool_call_id: 'toolu_1', content: 'ok' },
    unsignedMsg,
    syntheticSigMsg,
    syntheticPrefixMsg,
    multiBlockMsg,
  ]);

  assert.deepEqual(converted[1], {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'checked input', signature: 'EqoBCgIYAhIMreal_signature_abc' },
      { type: 'redacted_thinking', data: 'redacted_blob_xyz' },
      { type: 'text', text: 'calling tool' },
      { type: 'tool_use', id: 'toolu_1', name: 'lookup', input: { q: 'a' } },
    ],
  });
  assert.deepEqual(converted[3], { role: 'assistant', content: 'plain reply' });
  assert.deepEqual(converted[4], { role: 'assistant', content: 'synthetic reply' });
  assert.deepEqual(converted[5], { role: 'assistant', content: 'prefix reply' });
  assert.deepEqual(converted[6], {
    role: 'assistant',
    content: [
      { type: 'thinking', thinking: 'b1', signature: 'valid_sig_1' },
      { type: 'redacted_thinking', data: 'opaque_2' },
      { type: 'text', text: 'done' },
    ],
  });
});

// ─── Task D4: Default max_tokens, adaptive thinking, no-think/, budgets ─

test('D4-4: defaults max_tokens to 16000 and coerces numeric string maxTokens', () => {
  const adapter = new InspectableAnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const def = adapter.inspectBuildRequest('claude-sonnet-4-5', [{ role: 'user', content: 'hi' }]);
  assert.equal(def.max_tokens, 16000);

  const coerced = adapter.inspectBuildRequest(
    'claude-sonnet-4-5',
    [{ role: 'user', content: 'hi' }],
    undefined,
    { maxTokens: ' 8192 ' },
  );
  assert.equal(coerced.max_tokens, 8192);
});

test('D4-5: enables adaptive thinking + output_config.effort for Claude 4.6-4.9, 5.x, fable-5, haiku-5-5', () => {
  const adapter = new InspectableAnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const adaptiveModels = [
    'claude-opus-4-6',
    'claude-sonnet-4.7',
    'claude-opus-4-8',
    'claude-haiku-4-9',
    'claude-sonnet-5',
    'c2a/claude-sonnet-5-5-thinking',
    'haiku-5-5',
    'claude-haiku-5-5',
    'fable-5',
    'claude-fable-5-preview',
    'anthropic.claude-sonnet-4-6-v1:0',
  ];
  for (const model of adaptiveModels) {
    const body = adapter.inspectBuildRequest(model, [{ role: 'user', content: 'hi' }], undefined, {
      temperature: 0.7,
      topP: 0.9,
      topK: 40,
      providerOptions: { openai: { reasoningEffort: 'xhigh' } },
    });
    assert.deepEqual(body.thinking, { type: 'adaptive' }, model);
    assert.deepEqual(body.output_config, { effort: 'max' }, model);
    assert.equal(body.temperature, undefined, model);
    assert.equal(body.top_p, undefined, model);
    assert.equal(body.top_k, undefined, model);
  }

  const mappingCases: Array<[string, string]> = [
    ['minimal', 'low'],
    ['low', 'low'],
    ['medium', 'medium'],
    ['high', 'high'],
    ['xhigh', 'max'],
    ['max', 'max'],
    ['ultra', 'max'],
  ];
  for (const [input, expected] of mappingCases) {
    const body = adapter.inspectBuildRequest('claude-sonnet-5-5', [{ role: 'user', content: 'hi' }], undefined, {
      providerOptions: { openai: { reasoningEffort: input } },
    });
    assert.deepEqual(body.thinking, { type: 'adaptive' }, input);
    assert.deepEqual(body.output_config, { effort: expected }, input);
  }

  // effort === 'none' on adaptive model omits thinking and output_config.effort
  const noneBody = adapter.inspectBuildRequest('claude-sonnet-5-5', [{ role: 'user', content: 'hi' }], undefined, {
    compactionEffort: 'none',
    providerOptions: { openai: { reasoningEffort: 'none' } },
  });
  assert.equal(noneBody.thinking, undefined);
  assert.equal(noneBody.output_config, undefined);

  // no-think/ and nothink/ prefixes suppress effort-driven thinking
  for (const model of ['no-think/claude-sonnet-5-5', 'NO-THINK/fable-5', 'nothink/claude-opus-4-6', 'no-think/claude-sonnet-4-5']) {
    const body = adapter.inspectBuildRequest(model, [{ role: 'user', content: 'hi' }], undefined, {
      temperature: 0.4,
      providerOptions: { openai: { reasoningEffort: 'high' } },
    });
    assert.equal(body.thinking, undefined, model);
    assert.equal(body.output_config, undefined, model);
    assert.equal(body.temperature, 0.4, model);
  }
});

test('D4-6: legacy models allow xhigh/max/ultra budgets > 8192 and honor explicit thinkingBudget', () => {
  const adapter = new InspectableAnthropicAdapter('https://api.anthropic.com/v1', 'k');

  const xhigh = adapter.inspectBuildRequest('claude-sonnet-4-5', [{ role: 'user', content: 'hi' }], undefined, {
    maxTokens: 40000,
    providerOptions: { openai: { reasoningEffort: 'xhigh' } },
  });
  const maxBody = adapter.inspectBuildRequest('claude-3-7-sonnet', [{ role: 'user', content: 'hi' }], undefined, {
    maxTokens: 40000,
    providerOptions: { openai: { reasoningEffort: 'max' } },
  });
  const ultra = adapter.inspectBuildRequest('claude-opus-4-1', [{ role: 'user', content: 'hi' }], undefined, {
    maxTokens: 40000,
    providerOptions: { openai: { reasoningEffort: 'ultra' } },
  });
  assert.equal(asProp(xhigh.thinking, 'type'), 'enabled');
  assert.ok(Number(asProp(xhigh.thinking, 'budget_tokens')) > 8192);
  assert.equal(asProp(maxBody.thinking, 'budget_tokens'), 32768);
  assert.equal(asProp(ultra.thinking, 'budget_tokens'), 32768);

  // Explicit thinkingBudget overrides reasoningEffort (even on adaptive models)
  const explicit = adapter.inspectBuildRequest('claude-sonnet-5-5', [{ role: 'user', content: 'hi' }], undefined, {
    maxTokens: 16000,
    thinkingBudget: '6000',
    temperature: 0.5,
    providerOptions: { openai: { reasoningEffort: 'high' } },
  });
  assert.deepEqual(explicit.thinking, { type: 'enabled', budget_tokens: 6000 });
  assert.equal(explicit.output_config, undefined);
  assert.equal(explicit.temperature, undefined);

  // Explicit thinkingBudget inside thinkingConfig
  const nestedBudget = adapter.inspectBuildRequest('claude-sonnet-4-5', [{ role: 'user', content: 'hi' }], undefined, {
    maxTokens: 12000,
    thinkingConfig: { thinkingBudget: 5000 },
  });
  assert.deepEqual(nestedBudget.thinking, { type: 'enabled', budget_tokens: 5000 });

  // Explicit thinkingBudget: 0 disables thinking
  const disabled = adapter.inspectBuildRequest('claude-sonnet-4-5', [{ role: 'user', content: 'hi' }], undefined, {
    thinkingBudget: 0,
    temperature: 0.3,
  });
  assert.deepEqual(disabled.thinking, { type: 'disabled' });
  assert.equal(disabled.temperature, 0.3);

  // Invalid explicit thinkingBudget rejects
  assert.throws(
    () =>
      adapter.inspectBuildRequest('claude-sonnet-4-5', [{ role: 'user', content: 'hi' }], undefined, {
        maxTokens: 4096,
        thinkingBudget: 512,
      }),
    /thinkingBudget/,
  );
  assert.throws(
    () =>
      adapter.inspectBuildRequest('claude-sonnet-4-5', [{ role: 'user', content: 'hi' }], undefined, {
        maxTokens: 4096,
        thinkingBudget: 4096,
      }),
    /thinkingBudget/,
  );

  // Default 16000 max_tokens still yields > 8192 for xhigh
  const defaultBudget = adapter.inspectThinkingBudget(16000, { providerOptions: { openai: { reasoningEffort: 'xhigh' } } });
  assert.ok(defaultBudget !== null && defaultBudget > 8192 && defaultBudget < 16000);
});

// ─── Task D4: cache_control breakpoints & single-shot 400 retry ─────────

test('D4-7: places cache_control on static system block and last tool def without marking dynamic mid-conversation system blocks', () => {
  const adapter = new InspectableAnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const body = adapter.inspectBuildRequest(
    'claude-sonnet-4-6',
    [
      { role: 'system', content: 'Static policy A' },
      { role: 'user', content: 'turn 1' },
      { role: 'system', content: 'Dynamic reminder B' },
      { role: 'user', content: 'turn 2' },
    ],
    {
      read_file: { description: 'Read', parameters: { type: 'object', properties: {} } },
      write_file: { description: 'Write', parameters: { type: 'object', properties: {} } },
    },
  );
  assert.deepEqual(body.system, [
    { type: 'text', text: 'Static policy A', cache_control: { type: 'ephemeral' } },
    { type: 'text', text: 'Dynamic reminder B' },
  ]);
  assert.deepEqual(body.tools, [
    { name: 'read_file', description: 'Read', input_schema: { type: 'object', properties: {} } },
    {
      name: 'write_file',
      description: 'Write',
      input_schema: { type: 'object', properties: {} },
      cache_control: { type: 'ephemeral' },
    },
  ]);

  const skipped = adapter.inspectBuildRequest(
    'claude-sonnet-4-6',
    [{ role: 'system', content: 'Static' }, { role: 'user', content: 'hi' }],
    { read_file: { description: 'Read', parameters: { type: 'object' } } },
    { skipCacheControl: true },
  );
  assert.deepEqual(skipped.system, [{ type: 'text', text: 'Static' }]);
  assert.deepEqual(skipped.tools, [{ name: 'read_file', description: 'Read', input_schema: { type: 'object' } }]);
});

test('D4-8: single-shot 400 retry strips cache_control and stop_sequences and caches opt-out only post-2xx', async () => {
  const mock = await startMockServer((_req, _body, attempt) => {
    if (attempt === 1) {
      return { status: 400, body: JSON.stringify({ error: { message: 'Unknown field: cache_control' } }) };
    }
    if (attempt === 2) {
      return { status: 400, body: JSON.stringify({ error: { message: 'Unsupported parameter: stop_sequences' } }) };
    }
    return { status: 200, contentType: 'text/event-stream', body: OK_SSE };
  });
  try {
    const adapter = new GatewayMessagesAdapter(mock.baseUrl, 'sek', 'opencode-go');
    const tools = { ping: { description: 'Ping', parameters: { type: 'object' } } };
    const cfg = { stopSequences: ['END'] };
    const chunks = [];
    for await (const c of adapter.stream('claude-sonnet-4-6', [{ role: 'user', content: 'hi' }], tools, cfg, undefined, 'sys')) {
      chunks.push(c);
    }
    assert.equal(mock.bodies.length, 3);
    // Attempt 1 sent both cache_control and stop_sequences
    assert.equal(asProp(asArrayItem(mock.bodies[0].system, 0), 'cache_control') !== undefined, true);
    assert.deepEqual(mock.bodies[0].stop_sequences, ['END']);
    // Attempt 2 stripped cache_control, kept stop_sequences
    assert.equal(asProp(asArrayItem(mock.bodies[1].system, 0), 'cache_control'), undefined);
    assert.equal(asProp(asArrayItem(mock.bodies[1].tools, 0), 'cache_control'), undefined);
    assert.deepEqual(mock.bodies[1].stop_sequences, ['END']);
    // Attempt 3 stripped both
    assert.equal(asProp(asArrayItem(mock.bodies[2].system, 0), 'cache_control'), undefined);
    assert.equal(mock.bodies[2].stop_sequences, undefined);
    // GatewayMessagesAdapter headers stayed intact on every attempt
    for (const h of mock.headers) {
      assert.equal(h['anthropic-version'], '2023-06-01');
      assert.equal(h['authorization'], 'Bearer sek');
    }
    assert.ok(chunks.some((c) => c.type === 'text' && c.content === 'ok'));

    // Subsequent request after 2xx reuses cached opt-outs immediately (no extra 400s)
    for await (const _ of adapter.stream('claude-sonnet-4-6', [{ role: 'user', content: 'next' }], tools, cfg, undefined, 'sys')) {
      /* consume */
    }
    assert.equal(mock.bodies.length, 4);
    assert.equal(asProp(asArrayItem(mock.bodies[3].system, 0), 'cache_control'), undefined);
    assert.equal(asProp(asArrayItem(mock.bodies[3].tools, 0), 'cache_control'), undefined);
    assert.equal(mock.bodies[3].stop_sequences, undefined);
  } finally {
    await mock.close();
  }
});

test('D4-9: failed 400 retry does NOT persist opt-out (post-2xx-only) and fires at most once per flag', async () => {
  const mock = await startMockServer(() => ({
    status: 400,
    body: JSON.stringify({ error: { message: 'cache_control rejected permanently' } }),
  }));
  try {
    const adapter = new AnthropicAdapter(mock.baseUrl, 'k');
    await assert.rejects(async () => {
      for await (const _ of adapter.stream('claude-sonnet-4-6', [{ role: 'user', content: 'hi' }], undefined, undefined, undefined, 'sys')) {
        /* consume */
      }
    }, /API error 400/);
    assert.equal(mock.bodies.length, 2, 'must retry cache_control at most once');

    // Second request must still include cache_control because the retry never succeeded with 2xx
    await assert.rejects(async () => {
      for await (const _ of adapter.stream('claude-sonnet-4-6', [{ role: 'user', content: 'hi again' }], undefined, undefined, undefined, 'sys')) {
        /* consume */
      }
    }, /API error 400/);
    assert.equal(mock.bodies.length, 4);
    assert.deepEqual(asProp(asArrayItem(mock.bodies[2].system, 0), 'cache_control'), { type: 'ephemeral' });
  } finally {
    await mock.close();
  }
});

test('D4-10: does NOT retry stop_sequences on value-constraint 400 errors', async () => {
  const mock = await startMockServer(() => ({
    status: 400,
    body: JSON.stringify({ error: { message: 'stop_sequences must contain at most 4 items' } }),
  }));
  try {
    const adapter = new AnthropicAdapter(mock.baseUrl, 'k');
    await assert.rejects(async () => {
      for await (const _ of adapter.stream('claude-sonnet-4-6', [{ role: 'user', content: 'hi' }], undefined, {
        stopSequences: ['a', 'b', 'c', 'd', 'e'],
      })) {
        /* consume */
      }
    }, /API error 400/);
    assert.equal(mock.bodies.length, 1);
  } finally {
    await mock.close();
  }
});

// ─── Task D4: tool_choice forced mode thinking downgrade ────────────────

test('D4-11: downgrades forced tool_choice (any/tool/required/Gemini ANY) to auto when thinking is active', () => {
  const adapter = new InspectableAnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const tools = { search: { description: 'Search', parameters: { type: 'object' } } };

  const forcedWithAdaptive = adapter.inspectBuildRequest('claude-sonnet-5-5', [{ role: 'user', content: 'hi' }], tools, {
    toolChoice: { type: 'tool', name: 'search' },
    providerOptions: { openai: { reasoningEffort: 'high' } },
  });
  assert.deepEqual(forcedWithAdaptive.thinking, { type: 'adaptive' });
  assert.deepEqual(forcedWithAdaptive.tool_choice, { type: 'auto' });

  const anyWithLegacy = adapter.inspectBuildRequest('claude-sonnet-4-5', [{ role: 'user', content: 'hi' }], tools, {
    tool_choice: 'required',
    thinkingBudget: 2048,
  });
  assert.deepEqual(anyWithLegacy.thinking, { type: 'enabled', budget_tokens: 2048 });
  assert.deepEqual(anyWithLegacy.tool_choice, { type: 'auto' });

  const geminiAnyWithThinking = adapter.inspectBuildRequest('claude-sonnet-4-5', [{ role: 'user', content: 'hi' }], tools, {
    toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['search'] } },
    providerOptions: { openai: { reasoningEffort: 'medium' } },
  });
  assert.deepEqual(geminiAnyWithThinking.tool_choice, { type: 'auto' });

  // Without thinking, forced tool_choice is preserved verbatim
  const forcedNoThinking = adapter.inspectBuildRequest('claude-sonnet-5-5', [{ role: 'user', content: 'hi' }], tools, {
    toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['search'] } },
  });
  assert.deepEqual(forcedNoThinking.tool_choice, { type: 'tool', name: 'search' });

  // Compatible tool_choice 'none' stays untouched alongside thinking
  const noneWithThinking = adapter.inspectBuildRequest('claude-sonnet-5-5', [{ role: 'user', content: 'hi' }], tools, {
    toolChoice: 'none',
    providerOptions: { openai: { reasoningEffort: 'low' } },
  });
  assert.deepEqual(noneWithThinking.tool_choice, { type: 'none' });
});

// ─── Task D4: PDF document base64, is_error, and file:// rejection ──────

test('D4-12: maps PDF base64 data URLs to document blocks and preserves image base64 and HTTPS URLs', () => {
  const adapter = new InspectableAnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const converted = adapter.inspectConvertMessages([
    {
      role: 'user',
      content: [
        { type: 'text', text: 'summarize' },
        { type: 'image_url', image_url: { url: 'data:application/pdf;base64,JVBERi0xLjQ=\n' } },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgo=' } },
        { type: 'image_url', image_url: { url: 'https://example.com/spec.pdf' } },
        { type: 'image_url', image_url: { url: 'https://example.com/pic.png' } },
      ],
    },
  ]);

  assert.deepEqual(converted[0], {
    role: 'user',
    content: [
      { type: 'text', text: 'summarize' },
      { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0xLjQ=' } },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'iVBORw0KGgo=' } },
      { type: 'document', source: { type: 'url', url: 'https://example.com/spec.pdf' } },
      { type: 'image', source: { type: 'url', url: 'https://example.com/pic.png' } },
    ],
  });
});

test('D4-13: preserves is_error on tool_result blocks and supports structured tool_result media arrays', () => {
  const adapter = new InspectableAnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const errMsg: OpenAIMessage = Object.assign(
    { role: 'tool' as const, tool_call_id: 'c_err', content: 'Permission denied' },
    { is_error: true },
  );
  const okMsg: OpenAIMessage = { role: 'tool', tool_call_id: 'c_ok', content: 'done' };
  const mediaMsg: OpenAIMessage = Object.assign(
    {
      role: 'tool' as const,
      tool_call_id: 'c_pdf',
      content: [
        { type: 'text' as const, text: 'attached pdf' },
        { type: 'image_url' as const, image_url: { url: 'data:application/pdf;base64,JVBERi0=' } },
      ],
    },
    { isError: true },
  );

  const converted = adapter.inspectConvertMessages([errMsg, okMsg, mediaMsg]);
  assert.deepEqual(converted, [
    {
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'c_err', content: 'Permission denied', is_error: true },
        { type: 'tool_result', tool_use_id: 'c_ok', content: 'done' },
        {
          type: 'tool_result',
          tool_use_id: 'c_pdf',
          content: [
            { type: 'text', text: 'attached pdf' },
            { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' } },
          ],
          is_error: true,
        },
      ],
    },
  ]);
});

test('D4-14: safely rejects raw file:// URLs with status 400 and never echoes local path', () => {
  const adapter = new InspectableAnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const secretPath = 'file:///C:/Users/secret/private-key.png';
  const assertFileRejected = (messages: OpenAIMessage[]) => {
    assert.throws(
      () => adapter.inspectConvertMessages(messages),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.equal(asProp(err, 'status'), 400);
        assert.match(err.message, /file:\/\//i);
        assert.equal(err.message.includes('private-key'), false, 'must not leak local file path');
        return true;
      },
    );
  };

  assertFileRejected([{ role: 'user', content: [{ type: 'image_url', image_url: { url: secretPath } }] }]);
  assertFileRejected([
    {
      role: 'tool',
      tool_call_id: 't1',
      content: [{ type: 'image_url', image_url: { url: 'FILE:///tmp/private-key.pdf' } }],
    },
  ]);
  const docMsg: OpenAIMessage = Object.assign({ role: 'user' as const, content: [] }, {
    content: [{ type: 'document', source: { type: 'url', url: 'file:///etc/private-key.pdf' } }],
  });
  assertFileRejected([docMsg]);
});

test('D4-15: combined 400 strips both cache_control and stop_sequences in one retry, and LRU evicts beyond 256 entries', async () => {
  const mock = await startMockServer((_req, body) => {
    const firstSys = asArrayItem(body.system, 0);
    if (asProp(firstSys, 'cache_control') !== undefined || body.stop_sequences !== undefined) {
      return {
        status: 400,
        body: JSON.stringify({ error: { message: 'Unknown parameter: cache_control and stop_sequences are not supported' } }),
      };
    }
    return { status: 200, contentType: 'text/event-stream', body: OK_SSE };
  });
  try {
    const adapter = new InspectableAnthropicAdapter(mock.baseUrl, 'k');
    for await (const _ of adapter.stream(
      'model-0',
      [{ role: 'user', content: 'hi' }],
      undefined,
      { stopSequences: ['STOP'] },
      undefined,
      'sys',
    )) {
      /* consume */
    }
    assert.equal(mock.bodies.length, 2, 'combined 400 strips both fields in a single retry');
    assert.equal(asProp(asArrayItem(mock.bodies[1].system, 0), 'cache_control'), undefined);
    assert.equal(mock.bodies[1].stop_sequences, undefined);

    // Fill cache beyond ANTHROPIC_COMPAT_OPT_OUT_MAX (256) to verify oldest entry ('model-0') is evicted
    for (let i = 1; i <= ANTHROPIC_COMPAT_OPT_OUT_MAX; i += 1) {
      for await (const _ of adapter.stream(`model-${i}`, [{ role: 'user', content: 'hi' }], undefined, undefined, undefined, 'sys')) {
        /* consume */
      }
    }
    const rebuiltOldest = adapter.inspectBuildRequest('model-0', [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hi' },
    ]);
    assert.deepEqual(asProp(asArrayItem(rebuiltOldest.system, 0), 'cache_control'), { type: 'ephemeral' });

    const rebuiltNewest = adapter.inspectBuildRequest(`model-${ANTHROPIC_COMPAT_OPT_OUT_MAX}`, [
      { role: 'system', content: 'sys' },
      { role: 'user', content: 'hi' },
    ]);
    assert.equal(asProp(asArrayItem(rebuiltNewest.system, 0), 'cache_control'), undefined);
  } finally {
    await mock.close();
  }
});

test('D4-16: stream() preserves static system param alongside mid-conversation dynamic system messages and merges thought runs', async () => {
  const mock = await startMockServer(() => ({
    status: 200,
    contentType: 'text/event-stream',
    body: OK_SSE,
  }));
  try {
    const adapter = new AnthropicAdapter(mock.baseUrl, 'k');
    const history: OpenAIMessage[] = [
      { role: 'user', content: 'turn 1' },
      { role: 'system', content: 'mid-conversation rule' },
      { role: 'user', content: 'turn 2' },
    ];
    for await (const _ of adapter.stream('claude-sonnet-4-6', history, undefined, undefined, undefined, 'static prompt')) {
      /* consume */
    }
    assert.deepEqual(mock.bodies[0].system, [
      { type: 'text', text: 'static prompt', cache_control: { type: 'ephemeral' } },
      { type: 'text', text: 'mid-conversation rule' },
    ]);
  } finally {
    await mock.close();
  }

  // Also check explicit thinkingBudget still overrides no-think/ prefix, and adaptive works when maxTokens <= 1024
  const inspectable = new InspectableAnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const overrideNoThink = inspectable.inspectBuildRequest(
    'no-think/claude-sonnet-5-5',
    [{ role: 'user', content: 'hi' }],
    undefined,
    { maxTokens: 4096, thinkingBudget: 2048 },
  );
  assert.deepEqual(overrideNoThink.thinking, { type: 'enabled', budget_tokens: 2048 });

  const smallAdaptive = inspectable.inspectBuildRequest(
    'claude-sonnet-5-5',
    [{ role: 'user', content: 'hi' }],
    undefined,
    { maxTokens: 512, providerOptions: { openai: { reasoningEffort: 'low' } } },
  );
  assert.deepEqual(smallAdaptive.thinking, { type: 'adaptive' });
  assert.deepEqual(smallAdaptive.output_config, { effort: 'low' });

  // Stream pre-populated tool_use input replaced cleanly on first input_json_delta + [DONE] flush
  const toolAdapter = new MockStreamAnthropicAdapter(async () =>
    sseResponse([
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":"plan"}}\n\n',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"signature_delta","signature":"sig_done"}}\n\n',
      'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"tu_1","name":"run","input":{"old":true}}}\n\n',
      'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"cmd\\":\\"ls\\"}"}}\n\n',
      'data: [DONE]\n\n',
    ]),
  );
  const out = [];
  for await (const c of toolAdapter.stream('claude-sonnet-4-6', [{ role: 'user', content: 'hi' }])) {
    out.push(c);
  }
  assert.deepEqual(
    out.filter((c) => c.type === 'thought' && typeof asProp(c, 'thoughtSignature') === 'string').map((c) => asProp(c, 'thoughtSignature')),
    ['sig_done'],
  );
  const tc = out.find((c) => c.type === 'tool-call');
  assert.ok(tc);
  assert.deepEqual(tc.args, { cmd: 'ls' });

  // Assistant array content merges adjacent thought: true chunks into one signed thinking block
  const thoughtRunMsg: OpenAIMessage = Object.assign({ role: 'assistant' as const, content: [] }, {
    content: [
      { thought: true, text: 'part-1 ' },
      { thought: true, text: 'part-2' },
      { thought: true, text: '', thoughtSignature: 'sig_merged_1' },
      { thought: true, redactedThinking: 'redacted_mid' },
      { type: 'text', text: 'final reply' },
    ],
  });
  assert.deepEqual(inspectable.inspectConvertMessages([thoughtRunMsg]), [
    {
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'part-1 part-2', signature: 'sig_merged_1' },
        { type: 'redacted_thinking', data: 'redacted_mid' },
        { type: 'text', text: 'final reply' },
      ],
    },
  ]);
});

test('D4-17: DATA_URL_BASE64_PATTERN avoids ReDoS on repeated semicolons and parses multi-param PDF data URLs', () => {
  const adapter = new InspectableAnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const pathological = `data:image/png${';'.repeat(200)}notbase64`;
  const startMs = Date.now();
  const dropped = adapter.inspectConvertMessages([
    {
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: pathological } },
        { type: 'text', text: 'after' },
      ],
    },
  ]);
  const elapsedMs = Date.now() - startMs;
  assert.ok(elapsedMs < 200, `expected linear-time parse, took ${elapsedMs}ms`);
  assert.deepEqual(dropped, [{ role: 'user', content: [{ type: 'text', text: 'after' }] }]);

  const multiParamPdf = adapter.inspectConvertMessages([
    {
      role: 'user',
      content: [
        { type: 'image_url', image_url: { url: 'data:application/pdf;charset=utf-8;name=a.pdf;base64,JVBERi0=' } },
      ],
    },
  ]);
  assert.deepEqual(multiParamPdf, [
    {
      role: 'user',
      content: [{ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0=' } }],
    },
  ]);
});
