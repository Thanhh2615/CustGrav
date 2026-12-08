import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createModelManager } from '../src/catalog/model-management';
import { clearDiagnostics, getDiagnostics } from '../src/engine/diagnostics';
import { getGooglePoolStatus, resetGoogleAccountState, setGoogleLoopbackHttpForTests } from '../src/fleet/google-accounts';

const directories: string[] = [];
const servers: http.Server[] = [];
const codec = {
  encryptString: (value: string) => `sealed:${value}`,
  decryptString: (value: string) => value.replace(/^sealed:/, ''),
};
function manager() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'generation-probe-'));
  directories.push(directory);
  return createModelManager(directory, codec, async () => {});
}
async function fixture(reply: (req: http.IncomingMessage, res: http.ServerResponse, body: any) => void) {
  const server = http.createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(Buffer.from(chunk));
    reply(req, res, JSON.parse(Buffer.concat(chunks).toString()));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}
beforeEach(() => {
  clearDiagnostics();
  setGoogleLoopbackHttpForTests(true);
});
afterEach(async () => {
  setGoogleLoopbackHttpForTests(false);
  resetGoogleAccountState();
  for (const server of servers.splice(0))
    await new Promise<void>((resolve) => {
      server.close(() => resolve());
      server.closeAllConnections();
    });
  for (const directory of directories.splice(0)) fs.rmSync(directory, { recursive: true, force: true });
});

