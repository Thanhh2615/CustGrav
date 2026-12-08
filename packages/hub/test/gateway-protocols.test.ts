/**
 * Unit tests for gateway protocol handlers (Responses API + Anthropic
 * Messages over Go/Zen base URLs) and Zen endpoint classification.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  buildResponsesRequest,
  createResponsesStreamState,
  GatewayResponsesAdapter,
  handleResponsesEvent,
  responsesObjectToChunks,
  toResponsesInput,
} from '../src/adapters/gateway-responses.js';
import { GatewayMessagesAdapter } from '../src/adapters/gateway-messages.js';
import { AnthropicAdapter } from '../src/adapters/anthropic.js';
import { OpenAICompatAdapter } from '../src/adapters/openai.js';
import { GoogleAdapter } from '../src/adapters/google.js';
import { config } from '../src/config.js';
import { logBus } from '../src/logger.js';
import { getZenEndpoint } from '../src/providers/opencode-endpoints.js';
import { selectZenHandler } from '../src/adapters/zen.js';
import { selectGoHandler } from '../src/adapters/opencode-go.js';
import { classifyProviderError } from '../src/router.js';

// ─── Responses request building ─────────────────────────────────────────

test('R1: buildResponsesRequest maps model/input/tools/reasoning', () => {
  const body = buildResponsesRequest(
    'muse-spark-1.3-contributor',
    [
      { role: 'user', content: 'hi' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'run_command', arguments: '{"a":1}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'done' },
    ],
    { run_command: { description: 'Run', parameters: { type: 'object' } } },
    { maxTokens: 500, providerOptions: { openai: { reasoningEffort: 'high' } } },
    'be helpful',
  ) as any;
  assert.equal(body.model, 'muse-spark-1.3-contributor');
  assert.equal(body.stream, true);
  assert.equal(body.store, false);
  assert.deepEqual(body.reasoning, { effort: 'high' });
  assert.equal(body.instructions, 'be helpful');
  assert.equal(body.max_output_tokens, 500);
  assert.equal(body.temperature, undefined, 'temperature must be omitted for reasoning models');
  assert.equal(body.tools[0].type, 'function');
  assert.equal(body.tools[0].name, 'run_command');
  const types = body.input.map((i: any) => i.type);
  assert.deepEqual(types, ['message', 'function_call', 'function_call_output']);
  assert.equal(body.input[2].call_id, 'c1');
});

test('R2: toResponsesInput folds history system messages into instructions', () => {
  const { input, instructions } = toResponsesInput(
    [
      { role: 'system', content: 'sys-a' },
      { role: 'user', content: 'hi' },
    ],
    'sys-b',
  );
  assert.equal(instructions, 'sys-b\nsys-a');
  assert.equal(input.length, 1);
  assert.equal(input[0].role, 'user');
});

test('R2b: assistant array content uses output_text, user uses input_text', () => {
  const { input } = toResponsesInput([
    { role: 'user', content: [{ type: 'text', text: 'question' }] },
    { role: 'assistant', content: [{ type: 'text', text: 'answer' }] },
  ]);
  assert.equal(input[0].content[0].type, 'input_text');
  assert.equal(input[1].content[0].type, 'output_text');
  assert.equal(input[1].content[0].text, 'answer');
});

// ─── Responses event handling ───────────────────────────────────────────

test('R3: handleResponsesEvent maps deltas and tool calls', () => {
  assert.deepEqual(
    handleResponsesEvent({ type: 'response.output_text.delta', delta: 'hello' }),
    [{ type: 'text', content: 'hello' }],
  );
  assert.deepEqual(
    handleResponsesEvent({ type: 'response.reasoning_summary_text.delta', delta: 'thinking…' }),
    [{ type: 'thought', content: 'thinking…' }],
  );
  assert.deepEqual(
    handleResponsesEvent({ type: 'response.reasoning_text.delta', delta: 'raw thought' }),
    [{ type: 'thought', content: 'raw thought' }],
  );
  assert.deepEqual(handleResponsesEvent({ type: 'response.created' }), []);
  assert.deepEqual(handleResponsesEvent(null), []);
  const tool = handleResponsesEvent({
    type: 'response.output_item.done',
    item: { type: 'function_call', name: 'run_command', arguments: '{"CommandLine":"ls"}' },
  });
  assert.equal(tool.length, 1);
  assert.equal(tool[0].type, 'tool-call');
  assert.equal(tool[0].name, 'run_command');

  const state = createResponsesStreamState();
  assert.deepEqual(
    handleResponsesEvent(
      { type: 'response.function_call_arguments.delta', output_index: 0, delta: '{"CommandLine":"ls"}' },
      state,
    ),
    [],
  );
  const accumulated = handleResponsesEvent(
    { type: 'response.output_item.done', output_index: 0, item: { type: 'function_call', name: 'run_command', arguments: '' } },
    state,
  );
  assert.equal(accumulated.length, 1);
  assert.deepEqual((accumulated[0] as { args: Record<string, unknown> }).args, { CommandLine: 'ls' });
  assert.deepEqual(tool[0].args, { CommandLine: 'ls' });
});

test('R4: handleResponsesEvent throws on terminal errors', () => {
  assert.throws(
    () => handleResponsesEvent({ type: 'response.failed', response: { error: { message: 'boom' } } }),
    /boom/,
  );
  assert.throws(() => handleResponsesEvent({ type: 'error', message: 'bad' }), /bad/);
});

test('R4b: handleResponsesEvent emits terminal done and normalized usage on response.completed and response.incomplete', () => {
  const completed = handleResponsesEvent({
    type: 'response.completed',
    response: {
      status: 'completed',
      usage: {
        input_tokens: 532,
        output_tokens: 10,
        output_tokens_details: { reasoning_tokens: 4 },
        input_tokens_details: { cached_tokens: 100 },
        total_tokens: 542,
      },
    },
  });
  assert.deepEqual(completed, [
    {
      type: 'done',
      finishReason: 'STOP',
      usage: {
        inputTokens: 532,
        outputTokens: 6,
        thoughtTokens: 4,
        cachedTokens: 100,
        totalTokens: 542,
      },
    },
  ]);

  const incompleteMax = handleResponsesEvent({
    type: 'response.incomplete',
    response: {
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      usage: {
        input_tokens: 100,
        output_tokens: 50,
        output_tokens_details: { reasoning_tokens: 20 },
      },
    },
  });
  assert.deepEqual(incompleteMax, [
    {
      type: 'done',
      finishReason: 'MAX_TOKENS',
      usage: {
        inputTokens: 100,
        outputTokens: 30,
        thoughtTokens: 20,
        totalTokens: 150,
      },
    },
  ]);

  const incompleteOther = handleResponsesEvent({
    type: 'response.incomplete',
    response: {
      status: 'incomplete',
      incomplete_details: { reason: 'content_filter' },
    },
  });
  assert.deepEqual(incompleteOther, [{ type: 'done', finishReason: 'STOP' }]);
});

test('R4c: GatewayResponsesAdapter.stream emits terminal done and usage on response.completed and response.incomplete (gw_04)', async () => {
  let payload = '';
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end(payload);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const { port } = addr;
  const adapter = new GatewayResponsesAdapter(`http://127.0.0.1:${port}/v1`, 'test-key', 'opencode');
  try {
    payload =
      'event: response.output_text.delta\n' +
      `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: '221' })}\n\n` +
      'event: response.completed\n' +
      `data: ${JSON.stringify({
        type: 'response.completed',
        response: {
          status: 'completed',
          usage: {
            input_tokens: 532,
            output_tokens: 10,
            output_tokens_details: { reasoning_tokens: 4 },
            input_tokens_details: { cached_tokens: 100 },
            total_tokens: 542,
          },
        },
      })}\n\n` +
      `data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'after-terminal' })}\n\n`;
    const completedChunks = [];
    for await (const chunk of adapter.stream('gpt-5', [{ role: 'user', content: '13*17' }])) {
      completedChunks.push(chunk);
    }
    assert.deepEqual(completedChunks, [
      { type: 'text', content: '221' },
      {
        type: 'done',
        finishReason: 'STOP',
        usage: {
          inputTokens: 532,
          outputTokens: 6,
          thoughtTokens: 4,
          cachedTokens: 100,
          totalTokens: 542,
        },
      },
    ]);

    // Also verify response.incomplete without trailing newline and without space after data:
    payload =
      `data:${JSON.stringify({ type: 'response.output_text.delta', delta: 'cut' })}\n\n` +
      `data:${JSON.stringify({
        type: 'response.incomplete',
        response: {
          status: 'incomplete',
          incomplete_details: { reason: 'max_output_tokens' },
          usage: {
            input_tokens: 532,
            output_tokens: 10,
            output_tokens_details: { reasoning_tokens: 4 },
            input_tokens_details: { cached_tokens: 100 },
            total_tokens: 542,
          },
        },
      })}`;
    const incompleteChunks = [];
    for await (const chunk of adapter.stream('gpt-5', [{ role: 'user', content: 'long' }])) {
      incompleteChunks.push(chunk);
    }
    assert.deepEqual(incompleteChunks, [
      { type: 'text', content: 'cut' },
      {
        type: 'done',
        finishReason: 'MAX_TOKENS',
        usage: {
          inputTokens: 532,
          outputTokens: 6,
          thoughtTokens: 4,
          cachedTokens: 100,
          totalTokens: 542,
        },
      },
    ]);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('R5: responsesObjectToChunks walks non-streaming output', () => {
  const chunks = responsesObjectToChunks({
    output: [
      { type: 'message', content: [{ type: 'output_text', text: 'answer' }] },
      { type: 'function_call', name: 'x', arguments: '{}' },
      { type: 'reasoning', summary: [] },
    ],
  });
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].type, 'text');
  assert.equal(chunks[1].type, 'tool-call');
});

// ─── Gateway messages adapter ───────────────────────────────────────────

test('M1: GatewayMessagesAdapter sends gateway headers (Bearer + session + UA)', () => {
  const adapter = new GatewayMessagesAdapter('https://opencode.ai/zen/go/v1', 'sek', 'opencode-go');
  const headers = (adapter as any).buildHeaders({ providerOptions: { sessionId: 's-1' } });
  assert.equal(headers['Authorization'], 'Bearer sek');
  assert.equal(headers['x-opencode-session'], 's-1');
  assert.match(String(headers['User-Agent']), /custgrav/i);
  assert.equal(headers['x-api-key'], undefined);
});

test('M2: GatewayMessagesAdapter enables requested thinking and strips temp', () => {
  const adapter = new GatewayMessagesAdapter('https://opencode.ai/zen/go/v1', 'sek', 'opencode-go');
  const body = (adapter as any).buildRequest(
    'minimax-m3',
    [{ role: 'user', content: 'hi' }],
    undefined,
    { maxTokens: 4096, temperature: 0.7, topP: 0.9, providerOptions: { openai: { reasoningEffort: 'high' } } },
  );
  assert.equal(body.thinking?.type, 'enabled');
  assert.ok(body.thinking.budget_tokens >= 1024 && body.thinking.budget_tokens < 4096);
  assert.equal(body.temperature, undefined, 'temp conflicts with thinking');
  assert.equal(body.top_p, undefined, 'top_p conflicts with thinking');
});

test('M3: AnthropicAdapter unchanged — no thinking without effort, temp kept', () => {
  const adapter = new AnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const plain = (adapter as any).buildRequest('claude-x', [{ role: 'user', content: 'hi' }], undefined, { temperature: 0.5 });
  assert.equal(plain.thinking, undefined);
  assert.equal(plain.temperature, 0.5);
  const effort = (adapter as any).buildRequest('claude-x', [{ role: 'user', content: 'hi' }], undefined, { providerOptions: { openai: { reasoningEffort: 'high' } } });
  assert.equal(effort.thinking?.type, 'enabled');
  assert.equal(effort.temperature, undefined);
});

// ─── Zen endpoint classification ────────────────────────────────────────

test('Z1: getZenEndpoint classifies Zen models per docs', () => {
  for (const m of ['gpt-5.6-luna', 'grok-4.6', 'muse-spark-1.3']) assert.equal(getZenEndpoint(m), 'responses', m);
  for (const m of ['claude-sonnet-4-6', 'claude-opus-4-5', 'qwen3.7-max']) assert.equal(getZenEndpoint(m), 'messages', m);
  for (const m of ['gemini-3.5-flash', 'gemini-3.1-pro', 'gemini-3-flash']) assert.equal(getZenEndpoint(m), 'google-native', m);
  for (const m of ['mimo-v2.5-free', 'big-pickle', 'deepseek-v4-flash', 'some-future-model']) {
    assert.equal(getZenEndpoint(m), 'unknown', `${m} falls through to chat`);
  }
});

test('Z2: handler selection never switches the model, only the protocol', () => {
  assert.equal(selectZenHandler('mimo-v2.5-free'), 'chat');
  assert.equal(selectZenHandler('claude-haiku-4-5'), 'messages');
  assert.equal(selectZenHandler('gpt-5-nano'), 'responses');
  assert.equal(selectZenHandler('gemini-3.1-pro'), 'google-native');
  assert.equal(selectGoHandler('muse-spark-1.3-contributor'), 'responses');
  assert.equal(selectGoHandler('qwen3.6-plus'), 'messages');
  assert.equal(selectGoHandler('omen-alpha'), 'chat');
});

// ─── Task 11: Anthropic thinking_delta / tool_result merge / real usage, OpenAI fence-aware <think> / usage, Google usage ───

function sseResponse(chunks: string[], contentType = 'text/event-stream'): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': contentType } });
}

test('T11-A1: AnthropicAdapter reads thinking_delta, preserves tool_use.id, emits real usage/finishReason and stops at message_stop', async () => {
  const adapter = new AnthropicAdapter('https://api.anthropic.com/v1', 'k');
  (adapter as any).fetchResponse = async () =>
    sseResponse([
      'event: message_start\n' +
        'data:{"type":"message_start","message":{"usage":{"input_tokens":120,"cache_read_input_tokens":30,"output_tokens":1}}}\n\n' +
        'event: content_block_start\n' +
        'data: {"type":"content_block_start","index":0,"content_block":{"type":"thinking","thinking":""}}\n\n' +
        'event: content_block_delta\n' +
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"step one"}}\n\n' +
        'event: content_block_stop\n' +
        'data: {"type":"content_block_stop","index":0}\n\n' +
        'event: content_block_start\n' +
        'data: {"type":"content_block_start","index":1,"content_block":{"type":"tool_use","id":"toolu_abc","name":"read_file"}}\n\n' +
        'event: content_block_delta\n' +
        'data: {"type":"content_block_delta","index":1,"delta":{"type":"input_json_delta","partial_json":"{\\"path\\":\\"a.ts\\"}"}}\n\n' +
        'event: content_block_stop\n' +
        'data: {"type":"content_block_stop","index":1}\n\n' +
        'event: message_delta\n' +
        'data: {"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":45}}\n\n' +
        'event: message_stop\n' +
        'data: {"type":"message_stop"}\n\n' +
        'data: {"type":"content_block_delta","index":2,"delta":{"type":"text_delta","text":"must-not-appear"}}\n\n',
    ]);
  const out = [];
  for await (const c of adapter.stream('claude-x', [{ role: 'user', content: 'hi' }])) out.push(c);
  assert.deepEqual(out.filter(c => c.type === 'thought').map(c => c.content), ['step one']);
  const tool = out.find(c => c.type === 'tool-call');
  assert.ok(tool);
  assert.equal(tool.id, 'toolu_abc');
  assert.equal(tool.name, 'read_file');
  assert.deepEqual(tool.args, { path: 'a.ts' });
  const done = out.find(c => c.type === 'done');
  assert.ok(done);
  assert.equal(done.finishReason, 'MAX_TOKENS');
  assert.deepEqual(done.usage, { inputTokens: 150, outputTokens: 45, cachedTokens: 30, totalTokens: 195 });
  assert.equal(out.some(c => c.type === 'text' && c.content === 'must-not-appear'), false);
});

test('T11-A3: AnthropicAdapter sums uncached + cache creation + cache read input tokens, preserves cache_read across message_delta, and propagates trailing error events', async () => {
  const adapter = new AnthropicAdapter('https://api.anthropic.com/v1', 'k');
  (adapter as any).fetchResponse = async () =>
    sseResponse([
      'data: {"type":"message_start","message":{"usage":{"input_tokens":100,"cache_creation_input_tokens":40,"cache_read_input_tokens":60,"output_tokens":2}}}\n\n' +
        'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n' +
        'data: {"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":18}}\n\n' +
        'data: {"type":"message_stop"}\n\n',
    ]);
  const out = [];
  for await (const c of adapter.stream('claude-x', [{ role: 'user', content: 'hi' }])) out.push(c);
  const done = out.find(c => c.type === 'done');
  assert.ok(done);
  assert.deepEqual(done.usage, { inputTokens: 200, outputTokens: 18, cachedTokens: 60, totalTokens: 218 });

  // Trailing error event without trailing newline must still throw instead of being swallowed
  (adapter as any).fetchResponse = async () =>
    sseResponse(['data: {"type":"error","error":{"message":"overloaded_error"}}']);
  await assert.rejects(
    async () => {
      for await (const _ of adapter.stream('claude-x', [{ role: 'user', content: 'hi' }])) { /* consume */ }
    },
    /overloaded_error/,
  );
});

