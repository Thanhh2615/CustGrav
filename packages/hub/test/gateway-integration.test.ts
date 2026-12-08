import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { BUILTIN_PROVIDERS } from '../src/providers/provider-catalog.js';

process.env.AG_GATEWAY_DATA_DIR ||= fs.mkdtempSync(path.join(os.tmpdir(), 'ag-gateway-integration-'));
const token = 'gateway-test-token-only-0123456789';
const password = 'dashboard-test-password-only-012345';
const basic = 'Basic ' + Buffer.from(`admin:${password}`).toString('base64');
let generation = '', dashboard = '', upstream: http.Server, instance: any;
let requested: { url: string; body: any; authorization?: string }[] = [];
let broken = false, midstream = false, mockTools = false, mockRealUsage = false;
let responseMode: 'normal' | 'empty-primary-sse' | 'empty-primary-json' | 'all-empty' | 'error-primary' | 'partial-error' | 'raw05-primary' = 'normal';
const setup = { _routing_mode: 'priority-chain', _provider_models: { demo: { openai: 'model-primary', nvidia: 'model-secondary' } }, _compaction_enabled: false };

before(async () => {
  upstream = http.createServer(async (req, res) => {
    const chunks: Buffer[] = []; for await (const chunk of req) chunks.push(Buffer.from(chunk));
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
    requested.push({ url: req.url || '', body, authorization: req.headers.authorization });
    if (req.url?.endsWith('/models')) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ data: [{ id: 'model-primary' }] })); return; }
    if (broken && req.url?.startsWith('/primary')) { res.writeHead(503); res.end('Provider unavailable'); return; }
    const primary = req.url?.startsWith('/primary');
    if (responseMode === 'empty-primary-json' && primary) { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: '' } }] })); return; }
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    if (responseMode === 'all-empty' || (primary && responseMode === 'empty-primary-sse')) { res.end('data: [DONE]\n\n'); return; }
    if (primary && responseMode === 'error-primary') { res.end('data: {"error":{"message":"private-upstream-details"}}\n\n'); return; }
    if (primary && responseMode === 'raw05-primary') {
      res.end([
        'data: {"id":"chatcmpl-keepalive","object":"chat.completion.chunk","created":0,"model":"keepalive","choices":[]}',
        'data: {"choices":[{"delta":{"content":"","role":"assistant"},"finish_reason":null,"index":0}],"created":1796566195,"id":"chatcmpl-5301dbff5a014678b3569bba","model":"claude-sonnet-5-5","object":"chat.completion.chunk"}',
        'data: {"choices":[{"delta":{},"finish_reason":"stop","index":0}],"created":1796566195,"id":"chatcmpl-5301dbff5a014678b3569bba","model":"claude-sonnet-5-5","object":"chat.completion.chunk"}',
        'data: {"choices":[],"created":1796566195,"id":"chatcmpl-5301dbff5a014678b3569bba","model":"claude-sonnet-5-5","object":"chat.completion.chunk","usage":{"prompt_tokens":769,"completion_tokens":0,"total_tokens":769}}',
        'data: [DONE]',
        'data: {"object":"chat.completion.chunk","choices":[{"index":0,"delta":{},"finish_reason":"error"}],"error":{"message":"Provider returned empty content","type":"server_error","code":"server_error"}}',
        'data: [DONE]',
      ].join('\n\n') + '\n\n');
      return;
    }
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Hello ' } }] })}\n\n`);
    if (responseMode === 'partial-error') { res.end('data: {"error":{"message":"private-upstream-details"}}\n\n'); return; }
    if (midstream) { setTimeout(() => res.destroy(), 25); return; }
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'world' } }] })}\n\n`);
    if (mockTools) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call-1', function: { name: 'lookup', arguments: '{"Limit":"2"}' } }] } }] })}\n\n`);
    }
    if (mockRealUsage) {
      res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'length' }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 321, completion_tokens: 64, prompt_tokens_details: { cached_tokens: 12 }, completion_tokens_details: { reasoning_tokens: 9 } } })}\n\n`);
    }
    res.end('data: [DONE]\n\n');
  });
  await new Promise<void>(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const port = (upstream.address() as any).port;
  const { writeSettings } = await import('../src/storage/settings.js');
  writeSettings({ PROXY_PORT: '0', API_PORT: '0', AG_GATEWAY_TOKEN: token, DASHBOARD_USER: 'admin', DASHBOARD_PASSWORD: password,
    PROVIDER_PRIORITY: 'openai,nvidia', OPENAI_API_KEY: 'fake-primary-key', NVIDIA_API_KEY: 'fake-secondary-key', OPENAI_BASE_URL: `http://127.0.0.1:${port}/primary/v1`, NVIDIA_BASE_URL: `http://127.0.0.1:${port}/secondary/v1`, PROXY_RETRIES: '0', LOG_LEVEL: 'error' });
  fs.writeFileSync(path.join(process.env.AG_GATEWAY_DATA_DIR!, 'models.json'), JSON.stringify(setup));
  const { startGateway } = await import('../src/server.js');
  instance = await startGateway();
  generation = `http://127.0.0.1:${instance.generationPort}`;
  dashboard = `http://127.0.0.1:${instance.dashboardPort}`;
});

after(async () => { await instance?.close(); await new Promise<void>(resolve => upstream?.close(() => resolve())); });
const api = (route: string, value?: unknown, method = value === undefined ? 'GET' : 'POST') => fetch(dashboard + route, { method, headers: { Authorization: basic, 'content-type': 'application/json' }, ...(value === undefined ? {} : { body: JSON.stringify(value) }) });
const generate = (stream = false, extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) => fetch(`${generation}/v1beta/models/demo:${stream ? 'streamGenerateContent?alt=sse' : 'generateContent'}`, { method: 'POST', headers: { 'x-goog-api-key': token, 'content-type': 'application/json', 'x-antigravity-conversation-id': 'test-conversation', ...headers }, body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: 'Test question' }] }], ...extra }) });