describe('explicit generation test', () => {
  it.each(['openai', 'openai-responses', 'anthropic', 'google'] as const)(
    'uses the production %s format with a short fixed prompt and measured diagnostics',
    async (format) => {
      let captured: any;
      const url = await fixture((req, res, body) => {
        captured = { url: req.url, body, headers: req.headers };
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify(
            format === 'openai'
              ? {
                  choices: [{ message: { role: 'assistant', content: 'OK' }, finish_reason: 'stop' }],
                  usage: { prompt_tokens: 8, completion_tokens: 1 },
                }
              : format === 'openai-responses'
                ? {
                    id: 'resp_probe',
                    status: 'completed',
                    output: [
                      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'OK' }] },
                    ],
                    usage: { input_tokens: 8, output_tokens: 1 },
                  }
                : format === 'anthropic'
                  ? {
                      content: [{ type: 'text', text: 'OK' }],
                      stop_reason: 'end_turn',
                      usage: { input_tokens: 8, output_tokens: 1 },
                    }
                  : {
                      candidates: [{ content: { parts: [{ text: 'OK' }], role: 'model' }, finishReason: 'STOP' }],
                      usageMetadata: { promptTokenCount: 8, candidatesTokenCount: 1 },
                    },
          ),
        );
      });
      const service = manager();
      service.saveModel({
        name: 'models/probe',
        provider: format === 'openai-responses' ? 'openai' : format,
        apiFormat: format,
        apiUrl: url,
        apiKey: 'private-key',
        externalModelName: 'test-model',
        maxRetries: 4,
        extraBody: { secret: 'private-prompt' },
      });
      const result = await service.testGeneration(service.store.list()[0]);
      expect(result.success).toBe(true);
      expect(JSON.stringify(captured.body)).toContain('Reply with OK.');
      expect(JSON.stringify(captured.body)).not.toContain('private-');
      expect(
        captured.body.max_tokens ?? captured.body.max_output_tokens ?? captured.body.generationConfig?.maxOutputTokens,
      ).toBe(1024);
      expect(
        captured.headers.authorization || captured.headers['x-api-key'] || captured.headers['x-goog-api-key'],
      ).toContain('private-key');
      expect(getDiagnostics().requests[0]).toMatchObject({
        kind: 'generation-test',
        outcome: 'succeeded',
        inputTokens: 8,
        outputTokens: 1,
      });
      expect(getDiagnostics().recentModels).toEqual([]);
    },
  );

  it('does not retry or expose provider error bodies', async () => {
    let attempts = 0;
    const url = await fixture((_req, res) => {
      attempts++;
      res.writeHead(503);
      res.end(JSON.stringify({ error: { message: 'private-key private-prompt' } }));
    });
    const service = manager();
    const result = await service.testGeneration({
      provider: 'openai',
      apiUrl: url,
      externalModelName: 'test',
      apiKey: 'key',
    });
    expect(attempts).toBe(1);
    expect(result).toMatchObject({ success: false, status: 503 });
    expect(JSON.stringify(result)).not.toContain('private-');
    expect(getDiagnostics().requests[0]).toMatchObject({ outcome: 'failed', status: 503 });
  });

  it('rejects a successful HTTP response without generated text', async () => {
    const url = await fixture((_req, res) =>
      res.end(JSON.stringify({ choices: [{ message: { content: '' }, finish_reason: 'stop' }] })),
    );
    const result = await manager().testGeneration({ provider: 'openai', apiUrl: url, externalModelName: 'test' });
    expect(result).toMatchObject({ success: false, status: 502 });
    expect(getDiagnostics().requests[0]).toMatchObject({ outcome: 'failed', status: 502 });
    expect(getDiagnostics().summary).toMatchObject({ failed: 1, succeeded: 0 });
  });

  it('does not mistake a reasoning-only response for a completed generation test', async () => {
    const url = await fixture((_req, res) =>
      res.end(
        JSON.stringify({
          choices: [
            { message: { content: '', reasoning_content: 'Only internal reasoning' }, finish_reason: 'length' },
          ],
        }),
      ),
    );
    const result = await manager().testGeneration({ provider: 'openai', apiUrl: url, externalModelName: 'test' });
    expect(result).toMatchObject({ success: false, status: 502 });
    expect(result).toHaveProperty('error', expect.stringContaining('1024-token test output limit'));
    expect(getDiagnostics().requests[0]).toMatchObject({ outcome: 'failed', status: 502 });
    expect(getDiagnostics().summary).toMatchObject({ failed: 1, succeeded: 0 });
  });

  it('keeps a Google account eligible when its accepted response only exhausts the short test budget', async () => {
    const url = await fixture((_req, res) =>
      res.end(
        JSON.stringify({
          response: {
            candidates: [
              {
                content: { role: 'model', parts: [{ text: 'Only internal reasoning', thought: true }] },
                finishReason: 'MAX_TOKENS',
              },
            ],
          },
        }),
      ),
    );
    const result = await manager().testGeneration({
      provider: 'google-cloudcode',
      apiFormat: 'google',
      apiUrl: url,
      externalModelName: 'gemini-test',
      googleAccounts: [{ id: 'healthy-probe-account', accessToken: 'test-access-token' }],
    });
    expect(result).toMatchObject({ success: false, status: 502 });
    expect(getDiagnostics().requests[0]).toMatchObject({ outcome: 'failed', status: 502 });
    const account = getGooglePoolStatus().find((entry) => entry.id === 'healthy-probe-account');
    expect(account).toMatchObject({
      inFlight: 0,
      requests: 1,
      succeeded: 1,
      failed: 0,
      lastStatus: 200,
      modelCooldowns: [],
    });
  });
});

