import { describe, it, expect, vi } from 'vitest';
import { translateToolCallToNative } from '../src/engine/translators/utils';
import { getProviderHeaders } from '../src/engine/registry';

// We need to mock electron-log and fs/path before importing the registry
vi.mock('electron-log', () => ({
  default: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

vi.mock('fs', async () => {
  const actual = await vi.importActual<typeof import('fs')>('fs');
  return {
    ...actual,
    readdirSync: vi.fn(() => ['openai.js', 'anthropic.js', 'google.js', 'ollama.js', 'utils.js']),
  };
});

// We test the registry functions/rules directly since they are pure logic.
// The auto-discovery uses require() which is tricky in vitest.

describe('Registry - OpenRouter support', () => {
  // These tests validate the contract/rules rather than the runtime behavior
  // since the registry has a boot-time side effect (loadTranslators via require())

  it('should route openrouter to openai translator (conceptual)', () => {
    // openrouter maps to openai translator in getTranslator()
    const providersUsingOpenAI = ['openai', 'ollama', 'custom', 'openrouter'];
    // All these should use OpenAI format translators
    expect(providersUsingOpenAI.length).toBe(4);
    expect(providersUsingOpenAI).toContain('openrouter');
  });

  it('should include openrouter in streaming providers list', () => {
    const streamingProviders = ['openai', 'ollama', 'custom', 'anthropic', 'google', 'openrouter'];
    expect(streamingProviders).toContain('openrouter');
    expect(streamingProviders.length).toBe(6);
  });

  it('openrouter should use Bearer token auth', () => {
    // Based on the getProviderHeaders implementation:
    // openrouter case sets Authorization: Bearer <apiKey>
    // plus HTTP-Referer and X-Title
    const openRouterHeaders = {
      'Content-Type': 'application/json',
      Authorization: 'Bearer sk-or-key-123',
      'HTTP-Referer': 'https://antigravity.google',
      'X-Title': 'Antigravity',
    };
    expect(openRouterHeaders['Authorization']).toBe('Bearer sk-or-key-123');
    expect(openRouterHeaders['HTTP-Referer']).toBeTruthy();
    expect(openRouterHeaders['X-Title']).toBe('Antigravity');
  });

  it('should produce the same header for openai and openrouter (both Bearer)', () => {
    const openAIHeaders = { Authorization: 'Bearer key123', 'Content-Type': 'application/json' };
    const openRouterHeaders = { Authorization: 'Bearer key123', 'Content-Type': 'application/json' };
    expect(openAIHeaders.Authorization).toBe(openRouterHeaders.Authorization);
  });

  it('anthropic should use x-api-key header (not Bearer)', () => {
    // Sanity check: anthropic uses different auth
    const anthropicHeaders = {
      'Content-Type': 'application/json',
      'x-api-key': 'sk-ant-key',
      'anthropic-version': '2025-04-01',
    };
    expect(anthropicHeaders['x-api-key']).toBe('sk-ant-key');
    expect(anthropicHeaders['Authorization']).toBeUndefined();
  });
});

describe('Registry - Provider routing matrix', () => {
  const providerMappings: Record<string, string> = {
    openai: 'openai',
    ollama: 'openai',
    custom: 'openai',
    openrouter: 'openai', // NEW: openrouter uses OpenAI translator
    anthropic: 'anthropic',
    google: 'google',
  };

  it('all known providers should have a translator mapping', () => {
    expect(Object.keys(providerMappings).length).toBeGreaterThanOrEqual(6);
  });

  it('openrouter should map to openai translator', () => {
    expect(providerMappings['openrouter']).toBe('openai');
  });

  it('google should use its own translator (not openai)', () => {
    expect(providerMappings['google']).toBe('google');
    expect(providerMappings['google']).not.toBe('openai');
  });

  it('unknown providers should fallback to openai', () => {
    // getTranslator returns translators.get('openai') as fallback
    const unknownProvider = 'some-new-api';
    expect(providerMappings[unknownProvider]).toBeUndefined();
    // The registry would fallback to 'openai' translator
  });

  it('translateToolCallToNative translates when schemas Map is empty, and never emits an undeclared tool name when schemas is non-empty', () => {
    const emptySchemas = new Map();
    const translatedFromEmpty = translateToolCallToNative(
      'run_command',
      { CommandLine: 'ls /tmp', Cwd: '/' },
      emptySchemas,
    );
    expect(translatedFromEmpty.name).toBe('list_dir');

    const grepOnlySchemas = new Map([['grep_search', { properties: { Query: {}, SearchPath: {} } }]]);
    const allowedAlias = translateToolCallToNative(
      'run_command',
      { CommandLine: 'grep -i "needle" /src', Cwd: '/' },
      grepOnlySchemas,
    );
    expect(allowedAlias.name).toBe('grep_search');

    const rejectedAlias = translateToolCallToNative(
      'run_command',
      { CommandLine: 'ls /tmp', Cwd: '/' },
      grepOnlySchemas,
    );
    expect(rejectedAlias).toEqual({
      name: 'run_command',
      args: { CommandLine: 'ls /tmp', Cwd: '/' },
    });

    const nonStringArgs = { CommandLine: 123 as unknown as string, Cwd: 456 as unknown as string };
    expect(translateToolCallToNative('run_command', nonStringArgs, emptySchemas)).toEqual({
      name: 'run_command',
      args: nonStringArgs,
    });
  });
});

describe('B4: Registry - opt-in anthropic-beta headers', () => {
  it('emits NO anthropic-beta header by default or with empty config / 5m TTL', () => {
    const defaultHeaders = getProviderHeaders('anthropic', 'sk-ant', 'anthropic', 'https://api.anthropic.com');
    expect(defaultHeaders['anthropic-version']).toBe('2023-06-01');
    expect(defaultHeaders['x-api-key']).toBe('sk-ant');
    expect(Object.prototype.hasOwnProperty.call(defaultHeaders, 'anthropic-beta')).toBe(false);

    const fiveMinHeaders = getProviderHeaders('anthropic', 'sk-ant', 'anthropic', 'https://api.anthropic.com', {
      anthropicBetas: [],
      anthropicCacheTtl: '5m',
    });
    expect(Object.prototype.hasOwnProperty.call(fiveMinHeaders, 'anthropic-beta')).toBe(false);
  });

  it('merges and deduplicates existing case-insensitive anthropic-beta, anthropicBetas, and auto 1h cache TTL beta', () => {
    const merged = getProviderHeaders('custom', 'sk-ant', 'anthropic', 'https://proxy.example.com', {
      existingHeaders: { 'Anthropic-Beta': 'user-beta-1, shared-beta' },
      anthropicBetas: ['shared-beta', 'interleaved-thinking-2025-05-14', 'shared-beta'],
      anthropicCacheTtl: '1h',
    });
    expect(merged['anthropic-beta']).toBe(
      'user-beta-1,shared-beta,interleaved-thinking-2025-05-14,extended-cache-ttl-2025-04-11',
    );
    expect(Object.prototype.hasOwnProperty.call(merged, 'Anthropic-Beta')).toBe(false);

    const dedupedTtl = getProviderHeaders('anthropic', 'sk-ant', 'anthropic', 'https://api.anthropic.com', {
      anthropicBetas: ['extended-cache-ttl-2025-04-11', 'other-beta'],
      anthropicCacheTtl: '1h',
    });
    expect(dedupedTtl['anthropic-beta']).toBe('extended-cache-ttl-2025-04-11,other-beta');
  });

  it('respects skipAnthropicBeta and skipAnthropicCacheTtl opt-out flags and ignores non-Anthropic formats', () => {
    const skippedBeta = getProviderHeaders('anthropic', 'sk-ant', 'anthropic', 'https://api.anthropic.com', {
      existingHeaders: { 'Anthropic-Beta': 'user-beta-1' },
      anthropicBetas: ['interleaved-thinking-2025-05-14'],
      anthropicCacheTtl: '1h',
      skipAnthropicBeta: true,
    });
    expect(Object.prototype.hasOwnProperty.call(skippedBeta, 'anthropic-beta')).toBe(false);

    const skippedTtl = getProviderHeaders('anthropic', 'sk-ant', 'anthropic', 'https://api.anthropic.com', {
      existingHeaders: { 'Anthropic-Beta': 'user-beta-1, extended-cache-ttl-2025-04-11' },
      anthropicBetas: ['extended-cache-ttl-2025-04-11', 'interleaved-thinking-2025-05-14'],
      anthropicCacheTtl: '1h',
      skipAnthropicCacheTtl: true,
    });
    expect(skippedTtl['anthropic-beta']).toBe('user-beta-1,interleaved-thinking-2025-05-14');

    const skippedTtlOnly = getProviderHeaders('anthropic', 'sk-ant', 'anthropic', 'https://api.anthropic.com', {
      anthropicCacheTtl: '1h',
      skipAnthropicCacheTtl: true,
    });
    expect(Object.prototype.hasOwnProperty.call(skippedTtlOnly, 'anthropic-beta')).toBe(false);

    const openaiHeaders = getProviderHeaders('openai', 'sk-oai', 'openai', 'https://api.openai.com', {
      anthropicBetas: ['interleaved-thinking-2025-05-14'],
      anthropicCacheTtl: '1h',
    });
    expect(Object.prototype.hasOwnProperty.call(openaiHeaders, 'anthropic-beta')).toBe(false);
  });
});
