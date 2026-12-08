import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as http from 'node:http';
import { randomUUID } from 'node:crypto';
import type { CustomModel } from '../src/engine/server';
import * as shared from '../src/engine/shared';
import {
  clearLeadingOutputItemIDs,
  mapGeminiToOpenAIResponses,
  mapOpenAIResponsesChunkToGemini,
  mapOpenAIResponsesToGemini,
  getOpenAIResponsesApiUrl,
  trimTrailingReasoningItems,
} from '../src/engine/translators/openai-responses';
import { getProviderUrl, getTranslator } from '../src/engine/registry';
import { extractOpenAIResponsesUsageMetadata, createStreamTelemetry } from '@custgrav/kernel';
import { applyRequestOptions } from '../src/engine/request-options';
import { ReasoningReplayCache } from '../src/engine/reasoning-replay';
import { getProvider, PROVIDERS, resolveApiFormat } from '../src/catalog/providers';
import { validateCustomModel } from '../src/vault/schema-validator';
import { runCustomModelRequest, stopCustomRequests } from '../src/engine/request-executor';
import { stopCleanupInterval } from '../src/engine/shared';

afterAll(stopCleanupInterval);

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

beforeEach(() => {
  shared.modelToolCallIds.clear();
  shared.activeStreamContexts.clear();
  shared.translatedToolCalls.clear();
  shared.stateTimestamps.toolCallIds.clear();
  shared.stateTimestamps.streamCtx.clear();
  shared.stateTimestamps.translatedCalls.clear();
});

const servers: http.Server[] = [];
afterEach(async () => {
  stopCustomRequests();
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.closeAllConnections();
          server.close(() => resolve());
        }),
    ),
  );
});
function serve(handler: http.RequestListener): Promise<string> {
  const server = http.createServer(handler);
  servers.push(server);
  return new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)).then(
    () => `http://127.0.0.1:${(server.address() as { port: number }).port}`,
  );
}

function model(apiUrl: string, fields: Partial<CustomModel> = {}): CustomModel {
  return {
    name: `models/${randomUUID()}`,
    displayName: 'responses',
    description: '',
    provider: 'openai-responses',
    apiFormat: 'openai-responses',
    apiKey: 'responses-key',
    externalModelName: 'gpt-5',
    apiUrl,
    maxRetries: 0,
    ...fields,
  };
}

function sse(res: http.ServerResponse, value: unknown) {
  res.write(`data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`);
}

// ─── URL / provider / schema ─────────────────────────────────────────────

describe('OpenAI Responses provider surface', () => {
  it('registers the preset and resolves the wire format', () => {
    expect(getProvider('openai-responses')?.apiFormat).toBe('openai-responses');
    expect(PROVIDERS.some((preset) => preset.id === 'openai-responses')).toBe(true);
    expect(resolveApiFormat('openai-responses')).toBe('openai-responses');
  });

  it('accepts openai-responses models and protects input/instructions extraBody keys', () => {
    const config = model('https://api.openai.com/v1/responses');
    expect(validateCustomModel(config).valid).toBe(true);
    expect(
      validateCustomModel({ ...config, apiFormat: 'openai-responses', extraBody: { input: [] } }).valid,
    ).toBe(false);
    expect(
      validateCustomModel({ ...config, apiFormat: 'openai-responses', extraBody: { instructions: 'x' } }).valid,
    ).toBe(false);
    expect(validateCustomModel({ ...config, extraBody: { reasoning: { effort: 'low' } } }).valid).toBe(true);
  });

  it('normalizes every known terminal endpoint to /responses with a /v1 default', () => {
    expect(getOpenAIResponsesApiUrl('https://api.openai.com/v1/chat/completions')).toBe(
      'https://api.openai.com/v1/responses',
    );
    expect(getOpenAIResponsesApiUrl('https://api.openai.com/v1/completions')).toBe(
      'https://api.openai.com/v1/responses',
    );
    expect(getOpenAIResponsesApiUrl('https://api.anthropic.com/v1/messages')).toBe(
      'https://api.anthropic.com/v1/responses',
    );
    expect(getOpenAIResponsesApiUrl('https://api.openai.com/v1/responses')).toBe(
      'https://api.openai.com/v1/responses',
    );
    expect(getOpenAIResponsesApiUrl('https://api.openai.com')).toBe('https://api.openai.com/v1/responses');
  });

  it('wires translator dispatch and provider URL through the registry', () => {
    const translator = getTranslator('openai-responses');
    expect(translator).toHaveProperty('mapGeminiToOpenAIResponses');
    expect(getProviderUrl('https://api.openai.com/v1/chat/completions', 'gpt-5', true, translator)).toBe(
      'https://api.openai.com/v1/responses',
    );
  });
});

// ─── Request mapping ─────────────────────────────────────────────────────