test('health is minimal, models require auth and expose no provider secrets', async () => {
  assert.equal((await fetch(generation + '/health')).status, 200);
  assert.equal((await fetch(generation + '/models')).status, 401);
  const response = await fetch(generation + '/models', { headers: { Authorization: `Bearer ${token}` } });
  const data = await response.json() as any;
  assert.equal(data.models[0].externalModelName, 'demo');
  assert.equal(data.models[0].provider, 'google');
  assert.equal(data.models[0].contextWindow, 128000);
  assert.equal(data.models[0].supportsVision, false);
  assert.equal(data.models[0].supportsThinking, false);
  assert.ok(!JSON.stringify(data).includes('fake-primary-key'));
});

test('dashboard login, authenticated APIs, and origin/host protection', async () => {
  assert.equal((await fetch(dashboard + '/api/config')).status, 401);
  assert.equal((await fetch(dashboard + '/login.html')).status, 200);
  const login = await fetch(dashboard + '/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password }) });
  assert.equal(login.status, 200); assert.match(login.headers.get('set-cookie') || '', /HttpOnly/);
  assert.equal((await fetch(dashboard + '/api/config', { headers: { cookie: (login.headers.get('set-cookie') || '').split(';')[0] } })).status, 200);
  assert.equal((await fetch(dashboard + '/api/status', { headers: { Authorization: basic, Origin: 'https://evil.invalid' } })).status, 403);
  assert.equal((await api('/api/auth/disable', {})).status, 400);
  const offlineChart = await fetch(dashboard + '/vendor/chart.umd.js');
  assert.equal(offlineChart.status, 200); assert.match(await offlineChart.text(), /Chart\.js/);
});

test('malformed dashboard request targets return 400 without stopping either listener', async () => {
  const status = await new Promise<number>((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port: instance.dashboardPort, path: '//[', method: 'GET' }, res => { res.resume(); res.on('end', () => resolve(res.statusCode!)); });
    req.on('error', reject); req.end();
  });
  assert.equal(status, 400);
  assert.equal((await fetch(dashboard + '/api/health')).status, 200);
  assert.equal((await fetch(generation + '/health')).status, 200);
});

test('config reads mask credentials while preserving nonsecret settings', async () => {
  assert.equal((await api('/api/config', { OAUTH_CLIENT_SECRET: 'fixture-private-client-secret' })).status, 400);
  // Legacy/CLI settings can still contain arbitrary secrets and must remain masked.
  (await import('../src/storage/settings.js')).writeSettings({ OAUTH_CLIENT_SECRET: 'fixture-private-client-secret' });
  const settings = await (await api('/api/config')).json() as any;
  for (const key of ['OPENAI_API_KEY', 'NVIDIA_API_KEY', 'AG_GATEWAY_TOKEN', 'DASHBOARD_PASSWORD', 'OAUTH_CLIENT_SECRET']) assert.equal(settings[key], '********');
  assert.match(settings.OPENAI_BASE_URL, /\/primary\/v1$/);
  assert.equal(settings.DASHBOARD_USER, 'admin');
  assert.ok(!JSON.stringify(settings).includes(password));
});

test('provider metadata and settings support every catalog entry without exposing credentials', async () => {
  assert.equal((await fetch(dashboard + '/api/providers')).status, 401);
  const metadata = await (await api('/api/providers')).json() as any;
  assert.deepEqual(metadata.providers.map((item: any) => item.id), BUILTIN_PROVIDERS.map(item => item.id));
  const secrets: Record<string, string> = {};
  const origin = `http://127.0.0.1:${(upstream.address() as any).port}`;
  for (const definition of BUILTIN_PROVIDERS.filter(item => ['together', 'huggingface', 'sambanova', 'siliconflow', 'novita', 'dashscope', 'deepseek', 'mistral', 'xai', 'cerebras', 'fireworks'].includes(item.id))) {
    const entry = metadata.providers.find((item: any) => item.id === definition.id);
    assert.equal(entry.envKey, definition.envKey);
    assert.equal(entry.baseUrlEnv, definition.baseUrlEnv);
    assert.equal(entry.baseUrl, definition.baseUrl);
    secrets[definition.envKey] = `fixture-private-${definition.id}-key`;
    secrets[definition.baseUrlEnv] = origin + '/providers/' + definition.id + new URL(definition.baseUrl).pathname;
  }
  secrets.HUGGINGFACE_API_KEY = '';
  secrets.HF_TOKEN = 'fixture-private-hf-alias-token';
  assert.equal((await api('/api/config', secrets)).status, 200);
  const status = await (await api('/api/status')).json() as any;
  assert.match(status.env.TOGETHER_API_KEY, /••••/);
  assert.match(status.env.HUGGINGFACE_API_KEY, /••••/);
  assert.equal(status.providers.find((item: any) => item.id === 'huggingface').hasKey, true);
  assert.ok(!JSON.stringify(status).includes('fixture-private-'));
  assert.ok(!JSON.stringify(metadata).includes('fixture-private-'));
});

test('invalid Workers AI dashboard updates leave settings and routing intact', async () => {
  const { initializeConfig } = await import('../src/storage/settings.js');
  const filename = initializeConfig();
  const before = fs.readFileSync(filename, 'utf8');
  const modelsFilename = path.join(process.env.AG_GATEWAY_DATA_DIR!, 'models.json');
  const modelsBefore = fs.readFileSync(modelsFilename, 'utf8');
  try {
    for (const badUrl of ['', 'https://api.cloudflare.com/client/v4/accounts/ACCOUNT_ID/ai/v1']) {
      const response = await api('/api/config', { PROVIDER_PRIORITY: 'workers-ai', WORKERS_AI_API_KEY: 'private-new-key', WORKERS_AI_BASE_URL: badUrl });
      assert.equal(response.status, 400);
      const error = await response.text();
      assert.match(error, /WORKERS_AI_BASE_URL|account/);
      assert.ok(!error.includes('private-new-key'));
      assert.equal(fs.readFileSync(filename, 'utf8'), before);
      assert.equal(fs.readFileSync(modelsFilename, 'utf8'), modelsBefore);
      assert.equal((await generate()).status, 200);
    }
  } finally {
    await api('/api/config', { PROVIDER_PRIORITY: 'openai,nvidia', WORKERS_AI_API_KEY: '', WORKERS_AI_BASE_URL: '' });
    await api('/api/models', setup);
  }
});

