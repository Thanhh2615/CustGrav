import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mapTools } from '../src/mapper.js';
import { ToolCapabilityRegistry } from '../src/tool-capabilities.js';
import { normalizeToolCall } from '../src/tool-normalizer.js';
import { OpenAICompatAdapter } from '../src/adapters/openai.js';
import { GroqAdapter } from '../src/adapters/groq.js';
import { NvidiaAdapter } from '../src/adapters/nvidia.js';
import { OpencodeGoAdapter } from '../src/adapters/opencode-go.js';
import { ZenAdapter } from '../src/adapters/zen.js';
import { GoogleAdapter } from '../src/adapters/google.js';
import { AnthropicAdapter } from '../src/adapters/anthropic.js';
import {
  buildResponsesRequest,
  createResponsesStreamState,
  handleResponsesEvent,
} from '../src/adapters/gateway-responses.js';

const ASK_QUESTION_OPENAPI_DECL = {
  name: 'ask_question',
  description: 'Ask the user one or more multiple-choice questions.',
  parameters: {
    type: 'OBJECT',
    propertyOrdering: ['questions'],
    properties: {
      questions: {
        type: 'ARRAY',
        minItems: '1',
        items: {
          type: 'OBJECT',
          propertyOrdering: ['question', 'options', 'is_multi_select'],
          properties: {
            is_multi_select: { type: 'BOOLEAN', nullable: true, description: 'Allow multi-select' },
            options: { type: 'ARRAY', minItems: '2', items: { type: 'STRING' } },
            question: { type: 'STRING', minLength: '1' },
          },
          required: ['question', 'options'],
        },
      },
    },
    required: ['questions'],
  },
};

const ASK_QUESTION_NUMERIC_ENUM_DECL = {
  name: 'ask_question',
  description: 'Ask questions.',
  parameters: {
    type: 6,
    properties: {
      questions: {
        type: 5,
        minItems: '1',
        items: {
          type: 6,
          properties: {
            question: { type: 1, minLength: '1' },
            options: { type: 5, minItems: '2', items: { type: 1 } },
            is_multi_select: { type: 4 },
            weight: { type: 2 },
            order: { type: 3 },
          },
          required: ['question', 'options'],
        },
      },
      emptyObj: { type: 6 },
      emptyArr: { type: 5 },
    },
    required: ['questions', 'undeclaredKey'],
  },
};

const ASK_QUESTION_JSON_SCHEMA_DECL = {
  name: 'ask_question',
  description: 'Ask questions.',
  parametersJsonSchema: {
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          properties: {
            question: { type: 'string', minLength: 1 },
            options: { type: 'array', minItems: 2, items: { type: 'string' } },
            is_multi_select: { type: 'boolean' },
          },
          required: ['question', 'options'],
          additionalProperties: false,
        },
      },
    },
    required: ['questions'],
    additionalProperties: false,
  },
};

const TOOL_CONFIG_FORCE_ASK = {
  functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['ask_question'] },
};

const CANONICAL_ARGS = {
  questions: [
    { question: 'Which cache backend?', options: ['(Recommended) Redis', 'In-memory LRU'], is_multi_select: false },
  ],
};

function sseResponse(events: string[]): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      for (const e of events) controller.enqueue(encoder.encode(e));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}

test('B7: mapTools strips Gemini-only propertyOrdering and converts nullable:true cleanly', () => {
  const tools = mapTools([{ functionDeclarations: [ASK_QUESTION_OPENAPI_DECL as any] }])!;
  const schema = tools.ask_question.parameters as any;
  assert.equal(schema.type, 'object');
  assert.equal('propertyOrdering' in schema, false);
  const item = schema.properties.questions.items;
  assert.equal(item.type, 'object');
  assert.equal('propertyOrdering' in item, false);
  assert.equal('nullable' in item.properties.is_multi_select, false);
  assert.deepEqual(item.properties.is_multi_select.type, ['boolean', 'null']);
  assert.equal(schema.properties.questions.minItems, 1);
  assert.equal(item.properties.options.minItems, 2);
  assert.equal(item.properties.question.minLength, 1);
});

