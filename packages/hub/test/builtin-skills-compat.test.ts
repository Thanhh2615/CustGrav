import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { mapContentsToMessages, mapTools } from '../src/mapper.js';
import { ToolCapabilityRegistry } from '../src/tool-capabilities.js';
import { normalizeToolCall } from '../src/tool-normalizer.js';
import { ANTIGRAVITY_CONTEXT } from '../src/context/antigravity-context.js';

const V2_RUN_COMMAND_DECL = {
  name: 'run_command',
  description: 'Execute a command',
  parameters: {
    type: 'OBJECT',
    properties: {
      CommandLine: { type: 'STRING' },
      toolSummary: { type: 'STRING' },
      WaitMsBeforeAsync: { type: 'INTEGER' },
    },
    required: ['CommandLine', 'toolSummary', 'WaitMsBeforeAsync'],
  },
};

function makeRegistry(declarations: Array<Record<string, unknown>>): ToolCapabilityRegistry {
  const mapped = mapTools([{ functionDeclarations: declarations as any }])!;
  const reg = new ToolCapabilityRegistry();
  reg.setDynamicTools(mapped);
  return reg;
}

describe('BUG-8: schema-aware internal param handling and run_command toolSummary', () => {
  test('BUG-8a: preserves explicit and PascalCase ToolSummary when declared in live schema', () => {
    const reg = makeRegistry([V2_RUN_COMMAND_DECL]);

    const direct = normalizeToolCall(
      'run_command',
      { CommandLine: 'git status', WaitMsBeforeAsync: 5000, toolSummary: 'Git status check' },
      reg,
    );
    assert.equal(direct.name, 'run_command');
    assert.equal(direct.args.toolSummary, 'Git status check');

    const pascal = normalizeToolCall(
      'exec',
      { command: 'git diff', WaitMsBeforeAsync: 5000, ToolSummary: 'Git diff check' },
      reg,
    );
    assert.equal(pascal.name, 'run_command');
    assert.equal(pascal.args.CommandLine, 'git diff');
    assert.equal(pascal.args.toolSummary, 'Git diff check');
    assert.equal('ToolSummary' in pascal.args, false);
  });

  test('BUG-8b: fills default toolSummary when required on run_command and missing or blank', () => {
    const reg = makeRegistry([V2_RUN_COMMAND_DECL]);

    const missing = normalizeToolCall('run_command', { CommandLine: 'git status', WaitMsBeforeAsync: 5000 }, reg);
    assert.equal(missing.args.toolSummary, 'Run shell command');
    assert.equal(missing.fixed, true);

    const blank = normalizeToolCall(
      'run_command',
      { CommandLine: 'git status', WaitMsBeforeAsync: 5000, toolSummary: '   ' },
      reg,
    );
    assert.equal(blank.args.toolSummary, 'Run shell command');
    assert.equal(blank.fixed, true);
  });

  test('BUG-8c: does not fill optional toolSummary and warns for required dynamic toolAction without default', () => {
    const reg = makeRegistry([
      {
        name: 'run_command',
        description: 'Execute a command',
        parameters: {
          type: 'OBJECT',
          properties: {
            CommandLine: { type: 'STRING' },
            toolSummary: { type: 'STRING' },
          },
          required: ['CommandLine'],
        },
      },
      {
        name: 'custom_runner',
        description: 'Custom tool',
        parameters: {
          type: 'OBJECT',
          properties: {
            toolAction: { type: 'STRING' },
          },
          required: ['toolAction'],
        },
      },
    ]);

    const optional = normalizeToolCall('run_command', { CommandLine: 'echo hi' }, reg);
    assert.equal('toolSummary' in optional.args, false);

    const reqDynamic = normalizeToolCall('custom_runner', {}, reg);
    assert.ok(reqDynamic.warnings?.some((w) => w.includes('toolAction')));
  });

  test('BUG-8d: strips undeclared toolAction/toolSummary without fuzzy-hijacking manage_task.Action', () => {
    const reg = makeRegistry([
      {
        name: 'manage_task',
        description: 'Manage tasks',
        parameters: {
          type: 'OBJECT',
          properties: {
            Action: { type: 'STRING' },
          },
          required: ['Action'],
        },
      },
    ]);

    const res = normalizeToolCall(
      'manage_task',
      { Action: 'status', toolAction: 'should-be-stripped', toolSummary: 'noise', ToolSummary: 'noise2' },
      reg,
    );
    assert.equal(res.args.Action, 'status');
    assert.equal('toolAction' in res.args, false);
    assert.equal('toolSummary' in res.args, false);
    assert.equal('ToolSummary' in res.args, false);
  });

  test('BUG-8e: engine streamResponse preserves declared toolSummary and strips undeclared toolAction end-to-end', async () => {
    const engineSrc = fs.readFileSync(new URL('../src/engine.ts', import.meta.url), 'utf8');
    assert.equal(
      engineSrc.includes('!ANTIGRAVITY_INTERNAL_ONLY.has(key)'),
      false,
      'engine.ts must not unconditionally strip ANTIGRAVITY_INTERNAL_ONLY',
    );

    const upstream = http.createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        const payload = {
          id: 'chatcmpl_bug8',
          choices: [
            {
              index: 0,
              delta: {
                tool_calls: [
                  {
                    index: 0,
                    id: 'call_rc_1',
                    type: 'function',
                    function: {
                      name: 'run_command',
                      arguments: JSON.stringify({
                        CommandLine: 'git status',
                        WaitMsBeforeAsync: 5000,
                        toolSummary: 'Git status check',
                        toolAction: 'undeclared-internal',
                      }),
                    },
                  },
                ],
              },
              finish_reason: null,
            },
          ],
        };
        const done = {
          id: 'chatcmpl_bug8',
          choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }],
        };
        res.end(`data: ${JSON.stringify(payload)}\n\ndata: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`);
      });
    });

    await new Promise<void>((resolve) => upstream.listen(0, '127.0.0.1', resolve));
    const upstreamAddr = upstream.address() as { port: number };
    const { writeSettings } = await import('../src/storage/settings.js');
    const token = 'test-bug8-gateway-token-0123456789';
    writeSettings({
      PROXY_PORT: '0',
      API_PORT: '0',
      AG_GATEWAY_TOKEN: token,
      DASHBOARD_USER: 'admin',
      DASHBOARD_PASSWORD: 'bug8-e2e-dashboard-password-01234',
      PROVIDER_PRIORITY: 'openai',
      OPENAI_API_KEY: 'sk-test-bug8-key-1234567890',
      OPENAI_BASE_URL: `http://127.0.0.1:${upstreamAddr.port}/v1`,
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
    const hub = await startGateway();
    try {
      const resp = await fetch(`http://127.0.0.1:${hub.generationPort}/v1beta/models/demo:generateContent`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: 'check git status' }] }],
          tools: [{ functionDeclarations: [V2_RUN_COMMAND_DECL] }],
        }),
      });
      assert.equal(resp.status, 200);
      const body = (await resp.json()) as any;
      const call = body?.candidates?.[0]?.content?.parts?.[0]?.functionCall;
      assert.ok(call);
      assert.equal(call.name, 'run_command');
      assert.equal(call.args.CommandLine, 'git status');
      assert.equal(call.args.toolSummary, 'Git status check');
      assert.equal('toolAction' in call.args, false);
    } finally {
      await hub.close();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  });
});