test('new provider selections actually route authenticated Gemini JSON and SSE requests after reload', async () => {
  try {
    for (const id of ['together', 'huggingface', 'sambanova', 'siliconflow', 'novita', 'dashscope', 'deepseek', 'mistral', 'xai', 'cerebras', 'fireworks']) {
      assert.equal((await api('/api/config', { PROVIDER_PRIORITY: id })).status, 200);
      assert.equal((await api('/api/models', { ...setup, _provider_models: { demo: { [id]: `model-${id}` } } })).status, 200);
      const response = await generate(); assert.equal(response.status, 200, id);
      const value = await response.json() as any;
      assert.equal(value.candidates[0].content.parts[0].text, 'Hello world', id);
      assert.equal(value.modelVersion, `model-${id}`, id);
      assert.match(requested.at(-1)!.url, new RegExp(`/providers/${id}/`));
      assert.equal(requested.at(-1)!.authorization, id === 'huggingface' ? 'Bearer fixture-private-hf-alias-token' : `Bearer fixture-private-${id}-key`);
      const stream = await generate(true); assert.equal(stream.status, 200, id);
      assert.match(await stream.text(), /Hello /);
    }
  } finally {
    await api('/api/config', { PROVIDER_PRIORITY: 'openai,nvidia' });
    await api('/api/models', setup);
  }
});

test('native Gemini JSON preserves text and usage; SSE contains unwrapped deltas exactly once', async () => {
  let response = await generate(); assert.equal(response.status, 200);
  const value = await response.json() as any;
  assert.equal(value.candidates[0].content.parts[0].text, 'Hello world');
  assert.ok(value.usageMetadata.promptTokenCount > 0); assert.equal(value.response, undefined);
  response = await generate(true); const sse = await response.text();
  const chunks = sse.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)));
  assert.equal(chunks.flatMap(c => c.candidates?.[0]?.content.parts || []).map(p => p.text || '').join(''), 'Hello world');
  assert.equal(chunks.at(-1).candidates[0].finishReason, 'STOP');
  assert.ok(chunks.every(c => !c.response));
  assert.equal(requested.at(-1)?.authorization, 'Bearer fake-primary-key');
});

test('tool calls flush at DONE and normalize against this request schema', async () => {
  mockTools = true;
  try {
    const response = await generate(false, { tools: [{ functionDeclarations: [{ name: 'lookup', parameters: { type: 'OBJECT', properties: { Limit: { type: 'INTEGER' } }, required: ['Limit'] } }] }] });
    const value = await response.json() as any;
    assert.deepEqual(value.candidates[0].content.parts.find((p:any) => p.functionCall)?.functionCall, { id: 'call-1', name: 'lookup', args: { Limit: 2 } });
  } finally { mockTools = false; }
});

test('provider/model fallback happens before output; partial streams are not retried', async () => {
  broken = true; const start = requested.length;
  try {
    const response = await generate(); assert.equal(response.status, 200);
    const value = await response.json() as any; assert.equal(value.modelVersion, 'model-secondary');
    assert.equal(requested.length - start, 2);
  } finally { broken = false; }
  midstream = true; const beforeFailure = requested.length;
  try {
    const response = await generate(true); const value = await response.text();
    assert.match(value, /Hello /); assert.match(value, /"error"/);
    assert.equal(requested.length - beforeFailure, 1, 'never switch providers after text has reached the caller');
  } finally { midstream = false; }
});

test('empty completions and SSE errors fail over before output; all-empty and partial-error requests fail', async () => {
  try {
    for (const mode of ['empty-primary-sse', 'empty-primary-json', 'error-primary'] as const) {
      responseMode = mode;
      const before = requested.length;
      const response = await generate();
      assert.equal(response.status, 200);
      assert.equal((await response.json() as any).modelVersion, 'model-secondary');
      assert.equal(requested.length - before, 2);
    }
    // Exercise the router's second/global fallback pass as well.
    await api('/api/models', { ...setup, _routing_mode: 'per-model-per-provider' });
    responseMode = 'empty-primary-sse';
    assert.equal((await (await generate()).json() as any).modelVersion, 'model-secondary');
    responseMode = 'all-empty';
    let response = await generate(); assert.equal(response.status, 502);
    assert.match(await response.text(), /empty completion/);
    await api('/api/models', setup);
    response = await generate(); assert.equal(response.status, 502);
    responseMode = 'partial-error';
    const before = requested.length;
    response = await generate(true);
    const stream = await response.text();
    assert.match(stream, /Hello /); assert.match(stream, /"error"/);
    assert.ok(!stream.includes('private-upstream-details'));
    assert.equal(requested.length - before, 1, 'a provider stream error must not duplicate partial output via failover');
  } finally { responseMode = 'normal'; await api('/api/models', setup); }
});

test('model matrix hot reload changes routing and authenticated model discovery', async () => {
  const update = { ...setup, _provider_models: { demo: { openai: 'renamed-model' }, additional: { openai: 'extra-model' } } };
  assert.equal((await api('/api/models', update)).status, 200);
  let response = await generate(); assert.equal((await response.json() as any).modelVersion, 'renamed-model');
  response = await fetch(generation + '/models', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await response.json() as any).models.length, 2);
  await api('/api/models', setup);
  const models = await api('/api/provider-models', { provider: 'openai', force: true });
  assert.ok((await models.json() as any).models.includes('model-primary'));
});