describe('mapGeminiToOpenAIResponses', () => {
  it('maps system instructions, typed user input, assistant output_text and flat tools', () => {
    const payload = mapGeminiToOpenAIResponses(
      {
        systemInstruction: { parts: [{ text: 'Be concise.' }] },
        contents: [
          { role: 'user', parts: [{ text: 'Hello' }] },
          { role: 'model', parts: [{ text: 'Hi there' }] },
        ],
        tools: [
          {
            functionDeclarations: [
              {
                name: 'lookup_profile',
                description: 'Find a profile',
                parameters: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] },
              },
            ],
          },
        ],
      },
      'gpt-5',
    );

    expect(payload.model).toBe('gpt-5');
    expect(payload.instructions).toBe('Be concise.');
    expect(payload.store).toBe(false);
    expect(payload.stream).toBe(false);
    expect(payload.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Hello' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hi there' }] },
    ]);
    expect(payload.tools).toEqual([
      {
        type: 'function',
        name: 'lookup_profile',
        description: 'Find a profile',
        parameters: {
          type: 'object',
          properties: { name: { type: 'string' } },
          required: ['name'],
        },
      },
    ]);
  });

  it('emits function_call / function_call_output items paired strictly by call_id', () => {
    const payload = mapGeminiToOpenAIResponses(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Look it up' }] },
          {
            role: 'model',
            parts: [{ functionCall: { id: 'call_abc', name: 'lookup_profile', args: { name: 'Ada' } } }],
          },
          {
            role: 'user',
            parts: [{ functionResponse: { id: 'call_abc', name: 'lookup_profile', response: { found: true } } }],
          },
        ],
      },
      'gpt-5',
    );

    const input = payload.input as Record<string, unknown>[];
    expect(input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Look it up' }] },
      { type: 'function_call', call_id: 'call_abc', name: 'lookup_profile', arguments: '{"name":"Ada"}' },
      { type: 'function_call_output', call_id: 'call_abc', output: '{"found":true}' },
    ]);
  });

  it('replays cached encrypted reasoning before plain assistant text turns in single-turn and multi-turn histories', () => {
    const encTurn1 = [{ type: 'reasoning', id: 'rs_plain_1', encrypted_content: 'enc-plain-1' }];
    const encTurn2 = [{ type: 'reasoning', id: 'rs_plain_2', encrypted_content: 'enc-plain-2' }];

    const singleTurn = mapGeminiToOpenAIResponses(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Explain closures' }] },
          {
            role: 'model',
            parts: [{ text: 'A closure captures lexical bindings.' }],
            openaiResponsesEncryptedItems: encTurn1,
          },
          { role: 'user', parts: [{ text: 'Give a short example' }] },
        ],
      },
      'gpt-5',
    );

    expect(singleTurn.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Explain closures' }] },
      { type: 'reasoning', id: 'rs_plain_1', encrypted_content: 'enc-plain-1' },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'A closure captures lexical bindings.' }],
      },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Give a short example' }] },
    ]);

    const multiTurn = mapGeminiToOpenAIResponses(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Turn 1' }] },
          {
            role: 'model',
            parts: [{ text: 'Answer 1' }],
            openaiResponsesEncryptedItems: encTurn1,
          },
          { role: 'user', parts: [{ text: 'Turn 2' }] },
          {
            role: 'model',
            parts: [{ text: 'Answer 2' }],
            openaiResponsesEncryptedItems: encTurn2,
          },
          { role: 'user', parts: [{ text: 'Turn 3' }] },
        ],
      },
      'gpt-5',
    );

    expect(multiTurn.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Turn 1' }] },
      { type: 'reasoning', id: 'rs_plain_1', encrypted_content: 'enc-plain-1' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Answer 1' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Turn 2' }] },
      { type: 'reasoning', id: 'rs_plain_2', encrypted_content: 'enc-plain-2' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Answer 2' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Turn 3' }] },
    ]);

    // Top-level fallback on plain-text-only history attaches to the LAST plain assistant turn.
    const topLevelPlain = mapGeminiToOpenAIResponses(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Turn 1' }] },
          { role: 'model', parts: [{ text: 'Answer 1' }] },
          { role: 'user', parts: [{ text: 'Turn 2' }] },
          { role: 'model', parts: [{ text: 'Answer 2' }] },
          { role: 'user', parts: [{ text: 'Turn 3' }] },
        ],
        openaiResponsesEncryptedItems: encTurn2,
      },
      'gpt-5',
    );

    expect(topLevelPlain.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Turn 1' }] },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Answer 1' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Turn 2' }] },
      { type: 'reasoning', id: 'rs_plain_2', encrypted_content: 'enc-plain-2' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Answer 2' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Turn 3' }] },
    ]);

    // Top-level fallback on mixed history ending in a plain turn attaches to the chronologically latest assistant turn.
    const topLevelMixedEndingPlain = mapGeminiToOpenAIResponses(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Look up Ada' }] },
          {
            role: 'model',
            parts: [{ functionCall: { id: 'call_prev', name: 'lookup_profile', args: { name: 'Ada' } } }],
          },
          {
            role: 'user',
            parts: [{ functionResponse: { id: 'call_prev', name: 'lookup_profile', response: { found: true } } }],
          },
          { role: 'model', parts: [{ text: 'Found Ada.' }] },
          { role: 'user', parts: [{ text: 'Thanks' }] },
        ],
        openaiResponsesEncryptedItems: encTurn2,
      },
      'gpt-5',
    );

    expect(topLevelMixedEndingPlain.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Look up Ada' }] },
      { type: 'function_call', call_id: 'call_prev', name: 'lookup_profile', arguments: '{"name":"Ada"}' },
      { type: 'function_call_output', call_id: 'call_prev', output: '{"found":true}' },
      { type: 'reasoning', id: 'rs_plain_2', encrypted_content: 'enc-plain-2' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Found Ada.' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Thanks' }] },
    ]);
  });

  it('inserts encrypted reasoning once before assistant text on mixed text + functionCall turns and skips orphan reasoning on empty/thought-only turns', () => {
    const mixed = mapGeminiToOpenAIResponses(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Inspect file' }] },
          {
            role: 'model',
            parts: [
              { text: 'Checking that file now.' },
              { functionCall: { id: 'call_mix', name: 'read_file', args: { path: 'index.ts' } } },
            ],
            openaiResponsesEncryptedItems: [{ type: 'reasoning', id: 'rs_mix', encrypted_content: 'enc-mix' }],
          },
          {
            role: 'user',
            parts: [{ functionResponse: { id: 'call_mix', name: 'read_file', response: { ok: true } } }],
          },
        ],
      },
      'gpt-5',
    );

    expect(mixed.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Inspect file' }] },
      { type: 'reasoning', id: 'rs_mix', encrypted_content: 'enc-mix' },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Checking that file now.' }],
      },
      { type: 'function_call', call_id: 'call_mix', name: 'read_file', arguments: '{"path":"index.ts"}' },
      { type: 'function_call_output', call_id: 'call_mix', output: '{"ok":true}' },
    ]);

    const thoughtOnlyAndEmpty = mapGeminiToOpenAIResponses(
      {
        contents: [
          { role: 'user', parts: [{ text: 'First prompt' }] },
          {
            role: 'model',
            parts: [{ text: 'Internal thought only', thought: true }],
            openaiResponsesEncryptedItems: [{ type: 'reasoning', id: 'rs_mid_orphan', encrypted_content: 'enc-mid' }],
          },
          { role: 'user', parts: [{ text: 'Second prompt' }] },
          {
            role: 'model',
            parts: [{ text: '' }],
            openaiResponsesEncryptedItems: [{ type: 'reasoning', id: 'rs_empty_orphan', encrypted_content: 'enc-empty' }],
          },
          {
            role: 'model',
            parts: [{ text: 'Trailing thought only', thought: true }],
            openaiResponsesEncryptedItems: [{ type: 'reasoning', id: 'rs_tail_orphan', encrypted_content: 'enc-tail' }],
          },
        ],
      },
      'gpt-5',
    );

    expect(thoughtOnlyAndEmpty.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'First prompt' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Second prompt' }] },
    ]);
  });

  it('clears stale server-assigned item ids on leading output items in stateless replays while preserving call_id pairing and post-user ids', () => {
    const leadingReasoning = { type: 'reasoning', id: 'rs_lead', encrypted_content: 'enc-lead' };
    const leadingMessage = {
      type: 'message',
      id: 'msg_lead',
      role: 'assistant',
      content: [{ type: 'output_text', text: 'Earlier reply' }],
    };
    const leadingCall = {
      type: 'function_call',
      id: 'fc_lead',
      call_id: 'call_prev',
      name: 'prev_tool',
      arguments: '{"k":1}',
    };
    const postUserReasoning = { type: 'reasoning', id: 'rs_after', encrypted_content: 'enc-after' };

    const mapped = mapGeminiToOpenAIResponses(
      {
        contents: [
          {
            role: 'model',
            parts: [{ functionCall: { id: 'call_1', name: 'lookup_profile', args: { name: 'Ada' } } }],
            openaiResponsesEncryptedItems: [leadingReasoning, leadingMessage, leadingCall],
          },
          {
            role: 'user',
            parts: [{ functionResponse: { id: 'call_1', name: 'lookup_profile', response: { found: true } } }],
          },
          { role: 'user', parts: [{ text: 'Summarize result' }] },
          {
            role: 'model',
            parts: [{ text: 'Found Ada.' }],
            openaiResponsesEncryptedItems: [postUserReasoning],
          },
        ],
      },
      'gpt-5',
    );

    expect(mapped.store).toBe(false);
    expect(mapped.input).toEqual([
      { type: 'reasoning', encrypted_content: 'enc-lead' },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Earlier reply' }],
      },
      {
        type: 'function_call',
        call_id: 'call_prev',
        name: 'prev_tool',
        arguments: '{"k":1}',
      },
      { type: 'function_call', call_id: 'call_1', name: 'lookup_profile', arguments: '{"name":"Ada"}' },
      { type: 'function_call_output', call_id: 'call_1', output: '{"found":true}' },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Summarize result' }] },
      { type: 'reasoning', id: 'rs_after', encrypted_content: 'enc-after' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Found Ada.' }] },
    ]);

    // Caller fixture objects must not be mutated in place.
    expect(leadingReasoning.id).toBe('rs_lead');
    expect(leadingMessage.id).toBe('msg_lead');
    expect(leadingCall.id).toBe('fc_lead');

    // Direct helper check: store=true preserves leading output item IDs, store=false strips them without touching call_id.
    const rawItems = [
      { type: 'message', role: 'system', content: [{ type: 'input_text', text: 'Context' }] },
      { type: 'reasoning', id: 'rs_0', encrypted_content: 'enc-0' },
      { type: 'function_call', id: 'fc_0', call_id: 'call_0', name: 'tool_0', arguments: '{}' },
      { type: 'function_call_output', call_id: 'call_0', output: '{"ok":true}' },
      { type: 'message', role: 'assistant', id: 'msg_0', content: [{ type: 'output_text', text: 'Step 0' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Next' }] },
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'enc-1' },
      { type: 'message', role: 'assistant', id: 'msg_1', content: [{ type: 'output_text', text: 'Step 1' }] },
    ];

    expect(clearLeadingOutputItemIDs(rawItems, false)).toEqual([
      { type: 'message', role: 'system', content: [{ type: 'input_text', text: 'Context' }] },
      { type: 'reasoning', encrypted_content: 'enc-0' },
      { type: 'function_call', call_id: 'call_0', name: 'tool_0', arguments: '{}' },
      { type: 'function_call_output', call_id: 'call_0', output: '{"ok":true}' },
      { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Step 0' }] },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Next' }] },
      { type: 'reasoning', id: 'rs_1', encrypted_content: 'enc-1' },
      { type: 'message', role: 'assistant', id: 'msg_1', content: [{ type: 'output_text', text: 'Step 1' }] },
    ]);
    expect(clearLeadingOutputItemIDs(rawItems, true)).toEqual(rawItems);
  });

  it('trims single and multiple dangling trailing reasoning items while preserving reasoning followed by assistant message or function_call', () => {
    const userMsg = { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Hello' }] };
    const assistantMsg = { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Hi' }] };
    const toolCall = { type: 'function_call', call_id: 'call_1', name: 'lookup', arguments: '{}' };
    const r1 = { type: 'reasoning', id: 'rs_1', encrypted_content: 'enc-1' };
    const r2 = { type: 'reasoning', id: 'rs_2', encrypted_content: 'enc-2' };
    const r3 = { type: 'reasoning', id: 'rs_3', encrypted_content: 'enc-3' };

    const singleTrailing = [userMsg, r1];
    expect(trimTrailingReasoningItems(singleTrailing)).toEqual([userMsg]);
    expect(singleTrailing).toHaveLength(2);

    expect(trimTrailingReasoningItems([userMsg, r1, assistantMsg, r2, r3])).toEqual([userMsg, r1, assistantMsg]);
    expect(trimTrailingReasoningItems([r1, r2])).toEqual([]);
    expect(trimTrailingReasoningItems([userMsg, r1, assistantMsg])).toEqual([userMsg, r1, assistantMsg]);
    expect(trimTrailingReasoningItems([userMsg, r1, toolCall])).toEqual([userMsg, r1, toolCall]);

    // End-to-end: valid reasoning before a trailing assistant message or function_call is kept intact.
    const trailingPlainValid = mapGeminiToOpenAIResponses(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Hello' }] },
          {
            role: 'model',
            parts: [{ text: 'Hi' }],
            openaiResponsesEncryptedItems: [r1],
          },
        ],
      },
      'gpt-5',
    );
    expect(trailingPlainValid.input).toEqual([userMsg, r1, assistantMsg]);

    const trailingToolValid = mapGeminiToOpenAIResponses(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Hello' }] },
          {
            role: 'model',
            parts: [{ functionCall: { id: 'call_1', name: 'lookup', args: {} } }],
            openaiResponsesEncryptedItems: [r1],
          },
        ],
      },
      'gpt-5',
    );
    expect(trailingToolValid.input).toEqual([
      userMsg,
      r1,
      toolCall,
      {
        type: 'function_call_output',
        call_id: 'call_1',
        output: '{"error":"Tool execution cancelled or missing result."}',
      },
    ]);
  });
});

