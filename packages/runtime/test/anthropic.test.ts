import { afterAll, afterEach, describe, it, expect, beforeEach, vi } from 'vitest';
import * as http from 'node:http';
import { randomUUID } from 'node:crypto';
import * as shared from '../src/engine/shared';
import type { CustomModel } from '../src/engine/server';
import { applyRequestOptions } from '../src/engine/request-options';
import { runCustomModelRequest, stopCustomRequests } from '../src/engine/request-executor';
import { mapGeminiToAnthropic, mapAnthropicToGemini, mapAnthropicChunkToGemini } from '../src/engine/translators/anthropic';
import {
  createInlineThinkStreamCursor,
  extractInlineThink,
  findCodeRanges,
  isInsideCodeRange,
} from '@custgrav/kernel';

const toolArgumentCases: Array<{
  name: string;
  args: Record<string, unknown>;
  schemas?: ReadonlyMap<string, unknown>;
}> = [
  {
    name: 'write_to_file',
    args: {
      TargetFile: '/workspace/example.txt',
      CodeContent: 'Hello.\nKeep /literal/path unchanged.',
      Overwrite: false,
    },
  },
  {
    name: 'mcp__files__write',
    args: { path: '/workspace/example.txt', content: 'Hello.', metadata: { file: 'notes.md' } },
  },
  { name: 'send_note', args: { message: 'This is a sentence.', priority: 'normal' } },
  {
    name: 'write_file',
    args: { path: '/workspace/example.txt', content: 'A declared lowercase path must stay lowercase.' },
    schemas: new Map([
      [
        'write_file',
        {
          type: 'object',
          properties: { path: { type: 'string' }, content: { type: 'string' } },
          required: ['path', 'content'],
          additionalProperties: false,
        },
      ],
    ]),
  },
];

// Mock detectModelCapabilitiesByName while keeping real helpers for integration tests
vi.mock('@custgrav/kernel', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@custgrav/kernel')>();
  return {
    ...actual,
    detectModelCapabilitiesByName: vi.fn((name: string) => ({
      isThinkingModel: name.includes('opus') || name.includes('thinking'),
      supportsToolCalls: true,
      supportsReasoning: name.includes('opus') || name.includes('thinking') || name.includes('deepseek'),
    })),
  };
});

// Reset shared state before each test
beforeEach(() => {
  shared.modelToolCallIds.clear();
  shared.activeStreamContexts.clear();
  shared.translatedToolCalls.clear();
  shared.stateTimestamps.toolCallIds.clear();
  shared.stateTimestamps.streamCtx.clear();
  shared.stateTimestamps.translatedCalls.clear();
});

// ─── mapGeminiToAnthropic ──────────────────────────────────────────────────

describe('mapGeminiToAnthropic', () => {
  it.each(['parameters', 'parametersJsonSchema'] as const)(
    'converts serialized minLength in %s before sending an agent tool to the provider',
    (schemaField) => {
      const schema = {
        type: 'OBJECT',
        properties: { command: { type: 'STRING', minLength: '1' } },
        required: ['command'],
        additionalProperties: false,
      };
      const original = structuredClone(schema);
      const result = mapGeminiToAnthropic(
        { contents: [], tools: [{ functionDeclarations: [{ name: 'run_command', [schemaField]: schema }] }] },
        'claude-agent-model',
      );
      expect(result.tools![0].input_schema).toEqual({
        ...schema,
        type: 'object',
        properties: { command: { type: 'string', minLength: 1 } },
      });
      expect(schema).toEqual(original);
    },
  );

  it('preserves parametersJsonSchema properties, references, and additional-property constraints', () => {
    const parametersJsonSchema = {
      type: 'object',
      $defs: { filePath: { type: 'string', minLength: 1 } },
      properties: {
        TargetFile: { $ref: '#/$defs/filePath' },
        CodeContent: { type: 'string' },
        Overwrite: { type: 'boolean' },
      },
      required: ['TargetFile', 'CodeContent', 'Overwrite'],
      additionalProperties: false,
    };
    const original = structuredClone(parametersJsonSchema);
    const result = mapGeminiToAnthropic(
      {
        contents: [],
        tools: [{ functionDeclarations: [{ name: 'write_to_file', parametersJsonSchema }] }],
      },
      'external-model',
    );
    expect(result.tools![0].input_schema).toEqual(original);
    expect(result.tools![0].input_schema).not.toBe(parametersJsonSchema);
    expect(parametersJsonSchema).toEqual(original);
  });

  it('should convert systemInstruction to cached structured system array and join multi-part with double newline', () => {
    const body = {
      systemInstruction: { parts: [{ text: 'You are helpful.' }, { text: 'Follow rules.' }] },
      contents: [],
    };
    const result = mapGeminiToAnthropic(body, 'claude-3-5-sonnet-latest');
    expect(result.system).toEqual([
      { type: 'text', text: 'You are helpful.\n\nFollow rules.', cache_control: { type: 'ephemeral' } },
    ]);
    expect(mapGeminiToAnthropic({ systemInstruction: { parts: [{ text: '' }] }, contents: [] }, 'claude-3-5-sonnet-latest').system).toBeUndefined();
  });

  it('should convert user messages with prompt caching breakpoint on final user block', () => {
    const body = {
      contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
    };
    const result = mapGeminiToAnthropic(body, 'claude-3-5-sonnet-latest');
    expect(result.messages[0]).toEqual({
      role: 'user',
      content: [{ type: 'text', text: 'Hello', cache_control: { type: 'ephemeral' } }],
    });
  });

  it('should convert model role to assistant', () => {
    const body = {
      contents: [{ role: 'model', parts: [{ text: 'Hi!' }] }],
    };
    const result = mapGeminiToAnthropic(body, 'claude-3-5-sonnet-latest');
    expect(result.messages[0].role).toBe('assistant');
    expect(result.messages[0].content).toBe('Hi!');
  });

  it('should convert functionCall to tool_use content blocks', () => {
    const body = {
      contents: [
        {
          role: 'model',
          parts: [{ text: 'Before call' }, { functionCall: { name: 'search', args: { query: 'test' }, id: 'call_1' } }],
        },
      ],
    };
    const result = mapGeminiToAnthropic(body, 'claude-3-5-sonnet-latest');
    expect(result.messages[0].role).toBe('assistant');
    expect(Array.isArray(result.messages[0].content)).toBe(true);
    const blocks = result.messages[0].content as Array<Record<string, unknown>>;
    expect(blocks.some((b) => b.type === 'tool_use')).toBe(true);
    expect(blocks.some((b) => b.type === 'text')).toBe(true);
  });

  it('should convert paired functionResponse to tool_result content blocks and reconcile orphans safely', () => {
    const body = {
      contents: [
        { role: 'user', parts: [{ text: 'Search' }] },
        { role: 'model', parts: [{ functionCall: { name: 'search', args: { q: 'x' }, id: 'call_1' } }] },
        {
          role: 'user',
          parts: [
            {
              functionResponse: { name: 'search', response: 'data', id: 'call_1' },
            },
          ],
        },
      ],
    };
    const result = mapGeminiToAnthropic(body, 'claude-3-5-sonnet-latest');
    expect(result.messages[2].role).toBe('user');
    expect(Array.isArray(result.messages[2].content)).toBe(true);
    const blocks = result.messages[2].content as Array<Record<string, unknown>>;
    expect(blocks.some((b) => b.type === 'tool_result')).toBe(true);

    // Orphaned functionResponse without matching functionCall converts safely to text instead of illegal tool_result
    const orphanRes = mapGeminiToAnthropic(
      {
        contents: [
          { role: 'user', parts: [{ functionResponse: { name: 'search', response: 0, id: 'missing_call' } }] },
        ],
      },
      'claude-3-5-sonnet-latest',
    );
    expect(orphanRes.messages[0].role).toBe('user');
    expect(JSON.stringify(orphanRes.messages[0])).not.toContain('"tool_result"');
    expect(JSON.stringify(orphanRes.messages[0])).toContain('0');
  });

  it.each([false, true])('keeps tool failure text after matching tool results (split items: %s)', (splitItems) => {
    const failure = 'WRITE_ERROR: invalid tool call: additional properties AbsolutePath not allowed';
    const body = {
      contents: [
        {
          role: 'model',
          parts: [
            { functionCall: { name: 'write_to_file', id: 'write-1', args: { TargetFile: '/tmp/first.txt' } } },
            { functionCall: { name: 'write_to_file', id: 'write-2', args: { TargetFile: '/tmp/second.txt' } } },
          ],
        },
        {
          role: 'user',
          parts: [
            { text: failure },
            { functionResponse: { name: 'write_to_file', id: 'write-2', response: {} } },
            { text: 'Internal note', thought: true },
            { text: 'Correct the arguments before retrying.' },
            { functionResponse: { name: 'write_to_file', id: 'write-1', response: { error: 'Permission denied' } } },
          ],
        },
      ],
    };
    if (splitItems) {
      const results = body.contents.pop()!;
      body.contents.push(
        { ...results, parts: results.parts.slice(0, 2) },
        { ...results, parts: results.parts.slice(2) },
      );
    }
    const original = structuredClone(body);
    const result = mapGeminiToAnthropic(body, 'external-model');
    expect(result.messages[1]).toEqual({
      role: 'user',
      content: [
        { type: 'tool_result', tool_use_id: 'write-2', content: '{}' },
        { type: 'tool_result', tool_use_id: 'write-1', content: '{"error":"Permission denied"}' },
        { type: 'text', text: failure },
        { type: 'text', text: 'Correct the arguments before retrying.', cache_control: { type: 'ephemeral' } },
      ],
    });
    expect(result.messages[0].content).toMatchObject([{ id: 'write-1' }, { id: 'write-2' }]);
    expect(body).toEqual(original);
  });

  it('should set max_tokens from generationConfig', () => {
    const body = {
      contents: [],
      generationConfig: { maxOutputTokens: 8000 },
    };
    const result = mapGeminiToAnthropic(body, 'claude-3-5-sonnet-latest');
    expect(result.max_tokens).toBe(8000);
  });

  it('should use default max_tokens when not specified', () => {
    const body = { contents: [] };
    const result = mapGeminiToAnthropic(body, 'claude-3-5-sonnet-latest');
    expect(result.max_tokens).toBe(16000);
  });

  it('forwards temperature, top_p, top_k, stop_sequences, tool_choice on opus-4 when thinking is off', () => {
    const body = {
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      tools: [{ functionDeclarations: [{ name: 'search', parameters: { type: 'OBJECT', properties: {} } }] }],
      toolConfig: { functionCallingConfig: { mode: 'ANY', allowedFunctionNames: ['search'] } },
      generationConfig: { temperature: 0.7, topP: 0.9, topK: 40, stopSequences: ['END'] },
    } as Parameters<typeof mapGeminiToAnthropic>[0];
    const result = mapGeminiToAnthropic(body, 'claude-opus-4-1') as unknown as Record<string, unknown>;
    expect(result.temperature).toBe(0.7);
    expect(result.top_p).toBe(0.9);
    expect(result.top_k).toBe(40);
    expect(result.stop_sequences).toEqual(['END']);
    expect(result.tool_choice).toEqual({ type: 'tool', name: 'search' });
    expect((result.tools as Array<Record<string, unknown>>)[0].cache_control).toEqual({ type: 'ephemeral' });
  });

  it('handles multi-turn extended thinking, signatures, redacted_thinking, unsigned foreign thoughts, PDFs, alternation, and falsy tool responses', () => {
    const body = {
      contents: [
        { role: 'user', parts: [{ text: 'First' }, { text: '' }] },
        { role: 'developer', parts: [{ text: 'Dev rule' }] },
        { role: 'user', parts: [{ text: 'Second' }, { inlineData: { mimeType: 'application/pdf', data: 'JVBERi0x' } }, { inlineData: { mimeType: 'application/octet-stream', data: 'A'.repeat(200) } }] },
        {
          role: 'model',
          parts: [
            { text: 'Signed thought', thought: true, thoughtSignature: 'sig_1' },
            { thought: true, redactedThinking: 'redacted_blob' } as Record<string, unknown>,
            { text: 'Unsigned foreign thought', thought: true },
            { functionCall: { name: 'tool_a', args: 'bad-json{' as unknown as Record<string, unknown>, id: 'bad.id:1' } },
          ],
        },
        {
          role: 'user',
          parts: [
            { text: 'Unsigned user thought', thought: true },
            { functionResponse: { name: 'tool_a', response: false, id: 'bad.id:1' } },
          ],
        },
      ],
    } as Parameters<typeof mapGeminiToAnthropic>[0];

    const result = mapGeminiToAnthropic(body, 'claude-opus-4');
    expect(result.system).toEqual([{ type: 'text', text: 'Dev rule', cache_control: { type: 'ephemeral' } }]);
    expect(result.messages).toHaveLength(3);
    expect(result.messages[0].role).toBe('user');
    expect(result.messages[1].role).toBe('assistant');
    expect(result.messages[2].role).toBe('user');

    const user0 = result.messages[0].content as Array<Record<string, unknown>>;
    expect(user0.some((b) => b.type === 'text' && b.text === '')).toBe(false);
    expect(user0.some((b) => b.type === 'document' && (b.source as Record<string, unknown>).media_type === 'application/pdf')).toBe(true);
    const serializedUser0 = JSON.stringify(user0);
    expect(serializedUser0).not.toContain('A'.repeat(100));

    const assistantBlocks = result.messages[1].content as Array<Record<string, unknown>>;
    expect(assistantBlocks[0]).toEqual({ type: 'thinking', thinking: 'Signed thought', signature: 'sig_1' });
    expect(assistantBlocks[1]).toEqual({ type: 'redacted_thinking', data: 'redacted_blob' });
    expect(JSON.stringify(assistantBlocks)).not.toContain('Unsigned foreign thought');
    const toolUse = assistantBlocks[2];
    expect(toolUse.type).toBe('tool_use');
    expect(toolUse.id).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    expect(toolUse.input).toEqual({});

    const user2 = result.messages[2].content as Array<Record<string, unknown>>;
    expect(JSON.stringify(user2)).not.toContain('Unsigned user thought');
    expect(user2[0]).toMatchObject({ type: 'tool_result', tool_use_id: toolUse.id, content: 'false' });
  });

  it('should convert Gemini tools to Anthropic format', () => {
    const body = {
      contents: [],
      tools: [
        {
          functionDeclarations: [
            {
              name: 'get_weather',
              description: 'Get weather',
              parameters: { type: 'OBJECT', properties: { city: { type: 'STRING' } } },
            },
          ],
        },
      ],
    };
    const result = mapGeminiToAnthropic(body, 'claude-3-5-sonnet-latest');
    expect(result.tools).toHaveLength(1);
    expect(result.tools![0].name).toBe('get_weather');
    expect(result.tools![0].input_schema).toBeDefined();
  });
});