test('T11-A2: AnthropicAdapter.convertMessages merges consecutive tool messages into one user message', () => {
  const adapter = new AnthropicAdapter('https://api.anthropic.com/v1', 'k');
  const converted = (adapter as any).convertMessages([
    { role: 'user', content: 'run both' },
    {
      role: 'assistant',
      content: null,
      tool_calls: [
        { id: 'c1', type: 'function', function: { name: 'a', arguments: '{}' } },
        { id: 'c2', type: 'function', function: { name: 'b', arguments: '{}' } },
      ],
    },
    { role: 'tool', tool_call_id: 'c1', content: 'res1' },
    { role: 'tool', tool_call_id: 'c2', content: 'res2' },
    { role: 'user', content: 'thanks' },
  ]);
  assert.equal(converted.length, 4);
  assert.equal(converted[2].role, 'user');
  assert.deepEqual(converted[2].content, [
    { type: 'tool_result', tool_use_id: 'c1', content: 'res1' },
    { type: 'tool_result', tool_use_id: 'c2', content: 'res2' },
  ]);
});

test('T11-O1: OpenAICompatAdapter keeps <think> inside fenced code blocks as text, parses split tags, and emits real usage/finishReason', async () => {
  const adapter = new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'k');
  (adapter as any).fetchWithRetry = async () =>
    sseResponse([
      `data: ${JSON.stringify({ choices: [{ delta: { content: '```xml\n<think>literal</think>\n```\n<thi' } }] })}\n\n`,
      `data:${JSON.stringify({ choices: [{ delta: { content: 'nk>abc</th' } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'ink>final' }, finish_reason: 'length' }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 88, completion_tokens: 22, prompt_tokens_details: { cached_tokens: 10 }, completion_tokens_details: { reasoning_tokens: 7 } } })}\n\n`,
      'data: [DONE]\n\n',
    ]);
  const out = [];
  for await (const c of adapter.stream('gpt-test', [{ role: 'user', content: 'hi' }])) out.push(c);
  const thought = out.filter(c => c.type === 'thought').map(c => c.content).join('');
  const text = out.filter(c => c.type === 'text').map(c => c.content).join('');
  assert.equal(thought, 'abc');
  assert.equal(text, '```xml\n<think>literal</think>\n```\nfinal');
  const done = out.find(c => c.type === 'done');
  assert.ok(done);
  assert.equal(done.finishReason, 'MAX_TOKENS');
  assert.deepEqual(done.usage, { inputTokens: 88, outputTokens: 15, cachedTokens: 10, thoughtTokens: 7, totalTokens: 110 });
});

