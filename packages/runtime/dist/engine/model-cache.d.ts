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
export declare function captureFileFingerprint(filename: string): FileFingerprint | undefined;
/**
 * Cache parsed models alongside load metadata by verified file stat fingerprint.
 * Read-only loads only cache when beforeStat === afterStat so an external writer replacing
 * the file mid-read can never poison the cache with stale data under the new fingerprint.
 */
export declare function getCachedModelsWithMeta<T, M>(filename: string, includeDisabled: boolean, encryptionAvailable: boolean, loader: () => LoadedModelsWithMeta<T, M>): {
    models: T[];
    meta: M;
};
/** Cache parsed models by post-loader stat fingerprint, returning shallow array copies. */
export declare function getCachedModels<T>(filename: string, includeDisabled: boolean, encryptionAvailable: boolean, loader: () => T[]): T[];
export declare function invalidateCustomModelsCache(filename?: string): void;
export declare function getCustomModelsCacheStats(): ModelCacheStats;
//# sourceMappingURL=model-cache.d.ts.map