// ─── Response mapping ────────────────────────────────────────────────────

describe('mapOpenAIResponsesToGemini', () => {
  it('maps output_text, reasoning summary, function_call and usage', () => {
    const response = mapOpenAIResponsesToGemini(
      {
        status: 'completed',
        model: 'gpt-5',
        output: [
          { type: 'reasoning', summary: [{ type: 'summary_text', text: 'Plan the lookup.' }] },
          { type: 'message', content: [{ type: 'output_text', text: 'Done.' }] },
          {
            type: 'function_call',
            id: 'fc_1',
            call_id: 'call_1',
            name: 'lookup_profile',
            arguments: '{"name":"Ada"}',
          },
        ],
        usage: {
          input_tokens: 100,
          output_tokens: 40,
          total_tokens: 140,
          input_tokens_details: { cached_tokens: 25 },
          output_tokens_details: { reasoning_tokens: 10 },
        },
      },
      'gpt-5',
    );

    const parts = response.candidates[0].content.parts;
    expect(parts).toContainEqual({ text: 'Plan the lookup.', thought: true });
    expect(parts).toContainEqual({ text: 'Done.' });
    expect(parts.find((part) => part.functionCall)?.functionCall?.id).toBe('call_1');
    expect(response.candidates[0].finishReason).toBe('STOP');
    expect(response.usageMetadata).toEqual({
      promptTokenCount: 100,
      candidatesTokenCount: 30,
      totalTokenCount: 140,
      cachedContentTokenCount: 25,
      thoughtsTokenCount: 10,
    });
  });

  it('throws on failed responses', () => {
    expect(() =>
      mapOpenAIResponsesToGemini({ status: 'failed', error: { message: 'boom' } }, 'gpt-5'),
    ).toThrow('boom');
  });
});

// ─── Streaming ───────────────────────────────────────────────────────────

describe('mapOpenAIResponsesChunkToGemini', () => {
  it('emits text and reasoning deltas and keeps terminal usage', () => {
    const streamId = randomUUID();
    const text = mapOpenAIResponsesChunkToGemini(
      { type: 'response.output_text.delta', delta: 'Hel' },
      'gpt-5',
      streamId,
    );
    expect(text?.content.parts).toEqual([{ text: 'Hel' }]);

    const reasoning = mapOpenAIResponsesChunkToGemini(
      { type: 'response.reasoning_summary_text.delta', delta: 'Think' },
      'gpt-5',
      streamId,
    );
    expect(reasoning?.content.parts).toEqual([{ text: 'Think', thought: true }]);

    const terminal = mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.completed',
        response: {
          status: 'completed',
          model: 'gpt-5',
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'Hello' }] }],
          usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
        },
      },
      'gpt-5',
      streamId,
    );
    expect(terminal?.finishReason).toBe('STOP');
    expect(terminal?.content.parts).toEqual([]);
    expect(terminal?.usageMetadata?.promptTokenCount).toBe(5);
    expect(terminal?.modelVersion).toBe('gpt-5');
  });

  it('streams function call deltas and emits call_id rather than item id', () => {
    const streamId = randomUUID();
    mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'lookup_profile', arguments: '' },
      },
      'gpt-5',
      streamId,
    );
    const delta = mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.function_call_arguments.delta',
        output_index: 0,
        item_id: 'fc_1',
        delta: '{"name":"Ada"}',
      },
      'gpt-5',
      streamId,
    );
    expect(delta).toBeNull();

    const done = mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: { type: 'function_call', id: 'fc_1', call_id: 'call_1', name: 'lookup_profile', arguments: '{"name":"Ada"}' },
      },
      'gpt-5',
      streamId,
    );
    expect(done?.content.parts[0].functionCall).toEqual({ id: 'call_1', name: 'lookup_profile', args: { name: 'Ada' } });
  });

  it('does not re-emit a tool call already delivered through output_index deltas', () => {
    const streamId = randomUUID();
    mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.output_item.added',
        output_index: 1,
        item: { type: 'function_call', id: 'fc_9', call_id: 'call_9', name: 'lookup_profile', arguments: '' },
      },
      'gpt-5',
      streamId,
    );
    mapOpenAIResponsesChunkToGemini(
      { type: 'response.function_call_arguments.delta', output_index: 1, item_id: 'fc_9', delta: '{"name":"Ada"}' },
      'gpt-5',
      streamId,
    );
    mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.output_item.done',
        output_index: 1,
        item: { type: 'function_call', id: 'fc_9', call_id: 'call_9', name: 'lookup_profile', arguments: '{"name":"Ada"}' },
      },
      'gpt-5',
      streamId,
    );
    const terminal = mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.completed',
        response: {
          status: 'completed',
          output: [
            { type: 'message', content: [{ type: 'output_text', text: 'Looking.' }] },
            { type: 'function_call', id: 'fc_9', call_id: 'call_9', name: 'lookup_profile', arguments: '{"name":"Ada"}' },
          ],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        },
      },
      'gpt-5',
      streamId,
    );
    expect(terminal?.content.parts).toEqual([{ text: 'Looking.' }]);
  });

  it('falls back to terminal output items when deltas were not emitted', () => {
    const streamId = randomUUID();
    const terminal = mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.completed',
        response: {
          status: 'completed',
          output: [
            { type: 'message', content: [{ type: 'output_text', text: 'Only terminal' }] },
            {
              type: 'function_call',
              id: 'fc_2',
              call_id: 'call_2',
              name: 'lookup_profile',
              arguments: '{"name":"Grace"}',
            },
          ],
          usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
        },
      },
      'gpt-5',
      streamId,
    );
    const parts = terminal?.content.parts || [];
    expect(parts).toContainEqual({ text: 'Only terminal' });
    expect(parts.find((part) => part.functionCall)?.functionCall?.id).toBe('call_2');
  });

  it('ignores unknown keepalive events and throws on failed streams', () => {
    expect(mapOpenAIResponsesChunkToGemini({ type: 'response.created' }, 'gpt-5', randomUUID())).toBeNull();
    expect(() =>
      mapOpenAIResponsesChunkToGemini(
        { type: 'response.failed', response: { status: 'failed', error: { message: 'bad' } } },
        'gpt-5',
        randomUUID(),
      ),
    ).toThrow('bad');
  });
});

// ─── Usage telemetry ─────────────────────────────────────────────────────

describe('Responses usage telemetry', () => {
  it('extracts Responses usage with reasoning subtracted from candidates', () => {
    expect(
      extractOpenAIResponsesUsageMetadata({
        input_tokens: 100,
        output_tokens: 40,
        total_tokens: 140,
        input_tokens_details: { cached_tokens: 25 },
        output_tokens_details: { reasoning_tokens: 10 },
      }),
    ).toEqual({
      promptTokenCount: 100,
      candidatesTokenCount: 30,
      totalTokenCount: 140,
      cachedContentTokenCount: 25,
      thoughtsTokenCount: 10,
    });
  });

  it('reads telemetry from response.completed chunks', () => {
    const telemetry = createStreamTelemetry('openai-responses', 'gpt-5');
    telemetry.observe({
      type: 'response.completed',
      response: {
        model: 'gpt-5',
        usage: {
          input_tokens: 10,
          output_tokens: 6,
          total_tokens: 16,
          output_tokens_details: { reasoning_tokens: 2 },
        },
      },
    });
    const snapshot = telemetry.snapshot();
    expect(snapshot.modelVersion).toBe('gpt-5');
    expect(snapshot.usageMetadata).toMatchObject({ promptTokenCount: 10, candidatesTokenCount: 4, thoughtsTokenCount: 2 });
  });
});

// ─── Request options ─────────────────────────────────────────────────────

