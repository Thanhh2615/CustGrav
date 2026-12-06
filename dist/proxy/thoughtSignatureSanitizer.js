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
exports.SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES = exports.PLACEHOLDER_THOUGHT_SIGNATURE = void 0;
exports.isSyntheticThoughtSignature = isSyntheticThoughtSignature;
exports.sanitizeGoogleRequestObject = sanitizeGoogleRequestObject;
exports.sanitizeOutgoingGoogleRequestBody = sanitizeOutgoingGoogleRequestBody;
const zlib = __importStar(require("node:zlib"));
exports.PLACEHOLDER_THOUGHT_SIGNATURE = 'skip_thought_signature_validator';
exports.SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES = ['agym-sig-', 'byom-sig-', 'thought_sig_'];
const MAX_GUNZIP_BYTES = 32 * 1024 * 1024;
const SIGNATURE_KEYS = ['thoughtSignature', 'thought_signature'];
function startsWithSyntheticPrefix(value) {
    return exports.SYNTHETIC_THOUGHT_SIGNATURE_PREFIXES.some((prefix) => value.startsWith(prefix));
}
function isSyntheticThoughtSignature(value) {
    if (typeof value !== 'string')
        return false;
    const trimmed = value.trim();
    if (!trimmed)
        return false;
    if (startsWithSyntheticPrefix(trimmed))
        return true;
    if (trimmed.length > 4096)
        return false;
    return startsWithSyntheticPrefix(Buffer.from(trimmed, 'base64').toString('utf8'));
}
function isJsonObject(value) {
    return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}
function hasSyntheticThoughtSignatureInNode(node) {
    if (Array.isArray(node)) {
        return node.some((child) => hasSyntheticThoughtSignatureInNode(child));
    }
    if (!isJsonObject(node))
        return false;
    for (const key of SIGNATURE_KEYS) {
        if (isSyntheticThoughtSignature(node[key]))
            return true;
    }
    for (const child of Object.values(node)) {
        if (hasSyntheticThoughtSignatureInNode(child))
            return true;
    }
    return false;
}
function sanitizeNode(node) {
    if (Array.isArray(node)) {
        let modified = false;
        for (const child of node) {
            if (sanitizeNode(child))
                modified = true;
        }
        return modified;
    }
    if (!isJsonObject(node))
        return false;
    let modified = false;
    const hasFunctionCall = node.functionCall != null || node.function_call != null;
    for (const key of SIGNATURE_KEYS) {
        if (!isSyntheticThoughtSignature(node[key]))
            continue;
        if (hasFunctionCall)
            node[key] = exports.PLACEHOLDER_THOUGHT_SIGNATURE;
        else
            delete node[key];
        modified = true;
    }
    for (const child of Object.values(node)) {
        if (sanitizeNode(child))
            modified = true;
    }
    return modified;
}
function sanitizeGoogleRequestObject(value) {
    if (!value || typeof value !== 'object')
        return { value, modified: false };
    if (!hasSyntheticThoughtSignatureInNode(value))
        return { value, modified: false };
    const cloned = structuredClone(value);
    const modified = sanitizeNode(cloned);
    return modified ? { value: cloned, modified: true } : { value, modified: false };
}
function sanitizeOutgoingGoogleRequestBody(rawBody, contentEncoding) {
    if (rawBody.length === 0)
        return { body: rawBody, modified: false };
    const encoding = (contentEncoding || '').trim().toLowerCase();
    let decoded = rawBody;
    if (encoding === 'gzip' || encoding === 'x-gzip') {
        try {
            decoded = zlib.gunzipSync(rawBody, { maxOutputLength: MAX_GUNZIP_BYTES });
        }
        catch {
            return { body: rawBody, modified: false };
        }
    }
    if (!decoded.includes('thoughtSignature') && !decoded.includes('thought_signature')) {
        return { body: rawBody, modified: false };
    }
    let parsed;
    try {
        parsed = JSON.parse(decoded.toString('utf8'));
    }
    catch {
        return { body: rawBody, modified: false };
    }
    if (!sanitizeNode(parsed))
        return { body: rawBody, modified: false };
    return { body: Buffer.from(JSON.stringify(parsed), 'utf8'), modified: true };
}
//# sourceMappingURL=thoughtSignatureSanitizer.js.map