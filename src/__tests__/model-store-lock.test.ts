import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fsMock = vi.hoisted(() => ({
  renameFailures: 0,
  renameCalls: 0,
  fsyncCalls: 0,
  onAfterReadFileSync: undefined as ((target: string, count: number) => void) | undefined,
  readCounts: new Map<string, number>(),
}));

const promisesMock = vi.hoisted(() => ({
  renameFailures: 0,
  renameCalls: 0,
}));

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return {
    ...actual,
    fsyncSync: (...args: Parameters<typeof actual.fsyncSync>) => {
      fsMock.fsyncCalls += 1;
      return actual.fsyncSync(...args);
    },
    readFileSync: ((...args: Parameters<typeof actual.readFileSync>) => {
      const result = actual.readFileSync(...args);
      if (fsMock.onAfterReadFileSync && typeof args[0] === 'string') {
        const next = (fsMock.readCounts.get(args[0]) ?? 0) + 1;
        fsMock.readCounts.set(args[0], next);
        fsMock.onAfterReadFileSync(args[0], next);
      }
      return result;
    }) as typeof actual.readFileSync,
    renameSync: (...args: Parameters<typeof actual.renameSync>) => {
      fsMock.renameCalls += 1;
      if (fsMock.renameFailures > 0) {
        fsMock.renameFailures -= 1;
        const error = new Error('transient rename failure') as NodeJS.ErrnoException;
        error.code = 'EBUSY';
        throw error;
      }
      return actual.renameSync(...args);
    },
  };
});

vi.mock('fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('fs/promises')>();
  return {
    ...actual,
    rename: async (...args: Parameters<typeof actual.rename>) => {
      promisesMock.renameCalls += 1;
      if (promisesMock.renameFailures > 0) {
        promisesMock.renameFailures -= 1;
        const error = new Error('transient rename failure') as NodeJS.ErrnoException;
        error.code = 'EPERM';
        throw error;
      }
      return actual.rename(...args);
    },
  };
});

vi.mock('electron', () => ({ BrowserWindow: { getAllWindows: () => [] } }));

import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { ModelStore, writeJsonAtomic } from '../modelStore';
import { acquireFileLockSync, releaseFileLock } from '../fileLock';
import { StorageManager } from '../storage';

const directories: string[] = [];

function directory(): string {
  const value = fs.mkdtempSync(path.join(os.tmpdir(), 'model-store-lock-'));
  directories.push(value);
  return value;
}

const codec = {
  encryptString: (value: string) => `test:${Buffer.from(value).toString('base64')}`,
  decryptString: (value: string) =>
    value.startsWith('test:') ? Buffer.from(value.slice(5), 'base64').toString() : value,
};

const entry = {
  name: 'models/lock-test',
  provider: 'openai',
  apiUrl: 'https://example.test/v1',
  externalModelName: 'test',
  apiKey: 'private-key',
};

beforeEach(() => {
  fsMock.renameFailures = 0;
  fsMock.renameCalls = 0;
  fsMock.fsyncCalls = 0;
  promisesMock.renameFailures = 0;
  promisesMock.renameCalls = 0;
});

afterEach(() => {
  for (const value of directories.splice(0)) fs.rmSync(value, { recursive: true, force: true });
});

