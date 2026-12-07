"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.safeTokenCount = safeTokenCount;
exports.normalizeModelVersion = normalizeModelVersion;
exports.isOpenAIKeepaliveChunk = isOpenAIKeepaliveChunk;
exports.extractOpenAIUsageMetadata = extractOpenAIUsageMetadata;
exports.extractOpenAIResponsesUsageMetadata = extractOpenAIResponsesUsageMetadata;
exports.extractAnthropicUsageMetadata = extractAnthropicUsageMetadata;
exports.createStreamTelemetry = createStreamTelemetry;
function isRecord(value) {
    return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
function safeTokenCount(value) {
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? Math.floor(value) : undefined;
}
function normalizeModelVersion(value, fallback) {
    if (typeof value === 'string' && value.trim())
        return value.trim();
    if (typeof fallback === 'string' && fallback.trim())
        return fallback.trim();
    return undefined;
}
/**
 * Detects synthetic OpenAI SSE keepalive frames (empty choices, no error, and no valid usage)
 * so streaming translators and telemetry ignore them without overwriting modelVersion.
 */
function isOpenAIKeepaliveChunk(chunk) {
    if (!isRecord(chunk))
        return false;
    if (chunk.error || chunk.type === 'error')
        return false;
    const id = typeof chunk.id === 'string' ? chunk.id.trim() : '';
    const model = typeof chunk.model === 'string' ? chunk.model.trim() : '';
    if (id !== 'chatcmpl-keepalive' && model !== 'keepalive')
        return false;
    if (Array.isArray(chunk.choices) && chunk.choices.length > 0)
        return false;
    return extractOpenAIUsageMetadata(chunk.usage) === undefined;
}
/**
 * Map OpenAI/Ollama usage to Gemini usageMetadata.
 * OpenAI `completion_tokens` includes `reasoning_tokens`, while Antigravity LS computes
 * `outputTokens = thoughtsTokenCount + candidatesTokenCount`, so subtract reasoning tokens
 * from `candidatesTokenCount` to avoid double-counting.
 */
function extractOpenAIUsageMetadata(usage) {
    if (!isRecord(usage))
        return undefined;
    const prompt = safeTokenCount(usage.prompt_tokens);
    const rawCompletion = safeTokenCount(usage.completion_tokens);
    const total = safeTokenCount(usage.total_tokens);
    const promptDetails = isRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : undefined;
    const completionDetails = isRecord(usage.completion_tokens_details) ? usage.completion_tokens_details : undefined;
    const cached = safeTokenCount(promptDetails?.cached_tokens) ??
        safeTokenCount(usage.prompt_cache_hit_tokens) ??
        safeTokenCount(usage.cached_tokens);
    const reasoning = safeTokenCount(completionDetails?.reasoning_tokens) ??
        safeTokenCount(usage.reasoning_tokens);
    if (prompt === undefined &&
        rawCompletion === undefined &&
        total === undefined &&
        cached === undefined &&
        reasoning === undefined) {
        return undefined;
    }
    const promptTokenCount = prompt ?? 0;
    const completion = rawCompletion ?? reasoning ?? 0;
    const candidatesTokenCount = reasoning !== undefined ? Math.max(0, completion - reasoning) : completion;
    const totalTokenCount = total ?? promptTokenCount + completion;
    return {
        promptTokenCount,
        candidatesTokenCount,
        totalTokenCount,
        ...(cached !== undefined && cached > 0 ? { cachedContentTokenCount: cached } : {}),
        ...(reasoning !== undefined && reasoning > 0 ? { thoughtsTokenCount: reasoning } : {}),
    };
}
/**
 * Map OpenAI Responses API usage to Gemini usageMetadata.
 * Responses reports `input_tokens`/`output_tokens`; `output_tokens` includes
 * `reasoning_tokens`, so subtract them from `candidatesTokenCount` exactly like
 * Chat Completions.
 */
function extractOpenAIResponsesUsageMetadata(usage) {
    if (!isRecord(usage))
        return undefined;
    const prompt = safeTokenCount(usage.input_tokens);
    const rawCompletion = safeTokenCount(usage.output_tokens);
    const total = safeTokenCount(usage.total_tokens);
    const inputDetails = isRecord(usage.input_tokens_details) ? usage.input_tokens_details : undefined;
    const outputDetails = isRecord(usage.output_tokens_details) ? usage.output_tokens_details : undefined;
    const cached = safeTokenCount(inputDetails?.cached_tokens) ?? safeTokenCount(usage.cached_tokens);
    const reasoning = safeTokenCount(outputDetails?.reasoning_tokens) ?? safeTokenCount(usage.reasoning_tokens);
    if (prompt === undefined &&
        rawCompletion === undefined &&
        total === undefined &&
        cached === undefined &&
        reasoning === undefined) {
        return undefined;
    }
    const promptTokenCount = prompt ?? 0;
    const completion = rawCompletion ?? reasoning ?? 0;
    const candidatesTokenCount = reasoning !== undefined ? Math.max(0, completion - reasoning) : completion;
    const totalTokenCount = total ?? promptTokenCount + completion;
    return {
        promptTokenCount,
        candidatesTokenCount,
        totalTokenCount,
        ...(cached !== undefined && cached > 0 ? { cachedContentTokenCount: cached } : {}),
        ...(reasoning !== undefined && reasoning > 0 ? { thoughtsTokenCount: reasoning } : {}),
    };
}
/**
 * Map Anthropic usage to Gemini usageMetadata.
 * Anthropic separates uncached `input_tokens` from `cache_read_input_tokens` and
 * `cache_creation_input_tokens`, whereas Gemini `promptTokenCount` is the total prompt size.
 */
function extractAnthropicUsageMetadata(usage) {
    if (!isRecord(usage))
        return undefined;
    const input = safeTokenCount(usage.input_tokens);
    const cacheRead = safeTokenCount(usage.cache_read_input_tokens);
    const cacheCreation = safeTokenCount(usage.cache_creation_input_tokens);
    const output = safeTokenCount(usage.output_tokens);
    if (input === undefined && cacheRead === undefined && cacheCreation === undefined && output === undefined) {
        return undefined;
    }
    const promptTokenCount = (input ?? 0) + (cacheRead ?? 0) + (cacheCreation ?? 0);
    const candidatesTokenCount = output ?? 0;
    return {
        promptTokenCount,
        candidatesTokenCount,
        totalTokenCount: promptTokenCount + candidatesTokenCount,
        ...(cacheRead !== undefined && cacheRead > 0 ? { cachedContentTokenCount: cacheRead } : {}),
    };
}
function createStreamTelemetry(format, fallbackModelVersion) {
    let modelVersion = normalizeModelVersion(undefined, fallbackModelVersion);
    let usageMetadata;
    const anthropicCounts = {};
    const mergeAnthropicUsage = (rawUsage) => {
        if (!isRecord(rawUsage))
            return;
        let updated = false;
        for (const key of [
            'input_tokens',
            'cache_read_input_tokens',
            'cache_creation_input_tokens',
            'output_tokens',
        ]) {
            const val = safeTokenCount(rawUsage[key]);
            if (val !== undefined) {
                anthropicCounts[key] = Math.max(anthropicCounts[key] ?? 0, val);
                updated = true;
            }
        }
        if (updated) {
            usageMetadata = extractAnthropicUsageMetadata(anthropicCounts);
        }
    };
    return {
        observe(chunk) {
            if (format === 'openai') {
                if (isOpenAIKeepaliveChunk(chunk))
                    return;
                const chunkModel = normalizeModelVersion(chunk.model);
                if (chunkModel)
                    modelVersion = chunkModel;
                const parsed = extractOpenAIUsageMetadata(chunk.usage);
                if (parsed)
                    usageMetadata = parsed;
                return;
            }
            if (format === 'openai-responses') {
                const response = isRecord(chunk.response) ? chunk.response : undefined;
                const chunkModel = normalizeModelVersion(response?.model ?? chunk.model ?? chunk.modelVersion);
                if (chunkModel)
                    modelVersion = chunkModel;
                const parsed = extractOpenAIResponsesUsageMetadata(response?.usage ?? chunk.usage);
                if (parsed)
                    usageMetadata = parsed;
                return;
            }
            if (format === 'anthropic') {
                const message = isRecord(chunk.message) ? chunk.message : undefined;
                const chunkModel = normalizeModelVersion(message?.model ?? chunk.model);
                if (chunkModel)
                    modelVersion = chunkModel;
                if (message?.usage)
                    mergeAnthropicUsage(message.usage);
                if (chunk.usage)
                    mergeAnthropicUsage(chunk.usage);
                return;
            }
            const chunkModel = normalizeModelVersion(chunk.modelVersion);
            if (chunkModel)
                modelVersion = chunkModel;
            if (isRecord(chunk.usageMetadata) && Object.keys(chunk.usageMetadata).length > 0) {
                usageMetadata = chunk.usageMetadata;
            }
        },
        hasUsage() {
            return usageMetadata !== undefined;
        },
        snapshot() {
            return {
                ...(usageMetadata ? { usageMetadata } : {}),
                ...(modelVersion ? { modelVersion } : {}),
            };
        },
    };
}
//# sourceMappingURL=usage.js.map