import { describe, it, expect } from 'vitest';
import {
  detectModelCapabilities,
  detectModelCapabilitiesByName,
  hasNoThinkPrefix,
  isAdaptiveAnthropicModelName,
} from '../proxy/modelUtils';

describe('detectModelCapabilities', () => {
  it('detects thinking for anthropic provider', () => {
    const result = detectModelCapabilities({ name: 'claude-3-5-sonnet', provider: 'anthropic' });
    expect(result.isThinking).toBe(true);
    expect(result.isClaude).toBe(true);
    expect(result.maxTokens).toBe(200_000);
    expect(result.maxOutputTokens).toBe(32_768);
  });

  it.each([
    'deepseek-vl-7b-chat',
    'deepseek-ai/deepseek-vl2',
    'deepseek-ai/deepseek-vl2-small',
    'deepseek-ai/Janus-1.3B',
    'deepseek-ai/Janus-Pro-7B',
    'janus:7b',
    'deepseek-flash',
    'DeepSeek-V4.1-Flash',
    'deepseek-v4-flash-vision-exp',
  ])('recognizes the multimodal model %s across provider formats', (name) => {
    for (const provider of ['deepseek', 'custom', 'ollama', 'openrouter', 'openai']) {
      expect(detectModelCapabilities({ name, provider }).supportsImages).toBe(true);
    }
  });

  it.each(['deepseek-chat', 'deepseek-reasoner', 'deepseek-r1', 'deepseek-v3', 'deepseek-v4-pro', 'janusaurus'])(
    'does not enable images for text-only or unknown model %s',
    (name) => {
      expect(detectModelCapabilities({ name, provider: 'deepseek' }).supportsImages).toBe(false);
    },
  );

  it('honors explicit image capabilities over every provider and model-name fallback', () => {
    for (const provider of ['google', 'anthropic', 'deepseek', 'custom', 'ollama', 'openrouter', 'openai']) {
      expect(detectModelCapabilities({ name: 'deepseek-r1', provider, supportsVision: true }).supportsImages).toBe(
        true,
      );
      expect(detectModelCapabilities({ name: 'deepseek-vl2', provider, supportsVision: false }).supportsImages).toBe(
        false,
      );
    }
  });

  it('recognizes image support from external and optional display names', () => {
    expect(
      detectModelCapabilities({ name: 'alias', externalModelName: 'deepseek-vl2', provider: 'custom' }).supportsImages,
    ).toBe(true);
    const alias = { name: 'alias', displayName: 'Janus-Pro-7B', provider: 'custom' };
    expect(detectModelCapabilities(alias).supportsImages).toBe(true);
    expect(detectModelCapabilities(alias, false).supportsImages).toBe(false);
  });

  it('detects thinking for openai provider', () => {
    const result = detectModelCapabilities({ name: 'gpt-4o', provider: 'openai' });
    expect(result.isThinking).toBe(true);
    expect(result.isClaude).toBe(false);
  });

  it('detects thinking for openrouter provider', () => {
    const result = detectModelCapabilities({ name: 'openai/gpt-4o', provider: 'openrouter' });
    expect(result.isThinking).toBe(true);
    expect(result.isClaude).toBe(false);
    expect(result.maxTokens).toBe(1_048_576);
  });

  it('detects thinking by name pattern', () => {
    const result = detectModelCapabilities({
      name: 'deepseek-r1',
      provider: 'ollama',
      externalModelName: 'deepseek-r1',
    });
    expect(result.isThinking).toBe(true);
    expect(result.isDeepSeek).toBe(true);
    expect(result.maxOutputTokens).toBe(32_768);
  });

  it('detects o1/o3 style reasoning models', () => {
    const result = detectModelCapabilities({ name: 'o1-preview', provider: 'openai' });
    expect(result.isThinking).toBe(true);
  });

  it('detects opus-4 / sonnet-4 as thinking', () => {
    const result = detectModelCapabilities({ name: 'claude-sonnet-4', provider: 'anthropic' });
    expect(result.isThinking).toBe(true);
  });

  it('detects non-thinking ollama model', () => {
    const result = detectModelCapabilities({ name: 'llama3', provider: 'ollama' });
    expect(result.isThinking).toBe(false);
    expect(result.isDeepSeek).toBe(false);
    expect(result.isClaude).toBe(false);
    expect(result.maxTokens).toBe(1_048_576);
    expect(result.maxOutputTokens).toBe(16_384);
  });

  it('honors explicit thinking capabilities over provider and alias heuristics', () => {
    for (const provider of ['google', 'anthropic', 'openai', 'openrouter']) {
      expect(
        detectModelCapabilities({
          name: 'models/reasoning-alias',
          provider,
          supportsThinking: false,
        }).isThinking,
      ).toBe(false);
    }
    expect(
      detectModelCapabilities({
        name: 'models/plain-alias',
        provider: 'google',
        supportsThinking: true,
      }).isThinking,
    ).toBe(true);
  });

  it('detects anthropic models as claude regardless of name', () => {
    const result = detectModelCapabilities({ name: 'some-unknown-model', provider: 'anthropic' });
    expect(result.isClaude).toBe(true);
  });

  it('detects claude by name pattern', () => {
    const result = detectModelCapabilities({ name: 'claude-haiku', provider: 'custom' });
    expect(result.isClaude).toBe(true);
  });

  it('detects deepseek by name', () => {
    const result = detectModelCapabilities({ name: 'deepseek-v3', provider: 'custom' });
    expect(result.isDeepSeek).toBe(true);
    expect(result.maxOutputTokens).toBe(32_768);
  });

  it('uses displayName for detection when includeDisplayName=true', () => {
    const result = detectModelCapabilities(
      { name: 'models/my-model', provider: 'ollama', displayName: 'DeepSeek R1 - Reasoning' },
      true,
    );
    expect(result.isDeepSeek).toBe(true);
    expect(result.isThinking).toBe(true);
  });

  it('skips displayName when includeDisplayName=false', () => {
    const result = detectModelCapabilities(
      { name: 'models/my-model', provider: 'ollama', displayName: 'DeepSeek R1 - Reasoning' },
      false,
    );
    expect(result.isDeepSeek).toBe(false);
  });

  it('detects by externalModelName', () => {
    const result = detectModelCapabilities({
      name: 'custom-model',
      provider: 'openrouter',
      externalModelName: 'anthropic/claude-3.5-sonnet',
    });
    expect(result.isClaude).toBe(true);
  });

  it('recognizes standalone haiku and fable as Claude with boundary safety', () => {
    for (const name of ['haiku', 'haiku-4-5', 'fable', 'fable-5', 'c2a/fable-5']) {
      const cap = detectModelCapabilities({ name: `models/${name}`, externalModelName: name, provider: 'custom' });
      expect(cap.isClaude, name).toBe(true);
      expect(cap.maxTokens, name).toBe(200_000);
    }
    expect(detectModelCapabilities({ name: 'models/affable-bot', provider: 'custom' }).isClaude).toBe(false);
    expect(detectModelCapabilities({ name: 'models/haiku', provider: 'custom' }).isThinking).toBe(false);
    expect(detectModelCapabilities({ name: 'models/fable', provider: 'custom' }).isThinking).toBe(false);
  });

  it.each([
    'haiku-4-5',
    'fable-5',
    'claude-sonnet-5-5',
    'claude-opus-5-5',
    'claude-nova-5-1',
    'gemini-3.5-flash',
    'gemini-3.8-flash',
    'gemini-4-neon',
    'deepseek-v3.2',
    'glm-4.5',
    'glm-5',
    'kimi-k2-thinking',
  ])('detects modern thinking family %s on custom/ollama providers', (modelName) => {
    expect(
      detectModelCapabilities({ name: `models/${modelName}`, externalModelName: modelName, provider: 'ollama' })
        .isThinking,
    ).toBe(true);
  });

  it('does not infer thinking for no-think/ or nothink/ prefixed models without explicit override', () => {
    expect(
      detectModelCapabilities({
        name: 'models/c2a-plain',
        externalModelName: 'no-think/c2a/claude-sonnet-5-5-thinking',
        provider: 'anthropic',
      }).isThinking,
    ).toBe(false);
    expect(
      detectModelCapabilities({
        name: 'models/nothink/gemini-4-neon',
        provider: 'google',
      }).isThinking,
    ).toBe(false);
    expect(
      detectModelCapabilities({
        name: 'models/c2a-forced',
        externalModelName: 'no-think/c2a/claude-sonnet-5-5-thinking',
        provider: 'anthropic',
        supportsThinking: true,
      }).isThinking,
    ).toBe(true);
  });
});

