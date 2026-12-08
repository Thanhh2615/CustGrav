import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import { randomUUID } from 'node:crypto';
import type { CustomModel } from '../src/engine/server';
import {
  applyRequestOptions,
  hasDeclaredTools,
  hasMediaOrToolHistory,
  resolveBackgroundGuardEffort,
  type GeminiBody,
} from '../src/engine/request-options';
import { runCustomModelRequest, stopCustomRequests } from '../src/engine/request-executor';
import { reasoningReplayCache } from '../src/engine/reasoning-replay';
import { stopCleanupInterval } from '../src/engine/shared';
import { createModelDelegation } from '../src/catalog/model-delegation';
import { validateCustomModel } from '../src/vault/schema-validator';

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const compactionPrompt = `You have been working on the task described above but have not yet completed
it. Write a continuation summary that will allow you (or another instance of
yourself) to resume work efficiently in a future context window where the
full conversation history will NOT be available...only this summary.

This summary is all that will be available to you going forward in the future
context window. Do not call any tools, simply just provide the summary based on
the information available in the current context window.

1. **Task Overview**
2. **Progress**
3. **Key Findings**
4. **Active Context**
5. **Next Steps**
6. **Commitments & Constraints**

Wrap your response in <summary></summary> tags.`;

const servers: http.Server[] = [];

afterAll(stopCleanupInterval);
afterEach(async () => {
  stopCustomRequests();
  reasoningReplayCache.clear();
  for (const server of servers) server.closeAllConnections();
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
});

function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  return new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)).then(
    () => `http://127.0.0.1:${(server.address() as { port: number }).port}`,
  );
}

function responsesModel(overrides: Partial<CustomModel> = {}): CustomModel {
  return {
    name: `models/${randomUUID()}`,
    displayName: 'Responses Guard',
    description: '',
    provider: 'openai-responses',
    apiFormat: 'openai-responses',
    apiKey: 'test-key',
    apiUrl: 'https://api.openai.com/v1/responses',
    externalModelName: 'gpt-5',
    reasoningEffort: 'high',
    ...overrides,
  };
}