test('B8: mapTools maps protobuf numeric enum types 1..6, adds object properties / array items, filters required', () => {
  const tools = mapTools([{ functionDeclarations: [ASK_QUESTION_NUMERIC_ENUM_DECL as any] }])!;
  const schema = tools.ask_question.parameters as any;
  assert.equal(schema.type, 'object');
  assert.equal(schema.properties.questions.type, 'array');
  const item = schema.properties.questions.items;
  assert.equal(item.type, 'object');
  assert.equal(item.properties.question.type, 'string');
  assert.equal(item.properties.options.type, 'array');
  assert.equal(item.properties.options.items.type, 'string');
  assert.equal(item.properties.is_multi_select.type, 'boolean');
  assert.equal(item.properties.weight.type, 'number');
  assert.equal(item.properties.order.type, 'integer');
  assert.deepEqual(schema.properties.emptyObj.properties, {});
  assert.deepEqual(schema.properties.emptyArr.items, {});
  assert.deepEqual(schema.required, ['questions']);
});

test('C3: Hub OpenAI-compatible adapters and Google adapter forward toolConfig; Anthropic preserves thinking downgrade', () => {
  const tools = mapTools([{ functionDeclarations: [ASK_QUESTION_JSON_SCHEMA_DECL as any] }])!;
  const msgs = [{ role: 'user' as const, content: '<GRILL_ME>Ask me.</GRILL_ME>' }];
  const cfg = { toolConfig: TOOL_CONFIG_FORCE_ASK };

  for (const [label, adapter] of [
    ['openai', new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'sk-test')],
    ['groq', new GroqAdapter('groq', 'https://api.groq.com/openai/v1', 'sk-test')],
    ['nvidia', new NvidiaAdapter('nvidia', 'https://integrate.api.nvidia.com/v1', 'sk-test')],
    ['opencode-go', new OpencodeGoAdapter('opencode-go', 'https://opencode.ai/go/v1', 'sk-test')],
    ['zen', new ZenAdapter('zen', 'https://opencode.ai/zen/v1', 'sk-test')],
  ] as const) {
    const forced = (adapter as any).buildRequest('gpt-4o', msgs, tools, cfg);
    assert.deepEqual(forced.tool_choice, { type: 'function', function: { name: 'ask_question' } }, label);
    const reqAny = (adapter as any).buildRequest('gpt-4o', msgs, tools, { toolConfig: { functionCallingConfig: { mode: 'ANY' } } });
    assert.equal(reqAny.tool_choice, 'required', `${label} ANY`);
    const auto = (adapter as any).buildRequest('gpt-4o', msgs, tools, { toolConfig: { functionCallingConfig: { mode: 'AUTO' } } });
    assert.equal(auto.tool_choice, 'auto', `${label} AUTO`);
    const none = (adapter as any).buildRequest('gpt-4o', msgs, tools, { toolConfig: { functionCallingConfig: { mode: 'NONE' } } });
    assert.equal(none.tool_choice, 'none', `${label} NONE`);
    const noTools = (adapter as any).buildRequest('gpt-4o', msgs, undefined, cfg);
    assert.equal(noTools.tool_choice, undefined, `${label} without tools`);
  }

  const google = new GoogleAdapter('https://generativelanguage.googleapis.com', 'sk-test');
  const gBody = (google as any).buildRequest('gemini-2.5-pro', msgs, tools, cfg, 'sys');
  assert.deepEqual(gBody.toolConfig, TOOL_CONFIG_FORCE_ASK);

  // Anthropic preserves forced choice without thinking, downgrades to auto when thinking is active
  const anthropic = new AnthropicAdapter('https://api.anthropic.com', 'sk-test');
  const aForced = (anthropic as any).buildRequest('claude-sonnet-4-5', msgs, tools, cfg, 'sys');
  assert.deepEqual(aForced.tool_choice, { type: 'tool', name: 'ask_question' });
  const aThinking = (anthropic as any).buildRequest('claude-sonnet-4-6', msgs, tools, {
    ...cfg,
    providerOptions: { openai: { reasoningEffort: 'high' } },
  }, 'sys');
  assert.deepEqual(aThinking.tool_choice, { type: 'auto' });
});