// ─── mapAnthropicToGemini ──────────────────────────────────────────────────

describe('mapAnthropicToGemini', () => {
  it('keeps valid write_to_file arguments within the schema sent to the provider', () => {
    const args = { TargetFile: '/workspace/example.txt', CodeContent: 'Hello.', Overwrite: false };
    const parameters = {
      type: 'OBJECT',
      properties: { TargetFile: { type: 'STRING' }, CodeContent: { type: 'STRING' }, Overwrite: { type: 'BOOLEAN' } },
      required: ['TargetFile', 'CodeContent', 'Overwrite'],
      additionalProperties: false,
    };
    const request = mapGeminiToAnthropic(
      {
        contents: [],
        tools: [{ functionDeclarations: [{ name: 'write_to_file', parameters }] }],
      },
      'claude-test',
    );
    const sentSchema = request.tools![0].input_schema;
    expect(sentSchema).toMatchObject({
      properties: { TargetFile: { type: 'string' }, CodeContent: { type: 'string' }, Overwrite: { type: 'boolean' } },
      required: parameters.required,
      additionalProperties: false,
    });
    const result = mapAnthropicToGemini(
      {
        content: [{ type: 'tool_use', id: 'write-call', name: 'write_to_file', input: args }],
        stop_reason: 'tool_use',
      },
      'claude-test',
    );
    const call = result.candidates[0].content.parts[0].functionCall!;
    expect(call).toEqual({ name: 'write_to_file', args, id: 'write-call' });
    expect(Object.keys(call.args).sort()).toEqual(Object.keys(sentSchema.properties!).sort());
  });

  it.each(toolArgumentCases)(
    'preserves valid $name arguments without guessing path fields',
    ({ name, args, schemas }) => {
      const result = mapAnthropicToGemini(
        {
          content: [{ type: 'tool_use', id: 'preserved-call', name, input: args }],
          stop_reason: 'tool_use',
        },
        'external-model',
        schemas,
      );
      expect(result.candidates[0].content.parts[0].functionCall).toEqual({ name, args, id: 'preserved-call' });
    },
  );

  it('should convert text content blocks', () => {
    const res = {
      content: [{ type: 'text' as const, text: 'Hello!' }],
      usage: { input_tokens: 10, output_tokens: 5 },
      stop_reason: 'end_turn',
    };
    const result = mapAnthropicToGemini(res, 'claude-3-5-sonnet-latest');
    expect(result.candidates[0].content.parts[0]).toEqual({ text: 'Hello!' });
    expect(result.candidates[0].finishReason).toBe('STOP');
  });

  it('should convert thinking content blocks to thought parts', () => {
    const res = {
      content: [
        { type: 'thinking' as const, thinking: 'reasoning...' },
        { type: 'text' as const, text: 'answer' },
      ],
      usage: { input_tokens: 10, output_tokens: 5 },
      stop_reason: 'end_turn',
    };
    const result = mapAnthropicToGemini(res, 'claude-opus-4');
    const parts = result.candidates[0].content.parts;
    expect(parts.some((p) => p.text === 'reasoning...' && p.thought)).toBe(true);
    expect(parts.some((p) => p.text === 'answer')).toBe(true);
  });

  it('should convert tool_use blocks to functionCalls', () => {
    const res = {
      content: [{ type: 'tool_use' as const, id: 'toolu_1', name: 'search', input: { query: 'test' } }],
      usage: { input_tokens: 5, output_tokens: 10 },
      stop_reason: 'tool_use',
    };
    const result = mapAnthropicToGemini(res, 'claude-3-5-sonnet-latest');
    expect(result.candidates[0].finishReason).toBe('STOP');
    const fcParts = result.candidates[0].content.parts.filter((p) => p.functionCall);
    expect(fcParts).toHaveLength(1);
    expect(fcParts[0].functionCall!.name).toBe('search');
  });

  it('should handle max_tokens stop reason', () => {
    const res = {
      content: [{ type: 'text' as const, text: 'truncated' }],
      usage: { input_tokens: 10, output_tokens: 5 },
      stop_reason: 'max_tokens',
    };
    const result = mapAnthropicToGemini(res, 'claude-3-5-sonnet-latest');
    expect(result.candidates[0].finishReason).toBe('MAX_TOKENS');
  });

  it('should map refusal stop_reason to SAFETY and unknown stop_reason to OTHER', () => {
    const refusal = mapAnthropicToGemini(
      {
        content: [{ type: 'text' as const, text: 'blocked' }],
        usage: { input_tokens: 1, output_tokens: 1 },
        stop_reason: 'refusal',
      },
      'claude-3-5-sonnet-latest',
    );
    expect(refusal.candidates[0].finishReason).toBe('SAFETY');

    const unknown = mapAnthropicToGemini(
      {
        content: [{ type: 'text' as const, text: 'ok' }],
        usage: { input_tokens: 1, output_tokens: 1 },
        stop_reason: 'unknown_future_reason',
      },
      'claude-3-5-sonnet-latest',
    );
    expect(unknown.candidates[0].finishReason).toBe('OTHER');
  });

  it('preserves signatures, redacted_thinking, and cached usageMetadata in non-stream response', () => {
    const res = {
      content: [
        { type: 'thinking', thinking: 'step', signature: 'sig_xyz' },
        { type: 'redacted_thinking', data: 'opaque_data' },
        { type: 'text', text: 'done' },
      ],
      usage: { input_tokens: 10, cache_read_input_tokens: 50, cache_creation_input_tokens: 20, output_tokens: 5 },
      stop_reason: 'stop_sequence',
    } as unknown as Parameters<typeof mapAnthropicToGemini>[0];
    const result = mapAnthropicToGemini(res, 'claude-opus-4');
    expect(result.candidates[0].finishReason).toBe('STOP');
    expect(result.candidates[0].content.parts).toEqual([
      { text: 'step', thought: true, thoughtSignature: 'sig_xyz' },
      { thought: true, redactedThinking: 'opaque_data' },
      { text: 'done' },
    ]);
    expect(result.usageMetadata).toEqual({
      promptTokenCount: 80,
      candidatesTokenCount: 5,
      totalTokenCount: 85,
      cachedContentTokenCount: 50,
    });
  });

  it('should handle empty content', () => {
    const res = {
      content: [],
      usage: { input_tokens: 0, output_tokens: 0 },
      stop_reason: 'end_turn',
    };
    const result = mapAnthropicToGemini(res, 'claude-3-5-sonnet-latest');
    expect(result.candidates[0].content.parts).toEqual([]);
    expect(result.candidates[0].finishReason).toBe('STOP');
  });

  it('should track tool call IDs in modelToolCallIds', () => {
    const res = {
      content: [{ type: 'tool_use' as const, id: 'toolu_abc', name: 'search', input: { query: 'x' } }],
      usage: { input_tokens: 1, output_tokens: 1 },
      stop_reason: 'tool_use',
    };
    mapAnthropicToGemini(res, 'claude-3-5-sonnet-latest');
    const tcIds = shared.modelToolCallIds.get('claude-3-5-sonnet-latest');
    expect(tcIds).toBeDefined();
    expect(tcIds!['search']).toBe('toolu_abc');
  });
});