test('model import metadata follows configured context windows and explicit alias capabilities', async () => {
  const update = { ...setup, _context_windows: { demo: 8192 }, _model_capabilities: { demo: { supportsVision: true, supportsThinking: true } } };
  assert.equal((await api('/api/models', update)).status, 200);
  try {
    let response = await fetch(generation + '/models', { headers: { Authorization: `Bearer ${token}` } });
    const metadata = (await response.json() as any).models[0];
    assert.equal(metadata.contextWindow, 8192);
    assert.equal(metadata.supportsVision, true);
    assert.equal(metadata.supportsThinking, true);
    assert.equal((await api('/api/models', { ...update, _model_capabilities: { demo: { supportsVision: 'yes' } } })).status, 400);
    response = await fetch(generation + '/models', { headers: { Authorization: `Bearer ${token}` } });
    assert.equal((await response.json() as any).models[0].supportsVision, true, 'invalid capability updates preserve the previous configuration');
  } finally { await api('/api/models', setup); }
  const response = await fetch(generation + '/models', { headers: { Authorization: `Bearer ${token}` } });
  const metadata = (await response.json() as any).models[0];
  assert.equal(metadata.contextWindow, 128000);
  assert.equal(metadata.supportsVision, false);
  assert.equal(metadata.supportsThinking, false);
});

test('blocklists and rate limits reject before inference; settings reject auth disable and newline injection', async () => {
  await api('/api/blocklist', { blockedProviders: [], blockedModels: [], contentPatterns: ['Test question'] });
  const beforeBlocked = requested.length; assert.equal((await generate()).status, 403); assert.equal(requested.length, beforeBlocked);
  await api('/api/blocklist', { blockedProviders: [], blockedModels: [], contentPatterns: [] });
  await api('/api/rate-limit/reset', {});
  await api('/api/rate-limit', { globalMax: 1, providerMax: 1, windowMs: 60000 });
  assert.equal((await generate()).status, 200); assert.equal((await generate()).status, 429);
  await api('/api/rate-limit', { globalMax: 0, providerMax: 0, windowMs: 60000 });
  assert.equal((await api('/api/config', { DASHBOARD_PASSWORD: '' })).status, 500);
  assert.equal((await api('/api/config', { OPENAI_API_KEY: 'key\nAG_GATEWAY_TOKEN=stolen' })).status, 500);
});

test('SQLite history, sessions, search, pricing/cost, and replay are functional', async () => {
  await api('/api/pricing', { openai: { 'model-primary': { input: 10, output: 20 } } });
  await generate();
  const history = await (await api('/api/requests')).json() as any[];
  assert.ok(history.some(row => row.content === 'Hello world'));
  assert.ok(history.some(row => row.content.includes('Test question')));
  const sessions = await (await api('/api/sessions?date=' + new Date().toISOString().slice(0, 10))).json() as any[];
  assert.ok(sessions.some(row => row.file === 'test-conversation'));
  const rows = await (await api('/api/sessions/requests?file=test-conversation')).json() as any[];
  assert.ok(rows.length > 1);
  const search = await (await api('/api/search?q=Hello')).json() as any;
  assert.ok(search.requests.total > 0);
  const cost = await (await api('/api/cost?all=true')).json() as any;
  assert.ok(cost.total.total_cost > 0); assert.ok(cost.byModel.some((row: any) => row.key === 'demo'));
  assert.equal(cost.total.totalRequests, history.filter((row:any) => row.direction === 'outgoing').length);
  const replay = await (await api('/api/replay', { model: 'demo', requestId: history.find(row => row.direction === 'outgoing' && row.content === 'Hello world').id })).json() as any;
  assert.equal(replay.text, 'Hello world');
  const disk = new DatabaseSync(path.join(process.env.AG_GATEWAY_DATA_DIR!, 'data', 'gateway.db'), { readOnly: true });
  assert.ok((disk.prepare('select count(*) as count from requests').get() as any).count > 0); disk.close();
});

test('history replay restores the full original request from incoming or outgoing IDs and records the new result', async () => {
  const text = 'Replay full prompt '.repeat(70) + 'preserve-this-tail';
  const input = {
    contents: [{ role: 'user', parts: [{ text }] }, { role: 'model', parts: [{ text: 'Earlier assistant turn' }] }, { role: 'user', parts: [{ text: 'Follow-up question' }] }],
    systemInstruction: { parts: [{ text: 'Original system instruction' }] },
    tools: [{ functionDeclarations: [{ name: 'lookup', description: 'A test tool', parameters: { type: 'OBJECT', properties: { Limit: { type: 'INTEGER' } } } }] }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 256 },
  };
  await generate(false, input, { 'x-antigravity-conversation-id': 'replay-fixture' });
  const originalPayload = structuredClone(requested.at(-1)!.body);
  const history = await (await api('/api/sessions/requests?file=replay-fixture')).json() as any[];
  const incoming = history.find(row => row.direction === 'incoming');
  const outgoing = history.find(row => row.direction === 'outgoing');
  assert.ok(incoming && outgoing);
  assert.equal(incoming.request_json, undefined, 'snapshots are fetched by ID internally, not included in history lists');
  await api('/api/models', { ...setup, _provider_models: { ...setup._provider_models, 'replay-alias': { openai: 'model-replay' } } });
  try {
    for (const requestId of [incoming.id, outgoing.id]) {
      const response = await api('/api/replay', { requestId, model: 'replay-alias' });
      assert.equal(response.status, 200);
      const replay = await response.json() as any;
      assert.equal(replay.text, 'Hello world');
      assert.deepEqual(requested.at(-1)!.body, { ...originalPayload, model: 'model-replay' });
    }
    assert.equal((await api('/api/replay', { requestId: outgoing.id, model: 'missing-alias' })).status, 400);
    assert.equal((await api('/api/replay', { requestId: 'not-a-saved-request', model: 'demo' })).status, 404);
    const after = await (await api('/api/requests')).json() as any[];
    assert.ok(after.filter(row => row.model === 'replay-alias' && row.direction === 'outgoing').length >= 2);
    const disk = new DatabaseSync(path.join(process.env.AG_GATEWAY_DATA_DIR!, 'data', 'gateway.db'), { readOnly: true });
    assert.deepEqual(JSON.parse((disk.prepare('SELECT input_json FROM request_snapshots WHERE request_id = ?').get(incoming.id) as any).input_json), input);
    disk.close();
    await api('/api/sessions?file=replay-fixture', undefined, 'DELETE');
    assert.equal((await api('/api/replay', { requestId: outgoing.id, model: 'demo' })).status, 404);
  } finally { await api('/api/models', setup); }
});