test('C4: GatewayResponsesAdapter preserves <GRILL_ME> and forwards toolConfig as flat Responses tool_choice', () => {
  const tools = mapTools([{ functionDeclarations: [ASK_QUESTION_JSON_SCHEMA_DECL as any] }])!;
  const msgs = [{ role: 'user' as const, content: '<GRILL_ME>Use ask_question.</GRILL_ME>' }];
  const forced = buildResponsesRequest('gpt-5.4', msgs, tools, { toolConfig: TOOL_CONFIG_FORCE_ASK }, 'sys');
  assert.ok(JSON.stringify(forced.input).includes('<GRILL_ME>'));
  assert.deepEqual(forced.tool_choice, { type: 'function', name: 'ask_question' });

  const anyMulti = buildResponsesRequest('gpt-5.4', msgs, tools, {
    toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['ask_question', 'read_file'] } },
  });
  assert.equal(anyMulti.tool_choice, 'required');
});

test('D6: normalizeToolCall wraps flat ask_question({question, options, is_multi_select}) without comma-splitting', () => {
  const flat = { question: 'Which cache, Redis or LRU?', options: ['Redis', 'LRU'], is_multi_select: true };
  const result = normalizeToolCall('ask_question', flat);
  assert.equal(result.name, 'ask_question');
  assert.deepEqual(result.args, {
    questions: [{ question: 'Which cache, Redis or LRU?', options: ['Redis', 'LRU'], is_multi_select: true }],
  });
  assert.equal(result.fixed, true);
});

test('D6b: setDynamicTools keeps alias normalization for well-known built-in tools while keeping MCP tools dynamic', () => {
  const mappedTools = mapTools([{
    functionDeclarations: [
      ASK_QUESTION_JSON_SCHEMA_DECL as any,
      { name: 'mcp_show_graph', description: 'MCP tool', parameters: { type: 'OBJECT', properties: { nodeId: { type: 'STRING' } } } },
    ],
  }])!;
  const registry = new ToolCapabilityRegistry();
  registry.setDynamicTools(mappedTools);

  assert.equal(registry.isDynamicTool('ask_question'), false);
  assert.equal(registry.isDynamicTool('mcp_show_graph'), true);
  assert.ok(registry.getSchema('ask_question')!.params.questions.aliases?.includes('question'));
  assert.match(registry.getSchema('ask_question')!.params.questions.description || '', /question/i);

  const flat = { question: 'Which cache?', options: ['Redis', 'LRU'], is_multi_select: false };
  const normalized = normalizeToolCall('ask_question', flat, registry);
  assert.equal(normalized.name, 'ask_question');
  assert.deepEqual(normalized.args, {
    questions: [{ question: 'Which cache?', options: ['Redis', 'LRU'], is_multi_select: false }],
  });
});

test('D7: Hub resolves AskUserQuestion, ask_user_question, request_user_input aliases and updates schema description', () => {
  const registry = new ToolCapabilityRegistry();
  const desc = registry.getSchema('ask_question')!.params.questions.description || '';
  assert.equal(desc.includes('with text '), false, 'schema description must say question, not text');
  for (const alias of ['AskUserQuestion', 'ask_user_question', 'request_user_input', 'askQuestion', 'ask-question', 'question', 'prompt_user']) {
    const normalized = normalizeToolCall(alias, CANONICAL_ARGS, registry);
    assert.equal(normalized.name, 'ask_question', `alias "${alias}"`);
    assert.deepEqual(normalized.args, CANONICAL_ARGS);
  }
});

