import { describe, expect, it } from 'vitest';
import { ReasoningReplayCache, type ReasoningReplayModel } from '../src/engine/reasoning-replay';
import type { GeminiBody } from '../src/engine/request-options';
import { mapGeminiToAnthropic } from '../src/engine/translators/anthropic';

const model: ReasoningReplayModel = {
  name: 'models/reasoning',
  provider: 'openai',
  apiUrl: 'https://provider.test/v1',
  externalModelName: 'reasoner',
  apiKey: 'fixture-key',
};
const body = (identity: Record<string, unknown> = { labels: { cascade_id: 'conversation-a' } }): GeminiBody => ({
  ...identity,
  contents: [{ role: 'user', parts: [{ text: 'Read the fixture.' }] }],
});
const call = (id = 'call-a', name = 'view_file', args: unknown = { path: '/fixture.txt', start: 1 }) => ({
  functionCall: { id, name, args },
});
const thought = (text = 'Keep the verified plan.') => ({ thought: true, text });
const history = (parts = [call()], identity?: Record<string, unknown>): GeminiBody => ({
  ...body(identity),
  contents: [...body().contents, { role: 'model', parts }],
});
const recovered = (value: GeminiBody) =>
  value.contents?.[1].parts
    ?.filter((part) => part.thought)
    .map((part) => part.text)
    .join('');

