"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.CompatOptOutCache = exports.DATA_URL_BASE64_PATTERN = exports.MAX_RETRY_DELAY_MS = exports.COMPAT_OPT_OUT_MAX = void 0;
exports.compatOptOutKey = compatOptOutKey;
exports.hasUnknownParameterPhrase = hasUnknownParameterPhrase;
exports.isUnknownParameterErrorBody = isUnknownParameterErrorBody;
exports.isGatewayUnknownParameterErrorBody = isGatewayUnknownParameterErrorBody;
exports.isStopParameterUnsupportedError = isStopParameterUnsupportedError;
exports.parseBodyRetryAfterMs = parseBodyRetryAfterMs;
exports.parseRetryAfterHeaderMs = parseRetryAfterHeaderMs;
exports.COMPAT_OPT_OUT_MAX = 256;
exports.MAX_RETRY_DELAY_MS = 31 * 24 * 60 * 60 * 1000;
/** Linear-time base64 data URL matcher without nested catastrophic backtracking. */
exports.DATA_URL_BASE64_PATTERN = /^data:([^;,]+)(?:;[^;,]*)*;base64,([\s\S]+)$/i;
function isPlainRecord(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function compatOptOutKey(apiUrl, externalModelName) {
    return `${apiUrl}\0${externalModelName}`;
}
/**
 * Bounded LRU set for caching provider parameter opt-outs strictly after a verified 2xx retry.
 */
class CompatOptOutCache {
    constructor(maxEntries = exports.COMPAT_OPT_OUT_MAX) {
        this.maxEntries = maxEntries;
        this.entries = new Set();
    }
    has(key) {
        if (!this.entries.has(key))
            return false;
        this.entries.delete(key);
        this.entries.add(key);
        return true;
    }
    mark(key) {
        if (this.entries.has(key))
            this.entries.delete(key);
        this.entries.add(key);
        if (this.entries.size > this.maxEntries) {
            const oldest = this.entries.values().next().value;
            if (oldest !== undefined)
                this.entries.delete(oldest);
        }
    }
    clear() {
        this.entries.clear();
    }
    get size() {
        return this.entries.size;
    }
}
exports.CompatOptOutCache = CompatOptOutCache;
function hasUnknownParameterPhrase(errorBody) {
    return (/\b(?:unknown|unrecognized|unsupported|unexpected|extraneous|disallowed|forbidden)\s+(?:parameter|field|argument|property|key|input|keyword)/i.test(errorBody) ||
        /extra\s+(?:inputs|fields|parameters|properties)\s+(?:are\s+)?not\s+(?:permitted|allowed)/i.test(errorBody) ||
        /additional\s+properties\s+(?:are\s+)?not\s+allowed/i.test(errorBody) ||
        /unrecognized\s+request\s+argument/i.test(errorBody));
}
function isUnknownParameterErrorBody(errorBody) {
    return /\bprompt_cache_key\b/i.test(errorBody) || hasUnknownParameterPhrase(errorBody);
}
function isGatewayUnknownParameterErrorBody(errorBody) {
    return (hasUnknownParameterPhrase(errorBody) ||
        /\b(?:unknown|unrecognized|unsupported|unexpected|extraneous|disallowed|forbidden|invalid)\s+(?:parameter|field|argument|property|key|input|keyword|option)/i.test(errorBody) ||
        /\bnot\s+(?:supported|permitted|allowed)\b/i.test(errorBody) ||
        /\bdoes\s+not\s+support\b/i.test(errorBody));
}
function isStopParameterUnsupportedError(errorBody) {
    return /\b(?:stop_sequences|stop)\b/i.test(errorBody) && hasUnknownParameterPhrase(errorBody);
}
function parsePositiveSecondsToMs(raw) {
    if (typeof raw === 'number') {
        if (!Number.isFinite(raw) || raw <= 0)
            return 0;
        return Math.min(exports.MAX_RETRY_DELAY_MS, Math.ceil(raw * 1000));
    }
    if (typeof raw !== 'string')
        return 0;
    const trimmed = raw.trim();
    if (!/^\d+(?:\.\d+)?$/.test(trimmed))
        return 0;
    const seconds = Number(trimmed);
    if (!Number.isFinite(seconds) || seconds <= 0)
        return 0;
    return Math.min(exports.MAX_RETRY_DELAY_MS, Math.ceil(seconds * 1000));
}
function extractJsonRetryAfterMs(trimmed) {
    if (!trimmed.startsWith('{'))
        return 0;
    let parsed;
    try {
        parsed = JSON.parse(trimmed);
    }
    catch {
        return 0;
    }
    if (!isPlainRecord(parsed))
        return 0;
    const topLevelMs = parsePositiveSecondsToMs(parsed.retry_after);
    if (topLevelMs > 0)
        return topLevelMs;
    return isPlainRecord(parsed.error) ? parsePositiveSecondsToMs(parsed.error.retry_after) : 0;
}
function parseBodyRetryAfterMs(errorBody) {
    const trimmed = errorBody.trim();
    if (!trimmed)
        return 0;
    const jsonMs = extractJsonRetryAfterMs(trimmed);
    if (jsonMs > 0)
        return jsonMs;
    const resetMatch = /\breset\s+after\s+(\d+(?:\.\d+)?)\s*s\b/i.exec(trimmed);
    return resetMatch ? parsePositiveSecondsToMs(resetMatch[1]) : 0;
}
function parseRetryAfterHeaderMs(value, now = Date.now(), maxMs = 30000) {
    const raw = (Array.isArray(value) ? value[0] : value)?.trim();
    if (!raw)
        return 0;
    const delay = /^\d+(\.\d+)?$/.test(raw) ? Number(raw) * 1000 : Date.parse(raw) - now;
    return Number.isFinite(delay) ? Math.max(0, Math.min(delay, maxMs)) : 0;
}
//# sourceMappingURL=compat-cache.js.map