test('remote listeners require explicit opt-in and strong credentials', async () => {
  const old = process.env.AG_GATEWAY_HOST; process.env.AG_GATEWAY_HOST = '0.0.0.0';
  const { startGateway } = await import('../src/server.js');
  try { await assert.rejects(startGateway(), /requires AG_GATEWAY_REMOTE/); }
  finally { if (old === undefined) delete process.env.AG_GATEWAY_HOST; else process.env.AG_GATEWAY_HOST = old; }
});

test('reasoning options and opt-in context compaction affect upstream payloads', async () => {
  await api('/api/reasoning-effort', { model: 'demo', effort: 'low' });
  await generate(); assert.equal(requested.at(-1)?.body.reasoning_effort, 'low');
  await api('/api/reasoning-effort', { model: 'demo', effort: 'default' });
  const compact = { ...setup, _compaction_enabled: true, _compaction_threshold: 0.5, _compaction_tail_turns: 1, _context_windows: { demo: 256 } };
  assert.equal((await api('/api/models', compact)).status, 200);
  const start = requested.length;
  const contents = [
    { role: 'user', parts: [{ text: 'earlier context '.repeat(500) }] },
    { role: 'model', parts: [{ text: 'old answer' }] },
    { role: 'user', parts: [{ text: 'recent question' }] },
    { role: 'model', parts: [{ text: 'recent answer' }] },
    { role: 'user', parts: [{ text: 'continue' }] },
  ];
  const response = await generate(false, { contents }); assert.equal(response.status, 200);
  assert.equal(requested.length - start, 2, 'summary request followed by generation');
  assert.ok(requested.at(-1)?.body.messages.some((m:any) => String(m.content).includes('[Context compacted]')));
  await api('/api/models', setup);
});

test('compaction effort overrides only the summary request and settings reload restores inheritance', async () => {
  const compact = { ...setup, _compaction_enabled: true, _compaction_threshold: 0.5, _compaction_tail_turns: 1, _context_windows: { demo: 256 } };
  const contents = [
    { role: 'user', parts: [{ text: 'earlier context '.repeat(500) }] },
    { role: 'model', parts: [{ text: 'old answer' }] },
    { role: 'user', parts: [{ text: 'recent question' }] },
    { role: 'model', parts: [{ text: 'recent answer' }] },
    { role: 'user', parts: [{ text: 'continue' }] },
  ];
  assert.equal((await api('/api/reasoning-effort', { model: 'demo', effort: 'high' })).status, 200);
  try {
    for (const effort of ['low', 'none']) {
      assert.equal((await api('/api/models', { ...compact, _compaction_reasoning_effort: effort })).status, 200);
      assert.equal((await (await api('/api/status')).json() as any).compactionReasoningEffort, effort);
      const start = requested.length;
      assert.equal((await generate(false, { contents })).status, 200);
      const calls = requested.slice(start);
      assert.equal(calls.length, 2, 'one summary and one final generation');
      assert.match(calls[0].body.messages[0].content, /^You are a conversation summarizer\./);
      assert.equal(calls[0].body.reasoning_effort, effort);
      assert.equal(calls[0].body.temperature, undefined, 'explicit effort avoids conflicting temperature');
      assert.equal(calls[1].body.reasoning_effort, 'high', 'normal chat retains its configured effort');
      assert.ok(calls[1].body.messages.some((m: any) => String(m.content).includes('[Context compacted]')));
    }
    assert.equal((await api('/api/models', compact)).status, 200);
    assert.equal((await (await api('/api/status')).json() as any).compactionReasoningEffort, 'inherit');
    const start = requested.length;
    assert.equal((await generate(false, { contents })).status, 200);
    assert.equal(requested[start].body.temperature, 0.3, 'inherit preserves previous summary behavior');
    assert.equal(requested[start + 1].body.reasoning_effort, 'high');
  } finally {
    await api('/api/models', setup);
    await api('/api/reasoning-effort', { model: 'demo', effort: 'default' });
  }
});

test('invalid compaction effort updates preserve the complete saved settings and model routing', async () => {
  const envFile = path.join(process.env.AG_GATEWAY_DATA_DIR!, '.env');
  const modelsFile = path.join(process.env.AG_GATEWAY_DATA_DIR!, 'models.json');
  const beforeEnv = fs.readFileSync(envFile, 'utf8');
  const beforeModels = fs.readFileSync(modelsFile, 'utf8');
  assert.equal((await api('/api/config', { COMPACTION_REASONING_EFFORT: 'turbo', LOG_LEVEL: 'debug' })).status, 400);
  assert.equal(fs.readFileSync(envFile, 'utf8'), beforeEnv);
  assert.equal((await api('/api/models', { ...setup, _compaction_reasoning_effort: 'turbo', _provider_models: {} })).status, 400);
  assert.equal(fs.readFileSync(modelsFile, 'utf8'), beforeModels);
  assert.equal((await generate()).status, 200);
});

