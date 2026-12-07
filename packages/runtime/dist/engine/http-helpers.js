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
exports.RPC_STATUS_BY_HTTP = exports.DecompressedResponseLimitError = void 0;
exports.decompressBuffer = decompressBuffer;
exports.fallbackEstimateTokens = fallbackEstimateTokens;
exports.estimateCustomModelTokens = estimateCustomModelTokens;
exports.sendJsonErrorResponse = sendJsonErrorResponse;
const zlib = __importStar(require("zlib"));
class DecompressedResponseLimitError extends Error {
    constructor(limitBytes) {
        super(`Decompressed response exceeded ${limitBytes} byte limit`);
        this.code = 'ERR_DECOMPRESSED_RESPONSE_LIMIT';
        this.name = 'DecompressedResponseLimitError';
    }
}
exports.DecompressedResponseLimitError = DecompressedResponseLimitError;
function decompressBuffer(buffer, encodingHeader, maxOutputLength = 64 * 1024 * 1024, onError) {
    const rawEncoding = Array.isArray(encodingHeader) ? encodingHeader.join(',') : encodingHeader || '';
    const encodings = rawEncoding
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter((entry) => entry && entry !== 'identity')
        .reverse();
    if (encodings.length === 0)
        return buffer;
    try {
        let current = buffer;
        for (const enc of encodings) {
            if (enc === 'gzip' || enc === 'x-gzip')
                current = zlib.gunzipSync(current, { maxOutputLength });
            else if (enc === 'deflate')
                current = zlib.inflateSync(current, { maxOutputLength });
            else if (enc === 'br')
                current = zlib.brotliDecompressSync(current, { maxOutputLength });
            if (current.length > maxOutputLength) {
                throw new DecompressedResponseLimitError(maxOutputLength);
            }
        }
        return current;
    }
    catch (e) {
        if (e instanceof DecompressedResponseLimitError ||
            (e && typeof e === 'object' && 'code' in e && e.code === 'ERR_BUFFER_TOO_LARGE')) {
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
//# sourceMappingURL=http-helpers.js.map