describe('reasoning replay across native tool turns', () => {
  it('restores completed thought chunks without mutating input or exposing them as visible text', () => {
    const cache = new ReasoningReplayCache();
    cache.record(body(), model, [thought('Keep '), thought('the verified plan.'), call()]);
    const original = history();
    const snapshot = structuredClone(original);
    const result = cache.restore(original, model);
    expect(recovered(result)).toBe('Keep the verified plan.');
    expect(original).toEqual(snapshot);
    expect(result).not.toBe(original);
    expect(result.contents?.[0]).toBe(original.contents?.[0]);
    expect(result.contents?.[1].parts?.filter((part) => !part.thought)).toEqual([call()]);
  });

  it('matches canonical arguments and a whole parallel group even if its order changes', () => {
    const cache = new ReasoningReplayCache();
    cache.record(body(), model, [thought(), call(), call('call-b', 'list_dir', { path: '/fixtures' })]);
    expect(recovered(cache.restore(history([call()]), model))).toBe('');
    const parallel = history([
      call('call-b', 'list_dir', { path: '/fixtures' }),
      call('call-a', 'view_file', { start: 1, path: '/fixture.txt' }),
    ]);
    expect(recovered(cache.restore(parallel, model))).toBe('Keep the verified plan.');
    expect(recovered(cache.restore(history([call(), call('call-b', 'list_dir', { path: '/different' })]), model))).toBe(
      '',
    );
    expect(recovered(cache.restore(history([call(), call('call-c')]), model))).toBe('');
  });

  it.each([
    { name: 'models/other' },
    { provider: 'openrouter' },
    { apiUrl: 'https://other.test/v1' },
    { externalModelName: 'another-model' },
    { apiKey: 'other-credential' },
    { customHeaders: { Authorization: 'another-credential' } },
    { apiFormat: 'anthropic' },
    { rawUrl: true },
  ])('isolates configured provider/model/credential changes: %j', (change) => {
    const cache = new ReasoningReplayCache();
    cache.record(body(), model, [thought(), call()]);
    expect(cache.restore(history(), { ...model, ...change })).toEqual(history());
  });

  it.each(['conversationId', 'sessionId'])('accepts a stable %s when cascade identity is absent', (field) => {
    const cache = new ReasoningReplayCache();
    cache.record(body({ [field]: 'conversation-a' }), model, [thought(), call()]);
    expect(recovered(cache.restore(history([call()], { [field]: 'conversation-a' }), model))).toBe(
      'Keep the verified plan.',
    );
    expect(recovered(cache.restore(history([call()], { [field]: 'other' }), model))).toBe('');
  });

  it('prefers cascade_id, then conversationId, and never caches unidentified requests', () => {
    const cache = new ReasoningReplayCache();
    cache.record(
      body({ labels: { cascade_id: 'cascade' }, conversationId: 'conversation', sessionId: 'session' }),
      model,
      [thought(), call()],
    );
    expect(
      recovered(
        cache.restore(history([call()], { labels: { cascade_id: 'cascade' }, conversationId: 'changed' }), model),
      ),
    ).toBe('Keep the verified plan.');
    expect(recovered(cache.restore(history([call()], { conversationId: 'conversation' }), model))).toBe('');
    cache.record(body({ conversationId: 'conversation', sessionId: 'session' }), model, [thought(), call('second')]);
    expect(
      recovered(
        cache.restore(history([call('second')], { conversationId: 'conversation', sessionId: 'changed' }), model),
      ),
    ).toBe('Keep the verified plan.');
    cache.record(body({}), model, [thought(), call('anonymous')]);
    const anonymous = history([call('anonymous')], {});
    expect(cache.restore(anonymous, model)).toBe(anonymous);
    expect(recovered(cache.restore(history([call()], { labels: { cascade_id: 'another' } }), model))).toBe('');
  });

  it('requires exact IDs and names, rejects missing/duplicate IDs, and leaves non-model turns untouched', () => {
    const cache = new ReasoningReplayCache();
    cache.record(body(), model, [thought(), call()]);
    for (const parts of [[call('different')], [call('call-a', 'other')], [call('')], [call(), call()]]) {
      const value = history(parts);
      expect(cache.restore(value, model)).toBe(value);
    }
    const value = history();
    value.contents![1].role = 'user';
    expect(cache.restore(value, model)).toBe(value);
    const invalidCache = new ReasoningReplayCache();
    invalidCache.record(body(), model, [thought(), call(), call('')]);
    invalidCache.record(body(), model, [thought(), call(), call()]);
    expect(recovered(invalidCache.restore(history(), model))).toBe('');
  });

  it.each(['Explicit native thought.', ''])(
    'never changes an existing thought part, including an empty one',
    (text) => {
      const cache = new ReasoningReplayCache();
      cache.record(body(), model, [thought(), call()]);
      const value = history();
      value.contents![1].parts!.unshift(thought(text));
      expect(cache.restore(value, model)).toBe(value);
      expect(recovered(value)).toBe(text);
    },
  );

  it('keeps separate sequential turns and refuses conflicting reuse of the same call group', () => {
    const cache = new ReasoningReplayCache();
    cache.record(body(), model, [thought('First plan'), call()]);
    cache.record(body(), model, [thought('Second plan'), call('second')]);
    expect(recovered(cache.restore(history(), model))).toBe('First plan');
    expect(recovered(cache.restore(history([call('second')]), model))).toBe('Second plan');
    cache.record(body(), model, [thought('Conflicting plan'), call()]);
    cache.record(body(), model, [thought('First plan'), call()]);
    expect(recovered(cache.restore(history(), model))).toBe('');
    expect(recovered(cache.restore(history([call('second')]), model))).toBe('Second plan');
  });

  it.each([true, false])(
    'blocks a reused group when one completed turn has no reasoning (empty first=%s)',
    (emptyFirst) => {
      const cache = new ReasoningReplayCache();
      const empty = [call()];
      const populated = [thought(), call()];
      cache.record(body(), model, emptyFirst ? empty : populated);
      cache.record(body(), model, emptyFirst ? populated : empty);
      expect(recovered(cache.restore(history(), model))).toBe('');
      cache.record(body(), model, populated);
      expect(recovered(cache.restore(history(), model))).toBe('');
    },
  );

  it('does not share equal identifier values across different identity kinds', () => {
    const identities = [{ labels: { cascade_id: 'same-id' } }, { conversationId: 'same-id' }, { sessionId: 'same-id' }];
    for (const source of identities) {
      const cache = new ReasoningReplayCache();
      cache.record(body(source), model, [thought(), call()]);
      for (const target of identities) {
        expect(recovered(cache.restore(history([call()], target), model))).toBe(
          source === target ? 'Keep the verified plan.' : '',
        );
      }
    }
  });

  it('blocks reused call groups still in history after their earlier cache entry expires', () => {
    let now = 0;
    const cache = new ReasoningReplayCache(() => now);
    cache.record(body(), model, [thought('Original turn'), call()]);
    now = 30 * 60_000;
    cache.record(history(), model, [thought('New turn with reused IDs'), call()]);
    expect(recovered(cache.restore(history(), model))).toBe('');
    cache.clear();
    cache.record(history(), model, [thought('No earlier cache entry'), call()]);
    expect(recovered(cache.restore(history(), model))).toBe('');
    cache.record(history(), model, [thought('Different call'), call('fresh')]);
    expect(recovered(cache.restore(history([call('fresh')]), model))).toBe('Different call');
  });

  it('expires after 30 minutes without extending life on reads and clears on shutdown', () => {
    let now = 1_000;
    const cache = new ReasoningReplayCache(() => now);
    cache.record(body(), model, [thought(), call()]);
    now += 30 * 60_000 - 1;
    expect(recovered(cache.restore(history(), model))).toBe('Keep the verified plan.');
    now += 1;
    expect(recovered(cache.restore(history(), model))).toBe('');
    cache.record(body(), model, [thought(), call()]);
    cache.clear();
    expect(recovered(cache.restore(history(), model))).toBe('');
    cache.record(body(), model, [thought(), call()]);
    now -= 1;
    expect(recovered(cache.restore(history(), model))).toBe('');
  });

  it('bounds entry count and individual/total reasoning characters and tombstones overflow', () => {
    const cache = new ReasoningReplayCache();
    cache.record(body(), model, [thought('x'.repeat(256 * 1024 + 1)), call()]);
    expect(recovered(cache.restore(history(), model))).toBe('');
    // Subsequent observation with the same call group must remain blocked by the overflow tombstone.
    cache.record(body(), model, [thought('Small follow-up'), call()]);
    expect(recovered(cache.restore(history(), model))).toBe('');

    // Overflowing a previously recorded entry must also overwrite it with a null tombstone.
    cache.record(body(), model, [thought('Valid first observation'), call('reuse-overflow')]);
    expect(recovered(cache.restore(history([call('reuse-overflow')]), model))).toBe('Valid first observation');
    cache.record(body(), model, [thought('y'.repeat(256 * 1024 + 1)), call('reuse-overflow')]);
    expect(recovered(cache.restore(history([call('reuse-overflow')]), model))).toBe('');
    for (let i = 0; i <= 256; i++) cache.record(body(), model, [thought(), call(`entry-${i}`)]);
    expect(recovered(cache.restore(history([call('entry-0')]), model))).toBe('');
    expect(recovered(cache.restore(history([call('entry-256')]), model))).toBe('Keep the verified plan.');
    cache.clear();
    for (let i = 0; i < 17; i++) cache.record(body(), model, [thought('x'.repeat(256 * 1024)), call(`large-${i}`)]);
    expect(recovered(cache.restore(history([call('large-0')]), model))).toBe('');
    expect(recovered(cache.restore(history([call('large-16')]), model))).toHaveLength(256 * 1024);
  });

  it('does not cache ordinary text or malformed/cyclic tool arguments', () => {
    const cache = new ReasoningReplayCache();
    cache.record(body(), model, [{ text: 'Visible answer' }, call()]);
    expect(recovered(cache.restore(history(), model))).toBe('');
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(() => cache.record(body(), model, [thought(), call('cyclic', 'view_file', cyclic)])).not.toThrow();
    expect(() => cache.restore(history([call('cyclic', 'view_file', cyclic)]), model)).not.toThrow();
  });
});

