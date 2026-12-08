import * as fs from 'node:fs';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delayAsync } from 'node:timers/promises';

export interface FileLockOptions {
  timeoutMs?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  corruptGraceMs?: number;
  label?: string;
}

interface LockRecord {
  pid: number;
  token: string;
  createdAt: number;
}

const TRANSIENT_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const DEFAULT_TIMEOUT_MS = 3000;
const DEFAULT_INITIAL_DELAY_MS = 10;
const DEFAULT_MAX_DELAY_MS = 100;
const DEFAULT_CORRUPT_GRACE_MS = 1000;

function sleepSync(milliseconds: number): void {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
  } catch {
    const until = Date.now() + milliseconds;
    while (Date.now() < until) {
      // Fallback busy-wait if SharedArrayBuffer is unavailable.
    }
  }
}

function isTransientFsError(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  return typeof code === 'string' && TRANSIENT_FS_CODES.has(code);
}

/** Check whether a PID refers to a live OS process. */
export function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

/** Atomically rename a file, retrying briefly on transient Windows FS contention. */
export function renameWithRetrySync(source: string, target: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(source, target);
      return;
    } catch (error) {
      if (!isTransientFsError(error) || attempt >= 11) throw error;
      sleepSync(Math.min(5 + attempt * 5, 60));
    }
  }
}

/** Unlink a file if present, retrying briefly on transient Windows FS contention. */
export function unlinkWithRetrySync(target: string): void {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.unlinkSync(target);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      if (!isTransientFsError(error) || attempt >= 11) throw error;
      sleepSync(Math.min(5 + attempt * 5, 60));
    }
  }
}

function readLockRecord(lockPath: string): LockRecord | undefined {
  try {
    const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8')) as Partial<LockRecord> | null;
    if (parsed && typeof parsed.pid === 'number' && typeof parsed.token === 'string') {
      return { pid: parsed.pid, token: parsed.token, createdAt: Number(parsed.createdAt) || 0 };
    }
  } catch {
    // A lock being written can be observed mid-flight; treat it as held, not stolen.
  }
  return undefined;
}

function reclaimLockFileAtomically(lockPath: string): boolean {
  const claimed = `${lockPath}.${randomUUID()}.reclaim`;
  try {
    fs.renameSync(lockPath, claimed);
    unlinkWithRetrySync(claimed);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT';
  }
}

function acquireReclaimGuard(
  lockPath: string,
  corruptGraceMs: number,
): { guardPath: string; guardToken: string } | undefined {
  const guardPath = `${lockPath}.reclaiming`;
  const guardToken = randomUUID();
  try {
    writeLockFile(guardPath, guardToken);
    return { guardPath, guardToken };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') return undefined;
    // Another reclaimer owns the guard. Clean up only if clearly orphaned (dead PID or expired corrupt guard).
    const existing = readLockRecord(guardPath);
    if (existing) {
      if (isProcessAlive(existing.pid)) return undefined;
      const recheck = readLockRecord(guardPath);
      if (recheck && recheck.token === existing.token && !isProcessAlive(recheck.pid)) {
        reclaimLockFileAtomically(guardPath);
      }
      return undefined;
    }
    try {
      const stat = fs.statSync(guardPath);
      if (Date.now() - stat.mtimeMs >= corruptGraceMs && !readLockRecord(guardPath)) {
        reclaimLockFileAtomically(guardPath);
      }
    } catch {
      // Guard disappeared concurrently; caller will retry.
    }
    return undefined;
  }
}

