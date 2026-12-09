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
exports.RPC_STATUS_BY_HTTP = exports.DecompressedResponseLimitError = exports.MAX_DECOMPRESS_LAYERS = void 0;
exports.decodeMetadataBuffer = decodeMetadataBuffer;
exports.decompressBuffer = decompressBuffer;
exports.fallbackEstimateTokens = fallbackEstimateTokens;
exports.estimateCustomModelTokens = estimateCustomModelTokens;
exports.sendJsonErrorResponse = sendJsonErrorResponse;
exports.sanitizeUrlForLog = sanitizeUrlForLog;
exports.scrubSensitiveLogText = scrubSensitiveLogText;
exports.scrubConsoleValue = scrubConsoleValue;
exports.installLogRedactionHook = installLogRedactionHook;
const node_util_1 = require("node:util");
const zlib = __importStar(require("zlib"));
exports.MAX_DECOMPRESS_LAYERS = 4;
class DecompressedResponseLimitError extends Error {
    constructor(limitBytes) {
        super(`Decompressed response exceeded ${limitBytes} byte limit`);
        this.code = 'ERR_DECOMPRESSED_RESPONSE_LIMIT';
        this.name = 'DecompressedResponseLimitError';
    }
}
exports.DecompressedResponseLimitError = DecompressedResponseLimitError;
function parseContentEncodings(encodingHeader) {
    const rawEncoding = Array.isArray(encodingHeader) ? encodingHeader.join(',') : encodingHeader || '';
    return rawEncoding
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry && entry !== 'identity')
        .reverse();
}
function applyDecompressionLayer(buffer, encoding, maxOutputLength) {
    let result;
    if (encoding === 'gzip' || encoding === 'x-gzip') {
        result = zlib.gunzipSync(buffer, { maxOutputLength });
    }
    else if (encoding === 'deflate') {
        result = zlib.inflateSync(buffer, { maxOutputLength });
    }
    else if (encoding === 'br') {
        result = zlib.brotliDecompressSync(buffer, { maxOutputLength });
    }
    else {
        throw new Error(`Unsupported content-encoding: ${encoding}`);
    }
    if (result.length > maxOutputLength) {
        throw new DecompressedResponseLimitError(maxOutputLength);
    }
    return result;
}
function isBufferLimitError(error) {
    return (error instanceof DecompressedResponseLimitError ||
        Boolean(error &&
            typeof error === 'object' &&
            'code' in error &&
            error.code === 'ERR_BUFFER_TOO_LARGE'));
}
function decodeMetadataBuffer(buffer, encodingHeader, maxOutputLength = 8 * 1024 * 1024) {
    const encodings = parseContentEncodings(encodingHeader);
    if (encodings.length === 0)
        return buffer;
    if (encodings.length > exports.MAX_DECOMPRESS_LAYERS) {
        throw new Error('Too many content-encoding layers');
    }
    let current = buffer;
    try {
        for (const enc of encodings) {
            current = applyDecompressionLayer(current, enc, maxOutputLength);
        }
        return current;
    }
    catch (e) {
        if (isBufferLimitError(e)) {
            throw new DecompressedResponseLimitError(maxOutputLength);
        }
        throw e;
    }
}
function decompressBuffer(buffer, encodingHeader, maxOutputLength = 64 * 1024 * 1024, onError) {
    const encodings = parseContentEncodings(encodingHeader);
    if (encodings.length === 0)
        return buffer;
    try {
        let current = buffer;
        for (const enc of encodings) {
            if (enc === 'gzip' || enc === 'x-gzip' || enc === 'deflate' || enc === 'br') {
                current = applyDecompressionLayer(current, enc, maxOutputLength);
            }
        }
        return current;
    }
    catch (e) {
        if (isBufferLimitError(e)) {
            throw new DecompressedResponseLimitError(maxOutputLength);
        }
        onError?.(e);
        return buffer;
    }
}
function fallbackEstimateTokens(body) {
    let chars = 0;
    const countParts = (parts) => {
        if (!Array.isArray(parts))
            return;
        for (const part of parts) {
            if (!part || typeof part !== 'object')
                continue;
            const obj = part;
            if (typeof obj.text === 'string')
                chars += obj.text.length;
            else if (obj.functionCall || obj.functionResponse)
                chars += JSON.stringify(obj).length;
            else if (obj.inlineData)
                chars += 256 * 4;
        }
    };
    if (body.systemInstruction && typeof body.systemInstruction === 'object') {
        countParts(body.systemInstruction.parts);
    }
    if (Array.isArray(body.contents)) {
        for (const item of body.contents) {
            if (item && typeof item === 'object')
                countParts(item.parts);
        }
    }
    if (Array.isArray(body.tools) && body.tools.length > 0)
        chars += JSON.stringify(body.tools).length;
    return Math.max(1, Math.ceil(chars / 4));
}
function estimateCustomModelTokens(body) {
    try {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const requestOptions = require('./request-options');
        if (typeof requestOptions?.estimateRequestTokens === 'function') {
            return requestOptions.estimateRequestTokens(body);
        }
    }
    catch {
        // Strict VM sandboxes omit ./request-options; fall back to deterministic estimate.
    }
    return fallbackEstimateTokens(body);
}
exports.RPC_STATUS_BY_HTTP = {
    400: 'INVALID_ARGUMENT',
    401: 'UNAUTHENTICATED',
    403: 'PERMISSION_DENIED',
    404: 'NOT_FOUND',
    413: 'INVALID_ARGUMENT',
    429: 'RESOURCE_EXHAUSTED',
    500: 'INTERNAL',
    502: 'UNAVAILABLE',
    503: 'UNAVAILABLE',
    504: 'DEADLINE_EXCEEDED',
};
function sendJsonErrorResponse(res, status, message, rpcStatus, isStopping = false) {
    if (isStopping || res.destroyed || res.writableEnded || res.socket?.destroyed)
        return;
    if (res.headersSent) {
        res.destroy();
        return;
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
        error: {
            code: status,
            status: rpcStatus || exports.RPC_STATUS_BY_HTTP[status] || 'UNKNOWN',
            message,
        },
    }));
}
const SAFE_LOG_QUERY_KEYS = new Set(['alt', 'page', 'pagesize', 'pagetoken']);
/** Strip/redact query parameter values so secrets (?key=, ?access_token=, ?token=, etc.) are never logged. */
function sanitizeUrlForLog(rawUrl) {
    if (typeof rawUrl !== 'string' || !rawUrl)
        return '/';
    try {
        const parsed = new URL(rawUrl, 'http://localhost');
        if (!parsed.search)
            return parsed.pathname;
        const parts = [];
        for (const [key, value] of parsed.searchParams.entries()) {
            const normalizedKey = key.toLowerCase();
            if (SAFE_LOG_QUERY_KEYS.has(normalizedKey)) {
                parts.push(`${key}=${value}`);
            }
            else {
                parts.push(`${key}=[REDACTED]`);
            }
        }
        return parts.length > 0 ? `${parsed.pathname}?${parts.join('&')}` : parsed.pathname;
    }
    catch {
        const hasQuery = rawUrl.includes('?');
        const base = rawUrl.split(/[?#]/, 1)[0] || '/';
        return hasQuery ? `${base}?[REDACTED]` : base;
    }
}
/** Scrub bearer tokens, API keys, and query secrets from emitted log strings. */
function scrubSensitiveLogText(text) {
    if (!text)
        return text;
    return text
        .replace(/\b((?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]{6,}/gi, '$1[REDACTED]')
        .replace(/(https?:\/\/)([^:@\s/]+):([^@\s/]+)@/gi, '$1[REDACTED]:[REDACTED]@')
        .replace(/(\b(?:x-api-key|x-goog-api-key|x-custgrav-token|api[-_]?key|client[-_]?secret|refresh[-_]?token|access[-_]?token)["']?\s*[:=]\s*["']?)[^\s"',;)}&\]]+/gi, '$1[REDACTED]')
        .replace(/([?&](?:key|api_key|apikey|x-goog-api-key|access_token|refresh_token|id_token|token|auth|authorization|secret|client_secret|code|password|passwd|sig|signature)=)[^&\s"'#)]+/gi, '$1[REDACTED]')
        .replace(/\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{12,}/g, '[REDACTED]')
        .replace(/\bAIza[0-9A-Za-z_-]{16,}/g, '[REDACTED]')
        .replace(/\bya29\.[0-9A-Za-z._-]{16,}/g, '[REDACTED]')
        .replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, '[REDACTED]');
}
const SENSITIVE_LOG_KEY_RE = /^(?:authorization|proxy-authorization|x-api-key|x-goog-api-key|x-custgrav-token|apikey|api_key|gemini_api_key|token|access_token|accessToken|refresh_token|refreshToken|id_token|idToken|client_secret|clientSecret|cookie|set-cookie|password|secret)$/i;
function readPropertySafe(target, key) {
    try {
        return { ok: true, value: Reflect.get(target, key) };
    }
    catch {
        return { ok: false };
    }
}
function ownKeysSafe(target) {
    try {
        return Object.keys(target);
    }
    catch {
        return undefined;
    }
}
function scrubErrorArgument(error, depth, seen) {
    const nameProp = readPropertySafe(error, 'name');
    const messageProp = readPropertySafe(error, 'message');
    const stackProp = readPropertySafe(error, 'stack');
    const scrubbedName = nameProp.ok
        ? scrubSensitiveLogText(typeof nameProp.value === 'string' ? nameProp.value : 'Error')
        : '[Unreadable]';
    const scrubbedMessage = messageProp.ok
        ? scrubSensitiveLogText(typeof messageProp.value === 'string' ? messageProp.value : '')
        : '[Unreadable]';
    const scrubbedStack = !stackProp.ok
        ? '[Unreadable]'
        : typeof stackProp.value === 'string'
            ? scrubSensitiveLogText(stackProp.value)
            : undefined;
    const copy = new Error(scrubbedMessage);
    copy.name = scrubbedName;
    if (scrubbedStack !== undefined)
        copy.stack = scrubbedStack;
    if ('cause' in error) {
        const causeProp = readPropertySafe(error, 'cause');
        if (!causeProp.ok) {
            Object.defineProperty(copy, 'cause', {
                value: '[Unreadable]',
                writable: true,
                enumerable: false,
                configurable: true,
            });
        }
        else if (causeProp.value !== undefined) {
            Object.defineProperty(copy, 'cause', {
                value: scrubLogArgument(causeProp.value, depth + 1, seen),
                writable: true,
                enumerable: false,
                configurable: true,
            });
        }
    }
    if ('errors' in error) {
        const errorsProp = readPropertySafe(error, 'errors');
        if (!errorsProp.ok) {
            Object.defineProperty(copy, 'errors', {
                value: '[Unreadable]',
                writable: true,
                enumerable: false,
                configurable: true,
            });
        }
        else if (Array.isArray(errorsProp.value)) {
            Object.defineProperty(copy, 'errors', {
                value: scrubLogArgument(errorsProp.value, depth + 1, seen),
                writable: true,
                enumerable: false,
                configurable: true,
            });
        }
    }
    const ownKeys = ownKeysSafe(error);
    if (ownKeys) {
        for (const key of ownKeys) {
            if (key === 'name' || key === 'message' || key === 'stack' || key === 'cause' || key === 'errors')
                continue;
            if (SENSITIVE_LOG_KEY_RE.test(key)) {
                Object.defineProperty(copy, key, {
                    value: '[REDACTED]',
                    writable: true,
                    enumerable: true,
                    configurable: true,
                });
                continue;
            }
            const prop = readPropertySafe(error, key);
            Object.defineProperty(copy, key, {
                value: prop.ok ? scrubLogArgument(prop.value, depth + 1, seen) : '[Unreadable]',
                writable: true,
                enumerable: true,
                configurable: true,
            });
        }
    }
    return copy;
}
function scrubLogArgument(value, depth = 0, seen = new WeakSet()) {
    if (typeof value === 'string')
        return scrubSensitiveLogText(value);
    if (value === null ||
        value === undefined ||
        typeof value === 'number' ||
        typeof value === 'boolean' ||
        typeof value === 'bigint') {
        return value;
    }
    if (typeof value === 'symbol')
        return scrubSensitiveLogText(String(value));
    if (typeof value === 'function')
        return '[Function]';
    if (typeof value !== 'object')
        return '[REDACTED]';
    if (depth >= 4)
        return '[Truncated]';
    if (seen.has(value))
        return '[Circular]';
    seen.add(value);
    if (Buffer.isBuffer(value))
        return '[Buffer]';
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer)
        return '[Binary]';
    if (node_util_1.types.isNativeError(value)) {
        return scrubErrorArgument(value, depth, seen);
    }
    if (Array.isArray(value)) {
        const out = [];
        for (let i = 0; i < value.length; i += 1) {
            const item = readPropertySafe(value, i);
            out.push(item.ok ? scrubLogArgument(item.value, depth + 1, seen) : '[Unreadable]');
        }
        return out;
    }
    const keys = ownKeysSafe(value);
    if (!keys)
        return '[Unreadable]';
    const output = {};
    for (const key of keys) {
        if (SENSITIVE_LOG_KEY_RE.test(key)) {
            output[key] = '[REDACTED]';
        }
        else {
            const prop = readPropertySafe(value, key);
            output[key] = prop.ok ? scrubLogArgument(prop.value, depth + 1, seen) : '[Unreadable]';
        }
    }
    return output;
}
/** Scrub secrets from arbitrary values passed to console.* or non-electron-log error paths. */
function scrubConsoleValue(value) {
    return scrubLogArgument(value);
}
const REDACTED_LOGGERS = new WeakSet();
/** Attach a single idempotent redaction hook to an electron-log instance. */
function installLogRedactionHook(logger) {
    if (!logger || typeof logger !== 'object')
        return false;
    if (REDACTED_LOGGERS.has(logger))
        return false;
    const candidate = logger;
    if (!Array.isArray(candidate.hooks))
        return false;
    const hooks = candidate.hooks;
    hooks.push((message) => {
        if (message && typeof message === 'object' && Array.isArray(message.data)) {
            message.data = message.data.map((entry) => scrubLogArgument(entry));
        }
        return message;
    });
    REDACTED_LOGGERS.add(logger);
    return true;
}
//# sourceMappingURL=http-helpers.js.map