test('D8: normalizeToolCall normalizes JSON-string questions, text/prompt, choices, object options, multiSelect/multiple, string bools, and strips mapped keys', () => {
  const alt = {
    questions: [
      {
        text: 'Pick DB?',
        header: 'Database',
        choices: [{ label: 'Postgres' }, { label: 'SQLite', description: 'Embedded' }],
        multiSelect: 'true',
      },
      {
        prompt: 'Pick region?',
        options: [{ label: 'US', description: 'us-east-1' }, { label: 'EU' }],
        multiple: 'false',
      },
    ],
  };
  const r1 = normalizeToolCall('ask_question', alt);
  assert.deepEqual(r1.args, {
    questions: [
      { question: 'Pick DB?', options: ['Postgres', 'SQLite — Embedded'], is_multi_select: true },
      { question: 'Pick region?', options: ['US — us-east-1', 'EU'], is_multi_select: false },
    ],
  });

  // JSON-array string questions
  const r2 = normalizeToolCall('ask_question', {
    questions: JSON.stringify([{ prompt: 'Mode?', choices: ['Fast', 'Safe'], is_multi_select: 'false' }]),
  });
  assert.deepEqual(r2.args, {
    questions: [{ question: 'Mode?', options: ['Fast', 'Safe'], is_multi_select: false }],
  });
});