describe('LRU eviction and encrypted Responses reasoning', () => {
  it('refreshes recency on a hit so recently read entries survive eviction', () => {
    const cache = new ReasoningReplayCache();
    const identity = (id: string) => ({ labels: { cascade_id: id } });
    for (let i = 0; i < 256; i++) {
      cache.record(body(identity(`conversation-${i}`)), model, [thought(`plan-${i}`), call()]);
    }
    const refreshed = cache.restore(history([call()], identity('conversation-0')), model);
    expect(recovered(refreshed)).toBe('plan-0');
    cache.record(body(identity('conversation-new')), model, [thought('fresh'), call()]);
    expect(recovered(cache.restore(history([call()], identity('conversation-0')), model))).toBe('plan-0');
    expect(recovered(cache.restore(history([call()], identity('conversation-1')), model))).toBe('');
  });

  it('stores encrypted items under the same scope and refuses another model', () => {
    const cache = new ReasoningReplayCache();
    const identity = { labels: { cascade_id: 'conversation-encrypted' } };
    const encrypted = [{ type: 'reasoning', id: 'rs_1', encrypted_content: 'ciphertext' }];
    cache.record(body(identity), model, [thought(), call()], encrypted);
    expect(cache.restoreEncryptedItems(history([call()], identity), model)).toEqual(encrypted);
    expect(cache.restoreEncryptedItems(history([call()], identity), { ...model, name: 'models/other' })).toBeUndefined();
  });
});

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function toAnthropicTranslatorInput(value: GeminiBody): Parameters<typeof mapGeminiToAnthropic>[0] {
  const contents = (value.contents ?? []).map((item) => {
    const parts: NonNullable<NonNullable<Parameters<typeof mapGeminiToAnthropic>[0]['contents']>[number]['parts']> = [];
    for (const part of item.parts ?? []) {
      const mapped: (typeof parts)[number] = {};
      if (typeof part.text === 'string') mapped.text = part.text;
      if (typeof part.thought === 'boolean') mapped.thought = part.thought;
      if (typeof part.thoughtSignature === 'string') mapped.thoughtSignature = part.thoughtSignature;
      if (typeof part.redactedThinking === 'string') mapped.redactedThinking = part.redactedThinking;
      if (isPlainRecord(part.functionCall) && typeof part.functionCall.name === 'string') {
        mapped.functionCall = {
          name: part.functionCall.name,
          args: isPlainRecord(part.functionCall.args) ? part.functionCall.args : {},
          ...(typeof part.functionCall.id === 'string' ? { id: part.functionCall.id } : {}),
        };
      }
      if (isPlainRecord(part.functionResponse) && typeof part.functionResponse.name === 'string') {
        mapped.functionResponse = {
          name: part.functionResponse.name,
          response: part.functionResponse.response,
          ...(typeof part.functionResponse.id === 'string' ? { id: part.functionResponse.id } : {}),
        };
      }
      parts.push(mapped);
    }
    return { ...(item.role ? { role: item.role } : {}), parts };
  });
  return { contents };
}

