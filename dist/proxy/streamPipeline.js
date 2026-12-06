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
exports.SseLineSplitter = void 0;
exports.collectEncryptedReasoningItems = collectEncryptedReasoningItems;
exports.decompressBoundedBuffer = decompressBoundedBuffer;
exports.openDecodedStream = openDecodedStream;
exports.waitForDrain = waitForDrain;
exports.consumeSseUpstream = consumeSseUpstream;
exports.consumeJsonUpstream = consumeJsonUpstream;
const zlib = __importStar(require("zlib"));
const stream_1 = require("stream");
const promises_1 = require("stream/promises");
const string_decoder_1 = require("string_decoder");
const registry = __importStar(require("./registry"));
const shared_1 = require("./shared");
const subagentRouting_1 = require("./subagentRouting");
const usageMetadata_1 = require("./usageMetadata");
const toolValidation_1 = require("./toolValidation");
const TERMINAL_EXPLICIT_FINISH_REASONS = new Set([
    'SAFETY',
    'RECITATION',
    'BLOCKLIST',
    'PROHIBITED_CONTENT',
    'SPII',
    'MAX_TOKENS',
    'MALFORMED_FUNCTION_CALL',
]);
function collectEncryptedReasoningItems(output) {
    if (!Array.isArray(output))
        return undefined;
    const items = [];
    for (const value of output) {
        if (!value || typeof value !== 'object' || Array.isArray(value))
            continue;
        const item = value;
        if (item.type !== 'reasoning' || typeof item.encrypted_content !== 'string' || !item.encrypted_content)
            continue;
        items.push({
            type: 'reasoning',
            ...(typeof item.id === 'string' && item.id ? { id: item.id } : {}),
            encrypted_content: item.encrypted_content,
            ...(Array.isArray(item.summary) ? { summary: item.summary } : {}),
        });
    }
    return items.length ? items : undefined;
}
function decompressBoundedBuffer(bytes, encodingHeader) {
    const encoding = (Array.isArray(encodingHeader) ? encodingHeader[0] : encodingHeader || 'identity')
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter(Boolean);
    let current = bytes;
    for (const enc of [...encoding].reverse()) {
        if (enc === 'identity')
            continue;
        if (enc === 'gzip' || enc === 'x-gzip')
            current = zlib.gunzipSync(current, { maxOutputLength: 64 * 1024 });
        else if (enc === 'deflate')
            current = zlib.inflateSync(current, { maxOutputLength: 64 * 1024 });
        else if (enc === 'br')
            current = zlib.brotliDecompressSync(current, { maxOutputLength: 64 * 1024 });
    }
    return current;
}
function openDecodedStream(upstream, createUpstreamError) {
    const encoding = String(upstream.headers['content-encoding'] || '');
    const values = encoding
        .split(',')
        .map((entry) => entry.trim().toLowerCase())
        .filter(Boolean)
        .reverse();
    if (values.length > 4)
        throw createUpstreamError('Upstream returned too many content encodings.', 502, false);
    const transforms = values.flatMap((entry) => {
        if (entry === 'identity')
            return [];
        if (entry === 'gzip' || entry === 'x-gzip')
            return [zlib.createGunzip()];
        if (entry === 'deflate')
            return [zlib.createInflate()];
        if (entry === 'br')
            return [zlib.createBrotliDecompress()];
        throw createUpstreamError('Unsupported upstream content encoding.', 502, false);
    });
    if (!transforms.length) {
        return { stream: upstream, finish: async () => { } };
    }
    const decoded = new stream_1.PassThrough();
    let pipelineError;
    const done = (0, promises_1.pipeline)(upstream, ...transforms, decoded).catch((error) => {
        pipelineError = error;
        if (!decoded.destroyed)
            decoded.destroy(error);
    });
    return {
        stream: decoded,
        finish: async () => {
            await done;
            if (pipelineError)
                throw pipelineError;
        },
    };
}
function waitForDrain(res, signal) {
    if (signal.aborted || res.destroyed || res.writableEnded)
        return Promise.reject(new Error('Cancelled'));
    if (!res.writableNeedDrain)
        return Promise.resolve();
    return new Promise((resolve, reject) => {
        const cleanup = () => {
            res.removeListener('drain', drain);
            res.removeListener('close', closed);
            res.removeListener('error', closed);
            signal.removeEventListener('abort', closed);
        };
        const drain = () => {
            cleanup();
            resolve();
        };
        const closed = () => {
            cleanup();
            reject(new Error('Cancelled'));
        };
        res.once('drain', drain);
        res.once('close', closed);
        res.once('error', closed);
        signal.addEventListener('abort', closed, { once: true });
    });
}
class SseLineSplitter {
    constructor() {
        this.pending = '';
        this.sawFirstChar = false;
    }
    *push(chunkText, final = false) {
        let text = chunkText;
        if (!this.sawFirstChar && text.length > 0) {
            this.sawFirstChar = true;
            text = text.replace(/^\uFEFF/, '');
        }
        this.pending += text;
        let start = 0;
        for (let i = 0; i < this.pending.length; i++) {
            const ch = this.pending[i];
            if (ch !== '\r' && ch !== '\n')
                continue;
            if (ch === '\r' && i + 1 === this.pending.length && !final)
                break;
            const step = ch === '\r' && this.pending[i + 1] === '\n' ? 2 : 1;
            yield this.pending.slice(start, i);
            start = i + step;
            i = start - 1;
        }
        this.pending = this.pending.slice(start);
        if (final && this.pending.length > 0) {
            const last = this.pending;
            this.pending = '';
            yield last;
            yield '';
        }
    }
    pendingLength() {
        return this.pending.length;
    }
}
exports.SseLineSplitter = SseLineSplitter;
function asRecord(value) {
    return value && typeof value === 'object' && !Array.isArray(value) ? value : undefined;
}
function hasStreamContentSignal(chunk) {
    const choices = Array.isArray(chunk.choices)
        ? chunk.choices
        : undefined;
    const delta = choices?.[0]?.delta;
    const contentBlock = asRecord(chunk.content_block);
    const chunkDelta = asRecord(chunk.delta);
    const candidates = Array.isArray(chunk.candidates)
        ? chunk.candidates
        : undefined;
    return Boolean(delta?.content ||
        delta?.reasoning_content ||
        delta?.reasoning ||
        (Array.isArray(delta?.tool_calls) && delta.tool_calls.length > 0) ||
        contentBlock?.type === 'tool_use' ||
        chunkDelta?.text ||
        chunkDelta?.thinking ||
        chunkDelta?.partial_json ||
        (Array.isArray(candidates?.[0]?.content?.parts) && candidates[0].content.parts.length > 0) ||
        chunk.type === 'response.output_text.delta' ||
        chunk.type === 'response.refusal.delta' ||
        chunk.type === 'response.reasoning_text.delta' ||
        chunk.type === 'response.reasoning_summary_text.delta' ||
        chunk.type === 'response.function_call_arguments.delta' ||
        chunk.type === 'response.output_item.done');
}
function isStreamTerminalSignal(chunk) {
    const choices = Array.isArray(chunk.choices) ? chunk.choices : undefined;
    const candidates = Array.isArray(chunk.candidates)
        ? chunk.candidates
        : undefined;
    return Boolean(chunk.type === 'message_stop' ||
        choices?.[0]?.finish_reason ||
        candidates?.[0]?.finishReason ||
        chunk.type === 'response.completed' ||
        chunk.type === 'response.incomplete');
}
async function consumeSseUpstream(params) {
    const { decoded, res, signal, format, model, effectiveModelName, externalName, stateKey, isStream, cloudCode, cloudEnvelope, opencode, kind, status, headerLatencyMs, upstreamStartedAt, toolSchemas, artifactContext, routingContext, resolveSubagent, accountLease, diagnostic, envelope, writeCandidate, observeReplayCandidate, createUpstreamError, classifyUpstreamFailure, onUpstreamOutput, onFirstToken, onReplayEncryptedItems, } = params;
    const decoder = new string_decoder_1.StringDecoder('utf8');
    const splitter = new SseLineSplitter();
    const streamTelemetry = (0, usageMetadata_1.createStreamTelemetry)(format, externalName);
    let dataLines = [];
    let eventType = '';
    let emitted = false;
    let finalReason = false;
    let terminal = false;
    let pendingTerminalCandidate = null;
    // Coalesced buffer when upstream returns SSE to a non-streaming caller (e.g. rawUrl + format:'google')
    const collectedParts = [];
    let collectedFinishReason;
    let collectedSafetyRatings;
    let collectedGrounding;
    let collectedCitation;
    let collectedUrlContext;
    let collectedUsageMetadata;
    let collectedPromptFeedback;
    let collectedModelVersion;
    let collectedIndex = 0;
    const collectMappedChunk = (mapped) => {
        if (typeof mapped.index === 'number')
            collectedIndex = mapped.index;
        if (Array.isArray(mapped.safetyRatings))
            collectedSafetyRatings = mapped.safetyRatings;
        if (mapped.groundingMetadata !== undefined)
            collectedGrounding = mapped.groundingMetadata;
        if (mapped.citationMetadata !== undefined)
            collectedCitation = mapped.citationMetadata;
        if (mapped.urlContextMetadata !== undefined)
            collectedUrlContext = mapped.urlContextMetadata;
        if (mapped.usageMetadata && typeof mapped.usageMetadata === 'object') {
            collectedUsageMetadata = mapped.usageMetadata;
        }
        if (mapped.promptFeedback !== undefined)
            collectedPromptFeedback = mapped.promptFeedback;
        if (typeof mapped.modelVersion === 'string')
            collectedModelVersion = mapped.modelVersion;
        if (typeof mapped.finishReason === 'string' && mapped.finishReason !== 'OTHER') {
            collectedFinishReason = mapped.finishReason;
        }
        const parts = mapped.content?.parts;
        if (Array.isArray(parts)) {
            for (const part of parts) {
                if (!part || typeof part !== 'object')
                    continue;
                const prev = collectedParts[collectedParts.length - 1];
                const canCoalesceText = prev &&
                    typeof prev.text === 'string' &&
                    typeof part.text === 'string' &&
                    Boolean(prev.thought) === Boolean(part.thought) &&
                    !prev.thoughtSignature &&
                    !part.thoughtSignature &&
                    !prev.redactedThinking &&
                    !part.redactedThinking &&
                    !prev.functionCall &&
                    !part.functionCall &&
                    !prev.inlineData &&
                    !part.inlineData;
                if (canCoalesceText) {
                    prev.text = `${prev.text}${part.text}`;
                }
                else {
                    collectedParts.push({ ...part });
                }
            }
        }
    };
    const mergeTelemetryMeta = (meta) => {
        const snap = streamTelemetry.snapshot();
        return {
            ...meta,
            ...(snap.usageMetadata ? { usageMetadata: snap.usageMetadata } : {}),
            ...(snap.modelVersion ? { modelVersion: snap.modelVersion } : {}),
        };
    };
    const flushPendingTerminal = () => {
        if (!pendingTerminalCandidate)
            return;
        const held = pendingTerminalCandidate;
        pendingTerminalCandidate = null;
        const merged = mergeTelemetryMeta(held.outerMeta);
        if (isStream)
            writeCandidate(held.mapped, merged);
        else
            collectMappedChunk({ ...held.mapped, ...merged });
    };
    const event = () => {
        const data = dataLines.join('\n');
        const currentEventType = eventType;
        dataLines = [];
        eventType = '';
        if (!data)
            return;
        let chunk;
        if (data.trim() === '[DONE]') {
            terminal = true;
            flushPendingTerminal();
            // Some compatible endpoints omit finish_reason. Flush remaining
            // text/tools through validation, but never replay a finalized context.
            if (format !== 'openai' || !shared_1.activeStreamContexts.has(stateKey))
                return;
            chunk = { choices: [{ delta: {}, finish_reason: 'stop' }] };
        }
        else {
            try {
                const parsed = JSON.parse(data);
                if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
                    throw new Error('non-object SSE chunk');
                }
                chunk = parsed;
            }
            catch {
                throw createUpstreamError('Upstream sent malformed SSE JSON.');
            }
        }
        if (currentEventType === 'error' || chunk.error || chunk.type === 'error') {
            throw classifyUpstreamFailure(200, chunk, {
                cloudCode,
                opencode,
                retryAfterMs: 0,
                fromStreamOrInline: true,
            });
        }
        if (chunk.type === 'response.failed') {
            throw classifyUpstreamFailure(200, chunk.response ?? chunk, {
                cloudCode,
                opencode,
                retryAfterMs: 0,
                fromStreamOrInline: true,
            });
        }
        const responseRecord = asRecord(chunk.response);
        if (format === 'openai-responses' && responseRecord) {
            if (chunk.type === 'response.completed' || chunk.type === 'response.incomplete') {
                const encryptedItems = collectEncryptedReasoningItems(responseRecord.output);
                if (encryptedItems)
                    onReplayEncryptedItems(encryptedItems);
            }
        }
        if (cloudCode && responseRecord)
            chunk = responseRecord;
        diagnostic.observe(chunk, format);
        streamTelemetry.observe(chunk);
        const pendingTools = shared_1.activeStreamContexts.get(stateKey)?.toolCalls || {};
        if (hasStreamContentSignal(chunk)) {
            onUpstreamOutput();
            onFirstToken(Math.max(0, Date.now() - upstreamStartedAt));
        }
        if (isStreamTerminalSignal(chunk))
            terminal = true;
        (0, toolValidation_1.validateStreamingToolEvent)({ format, stateKey, chunk, pendingTools });
        const outerMeta = {};
        for (const key of ['usageMetadata', 'promptFeedback', 'modelVersion']) {
            if (chunk[key] !== undefined)
                outerMeta[key] = chunk[key];
        }
        const mapped = registry.translateStreamChunk(model.provider, chunk, stateKey, format, stateKey, toolSchemas, artifactContext);
        if (mapped) {
            for (const key of ['usageMetadata', 'promptFeedback', 'modelVersion']) {
                if (outerMeta[key] === undefined && mapped[key] !== undefined)
                    outerMeta[key] = mapped[key];
            }
            const hasParts = Boolean(mapped.content?.parts?.length);
            const isExplicitNonStopFinish = typeof mapped.finishReason === 'string' && TERMINAL_EXPLICIT_FINISH_REASONS.has(mapped.finishReason);
            if (hasParts || isExplicitNonStopFinish) {
                emitted = true;
                onFirstToken(Math.max(0, Date.now() - upstreamStartedAt));
            }
            const isTerminalChunk = Boolean(mapped.finishReason && mapped.finishReason !== 'OTHER');
            if (isTerminalChunk)
                finalReason = true;
            const hasUsageNow = streamTelemetry.hasUsage() || outerMeta.usageMetadata !== undefined;
            // A role-only or empty completion must not commit headers and prevent fallback.
            if (emitted) {
                if (isStream) {
                    if (pendingTerminalCandidate && !hasParts && !isTerminalChunk && hasUsageNow) {
                        Object.assign(pendingTerminalCandidate.outerMeta, outerMeta);
                        flushPendingTerminal();
                    }
                    else if (isTerminalChunk) {
                        if ((format === 'openai' || format === 'google') && !hasUsageNow) {
                            flushPendingTerminal();
                            pendingTerminalCandidate = { mapped, outerMeta };
                        }
                        else {
                            flushPendingTerminal();
                            writeCandidate(mapped, mergeTelemetryMeta(outerMeta));
                        }
                    }
                    else {
                        const intermediateMeta = format === 'google' && (chunk.usageMetadata || chunk.modelVersion)
                            ? mergeTelemetryMeta(outerMeta)
                            : Object.keys(outerMeta).length > 0
                                ? outerMeta
                                : undefined;
                        writeCandidate(mapped, intermediateMeta);
                    }
                }
                else {
                    collectMappedChunk({ ...mapped, ...outerMeta });
                }
            }
        }
        else if (pendingTerminalCandidate && (streamTelemetry.hasUsage() || Object.keys(outerMeta).length > 0)) {
            Object.assign(pendingTerminalCandidate.outerMeta, outerMeta);
            if (streamTelemetry.hasUsage() || pendingTerminalCandidate.outerMeta.usageMetadata !== undefined) {
                flushPendingTerminal();
            }
        }
        else if (emitted && Object.keys(outerMeta).length > 0) {
            if (isStream)
                writeCandidate({ content: { parts: [], role: 'model' }, index: 0 }, outerMeta);
            else
                collectMappedChunk(outerMeta);
        }
    };
    const processLines = (textChunk, final = false) => {
        for (const line of splitter.push(textChunk, final)) {
            if (!line)
                event();
            else if (line.startsWith('data:'))
                dataLines.push(line.slice(5).replace(/^ /, ''));
            else if (line === 'data')
                dataLines.push('');
            else if (line.startsWith('event:'))
                eventType = line.slice(6).trim().toLowerCase();
        }
    };
    for await (const bytes of decoded.stream) {
        if (signal.aborted)
            throw new Error('Cancelled');
        const decodedChunk = decoder.write(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes));
        if (splitter.pendingLength() + decodedChunk.length + dataLines.join('').length > 2 * 1024 * 1024) {
            throw createUpstreamError('Upstream SSE event is too large.', 502, false);
        }
        processLines(decodedChunk, false);
        if (isStream)
            await waitForDrain(res, signal);
    }
    processLines(decoder.end(), true);
    event();
    await decoded.finish();
    flushPendingTerminal();
    if (!emitted)
        throw createUpstreamError('Upstream returned an empty stream.');
    if (!terminal)
        throw createUpstreamError('Upstream stream ended before completion.', 502, false);
    if (isStream) {
        if (!finalReason) {
            writeCandidate({ content: { parts: [], role: 'model' }, finishReason: 'STOP', index: 0 }, streamTelemetry.snapshot());
        }
        return;
    }
    const candidate = {
        content: { parts: collectedParts, role: 'model' },
        finishReason: collectedFinishReason || 'STOP',
        index: collectedIndex,
    };
    if (collectedSafetyRatings !== undefined)
        candidate.safetyRatings = collectedSafetyRatings;
    if (collectedGrounding !== undefined)
        candidate.groundingMetadata = collectedGrounding;
    if (collectedCitation !== undefined)
        candidate.citationMetadata = collectedCitation;
    if (collectedUrlContext !== undefined)
        candidate.urlContextMetadata = collectedUrlContext;
    const assembled = { candidates: [candidate] };
    const finalTelemetry = streamTelemetry.snapshot();
    const resolvedUsageMetadata = finalTelemetry.usageMetadata ?? collectedUsageMetadata;
    const resolvedModelVersion = finalTelemetry.modelVersion ?? collectedModelVersion;
    if (resolvedUsageMetadata !== undefined)
        assembled.usageMetadata = resolvedUsageMetadata;
    if (collectedPromptFeedback !== undefined)
        assembled.promptFeedback = collectedPromptFeedback;
    if (resolvedModelVersion !== undefined)
        assembled.modelVersion = resolvedModelVersion;
    if (kind === 'generation-test' &&
        !collectedParts.some((part) => part?.thought !== true && typeof part?.text === 'string' && part.text.trim())) {
        accountLease?.release({ status, latencyMs: headerLatencyMs });
        throw createUpstreamError('The provider did not return generated text. Check the model and test output budget.', 502, false, 0, false);
    }
    routingContext.modelName = effectiveModelName;
    const routed = subagentRouting_1.subagentRouting.rewriteResponse(assembled, routingContext, resolveSubagent);
    if (format === 'openai' || format === 'openai-responses' || format === 'anthropic') {
        for (const item of routed.candidates || [])
            observeReplayCandidate(item);
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(envelope(routed, cloudEnvelope)));
}
async function consumeJsonUpstream(params) {
    const { decoded, res, signal, format, model, effectiveModelName, externalName, stateKey, isStream, cloudCode, cloudEnvelope, opencode, kind, status, headerLatencyMs, upstreamStartedAt, toolSchemas, artifactContext, routingContext, resolveSubagent, accountLease, diagnostic, envelope, writeCandidate, observeReplayCandidate, createUpstreamError, classifyUpstreamFailure, onUpstreamOutput, onFirstToken, onReplayEncryptedItems, } = params;
    let size = 0;
    const chunks = [];
    for await (const bytes of decoded.stream) {
        if (signal.aborted)
            throw new Error('Cancelled');
        const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes);
        size += buf.length;
        if (size > 20 * 1024 * 1024)
            throw createUpstreamError('Upstream response exceeds 20 MB.', 502, false);
        chunks.push(buf);
    }
    await decoded.finish();
    let parsedRaw;
    try {
        const jsonText = Buffer.concat(chunks)
            .toString('utf8')
            .replace(/^\uFEFF/, '');
        parsedRaw = JSON.parse(jsonText);
        if (!parsedRaw || typeof parsedRaw !== 'object') {
            throw new Error('non-object JSON');
        }
    }
    catch {
        throw createUpstreamError('Upstream returned invalid JSON.');
    }
    const initialRecord = asRecord(parsedRaw);
    if (initialRecord && (initialRecord.error || initialRecord.type === 'error')) {
        throw classifyUpstreamFailure(200, initialRecord, {
            cloudCode,
            opencode,
            retryAfterMs: 0,
            fromStreamOrInline: true,
        });
    }
    const cloudResponse = initialRecord ? asRecord(initialRecord.response) : undefined;
    const effectivePayload = cloudCode && cloudResponse ? cloudResponse : parsedRaw;
    const parsed = asRecord(effectivePayload);
    diagnostic.observe(effectivePayload, format);
    if (format === 'openai-responses' && parsed) {
        const encryptedItems = collectEncryptedReasoningItems(parsed.output);
        if (encryptedItems)
            onReplayEncryptedItems(encryptedItems);
    }
    const choices = parsed && Array.isArray(parsed.choices) ? parsed.choices : undefined;
    if ((format === 'openai' && !choices?.[0]?.message) ||
        (format === 'openai-responses' && (!parsed || !Array.isArray(parsed.output))) ||
        (format === 'anthropic' && (!parsed || !Array.isArray(parsed.content)))) {
        throw createUpstreamError('Upstream returned an invalid completion.');
    }
    if (parsed) {
        (0, toolValidation_1.validateNonStreamingToolCalls)(format, parsed, onUpstreamOutput);
    }
    // Some compatible endpoints return a complete JSON response even when stream=true.
    const mapped = registry.translateResponse(model.provider, effectivePayload, stateKey, format, toolSchemas, artifactContext);
    if (!mapped?.candidates?.length)
        throw createUpstreamError('Upstream returned no candidates.');
    onFirstToken(Math.max(0, Date.now() - upstreamStartedAt));
    if (kind === 'generation-test' &&
        !mapped.candidates.some((candidate) => {
            const content = candidate?.content;
            return (Array.isArray(content?.parts) &&
                content.parts.some((part) => part?.thought !== true && typeof part?.text === 'string' && part.text.trim()));
        })) {
        // The short test can exhaust its output budget despite a healthy account.
        // Record the accepted upstream response before the logical test failure.
        accountLease?.release({ status, latencyMs: headerLatencyMs });
        throw createUpstreamError('The provider did not return generated text. Check the model and test output budget.', 502, false, 0, false);
    }
    const resolvedModelVersion = (0, usageMetadata_1.normalizeModelVersion)(mapped.modelVersion ?? parsed?.model ?? parsed?.modelVersion, externalName);
    if (isStream) {
        const outerMeta = {};
        if (mapped.usageMetadata !== undefined)
            outerMeta.usageMetadata = mapped.usageMetadata;
        if (mapped.promptFeedback !== undefined)
            outerMeta.promptFeedback = mapped.promptFeedback;
        if (resolvedModelVersion !== undefined)
            outerMeta.modelVersion = resolvedModelVersion;
        for (let i = 0; i < mapped.candidates.length; i++) {
            writeCandidate(mapped.candidates[i], i === mapped.candidates.length - 1 ? outerMeta : undefined);
        }
    }
    else {
        routingContext.modelName = effectiveModelName;
        const enriched = resolvedModelVersion ? { ...mapped, modelVersion: resolvedModelVersion } : mapped;
        const routed = subagentRouting_1.subagentRouting.rewriteResponse(enriched, routingContext, resolveSubagent);
        if (format === 'openai' || format === 'openai-responses' || format === 'anthropic') {
            for (const candidate of routed.candidates || [])
                observeReplayCandidate(candidate);
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(envelope(routed, cloudEnvelope)));
    }
}
//# sourceMappingURL=streamPipeline.js.map