test('native compaction metadata crosses the gateway without a nested summary and never changes ordinary chat effort', async () => {
  const compact = { ...setup, _compaction_enabled: true, _compaction_threshold: 0.5, _compaction_tail_turns: 1, _compaction_reasoning_effort: 'low', _context_windows: { demo: 256 } };
  const contents = [
    { role: 'user', parts: [{ text: 'native summary context '.repeat(500) }] },
    { role: 'model', parts: [{ text: 'old answer' }] },
    { role: 'user', parts: [{ text: 'recent question' }] },
    { role: 'model', parts: [{ text: 'recent answer' }] },
    { role: 'user', parts: [{ text: 'compact this history' }] },
  ];
  assert.equal((await api('/api/models', compact)).status, 200);
  assert.equal((await api('/api/reasoning-effort', { model: 'demo', effort: 'high' })).status, 200);
  try {
    for (const stream of [false, true]) {
      const start = requested.length;
      const response = await generate(stream, {
        contents,
        generationConfig: { compactionReasoningEffort: 'none', maxOutputTokens: 2048, temperature: 0.8, topP: 0.9, topK: 40 },
      });
      assert.equal(response.status, 200);
      await response.text();
      assert.equal(requested.length - start, 1, 'native compaction must not trigger a second gateway summary');
      assert.equal(requested[start].body.reasoning_effort, 'none');
      assert.equal(requested[start].body.temperature, undefined);
      assert.equal(requested[start].body.top_p, undefined);
      assert.equal(requested[start].body.compactionReasoningEffort, undefined, 'internal metadata stays off provider payloads');
    }
    const normal = await generate();
    assert.equal(normal.status, 200);
    await normal.text();
    assert.equal(requested.at(-1)?.body.reasoning_effort, 'high');
    const start = requested.length;
    const invalid = await generate(false, { generationConfig: { compactionReasoningEffort: 'turbo' } });
    assert.equal(invalid.status, 400);
    assert.equal(requested.length, start, 'invalid effort is rejected before inference');
  } finally {
    await api('/api/models', setup);
    await api('/api/reasoning-effort', { model: 'demo', effort: 'default' });
  }
});

test('applied local endpoints are routable and persist separately', async () => {
  const port = (upstream.address() as any).port;
  const provider = { id: 'testlocal', label: 'Local test', online: true, baseUrl: `http://127.0.0.1:${port}/secondary/v1`, models: ['local-model'], capabilities: { supportsTools: true, supportsStreaming: true, supportsReasoning: false, supportsSystemMessages: true } };
  const applied = await api('/api/local/apply', { providers: [provider] }); assert.equal(applied.status, 200);
  await api('/api/models', { ...setup, _routing_mode: 'per-model-per-provider', _provider_models: { demo: { testlocal: 'local-model' } } });
  const response = await generate(); assert.equal((await response.json() as any).modelVersion, 'local-model');
  const stored = JSON.parse(fs.readFileSync(path.join(process.env.AG_GATEWAY_DATA_DIR!, 'local-providers.json'), 'utf8'));
  assert.equal(stored[0].id, 'testlocal');
  await api('/api/local/apply', { providers: [] }); await api('/api/models', setup);
});

test('invalid matrix updates preserve working routes and key/base URL reload invalidates adapters', async () => {
  assert.equal((await api('/api/models', { _provider_models: { broken: null } })).status, 400);
  const response = await generate(); assert.equal(response.status, 200);
  await api('/api/config', { OPENAI_API_KEY: 'fake-rotated-key' });
  await generate(); assert.equal(requested.at(-1)?.authorization, 'Bearer fake-rotated-key');
  await api('/api/config', { OPENAI_API_KEY: 'fake-primary-key' });
  const envFile = path.join(process.env.AG_GATEWAY_DATA_DIR!, '.env');
  const original = fs.readFileSync(envFile, 'utf8');
  fs.writeFileSync(envFile, original.replace(/^DASHBOARD_PASSWORD=.*$/m, 'DASHBOARD_PASSWORD='));
  await api('/api/reload', {});
  assert.equal((await fetch(dashboard + '/api/config')).status, 401, 'invalid disk credentials must never make the dashboard public');
  fs.writeFileSync(envFile, original);
});

test('safe CLI status reports only gateway and config is masked by default', async () => {
  const run = (args:string[]) => new Promise<string>((resolve, reject) => {
    const child = spawn(process.execPath, ['dist/cli.js', ...args], { env: process.env, windowsHide: true });
    let result = ''; child.stdout.on('data', c => result += c); child.stderr.on('data', c => result += c);
    child.on('exit', code => code ? reject(new Error(result)) : resolve(result));
  });
  assert.match(await run(['status']), /custgrav-hub/);
  const shown = await run(['config']); assert.ok(!shown.includes(token)); assert.match(shown, /\*{8}/);
});

test('webhook configure/config/test endpoints block SSRF targets with 400 and never echo upstream body', async () => {
  for (const blockedUrl of ['http://127.0.0.1:1/hook', 'http://169.254.169.254/latest/meta-data', 'file:///etc/passwd']) {
    const cfgRes = await api('/api/webhook/configure', { url: blockedUrl });
    assert.equal(cfgRes.status, 400, `configure must reject ${blockedUrl}`);
    const envRes = await api('/api/config', { FAILOVER_WEBHOOK_URL: blockedUrl });
    assert.equal(envRes.status, 400, `/api/config must reject ${blockedUrl}`);
  }
  // Force a blocked URL directly into config to verify /api/webhook-test still validates before fetching.
  const { config: gwConfig } = await import('../src/config.js');
  const prevUrl = gwConfig.failoverWebhookUrl;
  gwConfig.failoverWebhookUrl = 'http://127.0.0.1:1/secret';
  try {
    const testRes = await api('/api/webhook-test', {});
    assert.equal(testRes.status, 400);
    const body = await testRes.json() as Record<string, unknown>;
    assert.equal(body.ok, false);
    assert.equal('body' in body, false);
  } finally {
    gwConfig.failoverWebhookUrl = prevUrl;
  }
});