describe('Anthropic signed thinking and redacted_thinking replay (B5)', () => {
  const anthropicModel: ReasoningReplayModel = {
    name: 'models/claude-sonnet',
    provider: 'anthropic',
    apiFormat: 'anthropic',
    apiUrl: 'https://api.anthropic.com/v1/messages',
    externalModelName: 'claude-sonnet-4-6',
    apiKey: 'anthropic-fixture-key',
  };

  const toolHistoryWithResult = (
    modelParts: Record<string, unknown>[],
    identity: Record<string, unknown> = { labels: { cascade_id: 'anth-conv-1' } },
  ): GeminiBody => ({
    ...identity,
    contents: [
      { role: 'user', parts: [{ text: 'Inspect fixture.' }] },
      { role: 'model', parts: modelParts },
      {
        role: 'user',
        parts: [{ functionResponse: { id: 'toolu_1', name: 'view_file', response: { content: 'ok' } } }],
      },
    ],
  });

  it('merges split streaming thinking chunks + thoughtSignature + redactedThinking in exact order and translates via mapGeminiToAnthropic', () => {
    const cache = new ReasoningReplayCache();
    const conv = { labels: { cascade_id: 'anth-conv-1' } };
    const toolCall = call('toolu_1', 'view_file', { path: '/fixture.ts' });
    cache.record(body(conv), anthropicModel, [
      { text: 'Step 1. ', thought: true },
      { text: 'Step 2.', thought: true },
      { text: '', thought: true, thoughtSignature: 'EqoBCgIYAhIM_sig_block_1' },
      { thought: true, redactedThinking: 'opaque_redacted_payload_1' },
      { text: 'Step 3.', thought: true },
      { text: '', thought: true, thoughtSignature: 'EqoBCgIYAhIM_sig_block_2' },
      { text: 'Checking fixture now.' },
      toolCall,
    ]);

    const nextTurn = toolHistoryWithResult([{ text: 'Checking fixture now.' }, toolCall], conv);
    const snapshot = structuredClone(nextTurn);
    const restored = cache.restore(nextTurn, anthropicModel);

    expect(nextTurn).toEqual(snapshot);
    expect(restored).not.toBe(nextTurn);
    expect(restored.contents?.[1]?.parts).toEqual([
      { text: 'Step 1. Step 2.', thought: true, thoughtSignature: 'EqoBCgIYAhIM_sig_block_1' },
      { thought: true, redactedThinking: 'opaque_redacted_payload_1' },
      { text: 'Step 3.', thought: true, thoughtSignature: 'EqoBCgIYAhIM_sig_block_2' },
      { text: 'Checking fixture now.' },
      toolCall,
    ]);

    // Mutating returned parts must not corrupt cached entry.
    const firstPart = restored.contents?.[1]?.parts?.[0];
    if (firstPart) firstPart.thoughtSignature = 'mutated';
    const restoredAgain = cache.restore(nextTurn, anthropicModel);
    expect(restoredAgain.contents?.[1]?.parts?.[0]).toEqual({
      text: 'Step 1. Step 2.',
      thought: true,
      thoughtSignature: 'EqoBCgIYAhIM_sig_block_1',
    });

    const translated = mapGeminiToAnthropic(toAnthropicTranslatorInput(restoredAgain), 'claude-sonnet-4-6');
    expect(translated.messages[1]).toEqual({
      role: 'assistant',
      content: [
        { type: 'thinking', thinking: 'Step 1. Step 2.', signature: 'EqoBCgIYAhIM_sig_block_1' },
        { type: 'redacted_thinking', data: 'opaque_redacted_payload_1' },
        { type: 'thinking', thinking: 'Step 3.', signature: 'EqoBCgIYAhIM_sig_block_2' },
        { type: 'text', text: 'Checking fixture now.' },
        { type: 'tool_use', id: 'toolu_1', name: 'view_file', input: { path: '/fixture.ts' } },
      ],
    });
  });

  it('restores non-streaming combined signed thinking, empty signed thinking, and redacted-only turns (including omitted apiFormat)', () => {
    const cache = new ReasoningReplayCache();
    const implicitAnthropic: ReasoningReplayModel = {
      name: 'models/claude-implicit',
      provider: 'anthropic',
      apiUrl: 'https://api.anthropic.com/v1/messages',
      externalModelName: 'claude-sonnet-4-6',
      apiKey: 'anthropic-fixture-key',
    };
    const conv = { conversationId: 'anth-nonstream' };

    cache.record(body(conv), implicitAnthropic, [
      { text: 'Full reasoning', thought: true, thoughtSignature: 'sig_combined' },
      call('toolu_a', 'view_file', { path: '/a' }),
    ]);
    cache.record(body(conv), implicitAnthropic, [
      { text: '', thought: true, thoughtSignature: 'sig_empty_text' },
      call('toolu_b', 'view_file', { path: '/b' }),
    ]);
    cache.record(body(conv), implicitAnthropic, [
      { thought: true, redactedThinking: 'opaque_only' },
      call('toolu_c', 'view_file', { path: '/c' }),
    ]);

    expect(cache.restore(history([call('toolu_a', 'view_file', { path: '/a' })], conv), implicitAnthropic).contents?.[1]?.parts).toEqual([
      { text: 'Full reasoning', thought: true, thoughtSignature: 'sig_combined' },
      call('toolu_a', 'view_file', { path: '/a' }),
    ]);
    expect(cache.restore(history([call('toolu_b', 'view_file', { path: '/b' })], conv), implicitAnthropic).contents?.[1]?.parts).toEqual([
      { text: '', thought: true, thoughtSignature: 'sig_empty_text' },
      call('toolu_b', 'view_file', { path: '/b' }),
    ]);
    expect(cache.restore(history([call('toolu_c', 'view_file', { path: '/c' })], conv), implicitAnthropic).contents?.[1]?.parts).toEqual([
      { thought: true, redactedThinking: 'opaque_only' },
      call('toolu_c', 'view_file', { path: '/c' }),
    ]);
  });

  it('does not duplicate intact signed/redacted thoughts, restores stripped signature or dropped redactedThinking cleanly', () => {
    const cache = new ReasoningReplayCache();
    const conv = { labels: { cascade_id: 'anth-dedup' } };
    const toolCall = call('toolu_1', 'view_file', { path: '/a' });
    cache.record(body(conv), anthropicModel, [
      { text: 'Verified plan', thought: true, thoughtSignature: 'sig_valid_1' },
      { thought: true, redactedThinking: 'opaque_1' },
      toolCall,
    ]);

    // Client kept both intact -> exact same reference, no duplication.
    const intact = toolHistoryWithResult(
      [
        { text: 'Verified plan', thought: true, thoughtSignature: 'sig_valid_1' },
        { thought: true, redactedThinking: 'opaque_1' },
        toolCall,
      ],
      conv,
    );
    expect(cache.restore(intact, anthropicModel)).toBe(intact);

    // Client kept split signed thinking + redacted intact -> exact same reference, no duplication.
    const intactSplit = toolHistoryWithResult(
      [
        { text: 'Verified ', thought: true },
        { text: 'plan', thought: true },
        { text: '', thought: true, thoughtSignature: 'sig_valid_1' },
        { thought: true, redactedThinking: 'opaque_1' },
        toolCall,
      ],
      conv,
    );
    expect(cache.restore(intactSplit, anthropicModel)).toBe(intactSplit);

    // Client kept signed thinking but protobuf dropped redactedThinking -> restore both in order without duplicating signed thinking.
    const missingRedacted = toolHistoryWithResult(
      [{ text: 'Verified plan', thought: true, thoughtSignature: 'sig_valid_1' }, toolCall],
      conv,
    );
    expect(cache.restore(missingRedacted, anthropicModel).contents?.[1]?.parts).toEqual([
      { text: 'Verified plan', thought: true, thoughtSignature: 'sig_valid_1' },
      { thought: true, redactedThinking: 'opaque_1' },
      toolCall,
    ]);

    // Client kept visible thought text but stripped signature -> replace unsigned part without duplication.
    const strippedSig = toolHistoryWithResult([{ text: 'Verified plan', thought: true }, toolCall], conv);
    expect(cache.restore(strippedSig, anthropicModel).contents?.[1]?.parts).toEqual([
      { text: 'Verified plan', thought: true, thoughtSignature: 'sig_valid_1' },
      { thought: true, redactedThinking: 'opaque_1' },
      toolCall,
    ]);

    // Client carries a distinct explicit valid signature -> leave untouched.
    const distinctSig = toolHistoryWithResult(
      [{ text: 'Other plan', thought: true, thoughtSignature: 'sig_distinct' }, toolCall],
      conv,
    );
    expect(cache.restore(distinctSig, anthropicModel)).toBe(distinctSig);
  });

  it('restores full cached sequence on SSE signature-only carrier, whitespace-altered text, and partial multi-block subsets', () => {
    const cache = new ReasoningReplayCache();
    const conv = { labels: { cascade_id: 'anth-partial-subset' } };
    const toolCall = call('toolu_multi', 'view_file', { path: '/multi.ts' });
    const fullExpected = [
      { text: 'First part. Second part.', thought: true, thoughtSignature: 'sig_1' },
      { thought: true, redactedThinking: 'opaque_mid' },
      { text: 'Third part.', thought: true, thoughtSignature: 'sig_2' },
      toolCall,
    ];

    cache.record(body(conv), anthropicModel, [
      { text: 'First part. ', thought: true },
      { text: 'Second part.', thought: true },
      { text: '', thought: true, thoughtSignature: 'sig_1' },
      { thought: true, redactedThinking: 'opaque_mid' },
      { text: 'Third part.', thought: true },
      { text: '', thought: true, thoughtSignature: 'sig_2' },
      toolCall,
    ]);

    // (a) Signature-only carrier & whitespace-altered text with matching signature on single-block turn
    const singleCall = call('toolu_single', 'view_file', { path: '/single.ts' });
    cache.record(body(conv), anthropicModel, [
      { text: 'First part. ', thought: true },
      { text: 'Second part.', thought: true },
      { text: '', thought: true, thoughtSignature: 'sig_only_1' },
      singleCall,
    ]);
    const sigOnly = history([{ text: '', thought: true, thoughtSignature: 'sig_only_1' }, singleCall], conv);
    expect(cache.restore(sigOnly, anthropicModel).contents?.[1]?.parts).toEqual([
      { text: 'First part. Second part.', thought: true, thoughtSignature: 'sig_only_1' },
      singleCall,
    ]);
    const whitespaceAltered = history(
      [{ text: 'First part.\n  Second part. ', thought: true, thoughtSignature: 'sig_only_1' }, singleCall],
      conv,
    );
    expect(cache.restore(whitespaceAltered, anthropicModel).contents?.[1]?.parts).toEqual([
      { text: 'First part. Second part.', thought: true, thoughtSignature: 'sig_only_1' },
      singleCall,
    ]);

    // (b) Partial multi-block subsets: [thinking1+sig1], [redacted1], [thinking1+sig1, redacted1], [thinking1+sig1, thinking2+sig2]
    const subsets: Record<string, unknown>[][] = [
      [{ text: 'First part. Second part.', thought: true, thoughtSignature: 'sig_1' }],
      [{ text: '', thought: true, thoughtSignature: 'sig_1' }],
      [{ thought: true, redactedThinking: 'opaque_mid' }],
      [
        { text: 'First part. Second part.', thought: true, thoughtSignature: 'sig_1' },
        { thought: true, redactedThinking: 'opaque_mid' },
      ],
      [
        { text: 'First part. Second part.', thought: true, thoughtSignature: 'sig_1' },
        { text: 'Third part.', thought: true, thoughtSignature: 'sig_2' },
      ],
    ];
    for (const subset of subsets) {
      const req = history([...subset, toolCall], conv);
      expect(cache.restore(req, anthropicModel).contents?.[1]?.parts).toEqual(fullExpected);
    }

    // Two-thinking-block turn preserving only one sibling block
    const twoBlockCall = call('toolu_two', 'view_file', { path: '/two.ts' });
    cache.record(body(conv), anthropicModel, [
      { text: 'Block A', thought: true, thoughtSignature: 'sig_a' },
      { text: 'Block B', thought: true, thoughtSignature: 'sig_b' },
      twoBlockCall,
    ]);
    expect(
      cache.restore(history([{ text: 'Block A', thought: true, thoughtSignature: 'sig_a' }, twoBlockCall], conv), anthropicModel)
        .contents?.[1]?.parts,
    ).toEqual([
      { text: 'Block A', thought: true, thoughtSignature: 'sig_a' },
      { text: 'Block B', thought: true, thoughtSignature: 'sig_b' },
      twoBlockCall,
    ]);

    // (c) Genuinely distinct signature, extra unknown signature, or reversed order left untouched (same reference)
    const untouchedCases: Record<string, unknown>[][] = [
      [{ text: 'Unrelated', thought: true, thoughtSignature: 'sig_distinct' }],
      [
        { text: 'First part. Second part.', thought: true, thoughtSignature: 'sig_1' },
        { text: 'Injected', thought: true, thoughtSignature: 'sig_distinct' },
      ],
      [
        { text: 'Third part.', thought: true, thoughtSignature: 'sig_2' },
        { text: 'First part. Second part.', thought: true, thoughtSignature: 'sig_1' },
      ],
    ];
    for (const parts of untouchedCases) {
      const req = history([...parts, toolCall], conv);
      expect(cache.restore(req, anthropicModel)).toBe(req);
    }

    // (d) Intact byte-identical replay returns the exact same reference without duplication
    const intactMulti = history(fullExpected, conv);
    expect(cache.restore(intactMulti, anthropicModel)).toBe(intactMulti);
  });

  it('never records or restores unsigned inline <think>, placeholder, or synthetic thought signatures', () => {
    const cache = new ReasoningReplayCache();
    const conv = { labels: { cascade_id: 'anth-unsigned' } };
    const encodedSynthetic = Buffer.from('agym-sig-encoded', 'utf8').toString('base64');

    const rejectedCases: Array<{ id: string; parts: Record<string, unknown>[] }> = [
      { id: 'u1', parts: [{ text: 'inline <think> fallback', thought: true }] },
      { id: 'u2', parts: [{ text: 'placeholder', thought: true, thoughtSignature: 'skip_thought_signature_validator' }] },
      { id: 'u3', parts: [{ text: 'synthetic-agym', thought: true, thoughtSignature: 'agym-sig-1234' }] },
      { id: 'u4', parts: [{ text: 'synthetic-byom', thought: true, thoughtSignature: 'byom-sig-1234' }] },
      { id: 'u5', parts: [{ text: 'synthetic-thought', thought: true, thoughtSignature: 'thought_sig_1234' }] },
      { id: 'u6', parts: [{ text: 'synthetic-b64', thought: true, thoughtSignature: encodedSynthetic }] },
      { id: 'u7', parts: [{ text: 'blank-sig', thought: true, thoughtSignature: '   ' }] },
    ];

    for (const entry of rejectedCases) {
      const tc = call(entry.id, 'view_file', { path: '/x' });
      cache.record(body(conv), anthropicModel, [...entry.parts, tc]);
      const req = history([tc], conv);
      expect(cache.restore(req, anthropicModel)).toBe(req);
    }

    // Unsigned thought separated by visible text must not attach to a later empty-text signed block.
    const separatedCall = call('u8', 'view_file', { path: '/sep' });
    cache.record(body(conv), anthropicModel, [
      { text: 'orphan unsigned', thought: true },
      { text: 'visible reply' },
      { text: '', thought: true, thoughtSignature: 'sig_after_text' },
      separatedCall,
    ]);
    expect(cache.restore(history([separatedCall], conv), anthropicModel).contents?.[1]?.parts).toEqual([
      { text: '', thought: true, thoughtSignature: 'sig_after_text' },
      separatedCall,
    ]);

    // Unsigned thought before a self-contained signed part must not merge into it.
    const selfContainedCall = call('u9', 'view_file', { path: '/self' });
    cache.record(body(conv), anthropicModel, [
      { text: 'orphan unsigned', thought: true },
      { text: 'real signed', thought: true, thoughtSignature: 'sig_real' },
      selfContainedCall,
    ]);
    expect(cache.restore(history([selfContainedCall], conv), anthropicModel).contents?.[1]?.parts).toEqual([
      { text: 'real signed', thought: true, thoughtSignature: 'sig_real' },
      selfContainedCall,
    ]);
  });

  it('isolates Anthropic signed parts strictly by conversation, provider, model, and credentials', () => {
    const cache = new ReasoningReplayCache();
    const convA = { labels: { cascade_id: 'anth-conv-a' } };
    const convB = { labels: { cascade_id: 'anth-conv-b' } };
    const tc = call('toolu_iso', 'view_file', { path: '/secret' });
    cache.record(body(convA), anthropicModel, [
      { text: 'Private chain', thought: true, thoughtSignature: 'sig_private' },
      { thought: true, redactedThinking: 'opaque_private' },
      tc,
    ]);

    expect(cache.restore(history([tc], convA), anthropicModel).contents?.[1]?.parts).toHaveLength(3);

    const otherConvReq = history([tc], convB);
    expect(cache.restore(otherConvReq, anthropicModel)).toBe(otherConvReq);

    const scopeChanges: Partial<ReasoningReplayModel>[] = [
      { name: 'models/other-claude' },
      { provider: 'openrouter' },
      { apiUrl: 'https://other-gateway.test/v1/messages' },
      { externalModelName: 'claude-opus-4-6' },
      { apiKey: 'different-key' },
      { customHeaders: { 'x-tenant': 'b' } },
      { apiFormat: 'openai' },
      { rawUrl: true },
    ];
    for (const change of scopeChanges) {
      const req = history([tc], convA);
      expect(cache.restore(req, { ...anthropicModel, ...change })).toBe(req);
    }
  });

  it('tombstones conflicting Anthropic call-group reuse and blocks call groups already in history', () => {
    const cache = new ReasoningReplayCache();
    const conv = { labels: { cascade_id: 'anth-conflict' } };
    const tc = call('toolu_dup', 'view_file', { path: '/dup' });

    cache.record(body(conv), anthropicModel, [
      { text: 'Plan A', thought: true, thoughtSignature: 'sig_a' },
      tc,
    ]);
    // Identical re-observation keeps entry valid.
    cache.record(body(conv), anthropicModel, [
      { text: 'Plan A', thought: true, thoughtSignature: 'sig_a' },
      tc,
    ]);
    expect(cache.restore(history([tc], conv), anthropicModel).contents?.[1]?.parts).toHaveLength(2);

    // Conflicting signature tombstones entry permanently until expiry.
    cache.record(body(conv), anthropicModel, [
      { text: 'Plan A', thought: true, thoughtSignature: 'sig_b' },
      tc,
    ]);
    cache.record(body(conv), anthropicModel, [
      { text: 'Plan A', thought: true, thoughtSignature: 'sig_a' },
      tc,
    ]);
    const req = history([tc], conv);
    expect(cache.restore(req, anthropicModel)).toBe(req);

    // Unsigned turn followed by signed turn with same call group stays tombstoned.
    const tc2 = call('toolu_unsigned_first', 'view_file', { path: '/u' });
    cache.record(body(conv), anthropicModel, [{ text: 'unsigned', thought: true }, tc2]);
    cache.record(body(conv), anthropicModel, [
      { text: 'signed', thought: true, thoughtSignature: 'sig_late' },
      tc2,
    ]);
    const req2 = history([tc2], conv);
    expect(cache.restore(req2, anthropicModel)).toBe(req2);

    // Group already present in history must not be cached.
    const tc3 = call('toolu_in_history', 'view_file', { path: '/h' });
    cache.record(history([tc3], conv), anthropicModel, [
      { text: 'signed', thought: true, thoughtSignature: 'sig_hist' },
      tc3,
    ]);
    const req3 = history([tc3], conv);
    expect(cache.restore(req3, anthropicModel)).toBe(req3);
  });

  it('enforces the 256 KB per-turn bound across text + thoughtSignature + redactedThinking, total 4 MB cap, and 128 calls/turn', () => {
    const cache = new ReasoningReplayCache();
    const conv = { labels: { cascade_id: 'anth-bounds' } };
    const limit = 256 * 1024;

    // 1. Oversized thoughtSignature (> 256 KB) rejected & tombstoned.
    const bigSigCall = call('toolu_big_sig', 'view_file', { path: '/1' });
    cache.record(body(conv), anthropicModel, [
      { text: '', thought: true, thoughtSignature: 's'.repeat(limit + 1) },
      bigSigCall,
    ]);
    expect(cache.restore(history([bigSigCall], conv), anthropicModel).contents?.[1]?.parts).toEqual([bigSigCall]);
    cache.record(body(conv), anthropicModel, [
      { text: 'small', thought: true, thoughtSignature: 'sig_small' },
      bigSigCall,
    ]);
    expect(cache.restore(history([bigSigCall], conv), anthropicModel).contents?.[1]?.parts).toEqual([bigSigCall]);

    // 2. Oversized redactedThinking (> 256 KB) rejected & tombstoned.
    const bigRedactedCall = call('toolu_big_red', 'view_file', { path: '/2' });
    cache.record(body(conv), anthropicModel, [
      { thought: true, redactedThinking: 'r'.repeat(limit + 1) },
      bigRedactedCall,
    ]);
    expect(cache.restore(history([bigRedactedCall], conv), anthropicModel).contents?.[1]?.parts).toEqual([
      bigRedactedCall,
    ]);

    // 3. Combined text + thoughtSignature + redactedThinking exceeding 256 KB drops ENTIRE turn (no partial replay).
    const combinedCall = call('toolu_combined_over', 'view_file', { path: '/3' });
    cache.record(body(conv), anthropicModel, [
      { text: 't'.repeat(100 * 1024), thought: true, thoughtSignature: 's'.repeat(100 * 1024) },
      { thought: true, redactedThinking: 'r'.repeat(56 * 1024 + 1) },
      combinedCall,
    ]);
    expect(cache.restore(history([combinedCall], conv), anthropicModel).contents?.[1]?.parts).toEqual([combinedCall]);

    // 4. Multi-byte UTF-8 thinking text exceeding 256 KB bytes is rejected.
    const utf8Call = call('toolu_utf8_over', 'view_file', { path: '/4' });
    cache.record(body(conv), anthropicModel, [
      { text: 'é'.repeat(128 * 1024), thought: true, thoughtSignature: 'sig_1' },
      utf8Call,
    ]);
    expect(cache.restore(history([utf8Call], conv), anthropicModel).contents?.[1]?.parts).toEqual([utf8Call]);

    // 5. Overflowing an existing valid entry overwrites it with a tombstone.
    const reuseCall = call('toolu_reuse_over', 'view_file', { path: '/5' });
    cache.record(body(conv), anthropicModel, [
      { text: 'valid', thought: true, thoughtSignature: 'sig_ok' },
      reuseCall,
    ]);
    expect(cache.restore(history([reuseCall], conv), anthropicModel).contents?.[1]?.parts).toHaveLength(2);
    cache.record(body(conv), anthropicModel, [
      { thought: true, redactedThinking: 'r'.repeat(limit + 1) },
      reuseCall,
    ]);
    expect(cache.restore(history([reuseCall], conv), anthropicModel).contents?.[1]?.parts).toEqual([reuseCall]);

    // 6. Exact 256 KB fits and counts toward 4 MB global LRU memory cap (17 x 256 KB evicts entry 0).
    cache.clear();
    for (let i = 0; i < 17; i++) {
      cache.record(body(conv), anthropicModel, [
        { text: 't'.repeat(128 * 1024), thought: true, thoughtSignature: 's'.repeat(64 * 1024) },
        { thought: true, redactedThinking: 'r'.repeat(64 * 1024) },
        call(`toolu_lru_${i}`, 'view_file', { idx: i }),
      ]);
    }
    expect(cache.restore(history([call('toolu_lru_0', 'view_file', { idx: 0 })], conv), anthropicModel).contents?.[1]?.parts).toEqual([
      call('toolu_lru_0', 'view_file', { idx: 0 }),
    ]);
    expect(cache.restore(history([call('toolu_lru_16', 'view_file', { idx: 16 })], conv), anthropicModel).contents?.[1]?.parts).toHaveLength(
      3,
    );

    // 7. Call group bounded to <= 128 calls per turn.
    const maxCalls = Array.from({ length: 128 }, (_, i) => call(`c_${i}`, 'view_file', { i }));
    cache.record(body(conv), anthropicModel, [
      { text: 'ok', thought: true, thoughtSignature: 'sig_128' },
      ...maxCalls,
    ]);
    expect(cache.restore(history(maxCalls, conv), anthropicModel).contents?.[1]?.parts).toHaveLength(129);

    const tooManyCalls = Array.from({ length: 129 }, (_, i) => call(`m_${i}`, 'view_file', { i }));
    cache.record(body(conv), anthropicModel, [
      { text: 'too-many', thought: true, thoughtSignature: 'sig_129' },
      ...tooManyCalls,
    ]);
    const tooManyReq = history(tooManyCalls, conv);
    expect(cache.restore(tooManyReq, anthropicModel)).toBe(tooManyReq);
  });
});