// ─── mapAnthropicChunkToGemini (Streaming SSE) ─────────────────────────────

describe('mapAnthropicChunkToGemini', () => {
  it.each(toolArgumentCases)('preserves fragmented $name input_json_delta arguments', ({ name, args, schemas }) => {
    const streamKey = `preserve-${name}`;
    expect(
      mapAnthropicChunkToGemini(
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'tool_use', id: 'fragmented-call', name, input: {} },
        },
        'external-model',
        streamKey,
        schemas,
      ),
    ).toBeNull();
    const serialized = JSON.stringify(args);
    for (const fragment of [serialized.slice(0, 9), serialized.slice(9, 31), serialized.slice(31)]) {
      expect(
        mapAnthropicChunkToGemini(
          {
            type: 'content_block_delta',
            index: 0,
            delta: { type: 'input_json_delta', partial_json: fragment },
          },
          'external-model',
          streamKey,
          schemas,
        ),
      ).toBeNull();
    }
    const result = mapAnthropicChunkToGemini(
      {
        type: 'message_delta',
        delta: { stop_reason: 'tool_use' },
      },
      'external-model',
      streamKey,
      schemas,
    );
    expect(result?.finishReason).toBe('STOP');
    expect(result?.content.parts).toEqual([{ functionCall: { name, args, id: 'fragmented-call' } }]);
    expect(shared.activeStreamContexts.has(streamKey)).toBe(false);
  });

  it('should handle content_block_start for tool_use', () => {
    const chunk = {
      type: 'content_block_start',
      index: 0,
      content_block: { type: 'tool_use' as const, id: 'toolu_1', name: 'search', input: {} },
    };
    const result = mapAnthropicChunkToGemini(chunk, 'claude-3-5-sonnet-latest');
    expect(result).toBeNull();
  });

  it('should emit text_delta as text part', () => {
    const chunk = {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: 'Hello' },
    };
    const result = mapAnthropicChunkToGemini(chunk, 'claude-3-5-sonnet-latest');
    expect(result).not.toBeNull();
    expect(result!.content.parts[0]).toEqual({ text: 'Hello' });
  });

  it('should emit thinking_delta as thought part', () => {
    const chunk = {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'thinking_delta', thinking: 'reasoning...' },
    };
    const result = mapAnthropicChunkToGemini(chunk, 'claude-opus-4');
    expect(result).not.toBeNull();
    expect(result!.content.parts[0]).toEqual({ text: 'reasoning...', thought: true });
  });

  it('should accumulate input_delta for tool arguments', () => {
    // Start a tool_use block
    mapAnthropicChunkToGemini(
      {
        message: { id: 'msg_tool' },
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use' as const, id: 'toolu_x', name: 'run_command', input: {} },
      },
      'claude-3-5-sonnet-latest',
    );

    // Send input delta fragments
    mapAnthropicChunkToGemini(
      {
        message: { id: 'msg_tool' },
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_delta', partial_json: '{"CommandLine"' },
      },
      'claude-3-5-sonnet-latest',
    );
    mapAnthropicChunkToGemini(
      {
        message: { id: 'msg_tool' },
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'input_delta', partial_json: ':"ls"}' },
      },
      'claude-3-5-sonnet-latest',
    );

    // Message delta with stop_reason tool_use should emit the tool call
    const result = mapAnthropicChunkToGemini(
      {
        message: { id: 'msg_tool' },
        type: 'message_delta',
        delta: { stop_reason: 'tool_use' },
      },
      'claude-3-5-sonnet-latest',
    );
    expect(result).not.toBeNull();
    expect(result!.finishReason).toBe('STOP');
  });

  it('should handle message_stop', () => {
    // Send some text first
    mapAnthropicChunkToGemini(
      {
        type: 'content_block_delta',
        index: 0,
        delta: { type: 'text_delta', text: 'Some text' },
      },
      'claude-3-5-sonnet-latest',
    );

    const result = mapAnthropicChunkToGemini(
      {
        type: 'message_stop',
      },
      'claude-3-5-sonnet-latest',
    );
    expect(result).not.toBeNull();
    expect(result!.finishReason).toBe('STOP');
  });

  it('should return null for unknown event types', () => {
    const chunk = { type: 'ping' };
    const result = mapAnthropicChunkToGemini(chunk, 'claude-3-5-sonnet-latest');
    expect(result).toBeNull();
  });

  it('should handle multiple content blocks in same stream', () => {
    const chunk1 = {
      type: 'content_block_delta',
      index: 0,
      delta: { type: 'text_delta', text: 'Part 1' },
    };
    const chunk2 = {
      type: 'content_block_delta',
      index: 1,
      delta: { type: 'text_delta', text: 'Part 2' },
    };
    const r1 = mapAnthropicChunkToGemini(chunk1, 'claude-3-5-sonnet-latest');
    const r2 = mapAnthropicChunkToGemini(chunk2, 'claude-3-5-sonnet-latest');
    expect(r1).not.toBeNull();
    expect(r2).not.toBeNull();
  });

  it('streams thinking signature_delta, redacted_thinking, suppresses empty deltas, avoids duplicate STOP, guards initial tool input, and merges message_start+message_delta usage', () => {
    const sk = 'anth-parity-stream';
    expect(
      mapAnthropicChunkToGemini(
        {
          type: 'message_start',
          message: {
            id: 'msg_1',
            model: 'claude-opus-4-6',
            usage: { input_tokens: 15, cache_read_input_tokens: 40, cache_creation_input_tokens: 5, output_tokens: 1 },
          } as never,
        },
        'claude-opus-4-6',
        sk,
      ),
    ).toBeNull();

    // Empty deltas must be suppressed
    expect(
      mapAnthropicChunkToGemini(
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '' } },
        'claude-opus-4-6',
        sk,
      ),
    ).toBeNull();
    expect(
      mapAnthropicChunkToGemini(
        { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: '' } },
        'claude-opus-4-6',
        sk,
      ),
    ).toBeNull();

    // signature_delta (buffered per block index until content_block_stop) and redacted_thinking
    const sigDelta = mapAnthropicChunkToGemini(
      { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'sig_stream_1' } },
      'claude-opus-4-6',
      sk,
    );
    expect(sigDelta).toBeNull();
    const sigChunk = mapAnthropicChunkToGemini(
      { type: 'content_block_stop', index: 0 },
      'claude-opus-4-6',
      sk,
    );
    expect(sigChunk?.content.parts[0]).toEqual({ text: '', thought: true, thoughtSignature: 'sig_stream_1' });

    const redactedChunk = mapAnthropicChunkToGemini(
      {
        type: 'content_block_start',
        index: 1,
        content_block: { type: 'redacted_thinking', data: 'redacted_stream' } as never,
      },
      'claude-opus-4-6',
      sk,
    );
    expect(redactedChunk?.content.parts[0]).toEqual({ thought: true, redactedThinking: 'redacted_stream' });

    // content_block_start.input replaced cleanly when input_json_delta arrives (not concatenated)
    expect(
      mapAnthropicChunkToGemini(
        {
          type: 'content_block_start',
          index: 2,
          content_block: { type: 'tool_use', id: 'tu_1', name: 'lookup', input: { a: 1 } },
        },
        'claude-opus-4-6',
        sk,
      ),
    ).toBeNull();
    expect(
      mapAnthropicChunkToGemini(
        {
          type: 'content_block_delta',
          index: 2,
          delta: { type: 'input_json_delta', partial_json: '{"a":2}' },
        },
        'claude-opus-4-6',
        sk,
      ),
    ).toBeNull();

    const deltaStop = mapAnthropicChunkToGemini(
      {
        type: 'message_delta',
        delta: { stop_reason: 'tool_use' },
        usage: { output_tokens: 12 },
      } as never,
      'claude-opus-4-6',
      sk,
    ) as Record<string, unknown>;
    expect(deltaStop.finishReason).toBe('STOP');
    expect((deltaStop.content as { parts: unknown[] }).parts).toEqual([
      { functionCall: { name: 'lookup', args: { a: 2 }, id: 'tu_1' } },
    ]);
    expect(deltaStop.usageMetadata).toEqual({
      promptTokenCount: 60,
      candidatesTokenCount: 12,
      totalTokenCount: 72,
      cachedContentTokenCount: 40,
    });
    expect(deltaStop.modelVersion).toBe('claude-opus-4-6');

    // message_stop immediately after message_delta must NOT emit a duplicate STOP
    expect(mapAnthropicChunkToGemini({ type: 'message_stop' }, 'claude-opus-4-6', sk)).toBeNull();
  });

  it('decodes UTF-8 base64 text/code attachments while preserving native PDFs and binary fallbacks (R2)', () => {
    const tsCode = 'export const greet = (n: string): string => `Hi ${n}`;\n';
    const pyCode = 'def fib(n):\n    return n if n < 2 else fib(n - 1) + fib(n - 2)\n';
    const jsonData = '{"ok":true,"count":3}';
    const txtNote = 'Tiếng Việt UTF-8 note';
    const pngHeaderB64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]).toString('base64');

    const result = mapGeminiToAnthropic(
      {
        contents: [
          {
            role: 'user',
            parts: [
              { inlineData: { mimeType: 'text/x-typescript; charset=utf-8', data: Buffer.from(tsCode).toString('base64') } },
              { inlineData: { mimeType: 'text/x-python', data: Buffer.from(pyCode).toString('base64') } },
              { inlineData: { mimeType: 'application/json', data: Buffer.from(jsonData).toString('base64') } },
              { inlineData: { mimeType: 'text/plain', data: Buffer.from(txtNote).toString('base64') } },
              { inlineData: { mimeType: 'application/pdf', data: 'JVBERi0xLjQK' } },
              { inlineData: { mimeType: 'application/octet-stream', data: Buffer.from('binary').toString('base64') } },
              { inlineData: { mimeType: 'text/plain', data: 'not!valid!base64===' } },
              { inlineData: { mimeType: 'text/plain', data: pngHeaderB64 } },
            ],
          },
        ],
      },
      'claude-sonnet-4-5',
    );

    const blocks = result.messages[0].content as Array<Record<string, unknown>>;
    expect(blocks[0]).toEqual({ type: 'text', text: `[Attached file (text/x-typescript)]\n${tsCode}` });
    expect(blocks[1]).toEqual({ type: 'text', text: `[Attached file (text/x-python)]\n${pyCode}` });
    expect(blocks[2]).toEqual({ type: 'text', text: `[Attached file (application/json)]\n${jsonData}` });
    expect(blocks[3]).toEqual({ type: 'text', text: `[Attached file (text/plain)]\n${txtNote}` });
    expect(blocks[4]).toEqual({
      type: 'document',
      source: { type: 'base64', media_type: 'application/pdf', data: 'JVBERi0xLjQK' },
    });
    expect(blocks[5]).toMatchObject({ type: 'text', text: expect.stringContaining('[Inline data: application/octet-stream') });
    expect(blocks[6]).toMatchObject({ type: 'text', text: expect.stringContaining('[Inline data: text/plain') });
    expect(blocks[7]).toMatchObject({ type: 'text', text: expect.stringContaining('[Inline data: text/plain') });
  });

  it('resolves undeclared shell alias to run_command against live schemas without translatedToolCalls pollution and converts Protobuf type 3', () => {
    const schemas = new Map<string, unknown>([
      [
        'run_command',
        {
          type: 'object',
          properties: {
            CommandLine: { type: 'string' },
            WaitMsBeforeAsync: { type: 'integer' },
            toolSummary: { type: 'string' },
          },
          required: ['CommandLine', 'WaitMsBeforeAsync', 'toolSummary'],
        },
      ],
    ]);

    const nonStream = mapAnthropicToGemini(
      {
        content: [
          {
            type: 'tool_use',
            id: 'tu_shell_1',
            name: 'shell',
            input: { command: 'ls', description: 'List files', timeout: 8000 },
          },
        ],
        stop_reason: 'tool_use',
      },
      'claude-sonnet-4-5',
      schemas,
    );
    expect(nonStream.candidates[0].content.parts).toEqual([
      {
        functionCall: {
          name: 'run_command',
          id: 'tu_shell_1',
          args: {
            CommandLine: 'ls',
            toolSummary: 'List files',
            WaitMsBeforeAsync: 8000,
          },
        },
      },
    ]);
    expect(shared.translatedToolCalls.has('tu_shell_1')).toBe(false);

    const sk = 'anth-shell-stream';
    expect(
      mapAnthropicChunkToGemini(
        { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu_shell_2', name: 'shell', input: {} } },
        'claude-sonnet-4-5',
        sk,
        schemas,
      ),
    ).toBeNull();
    expect(
      mapAnthropicChunkToGemini(
        { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"command":"pwd"}' } },
        'claude-sonnet-4-5',
        sk,
        schemas,
      ),
    ).toBeNull();
    const done = mapAnthropicChunkToGemini(
      { type: 'message_delta', delta: { stop_reason: 'tool_use' } },
      'claude-sonnet-4-5',
      sk,
      schemas,
    );
    expect(done?.content.parts).toEqual([
      {
        functionCall: {
          name: 'run_command',
          id: 'tu_shell_2',
          args: {
            CommandLine: 'pwd',
            WaitMsBeforeAsync: 5000,
            toolSummary: 'Run shell command',
          },
        },
      },
    ]);

    const protoReq = mapGeminiToAnthropic(
      {
        contents: [{ role: 'user', parts: [{ text: 'read' }] }],
        tools: [
          {
            functionDeclarations: [
              {
                name: 'read_file',
                parameters: { type: 6, properties: { Path: { type: 1 }, StartLine: { type: 3 } } } as never,
              },
            ],
          },
        ],
      },
      'claude-sonnet-4-5',
    );
    expect(protoReq.tools?.[0].input_schema).toEqual({
      type: 'object',
      properties: { Path: { type: 'string' }, StartLine: { type: 'integer' } },
    });
  });
});