test('POST /admin/shutdown enforces AG_GATEWAY_ADMIN_TOKEN when configured', async () => {
  const prevAdmin = process.env.AG_GATEWAY_ADMIN_TOKEN;
  process.env.AG_GATEWAY_ADMIN_TOKEN = 'super-secret-admin-shutdown-token';
  try {
    const wrongTokenRes = await fetch(generation + '/admin/shutdown', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(wrongTokenRes.status, 401);
    assert.equal((await fetch(generation + '/health')).status, 200);
  } finally {
    if (prevAdmin === undefined) delete process.env.AG_GATEWAY_ADMIN_TOKEN;
    else process.env.AG_GATEWAY_ADMIN_TOKEN = prevAdmin;
  }
});

test('compaction runs before injectContext so injected system instructions are preserved after compaction', async () => {
  const compact = { ...setup, _compaction_enabled: true, _compaction_threshold: 0.5, _compaction_tail_turns: 1, _context_windows: { demo: 256 } };
  assert.equal((await api('/api/models', compact)).status, 200);
  assert.equal((await api('/api/config', { CONTEXT_STRIP_MODE: 'strip' })).status, 200);
  try {
    const start = requested.length;
    const response = await generate(false, {
      systemInstruction: { parts: [{ text: 'KEEP-THIS-SYSTEM-PROMPT' }] },
      contents: [
        { role: 'user', parts: [{ text: 'old turn '.repeat(300) }] },
        { role: 'model', parts: [{ text: 'old answer '.repeat(300) }] },
        { role: 'user', parts: [{ text: 'latest question' }] },
      ],
    });
    assert.equal(response.status, 200);
    await response.text();
    const calls = requested.slice(start);
    assert.ok(calls.length >= 2, 'expected summarization call followed by main call');
    const finalMessages = calls.at(-1)!.body.messages as Array<{ role: string; content: string }>;
    assert.equal(finalMessages[0]?.role, 'system');
    assert.match(finalMessages[0]?.content || '', /KEEP-THIS-SYSTEM-PROMPT/);
    // Ensure summarization call itself did not receive the injected Antigravity context system block.
    assert.equal(calls[0].body.messages.some((m: { role: string }) => m.role === 'system'), false);
  } finally {
    await api('/api/config', { CONTEXT_STRIP_MODE: 'passthrough' });
    await api('/api/models', setup);
  }
});

test('real upstream usage and finish_reason propagate to Gemini JSON and SSE responses', async () => {
  mockRealUsage = true;
  try {
    const jsonRes = await generate(false);
    assert.equal(jsonRes.status, 200);
    const body = await jsonRes.json() as any;
    assert.equal(body.candidates[0].finishReason, 'MAX_TOKENS');
    assert.deepEqual(body.usageMetadata, {
      promptTokenCount: 321,
      candidatesTokenCount: 55,
      totalTokenCount: 385,
      cachedContentTokenCount: 12,
      thoughtsTokenCount: 9,
    });
    const sseRes = await generate(true);
    assert.equal(sseRes.status, 200);
    const sse = await sseRes.text();
    const chunks = sse.split('\n').filter(l => l.startsWith('data: ')).map(l => JSON.parse(l.slice(6)));
    const last = chunks.at(-1);
    assert.equal(last.candidates[0].finishReason, 'MAX_TOKENS');
    assert.equal(last.usageMetadata.promptTokenCount, 321);
    assert.equal(last.usageMetadata.candidatesTokenCount, 55);
    assert.equal(last.usageMetadata.thoughtsTokenCount, 9);
    assert.equal(last.usageMetadata.totalTokenCount, 385);

    // requestStore / SQLite must persist finish_reason alongside real usage tokens
    const db = new DatabaseSync(path.join(process.env.AG_GATEWAY_DATA_DIR!, 'data', 'gateway.db'), { readOnly: true });
    try {
      const row = db.prepare("SELECT finish_reason, prompt_tokens, output_tokens FROM requests WHERE direction = 'outgoing' ORDER BY timestamp DESC LIMIT 1").get() as any;
      assert.equal(row.finish_reason, 'MAX_TOKENS');
      assert.equal(row.prompt_tokens, 321);
      assert.equal(row.output_tokens, 55);
    } finally {
      db.close();
    }

    // generateResponse must also preserve real usage & finishReason
    const { generateResponse } = await import('../src/engine.js');
    const direct = await generateResponse({ messages: [{ role: 'user', content: 'direct test' }] } as any, 'demo');
    assert.equal(direct.finishReason, 'MAX_TOKENS');
    assert.deepEqual(direct.usage, { inputTokens: 321, outputTokens: 55, cachedTokens: 12, thoughtTokens: 9, totalTokens: 385 });
  } finally {
    mockRealUsage = false;
  }
});

test('fallback prompt token estimate does not double-count system instructions after injectContext', async () => {
  const hugeSystem = 'S'.repeat(4000);
  const res = await generate(false, {
    systemInstruction: { parts: [{ text: hugeSystem }] },
    contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
  });
  assert.equal(res.status, 200);
  const body = await res.json() as any;
  // 4000 chars / 4 = 1000 tokens; double-counting would exceed 2000 tokens!
  assert.ok(body.usageMetadata.promptTokenCount < 1600, `expected single-counted system tokens, got ${body.usageMetadata.promptTokenCount}`);
});

test('D3: server usage helper avoids thoughtTokens double-count (100/30/20 -> 150) and raw_05 fails over to secondary', async () => {
  const { buildGeminiUsageMetadata } = await import('../src/server.js');
  assert.deepEqual(
    buildGeminiUsageMetadata({ inputTokens: 100, outputTokens: 30, thoughtTokens: 20 }, 0, 0),
    { promptTokenCount: 100, candidatesTokenCount: 30, thoughtsTokenCount: 20, totalTokenCount: 150 },
  );
  responseMode = 'raw05-primary';
  const before = requested.length;
  try {
    const res = await generate(false);
    assert.equal(res.status, 200);
    const body = await res.json() as any;
    assert.equal(body.modelVersion, 'model-secondary');
    assert.equal(body.candidates[0].content.parts[0].text, 'Hello world');
    assert.equal(requested.length - before, 2);
  } finally {
    responseMode = 'normal';
  }
});

test('POST /api/reasoning-effort validates against shared VALID_REASONING_EFFORTS from kernel', async () => {
  try {
    for (const effort of ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'default']) {
      const ok = await api('/api/reasoning-effort', { model: 'demo', effort });
      assert.equal(ok.status, 200, `expected 200 for effort=${effort}`);
    }
    const invalid = await api('/api/reasoning-effort', { model: 'demo', effort: 'turbo' });
    assert.equal(invalid.status, 400);
    const invalidBody = await invalid.json() as any;
    assert.match(invalidBody.error, /xhigh/);
    assert.match(invalidBody.error, /minimal/);
    const nonString = await api('/api/reasoning-effort', { model: 'demo', effort: 123 });
    assert.equal(nonString.status, 400);
  } finally {
    await api('/api/reasoning-effort', { model: 'demo', effort: 'default' });
  }
});