test('T11-O2: OpenAICompatAdapter requests stream_options.include_usage on streaming requests', () => {
  const adapter = new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'k');
  const body = (adapter as any).buildRequest('gpt-4o', [{ role: 'user', content: 'hi' }]);
  assert.equal(body.stream, true);
  assert.deepEqual(body.stream_options, { include_usage: true });
});

test('T11-O3: OpenAICompatAdapter keeps <think> inside inline code and 4-backtick fences containing 3-backtick lines as text', async () => {
  const adapter = new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'k');
  (adapter as any).fetchWithRetry = async () =>
    sseResponse([
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'Use `<think>inline</think>` and `` `<thi' } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'nk>double</think>` `` then:\n````md\n```\n<think>nested</think>\n```\n``' } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { content: '``\n<think>real-thought</think>answer' }, finish_reason: 'stop' }] })}\n\n`,
      'data: [DONE]\n\n',
    ]);
  const out = [];
  for await (const c of adapter.stream('gpt-test', [{ role: 'user', content: 'hi' }])) out.push(c);
  const thought = out.filter(c => c.type === 'thought').map(c => c.content).join('');
  const text = out.filter(c => c.type === 'text').map(c => c.content).join('');
  assert.equal(thought, 'real-thought');
  assert.equal(
    text,
    'Use `<think>inline</think>` and `` `<think>double</think>` `` then:\n````md\n```\n<think>nested</think>\n```\n````\nanswer',
  );
});

test('D3-O1: OpenAICompatAdapter subtracts reasoning_tokens from outputTokens without double-counting totalTokens', async () => {
  const adapter = new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'k');
  (adapter as any).fetchWithRetry = async () =>
    sseResponse([
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'answer' }, finish_reason: 'stop' }] })}\n\n`,
      `data: ${JSON.stringify({
        choices: [],
        usage: {
          prompt_tokens: 100,
          completion_tokens: 50,
          completion_tokens_details: { reasoning_tokens: 20 },
        },
      })}\n\n`,
      'data: [DONE]\n\n',
    ]);
  const out = [];
  for await (const c of adapter.stream('gpt-5', [{ role: 'user', content: 'hi' }])) out.push(c);
  const done = out.find(c => c.type === 'done');
  assert.ok(done);
  assert.deepEqual(done.usage, {
    inputTokens: 100,
    outputTokens: 30,
    thoughtTokens: 20,
    totalTokens: 150,
  });
});

