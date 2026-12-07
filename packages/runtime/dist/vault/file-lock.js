"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.isProcessAlive = isProcessAlive;
exports.renameWithRetrySync = renameWithRetrySync;
exports.unlinkWithRetrySync = unlinkWithRetrySync;
exports.acquireFileLockSync = acquireFileLockSync;
exports.acquireFileLockAsync = acquireFileLockAsync;
exports.releaseFileLock = releaseFileLock;
const fs = __importStar(require("node:fs"));
const path = __importStar(require("node:path"));
const node_crypto_1 = require("node:crypto");
const promises_1 = require("node:timers/promises");
const TRANSIENT_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);
const DEFAULT_TIMEOUT_MS = 3000;
const DEFAULT_INITIAL_DELAY_MS = 10;
const DEFAULT_MAX_DELAY_MS = 100;
const DEFAULT_CORRUPT_GRACE_MS = 1000;
function sleepSync(milliseconds) {
    try {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
    }
    catch {
        const until = Date.now() + milliseconds;
        while (Date.now() < until) {
            // Fallback busy-wait if SharedArrayBuffer is unavailable.
        }
    }
}
function isTransientFsError(error) {
    const code = error?.code;
    return typeof code === 'string' && TRANSIENT_FS_CODES.has(code);
}
/** Check whether a PID refers to a live OS process. */
function isProcessAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0)
        return false;
    try {
        process.kill(pid, 0);
        return true;
    }
    catch (error) {
        return error.code !== 'ESRCH';
    }
}
/** Atomically rename a file, retrying briefly on transient Windows FS contention. */
function renameWithRetrySync(source, target) {
    for (let attempt = 0;; attempt++) {
        try {
            fs.renameSync(source, target);
            return;
        }
        catch (error) {
            if (!isTransientFsError(error) || attempt >= 11)
                throw error;
            sleepSync(Math.min(5 + attempt * 5, 60));
        }
    }
}
/** Unlink a file if present, retrying briefly on transient Windows FS contention. */
function unlinkWithRetrySync(target) {
    for (let attempt = 0;; attempt++) {
        try {
            fs.unlinkSync(target);
            return;
        }
        catch (error) {
            if (error.code === 'ENOENT')
                return;
            if (!isTransientFsError(error) || attempt >= 11)
                throw error;
            sleepSync(Math.min(5 + attempt * 5, 60));
        }
    }
}
function readLockRecord(lockPath) {
    try {
        const parsed = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        if (parsed && typeof parsed.pid === 'number' && typeof parsed.token === 'string') {
            return { pid: parsed.pid, token: parsed.token, createdAt: Number(parsed.createdAt) || 0 };
        }
    }
    catch {
        // A lock being written can be observed mid-flight; treat it as held, not stolen.
    }
    return undefined;
}
function reclaimLockFileAtomically(lockPath) {
    const claimed = `${lockPath}.${(0, node_crypto_1.randomUUID)()}.reclaim`;
    try {
        fs.renameSync(lockPath, claimed);
        unlinkWithRetrySync(claimed);
        return true;
    }
    catch (error) {
        return error.code === 'ENOENT';
    }
}
function acquireReclaimGuard(lockPath, corruptGraceMs) {
    const guardPath = `${lockPath}.reclaiming`;
    const guardToken = (0, node_crypto_1.randomUUID)();
    try {
        writeLockFile(guardPath, guardToken);
        return { guardPath, guardToken };
    }
    catch (error) {
        if (error.code !== 'EEXIST')
            return undefined;
        // Another reclaimer owns the guard. Clean up only if clearly orphaned (dead PID or expired corrupt guard).
        const existing = readLockRecord(guardPath);
        if (existing) {
            if (isProcessAlive(existing.pid))
                return undefined;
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
        }
        catch {
            // Guard disappeared concurrently; caller will retry.
        }
        return undefined;
    }
}
function reclaimDeadLock(lockPath, corruptGraceMs) {
    const observed = readLockRecord(lockPath);
    if (!observed) {
        let firstStat;
        try {
            firstStat = fs.statSync(lockPath);
            if (Date.now() - firstStat.mtimeMs < corruptGraceMs)
                return false;
            if (readLockRecord(lockPath))
                return false;
        }
        catch (error) {
            return error.code === 'ENOENT';
        }
        const guard = acquireReclaimGuard(lockPath, corruptGraceMs);
        if (!guard)
            return false;
        try {
            if (readLockRecord(lockPath))
                return false;
            const secondStat = fs.statSync(lockPath);
            if (secondStat.mtimeMs !== firstStat.mtimeMs ||
                secondStat.size !== firstStat.size ||
                secondStat.ino !== firstStat.ino) {
                return false;
            }
            return reclaimLockFileAtomically(lockPath);
        }
        catch (error) {
            return error.code === 'ENOENT';
        }
        finally {
            releaseFileLock(guard.guardPath, guard.guardToken);
        }
    }
    if (isProcessAlive(observed.pid))
        return false;
    const guard = acquireReclaimGuard(lockPath, corruptGraceMs);
    if (!guard)
        return false;
    try {
        // Re-confirm inside the serialized reclaim guard so a competing writer's live lock can never be stolen.
        const confirmed = readLockRecord(lockPath);
        if (!confirmed || confirmed.token !== observed.token || isProcessAlive(confirmed.pid))
            return false;
        return reclaimLockFileAtomically(lockPath);
    }
    finally {
        releaseFileLock(guard.guardPath, guard.guardToken);
    }
}
function writeLockFile(lockPath, token) {
    const fd = fs.openSync(lockPath, 'wx', 0o600);
    let initialized = false;
    try {
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, createdAt: Date.now() }));
        fs.fsyncSync(fd);
        initialized = true;
    }
    finally {
        fs.closeSync(fd);
        if (!initialized) {
            try {
                unlinkWithRetrySync(lockPath);
            }
            catch {
                // Best-effort cleanup of half-initialized lockfile.
            }
        }
    }
}
function normalizeOptions(options) {
    return {
        timeoutMs: options?.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        initialDelayMs: options?.initialDelayMs ?? DEFAULT_INITIAL_DELAY_MS,
        maxDelayMs: options?.maxDelayMs ?? DEFAULT_MAX_DELAY_MS,
        corruptGraceMs: options?.corruptGraceMs ?? DEFAULT_CORRUPT_GRACE_MS,
        label: options?.label ?? 'file',
    };
}
function timeoutError(label) {
    return new Error(`Timed out waiting for the ${label} lock (held by another process)`);
}
/** Acquire a cross-process lockfile synchronously, reclaiming dead-PID or stale corrupt locks. */
function acquireFileLockSync(lockPath, token, options) {
    const config = normalizeOptions(options);
    fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });
    const deadline = Date.now() + config.timeoutMs;
    let delay = config.initialDelayMs;
    for (;;) {
        try {
            writeLockFile(lockPath, token);
            return;
        }
        catch (error) {
            if (error.code !== 'EEXIST')
                throw error;
            if (reclaimDeadLock(lockPath, config.corruptGraceMs))
                continue;
            if (Date.now() >= deadline)
                throw timeoutError(config.label);
            sleepSync(delay);
            delay = Math.min(delay + config.initialDelayMs, config.maxDelayMs);
        }
    }
}
/** Acquire a cross-process lockfile asynchronously without blocking the event loop while waiting. */
async function acquireFileLockAsync(lockPath, token, options) {
    const config = normalizeOptions(options);
    fs.mkdirSync(path.dirname(lockPath), { recursive: true, mode: 0o700 });
    const deadline = Date.now() + config.timeoutMs;
    let delay = config.initialDelayMs;
    for (;;) {
        try {
            writeLockFile(lockPath, token);
            return;
        }
        catch (error) {
            if (error.code !== 'EEXIST')
                throw error;
            if (reclaimDeadLock(lockPath, config.corruptGraceMs))
                continue;
            if (Date.now() >= deadline)
                throw timeoutError(config.label);
            await (0, promises_1.setTimeout)(delay);
            delay = Math.min(delay + config.initialDelayMs, config.maxDelayMs);
        }
    }
}
/** Release a cross-process lockfile only if it is still owned by the given token. */
function releaseFileLock(lockPath, token) {
    const record = readLockRecord(lockPath);
    if (!record || record.token !== token)
        return;
    try {
        unlinkWithRetrySync(lockPath);
    }
    catch {
        // Unlock is best-effort; a dead owner is reclaimed by the next writer.
    }
}
//# sourceMappingURL=file-lock.js.map