test('D9: OpenAICompatAdapter accumulates chunked tool names and ignores duplicate full-name resends', async () => {
  const adapter = new OpenAICompatAdapter('openai', 'https://api.openai.com/v1', 'sk-test');

  // Chunked name: "ask_" + "question"
  (adapter as any).fetchWithRetry = async () =>
    sseResponse([
      'data: {"id":"1","choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"ask_","arguments":""}}]},"finish_reason":null}]}\n\n',
      'data: {"id":"1","choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"question","arguments":"{\\"questions\\":[{\\"question\\":\\"Q?\\",\\"options\\":[\\"A\\",\\"B\\"]}]}"}}]},"finish_reason":null}]}\n\n',
      'data: {"id":"1","choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ]);
  const chunked: any[] = [];
  for await (const c of adapter.stream('gpt-4o', [{ role: 'user', content: 'hi' }])) {
    if (c.type === 'tool-call') chunked.push(c);
  }
  assert.equal(chunked.length, 1);
  assert.equal(chunked[0].name, 'ask_question');

  // Duplicate full-name resend by relay on argument delta chunks
  (adapter as any).fetchWithRetry = async () =>
    sseResponse([
      'data: {"id":"2","choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_2","function":{"name":"ask_question","arguments":"{\\"questions\\":"}}]},"finish_reason":null}]}\n\n',
      'data: {"id":"2","choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"ask_question","arguments":"[]}"}}]},"finish_reason":null}]}\n\n',
      'data: {"id":"2","choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ]);
  const repeated: any[] = [];
  for await (const c of adapter.stream('gpt-4o', [{ role: 'user', content: 'hi' }])) {
    if (c.type === 'tool-call') repeated.push(c);
  }
  assert.equal(repeated.length, 1);
  assert.equal(repeated[0].name, 'ask_question');
});

test('D10: GatewayResponsesAdapter reconciles un-emitted function_call items on response.completed/incomplete without duplicates', () => {
  // Completed-only function_call (no prior output_item.done)
  const s1 = createResponsesStreamState();
  const out1 = handleResponsesEvent({
    type: 'response.completed',
    response: {
      status: 'completed',
      output: [{ type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'ask_question', arguments: JSON.stringify(CANONICAL_ARGS) }],
    },
  }, s1);
  assert.equal(out1[0]?.type, 'tool-call');
  assert.equal(out1[0]?.name, 'ask_question');
  assert.equal(out1[0]?.id, 'call_1');
  assert.deepEqual(out1[0]?.args, CANONICAL_ARGS);
  assert.equal(out1.at(-1)?.type, 'done');

  // Incomplete-only function_call using accumulated args
  const s2 = createResponsesStreamState();
  handleResponsesEvent({ type: 'response.output_item.added', output_index: 0, item: { type: 'function_call', id: 'fc_2', name: 'ask_question' } }, s2);
  handleResponsesEvent({ type: 'response.function_call_arguments.delta', output_index: 0, delta: JSON.stringify(CANONICAL_ARGS) }, s2);
  const out2 = handleResponsesEvent({
    type: 'response.incomplete',
    response: {
      status: 'incomplete',
      incomplete_details: { reason: 'max_output_tokens' },
      output: [{ type: 'function_call', id: 'fc_2', call_id: 'call_2', name: 'ask_question', arguments: '' }],
    },
  }, s2);
  assert.equal(out2.filter((c) => c.type === 'tool-call').length, 1);
  assert.equal(out2[0]?.name, 'ask_question');
  assert.equal(out2.at(-1)?.finishReason, 'MAX_TOKENS');

  // Already emitted via output_item.done -> NOT duplicated on response.completed
  const s3 = createResponsesStreamState();
  const doneItem = handleResponsesEvent({
    type: 'response.output_item.done',
    output_index: 0,
    item: { type: 'function_call', id: 'fc_3', call_id: 'call_3', name: 'ask_question', arguments: JSON.stringify(CANONICAL_ARGS) },
  }, s3);
  assert.equal(doneItem.length, 1);
  const out3 = handleResponsesEvent({
    type: 'response.completed',
    response: {
      status: 'completed',
      output: [{ type: 'function_call', id: 'fc_3', call_id: 'call_3', name: 'ask_question', arguments: JSON.stringify(CANONICAL_ARGS) }],
    },
  }, s3);
  assert.equal(out3.filter((c) => c.type === 'tool-call').length, 0);
  assert.equal(out3.length, 1);
  assert.equal(out3[0]?.type, 'done');
});

test('C3-e2e: server.ts + engine.ts forwards input.toolConfig end-to-end to upstream OpenAI adapter', async () => {
  const captured: any[] = [];
  const upstream = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    captured.push(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    res.write('data: {"id":"c1","choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_q","function":{"name":"AskUser","arguments":""}}]},"finish_reason":null}]}\n\n');
    res.write('data: {"id":"c1","choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"Question","arguments":"{\\"question\\":\\"Pick one, A or B?\\",\\"choices\\":[{\\"label\\":\\"A\\"},{\\"label\\":\\"B\\"}],\\"multiSelect\\":\\"true\\"}"}}]},"finish_reason":null}]}\n\n');
    res.write('data: {"id":"c1","choices":[{"delta":{},"finish_reason":"tool_calls"}]}\n\n');
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
  const port = (upstream.address() as any).port;
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { writeSettings } = await import('../src/storage/settings.js');
  const token = 'askq-e2e-gateway-token-0123456789';
  writeSettings({
    PROXY_PORT: '0',
    API_PORT: '0',
    AG_GATEWAY_TOKEN: token,
    DASHBOARD_USER: 'admin',
    DASHBOARD_PASSWORD: 'askq-e2e-dashboard-password-01234',
    PROVIDER_PRIORITY: 'openai',
    OPENAI_API_KEY: 'sk-test-e2e-key-1234567890',
    OPENAI_BASE_URL: `http://127.0.0.1:${port}/v1`,
    PROXY_RETRIES: '0',
    LOG_LEVEL: 'error',
  });
  fs.writeFileSync(
    path.join(process.env.AG_GATEWAY_DATA_DIR!, 'models.json'),
    JSON.stringify({ _routing_mode: 'priority-chain', _provider_models: { demo: { openai: 'gpt-4o' } }, _compaction_enabled: false }),
  );
  const { config } = await import('../src/config.js');
  config.reload();
  const { startGateway } = await import('../src/server.js');
  const gw = await startGateway();
  try {
    const res = await fetch(`http://127.0.0.1:${gw.generationPort}/v1beta/models/demo:generateContent`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: '<GRILL_ME>Ask me.</GRILL_ME>' }] }],
        tools: [{ functionDeclarations: [ASK_QUESTION_OPENAPI_DECL] }],
        toolConfig: TOOL_CONFIG_FORCE_ASK,
      }),
    });
    assert.equal(res.status, 200);
    const body = await res.json() as any;
    assert.deepEqual(captured[0].tool_choice, { type: 'function', function: { name: 'ask_question' } });
    assert.equal('propertyOrdering' in captured[0].tools[0].function.parameters, false);
    assert.deepEqual(body.candidates[0].content.parts[0].functionCall, {
      id: 'call_q',
      name: 'ask_question',
      args: {
        questions: [{ question: 'Pick one, A or B?', options: ['A', 'B'], is_multi_select: true }],
      },
    });
  } finally {
    await gw.close();
    await new Promise<void>((resolve) => upstream.close(() => resolve()));
  }
});
