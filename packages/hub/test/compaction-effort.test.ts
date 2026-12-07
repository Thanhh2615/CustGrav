import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { dataFile } from '../src/storage/data-paths.js';
import { ModelResolver, modelResolver, validateModels } from '../src/models.js';
import {
  buildSummarizationPrompt,
  compactIfNeeded,
  getCompactionConfig,
  needsCompaction,
  selectMessagesToCompact,
} from '../src/context/compaction.js';
import { OpenAICompatAdapter } from '../src/adapters/openai.js';
import { AnthropicAdapter } from '../src/adapters/anthropic.js';
import { GatewayMessagesAdapter } from '../src/adapters/gateway-messages.js';
import { GoogleAdapter } from '../src/adapters/google.js';
import { buildResponsesRequest } from '../src/adapters/gateway-responses.js';
import { mapGenerationConfig } from '../src/mapper.js';
import {
  getEffortForModel,
  setModelReasoningEffort,
  supportsReasoningEffort,
  type ReasoningEffort,
} from '../src/reasoning-effort.js';

const filename = dataFile('models.json');
const original = fs.readFileSync(filename, 'utf8');
const originalEffort = process.env.COMPACTION_REASONING_EFFORT;
afterEach(() => {
  fs.writeFileSync(filename, original);
  modelResolver.reload();
  if (originalEffort === undefined) delete process.env.COMPACTION_REASONING_EFFORT;
  else process.env.COMPACTION_REASONING_EFFORT = originalEffort;
});
const messages = [{ role: 'user' as const, content: 'Summarize fixture history' }];
const options = (effort: string) => ({
  maxTokens: 2048,
  compactionEffort: effort,
  providerOptions: { openai: { reasoningEffort: effort } },
});