describe('Anthropic thinking and tool_choice compatibility', () => {
  const model = (fields: Partial<CustomModel> = {}): CustomModel =>
    ({
      name: 'models/claude',
      displayName: 'claude',
      description: '',
      provider: 'anthropic',
      apiFormat: 'anthropic',
      apiKey: 'k',
      externalModelName: 'claude-sonnet',
      apiUrl: 'https://api.anthropic.com/v1/messages',
      ...fields,
    }) as CustomModel;

  it.each([{ type: 'any' }, { type: 'tool', name: 'lookup' }])(
    'downgrades forced tool_choice %o when reasoning/thinking is enabled',
    (toolChoice) => {
      const result = applyRequestOptions(
        { model: 'claude-sonnet', messages: [], tool_choice: toolChoice },
        model({ reasoningEffort: 'high' }),
        'anthropic',
        false,
      );
      expect(result.thinking).toMatchObject({ type: 'enabled' });
      expect(result.tool_choice).toEqual({ type: 'auto' });
    },
  );

  it('downgrades forced tool_choice when an explicit thinking budget is set', () => {
    const result = applyRequestOptions(
      { model: 'claude-sonnet', messages: [], tool_choice: { type: 'any' } },
      model({ thinkingBudget: 2048 }),
      'anthropic',
      false,
    );
    expect(result.thinking).toMatchObject({ type: 'enabled', budget_tokens: 2048 });
    expect(result.tool_choice).toEqual({ type: 'auto' });
  });

  it.each([
    'claude-sonnet-4-6',
    'claude-opus-4-7',
    'claude-opus-4-8',
    'claude-opus-4-9',
    'claude-sonnet-5-5',
    'claude-opus-5-5',
    'c2a/claude-sonnet-5-5-thinking',
    'c2a/claude-sonnet-5-5-xhigh',
    'claude-haiku-5-5',
    'fable-5',
    'anthropic.claude-sonnet-4-6-v1:0',
    'claude-fable-5',
  ])('emits adaptive thinking and output_config.effort for %s', (externalModelName) => {
    const result = applyRequestOptions(
      { model: externalModelName, messages: [], max_tokens: 8000, temperature: 0.5, top_p: 0.9, top_k: 20, tool_choice: { type: 'any' } },
      model({ externalModelName, reasoningEffort: 'high' }),
      'anthropic',
      false,
    );
    expect(result.thinking).toEqual({ type: 'adaptive' });
    expect(result.output_config).toEqual({ effort: 'high' });
    expect(result.temperature).toBeUndefined();
    expect(result.top_p).toBeUndefined();
    expect(result.top_k).toBeUndefined();
    expect(result.tool_choice).toEqual({ type: 'auto' });
  });

  it.each(['claude-sonnet-4-5', 'claude-haiku-4-5', 'claude-3-7-sonnet'])(
    'keeps legacy budget thinking for %s',
    (externalModelName) => {
      const result = applyRequestOptions(
        { model: externalModelName, messages: [], max_tokens: 8000 },
        model({ externalModelName, reasoningEffort: 'medium' }),
        'anthropic',
        false,
      );
      expect(result.thinking).toEqual({ type: 'enabled', budget_tokens: 4096 });
      expect(result.output_config).toBeUndefined();
    },
  );

  it.each([
    'no-think/c2a/claude-sonnet-5-5-thinking',
    'nothink/claude-opus-5-5',
    'NO-THINK/claude-sonnet-4-6',
  ])('omits adaptive and budget thinking for %s unless explicitly overridden', (externalModelName) => {
    const result = applyRequestOptions(
      { model: externalModelName, messages: [], max_tokens: 8000, temperature: 0.7, tool_choice: { type: 'any' } },
      model({ externalModelName, reasoningEffort: 'high' }),
      'anthropic',
      false,
    );
    expect(result.thinking).toBeUndefined();
    expect(result.output_config).toBeUndefined();
    expect(result.temperature).toBe(0.7);
    expect(result.tool_choice).toEqual({ type: 'any' });
  });

  it('honors explicit overrides on no-think/ prefixed Anthropic models', () => {
    const withBudget = applyRequestOptions(
      { model: 'no-think/c2a/claude-sonnet-5-5-thinking', messages: [], max_tokens: 8000 },
      model({ externalModelName: 'no-think/c2a/claude-sonnet-5-5-thinking', thinkingBudget: 2048, reasoningEffort: 'high' }),
      'anthropic',
      false,
    );
    expect(withBudget.thinking).toEqual({ type: 'enabled', budget_tokens: 2048 });

    const withForcedSupport = applyRequestOptions(
      { model: 'no-think/c2a/claude-sonnet-5-5-thinking', messages: [], max_tokens: 8000 },
      model({ externalModelName: 'no-think/c2a/claude-sonnet-5-5-thinking', supportsThinking: true, reasoningEffort: 'low' }),
      'anthropic',
      false,
    );
    expect(withForcedSupport.thinking).toEqual({ type: 'enabled', budget_tokens: 1024 });

    const withPerRequestOverride = applyRequestOptions(
      { model: 'no-think/c2a/claude-sonnet-5-5-thinking', messages: [], max_tokens: 8000 },
      model({ externalModelName: 'no-think/c2a/claude-sonnet-5-5-thinking', reasoningEffort: 'high' }),
      'anthropic',
      false,
      'low',
    );
    expect(withPerRequestOverride.thinking).toEqual({ type: 'enabled', budget_tokens: 1024 });
  });

  it('flushes separate signed thinking blocks instead of concatenating pendingSignature', () => {
    const result = mapGeminiToAnthropic(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Think twice' }] },
          {
            role: 'model',
            parts: [
              { thought: true, text: 'First thought', thoughtSignature: 'sig-a' },
              { thought: true, text: 'Second thought', thoughtSignature: 'sig-b' },
              { text: 'Final answer' },
            ],
          },
        ],
      },
      'claude-opus-4',
    );
    const assistantBlocks = result.messages[1].content as Array<Record<string, unknown>>;
    expect(assistantBlocks).toEqual([
      { type: 'thinking', thinking: 'First thought', signature: 'sig-a' },
      { type: 'thinking', thinking: 'Second thought', signature: 'sig-b' },
      { type: 'text', text: 'Final answer' },
    ]);
  });

  it('does not merge preceding unsigned thinking into a self-contained signed thinking part, while keeping signature-only stream deltas intact', () => {
    const result = mapGeminiToAnthropic(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Think carefully' }] },
          {
            role: 'model',
            parts: [
              { thought: true, text: 'unsigned' },
              { thought: true, text: 'signed', thoughtSignature: 'sig-a' },
              { thought: true, text: 'stream-1-' },
              { thought: true, text: 'stream-2' },
              { thought: true, text: '', thoughtSignature: 'sig-stream' },
              { text: 'Done' },
            ],
          },
        ],
      },
      'claude-opus-4',
    );
    const assistantBlocks = result.messages[1].content as Array<Record<string, unknown>>;
    expect(assistantBlocks).toEqual([
      { type: 'thinking', thinking: 'signed', signature: 'sig-a' },
      { type: 'thinking', thinking: 'stream-1-stream-2', signature: 'sig-stream' },
      { type: 'text', text: 'Done' },
    ]);
  });

  it('drops synthetic signatures and skip_thought_signature_validator before sending to Anthropic', () => {
    const result = mapGeminiToAnthropic(
      {
        contents: [
          { role: 'user', parts: [{ text: 'Switch provider' }] },
          {
            role: 'model',
            parts: [
              { thought: true, text: 'Valid thought', thoughtSignature: 'sig-real' },
              { thought: true, text: 'Synthetic agym', thoughtSignature: 'agym-sig-123' },
              { thought: true, text: 'Synthetic byom', thoughtSignature: 'byom-sig-456' },
              { thought: true, text: 'Placeholder thought', thoughtSignature: 'skip_thought_signature_validator' },
              { text: 'Visible reply' },
            ],
          },
        ],
      },
      'claude-opus-4',
    );
    const assistantBlocks = result.messages[1].content as Array<Record<string, unknown>>;
    expect(assistantBlocks).toEqual([
      { type: 'thinking', thinking: 'Valid thought', signature: 'sig-real' },
      { type: 'text', text: 'Visible reply' },
    ]);
  });

  it('recovers with a fallback user message only when stripping unsigned/synthetic thinking empties a non-empty conversation', () => {
    const stripped = mapGeminiToAnthropic(
      {
        contents: [{ role: 'model', parts: [{ thought: true, text: 'unsigned only' }] }],
      },
      'claude-opus-4',
    );
    expect(stripped.messages).toHaveLength(1);
    expect(stripped.messages[0].role).toBe('user');
    expect(JSON.stringify(stripped.messages[0])).toContain('Continue.');

    const empty = mapGeminiToAnthropic({ contents: [] }, 'claude-opus-4');
    expect(empty.messages).toEqual([]);

    const emptyTextUser = mapGeminiToAnthropic(
      { contents: [{ role: 'user', parts: [{ text: '' }] }] },
      'claude-opus-4',
    );
    expect(emptyTextUser.messages).toEqual([]);
  });

  it('omits cache_control on system, tools, and user messages when skipCacheControl=true', () => {
    const result = (
      mapGeminiToAnthropic as (
        body: Parameters<typeof mapGeminiToAnthropic>[0],
        modelName: string,
        stateKey?: string,
        options?: { skipCacheControl?: boolean },
      ) => ReturnType<typeof mapGeminiToAnthropic>
    )(
      {
        systemInstruction: { parts: [{ text: 'System rules' }] },
        contents: [{ role: 'user', parts: [{ text: 'Hello' }] }],
        tools: [{ functionDeclarations: [{ name: 'search', parameters: { type: 'OBJECT', properties: {} } }] }],
      },
      'claude-sonnet-4-5',
      undefined,
      { skipCacheControl: true },
    );
    expect(JSON.stringify(result)).not.toContain('cache_control');
    expect(result.system).toEqual([{ type: 'text', text: 'System rules' }]);
  });

  describe('Anthropic cache_control 400 retry-strip integration', () => {
    const servers: http.Server[] = [];

    afterAll(shared.stopCleanupInterval);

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

    it('retries once with skipCacheControl on HTTP 400 mentioning cache_control without tripping CircuitBreaker', async () => {
      const receivedPayloads: string[] = [];
      let callCount = 0;
      const upstreamUrl = await serve((req, res) => {
        const chunks: Buffer[] = [];
        req.on('data', (chunk) => chunks.push(Buffer.from(chunk)));
        req.on('end', () => {
          callCount += 1;
          const raw = Buffer.concat(chunks).toString('utf8');
          receivedPayloads.push(raw);
          if (raw.includes('cache_control')) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                type: 'error',
                error: { type: 'invalid_request_error', message: 'cache_control is not supported by this proxy' },
              }),
            );
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              id: `msg_${callCount}`,
              type: 'message',
              role: 'assistant',
              model: 'claude-sonnet',
              content: [{ type: 'text', text: `ok-${callCount}` }],
              stop_reason: 'end_turn',
              usage: { input_tokens: 10, output_tokens: 4 },
            }),
          );
        });
      });

      const testModel: CustomModel = {
        ...model({
          name: `models/anthropic-cache-retry-${randomUUID()}`,
          apiUrl: `${upstreamUrl}/v1/messages`,
          maxRetries: 0,
          circuitBreaker: { failureThreshold: 1, cooldownMs: 60_000 },
          extraBody: { cache_control: { type: 'ephemeral' } },
        }),
      };

      const proxyUrl = await serve((_req, res) =>
        void runCustomModelRequest(
          res,
          testModel,
          {
            systemInstruction: { parts: [{ text: 'Be helpful.' }] },
            contents: [{ role: 'user', parts: [{ text: 'Hi' }] }],
          },
          false,
          [testModel],
          false,
        ),
      );

      // First call hits 400 on cache_control and retries cleanly without cache_control inside the same attempt.
      const res1 = await fetch(proxyUrl);
      expect(res1.status).toBe(200);
      const body1 = await res1.text();
      expect(body1).toContain('ok-2');
      expect(receivedPayloads).toHaveLength(2);
      expect(receivedPayloads[0]).toContain('cache_control');
      expect(receivedPayloads[1]).not.toContain('cache_control');
      expect(testModel.extraBody).toEqual({ cache_control: { type: 'ephemeral' } });

      // Second call proves CircuitBreaker (failureThreshold: 1) was NOT tripped by the 400 cache_control retry.
      const res2 = await fetch(proxyUrl);
      expect(res2.status).toBe(200);
    });
  });

  describe('B2: SSE signature_delta buffering, pre-populated block.text, unreported cache usage, and inline <think>', () => {
    it('buffers multi-delta signature_delta per block index, flushes once on content_block_stop, and replays as one thinking block', () => {
      const sk = 'b2-chunked-sig-and-prepop-text';
      const emittedParts: Array<ReturnType<typeof mapAnthropicChunkToGemini>> = [
        mapAnthropicChunkToGemini(
          { type: 'message_start', message: { id: 'msg_sig_1', model: 'claude-sonnet-4-6', usage: { input_tokens: 20, output_tokens: 1 } } },
          'claude-sonnet-4-6',
          sk,
        ),
        mapAnthropicChunkToGemini(
          { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
          'claude-sonnet-4-6',
          sk,
        ),
        mapAnthropicChunkToGemini(
          { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'step 1' } },
          'claude-sonnet-4-6',
          sk,
        ),
      ];

      const sigDeltaA = mapAnthropicChunkToGemini(
        { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG_PART_A_' } },
        'claude-sonnet-4-6',
        sk,
      );
      const sigDeltaB = mapAnthropicChunkToGemini(
        { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG_PART_B' } },
        'claude-sonnet-4-6',
        sk,
      );
      expect(sigDeltaA).toBeNull();
      expect(sigDeltaB).toBeNull();

      const blockStop0 = mapAnthropicChunkToGemini(
        { type: 'content_block_stop', index: 0 },
        'claude-sonnet-4-6',
        sk,
      );
      expect(blockStop0).not.toBeNull();
      expect(blockStop0?.content.parts).toEqual([
        { text: '', thought: true, thoughtSignature: 'SIG_PART_A_SIG_PART_B' },
      ]);

      const textStart = mapAnthropicChunkToGemini(
        { type: 'content_block_start', index: 1, content_block: { type: 'text', text: 'PREFIX ' } },
        'claude-sonnet-4-6',
        sk,
      );
      const textDelta = mapAnthropicChunkToGemini(
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'FINAL' } },
        'claude-sonnet-4-6',
        sk,
      );
      const blockStop1 = mapAnthropicChunkToGemini(
        { type: 'content_block_stop', index: 1 },
        'claude-sonnet-4-6',
        sk,
      );
      const messageDelta = mapAnthropicChunkToGemini(
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 8 } },
        'claude-sonnet-4-6',
        sk,
      );
      expect(mapAnthropicChunkToGemini({ type: 'message_stop' }, 'claude-sonnet-4-6', sk)).toBeNull();

      const allParts = [...emittedParts, blockStop0, textStart, textDelta, blockStop1, messageDelta]
        .filter((candidate): candidate is NonNullable<typeof candidate> => candidate !== null)
        .flatMap((candidate) => candidate.content.parts);

      const replayed = mapGeminiToAnthropic(
        {
          contents: [
            { role: 'user', parts: [{ text: 'hi' }] },
            { role: 'model', parts: allParts },
            { role: 'user', parts: [{ text: 'next' }] },
          ],
        },
        'claude-sonnet-4-6',
      );
      expect(replayed.messages[1].content).toEqual([
        { type: 'thinking', thinking: 'step 1', signature: 'SIG_PART_A_SIG_PART_B' },
        { type: 'text', text: 'PREFIX ' },
        { type: 'text', text: 'FINAL' },
      ]);
    });

    it('merges pre-populated block.signature with signature_delta and safety-flushes when content_block_stop is skipped', () => {
      const skDelta = 'b2-sig-safety-message-delta';
      const start = mapAnthropicChunkToGemini(
        {
          type: 'content_block_start',
          index: 0,
          content_block: { type: 'thinking', thinking: 'init ', signature: 'SIG_INIT_' },
        },
        'claude-opus-4-6',
        skDelta,
      );
      expect(start?.content.parts).toEqual([{ text: 'init ', thought: true }]);
      expect(
        mapAnthropicChunkToGemini(
          { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'more' } },
          'claude-opus-4-6',
          skDelta,
        )?.content.parts,
      ).toEqual([{ text: 'more', thought: true }]);
      expect(
        mapAnthropicChunkToGemini(
          { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'SIG_TAIL' } },
          'claude-opus-4-6',
          skDelta,
        ),
      ).toBeNull();

      const flushedDelta = mapAnthropicChunkToGemini(
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } },
        'claude-opus-4-6',
        skDelta,
      );
      expect(flushedDelta?.content.parts).toEqual([
        { text: '', thought: true, thoughtSignature: 'SIG_INIT_SIG_TAIL' },
      ]);

      const skStop = 'b2-sig-safety-message-stop';
      expect(
        mapAnthropicChunkToGemini(
          { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'STOP_A_' } },
          'claude-opus-4-6',
          skStop,
        ),
      ).toBeNull();
      expect(
        mapAnthropicChunkToGemini(
          { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'STOP_B' } },
          'claude-opus-4-6',
          skStop,
        ),
      ).toBeNull();
      const flushedStop = mapAnthropicChunkToGemini({ type: 'message_stop' }, 'claude-opus-4-6', skStop);
      expect(flushedStop?.content.parts).toEqual([
        { text: '', thought: true, thoughtSignature: 'STOP_A_STOP_B' },
      ]);
    });

    it('emits pre-populated content_block_start block.text before subsequent text_delta events', () => {
      const sk = 'b2-prepop-text-only';
      const first = mapAnthropicChunkToGemini(
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: 'PREFIX ' } },
        'claude-sonnet-4-6',
        sk,
      );
      const second = mapAnthropicChunkToGemini(
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'FINAL' } },
        'claude-sonnet-4-6',
        sk,
      );
      const stop = mapAnthropicChunkToGemini({ type: 'content_block_stop', index: 0 }, 'claude-sonnet-4-6', sk);
      expect(first?.content.parts).toEqual([{ text: 'PREFIX ' }]);
      expect(second?.content.parts).toEqual([{ text: 'FINAL' }]);
      expect(stop).toBeNull();
      mapAnthropicChunkToGemini({ type: 'message_stop' }, 'claude-sonnet-4-6', sk);

      // Pre-populated block.text carrying a partial <think tag merges seamlessly with text_delta
      const skSplit = 'b2-prepop-text-split-think';
      const c1 = mapAnthropicChunkToGemini(
        { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '<th' } },
        'claude-sonnet-4-6',
        skSplit,
      );
      const c2 = mapAnthropicChunkToGemini(
        { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'ink>plan</think>answer' } },
        'claude-sonnet-4-6',
        skSplit,
      );
      const c3 = mapAnthropicChunkToGemini({ type: 'message_stop' }, 'claude-sonnet-4-6', skSplit);
      const parts = [c1, c2, c3]
        .filter((c): c is NonNullable<typeof c> => c !== null)
        .flatMap((c) => c.content.parts);
      expect(parts).toEqual([{ text: 'plan', thought: true }, { text: 'answer' }]);
    });

    it('omits cachedContentTokenCount when upstream never reported cache tokens, while preserving explicit zero', () => {
      const skOmit = 'b2-usage-no-cache';
      mapAnthropicChunkToGemini(
        { type: 'message_start', message: { id: 'm_nc', usage: { input_tokens: 120, output_tokens: 1 } } },
        'claude-sonnet-4-6',
        skOmit,
      );
      const terminalOmit = mapAnthropicChunkToGemini(
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 25 } },
        'claude-sonnet-4-6',
        skOmit,
      );
      expect(terminalOmit?.usageMetadata).toEqual({
        promptTokenCount: 120,
        candidatesTokenCount: 25,
        totalTokenCount: 145,
      });
      expect(terminalOmit?.usageMetadata).not.toHaveProperty('cachedContentTokenCount');

      const skExplicitZero = 'b2-usage-explicit-zero';
      mapAnthropicChunkToGemini(
        {
          type: 'message_start',
          message: { id: 'm_cz', usage: { input_tokens: 50, cache_read_input_tokens: 0, output_tokens: 1 } },
        },
        'claude-sonnet-4-6',
        skExplicitZero,
      );
      const terminalZero = mapAnthropicChunkToGemini(
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 10 } },
        'claude-sonnet-4-6',
        skExplicitZero,
      );
      expect(terminalZero?.usageMetadata).toEqual({
        promptTokenCount: 50,
        candidatesTokenCount: 10,
        totalTokenCount: 60,
        cachedContentTokenCount: 0,
      });

      const skCreateOnly = 'b2-usage-cache-create-only';
      mapAnthropicChunkToGemini(
        {
          type: 'message_start',
          message: { id: 'm_cc', usage: { input_tokens: 50, cache_creation_input_tokens: 30, output_tokens: 1 } },
        },
        'claude-sonnet-4-6',
        skCreateOnly,
      );
      const terminalCreate = mapAnthropicChunkToGemini(
        { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 10 } },
        'claude-sonnet-4-6',
        skCreateOnly,
      );
      expect(terminalCreate?.usageMetadata).toEqual({
        promptTokenCount: 80,
        candidatesTokenCount: 10,
        totalTokenCount: 90,
      });
      expect(terminalCreate?.usageMetadata).not.toHaveProperty('cachedContentTokenCount');
    });

    it('extracts inline <think> across split SSE deltas when no native thinking block is seen, ignoring code spans and flushing truncated tags', () => {
      const collectDeltas = (sk: string, deltas: string[], withBlockStop = true) => {
        const thoughts: string[] = [];
        const visible: string[] = [];
        const pushCandidate = (candidate: ReturnType<typeof mapAnthropicChunkToGemini>) => {
          if (!candidate) return;
          for (const part of candidate.content.parts) {
            if (part.thought && typeof part.text === 'string') thoughts.push(part.text);
            else if (!part.thought && typeof part.text === 'string') visible.push(part.text);
          }
        };
        pushCandidate(
          mapAnthropicChunkToGemini(
            { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
            'c2a/claude-sonnet-5-5',
            sk,
          ),
        );
        for (const text of deltas) {
          pushCandidate(
            mapAnthropicChunkToGemini(
              { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
              'c2a/claude-sonnet-5-5',
              sk,
            ),
          );
        }
        if (withBlockStop) {
          pushCandidate(
            mapAnthropicChunkToGemini({ type: 'content_block_stop', index: 0 }, 'c2a/claude-sonnet-5-5', sk),
          );
        }
        pushCandidate(mapAnthropicChunkToGemini({ type: 'message_stop' }, 'c2a/claude-sonnet-5-5', sk));
        return { thoughts: thoughts.join(''), visible: visible.join('') };
      };

      expect(collectDeltas('b2-split-think', ['<th', 'ink>', 'pl', 'an', '</th', 'ink>', 'answer'])).toEqual({
        thoughts: 'plan',
        visible: 'answer',
      });

      expect(collectDeltas('b2-split-crlf', ['<think>plan</think>\r', '\nanswer'])).toEqual({
        thoughts: 'plan',
        visible: 'answer',
      });

      // Fenced code blocks (``` and ~~~) split across deltas must stay literal
      expect(
        collectDeltas('b2-fenced-bt', ['``', '`\n', '<th', 'ink>code</think>\n', '``', '`\n', '<th', 'ink>real</think>ok']),
      ).toEqual({
        thoughts: 'real',
        visible: '```\n<think>code</think>\n```\nok',
      });

      expect(
        collectDeltas('b2-fenced-tilde', ['~~', '~md\n', '<think>code</think>\n', '~~~\n', '<think>real</think>ok']),
      ).toEqual({
        thoughts: 'real',
        visible: '~~~md\n<think>code</think>\n~~~\nok',
      });

      // Inline backtick code span split across deltas must stay literal
      expect(collectDeltas('b2-inline-bt', ['Use `', '<th', 'ink>ex</think>', '` in docs'])).toEqual({
        thoughts: '',
        visible: 'Use `<think>ex</think>` in docs',
      });

      // Truncated trailing <think flushes safely on message_stop without hanging
      expect(collectDeltas('b2-truncated-open', ['hello ', '<think'], false)).toEqual({
        thoughts: '',
        visible: 'hello <think',
      });

      // Unclosed <think> with partial closing tag flushes safely as thought on message_stop
      expect(collectDeltas('b2-unclosed-think', ['<think>partial', '</thi'], false)).toEqual({
        thoughts: 'partial</thi',
        visible: '',
      });
    });

    it('extracts inline <think> in non-streaming mapAnthropicToGemini only when zero native thinking blocks are present', () => {
      const wrapperRes = mapAnthropicToGemini(
        {
          content: [
            {
              type: 'text',
              text: '<think>plan</think>answer\n```xml\n<think>fenced</think>\n```\nUse `<think>inline</think>` and ```<think>triple</think>```',
            },
          ],
          stop_reason: 'end_turn',
        },
        'c2a/claude-sonnet-5-5',
      );
      expect(wrapperRes.candidates[0].content.parts).toEqual([
        { text: 'plan', thought: true },
        {
          text: 'answer\n```xml\n<think>fenced</think>\n```\nUse `<think>inline</think>` and ```<think>triple</think>```',
        },
      ]);

      const nativeRes = mapAnthropicToGemini(
        {
          content: [
            { type: 'thinking', thinking: 'real thought', signature: 'sig_native' },
            { type: 'text', text: '<think>literal</think>answer' },
          ],
          stop_reason: 'end_turn',
        },
        'claude-opus-4-6',
      );
      expect(nativeRes.candidates[0].content.parts).toEqual([
        { text: 'real thought', thought: true, thoughtSignature: 'sig_native' },
        { text: '<think>literal</think>answer' },
      ]);
    });

    it('leaves literal <think> untouched during SSE streaming when a native thinking block was observed', () => {
      const sk = 'b2-native-thinking-suppresses-inline';
      expect(
        mapAnthropicChunkToGemini(
          { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
          'claude-opus-4-6',
          sk,
        ),
      ).toBeNull();
      expect(
        mapAnthropicChunkToGemini({ type: 'content_block_stop', index: 0 }, 'claude-opus-4-6', sk),
      ).toBeNull();
      const textChunk = mapAnthropicChunkToGemini(
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '<think>literal</think>answer' } },
        'claude-opus-4-6',
        sk,
      );
      expect(textChunk?.content.parts).toEqual([{ text: '<think>literal</think>answer' }]);
      mapAnthropicChunkToGemini({ type: 'message_stop' }, 'claude-opus-4-6', sk);
    });

    it('leaves literal <think> untouched in JSON and SSE responses when only redacted_thinking blocks are present', () => {
      const redactedJson = mapAnthropicToGemini(
        {
          content: [
            { type: 'redacted_thinking', data: 'opaque_redacted' },
            { type: 'text', text: '<think>literal</think>answer' },
          ],
          stop_reason: 'end_turn',
        },
        'claude-opus-4-6',
      );
      expect(redactedJson.candidates[0].content.parts).toEqual([
        { thought: true, redactedThinking: 'opaque_redacted' },
        { text: '<think>literal</think>answer' },
      ]);

      const skData = 'b2-redacted-thinking-suppresses-inline';
      const redactedStart = mapAnthropicChunkToGemini(
        { type: 'content_block_start', index: 0, content_block: { type: 'redacted_thinking', data: 'opaque_sse' } },
        'claude-opus-4-6',
        skData,
      );
      expect(redactedStart?.content.parts).toEqual([{ thought: true, redactedThinking: 'opaque_sse' }]);
      expect(mapAnthropicChunkToGemini({ type: 'content_block_stop', index: 0 }, 'claude-opus-4-6', skData)).toBeNull();
      const textAfterRedacted = mapAnthropicChunkToGemini(
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '<think>literal</think>answer' } },
        'claude-opus-4-6',
        skData,
      );
      expect(textAfterRedacted?.content.parts).toEqual([{ text: '<think>literal</think>answer' }]);
      mapAnthropicChunkToGemini({ type: 'message_stop' }, 'claude-opus-4-6', skData);

      const skEmpty = 'b2-empty-redacted-thinking-suppresses-inline';
      expect(
        mapAnthropicChunkToGemini(
          { type: 'content_block_start', index: 0, content_block: { type: 'redacted_thinking', data: '' } },
          'claude-opus-4-6',
          skEmpty,
        ),
      ).toBeNull();
      expect(
        mapAnthropicChunkToGemini({ type: 'content_block_stop', index: 0 }, 'claude-opus-4-6', skEmpty),
      ).toBeNull();
      const textAfterEmptyRedacted = mapAnthropicChunkToGemini(
        { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: '<think>literal</think>answer' } },
        'claude-opus-4-6',
        skEmpty,
      );
      expect(textAfterEmptyRedacted?.content.parts).toEqual([{ text: '<think>literal</think>answer' }]);
      mapAnthropicChunkToGemini({ type: 'message_stop' }, 'claude-opus-4-6', skEmpty);
    });

    it('exposes reusable inlineThink helpers with bounded streaming hold and unmatched-backtick recovery', () => {
      const sample = '```ts\n<think>fence</think>\n```\n`inline` plain';
      const ranges = findCodeRanges(sample);
      expect(ranges).toHaveLength(2);
      expect(isInsideCodeRange(sample.indexOf('<think>'), ranges)).toBe(true);
      expect(isInsideCodeRange(sample.indexOf('inline'), ranges)).toBe(true);
      expect(isInsideCodeRange(sample.indexOf('plain'), ranges)).toBe(false);

      expect(extractInlineThink('Stray ` then <think>plan</think>\nanswer')).toEqual({
        reasoning: 'plan',
        cleanText: 'Stray ` then answer',
      });

      // Unmatched opening backtick exceeding maxHoldChars drains safely without losing text or unbounded buffering
      const cursor = createInlineThinkStreamCursor(16);
      const streamed = [
        ...cursor.push('`'),
        ...cursor.push('0123456789abcdef0123456789'),
        ...cursor.push('<think>after</think>ok'),
        ...cursor.flush(),
      ];
      expect(streamed.filter((s) => s.thought).map((s) => s.text).join('')).toBe('after');
      expect(streamed.filter((s) => !s.thought).map((s) => s.text).join('')).toBe(
        '`0123456789abcdef0123456789ok',
      );

      // Single-line triple-backtick inline span split char-by-char does not poison following line
      const charCursor = createInlineThinkStreamCursor();
      const input = '```<think>code</think>```\n<think>real</think>done';
      const charSegments = [
        ...[...input].flatMap((ch) => charCursor.push(ch)),
        ...charCursor.flush(),
      ];
      expect(charSegments.filter((s) => s.thought).map((s) => s.text).join('')).toBe('real');
      expect(charSegments.filter((s) => !s.thought).map((s) => s.text).join('')).toBe(
        '```<think>code</think>```\ndone',
      );
    });
  });

  describe('B3: static vs dynamic system cache blocks', () => {
    const countCacheBreakpoints = (payload: ReturnType<typeof mapGeminiToAnthropic>): number => {
      let count = 0;
      if (payload.system) {
        count += payload.system.filter((block) => block.cache_control !== undefined).length;
      }
      if (payload.tools) {
        count += payload.tools.filter((tool) => tool.cache_control !== undefined).length;
      }
      for (const message of payload.messages) {
        if (!Array.isArray(message.content)) continue;
        for (const block of message.content) {
          if (block.cache_control !== undefined) count += 1;
          if (Array.isArray(block.content)) {
            count += block.content.filter((inner) => inner.cache_control !== undefined).length;
          }
        }
      }
      return count;
    };

    it('keeps static systemInstruction cached in system[0] separate from mid-conversation developer instruction', () => {
      const turn1 = mapGeminiToAnthropic(
        {
          systemInstruction: { parts: [{ text: 'Static base prompt.' }, { text: 'Immutable policy.' }] },
          contents: [
            { role: 'user', parts: [{ text: 'First question' }] },
            { role: 'developer', parts: [{ text: 'Dynamic turn context A' }] },
            { role: 'user', parts: [{ text: 'Follow up' }] },
          ],
        },
        'claude-sonnet-4-6',
      );
      const turn2 = mapGeminiToAnthropic(
        {
          systemInstruction: { parts: [{ text: 'Static base prompt.' }, { text: 'Immutable policy.' }] },
          contents: [
            { role: 'user', parts: [{ text: 'First question' }] },
            { role: 'developer', parts: [{ text: 'Dynamic turn context B (changed)' }] },
            { role: 'user', parts: [{ text: 'Follow up' }] },
          ],
        },
        'claude-sonnet-4-6',
      );

      expect(turn1.system).toEqual([
        {
          type: 'text',
          text: 'Static base prompt.\n\nImmutable policy.',
          cache_control: { type: 'ephemeral' },
        },
        { type: 'text', text: 'Dynamic turn context A' },
      ]);
      expect(turn2.system?.[0]).toEqual(turn1.system?.[0]);
      expect(turn2.system?.[1]).toEqual({ type: 'text', text: 'Dynamic turn context B (changed)' });
    });

    it('keeps multiple mid-conversation system/developer blocks distinct and drops empty or thought parts', () => {
      const result = mapGeminiToAnthropic(
        {
          systemInstruction: { parts: [{ text: 'Static prompt' }] },
          contents: [
            { role: 'user', parts: [{ text: 'Hello' }] },
            { role: 'developer', parts: [{ text: '' }, { text: 'Hidden note', thought: true }] },
            { role: 'developer', parts: [{ text: 'Dev rule 1a' }, { text: 'Dev rule 1b' }] },
            { role: 'model', parts: [{ text: 'Ack' }] },
            { role: 'system', parts: [{ text: 'System override 2' }] },
            { role: 'user', parts: [{ text: 'Continue' }] },
          ],
          tools: [
            {
              functionDeclarations: [
                { name: 'read_file', parameters: { type: 'object', properties: {} } },
                { name: 'write_file', parameters: { type: 'object', properties: {} } },
              ],
            },
          ],
        },
        'claude-sonnet-4-6',
      );

      expect(result.system).toEqual([
        { type: 'text', text: 'Static prompt', cache_control: { type: 'ephemeral' } },
        { type: 'text', text: 'Dev rule 1a\n\nDev rule 1b' },
        { type: 'text', text: 'System override 2' },
      ]);
      expect(countCacheBreakpoints(result)).toBe(3);
      expect(countCacheBreakpoints(result)).toBeLessThanOrEqual(4);
    });

    it('preserves static/dynamic system split while omitting cache_control when skipCacheControl=true', () => {
      const result = mapGeminiToAnthropic(
        {
          systemInstruction: { parts: [{ text: 'Static prompt' }] },
          contents: [
            { role: 'developer', parts: [{ text: 'Dynamic developer note' }] },
            { role: 'system', parts: [{ text: 'Dynamic system note' }] },
            { role: 'user', parts: [{ text: 'Hello' }] },
          ],
          tools: [{ functionDeclarations: [{ name: 'search', parameters: { type: 'object', properties: {} } }] }],
        },
        'claude-sonnet-4-6',
        undefined,
        { skipCacheControl: true },
      );

      expect(result.system).toEqual([
        { type: 'text', text: 'Static prompt' },
        { type: 'text', text: 'Dynamic developer note' },
        { type: 'text', text: 'Dynamic system note' },
      ]);
      expect(countCacheBreakpoints(result)).toBe(0);
      expect(JSON.stringify(result)).not.toContain('cache_control');
    });

    it('handles dynamic-only system/developer blocks and empty systemInstruction without emitting empty blocks', () => {
      const dynamicOnly = mapGeminiToAnthropic(
        {
          systemInstruction: { parts: [{ text: '' }] },
          contents: [
            { role: 'developer', parts: [{ text: 'First dynamic' }] },
            { role: 'system', parts: [{ text: 'Second dynamic' }] },
            { role: 'user', parts: [{ text: 'Hi' }] },
          ],
        },
        'claude-sonnet-4-6',
      );
      expect(dynamicOnly.system).toEqual([
        { type: 'text', text: 'First dynamic', cache_control: { type: 'ephemeral' } },
        { type: 'text', text: 'Second dynamic' },
      ]);
      expect(countCacheBreakpoints(dynamicOnly)).toBeLessThanOrEqual(4);
    });
  });

  describe('B4: opt-in Anthropic cacheTtl option', () => {
    const sampleBody = {
      systemInstruction: { parts: [{ text: 'Static instructions' }] },
      contents: [
        { role: 'developer', parts: [{ text: 'Dynamic turn note' }] },
        { role: 'user', parts: [{ text: 'Hello Claude' }] },
      ],
      tools: [
        {
          functionDeclarations: [
            { name: 'read_file', parameters: { type: 'object', properties: {} } },
            { name: 'write_file', parameters: { type: 'object', properties: {} } },
          ],
        },
      ],
    };

    it('emits plain { type: "ephemeral" } by default and for explicit cacheTtl="5m"', () => {
      const defaultPayload = mapGeminiToAnthropic(sampleBody, 'claude-sonnet-4-6');
      const fiveMinPayload = mapGeminiToAnthropic(sampleBody, 'claude-sonnet-4-6', undefined, { cacheTtl: '5m' });

      for (const payload of [defaultPayload, fiveMinPayload]) {
        expect(payload.system).toEqual([
          { type: 'text', text: 'Static instructions', cache_control: { type: 'ephemeral' } },
          { type: 'text', text: 'Dynamic turn note' },
        ]);
        expect(payload.system?.[0]?.cache_control).toEqual({ type: 'ephemeral' });
        expect(Object.prototype.hasOwnProperty.call(payload.system?.[0]?.cache_control ?? {}, 'ttl')).toBe(false);
        expect(payload.tools?.[1]?.cache_control).toEqual({ type: 'ephemeral' });
        expect(payload.messages[0]?.content).toEqual([
          { type: 'text', text: 'Hello Claude', cache_control: { type: 'ephemeral' } },
        ]);
      }
    });

    it('emits { type: "ephemeral", ttl: "1h" } across breakpoints while preserving static/dynamic system split', () => {
      const payload = mapGeminiToAnthropic(sampleBody, 'claude-sonnet-4-6', undefined, { cacheTtl: '1h' });

      expect(payload.system).toEqual([
        { type: 'text', text: 'Static instructions', cache_control: { type: 'ephemeral', ttl: '1h' } },
        { type: 'text', text: 'Dynamic turn note' },
      ]);
      expect(payload.tools?.[0]?.cache_control).toBeUndefined();
      expect(payload.tools?.[1]?.cache_control).toEqual({ type: 'ephemeral', ttl: '1h' });
      expect(payload.messages[0]?.content).toEqual([
        { type: 'text', text: 'Hello Claude', cache_control: { type: 'ephemeral', ttl: '1h' } },
      ]);
      const breakpointCount =
        (payload.system?.filter((b) => b.cache_control !== undefined).length ?? 0) +
        (payload.tools?.filter((t) => t.cache_control !== undefined).length ?? 0) +
        payload.messages.reduce(
          (sum, msg) =>
            sum + (Array.isArray(msg.content) ? msg.content.filter((b) => b.cache_control !== undefined).length : 0),
          0,
        );
      expect(breakpointCount).toBe(3);
      expect(breakpointCount).toBeLessThanOrEqual(4);
    });

    it('omits cache_control and ttl entirely when skipCacheControl=true even if cacheTtl="1h"', () => {
      const payload = mapGeminiToAnthropic(sampleBody, 'claude-sonnet-4-6', undefined, {
        cacheTtl: '1h',
        skipCacheControl: true,
      });

      expect(payload.system).toEqual([
        { type: 'text', text: 'Static instructions' },
        { type: 'text', text: 'Dynamic turn note' },
      ]);
      expect(JSON.stringify(payload)).not.toContain('cache_control');
      expect(JSON.stringify(payload)).not.toContain('ttl');
    });
  });
});