describe('Item 4 opt-in backgroundGuard (openai-responses v1)', () => {
  it('stays OFF by default and validates schema constraints strictly', () => {
    const body: GeminiBody = { contents: [{ role: 'user', parts: [{ text: 'Title this chat' }] }] };
    expect(resolveBackgroundGuardEffort(body, responsesModel(), 'openai-responses')).toBeUndefined();

    expect(
      validateCustomModel({
        ...responsesModel(),
        backgroundGuard: { enabled: true, effort: 'low', maxApproxTokens: 4000 },
      }).valid,
    ).toBe(true);
    expect(
      validateCustomModel({
        ...responsesModel(),
        backgroundGuard: { enabled: false },
      }).valid,
    ).toBe(true);
    expect(
      validateCustomModel({
        ...responsesModel(),
        backgroundGuard: { enabled: true, effort: 'none' as never },
      }).valid,
    ).toBe(false);
    expect(
      validateCustomModel({
        ...responsesModel(),
        provider: 'anthropic',
        apiFormat: 'anthropic',
        apiUrl: 'https://api.anthropic.com/v1/messages',
        backgroundGuard: { enabled: true, effort: 'low' },
      }),
    ).toMatchObject({ valid: false, error: 'backgroundGuard is currently supported only for openai-responses models' });
    expect(
      validateCustomModel({
        ...responsesModel(),
        backgroundGuard: { enabled: true, maxApproxTokens: 63 },
      }).valid,
    ).toBe(false);
    expect(
      validateCustomModel({
        ...responsesModel(),
        backgroundGuard: { enabled: true, maxApproxTokens: 64_001 },
      }).valid,
    ).toBe(false);
    expect(
      validateCustomModel({
        ...responsesModel(),
        backgroundGuard: { enabled: true, extra: 1 } as never,
      }).valid,
    ).toBe(false);
  });

  it('detects empty vs non-empty tool declarations and media/tool history accurately', () => {
    expect(hasDeclaredTools({ tools: [{ functionDeclarations: [] }] })).toBe(false);
    expect(hasDeclaredTools({ tools: [{ functionDeclarations: [{ name: 'read_file' }] }] })).toBe(true);
    expect(hasDeclaredTools({ tools: [{ googleSearch: {} }] })).toBe(true);
    expect(hasMediaOrToolHistory({ contents: [{ role: 'user', parts: [{ text: 'hello' }] }] })).toBe(false);
    expect(
      hasMediaOrToolHistory({
        systemInstruction: { parts: [{ inlineData: { mimeType: 'image/png', data: 'abc' } }] },
        contents: [{ role: 'user', parts: [{ text: 'describe' }] }],
      }),
    ).toBe(true);
    expect(
      hasMediaOrToolHistory({
        contents: [
          { role: 'model', parts: [{ functionCall: { name: 'a', args: {} } }] },
          { role: 'user', parts: [{ functionResponse: { name: 'a', response: {} } }] },
        ],
      }),
    ).toBe(true);
  });

  it('strictly downgrades effort only when mapped effort is lower and honors extraBody / supportedReasoningEfforts', () => {
    const shortBody: GeminiBody = { contents: [{ role: 'user', parts: [{ text: 'Summarize title' }] }] };

    expect(
      resolveBackgroundGuardEffort(
        shortBody,
        responsesModel({ backgroundGuard: { enabled: true } }),
        'openai-responses',
      ),
    ).toBe('low');

    // Never upgrades minimal -> low or equal low -> low
    expect(
      resolveBackgroundGuardEffort(
        shortBody,
        responsesModel({ reasoningEffort: 'minimal', backgroundGuard: { enabled: true, effort: 'low' } }),
        'openai-responses',
      ),
    ).toBeUndefined();
    expect(
      resolveBackgroundGuardEffort(
        shortBody,
        responsesModel({ reasoningEffort: 'low', backgroundGuard: { enabled: true, effort: 'low' } }),
        'openai-responses',
      ),
    ).toBeUndefined();

    // OpenRouter maps 'max' -> 'xhigh'; guard 'low' is strictly lower, while o3 maps 'max' -> 'high'
    expect(
      resolveBackgroundGuardEffort(
        shortBody,
        responsesModel({
          provider: 'openrouter',
          apiUrl: 'https://openrouter.ai/api/v1/responses',
          reasoningEffort: 'max',
          backgroundGuard: { enabled: true, effort: 'medium' },
        }),
        'openai-responses',
      ),
    ).toBe('medium');

    // Respects explicit extraBody.reasoning.effort and supportedReasoningEfforts
    expect(
      resolveBackgroundGuardEffort(
        shortBody,
        responsesModel({
          extraBody: { reasoning: { effort: 'xhigh' } },
          backgroundGuard: { enabled: true, effort: 'low' },
        }),
        'openai-responses',
      ),
    ).toBeUndefined();
    expect(
      resolveBackgroundGuardEffort(
        shortBody,
        responsesModel({
          supportedReasoningEfforts: ['medium', 'high'],
          backgroundGuard: { enabled: true, effort: 'low' },
        }),
        'openai-responses',
      ),
    ).toBeUndefined();
  });

  it('skips compaction (even without compactionReasoningEffort), probes, tools, media, and oversized prompts after systemPrompt + replay', async () => {

    // Compaction without compactionReasoningEffort must STILL skip backgroundGuard
    expect(
      resolveBackgroundGuardEffort(
        { contents: [{ role: 'user', parts: [{ text: compactionPrompt }] }] },
        responsesModel({ backgroundGuard: { enabled: true, effort: 'minimal' } }),
        'openai-responses',
        { isCompaction: true },
      ),
    ).toBeUndefined();

    // End-to-end: short body alone would be < 120 tokens, but candidate systemPrompt pushes it > 120 tokens -> NOT downgraded
    const captured: Record<string, unknown>[] = [];
    const upstream = await serve((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        captured.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'completed',
            model: 'gpt-5',
            output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }],
            usage: { input_tokens: 10, output_tokens: 2, total_tokens: 12 },
          }),
        );
      });
    });

    const configured = responsesModel({
      apiUrl: `${upstream}/v1/responses`,
      reasoningEffort: 'high',
      backgroundGuard: { enabled: true, effort: 'minimal', maxApproxTokens: 120 },
      systemPrompt: 'S'.repeat(600),
    });
    const proxyLongPrompt = await serve(
      (_req, res) =>
        void runCustomModelRequest(
          res,
          configured,
          { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
          false,
          [configured],
          false,
        ),
    );
    expect((await fetch(proxyLongPrompt)).status).toBe(200);
    expect(captured[0].reasoning).toEqual({ effort: 'high', summary: 'auto' });

    // Without oversized systemPrompt, short tool-less text-only request downgrades & drops auto reasoning.summary
    const shortConfigured = responsesModel({
      apiUrl: `${upstream}/v1/responses`,
      reasoningEffort: 'high',
      backgroundGuard: { enabled: true, effort: 'low', maxApproxTokens: 4000 },
    });
    const proxyShort = await serve(
      (_req, res) =>
        void runCustomModelRequest(
          res,
          shortConfigured,
          {
            tools: [{ functionDeclarations: [] }],
            contents: [{ role: 'user', parts: [{ text: 'Create a 3-word title' }] }],
          },
          false,
          [shortConfigured],
          false,
        ),
    );
    expect((await fetch(proxyShort)).status).toBe(200);
    expect(captured[1].reasoning).toEqual({ effort: 'low' });

    // Replay-restored thoughts pushed into history also count toward token cap
    const replayConfigured = responsesModel({
      apiUrl: `${upstream}/v1/responses`,
      reasoningEffort: 'high',
      backgroundGuard: { enabled: true, effort: 'low', maxApproxTokens: 120 },
    });
    reasoningReplayCache.record(
      {
        conversationId: 'conv-replay-cap',
        contents: [{ role: 'user', parts: [{ text: 'Step 1' }] }],
      },
      replayConfigured,
      [{ text: 'Done' }],
      [{ type: 'reasoning', encrypted_content: 'R'.repeat(600) }],
    );
    const proxyReplay = await serve(
      (_req, res) =>
        void runCustomModelRequest(
          res,
          replayConfigured,
          {
            conversationId: 'conv-replay-cap',
            contents: [
              { role: 'user', parts: [{ text: 'Step 1' }] },
              { role: 'model', parts: [{ text: 'Done' }] },
              { role: 'user', parts: [{ text: 'Next' }] },
            ],
          },
          false,
          [replayConfigured],
          false,
        ),
    );
    expect((await fetch(proxyReplay)).status).toBe(200);
    expect(captured[2].reasoning).toEqual({ effort: 'high', summary: 'auto' });
  });

  it('never re-enables disabled thinking on Anthropic, Gemini direct, or alters Google gateway', () => {
    const anthDisabled = applyRequestOptions(
      { model: 'claude', messages: [], max_tokens: 4096 },
      {
        ...responsesModel(),
        provider: 'anthropic',
        apiFormat: 'anthropic',
        apiUrl: 'https://api.anthropic.com/v1/messages',
        externalModelName: 'claude-sonnet-4-6',
        reasoningEffort: 'high',
        thinkingBudget: 0,
        backgroundGuard: { enabled: true, effort: 'low' },
      },
      'anthropic',
      false,
      undefined,
      { backgroundGuardEffort: 'low' },
    );
    expect(anthDisabled.thinking).toEqual({ type: 'disabled' });

    const geminiDisabled = applyRequestOptions(
      { contents: [], generationConfig: {} },
      {
        ...responsesModel(),
        provider: 'google',
        apiFormat: 'google',
        apiUrl: 'https://generativelanguage.googleapis.com',
        externalModelName: 'gemini-2.5-pro',
        reasoningEffort: 'high',
        thinkingBudget: 0,
        backgroundGuard: { enabled: true, effort: 'low' },
      },
      'google',
      false,
      undefined,
      { backgroundGuardEffort: 'low' },
    );
    expect((geminiDisabled.generationConfig as { thinkingConfig?: unknown }).thinkingConfig).toEqual({
      thinkingBudget: 0,
    });

    const gatewayGoogle = applyRequestOptions(
      { contents: [], generationConfig: {} },
      {
        ...responsesModel(),
        provider: 'google',
        apiFormat: 'google',
        gateway: true,
        apiUrl: 'http://127.0.0.1:51000/v1beta',
        externalModelName: 'gw-model',
        reasoningEffort: 'high',
        backgroundGuard: { enabled: true, effort: 'low' },
      },
      'google',
      false,
      undefined,
      { backgroundGuardEffort: 'low' },
    );
    expect((gatewayGoogle.generationConfig as { compactionReasoningEffort?: unknown }).compactionReasoningEffort).toBeUndefined();
  });

  it('does not downgrade MCP model delegation workers', async () => {
    const requests: Record<string, unknown>[] = [];
    const upstream = await serve((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        requests.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'completed',
            model: 'gpt-5',
            output: [{ type: 'message', content: [{ type: 'output_text', text: 'DELEGATED' }] }],
            usage: { input_tokens: 3, output_tokens: 2, total_tokens: 5 },
          }),
        );
      });
    });

    const m = responsesModel({
      name: 'models/delegated-responses',
      apiUrl: `${upstream}/v1/responses`,
      reasoningEffort: 'high',
      backgroundGuard: { enabled: true, effort: 'low', maxApproxTokens: 4000 },
    });
    const handler = createModelDelegation(() => [m]);
    const endpoint = await serve((req, res) => {
      if (!handler(req, res)) {
        res.writeHead(404);
        res.end();
      }
    });

    const resp = await fetch(`${endpoint}/_addon/delegation/run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: m.name, prompt: 'Short delegated task' }),
    });
    expect(resp.status).toBe(200);
    expect(requests).toHaveLength(1);
    expect(requests[0].reasoning).toEqual({ effort: 'high', summary: 'auto' });
  });
});