describe('applyRequestOptions for Responses', () => {
  it('sets reasoning include, summary auto, max_output_tokens, preserves prompt_cache_key when supplied, and drops stream_options', () => {
    const result = applyRequestOptions(
      { model: 'gpt-5', input: [], stream: false, stream_options: { include_usage: true } },
      model('https://api.openai.com/v1/responses', { reasoningEffort: 'high', maxOutputTokens: 512 }),
      'openai-responses',
      true,
      undefined,
      { promptCacheKey: 'cache-key-1' },
    );
    expect(result.max_output_tokens).toBe(512);
    expect(result.reasoning).toEqual({ effort: 'high', summary: 'auto' });
    expect(result.include).toEqual(['reasoning.encrypted_content']);
    expect(result.stream_options).toBeUndefined();
    expect(result.prompt_cache_key).toBe('cache-key-1');
    expect(result.temperature).toBeUndefined();
    expect(result.max_tokens).toBeUndefined();

    const withoutCacheOption = applyRequestOptions(
      { model: 'gpt-5', input: [], stream: false },
      model('https://api.openai.com/v1/responses', { reasoningEffort: 'high' }),
      'openai-responses',
      true,
    );
    expect(withoutCacheOption.prompt_cache_key).toBeUndefined();
    expect(withoutCacheOption.reasoning).toEqual({ effort: 'high', summary: 'auto' });
  });

  it('respects explicit extraBody.reasoning.summary values, null opt-out, and omits auto summary during compaction', () => {
    const customSummary = applyRequestOptions(
      { model: 'gpt-5', input: [], stream: true },
      model('https://api.openai.com/v1/responses', {
        reasoningEffort: 'high',
        extraBody: { reasoning: { summary: 'concise' } },
      }),
      'openai-responses',
      true,
    );
    expect(customSummary.reasoning).toEqual({ effort: 'high', summary: 'concise' });

    const nullOptOut = applyRequestOptions(
      { model: 'gpt-5', input: [], stream: true },
      model('https://api.openai.com/v1/responses', {
        reasoningEffort: 'high',
        extraBody: { reasoning: { summary: null } },
      }),
      'openai-responses',
      true,
    );
    expect(nullOptOut.reasoning).toEqual({ effort: 'high' });

    const compaction = applyRequestOptions(
      { model: 'gpt-5', input: [], stream: true },
      model('https://api.openai.com/v1/responses', { reasoningEffort: 'high' }),
      'openai-responses',
      true,
      'low',
    );
    expect(compaction.reasoning).toEqual({ effort: 'low' });
  });

  it('keeps temperature when no reasoning effort is active', () => {
    const result = applyRequestOptions(
      { model: 'gpt-5', input: [], temperature: 0.2, stream: false },
      model('https://api.openai.com/v1/responses'),
      'openai-responses',
      false,
    );
    expect(result.temperature).toBe(0.2);
    expect(result.reasoning).toBeUndefined();
  });

  it('downgrades forced Anthropic tool_choice when thinking is enabled', () => {
    const result = applyRequestOptions(
      { model: 'claude', messages: [], tool_choice: { type: 'any' } },
      model('https://api.anthropic.com/v1/messages', { provider: 'anthropic', apiFormat: 'anthropic', reasoningEffort: 'high' }),
      'anthropic',
      false,
    );
    expect(result.thinking).toMatchObject({ type: 'enabled' });
    expect(result.tool_choice).toEqual({ type: 'auto' });
  });

  it('leaves tool_choice untouched when thinking is disabled', () => {
    const result = applyRequestOptions(
      { model: 'claude', messages: [], tool_choice: { type: 'any' } },
      model('https://api.anthropic.com/v1/messages', { provider: 'anthropic', apiFormat: 'anthropic' }),
      'anthropic',
      false,
    );
    expect(result.tool_choice).toEqual({ type: 'any' });
  });
});

// ─── Reasoning replay LRU + encrypted items ──────────────────────────────

describe('Reasoning replay cache for Responses', () => {
  const fixture = {
    name: 'models/reasoning',
    provider: 'openai-responses',
    apiUrl: 'https://api.openai.com/v1/responses',
    apiFormat: 'openai-responses',
    apiKey: 'k',
  };
  const body = { labels: { cascade_id: 'conversation-a' }, contents: [{ role: 'user', parts: [{ text: 'go' }] }] };
  const call = { functionCall: { id: 'call-a', name: 'lookup_profile', args: { name: 'Ada' } } };
  const history = {
    ...body,
    contents: [...body.contents, { role: 'model', parts: [call] }],
  };

  it('refreshes recency on a hit so frequently-read entries survive FIFO eviction', () => {
    const cache = new ReasoningReplayCache();
    for (let i = 0; i < 256; i++) {
      cache.record(
        { labels: { cascade_id: `conversation-${i}` }, contents: body.contents },
        fixture,
        [{ text: `plan-${i}`, thought: true }, call],
      );
    }
    // Refresh the oldest entry, then insert a new one to force one eviction.
    const oldest = cache.restore(
      { ...body, labels: { cascade_id: 'conversation-0' }, contents: history.contents },
      fixture,
    );
    expect(oldest.contents?.[1].parts?.some((part) => part.thought)).toBe(true);
    cache.record(
      { labels: { cascade_id: 'conversation-new' }, contents: body.contents },
      fixture,
      [{ text: 'fresh', thought: true }, call],
    );
    const stillThere = cache.restore(
      { ...body, labels: { cascade_id: 'conversation-0' }, contents: history.contents },
      fixture,
    );
    expect(stillThere.contents?.[1].parts?.some((part) => part.thought)).toBe(true);
  });

  it('stores and restores encrypted reasoning items within the same scope', () => {
    const cache = new ReasoningReplayCache();
    const encrypted = [{ type: 'reasoning', id: 'rs_1', encrypted_content: 'ciphertext' }];
    cache.record(body, fixture, [{ text: 'plan', thought: true }, call], encrypted);
    expect(cache.restoreEncryptedItems(history, fixture)).toEqual(encrypted);

    const otherScope = { ...fixture, name: 'models/other' };
    expect(cache.restoreEncryptedItems(history, otherScope)).toBeUndefined();
  });
});

// ─── End-to-end through runCustomModelRequest ────────────────────────────