describe('explicit tool calling test', () => {
  const functionCallResponse = (nonce: string) =>
    JSON.stringify({
      candidates: [
        {
          content: { parts: [{ functionCall: { name: 'ping_check', args: { nonce } } }], role: 'model' },
          finishReason: 'STOP',
          index: 0,
        },
      ],
    });
  const textResponse = JSON.stringify({
    candidates: [
      { content: { parts: [{ text: 'pong' }], role: 'model' }, finishReason: 'STOP', index: 0 },
    ],
  });

  it('runs a real ping_check round trip through the production google path', async () => {
    const calls: unknown[] = [];
    const url = await fixture((_req, res, body) => {
      calls.push(body);
      const followUp = JSON.stringify(body).includes('functionResponse');
      res.setHeader('Content-Type', 'application/json');
      res.end(followUp ? textResponse : functionCallResponse('nonce-123'));
    });
    const service = manager();
    service.saveModel({
      name: 'models/tool',
      provider: 'google',
      apiFormat: 'google',
      apiUrl: url,
      apiKey: 'private-key',
      externalModelName: 'gemini-tool',
    });
    const result = await service.testTools(service.store.list()[0]);
    expect(result).toMatchObject({
      success: true,
      status: 200,
      toolCalled: true,
      toolName: 'ping_check',
      roundTripVerified: true,
    });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[0])).toContain('ping_check');
    expect(JSON.stringify(calls[0])).toContain('"mode":"ANY"');
    expect(JSON.stringify(calls[0])).toContain('1024');
    expect(JSON.stringify(calls[1])).toContain('functionResponse');
    expect(JSON.stringify(calls[1])).toContain('nonce-123');
    expect(JSON.stringify(calls[1])).toContain('"mode":"AUTO"');
    expect(getDiagnostics().requests.filter((entry) => entry.kind === 'tool-test')).toHaveLength(2);
    expect(getDiagnostics().recentModels).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('private-key');
  });

  it('verifies an openai tool call id round trip and emits no recent models', async () => {
    const calls: unknown[] = [];
    const url = await fixture((_req, res, body) => {
      calls.push(body);
      const followUp =
        Array.isArray(body.messages) && body.messages.some((message: { role?: string }) => message.role === 'tool');
      res.setHeader('Content-Type', 'application/json');
      res.end(
        followUp
          ? JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'pong' }, finish_reason: 'stop' }] })
          : JSON.stringify({
              choices: [
                {
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'call-9',
                        type: 'function',
                        function: { name: 'ping_check', arguments: JSON.stringify({ nonce: 'nonce-9' }) },
                      },
                    ],
                  },
                  finish_reason: 'tool_calls',
                },
              ],
            }),
      );
    });
    const service = manager();
    service.saveModel({
      name: 'models/tool-openai',
      provider: 'openai',
      apiFormat: 'openai',
      apiUrl: url,
      apiKey: 'private-key',
      externalModelName: 'tool-model',
    });
    const result = await service.testTools(service.store.list()[0]);
    expect(result).toMatchObject({
      success: true,
      status: 200,
      toolCalled: true,
      toolName: 'ping_check',
      roundTripVerified: true,
    });
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[1])).toContain('call-9');
    expect(JSON.stringify(calls[1])).toContain('nonce-9');
    expect(getDiagnostics().recentModels).toEqual([]);
  });

  it('supports streaming responses and can skip the round trip', async () => {
    const calls: unknown[] = [];
    const url = await fixture((_req, res, body) => {
      calls.push(body);
      const followUp = JSON.stringify(body).includes('functionResponse');
      res.setHeader('Content-Type', 'text/event-stream');
      res.end(`data: ${followUp ? textResponse : functionCallResponse('nonce-stream')}\n\n`);
    });
    const service = manager();
    service.saveModel({
      name: 'models/tool-stream',
      provider: 'google',
      apiFormat: 'google',
      apiUrl: url,
      apiKey: 'private-key',
      externalModelName: 'gemini-stream',
    });
    const result = await service.testTools({ ...service.store.list()[0], stream: true, roundTrip: false });
    expect(result).toMatchObject({ success: true, toolCalled: true, toolName: 'ping_check' });
    expect(result.roundTripVerified).toBeUndefined();
    expect(calls).toHaveLength(1);
  });

  it('rejects a response without a ping_check tool call', async () => {
    const url = await fixture((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(textResponse);
    });
    const service = manager();
    service.saveModel({
      name: 'models/tool-missing',
      provider: 'google',
      apiFormat: 'google',
      apiUrl: url,
      apiKey: 'private-key',
      externalModelName: 'gemini-missing',
    });
    const result = await service.testTools(service.store.list()[0]);
    expect(result).toMatchObject({ success: false, toolCalled: false, status: 200 });
    expect(result.error).toContain('did not emit a valid ping_check tool call');
    expect(getDiagnostics().recentModels).toEqual([]);
  });

  it('rejects a wrong tool name or non-object arguments without echoing the body', async () => {
    const wrongName = JSON.stringify({
      candidates: [
        {
          content: { parts: [{ functionCall: { name: 'dangerous_tool', args: { nonce: 'x' } } }], role: 'model' },
          finishReason: 'STOP',
          index: 0,
        },
      ],
    });
    const url = await fixture((_req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(wrongName);
    });
    const service = manager();
    service.saveModel({
      name: 'models/tool-wrong',
      provider: 'google',
      apiFormat: 'google',
      apiUrl: url,
      apiKey: 'private-key',
      externalModelName: 'gemini-wrong',
    });
    const result = await service.testTools(service.store.list()[0]);
    expect(result).toMatchObject({ success: false, toolCalled: false });
    expect(result.error).toContain('ping_check');
    expect(JSON.stringify(result)).not.toContain('dangerous_tool');
  });

  it('reports a failed round trip after a valid tool call', async () => {
    const url = await fixture((_req, res, body) => {
      if (JSON.stringify(body).includes('functionResponse')) {
        res.writeHead(500);
        res.end(JSON.stringify({ error: { message: 'secret upstream body' } }));
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(functionCallResponse('nonce-fail'));
    });
    const service = manager();
    service.saveModel({
      name: 'models/tool-roundtrip',
      provider: 'google',
      apiFormat: 'google',
      apiUrl: url,
      apiKey: 'private-key',
      externalModelName: 'gemini-roundtrip',
    });
    const result = await service.testTools(service.store.list()[0]);
    expect(result).toMatchObject({
      success: false,
      toolCalled: true,
      toolName: 'ping_check',
      roundTripVerified: false,
    });
    expect(JSON.stringify(result)).not.toContain('secret upstream body');
  });

  it('never leaks provider error bodies from the first turn', async () => {
    const url = await fixture((_req, res) => {
      res.writeHead(503);
      res.end(JSON.stringify({ error: { message: 'private-key private-prompt' } }));
    });
    const service = manager();
    service.saveModel({
      name: 'models/tool-error',
      provider: 'google',
      apiFormat: 'google',
      apiUrl: url,
      apiKey: 'private-key',
      externalModelName: 'gemini-error',
    });
    const result = await service.testTools(service.store.list()[0]);
    expect(result).toMatchObject({ success: false, toolCalled: false, status: 503 });
    expect(JSON.stringify(result)).not.toContain('private-');
    expect(getDiagnostics().recentModels).toEqual([]);
  });

  it('verifies an openai-responses tool call round trip with measured diagnostics', async () => {
    const calls: unknown[] = [];
    const url = await fixture((_req, res, body) => {
      calls.push(body);
      const followUp =
        Array.isArray(body.input) &&
        body.input.some((item: { type?: string }) => item.type === 'function_call_output');
      res.setHeader('Content-Type', 'application/json');
      res.end(
        followUp
          ? JSON.stringify({
              id: 'resp_2',
              status: 'completed',
              output: [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'pong' }] }],
              usage: { input_tokens: 20, output_tokens: 4, input_tokens_details: { cached_tokens: 10 } },
            })
          : JSON.stringify({
              id: 'resp_1',
              status: 'completed',
              output: [
                {
                  type: 'function_call',
                  id: 'fc_1',
                  call_id: 'call_resp_7',
                  name: 'ping_check',
                  arguments: JSON.stringify({ nonce: 'nonce-resp' }),
                },
              ],
              usage: { input_tokens: 12, output_tokens: 6 },
            }),
      );
    });
    const service = manager();
    service.saveModel({
      name: 'models/tool-responses',
      provider: 'openai',
      apiFormat: 'openai-responses',
      apiUrl: url,
      apiKey: 'private-key',
      externalModelName: 'gpt-5',
    });
    const result = await service.testTools(service.store.list()[0]);
    expect(result).toMatchObject({
      success: true,
      status: 200,
      toolCalled: true,
      toolName: 'ping_check',
      roundTripVerified: true,
    });
    expect(calls).toHaveLength(2);
    expect(JSON.stringify(calls[1])).toContain('call_resp_7');
    expect(JSON.stringify(calls[1])).toContain('nonce-resp');
    const entries = getDiagnostics().requests.filter((entry) => entry.kind === 'tool-test');
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ inputTokens: 20, outputTokens: 4, cachedTokens: 10 });
    expect(entries[1]).toMatchObject({ inputTokens: 12, outputTokens: 6, cacheUnknown: true });
    expect(getDiagnostics().recentModels).toEqual([]);
  });
});
