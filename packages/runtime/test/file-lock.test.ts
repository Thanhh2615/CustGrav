import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  acquireFileLockAsync,
  acquireFileLockSync,
  isProcessAlive,
  releaseFileLock,
  renameWithRetrySync,
  unlinkWithRetrySync,
} from '../src/vault/file-lock';

const directories: string[] = [];

function directory(): string {
  const value = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-file-lock-'));
  directories.push(value);
  return value;
}

afterEach(() => {
  for (const value of directories.splice(0)) {
    fs.rmSync(value, { recursive: true, force: true });
  }
});

describe('shared cross-process fileLock', () => {
  it('reclaims a lock owned by a dead PID in both sync and async modes', async () => {
    const dir = directory();
    const lockPath = path.join(dir, 'sync.lock');
    fs.writeFileSync(lockPath, JSON.stringify({ pid: 99999999, token: 'dead-sync', createdAt: 0 }));

    acquireFileLockSync(lockPath, 'sync-owner', { timeoutMs: 250 });
    expect(JSON.parse(fs.readFileSync(lockPath, 'utf8')).token).toBe('sync-owner');
    releaseFileLock(lockPath, 'sync-owner');
    expect(fs.existsSync(lockPath)).toBe(false);

    const asyncLockPath = path.join(dir, 'async.lock');
    fs.writeFileSync(asyncLockPath, JSON.stringify({ pid: 99999999, token: 'dead-async', createdAt: 0 }));

    await acquireFileLockAsync(asyncLockPath, 'async-owner', { timeoutMs: 250 });
    expect(JSON.parse(fs.readFileSync(asyncLockPath, 'utf8')).token).toBe('async-owner');
    releaseFileLock(asyncLockPath, 'async-owner');
    expect(fs.existsSync(asyncLockPath)).toBe(false);
  });

  it('reclaims a corrupt lockfile older than corruptGraceMs in both sync and async modes', async () => {
    const dir = directory();
    const staleDate = new Date(Date.now() - 500);

    const syncLockPath = path.join(dir, 'corrupt-sync.lock');
    fs.writeFileSync(syncLockPath, '{corrupt');
    fs.utimesSync(syncLockPath, staleDate, staleDate);

    acquireFileLockSync(syncLockPath, 'sync-recovered', { timeoutMs: 250, corruptGraceMs: 50 });
    expect(JSON.parse(fs.readFileSync(syncLockPath, 'utf8')).token).toBe('sync-recovered');
    releaseFileLock(syncLockPath, 'sync-recovered');
    expect(fs.existsSync(syncLockPath)).toBe(false);

    const asyncLockPath = path.join(dir, 'corrupt-async.lock');
    fs.writeFileSync(asyncLockPath, '{corrupt');
    fs.utimesSync(asyncLockPath, staleDate, staleDate);

    await acquireFileLockAsync(asyncLockPath, 'async-recovered', { timeoutMs: 250, corruptGraceMs: 50 });
    expect(JSON.parse(fs.readFileSync(asyncLockPath, 'utf8')).token).toBe('async-recovered');
    releaseFileLock(asyncLockPath, 'async-recovered');
    expect(fs.existsSync(asyncLockPath)).toBe(false);
  });

  it('times out without stealing when the lock is held by a live process', async () => {
    const dir = directory();
    const lockPath = path.join(dir, 'live.lock');
    const liveContent = JSON.stringify({ pid: process.pid, token: 'live-owner', createdAt: Date.now() });
    fs.writeFileSync(lockPath, liveContent);

    expect(() =>
      acquireFileLockSync(lockPath, 'contender-sync', { timeoutMs: 80, initialDelayMs: 10, maxDelayMs: 20, label: 'test' }),
    ).toThrow(/lock/i);
    expect(fs.readFileSync(lockPath, 'utf8')).toBe(liveContent);

    await expect(
      acquireFileLockAsync(lockPath, 'contender-async', {
        timeoutMs: 80,
        initialDelayMs: 10,
        maxDelayMs: 20,
        label: 'test',
      }),
    ).rejects.toThrow(/lock/i);
    expect(fs.readFileSync(lockPath, 'utf8')).toBe(liveContent);
  });

  it('does not block the event loop while acquireFileLockAsync waits on a held lock', async () => {
    const dir = directory();
    const lockPath = path.join(dir, 'nonblocking.lock');
    fs.writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: 'holder', createdAt: Date.now() }));

    let immediateTicks = 0;
    let active = true;
    const tick = () => {
      immediateTicks += 1;
      if (active) setImmediate(tick);
    };
    setImmediate(tick);

    const releaseTimer = setTimeout(() => {
      releaseFileLock(lockPath, 'holder');
    }, 60);

    try {
      await acquireFileLockAsync(lockPath, 'waiter', {
        timeoutMs: 1000,
        initialDelayMs: 10,
        maxDelayMs: 20,
      });
      expect(immediateTicks).toBeGreaterThan(0);
      releaseFileLock(lockPath, 'waiter');
    } finally {
      active = false;
      clearTimeout(releaseTimer);
    }
  });

  it('provides process liveness and atomic rename/unlink helpers', () => {
    expect(isProcessAlive(process.pid)).toBe(true);
    expect(isProcessAlive(99999999)).toBe(false);
    expect(isProcessAlive(-1)).toBe(false);

    const dir = directory();
    const src = path.join(dir, 'src.txt');
    const dst = path.join(dir, 'dst.txt');
    fs.writeFileSync(src, 'hello');
    renameWithRetrySync(src, dst);
    expect(fs.existsSync(src)).toBe(false);
    expect(fs.readFileSync(dst, 'utf8')).toBe('hello');
    unlinkWithRetrySync(dst);
    unlinkWithRetrySync(dst);
    expect(fs.existsSync(dst)).toBe(false);
  });
});
