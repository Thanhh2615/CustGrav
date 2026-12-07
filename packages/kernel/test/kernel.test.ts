import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import * as esmKernel from '@custgrav/kernel';

const require = createRequire(import.meta.url);

describe('@custgrav/kernel dual exports and core invariants', () => {
  it('exposes identical export keys in ESM and CJS builds', () => {
    const cjsKernel = require('@custgrav/kernel') as Record<string, unknown>;
    expect(Object.keys(cjsKernel).sort()).toEqual(Object.keys(esmKernel).sort());
  });

  it('emits string-only Gemini ThinkingLevel names for INV-06 safety', () => {
    expect(esmKernel.resolveGoogleThinkingLevel('gemini-4-neon', 4, 'xhigh')).toBe('XHIGH');
    expect(esmKernel.resolveGoogleThinkingLevel('gemini-4-neon', 4, 'max')).toBe('MAX');
    expect(esmKernel.resolveGoogleThinkingLevel('gemini-4-neon', 4, 'none')).toBe('MINIMAL');
    expect(esmKernel.resolveGoogleThinkingLevel('gemini-3-pro', 3, 'medium')).toBe('HIGH');
    expect(esmKernel.resolveGoogleThinkingLevel('gemini-3.1-pro', 3, 'max')).toBe('MAX');
  });

  it('respects no-think/ prefix and detects adaptive Claude 4.6+/5.x models', () => {
    expect(esmKernel.hasNoThinkPrefix('no-think/claude-sonnet-5-5')).toBe(true);
    expect(esmKernel.isAdaptiveAnthropicModelName('no-think/claude-sonnet-5-5')).toBe(false);
    expect(esmKernel.isAdaptiveAnthropicModelName('claude-sonnet-5-5')).toBe(true);
    expect(esmKernel.isAdaptiveAnthropicModelName('fable-5')).toBe(true);
    expect(esmKernel.supportsReasoningEffort('nothink/gpt-5')).toBe(false);
    expect(esmKernel.supportsReasoningEffort('gpt-5')).toBe(true);
  });

  it('keeps unbalanced fences inside earlier <think> isolated from subsequent <think>', () => {
    const input = '<think>```ts\nconst x = 1;</think>\nAnswer\n<think>second</think>done';
    expect(esmKernel.extractInlineThink(input)).toEqual({
      reasoning: '```ts\nconst x = 1;second',
      cleanText: 'Answer\ndone',
    });
  });

  it('sanitizes synthetic thought signatures while placing placeholder on functionCall parts', () => {
    const raw = {
      contents: [
        {
          role: 'model',
          parts: [
            { text: 'plan', thoughtSignature: 'agym-sig-abc' },
            { functionCall: { name: 'run', args: {} }, thoughtSignature: Buffer.from('byom-sig-123').toString('base64') },
          ],
        },
      ],
    };
    const { value, modified } = esmKernel.sanitizeGoogleRequestObject(raw);
    expect(modified).toBe(true);
    expect(value.contents[0].parts[0].thoughtSignature).toBeUndefined();
    expect(value.contents[0].parts[1].thoughtSignature).toBe(esmKernel.PLACEHOLDER_THOUGHT_SIGNATURE);
  });
});
