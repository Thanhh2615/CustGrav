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
exports.captureFileFingerprint = captureFileFingerprint;
exports.getCachedModelsWithMeta = getCachedModelsWithMeta;
exports.getCachedModels = getCachedModels;
exports.invalidateCustomModelsCache = invalidateCustomModelsCache;
exports.getCustomModelsCacheStats = getCustomModelsCacheStats;
const fs = __importStar(require("node:fs"));
const path = __importStar(require("node:path"));
const cache = new Map();
let hits = 0;
let misses = 0;
function cacheKey(filename, includeDisabled, encryptionAvailable) {
    return `${path.resolve(filename)}\0${includeDisabled ? '1' : '0'}\0${encryptionAvailable ? '1' : '0'}`;
}
function safeStat(filename) {
    try {
        return fs.statSync(filename);
    }
    catch {
        return undefined;
    }
}
function extractFingerprint(stat) {
    return {
        mtimeMs: stat.mtimeMs,
        ctimeMs: stat.ctimeMs,
        size: stat.size,
        ino: stat.ino,
    };
}
function captureFileFingerprint(filename) {
    const stat = safeStat(filename);
    return stat ? extractFingerprint(stat) : undefined;
}
function fingerprintMatches(stored, current) {
    return (stored.mtimeMs === current.mtimeMs &&
        stored.ctimeMs === current.ctimeMs &&
        stored.size === current.size &&
        stored.ino === current.ino);
}
/**
 * Cache parsed models alongside load metadata by verified file stat fingerprint.
 * Read-only loads only cache when beforeStat === afterStat so an external writer replacing
 * the file mid-read can never poison the cache with stale data under the new fingerprint.
 */
function getCachedModelsWithMeta(filename, includeDisabled, encryptionAvailable, loader) {
    const key = cacheKey(filename, includeDisabled, encryptionAvailable);
    const beforeStat = safeStat(filename);
    const existing = cache.get(key);
    if (beforeStat && existing && fingerprintMatches(existing.fingerprint, beforeStat)) {
        hits += 1;
        return { models: [...existing.models], meta: existing.meta };
    }
    if (!beforeStat && existing) {
        cache.delete(key);
    }
    misses += 1;
    const loaded = loader();
    const afterStat = safeStat(filename);
    const canCacheSelfWrite = loaded.fileMutated === true &&
        afterStat !== undefined &&
        (!loaded.writtenFingerprint || fingerprintMatches(loaded.writtenFingerprint, afterStat));
    const canCacheReadOnly = loaded.fileMutated !== true &&
        beforeStat !== undefined &&
        afterStat !== undefined &&
        fingerprintMatches(extractFingerprint(beforeStat), afterStat);
    if (afterStat && (canCacheSelfWrite || canCacheReadOnly)) {
        cache.set(key, {
            fingerprint: extractFingerprint(afterStat),
            models: [...loaded.models],
            meta: loaded.meta,
        });
    }
    else {
        cache.delete(key);
    }
    return { models: [...loaded.models], meta: loaded.meta };
}
/** Cache parsed models by post-loader stat fingerprint, returning shallow array copies. */
function getCachedModels(filename, includeDisabled, encryptionAvailable, loader) {
    return getCachedModelsWithMeta(filename, includeDisabled, encryptionAvailable, () => ({
        models: loader(),
        meta: undefined,
    })).models;
}
function invalidateCustomModelsCache(filename) {
    if (filename === undefined) {
        cache.clear();
        return;
    }
    const prefix = `${path.resolve(filename)}\0`;
    for (const key of cache.keys()) {
        if (key.startsWith(prefix))
            cache.delete(key);
    }
}
function getCustomModelsCacheStats() {
    return { hits, misses };
}
//# sourceMappingURL=model-cache.js.map