test('D3-O2: OpenAICompatAdapter ignores chatcmpl-keepalive and throws retryable error on exact raw_05 post-[DONE] error', async () => {
  const raw05Lines = [
    'data: {"id":"chatcmpl-keepalive","object":"chat.completion.chunk","created":0,"model":"keepalive","choices":[]}',
    'data: {"choices":[{"delta":{"content":"","role":"assistant"},"finish_reason":null,"index":0}],"created":1796566195,"id":"chatcmpl-5301dbff5a014678b3569bba","model":"claude-sonnet-5-5","object":"chat.completion.chunk"}',
    'data: {"choices":[{"delta":{},"finish_reason":"stop","index":0}],"created":1796566195,"id":"chatcmpl-5301dbff5a014678b3569bba","model":"claude-sonnet-5-5","object":"chat.completion.chunk"}',
    'data: {"choices":[],"created":1796566195,"id":"chatcmpl-5301dbff5a014678b3569bba","model":"claude-sonnet-5-5","object":"chat.completion.chunk","usage":{"prompt_tokens":769,"completion_tokens":0,"total_tokens":769,"usage_evidence":{"input":{"source":"reported"},"output":{"source":"reported"},"cacheRead":{"source":"unknown"},"cacheCreation":{"source":"unknown"}}}}',
    'data: [DONE]',
    'data: {"object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"error"}],"error":{"message":"Provider returned empty content","type":"server_error","code":"server_error"}}',
    'data: [DONE]',
  ];
  const adapter = new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'k');
  (adapter as any).fetchWithRetry = async () => sseResponse([raw05Lines.join('\n\n') + '\n\n']);

  let caught: unknown;
  const yielded = [];
  try {
    for await (const c of adapter.stream('c2a/claude-sonnet-5-5', [{ role: 'user', content: 'hi' }])) {
      yielded.push(c);
    }
  } catch (err) {
    caught = err;
  }
  assert.equal(yielded.length, 0, 'raw_05 must not yield a silent empty done chunk before throwing');
  assert.ok(caught instanceof Error, 'raw_05 must throw an Error');
  assert.equal(classifyProviderError(caught.message), 'retry');
  assert.equal((caught as Error & { retryable?: boolean }).retryable, true);

  // Normal stream preceded by keepalive ignores keepalive and stops cleanly at first [DONE]
  (adapter as any).fetchWithRetry = async () =>
    sseResponse([
      'data: {"id":"chatcmpl-keepalive","object":"chat.completion.chunk","created":0,"model":"keepalive","choices":[]}\n\n',
      'data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop","index":0}]}\n\n',
      'data: [DONE]\n\n',
      'data: {"choices":[{"delta":{"content":"trailing-ignored"},"index":0}]}\n\n',
    ]);
  const normal = [];
  for await (const c of adapter.stream('gpt-4o', [{ role: 'user', content: 'hi' }])) normal.push(c);
  assert.deepEqual(normal, [
    { type: 'text', content: 'ok' },
    { type: 'done', finishReason: 'STOP' },
  ]);

  // Zero-content safety stop with no post-[DONE] error still emits done(SAFETY)
  (adapter as any).fetchWithRetry = async () =>
    sseResponse([
      'data: {"choices":[{"delta":{},"finish_reason":"content_filter","index":0}]}\n\n',
      'data: [DONE]\n\n',
    ]);
  const safety = [];
  for await (const c of adapter.stream('gpt-4o', [{ role: 'user', content: 'hi' }])) safety.push(c);
  assert.deepEqual(safety, [{ type: 'done', finishReason: 'SAFETY' }]);
});