describe('atomic model store writes', () => {
  it('fsyncs the temporary file and retries transient Windows rename failures without leaving temp files', () => {
    const root = directory();
    const filename = path.join(root, 'custom_models.json');
    fsMock.renameFailures = 3;
    writeJsonAtomic(filename, { models: [entry] });
    expect(fsMock.fsyncCalls).toBeGreaterThanOrEqual(1);
    expect(fsMock.renameCalls).toBeGreaterThanOrEqual(4);
    expect(JSON.parse(fs.readFileSync(filename, 'utf8'))).toEqual({ models: [entry] });
    expect(fs.readdirSync(root).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('removes the temporary file when the rename never succeeds', () => {
    const root = directory();
    const filename = path.join(root, 'custom_models.json');
    fsMock.renameFailures = 100;
    expect(() => writeJsonAtomic(filename, { models: [] })).toThrow(/transient rename failure/);
    expect(fs.readdirSync(root).some((name) => name.endsWith('.tmp'))).toBe(false);
  });
});

describe('cross-process model store lockfile', () => {
  it('reclaims an empty or corrupted stale lockfile after the grace window', () => {
    const root = directory();
    const filename = path.join(root, 'custom_models.json');
    const lockPath = `${filename}.lock`;
    fs.writeFileSync(lockPath, '');
    const staleDate = new Date(Date.now() - 5000);
    fs.utimesSync(lockPath, staleDate, staleDate);

    const store = new ModelStore(filename, codec);
    store.save(entry);
    expect(store.read()).toHaveLength(1);
    expect(fs.existsSync(lockPath)).toBe(false);
  });
  it('reclaims a lock owned by a dead process exactly once', () => {
    const root = directory();
    const filename = path.join(root, 'custom_models.json');
    fs.writeFileSync(
      `${filename}.lock`,
      JSON.stringify({ pid: 2_147_483_647, token: 'dead-owner', createdAt: Date.now() }),
    );
    const store = new ModelStore(filename, codec);
    store.save(entry);
    expect(store.read()).toHaveLength(1);
    expect(fs.existsSync(`${filename}.lock`)).toBe(false);
  });

  it('never steals a lock owned by a live process and reports the wait timeout', () => {
    const root = directory();
    const filename = path.join(root, 'custom_models.json');
    const lock = JSON.stringify({ pid: process.pid, token: 'live-owner', createdAt: Date.now() });
    fs.writeFileSync(`${filename}.lock`, lock);
    const store = new ModelStore(filename, codec);
    expect(() => store.save(entry)).toThrow(/lock/i);
    expect(fs.readFileSync(`${filename}.lock`, 'utf8')).toBe(lock);
    expect(fs.existsSync(filename)).toBe(false);
  }, 10_000);

  it('waits on a cross-process lock in saveAsync without blocking the event loop', async () => {
    const root = directory();
    const filename = path.join(root, 'custom_models.json');
    const lockPath = `${filename}.lock`;
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: 'async-holder', createdAt: Date.now() }));
    const store = new ModelStore(filename, codec);

    let immediateTicks = 0;
    let released = false;
    const tickLoop = () => {
      immediateTicks += 1;
      if (!released && immediateTicks < 10) setImmediate(tickLoop);
    };
    setImmediate(tickLoop);

    const savePromise = store.saveAsync(entry);
    try {
      await new Promise((resolve) => setTimeout(resolve, 60));
      expect(immediateTicks).toBeGreaterThanOrEqual(2);
    } finally {
      released = true;
      if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
    }
    await savePromise;
    expect(store.read()).toHaveLength(1);
    expect(fs.existsSync(lockPath)).toBe(false);
  }, 10_000);

  it('never steals a live lock acquired by a competing reclaimer before the reclaim guard is entered', () => {
    const root = directory();
    const lockPath = path.join(root, 'custom_models.json.lock');
    fs.writeFileSync(
      lockPath,
      JSON.stringify({ pid: 99999999, token: 'dead-token', createdAt: Date.now() - 10_000 }),
    );
    let swapped = false;
    fsMock.readCounts.clear();
    fsMock.onAfterReadFileSync = (target, count) => {
      // Simulate Writer A winning the reclaim guard, reclaiming dead-token, and creating a fresh live lock
      // right after Writer B's initial dead-PID observation (1st read), before Writer B enters .reclaiming.
      if (!swapped && target === lockPath && count === 1) {
        swapped = true;
        fs.writeFileSync(
          lockPath,
          JSON.stringify({ pid: process.pid, token: 'writer-a-live', createdAt: Date.now() }),
        );
      }
    };
    try {
      expect(() =>
        acquireFileLockSync(lockPath, 'writer-b', {
          timeoutMs: 180,
          initialDelayMs: 15,
          maxDelayMs: 40,
          label: 'race-test',
        }),
      ).toThrow(/Timed out waiting for the race-test lock/);
      expect(swapped).toBe(true);
      const surviving = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as { pid: number; token: string };
      expect(surviving.pid).toBe(process.pid);
      expect(surviving.token).toBe('writer-a-live');
    } finally {
      fsMock.onAfterReadFileSync = undefined;
      fsMock.readCounts.clear();
      releaseFileLock(lockPath, 'writer-a-live');
    }
  });

  it('refuses to reclaim a dead lock while another live process holds the .reclaiming guard', () => {
    const root = directory();
    const lockPath = path.join(root, 'custom_models.json.lock');
    const guardPath = `${lockPath}.reclaiming`;
    const deadPayload = JSON.stringify({ pid: 99999999, token: 'dead-token', createdAt: Date.now() - 10_000 });
    const guardPayload = JSON.stringify({ pid: process.pid, token: 'active-reclaimer', createdAt: Date.now() });
    fs.writeFileSync(lockPath, deadPayload);
    fs.writeFileSync(guardPath, guardPayload);
    try {
      expect(() =>
        acquireFileLockSync(lockPath, 'writer-b', {
          timeoutMs: 150,
          initialDelayMs: 15,
          maxDelayMs: 40,
          label: 'reclaim-guard-test',
        }),
      ).toThrow(/Timed out waiting for the reclaim-guard-test lock/);
      expect(fs.readFileSync(lockPath, 'utf8')).toBe(deadPayload);
      expect(fs.readFileSync(guardPath, 'utf8')).toBe(guardPayload);
    } finally {
      releaseFileLock(guardPath, 'active-reclaimer');
      if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
    }
  });
});

