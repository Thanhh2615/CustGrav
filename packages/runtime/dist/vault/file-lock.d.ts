export interface FileLockOptions {
    timeoutMs?: number;
    initialDelayMs?: number;
    maxDelayMs?: number;
    corruptGraceMs?: number;
    label?: string;
}
/** Check whether a PID refers to a live OS process. */
export declare function isProcessAlive(pid: number): boolean;
/** Atomically rename a file, retrying briefly on transient Windows FS contention. */
export declare function renameWithRetrySync(source: string, target: string): void;
/** Unlink a file if present, retrying briefly on transient Windows FS contention. */
export declare function unlinkWithRetrySync(target: string): void;
/** Acquire a cross-process lockfile synchronously, reclaiming dead-PID or stale corrupt locks. */
export declare function acquireFileLockSync(lockPath: string, token: string, options?: FileLockOptions): void;
/** Acquire a cross-process lockfile asynchronously without blocking the event loop while waiting. */
export declare function acquireFileLockAsync(lockPath: string, token: string, options?: FileLockOptions): Promise<void>;
/** Release a cross-process lockfile only if it is still owned by the given token. */
export declare function releaseFileLock(lockPath: string, token: string): void;
//# sourceMappingURL=file-lock.d.ts.map