test('model settings validate summary effort and reload restores inheritance when the override is removed', () => {
  for (const effort of ['inherit', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh']) {
    assert.doesNotThrow(() => validateModels({ _compaction_reasoning_effort: effort }));
  }
  for (const value of ['turbo', 'default', '', null, {}, 0]) {
    assert.throws(() => validateModels({ _compaction_reasoning_effort: value }), /compaction reasoning effort/);
  }
  fs.writeFileSync(filename, JSON.stringify({ _compaction_reasoning_effort: 'low' }));
  const resolver = new ModelResolver();
  assert.equal(resolver.compactionReasoningEffort, 'low');
  fs.writeFileSync(filename, '{}');
  resolver.reload();
  assert.equal(resolver.compactionReasoningEffort, 'inherit');
});

test('environment summary effort takes precedence over the model file and rejects unknown values', () => {
  fs.writeFileSync(filename, JSON.stringify({ _compaction_reasoning_effort: 'low' }));
  modelResolver.reload();
  delete process.env.COMPACTION_REASONING_EFFORT;
  assert.equal(getCompactionConfig().effort, 'low');
  process.env.COMPACTION_REASONING_EFFORT = 'none';
  assert.equal(getCompactionConfig().effort, 'none');
  process.env.COMPACTION_REASONING_EFFORT = 'inherit';
  assert.equal(getCompactionConfig().effort, 'inherit');
  process.env.COMPACTION_REASONING_EFFORT = 'turbo';
  assert.throws(() => getCompactionConfig(), /compaction reasoning effort/);
});

test('OpenAI chat preserves explicit compaction effort including none while Responses omits reasoning on none (R6)', () => {
  const adapter = new OpenAICompatAdapter('openai', 'https://example.invalid/v1', 'fixture-key');
  for (const effort of ['none', 'minimal', 'low', 'xhigh']) {
    const config = options(effort);
    const before = JSON.stringify(config);
    const chat = (adapter as any).buildRequest('fixture-model', messages, undefined, config);
    const responses = buildResponsesRequest('fixture-model', messages, undefined, config) as any;
    assert.equal(chat.reasoning_effort, effort);
    if (effort === 'none') {
      assert.equal('reasoning' in responses, false, 'R6: Responses API must omit body.reasoning when effort is none');
    } else {
      assert.deepEqual(responses.reasoning, { effort });
    }
    assert.equal(chat.compactionEffort, undefined, 'internal request purpose is not sent to the provider');
    assert.equal(responses.compactionEffort, undefined);
    assert.equal(JSON.stringify(config), before, 'request options remain reusable');
  }
  const normal = (adapter as any).buildRequest('fixture-model', messages, undefined, { providerOptions: { openai: { reasoningEffort: 'high' } } });
  assert.equal(normal.reasoning_effort, 'high');
});

test('native compaction metadata overrides inherited thinking only for the marked request', () => {
  const original = { temperature: 0.8, topP: 0.9, topK: 40, maxOutputTokens: 2048, thinkingConfig: { includeThoughts: true } };
  const marked = mapGenerationConfig({ ...original, compactionReasoningEffort: 'none' });
  assert.equal(marked.compactionEffort, 'none');
  assert.deepEqual(marked.providerOptions, { openai: { reasoningEffort: 'none' } });
  assert.equal(marked.temperature, undefined);
  assert.equal(marked.topP, undefined);
  assert.equal(marked.topK, undefined);
  assert.equal(marked.maxTokens, 2048);
  const normal = mapGenerationConfig(original);
  assert.equal(normal.compactionEffort, undefined);
  assert.equal(normal.temperature, 0.8);
  assert.deepEqual(normal.providerOptions, { openai: { reasoningEffort: 'medium' } });
  assert.deepEqual(mapGenerationConfig({ ...original, compactionReasoningEffort: 'inherit' }), normal);
  assert.throws(() => mapGenerationConfig({ compactionReasoningEffort: 'turbo' }), (error: any) => error.status === 400);
});

test('OpenRouter compaction uses native reasoning controls without altering ordinary chat payloads', () => {
  const adapter = new OpenAICompatAdapter('openrouter', 'https://openrouter.ai/api/v1', 'fixture-key');
  const low = (adapter as any).buildRequest('fixture-model', messages, undefined, options('low'));
  assert.deepEqual(low.reasoning, { effort: 'low', enabled: true });
  assert.equal(low.reasoning_effort, undefined);
  const none = (adapter as any).buildRequest('fixture-model', messages, undefined, options('none'));
  assert.deepEqual(none.reasoning, { effort: 'none', enabled: false });
  assert.equal(none.reasoning_effort, undefined);
  const normal = (adapter as any).buildRequest('fixture-model', messages, undefined, { providerOptions: { openai: { reasoningEffort: 'high' } } });
  assert.equal(normal.reasoning_effort, 'high');
  assert.equal(normal.reasoning, undefined);
});

test('Anthropic and gateway Messages disable compaction thinking or use the smallest valid budget', () => {
  const adapters = [
    new AnthropicAdapter('https://example.invalid/v1', 'fixture-key'),
    new GatewayMessagesAdapter('https://example.invalid/v1', 'fixture-key', 'opencode-go'),
  ];
  for (const adapter of adapters) {
    const none = (adapter as any).buildRequest('fixture-model', messages, undefined, options('none'));
    assert.deepEqual(none.thinking, { type: 'disabled' });
    for (const effort of ['minimal', 'low']) {
      const low = (adapter as any).buildRequest('fixture-model', messages, undefined, { ...options(effort), temperature: 0.3, topP: 0.9 });
      assert.deepEqual(low.thinking, { type: 'enabled', budget_tokens: 1024 });
      assert.ok(low.thinking.budget_tokens < low.max_tokens);
      assert.equal(low.temperature, undefined);
      assert.equal(low.top_p, undefined);
    }
    const normal = (adapter as any).buildRequest('fixture-model', messages, undefined, { maxTokens: 20000, providerOptions: { openai: { reasoningEffort: 'high' } } });
    assert.deepEqual(normal.thinking, { type: 'enabled', budget_tokens: 16384 });
  }
});

test('Google compaction maps effort to each Gemini family and leaves ordinary generation unchanged', () => {
  const adapter = new GoogleAdapter('https://example.invalid', 'fixture-key');
  const build = (model: string, effort: string) => (adapter as any).buildRequest(model, messages, undefined, options(effort)).generationConfig.thinkingConfig;
  assert.deepEqual(build('gemini-2.5-flash', 'none'), { thinkingBudget: 0 });
  assert.deepEqual(build('gemini-2.5-pro', 'none'), { thinkingBudget: 128 }, 'Pro cannot disable thinking');
  assert.deepEqual(build('gemini-2.5-flash', 'low'), { thinkingBudget: 1024 });
  assert.deepEqual(build('gemini-3-flash-preview', 'none'), { thinkingLevel: 'MINIMAL' });
  assert.deepEqual(build('models/gemini-3-pro-preview', 'none'), { thinkingLevel: 'LOW' });
  assert.deepEqual(build('gemini-3-pro-preview', 'minimal'), { thinkingLevel: 'LOW' });
  assert.deepEqual(build('gemini-3-pro-preview', 'medium'), { thinkingLevel: 'HIGH' });
  assert.deepEqual(build('gemini-3.1-pro-preview', 'xhigh'), { thinkingLevel: 'XHIGH' });
  assert.deepEqual(build('gemini-3.1-pro-preview', 'max'), { thinkingLevel: 'MAX' });
  assert.deepEqual(build('gemini-3.5-flash', 'none'), { thinkingLevel: 'MINIMAL' });
  assert.deepEqual(build('gemini-3.8-flash', 'none'), { thinkingLevel: 'MINIMAL' });
  assert.deepEqual(build('gemini-3.9-flash', 'none'), { thinkingLevel: 'LOW' }, 'do not assume unknown future 3.x Flash supports minimal');
  assert.deepEqual(build('gemini-4-neon', 'xhigh'), { thinkingLevel: 'XHIGH' });
  assert.deepEqual(build('gemini-4-carbon', 'max'), { thinkingLevel: 'MAX' });
  const normal = (adapter as any).buildRequest('gemini-3-pro-preview', messages, undefined, { maxTokens: 20000, providerOptions: { openai: { reasoningEffort: 'high' } } });
  assert.equal(normal.generationConfig.thinkingConfig, undefined);
});

test('compaction preserves leading system messages, labels [System] in prompt, and avoids system double-counting', async () => {
  const history = [
    { role: 'system' as const, content: 'critical system instructions' },
    { role: 'user' as const, content: 'turn 1 question '.repeat(40) },
    { role: 'assistant' as const, content: 'turn 1 answer '.repeat(40) },
    { role: 'user' as const, content: 'turn 2 question' },
    { role: 'assistant' as const, content: 'turn 2 answer' },
    { role: 'user' as const, content: 'turn 3 question' },
    { role: 'assistant' as const, content: 'turn 3 answer' },
  ];
  const selected = selectMessagesToCompact(history, 2);
  assert.equal(selected.toCompact.some(m => m.role === 'system'), false, 'leading system messages must not be compacted');
  assert.equal(selected.toPreserve[0]?.role, 'system');
  assert.equal(selected.toPreserve[0]?.content, 'critical system instructions');

  const prompt = buildSummarizationPrompt([
    { role: 'system', content: 'sys rule' },
    { role: 'user', content: 'hello' },
    { role: 'tool', tool_call_id: 'c1', content: 'tool out' },
  ]);
  assert.match(prompt, /\[System\]: sys rule/);
  assert.match(prompt, /\[Tool\]: tool out/);

  // Same system string in both mapped.system and leading messages[0] must not be double-counted.
  const sysText = 's'.repeat(400); // ~100 tokens
  const withDupSystem = needsCompaction(sysText, [{ role: 'system', content: sysText }, { role: 'user', content: 'hi' }], undefined, 200, 0.8);
  assert.equal(withDupSystem, false, 'duplicate system message must not double-count over threshold');

  // compactIfNeeded keeps leading system message before [Context compacted] summary.
  fs.writeFileSync(
    filename,
    JSON.stringify({ _compaction_enabled: true, _compaction_threshold: 0.5, _compaction_tail_turns: 1 }),
  );
  modelResolver.reload();
  const fakeRouter = {
    async *execute() {
      yield { type: 'text' as const, content: '## Objective\n- kept' };
    },
  };
  const bigHistory = [
    { role: 'system' as const, content: 'top system' },
    { role: 'user' as const, content: 'old turn '.repeat(50000) },
    { role: 'assistant' as const, content: 'old reply' },
    { role: 'user' as const, content: 'recent q' },
    { role: 'assistant' as const, content: 'recent a' },
  ];
  const compacted = await compactIfNeeded(
    { messages: bigHistory, system: 'top system' },
    'demo-compact',
    fakeRouter as any,
  );
  assert.equal(compacted.messages[0]?.role, 'system');
  assert.equal(compacted.messages[0]?.content, 'top system');
  assert.match(String(compacted.messages[1]?.content), /\[Context compacted\]/);
});

test('D5-R1: reasoning-effort supports none/minimal/xhigh, modern model patterns, and R6 per-model none omission', () => {
  const newEfforts: ReasoningEffort[] = ['none', 'minimal', 'xhigh'];
  try {
    for (const effort of newEfforts) {
      assert.equal(setModelReasoningEffort('gpt-5-fixture', effort), true);
      assert.equal(getEffortForModel('gpt-5-fixture'), effort);
    }
    setModelReasoningEffort('gpt-5-fixture', 'none');
    const resp = buildResponsesRequest('gpt-5-fixture', messages);
    assert.equal('reasoning' in resp, false, 'R6: per-model effort=none must omit body.reasoning');
  } finally {
    setModelReasoningEffort('gpt-5-fixture', null);
  }

  for (const supported of [
    'gpt-5',
    'gpt-5.4-mini',
    'openai/gpt-5',
    'codex-mini',
    'gpt-5.3-codex',
    'claude-opus-4-6',
    'claude-sonnet-4-7',
    'claude-sonnet-5-5',
    'c2a/claude-sonnet-5-5',
    'claude-haiku-5-5',
    'claude-fable-5',
    'gemini-2.5-flash',
    'gemini-2.5-pro',
    'gemini-3-flash',
    'gemini-3.1-pro',
    'gemini-3.5-flash',
    'gemini-3.8-flash',
    'gemini-4-neon',
    'gemini-4-carbon',
    'gemini-4-argon',
    'gemini-4-hydrogen',
    'deepseek-v3.2',
    'deepseek/deepseek-v3.2',
    'grok-3-mini',
    'xai/grok-4',
    'grok-4.6',
  ]) {
    assert.equal(supportsReasoningEffort(supported), true, `${supported} should support reasoning effort`);
  }

  for (const unsupported of [
    'gpt-4o',
    'tier1-basic',
    'claude-3-5-sonnet',
    'claude-sonnet-4-5',
    'gemini-2.0-flash',
    'deepseek-v3.1',
    'grok-3',
    'no-think/claude-sonnet-5-5-thinking',
    'nothink/gpt-5',
  ]) {
    assert.equal(supportsReasoningEffort(unsupported), false, `${unsupported} should not support reasoning effort`);
  }
});
