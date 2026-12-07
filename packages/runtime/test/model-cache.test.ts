import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  captureFileFingerprint,
  getCachedModels,
  getCachedModelsWithMeta,
  getCustomModelsCacheStats,
  invalidateCustomModelsCache,
} from '../src/engine/model-cache';

const directories: string[] = [];

function createTempFile(initialContent = '{"models":[]}'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-model-cache-'));
  directories.push(dir);
  const filePath = path.join(dir, 'custom_models.json');
  fs.writeFileSync(filePath, initialContent, 'utf8');
  return filePath;
}

beforeEach(() => {
  invalidateCustomModelsCache();
});

afterEach(() => {
  invalidateCustomModelsCache();
  for (const dir of directories.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('proxy model cache', () => {
  it('returns cached models without invoking loader when file stat fingerprint is unchanged', () => {
    const filePath = createTempFile('{"models":[{"name":"models/a"}]}');
    const loader = vi.fn(() => [{ name: 'models/a' }]);
    const before = getCustomModelsCacheStats();

    const first = getCachedModels(filePath, false, true, loader);
    expect(first).toEqual([{ name: 'models/a' }]);
    first.push({ name: 'models/mutated-by-caller' });

    for (let i = 0; i < 4; i++) {
      const next = getCachedModels(filePath, false, true, loader);
      expect(next).toEqual([{ name: 'models/a' }]);
    }

    const after = getCustomModelsCacheStats();
    expect(loader).toHaveBeenCalledTimes(1);
    expect(after.misses - before.misses).toBe(1);
    expect(after.hits - before.hits).toBe(4);
  });

  it('records post-loader stat fingerprint so an in-loader file migration hits cache on the next read', () => {
    const filePath = createTempFile('{"models":[{"name":"models/plain","apiKey":"secret"}]}');
    const loader = vi.fn(() => {
      fs.writeFileSync(filePath, '{"models":[{"name":"models/plain","apiKey":"enc:migrated-ciphertext"}]}', 'utf8');
      const future = new Date(Date.now() + 2000);
      fs.utimesSync(filePath, future, future);
      return {
        models: [{ name: 'models/plain', apiKey: 'secret' }],
        meta: [],
        fileMutated: true,
        writtenFingerprint: captureFileFingerprint(filePath),
      };
    });
    const before = getCustomModelsCacheStats();

    const first = getCachedModelsWithMeta(filePath, false, true, loader).models;
    const second = getCachedModelsWithMeta(filePath, false, true, loader).models;

    const after = getCustomModelsCacheStats();
    expect(first).toEqual([{ name: 'models/plain', apiKey: 'secret' }]);
    expect(second).toEqual([{ name: 'models/plain', apiKey: 'secret' }]);
    expect(loader).toHaveBeenCalledTimes(1);
    expect(after.misses - before.misses).toBe(1);
    expect(after.hits - before.hits).toBe(1);
  });

  it('invalidates automatically when filename mtimeMs or size changes, and isolates includeDisabled/encryptionAvailable keys', () => {
    const filePath = createTempFile('{"models":[{"name":"models/v1"}]}');
    let version = 1;
    const loader = vi.fn((includeDisabled: boolean, encryptionAvailable: boolean) => [
      { name: `models/v${version}`, includeDisabled, encryptionAvailable },
    ]);
    const before = getCustomModelsCacheStats();

    expect(getCachedModels(filePath, false, false, () => loader(false, false))).toEqual([
      { name: 'models/v1', includeDisabled: false, encryptionAvailable: false },
    ]);
    expect(getCachedModels(filePath, true, false, () => loader(true, false))).toEqual([
      { name: 'models/v1', includeDisabled: true, encryptionAvailable: false },
    ]);
    expect(getCachedModels(filePath, false, true, () => loader(false, true))).toEqual([
      { name: 'models/v1', includeDisabled: false, encryptionAvailable: true },
    ]);
    // Hits for previously populated isolated keys
    expect(getCachedModels(filePath, false, false, () => loader(false, false))).toEqual([
      { name: 'models/v1', includeDisabled: false, encryptionAvailable: false },
    ]);
    expect(getCachedModels(filePath, true, false, () => loader(true, false))).toEqual([
      { name: 'models/v1', includeDisabled: true, encryptionAvailable: false },
    ]);
    expect(loader).toHaveBeenCalledTimes(3);

    // Mutate file size & mtime -> automatic invalidation
    version = 2;
    fs.writeFileSync(filePath, '{"models":[{"name":"models/v2","extra":"size-changed"}]}', 'utf8');
    const updatedTime = new Date(Date.now() + 5000);
    fs.utimesSync(filePath, updatedTime, updatedTime);

    expect(getCachedModels(filePath, false, false, () => loader(false, false))).toEqual([
      { name: 'models/v2', includeDisabled: false, encryptionAvailable: false },
    ]);
    expect(loader).toHaveBeenCalledTimes(4);

    // Explicit invalidation for this filename clears its entries
    version = 3;
    invalidateCustomModelsCache(filePath);
    expect(getCachedModels(filePath, false, false, () => loader(false, false))).toEqual([
      { name: 'models/v3', includeDisabled: false, encryptionAvailable: false },
    ]);
    expect(loader).toHaveBeenCalledTimes(5);

    const after = getCustomModelsCacheStats();
    expect(after.misses - before.misses).toBe(5);
    expect(after.hits - before.hits).toBe(2);
  });

  it('handles missing files without throwing and without caching stale entries', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-model-cache-missing-'));
    directories.push(dir);
    const missingPath = path.join(dir, 'does_not_exist.json');
    const loader = vi.fn(() => [{ name: 'models/in-memory' }]);

    expect(getCachedModels(missingPath, false, false, loader)).toEqual([{ name: 'models/in-memory' }]);
    expect(getCachedModels(missingPath, false, false, loader)).toEqual([{ name: 'models/in-memory' }]);
    expect(loader).toHaveBeenCalledTimes(2);
  });

  it('does not cache stale models under a newer fingerprint when another process replaces the file during a read-only load', () => {
    const filePath = createTempFile('{"models":[{"name":"models/v1"}]}');
    const first = getCachedModelsWithMeta(filePath, false, true, () => {
      // Simulate loader reading v1 while another process replaces the file with v2 before loader returns.
      const snapshot = [{ name: 'models/v1' }];
      fs.writeFileSync(filePath, '{"models":[{"name":"models/v2","updated":true}]}', 'utf8');
      const future = new Date(Date.now() + 4000);
      fs.utimesSync(filePath, future, future);
      return { models: snapshot, meta: ['stale-diag'] };
    });
    expect(first.models).toEqual([{ name: 'models/v1' }]);

    const freshLoader = vi.fn(() => {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as { models: Array<{ name: string }> };
      return { models: parsed.models, meta: [] as string[] };
    });
    const second = getCachedModelsWithMeta(filePath, false, true, freshLoader);
    expect(freshLoader).toHaveBeenCalledTimes(1);
    expect(second.models).toEqual([{ name: 'models/v2', updated: true }]);
    expect(second.meta).toEqual([]);
  });
});