describe('BUG-9: mapper nested functionResponse.parts, inlineData MIME guard, file:// drop, empty object schemas', () => {
  test('BUG-9a: preserves nested functionResponse.parts screenshots as deferred user parts after parallel tool messages', () => {
    const mapped = mapContentsToMessages([
      {
        role: 'model',
        parts: [
          { functionCall: { id: 'c1', name: 'read_file', args: { Path: '/a.png' } } },
          { functionCall: { id: 'c2', name: 'read_file', args: { Path: '/b.png' } } },
        ],
      } as any,
      {
        role: 'user',
        parts: [
          {
            functionResponse: {
              id: 'c1',
              name: 'read_file',
              response: { ok: true },
              parts: [
                { thought: true, text: 'ignore internal thought' },
                { text: 'Screenshot A' },
                { inlineData: { mimeType: 'image/png', data: 'iVBORw0KGgoA=' } },
                { inlineData: { mimeType: 'application/pdf', data: 'JVBERi0=' } },
                { fileData: { mimeType: 'image/png', fileUri: 'file:///C:/secret.png' } },
              ],
            } as any,
          },
          {
            functionResponse: {
              id: 'c2',
              name: 'read_file',
              response: { ok: true },
              parts: [{ inlineData: { mimeType: 'image/webp', data: 'UklGRg==' } }],
            } as any,
          },
        ],
      },
      { role: 'user', parts: [{ text: 'Compare both.' }] },
    ]);

    assert.equal(mapped.messages[0].role, 'assistant');
    assert.equal(mapped.messages[1].role, 'tool');
    assert.equal(mapped.messages[1].tool_call_id, 'c1');
    assert.equal(mapped.messages[2].role, 'tool');
    assert.equal(mapped.messages[2].tool_call_id, 'c2');
    assert.equal(mapped.messages[3].role, 'user');
    assert.deepEqual(mapped.messages[3].content, [
      { type: 'text', text: 'Screenshot A' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,iVBORw0KGgoA=' } },
      { type: 'image_url', image_url: { url: 'data:image/webp;base64,UklGRg==' } },
    ]);
    assert.equal(mapped.messages[4].role, 'user');
    assert.equal(mapped.messages[4].content, 'Compare both.');
  });

  test('BUG-9b: only maps image/* inlineData to image_url (never application/pdf or text/plain)', () => {
    const mapped = mapContentsToMessages([
      { role: 'user', parts: [{ inlineData: { mimeType: 'application/pdf', data: 'JVBERi0=' } }] },
      { role: 'user', parts: [{ inlineData: { mimeType: 'text/plain', data: 'aGVsbG8=' } }] },
      { role: 'user', parts: [{ inlineData: { mimeType: 'audio/mpeg', data: 'SUQz' } }] },
      { role: 'user', parts: [{ inlineData: { mimeType: 'image/jpeg', data: '/9j/4AAQ' } }] },
    ]);

    assert.equal(JSON.stringify(mapped.messages[0]).includes('image_url'), false);
    assert.equal(JSON.stringify(mapped.messages[1]).includes('image_url'), false);
    assert.equal(JSON.stringify(mapped.messages[2]).includes('image_url'), false);
    assert.deepEqual(mapped.messages[3].content, [
      { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,/9j/4AAQ' } },
    ]);
  });

  test('BUG-9c: drops raw file:// URIs and non-image fileData instead of forwarding to remote APIs', () => {
    const mapped = mapContentsToMessages([
      { role: 'user', parts: [{ fileData: { mimeType: 'image/png', fileUri: 'file:///C:/shot.png' } }] },
      { role: 'user', parts: [{ fileData: { mimeType: 'image/png', fileUri: '  FILE:///etc/passwd' } }] },
      { role: 'user', parts: [{ type: 'image_url', image_url: { url: 'file:///tmp/private.png' } }] },
      { role: 'user', parts: [{ image: 'file:///tmp/private2.png' }] },
      { role: 'user', parts: [{ fileData: { mimeType: 'application/pdf', fileUri: 'https://example.com/spec.pdf' } }] },
      { role: 'user', parts: [{ fileData: { mimeType: 'image/png', fileUri: 'https://example.com/ok.png' } }] },
    ]);

    for (let i = 0; i < 5; i++) {
      assert.equal(JSON.stringify(mapped.messages[i]).includes('file:'), false);
      assert.equal(JSON.stringify(mapped.messages[i]).includes('image_url'), false);
    }
    assert.deepEqual(mapped.messages[5].content, [
      { type: 'image_url', image_url: { url: 'https://example.com/ok.png' } },
    ]);
  });

  test('BUG-9d: preserves properties: {} on empty object schemas (list_plugin_accounts, run_workflow.Args)', () => {
    const tools = mapTools([
      {
        functionDeclarations: [
          {
            name: 'list_plugin_accounts',
            description: 'List accounts',
            parameters: { type: 'OBJECT' },
          },
          {
            name: 'run_workflow',
            description: 'Run workflow',
            parameters: {
              type: 'OBJECT',
              properties: {
                Args: { type: 'OBJECT', description: 'Optional arguments' },
              },
            },
          },
        ],
      },
    ])!;

    assert.deepEqual((tools.list_plugin_accounts.parameters as any).properties, {});
    assert.deepEqual((tools.run_workflow.parameters as any).properties.Args.properties, {});
  });
});

describe('BUG-10: coerceValue guards, union/omitted schema types, and schedule.DurationSeconds integer', () => {
  test('BUG-10a: empty, whitespace, and non-finite strings are not coerced to numbers', () => {
    const reg = new ToolCapabilityRegistry();
    reg.setDynamicTools({
      metrics_tool: {
        description: 'test',
        parameters: {
          type: 'object',
          properties: {
            count: { type: 'integer' },
            ratio: { type: 'number' },
          },
        },
      },
    });

    const empty = normalizeToolCall('metrics_tool', { count: '', ratio: '   ' }, reg);
    assert.equal(empty.args.count, '');
    assert.equal(empty.args.ratio, '   ');

    const nonFinite = normalizeToolCall('metrics_tool', { count: 'Infinity', ratio: 'NaN' }, reg);
    assert.equal(nonFinite.args.count, 'Infinity');
    assert.equal(nonFinite.args.ratio, 'NaN');

    const valid = normalizeToolCall('metrics_tool', { count: ' 42.9 ', ratio: '3.5' }, reg);
    assert.equal(valid.args.count, 42);
    assert.equal(valid.args.ratio, 3.5);
  });

  test('BUG-10b: union types and omitted type (anyOf) keep object/array values unchanged instead of "[object Object]"', () => {
    const reg = new ToolCapabilityRegistry();
    reg.setDynamicTools({
      dynamic_mcp: {
        description: 'test',
        parameters: {
          type: 'object',
          properties: {
            payload: { type: ['object', 'null'] },
            items: { type: ['array', 'null'] },
            flexible: { anyOf: [{ type: 'object' }, { type: 'string' }] },
            untyped: {},
          },
        },
      },
    });

    const payload = { a: 1, nested: { ok: true } };
    const items = ['x', 'y'];
    const flexible = { mode: 'auto' };
    const untyped = { k: 'v' };
    const norm = normalizeToolCall('dynamic_mcp', { payload, items, flexible, untyped }, reg);

    assert.deepEqual(norm.args.payload, payload);
    assert.deepEqual(norm.args.items, items);
    assert.deepEqual(norm.args.flexible, flexible);
    assert.deepEqual(norm.args.untyped, untyped);
  });

  test('BUG-10c: schedule.DurationSeconds fallback schema is integer', () => {
    const reg = new ToolCapabilityRegistry();
    assert.equal(reg.getSchema('schedule')?.params.DurationSeconds.type, 'integer');

    const numRes = normalizeToolCall('schedule', { Prompt: 'ping', DurationSeconds: 60 }, reg);
    assert.equal(typeof numRes.args.DurationSeconds, 'number');
    assert.equal(numRes.args.DurationSeconds, 60);

    const strRes = normalizeToolCall('schedule', { Prompt: 'ping', DurationSeconds: '60' }, reg);
    assert.equal(strRes.args.DurationSeconds, 60);

    const aliasRes = normalizeToolCall('schedule', { Prompt: 'ping', duration_seconds: '120' }, reg);
    assert.equal(aliasRes.args.DurationSeconds, 120);

    const emptyRes = normalizeToolCall('schedule', { Prompt: 'ping', DurationSeconds: '' }, reg);
    assert.equal(emptyRes.args.DurationSeconds, '');
  });
});

describe('BUG-2: Antigravity context artifact doc', () => {
  test('references v2 write_file for ArtifactMetadata creation', () => {
    assert.match(ANTIGRAVITY_CONTEXT.prompt, /\*\*Create with:\*\*.*write_file.*ArtifactMetadata/);
  });
});