test('D3-O3: OpenAICompatAdapter allocates distinct slots when streaming tool_calls deltas omit tc.index', async () => {
  const adapter = new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'k');
  // Case A: distinct ids without tc.index, plus continuation fragments without id/index
  (adapter as any).fetchWithRetry = async () =>
    sseResponse([
      `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ id: 'call_a', function: { name: 'read_file', arguments: '{"path":' } }] } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ function: { arguments: '"a.ts"}' } }] } }] })}\n\n`,
      `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ id: 'call_b', function: { name: 'read_file', arguments: '{"path":"b.ts"}' } }] }, finish_reason: 'tool_calls' }] })}\n\n`,
      'data: [DONE]\n\n',
    ]);
  const outA = [];
  for await (const c of adapter.stream('gpt-4o', [{ role: 'user', content: 'hi' }])) {
    if (c.type === 'tool-call') outA.push(c);
  }
  assert.deepEqual(outA, [
    { type: 'tool-call', id: 'call_a', name: 'read_file', args: { path: 'a.ts' } },
    { type: 'tool-call', id: 'call_b', name: 'read_file', args: { path: 'b.ts' } },
  ]);

  // Case B: omitted tc.index AND omitted id — same-batch and sequential completed JSON
  (adapter as any).fetchWithRetry = async () =>
    sseResponse([
      `data: ${JSON.stringify({
        choices: [{
          delta: {
            tool_calls: [
              { function: { name: 'lookup', arguments: '{"k":1}' } },
              { function: { name: 'lookup', arguments: '{"k":2}' } },
            ],
          },
        }],
      })}\n\n`,
      `data: ${JSON.stringify({
        choices: [{
          delta: { tool_calls: [{ function: { name: 'lookup', arguments: '{"k":3}' } }] },
          finish_reason: 'tool_calls',
        }],
      })}\n\n`,
      'data: [DONE]\n\n',
    ]);
  const outB = [];
  for await (const c of adapter.stream('gpt-4o', [{ role: 'user', content: 'hi' }])) {
    if (c.type === 'tool-call') outB.push(c);
  }
  assert.deepEqual(outB, [
    { type: 'tool-call', name: 'lookup', args: { k: 1 } },
    { type: 'tool-call', name: 'lookup', args: { k: 2 } },
    { type: 'tool-call', name: 'lookup', args: { k: 3 } },
  ]);
});