test('hub forwards thoughtSignature and redactedThinking across streaming and non-streaming responses', async () => {
  const { getRouter } = await import('../src/engine.js');
  const router = getRouter();
  const originalExecute = router.execute.bind(router);
  router.execute = (async function* () {
    yield { type: 'thought', content: 'step 1', provider: 'mock', resolvedModel: 'claude-test' };
    yield { type: 'thought', content: '', thoughtSignature: 'EqoBCkYIAxgC', provider: 'mock', resolvedModel: 'claude-test' };
    yield { type: 'thought', content: '', redactedThinking: 'cmVkYWN0ZWQ=', provider: 'mock', resolvedModel: 'claude-test' };
    yield { type: 'thought', content: 'step 2', provider: 'mock', resolvedModel: 'claude-test' };
    yield { type: 'thought', content: '', thoughtSignature: 'ErMBCkYIAxgD', provider: 'mock', resolvedModel: 'claude-test' };
    yield { type: 'text', content: 'final answer', provider: 'mock', resolvedModel: 'claude-test' };
    yield { type: 'done', finishReason: 'STOP', provider: 'mock', resolvedModel: 'claude-test' };
  }) as typeof router.execute;
  try {
    const streamRes = await generate(true);
    assert.equal(streamRes.status, 200);
    const sseText = await streamRes.text();
    const events = sseText
      .split('\n\n')
      .filter(line => line.startsWith('data: '))
      .map(line => JSON.parse(line.slice(6)));
    const allStreamParts = events.flatMap((ev: any) => ev.candidates?.[0]?.content?.parts ?? []);
    assert.ok(allStreamParts.some((p: any) => p.thought === true && p.thoughtSignature === 'EqoBCkYIAxgC'));
    assert.ok(allStreamParts.some((p: any) => p.thought === true && p.redactedThinking === 'cmVkYWN0ZWQ='));
    assert.ok(allStreamParts.some((p: any) => p.thought === true && p.thoughtSignature === 'ErMBCkYIAxgD'));

    const unaryRes = await generate(false);
    assert.equal(unaryRes.status, 200);
    const unaryBody = await unaryRes.json() as any;
    const unaryParts = unaryBody.candidates?.[0]?.content?.parts ?? [];
    const thoughtOnly = unaryParts.filter((p: any) => p.thought === true);
    assert.deepEqual(thoughtOnly, [
      { thought: true, text: 'step 1', thoughtSignature: 'EqoBCkYIAxgC' },
      { thought: true, text: '', redactedThinking: 'cmVkYWN0ZWQ=' },
      { thought: true, text: 'step 2', thoughtSignature: 'ErMBCkYIAxgD' },
    ]);
  } finally {
    router.execute = originalExecute;
  }
});

test('POST /api/config syncs COMPACTION_MODEL into models._compaction_model and deletes it when cleared', async () => {
  try {
    assert.equal((await api('/api/config', { COMPACTION_MODEL: '  demo-summary  ' })).status, 200);
    const setModels = (await (await api('/api/models')).json()) as { _compaction_model?: string };
    assert.equal(setModels._compaction_model, 'demo-summary');

    assert.equal((await api('/api/config', { COMPACTION_MODEL: '' })).status, 200);
    const clearedModels = (await (await api('/api/models')).json()) as { _compaction_model?: string };
    assert.equal(clearedModels._compaction_model, undefined);
  } finally {
    await api('/api/config', { COMPACTION_MODEL: '' });
    await api('/api/models', setup);
  }
});

test('GET /models returns deterministic ETag, 304 on matching If-None-Match, rejects unauthenticated conditional requests with 401, and updates ETag when models change', async () => {
  try {
    const unauthConditional = await fetch(generation + '/models', {
      headers: { 'If-None-Match': '*' },
    });
    assert.equal(unauthConditional.status, 401);

    const first = await fetch(generation + '/models', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(first.status, 200);
    const etag = first.headers.get('etag');
    assert.ok(etag);
    assert.match(etag, /^"[0-9a-f]{64}"$/);
    assert.equal(first.headers.get('cache-control'), 'no-store');
    assert.equal(first.headers.get('x-content-type-options'), 'nosniff');

    const firstBeta = await fetch(generation + '/v1beta/models', {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(firstBeta.status, 200);
    assert.equal(firstBeta.headers.get('etag'), etag);

    for (const inm of [etag, `W/${etag}`, `"other", ${etag}`]) {
      const notMod = await fetch(generation + '/models', {
        headers: { Authorization: `Bearer ${token}`, 'If-None-Match': inm },
      });
      assert.equal(notMod.status, 304);
      assert.equal(notMod.headers.get('etag'), etag);
      assert.equal(notMod.headers.get('cache-control'), 'no-store');
      assert.equal(notMod.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(await notMod.text(), '');
    }

    assert.equal(
      (
        await api('/api/models', {
          ...setup,
          _provider_models: {
            ...setup._provider_models,
            'etag-extra': { openai: 'model-etag-extra' },
          },
        })
      ).status,
      200,
    );

    const updated = await fetch(generation + '/models', {
      headers: { Authorization: `Bearer ${token}`, 'If-None-Match': etag },
    });
    assert.equal(updated.status, 200);
    const newEtag = updated.headers.get('etag');
    assert.ok(newEtag);
    assert.match(newEtag, /^"[0-9a-f]{64}"$/);
    assert.notEqual(newEtag, etag);
    const updatedBody = (await updated.json()) as { models: Array<{ externalModelName: string }> };
    assert.ok(updatedBody.models.some((m) => m.externalModelName === 'etag-extra'));
  } finally {
    await api('/api/models', setup);
  }
});
