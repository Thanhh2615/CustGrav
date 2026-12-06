"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.reasoningReplayCache = exports.ReasoningReplayCache = void 0;
exports.createSignedThoughtAccumulator = createSignedThoughtAccumulator;
exports.observeSignedThoughtPart = observeSignedThoughtPart;
exports.finalizeSignedThoughtAccumulator = finalizeSignedThoughtAccumulator;
const node_crypto_1 = require("node:crypto");
const providers_1 = require("../providers");
const thoughtSignatureSanitizer_1 = require("./thoughtSignatureSanitizer");
function normalizeEncryptedItems(value) {
    if (!Array.isArray(value) || value.length === 0)
        return undefined;
    const items = value
        .filter((item) => Boolean(item) && typeof item === 'object' && !Array.isArray(item))
        .slice(0, 256)
        .map((item) => ({ ...item }));
    return items.length ? items : undefined;
}
function encryptedItemSize(items) {
    if (!items || items.length === 0)
        return 0;
    try {
        return JSON.stringify(items).length;
    }
    catch {
        return Number.POSITIVE_INFINITY;
    }
}
const TTL = 30 * 60000;
const MAX_ENTRIES = 256;
const MAX_ENTRY_CHARACTERS = 256 * 1024;
const MAX_TOTAL_CHARACTERS = 4 * 1024 * 1024;
const MAX_CALLS_PER_TURN = 128;
const MAX_SIGNED_PARTS = 256;
function isRecord(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}
const object = (value) => (isRecord(value) ? value : undefined);
const identifier = (value) => typeof value === 'string' && value.length > 0 && value.length <= 256 && value.trim() === value ? value : undefined;
function isAnthropicReplayModel(model) {
    if (model.apiFormat)
        return model.apiFormat === 'anthropic';
    return (0, providers_1.resolveApiFormat)(model.provider) === 'anthropic';
}
function isValidAnthropicThoughtSignature(signature) {
    if (typeof signature !== 'string')
        return false;
    const trimmed = signature.trim();
    if (!trimmed)
        return false;
    if (trimmed === thoughtSignatureSanitizer_1.PLACEHOLDER_THOUGHT_SIGNATURE)
        return false;
    return !(0, thoughtSignatureSanitizer_1.isSyntheticThoughtSignature)(trimmed);
}
function utf8ByteLength(value) {
    return Buffer.byteLength(value, 'utf8');
}
function signedPartByteLength(part) {
    if ('redactedThinking' in part)
        return utf8ByteLength(part.redactedThinking);
    return utf8ByteLength(part.text) + utf8ByteLength(part.thoughtSignature);
}
function signedPartsByteLength(parts) {
    if (!parts || parts.length === 0)
        return 0;
    let total = 0;
    for (const part of parts)
        total += signedPartByteLength(part);
    return total;
}
function signedPartsEqual(left, right) {
    if (left.length !== right.length)
        return false;
    for (let i = 0; i < left.length; i++) {
        const a = left[i];
        const b = right[i];
        if ('redactedThinking' in a || 'redactedThinking' in b) {
            if (!('redactedThinking' in a && 'redactedThinking' in b) || a.redactedThinking !== b.redactedThinking) {
                return false;
            }
        }
        else if (a.text !== b.text || a.thoughtSignature !== b.thoughtSignature) {
            return false;
        }
    }
    return true;
}
function cloneSignedParts(parts) {
    return parts.map((part) => ({ ...part }));
}
function markAccumulatorOverflow(acc) {
    acc.overflow = true;
    acc.parts.length = 0;
    acc.pendingThinking = '';
    acc.pendingSignature = '';
    acc.pendingBytes = 0;
    acc.bytes = 0;
}
function flushSignedThoughtRun(acc) {
    if (acc.overflow)
        return;
    if (acc.pendingSignature) {
        const committedBytes = utf8ByteLength(acc.pendingThinking) + utf8ByteLength(acc.pendingSignature);
        if (acc.parts.length >= MAX_SIGNED_PARTS || acc.bytes + committedBytes > MAX_ENTRY_CHARACTERS) {
            markAccumulatorOverflow(acc);
            return;
        }
        acc.parts.push({
            text: acc.pendingThinking,
            thought: true,
            thoughtSignature: acc.pendingSignature,
        });
        acc.bytes += committedBytes;
    }
    acc.pendingThinking = '';
    acc.pendingSignature = '';
    acc.pendingBytes = 0;
}
function createSignedThoughtAccumulator() {
    return {
        parts: [],
        pendingThinking: '',
        pendingSignature: '',
        pendingBytes: 0,
        bytes: 0,
        overflow: false,
    };
}
function observeSignedThoughtPart(acc, value) {
    if (acc.overflow)
        return;
    if (!isRecord(value) || !value.thought) {
        flushSignedThoughtRun(acc);
        return;
    }
    if (typeof value.redactedThinking === 'string' && value.redactedThinking) {
        flushSignedThoughtRun(acc);
        if (acc.overflow)
            return;
        const redactedBytes = utf8ByteLength(value.redactedThinking);
        if (acc.parts.length >= MAX_SIGNED_PARTS || acc.bytes + redactedBytes > MAX_ENTRY_CHARACTERS) {
            markAccumulatorOverflow(acc);
            return;
        }
        acc.parts.push({ thought: true, redactedThinking: value.redactedThinking });
        acc.bytes += redactedBytes;
        return;
    }
    const partText = typeof value.text === 'string' ? value.text : '';
    const rawSignature = typeof value.thoughtSignature === 'string' ? value.thoughtSignature : '';
    const hasRawSignature = rawSignature.trim().length > 0;
    const validSignature = isValidAnthropicThoughtSignature(rawSignature) ? rawSignature : '';
    if (acc.pendingSignature) {
        flushSignedThoughtRun(acc);
        if (acc.overflow)
            return;
    }
    if (hasRawSignature && !validSignature) {
        acc.pendingThinking = '';
        acc.pendingSignature = '';
        acc.pendingBytes = 0;
        return;
    }
    if (validSignature && partText.length > 0 && acc.pendingThinking.length > 0) {
        acc.pendingThinking = '';
        acc.pendingBytes = 0;
    }
    const deltaBytes = utf8ByteLength(partText) + (validSignature ? utf8ByteLength(validSignature) : 0);
    if (acc.bytes + acc.pendingBytes + deltaBytes > MAX_ENTRY_CHARACTERS) {
        markAccumulatorOverflow(acc);
        return;
    }
    acc.pendingThinking += partText;
    acc.pendingBytes += deltaBytes;
    if (validSignature) {
        acc.pendingSignature = validSignature;
    }
}
function finalizeSignedThoughtAccumulator(acc) {
    flushSignedThoughtRun(acc);
    if (acc.overflow)
        return null;
    return cloneSignedParts(acc.parts);
}
function extractSignedThoughtParts(parts) {
    const acc = createSignedThoughtAccumulator();
    for (const value of parts) {
        if (acc.overflow)
            break;
        observeSignedThoughtPart(acc, value);
    }
    flushSignedThoughtRun(acc);
    return { parts: acc.parts, size: acc.bytes, overflow: acc.overflow };
}
function sameSignedPartIdentity(left, right) {
    if ('redactedThinking' in left || 'redactedThinking' in right) {
        return 'redactedThinking' in left && 'redactedThinking' in right && left.redactedThinking === right.redactedThinking;
    }
    return left.thoughtSignature === right.thoughtSignature;
}
function isSignedPartIdentitySubsequence(subset, full) {
    if (subset.length > full.length)
        return false;
    let fullIndex = 0;
    for (const candidate of subset) {
        while (fullIndex < full.length && !sameSignedPartIdentity(candidate, full[fullIndex])) {
            fullIndex += 1;
        }
        if (fullIndex >= full.length)
            return false;
        fullIndex += 1;
    }
    return true;
}
function shouldRestoreAnthropicSignedParts(clientParts, cachedParts) {
    const existing = extractSignedThoughtParts(clientParts);
    if (existing.overflow)
        return false;
    if (existing.parts.length === 0)
        return true;
    if (signedPartsEqual(existing.parts, cachedParts))
        return false;
    return isSignedPartIdentitySubsequence(existing.parts, cachedParts);
}
/** Canonical JSON fingerprints do not depend on object-property insertion order. */
function canonical(value) {
    let characters = 0;
    let nodes = 0;
    const add = (text) => {
        characters += text.length;
        if (characters > MAX_ENTRY_CHARACTERS)
            throw new Error('Fingerprint exceeds bound');
        return text;
    };
    const visit = (item, depth) => {
        if (++nodes > 10000 || depth > 64)
            throw new Error('Fingerprint exceeds bound');
        if (item === null || typeof item === 'boolean' || typeof item === 'number')
            return add(JSON.stringify(item));
        if (typeof item === 'string')
            return add(JSON.stringify(item));
        if (Array.isArray(item))
            return add('[') + item.map((entry) => visit(entry ?? null, depth + 1)).join(add(',')) + add(']');
        const record = object(item);
        if (!record)
            throw new Error('Unsupported fingerprint value');
        const fields = Object.keys(record)
            .filter((key) => record[key] !== undefined)
            .sort();
        return (add('{') +
            fields.map((key) => add(JSON.stringify(key)) + add(':') + visit(record[key], depth + 1)).join(add(',')) +
            add('}'));
    };
    return visit(value, 0);
}
function scope(body, model) {
    const conversation = [
        ['cascade_id', identifier(object(body.labels)?.cascade_id)],
        ['conversationId', identifier(body.conversationId)],
        ['sessionId', identifier(body.sessionId)],
    ].find((entry) => entry[1] !== undefined);
    if (!conversation || !model.name || !model.provider || !model.apiUrl)
        return undefined;
    try {
        // Credentials influence isolation, but neither their values nor the scope tuple are retained.
        return (0, node_crypto_1.createHash)('sha256')
            .update(canonical([
            conversation,
            model.name,
            model.provider,
            model.apiUrl,
            model.externalModelName || '',
            model.apiFormat || '',
            model.apiKey || '',
            model.customHeaders || {},
            model.rawUrl === true,
        ]))
            .digest('hex');
    }
    catch {
        return undefined;
    }
}
function callGroup(parts) {
    const calls = [];
    const ids = new Set();
    for (const value of parts) {
        const part = object(value);
        if (!part || part.functionCall === undefined)
            continue;
        const call = object(part.functionCall);
        const id = identifier(call?.id), name = identifier(call?.name);
        if (!id || !name || ids.has(id) || calls.length >= MAX_CALLS_PER_TURN)
            return undefined;
        ids.add(id);
        calls.push({ id, name, args: call?.args ?? {} });
    }
    if (!calls.length)
        return undefined;
    try {
        calls.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
        return (0, node_crypto_1.createHash)('sha256').update(canonical(calls)).digest('hex');
    }
    catch {
        return undefined;
    }
}
function plainTurnGroup(parts) {
    let combined = '';
    let bytes = 0;
    for (const value of parts) {
        const part = object(value);
        if (!part)
            continue;
        if (part.functionCall !== undefined)
            return undefined;
        if (part.thought === true || typeof part.text !== 'string' || part.text.length === 0)
            continue;
        const chunkBytes = utf8ByteLength(part.text);
        if (combined.length + part.text.length > MAX_ENTRY_CHARACTERS || bytes + chunkBytes > MAX_ENTRY_CHARACTERS) {
            return undefined;
        }
        combined += part.text;
        bytes += chunkBytes;
    }
    const trimmed = combined.trim();
    if (!trimmed)
        return undefined;
    return `plain:${(0, node_crypto_1.createHash)('sha256').update(trimmed).digest('hex')}`;
}
/** Volatile, bounded recovery for clients that omit thought parts from tool history. */
class ReasoningReplayCache {
    constructor(now = Date.now) {
        this.now = now;
        this.entries = new Map();
        this.characters = 0;
    }
    remove(key) {
        this.characters -= this.entries.get(key)?.size || 0;
        this.entries.delete(key);
    }
    /** Move a live entry to the newest slot without extending its TTL. */
    refresh(key) {
        const entry = this.entries.get(key);
        if (!entry)
            return;
        this.entries.delete(key);
        this.entries.set(key, entry);
    }
    prune() {
        const now = this.now();
        for (const [key, entry] of this.entries) {
            if (now < entry.recordedAt || now - entry.recordedAt >= TTL)
                this.remove(key);
        }
    }
    clear() {
        this.entries.clear();
        this.characters = 0;
    }
    evictIfNeeded() {
        while (this.entries.size > MAX_ENTRIES || this.characters > MAX_TOTAL_CHARACTERS) {
            const oldestKey = this.entries.keys().next().value;
            if (oldestKey === undefined)
                break;
            this.remove(oldestKey);
        }
    }
    recordAnthropic(key, parts, reusedHistoryGroup) {
        const extracted = reusedHistoryGroup
            ? { parts: [], size: 0, overflow: false }
            : extractSignedThoughtParts(parts);
        const candidateSigned = extracted.overflow || extracted.parts.length === 0 ? null : extracted.parts;
        const existing = this.entries.get(key);
        if (existing) {
            if (existing.signedParts !== null &&
                (candidateSigned === null || !existing.signedParts || !signedPartsEqual(existing.signedParts, candidateSigned))) {
                existing.signedParts = null;
            }
            existing.reasoning = null;
            const size = signedPartsByteLength(existing.signedParts) + encryptedItemSize(existing.encryptedItems);
            this.characters += size - existing.size;
            existing.size = size;
            this.refresh(key);
            this.evictIfNeeded();
            return;
        }
        const size = candidateSigned ? extracted.size : 0;
        this.entries.set(key, {
            reasoning: null,
            signedParts: candidateSigned,
            recordedAt: this.now(),
            size,
        });
        this.characters += size;
        this.evictIfNeeded();
    }
    recordPlainEncrypted(key, encryptedItems, reusedHistoryGroup) {
        const rawNormalized = normalizeEncryptedItems(encryptedItems);
        const rawSize = encryptedItemSize(rawNormalized);
        const encryptedOverflow = rawNormalized !== undefined && (!Number.isFinite(rawSize) || rawSize > MAX_ENTRY_CHARACTERS);
        const encrypted = reusedHistoryGroup || encryptedOverflow ? undefined : rawNormalized;
        const encryptedSize = encrypted ? rawSize : 0;
        const existing = this.entries.get(key);
        if (!existing && rawNormalized === undefined)
            return;
        if (existing) {
            if (existing.encryptedBlocked ||
                encrypted === undefined ||
                (existing.encryptedItems !== undefined &&
                    JSON.stringify(existing.encryptedItems) !== JSON.stringify(encrypted))) {
                existing.encryptedItems = undefined;
                existing.encryptedBlocked = true;
            }
            else if (existing.encryptedItems === undefined) {
                existing.encryptedItems = encrypted;
            }
            const size = encryptedItemSize(existing.encryptedItems);
            this.characters += size - existing.size;
            existing.size = size;
            this.refresh(key);
            this.evictIfNeeded();
            return;
        }
        this.entries.set(key, {
            reasoning: null,
            recordedAt: this.now(),
            ...(encrypted ? { encryptedItems: encrypted } : { encryptedBlocked: true }),
            size: encryptedSize,
        });
        this.characters += encryptedSize;
        this.evictIfNeeded();
    }
    /** Call only after successful completion, with all mapped thought/tool-call parts. */
    record(body, model, parts, encryptedItems) {
        this.prune();
        const modelScope = scope(body, model);
        if (!modelScope)
            return;
        const group = callGroup(parts);
        if (!group) {
            if (isAnthropicReplayModel(model))
                return;
            const plainGroup = plainTurnGroup(parts);
            if (!plainGroup)
                return;
            const reusedHistoryPlain = Boolean(body.contents?.some((content) => content.role === 'model' && Array.isArray(content.parts) && plainTurnGroup(content.parts) === plainGroup));
            this.recordPlainEncrypted(`${modelScope}:${plainGroup}`, encryptedItems, reusedHistoryPlain);
            return;
        }
        const reusedHistoryGroup = Boolean(body.contents?.some((content) => content.role === 'model' && Array.isArray(content.parts) && callGroup(content.parts) === group));
        const key = `${modelScope}:${group}`;
        if (isAnthropicReplayModel(model)) {
            this.recordAnthropic(key, parts, reusedHistoryGroup);
            return;
        }
        let reasoning = '';
        let overflow = false;
        for (const value of reusedHistoryGroup ? [] : parts) {
            const part = object(value);
            if (!part?.thought || typeof part.text !== 'string')
                continue;
            if (reasoning.length + part.text.length > MAX_ENTRY_CHARACTERS) {
                overflow = true;
                reasoning = '';
                break;
            }
            reasoning += part.text;
        }
        let encrypted = normalizeEncryptedItems(encryptedItems);
        let encryptedSize = encryptedItemSize(encrypted);
        if (!Number.isFinite(encryptedSize) || encryptedSize > MAX_ENTRY_CHARACTERS) {
            encrypted = undefined;
            encryptedSize = 0;
        }
        const existing = this.entries.get(key);
        if (existing) {
            if ((overflow || existing.reasoning !== reasoning) && existing.reasoning !== null) {
                // Reused IDs with different or oversized reasoning are ambiguous until expiration; never guess.
                existing.reasoning = null;
            }
            if (encrypted === undefined) {
                existing.encryptedItems = undefined;
            }
            else if (existing.encryptedItems !== undefined) {
                // Same call group observed again: keep only a byte-identical replay payload.
                if (JSON.stringify(existing.encryptedItems) !== JSON.stringify(encrypted))
                    existing.encryptedItems = undefined;
            }
            else {
                existing.encryptedItems = encrypted;
            }
            const size = (existing.reasoning?.length || 0) + encryptedItemSize(existing.encryptedItems);
            this.characters += size - existing.size;
            existing.size = size;
            this.refresh(key);
            this.evictIfNeeded();
            return;
        }
        // Empty turns, oversized observations, and groups already present in history block later reuse,
        // even when the earlier observation has expired or was evicted from this cache.
        const storedReasoning = overflow ? null : reasoning || null;
        const size = (storedReasoning?.length || 0) + encryptedSize;
        this.entries.set(key, {
            reasoning: storedReasoning,
            recordedAt: this.now(),
            ...(encrypted ? { encryptedItems: encrypted } : {}),
            size,
        });
        this.characters += size;
        this.evictIfNeeded();
    }
    /** Recover before context budgeting; return a copy only when a history item changes. */
    restore(body, model) {
        this.prune();
        const modelScope = scope(body, model);
        if (!modelScope || !Array.isArray(body.contents))
            return body;
        const anthropic = isAnthropicReplayModel(model);
        let changed = false;
        const contents = body.contents.map((content) => {
            if (content.role !== 'model' || !Array.isArray(content.parts))
                return content;
            if (!anthropic && content.parts.some((part) => part.thought))
                return content;
            const group = callGroup(content.parts);
            if (!group)
                return content;
            const key = `${modelScope}:${group}`;
            if (anthropic) {
                const signedParts = this.entries.get(key)?.signedParts;
                if (!signedParts?.length)
                    return content;
                if (!shouldRestoreAnthropicSignedParts(content.parts, signedParts))
                    return content;
                this.refresh(key);
                changed = true;
                const nonThoughtParts = content.parts.filter((part) => !part.thought);
                return { ...content, parts: [...cloneSignedParts(signedParts), ...nonThoughtParts] };
            }
            const reasoning = this.entries.get(key)?.reasoning;
            if (!reasoning)
                return content;
            this.refresh(key);
            changed = true;
            return { ...content, parts: [{ text: reasoning, thought: true }, ...content.parts] };
        });
        return changed ? { ...body, contents } : body;
    }
    /** Recover encrypted reasoning items for the most recent matching model turn. */
    restoreEncryptedItems(body, model) {
        this.prune();
        const modelScope = scope(body, model);
        if (!modelScope || !Array.isArray(body.contents))
            return undefined;
        let found;
        for (const content of body.contents) {
            if (content.role !== 'model' || !Array.isArray(content.parts))
                continue;
            const group = callGroup(content.parts) ?? plainTurnGroup(content.parts);
            if (!group)
                continue;
            const key = `${modelScope}:${group}`;
            const items = this.entries.get(key)?.encryptedItems;
            if (!items?.length)
                continue;
            this.refresh(key);
            found = items.map((item) => ({ ...item }));
        }
        return found;
    }
    /** Attach encrypted reasoning items directly to each matching model turn so multi-turn order survives trimming. */
    restoreEncryptedTurns(body, model) {
        this.prune();
        const modelScope = scope(body, model);
        if (!modelScope || !Array.isArray(body.contents))
            return body;
        let changed = false;
        const contents = body.contents.map((content) => {
            if (content.role !== 'model' || !Array.isArray(content.parts))
                return content;
            const group = callGroup(content.parts) ?? plainTurnGroup(content.parts);
            if (!group)
                return content;
            const key = `${modelScope}:${group}`;
            const items = this.entries.get(key)?.encryptedItems;
            if (!items?.length)
                return content;
            this.refresh(key);
            changed = true;
            return { ...content, openaiResponsesEncryptedItems: items.map((item) => ({ ...item })) };
        });
        return changed ? { ...body, contents } : body;
    }
}
exports.ReasoningReplayCache = ReasoningReplayCache;
exports.reasoningReplayCache = new ReasoningReplayCache();
//# sourceMappingURL=reasoningReplay.js.map