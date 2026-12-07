import * as fs from 'node:fs';
import * as path from 'node:path';

export interface ModelCacheStats {
  hits: number;
  misses: number;
}

export interface FileFingerprint {
  mtimeMs: number;
  ctimeMs: number;
  size: number;
  ino: number;
}

export interface LoadedModelsWithMeta<T, M> {
  models: T[];
  meta: M;
  /** True only when the loader itself created or migrated the config file on disk. */
  fileMutated?: boolean;
  /** Fingerprint captured right after the loader's own write, preventing concurrent external overwrites from poisoning cache. */
  writtenFingerprint?: FileFingerprint;
}

interface CacheEntry {
  fingerprint: FileFingerprint;
  models: unknown[];
  meta?: unknown;
}

const cache = new Map<string, CacheEntry>();
let hits = 0;
let misses = 0;

function cacheKey(filename: string, includeDisabled: boolean, encryptionAvailable: boolean): string {
  return `${path.resolve(filename)}\0${includeDisabled ? '1' : '0'}\0${encryptionAvailable ? '1' : '0'}`;
}

function safeStat(filename: string): fs.Stats | undefined {
  try {
    return fs.statSync(filename);
  } catch {
    return undefined;
  }
}

function extractFingerprint(stat: fs.Stats): FileFingerprint {
  return {
    mtimeMs: stat.mtimeMs,
    ctimeMs: stat.ctimeMs,
    size: stat.size,
    ino: stat.ino,
  };
}

export function captureFileFingerprint(filename: string): FileFingerprint | undefined {
  const stat = safeStat(filename);
  return stat ? extractFingerprint(stat) : undefined;
}

function fingerprintMatches(stored: FileFingerprint, current: fs.Stats): boolean {
  return (
    stored.mtimeMs === current.mtimeMs &&
    stored.ctimeMs === current.ctimeMs &&
    stored.size === current.size &&
    stored.ino === current.ino
  );
}

/**
 * Cache parsed models alongside load metadata by verified file stat fingerprint.
 * Read-only loads only cache when beforeStat === afterStat so an external writer replacing
 * the file mid-read can never poison the cache with stale data under the new fingerprint.
 */
export function getCachedModelsWithMeta<T, M>(
  filename: string,
  includeDisabled: boolean,
  encryptionAvailable: boolean,
  loader: () => LoadedModelsWithMeta<T, M>,
): { models: T[]; meta: M } {
  const key = cacheKey(filename, includeDisabled, encryptionAvailable);
  const beforeStat = safeStat(filename);
  const existing = cache.get(key);
  if (beforeStat && existing && fingerprintMatches(existing.fingerprint, beforeStat)) {
    hits += 1;
    return { models: [...(existing.models as T[])], meta: existing.meta as M };
  }
  if (!beforeStat && existing) {
    cache.delete(key);
  }

  misses += 1;
  const loaded = loader();
  const afterStat = safeStat(filename);
  const canCacheSelfWrite =
    loaded.fileMutated === true &&
    afterStat !== undefined &&
    (!loaded.writtenFingerprint || fingerprintMatches(loaded.writtenFingerprint, afterStat));
  const canCacheReadOnly =
    loaded.fileMutated !== true &&
    beforeStat !== undefined &&
    afterStat !== undefined &&
    fingerprintMatches(extractFingerprint(beforeStat), afterStat);

  if (afterStat && (canCacheSelfWrite || canCacheReadOnly)) {
    cache.set(key, {
      fingerprint: extractFingerprint(afterStat),
      models: [...loaded.models],
      meta: loaded.meta,
    });
  } else {
    cache.delete(key);
  }
  return { models: [...loaded.models], meta: loaded.meta };
}

/** Cache parsed models by post-loader stat fingerprint, returning shallow array copies. */
export function getCachedModels<T>(
  filename: string,
  includeDisabled: boolean,
  encryptionAvailable: boolean,
  loader: () => T[],
): T[] {
  return getCachedModelsWithMeta<T, undefined>(filename, includeDisabled, encryptionAvailable, () => ({
    models: loader(),
    meta: undefined,
  })).models;
}

export function invalidateCustomModelsCache(filename?: string): void {
  if (filename === undefined) {
    cache.clear();
    return;
  }
  const prefix = `${path.resolve(filename)}\0`;
  for (const key of cache.keys()) {
    if (key.startsWith(prefix)) cache.delete(key);
  }
}

export function getCustomModelsCacheStats(): ModelCacheStats {
  return { hits, misses };
}