test('D3-O4: OpenAICompatAdapter uses max_completion_tokens and omits temperature/top_p for reasoning, GPT-5, Codex, and o1-o4 models', () => {
  const adapter = new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'k');
  const msgs = [{ role: 'user' as const, content: 'hi' }];
  const cfg = { maxTokens: 1024, temperature: 0.7, topP: 0.9 };
  for (const model of ['gpt-5', 'gpt-5.3-codex', 'codex-mini', 'o1', 'o2', 'o3-mini', 'o4-mini', 'openai/o3', 'deepseek-reasoner', 'deepseek-r1', 'claude-sonnet-5-5-thinking']) {
    const body = (adapter as any).buildRequest(model, msgs, undefined, cfg);
    assert.equal(body.max_completion_tokens, 1024, `${model} should send max_completion_tokens`);
    assert.equal(body.max_tokens, undefined, `${model} should omit max_tokens`);
    assert.equal(body.temperature, undefined, `${model} should omit temperature`);
    assert.equal(body.top_p, undefined, `${model} should omit top_p`);
  }
  for (const model of ['gpt-4o', 'tier1-basic', 'no-think/claude-sonnet-5-5-thinking']) {
    const body = (adapter as any).buildRequest(model, msgs, undefined, cfg);
    assert.equal(body.max_tokens, 1024, `${model} should keep max_tokens`);
    assert.equal(body.max_completion_tokens, undefined, `${model} should omit max_completion_tokens`);
    assert.equal(body.temperature, 0.7, `${model} should keep temperature`);
    assert.equal(body.top_p, 0.9, `${model} should keep top_p`);
  }
});

test('D3-O5: OpenAICompatAdapter preserves/injects reasoning_content empty string on DeepSeek assistant tool-call turns', () => {
  const adapter = new OpenAICompatAdapter('deepseek', 'https://api.deepseek.com/v1', 'k');
  const toolTurn = [
    { role: 'user' as const, content: 'run tool' },
    {
      role: 'assistant' as const,
      content: null,
      tool_calls: [{ id: 'c1', type: 'function' as const, function: { name: 'lookup', arguments: '{}' } }],
    },
    { role: 'tool' as const, tool_call_id: 'c1', content: 'ok' },
  ];
  for (const model of ['deepseek-reasoner', 'deepseek-r1', 'deepseek/deepseek-v3.2']) {
    const body = (adapter as any).buildRequest(model, toolTurn);
    assert.equal(body.messages[1].reasoning_content, '', `${model} must set reasoning_content: "" on assistant tool-call turn`);
  }
  // Explicit empty string preserved on DeepSeek model
  const explicitEmpty = [
    { role: 'user' as const, content: 'run' },
    {
      role: 'assistant' as const,
      content: '',
      reasoning_content: '',
      tool_calls: [{ id: 'c1', type: 'function' as const, function: { name: 'lookup', arguments: '{}' } }],
    },
  ];
  const explicitBody = (adapter as any).buildRequest('deepseek-chat', explicitEmpty);
  assert.equal(explicitBody.messages[1].reasoning_content, '');

  // History already carrying reasoning_content injects '' on subsequent tool-call turns lacking it
  const mixedHistory = [
    { role: 'user' as const, content: 'q1' },
    { role: 'assistant' as const, content: 'a1', reasoning_content: 'thought-1' },
    { role: 'user' as const, content: 'q2' },
    {
      role: 'assistant' as const,
      content: null,
      tool_calls: [{ id: 'c2', type: 'function' as const, function: { name: 'lookup', arguments: '{}' } }],
    },
  ];
  const mixedBody = (adapter as any).buildRequest('deepseek-chat', mixedHistory);
  assert.equal(mixedBody.messages[3].reasoning_content, '');

  // Non-DeepSeek model stays pure
  const openaiAdapter = new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'k');
  const gptBody = (openaiAdapter as any).buildRequest('gpt-4o', toolTurn);
  assert.equal('reasoning_content' in gptBody.messages[1], false);
});

