export interface ModelCacheStats {
    hits: number;
    misses: number;
}
/** Cache parsed models by post-loader stat fingerprint, returning shallow array copies. */
export declare function getCachedModels<T>(filename: string, includeDisabled: boolean, encryptionAvailable: boolean, loader: () => T[]): T[];
export declare function invalidateCustomModelsCache(filename?: string): void;
export declare function getCustomModelsCacheStats(): ModelCacheStats;
//# sourceMappingURL=modelCache.d.ts.map