"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.ToolArgumentValidationError = void 0;
exports.clearDeltaToolIndex = clearDeltaToolIndex;
exports.validateToolArguments = validateToolArguments;
exports.resolveOpenAIDeltaToolIndex = resolveOpenAIDeltaToolIndex;
exports.validateStreamingToolEvent = validateStreamingToolEvent;
exports.validateNonStreamingToolCalls = validateNonStreamingToolCalls;
const openai_responses_1 = require("./translators/openai-responses");
class ToolArgumentValidationError extends Error {
    constructor(message) {
        super(message);
        this.status = 502;
        this.retryable = false;
        this.retryAfter = 0;
        this.mayFallback = false;
        this.name = 'ToolArgumentValidationError';
    }
}
exports.ToolArgumentValidationError = ToolArgumentValidationError;
const lastDeltaToolIndex = new Map();
function clearDeltaToolIndex(stateKey) {
    lastDeltaToolIndex.delete(stateKey);
}
function validateToolArguments(value) {
    let parsed = value;
    try {
        if (typeof value === 'string')
            parsed = JSON.parse(value.trim() || '{}');
    }
    catch {
        throw new ToolArgumentValidationError('Upstream returned incomplete tool arguments.');
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new ToolArgumentValidationError('Upstream returned invalid tool arguments.');
    }
}
function nextDeltaToolIndex(toolCalls) {
    const indexes = Object.keys(toolCalls)
        .map(Number)
        .filter((index) => Number.isFinite(index));
    return indexes.length > 0 ? Math.max(...indexes) + 1 : 0;
}
/**
 * Mirror openai.ts `resolveDeltaToolIndex` so final argument validation keys
 * fragments exactly like the translator, including deltas without an index.
 */
function resolveOpenAIDeltaToolIndex(stateKey, pending, tool, batchSize) {
    if (typeof tool.index === 'number' && Number.isFinite(tool.index))
        return tool.index;
    if (typeof tool.id === 'string' && tool.id) {
        const existing = Object.keys(pending).find((key) => pending[Number(key)]?.id === tool.id);
        return existing !== undefined ? Number(existing) : nextDeltaToolIndex(pending);
    }
    const last = lastDeltaToolIndex.get(stateKey);
    if (typeof tool.function?.name === 'string' && tool.function.name && last !== undefined) {
        const previous = pending[last]?.arguments?.trim() || '';
        if (batchSize > 1 || (previous.startsWith('{') && previous.endsWith('}')))
            return nextDeltaToolIndex(pending);
    }
    return last ?? 0;
}
/**
 * Validate streaming tool-call arguments BEFORE the translator appends its
 * fragments and consumes pending state. Never mutates live translator state.
 */
function validateStreamingToolEvent(params) {
    const { format, stateKey, chunk, pendingTools } = params;
    const choices = Array.isArray(chunk.choices)
        ? chunk.choices
        : undefined;
    const delta = choices?.[0]?.delta;
    const finishReason = choices?.[0]?.finish_reason;
    const openaiDeltaToolFragments = [];
    if (format === 'openai' && Array.isArray(delta?.tool_calls)) {
        const simulatedPending = {};
        for (const [key, value] of Object.entries(pendingTools)) {
            simulatedPending[key] = { ...value };
        }
        const batch = delta.tool_calls;
        for (const tool of batch) {
            const index = resolveOpenAIDeltaToolIndex(stateKey, simulatedPending, tool, batch.length);
            lastDeltaToolIndex.set(stateKey, index);
            const existing = simulatedPending[index] || { id: '', name: '', arguments: '' };
            if (typeof tool.id === 'string' && tool.id)
                existing.id = tool.id;
            if (typeof tool.function?.name === 'string' && tool.function.name)
                existing.name += tool.function.name;
            const argFragment = typeof tool.function?.arguments === 'string' ? tool.function.arguments : '';
            if (argFragment)
                existing.arguments += argFragment;
            simulatedPending[index] = existing;
            openaiDeltaToolFragments.push({
                index,
                arguments: argFragment,
            });
        }
    }
    const hasPendingTools = Object.keys(pendingTools).length > 0;
    const item = chunk.item && typeof chunk.item === 'object' ? chunk.item : undefined;
    const isResponsesItemDone = format === 'openai-responses' && chunk.type === 'response.output_item.done' && item?.type === 'function_call';
    const isResponsesTerminal = format === 'openai-responses' && (chunk.type === 'response.completed' || chunk.type === 'response.incomplete');
    if (isResponsesItemDone) {
        validateToolArguments((0, openai_responses_1.resolveResponsesItemDoneArguments)(pendingTools, chunk));
    }
    const chunkDelta = chunk.delta && typeof chunk.delta === 'object' ? chunk.delta : undefined;
    const shouldValidateTools = Boolean((chunk.type === 'message_delta' && chunkDelta?.stop_reason === 'tool_use') ||
        (format === 'anthropic' && hasPendingTools && (chunk.type === 'message_delta' || chunk.type === 'message_stop')) ||
        (isResponsesTerminal && hasPendingTools) ||
        finishReason);
    if (shouldValidateTools) {
        const completedTools = new Map(Object.entries(pendingTools).map(([index, tool]) => [index, tool.arguments]));
        for (const fragment of openaiDeltaToolFragments) {
            const index = String(fragment.index);
            completedTools.set(index, (completedTools.get(index) || '') + fragment.arguments);
        }
        for (const args of completedTools.values())
            validateToolArguments(args);
    }
    const responseObj = chunk.response && typeof chunk.response === 'object' ? chunk.response : undefined;
    if (isResponsesTerminal && Array.isArray(responseObj?.output)) {
        for (const outputItem of responseObj.output) {
            if (!outputItem || typeof outputItem !== 'object')
                continue;
            const record = outputItem;
            if (record.type === 'function_call' && record.arguments !== undefined && record.arguments !== '') {
                validateToolArguments(record.arguments);
            }
        }
    }
}
/** Validate non-streaming tool calls in a parsed JSON response; returns true when any tool calls exist. */
function validateNonStreamingToolCalls(format, parsed, onToolCallsSeen) {
    let sawTools = false;
    const markSeen = () => {
        if (sawTools)
            return;
        sawTools = true;
        onToolCallsSeen?.();
    };
    const choices = Array.isArray(parsed.choices)
        ? parsed.choices
        : undefined;
    const chatTools = choices?.[0]?.message?.tool_calls;
    if (Array.isArray(chatTools) && chatTools.length > 0) {
        markSeen();
        for (const tool of chatTools) {
            if (!tool || typeof tool !== 'object') {
                throw new ToolArgumentValidationError('Upstream returned malformed tool call entry.');
            }
            const record = tool;
            if (record.function !== undefined && (record.function === null || typeof record.function !== 'object')) {
                throw new ToolArgumentValidationError('Upstream returned malformed tool call function.');
            }
            const fn = record.function;
            validateToolArguments(fn?.arguments);
        }
    }
    if (format === 'openai-responses' && Array.isArray(parsed.output)) {
        for (const item of parsed.output) {
            if (!item || typeof item !== 'object')
                continue;
            const record = item;
            if (record.type === 'function_call') {
                markSeen();
                validateToolArguments(record.arguments);
            }
        }
    }
    return sawTools;
}
//# sourceMappingURL=tool-validation.js.map