describe('OpenAI Responses plain-turn encrypted reasoning replay (R8)', () => {
  const responsesModel: ReasoningReplayModel = {
    name: 'models/gpt-5-responses',
    provider: 'openai-responses',
    apiFormat: 'openai-responses',
    apiUrl: 'https://api.openai.com/v1/responses',
    externalModelName: 'gpt-5',
    apiKey: 'responses-fixture-key',
  };

  it('records and restores encrypted items on plain assistant text turns via restoreEncryptedTurns and restoreEncryptedItems', () => {
    const cache = new ReasoningReplayCache();
    const conv = { labels: { cascade_id: 'resp-plain-1' } };
    const enc1 = [{ type: 'reasoning', id: 'rs_plain_1', encrypted_content: 'ciphertext-1' }];
    const enc2 = [{ type: 'reasoning', id: 'rs_plain_2', encrypted_content: 'ciphertext-2' }];
    const toolCall = call('call_t1', 'lookup', { key: 'x' });
    const encTool = [{ type: 'reasoning', id: 'rs_tool_1', encrypted_content: 'ciphertext-tool' }];

    cache.record(body(conv), responsesModel, [{ text: 'First plain reply.' }], enc1);
    cache.record(body(conv), responsesModel, [thought('tool plan'), toolCall], encTool);
    cache.record(body(conv), responsesModel, [{ text: 'Second plain reply.' }], enc2);

    // Mutating caller's encrypted items after record must not corrupt cached entries.
    enc1[0].encrypted_content = 'mutated-after-record';

    const multiTurn: GeminiBody = {
      ...conv,
      contents: [
        { role: 'user', parts: [{ text: 'q1' }] },
        { role: 'model', parts: [{ text: 'First ' }, { text: 'plain reply.' }] },
        { role: 'user', parts: [{ text: 'q2' }] },
        { role: 'model', parts: [toolCall] },
        { role: 'user', parts: [{ functionResponse: { id: 'call_t1', name: 'lookup', response: { ok: true } } }] },
        { role: 'model', parts: [{ text: 'visible thought', thought: true }, { text: '  Second plain reply.\n' }] },
        { role: 'user', parts: [{ text: 'q3' }] },
      ],
    };

    const restoredTurns = cache.restoreEncryptedTurns(multiTurn, responsesModel);
    expect(restoredTurns.contents?.[1]).toMatchObject({
      openaiResponsesEncryptedItems: [{ type: 'reasoning', id: 'rs_plain_1', encrypted_content: 'ciphertext-1' }],
    });
    expect(restoredTurns.contents?.[3]).toMatchObject({
      openaiResponsesEncryptedItems: [{ type: 'reasoning', id: 'rs_tool_1', encrypted_content: 'ciphertext-tool' }],
    });
    expect(restoredTurns.contents?.[5]).toMatchObject({
      openaiResponsesEncryptedItems: [{ type: 'reasoning', id: 'rs_plain_2', encrypted_content: 'ciphertext-2' }],
    });
    expect(cache.restoreEncryptedItems(multiTurn, responsesModel)).toEqual(enc2);
  });

  it('enforces conversation/provider/model scope isolation and never leaks across scopes', () => {
    const cache = new ReasoningReplayCache();
    const convA = { labels: { cascade_id: 'resp-scope-a' } };
    const convB = { labels: { cascade_id: 'resp-scope-b' } };
    const enc = [{ type: 'reasoning', id: 'rs_scoped', encrypted_content: 'secret-enc' }];

    cache.record(body(convA), responsesModel, [{ text: 'Scoped plain answer.' }], enc);

    const sameScope: GeminiBody = {
      ...convA,
      contents: [
        { role: 'user', parts: [{ text: 'hi' }] },
        { role: 'model', parts: [{ text: 'Scoped plain answer.' }] },
      ],
    };
    const otherConv: GeminiBody = {
      ...convB,
      contents: sameScope.contents,
    };

    expect(cache.restoreEncryptedItems(sameScope, responsesModel)).toEqual(enc);
    expect(cache.restoreEncryptedItems(otherConv, responsesModel)).toBeUndefined();
    expect(cache.restoreEncryptedTurns(otherConv, responsesModel)).toBe(otherConv);
    expect(cache.restoreEncryptedItems(sameScope, { ...responsesModel, name: 'models/other' })).toBeUndefined();
    expect(cache.restoreEncryptedItems(sameScope, { ...responsesModel, apiKey: 'other-key' })).toBeUndefined();
    expect(cache.restoreEncryptedItems(sameScope, { ...responsesModel, apiUrl: 'https://other.test/v1/responses' })).toBeUndefined();
  });

  it('bounds plain-turn text and encrypted item size, blocks ambiguous repeated plain turns, and does not interfere with OpenAI Chat or Anthropic replay', () => {
    const cache = new ReasoningReplayCache();
    const conv = { labels: { cascade_id: 'resp-bounds' } };
    const limit = 256 * 1024;
    const validEnc = [{ type: 'reasoning', id: 'rs_ok', encrypted_content: 'enc-ok' }];

    // 1. Oversized plain text (> 256 KB chars and > 256 KB UTF-8 bytes) is ignored.
    const hugeAscii = 'a'.repeat(limit + 1);
    const hugeUtf8 = 'é'.repeat(128 * 1024 + 1);
    cache.record(body(conv), responsesModel, [{ text: hugeAscii }], validEnc);
    cache.record(body(conv), responsesModel, [{ text: hugeUtf8 }], validEnc);
    expect(
      cache.restoreEncryptedItems(
        { ...conv, contents: [{ role: 'model', parts: [{ text: hugeAscii }] }] },
        responsesModel,
      ),
    ).toBeUndefined();
    expect(
      cache.restoreEncryptedItems(
        { ...conv, contents: [{ role: 'model', parts: [{ text: hugeUtf8 }] }] },
        responsesModel,
      ),
    ).toBeUndefined();

    // 2. Oversized encryptedItems (> 256 KB) is rejected and tombstoned.
    const oversizedEnc = [{ type: 'reasoning', id: 'rs_big', encrypted_content: 'z'.repeat(limit + 1) }];
    cache.record(body(conv), responsesModel, [{ text: 'Huge encrypted turn' }], oversizedEnc);
    cache.record(body(conv), responsesModel, [{ text: 'Huge encrypted turn' }], validEnc);
    expect(
      cache.restoreEncryptedItems(
        { ...conv, contents: [{ role: 'model', parts: [{ text: 'Huge encrypted turn' }] }] },
        responsesModel,
      ),
    ).toBeUndefined();

    // 3. Repeated identical plain assistant text with different encryptedItems or already in history is tombstoned.
    const encFirst = [{ type: 'reasoning', id: 'rs_dup_1', encrypted_content: 'enc-first' }];
    const encSecond = [{ type: 'reasoning', id: 'rs_dup_2', encrypted_content: 'enc-second' }];
    cache.record(body(conv), responsesModel, [{ text: 'Done.' }], encFirst);
    const dupHistory: GeminiBody = {
      ...conv,
      contents: [
        { role: 'user', parts: [{ text: 'step 1' }] },
        { role: 'model', parts: [{ text: 'Done.' }] },
        { role: 'user', parts: [{ text: 'step 2' }] },
      ],
    };
    expect(cache.restoreEncryptedItems(dupHistory, responsesModel)).toEqual(encFirst);
    cache.record(dupHistory, responsesModel, [{ text: 'Done.' }], encSecond);
    expect(cache.restoreEncryptedItems(dupHistory, responsesModel)).toBeUndefined();

    // 4. Non-interference: restore() never injects plain-text thoughts on plain turns; Anthropic ignores plain turns.
    const plainOnlyReq: GeminiBody = {
      ...conv,
      contents: [
        { role: 'user', parts: [{ text: 'hi' }] },
        { role: 'model', parts: [{ text: 'Plain chat answer' }] },
      ],
    };
    cache.record(body(conv), responsesModel, [{ text: 'plan', thought: true }, { text: 'Plain chat answer' }], validEnc);
    expect(cache.restore(plainOnlyReq, responsesModel)).toBe(plainOnlyReq);

    const anthropicModel: ReasoningReplayModel = {
      name: 'models/claude-sonnet',
      provider: 'anthropic',
      apiFormat: 'anthropic',
      apiUrl: 'https://api.anthropic.com/v1/messages',
      externalModelName: 'claude-sonnet-4-6',
      apiKey: 'anth-k',
    };
    cache.record(body(conv), anthropicModel, [{ text: 'Anthropic plain reply' }], validEnc);
    expect(
      cache.restoreEncryptedItems(
        { ...conv, contents: [{ role: 'model', parts: [{ text: 'Anthropic plain reply' }] }] },
        anthropicModel,
      ),
    ).toBeUndefined();

    // 5. OpenAI Chat plain turns without encryptedItems do not evict existing LRU entries.
    const lruCache = new ReasoningReplayCache();
    lruCache.record(body(conv), responsesModel, [{ text: 'Keep me alive' }], validEnc);
    for (let i = 0; i < 300; i++) {
      lruCache.record(body(conv), model, [{ text: `plain-chat-${i}` }]);
    }
    expect(
      lruCache.restoreEncryptedItems(
        { ...conv, contents: [{ role: 'model', parts: [{ text: 'Keep me alive' }] }] },
        responsesModel,
      ),
    ).toEqual(validEnc);
  });
});