test('D3-O6: OpenAICompatAdapter strips raw file: URLs and never forwards them over HTTP', () => {
  const adapter = new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'k');
  const body = (adapter as any).buildRequest('gpt-4o', [
    {
      role: 'user',
      content: [
        { type: 'text', text: 'inspect' },
        { type: 'image_url', image_url: { url: 'file:///etc/passwd' } },
        { type: 'image_url', image_url: { url: '  FILE:///C:/Windows/win.ini' } },
        { type: 'image_url', image_url: { url: 'https://example.com/ok.png' } },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
      ],
    },
    {
      role: 'user',
      content: [{ type: 'image_url', image_url: { url: 'file:///only-file.png' } }],
    },
  ]);
  assert.deepEqual(body.messages[0].content, [
    { type: 'text', text: 'inspect' },
    { type: 'image_url', image_url: { url: 'https://example.com/ok.png' } },
    { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
  ]);
  assert.equal(body.messages[1].content, '');
});

test('D3-O7: OpenAICompatAdapter retries HTTP 400 once stripping stream_options/stop and persists opt-out ONLY post-2xx', async () => {
  const seenBodies: Array<Record<string, unknown>> = [];
  let mode: 'reject-stream-options' | 'reject-stop' | 'retry-fails-500' | 'always-reject-stream-options' = 'reject-stream-options';
  const server = http.createServer(async (req, res) => {
    const raw: Buffer[] = [];
    for await (const chunk of req) raw.push(Buffer.from(chunk));
    const parsed = JSON.parse(Buffer.concat(raw).toString()) as Record<string, unknown>;
    seenBodies.push(parsed);
    if (mode === 'reject-stream-options' && 'stream_options' in parsed) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Unsupported parameter: stream_options' } }));
      return;
    }
    if (mode === 'reject-stop' && 'stop' in parsed) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'stop: Extra inputs are not permitted' } }));
      return;
    }
    if (mode === 'retry-fails-500') {
      if ('stream_options' in parsed) {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Unknown parameter: stream_options' } }));
        return;
      }
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'upstream crashed' } }));
      return;
    }
    if (mode === 'always-reject-stream-options') {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Unsupported parameter: stream_options' } }));
      return;
    }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.end('data: {"choices":[{"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  const baseUrl = `http://127.0.0.1:${addr.port}/v1`;
  try {
    const adapter = new OpenAICompatAdapter('openai', baseUrl, 'test-key');
    const msgs = [{ role: 'user' as const, content: 'hi' }];

    // 1. 400 rejecting stream_options retries once -> 200, and caches opt-out for subsequent call
    mode = 'reject-stream-options';
    for await (const _ of adapter.stream('model-a', msgs, undefined, { stopSequences: ['END'] })) { /* consume */ }
    assert.equal(seenBodies.length, 2);
    assert.deepEqual(seenBodies[0].stream_options, { include_usage: true });
    assert.equal('stream_options' in seenBodies[1], false);
    assert.deepEqual(seenBodies[1].stop, ['END']);

    seenBodies.length = 0;
    for await (const _ of adapter.stream('model-a', msgs, undefined, { stopSequences: ['END'] })) { /* consume */ }
    assert.equal(seenBodies.length, 1, 'post-2xx opt-out should skip stream_options on next request');
    assert.equal('stream_options' in seenBodies[0], false);

    // 2. 400 rejecting stop retries once -> 200, and caches opt-out for subsequent call
    seenBodies.length = 0;
    mode = 'reject-stop';
    for await (const _ of adapter.stream('model-b', msgs, undefined, { stopSequences: ['END'] })) { /* consume */ }
    assert.equal(seenBodies.length, 2);
    assert.deepEqual(seenBodies[0].stop, ['END']);
    assert.equal('stop' in seenBodies[1], false);
    assert.deepEqual(seenBodies[1].stream_options, { include_usage: true });

    seenBodies.length = 0;
    for await (const _ of adapter.stream('model-b', msgs, undefined, { stopSequences: ['END'] })) { /* consume */ }
    assert.equal(seenBodies.length, 1, 'post-2xx opt-out should skip stop on next request');
    assert.equal('stop' in seenBodies[0], false);

    // 3. Retry returning 500 must NOT persist opt-out (next request still tries stream_options)
    seenBodies.length = 0;
    mode = 'retry-fails-500';
    await assert.rejects(async () => {
      for await (const _ of adapter.stream('model-c', msgs)) { /* consume */ }
    }, /API error 500/);
    assert.equal(seenBodies.length, 2);
    seenBodies.length = 0;
    mode = 'reject-stream-options';
    for await (const _ of adapter.stream('model-c', msgs)) { /* consume */ }
    assert.equal(seenBodies.length, 2, 'failed retry must not have cached stream_options opt-out');
    assert.deepEqual(seenBodies[0].stream_options, { include_usage: true });

    // 4. Single-shot guarantee: repeated 400 mentioning stream_options throws without looping
    seenBodies.length = 0;
    mode = 'always-reject-stream-options';
    await assert.rejects(async () => {
      for await (const _ of adapter.stream('model-d', msgs)) { /* consume */ }
    }, /API error 400/);
    assert.equal(seenBodies.length, 2);

    // 5. LRU bound: opt-out cache is capped at 256 entries and evicts oldest entry
    const lruAdapter = new OpenAICompatAdapter('openai', baseUrl, 'test-key');
    mode = 'reject-stream-options';
    for (let i = 0; i < 257; i++) {
      for await (const _ of lruAdapter.stream(`lru-model-${i}`, msgs)) { /* consume */ }
    }
    seenBodies.length = 0;
    for await (const _ of lruAdapter.stream('lru-model-0', msgs)) { /* consume */ }
    assert.equal(seenBodies.length, 2, 'oldest evicted model must re-probe stream_options');
    assert.deepEqual(seenBodies[0].stream_options, { include_usage: true });
    assert.equal('stream_options' in seenBodies[1], false);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

test('T11-G1: GoogleAdapter emits real usageMetadata including toolUse and totalTokenCount on done chunk', async () => {
  const adapter = new GoogleAdapter('https://generativelanguage.googleapis.com', 'k');
  (adapter as any).fetchResponse = async () =>
    sseResponse([
      `data:${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'hi' }] }, finishReason: 'MAX_TOKENS' }], usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 15, cachedContentTokenCount: 5, thoughtsTokenCount: 4, toolUsePromptTokenCount: 6, totalTokenCount: 75 } })}\n\n`,
    ]);
  const out = [];
  for await (const c of adapter.stream('gemini-2.5-flash', [{ role: 'user', content: 'hi' }])) out.push(c);
  const done = out.find(c => c.type === 'done');
  assert.ok(done);
  assert.equal(done.finishReason, 'MAX_TOKENS');
  assert.deepEqual(done.usage, { inputTokens: 50, outputTokens: 15, cachedTokens: 5, thoughtTokens: 4, toolUseTokens: 6, totalTokens: 75 });
});

test('FINAL-I3: GatewayResponsesAdapter and GoogleAdapter preserve tool call IDs on tool-call chunks', () => {
  const state = createResponsesStreamState();
  const streamChunks = handleResponsesEvent(
    {
      type: 'response.output_item.done',
      output_index: 0,
      item: { type: 'function_call', id: 'fc_item_1', call_id: 'call_resp_1', name: 'lookup', arguments: '{"k":1}' },
    },
    state,
  );
  assert.equal(streamChunks.length, 1);
  assert.equal(streamChunks[0].id, 'call_resp_1');

  const nonStreamChunks = responsesObjectToChunks({
    output: [{ type: 'function_call', id: 'fc_item_2', call_id: 'call_resp_2', name: 'lookup', arguments: '{"k":2}' }],
  });
  assert.equal(nonStreamChunks.length, 1);
  assert.equal(nonStreamChunks[0].id, 'call_resp_2');
});

test('FINAL-I7: OpenAI, Anthropic, and Responses adapters never log raw prompt messages in DEBUG on HTTP 400', async () => {
  const sentinel = 'PROMPT_SENTINEL_DO_NOT_LOG_98765';
  const server = http.createServer((_req, res) => {
    res.writeHead(400, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'bad request' } }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}/v1`;
  const previousLevel = config.logLevel;
  const captured: string[] = [];
  const onLog = (entry: { msg?: string; meta?: Record<string, unknown> }) => {
    captured.push(`${entry.msg || ''} ${JSON.stringify(entry.meta || {})}`);
  };
  config.logLevel = 'debug';
  logBus.on('log', onLog);
  try {
    const messages = [{ role: 'user' as const, content: `secret user prompt ${sentinel}` }];
    const openai = new OpenAICompatAdapter('openai', baseUrl, 'test-key');
    await assert.rejects(async () => {
      for await (const _ of openai.stream('gpt-4o', messages)) { /* consume */ }
    }, /API error 400/);

    const anthropic = new AnthropicAdapter(baseUrl, 'test-key');
    await assert.rejects(async () => {
      for await (const _ of anthropic.stream('claude-sonnet-4-5', messages)) { /* consume */ }
    }, /API error 400/);

    const responses = new GatewayResponsesAdapter(baseUrl, 'test-key', 'opencode');
    await assert.rejects(async () => {
      for await (const _ of responses.stream('gpt-5', messages)) { /* consume */ }
    }, /API error 400/);

    assert.ok(captured.length >= 3, 'Expected debug log entries for all 3 rejected adapter requests');
    for (const line of captured) {
      assert.equal(line.includes(sentinel), false, `Debug log leaked raw prompt sentinel: ${line}`);
    }
  } finally {
    logBus.off('log', onLog);
    config.logLevel = previousLevel;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