describe('encrypted header prefix guard', () => {
  it.each(['enc:foreign', 'local-gcm:foreign', 'fallback:Zm9yZWlnbg==', 'DECRYPTION_FAILED:opaque'])(
    'rejects the machine-bound apiKey prefix %s for a new model',
    (apiKey) => {
      const store = new ModelStore(path.join(directory(), 'custom_models.json'), codec);
      expect(() => store.save({ ...entry, apiKey })).toThrow(/fresh key|cannot be imported/);
    },
  );

  it.each(['enc:foreign', 'local-gcm:foreign', 'fallback:Zm9yZWlnbg==', 'DECRYPTION_FAILED:opaque'])(
    'rejects the machine-bound custom header value %s for a new model',
    (value) => {
      const store = new ModelStore(path.join(directory(), 'custom_models.json'), codec);
      expect(() => store.save({ ...entry, customHeaders: { 'X-Test': value } })).toThrow(
        /fresh|machine-encrypted/,
      );
    },
  );
});

describe('serialized atomic app storage writes', () => {
  it('does not lose concurrent read-modify-write updates', async () => {
    const root = directory();
    const storage = new StorageManager(path.join(root, 'app_storage.json'));
    await Promise.all(
      Array.from({ length: 20 }, (_, index) => storage.updateItems({ [`key-${index}`]: String(index) })),
    );
    const items = await storage.getRawItems();
    expect(Object.keys(items)).toHaveLength(20);
    expect(items['key-19']).toBe('19');
  });

  it('writes through a temporary file with rename retry and leaves no temp files', async () => {
    const root = directory();
    const storage = new StorageManager(path.join(root, 'app_storage.json'));
    promisesMock.renameFailures = 2;
    await storage.updateItems({ first: 'one' });
    await storage.updateItems({ second: 'two' });
    expect(promisesMock.renameCalls).toBeGreaterThanOrEqual(3);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'app_storage.json'), 'utf8'))).toEqual({
      first: 'one',
      second: 'two',
    });
    expect(fs.readdirSync(root).some((name) => name.endsWith('.tmp'))).toBe(false);
  });
});