describe('hasNoThinkPrefix', () => {
  it.each([
    'no-think/c2a/claude-sonnet-5-5-thinking',
    'nothink/c2a/claude-sonnet-5-5-thinking',
    'NO-THINK/claude-opus-5-5',
    'NoThink/gemini-4-neon',
    '  no-think/deepseek-r1',
  ])('matches leading prefix on %s', (modelName) => {
    expect(hasNoThinkPrefix(modelName)).toBe(true);
  });

  it.each([
    'c2a/no-think/claude-sonnet-5-5',
    'models/no-think/claude-sonnet-5-5',
    'no-thinking/claude-sonnet-5-5',
    'no-think',
    'nothink',
    '',
  ])('does not match non-leading or incomplete prefix on %s', (modelName) => {
    expect(hasNoThinkPrefix(modelName)).toBe(false);
  });
});

describe('detectModelCapabilitiesByName', () => {
  it.each(['claude-3-5-sonnet', 'claude-3.5-sonnet', 'claude-3-5-haiku-20241022'])(
    'does not flag %s as thinking',
    (modelName) => {
      expect(detectModelCapabilitiesByName(modelName)).toEqual({
        isClaudeThinkingModel: false,
        isThinkingModel: false,
      });
    },
  );

  it.each([
    'haiku-4-5',
    'haiku-4.5',
    'claude-haiku-4-5',
    'claude-haiku-5-5',
    'fable-5',
    'fable-5-5',
    'claude-sonnet-5-5',
    'claude-opus-5-5',
    'claude-nova-5-1',
    'c2a/claude-sonnet-5-5-thinking',
  ])('recognizes Claude thinking model %s', (modelName) => {
    expect(detectModelCapabilitiesByName(modelName)).toEqual({
      isClaudeThinkingModel: true,
      isThinkingModel: true,
    });
  });

  it.each([
    'gemini-3.5-flash',
    'gemini-3.8-flash',
    'gemini-4-neon',
    'deepseek-v3.2',
    'deepseek-v3-2',
    'glm-4.5',
    'glm-4.6',
    'glm-5',
    'kimi-k2-thinking',
  ])('recognizes non-Claude thinking model %s', (modelName) => {
    expect(detectModelCapabilitiesByName(modelName)).toEqual({
      isClaudeThinkingModel: false,
      isThinkingModel: true,
    });
  });

  it.each([
    'no-think/c2a/claude-sonnet-5-5-thinking',
    'NOTHINK/claude-opus-5-5',
    'nothink/gemini-4-neon',
    'models/no-think/c2a/claude-sonnet-5-5-thinking',
  ])('does not flag no-think prefixed model %s as thinking', (modelName) => {
    expect(detectModelCapabilitiesByName(modelName)).toEqual({
      isClaudeThinkingModel: false,
      isThinkingModel: false,
    });
  });

  it.each(['deepseek-v3', 'deepseek-v3.1', 'glm-4', 'glm-4.4', 'kimi-k2', 'gemini-2.0-flash', 'affable-5'])(
    'does not falsely flag %s as thinking',
    (modelName) => {
      expect(detectModelCapabilitiesByName(modelName)).toEqual({
        isClaudeThinkingModel: false,
        isThinkingModel: false,
      });
    },
  );

  it('detects claude 4 models as thinking', () => {
    const result = detectModelCapabilitiesByName('claude-sonnet-4-20250514');
    expect(result.isClaudeThinkingModel).toBe(true);
    expect(result.isThinkingModel).toBe(true);
  });

  it('detects opus-4 as thinking', () => {
    const result = detectModelCapabilitiesByName('claude-opus-4');
    expect(result.isClaudeThinkingModel).toBe(true);
    expect(result.isThinkingModel).toBe(true);
  });

  it('returns false for non-claude models', () => {
    const result = detectModelCapabilitiesByName('gpt-4o');
    expect(result.isClaudeThinkingModel).toBe(false);
    expect(result.isThinkingModel).toBe(false);
  });

  it('handles claude-3-7 models', () => {
    const result = detectModelCapabilitiesByName('claude-3-7-sonnet');
    expect(result.isClaudeThinkingModel).toBe(true);
    expect(result.isThinkingModel).toBe(false);
  });

  it('handles empty/null input gracefully', () => {
    const result = detectModelCapabilitiesByName('');
    expect(result.isClaudeThinkingModel).toBe(false);
    expect(result.isThinkingModel).toBe(false);
  });
});

describe('isAdaptiveAnthropicModelName', () => {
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
    'claude-fable-5',
    'anthropic.claude-sonnet-4-6-v1:0',
    'us.anthropic.claude-opus-4-7-v1:0',
  ])('matches adaptive Anthropic model %s', (modelName) => {
    expect(isAdaptiveAnthropicModelName(modelName)).toBe(true);
  });

  it.each([
    'claude-sonnet-4-5',
    'claude-haiku-4-5',
    'claude-opus-4-5',
    'claude-3-7-sonnet',
    'claude-3-5-sonnet',
    'claude-opus-4',
    'affable-5',
    'no-think/c2a/claude-sonnet-5-5-thinking',
    'NOTHINK/claude-opus-5-5',
    'models/no-think/claude-sonnet-5-5',
    '',
  ])('does not match non-adaptive or no-think model %s', (modelName) => {
    expect(isAdaptiveAnthropicModelName(modelName)).toBe(false);
  });
});