function reclaimDeadLock(lockPath: string, corruptGraceMs: number): boolean {
  const observed = readLockRecord(lockPath);
  if (!observed) {
    let firstStat: fs.Stats;
    try {
      firstStat = fs.statSync(lockPath);
      if (Date.now() - firstStat.mtimeMs < corruptGraceMs) return false;
      if (readLockRecord(lockPath)) return false;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT';
    }
    const guard = acquireReclaimGuard(lockPath, corruptGraceMs);
    if (!guard) return false;
    try {
      if (readLockRecord(lockPath)) return false;
      const secondStat = fs.statSync(lockPath);
      if (
        secondStat.mtimeMs !== firstStat.mtimeMs ||
        secondStat.size !== firstStat.size ||
        secondStat.ino !== firstStat.ino
      ) {
        return false;
      }
      return reclaimLockFileAtomically(lockPath);
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'ENOENT';
    } finally {
      releaseFileLock(guard.guardPath, guard.guardToken);
    }
  }
  if (isProcessAlive(observed.pid)) return false;
  const guard = acquireReclaimGuard(lockPath, corruptGraceMs);
  if (!guard) return false;
  try {
    // Re-confirm inside the serialized reclaim guard so a competing writer's live lock can never be stolen.
    const confirmed = readLockRecord(lockPath);
    if (!confirmed || confirmed.token !== observed.token || isProcessAlive(confirmed.pid)) return false;
    return reclaimLockFileAtomically(lockPath);
  } finally {
    releaseFileLock(guard.guardPath, guard.guardToken);
  }
}

function writeLockFile(lockPath: string, token: string): void {
  const fd = fs.openSync(lockPath, 'wx', 0o600);
  let initialized = false;
  try {
    fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, createdAt: Date.now() }));
    fs.fsyncSync(fd);
    initialized = true;
  } finally {
    fs.closeSync(fd);
    if (!initialized) {
      try {
        unlinkWithRetrySync(lockPath);
      } catch {
        // Best-effort cleanup of half-initialized lockfile.
      }
    }
  }
}

function normalizeOptions(options?: FileLockOptions) {
  return {
    timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    initialDelayMs: options?.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS,
    maxDelayMs: options?.maxDelayMs ?? DEFAULT_MAX_DELAY_MS,
    corruptGraceMs: options?.corruptGraceMs ?? DEFAULT_CORRUPT_GRACE_MS,
    label: options?.label ?? 'file',
  };
}

function timeoutError(label: string): Error {
  return new Error(`Timed out waiting for the ${label} lock (held by another process)`);
}

/** Acquire a cross-process lockfile synchronously, reclaiming dead-PID or stale corrupt locks. */
export function acquireFileLockSync(lockPath: string, token: string, options?: FileLockOptions): void {
  const config = normalizeOptions(options);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + config.timeoutMs;
  let delay = config.initialDelayMs;
  for (;;) {
    try {
      writeLockFile(lockPath, token);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (reclaimDeadLock(lockPath, config.corruptGraceMs)) continue;
      if (Date.now() >= deadline) throw timeoutError(config.label);
      sleepSync(delay);
      delay = Math.min(delay + config.initialDelayMs, config.maxDelayMs);
    }
  }
}

/** Acquire a cross-process lockfile asynchronously without blocking the event loop while waiting. */
export async function acquireFileLockAsync(lockPath: string, token: string, options?: FileLockOptions): Promise<void> {
  const config = normalizeOptions(options);
  fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });
  const deadline = Date.now() + config.timeoutMs;
  let delay = config.initialDelayMs;
  for (;;) {
    try {
      writeLockFile(lockPath, token);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      if (reclaimDeadLock(lockPath, config.corruptGraceMs)) continue;
      if (Date.now() >= deadline) throw timeoutError(config.label);
      await delayAsync(delay);
      delay = Math.min(delay + config.initialDelayMs, config.maxDelayMs);
    }
  }
}

/** Release a cross-process lockfile only if it is still owned by the given token. */
export function releaseFileLock(lockPath: string, token: string): void {
  const record = readLockRecord(lockPath);
  if (!record || record.token !== token) return;
  try {
    unlinkWithRetrySync(lockPath);
  } catch {
    // Unlock is best-effort; a dead owner is reclaimed by the next writer.
  }
}