describe('runCustomModelRequest with openai-responses', () => {
  it('routes to /v1/responses and forwards input/instructions without Chat-only knobs', async () => {
    const captured: { url?: string; body?: Record<string, unknown> } = {};
    const upstream = await serve(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      captured.url = req.url;
      captured.body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          status: 'completed',
          model: 'gpt-5',
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }],
          usage: { input_tokens: 3, output_tokens: 1, total_tokens: 4 },
        }),
      );
    });

    const configured = model(`${upstream}/v1/chat/completions`);
    const proxyUrl = await serve((_req, res) =>
      void runCustomModelRequest(
        res,
        configured,
        {
          systemInstruction: { parts: [{ text: 'Be terse.' }] },
          contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
        },
        false,
        [configured],
        false,
      ),
    );

    const response = await fetch(proxyUrl);
    expect(response.status).toBe(200);
    expect(captured.url).toBe('/v1/responses');
    expect(captured.body?.store).toBe(false);
    expect(captured.body?.instructions).toBe('Be terse.');
    expect(captured.body?.stream_options).toBeUndefined();
    expect(typeof captured.body?.prompt_cache_key).toBe('string');
    const payload = (await response.json()) as {
      candidates?: { content?: { parts?: { text?: string }[] } }[];
    };
    expect(payload.candidates?.[0]?.content?.parts?.[0]?.text).toBe('OK');
  });

  it('streams Responses SSE deltas to the Gemini client', async () => {
    const upstream = await serve((_req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      sse(res, { type: 'response.created', response: { id: 'resp_1', model: 'gpt-5' } });
      sse(res, { type: 'response.output_text.delta', delta: 'Hel' });
      sse(res, { type: 'response.output_text.delta', delta: 'lo' });
      sse(res, {
        type: 'response.completed',
        response: {
          status: 'completed',
          model: 'gpt-5',
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'Hello' }] }],
          usage: { input_tokens: 2, output_tokens: 2, total_tokens: 4 },
        },
      });
      sse(res, '[DONE]');
      res.end();
    });

    const configured = model(`${upstream}/v1/responses`);
    const proxyUrl = await serve((_req, res) =>
      void runCustomModelRequest(
        res,
        configured,
        { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] },
        true,
        [configured],
        false,
      ),
    );

    const response = await fetch(proxyUrl);
    expect(response.status).toBe(200);
    const payloads = (await response.text())
      .split('\n')
      .filter((line) => line.startsWith('data: '))
      .map((line) => JSON.parse(line.slice(6)) as {
        candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[];
        usageMetadata?: { promptTokenCount?: number };
      });
    const text = payloads
      .flatMap((payload) => payload.candidates || [])
      .flatMap((candidate) => candidate.content?.parts || [])
      .map((part) => part.text || '')
      .join('');
    expect(text).toBe('Hello');
    const terminal = payloads.find((payload) => payload.candidates?.[0]?.finishReason === 'STOP');
    expect(terminal).toBeDefined();
  });

  it('drops temperature and top_p on reasoning models even without explicit reasoningEffort, but keeps them on gpt-4o', () => {
    const reasoningPayload = mapGeminiToOpenAIResponses(
      {
        contents: [{ role: 'user', parts: [{ text: 'solve' }] }],
        generationConfig: { temperature: 0.7, topP: 0.9, maxOutputTokens: 256 },
      },
      'gpt-5',
    );
    expect(reasoningPayload.temperature).toBeUndefined();
    expect(reasoningPayload.top_p).toBeUndefined();
    expect(reasoningPayload.max_output_tokens).toBe(256);

    const o3Payload = mapGeminiToOpenAIResponses(
      {
        contents: [{ role: 'user', parts: [{ text: 'solve' }] }],
        generationConfig: { temperature: 0.5, topP: 0.8 },
      },
      'o3',
    );
    expect(o3Payload.temperature).toBeUndefined();
    expect(o3Payload.top_p).toBeUndefined();

    const nonReasoningPayload = mapGeminiToOpenAIResponses(
      {
        contents: [{ role: 'user', parts: [{ text: 'hello' }] }],
        generationConfig: { temperature: 0.4, topP: 0.85 },
      },
      'gpt-4o',
    );
    expect(nonReasoningPayload.temperature).toBe(0.4);
    expect(nonReasoningPayload.top_p).toBe(0.85);
  });

  it('places encrypted reasoning items immediately before their matching turn in multi-turn tool histories', () => {
    const cache = new ReasoningReplayCache();
    const fixture = {
      name: 'models/reasoning-multi',
      provider: 'openai-responses',
      apiUrl: 'https://api.openai.com/v1/responses',
      apiFormat: 'openai-responses',
      apiKey: 'k',
    };
    const callA = { functionCall: { id: 'call_a', name: 'tool_a', args: { step: 1 } } };
    const callB = { functionCall: { id: 'call_b', name: 'tool_b', args: { step: 2 } } };
    const base = { labels: { cascade_id: 'conv-multi' }, contents: [{ role: 'user', parts: [{ text: 'start' }] }] };
    const encA = [{ type: 'reasoning', id: 'rs_a', encrypted_content: 'enc-turn-1' }];
    const encB = [{ type: 'reasoning', id: 'rs_b', encrypted_content: 'enc-turn-2' }];
    cache.record(base, fixture, [{ text: 'think 1', thought: true }, callA], encA);
    cache.record(base, fixture, [{ text: 'think 2', thought: true }, callB], encB);

    const multiTurnHistory = {
      ...base,
      contents: [
        { role: 'user', parts: [{ text: 'start' }] },
        { role: 'model', parts: [callA] },
        { role: 'user', parts: [{ functionResponse: { id: 'call_a', name: 'tool_a', response: { ok: 1 } } }] },
        { role: 'model', parts: [callB] },
        { role: 'user', parts: [{ functionResponse: { id: 'call_b', name: 'tool_b', response: { ok: 2 } } }] },
      ],
    };

    const restored = cache.restoreEncryptedTurns(multiTurnHistory, fixture);
    const mapped = mapGeminiToOpenAIResponses(restored, 'gpt-5');
    const items = mapped.input as Record<string, unknown>[];
    const idxEncA = items.findIndex((item) => item.id === 'rs_a');
    const idxCallA = items.findIndex((item) => item.type === 'function_call' && item.call_id === 'call_a');
    const idxEncB = items.findIndex((item) => item.id === 'rs_b');
    const idxCallB = items.findIndex((item) => item.type === 'function_call' && item.call_id === 'call_b');
    expect(idxEncA).toBeGreaterThan(-1);
    expect(idxEncA + 1).toBe(idxCallA);
    expect(idxEncB).toBeGreaterThan(idxCallA);
    expect(idxEncB + 1).toBe(idxCallB);

    // Top-level fallback attaches to the LAST assistant functionCall turn, never the oldest.
    const topLevelMapped = mapGeminiToOpenAIResponses(
      { ...multiTurnHistory, openaiResponsesEncryptedItems: encB },
      'gpt-5',
    );
    const topItems = topLevelMapped.input as Record<string, unknown>[];
    const topEncB = topItems.findIndex((item) => item.id === 'rs_b');
    const topCallB = topItems.findIndex((item) => item.type === 'function_call' && item.call_id === 'call_b');
    expect(topEncB + 1).toBe(topCallB);
  });

  it('validates same-chunk multi-tool OpenAI deltas without index fields without spurious 502', async () => {
    const upstream = await serve((_req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      sse(res, {
        choices: [
          {
            delta: {
              tool_calls: [
                { id: 'call_first', function: { name: 'first_tool', arguments: '{"a":1}' } },
                { id: 'call_second', function: { name: 'second_tool', arguments: '{"b":2}' } },
              ],
            },
            finish_reason: 'tool_calls',
          },
        ],
      });
      sse(res, '[DONE]');
      res.end();
    });

    const openaiModel = {
      ...model(`${upstream}/v1/chat/completions`),
      provider: 'openai',
      apiFormat: 'openai' as const,
      externalModelName: 'gpt-4o',
    };
    const proxyUrl = await serve((_req, res) =>
      void runCustomModelRequest(
        res,
        openaiModel,
        { contents: [{ role: 'user', parts: [{ text: 'call two tools' }] }] },
        true,
        [openaiModel],
        false,
      ),
    );

    const response = await fetch(proxyUrl);
    expect(response.status).toBe(200);
    const bodyText = await response.text();
    expect(bodyText).toContain('first_tool');
    expect(bodyText).toContain('second_tool');
  });

  it('drains orphaned function calls into synthetic function_call_output items when history has no functionResponse', () => {
    const payload = mapGeminiToOpenAIResponses(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Look up Ada' }] },
          {
            role: 'model',
            parts: [{ functionCall: { id: 'call_1', name: 'lookup_profile', args: { name: 'Ada' } } }],
          },
          { role: 'user', parts: [{ text: 'Never mind, just continue.' }] },
          {
            role: 'model',
            parts: [{ functionCall: { id: 'call_2', name: 'lookup_profile', args: { name: 'Grace' } } }],
          },
        ],
      },
      'gpt-5',
    );

    const input = payload.input as Record<string, unknown>[];
    const call1Idx = input.findIndex((item) => item.type === 'function_call' && item.call_id === 'call_1');
    const out1Idx = input.findIndex((item) => item.type === 'function_call_output' && item.call_id === 'call_1');
    const userIdx = input.findIndex(
      (item) =>
        item.type === 'message' &&
        item.role === 'user' &&
        Array.isArray(item.content) &&
        (item.content as { text?: string }[]).some((part) => part.text === 'Never mind, just continue.'),
    );
    const call2Idx = input.findIndex((item) => item.type === 'function_call' && item.call_id === 'call_2');
    const out2Idx = input.findIndex((item) => item.type === 'function_call_output' && item.call_id === 'call_2');

    expect(call1Idx).toBeGreaterThan(-1);
    expect(out1Idx).toBe(call1Idx + 1);
    expect(userIdx).toBe(out1Idx + 1);
    expect(call2Idx).toBeGreaterThan(userIdx);
    expect(out2Idx).toBe(call2Idx + 1);
  });

  it('preserves user text and inline image parts paired in the same turn as functionResponse', () => {
    const tinyPngBase64 =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=';
    const payload = mapGeminiToOpenAIResponses(
      {
        contents: [
          {
            role: 'model',
            parts: [{ functionCall: { id: 'call_img', name: 'capture_screen', args: {} } }],
          },
          {
            role: 'user',
            parts: [
              { functionResponse: { id: 'call_img', name: 'capture_screen', response: { ok: true } } },
              { text: 'Inspect this screenshot' },
              { inlineData: { mimeType: 'image/png', data: tinyPngBase64 } },
              { fileData: { mimeType: 'text/plain', fileUri: 'file:///tmp/notes.txt' } },
            ],
          },
        ],
      },
      'gpt-5',
    );

    const input = payload.input as Record<string, unknown>[];
    expect(input).toEqual([
      { type: 'function_call', call_id: 'call_img', name: 'capture_screen', arguments: '{}' },
      { type: 'function_call_output', call_id: 'call_img', output: '{"ok":true}' },
      {
        type: 'message',
        role: 'user',
        content: [
          { type: 'input_text', text: 'Inspect this screenshot' },
          { type: 'input_image', image_url: `data:image/png;base64,${tinyPngBase64}`, detail: 'auto' },
          { type: 'input_text', text: '[File reference: file:///tmp/notes.txt (text/plain)]' },
        ],
      },
    ]);
  });

  it('deduplicates function_call on response.completed by emittedCallIds even when item.id is absent and output_index shifts', () => {
    const streamId = randomUUID();
    const first = mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: {
          type: 'function_call',
          call_id: 'c1',
          name: 'lookup_profile',
          arguments: '{"name":"Ada"}',
        },
      },
      'gpt-5',
      streamId,
    );
    expect(first?.content.parts).toHaveLength(1);
    expect(first?.content.parts[0].functionCall?.id).toBe('c1');

    const completed = mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.completed',
        response: {
          status: 'completed',
          output: [
            { type: 'message', content: [{ type: 'output_text', text: 'Done.' }] },
            {
              type: 'function_call',
              call_id: 'c1',
              name: 'lookup_profile',
              arguments: '{"name":"Ada"}',
            },
          ],
        },
      },
      'gpt-5',
      streamId,
    );
    const completedCalls = (completed?.content.parts || []).filter((part) => part.functionCall);
    expect(completedCalls).toHaveLength(0);

    // Separate namespace check: an emitted item.id must not collide with a different call_id.
    const streamId2 = randomUUID();
    mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: {
          type: 'function_call',
          id: 'shared_token',
          call_id: 'call_alpha',
          name: 'lookup_profile',
          arguments: '{"name":"Ada"}',
        },
      },
      'gpt-5',
      streamId2,
    );
    const completed2 = mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.completed',
        response: {
          status: 'completed',
          output: [
            {
              type: 'function_call',
              id: 'shared_token',
              call_id: 'call_alpha',
              name: 'lookup_profile',
              arguments: '{"name":"Ada"}',
            },
            {
              type: 'function_call',
              call_id: 'shared_token',
              name: 'other_tool',
              arguments: '{"ok":true}',
            },
          ],
        },
      },
      'gpt-5',
      streamId2,
    );
    const remainingCalls = (completed2?.content.parts || []).filter((part) => part.functionCall);
    expect(remainingCalls).toHaveLength(1);
    expect(remainingCalls[0].functionCall?.name).toBe('other_tool');
    expect(remainingCalls[0].functionCall?.id).toBe('shared_token');
  });

  it('returns HTTP 502 without emitting args:{} when response.output_item.done has malformed JSON before SSE headers commit', async () => {
    let fallbackHits = 0;
    const primaryUpstream = await serve((_req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      sse(res, {
        type: 'response.output_item.done',
        output_index: 0,
        item: {
          type: 'function_call',
          call_id: 'call_bad',
          name: 'lookup_profile',
          arguments: '{broken',
        },
      });
      sse(res, {
        type: 'response.completed',
        response: { status: 'completed', output: [] },
      });
      res.end();
    });
    const fallbackUpstream = await serve((_req, res) => {
      fallbackHits += 1;
      res.setHeader('Content-Type', 'text/event-stream');
      sse(res, { type: 'response.output_text.delta', delta: 'fallback' });
      sse(res, { type: 'response.completed', response: { status: 'completed', output: [] } });
      res.end();
    });

    const fallbackModel = model(`${fallbackUpstream}/v1/responses`, { name: `models/${randomUUID()}` });
    const primaryModel = model(`${primaryUpstream}/v1/responses`, { fallbackModels: [fallbackModel.name] });
    const proxyUrl = await serve((_req, res) =>
      void runCustomModelRequest(
        res,
        primaryModel,
        { contents: [{ role: 'user', parts: [{ text: 'call tool' }] }] },
        true,
        [primaryModel, fallbackModel],
        false,
      ),
    );

    const response = await fetch(proxyUrl);
    expect(response.status).toBe(502);
    expect(fallbackHits).toBe(0);
    const bodyText = await response.text();
    expect(bodyText).not.toContain('lookup_profile');
    expect(bodyText).not.toContain('"functionCall"');
  });

  it('terminates stream cleanly with error when malformed response.output_item.done arrives after text delta already committed SSE headers', async () => {
    const upstream = await serve((_req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      sse(res, { type: 'response.output_text.delta', delta: 'Checking...' });
      sse(res, {
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'function_call', call_id: 'call_late', name: 'lookup_profile', arguments: '' },
      });
      sse(res, {
        type: 'response.function_call_arguments.delta',
        output_index: 0,
        delta: '{broken',
      });
      sse(res, {
        type: 'response.output_item.done',
        output_index: 0,
        item: { type: 'function_call', call_id: 'call_late', name: 'lookup_profile' },
      });
      sse(res, {
        type: 'response.completed',
        response: { status: 'completed', output: [] },
      });
      res.end();
    });

    const responsesModel = model(`${upstream}/v1/responses`);
    const proxyUrl = await serve((_req, res) =>
      void runCustomModelRequest(
        res,
        responsesModel,
        { contents: [{ role: 'user', parts: [{ text: 'check then call' }] }] },
        true,
        [responsesModel],
        false,
      ),
    );

    const response = await fetch(proxyUrl);
    expect(response.status).toBe(200);
    const bodyText = await response.text();
    expect(bodyText).toContain('Checking...');
    expect(bodyText).toContain('event: error');
    expect(bodyText).not.toContain('lookup_profile');
    expect(bodyText).not.toContain('"functionCall"');
  });

  it('does not drop a different tool call shifted into a previously emitted output_index on response.completed', () => {
    const streamId = randomUUID();
    const first = mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.output_item.done',
        output_index: 0,
        item: { type: 'function_call', call_id: 'call_A', name: 'tool_a', arguments: '{"a":1}' },
      },
      'gpt-5',
      streamId,
    );
    expect(first?.content.parts[0].functionCall?.id).toBe('call_A');

    const completed = mapOpenAIResponsesChunkToGemini(
      {
        type: 'response.completed',
        response: {
          status: 'completed',
          output: [
            { type: 'function_call', call_id: 'call_B', name: 'tool_b', arguments: '{"b":2}' },
            { type: 'function_call', call_id: 'call_A', name: 'tool_a', arguments: '{"a":1}' },
          ],
        },
      },
      'gpt-5',
      streamId,
    );
    const completedCalls = (completed?.content.parts || []).filter((part) => part.functionCall);
    expect(completedCalls).toHaveLength(1);
    expect(completedCalls[0].functionCall?.id).toBe('call_B');
    expect(completedCalls[0].functionCall?.name).toBe('tool_b');
  });

  it('rejects non-string malformed arguments like [] or 42 on response.output_item.done with HTTP 502', async () => {
    for (const badArgs of [[], 42]) {
      const upstream = await serve((_req, res) => {
        res.setHeader('Content-Type', 'text/event-stream');
        sse(res, {
          type: 'response.output_item.done',
          output_index: 0,
          item: { type: 'function_call', call_id: 'call_non_str', name: 'lookup_profile', arguments: badArgs },
        });
        sse(res, { type: 'response.completed', response: { status: 'completed', output: [] } });
        res.end();
      });

      const responsesModel = model(`${upstream}/v1/responses`);
      const proxyUrl = await serve((_req, res) =>
        void runCustomModelRequest(
          res,
          responsesModel,
          { contents: [{ role: 'user', parts: [{ text: 'call tool' }] }] },
          true,
          [responsesModel],
          false,
        ),
      );

      const response = await fetch(proxyUrl);
      expect(response.status).toBe(502);
      const bodyText = await response.text();
      expect(bodyText).not.toContain('"functionCall"');
    }
  });

  it('resolves output_item.done by call_id consistently across validator and translator when output_index is omitted', async () => {
    const upstream = await serve((_req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      sse(res, {
        type: 'response.output_item.added',
        output_index: 0,
        item: { type: 'function_call', call_id: 'call_A', name: 'tool_a', arguments: '{"ok":true}' },
      });
      sse(res, {
        type: 'response.output_item.added',
        output_index: 1,
        item: { type: 'function_call', call_id: 'call_B', name: 'tool_b', arguments: '{broken' },
      });
      sse(res, {
        type: 'response.output_item.done',
        item: { type: 'function_call', call_id: 'call_A', name: 'tool_a' },
      });
      sse(res, {
        type: 'response.completed',
        response: {
          status: 'completed',
          output: [
            { type: 'function_call', call_id: 'call_A', name: 'tool_a', arguments: '{"ok":true}' },
            { type: 'function_call', call_id: 'call_B', name: 'tool_b', arguments: '{"b":2}' },
          ],
        },
      });
      res.end();
    });

    const responsesModel = model(`${upstream}/v1/responses`);
    const proxyUrl = await serve((_req, res) =>
      void runCustomModelRequest(
        res,
        responsesModel,
        { contents: [{ role: 'user', parts: [{ text: 'call two tools' }] }] },
        true,
        [responsesModel],
        false,
      ),
    );

    const response = await fetch(proxyUrl);
    const bodyText = await response.text();
    // call_A must be emitted with its own valid args {"ok":true}, NOT empty {} from slot 1's broken buffer!
    expect(bodyText).toContain('"name":"tool_a","args":{"ok":true}');
  });

  it('replays plain-turn encrypted reasoning end-to-end across sequential runCustomModelRequest calls (SSE and JSON) and strips leading stale ids', async () => {
    const capturedBodies: Record<string, unknown>[] = [];
    let callCount = 0;

    const upstream = await serve(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        if (Buffer.isBuffer(chunk)) chunks.push(chunk);
        else chunks.push(Buffer.from(String(chunk)));
      }
      const parsedBody: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (parsedBody && typeof parsedBody === 'object' && !Array.isArray(parsedBody)) {
        capturedBodies.push(Object.fromEntries(Object.entries(parsedBody)));
      }
      callCount += 1;

      if (callCount === 1) {
        // Turn 1 (SSE): plain assistant text + encrypted reasoning item, no functionCall.
        res.setHeader('Content-Type', 'text/event-stream');
        sse(res, { type: 'response.created', response: { id: 'resp_sse_1', model: 'gpt-5' } });
        sse(res, { type: 'response.reasoning_summary_text.delta', delta: 'Think about closures.' });
        sse(res, { type: 'response.output_text.delta', delta: 'Closures capture ' });
        sse(res, { type: 'response.output_text.delta', delta: 'lexical bindings.' });
        sse(res, {
          type: 'response.completed',
          response: {
            status: 'completed',
            model: 'gpt-5',
            output: [
              {
                type: 'reasoning',
                id: 'rs_sse_plain_1',
                encrypted_content: 'enc-sse-plain-1',
                summary: [{ type: 'summary_text', text: 'Think about closures.' }],
              },
              {
                type: 'message',
                id: 'msg_sse_plain_1',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Closures capture lexical bindings.' }],
              },
            ],
            usage: { input_tokens: 10, output_tokens: 12, total_tokens: 22 },
          },
        });
        sse(res, '[DONE]');
        res.end();
        return;
      }

      if (callCount === 2) {
        // Turn 2 (JSON): plain assistant text + encrypted reasoning item, no functionCall.
        res.setHeader('Content-Type', 'application/json');
        res.end(
          JSON.stringify({
            status: 'completed',
            model: 'gpt-5',
            output: [
              {
                type: 'reasoning',
                id: 'rs_json_plain_2',
                encrypted_content: 'enc-json-plain-2',
              },
              {
                type: 'message',
                id: 'msg_json_plain_2',
                role: 'assistant',
                content: [{ type: 'output_text', text: 'Example: const fn = () => x;' }],
              },
            ],
            usage: { input_tokens: 20, output_tokens: 10, total_tokens: 30 },
          }),
        );
        return;
      }

      // Turn 3+ (JSON)
      res.setHeader('Content-Type', 'application/json');
      res.end(
        JSON.stringify({
          status: 'completed',
          model: 'gpt-5',
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }],
          usage: { input_tokens: 15, output_tokens: 2, total_tokens: 17 },
        }),
      );
    });

    const configured = model(`${upstream}/v1/responses`, { reasoningEffort: 'high' });
    const convId = `conv-plain-e2e-${randomUUID()}`;
    const sendTurn = async (requestBody: Record<string, unknown>, stream: boolean) => {
      const proxyUrl = await serve((_req, res) =>
        void runCustomModelRequest(res, configured, requestBody, stream, [configured], false),
      );
      const response = await fetch(proxyUrl);
      expect(response.status).toBe(200);
      await response.text();
    };

    // Turn 1: SSE plain assistant text turn records encrypted reasoning.
    await sendTurn(
      {
        labels: { cascade_id: convId },
        contents: [{ role: 'user', parts: [{ text: 'Explain closures' }] }],
      },
      true,
    );

    // Turn 2: JSON follow-up restores Turn 1's encrypted reasoning right before assistant message,
    // and records Turn 2's JSON plain-turn encrypted reasoning.
    await sendTurn(
      {
        labels: { cascade_id: convId },
        contents: [
          { role: 'user', parts: [{ text: 'Explain closures' }] },
          { role: 'model', parts: [{ text: 'Closures capture lexical bindings.' }] },
          { role: 'user', parts: [{ text: 'Give an example' }] },
        ],
      },
      false,
    );

    expect(capturedBodies[1]?.store).toBe(false);
    expect(capturedBodies[1]?.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Explain closures' }] },
      {
        type: 'reasoning',
        id: 'rs_sse_plain_1',
        encrypted_content: 'enc-sse-plain-1',
        summary: [{ type: 'summary_text', text: 'Think about closures.' }],
      },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Closures capture lexical bindings.' }],
      },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Give an example' }] },
    ]);

    // Turn 3: Truncated/leading plain history restores Turn 1 (stripped leading id!) AND Turn 2 (post-user id kept!).
    await sendTurn(
      {
        labels: { cascade_id: convId },
        contents: [
          { role: 'model', parts: [{ text: 'Closures capture lexical bindings.' }] },
          { role: 'user', parts: [{ text: 'Give an example' }] },
          { role: 'model', parts: [{ text: 'Example: const fn = () => x;' }] },
          { role: 'user', parts: [{ text: 'Thanks' }] },
        ],
      },
      false,
    );

    expect(capturedBodies[2]?.store).toBe(false);
    expect(capturedBodies[2]?.input).toEqual([
      {
        type: 'reasoning',
        encrypted_content: 'enc-sse-plain-1',
        summary: [{ type: 'summary_text', text: 'Think about closures.' }],
      },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Closures capture lexical bindings.' }],
      },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Give an example' }] },
      {
        type: 'reasoning',
        id: 'rs_json_plain_2',
        encrypted_content: 'enc-json-plain-2',
      },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Example: const fn = () => x;' }],
      },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Thanks' }] },
    ]);

    // Turn 4: Different conversation scope must NOT receive Turn 1's encrypted reasoning.
    await sendTurn(
      {
        labels: { cascade_id: `other-${convId}` },
        contents: [
          { role: 'user', parts: [{ text: 'Explain closures' }] },
          { role: 'model', parts: [{ text: 'Closures capture lexical bindings.' }] },
          { role: 'user', parts: [{ text: 'Follow up' }] },
        ],
      },
      false,
    );

    expect(capturedBodies[3]?.input).toEqual([
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Explain closures' }] },
      {
        type: 'message',
        role: 'assistant',
        content: [{ type: 'output_text', text: 'Closures capture lexical bindings.' }],
      },
      { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Follow up' }] },
    ]);
  });

  it('derives prompt_cache_key on /responses, preserves extraBody override, and caches 400/422 opt-out only after 2xx', async () => {
    const seen: Record<string, unknown>[] = [];
    let mode: 'reject-first' | 'accept-all' | 'always-400' = 'reject-first';
    const upstream = await serve((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        seen.push(body);
        if (
          (mode === 'reject-first' || mode === 'always-400') &&
          Object.prototype.hasOwnProperty.call(body, 'prompt_cache_key')
        ) {
          res.writeHead(mode === 'always-400' ? 400 : 422, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Unknown parameter: prompt_cache_key' } }));
          return;
        }
        if (mode === 'always-400') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Different validation error' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'completed',
            model: 'gpt-5',
            output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }],
            usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 },
          }),
        );
      });
    });

    const configured = model(`${upstream}/v1/responses`, { externalModelName: 'gpt-5-cache' });
    const send = (customModel: CustomModel, body: Record<string, unknown>) =>
      serve((_req, res) => void runCustomModelRequest(res, customModel, body, false, [customModel], false));

    // Unverified 400 -> 400 does NOT poison promptCacheKeyOptOut
    mode = 'always-400';
    const failUrl = await send(configured, {
      labels: { cascade_id: 'conv-cache-1' },
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
    });
    expect((await fetch(failUrl)).status).toBe(400);
    expect(seen).toHaveLength(2);
    expect(typeof seen[0].prompt_cache_key).toBe('string');
    expect(seen[1].prompt_cache_key).toBeUndefined();

    // Subsequent call still sends prompt_cache_key (not poisoned), retries once on 422, then caches opt-out after 200.
    mode = 'reject-first';
    const okUrl = await send(configured, {
      labels: { cascade_id: 'conv-cache-1' },
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
    });
    expect((await fetch(okUrl)).status).toBe(200);
    expect(seen).toHaveLength(4);
    expect(typeof seen[2].prompt_cache_key).toBe('string');
    expect(seen[3].prompt_cache_key).toBeUndefined();
    expect(seen[2].stream_options).toBeUndefined();

    mode = 'accept-all';
    const cachedUrl = await send(configured, {
      labels: { cascade_id: 'conv-cache-2' },
      contents: [{ role: 'user', parts: [{ text: 'next' }] }],
    });
    expect((await fetch(cachedUrl)).status).toBe(200);
    expect(seen).toHaveLength(5);
    expect(seen[4].prompt_cache_key).toBeUndefined();

    const overridden = model(`${upstream}/v1/responses`, {
      externalModelName: 'gpt-5-cache-override',
      extraBody: { prompt_cache_key: 'explicit-key' },
    });
    const overrideUrl = await send(overridden, {
      labels: { cascade_id: 'conv-cache-3' },
      contents: [{ role: 'user', parts: [{ text: 'override' }] }],
    });
    expect((await fetch(overrideUrl)).status).toBe(200);
    expect(seen[5].prompt_cache_key).toBe('explicit-key');
  });

  it('sends reasoning.summary auto on /responses and retries without summary on org verification / 400 / 403 / 422', async () => {
    const seen: Record<string, unknown>[] = [];
    let rejectMode: 'org-400' | 'forbidden-403' | 'unknown-422' | 'always-400' | 'accept' = 'org-400';
    const upstream = await serve((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        seen.push(body);
        const reasoning = body.reasoning as { summary?: unknown } | undefined;
        if (rejectMode === 'always-400') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: {
                message: reasoning?.summary
                  ? 'Your organization must be verified to generate reasoning summaries.'
                  : 'Another 400 error',
              },
            }),
          );
          return;
        }
        if (reasoning?.summary === 'auto' && rejectMode !== 'accept') {
          const status = rejectMode === 'forbidden-403' ? 403 : rejectMode === 'unknown-422' ? 422 : 400;
          const message =
            rejectMode === 'unknown-422'
              ? "Unknown parameter: 'reasoning.summary'."
              : 'Your organization must be verified to use reasoning summaries.';
          res.writeHead(status, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'completed',
            model: 'gpt-5',
            output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }],
            usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 },
          }),
        );
      });
    });

    const configured = model(`${upstream}/v1/responses`, {
      externalModelName: 'gpt-5-summary',
      reasoningEffort: 'high',
    });
    const call = (m: CustomModel, body: Record<string, unknown>, kind: 'request' | 'generation-test' = 'request') =>
      serve((_req, res) => void runCustomModelRequest(res, m, body, false, [m], false, kind)).then((url) =>
        fetch(url),
      );

    // 400 -> 400 must NOT poison reasoningSummaryOptOut
    rejectMode = 'always-400';
    expect((await call(configured, { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] })).status).toBe(400);
    expect(seen).toHaveLength(2);
    expect((seen[0].reasoning as Record<string, unknown>).summary).toBe('auto');
    expect((seen[1].reasoning as Record<string, unknown>).summary).toBeUndefined();
    expect(typeof seen[1].prompt_cache_key).toBe('string');

    // 403 org verification failure retries without summary (keeping prompt_cache_key!) and caches opt-out after 200
    rejectMode = 'forbidden-403';
    expect((await call(configured, { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] })).status).toBe(200);
    expect(seen).toHaveLength(4);
    expect((seen[2].reasoning as Record<string, unknown>).summary).toBe('auto');
    expect((seen[3].reasoning as Record<string, unknown>).summary).toBeUndefined();
    expect(seen[3].prompt_cache_key).toBe(seen[2].prompt_cache_key);

    // Cached opt-out skips summary on next request cleanly
    rejectMode = 'accept';
    expect((await call(configured, { contents: [{ role: 'user', parts: [{ text: 'next' }] }] })).status).toBe(200);
    expect(seen).toHaveLength(5);
    expect((seen[4].reasoning as Record<string, unknown>).summary).toBeUndefined();

    // Separate model still tests 422 unknown reasoning.summary opt-out and omits summary on probes
    const freshModel = model(`${upstream}/v1/responses`, {
      externalModelName: 'gpt-5-summary-422',
      reasoningEffort: 'medium',
    });
    expect(
      (await call(freshModel, { contents: [{ role: 'user', parts: [{ text: 'probe' }] }] }, 'generation-test')).status,
    ).toBe(200);
    expect((seen[5].reasoning as Record<string, unknown>).summary).toBeUndefined();

    rejectMode = 'unknown-422';
    expect((await call(freshModel, { contents: [{ role: 'user', parts: [{ text: 'real' }] }] })).status).toBe(200);
    expect(seen).toHaveLength(8);
    expect((seen[6].reasoning as Record<string, unknown>).summary).toBe('auto');
    expect((seen[7].reasoning as Record<string, unknown>).summary).toBeUndefined();
  });

  it('scopes compat opt-out caches by credential and apiFormat, ignores unrelated org errors, and never marks on failed HTTP 200 SSE', async () => {
    const seen: { auth?: string; body: Record<string, unknown> }[] = [];
    let mode:
      | 'unverified-summary-for-key-a'
      | 'unrelated-org-error'
      | 'unknown-max-output'
      | 'sse-failed-after-retry'
      | 'sse-midstream-failed'
      | 'reject-cache-chat'
      | 'accept' = 'unverified-summary-for-key-a';

    const upstream = await serve((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>;
        const auth = typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
        seen.push({ auth, body });
        const reasoning = body.reasoning as { summary?: unknown } | undefined;

        if (mode === 'unverified-summary-for-key-a' && auth === 'Bearer key-a' && reasoning?.summary === 'auto') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Organization must be verified to generate reasoning summaries.' } }));
          return;
        }
        if (mode === 'unrelated-org-error') {
          res.writeHead(403, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'Your organization must be verified to stream this model.' } }));
          return;
        }
        if (mode === 'unknown-max-output') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: "Unknown parameter: 'max_output_tokens'" } }));
          return;
        }
        if (mode === 'sse-failed-after-retry' || mode === 'sse-midstream-failed') {
          if (reasoning?.summary === 'auto') {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: { message: "Unknown parameter: 'reasoning.summary'" } }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          if (mode === 'sse-midstream-failed') {
            res.write(`data: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'partial' })}\n\n`);
          }
          res.write(
            `data: ${JSON.stringify({ type: 'response.failed', response: { status: 'failed', error: { message: 'upstream failed mid-stream' } } })}\n\n`,
          );
          res.end();
          return;
        }
        if (mode === 'reject-cache-chat' && Object.prototype.hasOwnProperty.call(body, 'prompt_cache_key')) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: "Unknown parameter: 'prompt_cache_key'" } }));
          return;
        }

        if (body.messages) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'c1', model: 'gpt-5', choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            status: 'completed',
            model: 'gpt-5',
            output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }],
            usage: { input_tokens: 2, output_tokens: 1, total_tokens: 3 },
          }),
        );
      });
    });

    const call = (m: CustomModel, stream = false) =>
      serve(
        (_req, res) =>
          void runCustomModelRequest(res, m, { contents: [{ role: 'user', parts: [{ text: 'hi' }] }] }, stream, [m], false),
      ).then((url) => fetch(url));

    // 1. Key-A opting out of reasoning.summary must NOT disable summary for Key-B on the same URL + model
    const modelA = model(`${upstream}/v1/shared`, { apiKey: 'key-a', externalModelName: 'gpt-5', reasoningEffort: 'high' });
    const modelB = model(`${upstream}/v1/shared`, { apiKey: 'key-b', externalModelName: 'gpt-5', reasoningEffort: 'high' });
    expect((await call(modelA)).status).toBe(200);
    expect(seen).toHaveLength(2);
    expect((seen[1].body.reasoning as Record<string, unknown>).summary).toBeUndefined();

    expect((await call(modelB)).status).toBe(200);
    expect(seen).toHaveLength(3);
    expect((seen[2].body.reasoning as Record<string, unknown>).summary).toBe('auto');

    // 2. Unrelated org error and unrelated named parameter must NOT strip summary or prompt_cache_key
    mode = 'unrelated-org-error';
    const countBeforeUnrelated = seen.length;
    expect((await call(modelB)).status).toBe(403);
    expect(seen).toHaveLength(countBeforeUnrelated + 1);

    mode = 'unknown-max-output';
    const countBeforeMaxOut = seen.length;
    expect((await call(modelB)).status).toBe(400);
    expect(seen).toHaveLength(countBeforeMaxOut + 1);

    // 3. HTTP 200 SSE that emits response.failed (pre-output -> 502, or mid-stream after 200 headers) must NOT mark reasoningSummaryOptOut
    mode = 'sse-failed-after-retry';
    const countBeforeSseFail = seen.length;
    expect((await call(modelB, true)).status).toBe(502);
    expect(seen).toHaveLength(countBeforeSseFail + 2);
    mode = 'accept';
    expect((await call(modelB)).status).toBe(200);
    expect((seen.at(-1)!.body.reasoning as Record<string, unknown>).summary).toBe('auto');

    mode = 'sse-midstream-failed';
    const countBeforeMidFail = seen.length;
    expect((await call(modelB, true)).status).toBe(200);
    expect(seen).toHaveLength(countBeforeMidFail + 2);
    mode = 'accept';
    expect((await call(modelB)).status).toBe(200);
    expect((seen.at(-1)!.body.reasoning as Record<string, unknown>).summary).toBe('auto');

    // 4. prompt_cache_key opt-out on Chat Completions ('openai') must NOT poison 'openai-responses' for same URL/model/key
    const chatSame = model(`${upstream}/v1/shared`, {
      provider: 'openai',
      apiFormat: 'openai',
      apiKey: 'key-c',
      externalModelName: 'gpt-5',
    });
    const respSame = model(`${upstream}/v1/shared`, {
      provider: 'openai-responses',
      apiFormat: 'openai-responses',
      apiKey: 'key-c',
      externalModelName: 'gpt-5',
    });
    mode = 'reject-cache-chat';
    expect((await call(chatSame)).status).toBe(200);
    mode = 'accept';
    expect((await call(respSame)).status).toBe(200);
    expect(typeof seen.at(-1)!.body.prompt_cache_key).toBe('string');
  });

  it('BUG-5a & BUG-6: defers mid-turn developer/system reminders, maps structured output to text.format, and honors nothink prefix', () => {
    const midTurn = mapGeminiToOpenAIResponses(
      {
        contents: [
          { role: 'user', parts: [{ text: 'run' }] },
          { role: 'model', parts: [{ functionCall: { id: 'c_1', name: 'read_file', args: { Path: '/a.txt' } } }] },
          { role: 'developer', parts: [{ text: 'System reminder mid-turn.' }] },
          { role: 'user', parts: [{ functionResponse: { id: 'c_1', name: 'read_file', response: { content: 'OK_DATA' } } }] },
          { role: 'user', parts: [{ text: 'continue' }] },
        ],
      },
      'gpt-5',
    );
    const items = midTurn.input as Array<Record<string, unknown>>;
    expect(JSON.stringify(items)).not.toContain('Tool execution cancelled');
    expect(items.map((item) => (item.type === 'message' ? `message:${item.role}` : item.type))).toEqual([
      'message:user',
      'function_call',
      'function_call_output',
      'message:system',
      'message:user',
    ]);

    const jsonSchemaPayload = mapGeminiToOpenAIResponses(
      {
        contents: [{ role: 'user', parts: [{ text: 'Return JSON' }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' } }, required: ['ok'] },
        } as never,
      },
      'gpt-5',
    );
    expect(jsonSchemaPayload.text).toEqual({
      format: {
        type: 'json_schema',
        name: 'response',
        schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
      },
    });

    const responseSchemaPayload = mapGeminiToOpenAIResponses(
      {
        contents: [{ role: 'user', parts: [{ text: 'Return JSON' }] }],
        generationConfig: {
          responseSchema: { type: 'OBJECT', properties: { count: { type: 'INTEGER' } } },
        } as never,
      },
      'gpt-5',
    );
    expect((responseSchemaPayload.text as { format: { type: string } }).format.type).toBe('json_schema');

    const jsonObjectPayload = mapGeminiToOpenAIResponses(
      {
        contents: [{ role: 'user', parts: [{ text: 'Return JSON' }] }],
        generationConfig: { responseMimeType: 'application/json' } as never,
      },
      'gpt-5',
    );
    expect(jsonObjectPayload.text).toEqual({ format: { type: 'json_object' } });

    const noThinkPayload = mapGeminiToOpenAIResponses(
      {
        contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
        generationConfig: { temperature: 0.4, topP: 0.9 },
      },
      'nothink/custom-thinking-model',
    );
    expect(noThinkPayload.temperature).toBe(0.4);
    expect(noThinkPayload.top_p).toBe(0.9);
  });
});
