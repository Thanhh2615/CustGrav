import { afterEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { isApiFormat, resolveApiFormat, VALID_API_FORMATS } from '../src/catalog/providers';
import { ModelStore } from '../src/vault/model-store';
import { buildCustomModelCatalogEntries } from '../src/catalog/catalog-manifest';

vi.mock('electron-log', () => ({ default: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

const directories: string[] = [];

const codec = {
  encryptString: (value: string) => `enc:${Buffer.from(value).toString('base64')}`,
  decryptString: (value: string) =>
    value.startsWith('enc:') ? Buffer.from(value.slice(4), 'base64').toString() : value,
};

function makeDir(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'agy-providers-format-')));
  directories.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of directories.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('providers apiFormat whitelist and legacy defaults', () => {
  it('isApiFormat accepts all four supported ApiFormat values including openai-responses', () => {
    expect(VALID_API_FORMATS).toEqual(['openai', 'openai-responses', 'anthropic', 'google']);
    for (const fmt of ['openai', 'openai-responses', 'anthropic', 'google']) {
      expect(isApiFormat(fmt)).toBe(true);
    }
    expect(isApiFormat('unknown')).toBe(false);
    expect(isApiFormat('')).toBe(false);
    expect(isApiFormat(undefined)).toBe(false);
    expect(isApiFormat(123)).toBe(false);
  });

  it('preserves legacy resolveApiFormat anthropic defaults when override is absent', () => {
    for (const legacyProvider of ['deepseek', 'kimi', 'fireworks', 'lmstudio', 'llamacpp']) {
      expect(resolveApiFormat(legacyProvider)).toBe('anthropic');
      expect(resolveApiFormat(legacyProvider, 'openai-responses')).toBe('openai-responses');
    }
  });

  it('preserves openai-responses in ModelStore.setReasoningEffort (sync & async) and buildCustomModelCatalogEntries', async () => {
    const dir = makeDir();
    const store = new ModelStore(path.join(dir, 'custom_models.json'), codec);
    const entry = {
      name: 'models/o3-responses',
      displayName: 'o3 Responses',
      provider: 'openai',
      apiFormat: 'openai-responses' as const,
      apiUrl: 'https://api.openai.com/v1/responses',
      externalModelName: 'o3',
      apiKey: 'sk-test-key',
      supportsThinking: true,
      thinkingBudget: 4096,
    };
    store.save(entry);

    const target = {
      name: entry.name,
      provider: entry.provider,
      apiUrl: entry.apiUrl,
      externalModelName: entry.externalModelName,
      apiFormat: 'openai-responses' as const,
    };

    store.setReasoningEffort(target, 'high');
    expect(store.list()[0].reasoningEffort).toBe('high');
    expect(store.list()[0].apiFormat).toBe('openai-responses');
    expect(store.list()[0].thinkingBudget).toBeUndefined();

    // Seed stale thinkingBudget again to prove setReasoningEffortAsync also strips it.
    store.save({ ...entry, thinkingBudget: 8192 });
    await store.setReasoningEffortAsync(target, 'medium');
    expect(store.list()[0].reasoningEffort).toBe('medium');
    expect(store.list()[0].apiFormat).toBe('openai-responses');
    expect(store.list()[0].thinkingBudget).toBeUndefined();

    const catalogEntries = buildCustomModelCatalogEntries([entry]);
    expect(catalogEntries).toHaveLength(1);
    expect(catalogEntries[0].apiFormat).toBe('openai-responses');
  });
});
